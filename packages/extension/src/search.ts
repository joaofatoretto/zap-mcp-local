// Caixa de pesquisa da lista de conversas (sessão 1.6), usada como uma pessoa: clica na caixa, digita o nome em ritmo humano,
// grafema por grafema, e no fim apaga o que digitou. Usada pela sonda (search_probe) e, na fase 2, pelo open_chat, mark_unread e
// mark_read (findChatRow, em openchat.ts). Regras: nunca dispara evento de tecla (nada de Enter, que na pesquisa abre o primeiro
// resultado, nem de Escape); o texto entra só por document.execCommand('insertText') e sai por execCommand('delete') (os dois
// injetados pela página; o jsdom não tem execCommand) ou, se o delete não esvaziar a caixa, por um clique de pessoa no botão de
// limpar da pesquisa; antes de cada grafema, confere que a aba continua visível, que o foco é a caixa e que ela tem exatamente o
// que digitamos.
import { ErrorCode } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import { between, cleanText, readChatRow } from './chatlist';
import type { Pace } from './chatlist';
import { humanClick } from './pointer';
import { CHAT_LIST_SELECTORS, SEARCH_CLEAR_SELECTORS, SEARCH_PROBE_CANDIDATES, SEARCH_SELECTORS, queryAllFirst, queryFirst } from './selectors';

/** No máximo quantos grafemas vão para a pesquisa (ela casa trechos do nome; o filtro do nome exato é feito nos resultados). */
export const SEARCH_QUERY_MAX_GRAPHEMES = 40;

/** Ritmo da digitação na pesquisa (ms). */
export const SEARCH_TYPE_PACE = {
  /** Depois de pôr o foco na caixa, antes do primeiro grafema. */
  beforeTypeMs: [150, 400],
  /** Entre um grafema e o próximo. */
  graphemeMs: [60, 170],
  /** De vez em quando (esta chance), uma pausa mais longa, como quem confere o que digitou. */
  longPauseChance: 0.08,
  longPauseMs: [300, 700],
  /**
   * Com menos que isto (ms) de prazo por grafema que falta, digita sem pausa longa e no lado rápido do ritmo (hurryMs). Visto ao vivo em
   * 2026-12-23: com 40 grafemas, as pausas e o tempo da própria página às vezes estouravam os 8 s com o nome quase inteiro digitado.
   */
  hurryBelowMs: 230,
  hurryMs: [60, 90],
} as const;

/** Espera provisória dos resultados (até a sonda mostrar o que muda na tela). */
export const SEARCH_WAIT = {
  timeoutMs: 3_000,
  /** Depois da última mudança, quanto tempo sem mudar para dar os resultados como prontos. */
  stableMs: 500,
  /** Sem mudança nenhuma desde o começo, quanto esperar antes de desistir de ver mudança. */
  quietMs: 1_500,
  pollMs: 100,
} as const;

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Separa em grafemas (o que a pessoa vê como um caractere: emoji com modificadores e letra com acento não se dividem). */
export function splitGraphemes(s: string): string[] {
  const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(seg.segment(s), (x) => x.segment);
}

/**
 * O texto que vai para a pesquisa: cleanText(name) (sem caracteres invisíveis de formato, espaços juntos), sem caracteres de
 * controle, cortado em SEARCH_QUERY_MAX_GRAPHEMES grafemas e sem espaço no fim. '' se não sobrar nada.
 */
export function searchQuery(name: string): string {
  const clean = cleanText(name).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '');
  return splitGraphemes(clean).slice(0, SEARCH_QUERY_MAX_GRAPHEMES).join('').trimEnd();
}

