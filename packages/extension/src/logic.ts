import {
  ErrorCode, Method, RECONNECT_MAX_MS, RECONNECT_MIN_MS, WHATSAPP_URL_PATTERN, domProbeParamsSchema,
  contentErrorSchema, domProbeResultSchema, listChatsParamsSchema, listChatsResultSchema, openChatParamsSchema, openChatResultSchema,
  pingResultSchema, readMessagesParamsSchema, readMessagesResultSchema, typeDraftParamsSchema, typeDraftResultSchema,
  clearDraftParamsSchema, clearDraftResultSchema, openSelfChatParamsSchema, openSelfChatResultSchema, openContactParamsSchema, openContactResultSchema,
  menuProbeParamsSchema, menuProbeResultSchema, markUnreadParamsSchema, markUnreadResultSchema, markReadParamsSchema, markReadResultSchema,
  quoteMessageParamsSchema, quoteMessageResultSchema, cancelQuoteParamsSchema, cancelQuoteResultSchema, isCountedAction, reloadExtensionParamsSchema,
  listDraftsParamsSchema, acceptDraftParamsSchema, discardDraftParamsSchema, listSendsParamsSchema, sendDraftParamsSchema, sendDraftResultSchema,
  searchProbeParamsSchema, searchProbeResultSchema, checkNewChatParamsSchema, checkNewChatResultSchema,
  lookupNumberParamsSchema, lookupNumberResultSchema, openNumberParamsSchema, openNumberResultSchema,
  saveContactParamsSchema, saveContactResultSchema, downloadAudioParamsSchema, downloadAudioResultSchema, watchStartParamsSchema, watchListStartParamsSchema, watchListStartResultSchema, watchStartResultSchema, watchStopParamsSchema,
} from '@zap/shared';
import type {
  DomProbeResult, ListDraftsResult, ListSendsResult, NumberProfile, PingResult, ProposeDraftResult, ProtocolError, ReloadExtensionResult, RequestMessage,
  ResponseMessage, SaveContactContentParams, ReactContentParams, SendDraftContentParams,
} from '@zap/shared';
import { probeDom } from './probe';
import type { ActionLimiter } from './ratelimit';
import type { WatchHub } from './watchhub';
import { PROBE_ROOT_SELECTORS, SELECTORS } from './selectors';

/** Mensagem interna service worker -> content script. */
export const CONTENT_PING = 'zap:ping';
/** Mensagem interna service worker -> content script: roda a sonda do DOM. */
export const CONTENT_PROBE = 'zap:probe';
/** Mensagem interna service worker -> content script: lê a lista de conversas, rolando em ritmo humano. */
export const CONTENT_LIST_CHATS = 'zap:listChats';
/** Mensagem interna service worker -> content script: abre uma conversa da lista, clicando como uma pessoa. */
export const CONTENT_OPEN_CHAT = 'zap:openChat';
/** Mensagem interna service worker -> content script: lê as mensagens da conversa aberta, rolando o histórico. */
export const CONTENT_READ_MESSAGES = 'zap:readMessages';
/** Mensagem interna service worker -> content script: digita um rascunho na caixa de texto da conversa aberta (nunca envia). */
export const CONTENT_TYPE_DRAFT = 'zap:typeDraft';
/** Mensagem interna service worker -> content script: apaga um rascunho nosso (só se a caixa tiver exatamente aquele texto). */
export const CONTENT_CLEAR_DRAFT = 'zap:clearDraft';
/** Mensagem interna service worker -> content script: abre a conversa consigo mesmo pelo painel "Nova conversa" (teste manual). */
export const CONTENT_OPEN_SELF_CHAT = 'zap:openSelfChat';
/**
 * Mensagem interna service worker -> content script: abre a conversa com um contato salvo pela pesquisa do painel "Nova conversa"
 * (sessão 4.2; o primeiro passo do aceite e do envio de um rascunho com newChat).
 */
export const CONTENT_OPEN_CONTACT = 'zap:openContact';
/**
 * Mensagem interna service worker -> content script: procura o nome de um contato pela pesquisa da lista de conversas, sem clicar em
 * nada, e limpa a pesquisa (sessão 4.6; o passo do aceite e do envio com newChat antes do open_contact).
 */
export const CONTENT_CHECK_NEW_CHAT = 'zap:checkNewChat';
/** Mensagem interna service worker -> content script: sonda do menu da conversa (abre e fecha com Escape; nunca clica num item). */
export const CONTENT_MENU_PROBE = 'zap:menuProbe';
/** Mensagem interna service worker -> content script: marca uma conversa como não lida pelo menu da linha (como uma pessoa). */
export const CONTENT_MARK_UNREAD = 'zap:markUnread';
/** Mensagem interna service worker -> content script: tira a marca manual de não lida pelo menu da linha (teste manual). */
export const CONTENT_MARK_READ = 'zap:markRead';
/** Mensagem interna service worker -> content script: cita uma mensagem da conversa aberta (menu da mensagem → "Responder"). */
export const CONTENT_QUOTE_MESSAGE = 'zap:quoteMessage';
/** Mensagem interna service worker -> content script: cancela a citação pendente acima da caixa de texto. */
export const CONTENT_CANCEL_QUOTE = 'zap:cancelQuote';
/**
 * Mensagem interna service worker -> content script (sessão 5.2): pede o download de uma mensagem de voz da conversa aberta (menu da
 * mensagem → "Baixar"); o Chrome salva o arquivo na pasta de downloads e o MCP o acha.
 */
