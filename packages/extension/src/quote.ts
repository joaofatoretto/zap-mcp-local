// Citação no rascunho (sessão 2.4).
// - quote_message: cita uma mensagem da conversa aberta como uma pessoa: passa o ponteiro por cima do balão, clica na seta do menu
//   da mensagem que aparece e clica em "Responder". Só quando a seta não aparece, um clique com o botão DIREITO no balão
//   (contextmenu) abre o mesmo menu (conferido ao vivo em 2026-12-18: os mesmos dois menus e os mesmos itens). O ÚNICO item de menu que este
//   arquivo clica é o achado por REPLY_LABELS ("Responder em particular", nos grupos, não casa). Confere que a citação que apareceu
//   acima da caixa de texto é da mensagem pedida; se não for, cancela a citação que ela mesma criou.
// - cancel_quote: cancela a citação pendente pelo botão "Cancelar" dela (só da bridge; o draft_reply usa na limpeza).
// Fora dos menus, os únicos cliques são na seta do menu da mensagem e no "Cancelar" da citação. No balão, só o ponteiro passa por
// cima e, sem a seta, o botão direito; nunca um clique com o botão esquerdo nele. Nunca digita, nunca manda Enter, nunca clica no
// botão de reação nem em outro item. Escape só dentro de um menu que nós abrimos e que ainda está na
// página, e nunca depois do clique em "Responder" (poderia cancelar a citação ou fechar a conversa).
import {
  ErrorCode, QUOTE_MESSAGE_DEADLINE_MS, cancelQuoteParamsSchema, quoteMessageParamsSchema, sameChatName,
} from '@zap/shared';
import type { CancelQuoteResult, ProtocolError, QuoteMessageResult, Quoting } from '@zap/shared';
import { between, cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { humanHover, humanRightClick, humanUnhover, pressEscape } from './chatmenu';
import type { MenuItem } from './chatmenu';
import { exclusive } from './lock';
import { readMessageRow, readQuotedBlock, readUnreadBelow } from './messages';
import type { Quoted, RawMessage } from './messages';
import { CLICK_PACE, humanClick, readHeaderTitle } from './openchat';
import {
  CHAT_MENU_SELECTORS, CLICKABLE_SELECTOR, COMPOSER_SELECTORS, CONVERSATION_SELECTORS, MESSAGE_MENU_SELECTORS, REPLY_LABELS, queryAllFirst, queryFirst,
  readComposerText, selectorList,
} from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

// ---------------------------------------------------------------------------------------------
// Conferir a citação contra a mensagem (puro)
// ---------------------------------------------------------------------------------------------

export type QuoteMatch = { ok: true } | { ok: false; why: string };

/** Texto para comparar: NFC, sem caracteres invisíveis de formato, espaços (e quebras de linha) juntados num só. */
function comparable(s: string): string {
  return s.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim();
}
/** Reticências no fim (a faixa corta textos longos). */
const ELLIPSIS_END_RE = /\s*(?:…|\.\.\.)$/u;
const PHONE_LIKE_RE = /^\+?[\d\s().-]{8,}$/;

/** Nome para comparar autores: sem o "~" de nome de perfil, sem maiúsculas/acentos. */
function foldAuthor(s: string): string {
  return cleanText(s).replace(/^~\s*/u, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Os dois autores conflitam? Só compara nome com nome e telefone com telefone (um contato pode aparecer de um jeito num lugar e de outro no outro). */
function authorsConflict(a: string, b: string): boolean {
  const pa = PHONE_LIKE_RE.test(a.trim());
  const pb = PHONE_LIKE_RE.test(b.trim());
  if (pa !== pb) return false;
  if (pa) return a.replace(/\D/g, '') !== b.replace(/\D/g, '');
  return foldAuthor(a) !== foldAuthor(b);
}

/**
 * A citação (a faixa acima da caixa, lida como um bloco quoted-message) é da mensagem lida? Regras:
 * - a mensagem tem que estar montada e com direção conhecida (senão não dá para conferir);
 * - fromMe tem que bater (citação sem data-testid=author é de mensagem minha);
 * - autor: quando os dois existem, têm que bater (nome com nome, telefone com telefone);
 * - texto: o da faixa tem que ser igual ao da mensagem; só quando a faixa termina em reticências (cortada) basta ela (sem as
 *   reticências) ser o começo do texto; com a mensagem cortada por "Ler mais", o texto dela pode ser o começo do da faixa; mensagem só de mídia: a faixa também é de mídia (o texto dela é um rótulo, como "Foto" ou a duração);
 * - faixa de mídia exige mensagem com mídia.
 * Nunca devolve conteúdo: só o motivo.
 */
export function matchQuote(strip: Quoted, msg: RawMessage | null): QuoteMatch {
  const no = (why: string): QuoteMatch => ({ ok: false, why });
  if (msg === null || !msg.mounted) return no('a mensagem não está montada na tela, então não dá para conferir a citação');
  if (msg.dir === 'unknown') return no('não deu para ler de quem é a mensagem');
  const mine = msg.dir === 'out';
  if ((strip.fromMe === true) !== mine) {
    return no(strip.fromMe ? 'a citação é de uma mensagem minha e a mensagem pedida é de outra pessoa' : 'a citação é de outra pessoa e a mensagem pedida é minha');
  }
  const author = msg.bubbleAuthor ?? msg.preAuthor;
  if (!mine && strip.author && author && authorsConflict(strip.author, author)) return no('o autor da citação não é o da mensagem pedida');
  if (strip.media && !msg.media) return no('a citação é de uma mídia e a mensagem pedida não tem mídia');
  const raw = msg.text ?? msg.media?.poll?.question ?? '';
  const want = comparable(msg.truncated ? raw.replace(ELLIPSIS_END_RE, '') : raw);
  const stripText = comparable(strip.text ?? '');
  // Só uma faixa cortada (terminando em reticências, como o nosso cut() faz) pode ser o começo do texto; sem reticências, igual.
  const stripCut = ELLIPSIS_END_RE.test(stripText);
  const got = comparable(stripText.replace(ELLIPSIS_END_RE, ''));
  if (want === '') {
    if (!msg.media) return no('a mensagem pedida não tem texto nem mídia reconhecida');
    if (!strip.media) return no('a mensagem pedida é só mídia e a citação não é de mídia');
    return { ok: true };
  }
  if (got === '') return no('a citação não tem texto e a mensagem pedida tem');
  if (want === got || (stripCut && want.startsWith(got)) || (msg.truncated && got.startsWith(want))) return { ok: true };
  return no('o texto da citação não é o da mensagem pedida');
}

/** O que vai no resultado: o id pedido e a faixa como ela está. */
export function quotingOf(id: string, strip: Quoted): Quoting {
  return { id, ...strip };
}

/** Chave para saber se a faixa mudou (ausente, outra mensagem, outro texto). Fica só na memória; nunca é devolvida. */
export function quoteKey(strip: Quoted | null): string {
  return strip === null ? '' : JSON.stringify([strip.fromMe ?? false, strip.author ?? '', strip.text ?? '', strip.media ?? false]);
}

// ---------------------------------------------------------------------------------------------
// Leitura da página (compartilhada com o type_draft e a sonda)
// ---------------------------------------------------------------------------------------------

/** A citação pendente acima da caixa de texto, ou null. */
export function readPendingQuote(doc: ParentNode): Quoted | null {
  const strip = queryFirst(doc, MESSAGE_MENU_SELECTORS.quoteStrip);
  return strip ? readQuotedBlock(strip) : null;
}

/** A linha montada (com balão) da mensagem com esse data-id na conversa aberta, ou null. */
export function findMessageRow(doc: ParentNode, id: string): Element | null {
  const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
  if (!root) return null;
  const row = queryAllFirst(root, CONVERSATION_SELECTORS.messageRow)
    .find((r) => queryFirst(r, CONVERSATION_SELECTORS.messageItem)?.getAttribute('data-id') === id) ?? null;
  return row && queryFirst(row, CONVERSATION_SELECTORS.bubble) ? row : null;
}

/** A mensagem montada com esse data-id, lida (null se não estiver montada). */
export function readMessageById(doc: ParentNode, id: string): RawMessage | null {
  const row = findMessageRow(doc, id);
  const read = row ? readMessageRow(row) : null;
  return read && read.mounted ? read : null;
}

// ---------------------------------------------------------------------------------------------
// Menus: fechar sem escolher nada
// ---------------------------------------------------------------------------------------------

/** Esperas do quote_message e do cancel_quote (ms). Cada espera confere a página a cada pollMs. */
export const QUOTE_PACE = {
  /** A seta do menu aparecer no balão depois de o ponteiro passar por cima. */
  buttonWaitMs: 1_500,
  /** O menu de itens abrir depois do clique na seta (ou do botão direito). */
  menuWaitMs: 2_000,
  /** A citação aparecer acima da caixa depois do clique em "Responder". */
  stripWaitMs: 3_000,
  /** Um menu sumir depois do Escape (ou depois do clique no item). */
  closeWaitMs: 1_200,
  /** A citação sumir depois do clique em "Cancelar". */
  cancelWaitMs: 2_000,
  /** Quantos Escape no máximo para fechar os menus que nós abrimos (a barra de reações fecha no primeiro, o menu de itens no segundo). */
  maxEscapes: 3,
  pollMs: 100,
} as const;

/** Abaixo disto de prazo restante, não passa o ponteiro nem abre o menu. */
export const MIN_TIME_TO_OPEN_QUOTE_MENU_MS = 11_000;
/** Abaixo disto de prazo restante, não clica em "Responder" (não daria tempo de conferir a citação e de cancelá-la se errada). */
export const MIN_TIME_TO_CLICK_REPLY_MS = 6_000;

/** Confere a página a cada QUOTE_PACE.pollMs até probe devolver algo (ou o tempo acabar: null). */
export async function waitFor<T>(probe: () => T | null, timeoutMs: number, pace: Pace): Promise<T | null> {
  const t0 = pace.now();
  for (;;) {
    const v = probe();
    if (v !== null) return v;
    if (pace.now() - t0 >= timeoutMs) return null;
    await pace.sleep(QUOTE_PACE.pollMs);
  }
}

/** O que fechar menus precisa da página. */
export interface MenuCloser<M> {
  isConnected(el: M): boolean;
  menuItems(menu: M): MenuItem<M>[];
  /** Escape dentro do menu, só se ele ainda for um [role=menu] na página. Devolve se mandou a tecla. */
  escape(menu: M): boolean;
}

/**
 * Fecha, sem escolher nada, os menus que nós abrimos (antes de qualquer clique num item): Escape dentro de um deles que ainda está
 * na página (o de itens primeiro, que é onde está o foco) e espera um deles sumir; repete até QUOTE_PACE.maxEscapes vezes. No
 * WhatsApp, o menu da mensagem abre dois [role=menu] (a barra de reações, sem itens, e o de itens): o primeiro Escape fecha só a
 * barra, o segundo fecha o menu de itens. Devolve quantos Escape mandou e se todos fecharam.
 */
export async function closeOpenedMenus<M>(page: MenuCloser<M>, opened: readonly M[], pace: Pace, budgetMs: () => number): Promise<{ escapes: number; closed: boolean }> {
  let escapes = 0;
  const live = (): M[] => opened.filter((m) => page.isConnected(m));
  for (let k = 0; k < QUOTE_PACE.maxEscapes; k++) {
    const now = live();
    if (now.length === 0) break;
    const target = now.find((m) => page.menuItems(m).length > 0) ?? now[0]!;
    if (!page.escape(target)) break;
    escapes++;
    const before = now.length;
    await waitFor(() => (live().length < before ? true : null), Math.min(QUOTE_PACE.closeWaitMs, budgetMs()), pace);
  }
  return { escapes, closed: live().length === 0 };
}

/** O alvo do clique: o ÚNICO item cujo rótulo está em REPLY_LABELS. Nenhum outro rótulo jamais vira alvo de clique. */
export function pickReplyItem<M>(items: MenuItem<M>[]): { item: MenuItem<M> } | { missing: number } {
  const hits = items.filter((i) => REPLY_LABELS.has(i.label));
  return hits.length === 1 ? { item: hits[0]! } : { missing: hits.length };
}

// ---------------------------------------------------------------------------------------------
// quote_message e cancel_quote
// ---------------------------------------------------------------------------------------------

/** Uma mensagem montada da conversa aberta (no DOM, a linha). */
export interface MessageHandle<E> {
  id: string;
  el: E;
  read: RawMessage;
}

/** O que o quote_message e o cancel_quote precisam da página. Fácil de imitar nos testes (E: linha; M: elementos clicáveis e menus). */
export interface QuotePage<E = unknown, M = unknown> extends MenuCloser<M> {
  headerTitle(): string | null;
  isHidden(): boolean;
  /** Contagem de não lidas no botão de rolar até o fim da conversa aberta, ou null. */
  unreadBelow(): number | null;
  hasComposer(): boolean;
  /** Texto da caixa como o usuário vê ('' quando vazia). */
  composerText(): string;
  /** A citação pendente acima da caixa, ou null. */
  pendingQuote(): Quoted | null;
  /** A mensagem montada (com balão) com esse data-id, lida; null se não estiver montada. */
  findMessage(id: string): MessageHandle<E> | null;
  /** Onde o balão está em relação à parte visível da conversa. */
  position(row: MessageHandle<E>): 'visible' | 'above' | 'below';
  /** Rola a conversa o mínimo para o balão ficar na tela. Devolve se rolou. */
  bringIntoView(row: MessageHandle<E>): boolean;
  /** Passa o ponteiro por cima do balão (sem apertar nada). false se não achou o balão. */
  hover(row: MessageHandle<E>, pace: Pace): boolean;
  /** O ponteiro sai de cima do balão em que o hover passou (pointerout/leave, mouseout/leave; nada mais). */
  unhover(row: MessageHandle<E>, pace: Pace): void;
  /** A seta do menu da mensagem, se estiver montada (só aparece com o ponteiro por cima do balão). */
  menuButton(row: MessageHandle<E>): M | null;
  /** Clique com o botão direito no balão (o menu de contexto). false se não achou o balão. */
  rightClick(row: MessageHandle<E>, pace: Pace): Promise<boolean>;
  /** Clique de pessoa (botão esquerdo): só na seta do menu, no item "Responder" e no "Cancelar" da citação. */
  click(el: M, pace: Pace): Promise<void>;
  /** Menus abertos agora ([role=menu]), em qualquer lugar da página. */
  menus(): M[];
  /** O botão "Cancelar" da citação pendente, ou null. */
  cancelButton(): M | null;
}

export interface QuoteMessageOptions {
  chat: string;
  id: string;
  allowUnread: boolean;
  /** Prazo do quote_message inteiro, contado do começo (padrão QUOTE_MESSAGE_DEADLINE_MS). */
  deadlineMs?: number;
}

const MSG = {
  mismatch: 'A conversa aberta não é a pedida (o cabeçalho mostra outro nome): nada foi clicado.',
  unread:
    'A conversa aberta tem mensagens não lidas abaixo da tela: nada foi clicado. Só cite com allowUnread se o usuário autorizou explicitamente.',
  below:
    'A mensagem está abaixo da parte visível da conversa, e rolar para baixo até ela poderia marcar mensagens como lidas: nada foi clicado nem rolado.',
  noComposer: 'A conversa aberta não tem a caixa de texto (grupo em que só admins escrevem, contato bloqueado?): nada foi clicado.',
  exists:
    'A caixa de texto desta conversa já tem texto (provavelmente um rascunho do usuário): a citação iria junto com o texto dele, então nada foi clicado.',
  notFound:
    'A mensagem não está montada na conversa aberta (só as que estão perto da tela ficam na página): nada foi clicado. Leia a conversa com read_messages e use um id devolvido agora.',
} as const;

/**
 * Cita a mensagem id da conversa aberta, como uma pessoa:
 * 1. o cabeçalho tem que ser chat (CHAT_MISMATCH); sem não lidas abaixo da tela a não ser com allowUnread (CHAT_UNREAD); com caixa
 *    de texto (COMPOSER_NOT_FOUND) VAZIA (DRAFT_EXISTS: a citação iria junto com o texto do usuário);
 * 2. já há uma citação: se for desta mensagem, alreadyQuoted sem clicar; senão QUOTE_PENDING (nunca troca a citação do usuário);
 * 3. acha a linha pelo id entre as montadas com balão (MESSAGE_NOT_FOUND). Balão acima da parte visível: rola para cima até ele;
 *    abaixo: só com allowUnread (rolar para baixo pode marcar mensagens como lidas), senão MESSAGE_NOT_FOUND sem tocar em nada;
 * 4. pausa, passa o ponteiro por cima do balão e espera a seta do menu (até 1,5 s); clica nela. Só sem a seta, um clique com o botão
 *    direito no balão (contextmenu) abre o mesmo menu (conferido ao vivo); nunca um clique com o botão esquerdo no balão;
 * 5. espera (até 2 s) menus NOVOS; o de itens é o novo que tem itens. O alvo é o único item "Responder" (REPLY_LABELS). Sem ele (ou
 *    com dois): fecha os menus novos com Escape e MENU_ITEM_NOT_FOUND. Nenhum menu novo: QUOTE_FAILED sem clicar em mais nada;
 * 6. pausa e confere tudo de novo (menu na página, mesma conversa, caixa vazia, sem citação, mesmo item, prazo); senão fecha e erro;
 * 7. clica em "Responder" (o único clique num item). Depois disso nunca sai Escape;
 * 8. espera (até 3 s) a citação e confere com a mensagem: confere, sucesso; não confere, é a citação que nós criamos: clica no
 *    "Cancelar" dela e devolve QUOTE_MISMATCH (se o cancelar não a tirar, QUOTE_LEFT_PENDING); não apareceu, QUOTE_LEFT_PENDING
 *    (ela pode aparecer depois).
 * No fim (sucesso ou falha), o ponteiro sai de cima do balão, se passou por ele.
 */
export async function quoteMessage<E, M>(page: QuotePage<E, M>, pace: Pace, opts: QuoteMessageOptions): Promise<QuoteMessageResult | Failure> {
  // Pior caso (aba visível): conferências e rolagem ~1,2 s; só abre o menu com pelo menos 11 s de prazo: seta 1,5 s + olhar 0,52 s
  // + clique 0,14 s + menu 2 s + olhar 0,52 s; só clica em "Responder" com 6 s de prazo: citação 3 s + cancelar 0,14 s + 2 s. As
  // esperas depois do clique são cortadas ao prazo de 25 s, abaixo dos 30 s da bridge.
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? QUOTE_MESSAGE_DEADLINE_MS);
  const left = (ms: number): number => Math.max(0, Math.min(ms, deadline - pace.now()));
  const target = cleanText(opts.chat);
  const hidden0 = page.isHidden();
  const pause = async (range: readonly [number, number]): Promise<void> => {
    if (!page.isHidden()) await pace.sleep(between(pace, range));
  };
  const sameChat = (): boolean => {
    const title = page.headerTitle();
    return title !== null && sameChatName(title, target);
  };
  let hoveredRow: MessageHandle<E> | null = null;
  const finish = <T>(value: T): T => {
    if (hoveredRow) page.unhover(hoveredRow, pace);
    return value;
  };
  let via: 'button' | 'contextmenu' | undefined;
  const done = (quoting: Quoting, extra: { alreadyQuoted?: true; menuLeftOpen?: true } = {}): QuoteMessageResult => ({
    chat: target,
    id: opts.id,
    quoting,
    ...extra,
    ...(via ? { via } : {}),
    ...(hidden0 || page.isHidden() ? { tabHidden: true as const } : {}),
  });

  // 1. Conferências, sem tocar em nada.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  const below = page.unreadBelow();
  if (below !== null && below > 0 && !opts.allowUnread) return fail(ErrorCode.CHAT_UNREAD, MSG.unread);
  if (!page.hasComposer()) return fail(ErrorCode.COMPOSER_NOT_FOUND, MSG.noComposer);
  if (page.composerText() !== '') return fail(ErrorCode.DRAFT_EXISTS, MSG.exists);

  // 2. Uma citação já pendente: a desta mensagem vale; a de outra é do usuário e nunca é trocada.
  let row = page.findMessage(opts.id);
  const pending = page.pendingQuote();
  if (pending !== null) {
    if (matchQuote(pending, row?.read ?? null).ok) return done(quotingOf(opts.id, pending), { alreadyQuoted: true });
    return fail(
      ErrorCode.QUOTE_PENDING,
      'Já há uma resposta pendente na caixa de texto (a faixa da mensagem citada, acima da caixa), e não é a desta mensagem ' +
        '(ou não deu para confirmar que é): nada foi clicado. Ela é provavelmente do usuário.',
    );
  }

  // 3. A mensagem, na tela.
  if (row === null) return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.notFound);
  const where = page.position(row);
  if (where === 'below' && !opts.allowUnread) return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.below);
  if (where !== 'visible' && !page.isHidden() && page.bringIntoView(row)) await pace.sleep(between(pace, CLICK_PACE.settleMs));
  await pause(CLICK_PACE.hoverMs);
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  if (page.composerText() !== '') return fail(ErrorCode.DRAFT_EXISTS, MSG.exists);
  if (page.pendingQuote() !== null) {
    return fail(ErrorCode.QUOTE_PENDING, 'Uma resposta apareceu na caixa de texto antes de abrir o menu (o usuário respondeu a uma mensagem?): nada foi clicado.');
  }
  row = page.findMessage(opts.id);
  if (row === null) return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.notFound);
  if (deadline - pace.now() < MIN_TIME_TO_OPEN_QUOTE_MENU_MS) {
    return fail(ErrorCode.QUOTE_FAILED, 'O tempo acabou antes de abrir o menu da mensagem (a página está lenta?): nada foi clicado. Tente de novo.');
  }

  // 4. Ponteiro por cima do balão; a seta do menu aparece. Sem ela, o botão direito no balão abre o mesmo menu.
  if (!page.hover(row, pace)) return fail(ErrorCode.QUOTE_FAILED, 'Não achei o balão da mensagem para passar o ponteiro: nada foi clicado.');
  hoveredRow = row;
  const msgRow = row;
  const button = await waitFor(() => page.menuButton(msgRow), QUOTE_PACE.buttonWaitMs, pace);
  if (button !== null) await pause(CLICK_PACE.hoverMs);
  const before = new Set(page.menus());
  const fresh = (): M[] => page.menus().filter((m) => !before.has(m));
  if (button !== null) {
    via = 'button';
    await page.click(button, pace);
  } else {
    via = 'contextmenu';
    if (!(await page.rightClick(row, pace))) {
      return finish(fail(ErrorCode.QUOTE_FAILED, 'A seta do menu da mensagem não apareceu e não achei onde clicar com o botão direito: nada foi clicado.'));
    }
  }

  // 5. Os menus novos; o de itens é o que tem itens (a barra de reações também é um [role=menu], sem itens).
  const withItems = (ms: M[]): M[] => ms.filter((m) => page.menuItems(m).length > 0);
  await waitFor(() => (withItems(fresh()).length > 0 ? true : null), QUOTE_PACE.menuWaitMs, pace);
  const opened = fresh();
  const close = async (): Promise<void> => {
    await closeOpenedMenus(page, opened, pace, () => left(QUOTE_PACE.closeWaitMs));
  };
  if (opened.length === 0) {
    return finish(fail(ErrorCode.QUOTE_FAILED, 'O menu da mensagem não abriu (' + (via === 'button' ? 'seta do menu' : 'botão direito') + '): nenhum item foi clicado.'));
  }
  const itemMenus = withItems(opened);
  if (itemMenus.length !== 1) {
    await close();
    return finish(itemMenus.length === 0
      ? fail(ErrorCode.MENU_ITEM_NOT_FOUND, 'O menu da mensagem abriu sem itens; fechei-o sem clicar em nada.')
      : fail(ErrorCode.QUOTE_FAILED, 'Mais de um menu com itens abriu ao mesmo tempo; fechei-os sem clicar em nada.'));
  }
  const menu = itemMenus[0]!;
  const pick = pickReplyItem(page.menuItems(menu));
  if ('missing' in pick) {
    await close();
    const why = pick.missing === 0 ? 'não tem o item "Responder"' : 'tem mais de um item "Responder"';
    return finish(fail(ErrorCode.MENU_ITEM_NOT_FOUND, 'O menu da mensagem abriu, mas ' + why + '; fechei o menu sem clicar em nada.'));
  }
  const reply = pick.item;

  // 6. Olha o item antes de clicar e confere tudo de novo.
  await pause(CLICK_PACE.hoverMs);
  const recheck = (): Failure | null => {
    if (!page.isConnected(menu)) return fail(ErrorCode.QUOTE_FAILED, 'O menu da mensagem fechou antes do clique: nada foi clicado. Tente de novo.');
    if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa mudou antes do clique em "Responder": fechei o menu sem clicar em nada.');
    if (page.composerText() !== '') return fail(ErrorCode.DRAFT_EXISTS, 'A caixa de texto ganhou texto antes do clique (o usuário começou a escrever?): fechei o menu sem clicar em nada.');
    if (page.pendingQuote() !== null) return fail(ErrorCode.QUOTE_PENDING, 'Uma resposta apareceu na caixa antes do clique: fechei o menu sem clicar em nada.');
    if (page.findMessage(opts.id) === null) return fail(ErrorCode.MESSAGE_NOT_FOUND, 'A mensagem saiu da tela antes do clique: fechei o menu sem clicar em nada.');
    if (!page.menuItems(menu).some((i) => i.el === reply.el && REPLY_LABELS.has(i.label))) {
      return fail(ErrorCode.QUOTE_FAILED, 'O item do menu mudou antes do clique: fechei o menu sem clicar em nada. Tente de novo.');
    }
    if (deadline - pace.now() < MIN_TIME_TO_CLICK_REPLY_MS) {
      return fail(ErrorCode.QUOTE_FAILED, 'O tempo acabou antes do clique em "Responder": fechei o menu sem clicar em nada. Tente de novo.');
    }
    return null;
  };
  const changed = recheck();
  if (changed) {
    await close();
    return finish(changed);
  }

  // 7. O clique (o único num item de menu). Daqui em diante nunca sai Escape.
  await page.click(reply.el, pace);

  // 8. A citação aparece acima da caixa; confere com a mensagem.
  const strip = await waitFor(() => page.pendingQuote(), left(QUOTE_PACE.stripWaitMs), pace);
  // Os menus somem sozinhos depois do clique (com uma animação): só espera; se algum continuar na página, fica.
  await waitFor(() => (opened.every((m) => !page.isConnected(m)) ? true : null), left(QUOTE_PACE.closeWaitMs), pace);
  const menuLeftOpen = opened.some((m) => page.isConnected(m));
  const leftOpenNote = menuLeftOpen ? ' Um menu continuou aberto na tela (não mandei Escape depois do clique).' : '';
  if (strip === null) {
    return finish(fail(
      ErrorCode.QUOTE_LEFT_PENDING,
      'Cliquei em "Responder", mas a citação não apareceu acima da caixa de texto a tempo (ela pode aparecer depois); nada foi digitado. Confira a caixa de texto.' + leftOpenNote,
    ));
  }
  const match = matchQuote(strip, page.findMessage(opts.id)?.read ?? null);
  if (match.ok) return finish(done(quotingOf(opts.id, strip), menuLeftOpen ? { menuLeftOpen: true } : {}));

  // A citação que apareceu (criada agora por nós) não confere: cancela pelo botão dela.
  const cancelled = await cancelPending(page, pace, () => left(QUOTE_PACE.cancelWaitMs));
  return finish(fail(
    cancelled ? ErrorCode.QUOTE_MISMATCH : ErrorCode.QUOTE_LEFT_PENDING,
    'Cliquei em "Responder", mas a citação que apareceu não confere com a mensagem pedida (' + match.why + '); ' +
      (cancelled ? 'cancelei essa citação, e a caixa ficou como estava.' : 'tentei cancelá-la e não consegui: confira a caixa de texto.') +
      ' Nada foi digitado.' + leftOpenNote,
  ));
}

