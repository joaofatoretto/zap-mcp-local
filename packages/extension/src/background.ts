import { AUTO_EXPOSURE_MS, DEFAULT_PORT, ErrorCode, Method, SEND_TIMEOUT_MS, WATCH_PORT_PREFIX, WHATSAPP_URL_PATTERN, foldChatName } from '@zap/shared';
import { AUTO_SENT_KEY, createAutoLog } from './autolog';
import { AUTO_WAITING_KEY, createAutopilot, proposeDraft, trustedChat } from './autopilot';
import { autoBadge, createAutoControl, modeState } from './autosend';
import { Connection } from './connection';
import type { ConnectionStatus, SocketLike } from './connection';
import { DRAFTS_KEY, LAST_ACCEPT_KEY, createDraftQueue } from './drafts';
import { HEARD_KEY, HEARD_MARK_KEY, createListening } from './listening';
import { AUTO_GATE, CONTENT_STOP_TYPING, GET_STATUS, RECONNECT_ALARM, ensureContentScripts, handleRequest, isTrustedHello } from './logic';
import type { DraftMethods, TabsApi } from './logic';
import { CONN_STATUS_KEY, handlePanelMessage, isPanelSender } from './panelapi';
import { NUMBER_CHECKS_KEY, NUMBER_LOOKUP_COUNT_KEY, createNumberChecks } from './numberchecks';
import { NEW_NUMBER_COUNT_KEY, SEND_COUNT_KEY, SEND_QUEUE_KEY, createSendQueue } from './sends';
import type { ConnStatusRecord, PanelDeps } from './panelapi';
import { afterAccept, afterSend, createTypingWatch } from './typingend';
import { createQueueKeeper } from './queuekeeper';
import type { KeyValueStore } from './queuekeeper';
import { createExtensionLimiter } from './ratelimit';
import { createReadWatch, lastRead } from './readwatch';
import { createSendScheduler } from './scheduler';
import { createWatchHub } from './watchhub';

/**
 * Quando começou cada ação em andamento nas abas do WhatsApp (sessão 4.10): com alguma, a extensão não se recarrega. Uma aba que parou de
 * responder conta só por TAB_ACTION_MAX_MS (toda ação do content script tem um prazo bem menor).
 */
const tabActions = new Set<{ at: number }>();
const TAB_ACTION_MAX_MS = 2 * 60_000;
const tabBusy = (): boolean => [...tabActions].some((a) => Date.now() - a.at < TAB_ACTION_MAX_MS);
const tabsApi: TabsApi = {
  query: (url) => chrome.tabs.query({ url }),
  async sendMessage(tabId, message) {
    const action = { at: Date.now() };
    tabActions.add(action);
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } finally {
      tabActions.delete(action);
    }
  },
  async wake(tabId) {
    // Pôr a aba na frente (na janela dela, sem trazer a janela) já faz o Chrome recarregá-la. Se ela já era a ativa, isso não muda nada:
    // aí recarrega. Nenhuma das duas chamadas precisa da permissão "tabs".
    await chrome.tabs.update(tabId, { active: true });
    await new Promise((r) => setTimeout(r, WAKE_CHECK_MS));
    if ((await chrome.tabs.get(tabId)).discarded) await chrome.tabs.reload(tabId);
  },
};
/** Tempo para o Chrome tirar a aba do descarte depois de ela vir para a frente. */
const WAKE_CHECK_MS = 500;
/** Dá tempo da resposta do reload_extension chegar à bridge antes de a extensão reiniciar. */
const RELOAD_DELAY_MS = 300;
/** Trava de segurança do limite de ritmo; os instantes ficam no storage.session para o reinício do worker não zerar a conta. */
const RATE_STAMPS_KEY = 'rateStamps';
const limiter = createExtensionLimiter({
  store: {
    async load() {
      return (await chrome.storage.session.get(RATE_STAMPS_KEY))[RATE_STAMPS_KEY];
    },
    save: (stamps) => chrome.storage.session.set({ [RATE_STAMPS_KEY]: stamps }),
  },
});

