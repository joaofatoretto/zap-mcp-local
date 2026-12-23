// Menu da conversa (sessão 1.4).
// - mark_unread: marca uma conversa da lista como não lida como uma pessoa: passa o ponteiro por cima da linha, clica na seta
//   do menu que aparece (ou, sem ela, clica com o botão direito na linha) e clica em "Marcar como não lida". O ÚNICO item de
//   menu que este arquivo clica é o achado por MARK_UNREAD_LABELS; nunca clica na linha (abriria a conversa), nunca digita.
// - menu_probe (sonda, não é tool do MCP): abre o menu de contexto de uma linha da lista ou o menu "Mais opções" do cabeçalho,
//   devolve a estrutura do que apareceu (mascarada, como o dom_probe) e fecha com Escape. Nunca clica num item do menu.
import { ErrorCode, MARK_UNREAD_BUDGET_MS, MARK_UNREAD_DEADLINE_MS, markUnreadParamsSchema, menuProbeParamsSchema, sameChatName } from '@zap/shared';
import type { DomNode, MarkUnreadResult, MenuProbeResult, ProtocolError } from '@zap/shared';
import { HUMAN_PACE, between, cleanText, isUnread, readChatRow, realPace } from './chatlist';
import type { ChatRow, Pace } from './chatlist';
import { preparedPage } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE, FIND_SEARCH, domOpenChatPage, findChatRow, humanClick, readHeaderTitle, withSearchState } from './openchat';
import type { ChatRowHandle, OpenChatPage } from './openchat';
import type { ClearSearchResult, SearchEditor } from './search';
import { probeDom } from './probe';
import { MousePointer, pickPoint } from './pointer';
import { messageMenuProbe } from './quoteprobe';
import {
  CHAT_LIST_SELECTORS, CHAT_MENU_SELECTORS, MARK_READ_LABELS, MARK_UNREAD_LABELS, MENU_ITEM_LABELS, SELECTORS, queryAllFirst, queryFirst, selectorList,
} from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** O ponteiro passa por cima do elemento (sem apertar nada): entra e para num ponto perto do meio. */
export function humanHover(el: Element, pace: Pace): void {
  const p = pickPoint(el, pace);
  const pointer = new MousePointer(el);
  pointer.enter(p);
  pointer.move(p);
}

/** O ponteiro sai de cima do elemento (o fim do humanHover). Só os quatro eventos de saída: nenhum clique, nenhum botão apertado. */
export function humanUnhover(el: Element, pace: Pace): void {
  new MousePointer(el).leave(pickPoint(el, pace));
}

/** Clique com o botão direito de uma pessoa: aperta, solta e o navegador manda o auxclick e o contextmenu. */
export async function humanRightClick(el: Element, pace: Pace, pressMs: readonly [number, number] = [60, 140]): Promise<void> {
  const p = pickPoint(el, pace);
  const pointer = new MousePointer(el);
  pointer.down(p, 2);
  await pace.sleep(Math.round(pressMs[0] + pace.random() * (pressMs[1] - pressMs[0])));
  pointer.up(p, 2);
}

/** Tecla Escape (fecha menus). Só essa tecla sai daqui. */
export function pressEscape(target: Element): void {
  const win = target.ownerDocument.defaultView as unknown as { KeyboardEvent?: typeof KeyboardEvent } | null;
  const K = win?.KeyboardEvent ?? KeyboardEvent;
  const init = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new K('keydown', init));
  target.dispatchEvent(new K('keyup', init));
}

function chainOf(el: Element): string[] {
  const out: string[] = [];
  for (let e: Element | null = el; e && out.length < 12; e = e.parentElement) {
    const t = e.getAttribute('data-testid');
    const r = e.getAttribute('role');
    out.push(e.localName + (e.id && !/^_/.test(e.id) ? '#' + e.id : '') + (r ? '[role=' + r + ']' : '') + (t ? '[data-testid=' + t + ']' : ''));
    if (e.matches(SELECTORS.appRoot)) break;
  }
  return out;
}

