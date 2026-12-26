// Acompanhar várias conversas ou qualquer mensagem nova (sessão 1.9): uma observação só da lista inteira, com a comparação de cada conversa feita
// pelo mesmo createWatcher da sessão 1.8. Só lê: nunca clica, rola nem abre. Uma linha só é lida de novo quando a página a mexeu.
import { ErrorCode, WATCH_PORT_PREFIX, chatNameKey, watchListStartParamsSchema } from '@zap/shared';
import type { ListWatchEvent, ProtocolError, WatchBlind, WatchEvent, WatchListStartResult, WatchState } from '@zap/shared';
import { domChatListView, unchainedSleep } from './chatlist';
import { listRowIndex } from './selectors';
import { createWatcher, listRows, observeList, otherFilterOn, readSeenRow } from './watch';
import type { ListLooker, SeenRow, WatchPort, Watcher } from './watch';

/** As linhas da lista agora, por conversa (chatNameKey), e por que a lista pode não estar mostrando as mais novas. */
export interface WholeListView {
  chats: Map<string, SeenRow[]>;
  blind: WatchBlind | null;
}

export interface ListWatcherDeps {
  look(): WholeListView;
  emit(event: WatchEvent): void;
  now(): Date;
  again(ms: number): void;
}

export interface ListWatcherOptions {
  names: readonly string[];
  any: boolean;
  askedAt: number;
  after: ReadonlyMap<string, WatchState>;
}

interface Watched {
  name: string;
  named: boolean;
  watcher: Watcher;
  /** As linhas desta olhada. */
  rows: SeenRow[];
  /** O estado já contado à bridge. */
  sent: string;
  /** Já foi dito que pode haver duas com esse nome. */
  doubted: boolean;
}

/** A observação da lista (puro). Uma não nomeada em grupo ou silenciada no WhatsApp é acompanhada em silêncio, para valer se deixar de ser. */
export function createListWatcher(d: ListWatcherDeps, o: ListWatcherOptions): Pick<Watcher, 'check'> {
  const watched = new Map<string, Watched>();
  let starting = true;
  let shown: WatchBlind | null | undefined;
  let changes: ListWatchEvent['changes'] = [];

  function add(key: string, name: string, named: boolean): Watched {
    const w: Watched = { name, named, rows: [], sent: '', doubted: false, watcher: undefined! };
    w.watcher = createWatcher({
      look: () => ({ rows: w.rows, blind: null }),
      emit: (event) => {
        if (event.kind === 'view' || event.kind === 'list') return;
        if (silent(w)) {
          // Num grupo, a linha de uma mensagem recebida diz quem mandou. Sem isso, com a contagem subindo, pode ser uma pessoa com o nome do grupo.
          const [row] = w.rows;
          if (event.kind !== 'message' || w.doubted || w.rows.length !== 1 || row!.kind !== 'received' || out(row!)) return;
          w.doubted = true;
          return void changes.push({ chat: w.name, event: { kind: 'ambiguous' } });
        }
        changes.push({ chat: w.name, event: event.kind === 'end' ? { kind: 'ambiguous' } : event });
      },
      now: d.now, again: d.again,
    }, { askedAt: o.askedAt, after: o.after.get(key), starting, oldUnread: named });
    watched.set(key, w);
    return w;
  }
  /**
   * Fora do "qualquer mensagem": um grupo (a linha mostra, ou já mostrou, quem mandou) ou uma silenciada no WhatsApp. Com duas de mesmo nome, só
   * se as duas ficam de fora: senão um grupo com o nome de uma pessoa a esconderia sem ninguém saber.
   */
  const out = (r: SeenRow): boolean => r.item.muted === true || r.item.sender !== undefined;
  const silent = (w: Watched): boolean => !w.named && (w.rows.length > 1 ? w.rows.every(out) : w.watcher.state()?.group === true || w.rows.some(out));

  for (const name of o.names) add(chatNameKey(name), name, true);

  return {
    check() {
      const { chats, blind } = d.look();
      changes = [];
      const states: ListWatchEvent['states'] = [];
      if (o.any) {
        for (const [key, rows] of chats) if (!watched.has(key)) add(key, rows[0]!.item.name.slice(0, 200), false);
      }
      for (const [key, w] of watched) {
        w.rows = chats.get(key) ?? [];
        // Uma nomeada também é olhada sem linha: a primeira olhada vale como o começo dela.
        if (w.rows.length === 0 && !w.named) continue;
        // Uma que acabou (homônima) não conta mais nada; as outras seguem.
        w.watcher.check();
        const state = w.watcher.state();
        // O das que ficam de fora vai também, marcado (não tem texto): a próxima espera sabe que é um grupo, e de onde partir se deixar de ser silenciada.
        if (state === null) continue;
        const key2 = JSON.stringify(state);
        if (key2 !== w.sent) {
          w.sent = key2;
          states.push({ chat: w.name, state, ...(silent(w) ? { out: true as const } : {}) });
        }
      }
      starting = false;
      if (changes.length > 0 || states.length > 0 || blind !== shown) {
        shown = blind;
        d.emit({ kind: 'list', changes, states, blind });
      }
      return true;
    },
  };
}