export const CONTENT_DOWNLOAD_AUDIO = 'zap:downloadAudio';
/** Mensagem interna service worker -> content script: sonda da pesquisa da lista (digita, sonda e sempre limpa a pesquisa; sessão 1.6). */
export const CONTENT_SEARCH_PROBE = 'zap:searchProbe';
/** Envio aprovado (sessão 4.1): o service worker só manda depois de autorizar o bilhete do send_draft; params: sendDraftContentParamsSchema. */
export const CONTENT_SEND_DRAFT = 'zap:sendDraft';
/** Sessão 4.12: o mesmo passo quando o item aprovado é uma reação; params: reactContentParamsSchema. */
export const CONTENT_REACT = 'zap:react';
/**
 * Mensagem interna service worker -> content script (sessão 4.3): abre "Nova conversa", digita o número na pesquisa do painel, lê o
 * que o WhatsApp mostra para ele e fecha o painel sem clicar em nenhum resultado.
 */
export const CONTENT_LOOKUP_NUMBER = 'zap:lookupNumber';
/**
 * Mensagem interna service worker -> content script (sessão 4.3): abre a conversa com um número não salvo pelo painel "Nova conversa",
 * só com exatamente um resultado com o número e o mesmo perfil da consulta (o primeiro passo do aceite e do envio com newNumber).
 */
export const CONTENT_OPEN_NUMBER = 'zap:openNumber';
/**
 * Mensagem interna service worker -> content script (sessão 4.4): salva o número da conversa nova como contato (formulário "Novo
 * contato"). Só depois de o service worker autorizar o save_contact da bridge (SendQueue.authorizeSave); params:
 * saveContactContentParamsSchema {chat, number, name}, com o número e o nome tirados da fila de envios.
 */
export const CONTENT_SAVE_CONTACT = 'zap:saveContact';
/** Mensagem interna service worker -> content script (sessão 1.8): observa a linha de uma conversa na lista, só lendo. */
export const CONTENT_WATCH_START = 'zap:watchStart';
/** O mesmo para várias conversas ou qualquer mensagem nova (sessão 1.9). */
export const CONTENT_WATCH_LIST_START = 'zap:watchListStart';
/** Mensagem interna service worker -> content script (sessão 4.21): para a digitação do envio sem clique em andamento, se houver. */
export const CONTENT_STOP_TYPING = 'zap:stopTyping';
/** Mensagem interna content script -> service worker (sessão 4.21): {key}, a última pergunta de um envio sem clique antes do Enter. */
export const AUTO_GATE = 'zap:autoGate';
/** Mensagem interna options -> service worker. */
export const GET_STATUS = 'zap:getStatus';
/** Mensagem interna content script -> service worker (acorda o worker ao abrir o WhatsApp Web). */
export const HELLO = 'zap:hello';
export const RECONNECT_ALARM = 'zap-reconnect';

/** Só aceita o hello vindo do content script da própria extensão numa aba do WhatsApp Web. */
export function isTrustedHello(
  message: unknown,
  sender: { id?: string; tab?: { url?: string } },
  extensionId: string,
): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { type?: unknown }).type === HELLO &&
    sender.id === extensionId &&
    typeof sender.tab?.url === 'string' &&
    sender.tab.url.startsWith('https://web.whatsapp.com/')
  );
}

export function backoffDelay(attempt: number): number {
  return Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** Math.max(0, attempt));
}

/** Camada fina sobre chrome.tabs, para testar sem o Chrome. */
export interface TabsApi {
  query(urlPattern: string): Promise<{ id?: number; active?: boolean; discarded?: boolean; lastAccessed?: number }[]>;
  sendMessage(tabId: number, message: unknown): Promise<unknown>;
  /** Acorda uma aba descartada: a põe na frente na janela dela (como quem clica nela) e, se ela continuar descartada, a recarrega. */
  wake?(tabId: number): Promise<void>;
}

/** Das abas do WhatsApp, a ativa e a usada mais recentemente primeiro. */
const byUse = (a: { active?: boolean; lastAccessed?: number }, b: { active?: boolean; lastAccessed?: number }): number =>
  Number(b.active ?? false) - Number(a.active ?? false) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);

/**
 * wake_tab (sessão 0.7): acorda a aba do WhatsApp que o Chrome descartou para economizar memória, uma só (a usada por último). Com uma
 * aba viva, nada é feito. Nunca abre uma aba: uma segunda toma a sessão da primeira.
 */
