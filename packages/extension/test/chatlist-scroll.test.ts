// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { HUMAN_PACE, answerListChats, collectChats, domChatListView } from '../src/chatlist';
import type { ChatListView, ChatRow, Pace } from '../src/chatlist';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

const ROW = 72;

/** Lista virtualizada falsa: só as linhas perto da tela "existem" (com sobra, como o WhatsApp). */
function fakeList(n: number, opts: { height?: number; top?: number; frozen?: boolean; unread?: (i: number) => boolean } = {}) {
  const height = opts.height ?? 500;
  let top = opts.top ?? 0;
  const tops: number[] = [];
  const reads: number[][] = [];
  const row = (i: number): ChatRow => ({
    index: i,
    item: { name: 'Conversa ' + i, time: '10:00', preview: 'oi', ...(opts.unread?.(i) ? { unread: 1 } : {}) },
  });
  const view: ChatListView = {
    read() {
      const from = opts.frozen ? 0 : Math.max(0, Math.floor(top / ROW) - 3);
      // Como o WhatsApp: cerca de uma tela a mais montada abaixo da visível.
      const to = Math.min(n - 1, Math.ceil(((opts.frozen ? 0 : top) + 2 * height) / ROW));
      const rows: ChatRow[] = [];
      for (let i = from; i <= to; i++) rows.push(row(i));
      reads.push(rows.map((r) => r.index!));
      return rows;
    },
    total: () => n,
    getTop: () => top,
    setTop(t) {
      top = Math.max(0, Math.min(t, n * ROW - height));
      tops.push(top);
    },
    clientHeight: () => height,
    scrollHeight: () => n * ROW,
  };
  return { view, tops, reads, height, getTop: () => top };
}

