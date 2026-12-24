// Conferência das não lidas antes de uma conversa nova (sessão 4.6): o método check_new_chat da bridge, o passo do aceite e do envio
// com newChat que vem antes do open_contact. Procura o nome pela pesquisa da lista de conversas (a mesma digitação de pessoa do
// findChatRow, sessão 1.6), lê os resultados e SEMPRE limpa a pesquisa; nunca toca a caixa de texto. Com open (sessão 4.16), se achar
// a conversa (lida, só ela com o nome) a abre dali e confere que é de uma pessoa; sem open, nunca clica numa linha. Falha fechada: na dúvida (aba escondida, sem pesquisa, resultados que não vêm ou que não dá para conferir inteiros,
// pesquisa que não ficou limpa), o fluxo para antes do open_contact. As mensagens trazem só contagens, nunca nomes lidos da tela.
// Não é tool do MCP.
import { CHECK_NEW_CHAT_DEADLINE_MS, ErrorCode, checkNewChatParamsSchema, phoneDigits, sameChatName } from '@zap/shared';
import { OPEN_MARK_SETTLE, clearOpenMark, markOpenedSettled } from './baseline';
import type { CheckNewChatResult, ProtocolError } from '@zap/shared';
import { domFilterPage } from './chatfilter';
import { cleanText, isUnread, realPace } from './chatlist';
import type { ChatRow, Pace } from './chatlist';
import { preparedPage } from './listprep';
import { exclusive } from './lock';
import { FIND_SEARCH, clickFound, domOpenChatPage, foldName, readyChatList, searchStateTail, typeSearchQuery } from './openchat';
import type { ChatRowHandle, FindChatRowPage, OpenChatPage, SearchInspection } from './openchat';
import { ALL_FILTER_LABELS, CONTACT_INFO_SELECTORS, CONVERSATION_SELECTORS, PERSON_HEADER_LABELS, UNREAD_FILTER_LABELS, queryFirst } from './selectors';
import { clearSearch, searchQuery, waitSearchResults } from './search';
import type { ClearSearchResult, SearchEditor } from './search';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/**
 * Sessão 4.9: quanto esperar para ler de novo o estado vazio da pesquisa antes de aceitá-lo como "nenhuma conversa" (tem que continuar
 * igual: a mesma assinatura do painel, a mesma caixa).
 */
export const CHECK_EMPTY_STATE_RECHECK_MS = 600;

/** Fim comum das mensagens: nada foi aberto. */
const NOTHING_OPENED = ' Nada foi clicado nem aberto.';