/** Elementos cujo texto inteiro é um rótulo fixo de item de menu (o mais fundo deles). */
function knownLabels(root: Element): MenuProbeResult['known'] {
  const out: MenuProbeResult['known'] = [];
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    const text = cleanText(el.textContent ?? '');
    if (!MENU_ITEM_LABELS.has(text)) continue;
    if (Array.from(el.children).some((c) => cleanText(c.textContent ?? '') === text)) continue;
    const item = el.closest(selectorList(CHAT_MENU_SELECTORS.menuItem).join(','));
    out.push({
      label: text, chain: chainOf(el).slice(0, 8),
      ...(item ? { item: item.localName + (item.getAttribute('role') ? '[role=' + item.getAttribute('role') + ']' : '') + (item.getAttribute('data-testid') ? '[data-testid=' + item.getAttribute('data-testid') + ']' : '') + (item.getAttribute('aria-label') && MENU_ITEM_LABELS.has(cleanText(item.getAttribute('aria-label')!)) ? '[aria-label=' + cleanText(item.getAttribute('aria-label')!) + ']' : '') } : {}),
    });
  }
  return out;
}

export async function menuProbe(doc: Document, params: { target: 'row' | 'header' | 'message'; name?: string | undefined; index?: number | undefined; hoverOnly: boolean; via?: 'button' | 'contextmenu' | 'reaction' | undefined; chat?: string | undefined; messageId?: string | undefined; reply?: boolean; cancelQuote?: boolean }, pace: Pace): Promise<MenuProbeResult | Failure> {
  if (params.target === 'message') {
    return messageMenuProbe(doc, { chat: params.chat, messageId: params.messageId, hoverOnly: params.hoverOnly, via: params.via, reply: params.reply ?? false, cancelQuote: params.cancelQuote ?? false }, pace);
  }
  const header0 = readHeaderTitle(doc);
  let anchor: Element;
  let rowEl: Element | null = null;
  if (params.target === 'row') {
    if (!params.name) return fail(ErrorCode.BAD_REQUEST, 'menu_probe com target row precisa de name.');
    const want = params.name;
    const hits = queryAllFirst(doc, CHAT_LIST_SELECTORS.row)
      .map((el) => ({ el, read: readChatRow(el) }))
      .filter((r) => r.read !== null && sameChatName(r.read.item.name, want) && (params.index === undefined || r.read.index === params.index));
    if (hits.length === 0) return fail(ErrorCode.CHAT_NOT_FOUND, 'Linha não montada.');
    if (hits.length > 1) return fail(ErrorCode.CHAT_AMBIGUOUS, 'Mais de uma linha com esse nome.');
    if (isUnread(hits[0]!.read!.item)) return fail(ErrorCode.CHAT_UNREAD, 'A sonda do menu só roda em conversas lidas.');
    rowEl = hits[0]!.el;
    const target = queryFirst(rowEl, CHAT_LIST_SELECTORS.rowClickTarget);
    if (!target) return fail(ErrorCode.CHAT_NOT_FOUND, 'Linha sem o miolo clicável.');
    anchor = target;
  } else {
    const btn = queryFirst(doc, CHAT_MENU_SELECTORS.headerMenuButton);
    if (!btn) return fail(ErrorCode.CHAT_NOT_OPEN, 'Sem o botão de menu no cabeçalho.');
    anchor = btn;
  }
  const result: MenuProbeResult = { target: params.target, added: [], known: [], closed: false, headerSame: true };
  if (rowEl) {
    humanHover(anchor, pace);
    await pace.sleep(500);
    result.hoverRow = probeDom(rowEl, { maxDepth: 25, maxNodes: 400, collapseRepeats: false }).tree;
    const popups = queryAllFirst(rowEl, CHAT_MENU_SELECTORS.rowMenuButton);
    result.hoverPopupButtons = popups.map((b) => chainOf(b).slice(0, 4).join(' < '));
    if (params.hoverOnly) {
      result.closed = true;
      result.headerSame = readHeaderTitle(doc) === header0;
      return result;
    }
  }
  const added: Element[] = [];
  const MO = doc.defaultView?.MutationObserver;
  const obs = MO ? new MO((recs) => { for (const r of recs) for (const n of Array.from(r.addedNodes)) if (n.nodeType === 1) added.push(n as Element); }) : null;
  obs?.observe(doc.body, { childList: true, subtree: true });
  await pace.sleep(250);
  if (rowEl) {
    const btn = params.via === 'contextmenu' ? null : queryFirst(rowEl, CHAT_MENU_SELECTORS.rowMenuButton);
    result.via = btn ? 'button' : 'contextmenu';
    if (btn) await humanClick(btn, pace);
    else await humanRightClick(anchor, pace);
  } else await humanClick(anchor, pace);
  await pace.sleep(1200);
  obs?.disconnect();
  const roots = added.filter((el) => el.isConnected && !added.some((o) => o !== el && o.contains(el)) && !(rowEl && rowEl.contains(el)) && !anchor.contains(el));
  result.addedRoots = roots.length;
  for (const el of roots.slice(0, 8)) {
    result.added.push({ chain: chainOf(el), tree: probeDom(el, { maxDepth: 25, maxNodes: 600, collapseRepeats: false }).tree as DomNode });
    result.known.push(...knownLabels(el));
  }
  if (params.target === 'header') result.anchorExpanded = anchor.getAttribute('aria-expanded');
  // Fecha com Escape, mas só dentro de um [role=menu] que apareceu agora (um Escape sem menu poderia fechar a conversa aberta):
  // no item com foco, se ele estiver nesse menu; senão no primeiro item; senão no próprio menu. Sem menu novo, nenhuma tecla.
  const menuSel = selectorList(CHAT_MENU_SELECTORS.menu).join(',');
  const menuOf = (r: Element): Element | null => (r.matches(menuSel) ? r : queryFirst(r, CHAT_MENU_SELECTORS.menu));
  const menu = roots.map(menuOf).find((m): m is Element => m !== null && m.isConnected) ?? null;
  const active = doc.activeElement;
  const escTarget = menu === null ? null : active && menu.contains(active) ? active : queryFirst(menu, CHAT_MENU_SELECTORS.menuItem) ?? menu;
  result.escapeOn = escTarget === null ? 'none' : escTarget === active ? 'active' : 'item';
  if (escTarget) pressEscape(escTarget);
  // O menu some com uma animação: confere por até 2 s se nenhum menu novo continua na página.
  const menuGone = (): boolean => roots.every((r) => !r.isConnected || menuOf(r) === null);
  for (let i = 0; i < 10 && !menuGone(); i++) await pace.sleep(200);
  result.closed = menuGone();
  result.headerSame = readHeaderTitle(doc) === header0;
  if (params.target === 'header') result.anchorExpandedAfter = anchor.getAttribute('aria-expanded');
  return result;
}

