// Esperar a resposta de alguém (sessão 1.8): observa a linha de uma conversa na lista e conta o que mudou. Só lê: nunca clica, rola, abre,
// digita nem pega a trava da aba. A conversa pode sair das linhas montadas e voltar: vale o último estado visto dela.
// O que conta como mensagem nova está em judge(): na dúvida entre uma mensagem e outra mudança da linha, decide a contagem de não lidas ou a
// hora, que numa mensagem que acabou de chegar é a de agora.
import { ErrorCode, WATCH_PORT_PREFIX, sameChatName, watchStartParamsSchema } from '@zap/shared';
import type { ChatListItem, ProtocolError, WaitedMessage, WatchBlind, WatchEvent, WatchStartResult, WatchState } from '@zap/shared';
import { cleanText, domChatListView, readChatRow, showsReaction, unchainedSleep } from './chatlist';
import {
  ALL_FILTER_LABELS, CHAT_FILTER_SELECTORS, CHAT_LIST_SELECTORS, NOT_A_MESSAGE_PREVIEW_RE, UNREAD_FILTER_LABELS, listRowIndex, plainText, queryAllFirst, queryFirst,
} from './selectors';

/** O que a linha da conversa mostra agora. */
export interface SeenRow {
  /** other: um rascunho na caixa, uma reação, "digitando" ou uma apagada, que não dizem qual é a última mensagem. */
  kind: 'received' | 'mine' | 'other';
  item: ChatListItem;
}

/** O que a página mostra agora: as linhas com o nome da conversa e, sem nenhuma, por que ela pode não estar à vista. */
export interface WatchView {
  rows: SeenRow[];
  blind: WatchBlind | null;
}

