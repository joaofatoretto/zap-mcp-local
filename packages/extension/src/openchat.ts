// Abre uma conversa da lista como uma pessoa: acha a linha (entre as montadas; sem index, pela pesquisa da lista, sessão 1.6; com
// index, rolando a lista em ritmo humano), confere se ela não tem não lidas, põe a linha na tela, para um instante e clica no meio
// dela. Só digita na caixa de pesquisa (search.ts, que sempre a limpa no fim); nunca na caixa de texto, e nunca clica em outra coisa.
import { ErrorCode, OPEN_CHAT_BUDGET_MS, OPEN_CHAT_DEADLINE_MS, OPEN_CHAT_WAIT_MS, openChatParamsSchema } from '@zap/shared';
import type { OpenChatResult, ProtocolError } from '@zap/shared';
import { SCAN_STEP_WORST_MS, between, cleanText, domChatListView, isUnread, readChatRow, realPace, scanChatList } from './chatlist';
import type { ChatListView, ChatRow, Pace } from './chatlist';
import { exclusive } from './lock';
import { CLICK_PACE, humanClick } from './pointer';
import { SEARCH_TYPE_PACE, clearSearch, domSearchPage, execCommandEditor, searchQuery, splitGraphemes, typeInSearch, waitSearchResults } from './search';
import type { SearchEditor, SearchPage } from './search';
import {
  CHAT_LIST_SELECTORS, CONVERSATION_SELECTORS, SEARCH_CHATS_SECTION_LABELS, SEARCH_MESSAGES_SECTION_LABELS, SEARCH_RESULT_SELECTORS, queryAllFirst,
  queryFirst,
} from './selectors';

