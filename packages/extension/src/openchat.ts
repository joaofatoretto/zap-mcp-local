// Abre uma conversa da lista como uma pessoa: acha a linha (rolando a lista em ritmo humano se preciso), confere se ela não
// tem não lidas, põe a linha na tela, para um instante e clica no meio dela. Nunca digita nada (nem na pesquisa, nem na caixa
// de texto) e nunca clica em outra coisa.
import { ErrorCode, OPEN_CHAT_BUDGET_MS, OPEN_CHAT_DEADLINE_MS, OPEN_CHAT_WAIT_MS, openChatParamsSchema } from '@zap/shared';
import type { OpenChatResult, ProtocolError } from '@zap/shared';
import { SCAN_STEP_WORST_MS, between, cleanText, domChatListView, isUnread, readChatRow, realPace, scanChatList } from './chatlist';
import type { ChatListView, ChatRow, Pace } from './chatlist';
import { exclusive } from './lock';
import { CHAT_LIST_SELECTORS, CONVERSATION_SELECTORS, queryAllFirst, queryFirst } from './selectors';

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

/** Faixas de tempo do clique (ms): parar o olho na linha antes de clicar, e o tempo entre apertar e soltar o botão. */
export const CLICK_PACE = {
  hoverMs: [180, 520],
  pressMs: [60, 140],
  /** Depois de rolar para pôr a linha na tela. */
  settleMs: [250, 600],
} as const;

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

/** O que a busca de uma linha precisa da página (o open_chat e o mark_unread usam a mesma). */
export type FindChatRowPage<E> = Pick<OpenChatPage<E>, 'list' | 'rows' | 'isHidden'>;

export interface FindChatRowOptions {
  name: string;
  index?: number | undefined;
  /** Tempo máximo rolando a lista (sem começar passo que passe dele). */
  budgetMs: number;
}

/** Linha achada, e como devolver a rolagem da lista para onde estava (a busca pode ter rolado). */
export interface FoundChatRow<E> {
  row: ChatRowHandle<E>;
  restore: () => Promise<void>;
}

/**
 * Acha a linha da conversa `name` (usada pelo open_chat e pelo mark_unread). Procura primeiro nas linhas montadas; se não achar
 * e a aba estiver visível, percorre a lista a partir do topo (como o list_chats), até achar ou o tempo acabar. Aba escondida: só
 * as linhas montadas, sem rolar. Nome exato e, na falta, sem maiúsculas/acentos; homônimas sem index dão CHAT_AMBIGUOUS; com
 * index, nunca escolhe outra posição antes de a lista passar dela. Em toda falha a rolagem já voltou para onde estava.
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
  let restore: () => Promise<void> = async () => {};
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
      return fail(ErrorCode.CHAT_NOT_FOUND, 'Conversa não encontrada entre as ' + seen.size + ' já montadas na lista: a aba do WhatsApp está em segundo plano, então a lista não foi rolada.');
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

  return { row: picked.row, restore };
}

/**
 * Abre a conversa `name`. Procura primeiro nas linhas montadas; se não achar, percorre a lista a partir do topo (como o
 * list_chats), até achar ou o tempo acabar. Antes de clicar, relê a linha: com não lidas e sem allowUnread, devolve
 * CHAT_UNREAD e não clica. Aba escondida: só as linhas montadas, sem rolar.
 */
