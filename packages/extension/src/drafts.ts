import {
  SEQUENCE_MAX_MESSAGES, sequenceFits, sequenceMoreSchema,
  DRAFT_QUEUE_MAX, DRAFT_STATUSES, DRAFT_TEXT_MAX, ErrorCode, NUMBER_CHECK_TTL_MS, chatNameKey, contactNameSchema, dataOriginsSchema, draftIdSchema, draftPayloadSchema, draftTextSchema, proposeDraftParamsSchema,
  typedCleared,
} from '@zap/shared';
import type {
  AcceptRemark, DataOrigins, DraftPayload, DraftStatus, DraftSummary, ListDraftsResult, NumberProfile, ProposeDraftResult, ProtocolError, ReactionTarget,
} from '@zap/shared';
import type { HoldReason } from './autopilot';
import type { AcceptReply } from './connection';
import type { TypingEnd } from './typingend';

/**
 * Fila de rascunhos do painel (sessão 2.3). Mora no service worker, guardada no chrome.storage.session (só memória: some quando o
 * Chrome fecha). O texto é dado privado: nada daqui vai para console nem para mensagem de erro. Módulo puro: o armazenamento e o
 * relógio são injetados, para testar sem o Chrome.
 */

/** Chaves do chrome.storage.session (o painel lê as mesmas). */
export const DRAFTS_KEY = 'drafts';
export const LAST_ACCEPT_KEY = 'lastAccept';

/**
 * Um 'accepting' mais velho que isto (passou com folga do prazo do aceite, ACCEPT_TIMEOUT_MS) sobrou de um service worker que morreu
 * no meio: vira 'failed'.
 */
export const STALE_ACCEPT_MS = 6 * 60_000;

/** Código local (não vem da bridge) do aceite que sobrou de um service worker que morreu. */
export const ACCEPT_LOST = 'ACCEPT_LOST';

export interface DraftEntry {
  id: string;
  chat: string;
  index?: number;
  text: string;
  /**
   * Sessão 4.13: uma sequência: as mensagens depois da primeira (text), na ordem. Só se aprova (não se aceita: a caixa guarda uma mensagem
   * só), e nunca com newNumber nem numa reação. A citação (quote) é da primeira.
   */
  more?: string[];
  /**
   * Sessão 4.13: voltou de uma sequência que parou sem dar para saber se a primeira mensagem daqui já tinha saído. Não se aprova nem se
   * aceita até o usuário dizer (resolveSent): uma que saiu nunca se repete.
   */
  maybeSent?: true;
  quote?: string;
  /**
   * Sessão 2.7: os emoticons do texto podem virar emoji (a opção de quem propôs). Ausente: o texto sai literal, também num rascunho que
   * já estava na fila antes desta sessão. O cartão diz qual vale; editar o texto não muda o modo.
   */
  emojiConversion?: true;
  /** Sessão 4.12: uma reação: text é o emoji, quote a mensagem, e aqui a mensagem como o cartão a mostra. Não se aceita nem se edita. */
  reaction?: ReactionTarget;
  /**
   * Sessão 4.2: conversa nova com um contato salvo; chat é o nome do contato como o usuário disse ao Claude. O aceite e o envio abrem
   * a conversa pela pesquisa de "Nova conversa" (open_contact). Sem index nem quote.
   */
  newChat?: true;
  /**
   * Sessão 4.3: conversa nova com um número não salvo; chat é o número na forma canônica (e164Schema), que o usuário deu e conferiu
   * com o lookup_number. O aceite e o envio abrem a conversa pelo painel "Nova conversa" (check_new_chat {number} e open_number). Sem
   * index, quote nem newChat, e sempre com profile.
   */
  newNumber?: true;
  /**
   * Sessão 4.3, só com newNumber: o que o WhatsApp mostrou para o número na consulta (texto de terceiros), anexado pelo service
   * worker a partir da própria consulta guardada (numberchecks.ts), nunca vindo de quem propõe. O open_number só clica se o WhatsApp
   * ainda mostrar esse perfil; o painel o mostra por textContent.
   */
  profile?: NumberProfile;
  /**
   * Sessão 4.4, só com newNumber: o nome com que o número é salvo como contato no envio aprovado (e verificado). Veio de quem propôs
   * (montado do que o usuário disse; contactNameSchema), nunca da tela. O aceite (só digitar) nunca salva: o payloadOf daqui não o leva.
   */
  saveContact?: string;
  /**
   * Sessão 4.7, só com newNumber e nunca junto de saveContact: o nome que o Claude propôs e o usuário desmarcou no cartão ("Salvar
   * contato como …"). saveContact continua querendo dizer "vai salvar" em todo lugar: desmarcar move o nome para cá (e o tira de
   * saveContact), marcar de novo o devolve (o mesmo nome, nunca outro). Nunca vai à bridge nem vem do propose_draft.
   */
  declinedContact?: string;
  /**
   * Sessão 4.7, só com declinedContact: uma proposta nova do Claude com saveContact substituiu um rascunho que o usuário tinha
   * desmarcado, e ficou desmarcada também (o cartão diz isso). Sai quando o usuário mexe na caixa.
   */
  contactKeptOff?: true;
  /**
   * Sessão 4.9, só com newNumber e com saveContact ou declinedContact: o opt-out da sincronização com o celular (syncContact false no
   * propose_draft), pedido do usuário para aquele contato. Ausente: o contato salvo sincroniza (SYNC_CONTACT_WITH_PHONE_DEFAULT, decisão
   * do usuário de 2026-12-22). Guardado só como false; acompanha o nome quando o usuário desmarca e marca de novo o salvar (setSaveContact
   * não mexe nele). Nunca vai à bridge (o payloadOf não o leva): o authorizeSave da fila de envios o põe no sync do content script.
   */
  syncContact?: false;
  /**
   * Sessão 4.17: de onde vieram a chave Pix, o telefone, o e-mail e o link do texto proposto, conferidos pelo MCP no banco local na hora da
   * proposta (os nomes são texto de terceiros). Só para o aviso do cartão: editar o texto não muda isto, e um dado que não está aqui
   * aparece como não conferido. Nunca vai à bridge no aceite nem no envio.
   */
  dataOrigins?: DataOrigins;
  /** Sessão 4.21: por que pediu o clique em vez de sair sem ele. Só o painel mostra. */
  held?: HoldReason;
  status: DraftStatus;
  /** Último aceite que falhou: o código e a mensagem para o usuário (pt-BR). */
  error?: ProtocolError;
  createdAt: number;
  updatedAt: number;
}

/** O último aceite que terminou, sem o texto. */
export type LastAccept = NonNullable<ListDraftsResult['lastAccept']>;
/** Como terminou a remarcação no fim do aceite (sessão 2.5), como o lastAccept a guarda. */
export type RemarkState = NonNullable<LastAccept['remark']>;
const REMARK_STATES: readonly RemarkState[] = ['ok', 'unconfirmed', 'failed'];

/** O remark da bridge como o lastAccept o guarda. */
export function remarkState(remark: AcceptRemark | undefined): RemarkState | undefined {
  if (!remark) return undefined;
  return remark.remarkedUnread === true ? 'ok' : remark.remarkedUnread === 'unconfirmed' ? 'unconfirmed' : 'failed';
}

/** A frase do painel sobre a marca de não lida da conversa, depois do aceite. */
export const REMARK_SENTENCES: Readonly<Record<RemarkState, string>> = {
  ok: 'A conversa continua marcada como não lida.',
  unconfirmed:
    'A conversa estava marcada como não lida: marquei de novo, mas com a aba do WhatsApp em segundo plano não deu para confirmar; ' +
    'confira a lista quando a aba estiver na frente.',
  failed:
    'A conversa estava marcada como não lida e não consegui devolver a marca: marque-a como não lida de novo no WhatsApp, se quiser.',
};

export interface DraftState {
  drafts: DraftEntry[];
  lastAccept?: LastAccept;
}

/** Onde a fila fica (chrome.storage.session no service worker). */
export interface DraftStore {
  load(): Promise<{ drafts?: unknown; lastAccept?: unknown }>;
  save(state: DraftState): Promise<void> | void;
}

