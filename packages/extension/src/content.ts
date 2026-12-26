import { answerDownloadAudio } from './audio';
import { answerCheckNewChat } from './chatcheck';
import { answerListChatsWithFilter } from './chatfilter';
import { answerMarkUnread, answerMenuProbe } from './chatmenu';
import { answerOpenContact } from './contact';
import { answerClearDraft, answerTypeDraft } from './draft';
import {
  CONTENT_CANCEL_QUOTE, CONTENT_CHECK_NEW_CHAT, CONTENT_CLEAR_DRAFT, CONTENT_DOWNLOAD_AUDIO, CONTENT_LIST_CHATS, CONTENT_LOOKUP_NUMBER, CONTENT_MARK_READ, CONTENT_MARK_UNREAD, CONTENT_MENU_PROBE, CONTENT_OPEN_CONTACT, CONTENT_OPEN_NUMBER, CONTENT_OPEN_SELF_CHAT, CONTENT_OPEN_CHAT, CONTENT_PING, CONTENT_PROBE, CONTENT_QUOTE_MESSAGE, CONTENT_REACT, CONTENT_READ_MESSAGES, CONTENT_SAVE_CONTACT, CONTENT_SEARCH_PROBE, CONTENT_SEND_DRAFT, CONTENT_TYPE_DRAFT, CONTENT_WATCH_LIST_START, CONTENT_WATCH_START, HELLO,
  answerPing, answerProbe,
} from './logic';
import { answerMarkRead } from './markread';
import { answerLookupNumber, answerOpenNumber } from './number';
import { answerReadMessages } from './messages';
import { answerOpenChat } from './openchat';
import { answerCancelQuote, answerQuoteMessage } from './quote';
import { answerReact } from './react';
import { answerSearchProbe } from './searchprobe';
import { answerSaveContact } from './savecontact';
import { answerOpenSelfChat } from './selfchat';
import { answerSendDraft } from './send';
import { answerWatchStart } from './watch';
import { answerWatchListStart } from './watchlist';

/** A extensão se recarregou e deixou este content script para trás (sessão 4.10): o chrome.runtime dele perde o id. */
const orphaned = (): boolean => {
  try {
    return chrome.runtime?.id === undefined;
  } catch {
    return true;
  }
};

