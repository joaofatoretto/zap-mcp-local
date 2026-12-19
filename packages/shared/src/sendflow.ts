// Fluxo do envio aprovado no painel (sessão 4.1): o fluxo do rascunho (runDraftFlow: abrir a conversa sem allowUnread, citar,
// digitar) e, só se a caixa ficou igual ao texto aprovado, o send_draft com o bilhete do envio. A bridge o roda quando a extensão
// manda send_approved; o service worker só deixa o send_draft chegar ao content script com o bilhete do envio aprovado em andamento.
// Sem dependências de Node.
import { runDraftFlow, thrownError } from './draftflow';
import type { DraftRpc } from './draftflow';
import type { ErrorCodeValue, OpenChatResult, ProtocolError, SendDraftResult, SendFlowOutcome } from './index';

export interface SendFlowArgs {
  chat: string;
  index?: number | undefined;
  text: string;
  quote?: string | undefined;
  /** Bilhete de uso único do envio (o service worker o criou ao começar este envio). */
  ticket: string;
  /** Sessão 4.2: conversa nova com um contato salvo (open_contact no lugar do open_chat). */
  newChat?: true | undefined;
}

type SendFailure = Extract<SendFlowOutcome, { ok: false }>;

// Literais (e não ErrorCode.X): index.ts reexporta este módulo e pode ainda não ter terminado de carregar quando ele é avaliado.
/**
 * Recusas do send_draft que com certeza vieram antes do Enter (nada foi enviado). Qualquer outro erro no send_draft (sem resposta,
 * SEND_NOT_CONFIRMED, a aba que sumiu no meio, um erro interno, um código desconhecido) vale como "não dá para saber se a mensagem
 * saiu": o usuário confere a conversa.
 */
const SEND_REFUSED_BEFORE_ENTER: ReadonlySet<string> = new Set<ErrorCodeValue>([
  'SEND_MISMATCH', 'SEND_NOT_AUTHORIZED', 'SEND_DAILY_CAP', 'RATE_LIMITED', 'BUSY', 'BAD_REQUEST', 'CHAT_NOT_OPEN', 'NO_WHATSAPP_TAB',
  'EXTENSION_NOT_CONNECTED', 'UNKNOWN_METHOD',
]);

/**
 * Roda o fluxo de envio e diz como terminou (sendFlowOutcomeSchema). Nunca abre conversa não lida (o open_chat vai sem allowUnread
 * nem allowMarked, com verifyRow: a conversa já aberta também tem a linha conferida; uma aberta com não lidas para o fluxo antes de
 * citar e digitar, com CHAT_UNREAD no passo open).
 * O send_draft só é chamado se o type_draft digitou e conferiu a caixa (verified); senão o Enter não é apertado.
 */
export async function runSendFlow(rpc: DraftRpc, args: SendFlowArgs): Promise<SendFlowOutcome> {
  const quoting = args.quote !== undefined;
  const draft = await runDraftFlow(rpc, {
    chat: args.chat, text: args.text,
    ...(args.index === undefined ? {} : { index: args.index }),
    ...(quoting ? { quote: args.quote } : {}),
    // A conversa tem que estar lida: o open_chat confere a linha mesmo no atalho "já aberta" (verifyRow; nunca com allowUnread nem
    // allowMarked, que este objeto nunca leva). O open_contact não recebe verifyRow.
    // Conversa nova: a lista das não lidas antes do open_contact não pode ter sido lida com a aba escondida nem noutro filtro
    // (strictUnreadList).
    ...(args.newChat === true ? { newChat: true as const, strictUnreadList: true as const } : { verifyRow: true as const }),
  });
  if (!draft.ok) {
    const typedLeft = draft.stage === 'type' && (draft.unknown === true || draft.error.code === 'DRAFT_INTERRUPTED');
    return { ...draft, ...(typedLeft ? { typedLeft: true as const } : {}) };
  }
  const kept = quoting ? ('kept' as const) : ('none' as const);
  const fail = (error: ProtocolError, extra: Partial<Omit<SendFailure, 'ok' | 'stage' | 'error'>> = {}): SendFailure =>
    ({ ok: false, stage: 'send', error, quote: kept, typedLeft: true, ...extra });
  const opened: OpenChatResult = draft.opened;
  if (!draft.typed.verified) {
    return {
      ok: false, stage: 'type', quote: kept, typedLeft: true,
      error: {
        code: 'SEND_MISMATCH',
        message: 'Depois da digitação, a caixa não ficou igual ao texto aprovado: o Enter não foi apertado (nada foi enviado). Confira a caixa de texto da conversa.',
      },
    };
  }
  let r;
  try {
    r = await rpc('send_draft', { chat: draft.typed.chat, ticket: args.ticket });
  } catch (err) {
    return fail(thrownError(err), { unknown: true, thrown: true });
  }
  if (!r.ok) return fail(r.error, SEND_REFUSED_BEFORE_ENTER.has(r.error.code) ? {} : { unknown: true });
  return { ok: true, opened, sent: r.result as SendDraftResult };
}