export type QueueResult<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

const fail = (code: string, message: string): { ok: false; error: ProtocolError } => ({ ok: false, error: { code, message } });
const notFound = () => fail(ErrorCode.DRAFT_NOT_FOUND, 'Esse rascunho não está mais na fila (já foi aprovado, aceito ou descartado).');
const busyEntry = () => fail(ErrorCode.BUSY, 'Esse rascunho está sendo digitado agora; espere o aceite terminar.');

/**
 * Uma conversa da fila: o nome (chatNameKey: só o FE0E/FE0F não conta) e o index (homônimas). Um número novo (sessão 4.3) tem chave
 * própria (o número canônico): nunca se confunde com uma conversa da lista cujo nome seja um número.
 */
const chatKey = (d: { chat: string; index?: number | undefined; newNumber?: true | undefined; quote?: string | undefined; reaction?: ReactionTarget | undefined }): string =>
  // Sessão 4.12: uma reação por mensagem, ao lado do rascunho da conversa: uma não substitui o outro.
  d.reaction ? JSON.stringify(['reação', chatNameKey(d.chat), d.index ?? null, d.quote]) : d.newNumber ? JSON.stringify(['número', d.chat]) : JSON.stringify([chatNameKey(d.chat), d.index ?? null]);

/** Explica por que um texto de rascunho não vale (sem repetir o texto). null: vale. */
export function draftTextProblem(text: string): string | null {
  if (draftTextSchema.safeParse(text).success) return null;
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized.trim() === '') return 'O texto não pode ficar em branco.';
  if (normalized.length > DRAFT_TEXT_MAX) return 'O texto passa de ' + DRAFT_TEXT_MAX + ' caracteres.';
  return 'O texto tem um caractere de controle (como tab); use só texto e quebras de linha.';
}

/**
 * Sessão 4.7: o declinedContact de uma entrada lida do storage (rascunho ou envio; sends.ts usa o mesmo). Só com newNumber, nunca junto
 * de saveContact, e com um nome válido (contactNameSchema); senão null: a entrada inteira sai (falha fechada, como as outras regras:
 * nunca fica uma entrada em que não dá para saber se o usuário desmarcou o salvar).
 */
export function parseDeclined(
  r: Record<string, unknown>, payload: { newNumber?: true | undefined; saveContact?: string | undefined },
): { declinedContact?: string } | null {
  if (r.declinedContact === undefined) return {};
  if (payload.newNumber !== true || payload.saveContact !== undefined) return null;
  const name = contactNameSchema.safeParse(r.declinedContact);
  return name.success ? { declinedContact: name.data } : null;
}

/**
 * Sessão 4.9: o syncContact de uma entrada lida do storage (rascunho ou envio; sends.ts usa o mesmo). Só false, só com newNumber e com um
 * nome proposto (saveContact ou declinedContact); qualquer outra coisa (true, outro valor, sem nome, sem newNumber) é null: a entrada
 * inteira sai, como as outras regras. Falha fechada no sentido de não fazer o que o usuário não quis: uma entrada estragada nunca vira
 * um contato salvo e sincronizado em silêncio, nem um salvo sem sincronizar que ninguém pediu.
 */
export function parseSyncContact(
  r: Record<string, unknown>,
  entry: { newNumber?: true | undefined; saveContact?: string | undefined; declinedContact?: string | undefined },
): { syncContact?: false } | null {
  if (r.syncContact === undefined) return {};
  if (r.syncContact !== false || entry.newNumber !== true) return null;
  if (entry.saveContact === undefined && entry.declinedContact === undefined) return null;
  return { syncContact: false };
}

/**
 * Sessão 4.9: o syncContact de uma entrada que passa de uma fila para a outra (aprovação, cancelamento, resumo): só false e só com
 * newNumber e um nome proposto, senão nada.
 */
export function syncOf(e: {
  newNumber?: true | undefined; saveContact?: string | undefined; declinedContact?: string | undefined; syncContact?: false | undefined;
}): { syncContact?: false } {
  return e.newNumber && (e.saveContact !== undefined || e.declinedContact !== undefined) && e.syncContact === false
    ? { syncContact: false } : {};
}

/** Sessão 2.7: o modo dos emoticons de uma entrada que passa adiante (payload, aprovação, cancelamento, resumo): só true viaja. */
export function emojiOf(e: { emojiConversion?: true | undefined }): { emojiConversion?: true } {
  return e.emojiConversion === true ? { emojiConversion: true } : {};
}

/** Sessão 4.17: a origem dos dados, numa entrada que passa adiante. Estragada, só ela sai: é um aviso, e o cartão diz que não conferiu. */
export function originsOf(e: { dataOrigins?: unknown }): { dataOrigins?: DataOrigins } {
  const parsed = e.dataOrigins === undefined ? undefined : dataOriginsSchema.safeParse(e.dataOrigins);
  return parsed?.success ? { dataOrigins: parsed.data } : {};
}

/** Sessão 4.21: por que pede o clique (só um texto para o painel: qualquer código curto; ele diz algo geral de um que não conhece). */
export function heldOf(e: { held?: unknown }): { held?: HoldReason } {
  return typeof e.held === 'string' && /^[a-z_]{1,32}$/.test(e.held) ? { held: e.held as HoldReason } : {};
}

/** Sessão 4.12: a mensagem de uma reação, numa entrada que passa adiante (payload, aprovação, cancelamento). */
export function reactionOf(e: { reaction?: ReactionTarget | undefined }): { reaction?: ReactionTarget } {
  return e.reaction ? { reaction: { ...e.reaction } } : {};
}
/** Sessão 4.13: todas as mensagens de uma entrada, na ordem (uma só, sem sequência). */
export const textsOf = (e: { text: string; more?: string[] | undefined }): string[] => [e.text, ...(e.more ?? [])];
/** Sessão 4.13: as mensagens de uma sequência depois da primeira, para uma entrada nova: nenhuma vira ausente. */
export const moreOf = (more: readonly string[] | undefined): { more?: string[] } => (more && more.length > 0 ? { more: [...more] } : {});

/**
 * Sessão 4.13: o more de uma entrada lida do storage (rascunho ou envio; sends.ts usa o mesmo). Estragado, com newNumber ou numa reação:
 * null, e a entrada inteira sai (nunca sai só a primeira mensagem de uma sequência como se fosse tudo).
 */
export function parseMore(
  r: Record<string, unknown>, payload: { text: string; newNumber?: true | undefined; reaction?: ReactionTarget | undefined },
): { more?: string[] } | null {
  if (r.more === undefined) return {};
  const more = sequenceMoreSchema.safeParse(r.more);
  if (!more.success || payload.newNumber || payload.reaction || !sequenceFits([payload.text, ...more.data])) return null;
  return { more: more.data };
}
const draftChanged = () => fail(ErrorCode.BAD_REQUEST, 'O rascunho mudou; confira e tente de novo.');
const resolveFirst = () => fail(ErrorCode.BAD_REQUEST, 'Antes, diga no cartão se a primeira mensagem já tinha saído.');
const notReaction = () => fail(ErrorCode.BAD_REQUEST, 'Uma reação não se aceita nem se edita: use "Reagir" ou "Descartar".');

