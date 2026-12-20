// Conferência das não lidas antes de uma conversa nova (sessão 4.6): o método check_new_chat da bridge, o passo do aceite e do envio
// com newChat que vem antes do open_contact. Procura o nome pela pesquisa da lista de conversas (a mesma digitação de pessoa do
// findChatRow, sessão 1.6), lê os resultados e SEMPRE limpa a pesquisa; nunca clica numa linha, nunca abre conversa, nunca toca a
// caixa de texto. Falha fechada: na dúvida (aba escondida, sem pesquisa, resultados que não vêm ou que não dá para conferir inteiros,
// pesquisa que não ficou limpa), o fluxo para antes do open_contact. As mensagens trazem só contagens, nunca nomes lidos da tela.
// Não é tool do MCP.
import { CHECK_NEW_CHAT_DEADLINE_MS, ErrorCode, checkNewChatNameParamsSchema } from '@zap/shared';
import type { CheckNewChatResult, ProtocolError } from '@zap/shared';
import { domFilterPage } from './chatfilter';
import { isUnread, realPace } from './chatlist';
import type { ChatRow, Pace } from './chatlist';
import { exclusive } from './lock';
import { FIND_SEARCH, domOpenChatPage, foldName, searchHasText, searchStateTail, typeSearchQuery } from './openchat';
import type { FindChatRowPage } from './openchat';
import { ALL_FILTER_LABELS, UNREAD_FILTER_LABELS } from './selectors';
import { clearSearch, searchQuery, waitSearchResults } from './search';
import type { ClearSearchResult, SearchEditor } from './search';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Fim comum das mensagens: nada foi aberto. */
const NOTHING_OPENED = ' Nada foi clicado nem aberto.';

export const CHECK_MSG = {
  searchNotEmpty:
    'A caixa de pesquisa do WhatsApp tem texto (o usuário pode estar usando): não dá para conferir se a conversa já existe com mensagens ' +
    'não lidas, e não mexi nela.' + NOTHING_OPENED + ' Limpe a pesquisa do WhatsApp e tente de novo.',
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
  notCleared: 'A conferência pela pesquisa terminou, mas a pesquisa do WhatsApp não ficou vazia: o contato não foi aberto.',
} as const;

export interface CheckNewChatOptions {
  name: string;
  /** Prazo do método inteiro, contado do começo (padrão CHECK_NEW_CHAT_DEADLINE_MS). */
  deadlineMs?: number;
}

/**
 * O filtro ligado na fileira acima da lista: 'all' ("Tudo"), 'unread' ("Não lidas"), 'other' (outro, como "Grupos" ou uma lista do
 * usuário) ou null (sem a fileira, ou não dá para saber qual está ligado).
 */
export type ActiveFilter = 'all' | 'unread' | 'other' | null;

/** O que o check_new_chat precisa da página: a da busca de uma linha e o filtro ligado. Fácil de imitar nos testes. */
export type CheckNewChatPage<E> = FindChatRowPage<E> & { activeFilter(): ActiveFilter };

/** A linha diz que há mensagem não lida: contagem, bolinha ou menção (@, que é de uma mensagem não lida). */
function unreadItem(item: ChatRow['item']): boolean {
  return isUnread(item) || item.mention === true;
}

/**
 * Confere, sem clicar em nada, que abrir a conversa com o contato `name` pelo "Nova conversa" não marcaria como lidas mensagens de
 * uma conversa que já existe:
 * 1. caixa de pesquisa com texto: SEARCH_NOT_EMPTY, nada tocado;
 * 2. uma linha montada da lista com o nome (sem maiúsculas nem acentos) não lida: CHAT_UNREAD, nada digitado;
 * 3. aba em segundo plano: TAB_HIDDEN; um filtro da lista ligado que não é "Tudo" nem "Não lidas" (ou sem saber qual): CHAT_OPEN_FAILED;
 *    sem a caixa de pesquisa: SEARCH_NOT_FOUND (nada digitado);
 * 4. digita o nome na pesquisa e espera os resultados (não vieram: SEARCH_INTERRUPTED). Qualquer linha dos resultados fora da seção
 *    "Mensagens" com o nome e não lida: CHAT_UNREAD; uma linha fora de "Mensagens" sem nome legível: CHAT_AMBIGUOUS; mais de uma
 *    conversa com o nome na seção "Conversas" (sem o cabeçalho dela, em qualquer seção fora de "Mensagens"): CHAT_AMBIGUOUS; grid
 *    vazio sem a contagem 0: SEARCH_INTERRUPTED; a seção sem prova de estar inteira: CHAT_AMBIGUOUS; senão, existing (uma conversa
 *    lida com o nome) ou não;
 * 5. limpa a pesquisa sempre (também numa falha ou exceção) e espera a lista voltar; se a caixa não ficou vazia, falha (o sucesso
 *    vira CHAT_OPEN_FAILED), e a mensagem diz como ela ficou.
 */