// A página de verdade ------------------------------------------------------------------------

/** As linhas lidas, guardadas por elemento: o WhatsApp reaproveita os elementos, então vale até a página mexer nele. */
export type RowCache = Map<Element, SeenRow | null>;

export function lookAtList(doc: Document, cache: RowCache): WholeListView {
  const els = listRows(doc);
  const chats = new Map<string, SeenRow[]>();
  const kept: [Element, SeenRow | null][] = [];
  for (const el of els) {
    const known = cache.get(el);
    const row = known === undefined ? readSeenRow(el) : known;
    kept.push([el, row]);
    if (row === null) continue;
    const key = chatNameKey(row.item.name);
    const same = chats.get(key);
    if (same) same.push(row);
    else chats.set(key, [row]);
  }
  cache.clear();
  for (const [el, row] of kept) cache.set(el, row);
  const blind: WatchBlind | null = doc.visibilityState === 'hidden' ? 'hidden'
    : els.length === 0 ? 'search'
    : otherFilterOn(doc) ? 'filtered'
    : !els.some((el) => listRowIndex(el) === 0) ? 'scrolled'
    : null;
  return { chats, blind };
}

/** Esquece as linhas em que a página mexeu. */
export function forgetChanged(cache: RowCache, records: readonly MutationRecord[]): void {
  for (const r of records) {
    for (let n: Node | null = r.target; n !== null; n = n.parentNode) if (cache.delete(n as Element)) break;
  }
}

/** Começa a observar a lista e responde logo; o resto é como no answerWatchStart. O nome de uma conversa nunca vai para a mensagem de erro. */
export function answerWatchListStart(
  doc: Document, rawParams: unknown, connect: (name: string) => WatchPort, now: () => Date = () => new Date(), sleep: (ms: number) => Promise<void> = unchainedSleep,
): WatchListStartResult | { ok: false; error: ProtocolError } {
  const parsed = watchListStartParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return { ok: false, error: { code: ErrorCode.BAD_REQUEST, message: 'Parâmetros inválidos para watch_list_start.' } };
  const { id, names, any, askedAt, after } = parsed.data;
  if (domChatListView(doc) === null) return { ok: false, error: { code: ErrorCode.CHAT_LIST_NOT_FOUND, message: 'A lista de conversas não está na página.' } };
  const cache: RowCache = new Map();
  const { chats } = lookAtList(doc, cache);
  const rowsOf = (name: string): number => chats.get(chatNameKey(name))?.length ?? 0;
  const twin = names.findIndex((name) => rowsOf(name) > 1);
  if (twin >= 0) {
    return { ok: false, error: { code: ErrorCode.CHAT_AMBIGUOUS, message: 'Há mais de uma conversa com o ' + (twin + 1) + 'º nome de chats: não dá para saber qual delas mandou.' } };
  }
  observeList(doc, connect(WATCH_PORT_PREFIX + id), sleep, (emit, again): ListLooker => {
    const watcher = createListWatcher({ look: () => lookAtList(doc, cache), emit, now, again }, { names, any, askedAt, after: new Map(after.map((a) => [chatNameKey(a.chat), a.state])) });
    return {
      check: watcher.check,
      changed(records) {
        if (records === null) cache.clear();
        else forgetChanged(cache, records);
      },
    };
  });
  return { watching: true, missing: names.flatMap((name, i) => (rowsOf(name) === 0 ? [i] : [])) };
}
