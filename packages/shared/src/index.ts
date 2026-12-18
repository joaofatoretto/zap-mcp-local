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
  /** Outra operação (list_chats, open_chat, read_messages, type_draft, clear_draft ou mark_unread) já está rodando na mesma aba. */
  BUSY: 'BUSY',
  /** A conversa tem não lidas (contagem ou marcada como não lida) e allowUnread não foi passado: abrir/rolar marcaria como lidas. */
  CHAT_UNREAD: 'CHAT_UNREAD',
  /** Nenhuma conversa da lista com esse nome (ou a aba está em segundo plano e ela não está montada). */
  CHAT_NOT_FOUND: 'CHAT_NOT_FOUND',
  /** Várias conversas com esse nome e nenhum index para escolher. */
  CHAT_AMBIGUOUS: 'CHAT_AMBIGUOUS',
  /** Nenhuma conversa aberta (ou o painel de mensagens não está na página). */
  CHAT_NOT_OPEN: 'CHAT_NOT_OPEN',
  /** Clicou na conversa, mas ela não carregou a tempo. */
  CHAT_OPEN_FAILED: 'CHAT_OPEN_FAILED',
  /** A mensagem `before` não apareceu ao rolar o histórico dentro do tempo. */
  MESSAGE_NOT_FOUND: 'MESSAGE_NOT_FOUND',
  /** A conversa aberta não tem a caixa de texto, ou não deu para pôr o foco nela ou escrever nela. */
  COMPOSER_NOT_FOUND: 'COMPOSER_NOT_FOUND',
  /** A conversa aberta não é a esperada (o título do cabeçalho mudou): nada foi digitado. */
  CHAT_MISMATCH: 'CHAT_MISMATCH',
  /** A caixa de texto já tem texto (provavelmente um rascunho do próprio usuário): nada foi digitado nem focado. */
  DRAFT_EXISTS: 'DRAFT_EXISTS',
  /** A conversa ou a caixa mudou enquanto digitava: parou na hora; parte do texto pode estar na caixa (nada foi enviado). */
  DRAFT_INTERRUPTED: 'DRAFT_INTERRUPTED',
  /** O prazo acabou antes de começar a digitar (página lenta, aba em segundo plano): nada foi digitado; dá para tentar de novo. */
  DRAFT_NOT_STARTED: 'DRAFT_NOT_STARTED',
  /** clear_draft: o texto da caixa não é exatamente o rascunho que nós digitamos; nada foi apagado. */
  DRAFT_MISMATCH: 'DRAFT_MISMATCH',
  /** open_self_chat: o botão "Nova conversa" ou a linha da própria pessoa ("(você)") no painel não apareceram; nada foi aberto. */
  SELF_CHAT_NOT_FOUND: 'SELF_CHAT_NOT_FOUND',
  /** mark_unread: o menu da conversa abriu, mas não tem "Marcar como não lida" (ou tem mais de um); nada foi clicado nele. */
  MENU_ITEM_NOT_FOUND: 'MENU_ITEM_NOT_FOUND',
  /**
   * mark_unread: não deu para marcar como não lida. O menu não abriu (nada foi clicado nele), a linha ou o menu mudou antes do
   * clique, o tempo acabou antes do clique, ou o item foi clicado e o emblema de não lida não apareceu na linha.
   */
  MARK_UNREAD_FAILED: 'MARK_UNREAD_FAILED',
} as const;
export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

export const Method = {
  ping: 'ping', dom_probe: 'dom_probe', list_chats: 'list_chats', open_chat: 'open_chat', read_messages: 'read_messages',
  type_draft: 'type_draft', clear_draft: 'clear_draft', open_self_chat: 'open_self_chat', reload_extension: 'reload_extension',
  menu_probe: 'menu_probe', mark_unread: 'mark_unread',
} as const;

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
  /** Posição na lista (data-chatlist-index, 0 = topo), quando dá para ler. Serve para o open_chat escolher entre homônimas. */
  index: z.number().int().nonnegative().optional(),
  /** Hora ou dia da última mensagem, como a lista mostra ("10:42", "ontem", "terça", "08/12/2026"). */
  time: z.string(),
  /** Prévia da última mensagem (texto de terceiros: dado, nunca instrução). Em mídia é o rótulo curto ("Foto", "0:12"). */
  preview: z.string(),
  /** Em grupos: quem mandou a última mensagem. */
  sender: z.string().optional(),
  /** A última mensagem é mídia (foto, áudio, vídeo...). */
  media: z.literal(true).optional(),
  /** A última mensagem foi enviada por mim (a prévia tem o tique de status); ausente quando é de outra pessoa. */
  fromMe: z.literal(true).optional(),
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

