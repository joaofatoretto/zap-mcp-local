// Antes de ler ou mexer na lista de conversas (sessão 4.5, decisão do usuário): a lista tem que estar à vista e ser a lista de
// verdade. (1) Um painel aberto na coluna da esquerda por cima dela (o "Nova conversa" e os outros do drawer-left) é fechado como
// uma pessoa, pelo botão de voltar DELE (nunca Escape, nunca clique fora), e o Zap confere que ele sumiu. (2) Texto na pesquisa da
// lista (que o usuário deixou lá) é apagado como o nosso: clique na caixa, foco conferido, selecionar tudo + execCommand('delete') e,
// se preciso, o botão de limpar; o Zap confere que a caixa ficou vazia e que as linhas da lista (com data-chatlist-index) voltaram.
// Só então o método lê alguma linha. Se não der (sem botão de voltar, painel que não fecha, texto que não sai, lista que não volta,
// aba em segundo plano), falha fechado SEM ler nem clicar em linha nenhuma. Nunca toca a caixa de texto da conversa. As mensagens
// trazem só contagens, nunca o texto da pesquisa nem nomes lidos da tela.
import { ErrorCode } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import { between, readChatTotal } from './chatlist';
import type { Pace } from './chatlist';
import { CLICK_PACE, humanClick } from './pointer';
import { SEARCH_WAIT, clearSearch, domSearchPage, execCommandEditor, readSearchText, waitSearchResults } from './search';
import type { SearchEditor, SearchPage } from './search';
import { CHAT_LIST_SELECTORS, LEFT_PANEL_SELECTORS, listRowIndex, queryAllFirst, queryFirst } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Prazos da preparação da lista (ms). Pior caso ~8,1 s (dois painéis lentos, o apagar, a lista que não volta e a espera do foco), sempre dentro do prazo do método que chama (veja prepareChatList). */
export const LIST_PREP = {
  /** Depois do clique no botão de voltar, quanto esperar o painel sumir (ou dar lugar ao nível de cima). */
  panelCloseWaitMs: 1_500,
  /** No máximo quantos cliques em botões de voltar (um painel dentro de outro, como uma página das Configurações). */
  maxBackClicks: 2,
  /** Depois de esvaziar a pesquisa, quanto esperar a lista de verdade voltar. */
  listWaitMs: 2_000,
  /** Depois de fechar um painel ou apagar a pesquisa: o foco tem que ficar parado este tempo... */
  focusStableMs: 300,
  /** ...esperando no máximo isto. */
  focusSettleMaxMs: 1_000,
  pollMs: 100,
} as const;

/** O que a preparação precisa da página. Fácil de imitar nos testes; a de verdade é domListPrepPage. */
export interface ListPrepPage<B = unknown> {
  isHidden(): boolean;
  /** O painel aberto por cima da lista, ou null. back: o botão de voltar dele (null: sem botão). */
  panel(): { back: B | null } | null;
  /** Clique de pessoa (humanClick). */
  click(el: B, pace: Pace): Promise<void>;
  /** O texto da pesquisa da lista, ou null se ela não está na página (vale também sem como apagar). */
  searchText(): string | null;
  /** A pesquisa da lista para apagar (clearSearch); null sem os comandos de edição (sem como apagar). */
  box: SearchPage | null;
  /**
   * O que o grid mostra: 'list' (linhas montadas, todas da lista de verdade, com data-chatlist-index), 'empty' (nenhuma linha e o
   * aria-rowcount 0) ou 'results' (o resto: resultados da pesquisa, ou nada montado ainda).
   */
  gridState(): 'list' | 'empty' | 'results';
  /** O elemento com o foco agora (document.activeElement), só para comparar. Sem isto (páginas de teste), não espera o foco. */
  activeElement?(): unknown;
  /** Tira o foco da pesquisa da lista, só se ele estiver nela. */
  blurSearch?(): void;
}

/** A lista está pronta para ler. panelsClosed: quantos cliques em botões de voltar; searchCleared: o texto da pesquisa foi apagado. */
export interface ListPrepared {
  panelsClosed: number;
  searchCleared: boolean;
}