/** Confere uma entrada lida do storage (pode ser de uma versão antiga ou estar estragada: descarta o que não serve). */
function parseEntry(raw: unknown): DraftEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = draftIdSchema.safeParse(r.id);
  const payload = draftPayloadSchema.safeParse({
    chat: r.chat, text: r.text,
    ...(r.index !== undefined ? { index: r.index } : {}),
    ...(r.quote !== undefined ? { quote: r.quote } : {}),
    // Sessão 2.7: um emojiConversion que não é true (estragado) faz o schema recusar a entrada.
    ...(r.emojiConversion !== undefined ? { emojiConversion: r.emojiConversion } : {}),
    // Sessão 4.12: uma reação estragada faz o schema recusar a entrada: nunca vira uma mensagem só com o emoji.
    ...(r.reaction !== undefined ? { reaction: r.reaction } : {}),
    // Um newChat que não é true (estragado) faz o schema recusar a entrada: nunca vira um rascunho de conversa da lista.
    ...(r.newChat !== undefined ? { newChat: r.newChat } : {}),
    // Sessão 4.3: newNumber estragado, sem o perfil, ou perfil sem newNumber: o schema recusa (a entrada sai; nunca vira um
    // rascunho de conversa da lista).
    ...(r.newNumber !== undefined ? { newNumber: r.newNumber } : {}),
    ...(r.profile !== undefined ? { profile: r.profile } : {}),
    // Sessão 4.4: saveContact estragado ou sem newNumber faz o schema recusar a entrada (sai da fila; nunca salva com um nome inválido).
    ...(r.saveContact !== undefined ? { saveContact: r.saveContact } : {}),
  });
  if (!id.success || !payload.success) return null;
  if (!(DRAFT_STATUSES as readonly unknown[]).includes(r.status)) return null;
  if (typeof r.createdAt !== 'number' || typeof r.updatedAt !== 'number') return null;
  const choice = parseDeclined(r, payload.data);
  if (choice === null) return null;
  // Sessão 4.7: a marca da proposta nova mantida desmarcada só vale como true e com declinedContact (senão a entrada sai).
  if (r.contactKeptOff !== undefined && (r.contactKeptOff !== true || choice.declinedContact === undefined)) return null;
  const sync = parseSyncContact(r, { ...payload.data, ...choice });
  if (sync === null) return null;
  const more = parseMore(r, payload.data);
  if (more === null || (r.maybeSent !== undefined && r.maybeSent !== true)) return null;
  const e = r.error as { code?: unknown; message?: unknown } | undefined;
  return {
    id: id.data, ...payload.data, ...more, ...(r.maybeSent === true ? { maybeSent: true as const } : {}), ...choice, ...(r.contactKeptOff === true ? { contactKeptOff: true as const } : {}), ...sync, ...originsOf(r), ...heldOf(r),
    status: r.status as DraftStatus, createdAt: r.createdAt, updatedAt: r.updatedAt,
    ...(e && typeof e.code === 'string' && typeof e.message === 'string' ? { error: { code: e.code, message: e.message } } : {}),
  };
}

function parseLastAccept(raw: unknown): LastAccept | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.chat !== 'string' || typeof r.ok !== 'boolean' || typeof r.at !== 'number') return undefined;
  return {
    chat: r.chat, ok: r.ok, at: r.at,
    ...(typeof r.code === 'string' ? { code: r.code } : {}),
    ...(typeof r.verified === 'boolean' ? { verified: r.verified } : {}),
    ...((REMARK_STATES as readonly unknown[]).includes(r.remark) ? { remark: r.remark as RemarkState } : {}),
  };
}

/** A fila como o painel a guarda e lê (chrome.storage.session): só entradas válidas. */
export function parseDraftState(raw: { drafts?: unknown; lastAccept?: unknown }): DraftState {
  const drafts = Array.isArray(raw.drafts) ? raw.drafts.map(parseEntry).filter((d): d is DraftEntry => d !== null) : [];
  const lastAccept = parseLastAccept(raw.lastAccept);
  return { drafts: drafts.slice(0, DRAFT_QUEUE_MAX), ...(lastAccept ? { lastAccept } : {}) };
}

export function summarize(d: DraftEntry): DraftSummary {
  return {
    id: d.id, chat: d.chat, ...(d.index !== undefined ? { index: d.index } : {}), status: d.status, length: textsOf(d).reduce((n, t) => n + t.length, 0),
    ...(d.more ? { messages: d.more.length + 1 } : {}),
    quoting: d.quote !== undefined, ...(d.reaction ? { reaction: true as const } : {}), ...emojiOf(d), ...(d.newChat ? { newChat: true as const } : {}), ...(d.newNumber ? { newNumber: true as const } : {}),
    // Sessão 4.4: o nome veio de quem propôs (do usuário), não da tela.
    ...(d.newNumber && d.saveContact !== undefined ? { saveContact: d.saveContact } : {}),
    // Sessão 4.7: o usuário desmarcou o salvar no painel (o envio não salva).
    ...(d.newNumber && d.declinedContact !== undefined ? { declinedContact: d.declinedContact } : {}),
    // Sessão 4.9: o usuário pediu para não sincronizar esse contato com o celular.
    ...syncOf(d),
    ...(d.error ? { error: d.error.code } : {}),
    createdAt: d.createdAt, updatedAt: d.updatedAt,
  };
}

/**
 * O que o aceite manda à bridge: só os campos do draftPayloadSchema (com newNumber, o perfil da consulta vai junto). Nunca o
 * saveContact (sessão 4.4): o aceite só digita; o contato só é salvo no envio aprovado (sends.ts).
 */
export function payloadOf(d: DraftEntry): DraftPayload {
  return {
    chat: d.chat, ...(d.index !== undefined ? { index: d.index } : {}), text: d.text, ...(d.quote !== undefined ? { quote: d.quote } : {}),
    ...emojiOf(d), ...reactionOf(d),
    ...(d.newChat ? { newChat: true as const } : {}),
    // newNumber vai sempre que a entrada o tem (sem o perfil, a bridge recusa o payload): nunca vira uma conversa da lista.
    ...(d.newNumber ? { newNumber: true as const } : {}),
    ...(d.newNumber && d.profile ? { profile: { ...d.profile } } : {}),
  };
}

/**
 * Mensagens (pt-BR) dos erros da pesquisa do contato de uma conversa nova (sessão 4.2), sem o fim ("nada foi digitado" no aceite,
 * "nada foi enviado" no envio), que quem chama acrescenta. Nunca trazem nomes lidos da tela (o open_contact só devolve contagens).
 */
export const CONTACT_FAILURES: Readonly<Record<string, string>> = {
  [ErrorCode.CONTACT_NOT_FOUND]:
    'Conversa nova: a pesquisa de "Nova conversa" do WhatsApp não achou nenhum contato salvo com esse nome; nada foi aberto.',
  [ErrorCode.CONTACT_AMBIGUOUS]:
    'Conversa nova: a pesquisa de "Nova conversa" do WhatsApp achou mais de um contato (ou outra conversa) com esse nome, ou resultados demais para conferir; nada foi aberto.',
  [ErrorCode.CONTACT_SEARCH_FAILED]:
    'Conversa nova: a pesquisa de "Nova conversa" do WhatsApp não funcionou desta vez (o painel ou a pesquisa não apareceram, ou o tempo acabou); nada foi aberto. Deixe a aba do WhatsApp visível e tente de novo.',
};
/**
 * CHAT_AMBIGUOUS de uma conversa nova (sessão 4.6): a conferência pela pesquisa da lista, antes do contato, achou mais de uma conversa
 * com esse nome ou resultados que não deu para conferir inteiros (sem index: uma conversa nova não tem).
 */
export const NEW_CHAT_AMBIGUOUS =
  'Conversa nova: a pesquisa da lista do WhatsApp mostrou mais de uma conversa com esse nome, ou resultados que não deu para conferir todos (demais, ou sem nome legível); nada foi aberto.';
/** O que fazer depois do CHAT_AMBIGUOUS de uma conversa nova (sessão 4.6). */
export const NEW_CHAT_AMBIGUOUS_WHAT_TO_DO =
  'Se a conversa com o contato já existe, abra-a você mesmo no WhatsApp; se o nome é curto ou comum, peça ao Claude uma proposta nova com o nome completo do contato como está salvo.';
/** O que fazer depois de CONTACT_NOT_FOUND ou CONTACT_AMBIGUOUS. */
export const CONTACT_WHAT_TO_DO =
  'Confira como o contato está salvo no celular e peça ao Claude uma proposta nova com o nome exato (número não salvo não vale aqui).';