/** Resumo do texto (cyrb53): só para saber se mudou; não dá para voltar ao texto. */
export function textKey(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function stateOf(row: SeenRow): WatchState {
  const { item } = row;
  return {
    count: item.unread ?? 0,
    time: item.time.slice(0, 40),
    key: textKey([item.preview, item.sender ?? '', item.media ? 'm' : ''].join('\u{0}')),
    mine: row.kind === 'mine',
    group: item.sender !== undefined,
  };
}

const waited = (item: ChatListItem): WaitedMessage => ({
  time: item.time.slice(0, 40), preview: item.preview, ...(item.sender === undefined ? {} : { sender: item.sender.slice(0, 200) }), ...(item.media ? { media: true as const } : {}),
});

/** Minutos do dia de uma hora como a lista a mostra ("10:42", "10:42 PM"); null para "ontem", um dia da semana ou uma data. */
export function clockMinutes(label: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?:\s*([ap])\.?\s?m\.?)?$/i.exec(label.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const half = m[3]?.toLowerCase();
  return (half === undefined ? h : (h % 12) + (half === 'p' ? 12 : 0)) * 60 + Number(m[2]);
}

const DAY = 24 * 60;
/** Há quantos minutos é essa hora, pela hora de agora (um minuto à frente, por diferença de relógio, é agora); null sem hora. */
export function minutesAgo(label: string, now: Date): number | null {
  const at = clockMinutes(label);
  if (at === null) return null;
  const ago = (now.getHours() * 60 + now.getMinutes() - at + DAY) % DAY;
  return ago === DAY - 1 ? 0 : ago;
}

/** proven: a contagem de não lidas subiu, então não há dúvida. */
export type Verdict = { kind: 'message'; count: number; proven: boolean; /** Sessão 1.9: podem ser mais; não se sabe quantas das não lidas são novas. */ atLeast?: true } | { kind: 'changed' } | { kind: 'mine' } | { kind: 'none' };

/** A hora da linha andou (1), é a mesma (0) ou voltou (-1); passar da meia-noite é andar. Sem hora (ontem, um dia), voltou. */
function moved(from: string, to: string): 1 | 0 | -1 {
  const at = clockMinutes(to);
  if (at === null) return -1;
  const before = clockMinutes(from);
  if (before === at) return 0;
  return before === null || at > before || before - at > DAY / 2 ? 1 : -1;
}

/**
 * A linha passou de prev para row: chegou mensagem? Com a contagem subindo, sim, tantas quantas ela subiu. Sem isso (a conversa está aberta em foco,
 * ou o usuário leu e veio outra), só se a última mensagem é outra e a hora andou, ou é a de agora: editar, apagar ou redesenhar deixam uma hora antiga
 * ou que volta. Uma reação, um rascunho, a bolinha de não lida e a mensagem do próprio usuário nunca contam.
 */
export function judge(prev: WatchState, row: SeenRow, now: Date): Verdict {
  const cur = stateOf(row);
  if (cur.count > prev.count) return { kind: 'message', count: cur.count - prev.count, proven: true };
  if (row.kind === 'other') return { kind: 'none' };
  const same = cur.key === prev.key && cur.time === prev.time;
  if (row.kind === 'mine') return same && prev.mine ? { kind: 'none' } : { kind: 'mine' };
  if (same && !prev.mine) return { kind: 'none' };
  // Num grupo, uma linha sem quem mandou é um aviso do sistema (alguém entrou, mudou o nome).
  if (prev.group && !cur.group) return { kind: 'none' };
  const step = moved(prev.time, cur.time);
  // A mesma contagem de não lidas, e a hora não andou: é a mesma mensagem, com outro texto.
  if (cur.count > 0 && cur.count === prev.count && step !== 1) return cur.key === prev.key ? { kind: 'none' } : { kind: 'changed' };
  if (step === 1 || (step === 0 && minutesAgo(cur.time, now)! <= 1)) return { kind: 'message', count: Math.max(1, cur.count), proven: false };
  return { kind: 'none' };
}

/** A primeira vez que a linha aparece sem estado anterior: a última mensagem é de askedAt em diante (ou, no começo, ainda não foi lida)? */
export function firstSight(row: SeenRow, askedAt: number, now: Date, starting: boolean): Verdict {
  const count = row.item.unread ?? 0;
  if (starting && count > 0) return { kind: 'message', count, proven: true };
  if (row.kind !== 'received') return { kind: 'none' };
  const ago = minutesAgo(row.item.time, now);
  const since = Math.floor(now.getTime() / 60_000) - Math.floor(askedAt / 60_000);
  // Depois da meia-noite, a lista troca a hora de uma de antes por "ontem": sem lida e com o pedido feito ontem, conta.
  const lateYesterday = count > 0 && /^(?:ontem|yesterday)$/i.test(row.item.time.trim()) && new Date(askedAt).toDateString() !== now.toDateString();
  if (!lateYesterday && (ago === null || ago > Math.max(0, since))) return { kind: 'none' };
  return { kind: 'message', count: Math.max(1, starting ? count : Math.min(count, 1)), proven: count > 0, ...(!starting && count > 1 ? { atLeast: true as const } : {}) };
}

/** Sem a contagem para provar, a linha tem que continuar igual por este tempo: a mensagem que o usuário acabou de mandar pode aparecer antes do tique dela. */
export const WATCH_SETTLE_MS = 1_500;

export interface WatcherDeps {
  look(): WatchView;
  emit(event: WatchEvent): void;
  now(): Date;
  /** Pede outra olhada daqui a ms. */
  again(ms: number): void;
}

export interface Watcher {
  /** Olha a lista e conta o que mudou. false: a observação acabou. */
  check(): boolean;
  /** O último estado contado (o de uma dúvida ainda não entra). */
  state(): WatchState | null;
}

export interface WatcherOptions {
  askedAt: number;
  after?: WatchState | undefined;
  /** Sessão 1.9: false para uma conversa que só apareceu na lista depois do começo. */
  starting?: boolean;
  /** Sessão 1.9: false para as não nomeadas: as não lidas de antes do pedido não são mensagem nova. */
  oldUnread?: boolean;
}

/** A observação de uma conversa (puro: a página, o relógio e a saída vêm de fora). */
export function createWatcher(d: WatcherDeps, o: WatcherOptions): Watcher {
  let base: WatchState | null = o.after ?? null;
  let starting = o.starting ?? true;
  /** A linha ainda não foi vista: o que ela mostrar é comparado com o estado do aviso anterior. */
  let unsighted = true;
  let seen = false;
  let shown = '';
  let doubt: { state: WatchState; message: WaitedMessage; count: number; at: number; already: boolean } | null = null;
  let twinsSince: number | null = null;
  let ended = false;

  const send = (count: number, state: WatchState, message: WaitedMessage | undefined, already: boolean, atLeast = false): void =>
    d.emit({ kind: 'message', count, ...(atLeast ? { atLeast: true as const } : {}), ...(message === undefined ? {} : { message }), ...(already ? { already: true as const } : {}), state });

  /** O estado da linha como base da próxima comparação. Um grupo continua grupo quando a linha não diz quem mandou (uma mensagem do usuário). */
  const next = (cur: WatchState): WatchState => ({ ...cur, group: cur.group || base?.group === true });

  function take(row: SeenRow, now: Date): void {
    const cur = stateOf(row);
    const first = base === null;
    let verdict = first ? firstSight(row, o.askedAt, now, starting && o.oldUnread !== false) : judge(base!, row, now);
    // Desde o aviso anterior, a mesma contagem com outro texto é mais o usuário (ou o agente) que leu e veio outra do que uma edição.
    if (unsighted && verdict.kind === 'changed') verdict = { kind: 'message', count: row.item.unread ?? 1, proven: true };
    unsighted = false;
    const proven = verdict.kind === 'message' && verdict.proven;
    let already = starting && first;
    if (doubt !== null) {
      const held = doubt;
      const same = cur.key === held.state.key && cur.time === held.state.time;
      if (!proven && (row.kind === 'other' || (same && row.kind === 'received'))) {
        const left = held.at + WATCH_SETTLE_MS - now.getTime();
        if (left > 0) return d.again(left);
        doubt = null;
        base = next(held.state);
        return send(held.count, base, held.message, held.already);
      }
      doubt = null;
      if (same) already = held.already;
      else if (verdict.kind !== 'none') {
        // Já veio outra: a que esperava valeu.
        base = next({ ...held.state, count: proven ? (base?.count ?? 0) + 1 : held.state.count });
        send(held.count, base, held.message, held.already);
        return take(row, now);
      }
    }
    if (verdict.kind === 'message') {
      const message = row.kind === 'received' ? waited(row.item) : undefined;
      if (!proven && message !== undefined) {
        doubt = { state: cur, message, count: verdict.count, at: now.getTime(), already };
        return d.again(WATCH_SETTLE_MS);
      }
      // Um rascunho ou uma reação na linha não dizem qual é a última mensagem: só a contagem anda.
      base = row.kind === 'other' && base !== null ? { ...base, count: cur.count, time: cur.time } : next(cur);
      return send(verdict.count, base, message, already, verdict.atLeast);
    }
    if (row.kind === 'other') {
      base = base === null ? { ...cur, key: '' } : { ...base, count: cur.count };
      return;
    }
    base = next(cur);
    if (verdict.kind === 'changed') d.emit({ kind: 'changed', message: waited(row.item), state: base });
    else if (verdict.kind === 'mine') d.emit({ kind: 'mine', state: base });
  }

  return {
    state: () => base,
    check() {
      if (ended) return false;
      const now = d.now();
      const { rows, blind } = d.look();
      if (rows.length > 1) {
        // Homônimas: não dá para saber de quem é a mensagem. Só se continuar assim (ao redesenhar, a linha pode aparecer duas vezes).
        twinsSince ??= now.getTime();
        if (now.getTime() - twinsSince < WATCH_SETTLE_MS) {
          d.again(WATCH_SETTLE_MS);
          return true;
        }
        ended = true;
        d.emit({ kind: 'end', reason: 'ambiguous' });
        return false;
      }
      twinsSince = null;
      const [row] = rows;
      if (row) {
        seen = true;
        take(row, now);
      }
      starting = false;
      const view = JSON.stringify([seen, blind]);
      if (view !== shown) {
        shown = view;
        d.emit({ kind: 'view', seen, blind });
      }
      return true;
    },
  };
}

// A página de verdade ------------------------------------------------------------------------

/** A linha da conversa, lida do DOM; null se ela não tem nome. */
export function readSeenRow(el: Element): SeenRow | null {
  const read = readChatRow(el);
  if (read === null) return null;
  const preview = queryFirst(el, CHAT_LIST_SELECTORS.preview);
  const kind = preview === null || read.item.preview === '' || showsReaction(preview) || NOT_A_MESSAGE_PREVIEW_RE.test(read.item.preview) ? 'other' : read.item.fromMe ? 'mine' : 'received';
  return { kind, item: read.item };
}

const rowName = (el: Element): string => {
  const title = queryFirst(el, CHAT_LIST_SELECTORS.title);
  return title ? cleanText(title.getAttribute('title') || plainText(title)) : '';
};

/** Um filtro da lista que não é o "Tudo" nem o "Não lidas" (uma mensagem nova aparece neste) está ligado. */
export function otherFilterOn(doc: Document): boolean {
  const row = queryFirst(doc, CHAT_FILTER_SELECTORS.row);
  if (!row) return false;
  const on = queryAllFirst(row, CHAT_FILTER_SELECTORS.button).find((b) => b.getAttribute('aria-pressed') === 'true' && b.closest(CHAT_FILTER_SELECTORS.hiddenCopy) === null);
  const label = on ? queryFirst(on, CHAT_FILTER_SELECTORS.label)?.getAttribute('title') ?? '' : null;
  return label !== null && !ALL_FILTER_LABELS.has(label) && !UNREAD_FILTER_LABELS.has(label);
}

/** As linhas da LISTA: os resultados da pesquisa não têm posição. */
export const listRows = (doc: Document): Element[] => queryAllFirst(doc, CHAT_LIST_SELECTORS.row).filter((el) => listRowIndex(el) !== null);

/** As linhas da lista com esse nome (igual: quem só se parece é outra conversa) e, sem nenhuma, por que ela pode não estar à vista. */
export function lookForChat(doc: Document, name: string): WatchView {
  const rows = listRows(doc);
  const seen = rows.filter((el) => sameChatName(rowName(el), name)).map(readSeenRow).filter((r): r is SeenRow => r !== null);
  const blind: WatchBlind | null = doc.visibilityState === 'hidden' ? 'hidden'
    : seen.length > 0 ? null
    : rows.length === 0 ? 'search'
    : otherFilterOn(doc) ? 'filtered'
    : !rows.some((el) => listRowIndex(el) === 0) ? 'scrolled'
    : null;
  return { rows: seen, blind };
}

/** O que a observação usa de uma porta do Chrome. */
export interface WatchPort {
  postMessage(message: unknown): void;
  disconnect(): void;
  onDisconnect: { addListener(fn: () => void): void };
}

/** Várias mudanças seguidas da página viram uma olhada só. */
export const WATCH_COALESCE_MS = 250;
/** De tempo em tempo olha mesmo sem mudança, e se liga de novo se o WhatsApp trocou o elemento da lista. */
export const WATCH_PULSE_MS = 5_000;

type Failure = { ok: false; error: ProtocolError };

/**
 * Começa a observar e responde logo. A porta liga a observação ao service worker: cai quando a página fecha ou recarrega, quando a extensão se
 * recarrega, quando o worker morre e quando ele a fecha (a espera acabou), e aí nada fica para trás na página.
 */
export function answerWatchStart(
  doc: Document, rawParams: unknown, connect: (name: string) => WatchPort, now: () => Date = () => new Date(), sleep: (ms: number) => Promise<void> = unchainedSleep,
): WatchStartResult | Failure {
  const parsed = watchStartParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return { ok: false, error: { code: ErrorCode.BAD_REQUEST, message: 'Parâmetros inválidos para watch_start.' } };
  const { id, name, askedAt, after } = parsed.data;
  if (domChatListView(doc) === null) return { ok: false, error: { code: ErrorCode.CHAT_LIST_NOT_FOUND, message: 'A lista de conversas não está na página.' } };
  const start = lookForChat(doc, name);
  if (start.rows.length > 1) {
    return { ok: false, error: { code: ErrorCode.CHAT_AMBIGUOUS, message: 'Há mais de uma conversa com esse nome na lista: não dá para saber qual delas respondeu.' } };
  }
  observeList(doc, connect(WATCH_PORT_PREFIX + id), sleep, (emit, again) => createWatcher({ look: () => lookForChat(doc, name), emit, now, again }, { askedAt, after }));
  return { watching: true, mounted: start.rows.length > 0 };
}

/** Quem olha a lista a cada mudança dela. */
export interface ListLooker {
  /** false: a observação acabou. */
  check(): boolean;
  /** O que mudou na página desde a última olhada; null: pode ter mudado tudo. */
  changed?(records: readonly MutationRecord[] | null): void;
}

/**
 * Liga quem olha (build) às mudanças da lista e à porta, e olha uma vez já. Nada fica para trás: a porta que cai desliga o observador e as pausas.
 */
export function observeList(
  doc: Document, port: WatchPort, sleep: (ms: number) => Promise<void>, build: (emit: (event: WatchEvent) => void, again: (ms: number) => void) => ListLooker,
): void {
  let on = true;
  let pending = false;
  let target: Element | null = null;
  const observer = new MutationObserver((records) => {
    looker.changed?.(records);
    kick(WATCH_COALESCE_MS);
  });
  const stop = (): void => {
    on = false;
    observer.disconnect();
  };
  port.onDisconnect.addListener(stop);
  const looker = build((event) => {
    try {
      port.postMessage(event);
    } catch {
      stop();
    }
  }, (ms) => void sleep(ms).then(look));
  function look(): void {
    if (!on) return;
    const scroller = queryFirst(doc, CHAT_LIST_SELECTORS.scroller);
    if (scroller !== target) {
      observer.disconnect();
      target = scroller;
      looker.changed?.(null);
      if (scroller) observer.observe(scroller, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['title', 'aria-label', 'data-chatlist-index'] });
    }
    if (!looker.check()) {
      stop();
      port.disconnect();
    }
  }
  function kick(ms: number): void {
    if (pending || !on) return;
    pending = true;
    void sleep(ms).then(() => {
      pending = false;
      look();
    });
  }
  async function pulse(): Promise<void> {
    while (on) {
      await sleep(WATCH_PULSE_MS);
      looker.changed?.(null);
      look();
    }
  }
  look();
  void pulse();
}
