import { z } from 'zod';

// Esperar a resposta de alguém (sessão 1.8) -------------------------------------------------
// A tool wait_for_message (MCP) abre um POST WAIT_PATH na bridge, que manda watch_start à extensão. O content script observa a linha da
// conversa na lista, sem clicar nem rolar, e conta o que viu em eventos (watch_event); a bridge junta a sequência e responde. Tudo por
// id de espera: várias esperas correm lado a lado, e a sessão 1.9 (várias conversas, qualquer mensagem) parte daqui.

/** Rota da bridge que fica aberta até a resposta, o prazo ou uma queda: NDJSON (waitLineSchema), uma linha por vez. */
export const WAIT_PATH = '/wait';
/** Sem mensagem nova por este tempo depois da última, a sequência acabou. */
export const WAIT_QUIET_MS = 8_000;
/** Desde a primeira mensagem da sequência: passou disto, avisa com o que há, mesmo que a pessoa continue mandando. */
export const WAIT_BATCH_MAX_MS = 60_000;
/** Chegou a este número de mensagens: avisa com o que há. */
export const WAIT_BATCH_MAX_MESSAGES = 20;
export const WAIT_DEFAULT_MINUTES = 60;
export const WAIT_MAX_MINUTES = 480;
/** Esperas abertas ao mesmo tempo na bridge. */
export const WAIT_MAX_OPEN = 5;
/** De quanto em quanto tempo a bridge escreve uma linha de vida na resposta (o fetch do Node desiste de uma resposta calada por 5 min). */
export const WAIT_BEAT_MS = 20_000;
/** Nome da porta (chrome.runtime.connect) de cada observação: o prefixo e o id. */
export const WATCH_PORT_PREFIX = 'zap:watch:';

export const watchIdSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9-]+$/);

/**
 * O último estado visto da conversa, sem conteúdo: a contagem de não lidas, a hora como a lista mostra e um resumo (hash) da prévia. Quem
 * espera de novo logo depois de um aviso o devolve em after, e nada do que chegou no meio se perde.
 */
export const watchStateSchema = z.object({
  count: z.number().int().nonnegative(),
  time: z.string().max(40),
  key: z.string().max(32),
  /** A última mensagem é do usuário. */
  mine: z.boolean(),
  /** A linha mostra quem mandou: é um grupo. */
  group: z.boolean(),
}).strict();
export type WatchState = z.infer<typeof watchStateSchema>;

/** Uma mensagem como a lista mostra (texto de terceiros). */
export const waitedMessageSchema = z.object({
  time: z.string().max(40),
  preview: z.string().max(400),
  sender: z.string().max(200).optional(),
  media: z.literal(true).optional(),
});
export type WaitedMessage = z.infer<typeof waitedMessageSchema>;

/** Por que a lista pode não estar mostrando a conversa agora: nada é clicado nem rolado para resolver. */
export const WATCH_BLINDS = ['hidden', 'search', 'filtered', 'scrolled'] as const;
export type WatchBlind = (typeof WATCH_BLINDS)[number];

export const watchStartParamsSchema = z.object({
  id: watchIdSchema,
  name: z.string().min(1).max(200),
  /** Quando o pedido foi feito (ms): uma mensagem deste minuto em diante conta, mesmo que a observação comece depois dela. */
  askedAt: z.number().int().nonnegative(),
  after: watchStateSchema.optional(),
}).strict();
export type WatchStartParams = z.infer<typeof watchStartParamsSchema>;
export const watchStartResultSchema = z.object({
  watching: z.literal(true),
  /** A linha da conversa está entre as desenhadas agora. */
  mounted: z.boolean(),
});
export type WatchStartResult = z.infer<typeof watchStartResultSchema>;
export const watchStopParamsSchema = z.object({ id: watchIdSchema }).strict();
export const watchStopResultSchema = z.object({ stopped: z.boolean() });

