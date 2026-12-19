import { DRAFT_QUEUE_MAX, DRAFT_STATUSES, DRAFT_TEXT_MAX, ErrorCode, chatNameKey, draftIdSchema, draftPayloadSchema, draftTextSchema } from '@zap/shared';
import type { AcceptRemark, DraftPayload, DraftStatus, DraftSummary, ListDraftsResult, ProposeDraftResult, ProtocolError } from '@zap/shared';
import type { AcceptReply } from './connection';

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
  quote?: string;
  /**
   * Sessão 4.2: conversa nova com um contato salvo; chat é o nome do contato como o usuário disse ao Claude. O aceite e o envio abrem
   * a conversa pela pesquisa de "Nova conversa" (open_contact). Sem index nem quote.
   */
  newChat?: true;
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
const notFound = () => fail(ErrorCode.DRAFT_NOT_FOUND, 'Esse rascunho não está mais na fila (já foi aceito ou descartado).');
const busyEntry = () => fail(ErrorCode.BUSY, 'Esse rascunho está sendo digitado agora; espere o aceite terminar.');

/** Uma conversa da fila: o nome (chatNameKey: só o FE0E/FE0F não conta) e o index (homônimas). */
const chatKey = (d: { chat: string; index?: number | undefined }): string => JSON.stringify([chatNameKey(d.chat), d.index ?? null]);

/** Explica por que um texto de rascunho não vale (sem repetir o texto). null: vale. */
export function draftTextProblem(text: string): string | null {
  if (draftTextSchema.safeParse(text).success) return null;
  const normalized = text.replace(/\r\n?/g, '\n');
  if (normalized.trim() === '') return 'O texto não pode ficar em branco.';
  if (normalized.length > DRAFT_TEXT_MAX) return 'O texto passa de ' + DRAFT_TEXT_MAX + ' caracteres.';
  return 'O texto tem um caractere de controle (como tab); use só texto e quebras de linha.';
}

/** Confere uma entrada lida do storage (pode ser de uma versão antiga ou estar estragada: descarta o que não serve). */
function parseEntry(raw: unknown): DraftEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = draftIdSchema.safeParse(r.id);
  const payload = draftPayloadSchema.safeParse({
    chat: r.chat, text: r.text,
    ...(r.index !== undefined ? { index: r.index } : {}),
    ...(r.quote !== undefined ? { quote: r.quote } : {}),
    // Um newChat que não é true (estragado) faz o schema recusar a entrada: nunca vira um rascunho de conversa da lista.
    ...(r.newChat !== undefined ? { newChat: r.newChat } : {}),
  });
  if (!id.success || !payload.success) return null;
  if (!(DRAFT_STATUSES as readonly unknown[]).includes(r.status)) return null;
  if (typeof r.createdAt !== 'number' || typeof r.updatedAt !== 'number') return null;
  const e = r.error as { code?: unknown; message?: unknown } | undefined;
  return {
    id: id.data, ...payload.data, status: r.status as DraftStatus, createdAt: r.createdAt, updatedAt: r.updatedAt,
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
    id: d.id, chat: d.chat, ...(d.index !== undefined ? { index: d.index } : {}), status: d.status, length: d.text.length,
    quoting: d.quote !== undefined, ...(d.newChat ? { newChat: true as const } : {}), ...(d.error ? { error: d.error.code } : {}),
    createdAt: d.createdAt, updatedAt: d.updatedAt,
  };
}

