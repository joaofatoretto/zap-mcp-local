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
/** Acompanhar (sessão 1.9): conversas nomeadas numa espera. */
export const FOLLOW_MAX_CHATS = 10;
/** Uma sequência que acabou espera até este tempo pelas outras que ainda estão chegando, para um aviso só. */
export const FOLLOW_JOIN_MS = 15_000;
/** Avisos por hora de quem acompanha (cada um acorda o agente e gasta tokens); o que passa disso fica junto para o próximo. */
export const FOLLOW_PER_HOUR = 20;
export const FOLLOW_PER_HOUR_MAX = 60;
/** Prévias e conversas num aviso; do resto vai a contagem. */
export const FOLLOW_NOTICE_MESSAGES = 30;
export const FOLLOW_NOTICE_CHATS = 20;
/** Estados de conversas que uma espera devolve e a seguinte recebe. */
export const FOLLOW_STATES_MAX = 500;
/** Silenciar os avisos de uma conversa, só no Zap. */
export const MUTE_MAX_MINUTES = 480;
export const MUTES_MAX = 50;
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

const chatNameSchema = z.string().min(1).max(200);
/** O estado de uma conversa pelo nome (sessão 1.9). */
export const chatStateSchema = z.object({
  chat: chatNameSchema,
  state: watchStateSchema,
  /** De uma que ficou de fora do "qualquer mensagem" (grupo ou silenciada no WhatsApp): serve para reconhecê-la depois, não diz o que já foi avisado. */
  out: z.literal(true).optional(),
}).strict();
export type ChatState = z.infer<typeof chatStateSchema>;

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
// Sessão 1.9: várias conversas (names) ou qualquer mensagem nova (any), numa observação só. Uma extensão anterior responde UNKNOWN_METHOD.
export const watchListStartParamsSchema = z.object({
  id: watchIdSchema,
  names: z.array(chatNameSchema).max(FOLLOW_MAX_CHATS),
  /** Também as que não estão em names, menos os grupos e as silenciadas no WhatsApp. */
  any: z.boolean(),
  askedAt: z.number().int().nonnegative(),
  after: z.array(chatStateSchema).max(FOLLOW_STATES_MAX),
}).strict();
export type WatchListStartParams = z.infer<typeof watchListStartParamsSchema>;
export const watchListStartResultSchema = z.object({
  watching: z.literal(true),
  /** As posições, em names, das que não estão entre as linhas desenhadas agora. */
  missing: z.array(z.number().int().nonnegative()),
});
export type WatchListStartResult = z.infer<typeof watchListStartResultSchema>;
export const watchStopParamsSchema = z.object({ id: watchIdSchema }).strict();
export const watchStopResultSchema = z.object({ stopped: z.boolean() });

/** O que o content script conta à bridge sobre uma observação. */
const chatEvents = [
  z.object({
    kind: z.literal('message'),
    /** Quantas chegaram desde o último evento; message é só a última delas, e falta quando a linha não a mostra (há um rascunho na caixa). */
    count: z.number().int().positive(),
    /** Sessão 1.9: podem ser mais (a conversa ainda não tinha sido vista, e tem mais não lidas que isto). */
    atLeast: z.literal(true).optional(),
    message: waitedMessageSchema.optional(),
    /** Já era a última mensagem, sem o usuário ter lido ou deste minuto, quando a observação começou. */
    already: z.literal(true).optional(),
    state: watchStateSchema,
  }),
  /** A prévia da última mensagem mudou sem chegar outra (editada, ou o texto que ainda ia carregar). */
  z.object({ kind: z.literal('changed'), message: waitedMessageSchema, state: watchStateSchema }),
  /** A última mensagem passou a ser do usuário. */
  z.object({ kind: z.literal('mine'), state: watchStateSchema }),
] as const;
export const watchEventSchema = z.discriminatedUnion('kind', [
  ...chatEvents,
  z.object({ kind: z.literal('view'), seen: z.boolean(), blind: z.enum(WATCH_BLINDS).nullable() }),
  /** A observação acabou por lá: a página se foi, ou apareceu uma homônima. */
  z.object({ kind: z.literal('end'), reason: z.enum(['gone', 'ambiguous']) }),
  /** Sessão 1.9: o que uma olhada na lista mudou, por conversa. states: o último estado de cada uma que mudou, para a próxima espera partir dele. */
  z.object({
    kind: z.literal('list'),
    changes: z.array(z.object({ chat: chatNameSchema, event: z.discriminatedUnion('kind', [...chatEvents, z.object({ kind: z.literal('ambiguous') })]) })),
    states: z.array(chatStateSchema),
    blind: z.enum(WATCH_BLINDS).nullable(),
  }),
]);
export type WatchEvent = z.infer<typeof watchEventSchema>;
export type ListWatchEvent = Extract<WatchEvent, { kind: 'list' }>;
/** O que uma conversa sozinha conta (sem o fim da observação nem a lista inteira). */
export type ChatWatchEvent = Exclude<WatchEvent, { kind: 'end' | 'list' }>;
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
  /** Sessão 1.9: os avisos dela foram silenciados no meio da espera e continuam assim: quantas chegaram desde então. */
  muted: z.object({ until: z.number(), count: z.number() }).optional(),
  state: watchStateSchema.optional(),
});
export type WaitResult = z.infer<typeof waitResultSchema>;

