// @vitest-environment jsdom
import { DOWNLOAD_AUDIO_DEADLINE_MS } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MIN_TIME_TO_CLICK_DOWNLOAD_MS, MIN_TIME_TO_OPEN_DOWNLOAD_MENU_MS, answerDownloadAudio, domDownloadPage, downloadAudio, pickDownloadItem,
} from '../src/audio';
import type { AudioPage } from '../src/audio';
import type { Pace } from '../src/chatlist';
import { exclusive } from '../src/lock';
import type { RawMessage } from '../src/messages';
import { DOWNLOAD_LABELS } from '../src/selectors';
import audioSource from '../src/audio.ts?raw';
import { MESSAGE_MENU_BUTTON_HTML, REACTION_BAR_HTML, REACTION_BUTTON_HTML, messageMenuHtml } from './fixtures/quote-2026-12';
import { MESSAGES, WHATSAPP_APP_HTML, pttBody, rawMessageRow } from './fixtures/whatsapp-2026-12';

function fakePace(seed = 7, onSleep?: () => void) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { onSleep?.(); now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

/** Uma mensagem lida (como o readMessageRow devolve), com dados inventados. */
function raw(id: string, o: Partial<RawMessage> = {}): RawMessage {
  return {
    id, mounted: true, dir: 'in', firstOfSeq: true, bubbleAuthor: null, preAuthor: null, time: '10:00', date: null,
    text: null, truncated: false, media: { kind: 'audio', duration: '0:12' }, quoted: null, edited: false, forwarded: false,
    dividerBefore: false, dividerDate: null, ...o,
  };
}

/** Itens inventados do menu de uma mensagem de voz (o menu real ainda está "a conferir ao vivo"). */
const VOICE_MENU_LABELS = ['Responder', 'Reagir', 'Baixar', 'Encaminhar', 'Fixar', 'Favoritar', 'Apagar'];

// ---------------------------------------------------------------------------------------------
// pickDownloadItem (puro)
// ---------------------------------------------------------------------------------------------

describe('pickDownloadItem', () => {
  it('só "Baixar" (ou "Download"), exato e único', () => {
    const items = (labels: string[]) => labels.map((label, i) => ({ el: i, label }));
    expect(pickDownloadItem(items(VOICE_MENU_LABELS))).toEqual({ item: { el: 2, label: 'Baixar' } });
    expect(pickDownloadItem(items(['Reply', 'Download']))).toEqual({ item: { el: 1, label: 'Download' } });
    expect(pickDownloadItem(items(['Responder', 'Apagar']))).toEqual({ missing: 0 });
    expect(pickDownloadItem(items(['baixar', 'Baixar ', 'Baixar tudo']))).toEqual({ missing: 0 });
    expect(pickDownloadItem(items(['Baixar', 'Download']))).toEqual({ missing: 2 });
    expect([...DOWNLOAD_LABELS]).toEqual(['Baixar', 'Download']);
  });
});

// ---------------------------------------------------------------------------------------------
// downloadAudio com página falsa
// ---------------------------------------------------------------------------------------------

interface FMenu { kind: 'menu'; reaction: boolean; connected: boolean; items: FItem[] }
interface FItem { kind: 'item'; label: string; menu: FMenu }
interface FButton { kind: 'button'; id: string }
type M = FMenu | FItem | FButton;

interface FakeOptions {
  header?: string | null;
  below?: number | null;
  hidden?: boolean;
  messages?: Record<string, RawMessage>;
  position?: 'visible' | 'above' | 'below';
  /** A seta aparece com o ponteiro por cima (padrão true). */
  button?: boolean;
  /** A seta / o botão direito abrem os menus (padrão true). */
  opens?: boolean;
  /** Abre também a barra de reações (padrão true, como no WhatsApp). */
  reactionBar?: boolean;
  /** Abre dois menus com itens. */
  twoItemMenus?: boolean;
  labels?: string[];
  /** Os menus somem depois do clique num item (padrão true). */
  closesOnClick?: boolean;
  noBubble?: boolean;
  slowMenuMs?: number;
  /** Rótulo do botão de reproduzir (padrão "Reproduzir mensagem de voz"). */
  play?: string | null;
  /** O rótulo depois do clique em "Baixar" (padrão: o mesmo). */
  playAfterClick?: string | null;
  /**
   * O clique lança: na seta antes de abrir o menu ('button'), na seta depois de abrir o menu ('button-after-open') ou no item
   * depois do clique ter acontecido ('item').
   */
  throwOn?: 'button' | 'button-after-open' | 'item';
}

interface Fake {
  page: AudioPage<string, M>;
  events: string[];
  unhovers: { id: string; after: number }[];
  menus: FMenu[];
  header: string | null;
  messages: Record<string, RawMessage>;
  play: string | null;
  playReads: number;
}

const V1 = 'V1';
const MSGS: Record<string, RawMessage> = {
  V1: raw('V1'),
  V2: raw('V2', { dir: 'out', media: { kind: 'audio' } }),
  T1: raw('T1', { text: 'Oi! Tudo bem?', media: null, preAuthor: 'Lia Inventada' }),
  I1: raw('I1', { media: { kind: 'image' } }),
};

function fakeAudioPage(o: FakeOptions = {}): Fake {
  const hovered = new Set<string>();
  const f: Fake = {
    page: undefined as unknown as AudioPage<string, M>, events: [], unhovers: [], menus: [],
    header: o.header === undefined ? 'Lia Inventada' : o.header, messages: { ...(o.messages ?? MSGS) },
    play: o.play === undefined ? 'Reproduzir mensagem de voz' : o.play, playReads: 0,
  };
  const itemMenu = (): FMenu => {
    const menu: FMenu = { kind: 'menu', reaction: false, connected: true, items: [] };
    menu.items = (o.labels ?? VOICE_MENU_LABELS).map((label) => ({ kind: 'item', label, menu }));
    return menu;
  };
  const mount = (): void => {
    if (o.opens === false) return;
    if (o.reactionBar !== false) f.menus.push({ kind: 'menu', reaction: true, connected: true, items: [] });
    f.menus.push(itemMenu());
    if (o.twoItemMenus) f.menus.push(itemMenu());
  };
  f.page = {
    headerTitle: () => f.header,
    isHidden: () => o.hidden ?? false,
    unreadBelow: () => o.below ?? null,
    findMessage: (id) => (f.messages[id] ? { id, el: id, read: f.messages[id]! } : null),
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
      if (o.slowMenuMs) await pace.sleep(o.slowMenuMs);
      mount();
      return true;
    },
    async click(el, pace) {
      if (el.kind === 'button') {
        if (o.throwOn === 'button') throw new Error('falha simulada da página');
        f.events.push('button:' + el.id);
        if (o.slowMenuMs) await pace.sleep(o.slowMenuMs);
        mount();
        if (o.throwOn === 'button-after-open') throw new Error('falha simulada da página');
      } else if (el.kind === 'item') {
        f.events.push('item:' + el.label);
        if (o.throwOn === 'item') throw new Error('falha simulada da página');
        if (o.playAfterClick !== undefined) f.play = o.playAfterClick;
        if (o.closesOnClick !== false) for (const m of f.menus) m.connected = false;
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
      f.events.push('escape');
      // Como no WhatsApp: o primeiro Escape fecha a barra de reações; o menu de itens só fecha no seguinte.
      const bar = f.menus.find((m) => m.reaction && m.connected);
      if (bar) bar.connected = false;
      else menu.connected = false;
      return true;
    },
    playLabel() {
      f.playReads++;
      return f.play;
    },
  };
  return f;
}

const opts = (extra: object = {}) => ({ chat: 'Lia Inventada', id: V1, allowUnread: false, ...extra });

/** Invariantes de todo teste: só "Baixar" é clicado; Escape só em menu nosso e aberto, nunca depois do clique no item. */
function expectInvariants(events: string[]): void {
  const itemAt = events.findIndex((e) => e.startsWith('item:'));
  events.forEach((e, i) => {
    if (e.startsWith('item:')) expect(['item:Baixar', 'item:Download']).toContain(e);
    expect(e).not.toMatch(/^(escape-dead|click-menu)$/);
    if (itemAt >= 0 && i > itemAt) expect(e).not.toMatch(/^escape/);
  });
  expect(events.filter((e) => e.startsWith('item:')).length).toBeLessThanOrEqual(1);
}

/** Uma pausa depois de o menu abrir (para simular a tela mudando entre a escolha do item e o clique). */
function afterMenuOpens(f: Fake, change: () => void): Pace {
  let done = false;
  return fakePace(7, () => {
    if (!done && f.menus.some((m) => m.connected && m.items.length > 0)) {
      done = true;
      change();
    }
  });
}

describe('downloadAudio (página falsa)', () => {
  it('pela seta do menu: ponteiro no balão, seta, "Baixar"; tira o ponteiro no fim', async () => {
    const f = fakeAudioPage();
    const r = await downloadAudio(f.page, fakePace(), opts());
    expect(r).toEqual({ chat: 'Lia Inventada', id: V1, fromMe: false, duration: '0:12', via: 'button' });
    expect(f.events).toEqual(['hover:V1', 'button:V1', 'item:Baixar']);
    expect(f.unhovers).toEqual([{ id: V1, after: 3 }]);
    // O botão de reproduzir só é lido (antes e depois do clique).
    expect(f.playReads).toBe(2);
    expectInvariants(f.events);
  });

  it('mensagem de voz minha, sem duração: fromMe true, sem duration; "Download" também vale', async () => {
    const f = fakeAudioPage({ labels: ['Reply', 'Download', 'Delete'] });
    expect(await downloadAudio(f.page, fakePace(), opts({ id: 'V2' }))).toEqual({ chat: 'Lia Inventada', id: 'V2', fromMe: true, via: 'button' });
    expect(f.events).toEqual(['hover:V2', 'button:V2', 'item:Download']);
  });

  it('direção desconhecida: sem fromMe', async () => {
    const f = fakeAudioPage({ messages: { V1: raw('V1', { dir: 'unknown' }) } });
    const r = await downloadAudio(f.page, fakePace(), opts());
    expect(r).not.toHaveProperty('fromMe');
    expect(r).toMatchObject({ via: 'button' });
  });

  it('sem a seta: botão direito no balão (via contextmenu)', async () => {
    const f = fakeAudioPage({ button: false });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ via: 'contextmenu' });
    expect(f.events).toEqual(['hover:V1', 'right:V1', 'item:Baixar']);
    expect(f.unhovers).toHaveLength(1);
    expectInvariants(f.events);
  });

  it('menu sem "Baixar": dois Escape (barra de reações e menu de itens), MENU_ITEM_NOT_FOUND, nenhum item clicado', async () => {
    const f = fakeAudioPage({ labels: ['Responder', 'Reagir', 'Encaminhar', 'Apagar'] });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(f.events).toEqual(['hover:V1', 'button:V1', 'escape', 'escape']);
    expect(f.menus.every((m) => !m.connected)).toBe(true);
    expect(f.unhovers).toEqual([{ id: V1, after: 4 }]);
    expectInvariants(f.events);
  });

  it('dois itens "Baixar" (ou dois menus de itens): fecha sem clicar em nenhum item', async () => {
    const f = fakeAudioPage({ labels: ['Baixar', 'Responder', 'Download'] });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(f.events.filter((e) => e.startsWith('item:'))).toEqual([]);
    const g = fakeAudioPage({ twoItemMenus: true });
    expect(await downloadAudio(g.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'DOWNLOAD_FAILED' } });
    expect(g.events.filter((e) => e.startsWith('item:'))).toEqual([]);
    expectInvariants(f.events);
    expectInvariants(g.events);
  });

  it('o menu não abre: DOWNLOAD_FAILED sem Escape nem item; só a barra de reações: MENU_ITEM_NOT_FOUND', async () => {
    const f = fakeAudioPage({ opens: false });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'DOWNLOAD_FAILED' } });
    expect(f.events).toEqual(['hover:V1', 'button:V1']);
    expect(f.unhovers).toHaveLength(1);
    const g = fakeAudioPage({ labels: [] });
    expect(await downloadAudio(g.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expectInvariants(g.events);
  });

  it('sem balão para o ponteiro: DOWNLOAD_FAILED sem nenhum evento', async () => {
    const f = fakeAudioPage({ noBubble: true });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ ok: false, error: { code: 'DOWNLOAD_FAILED' } });
    expect(f.events).toEqual([]);
    expect(f.unhovers).toEqual([]);
  });

  it('conferências antes de tudo, sem nenhum evento nem rolagem', async () => {
    const cases: [FakeOptions, object, string][] = [
      [{ header: 'Caio Inventado' }, {}, 'CHAT_MISMATCH'],
      [{ header: null }, {}, 'CHAT_MISMATCH'],
      [{ below: 3 }, {}, 'CHAT_UNREAD'],
      [{}, { id: 'NAO_MONTADA' }, 'MESSAGE_NOT_FOUND'],
      [{}, { id: 'T1' }, 'NOT_A_VOICE_MESSAGE'],
      [{}, { id: 'I1' }, 'NOT_A_VOICE_MESSAGE'],
      [{ position: 'below' }, {}, 'MESSAGE_NOT_FOUND'],
      [{ position: 'below', below: 0 }, {}, 'MESSAGE_NOT_FOUND'],
    ];
    for (const [o, extra, code] of cases) {
      const f = fakeAudioPage(o);
      const r = await downloadAudio(f.page, fakePace(), opts(extra));
      expect(r, JSON.stringify([o, extra])).toMatchObject({ ok: false, error: { code } });
      expect(f.events).toEqual([]);
      expect(f.unhovers).toEqual([]);
      // Nenhuma mensagem de erro traz conteúdo da tela.
      expect(JSON.stringify(r)).not.toMatch(/Lia Inventada|Caio Inventado|Tudo bem/);
    }
  });

  it('com allowUnread: não lidas abaixo não impedem uma mensagem visível; acima: rola para cima sem allowUnread', async () => {
    const f = fakeAudioPage({ below: 2 });
    expect(await downloadAudio(f.page, fakePace(), opts({ allowUnread: true }))).toMatchObject({ via: 'button' });
    expect(f.events).toEqual(['hover:V1', 'button:V1', 'item:Baixar']);
    const g = fakeAudioPage({ position: 'above' });
    expect(await downloadAudio(g.page, fakePace(), opts())).toMatchObject({ via: 'button' });
    expect(g.events[0]).toBe('scroll:V1');
  });

  it('mensagem abaixo da tela: MESSAGE_NOT_FOUND sem rolar para baixo, mesmo com allowUnread', async () => {
    for (const o of [{ below: 2, position: 'below' }, { position: 'below' }, { position: 'below', below: 0 }] as FakeOptions[]) {
      const f = fakeAudioPage(o);
      const r = await downloadAudio(f.page, fakePace(), opts({ allowUnread: true }));
      expect(r, JSON.stringify(o)).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
      expect(f.events).toEqual([]);
      expect(f.unhovers).toEqual([]);
      expect(JSON.stringify(r)).toMatch(/nunca rola para baixo/);
    }
  });

  it('a mensagem fica abaixo da tela durante a pausa antes do menu: MESSAGE_NOT_FOUND, nada é tocado', async () => {
    let calls = 0;
    const f = fakeAudioPage();
    f.page.position = () => (++calls === 1 ? 'visible' : 'below');
    expect(await downloadAudio(f.page, fakePace(), opts({ allowUnread: true }))).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(f.events).toEqual([]);
  });

  it('a tela muda na pausa antes de abrir o menu: nada é tocado', async () => {
    for (const change of [
      (f: Fake) => { f.header = 'Caio Inventado'; },
      (f: Fake) => { delete f.messages.V1; },
      (f: Fake) => { f.messages.V1 = raw('V1', { media: { kind: 'image' } }); },
    ]) {
      const f = fakeAudioPage();
      let first = true;
      const pace = fakePace(7, () => { if (first) { first = false; change(f); } });
      const r = await downloadAudio(f.page, pace, opts());
      expect(r).toMatchObject({ ok: false });
      expect(f.events).toEqual([]);
      expect(f.unhovers).toEqual([]);
    }
  });

  it('conferência antes do clique: a tela mudou depois de o menu abrir → fecha os menus e erro, sem clicar no item', async () => {
    const cases: [(f: Fake) => void, string][] = [
      [(f) => { f.header = 'Caio Inventado'; }, 'CHAT_MISMATCH'],
      [(f) => { delete f.messages.V1; }, 'MESSAGE_NOT_FOUND'],
      [(f) => { f.messages.V1 = raw('V1', { text: 'Oi', media: null }); }, 'DOWNLOAD_FAILED'],
      [(f) => { const m = f.menus.find((x) => x.items.length > 0)!; m.items[2]!.label = 'Apagar'; }, 'DOWNLOAD_FAILED'],
      [(f) => { const m = f.menus.find((x) => x.items.length > 0)!; m.items = m.items.map((i) => ({ ...i })); }, 'DOWNLOAD_FAILED'],
    ];
    for (const [change, code] of cases) {
      const f = fakeAudioPage();
      const r = await downloadAudio(f.page, afterMenuOpens(f, () => change(f)), opts());
      expect(r, code).toMatchObject({ ok: false, error: { code } });
      expect(f.events.filter((e) => e.startsWith('item:'))).toEqual([]);
      expect(f.events.filter((e) => e === 'escape').length).toBeGreaterThan(0);
      expect(f.unhovers).toHaveLength(1);
      expectInvariants(f.events);
    }
  });

  it('o menu fechou sozinho antes do clique: DOWNLOAD_FAILED, sem item e sem Escape num menu fechado', async () => {
    const f = fakeAudioPage();
    const r = await downloadAudio(f.page, afterMenuOpens(f, () => { for (const m of f.menus) m.connected = false; }), opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'DOWNLOAD_FAILED' } });
    expect(f.events).toEqual(['hover:V1', 'button:V1']);
    expectInvariants(f.events);
  });

  it('o estado do player muda depois do clique: playStateChanged; sem botão depois, não', async () => {
    const f = fakeAudioPage({ playAfterClick: 'Pausar mensagem de voz' });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ playStateChanged: true, via: 'button' });
    const g = fakeAudioPage({ playAfterClick: null });
    expect(await downloadAudio(g.page, fakePace(), opts())).not.toHaveProperty('playStateChanged');
    const h = fakeAudioPage({ play: null, playAfterClick: 'Pause voice message' });
    expect(await downloadAudio(h.page, fakePace(), opts())).toMatchObject({ playStateChanged: true });
    // Nenhum clique além da seta e de "Baixar" (o botão de reproduzir nunca é tocado).
    for (const x of [f, g, h]) expect(x.events).toEqual(['hover:V1', 'button:V1', 'item:Baixar']);
  });

  it('o menu fica na página depois do clique: menuLeftOpen e nenhum Escape', async () => {
    const f = fakeAudioPage({ closesOnClick: false });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ menuLeftOpen: true });
    expect(f.events).toEqual(['hover:V1', 'button:V1', 'item:Baixar']);
    expectInvariants(f.events);
  });

  it('o clique lança antes de o menu abrir: a exceção segue, o ponteiro sai do balão, nenhum Escape', async () => {
    const f = fakeAudioPage({ throwOn: 'button' });
    await expect(downloadAudio(f.page, fakePace(), opts())).rejects.toThrow('falha simulada');
    expect(f.events).toEqual(['hover:V1']);
    expect(f.unhovers).toEqual([{ id: V1, after: 1 }]);
  });

  it('o clique lança com o menu já aberto: fecha os menus que abrimos (Escape), tira o ponteiro e a exceção segue', async () => {
    const f = fakeAudioPage({ throwOn: 'button-after-open' });
    await expect(downloadAudio(f.page, fakePace(), opts())).rejects.toThrow('falha simulada');
    expect(f.events).toEqual(['hover:V1', 'button:V1', 'escape', 'escape']);
    expect(f.menus.every((m) => !m.connected)).toBe(true);
    expect(f.unhovers).toEqual([{ id: V1, after: 4 }]);
    expectInvariants(f.events);
  });

  it('o clique em "Baixar" lança: nunca Escape depois dele; o ponteiro sai e a exceção segue', async () => {
    const f = fakeAudioPage({ throwOn: 'item' });
    await expect(downloadAudio(f.page, fakePace(), opts())).rejects.toThrow('falha simulada');
    expect(f.events).toEqual(['hover:V1', 'button:V1', 'item:Baixar']);
    expect(f.menus.some((m) => m.connected)).toBe(true);
    expect(f.unhovers).toEqual([{ id: V1, after: 3 }]);
    expectInvariants(f.events);
  });

  it('aba escondida: tabHidden, sem pausas de olhar', async () => {
    const f = fakeAudioPage({ hidden: true });
    expect(await downloadAudio(f.page, fakePace(), opts())).toMatchObject({ tabHidden: true });
  });

  it('prazo: menu lento demais → fecha sem clicar; nunca passa do prazo', async () => {
    const f = fakeAudioPage({ slowMenuMs: DOWNLOAD_AUDIO_DEADLINE_MS - MIN_TIME_TO_CLICK_DOWNLOAD_MS - 1_000 });
    const pace = fakePace();
    expect(await downloadAudio(f.page, pace, opts())).toMatchObject({ ok: false, error: { code: 'DOWNLOAD_FAILED' } });
    expect(f.events.filter((e) => e.startsWith('item:'))).toEqual([]);
    expect(pace.now()).toBeLessThanOrEqual(DOWNLOAD_AUDIO_DEADLINE_MS);
    expectInvariants(f.events);
    // Pouco prazo desde o começo: nem passa o ponteiro.
    const g = fakeAudioPage();
    expect(await downloadAudio(g.page, fakePace(), opts({ deadlineMs: MIN_TIME_TO_OPEN_DOWNLOAD_MENU_MS - 1 }))).toMatchObject({ ok: false, error: { code: 'DOWNLOAD_FAILED' } });
    expect(g.events).toEqual([]);
    // Sem nada lento, tudo cabe no prazo.
    for (const o of [{}, { button: false }, { labels: ['Apagar'] }, { closesOnClick: false }] as FakeOptions[]) {
      const h = fakeAudioPage(o);
      const p = fakePace();
      await downloadAudio(h.page, p, opts());
      expect(p.now(), JSON.stringify(o)).toBeLessThanOrEqual(DOWNLOAD_AUDIO_DEADLINE_MS);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Fixture (jsdom): um WhatsApp falso com uma mensagem de voz, que reage aos eventos como o de verdade
// ---------------------------------------------------------------------------------------------

const VOICE_IN = '3EB0C0DE0000VOZ0IN01';
const VOICE_OUT = '3EB0C0DE0000VOZOUT01';
const TEXT_IN = MESSAGES[0]!.id;

interface FakeWhatsAppOptions {
  button?: boolean;
  labels?: readonly string[];
  closesOnClick?: boolean;
  /** O clique em "Baixar" faz o botão do player virar "Pausar" (bug simulado). */
  playsOnDownload?: boolean;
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
    const app = document.querySelector('#app')!;
    app.insertAdjacentHTML('beforeend', REACTION_BAR_HTML);
    app.insertAdjacentHTML('beforeend', messageMenuHtml(o.labels ?? VOICE_MENU_LABELS));
    (document.querySelector('[data-fake-layer="items"] [role="menuitem"]') as HTMLElement | null)?.focus();
    menuFor = idOf(bubble);
  };
  // Qualquer evento que chegue a um controle do player (o alvo dentro do ptt_audio_body) é registrado: nunca pode acontecer.
  const playerTypes = ['pointerover', 'pointerenter', 'pointerdown', 'pointerup', 'pointermove', 'mouseover', 'mouseenter', 'mousedown', 'mouseup',
    'mousemove', 'click', 'auxclick', 'contextmenu', 'keydown', 'keyup', 'focus'];
  for (const type of playerTypes) {
    document.addEventListener(type, (e) => {
      if ((e.target as Element).closest?.('[data-testid="ptt_audio_body"]')) log.push('player:' + type);
    }, opt);
  }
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
      if (label === 'Baixar' && menuFor) {
        log.push('download:' + menuFor);
        if (o.playsOnDownload) {
          document.querySelector('[data-id="' + menuFor + '"] [data-testid="ptt_audio_body"] button[aria-label]')!.setAttribute('aria-label', 'Pausar mensagem de voz');
        }
      }
      if (o.closesOnClick !== false) layers().forEach((l) => l.remove());
      return;
    }
    log.push('click:' + (t.closest('[data-id]') ? 'message' : t.localName));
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
    const bar = document.querySelector('[data-fake-layer="reactions"]');
    if (bar) bar.remove();
    else document.querySelector('[data-fake-layer="items"]')?.remove();
  }, opt);
  dispose = () => ac.abort();
  return log;
}

