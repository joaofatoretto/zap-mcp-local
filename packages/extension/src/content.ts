import { CONTENT_PING, CONTENT_PROBE, HELLO, answerPing, answerProbe } from './logic';

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === CONTENT_PING) {
    sendResponse(answerPing(document));
  } else if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === CONTENT_PROBE) {
    sendResponse(answerProbe(document, (message as { params?: unknown }).params));
  }
  return false;
});

// Acorda o service worker (e a conexão com a bridge) quando o WhatsApp Web abre.
chrome.runtime.sendMessage({ type: HELLO }).catch(() => {});
