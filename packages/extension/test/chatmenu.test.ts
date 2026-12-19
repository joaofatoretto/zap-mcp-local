// @vitest-environment jsdom
import { MARK_UNREAD_DEADLINE_MS } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HUMAN_PACE, answerListChats, readChatRow } from '../src/chatlist';
import type { ChatListView, ChatRow, Pace } from '../src/chatlist';
import { HIDDEN_UNCONFIRMED_UNREAD_NOTE, MENU_PACE, answerMarkUnread, answerMenuProbe, markUnread, pickMarkUnreadItem } from '../src/chatmenu';
import type { MarkUnreadPage } from '../src/chatmenu';
import type { ChatRowHandle } from '../src/openchat';
import { CHAT_LIST_SELECTORS, MARK_UNREAD_LABELS, queryAllFirst } from '../src/selectors';
import chatmenuSource from '../src/chatmenu.ts?raw';
import { CONTEXT_BUTTON_HTML, MARKED_UNREAD_BADGE_HTML, ROW_MENU_LABELS, ROW_MENU_LABELS_UNREAD, menuHtml } from './fixtures/chatmenu-2026-12';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

const ROW = 72;
const MARK = 'Marcar como não lida';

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

// ---------------------------------------------------------------------------------------------
// Página falsa (unidade): lista virtualizada como a do openchat.test, mais a seta, os menus e os itens.
// ---------------------------------------------------------------------------------------------

interface Spec { name: string; unread?: number; marked?: boolean }
interface FMenu { kind: 'menu'; id: number; row: number; connected: boolean; items: FItem[] }
interface FItem { kind: 'item'; label: string; menu: FMenu }
interface FButton { kind: 'button'; row: number }
type M = FMenu | FItem | FButton;

interface FakeOptions {
  height?: number;
  top?: number;
  hidden?: boolean | (() => boolean);
  /** A seta aparece com o ponteiro por cima (padrão true). */
  button?: boolean;
  /** O clique na seta (ou o botão direito) abre o menu (padrão true). */
  opens?: boolean;
  /** Itens do menu (padrão: o menu da linha, com "Marcar como lida" se a linha estiver não lida). */
  items?: string[];
  /** O clique em "Marcar como não lida" põe o emblema na linha (padrão true). */
  marks?: boolean;
  /** O menu some sozinho depois do clique num item (padrão true). */
  closesOnClick?: boolean;
  /** O menu some com Escape (padrão true). */
  closesOnEscape?: boolean;
  /** Um menu do próprio usuário já está aberto antes. */
  userMenu?: boolean;
  /** Sem o miolo da linha (hover e botão direito falham). */
  noTarget?: boolean;
  /** Quanto tempo o WhatsApp leva para abrir o menu depois do clique (ms, gasto no relógio do pace). */
  slowMenuMs?: number;
}

function fakeMenuPage(specs: Spec[], o: FakeOptions = {}) {
  const height = o.height ?? 500;
  let top = o.top ?? 0;
  const tops: number[] = [];
  const events: string[] = [];
  /** Saídas do ponteiro: a linha e quantos eventos já tinham saído antes (para conferir que é a última coisa). */
  const unhovers: { row: number; after: number }[] = [];
  const n = specs.length;
  const hovered = new Set<number>();
  const buttons = new Map<number, FButton>();
  const menus: FMenu[] = [];
  let ids = 0;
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
  const mount = (row: number): void => {
    const s = specs[row]!;
    const labels = o.items ?? (s.unread || s.marked ? [...ROW_MENU_LABELS_UNREAD] : [...ROW_MENU_LABELS]);
    const menu: FMenu = { kind: 'menu', id: ++ids, row, connected: true, items: [] };
    menu.items = labels.map((label) => ({ kind: 'item', label, menu }));
    menus.push(menu);
  };
  if (o.userMenu) {
    mount(0);
    menus[0]!.row = -1;
  }
  const page: MarkUnreadPage<number, M> = {
    list,
    rows: mounted,
    reread: (row) => (mounted().some((r) => r.el === row.el) ? item(row.el) : null),
    isHidden: () => (typeof o.hidden === 'function' ? o.hidden() : o.hidden ?? false),
    bringIntoView: () => false,
    hover(row) {
      if (o.noTarget) return false;
      events.push('hover:' + row.el);
      hovered.add(row.el);
      return true;
    },
    unhover(row) {
      unhovers.push({ row: row.el, after: events.length });
    },
    menuButton(row) {
      if (o.button === false || !hovered.has(row.el)) return null;
      if (!buttons.has(row.el)) buttons.set(row.el, { kind: 'button', row: row.el });
      return buttons.get(row.el)!;
    },
    async rightClick(row, pace) {
      if (o.noTarget) return false;
      events.push('right:' + row.el);
      if (o.slowMenuMs) await pace.sleep(o.slowMenuMs);
      if (o.opens !== false) mount(row.el);
      return true;
    },
    async click(el, pace) {
      if (el.kind === 'button') {
        events.push('button:' + el.row);
        if (o.slowMenuMs) await pace.sleep(o.slowMenuMs);
        if (o.opens !== false) mount(el.row);
      } else if (el.kind === 'item') {
        events.push('item:' + el.label);
        if (el.label === MARK && o.marks !== false) specs[el.menu.row]!.marked = true;
        if (o.closesOnClick !== false) el.menu.connected = false;
      } else {
        events.push('click-menu');
      }
    },
    menus: () => menus.filter((m) => m.connected),
    menuItems: (menu) => (menu.kind === 'menu' ? menu.items.map((i) => ({ el: i as M, label: i.label })) : []),
    isConnected: (el) => (el.kind === 'menu' ? el.connected : el.kind === 'item' ? el.menu.connected : true),
    escape(menu) {
      if (menu.kind !== 'menu' || !menu.connected) {
        events.push('escape-dead');
        return false;
      }
      events.push('escape:' + (menu.row === -1 ? 'user' : 'ours'));
      if (o.closesOnEscape !== false) menu.connected = false;
      return true;
    },
  };
  return { page, events, unhovers, tops, getTop: () => top, specs, menus };
}

