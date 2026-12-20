// Sonda da pesquisa da lista de conversas (sessão 1.6; método search_probe, só da bridge, não é tool do MCP). Digita um nome na
// pesquisa como uma pessoa (search.ts), espera os resultados, devolve a estrutura do painel lateral com a redação ESTRITA (todo
// elemento conta como zona pessoal: nenhum nome, prévia ou trecho de mensagem sai em claro) e só contagens, e SEMPRE limpa a
// pesquisa no fim, também nos erros. Com menu, passa o ponteiro pela única linha lida com exatamente esse nome, abre o menu dela
// (seta, ou botão direito) e fecha com Escape dentro do menu, como o menu_probe; nunca clica num item nem na linha.
import { ErrorCode, searchProbeParamsSchema } from '@zap/shared';
import type { DomNode, ProtocolError, SearchProbeParams, SearchProbeResult } from '@zap/shared';
import { between, cleanText, isUnread, readChatRow, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { humanHover, humanRightClick, humanUnhover, pressEscape } from './chatmenu';
import { domListPrepPage, prepareChatList } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE, foldName, humanClick, readSearchResults } from './openchat';
import { probeDom } from './probe';
import { maskShape, redactAttributes } from './redact';
import {
  CHAT_LIST_SELECTORS, CHAT_MENU_SELECTORS, KNOWN_UI_LABELS, MENU_ITEM_LABELS, SEARCH_SECTION_LABELS, SEARCH_SELECTORS, listRowIndex,
  queryAllFirst, queryFirst, selectorList,
} from './selectors';
import { SEARCH_WAIT, clearSearch, domSearchPage, searchQuery, sideCounts, splitGraphemes, typeInSearch, waitSearchResults } from './search';
import type { ClearSearchResult, SearchEditor } from './search';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Prazo da sonda inteira (abaixo dos 30 s da bridge). */
export const SEARCH_PROBE_DEADLINE_MS = 22_000;
/** Prazo da digitação, contado do começo (40 grafemas no ritmo mais lento, com pausas longas, cabem). */
export const SEARCH_PROBE_TYPE_BUDGET_MS = 12_000;
/** Abaixo disto de prazo restante, o menu não é aberto. */
export const SEARCH_PROBE_MIN_MENU_MS = 6_000;
/** Esperas do menu (ms), como no mark_unread. */
const MENU_WAIT = { buttonMs: 1_500, openMs: 2_000, closeMs: 2_000, pollMs: 100 } as const;
const MAX_KNOWN_TEXTS = 30;
/** No máximo quantas linhas do grid vão em resultRows. */
export const SEARCH_PROBE_MAX_RESULT_ROWS = 80;
const MAX_SEARCH_BUTTONS = 12;

/** Cadeia de elementos até a raiz do painel, com role e data-testid já redigidos (estrito) e ids só os estruturais. */
function chainOf(el: Element, stopAt: Element | null, max = 8): string[] {
  const out: string[] = [];
  for (let e: Element | null = el; e && out.length < max; e = e.parentElement) {
    const { id, role, attrs } = redactAttributes(e, { strict: true });
    const testid = attrs?.['data-testid'];
    out.push(e.localName + (id && !/^_/.test(id) ? '#' + id : '') + (role ? '[role=' + role + ']' : '') + (testid ? '[data-testid=' + testid + ']' : ''));
    if (e === stopAt) break;
  }
  return out;
}

/** Elementos do painel cujo texto inteiro é um texto fixo de seção (o mais fundo deles). */
function knownTexts(panel: Element): SearchProbeResult['knownTexts'] {
  const lower = new Map([...SEARCH_SECTION_LABELS].map((l) => [l.toLowerCase(), l]));
  const out: SearchProbeResult['knownTexts'] = [];
  for (const el of Array.from(panel.querySelectorAll('*'))) {
    if (out.length >= MAX_KNOWN_TEXTS) break;
    const text = cleanText(el.textContent ?? '').toLowerCase();
    const label = lower.get(text);
    if (label === undefined) continue;
    if (Array.from(el.children).some((c) => cleanText(c.textContent ?? '').toLowerCase() === text)) continue;
    out.push({ label, chain: chainOf(el, panel) });
  }
  return out;
}