/** Clica no "Cancelar" da citação pendente e espera ela sumir. Devolve se sumiu. */
async function cancelPending<E, M>(page: QuotePage<E, M>, pace: Pace, budgetMs: () => number): Promise<boolean> {
  const button = page.cancelButton();
  if (button === null) return false;
  await page.click(button, pace);
  return (await waitFor(() => (page.pendingQuote() === null ? true : null), budgetMs(), pace)) !== null;
}

export interface CancelQuoteOptions {
  chat: string;
  /** Só cancela se a citação pendente conferir com esta mensagem (quando ela está montada). */
  id?: string | undefined;
  /** Só cancela se a citação pendente for exatamente esta (o quoting do quote_message, sem o id). */
  quoting?: Quoted | undefined;
}

/**
 * Cancela a citação pendente acima da caixa (o "Cancelar" dela). A conversa aberta tem que ser chat. Sem citação: cancelled false,
 * nada clicado. Com quoting, a citação tem que ser exatamente essa (quoteKey); com id, tem que conferir com essa mensagem quando ela
 * está montada (sem quoting, ela tem que estar montada). Senão QUOTE_MISMATCH, nada clicado. Depois do clique, espera até 2 s a
 * citação sumir (QUOTE_FAILED se não sumir).
 */
export async function cancelQuote<E, M>(page: QuotePage<E, M>, pace: Pace, opts: CancelQuoteOptions): Promise<CancelQuoteResult | Failure> {
  const target = cleanText(opts.chat);
  const sameChat = (): boolean => {
    const title = page.headerTitle();
    return title !== null && sameChatName(title, target);
  };
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta não é a pedida: nada foi clicado.');
  const strip = page.pendingQuote();
  if (strip === null) return { cancelled: false };
  if (opts.quoting !== undefined && quoteKey(strip) !== quoteKey(opts.quoting)) {
    return fail(ErrorCode.QUOTE_MISMATCH, 'A citação pendente não é a informada (outra mensagem, provavelmente do usuário): nada foi clicado.');
  }
  if (opts.id !== undefined) {
    // Com a impressão digital (quoting), a mensagem pode ter saído da tela; se ela estiver montada, também tem que conferir.
    const message = page.findMessage(opts.id)?.read ?? null;
    if (message !== null || opts.quoting === undefined) {
      const match = matchQuote(strip, message);
      if (!match.ok) return fail(ErrorCode.QUOTE_MISMATCH, 'A citação pendente não é a da mensagem informada (' + match.why + '): nada foi clicado.');
    }
  }
  if (page.cancelButton() === null) return fail(ErrorCode.QUOTE_FAILED, 'Não achei o botão de cancelar a citação: nada foi clicado.');
  if (!page.isHidden()) await pace.sleep(between(pace, CLICK_PACE.hoverMs));
  // Confere de novo logo antes do clique: a citação pode ter mudado no meio.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta mudou: nada foi clicado.');
  const now = page.pendingQuote();
  if (now === null) return { cancelled: false };
  if (quoteKey(now) !== quoteKey(strip)) return fail(ErrorCode.QUOTE_MISMATCH, 'A citação pendente mudou antes do clique: nada foi clicado.');
  if (!(await cancelPending(page, pace, () => QUOTE_PACE.cancelWaitMs))) {
    return fail(ErrorCode.QUOTE_FAILED, 'Cliquei em cancelar, mas a citação continuou acima da caixa de texto: confira a tela.');
  }
  return { cancelled: true };
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/** Rótulo de um item de menu: aria-label limpo, ou o texto limpo quando não há aria-label. */
function itemLabel(el: Element): string {
  const aria = cleanText(el.getAttribute('aria-label') ?? '');
  return aria !== '' ? aria : cleanText(el.textContent ?? '');
}

/** A página de verdade do quote_message e do cancel_quote. null se não houver conversa aberta. */
export function domQuotePage(doc: Document): QuotePage<Element, Element> | null {
  const root = (): Element | null => queryFirst(doc, CONVERSATION_SELECTORS.root);
  if (!root()) return null;
  const input = (): Element | null => {
    const r = root();
    return r ? queryFirst(r, COMPOSER_SELECTORS.input) : null;
  };
  const menuSelectors = selectorList(CHAT_MENU_SELECTORS.menu);
  const isOpenMenu = (el: Element): boolean => el.isConnected && menuSelectors.some((s) => el.matches(s));
  const bubbleOf = (row: MessageHandle<Element>): Element | null => (row.el.isConnected ? queryFirst(row.el, CONVERSATION_SELECTORS.bubble) : null);
  const panel = (): Element | null => {
    const r = root();
    return r ? queryFirst(r, CONVERSATION_SELECTORS.messages) : null;
  };
  /** O balão em que o ponteiro passou (o unhover sai do mesmo elemento). */
  let hoveredEl: Element | null = null;
  return {
    headerTitle: () => readHeaderTitle(doc),
    isHidden: () => doc.visibilityState === 'hidden',
    unreadBelow: () => readUnreadBelow(doc),
    hasComposer: () => input() !== null,
    composerText() {
      const el = input();
      return el ? readComposerText(el) : '';
    },
    pendingQuote: () => readPendingQuote(doc),
    findMessage(id) {
      const el = findMessageRow(doc, id);
      const read = el ? readMessageRow(el) : null;
      return el && read && read.mounted ? { id, el, read } : null;
    },
    position(row) {
      const bubble = bubbleOf(row);
      const p = panel();
      if (!bubble || !p) return 'visible';
      const b = bubble.getBoundingClientRect();
      const s = p.getBoundingClientRect();
      if (b.height === 0 || s.height === 0) return 'visible';
      if (b.top < s.top) return 'above';
      if (b.bottom > s.bottom) return 'below';
      return 'visible';
    },
    bringIntoView(row) {
      const bubble = bubbleOf(row);
      const p = panel();
      if (!bubble || !p) return false;
      const b = bubble.getBoundingClientRect();
      const s = p.getBoundingClientRect();
      if (b.height === 0 || s.height === 0) return false;
      const margin = 24;
      let delta = 0;
      if (b.top < s.top) delta = b.top - s.top - margin;
      else if (b.bottom > s.bottom) delta = b.bottom - s.bottom + margin;
      if (delta === 0) return false;
      p.scrollTop += delta;
      // Como na leitura: numa aba que o Chrome não desenha, o evento scroll não sai sozinho.
      p.dispatchEvent(new Event('scroll'));
      return true;
    },
    hover(row, pace) {
      const bubble = bubbleOf(row);
      if (!bubble) return false;
      humanHover(bubble, pace);
      hoveredEl = bubble;
      return true;
    },
    unhover(_row, pace) {
      if (hoveredEl?.isConnected) humanUnhover(hoveredEl, pace);
      hoveredEl = null;
    },
    menuButton(row) {
      if (!row.el.isConnected) return null;
      // O alvo do clique é o próprio botão: um ícone achado pela alternativa vira o botão em volta dele (dentro da linha), ou nada.
      const hit = queryFirst(row.el, MESSAGE_MENU_SELECTORS.menuButton);
      const button = hit?.closest(CLICKABLE_SELECTOR) ?? null;
      return button && row.el.contains(button) ? button : null;
    },
    async rightClick(row, pace) {
      const bubble = bubbleOf(row);
      if (!bubble) return false;
      await humanRightClick(bubble, pace);
      return true;
    },
    click: (el, pace) => humanClick(el, pace),
    menus: () => queryAllFirst(doc, CHAT_MENU_SELECTORS.menu),
    menuItems: (menu) => queryAllFirst(menu, MESSAGE_MENU_SELECTORS.menuItem).map((el) => ({ el, label: itemLabel(el) })),
    isConnected: (el) => el.isConnected,
    escape(menu) {
      if (!isOpenMenu(menu)) return false;
      // No item com foco (o WhatsApp põe o foco no menu de itens ao abrir); senão no primeiro item; senão no próprio menu.
      const active = doc.activeElement;
      const target = active && menu.contains(active) ? active : queryFirst(menu, MESSAGE_MENU_SELECTORS.menuItem) ?? menu;
      pressEscape(target);
      return true;
    },
    cancelButton: () => queryFirst(doc, MESSAGE_MENU_SELECTORS.quoteCancel),
  };
}

const NO_CHAT = 'Nenhuma conversa aberta: abra a conversa (open_chat) antes.';

/** Resposta do content script ao quote_message. Uma operação por aba de cada vez (BUSY). */
export async function answerQuoteMessage(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<QuoteMessageResult | Failure> {
  const parsed = quoteMessageParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para quote_message (chat com 1–200 caracteres; id de mensagem do read_messages; allowUnread opcional).');
  const page = domQuotePage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  return exclusive(() => quoteMessage(page, pace, parsed.data));
}

/** Resposta do content script ao cancel_quote (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerCancelQuote(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<CancelQuoteResult | Failure> {
  const parsed = cancelQuoteParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para cancel_quote (chat com 1–200 caracteres; id opcional).');
  const page = domQuotePage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  return exclusive(() => cancelQuote(page, pace, parsed.data));
}
