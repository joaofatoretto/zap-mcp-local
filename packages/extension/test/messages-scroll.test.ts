// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { READ_MESSAGES_BUDGET_MS } from '@zap/shared';
import { SCAN_STEP_WORST_MS, answerListChats } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import { HISTORY_PACE, answerReadMessages, collectMessages, domMessagesView } from '../src/messages';
import type { CollectedMessages, MessagesView, RawMessage } from '../src/messages';
import { GROUP_APP_HTML, GROUP_TITLE } from './fixtures/conversation-2026-12';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

const H = 60;

const msg = (i: number, mounted: boolean): RawMessage => ({
  id: 'm' + i, mounted, dir: mounted ? (i % 3 === 0 ? 'out' : 'in') : 'unknown', firstOfSeq: i % 3 === 0, bubbleAuthor: null,
  preAuthor: mounted && i % 3 !== 0 ? 'Pessoa Inventada' : null, time: '10:00', date: '17/12/2026', text: mounted ? 'texto ' + i : null,
  truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null,
});

interface FakeOpts { n: number; loaded?: number; batch?: number; height?: number; top?: number; unread?: number | null; frozen?: boolean; hidden?: boolean; emptyReads?: number }

/**
 * Conversa virtualizada falsa: as `loaded` mensagens mais recentes estão carregadas (as outras só chegam quando a rolagem
 * bate no topo, de `batch` em `batch`, e empurram a rolagem para baixo como no WhatsApp). Montadas: uma tela acima e
 * uma abaixo da visível; as demais carregadas ficam só como invólucro.
 */
function fakeChat(o: FakeOpts) {
  const height = o.height ?? 600;
  const batch = o.batch ?? 30;
  let start = o.n - Math.min(o.n, o.loaded ?? 40);
  let top = o.top ?? Math.max(0, (o.n - start) * H - height);
  let pendingLoad = false;
  let emptyReads = o.emptyReads ?? 0;
  const tops: number[] = [];
  const view: MessagesView = {
    read() {
      if (emptyReads > 0) { emptyReads--; return []; }
      if (pendingLoad && start > 0) {
        const add = Math.min(batch, start);
        start -= add;
        top += add * H;
      }
      pendingLoad = false;
      const t = o.frozen ? 0 : top;
      const first = start + Math.floor(Math.max(0, t - height) / H);
      const last = start + Math.ceil((t + 2 * height) / H);
      const rows: RawMessage[] = [];
      for (let i = start; i < o.n; i++) rows.push(msg(i, i >= first && i <= last));
      return rows;
    },
    getTop: () => top,
    setTop(t) {
      top = Math.max(0, Math.min(t, (o.n - start) * H - height));
      tops.push(top);
      if (top <= 0 && start > 0) pendingLoad = true;
    },
    clientHeight: () => height,
    scrollHeight: () => (o.n - start) * H,
    unreadBelow: () => o.unread ?? null,
    olderHistoryButton: () => start === 0,
    isHidden: () => o.hidden ?? false,
  };
  return { view, tops, height, getTop: () => top, fromBottom: () => (o.n - start) * H - top };
}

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

const ids = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, k) => 'm' + (from + k));
const ok = (r: CollectedMessages | { ok: false; error: unknown }): CollectedMessages => {
  if ('ok' in r) throw new Error('falhou: ' + JSON.stringify(r));
  return r;
};