// O clique de pessoa mora no pointer.ts (a pesquisa também clica); continua exportado daqui para quem já o importa.
export { CLICK_PACE, humanClick } from './pointer';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Sem maiúsculas, sem acentos e sem caracteres invisíveis: segunda chance de casar o nome. */
export function foldName(s: string): string {
  return cleanText(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Uma linha montada da lista, com o que for preciso para clicar nela (no DOM, o elemento). */
export interface ChatRowHandle<E = unknown> extends ChatRow {
  el: E;
}

/** O que o open_chat precisa da página. Fácil de imitar nos testes. */
export interface OpenChatPage<E = unknown> {
  /** A lista, para rolar. */
  list: ChatListView;
  /** Linhas montadas agora, de cima para baixo. */
  rows(): ChatRowHandle<E>[];
  /** Relê uma linha logo antes do clique (null se ela saiu da página ou foi reciclada). */
  reread(row: ChatRowHandle<E>): ChatRow | null;
  /** Título da conversa aberta (cabeçalho), ou null. */
  headerTitle(): string | null;
  isHidden(): boolean;
  /** Põe a linha inteira na tela, se preciso (rolando a lista o mínimo). Devolve se rolou. */
  bringIntoView(row: ChatRowHandle<E>): boolean;
  /** Clique de pessoa no meio da linha (ponteiro entra, mexe, aperta, solta). false se não achou onde clicar. */
  click(row: ChatRowHandle<E>, pace: Pace): Promise<boolean>;
  /** Espera a conversa aberta ter este título e a área de mensagens; devolve o título, ou null no fim do prazo. */
  waitOpen(matches: (title: string) => boolean, timeoutMs: number, pace: Pace): Promise<string | null>;
  /** A pesquisa da lista (sessão 1.6). Sem ela (páginas de teste antigas, ou sem execCommand), a busca sem index rola a lista. */
  search?: ChatSearchAccess<E>;
}

export interface OpenChatOptions {
  name: string;
  index?: number | undefined;
  allowUnread: boolean;
  budgetMs?: number;
  waitMs?: number;
  /** Prazo do open_chat inteiro, contado do começo (padrão OPEN_CHAT_DEADLINE_MS). */
  deadlineMs?: number;
}

/** Abaixo disto de prazo restante, não clica: a conversa não teria tempo de carregar antes do timeout da bridge. */
export const MIN_WAIT_AFTER_CLICK_MS = 1_500;

/** Escolhe a conversa entre as que casaram: index desempata; sem index, mais de uma é ambíguo. */
export function pickChat<E>(
  candidates: ChatRowHandle<E>[],
  index: number | undefined,
): { row: ChatRowHandle<E> } | { ambiguous: (number | null)[] } | null {
  if (candidates.length === 0) return null;
  if (index !== undefined) {
    const hit = candidates.find((c) => c.index === index);
    if (hit) return { row: hit };
  }
  // Sem index (ou o index não bate: a lista mudou desde o list_chats): só vale se o nome for único.
  return candidates.length === 1 ? { row: candidates[0]! } : { ambiguous: candidates.map((c) => c.index) };
}

/**
 * Acesso à pesquisa da lista de conversas (sessão 1.6), para achar conversas além das linhas que a lista monta.
 * Confirmado na sonda ao vivo de 2026-12-19: os resultados saem no mesmo grid da lista, em seções (veja searchChatResults); o N do
 * list-item-N deles é a posição nos resultados, então eles vêm sempre com index null e nunca casam com o index pedido.
 */
export interface ChatSearchAccess<E = unknown> {
  /** A caixa de pesquisa (digitar, conferir, limpar). */
  box: SearchPage;
  /** Linhas de CONVERSA dos resultados (sem contatos nem mensagens, quando der para separar), com index null (A2). */
  results(): ChatRowHandle<E>[];
}

/** Orçamento da busca pela pesquisa (ms), dentro dos 25 s do open_chat e do mark_unread. */
export const FIND_SEARCH = {
  /** Digitar o nome (até 40 grafemas no ritmo de SEARCH_TYPE_PACE; nenhum grafema começa depois disto). */
  typeBudgetMs: 8_000,
  /** Esperar os resultados (na sonda, assentam 0,5 a 0,9 s depois da digitação). */
  resultsWaitMs: 3_000,
  /** Pausa antes da segunda tentativa de digitar, quando o foco saiu da caixa (o WhatsApp o pôs na caixa de texto da conversa). */
  retryPauseMs: 1_500,
  /** Depois de esvaziar a caixa, esperar a lista voltar. */
  clearWaitMs: 1_000,
  /** O que o fluxo guarda do prazo para a limpeza no fim (o clique na caixa, o delete e a espera da lista). */
  clearReserveMs: 1_500,
} as const;

/** O que a busca de uma linha precisa da página (o open_chat, o mark_unread e o mark_read usam a mesma). */
export type FindChatRowPage<E> = Pick<OpenChatPage<E>, 'list' | 'rows' | 'isHidden' | 'search'>;

export interface FindChatRowOptions {
  name: string;
  index?: number | undefined;
  /** Tempo máximo rolando a lista (sem começar passo que passe dele). */
  budgetMs: number;
}

/** Linha achada, e como desfazer o que a busca mexeu (a rolagem da lista, a pesquisa). */
export interface FoundChatRow<E> {
  row: ChatRowHandle<E>;
  /** Para as falhas: limpa a pesquisa (se a busca usou) e devolve a rolagem da lista para onde estava (se a busca rolou). */
  restore: () => Promise<void>;
  /**
   * Só limpa a pesquisa, se a busca usou (sem mexer na rolagem): o fim de todo fluxo que achou a linha pela pesquisa, também no
   * sucesso. Pode ser chamada mais de uma vez (só a primeira faz algo).
   */
  clearSearch: () => Promise<void>;
  /** A linha veio da pesquisa (a caixa tem o nosso texto até o clearSearch). */
  viaSearch?: true;
}

const noop = async (): Promise<void> => {};

/**
 * Acha a linha pela pesquisa da lista (sem index): digita o nome, espera os resultados e fica com os de nome exato (na falta, sem
 * maiúsculas/acentos): nenhum, CHAT_NOT_FOUND; mais de um, CHAT_AMBIGUOUS (na pesquisa não dá para saber a posição na lista); um, a
 * linha, com a limpeza da pesquisa. Toda falha depois de digitar limpa a pesquisa antes de voltar (também numa exceção).
 * 'unavailable': a caixa não está na página, nada foi tocado (quem chamou rola a lista como antes).
 */
async function findBySearch<E>(search: ChatSearchAccess<E>, pace: Pace, name: string): Promise<FoundChatRow<E> | Failure | 'unavailable'> {
  const target = cleanText(name);
  const folded = foldName(target);
  const query = searchQuery(name);
  if (query === '') return 'unavailable';
  const box = search.box;
  const sigBefore = box.resultsSignature();
  let typedOurs = false;
  let cleared = false;
  const clear = async (): Promise<void> => {
    if (cleared || !typedOurs) return;
    cleared = true;
    const sigDuring = box.resultsSignature();
    const c = await clearSearch(box, pace, { ours: query });
    if (c.empty) await waitSearchResults(box, pace, { before: sigDuring, timeoutMs: FIND_SEARCH.clearWaitMs, stableMs: 300 });
  };
  try {
    const typeDeadline = pace.now() + FIND_SEARCH.typeBudgetMs;
    let typed = await typeInSearch(box, pace, query, { deadlineAt: typeDeadline });
    // Logo depois de uma conversa abrir, o WhatsApp move o foco para a caixa de texto dela (sonda de 2026-12-19): a digitação para na
    // conferência do foco. Uma nova tentativa, depois de ~1,5 s, se a caixa ficou vazia e o prazo da digitação ainda cabe o nome.
    if (!typed.ok && typed.reason === 'focus' && typed.cleanup?.empty === true
      && typeDeadline - pace.now() >= FIND_SEARCH.retryPauseMs + splitGraphemes(query).length * SEARCH_TYPE_PACE.graphemeMs[1]) {
      await pace.sleep(FIND_SEARCH.retryPauseMs);
      typed = await typeInSearch(box, pace, query, { deadlineAt: typeDeadline });
    }
    if (!typed.ok) {
      // A digitação que parou no meio já limpou o que era nosso (a mensagem diz como a caixa ficou).
      if (typed.touched) return fail(typed.error.code, 'Não consegui pesquisar a conversa na lista: ' + typed.error.message);
      if (typed.error.code === ErrorCode.SEARCH_NOT_FOUND) return 'unavailable';
      if (typed.error.code === ErrorCode.SEARCH_NOT_EMPTY) {
        return fail(
          ErrorCode.SEARCH_NOT_EMPTY,
          'A conversa não está entre as linhas montadas da lista e a caixa de pesquisa já tem texto (o usuário pode estar usando): não mexi em nada. ' +
          'Peça ao usuário para limpar a pesquisa, ou use list_chats e passe o index.',
        );
      }
      return fail(typed.error.code, typed.error.message);
    }
    typedOurs = true;
    await waitSearchResults(box, pace, { before: sigBefore, timeoutMs: FIND_SEARCH.resultsWaitMs });
    const rows = search.results();
    const exact = rows.filter((r) => r.item.name === target);
    const candidates = exact.length > 0 ? exact : rows.filter((r) => foldName(r.item.name) === folded);
    if (candidates.length === 0) {
      await clear();
      return fail(ErrorCode.CHAT_NOT_FOUND, 'A pesquisa da lista não achou nenhuma conversa com esse nome (a pesquisa foi limpa).');
    }
    if (candidates.length > 1) {
      await clear();
      return fail(
        ErrorCode.CHAT_AMBIGUOUS,
        candidates.length + ' conversas com esse nome na pesquisa da lista (a pesquisa foi limpa); nela não dá para saber a posição de cada uma. ' +
        'Rode list_chats e passe o index da certa (homônimas além do alcance do list_chats ainda não dá para distinguir).',
      );
    }
    return { row: candidates[0]!, restore: clear, clearSearch: clear, viaSearch: true };
  } catch (e) {
    // Exceção no meio: pode ter digitado; a limpeza só apaga o nosso texto (ou um começo dele).
    typedOurs = true;
    await clear().catch(() => {});
    throw e;
  }
}

/**
 * Acha a linha da conversa `name` (usada pelo open_chat, pelo mark_unread e pelo mark_read). Procura primeiro nas linhas montadas
 * (nome exato e, na falta, sem maiúsculas/acentos; homônimas sem index dão CHAT_AMBIGUOUS). Se não achar e a aba estiver visível:
 * - sem index, usa a pesquisa da lista (sessão 1.6, findBySearch), que alcança qualquer conversa; sem a caixa de pesquisa na página
 *   (ou numa página sem acesso à pesquisa), percorre a lista como antes;
 * - com index (a posição que o list_chats devolve), percorre a lista a partir do topo (como o list_chats) até essa posição ou o
 *   tempo acabar; nunca escolhe outra posição antes de a lista passar dela.
 * Aba escondida: só as linhas montadas (nem rola, nem pesquisa). Em toda falha a pesquisa já foi limpa e a rolagem já voltou.
 */
export async function findChatRow<E>(page: FindChatRowPage<E>, pace: Pace, opts: FindChatRowOptions): Promise<FoundChatRow<E> | Failure> {
  const target = cleanText(opts.name);
  const folded = foldName(target);
  const hidden = page.isHidden();
  // Candidatas vistas até agora (por posição + nome), separando nome exato de nome "dobrado" (sem acento/maiúscula).
  const exact = new Map<string, ChatRowHandle<E>>();
  const loose = new Map<string, ChatRowHandle<E>>();
  const seen = new Set<string>();
  let maxIndex = -1;
  const take = (): number => {
    let fresh = 0;
    for (const row of page.rows()) {
      const key = String(row.index ?? '') + '|' + row.item.name;
      if (row.index !== null && row.index > maxIndex) maxIndex = row.index;
      // Sempre guarda a versão mais recente da linha (o elemento montado agora).
      if (row.item.name === target) exact.set(key, row);
      else if (foldName(row.item.name) === folded) loose.set(key, row);
      if (!seen.has(key)) {
        seen.add(key);
        fresh++;
      }
    }
    return fresh;
  };
  const candidates = (): ChatRowHandle<E>[] => [...(exact.size > 0 ? exact : loose).values()];
  const done = (): boolean => {
    const c = candidates();
    if (c.length === 0) return false;
    // Com index: continua até ver essa posição (ou passar dela), para não abrir uma homônima de cima por engano.
    return opts.index === undefined || c.some((r) => r.index === opts.index) || maxIndex >= opts.index;
  };

  take();
  if (!done() && !hidden && opts.index === undefined && page.search) {
    const viaSearch = await findBySearch(page.search, pace, opts.name);
    if (viaSearch !== 'unavailable') return viaSearch;
  }
  let restore: () => Promise<void> = noop;
  let stop: string | null = null;
  if (!done() && !hidden) {
    // A busca recomeça do topo: o que foi visto aqui no meio da lista não pode contar como "já visto" (a detecção de lista
    // parada acharia que nada novo aparece ao passar de novo por essas linhas).
    exact.clear();
    loose.clear();
    seen.clear();
    maxIndex = -1;
    const scan = await scanChatList(page.list, pace, {
      budgetMs: opts.budgetMs, reserveMs: SCAN_STEP_WORST_MS, take, seen: () => seen.size, done,
      isHidden: () => page.isHidden(),
    });
    restore = scan.restore;
    stop = scan.stop;
  }

  // Com index, só desiste dele (e cai para o nome único) se a lista passou da posição: parar antes (tempo, aba) não prova nada.
  const reachedIndex = opts.index === undefined || maxIndex >= opts.index || candidates().some((r) => r.index === opts.index);
  const picked = reachedIndex ? pickChat(candidates(), opts.index) : null;
  if (picked === null) {
    await restore();
    if (hidden || stop === 'hidden') {
      return fail(
        ErrorCode.CHAT_NOT_FOUND,
        'Conversa não encontrada entre as ' + seen.size + ' já montadas na lista: a aba do WhatsApp está em segundo plano, então a lista não foi rolada nem pesquisada (a pesquisa precisa da aba visível).',
      );
    }
    const why = stop === 'time' ? ' (parou no tempo máximo)' : stop === 'stalled' ? ' (a lista parou de atualizar ao rolar)' : '';
    if (!reachedIndex) {
      return fail(ErrorCode.CHAT_NOT_FOUND, 'A lista não chegou à posição ' + opts.index + ' (' + seen.size + ' conversas vistas)' + why + '.');
    }
    return fail(ErrorCode.CHAT_NOT_FOUND, 'Nenhuma conversa com esse nome entre as ' + seen.size + ' vistas na lista' + why + '.');
  }
  if ('ambiguous' in picked) {
    await restore();
    const where = picked.ambiguous.map((i) => (i === null ? '?' : String(i))).join(', ');
    return fail(ErrorCode.CHAT_AMBIGUOUS, picked.ambiguous.length + ' conversas com esse nome (index ' + where + '); passe o index da certa.');
  }

  return { row: picked.row, restore, clearSearch: noop };
}

/**
 * Abre a conversa `name`. Acha a linha com findChatRow (montadas; sem index, a pesquisa da lista; com index, a lista rolada do
 * topo). Antes de clicar, relê a linha: com não lidas e sem allowUnread, devolve CHAT_UNREAD e não clica (vale igual para uma linha
 * dos resultados da pesquisa). Aba escondida: só as linhas montadas, sem rolar nem pesquisar. Se a linha veio da pesquisa, a
 * pesquisa é limpa no fim, sempre: nas falhas antes de voltar, e depois do clique e da espera (também quando a espera acaba sem a
 * conversa abrir, ou numa exceção).
 */
export async function openChat<E>(page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions): Promise<OpenChatResult | Failure> {
  // Pior caso, aba visível. Pela lista (com index, ou sem a caixa de pesquisa): busca até OPEN_CHAT_BUDGET_MS (15 s, sem começar
  // passo que passe disso), volta da rolagem 0,6 s, ajuste 0,6 s + olhar 0,52 s + clique 0,14 s, e a espera limitada ao que sobra do
  // prazo de 25 s. Pela pesquisa: clique na caixa 0,14 s + pausa 0,4 s + digitação até FIND_SEARCH.typeBudgetMs (8 s, nenhum grafema
  // depois disso) + resultados até 3 s, ajuste 0,6 s + olhar 0,52 s + clique 0,14 s (~13 s), a espera cortada ao prazo menos
  // FIND_SEARCH.clearReserveMs (1,5 s), e a limpeza (clique na caixa 0,14 s + delete + até 1 s esperando a lista voltar) dentro dessa
  // reserva. Nos dois casos termina em ~25 s, abaixo dos 30 s da bridge. Aba escondida: o Chrome estica os timers (1 s cada, ou
  // mais), então não há pausas de olhar.
  const t0 = pace.now();
  let deadline = t0 + (opts.deadlineMs ?? OPEN_CHAT_DEADLINE_MS);
  const target = cleanText(opts.name);
  const folded = foldName(target);
  const hidden = page.isHidden();
  const titleMatches = (title: string): boolean => cleanText(title) === target || foldName(title) === folded;

  // Atalho "já aberta" só com o nome exato e sem index: com homônimas, o cabeçalho não diz qual delas está aberta. Se as linhas
  // montadas mostram duas ou mais com esse nome, é ambíguo (nunca diz que "a" conversa já está aberta).
  const current = page.headerTitle();
  if (current !== null && cleanText(current) === target && opts.index === undefined) {
    // Nada é clicado nem rolado: só olha as linhas montadas. Se as linhas montadas mostram duas ou mais com esse nome, é ambíguo
    // (nunca diz que "a" conversa já está aberta). Se exatamente uma tem o nome exato e mostra não lida (contagem ou bolinha),
    // avisa (unreadRow): quem lê ou digita nesta conversa devolve a marca no fim. A linha fora da tela: nada a dizer.
    const same = page.rows().filter((r) => cleanText(r.item.name) === target);
    if (same.length > 1) {
      const where = same.map((r) => (r.index === null ? '?' : String(r.index))).join(', ');
      return fail(ErrorCode.CHAT_AMBIGUOUS, same.length + ' conversas com esse nome (index ' + where + '); passe o index da certa.');
    }
    const unreadRow = same.length === 1 && isUnread(same[0]!.item);
    return {
      name: cleanText(current), opened: false,
      ...(hidden ? { tabHidden: true as const } : {}),
      ...(unreadRow ? { unreadRow: true as const } : {}),
    };
  }

  const found = await findChatRow(page, pace, { name: opts.name, index: opts.index, budgetMs: opts.budgetMs ?? OPEN_CHAT_BUDGET_MS });
  if ('ok' in found) return found;
  // A limpeza da pesquisa tem a sua reserva no fim do prazo.
  if (found.viaSearch) deadline -= FIND_SEARCH.clearReserveMs;
  try {
    return await clickFound(page, pace, opts, found, deadline, { hidden, titleMatches });
  } finally {
    await found.clearSearch();
  }
}

/** O resto do open_chat depois de achar a linha (as conferências, o clique e a espera). */
async function clickFound<E>(
  page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions, found: FoundChatRow<E>, deadline: number,
  ctx: { hidden: boolean; titleMatches: (title: string) => boolean },
): Promise<OpenChatResult | Failure> {
  const restore = found.restore;
  let row = found.row;
  // Primeira conferência (a da leitura da lista ou dos resultados): não lida sem autorização nunca chega a ser clicada.
  if (isUnread(row.item) && !opts.allowUnread) {
    await restore();
    return unreadFailure();
  }
  // A aba pode ter ido para segundo plano durante a busca: confere de novo antes de cada pausa.
  if (!page.isHidden() && page.bringIntoView(row)) await pace.sleep(between(pace, CLICK_PACE.settleMs));
  if (!page.isHidden()) await pace.sleep(between(pace, CLICK_PACE.hoverMs));
  // Segunda conferência, logo antes do clique: pode ter chegado mensagem nova durante a busca, ou a linha mudou de lugar.
  const fresh = page.reread(row);
  if (fresh === null || fresh.item.name !== row.item.name || (fresh.index !== null && row.index !== null && fresh.index !== row.index)) {
    await restore();
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'A linha da conversa mudou de lugar antes do clique; tente de novo.');
  }
  row = { ...row, item: fresh.item };
  const wasUnread = isUnread(row.item);
  if (wasUnread && !opts.allowUnread) {
    await restore();
    return unreadFailure();
  }
  if (deadline - pace.now() < MIN_WAIT_AFTER_CLICK_MS) {
    await restore();
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'O tempo acabou antes do clique (a busca demorou); nada foi clicado. Tente de novo.');
  }
  if (!(await page.click(row, pace))) {
    await restore();
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'Não achei onde clicar na linha da conversa.');
  }
  // A espera nunca passa do prazo do open_chat inteiro (menos a reserva da limpeza da pesquisa, se ela foi usada).
  const waitMs = Math.max(0, Math.min(opts.waitMs ?? OPEN_CHAT_WAIT_MS, deadline - pace.now()));
  const rowName = row.item.name;
  const opened = await page.waitOpen((t) => ctx.titleMatches(t) || cleanText(t) === rowName, waitMs, pace);
  if (opened === null) {
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'Cliquei na conversa, mas ela não carregou em ' + (waitMs / 1000).toFixed(1) + ' s.');
  }
  return {
    name: cleanText(opened), opened: true,
    ...(wasUnread ? { wasUnread: true as const } : {}),
    ...(ctx.hidden || page.isHidden() ? { tabHidden: true as const } : {}),
  };
}