/** Nada fora do roteiro: nenhum evento no player, nenhum clique no balão ou em outro lugar, nenhuma tecla além do Escape no menu. */
function expectClean(log: string[]): void {
  const itemAt = log.findIndex((e) => e.startsWith('item:'));
  log.forEach((e, i) => {
    expect(e).not.toMatch(/^(player:|click:|key:|escape-outside)/);
    if (e.startsWith('item:')) expect(e).toBe('item:Baixar');
    if (itemAt >= 0 && i > itemAt) expect(e).not.toBe('escape');
  });
}

const POINTER_OUT = ['pointerout', 'pointerleave', 'mouseout', 'mouseleave'];

describe('answerDownloadAudio (fixture com o WhatsApp falso)', () => {
  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    // Sem não lidas abaixo da tela (a fixture tem o botão com 2).
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!.insertAdjacentHTML(
      'beforeend',
      rawMessageRow({ id: VOICE_IN, out: false, first: true, body: pttBody(true) }) + rawMessageRow({ id: VOICE_OUT, out: true, first: true, body: pttBody(false) }),
    );
  });
  afterEach(() => {
    dispose?.();
    dispose = null;
  });

  it('baixa uma mensagem de voz recebida: ponteiro no balão, seta, "Baixar"; nenhum evento no player; o ponteiro sai', async () => {
    const log = installFakeWhatsApp();
    const r = await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_IN }, fakePace());
    expect(r).toEqual({ chat: 'Ana Exemplo', id: VOICE_IN, fromMe: false, duration: '0:12', via: 'button' });
    expect(log).toEqual(['hover:' + VOICE_IN, 'button:' + VOICE_IN, 'item:Baixar', 'download:' + VOICE_IN, ...POINTER_OUT]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    // O player continua como estava.
    expect(document.querySelector('[data-id="' + VOICE_IN + '"] [data-testid="ptt_audio_body"] button')!.getAttribute('aria-label')).toBe('Reproduzir mensagem de voz');
    expectClean(log);
  });

  it('mensagem de voz minha (barra sem testid): fromMe true', async () => {
    const log = installFakeWhatsApp();
    expect(await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_OUT }, fakePace())).toMatchObject({ fromMe: true, duration: '0:12' });
    expectClean(log);
  });

  it('sem a seta: botão direito no balão (no msg-container, nunca no player)', async () => {
    const log = installFakeWhatsApp({ button: false });
    expect(await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_IN }, fakePace())).toMatchObject({ via: 'contextmenu' });
    expect(log).toEqual(['hover:' + VOICE_IN, 'contextmenu:' + VOICE_IN, 'item:Baixar', 'download:' + VOICE_IN, ...POINTER_OUT]);
    expectClean(log);
  });

  it('menu sem "Baixar": dois Escape dentro dos menus, MENU_ITEM_NOT_FOUND, nenhum item clicado', async () => {
    const log = installFakeWhatsApp({ labels: ['Responder', 'Reagir', 'Encaminhar', 'Apagar'] });
    expect(await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_IN }, fakePace())).toMatchObject({ ok: false, error: { code: 'MENU_ITEM_NOT_FOUND' } });
    expect(log).toEqual(['hover:' + VOICE_IN, 'button:' + VOICE_IN, 'escape', 'escape', ...POINTER_OUT]);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expectClean(log);
  });

  it('o player muda de estado depois do clique: playStateChanged', async () => {
    const log = installFakeWhatsApp({ playsOnDownload: true });
    expect(await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_IN }, fakePace())).toMatchObject({ playStateChanged: true });
    expectClean(log);
  });

  it('o menu fica na página depois do clique: menuLeftOpen, nenhum Escape', async () => {
    const log = installFakeWhatsApp({ closesOnClick: false });
    expect(await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_IN }, fakePace())).toMatchObject({ menuLeftOpen: true });
    expect(log).toEqual(['hover:' + VOICE_IN, 'button:' + VOICE_IN, 'item:Baixar', 'download:' + VOICE_IN, ...POINTER_OUT]);
  });

  it('mensagem de texto, não montada, conversa errada, não lidas, parâmetros inválidos, sem conversa: nada sai', async () => {
    const log = installFakeWhatsApp();
    const call = (p: unknown) => answerDownloadAudio(document, p, fakePace());
    expect(await call({ chat: 'Ana Exemplo', id: TEXT_IN })).toMatchObject({ ok: false, error: { code: 'NOT_A_VOICE_MESSAGE' } });
    expect(await call({ chat: 'Ana Exemplo', id: '3A11C0DE0000AAAA0000' })).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(await call({ chat: 'Ana Exemplo', id: 'NAO_EXISTE' })).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(await call({ chat: 'Outra Pessoa', id: VOICE_IN })).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    expect(await call({ chat: 'Ana Exemplo', id: VOICE_IN, text: 'x' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await call({ chat: 'Ana Exemplo' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const body = document.querySelector('[data-testid="conversation-panel-body"] [role="button"][aria-label="Rolar para baixo"]');
    body?.insertAdjacentHTML('afterbegin', '<span data-testid="icon-unread-count" aria-label="1 mensagem não lida"><span>1</span></span>');
    expect(await call({ chat: 'Ana Exemplo', id: VOICE_IN })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    document.querySelector('#main')!.remove();
    expect(await call({ chat: 'Ana Exemplo', id: VOICE_IN })).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
    expect(log).toEqual([]);
  });

  it('outra operação na aba: BUSY sem tocar em nada', async () => {
    const log = installFakeWhatsApp();
    let release!: () => void;
    const held = exclusive(() => new Promise<void>((r) => { release = r; }));
    expect(await answerDownloadAudio(document, { chat: 'Ana Exemplo', id: VOICE_IN }, fakePace())).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await held;
    expect(log).toEqual([]);
  });

  it('a página: a seta dentro do player nunca é aceita; um clique num controle do player é recusado', async () => {
    const page = domDownloadPage(document)!;
    const row = page.findMessage(VOICE_IN)!;
    const body = document.querySelector('[data-id="' + VOICE_IN + '"] [data-testid="ptt_audio_body"]')!;
    body.insertAdjacentHTML('beforeend', MESSAGE_MENU_BUTTON_HTML);
    expect(page.menuButton(row)).toBeNull();
    const play = body.querySelector('button[aria-label]')!;
    await expect(page.click(play, fakePace())).rejects.toThrow();
    expect(page.playLabel(row)).toBe('Reproduzir mensagem de voz');
    expect(page.findMessage(TEXT_IN)).not.toBeNull();
    expect(page.playLabel(page.findMessage(TEXT_IN)!)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte
// ---------------------------------------------------------------------------------------------

describe('código-fonte do audio.ts', () => {
  const code = audioSource;
  const fn = code.slice(code.indexOf('export async function downloadAudio'), code.indexOf('// Página de verdade'));
  const noComments = (s: string): string => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

  it('os únicos cliques: a seta do menu e o item achado por DOWNLOAD_LABELS', () => {
    expect([...fn.matchAll(/page\.click\(([^,)]+)/g)].map((m) => m[1])).toEqual(['button', 'item.el']);
    expect(fn).toContain('const item = pick.item;');
    expect(fn).toContain('const pick = pickDownloadItem(page.menuItems(menu));');
    expect(code).toMatch(/const hits = items\.filter\(\(i\) => DOWNLOAD_LABELS\.has\(i\.label\)\);/);
    // Nenhum outro rótulo de item aparece no código (nem como texto).
    for (const label of ['Responder', 'Encaminhar', 'Apagar', 'Fixar', 'Reagir', 'Favoritar', 'Copiar', 'Forward', 'Delete', 'Reply']) {
      expect(code, label).not.toContain("'" + label + "'");
    }
    // A função não chama os eventos diretamente: tudo passa pela página.
    for (const f of ['humanClick(', 'humanRightClick(', 'humanHover(', 'pressEscape(', 'dispatchEvent(']) expect(fn, f).not.toContain(f);
  });

  it('nunca toca no player: sem seletores do player no código, o botão de reproduzir só é lido', () => {
    const live = noComments(code);
    for (const s of ['ptt-playback-speed-btn', 'ptt-message-waveform', 'ptt_audio_body', 'role="slider"', 'audioPlay', 'audioProgress']) {
      expect(live, s).not.toContain(s);
    }
    // O rótulo do player só sai de readAudioPlayLabel (leitura do aria-label) e de page.playLabel (que o chama).
    expect([...live.matchAll(/playLabel\(/g)].length).toBeGreaterThan(0);
    expect(live).not.toMatch(/click\([^)]*play/i);
    expect(live).not.toMatch(/(hover|rightClick|escape)\([^)]*play/i);
    // A seta nunca é aceita dentro do player e o clique recusa os controles dele.
    expect(code).toContain('return button && !isInsideAudioPlayer(button) ? button : null;');
    expect(code).toContain("if (isInsideAudioPlayer(el)) throw new Error(");
  });

  it('depois do clique em "Baixar", nenhum Escape (nem no tratamento de exceção, que só fecha menus antes do clique)', () => {
    const clickAt = fn.indexOf('await page.click(item.el, pace);');
    const catchAt = fn.indexOf('} catch (err) {');
    expect(clickAt).toBeGreaterThan(0);
    expect(catchAt).toBeGreaterThan(clickAt);
    const noStrings = (s: string): string => s.replace(/\/\/.*$/gm, '').replace(/'(?:[^'\\]|\\.)*'/g, "''");
    expect(noStrings(fn.slice(clickAt, catchAt))).not.toMatch(/escape|close\(|closeOpenedMenus|pressEscape/i);
    // A marca vem antes do clique, e o fechamento na exceção só roda sem ela.
    expect(fn.slice(clickAt - 40, clickAt)).toContain('clicked = true;');
    const handler = noStrings(fn.slice(catchAt));
    expect(handler.indexOf('if (!clicked) {')).toBeGreaterThanOrEqual(0);
    expect(handler.indexOf('if (!clicked) {')).toBeLessThan(handler.indexOf('closeOpenedMenus'));
    expect(handler.match(/closeOpenedMenus/g)).toHaveLength(1);
  });

  it('nunca digita, nunca usa partes internas do WhatsApp, nem .click() nativo, nem busca a mídia', () => {
    expect(code).not.toMatch(/execCommand|insertText|keypress|['"`]Enter['"`]|submit|dispatchCharKey|dispatchEditInput/);
    expect(code).not.toMatch(/\.click\(\)/);
    expect(code).not.toMatch(/window\.Store|webpack|wa-js|__reactProps|__reactFiber/i);
    expect(code).not.toMatch(/fetch\(|blob:|URL\.createObjectURL|chrome\.downloads|<audio|HTMLAudioElement|\.play\(\)/);
  });
});
