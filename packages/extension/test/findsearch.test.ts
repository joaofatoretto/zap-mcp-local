// @vitest-environment jsdom
// Sessão 1.6, fase 2: open_chat, mark_unread e mark_read acham conversas fora das linhas montadas pela pesquisa da lista (hipóteses
// A1/A2 do openchat.ts), sempre limpando a pesquisa; e homônimas sem index são sempre CHAT_AMBIGUOUS. Nomes todos inventados.
import { MARK_UNREAD_DEADLINE_MS, OPEN_CHAT_DEADLINE_MS } from '@zap/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { readChatRow } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import { answerMarkUnread, answerMenuProbe } from '../src/chatmenu';
import { answerMarkRead } from '../src/markread';
import { FIND_SEARCH, answerOpenChat } from '../src/openchat';
import { CONTEXT_BUTTON_HTML, MARKED_UNREAD_BADGE_HTML, ROW_MENU_LABELS, ROW_MENU_LABELS_UNREAD, menuHtml } from './fixtures/chatmenu-2026-12';
import { fakeEditor } from './fixtures/search-editor';
import { CHAT_ROWS, WHATSAPP_APP_HTML, chatRow } from './fixtures/whatsapp-2026-12';
import type { ChatRowSpec } from './fixtures/whatsapp-2026-12';

/** Conversas que a lista não monta: só aparecem na pesquisa (com um data-chatlist-index que não é a posição na lista, A2). */
const FAR: ChatRowSpec[] = [
  { index: 3, title: 'Zeca Distante', time: '02/11/2026', preview: 'Até mais' },
  { index: 4, title: 'Yara Longe', time: '01/11/2026', preview: 'Responde quando der', unreadLabel: '1 mensagem não lida', unreadText: '1' },
  { index: 5, title: 'Wanda Marcada', time: '30/10/2026', preview: 'Ok', unreadLabel: 'Não lidas' },
  { index: 6, title: 'Xande Repetido', time: '29/10/2026', preview: 'Primeiro' },
  { index: 7, title: 'Xande Repetido', time: '28/10/2026', preview: 'Segundo' },
];