async function wakeTab(req: RequestMessage, tabs: TabsApi): Promise<ResponseMessage> {
  try {
    const found = (await tabs.query(WHATSAPP_URL_PATTERN)).filter((t): t is typeof t & { id: number } => t.id !== undefined).sort(byUse);
    const target = found[0];
    if (target === undefined) return err(req.id, ErrorCode.NO_WHATSAPP_TAB, 'Nenhuma aba do WhatsApp Web aberta.');
    if (found.some((t) => !t.discarded)) return { type: 'response', id: req.id, ok: true, result: { woken: false } };
    if (!tabs.wake) return err(req.id, ErrorCode.INTERNAL, 'A extensão não sabe acordar a aba.');
    await tabs.wake(target.id);
    return { type: 'response', id: req.id, ok: true, result: { woken: true } };
  } catch {
    return err(req.id, ErrorCode.INTERNAL, 'Falha ao acordar a aba do WhatsApp.');
  }
}

const err = (id: string, code: string, message: string): ResponseMessage => ({
  type: 'response', id, ok: false, error: { code, message },
});

/** Só o que precisamos de um schema zod. */
interface ResultParser {
  safeParse(value: unknown): { success: true; data: unknown } | { success: false };
}

/** O que o service worker pode fazer consigo mesmo (injetável para os testes). */
export interface ExtensionControl {
  /**
   * reload_extension: agenda chrome.runtime.reload() para logo depois da resposta sair, com a fila do painel guardada (sessão 4.10,
   * queuekeeper.ts), ou recusa.
   */
  reload(force: boolean): Promise<Outcome<ReloadExtensionResult>>;
  /** Fila de rascunhos do painel (sessão 2.3): atendida aqui no service worker, sem aba do WhatsApp. */
  drafts?: DraftMethods;
  /** Fila de envios aprovados (sessão 4.1): autoriza o send_draft e atende o list_sends. Sem ela, nenhum send_draft passa. */
  sends?: SendMethods;
  /**
   * Consultas de número (sessão 4.3, numberchecks.ts): o teto diário do lookup_number e o registro das consultas que deram certo
   * (o propose_draft com newNumber exige uma). Sem elas, nenhum lookup_number passa.
   */
  numbers?: NumberMethods;
  /** As observações da lista (sessão 1.8, watchhub.ts). Sem elas, nenhum watch_start passa. */
  watches?: Pick<WatchHub, 'expect' | 'stop'>;
  /**
   * Sessão 4.21: o que veio da aba, antes de a resposta sair. sole: o content script viu uma conversa só com o nome da que está aberta; fica aqui, e
   * nunca vai na resposta.
   */
  answered?(res: ResponseMessage, sole: boolean): void;
}

/** O que o handleRequest usa das consultas de número (numberchecks.ts; injetável para os testes). */
export interface NumberMethods {
  /** Conta a consulta no teto do dia antes de ela ir à aba (guardada antes); no teto ou sem conseguir contar, recusa. */
  takeLookup(): Promise<Outcome<unknown>>;
  /** Guarda a consulta que deu certo (número canônico e o perfil que o WhatsApp mostrou). */
  record(number: string, profile: NumberProfile): Promise<void>;
}

