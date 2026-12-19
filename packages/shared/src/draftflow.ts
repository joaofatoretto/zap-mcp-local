// Fluxo do rascunho (sessões 2.1, 2.4 e 2.3): abrir a conversa, citar a mensagem (com quote), digitar e, se a digitação falhar sem
// ter digitado nada, cancelar a citação que nós criamos. Um só fluxo para o draft_reply do MCP e para o aceite do painel (que a
// bridge roda): quem chama passa o rpc (cada passo é um RPC à extensão) e formata o resultado. Uma falha depois de abrir a conversa
// traz opened (sessão 2.5), para quem chama devolver a marca de não lida (remarkflow.ts). Sem dependências de Node.
import { LIST_CHATS_MAX_LIMIT, contactNameSchema, draftTextSchema, foldChatName, listChatsResultSchema, messageIdSchema } from './index';
import type {
  DraftFlowOutcome, ErrorCodeValue, OpenChatResult, ProtocolError, QuoteFingerprint, QuoteMessageResult, RpcResponse, TypeDraftResult,
} from './index';

/** Um RPC à extensão. Pode lançar (no MCP, BridgeError: a bridge caiu ou não respondeu): vira falha com thrown. */
export type DraftRpc = (method: string, params: unknown) => Promise<RpcResponse>;

export interface DraftFlowArgs {
  chat: string;
  index?: number | undefined;
  text: string;
  /** id da mensagem a citar. */
  quote?: string | undefined;
  /** Só o draft_reply do MCP (com autorização explícita do usuário); o aceite do painel nunca passa. */
  allowUnread?: boolean | undefined;
  /**
   * Sessão 2.5, só o aceite do painel: o open_chat abre também uma conversa só marcada como não lida (a bolinha, sem contagem); quem
   * chama devolve a marca no fim (opened.wasUnread). Vai só ao open_chat (o quote_message e o type_draft continuam recusando não
   * lidas abaixo da tela). Ignorado com newChat.
   */
  allowMarked?: true | undefined;
  /**
   * Sessão 4.2: chat é um contato salvo (pelo nome que o usuário deu); a conversa é aberta com open_contact (pesquisa do painel
   * "Nova conversa") em vez do open_chat, depois de um list_chats das não lidas (uma com esse nome: CHAT_UNREAD, nada aberto). Sem
   * index, quote nem allowUnread.
   */
  newChat?: true | undefined;
  /**
   * Sessão 4.1, só o envio aprovado (runSendFlow): a conversa tem que estar lida. Vai ao open_chat (nunca ao open_contact), que no
   * atalho "já aberta" confere a linha da conversa na lista em vez de aceitar sem vê-la; e, depois de abrir, um opened com unreadRow
   * ou wasUnread (defesa em profundidade: o open_chat sem allowUnread nem allowMarked não os devolve) para o fluxo com CHAT_UNREAD
   * antes de citar e digitar.
   */
  verifyRow?: true | undefined;
  /**
   * Sessão 4.1, só o envio aprovado com newChat (runSendFlow): a lista das não lidas que vem antes do open_contact não pode ter
   * parado por aba em segundo plano (stop hidden: só as ~23 linhas montadas do topo foram vistas) nem ter sido lida noutro filtro
   * (otherFilter): senão o fluxo para sem abrir nada (CHAT_OPEN_FAILED). Parar no tempo, na lista parada ou no limite segue, como no
   * aceite (sessão 4.2): com a lista do tamanho da de um usuário real (centenas de conversas), o list_chats quase nunca chega ao fim
   * no prazo, e exigir o fim faria todo envio para conversa nova falhar. Limite conhecido: uma conversa que já existe com não lidas
   * além do trecho lido ainda pode ser aberta pelo clique no contato (veja docs/arquitetura.md).
   */
  strictUnreadList?: true | undefined;
}

/** O envio para conversa nova não conseguiu ler a lista das não lidas de um jeito que valha: nada foi aberto. */
export const UNREAD_LIST_INCOMPLETE_MESSAGE =
  'Para mandar a uma conversa nova, o Zap lê antes a lista das conversas não lidas (para não abrir uma conversa que já existe com ' +
  'mensagens não lidas), e desta vez ela não pôde ser lida (aba do WhatsApp em segundo plano, ou outro filtro da lista ligado): nada ' +
  'foi aberto, digitado nem enviado. Deixe a aba do WhatsApp visível, com o filtro "Tudo", e tente de novo.';

/** O fluxo com verifyRow abriu (ou achou aberta) uma conversa com não lidas: para antes de citar e digitar. */
export const VERIFY_ROW_UNREAD_MESSAGE =
  'A conversa tem mensagens não lidas (a linha dela na lista mostra não lida): o fluxo parou antes de citar e digitar; nada foi digitado nem enviado.';