const names = (n: number, over: Record<number, Spec> = {}): Spec[] => Array.from({ length: n }, (_, i) => over[i] ?? { name: 'Conversa ' + i });

/** Invariantes que valem em todo teste: só o item "Marcar como não lida" é clicado; Escape só em menu nosso e aberto. */
function expectInvariants(events: string[]): void {
  for (const e of events) {
    if (e.startsWith('item:')) expect(e).toBe('item:' + MARK);
    expect(e).not.toBe('escape-dead');
    expect(e).not.toBe('escape:user');
    expect(e).not.toBe('click-menu');
  }
  expect(events.filter((e) => e.startsWith('item:')).length).toBeLessThanOrEqual(1);
}

describe('markUnread (página falsa)', () => {
  it('pela seta do menu: passa o ponteiro, clica na seta e no item, e confere o emblema', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }));
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toEqual({ name: 'Alvo', index: 5, markedUnread: true });
    expect(f.events).toEqual(['hover:5', 'button:5', 'item:' + MARK]);
    expect(f.specs[5]!.marked).toBe(true);
    expectInvariants(f.events);
  });

  it('já não lida (contagem ou marcada): nenhum clique, nenhum menu', async () => {
    for (const spec of [{ name: 'Alvo', unread: 3 }, { name: 'Alvo', marked: true }]) {
      const f = fakeMenuPage(names(30, { 5: spec }));
      expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toEqual({ name: 'Alvo', index: 5, markedUnread: true, alreadyUnread: true });
      expect(f.events).toEqual([]);
    }
  });

  it('o menu mostra "Marcar como lida": fecha com Escape e devolve alreadyUnread, sem clicar em item', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { items: [...ROW_MENU_LABELS_UNREAD] });
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ markedUnread: true, alreadyUnread: true });
    expect(f.events).toEqual(['hover:5', 'button:5', 'escape:ours']);
    expectInvariants(f.events);
  });

  it('o menu não tem o item (ou tem dois): MENU_ITEM_NOT_FOUND, só Escape', async () => {
    for (const items of [ROW_MENU_LABELS.filter((l) => l !== MARK), [MARK, 'Arquivar conversa', MARK], []]) {
      const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { items });
      expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
      expect(f.events).toEqual(['hover:5', 'button:5', 'escape:ours']);
      expect(f.menus.every((m) => !m.connected)).toBe(true);
    }
  });

  it('o menu nunca abre: MARK_UNREAD_FAILED, sem Escape e sem clicar em item', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { opens: false });
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('não abriu') } });
    expect(f.events).toEqual(['hover:5', 'button:5']);
  });

  it('um menu do usuário já aberto não conta como o nosso e nunca recebe Escape', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { userMenu: true, opens: false });
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(f.events).toEqual(['hover:5', 'button:5']);
    expect(f.menus[0]!.connected).toBe(true);
    const g = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { userMenu: true });
    expect(await markUnread(g.page, fakePace(), { name: 'Alvo' })).toMatchObject({ markedUnread: true });
    expectInvariants(g.events);
  });

  it('sem a seta: clica com o botão direito na linha (nunca com o esquerdo)', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { button: false });
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toEqual({ name: 'Alvo', index: 5, markedUnread: true });
    expect(f.events).toEqual(['hover:5', 'right:5', 'item:' + MARK]);
  });

  it('sem o miolo da linha: erro sem clicar em nada', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { noTarget: true });
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(f.events).toEqual([]);
  });

  it('a linha muda antes do clique no item: Escape e erro, sem clicar', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }));
    const reread = f.page.reread;
    f.page.reread = (row) => {
      const r = reread(row);
      // Depois que o menu abriu, a linha "desce" uma posição (chegou mensagem em outra conversa).
      return r && f.menus.length > 0 ? { ...r, index: (r.index ?? 0) + 1 } : r;
    };
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('mudou') } });
    expect(f.events).toEqual(['hover:5', 'button:5', 'escape:ours']);
  });

  it('a linha muda antes de abrir o menu: erro sem passar o ponteiro', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }));
    f.page.reread = () => null;
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(f.events).toEqual([]);
  });

  it('chega mensagem com o menu aberto (a linha fica não lida): Escape e alreadyUnread, sem clicar no item', async () => {
    const specs = names(30, { 5: { name: 'Alvo' } });
    const f = fakeMenuPage(specs);
    const reread = f.page.reread;
    f.page.reread = (row) => {
      if (f.menus.length > 0) specs[5] = { name: 'Alvo', unread: 1 };
      return reread(row);
    };
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ markedUnread: true, alreadyUnread: true });
    expect(f.events).toEqual(['hover:5', 'button:5', 'escape:ours']);
  });

  it('o menu fecha sozinho antes do clique: erro sem clicar e sem Escape', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }));
    const items = f.page.menuItems;
    f.page.menuItems = (menu) => {
      const out = items(menu);
      if (menu.kind === 'menu') menu.connected = false;
      return out;
    };
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('fechou') } });
    expect(f.events).toEqual(['hover:5', 'button:5']);
  });

  it('o emblema não aparece depois do clique: MARK_UNREAD_FAILED dizendo que clicou', async () => {
    const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { marks: false });
    const pace = fakePace();
    const r = await markUnread(f.page, pace, { name: 'Alvo' });
    expect(r).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('emblema') } });
    expect(f.events).toEqual(['hover:5', 'button:5', 'item:' + MARK]);
    expectInvariants(f.events);
  });

  it('o menu continua na página depois do clique: só espera ele sumir; nunca manda Escape depois do clique no item', async () => {
    for (const o of [{ closesOnClick: false }, { closesOnClick: false, closesOnEscape: false }]) {
      const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), o);
      const sleeps: number[] = [];
      expect(await markUnread(f.page, fakePace(7, sleeps), { name: 'Alvo' })).toEqual({ name: 'Alvo', index: 5, markedUnread: true });
      expect(f.events).toEqual(['hover:5', 'button:5', 'item:' + MARK]);
      expect(f.menus.at(-1)!.connected).toBe(true);
      // Esperou o menu sumir (até closeWaitMs) antes de desistir dele.
      expect(sleeps.filter((s) => s === MENU_PACE.pollMs).length).toBeGreaterThanOrEqual(MENU_PACE.closeWaitMs / MENU_PACE.pollMs);
    }
    // Mesmo quando o emblema não aparece: nada de Escape depois do clique.
    const g = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { closesOnClick: false, marks: false });
    expect(await markUnread(g.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(g.events).toEqual(['hover:5', 'button:5', 'item:' + MARK]);
  });

  it('o ponteiro sai de cima da linha no fim (sucesso ou falha), depois de todo o resto; sem hover, sem unhover', async () => {
    const cases: [FakeOptions, boolean][] = [[{}, true], [{ opens: false }, false], [{ items: [] }, false], [{ marks: false }, false], [{ button: false }, true]];
    for (const [o, ok] of cases) {
      const f = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), o);
      const r = await markUnread(f.page, fakePace(), { name: 'Alvo' });
      expect('ok' in r, JSON.stringify(o)).toBe(!ok);
      expect(f.unhovers, JSON.stringify(o)).toEqual([{ row: 5, after: f.events.length }]);
    }
    for (const spec of [{ name: 'Alvo', unread: 2 }]) {
      const f = fakeMenuPage(names(30, { 5: spec }));
      await markUnread(f.page, fakePace(), { name: 'Alvo' });
      expect(f.unhovers).toEqual([]);
    }
    const g = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { noTarget: true });
    await markUnread(g.page, fakePace(), { name: 'Alvo' });
    expect(g.unhovers).toEqual([]);
  });

  it('aba escondida: só as linhas montadas, sem rolar; montada é marcada com tabHidden', async () => {
    const f = fakeMenuPage(names(200), { hidden: true });
    expect(await markUnread(f.page, fakePace(), { name: 'Conversa 150' }))
      .toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('segundo plano') } });
    expect(f.tops).toEqual([]);
    expect(f.events).toEqual([]);
    const sleeps: number[] = [];
    expect(await markUnread(f.page, fakePace(7, sleeps), { name: 'Conversa 2' })).toEqual({ name: 'Conversa 2', index: 2, markedUnread: true, tabHidden: true });
    expect(f.events).toEqual(['hover:2', 'button:2', 'item:' + MARK]);
    // Sem as pausas de olhar (numa aba escondida cada pausa vira 1 s ou mais): só as conferências.
    expect(sleeps.every((s) => s === MENU_PACE.pollMs)).toBe(true);
  });

  it('aba escondida e o emblema não aparece (o WhatsApp só redesenha a lista com a aba na frente): sucesso NÃO confirmado, um clique só', async () => {
    const f = fakeMenuPage(names(30, { 2: { name: 'Alvo' } }), { hidden: true, marks: false });
    const r = await markUnread(f.page, fakePace(), { name: 'Alvo' });
    expect(r).toEqual({ name: 'Alvo', index: 2, markedUnread: true, tabHidden: true, confirmed: false, note: HIDDEN_UNCONFIRMED_UNREAD_NOTE });
    expect(f.events).toEqual(['hover:2', 'button:2', 'item:' + MARK]);
    expect(HIDDEN_UNCONFIRMED_UNREAD_NOTE).toContain('segundo plano');
    expect(HIDDEN_UNCONFIRMED_UNREAD_NOTE).toContain('Não cliquei de novo');
    expectInvariants(f.events);
  });

  it('a aba vai para segundo plano logo depois do clique: também não confirmado (nunca falha nem clica de novo)', async () => {
    let clicked = false;
    const f = fakeMenuPage(names(30, { 2: { name: 'Alvo' } }), { hidden: () => clicked, marks: false });
    const click = f.page.click.bind(f.page);
    f.page.click = async (el, pace) => { await click(el, pace); if (el.kind === 'item') clicked = true; };
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ markedUnread: true, confirmed: false, tabHidden: true });
    expect(f.events.filter((e) => e.startsWith('item:'))).toHaveLength(1);
  });

  it('o mark_unread não depende do foco da janela (medido em 2026-12-19: confirmado em 1,7 s com a janela sem foco): o código nem pergunta', async () => {
    const f = fakeMenuPage(names(30, { 2: { name: 'Alvo' } }));
    let asked = 0;
    f.page.hasFocus = () => { asked++; return false; };
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toEqual({ name: 'Alvo', index: 2, markedUnread: true });
    const g = fakeMenuPage(names(30, { 2: { name: 'Alvo' } }), { marks: false });
    g.page.hasFocus = () => { asked++; return false; };
    expect(await markUnread(g.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(asked).toBe(0);
  });

  it('aba visível e o emblema não aparece: continua MARK_UNREAD_FAILED (sem confirmed, sem tabHidden)', async () => {
    const f = fakeMenuPage(names(30, { 2: { name: 'Alvo' } }), { marks: false });
    const r = await markUnread(f.page, fakePace(), { name: 'Alvo' });
    expect(r).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(r).not.toHaveProperty('confirmed');
  });

  it('o menu é a fonte da verdade: depois de um clique não confirmado, a próxima chamada vê "Marcar como lida" e não desfaz a marca', async () => {
    const o: FakeOptions = { hidden: true, marks: false };
    const f = fakeMenuPage(names(30, { 2: { name: 'Alvo' } }), o);
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ confirmed: false });
    // Para o WhatsApp a conversa já está não lida (o menu oferece "Marcar como lida"), mas a lista da aba escondida continua velha.
    o.items = [...ROW_MENU_LABELS_UNREAD];
    expect(f.specs[2]!.marked).toBeUndefined();
    const second = await markUnread(f.page, fakePace(), { name: 'Alvo' });
    expect(second).toEqual({ name: 'Alvo', index: 2, markedUnread: true, alreadyUnread: true, tabHidden: true });
    expect(f.events).toEqual(['hover:2', 'button:2', 'item:' + MARK, 'hover:2', 'button:2', 'escape:ours']);
    expectInvariants(f.events);
  });

  it('homônimas: sem index é CHAT_AMBIGUOUS (sem clicar); com index marca a certa', async () => {
    const f = fakeMenuPage(names(30, { 2: { name: 'Ana' }, 5: { name: 'Ana' } }));
    expect(await markUnread(f.page, fakePace(), { name: 'Ana' })).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: expect.stringContaining('2, 5') } });
    expect(f.events).toEqual([]);
    expect(await markUnread(f.page, fakePace(), { name: 'Ana', index: 5 })).toEqual({ name: 'Ana', index: 5, markedUnread: true });
    expect(f.events).toEqual(['hover:5', 'button:5', 'item:' + MARK]);
    expect(f.specs[2]!.marked).toBeUndefined();
  });

  it('com index: rola até a posição e nunca marca a homônima de cima; sem chegar a ela, CHAT_NOT_FOUND', async () => {
    const f = fakeMenuPage(names(200, { 2: { name: 'Ana' }, 35: { name: 'Ana' } }));
    expect(await markUnread(f.page, fakePace(), { name: 'Ana', index: 35 })).toMatchObject({ index: 35, markedUnread: true });
    expect(f.specs[2]!.marked).toBeUndefined();
    const g = fakeMenuPage(names(400, { 2: { name: 'Ana' }, 390: { name: 'Ana' } }));
    expect(await markUnread(g.page, fakePace(), { name: 'Ana', index: 390, budgetMs: 3000 })).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    expect(g.events).toEqual([]);
  });

  it('a rolagem da lista volta para onde estava, no sucesso e na falha', async () => {
    const f = fakeMenuPage(names(200, { 35: { name: 'Alvo' } }), { top: 300 });
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo' })).toMatchObject({ markedUnread: true });
    expect(f.tops[0]).toBe(0);
    expect(f.getTop()).toBe(300);
    for (const o of [{ opens: false }, { marks: false }, { items: [] as string[] }]) {
      const g = fakeMenuPage(names(200, { 35: { name: 'Alvo' } }), { top: 300, ...o });
      expect(await markUnread(g.page, fakePace(), { name: 'Alvo' })).toMatchObject({ ok: false });
      expect(g.getTop()).toBe(300);
    }
    const h = fakeMenuPage(names(60), { top: 400 });
    expect(await markUnread(h.page, fakePace(), { name: 'Ninguém' })).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    expect(h.getTop()).toBe(400);
  });

  it('prazo: sem tempo para o menu, nada é clicado; sem tempo para o item, fecha o menu sem clicar', async () => {
    const f = fakeMenuPage(names(200, { 35: { name: 'Alvo' } }));
    expect(await markUnread(f.page, fakePace(), { name: 'Alvo', deadlineMs: 6000 }))
      .toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('nada foi clicado') } });
    expect(f.events).toEqual([]);
    const g = fakeMenuPage(names(30, { 5: { name: 'Alvo' } }), { slowMenuMs: 23_000 });
    expect(await markUnread(g.page, fakePace(), { name: 'Alvo' }))
      .toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('antes do clique no item') } });
    expect(g.events).toEqual(['hover:5', 'button:5', 'escape:ours']);
  });

  it('prazo: o mark_unread inteiro termina dentro dos 25 s (mais a volta da rolagem), mesmo com tudo demorando', async () => {
    let clicked = 0;
    // A linha 44 só é achada perto do fim da busca de 15 s nesta lista (o pior caso para o resto do prazo).
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      for (const o of [{ marks: false }, { marks: false, closesOnClick: false, closesOnEscape: false }, { slowMenuMs: 6_000, marks: false }, { slowMenuMs: 9_000 }]) {
        const f = fakeMenuPage(names(2000, { 44: { name: 'Alvo' } }), { top: 500, ...o });
        const pace = fakePace(seed);
        await markUnread(f.page, pace, { name: 'Alvo' });
        expect(pace.now()).toBeLessThanOrEqual(MARK_UNREAD_DEADLINE_MS + HUMAN_PACE.restorePauseMs[1]);
        expect(f.getTop()).toBe(500);
        expectInvariants(f.events);
        if (f.events.includes('item:' + MARK)) clicked++;
      }
    }
    expect(clicked).toBeGreaterThan(8);
  });
});

