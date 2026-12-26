// Fluxo do envio aprovado no painel (sessão 4.1): o fluxo do rascunho (runDraftFlow: abrir a conversa sem allowUnread, citar,
// digitar) e, só se a caixa ficou igual ao texto aprovado, o send_draft com o bilhete do envio. A bridge o roda quando a extensão
// manda send_approved; o service worker só deixa o send_draft chegar ao content script com o bilhete do envio aprovado em andamento.
// Sessão 4.4: com saveContact (só num número novo), depois do send_draft verificado, o save_contact com o mesmo bilhete; a falha
// dele não é falha do envio (a mensagem já saiu): vai em contact. Sem dependências de Node.
import { VERIFY_ROW_UNREAD_MESSAGE, runDraftFlow, thrownError, typedCleared } from './draftflow';
import type { DraftRpc } from './draftflow';
import { contactNameSchema, openChatResultSchema, saveContactResultSchema } from './index';
import type { ErrorCodeValue, NumberProfile, OpenChatResult, ProtocolError, ReactionTarget, SaveContactOutcome, SendDraftResult, SendFlowOutcome } from './index';

export interface SendFlowArgs {
  chat: string;
  index?: number | undefined;
  text: string;
  quote?: string | undefined;
  /**
   * Sessão 2.7: o modo dos emoticons do rascunho aprovado (ausente: literal). Vai só ao type_draft: o do send_draft (o Enter) sai da fila
   * da extensão, nunca daqui.
   */
  emojiConversion?: true | undefined;
  /** Sessão 4.12: uma reação (text é o emoji, quote a mensagem). O que vai à aba sai da fila da extensão. */
  reaction?: ReactionTarget | undefined;
  /** Bilhete de uso único do envio (o service worker o criou ao começar este envio). */
  ticket: string;
  /** Sessão 4.2: conversa nova com um contato salvo (open_contact no lugar do open_chat). */
  newChat?: true | undefined;
  /** Sessão 4.3: conversa nova com um número não salvo (check_new_chat {number} e open_number no lugar do open_chat). */
  newNumber?: true | undefined;
  /** Sessão 4.3, só com newNumber: o perfil que o usuário confirmou (o do rascunho aprovado, da fila da extensão). */
  profile?: NumberProfile | undefined;
  /**
   * Sessão 4.4, só com newNumber: o nome com que o número é salvo como contato (contactNameSchema; o do rascunho aprovado, da fila da
   * extensão). O save_contact só é chamado depois de um send_draft ok e verificado.
   */
  saveContact?: string | undefined;
}

type SendFailure = Extract<SendFlowOutcome, { ok: false }>;

// Literais (e não ErrorCode.X): index.ts reexporta este módulo e pode ainda não ter terminado de carregar quando ele é avaliado.
/**
 * Recusas do send_draft que com certeza vieram antes do Enter (nada foi enviado). Qualquer outro erro no send_draft (sem resposta,
 * SEND_NOT_CONFIRMED, a aba que sumiu no meio, um erro interno, um código desconhecido) vale como "não dá para saber se a mensagem
 * saiu": o usuário confere a conversa.
 */
const SEND_REFUSED_BEFORE_ENTER: ReadonlySet<string> = new Set<ErrorCodeValue>([
  'SEND_MISMATCH', 'SEND_SUGGESTIONS_OPEN', 'SEQUENCE_INTERRUPTED', 'SEND_NOT_AUTHORIZED', 'SEND_DAILY_CAP', 'SEND_HOURLY_CAP', 'RATE_LIMITED', 'BUSY', 'BAD_REQUEST', 'CHAT_NOT_OPEN',
  'NO_WHATSAPP_TAB', 'WHATSAPP_TAB_DISCARDED', 'EXTENSION_NOT_CONNECTED', 'UNKNOWN_METHOD',
  // Sessão 4.3: o teto de envios a números novos, conferido no authorize, antes de ir à aba.
  'NEW_NUMBER_DAILY_CAP',
  // Sessão 4.21: uma mensagem sem clique que voltou a pedi-lo, no authorize ou na última pergunta antes do Enter.
  'AUTO_HELD',
]);

/** O mesmo para uma reação (sessão 4.12): estes códigos, o content script só dá antes de clicar num emoji. */
const REACTION_REFUSED_BEFORE_CLICK: ReadonlySet<string> = new Set<ErrorCodeValue>([
  'REACTION_FAILED', 'REACTION_EXISTS', 'MESSAGE_NOT_FOUND', 'CHAT_MISMATCH', 'CHAT_UNREAD',
]);

