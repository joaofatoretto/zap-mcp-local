// @vitest-environment jsdom
import { LIST_CHATS_FILTERED_BUDGET_MS, LIST_FILTER_WAIT_MS } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { FILTERED_CALL_DEADLINE_MS, answerListChatsWithFilter, collectWithUnreadFilter, domFilterPage, readFilterState } from '../src/chatfilter';
import type { FilterChip, FilterPage } from '../src/chatfilter';
import type { ChatListView, ChatRow, Pace } from '../src/chatlist';
import { CHAT_FILTER_SELECTORS, UNREAD_FILTER_LABELS, queryFirst } from '../src/selectors';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

const ROW = 72;
const HEIGHT = 500;

/** Relógio falso: sleep só avança o tempo; random determinístico. */
function fakePace(seed = 5) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return { pace, elapsed: () => now };
}

type Mode = 'ok' | 'dead' | 'stuck';
interface FakeOpts {
  n?: number;
  unread?: (i: number) => boolean;
  labels?: string[];
  active?: string;
  /** ok: o clique liga o filtro e a lista muda; dead: o clique não faz nada; stuck: o filtro aparece ligado, mas a lista não muda. */
  mode?: Mode;
  /** O clique no "Não lidas" só pega depois de tantos sleeps (aba em segundo plano atrasando). */
  lateSleeps?: number;
  /** Quantas conferências o WhatsApp leva para redesenhar. */
  delaySleeps?: number;
  /** A volta ao filtro de antes não pega (o clique em outro filtro que não o "Não lidas" não faz nada). */
  restoreDead?: boolean;
  /** Só os primeiros tantos cliques de volta não pegam. */
  restoreDeadClicks?: number;
  hidden?: boolean;
  top?: number;
  /** Faz a leitura da lista falhar depois de tantas leituras com o filtro ligado. */
  throwAfterReads?: number;
}

/** WhatsApp falso: filtros (rótulo + ligado) e uma lista virtualizada que mostra todas as conversas ou só as não lidas. */
function fakeWhatsApp(o: FakeOpts = {}) {
  const n = o.n ?? 300;
  const unreadAt = o.unread ?? ((i: number) => i % 50 === 7);
  const labels = o.labels ?? ['Tudo', 'Não lidas', 'Lista Inventada'];
  let pressed = o.active ?? 'Tudo';
  let rendered = pressed; // o filtro que a lista mostra
  let pending: { label: string; at: number } | null = null;
  let late: number | null = null;
  let sleeps = 0;
  let top = o.top ?? 0;
  let filteredReads = 0;
  let restoreClicks = 0;
  const clicks: string[] = [];
  const base = fakePace();
  const pace: Pace = {
    ...base.pace,
    sleep: async (ms) => {
      await base.pace.sleep(ms);
      sleeps++;
      if (late !== null && sleeps >= late) {
        // O clique atrasado pega agora: o filtro liga e a lista muda logo depois.
        late = null;
        pressed = 'Não lidas';
        pending = { label: 'Não lidas', at: sleeps + 1 };
      }
      if (pending && sleeps >= pending.at) {
        rendered = pending.label;
        pending = null;
      }
    },
  };
  const all = Array.from({ length: n }, (_, i) => i);
  const visibleIds = (): number[] => (rendered === 'Não lidas' ? all.filter(unreadAt) : all);
  const row = (pos: number, id: number): ChatRow => ({
    index: pos,
    item: { name: 'Conversa ' + id, index: pos, time: 'ontem', preview: 'prévia ' + id, ...(unreadAt(id) ? { unread: 1 } : {}) },
  });
  const mounted = (): ChatRow[] => {
    if (o.throwAfterReads !== undefined && rendered === 'Não lidas' && ++filteredReads > o.throwAfterReads) throw new Error('falha inventada');
    const ids = visibleIds();
    const from = o.hidden ? 0 : Math.max(0, Math.floor(top / ROW) - 3);
    const to = Math.min(ids.length - 1, Math.ceil(((o.hidden ? 0 : top) + 2 * HEIGHT) / ROW));
    const rows: ChatRow[] = [];
    for (let p = from; p <= to; p++) rows.push(row(p, ids[p]!));
    return rows;
  };
  const view: ChatListView = {
    read: mounted,
    total: () => visibleIds().length,
    getTop: () => top,
    setTop: (t) => { top = Math.max(0, Math.min(t, Math.max(0, visibleIds().length * ROW - HEIGHT))); },
    clientHeight: () => HEIGHT,
    scrollHeight: () => Math.max(HEIGHT, visibleIds().length * ROW),
  };
  const page: FilterPage<string> = {
    chips: (): FilterChip<string>[] => labels.map((label) => ({ el: label, label, pressed: label === pressed })),
    total: () => visibleIds().length,
    click: async (label) => {
      clicks.push(label);
      if (label !== 'Não lidas') restoreClicks++;
      const dead = o.mode === 'dead' || (o.restoreDead === true && label !== 'Não lidas') ||
        (label !== 'Não lidas' && restoreClicks <= (o.restoreDeadClicks ?? 0));
      if (dead) return;
      if (o.lateSleeps !== undefined && label === 'Não lidas') {
        late = sleeps + o.lateSleeps;
        return;
      }
      pressed = label;
      if (o.mode === 'stuck' && label === 'Não lidas') return;
      // O WhatsApp troca a lista e volta a rolagem para o topo.
      pending = { label, at: sleeps + (o.delaySleeps ?? 2) };
      top = 0;
    },
    rows: () => mounted(),
  };
  return {
    view, page, pace, clicks, elapsed: base.elapsed,
    pressed: () => pressed, rendered: () => rendered, getTop: () => top,
    unreadNames: all.filter(unreadAt).map((i) => 'Conversa ' + i),
  };
}

