// @vitest-environment jsdom
import { QUOTE_MESSAGE_DEADLINE_MS } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { answerTypeDraft } from '../src/draft';
import type { Quoted, RawMessage } from '../src/messages';
import {
  MIN_TIME_TO_CLICK_REPLY_MS, QUOTE_PACE, answerCancelQuote, answerQuoteMessage, cancelQuote, closeOpenedMenus, matchQuote, pickReplyItem,
  domQuotePage, quoteKey, quoteMessage, readPendingQuote,
} from '../src/quote';
import type { MessageHandle, QuotePage } from '../src/quote';
import { REPLY_LABELS } from '../src/selectors';
import quoteSource from '../src/quote.ts?raw';
import quoteprobeSource from '../src/quoteprobe.ts?raw';
import { answerMenuProbe } from '../src/chatmenu';
import { MESSAGE_MENU_BUTTON_HTML, MESSAGE_MENU_LABELS, REACTION_BAR_HTML, REACTION_BUTTON_HTML, insertQuoteStrip, messageMenuHtml } from './fixtures/quote-2026-12';
import { MESSAGES, WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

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

/** Uma mensagem lida (como o readMessageRow devolve), com dados inventados. */
function raw(id: string, o: Partial<RawMessage> = {}): RawMessage {
  return {
    id, mounted: true, dir: 'in', firstOfSeq: true, bubbleAuthor: null, preAuthor: 'Ana Exemplo', time: '10:00', date: '17/12/2026',
    text: 'Oi! Você viu o recado?', truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false,
    dividerDate: null, ...o,
  };
}

// ---------------------------------------------------------------------------------------------
// matchQuote (puro)
// ---------------------------------------------------------------------------------------------

describe('matchQuote', () => {
  it('recebida: autor e texto batem (texto igual, começo do texto, com reticências)', () => {
    const msg = raw('A1', { text: 'Oi! Você viu o recado que eu deixei ontem à noite?' });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi! Você viu o recado que eu deixei ontem à noite?' }, msg)).toEqual({ ok: true });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi! Você viu o recado…' }, msg)).toEqual({ ok: true });
    expect(matchQuote({ author: 'ana exemplo', text: 'Oi!  Você viu\no recado...' }, msg)).toEqual({ ok: true });
    // Sem autor na faixa (não lido), vale o resto.
    expect(matchQuote({ text: 'Oi! Você viu o recado…' }, msg)).toEqual({ ok: true });
  });

  it('sem reticências, a faixa tem que ser o texto inteiro: "Ok" não confere com "Ok, obrigado"', () => {
    const msg = raw('A1', { text: 'Ok, obrigado' });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Ok' }, msg)).toMatchObject({ ok: false, why: expect.stringContaining('texto') });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi! Você' }, raw('A1'))).toMatchObject({ ok: false });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Ok…' }, msg)).toEqual({ ok: true });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Ok, obrigado' }, msg)).toEqual({ ok: true });
  });

  it('minha: fromMe tem que bater; o autor da faixa de uma mensagem minha é "Você" (sem testid)', () => {
    const mine = raw('B1', { dir: 'out', preAuthor: 'Eu Mesmo', text: 'Vi sim, obrigado!' });
    expect(matchQuote({ fromMe: true, text: 'Vi sim, obrigado!' }, mine)).toEqual({ ok: true });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Vi sim, obrigado!' }, mine)).toMatchObject({ ok: false, why: expect.stringContaining('é minha') });
    expect(matchQuote({ fromMe: true, text: 'Oi! Você viu o recado?' }, raw('A1'))).toMatchObject({ ok: false, why: expect.stringContaining('de outra pessoa') });
  });

  it('texto diferente, autor diferente, mensagem não montada ou sem direção: não confere', () => {
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Outra coisa' }, raw('A1'))).toMatchObject({ ok: false, why: expect.stringContaining('texto') });
    expect(matchQuote({ author: 'Bruno Teste', text: 'Oi! Você viu o recado?' }, raw('A1'))).toMatchObject({ ok: false, why: expect.stringContaining('autor') });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi!' }, null)).toMatchObject({ ok: false, why: expect.stringContaining('montada') });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi!' }, raw('A1', { mounted: false }))).toMatchObject({ ok: false });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi!' }, raw('A1', { dir: 'unknown' }))).toMatchObject({ ok: false });
    // A faixa mais longa que a mensagem não é começo dela (a não ser com a mensagem cortada por "Ler mais").
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi! Você viu o recado? E mais' }, raw('A1'))).toMatchObject({ ok: false });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi! Você viu o recado? E mais' }, raw('A1', { truncated: true }))).toEqual({ ok: true });
    expect(matchQuote({ author: 'Ana Exemplo' }, raw('A1'))).toMatchObject({ ok: false });
  });

  it('autores: nome com nome, telefone com telefone; nome contra telefone não conta como conflito', () => {
    const group = raw('G1', { bubbleAuthor: null, preAuthor: '+55 11 90000-0002', text: 'Alguém vem?' });
    expect(matchQuote({ author: '~ Zeca Perfil', text: 'Alguém vem?' }, group)).toEqual({ ok: true });
    expect(matchQuote({ author: '+55 11 90000-0002', text: 'Alguém vem?' }, group)).toEqual({ ok: true });
    expect(matchQuote({ author: '+55 11 90000-0003', text: 'Alguém vem?' }, group)).toMatchObject({ ok: false });
    expect(matchQuote({ author: 'Elisa Modelo', text: 'Alguém vem?' }, raw('G2', { bubbleAuthor: 'Elisa Modelo', text: 'Alguém vem?' }))).toEqual({ ok: true });
  });

  it('mídia: mensagem só de mídia exige faixa de mídia (o texto da faixa é um rótulo); faixa de mídia exige mensagem com mídia', () => {
    const audio = raw('M1', { text: null, media: { kind: 'audio', duration: '0:12' } });
    expect(matchQuote({ author: 'Ana Exemplo', text: '0:12', media: true }, audio)).toEqual({ ok: true });
    expect(matchQuote({ author: 'Ana Exemplo', text: '0:12' }, audio)).toMatchObject({ ok: false });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Oi! Você viu o recado?', media: true }, raw('A1'))).toMatchObject({ ok: false, why: expect.stringContaining('mídia') });
    const caption = raw('M2', { text: 'Olha que bonito', media: { kind: 'image' } });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Olha que bonito', media: true }, caption)).toEqual({ ok: true });
    expect(matchQuote({ author: 'Ana Exemplo', text: 'Foto' }, raw('M3', { text: null, media: null }))).toMatchObject({ ok: false });
  });

  it('pickReplyItem: só "Responder" (ou "Reply"), exato e único; "Responder em particular" nunca', () => {
    const items = (labels: string[]) => labels.map((label, i) => ({ el: i, label }));
    expect(pickReplyItem(items([...MESSAGE_MENU_LABELS]))).toEqual({ item: { el: 0, label: 'Responder' } });
    expect(pickReplyItem(items(['Copy', 'Reply']))).toEqual({ item: { el: 1, label: 'Reply' } });
    expect(pickReplyItem(items(['Responder em particular', 'Copiar']))).toEqual({ missing: 0 });
    expect(pickReplyItem(items(['responder', 'Responder ']))).toEqual({ missing: 0 });
    expect(pickReplyItem(items(['Responder', 'Responder']))).toEqual({ missing: 2 });
    expect([...REPLY_LABELS]).toEqual(['Responder', 'Reply']);
  });

  it('quoteKey muda quando a faixa muda; nenhuma faixa é ""', () => {
    expect(quoteKey(null)).toBe('');
    expect(quoteKey({ fromMe: true, text: 'a' })).not.toBe(quoteKey({ fromMe: true, text: 'b' }));
    expect(quoteKey({ author: 'A', text: 'a' })).toBe(quoteKey({ author: 'A', text: 'a' }));
  });
});

