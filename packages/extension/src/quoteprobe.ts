// Sonda do menu de uma mensagem e da citação pendente (sessão 2.4; menu_probe com target message, não é tool do MCP).
// Só roda na conversa cujo título do cabeçalho é exatamente `chat`. Passa o ponteiro por cima do balão, abre o menu da mensagem
// (seta que aparece no balão, ou botão direito), devolve a estrutura mascarada do que apareceu e fecha os menus com Escape (o mesmo
// laço do quote_message: a barra de reações fecha no primeiro Escape, o menu de itens no segundo). Com `reply`, em vez de fechar,
// clica SÓ no item "Responder" (REPLY_LABELS), sonda o que apareceu acima da caixa de texto e cancela a citação pelo botão
// "Cancelar" dela (MESSAGE_MENU_SELECTORS.quoteCancel). Com `cancelQuote` (e messageId), só clica nesse botão se a citação
// pendente conferir com essa mensagem (matchQuote); senão diz por quê e não clica em nada. No balão, só o ponteiro e, quando pedido
// (via contextmenu) ou sem a seta, o botão direito; nunca um clique com o botão esquerdo nele.
// Nunca digita, nunca manda Enter, nunca clica em outro item. Usa a mesma página (domQuotePage) e os mesmos helpers do quote.ts.
import { ErrorCode, sameChatName } from '@zap/shared';
import type { DomNode, MenuProbeResult, ProtocolError } from '@zap/shared';
import { cleanText } from './chatlist';
import type { Pace } from './chatlist';
import { readHeaderTitle } from './openchat';
import { probeDom } from './probe';
import { QUOTE_PACE, closeOpenedMenus, domQuotePage, matchQuote, pickReplyItem, waitFor } from './quote';
import { maskShape } from './redact';
import {
  COMPOSER_SELECTORS, CONVERSATION_SELECTORS, MENU_ITEM_LABELS, MESSAGE_MENU_SELECTORS, QUOTE_CANCEL_LABELS, REACTION_SELECTORS, queryAllFirst, queryFirst,
  readComposerText, selectorList,
} from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

export interface MessageProbeParams {
  chat?: string | undefined;
  messageId?: string | undefined;
  hoverOnly: boolean;
  via?: 'button' | 'contextmenu' | 'reaction' | undefined;
  reply: boolean;
  cancelQuote: boolean;
}

function chainOf(el: Element): string[] {
  const out: string[] = [];
  for (let e: Element | null = el; e && out.length < 14; e = e.parentElement) {
    const t = e.getAttribute('data-testid');
    const r = e.getAttribute('role');
    const icon = e.getAttribute('data-icon');
    out.push(e.localName + (e.id && !/^_/.test(e.id) ? '#' + e.id : '') + (r ? '[role=' + r + ']' : '') + (t ? '[data-testid=' + t + ']' : '') + (icon ? '[data-icon=' + icon + ']' : ''));
    if (e.localName === 'footer' || e.id === 'main' || e.id === 'app') break;
  }
  return out;
}

/** Rótulo mostrável: em claro só se for um rótulo fixo de menu/citação; senão a forma mascarada. */
function safeLabel(s: string): string {
  const c = cleanText(s);
  return MENU_ITEM_LABELS.has(c) || QUOTE_CANCEL_LABELS.has(c) ? c : maskShape(c);
}

function describeButton(el: Element): Record<string, unknown> {
  return {
    chain: chainOf(el).slice(0, 8),
    label: safeLabel(el.getAttribute('aria-label') ?? el.getAttribute('title') ?? ''),
    icons: [el, ...Array.from(el.querySelectorAll('[data-icon]'))].map((i) => i.getAttribute('data-icon')).filter(Boolean),
  };
}

const tree = (el: Element, maxNodes = 1500): DomNode => probeDom(el, { maxDepth: 40, maxNodes, collapseRepeats: false }).tree as DomNode;

