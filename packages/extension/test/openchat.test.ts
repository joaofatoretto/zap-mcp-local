// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { answerListChats } from '../src/chatlist';
import type { ChatListView, ChatRow, Pace } from '../src/chatlist';
import { OPEN_CHAT_BUDGET_MS, OPEN_CHAT_DEADLINE_MS } from '@zap/shared';
import { CLICK_PACE, OPEN_UNREAD_CLICKED, answerOpenChat, foldName, mayOpen, openChat, pickChat, readHeaderTitle } from '../src/openchat';
import type { ChatRowHandle, OpenChatPage } from '../src/openchat';
import { HEADER_EMOJI_ALT, LIST_EMOJI, WHATSAPP_APP_HTML, emojiHeaderTitle } from './fixtures/whatsapp-2026-12';

const ROW = 72;

interface Spec { name: string; unread?: number; marked?: boolean }

/** Lista falsa (virtualizada como a do chatlist-scroll.test) + cabeçalho + clique que "abre" a conversa. */
function fakePage(
  specs: Spec[],
  o: {
    height?: number; top?: number; header?: string | null; hidden?: boolean | (() => boolean); failOpen?: boolean; noClickTarget?: boolean;
    /** O título que o cabeçalho mostra depois do clique (padrão: o nome da linha). */
    headerOnOpen?: (rowName: string) => string;
  } = {},
) {
  const height = o.height ?? 500;
  let top = o.top ?? 0;
  let header = o.header ?? null;
  const tops: number[] = [];
  const clicks: number[] = [];
  const waits: number[] = [];
  const n = specs.length;
  const item = (i: number): ChatRow => {
    const s = specs[i]!;
    return {
      index: i,
      item: { name: s.name, index: i, time: '10:00', preview: 'oi', ...(s.unread ? { unread: s.unread } : {}), ...(s.marked ? { markedUnread: true as const } : {}) },
    };
  };
  const mounted = (): ChatRowHandle<number>[] => {
    const from = Math.max(0, Math.floor(top / ROW) - 3);
    const to = Math.min(n - 1, Math.ceil((top + 2 * height) / ROW));
    const rows: ChatRowHandle<number>[] = [];
    for (let i = from; i <= to; i++) rows.push({ ...item(i), el: i });
    return rows;
  };
  const list: ChatListView = {
    read: () => mounted(),
    total: () => n,
    getTop: () => top,
    setTop(t) { top = Math.max(0, Math.min(t, n * ROW - height)); tops.push(top); },
    clientHeight: () => height,
    scrollHeight: () => n * ROW,
  };
  const page: OpenChatPage<number> = {
    list,
    rows: mounted,
    reread: (row) => (mounted().some((r) => r.el === row.el) ? item(row.el) : null),
    headerTitle: () => header,
    isHidden: () => (typeof o.hidden === 'function' ? o.hidden() : o.hidden ?? false),
    bringIntoView: () => false,
    async click(row) {
      if (o.noClickTarget) return false;
      clicks.push(row.el);
      if (!o.failOpen) header = o.headerOnOpen ? o.headerOnOpen(specs[row.el]!.name) : specs[row.el]!.name;
      return true;
    },
    async waitOpen(matches, timeoutMs, pace) {
      waits.push(timeoutMs);
      if (header !== null && matches(header)) return header;
      await pace.sleep(timeoutMs);
      return null;
    },
  };
  return { page, tops, clicks, waits, getTop: () => top, specs };
}

function fakePace(seed = 7, sleeps: number[] = []) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

const names = (n: number, over: Record<number, Spec> = {}): Spec[] => Array.from({ length: n }, (_, i) => over[i] ?? { name: 'Conversa ' + i });