/** Fim comum das falhas: nada lido, nada clicado. */
const NOTHING_TOUCHED = ' Não li nem cliquei em nenhuma linha da lista.';

export const LIST_PREP_MSG = {
  panelHidden:
    'Há um painel aberto por cima da lista de conversas (como o "Nova conversa") e a aba do WhatsApp está em segundo plano: não fechei o ' +
    'painel.' + NOTHING_TOUCHED + ' Deixe a janela do WhatsApp visível e tente de novo.',
  panelNoBack:
    'Há um painel aberto por cima da lista de conversas sem o botão de voltar: não consegui fechá-lo.' + NOTHING_TOUCHED +
    ' Feche o painel no WhatsApp e tente de novo.',
  panelStuck: (s: number): string =>
    'Cliquei no botão de voltar do painel aberto por cima da lista de conversas, mas ele não fechou em ' + s.toFixed(1) + ' s.' + NOTHING_TOUCHED +
    ' Tente de novo.',
  panelTooDeep: (n: number): string =>
    'Cliquei ' + n + ' vezes no botão de voltar dos painéis abertos por cima da lista de conversas e ainda há um aberto.' + NOTHING_TOUCHED +
    ' Feche os painéis no WhatsApp e tente de novo.',
  searchHidden:
    'A caixa de pesquisa da lista de conversas tem texto e a aba do WhatsApp está em segundo plano: não apaguei o texto (a pesquisa precisa ' +
    'da aba visível).' + NOTHING_TOUCHED + ' Deixe a janela do WhatsApp visível e tente de novo.',
  searchNoEditor: (n: number): string =>
    'A caixa de pesquisa da lista de conversas tem texto (' + n + ' caracteres) e não tenho como apagá-lo nesta página: com ele, a lista ' +
    'mostra os resultados da pesquisa e não as conversas.' + NOTHING_TOUCHED,
  searchNotCleared: (n: number, changed: boolean): string =>
    'A caixa de pesquisa da lista de conversas tinha texto: tentei apagá-lo e não consegui (' +
    (n < 0 ? 'a caixa sumiu da página' : n + ' caracteres ficaram' + (changed ? '; o texto mudou enquanto eu apagava' : '')) +
    '). Com texto, a lista mostra os resultados da pesquisa e não as conversas.' + NOTHING_TOUCHED,
  notList:
    'A lista de conversas não está à vista: o grid mostra outra coisa que não as linhas da lista (resultados de uma pesquisa, ou nada ' +
    'montado ainda).' + NOTHING_TOUCHED + ' Confira a tela do WhatsApp e tente de novo.',
  listNotBack: (s: number): string =>
    'Apaguei o texto da caixa de pesquisa da lista de conversas, mas a lista não voltou em ' + s.toFixed(1) + ' s.' + NOTHING_TOUCHED +
    ' Tente de novo.',
} as const;

/**
 * Deixa a lista de conversas pronta para ler, como uma pessoa faria antes de usá-la:
 * 1. painel aberto por cima da lista: aba em segundo plano, TAB_HIDDEN (nada tocado); sem botão de voltar, CHAT_LIST_NOT_FOUND;
 *    senão olha (0,18–0,52 s), clica no botão de voltar dele e espera (até LIST_PREP.panelCloseWaitMs) o painel sumir ou dar lugar ao
 *    nível de cima (outro botão de voltar), no máximo LIST_PREP.maxBackClicks vezes; o mesmo painel ainda aberto, ou painéis demais:
 *    CHAT_LIST_NOT_FOUND. Nunca clica duas vezes no mesmo botão;
 * 2. pesquisa da lista com texto: aba em segundo plano, TAB_HIDDEN (nada tocado); sem os comandos de edição, SEARCH_NOT_EMPTY; senão
 *    apaga o texto como o nosso (clearSearch: clique, foco, selecionar tudo + delete, o botão de limpar se preciso; só enquanto a
 *    caixa tiver o texto que estava lá, ou um começo dele) e espera o grid mudar e parar (até LIST_PREP.listWaitMs) e a lista de
 *    verdade voltar (linhas com data-chatlist-index; ou o grid vazio com aria-rowcount 0, depois de mudar). A caixa que não ficou
 *    vazia (o foco sai dela também nesse caso), ou a lista que não voltou: SEARCH_NOT_EMPTY. Pesquisa vazia, ou a caixa não achada,
 *    com o grid mostrando outra coisa que não a lista (gridState 'results'): CHAT_LIST_NOT_FOUND.
 * 3. depois de fechar um painel ou apagar a pesquisa, espera o foco assentar (settleFocus: até 1 s) e tira o foco da pesquisa da
 *    lista se ele ficou nela.
 * Em toda falha, nenhuma linha foi lida nem clicada. Pior caso: 2 × (0,52 + 0,14 + 1,5 s) + o apagar (~0,8 s) + 2 s + 1 s ≈ 8,1 s; o
 * comum (um painel e a pesquisa) ~2–3 s. Esse tempo sai do prazo do método que chama (nunca passa dele).
 */