export async function messageMenuProbe(doc: Document, params: MessageProbeParams, pace: Pace): Promise<MenuProbeResult | Failure> {
  const header0 = readHeaderTitle(doc);
  if (!params.chat || header0 === null || !sameChatName(header0, params.chat)) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta não é a pedida; nada foi tocado.');
  const footer = queryFirst(doc, COMPOSER_SELECTORS.footer);
  const input = queryFirst(doc, COMPOSER_SELECTORS.input);
  const page = domQuotePage(doc);
  if (!footer || !input || !page) return fail(ErrorCode.COMPOSER_NOT_FOUND, 'Sem a caixa de texto; nada foi tocado.');
  const details: Record<string, unknown> = {};
  const result: MenuProbeResult = { target: 'message', added: [], known: [], closed: true, headerSame: true, details };
  details.composerEmptyBefore = readComposerText(input) === '';
  details.quoteBefore = page.pendingQuote() !== null;
  details.cancelButtonBefore = page.cancelButton() !== null;
  details.footerBefore = tree(footer);
  const quoteGone = (): Promise<true | null> => waitFor(() => (page.pendingQuote() === null ? true : null), QUOTE_PACE.closeWaitMs, pace);

  if (params.cancelQuote) {
    // Só cancela a citação da mensagem pedida (nunca uma do usuário): messageId obrigatório e a faixa tem que conferir com ela.
    if (!params.messageId) return fail(ErrorCode.BAD_REQUEST, 'menu_probe com cancelQuote precisa de messageId.');
    const button = page.cancelButton();
    const pending = page.pendingQuote();
    details.cancelClicked = false;
    const match = pending ? matchQuote(pending, page.findMessage(params.messageId)?.read ?? null) : null;
    if (pending === null) details.cancelSkipped = 'no-quote';
    else if (!match!.ok) details.cancelSkipped = 'quote-does-not-match: ' + (match as { why: string }).why;
    else if (!button) details.cancelSkipped = 'no-cancel-button';
    if (button && pending !== null && match?.ok) {
      details.cancelButton = describeButton(button);
      await pace.sleep(300);
      await page.click(button, pace);
      details.cancelClicked = true;
      details.quoteGone = (await quoteGone()) !== null;
      const f2 = queryFirst(doc, COMPOSER_SELECTORS.footer);
      if (f2) details.footerAfter = tree(f2);
      const in2 = queryFirst(doc, COMPOSER_SELECTORS.input);
      details.composerEmptyAfter = in2 ? readComposerText(in2) === '' : null;
    }
    result.headerSame = readHeaderTitle(doc) === header0;
    return result;
  }

  if (!params.messageId) return fail(ErrorCode.BAD_REQUEST, 'menu_probe com target message precisa de messageId.');
  const row = page.findMessage(params.messageId);
  if (!row) return fail(ErrorCode.MESSAGE_NOT_FOUND, 'A mensagem não está montada na conversa aberta.');
  const panel = queryFirst(doc, CONVERSATION_SELECTORS.messages);
  details.position = page.position(row);
  details.rowsMounted = queryAllFirst(doc, CONVERSATION_SELECTORS.messageRow).length;

  const added: Element[] = [];
  const MO = doc.defaultView?.MutationObserver;
  const obs = MO ? new MO((recs) => { for (const r of recs) for (const n of Array.from(r.addedNodes)) if (n.nodeType === 1) added.push(n as Element); }) : null;
  obs?.observe(doc.body, { childList: true, subtree: true });
  const rootsOf = (list: Element[]): Element[] => list.filter((el) => el.isConnected && !list.some((o) => o !== el && o.contains(el)));
  const finish = (): MenuProbeResult => {
    obs?.disconnect();
    page.unhover(row, pace);
    result.headerSame = readHeaderTitle(doc) === header0;
    return result;
  };

  if (!page.hover(row, pace)) {
    obs?.disconnect();
    return fail(ErrorCode.MESSAGE_NOT_FOUND, 'A mensagem não tem balão.');
  }
  await pace.sleep(700);
  details.hoverRow = tree(row.el, 600);
  details.hoverAdded = rootsOf(added).map((el) => chainOf(el));
  const button = page.menuButton(row);
  details.menuButton = button ? describeButton(button) : null;
  details.menuButtonSelectorHits = selectorList(MESSAGE_MENU_SELECTORS.menuButton).map((s) => row.el.querySelectorAll(s).length);
  if (params.hoverOnly) return finish();

  added.length = 0;
  await pace.sleep(250);
  const before = new Set(page.menus());
  const fresh = (): Element[] => page.menus().filter((m) => !before.has(m));
  if (params.via === 'reaction') {
    // Sessão 4.12: abre a barra dos emojis rápidos pelo botão "Reagir" do balão, sonda e fecha. Nunca clica num emoji.
    const react = queryFirst(row.el, REACTION_SELECTORS.button);
    details.reactionButton = react ? describeButton(react) : null;
    if (!react) return finish();
    result.via = 'reaction';
    await page.click(react, pace);
    await pace.sleep(1_200);
    const roots = rootsOf(added).filter((el) => !row.el.contains(el));
    result.addedRoots = roots.length;
    for (const el of roots.slice(0, 8)) result.added.push({ chain: chainOf(el), tree: tree(el, 900) });
    // Só emojis (nenhuma letra): os rótulos dos botões da barra e se algum está marcado.
    const bare = (s: string): string => (/\p{L}/u.test(s) ? maskShape(s) : s);
    details.reactionLabels = roots.flatMap((el) => Array.from(el.querySelectorAll('button, [role="button"], [role="menuitem"], [role="menuitemradio"]'))).slice(0, 20)
      .map((el) => ({ label: bare(el.getAttribute('aria-label') ?? ''), role: el.getAttribute('role'), testid: el.getAttribute('data-testid'), pressed: el.getAttribute('aria-pressed') ?? el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected') }));
    const bars = fresh();
    details.menusOpened = bars.length;
    const r = await closeOpenedMenus(page, bars, pace, () => QUOTE_PACE.closeWaitMs);
    result.escapeOn = String(r.escapes);
    result.closed = r.closed && roots.every((el) => !el.isConnected);
    return finish();
  }
  const useButton = params.via !== 'contextmenu' && button !== null;
  result.via = useButton ? 'button' : 'contextmenu';
  if (useButton) await page.click(button!, pace);
  else await page.rightClick(row, pace);
  await waitFor(() => (fresh().some((m) => page.menuItems(m).length > 0) ? true : null), QUOTE_PACE.menuWaitMs, pace);
  const opened = fresh();
  const roots = rootsOf(added).filter((el) => !row.el.contains(el));
  result.addedRoots = roots.length;
  for (const el of roots.slice(0, 8)) result.added.push({ chain: chainOf(el), tree: tree(el, 600) });
  details.menusOpened = opened.length;
  const itemMenus = opened.filter((m) => page.menuItems(m).length > 0);
  details.itemMenus = itemMenus.length;
  const menu = itemMenus.length === 1 ? itemMenus[0]! : null;
  const items = menu ? page.menuItems(menu) : [];
  details.items = items.map((i) => ({ label: safeLabel(i.label), tag: i.el.localName, role: i.el.getAttribute('role'), testid: i.el.getAttribute('data-testid') }));
  result.known = items.filter((i) => MENU_ITEM_LABELS.has(i.label)).map((i) => ({ label: i.label, chain: chainOf(i.el).slice(0, 8) }));

  const close = async (): Promise<void> => {
    const r = await closeOpenedMenus(page, opened, pace, () => QUOTE_PACE.closeWaitMs);
    result.escapeOn = String(r.escapes);
    result.closed = r.closed;
  };
  if (!params.reply) {
    await close();
    return finish();
  }
  const pick = items.length > 0 ? pickReplyItem(items) : { missing: 0 };
  details.replyItems = 'item' in pick ? 1 : pick.missing;
  if (!menu || !('item' in pick) || details.composerEmptyBefore !== true || details.quoteBefore !== false) {
    details.replySkipped = !menu ? 'no-item-menu' : !('item' in pick) ? 'reply-items-' + pick.missing : details.composerEmptyBefore !== true ? 'composer-not-empty' : 'quote-already-pending';
    await close();
    return finish();
  }
  await pace.sleep(400);
  if (!page.isConnected(menu) || readHeaderTitle(doc) !== header0) {
    details.replySkipped = 'changed';
    await close();
    return finish();
  }
  added.length = 0;
  // O único item clicado. Depois dele, nenhum Escape.
  await page.click(pick.item.el, pace);
  details.replyClicked = true;
  details.quoteAfterReply = (await waitFor(() => page.pendingQuote(), QUOTE_PACE.stripWaitMs, pace)) !== null;
  await waitFor(() => (opened.every((m) => !page.isConnected(m)) ? true : null), QUOTE_PACE.closeWaitMs, pace);
  details.menusGoneAfterReply = opened.every((m) => !page.isConnected(m));
  result.closed = details.menusGoneAfterReply as boolean;
  const newRoots = rootsOf(added).filter((el) => !(panel && panel.contains(el)) && !opened.some((m) => m.contains(el) || el.contains(m)));
  details.afterReplyAdded = newRoots.slice(0, 10).map((el) => ({ chain: chainOf(el), tree: tree(el, 800) }));
  const f1 = queryFirst(doc, COMPOSER_SELECTORS.footer);
  if (f1) details.footerAfterReply = tree(f1);
  const in1 = queryFirst(doc, COMPOSER_SELECTORS.input);
  details.composerEmptyAfterReply = in1 ? readComposerText(in1) === '' : null;
  details.activeInComposer = in1 ? in1.contains(doc.activeElement) : null;
  const cancel = page.cancelButton();
  details.cancelClicked = false;
  if (cancel && page.pendingQuote() !== null) {
    details.cancelButton = describeButton(cancel);
    await pace.sleep(500);
    await page.click(cancel, pace);
    details.cancelClicked = true;
    details.quoteGone = (await quoteGone()) !== null;
    const f2 = queryFirst(doc, COMPOSER_SELECTORS.footer);
    if (f2) details.footerAfterCancel = tree(f2);
  }
  return finish();
}