/**
 * As linhas do grid durante a busca, por seção, só com marcas (veja resultRows no searchProbeResultSchema), e a seção "Conversas"
 * como o open_chat a lê. Nenhum nome sai daqui: `exact` só diz se o nome lido é o pesquisado.
 */
function resultRows(doc: Document, target: string): Pick<SearchProbeResult, 'resultRows' | 'chatsSection'> {
  const view = readSearchResults(doc);
  const rows = view.rows.slice(0, SEARCH_PROBE_MAX_RESULT_ROWS).map((r) => ({
    section: r.section,
    header: r.header,
    listItem: r.listItem,
    chatlistIndex: listRowIndex(r.el) !== null,
    readable: r.read !== null,
    exact: r.read !== null && r.read.item.name === target,
    unreadCount: r.read?.item.unread ?? null,
    markedUnread: r.read?.item.markedUnread === true,
    selfRow: r.selfRow,
    withMenu: r.withMenu,
  }));
  const items = view.rows.map((r) => r.listItem).filter((n): n is number => n !== null);
  return {
    resultRows: rows,
    chatsSection: {
      chats: view.chats.length, exact: view.chats.filter((c) => c.item.name === target).length, complete: view.complete, proof: view.proof,
      maxListItem: items.length > 0 ? Math.max(...items) : null,
    },
  };
}

/** Rótulo de um botão ou item: em claro só se for exatamente um rótulo fixo conhecido; senão a forma mascarada. */
function safeLabel(el: Element, known: ReadonlySet<string>): string {
  const raw = cleanText(el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '');
  return known.has(raw) ? raw : maskShape(raw);
}

/** Botões da caixa de pesquisa (onde deve estar o de limpar, a aprender para a fase 2). */
function searchButtons(doc: Document): SearchProbeResult['searchButtons'] {
  const box = queryFirst(doc, SEARCH_SELECTORS.container);
  if (!box) return [];
  return Array.from(box.querySelectorAll('button, [role="button"]')).slice(0, MAX_SEARCH_BUTTONS).map((b) => {
    const label = safeLabel(b, KNOWN_UI_LABELS);
    return { chain: chainOf(b, box), ...(label !== '' ? { label } : {}) };
  });
}

type MenuOutcome = NonNullable<SearchProbeResult['menu']>;

/** Espera probe() devolver algo (ou o tempo acabar: null). */
async function waitFor<T>(probe: () => T | null, timeoutMs: number, pace: Pace): Promise<T | null> {
  const t0 = pace.now();
  for (;;) {
    const v = probe();
    if (v !== null) return v;
    if (pace.now() - t0 >= timeoutMs) return null;
    await pace.sleep(MENU_WAIT.pollMs);
  }
}

/**
 * Abre e fecha o menu da linha `rowEl` (lida, com o nome `name`): ponteiro por cima, seta (ou botão direito), lê os itens e fecha com
 * Escape dentro do menu novo, exatamente como o menu_probe. O único clique de botão esquerdo é na seta; nunca num item, nunca na linha.
 */
