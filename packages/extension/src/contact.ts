// Abre a conversa com um CONTATO SALVO como uma pessoa (sessão 4.2): clica no botão "Nova conversa", digita o nome na pesquisa do
// painel, espera os resultados pararem de mudar, confere que exatamente uma linha da seção de contatos tem esse nome (sem
// maiúsculas nem acentos) e clica nela. Sem nenhum cabeçalho de seção na lista (o que a sonda de 2026-12-20 mostrou com o nome
// de um contato digitado), as linhas contam como contatos; veja matchContacts. Nunca usa o título do cabeçalho como atalho: o contato é sempre conferido no painel.
// Digita só na pesquisa do painel, um caractere por vez (execCommand insertText, sem eventos de tecla), e nunca aperta a tecla de
// confirmar (no painel ela abriria o primeiro resultado): termina sempre com um clique de pessoa na linha conferida.
// Em toda falha depois de abrir o painel, fecha o painel pelo botão Voltar sem clicar em nenhuma linha. As mensagens de erro
// trazem só contagens: nunca nomes, títulos ou cabeçalhos lidos da tela.
// Não é tool do MCP: é o método open_contact da bridge, o primeiro passo do aceite e do envio de um rascunho com newChat.
// O condutor do painel (startPanelRun, searchInPanel, clickResultAndWait) e a página (domContactPage) servem também ao lookup_number e
// ao open_number da sessão 4.3 (number.ts), cada um com as próprias mensagens e a própria conferência dos resultados.
import { CONTACT_RESULTS_MAX, ErrorCode, OPEN_CONTACT_DEADLINE_MS, contactNameSchema, openContactParamsSchema } from '@zap/shared';
import type { OpenContactResult, ProtocolError } from '@zap/shared';
import { OPEN_MARK_SETTLE, clearOpenMark, markOpenedSettled } from './baseline';
import { between, cleanText, isUnread, readChatRow, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { TYPING_PACE, graphemes } from './draft';
import { domListPrepPage, prepareChatList } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE, MIN_WAIT_AFTER_CLICK_MS, foldName, humanClick, readHeaderTitle, waitForOpen } from './openchat';
import { CHAT_LIST_SELECTORS, CONTACT_SECTION_LABELS, CONVERSATION_SELECTORS, NEW_CHAT_SELECTORS, plainText, queryAllFirst, queryFirst } from './selectors';

export type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Quanto esperar o painel "Nova conversa" mostrar a pesquisa dele (cortado ao prazo). */
export const CONTACT_PANEL_WAIT_MS = 6_000;
/** Quanto esperar a conversa abrir depois do clique na linha (cortado ao prazo). */
export const CONTACT_OPEN_WAIT_MS = 8_000;
/** Tempo máximo digitando o nome; faltando tempo, o resto vai sem pausas (ainda um caractere por vez). */
export const CONTACT_TYPING_BUDGET_MS = 8_000;
/**
 * Espera dos resultados da pesquisa: no mínimo minWaitMs depois do último caractere e, depois, até duas leituras seguidas (com
 * gapMs entre elas) darem a mesma lista; no máximo maxWaitMs (cortado ao prazo). Resultados ainda pendentes (ContactResults.pending,
 * sessão 4.9: só a página do número os marca) só assentam depois de pendingMinMs da primeira leitura (ou no fim da espera): quase a
 * espera inteira, porque o WhatsApp pode demorar a responder a pesquisa de um número, e assentar cedo daria um NUMBER_NOT_FOUND
 * enganoso (revisão da sessão 4.9).
 */
export const CONTACT_RESULTS_WAIT = { minWaitMs: 800, gapMs: 400, maxWaitMs: 5_000, pendingMinMs: 4_500 } as const;
const POLL_MS = 150;

/** Um item da lista de resultados do painel, na ordem da tela: um cabeçalho de seção ou uma linha. */
export type ContactItem<E> =
  | {
    kind: 'header';
    text: string;
    /** Sessão 4.9: o cabeçalho do bloco solto, fora da lista de contatos (só a página do número o lê; o open_contact não o usa). */
    loose?: boolean;
  }
  | {
    kind: 'row';
    el: E;
    /** O nome da linha (atributo title), ou null se não deu para ler. */
    title: string | null;
    /** A linha da própria pessoa (rótulo "(você)"): nunca é candidata. */
    self: boolean;
    /**
     * A linha de baixo (o recado do contato, ou o que o WhatsApp mostra para um número; sessão 4.3), ou null sem ela. Ausente nas
     * páginas que não a leem: o open_contact não a usa.
     */
    subtitle?: string | null;
    /**
     * Sessão 4.9: a linha solta, fora da lista de contatos (a do número que não está nos contatos), e o botão "Adicionar aos
     * contatos" dela (exatamente um, senão null). Só a página do número os lê; o open_contact não os usa.
     */
    loose?: boolean;
    addContact?: E | null;
  };

/**
 * A lista de resultados como está montada. complete: dá para conferir todos os resultados (a lista não rola e os itens são
 * list-item-0..N-1, sem buracos). A lista é virtualizada: com ela rolando, um homônimo fora da parte montada passaria.
 */