/**
 * Uma reação aprovada (sessão 4.12): abre a conversa como o envio (sem allowUnread, com a linha conferida) e, no lugar de citar, digitar e
 * apertar Enter, manda o mesmo último passo com o bilhete (send_draft): o service worker o autoriza (bilhete, conversa, tetos) e manda à
 * aba a reação da fila dele. A caixa de texto nunca é tocada.
 */
async function runReactionFlow(rpc: DraftRpc, args: SendFlowArgs): Promise<SendFlowOutcome> {
  const fail = (stage: 'open' | 'send', error: ProtocolError, extra: Partial<Omit<SendFailure, 'ok' | 'stage' | 'error'>> = {}): SendFailure =>
    ({ ok: false, stage, error, quote: 'none', ...extra });
  if (args.newChat === true || args.newNumber === true || args.saveContact !== undefined || args.quote === undefined) {
    return fail('open', { code: 'BAD_REQUEST', message: 'Uma reação é só a uma mensagem de uma conversa da lista. Nada foi aberto.' });
  }
  let o;
  try {
    o = await rpc('open_chat', { name: args.chat, ...(args.index === undefined ? {} : { index: args.index }), verifyRow: true });
  } catch (err) {
    return fail('open', thrownError(err), { unknown: true, thrown: true });
  }
  if (!o.ok) return fail('open', o.error, o.error.code === 'TIMEOUT' || o.error.code === 'EXTENSION_DISCONNECTED' ? { unknown: true } : {});
  const opened = openChatResultSchema.safeParse(o.result);
  if (!opened.success) return fail('open', { code: 'INVALID_RESPONSE', message: 'A abertura da conversa veio fora do formato. Nenhuma reação foi feita.' });
  if (opened.data.unreadRow === true || opened.data.wasUnread === true) return fail('open', { code: 'CHAT_UNREAD', message: VERIFY_ROW_UNREAD_MESSAGE });
  let r;
  try {
    r = await rpc('send_draft', { chat: opened.data.name, ticket: args.ticket });
  } catch (err) {
    return fail('send', thrownError(err), { unknown: true, thrown: true });
  }
  if (!r.ok) {
    return fail('send', r.error, SEND_REFUSED_BEFORE_ENTER.has(r.error.code) || REACTION_REFUSED_BEFORE_CLICK.has(r.error.code) ? {} : { unknown: true });
  }
  return { ok: true, opened: opened.data, sent: r.result as SendDraftResult };
}

/**
 * Recusas do save_contact que com certeza vieram antes do clique em salvar (nada foi salvo). Qualquer outro erro (sem resposta,
 * CONTACT_SAVE_UNCONFIRMED, a aba que sumiu no meio, um erro interno, um código desconhecido) vale como "pode ter salvo". O content
 * script só devolve estes códigos antes do clique; depois dele, só o resultado ou CONTACT_SAVE_UNCONFIRMED.
 */
const SAVE_REFUSED_BEFORE_CLICK: ReadonlySet<string> = new Set<ErrorCodeValue>([
  'CONTACT_FORM_UNEXPECTED', 'CONTACT_EXISTS', 'CONTACT_SAVE_NOT_AUTHORIZED', 'CHAT_MISMATCH', 'CHAT_NOT_OPEN', 'TAB_HIDDEN', 'BUSY',
  'RATE_LIMITED', 'BAD_REQUEST', 'NO_WHATSAPP_TAB', 'WHATSAPP_TAB_DISCARDED', 'EXTENSION_NOT_CONNECTED', 'UNKNOWN_METHOD',
]);

/** O envio saiu sem ser verificado: o save_contact não é chamado. */
export const CONTACT_SAVE_SKIPPED_MESSAGE =
  'A mensagem saiu, mas não deu para conferir que ela apareceu na conversa: o contato não foi salvo. Confira a conversa e salve o contato à mão, se quiser.';

/** O passo save_contact, depois do send_draft ok e verificado. Nunca lança. */
async function saveContactStep(rpc: DraftRpc, chat: string, ticket: string): Promise<SaveContactOutcome> {
  let r;
  try {
    r = await rpc('save_contact', { chat, ticket });
  } catch (err) {
    return { ok: false, error: thrownError(err), unknown: true };
  }
  if (!r.ok) return SAVE_REFUSED_BEFORE_CLICK.has(r.error.code) ? { ok: false, error: r.error } : { ok: false, error: r.error, unknown: true };
  const parsed = saveContactResultSchema.safeParse(r.result);
  if (!parsed.success) {
    return {
      ok: false, unknown: true,
      error: { code: 'INVALID_RESPONSE', message: 'O save_contact respondeu fora do formato: não dá para saber se o contato foi salvo.' },
    };
  }
  return { ok: true, result: parsed.data };
}