export const CHECK_MSG = {
  /** Prefixo das falhas da preparação da lista (o painel por cima dela, o texto da pesquisa; a mensagem dela vem depois). */
  notReady: 'Não dá para conferir se a conversa já existe com mensagens não lidas: ',
  unread: 'Já existe uma conversa com esse nome com mensagens não lidas (vista na lista ou na pesquisa do WhatsApp).' + NOTHING_OPENED,
  hidden:
    'A aba do WhatsApp está em segundo plano: a conferência das conversas não lidas usa a pesquisa da lista, que precisa da aba visível.' +
    NOTHING_OPENED + ' Deixe a janela do WhatsApp visível e tente de novo.',
  noSearch: 'Não achei a caixa de pesquisa da lista de conversas: não dá para conferir se a conversa já existe com mensagens não lidas.' + NOTHING_OPENED,
  interrupted: (why: string): string =>
    'Os resultados da pesquisa do WhatsApp não vieram a tempo (' + why + '): não dá para conferir se a conversa já existe com mensagens não lidas.' +
    NOTHING_OPENED + ' Tente de novo.',
  homonyms: (n: number): string =>
    n + ' conversas com esse nome na pesquisa do WhatsApp (nenhuma com mensagens não lidas): não dá para saber qual delas o contato abriria.' +
    NOTHING_OPENED,
  unreadable: (n: number): string =>
    n + ' linha(s) dos resultados da pesquisa sem nome legível (podem ser essa conversa, com mensagens não lidas).' + NOTHING_OPENED +
    ' Tente de novo.',
  noResults:
    'A pesquisa do WhatsApp não mostrou nenhuma linha nem a contagem de resultados: não dá para saber se ela terminou de carregar.' +
    NOTHING_OPENED + ' Tente de novo.',
  filter:
    'A lista de conversas está com um filtro ligado (que não é "Tudo" nem "Não lidas"), ou não deu para ler qual filtro está ligado: com ele, ' +
    'a pesquisa pode esconder uma conversa com mensagens não lidas.' + NOTHING_OPENED + ' Ligue o filtro "Tudo" da lista e tente de novo.',
  incomplete:
    'A pesquisa do WhatsApp mostrou mais conversas do que as desenhadas na tela: não dá para conferir todas as com esse nome.' + NOTHING_OPENED +
    ' Use o nome completo do contato como está salvo.',
  /** Sessão 4.16: a conversa achada foi aberta, mas a pesquisa ficou com texto. */
  notClearedOpen: 'Abri a conversa, mas a pesquisa do WhatsApp não ficou vazia: nada foi digitado na conversa.',
  notCleared: 'A conferência pela pesquisa terminou, mas a pesquisa do WhatsApp não ficou vazia: o contato não foi aberto.',
  // Sessão 4.3, check_new_chat {number}: as mesmas falhas, ditas para um número (nunca o número).
  unreadNumber: 'Já existe uma conversa com esse número com mensagens não lidas (vista na lista ou na pesquisa do WhatsApp).' + NOTHING_OPENED,
  homonymsNumber: (n: number): string =>
    n + ' conversas com esse número na pesquisa do WhatsApp (nenhuma com mensagens não lidas): não dá para saber qual delas o número ' +
    'abriria.' + NOTHING_OPENED,
  incompleteNumber:
    'A pesquisa do WhatsApp mostrou mais conversas do que as desenhadas na tela: não dá para conferir todas as com esse número.' +
    NOTHING_OPENED,
  notClearedNumber: 'A conferência pela pesquisa terminou, mas a pesquisa do WhatsApp não ficou vazia: a conversa com o número não foi aberta.',
  /** Pela pesquisa do número, uma conversa não lida fora de "Mensagens" que não deu para ligar ao número (falha fechada). */
  unreadInNumberSearch:
    'A pesquisa do WhatsApp pelo número mostrou uma conversa com mensagens não lidas (pode ser a desse número, mostrada com outro ' +
    'nome): abrir a conversa nova poderia marcá-las como lidas.' + NOTHING_OPENED + ' Leia as não lidas no WhatsApp e tente de novo.',
} as const;

/**
 * Exatamente um: name (contato salvo, casa pelo nome dobrado) ou number (sessão 4.3: canônico, casa pelos dígitos e, com um title
 * sem forma de telefone, também pelo título do perfil confirmado, dobrado).
 */
export type CheckNewChatOptions = ({ name: string; open?: true | undefined; number?: undefined; title?: undefined } | { number: string; title?: string | undefined; name?: undefined; open?: undefined }) & {
  /** Prazo do método inteiro, contado do começo (padrão CHECK_NEW_CHAT_DEADLINE_MS). */
  deadlineMs?: number;
};

/**
 * O filtro ligado na fileira acima da lista: 'all' ("Tudo"), 'unread' ("Não lidas"), 'other' (outro, como "Grupos" ou uma lista do
 * usuário) ou null (sem a fileira, ou não dá para saber qual está ligado).
 */
export type ActiveFilter = 'all' | 'unread' | 'other' | null;

/** O que o check_new_chat precisa da página: a da busca de uma linha e o filtro ligado. Fácil de imitar nos testes. */
export type CheckNewChatPage<E> = FindChatRowPage<E> & {
  activeFilter(): ActiveFilter;
  /** Sessão 4.16, para abrir a conversa achada: a página do open_chat e se a conversa aberta é de uma pessoa (null: não dá para saber). */
  opener?: { page: OpenChatPage<E>; person(): boolean | null };
};

/** Sessão 4.16: o mínimo de prazo para ainda clicar na conversa achada (olhar, clicar e ela carregar). */
const OPEN_FOUND_MIN_MS = 4_000;
/** E quanto esperar o cabeçalho dizer se é uma pessoa. */
const PERSON_WAIT_MS = 1_500;

/** A linha diz que há mensagem não lida: contagem, bolinha ou menção (@, que é de uma mensagem não lida). */
function unreadItem(item: ChatRow['item']): boolean {
  return isUnread(item) || item.mention === true;
}