async function probeRowMenu(doc: Document, rowEl: Element, name: string, pace: Pace): Promise<MenuOutcome | { skipped: string }> {
  const anchor = queryFirst(rowEl, CHAT_LIST_SELECTORS.rowClickTarget);
  if (!anchor) return { skipped: 'no_click_target' };
  humanHover(anchor, pace);
  try {
    await pace.sleep(between(pace, CLICK_PACE.hoverMs));
    const button = await waitFor(() => (rowEl.isConnected ? queryFirst(rowEl, CHAT_MENU_SELECTORS.rowMenuButton) : null), MENU_WAIT.buttonMs, pace);
    // Confere de novo logo antes de abrir: a mesma linha, ainda lida.
    const fresh = rowEl.isConnected ? readChatRow(rowEl) : null;
    if (fresh === null || fresh.item.name !== name) return { skipped: 'row_changed' };
    if (isUnread(fresh.item)) return { skipped: 'unread' };
    const menuSel = selectorList(CHAT_MENU_SELECTORS.menu).join(',');
    const before = new Set(queryAllFirst(doc, CHAT_MENU_SELECTORS.menu));
    const via: MenuOutcome['via'] = button ? 'button' : 'contextmenu';
    if (button) await humanClick(button, pace);
    else await humanRightClick(anchor, pace);
    const opened = await waitFor(() => {
      const fresh = queryAllFirst(doc, CHAT_MENU_SELECTORS.menu).filter((m) => !before.has(m));
      return fresh.length > 0 ? fresh : null;
    }, MENU_WAIT.openMs, pace);
    if (opened === null) return { via, opened: false, items: [], escapeOn: 'none', closed: true };
    const menu = opened[0]!;
    const items = queryAllFirst(menu, CHAT_MENU_SELECTORS.menuItem).map((el) => safeLabel(el, MENU_ITEM_LABELS));
    const tree = probeDom(menu, { maxDepth: 25, maxNodes: 600, collapseRepeats: false, strict: true }).tree as DomNode;
    // Fecha com Escape, só dentro de um [role=menu] que apareceu agora (um Escape fora dele poderia fechar a conversa aberta ou a
    // pesquisa): no item com foco, se ele estiver nesse menu; senão no primeiro item; senão no próprio menu.
    let escapeOn: MenuOutcome['escapeOn'] = 'none';
    for (const m of opened) {
      if (!m.isConnected || !m.matches(menuSel)) continue;
      const active = doc.activeElement;
      const item = queryFirst(m, CHAT_MENU_SELECTORS.menuItem);
      const target = active && m.contains(active) ? active : item ?? m;
      if (m === menu) escapeOn = target === active ? 'active' : target === item ? 'item' : 'menu';
      pressEscape(target);
    }
    const gone = await waitFor(() => (opened.every((m) => !m.isConnected || !m.matches(menuSel)) ? true : null), MENU_WAIT.closeMs, pace);
    return { via, opened: true, items, tree, escapeOn, closed: gone === true };
  } finally {
    if (anchor.isConnected) humanUnhover(anchor, pace);
  }
}