/** O que o content script conta à bridge sobre uma observação. */
export const watchEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('message'),
    /** Quantas chegaram desde o último evento; message é só a última delas, e falta quando a linha não a mostra (há um rascunho na caixa). */
    count: z.number().int().positive(),
    message: waitedMessageSchema.optional(),
    /** Já era a última mensagem, sem o usuário ter lido ou deste minuto, quando a observação começou. */
    already: z.literal(true).optional(),
    state: watchStateSchema,
  }),
  /** A prévia da última mensagem mudou sem chegar outra (editada, ou o texto que ainda ia carregar). */
  z.object({ kind: z.literal('changed'), message: waitedMessageSchema, state: watchStateSchema }),
  /** A última mensagem passou a ser do usuário. */
  z.object({ kind: z.literal('mine'), state: watchStateSchema }),
  z.object({ kind: z.literal('view'), seen: z.boolean(), blind: z.enum(WATCH_BLINDS).nullable() }),
  /** A observação acabou por lá: a página se foi, ou apareceu uma homônima. */
  z.object({ kind: z.literal('end'), reason: z.enum(['gone', 'ambiguous']) }),
]);
export type WatchEvent = z.infer<typeof watchEventSchema>;
/** Extensão -> bridge. Só sai para um watch_start que a bridge mandou (uma bridge anterior fecharia a conexão). */
export const watchEventMessageSchema = z.object({ type: z.literal('watch_event'), id: watchIdSchema, event: watchEventSchema });

export const waitParamsSchema = z.object({
  chat: z.string().min(1).max(200),
  timeoutMs: z.number().int().min(1_000).max(WAIT_MAX_MINUTES * 60_000),
  askedAt: z.number().int().nonnegative(),
  after: watchStateSchema.optional(),
}).strict();
export type WaitParams = z.infer<typeof waitParamsSchema>;

/** quiet: a pessoa parou de mandar; max_time e max_messages: um teto fechou a sequência; deadline: o prazo da espera acabou. */
export const WAIT_STOPS = ['quiet', 'max_time', 'max_messages', 'deadline'] as const;
export type WaitStop = (typeof WAIT_STOPS)[number];
export const waitResultSchema = z.object({
  chat: z.string(),
  /** Mensagens recebidas (0: nenhuma no prazo). */
  count: z.number().int().nonnegative(),
  /** As que a lista chegou a mostrar, da mais antiga para a mais nova: podem ser menos que count. */
  messages: z.array(waitedMessageSchema),
  stop: z.enum(WAIT_STOPS),
  already: z.literal(true).optional(),
  /** Depois delas, o usuário já respondeu por conta própria. */
  userReplied: z.literal(true).optional(),
  /** A linha da conversa nunca apareceu na lista durante a espera. */
  neverSeen: z.literal(true).optional(),
  /** No fim do prazo a lista não estava à vista. */
  blind: z.enum(WATCH_BLINDS).optional(),
  state: watchStateSchema.optional(),
});
export type WaitResult = z.infer<typeof waitResultSchema>;

/** Uma linha da resposta do WAIT_PATH. */
export const waitLineSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('started'), mounted: z.boolean() }),
  z.object({ t: z.literal('beat') }),
  z.object({
    t: z.literal('end'),
    response: z.union([
      z.object({ ok: z.literal(true), result: waitResultSchema }),
      z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
    ]),
  }),
]);
export type WaitLine = z.infer<typeof waitLineSchema>;

/** Entrada da tool wait_for_message no MCP. */
export const waitForMessageToolInputSchema = z.object({
  chat: z.string().min(1).max(200).describe('Nome da conversa como a lista mostra; só uma que o usuário pediu para esperar.'),
  timeout_minutes: z.number().int().min(1).max(WAIT_MAX_MINUTES).optional().describe('Prazo (padrão ' + WAIT_DEFAULT_MINUTES + ').'),
});
export type WaitForMessageToolInput = z.infer<typeof waitForMessageToolInputSchema>;