/** Resposta do content script ao menu_probe (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerMenuProbe(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<MenuProbeResult | Failure> {
  const parsed = menuProbeParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para menu_probe.');
  return exclusive(() => menuProbe(doc, parsed.data, pace));
}

// ---------------------------------------------------------------------------------------------
// mark_unread
// ---------------------------------------------------------------------------------------------

/** Esperas do mark_unread (ms). Cada espera confere a página a cada pollMs. */
export const MENU_PACE = {
  /** A seta do menu aparecer na linha depois de o ponteiro passar por cima. */
  buttonWaitMs: 1_500,
  /** O menu abrir depois do clique na seta (ou do botão direito). */
  menuWaitMs: 2_000,
  /** O emblema de não lida aparecer na linha depois do clique no item. */
  verifyWaitMs: 3_000,
  /** O menu sumir (tem uma animação) depois do clique no item ou do Escape. */
  closeWaitMs: 1_200,
  pollMs: 100,
} as const;

/**
 * Notas do resultado não confirmado (aba em segundo plano). Sem frames de animação, o WhatsApp Web adia o redesenho da lista até a
 * aba voltar para a frente (medido em 2026-12-19: a linha mudou uns 5 s depois de a aba vir para a frente); o clique funciona, só a
 * conferência é impossível. Nunca há um segundo clique: o menu da linha é que diz o estado real numa próxima chamada.
 */
export const HIDDEN_UNCONFIRMED_UNREAD_NOTE =
  'Cliquei em "Marcar como não lida", mas a aba do WhatsApp está em segundo plano e o WhatsApp só atualiza a lista quando a aba vem para a frente; ' +
  'não dá para confirmar agora. Não cliquei de novo.';
export const HIDDEN_UNCONFIRMED_READ_NOTE =
  'Cliquei em "Marcar como lida", mas a aba do WhatsApp está em segundo plano: o WhatsApp só atualiza a lista quando a aba vem para a frente ' +
  '(e só aplica "Marcar como lida" com a janela dele em foco); não dá para confirmar agora. Não cliquei de novo.';
/**
 * mark_read com a aba visível e a janela sem foco (document.hasFocus() false). Medido em 2026-12-19: o WhatsApp Web não aplica
 * "Marcar como lida" com a janela sem foco (dois cliques, a linha marcada por mais de 1 min); a marca saiu na hora em que o usuário
 * clicou numa área neutra da janela. O "Marcar como não lida" não precisa de foco (confirmado em 1,7 s com a mesma janela sem foco).
 */