// ---------------------------------------------------------------------------------------------
// quoteMessage com página falsa
// ---------------------------------------------------------------------------------------------

interface FMenu { kind: 'menu'; reaction: boolean; user: boolean; connected: boolean; items: FItem[] }
interface FItem { kind: 'item'; label: string; menu: FMenu }
interface FButton { kind: 'button'; id: string }
interface FCancel { kind: 'cancel' }
type M = FMenu | FItem | FButton | FCancel;

interface FakeOptions {
  header?: string | null;
  below?: number | null;
  box?: string;
  composer?: boolean;
  hidden?: boolean;
  /** Citação já pendente. */
  strip?: Quoted | null;
  messages?: Record<string, RawMessage>;
  position?: 'visible' | 'above' | 'below';
  /** A seta aparece com o ponteiro por cima (padrão true). */
  button?: boolean;
  /** A seta / o botão direito abrem os menus (padrão true). */
  opens?: boolean;
  /** Abre também a barra de reações (padrão true, como no WhatsApp). */
  reactionBar?: boolean;
  labels?: string[];
  /** O clique em "Responder" põe a citação (padrão: a da mensagem); null: nada aparece. */
  replyStrip?: Quoted | null;
  /** Os menus somem depois do clique num item (padrão true). */
  closesOnClick?: boolean;
  /** O clique em "Cancelar" tira a citação (padrão true). */
  cancelWorks?: boolean;
  userMenu?: boolean;
  noBubble?: boolean;
  slowMenuMs?: number;
  /** Chamado em cada pausa (para simular alguém mexendo na tela). */
  onSleep?: (f: Fake) => void;
}

interface Fake {
  page: QuotePage<string, M>;
  events: string[];
  unhovers: { id: string; after: number }[];
  menus: FMenu[];
  strip: Quoted | null;
  box: string;
}

const A1 = 'A1';
const MSGS: Record<string, RawMessage> = {
  A1: raw('A1'),
  B1: raw('B1', { dir: 'out', preAuthor: 'Eu Mesmo', text: 'Vi sim, obrigado!' }),
};
const STRIP_A1: Quoted = { author: 'Ana Exemplo', text: 'Oi! Você viu o recado?' };
const STRIP_B1: Quoted = { fromMe: true, text: 'Vi sim, obrigado!' };

function fakeQuotePage(o: FakeOptions = {}): Fake {
  const hovered = new Set<string>();
  const f: Fake = { page: undefined as unknown as QuotePage<string, M>, events: [], unhovers: [], menus: [], strip: o.strip ?? null, box: o.box ?? '' };
  const mount = (): void => {
    if (o.opens === false) return;
    if (o.reactionBar !== false) f.menus.push({ kind: 'menu', reaction: true, user: false, connected: true, items: [] });
    const menu: FMenu = { kind: 'menu', reaction: false, user: false, connected: true, items: [] };
    menu.items = (o.labels ?? [...MESSAGE_MENU_LABELS]).map((label) => ({ kind: 'item', label, menu }));
    f.menus.push(menu);
  };
  if (o.userMenu) {
    const menu: FMenu = { kind: 'menu', reaction: false, user: true, connected: true, items: [] };
    menu.items = [{ kind: 'item', label: 'Responder', menu }];
    f.menus.push(menu);
  }
  let lastId = '';
  f.page = {
    headerTitle: () => (o.header === undefined ? 'Ana Exemplo' : o.header),
    isHidden: () => o.hidden ?? false,
    unreadBelow: () => o.below ?? null,
    hasComposer: () => o.composer ?? true,
    composerText: () => f.box,
    pendingQuote: () => f.strip,
    findMessage: (id) => {
      const messages = o.messages ?? MSGS;
      return messages[id] ? { id, el: id, read: messages[id]! } : null;
    },
    position: () => o.position ?? 'visible',
    bringIntoView(row) { f.events.push('scroll:' + row.id); return true; },
    hover(row) {
      if (o.noBubble) return false;
      f.events.push('hover:' + row.id);
      hovered.add(row.id);
      return true;
    },
    unhover(row) { f.unhovers.push({ id: row.id, after: f.events.length }); },
    menuButton: (row) => (o.button === false || !hovered.has(row.id) ? null : { kind: 'button', id: row.id }),
    async rightClick(row, pace) {
      if (o.noBubble) return false;
      f.events.push('right:' + row.id);
      lastId = row.id;
      if (o.slowMenuMs) await pace.sleep(o.slowMenuMs);
      mount();
      return true;
    },
    async click(el, pace) {
      if (el.kind === 'button') {
        f.events.push('button:' + el.id);
        lastId = el.id;
        if (o.slowMenuMs) await pace.sleep(o.slowMenuMs);
        mount();
      } else if (el.kind === 'item') {
        f.events.push('item:' + el.label);
        if (el.label === 'Responder' && !el.menu.user) {
          const strip = o.replyStrip === undefined ? (lastId === 'B1' ? STRIP_B1 : STRIP_A1) : o.replyStrip;
          if (strip) f.strip = strip;
        }
        if (o.closesOnClick !== false) for (const m of f.menus) if (!m.user) m.connected = false;
      } else if (el.kind === 'cancel') {
        f.events.push('cancel');
        if (o.cancelWorks !== false) f.strip = null;
      } else {
        f.events.push('click-menu');
      }
    },
    menus: () => f.menus.filter((m) => m.connected),
    menuItems: (menu) => (menu.kind === 'menu' ? menu.items.map((i) => ({ el: i as M, label: i.label })) : []),
    isConnected: (el) => (el.kind === 'menu' ? el.connected : el.kind === 'item' ? el.menu.connected : true),
    escape(menu) {
      if (menu.kind !== 'menu' || !menu.connected) {
        f.events.push('escape-dead');
        return false;
      }
      f.events.push(menu.user ? 'escape:user' : 'escape');
      // Como no WhatsApp: o primeiro Escape fecha a barra de reações; o menu de itens só fecha no seguinte.
      const bar = f.menus.find((m) => m.reaction && m.connected);
      if (bar) bar.connected = false;
      else menu.connected = false;
      return true;
    },
    cancelButton: () => (f.strip ? { kind: 'cancel' } : null),
  };
  if (o.onSleep) {
    // Embrulha a página: o onSleep roda a cada pausa do pace (passado em cada teste).
  }
  return f;
}

