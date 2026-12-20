// Linha de base do envio aprovado (sessão 4.1): no começo da digitação do type_draft (depois das conferências dele e antes do
// primeiro caractere), o content script anota a conversa, o id da última linha de mensagem montada e a hora. O send_draft só aperta
// Enter se houver uma anotação recente da mesma conversa e a última linha montada ainda for a anotada: uma mensagem que chegou
// durante o fluxo (mesmo marcada como lida sozinha pelo WhatsApp, com a conversa aberta e rolada até o fim) impede o envio.
// Fica só na memória da aba; nunca guarda texto. Uso único: o send_draft a consome, dê certo ou não.
// A marca de abertura fecha a janela de antes da digitação: o open_chat e o open_contact anotam, no sucesso, a conversa que ficou
// aberta e o id da última linha de mensagem; o type_draft só anota a linha de base se a marca for recente, da mesma conversa e a
// última linha ainda for a anotada. Uma mensagem que chegou entre a abertura e o começo da digitação (marcada como lida sozinha,
// com a aba em foco e a conversa aberta no fim) deixa o type_draft sem linha de base, e o send_draft recusa.
// Origem (sessão 4.3): o open_number anota na marca que a conversa foi aberta por ele, para um número canônico; o type_draft a leva
// para a linha de base, e o send_draft de um item newNumber só aperta Enter com essa origem e exatamente esse número. O open_chat e o
// open_contact anotam a marca sem origem, e todo open_chat, open_contact, open_number e open_self_chat apaga a marca no começo.
// Sessão 4.4: a abertura pelo número (takeNumberOpening) fica à parte da marca, para o save_contact, que vem depois do send_draft.
import { sameChatName } from '@zap/shared';
import { between } from './chatlist';
import type { Pace } from './chatlist';
import { readMountedMessages } from './messages';
import type { RawMessage } from './messages';
import { CONVERSATION_SELECTORS, queryFirst } from './selectors';

/** Uma anotação vale por este tempo (o type_draft leva até 25 s; folga para o envio começar logo depois). */
export const BASELINE_MAX_AGE_MS = 90_000;

/** Sessão 4.3: quem abriu a conversa. number: o open_number, para esse número canônico. */
export type OpenOrigin = { kind: 'number'; number: string };

export interface Baseline {
  /** Título da conversa (cabeçalho), como o type_draft o conferiu. */
  chat: string;
  /** id da última linha de mensagem montada da conversa, ou null se não havia nenhuma. */
  lastId: string | null;
  /** Quando foi anotada (relógio do Pace do content script). */
  at: number;
  /** A origem da marca de abertura de que esta linha de base veio (sessão 4.3); sem ela, aberta por open_chat ou open_contact. */
  origin?: OpenOrigin | undefined;
}

let noted: Baseline | null = null;

/** Cópia da origem (nunca a mesma referência), ou undefined. */
function copyOrigin(o: OpenOrigin | undefined): OpenOrigin | undefined {
  return o === undefined ? undefined : { kind: o.kind, number: o.number };
}