export async function openChat<E>(page: OpenChatPage<E>, pace: Pace, opts: OpenChatOptions): Promise<OpenChatResult | Failure> {
  // Pior caso (aba visível): busca até OPEN_CHAT_BUDGET_MS (15 s, sem começar passo que passe disso), volta da rolagem 0,6 s,
  // ajuste 0,6 s + olhar 0,52 s + clique 0,14 s, e a espera limitada ao que sobra do prazo de 25 s: termina em até ~25 s,
  // abaixo dos 30 s da bridge. Aba escondida: o Chrome estica os timers (1 s cada, ou mais), então não há pausas de olhar.
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? OPEN_CHAT_DEADLINE_MS);
  const target = cleanText(opts.name);
  const folded = foldName(target);
  const hidden = page.isHidden();
  const titleMatches = (title: string): boolean => cleanText(title) === target || foldName(title) === folded;

  // Atalho "já aberta" só com o nome exato e sem index: com homônimas, o cabeçalho não diz qual delas está aberta.
  const current = page.headerTitle();
  if (current !== null && cleanText(current) === target && opts.index === undefined) {
    // Nada é clicado nem rolado: só olha as linhas montadas. Se exatamente uma tem o nome exato e mostra não lida (contagem ou
    // bolinha), avisa (unreadRow): quem lê ou digita nesta conversa devolve a marca no fim. Homônimas montadas ou a linha fora da
    // tela: não dá para saber, nada a dizer.
    const same = page.rows().filter((r) => cleanText(r.item.name) === target);
    const unreadRow = same.length === 1 && isUnread(same[0]!.item);
    return {
      name: cleanText(current), opened: false,
      ...(hidden ? { tabHidden: true as const } : {}),
      ...(unreadRow ? { unreadRow: true as const } : {}),
    };
  }

  const found = await findChatRow(page, pace, { name: opts.name, index: opts.index, budgetMs: opts.budgetMs ?? OPEN_CHAT_BUDGET_MS });
  if ('ok' in found) return found;
  const restore = found.restore;
  let row = found.row;
  // Primeira conferência (a da leitura da lista): não lida sem autorização nunca chega a ser clicada.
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
  // A espera nunca passa do prazo do open_chat inteiro.
  const waitMs = Math.max(0, Math.min(opts.waitMs ?? OPEN_CHAT_WAIT_MS, deadline - pace.now()));
  const rowName = row.item.name;
  const opened = await page.waitOpen((t) => titleMatches(t) || cleanText(t) === rowName, waitMs, pace);
  if (opened === null) {
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'Cliquei na conversa, mas ela não carregou em ' + (waitMs / 1000).toFixed(1) + ' s.');
  }
  return {
    name: cleanText(opened), opened: true,
    ...(wasUnread ? { wasUnread: true as const } : {}),
    ...(hidden || page.isHidden() ? { tabHidden: true as const } : {}),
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

/** Sequência de eventos de um clique de mouse de verdade, num ponto perto do meio do elemento. */
export async function humanClick(el: Element, pace: Pace): Promise<void> {
  const rect = el.getBoundingClientRect();
  const x = Math.round(rect.left + rect.width * (0.35 + pace.random() * 0.3));
  const y = Math.round(rect.top + rect.height * (0.4 + pace.random() * 0.2));
  const win = el.ownerDocument.defaultView;
  const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0 };
  const PointerCtor = (win as unknown as { PointerEvent?: typeof PointerEvent } | null)?.PointerEvent;
  const MouseCtor = (win as unknown as { MouseEvent?: typeof MouseEvent } | null)?.MouseEvent ?? MouseEvent;
  const pointer = (type: string, extra: object = {}): void => {
    const init = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true, ...extra };
    el.dispatchEvent(PointerCtor ? new PointerCtor(type, init) : new MouseCtor(type, init));
  };
  const mouse = (type: string, extra: object = {}): void => {
    el.dispatchEvent(new MouseCtor(type, { ...base, ...extra }));
  };
  // *enter não borbulha; over/move/down/up/click sim.
  pointer('pointerover');
  pointer('pointerenter', { bubbles: false });
  mouse('mouseover');
  mouse('mouseenter', { bubbles: false });
  pointer('pointermove');
  mouse('mousemove');
  pointer('pointerdown', { buttons: 1 });
  mouse('mousedown', { buttons: 1, detail: 1 });
  await pace.sleep(between(pace, CLICK_PACE.pressMs));
  pointer('pointerup');
  mouse('mouseup', { detail: 1 });
  mouse('click', { detail: 1 });
}

/** Título do cabeçalho da conversa aberta, ou null. */
export function readHeaderTitle(doc: ParentNode): string | null {
  const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
  const el = root ? queryFirst(root, CONVERSATION_SELECTORS.headerTitle) : null;
  if (!el) return null;
  const t = cleanText(el.getAttribute('title') || el.textContent || '');
  return t === '' ? null : t;
}

/** A página de verdade. null se a lista de conversas não estiver na página. */
export function domOpenChatPage(doc: Document): OpenChatPage<Element> | null {
  const list = domChatListView(doc);
  const scroller = queryFirst(doc, CHAT_LIST_SELECTORS.scroller);
  if (!list || !scroller) return null;
  return {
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
export async function answerOpenChat(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<OpenChatResult | Failure> {
  const parsed = openChatParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_chat.');
  const page = domOpenChatPage(doc);
  if (!page) return fail(ErrorCode.CHAT_LIST_NOT_FOUND, 'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).');
  return exclusive(() => openChat(page, pace, parsed.data));
}