/**
 * Roda o fluxo de envio e diz como terminou (sendFlowOutcomeSchema). Nunca abre conversa não lida (o open_chat vai sem allowUnread
 * nem allowMarked, com verifyRow: a conversa já aberta também tem a linha conferida; uma aberta com não lidas para o fluxo antes de
 * citar e digitar, com CHAT_UNREAD no passo open).
 * O send_draft só é chamado se o type_draft digitou e conferiu a caixa (verified); senão o Enter não é apertado.
 * Com saveContact (sessão 4.4; só com newNumber, senão BAD_REQUEST antes de qualquer RPC): depois do send_draft ok, o save_contact com
 * a conversa do type_draft e o mesmo bilhete, só se sent.verified for true (senão contact CONTACT_SAVE_SKIPPED, sem RPC). O envio
 * continua ok qualquer que seja o resultado do salvar (contact).
 */
export async function runSendFlow(rpc: DraftRpc, args: SendFlowArgs): Promise<SendFlowOutcome> {
  if (args.reaction !== undefined) return runReactionFlow(rpc, args);
  if (args.saveContact !== undefined) {
    // As mensagens nunca repetem o nome.
    if (args.newNumber !== true) {
      return {
        ok: false, stage: 'open', quote: 'none',
        error: { code: 'BAD_REQUEST', message: 'saveContact só vale numa conversa nova com número. Nada foi aberto nem digitado.' },
      };
    }
    if (!contactNameSchema.safeParse(args.saveContact).success) {
      return {
        ok: false, stage: 'open', quote: 'none',
        error: {
          code: 'BAD_REQUEST',
          message: 'Nome inválido para salvar o contato (sem @, sem forma de telefone, no máximo 5 dígitos e 100 caracteres). Nada foi aberto nem digitado.',
        },
      };
    }
  }
  const quoting = args.quote !== undefined;
  const draft = await runDraftFlow(rpc, {
    chat: args.chat, text: args.text,
    ...(args.index === undefined ? {} : { index: args.index }),
    ...(quoting ? { quote: args.quote } : {}),
    ...(args.emojiConversion === true ? { emojiConversion: true as const } : {}),
    // A conversa tem que estar lida: o open_chat confere a linha mesmo no atalho "já aberta" (verifyRow; nunca com allowUnread nem
    // allowMarked, que este objeto nunca leva). O open_contact não recebe verifyRow: na conversa nova, o check_new_chat (sessão 4.6)
    // confere antes, pela pesquisa da lista, que não há conversa com esse nome não lida. Com número (sessão 4.3), o mesmo: o
    // check_new_chat {number} confere antes do open_number, que também não recebe verifyRow. newChat, newNumber e profile vão como
    // vieram (o runDraftFlow recusa as combinações inválidas, sem nenhum RPC).
    ...(args.newChat === true ? { newChat: true as const } : {}),
    ...(args.newNumber === true ? { newNumber: true as const } : {}),
    ...(args.profile === undefined ? {} : { profile: args.profile }),
    ...(args.newChat === true || args.newNumber === true ? {} : { verifyRow: true as const }),
  });
  if (!draft.ok) {
    // Sessão 4.5: um DRAFT_INTERRUPTED em que a extensão já apagou o que digitou (a caixa ficou vazia) não deixa texto na caixa.
    const typedLeft = draft.stage === 'type' && (draft.unknown === true || (draft.error.code === 'DRAFT_INTERRUPTED' && !typedCleared(draft.error)));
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
  const sent = r.result as SendDraftResult;
  if (args.saveContact === undefined) return { ok: true, opened, sent };
  // A mensagem saiu: daqui em diante o envio é ok. Só um envio verificado (a mensagem nova apareceu na conversa) salva o contato.
  const contact: SaveContactOutcome = (sent as { verified?: unknown } | null)?.verified === true
    ? await saveContactStep(rpc, draft.typed.chat, args.ticket)
    : { ok: false, error: { code: 'CONTACT_SAVE_SKIPPED', message: CONTACT_SAVE_SKIPPED_MESSAGE } };
  return { ok: true, opened, sent, contact };
}