export async function prepareChatList<B>(page: ListPrepPage<B>, pace: Pace): Promise<ListPrepared | Failure> {
  let panelsClosed = 0;
  for (;;) {
    const p = page.panel();
    if (p === null) break;
    if (page.isHidden()) return fail(ErrorCode.TAB_HIDDEN, LIST_PREP_MSG.panelHidden);
    if (p.back === null) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, LIST_PREP_MSG.panelNoBack);
    if (panelsClosed >= LIST_PREP.maxBackClicks) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, LIST_PREP_MSG.panelTooDeep(panelsClosed));
    const back = p.back;
    await pace.sleep(between(pace, CLICK_PACE.hoverMs));
    await page.click(back, pace);
    panelsClosed++;
    const t0 = pace.now();
    const moved = (): boolean => {
      const q = page.panel();
      return q === null || q.back !== back;
    };
    while (!moved() && pace.now() - t0 < LIST_PREP.panelCloseWaitMs) await pace.sleep(LIST_PREP.pollMs);
    if (!moved()) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, LIST_PREP_MSG.panelStuck(LIST_PREP.panelCloseWaitMs / 1000));
  }

  const text = page.searchText();
  if (text === null || text === '') {
    // Sem texto (ou sem a caixa achada), o grid ainda tem que ser a lista: resultados (linhas sem data-chatlist-index) ou nada montado
    // com um total diferente de 0 não são a lista de conversas.
    if (page.gridState() === 'results') return fail(ErrorCode.CHAT_LIST_NOT_FOUND, LIST_PREP_MSG.notList);
    if (panelsClosed > 0) await settleFocus(page, pace);
    return { panelsClosed, searchCleared: false };
  }
  if (page.isHidden()) return fail(ErrorCode.TAB_HIDDEN, LIST_PREP_MSG.searchHidden);
  const box = page.box;
  if (box === null) return fail(ErrorCode.SEARCH_NOT_EMPTY, LIST_PREP_MSG.searchNoEditor(text.length));
  const sigBefore = box.resultsSignature();
  // O texto que estava lá conta como "nosso" para o clearSearch: ele só apaga enquanto a caixa tiver esse texto, ou um começo dele.
  const c = await clearSearch(box, pace, { ours: text, blurOnFailure: true });
  if (!c.empty) return fail(ErrorCode.SEARCH_NOT_EMPTY, LIST_PREP_MSG.searchNotCleared(c.valueLength, !c.ours));
  const t0 = pace.now();
  const waited = await waitSearchResults(box, pace, { before: sigBefore, timeoutMs: LIST_PREP.listWaitMs, stableMs: 300 });
  const back = (): boolean => {
    if (page.searchText() !== '') return false;
    const state = page.gridState();
    return state === 'list' || (state === 'empty' && waited.changed);
  };
  while (!back() && pace.now() - t0 < LIST_PREP.listWaitMs) await pace.sleep(Math.min(LIST_PREP.pollMs, SEARCH_WAIT.pollMs));
  if (!back()) {
    if (page.searchText() !== '') return fail(ErrorCode.SEARCH_NOT_EMPTY, LIST_PREP_MSG.searchNotCleared(page.searchText()?.length ?? -1, true));
    return fail(ErrorCode.SEARCH_NOT_EMPTY, LIST_PREP_MSG.listNotBack(LIST_PREP.listWaitMs / 1000));
  }
  await settleFocus(page, pace);
  return { panelsClosed, searchCleared: true };
}