const run = (w: ReturnType<typeof fakeWhatsApp>, extra: { hidden?: boolean } = {}) =>
  collectWithUnreadFilter(w.view, w.page, w.pace, { limit: 200, isHidden: () => extra.hidden ?? false });

describe('collectWithUnreadFilter', () => {
  it('liga o "Não lidas", acha as não lidas do fundo da lista, sem index, e volta para "Tudo" e para a rolagem de antes', async () => {
    const w = fakeWhatsApp({ top: 720 });
    const r = await run(w);
    expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
    expect(w.unreadNames).toContain('Conversa 257'); // bem além das ~130 primeiras conversas
    expect(r.chats.every((c) => !('index' in c))).toBe(true);
    expect(r).toMatchObject({ filtered: true, stop: 'end', total: 6, scanned: 6 });
    expect(r).not.toHaveProperty('filterFallback');
    expect(r).not.toHaveProperty('filterRestoreFailed');
    expect(w.clicks).toEqual(['Não lidas', 'Tudo']);
    expect(w.pressed()).toBe('Tudo');
    expect(w.getTop()).toBe(720);
  });

  it('muitas não lidas: rola a lista filtrada no orçamento menor e tudo (com as voltas) cabe nos 30 s da bridge', async () => {
    const w = fakeWhatsApp({ n: 600, unread: (i) => i % 4 !== 0 });
    const r = await run(w);
    expect(r.filtered).toBe(true);
    expect(['time', 'limit']).toContain(r.stop);
    expect(new Set(r.chats.map((c) => c.name)).size).toBe(r.chats.length);
    expect(w.pressed()).toBe('Tudo');
    expect(w.elapsed()).toBeLessThan(LIST_CHATS_FILTERED_BUDGET_MS + 2 * LIST_FILTER_WAIT_MS + 8_000);
    expect(w.elapsed()).toBeLessThan(28_000);
  });

  it('lista filtrada maior que uma leitura: nextIndex; a continuação (startIndex) rola depressa até lá e junta o resto, sem repetir', async () => {
    const w = fakeWhatsApp({ n: 400, unread: (i) => i % 2 === 0 });
    const first = await run(w);
    expect(first.stop).toBe('time');
    expect(first.nextIndex).toBeGreaterThan(50);
    const got = new Set(first.chats.map((c) => c.name));
    let next = first;
    const steps: (number | undefined)[] = [first.nextIndex];
    for (let i = 0; i < 6 && next.stop !== 'end'; i++) {
      next = await collectWithUnreadFilter(w.view, w.page, w.pace, { limit: 200, isHidden: () => false, startIndex: Math.max(0, next.nextIndex! - 5) });
      expect(w.pressed()).toBe('Tudo');
      for (const c of next.chats) got.add(c.name);
      steps.push(next.nextIndex);
    }
    expect(next.stop, JSON.stringify(steps) + ' clicks ' + JSON.stringify(w.clicks.slice(0, 12))).toBe('end');
    expect(next).not.toHaveProperty('nextIndex');
    expect(got.size).toBe(200);
  });

  it('continuação que não alcança o startIndex no tempo: segue lendo no passo de sempre, sem parar como lista parada, e devolve nextIndex = startIndex', async () => {
    const w = fakeWhatsApp({ n: 3000, unread: (i) => i % 2 === 0 });
    const r = await collectWithUnreadFilter(w.view, w.page, w.pace, { limit: 200, isHidden: () => false, startIndex: 150, budgetMs: 2_000 });
    expect(r).toMatchObject({ filtered: true, stop: 'time', nextIndex: 150 });
    expect(r.chats).toEqual([]);
    expect(w.pressed()).toBe('Tudo');
    // A passagem seguinte, de onde a anterior disse, continua de lá (nada pulado).
    const again = await collectWithUnreadFilter(w.view, w.page, w.pace, { limit: 200, isHidden: () => false, startIndex: r.nextIndex! });
    expect(again.chats[0]?.name).toBe('Conversa 300');
  });

  it('o WhatsApp demora a trocar as linhas e o topo da lista inteira é todo não lido: espera o total mudar antes de ler', async () => {
    const w = fakeWhatsApp({ unread: (i) => i < 16 || i % 9 === 4, delaySleeps: 19 });
    const r = await run(w);
    expect(r).toMatchObject({ filtered: true, stop: 'end', total: w.unreadNames.length });
    expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
    expect(w.pressed()).toBe('Tudo');
  });

  it('todas as conversas não lidas (o total não muda com o filtro): recua para a lista inteira, que é a mesma (not_applied)', async () => {
    const w = fakeWhatsApp({ n: 40, unread: () => true });
    const r = await run(w);
    expect(r).toMatchObject({ filterFallback: 'not_applied', stop: 'end' });
    expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
    expect(w.pressed()).toBe('Tudo');
  });

  it('no fim, espera a lista de antes ser desenhada de novo (a próxima operação não lê a lista filtrada como a inteira)', async () => {
    const w = fakeWhatsApp({ delaySleeps: 5 });
    await run(w);
    expect(w.pressed()).toBe('Tudo');
    expect(w.rendered()).toBe('Tudo');
  });

  it('pior caso da volta: a primeira não pega, a segunda pega e a lista de antes demora a ser desenhada: ainda cabe no prazo', async () => {
    for (const seed of [1, 2, 3, 4]) {
      const w = fakeWhatsApp({ n: 900, unread: (i) => i % 3 !== 0, delaySleeps: 14 + seed, restoreDeadClicks: 1 });
      const r = await run(w);
      expect(r).toMatchObject({ filtered: true });
      expect(r).not.toHaveProperty('filterRestoreFailed');
      expect(w.pressed()).toBe('Tudo');
      expect(w.elapsed()).toBeLessThanOrEqual(FILTERED_CALL_DEADLINE_MS);
    }
  });

  it('recuo com outro filtro ligado antes (não o "Tudo"): a leitura é a desse filtro, marcada otherFilter', async () => {
    const w = fakeWhatsApp({ mode: 'dead', n: 60, active: 'Lista Inventada' });
    const r = await run(w);
    expect(r).toMatchObject({ filterFallback: 'not_applied', otherFilter: true });
    const none = fakeWhatsApp({ n: 60, labels: ['Tudo', 'Não lidas'], active: 'nenhum' });
    expect(await run(none)).toMatchObject({ filterFallback: 'missing', otherFilter: true });
    const tudo = fakeWhatsApp({ mode: 'dead', n: 60 });
    expect(await run(tudo)).not.toHaveProperty('otherFilter');
  });

  it('com limit: scanned e nextIndex param na última linha juntada, sem passar por cima das seguintes', async () => {
    const w = fakeWhatsApp({ n: 300, unread: () => true });
    const r = await collectWithUnreadFilter(w.view, w.page, w.pace, { limit: 5, isHidden: () => false });
    expect(r).toMatchObject({ stop: 'limit', scanned: 5, nextIndex: 5 });
    expect(r.chats.map((c) => c.name)).toEqual(['Conversa 0', 'Conversa 1', 'Conversa 2', 'Conversa 3', 'Conversa 4']);
  });

  it('pior caso de tempo (filtro lento, lista grande, a volta não pega): cabe no prazo da chamada, abaixo dos 30 s da bridge', async () => {
    for (const seed of [1, 2, 3]) {
      const w = fakeWhatsApp({ n: 900, unread: () => true, delaySleeps: 18, restoreDead: seed === 1 });
      const n = w.unreadNames.length;
      expect(n).toBe(900);
      const r = await run(w);
      expect(['time', 'limit']).toContain(r.stop);
      expect(w.elapsed()).toBeLessThanOrEqual(FILTERED_CALL_DEADLINE_MS);
    }
  });

  it('já estava no "Não lidas": não clica nada e não desfaz nada', async () => {
    const w = fakeWhatsApp({ active: 'Não lidas' });
    const r = await run(w);
    expect(w.clicks).toEqual([]);
    expect(r).toMatchObject({ filtered: true, stop: 'end' });
    expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
    expect(w.pressed()).toBe('Não lidas');
  });

  it('antes estava numa lista do usuário: volta para ela', async () => {
    const w = fakeWhatsApp({ active: 'Lista Inventada' });
    await run(w);
    expect(w.clicks).toEqual(['Não lidas', 'Lista Inventada']);
    expect(w.pressed()).toBe('Lista Inventada');
  });

  it('sem o filtro "Não lidas", ou sem saber qual está ligado: nada é clicado e lê a lista inteira (missing)', async () => {
    for (const opts of [{ labels: ['Tudo', 'Grupos'] }, { labels: ['Tudo', 'Não lidas'], active: 'nenhum' }]) {
      const w = fakeWhatsApp({ ...opts, n: 60 });
      const r = await run(w);
      expect(w.clicks).toEqual([]);
      expect(r).toMatchObject({ filterFallback: 'missing', stop: 'end' });
      expect(r).not.toHaveProperty('filtered');
      expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
      // Na lista inteira o index continua (vale para o open_chat).
      expect(r.chats[0]).toHaveProperty('index');
    }
    expect(readFilterState([{ el: 1, label: 'Tudo', pressed: true }, { el: 2, label: 'Não lidas', pressed: true }])).toBeNull();
  });

  it('o clique não pega (nada mudou): não clica de novo para "voltar" e lê a lista inteira (not_applied)', async () => {
    const w = fakeWhatsApp({ mode: 'dead', n: 60 });
    const r = await run(w);
    expect(w.clicks).toEqual(['Não lidas']);
    expect(r).toMatchObject({ filterFallback: 'not_applied' });
    expect(r).not.toHaveProperty('filterRestoreFailed');
    expect(w.pressed()).toBe('Tudo');
  });

  it('o filtro liga mas a lista não muda (aba em segundo plano?): desliga antes de ler, nada fica pela metade (not_applied)', async () => {
    const w = fakeWhatsApp({ mode: 'stuck', n: 60 });
    const r = await run(w);
    expect(w.clicks).toEqual(['Não lidas', 'Tudo']);
    expect(w.pressed()).toBe('Tudo');
    expect(r).toMatchObject({ filterFallback: 'not_applied', stop: 'end' });
    expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
  });

  it('o topo da lista inteira já é todo não lido e o WhatsApp liga o filtro antes de trocar as linhas: espera a lista mudar', async () => {
    const w = fakeWhatsApp({ unread: (i) => i < 30 || i % 50 === 7, delaySleeps: 6 });
    const r = await run(w);
    expect(r).toMatchObject({ filtered: true, stop: 'end', total: w.unreadNames.length, scanned: w.unreadNames.length });
    expect(r.chats.map((c) => c.name)).toEqual(w.unreadNames);
    expect(w.pressed()).toBe('Tudo');
  });

  it('o clique pega atrasado, depois do tempo de espera: a lista inteira é lida e a conferência final volta para "Tudo"', async () => {
    const w = fakeWhatsApp({ lateSleeps: 40, n: 60 });
    const r = await run(w);
    expect(r).toMatchObject({ filterFallback: 'not_applied' });
    expect(r).not.toHaveProperty('filterRestoreFailed');
    expect(w.clicks[0]).toBe('Não lidas');
    expect(w.clicks.at(-1)).toBe('Tudo');
    expect(w.pressed()).toBe('Tudo');
  });

  it('a volta não pega: tenta duas vezes e avisa (filterRestoreFailed)', async () => {
    const w = fakeWhatsApp({ restoreDead: true });
    const r = await run(w);
    expect(w.clicks).toEqual(['Não lidas', 'Tudo', 'Tudo']);
    expect(r).toMatchObject({ filtered: true, filterRestoreFailed: true });
  });

  it('erro no meio da leitura: volta para "Tudo" mesmo assim e repassa o erro', async () => {
    const w = fakeWhatsApp({ n: 600, unread: () => true, throwAfterReads: 6 });
    await expect(run(w)).rejects.toThrow('falha inventada');
    expect(w.clicks).toEqual(['Não lidas', 'Tudo']);
    expect(w.pressed()).toBe('Tudo');
  });

  it('aba em segundo plano com o filtro pegando: lê só as linhas montadas (todas não lidas), sem rolar, e volta para "Tudo"', async () => {
    const few = fakeWhatsApp({ hidden: true, unread: (i) => i % 50 === 7 });
    const r = await run(few, { hidden: true });
    // 6 não lidas cabem nas linhas montadas: a lista filtrada inteira foi vista.
    expect(r).toMatchObject({ filtered: true, stop: 'end', scanned: 6, total: 6 });
    expect(few.pressed()).toBe('Tudo');
    const many = fakeWhatsApp({ hidden: true, unread: (i) => i % 3 === 0 });
    const r2 = await run(many, { hidden: true });
    expect(r2).toMatchObject({ filtered: true, stop: 'hidden' });
    expect(r2.chats.length).toBeGreaterThan(10);
    expect(r2.chats.every((c) => c.unread === 1)).toBe(true);
    expect(many.pressed()).toBe('Tudo');
  });

  it('aba em segundo plano sem a lista mudar: o mesmo recuo (not_applied), filtro de volta em "Tudo"', async () => {
    const w = fakeWhatsApp({ hidden: true, mode: 'stuck' });
    const r = await run(w, { hidden: true });
    expect(r).toMatchObject({ filterFallback: 'not_applied' });
    expect(w.pressed()).toBe('Tudo');
  });
});

