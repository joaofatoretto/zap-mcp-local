// Triagem das não lidas: só reorganiza o que o list_chats devolveu (nome, prévia, hora, contagem, menção). Nunca abre uma conversa.
import { TRIAGE_DEFAULT_MAX_CHARS, TRIAGE_DEFAULT_MAX_CHATS, TRIAGE_DEFAULT_PREVIEW_CHARS } from '@zap/shared';
import type { ChatListItem, ListChatsResult, ListChatsStop, TriageUnreadToolInput } from '@zap/shared';

/** Uma conversa da triagem: o que a lista mostra, sem o fromMe (já está em qual lista ela entrou). */
export type TriageChat = Omit<ChatListItem, 'fromMe' | 'preview'> & { preview?: string };

export interface TriageResult {
  /** Conversas não lidas vistas na lista (antes do orçamento). */
  unreadChats: number;
  /** Soma das contagens de não lidas (as só "marcadas como não lida" não têm contagem e não entram). */
  unreadMessages: number;
  /** Quantas conversas vieram abaixo (toReply + waiting). */
  shown: number;
  /** Conversas não lidas que ficaram de fora pelo orçamento (as mais novas). */
  omitted: number;
  /** Quantas conversas a rolagem da lista viu e o total da lista. */
  scanned: number;
  total: number | null;
  stop: ListChatsStop;
  /** A lista inteira foi percorrida (as conversas arquivadas não entram): não há outra não lida que a triagem não tenha visto. */
  complete: boolean;
  tabHidden?: true;
  /** Como a ordem foi decidida: pela hora que a lista mostra, ou (hora ilegível) pela posição na lista, de baixo para cima. */
  orderedBy: 'time' | 'list';
  /** O usuário deve resposta: a última mensagem é de outra pessoa. Da mais antiga para a mais nova. */
  toReply: TriageChat[];
  /** Esperam o outro: a última mensagem é do usuário. Da mais antiga para a mais nova. */
  waiting: TriageChat[];
}

export interface TriageBudget {
  maxChats: number;
  previewChars: number;
  maxChars: number;
}

export function triageBudget(input: TriageUnreadToolInput = {}): TriageBudget {
  return {
    maxChats: input.max_chats ?? TRIAGE_DEFAULT_MAX_CHATS,
    previewChars: input.preview_chars ?? TRIAGE_DEFAULT_PREVIEW_CHARS,
    maxChars: input.max_chars ?? TRIAGE_DEFAULT_MAX_CHARS,
  };
}

const isUnread = (c: ChatListItem): boolean => (c.unread ?? 0) > 0 || c.markedUnread === true;

// Hora da lista -> idade aproximada -----------------------------------------------------

/** Quantos dias atrás (0 = hoje) e, só para hoje, os minutos desde a meia-noite. */
export interface ListAge {
  days: number;
  minutes: number | null;
}

const WEEKDAYS: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
  dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

const DAY_MS = 86_400_000;
const utcDay = (y: number, m: number, d: number): number => Date.UTC(y, m, d) / DAY_MS;

/**
 * Lê o que a lista mostra no lugar da hora: "10:42" (hoje), "ontem", dia da semana ("terça", últimos 6 dias) ou data
 * ("08/12/2026", dia/mês/ano, como no WhatsApp em português). null quando não reconhece o formato. O dia da semana usa o fuso do
 * processo que roda o MCP, que é o da mesma máquina da extensão.
 */
export function parseListTime(label: string, now: Date): ListAge | null {
  const s = label.normalize('NFD').replace(/\p{M}/gu, '').replace(/-feira/g, '').replace(/[.\p{Cf}]/gu, '').trim().toLowerCase();
  const clock = /^(\d{1,2}):(\d{2})\s*([ap]m)?$/.exec(s);
  if (clock) {
    let h = Number(clock[1]);
    if (clock[3]) h = (h % 12) + (clock[3] === 'pm' ? 12 : 0);
    const m = Number(clock[2]);
    return h < 24 && m < 60 ? { days: 0, minutes: h * 60 + m } : null;
  }
  if (s === 'hoje' || s === 'today') return { days: 0, minutes: null };
  if (s === 'ontem' || s === 'yesterday') return { days: 1, minutes: null };
  const wd = WEEKDAYS[s];
  if (wd !== undefined) {
    const back = (now.getDay() - wd + 7) % 7;
    return { days: back === 0 ? 7 : back, minutes: null };
  }
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (date) {
    const year = date[3]!.length === 2 ? 2000 + Number(date[3]) : Number(date[3]);
    const [day, month] = [Number(date[1]), Number(date[2])];
    const parsed = new Date(Date.UTC(year, month - 1, day));
    // Data impossível (31/02): o Date a "corrige" em silêncio; aqui vira rótulo desconhecido.
    if (parsed.getUTCDate() !== day || parsed.getUTCMonth() !== month - 1) return null;
    const days = utcDay(now.getFullYear(), now.getMonth(), now.getDate()) - utcDay(year, month - 1, day);
    return days >= 0 ? { days, minutes: null } : null;
  }
  return null;
}

