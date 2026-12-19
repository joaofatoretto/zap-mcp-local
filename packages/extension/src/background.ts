import { DEFAULT_PORT } from '@zap/shared';
import { Connection } from './connection';
import type { SocketLike } from './connection';
import { GET_STATUS, RECONNECT_ALARM, ensureContentScripts, handleRequest, isTrustedHello } from './logic';
import type { TabsApi } from './logic';
import { createExtensionLimiter } from './ratelimit';

const tabsApi: TabsApi = {
  query: (url) => chrome.tabs.query({ url }),
  sendMessage: (tabId, message) => chrome.tabs.sendMessage(tabId, message),
};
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
    handleRequest(req, tabsApi, { scheduleReload: () => setTimeout(() => chrome.runtime.reload(), RELOAD_DELAY_MS) }, limiter),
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
});

/** O alarme acorda o service worker (setTimeout não) e reconecta se preciso. */
function ensureAlarm(): void {
  void chrome.alarms.get(RECONNECT_ALARM).then((a) => {
    if (!a) chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) void conn.ensureConnected();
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

chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'local') conn.restart();
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Só aceita mensagens da própria extensão.
  if (sender.id !== chrome.runtime.id) return false;
  if (isTrustedHello(message, sender, chrome.runtime.id)) {
    void conn.ensureConnected();
  } else if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === GET_STATUS) {
    sendResponse(conn.getStatus());
  }
  return false;
});

ensureAlarm();
void conn.ensureConnected();
