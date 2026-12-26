// @vitest-environment jsdom
// Sessão 1.6, fase 2: open_chat, mark_unread e mark_read acham conversas fora das linhas montadas pela pesquisa da lista (hipóteses
// A1/A2 do openchat.ts), sempre limpando a pesquisa; e homônimas sem index são sempre CHAT_AMBIGUOUS. Nomes todos inventados.
import { CHECK_NEW_CHAT_DEADLINE_MS, MARK_UNREAD_DEADLINE_MS, OPEN_CHAT_DEADLINE_MS } from '@zap/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { answerListChats, readChatRow } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import { MENU_AFTER_FIND_MS, answerMarkUnread, answerMenuProbe } from '../src/chatmenu';
import { takeOpenMark } from '../src/baseline';
import { CHECK_EMPTY_STATE_RECHECK_MS, CHECK_MSG, answerCheckNewChat, checkNewChat } from '../src/chatcheck';
import { answerMarkRead } from '../src/markread';
import { FIND_SEARCH, answerOpenChat, domOpenChatPage, openChat, readSearchResults, searchTypingWorstMs } from '../src/openchat';
import { answerSearchProbe } from '../src/searchprobe';
import { CONTEXT_BUTTON_HTML, MARKED_UNREAD_BADGE_HTML, ROW_MENU_LABELS, ROW_MENU_LABELS_UNREAD, menuHtml } from './fixtures/chatmenu-2026-12';
import { SEARCH_EMPTY_TEXT, SEARCH_SCENARIOS, searchEmptyStateHtml, searchResultRow, searchResultsHtml } from './fixtures/search-2026-12';
import type { SearchSectionSpec } from './fixtures/search-2026-12';
import { fakeEditor } from './fixtures/search-editor';
import { drawerHtml } from './fixtures/newchat-2026-12';
import type { SearchEditor } from '../src/search';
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
  /**
   * Sessão 4.9: sem nenhuma linha de resultado, a página mostra o estado vazio da pesquisa como ao vivo (o grid sem linhas e sem
   * aria-rowcount, ou fora da página com gridGone, e o contêiner no #pane-side); testid e text mudam o contêiner (searchEmptyStateHtml).
   */
  emptyState?: { testid?: boolean; text?: string; gridGone?: boolean };
  /** O clique numa linha abre a conversa (padrão true). */
  opens?: boolean;
  /** Linhas a mais na lista (homônimas montadas). */
  extraRows?: ChatRowSpec[];
  /** Depois do clique em "Marcar como não lida", aparece uma homônima marcada nos resultados. */
  twinAfterMark?: boolean;
  /** Os resultados para um texto de pesquisa (q em minúsculas); undefined: o padrão (veja defaultResults). */
  results?: (q: string) => SearchSectionSpec[] | undefined;
  /** Só as linhas de resultado com list-item-N menor que isto ficam montadas. */
  mountedUpTo?: number;
  /** Durante a pesquisa, o aria-rowcount do grid passa a ser o total dos resultados (padrão: fica o da lista). */
  rowCountFromResults?: boolean;
  /** A pesquisa não muda a lista (os resultados nunca vêm). */
  frozen?: boolean;
  /** Linhas que a lista ganha quando a pesquisa é limpa (a conversa consigo mesmo, na lista, com o menu normal). */
  afterClear?: ChatRowSpec[];
  /** A caixa de pesquisa tem o botão "Cancelar pesquisa", que a esvazia. */
  clearButton?: boolean;
}

const spec = (r: ChatRowSpec): Omit<ChatRowSpec, 'index'> => {
  const { index: _index, ...rest } = r;
  return rest;
};

/** Como na sonda: "Conversas" com as conversas e "Mensagens" com mensagens achadas (legíveis, com o nome da conversa). */
function defaultResults(q: string, readNow: Set<string>): SearchSectionSpec[] {
  const hits = [...CHAT_ROWS, ...FAR].filter((r) => r.title.toLowerCase().includes(q))
    .map((r) => (readNow.has(r.title) ? { ...spec(r), unreadLabel: undefined, unreadText: undefined } : spec(r)) as Omit<ChatRowSpec, 'index'>);
  return [
    { label: 'Conversas', rows: hits.map((s) => ({ spec: s })) },
    { label: 'Mensagens', rows: hits.map((s) => ({ spec: { ...s, preview: 'trecho inventado' }, kind: 'message' as const })) },
  ];
}

/**
 * WhatsApp falso: a pesquisa mostra os resultados no grid da lista (search-2026-12: seções com cabeçalho h2, sem data-chatlist-index)
 * e volta a lista quando a caixa esvazia; clicar numa linha abre a conversa (o título do cabeçalho muda, e ela fica lida nos
 * resultados); o menu da linha abre pela seta, os itens marcam/desmarcam, Escape dentro do menu fecha. Registra tudo o que a página
 * viu, na ordem.
 */
