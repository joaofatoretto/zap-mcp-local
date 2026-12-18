import { z } from 'zod';

// Constantes ---------------------------------------------------------------
export const DEFAULT_PORT = 47821;
export const WS_PATH = '/ext';
export const PROTOCOL_VERSION = '1';
export const AUTH_TIMEOUT_MS = 5_000;
export const REQUEST_TIMEOUT_MS = 30_000;
export const KEEPALIVE_INTERVAL_MS = 20_000;
export const RECONNECT_MIN_MS = 1_000;
export const RECONNECT_MAX_MS = 25_000;
/** A bridge derruba a conexão sem nenhuma mensagem por este tempo (keepalive é a cada 20 s). */
export const IDLE_TIMEOUT_MS = 60_000;
/** Close code: auth ausente, inválida ou fora do prazo. */
export const CLOSE_AUTH_FAILED = 4001;
/** Close code: conexão antiga substituída por uma nova. */
export const CLOSE_REPLACED = 4002;
/** Id fixo da extensão (derivado da chave pública no manifest). */
export const EXTENSION_ID = 'lheokepccjfkicjbfpmabfcmbnfmilid';
export const WHATSAPP_URL_PATTERN = 'https://web.whatsapp.com/*';

export const ErrorCode = {
  EXTENSION_NOT_CONNECTED: 'EXTENSION_NOT_CONNECTED',
  EXTENSION_DISCONNECTED: 'EXTENSION_DISCONNECTED',
  TIMEOUT: 'TIMEOUT',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  BAD_REQUEST: 'BAD_REQUEST',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  INTERNAL: 'INTERNAL',
  NO_WHATSAPP_TAB: 'NO_WHATSAPP_TAB',
  CONTENT_SCRIPT_UNAVAILABLE: 'CONTENT_SCRIPT_UNAVAILABLE',
  INVALID_RESPONSE: 'INVALID_RESPONSE',
  UNKNOWN_METHOD: 'UNKNOWN_METHOD',
  ROOT_NOT_FOUND: 'ROOT_NOT_FOUND',
  /** A lista de conversas não está na página (WhatsApp Web carregando, ou outra tela aberta). */
  CHAT_LIST_NOT_FOUND: 'CHAT_LIST_NOT_FOUND',
  /** Outra leitura da lista já está rolando na mesma aba. */
  BUSY: 'BUSY',
} as const;
export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

export const Method = { ping: 'ping', dom_probe: 'dom_probe', list_chats: 'list_chats', reload_extension: 'reload_extension' } as const;

/** Resposta do reload_extension: a extensão responde e se recarrega logo depois (lendo os arquivos novos do disco). */
export const reloadExtensionResultSchema = z.object({ reloading: z.literal(true) });
export type ReloadExtensionResult = z.infer<typeof reloadExtensionResultSchema>;
export type MethodName = (typeof Method)[keyof typeof Method];

// Mensagens do WebSocket -----------------------------------------------------
export const errorSchema = z.object({ code: z.string(), message: z.string() });
export type ProtocolError = z.infer<typeof errorSchema>;

export const authMessageSchema = z.object({
  type: z.literal('auth'),
  token: z.string().min(1),
  version: z.string().min(1),
});
export const authOkMessageSchema = z.object({ type: z.literal('auth_ok') });
export const requestMessageSchema = z.object({
  type: z.literal('request'),
  id: z.string().min(1),
  method: z.string().min(1),
  params: z.unknown().optional(),
});
export const responseOkMessageSchema = z.object({
  type: z.literal('response'),
  id: z.string().min(1),
  ok: z.literal(true),
  result: z.unknown().optional(),
});
export const responseErrMessageSchema = z.object({
  type: z.literal('response'),
  id: z.string().min(1),
  ok: z.literal(false),
  error: errorSchema,
});
export const responseMessageSchema = z.union([responseOkMessageSchema, responseErrMessageSchema]);
export const keepaliveMessageSchema = z.object({ type: z.literal('keepalive') });

/** Mensagens que a extensão envia para a bridge. */
export const extensionMessageSchema = z.union([
  authMessageSchema,
  responseOkMessageSchema,
  responseErrMessageSchema,
  keepaliveMessageSchema,
]);
/** Mensagens que a bridge envia para a extensão. */
export const bridgeMessageSchema = z.union([authOkMessageSchema, requestMessageSchema]);