function unreadFailure(): Failure {
  return fail(
    ErrorCode.CHAT_UNREAD,
    'A conversa tem mensagens não lidas: abrir marcaria como lidas, então ela não foi aberta. Só abra com allowUnread se o usuário autorizou explicitamente.',
  );
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/** Linhas montadas da lista, com o elemento, na ordem da tela (mesma regra do readVisibleChats). */
function mountedRows(doc: Document): ChatRowHandle<Element>[] {
  return queryAllFirst(doc, CHAT_LIST_SELECTORS.row)
    .map((el, domOrder) => ({ el, domOrder, top: el.getBoundingClientRect().top, read: readChatRow(el) }))
    .filter((r): r is typeof r & { read: ChatRow } => r.read !== null)
    .sort((a, b) => a.top - b.top || (a.read.index ?? a.domOrder) - (b.read.index ?? b.domOrder))
    .map((r) => ({ ...r.read, el: r.el }));
}

/** Título do cabeçalho da conversa aberta, ou null. */
export function readHeaderTitle(doc: ParentNode): string | null {
  const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
  const el = root ? queryFirst(root, CONVERSATION_SELECTORS.headerTitle) : null;
  if (!el) return null;
  const t = cleanText(el.getAttribute('title') || el.textContent || '');
  return t === '' ? null : t;
}

/**
 * As linhas de CONVERSA dos resultados da pesquisa (sonda ao vivo de 2026-12-19): no mesmo grid da lista, em seções com uma linha de
 * cabeçalho (h2: "Conversas", "Mensagens", talvez "Contatos"). Só contam as linhas legíveis da seção "Conversas"; sem nenhum
 * cabeçalho visto ainda, valem as que têm onde clicar (cell-frame-container ou message-yourself-row), nunca depois de "Mensagens".
 * O index sai null: o N delas é a posição nos resultados, nunca a da lista.
 */
function searchChatResults(doc: Document): ChatRowHandle<Element>[] {
  const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row)
    .map((el, domOrder) => ({ el, domOrder, top: el.getBoundingClientRect().top }))
    .sort((a, b) => a.top - b.top || a.domOrder - b.domOrder);
  const out: ChatRowHandle<Element>[] = [];
  let section: 'chats' | 'messages' | 'other' | null = null;
  for (const { el } of rows) {
    const head = queryFirst(el, SEARCH_RESULT_SELECTORS.sectionHeader);
    if (head) {
      const label = cleanText(head.textContent ?? '');
      section = SEARCH_CHATS_SECTION_LABELS.has(label) ? 'chats' : SEARCH_MESSAGES_SECTION_LABELS.has(label) ? 'messages' : 'other';
      continue;
    }
    if (section !== null && section !== 'chats') continue;
    const read = readChatRow(el);
    if (read === null) continue;
    if (section === null && !queryFirst(el, SEARCH_RESULT_SELECTORS.chatTarget)) continue;
    const { index: _index, ...item } = read.item;
    out.push({ index: null, item, el });
  }
  return out;
}