function installFakeWhatsApp(o: FakeOptions = {}): string[] {
  // Uma página falsa por vez: os ouvintes da anterior (no document) saem.
  dispose?.();
  document.body.innerHTML = WHATSAPP_APP_HTML;
  const log: string[] = [];
  const ac = new AbortController();
  const opt = { capture: true, signal: ac.signal };
  const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
  if (o.extraRows) grid.insertAdjacentHTML('beforeend', o.extraRows.map(chatRow).join(''));
  let all = grid.innerHTML;
  const listRowCount = grid.getAttribute('aria-rowcount')!;
  const gridHome = grid.parentElement!;
  const readNow = new Set<string>();
  if (o.clearButton) {
    document.querySelector('[data-testid="chat-list-search-container"] input')!.parentElement!
      .insertAdjacentHTML('afterend', '<div><button aria-label="Cancelar pesquisa" type="button"><span aria-hidden="true"></span></button></div>');
  }
  const titleOf = (row: Element | null): string => row?.querySelector('[data-testid="cell-frame-title"] span[title]')?.getAttribute('title') ?? '?';
  input().addEventListener('input', () => {
    const q = input().value.toLowerCase();
    log.push('search:' + q.length);
    if (q === '') {
      document.querySelectorAll('[data-fake-empty]').forEach((e) => e.remove());
      if (!grid.isConnected) gridHome.appendChild(grid);
      if (o.afterClear) {
        all += o.afterClear.map(chatRow).join('');
        o.afterClear = undefined;
      }
      grid.innerHTML = all;
      grid.setAttribute('aria-rowcount', listRowCount);
      return;
    }
    if (o.frozen) return;
    const res = searchResultsHtml(o.results?.(q) ?? defaultResults(q, readNow), { ...(o.mountedUpTo !== undefined ? { mountedUpTo: o.mountedUpTo } : {}) });
    grid.innerHTML = res.html;
    if (o.rowCountFromResults) grid.setAttribute('aria-rowcount', String(res.rowCount));
    if (o.emptyState && res.rowCount === 0 && !document.querySelector('[data-fake-empty]')) {
      grid.removeAttribute('aria-rowcount');
      if (o.emptyState.gridGone) grid.remove();
      document.querySelector('#pane-side')!.insertAdjacentHTML('beforeend', searchEmptyStateHtml(o.emptyState));
    }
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
          menuRow!.insertAdjacentHTML('afterend', searchResultRow({ spec: { ...spec(FAR[0]!), unreadLabel: 'Não lidas' } }, 99));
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
    if (t.closest('button[aria-label="Cancelar pesquisa"]')) {
      log.push('click:clear');
      input().value = '';
      input().dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const row = t.closest('[role="row"]');
    log.push('click:' + (row ? 'row:' + titleOf(row) : t.localName));
    if (row && o.opens !== false) {
      document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.textContent = titleOf(row);
      readNow.add(titleOf(row));
    }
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
    const log = installFakeWhatsApp({ results: (q) => (q.startsWith('eu') ? SEARCH_SCENARIOS.selfChat : undefined) });
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document))).toMatchObject({ opened: true });
    cleared();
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

  it('pesquisa com texto do usuário (sessão 4.5): apaga o texto, confere a lista de volta e só então pesquisa e abre', async () => {
    const log = installFakeWhatsApp();
    input().value = 'texto do usuário';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    log.length = 0;
    const ed = fakeEditor(document);
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed)).toEqual({ name: 'Zeca Distante', opened: true });
    // Primeiro o apagar do texto do usuário (clique na caixa, delete, a lista volta); depois a busca de sempre.
    expect(clicks(log)).toEqual(['click:search', 'search:0', 'click:search', 'click:row:Zeca Distante', 'search:0']);
    expect(ed.inserted.join('')).toBe('Zeca Distante');
    cleared();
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

describe('pesquisa com texto do usuário e painel por cima da lista (sessão 4.5: o Zap apaga e fecha antes de ler qualquer linha)', () => {
  /** O usuário digitou na pesquisa: o grid mostra os resultados dele (com uma linha de mensagem que tem o nome de uma conversa montada). */
  const userTyped = (log: string[]): void => {
    input().value = 'texto do usuário';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    log.length = 0;
  };
  const onlyMessages = (): SearchSectionSpec[] => [{ label: 'Mensagens', rows: [{ spec: spec(CHAT_ROWS[1]!), kind: 'message' }] }];
  /** A caixa de texto da conversa: nada a toca (nem foco, nem clique, nem texto). */
  const composer = (): Element => document.querySelector('[data-testid="conversation-compose-box-input"]')!;
  const watchComposer = (): { touched: string[]; html: string } => {
    const w = { touched: [] as string[], html: composer().innerHTML };
    for (const type of ['focus', 'click', 'pointerdown', 'beforeinput', 'input']) composer().addEventListener(type, () => w.touched.push(type));
    return w;
  };
  const composerUntouched = (w: { touched: string[]; html: string }): void => {
    expect(w.touched).toEqual([]);
    expect(composer().innerHTML).toBe(w.html);
  };
  /** Um editor cujo delete não apaga nada (a caixa não esvazia). */
  const stuckEditor = () => ({ ...fakeEditor(document), delete: () => false });
  /**
   * O painel "Nova conversa" aberto por cima da lista (fixture newchat-2026-12), com texto na pesquisa DELE; o botão Voltar o fecha
   * (a menos que swallow), e o registro ganha 'click:back'.
   */
  let offDrawer: (() => void) | null = null;
  afterEach(() => {
    offDrawer?.();
    offDrawer = null;
  });
  const openDrawer = (o: { swallow?: boolean; noBack?: boolean } = {}): HTMLInputElement => {
    offDrawer?.();
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', drawerHtml({ query: 'texto no painel' }));
    if (o.noBack) document.querySelector('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')?.remove();
    // O clique no Voltar sai no registro da página falsa como 'click:button'.
    const onClick = (e: Event): void => {
      if (!(e.target as Element).closest('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')) return;
      if (!o.swallow) document.querySelector('[data-testid="drawer-left"]')?.remove();
    };
    document.addEventListener('click', onClick);
    offDrawer = () => document.removeEventListener('click', onClick);
    return document.querySelector('[data-testid="new-chat-drawer"] input') as HTMLInputElement;
  };
  /** O que a pesquisa do painel recebeu: nada (nem foco). */
  const drawerInputUntouched = (el: HTMLInputElement): void => {
    expect(el.value).toBe('texto no painel');
  };

  it('open_chat, mark_unread e mark_read: apagam o texto do usuário, conferem a lista de volta e seguem (também com o nome de uma conversa da lista)', async () => {
    const runs: [string, (ed: ReturnType<typeof fakeEditor>) => Promise<unknown>, unknown][] = [
      ['open_chat', (ed) => answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), ed), { name: 'Bruno Teste', opened: true }],
      ['open_chat index', (ed) => answerOpenChat(document, { name: 'Bruno Teste', index: 1 }, fakePace(), ed), { name: 'Bruno Teste', opened: true }],
      ['mark_unread', (ed) => answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace(), ed), { name: 'Bruno Teste', markedUnread: true }],
      ['mark_read', (ed) => answerMarkRead(document, { name: 'Diego Fictício' }, fakePace(), ed), { name: 'Diego Fictício' }],
    ];
    for (const [what, run, expected] of runs) {
      const log = installFakeWhatsApp({ results: onlyMessages });
      userTyped(log);
      const w = watchComposer();
      const ed = fakeEditor(document);
      const r = await run(ed);
      expect(r, what).toMatchObject(expected as object);
      // O primeiro passo é o apagar: o clique na caixa e o delete, antes de qualquer linha (ponteiro, clique ou menu).
      expect(acts(log).slice(0, 2), what).toEqual(['click:search', 'search:0']);
      expect(ed.inserted, what).toEqual([]);
      expect(input().value, what).toBe('');
      composerUntouched(w);
    }
  });

  it('não consegue apagar (o delete não esvazia, sem botão de limpar): SEARCH_NOT_EMPTY sem ler nem clicar em linha nenhuma', async () => {
    for (const run of [
      (ed: SearchEditor) => answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), ed),
      (ed: SearchEditor) => answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace(), ed),
      (ed: SearchEditor) => answerMarkRead(document, { name: 'Diego Fictício' }, fakePace(), ed),
      (ed: SearchEditor) => answerListChats(document, {}, fakePace(), ed),
      (ed: SearchEditor) => answerCheckNewChat(document, { name: 'Zeca Distante' }, fakePace(), ed),
    ]) {
      const log = installFakeWhatsApp({ results: onlyMessages });
      userTyped(log);
      const w = watchComposer();
      const r = await run(stuckEditor());
      expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY', message: expect.stringContaining('tentei apagá-lo e não consegui') } });
      if (!('ok' in (r as object))) throw new Error('esperava falha');
      expect((r as { error: { message: string } }).error.message).not.toContain('texto do usuário');
      // Só o clique na caixa de pesquisa: nenhuma linha recebeu o ponteiro, clique ou menu.
      expect(log).toEqual(['click:search']);
      expect(input().value).toBe('texto do usuário');
      // O foco sai da caixa também na falha (sessão 4.5).
      expect(document.activeElement).not.toBe(input());
      composerUntouched(w);
    }
  });

  it('a lista não volta depois de apagar (o grid continua com os resultados): SEARCH_NOT_EMPTY sem ler linha nenhuma', async () => {
    const log = installFakeWhatsApp({ results: onlyMessages });
    userTyped(log);
    // O WhatsApp não redesenha a lista quando a caixa esvazia.
    const stop = (e: Event): void => { if ((e.target as HTMLInputElement).value === '') e.stopPropagation(); };
    document.addEventListener('input', stop, true);
    try {
      for (const run of [
        () => answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), fakeEditor(document)),
        () => answerListChats(document, {}, fakePace(), fakeEditor(document)),
      ]) {
        userTyped(log);
        expect(await run()).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY', message: expect.stringContaining('a lista não voltou') } });
        expect(log).toEqual(['click:search']);
      }
    } finally {
      document.removeEventListener('input', stop, true);
    }
  });

  it('aba em segundo plano com texto na pesquisa: TAB_HIDDEN sem apagar nem ler nada', async () => {
    const log = installFakeWhatsApp({ results: onlyMessages });
    userTyped(log);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    expect(await answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), fakeEditor(document))).toMatchObject({ ok: false, error: { code: 'TAB_HIDDEN' } });
    expect(await answerListChats(document, {}, fakePace(), fakeEditor(document))).toMatchObject({ ok: false, error: { code: 'TAB_HIDDEN' } });
    expect(log).toEqual([]);
    expect(input().value).toBe('texto do usuário');
  });

  it('list_chats (e a triagem, que é um list_chats): apaga o texto e lê a lista; sem como apagar, SEARCH_NOT_EMPTY sem ler nem rolar', async () => {
    let log = installFakeWhatsApp({ results: onlyMessages });
    userTyped(log);
    const pane = document.querySelector('#pane-side')!;
    let scrolls = 0;
    pane.addEventListener('scroll', () => scrolls++);
    // Sem editor (o jsdom não tem execCommand): não tem como apagar.
    for (const params of [{}, { unreadOnly: true, limit: 200 }]) {
      const r = await answerListChats(document, params, fakePace());
      expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY', message: expect.stringContaining('não tenho como apagá-lo') } });
    }
    expect(scrolls).toBe(0);
    expect(log).toEqual([]);
    expect(input().value).toBe('texto do usuário');
    log = installFakeWhatsApp({ results: onlyMessages });
    userTyped(log);
    const r = await answerListChats(document, {}, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ chats: expect.arrayContaining([expect.objectContaining({ name: 'Bruno Teste' })]) });
    expect(acts(log).slice(0, 2)).toEqual(['click:search', 'search:0']);
    cleared();
  });

  it('check_new_chat: apaga o texto do usuário e confere pela pesquisa como sempre', async () => {
    const log = installFakeWhatsApp();
    userTyped(log);
    const w = watchComposer();
    expect(await answerCheckNewChat(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document))).toEqual({ existing: true });
    expect(clicks(log).slice(0, 3)).toEqual(['click:search', 'search:0', 'click:search']);
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
    composerUntouched(w);
  });

  it('painel "Nova conversa" aberto por cima da lista (com texto na pesquisa dele) e texto na pesquisa da lista: fecha pelo Voltar, apaga e segue', async () => {
    const runs: [string, (ed: SearchEditor) => Promise<unknown>, unknown][] = [
      ['open_chat', (ed) => answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed), { name: 'Zeca Distante', opened: true }],
      ['mark_unread', (ed) => answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace(), ed), { name: 'Bruno Teste', markedUnread: true }],
      ['mark_read', (ed) => answerMarkRead(document, { name: 'Diego Fictício' }, fakePace(), ed), { name: 'Diego Fictício' }],
      ['list_chats', (ed) => answerListChats(document, {}, fakePace(), ed), { chats: expect.arrayContaining([expect.objectContaining({ name: 'Bruno Teste' })]) }],
      ['check_new_chat', (ed) => answerCheckNewChat(document, { name: 'Zeca Distante' }, fakePace(), ed), { existing: true }],
      ['search_probe', (ed) => answerSearchProbe(document, { query: 'Zeca' }, fakePace(), ed), { typed: 4 }],
    ];
    for (const [what, run, expected] of runs) {
      const log = installFakeWhatsApp({ results: (q) => (q === 'texto do usuário' ? onlyMessages() : undefined) });
      userTyped(log);
      const drawerInput = openDrawer();
      const w = watchComposer();
      const r = await run(fakeEditor(document));
      expect(r, what).toMatchObject(expected as object);
      // Primeiro o Voltar do painel, depois o apagar da pesquisa da lista, e só então o resto.
      expect(clicks(log).slice(0, 3), what).toEqual(['click:button', 'click:search', 'search:0']);
      expect(document.querySelector('[data-testid="new-chat-drawer"]'), what).toBeNull();
      drawerInputUntouched(drawerInput);
      expect(input().value, what).toBe('');
      composerUntouched(w);
    }
  });

  it('prazo com timers lentos (o dobro), o painel por cima da lista e texto na pesquisa: open_chat, mark_unread e check_new_chat cabem no prazo', async () => {
    for (const [what, run, limit] of [
      ['open_chat', (p: Pace) => answerOpenChat(document, { name: 'Zeca Distante' }, p, fakeEditor(document)), OPEN_CHAT_DEADLINE_MS],
      ['mark_unread', (p: Pace) => answerMarkUnread(document, { name: 'Zeca Distante' }, p, fakeEditor(document)), MARK_UNREAD_DEADLINE_MS],
      ['check_new_chat', (p: Pace) => answerCheckNewChat(document, { name: 'Zeca Distante' }, p, fakeEditor(document)), CHECK_NEW_CHAT_DEADLINE_MS],
    ] as const) {
      const log = installFakeWhatsApp({ results: (q) => (q === 'texto do usuário' ? onlyMessages() : undefined) });
      userTyped(log);
      openDrawer();
      const pace = fakePace(13, 2);
      const r = await run(pace);
      expect('ok' in (r as object) ? (r as { error: { code: string } }).error.code : 'ok', what).toBe('ok');
      expect(pace.now(), what).toBeLessThanOrEqual(limit);
      expect(clicks(log)[0], what).toBe('click:button');
      cleared();
    }
  });

  it('o painel não fecha, ou não tem o botão de voltar: CHAT_LIST_NOT_FOUND sem ler nem clicar em linha nenhuma, a pesquisa intacta', async () => {
    for (const o of [{ swallow: true }, { noBack: true }]) {
      for (const run of [
        (ed: SearchEditor) => answerOpenChat(document, { name: 'Bruno Teste' }, fakePace(), ed),
        (ed: SearchEditor) => answerMarkUnread(document, { name: 'Bruno Teste' }, fakePace(), ed),
        (ed: SearchEditor) => answerListChats(document, {}, fakePace(), ed),
        (ed: SearchEditor) => answerCheckNewChat(document, { name: 'Zeca Distante' }, fakePace(), ed),
      ]) {
        const log = installFakeWhatsApp({ results: onlyMessages });
        userTyped(log);
        openDrawer(o);
        const r = await run(fakeEditor(document));
        expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
        // Um clique no Voltar (se houver), nunca dois, e nada mais.
        expect(log).toEqual(o.swallow ? ['click:button'] : []);
        expect(input().value).toBe('texto do usuário');
      }
    }
  });

  it('o atalho "já aberta" também recusa (não lê as linhas dos resultados), mesmo sem como digitar na pesquisa', async () => {
    const log = installFakeWhatsApp();
    expect(header()).toBe(CHAT_ROWS[0]!.title);
    userTyped(log);
    // Sem editor: o jsdom não tem execCommand, então a página não tem acesso à pesquisa; a caixa com texto continua valendo.
    expect(await answerOpenChat(document, { name: CHAT_ROWS[0]!.title }, fakePace()))
      .toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(await answerMarkUnread(document, { name: 'Zeca Distante' }, fakePace())).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(log).toEqual([]);
  });

  it('as linhas da lista são só as com data-chatlist-index: resultados no grid (sem ele) nunca contam como linhas montadas', async () => {
    installFakeWhatsApp();
    const page = domOpenChatPage(document)!;
    expect(page.rows().map((r) => r.index)).toEqual(CHAT_ROWS.map((r) => r.index));
    // O grid com os resultados (list-item-N sem data-chatlist-index) e a caixa já vazia: nenhuma linha da lista.
    const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
    grid.innerHTML = searchResultsHtml(SEARCH_SCENARIOS.chatsAndMessages).html;
    expect(page.rows()).toEqual([]);
    // Sessão 4.5: com a caixa vazia e o grid mostrando resultados, a preparação da lista falha fechado antes de ler qualquer linha.
    expect(await answerOpenChat(document, { name: 'Rita Exemplo', allowUnread: true }, fakePace()))
      .toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND', message: expect.stringContaining('não está à vista') } });
  });
});

