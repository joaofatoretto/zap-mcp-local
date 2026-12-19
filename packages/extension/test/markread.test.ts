import { describe, expect, it } from 'vitest';
import type { ChatListView, ChatRow, Pace } from '../src/chatlist';
import type { MarkUnreadPage } from '../src/chatmenu';
import { markRead, pickMarkReadItem } from '../src/markread';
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

function fake(state: { unread?: number; marked?: boolean }, o: { items?: string[]; clears?: boolean } = {}) {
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
    list, rows: () => [handle()], reread: () => read(), isHidden: () => false, bringIntoView: () => false,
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
  it('menu sem "Marcar como lida": Escape e nenhum item clicado', async () => {
    const f = fake({ marked: true }, { items: ['Arquivar conversa', 'Marcar como não lida'] });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(f.events).toEqual(['hover', 'click:button', 'escape', 'unhover']);
  });
  it('a linha não fica lida: erro, sem Escape depois do clique', async () => {
    const f = fake({ marked: true }, { clears: false });
    const r = await markRead(f.page, pace(), { name: 'Ana Exemplo', index: 2 });
    expect(r).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(f.events).toEqual(['hover', 'click:button', 'click:Marcar como lida', 'unhover']);
  });
  it('só "Marcar como lida" vira alvo; o código não usa os outros rótulos para clicar', () => {
    expect(pickMarkReadItem([{ el: 1, label: 'Marcar como não lida' }, { el: 2, label: 'Apagar conversa' }])).toBeNull();
    expect(pickMarkReadItem([{ el: 1, label: 'Marcar como lida' }])).toEqual({ el: 1, label: 'Marcar como lida' });
    expect(markreadSource).not.toMatch(/MARK_UNREAD_LABELS|MENU_ITEM_LABELS/);
    expect(markreadSource).not.toMatch(/insertText|dispatchCharKey|'Enter'/);
  });
});