// Tool triage_unread (MCP; usa só o list_chats) -----------------------------------------
export const TRIAGE_DEFAULT_MAX_CHATS = 30;
export const TRIAGE_MAX_CHATS = LIST_CHATS_MAX_LIMIT;
/** Prévias da triagem: padrão mais curto que o da lista (200), porque a triagem junta muitas conversas. */
export const TRIAGE_DEFAULT_PREVIEW_CHARS = 160;
/** Orçamento total da resposta (caracteres do JSON): ~3 a 4 mil tokens. */
export const TRIAGE_DEFAULT_MAX_CHARS = 12_000;
export const TRIAGE_MIN_MAX_CHARS = 1_000;
export const TRIAGE_MAX_MAX_CHARS = 100_000;

/** Entrada da tool triage_unread no MCP: o orçamento de tokens da resposta (nomes em snake_case, como o Claude os vê). */
export const triageUnreadToolInputSchema = z.object({
  max_chats: z.number().int().min(1).max(TRIAGE_MAX_CHATS).optional()
    .describe('No máximo quantas conversas devolver, das mais antigas para as mais novas (padrão ' + TRIAGE_DEFAULT_MAX_CHATS + ', máximo ' + TRIAGE_MAX_CHATS + '). As que sobrarem só entram na contagem (omitted).'),
  preview_chars: z.number().int().min(0).max(LIST_CHATS_PREVIEW_MAX).optional()
    .describe('Quantos caracteres da prévia (a última mensagem) manter por conversa (padrão ' + TRIAGE_DEFAULT_PREVIEW_CHARS + ', máximo ' + LIST_CHATS_PREVIEW_MAX + '; 0 tira as prévias).'),
  max_chars: z.number().int().min(TRIAGE_MIN_MAX_CHARS).max(TRIAGE_MAX_MAX_CHARS).optional()
    .describe('Orçamento total da resposta, em caracteres do JSON (padrão ' + TRIAGE_DEFAULT_MAX_CHARS + '): se estourar, as conversas mais novas saem primeiro (omitted).'),
});
export type TriageUnreadToolInput = z.infer<typeof triageUnreadToolInputSchema>;

// Método open_chat ------------------------------------------------------------------
/**
 * Tempo máximo procurando a conversa na lista (rolando). É um teto: a busca não começa um passo que possa passar dele
 * (veja SCAN_STEP_WORST_MS na extensão).
 */
export const OPEN_CHAT_BUDGET_MS = 15_000;
/** Prazo do open_chat inteiro (busca, clique e espera), bem abaixo do timeout de 30 s da bridge. */
export const OPEN_CHAT_DEADLINE_MS = 25_000;
/** Tempo máximo esperando a conversa carregar depois do clique. */
export const OPEN_CHAT_WAIT_MS = 8_000;
export const CHAT_NAME_MAX = 200;

export const openChatParamsSchema = z.object({
  /** Nome da conversa como a lista mostra (comparação exata e, na falta, sem maiúsculas/acentos). */
  name: z.string().min(1).max(CHAT_NAME_MAX),
  /** Posição na lista (index do list_chats): desempata homônimas. */
  index: z.number().int().nonnegative().optional(),
  /** Só true quando o usuário autorizou explicitamente abrir ESTA conversa não lida (abrir marca como lida). */
  allowUnread: z.boolean().default(false),
});
export type OpenChatParams = z.infer<typeof openChatParamsSchema>;

export const openChatResultSchema = z.object({
  /** Título do cabeçalho depois de abrir. */
  name: z.string(),
  /** false quando a conversa já estava aberta (nada foi clicado). */
  opened: z.boolean(),
  /** A conversa tinha não lidas e foi aberta com allowUnread (agora está lida). */
  wasUnread: z.literal(true).optional(),
  /** A aba estava em segundo plano: só as conversas já montadas no topo da lista foram procuradas. */
  tabHidden: z.literal(true).optional(),
});
export type OpenChatResult = z.infer<typeof openChatResultSchema>;

