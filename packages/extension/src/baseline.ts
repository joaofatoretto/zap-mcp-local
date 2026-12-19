// Linha de base do envio aprovado (sessão 4.1): no começo da digitação do type_draft (depois das conferências dele e antes do
// primeiro caractere), o content script anota a conversa, o id da última linha de mensagem montada e a hora. O send_draft só aperta
// Enter se houver uma anotação recente da mesma conversa e a última linha montada ainda for a anotada: uma mensagem que chegou
// durante o fluxo (mesmo marcada como lida sozinha pelo WhatsApp, com a conversa aberta e rolada até o fim) impede o envio.
// Fica só na memória da aba; nunca guarda texto. Uso único: o send_draft a consome, dê certo ou não.
import { readMountedMessages } from './messages';
import type { RawMessage } from './messages';
import { CONVERSATION_SELECTORS, queryFirst } from './selectors';

/** Uma anotação vale por este tempo (o type_draft leva até 25 s; folga para o envio começar logo depois). */
export const BASELINE_MAX_AGE_MS = 90_000;

export interface Baseline {
  /** Título da conversa (cabeçalho), como o type_draft o conferiu. */
  chat: string;
  /** id da última linha de mensagem montada da conversa, ou null se não havia nenhuma. */
  lastId: string | null;
  /** Quando foi anotada (relógio do Pace do content script). */
  at: number;
}

let noted: Baseline | null = null;

/** Anota a linha de base (troca a anterior). */
export function noteBaseline(b: Baseline): void {
  noted = { chat: b.chat, lastId: b.lastId, at: b.at };
}

/** Esquece a anotação (um type_draft novo começou). */
export function clearBaseline(): void {
  noted = null;
}

/** Devolve a anotação e a apaga (uso único). */
export function takeBaseline(): Baseline | null {
  const b = noted;
  noted = null;
  return b;
}

/** id da última linha de mensagem (montada ou não) da lista lida com readMountedMessages, ou null. */
export function lastMessageId(msgs: readonly RawMessage[]): string | null {
  return msgs.at(-1)?.id ?? null;
}

/** id da última linha de mensagem da conversa aberta na página, ou null (sem conversa ou sem linhas). */
export function readLastMessageId(doc: ParentNode): string | null {
  const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
  return root ? lastMessageId(readMountedMessages(root)) : null;
}
