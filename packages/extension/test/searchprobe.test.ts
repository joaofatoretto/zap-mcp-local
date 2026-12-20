// @vitest-environment jsdom
import { isCountedAction } from '@zap/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { CONTENT_SEARCH_PROBE, handleRequest } from '../src/logic';
import type { TabsApi } from '../src/logic';
import { probeDom } from '../src/probe';
import { isInPersonalZone, redactAttributes } from '../src/redact';
import { answerSearchProbe } from '../src/searchprobe';
import searchProbeSource from '../src/searchprobe.ts?raw';
import { CONTEXT_BUTTON_HTML, ROW_MENU_LABELS, menuHtml } from './fixtures/chatmenu-2026-12';
import { fakeEditor } from './fixtures/search-editor';
import { CHAT_ROWS, WHATSAPP_APP_HTML, chatRow } from './fixtures/whatsapp-2026-12';

function fakePace(seed = 11) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

const SEARCH_INPUT = '[data-testid="chat-list-search-container"] input';
const input = (): HTMLInputElement => document.querySelector(SEARCH_INPUT) as HTMLInputElement;

/** Todo dado inventado da lista: nada disso pode sair no resultado da sonda. */
const PRIVATE = CHAT_ROWS.flatMap((r) => [r.title, r.preview, ...(r.sender ? [r.sender] : [])]);

let dispose: (() => void) | null = null;
afterEach(() => {
  dispose?.();
  dispose = null;
  document.body.innerHTML = '';
  Reflect.deleteProperty(document, 'visibilityState');
});

/**
 * WhatsApp falso: a pesquisa filtra as linhas pelo texto da caixa (com um cabeçalho "Conversas" antes) e volta a lista inteira
 * quando a caixa esvazia; o menu da linha abre pela seta e fecha com Escape dentro dele. Devolve o registro do que a página viu.
 */
function installFakeWhatsApp(): string[] {
  document.body.innerHTML = WHATSAPP_APP_HTML;
  const log: string[] = [];
  const ac = new AbortController();
  const opt = { capture: true, signal: ac.signal };
  const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
  const all = grid.innerHTML;
  const titleOf = (row: Element | null): string => row?.querySelector('[data-testid="cell-frame-title"] span[title]')?.getAttribute('title') ?? '?';
  input().addEventListener('input', () => {
    const q = input().value.toLowerCase();
    log.push('search:' + q.length);
    grid.innerHTML = q === '' ? all
      : '<div role="row"><div><div>Conversas</div></div></div>' + CHAT_ROWS.filter((r) => r.title.toLowerCase().includes(q)).map(chatRow).join('');
  }, opt);
  const closeMenu = (): void => document.querySelectorAll('[data-fake-layer]').forEach((l) => l.remove());
  document.addEventListener('mouseover', (e) => {
    const t = e.target as Element;
    const cell = t.closest('[data-testid="cell-frame-container"]');
    if (!cell) return;
    if (t === cell) log.push('hover:' + titleOf(cell.closest('[role="row"]')));
    const slot = cell.querySelector('[role="gridcell"][aria-colindex="1"] > span:nth-child(3)');
    if (slot && !slot.querySelector('[data-testid="context-btn"]')) slot.innerHTML = CONTEXT_BUTTON_HTML;
  }, opt);
  document.addEventListener('mouseout', (e) => {
    if ((e.target as Element).matches('[data-testid="cell-frame-container"]')) log.push('unhover');
  }, opt);
  document.addEventListener('click', (e) => {
    const t = e.target as Element;
    const btn = t.closest('[data-testid="context-btn"]');
    if (btn) {
      log.push('button:' + titleOf(btn.closest('[role="row"]')));
      const layer = document.createElement('div');
      layer.setAttribute('data-fake-layer', '');
      layer.innerHTML = menuHtml([...ROW_MENU_LABELS, 'Item Inventado Pessoal']);
      document.querySelector('#app')!.appendChild(layer);
      (layer.querySelector('[role="menuitem"]') as HTMLElement).focus();
      return;
    }
    if (t.closest('[role="menuitem"]')) log.push('item:' + t.closest('[role="menuitem"]')!.getAttribute('aria-label'));
    else if (t === input()) log.push('click:search');
    else log.push('click:' + (t.closest('[role="row"]') ? 'row' : t.localName));
  }, opt);
  document.addEventListener('contextmenu', () => log.push('contextmenu'), opt);
  for (const type of ['keydown', 'keyup', 'keypress']) {
    document.addEventListener(type, (e) => {
      const k = (e as KeyboardEvent).key;
      const inMenu = (e.target as Element).closest('[role="menu"]') !== null;
      if (type === 'keydown' && k === 'Escape' && inMenu) {
        log.push('escape');
        closeMenu();
      } else if (!(type === 'keyup' && k === 'Escape' && inMenu)) log.push(type + ':' + k + (inMenu ? '' : ':fora'));
    }, opt);
  }
  document.addEventListener('mousedown', (e) => {
    const t = e.target as Element;
    if ((e as MouseEvent).button === 0 && t.closest('[role="row"]') && !t.closest('[data-testid="context-btn"]')) log.push('leftdown:row');
  }, opt);
  dispose = () => ac.abort();
  return log;
}

