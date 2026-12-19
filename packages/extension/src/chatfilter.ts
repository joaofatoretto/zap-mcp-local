// Filtro "Não lidas" da lista de conversas (sessão 1.5): liga o filtro como uma pessoa (um clique), percorre a lista filtrada e, no fim,
// sempre volta ao filtro que estava (em geral "Tudo"), também em erro. Clicar num filtro não abre conversa nem marca nada como lido.
// Só lê o DOM e clica nos botões de filtro; nunca toca numa linha da lista.
import { ErrorCode, LIST_CHATS_FILTERED_BUDGET_MS, LIST_FILTER_WAIT_MS, REQUEST_TIMEOUT_MS, listChatsParamsSchema } from '@zap/shared';
import type { ChatListItem, ListChatsParams, ListChatsResult, ProtocolError } from '@zap/shared';
import { HUMAN_PACE, SCAN_STEP_WORST_MS, answerListChats, between, cleanText, collectChats, domChatListView, isUnread, readChatTotal, readVisibleChats, realPace } from './chatlist';
import type { ChatListView, ChatRow, Pace } from './chatlist';
import { exclusive } from './lock';
import { CLICK_PACE, humanClick } from './openchat';
import { ALL_FILTER_LABELS, CHAT_FILTER_SELECTORS, UNREAD_FILTER_LABELS, queryAllFirst, queryFirst } from './selectors';

/** Um botão de filtro como a pessoa o vê: o rótulo e se está ligado. */
export interface FilterChip<E = unknown> {
  el: E;
  label: string;
  pressed: boolean;
}

/** O que o filtro precisa da página (fácil de imitar nos testes). */
export interface FilterPage<E = unknown> {
  /** Os filtros visíveis da fileira, na ordem (sem as cópias escondidas); [] sem a fileira. */
  chips(): FilterChip<E>[];
  click(el: E): Promise<void>;
  /** Linhas montadas da lista agora. */
  rows(): ChatRow[];
  /** Total de conversas da lista mostrada agora (aria-rowcount), ou null. */
  total(): number | null;
}

/** O filtro ligado agora e o "Não lidas"; null quando não dá para saber (sem o "Não lidas", ou nenhum ou mais de um filtro ligado). */
export interface FilterState<E = unknown> {
  active: FilterChip<E>;
  /** Posição do filtro ligado na fileira (para achá-lo de novo com o mesmo rótulo). */
  activeIndex: number;
  unread: FilterChip<E>;
}

export function readFilterState<E>(chips: FilterChip<E>[]): FilterState<E> | null {
  const unread = chips.find((c) => UNREAD_FILTER_LABELS.has(c.label));
  const pressed = chips.filter((c) => c.pressed);
  if (!unread || pressed.length !== 1) return null;
  return { active: pressed[0]!, activeIndex: chips.indexOf(pressed[0]!), unread };
}

/** Esperas do filtro (ms). */
export const FILTER_PACE = {
  /** Antes do clique, como quem leva o ponteiro até o filtro. */
  beforeClickMs: [250, 700],
  /** Intervalo entre as conferências depois do clique. */
  pollMs: 150,
  /** Lista filtrada vazia: o filtro ligado e nenhuma linha por tantas conferências seguidas. */
  emptyPolls: 4,
  /** Depois de a lista mudar, uma pausa curta antes de ler, como quem passa o olho. */
  settleMs: [250, 500],
} as const;

const signature = (rows: ChatRow[]): string => rows.map((r) => String(r.index) + ':' + r.item.name).join('|');

/**
 * Espera o filtro de rótulo `label` aparecer ligado e, com `before` (o "Não lidas"; a lista de antes do clique), a lista filtrada
 * desenhada: a lista mudou desde antes do clique (o total, aria-rowcount; sem total, as linhas montadas) e as linhas montadas são todas
 * não lidas e iguais (linhas e total) em duas conferências seguidas, ou nenhuma linha por algumas conferências (lista filtrada vazia).
 * Até LIST_FILTER_WAIT_MS. Só "todas não lidas" não basta: se o topo da lista inteira já é todo não lido, isso vale antes de o filtro
 * aplicar. Só "as linhas mudaram" também não: o WhatsApp pode voltar a rolagem ao topo antes de trocar as linhas. Por isso a mudança
 * é medida pelo total, que só muda quando a lista filtrada é desenhada; com todas as conversas não lidas (total igual nas duas), a
 * espera acaba no prazo e a leitura cai para a lista inteira (not_applied), que nesse caso é a mesma.
 */