const opts = (extra: object = {}) => ({ chat: 'Ana Exemplo', id: A1, allowUnread: false, ...extra });

/** Invariantes de todo teste: só "Responder" é clicado; Escape só em menu nosso e aberto, e nunca depois do clique no item. */
function expectInvariants(events: string[]): void {
  const itemAt = events.findIndex((e) => e.startsWith('item:'));
  events.forEach((e, i) => {
    if (e.startsWith('item:')) expect(e).toBe('item:Responder');
    expect(e).not.toMatch(/^(escape-dead|escape:user|click-menu)$/);
    if (itemAt >= 0 && i > itemAt) expect(e).not.toMatch(/^escape/);
  });
  expect(events.filter((e) => e.startsWith('item:')).length).toBeLessThanOrEqual(1);
}

describe('quoteMessage (página falsa)', () => {
  it('pela seta do menu: ponteiro no balão, seta, "Responder"; confere a citação e tira o ponteiro no fim', async () => {
    const f = fakeQuotePage();
    const r = await quoteMessage(f.page, fakePace(), opts());
    expect(r).toEqual({ chat: 'Ana Exemplo', id: A1, quoting: { id: A1, ...STRIP_A1 }, via: 'button' });
    expect(f.events).toEqual(['hover:A1', 'button:A1', 'item:Responder']);
    expect(f.unhovers).toEqual([{ id: A1, after: 3 }]);
    expectInvariants(f.events);
  });

  it('mensagem minha: a citação "Você" (fromMe) confere', async () => {
    const f = fakeQuotePage();
    expect(await quoteMessage(f.page, fakePace(), opts({ id: 'B1' }))).toMatchObject({ quoting: { id: 'B1', fromMe: true, text: 'Vi sim, obrigado!' } });
  });

  it('a citação dessa mensagem já está na caixa: alreadyQuoted, nada clicado nem passado por cima', async () => {
    const f = fakeQuotePage({ strip: STRIP_A1 });
    expect(await quoteMessage(f.page, fakePace(), opts())).toEqual({ chat: 'Ana Exemplo', id: A1, quoting: { id: A1, ...STRIP_A1 }, alreadyQuoted: true });
    expect(f.events).toEqual([]);
    expect(f.unhovers).toEqual([]);
  });

  it('citação pendente "Ok" do usuário e a mensagem pedida "Ok, obrigado": QUOTE_PENDING, não alreadyQuoted', async () => {
    const f = fakeQuotePage({ strip: { author: 'Ana Exemplo', text: 'Ok' }, messages: { A1: raw('A1', { text: 'Ok, obrigado' }) } });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING' } });
    expect(f.events).toEqual([]);
  });

  it('outra citação pendente (do usuário), ou uma que não dá para conferir: QUOTE_PENDING sem tocar em nada', async () => {
    for (const [strip, id] of [[STRIP_B1, A1], [STRIP_A1, 'NAO_MONTADA']] as const) {
      const f = fakeQuotePage({ strip });
      expect(await quoteMessage(f.page, fakePace(), opts({ id }))).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING' } });
      expect(f.events).toEqual([]);
      expect(f.strip).toBe(strip);
    }
  });

  it('conferências antes de tudo: CHAT_MISMATCH, CHAT_UNREAD, COMPOSER_NOT_FOUND, DRAFT_EXISTS, MESSAGE_NOT_FOUND, sem nenhum evento', async () => {
    const cases: [FakeOptions, object, string][] = [
      [{ header: 'Bruno Teste' }, {}, 'CHAT_MISMATCH'],
      [{ header: null }, {}, 'CHAT_MISMATCH'],
      [{ below: 2 }, {}, 'CHAT_UNREAD'],
      [{ composer: false }, {}, 'COMPOSER_NOT_FOUND'],
      [{ box: 'meu texto' }, {}, 'DRAFT_EXISTS'],
      [{ box: 'meu texto', strip: STRIP_A1 }, {}, 'DRAFT_EXISTS'],
      [{}, { id: 'OUTRA' }, 'MESSAGE_NOT_FOUND'],
      [{ position: 'below' }, {}, 'MESSAGE_NOT_FOUND'],
    ];
    for (const [o, extra, code] of cases) {
      const f = fakeQuotePage(o);
      expect(await quoteMessage(f.page, fakePace(), opts(extra)), JSON.stringify([o, extra])).toMatchObject({ ok: false, error: { code } });
      expect(f.events).toEqual([]);
    }
  });

  it('com allowUnread: não lidas abaixo e mensagem abaixo da tela não impedem (rola até ela)', async () => {
    const f = fakeQuotePage({ below: 2, position: 'below' });
    expect(await quoteMessage(f.page, fakePace(), opts({ allowUnread: true }))).toMatchObject({ quoting: { id: A1 } });
    expect(f.events).toEqual(['scroll:A1', 'hover:A1', 'button:A1', 'item:Responder']);
  });

  it('mensagem acima da parte visível: rola para cima até ela antes de passar o ponteiro', async () => {
    const f = fakeQuotePage({ position: 'above' });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ quoting: { id: A1 } });
    expect(f.events).toEqual(['scroll:A1', 'hover:A1', 'button:A1', 'item:Responder']);
  });

  it('menu sem "Responder" (ou com dois, ou só "Responder em particular"): dois Escape (barra de reações e menu), MENU_ITEM_NOT_FOUND', async () => {
    for (const labels of [MESSAGE_MENU_LABELS.filter((l) => l !== 'Responder'), ['Responder', 'Copiar', 'Responder'], ['Responder em particular', 'Copiar']]) {
      const f = fakeQuotePage({ labels });
      expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
      expect(f.events).toEqual(['hover:A1', 'button:A1', 'escape', 'escape']);
      expect(f.menus.every((m) => !m.connected)).toBe(true);
      expect(f.unhovers).toEqual([{ id: A1, after: 4 }]);
      expectInvariants(f.events);
    }
  });

  it('sem barra de reações, um Escape basta; menus que não fecham: no máximo 3 Escape', async () => {
    const f = fakeQuotePage({ labels: ['Copiar'], reactionBar: false });
    await quoteMessage(f.page, fakePace(), opts());
    expect(f.events).toEqual(['hover:A1', 'button:A1', 'escape']);
    const g = fakeQuotePage({ labels: ['Copiar'] });
    const escape = g.page.escape;
    g.page.escape = (menu) => { g.events.push('escape'); return menu.kind === 'menu' && menu.connected; };
    void escape;
    await quoteMessage(g.page, fakePace(), opts());
    expect(g.events.filter((e) => e === 'escape')).toHaveLength(QUOTE_PACE.maxEscapes);
  });

  it('o menu nunca abre: QUOTE_FAILED, sem Escape e sem clicar em item', async () => {
    const f = fakeQuotePage({ opens: false });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'QUOTE_FAILED', message: expect.stringContaining('não abriu') } });
    expect(f.events).toEqual(['hover:A1', 'button:A1']);
  });

  it('os menus abrem sem nenhum item: fecha os dois com Escape, MENU_ITEM_NOT_FOUND', async () => {
    const f = fakeQuotePage({ labels: [] });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(f.events).toEqual(['hover:A1', 'button:A1', 'escape', 'escape']);
    expect(f.menus.every((m) => !m.connected)).toBe(true);
    expectInvariants(f.events);
  });

  it('um menu do usuário já aberto não conta como nosso e nunca recebe Escape nem clique', async () => {
    const f = fakeQuotePage({ userMenu: true, labels: ['Copiar'] });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(f.menus.find((m) => m.user)!.connected).toBe(true);
    expectInvariants(f.events);
    const g = fakeQuotePage({ userMenu: true });
    expect(await quoteMessage(g.page, fakePace(), opts())).toMatchObject({ quoting: { id: A1 } });
    expect(g.menus.find((m) => m.user)!.connected).toBe(true);
    expectInvariants(g.events);
  });

  it('sem a seta: botão direito no balão (nunca clique esquerdo nele)', async () => {
    const f = fakeQuotePage({ button: false });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ via: 'contextmenu', quoting: { id: A1 } });
    expect(f.events).toEqual(['hover:A1', 'right:A1', 'item:Responder']);
  });

  it('sem balão: QUOTE_FAILED sem nenhum evento', async () => {
    const f = fakeQuotePage({ noBubble: true });
    expect(await quoteMessage(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'QUOTE_FAILED' } });
    expect(f.events).toEqual([]);
    expect(f.unhovers).toEqual([]);
  });

  it('a citação que aparece não confere: é a nossa, então clica em "Cancelar" e devolve QUOTE_MISMATCH; nunca Escape', async () => {
    const f = fakeQuotePage({ replyStrip: STRIP_B1 });
    expect(await quoteMessage(f.page, fakePace(), opts()))
      .toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH', message: expect.stringContaining('cancelei') } });
    expect(f.events).toEqual(['hover:A1', 'button:A1', 'item:Responder', 'cancel']);
    expect(f.strip).toBeNull();
    expectInvariants(f.events);
    // O cancelar não tira a citação errada: código próprio (QUOTE_LEFT_PENDING), para o MCP avisar em destaque.
    const g = fakeQuotePage({ replyStrip: STRIP_B1, cancelWorks: false });
    expect(await quoteMessage(g.page, fakePace(), opts()))
      .toMatchObject({ ok: false, error: { code: 'QUOTE_LEFT_PENDING', message: expect.stringContaining('não consegui') } });
  });

  it('a citação não aparece: QUOTE_LEFT_PENDING dizendo que clicou (ela pode aparecer depois); sem Escape e sem cancelar', async () => {
    const f = fakeQuotePage({ replyStrip: null });
    expect(await quoteMessage(f.page, fakePace(), opts()))
      .toMatchObject({ ok: false, error: { code: 'QUOTE_LEFT_PENDING', message: expect.stringContaining('Cliquei em "Responder"') } });
    expect(f.events).toEqual(['hover:A1', 'button:A1', 'item:Responder']);
  });

  it('os menus continuam na página depois do clique: menuLeftOpen, sem nenhum Escape', async () => {
    const f = fakeQuotePage({ closesOnClick: false });
    const sleeps: number[] = [];
    expect(await quoteMessage(f.page, fakePace(7, sleeps), opts())).toMatchObject({ quoting: { id: A1 }, menuLeftOpen: true });
    expect(f.events).toEqual(['hover:A1', 'button:A1', 'item:Responder']);
    expect(sleeps.filter((s) => s === QUOTE_PACE.pollMs).length).toBeGreaterThanOrEqual(QUOTE_PACE.closeWaitMs / QUOTE_PACE.pollMs);
  });

  it('a tela muda na pausa antes do clique no item: fecha os menus e não clica (texto na caixa, citação, outra conversa, mensagem some)', async () => {
    const changes: [(f: Fake, o: FakeOptions) => void, string][] = [
      [(f) => { f.box = 'o'; }, 'DRAFT_EXISTS'],
      [(f) => { f.strip = STRIP_B1; }, 'QUOTE_PENDING'],
      [(_f, o) => { o.header = 'Bruno Teste'; }, 'CHAT_MISMATCH'],
      [(_f, o) => { o.messages = {}; }, 'MESSAGE_NOT_FOUND'],
    ];
    for (const [change, code] of changes) {
      const o: FakeOptions = {};
      const f = fakeQuotePage(o);
      const items = f.page.menuItems;
      let n = 0;
      // A segunda leitura dos itens é a escolha; a mudança acontece logo depois, na pausa antes do clique.
      f.page.menuItems = (menu) => {
        const out = items(menu);
        if (menu.kind === 'menu' && !menu.reaction && ++n === 2) change(f, o);
        return out;
      };
      expect(await quoteMessage(f.page, fakePace(), opts()), code).toMatchObject({ ok: false, error: { code } });
      expect(f.events.filter((e) => e.startsWith('item:'))).toEqual([]);
      expect(f.events.filter((e) => e === 'escape').length).toBeGreaterThan(0);
      expectInvariants(f.events);
    }
  });

  it('prazo: sem tempo para abrir o menu, nada é tocado; sem tempo para clicar em "Responder", fecha o menu sem clicar', async () => {
    const f = fakeQuotePage();
    expect(await quoteMessage(f.page, fakePace(), opts({ deadlineMs: 9_000 })))
      .toMatchObject({ ok: false, error: { code: 'QUOTE_FAILED', message: expect.stringContaining('nada foi clicado') } });
    expect(f.events).toEqual([]);
    const g = fakeQuotePage({ slowMenuMs: QUOTE_MESSAGE_DEADLINE_MS - MIN_TIME_TO_CLICK_REPLY_MS - 1_000 });
    expect(await quoteMessage(g.page, fakePace(), opts()))
      .toMatchObject({ ok: false, error: { code: 'QUOTE_FAILED', message: expect.stringContaining('antes do clique') } });
    expect(g.events).toEqual(['hover:A1', 'button:A1', 'escape', 'escape']);
  });

  it('prazo: o quote_message inteiro termina dentro dos 25 s, mesmo com tudo demorando', async () => {
    let clicked = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const o of [{}, { replyStrip: null }, { replyStrip: STRIP_B1, cancelWorks: false }, { closesOnClick: false, replyStrip: null }, { slowMenuMs: 8_000 }, { slowMenuMs: 12_000, replyStrip: null }] as FakeOptions[]) {
        const f = fakeQuotePage(o);
        const pace = fakePace(seed);
        await quoteMessage(f.page, pace, opts());
        expect(pace.now(), JSON.stringify(o)).toBeLessThanOrEqual(QUOTE_MESSAGE_DEADLINE_MS);
        expectInvariants(f.events);
        if (f.events.includes('item:Responder')) clicked++;
      }
    }
    expect(clicked).toBeGreaterThan(12);
  });

  it('aba escondida: sem as pausas de olhar; tabHidden no resultado', async () => {
    const f = fakeQuotePage({ hidden: true });
    const sleeps: number[] = [];
    expect(await quoteMessage(f.page, fakePace(7, sleeps), opts())).toMatchObject({ quoting: { id: A1 }, tabHidden: true });
    expect(sleeps.every((s) => s === QUOTE_PACE.pollMs)).toBe(true);
  });
});