describe('openChat', () => {
  it('já aberta: não clica (opened false)', async () => {
    const f = fakePage(names(20), { header: 'Conversa 3' });
    expect(await openChat(f.page, fakePace(), { name: 'Conversa 3', allowUnread: false })).toEqual({ name: 'Conversa 3', opened: false });
    expect(f.clicks).toEqual([]);
  });

  it('já aberta com a linha montada não lida (bolinha ou contagem): unreadRow, sem clicar nem rolar', async () => {
    for (const spec of [{ name: 'Alvo', marked: true }, { name: 'Alvo', unread: 4 }]) {
      const f = fakePage(names(20, { 3: spec }), { header: 'Alvo' });
      expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false })).toEqual({ name: 'Alvo', opened: false, unreadRow: true });
      expect(f.clicks).toEqual([]);
      expect(f.tops).toEqual([]);
    }
  });

  it('já aberta sem unreadRow: linha lida ou a linha não montada; homônimas montadas: CHAT_AMBIGUOUS (sessão 1.6)', async () => {
    const read = fakePage(names(20, { 3: { name: 'Alvo' } }), { header: 'Alvo' });
    expect(await openChat(read.page, fakePace(), { name: 'Alvo', allowUnread: false })).toEqual({ name: 'Alvo', opened: false });
    const twins = fakePage(names(20, { 3: { name: 'Alvo', marked: true }, 5: { name: 'Alvo' } }), { header: 'Alvo' });
    expect(await openChat(twins.page, fakePace(), { name: 'Alvo', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    const far = fakePage(names(200, { 150: { name: 'Alvo', unread: 2 } }), { header: 'Alvo' });
    expect(await openChat(far.page, fakePace(), { name: 'Alvo', allowUnread: false })).toEqual({ name: 'Alvo', opened: false });
    for (const f of [read, twins, far]) {
      expect(f.clicks).toEqual([]);
      expect(f.tops).toEqual([]);
    }
  });

  it('já aberta com a aba em segundo plano e a linha não lida: tabHidden e unreadRow', async () => {
    const f = fakePage(names(20, { 2: { name: 'Alvo', marked: true } }), { header: 'Alvo', hidden: true });
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false })).toEqual({ name: 'Alvo', opened: false, tabHidden: true, unreadRow: true });
    expect(f.clicks).toEqual([]);
  });

  it('linha montada: clica nela, sem rolar a lista', async () => {
    const f = fakePage(names(100), { header: 'Conversa 0' });
    expect(await openChat(f.page, fakePace(), { name: 'Conversa 4', allowUnread: false })).toEqual({ name: 'Conversa 4', opened: true });
    expect(f.clicks).toEqual([4]);
    expect(f.tops).toEqual([]);
  });

  it('linha fora da tela: rola a lista do topo em ritmo humano até achar, e deixa a lista onde a conversa está', async () => {
    const f = fakePage(names(200), { top: 300 });
    const r = await openChat(f.page, fakePace(), { name: 'Conversa 35', allowUnread: false });
    expect(r).toEqual({ name: 'Conversa 35', opened: true });
    expect(f.tops[0]).toBe(0);
    expect(f.clicks).toEqual([35]);
    expect(f.getTop()).toBeGreaterThan(0);
    for (let i = 1; i < f.tops.length; i++) expect(f.tops[i]! - f.tops[i - 1]!).toBeLessThanOrEqual(500 * 0.85 + 1);
  });

  it('não lida sem allowUnread: CHAT_UNREAD, nunca clica, e a rolagem volta', async () => {
    for (const spec of [{ name: 'Alvo', unread: 3 }, { name: 'Alvo', marked: true }]) {
      const f = fakePage(names(200, { 40: spec }), { top: 700 });
      const r = await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false });
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
      expect(f.clicks).toEqual([]);
      expect(f.getTop()).toBe(700);
    }
  });

  it('não lida com allowUnread: abre e avisa wasUnread', async () => {
    const f = fakePage(names(30, { 5: { name: 'Alvo', unread: 2 } }));
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: true })).toEqual({ name: 'Alvo', opened: true, wasUnread: true });
    expect(f.clicks).toEqual([5]);
  });

  it('allowMarked (só o aceite do painel, sessão 2.5): abre a linha só com a bolinha (wasUnread); com contagem, CHAT_UNREAD', async () => {
    const f = fakePage(names(30, { 5: { name: 'Alvo', marked: true } }));
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false, allowMarked: true })).toEqual({ name: 'Alvo', opened: true, wasUnread: true });
    expect(f.clicks).toEqual([5]);
    const g = fakePage(names(200, { 40: { name: 'Alvo', unread: 2 } }), { top: 700 });
    expect(await openChat(g.page, fakePace(), { name: 'Alvo', allowUnread: false, allowMarked: true })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(g.clicks).toEqual([]);
    expect(g.getTop()).toBe(700);
    // Lida: abre como sempre (sem wasUnread).
    const h = fakePage(names(30, { 5: { name: 'Alvo' } }));
    expect(await openChat(h.page, fakePace(), { name: 'Alvo', allowUnread: false, allowMarked: true })).toEqual({ name: 'Alvo', opened: true });
  });

  it('allowMarked: a bolinha com menção (@, mensagem não lida) não passa: CHAT_UNREAD sem clicar', async () => {
    const f = fakePage(names(30, { 5: { name: 'Alvo', marked: true } }));
    const rows = f.page.rows;
    f.page.rows = () => rows().map((r) => (r.el === 5 ? { ...r, item: { ...r.item, mention: true as const } } : r));
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false, allowMarked: true })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.clicks).toEqual([]);
  });

  it('não lida clicada que não carrega a tempo: CHAT_OPEN_FAILED avisa que a marca pode ter saído (lida: não)', async () => {
    const f = fakePage(names(30, { 5: { name: 'Alvo', marked: true } }), { failOpen: true });
    const r = await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false, allowMarked: true });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect((r as { error: { message: string } }).error.message).toContain(OPEN_UNREAD_CLICKED);
    const g = fakePage(names(30, { 5: { name: 'Alvo' } }), { failOpen: true });
    const s = await openChat(g.page, fakePace(), { name: 'Alvo', allowUnread: false });
    expect((s as { error: { message: string } }).error.message).not.toContain(OPEN_UNREAD_CLICKED);
  });

  it('allowMarked: a bolinha vira contagem (mensagem nova) entre a busca e o clique: a releitura pega e não clica', async () => {
    const specs = names(30, { 5: { name: 'Alvo', marked: true } });
    const f = fakePage(specs);
    const reread = f.page.reread;
    f.page.reread = (row) => { specs[5] = { name: 'Alvo', unread: 1 }; return reread(row); };
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false, allowMarked: true })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.clicks).toEqual([]);
  });

  it('mayOpen: lida sempre; contagem só com allowUnread; só a bolinha com allowUnread ou allowMarked', () => {
    const base = { name: 'X', index: 0, time: '10:00', preview: 'oi' };
    const read = base;
    const count = { ...base, unread: 3 };
    const dot = { ...base, markedUnread: true as const };
    expect([read, count, dot].map((i) => mayOpen(i, { allowUnread: false }))).toEqual([true, false, false]);
    expect([read, count, dot].map((i) => mayOpen(i, { allowUnread: false, allowMarked: true }))).toEqual([true, false, true]);
    expect([read, count, dot].map((i) => mayOpen(i, { allowUnread: true }))).toEqual([true, true, true]);
    expect(mayOpen({ ...dot, mention: true as const }, { allowUnread: false, allowMarked: true })).toBe(false);
  });

  it('mensagem nova chega entre a busca e o clique: a releitura pega e não clica', async () => {
    const specs = names(30, { 5: { name: 'Alvo' } });
    const f = fakePage(specs);
    const reread = f.page.reread;
    f.page.reread = (row) => { specs[5] = { name: 'Alvo', unread: 1 }; return reread(row); };
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.clicks).toEqual([]);
  });

  it('homônimas: sem index é CHAT_AMBIGUOUS (sem clicar); com index abre a certa', async () => {
    const specs = names(30, { 2: { name: 'Ana' }, 5: { name: 'Ana' } });
    const f = fakePage(specs);
    const r = await openChat(f.page, fakePace(), { name: 'Ana', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(r).toMatchObject({ error: { message: expect.stringContaining('2, 5') } });
    expect(f.clicks).toEqual([]);
    expect(await openChat(f.page, fakePace(), { name: 'Ana', index: 5, allowUnread: false })).toMatchObject({ opened: true });
    expect(f.clicks).toEqual([5]);
  });

  it('index mais abaixo: continua rolando até a posição, sem abrir a homônima de cima', async () => {
    const f = fakePage(names(200, { 2: { name: 'Ana' }, 35: { name: 'Ana' } }));
    expect(await openChat(f.page, fakePace(), { name: 'Ana', index: 35, allowUnread: false })).toMatchObject({ opened: true });
    expect(f.clicks).toEqual([35]);
  });

  it('index que a busca não alcançou a tempo: CHAT_NOT_FOUND, sem abrir a homônima de cima', async () => {
    const f = fakePage(names(400, { 2: { name: 'Ana' }, 390: { name: 'Ana' } }));
    const r = await openChat(f.page, fakePace(), { name: 'Ana', index: 390, allowUnread: false, budgetMs: 3000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('390') } });
    expect(f.clicks).toEqual([]);
    expect(f.getTop()).toBe(0);
  });

  it('index que não bate mais (a lista mudou) com nome único: abre pelo nome', async () => {
    const f = fakePage(names(30, { 7: { name: 'Ana' } }));
    expect(await openChat(f.page, fakePace(), { name: 'Ana', index: 3, allowUnread: false })).toMatchObject({ opened: true });
    expect(f.clicks).toEqual([7]);
  });

  it('nome sem acento/maiúscula casa; o nome exato vence', async () => {
    const f = fakePage(names(30, { 4: { name: 'José Inventado' } }));
    expect(await openChat(f.page, fakePace(), { name: 'jose inventado', allowUnread: false })).toEqual({ name: 'José Inventado', opened: true });
    const g = fakePage(names(30, { 1: { name: 'Jose' }, 2: { name: 'José' } }));
    expect(await openChat(g.page, fakePace(), { name: 'José', allowUnread: false })).toMatchObject({ opened: true });
    expect(g.clicks).toEqual([2]);
  });

  it('não achou: CHAT_NOT_FOUND e a rolagem volta para onde estava', async () => {
    const f = fakePage(names(60), { top: 400 });
    expect(await openChat(f.page, fakePace(), { name: 'Ninguém', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    expect(f.clicks).toEqual([]);
    expect(f.getTop()).toBe(400);
  });

  it('aba escondida: não rola; fora das montadas é CHAT_NOT_FOUND avisando da aba; montada abre com tabHidden', async () => {
    const f = fakePage(names(200), { hidden: true });
    const r = await openChat(f.page, fakePace(), { name: 'Conversa 150', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('segundo plano') } });
    expect(f.tops).toEqual([]);
    expect(await openChat(f.page, fakePace(), { name: 'Conversa 2', allowUnread: false })).toEqual({ name: 'Conversa 2', opened: true, tabHidden: true });
  });

  it('atalho "já aberta" só com o nome exato e sem index; nome dobrado ou com index passa pela busca', async () => {
    const f = fakePage(names(20, { 4: { name: 'José Inventado' } }), { header: 'José Inventado' });
    expect(await openChat(f.page, fakePace(), { name: 'jose inventado', allowUnread: false })).toEqual({ name: 'José Inventado', opened: true });
    expect(f.clicks).toEqual([4]);
    const g = fakePage(names(20, { 4: { name: 'Ana' }, 9: { name: 'Ana' } }), { header: 'Ana' });
    expect(await openChat(g.page, fakePace(), { name: 'Ana', index: 9, allowUnread: false })).toMatchObject({ opened: true });
    expect(g.clicks).toEqual([9]);
  });

  it('a linha mudou de posição antes do clique (mesmo nome, outro index): CHAT_OPEN_FAILED, sem clicar, e a rolagem volta', async () => {
    const f = fakePage(names(200, { 30: { name: 'Alvo' } }), { top: 300 });
    f.page.reread = (row) => ({ index: (row.index ?? 0) + 1, item: { name: 'Alvo', time: '', preview: '' } });
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.clicks).toEqual([]);
    expect(f.getTop()).toBe(300);
  });

  it('sem onde clicar: CHAT_OPEN_FAILED e a rolagem volta', async () => {
    const f = fakePage(names(200, { 30: { name: 'Alvo' } }), { top: 300, noClickTarget: true });
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.getTop()).toBe(300);
  });

  it('prazo: a busca não passa do orçamento, e a espera depois do clique é cortada para caber nos 25 s', async () => {
    const miss = fakePage(names(2000));
    const p1 = fakePace(5);
    expect(await openChat(miss.page, p1, { name: 'Ninguém', allowUnread: false })).toMatchObject({ error: { code: 'CHAT_NOT_FOUND' } });
    expect(p1.now()).toBeLessThanOrEqual(OPEN_CHAT_BUDGET_MS + 600);
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const f = fakePage(names(2000, { 35: { name: 'Alvo' } }), { failOpen: true });
      const pace = fakePace(seed);
      const r = await openChat(f.page, pace, { name: 'Alvo', allowUnread: false, waitMs: 60_000 });
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
      expect(pace.now()).toBeLessThanOrEqual(OPEN_CHAT_DEADLINE_MS);
      expect(f.waits[0]).toBeLessThanOrEqual(OPEN_CHAT_DEADLINE_MS);
    }
  });

  it('prazo quase no fim antes do clique: não clica', async () => {
    const f = fakePage(names(200, { 30: { name: 'Alvo' } }), { top: 300 });
    const r = await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false, deadlineMs: 3000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('nada foi clicado') } });
    expect(f.clicks).toEqual([]);
    expect(f.getTop()).toBe(300);
  });

  it('aba que fica escondida no meio da busca: sem as pausas de ajuste e de olhar antes do clique', async () => {
    let hidden = false;
    let mark = -1;
    const sleeps: number[] = [];
    const f = fakePage(names(200, { 30: { name: 'Alvo' } }), { hidden: () => hidden });
    const take = f.page.rows;
    f.page.rows = () => {
      const rows = take();
      if (!hidden && rows.some((r) => r.item.name === 'Alvo')) {
        hidden = true;
        mark = sleeps.length;
      }
      return rows;
    };
    const r = await openChat(f.page, fakePace(7, sleeps), { name: 'Alvo', allowUnread: false });
    expect(r).toMatchObject({ opened: true, tabHidden: true });
    expect(mark).toBeGreaterThan(0); // achou rolando, com a aba ainda visível
    expect(sleeps.slice(mark)).toEqual([]);
    // Com a aba visível, as mesmas pausas acontecem.
    const g = fakePage(names(200, { 30: { name: 'Alvo' } }));
    const s2: number[] = [];
    await openChat(g.page, fakePace(7, s2), { name: 'Alvo', allowUnread: false });
    expect(s2.at(-1)).toBeGreaterThanOrEqual(CLICK_PACE.hoverMs[0]);
    expect(s2.at(-1)).toBeLessThanOrEqual(CLICK_PACE.hoverMs[1]);
  });

  it('clicou e a conversa não carregou: CHAT_OPEN_FAILED', async () => {
    const f = fakePage(names(10), { failOpen: true });
    expect(await openChat(f.page, fakePace(), { name: 'Conversa 1', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.clicks).toEqual([1]);
  });
});

