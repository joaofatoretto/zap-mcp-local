// Reagir a uma mensagem (sessão 4.12): o último passo de uma reação que o usuário aprovou no painel. O service worker só o manda depois de
// autorizar o bilhete, com a mensagem e o emoji da fila da extensão (nunca os do RPC).
// Como uma pessoa: passa o ponteiro por cima do balão, clica no "Reagir" que aparece e, na barra que abre, no emoji. O único emoji clicado é o
// aprovado, e só se a mensagem ainda é a que o cartão mostrou. Clicar numa reação que o usuário já pôs a tiraria: com a mesma, nada é
// clicado (já está feita); com outra, recusa em vez de trocar. Só um pedido aprovado para tirar (target.remove) clica nela, e só na desse emoji. Nunca clica em "mais emojis", nunca toca a caixa de texto, nunca digita.
// O Escape só sai com a barra aberta (sem ela, fecharia a conversa) e nunca depois do clique no emoji.
// Nenhuma mensagem de erro traz conteúdo da tela.
import { ErrorCode, REACT_DEADLINE_MS, emojiKey, reactContentParamsSchema, reactionText, sameChatName } from '@zap/shared';
import type { ProtocolError, ReactContentParams, ReactionTarget, SendDraftResult } from '@zap/shared';
import { between, cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { exclusive } from './lock';
import type { RawMessage } from './messages';
import { CLICK_PACE } from './openchat';
import { QUOTE_PACE, closeOpenedMenus, domQuotePage, findMessageRow, waitFor } from './quote';
import type { MessageHandle, QuotePage } from './quote';
import { REACTION_SELECTORS, queryAllFirst, queryFirst } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Um emoji da barra: pressed diz se o usuário já reagiu com ele. */
export interface ReactionOption<M> {
  el: M;
  emoji: string;
  pressed: boolean;
}

export interface ReactPage<E = unknown, M = unknown> extends Pick<
  QuotePage<E, M>,
  'headerTitle' | 'isHidden' | 'unreadBelow' | 'findMessage' | 'position' | 'bringIntoView' | 'hover' | 'unhover' | 'click' | 'isConnected' | 'menuItems' | 'escape'
> {
  /** O "Reagir" do balão (só existe com o ponteiro por cima). */
  reactionButton(row: MessageHandle<E>): M | null;
  /** As barras de emojis abertas agora. */
  bars(): M[];
  options(bar: M): ReactionOption<M>[];
  /**
   * As reações que o balão mostra agora: os emojis, o texto e a contagem, para ver se mudaram (sem nenhuma, sign '' e total 0). found: a
   * mensagem está montada; sem ela, não dá para saber.
   */
  shown(id: string): { emojis: string[]; sign: string; total: number; found: boolean };
}

/** Depois do clique, quanto espera a reação aparecer no balão. */
export const REACT_CONFIRM_MS = 5_000;
/** Abaixo disto de prazo restante, não abre a barra (botão 1,5 s + olhar + barra 2 s + olhar + fechar). */
export const MIN_TIME_TO_OPEN_BAR_MS = 8_000;

const MSG = {
  mismatch: 'A conversa aberta não é a da reação aprovada: nada foi clicado.',
  unread: 'A conversa tem mensagens não lidas abaixo da tela: nenhuma reação foi feita. Leia-a e aprove de novo.',
  notFound: 'A mensagem não está na tela da conversa: nenhuma reação foi feita. Role até ela no WhatsApp e aprove de novo.',
  changed: 'A mensagem não é mais como o cartão a mostrava (editada ou apagada?): nenhuma reação foi feita.',
  noButton: 'O botão "Reagir" da mensagem não apareceu: nenhuma reação foi feita.',
  noBar: 'A barra de emojis da mensagem não abriu: nenhuma reação foi feita.',
  noEmoji: 'A barra de emojis do WhatsApp não tem o emoji aprovado: nenhuma reação foi feita.',
  exists: 'Você já reagiu a essa mensagem com outro emoji, e o Zap não troca a sua reação: nada mudou. Se quiser trocar, faça no WhatsApp.',
  otherToRemove: 'A sua reação nessa mensagem é outra, e não a do cartão: nada mudou.',
  late: 'O tempo acabou antes de reagir (a página está lenta?): nenhuma reação foi feita.',
  unsure: 'O emoji foi clicado, mas algo falhou depois: não dá para saber se a reação ficou. Confira a mensagem na conversa.',
} as const;

/** A mensagem montada ainda é a do cartão? A mesma direção, o mesmo tipo de mídia e o mesmo texto (até REACTION_EXCERPT_MAX). */
export function matchesTarget(read: RawMessage, t: ReactionTarget): boolean {
  const text = reactionText(read.text);
  // A prévia de um link pode carregar depois da leitura: com texto, ela não diz se a mensagem mudou.
  const kind = (k: string | undefined): string | undefined => (k === 'link' && t.text !== '' ? undefined : k);
  if (read.dir !== (t.fromMe ? 'out' : 'in') || kind(read.media?.kind) !== kind(t.media)) return false;
  return text === t.text;
}

/**
 * Reage à mensagem id com o emoji aprovado. verified: a reação apareceu no balão (ou já estava lá, posta pelo usuário antes). Tudo o que é
 * recusado antes do clique no emoji diz que nada foi feito; depois dele, uma falha é REACTION_NOT_CONFIRMED.
 */
export async function react<E, M>(page: ReactPage<E, M>, pace: Pace, opts: ReactContentParams & { deadlineMs?: number }): Promise<SendDraftResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? REACT_DEADLINE_MS);
  const left = (ms: number): number => Math.max(0, Math.min(ms, deadline - pace.now()));
  const target = cleanText(opts.chat);
  const want = emojiKey(opts.emoji);
  const remove = opts.target.remove === true;
  const hidden0 = page.isHidden();
  const pause = async (range: readonly [number, number]): Promise<void> => {
    if (!page.isHidden()) await pace.sleep(between(pace, range));
  };
  const done = (verified: boolean): SendDraftResult => ({
    chat: target, sent: true, verified, durationMs: Math.max(0, Math.round(pace.now() - t0)),
    ...(hidden0 || page.isHidden() ? { tabHidden: true as const } : {}),
  });
  /** A conversa, as não lidas e a mensagem, sem tocar em nada. */
  const find = (): MessageHandle<E> | Failure => {
    const title = page.headerTitle();
    if (title === null || !sameChatName(title, target)) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
    const below = page.unreadBelow();
    if (below !== null && below > 0) return fail(ErrorCode.CHAT_UNREAD, MSG.unread);
    const row = page.findMessage(opts.id);
    // Abaixo da parte visível: nunca rola para baixo (poderia marcar mensagens como lidas).
    if (row === null || page.position(row) === 'below') return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.notFound);
    return matchesTarget(row.read, opts.target) ? row : fail(ErrorCode.REACTION_FAILED, MSG.changed);
  };

  const first = find();
  if ('ok' in first) return first;
  if (page.position(first) !== 'visible' && !page.isHidden() && page.bringIntoView(first)) await pace.sleep(between(pace, CLICK_PACE.settleMs));
  await pause(CLICK_PACE.hoverMs);
  const row = find();
  if ('ok' in row) return row;
  if (deadline - pace.now() < MIN_TIME_TO_OPEN_BAR_MS) return fail(ErrorCode.REACTION_FAILED, MSG.late);

  let bars: M[] = [];
  let clicked = false;
  /** Fecha a barra sem escolher nada (só antes do clique no emoji). */
  const refuse = async (f: Failure): Promise<Failure> => {
    await closeOpenedMenus(page, bars, pace, () => left(QUOTE_PACE.closeWaitMs));
    return f;
  };
  try {
    if (!page.hover(row, pace)) return fail(ErrorCode.REACTION_FAILED, MSG.noButton);
    const button = await waitFor(() => page.reactionButton(row), QUOTE_PACE.buttonWaitMs, pace);
    if (button === null) return fail(ErrorCode.REACTION_FAILED, MSG.noButton);
    await pause(CLICK_PACE.hoverMs);
    const before = new Set(page.bars());
    await page.click(button, pace);
    await waitFor(() => {
      bars = page.bars().filter((b) => !before.has(b));
      return bars.some((b) => page.options(b).length > 0) ? true : null;
    }, QUOTE_PACE.menuWaitMs, pace);
    const bar = bars.find((b) => page.options(b).length > 0);
    if (bar === undefined || bars.length !== 1) return refuse(fail(ErrorCode.REACTION_FAILED, MSG.noBar));

    /** O emoji aprovado na barra, ou por que não clicar. */
    const pick = (): { el: M } | { already: true } | Failure => {
      const options = page.options(bar);
      const mine = options.filter((o) => o.pressed);
      if (remove) {
        // Sem reação do usuário não há o que tirar; com outra, não é a que ele aprovou.
        if (mine.length === 0) {
          return options.filter((o) => emojiKey(o.emoji) === want).length === 1 ? { already: true } : fail(ErrorCode.REACTION_FAILED, MSG.noEmoji);
        }
        return mine.length === 1 && emojiKey(mine[0]!.emoji) === want ? { el: mine[0]!.el } : fail(ErrorCode.REACTION_EXISTS, MSG.otherToRemove);
      }
      if (mine.length > 0) return mine.every((o) => emojiKey(o.emoji) === want) ? { already: true } : fail(ErrorCode.REACTION_EXISTS, MSG.exists);
      const hits = options.filter((o) => emojiKey(o.emoji) === want);
      return hits.length === 1 ? { el: hits[0]!.el } : fail(ErrorCode.REACTION_FAILED, MSG.noEmoji);
    };
    const seen = pick();
    if ('ok' in seen) return refuse(seen);
    if ('already' in seen) {
      await closeOpenedMenus(page, bars, pace, () => left(QUOTE_PACE.closeWaitMs));
      return done(true);
    }
    await pause(CLICK_PACE.hoverMs);

    // Confere tudo de novo; daqui até o clique, nada de await.
    const again = find();
    if ('ok' in again) return refuse(again);
    if (!page.isConnected(bar)) return fail(ErrorCode.REACTION_FAILED, MSG.noBar);
    const now = pick();
    if (!('el' in now) || now.el !== seen.el) return refuse('ok' in now ? now : fail(ErrorCode.REACTION_FAILED, MSG.noBar));
    if (deadline - pace.now() < REACT_CONFIRM_MS + 1_000) return refuse(fail(ErrorCode.REACTION_FAILED, MSG.late));
    const old = page.shown(opts.id);
    clicked = true;
    await page.click(now.el, pace);
    const appeared = await waitFor(() => {
      const s = page.shown(opts.id);
      const there = s.emojis.some((e) => emojiKey(e) === want);
      // Tirada: o emoji sumiu ou, com outras pessoas ainda com ele, a contagem caiu. Outra mudança qualquer (alguém reagiu agora) não prova.
      if (remove) return s.found && (!there || s.total < old.total) ? true : null;
      return s.sign !== old.sign && there ? true : null;
    }, left(REACT_CONFIRM_MS), pace);
    return done(appeared !== null);
  } catch (err) {
    if (clicked) return fail(ErrorCode.REACTION_NOT_CONFIRMED, MSG.unsure);
    try {
      await refuse(fail(ErrorCode.REACTION_FAILED, MSG.noBar));
    } catch {
      // A página falhou de novo: a exceção original é a que vale.
    }
    throw err;
  } finally {
    try {
      page.unhover(row, pace);
    } catch {
      // Tirar o ponteiro é o melhor esforço.
    }
  }
}