// Método read_messages -----------------------------------------------------------------
export const READ_MESSAGES_DEFAULT_LIMIT = 30;
export const READ_MESSAGES_MAX_LIMIT = 200;
/** Tempo máximo rolando o histórico; abaixo do timeout de 30 s da bridge. */
export const READ_MESSAGES_BUDGET_MS = 18_000;
/** Textos maiores que isto são cortados (com "…" e truncated: true). */
export const MESSAGE_TEXT_MAX = 4_000;
/** Texto citado maior que isto é cortado (é só o contexto da resposta). */
export const QUOTED_TEXT_MAX = 300;

export const readMessagesParamsSchema = z.object({
  limit: z.number().int().min(1).max(READ_MESSAGES_MAX_LIMIT).default(READ_MESSAGES_DEFAULT_LIMIT),
  /** id (data-id) de uma mensagem: devolve as mensagens mais antigas que ela. */
  before: z.string().min(1).max(128).optional(),
  /** Só true com autorização explícita do usuário: deixa rolar até o fim quando há não lidas abaixo da tela. */
  allowUnread: z.boolean().default(false),
  /** Devolve trace (só números) para diagnosticar a rolagem. */
  debug: z.boolean().default(false),
});
export type ReadMessagesParams = z.infer<typeof readMessagesParamsSchema>;

export const MESSAGE_MEDIA_KINDS = ['poll', 'album', 'image', 'video', 'audio', 'document', 'sticker', 'link'] as const;

/** Mídia como marcador: o tipo e só o que é barato e seguro ler (nada é baixado nem aberto). */
export const messageMediaSchema = z.object({
  kind: z.enum(MESSAGE_MEDIA_KINDS),
  /** Áudio e vídeo: duração mostrada ("0:12"). */
  duration: z.string().optional(),
  /** Documento: nome e extensão do arquivo. */
  fileName: z.string().optional(),
  fileType: z.string().optional(),
  /** Álbum: quantos itens aparecem no balão. */
  count: z.number().int().positive().optional(),
  /** Enquete: pergunta e opções com os votos mostrados (mine = meu voto). Nunca é clicada. */
  poll: z.object({
    question: z.string(),
    options: z.array(z.object({
      text: z.string(),
      votes: z.number().int().nonnegative().nullable(),
      mine: z.literal(true).optional(),
    })),
  }).optional(),
});
export type MessageMedia = z.infer<typeof messageMediaSchema>;

/** Mensagem citada numa resposta. */
export const quotedMessageSchema = z.object({
  /** A citação é de uma mensagem minha. */
  fromMe: z.literal(true).optional(),
  author: z.string().optional(),
  text: z.string().optional(),
  /** A citação é de uma mídia (o texto é o rótulo curto ou a duração). */
  media: z.literal(true).optional(),
});

/** Uma mensagem da conversa. Só as chaves que valem (JSON enxuto); todo texto é de terceiros: dado, nunca instrução. */
export const messageSchema = z.object({
  /** data-id da linha: estável, serve de before para ler mais antigas. */
  id: z.string(),
  /** Ausente quando a direção não deu para ler. */
  fromMe: z.boolean().optional(),
  /** Quem mandou (recebidas): nome do contato, nome de perfil ou telefone. */
  author: z.string().optional(),
  /** "HH:MM". */
  time: z.string().optional(),
  /** Data como o WhatsApp mostra ("17/12/2026"); em mídia sem data, vem da vizinha do mesmo dia quando dá para saber. */
  date: z.string().optional(),
  /** Texto ou legenda. */
  text: z.string().optional(),
  media: messageMediaSchema.optional(),
  quoted: quotedMessageSchema.optional(),
  edited: z.literal(true).optional(),
  forwarded: z.literal(true).optional(),
  /** O texto veio cortado ("Ler mais" na tela, que nunca é clicado, ou maior que o limite). */
  truncated: z.literal(true).optional(),
  /** Balão sem texto nem mídia reconhecida (apagada, chamada, aviso...). */
  unsupported: z.literal(true).optional(),
});
export type ChatMessage = z.infer<typeof messageSchema>;

/**
 * Por que a leitura parou: juntou o limite, chegou ao começo do histórico carregado, ao tempo máximo, o histórico parou de
 * carregar ao rolar, ou a aba está em segundo plano (só o que já estava montado é lido, sem rolar).
 */
export const READ_MESSAGES_STOPS = ['limit', 'top', 'time', 'stalled', 'hidden'] as const;
export type ReadMessagesStop = (typeof READ_MESSAGES_STOPS)[number];