export interface ContactResults<E> {
  items: ContactItem<E>[];
  complete: boolean;
  /**
   * Sessão 4.9: os resultados ainda podem estar carregando (a página do número: nem linha nem bloco solto, ou o cabeçalho do bloco
   * solto sem a linha). Não assentam antes de CONTACT_RESULTS_WAIT.pendingMinMs; depois, valem como estão.
   */
  pending?: boolean;
}

/**
 * A conversa aberta: o nó do cabeçalho (para saber se o WhatsApp redesenhou a conversa; null se o seletor do nó não o achou mas o
 * título foi lido) e o título dele.
 */
export interface OpenConversation<E> {
  node: E | null;
  title: string | null;
}

/** O que o open_contact precisa da página. Fácil de imitar nos testes. */
export interface ContactPage<E = unknown> {
  isHidden(): boolean;
  /** O botão "Nova conversa" e se ele está desabilitado. */
  newChatButton(): { el: E; disabled: boolean } | null;
  /** O painel está aberto e mostra a pesquisa dele. */
  hasSearch(): boolean;
  /** Clique de pessoa na pesquisa do painel, foco e o texto que já houver selecionado. true só se o foco ficou na pesquisa. */
  focusSearch(pace: Pace): Promise<boolean>;
  /** Insere texto na pesquisa com o foco (execCommand insertText). false se a pesquisa não está com o foco ou recusou. */
  insertText(s: string): boolean;
  /**
   * Sessão 4.5: apaga o texto que já estava na pesquisa do painel (com o foco nela: selecionar tudo + execCommand delete) e devolve
   * se ela ficou vazia. Sem isto (páginas de teste), o texto selecionado pelo focusSearch é substituído pelo primeiro caractere.
   */
  clearSearch?(): boolean;
  /** O texto da pesquisa do painel, ou null sem painel. */
  searchValue(): string | null;
  /** Os itens da lista de resultados, na ordem da tela, e se a lista está inteira; itens [] sem lista; null sem o painel. */
  results(): ContactResults<E> | null;
  /** O painel "Nova conversa" está montado (clicar num contato o fecha). */
  panelOpen(): boolean;
  /** O cabeçalho da conversa aberta agora, ou null sem conversa aberta. */
  conversation(): OpenConversation<E> | null;
  /** Botão de voltar do painel, ou null (painel fechado). */
  backButton(): E | null;
  /** A lista de conversas mostra essa conversa (linha montada) com não lidas? null se ela não está montada. */
  listedUnread(name: string): boolean | null;
  click(el: E, pace: Pace): Promise<void>;
  /**
   * Espera o cabeçalho ter um título que case, a área de mensagens existir e extra() ser verdade (o painel fechou e, se preciso, o
   * cabeçalho é outro); devolve o título, ou null no fim do prazo.
   */
  waitOpen(matches: (title: string) => boolean, extra: () => boolean, timeoutMs: number, pace: Pace): Promise<string | null>;
}

export interface OpenContactOptions {
  name: string;
  deadlineMs?: number;
  panelWaitMs?: number;
  openWaitMs?: number;
  typingBudgetMs?: number;
}

const SECTION_KEYS: ReadonlySet<string> = new Set([...CONTACT_SECTION_LABELS].map(foldName));

/**
 * Cabeçalho da seção de contatos: um rótulo conhecido (CONTACT_SECTION_LABELS, sem maiúsculas nem acentos) ou uma letra só / "#"
 * (o índice alfabético da lista de contatos). Qualquer outro cabeçalho ("Grupos", "Conversas"...) não é de contatos.
 */