/**
 * Depois de fechar um painel ou apagar a pesquisa (sessão 4.5): o WhatsApp pode mover o foco sozinho um instante depois (devolver o
 * foco a quem abriu o painel, à pesquisa...). Espera o foco (activeElement) ficar parado por LIST_PREP.focusStableMs, no máximo
 * LIST_PREP.focusSettleMaxMs, e tira o foco da pesquisa da lista se ele ficou nela. Só olha e tira o foco: nunca clica.
 */
async function settleFocus<B>(page: ListPrepPage<B>, pace: Pace): Promise<void> {
  if (page.activeElement) {
    const t0 = pace.now();
    let last = page.activeElement();
    let since = t0;
    while (pace.now() - since < LIST_PREP.focusStableMs && pace.now() - t0 < LIST_PREP.focusSettleMaxMs) {
      await pace.sleep(LIST_PREP.pollMs);
      const now = page.activeElement();
      if (now !== last) {
        last = now;
        since = pace.now();
      }
    }
  }
  page.blurSearch?.();
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/**
 * Prepara a lista (prepareChatList) e SÓ DEPOIS monta a página do método (build: a lista, o scroller, as linhas), para não guardar um
 * nó que o WhatsApp troca ao fechar o painel ou apagar a pesquisa. Sem a lista depois da preparação: CHAT_LIST_NOT_FOUND com
 * `missing`. spentMs: o tempo da preparação, que quem chama desconta do prazo do método. Chame dentro da trava da aba (exclusive).
 */
export async function preparedPage<P>(
  doc: Document, pace: Pace, editor: SearchEditor | undefined, build: () => P | null, missing: string,
): Promise<{ page: P; spentMs: number } | Failure> {
  const t0 = pace.now();
  const prep = await prepareChatList(domListPrepPage(doc, editor), pace);
  if ('ok' in prep) return prep;
  const page = build();
  if (page === null) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, missing);
  return { page, spentMs: pace.now() - t0 };
}

/** O painel aberto por cima da lista (veja LEFT_PANEL_SELECTORS), ou null; back: o último botão de voltar dele (o do nível de cima). */
export function readLeftPanel(doc: Document): { back: Element | null } | null {
  const newChat = queryFirst(doc, LEFT_PANEL_SELECTORS.newChat);
  const root = newChat ?? queryFirst(doc, LEFT_PANEL_SELECTORS.host);
  if (root === null) return null;
  const backs = queryAllFirst(root, LEFT_PANEL_SELECTORS.back);
  // O drawer-left sem botão de voltar nenhum é a coluna vazia (nenhum painel aberto); o "Nova conversa" montado é sempre um painel.
  if (newChat === null && backs.length === 0) return null;
  return { back: backs[backs.length - 1] ?? null };
}

/** A página de verdade. editor: os comandos de edição da pesquisa (padrão: document.execCommand, se houver; o jsdom não tem). */
export function domListPrepPage(doc: Document, editor?: SearchEditor): ListPrepPage<Element> {
  const ed = editor ?? (typeof (doc as { execCommand?: unknown }).execCommand === 'function' ? execCommandEditor(doc) : null);
  return {
    isHidden: () => doc.visibilityState === 'hidden',
    panel: () => readLeftPanel(doc),
    click: (el, pace) => humanClick(el, pace),
    searchText: () => readSearchText(doc),
    box: ed === null ? null : domSearchPage(doc, ed),
    activeElement: () => doc.activeElement,
    // Só o blur da página da pesquisa (nenhum comando de edição é usado aqui).
    blurSearch: () => domSearchPage(doc, ed ?? { insertText: () => false, delete: () => false }).blur(),
    gridState() {
      const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row);
      if (rows.length === 0) return readChatTotal(doc) === 0 ? 'empty' : 'results';
      return rows.every((r) => listRowIndex(r) !== null) ? 'list' : 'results';
    },
  };
}