export const UNFOCUSED_UNCONFIRMED_READ_NOTE =
  'Cliquei em "Marcar como lida", mas a janela do WhatsApp está sem foco e o WhatsApp só aplica essa ação quando a janela dele recebe o foco; ' +
  'ela deve valer quando o usuário clicar na janela do WhatsApp. Não dá para confirmar agora. Não cliquei de novo.';

/** Abaixo disto de prazo restante, não passa o ponteiro nem abre o menu (não daria tempo de clicar no item e conferir). */
export const MIN_TIME_TO_OPEN_MENU_MS = 7_000;
/** Abaixo disto de prazo restante, não clica no item (não daria tempo de conferir o emblema); fecha o menu. */
export const MIN_TIME_TO_CLICK_ITEM_MS = 1_500;
/** O que o mark_unread e o mark_read precisam do prazo depois de achar a linha: ajuste, olhar e o mínimo para abrir o menu. */
export const MENU_AFTER_FIND_MS = CLICK_PACE.settleMs[1] + CLICK_PACE.hoverMs[1] + MIN_TIME_TO_OPEN_MENU_MS;
/** A linha achada não tem o menu da linha (a conversa consigo mesmo nos resultados da pesquisa): nada é tocado nela. */
export const NO_MENU_MESSAGE =
  'A linha achada não tem o menu da linha (a conversa consigo mesmo nos resultados da pesquisa); nada foi clicado.';

/** Um item do menu aberto, com o rótulo limpo (aria-label, ou o texto quando não há aria-label). */
export interface MenuItem<M> {
  el: M;
  label: string;
}

/** O que o mark_unread precisa da página. Fácil de imitar nos testes (E: linha; M: elementos do menu). */
export interface MarkUnreadPage<E = unknown, M = unknown> extends Pick<OpenChatPage<E>, 'list' | 'rows' | 'reread' | 'isHidden' | 'bringIntoView' | 'search' | 'searchText' | 'prep'> {
  /** Passa o ponteiro por cima do miolo da linha (sem apertar nada). false se não achou o miolo. */
  hover(row: ChatRowHandle<E>, pace: Pace): boolean;
  /** O ponteiro sai de cima do miolo em que o hover passou (pointerout/leave, mouseout/leave; nada mais). */
  unhover(row: ChatRowHandle<E>, pace: Pace): void;
  /** A seta do menu da linha, se estiver montada (só aparece com o ponteiro por cima). */
  menuButton(row: ChatRowHandle<E>): M | null;
  /** Clique com o botão direito no miolo da linha (o menu de contexto). false se não achou o miolo. */
  rightClick(row: ChatRowHandle<E>, pace: Pace): Promise<boolean>;
  /** Clique de pessoa (botão esquerdo): só na seta do menu e no item "Marcar como não lida". */
  click(el: M, pace: Pace): Promise<void>;
  /** Menus abertos agora ([role=menu]), em qualquer lugar da página. */
  menus(): M[];
  /** Itens de um menu, na ordem da tela. */
  menuItems(menu: M): MenuItem<M>[];
  /** O elemento ainda está na página. */
  isConnected(el: M): boolean;
  /** A janela da página tem o foco (document.hasFocus()). Ausente: tratada como com foco. Só o mark_read usa. */
  hasFocus?(): boolean;
  /**
   * Tecla Escape dentro do menu (no item com foco, ou no primeiro item), só se ele ainda for um [role=menu] na página: um Escape
   * sem menu aberto poderia fechar a conversa aberta no WhatsApp. Devolve se mandou a tecla.
   */
  escape(menu: M): boolean;
}

export interface MarkUnreadOptions {
  name: string;
  index?: number | undefined;
  /** Tempo máximo procurando a linha (padrão MARK_UNREAD_BUDGET_MS). */
  budgetMs?: number;
  /** Prazo do mark_unread inteiro, contado do começo (padrão MARK_UNREAD_DEADLINE_MS). */
  deadlineMs?: number;
}

/**
 * Escolhe o item a clicar: o ÚNICO cujo rótulo está em MARK_UNREAD_LABELS. Sem ele, mas com "Marcar como lida", a conversa já
 * está não lida. Nenhum (ou mais de um) é "item não encontrado". Nenhum outro rótulo jamais vira alvo de clique.
 */