describe('pickChat e foldName', () => {
  const h = (index: number | null) => ({ index, item: { name: 'A', time: '', preview: '' }, el: 0 });
  it('regras de escolha', () => {
    expect(pickChat([], undefined)).toBeNull();
    expect(pickChat([h(1)], undefined)).toEqual({ row: h(1) });
    expect(pickChat([h(1), h(4)], undefined)).toEqual({ ambiguous: [1, 4] });
    expect(pickChat([h(1), h(4)], 4)).toEqual({ row: h(4) });
    expect(pickChat([h(1), h(4)], 9)).toEqual({ ambiguous: [1, 4] });
  });
  it('foldName tira acento, maiúscula e invisíveis', () => {
    expect(foldName('\u{202a} Conceição  ÁGUA\u{202c}')).toBe('conceicao agua');
  });
});

describe('answerOpenChat (fixture)', () => {
  /** Imita o WhatsApp: um clique numa linha troca o título do cabeçalho (se opensOnClick). */
  let opensOnClick = true;
  document.addEventListener('click', (e) => {
    const row = (e.target as Element).closest('[role="row"]');
    const title = row?.querySelector('[data-testid="cell-frame-title"] span[title]')?.getAttribute('title');
    if (opensOnClick && title) document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.textContent = title;
  });
  /** Carrega a página e guarda os eventos de mouse que chegam à lista. */
  const load = (opens = true) => {
    opensOnClick = opens;
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const events: string[] = [];
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'pointermove', 'mousemove', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      document.querySelector('#pane-side')!.addEventListener(type, () => events.push(type), true);
    }
    return events;
  };

  it('clica como uma pessoa (ponteiro entra, aperta, solta, clique) e espera o cabeçalho trocar', async () => {
    const events = load();
    const r = await answerOpenChat(document, { name: 'Bruno Teste' }, fakePace());
    expect(r).toEqual({ name: 'Bruno Teste', opened: true });
    // Entra, anda alguns passos (pares pointermove/mousemove, sessão 0.5), aperta e solta.
    expect(events.slice(0, 3)).toEqual(['pointerover', 'pointerenter', 'mouseover']);
    expect(events.slice(-5)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
    const moves = events.slice(3, -5);
    expect(moves.length % 2).toBe(0);
    expect(moves.length / 2).toBeGreaterThanOrEqual(3);
    expect(moves.length / 2).toBeLessThanOrEqual(5);
    for (let i = 0; i < moves.length; i += 2) expect(moves.slice(i, i + 2)).toEqual(['pointermove', 'mousemove']);
  });

  it('já aberta e não lida: nenhum evento sai', async () => {
    const events = load();
    expect(await answerOpenChat(document, { name: 'Ana Exemplo' }, fakePace())).toEqual({ name: 'Ana Exemplo', opened: false });
    expect(await answerOpenChat(document, { name: 'Carla Modelo' }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(events).toEqual([]);
  });

  it('sessão 4.5: a linha com o FE0F no title e o cabeçalho que abre sem title, com o emoji como <img> sem o FE0F: opened', async () => {
    load(false);
    const title = document.querySelector('[data-chatlist-index="1"] [data-testid="cell-frame-title"] span[title]')!;
    title.setAttribute('title', 'Bruno Teste ' + LIST_EMOJI);
    const onClick = (e: Event): void => {
      if (!(e.target as Element).closest('[data-chatlist-index="1"]')) return;
      document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML = emojiHeaderTitle('Bruno Teste');
    };
    document.addEventListener('click', onClick);
    try {
      for (const name of ['Bruno Teste ' + LIST_EMOJI, 'Bruno Teste ' + HEADER_EMOJI_ALT]) {
        document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML =
          '<span data-testid="conversation-info-header-chat-title" dir="auto">Ana Exemplo</span>';
        const sleeps: number[] = [];
        expect(await answerOpenChat(document, { name }, fakePace(7, sleeps))).toEqual({ name: 'Bruno Teste ' + HEADER_EMOJI_ALT, opened: true });
        // Abriu na hora: nenhuma das pausas de 150 ms da espera.
        expect(sleeps.filter((ms) => ms === 150)).toEqual([]);
      }
    } finally {
      document.removeEventListener('click', onClick);
    }
  });

  it('sessão 4.5 (regressão): cabeçalho "Ana Exemplo" + emoji de outro tipo (ou img sem alt) e o pedido "Ana Exemplo" com verifyRow: o atalho "já aberta" não é tomado', async () => {
    for (const img of ['<img class="emoji" alt="\u{1f499}">', '<img class="emoji">']) {
      const events = load();
      document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML =
        '<span data-testid="conversation-info-header-chat-title" dir="auto">Ana Exemplo ' + img + '</span>';
      const r = await answerOpenChat(document, { name: 'Ana Exemplo', verifyRow: true }, fakePace());
      // Clicou na linha (a fixture troca o cabeçalho para o nome dela): nunca o opened false da conversa errada.
      expect(r, img).toEqual({ name: 'Ana Exemplo', opened: true });
      expect(events).toContain('click');
      load(false);
      document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML =
        '<span data-testid="conversation-info-header-chat-title" dir="auto">Ana Exemplo ' + img + '</span>';
      expect(await answerOpenChat(document, { name: 'Ana Exemplo', verifyRow: true }, fakePace()), img).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    }
  });

  it('a conversa não troca depois do clique: CHAT_OPEN_FAILED no fim do prazo', async () => {
    load(false);
    expect(await answerOpenChat(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
  });

  it('erros: parâmetros inválidos e lista ausente', async () => {
    load();
    expect(await answerOpenChat(document, {}, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerOpenChat(document, { name: 'x'.repeat(201) }, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.body.innerHTML = '<div id="app"></div>';
    expect(await answerOpenChat(document, { name: 'Ana' }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
  });

  it('uma operação por aba: open_chat no meio de um list_chats devolve BUSY', async () => {
    load();
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const list = answerListChats(document, {}, { ...fakePace(), sleep: () => gate });
    expect(await answerOpenChat(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await list;
  });
});

describe('openChat com verifyRow (sessão 4.1, só o fluxo de envio): o atalho "já aberta" confere a linha', () => {
  const verify = (name: string, extra: object = {}) => ({ name, allowUnread: false, verifyRow: true, ...extra });
  /** A mensagem de erro nunca traz o nome da conversa. */
  const noName = (r: unknown, name = 'Alvo') => expect(JSON.stringify(r)).not.toContain(name);

  it('linha montada lida: opened false, sem clicar nem rolar', async () => {
    const f = fakePage(names(20, { 3: { name: 'Alvo' } }), { header: 'Alvo' });
    expect(await openChat(f.page, fakePace(), verify('Alvo'))).toEqual({ name: 'Alvo', opened: false });
    expect(f.clicks).toEqual([]);
    expect(f.tops).toEqual([]);
  });

  it('linha montada com contagem ou só com a bolinha (mesmo com allowMarked): CHAT_UNREAD, sem clicar nem rolar', async () => {
    for (const [spec, extra] of [[{ name: 'Alvo', unread: 3 }, {}], [{ name: 'Alvo', marked: true }, {}], [{ name: 'Alvo', marked: true }, { allowMarked: true }]] as const) {
      const f = fakePage(names(20, { 3: spec }), { header: 'Alvo' });
      const r = await openChat(f.page, fakePace(), verify('Alvo', extra));
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD', message: expect.stringContaining('nada foi clicado, digitado nem enviado') } });
      noName(r);
      expect(f.clicks).toEqual([]);
      expect(f.tops).toEqual([]);
    }
  });

  it('com allowUnread do pedido, a linha montada não lida passa (unreadRow), como sem verifyRow', async () => {
    const f = fakePage(names(20, { 3: { name: 'Alvo', unread: 2 } }), { header: 'Alvo' });
    expect(await openChat(f.page, fakePace(), verify('Alvo', { allowUnread: true }))).toEqual({ name: 'Alvo', opened: false, unreadRow: true });
    expect(f.clicks).toEqual([]);
  });

  it('linha não montada e lida: procura na lista (sem pesquisa na página), nunca clica e volta a rolagem; opened false', async () => {
    const f = fakePage(names(200, { 40: { name: 'Alvo' } }), { header: 'Alvo', top: 300 });
    expect(await openChat(f.page, fakePace(), verify('Alvo'))).toEqual({ name: 'Alvo', opened: false });
    expect(f.clicks).toEqual([]);
    expect(f.tops.length).toBeGreaterThan(0);
    expect(f.getTop()).toBe(300);
  });

  it('linha não montada e não lida (contagem ou bolinha): CHAT_UNREAD, nunca clica e volta a rolagem', async () => {
    for (const spec of [{ name: 'Alvo', unread: 2 }, { name: 'Alvo', marked: true }]) {
      const f = fakePage(names(200, { 40: spec }), { header: 'Alvo', top: 720 });
      const r = await openChat(f.page, fakePace(), verify('Alvo', { allowMarked: true }));
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
      noName(r);
      expect(f.clicks).toEqual([]);
      expect(f.getTop()).toBe(720);
    }
  });

  it('linha não montada com a aba em segundo plano: falha fechada (CHAT_OPEN_FAILED), sem rolar nem clicar', async () => {
    const f = fakePage(names(200, { 150: { name: 'Alvo' } }), { header: 'Alvo', hidden: true });
    const r = await openChat(f.page, fakePace(), verify('Alvo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('segundo plano') } });
    expect((r as { error: { message: string } }).error.message).toContain('Nada foi clicado, digitado nem enviado');
    noName(r);
    expect(f.clicks).toEqual([]);
    expect(f.tops).toEqual([]);
  });

  it('a linha não está em lugar nenhum da lista: falha fechada (CHAT_OPEN_FAILED), rolagem de volta', async () => {
    const f = fakePage(names(60), { header: 'Alvo' });
    const r = await openChat(f.page, fakePace(), verify('Alvo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('não consegui conferi-la') } });
    noName(r);
    expect(f.clicks).toEqual([]);
    expect(f.getTop()).toBe(0);
  });

  it('homônimas montadas: CHAT_AMBIGUOUS; só uma com o nome escrito de outro jeito: CHAT_AMBIGUOUS também; nunca clica', async () => {
    const twins = fakePage(names(20, { 3: { name: 'Alvo' }, 5: { name: 'Alvo' } }), { header: 'Alvo' });
    expect(await openChat(twins.page, fakePace(), verify('Alvo'))).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    const loose = fakePage(names(20, { 4: { name: 'ALVO' } }), { header: 'Alvo' });
    const r = await openChat(loose.page, fakePace(), verify('Alvo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: expect.stringContaining('Nada foi clicado, digitado nem enviado') } });
    for (const f of [twins, loose]) {
      expect(f.clicks).toEqual([]);
      expect(f.tops).toEqual([]);
    }
  });

  it('sem verifyRow, nada muda: a linha não montada e não lida não é procurada (opened false, sem rolar)', async () => {
    const f = fakePage(names(200, { 150: { name: 'Alvo', unread: 2 } }), { header: 'Alvo' });
    expect(await openChat(f.page, fakePace(), { name: 'Alvo', allowUnread: false, verifyRow: false })).toEqual({ name: 'Alvo', opened: false });
    expect(f.tops).toEqual([]);
    expect(f.clicks).toEqual([]);
  });

  it('com index, verifyRow não muda nada (o atalho só vale sem index)', async () => {
    const f = fakePage(names(20, { 3: { name: 'Alvo' } }), { header: 'Conversa 0' });
    expect(await openChat(f.page, fakePace(), verify('Alvo', { index: 3 }))).toEqual({ name: 'Alvo', opened: true });
    expect(f.clicks).toEqual([3]);
  });
});

describe('sessão 4.5: nome com emoji (o title da lista traz o FE0F, o alt do emoji do cabeçalho não)', () => {
  const LIST = 'Alvo ' + LIST_EMOJI;
  const HEAD = 'Alvo ' + HEADER_EMOJI_ALT;
  const BLUE = 'Alvo \u{1f499}';
  const toHead = (name: string): string => name.replace(/\u{fe0f}/gu, '');

  it('clica na linha e devolve o título do cabeçalho (sem o FE0F) sem esperar o prazo, pedindo com ou sem o FE0F', async () => {
    for (const name of [LIST, HEAD]) {
      const f = fakePage(names(20, { 3: { name: LIST } }), { header: 'Conversa 0', headerOnOpen: toHead });
      const sleeps: number[] = [];
      expect(await openChat(f.page, fakePace(7, sleeps), { name, allowUnread: false })).toEqual({ name: HEAD, opened: true });
      expect(f.clicks).toEqual([3]);
      // A espera achou o título na hora (nenhuma pausa do tamanho da espera).
      expect(sleeps.filter((ms) => ms >= 1_000)).toEqual([]);
    }
  });

  it('já aberta (cabeçalho sem o FE0F, pedido com): opened false, sem clicar; com verifyRow, a linha montada e a não montada conferem', async () => {
    const f = fakePage(names(20, { 3: { name: LIST } }), { header: HEAD });
    expect(await openChat(f.page, fakePace(), { name: LIST, allowUnread: false })).toEqual({ name: HEAD, opened: false });
    expect(await openChat(f.page, fakePace(), { name: LIST, allowUnread: false, verifyRow: true })).toEqual({ name: HEAD, opened: false });
    const far = fakePage(names(200, { 40: { name: LIST } }), { header: HEAD, top: 300 });
    expect(await openChat(far.page, fakePace(), { name: HEAD, allowUnread: false, verifyRow: true })).toEqual({ name: HEAD, opened: false });
    expect(far.getTop()).toBe(300);
    const unread = fakePage(names(20, { 3: { name: LIST, unread: 2 } }), { header: HEAD });
    expect(await openChat(unread.page, fakePace(), { name: LIST, allowUnread: false, verifyRow: true })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    for (const g of [f, far, unread]) expect(g.clicks).toEqual([]);
  });

  it('nomes que só diferem pelo FE0F são homônimas: CHAT_AMBIGUOUS, sem clicar', async () => {
    const twins = fakePage(names(20, { 3: { name: LIST }, 5: { name: HEAD } }), { header: 'Conversa 0' });
    expect(await openChat(twins.page, fakePace(), { name: LIST, allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    const open = fakePage(names(20, { 3: { name: LIST }, 5: { name: HEAD } }), { header: HEAD });
    expect(await openChat(open.page, fakePace(), { name: HEAD, allowUnread: false, verifyRow: true })).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    for (const f of [twins, open]) expect(f.clicks).toEqual([]);
  });

  it('outro emoji continua outro nome: a linha não casa, e um cabeçalho com outro emoji não conta como aberta', async () => {
    const other = fakePage(names(20, { 3: { name: BLUE } }), { header: 'Conversa 0' });
    expect(await openChat(other.page, fakePace(), { name: LIST, allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    expect(other.clicks).toEqual([]);
    const wrongHeader = fakePage(names(20, { 3: { name: LIST } }), { header: 'Conversa 0', headerOnOpen: () => BLUE });
    expect(await openChat(wrongHeader.page, fakePace(), { name: LIST, allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    const shortcut = fakePage(names(20, { 3: { name: LIST } }), { header: BLUE, headerOnOpen: toHead });
    expect(await openChat(shortcut.page, fakePace(), { name: LIST, allowUnread: false })).toEqual({ name: HEAD, opened: true });
    expect(shortcut.clicks).toEqual([3]);
    // Maiúsculas continuam valendo na conferência da linha do verifyRow (só o FE0F deixou de importar).
    const upper = fakePage(names(20, { 3: { name: 'ALVO ' + LIST_EMOJI } }), { header: HEAD });
    expect(await openChat(upper.page, fakePace(), { name: LIST, allowUnread: false, verifyRow: true })).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(upper.clicks).toEqual([]);
  });
});

describe('readHeaderTitle (sessão 4.5)', () => {
  const header = (inner: string): void => {
    document.body.innerHTML = '<div id="main"><header data-testid="conversation-header">' + inner + '</header></div>';
  };

  it('sem title: o texto com os emojis (alt da img, sem o FE0F, como ao vivo); data-plain-text vence o alt', () => {
    header(emojiHeaderTitle('Ana Exemplo'));
    expect(readHeaderTitle(document)).toBe('Ana Exemplo ' + HEADER_EMOJI_ALT);
    header('<span data-testid="conversation-info-header-chat-title" dir="auto">\u{202a}Ana <img alt="x" data-plain-text="' + LIST_EMOJI + '"> Exemplo\u{202c}</span>');
    expect(readHeaderTitle(document)).toBe('Ana ' + LIST_EMOJI + ' Exemplo');
  });

  it('com title, o title; sem texto nem emoji, null', () => {
    header('<span data-testid="conversation-info-header-chat-title" dir="auto" title="Bruno Teste ' + LIST_EMOJI + '">Bruno Teste <img alt="' + HEADER_EMOJI_ALT + '"></span>');
    expect(readHeaderTitle(document)).toBe('Bruno Teste ' + LIST_EMOJI);
    header('<span data-testid="conversation-info-header-chat-title" dir="auto"> <img alt=""> </span>');
    expect(readHeaderTitle(document)).toBeNull();
  });

  it('sem title, uma img sem o texto que o plainText leria (sem alt, alt vazio ou só espaço, data-plain-text vazio): null, nunca o nome sem ela', () => {
    for (const img of [
      '<img>', '<img alt="">', '<img data-plain-text="" alt="' + HEADER_EMOJI_ALT + '">', '<img alt="   ">',
      // Só o seletor de variação (a chatNameKey o tira): o nome sem o emoji casaria com outra conversa.
      '<img alt="\u{fe0f}">', '<img data-plain-text="\u{fe0e}" alt="' + HEADER_EMOJI_ALT + '">', '<img alt="\u{202a}\u{fe0f}\u{202c}">',
    ]) {
      header('<span data-testid="conversation-info-header-chat-title" dir="auto">Alvo ' + img + '</span>');
      expect(readHeaderTitle(document), img).toBeNull();
    }
    // Uma img boa e outra sem texto: null também.
    header('<span data-testid="conversation-info-header-chat-title" dir="auto">Alvo <img alt="' + HEADER_EMOJI_ALT + '"><img></span>');
    expect(readHeaderTitle(document)).toBeNull();
  });
});
