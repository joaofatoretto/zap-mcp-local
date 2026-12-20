// Teste manual da sessão 1.4: devolve como LIDA uma conversa que o teste do mark_unread marcou como não lida, pelo mesmo menu da
// linha e com o mesmo cuidado (passa o ponteiro, clica na seta ou usa o botão direito, clica só no item "Marcar como lida" e
// confere que a linha voltou a ficar lida). Não é tool do MCP: é o método mark_read da bridge, só para o teste manual não precisar
// abrir a conversa. Só age numa linha marcada como não lida SEM contagem (com contagem chegou mensagem de verdade: não mexe).
// O ÚNICO item de menu que este arquivo clica é o achado por MARK_READ_LABELS; nunca clica na linha, nunca digita.
// Com a aba em segundo plano, a lista não se redesenha até a aba vir para a frente: um clique sem a linha lida a tempo vira sucesso
// NÃO confirmado (confirmed: false), nunca um segundo clique. O menu é a fonte da verdade numa próxima chamada: se ele só oferece
// "Marcar como não lida", a conversa já está lida (alreadyRead, sem clicar). O mesmo vale com a aba visível e a janela SEM FOCO
// (document.hasFocus() false): o WhatsApp só aplica "Marcar como lida" quando a janela dele recebe o foco (windowUnfocused).
import { ErrorCode, MARK_UNREAD_BUDGET_MS, MARK_UNREAD_DEADLINE_MS, markReadParamsSchema, sameChatName } from '@zap/shared';
import type { MarkReadResult, ProtocolError } from '@zap/shared';
import { HUMAN_PACE, between, isUnread, realPace } from './chatlist';
import type { ChatRow, Pace } from './chatlist';
import {
  HIDDEN_UNCONFIRMED_READ_NOTE, MENU_AFTER_FIND_MS, MENU_PACE, NO_MENU_MESSAGE, UNFOCUSED_UNCONFIRMED_READ_NOTE, MIN_TIME_TO_CLICK_ITEM_MS,
  MIN_TIME_TO_OPEN_MENU_MS, domMarkUnreadPage,
} from './chatmenu';
import type { MarkUnreadPage, MenuItem } from './chatmenu';
import { preparedPage } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE, FIND_SEARCH, findChatRow, withSearchState } from './openchat';
import type { ClearSearchResult, SearchEditor } from './search';
import { MARK_READ_LABELS, MARK_UNREAD_LABELS } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** O único item a clicar: o ÚNICO cujo rótulo está em MARK_READ_LABELS. */
export function pickMarkReadItem<M>(items: MenuItem<M>[]): MenuItem<M> | null {
  const hits = items.filter((i) => MARK_READ_LABELS.has(i.label));
  return hits.length === 1 ? hits[0]! : null;
}

/** O menu só oferece "Marcar como não lida" (e não "Marcar como lida"): para o WhatsApp, a conversa já está lida. */
export function menuSaysRead<M>(items: MenuItem<M>[]): boolean {
  return !items.some((i) => MARK_READ_LABELS.has(i.label)) && items.some((i) => MARK_UNREAD_LABELS.has(i.label));
}

async function waitFor<T>(probe: () => T | null, timeoutMs: number, pace: Pace): Promise<T | null> {
  const t0 = pace.now();
  for (;;) {
    const v = probe();
    if (v !== null) return v;
    if (pace.now() - t0 >= timeoutMs) return null;
    await pace.sleep(MENU_PACE.pollMs);
  }
}

