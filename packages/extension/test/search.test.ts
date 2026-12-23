// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import {
  SEARCH_QUERY_MAX_GRAPHEMES, SEARCH_TYPE_PACE, clearSearch, domSearchPage, searchQuery, splitGraphemes, typeInSearch, waitSearchResults,
} from '../src/search';
import type { SearchPage } from '../src/search';
import searchSource from '../src/search.ts?raw';
import { fakeEditor } from './fixtures/search-editor';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

// Nomes inventados.
const FAMILY = '\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}';
const FLAG = '\u{1F1E7}\u{1F1F7}';
const THUMB = '\u{1F44D}\u{1F3FD}';

function fakePace(seed = 5, sleeps: number[] = []) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

interface FakeOptions {
  value?: string | null;
  hidden?: boolean;
  /** focus() põe o foco na caixa (padrão true). */
  focusable?: boolean;
  /** Chamado depois de cada inserção (n = quantas até agora), para simular o que acontece no meio da digitação. */
  onInsert?: (n: number, st: { value: string | null; focused: boolean }) => void;
  insertFails?: boolean;
  /** O delete da seleção esvazia a caixa (padrão true). */
  deleteWorks?: boolean;
  /** Gancho do botão de limpar. */
  clearButton?: boolean;
}

function fakeSearch(o: FakeOptions, pace: Pace) {
  const st = { value: o.value === undefined ? '' : o.value, focused: false, selected: false };
  const log: string[] = [];
  const inserts: { g: string; at: number }[] = [];
  let sig = 'antes';
  const page: SearchPage = {
    isHidden: () => o.hidden ?? false,
    value: () => st.value,
    isFocused: () => st.focused,
    async click() {
      log.push('click');
      return st.value !== null;
    },
    focus() {
      log.push('focus');
      if (o.focusable !== false) st.focused = true;
    },
    selectAll() {
      log.push('selectAll');
      st.selected = true;
    },
    insertText(t) {
      log.push('insert:' + t);
      if (o.insertFails) return false;
      inserts.push({ g: t, at: pace.now() });
      st.value = (st.value ?? '') + t;
      st.selected = false;
      o.onInsert?.(inserts.length, st);
      return true;
    },
    deleteSelection() {
      log.push('delete');
      if (o.deleteWorks === false) return true;
      if (st.selected) st.value = '';
      return true;
    },
    blur() {
      log.push('blur');
      st.focused = false;
    },
    resultsSignature: () => sig,
    ...(o.clearButton
      ? {
          async clickClearButton() {
            log.push('clearButton');
            st.value = '';
            return true;
          },
        }
      : {}),
  };
  return { page, st, log, inserts, setSig: (s: string) => { sig = s; } };
}

describe('searchQuery e grafemas', () => {
  it('emoji com modificadores, bandeiras e acentos não se dividem', () => {
    const decomposed = 'Jose' + String.fromCodePoint(0x301);
    expect(splitGraphemes(FAMILY + ' ' + FLAG + THUMB)).toEqual([FAMILY, ' ', FLAG, THUMB]);
    expect(splitGraphemes(decomposed)).toHaveLength(4);
    // cleanText normaliza (NFC): o acento solto vira a letra acentuada.
    expect(searchQuery(decomposed)).toBe('José');
  });

  it('cleanText, sem caracteres de controle, cortado em 40 grafemas e sem espaço no fim', () => {
    expect(searchQuery('  Ana   Exemplo\u{202A} ')).toBe('Ana Exemplo');
    expect(searchQuery('Ana\u{7}\u{1B}Exemplo')).toBe('AnaExemplo');
    expect(searchQuery('Ana\nExemplo')).toBe('Ana Exemplo');
    const long = FAMILY.repeat(45);
    expect(splitGraphemes(searchQuery(long))).toHaveLength(SEARCH_QUERY_MAX_GRAPHEMES);
    expect(searchQuery('a'.repeat(39) + ' bcd')).toBe('a'.repeat(39));
    expect(searchQuery('\u{200E}  ')).toBe('');
  });
});