/** O que a pesquisa precisa da página. Fácil de imitar nos testes; a implementação de verdade é domSearchPage. */
export interface SearchPage {
  isHidden(): boolean;
  /** Texto da caixa de pesquisa, ou null se ela não está na página. */
  value(): string | null;
  /** O foco (document.activeElement) é exatamente a caixa de pesquisa. */
  isFocused(): boolean;
  /** Clique de pessoa na caixa (humanClick). false se ela não está na página. */
  click(pace: Pace): Promise<boolean>;
  /** Põe o foco na caixa (o clique sintético não põe). */
  focus(): void;
  /** Seleciona todo o texto da caixa. */
  selectAll(): void;
  /** document.execCommand('insertText', false, text) no foco atual. false se o navegador recusou. */
  insertText(text: string): boolean;
  /** document.execCommand('delete') na seleção. false se o navegador recusou. */
  deleteSelection(): boolean;
  /** Tira o foco da caixa, só se ele estiver nela. */
  blur(): void;
  /** Uma assinatura do que o painel lateral mostra (só em memória, nunca devolvida): muda quando os resultados mudam. */
  resultsSignature(): string;
  /**
   * O botão de limpar a pesquisa (SEARCH_CLEAR_SELECTORS, a conferir ao vivo): clique de pessoa nele, se achar, e devolve se clicou.
   * Só usado quando o delete não esvaziou a caixa e ela ainda tem só o nosso texto.
   */
  clickClearButton?(pace: Pace): Promise<boolean>;
}

export interface TypeInSearchOptions {
  /** Instante (no relógio do pace) em que a digitação tem que ter acabado: nenhum grafema começa depois dele. */
  deadlineAt: number;
}

export interface ClearSearchResult {
  /** A caixa terminou vazia. */
  empty: boolean;
  /** Quantos caracteres ficaram nela (0 se vazia; -1 se ela sumiu da página). */
  valueLength: number;
  /** O texto que estava lá era nosso (ou um começo do nosso). false: não foi tocado. */
  ours: boolean;
  /** O foco ficou na caixa no fim. */
  focused: boolean;
  /** Como esvaziou, quando precisou: pelo delete da seleção ou pelo botão de limpar (gancho). */
  via?: 'delete' | 'button';
}

export type TypeInSearchResult =
  | { ok: true; graphemes: number; durationMs: number }
  | (Failure & {
      /** Grafemas que chegamos a inserir. */
      typed: number;
      /** Clicamos ou focamos a caixa (false: recusado antes de tocar em qualquer coisa). */
      touched: boolean;
      /** A limpeza feita na hora da parada (se chegamos a tocar na caixa). */
      cleanup?: ClearSearchResult;
      /** Por que a digitação parou (só quando chegamos a tocar na caixa): o foco saiu é o caso que dá para tentar de novo. */
      reason?: 'focus' | 'changed' | 'deadline' | 'refused' | 'hidden';
    });

/** Pôr o foco na caixa como uma pessoa: clique e, se o clique sintético não focou, focus(). Devolve se o foco ficou nela. */
async function focusSearch(page: SearchPage, pace: Pace): Promise<boolean> {
  if (page.isFocused()) return true;
  if (!(await page.click(pace))) return false;
  if (!page.isFocused()) page.focus();
  return page.isFocused();
}

/**
 * Digita `query` (já preparado por searchQuery) na caixa de pesquisa. Pré-condições, sem tocar em nada se falharem: aba visível
 * (TAB_HIDDEN), caixa na página (SEARCH_NOT_FOUND) e vazia (SEARCH_NOT_EMPTY: o usuário pode estar usando). Depois: clique de pessoa,
 * foco exatamente na caixa, pausa, e um grafema de cada vez, em ritmo humano, sempre dentro do prazo. Antes de cada grafema, a aba
 * tem que estar visível, o foco tem que ser a caixa e o texto dela exatamente o que digitamos até ali; senão (ou no fim do prazo)
 * para, apaga o que digitamos se a caixa ainda tem só o nosso texto, e falha com SEARCH_INTERRUPTED sem digitar em nenhum outro
 * lugar.
 */