const noLeak = (value: unknown): void => {
  const json = JSON.stringify(value);
  for (const s of PRIVATE) expect(json, s).not.toContain(s);
  expect(json).not.toContain('Item Inventado');
};

describe('search_probe', () => {
  it('digita, conta, sonda com redação estrita e limpa a pesquisa; nenhum nome sai em claro', async () => {
    const log = installFakeWhatsApp();
    const r = await answerSearchProbe(document, { query: 'Bruno Teste' }, fakePace(), fakeEditor(document));
    if ('ok' in r) throw new Error(r.error.code + ': ' + r.error.message);
    expect(r).toMatchObject({
      typed: 11, queryGraphemes: 11, valueMatched: true, cleared: true, valueLengthAfter: 0, focusedAfter: false, listRestored: true,
      exact: { matches: 1, unread: 0, indexes: [1], withoutIndex: 0, loose: 0 },
    });
    expect(r.wait.changed).toBe(true);
    expect(r.before).toMatchObject({ rows: CHAT_ROWS.length, readable: CHAT_ROWS.length });
    expect(r.during).toMatchObject({ rows: 2, readable: 1 });
    expect(r.after).toEqual(r.before);
    expect(r.knownTexts.map((k) => k.label)).toEqual(['Conversas']);
    expect(r.knownTexts[0]!.chain.join(' ')).toContain('[role=row]');
    expect(r.menu).toBeUndefined();
    expect(r.tree.id).toBe('side');
    // O placeholder da caixa é um rótulo fixo da interface: sai em claro; os títulos das linhas, não.
    expect(JSON.stringify(r.tree)).toContain('Pesquisar ou começar uma nova conversa');
    noLeak(r);
    expect(input().value).toBe('');
    expect(document.activeElement).not.toBe(input());
    // Uma letra por evento de digitação, e o apagar no fim. Nenhuma tecla, nenhum clique fora da caixa.
    expect(log.filter((l) => l.startsWith('search:'))).toEqual([...Array.from({ length: 11 }, (_, i) => 'search:' + (i + 1)), 'search:0']);
    // Um clique só: na limpeza o foco ainda está na caixa.
    expect(log.filter((l) => !l.startsWith('search:'))).toEqual(['click:search']);
  });

  it('aba em segundo plano: TAB_HIDDEN sem tocar em nada', async () => {
    const log = installFakeWhatsApp();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    const ed = fakeEditor(document);
    expect(await answerSearchProbe(document, { query: 'Bruno' }, fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'TAB_HIDDEN' } });
    expect(log).toEqual([]);
    expect(ed.inserted).toEqual([]);
    expect(document.activeElement).not.toBe(input());
  });

  it('pesquisa com texto (sessão 4.5): apaga o texto do usuário e sonda; sem conseguir apagar, SEARCH_NOT_EMPTY sem digitar nada', async () => {
    let log = installFakeWhatsApp();
    input().value = 'texto do usuário';
    let ed = fakeEditor(document);
    expect(await answerSearchProbe(document, { query: 'Bruno' }, fakePace(), ed)).toMatchObject({ typed: 5, cleared: true });
    expect(log.slice(0, 2)).toEqual(['click:search', 'search:0']);
    expect(ed.inserted.join('')).toBe('Bruno');
    expect(input().value).toBe('');
    // Uma página falsa por vez: os ouvintes da anterior saem.
    dispose?.();
    log = installFakeWhatsApp();
    input().value = 'texto do usuário';
    ed = { ...fakeEditor(document), delete: () => false };
    expect(await answerSearchProbe(document, { query: 'Bruno' }, fakePace(), ed)).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(log).toEqual(['click:search']);
    expect(ed.inserted).toEqual([]);
    expect(input().value).toBe('texto do usuário');
  });

  it('erro no meio da digitação (exceção): a pesquisa é limpa no finally e a mensagem diz isso', async () => {
    installFakeWhatsApp();
    const ed = fakeEditor(document, (n) => { if (n === 3) throw new Error('falha inventada'); });
    const r = await answerSearchProbe(document, { query: 'Bruno Teste' }, fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'INTERNAL', message: expect.stringContaining('A pesquisa foi limpa') } });
    expect(input().value).toBe('');
    expect(document.activeElement).not.toBe(input());
  });

  it('o foco sai da caixa no meio: SEARCH_INTERRUPTED, nada digitado fora e a pesquisa limpa', async () => {
    const log = installFakeWhatsApp();
    const other = document.createElement('button');
    document.body.appendChild(other);
    const ed = fakeEditor(document, (n) => { if (n === 4) other.focus(); });
    const r = await answerSearchProbe(document, { query: 'Bruno Teste' }, fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: expect.stringContaining('ficou vazia') } });
    expect(ed.inserted).toHaveLength(4);
    expect(input().value).toBe('');
    expect(log.filter((l) => /^key/.test(l))).toEqual([]);
  });

  it('o texto muda por outra mão no meio: SEARCH_INTERRUPTED e o texto que não é nosso fica', async () => {
    installFakeWhatsApp();
    const ed = fakeEditor(document, (n) => { if (n === 2) input().value = 'Outra coisa'; });
    const r = await answerSearchProbe(document, { query: 'Bruno Teste' }, fakePace(), ed);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED', message: expect.stringContaining('não é nosso') } });
    expect(input().value).toBe('Outra coisa');
  });

  it('menu: abre pela seta na única linha lida com o nome exato, lista os rótulos (desconhecidos mascarados), fecha com Escape no menu', async () => {
    const log = installFakeWhatsApp();
    const r = await answerSearchProbe(document, { query: 'Bruno Teste', menu: true }, fakePace(), fakeEditor(document));
    if ('ok' in r) throw new Error(r.error.code);
    expect(r.menu).toMatchObject({ via: 'button', opened: true, escapeOn: 'active', closed: true });
    expect(r.menu!.items.slice(0, ROW_MENU_LABELS.length)).toEqual([...ROW_MENU_LABELS]);
    expect(r.menu!.items.at(-1)).toBe('aaaa aaaaaaaaa aaaaaaa');
    noLeak(r);
    const acts = log.filter((l) => !l.startsWith('search:'));
    expect(acts).toEqual(['click:search', 'hover:Bruno Teste', 'button:Bruno Teste', 'escape', 'unhover', 'click:search']);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(r.cleared).toBe(true);
    expect(input().value).toBe('');
  });

  it('menu numa linha não lida: pula (sem ponteiro, sem clique) e diz por quê; sem nome exato ou com vários, também', async () => {
    let log = installFakeWhatsApp();
    let r = await answerSearchProbe(document, { query: 'Carla Modelo', menu: true }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ menuSkipped: 'unread', exact: { matches: 1, unread: 1 }, cleared: true });
    expect(log.filter((l) => !l.startsWith('search:'))).toEqual(['click:search']);
    dispose?.();
    log = installFakeWhatsApp();
    r = await answerSearchProbe(document, { query: 'Bruno', menu: true }, fakePace(), fakeEditor(document));
    expect(r).toMatchObject({ menuSkipped: 'no_exact_match', exact: { matches: 0 } });
    expect(log.some((l) => l.startsWith('hover') || l.startsWith('button'))).toBe(false);
  });

  it('parâmetros: query vazia, só espaços, com controle ou longa demais é BAD_REQUEST sem tocar em nada', async () => {
    const log = installFakeWhatsApp();
    for (const p of [{}, { query: '' }, { query: '   ' }, { query: 'Ana\nB' }, { query: 'x'.repeat(201) }, { query: 'Ana', extra: 1 }, { query: 'Ana', maxNodes: 0 }]) {
      expect(await answerSearchProbe(document, p, fakePace(), fakeEditor(document)), JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    expect(log).toEqual([]);
  });
});

