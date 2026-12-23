import { DEFAULT_PORT, ErrorCode } from '@zap/shared';
import { Connection } from './connection';
import type { ConnectionStatus, SocketLike } from './connection';
import { DRAFTS_KEY, LAST_ACCEPT_KEY, createDraftQueue } from './drafts';
import { GET_STATUS, RECONNECT_ALARM, ensureContentScripts, handleRequest, isTrustedHello } from './logic';
import type { DraftMethods, TabsApi } from './logic';
import { CONN_STATUS_KEY, handlePanelMessage, isPanelSender } from './panelapi';
import { NUMBER_CHECKS_KEY, NUMBER_LOOKUP_COUNT_KEY, createNumberChecks } from './numberchecks';
import { NEW_NUMBER_COUNT_KEY, SEND_COUNT_KEY, SEND_QUEUE_KEY, createSendQueue } from './sends';
import type { ConnStatusRecord, PanelDeps } from './panelapi';
import { createExtensionLimiter } from './ratelimit';
import { createSendScheduler } from './scheduler';

const tabsApi: TabsApi = {
  query: (url) => chrome.tabs.query({ url }),
  sendMessage: (tabId, message) => chrome.tabs.sendMessage(tabId, message),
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

/** O status publicado para o painel (storage.session, chave connStatus), com desde quando está nesse estado. */
let connRecord: ConnStatusRecord | null = null;
function publishStatus(s: ConnectionStatus): void {
  connRecord = { ...s, since: connRecord?.state === s.state ? connRecord.since : Date.now() };
  void chrome.storage.session.set({ [CONN_STATUS_KEY]: connRecord }).catch(() => {});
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
  sendBusy: () => sends.busy(),
  // Sessão 4.3: o propose_draft com newNumber só passa com uma consulta recente (e leva o perfil dela), e uma conversa nova com
  // número de cada vez, somando a fila de envios.
  numbers,
  sendNumbers: () => sends.newNumbers(),
  store: {
    load: () => chrome.storage.session.get([DRAFTS_KEY, LAST_ACCEPT_KEY]),
    async save(s) {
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
    load: async () => (await chrome.storage.session.get(SEND_QUEUE_KEY))[SEND_QUEUE_KEY],
    save: (s) => chrome.storage.session.set({ [SEND_QUEUE_KEY]: s }),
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
});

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
  handleRequest: (req) =>
    handleRequest(req, tabsApi, {
      scheduleReload: () => setTimeout(() => chrome.runtime.reload(), RELOAD_DELAY_MS),
      drafts: draftMethods,
      // Sessão 4.4: o save_contact passa pela mesma fila (authorizeSave), com o bilhete do envio em andamento.
      sends: {
        authorize: (params) => sends.authorize(params), authorizeSave: (params) => sends.authorizeSave(params), list: () => sends.summaries(),
        // Sessão 4.9: o nome que o open_number conferiu nos dados do contato (conta comercial), só para o envio em andamento.
        noteNumberOpened: (number, name) => sends.noteNumberOpened(number, name),
      },
      numbers: { takeLookup: () => numbers.takeLookup(), record: (n, p) => numbers.record(n, p) },
    }, limiter),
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
  getStatus: () => conn.getStatus(),
  acceptBusy: () => queue.busy(),
  sendApproved: (ticket, draft) => conn.sendApproved(ticket, draft),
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
  const r = await queue.accept(id, (draft) => conn.sendAcceptDraft(draft));
  if (!r.ok) return r;
  // Terminado o aceite, um envio que esperava pode começar.
  void r.value.done.then(kickSends, () => {});
  return { ok: true, value: { started: true } };
}

const draftMethods: DraftMethods = {
  propose: (params) => queue.propose(params),
  async list() {
    const s = await queue.summaries();
    return { drafts: s.drafts, sidePanel: typeof chrome.sidePanel !== 'undefined', ...(s.lastAccept ? { lastAccept: s.lastAccept } : {}) };
  },
  accept: startAccept,
  discard: (id) => queue.discard(id),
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
};

/** O alarme acorda o service worker (setTimeout não) e reconecta se preciso. */
function ensureAlarm(): void {
  void chrome.alarms.get(RECONNECT_ALARM).then((a) => {
    if (!a) chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) {
    void conn.ensureConnected();
    void kickSends();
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
void conn.ensureConnected();
// Ao acordar: um envio que sobrou de um worker que morreu vira failed (sweep ao carregar) e o agendador olha a fila.
void kickSends();
