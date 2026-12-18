import { answerListChats } from './chatlist';
import { CONTENT_LIST_CHATS, CONTENT_PING, CONTENT_PROBE, HELLO, answerPing, answerProbe } from './logic';

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
  const params = typeof message === 'object' && message !== null ? (message as { params?: unknown }).params : undefined;
  if (type === CONTENT_PING) {
    sendResponse(answerPing(document));
  } else if (type === CONTENT_PROBE) {
    sendResponse(answerProbe(document, params));
  } else if (type === CONTENT_LIST_CHATS) {
    // Rola a lista com pausas: a resposta é assíncrona (return true mantém o canal aberto).
    answerListChats(document, params).then(sendResponse, () =>
      sendResponse({ ok: false, error: { code: 'INTERNAL', message: 'Falha ao ler a lista de conversas.' } }),
    );
    return true;
  }
  return false;
});

// Acorda o service worker (e a conexão com a bridge) quando o WhatsApp Web abre.
chrome.runtime.sendMessage({ type: HELLO }).catch(() => {});