/**
 * Confere, sem clicar em nada, que abrir a conversa com o contato `name` pelo "Nova conversa" não marcaria como lidas mensagens de
 * uma conversa que já existe:
 * 1. prepara a lista (sessão 4.5, readyChatList): um painel aberto por cima dela é fechado pelo botão de voltar dele e o texto da
 *    pesquisa da lista é apagado, com a lista de volta conferida; se não der (SEARCH_NOT_EMPTY, CHAT_LIST_NOT_FOUND, TAB_HIDDEN),
 *    nenhuma linha é lida;
 * 2. uma linha montada da lista com o nome (sem maiúsculas nem acentos) não lida: CHAT_UNREAD, nada digitado;
 * 3. aba em segundo plano: TAB_HIDDEN; um filtro da lista ligado que não é "Tudo" nem "Não lidas" (ou sem saber qual): CHAT_OPEN_FAILED;
 *    sem a caixa de pesquisa: SEARCH_NOT_FOUND (nada digitado);
 * 4. digita o nome na pesquisa e espera os resultados (não vieram: SEARCH_INTERRUPTED). Qualquer linha dos resultados fora da seção
 *    "Mensagens" com o nome e não lida: CHAT_UNREAD; uma linha fora de "Mensagens" sem nome legível: CHAT_AMBIGUOUS; mais de uma
 *    conversa com o nome na seção "Conversas" (sem o cabeçalho dela, em qualquer seção fora de "Mensagens"): CHAT_AMBIGUOUS; grid
 *    vazio sem a contagem 0: SEARCH_INTERRUPTED (sessão 4.9: a não ser o estado vazio da pesquisa, visto ao vivo, sem grid nem
 *    aria-rowcount: o contêiner search-no-chats-or-contacts-container com o texto conhecido, com a caixa ainda exatamente com o
 *    texto digitado e igual numa segunda leitura, vale como nenhuma conversa); a seção sem prova de estar inteira: CHAT_AMBIGUOUS;
 *    senão, existing (uma conversa lida com o nome) ou não;
 * 5. limpa a pesquisa sempre (também numa falha ou exceção) e espera a lista voltar; se a caixa não ficou vazia, falha (o sucesso
 *    vira CHAT_OPEN_FAILED), e a mensagem diz como ela ficou.
 * Com number (sessão 4.3, o número canônico de um rascunho com newNumber), o mesmo, digitando o número na pesquisa e casando as
 * linhas pelos dígitos do título (phoneDigits igual aos dígitos do número) em vez do nome dobrado; as mensagens dizem "número". Com
 * title (o título do perfil confirmado) sem forma de telefone, uma linha com esse título dobrado também é a conversa (a de uma conta
 * comercial aparece na lista pelo nome): não lida, CHAT_UNREAD; mais de uma, CHAT_AMBIGUOUS. E, falha fechada, qualquer linha não
 * lida dos resultados da pesquisa pelo número fora de "Mensagens" (que não deu para ligar ao número): CHAT_UNREAD.
 */