/** Respostas que rolam e esperam: assíncronas (return true mantém o canal aberto). Nunca loga conteúdo. */
const ASYNC_ANSWERS: Record<string, { run: (params: unknown) => Promise<unknown>; failure: string }> = {
  [CONTENT_LIST_CHATS]: { run: (p) => answerListChatsWithFilter(document, p), failure: 'Falha ao ler a lista de conversas.' },
  [CONTENT_OPEN_CHAT]: { run: (p) => answerOpenChat(document, p), failure: 'Falha ao abrir a conversa.' },
  [CONTENT_READ_MESSAGES]: { run: (p) => answerReadMessages(document, p), failure: 'Falha ao ler as mensagens.' },
  [CONTENT_TYPE_DRAFT]: { run: (p) => answerTypeDraft(document, p, undefined, orphaned), failure: 'Falha ao digitar o rascunho (nada foi enviado).' },
  [CONTENT_CLEAR_DRAFT]: { run: (p) => answerClearDraft(document, p), failure: 'Falha ao apagar o rascunho.' },
  [CONTENT_OPEN_SELF_CHAT]: { run: (p) => answerOpenSelfChat(document, p), failure: 'Falha ao abrir a conversa consigo mesmo.' },
  [CONTENT_OPEN_CONTACT]: { run: (p) => answerOpenContact(document, p), failure: 'Falha ao abrir a conversa com o contato (nada foi digitado na conversa).' },
  // Sessão 4.3 (número não salvo): as mensagens de falha nunca repetem o número.
  [CONTENT_LOOKUP_NUMBER]: {
    run: (p) => answerLookupNumber(document, p),
    failure: 'Falha na consulta do número pelo painel "Nova conversa" (nada foi aberto; confira se o painel ficou aberto).',
  },
  [CONTENT_OPEN_NUMBER]: {
    run: (p) => answerOpenNumber(document, p),
    failure: 'Falha ao abrir a conversa com o número (nada foi digitado na conversa; confira se o painel ficou aberto).',
  },
  [CONTENT_CHECK_NEW_CHAT]: {
    run: (p) => answerCheckNewChat(document, p),
    failure: 'Falha na conferência das conversas não lidas pela pesquisa (nada foi aberto; confira se a caixa de pesquisa ficou vazia).',
  },
  [CONTENT_MENU_PROBE]: { run: (p) => answerMenuProbe(document, p), failure: 'Falha na sonda do menu.' },
  [CONTENT_MARK_UNREAD]: { run: (p) => answerMarkUnread(document, p), failure: 'Falha ao marcar a conversa como não lida.' },
  [CONTENT_MARK_READ]: { run: (p) => answerMarkRead(document, p), failure: 'Falha ao marcar a conversa como lida.' },
  [CONTENT_QUOTE_MESSAGE]: { run: (p) => answerQuoteMessage(document, p), failure: 'Falha ao citar a mensagem (nada foi digitado nem enviado).' },
  [CONTENT_CANCEL_QUOTE]: { run: (p) => answerCancelQuote(document, p), failure: 'Falha ao cancelar a citação.' },
  // Sessão 5.2: só pede o download pelo menu da mensagem; nunca digita nem envia.
  [CONTENT_DOWNLOAD_AUDIO]: {
    run: (p) => answerDownloadAudio(document, p),
    failure: 'Falha ao baixar a mensagem de voz pelo menu (nada foi digitado nem enviado; confira se o menu da mensagem ficou aberto).',
  },
  [CONTENT_SEND_DRAFT]: { run: (p) => answerSendDraft(document, p), failure: 'Falha no envio (confira a conversa).' },
  [CONTENT_REACT]: { run: (p) => answerReact(document, p), failure: 'Falha na reação (confira a mensagem na conversa).' },
  // Sessão 4.4: sem resposta do content script, pode ter salvo (o fluxo trata INTERNAL depois do clique como incerto).
  [CONTENT_SAVE_CONTACT]: {
    run: (p) => answerSaveContact(document, p),
    failure: 'Falha ao salvar o contato (pode ter salvo: confira os contatos no WhatsApp e se o formulário "Novo contato" ficou aberto).',
  },
  [CONTENT_SEARCH_PROBE]: { run: (p) => answerSearchProbe(document, p), failure: 'Falha na sonda da pesquisa (confira se a caixa de pesquisa ficou vazia).' },
};

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
  const params = typeof message === 'object' && message !== null ? (message as { params?: unknown }).params : undefined;
  if (type === CONTENT_PING) {
    sendResponse(answerPing(document));
  } else if (type === CONTENT_PROBE) {
    sendResponse(answerProbe(document, params));
  } else if (type === CONTENT_WATCH_START) {
    // Só lê a lista: não pega a trava da aba, e as outras operações seguem enquanto ela observa.
    sendResponse(answerWatchStart(document, params, (name) => chrome.runtime.connect({ name })));
  } else if (type === CONTENT_WATCH_LIST_START) {
    sendResponse(answerWatchListStart(document, params, (name) => chrome.runtime.connect({ name })));
  } else if (typeof type === 'string' && Object.hasOwn(ASYNC_ANSWERS, type)) {
    const answer = ASYNC_ANSWERS[type]!;
    answer.run(params).then(sendResponse, () => sendResponse({ ok: false, error: { code: 'INTERNAL', message: answer.failure } }));
    return true;
  }
  return false;
});

// Acorda o service worker (e a conexão com a bridge) quando o WhatsApp Web abre.
chrome.runtime.sendMessage({ type: HELLO }).catch(() => {});