const area = (a: chrome.storage.StorageArea): KeyValueStore => ({
  get: async (key) => (await a.get(key))[key],
  set: (items) => a.set(items),
  remove: (key) => a.remove(key),
});
/**
 * O envio automático escolhido pelo usuário no painel (sessão 4.20): só o handlePanelMessage o muda. Quem o usa é o autopilot (sessão 4.21). O storage.local
 * é aberto a content scripts por padrão: fecha, porque nenhum nosso o usa e os níveis moram nele.
 */
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
const auto = createAutoControl({ local: area(chrome.storage.local), session: area(chrome.storage.session), onChange: () => autoChanged(), onAsk: () => pilot.touch() });
/** Sessão 4.21: o que o usuário mudou vale já para as mensagens que iam sair sem clique, e o selo acompanha. */
function autoChanged(): void {
  pilot.touch();
  reviewAuto();
  // Uma conversa que esperava pode ter ganhado um nível agora: ela passa a ficar também no disco.
  void pilot.adoptWaiting([]);
  void showAuto().catch(() => {});
}
/** Os envios sem clique que não podem mais sair voltam a pedi-lo agora. */
const reviewAuto = (): void => void sends.review().catch(() => {});
/** Sem conseguir ler a lista, a cópia vai sem ela: uma vazia diria que nenhuma conversa espera. */
const waitingCopy = async (): Promise<{ waiting?: string[] }> => {
  const waiting = await pilot.waitingChats();
  return waiting ? { waiting } : {};
};
const AUTO_END_ALARM = 'zap-auto-end';
/** O selo do ícone, e o alarme que o tira quando o tempo do auto mode acaba. */
async function showAuto(): Promise<void> {
  const s = await auto.state();
  const badge = autoBadge(s, Date.now());
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setTitle({ title: badge.title });
  if (s.mode && modeState(s.mode, Date.now()) === 'on') chrome.alarms.create(AUTO_END_ALARM, { when: s.mode.until });
  else await chrome.alarms.clear(AUTO_END_ALARM);
}

/** A fila do painel numa recarga da extensão (sessão 4.10): selada na memória da bridge, e o aviso do que se perdeu. */
const keeper = createQueueKeeper({
  local: area(chrome.storage.local),
  session: area(chrome.storage.session),
  // A de envios primeiro: aprovar e cancelar passam pela de rascunhos de dentro dela.
  snapshot: async () => ({ sends: await sends.snapshot(), drafts: await queue.state(), checks: await numbers.snapshot(), ...(await waitingCopy()) }),
  async adopt(raw) {
    await numbers.adopt(raw.checks);
    await pilot.adoptWaiting(raw.waiting);
    return { sends: await sends.adopt(raw.sends), drafts: await queue.adopt(raw.drafts) };
  },
  busy: () => tabBusy() || sends.busy() || queue.busy(),
  link: () => (conn.getStatus().state !== 'connected' ? 'offline' : conn.canKeepQueue() ? 'ready' : 'unable'),
  keep: (ref, blob) => conn.keepQueue(ref, blob),
  take: (ref) => conn.takeQueue(ref),
  reload: () => void setTimeout(() => chrome.runtime.reload(), RELOAD_DELAY_MS),
});