describe('pickMarkUnreadItem', () => {
  const items = (labels: string[]) => labels.map((label, i) => ({ el: i, label }));
  it('só o rótulo "Marcar como não lida" (pt-BR ou en) vira alvo', () => {
    expect(pickMarkUnreadItem(items([...ROW_MENU_LABELS]))).toEqual({ item: { el: 3, label: MARK } });
    expect(pickMarkUnreadItem(items(['Archive chat', 'Mark as unread']))).toEqual({ item: { el: 1, label: 'Mark as unread' } });
    expect(pickMarkUnreadItem(items([...ROW_MENU_LABELS_UNREAD]))).toEqual({ already: true });
    expect(pickMarkUnreadItem(items(['Mark as read']))).toEqual({ already: true });
    expect(pickMarkUnreadItem(items(['Arquivar conversa', 'Apagar conversa']))).toEqual({ missing: 0 });
    expect(pickMarkUnreadItem(items([MARK, MARK]))).toEqual({ missing: 2 });
    expect(pickMarkUnreadItem(items(['Marcar como não lida agora', 'marcar como não lida']))).toEqual({ missing: 0 });
    for (const l of MARK_UNREAD_LABELS) expect(pickMarkUnreadItem(items([l]))).toEqual({ item: { el: 0, label: l } });
  });
});