export async function typeInSearch(page: SearchPage, pace: Pace, query: string, opts: TypeInSearchOptions): Promise<TypeInSearchResult> {
  const t0 = pace.now();
  const graphemes = splitGraphemes(query);
  if (graphemes.length === 0) return { ...fail(ErrorCode.BAD_REQUEST, 'Nada para pesquisar.'), typed: 0, touched: false };
  if (page.isHidden()) {
    return { ...fail(ErrorCode.TAB_HIDDEN, 'A aba do WhatsApp está em segundo plano: a pesquisa não foi usada (nada foi clicado nem digitado).'), typed: 0, touched: false };
  }
  const start = page.value();
  if (start === null) {
    return { ...fail(ErrorCode.SEARCH_NOT_FOUND, 'Não achei a caixa de pesquisa da lista de conversas; nada foi digitado.'), typed: 0, touched: false };
  }
  if (start !== '') {
    return {
      ...fail(ErrorCode.SEARCH_NOT_EMPTY, 'A caixa de pesquisa já tem texto (o usuário pode estar usando): não cliquei nem digitei nada.'),
      typed: 0, touched: false,
    };
  }
  let typed = '';
  let count = 0;
  /** Para: limpa o nosso texto (se a caixa ainda tem só ele) e falha. */
  const stop = async (why: string, reason: 'focus' | 'changed' | 'deadline' | 'refused' | 'hidden'): Promise<TypeInSearchResult> => {
    const cleanup = await clearSearch(page, pace, { ours: query });
    const tail = cleanup.empty ? ' A caixa de pesquisa ficou vazia.'
      : cleanup.ours ? ' Não consegui esvaziar a caixa de pesquisa (' + cleanup.valueLength + ' caracteres ficaram).'
        : ' O texto da caixa não é nosso: não mexi nele.';
    return { ...fail(ErrorCode.SEARCH_INTERRUPTED, why + tail), typed: count, touched: true, cleanup, reason };
  };

  if (!(await focusSearch(page, pace))) {
    return stop('Não consegui pôr o foco na caixa de pesquisa; nada foi digitado.', 'focus');
  }
  await pace.sleep(Math.max(0, Math.min(between(pace, SEARCH_TYPE_PACE.beforeTypeMs), opts.deadlineAt - pace.now())));
  for (const g of graphemes) {
    if (pace.now() >= opts.deadlineAt) return stop('O tempo para digitar na pesquisa acabou (' + count + ' de ' + graphemes.length + ' caracteres).', 'deadline');
    if (page.isHidden()) return stop('A aba do WhatsApp foi para segundo plano enquanto eu digitava na pesquisa; parei.', 'hidden');
    if (!page.isFocused()) return stop('O foco saiu da caixa de pesquisa enquanto eu digitava; parei.', 'focus');
    if (page.value() !== typed) return stop('O texto da caixa de pesquisa mudou enquanto eu digitava; parei.', 'changed');
    if (!page.insertText(g)) return stop('O navegador recusou a digitação na caixa de pesquisa; parei.', 'refused');
    typed += g;
    count++;
    if (count < graphemes.length) {
      const left = graphemes.length - count;
      const roomAfter = (ms: number): boolean => (opts.deadlineAt - pace.now() - ms) / left >= SEARCH_TYPE_PACE.hurryBelowMs;
      let wait = between(pace, roomAfter(0) ? SEARCH_TYPE_PACE.graphemeMs : SEARCH_TYPE_PACE.hurryMs);
      if (pace.random() < SEARCH_TYPE_PACE.longPauseChance) {
        const long = between(pace, SEARCH_TYPE_PACE.longPauseMs);
        if (roomAfter(wait + long)) wait += long;
      }
      await pace.sleep(Math.max(0, Math.min(wait, opts.deadlineAt - pace.now())));
    }
  }
  if (!page.isFocused()) return stop('O foco saiu da caixa de pesquisa logo depois da digitação; parei.', 'focus');
  if (page.value() !== typed) return stop('A caixa de pesquisa não ficou com o texto digitado; parei.', 'changed');
  return { ok: true, graphemes: count, durationMs: pace.now() - t0 };
}

/** Quantas vezes (a cada SEARCH_WAIT.pollMs) conferir a caixa depois do clique no botão de limpar. */
const CLEAR_BUTTON_POLLS = 5;