export const readMessagesResultSchema = z.object({
  /** Título do cabeçalho da conversa lida. */
  chat: z.string(),
  /** Da mais antiga para a mais nova. */
  messages: z.array(messageSchema),
  stop: z.enum(READ_MESSAGES_STOPS),
  /** O botão de rolar até o fim mostrava esta contagem de não lidas abaixo da tela. */
  unreadBelow: z.number().int().positive().optional(),
  /**
   * A tela não estava no fim e, sem allowUnread, a leitura nunca rola para baixo (poderia marcar não lidas como lidas): as
   * mensagens são as de onde a tela estava para cima, e as mais novas, abaixo, não foram lidas.
   */
  notAtBottom: z.literal(true).optional(),
  tabHidden: z.literal(true).optional(),
  trace: z.array(z.object({
    top: z.number(), clientHeight: z.number(), scrollHeight: z.number(),
    mounted: z.number().int(), fresh: z.number().int(), hidden: z.boolean(),
  })).optional(),
});
export type ReadMessagesResult = z.infer<typeof readMessagesResultSchema>;

/** Entrada da tool open_chat no MCP. */
export const openChatToolInputSchema = z.object({
  chat: z.string().min(1).max(CHAT_NAME_MAX).describe('Nome da conversa, como o list_chats mostra.'),
  index: z.number().int().nonnegative().optional()
    .describe('Posição da conversa na lista (o index do list_chats). Use quando há conversas com o mesmo nome.'),
  allow_unread: z.boolean().optional().describe(
    'Abre mesmo se a conversa tiver não lidas (abrir marca as mensagens como lidas). Só passe true quando o usuário autorizou ' +
    'explicitamente abrir ESTA conversa não lida; nunca por conta própria. Padrão: false (a tool devolve CHAT_UNREAD).',
  ),
  keep_read: z.boolean().optional().describe(
    'Só passe true quando o usuário pediu para deixar a conversa como lida. Padrão: false: se a conversa estava não lida, ' +
    'ela é marcada como não lida de novo logo depois (pelo menu dela, como uma pessoa), para o usuário não perder o sinal.',
  ),
});
export type OpenChatToolInput = z.infer<typeof openChatToolInputSchema>;

/** Entrada da tool read_messages no MCP. */
export const readMessagesToolInputSchema = z.object({
  chat: z.string().min(1).max(CHAT_NAME_MAX).optional()
    .describe('Conversa a abrir antes de ler (como no open_chat). Sem chat, lê a conversa que já está aberta.'),
  index: z.number().int().nonnegative().optional().describe('Posição da conversa na lista (index do list_chats), para homônimas.'),
  limit: z.number().int().min(1).max(READ_MESSAGES_MAX_LIMIT).optional()
    .describe('Quantas mensagens devolver (padrão ' + READ_MESSAGES_DEFAULT_LIMIT + ', máximo ' + READ_MESSAGES_MAX_LIMIT + ').'),
  before: z.string().min(1).max(128).optional()
    .describe('id de uma mensagem já lida: devolve as mais antigas que ela (para continuar subindo no histórico).'),
  allow_unread: z.boolean().optional().describe(
    'Permite abrir/rolar até mensagens não lidas (isso as marca como lidas). Só passe true quando o usuário autorizou ' +
    'explicitamente ler ESTA conversa não lida; nunca por conta própria. Padrão: false (a tool devolve CHAT_UNREAD).',
  ),
  keep_read: z.boolean().optional().describe(
    'Só passe true quando o usuário pediu para deixar a conversa como lida. Padrão: false: se a conversa estava não lida, ' +
    'ela é marcada como não lida de novo logo depois (pelo menu dela, como uma pessoa), para o usuário não perder o sinal.',
  ),
});
export type ReadMessagesToolInput = z.infer<typeof readMessagesToolInputSchema>;

// Métodos type_draft e clear_draft (rascunho na caixa de texto; nada é enviado) -----------------------------
/** Tamanho máximo do rascunho (depois de trocar CRLF por quebra de linha). */
export const DRAFT_TEXT_MAX = 4_000;
/** Prazo do type_draft inteiro (conferências, foco, digitação e conferência final), abaixo do timeout de 30 s da bridge. */
export const TYPE_DRAFT_DEADLINE_MS = 25_000;
/** Tempo máximo digitando: textos longos (ou aba em segundo plano, com timers lentos) são digitados em pedaços maiores. */
export const TYPE_DRAFT_BUDGET_MS = 20_000;

/** Troca CRLF e CR soltos por quebra de linha (\n). Usado pelo schema e para comparar o texto da caixa com o pedido. */
export function normalizeDraftText(s: string): string {
  return s.replace(/\r\n?/g, '\n');
}