// ---------------------------------------------------------------------------------------------
// Fixture (jsdom): um WhatsApp falso reage aos eventos como o de verdade (docs/dom-map.md, "Menu da conversa").
// ---------------------------------------------------------------------------------------------

interface FakeWhatsAppOptions {
  /** O ponteiro por cima da linha monta a seta (padrão true). */
  button?: boolean;
  /** A seta / o botão direito abrem o menu (padrão true). */
  opens?: boolean;
  /** "Marcar como não lida" põe o emblema na linha (padrão true). */
  marks?: boolean;
  /** O menu some depois do clique num item (padrão true). */
  closesOnClick?: boolean;
  labels?: readonly string[];
}

let dispose: (() => void) | null = null;

/** Instala o WhatsApp falso; devolve o registro do que a página "viu", na ordem. */
function installFakeWhatsApp(o: FakeWhatsAppOptions = {}): string[] {
  const log: string[] = [];
  const ac = new AbortController();
  const opt = { capture: true, signal: ac.signal };
  const titleOf = (row: Element | null): string => row?.querySelector('[data-testid="cell-frame-title"] span[title]')?.getAttribute('title') ?? '?';
  let menuRow: Element | null = null;
  const closeMenu = (): void => {
    document.querySelectorAll('[data-fake-layer]').forEach((l) => l.remove());
  };
  const openMenu = (row: Element): void => {
    const unread = readChatRow(row);
    const labels = o.labels ?? (unread && (unread.item.unread || unread.item.markedUnread) ? ROW_MENU_LABELS_UNREAD : ROW_MENU_LABELS);
    const layer = document.createElement('div');
    layer.setAttribute('data-fake-layer', '');
    layer.innerHTML = menuHtml(labels);
    document.querySelector('#app')!.appendChild(layer);
    (layer.querySelector('[role="menuitem"]') as HTMLElement | null)?.focus();
    menuRow = row;
  };
  document.addEventListener('mouseover', (e) => {
    const t = e.target as Element;
    const cell = t.closest('[data-testid="cell-frame-container"]');
    if (!cell) return;
    if (t === cell) log.push('hover:' + titleOf(cell.closest('[role="row"]')));
    const slot = cell.querySelector('[role="gridcell"][aria-colindex="1"] > span:nth-child(3)');
    if (o.button !== false && slot && !slot.querySelector('[data-testid="context-btn"]')) slot.innerHTML = CONTEXT_BUTTON_HTML;
  }, opt);
  document.addEventListener('mouseout', (e) => {
    const t = e.target as Element;
    if (t.matches('[data-testid="cell-frame-container"]')) log.push('unhover:' + titleOf(t.closest('[role="row"]')));
  }, opt);
  // Só as saídas do ponteiro (pointerout/leave, mouseout/leave) podem vir depois do clique no item; qualquer outro evento é registrado.
  for (const type of ['pointerout', 'pointerleave', 'mouseleave']) {
    document.addEventListener(type, (e) => {
      if ((e.target as Element).matches?.('[data-testid="cell-frame-container"]')) log.push(type);
    }, opt);
  }
  document.addEventListener('click', (e) => {
    const t = e.target as Element;
    const btn = t.closest('[data-testid="context-btn"]');
    if (btn) {
      log.push('button:' + titleOf(btn.closest('[role="row"]')));
      if (o.opens !== false) openMenu(btn.closest('[role="row"]')!);
      return;
    }
    const item = t.closest('[role="menuitem"]');
    if (item) {
      const label = item.getAttribute('aria-label') ?? '';
      log.push('item:' + label);
      if (label === MARK && o.marks !== false && menuRow) {
        menuRow.querySelector('[role="gridcell"][aria-colindex="1"] > span:first-child')!.insertAdjacentHTML('beforeend', MARKED_UNREAD_BADGE_HTML);
      }
      if (o.closesOnClick !== false) closeMenu();
      return;
    }
    // Clique em qualquer outro lugar (a linha abriria a conversa).
    log.push('click:' + (t.closest('[role="row"]') ? 'row' : t.localName));
  }, opt);
  document.addEventListener('contextmenu', (e) => {
    const cell = (e.target as Element).closest('[data-testid="cell-frame-container"]');
    if (!cell) return;
    e.preventDefault();
    const row = cell.closest('[role="row"]')!;
    log.push('contextmenu:' + titleOf(row));
    if (o.opens !== false) openMenu(row);
  }, opt);
  document.addEventListener('keydown', (e) => {
    const t = e.target as Element;
    if (e.key !== 'Escape') {
      log.push('key:' + e.key);
      return;
    }
    if (t.closest('[role="menu"]')) {
      log.push('escape');
      closeMenu();
    } else log.push('escape-outside');
  }, opt);
  // Um clique com o botão esquerdo na linha (abrir a conversa) fica registrado como click:row; pointerdown com o esquerdo também.
  document.addEventListener('mousedown', (e) => {
    if ((e as MouseEvent).button === 0 && (e.target as Element).closest('[role="row"]') && !(e.target as Element).closest('[data-testid="context-btn"]')) log.push('leftdown:row');
  }, opt);
  dispose = () => ac.abort();
  return log;
}