describe('seções dos resultados (readSearchResults)', () => {
  const show = (sections: SearchSectionSpec[], o: { mountedUpTo?: number; rowCount?: boolean } = {}): void => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
    const res = searchResultsHtml(sections, o.mountedUpTo !== undefined ? { mountedUpTo: o.mountedUpTo } : {});
    grid.innerHTML = res.html;
    if (o.rowCount) grid.setAttribute('aria-rowcount', String(res.rowCount));
  };
  const names = (): string[] => readSearchResults(document).chats.map((c) => c.item.name);

  it('só a seção "Conversas" conta, sem index; a mensagem com o nome de uma conversa não lida fica de fora', () => {
    show(SEARCH_SCENARIOS.chatsAndMessages);
    const v = readSearchResults(document);
    expect(v.chats).toHaveLength(1);
    expect(v.chats[0]).toMatchObject({ index: null, item: { name: 'Rita Exemplo', unread: 2 } });
    expect(v.chats[0]!.item.index).toBeUndefined();
    expect(v.rows.map((r) => r.section + (r.header ? ':h' : ''))).toEqual(['chats:h', 'chats', 'messages:h', 'messages']);
    // A linha de mensagem é legível (tem o nome) e não mostra a não lida da conversa.
    expect(v.rows[3]!.read?.item).toMatchObject({ name: 'Rita Exemplo' });
    expect(v.rows[3]!.read?.item.unread).toBeUndefined();
    expect(v).toMatchObject({ complete: true, proof: 'header' });
  });

  it('variante com "Contatos": nem os contatos contam; o cabeçalho deles prova que "Conversas" acabou', () => {
    show(SEARCH_SCENARIOS.withContacts);
    expect(names()).toEqual(['Sara Modelo']);
    expect(readSearchResults(document)).toMatchObject({ complete: true, proof: 'header' });
  });

  it('a conversa só em "Mensagens" não é conversa; a conversa consigo mesmo sai com noMenu', () => {
    show(SEARCH_SCENARIOS.onlyInMessages);
    expect(names()).toEqual(['Teresa Outra']);
    show(SEARCH_SCENARIOS.selfChat);
    const v = readSearchResults(document);
    expect(v.chats).toEqual([expect.objectContaining({ index: null, noMenu: true, item: expect.objectContaining({ name: 'Eu Inventado' }) })]);
    expect(v.rows[1]).toMatchObject({ selfRow: true, withMenu: false });
  });

  it('a seção "Conversas" além das linhas montadas não está inteira; provas: outro cabeçalho, aria-rowcount, lista no fim', () => {
    show(SEARCH_SCENARIOS.twinBeyondMounted, { mountedUpTo: 20 });
    expect(names().filter((n) => n === 'Vera Teste')).toHaveLength(1);
    expect(readSearchResults(document)).toMatchObject({ complete: false, proof: null });
    // aria-rowcount dos resultados com a última linha fora: continua sem prova.
    show(SEARCH_SCENARIOS.twinBeyondMounted, { mountedUpTo: 20, rowCount: true });
    expect(readSearchResults(document).complete).toBe(false);
    // Tudo montado: o cabeçalho de "Mensagens" prova.
    show(SEARCH_SCENARIOS.twinBeyondMounted);
    expect(readSearchResults(document)).toMatchObject({ complete: true, proof: 'header' });
    // Sem cabeçalho: só o aria-rowcount (a última linha montada) ou a lista rolada até o fim.
    show(SEARCH_SCENARIOS.noHeader);
    expect(names()).toEqual(['Wilma Fictícia']);
    expect(readSearchResults(document).complete).toBe(false);
    show(SEARCH_SCENARIOS.noHeader, { rowCount: true });
    expect(readSearchResults(document)).toMatchObject({ complete: true, proof: 'rowcount' });
    // Com cabeçalho, o aria-rowcount não conta os cabeçalhos (ao vivo): a última linha de "Conversas" fora das montadas não pode
    // passar por inteira só porque N + 1 (que conta o cabeçalho) chega ao aria-rowcount.
    const onlyChats = [{ label: 'Conversas', rows: [0, 1, 2, 3, 4].map((i) => ({ spec: { title: 'Conversa Teste ' + (i + 1), time: '01/10/2026', preview: 'Texto inventado' } })) }];
    show(onlyChats, { mountedUpTo: 5, rowCount: true });
    expect(readSearchResults(document)).toMatchObject({ complete: false, proof: null });
    show(onlyChats, { rowCount: true });
    expect(readSearchResults(document)).toMatchObject({ complete: true, proof: 'rowcount' });
    show(SEARCH_SCENARIOS.noHeader);
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 600 });
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 600 });
    expect(readSearchResults(document)).toMatchObject({ complete: true, proof: 'bottom' });
  });
});

describe('homônima além das linhas montadas dos resultados', () => {
  it('uma só candidata com a seção "Conversas" passando das linhas montadas: CHAT_AMBIGUOUS, nada clicado, pesquisa limpa', async () => {
    const log = installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.twinBeyondMounted, mountedUpTo: 20, rowCountFromResults: true });
    const r = await answerOpenChat(document, { name: 'Vera Teste' }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: expect.stringContaining('mais conversas do que as desenhadas') } });
    if (!('ok' in r)) throw new Error('esperava falha');
    expect(r.error.message).not.toContain('Vera');
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
    // O mark_unread também: nem ponteiro nem menu.
    const log2 = installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.twinBeyondMounted, mountedUpTo: 20 });
    expect(await answerMarkUnread(document, { name: 'Vera Teste' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(log2.some((l) => l.startsWith('hover') || l.startsWith('button'))).toBe(false);
    cleared();
  });

  it('a seção inteira montada (sem cabeçalho, provada pelo aria-rowcount): a candidata única abre', async () => {
    installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.noHeader, rowCountFromResults: true });
    expect(await answerOpenChat(document, { name: 'Wilma Fictícia' }, fakePace(), fakeEditor(document))).toEqual({ name: 'Wilma Fictícia', opened: true });
    cleared();
    // Sem prova nenhuma: CHAT_AMBIGUOUS.
    installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.noHeader });
    expect(await answerOpenChat(document, { name: 'Wilma Fictícia' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    cleared();
  });

  it('a conversa que só aparece em "Mensagens": CHAT_NOT_FOUND, nada clicado', async () => {
    const log = installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.onlyInMessages });
    expect(await answerOpenChat(document, { name: 'Ulisses Só Mensagem' }, fakePace(), fakeEditor(document)))
      .toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('foi limpa') } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
  });
});