describe('filtros na página (fixture)', () => {
  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
  });

  it('acha a fileira e os filtros visíveis, sem as cópias escondidas nem o "Mais listas"', () => {
    expect(queryFirst(document, CHAT_FILTER_SELECTORS.row)).not.toBeNull();
    const chips = domFilterPage(document, fakePace().pace).chips();
    expect(chips.map((c) => [c.label, c.pressed])).toEqual([['Tudo', true], ['Não lidas', false], ['Lista Inventada', false]]);
    const state = readFilterState(chips);
    expect(state?.active.label).toBe('Tudo');
    expect(state && UNREAD_FILTER_LABELS.has(state.unread.label)).toBe(true);
  });

  it('a alternativa da fileira acha o mesmo elemento sem o data-testid', () => {
    const before = queryFirst(document, CHAT_FILTER_SELECTORS.row);
    before?.removeAttribute('data-testid');
    expect(queryFirst(document, CHAT_FILTER_SELECTORS.row)).toBe(before);
  });

  it('sem unreadFilter, o list_chats é o de sempre (nada clicado, com index)', async () => {
    let clicked = 0;
    document.addEventListener('click', () => clicked++, true);
    const r = await answerListChatsWithFilter(document, { limit: 5 }, fakePace().pace);
    expect(r).not.toHaveProperty('ok');
    expect(r).not.toHaveProperty('filtered');
    expect(clicked).toBe(0);
  });

  it('params inválidos: BAD_REQUEST', async () => {
    expect(await answerListChatsWithFilter(document, { unreadFilter: 'sim' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });
});