export function pickMarkUnreadItem<M>(items: MenuItem<M>[]): { item: MenuItem<M> } | { already: true } | { missing: number } {
  const hits = items.filter((i) => MARK_UNREAD_LABELS.has(i.label));
  if (hits.length === 1) return { item: hits[0]! };
  if (hits.length === 0 && items.some((i) => MARK_READ_LABELS.has(i.label))) return { already: true };
  return { missing: hits.length };
}

/** Confere a página a cada MENU_PACE.pollMs até probe devolver algo (ou o tempo acabar: null). */
async function waitFor<T>(probe: () => T | null, timeoutMs: number, pace: Pace): Promise<T | null> {
  const t0 = pace.now();
  for (;;) {
    const v = probe();
    if (v !== null) return v;
    if (pace.now() - t0 >= timeoutMs) return null;
    await pace.sleep(MENU_PACE.pollMs);
  }
}

/**
 * Marca a conversa `name` como não lida pelo menu da linha, como uma pessoa:
 * 1. acha a linha como o open_chat (montadas primeiro; aba visível: percorre a lista do topo; aba escondida: só as montadas);
 * 2. já não lida (contagem ou marcada): devolve alreadyUnread sem abrir menu nenhum;
 * 3. põe a linha na tela, para um instante, passa o ponteiro por cima e espera a seta do menu (até 1,5 s); clica nela. Sem a
 *    seta, clica com o botão direito na linha. Nunca clica na linha (abriria a conversa);
 * 4. espera um menu NOVO (até 2 s); sem ele, erro sem clicar em mais nada;
 * 5. nesse menu, o alvo é o único item "Marcar como não lida". Com "Marcar como lida" no lugar: Escape e alreadyUnread. Sem
 *    o item: Escape e MENU_ITEM_NOT_FOUND;
 * 6. pausa e confere de novo (menu na página, mesma linha, mesmo item); senão Escape e erro sem clicar;
 * 7. clica no item; 8. espera (até 3 s) o emblema de não lida aparecer na linha e (até 1,2 s) o menu sumir sozinho. Depois do clique
 *    no item nunca sai Escape (se o menu continuar na página, fica). Sem o emblema: com a aba visível, MARK_UNREAD_FAILED; com a aba
 *    em segundo plano (no clique ou no fim), sucesso NÃO confirmado (confirmed: false, tabHidden, note), nunca um segundo clique.
 * O menu é a fonte da verdade: numa próxima chamada, se o clique valeu, o menu oferece "Marcar como lida" e ela devolve alreadyUnread
 * sem clicar (nunca desfaz a marca por engano).
 * No fim (sucesso ou falha), o ponteiro sai de cima da linha (se passou por ela) e a rolagem da lista volta para onde estava.
 */