export function isContactSection(header: string): boolean {
  const key = foldName(header);
  return SECTION_KEYS.has(key) || /^(?:\p{L}|#)$/u.test(key);
}

/** O que a lista de resultados diz sobre o nome pedido. */
export interface ContactMatch<E> {
  /** Linhas de resultado (fora a "(você)" e os cabeçalhos). */
  rows: number;
  /** Linhas com o nome, na seção de contatos. */
  candidates: { el: E; title: string }[];
  /** Linhas com o nome fora da seção de contatos (numa lista com cabeçalhos: antes do primeiro, sob outro) ou a "(você)". */
  others: number;
  /** Linhas (fora a "(você)") cujo nome não deu para ler: podem ser o contato. */
  unreadable: number;
}

/**
 * Classifica os resultados.
 * - A lista tem algum cabeçalho de seção: a seção de cada linha é a do último cabeçalho antes dela; uma linha antes do primeiro
 *   cabeçalho, ou sob um cabeçalho que não é de contatos, não é contato.
 * - A lista não tem cabeçalho nenhum: as linhas (fora a "(você)") contam como contatos. Foi o que a sonda de 2026-12-20 mostrou
 *   com o nome de um contato salvo digitado na pesquisa: um item só (list-item-0, a linha do contato) e nenhum section-header,
 *   nem "Contatos" nem letra. Antes, uma linha sem cabeçalho antes dela nunca era contato, e o open_contact nunca abria nada.
 * Risco (achado do revisor, item 7 do dom-map): uma linha de @nome de usuário ou de um perfil fora dos contatos sem cabeçalho
 * próprio, numa lista sem cabeçalhos, contaria como contato. A sonda não mostrou essa linha, nem um sinal na linha que separe
 * contato de não contato (a linha de contato é só avatar, título e recado). Mitigação: o nome tem que casar inteiro (foldName) com
 * o pedido pelo usuário, uma linha só com ele (e, sem cabeçalho nenhum, ela tem que ser o único resultado: openContact), sem forma de telefone, a lista inteira e sem linha ilegível, a releitura antes do
 * clique, e depois do clique o painel fechado e o cabeçalho com esse nome. Um cabeçalho que aparecer até a releitura muda a
 * classificação e cancela o clique.
 */
export function matchContacts<E>(items: readonly ContactItem<E>[], name: string): ContactMatch<E> {
  const key = foldName(name);
  const out: ContactMatch<E> = { rows: 0, candidates: [], others: 0, unreadable: 0 };
  // Sem cabeçalho nenhum na lista, todas as linhas são da "seção" de contatos; com algum, começa fora dela.
  let inContacts = !items.some((item) => item.kind === 'header');
  for (const item of items) {
    if (item.kind === 'header') {
      inContacts = isContactSection(item.text);
      continue;
    }
    if (!item.self) out.rows++;
    if (item.title === null) {
      if (!item.self) out.unreadable++;
      continue;
    }
    if (foldName(item.title) !== key) continue;
    if (!item.self && inContacts) out.candidates.push({ el: item.el, title: item.title });
    else out.others++;
  }
  return out;
}

/** A lista de resultados não tem cabeçalho de seção nenhum. */
function headerless<E>(items: readonly ContactItem<E>[]): boolean {
  return !items.some((i) => i.kind === 'header');
}

/** Forma comparável de uma lista de resultados (para saber se ela parou de mudar). Fica só na memória. */
function resultsKey<E>(r: ContactResults<E>): string {
  return JSON.stringify([r.complete, r.items.map((i) => (i.kind === 'header' ? ['h', i.text] : ['r', i.title, i.self]))]);
}

export const MSG = {
  noButton: 'Não achei o botão "Nova conversa" no topo da lista; nada foi clicado.',
  disabled: 'O botão "Nova conversa" está desabilitado no WhatsApp Web agora; nada foi clicado. Tente de novo mais tarde.',
  noSearch: 'O painel "Nova conversa" não mostrou a pesquisa de contatos; fechei o painel sem abrir nada.',
  noFocus: 'Não consegui pôr o foco na pesquisa do painel "Nova conversa"; fechei o painel sem abrir nada.',
  rejected: 'A pesquisa do painel "Nova conversa" não aceitou o texto; fechei o painel sem abrir nada.',
  notTyped: 'A pesquisa do painel "Nova conversa" não ficou com o nome digitado (o foco saiu?); fechei o painel sem abrir nada.',
  notCleared: 'A pesquisa do painel "Nova conversa" já tinha texto e não consegui apagá-lo; fechei o painel sem abrir nada.',
  headerless: (n: number): string =>
    'A pesquisa mostrou ' + n + ' resultados sem nenhum cabeçalho de seção: sem saber quais são contatos salvos, só abro quando o contato ' +
    'é o único resultado; fechei o painel sem abrir nada. Peça ao usuário o nome completo do contato como está salvo.',
  lateTyping: 'O tempo acabou enquanto eu digitava o nome na pesquisa (página lenta?); fechei o painel sem abrir nada.',
  panelGone: 'O painel "Nova conversa" fechou antes de eu conferir os resultados; nada foi aberto.',
  unstable: 'Os resultados da pesquisa não pararam de mudar; fechei o painel sem abrir nada.',
  tooMany: (n: number): string =>
    'A pesquisa mostrou resultados demais para conferir (' + n + ' linhas, o máximo é ' + CONTACT_RESULTS_MAX + '); fechei o painel sem ' +
    'abrir nada. Peça ao usuário o nome completo do contato como está salvo.',
  others: (n: number): string =>
    n + ' linha(s) com esse nome fora da seção de contatos (grupo, número não salvo ou a própria pessoa); fechei o painel sem abrir ' +
    'nada. Peça ao usuário o nome completo do contato como está salvo.',
  homonyms: (n: number): string =>
    n + ' contatos com esse nome; fechei o painel sem abrir nada. Peça ao usuário o nome completo do contato como está salvo.',
  notFound: (rows: number): string =>
    'Nenhum contato salvo com esse nome entre os ' + rows + ' resultado(s) da pesquisa; fechei o painel sem abrir nada.',
  incomplete: 'A lista de resultados da pesquisa rola ou não está inteira na tela: resultados demais para conferir; fechei o painel sem ' +
    'abrir nada. Peça ao usuário o nome completo do contato como está salvo.',
  unreadable: (n: number): string =>
    n + ' linha(s) de resultado sem nome legível (podem ser esse contato); fechei o painel sem abrir nada.',
  phone: 'O resultado com esse nome é um número sem nome salvo, não um contato; fechei o painel sem abrir nada.',
  unread: 'A conversa com esse contato tem mensagens não lidas: não foi aberta (fechei o painel).',
  changed: 'Os resultados da pesquisa mudaram antes do clique; fechei o painel sem abrir nada.',
  late: 'O tempo acabou antes do clique no contato (página lenta?); fechei o painel sem abrir nada.',
  notClosed: (s: string): string =>
    'Cliquei no contato, mas o painel "Nova conversa" não fechou em ' + s + ' s: o clique não pegou (fechei o painel; nada foi digitado).',
  sameBefore: 'A conversa aberta antes do clique já tinha esse nome e o cabeçalho não mudou: não deu para ' +
    'confirmar que o clique abriu o contato (nada foi digitado; confira a tela antes de repetir).',
  notLoaded: (s: string): string =>
    'Cliquei no contato, mas a conversa não carregou em ' + s + ' s (ela pode ter aberto: confira a tela antes de repetir).',
} as const;

// ---------------------------------------------------------------------------------------------
// O condutor do painel (sessão 4.3): abrir, digitar, esperar, fechar e clicar, comum ao open_contact, ao lookup_number e ao
// open_number. Cada operação traz as próprias mensagens e a própria conferência dos resultados.
// ---------------------------------------------------------------------------------------------

/** Uma operação no painel "Nova conversa": a página, o prazo, as pausas de pessoa e o fechamento pelo Voltar. */
export interface PanelRun<E> {
  readonly page: ContactPage<E>;
  readonly pace: Pace;
  /** Fim do prazo da operação inteira (relógio do pace). */
  readonly deadline: number;
  /** A aba estava escondida no começo. */
  readonly hidden: boolean;
  /** Pausa de pessoa (nenhuma com a aba escondida). */
  pause(range: readonly [number, number]): Promise<void>;
  /** Fecha o painel pelo botão de voltar (se ele estiver aberto), sem abrir nada. */
  closePanel(): Promise<void>;
  /** Fecha o painel e devolve a falha. */
  closeAndFail(code: string, message: string): Promise<Failure>;
}

export function startPanelRun<E>(page: ContactPage<E>, pace: Pace, deadlineMs: number): PanelRun<E> {
  const t0 = pace.now();
  const deadline = t0 + deadlineMs;
  const hidden = page.isHidden();
  const pause = async (range: readonly [number, number]): Promise<void> => {
    if (!page.isHidden()) await pace.sleep(between(pace, range));
  };
  const closePanel = async (): Promise<void> => {
    const back = page.backButton();
    if (back === null) return;
    await pause(CLICK_PACE.hoverMs);
    await page.click(back, pace);
  };
  const closeAndFail = async (code: string, message: string): Promise<Failure> => {
    await closePanel();
    return fail(code, message);
  };
  return { page, pace, deadline, hidden, pause, closePanel, closeAndFail };
}

/** Mensagens das falhas do painel antes da conferência (só contagens, nunca o texto digitado nem o da tela). */
export interface PanelSearchMessages {
  noButton: string;
  disabled: string;
  noSearch: string;
  noFocus: string;
  /** Sessão 4.5: a pesquisa do painel já tinha texto e não deu para apagá-lo. */
  notCleared: string;
  rejected: string;
  notTyped: string;
  lateTyping: string;
  panelGone: string;
  unstable: string;
}

export interface PanelSearchOptions<E> {
  panelWaitMs?: number | undefined;
  typingBudgetMs?: number | undefined;
  /** Forma comparável dos resultados, para saber se pararam de mudar (padrão: títulos, "(você)" e cabeçalhos). */
  key?: ((r: ContactResults<E>) => string) | undefined;
  msg: PanelSearchMessages;
}

/**
 * Passos 1 e 2 de toda operação no painel (também do save_contact, sessão 4.4): clica em "Nova conversa" e espera o painel mostrar a
 * pesquisa dele. null: o painel está aberto. Falha (com o código code): sem o botão ou com ele desabilitado (nada clicado), ou o painel
 * sem a pesquisa no prazo (fechado pelo Voltar, se abriu).
 */
export async function openNewChatPanel<E>(
  run: PanelRun<E>, opts: { panelWaitMs?: number | undefined; code: string; msg: Pick<PanelSearchMessages, 'noButton' | 'disabled' | 'noSearch'> },
): Promise<Failure | null> {
  const { page, pace, deadline, pause, closeAndFail } = run;
  const button = page.newChatButton();
  if (button === null) return fail(opts.code, opts.msg.noButton);
  if (button.disabled) return fail(opts.code, opts.msg.disabled);
  await pause(CLICK_PACE.hoverMs);
  await page.click(button.el, pace);
  const panelUntil = Math.min(deadline, pace.now() + (opts.panelWaitMs ?? CONTACT_PANEL_WAIT_MS));
  while (!page.hasSearch() && pace.now() < panelUntil) await pace.sleep(POLL_MS);
  if (!page.hasSearch()) return closeAndFail(opts.code, opts.msg.noSearch);
  return null;
}

/**
 * A digitação de pessoa do painel (também a do formulário "Novo contato", sessão 4.4): text um grafema por vez por insert (o
 * execCommand insertText no campo com o foco, nunca eventos de tecla), com as pausas de TYPING_PACE (nenhuma com a aba escondida).
 * Faltando tempo para o ritmo inteiro até o fim do orçamento (budgetMs, cortado em stopAt), o resto vai sem pausas, ainda um
 * caractere por vez. 'late': passou de stopAt antes do fim; 'rejected': o campo recusou um caractere. Nunca confere o campo: quem
 * chama relê o valor.
 */
export async function typeLikePerson<E>(
  run: PanelRun<E>, text: string, insert: (ch: string) => boolean, opts: { stopAt: number; budgetMs: number },
): Promise<'ok' | 'late' | 'rejected'> {
  const { pace, pause } = run;
  const chars = graphemes(text);
  const meanChar = (TYPING_PACE.charMs[0] + TYPING_PACE.charMs[1]) / 2;
  const typingEnd = Math.min(pace.now() + opts.budgetMs, opts.stopAt);
  for (let i = 0; i < chars.length; i++) {
    if (pace.now() > opts.stopAt) return 'late';
    const ch = chars[i]!;
    if (!insert(ch)) return 'rejected';
    const remaining = chars.length - i - 1;
    // Sem tempo para o ritmo inteiro: o resto vai sem pausas.
    if (remaining === 0 || typingEnd - pace.now() < remaining * meanChar) continue;
    await pause(TYPING_PACE.charMs);
    if (/\s/u.test(ch) && pace.random() < TYPING_PACE.wordPauseChance) await pause(TYPING_PACE.wordPauseMs);
  }
  return 'ok';
}

/**
 * Passos 1 a 4 de toda operação no painel: clica em "Nova conversa", espera a pesquisa do painel, clica nela e digita query um
 * caractere por vez (nunca a tecla de confirmar), confere que a pesquisa ficou com exatamente query e espera os resultados
 * assentarem (um mínimo e depois duas leituras seguidas iguais). Devolve os resultados assentados ou a falha (com o painel já
 * fechado, se ele chegou a abrir). Não confere nada dos resultados.
 */
export async function searchInPanel<E>(run: PanelRun<E>, query: string, opts: PanelSearchOptions<E>): Promise<ContactResults<E> | Failure> {
  const { page, pace, deadline, pause, closeAndFail } = run;
  const msg = opts.msg;
  const keyOf = opts.key ?? resultsKey;

  // (1) e (2) O botão "Nova conversa" e a espera do painel com a pesquisa.
  const panel = await openNewChatPanel(run, { panelWaitMs: opts.panelWaitMs, code: ErrorCode.CONTACT_SEARCH_FAILED, msg });
  if (panel !== null) return panel;

  // (3) Clique na pesquisa e digitação, um caractere por vez, com pausas de pessoa (nenhuma com a aba escondida).
  await pause(TYPING_PACE.lookMs);
  if (!(await page.focusSearch(pace))) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.noFocus);
  // Texto que já estava na pesquisa do painel (o usuário digitou e deixou): apagado antes de digitar (sessão 4.5). Vale para o
  // open_contact e, pelo mesmo condutor, para o lookup_number e o open_number (sessão 4.3).
  if ((page.searchValue() ?? '') !== '' && page.clearSearch && !page.clearSearch()) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.notCleared);
  await pause(TYPING_PACE.startMs);
  const typed = await typeLikePerson(run, query, (ch) => page.insertText(ch), {
    stopAt: deadline - MIN_WAIT_AFTER_CLICK_MS, budgetMs: opts.typingBudgetMs ?? CONTACT_TYPING_BUDGET_MS,
  });
  if (typed === 'late') return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.lateTyping);
  if (typed === 'rejected') return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.rejected);
  if (page.searchValue() !== query) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.notTyped);

  // (4) Espera os resultados assentarem: um mínimo e depois duas leituras seguidas iguais.
  await pace.sleep(CONTACT_RESULTS_WAIT.minWaitMs);
  const settleUntil = Math.min(pace.now() + CONTACT_RESULTS_WAIT.maxWaitMs, deadline - MIN_WAIT_AFTER_CLICK_MS);
  // Resultados pendentes (sessão 4.9) só assentam depois de pendingMinMs, ou na última leitura antes do fim da espera.
  const pendingUntil = Math.min(pace.now() + CONTACT_RESULTS_WAIT.pendingMinMs, settleUntil - CONTACT_RESULTS_WAIT.gapMs);
  let previous = page.results();
  let settled: ContactResults<E> | null = null;
  while (previous !== null) {
    if (pace.now() >= settleUntil) break;
    await pace.sleep(CONTACT_RESULTS_WAIT.gapMs);
    const current = page.results();
    if (current === null) {
      previous = null;
      break;
    }
    if (keyOf(current) === keyOf(previous) && (current.pending !== true || pace.now() >= pendingUntil)) {
      settled = current;
      break;
    }
    previous = current;
  }
  if (previous === null) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.panelGone);
  if (settled === null) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, msg.unstable);
  return settled;
}