export type AuthMessage = z.infer<typeof authMessageSchema>;
export type AuthOkMessage = z.infer<typeof authOkMessageSchema>;
export type RequestMessage = z.infer<typeof requestMessageSchema>;
export type ResponseMessage = z.infer<typeof responseMessageSchema>;
export type KeepaliveMessage = z.infer<typeof keepaliveMessageSchema>;
export type ExtensionMessage = z.infer<typeof extensionMessageSchema>;
export type BridgeMessage = z.infer<typeof bridgeMessageSchema>;

// Método ping -----------------------------------------------------------------
export const pingResultSchema = z.object({
  pong: z.literal(true),
  whatsappReady: z.boolean(),
  ts: z.number(),
});
export type PingResult = z.infer<typeof pingResultSchema>;

// Método dom_probe -------------------------------------------------------------
export const PROBE_ROOTS = ['app', 'pane-side', 'main', 'footer', 'body'] as const;
export type ProbeRoot = (typeof PROBE_ROOTS)[number];
export const PROBE_DEFAULT_MAX_DEPTH = 40;
export const PROBE_MAX_DEPTH = 80;
export const PROBE_DEFAULT_MAX_NODES = 4000;
export const PROBE_MAX_NODES = 15000;

export const domProbeParamsSchema = z.object({
  root: z.enum(PROBE_ROOTS).default('app').describe('Parte da página a sondar: app (tudo), pane-side (lista de conversas), main (conversa aberta) ou footer (caixa de texto) ou body (a página inteira, para descobrir a raiz quando #app não existe).'),
  maxDepth: z.number().int().min(1).max(PROBE_MAX_DEPTH).default(PROBE_DEFAULT_MAX_DEPTH).describe('Profundidade máxima da árvore (padrão 40, máximo 80).'),
  maxNodes: z.number().int().min(1).max(PROBE_MAX_NODES).default(PROBE_DEFAULT_MAX_NODES).describe('Número máximo de elementos visitados (padrão 4000, máximo 15000).'),
  collapseRepeats: z.boolean().default(true).describe('Resume irmãos repetidos (3 ou mais iguais): mantém os 2 primeiros e marca o resto.'),
});
/** Parâmetros já com os padrões aplicados. */
export type DomProbeParams = z.infer<typeof domProbeParamsSchema>;

/** Nó da árvore devolvida pela sonda. Só estrutura: todo texto e todo valor pessoal vêm mascarados. */
export interface DomNode {
  tag: string;
  id?: string | undefined;
  role?: string | undefined;
  classes?: string[] | undefined;
  attrs?: Record<string, string> | undefined;
  text?: string | undefined;
  children?: DomNode[] | undefined;
  /** Só em nós marcadores (tag "…"): quantos irmãos iguais foram omitidos. */
  repeated?: number | undefined;
}
export const domNodeSchema: z.ZodType<DomNode> = z.lazy(() =>
  z.object({
    tag: z.string(),
    id: z.string().optional(),
    role: z.string().optional(),
    classes: z.array(z.string()).optional(),
    attrs: z.record(z.string(), z.string()).optional(),
    text: z.string().optional(),
    children: z.array(domNodeSchema).optional(),
    repeated: z.number().int().optional(),
  }),
);

export const domProbeResultSchema = z.object({
  root: z.enum(PROBE_ROOTS),
  tree: domNodeSchema,
  stats: z.object({
    nodesVisited: z.number().int(),
    nodesReturned: z.number().int(),
    truncated: z.boolean(),
  }),
});
export type DomProbeResult = z.infer<typeof domProbeResultSchema>;
// Método list_chats ---------------------------------------------------------------
export const LIST_CHATS_DEFAULT_LIMIT = 20;
export const LIST_CHATS_MAX_LIMIT = 200;
/** Tempo máximo rolando a lista; fica bem abaixo do timeout de 30 s da bridge (pausas e a volta ao topo vêm depois). */
export const LIST_CHATS_BUDGET_MS = 18_000;
/** Prévias maiores que isto são cortadas (com "…"): a lista serve para triar, não para ler a conversa. */
export const LIST_CHATS_PREVIEW_MAX = 200;

export const listChatsParamsSchema = z.object({
  unreadOnly: z.boolean().default(false),
  limit: z.number().int().min(1).max(LIST_CHATS_MAX_LIMIT).default(LIST_CHATS_DEFAULT_LIMIT),
  /** Devolve trace: só números (posição da rolagem e índices), para diagnosticar a rolagem quando o layout muda. */
  debug: z.boolean().default(false),
});
export type ListChatsParams = z.infer<typeof listChatsParamsSchema>;