/** Anota a linha de base (troca a anterior). */
export function noteBaseline(b: Baseline): void {
  const origin = copyOrigin(b.origin);
  noted = { chat: b.chat, lastId: b.lastId, at: b.at, ...(origin === undefined ? {} : { origin }) };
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

/**
 * Marca de abertura: a conversa que o open_chat ou o open_contact deixou aberta (o nome que ele devolveu), o id da última linha de
 * mensagem naquela hora e quando (relógio do Pace). Só memória da aba, sem texto.
 */
export interface OpenMark {
  chat: string;
  lastId: string | null;
  at: number;
  /** Sessão 4.3: só o open_number anota (kind 'number' e o número canônico); o open_chat e o open_contact, nenhuma. */
  origin?: OpenOrigin | undefined;
}

let openMark: OpenMark | null = null;

/**
 * Sessão 4.4: a última abertura pelo open_number (o título que ele deixou no cabeçalho, o número canônico e a hora), para o
 * save_contact conferir que a conversa aberta é a que o open_number abriu para esse número. Anotada junto com a marca de abertura
 * de origem number; o type_draft NÃO a consome (takeOpenMark não mexe nela); todo open_chat, open_contact, open_number e
 * open_self_chat a apaga no começo (clearOpenMark), e uma marca sem origem number a apaga. Só o save_contact a consome (uso único).
 * Só memória da aba, sem texto de mensagem.
 */
export interface NumberOpening {
  chat: string;
  number: string;
  at: number;
}

let numberOpening: NumberOpening | null = null;

/** Anota a marca de abertura (troca a anterior). Com origem number, anota também a abertura pelo número (sessão 4.4). */
export function noteOpenMark(m: OpenMark): void {
  const origin = copyOrigin(m.origin);
  openMark = { chat: m.chat, lastId: m.lastId, at: m.at, ...(origin === undefined ? {} : { origin }) };
  numberOpening = origin?.kind === 'number' ? { chat: m.chat, number: origin.number, at: m.at } : null;
}

/**
 * Esquece a marca de abertura (um open_chat, open_contact, open_number ou open_self_chat novo começou), e com ela a abertura pelo
 * número.
 */
export function clearOpenMark(): void {
  openMark = null;
  numberOpening = null;
}

/** Devolve a abertura pelo número (sessão 4.4) e a apaga (uso único: o save_contact a consome, dê certo ou não). */
export function takeNumberOpening(): NumberOpening | null {
  const o = numberOpening;
  numberOpening = null;
  return o === null ? null : { chat: o.chat, number: o.number, at: o.at };
}

/** Devolve a marca de abertura e a apaga (uso único: o type_draft a consome, comece a digitar ou não). */
export function takeOpenMark(): OpenMark | null {
  const m = openMark;
  openMark = null;
  return m;
}

/** Anota a marca de abertura da conversa aberta agora na página, na hora. Nunca lança: se a leitura falhar, a marca fica apagada. */
export function markOpened(doc: ParentNode, chat: string, at: number): void {
  try {
    noteOpenMark({ chat, lastId: readLastMessageId(doc), at });
  } catch {
    clearOpenMark();
  }
}

/** Espera da última linha de mensagem assentar numa conversa aberta agora (relógio do pace). */
export const OPEN_MARK_SETTLE = {
  /** Pausa entre duas leituras. */
  gapMs: [300, 500] as const,
  /** Teto da espera, contado do começo dela. */
  maxMs: 2_000,
  /** Quanto a espera pode passar do prazo do open_chat ou do open_contact (25 s), abaixo dos 30 s da bridge. */
  overDeadlineMs: 2_000,
} as const;

/**
 * Anota a marca de abertura depois de uma abertura que deu certo. Conversa aberta agora (fresh, pelo clique): o WhatsApp pode ainda
 * estar desenhando as linhas (o cabeçalho e o contêiner de mensagens já existem), então espera o id da última linha ficar igual em
 * duas leituras seguidas, com 300 a 500 ms entre elas; nenhuma linha (null) não conta como assentada (pode ser o desenho), só no
 * teto. Teto: OPEN_MARK_SETTLE.maxMs e endBy, no relógio do pace (nenhuma pausa começa se passaria deles; com a aba escondida os
 * timers esticam, então nem espera). Sem assentar no teto, anota o último lido (lado seguro: se mudar depois, o envio recusa). Já
 * aberta (fresh false): anota na hora. Nunca lança: se a leitura falhar, a marca fica apagada. origin (só o open_number): vai na
 * marca.
 */
export async function markOpenedSettled(
  doc: ParentNode, chat: string, pace: Pace, o: { fresh: boolean; hidden: boolean; endBy: number; origin?: OpenOrigin | undefined },
): Promise<void> {
  try {
    let last = readLastMessageId(doc);
    if (o.fresh && !o.hidden) {
      const end = Math.min(pace.now() + OPEN_MARK_SETTLE.maxMs, o.endBy);
      for (;;) {
        const gap = between(pace, OPEN_MARK_SETTLE.gapMs);
        if (pace.now() + gap > end) break;
        await pace.sleep(gap);
        const next = readLastMessageId(doc);
        const settled = next === last && next !== null;
        last = next;
        if (settled) break;
      }
    }
    noteOpenMark({ chat, lastId: last, at: pace.now(), ...(o.origin === undefined ? {} : { origin: o.origin }) });
  } catch {
    clearOpenMark();
  }
}

/**
 * A linha de base pode ser anotada no começo da digitação? Só com uma marca de abertura recente (de 0 a menos de
 * BASELINE_MAX_AGE_MS; do futuro, relógio estranho, não vale), da mesma conversa (sameChatName) e com a mesma última linha de
 * mensagem de agora. Qualquer outro caso: não (o send_draft recusa sem linha de base).
 */
export function openMarkAllows(mark: OpenMark | null, now: { chat: string; lastId: string | null; at: number }): boolean {
  if (mark === null) return false;
  const age = now.at - mark.at;
  if (!(age >= 0 && age < BASELINE_MAX_AGE_MS)) return false;
  return sameChatName(mark.chat, now.chat) && mark.lastId === now.lastId;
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