describe('conversa consigo mesmo achada pela pesquisa (sem menu da linha)', () => {
  const SELF: ChatRowSpec = { index: 8, title: 'Eu Inventado', time: 'ontem', preview: 'nota inventada', unreadLabel: undefined };
  const selfResults = (q: string): SearchSectionSpec[] | undefined => (q.startsWith('eu') ? SEARCH_SCENARIOS.selfChat : undefined);

  it('mark_unread: limpa a pesquisa e acha a linha normal na lista, onde abre o menu; nunca toca no resultado sem menu', async () => {
    const log = installFakeWhatsApp({ results: selfResults, afterClear: [SELF] });
    const r = await answerMarkUnread(document, { name: 'Eu Inventado' }, fakePace(), fakeEditor(document));
    expect(r).toEqual({ name: 'Eu Inventado', index: 8, markedUnread: true });
    const a = acts(log);
    expect(a.indexOf('search:0')).toBeLessThan(a.indexOf('hover:Eu Inventado'));
    expect(a).toContain('button:Eu Inventado');
    expect(log).not.toContain('contextmenu');
    cleared();
  });

  it('mark_unread e mark_read: a linha não está na lista depois de limpar a pesquisa: CHAT_NOT_FOUND claro, nenhum ponteiro nem botão direito', async () => {
    for (const call of [answerMarkUnread, answerMarkRead]) {
      const log = installFakeWhatsApp({ results: selfResults });
      const r = await call(document, { name: 'Eu Inventado' }, fakePace(), fakeEditor(document));
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('sem menu') } });
      expect(log.some((l) => l.startsWith('hover') || l.startsWith('button') || l === 'contextmenu' || l.startsWith('item'))).toBe(false);
      cleared();
      dispose?.();
    }
  });
});

describe('releitura antes do clique, resultados que não vêm e limpeza', () => {
  /** Na releitura, um cabeçalho "Mensagens" aparece logo acima da linha: ela passa a ser uma mensagem achada. */
  const moveToMessages = (el: unknown): void => {
    (el as Element).insertAdjacentHTML('beforebegin', '<div role="row" data-testid="list-item-50"><div><h2><span>Mensagens</span></h2></div></div>');
  };

  it('open_chat: a linha relida saiu da seção "Conversas": CHAT_OPEN_FAILED sem clicar, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const page = domOpenChatPage(document, fakeEditor(document))!;
    const reread = page.reread;
    page.reread = (row) => {
      moveToMessages(row.el);
      return reread(row);
    };
    expect(await openChat(page, fakePace(), { name: 'Zeca Distante', allowUnread: false }))
      .toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('resultados de conversas') } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
  });

  it('mark_unread: a linha relida saiu da seção "Conversas": MARK_UNREAD_FAILED sem ponteiro nem menu', async () => {
    const log = installFakeWhatsApp();
    const { domMarkUnreadPage, markUnread } = await import('../src/chatmenu');
    const page = domMarkUnreadPage(document, fakeEditor(document))!;
    const reread = page.reread;
    page.reread = (row) => {
      moveToMessages(row.el);
      return reread(row);
    };
    expect(await markUnread(page, fakePace(), { name: 'Zeca Distante' })).toMatchObject({ ok: false, error: { code: 'MARK_UNREAD_FAILED' } });
    expect(log.some((l) => l.startsWith('hover') || l.startsWith('button'))).toBe(false);
    cleared();
  });

  it('os resultados não vêm (a lista não muda): SEARCH_INTERRUPTED pedindo para tentar de novo, nada clicado, pesquisa limpa', async () => {
    const log = installFakeWhatsApp({ frozen: true });
    const r = await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: expect.stringContaining('não vieram') } });
    if (!('ok' in r)) throw new Error('esperava falha');
    expect(r.error.message).toContain('Tente de novo');
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
  });

  it('o delete não esvazia a caixa: clica no botão de limpar da pesquisa (clique de pessoa) e a caixa fica vazia', async () => {
    const log = installFakeWhatsApp({ clearButton: true });
    const ed = { ...fakeEditor(document), delete: () => false };
    const r = await answerOpenChat(document, { name: 'Ninguém Inventado' }, fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('foi limpa') } });
    // O foco ainda está na caixa: selecionar tudo, o delete recusado, e o botão.
    expect(acts(log)).toEqual(['click:search', 'click:clear', 'search:0']);
    cleared();
  });

  it('nem o delete nem o botão: o erro diz que a pesquisa ficou com o nosso texto (só a contagem), e o texto fica na caixa', async () => {
    installFakeWhatsApp();
    const ed = { ...fakeEditor(document), delete: () => false };
    const r = await answerOpenChat(document, { name: 'Ninguém Inventado' }, fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: expect.stringContaining('ATENÇÃO') } });
    if (!('ok' in r)) throw new Error('esperava falha');
    expect(r.error.message).toContain('17 caracteres');
    expect(r.error.message).not.toContain('Ninguém');
    expect(input().value).toBe('Ninguém Inventado');
  });

  it('sucesso, mas nem o delete nem o botão limparam: o resultado traz searchLeftText (só a contagem), no open_chat, no mark_unread e no mark_read', async () => {
    const noDelete = () => ({ ...fakeEditor(document), delete: () => false });
    installFakeWhatsApp();
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), noDelete()))
      .toEqual({ name: 'Zeca Distante', opened: true, searchLeftText: 'Zeca Distante'.length });
    expect(input().value).toBe('Zeca Distante');
    installFakeWhatsApp();
    expect(await answerMarkUnread(document, { name: 'Zeca Distante' }, fakePace(), noDelete()))
      .toEqual({ name: 'Zeca Distante', markedUnread: true, searchLeftText: 'Zeca Distante'.length });
    installFakeWhatsApp();
    expect(await answerMarkRead(document, { name: 'Wanda Marcada' }, fakePace(), noDelete()))
      .toEqual({ name: 'Wanda Marcada', read: true, searchLeftText: 'Wanda Marcada'.length });
    // Com o botão de limpar, a caixa esvazia: nada de searchLeftText.
    installFakeWhatsApp({ clearButton: true });
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), noDelete())).toEqual({ name: 'Zeca Distante', opened: true });
    cleared();
  });

  it('a falha depois do clique (a conversa não abre) também diz que a pesquisa ficou com texto', async () => {
    installFakeWhatsApp({ opens: false });
    const ed = { ...fakeEditor(document), delete: () => false };
    expect(await answerOpenChat(document, { name: 'Zeca Distante' }, fakePace(), ed))
      .toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('não consegui limpar a pesquisa') } });
  });
});

describe('open_chat pela pesquisa seguido de mark_unread pela pesquisa (remarcação da sessão 2.5)', () => {
  // Nome com mais de 40 grafemas: a pesquisa digita só os 40 primeiros.
  const LONG: ChatRowSpec = {
    index: 9, title: 'Conversa Teste Com Um Nome Bem Compridíssimo Inventado', time: '01/11/2026', preview: 'Oi', unreadLabel: '1 mensagem não lida', unreadText: '1',
  };

  it('o foco vai para a caixa de texto da conversa na primeira tentativa do mark_unread: espera, digita de novo os 40 grafemas e marca', async () => {
    const log = installFakeWhatsApp({
      results: (q) => (q.startsWith('conversa teste com') ? [
        { label: 'Conversas', rows: [{ spec: header() === LONG.title ? { ...spec(LONG), unreadLabel: undefined, unreadText: undefined } : spec(LONG) }] },
        { label: 'Mensagens', rows: [] },
      ] : undefined),
    });
    expect(await answerOpenChat(document, { name: LONG.title, allowUnread: true }, fakePace(), fakeEditor(document)))
      .toEqual({ name: LONG.title, opened: true, wasUnread: true });
    cleared();
    // Logo depois de abrir, o WhatsApp põe o foco na caixa de texto da conversa (no meio da primeira tentativa de digitar).
    const composer = document.querySelector('[data-testid="conversation-compose-box-input"]') as HTMLElement;
    const ed = fakeEditor(document, (n) => { if (n === 3) composer.focus(); });
    const n0 = log.length;
    const pace = fakePace(29);
    const r = await answerMarkUnread(document, { name: LONG.title }, pace, ed);
    expect(r).toEqual({ name: LONG.title, markedUnread: true });
    expect(ed.inserted).toHaveLength(3 + 40);
    expect(pace.now()).toBeLessThanOrEqual(MARK_UNREAD_DEADLINE_MS);
    const a = acts(log.slice(n0));
    // A primeira tentativa limpa o que digitou; a segunda pesquisa, marca pelo menu e só então limpa.
    expect(a.filter((l) => l === 'search:0')).toHaveLength(2);
    expect(a.indexOf('item:Marcar como não lida')).toBeGreaterThan(a.indexOf('search:0'));
    expect(a.lastIndexOf('search:0')).toBeGreaterThan(a.indexOf('item:Marcar como não lida'));
    expect(log.some((l) => l.startsWith('key'))).toBe(false);
    cleared();
  });

  it('a nova tentativa cabe no prazo para os 40 grafemas da pesquisa (até no ritmo mais lento)', () => {
    // O mark_unread: 25 s menos os resultados, a reserva da limpeza e o que o menu precisa; sobra para a pausa e 40 grafemas.
    const end = MARK_UNREAD_DEADLINE_MS - FIND_SEARCH.resultsWaitMs - FIND_SEARCH.clearReserveMs - MENU_AFTER_FIND_MS;
    expect(end).toBeLessThanOrEqual(FIND_SEARCH.typeMaxMs);
    expect(FIND_SEARCH.retryPauseMs + searchTypingWorstMs(40)).toBeLessThan(end - 3_000);
  });
});

