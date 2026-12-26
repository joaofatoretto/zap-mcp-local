// Leitura da lista de conversas (painel esquerdo): só lê o DOM, nunca clica nem abre uma conversa.
import { ErrorCode, LIST_CHATS_BUDGET_MS, LIST_CHATS_PREVIEW_MAX, listChatsParamsSchema } from '@zap/shared';
import type { ChatListItem, ListChatsParams, ListChatsResult, ListChatsStop, ProtocolError } from '@zap/shared';
import { exclusive } from './lock';
import { preparedPage } from './listprep';
import type { SearchEditor } from './search';
import { CHAT_LIST_SELECTORS, REACTION_PREVIEW_RE, parseChatRowIndex, parseUnreadCount, plainText, queryAllFirst, queryFirst } from './selectors';

/** Uma linha lida, com a posição (data-chatlist-index / list-item-N), que serve para ordenar e não repetir. */
export interface ChatRow {
  index: number | null;
  item: ChatListItem;
}

/** Tira os caracteres invisíveis de direção (U+202A, U+202C...) e junta espaços. */
export function cleanText(s: string): string {
  return s.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
}

function cut(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** A prévia (last-msg-status) é a de uma reação, e não a de uma mensagem. */
export function showsReaction(previewEl: Element): boolean {
  const el = queryFirst(previewEl, CHAT_LIST_SELECTORS.previewReaction);
  return el !== null && REACTION_PREVIEW_RE.test(plainText(el));
}

/**
 * Lê uma linha da lista: nome, hora, prévia, não lidas e marcas (silenciada, fixada, menção).
 * null quando a linha não tem nome (linha ainda vazia, ou outro tipo de item).
 */
export function readChatRow(row: Element): ChatRow | null {
  const c = CHAT_LIST_SELECTORS;
  const titleEl = queryFirst(row, c.title);
  const name = titleEl ? cleanText(titleEl.getAttribute('title') || plainText(titleEl)) : '';
  if (name === '') return null;

  const time = cleanText(queryFirst(row, c.timestamp)?.textContent ?? '');
  const previewEl = queryFirst(row, c.preview);
  const senderEl = previewEl ? queryFirst(previewEl, c.previewSender) : null;
  const sender = senderEl ? cleanText(plainText(senderEl)) : '';
  // O title da prévia traz o texto inteiro (em grupos, "Remetente: texto"); o span pode faltar. Sem os dois, o texto visível.
  let preview = cleanText(previewEl?.getAttribute('title') ?? '');
  if (sender !== '' && preview.startsWith(sender + ':')) preview = preview.slice(sender.length + 1).trim();
  // Sessão 4.18: numa reação, o title é só a mensagem que a recebeu (que pode ser do usuário): vale o texto visível, 'Reagiu com 👍 a: "..."'.
  if (previewEl && showsReaction(previewEl)) preview = cleanText(plainText(previewEl));
  // Uma conversa com um rascunho na caixa não tem o elemento da prévia: ela sai vazia, e o texto do rascunho nunca é lido.
  if (preview === '') {
    const textEl = previewEl ? queryFirst(previewEl, c.previewText) : null;
    preview = cleanText(textEl ? plainText(textEl) : previewEl ? plainText(previewEl) : '');
  }

  const unread = parseUnreadCount(queryFirst(row, c.unreadBadge)?.getAttribute('aria-label'));
  const index = parseChatRowIndex(row);
  const item: ChatListItem = { name, ...(index === null ? {} : { index }), time, preview: cut(preview, LIST_CHATS_PREVIEW_MAX) };
  if (sender !== '') item.sender = sender;
  if (previewEl && queryFirst(previewEl, c.previewMediaSymbol)) item.media = true;
  // O tique de status só existe quando a última mensagem é minha. Não confundir com o ícone de mídia (chat-msg-symbol).
  if (queryFirst(row, c.previewStatusTick)) item.fromMe = true;
  if (unread?.count !== null && unread?.count !== undefined && unread.count > 0) item.unread = unread.count;
  else if (unread) item.markedUnread = true;
  if (queryFirst(row, c.muted)) item.muted = true;
  if (queryFirst(row, c.pinned)) item.pinned = true;
  if (queryFirst(row, c.mention)) item.mention = true;
  return { index, item };
}

/** A conversa tem não lidas (com contagem ou marcada como não lida). */
export function isUnread(item: ChatListItem): boolean {
  return (item.unread ?? 0) > 0 || item.markedUnread === true;
}

/**
 * Linhas montadas agora, de cima para baixo. As linhas são posicionadas por transform, então a ordem no DOM
 * pode não ser a da tela: ordena pela posição na tela e, empatando (jsdom), pelo índice.
 */
export function readVisibleChats(doc: ParentNode): ChatRow[] {
  const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((row, domOrder) => ({
    top: row.getBoundingClientRect().top,
    domOrder,
    read: readChatRow(row),
  }));
  return rows
    .filter((r): r is typeof r & { read: ChatRow } => r.read !== null)
    .sort((a, b) => a.top - b.top || (a.read.index ?? a.domOrder) - (b.read.index ?? b.domOrder))
    .map((r) => r.read);
}

/**
 * Sessão 4.21: a conversa aberta tem a linha dela entre as montadas, marcada como a selecionada, e nenhuma outra montada tem o nome dela (fold)? É o que
 * diz de quem é o que está aberto: o cabeçalho só diz o nome. Sem a linha à vista: não dá para dizer.
 */
export function openRowIsSole(doc: ParentNode, title: string, fold: (s: string) => string): boolean {
  const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((el) => ({ name: readChatRow(el)?.item.name, open: queryFirst(el, CHAT_LIST_SELECTORS.selected) !== null }));
  const alike = rows.filter((r) => r.name !== undefined && fold(r.name) === fold(title));
  return alike.length === 1 && alike[0]!.open && rows.filter((r) => r.open).length === 1;
}

/** Total de conversas da lista (aria-rowcount do grid), ou null. */
export function readChatTotal(doc: ParentNode): number | null {
  const raw = queryFirst(doc, CHAT_LIST_SELECTORS.grid)?.getAttribute('aria-rowcount');
  return raw && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

// ---------------------------------------------------------------------------------------------
// Rolagem em ritmo humano
// ---------------------------------------------------------------------------------------------

/** O que a rolagem precisa da lista: ler as linhas montadas e mexer na rolagem. Fácil de imitar nos testes. */
export interface ChatListView {
  read(): ChatRow[];
  total(): number | null;
  getTop(): number;
  setTop(top: number): void;
  clientHeight(): number;
  scrollHeight(): number;
}

/** Relógio, espera e sorteio (injetáveis para os testes). */
export interface Pace {
  sleep(ms: number): Promise<void>;
  random(): number;
  now(): number;
}

/** O que o sleep precisa do ambiente (injetável nos testes). */
export interface TimerEnv {
  setTimeout(fn: () => void, ms: number): unknown;
  MessageChannel?: typeof MessageChannel | undefined;
}

/**
 * Espera ms sem encadear timers. Numa aba escondida há mais de 5 min, o Chrome deixa os setTimeout encadeados (agendados de
 * dentro de outro timer, do 5º nível em diante) acordarem só uma vez POR MINUTO; um laço de `await sleep()` é exatamente isso,
 * e a espera do open_chat (checagem a cada 150 ms) passava do timeout da bridge. A mensagem de um MessageChannel roda numa
 * tarefa que não é de timer: o setTimeout agendado nela começa uma corrente nova, e só vale o alinhamento de 1 s das abas
 * escondidas. Sem MessageChannel, cai no setTimeout simples.
 */
export function unchainedSleep(ms: number, env: TimerEnv = globalThis): Promise<void> {
  return new Promise((resolve) => {
    const Channel = env.MessageChannel;
    if (Channel === undefined) {
      env.setTimeout(resolve, ms);
      return;
    }
    const channel = new Channel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      env.setTimeout(resolve, ms);
    };
    channel.port2.postMessage(null);
  });
}

export const realPace: Pace = {
  sleep: (ms) => unchainedSleep(ms),
  random: Math.random,
  now: Date.now,
};

/** Faixas de tempo (ms) e tamanho do passo, como uma pessoa rolando com a roda do mouse e passando o olho. */
export const HUMAN_PACE = {
  /** Fração da altura visível rolada a cada passo: nunca mais que uma tela, para não pular linha nenhuma. */
  stepFraction: [0.55, 0.85],
  /** Cada passo é dividido em 1 a 3 "cliques" da roda, com este intervalo entre eles. */
  tickGapMs: [60, 160],
  /** Pausa depois de cada passo. */
  pauseMs: [450, 1300],
  /** De vez em quando (esta chance), uma pausa a mais, como quem parou para ler. */
  longPauseChance: 0.12,
  longPauseMs: [1200, 2500],
  /**
   * O WhatsApp deixa montada mais ou menos uma tela de linhas abaixo da visível (22 linhas ~ 1650 px numa tela de 830 px,
   * sonda de 2026-12-17): um passo sem linha nova é normal. Só depois de stallSteps passos seguidos sem nada novo
   * (mais de uma tela e meia) a lista é tratada como parada; antes de desistir, espera stallWaitMs e tenta de novo.
   */
  stallSteps: 3,
  stallWaitMs: 700,
  stallRetries: 2,
  /** Pausa antes de voltar a rolagem para onde estava. */
  restorePauseMs: [250, 600],
  /**
   * Continuação (startIndex): rolagem rápida até a posição pedida, como quem arrasta a barra ou gira a roda depressa sem ler. Passos
   * de quase uma tela, com só o intervalo curto entre eles; no máximo skimMaxSteps.
   */
  skimFraction: [0.8, 0.95],
  skimGapMs: [90, 220],
  skimMaxSteps: 200,
} as const;

const keyOf = (r: ChatRow): string => (r.index === null ? '' : String(r.index)) + '\u{0}' + r.item.name;

export const between = (pace: Pace, [min, max]: readonly [number, number]): number => Math.round(min + pace.random() * (max - min));

/** Um passo para baixo (ou para cima, com dir = -1): 55–85% da altura visível, em 1 a 3 "cliques" da roda, e a pausa depois. */
export async function humanStep(
  view: { getTop(): number; setTop(top: number): void; clientHeight(): number },
  pace: Pace,
  dir: 1 | -1 = 1,
): Promise<void> {
  const before = view.getTop();
  const [minF, maxF] = HUMAN_PACE.stepFraction;
  const step = Math.max(1, Math.round(view.clientHeight() * (minF + pace.random() * (maxF - minF))));
  const ticks = 1 + Math.floor(pace.random() * 3);
  for (let i = 1; i <= ticks; i++) {
    view.setTop(before + dir * Math.round((step * i) / ticks));
    if (i < ticks) await pace.sleep(between(pace, HUMAN_PACE.tickGapMs));
  }
  await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
  if (pace.random() < HUMAN_PACE.longPauseChance) await pace.sleep(between(pace, HUMAN_PACE.longPauseMs));
}

/**
 * O passo mais longo possível (ms): 3 cliques da roda com os intervalos máximos, a pausa máxima, a pausa longa máxima e as
 * esperas de lista parada. Quem tem prazo usa isto para não começar um passo que passaria dele.
 */
export const SCAN_STEP_WORST_MS =
  2 * HUMAN_PACE.tickGapMs[1] + HUMAN_PACE.pauseMs[1] + HUMAN_PACE.longPauseMs[1] + HUMAN_PACE.stallRetries * HUMAN_PACE.stallWaitMs;

export interface ScanOptions {
  budgetMs: number;
  /** Para de rolar (stop 'time') quando faltar menos que isto para o orçamento acabar. Padrão 0 (list_chats). */
  reserveMs?: number;
  /** Lê as linhas montadas agora e devolve quantas conversas novas apareceram. */
  take(): number;
  /** Quantas conversas diferentes já foram vistas (para saber se chegou ao total). */
  seen(): number;
  /** Já achou o que queria: para com 'limit'. */
  done(): boolean;
  isHidden?: () => boolean;
  /** Continuação: antes de começar a ler, rola depressa até esta posição da lista (veja HUMAN_PACE.skim*). */
  startIndex?: number;
}

export interface ScanOutcome {
  stop: ListChatsStop;
  /** Devolve a rolagem para onde estava (com uma pausa curta antes), se ela mudou. */
  restore(): Promise<void>;
}

/**
 * Percorre a lista de cima para baixo em ritmo humano (usado pelo list_chats e pelo open_chat): começa do topo, lê as linhas
 * montadas a cada passo e para quando done(), no fim da lista, no tempo máximo, quando a lista para de desenhar ou quando a
 * aba fica escondida. Não volta a rolagem sozinho (quem chama decide, com restore), a não ser que a leitura falhe.
 */
export async function scanChatList(view: ChatListView, pace: Pace, o: ScanOptions): Promise<ScanOutcome> {
  const t0 = pace.now();
  const startTop = view.getTop();
  const restore = async (): Promise<void> => {
    if (view.getTop() !== startTop) {
      await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
      view.setTop(startTop);
    }
  };
  const atBottom = (): boolean => view.getTop() + view.clientHeight() >= view.scrollHeight() - 2;
  let stop: ListChatsStop;
  let idleSteps = 0;
  try {
    if (startTop > 0 && !o.isHidden?.()) {
      // Começa do topo, como quem aperta Home antes de passar o olho na lista.
      view.setTop(0);
      await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
    }
    // Continuação. Se a rolagem rápida não alcançar a posição (tempo), a leitura segue dali no passo de sempre: as linhas de antes
    // contam como linhas desenhadas (a lista não parou), mas não entram no resultado.
    if ((o.startIndex ?? 0) > 0 && !o.isHidden?.()) await skimTo(view, pace, o.startIndex!, t0, o.budgetMs);
    o.take();
    for (;;) {
      const total = view.total();
      if (o.done()) { stop = 'limit'; break; }
      if (atBottom() || (total !== null && o.seen() >= total)) { stop = 'end'; break; }
      if (pace.now() - t0 + (o.reserveMs ?? 0) >= o.budgetMs) { stop = 'time'; break; }
      // Aba escondida: o Chrome não redesenha a lista e estica cada pausa (1 s ou até 1 min); rolar assim não termina a tempo.
      if (o.isHidden?.()) { stop = 'hidden'; break; }

      const before = view.getTop();
      await humanStep(view, pace);
      if (view.getTop() <= before) { stop = 'end'; break; }

      let fresh = o.take();
      idleSteps = fresh === 0 ? idleSteps + 1 : 0;
      if (idleSteps >= HUMAN_PACE.stallSteps) {
        for (let retry = 0; fresh === 0 && retry < HUMAN_PACE.stallRetries; retry++) {
          await pace.sleep(HUMAN_PACE.stallWaitMs);
          fresh = o.take();
        }
        // Rolou bem mais que uma tela e nada novo foi desenhado: a lista parou de atualizar (aba em segundo plano?).
        if (fresh === 0) { stop = 'stalled'; break; }
        idleSteps = 0;
      }
    }
  } catch (err) {
    await restore();
    throw err;
  }
  return { stop, restore };
}

/**
 * Rola depressa (passos de quase uma tela, só com o intervalo curto entre eles) até a linha `target` estar montada, ou até o fim da lista,
 * sem ler nada: é a continuação de uma leitura anterior. Para no meio se o tempo passar da metade do orçamento.
 */
async function skimTo(view: ChatListView, pace: Pace, target: number, t0: number, budgetMs: number): Promise<boolean> {
  const reached = (): boolean => view.read().some((r) => r.index !== null && r.index >= target);  for (let i = 0; i < HUMAN_PACE.skimMaxSteps && !reached(); i++) {
    if (pace.now() - t0 >= budgetMs / 2) return false;
    const before = view.getTop();
    const [minF, maxF] = HUMAN_PACE.skimFraction;
    view.setTop(before + Math.max(1, Math.round(view.clientHeight() * (minF + pace.random() * (maxF - minF)))));
    await pace.sleep(between(pace, HUMAN_PACE.skimGapMs));
    if (view.getTop() <= before) return reached();
  }
  // Chegou: uma pausa curta, como quem para de rolar para ler.
  await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
  return reached();
}

export interface CollectOptions {
  unreadOnly: boolean;
  limit: number;
  budgetMs?: number;
  debug?: boolean;
  /** Para o trace: a aba está escondida? */
  isHidden?: () => boolean;
  /** Continuação: só junta as conversas desta posição em diante (rola depressa até ela antes). */
  startIndex?: number;
}

export type TraceEntry = NonNullable<ListChatsResult['trace']>[number];

/**
 * Lê a lista de cima para baixo, rolando aos poucos com pausas aleatórias, até juntar `limit` conversas
 * (só as não lidas, com unreadOnly), chegar ao fim da lista ou ao tempo máximo. A lista é virtualizada: a cada passo
 * lê as linhas montadas e descarta as já vistas (mesma posição e mesmo nome). No fim, devolve a rolagem para onde estava.
 */
export async function collectChats(view: ChatListView, pace: Pace, opts: CollectOptions): Promise<ListChatsResult> {
  const seen = new Set<string>();
  const chats: ChatListItem[] = [];
  const trace: TraceEntry[] = [];
  const start = opts.startIndex ?? 0;
  /** Linhas antes de startIndex (continuação) vistas nesta leitura: só para saber que a lista continua desenhando. */
  const passed = new Set<string>();
  let maxIndex = -1;
  /** Lê as linhas montadas; devolve quantas conversas novas apareceram. */
  const take = (): number => {
    let fresh = 0;
    const rows = view.read();
    for (const row of rows) {
      // Achou o limite: as linhas seguintes não foram juntadas, então não contam em scanned nem em nextIndex.
      if (chats.length >= opts.limit) break;
      // Continuação: as linhas antes de startIndex já foram lidas na leitura anterior. Uma linha nova delas conta como desenhada
      // (fresh), senão a rolagem até startIndex pareceria uma lista parada (stalled).
      if (row.index !== null && row.index < start) {
        const k = keyOf(row);
        if (!passed.has(k)) { passed.add(k); fresh++; }
        continue;
      }
      if (row.index !== null && row.index > maxIndex) maxIndex = row.index;
      const key = keyOf(row);
      if (seen.has(key)) continue;
      seen.add(key);
      fresh++;
      if (chats.length < opts.limit && (!opts.unreadOnly || isUnread(row.item))) chats.push(row.item);
    }
    if (opts.debug) {
      const idx = rows.map((r) => r.index).filter((i): i is number => i !== null);
      trace.push({
        top: view.getTop(), clientHeight: view.clientHeight(), scrollHeight: view.scrollHeight(), mounted: rows.length,
        minIndex: idx.length ? Math.min(...idx) : null, maxIndex: idx.length ? Math.max(...idx) : null, fresh,
        hidden: opts.isHidden?.() ?? false,
      });
    }
    return fresh;
  };
  const scan = await scanChatList(view, pace, {
    budgetMs: opts.budgetMs ?? LIST_CHATS_BUDGET_MS,
    take,
    seen: () => seen.size,
    done: () => chats.length >= opts.limit,
    ...(opts.isHidden ? { isHidden: opts.isHidden } : {}),
    ...(start > 0 ? { startIndex: start } : {}),
  });
  await scan.restore();
  return {
    chats, total: view.total(), scanned: seen.size, stop: scan.stop,
    // Parou antes do fim: continuar logo depois da última linha lida; numa continuação que nem chegou a startIndex, de startIndex
    // (nada dali em diante foi lido, então nada é pulado).
    ...(scan.stop !== 'end' && (maxIndex >= 0 || start > 0) ? { nextIndex: Math.max(maxIndex + 1, start) } : {}),
    ...(opts.debug ? { trace } : {}),
  };
}

/** A lista de verdade, na página. null se ela não existir. */
export function domChatListView(doc: Document): ChatListView | null {
  const scroller = queryFirst(doc, CHAT_LIST_SELECTORS.scroller);
  if (!scroller || !queryFirst(doc, CHAT_LIST_SELECTORS.grid)) return null;
  return {
    read: () => readVisibleChats(doc),
    total: () => readChatTotal(doc),
    getTop: () => scroller.scrollTop,
    setTop: (top) => {
      scroller.scrollTop = top;
      // Numa aba que o Chrome não está desenhando o evento scroll não sai sozinho, e a lista virtualizada não troca as
      // linhas. Avisar a lista que ela rolou é o mesmo que o navegador faria no próximo quadro (repetido, não faz mal).
      scroller.dispatchEvent(new Event('scroll'));
    },
    clientHeight: () => scroller.clientHeight,
    scrollHeight: () => scroller.scrollHeight,
  };
}

/**
 * Resposta do content script ao list_chats (e à triagem, que é um list_chats). Uma leitura por vez: outra chamada no meio devolve
 * BUSY. Antes de ler (sessão 4.5, listprep.ts): um painel aberto por cima da lista é fechado pelo botão de voltar dele e o texto da
 * pesquisa da lista é apagado, com a lista de volta conferida; se não der (SEARCH_NOT_EMPTY, CHAT_LIST_NOT_FOUND, TAB_HIDDEN), nenhuma
 * linha é lida nem rolada. editor: os comandos de edição da pesquisa (testes; padrão: document.execCommand).
 */
export async function answerListChats(
  doc: Document,
  rawParams: unknown,
  pace: Pace = realPace,
  editor?: SearchEditor,
): Promise<ListChatsResult | { ok: false; error: ProtocolError }> {
  const parsed = listChatsParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return { ok: false, error: { code: ErrorCode.BAD_REQUEST, message: 'Parâmetros inválidos para list_chats.' } };
  const params: ListChatsParams = parsed.data;
  return exclusive(async () => {
    // Com texto na pesquisa (sessão 1.6), o grid mostra os resultados dela (linhas de mensagem, list-item-N da posição nos resultados);
    // um painel aberto cobre a lista. A preparação fecha o painel e apaga o texto antes de ler (sessão 4.5), e só depois a lista (o
    // scroller) é montada: o WhatsApp pode trocar esses nós ao fechar o painel ou apagar a pesquisa.
    const ready = await preparedPage(doc, pace, editor, () => domChatListView(doc),
      'A lista de conversas não está na página (o WhatsApp Web terminou de carregar?).');
    if ('ok' in ready) return ready;
    const view = ready.page;
    // O tempo da preparação sai do orçamento da leitura (o total continua abaixo dos 30 s da bridge).
    const spent = ready.spentMs;
    const result = await collectChats(view, pace, {
      ...params, isHidden: () => doc.visibilityState === 'hidden', ...(spent > 0 ? { budgetMs: Math.max(1_000, LIST_CHATS_BUDGET_MS - spent) } : {}),
    });
    if (doc.visibilityState === 'hidden' && (result.stop === 'stalled' || result.stop === 'hidden')) result.tabHidden = true;
    return result;
  });
}