/** A página de verdade. null sem conversa aberta. */
export function domReactPage(doc: Document): ReactPage<Element, Element> | null {
  const q = domQuotePage(doc);
  if (!q) return null;
  const s = REACTION_SELECTORS;
  return {
    headerTitle: q.headerTitle, isHidden: q.isHidden, unreadBelow: q.unreadBelow, findMessage: q.findMessage, position: q.position,
    bringIntoView: q.bringIntoView, hover: q.hover, unhover: q.unhover, click: q.click, isConnected: q.isConnected, menuItems: q.menuItems, escape: q.escape,
    reactionButton: (row) => (row.el.isConnected ? queryFirst(row.el, s.button) : null),
    bars: () => queryAllFirst(doc, s.bar),
    options: (bar) => queryAllFirst(bar, s.option).map((el) => ({
      el, emoji: queryFirst(el, s.optionEmoji)?.getAttribute('alt') ?? '', pressed: el.getAttribute('aria-pressed') !== 'false',
    })),
    shown(id) {
      const row = findMessageRow(doc, id);
      const bubble = row ? queryFirst(row, s.shown) : null;
      if (!row || !bubble) return { emojis: [], sign: '', total: 0, found: row !== null };
      const emojis = queryAllFirst(row, s.shownEmoji).map((i) => i.getAttribute('alt') ?? '');
      // A contagem só aparece com mais de uma reação.
      const total = Number(/\d+/.exec(bubble.textContent ?? '')?.[0] ?? 1);
      return { emojis, total, found: true, sign: emojis.join(' ') + '|' + (bubble.textContent ?? '') + '|' + (bubble.getAttribute('aria-label') ?? '') };
    },
  };
}

/** Resposta do content script à reação aprovada. Uma operação por aba de cada vez (BUSY). */
export async function answerReact(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<SendDraftResult | Failure> {
  const parsed = reactContentParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para a reação: nada foi clicado.');
  const page = domReactPage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, 'Nenhuma conversa aberta: nenhuma reação foi feita.');
  return exclusive(() => react(page, pace, parsed.data));
}