describe('search_probe: marcas de não lida e seção por linha (sem nomes)', () => {
  it('cada linha traz a seção, a contagem ou a bolinha e se tem menu; a seção "Conversas" diz se está inteira', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
    const all = grid.innerHTML;
    const sections: SearchSectionSpec[] = [
      {
        label: 'Conversas',
        rows: [
          { spec: { title: 'Rita Exemplo', time: '03/11/2026', preview: 'Combinado', unreadLabel: '2 mensagens não lidas', unreadText: '2' } },
          { spec: { title: 'Rita Exemplo Marcada', time: '02/11/2026', preview: 'Ok', unreadLabel: 'Não lidas' } },
          { spec: { title: 'Eu Inventado', time: '', preview: 'nota' }, kind: 'self' },
        ],
      },
      { label: 'Mensagens', rows: [{ spec: { title: 'Rita Exemplo', time: '03/11/2026', preview: 'trecho inventado' }, kind: 'message' }] },
    ];
    input().addEventListener('input', () => {
      grid.innerHTML = input().value === '' ? all : searchResultsHtml(sections).html;
    });
    const r = await answerSearchProbe(document, { query: 'Rita Exemplo' }, fakePace(), fakeEditor(document));
    if ('ok' in r) throw new Error(r.error.code);
    expect(r.resultRows).toEqual([
      { section: 'chats', header: true, listItem: 0, chatlistIndex: false, readable: false, exact: false, unreadCount: null, markedUnread: false, selfRow: false, withMenu: false },
      { section: 'chats', header: false, listItem: 1, chatlistIndex: false, readable: true, exact: true, unreadCount: 2, markedUnread: false, selfRow: false, withMenu: true },
      { section: 'chats', header: false, listItem: 2, chatlistIndex: false, readable: true, exact: false, unreadCount: null, markedUnread: true, selfRow: false, withMenu: true },
      { section: 'chats', header: false, listItem: 3, chatlistIndex: false, readable: true, exact: false, unreadCount: null, markedUnread: false, selfRow: true, withMenu: false },
      { section: 'messages', header: true, listItem: 4, chatlistIndex: false, readable: false, exact: false, unreadCount: null, markedUnread: false, selfRow: false, withMenu: false },
      { section: 'messages', header: false, listItem: 5, chatlistIndex: false, readable: true, exact: true, unreadCount: null, markedUnread: false, selfRow: false, withMenu: true },
    ]);
    expect(r.chatsSection).toEqual({ chats: 3, exact: 1, complete: true, proof: 'header', maxListItem: 5 });
    const json = JSON.stringify(r);
    for (const s of ['Rita', 'Eu Inventado', 'Combinado', 'trecho inventado']) expect(json, s).not.toContain(s);
    cleared();
  });
});

describe('open_chat com verifyRow e a conversa já aberta (sessão 4.1): a linha não montada é conferida pela pesquisa, sem clicar', () => {
  const setHeader = (name: string): void => {
    document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.textContent = name;
  };
  /** A mensagem de erro nunca traz o nome da conversa. */
  const noName = (r: unknown, name: string) => expect(JSON.stringify(r)).not.toContain(name);

  it('achada pela pesquisa e lida: opened false, nenhum clique em linha, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    setHeader('Zeca Distante');
    const r = await answerOpenChat(document, { name: 'Zeca Distante', verifyRow: true }, fakePace(), fakeEditor(document));
    expect(r).toEqual({ name: 'Zeca Distante', opened: false });
    expect(clicks(log)).toEqual(['click:search', 'search:0']);
    expect(header()).toBe('Zeca Distante');
    cleared();
  });

  it('achada e não lida (contagem; só a bolinha, mesmo com allowMarked): CHAT_UNREAD, nenhum clique em linha, pesquisa limpa', async () => {
    for (const [name, extra] of [['Yara Longe', {}], ['Wanda Marcada', { allowMarked: true }]] as const) {
      const log = installFakeWhatsApp();
      setHeader(name);
      const r = await answerOpenChat(document, { name, verifyRow: true, ...extra }, fakePace(), fakeEditor(document));
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD', message: expect.stringContaining('nada foi clicado, digitado nem enviado') } });
      noName(r, name);
      expect(clicks(log)).toEqual(['click:search', 'search:0']);
      cleared();
    }
  });

  it('homônimas na pesquisa: CHAT_AMBIGUOUS; não achada: CHAT_OPEN_FAILED; nenhum clique em linha, pesquisa limpa', async () => {
    for (const [name, code] of [['Xande Repetido', 'CHAT_AMBIGUOUS'], ['Ninguém Inventado', 'CHAT_OPEN_FAILED']] as const) {
      const log = installFakeWhatsApp();
      setHeader(name);
      const r = await answerOpenChat(document, { name, verifyRow: true }, fakePace(), fakeEditor(document));
      expect(r).toMatchObject({ ok: false, error: { code, message: expect.stringContaining('Nada foi clicado, digitado nem enviado') } });
      noName(r, name);
      expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
      cleared();
    }
  });

  it('aba em segundo plano e a linha não montada: falha fechada sem pesquisar nem clicar', async () => {
    const log = installFakeWhatsApp();
    setHeader('Zeca Distante');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const r = await answerOpenChat(document, { name: 'Zeca Distante', verifyRow: true }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('segundo plano') } });
    noName(r, 'Zeca Distante');
    expect(log).toEqual([]);
  });

  it('sem verifyRow, nada muda: a conversa já aberta com a linha não montada não é pesquisada (opened false)', async () => {
    const log = installFakeWhatsApp();
    setHeader('Yara Longe');
    expect(await answerOpenChat(document, { name: 'Yara Longe' }, fakePace(), fakeEditor(document))).toEqual({ name: 'Yara Longe', opened: false });
    expect(log).toEqual([]);
  });
});