export interface ClearSearchOptions {
  /** O texto que nós digitamos (ou íamos digitar). Só apagamos se a caixa tiver ele inteiro ou um começo dele. */
  ours: string;
  /**
   * Sessão 4.5 (a preparação da lista): se a caixa não esvaziar, tira o foco dela mesmo assim (se estiver nela), para o que o usuário
   * digitar depois não cair na pesquisa. Sem isto, numa falha o foco fica como está.
   */
  blurOnFailure?: boolean;
}

/**
 * Esvazia a caixa de pesquisa depois de nós (use num finally de todo fluxo que digitou nela). Caixa vazia: só tira o foco. Com texto:
 * só mexe se ele for o nosso ou um começo do nosso; aí põe o foco na caixa (se saiu), seleciona tudo, execCommand('delete') e
 * confere que ficou ''. Se não ficou e a página souber o botão de limpar (gancho da fase 2), clica nele e confere de novo. Por fim
 * tira o foco da caixa. Nunca manda tecla nenhuma.
 */
export async function clearSearch(page: SearchPage, pace: Pace, opts: ClearSearchOptions): Promise<ClearSearchResult> {
  const v = page.value();
  if (v === null) return { empty: false, valueLength: -1, ours: false, focused: false };
  if (v === '') {
    page.blur();
    return { empty: true, valueLength: 0, ours: true, focused: page.isFocused() };
  }
  if (!opts.ours.startsWith(v)) return { empty: false, valueLength: v.length, ours: false, focused: page.isFocused() };
  let via: ClearSearchResult['via'];
  if (await focusSearch(page, pace)) {
    page.selectAll();
    if (page.value() === v && page.deleteSelection() && page.value() === '') via = 'delete';
  }
  if (via === undefined && page.value() !== '' && page.clickClearButton) {
    const after = page.value();
    if (after !== null && opts.ours.startsWith(after) && (await page.clickClearButton(pace))) {
      // A caixa pode esvaziar um instante depois do clique.
      for (let i = 0; i < CLEAR_BUTTON_POLLS && page.value() !== ''; i++) await pace.sleep(SEARCH_WAIT.pollMs);
      if (page.value() === '') via = 'button';
    }
  }
  const left = page.value();
  if (left === '' || opts.blurOnFailure) page.blur();
  return {
    empty: left === '', valueLength: left === null ? -1 : left.length, ours: true, focused: page.isFocused(), ...(via ? { via } : {}),
  };
}

export interface WaitSearchResultsOptions {
  /** A assinatura de antes de digitar (resultsSignature). */
  before: string;
  timeoutMs?: number;
  stableMs?: number;
  quietMs?: number;
}

export interface WaitSearchResultsOutcome {
  /** changed: mudou e parou de mudar; quiet: nada mudou no tempo de quietMs; timeout: continuava mudando no fim do prazo. */
  reason: 'changed' | 'quiet' | 'timeout';
  changed: boolean;
  ms: number;
}

/**
 * PROVISÓRIO até a sonda mostrar o que muda na tela: espera o painel lateral mudar em relação a `before` e ficar parado por stableMs;
 * sem mudança nenhuma, desiste em quietMs; no máximo timeoutMs. Genérico: compara só a assinatura da página.
 */