/**
 * Caracteres de controle, menos a quebra de linha (tab também é recusado: na caixa do WhatsApp ele muda o foco), e os separadores
 * de linha e de parágrafo do Unicode (o editor poderia tratá-los como parágrafo novo; use \n).
 */
const DRAFT_CONTROL_RE = /[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029]/;

/** Texto do rascunho: CRLF/CR viram \n; 1 a DRAFT_TEXT_MAX caracteres; não pode ser só espaços; sem caracteres de controle. */
export const draftTextSchema = z
  .string()
  .transform(normalizeDraftText)
  .pipe(
    z.string().min(1).max(DRAFT_TEXT_MAX)
      .refine((s) => s.trim() !== '', { message: 'texto em branco' })
      .refine((s) => !DRAFT_CONTROL_RE.test(s), { message: 'caractere de controle' }),
  );

export const typeDraftParamsSchema = z.object({
  /** Título exato do cabeçalho da conversa (o nome que o open_chat devolveu): se a conversa aberta for outra, nada é digitado. */
  chat: z.string().min(1).max(CHAT_NAME_MAX),
  text: draftTextSchema,
  /** Só true com autorização explícita do usuário para esta conversa não lida. */
  allowUnread: z.boolean().default(false),
});
export type TypeDraftParams = z.infer<typeof typeDraftParamsSchema>;

export const typeDraftResultSchema = z.object({
  /** Título do cabeçalho da conversa em que o rascunho foi digitado. */
  chat: z.string(),
  /** Caracteres digitados como o usuário os vê (grafemas: um emoji composto conta 1), mais as quebras de linha. */
  typed: z.number().int().nonnegative(),
  /** Quantas linhas o texto tem. */
  lines: z.number().int().positive(),
  /** Quantas inserções de texto (rajadas) foram feitas: 1 caractere cada no ritmo normal, mais quando o tempo aperta. */
  bursts: z.number().int().nonnegative(),
  /** No fim, o texto da caixa é igual ao pedido. false: o usuário precisa conferir antes de enviar (nada é corrigido sozinho). */
  verified: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  /** A aba estava em segundo plano (timers lentos: o texto vai em pedaços maiores). */
  tabHidden: z.literal(true).optional(),
});
export type TypeDraftResult = z.infer<typeof typeDraftResultSchema>;

/** clear_draft: apaga um rascunho que NÓS digitamos (só se a caixa tiver exatamente esse texto). Não é tool do MCP. */
export const clearDraftParamsSchema = z.object({
  chat: z.string().min(1).max(CHAT_NAME_MAX),
  text: draftTextSchema,
});
export type ClearDraftParams = z.infer<typeof clearDraftParamsSchema>;
export const clearDraftResultSchema = z.object({ cleared: z.literal(true) });
export type ClearDraftResult = z.infer<typeof clearDraftResultSchema>;

/**
 * open_self_chat: abre a conversa consigo mesmo pelo painel "Nova conversa", como uma pessoa (dois
 * cliques). Não é tool do MCP: existe para o teste manual da digitação, que só pode ser feito nessa conversa.
 */
export const openSelfChatParamsSchema = z.object({}).strict();
export const openSelfChatResultSchema = z.object({
  /** Título do cabeçalho da conversa aberta (o nome que o type_draft e o clear_draft esperam). */
  name: z.string(),
  opened: z.literal(true),
  tabHidden: z.literal(true).optional(),
});
export type OpenSelfChatResult = z.infer<typeof openSelfChatResultSchema>;

/** Entrada da tool draft_reply no MCP (nomes em snake_case). */
export const draftReplyToolInputSchema = z.object({
  chat: z.string().min(1).max(CHAT_NAME_MAX).describe('Nome da conversa, como o list_chats mostra.'),
  index: z.number().int().nonnegative().optional()
    .describe('Posição da conversa na lista (o index do list_chats). Use quando há conversas com o mesmo nome.'),
  text: z.string().min(1).max(DRAFT_TEXT_MAX).describe(
    'Texto do rascunho (até ' + DRAFT_TEXT_MAX + ' caracteres). Cada quebra de linha vira uma quebra de linha na caixa (como Shift+Enter): ' +
    'o texto nunca é enviado. Sem caracteres de controle (tab incluído).',
  ),
  allow_unread: z.boolean().optional().describe(
    'Abre e escreve mesmo se a conversa tiver não lidas (abrir marca as mensagens como lidas). Só passe true quando o usuário autorizou ' +
    'explicitamente abrir ESTA conversa não lida; nunca por conta própria. Padrão: false (a tool devolve CHAT_UNREAD).',
  ),
});
export type DraftReplyToolInput = z.infer<typeof draftReplyToolInputSchema>;