/** Pace falso; slow estica cada espera (como os timers lentos de uma página pesada). */
function fakePace(seed = 13, slow = 1) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { now += ms * slow; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

const SEARCH_INPUT = '[data-testid="chat-list-search-container"] input';
const input = (): HTMLInputElement => document.querySelector(SEARCH_INPUT) as HTMLInputElement;
const header = (): string => document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.textContent ?? '';

let dispose: (() => void) | null = null;
afterEach(() => {
  dispose?.();
  dispose = null;
  document.body.innerHTML = '';
  Reflect.deleteProperty(document, 'visibilityState');
});

interface FakeOptions {
  /** O clique numa linha abre a conversa (padrão true). */
  opens?: boolean;
  /** Linhas a mais na lista (homônimas montadas). */
  extraRows?: ChatRowSpec[];
  /** Depois do clique em "Marcar como não lida", aparece uma homônima marcada nos resultados. */
  twinAfterMark?: boolean;
}

/**
 * WhatsApp falso: a pesquisa filtra a lista e as conversas distantes pelo texto da caixa (com um cabeçalho de seção antes) e volta a
 * lista quando a caixa esvazia; clicar numa linha abre a conversa (o título do cabeçalho muda); o menu da linha abre pela seta, os
 * itens marcam/desmarcam, Escape dentro do menu fecha. Registra tudo o que a página viu, na ordem.
 */
function installFakeWhatsApp(o: FakeOptions = {}): string[] {
  document.body.innerHTML = WHATSAPP_APP_HTML;
  const log: string[] = [];
  const ac = new AbortController();
  const opt = { capture: true, signal: ac.signal };
  const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
  if (o.extraRows) grid.insertAdjacentHTML('beforeend', o.extraRows.map(chatRow).join(''));
  const all = grid.innerHTML;
  const titleOf = (row: Element | null): string => row?.querySelector('[data-testid="cell-frame-title"] span[title]')?.getAttribute('title') ?? '?';
  input().addEventListener('input', () => {
    const q = input().value.toLowerCase();
    log.push('search:' + q.length);
    // Como na sonda: cabeçalho "Conversas", as conversas, e "Mensagens" com mensagens achadas (legíveis, com o nome da conversa).
    const hits = [...CHAT_ROWS, ...FAR].filter((r) => r.title.toLowerCase().includes(q));
    grid.innerHTML = q === '' ? all
      : '<div role="row"><h2><span>Conversas</span></h2></div>' + hits.map(chatRow).join('')
        + '<div role="row"><h2><span>Mensagens</span></h2></div>' + hits.map((r) => chatRow({ ...r, index: 90, preview: 'trecho inventado' })).join('');
  }, opt);
  let menuRow: Element | null = null;
  const closeMenu = (): void => document.querySelectorAll('[data-fake-layer]').forEach((l) => l.remove());
  document.addEventListener('mouseover', (e) => {
    const t = e.target as Element;
    const cell = t.closest('[data-testid="cell-frame-container"]');
    if (!cell) return;
    if (t === cell) log.push('hover:' + titleOf(cell.closest('[role="row"]')));
    const slot = cell.querySelector('[role="gridcell"][aria-colindex="1"] > span:nth-child(3)');
    if (slot && !slot.querySelector('[data-testid="context-btn"]')) slot.innerHTML = CONTEXT_BUTTON_HTML;
  }, opt);
  document.addEventListener('click', (e) => {
    const t = e.target as Element;
    const btn = t.closest('[data-testid="context-btn"]');
    if (btn) {
      menuRow = btn.closest('[role="row"]');
      log.push('button:' + titleOf(menuRow));
      const read = menuRow ? readChatRow(menuRow) : null;
      const labels = read && (read.item.unread || read.item.markedUnread) ? ROW_MENU_LABELS_UNREAD : ROW_MENU_LABELS;
      const layer = document.createElement('div');
      layer.setAttribute('data-fake-layer', '');
      layer.innerHTML = menuHtml(labels);
      document.querySelector('#app')!.appendChild(layer);
      (layer.querySelector('[role="menuitem"]') as HTMLElement).focus();
      return;
    }
    const item = t.closest('[role="menuitem"]');
    if (item) {
      const label = item.getAttribute('aria-label') ?? '';
      log.push('item:' + label);
      const slot = menuRow?.querySelector('[role="gridcell"][aria-colindex="1"] > span:first-child');
      if (label === 'Marcar como não lida' && slot) {
        slot.insertAdjacentHTML('beforeend', MARKED_UNREAD_BADGE_HTML);
        if (o.twinAfterMark) {
          // Na seção "Conversas", logo abaixo da linha marcada.
          menuRow!.insertAdjacentHTML('afterend', chatRow({ ...FAR[0]!, index: 9, unreadLabel: 'Não lidas' }));
        }
      }
      if (label === 'Marcar como lida') menuRow?.querySelector('[data-testid="icon-unread-count"]')?.parentElement?.remove();
      closeMenu();
      return;
    }
    if (t === input()) {
      log.push('click:search');
      return;
    }
    const row = t.closest('[role="row"]');
    log.push('click:' + (row ? 'row:' + titleOf(row) : t.localName));
    if (row && o.opens !== false) document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.textContent = titleOf(row);
  }, opt);
  document.addEventListener('contextmenu', () => log.push('contextmenu'), opt);
  for (const type of ['keydown', 'keyup', 'keypress']) {
    document.addEventListener(type, (e) => {
      const k = (e as KeyboardEvent).key;
      const inMenu = (e.target as Element).closest('[role="menu"]') !== null;
      if (type === 'keydown' && k === 'Escape' && inMenu) {
        log.push('escape');
        closeMenu();
      } else if (!(type === 'keyup' && k === 'Escape' && inMenu)) log.push(type + ':' + k);
    }, opt);
  }
  dispose = () => ac.abort();
  return log;
}

/** O registro sem as letras da digitação (só o apagar no fim, 'search:0'). */
const acts = (log: string[]): string[] => log.filter((l) => !/^search:[1-9]/.test(l));
/** Idem, sem o ponteiro passando (o clique de pessoa passa o ponteiro antes de apertar). */
const clicks = (log: string[]): string[] => acts(log).filter((l) => !l.startsWith('hover:'));
const cleared = (): void => {
  expect(input().value).toBe('');
  expect(document.activeElement).not.toBe(input());
};

describe('open_chat pela pesquisa', () => {
  it('fora das linhas montadas: pesquisa, clica no resultado, espera abrir e limpa a pesquisa depois', async () => {
    const log = installFakeWhatsApp();
    const r = await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document));
    expect(r).toEqual({ name: 'Zeca Distante', opened: true });
    expect(header()).toBe('Zeca Distante');
    expect(clicks(log)).toEqual(['click:search', 'click:row:Zeca Distante', 'search:0']);
    expect(log.filter((l) => /^search:[1-9]/.test(l))).toHaveLength('Zeca Distante'.length);
    cleared();
  });

  it('só a seção "Conversas" conta: a mesma conversa em "Mensagens" não a torna ambígua; a conversa consigo mesmo abre pelo message-yourself-row', async () => {
    const log = installFakeWhatsApp();
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document))).toMatchObject({ opened: true });
    cleared();
    // Resultado da conversa consigo mesmo: sem cell-frame-container, o clique vai no message-yourself-row.
    const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
    input().addEventListener('input', () => {
      if (!input().value.toLowerCase().startsWith('eu')) return;
      grid.innerHTML = '<div role="row"><h2><span>Conversas</span></h2></div>'
        + chatRow({ index: 0, title: 'Eu Inventado', time: '', preview: 'nota' }).replace('data-testid="cell-frame-container"', 'data-testid="message-yourself-row"');
    });
    const n = log.length;
    expect(await answerOpenChat(document, { name: 'Eu Inventado' }, fakePace(), fakeEditor(document))).toEqual({ name: 'Eu Inventado', opened: true });
    expect(log.slice(n).filter((l) => l.startsWith('click:row'))).toEqual(['click:row:Eu Inventado']);
    cleared();
  });

  it('a pesquisa não acha: CHAT_NOT_FOUND, nada clicado, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const r = await answerOpenChat(document, { name: 'Ninguém Inventado' }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('pesquisa') } });
    expect(acts(log)).toEqual(['click:search', 'search:0']);
    cleared();
  });

  it('homônimas nos resultados: CHAT_AMBIGUOUS (nunca a primeira), nada clicado, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const r = await answerOpenChat(document, { name: 'Xande Repetido' }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: expect.stringContaining('list_chats') } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
  });

  it('resultado não lido sem allowUnread: CHAT_UNREAD sem clicar na linha; com allowUnread abre (wasUnread) e limpa', async () => {
    let log = installFakeWhatsApp();
    expect(await answerOpenChat(document, { name: 'Yara Longe' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
    dispose?.();
    log = installFakeWhatsApp();
    expect(await answerOpenChat(document, { name: 'Yara Longe', allowUnread: true }, fakePace(), fakeEditor(document)))
      .toEqual({ name: 'Yara Longe', opened: true, wasUnread: true });
    cleared();
  });

  it('a mensagem chega entre a busca e o clique (segunda conferência): CHAT_UNREAD sem clicar, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const { domOpenChatPage, openChat } = await import('../src/openchat');
    const page = domOpenChatPage(document, fakeEditor(document))!;
    // A releitura logo antes do clique vê a contagem que acabou de chegar na linha do resultado.
    const reread = page.reread;
    page.reread = (row) => {
      row.el.querySelector('[role="gridcell"][aria-colindex="1"] > span:first-child')
        ?.insertAdjacentHTML('beforeend', '<div><span data-testid="icon-unread-count" aria-label="1 mensagem não lida"><span>1</span></span></div>');
      return reread(row);
    };
    expect(await openChat(page, fakePace(), { name: 'Zeca Distante', allowUnread: false })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
  });

  it('a conversa não abre depois do clique: CHAT_OPEN_FAILED e a pesquisa é limpa mesmo assim', async () => {
    installFakeWhatsApp({ opens: false });
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    cleared();
  });

  it('aba em segundo plano: não pesquisa (nem rola); a mensagem diz que a pesquisa precisa da aba visível', async () => {
    const log = installFakeWhatsApp();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const ed = fakeEditor(document);
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed))
      .toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('pesquisa precisa da aba visível') } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
  });

  it('pesquisa com texto do usuário: SEARCH_NOT_EMPTY sem tocar em nada', async () => {
    const log = installFakeWhatsApp();
    input().value = 'texto do usuário';
    const ed = fakeEditor(document);
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed))
      .toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
    expect(input().value).toBe('texto do usuário');
  });

  it('o foco sai da caixa uma vez (o WhatsApp o pôs na caixa de texto): limpa, espera ~1,5 s, digita de novo e abre', async () => {
    const log = installFakeWhatsApp();
    const other = document.createElement('button');
    document.body.appendChild(other);
    const ed = fakeEditor(document, (n) => { if (n === 3) other.focus(); });
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed)).toEqual({ name: 'Zeca Distante', opened: true });
    expect(ed.inserted).toHaveLength(3 + 'Zeca Distante'.length);
    expect(log.filter((l) => l === 'search:0')).toHaveLength(2);
    cleared();
  });

  it('o foco sai da caixa de novo na segunda tentativa: SEARCH_INTERRUPTED, nada clicado, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const other = document.createElement('button');
    document.body.appendChild(other);
    const ed = fakeEditor(document, (n) => { if (n === 3 || n === 6) other.focus(); });
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed))
      .toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: expect.stringContaining('ficou vazia') } });
    expect(ed.inserted).toHaveLength(6);
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    expect(input().value).toBe('');
  });

  it('exceção no meio da digitação: a exceção sobe, mas a pesquisa é limpa antes', async () => {
    installFakeWhatsApp();
    const ed = fakeEditor(document, (n) => { if (n === 4) throw new Error('falha inventada'); });
    await expect(answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed)).rejects.toThrow('falha inventada');
    cleared();
  });

  it('exceção depois de achar (no clique): a pesquisa é limpa no finally', async () => {
    installFakeWhatsApp();
    // A exceção vem da página (o clique), depois de a pesquisa achar a linha.
    const { domOpenChatPage, openChat } = await import('../src/openchat');
    const page = domOpenChatPage(document, fakeEditor(document))!;
    page.click = async () => { throw new Error('clique falhou'); };
    await expect(openChat(page, fakePace(), { name: 'Zeca Distante', allowUnread: false })).rejects.toThrow('clique falhou');
    cleared();
  });

  it('com index: não pesquisa (o index é a posição do list_chats): rola a lista como antes', async () => {
    const log = installFakeWhatsApp();
    const ed = fakeEditor(document);
    const r = await answerOpenChat(document, { name: 'Zeca Distante', index: 120 }, fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    expect(ed.inserted).toEqual([]);
    expect(log.filter((l) => l.startsWith('search:'))).toEqual([]);
  });

  it('linha montada: não pesquisa', async () => {
    const log = installFakeWhatsApp();
    const ed = fakeEditor(document);
    expect(await answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), ed)).toEqual({ name: 'Bruno Teste', opened: true });
    expect(ed.inserted).toEqual([]);
    expect(clicks(log)).toEqual(['click:row:Bruno Teste']);
  });

  it('sem a caixa de pesquisa na página: rola a lista como antes, sem tocar em nada', async () => {
    const log = installFakeWhatsApp();
    input().remove();
    const ed = fakeEditor(document);
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
  });

  it('prazo com timers lentos (o dobro): o open_chat inteiro, com a limpeza, cabe nos 25 s', async () => {
    installFakeWhatsApp({ opens: false });
    const pace = fakePace(13, 2);
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, pace, fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(pace.now()).toBeLessThanOrEqual(OPEN_CHAT_DEADLINE_MS);
    cleared();
    expect(FIND_SEARCH.typeBudgetMs + FIND_SEARCH.resultsWaitMs + FIND_SEARCH.clearReserveMs).toBeLessThanOrEqual(13_000);
  });
});