/** O que o aceite manda à bridge: só os campos do draftPayloadSchema. */
export function payloadOf(d: DraftEntry): DraftPayload {
  return {
    chat: d.chat, ...(d.index !== undefined ? { index: d.index } : {}), text: d.text, ...(d.quote !== undefined ? { quote: d.quote } : {}),
    ...(d.newChat ? { newChat: true as const } : {}),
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

const CHECK_BOX = 'Confira a caixa de texto da conversa no WhatsApp antes de aceitar de novo.';
const QUOTE_LEFT_SENTENCE = 'Ficou uma citação na caixa: cancele-a no X da faixa acima da caixa de texto.';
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
 * conversa nova com um contato salvo (sessão 4.2). Com a remarcação no fim (reply.remark, sessão 2.5), acrescenta a frase sobre a
 * marca de não lida.
 */
export function acceptFailure(reply: AcceptReply, quoting: boolean, newChat = false): ProtocolError {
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
      : 'Não deu para saber como terminou (' + error.message + '). ' + CHECK_BOX + (stage === 'open' && !newChat ? ' ' + OPEN_UNKNOWN_MARK : '');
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
        message = 'A digitação foi interrompida: pode ter ficado parte do texto na caixa (nada foi enviado). ' + CHECK_BOX;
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
  }
  const remark = remarkState(reply.remark);
  if (remark) message += ' ' + REMARK_SENTENCES[remark];
  return { code: error.code, message };
}

/** O aviso do painel depois de um aceite que deu certo. */
export function acceptedNotice(last: LastAccept): string {
  const base = last.verified === false
    ? 'O rascunho está na caixa de "' + last.chat + '", mas a caixa não ficou igual ao pedido: confira o texto antes de enviar. Nada foi enviado.'
    : 'O rascunho está na caixa de "' + last.chat + '". Revise e envie você mesmo no WhatsApp; nada foi enviado.';
  return last.remark ? base + ' ' + REMARK_SENTENCES[last.remark] : base;
}

export interface DraftQueue {
  /**
   * Põe um rascunho na fila (propose_draft). Um por conversa (nome + index): substitui o pendente (ou que falhou) dessa conversa; o
   * aviso de um que falhou pedindo para conferir a caixa (boxWarning) passa para o novo (keptWarning) até o usuário dispensá-lo, como
   * na edição (sessão 2.5). Uma
   * proposta de conversa nova (newChat, sessão 4.2) tem a mesma chave de um rascunho sem newChat e sem index para o mesmo nome: uma
   * substitui a outra, como qualquer proposta nova da mesma conversa (o cartão mostra o modo).
   */
  propose(params: unknown): Promise<QueueResult<ProposeDraftResult>>;
  /** A fila e o último aceite (com o texto: só para o painel). */
  state(): Promise<DraftState>;
  /** Sem o texto (list_drafts). */
  summaries(): Promise<{ drafts: DraftSummary[]; lastAccept?: LastAccept }>;
  edit(id: unknown, text: unknown): Promise<QueueResult<{ edited: true }>>;
  discard(id: unknown): Promise<QueueResult<{ discarded: true }>>;
  /**
   * Dispensa o aviso de um aceite que falhou (o usuário conferiu a caixa do WhatsApp): o rascunho 'failed' volta a 'pending' e perde o
   * erro. Um 'pending' não tem aviso (nada muda); 'accepting' é BUSY. Só o painel chama (PANEL_DISMISS): nem a bridge nem o MCP.
   */
  dismiss(id: unknown): Promise<QueueResult<{ dismissed: true }>>;
  /**
   * Começa o aceite (um por vez na fila inteira) e responde logo; done termina quando a bridge responder e a fila for atualizada.
   * send manda o rascunho à bridge (Connection.sendAcceptDraft).
   */
  accept(id: unknown, send: (draft: DraftPayload) => Promise<AcceptReply>): Promise<QueueResult<{ started: true; done: Promise<void> }>>;
  /** Há um aceite deste service worker em andamento (o agendador de envios não começa enquanto isso). */
  busy(): boolean;
  /**
   * Tira um rascunho da fila para a fila de envios (sessão 4.1): só pending ou failed, e só se o texto for idêntico ao que o painel
   * mostrou (expectedText). Devolve a entrada tirada.
   */
  take(id: unknown, expectedText: unknown): Promise<QueueResult<DraftEntry>>;
  /** Devolve à fila, como pending e com o mesmo id, um envio cancelado. Já há rascunho dessa conversa ou a fila está cheia: erro. */
  restore(entry: DraftEntry): Promise<QueueResult<{ restored: true }>>;
}

export function createDraftQueue(opts: {
  store: DraftStore; now?: () => number; newId?: () => string;
  /** Um envio aprovado está saindo agora (sends.ts): o aceite espera (aceite e envio nunca correm juntos). */
  sendBusy?: () => boolean;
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
        d.error = {
          code: ACCEPT_LOST,
          message: 'O aceite foi interrompido (a extensão reiniciou no meio) e não dá para saber como terminou. ' + CHECK_BOX,
        };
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

  const find = (s: DraftState, id: unknown): DraftEntry | undefined =>
    typeof id === 'string' ? s.drafts.find((d) => d.id === id) : undefined;

  function finish(id: string, chat: string, quoting: boolean, newChat: boolean, reply: AcceptReply): Promise<void> {
    return serial(async (s) => {
      if (activeId === id) activeId = undefined;
      const t = now();
      const remark = reply.ok ? remarkState(reply.remark) : undefined;
      if (reply.ok && reply.outcome.ok) {
        s.drafts = s.drafts.filter((x) => x.id !== id);
        s.lastAccept = { chat, ok: true, verified: reply.outcome.typed.verified, at: t, ...(remark ? { remark } : {}) };
      } else {
        const error = acceptFailure(reply, quoting, newChat);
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
    propose: (params) => serial(async (s) => {
      const parsed = draftPayloadSchema.safeParse(params ?? {});
      if (!parsed.success) {
        // O texto nunca vai para a mensagem de erro.
        return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para propose_draft (chat com 1–200 caracteres; text com 1–' + DRAFT_TEXT_MAX + ', não vazio, sem caracteres de controle; quote é o id de uma mensagem do read_messages; com newChat, chat é o nome de um contato salvo, sem @ nem forma de telefone, e não vale index nem quote).');
      }
      const p = parsed.data;
      const key = chatKey(p);
      const old = s.drafts.find((d) => chatKey(d) === key);
      if (old?.status === 'accepting') return fail(ErrorCode.BUSY, 'O rascunho dessa conversa está sendo digitado agora; proponha de novo depois que o aceite terminar.');
      if (!old && s.drafts.length >= DRAFT_QUEUE_MAX) {
        return fail(ErrorCode.DRAFT_QUEUE_FULL, 'A fila do painel está cheia (' + DRAFT_QUEUE_MAX + ' rascunhos); peça ao usuário para aceitar ou descartar alguns.');
      }
      const t = now();
      // Uma proposta nova não muda o que ficou na caixa do WhatsApp: o aviso de um aceite que falhou passa para o rascunho novo e
      // fica até o usuário dispensá-lo ou aceitar de novo, como na edição (sessão 2.5).
      const warning = old?.status === 'failed' && boxWarning(old.error) ? old.error : undefined;
      const entry: DraftEntry = warning
        ? { id: newId(), ...p, status: 'failed', error: { ...warning }, createdAt: t, updatedAt: t }
        : { id: newId(), ...p, status: 'pending', createdAt: t, updatedAt: t };
      s.drafts = [...s.drafts.filter((d) => d !== old), entry];
      await save(s);
      return {
        ok: true,
        value: {
          id: entry.id, chat: entry.chat, queued: s.drafts.length, ...(old ? { replaced: true as const } : {}),
          ...(warning ? { keptWarning: true as const } : {}),
        },
      };
    }),

    state: () => serial((s) => ({ drafts: s.drafts.map((d) => ({ ...d })), ...(s.lastAccept ? { lastAccept: { ...s.lastAccept } } : {}) })),

    summaries: () => serial((s) => ({ drafts: s.drafts.map(summarize), ...(s.lastAccept ? { lastAccept: { ...s.lastAccept } } : {}) })),

    edit: (id, text) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      const parsed = draftTextSchema.safeParse(text);
      if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, draftTextProblem(typeof text === 'string' ? text : '') ?? 'Texto inválido.');
      d.text = parsed.data;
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
      if (activeId !== undefined || s.drafts.some((x) => x.status === 'accepting')) {
        return fail(ErrorCode.BUSY, 'Outro rascunho está sendo digitado agora; espere ele terminar.');
      }
      // Daqui até marcar activeId não há await: o agendador de envios confere busy() e marca o envio também sem await.
      if (opts.sendBusy?.()) return fail(ErrorCode.BUSY, 'Uma mensagem aprovada está sendo enviada agora; aceite depois que ela sair.');
      d.status = 'accepting';
      delete d.error;
      d.updatedAt = now();
      activeId = d.id;
      await save(s);
      const payload = payloadOf(d);
      const { id: draftId, chat } = d;
      const quoting = d.quote !== undefined;
      const newChat = d.newChat === true;
      // Roda fora da fila de operações: editar e descartar os outros continuam valendo enquanto digita.
      const done = (async () => {
        let reply: AcceptReply;
        try {
          reply = await send(payload);
        } catch {
          reply = { ok: false, code: 'DISCONNECTED' };
        }
        await finish(draftId, chat, quoting, newChat, reply);
      })();
      return { ok: true, value: { started: true as const, done } };
    }),

    busy: () => activeId !== undefined,

    take: (id, expectedText) => serial(async (s) => {
      const d = find(s, id);
      if (!d) return notFound();
      if (d.status === 'accepting') return busyEntry();
      // Só o texto exato que o painel mostrou: se mudou (edição, outra aba do painel), o usuário confere de novo.
      if (typeof expectedText !== 'string' || expectedText !== d.text) {
        return fail(ErrorCode.BAD_REQUEST, 'O rascunho mudou; confira e aprove de novo.');
      }
      s.drafts = s.drafts.filter((x) => x !== d);
      await save(s);
      return { ok: true, value: { ...d } };
    }),

    restore: (entry) => serial(async (s) => {
      const key = chatKey(entry);
      if (s.drafts.some((d) => d.id === entry.id || chatKey(d) === key)) {
        return fail(ErrorCode.BUSY, 'Já há um rascunho dessa conversa no painel; descarte ou resolva aquele antes de cancelar este envio.');
      }
      if (s.drafts.length >= DRAFT_QUEUE_MAX) {
        return fail(ErrorCode.DRAFT_QUEUE_FULL, 'A fila de rascunhos está cheia (' + DRAFT_QUEUE_MAX + '); aceite ou descarte algum antes de cancelar este envio.');
      }
      const t = now();
      s.drafts = [...s.drafts, {
        id: entry.id, chat: entry.chat, ...(entry.index !== undefined ? { index: entry.index } : {}), text: entry.text,
        ...(entry.quote !== undefined ? { quote: entry.quote } : {}), ...(entry.newChat ? { newChat: true as const } : {}),
        status: 'pending', createdAt: entry.createdAt, updatedAt: t,
      }];
      await save(s);
      return { ok: true, value: { restored: true as const } };
    }),
  };
}