/**
 * Mensagens (pt-BR) dos erros da abertura de uma conversa nova com um número não salvo (sessão 4.3: open_number; o mesmo painel
 * "Nova conversa"), sem o fim ("nada foi digitado" no aceite, "nada foi digitado nem enviado" no envio), que quem chama acrescenta.
 * Nunca trazem o número nem texto da tela (o open_number só devolve contagens).
 */
export const NUMBER_FAILURES: Readonly<Record<string, string>> = {
  [ErrorCode.NUMBER_NOT_FOUND]:
    'Número novo: a pesquisa de "Nova conversa" do WhatsApp não mostrou esse número; nada foi aberto. Confira o número, com o código do país (ele pode não ter WhatsApp), e peça ao Claude para consultá-lo de novo.',
  [ErrorCode.NUMBER_AMBIGUOUS]:
    'Número novo: a pesquisa de "Nova conversa" do WhatsApp mostrou mais de um resultado com esse número, ou resultados que não deu para conferir todos; nada foi aberto.',
  [ErrorCode.NUMBER_IS_CONTACT]:
    'Número novo: esse número já está nos seus contatos; nada foi aberto. Peça ao Claude uma proposta para o contato salvo, pelo nome como está no celular.',
  [ErrorCode.NUMBER_PROFILE_CHANGED]:
    'Número novo: o WhatsApp agora mostra para esse número um perfil diferente do que você confirmou; nada foi aberto. Peça ao Claude para consultar o número de novo e confira quem é antes de enviar.',
  [ErrorCode.CONTACT_SEARCH_FAILED]:
    'Número novo: a pesquisa de "Nova conversa" do WhatsApp não funcionou desta vez (o painel ou a pesquisa não apareceram, ou o tempo acabou); nada foi aberto. Deixe a aba do WhatsApp visível e tente de novo.',
};
/** CHAT_UNREAD de um número novo: a pesquisa da lista achou uma conversa com esse número não lida (sem o fim). */
export const NEW_NUMBER_UNREAD =
  'Já existe uma conversa com esse número, com mensagens não lidas; ela não foi aberta.';
/** CHAT_AMBIGUOUS de um número novo: a pesquisa da lista mostrou mais de uma conversa com esse número ou não deu para conferir. */
export const NEW_NUMBER_AMBIGUOUS =
  'Número novo: a pesquisa da lista do WhatsApp mostrou mais de uma conversa com esse número, ou resultados que não deu para conferir todos; nada foi aberto. Se a conversa já existe, abra-a você mesmo no WhatsApp.';

const CHECK_BOX = 'Confira a caixa de texto da conversa no WhatsApp antes de aceitar de novo.';
const QUOTE_LEFT_SENTENCE = 'Ficou uma citação na caixa: cancele-a no X da faixa acima da caixa de texto.';
const QUOTE_CANCELLED_SENTENCE = 'A resposta (citação) que o Zap tinha posto na caixa foi cancelada.';
/** Aceite sem resposta na hora de abrir uma conversa da lista (sessão 2.5: o aceite abre uma só marcada como não lida). */
const OPEN_UNKNOWN_MARK = 'Se a conversa estava marcada como não lida (a bolinha), confira se a marca continua.';

/**
 * O erro de um aceite que falhou pede para conferir a caixa do WhatsApp (pode ter ficado texto ou uma citação nossa lá)? Esse aviso
 * fica até o usuário dispensá-lo, mesmo editando ou com uma proposta nova (sessão 2.5); os outros (CHAT_UNREAD, CHAT_NOT_FOUND,
 * RATE_LIMITED...) não mexeram na caixa e saem com a edição ou a proposta nova.
 */
export function boxWarning(error: ProtocolError | undefined): boolean {
  return error !== undefined && (error.message.includes(CHECK_BOX) || error.message.includes(QUOTE_LEFT_SENTENCE));
}

/**
 * Mensagem para o usuário (pt-BR) de um aceite que não deu certo. Nunca traz o texto do rascunho. newChat: o rascunho é de uma
 * conversa nova com um contato salvo (sessão 4.2); newNumber: com um número não salvo (sessão 4.3; nunca repete o número). Com a
 * remarcação no fim (reply.remark, sessão 2.5), acrescenta a frase sobre a marca de não lida.
 */
export function acceptFailure(reply: AcceptReply, quoting: boolean, newChat = false, newNumber = false): ProtocolError {
  if (reply.typing !== undefined) return droppedAccept(reply, reply.typing, quoting, newChat || newNumber);
  if (!reply.ok) {
    switch (reply.code) {
      case 'NOT_CONNECTED':
        return { code: ErrorCode.EXTENSION_NOT_CONNECTED, message: 'A extensão não está conectada à bridge; nada foi feito. Aceite de novo quando ela conectar.' };
      case 'DISCONNECTED':
        return { code: ErrorCode.EXTENSION_DISCONNECTED, message: 'A conexão com a bridge caiu no meio do aceite: não dá para saber como terminou. ' + CHECK_BOX };
      case 'TIMEOUT':
        return { code: ErrorCode.TIMEOUT, message: 'A bridge não respondeu a tempo: não dá para saber como o aceite terminou. ' + CHECK_BOX };
      default:
        return { code: ErrorCode.INVALID_RESPONSE, message: 'A bridge respondeu fora do formato: não dá para saber como o aceite terminou. ' + CHECK_BOX };
    }
  }
  const outcome = reply.outcome;
  if (outcome.ok) return { code: 'OK', message: '' };
  const { error, stage } = outcome;
  let message: string;
  if (outcome.unknown) {
    message = stage === 'type'
      ? 'Não deu para saber como a digitação terminou: pode ter ficado parte do texto na caixa (nada foi enviado). ' + CHECK_BOX
      : 'Não deu para saber como terminou (' + error.message + '). ' + CHECK_BOX + (stage === 'open' && !newChat && !newNumber ? ' ' + OPEN_UNKNOWN_MARK : '');
  } else if (newNumber && (Object.prototype.hasOwnProperty.call(NUMBER_FAILURES, error.code) || error.code === ErrorCode.CHAT_UNREAD || error.code === ErrorCode.CHAT_AMBIGUOUS)) {
    message = error.code === ErrorCode.CHAT_UNREAD
      ? NEW_NUMBER_UNREAD + ' Nada foi digitado. Abra e leia você mesmo no WhatsApp e aceite de novo.'
      : (error.code === ErrorCode.CHAT_AMBIGUOUS ? NEW_NUMBER_AMBIGUOUS : NUMBER_FAILURES[error.code]) + ' Nada foi digitado.';
  } else {
    switch (error.code) {
      case ErrorCode.CHAT_UNREAD:
        message = newChat
          ? 'Já existe uma conversa com esse nome, com mensagens não lidas; ela não foi aberta e nada foi digitado. Abra e leia você mesmo no WhatsApp e aceite de novo.'
          : 'A conversa tem mensagens não lidas e não foi aberta. Abra e leia você mesmo no WhatsApp e aceite de novo.';
        break;
      case ErrorCode.CONTACT_NOT_FOUND:
      case ErrorCode.CONTACT_AMBIGUOUS:
        message = CONTACT_FAILURES[error.code] + ' Nada foi digitado. ' + CONTACT_WHAT_TO_DO;
        break;
      case ErrorCode.CONTACT_SEARCH_FAILED:
        message = CONTACT_FAILURES[error.code] + ' Nada foi digitado.';
        break;
      case ErrorCode.DRAFT_EXISTS:
        message = 'Já há texto seu na caixa dessa conversa; nada foi digitado. Envie ou apague o que está lá e aceite de novo.';
        break;
      case ErrorCode.QUOTE_PENDING:
        message = 'Há uma resposta (citação) pendente na caixa dessa conversa; nada foi digitado. Cancele-a no X da faixa e aceite de novo.';
        break;
      case ErrorCode.RATE_LIMITED:
        message = 'Limite de ritmo: ' + error.message;
        break;
      case ErrorCode.CHAT_NOT_FOUND:
        message = 'A conversa não está na lista do WhatsApp (o nome mudou?); nada foi digitado.';
        break;
      case ErrorCode.CHAT_AMBIGUOUS:
        message = newChat ? NEW_CHAT_AMBIGUOUS + ' Nada foi digitado. ' + NEW_CHAT_AMBIGUOUS_WHAT_TO_DO
          : 'Há mais de uma conversa com esse nome; nada foi digitado. Peça ao Claude para propor de novo indicando qual (index).';
        break;
      case ErrorCode.DRAFT_INTERRUPTED:
        // A mensagem da extensão diz por que parou e se apagou o que tinha digitado (só motivo e contagens, nunca o texto).
        message = typedCleared(error)
          ? 'A digitação foi interrompida (nada foi enviado). ' + error.message
          : 'A digitação foi interrompida: pode ter ficado parte do texto na caixa (nada foi enviado). ' + error.message + ' ' + CHECK_BOX;
        break;
      case ErrorCode.MESSAGE_NOT_FOUND:
        message = quoting
          ? 'A mensagem citada não está na tela da conversa; nada foi digitado. Role até ela no WhatsApp e aceite de novo.'
          : error.message;
        break;
      default:
        message = error.message;
    }
  }
  if (outcome.quote === 'left' || outcome.quote === 'maybe_left') {
    message += ' ' + QUOTE_LEFT_SENTENCE;
  } else if (outcome.quote === 'cancelled' && typedCleared(error)) {
    // Sessão 4.5: a digitação parou, o texto foi apagado e a citação que o Zap tinha posto foi cancelada: a caixa ficou como antes.
    message += ' ' + QUOTE_CANCELLED_SENTENCE;
  }
  const remark = remarkState(reply.remark);
  if (remark) message += ' ' + REMARK_SENTENCES[remark];
  return { code: error.code, message };
}