/** Mensagens do clique na linha conferida e da espera da conversa (só tempos, nunca texto da tela). */
export interface PanelOpenMessages {
  late: string;
  notClosed: (seconds: string) => string;
  sameBefore: string;
  notLoaded: (seconds: string) => string;
}

/**
 * Passos finais: com tempo para a conversa carregar, clica na linha el e espera a conversa abrir com um título que matches aceita,
 * o painel fechado (clicar numa linha o fecha; aberto, o clique não pegou) e, se a conversa aberta antes do clique já tinha um
 * título que matches aceita, o cabeçalho num nó novo (o WhatsApp redesenhou a conversa). Devolve o título aberto ou a falha (com
 * o painel fechado).
 */
export async function clickResultAndWait<E>(
  run: PanelRun<E>, el: E, matches: (title: string) => boolean, opts: { openWaitMs?: number | undefined; msg: PanelOpenMessages },
): Promise<string | Failure> {
  const { page, pace, deadline, closePanel, closeAndFail } = run;
  // Aba escondida, timers lentos: sem tempo para a conversa carregar antes do timeout da bridge, não clica.
  if (deadline - pace.now() < MIN_WAIT_AFTER_CLICK_MS) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, opts.msg.late);
  // A conversa aberta antes do clique: se o título dela já casa, o título sozinho não prova que o clique abriu a conversa certa;
  // aí o cabeçalho tem que ser outro nó.
  const before = page.conversation();
  const sameTitleBefore = before !== null && before.title !== null && matches(before.title);
  await page.click(el, pace);

  const switched = (): boolean => {
    if (!sameTitleBefore) return true;
    // Sem o nó do cabeçalho (antes ou agora) não dá para provar a troca: falha (o lado seguro).
    const now = page.conversation();
    return now !== null && now.node !== null && before.node !== null && now.node !== before.node;
  };
  const waitMs = Math.max(0, Math.min(opts.openWaitMs ?? CONTACT_OPEN_WAIT_MS, deadline - pace.now()));
  const opened = await page.waitOpen(matches, () => !page.panelOpen() && switched(), waitMs, pace);
  if (opened !== null) return opened;
  const seconds = (waitMs / 1000).toFixed(1);
  const stillOpen = page.panelOpen();
  await closePanel();
  if (stillOpen) return fail(ErrorCode.CHAT_OPEN_FAILED, opts.msg.notClosed(seconds));
  if (sameTitleBefore && !switched()) return fail(ErrorCode.CHAT_OPEN_FAILED, opts.msg.sameBefore);
  return fail(ErrorCode.CHAT_OPEN_FAILED, opts.msg.notLoaded(seconds));
}