/**
 * A pesquisa de verdade (sessão 1.6). null se não houver como digitar: sem editor e sem document.execCommand (o jsdom não tem); aí a
 * busca sem index rola a lista como antes.
 */
function domChatSearch(doc: Document, editor?: SearchEditor): ChatSearchAccess<Element> | undefined {
  const ed = editor ?? (typeof (doc as { execCommand?: unknown }).execCommand === 'function' ? execCommandEditor(doc) : null);
  if (ed === null) return undefined;
  return {
    box: domSearchPage(doc, ed),
    // A2: o data-chatlist-index dos resultados não é a posição na lista; sai como null (nunca casa com o index pedido).
    results: () => searchChatResults(doc),
  };
}

/** A página de verdade. null se a lista de conversas não estiver na página. editor: os comandos de edição da pesquisa (testes). */
export function domOpenChatPage(doc: Document, editor?: SearchEditor): OpenChatPage<Element> | null {
  const list = domChatListView(doc);
  const scroller = queryFirst(doc, CHAT_LIST_SELECTORS.scroller);
  if (!list || !scroller) return null;
  const search = domChatSearch(doc, editor);
  return {
    ...(search ? { search } : {}),
    list,
    rows: () => mountedRows(doc),
    reread: (row) => (row.el.isConnected ? readChatRow(row.el) : null),
    headerTitle: () => readHeaderTitle(doc),
    isHidden: () => doc.visibilityState === 'hidden',
    bringIntoView(row) {
      const r = row.el.getBoundingClientRect();
      const s = scroller.getBoundingClientRect();
      if (r.height === 0 || s.height === 0) return false;
      const margin = 8;
      let delta = 0;
      if (r.top < s.top) delta = r.top - s.top - margin;
      else if (r.bottom > s.bottom) delta = r.bottom - s.bottom + margin;
      if (delta === 0) return false;
      list.setTop(list.getTop() + delta);
      return true;
    },
    async click(row, pace) {
      const target = queryFirst(row.el, CHAT_LIST_SELECTORS.rowClickTarget);
      if (!target) return false;
      await humanClick(target, pace);
      return true;
    },
    waitOpen: (matches, timeoutMs, pace) => waitForOpen(doc, matches, timeoutMs, pace),
  };
}