describe('search_probe na extensão', () => {
  const tabs = (over: Partial<TabsApi>): TabsApi => ({ query: async () => [{ id: 7 }], sendMessage: async () => ({}), ...over });
  const rq = (params?: unknown) => ({ type: 'request' as const, id: 'q1', method: 'search_probe', ...(params === undefined ? {} : { params }) });

  it('vai ao content script com os padrões; parâmetros inválidos não tocam nas abas; conta no limite de ritmo', async () => {
    let sent: unknown;
    await handleRequest(rq({ query: 'Ana' }), tabs({ sendMessage: async (_id, m) => ((sent = m), {}) }));
    expect(sent).toEqual({ type: CONTENT_SEARCH_PROBE, params: { query: 'Ana', menu: false, maxDepth: 40, maxNodes: 3000 } });
    const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });
    expect(await handleRequest(rq({ query: '' }), noTabs)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(isCountedAction('search_probe')).toBe(true);
    expect(await handleRequest(rq({ query: 'Ana' }), tabs({ sendMessage: async () => ({ ok: false, error: { code: 'SEARCH_NOT_EMPTY', message: 'x' } }) })))
      .toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
  });
});

describe('zonas pessoais da pesquisa e redação estrita', () => {
  it('tudo dentro de #pane-side e as grades e listas do #side são zona pessoal; o #pane-side em si não', () => {
    document.body.innerHTML = '<div id="side"><div id="pane-side"><div><span title="Nome Inventado" data-x="a"></span></div></div>'
      + '<div role="list"><div><span title="Outro Nome" data-x="b"></span></div></div><div><span title="Fora" data-x="c"></span></div></div>';
    const el = (x: string): Element => document.querySelector('[data-x="' + x + '"]')!;
    expect(isInPersonalZone(document.querySelector('#pane-side')!)).toBe(false);
    expect(isInPersonalZone(el('a'))).toBe(true);
    expect(isInPersonalZone(el('b'))).toBe(true);
    expect(isInPersonalZone(el('c'))).toBe(false);
    expect(redactAttributes(el('a')).attrs?.title).toBe('aaaa aaaaaaaaa');
    expect(redactAttributes(el('c')).attrs?.title).toBe('Fora');
  });

  it('estrita: fora de zona também mascara, menos rótulos fixos e ids estruturais', () => {
    document.body.innerHTML = '<div id="side"><button aria-label="Cancelar pesquisa" data-x="a"></button><span id="nome-x" title="Fora" data-x="b"></span>'
      + '<span data-testid="conv-msg-5511900000001@c.us" data-x="c"></span></div>';
    const el = (x: string): Element => document.querySelector('[data-x="' + x + '"]')!;
    expect(redactAttributes(el('a'), { strict: true }).attrs?.['aria-label']).toBe('Cancelar pesquisa');
    expect(redactAttributes(el('b'), { strict: true })).toMatchObject({ id: 'aaaa-a', attrs: { title: 'Aaaa'.toLowerCase() } });
    expect(redactAttributes(el('c'), { strict: true }).attrs?.['data-testid']).not.toContain('5511');
    const tree = probeDom(document.querySelector('#side')!, { strict: true }).tree;
    expect(tree.id).toBe('side');
    expect(JSON.stringify(tree)).not.toContain('Fora');
  });
});

describe('código-fonte do searchprobe.ts', () => {
  const code = searchProbeSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  it('um único Escape, dentro do menu; o único clique de botão esquerdo é na seta; nenhuma outra tecla', () => {
    expect(code.match(/pressEscape\(/g)).toHaveLength(1);
    expect(code).toContain('if (!m.isConnected || !m.matches(menuSel)) continue;');
    expect([...code.matchAll(/humanClick\(([^,)]+)/g)].map((m) => m[1])).toEqual(['button']);
    for (const bad of ['KeyboardEvent', 'keydown', "'Enter'", 'insertText(', 'execCommand']) expect(code, bad).not.toContain(bad);
  });
});