type DraftFailure = Extract<DraftFlowOutcome, { ok: false }>;

// Literais (e não ErrorCode.X): index.ts reexporta este módulo e pode ainda não ter terminado de carregar quando ele é avaliado.
/** Sem resposta da extensão: não dá para saber como o passo terminou. */
const UNKNOWN_CODES: ReadonlySet<string> = new Set<ErrorCodeValue>(['TIMEOUT', 'EXTENSION_DISCONNECTED']);
/** Códigos do type_draft em que algo pode ter sido digitado (a citação não pode ser cancelada sem olhar). */
const MAYBE_TYPED_CODES: ReadonlySet<string> = new Set<ErrorCodeValue>(['DRAFT_INTERRUPTED', 'TIMEOUT', 'EXTENSION_DISCONNECTED']);

/** Um erro lançado pelo rpc como erro do protocolo: com code (BridgeError), ele e a mensagem; sem, INTERNAL. */
export function thrownError(err: unknown): ProtocolError {
  const e = err as { code?: unknown; message?: unknown } | null | undefined;
  if (e && typeof e === 'object' && typeof e.code === 'string') return { code: e.code, message: String(e.message) };
  return { code: 'INTERNAL', message: 'Erro inesperado: ' + (e && typeof e === 'object' ? String(e.message) : String(err)) };
}

type Step = { ok: true; result: unknown } | { ok: false; error: ProtocolError; thrown?: true };

/**
 * Roda o fluxo do rascunho e diz como terminou (draftFlowOutcomeSchema). Nunca envia nada. O texto é conferido antes de abrir a
 * conversa (BAD_REQUEST, sem repetir o texto); quem chama pode conferir antes com mensagens próprias. Com quote, cita a mensagem
 * (quote_message) antes de digitar; se o type_draft falhar sem ter digitado (nem DRAFT_INTERRUPTED nem sem resposta), cancela a
 * citação que criamos (não a que já estava lá, alreadyQuoted) com a impressão digital dela.
 */