async function waitFilter<E>(
  page: FilterPage<E>,
  pace: Pace,
  label: string,
  before: { sig: string; total: number | null } | null,
): Promise<'ok' | 'pressed_only' | 'no'> {
  const t0 = pace.now();
  let empty = 0;
  let last: string | null = null;
  let pressedSeen = false;
  for (;;) {
    const chip = page.chips().find((c) => c.label === label);
    if (chip?.pressed) {
      pressedSeen = true;
      if (before === null) return 'ok';
      const rows = page.rows();
      empty = rows.length === 0 ? empty + 1 : 0;
      if (empty >= FILTER_PACE.emptyPolls) return 'ok';
      const total = page.total();
      const changed = total !== null && before.total !== null ? total !== before.total : signature(rows) !== before.sig;
      const sig = changed && rows.length > 0 && rows.every((r) => isUnread(r.item)) ? signature(rows) + '#' + String(total) : null;
      if (sig !== null && sig === last) return 'ok';
      last = sig;
    }
    if (pace.now() - t0 >= LIST_FILTER_WAIT_MS) return pressedSeen ? 'pressed_only' : 'no';
    await pace.sleep(FILTER_PACE.pollMs);
  }
}

/** Clica no filtro de rótulo `label` (na posição `index`, se o rótulo se repetir) e espera ele ligar; uma segunda tentativa se não ligar. */
async function switchBack<E>(page: FilterPage<E>, pace: Pace, label: string, index: number): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const chips = page.chips();
    const same = chips.filter((c) => c.label === label);
    const chip = same.length === 1 ? same[0] : chips[index]?.label === label ? chips[index] : undefined;
    if (!chip) return false;
    if (chip.pressed) return true;
    await pace.sleep(between(pace, FILTER_PACE.beforeClickMs));
    await page.click(chip.el);
    if ((await waitFilter(page, pace, label, null)) === 'ok') return true;
  }
  return false;
}

/**
 * Pior caso da volta ao filtro de antes, no finally: duas tentativas (pausa antes do clique, o clique e a espera inteira) ou uma que
 * pega e a espera de a lista de antes ser desenhada, mais a pausa antes de voltar a rolagem.
 */
export const FILTER_RESTORE_WORST_MS =
  2 * (FILTER_PACE.beforeClickMs[1] + CLICK_PACE.pressMs[1] + LIST_FILTER_WAIT_MS + FILTER_PACE.pollMs) + HUMAN_PACE.restorePauseMs[1];
/** Prazo de uma chamada do list_chats com o filtro, com folga para a ida e a volta pela bridge (REQUEST_TIMEOUT_MS, 30 s). */
export const FILTERED_CALL_DEADLINE_MS = REQUEST_TIMEOUT_MS - 1_500;

export interface FilteredOutcome {
  result: ListChatsResult;
}

/**
 * list_chats com o filtro "Não lidas": lê o filtro ligado; liga o "Não lidas" (se já estava ligado, não clica); percorre a lista
 * filtrada (só não lidas, sem index, que na lista filtrada não vale para o open_chat) e volta ao filtro de antes no `finally`. Se o
 * filtro não existe ou não dá para saber qual está ligado, nada é clicado e lê a lista inteira (filterFallback: missing). Se o clique
 * não muda a lista no tempo de espera (aba em segundo plano?), desfaz o que tiver mudado e lê a lista inteira (not_applied).
 */