/** Sessão 4.10: a bridge sumiu ou desistiu no meio do aceite, mas o content script disse como a digitação acabou (typingend.ts). */
function droppedAccept(reply: AcceptReply, typing: TypingEnd, quoting: boolean, fresh: boolean): ProtocolError {
  const code = reply.ok ? (reply.outcome.ok ? ErrorCode.INTERNAL : reply.outcome.error.code)
    : reply.code === 'TIMEOUT' ? ErrorCode.TIMEOUT : ErrorCode.EXTENSION_DISCONNECTED;
  const what = code === ErrorCode.TIMEOUT ? 'A bridge não respondeu a tempo no meio do aceite. ' : 'A conexão com a bridge caiu no meio do aceite. ';
  const box = {
    none: 'Nada foi digitado nem enviado.' + (quoting ? ' ' + CHECK_BOX : ''),
    cleared: 'O que o Zap tinha digitado foi apagado, e nada foi enviado.' + (quoting ? ' ' + CHECK_BOX : ''),
    complete: 'O texto inteiro ficou na caixa e nada foi enviado: revise e envie lá, ou apague-o. ' + CHECK_BOX,
    maybe: 'Pode ter ficado parte do texto na caixa (nada foi enviado). ' + CHECK_BOX,
  }[typing];
  // A bridge que ainda respondeu diz como ficou a marca de não lida; sem ela, o usuário confere.
  const remark = reply.ok ? remarkState(reply.remark) : undefined;
  return { code, message: what + box + (remark ? ' ' + REMARK_SENTENCES[remark] : fresh ? '' : ' ' + OPEN_UNKNOWN_MARK) };
}

/** O aviso do painel depois de um aceite que deu certo. */
export function acceptedNotice(last: LastAccept): string {
  const base = last.verified === false
    ? 'O rascunho está na caixa de "' + last.chat + '", mas a caixa não ficou igual ao pedido: confira o texto antes de enviar. Nada foi enviado.'
    : 'O rascunho está na caixa de "' + last.chat + '". Revise e envie você mesmo no WhatsApp; nada foi enviado.';
  return last.remark ? base + ' ' + REMARK_SENTENCES[last.remark] : base;
}

/** O aceite que estava em andamento quando a extensão reiniciou. */
const lostAcceptError = (): ProtocolError => ({
  code: ACCEPT_LOST,
  message: 'O aceite foi interrompido (a extensão reiniciou no meio) e não dá para saber como terminou. ' + CHECK_BOX,
});

export interface DraftQueue {
  /**
   * Põe um rascunho na fila (propose_draft). Um por conversa (nome + index): substitui o pendente (ou que falhou) dessa conversa; o
   * aviso de um que falhou pedindo para conferir a caixa (boxWarning) passa para o novo (keptWarning) até o usuário dispensá-lo, como
   * na edição (sessão 2.5). Uma
   * proposta de conversa nova (newChat, sessão 4.2) tem a mesma chave de um rascunho sem newChat e sem index para o mesmo nome: uma
   * substitui a outra, como qualquer proposta nova da mesma conversa (o cartão mostra o modo).
   * Número novo (newNumber, sessão 4.3): só com uma consulta recente desse número (NUMBER_NOT_CHECKED), cujo perfil vai para o
   * rascunho; uma conversa nova com número de cada vez, somando esta fila e a de envios (NEW_NUMBER_BUSY); o mesmo número substitui
   * o rascunho pendente, mas não um envio já aprovado.
   * Salvar contato (saveContact, sessão 4.4): só com newNumber (senão BAD_REQUEST, sem repetir o nome). Sessão 4.18: uma proposta sem
   * saveContact que substitui um rascunho que ia salvar fica com o nome dele (keptSaveContact): corrigir o texto não perde o que o usuário já
   * disse. Quem não quer mais salvar desmarca no cartão ou diz ao Claude: noSaveContact (sessão 4.19) tira o nome e o opt-out da
   * sincronização, mas não o que o usuário já desmarcou (declinedContact), que fica no cartão.
   * Sessão 4.7: se o rascunho substituído estava com o salvar desmarcado pelo usuário (declinedContact), o rascunho novo também fica
   * desmarcado (declinedContact = o saveContact da proposta nova ou, sem ele, o nome desmarcado de antes; sem saveContact; com
   * contactKeptOff) e o resultado traz keptContactOff: uma proposta do Claude nunca volta a marcar o que o usuário desmarcou.
   * Sessão 4.9: syncContact false (só com saveContact; senão BAD_REQUEST) é o opt-out da sincronização com o celular. Sessão 4.18: ele é do
   * número, não do texto nem do nome: uma proposta sem syncContact fica com o do rascunho substituído (keptNoSync), desmarcado ou não e mesmo
   * com outro nome. Só syncContact true, o usuário que voltou atrás, o tira.
   */
  propose(params: unknown): Promise<QueueResult<ProposeDraftResult>>;
  /** A fila e o último aceite (com o texto: só para o painel). */
  state(): Promise<DraftState>;
  /** Sem o texto (list_drafts). */
  summaries(): Promise<{ drafts: DraftSummary[]; lastAccept?: LastAccept }>;
  /**
   * part (sessão 4.13): qual mensagem da sequência (a primeira é 0), e was o texto dela que o painel mostrou: se a fila mudou (outra aba do
   * painel tirou uma), nada muda. Sem part, a única mensagem; numa sequência, part e was são obrigatórios.
   */
  edit(id: unknown, text: unknown, part?: unknown, was?: unknown): Promise<QueueResult<{ edited: true }>>;
  /** Sessão 4.13: tira uma mensagem da sequência (was: o texto que o painel mostrou). A última que sobra não se tira: descarta-se. */
  removePart(id: unknown, part: unknown, was: unknown): Promise<QueueResult<{ removed: true }>>;
  /**
   * Sessão 4.13: o usuário conferiu na conversa se a primeira mensagem (maybeSent) já tinha saído. gone true: ela sai do rascunho (era a
   * única: o rascunho sai da fila); false: fica, e o rascunho volta a poder ser aprovado. Só o painel chama.
   */
  resolveSent(id: unknown, gone: unknown): Promise<QueueResult<{ resolved: true }>>;
  discard(id: unknown): Promise<QueueResult<{ discarded: true }>>;
  /**
   * Dispensa o aviso de um aceite que falhou (o usuário conferiu a caixa do WhatsApp): o rascunho 'failed' volta a 'pending' e perde o
   * erro. Um 'pending' não tem aviso (nada muda); 'accepting' é BUSY. Só o painel chama (PANEL_DISMISS): nem a bridge nem o MCP.
   */
  dismiss(id: unknown): Promise<QueueResult<{ dismissed: true }>>;
  /**
   * Sessão 4.7: o usuário marca (save true) ou desmarca (false) o "Salvar contato como …" no cartão de um número novo com nome proposto.
   * Desmarcar move o nome de saveContact para declinedContact; marcar faz o inverso (o mesmo nome). Não mexe no texto, no status nem no
   * aviso; tira o contactKeptOff. Sessão 4.9: não mexe no syncContact (o opt-out do usuário vale de novo se ele marcar outra vez). Já
   * no estado pedido: nada muda. 'accepting' é BUSY; sem nome proposto (nem saveContact nem declinedContact) ou sem newNumber,
   * BAD_REQUEST. Só o painel chama (PANEL_SET_SAVE_CONTACT): nem a bridge nem o MCP.
   */
  setSaveContact(id: unknown, save: unknown): Promise<QueueResult<{ save: boolean }>>;
  /**
   * Começa o aceite (um por vez na fila inteira) e responde logo; done termina quando a bridge responder e a fila for atualizada.
   * send manda o rascunho à bridge (Connection.sendAcceptDraft).
   */
  accept(id: unknown, send: (draft: DraftPayload) => Promise<AcceptReply>): Promise<QueueResult<{ started: true; done: Promise<void> }>>;
  /** Sessão 4.21: guarda por que o rascunho pede o clique. Não muda mais nada nele. */
  hold(id: string, reason: HoldReason): Promise<void>;
  /** Há um aceite deste service worker em andamento (o agendador de envios não começa enquanto isso). */
  busy(): boolean;
  /**
   * Tira um rascunho da fila para a fila de envios (sessão 4.1): só pending ou failed, e só se o texto for idêntico ao que o painel
   * mostrou (expectedText). check (sessão 4.3), se vier, olha a entrada antes de tirá-la: um erro recusa e a entrada fica. Devolve a
   * entrada tirada.
   * expectedSave (sessão 4.7): a escolha do salvar contato que o cartão mostrou (true marcado, false desmarcado), só num rascunho com
   * nome proposto; num sem nome, undefined. Sessão 4.13: numa sequência, expectedText é a lista das mensagens, na ordem. Outra escolha na fila (outra aba do painel mudou) recusa como o texto diferente.
   */
  take(
    id: unknown, expectedText: unknown, check?: (d: DraftEntry) => ProtocolError | null, expectedSave?: unknown,
  ): Promise<QueueResult<DraftEntry>>;
  /**
   * Sessão 4.10: põe de volta os rascunhos que atravessaram uma recarga da extensão (queuekeeper.ts), conferidos como os do storage. Um
   * que estava sendo digitado volta como falha, com o aviso de conferir a caixa. Nunca substitui nem repete um que já está na fila.
   * Devolve quantos voltaram.
   */
  adopt(raw: unknown): Promise<number>;
  /** Devolve à fila, como pending e com o mesmo id, um envio cancelado. Já há rascunho dessa conversa ou a fila está cheia: erro. */
  restore(entry: DraftEntry): Promise<QueueResult<{ restored: true }>>;
}

