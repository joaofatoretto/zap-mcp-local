import { AUTO_SENT_KEY } from './autolog';
import { AUTO_LEVELS_KEY, AUTO_MODE_KEY, AUTO_STOP_KEY } from './autosend';
import { DRAFTS_KEY, LAST_ACCEPT_KEY, parseDraftState } from './drafts';
import { HEARD_KEY } from './listening';
import { CONN_STATUS_KEY } from './panelapi';
import type { ConnStatusRecord } from './panelapi';
import { createPanel } from './panelview';
import { QUEUE_NOTICE_KEY } from './queuekeeper';
import { NEW_NUMBER_COUNT_KEY, SEND_COUNT_KEY, SEND_QUEUE_KEY } from './sends';

// Painel lateral (sessão 2.3): pede a fila e o status ao service worker ao abrir e depois reage ao storage.session.
const root = document.getElementById('app');
if (root) {
  const panel = createPanel(document, root, {
    send: (message) => chrome.runtime.sendMessage(message),
    openOptions: () => void chrome.runtime.openOptionsPage(),
  });
  void panel.refresh();

  const asConn = (v: unknown): ConnStatusRecord | null =>
    typeof v === 'object' && v !== null && typeof (v as ConnStatusRecord).state === 'string' && typeof (v as ConnStatusRecord).since === 'number'
      ? (v as ConnStatusRecord)
      : null;

  chrome.storage.onChanged.addListener((changes, area) => {
    // Sessão 4.20: o envio automático mudou (outra aba do painel).
    // Sessão 4.21: ou algo saiu sem clique, ou o que o agente escuta ou leu mudou.
    if ((area === 'session' && (AUTO_MODE_KEY in changes || HEARD_KEY in changes)) ||
      (area === 'local' && (AUTO_LEVELS_KEY in changes || AUTO_STOP_KEY in changes || AUTO_SENT_KEY in changes))) void panel.refresh();
    // A fila de envios e o aviso da recarga (storage.session) e as contagens do dia (storage.local; a dos números novos é da sessão 4.3): pede o retrato
    // inteiro ao service worker.
    if ((area === 'session' && (SEND_QUEUE_KEY in changes || QUEUE_NOTICE_KEY in changes)) || (area === 'local' && (SEND_COUNT_KEY in changes || NEW_NUMBER_COUNT_KEY in changes))) {
      void panel.refresh();
    }
    if (area !== 'session') return;
    if (CONN_STATUS_KEY in changes) panel.set({ conn: asConn(changes[CONN_STATUS_KEY]?.newValue) });
    if (DRAFTS_KEY in changes || LAST_ACCEPT_KEY in changes) {
      // Lê as duas chaves juntas: a fila e o último aceite mudam juntos no fim de um aceite.
      void chrome.storage.session.get([DRAFTS_KEY, LAST_ACCEPT_KEY]).then((raw) => {
        const s = parseDraftState(raw);
        panel.set({ drafts: s.drafts, ...(s.lastAccept ? { lastAccept: s.lastAccept } : { lastAccept: undefined }) });
      });
    }
  });
  // A hora "desde" e o aviso que expira se atualizam sozinhos; um aceite perdido (service worker que morreu) sai do "Digitando…".
  setInterval(() => void panel.tick(), 30_000);
  // A contagem regressiva dos envios aprovados ("sai em ~N s").
  setInterval(() => panel.clock(), 1_000);
}