export async function markUnread<E, M>(page: MarkUnreadPage<E, M>, pace: Pace, opts: MarkUnreadOptions): Promise<MarkUnreadResult | Failure> {
  // Pior caso (aba visível): busca até 15 s (sem começar passo que passe disso), ajuste 0,6 s + olhar 0,52 s; só abre o menu com
  // pelo menos 7 s de prazo: seta 1,5 s + olhar 0,52 s + clique 0,14 s + menu 2 s + olhar 0,52 s; só clica no item com 1,5 s
  // de prazo; a conferência e o fechamento do menu são cortados ao prazo de 25 s; a volta da rolagem, 0,6 s. Abaixo dos 30 s da bridge.
  // Pela pesquisa (sem index, conversa fora das linhas montadas; sessão 1.6): clique na caixa + pausa ~0,5 s, digitação até 8 s e,
  // com a nova tentativa depois de o foco sair da caixa, até o prazo menos os resultados (3 s), a reserva da limpeza (2 s,
  // FIND_SEARCH.clearReserveMs) e MENU_AFTER_FIND_MS (~11,9 s do começo: cabe a pausa de 1,5 s e 40 grafemas no ritmo mais lento se o
  // foco saiu nos primeiros ~3,2 s); o menu ainda tem os seus MIN_TIME_TO_OPEN_MENU_MS. Achada pela pesquisa, o menu, a conferência e
  // o fechamento são cortados ao prazo menos a reserva (23 s); depois a limpeza (até ~1,8 s) e a volta da rolagem (0,6 s): ~25,4 s.
  // Um resultado sem menu (a conversa consigo mesmo) faz a pesquisa ser limpa e a lista ser percorrida no que sobrou dos 15 s da busca.
  const t0 = pace.now();
  let deadline = t0 + (opts.deadlineMs ?? MARK_UNREAD_DEADLINE_MS);
  const left = (ms: number): number => Math.max(0, Math.min(ms, deadline - pace.now()));
  const hidden = page.isHidden();
  const startTop = page.list.getTop();
  /** Limpa a pesquisa, se a busca usou (no fim de todo caminho, depois do clique no item e da conferência). */
  let endSearch: () => Promise<ClearSearchResult | null> = async () => null;
  const pause = async (range: readonly [number, number]): Promise<void> => {
    if (!page.isHidden()) await pace.sleep(between(pace, range));
  };
  /**
   * Tira o ponteiro de cima da linha (se passou por ela), limpa a pesquisa (se a busca usou; numa falha, a mensagem diz se ela ficou
   * com texto) e devolve a rolagem da lista para onde estava no começo.
   */
  const finish = async <T>(value: T): Promise<T> => {
    if (hovered) page.unhover(row, pace);
    const searchState = await endSearch();
    if (page.list.getTop() !== startTop) {
      await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
      page.list.setTop(startTop);
    }
    return withSearchState(value, searchState);
  };
  let hovered = false;
  /** Fecha, sem escolher nada, o menu que nós abrimos (antes de qualquer clique num item): Escape dentro dele e espera ele sumir. */
  const close = async (menu: M): Promise<void> => {
    if (page.isConnected(menu) && page.escape(menu)) await waitFor(() => (page.isConnected(menu) ? null : true), left(MENU_PACE.closeWaitMs), pace);
  };

  const found = await findChatRow(page, pace, {
    name: opts.name, index: opts.index, budgetMs: opts.budgetMs ?? MARK_UNREAD_BUDGET_MS, deadlineAt: deadline, afterFindMs: MENU_AFTER_FIND_MS,
    needsMenu: true,
  });
  if ('ok' in found) return found;
  endSearch = found.clearSearch;
  if (found.viaSearch) deadline -= FIND_SEARCH.clearReserveMs;
  let row = found.row;
  try {
    const done = (extra: { alreadyUnread?: true; unconfirmed?: true } = {}): MarkUnreadResult => ({
      name: row.item.name,
      ...(row.index !== null ? { index: row.index } : {}),
      markedUnread: true,
      ...(extra.alreadyUnread ? { alreadyUnread: true as const } : {}),
      ...(hidden || page.isHidden() || extra.unconfirmed ? { tabHidden: true as const } : {}),
      ...(extra.unconfirmed ? { confirmed: false as const, note: HIDDEN_UNCONFIRMED_UNREAD_NOTE } : {}),
    });
    /** Relê a linha: null se ela saiu da página, mudou de nome ou de posição, ou (pela pesquisa) saiu dos resultados de conversas. */
    const same = (): ChatRow | null => {
      const fresh = page.reread(row);
      if (fresh === null || fresh.item.name !== row.item.name) return null;
      if (found.inResults && !found.inResults()) return null;
      return fresh.index !== null && row.index !== null && fresh.index !== row.index ? null : fresh;
    };

    if (isUnread(row.item)) return finish(done({ alreadyUnread: true }));
    // Nunca passa o ponteiro nem clica com o botão direito numa linha sem menu (o findChatRow com needsMenu já evita).
    if (row.noMenu) return finish(fail(ErrorCode.MARK_UNREAD_FAILED, NO_MENU_MESSAGE));
    if (!page.isHidden() && page.bringIntoView(row)) await pace.sleep(between(pace, CLICK_PACE.settleMs));
    await pause(CLICK_PACE.hoverMs);
    let fresh = same();
    if (fresh === null) {
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'A linha da conversa mudou de lugar antes de abrir o menu; nada foi clicado. Tente de novo.'));
    }
    row = { ...row, item: fresh.item };
    if (isUnread(row.item)) return finish(done({ alreadyUnread: true }));
    if (deadline - pace.now() < MIN_TIME_TO_OPEN_MENU_MS) {
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'O tempo acabou antes de abrir o menu (a busca demorou); nada foi clicado. Tente de novo.'));
    }

    // 3. Ponteiro por cima da linha; a seta do menu aparece. Sem ela, o botão direito na linha abre o mesmo menu.
    hovered = page.hover(row, pace);
    if (!hovered) {
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'Não achei o miolo da linha para passar o ponteiro; nada foi clicado.'));
    }
    const button = await waitFor(() => page.menuButton(row), MENU_PACE.buttonWaitMs, pace);
    if (button !== null) await pause(CLICK_PACE.hoverMs);
    const before = new Set(page.menus());
    if (button !== null) await page.click(button, pace);
    else if (!(await page.rightClick(row, pace))) {
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'A seta do menu não apareceu e não achei onde clicar com o botão direito; nada foi clicado.'));
    }

    // 4. Um menu novo (não o que já estivesse aberto antes do clique).
    const opened = await waitFor(() => {
      const fresh = page.menus().filter((m) => !before.has(m));
      return fresh.length > 0 ? fresh : null;
    }, MENU_PACE.menuWaitMs, pace);
    if (opened === null) {
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'O menu da conversa não abriu (' + (button !== null ? 'seta do menu' : 'botão direito') + '); nenhum item foi clicado.'));
    }
    if (opened.length > 1) {
      for (const m of opened) await close(m);
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'Mais de um menu abriu ao mesmo tempo; fechei-os sem clicar em nada.'));
    }
    const menu = opened[0]!;

    // 5. O alvo: só o item "Marcar como não lida" deste menu.
    const pick = pickMarkUnreadItem(page.menuItems(menu));
    if ('already' in pick) {
      await close(menu);
      return finish(done({ alreadyUnread: true }));
    }
    if ('missing' in pick) {
      await close(menu);
      const why = pick.missing === 0 ? 'não tem o item "Marcar como não lida"' : 'tem mais de um item "Marcar como não lida"';
      return finish(fail(ErrorCode.MENU_ITEM_NOT_FOUND, 'O menu da conversa abriu, mas ' + why + '; fechei o menu sem clicar em nada.'));
    }
    const target = pick.item;

    // 6. Olha o item antes de clicar e confere tudo de novo: o menu, a linha e o item.
    await pause(CLICK_PACE.hoverMs);
    if (!page.isConnected(menu)) {
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'O menu fechou antes do clique; nada foi clicado. Tente de novo.'));
    }
    fresh = same();
    if (fresh === null) {
      await close(menu);
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'A linha da conversa mudou antes do clique; fechei o menu sem clicar em nada. Tente de novo.'));
    }
    row = { ...row, item: fresh.item };
    if (isUnread(row.item)) {
      await close(menu);
      return finish(done({ alreadyUnread: true }));
    }
    if (!page.menuItems(menu).some((i) => i.el === target.el && MARK_UNREAD_LABELS.has(i.label))) {
      await close(menu);
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'O item do menu mudou antes do clique; fechei o menu sem clicar em nada. Tente de novo.'));
    }
    if (deadline - pace.now() < MIN_TIME_TO_CLICK_ITEM_MS) {
      await close(menu);
      return finish(fail(ErrorCode.MARK_UNREAD_FAILED, 'O tempo acabou antes do clique no item; fechei o menu sem clicar em nada. Tente de novo.'));
    }

    // 7. O clique (o único num item de menu).
    const hiddenAtClick = page.isHidden();
    await page.click(target.el, pace);

    // 8. Confere na lista: a mesma linha (nome e posição) com o emblema de não lida.
    const name = row.item.name;
    const index = row.index;
    const verifyMs = left(MENU_PACE.verifyWaitMs);
    const marked = await waitFor(() => {
      // Na pesquisa, só as linhas de conversa dos resultados (as mensagens achadas também têm o nome da conversa).
      const hits = (found.viaSearch && page.search ? page.search.results() : page.rows()).filter((r) => sameChatName(r.item.name, name) && (index === null || r.index === index));
      return hits.length === 1 && isUnread(hits[0]!.item) ? hits[0]! : null;
    }, verifyMs, pace);
    // O menu some sozinho depois do clique (com uma animação). Depois do clique no item NUNCA sai Escape: um menu sumindo (ou
    // travado) poderia deixar a tecla chegar ao WhatsApp e fechar a conversa aberta. Só espera; se ele continuar, fica.
    await waitFor(() => (page.isConnected(menu) ? null : true), left(MENU_PACE.closeWaitMs), pace);
    if (marked === null) {
      // Aba em segundo plano: o WhatsApp não redesenha a lista até a aba vir para a frente. O clique foi feito; não dá para conferir.
      // Nunca clica de novo (um segundo clique desfaria a marca quando a lista enfim se atualizasse).
      if (hiddenAtClick || page.isHidden()) return finish(done({ unconfirmed: true }));
      return finish(fail(
        ErrorCode.MARK_UNREAD_FAILED,
        'Cliquei em "Marcar como não lida", mas o emblema de não lida não apareceu na linha em ' + (verifyMs / 1000).toFixed(1) + ' s; confira a conversa na lista do WhatsApp.',
      ));
    }
    // Na pesquisa a linha vem sem index (A2): fica o index que já tínhamos (o mesmo da conferência, ou null).
    row = { ...marked, index: row.index };
    return finish(done());
  } catch (e) {
    // Exceção no meio: a pesquisa que a busca usou não pode ficar com o nosso texto.
    await found.clearSearch().catch(() => null);
    throw e;
  }
}