describe('check_new_chat (sessão 4.6): as não lidas antes da conversa nova, pela pesquisa, sem clicar', () => {
  const check = (name: string, pace = fakePace(), ed = fakeEditor(document)) => answerCheckNewChat(document, { name }, pace, ed);
  /** Nada além da caixa de pesquisa foi clicado, nenhuma tecla, nenhum menu: o registro tem só o clique na caixa e a limpeza. */
  const onlySearch = (log: string[]): void => expect(clicks(log)).toEqual(['click:search', 'search:0']);
  const noName = (r: unknown, name: string) => expect(JSON.stringify(r)).not.toContain(name);

  it('uma conversa não lida além das linhas montadas (contagem, só a bolinha): CHAT_UNREAD, só a pesquisa tocada, limpa no fim', async () => {
    // (A página falsa só ignora maiúsculas na pesquisa; se o WhatsApp ignora acentos nela, fica para o teste ao vivo.)
    for (const name of ['Yara Longe', 'Wanda Marcada', 'yara longe', 'YARA LONGE']) {
      const log = installFakeWhatsApp();
      const before = header();
      const r = await check(name);
      expect(r, name).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } });
      noName(r, 'Yara');
      onlySearch(log);
      expect(header()).toBe(before);
      cleared();
    }
  });

  it('uma conversa lida além das linhas montadas: existing true; nenhuma com o nome: existing false; só a pesquisa tocada, limpa no fim', async () => {
    for (const [name, existing] of [['Zeca Distante', true], ['zeca distante', true], ['Ninguém Inventado', false]] as const) {
      // Durante a pesquisa, o aria-rowcount é o total de resultados (ao vivo, 2026-12-19): 0 prova "nenhum resultado".
      const log = installFakeWhatsApp({ rowCountFromResults: true });
      const before = header();
      expect(await check(name), name).toEqual({ existing });
      onlySearch(log);
      expect(header()).toBe(before);
      cleared();
    }
  });

  describe('com open (sessão 4.16): a conversa achada é aberta dali', () => {
    const openIt = (name: string) => answerCheckNewChat(document, { name, open: true }, fakePace(), fakeEditor(document));
    const label = (s: string | null): void => {
      const b = document.querySelector('[data-testid="conversation-info-header-button"]')!;
      if (s === null) b.removeAttribute('aria-label');
      else b.setAttribute('aria-label', s);
    };
    const PERSON = 'Informações de contato';

    it('de uma pessoa: um clique na linha, uma pesquisa só, limpa no fim', async () => {
      const log = installFakeWhatsApp();
      label(PERSON);
      expect(await openIt('zeca distante')).toEqual({ existing: true, chat: 'Zeca Distante', opened: true });
      expect(clicks(log)).toEqual(['click:search', 'click:row:Zeca Distante', 'search:0']);
      expect(header()).toBe('Zeca Distante');
      cleared();
      // A marca de abertura que o envio exige (baseline.ts), como a do open_contact.
      expect(takeOpenMark()).toMatchObject({ chat: 'Zeca Distante' });
    });

    it('já aberta: nenhuma linha é clicada', async () => {
      const log = installFakeWhatsApp();
      label(PERSON);
      document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.textContent = 'Zeca Distante';
      expect(await openIt('Zeca Distante')).toEqual({ existing: true, chat: 'Zeca Distante', opened: false });
      onlySearch(log);
      cleared();
    });

    it('um grupo com esse nome, ou sem saber o que é: sem chat (quem chama segue por "Nova conversa")', async () => {
      for (const s of ['Dados do grupo', 'Rótulo inventado', null]) {
        installFakeWhatsApp();
        label(s);
        expect(await openIt('Zeca Distante'), String(s)).toEqual({ existing: true });
        cleared();
      }
    });

    it('um contato com o mesmo nome em outra seção, ou linhas que faltam ver: nada é clicado', async () => {
      const zeca = { spec: spec(FAR.find((r) => r.title === 'Zeca Distante')!) };
      const cases: FakeOptions[] = [
        { results: () => [{ label: 'Conversas', rows: [zeca] }, { label: 'Contatos', rows: [zeca] }, { label: 'Mensagens', rows: [zeca] }] },
        { results: () => [{ label: 'Conversas', rows: [zeca] }, { label: 'Contatos', rows: [] }] },
      ];
      for (const o of cases) {
        const log = installFakeWhatsApp(o);
        label(PERSON);
        const before = header();
        expect(await openIt('Zeca Distante')).toEqual({ existing: true });
        onlySearch(log);
        expect(header()).toBe(before);
        cleared();
      }
    });

    it('não lida, homônimas ou nenhuma: como sem open, sem clicar em linha nenhuma', async () => {
      for (const [name, r] of [
        ['Yara Longe', { ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } }],
        ['Xande Repetido', { ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.homonyms(2) } }],
        ['Ninguém Inventado', { existing: false }],
      ] as const) {
        const log = installFakeWhatsApp({ rowCountFromResults: true });
        label(PERSON);
        expect(await openIt(name), name).toEqual(r);
        onlySearch(log);
        cleared();
      }
    });

    it('a conversa não abre depois do clique: CHAT_OPEN_FAILED, pesquisa limpa; open com number: BAD_REQUEST', async () => {
      installFakeWhatsApp({ opens: false });
      label(PERSON);
      expect(await openIt('Zeca Distante')).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
      cleared();
      expect(await answerCheckNewChat(document, { number: '+447700900123', open: true }, fakePace(), fakeEditor(document))).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    });
  });

  it('homônimas na seção "Conversas": CHAT_AMBIGUOUS, sem clicar, pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const r = await check('Xande Repetido');
    expect(r).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.homonyms(2) } });
    onlySearch(log);
    cleared();
  });

  it('a seção "Conversas" passa das linhas desenhadas (com ou sem a conversa entre elas): CHAT_AMBIGUOUS (falha fechada), pesquisa limpa', async () => {
    for (const name of ['Vera Teste', 'Ninguém Inventado']) {
      const log = installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.twinBeyondMounted, mountedUpTo: 20, rowCountFromResults: true });
      const r = await check(name);
      expect(r, name).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.incomplete } });
      onlySearch(log);
      cleared();
    }
  });

  it('uma não lida numa seção de rótulo desconhecido também para (CHAT_UNREAD); uma linha em "Mensagens" com o nome não conta', async () => {
    const odd = (): SearchSectionSpec[] => [
      { label: 'Conversas', rows: [] },
      { label: 'Grupos Inventados', rows: [{ spec: { title: 'Olga Fictícia', time: '01/11/2026', preview: 'x', unreadLabel: '1 mensagem não lida', unreadText: '1' } }] },
      { label: 'Mensagens', rows: [] },
    ];
    let log = installFakeWhatsApp({ results: odd });
    expect(await check('Olga Fictícia')).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    onlySearch(log);
    cleared();
    log = installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.onlyInMessages });
    expect(await check('Ulisses Só Mensagem')).toEqual({ existing: false });
    onlySearch(log);
    cleared();
  });

  it('uma menção (@) na linha dos resultados, mesmo sem contagem, conta como não lida', async () => {
    const log = installFakeWhatsApp({
      results: () => [
        { label: 'Conversas', rows: [{ spec: { title: 'Paula Inventada', time: '01/11/2026', preview: 'x', mention: true } }] },
        { label: 'Mensagens', rows: [] },
      ],
    });
    expect(await check('Paula Inventada')).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    onlySearch(log);
    cleared();
  });

  it('uma linha montada da lista com o nome e não lida: CHAT_UNREAD sem digitar nada (também com a aba em segundo plano)', async () => {
    for (const hidden of [false, true]) {
      const log = installFakeWhatsApp();
      if (hidden) Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      const ed = fakeEditor(document);
      expect(await check('carla modelo', fakePace(), ed)).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } });
      expect(ed.inserted).toEqual([]);
      expect(log).toEqual([]);
      Reflect.deleteProperty(document, 'visibilityState');
    }
  });

  it('uma linha montada lida com o nome ainda é pesquisada (uma homônima não lida pode estar além dela)', async () => {
    const log = installFakeWhatsApp({ extraRows: [] });
    expect(await check('Ana Exemplo')).toEqual({ existing: true });
    onlySearch(log);
    cleared();
  });

  it('aba em segundo plano: TAB_HIDDEN sem digitar nem rolar (a pesquisa precisa da aba visível)', async () => {
    const log = installFakeWhatsApp();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const ed = fakeEditor(document);
    const r = await check('Yara Longe', fakePace(), ed);
    expect(r).toEqual({ ok: false, error: { code: 'TAB_HIDDEN', message: CHECK_MSG.hidden } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
  });

  it('pesquisa com texto do usuário (sessão 4.5): apaga e confere; sem conseguir apagar, SEARCH_NOT_EMPTY sem digitar nada', async () => {
    let log = installFakeWhatsApp();
    input().value = 'texto do usuário';
    let ed = fakeEditor(document);
    expect(await check('Yara Longe', fakePace(), ed)).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } });
    expect(acts(log).slice(0, 2)).toEqual(['click:search', 'search:0']);
    cleared();
    log = installFakeWhatsApp();
    input().value = 'texto do usuário';
    ed = { ...fakeEditor(document), delete: () => false };
    const r = await check('Yara Longe', fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY', message: expect.stringMatching(/^Não dá para conferir.*tentei apagá-lo e não consegui/) } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual(['click:search']);
    expect(input().value).toBe('texto do usuário');
  });

  it('sem como digitar na pesquisa (sem execCommand): SEARCH_NOT_FOUND, nada tocado', async () => {
    const log = installFakeWhatsApp();
    expect(await answerCheckNewChat(document, { name: 'Yara Longe' }, fakePace())).toEqual({ ok: false, error: { code: 'SEARCH_NOT_FOUND', message: CHECK_MSG.noSearch } });
    expect(log).toEqual([]);
  });

  it('os resultados não vêm: SEARCH_INTERRUPTED, pesquisa limpa; o foco sai da caixa duas vezes: SEARCH_INTERRUPTED, caixa vazia', async () => {
    let log = installFakeWhatsApp({ frozen: true });
    expect(await check('Yara Longe')).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: expect.stringContaining('não vieram') } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
    log = installFakeWhatsApp();
    const other = document.createElement('button');
    document.body.appendChild(other);
    const ed = fakeEditor(document, (n) => { if (n === 3 || n === 6) other.focus(); });
    expect(await check('Yara Longe', fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: expect.stringContaining('Nada foi clicado nem aberto') } });
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    expect(input().value).toBe('');
  });

  it('a pesquisa não fica vazia no fim: o sucesso vira CHAT_OPEN_FAILED (o contato não é aberto) e a falha diz como a caixa ficou; só contagens', async () => {
    const noDelete = () => ({ ...fakeEditor(document), delete: () => false });
    installFakeWhatsApp();
    let r = await check('Zeca Distante', fakePace(), noDelete());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('ATENÇÃO') } });
    expect(JSON.stringify(r)).toContain(String('Zeca Distante'.length) + ' caracteres');
    noName(r, 'Zeca');
    expect(input().value).toBe('Zeca Distante');
    installFakeWhatsApp();
    r = await check('Yara Longe', fakePace(), noDelete());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD', message: expect.stringContaining('ATENÇÃO') } });
    noName(r, 'Yara');
    // Com o botão de limpar, a caixa esvazia e o resultado é o de sempre.
    installFakeWhatsApp({ clearButton: true });
    expect(await check('Zeca Distante', fakePace(), noDelete())).toEqual({ existing: true });
    cleared();
  });

  it('exceção no meio da digitação ou na leitura dos resultados: a exceção sobe, mas a pesquisa é limpa antes', async () => {
    installFakeWhatsApp();
    await expect(check('Zeca Distante', fakePace(), fakeEditor(document, (n) => { if (n === 4) throw new Error('falha inventada'); })))
      .rejects.toThrow('falha inventada');
    cleared();
    installFakeWhatsApp();
    const page = { ...domOpenChatPage(document, fakeEditor(document))!, activeFilter: () => 'all' as const };
    page.search!.results = () => { throw new Error('leitura falhou'); };
    await expect(checkNewChat(page, fakePace(), { name: 'Zeca Distante' })).rejects.toThrow('leitura falhou');
    cleared();
  });

  it('parâmetros inválidos (número, @, sem nome, campos a mais): BAD_REQUEST sem tocar em nada e sem repetir o nome', async () => {
    const log = installFakeWhatsApp();
    for (const params of [{ name: '+55 (11) 9999-0000' }, { name: '@ana' }, {}, { name: 'Yara Longe', allowUnread: true }]) {
      const r = await answerCheckNewChat(document, params, fakePace(), fakeEditor(document));
      expect(r, JSON.stringify(params)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      noName(r, '9999');
    }
    expect(log).toEqual([]);
  });

  it('filtro da lista que não é "Tudo" nem "Não lidas" (ou sem saber qual): CHAT_OPEN_FAILED antes de digitar, sem mexer no filtro', async () => {
    const press = (id: string | null): void => {
      for (const b of document.querySelectorAll('[data-testid="chat_list_filters_row"] button')) b.setAttribute('aria-pressed', String(b.id === id));
    };
    for (const id of ['label_item_9', null]) {
      const log = installFakeWhatsApp();
      press(id);
      const ed = fakeEditor(document);
      expect(await check('Zeca Distante', fakePace(), ed), String(id)).toEqual({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: CHECK_MSG.filter } });
      expect(ed.inserted).toEqual([]);
      expect(log).toEqual([]);
    }
    // Sem a fileira de filtros: também não dá para saber.
    let log = installFakeWhatsApp();
    document.querySelector('[data-testid="chat_list_filters_row"]')!.remove();
    expect(await check('Zeca Distante')).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(log).toEqual([]);
    // "Não lidas" ligado: a conferência segue (as não lidas continuam nos resultados).
    log = installFakeWhatsApp();
    press('label_item_1');
    expect(await check('Zeca Distante')).toEqual({ existing: true });
    onlySearch(log);
    cleared();
  });

  it('uma linha dos resultados sem nome legível (fora de "Mensagens"): CHAT_AMBIGUOUS, só a contagem, pesquisa limpa', async () => {
    const log = installFakeWhatsApp({
      results: () => [
        { label: 'Conversas', rows: [{ spec: { title: '', time: '01/11/2026', preview: 'x', unreadLabel: '1 mensagem não lida', unreadText: '1' } }] },
        { label: 'Mensagens', rows: [] },
      ],
    });
    expect(await check('Zeca Distante')).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.unreadable(1) } });
    onlySearch(log);
    cleared();
  });

  it('sem o cabeçalho "Conversas" (rótulo desconhecido), homônimas em outra seção também dão CHAT_AMBIGUOUS', async () => {
    const twin = { title: 'Rui Duplo', time: '01/11/2026', preview: 'x' };
    const log = installFakeWhatsApp({
      results: () => [{ label: 'Rótulo Inventado', rows: [{ spec: twin }, { spec: { ...twin, preview: 'y' } }] }, { label: 'Mensagens', rows: [] }],
      rowCountFromResults: true,
    });
    expect(await check('Rui Duplo')).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.homonyms(2) } });
    onlySearch(log);
    cleared();
  });

  it('grid vazio depois da pesquisa: sem a contagem 0, SEARCH_INTERRUPTED (pode estar carregando); com a contagem 0, nenhuma conversa', async () => {
    let log = installFakeWhatsApp({ results: () => [] });
    expect(await check('Ninguém Inventado')).toEqual({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: CHECK_MSG.noResults } });
    onlySearch(log);
    cleared();
    log = installFakeWhatsApp({ results: () => [], rowCountFromResults: true });
    expect(await check('Ninguém Inventado')).toEqual({ existing: false });
    onlySearch(log);
    cleared();
    // Só cabeçalhos, sem nenhuma linha de resultado: igual (sem a contagem 0, pode estar carregando).
    log = installFakeWhatsApp({ results: () => [{ label: 'Mensagens', rows: [] }] });
    expect(await check('Ninguém Inventado')).toEqual({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: CHECK_MSG.noResults } });
    onlySearch(log);
    cleared();
  });

  it('sessão 4.9: o estado vazio da pesquisa visto ao vivo (sem grid nem aria-rowcount, contêiner e texto conhecidos, estável) é nenhuma conversa', async () => {
    // O nome e o número (inventado), com o grid ainda na página e com ele fora dela.
    for (const gridGone of [false, true]) {
      let log = installFakeWhatsApp({ results: () => [], emptyState: { gridGone } });
      expect(await check('Ninguém Inventado'), String(gridGone)).toEqual({ existing: false });
      onlySearch(log);
      cleared();
      log = installFakeWhatsApp({ results: () => [], emptyState: { gridGone } });
      expect(await answerCheckNewChat(document, { number: '+447700900123' }, fakePace(), fakeEditor(document)), String(gridGone)).toEqual({ existing: false });
      onlySearch(log);
      cleared();
    }
    expect(searchEmptyStateHtml()).toContain(SEARCH_EMPTY_TEXT);
  });

  it('sessão 4.9: o estado vazio sem o data-testid, com outro texto, ou que muda na segunda leitura continua SEARCH_INTERRUPTED', async () => {
    const interrupted = { ok: false, error: { code: 'SEARCH_INTERRUPTED', message: CHECK_MSG.noResults } };
    for (const emptyState of [{ testid: false }, { text: 'Texto inventado de outro aviso' }, { text: SEARCH_EMPTY_TEXT + '.' }]) {
      const log = installFakeWhatsApp({ results: () => [], emptyState });
      expect(await check('Ninguém Inventado'), JSON.stringify(emptyState)).toEqual(interrupted);
      onlySearch(log);
      cleared();
    }
    // Na segunda leitura (a pausa de CHECK_EMPTY_STATE_RECHECK_MS), o estado vazio some, ou a caixa muda: falha fechada.
    const changes: (() => void)[] = [
      () => document.querySelectorAll('[data-fake-empty]').forEach((e) => e.remove()),
      () => { input().value = input().value + '1'; },
    ];
    for (const change of changes) {
      const log = installFakeWhatsApp({ results: () => [], emptyState: {} });
      const base = fakePace();
      const pace: Pace = { ...base, sleep: async (ms) => { if (ms === CHECK_EMPTY_STATE_RECHECK_MS) change(); await base.sleep(ms); } };
      expect(await check('Ninguém Inventado', pace)).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' } });
      expect(clicks(log)[0]).toBe('click:search');
    }
  });

  it('prazo com timers lentos (o dobro), com o nome mais longo da pesquisa e a nova tentativa: cabe no prazo, com a limpeza', async () => {
    installFakeWhatsApp();
    const pace = fakePace(13, 2);
    const other = document.createElement('button');
    document.body.appendChild(other);
    const long = 'Nome Inventado Bem Comprido Para O Teste De Prazo Da Pesquisa';
    const ed = fakeEditor(document, (n) => { if (n === 3) other.focus(); });
    const r = await check(long, pace, ed);
    expect('ok' in r ? r.error.code : 'ok').not.toBe('INTERNAL');
    expect(pace.now()).toBeLessThanOrEqual(CHECK_NEW_CHAT_DEADLINE_MS);
    expect(input().value).toBe('');
  });
});