/** O que o handleRequest usa da fila de envios (sends.ts; injetável para os testes). */
export interface SendMethods {
  /**
   * O send_draft da bridge: só passa com o bilhete do envio aprovado em andamento (e dentro do teto diário). Devolve o que vai ao
   * content script, com o texto da fila da extensão (nunca dos parâmetros do RPC).
   */
  authorize(params: unknown): Promise<Outcome<SendDraftContentParams | ReactContentParams>>;
  /**
   * Sessão 4.4: o save_contact da bridge: só uma vez por envio, com o bilhete do envio em andamento, depois do send_draft dele, num
   * número novo com saveContact. Devolve o que vai ao content script, com o número e o nome da fila (nunca dos parâmetros do RPC).
   * Sem ele, nenhum save_contact passa.
   */
  authorizeSave?(params: unknown): Promise<Outcome<SaveContactContentParams>>;
  /** list_sends: só leitura, sem texto nem bilhete. */
  list(): Promise<ListSendsResult>;
  /**
   * Sessão 4.9: o open_number respondeu, para esse número (o canônico pedido), que abriu a conversa com esse nome conferindo o número
   * nos dados do contato (verifiedBy 'contact_info'). A fila só o registra para o envio em andamento com esse número
   * (SendQueue.noteNumberOpened). Sem ele, o authorize de uma conta comercial recusa (falha fechada).
   */
  noteNumberOpened?(number: string, name: string): Promise<unknown>;
  /**
   * Sessão 4.13: o type_draft do envio em andamento digita uma mensagem do meio de uma sequência: o id da mensagem que tem que ser a última da
   * conversa. Fora disso, undefined.
   */
  typeAfter?(params: { chat: string; text: string }): Promise<string | undefined>;
  /**
   * Sessão 4.21: um passo open_chat ou type_draft do painel: num envio sem clique, os parâmetros que valem (a conversa da fila, unique), ou a
   * recusa se ele voltou a pedir o clique. Fora de um envio sem clique, os mesmos.
   */
  openStep?<T extends object>(params: T): Promise<Outcome<T>>;
  typeStep?(): Promise<Outcome<{ stoppable?: true }>>;
  noteOpened?(name: string): Promise<void>;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

/** propose_draft, list_drafts, accept_draft e discard_draft (drafts.ts com a conexão; injetável para os testes). */
export interface DraftMethods {
  propose(params: unknown): Promise<Outcome<ProposeDraftResult>>;
  list(): Promise<ListDraftsResult>;
  /** Começa o mesmo aceite do botão do painel e responde logo (o resultado fica na fila). */
  accept(id: string): Promise<Outcome<{ started: true }>>;
  discard(id: string): Promise<Outcome<{ discarded: true }>>;
}

const DRAFT_METHODS: ReadonlySet<string> = new Set<string>([Method.propose_draft, Method.list_drafts, Method.accept_draft, Method.discard_draft]);

/** Os métodos da fila: nunca vão ao content script nem contam na trava (UNCOUNTED_METHODS). */
async function handleDraftRequest(req: RequestMessage, drafts: DraftMethods): Promise<ResponseMessage> {
  const done = <T>(r: Outcome<T>): ResponseMessage =>
    r.ok ? { type: 'response', id: req.id, ok: true, result: r.value } : err(req.id, r.error.code, r.error.message);
  try {
    if (req.method === Method.propose_draft) return done(await drafts.propose(req.params ?? {}));
    if (req.method === Method.list_drafts) {
      if (!listDraftsParamsSchema.safeParse(req.params ?? {}).success) return err(req.id, ErrorCode.BAD_REQUEST, 'list_drafts não recebe parâmetros.');
      return { type: 'response', id: req.id, ok: true, result: await drafts.list() };
    }
    const schema = req.method === Method.accept_draft ? acceptDraftParamsSchema : discardDraftParamsSchema;
    const params = schema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para ' + req.method + ' (id de um rascunho do list_drafts).');
    return req.method === Method.accept_draft ? done(await drafts.accept(params.data.id)) : done(await drafts.discard(params.data.id));
  } catch {
    return err(req.id, ErrorCode.INTERNAL, 'Falha na fila de rascunhos.');
  }
}

const NOT_AUTHORIZED_MESSAGE = 'Envio sem autorização do painel: nada foi enviado.';
/** Sessão 4.4: nunca repete o número, o nome nem o bilhete. */
const SAVE_NOT_AUTHORIZED_MESSAGE = 'Salvar contato sem um envio aprovado com esse pedido em andamento: nada foi salvo.';
/** Sessão 4.10: a digitação ficou sem resposta (a aba fechou ou recarregou no meio, ou o content script falhou). */
const TYPING_LOST = 'A aba do WhatsApp parou de responder no meio da digitação: parte do rascunho pode ter ficado na caixa da conversa. Nada foi enviado.';
const NO_NUMBERS_MESSAGE = 'A extensão não tem o registro das consultas de número: nada foi consultado.';

/** O chrome.tabs.sendMessage rejeitou porque ninguém na aba recebeu a mensagem (nada chegou ao content script). */
export function isNoReceiverError(e: unknown): boolean {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return m.includes('Receiving end does not exist') || m.includes('Could not establish connection');
}

/**
 * Atende um pedido da bridge. limiter: a trava de segurança do limite de ritmo (ratelimit.ts); conta só os métodos de
 * isCountedAction que vão mesmo para o content script (parâmetros inválidos, método desconhecido e falta de aba não contam) e
 * recusa com RATE_LIMITED antes de mandar qualquer coisa à aba.
 */
export async function handleRequest(
  req: RequestMessage, tabs: TabsApi, control?: ExtensionControl, limiter?: ActionLimiter,
): Promise<ResponseMessage> {
  let message: { type: string; params?: unknown };
  let resultSchema: ResultParser;
  /** Só o send_draft: autoriza (e dá os parâmetros do content script) depois da aba e da trava. */
  let sendAuthorize: (() => Promise<Outcome<SendDraftContentParams | ReactContentParams>>) | undefined;
  /** Só o save_contact (sessão 4.4): autoriza (e dá os parâmetros do content script) depois da aba e da trava, como o send_draft. */
  let saveAuthorize: (() => Promise<Outcome<SaveContactContentParams>>) | undefined;
  /** Só o lookup_number (sessão 4.3): o número pedido (canônico), para contar no teto antes da aba e guardar a consulta depois. */
  let lookup: { number: string; numbers: NumberMethods } | undefined;
  /** Só o open_number (sessão 4.9): o número pedido (canônico), para a fila de envios registrar um nome conferido nos dados do contato. */
  let openedNumber: string | undefined;
  /** Só o open_chat de um envio sem clique (sessão 4.21): a conversa que ele abrir é a única com o nome. */
  let openedUnique = false;
  if (req.method === Method.reload_extension && control) {
    // Usado pelo deploy (deploy:win): a extensão relê os arquivos do disco sem ninguém abrir chrome://extensions.
    const params = reloadExtensionParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para reload_extension (só force, opcional).');
    const r = await control.reload(params.data.force === true);
    return r.ok ? { type: 'response', id: req.id, ok: true, result: r.value } : err(req.id, r.error.code, r.error.message);
  }
  if (req.method === Method.wake_tab) return wakeTab(req, tabs);
  if (req.method === Method.watch_stop && control?.watches) {
    const params = watchStopParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para watch_stop.');
    return { type: 'response', id: req.id, ok: true, result: { stopped: control.watches.stop(params.data.id) } };
  }
  if (DRAFT_METHODS.has(req.method) && control?.drafts) return handleDraftRequest(req, control.drafts);
  if (req.method === Method.list_sends && control?.sends) {
    // Só leitura, atendido aqui (sem aba, fora da trava: UNCOUNTED_METHODS).
    if (!listSendsParamsSchema.safeParse(req.params ?? {}).success) return err(req.id, ErrorCode.BAD_REQUEST, 'list_sends não recebe parâmetros.');
    try {
      return { type: 'response', id: req.id, ok: true, result: await control.sends.list() };
    } catch {
      return err(req.id, ErrorCode.INTERNAL, 'Falha na fila de envios.');
    }
  }
  if (req.method === Method.ping) {
    message = { type: CONTENT_PING };
    resultSchema = pingResultSchema;
  } else if (req.method === Method.dom_probe) {
    const params = domProbeParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para dom_probe.');
    message = { type: CONTENT_PROBE, params: params.data };
    resultSchema = domProbeResultSchema;
  } else if (req.method === Method.list_chats) {
    const params = listChatsParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para list_chats.');
    message = { type: CONTENT_LIST_CHATS, params: params.data };
    resultSchema = listChatsResultSchema;
  } else if (req.method === Method.open_chat) {
    const params = openChatParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_chat.');
    // Sessão 4.21: o que a bridge pede não basta para um envio sem clique: a conversa vem da fila, e tem que ser a única com o nome.
    const step = req.panel === true ? await control?.sends?.openStep?.(params.data) : undefined;
    if (step && !step.ok) return err(req.id, step.error.code, step.error.message);
    openedUnique = (step?.value ?? params.data).unique === true && req.panel === true;
    message = { type: CONTENT_OPEN_CHAT, params: step?.value ?? params.data };
    resultSchema = openChatResultSchema;
  } else if (req.method === Method.read_messages) {
    const params = readMessagesParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para read_messages.');
    message = { type: CONTENT_READ_MESSAGES, params: params.data };
    resultSchema = readMessagesResultSchema;
  } else if (req.method === Method.type_draft) {
    // O texto nunca vai para a mensagem de erro (é conteúdo do rascunho).
    const params = typeDraftParamsSchema.safeParse(req.params ?? {});
    if (!params.success) {
      return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para type_draft (chat com 1–200 caracteres; text com 1–4000, não vazio, sem caracteres de controle).');
    }
    // Sessão 4.13: numa sequência, a fila diz depois de qual mensagem esta sai. Se a leitura falhar, o send_draft ainda confere.
    const after = req.panel === true ? await control?.sends?.typeAfter?.(params.data).catch(() => undefined) : undefined;
    const step = req.panel === true ? await control?.sends?.typeStep?.() : undefined;
    if (step && !step.ok) return err(req.id, step.error.code, step.error.message);
    message = { type: CONTENT_TYPE_DRAFT, params: { ...params.data, ...(after === undefined ? {} : { after }), ...step?.value } };
    resultSchema = typeDraftResultSchema;
  } else if (req.method === Method.clear_draft) {
    const params = clearDraftParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para clear_draft.');
    message = { type: CONTENT_CLEAR_DRAFT, params: params.data };
    resultSchema = clearDraftResultSchema;
  } else if (req.method === Method.open_self_chat) {
    const params = openSelfChatParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_self_chat (não recebe nenhum).');
    message = { type: CONTENT_OPEN_SELF_CHAT, params: params.data };
    resultSchema = openSelfChatResultSchema;
  } else if (req.method === Method.open_contact) {
    // O nome nunca vai para a mensagem de erro.
    const params = openContactParamsSchema.safeParse(req.params ?? {});
    if (!params.success) {
      return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_contact (name: o nome de um contato salvo, sem @, sem forma de telefone).');
    }
    message = { type: CONTENT_OPEN_CONTACT, params: params.data };
    resultSchema = openContactResultSchema;
  } else if (req.method === Method.check_new_chat) {
    // O nome nunca vai para a mensagem de erro.
    // O nome e o número nunca vão para a mensagem de erro.
    const params = checkNewChatParamsSchema.safeParse(req.params ?? {});
    if (!params.success) {
      return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para check_new_chat (name: o nome de um contato salvo, sem @, sem forma de telefone; ou number: o número na forma canônica, + e o código do país, com title opcional, o título do perfil confirmado).');
    }
    message = { type: CONTENT_CHECK_NEW_CHAT, params: params.data };
    resultSchema = checkNewChatResultSchema;
  } else if (req.method === Method.lookup_number) {
    // Sessão 4.3. O número nunca vai para a mensagem de erro.
    const params = lookupNumberParamsSchema.safeParse(req.params ?? {});
    if (!params.success) {
      return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para lookup_number (number: o número na forma canônica, + e o código do país).');
    }
    if (!control?.numbers) return err(req.id, ErrorCode.INTERNAL, NO_NUMBERS_MESSAGE);
    lookup = { number: params.data.number, numbers: control.numbers };
    message = { type: CONTENT_LOOKUP_NUMBER, params: params.data };
    resultSchema = lookupNumberResultSchema;
  } else if (req.method === Method.open_number) {
    // Sessão 4.3: só um passo dos fluxos do painel (a bridge recusa pelo /rpc). O número e o perfil nunca vão para a mensagem de erro.
    const params = openNumberParamsSchema.safeParse(req.params ?? {});
    if (!params.success) {
      return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_number (number: o número na forma canônica; profile: o perfil confirmado).');
    }
    message = { type: CONTENT_OPEN_NUMBER, params: params.data };
    resultSchema = openNumberResultSchema;
    openedNumber = params.data.number;
  } else if (req.method === Method.menu_probe) {
    const params = menuProbeParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para menu_probe.');
    message = { type: CONTENT_MENU_PROBE, params: params.data };
    resultSchema = menuProbeResultSchema;
  } else if (req.method === Method.search_probe) {
    const params = searchProbeParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para search_probe (query com 1–200 caracteres, sem controle; menu, maxDepth e maxNodes opcionais).');
    message = { type: CONTENT_SEARCH_PROBE, params: params.data };
    resultSchema = searchProbeResultSchema;
  } else if (req.method === Method.mark_unread) {
    const params = markUnreadParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para mark_unread (name com 1–200 caracteres; index opcional).');
    message = { type: CONTENT_MARK_UNREAD, params: params.data };
    resultSchema = markUnreadResultSchema;
  } else if (req.method === Method.mark_read) {
    const params = markReadParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para mark_read.');
    message = { type: CONTENT_MARK_READ, params: params.data };
    resultSchema = markReadResultSchema;
  } else if (req.method === Method.quote_message) {
    const params = quoteMessageParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para quote_message (chat com 1–200 caracteres; id de mensagem do read_messages; allowUnread opcional).');
    message = { type: CONTENT_QUOTE_MESSAGE, params: params.data };
    resultSchema = quoteMessageResultSchema;
  } else if (req.method === Method.cancel_quote) {
    const params = cancelQuoteParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para cancel_quote (chat com 1–200 caracteres; id opcional).');
    message = { type: CONTENT_CANCEL_QUOTE, params: params.data };
    resultSchema = cancelQuoteResultSchema;
  } else if (req.method === Method.download_audio) {
    // Sessão 5.2. O nome da conversa nunca vai para a mensagem de erro.
    const params = downloadAudioParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para download_audio (chat com 1–200 caracteres; id de mensagem do read_messages; allowUnread opcional).');
    message = { type: CONTENT_DOWNLOAD_AUDIO, params: params.data };
    resultSchema = downloadAudioResultSchema;
  } else if (req.method === Method.watch_start && control?.watches) {
    // Sessão 1.8. O nome da conversa nunca vai para a mensagem de erro.
    const params = watchStartParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para watch_start.');
    control.watches.expect(params.data.id, { any: false, chats: [params.data.name] });
    message = { type: CONTENT_WATCH_START, params: params.data };
    resultSchema = watchStartResultSchema;
  } else if (req.method === Method.watch_list_start && control?.watches) {
    // Sessão 1.9.
    const params = watchListStartParamsSchema.safeParse(req.params ?? {});
    if (!params.success) return err(req.id, ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para watch_list_start.');
    control.watches.expect(params.data.id, { any: params.data.any, chats: params.data.names });
    message = { type: CONTENT_WATCH_LIST_START, params: params.data };
    resultSchema = watchListStartResultSchema;
  } else if (req.method === Method.send_draft) {
    // Envio aprovado (sessão 4.1): só com o bilhete do envio que este service worker começou para um item aprovado no painel. O
    // authorize roda depois de achar a aba e passar pela trava (um envio que nem chega a uma aba não gasta o teto nem o bilhete); o
    // que vai à aba vem da fila da extensão. Os parâmetros do RPC só dizem a conversa e o bilhete (que nunca volta em erro).
    if (!control?.sends || !sendDraftParamsSchema.safeParse(req.params ?? {}).success) {
      return err(req.id, ErrorCode.SEND_NOT_AUTHORIZED, NOT_AUTHORIZED_MESSAGE);
    }
    const sends = control.sends;
    sendAuthorize = () => sends.authorize(req.params ?? {});
    message = { type: CONTENT_SEND_DRAFT };
    resultSchema = sendDraftResultSchema;
  } else if (req.method === Method.save_contact) {
    // Sessão 4.4: só um passo do envio aprovado (a bridge o recusa pelo /rpc), depois do send_draft, com o mesmo bilhete. Roteado como
    // o send_draft: o authorizeSave roda depois de achar a aba e passar pela trava, e o que vai à aba (número e nome) vem da fila.
    const sends = control?.sends;
    const authorizeSave = sends?.authorizeSave;
    if (!sends || !authorizeSave || !saveContactParamsSchema.safeParse(req.params ?? {}).success) {
      return err(req.id, ErrorCode.CONTACT_SAVE_NOT_AUTHORIZED, SAVE_NOT_AUTHORIZED_MESSAGE);
    }
    saveAuthorize = () => authorizeSave.call(sends, req.params ?? {});
    message = { type: CONTENT_SAVE_CONTACT };
    resultSchema = saveContactResultSchema;
  } else {
    return err(req.id, ErrorCode.UNKNOWN_METHOD, 'Método desconhecido.');
  }
  let tabIds: number[];
  let discarded = false;
  try {
    // Várias abas (ou uma antiga, sem content script): tenta a ativa e a usada mais recentemente primeiro.
    const found = await tabs.query(WHATSAPP_URL_PATTERN);
    discarded = found.some((t) => t.discarded);
    tabIds = found
      .filter((t): t is typeof t & { id: number } => t.id !== undefined && !t.discarded)
      .sort(byUse)
      .map((t) => t.id);
  } catch {
    return err(req.id, ErrorCode.INTERNAL, 'Falha ao procurar a aba do WhatsApp.');
  }
  if (tabIds.length === 0 && discarded) {
    return err(req.id, ErrorCode.WHATSAPP_TAB_DISCARDED, 'O Chrome descartou a aba do WhatsApp Web para economizar memória; ela precisa ser acordada, sem abrir outra.');
  }
  if (tabIds.length === 0) {
    return err(req.id, ErrorCode.NO_WHATSAPP_TAB, 'Nenhuma aba do WhatsApp Web aberta.');
  }
  if (limiter && isCountedAction(req.method)) {
    const taken = await limiter.take(req.method);
    if (!taken.ok) return err(req.id, ErrorCode.RATE_LIMITED, taken.message);
  }
  if (sendAuthorize) {
    let authorized: Outcome<SendDraftContentParams | ReactContentParams>;
    try {
      authorized = await sendAuthorize();
    } catch {
      authorized = { ok: false, error: { code: ErrorCode.SEND_NOT_AUTHORIZED, message: NOT_AUTHORIZED_MESSAGE } };
    }
    if (!authorized.ok) return err(req.id, authorized.error.code, authorized.error.message);
    message = { type: 'emoji' in authorized.value ? CONTENT_REACT : CONTENT_SEND_DRAFT, params: authorized.value };
  }
  if (saveAuthorize) {
    let authorized: Outcome<SaveContactContentParams>;
    try {
      authorized = await saveAuthorize();
    } catch {
      authorized = { ok: false, error: { code: ErrorCode.CONTACT_SAVE_NOT_AUTHORIZED, message: SAVE_NOT_AUTHORIZED_MESSAGE } };
    }
    if (!authorized.ok) return err(req.id, authorized.error.code, authorized.error.message);
    message = { type: CONTENT_SAVE_CONTACT, params: authorized.value };
  }
  if (lookup) {
    // Sessão 4.3: conta no teto diário de consultas antes de ir à aba (depois da aba e da trava: uma consulta que nem chega a uma aba
    // não gasta o teto). Consultar números em massa também é abuso.
    let taken: Outcome<unknown>;
    try {
      taken = await lookup.numbers.takeLookup();
    } catch {
      taken = { ok: false, error: { code: ErrorCode.INTERNAL, message: NO_NUMBERS_MESSAGE } };
    }
    if (!taken.ok) return err(req.id, taken.error.code, taken.error.message);
  }
  let raw: unknown;
  let answered = false;
  for (const tabId of tabIds) {
    try {
      raw = await tabs.sendMessage(tabId, message);
      answered = true;
      break;
    } catch (e) {
      // Aba sem content script (aberta antes de a extensão carregar): tenta a próxima. O send_draft vai para UMA aba só: passa para
      // a próxima só se ninguém recebeu a mensagem; qualquer outra falha (a aba fechou ou recarregou no meio) pode ter vindo depois
      // do Enter.
      if (sendAuthorize && !isNoReceiverError(e)) {
        return err(req.id, ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, 'A aba do WhatsApp parou de responder no meio do envio: não dá para saber se a mensagem saiu; confira a conversa.');
      }
      // Sessão 4.10: o mesmo para a digitação: nunca digita de novo em outra aba, e o fluxo sabe que pode ter sobrado texto.
      if (req.method === Method.type_draft && !isNoReceiverError(e)) {
        return err(req.id, ErrorCode.DRAFT_INTERRUPTED, TYPING_LOST);
      }
      // Sessão 4.4: o save_contact também vai para UMA aba só (a do envio); uma falha que não é "ninguém recebeu" pode ter vindo depois
      // do clique em salvar.
      if (saveAuthorize && !isNoReceiverError(e)) {
        return err(req.id, ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, 'A aba do WhatsApp parou de responder no meio do salvar contato: não dá para saber se o contato foi salvo; confira os contatos.');
      }
    }
  }
  if (!answered) {
    return err(req.id, ErrorCode.CONTENT_SCRIPT_UNAVAILABLE, 'Nenhuma das ' + tabIds.length + ' aba(s) do WhatsApp respondeu; recarregue a página.');
  }
  const contentError = contentErrorSchema.safeParse(raw);
  if (contentError.success) {
    // Um erro inesperado do content script pode ter vindo no meio da digitação (sessão 4.10).
    if (req.method === Method.type_draft && contentError.data.error.code === ErrorCode.INTERNAL) return err(req.id, ErrorCode.DRAFT_INTERRUPTED, TYPING_LOST);
    return err(req.id, contentError.data.error.code, contentError.data.error.message);
  }
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success && req.method === Method.type_draft) return err(req.id, ErrorCode.DRAFT_INTERRUPTED, TYPING_LOST);
  if (!parsed.success) return err(req.id, ErrorCode.INVALID_RESPONSE, 'Resposta inválida do content script.');
  if (lookup) {
    // Só uma resposta do número pedido vale (e só ela é guardada para o propose_draft com newNumber).
    const r = parsed.data as { number: string; profile: NumberProfile };
    if (r.number !== lookup.number) return err(req.id, ErrorCode.INVALID_RESPONSE, 'Resposta inválida do content script (outro número).');
    try {
      await lookup.numbers.record(r.number, r.profile);
    } catch {
      return err(req.id, ErrorCode.INTERNAL, 'A consulta deu certo, mas não deu para guardá-la (o rascunho com esse número seria recusado): consulte de novo.');
    }
  }
  if (openedUnique) await control?.sends?.noteOpened?.((parsed.data as { name: string }).name);
  if (openedNumber !== undefined) {
    // Sessão 4.9: uma conta comercial mostra o nome da empresa no cabeçalho. Só com verifiedBy (o número conferido nos dados do
    // contato) o nome vai à fila de envios, com o número pedido; ela só o aceita para o envio em andamento com esse número. Falhar aqui
    // não muda a resposta: sem o registro, o authorize recusa esse nome (falha fechada).
    const r = parsed.data as { name: string; verifiedBy?: 'contact_info' };
    if (r.verifiedBy === 'contact_info' && control?.sends?.noteNumberOpened) {
      try {
        await control.sends.noteNumberOpened(openedNumber, r.name);
      } catch {
        // Sem registro: o envio é recusado no authorize.
      }
    }
  }
  const response: ResponseMessage = { type: 'response', id: req.id, ok: true, result: parsed.data };
  control?.answered?.(response, (raw as { sole?: unknown }).sole === true);
  return response;
}

/**
 * Depois de instalar ou recarregar a extensão, as abas do WhatsApp já abertas ficam sem content script (o antigo
 * perde a ligação com a extensão). Pergunta a cada aba e injeta o script só onde ninguém responde, sem recarregar a página.
 * Devolve quantas abas receberam o script.
 */
export async function ensureContentScripts(tabs: TabsApi, inject: (tabId: number) => Promise<void>): Promise<number> {
  let found: { id?: number; discarded?: boolean }[];
  try {
    found = await tabs.query(WHATSAPP_URL_PATTERN);
  } catch {
    return 0;
  }
  let injected = 0;
  for (const tab of found) {
    if (tab.id === undefined || tab.discarded) continue;
    try {
      await tabs.sendMessage(tab.id, { type: CONTENT_PING });
    } catch {
      try {
        await inject(tab.id);
        injected++;
      } catch {
        // Aba ainda carregando ou fechada no meio: o manifest injeta quando ela terminar de carregar.
      }
    }
  }
  return injected;
}

/** Resposta do content script ao ping. Não lê nada além da existência da raiz do app. */
export function answerPing(doc: { querySelector(sel: string): unknown }, now: () => number = Date.now): PingResult {
  return { pong: true, whatsappReady: doc.querySelector(SELECTORS.appRoot) !== null, ts: now() };
}

/**
 * Resposta do content script à sonda do DOM: acha a raiz pelo nome (seletores só em selectors.ts)
 * e devolve a estrutura mascarada, ou ROOT_NOT_FOUND.
 */
export function answerProbe(
  doc: Pick<Document, 'querySelector'>,
  rawParams: unknown,
): DomProbeResult | { ok: false; error: ProtocolError } {
  const parsed = domProbeParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return { ok: false, error: { code: ErrorCode.BAD_REQUEST, message: 'Parâmetros inválidos para dom_probe.' } };
  const { root, ...options } = parsed.data;
  const el = doc.querySelector(PROBE_ROOT_SELECTORS[root]);
  if (!el) {
    return { ok: false, error: { code: ErrorCode.ROOT_NOT_FOUND, message: 'A raiz "' + root + '" não existe na página (o WhatsApp Web terminou de carregar?).' } };
  }
  return { root, ...probeDom(el, options) };
}