/** Rótulo de um item de menu: aria-label limpo, ou o texto limpo quando não há aria-label. */
function itemLabel(el: Element): string {
  const aria = cleanText(el.getAttribute('aria-label') ?? '');
  return aria !== '' ? aria : cleanText(el.textContent ?? '');
}

/** A página de verdade do mark_unread. null se a lista de conversas não estiver na página. */
export function domMarkUnreadPage(doc: Document, editor?: SearchEditor): MarkUnreadPage<Element, Element> | null {
  const base = domOpenChatPage(doc, editor);
  if (!base) return null;
  const menuSelectors = selectorList(CHAT_MENU_SELECTORS.menu);
  const isOpenMenu = (el: Element): boolean => el.isConnected && menuSelectors.some((s) => el.matches(s));
  const rowTarget = (row: ChatRowHandle<Element>): Element | null =>
    row.el.isConnected ? queryFirst(row.el, CHAT_LIST_SELECTORS.rowClickTarget) : null;
  /** O miolo em que o ponteiro passou (o unhover sai do mesmo elemento). */
  let hoveredEl: Element | null = null;
  return {
    ...(base.search ? { search: base.search } : {}),
    ...(base.searchText ? { searchText: base.searchText } : {}),
    ...(base.prep ? { prep: base.prep } : {}),
    list: base.list,
    rows: () => base.rows(),
    reread: (row) => base.reread(row),
    isHidden: () => base.isHidden(),
    bringIntoView: (row) => base.bringIntoView(row),
    hover(row, pace) {
      const target = rowTarget(row);
      if (!target) return false;
      humanHover(target, pace);
      hoveredEl = target;
      return true;
    },
    unhover(_row, pace) {
      if (hoveredEl?.isConnected) humanUnhover(hoveredEl, pace);
      hoveredEl = null;
    },
    menuButton: (row) => (row.el.isConnected ? queryFirst(row.el, CHAT_MENU_SELECTORS.rowMenuButton) : null),
    async rightClick(row, pace) {
      const target = rowTarget(row);
      if (!target) return false;
      await humanRightClick(target, pace);
      return true;
    },
    click: (el, pace) => humanClick(el, pace),
    menus: () => queryAllFirst(doc, CHAT_MENU_SELECTORS.menu),
    menuItems: (menu) => queryAllFirst(menu, CHAT_MENU_SELECTORS.menuItem).map((el) => ({ el, label: itemLabel(el) })),
    isConnected: (el) => el.isConnected,
    hasFocus: () => doc.hasFocus(),
    escape(menu) {
      if (!isOpenMenu(menu)) return false;
      // No item com foco (o WhatsApp põe o foco no primeiro item ao abrir); senão no primeiro item; senão no próprio menu.
      const active = doc.activeElement;
      const target = active && menu.contains(active) ? active : queryFirst(menu, CHAT_MENU_SELECTORS.menuItem) ?? menu;
      pressEscape(target);
      return true;
    },
  };
}

/** Resposta do content script ao mark_unread. Uma operação por aba de cada vez (BUSY). */
export async function answerMarkUnread(doc: Document, rawParams: unknown, pace: Pace = realPace, editor?: SearchEditor): Promise<MarkUnreadResult | Failure> {
  const parsed = markUnreadParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para mark_unread (name com 1–200 caracteres; index opcional).');
  return exclusive(async () => {
    // Sessão 4.5: a preparação da lista e só depois a página (a lista e o scroller); o tempo dela sai do prazo e do orçamento.
    const ready = await preparedPage(doc, pace, editor, () => domMarkUnreadPage(doc, editor),
      'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).');
    if ('ok' in ready) return ready;
    const s = ready.spentMs;
    return markUnread(ready.page, pace, s > 0
      ? { ...parsed.data, deadlineMs: MARK_UNREAD_DEADLINE_MS - s, budgetMs: Math.max(0, MARK_UNREAD_BUDGET_MS - s) }
      : parsed.data);
  });
}