describe('collectMessages', () => {
  it('limite pequeno: as últimas mensagens, da mais antiga para a mais nova, sem rolar', async () => {
    const chat = fakeChat({ n: 100 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(95, 100));
    expect(r.stop).toBe('limit');
    expect(chat.tops).toEqual([]);
  });

  it('sobe o histórico (carregando as antigas pelo topo) sem repetir nem pular mensagens', async () => {
    const chat = fakeChat({ n: 300, loaded: 40, batch: 30, height: 900 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 100, allowUnread: false }));
    expect(r.stop).toBe('limit');
    expect(r.messages.map((m) => m.id)).toEqual(ids(200, 300));
  });

  it('cada passo sobe menos de uma tela', async () => {
    const chat = fakeChat({ n: 300, loaded: 300 });
    await collectMessages(chat.view, fakePace(3).pace, { limit: 100, allowUnread: false });
    const up = chat.tops.slice(0, -1); // o último é a volta para o lugar
    let prev = chat.tops.length ? (300 * H - chat.height) : 0;
    for (const t of up) {
      expect(t).toBeLessThanOrEqual(prev);
      expect(prev - t).toBeLessThanOrEqual(chat.height * 0.85 + 1);
      prev = t;
    }
    expect(up.length).toBeGreaterThan(5);
  });

  it('chega ao começo do histórico: stop top, todas as mensagens', async () => {
    const chat = fakeChat({ n: 70, loaded: 30, batch: 25 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 200, allowUnread: false }));
    expect(r.stop).toBe('top');
    expect(r.messages.map((m) => m.id)).toEqual(ids(0, 70));
  });

  it('no topo sem o botão de mensagens antigas, espera mais antes de desistir', async () => {
    const chat = fakeChat({ n: 20, loaded: 20 });
    const view: MessagesView = { ...chat.view, olderHistoryButton: () => false };
    const { pace, sleeps } = fakePace();
    const r = ok(await collectMessages(view, pace, { limit: 200, allowUnread: false }));
    expect(r.stop).toBe('top');
    expect(sleeps.filter((ms) => ms === 700).length).toBeGreaterThanOrEqual(HISTORY_PACE.topRetries);
  });

  it('before: as mensagens anteriores a ela, as mais próximas', async () => {
    const chat = fakeChat({ n: 300, loaded: 60, batch: 40, height: 900 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 30, before: 'm250', allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(220, 250));
    expect(r.stop).toBe('limit');
  });

  it('before já montada: não desce até o fim antes', async () => {
    const chat = fakeChat({ n: 300, loaded: 300, top: 100 * H, unread: 4 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm100', allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(90, 100));
    expect(chat.tops).toEqual([]);
  });

  it('before carregada mas longe da tela, abaixo dela: com allowUnread desce até o fim e sobe até ela, sem lacuna', async () => {
    const chat = fakeChat({ n: 120, loaded: 120, top: 10 * H });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm100', allowUnread: true }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(90, 100));
  });

  it('before abaixo da tela sem allowUnread: não desce; MESSAGE_NOT_FOUND explicando', async () => {
    const chat = fakeChat({ n: 120, loaded: 120, top: 10 * H });
    const r = await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm100', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: expect.stringContaining('não rola para baixo') } });
    expect(r).toMatchObject({ error: { message: expect.stringContaining('abaixo da tela') } });
    // Nem sobe à toa: a before está abaixo de tudo o que está desenhado.
    expect(chat.tops).toEqual([]);
  });

  it('before que não existe: MESSAGE_NOT_FOUND depois de chegar ao topo', async () => {
    const chat = fakeChat({ n: 50, loaded: 50 });
    const r = await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'nao-existe', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(chat.fromBottom()).toBe(chat.height);
  });

  it('volta a rolagem para o mesmo lugar contado do fim (as antigas entram por cima)', async () => {
    const chat = fakeChat({ n: 300, loaded: 40, batch: 30 });
    const startFromBottom = chat.fromBottom();
    await collectMessages(chat.view, fakePace().pace, { limit: 100, allowUnread: false });
    expect(chat.fromBottom()).toBe(startFromBottom);
  });

  it('tela acima do fim, sem allowUnread: nunca rola para baixo; lê dali para cima e marca notAtBottom', async () => {
    for (const unread of [3, null]) {
      // Com ou sem a contagem do botão (o seletor dela pode falhar): a regra é a mesma.
      const chat = fakeChat({ n: 200, loaded: 200, top: 50 * H, unread });
      const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, allowUnread: false }));
      expect(r.notAtBottom).toBe(true);
      expect(r.unreadBelow).toBe(unread ?? undefined);
      expect(chat.tops).toEqual([]);
      const last = Number(r.messages.at(-1)!.id.slice(1));
      expect(last).toBeLessThan(199);
      expect(r.messages).toHaveLength(10);
    }
  });

  it('tela acima do fim, lendo mais que a tela: só sobe, e volta para onde estava', async () => {
    const chat = fakeChat({ n: 300, loaded: 300, top: 150 * H });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 60, allowUnread: false }));
    expect(r.notAtBottom).toBe(true);
    const moves = chat.tops.slice(0, -1);
    for (let i = 1; i < moves.length; i++) expect(moves[i]!).toBeLessThanOrEqual(moves[i - 1]!);
    expect(Math.max(...moves)).toBeLessThanOrEqual(150 * H);
    expect(chat.getTop()).toBe(150 * H);
  });

  it('com allowUnread: desce até o fim, lê as últimas, conta as não lidas e volta para onde estava', async () => {
    const chat = fakeChat({ n: 200, loaded: 200, top: 50 * H, unread: 3 });
    const startFromBottom = chat.fromBottom();
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, allowUnread: true }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(190, 200));
    expect(r.unreadBelow).toBe(3);
    expect(chat.tops[0]).toBe(200 * H - chat.height);
    expect(chat.fromBottom()).toBe(startFromBottom);
  });

  it('no fim: sem notAtBottom', async () => {
    const chat = fakeChat({ n: 200, loaded: 200 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(195, 200));
    expect(r.notAtBottom).toBeUndefined();
  });

  it('aba escondida: só o que está montado, sem rolar', async () => {
    const chat = fakeChat({ n: 200, loaded: 200, top: 50 * H, unread: 3, hidden: true });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 100, allowUnread: false }));
    expect(r.stop).toBe('hidden');
    expect(r.tabHidden).toBe(true);
    expect(r.unreadBelow).toBe(3);
    expect(chat.tops).toEqual([]);
    expect(r.messages.length).toBeGreaterThan(0);
  });

  it('histórico que não desenha ao rolar: stalled', async () => {
    const chat = fakeChat({ n: 500, loaded: 500, frozen: true });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 200, allowUnread: false }));
    expect(r.stop).toBe('stalled');
  });

  it('tempo máximo: para com time e devolve o que juntou', async () => {
    const chat = fakeChat({ n: 5000, loaded: 5000 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 200, allowUnread: false, budgetMs: 3000 }));
    expect(r.stop).toBe('time');
    expect(r.messages.length).toBeGreaterThan(10);
    expect(r.messages.at(-1)!.id).toBe('m4999');
  });

  it('pior caso de tempo: sempre bem abaixo dos 30 s da bridge', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const chat = fakeChat({ n: 5000, loaded: 5000, emptyReads: 20 });
      const p = fakePace(seed);
      await collectMessages(chat.view, p.pace, { limit: 200, allowUnread: false });
      expect(p.elapsed()).toBeLessThanOrEqual(READ_MESSAGES_BUDGET_MS + SCAN_STEP_WORST_MS + 600);
    }
    expect(READ_MESSAGES_BUDGET_MS + SCAN_STEP_WORST_MS + 600).toBeLessThan(25_000);
  });

  it('conversa recém-aberta sem linhas: espera elas aparecerem', async () => {
    const chat = fakeChat({ n: 30, loaded: 30, emptyReads: 3 });
    const { pace, sleeps } = fakePace();
    const r = ok(await collectMessages(chat.view, pace, { limit: 5, allowUnread: false }));
    expect(r.messages).toHaveLength(5);
    expect(sleeps.slice(0, 3)).toEqual([HISTORY_PACE.waitRowsMs, HISTORY_PACE.waitRowsMs, HISTORY_PACE.waitRowsMs]);
  });

  it('debug: trace só com números', async () => {
    const chat = fakeChat({ n: 100 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 50, allowUnread: false, debug: true }));
    expect(r.trace!.length).toBeGreaterThan(1);
    for (const t of r.trace!) for (const v of Object.values(t)) expect(['number', 'boolean']).toContain(typeof v);
  });

  it('a rolagem volta ao lugar mesmo se a leitura falhar', async () => {
    const chat = fakeChat({ n: 300, loaded: 300 });
    const startFromBottom = chat.fromBottom();
    let calls = 0;
    const view: MessagesView = { ...chat.view, read: () => { if (++calls > 6) throw new Error('x'); return chat.view.read(); } };
    await expect(collectMessages(view, fakePace().pace, { limit: 200, allowUnread: false })).rejects.toThrow('x');
    expect(chat.fromBottom()).toBe(startFromBottom);
  });
});