describe('typeInSearch', () => {
  it('clica, põe o foco e digita grafema por grafema em ritmo humano', async () => {
    const sleeps: number[] = [];
    const pace = fakePace(5, sleeps);
    const f = fakeSearch({}, pace);
    const query = 'Zé ' + FAMILY + FLAG;
    const r = await typeInSearch(f.page, pace, query, { deadlineAt: 60_000 });
    expect(r).toMatchObject({ ok: true, graphemes: 5 });
    expect(f.log).toEqual(['click', 'focus', 'insert:Z', 'insert:é', 'insert: ', 'insert:' + FAMILY, 'insert:' + FLAG]);
    expect(f.st.value).toBe(query);
    // Pausa antes do primeiro grafema e entre os grafemas (às vezes uma longa a mais); nada depois do último.
    const [first, ...gaps] = sleeps.filter((ms) => ms !== 0).slice(-5);
    expect(first).toBeGreaterThanOrEqual(SEARCH_TYPE_PACE.beforeTypeMs[0]);
    for (const g of gaps) {
      expect(g).toBeGreaterThanOrEqual(SEARCH_TYPE_PACE.graphemeMs[0]);
      expect(g).toBeLessThanOrEqual(SEARCH_TYPE_PACE.graphemeMs[1] + SEARCH_TYPE_PACE.longPauseMs[1]);
    }
  });

  it('caixa com texto: SEARCH_NOT_EMPTY sem tocar em nada', async () => {
    const pace = fakePace();
    const f = fakeSearch({ value: 'algo do usuário' }, pace);
    const r = await typeInSearch(f.page, pace, 'Ana', { deadlineAt: 60_000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' }, touched: false, typed: 0 });
    expect(f.log).toEqual([]);
    expect(f.st.value).toBe('algo do usuário');
  });

  it('sem a caixa: SEARCH_NOT_FOUND; aba escondida: TAB_HIDDEN; nada é tocado', async () => {
    const pace = fakePace();
    const none = fakeSearch({ value: null }, pace);
    expect(await typeInSearch(none.page, pace, 'Ana', { deadlineAt: 60_000 })).toMatchObject({ error: { code: 'SEARCH_NOT_FOUND' }, touched: false });
    const hidden = fakeSearch({ hidden: true }, pace);
    expect(await typeInSearch(hidden.page, pace, 'Ana', { deadlineAt: 60_000 })).toMatchObject({ error: { code: 'TAB_HIDDEN' }, touched: false });
    expect([...none.log, ...hidden.log]).toEqual([]);
  });

  it('não conseguiu pôr o foco: nada é digitado', async () => {
    const pace = fakePace();
    const f = fakeSearch({ focusable: false }, pace);
    const r = await typeInSearch(f.page, pace, 'Ana', { deadlineAt: 60_000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' }, typed: 0, touched: true });
    expect(f.log.some((l) => l.startsWith('insert:'))).toBe(false);
  });

  it('o foco sai da caixa no meio: para, apaga o que digitou e tira o foco', async () => {
    const pace = fakePace();
    const f = fakeSearch({ onInsert: (n, st) => { if (n === 3) st.focused = false; } }, pace);
    const r = await typeInSearch(f.page, pace, 'Ana Exemplo', { deadlineAt: 60_000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' }, typed: 3, touched: true, cleanup: { empty: true, via: 'delete' } });
    expect(r.ok ? '' : r.error.message).toContain('ficou vazia');
    const firstStop = f.log.indexOf('insert:a') + 1;
    expect(f.log.slice(firstStop)).toEqual(['click', 'focus', 'selectAll', 'delete', 'blur']);
    expect(f.st.value).toBe('');
    expect(f.st.focused).toBe(false);
  });

  it('a aba vai para segundo plano no meio: para antes do próximo grafema, apaga o que digitou e tira o foco', async () => {
    const pace = fakePace();
    let hidden = false;
    const f = fakeSearch({ onInsert: (n) => { if (n === 2) hidden = true; } }, pace);
    f.page.isHidden = () => hidden;
    const r = await typeInSearch(f.page, pace, 'Ana Exemplo', { deadlineAt: 60_000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' }, typed: 2, touched: true, reason: 'hidden', cleanup: { empty: true, via: 'delete' } });
    expect(r.ok ? '' : r.error.message).toContain('segundo plano');
    expect(r.ok ? '' : r.error.message).toContain('ficou vazia');
    expect(f.log.filter((l) => l.startsWith('insert:'))).toEqual(['insert:A', 'insert:n']);
    expect(f.st.value).toBe('');
    expect(f.st.focused).toBe(false);
  });

  it('o texto muda por outra mão no meio: para e não apaga o que não é nosso', async () => {
    const pace = fakePace();
    const f = fakeSearch({ onInsert: (n, st) => { if (n === 2) st.value = 'Outro texto'; } }, pace);
    const r = await typeInSearch(f.page, pace, 'Ana Exemplo', { deadlineAt: 60_000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' }, typed: 2, cleanup: { empty: false, ours: false } });
    expect(f.log.filter((l) => l.startsWith('insert:'))).toHaveLength(2);
    expect(f.log).not.toContain('delete');
    expect(f.log).not.toContain('selectAll');
    expect(f.st.value).toBe('Outro texto');
  });

  it('o navegador recusa a inserção: para (e a caixa continua vazia)', async () => {
    const pace = fakePace();
    const f = fakeSearch({ insertFails: true }, pace);
    expect(await typeInSearch(f.page, pace, 'Ana', { deadlineAt: 60_000 })).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' }, typed: 0 });
    expect(f.log.filter((l) => l.startsWith('insert:'))).toEqual(['insert:A']);
  });

  it('nome longo (40 grafemas) numa página lenta: acelera e cabe no prazo; com folga, mantém o ritmo e as pausas', async () => {
    const run = async (deadlineAt: number, costMs: number, seed: number) => {
      const pace = fakePace(seed);
      const f = fakeSearch({}, pace);
      const insert = f.page.insertText;
      let extra = 0;
      const now = pace.now;
      pace.now = () => now() + extra;
      f.page.insertText = (t) => { extra += costMs; return insert(t); };
      const r = await typeInSearch(f.page, pace, 'Nome Inventado Bem Comprido Para a Busca', { deadlineAt });
      return { r, gaps: f.inserts.slice(1).map((x, i) => x.at - f.inserts[i]!.at - costMs) };
    };
    for (let seed = 1; seed <= 200; seed++) {
      const { r, gaps } = await run(8_000, 90, seed);
      expect(r, 'seed ' + seed).toMatchObject({ ok: true, graphemes: 40 });
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(SEARCH_TYPE_PACE.graphemeMs[0]);
    }
    const slow = await run(60_000, 0, 5);
    expect(Math.max(...slow.gaps)).toBeGreaterThan(SEARCH_TYPE_PACE.hurryMs[1]);
  });

  it('prazo: nenhum grafema começa depois dele; para e limpa', async () => {
    const pace = fakePace();
    const f = fakeSearch({}, pace);
    const r = await typeInSearch(f.page, pace, 'Ana Exemplo da Silva Inventada', { deadlineAt: 800 });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_INTERRUPTED' }, cleanup: { empty: true } });
    expect(r.ok ? '' : r.error.message).toContain('tempo');
    expect(f.inserts.length).toBeGreaterThan(0);
    expect(f.inserts.length).toBeLessThan(30);
    for (const i of f.inserts) expect(i.at).toBeLessThan(800);
    expect(f.st.value).toBe('');
  });
});

describe('clearSearch', () => {
  it('vazia: só tira o foco', async () => {
    const pace = fakePace();
    const f = fakeSearch({}, pace);
    f.st.focused = true;
    expect(await clearSearch(f.page, pace, { ours: 'Ana' })).toEqual({ empty: true, valueLength: 0, ours: true, focused: false });
    expect(f.log).toEqual(['blur']);
  });

  it('com o nosso texto (ou um começo dele): seleciona, apaga, confere vazio e tira o foco', async () => {
    const pace = fakePace();
    const f = fakeSearch({ value: 'Ana Ex' }, pace);
    expect(await clearSearch(f.page, pace, { ours: 'Ana Exemplo' })).toEqual({ empty: true, valueLength: 0, ours: true, focused: false, via: 'delete' });
    expect(f.log).toEqual(['click', 'focus', 'selectAll', 'delete', 'blur']);
  });

  it('texto que não é nosso: não mexe', async () => {
    const pace = fakePace();
    const f = fakeSearch({ value: 'Beatriz' }, pace);
    expect(await clearSearch(f.page, pace, { ours: 'Ana' })).toMatchObject({ empty: false, ours: false, valueLength: 7 });
    expect(f.log).toEqual([]);
  });

  it('o delete não esvaziou: usa o gancho do botão de limpar, se houver; sem ele, diz que não ficou vazia e não tira o foco', async () => {
    const pace = fakePace();
    const withButton = fakeSearch({ value: 'Ana', deleteWorks: false, clearButton: true }, pace);
    expect(await clearSearch(withButton.page, pace, { ours: 'Ana' })).toMatchObject({ empty: true, via: 'button' });
    expect(withButton.log).toContain('clearButton');
    const without = fakeSearch({ value: 'Ana', deleteWorks: false }, pace);
    expect(await clearSearch(without.page, pace, { ours: 'Ana' })).toEqual({ empty: false, valueLength: 3, ours: true, focused: true });
    expect(without.log).not.toContain('blur');
  });
});

describe('waitSearchResults (provisória)', () => {
  it('mudou e parou de mudar: changed', async () => {
    const pace = fakePace();
    const f = fakeSearch({}, pace);
    f.setSig('antes');
    setTimeoutLike(pace, 300, () => f.setSig('resultados'));
    const r = await waitSearchResults(f.page, pace, { before: 'antes', timeoutMs: 3000, stableMs: 500 });
    expect(r).toMatchObject({ reason: 'changed', changed: true });
    expect(r.ms).toBeGreaterThanOrEqual(800);
    expect(r.ms).toBeLessThan(1000);
  });

  it('nada mudou: quiet; mudando sem parar: timeout no prazo', async () => {
    const pace = fakePace();
    const f = fakeSearch({}, pace);
    expect(await waitSearchResults(f.page, pace, { before: 'antes', quietMs: 1500 })).toMatchObject({ reason: 'quiet', changed: false });
    let n = 0;
    const busy: SearchPage = { ...f.page, resultsSignature: () => 'x' + n++ };
    const t0 = pace.now();
    const r = await waitSearchResults(busy, pace, { before: 'antes', timeoutMs: 2000, stableMs: 500 });
    expect(r.reason).toBe('timeout');
    expect(pace.now() - t0).toBeLessThanOrEqual(2000);
  });
});

/** Muda algo quando o relógio do pace passar de `at` (o pace falso só anda nos sleeps). */
function setTimeoutLike(pace: Pace, at: number, fn: () => void): void {
  const sleep = pace.sleep.bind(pace);
  let done = false;
  pace.sleep = async (ms) => {
    await sleep(ms);
    if (!done && pace.now() >= at) {
      done = true;
      fn();
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Página de verdade (jsdom), com um editor falso no lugar do execCommand
// ---------------------------------------------------------------------------------------------

describe('domSearchPage', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('digita no input de verdade, sem nenhum evento de tecla, e a limpeza esvazia e tira o foco', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const keys: string[] = [];
    for (const type of ['keydown', 'keyup', 'keypress']) document.addEventListener(type, (e) => keys.push(type + ':' + (e as KeyboardEvent).key), true);
    const input = document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement;
    const ed = fakeEditor(document);
    const page = domSearchPage(document, ed);
    const pace = fakePace();
    const query = 'Ana ' + THUMB;
    expect(await typeInSearch(page, pace, query, { deadlineAt: 60_000 })).toMatchObject({ ok: true, graphemes: 5 });
    expect(input.value).toBe(query);
    expect(document.activeElement).toBe(input);
    expect(ed.inserted).toEqual(['A', 'n', 'a', ' ', THUMB]);
    expect(await clearSearch(page, pace, { ours: query })).toMatchObject({ empty: true, via: 'delete', focused: false });
    expect(input.value).toBe('');
    expect(document.activeElement).not.toBe(input);
    expect(keys).toEqual([]);
  });

  it('sem execCommand (jsdom), a página de verdade recusa a inserção em vez de digitar de outro jeito', () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const page = domSearchPage(document);
    (document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement).focus();
    expect(page.insertText('A')).toBe(false);
    expect(page.value()).toBe('');
  });
});

describe('código-fonte do search.ts', () => {
  it('nenhum evento de tecla, nenhum Enter nem Escape, nenhuma quebra de linha; o texto só entra por insertText', () => {
    // Só o código (os comentários explicam justamente o que não pode).
    const code = searchSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code.length).toBeGreaterThan(3000);
    for (const bad of ['KeyboardEvent', 'keydown', 'keyup', 'keypress', "'Enter'", 'Escape', 'pressEscape', 'insertParagraph', 'insertLineBreak', 'dispatchEvent']) {
      expect(code, bad).not.toContain(bad);
    }
    // Nunca escreve no value da caixa diretamente.
    expect(code).not.toMatch(/\.value\s*=(?!=)/);
    expect(searchSource).toContain("run('insertText', text)");
    expect(searchSource).toContain("run('delete')");
  });
});
