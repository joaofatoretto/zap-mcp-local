// Abre uma conversa da lista como uma pessoa: acha a linha (entre as montadas; sem index, pela pesquisa da lista, sessão 1.6; com
// index, rolando a lista em ritmo humano), confere se ela não tem não lidas, põe a linha na tela, para um instante e clica no meio
// dela. Só digita na caixa de pesquisa (search.ts, que sempre a limpa no fim); nunca na caixa de texto, e nunca clica em outra coisa.
import { ErrorCode, OPEN_CHAT_BUDGET_MS, OPEN_CHAT_DEADLINE_MS, OPEN_CHAT_WAIT_MS, chatNameKey, openChatParamsSchema, sameChatName } from '@zap/shared';
import type { OpenChatResult, ProtocolError } from '@zap/shared';
import { OPEN_MARK_SETTLE, clearOpenMark, markOpenedSettled } from './baseline';
import { SCAN_STEP_WORST_MS, between, cleanText, domChatListView, isUnread, readChatRow, readChatTotal, realPace, scanChatList } from './chatlist';
import type { ChatListView, ChatRow, Pace } from './chatlist';
import { domListPrepPage, prepareChatList, preparedPage } from './listprep';
import type { ListPrepPage } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE, humanClick } from './pointer';
import {
  SEARCH_TYPE_PACE, clearSearch, domSearchPage, execCommandEditor, readSearchText, searchQuery, splitGraphemes, typeInSearch, waitSearchResults,
} from './search';
import type { ClearSearchResult, SearchEditor, SearchPage } from './search';
import {
  CHAT_LIST_SELECTORS, CONVERSATION_SELECTORS, SEARCH_CHATS_SECTION_LABELS, SEARCH_EMPTY_SELECTORS, SEARCH_EMPTY_TEXTS, SEARCH_MESSAGES_SECTION_LABELS,
  SEARCH_RESULT_SELECTORS, SEARCH_SELECTORS, listItemPosition, listRowIndex, plainText, queryAllFirst, queryFirst,
} from './selectors';

// O clique de pessoa mora no pointer.ts (a pesquisa também clica); continua exportado daqui para quem já o importa.
export { CLICK_PACE, humanClick } from './pointer';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/**
 * Sem maiúsculas, sem acentos e sem caracteres invisíveis: segunda chance de casar o nome. Parte da chatNameKey (a comparação
 * estrita, sem os seletores de variação FE0E/FE0F); igual ao foldChatName do shared (um teste compara os dois).
 */