export async function markRead<E, M>(
  page: MarkUnreadPage<E, M>, pace: Pace,
  opts: { name: string; index?: number | undefined; deadlineMs?: number; budgetMs?: number },
): Promise<MarkReadResult | Failure> {
  // Pela pesquisa, como no mark_unread: o prazo do resto fica FIND_SEARCH.clearReserveMs (2 s) menor, para a limpeza no fim (~25,4 s).
  // deadlineMs/budgetMs: menores quando a preparação da lista (sessão 4.5) já gastou parte do prazo.
  let deadline = pace.now() + (opts.deadlineMs ?? MARK_UNREAD_DEADLINE_MS);
  const hidden = page.isHidden();
  const left = (ms: number): number => Math.max(0, Math.min(ms, deadline - pace.now()));
  const startTop = page.list.getTop();
  const pause = async (range: readonly [number, number]): Promise<void> => {
    if (!page.isHidden()) await pace.sleep(between(pace, range));
  };
  let hovered = false;
  /** Limpa a pesquisa, se a busca usou (no fim de todo caminho). */
  let endSearch: () => Promise<ClearSearchResult | null> = async () => null;
  const found = await findChatRow(page, pace, {
    name: opts.name, index: opts.index, budgetMs: opts.budgetMs ?? MARK_UNREAD_BUDGET_MS, deadlineAt: deadline, afterFindMs: MENU_AFTER_FIND_MS, needsMenu: true,
  });
  if ('ok' in found) return found;
  endSearch = found.clearSearch;
  if (found.viaSearch) deadline -= FIND_SEARCH.clearReserveMs;
  let row = found.row;
  try {
    const finish = async <T>(value: T): Promise<T> => {
      if (hovered) page.unhover(row, pace);
      const searchState = await endSearch();
      if (page.list.getTop() !== startTop) {
        await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
        page.list.setTop(startTop);
      }
      return withSearchState(value, searchState);
    };
    const close = async (menu: M): Promise<void> => {
      if (page.isConnected(menu) && page.escape(menu)) await waitFor(() => (page.isConnected(menu) ? null : true), left(MENU_PACE.closeWaitMs), pace);
    };
    const same = (): ChatRow | null => {
      const fresh = page.reread(row);
      if (fresh === null || fresh.item.name !== row.item.name) return null;
      // Pela pesquisa: a linha tem que continuar entre os resultados da seção "Conversas".
      if (found.inResults && !found.inResults()) return null;
      return fresh.index !== null && row.index !== null && fresh.index !== row.index ? null : fresh;
    };
    /** Só a marca manual (sem contagem) pode ser tirada; com contagem chegou mensagem de verdade. */
    const state = (item: ChatRow['item']): 'read' | 'marked' | 'count' =>
      (item.unread ?? 0) > 0 ? 'count' : item.markedUnread === true ? 'marked' : 'read';
    const focused = (): boolean => page.hasFocus?.() ?? true;
    /** unconfirmed: 'hidden' (aba em segundo plano) ou 'unfocused' (aba visível, janela sem foco). */
    const done = (alreadyRead: boolean, unconfirmed: 'hidden' | 'unfocused' | null = null): MarkReadResult => ({
      name: row.item.name, ...(row.index !== null ? { index: row.index } : {}), read: true, ...(alreadyRead ? { alreadyRead: true as const } : {}),
      ...(hidden || page.isHidden() || unconfirmed === 'hidden' ? { tabHidden: true as const } : {}),
      ...(unconfirmed !== null
        ? {
          confirmed: false as const,
          ...(unconfirmed === 'unfocused' || !focused() ? { windowUnfocused: true as const } : {}),
          note: unconfirmed === 'hidden' ? HIDDEN_UNCONFIRMED_READ_NOTE : UNFOCUSED_UNCONFIRMED_READ_NOTE,
        }
        : {}),
    });
    const countFail = (): Failure =>
      fail(ErrorCode.CHAT_UNREAD, 'A linha tem contagem de não lidas (chegou mensagem de verdade): nada foi clicado.');

    if (state(row.item) === 'read') return finish(done(true));
    if (state(row.item) === 'count') return finish(countFail());
    // Nunca passa o ponteiro nem clica com o botão direito numa linha sem menu (o findChatRow com needsMenu já evita).
    if (row.noMenu) return finish(fail(ErrorCode.MARK_READ_FAILED, NO_MENU_MESSAGE));
    if (!page.isHidden() && page.bringIntoView(row)) await pace.sleep(between(pace, CLICK_PACE.settleMs));
    await pause(CLICK_PACE.hoverMs);
    let fresh = same();
    if (fresh === null) return finish(fail(ErrorCode.MARK_READ_FAILED, 'A linha mudou antes de abrir o menu; nada foi clicado.'));
    row = { ...row, item: fresh.item };
    if (state(row.item) !== 'marked') return state(row.item) === 'read' ? finish(done(true)) : finish(countFail());
    if (deadline - pace.now() < MIN_TIME_TO_OPEN_MENU_MS) return finish(fail(ErrorCode.MARK_READ_FAILED, 'Sem tempo para abrir o menu; nada foi clicado.'));
    if (!page.hover(row, pace)) return finish(fail(ErrorCode.MARK_READ_FAILED, 'Não achei o miolo da linha; nada foi clicado.'));
    hovered = true;
    const button = await waitFor(() => page.menuButton(row), MENU_PACE.buttonWaitMs, pace);
    if (button !== null) await pause(CLICK_PACE.hoverMs);
    const before = new Set(page.menus());
    if (button !== null) await page.click(button, pace);
    else if (!(await page.rightClick(row, pace))) return finish(fail(ErrorCode.MARK_READ_FAILED, 'Sem a seta e sem onde clicar com o botão direito; nada foi clicado.'));
    const opened = await waitFor(() => {
      const f = page.menus().filter((m) => !before.has(m));
      return f.length > 0 ? f : null;
    }, MENU_PACE.menuWaitMs, pace);
    if (opened === null) return finish(fail(ErrorCode.MARK_READ_FAILED, 'O menu da conversa não abriu; nenhum item foi clicado.'));
    if (opened.length > 1) {
      for (const m of opened) await close(m);
      return finish(fail(ErrorCode.MARK_READ_FAILED, 'Mais de um menu abriu; fechei-os sem clicar em nada.'));
    }
    const menu = opened[0]!;
    // O menu é a fonte da verdade: só "Marcar como não lida" quer dizer que a conversa já está lida (a lista pode estar velha, com a
    // aba em segundo plano). Fecha o menu sem clicar em nada.
    if (menuSaysRead(page.menuItems(menu))) {
      await close(menu);
      return finish(done(true));
    }
    const target = pickMarkReadItem(page.menuItems(menu));
    if (target === null) {
      await close(menu);
      return finish(fail(ErrorCode.MENU_ITEM_NOT_FOUND, 'O menu não tem um único item "Marcar como lida"; fechei o menu sem clicar em nada.'));
    }
    await pause(CLICK_PACE.hoverMs);
    if (!page.isConnected(menu)) return finish(fail(ErrorCode.MARK_READ_FAILED, 'O menu fechou antes do clique; nada foi clicado.'));
    fresh = same();
    if (fresh === null || state(fresh.item) !== 'marked' || !page.menuItems(menu).some((i) => i.el === target.el && MARK_READ_LABELS.has(i.label))
      || deadline - pace.now() < MIN_TIME_TO_CLICK_ITEM_MS) {
      await close(menu);
      return finish(fresh !== null && state(fresh.item) === 'count' ? countFail() : fail(ErrorCode.MARK_READ_FAILED, 'A linha, o item ou o prazo mudou antes do clique; fechei o menu sem clicar em nada.'));
    }
    // O único clique num item de menu. Depois dele, nenhum Escape (o menu some sozinho).
    const hiddenAtClick = page.isHidden();
    const unfocusedAtClick = !focused();
    await page.click(target.el, pace);
    const name = row.item.name;
    const index = row.index;
    const verifyMs = left(MENU_PACE.verifyWaitMs);
    const ok = await waitFor(() => {
      // Na pesquisa, só as linhas de conversa dos resultados (as mensagens achadas também têm o nome da conversa).
      const hits = (found.viaSearch && page.search ? page.search.results() : page.rows()).filter((r) => sameChatName(r.item.name, name) && (index === null || r.index === index));
      return hits.length === 1 && !isUnread(hits[0]!.item) ? hits[0]! : null;
    }, verifyMs, pace);
    await waitFor(() => (page.isConnected(menu) ? null : true), left(MENU_PACE.closeWaitMs), pace);
    if (ok === null) {
      // Aba em segundo plano: a lista só se redesenha com a aba na frente. O clique foi feito; nunca clica de novo.
      if (hiddenAtClick || page.isHidden()) return finish(done(false, 'hidden'));
      // Aba visível, janela sem foco: o WhatsApp só aplica "Marcar como lida" quando a janela recebe o foco. Nunca clica de novo.
      if (unfocusedAtClick || !focused()) return finish(done(false, 'unfocused'));
      return finish(fail(ErrorCode.MARK_READ_FAILED, 'Cliquei em "Marcar como lida", mas a linha não ficou lida em ' + (verifyMs / 1000).toFixed(1) + ' s.'));
    }
    // Na pesquisa a linha vem sem index (A2): fica o index que já tínhamos.
    row = { ...ok, index: row.index };
    return finish(done(false));
  } catch (e) {
    // Exceção no meio: a pesquisa que a busca usou não pode ficar com o nosso texto.
    await found.clearSearch().catch(() => null);
    throw e;
  }
}

/** Resposta do content script ao mark_read (só da bridge, teste manual). Uma operação por aba de cada vez (BUSY). */
export async function answerMarkRead(doc: Document, rawParams: unknown, pace: Pace = realPace, editor?: SearchEditor): Promise<MarkReadResult | Failure> {
  const parsed = markReadParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para mark_read.');
  return exclusive(async () => {
    // Sessão 4.5: a preparação da lista e só depois a página (a lista e o scroller); o tempo dela sai do prazo e do orçamento.
    const ready = await preparedPage(doc, pace, editor, () => domMarkUnreadPage(doc, editor), 'A lista de conversas não está na página.');
    if ('ok' in ready) return ready;
    const s = ready.spentMs;
    return markRead(ready.page, pace, s > 0 ? { ...parsed.data, deadlineMs: MARK_UNREAD_DEADLINE_MS - s, budgetMs: Math.max(0, MARK_UNREAD_BUDGET_MS - s) } : parsed.data);
  });
}
