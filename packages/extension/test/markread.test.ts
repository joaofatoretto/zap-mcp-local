import { describe, expect, it } from 'vitest';
import type { ChatListView, ChatRow, Pace } from '../src/chatlist';
import type { MarkUnreadPage } from '../src/chatmenu';
import { HIDDEN_UNCONFIRMED_READ_NOTE, UNFOCUSED_UNCONFIRMED_READ_NOTE } from '../src/chatmenu';
import { markRead, menuSaysRead, pickMarkReadItem } from '../src/markread';
import type { ChatRowHandle } from '../src/openchat';
import markreadSource from '../src/markread.ts?raw';

// Teste manual da sessão 1.4: mark_read tira a marca manual de não lida pelo menu da linha (dados inventados).
function pace(): Pace {
  let now = 0;
  let s = 3;
  return { sleep: async (ms) => { now += ms; }, random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648), now: () => now };
}

type El = { kind: 'button' } | { kind: 'menu'; connected: boolean } | { kind: 'item'; label: string };
const READ_MENU = ['Arquivar conversa', 'Silenciar notificações', 'Fixar conversa', 'Marcar como lida', 'Bloquear', 'Apagar conversa'];

/** items é lido a cada menu aberto (o teste pode trocá-lo entre chamadas); hidden, a cada consulta. */
function fake(state: { unread?: number; marked?: boolean }, o: { items?: string[]; clears?: boolean; hidden?: boolean; focused?: boolean } = {}) {
  const events: string[] = [];
  const row = { ...state };
  let menu: (El & { kind: 'menu' }) | null = null;
  let items: (El & { kind: 'item' })[] = [];
  let hovered = false;
  const read = (): ChatRow => ({ index: 2, item: { name: 'Ana Exemplo', index: 2, time: '10:00', preview: 'oi', ...(row.unread ? { unread: row.unread } : {}), ...(row.marked ? { markedUnread: true as const } : {}) } });
  const handle = (): ChatRowHandle<number> => ({ ...read(), el: 2 });
  const list: ChatListView = { read: () => [handle()], total: () => 5, getTop: () => 0, setTop: () => {}, clientHeight: () => 500, scrollHeight: () => 500 };
  const button: El = { kind: 'button' };
  const page: MarkUnreadPage<number, El> = {
    list, rows: () => [handle()], reread: () => read(), isHidden: () => o.hidden ?? false, bringIntoView: () => false,
    hover: () => { events.push('hover'); hovered = true; return true; },
    unhover: () => { events.push('unhover'); },
    menuButton: () => (hovered ? button : null),
    rightClick: async () => { events.push('right'); return true; },
    async click(el) {
      if (el.kind === 'button') {
        events.push('click:button');
        menu = { kind: 'menu', connected: true };
        items = (o.items ?? READ_MENU).map((label) => ({ kind: 'item', label }));
      } else if (el.kind === 'item') {
        events.push('click:' + el.label);
        if (el.label === 'Marcar como lida' && o.clears !== false) row.marked = false;
        if (menu) menu.connected = false;
      }
    },
    menus: () => (menu && menu.connected ? [menu] : []),
    menuItems: () => items.map((i) => ({ el: i, label: i.label })),
    isConnected: (el) => (el.kind === 'menu' ? el.connected : true),
    hasFocus: () => o.focused ?? true,
    escape: (m) => { events.push('escape'); if (m.kind === 'menu') m.connected = false; return true; },
  };
  return { page, events, row };
}