// Acompanhar várias conversas ou qualquer mensagem (sessão 1.9), pelo mesmo WAIT_PATH ------------
/** Um aviso já dado: quando, e as conversas que o causaram. */
export const noticeSchema = z.object({ at: z.number().int().nonnegative(), by: z.array(chatNameSchema).max(FOLLOW_NOTICE_CHATS) }).strict();
export type Notice = z.infer<typeof noticeSchema>;
export const followParamsSchema = z.object({
  chats: z.array(chatNameSchema).max(FOLLOW_MAX_CHATS),
  any: z.boolean(),
  timeoutMs: z.number().int().min(1_000).max(WAIT_MAX_MINUTES * 60_000),
  askedAt: z.number().int().nonnegative(),
  after: z.array(chatStateSchema).max(FOLLOW_STATES_MAX),
  /** Os avisos da última hora: a bridge não guarda de quem são. */
  notices: z.array(noticeSchema).max(FOLLOW_PER_HOUR_MAX),
  perHour: z.number().int().min(1).max(FOLLOW_PER_HOUR_MAX),
}).strict().refine((p) => p.any || p.chats.length > 0);
export type FollowParams = z.infer<typeof followParamsSchema>;
/** O corpo do WAIT_PATH: uma conversa (sessão 1.8) ou várias (1.9). */
export const waitRequestSchema = z.union([waitParamsSchema, followParamsSchema]);

/** more: a sequência ainda não tinha acabado quando o aviso das outras saiu. */
export const FOLLOW_CHAT_STOPS = ['quiet', 'max_time', 'max_messages', 'more'] as const;
export const FOLLOW_STOPS = ['notice', 'deadline'] as const;
export const mutedChatSchema = z.object({ chat: z.string(), until: z.number(), count: z.number().int().nonnegative() });
export type MutedChat = z.infer<typeof mutedChatSchema>;
export const followedChatSchema = z.object({
  chat: z.string(),
  /** O usuário a nomeou: só nela o pedido dele autoriza abrir a conversa. */
  named: z.boolean(),
  count: z.number().int().nonnegative(),
  /** Podem ser mais que count: a conversa ainda não tinha sido vista. */
  atLeast: z.literal(true).optional(),
  /** As últimas, da mais antiga para a mais nova: podem ser menos que count. */
  messages: z.array(waitedMessageSchema),
  stop: z.enum(FOLLOW_CHAT_STOPS),
  already: z.literal(true).optional(),
  userReplied: z.literal(true).optional(),
  /** Quantas de count chegaram com os avisos dela silenciados. */
  whileMuted: z.number().int().positive().optional(),
  /** Ela já gastou a sua parte dos avisos da hora: só causa outro a partir daqui (ms). */
  heldUntil: z.number().optional(),
});
export type FollowedChat = z.infer<typeof followedChatSchema>;
export const followResultSchema = z.object({
  chats: z.array(followedChatSchema),
  /** As que não couberam no aviso. */
  more: z.object({ chats: z.number(), messages: z.number() }).optional(),
  stop: z.enum(FOLLOW_STOPS),
  /** As conversas que causaram o aviso. */
  by: z.array(z.string()),
  /** O máximo por hora foi atingido: o próximo aviso só sai a partir daqui (ms). */
  nextAt: z.number().optional(),
  /** Com any e nomeadas: as outras já gastaram a parte delas, e até aqui (ms) só uma nomeada causa aviso. */
  othersAt: z.number().optional(),
  /** Quase no máximo: até aqui (ms), o que sobra dele é só para quem não causou aviso na última hora (com any, isso é só entre as não nomeadas). */
  repeatAt: z.number().optional(),
  blind: z.enum(WATCH_BLINDS).optional(),
  /** No prazo: nomeadas cuja linha nunca apareceu. */
  neverSeen: z.array(z.string()).optional(),
  /** Duas com o mesmo nome: não dá para acompanhar. */
  ambiguous: z.array(z.string()).optional(),
  muted: z.array(mutedChatSchema).optional(),
  states: z.array(chatStateSchema),
});
export type FollowResult = z.infer<typeof followResultSchema>;