export function createDraftQueue(opts: {
  store: DraftStore; now?: () => number; newId?: () => string;
  /** Um envio aprovado está saindo agora (sends.ts): o aceite espera (aceite e envio nunca correm juntos). */
  sendBusy?: () => boolean;
  /**
   * Sessão 4.3: as consultas de número que o service worker viu (numberchecks.ts). Sem elas, nenhum propose_draft com newNumber
   * passa (NUMBER_NOT_CHECKED).
   */
  numbers?: { find(number: string): Promise<NumberProfile | undefined> };
  /**
   * Sessão 4.3: os números (canônicos) dos itens newNumber da fila de envios, em qualquer estado (sends.ts). Lido antes de entrar na
   * fila de operações daqui (a fila de envios chama o take daqui dentro da dela). Sem ele, ou se falhar: NEW_NUMBER_BUSY (falha
   * fechada).
   */
  sendNumbers?: () => Promise<string[]>;
}): DraftQueue {
  const now = opts.now ?? Date.now;
  const newId = opts.newId ?? (() => crypto.randomUUID());
  let state: DraftState | undefined;
  /** O aceite que este service worker está rodando (um 'accepting' de outro, que morreu, não está aqui). */
  let activeId: string | undefined;
  // Uma operação por vez: as leituras e escritas da fila não se cruzam.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: (s: DraftState) => Promise<T> | T): Promise<T> => {
    const run = chain.then(async () => fn(await load()));
    chain = run.catch(() => {});
    return run;
  };

  async function load(): Promise<DraftState> {
    if (!state) {
      let raw: { drafts?: unknown; lastAccept?: unknown } = {};
      try {
        raw = (await opts.store.load()) ?? {};
      } catch {
        // Armazenamento indisponível: começa vazia.
      }
      state = parseDraftState(raw);
    }
    if (sweep(state)) await save(state);
    return state;
  }

  /** Um 'accepting' velho que não é deste service worker: não dá para saber como terminou. */
  function sweep(s: DraftState): boolean {
    const t = now();
    let changed = false;
    for (const d of s.drafts) {
      if (d.status === 'accepting' && d.id !== activeId && t - d.updatedAt > STALE_ACCEPT_MS) {
        d.status = 'failed';
        d.error = lostAcceptError();
        d.updatedAt = t;
        changed = true;
      }
    }
    return changed;
  }

  async function save(s: DraftState): Promise<void> {
    try {
      await opts.store.save({ drafts: s.drafts.map((d) => ({ ...d })), ...(s.lastAccept ? { lastAccept: { ...s.lastAccept } } : {}) });
    } catch {
      // Falha ao guardar: a fila continua certa na memória deste service worker.
    }
  }

  /** Sessão 4.13: põe as mensagens de volta na entrada (a primeira em text, as outras em more). */
  function setTexts(d: DraftEntry, texts: string[]): void {
    d.text = texts[0]!;
    delete d.more;
    Object.assign(d, moreOf(texts.slice(1)));
  }
  /** Sessão 4.13: tira a primeira mensagem de uma sequência, com a citação (que era dela) e a dúvida se ela saiu. */
  function dropFirst(d: DraftEntry): void {
    setTexts(d, d.more!);
    delete d.quote;
    delete d.maybeSent;
  }

  const find = (s: DraftState, id: unknown): DraftEntry | undefined =>
    typeof id === 'string' ? s.drafts.find((d) => d.id === id) : undefined;

  function finish(id: string, chat: string, quoting: boolean, newChat: boolean, newNumber: boolean, reply: AcceptReply): Promise<void> {
    return serial(async (s) => {
      if (activeId === id) activeId = undefined;
      const t = now();
      const remark = reply.ok ? remarkState(reply.remark) : undefined;
      if (reply.ok && reply.outcome.ok) {
        s.drafts = s.drafts.filter((x) => x.id !== id);
        s.lastAccept = { chat, ok: true, verified: reply.outcome.typed.verified, at: t, ...(remark ? { remark } : {}) };
      } else {
        const error = acceptFailure(reply, quoting, newChat, newNumber);
        const d = find(s, id);
        if (d) {
          d.status = 'failed';
          d.error = error;
          d.updatedAt = t;
        }
        s.lastAccept = { chat, ok: false, code: error.code, at: t, ...(remark ? { remark } : {}) };
      }
      await save(s);
    });
  }

  return {
    propose: async (params) => {
      // Os números da fila de envios são lidos antes de entrar na fila de operações daqui: a de envios chama o take daqui dentro da
      // dela (ler dentro daria um impasse). Uma aprovação que passe no meio é barrada pela própria aprovação (sends.ts).
      const raw = (params ?? {}) as { newNumber?: unknown };
      let sendNumbers: string[] | null = [];
      if (typeof raw === 'object' && raw !== null && raw.newNumber === true) {
        try {
          sendNumbers = opts.sendNumbers ? await opts.sendNumbers() : null;
        } catch {
          sendNumbers = null;
        }
      }
      return serial(async (s) => {
        // Quem propõe nunca manda o perfil (proposeDraftParamsSchema recusa profile): ele vem da consulta guardada.
        const parsed = proposeDraftParamsSchema.safeParse(params ?? {});
        if (!parsed.success) {
          // O texto e o número nunca vão para a mensagem de erro.
          return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para propose_draft (chat com 1–200 caracteres; text com 1–' + DRAFT_TEXT_MAX + ', não vazio, sem caracteres de controle; quote é o id de uma mensagem do read_messages; com newChat, chat é o nome de um contato salvo, sem @ nem forma de telefone, e não vale index nem quote; com newNumber, chat é o número no formato internacional, + e o código do país, sem index, quote nem newChat; saveContact só com newNumber, um nome sem @, sem forma de telefone, com no máximo 5 dígitos e 100 caracteres; syncContact só com saveContact; emojiConversion só true; more, as outras mensagens de uma sequência: no máximo ' + SEQUENCE_MAX_MESSAGES + ' ao todo e ' + DRAFT_TEXT_MAX + ' caracteres somadas, sem newNumber).');
        }
        const { syncContact, noSaveContact, exposure: _exposure, ...proposal } = parsed.data;
        let p: Omit<DraftEntry, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'error'> = proposal;
        if (p.newNumber) {
          const number = p.chat;
          // Uma conversa nova com número de cada vez: outro número na fila de rascunhos, ou qualquer item com número (este também, já
          // aprovado e congelado) na fila de envios. Antes da consulta (sessão 4.10): o MCP refaz uma vencida, e não a gasta à toa.
          if (sendNumbers === null || sendNumbers.length > 0 || s.drafts.some((d) => d.newNumber && d.chat !== number)) {
            return fail(ErrorCode.NEW_NUMBER_BUSY, 'Já há uma conversa nova com número na fila de rascunhos ou de envios (uma de cada vez): nada foi posto na fila. Peça ao usuário para enviar, cancelar ou descartar aquela no painel antes.');
          }
          let profile: NumberProfile | undefined;
          try {
            profile = await opts.numbers?.find(number);
          } catch {
            profile = undefined;
          }
          if (!profile) {
            return fail(ErrorCode.NUMBER_NOT_CHECKED, 'Esse número não foi consultado com o lookup_number nos últimos ' + NUMBER_CHECK_TTL_MS / 60_000 + ' minutos: nada foi posto na fila. Consulte o número, mostre ao usuário o que o WhatsApp exibe e espere a confirmação dele.');
          }
          p = { ...p, profile };
        }
        const key = chatKey(p);
        const old = s.drafts.find((d) => chatKey(d) === key);
        if (old?.status === 'accepting') return fail(ErrorCode.BUSY, 'O rascunho dessa conversa está sendo digitado agora; proponha de novo depois que o aceite terminar.');
        // Sessão 4.13: a dúvida se uma mensagem já saiu não some com uma proposta nova (que poderia repeti-la). O index não conta: o resto de
        // uma sequência volta sem ele.
        if (!p.reaction && s.drafts.some((d) => d.maybeSent && chatNameKey(d.chat) === chatNameKey(p.chat))) {
          return fail(ErrorCode.DRAFT_MAYBE_SENT, 'O rascunho dessa conversa no painel espera o usuário dizer se uma mensagem já tinha saído: nada foi posto na fila.');
        }
        if (!old && s.drafts.length >= DRAFT_QUEUE_MAX) {
          return fail(ErrorCode.DRAFT_QUEUE_FULL, 'A fila do painel está cheia (' + DRAFT_QUEUE_MAX + ' rascunhos); peça ao usuário para aceitar ou descartar alguns.');
        }
        const t = now();
        // Uma proposta nova não muda o que ficou na caixa do WhatsApp: o aviso de um aceite que falhou passa para o rascunho novo e
        // fica até o usuário dispensá-lo ou aceitar de novo, como na edição (sessão 2.5).
        const warning = old?.status === 'failed' && boxWarning(old.error) ? old.error : undefined;
        // Sessão 4.7: o usuário tinha desmarcado o salvar do rascunho que esta proposta substitui (mesmo número: a chave é o número):
        // a proposta nova fica sempre desmarcada, com o nome dela como declinedContact ou, sem nome, o desmarcado de antes (levado
        // adiante: uma proposta sem nome e depois outra com nome não religam o salvar), e o cartão diz que é uma proposta nova mantida
        // desmarcada. Uma proposta do Claude nunca volta a marcar o que o usuário desmarcou.
        // Sessão 4.18: sem saveContact, o nome que ia ser salvo também fica; e o opt-out da sincronização fica, com qualquer nome, até uma
        // proposta com syncContact true.
        const keptOff = old?.declinedContact !== undefined;
        const { saveContact: proposed, ...rest } = p;
        const name = proposed ?? old?.declinedContact ?? (noSaveContact ? undefined : old?.saveContact);
        const noSync = name !== undefined && (syncContact ?? old?.syncContact) === false;
        p = {
          ...rest, ...(name === undefined ? {} : keptOff ? { declinedContact: name, contactKeptOff: true as const } : { saveContact: name }),
          ...(noSync ? { syncContact: false as const } : {}),
        };
        const entry: DraftEntry = warning
          ? { id: newId(), ...p, status: 'failed', error: { ...warning }, createdAt: t, updatedAt: t }
          : { id: newId(), ...p, status: 'pending', createdAt: t, updatedAt: t };
        s.drafts = [...s.drafts.filter((d) => d !== old), entry];
        await save(s);
        return {
          ok: true,
          value: {
            id: entry.id, chat: entry.chat, queued: s.drafts.length, ...(entry.more ? { messages: entry.more.length + 1 } : {}), ...(old ? { replaced: true as const } : {}),
            ...(warning ? { keptWarning: true as const } : {}), ...(keptOff ? { keptContactOff: true as const } : {}),
            ...(!keptOff && proposed === undefined && name !== undefined ? { keptSaveContact: true as const } : {}),
            ...(noSync && syncContact === undefined ? { keptNoSync: true as const } : {}),
          },
        };
      });
    },

    state: () => serial((s) => ({ drafts: s.drafts.map((d) => ({ ...d })), ...(s.lastAccept ? { lastAccept: { ...s.lastAccept } } : {}) })),

    summaries: () => serial((s) => ({ drafts: s.drafts.map(summarize), ...(s.lastAccept ? { lastAccept: { ...s.lastAccept } } : {}) })),

    edit: (id, text, part, was) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      if (d.reaction) return notReaction();
      const parsed = draftTextSchema.safeParse(text);
      if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, draftTextProblem(typeof text === 'string' ? text : '') ?? 'Texto inválido.');
      const texts = textsOf(d);
      const at = d.more ? part : 0;
      if (typeof at !== 'number' || texts[at] === undefined || (d.more && was !== texts[at])) return draftChanged();
      texts[at] = parsed.data;
      if (!sequenceFits(texts)) return fail(ErrorCode.BAD_REQUEST, 'As mensagens da sequência, somadas, passam de ' + DRAFT_TEXT_MAX + ' caracteres.');
      setTexts(d, texts);
      // Mexer no texto não muda o que ficou na caixa do WhatsApp: o aviso de um aceite que falhou que pede para conferir a caixa
      // (texto ou citação que pode ter sobrado) fica até o usuário dispensá-lo (dismiss) ou aceitar de novo; os outros saem.
      if (!(d.status === 'failed' && boxWarning(d.error))) {
        d.status = 'pending';
        delete d.error;
      }
      d.updatedAt = now();
      await save(s);
      return { ok: true, value: { edited: true as const } };
    }),

    removePart: (id, part, was) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      const texts = textsOf(d);
      if (!d.more || typeof part !== 'number' || texts[part] === undefined || was !== texts[part]) return draftChanged();
      if (part === 0) dropFirst(d);
      else setTexts(d, texts.filter((_t, i) => i !== part));
      d.updatedAt = now();
      await save(s);
      return { ok: true, value: { removed: true as const } };
    }),

    resolveSent: (id, gone) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (typeof gone !== 'boolean' || !d.maybeSent) return draftChanged();
      if (!gone) delete d.maybeSent;
      else if (d.more) dropFirst(d);
      else s.drafts = s.drafts.filter((x) => x !== d);
      d.updatedAt = now();
      await save(s);
      return { ok: true, value: { resolved: true as const } };
    }),

    dismiss: (id) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      if (d.status === 'failed') {
        d.status = 'pending';
        delete d.error;
        d.updatedAt = now();
        await save(s);
      }
      return { ok: true, value: { dismissed: true as const } };
    }),

    setSaveContact: (id, on) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (typeof on !== 'boolean') return fail(ErrorCode.BAD_REQUEST, 'Pedido inválido para o salvar contato (marcar ou desmarcar).');
      if (d.status === 'accepting') return busyEntry();
      // A mensagem nunca repete o nome nem o número.
      if (!d.newNumber || (d.saveContact === undefined && d.declinedContact === undefined)) {
        return fail(ErrorCode.BAD_REQUEST, 'Esse rascunho não propõe salvar contato.');
      }
      if (on === (d.saveContact !== undefined)) return { ok: true, value: { save: on } };
      // Troca o nome de campo: nunca os dois juntos, e marcar de novo volta o mesmo nome que o Claude propôs.
      if (on) {
        d.saveContact = d.declinedContact!;
        delete d.declinedContact;
      } else {
        d.declinedContact = d.saveContact!;
        delete d.saveContact;
      }
      delete d.contactKeptOff;
      d.updatedAt = now();
      await save(s);
      return { ok: true, value: { save: on } };
    }),

    discard: (id) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      s.drafts = s.drafts.filter((x) => x !== d);
      await save(s);
      return { ok: true, value: { discarded: true as const } };
    }),

    accept: (id, send) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.reaction) return notReaction();
      if (d.maybeSent) return resolveFirst();
      if (d.more) return fail(ErrorCode.BAD_REQUEST, 'Uma sequência de mensagens não se aceita: a caixa guarda uma mensagem só. Use "Enviar" ou deixe uma só.');
      if (activeId !== undefined || s.drafts.some((x) => x.status === 'accepting')) {
        return fail(ErrorCode.BUSY, 'Outro rascunho está sendo digitado agora; espere ele terminar.');
      }
      // Daqui até marcar activeId não há await: o agendador de envios confere busy() e marca o envio também sem await.
      if (opts.sendBusy?.()) return fail(ErrorCode.BUSY, 'Uma mensagem aprovada está sendo enviada agora, ou a extensão está se recarregando; aceite de novo em alguns segundos.');
      d.status = 'accepting';
      delete d.error;
      d.updatedAt = now();
      activeId = d.id;
      await save(s);
      const payload = payloadOf(d);
      const { id: draftId, chat } = d;
      const quoting = d.quote !== undefined;
      const newChat = d.newChat === true;
      const newNumber = d.newNumber === true;
      // Roda fora da fila de operações: editar e descartar os outros continuam valendo enquanto digita.
      const done = (async () => {
        let reply: AcceptReply;
        try {
          reply = await send(payload);
        } catch {
          reply = { ok: false, code: 'DISCONNECTED' };
        }
        await finish(draftId, chat, quoting, newChat, newNumber, reply);
      })();
      return { ok: true, value: { started: true as const, done } };
    }),

    hold: (id, reason) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return;
      d.held = reason;
      await save(s);
    }),

    busy: () => activeId !== undefined,

    take: (id, expectedText, check, expectedSave) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      // Só o texto exato que o painel mostrou: se mudou (edição, outra aba do painel), o usuário confere de novo.
      // Sessão 4.13: numa sequência, todas as mensagens, na ordem.
      const shown: unknown[] = d.more ? (Array.isArray(expectedText) ? expectedText : []) : [expectedText];
      const texts = textsOf(d);
      if (shown.length !== texts.length || texts.some((t, i) => shown[i] !== t)) {
        return fail(ErrorCode.BAD_REQUEST, 'O rascunho mudou; confira e aprove de novo.');
      }
      if (d.maybeSent) return resolveFirst();
      // Sessão 4.7: e só com a escolha do salvar contato que o cartão mostrou (marcado ou desmarcado; nada, num rascunho sem nome).
      const choice = d.newNumber && (d.saveContact !== undefined || d.declinedContact !== undefined) ? d.saveContact !== undefined : undefined;
      if (expectedSave !== choice) return fail(ErrorCode.BAD_REQUEST, 'O rascunho mudou; confira e aprove de novo.');
      const refused = check?.(d);
      if (refused) return { ok: false as const, error: refused };
      s.drafts = s.drafts.filter((x) => x !== d);
      await save(s);
      return { ok: true, value: { ...d } };
    }),

    adopt: (raw) => serial(async (s) => {
      const from = parseDraftState((raw ?? {}) as { drafts?: unknown; lastAccept?: unknown });
      let n = 0;
      for (const d of from.drafts) {
        const taken = s.drafts.some((x) => x.id === d.id || chatKey(x) === chatKey(d) || (d.newNumber && x.newNumber));
        if (taken || s.drafts.length >= DRAFT_QUEUE_MAX) continue;
        s.drafts.push(d.status === 'accepting' ? { ...d, status: 'failed', error: lostAcceptError(), updatedAt: now() } : d);
        n++;
      }
      if (!s.lastAccept && from.lastAccept) s.lastAccept = from.lastAccept;
      await save(s);
      return n;
    }),

    restore: (entry) => serial(async (s) => {
      const key = chatKey(entry);
      if (s.drafts.some((d) => d.id === entry.id || chatKey(d) === key)) {
        return fail(ErrorCode.BUSY, entry.reaction
          ? 'Já há um pedido de reação a essa mensagem nos rascunhos; descarte ou resolva aquele para este poder voltar.'
          : 'Já há um rascunho dessa conversa no painel; descarte ou resolva aquele para este poder voltar.');
      }
      // Uma conversa nova com número de cada vez (sessão 4.3).
      if (entry.newNumber && s.drafts.some((d) => d.newNumber)) {
        return fail(ErrorCode.NEW_NUMBER_BUSY, 'Já há uma conversa nova com número nos rascunhos; descarte ou resolva aquela para esta poder voltar.');
      }
      if (s.drafts.length >= DRAFT_QUEUE_MAX) {
        return fail(ErrorCode.DRAFT_QUEUE_FULL, 'A fila de rascunhos está cheia (' + DRAFT_QUEUE_MAX + '); aceite ou descarte algum para este poder voltar.');
      }
      const t = now();
      s.drafts = [...s.drafts, {
        id: entry.id, chat: entry.chat, ...(entry.index !== undefined ? { index: entry.index } : {}), text: entry.text,
        ...moreOf(entry.more), ...(entry.maybeSent ? { maybeSent: true as const } : {}),
        ...(entry.quote !== undefined ? { quote: entry.quote } : {}), ...emojiOf(entry), ...reactionOf(entry), ...(entry.newChat ? { newChat: true as const } : {}),
        ...(entry.newNumber ? { newNumber: true as const } : {}), ...(entry.newNumber && entry.profile ? { profile: { ...entry.profile } } : {}),
        ...(entry.newNumber && entry.saveContact !== undefined && entry.declinedContact === undefined ? { saveContact: entry.saveContact } : {}),
        // Sessão 4.7: volta com a mesma escolha (desmarcado continua desmarcado).
        ...(entry.newNumber && entry.declinedContact !== undefined ? { declinedContact: entry.declinedContact } : {}),
        // Sessão 4.9: e com o mesmo opt-out da sincronização.
        ...syncOf(entry), ...originsOf(entry), ...heldOf(entry),
        status: 'pending', createdAt: entry.createdAt, updatedAt: t,
      }];
      await save(s);
      return { ok: true, value: { restored: true as const } };
    }),
  };
}
