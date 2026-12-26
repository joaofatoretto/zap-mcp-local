import {
  AUTO_CHAT_HOURLY_CAP, AUTO_HOURLY_CAP, AUTO_LEVELS_MAX, AUTO_LOG_KEEP_MS, AUTO_LOG_MAX, AUTO_STREAK_MAX, AUTO_STREAK_RESET_MS, CHAT_NAME_MAX,
  SEND_HOUR_WINDOW_MS, chatNameKey,
} from '@zap/shared';

/**
 * O que saiu sem clique (sessão 4.21): a lista que o painel mostra e a conta dos tetos próprios, num registro só, no chrome.storage.local: os tetos
 * valem mesmo se o Chrome reiniciar. Só a conversa (que já tem o nível guardado ali), a hora e como terminou: nunca o texto.
 * - Conta antes de liberar (add); sem conseguir ler ou gravar, nada sai sem clique.
 * - Estragado: vale como teto atingido por uma hora, regravado assim.
 * Módulo puro: o storage e o relógio são injetados.
 */
export const AUTO_SENT_KEY = 'autoSent';

/** going: liberada, ainda sem resposta. held: uma trava a segurou depois de contada (não saiu). unsure: não dá para saber, ou não apareceu. */
export type AutoSentState = 'going' | 'sent' | 'unsure' | 'held';
export interface AutoSentItem {
  /** O rascunho: as mensagens de uma sequência têm o mesmo. */
  id: string;
  chat: string;
  at: number;
  state: AutoSentState;
}
/** Propostas seguidas de uma conversa sem um clique do usuário nela: id é a última contada. */
interface Streak {
  chat: string;
  n: number;
  id: string;
  at: number;
}
interface Book {
  v: 1;
  items: AutoSentItem[];
  streaks: Streak[];
  /** O registro anterior estava estragado: nada sai sem clique até aqui. */
  blockedUntil?: number;
}
export type AutoCap = 'chat_cap' | 'hour_cap' | 'streak' | 'count_unreadable';

const STATES: readonly unknown[] = ['going', 'sent', 'unsure', 'held'];
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isName = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= CHAT_NAME_MAX;
const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 64;

/** null: estragado. */
export function parseBook(raw: unknown): Book | null {
  if (raw === undefined) return { v: 1, items: [], streaks: [] };
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.items) || !Array.isArray(r.streaks) || (r.blockedUntil !== undefined && !isTime(r.blockedUntil))) return null;
  const items = r.items as Partial<AutoSentItem>[];
  const streaks = r.streaks as Partial<Streak>[];
  if (items.length > AUTO_LOG_MAX || !items.every((x) => x && isId(x.id) && isName(x.chat) && isTime(x.at) && STATES.includes(x.state))) return null;
  if (streaks.length > AUTO_LEVELS_MAX || !streaks.every((x) => x && isId(x.id) && isName(x.chat) && isTime(x.at) && Number.isInteger(x.n) && x.n! >= 1)) return null;
  return {
    v: 1, items: items.map(({ id, chat, at, state }) => ({ id, chat, at, state }) as AutoSentItem),
    streaks: streaks.map(({ chat, n, id, at }) => ({ chat, n, id, at }) as Streak), ...(r.blockedUntil === undefined ? {} : { blockedUntil: r.blockedUntil as number }),
  };
}

export interface AutoLog {
  /**
   * As messages mensagens do rascunho id para chat cabem agora? waiting: as que já esperam antes delas, na conversa e ao todo. null: cabem.
   */
  room(e: { id: string; chat: string; messages: number }, waiting: { chat: number; all: number }): Promise<AutoCap | null>;
  /** Conta uma mensagem que vai sair agora. false: não deu para gravar, e ela não pode sair. */
  add(e: { id: string; chat: string }): Promise<boolean>;
  /** Como terminou a última mensagem contada do rascunho. */
  settle(id: string, state: Exclude<AutoSentState, 'going'>): Promise<void>;
  /** O usuário aprovou uma mensagem desta conversa com um clique: a conta das seguidas recomeça. */
  clicked(chat: string): Promise<void>;
  /** O que saiu, ou pode ter saído, da mais nova para a mais antiga. */
  list(): Promise<AutoSentItem[]>;
}