export async function waitSearchResults(page: SearchPage, pace: Pace, opts: WaitSearchResultsOptions): Promise<WaitSearchResultsOutcome> {
  const t0 = pace.now();
  const timeoutMs = opts.timeoutMs ?? SEARCH_WAIT.timeoutMs;
  const stableMs = opts.stableMs ?? SEARCH_WAIT.stableMs;
  const quietMs = Math.min(opts.quietMs ?? SEARCH_WAIT.quietMs, timeoutMs);
  let last = page.resultsSignature();
  let changed = last !== opts.before;
  let lastChange = t0;
  for (;;) {
    const elapsed = pace.now() - t0;
    if (changed && pace.now() - lastChange >= stableMs) return { reason: 'changed', changed, ms: elapsed };
    if (!changed && elapsed >= quietMs) return { reason: 'quiet', changed, ms: elapsed };
    if (elapsed >= timeoutMs) return { reason: 'timeout', changed, ms: elapsed };
    await pace.sleep(Math.max(1, Math.min(SEARCH_WAIT.pollMs, timeoutMs - elapsed)));
    const sig = page.resultsSignature();
    if (sig !== last) {
      last = sig;
      lastChange = pace.now();
      if (sig !== opts.before) changed = true;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/** Os dois comandos de edição que a pesquisa usa. Na página de verdade, document.execCommand; nos testes, um falso. */
export interface SearchEditor {
  insertText(text: string): boolean;
  delete(): boolean;
}

/** document.execCommand, se o documento tiver (o Chrome tem; o jsdom não). */
export function execCommandEditor(doc: Document): SearchEditor {
  const run = (cmd: string, value?: string): boolean => {
    const exec = (doc as { execCommand?: (c: string, ui?: boolean, v?: string) => boolean }).execCommand;
    if (typeof exec !== 'function') return false;
    return value === undefined ? exec.call(doc, cmd, false) : exec.call(doc, cmd, false, value);
  };
  return { insertText: (text) => run('insertText', text), delete: () => run('delete') };
}

/** Contagens do painel lateral (só números) e a assinatura dele (só em memória). */
export function sideCounts(doc: Document, panel: Element | null): { rows: number; readable: number; gridRowCount: number | null; candidates: Record<string, number> } {
  const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row);
  const readable = rows.filter((r) => readChatRow(r) !== null).length;
  const raw = queryFirst(doc, CHAT_LIST_SELECTORS.grid)?.getAttribute('aria-rowcount');
  const candidates: Record<string, number> = {};
  for (const [key, sel] of Object.entries(SEARCH_PROBE_CANDIDATES)) candidates[key] = panel ? panel.querySelectorAll(sel).length : 0;
  return { rows: rows.length, readable, gridRowCount: raw && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null, candidates };
}

function searchInput(doc: Document): HTMLInputElement | null {
  const el = queryFirst(doc, SEARCH_SELECTORS.input);
  return el && typeof (el as HTMLInputElement).value === 'string' ? (el as HTMLInputElement) : null;
}

/** O texto da caixa de pesquisa da lista, ou null se ela não está na página (só em memória; nunca vai para mensagens nem logs). */
export function readSearchText(doc: Document): string | null {
  return searchInput(doc)?.value ?? null;
}

/** A página de verdade. `editor`: os comandos de edição (padrão: document.execCommand). */
export function domSearchPage(doc: Document, editor: SearchEditor = execCommandEditor(doc)): SearchPage {
  const input = (): HTMLInputElement | null => searchInput(doc);
  return {
    isHidden: () => doc.visibilityState === 'hidden',
    value: () => input()?.value ?? null,
    isFocused() {
      const el = input();
      return el !== null && doc.activeElement === el;
    },
    async click(pace) {
      const el = input();
      if (!el) return false;
      await humanClick(el, pace);
      return true;
    },
    focus: () => input()?.focus(),
    selectAll() {
      const el = input();
      if (!el) return;
      el.select();
      el.setSelectionRange(0, el.value.length);
    },
    insertText: (text) => editor.insertText(text),
    deleteSelection: () => editor.delete(),
    blur() {
      const el = input();
      if (el && doc.activeElement === el) el.blur();
    },
    async clickClearButton(pace) {
      const btn = queryFirst(doc, SEARCH_CLEAR_SELECTORS.button);
      if (!btn) return false;
      await humanClick(btn, pace);
      return true;
    },
    resultsSignature() {
      const panel = queryFirst(doc, SEARCH_SELECTORS.sidePanel);
      const names = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((r) => readChatRow(r)?.item.name ?? '');
      return JSON.stringify([sideCounts(doc, panel), names]);
    },
  };
}