export async function collectWithUnreadFilter<E>(
  view: ChatListView,
  page: FilterPage<E>,
  pace: Pace,
  opts: { limit: number; debug?: boolean; isHidden: () => boolean; budgetMs?: number; startIndex?: number },
): Promise<ListChatsResult> {
  const callStart = pace.now();
  // Orçamento da rolagem depois de um clique no filtro: o menor entre o pedido (LIST_CHATS_FILTERED_BUDGET_MS) e o que ainda cabe no
  // prazo da chamada, já descontados o passo mais longo que a rolagem pode começar no fim, a volta da rolagem e a volta ao filtro de
  // antes no finally (FILTER_RESTORE_WORST_MS). Assim nenhum caminho passa dos 30 s da bridge.
  const scanBudget = (): number => Math.max(0, Math.min(
    opts.budgetMs ?? LIST_CHATS_FILTERED_BUDGET_MS,
    FILTERED_CALL_DEADLINE_MS - (pace.now() - callStart) - SCAN_STEP_WORST_MS - HUMAN_PACE.restorePauseMs[1] - FILTER_RESTORE_WORST_MS,
  ));
  const chips = page.chips();
  // O recuo lê a lista do filtro que estava ligado (é a ele que a volta leva): se não é o "Tudo", ou não dá para saber, a leitura não
  // vale como a lista inteira (otherFilter). Sem a fileira de filtros, a lista é a inteira.
  const pressed = chips.filter((c) => c.pressed);
  const otherFilter = chips.length > 0 && !(pressed.length === 1 && ALL_FILTER_LABELS.has(pressed[0]!.label));
  // Recuo para a lista do filtro de antes. Depois de um clique que não pegou (not_applied), com o orçamento que sobrou: as esperas do
  // filtro já gastaram parte dos 30 s da bridge.
  const plain = (fallback: 'missing' | 'not_applied'): Promise<ListChatsResult> =>
    collectChats(view, pace, {
      unreadOnly: true, limit: opts.limit, ...(opts.debug ? { debug: true } : {}), isHidden: opts.isHidden,
      ...(fallback === 'not_applied' ? { budgetMs: scanBudget() } : {}),
    }).then((r) => ({ ...r, filterFallback: fallback, ...(otherFilter ? { otherFilter: true as const } : {}) }));
  const state = readFilterState(chips);
  if (!state) return plain('missing');
  if (state.active === state.unread) {
    // O usuário já estava no "Não lidas": nada a clicar nem a desfazer.
    return filtered(await collectChats(view, pace, scanOpts(opts)));
  }
  const prev = { label: state.active.label, index: state.activeIndex };
  const startTop = view.getTop();
  const startTotal = view.total();
  let switched = false;
  let restoreFailed = false;
  let result: ListChatsResult;
  try {
    const before = { sig: signature(page.rows()), total: page.total() };
    await pace.sleep(between(pace, FILTER_PACE.beforeClickMs));
    switched = true; // a partir do clique, o finally confere e volta (mesmo que o clique não tenha pegado: switchBack não clica se já estiver lá)
    await page.click(state.unread.el);
    const applied = await waitFilter(page, pace, state.unread.label, before);
    if (applied !== 'ok') {
      // Não ficou pela metade: se o filtro ligou mas a lista não mudou, desliga antes de ler a lista inteira.
      await switchBack(page, pace, prev.label, prev.index);
      result = await plain('not_applied');
      // O clique pode pegar atrasado (aba em segundo plano): o finally confere de novo e só clica se o "Não lidas" estiver ligado.
    } else {
      await pace.sleep(between(pace, FILTER_PACE.settleMs));
      result = filtered(await collectChats(view, pace, scanOpts({ ...opts, budgetMs: scanBudget() })));
    }
  } finally {
    if (switched) {
      // A conferência final é a que vale: volta ao filtro de antes se ele não estiver ligado (sem clicar se já estiver).
      restoreFailed = !(await switchBack(page, pace, prev.label, prev.index));
      if (!restoreFailed && startTotal !== null && !opts.isHidden()) {
        // Espera a lista de antes voltar a ser desenhada (o total volta a ser o de antes), para a próxima operação (outra passagem da
        // triagem, um open_chat) não ler a lista filtrada como se fosse a inteira; aí a rolagem volta para onde estava.
        // A espera nunca passa do prazo da chamada (a segunda tentativa da volta pode ter comido a reserva dela).
        const waitUntil = Math.min(pace.now() + LIST_FILTER_WAIT_MS, callStart + FILTERED_CALL_DEADLINE_MS - HUMAN_PACE.restorePauseMs[1]);
        while (view.total() !== startTotal && pace.now() + FILTER_PACE.pollMs <= waitUntil) await pace.sleep(FILTER_PACE.pollMs);
        if (startTop > 0 && view.total() === startTotal) {
          await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
          view.setTop(startTop);
        }
      }
    }
  }
  return restoreFailed ? { ...result, filterRestoreFailed: true } : result;
}