describe('answerReadMessages (fixture)', () => {
  it('lê o grupo aberto: título, mensagens e não lidas abaixo', async () => {
    document.body.innerHTML = GROUP_APP_HTML;
    const r = await answerReadMessages(document, {}, fakePace().pace);
    expect(r).toMatchObject({ chat: GROUP_TITLE, stop: 'top', unreadBelow: 3 });
    expect('messages' in r && r.messages).toHaveLength(14);
    const two = await answerReadMessages(document, { limit: 2 }, fakePace().pace);
    expect(two).toMatchObject({ stop: 'limit' });
    expect('messages' in two && two.messages.map((m) => m.unsupported)).toEqual([undefined, true]);
  });

  it('erros: parâmetros inválidos e nenhuma conversa aberta', async () => {
    document.body.innerHTML = GROUP_APP_HTML;
    expect(await answerReadMessages(document, { limit: 0 }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerReadMessages(document, { before: '' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.querySelector('#main')!.remove();
    expect(await answerReadMessages(document, {}, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
  });

  it('uma operação por aba: read_messages no meio de um list_chats devolve BUSY', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow: Pace = { ...fakePace().pace, sleep: () => gate };
    const list = answerListChats(document, {}, slow);
    expect(await answerReadMessages(document, {}, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await list;
    expect(await answerReadMessages(document, {}, fakePace().pace)).toMatchObject({ chat: 'Ana Exemplo' });
  });

  it('domMessagesView: rola a área de mensagens e avisa com um evento scroll', () => {
    document.body.innerHTML = GROUP_APP_HTML;
    const scroller = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    let events = 0;
    scroller.addEventListener('scroll', () => events++);
    const view = domMessagesView(document)!;
    view.setTop(120);
    expect(scroller.scrollTop).toBe(120);
    expect(events).toBe(1);
    expect(view.olderHistoryButton()).toBe(true);
    expect(view.unreadBelow()).toBe(3);
  });
});