export async function checkNewChat<E>(page: CheckNewChatPage<E>, pace: Pace, opts: CheckNewChatOptions): Promise<CheckNewChatResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? CHECK_NEW_CHAT_DEADLINE_MS);
  // Sessão 4.5: a lista é preparada antes de ler (painel por cima fechado, pesquisa apagada); vale também para o número (sessão 4.3).
  const notReady = await readyChatList(page, pace);
  if (notReady) return fail(notReady.error.code, CHECK_MSG.notReady + notReady.error.message);
  // Um nome: sem maiúsculas nem acentos (foldName, que parte da chatNameKey: o FE0E/FE0F também não conta, sessão 4.5). Um número
  // (sessão 4.3): a linha cujo título tem forma de telefone com os mesmos dígitos (phoneDigits); a pesquisa recebe o número canônico.
  const byNumber = opts.number !== undefined;
  const text = opts.number ?? opts.name;
  const folded = foldName(text);
  const digits = byNumber ? text.slice(1) : '';
  // Com número, o título do perfil confirmado casa pelo nome dobrado só se não tiver forma de telefone (um número no título já é
  // coberto pelos dígitos; um título com forma de telefone e outros dígitos não é a conversa).
  const titleFolded = byNumber && opts.title !== undefined && phoneDigits(opts.title) === null ? foldName(opts.title) : null;
  const same = byNumber
    ? (item: ChatRow['item']): boolean =>
      phoneDigits(item.name) === digits || (titleFolded !== null && titleFolded !== '' && foldName(item.name) === titleFolded)
    : (item: ChatRow['item']): boolean => foldName(item.name) === folded;
  const msg = byNumber
    ? { unread: CHECK_MSG.unreadNumber, homonyms: CHECK_MSG.homonymsNumber, incomplete: CHECK_MSG.incompleteNumber, notCleared: CHECK_MSG.notClearedNumber }
    : { unread: CHECK_MSG.unread, homonyms: CHECK_MSG.homonyms, incomplete: CHECK_MSG.incomplete, notCleared: CHECK_MSG.notCleared };
  if (page.rows().some((r) => same(r.item) && unreadItem(r.item))) return fail(ErrorCode.CHAT_UNREAD, msg.unread);
  if (page.isHidden()) return fail(ErrorCode.TAB_HIDDEN, CHECK_MSG.hidden);
  // Com outro filtro ligado (ou sem saber qual), a pesquisa pode esconder a conversa: falha fechada, sem mexer no filtro.
  const filter = page.activeFilter();
  if (filter !== 'all' && filter !== 'unread') return fail(ErrorCode.CHAT_OPEN_FAILED, CHECK_MSG.filter);
  const search = page.search;
  const query = searchQuery(text);
  if (!search || query === '') return fail(ErrorCode.SEARCH_NOT_FOUND, CHECK_MSG.noSearch);
  const box = search.box;
  const sigBefore = box.resultsSignature();
  let typedOurs = false;
  let cleaned: ClearSearchResult | null = null;
  const clear = async (): Promise<ClearSearchResult | null> => {
    if (!typedOurs || cleaned !== null) return cleaned;
    const sigDuring = box.resultsSignature();
    cleaned = await clearSearch(box, pace, { ours: query });
    if (cleaned.empty) await waitSearchResults(box, pace, { before: sigDuring, timeoutMs: FIND_SEARCH.clearWaitMs, stableMs: 300 });
    return cleaned;
  };
  /**
   * Sessão 4.9: o estado vazio da pesquisa vale como "nenhuma conversa" só sem linha nenhuma e sem aria-rowcount, com o contêiner e o
   * texto conhecido (emptyState), a caixa exatamente com o texto digitado e tudo igual numa segunda leitura um pouco depois (a mesma
   * assinatura do painel). Qualquer outra coisa segue como antes (SEARCH_INTERRUPTED). Sem tempo para a segunda leitura, também.
   */
  const emptyStateConfirmed = async (first: SearchInspection): Promise<boolean> => {
    if (first.rows !== 0 || first.total !== null || first.emptyState !== true || box.value() !== query) return false;
    if (pace.now() + CHECK_EMPTY_STATE_RECHECK_MS > deadline - FIND_SEARCH.clearReserveMs) return false;
    const sig = box.resultsSignature();
    await pace.sleep(CHECK_EMPTY_STATE_RECHECK_MS);
    const again = search.inspect?.();
    return again !== undefined && again.rows === 0 && again.total === null && again.emptyState === true && box.value() === query &&
      box.resultsSignature() === sig;
  };
  /**
   * Sessão 4.16: abre dos resultados a conversa achada (ou vê que ela já está aberta). Só se é a única linha com o nome fora de
   * "Mensagens", com todas montadas: um contato com o mesmo nome, sem conversa, apareceria em outra seção. Um grupo com esse nome só se
   * revela depois de aberto (ele está lido, nada se perde): aí, como sem essa certeza, quem chama segue por "Nova conversa".
   */
  const openFound = async (chats: readonly ChatRowHandle<E>[], elsewhere: number, seen: SearchInspection | undefined): Promise<CheckNewChatResult | Failure> => {
    const existing = { existing: true };
    const op = page.opener;
    const [row] = chats;
    if (!op || !row || chats.length !== 1 || elsewhere !== 1 || seen?.othersComplete !== true) return existing;
    const until = deadline - FIND_SEARCH.clearReserveMs;
    if (until - pace.now() < OPEN_FOUND_MIN_MS) return existing;
    const current = op.page.headerTitle();
    let name = current !== null && sameChatName(current, row.item.name) ? cleanText(current) : null;
    const clicked = name === null;
    if (name === null) {
      const r = await clickFound(op.page, pace, { name: text, allowUnread: false }, {
        row, viaSearch: true, restore: async () => {}, clearSearch: async () => null,
        inResults: () => search.results().some((x) => x.el === row.el),
      }, until, { hidden: false, titleMatches: (t) => foldName(t) === folded });
      if ('ok' in r) return fail(r.error.code, r.error.code === ErrorCode.CHAT_UNREAD ? msg.unread : r.error.message);
      name = r.name;
    }
    const personUntil = Math.min(pace.now() + PERSON_WAIT_MS, until);
    while (op.person() === null && pace.now() < personUntil) await pace.sleep(100);
    if (op.person() !== true) return existing;
    return { existing: true, chat: name, opened: clicked, ...(page.isHidden() ? { tabHidden: true as const } : {}) };
  };
  let verdict: CheckNewChatResult | Failure;
  try {
    // A digitação termina a tempo de sobrarem a espera dos resultados e a reserva da limpeza.
    const typeEnd = Math.min(t0 + FIND_SEARCH.typeMaxMs, deadline - FIND_SEARCH.resultsWaitMs - FIND_SEARCH.clearReserveMs);
    const typed = await typeSearchQuery(box, pace, query, t0, typeEnd);
    if (typed === 'unavailable') return fail(ErrorCode.SEARCH_NOT_FOUND, CHECK_MSG.noSearch);
    // A digitação que parou no meio já limpou o que era nosso, e a mensagem diz como a caixa ficou.
    if (typed !== 'typed') return fail(typed.error.code, typed.error.message + NOTHING_OPENED);
    typedOurs = true;
    const waited = await waitSearchResults(box, pace, { before: sigBefore, timeoutMs: FIND_SEARCH.resultsWaitMs });
    if (waited.reason !== 'changed') {
      verdict = fail(ErrorCode.SEARCH_INTERRUPTED, CHECK_MSG.interrupted(waited.reason === 'quiet' ? 'a lista não mudou' : 'a lista não parou de mudar'));
    } else {
      const chats = search.results().filter((r) => same(r.item));
      const seen = search.inspect?.();
      const elsewhere = (seen?.items ?? []).filter(same);
      // Sem o cabeçalho "Conversas" (rótulo mudou? outro idioma?), as homônimas são contadas em todas as seções fora de "Mensagens".
      const named = seen === undefined || seen.chatsHeader ? chats.length : Math.max(chats.length, elsewhere.length);
      if (chats.some((r) => unreadItem(r.item)) || elsewhere.some(unreadItem)) verdict = fail(ErrorCode.CHAT_UNREAD, msg.unread);
      // Número (falha fechada): a pesquisa pelo número inteiro só deveria mostrar a conversa dele; uma conversa não lida fora de
      // "Mensagens" que não casou (outro nome de perfil, um grupo com o número) pode ser ela, e não é aberta pelas costas do usuário.
      else if (byNumber && (search.results().some((r) => unreadItem(r.item)) || (seen?.items ?? []).some(unreadItem))) {
        verdict = fail(ErrorCode.CHAT_UNREAD, CHECK_MSG.unreadInNumberSearch);
      } else if (seen !== undefined && seen.unreadable > 0) verdict = fail(ErrorCode.CHAT_AMBIGUOUS, CHECK_MSG.unreadable(seen.unreadable));
      else if (named > 1) verdict = fail(ErrorCode.CHAT_AMBIGUOUS, msg.homonyms(named));
      // Nenhuma linha de resultado (só cabeçalhos, ou nada): só vale como "nenhum resultado" com a contagem do grid em 0 (senão pode
      // ser um estado de carregamento).
      else if (seen !== undefined && seen.rows === 0) {
        verdict = seen.total === 0 || (await emptyStateConfirmed(seen)) ? { existing: false } : fail(ErrorCode.SEARCH_INTERRUPTED, CHECK_MSG.noResults);
      }
      else if (!search.complete()) verdict = fail(ErrorCode.CHAT_AMBIGUOUS, msg.incomplete);
      else verdict = opts.open === true && named === 1 ? await openFound(chats, elsewhere.length, seen) : { existing: named === 1 };
    }
  } catch (e) {
    // Exceção no meio: pode ter digitado; a limpeza só apaga o nosso texto (ou um começo dele).
    typedOurs = true;
    await clear().catch(() => null);
    throw e;
  }
  const c = await clear();
  if (c === null || c.empty) return verdict;
  // A pesquisa não ficou vazia: falha fechada (o open_contact não roda), dizendo como a caixa ficou.
  if ('ok' in verdict) return fail(verdict.error.code, verdict.error.message + searchStateTail(c));
  return fail(ErrorCode.CHAT_OPEN_FAILED, (verdict.chat === undefined ? msg.notCleared : CHECK_MSG.notClearedOpen) + searchStateTail(c));
}