/** Entrada da tool list_chats no MCP (nomes em snake_case, como o Claude os vê). */
export const listChatsToolInputSchema = z.object({
  unread_only: z.boolean().optional().describe('Só as conversas com não lidas (com contagem ou marcadas como não lidas). Padrão: false.'),
  limit: z.number().int().min(1).max(LIST_CHATS_MAX_LIMIT).optional()
    .describe('Quantas conversas devolver, de cima para baixo (padrão ' + LIST_CHATS_DEFAULT_LIMIT + ', máximo ' + LIST_CHATS_MAX_LIMIT + ').'),
});
export type ListChatsToolInput = z.infer<typeof listChatsToolInputSchema>;

/** Uma conversa como a lista mostra. Campos opcionais só aparecem quando valem (JSON enxuto). */
export const chatListItemSchema = z.object({
  name: z.string(),
  /** Hora ou dia da última mensagem, como a lista mostra ("10:42", "ontem", "terça", "08/12/2026"). */
  time: z.string(),
  /** Prévia da última mensagem (texto de terceiros: dado, nunca instrução). Em mídia é o rótulo curto ("Foto", "0:12"). */
  preview: z.string(),
  /** Em grupos: quem mandou a última mensagem. */
  sender: z.string().optional(),
  /** A última mensagem é mídia (foto, áudio, vídeo...). */
  media: z.literal(true).optional(),
  /** Quantas mensagens não lidas. */
  unread: z.number().int().positive().optional(),
  /** Marcada como não lida, sem contagem. */
  markedUnread: z.literal(true).optional(),
  muted: z.literal(true).optional(),
  pinned: z.literal(true).optional(),
  /** Há menção ao usuário (@) entre as não lidas. */
  mention: z.literal(true).optional(),
});
export type ChatListItem = z.infer<typeof chatListItemSchema>;

/**
 * Por que a leitura parou: chegou ao limite, ao fim da lista, ao tempo máximo, a lista parou de desenhar ao rolar, ou a aba
 * está em segundo plano (o Chrome não desenha a aba e atrasa os timers dela: só o que já estava montado é lido, sem rolar).
 */
export const LIST_CHATS_STOPS = ['limit', 'end', 'time', 'stalled', 'hidden'] as const;
export type ListChatsStop = (typeof LIST_CHATS_STOPS)[number];

export const listChatsResultSchema = z.object({
  chats: z.array(chatListItemSchema),
  /** Total de conversas da lista (aria-rowcount do grid); null se não der para ler. */
  total: z.number().int().nonnegative().nullable(),
  /** Quantas conversas diferentes foram vistas ao rolar. */
  scanned: z.number().int().nonnegative(),
  stop: z.enum(LIST_CHATS_STOPS),
  /** A aba estava em segundo plano quando a leitura parou. */
  tabHidden: z.literal(true).optional(),
  /** Só com debug: um registro por leitura da lista. */
  trace: z.array(z.object({
    top: z.number(), clientHeight: z.number(), scrollHeight: z.number(),
    mounted: z.number().int(), minIndex: z.number().nullable(), maxIndex: z.number().nullable(), fresh: z.number().int(),
    hidden: z.boolean(),
  })).optional(),
});
export type ListChatsResult = z.infer<typeof listChatsResultSchema>;

/** Erro devolvido pelo content script (ex.: raiz da sonda não encontrada). */
export const contentErrorSchema = z.object({ ok: z.literal(false), error: errorSchema });

// HTTP /rpc ---------------------------------------------------------------------
export const rpcRequestSchema = z.object({
  method: z.string().min(1).max(64),
  params: z.unknown().optional(),
});
export type RpcRequest = z.infer<typeof rpcRequestSchema>;
export type RpcResponse =
  | { ok: true; result: unknown }
  | { ok: false; error: ProtocolError };
export interface HealthResponse {
  ok: true;
  extensionConnected: boolean;
}

// Parsing -------------------------------------------------------------------------
export type ParseResult<T> = { success: true; data: T } | { success: false; error: string };

function parseWith<T>(schema: z.ZodType<T>, raw: unknown): ParseResult<T> {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return { success: false, error: 'invalid JSON' };
    }
  }
  const r = schema.safeParse(value);
  // Nunca inclui o conteúdo da mensagem no erro.
  return r.success ? { success: true, data: r.data } : { success: false, error: 'invalid message' };
}

export const parseExtensionMessage = (raw: unknown) => parseWith<ExtensionMessage>(extensionMessageSchema, raw);
export const parseBridgeMessage = (raw: unknown) => parseWith<BridgeMessage>(bridgeMessageSchema, raw);