export async function checkNewChat<E>(page: CheckNewChatPage<E>, pace: Pace, opts: CheckNewChatOptions): Promise<CheckNewChatResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? CHECK_NEW_CHAT_DEADLINE_MS);
  if (searchHasText(page)) return fail(ErrorCode.SEARCH_NOT_EMPTY, CHECK_MSG.searchNotEmpty);
  // Sem maiúsculas nem acentos (foldName, que parte da chatNameKey: o FE0E/FE0F também não conta, sessão 4.5).
  const folded = foldName(opts.name);
  const same = (item: ChatRow['item']): boolean => foldName(item.name) === folded;
  if (page.rows().some((r) => same(r.item) && unreadItem(r.item))) return fail(ErrorCode.CHAT_UNREAD, CHECK_MSG.unread);
  if (page.isHidden()) return fail(ErrorCode.TAB_HIDDEN, CHECK_MSG.hidden);
  // Com outro filtro ligado (ou sem saber qual), a pesquisa pode esconder a conversa: falha fechada, sem mexer no filtro.
  const filter = page.activeFilter();
  if (filter !== 'all' && filter !== 'unread') return fail(ErrorCode.CHAT_OPEN_FAILED, CHECK_MSG.filter);
  const search = page.search;
  const query = searchQuery(opts.name);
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
      if (chats.some((r) => unreadItem(r.item)) || elsewhere.some(unreadItem)) verdict = fail(ErrorCode.CHAT_UNREAD, CHECK_MSG.unread);
      else if (seen !== undefined && seen.unreadable > 0) verdict = fail(ErrorCode.CHAT_AMBIGUOUS, CHECK_MSG.unreadable(seen.unreadable));
      else if (named > 1) verdict = fail(ErrorCode.CHAT_AMBIGUOUS, CHECK_MSG.homonyms(named));
      // Nenhuma linha de resultado (só cabeçalhos, ou nada): só vale como "nenhum resultado" com a contagem do grid em 0 (senão pode
      // ser um estado de carregamento).
      else if (seen !== undefined && seen.rows === 0) verdict = seen.total === 0 ? { existing: false } : fail(ErrorCode.SEARCH_INTERRUPTED, CHECK_MSG.noResults);
      else if (!search.complete()) verdict = fail(ErrorCode.CHAT_AMBIGUOUS, CHECK_MSG.incomplete);
      else verdict = { existing: named === 1 };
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
  return fail(ErrorCode.CHAT_OPEN_FAILED, CHECK_MSG.notCleared + searchStateTail(c));
}

/** O filtro ligado, pelos botões da fileira (só lê; nunca clica). Nenhum ou mais de um ligado, ou sem a fileira: null. */
export function readActiveFilter(chips: readonly { label: string; pressed: boolean }[]): ActiveFilter {
  const pressed = chips.filter((c) => c.pressed);
  if (pressed.length !== 1) return null;
  const label = pressed[0]!.label;
  return ALL_FILTER_LABELS.has(label) ? 'all' : UNREAD_FILTER_LABELS.has(label) ? 'unread' : 'other';
}

/** Resposta do content script ao check_new_chat (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerCheckNewChat(
  doc: Document, rawParams: unknown, pace: Pace = realPace, editor?: SearchEditor,
): Promise<CheckNewChatResult | Failure> {
  const parsed = checkNewChatNameParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para check_new_chat (name: o nome de um contato salvo, sem @, sem forma de telefone).');
  }
  const base = domOpenChatPage(doc, editor);
  if (!base) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, 'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).' + NOTHING_OPENED);
  const filters = domFilterPage(doc, pace);
  const page: CheckNewChatPage<Element> = { ...base, activeFilter: () => readActiveFilter(filters.chips()) };
  return exclusive(() => checkNewChat(page, pace, { name: parsed.data.name }));
}