/** A sonda (veja o comentário do arquivo). `editor`: os comandos de edição (padrão: document.execCommand; nos testes, um falso). */
export async function searchProbe(doc: Document, params: SearchProbeParams, pace: Pace, editor?: SearchEditor): Promise<SearchProbeResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + SEARCH_PROBE_DEADLINE_MS;
  const left = (ms: number): number => Math.max(0, Math.min(ms, deadline - pace.now()));
  const page = domSearchPage(doc, editor);
  // Pré-condições: nada é tocado se falharem.
  if (page.isHidden()) {
    return fail(ErrorCode.TAB_HIDDEN, 'A aba do WhatsApp está em segundo plano: a sonda da pesquisa precisa dela visível. Nada foi clicado nem digitado.');
  }
  // Sessão 4.5: um painel aberto por cima da lista é fechado pelo botão de voltar dele e o texto que o usuário deixou na pesquisa é
  // apagado (listprep.ts); se não der, nada é digitado.
  const prep = await prepareChatList(domListPrepPage(doc, editor), pace);
  if ('ok' in prep) return prep;
  const start = page.value();
  if (start === null) return fail(ErrorCode.SEARCH_NOT_FOUND, 'Não achei a caixa de pesquisa da lista de conversas; nada foi digitado.');
  if (start !== '') return fail(ErrorCode.SEARCH_NOT_EMPTY, 'A caixa de pesquisa já tem texto (o usuário pode estar usando): não cliquei nem digitei nada.');
  const panel = queryFirst(doc, SEARCH_SELECTORS.sidePanel);
  if (!panel) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, 'O painel lateral não está na página (o WhatsApp Web terminou de carregar?).');
  const query = searchQuery(params.query);
  if (query === '') return fail(ErrorCode.BAD_REQUEST, 'query sem nada para pesquisar.');
  const target = cleanText(params.query);
  const before = sideCounts(doc, panel);
  const sigBefore = page.resultsSignature();

  let touched = false;
  let cleanup: ClearSearchResult | null = null;
  let outcome: Omit<SearchProbeResult, 'cleared' | 'valueLengthAfter' | 'focusedAfter' | 'after' | 'listRestored'> | Failure;
  let sigDuring = sigBefore;
  /** A falha veio da digitação, que já limpou e já disse na mensagem como a caixa ficou. */
  let fromTyping = false;
  try {
    outcome = await (async () => {
      const typed = await typeInSearch(page, pace, query, { deadlineAt: t0 + SEARCH_PROBE_TYPE_BUDGET_MS });
      touched = typed.ok || typed.touched;
      if (!typed.ok) {
        fromTyping = typed.touched;
        return fail(typed.error.code, typed.error.message);
      }
      const valueMatched = page.isFocused() && page.value() === query;
      const wait = await waitSearchResults(page, pace, { before: sigBefore, timeoutMs: left(SEARCH_WAIT.timeoutMs) });
      sigDuring = page.resultsSignature();
      const during = sideCounts(doc, panel);
      const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row)
        .map((el) => ({ el, read: readChatRow(el) }))
        .filter((r): r is { el: Element; read: NonNullable<typeof r.read> } => r.read !== null);
      const exactRows = rows.filter((r) => r.read.item.name === target);
      const folded = foldName(target);
      const exact = {
        matches: exactRows.length,
        unread: exactRows.filter((r) => isUnread(r.read.item)).length,
        indexes: exactRows.map((r) => r.read.index).filter((i): i is number => i !== null),
        withoutIndex: exactRows.filter((r) => r.read.index === null).length,
        loose: rows.filter((r) => r.read.item.name !== target && foldName(r.read.item.name) === folded).length,
      };
      const probe = probeDom(panel, { maxDepth: params.maxDepth, maxNodes: params.maxNodes, collapseRepeats: false, strict: true, maxBytes: 600_000 });
      const base = {
        typed: typed.graphemes, queryGraphemes: splitGraphemes(query).length, valueMatched, wait, before, during, exact,
        ...resultRows(doc, target),
        knownTexts: knownTexts(panel), searchButtons: searchButtons(doc), tree: probe.tree, treeStats: probe.stats,
      };
      if (!params.menu) return base;
      let menuSkipped: string | null = null;
      if (exactRows.length === 0) menuSkipped = 'no_exact_match';
      else if (exactRows.length > 1) menuSkipped = 'several_exact_matches';
      else if (isUnread(exactRows[0]!.read.item)) menuSkipped = 'unread';
      else if (deadline - pace.now() < SEARCH_PROBE_MIN_MENU_MS) menuSkipped = 'time';
      if (menuSkipped !== null) return { ...base, menuSkipped };
      const menu = await probeRowMenu(doc, exactRows[0]!.el, target, pace);
      return 'skipped' in menu ? { ...base, menuSkipped: menu.skipped } : { ...base, menu };
    })();
  } catch {
    // Exceção no meio: pode ter digitado; a limpeza abaixo só apaga o nosso texto (ou um começo dele).
    touched = true;
    outcome = fail(ErrorCode.INTERNAL, 'Falha inesperada na sonda da pesquisa.');
  } finally {
    if (touched) {
      try {
        cleanup = await clearSearch(page, pace, { ours: query });
      } catch {
        cleanup = null;
      }
    }
  }

  if ('ok' in outcome) {
    if (!touched || fromTyping) return outcome;
    const note = cleanup?.empty ? ' A pesquisa foi limpa.'
      : cleanup && !cleanup.ours ? ' O texto da pesquisa não é nosso: não mexi nele.'
        : ' ATENÇÃO: não consegui limpar a pesquisa (' + (cleanup?.valueLength ?? '?') + ' caracteres ficaram).';
    return fail(outcome.error.code, outcome.error.message + note);
  }
  // A lista volta depois de a pesquisa esvaziar: espera ela mudar de novo (ou o tempo curto acabar) antes de contar.
  await waitSearchResults(page, pace, { before: sigDuring, timeoutMs: left(2_000) });
  const after = sideCounts(doc, panel);
  return {
    ...outcome,
    after,
    listRestored: page.resultsSignature() === sigBefore,
    cleared: cleanup?.empty ?? false,
    valueLengthAfter: cleanup ? Math.max(0, cleanup.valueLength) : (page.value() ?? '').length,
    focusedAfter: page.isFocused(),
  };
}

/** Resposta do content script ao search_probe (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerSearchProbe(doc: Document, rawParams: unknown, pace: Pace = realPace, editor?: SearchEditor): Promise<SearchProbeResult | Failure> {
  const parsed = searchProbeParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para search_probe (query com 1–200 caracteres, sem controle; menu, maxDepth e maxNodes opcionais).');
  }
  return exclusive(() => searchProbe(doc, parsed.data, pace, editor));
}
