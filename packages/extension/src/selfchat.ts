// Abre a conversa consigo mesmo como uma pessoa: clica no botão "Nova conversa", espera o painel de contatos, acha a linha
// da própria pessoa (a que tem o rótulo "(você)") e clica nela. Dois cliques, nada digitado.
// Não é tool do MCP: é o método open_self_chat da bridge, para o teste manual da digitação (a regra do teste é só digitar
// nessa conversa, e ela pode não estar entre as linhas que a lista de conversas monta).
import { ErrorCode, openSelfChatParamsSchema } from '@zap/shared';
import type { OpenSelfChatResult, ProtocolError } from '@zap/shared';
import { clearOpenMark } from './baseline';
import { between, cleanText, isUnread, readChatRow, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { exclusive } from './lock';
import { CLICK_PACE, MIN_WAIT_AFTER_CLICK_MS, foldName, humanClick, readHeaderTitle, waitForOpen } from './openchat';
import { CHAT_LIST_SELECTORS, NEW_CHAT_SELECTORS, queryAllFirst, queryFirst } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Prazo do open_self_chat inteiro (abaixo dos 30 s da bridge). */
export const OPEN_SELF_CHAT_DEADLINE_MS = 22_000;
/** Quanto esperar o painel "Nova conversa" mostrar a linha "(você)". */
export const SELF_PANEL_WAIT_MS = 6_000;
/** Quanto esperar a conversa abrir depois do clique na linha (cortado ao prazo). */
export const SELF_OPEN_WAIT_MS = 8_000;
const POLL_MS = 150;

/** O que o open_self_chat precisa da página. Fácil de imitar nos testes. */
export interface SelfChatPage<E = unknown> {
  headerTitle(): string | null;
  isHidden(): boolean;
  /** O botão "Nova conversa" e se ele está desabilitado (o WhatsApp às vezes o desabilita; aí o clique não faz nada). */
  newChatButton(): { el: E; disabled: boolean } | null;
  /** A linha da conversa consigo mesmo no painel aberto, com o nome dela (null se o nome não deu para ler). */
  selfEntry(): { el: E; name: string | null } | null;
  /** Botão de voltar do painel, ou null. */
  backButton(): E | null;
  /** A lista de conversas mostra essa conversa (linha montada) com não lidas? null se ela não está montada. */
  listedUnread(name: string): boolean | null;
  click(el: E, pace: Pace): Promise<void>;
  /** Espera o cabeçalho ter um título que case e a área de mensagens existir; devolve o título, ou null no fim do prazo. */
  waitOpen(matches: (title: string) => boolean, timeoutMs: number, pace: Pace): Promise<string | null>;
}

/** Nome sem o "(você)" / "(you)" que o WhatsApp põe depois do nome da própria pessoa, sem acento e sem maiúscula. */
export function selfKey(name: string): string {
  return foldName(name).replace(/\s*\((?:voce|you)\)\s*$/u, '').trim();
}

export interface OpenSelfChatOptions {
  deadlineMs?: number;
  panelWaitMs?: number;
  openWaitMs?: number;
}

export async function openSelfChat<E>(page: SelfChatPage<E>, pace: Pace, opts: OpenSelfChatOptions = {}): Promise<OpenSelfChatResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? OPEN_SELF_CHAT_DEADLINE_MS);
  const hidden = page.isHidden();
  const pause = async (range: readonly [number, number]): Promise<void> => {
    if (!page.isHidden()) await pace.sleep(between(pace, range));
  };
  /** Fecha o painel pelo botão de voltar (se achar), sem abrir nada. */
  const closePanel = async (): Promise<void> => {
    const back = page.backButton();
    if (back === null) return;
    await pause(CLICK_PACE.hoverMs);
    await page.click(back, pace);
  };

  const button = page.newChatButton();
  if (button === null) {
    return fail(ErrorCode.SELF_CHAT_NOT_FOUND, 'Não achei o botão "Nova conversa" no topo da lista; nada foi clicado.');
  }
  if (button.disabled) {
    return fail(ErrorCode.SELF_CHAT_NOT_FOUND, 'O botão "Nova conversa" está desabilitado no WhatsApp Web agora; nada foi clicado. Tente de novo mais tarde.');
  }
  await pause(CLICK_PACE.hoverMs);
  await page.click(button.el, pace);

  // Espera o painel montar a linha "(você)".
  const panelUntil = Math.min(deadline, pace.now() + (opts.panelWaitMs ?? SELF_PANEL_WAIT_MS));
  let entry = page.selfEntry();
  while (entry === null && pace.now() < panelUntil) {
    await pace.sleep(POLL_MS);
    entry = page.selfEntry();
  }
  if (entry === null) {
    await closePanel();
    return fail(ErrorCode.SELF_CHAT_NOT_FOUND, 'O painel "Nova conversa" não mostrou a linha "(você)"; fechei o painel sem abrir nada.');
  }
  if (entry.name === null || selfKey(entry.name) === '') {
    await closePanel();
    return fail(ErrorCode.SELF_CHAT_NOT_FOUND, 'Achei a linha "(você)", mas não o nome dela; fechei o painel sem abrir nada.');
  }
  const key = selfKey(entry.name);
  // A regra das não lidas vale aqui também: se a conversa estiver montada na lista com não lidas, não abre.
  if (page.listedUnread(entry.name) === true) {
    await closePanel();
    return fail(ErrorCode.CHAT_UNREAD, 'A conversa consigo mesmo tem mensagens não lidas: não foi aberta (fechei o painel).');
  }
  await pause(CLICK_PACE.hoverMs);
  // A linha pode ter sido redesenhada durante a pausa: clica na versão montada agora.
  const fresh = page.selfEntry();
  if (fresh === null || fresh.name === null || selfKey(fresh.name) !== key) {
    await closePanel();
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'A linha "(você)" mudou antes do clique; fechei o painel sem abrir nada.');
  }
  // Segunda conferência, logo antes do clique (pode ter chegado mensagem durante a pausa).
  if (page.listedUnread(fresh.name) === true) {
    await closePanel();
    return fail(ErrorCode.CHAT_UNREAD, 'A conversa consigo mesmo tem mensagens não lidas: não foi aberta (fechei o painel).');
  }
  // Aba escondida, timers lentos: sem tempo para a conversa carregar antes do timeout da bridge, não clica.
  if (deadline - pace.now() < MIN_WAIT_AFTER_CLICK_MS) {
    await closePanel();
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'O tempo acabou antes do clique na linha "(você)" (página lenta?); fechei o painel sem abrir nada.');
  }
  await page.click(fresh.el, pace);
  const waitMs = Math.max(0, Math.min(opts.openWaitMs ?? SELF_OPEN_WAIT_MS, deadline - pace.now()));
  const opened = await page.waitOpen((t) => selfKey(t) === key, waitMs, pace);
  if (opened === null) {
    return fail(ErrorCode.CHAT_OPEN_FAILED, 'Cliquei na linha "(você)", mas a conversa não carregou em ' + (waitMs / 1000).toFixed(1) + ' s.');
  }
  return { name: cleanText(opened), opened: true, ...(hidden || page.isHidden() ? { tabHidden: true as const } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

export function domSelfChatPage(doc: Document): SelfChatPage<Element> {
  const drawer = (): Element | null => queryFirst(doc, NEW_CHAT_SELECTORS.drawer);
  return {
    headerTitle: () => readHeaderTitle(doc),
    isHidden: () => doc.visibilityState === 'hidden',
    newChatButton() {
      const el = queryFirst(doc, NEW_CHAT_SELECTORS.button);
      if (!el) return null;
      return { el, disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' };
    },
    selfEntry() {
      const panel = drawer();
      const row = panel ? queryFirst(panel, NEW_CHAT_SELECTORS.selfRow) : null;
      // Só vale com o rótulo "(você)": sem ele, não há como ter certeza de que a linha é a da própria pessoa.
      if (!row || !queryFirst(row, NEW_CHAT_SELECTORS.youLabel)) return null;
      const nameEl = queryFirst(row, NEW_CHAT_SELECTORS.entryName);
      const name = nameEl ? cleanText(nameEl.getAttribute('title') ?? '') : '';
      return { el: row, name: name === '' ? null : name };
    },
    backButton() {
      const panel = drawer();
      return panel ? queryFirst(panel, NEW_CHAT_SELECTORS.back) : null;
    },
    listedUnread(name) {
      const key = selfKey(name);
      const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((el) => readChatRow(el)).filter((r) => r !== null);
      const hit = rows.filter((r) => selfKey(r.item.name) === key);
      return hit.length === 0 ? null : hit.some((r) => isUnread(r.item));
    },
    click: (el, pace) => humanClick(el, pace),
    waitOpen: (matches, timeoutMs, pace) => waitForOpen(doc, matches, timeoutMs, pace),
  };
}

/** Resposta do content script ao open_self_chat (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerOpenSelfChat(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<OpenSelfChatResult | Failure> {
  const parsed = openSelfChatParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para open_self_chat (não recebe nenhum).');
  return exclusive(() => {
    // Marca de abertura do envio aprovado (baseline.ts): o open_self_chat (teste manual) apaga a de antes e nunca anota uma; um
    // envio que tenha esta conversa aberta no meio fica sem marca, e o send_draft recusa.
    clearOpenMark();
    return openSelfChat(domSelfChatPage(doc), pace);
  });
}