describe('closeOpenedMenus', () => {
  it('Escape no menu de itens primeiro (onde está o foco); para quando todos fecharam', async () => {
    const f = fakeQuotePage();
    await f.page.click({ kind: 'button', id: A1 }, fakePace());
    const opened = f.page.menus();
    expect(await closeOpenedMenus(f.page, opened, fakePace(), () => 1_200)).toEqual({ escapes: 2, closed: true });
    expect(await closeOpenedMenus(f.page, opened, fakePace(), () => 1_200)).toEqual({ escapes: 0, closed: true });
  });
});

describe('cancelQuote (página falsa)', () => {
  it('sem citação: cancelled false, nada clicado', async () => {
    const f = fakeQuotePage();
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo' })).toEqual({ cancelled: false });
    expect(f.events).toEqual([]);
  });

  it('com citação: clica em "Cancelar" e espera ela sumir; com id, só se for daquela mensagem', async () => {
    const f = fakeQuotePage({ strip: STRIP_A1 });
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo', id: 'B1' })).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(f.events).toEqual([]);
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo', id: A1 })).toEqual({ cancelled: true });
    expect(f.events).toEqual(['cancel']);
    expect(f.strip).toBeNull();
    const g = fakeQuotePage({ strip: STRIP_B1 });
    expect(await cancelQuote(g.page, fakePace(), { chat: 'Ana Exemplo' })).toEqual({ cancelled: true });
  });

  it('outra conversa: CHAT_MISMATCH; o cancelar não tira a citação: QUOTE_FAILED', async () => {
    const f = fakeQuotePage({ strip: STRIP_A1, header: 'Bruno Teste' });
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo' })).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    expect(f.events).toEqual([]);
    const g = fakeQuotePage({ strip: STRIP_A1, cancelWorks: false });
    expect(await cancelQuote(g.page, fakePace(), { chat: 'Ana Exemplo' })).toMatchObject({ ok: false, error: { code: 'QUOTE_FAILED' } });
  });

  it('com a impressão digital (quoting): cancela mesmo com a mensagem fora da tela; impressão diferente: nada clicado', async () => {
    const f = fakeQuotePage({ strip: STRIP_A1, messages: {} });
    // Só com o id e a mensagem fora da tela não dá para conferir.
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo', id: A1 })).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo', id: A1, quoting: STRIP_B1 })).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo', id: A1, quoting: { ...STRIP_A1, text: 'Oi!' } })).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(f.events).toEqual([]);
    expect(await cancelQuote(f.page, fakePace(), { chat: 'Ana Exemplo', id: A1, quoting: STRIP_A1 })).toEqual({ cancelled: true });
    expect(f.events).toEqual(['cancel']);
    // Com a mensagem montada, ela também tem que conferir (além da impressão digital).
    const g = fakeQuotePage({ strip: STRIP_A1 });
    expect(await cancelQuote(g.page, fakePace(), { chat: 'Ana Exemplo', id: 'B1', quoting: STRIP_A1 })).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(g.events).toEqual([]);
  });

  it('a citação muda na pausa antes do clique: nada é clicado', async () => {
    const f = fakeQuotePage({ strip: STRIP_A1 });
    const pace = fakePace();
    const sleep = pace.sleep;
    pace.sleep = async (ms) => { f.strip = STRIP_B1; await sleep(ms); };
    expect(await cancelQuote(f.page, pace, { chat: 'Ana Exemplo' })).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(f.events).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Fixture (jsdom): um WhatsApp falso que reage aos eventos como o de verdade (docs/dom-map.md, "Menu da mensagem").
// ---------------------------------------------------------------------------------------------

const [M_IN_FIRST, , M_OUT_FIRST] = MESSAGES.map((m) => m.id) as [string, string, string];
const specOf = (id: string) => MESSAGES.find((m) => m.id === id)!;

interface FakeWhatsAppOptions {
  button?: boolean;
  opens?: boolean;
  labels?: readonly string[];
  /** O clique em "Responder" põe a citação de outra mensagem (bug simulado). */
  wrongStrip?: boolean;
  /** O clique em "Responder" não põe citação nenhuma. */
  noStrip?: boolean;
  closesOnClick?: boolean;
}

let dispose: (() => void) | null = null;

function installFakeWhatsApp(o: FakeWhatsAppOptions = {}): string[] {
  const log: string[] = [];
  const ac = new AbortController();
  const opt = { capture: true, signal: ac.signal };
  const idOf = (el: Element | null): string => el?.closest('[data-id]')?.getAttribute('data-id') ?? '?';
  let menuFor: string | null = null;
  const layers = (): Element[] => Array.from(document.querySelectorAll('[data-fake-layer]'));
  const open = (bubble: Element): void => {
    if (o.opens === false) return;
    const app = document.querySelector('#app')!;
    app.insertAdjacentHTML('beforeend', REACTION_BAR_HTML);
    app.insertAdjacentHTML('beforeend', messageMenuHtml(o.labels ?? MESSAGE_MENU_LABELS));
    (document.querySelector('[data-fake-layer="items"] [role="menuitem"]') as HTMLElement | null)?.focus();
    menuFor = idOf(bubble);
  };
  document.addEventListener('mouseover', (e) => {
    const t = e.target as Element;
    if (!t.matches?.('[data-testid="msg-container"]')) return;
    log.push('hover:' + idOf(t));
    if (o.button !== false && !t.querySelector('[data-testid="icon-down-context"]')) t.insertAdjacentHTML('beforeend', MESSAGE_MENU_BUTTON_HTML + REACTION_BUTTON_HTML);
  }, opt);
  for (const type of ['pointerout', 'pointerleave', 'mouseout', 'mouseleave']) {
    document.addEventListener(type, (e) => {
      if ((e.target as Element).matches?.('[data-testid="msg-container"]')) log.push(type);
    }, opt);
  }
  document.addEventListener('click', (e) => {
    const t = e.target as Element;
    const button = t.closest('[data-testid="icon-down-context"]');
    if (button) {
      log.push('button:' + idOf(button));
      open(button.closest('[data-testid="msg-container"]')!);
      return;
    }
    const item = t.closest('[role="menuitem"]');
    if (item) {
      const label = item.getAttribute('aria-label') ?? '';
      log.push('item:' + label);
      if (label === 'Responder' && menuFor && !o.noStrip) {
        const spec = specOf(o.wrongStrip ? (menuFor === M_IN_FIRST ? M_OUT_FIRST : M_IN_FIRST) : menuFor);
        insertQuoteStrip(document, spec.out ? { text: spec.text } : { author: spec.author, text: spec.text });
      }
      if (o.closesOnClick !== false) layers().forEach((l) => l.remove());
      return;
    }
    if (t.closest('[data-testid="compose-quoted-message-cancel"] button')) {
      log.push('cancel');
      t.closest('[data-fake-strip]')?.remove();
      return;
    }
    log.push('click:' + (t.closest('[data-testid="conversation-compose-box-input"]') ? 'composer' : t.closest('[data-id]') ? 'message' : t.localName));
  }, opt);
  document.addEventListener('contextmenu', (e) => {
    const bubble = (e.target as Element).closest('[data-testid="msg-container"]');
    if (!bubble) return;
    e.preventDefault();
    log.push('contextmenu:' + idOf(bubble));
    open(bubble);
  }, opt);
  document.addEventListener('keydown', (e) => {
    const t = e.target as Element;
    if (e.key !== 'Escape') {
      log.push('key:' + e.key);
      return;
    }
    if (!t.closest('[role="menu"]')) {
      log.push('escape-outside');
      return;
    }
    log.push('escape');
    // Como no WhatsApp: o primeiro Escape fecha a barra de reações; o menu de itens só no segundo.
    const bar = document.querySelector('[data-fake-layer="reactions"]');
    if (bar) bar.remove();
    else document.querySelector('[data-fake-layer="items"]')?.remove();
  }, opt);
  dispose = () => ac.abort();
  return log;
}

/** Nada fora do roteiro: nenhum clique no balão, na caixa ou em outro lugar, nenhuma tecla além do Escape no menu, só "Responder". */
function expectClean(log: string[]): void {
  const itemAt = log.findIndex((e) => e.startsWith('item:'));
  log.forEach((e, i) => {
    expect(e).not.toMatch(/^(click:|key:|escape-outside)/);
    if (e.startsWith('item:')) expect(e).toBe('item:Responder');
    if (itemAt >= 0 && i > itemAt) expect(e).not.toBe('escape');
  });
}

const POINTER_OUT = ['pointerout', 'pointerleave', 'mouseout', 'mouseleave'];

describe('answerQuoteMessage e answerCancelQuote (fixture com o WhatsApp falso)', () => {
  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    // Sem não lidas abaixo da tela (a fixture tem o botão com 2).
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
  });
  afterEach(() => {
    dispose?.();
    dispose = null;
  });

  it('cita uma mensagem recebida: ponteiro, seta, "Responder"; a citação no footer confere; o ponteiro sai do balão', async () => {
    const log = installFakeWhatsApp();
    const r = await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace());
    expect(r).toEqual({ chat: 'Ana Exemplo', id: M_IN_FIRST, quoting: { id: M_IN_FIRST, author: 'Ana Exemplo', text: specOf(M_IN_FIRST).text }, via: 'button' });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'button:' + M_IN_FIRST, 'item:Responder', ...POINTER_OUT]);
    expect(readPendingQuote(document)).toEqual({ author: 'Ana Exemplo', text: specOf(M_IN_FIRST).text });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expectClean(log);
  });

  it('cita uma mensagem minha (citação "Você", sem autor)', async () => {
    const log = installFakeWhatsApp();
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_OUT_FIRST }, fakePace()))
      .toMatchObject({ quoting: { id: M_OUT_FIRST, fromMe: true, text: specOf(M_OUT_FIRST).text } });
    expectClean(log);
  });

  it('menu sem "Responder": dois Escape dentro dos menus (barra de reações, depois o de itens), MENU_ITEM_NOT_FOUND', async () => {
    const log = installFakeWhatsApp({ labels: MESSAGE_MENU_LABELS.filter((l) => l !== 'Responder') });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'button:' + M_IN_FIRST, 'escape', 'escape', ...POINTER_OUT]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expectClean(log);
  });

  it('a barra de reações (botões comuns, sem role=menuitem) nunca vira menu de itens', async () => {
    const log = installFakeWhatsApp();
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ quoting: { id: M_IN_FIRST } });
    expectClean(log);
  });

  it('sem a seta: botão direito no balão', async () => {
    const log = installFakeWhatsApp({ button: false });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ via: 'contextmenu' });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'contextmenu:' + M_IN_FIRST, 'item:Responder', ...POINTER_OUT]);
  });

  it('a citação que aparece é de outra mensagem: cancela pelo botão dela e devolve QUOTE_MISMATCH', async () => {
    const log = installFakeWhatsApp({ wrongStrip: true });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'button:' + M_IN_FIRST, 'item:Responder', 'cancel', ...POINTER_OUT]);
    expect(readPendingQuote(document)).toBeNull();
    expectClean(log);
  });

  it('o menu fica na página depois do clique: nenhum Escape', async () => {
    const log = installFakeWhatsApp({ closesOnClick: false });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ menuLeftOpen: true });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'button:' + M_IN_FIRST, 'item:Responder', ...POINTER_OUT]);
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
  });

  it('citação do usuário já pendente: QUOTE_PENDING, nada sai; a mesma mensagem: alreadyQuoted', async () => {
    const log = installFakeWhatsApp();
    insertQuoteStrip(document, { text: specOf(M_OUT_FIRST).text });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING' } });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_OUT_FIRST }, fakePace())).toMatchObject({ alreadyQuoted: true });
    expect(log).toEqual([]);
  });

  it('não lidas abaixo, mensagem não montada, parâmetros inválidos, sem conversa: nada sai', async () => {
    const log = installFakeWhatsApp();
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: '3A11C0DE0000AAAA0000' }, fakePace())).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: 'NAO_EXISTE' }, fakePace())).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST, text: 'x' }, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo', extra: 1 }, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.body.innerHTML = WHATSAPP_APP_HTML;
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    document.querySelector('#main')!.remove();
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
    expect(log).toEqual([]);
  });

  it('cancel_quote: sem citação não clica; com citação, clica só no "Cancelar"', async () => {
    const log = installFakeWhatsApp();
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo' }, fakePace())).toEqual({ cancelled: false });
    insertQuoteStrip(document, { author: 'Ana Exemplo', text: specOf(M_IN_FIRST).text });
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo', id: M_OUT_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toEqual({ cancelled: true });
    expect(log).toEqual(['cancel']);
    expect(readPendingQuote(document)).toBeNull();
  });

  it('cancel_quote com quoting: cancela mesmo com a mensagem fora da tela (virtualizada); quoting diferente não clica', async () => {
    const log = installFakeWhatsApp();
    const strip = { author: 'Ana Exemplo', text: specOf(M_IN_FIRST).text };
    insertQuoteStrip(document, strip);
    document.querySelector('[data-id="' + M_IN_FIRST + '"] [data-testid="msg-container"]')!.remove();
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo', id: M_IN_FIRST, quoting: { fromMe: true, text: 'x' } }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    expect(log).toEqual([]);
    expect(await answerCancelQuote(document, { chat: 'Ana Exemplo', id: M_IN_FIRST, quoting: strip }, fakePace())).toEqual({ cancelled: true });
    expect(log).toEqual(['cancel']);
  });

  it('a seta achada pela alternativa (o ícone) vira o botão em volta dela; um ícone sem botão na linha não é clicável', () => {
    const row = document.querySelector('[data-id="' + M_IN_FIRST + '"]')!.closest('[role="row"]')!;
    const bubble = row.querySelector('[data-testid="msg-container"]')!;
    bubble.insertAdjacentHTML('beforeend', MESSAGE_MENU_BUTTON_HTML);
    const button = bubble.querySelector('[data-testid="icon-down-context"]')!;
    button.removeAttribute('data-testid');
    const page = domQuotePage(document)!;
    const handle = page.findMessage(M_IN_FIRST)!;
    expect(page.menuButton(handle)).toBe(button);
    button.removeAttribute('role');
    expect(page.menuButton(handle)).toBeNull();
  });

  it('citar e depois digitar com quote: o type_draft confere a citação e devolve quoting; sem Enter, sem clique em outro lugar além da caixa', async () => {
    const log = installFakeWhatsApp();
    (document as unknown as { execCommand: (c: string, u?: boolean, v?: string) => boolean }).execCommand = (c, _u, v) => {
      const editable = document.activeElement?.closest('[contenteditable="true"]');
      if (!editable || c !== 'insertText') return false;
      const p = editable.lastElementChild!;
      p.querySelector('br[data-lexical-managed-linebreak]')?.remove();
      p.appendChild(document.createTextNode(v ?? ''));
      return true;
    };
    expect(await answerQuoteMessage(document, { chat: 'Ana Exemplo', id: M_IN_FIRST }, fakePace())).toMatchObject({ quoting: { id: M_IN_FIRST } });
    // Sem quote, a citação pendente faz o type_draft recusar.
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING' } });
    // Com o quote de outra mensagem: QUOTE_MISMATCH.
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi', quote: M_OUT_FIRST }, fakePace())).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH' } });
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Combinado', quote: M_IN_FIRST }, fakePace());
    expect(r).toMatchObject({ verified: true, quoting: { id: M_IN_FIRST, author: 'Ana Exemplo', text: specOf(M_IN_FIRST).text } });
    // Depois da citação, o único clique é o da caixa de texto (o foco do type_draft).
    const after = log.slice(log.indexOf('item:Responder') + 1).filter((e) => !POINTER_OUT.includes(e));
    expect(after.filter((e) => !e.startsWith('key:'))).toEqual(['click:composer']);
    // Nenhuma tecla ao digitar (sessão 0.5): o texto entra só pelo execCommand.
    expect(after.filter((e) => e.startsWith('key:'))).toEqual([]);
  });

  it('menu_probe (target message) usa a mesma página: abre, fecha com o laço de Escape e não clica em item', async () => {
    const log = installFakeWhatsApp();
    const r = await answerMenuProbe(document, { target: 'message', chat: 'Ana Exemplo', messageId: M_IN_FIRST }, fakePace());
    expect(r).toMatchObject({ target: 'message', via: 'button', closed: true, headerSame: true, escapeOn: '2' });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'button:' + M_IN_FIRST, 'escape', 'escape', ...POINTER_OUT]);
    expect(JSON.stringify(r)).not.toContain(specOf(M_IN_FIRST).text);
  });

  it('menu_probe com cancelQuote: exige messageId e só clica no "Cancelar" se a citação for dessa mensagem', async () => {
    const log = installFakeWhatsApp();
    insertQuoteStrip(document, { text: specOf(M_OUT_FIRST).text });
    expect(await answerMenuProbe(document, { target: 'message', chat: 'Ana Exemplo', cancelQuote: true }, fakePace())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const skipped = await answerMenuProbe(document, { target: 'message', chat: 'Ana Exemplo', messageId: M_IN_FIRST, cancelQuote: true }, fakePace());
    expect(skipped).toMatchObject({ details: { cancelClicked: false, cancelSkipped: expect.stringContaining('quote-does-not-match') } });
    expect(log).toEqual([]);
    expect(readPendingQuote(document)).not.toBeNull();
    const done = await answerMenuProbe(document, { target: 'message', chat: 'Ana Exemplo', messageId: M_OUT_FIRST, cancelQuote: true }, fakePace());
    expect(done).toMatchObject({ details: { cancelClicked: true, quoteGone: true } });
    expect(log).toEqual(['cancel']);
    expect(JSON.stringify(done)).not.toContain(specOf(M_OUT_FIRST).text);
  });

  it('menu_probe com reply: clica só em "Responder" e depois no "Cancelar"; a caixa fica vazia', async () => {
    const log = installFakeWhatsApp();
    const r = await answerMenuProbe(document, { target: 'message', chat: 'Ana Exemplo', messageId: M_IN_FIRST, reply: true }, fakePace());
    expect(r).toMatchObject({ target: 'message', details: { replyClicked: true, quoteAfterReply: true, cancelClicked: true, quoteGone: true } });
    expect(log).toEqual(['hover:' + M_IN_FIRST, 'button:' + M_IN_FIRST, 'item:Responder', 'cancel', ...POINTER_OUT]);
    expect(JSON.stringify(r)).not.toContain(specOf(M_IN_FIRST).text);
    expect(JSON.stringify(r)).not.toContain('Ana Exemplo');
    expectClean(log);
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte: o que o quote.ts e a sonda nunca fazem.
// ---------------------------------------------------------------------------------------------

describe('código-fonte do quote.ts e do quoteprobe.ts', () => {
  const code = quoteSource;
  const quoteFn = code.slice(code.indexOf('export async function quoteMessage'), code.indexOf('/** Clica no "Cancelar" da citação pendente'));
  const cancelFn = code.slice(code.indexOf('async function cancelPending'), code.indexOf('export interface CancelQuoteOptions'));

  it('os únicos cliques: a seta do menu, o item achado por REPLY_LABELS e o "Cancelar" da citação', () => {
    expect([...quoteFn.matchAll(/page\.click\(([^,)]+)/g)].map((m) => m[1])).toEqual(['button', 'reply.el']);
    expect([...cancelFn.matchAll(/page\.click\(([^,)]+)/g)].map((m) => m[1])).toEqual(['button']);
    expect(cancelFn).toContain('const button = page.cancelButton();');
    expect([...code.matchAll(/page\.click\(/g)]).toHaveLength(3);
    expect(quoteFn).toContain('const reply = pick.item;');
    expect(quoteFn).toContain('const pick = pickReplyItem(page.menuItems(menu));');
    expect(code).toMatch(/const hits = items\.filter\(\(i\) => REPLY_LABELS\.has\(i\.label\)\);/);
    // Nenhum outro rótulo de item aparece no código (nem como texto).
    for (const label of ['Encaminhar', 'Apagar', 'Fixar', 'Reagir', 'Favoritar', 'Copiar', 'Forward', 'Delete']) expect(code, label).not.toContain("'" + label + "'");
    // A função de citar não chama os eventos diretamente: tudo passa pela página.
    for (const fn of ['humanClick(', 'humanRightClick(', 'humanHover(', 'pressEscape(', 'dispatchEvent(']) expect(quoteFn, fn).not.toContain(fn);
  });

  it('depois do clique em "Responder", nenhum Escape (só a espera dos menus sumirem e, se a citação não conferir, o "Cancelar")', () => {
    const afterClick = quoteFn.slice(quoteFn.indexOf('await page.click(reply.el, pace);'));
    const noStrings = (s: string): string => s.replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\]|\\.)*'/g, "''");
    expect(noStrings(afterClick)).not.toMatch(/escape|close\(|closeOpenedMenus|pressEscape/i);
    expect(noStrings(cancelFn)).not.toMatch(/escape/i);
    // Escape só sai pela página (escape), que confere que o menu ainda é um [role=menu] na página.
    expect(code.match(/pressEscape\(/g)).toHaveLength(1);
    expect(code).toMatch(/if \(!isOpenMenu\(menu\)\) return false;[\s\S]{0,400}pressEscape\(target\);/);
  });

  it('nunca digita, nunca usa partes internas do WhatsApp nem .click() nativo; a lógica não escreve seletores', () => {
    for (const src of [quoteSource, quoteprobeSource]) {
      expect(src).not.toMatch(/execCommand|insertText|keypress|['"`]Enter['"`]|submit|dispatchCharKey|dispatchEditInput/);
      expect(src).not.toMatch(/\.click\(\)/);
      expect(src).not.toMatch(/window\.Store|webpack|wa-js|__reactProps|__reactFiber/i);
    }
    const logic = code.slice(code.indexOf('export function matchQuote'), code.indexOf('// Página de verdade'));
    expect(logic).not.toMatch(/querySelector|closest\(|['"`]\[|['"`]#/);
  });

  it('a sonda só clica na seta, no item escolhido por pickReplyItem e no "Cancelar"', () => {
    const clicks = [...quoteprobeSource.matchAll(/page\.click\(([^,)]+)/g)].map((m) => m[1]);
    expect(clicks.sort()).toEqual(['button', 'button!', 'cancel', 'pick.item.el', 'react'].sort());
    // Sessão 4.12: react é só o "Reagir" do balão, que abre a barra; a sonda nunca clica num emoji.
    expect(quoteprobeSource).toContain('const react = queryFirst(row.el, REACTION_SELECTORS.button);');
    expect(quoteprobeSource).toContain("const button = page.cancelButton();");
    expect(quoteprobeSource).toContain('const cancel = page.cancelButton();');
    expect(quoteprobeSource).toContain('pickReplyItem(items)');
    expect(quoteprobeSource).not.toMatch(/humanClick|pressEscape|dispatchEvent/);
  });
});

void ({} as MessageHandle<string>);