/** Uma going mais velha que isto ficou sem resposta (o service worker morreu no meio): não dá para saber. */
const GOING_STALE_MS = 5 * 60_000;

export function createAutoLog(d: { load(): Promise<unknown>; save(book: unknown): Promise<void>; now(): number }): AutoLog {
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn);
    chain = run.catch(() => {});
    return run;
  };
  /** Lança se o storage falhar. */
  async function read(): Promise<Book> {
    const book = parseBook(await d.load());
    if (book) return book;
    const blocked: Book = { v: 1, items: [], streaks: [], blockedUntil: d.now() + SEND_HOUR_WINDOW_MS };
    await d.save(blocked);
    return blocked;
  }
  const same = (a: string, b: string): boolean => chatNameKey(a) === chatNameKey(b);
  /** Uma hora no futuro (o relógio voltou) continua contando. */
  const streakOf = (b: Book, chat: string): Streak | undefined => b.streaks.find((s) => same(s.chat, chat) && s.at > d.now() - AUTO_STREAK_RESET_MS);

  return {
    room: (e, waiting) => serial(async () => {
      let b: Book;
      try {
        b = await read();
      } catch {
        return 'count_unreadable';
      }
      const t = d.now();
      if (b.blockedUntil !== undefined && t < b.blockedUntil) return 'count_unreadable';
      const hour = b.items.filter((x) => x.at > t - SEND_HOUR_WINDOW_MS);
      if (hour.filter((x) => same(x.chat, e.chat)).length + waiting.chat + e.messages > AUTO_CHAT_HOURLY_CAP) return 'chat_cap';
      if (hour.length + waiting.all + e.messages > AUTO_HOURLY_CAP) return 'hour_cap';
      const streak = streakOf(b, e.chat);
      return streak && streak.id !== e.id && streak.n >= AUTO_STREAK_MAX ? 'streak' : null;
    }),

    add: (e) => serial(async () => {
      try {
        const b = await read();
        const t = d.now();
        if (b.blockedUntil !== undefined && t < b.blockedUntil) return false;
        const old = streakOf(b, e.chat);
        const streak: Streak = { chat: e.chat, n: old ? old.n + (old.id === e.id ? 0 : 1) : 1, id: e.id, at: t };
        await d.save({
          v: 1,
          items: [...b.items.filter((x) => x.at > t - AUTO_LOG_KEEP_MS), { id: e.id, chat: e.chat, at: t, state: 'going' as const }].slice(-AUTO_LOG_MAX),
          streaks: [...b.streaks.filter((s) => !same(s.chat, e.chat) && s.at > t - AUTO_STREAK_RESET_MS), streak].slice(-AUTO_LEVELS_MAX),
        } satisfies Book);
        return true;
      } catch {
        return false;
      }
    }),

    settle: (id, state) => serial(async () => {
      const b = await read();
      const last = b.items.findLast((x) => x.id === id && x.state === 'going');
      if (!last) return;
      last.state = state;
      await d.save(b);
    }).catch(() => {}),

    clicked: (chat) => serial(async () => {
      const b = await read();
      if (!b.streaks.some((s) => same(s.chat, chat))) return;
      await d.save({ ...b, streaks: b.streaks.filter((s) => !same(s.chat, chat)) });
    }).catch(() => {}),

    list: () => serial(async () => {
      const t = d.now();
      const b = await read();
      return b.items.filter((x) => x.state !== 'held' && x.at > t - AUTO_LOG_KEEP_MS)
        .map((x) => (x.state === 'going' && x.at < t - GOING_STALE_MS ? { ...x, state: 'unsure' as const } : x)).reverse();
    }).catch(() => []),
  };
}