/** O que o agente está escutando, ou escutou há pouco (sessão 1.9): para o auto mode do painel (sessões 4.20 a 4.22) perguntar. */
const listening = createListening({
  now: () => Date.now(),
  load: async () => (await chrome.storage.session.get(HEARD_KEY))[HEARD_KEY],
  save: (entries) => chrome.storage.session.set({ [HEARD_KEY]: entries }),
  // Sessão 4.21: só a hora, sem nomes, para uma recarga saber que não sabe.
  loadMark: async () => (await chrome.storage.local.get(HEARD_MARK_KEY))[HEARD_MARK_KEY],
  saveMark: (mark) => chrome.storage.local.set({ [HEARD_MARK_KEY]: mark }),
  onHeard: () => {
    pilot.touch();
    reviewAuto();
  },
});
const reads = createReadWatch();
/** O que saiu sem clique, com os tetos próprios (sessão 4.21): conversa e hora, no storage.local. */
const autoLog = createAutoLog({
  now: () => Date.now(),
  load: async () => (await chrome.storage.local.get(AUTO_SENT_KEY))[AUTO_SENT_KEY],
  save: (book) => chrome.storage.local.set({ [AUTO_SENT_KEY]: book }),
});
/** As travas do envio sem clique (sessão 4.21). */
const pilot = createAutopilot({
  auto, listening, log: autoLog,
  // Um service worker que acorda, ou a extensão que se recarrega, ainda sabe quais conversas esperam.
  waiting: {
    async load() {
      const lists = (await Promise.all([chrome.storage.session.get(AUTO_WAITING_KEY), chrome.storage.local.get(AUTO_WAITING_KEY)])).map((r) => r[AUTO_WAITING_KEY]).filter((v) => v !== undefined);
      return lists.length === 0 ? undefined : lists.every((v) => Array.isArray(v)) ? lists.flat() : null;
    },
    async save(names) {
      const { levels, damaged } = await auto.state();
      const kept = names.filter((n) => levels.some((l) => l.level !== 'ask' && foldChatName(l.name) === n));
      // Uma que falha não impede a outra: ao ler, valem as duas juntas.
      const disk = damaged ? undefined : kept.length > 0 ? chrome.storage.local.set({ [AUTO_WAITING_KEY]: kept }) : chrome.storage.local.remove(AUTO_WAITING_KEY);
      await Promise.allSettled([chrome.storage.session.set({ [AUTO_WAITING_KEY]: names }), disk]);
    },
  },
  drafts: async () => (await queue.state()).drafts,
  bridge: () => ({ connected: !keeper.closing() && conn.getStatus().state === 'connected', marks: conn.marksAutomatic() }),
  lost: () => keeper.lost(),
});
/** As observações da lista (sessão 1.8): cada uma tem uma porta com o content script e vale só nesta conexão com a bridge. */
const watches = createWatchHub((id, event) => conn.sendWatchEvent(id, event), listening);

/** O status publicado para o painel (storage.session, chave connStatus), com desde quando está nesse estado. */
let connRecord: ConnStatusRecord | null = null;
function publishStatus(s: ConnectionStatus): void {
  connRecord = { ...s, since: connRecord?.state === s.state ? connRecord.since : Date.now() };
  void chrome.storage.session.set({ [CONN_STATUS_KEY]: connRecord }).catch(() => {});
  if (s.state === 'connected') void keeper.settle().catch(() => {});
  else watches.closeAll();
  // Conectou (ou caiu): o agendador de envios olha de novo.
  void kickSends();
}

/**
 * Consultas de número (sessão 4.3): as que deram certo no storage.session (só memória, valem 30 min) e a contagem de consultas do dia
 * no storage.local (só a data e um número), contada antes de a consulta ir à aba.
 */
const numbers = createNumberChecks({
  store: {
    load: async () => (await chrome.storage.session.get(NUMBER_CHECKS_KEY))[NUMBER_CHECKS_KEY],
    save: (checks) => chrome.storage.session.set({ [NUMBER_CHECKS_KEY]: checks }),
  },
  countStore: {
    load: async () => (await chrome.storage.local.get(NUMBER_LOOKUP_COUNT_KEY))[NUMBER_LOOKUP_COUNT_KEY],
    save: (c) => chrome.storage.local.set({ [NUMBER_LOOKUP_COUNT_KEY]: c }),
  },
});

/** Fila de rascunhos do painel (sessão 2.3), no storage.session: só memória, some quando o Chrome fecha. */
const queue = createDraftQueue({
  // Aceite e envio nunca correm juntos (a bridge também recusa um segundo fluxo do painel).
  // Sessão 4.10: nem com uma recarga decidida (conferido sem await antes de começar, como o busy).
  sendBusy: () => sends.busy() || keeper.closing(),
  // Sessão 4.3: o propose_draft com newNumber só passa com uma consulta recente (e leva o perfil dela), e uma conversa nova com
  // número de cada vez, somando a fila de envios.
  numbers,
  sendNumbers: () => sends.newNumbers(),
  store: {
    async load() {
      await keeper.ready();
      return chrome.storage.session.get([DRAFTS_KEY, LAST_ACCEPT_KEY]);
    },
    async save(s) {
      keeper.noteDrafts(s);
      if (s.lastAccept) await chrome.storage.session.set({ [DRAFTS_KEY]: s.drafts, [LAST_ACCEPT_KEY]: s.lastAccept });
      else {
        await chrome.storage.session.set({ [DRAFTS_KEY]: s.drafts });
        await chrome.storage.session.remove(LAST_ACCEPT_KEY);
      }
    },
  },
});

