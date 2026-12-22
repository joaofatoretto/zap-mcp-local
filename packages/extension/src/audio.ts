// Mensagens de voz (sessão 5.2).
// - download_audio: pede o download de uma mensagem de voz da conversa aberta como uma pessoa: passa o ponteiro por cima do balão,
//   clica na seta do menu da mensagem que aparece e clica em "Baixar". Só quando a seta não aparece, um clique com o botão DIREITO
//   no balão (contextmenu) abre o mesmo menu (como no quote_message). O ÚNICO item de menu que este arquivo clica é o achado por
//   DOWNLOAD_LABELS. O Chrome salva o arquivo na pasta de downloads; quem o acha é o MCP. Sem permissão nova na extensão.
// Todos os eventos sintéticos (ponteiro por cima, botão direito, saída do ponteiro) são despachados no próprio balão
// (msg-container), nunca num elemento dentro dele: o player da mensagem de voz (botão de reproduzir, barra de progresso, botão de
// velocidade, dentro do ptt_audio_body) nunca recebe evento nenhum, e um evento despachado no balão sobe para os pais, nunca desce
// para os filhos. O botão de reproduzir só é LIDO (o rótulo, antes e depois do clique), para avisar se o estado do player mudou.
// Fora do menu, o único clique é na seta do menu da mensagem (e ela nunca é aceita dentro do player). Nunca digita, nunca manda
// Enter, nunca clica em reproduzir, na barra, na velocidade nem em outro item. Escape só dentro de um menu que nós abrimos e que
// ainda está na página, e nunca depois do clique em "Baixar". Nunca rola para baixo (nem com allowUnread): uma mensagem abaixo da
// parte visível da conversa é MESSAGE_NOT_FOUND, então nada daqui faz o WhatsApp mostrar (e marcar como lidas) mensagens não lidas.
// Nenhuma mensagem de erro traz conteúdo da tela.
import { DOWNLOAD_AUDIO_DEADLINE_MS, ErrorCode, downloadAudioParamsSchema, sameChatName } from '@zap/shared';
import type { DownloadAudioResult, ProtocolError } from '@zap/shared';
import { between, cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import type { MenuItem } from './chatmenu';
import { exclusive } from './lock';
import { CLICK_PACE } from './openchat';
import { QUOTE_PACE, closeOpenedMenus, domQuotePage, findMessageRow, waitFor } from './quote';
import type { MessageHandle, QuotePage } from './quote';
import { DOWNLOAD_LABELS, isInsideAudioPlayer, readAudioPlayLabel } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Abaixo disto de prazo restante, não passa o ponteiro nem abre o menu (seta 1,5 s + olhar + clique + menu 2 s + olhar + fechar 3 × 1,2 s). */
export const MIN_TIME_TO_OPEN_DOWNLOAD_MENU_MS = 9_000;
/** Abaixo disto de prazo restante, não clica em "Baixar" (o clique e a espera dos menus sumirem). */
export const MIN_TIME_TO_CLICK_DOWNLOAD_MS = 2_000;

/** O alvo do clique: o ÚNICO item cujo rótulo está em DOWNLOAD_LABELS. Nenhum outro rótulo jamais vira alvo de clique. */
export function pickDownloadItem<M>(items: MenuItem<M>[]): { item: MenuItem<M> } | { missing: number } {
  const hits = items.filter((i) => DOWNLOAD_LABELS.has(i.label));
  return hits.length === 1 ? { item: hits[0]! } : { missing: hits.length };
}

/**
 * O que o download_audio precisa da página: o mesmo do quote_message (sem a caixa de texto e a citação) e a leitura do rótulo do
 * botão de reproduzir. Fácil de imitar nos testes (E: linha; M: elementos clicáveis e menus).
 */
export interface AudioPage<E = unknown, M = unknown> extends Pick<
  QuotePage<E, M>,
  | 'headerTitle' | 'isHidden' | 'unreadBelow' | 'findMessage' | 'position' | 'bringIntoView' | 'hover' | 'unhover' | 'menuButton'
  | 'rightClick' | 'click' | 'menus' | 'menuItems' | 'isConnected' | 'escape'
> {
  /** Rótulo conhecido do botão de reproduzir/pausar da mensagem (só lido, nunca clicado); null sem o botão ou com outro rótulo. */
  playLabel(row: MessageHandle<E>): string | null;
}

export interface DownloadAudioOptions {
  chat: string;
  id: string;
  allowUnread: boolean;
  /** Prazo do download_audio inteiro, contado do começo (padrão DOWNLOAD_AUDIO_DEADLINE_MS). */
  deadlineMs?: number;
}

const MSG = {
  mismatch: 'A conversa aberta não é a pedida (o cabeçalho mostra outro nome): nada foi clicado.',
  unread:
    'A conversa aberta tem mensagens não lidas abaixo da tela: nada foi clicado. Só baixe com allowUnread se o usuário autorizou explicitamente.',
  below:
    'A mensagem está abaixo da parte visível da conversa, e o Zap nunca rola para baixo até ela (isso poderia marcar mensagens como lidas), nem com allowUnread: nada foi clicado nem rolado.',
  notFound:
    'A mensagem não está montada na conversa aberta (só as que estão perto da tela ficam na página): nada foi clicado. Leia a conversa com read_messages e use um id devolvido agora.',
  notVoice: 'A mensagem pedida não é uma mensagem de voz: nada foi clicado.',
} as const;

/**
 * Pede o download da mensagem de voz id da conversa aberta, como uma pessoa:
 * 1. o cabeçalho tem que ser chat (CHAT_MISMATCH); sem não lidas abaixo da tela a não ser com allowUnread (CHAT_UNREAD; o
 *    allowUnread só tira esta recusa);
 * 2. acha a linha pelo id entre as montadas com balão (MESSAGE_NOT_FOUND); ela tem que ser uma mensagem de voz
 *    (NOT_A_VOICE_MESSAGE). Balão acima da parte visível: rola para cima até ele; abaixo: sempre MESSAGE_NOT_FOUND, sem rolar
 *    (nunca rola para baixo, nem com allowUnread);
 * 3. pausa, confere de novo (conversa, mensagem montada, de voz e não abaixo da tela, prazo); lê o rótulo do botão de reproduzir
 *    (só lê);
 * 4. passa o ponteiro por cima do balão e espera a seta do menu (até 1,5 s); clica nela. Só sem a seta, botão direito no balão;
 * 5. espera (até 2 s) menus NOVOS; o de itens é o novo que tem itens. O alvo é o único item "Baixar" (DOWNLOAD_LABELS). Sem ele
 *    (ou com dois): fecha os menus novos com Escape e MENU_ITEM_NOT_FOUND. Nenhum menu novo: DOWNLOAD_FAILED;
 * 6. pausa e confere tudo de novo (menu na página, mesma conversa, mensagem montada e de voz, mesmo item, prazo); senão fecha e erro;
 * 7. clica em "Baixar" (o único clique num item). Depois disso nunca sai Escape;
 * 8. espera (até 1,2 s) os menus sumirem (se algum ficar, menuLeftOpen) e lê de novo o rótulo do botão de reproduzir: se mudou,
 *    playStateChanged (o MCP avisa o usuário).
 * No fim (sucesso, falha ou exceção), o ponteiro sai de cima do balão, se passou por ele. Numa exceção antes do clique em "Baixar",
 * os menus que nós abrimos são fechados (Escape, como numa falha); depois do clique, nunca. A exceção segue para quem chamou (INTERNAL).
 */
export async function downloadAudio<E, M>(page: AudioPage<E, M>, pace: Pace, opts: DownloadAudioOptions): Promise<DownloadAudioResult | Failure> {
  // Pior caso (aba visível): conferências e rolagem ~1,2 s; só abre o menu com pelo menos 9 s de prazo; só clica em "Baixar" com
  // 2 s. As esperas depois do clique são cortadas ao prazo de 25 s, abaixo dos 30 s da bridge.
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? DOWNLOAD_AUDIO_DEADLINE_MS);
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
  const isVoice = (row: MessageHandle<E>): boolean => row.read.media?.kind === 'audio';

  // 1. Conferências, sem tocar em nada.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  const below = page.unreadBelow();
  if (below !== null && below > 0 && !opts.allowUnread) return fail(ErrorCode.CHAT_UNREAD, MSG.unread);

  // 2. A mensagem, na tela, e de voz.
  let row = page.findMessage(opts.id);
  if (row === null) return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.notFound);
  if (!isVoice(row)) return fail(ErrorCode.NOT_A_VOICE_MESSAGE, MSG.notVoice);
  const where = page.position(row);
  if (where === 'below') return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.below);
  if (where !== 'visible' && !page.isHidden() && page.bringIntoView(row)) await pace.sleep(between(pace, CLICK_PACE.settleMs));

  // 3. Olha e confere de novo.
  await pause(CLICK_PACE.hoverMs);
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  row = page.findMessage(opts.id);
  if (row === null) return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.notFound);
  if (!isVoice(row)) return fail(ErrorCode.NOT_A_VOICE_MESSAGE, MSG.notVoice);
  if (page.position(row) === 'below') return fail(ErrorCode.MESSAGE_NOT_FOUND, MSG.below);
  if (deadline - pace.now() < MIN_TIME_TO_OPEN_DOWNLOAD_MENU_MS) {
    return fail(ErrorCode.DOWNLOAD_FAILED, 'O tempo acabou antes de abrir o menu da mensagem (a página está lenta?): nada foi clicado. Tente de novo.');
  }
  // Só leitura do rótulo do botão de reproduzir: nunca um evento no player.
  const playBefore = page.playLabel(row);
  const read = row.read;

  // 4. Ponteiro por cima do balão (o msg-container, nunca o player dentro dele); a seta do menu aparece. Sem ela, o botão direito
  //    no balão abre o mesmo menu.
  if (!page.hover(row, pace)) return fail(ErrorCode.DOWNLOAD_FAILED, 'Não achei o balão da mensagem para passar o ponteiro: nada foi clicado.');
  const msgRow = row;
  // Daqui em diante o ponteiro está no balão: no fim (retorno ou exceção) ele sai. Numa exceção antes do clique em "Baixar", os
  // menus que nós abrimos (os novos desde a foto before) são fechados como numa falha; depois do clique, nunca sai Escape.
  let before: Set<M> | null = null;
  let opened: M[] | null = null;
  let clicked = false;
  try {
    const button = await waitFor(() => page.menuButton(msgRow), QUOTE_PACE.buttonWaitMs, pace);
    if (button !== null) await pause(CLICK_PACE.hoverMs);
    before = new Set(page.menus());
    const seen = before;
    const fresh = (): M[] => page.menus().filter((m) => !seen.has(m));
    let via: 'button' | 'contextmenu';
    if (button !== null) {
      via = 'button';
      await page.click(button, pace);
    } else {
      via = 'contextmenu';
      if (!(await page.rightClick(row, pace))) {
        return fail(ErrorCode.DOWNLOAD_FAILED, 'A seta do menu da mensagem não apareceu e não achei onde clicar com o botão direito: nada foi clicado.');
      }
    }

    // 5. Os menus novos; o de itens é o que tem itens (a barra de reações também é um [role=menu], sem itens).
    const withItems = (ms: M[]): M[] => ms.filter((m) => page.menuItems(m).length > 0);
    await waitFor(() => (withItems(fresh()).length > 0 ? true : null), QUOTE_PACE.menuWaitMs, pace);
    const ours = fresh();
    opened = ours;
    const close = async (): Promise<void> => {
      await closeOpenedMenus(page, ours, pace, () => left(QUOTE_PACE.closeWaitMs));
    };
    if (ours.length === 0) {
      return fail(ErrorCode.DOWNLOAD_FAILED, 'O menu da mensagem não abriu (' + (via === 'button' ? 'seta do menu' : 'botão direito') + '): nenhum item foi clicado.');
    }
    const itemMenus = withItems(ours);
    if (itemMenus.length !== 1) {
      await close();
      return itemMenus.length === 0
        ? fail(ErrorCode.MENU_ITEM_NOT_FOUND, 'O menu da mensagem abriu sem itens; fechei-o sem clicar em nada.')
        : fail(ErrorCode.DOWNLOAD_FAILED, 'Mais de um menu com itens abriu ao mesmo tempo; fechei-os sem clicar em nada.');
    }
    const menu = itemMenus[0]!;
    const pick = pickDownloadItem(page.menuItems(menu));
    if ('missing' in pick) {
      await close();
      const why = pick.missing === 0 ? 'não tem o item "Baixar"' : 'tem mais de um item "Baixar"';
      return fail(ErrorCode.MENU_ITEM_NOT_FOUND, 'O menu da mensagem abriu, mas ' + why + '; fechei o menu sem clicar em nada.');
    }
    const item = pick.item;

    // 6. Olha o item antes de clicar e confere tudo de novo.
    await pause(CLICK_PACE.hoverMs);
    const recheck = (): Failure | null => {
      if (!page.isConnected(menu)) return fail(ErrorCode.DOWNLOAD_FAILED, 'O menu da mensagem fechou antes do clique: nada foi clicado. Tente de novo.');
      if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa mudou antes do clique em "Baixar": fechei o menu sem clicar em nada.');
      const now = page.findMessage(opts.id);
      if (now === null) return fail(ErrorCode.MESSAGE_NOT_FOUND, 'A mensagem saiu da tela antes do clique: fechei o menu sem clicar em nada.');
      if (!isVoice(now)) return fail(ErrorCode.DOWNLOAD_FAILED, 'A mensagem mudou antes do clique (não parece mais uma mensagem de voz): fechei o menu sem clicar em nada.');
      if (!page.menuItems(menu).some((i) => i.el === item.el && DOWNLOAD_LABELS.has(i.label))) {
        return fail(ErrorCode.DOWNLOAD_FAILED, 'O item do menu mudou antes do clique: fechei o menu sem clicar em nada. Tente de novo.');
      }
      if (deadline - pace.now() < MIN_TIME_TO_CLICK_DOWNLOAD_MS) {
        return fail(ErrorCode.DOWNLOAD_FAILED, 'O tempo acabou antes do clique em "Baixar": fechei o menu sem clicar em nada. Tente de novo.');
      }
      return null;
    };
    const changed = recheck();
    if (changed) {
      await close();
      return changed;
    }

    // 7. O clique (o único num item de menu). Daqui em diante nunca sai Escape (nem se o clique lançar: ele pode ter acontecido).
    clicked = true;
    await page.click(item.el, pace);

    // 8. Os menus somem sozinhos depois do clique: só espera; se algum continuar na página, fica. Depois, só LÊ o botão de reproduzir.
    await waitFor(() => (ours.every((m) => !page.isConnected(m)) ? true : null), left(QUOTE_PACE.closeWaitMs), pace);
    const menuLeftOpen = ours.some((m) => page.isConnected(m));
    const after = page.findMessage(opts.id);
    const playAfter = after ? page.playLabel(after) : null;
    const playStateChanged = playAfter !== null && playAfter !== playBefore;
    return {
      chat: target,
      id: opts.id,
      ...(read.dir !== 'unknown' ? { fromMe: read.dir === 'out' } : {}),
      ...(read.media?.duration ? { duration: read.media.duration } : {}),
      via,
      ...(menuLeftOpen ? { menuLeftOpen: true as const } : {}),
      ...(playStateChanged ? { playStateChanged: true as const } : {}),
      ...(hidden0 || page.isHidden() ? { tabHidden: true as const } : {}),
    };
  } catch (err) {
    if (!clicked) {
      try {
        const seen = before;
        const ours = opened ?? (seen ? page.menus().filter((m) => !seen.has(m)) : []);
        if (ours.length > 0) await closeOpenedMenus(page, ours, pace, () => left(QUOTE_PACE.closeWaitMs));
      } catch {
        // A página falhou de novo: a exceção original é a que vale.
      }
    }
    throw err;
  } finally {
    try {
      page.unhover(msgRow, pace);
    } catch {
      // Tirar o ponteiro é o melhor esforço: nunca troca o resultado nem a exceção.
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/**
 * A página de verdade do download_audio: a mesma do quote_message (domQuotePage: ponteiro, botão direito e saída no balão, a seta
 * do menu, os menus e o Escape), com duas travas a mais: a seta do menu nunca é aceita dentro do player de voz, e o clique recusa
 * (lança) qualquer elemento dentro do player. null se não houver conversa aberta.
 */
export function domDownloadPage(doc: Document): AudioPage<Element, Element> | null {
  const q = domQuotePage(doc);
  if (!q) return null;
  return {
    headerTitle: q.headerTitle,
    isHidden: q.isHidden,
    unreadBelow: q.unreadBelow,
    findMessage: q.findMessage,
    position: q.position,
    bringIntoView: q.bringIntoView,
    // Os eventos do ponteiro (e o botão direito) vão para o balão (msg-container) em si: nunca para o player dentro dele.
    hover: q.hover,
    unhover: q.unhover,
    rightClick: q.rightClick,
    menuButton(row) {
      const button = q.menuButton(row);
      return button && !isInsideAudioPlayer(button) ? button : null;
    },
    async click(el, pace) {
      if (isInsideAudioPlayer(el)) throw new Error('clique recusado: controle do player de voz');
      await q.click(el, pace);
    },
    menus: q.menus,
    menuItems: q.menuItems,
    isConnected: q.isConnected,
    escape: q.escape,
    playLabel(row) {
      // Relê a linha pelo id (o WhatsApp pode ter trocado o elemento); só lê o aria-label.
      const el = row.el.isConnected ? row.el : findMessageRow(doc, row.id);
      return el ? readAudioPlayLabel(el) : null;
    },
  };
}

const NO_CHAT = 'Nenhuma conversa aberta: abra a conversa (open_chat) antes.';

/** Resposta do content script ao download_audio. Uma operação por aba de cada vez (BUSY). */
export async function answerDownloadAudio(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<DownloadAudioResult | Failure> {
  const parsed = downloadAudioParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para download_audio (chat com 1–200 caracteres; id de mensagem do read_messages; allowUnread opcional).');
  const page = domDownloadPage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  return exclusive(() => downloadAudio(page, pace, parsed.data));
}