/** Uma linha da resposta do WAIT_PATH. */
export const waitLineSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('started'), mounted: z.boolean(), missing: z.array(z.number()).optional() }),
  z.object({ t: z.literal('beat') }),
  z.object({
    t: z.literal('end'),
    response: z.union([
      z.object({ ok: z.literal(true), result: z.union([followResultSchema, waitResultSchema]) }),
      z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string() }) }),
    ]),
  }),
]);
export type WaitLine = z.infer<typeof waitLineSchema>;

/**
 * mute_notices (sessão 1.9), atendido pela própria bridge: com chat e minutes, silencia os avisos dela (0 desfaz); sem nada, só lista. Nada
 * muda no WhatsApp.
 */
export const muteParamsSchema = z.object({
  chat: chatNameSchema.optional(),
  minutes: z.number().int().min(0).max(MUTE_MAX_MINUTES).optional(),
}).strict().refine((p) => (p.chat === undefined) === (p.minutes === undefined));
export type MuteParams = z.infer<typeof muteParamsSchema>;
export const muteResultSchema = z.object({
  muted: z.array(mutedChatSchema),
  /** Desfeitas agora, ou que acabaram sozinhas com mensagens de que ninguém foi avisado: quantas chegaram. */
  ended: z.array(z.object({ chat: z.string(), count: z.number(), /** Até onde já foi contado: a próxima espera parte daqui. */ state: watchStateSchema.optional() })),
});
export type MuteResult = z.infer<typeof muteResultSchema>;

/** Entrada da tool wait_for_message no MCP: chat sozinho, ou chats e/ou any (o handler confere). */
export const waitForMessageToolInputSchema = z.object({
  chat: chatNameSchema.optional().describe('Só a próxima resposta desta conversa.'),
  chats: z.array(chatNameSchema).min(1).max(FOLLOW_MAX_CHATS).optional().describe('Acompanha estas, só as que o usuário nomeou (grupos, só por aqui).'),
  any: z.boolean().optional().describe('Acompanha qualquer mensagem nova, menos grupos e silenciadas; só se o usuário pediu todas.'),
  timeout_minutes: z.number().int().min(1).max(WAIT_MAX_MINUTES).optional().describe('Prazo (padrão ' + WAIT_DEFAULT_MINUTES + '; ao continuar, o que faltava).'),
  max_per_hour: z.number().int().min(1).max(FOLLOW_PER_HOUR_MAX).optional().describe('Máximo de avisos por hora ao acompanhar (padrão ' + FOLLOW_PER_HOUR + ').'),
});
export type WaitForMessageToolInput = z.infer<typeof waitForMessageToolInputSchema>;

/** Entrada da tool mute_notices no MCP. */
export const muteNoticesToolInputSchema = z.object({
  chat: chatNameSchema.optional().describe('Nome exato da conversa. Sem ele, só lista as silenciadas.'),
  minutes: z.number().int().min(0).max(MUTE_MAX_MINUTES).optional().describe('Por quanto tempo; 0 desfaz.'),
});
export type MuteNoticesToolInput = z.infer<typeof muteNoticesToolInputSchema>;