/**
 * Fila de envios aprovados (sessão 4.1): a fila no storage.session (só memória: some quando o Chrome fecha) e a contagem do dia no
 * storage.local (sessão 4.5: a data, um sal local e, por conversa que recebeu hoje, um SHA-256 com sal e uma hora; nunca nomes), para
 * os tetos por conversa valerem mesmo se o worker ou o Chrome reiniciarem.
 */
const sends = createSendQueue({
  store: {
    async load() {
      await keeper.ready();
      return (await chrome.storage.session.get(SEND_QUEUE_KEY))[SEND_QUEUE_KEY];
    },
    save(s) {
      keeper.noteSends(s);
      return chrome.storage.session.set({ [SEND_QUEUE_KEY]: s });
    },
  },
  countStore: {
    load: async () => (await chrome.storage.local.get(SEND_COUNT_KEY))[SEND_COUNT_KEY],
    save: (c) => chrome.storage.local.set({ [SEND_COUNT_KEY]: c }),
  },
  // Sessão 4.3: o teto próprio dos envios a números novos, na mesma forma.
  newNumberCountStore: {
    load: async () => (await chrome.storage.local.get(NEW_NUMBER_COUNT_KEY))[NEW_NUMBER_COUNT_KEY],
    save: (c) => chrome.storage.local.set({ [NEW_NUMBER_COUNT_KEY]: c }),
  },
  drafts: queue,
  guard: pilot,
  // Um envio sem clique segurado no meio da digitação: ela para já, e o texto sai da caixa.
  onHold: () => void (async () => {
    for (const t of await chrome.tabs.query({ url: WHATSAPP_URL_PATTERN })) {
      if (t.id !== undefined) await chrome.tabs.sendMessage(t.id, { type: CONTENT_STOP_TYPING }).catch(() => {});
    }
  })().catch(() => {}),
});

/** Como a digitação do aceite ou do envio em andamento acabou, mesmo que a bridge suma no meio (sessão 4.10). */
const typing = createTypingWatch();

const conn = new Connection({
  async getConfig() {
    const { token, port } = await chrome.storage.local.get(['token', 'port']);
    const p = Number(port);
    return {
      ...(typeof token === 'string' && token.trim() ? { token: token.trim() } : {}),
      port: Number.isInteger(p) && p > 0 && p < 65536 ? p : DEFAULT_PORT,
    };
  },
  createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
  handleRequest: async (req) => {
    // Depois de uma recarga, a fila de antes volta antes de qualquer proposta ou leitura dela.
    if (req.method !== Method.reload_extension) await keeper.settle().catch(() => {});
    if (keeper.closing()) {
      return {
        type: 'response', id: req.id, ok: false,
        error: { code: ErrorCode.BUSY, message: 'A extensão está se recarregando; tente de novo em alguns segundos. Nada foi feito.' },
      };
    }
    const response = handleRequest(req, tabsApi, {
      reload: (force) => keeper.reload(force),
      drafts: draftMethods,
      // Sessão 4.4: o save_contact passa pela mesma fila (authorizeSave), com o bilhete do envio em andamento.
      sends: {
        authorize: (params) => sends.authorize(params), authorizeSave: (params) => sends.authorizeSave(params), list: () => sends.summaries(),
        // Sessão 4.9: o nome que o open_number conferiu nos dados do contato (conta comercial), só para o envio em andamento.
        noteNumberOpened: (number, name) => sends.noteNumberOpened(number, name),
        typeAfter: (params) => sends.typeAfter(params),
        // Sessão 4.21: num envio sem clique, a conversa vem da fila, e os passos param se ele voltou a pedir o clique.
        openStep: (params) => sends.openStep(params), typeStep: () => sends.typeStep(), noteOpened: (name) => sends.noteOpened(name),
      },
      numbers: { takeLookup: () => numbers.takeLookup(), record: (n, p) => numbers.record(n, p) },
      watches,
      // Sessão 4.21: o que o agente vai receber conta antes de a resposta sair daqui.
      answered(res, sole) {
        const heard = reads.read(req, res, sole);
        if (heard) listening.read(heard);
        const read = lastRead(req, res);
        if (read) pilot.noteRead(read.chat, read.lastId);
      },
    }, limiter);
    if (req.method === Method.type_draft) typing.observe(req, response);
    return response;
  },
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as number),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => clearInterval(h as number),
  async loadReplacedAt() {
    const { replacedAt } = await chrome.storage.session.get('replacedAt');
    return typeof replacedAt === 'number' ? replacedAt : undefined;
  },
  saveReplacedAt(at) {
    if (at === undefined) void chrome.storage.session.remove('replacedAt');
    else void chrome.storage.session.set({ replacedAt: at });
  },
  onStatus: publishStatus,
});