/**
 * Da mais antiga para a mais nova. A lista vem da mais nova para a mais antiga, exceto as fixadas, que ficam no topo
 * mesmo velhas: por isso ordena pela hora que a lista mostra (dia; no mesmo dia, hora) e desempata (e decide, quando
 * algum rótulo não é reconhecido) pela posição na lista, de baixo para cima.
 */
export function sortOldestFirst(chats: readonly ChatListItem[], now: Date): { sorted: ChatListItem[]; orderedBy: 'time' | 'list' } {
  const withPos = chats.map((chat, pos) => ({ chat, pos, age: parseListTime(chat.time, now) }));
  const byList = (a: { chat: ChatListItem; pos: number }, b: { chat: ChatListItem; pos: number }): number =>
    (b.chat.index ?? b.pos) - (a.chat.index ?? a.pos) || b.pos - a.pos;
  const allKnown = withPos.every((x) => x.age !== null);
  withPos.sort((a, b) => {
    if (allKnown) {
      const x = a.age!;
      const y = b.age!;
      if (x.days !== y.days) return y.days - x.days;
      if (x.minutes !== null && y.minutes !== null && x.minutes !== y.minutes) return x.minutes - y.minutes;
    }
    return byList(a, b);
  });
  return { sorted: withPos.map((x) => x.chat), orderedBy: allKnown ? 'time' : 'list' };
}

// Orçamento --------------------------------------------------------------------------

/** Corta no limite com "…", sem partir um par substituto (emoji). */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 0) return '';
  let end = max - 1;
  const code = s.charCodeAt(end - 1);
  if (end > 0 && code >= 0xd800 && code <= 0xdbff) end--;
  return s.slice(0, end).trimEnd() + '…';
}

function toTriageChat(c: ChatListItem, previewChars: number): TriageChat {
  const { fromMe: _fromMe, preview, ...rest } = c;
  const cut = cutText(preview, previewChars);
  return cut === '' ? rest : { ...rest, preview: cut };
}

/**
 * Monta a triagem a partir do que o list_chats devolveu (com unreadOnly): ordena da mais antiga para a mais nova, separa as
 * que esperam resposta do usuário (última mensagem recebida) das que esperam o outro (última dele) e corta no orçamento:
 * no máximo maxChats conversas, prévias de previewChars caracteres e, se o JSON ainda passar de maxChars, as mais novas saem.
 * measure é o tamanho de um valor já serializado (a tool usa o JSON com os escapes de < e >).
 */
export function buildTriage(
  list: ListChatsResult,
  budget: TriageBudget,
  now: Date,
  measure: (value: unknown) => number = (v) => JSON.stringify(v).length,
): TriageResult {
  const unread = list.chats.filter(isUnread);
  const { sorted, orderedBy } = sortOldestFirst(unread, now);
  const make = (k: number): TriageResult => {
    const kept = sorted.slice(0, k);
    return {
      unreadChats: unread.length,
      unreadMessages: unread.reduce((n, c) => n + (c.unread ?? 0), 0),
      shown: kept.length,
      omitted: unread.length - kept.length,
      scanned: list.scanned,
      total: list.total,
      stop: list.stop,
      complete: list.stop === 'end' || (list.total !== null && list.scanned >= list.total),
      ...(list.tabHidden ? { tabHidden: true as const } : {}),
      orderedBy,
      toReply: kept.filter((c) => c.fromMe !== true).map((c) => toTriageChat(c, budget.previewChars)),
      waiting: kept.filter((c) => c.fromMe === true).map((c) => toTriageChat(c, budget.previewChars)),
    };
  };
  let k = Math.min(sorted.length, budget.maxChats);
  // A mais antiga é a que mais importa: se o JSON passar do orçamento, a mais nova sai primeiro.
  let result = make(k);
  while (k > 0 && measure(result) > budget.maxChars) result = make(--k);
  return result;
}