/** Relógio falso: sleep só avança o tempo; random determinístico. */
function fakePace(seed = 7) {
  let now = 0;
  let s = seed;
  const sleeps: number[] = [];
  const pace: Pace = {
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return { pace, sleeps, elapsed: () => now };
}

describe('collectChats', () => {
  it('limite pequeno: lê só a primeira tela, sem rolar', async () => {
    const list = fakeList(100);
    const r = await collectChats(list.view, fakePace().pace, { unreadOnly: false, limit: 5 });
    expect(r.chats.map((c) => c.name)).toEqual([0, 1, 2, 3, 4].map((i) => 'Conversa ' + i));
    expect(r.stop).toBe('limit');
    expect(list.tops).toEqual([]);
  });

  it('rola até o fim: todas as conversas, em ordem, sem duplicar', async () => {
    const list = fakeList(60);
    const r = await collectChats(list.view, fakePace().pace, { unreadOnly: false, limit: 200 });
    expect(r.chats.map((c) => c.name)).toEqual(Array.from({ length: 60 }, (_, i) => 'Conversa ' + i));
    expect(new Set(r.chats.map((c) => c.name)).size).toBe(60);
    expect(r).toMatchObject({ total: 60, scanned: 60, stop: 'end' });
  });

  it('cada passo rola menos de uma tela (não pula linhas) e só para baixo', async () => {
    const list = fakeList(80);
    await collectChats(list.view, fakePace(3).pace, { unreadOnly: false, limit: 200 });
    const down = list.tops.slice(0, -1); // o último volta ao topo
    let prev = 0;
    for (const t of down) {
      expect(t).toBeGreaterThanOrEqual(prev);
      expect(t - prev).toBeLessThanOrEqual(list.height * HUMAN_PACE.stepFraction[1] + 1);
      prev = t;
    }
    expect(down.length).toBeGreaterThan(5);
  });

  it('pausas aleatórias dentro das faixas humanas', async () => {
    const list = fakeList(80);
    const { pace, sleeps } = fakePace(11);
    await collectChats(list.view, pace, { unreadOnly: false, limit: 200 });
    const [minTick] = HUMAN_PACE.tickGapMs;
    const [, maxLong] = HUMAN_PACE.longPauseMs;
    for (const ms of sleeps) {
      expect(ms).toBeGreaterThanOrEqual(Math.min(minTick, HUMAN_PACE.restorePauseMs[0]));
      expect(ms).toBeLessThanOrEqual(maxLong);
    }
    const pauses = sleeps.filter((ms) => ms >= HUMAN_PACE.pauseMs[0]);
    expect(new Set(pauses).size).toBeGreaterThan(3); // não é um intervalo fixo
  });

  it('unreadOnly: só as não lidas, mas conta todas as vistas', async () => {
    const list = fakeList(100, { unread: (i) => i % 7 === 0 });
    const r = await collectChats(list.view, fakePace().pace, { unreadOnly: true, limit: 4 });
    expect(r.chats.map((c) => c.name)).toEqual(['Conversa 0', 'Conversa 7', 'Conversa 14', 'Conversa 21']);
    expect(r.stop).toBe('limit');
    expect(r.scanned).toBeGreaterThanOrEqual(22);
  });

  it('para no tempo máximo e devolve o que juntou', async () => {
    const list = fakeList(1000);
    const { pace, elapsed } = fakePace();
    const r = await collectChats(list.view, pace, { unreadOnly: true, limit: 10, budgetMs: 5000 });
    expect(r.stop).toBe('time');
    expect(r.chats).toEqual([]);
    expect(r.scanned).toBeGreaterThan(10);
    expect(elapsed()).toBeLessThan(5000 + HUMAN_PACE.pauseMs[1] + HUMAN_PACE.longPauseMs[1] + 2 * HUMAN_PACE.tickGapMs[1] + HUMAN_PACE.restorePauseMs[1] + 1);
  });

  it('um passo sem linha nova (a sobra montada abaixo da tela) não é parada', async () => {
    const list = fakeList(100, { height: 830 });
    const r = await collectChats(list.view, fakePace(5).pace, { unreadOnly: false, limit: 200 });
    expect(r).toMatchObject({ stop: 'end', scanned: 100 });
  });

  it('lista que não desenha ao rolar (aba em segundo plano): para com stalled', async () => {
    const list = fakeList(100, { frozen: true });
    const { pace, sleeps } = fakePace();
    const r = await collectChats(list.view, pace, { unreadOnly: false, limit: 50 });
    expect(r.stop).toBe('stalled');
    expect(r.chats.length).toBe(r.scanned);
    expect(sleeps.filter((ms) => ms === HUMAN_PACE.stallWaitMs).length).toBe(HUMAN_PACE.stallRetries);
  });

  it('aba que fica escondida no meio: para com hidden e volta a rolagem', async () => {
    const list = fakeList(200);
    let reads = 0;
    const view: ChatListView = { ...list.view, read: () => { reads++; return list.view.read(); } };
    const r = await collectChats(view, fakePace().pace, { unreadOnly: false, limit: 200, isHidden: () => reads >= 3 });
    expect(r.stop).toBe('hidden');
    expect(list.getTop()).toBe(0);
  });

  it('começa do topo e devolve a rolagem para onde estava', async () => {
    const list = fakeList(100, { top: 1500 });
    const r = await collectChats(list.view, fakePace().pace, { unreadOnly: false, limit: 30 });
    expect(list.tops[0]).toBe(0);
    expect(r.chats[0]!.name).toBe('Conversa 0');
    expect(list.getTop()).toBe(1500);
  });

  it('a rolagem volta ao lugar mesmo se a leitura falhar', async () => {
    const list = fakeList(100);
    let calls = 0;
    const view: ChatListView = { ...list.view, read: () => { if (++calls > 2) throw new Error('x'); return list.view.read(); } };
    await expect(collectChats(view, fakePace().pace, { unreadOnly: false, limit: 50 })).rejects.toThrow('x');
    expect(list.getTop()).toBe(0);
  });
});

describe('answerListChats (fixture)', () => {
  const load = () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    return document;
  };

  it('lê a lista da fixture (que cabe na tela) e para no fim', async () => {
    const r = await answerListChats(load(), {}, fakePace().pace);
    expect(r).toMatchObject({ total: 529, scanned: 8, stop: 'end' });
    expect('chats' in r && r.chats.length).toBe(8);
  });

  it('unreadOnly e limit', async () => {
    const unread = await answerListChats(load(), { unreadOnly: true }, fakePace().pace);
    expect('chats' in unread && unread.chats.map((c) => c.name)).toEqual([
      'Carla Modelo', 'Diego Fictício', 'Equipe Inventada', 'Helena Fictícia', 'Igor Modelo',
    ]);
    const two = await answerListChats(load(), { limit: 2 }, fakePace().pace);
    expect(two).toMatchObject({ stop: 'limit', chats: [{ name: 'Ana Exemplo' }, { name: 'Bruno Teste' }] });
  });

  it('erros: parâmetros inválidos e lista ausente', async () => {
    expect(await answerListChats(load(), { limit: 0 }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.body.innerHTML = '<div id="app"></div>';
    expect(await answerListChats(document, {}, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
  });

  it('uma leitura por vez: a segunda, no meio da primeira, devolve BUSY', async () => {
    const doc = load();
    const pane = doc.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow: Pace = { ...fakePace().pace, sleep: () => gate };
    const first = answerListChats(doc, {}, slow);
    expect(await answerListChats(doc, {}, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    expect(await first).toMatchObject({ stop: 'stalled' });
    expect(await answerListChats(load(), {}, fakePace().pace)).toMatchObject({ stop: 'end' });
  });
});

describe('domChatListView', () => {
  it('ao rolar, avisa a lista com um evento scroll (aba que o Chrome não desenha não dispara sozinha)', () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const pane = document.querySelector('#pane-side')!;
    let events = 0;
    pane.addEventListener('scroll', () => events++);
    domChatListView(document)!.setTop(144);
    expect(pane.scrollTop).toBe(144);
    expect(events).toBe(1);
  });

  it('aba escondida: lê só o que está montado, sem rolar, e marca hidden', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    try {
      const r = await answerListChats(document, {}, fakePace().pace);
      expect(r).toMatchObject({ stop: 'hidden', tabHidden: true, scanned: 8 });
      expect(pane.scrollTop).toBe(0);
      expect(await answerListChats(document, { limit: 3 }, fakePace().pace)).toMatchObject({ stop: 'limit' });
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });
});