export async function runDraftFlow(rpc: DraftRpc, args: DraftFlowArgs): Promise<DraftFlowOutcome> {
  const fail = (stage: DraftFailure['stage'], error: ProtocolError, extra: Partial<Omit<DraftFailure, 'ok' | 'stage' | 'error'>> = {}): DraftFailure =>
    ({ ok: false, stage, error, quote: 'none', ...extra });
  if (!draftTextSchema.safeParse(args.text).success) {
    return fail('open', {
      code: 'BAD_REQUEST',
      message: 'Texto inválido para o rascunho (1 a 4000 caracteres, não vazio, sem caracteres de controle como tab). Nada foi aberto nem digitado.',
    });
  }
  if (args.quote !== undefined && !messageIdSchema.safeParse(args.quote).success) {
    return fail('open', { code: 'BAD_REQUEST', message: 'quote inválido (o id de uma mensagem como o read_messages devolve). Nada foi aberto nem digitado.' });
  }
  if (args.newChat === true) {
    if (args.index !== undefined || args.quote !== undefined || args.allowUnread !== undefined) {
      return fail('open', { code: 'BAD_REQUEST', message: 'Conversa nova com contato: sem index, quote nem allowUnread. Nada foi aberto nem digitado.' });
    }
    if (!contactNameSchema.safeParse(args.chat).success) {
      return fail('open', {
        code: 'BAD_REQUEST',
        message: 'Nome de contato inválido para conversa nova (sem @, sem forma de telefone, no máximo 5 dígitos e 100 caracteres). Nada foi aberto nem digitado.',
      });
    }
  }
  const step = async (method: string, params: unknown): Promise<Step> => {
    try {
      const r = await rpc(method, params);
      return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error };
    } catch (err) {
      return { ok: false, error: thrownError(err), thrown: true };
    }
  };
  const thrown = (s: { thrown?: true }) => (s.thrown ? { thrown: true as const } : {});
  const allow = args.allowUnread === undefined ? {} : { allowUnread: args.allowUnread };

  if (args.newChat === true) {
    // Conversa nova (sessão 4.2): o open_contact só vê as não lidas de uma conversa que já existe se a linha dela estiver montada na
    // lista (cerca de uma tela). Antes dele, a lista das não lidas (o list_chats do triage_unread: percorre a lista sem abrir nada);
    // uma com o mesmo nome (sem maiúsculas nem acentos) para o fluxo com CHAT_UNREAD. Falha fechada: sem a lista, nada é aberto. Uma
    // lista incompleta (stop time, stalled ou hidden: com a aba escondida, só as do topo) segue: o open_contact ainda confere as linhas
    // montadas. Conversas arquivadas não estão na lista.
    const l = await step('list_chats', { unreadOnly: true, limit: LIST_CHATS_MAX_LIMIT });
    if (!l.ok) return fail('open', l.error, thrown(l));
    const list = listChatsResultSchema.safeParse(l.result);
    if (!list.success) {
      return fail('open', {
        code: 'INVALID_RESPONSE',
        message: 'A lista das conversas não lidas veio fora do formato: não dá para saber se a conversa já existe com não lidas. Nada foi aberto nem digitado.',
      });
    }
    const want = foldChatName(args.chat);
    if (list.data.chats.some((c) => foldChatName(c.name) === want)) {
      return fail('open', {
        code: 'CHAT_UNREAD',
        message: 'Já existe uma conversa com esse nome com mensagens não lidas; nada foi aberto nem digitado.',
      });
    }
    if (args.strictUnreadList === true && (list.data.stop === 'hidden' || list.data.otherFilter === true)) {
      return fail('open', { code: 'CHAT_OPEN_FAILED', message: UNREAD_LIST_INCOMPLETE_MESSAGE });
    }
  }
  const o = args.newChat === true
    ? await step('open_contact', { name: args.chat })
    : await step('open_chat', {
      name: args.chat,
      ...(args.index === undefined ? {} : { index: args.index }),
      ...allow,
      ...(args.allowMarked === true ? { allowMarked: true } : {}),
      ...(args.verifyRow === true ? { verifyRow: true } : {}),
    });
  if (!o.ok) return fail('open', o.error, thrown(o));
  const opened = o.result as OpenChatResult;
  if (args.verifyRow === true && (opened.unreadRow === true || opened.wasUnread === true)) {
    return fail('open', { code: 'CHAT_UNREAD', message: VERIFY_ROW_UNREAD_MESSAGE }, { opened });
  }
  // Daqui em diante a conversa já foi aberta: toda falha leva opened (quem chama pode precisar devolver a marca de não lida).
  const failOpened = (stage: 'quote' | 'type', error: ProtocolError, extra: Partial<Omit<DraftFailure, 'ok' | 'stage' | 'error'>> = {}): DraftFailure =>
    fail(stage, error, { ...extra, opened });

  // Com quote: cita a mensagem antes de digitar. created: fomos nós que pusemos a citação na caixa (não alreadyQuoted).
  let created = false;
  let fingerprint: QuoteFingerprint = {};
  if (args.quote !== undefined) {
    const q = await step('quote_message', { chat: opened.name, id: args.quote, ...allow });
    if (!q.ok) {
      // Sem resposta, ou QUOTE_LEFT_PENDING: uma citação nossa pode ter ficado na caixa.
      if (q.thrown || UNKNOWN_CODES.has(q.error.code)) return failOpened('quote', q.error, { unknown: true, ...thrown(q), quote: 'maybe_left' });
      if (q.error.code === 'QUOTE_LEFT_PENDING') return failOpened('quote', q.error, { quote: 'maybe_left' });
      return failOpened('quote', q.error);
    }
    const quoted = q.result as QuoteMessageResult;
    created = quoted.alreadyQuoted !== true;
    const { id: _id, ...rest } = quoted.quoting;
    fingerprint = rest;
  }

  const t = await step('type_draft', {
    chat: opened.name,
    text: args.text,
    ...allow,
    ...(args.quote === undefined ? {} : { quote: args.quote }),
  });
  if (!t.ok) {
    // A digitação pode ter deixado texto na caixa: a citação que criamos fica (o texto pode estar com ela).
    const kept = created ? ('kept' as const) : ('none' as const);
    if (t.thrown || UNKNOWN_CODES.has(t.error.code)) return failOpened('type', t.error, { unknown: true, ...thrown(t), quote: kept });
    if (MAYBE_TYPED_CODES.has(t.error.code)) return failOpened('type', t.error, { quote: kept });
    if (!created || args.quote === undefined) return failOpened('type', t.error);
    // Falhou sem digitar nada: tira a citação que nós criamos. A impressão digital (quoting sem o id) deixa a limpeza funcionar
    // mesmo se a mensagem saiu da tela.
    const c = await step('cancel_quote', { chat: opened.name, id: args.quote, quoting: fingerprint });
    return c.ok ? failOpened('type', t.error, { quote: 'cancelled' }) : failOpened('type', t.error, { quote: 'left', quoteCleanupError: c.error });
  }
  return { ok: true, opened, typed: t.result as TypeDraftResult };
}