/**
 * O agendador de envios (scheduler.ts): a fila decide se um envio começa agora (sends.tick); ele roda num setTimeout até o próximo
 * instante útil, a cada alarme (RECONNECT_ALARM, a cada 30 s: acorda o worker), a cada mudança de status da conexão, a cada ação do
 * painel e quando um aceite ou envio termina.
 */
const scheduler = createSendScheduler({
  sends,
  // Com uma recarga decidida, nenhum envio começa.
  getStatus: () => (keeper.closing() ? { state: 'idle' } : conn.getStatus()),
  acceptBusy: () => queue.busy() || keeper.closing(),
  async sendApproved(ticket, draft, automatic) {
    typing.begin(draft.text);
    return afterSend(await conn.sendApproved(ticket, draft, SEND_TIMEOUT_MS, automatic), typing, () => sends.closeTicket(ticket), async (chat) => {
      const r = await handleRequest({ type: 'request', id: 'clear', method: Method.clear_draft, params: { chat, text: draft.text } }, tabsApi, undefined, limiter);
      return r.ok;
    });
  },
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as number),
});
const kickSends = (): Promise<void> => scheduler.kick();
publishStatus(conn.getStatus());

/** O aceite (botão do painel ou accept_draft da bridge): sem conexão, recusa sem mexer na fila; o resultado chega depois. */
async function startAccept(id: unknown): Promise<{ ok: true; value: { started: true } } | { ok: false; error: { code: string; message: string } }> {
  if (conn.getStatus().state !== 'connected') {
    return { ok: false, error: { code: ErrorCode.EXTENSION_NOT_CONNECTED, message: 'A extensão não está conectada à bridge; aceite quando ela conectar.' } };
  }
  if (keeper.closing()) return { ok: false, error: { code: ErrorCode.BUSY, message: 'A extensão está se recarregando; aceite de novo em alguns segundos.' } };
  const r = await queue.accept(id, async (draft) => {
    typing.begin(draft.text);
    return afterAccept(await conn.sendAcceptDraft(draft), typing);
  });
  if (!r.ok) return r;
  // Terminado o aceite, um envio que esperava pode começar.
  void r.value.done.then(kickSends, () => {});
  return { ok: true, value: { started: true } };
}

const draftMethods: DraftMethods = {
  propose: (params) => proposeDraft({ queue, sends, pilot, kick: () => void kickSends() }, params),
  async list() {
    const s = await queue.summaries();
    return { drafts: s.drafts, sidePanel: typeof chrome.sidePanel !== 'undefined', ...(s.lastAccept ? { lastAccept: s.lastAccept } : {}) };
  },
  async accept(id) {
    const d = (await queue.state()).drafts.find((x) => x.id === id);
    const r = await startAccept(id);
    // Como no discard: pela bridge, não é o usuário, e o rascunho sai da fila quando a digitação termina.
    if (r.ok && d) await pilot.noteDropped(d);
    return r;
  },
  async discard(id) {
    const d = (await queue.state()).drafts.find((x) => x.id === id);
    const r = await queue.discard(id);
    // Quem tira pela bridge não é o usuário: a conversa continua esperando por ele.
    if (r.ok && d) await pilot.noteDropped(d);
    return r;
  },
};