// ---------------------------------------------------------------------------------------------
// open_contact
// ---------------------------------------------------------------------------------------------

export async function openContact<E>(page: ContactPage<E>, pace: Pace, opts: OpenContactOptions): Promise<OpenContactResult | Failure> {
  const run = startPanelRun(page, pace, opts.deadlineMs ?? OPEN_CONTACT_DEADLINE_MS);
  const { closeAndFail, pause } = run;
  const name = opts.name;

  // (1) a (4): o painel, a digitação do nome e os resultados assentados.
  const settled = await searchInPanel(run, name, { panelWaitMs: opts.panelWaitMs, typingBudgetMs: opts.typingBudgetMs, msg: MSG });
  if ('ok' in settled) return settled;

  // (5) Confere o contato: só uma linha com esse nome, na seção de contatos, e nenhuma outra com ele.
  const match = matchContacts(settled.items, name);
  if (match.rows > CONTACT_RESULTS_MAX) return closeAndFail(ErrorCode.CONTACT_AMBIGUOUS, MSG.tooMany(match.rows));
  if (!settled.complete) return closeAndFail(ErrorCode.CONTACT_AMBIGUOUS, MSG.incomplete);
  if (match.unreadable > 0) return closeAndFail(ErrorCode.CONTACT_AMBIGUOUS, MSG.unreadable(match.unreadable));
  if (match.others > 0) return closeAndFail(ErrorCode.CONTACT_AMBIGUOUS, MSG.others(match.others));
  if (match.candidates.length > 1) return closeAndFail(ErrorCode.CONTACT_AMBIGUOUS, MSG.homonyms(match.candidates.length));
  // Sem cabeçalho nenhum (o que a sonda de 2026-12-20 mostrou com um resultado só), o candidato tem que ser o ÚNICO resultado: com
  // mais de um, não se sabe o que o WhatsApp mostra (um grupo ou um @usuário com o mesmo nome passaria como contato).
  if (match.candidates.length > 0 && headerless(settled.items) && match.rows !== 1) {
    return closeAndFail(ErrorCode.CONTACT_AMBIGUOUS, MSG.headerless(match.rows));
  }
  const candidate = match.candidates[0];
  if (candidate === undefined) return closeAndFail(ErrorCode.CONTACT_NOT_FOUND, MSG.notFound(match.rows));
  // Um contato sem nome aparece como número: isso não é um contato salvo com esse nome.
  if (!contactNameSchema.safeParse(cleanText(candidate.title)).success) return closeAndFail(ErrorCode.CONTACT_NOT_FOUND, MSG.phone);

  // (6) A regra das não lidas: se a conversa está montada na lista com não lidas, não abre.
  if (page.listedUnread(candidate.title) === true) return closeAndFail(ErrorCode.CHAT_UNREAD, MSG.unread);
  await pause(CLICK_PACE.hoverMs);

  // (7) Relê logo antes do clique: a mesma linha, sozinha, com a mesma pesquisa.
  const fresh = page.results();
  const again = fresh === null || !fresh.complete ? null : matchContacts(fresh.items, name);
  const target = again?.candidates[0];
  if (
    again === null || target === undefined || again.candidates.length !== 1 || again.others > 0 || again.unreadable > 0 ||
    again.rows > CONTACT_RESULTS_MAX || target.title !== candidate.title || page.searchValue() !== name ||
    (headerless(fresh!.items) && again.rows !== 1)
  ) {
    return closeAndFail(ErrorCode.CHAT_OPEN_FAILED, MSG.changed);
  }
  // Segunda conferência das não lidas (pode ter chegado mensagem durante a pausa).
  if (page.listedUnread(target.title) === true) return closeAndFail(ErrorCode.CHAT_UNREAD, MSG.unread);

  // (8) Clica e espera a conversa abrir com o nome da linha (se a conversa de antes já tinha esse nome — um grupo, a própria
  // pessoa, alguém fora dos contatos —, o cabeçalho tem que ser outro nó).
  const key = foldName(target.title);
  const opened = await clickResultAndWait(run, target.el, (t) => foldName(t) === key, { openWaitMs: opts.openWaitMs, msg: MSG });
  if (typeof opened !== 'string') return opened;
  return { name: cleanText(opened), opened: true, ...(run.hidden || page.isHidden() ? { tabHidden: true as const } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

const LIST_ITEM_RE = /^list-item-(\d+)$/;

/** Folga (px) entre scrollHeight e clientHeight que ainda não conta como rolagem (arredondamentos, bordas). */
const SCROLL_SLACK_PX = 4;

/**
 * O elemento rola de verdade (overflow-y auto, scroll ou overlay): um contêiner com overflow hidden ou visible que só "transborda"
 * (uma página escondida do painel, uma animação) não esconde resultados de quem olha. Sem como ler o estilo, conta como rolagem
 * (o lado seguro).
 */
function canScroll(el: Element, view: (Window & typeof globalThis) | null): boolean {
  const oy = view?.getComputedStyle(el).overflowY;
  return oy === undefined || oy === '' || oy === 'auto' || oy === 'scroll' || oy === 'overlay';
}

/**
 * Os itens da lista de resultados na ordem da tela (pelo N de list-item-N quando todos têm; senão, a ordem do DOM) e se a lista
 * está inteira: todos com N, os N são 0..k-1 sem buracos, e nada entre os itens e o painel (a lista, os contêineres dentro dela e o
 * próprio painel) rola. Qual desses elementos rola de verdade não se sabe (a sonda não mostrou): por isso todos contam.
 */
function orderedItems(list: Element): { items: Element[]; complete: boolean } {
  const items = queryAllFirst(list, NEW_CHAT_SELECTORS.resultItem);
  const order = items.map((el) => LIST_ITEM_RE.exec(el.getAttribute('data-testid') ?? '')?.[1]);
  if (order.some((n) => n === undefined)) return { items, complete: false };
  const sorted = items.map((el, i) => ({ el, n: Number.parseInt(order[i]!, 10) })).sort((a, b) => a.n - b.n);
  const contiguous = sorted.every((x, i) => x.n === i);
  const scrolls = scrollsUpToHost(items[0]?.parentElement ?? list);
  return { items: sorted.map((x) => x.el), complete: contiguous && !scrolls };
}

/**
 * Algum elemento de start até o contêiner da coluna (drawer-left, exclusive; sem ele, até a raiz) rola de verdade: esconde
 * resultados. Acima da coluna, a rolagem não é da lista. Também usado no bloco solto do número (sessão 4.9, number.ts).
 */
export function scrollsUpToHost(start: Element): boolean {
  const view = start.ownerDocument.defaultView;
  const isHost = (el: Element): boolean => [NEW_CHAT_SELECTORS.host.primary, ...(NEW_CHAT_SELECTORS.host.fallbacks ?? [])].some((s) => el.matches(s));
  for (let el: Element | null = start; el !== null && !isHost(el); el = el.parentElement) {
    if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + SCROLL_SLACK_PX && canScroll(el, view)) return true;
  }
  return false;
}

/**
 * Lê um item da lista: cabeçalho de seção ou linha (o nome pelo atributo title; sem ele, o texto com os emojis, como no cabeçalho;
 * e a linha de baixo do mesmo jeito).
 */
function readItem(item: Element): ContactItem<Element> {
  const header = queryFirst(item, NEW_CHAT_SELECTORS.sectionHeader);
  if (header) return { kind: 'header', text: cleanText(header.textContent ?? '') };
  const titleEl = queryFirst(item, NEW_CHAT_SELECTORS.resultTitle);
  const title = titleEl ? cleanText(titleEl.getAttribute('title') || plainText(titleEl)) : '';
  const self = queryFirst(item, NEW_CHAT_SELECTORS.selfRow) !== null || queryFirst(item, NEW_CHAT_SELECTORS.youLabel) !== null;
  // A linha de baixo (sessão 4.3), lida como o nome: o atributo title e, sem ele, o texto com os emojis.
  const subEl = queryFirst(item, NEW_CHAT_SELECTORS.resultSubtitle);
  const subtitle = subEl ? cleanText(subEl.getAttribute('title') || plainText(subEl)) : '';
  return {
    kind: 'row', el: queryFirst(item, NEW_CHAT_SELECTORS.resultClickTarget) ?? item, title: title === '' ? null : title, self,
    subtitle: subtitle === '' ? null : subtitle,
  };
}

export function domContactPage(doc: Document): ContactPage<Element> {
  const drawer = (): Element | null => queryFirst(doc, NEW_CHAT_SELECTORS.drawer);
  /** A pesquisa do painel: sempre procurada DENTRO do painel (a lista de conversas tem outra pesquisa). */
  const search = (): HTMLInputElement | null => {
    const d = drawer();
    const el = d ? queryFirst(d, NEW_CHAT_SELECTORS.search) : null;
    return el !== null && el.localName === 'input' ? (el as HTMLInputElement) : null;
  };
  /** A pesquisa, só se ela tem o foco. */
  const ready = (): HTMLInputElement | null => {
    const el = search();
    return el !== null && doc.activeElement === el ? el : null;
  };
  return {
    isHidden: () => doc.visibilityState === 'hidden',
    newChatButton() {
      const el = queryFirst(doc, NEW_CHAT_SELECTORS.button);
      if (!el) return null;
      return { el, disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' };
    },
    hasSearch: () => search() !== null,
    async focusSearch(pace) {
      const el = search();
      if (!el) return false;
      await humanClick(el, pace);
      // O painel pode ter sido redesenhado durante o clique.
      if (search() !== el) return false;
      el.focus();
      // Texto que já estivesse na pesquisa fica selecionado: o primeiro caractere digitado o substitui.
      el.select();
      return doc.activeElement === el;
    },
    insertText(s) {
      if (!ready()) return false;
      return doc.execCommand('insertText', false, s);
    },
    clearSearch() {
      const el = ready();
      if (!el) return false;
      el.select();
      el.setSelectionRange(0, el.value.length);
      doc.execCommand('delete');
      return search() === el && el.value === '';
    },
    searchValue: () => search()?.value ?? null,
    results() {
      const d = drawer();
      if (!d) return null;
      const list = queryFirst(d, NEW_CHAT_SELECTORS.contactList);
      if (!list) return { items: [], complete: true };
      const { items, complete } = orderedItems(list);
      return { items: items.map(readItem), complete };
    },
    panelOpen: () => drawer() !== null,
    conversation() {
      const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
      const node = root ? queryFirst(root, CONVERSATION_SELECTORS.header) : null;
      const title = readHeaderTitle(doc);
      // Sem o nó mas com um título lido, devolve o título com node null: o open_contact não consegue provar a troca de conversa.
      return node === null && title === null ? null : { node, title };
    },
    backButton() {
      const d = drawer();
      return d ? queryFirst(d, NEW_CHAT_SELECTORS.back) : null;
    },
    listedUnread(name) {
      const key = foldName(name);
      const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((el) => readChatRow(el)).filter((r) => r !== null);
      const hit = rows.filter((r) => foldName(r.item.name) === key);
      return hit.length === 0 ? null : hit.some((r) => isUnread(r.item));
    },
    click: (el, pace) => humanClick(el, pace),
    waitOpen: (matches, extra, timeoutMs, pace) => waitForOpen(doc, matches, timeoutMs, pace, extra),
  };
}

/** Resposta do content script ao open_contact (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerOpenContact(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<OpenContactResult | Failure> {
  const parsed = openContactParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(
      ErrorCode.BAD_REQUEST,
      'Parâmetros inválidos para open_contact (name: o nome de um contato salvo, sem @, sem forma de telefone, sem caracteres de controle).',
    );
  }
  return exclusive(async () => {
    // Marca de abertura do envio aprovado (baseline.ts): apagada no começo, anotada só no sucesso (só os fluxos do painel chamam o
    // open_contact), depois de as linhas da conversa aberta agora assentarem.
    clearOpenMark();
    const start = pace.now();
    // Sessão 4.5: antes de abrir o "Nova conversa", a lista fica como uma pessoa a deixaria: um painel aberto por cima dela (inclusive
    // um "Nova conversa" que já estava aberto) é fechado pelo botão de voltar dele e o texto da pesquisa da lista é apagado (a
    // conferência das não lidas, listedUnread, lê as linhas da lista). Se não der, nada é aberto. O tempo disso sai do prazo.
    const prep = await prepareChatList(domListPrepPage(doc), pace);
    if ('ok' in prep) return fail(prep.error.code, prep.error.message + ' Nada foi aberto.');
    const r = await openContact(domContactPage(doc), pace, { name: parsed.data.name, deadlineMs: OPEN_CONTACT_DEADLINE_MS - (pace.now() - start) });
    if (!('ok' in r)) {
      await markOpenedSettled(doc, r.name, pace, {
        fresh: true, hidden: r.tabHidden === true || doc.visibilityState === 'hidden',
        endBy: start + OPEN_CONTACT_DEADLINE_MS + OPEN_MARK_SETTLE.overDeadlineMs,
      });
    }
    return r;
  });
}