describe('check_new_chat com emoji no nome (sessão 4.5: só o FE0E/FE0F não conta)', () => {
  const check = (name: string, pace = fakePace(), ed = fakeEditor(document)) => answerCheckNewChat(document, { name }, pace, ed);
  const onlySearch = (log: string[]): void => expect(clicks(log)).toEqual(['click:search', 'search:0']);
  const LIST = 'Lia Inventada \u{2764}\u{fe0f}';
  const HEAD = 'Lia Inventada \u{2764}';
  const row = (title: string, unread = false) => ({
    spec: { title, time: '01/11/2026', preview: 'x', ...(unread ? { unreadLabel: '1 mensagem não lida', unreadText: '1' } : {}) },
  });
  const results = (...rows: ReturnType<typeof row>[]) => (): SearchSectionSpec[] => [{ label: 'Conversas', rows }, { label: 'Mensagens', rows: [] }];

  it('a linha dos resultados não lida com o FE0F de um lado só: CHAT_UNREAD, pesquisa limpa', async () => {
    for (const [title, asked] of [[LIST, HEAD], [HEAD, LIST]] as const) {
      const log = installFakeWhatsApp({ results: results(row(title, true)), rowCountFromResults: true });
      expect(await check(asked), asked).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } });
      onlySearch(log);
      cleared();
    }
  });

  it('lida com o FE0F de um lado só: existing true; duas que só diferem pelo FE0F: homônimas (CHAT_AMBIGUOUS)', async () => {
    let log = installFakeWhatsApp({ results: results(row(LIST)), rowCountFromResults: true });
    expect(await check(HEAD)).toEqual({ existing: true });
    onlySearch(log);
    cleared();
    log = installFakeWhatsApp({ results: results(row(LIST), row(HEAD)), rowCountFromResults: true });
    expect(await check(HEAD)).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.homonyms(2) } });
    onlySearch(log);
    cleared();
  });

  it('outro emoji ou outra letra continuam outro nome: a não lida não conta (existing false)', async () => {
    for (const other of ['Lia Inventada \u{1f499}', 'Lia Inventadas \u{2764}\u{fe0f}', 'Lia Inventada']) {
      const log = installFakeWhatsApp({ results: results(row(other, true)), rowCountFromResults: true });
      expect(await check(LIST), other).toEqual({ existing: false });
      onlySearch(log);
      cleared();
    }
  });

  it('uma linha montada da lista não lida com o FE0F e o pedido sem ele: CHAT_UNREAD sem digitar nada', async () => {
    const log = installFakeWhatsApp({ extraRows: [{ index: 8, title: LIST, time: 'ontem', preview: 'x', unreadLabel: 'Não lidas' }] });
    const ed = fakeEditor(document);
    expect(await check(HEAD, fakePace(), ed)).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
  });
});