describe('mark_unread e mark_read pela pesquisa', () => {
  it('mark_unread: pesquisa, abre o menu do resultado, clica no item, confere e só depois limpa; o resultado não traz index', async () => {
    const log = installFakeWhatsApp();
    const r = await answerMarkUnread(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document));
    expect(r).toEqual({ name: 'Zeca Distante', markedUnread: true });
    const a = acts(log);
    expect(a.slice(0, 5)).toEqual(['click:search', 'hover:Zeca Distante', 'button:Zeca Distante', 'item:Marcar como não lida', 'click:search']);
    expect(a.indexOf('search:0')).toBeGreaterThan(a.indexOf('item:Marcar como não lida'));
    expect(log.some((l) => l.startsWith('click:row') || l.startsWith('key'))).toBe(false);
    cleared();
  });

  it('mark_unread: homônimas nos resultados são CHAT_AMBIGUOUS sem ponteiro nem clique; a pesquisa é limpa', async () => {
    const log = installFakeWhatsApp();
    expect(await answerMarkUnread(document, { name: 'Xande Repetido' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(log.some((l) => l.startsWith('hover') || l.startsWith('button'))).toBe(false);
    cleared();
  });

  it('mark_unread: a conferência com index null nunca confirma uma de duas homônimas (MARK_UNREAD_FAILED) e limpa', async () => {
    installFakeWhatsApp({ twinAfterMark: true });
    const r = await answerMarkUnread(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    cleared();
  });

  it('mark_unread com timers lentos: cabe nos 25 s, com a limpeza', async () => {
    installFakeWhatsApp();
    const pace = fakePace(13, 2);
    expect(await answerMarkUnread(document, { name: 'Zeca Distante' }, pace, fakeEditor(document))).toMatchObject({ markedUnread: true });
    expect(pace.now()).toBeLessThanOrEqual(MARK_UNREAD_DEADLINE_MS);
    cleared();
  });

  it('mark_read: tira a marca de um resultado marcado e limpa a pesquisa depois da conferência', async () => {
    const log = installFakeWhatsApp();
    const r = await answerMarkRead(document, { name: 'Wanda Marcada' }, fakePace(), fakeEditor(document));
    expect(r).toEqual({ name: 'Wanda Marcada', read: true });
    const a = acts(log);
    expect(a.indexOf('item:Marcar como lida')).toBeGreaterThan(0);
    expect(a.indexOf('search:0')).toBeGreaterThan(a.indexOf('item:Marcar como lida'));
    cleared();
  });

  it('mark_read: resultado com contagem é CHAT_UNREAD sem clicar, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    expect(await answerMarkRead(document, { name: 'Yara Longe' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(log.some((l) => l.startsWith('item:') || l.startsWith('button'))).toBe(false);
    cleared();
  });
});

describe('homônimas sem index (T2)', () => {
  const twin: ChatRowSpec = { ...CHAT_ROWS[0]!, index: 8, pinned: false };

  it('open_chat: o atalho "já aberta" com duas linhas montadas com o nome do cabeçalho é CHAT_AMBIGUOUS', async () => {
    const log = installFakeWhatsApp({ extraRows: [twin] });
    expect(header()).toBe(CHAT_ROWS[0]!.title);
    expect(await answerOpenChat(document, { name: CHAT_ROWS[0]!.title }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: expect.stringContaining('0, 8') } });
    expect(log).toEqual([]);
    // Com o index, abre a certa.
    expect(await answerOpenChat(document, { name: CHAT_ROWS[0]!.title, index: 8 }, fakePace(), fakeEditor(document)))
      .toMatchObject({ opened: true });
  });

  it('open_chat e mark_unread: duas linhas montadas com o nome são CHAT_AMBIGUOUS, sem pesquisar e sem clicar', async () => {
    const bruno: ChatRowSpec = { ...CHAT_ROWS[1]!, index: 8, pinned: false };
    const log = installFakeWhatsApp({ extraRows: [bruno] });
    const ed = fakeEditor(document);
    expect(await answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(await answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(await answerMarkRead(document, { name: 'Bruno Teste' }, fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
  });

  it('menu_probe: duas linhas com o nome sem index é CHAT_AMBIGUOUS, sem ponteiro', async () => {
    const bruno: ChatRowSpec = { ...CHAT_ROWS[1]!, index: 8, pinned: false };
    const log = installFakeWhatsApp({ extraRows: [bruno] });
    expect(await answerMenuProbe(document, { target: 'row', name: 'Bruno Teste' }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(log).toEqual([]);
  });
});