export function foldName(s: string): string {
  return chatNameKey(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Uma linha montada da lista, com o que for preciso para clicar nela (no DOM, o elemento). */
export interface ChatRowHandle<E = unknown> extends ChatRow {
  el: E;
  /**
   * A linha não tem o menu da linha: a conversa consigo mesmo nos resultados da pesquisa (message-yourself-row no lugar do
   * cell-frame-container; sonda de 2026-12-19). O open_chat pode clicar nela; o mark_unread e o mark_read nunca passam o ponteiro
   * nem clicam com o botão direito nela.
   */
  noMenu?: true;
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
  /**
   * O texto da caixa de pesquisa, ou null se ela não está na página (vale também sem acesso à pesquisa). Com texto, o grid mostra os
   * resultados da pesquisa, não a lista: sem `prep`, a busca recusa com SEARCH_NOT_EMPTY antes de ler qualquer linha.
   */
  searchText?(): string | null;
  /**
   * Sessão 4.5: a preparação da lista (listprep.ts) antes de ler qualquer linha: fecha um painel aberto por cima dela pelo botão de
   * voltar dele e apaga o texto da pesquisa da lista. Sem ela (páginas de teste antigas), vale a recusa com SEARCH_NOT_EMPTY.
   */
  prep?: ListPrepPage;
}

export interface OpenChatOptions {
  name: string;
  index?: number | undefined;
  allowUnread: boolean;
  /** Só o aceite do painel (sessão 2.5): abre também uma linha só marcada como não lida (bolinha sem contagem). */
  allowMarked?: boolean | undefined;
  budgetMs?: number;
  waitMs?: number;
  /** Prazo do open_chat inteiro, contado do começo (padrão OPEN_CHAT_DEADLINE_MS). */
  deadlineMs?: number;
  /**
   * Sessão 4.1, só o fluxo de envio: no atalho "já aberta", confere a linha da conversa na lista (verifyOpenRow) em vez de aceitar
   * sem vê-la. Só mais restritivo.
   */
  verifyRow?: boolean | undefined;
  /** Sessão 4.21, só um envio sem clique: a conversa tem que ser a única com o nome exato na pesquisa da lista (openUnique). */
  unique?: boolean | undefined;
}

/**
 * Pode clicar nesta linha? Lida: sim. Não lida: só com allowUnread; só marcada como não lida (a bolinha, sem contagem: nenhuma
 * mensagem não lida a perder), também com allowMarked (o aceite do painel, que devolve a marca no fim). Com contagem, nunca sem
 * allowUnread.
 */
export function mayOpen(item: ChatRow['item'], opts: Pick<OpenChatOptions, 'allowUnread' | 'allowMarked'>): boolean {
  if (!isUnread(item) || opts.allowUnread) return true;
  // Uma menção (@) na linha é de uma mensagem não lida: com ela, a bolinha não é só a marca do usuário.
  return opts.allowMarked === true && item.markedUnread === true && !((item.unread ?? 0) > 0) && item.mention !== true;
}

/** Depois do clique numa conversa não lida que não carregou a tempo: a marca de não lida pode ter saído. */
export const OPEN_UNREAD_CLICKED =
  'Ela estava marcada como não lida: se abriu depois, a marca pode ter saído; confira a conversa na lista e marque-a como não lida de novo, se precisar.';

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
  /**
   * A seção "Conversas" está inteira entre as linhas montadas (veja readSearchResults). Senão uma homônima pode estar além das
   * linhas desenhadas, e uma candidata única não prova nada.
   */
  complete(): boolean;
  /** Sessão 4.6 (check_new_chat): o resto do que os resultados mostram (veja SearchInspection). Sem isto (páginas de teste), só as conversas. */
  inspect?(): SearchInspection;
}

/** O que o check_new_chat (sessão 4.6) lê dos resultados da pesquisa além das conversas. Só na memória. */
export interface SearchInspection {
  /**
   * O que se lê de todas as linhas de resultado fora da seção "Mensagens" (as conversas, as de outras seções e as sem cabeçalho),
   * para nenhuma não lida com o nome passar só por estar numa seção de rótulo desconhecido.
   */
  items: ChatRow['item'][];
  /** Linhas de resultado fora de "Mensagens" (sem contar a conversa consigo mesmo) que o readChatRow não leu: podem ser a conversa. */
  unreadable: number;
  /** Linhas de resultado montadas no grid durante a pesquisa (sem os cabeçalhos de seção). */
  rows: number;
  /** O aria-rowcount do grid (durante a pesquisa, o total de resultados sem os cabeçalhos), ou null. */
  total: number | null;
  /** Um cabeçalho da seção "Conversas" está montado. */
  chatsHeader: boolean;
  /**
   * Sessão 4.9: o painel lateral mostra o estado vazio da pesquisa (readSearchEmptyState: o contêiner e o texto conhecido, os dois).
   * Ausente nas páginas de teste que não o leem (vale como false).
   */
  emptyState?: boolean;
  /**
   * Sessão 4.16: todas as linhas de resultado fora de "Mensagens" estão montadas (o cabeçalho "Mensagens" veio depois delas, ou não falta
   * linha nenhuma): dá para saber que nenhum contato com o mesmo nome ficou de fora. Ausente vale como false.
   */
  othersComplete?: boolean;
}

/**
 * Sessão 4.9: o estado vazio da pesquisa da lista, visto ao vivo em 2026-12-22 (veja SEARCH_EMPTY_SELECTORS): exatamente um contêiner
 * search-no-chats-or-contacts-container no painel lateral, com exatamente um título cujo texto, inteiro, é de SEARCH_EMPTY_TEXTS. Só
 * o contêiner, ou só o texto, não basta.
 */
export function readSearchEmptyState(doc: Document): boolean {
  const panel = queryFirst(doc, SEARCH_SELECTORS.sidePanel);
  if (!panel) return false;
  const boxes = queryAllFirst(panel, SEARCH_EMPTY_SELECTORS.container);
  if (boxes.length !== 1) return false;
  const titles = queryAllFirst(boxes[0]!, SEARCH_EMPTY_SELECTORS.title);
  return titles.length === 1 && SEARCH_EMPTY_TEXTS.has(cleanText(titles[0]!.textContent ?? ''));
}

/** Orçamento da busca pela pesquisa (ms), dentro dos 25 s do open_chat e do mark_unread. */
export const FIND_SEARCH = {
  /** Digitar o nome na primeira tentativa (até 40 grafemas no ritmo de SEARCH_TYPE_PACE; nenhum grafema começa depois disto). */
  typeBudgetMs: 8_000,
  /**
   * Teto da digitação com a nova tentativa (depois de o foco sair da caixa), contado do começo da busca; o prazo de quem chama pode
   * cortar antes (findChatRow com deadlineAt). Com 40 grafemas (o máximo da pesquisa), a nova tentativa precisa de 1,5 s + ~7,3 s.
   */
  typeMaxMs: 13_000,
  /** Esperar os resultados (na sonda, assentam 0,5 a 0,9 s depois da digitação). */
  resultsWaitMs: 3_000,
  /** Pausa antes da segunda tentativa de digitar, quando o foco saiu da caixa (o WhatsApp o pôs na caixa de texto da conversa). */
  retryPauseMs: 1_500,
  /** Depois de esvaziar a caixa, esperar a lista voltar. */
  clearWaitMs: 1_000,
  /**
   * O que o fluxo guarda do prazo para a limpeza no fim. Pior caso ~1,8 s: o clique na caixa (0,14 s), o delete e, se ele não
   * esvaziou, o clique no botão de limpar (0,14 s) e até 5 conferências de 0,1 s, mais até FIND_SEARCH.clearWaitMs (1 s) esperando a
   * lista voltar.
   */
  clearReserveMs: 2_000,
} as const;

/** O que a busca de uma linha precisa da página (o open_chat, o mark_unread e o mark_read usam a mesma). */
export type FindChatRowPage<E> = Pick<OpenChatPage<E>, 'list' | 'rows' | 'isHidden' | 'search' | 'searchText' | 'prep'>;

export interface FindChatRowOptions {
  name: string;
  index?: number | undefined;
  /** Tempo máximo procurando (pela pesquisa e rolando a lista), contado do começo da busca (sem começar passo que passe dele). */
  budgetMs: number;
  /**
   * Prazo do método inteiro (no relógio do pace). Com ele, a digitação na pesquisa (e a nova tentativa, quando o foco sai da caixa)
   * termina a tempo de sobrar a espera dos resultados, a reserva da limpeza e afterFindMs.
   */
  deadlineAt?: number;
  /** Quanto o método ainda precisa do prazo depois de achar a linha (sem contar a limpeza da pesquisa). */
  afterFindMs?: number;
  /**
   * O método precisa do menu da linha (mark_unread, mark_read): um resultado da pesquisa sem menu (a conversa consigo mesmo) não
   * serve; a pesquisa é limpa e a linha é procurada rolando a lista, onde ela tem o menu.
   */
  needsMenu?: boolean;
}

/** Linha achada, e como desfazer o que a busca mexeu (a rolagem da lista, a pesquisa). */
export interface FoundChatRow<E> {
  row: ChatRowHandle<E>;
  /** Para as falhas: limpa a pesquisa (se a busca usou) e devolve a rolagem da lista para onde estava (se a busca rolou). */
  restore: () => Promise<void>;
  /**
   * Só limpa a pesquisa, se a busca usou (sem mexer na rolagem): o fim de todo fluxo que achou a linha pela pesquisa, também no
   * sucesso. Pode ser chamada mais de uma vez (só a primeira faz algo; as outras devolvem o mesmo resultado). null: nada a limpar.
   */
  clearSearch: () => Promise<ClearSearchResult | null>;
  /** A linha veio da pesquisa (a caixa tem o nosso texto até o clearSearch). */
  viaSearch?: true;
  /** Na pesquisa: a linha ainda está entre os resultados da seção "Conversas" (a releitura antes do clique exige isso). */
  inResults?: () => boolean;
}

const noop = async (): Promise<void> => {};
const noSearch = async (): Promise<null> => null;

/**
 * Mensagem do SEARCH_NOT_EMPTY numa página sem a preparação da lista (sem `prep`, só páginas de teste) quando a caixa de pesquisa tem
 * texto: com ela, o grid mostra os resultados, não a lista.
 */
const SEARCH_NOT_EMPTY_MESSAGE =
  'A caixa de pesquisa do WhatsApp tem texto e não tenho como apagá-lo nesta página: com ela, a lista mostra os resultados da pesquisa e ' +
  'não as conversas, então não li nenhuma linha nem mexi em nada.';

/** A caixa de pesquisa da lista existe e tem texto (de quem for). */
export function searchHasText<E>(page: Pick<OpenChatPage<E>, 'search' | 'searchText'>): boolean {
  const v = page.searchText ? page.searchText() : page.search ? page.search.box.value() : null;
  return v !== null && v !== '';
}

/**
 * Antes de ler qualquer linha (sessão 4.5): com `prep`, prepareChatList (fecha o painel aberto por cima da lista e apaga o texto da
 * pesquisa da lista; numa falha, nada foi lido nem clicado); sem ele, a caixa com texto dá SEARCH_NOT_EMPTY. null: pode ler.
 */
export async function readyChatList<E>(page: Pick<OpenChatPage<E>, 'search' | 'searchText' | 'prep'>, pace: Pace): Promise<Failure | null> {
  if (page.prep) {
    const r = await prepareChatList(page.prep, pace);
    return 'ok' in r ? r : null;
  }
  return searchHasText(page) ? fail(ErrorCode.SEARCH_NOT_EMPTY, SEARCH_NOT_EMPTY_MESSAGE) : null;
}

/** Frase sobre como a caixa de pesquisa ficou, para as mensagens de erro (só contagens; nunca o texto dela). */
export function searchStateTail(c: ClearSearchResult | null): string {
  if (c === null) return '';
  if (c.empty) return ' A pesquisa do WhatsApp foi limpa.';
  if (c.valueLength < 0) return ' A caixa de pesquisa sumiu da página.';
  if (!c.ours) return ' A caixa de pesquisa ficou com um texto que não é nosso: não mexi nele.';
  return ' ATENÇÃO: não consegui limpar a pesquisa do WhatsApp (' + c.valueLength + ' caracteres do nome que digitei ficaram nela); ' +
    'avise o usuário para apagá-la.';
}

/**
 * Como a pesquisa ficou, no resultado. Numa falha, acrescenta à mensagem que a pesquisa não ficou vazia (se for o caso). Num sucesso
 * em que o nosso texto ficou na caixa (a limpeza não conseguiu apagá-lo), põe searchLeftText (só a contagem de caracteres, nunca o
 * texto), para o MCP avisar o usuário. Texto que não é nosso, ou a caixa que sumiu: o sucesso passa sem mudar.
 */
export function withSearchState<T>(value: T, c: ClearSearchResult | null | undefined): T {
  if (!c || c.empty) return value;
  const v = value as unknown as Partial<Failure>;
  if (v.ok === false && v.error) return { ...v, error: { ...v.error, message: v.error.message + searchStateTail(c) } } as unknown as T;
  if (v.ok === undefined && c.ours && c.valueLength > 0) return { ...(value as object), searchLeftText: c.valueLength } as unknown as T;
  return value;
}

/**
 * Pior caso da digitação de `graphemes` grafemas na pesquisa (ms), sem as pausas longas ocasionais: o clique na caixa, a pausa antes
 * do primeiro grafema e o intervalo máximo entre eles.
 */
export function searchTypingWorstMs(graphemes: number): number {
  return CLICK_PACE.pressMs[1] + SEARCH_TYPE_PACE.beforeTypeMs[1] + Math.max(0, graphemes - 1) * SEARCH_TYPE_PACE.graphemeMs[1];
}

/**
 * Digita a consulta na pesquisa da lista (findBySearch e o check_new_chat da sessão 4.6). Nenhum grafema começa depois de
 * t0 + FIND_SEARCH.typeBudgetMs (nem de typeEnd) na primeira tentativa; a nova tentativa (o foco saiu da caixa) vai até typeEnd.
 * 'typed': o nosso texto está na caixa (quem chamou limpa); 'unavailable': a caixa não está na página, nada foi tocado; falha: nada
 * nosso ficou na caixa (a digitação que parou no meio já limpou o que era nosso, e a mensagem diz como a caixa ficou).
 */
export async function typeSearchQuery(
  box: SearchPage, pace: Pace, query: string, t0: number, typeEnd: number,
): Promise<'typed' | 'unavailable' | Failure> {
  let typed = await typeInSearch(box, pace, query, { deadlineAt: Math.min(t0 + FIND_SEARCH.typeBudgetMs, typeEnd) });
  // Logo depois de uma conversa abrir, o WhatsApp move o foco para a caixa de texto dela (sonda de 2026-12-19): a digitação para na
  // conferência do foco. Uma nova tentativa, depois de ~1,5 s, se a caixa ficou vazia e o prazo da digitação ainda cabe a pausa e
  // o nome inteiro no ritmo mais lento (com o prazo do método: qualquer nome, que a pesquisa corta em 40 grafemas).
  if (!typed.ok && typed.reason === 'focus' && typed.cleanup?.empty === true
    && typeEnd - pace.now() >= FIND_SEARCH.retryPauseMs + searchTypingWorstMs(splitGraphemes(query).length)) {
    await pace.sleep(FIND_SEARCH.retryPauseMs);
    typed = await typeInSearch(box, pace, query, { deadlineAt: typeEnd });
  }
  if (typed.ok) return 'typed';
  if (typed.touched) return fail(typed.error.code, 'Não consegui pesquisar a conversa na lista: ' + typed.error.message);
  if (typed.error.code === ErrorCode.SEARCH_NOT_FOUND) return 'unavailable';
  if (typed.error.code === ErrorCode.SEARCH_NOT_EMPTY) return fail(ErrorCode.SEARCH_NOT_EMPTY, SEARCH_NOT_EMPTY_MESSAGE);
  return fail(typed.error.code, typed.error.message);
}

const NOT_UNIQUE = 'A pesquisa do WhatsApp não prova que esta é a única conversa com esse nome exato: nada foi clicado.';

/**
 * Sessão 4.21: por que os resultados não provam que há uma conversa só com o nome exato; null: provam. Conta tudo o que a pesquisa mostra fora de
 * "Mensagens" (conversas, contatos e seções desconhecidas), sem maiúsculas nem acentos: um nome quase igual já é dúvida. Não vê o que a pesquisa do
 * WhatsApp não mostra.
 */
function notUnique<E>(
  search: ChatSearchAccess<E>, rows: readonly ChatRowHandle<E>[], key: string, folded: string, complete: boolean,
): typeof ErrorCode.CHAT_NOT_FOUND | typeof ErrorCode.CHAT_AMBIGUOUS | null {
  const alike = rows.filter((r) => foldName(r.item.name) === folded);
  const seen = search.inspect?.();
  if (alike.length === 0 && complete) return ErrorCode.CHAT_NOT_FOUND;
  if (alike.length !== 1 || chatNameKey(alike[0]!.item.name) !== key || !complete) return ErrorCode.CHAT_AMBIGUOUS;
  if (seen && (seen.unreadable > 0 || seen.othersComplete !== true || seen.items.filter((i) => foldName(i.name) === folded).length !== 1)) return ErrorCode.CHAT_AMBIGUOUS;
  return null;
}

/**
 * Acha a linha pela pesquisa da lista (sem index): digita o nome, espera os resultados e fica com os de nome exato (na falta, sem
 * maiúsculas/acentos) da seção "Conversas": nenhum, CHAT_NOT_FOUND; mais de um, CHAT_AMBIGUOUS (na pesquisa não dá para saber a
 * posição na lista); um só, mas com a seção "Conversas" passando das linhas montadas, CHAT_AMBIGUOUS também (uma homônima pode estar
 * além delas); um, a linha, com a limpeza da pesquisa. Os resultados que não vêm (a lista não muda, ou não para de mudar):
 * SEARCH_INTERRUPTED sem clicar. Toda falha depois de digitar limpa a pesquisa antes de voltar (também numa exceção), e a mensagem
 * diz como a caixa ficou. 'unavailable': a caixa não está na página, nada foi tocado (quem chamou rola a lista como antes).
 * typeEndAt: nenhum grafema começa depois dele (padrão: FIND_SEARCH.typeBudgetMs do começo).
 */
async function findBySearch<E>(
  search: ChatSearchAccess<E>, pace: Pace, name: string, opts: { typeEndAt?: number | undefined; unique?: boolean },
): Promise<FoundChatRow<E> | Failure | 'unavailable'> {
  const t0 = pace.now();
  const key = chatNameKey(name);
  const folded = foldName(name);
  const query = searchQuery(name);
  if (query === '') return 'unavailable';
  const box = search.box;
  const sigBefore = box.resultsSignature();
  let typedOurs = false;
  let cleared = false;
  let cleanup: ClearSearchResult | null = null;
  const clear = async (): Promise<ClearSearchResult | null> => {
    if (cleared || !typedOurs) return cleanup;
    cleared = true;
    const sigDuring = box.resultsSignature();
    cleanup = await clearSearch(box, pace, { ours: query });
    if (cleanup.empty) await waitSearchResults(box, pace, { before: sigDuring, timeoutMs: FIND_SEARCH.clearWaitMs, stableMs: 300 });
    return cleanup;
  };
  /** Limpa a pesquisa e falha, dizendo na mensagem como a caixa ficou. */
  const failCleared = async (code: string, message: string): Promise<Failure> => fail(code, message + searchStateTail(await clear()));
  try {
    const typed = await typeSearchQuery(box, pace, query, t0, opts.typeEndAt ?? t0 + FIND_SEARCH.typeBudgetMs);
    if (typed !== 'typed') return typed;
    typedOurs = true;
    const waited = await waitSearchResults(box, pace, { before: sigBefore, timeoutMs: FIND_SEARCH.resultsWaitMs });
    if (waited.reason !== 'changed') {
      return failCleared(
        ErrorCode.SEARCH_INTERRUPTED,
        'Os resultados da pesquisa do WhatsApp não vieram a tempo (' + (waited.reason === 'quiet' ? 'a lista não mudou' : 'a lista não parou de mudar') +
        '); nada foi clicado. Tente de novo.',
      );
    }
    const rows = search.results();
    const exact = rows.filter((r) => chatNameKey(r.item.name) === key);
    const candidates = exact.length > 0 ? exact : rows.filter((r) => foldName(r.item.name) === folded);
    const complete = search.complete();
    if (opts.unique) {
      const why = notUnique(search, rows, key, folded, complete);
      if (why !== null) return failCleared(why, why === ErrorCode.CHAT_NOT_FOUND ? 'A pesquisa do WhatsApp não achou uma conversa com exatamente esse nome.' : NOT_UNIQUE);
    }
    if (candidates.length === 0) {
      return failCleared(
        ErrorCode.CHAT_NOT_FOUND,
        complete ? 'A pesquisa do WhatsApp não achou nenhuma conversa com esse nome.'
          : 'A pesquisa do WhatsApp não mostrou nenhuma conversa com esse nome entre os resultados desenhados na tela (a seção de conversas continua além deles).',
      );
    }
    if (candidates.length > 1) {
      return failCleared(
        ErrorCode.CHAT_AMBIGUOUS,
        candidates.length + ' conversas com esse nome na pesquisa do WhatsApp; nela não dá para saber a posição de cada uma. ' +
        'Rode list_chats e passe o index da certa (homônimas além do alcance do list_chats ainda não dá para distinguir).',
      );
    }
    if (!complete) {
      // O draft_reply digitaria o rascunho na conversa achada: sem ver a seção inteira, uma homônima pode estar além das linhas desenhadas.
      return failCleared(
        ErrorCode.CHAT_AMBIGUOUS,
        'A pesquisa do WhatsApp tem mais conversas do que as desenhadas na tela: não dá para garantir que a achada é a única com esse nome, ' +
        'então nada foi clicado. Rode list_chats e passe o index da certa (homônimas além do alcance do list_chats ainda não dá para distinguir).',
      );
    }
    const row = candidates[0]!;
    const el = row.el;
    return {
      row, restore: async () => { await clear(); }, clearSearch: clear, viaSearch: true,
      inResults: () => search.results().some((r) => r.el === el),
    };
  } catch (e) {
    // Exceção no meio: pode ter digitado; a limpeza só apaga o nosso texto (ou um começo dele).
    typedOurs = true;
    await clear().catch(() => null);
    throw e;
  }
}

/**
 * Acha a linha da conversa `name` (usada pelo open_chat, pelo mark_unread e pelo mark_read). Caixa de pesquisa com texto (o grid
 * mostra os resultados dela, não a lista): SEARCH_NOT_EMPTY antes de ler qualquer linha. Procura primeiro nas linhas montadas da
 * lista (só as com data-chatlist-index; nome exato e, na falta, sem maiúsculas/acentos; homônimas sem index dão CHAT_AMBIGUOUS). Se
 * não achar e a aba estiver visível:
 * - sem index, usa a pesquisa da lista (sessão 1.6, findBySearch), que alcança qualquer conversa; sem a caixa de pesquisa na página
 *   (ou numa página sem acesso à pesquisa), percorre a lista como antes. Com needsMenu, um resultado sem menu (a conversa consigo
 *   mesmo) não serve: limpa a pesquisa e percorre a lista atrás da linha normal, no que sobrar do budgetMs;
 * - com index (a posição que o list_chats devolve), percorre a lista a partir do topo (como o list_chats) até essa posição ou o
 *   tempo acabar; nunca escolhe outra posição antes de a lista passar dela.
 * Aba escondida: só as linhas montadas (nem rola, nem pesquisa). Em toda falha a pesquisa já foi limpa e a rolagem já voltou.
 */
export async function findChatRow<E>(page: FindChatRowPage<E>, pace: Pace, opts: FindChatRowOptions): Promise<FoundChatRow<E> | Failure> {
  const start = pace.now();
  // O tempo da preparação (painel fechado, pesquisa apagada) sai do budgetMs e do prazo da busca.
  const notReady = await readyChatList(page, pace);
  if (notReady) return notReady;
  const key = chatNameKey(opts.name);
  const folded = foldName(opts.name);
  const hidden = page.isHidden();
  // Candidatas vistas até agora (por posição + nome), separando nome exato (chatNameKey: só o FE0E/FE0F não conta) de nome "dobrado"
  // (sem acento/maiúscula).
  const exact = new Map<string, ChatRowHandle<E>>();
  const loose = new Map<string, ChatRowHandle<E>>();
  const seen = new Set<string>();
  let maxIndex = -1;
  const take = (): number => {
    let fresh = 0;
    for (const row of page.rows()) {
      const id = String(row.index ?? '') + '|' + row.item.name;
      if (row.index !== null && row.index > maxIndex) maxIndex = row.index;
      // Sempre guarda a versão mais recente da linha (o elemento montado agora).
      if (chatNameKey(row.item.name) === key) exact.set(id, row);
      else if (foldName(row.item.name) === folded) loose.set(id, row);
      if (!seen.has(id)) {
        seen.add(id);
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
  /** A pesquisa só achou um resultado sem menu (a conversa consigo mesmo) e o método precisa do menu: a lista é percorrida. */
  let menulessInSearch = false;
  if (!done() && !hidden && opts.index === undefined && page.search) {
    const typeEndAt = opts.deadlineAt === undefined ? undefined : Math.min(
      start + FIND_SEARCH.typeMaxMs,
      opts.deadlineAt - FIND_SEARCH.resultsWaitMs - FIND_SEARCH.clearReserveMs - (opts.afterFindMs ?? 0),
    );
    const viaSearch = await findBySearch(page.search, pace, opts.name, { typeEndAt });
    if (viaSearch !== 'unavailable') {
      if ('ok' in viaSearch || !(opts.needsMenu && viaSearch.row.noMenu)) return viaSearch;
      // Nunca passa o ponteiro nem clica com o botão direito numa linha sem menu: limpa a pesquisa e procura a linha normal na lista.
      const c = await viaSearch.clearSearch();
      if (!c?.empty) {
        return fail(
          ErrorCode.CHAT_NOT_FOUND,
          'A pesquisa do WhatsApp só achou a conversa numa linha sem menu (a conversa consigo mesmo) e não consegui limpar a pesquisa para ' +
          'procurá-la na lista; nada foi clicado.' + searchStateTail(c),
        );
      }
      menulessInSearch = true;
    }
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
      // Depois da pesquisa (needsMenu), só o que sobrou do orçamento.
      budgetMs: Math.max(0, opts.budgetMs - (pace.now() - start)), reserveMs: SCAN_STEP_WORST_MS, take, seen: () => seen.size, done,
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
    if (menulessInSearch) {
      return fail(
        ErrorCode.CHAT_NOT_FOUND,
        'A pesquisa do WhatsApp só achou a conversa numa linha sem menu (a conversa consigo mesmo); limpei a pesquisa, mas não achei a linha ' +
        'dela na lista (' + seen.size + ' conversas vistas)' + why + '. Nada foi clicado.',
      );
    }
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

  return { row: picked.row, restore, clearSearch: noSearch };
}

/**
 * Abre a conversa `name`. Acha a linha com findChatRow (montadas; sem index, a pesquisa da lista; com index, a lista rolada do
 * topo). Antes de clicar, relê a linha: com não lidas e sem allowUnread, devolve CHAT_UNREAD e não clica (vale igual para uma linha
 * dos resultados da pesquisa; com allowMarked, uma linha só com a bolinha, sem contagem e sem menção, passa: mayOpen). Aba escondida: só as linhas montadas, sem rolar nem pesquisar. Se a linha veio da pesquisa, a
 * pesquisa é limpa no fim, sempre: nas falhas antes de voltar, e depois do clique e da espera (também quando a espera acaba sem a
 * conversa abrir, ou numa exceção).
 */
export async function openChat<E>(page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions): Promise<OpenChatResult | Failure> {
  // Pior caso, aba visível. Pela lista (com index, ou sem a caixa de pesquisa): busca até OPEN_CHAT_BUDGET_MS (15 s, sem começar
  // passo que passe disso), volta da rolagem 0,6 s, ajuste 0,6 s + olhar 0,52 s + clique 0,14 s, e a espera limitada ao que sobra do
  // prazo de 25 s. Pela pesquisa: clique na caixa 0,14 s + pausa 0,4 s + digitação até FIND_SEARCH.typeBudgetMs (8 s, nenhum grafema
  // depois disso; com a nova tentativa depois de o foco sair da caixa, até FIND_SEARCH.typeMaxMs, 13 s, do começo da busca) +
  // resultados até 3 s, ajuste 0,6 s + olhar 0,52 s + clique 0,14 s (~18 s), a espera cortada ao prazo menos
  // FIND_SEARCH.clearReserveMs (2 s; o clique só sai com MIN_WAIT_AFTER_CLICK_MS de folga, então a espera acaba em até 23 s), e a
  // limpeza (clique na caixa 0,14 s + delete, talvez o botão de limpar 0,14 s + até 0,5 s conferindo, + até 1 s esperando a lista
  // voltar: ~1,8 s) dentro dessa reserva: ~24,8 s. Nos dois casos termina em ~25 s, abaixo dos 30 s da bridge. Aba escondida: o
  // Chrome estica os timers (1 s cada, ou mais), então não há pausas de olhar.
  const t0 = pace.now();
  let deadline = t0 + (opts.deadlineMs ?? OPEN_CHAT_DEADLINE_MS);
  const key = chatNameKey(opts.name);
  const folded = foldName(opts.name);
  const hidden = page.isHidden();
  const titleMatches = (title: string): boolean => chatNameKey(title) === key || foldName(title) === folded;
  // Com texto na pesquisa, o grid mostra os resultados dela (linhas de mensagem sem bolinha, list-item-N que não é a posição na
  // lista), e um painel aberto cobre a lista: antes do atalho "já aberta" e da busca, a lista é preparada (sessão 4.5: o painel
  // fechado pelo botão de voltar dele, o texto da pesquisa apagado); se não der, nenhuma linha é lida. O tempo disso sai do prazo
  // e do budgetMs da busca.
  const notReady = await readyChatList(page, pace);
  if (notReady) return notReady;
  const budgetMs = Math.max(0, (opts.budgetMs ?? OPEN_CHAT_BUDGET_MS) - (pace.now() - t0));
  if (opts.unique) return openUnique(page, pace, opts, deadline);

  // Atalho "já aberta" só com o nome exato e sem index: com homônimas, o cabeçalho não diz qual delas está aberta. Se as linhas
  // montadas mostram duas ou mais com esse nome, é ambíguo (nunca diz que "a" conversa já está aberta).
  const current = page.headerTitle();
  if (current !== null && chatNameKey(current) === key && opts.index === undefined) {
    // Nada é clicado nem rolado: só olha as linhas montadas. Se as linhas montadas mostram duas ou mais com esse nome, é ambíguo
    // (nunca diz que "a" conversa já está aberta). Se exatamente uma tem o nome exato e mostra não lida (contagem ou bolinha),
    // avisa (unreadRow): quem lê ou digita nesta conversa devolve a marca no fim. A linha fora da tela: nada a dizer.
    const same = page.rows().filter((r) => chatNameKey(r.item.name) === key);
    if (same.length > 1) {
      const where = same.map((r) => (r.index === null ? '?' : String(r.index))).join(', ');
      return fail(ErrorCode.CHAT_AMBIGUOUS, same.length + ' conversas com esse nome (index ' + where + '); passe o index da certa.');
    }
    if (opts.verifyRow === true) return verifyOpenRow(page, pace, { ...opts, budgetMs }, { title: cleanText(current), mounted: same[0], hidden, deadline });
    const unreadRow = same.length === 1 && isUnread(same[0]!.item);
    return {
      name: cleanText(current), opened: false,
      ...(hidden ? { tabHidden: true as const } : {}),
      ...(unreadRow ? { unreadRow: true as const } : {}),
    };
  }

  const found = await findChatRow(page, pace, {
    name: opts.name, index: opts.index, budgetMs, deadlineAt: deadline, afterFindMs: OPEN_AFTER_FIND_MS,
  });
  if ('ok' in found) return found;
  // A limpeza da pesquisa tem a sua reserva no fim do prazo.
  if (found.viaSearch) deadline -= FIND_SEARCH.clearReserveMs;
  let result: OpenChatResult | Failure;
  try {
    result = await clickFound(page, pace, opts, found, deadline, { hidden, titleMatches });
  } catch (e) {
    await found.clearSearch().catch(() => null);
    throw e;
  }
  // A pesquisa é limpa no fim, sempre; numa falha, a mensagem diz se ela ficou com texto.
  return withSearchState(result, await found.clearSearch());
}

/**
 * Sessão 4.21: a conversa de um envio sem clique. O nome sozinho não basta: nem a linha montada (outra igual pode estar mais abaixo) nem o cabeçalho
 * de uma já aberta provam qual é ela. Sempre pela pesquisa da lista, com um resultado só e o nome exato (notUnique), e sempre clicando nele; a que
 * abriu tem que mostrar exatamente esse nome. Aba escondida, sem pesquisa ou qualquer dúvida: não abre.
 */
async function openUnique<E>(page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions, end: number): Promise<OpenChatResult | Failure> {
  if (opts.index !== undefined || page.isHidden() || !page.search) {
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'Não deu para conferir pela pesquisa que há uma conversa só com esse nome (a aba do WhatsApp está em segundo plano?): nada foi clicado.');
  }
  const typeEndAt = Math.min(pace.now() + FIND_SEARCH.typeMaxMs, end - FIND_SEARCH.resultsWaitMs - FIND_SEARCH.clearReserveMs - OPEN_AFTER_FIND_MS);
  const found = await findBySearch(page.search, pace, opts.name, { typeEndAt, unique: true });
  if (found === 'unavailable') return fail(ErrorCode.CHAT_OPEN_FAILED, 'A pesquisa da lista do WhatsApp não está na página: nada foi clicado.');
  if ('ok' in found) return found;
  const exact = (title: string): boolean => sameChatName(title, opts.name);
  let result: OpenChatResult | Failure;
  try {
    result = await clickFound(page, pace, { ...opts, allowUnread: false, allowMarked: false }, found, end - FIND_SEARCH.clearReserveMs, { hidden: false, titleMatches: exact });
  } catch (e) {
    await found.clearSearch().catch(() => null);
    throw e;
  }
  return withSearchState(result, await found.clearSearch());
}

/** Começo das falhas do atalho "já aberta" com verifyRow quando a linha não pôde ser conferida (sem nomes). */
const VERIFY_ROW_UNCHECKED =
  'A conversa pedida já está aberta, mas a linha dela não está entre as montadas na lista e não consegui conferi-la: sem ver a linha, ' +
  'não dá para saber se ela tem mensagens não lidas. Nada foi clicado, digitado nem enviado.';
/** Atalho "já aberta" com verifyRow: a linha conferida está não lida. */
const VERIFY_ROW_UNREAD =
  'A conversa pedida já está aberta e a linha dela na lista mostra mensagens não lidas (contagem ou marca de não lida): nada foi ' +
  'clicado, digitado nem enviado. Leia a conversa no WhatsApp antes.';
/** Atalho "já aberta" com verifyRow: a linha achada não tem o nome exato do cabeçalho, ou há mais de uma. */
const VERIFY_ROW_AMBIGUOUS =
  'A conversa pedida já está aberta, mas a lista tem mais de uma conversa com esse nome (ou só uma com o nome escrito de outro jeito): ' +
  'não dá para saber qual delas está aberta nem se ela tem mensagens não lidas. Nada foi clicado, digitado nem enviado.';

/**
 * O atalho "já aberta" com verifyRow (sessão 4.1, só o fluxo de envio): em vez de aceitar sem ver a linha da conversa, confere que ela
 * não está não lida (mayOpen com o allowUnread do pedido e sem allowMarked). Com a linha montada (exatamente uma com o nome exato),
 * confere ela. Sem nenhuma montada, procura a linha com findChatRow (sem index: a pesquisa da lista; aba escondida: só as montadas,
 * então falha), exige o nome exato do cabeçalho, confere as não lidas, NUNCA clica e desfaz o que a busca mexeu (limpa a pesquisa e
 * volta a rolagem). Não achou, ambígua ou aba escondida: falha fechada (CHAT_AMBIGUOUS para homônimas, CHAT_OPEN_FAILED para o resto).
 */
async function verifyOpenRow<E>(
  page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions,
  ctx: { title: string; mounted: ChatRowHandle<E> | undefined; hidden: boolean; deadline: number },
): Promise<OpenChatResult | Failure> {
  const allow = { allowUnread: opts.allowUnread };
  const ok = (item: ChatRow['item']): OpenChatResult => ({
    name: ctx.title, opened: false,
    ...(ctx.hidden || page.isHidden() ? { tabHidden: true as const } : {}),
    ...(isUnread(item) ? { unreadRow: true as const } : {}),
  });
  if (ctx.mounted !== undefined) return mayOpen(ctx.mounted.item, allow) ? ok(ctx.mounted.item) : fail(ErrorCode.CHAT_UNREAD, VERIFY_ROW_UNREAD);
  if (ctx.hidden || page.isHidden()) {
    return fail(ErrorCode.CHAT_OPEN_FAILED, VERIFY_ROW_UNCHECKED + ' A aba do WhatsApp está em segundo plano (a pesquisa precisa da aba visível).');
  }
  const found = await findChatRow(page, pace, {
    name: ctx.title, budgetMs: opts.budgetMs ?? OPEN_CHAT_BUDGET_MS, deadlineAt: ctx.deadline, afterFindMs: 0,
  });
  if ('ok' in found) {
    if (found.error.code === ErrorCode.CHAT_AMBIGUOUS) return fail(ErrorCode.CHAT_AMBIGUOUS, VERIFY_ROW_AMBIGUOUS + ' ' + found.error.message);
    return fail(ErrorCode.CHAT_OPEN_FAILED, VERIFY_ROW_UNCHECKED + ' ' + found.error.message);
  }
  // Nunca clica: só olha a linha achada e desfaz a busca (a limpeza da pesquisa e a volta da rolagem), dê certo ou não.
  const item = found.row.item;
  let result: OpenChatResult | Failure;
  if (!sameChatName(item.name, ctx.title)) result = fail(ErrorCode.CHAT_AMBIGUOUS, VERIFY_ROW_AMBIGUOUS);
  else if (!mayOpen(item, allow)) result = fail(ErrorCode.CHAT_UNREAD, VERIFY_ROW_UNREAD);
  else result = ok(item);
  await found.restore();
  return withSearchState(result, await found.clearSearch());
}

/** O que o open_chat precisa do prazo depois de achar a linha: ajuste, olhar, clique e a espera mínima depois dele. */
const OPEN_AFTER_FIND_MS = CLICK_PACE.settleMs[1] + CLICK_PACE.hoverMs[1] + CLICK_PACE.pressMs[1] + MIN_WAIT_AFTER_CLICK_MS;

/** O resto do open_chat depois de achar a linha (as conferências, o clique e a espera). */
export async function clickFound<E>(
  page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions, found: FoundChatRow<E>, deadline: number,
  ctx: { hidden: boolean; titleMatches: (title: string) => boolean },
): Promise<OpenChatResult | Failure> {
  const restore = found.restore;
  let row = found.row;
  // Primeira conferência (a da leitura da lista ou dos resultados): não lida sem autorização nunca chega a ser clicada.
  if (!mayOpen(row.item, opts)) {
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
  // Pela pesquisa: a linha relida tem que continuar entre os resultados da seção "Conversas" (não virou uma mensagem achada).
  if (found.inResults && !found.inResults()) {
    await restore();
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'A linha saiu dos resultados de conversas da pesquisa antes do clique; nada foi clicado. Tente de novo.');
  }
  row = { ...row, item: fresh.item };
  const wasUnread = isUnread(row.item);
  if (!mayOpen(row.item, opts)) {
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
  const opened = await page.waitOpen((t) => ctx.titleMatches(t) || sameChatName(t, rowName), waitMs, pace);
  if (opened === null) {
    // Ela pode terminar de abrir depois do prazo: se estava não lida, quem chama não sabe se a marca saiu (não há opened para remarcar).
    return fail(
      ErrorCode.CHAT_OPEN_FAILED,
      'Cliquei na conversa, mas ela não carregou em ' + (waitMs / 1000).toFixed(1) + ' s.' + (wasUnread ? ' ' + OPEN_UNREAD_CLICKED : ''),
    );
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

/**
 * Linhas montadas da lista, com o elemento, na ordem da tela (mesma regra do readVisibleChats). Só as com data-chatlist-index: as
 * linhas da lista de verdade têm; os resultados da pesquisa não (o list-item-N deles é a posição nos resultados).
 */
function mountedRows(doc: Document): ChatRowHandle<Element>[] {
  return queryAllFirst(doc, CHAT_LIST_SELECTORS.row)
    .filter((el) => listRowIndex(el) !== null)
    .map((el, domOrder) => ({ el, domOrder, top: el.getBoundingClientRect().top, read: readChatRow(el) }))
    .filter((r): r is typeof r & { read: ChatRow } => r.read !== null)
    .sort((a, b) => a.top - b.top || (a.read.index ?? a.domOrder) - (b.read.index ?? b.domOrder))
    .map((r) => ({ ...r.read, el: r.el }));
}

/**
 * Título do cabeçalho da conversa aberta, ou null: o ÚNICO leitor dele (open_chat, type_draft, send_draft, quote_message,
 * open_contact, read_messages...). O atributo title, se houver; senão o texto com os emojis (plainText: o alt ou o data-plain-text
 * das img). Ao vivo (2026-12-19) o span do título não tem title e o emoji vem como <img alt="❤"> dentro dele: o textContent o
 * perderia. O alt não traz o FE0F que o title da linha da lista traz: compare com chatNameKey/sameChatName.
 * Sem title, uma img do título sem o texto que o plainText leria (data-plain-text, senão o alt: ausente, vazio ou só espaços,
 * invisíveis e seletores de variação, pela chatNameKey) dá null: o nome
 * lido sem ela ("Alvo" no lugar de "Alvo" + emoji) poderia casar com outra conversa (falha fechada).
 */
export function readHeaderTitle(doc: ParentNode): string | null {
  const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
  const el = root ? queryFirst(root, CONVERSATION_SELECTORS.headerTitle) : null;
  if (!el) return null;
  const title = el.getAttribute('title');
  if (!title && Array.from(el.querySelectorAll('img')).some((img) => chatNameKey(img.getAttribute('data-plain-text') ?? img.getAttribute('alt') ?? '') === '')) {
    return null;
  }
  const t = cleanText(title || plainText(el));
  return t === '' ? null : t;
}

/** Seção de uma linha dos resultados da pesquisa ('none': antes de qualquer cabeçalho). */
export type SearchSection = 'chats' | 'messages' | 'other' | 'none';

/** Uma linha do grid durante a pesquisa (só em memória: tem o elemento e o que o readChatRow leu). */
export interface SearchResultRow {
  el: Element;
  section: SearchSection;
  /** A linha é um cabeçalho de seção (h2). */
  header: boolean;
  read: ChatRow | null;
  /** message-yourself-row (a conversa consigo mesmo). */
  selfRow: boolean;
  /** Tem o cell-frame-container (o miolo com o menu da linha). */
  withMenu: boolean;
  /** O N do list-item-N (a posição nos resultados), ou null. */
  listItem: number | null;
}

export interface SearchResultsView {
  rows: SearchResultRow[];
  /** As linhas de conversa (veja readSearchResults), com index null. */
  chats: ChatRowHandle<Element>[];
  /** A seção "Conversas" está inteira entre as linhas montadas, e por qual prova (null: não dá para provar). */
  complete: boolean;
  proof: 'header' | 'rowcount' | 'bottom' | null;
}

/** A lista (o #pane-side) está rolada até o fim e tem altura (no jsdom, sem layout, nunca). */
function scrollerAtBottom(doc: Document): boolean {
  const s = queryFirst(doc, CHAT_LIST_SELECTORS.scroller) as HTMLElement | null;
  if (!s || !(s.clientHeight > 0)) return false;
  return s.scrollTop + s.clientHeight >= s.scrollHeight - 2;
}

/**
 * Os resultados da pesquisa (sonda ao vivo de 2026-12-19): no mesmo grid da lista, em seções com uma linha de cabeçalho (h2:
 * "Conversas", "Mensagens", talvez "Contatos"). Conversas (`chats`) são as linhas legíveis da seção "Conversas"; sem nenhum cabeçalho
 * visto ainda, as que têm onde clicar (cell-frame-container ou message-yourself-row), nunca depois de outra seção. O index sai null
 * (o N delas é a posição nos resultados, nunca a da lista); a linha sem cell-frame-container (a conversa consigo mesmo) sai com
 * noMenu. A seção "Conversas" está inteira (`complete`) se for provável que nenhuma linha dela ficou sem montar:
 * - 'header': há um cabeçalho de outra seção montado depois dela;
 * - 'rowcount': o trecho montado começa no list-item-0 e tem pelo menos aria-rowcount linhas de resultado (sem os cabeçalhos: ao
 *   vivo, o aria-rowcount da pesquisa não conta os cabeçalhos);
 * - 'bottom': a lista está rolada até o fim (tudo o que sobra está na tela, então montado).
 * Sem prova, uma candidata única não basta (findBySearch: CHAT_AMBIGUOUS).
 */
export function readSearchResults(doc: Document): SearchResultsView {
  const els = queryAllFirst(doc, CHAT_LIST_SELECTORS.row)
    .map((el, domOrder) => ({ el, domOrder, top: el.getBoundingClientRect().top }))
    .sort((a, b) => a.top - b.top || a.domOrder - b.domOrder);
  const rows: SearchResultRow[] = [];
  const chats: ChatRowHandle<Element>[] = [];
  let section: SearchSection = 'none';
  let headerAfterChats = false;
  let maxItem: number | null = null;
  let minItem: number | null = null;
  let mountedResults = 0;
  for (const { el } of els) {
    const listItem = listItemPosition(el);
    if (listItem !== null && (maxItem === null || listItem > maxItem)) maxItem = listItem;
    if (listItem !== null && (minItem === null || listItem < minItem)) minItem = listItem;
    const head = queryFirst(el, SEARCH_RESULT_SELECTORS.sectionHeader);
    if (head) {
      const label = cleanText(head.textContent ?? '');
      const next: SearchSection = SEARCH_CHATS_SECTION_LABELS.has(label) ? 'chats' : SEARCH_MESSAGES_SECTION_LABELS.has(label) ? 'messages' : 'other';
      if (section === 'chats' && next !== 'chats') headerAfterChats = true;
      section = next;
      rows.push({ el, section, header: true, read: null, selfRow: false, withMenu: false, listItem });
      continue;
    }
    const read = readChatRow(el);
    const selfRow = queryFirst(el, SEARCH_RESULT_SELECTORS.selfRow) !== null;
    const withMenu = !selfRow && queryFirst(el, SEARCH_RESULT_SELECTORS.withMenu) !== null;
    rows.push({ el, section, header: false, read, selfRow, withMenu, listItem });
    if (listItem !== null) mountedResults++;
    if (read === null) continue;
    if (section === 'none' ? !queryFirst(el, SEARCH_RESULT_SELECTORS.chatTarget) : section !== 'chats') continue;
    const { index: _index, ...item } = read.item;
    chats.push({ index: null, item, el, ...(withMenu ? {} : { noMenu: true as const }) });
  }
  let proof: SearchResultsView['proof'] = null;
  if (headerAfterChats) proof = 'header';
  else {
    const total = readChatTotal(doc);
    // Ao vivo (2026-12-19): durante a pesquisa o aria-rowcount do grid conta só os resultados, sem os cabeçalhos (1 conversa e 1
    // cabeçalho: aria-rowcount 1, list-item-0 e list-item-1). Então a prova é contar as linhas de resultado montadas a partir do
    // list-item-0 (a virtualização monta um trecho contínuo): todas montadas se forem pelo menos o aria-rowcount.
    if (total !== null && minItem === 0 && mountedResults >= total) proof = 'rowcount';
    else if (scrollerAtBottom(doc)) proof = 'bottom';
  }
  return { rows, chats, complete: proof !== null, proof };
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
    // A2: o list-item-N dos resultados não é a posição na lista; sai como null (nunca casa com o index pedido).
    results: () => readSearchResults(doc).chats,
    complete: () => readSearchResults(doc).complete,
    inspect: () => {
      const view = readSearchResults(doc);
      const rows = view.rows;
      const others = rows.filter((r) => !r.header && r.section !== 'messages');
      return {
        items: others.flatMap((r) => (r.read === null ? [] : [r.read.item])),
        unreadable: others.filter((r) => r.read === null && !r.selfRow).length,
        rows: rows.filter((r) => !r.header).length,
        total: readChatTotal(doc),
        chatsHeader: rows.some((r) => r.header && r.section === 'chats'),
        emptyState: readSearchEmptyState(doc),
        othersComplete: view.proof === 'rowcount' || view.proof === 'bottom' || rows.some((r) => r.header && r.section === 'messages'),
      };
    },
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
    searchText: () => readSearchText(doc),
    prep: domListPrepPage(doc, editor),
    list,
    rows: () => mountedRows(doc),
    reread(row) {
      if (!row.el.isConnected) return null;
      // Uma linha da lista continua da lista (com data-chatlist-index); a de um resultado da pesquisa sai sem index, como na busca.
      if (row.index !== null && listRowIndex(row.el) === null) return null;
      const read = readChatRow(row.el);
      if (read === null || row.index !== null) return read;
      const { index: _index, ...item } = read.item;
      return { index: null, item };
    },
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
  const p = parsed.data;
  return exclusive(async () => {
    // Marca de abertura do envio aprovado (baseline.ts): todo open_chat a apaga no começo. Só é anotada no sucesso de um pedido do
    // fluxo de envio (verifyRow, sem allowUnread nem allowMarked) com a conversa lida (sem unreadRow nem wasUnread): um open_chat do
    // MCP ou do /rpc (que pode ler uma conversa não lida com allowUnread) no meio de um envio deixa o envio sem marca, e ele recusa.
    clearOpenMark();
    const start = pace.now();
    // Sessão 4.5: a preparação da lista (painel fechado, pesquisa apagada) e só depois a página (a lista e o scroller); o tempo dela
    // sai do prazo e do orçamento da busca.
    const ready = await preparedPage(doc, pace, editor, () => domOpenChatPage(doc, editor),
      'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).');
    if ('ok' in ready) return ready;
    const s = ready.spentMs;
    const r = await openChat(ready.page, pace, s > 0
      ? { ...p, deadlineMs: OPEN_CHAT_DEADLINE_MS - s, budgetMs: Math.max(0, OPEN_CHAT_BUDGET_MS - s) }
      : p);
    if (!('ok' in r) && p.verifyRow && !p.allowUnread && !p.allowMarked && r.unreadRow !== true && r.wasUnread !== true) {
      await markOpenedSettled(doc, r.name, pace, {
        fresh: r.opened, hidden: r.tabHidden === true || doc.visibilityState === 'hidden',
        endBy: start + OPEN_CHAT_DEADLINE_MS + OPEN_MARK_SETTLE.overDeadlineMs,
      });
    }
    return r;
  });
}