describe('check_new_chat com number (sessão 4.3): a pesquisa com o número canônico, as linhas pelos dígitos', () => {
  // Números só das faixas de ficção (Reino Unido +44 7700 900xxx, EUA +1 202-555-01xx).
  const NUMBER = '+447700900123';
  const check = (number: string, pace = fakePace(), ed = fakeEditor(document), title?: string) =>
    answerCheckNewChat(document, { number, ...(title === undefined ? {} : { title }) }, pace, ed);
  const onlySearch = (log: string[]): void => expect(clicks(log)).toEqual(['click:search', 'search:0']);
  const row = (title: string, unread = false) => ({
    spec: { title, time: '01/11/2026', preview: 'x', ...(unread ? { unreadLabel: '1 mensagem não lida', unreadText: '1' } : {}) },
  });
  const results = (...rows: ReturnType<typeof row>[]) => (): SearchSectionSpec[] => [{ label: 'Conversas', rows }, { label: 'Mensagens', rows: [] }];
  const noDigits = (r: unknown): void => expect(JSON.stringify(r).replace(/[\s\-().+]/g, '')).not.toMatch(/\d{8,}/);

  it('digita exatamente o número canônico na pesquisa da lista e limpa no fim', async () => {
    const log = installFakeWhatsApp({ results: results(row('+44 7700 900123')), rowCountFromResults: true });
    const ed = fakeEditor(document);
    expect(await check(NUMBER, fakePace(), ed)).toEqual({ existing: true });
    expect(ed.inserted.join('')).toBe(NUMBER);
    onlySearch(log);
    cleared();
  });

  it('uma conversa com os mesmos dígitos (outra formatação, marcas de direção) e não lida: CHAT_UNREAD (mensagem do número)', async () => {
    for (const title of ['+44 7700 900123', '\u{202a}+44 7700 900123\u{202c}', '+447700900123', '+44 (7700) 900-123']) {
      const log = installFakeWhatsApp({ results: results(row(title, true)), rowCountFromResults: true });
      const r = await check(NUMBER);
      expect(r, title).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unreadNumber } });
      noDigits(r);
      onlySearch(log);
      cleared();
    }
  });

  it('outro número, um prefixo ou um nome com os dígitos não contam: existing false', async () => {
    for (const title of ['+44 7700 900456', '+44 7700 90012', 'Clínica 447700900123', 'Fulana Teste']) {
      const log = installFakeWhatsApp({ results: results(row(title)), rowCountFromResults: true });
      expect(await check(NUMBER), title).toEqual({ existing: false });
      onlySearch(log);
      cleared();
    }
  });

  it('falha fechada: uma conversa não lida nos resultados da pesquisa pelo número que não casa (outro número, outro nome): CHAT_UNREAD', async () => {
    for (const title of ['+44 7700 900456', 'Clínica 447700900123', 'Fulana Teste']) {
      for (const sections of [
        results(row(title, true)),
        // Numa seção de rótulo desconhecido também.
        (): SearchSectionSpec[] => [{ label: 'Outra seção', rows: [row(title, true)] }, { label: 'Mensagens', rows: [] }],
        // Junto com a conversa do número, lida.
        results(row('+44 7700 900123'), row(title, true)),
      ]) {
        const log = installFakeWhatsApp({ results: sections, rowCountFromResults: true });
        const r = await check(NUMBER, fakePace(), fakeEditor(document), 'Clínica Exemplo');
        expect(r, title).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unreadInNumberSearch } });
        noDigits(r);
        expect(JSON.stringify(r)).not.toContain(title);
        onlySearch(log);
        cleared();
      }
    }
  });

  it('uma não lida só na seção "Mensagens" (uma mensagem com o número no texto) não conta: existing false', async () => {
    const log = installFakeWhatsApp({
      results: () => [{ label: 'Conversas', rows: [] }, { label: 'Mensagens', rows: [row('Fulana Teste', true)] }], rowCountFromResults: true,
    });
    expect(await check(NUMBER)).toEqual({ existing: false });
    onlySearch(log);
    cleared();
  });

  it('com title (perfil comercial): a conversa que a lista mostra pelo nome do perfil, não lida e além das linhas montadas: CHAT_UNREAD pelo título', async () => {
    for (const shown of ['Clínica Exemplo', 'clinica exemplo', 'CLÍNICA EXEMPLO']) {
      const log = installFakeWhatsApp({ results: results(row(shown, true)), rowCountFromResults: true });
      const r = await check(NUMBER, fakePace(), fakeEditor(document), 'Clínica Exemplo');
      // A mensagem do número (casou pelo título), e não a da falha fechada.
      expect(r, shown).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unreadNumber } });
      expect(JSON.stringify(r)).not.toMatch(/cl[ií]nica/i);
      onlySearch(log);
      cleared();
    }
  });

  it('com title: a conversa pelo nome do perfil, montada na lista e não lida: CHAT_UNREAD sem digitar nada', async () => {
    const log = installFakeWhatsApp({ extraRows: [{ index: 8, title: 'Clínica Exemplo', time: 'ontem', preview: 'x', unreadLabel: 'Não lidas' }] });
    const ed = fakeEditor(document);
    expect(await check(NUMBER, fakePace(), ed, 'Clínica Exemplo')).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unreadNumber } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
    // Sem o title, a mesma linha montada não casa (não é a conversa pelo número): segue para a pesquisa.
    const log2 = installFakeWhatsApp({ extraRows: [{ index: 8, title: 'Clínica Exemplo', time: 'ontem', preview: 'x', unreadLabel: 'Não lidas' }], results: results(), rowCountFromResults: true });
    expect(await check(NUMBER)).toEqual({ existing: false });
    onlySearch(log2);
    cleared();
  });

  it('com title: a conversa pelo nome do perfil, lida: existing true; com a do número também, CHAT_AMBIGUOUS', async () => {
    let log = installFakeWhatsApp({ results: results(row('Clínica Exemplo')), rowCountFromResults: true });
    expect(await check(NUMBER, fakePace(), fakeEditor(document), 'Clínica Exemplo')).toEqual({ existing: true });
    onlySearch(log);
    cleared();
    log = installFakeWhatsApp({ results: results(row('Clínica Exemplo'), row('+44 7700 900123')), rowCountFromResults: true });
    const r = await check(NUMBER, fakePace(), fakeEditor(document), 'Clínica Exemplo');
    expect(r).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.homonymsNumber(2) } });
    onlySearch(log);
    cleared();
  });

  it('com title com forma de telefone: casa só pelos dígitos do número (um título de outro número não conta)', async () => {
    const log = installFakeWhatsApp({ results: results(row('+44 7700 900456')), rowCountFromResults: true });
    expect(await check(NUMBER, fakePace(), fakeEditor(document), '+44 7700 900456')).toEqual({ existing: false });
    onlySearch(log);
    cleared();
  });

  it('duas conversas com os mesmos dígitos: CHAT_AMBIGUOUS (mensagem do número), pesquisa limpa', async () => {
    const log = installFakeWhatsApp({ results: results(row('+44 7700 900123'), row('+447700900123')), rowCountFromResults: true });
    const r = await check(NUMBER);
    expect(r).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.homonymsNumber(2) } });
    noDigits(r);
    onlySearch(log);
    cleared();
  });

  it('a seção passa das linhas desenhadas: CHAT_AMBIGUOUS (mensagem do número)', async () => {
    const log = installFakeWhatsApp({ results: () => SEARCH_SCENARIOS.twinBeyondMounted, mountedUpTo: 20, rowCountFromResults: true });
    expect(await check(NUMBER)).toEqual({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: CHECK_MSG.incompleteNumber } });
    onlySearch(log);
    cleared();
  });

  it('uma linha montada da lista com os mesmos dígitos e não lida: CHAT_UNREAD sem digitar nada', async () => {
    const log = installFakeWhatsApp({ extraRows: [{ index: 8, title: '+44 7700 900123', time: 'ontem', preview: 'x', unreadLabel: 'Não lidas' }] });
    const ed = fakeEditor(document);
    expect(await check(NUMBER, fakePace(), ed)).toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unreadNumber } });
    expect(ed.inserted).toEqual([]);
    expect(log).toEqual([]);
  });

  it('o resto é o do name: aba escondida, pesquisa com texto, filtro; {name} continua com as mensagens de antes', async () => {
    let log = installFakeWhatsApp();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    expect(await check(NUMBER)).toEqual({ ok: false, error: { code: 'TAB_HIDDEN', message: CHECK_MSG.hidden } });
    expect(log).toEqual([]);
    Reflect.deleteProperty(document, 'visibilityState');
    // Sessão 4.5: texto do usuário na pesquisa da lista é apagado antes (a preparação da lista), também com number; depois, a
    // conferência pelo número como sempre (o resultado aqui não é a falha SEARCH_NOT_EMPTY de antes).
    log = installFakeWhatsApp({ results: (q) => (q === 'texto do usuário' ? [] : undefined) });
    input().value = 'texto do usuário';
    input().dispatchEvent(new Event('input', { bubbles: true }));
    log.length = 0;
    const r = await check(NUMBER);
    expect(r).not.toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(clicks(log).slice(0, 2)).toEqual(['click:search', 'search:0']);
    expect(log.some((l) => l.startsWith('click:row'))).toBe(false);
    cleared();
    log = installFakeWhatsApp({ results: results(row('Yara Longe', true)) });
    expect(await answerCheckNewChat(document, { name: 'Yara Longe' }, fakePace(), fakeEditor(document)))
      .toEqual({ ok: false, error: { code: 'CHAT_UNREAD', message: CHECK_MSG.unread } });
    onlySearch(log);
  });

  it('parâmetros inválidos (número fora da forma canônica, name e number juntos, campo a mais): BAD_REQUEST sem tocar em nada', async () => {
    const log = installFakeWhatsApp();
    for (const params of [
      { number: '+44 7700 900123' }, { number: '447700900123' }, { number: NUMBER, name: 'Yara Longe' }, { number: NUMBER, allowUnread: true },
      { number: '+55119000000000' }, { number: NUMBER, title: '' }, { number: NUMBER, title: 'x'.repeat(201) },
      { name: 'Yara Longe', title: 'Clínica Exemplo' },
    ]) {
      const r = await answerCheckNewChat(document, params, fakePace(), fakeEditor(document));
      expect(r, JSON.stringify(params)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      noDigits(r);
    }
    expect(log).toEqual([]);
  });
});

describe('open_chat com unique (sessão 4.21): a conversa de um envio sem clique', () => {
  const open = (name: string, o: object = {}) => answerOpenChat(document, { name, unique: true, verifyRow: true, ...o }, fakePace(), fakeEditor(document));
  const chats = (...titles: string[]): SearchSectionSpec => ({ label: 'Conversas', rows: titles.map((title) => ({ spec: { title, time: '10:00', preview: 'Oi' } })) });
  const MESSAGES_SECTION: SearchSectionSpec = { label: 'Mensagens', rows: [] };
  const rowClicks = (log: string[]): string[] => log.filter((l) => l.startsWith('click:row'));

  it('sempre pela pesquisa e clicando, também com a linha montada e com a conversa já aberta', async () => {
    const log = installFakeWhatsApp();
    expect(header()).toBe('Ana Exemplo');
    expect(await open('Ana Exemplo')).toEqual({ name: 'Ana Exemplo', opened: true });
    expect(clicks(log)).toEqual(['click:search', 'click:row:Ana Exemplo', 'search:0']);
    cleared();
  });

  it.each<[string, string, SearchSectionSpec[]]>([
    ['duas com o nome', 'CHAT_AMBIGUOUS', [chats('Zeca Distante', 'Zeca Distante'), MESSAGES_SECTION]],
    ['outra que só difere em maiúsculas ou acentos', 'CHAT_AMBIGUOUS', [chats('Zeca Distante', 'zéca distante'), MESSAGES_SECTION]],
    ['só uma quase igual', 'CHAT_AMBIGUOUS', [chats('ZECA DISTANTE'), MESSAGES_SECTION]],
    ['um contato, sem conversa, com o mesmo nome', 'CHAT_AMBIGUOUS', [chats('Zeca Distante'), { label: 'Contatos', rows: [{ spec: { title: 'Zeca Distante', time: '', preview: '' } }] }, MESSAGES_SECTION]],
    ['nenhuma', 'CHAT_NOT_FOUND', [chats('Outra Zeca Distante'), MESSAGES_SECTION]],
  ])('a pesquisa mostra %s: %s, nada clicado, pesquisa limpa', async (_name, code, results) => {
    const log = installFakeWhatsApp({ results: () => results });
    expect(await open('Zeca Distante')).toMatchObject({ ok: false, error: { code } });
    expect(rowClicks(log)).toEqual([]);
    cleared();
  });

  it('resultados além dos desenhados: não prova que é a única', async () => {
    const log = installFakeWhatsApp({ results: () => [chats('Zeca Distante', ...Array.from({ length: 30 }, (_, i) => 'Conversa ' + i)), MESSAGES_SECTION], mountedUpTo: 10 });
    expect(await open('Zeca Distante')).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(rowClicks(log)).toEqual([]);
  });

  it('não lida, com index, em segundo plano, ou outra conversa abrindo: não', async () => {
    let log = installFakeWhatsApp();
    expect(await open('Yara Longe', { allowUnread: true })).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(await open('Zeca Distante', { index: 3 })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    expect(await open('Zeca Distante')).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    Reflect.deleteProperty(document, 'visibilityState');
    expect(rowClicks(log)).toEqual([]);
    log = installFakeWhatsApp({ opens: false });
    expect(await open('Zeca Distante')).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(rowClicks(log)).toHaveLength(1);
  });
});