describe('mark_read (teste manual)', () => {
  it('linha marcada sem contagem: seta, só "Marcar como lida", confere e nenhum Escape depois', async () => {
    const f = fake({ marked: true });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toEqual({ name: 'Ana Exemplo', index: 2, read: true });
    expect(f.events).toEqual(['hover', 'click:button', 'click:Marcar como lida', 'unhover']);
  });
  it('linha com contagem (mensagem de verdade): nada é clicado', async () => {
    const f = fake({ unread: 2 });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.events).toEqual([]);
  });
  it('linha já lida: nenhum menu', async () => {
    const f = fake({});
    expect(await markRead(f.page, pace(), { name: 'Ana Exemplo' })).toMatchObject({ read: true, alreadyRead: true });
    expect(f.events).toEqual([]);
  });
  it('o menu só oferece "Marcar como não lida" (o menu é a fonte da verdade: já está lida): Escape, alreadyRead, nenhum item clicado', async () => {
    const f = fake({ marked: true }, { items: ['Arquivar conversa', 'Marcar como não lida'] });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toEqual({ name: 'Ana Exemplo', index: 2, read: true, alreadyRead: true });
    expect(f.events).toEqual(['hover', 'click:button', 'escape', 'unhover']);
  });
  it('menu sem nenhum dos dois itens: MENU_ITEM_NOT_FOUND, Escape e nenhum item clicado', async () => {
    const f = fake({ marked: true }, { items: ['Arquivar conversa', 'Apagar conversa'] });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(f.events).toEqual(['hover', 'click:button', 'escape', 'unhover']);
  });
  it('aba visível e a linha não fica lida: MARK_READ_FAILED (código próprio), sem Escape depois do clique', async () => {
    const f = fake({ marked: true }, { clears: false });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toMatchObject({ ok: false, error: { code: 'MARK_READ_FAILED', message: expect.stringContaining('Cliquei') } });
    expect(f.events).toEqual(['hover', 'click:button', 'click:Marcar como lida', 'unhover']);
  });
  it('aba escondida e a lista não muda (o WhatsApp só a redesenha com a aba na frente): sucesso NÃO confirmado, um clique só', async () => {
    const f = fake({ marked: true }, { clears: false, hidden: true });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toEqual({ name: 'Ana Exemplo', index: 2, read: true, tabHidden: true, confirmed: false, note: HIDDEN_UNCONFIRMED_READ_NOTE });
    expect(f.events).toEqual(['hover', 'click:button', 'click:Marcar como lida', 'unhover']);
    expect(HIDDEN_UNCONFIRMED_READ_NOTE).toContain('segundo plano');
  });
  it('aba visível e janela SEM FOCO, a linha não fica lida (o WhatsApp só aplica com foco): não confirmado, windowUnfocused, um clique só', async () => {
    const f = fake({ marked: true }, { clears: false, focused: false });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toEqual({ name: 'Ana Exemplo', index: 2, read: true, confirmed: false, windowUnfocused: true, note: UNFOCUSED_UNCONFIRMED_READ_NOTE });
    expect(f.events).toEqual(['hover', 'click:button', 'click:Marcar como lida', 'unhover']);
    expect(UNFOCUSED_UNCONFIRMED_READ_NOTE).toContain('quando o usuário clicar na janela do WhatsApp');
  });
  it('a janela perde o foco logo depois do clique: também não confirmado; com foco o tempo todo, MARK_READ_FAILED como antes', async () => {
    const o: { clears?: boolean; focused?: boolean } = { clears: false, focused: true };
    const f = fake({ marked: true }, o);
    const click = f.page.click.bind(f.page);
    f.page.click = async (el, p) => { await click(el, p); if (el.kind === 'item') o.focused = false; };
    expect(await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 })).toMatchObject({ confirmed: false, windowUnfocused: true });
    const g = fake({ marked: true }, { clears: false, focused: true });
    expect(await markRead(g.page, pace(), { name: 'Ana Exemplo', index: 2 })).toMatchObject({ ok: false, error: { code: 'MARK_READ_FAILED' } });
  });
  it('janela sem foco e a linha fica lida a tempo: confirmado, sem campos novos', async () => {
    const f = fake({ marked: true }, { focused: false });
    expect(await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 })).toEqual({ name: 'Ana Exemplo', index: 2, read: true });
  });
  it('aba escondida (e sem foco): a nota da aba escondida, com tabHidden e windowUnfocused', async () => {
    const f = fake({ marked: true }, { clears: false, hidden: true, focused: false });
    expect(await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 }))
      .toEqual({ name: 'Ana Exemplo', index: 2, read: true, tabHidden: true, confirmed: false, windowUnfocused: true, note: HIDDEN_UNCONFIRMED_READ_NOTE });
  });
  it('aba escondida e a linha fica lida a tempo: confirmado (sem confirmed), com tabHidden', async () => {
    const f = fake({ marked: true }, { hidden: true });
    expect(await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 })).toEqual({ name: 'Ana Exemplo', index: 2, read: true, tabHidden: true });
  });
  it('o menu é a fonte da verdade: depois de um clique não confirmado, a próxima chamada vê "Marcar como não lida" no menu e não clica de novo', async () => {
    const o: { items?: string[]; clears?: boolean; hidden?: boolean } = { clears: false, hidden: true };
    const f = fake({ marked: true }, o);
    expect(await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 })).toMatchObject({ confirmed: false });
    // O clique valeu para o WhatsApp (o menu já oferece o contrário), mas a lista da aba escondida continua com a marca.
    o.items = READ_MENU.map((l) => (l === 'Marcar como lida' ? 'Marcar como não lida' : l));
    expect(f.row.marked).toBe(true);
    const second = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(second).toEqual({ name: 'Ana Exemplo', index: 2, read: true, alreadyRead: true, tabHidden: true });
    expect(f.events.filter((e) => e.startsWith('click:M'))).toEqual(['click:Marcar como lida']);
    expect(f.events.slice(-4)).toEqual(['hover', 'click:button', 'escape', 'unhover']);
  });
  it('só "Marcar como lida" vira alvo; o código não usa os outros rótulos para clicar', () => {
    expect(pickMarkReadItem([{ el: 1, label: 'Marcar como não lida' }, { el: 2, label: 'Apagar conversa' }])).toBeNull();
    expect(pickMarkReadItem([{ el: 1, label: 'Marcar como lida' }])).toEqual({ el: 1, label: 'Marcar como lida' });
    // MARK_UNREAD_LABELS só serve para LER o estado do menu (menuSaysRead): o import e um uso, nunca como alvo de clique.
    expect(markreadSource.match(/MARK_UNREAD_LABELS/g)).toHaveLength(2);
    expect(markreadSource).not.toMatch(/MENU_ITEM_LABELS|MARK_UNREAD_FAILED/);
    expect(menuSaysRead([{ el: 1, label: 'Marcar como não lida' }, { el: 2, label: 'Apagar conversa' }])).toBe(true);
    expect(menuSaysRead([{ el: 1, label: 'Marcar como não lida' }, { el: 2, label: 'Marcar como lida' }])).toBe(false);
    expect(menuSaysRead([{ el: 1, label: 'Apagar conversa' }])).toBe(false);
    expect(markreadSource).not.toMatch(/insertText|dispatchCharKey|'Enter'/);
  });
});