/** O filtro ligado, pelos botões da fileira (só lê; nunca clica). Nenhum ou mais de um ligado, ou sem a fileira: null. */
export function readActiveFilter(chips: readonly { label: string; pressed: boolean }[]): ActiveFilter {
  const pressed = chips.filter((c) => c.pressed);
  if (pressed.length !== 1) return null;
  const label = pressed[0]!.label;
  return ALL_FILTER_LABELS.has(label) ? 'all' : UNREAD_FILTER_LABELS.has(label) ? 'unread' : 'other';
}

/** A conversa aberta é de uma pessoa (true) ou de outra coisa, como um grupo (false), pelo botão do cabeçalho; null sem ele ou sem rótulo. */
export function openedIsPerson(doc: Document): boolean | null {
  const header = queryFirst(doc, CONVERSATION_SELECTORS.header);
  const label = cleanText((header && queryFirst(header, CONTACT_INFO_SELECTORS.headerButton)?.getAttribute('aria-label')) ?? '');
  return label === '' ? null : PERSON_HEADER_LABELS.has(label);
}

/** Resposta do content script ao check_new_chat (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerCheckNewChat(
  doc: Document, rawParams: unknown, pace: Pace = realPace, editor?: SearchEditor,
): Promise<CheckNewChatResult | Failure> {
  const parsed = checkNewChatParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(
      ErrorCode.BAD_REQUEST,
      'Parâmetros inválidos para check_new_chat (exatamente um: name, o nome de um contato salvo, sem @, sem forma de telefone; ou number, ' +
        'o número na forma canônica, com title opcional, o título do perfil confirmado).',
    );
  }
  const target = 'number' in parsed.data
    ? { number: parsed.data.number, ...(parsed.data.title === undefined ? {} : { title: parsed.data.title }) }
    : { name: parsed.data.name, ...(parsed.data.open ? { open: true as const } : {}) };
  const opens = 'open' in target;
  return exclusive(async () => {
    // Marca de abertura do envio aprovado (baseline.ts), como no open_contact: apagada no começo, anotada só se a conversa ficou aberta.
    if (opens) clearOpenMark();
    const start = pace.now();
    // Sessão 4.5: a preparação da lista e só depois a página (a lista e o scroller); o tempo dela sai do prazo.
    const ready = await preparedPage(doc, pace, editor, () => domOpenChatPage(doc, editor),
      'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).' + NOTHING_OPENED);
    if ('ok' in ready) return fail(ready.error.code, ready.error.code === ErrorCode.CHAT_LIST_NOT_FOUND && ready.error.message.endsWith(NOTHING_OPENED)
      ? ready.error.message : CHECK_MSG.notReady + ready.error.message);
    const filters = domFilterPage(doc, pace);
    const page: CheckNewChatPage<Element> = {
      ...ready.page, activeFilter: () => readActiveFilter(filters.chips()), opener: { page: ready.page, person: () => openedIsPerson(doc) },
    };
    const r = await checkNewChat(page, pace, { ...target, deadlineMs: CHECK_NEW_CHAT_DEADLINE_MS - ready.spentMs });
    if (!('ok' in r) && r.chat !== undefined) {
      await markOpenedSettled(doc, r.chat, pace, {
        fresh: r.opened === true, hidden: r.tabHidden === true || doc.visibilityState === 'hidden',
        endBy: start + CHECK_NEW_CHAT_DEADLINE_MS + OPEN_MARK_SETTLE.overDeadlineMs,
      });
    }
    return r;
  });
}