function scanOpts(opts: { limit: number; debug?: boolean; isHidden: () => boolean; budgetMs?: number; startIndex?: number }) {
  return {
    unreadOnly: true,
    limit: opts.limit,
    ...(opts.startIndex ? { startIndex: opts.startIndex } : {}),
    budgetMs: opts.budgetMs ?? LIST_CHATS_FILTERED_BUDGET_MS,
    ...(opts.debug ? { debug: true } : {}),
    isHidden: opts.isHidden,
  };
}

/**
 * Resultado da lista filtrada: sem index (a posição na lista filtrada não é a da lista inteira, que o open_chat usa) e sem repetidas
 * (uma linha lida antes de a lista se redesenhar pode aparecer de novo com outra posição).
 */
function filtered(r: ListChatsResult): ListChatsResult {
  const seen = new Set<string>();
  const chats: ChatListItem[] = [];
  for (const { index: _index, ...c } of r.chats) {
    // Os mesmos campos que separam homônimas na chave do cursor da triagem (triageChatKey): remetente, mídia, minha.
    const key = [c.name, c.time, c.preview, c.unread ?? '', c.markedUnread ? 'm' : '', c.sender ?? '', c.media ? 'm' : '', c.fromMe ? 'f' : ''].join('\n');
    if (seen.has(key)) continue;
    seen.add(key);
    chats.push(c);
  }
  return { ...r, chats, filtered: true };
}

/** Os filtros de verdade, na página. */
export function domFilterPage(doc: Document, pace: Pace): FilterPage<Element> {
  return {
    chips() {
      const row = queryFirst(doc, CHAT_FILTER_SELECTORS.row);
      if (!row) return [];
      return queryAllFirst(row, CHAT_FILTER_SELECTORS.button)
        .filter((b) => b.closest(CHAT_FILTER_SELECTORS.hiddenCopy) === null)
        .map((b) => ({ el: b, label: cleanText(queryFirst(b, CHAT_FILTER_SELECTORS.label)?.getAttribute('title') ?? ''), pressed: b.getAttribute('aria-pressed') === 'true' }))
        .filter((c) => c.label !== '');
    },
    click: (el) => humanClick(el, pace),
    rows: () => readVisibleChats(doc),
    total: () => readChatTotal(doc),
  };
}

/**
 * Resposta do content script ao list_chats. Com unreadFilter, usa o filtro "Não lidas" (acima); sem ele, a leitura de sempre
 * (chatlist.ts). Uma operação por aba de cada vez (BUSY), com o filtro ligado e desligado dentro da mesma trava.
 */
export async function answerListChatsWithFilter(
  doc: Document,
  rawParams: unknown,
  pace: Pace = realPace,
): Promise<ListChatsResult | { ok: false; error: ProtocolError }> {
  const parsed = listChatsParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return { ok: false, error: { code: ErrorCode.BAD_REQUEST, message: 'Parâmetros inválidos para list_chats.' } };
  const params: ListChatsParams = parsed.data;
  if (!params.unreadFilter) return answerListChats(doc, rawParams, pace);
  const view = domChatListView(doc);
  if (!view) {
    return { ok: false, error: { code: ErrorCode.CHAT_LIST_NOT_FOUND, message: 'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).' } };
  }
  const isHidden = (): boolean => doc.visibilityState === 'hidden';
  return exclusive(async () => {
    const result = await collectWithUnreadFilter(view, domFilterPage(doc, pace), pace, {
      limit: params.limit, debug: params.debug, isHidden, ...(params.startIndex > 0 ? { startIndex: params.startIndex } : {}),
    });
    if (isHidden() && (result.stop === 'stalled' || result.stop === 'hidden')) result.tabHidden = true;
    return result;
  });
}