const rowOf = (title: string): Element =>
  queryAllFirst(document, CHAT_LIST_SELECTORS.row).find((r) => readChatRow(r)?.item.name === title)!;

/** Nada fora do roteiro: nenhum clique na linha, nenhuma tecla além do Escape dentro do menu, nenhum outro item. */
function expectClean(log: string[]): void {
  for (const e of log) {
    expect(e).not.toMatch(/^(click:|leftdown:|key:|escape-outside)/);
    if (e.startsWith('item:')) expect(e).toBe('item:' + MARK);
  }
}

describe('answerMarkUnread (fixture com o WhatsApp falso)', () => {
  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
  });
  afterEach(() => {
    dispose?.();
    dispose = null;
  });

  it('ordem dos cliques: ponteiro na linha, seta do menu, "Marcar como não lida"; o emblema aparece e o menu some', async () => {
    const log = installFakeWhatsApp();
    expect(readChatRow(rowOf('Bruno Teste'))?.item.markedUnread).toBeUndefined();
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toEqual({ name: 'Bruno Teste', index: 1, markedUnread: true });
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'item:' + MARK, 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
    expect(readChatRow(rowOf('Bruno Teste'))?.item.markedUnread).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // A conversa aberta não mudou (ninguém clicou numa linha).
    expect(document.querySelector('[data-testid="conversation-info-header-chat-title"]')?.textContent).toBe('Ana Exemplo');
    expectClean(log);
  });

  it('o menu é montado fora da lista, sob #app, e só o item certo é clicado; menu que fica não recebe Escape', async () => {
    const log = installFakeWhatsApp({ closesOnClick: false });
    let menuParent: Element | null = null;
    document.addEventListener('click', () => { menuParent ??= document.querySelector('[role="menu"]')?.closest('#app > *') ?? null; }, { once: false });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ markedUnread: true });
    expect(menuParent).not.toBeNull();
    expect(document.querySelector('#pane-side [role="menu"]')).toBeNull();
    // O menu continuou na página depois do clique: nenhum Escape depois do clique no item (só a saída do ponteiro).
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'item:' + MARK, 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expectClean(log);
  });

  it('já não lida: nenhum evento sai', async () => {
    const log = installFakeWhatsApp();
    for (const name of ['Diego Fictício', 'Carla Modelo']) {
      expect(await answerMarkUnread(document, { name }, fakePace())).toMatchObject({ markedUnread: true, alreadyUnread: true });
    }
    expect(log).toEqual([]);
  });

  it('sem a seta do menu: botão direito na linha (contextmenu), sem clique esquerdo nela', async () => {
    const log = installFakeWhatsApp({ button: false });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ markedUnread: true });
    expect(log).toEqual(['hover:Bruno Teste', 'contextmenu:Bruno Teste', 'item:' + MARK, 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
    expectClean(log);
  });

  it('menu sem o item: Escape dentro do menu, MENU_ITEM_NOT_FOUND', async () => {
    const log = installFakeWhatsApp({ labels: ROW_MENU_LABELS.filter((l) => l !== MARK) });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'escape', 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('o menu mostra "Marcar como lida": Escape e alreadyUnread', async () => {
    const log = installFakeWhatsApp({ labels: ROW_MENU_LABELS_UNREAD });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ alreadyUnread: true });
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'escape', 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
  });

  it('o menu nunca abre: erro, sem Escape (não há menu) e sem clicar em item', async () => {
    const log = installFakeWhatsApp({ opens: false });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
  });

  it('o emblema não aparece: erro dizendo que clicou', async () => {
    const log = installFakeWhatsApp({ marks: false });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace()))
      .toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED', message: expect.stringContaining('Cliquei') } });
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'item:' + MARK, 'pointerout', 'pointerleave', 'unhover:Bruno Teste', 'mouseleave']);
  });

  it('erros: parâmetros inválidos e lista ausente', async () => {
    installFakeWhatsApp();
    expect(await answerMarkUnread(document, {}, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerMarkUnread(document, { name: 'Ana', extra: 1 }, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerMarkUnread(document, { name: 'x'.repeat(201) }, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.body.innerHTML = '<div id="app"></div>';
    expect(await answerMarkUnread(document, { name: 'Ana' }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
  });

  it('uma operação por aba: mark_unread no meio de um list_chats devolve BUSY', async () => {
    const log = installFakeWhatsApp();
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const list = answerListChats(document, {}, { ...fakePace(), sleep: () => gate });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace())).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await list;
    expect(log).toEqual([]);
  });

  it('menu_probe continua funcionando: abre pela seta, lista os rótulos, fecha com Escape e não clica em item', async () => {
    const log = installFakeWhatsApp();
    const r = await answerMenuProbe(document, { target: 'row', name: 'Bruno Teste' }, fakePace());
    expect(r).toMatchObject({ target: 'row', via: 'button', closed: true, headerSame: true });
    const labels = 'known' in r ? r.known.map((k) => k.label) : [];
    expect(labels).toContain(MARK);
    expect(log).toEqual(['hover:Bruno Teste', 'button:Bruno Teste', 'escape']);
    expect(readChatRow(rowOf('Bruno Teste'))?.item.markedUnread).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte: o que o chatmenu.ts nunca faz.
// ---------------------------------------------------------------------------------------------

describe('código-fonte do chatmenu.ts', () => {
  const code = chatmenuSource;
  const lines = code.split('\n');
  const markSection = code.slice(code.indexOf('// mark_unread'));
  const markFn = code.slice(code.indexOf('export async function markUnread'), code.indexOf('function itemLabel'));

  it('no mark_unread, só dois cliques de botão esquerdo: a seta do menu e o item achado por MARK_UNREAD_LABELS', () => {
    expect([...markFn.matchAll(/page\.click\(([^,)]+)/g)].map((m) => m[1])).toEqual(['button', 'target.el']);
    expect(markFn).toContain('const target = pick.item;');
    expect(markFn).toContain('const pick = pickMarkUnreadItem(page.menuItems(menu));');
    expect(code).toMatch(/const hits = items\.filter\(\(i\) => MARK_UNREAD_LABELS\.has\(i\.label\)\);/);
    // A função de marcar não chama os eventos diretamente: tudo passa pela página.
    for (const fn of ['humanClick(', 'humanRightClick(', 'humanHover(', 'pressEscape(', 'dispatchEvent(']) expect(markFn, fn).not.toContain(fn);
  });

  it('os outros conjuntos de rótulos nunca escolhem o que clicar', () => {
    const readLines = lines.filter((l) => l.includes('MARK_READ_LABELS'));
    expect(readLines).toHaveLength(2); // o import e o "já está não lida"
    for (const l of readLines) expect(l).not.toMatch(/click|target|\{ item/i);
    expect(readLines[1]).toMatch(/MARK_READ_LABELS\.has\(i\.label\)\)\) return \{ already: true \};$/);
    // MENU_ITEM_LABELS só no import e na sonda (knownLabels, que só lê).
    const probe = code.slice(code.indexOf('function knownLabels'), code.indexOf('export async function menuProbe'));
    const outside = code.replace(probe, '').split('\n').filter((l) => l.includes('MENU_ITEM_LABELS'));
    expect(outside).toHaveLength(1);
    expect(outside[0]).toMatch(/^\s*CHAT_LIST_SELECTORS, CHAT_MENU_SELECTORS, MARK_READ_LABELS, MARK_UNREAD_LABELS, MENU_ITEM_LABELS/);
    expect(probe).not.toMatch(/click|dispatchEvent/i);
  });

  it('Escape só sai de pressEscape, e no mark_unread só dentro de um [role=menu] na página', () => {
    expect(code.match(/new K\(/g)).toHaveLength(2); // keydown e keyup do Escape
    expect(code.match(/'keydown'/g)).toHaveLength(1);
    expect(code).toMatch(/key: 'Escape'/);
    expect(code.match(/pressEscape\(/g)).toHaveLength(3); // a definição, a sonda e a página do mark_unread
    expect(markSection).toMatch(/if \(!isOpenMenu\(menu\)\) return false;[\s\S]{0,400}pressEscape\(target\);/);
    expect(markFn).toMatch(/if \(page\.isConnected\(menu\) && page\.escape\(menu\)\)/);
    expect(markFn.match(/page\.escape\(/g)).toHaveLength(1);
    // Depois do clique no item, nada de Escape (nem pelo close): só a espera do menu sumir.
    const afterClick = markFn.slice(markFn.indexOf('await page.click(target.el, pace);'));
    expect(afterClick.replace(/\/\/.*$/gm, '')).not.toMatch(/escape|close\(|pressEscape/i);
    expect(afterClick).toContain('await waitFor(() => (page.isConnected(menu) ? null : true), left(MENU_PACE.closeWaitMs), pace);');
  });

  it('a saída do ponteiro (humanUnhover) só manda pointerout, pointerleave, mouseout e mouseleave', () => {
    const fn = code.slice(code.indexOf('export function humanUnhover'), code.indexOf('/** Clique com o botão direito'));
    expect([...fn.matchAll(/new [PM]\('([a-z]+)'/g)].map((m) => m[1])).toEqual(['pointerout', 'pointerleave', 'mouseout', 'mouseleave']);
    expect(fn.match(/dispatchEvent\(/g)).toHaveLength(4);
    expect(fn).not.toMatch(/click|down|up|button|buttons/);
  });

  it('nunca digita, nunca usa partes internas do WhatsApp nem .click() nativo; o mark_unread não escreve seletores', () => {
    expect(code).not.toMatch(/execCommand|insertText|keypress|['"`]Enter['"`]|submit/);
    expect(code).not.toMatch(/\.click\(\)/);
    expect(code).not.toMatch(/window\.Store|webpack|wa-js|__reactProps|__reactFiber/i);
    expect(markSection).not.toMatch(/querySelector|closest\(|['"`]\[|['"`]#/);
  });
});