const panelDeps: PanelDeps = {
  queue,
  getConn: () => connRecord,
  async accept(id) {
    const r = await startAccept(id);
    return r.ok ? { ok: true } : r;
  },
  sends,
  onSendsChanged: () => void kickSends(),
  keeper,
  auto,
  pilot,
  autoOut: async () => ({ sent: await autoLog.list(), exposure: await listening.exposure(AUTO_EXPOSURE_MS, trustedChat(await auto.state())) }),
};

/** O alarme acorda o service worker (setTimeout não) e reconecta se preciso. */
function ensureAlarm(): void {
  void chrome.alarms.get(RECONNECT_ALARM).then((a) => {
    if (!a) chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_END_ALARM) autoChanged();
  if (alarm.name === RECONNECT_ALARM) {
    void conn.ensureConnected();
    void keeper.settle().catch(() => {});
    void kickSends();
    // Sessão 4.21: ver a hora de vez em quando é o que faz notar que o relógio voltou, e o auto mode não durar mais do que o escolhido.
    void auto.state();
    // E a hora da última leitura que o disco não aceitou é tentada de novo.
    void listening.exposure(1, () => true);
  }
});
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  void conn.ensureConnected();
});
chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  void conn.ensureConnected();
  // Instalada ou recarregada (inclusive pelo reload_extension): põe o content script novo nas abas já abertas.
  void ensureContentScripts(tabsApi, async (tabId) => {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  // Só o token e a porta (as opções) reiniciam a conexão: as contagens do dia (sendCount, newNumberSendCount, numberLookupCount)
  // também moram no storage.local e mudam no meio de um envio ou de uma consulta.
  if (area === 'local' && ('token' in changes || 'port' in changes)) conn.restart();
});

chrome.runtime.onConnect.addListener((port) => {
  // Só de um content script da própria extensão numa aba do WhatsApp.
  if (!port.name.startsWith(WATCH_PORT_PREFIX)) return;
  if (port.sender?.id === chrome.runtime.id && port.sender.tab?.url?.startsWith('https://web.whatsapp.com/')) watches.connect(port);
  else port.disconnect();
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Só aceita mensagens da própria extensão.
  if (sender.id !== chrome.runtime.id) return false;
  if (isPanelSender(sender, chrome.runtime.id)) {
    // Painel lateral: a fila de rascunhos (nunca de um content script, que sempre tem sender.tab).
    handlePanelMessage(message, panelDeps).then(
      (r) => sendResponse(r ?? { ok: false, error: { code: ErrorCode.UNKNOWN_METHOD, message: 'Mensagem desconhecida.' } }),
      () => sendResponse({ ok: false, error: { code: ErrorCode.INTERNAL, message: 'Falha na fila de rascunhos.' } }),
    );
    return true;
  }
  // Sessão 4.21: a última pergunta de um envio sem clique, só do content script numa aba do WhatsApp, com a chave que ele recebeu.
  if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === AUTO_GATE) {
    if (!sender.tab?.url?.startsWith('https://web.whatsapp.com/')) return false;
    sends.gate((message as { key?: unknown }).key).then(sendResponse, () => sendResponse(false));
    return true;
  }
  if (isTrustedHello(message, sender, chrome.runtime.id)) {
    void conn.ensureConnected();
  } else if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === GET_STATUS) {
    sendResponse(conn.getStatus());
  }
  return false;
});

// O ícone da extensão abre o painel lateral (Chrome 116+; sem a API, só as opções continuam).
if (typeof chrome.sidePanel !== 'undefined') {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

ensureAlarm();
void showAuto().catch(() => {});
void conn.ensureConnected();
// Ao acordar: um envio que sobrou de um worker que morreu vira failed (sweep ao carregar) e o agendador olha a fila.
void kickSends();