/**
 * Espera o cabeçalho trazer o título certo e a área de mensagens existir (e extra(), se veio, ser verdade: o open_contact exige o
 * painel fechado e o cabeçalho redesenhado). Um MutationObserver resolve assim que a página muda (os timers de aba escondida ficam
 * lentos, o observer não); o pace confere de tempos em tempos e marca o prazo.
 */
export function waitForOpen(
  doc: Document, matches: (t: string) => boolean, timeoutMs: number, pace: Pace, extra?: () => boolean,
): Promise<string | null> {
  const ready = (): string | null => {
    const title = readHeaderTitle(doc);
    return title !== null && matches(title) && queryFirst(doc, CONVERSATION_SELECTORS.messages) && (extra?.() ?? true) ? title : null;
  };
  return new Promise((resolve) => {
    let finished = false;
    let observer: MutationObserver | null = null;
    const finish = (v: string | null): void => {
      if (finished) return;
      finished = true;
      observer?.disconnect();
      resolve(v);
    };
    const MO = doc.defaultView?.MutationObserver;
    if (MO) {
      observer = new MO(() => {
        const t = ready();
        if (t !== null) finish(t);
      });
      observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true, characterData: true });
    }
    const t0 = pace.now();
    void (async () => {
      while (!finished) {
        const t = ready();
        if (t !== null) return finish(t);
        if (pace.now() - t0 >= timeoutMs) return finish(null);
        await pace.sleep(150);
      }
    })();
  });
}

/** Resposta do content script ao open_chat. Uma operação por aba de cada vez (BUSY). */
export async function answerOpenChat(doc: Document, rawParams: unknown, pace: Pace = realPace, editor?: SearchEditor): Promise<OpenChatResult | Failure> {
  const parsed = openChatParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_chat.');
  const page = domOpenChatPage(doc, editor);
  if (!page) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, 'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).');
  return exclusive(() => openChat(page, pace, parsed.data));
}