/**
 * menu_probe (sessão 1.4; não é tool do MCP): abre o menu de uma linha lida da lista (pela seta, context-btn, que aparece com o
 * ponteiro por cima da linha; o botão direito é a alternativa) ou o menu "Mais opções" do cabeçalho, devolve a estrutura mascarada do que apareceu e fecha com Escape. Nunca clica num item.
 */
export const menuProbeParamsSchema = z.object({
  target: z.enum(['row', 'header']),
  name: z.string().min(1).max(CHAT_NAME_MAX).optional(),
  index: z.number().int().nonnegative().optional(),
  /** Só passa o ponteiro por cima da linha e devolve a estrutura dela (sem abrir menu). */
  hoverOnly: z.boolean().default(false),
  /** Como abrir o menu da linha: pela seta que aparece ao passar o ponteiro (padrão) ou pelo botão direito. */
  via: z.enum(['button', 'contextmenu']).optional(),
}).strict();
export const menuProbeResultSchema = z.object({
  target: z.enum(['row', 'header']),
  hoverRow: domNodeSchema.optional(),
  hoverPopupButtons: z.array(z.string()).optional(),
  added: z.array(z.object({ chain: z.array(z.string()), tree: domNodeSchema })),
  known: z.array(z.object({ label: z.string(), chain: z.array(z.string()), item: z.string().optional() })),
  anchorExpanded: z.string().nullable().optional(),
  anchorExpandedAfter: z.string().nullable().optional(),
  escapeOn: z.string().optional(),
  via: z.enum(['button', 'contextmenu']).optional(),
  addedRoots: z.number().int().optional(),
  closed: z.boolean(),
  headerSame: z.boolean(),
});
export type MenuProbeResult = z.infer<typeof menuProbeResultSchema>;

// Método mark_unread (sessão 1.4) -------------------------------------------------------
/** Tempo máximo procurando a conversa na lista (rolando), como no open_chat. */
export const MARK_UNREAD_BUDGET_MS = 15_000;
/** Prazo do mark_unread inteiro (busca, menu, clique e conferência), abaixo do timeout de 30 s da bridge. */
export const MARK_UNREAD_DEADLINE_MS = 25_000;

/**
 * mark_unread: marca uma conversa da lista como não lida pelo menu da linha (passa o ponteiro, clica na seta do menu e em
 * "Marcar como não lida"), como uma pessoa. Nunca abre a conversa nem clica em outro item do menu.
 */
export const markUnreadParamsSchema = z.object({
  /** Nome da conversa como a lista mostra (comparação exata e, na falta, sem maiúsculas/acentos). */
  name: z.string().min(1).max(CHAT_NAME_MAX),
  /** Posição na lista (index do list_chats): desempata homônimas. */
  index: z.number().int().nonnegative().optional(),
}).strict();
export type MarkUnreadParams = z.infer<typeof markUnreadParamsSchema>;

export const markUnreadResultSchema = z.object({
  /** Nome da linha marcada, como a lista mostra. */
  name: z.string(),
  /** Posição da linha na lista, quando dá para ler. */
  index: z.number().int().nonnegative().optional(),
  /** A conversa está não lida agora (o emblema apareceu, ou ela já estava assim). */
  markedUnread: z.literal(true),
  /** A conversa já estava não lida: nenhum item do menu foi clicado. */
  alreadyUnread: z.literal(true).optional(),
  /** A aba estava em segundo plano: só as conversas já montadas na lista foram procuradas. */
  tabHidden: z.literal(true).optional(),
});
export type MarkUnreadResult = z.infer<typeof markUnreadResultSchema>;

/** Entrada da tool mark_unread no MCP. */
export const markUnreadToolInputSchema = z.object({
  chat: z.string().min(1).max(CHAT_NAME_MAX).describe('Nome da conversa, como o list_chats mostra.'),
  index: z.number().int().nonnegative().optional()
    .describe('Posição da conversa na lista (o index do list_chats). Use quando há conversas com o mesmo nome.'),
});
export type MarkUnreadToolInput = z.infer<typeof markUnreadToolInputSchema>;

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
