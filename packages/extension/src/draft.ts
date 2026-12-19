// Rascunho na caixa de texto da conversa aberta: confere a conversa, põe o foco na caixa como uma pessoa e digita o texto em
// ritmo humano. NUNCA envia: nenhum evento de tecla Enter (nem com Shift), nenhum comando de parágrafo novo, nenhum clique no
// botão de enviar ou no de mensagem de voz.
// Como escreve: o texto vai por document.execCommand('insertText') (no Chrome o execCommand NÃO dispara beforeinput; o Lexical
// pega a mudança pelo DOM). A quebra de linha é um beforeinput sintético com inputType "insertLineBreak", que o Lexical trata
// como INSERT_LINE_BREAK_COMMAND, o mesmo comando em que o Shift+Enter termina (nunca KEY_ENTER_COMMAND). Apagar (clear_draft)
// é um beforeinput "deleteContentBackward" com todo o conteúdo selecionado. Os comandos insertLineBreak e delete do execCommand
// NÃO servem: o primeiro corrompe o estado do Lexical, o segundo não apaga nada. Conferido com o lexical 0.54 no Chromium;
// ainda não no WhatsApp real.
import { ErrorCode, TYPE_DRAFT_BUDGET_MS, TYPE_DRAFT_DEADLINE_MS, clearDraftParamsSchema, normalizeDraftText, typeDraftParamsSchema } from '@zap/shared';
import type { ClearDraftResult, ProtocolError, Quoting, TypeDraftResult } from '@zap/shared';
import { between, cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { clearBaseline, noteBaseline, readLastMessageId } from './baseline';
import { exclusive } from './lock';
import { readUnreadBelow } from './messages';
import type { Quoted, RawMessage } from './messages';
import { humanClick, readHeaderTitle } from './openchat';
import { matchQuote, quoteKey, quotingOf, readMessageById, readPendingQuote } from './quote';
import { COMPOSER_SELECTORS, CONVERSATION_SELECTORS, queryFirst, readComposerText } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** O que o rascunho precisa da página. Fácil de imitar nos testes. */
export interface ComposerPage {
  /** Título da conversa aberta (cabeçalho), ou null. */
  headerTitle(): string | null;
  isHidden(): boolean;
  /** Contagem de não lidas no botão de rolar até o fim da conversa aberta, ou null. */
  unreadBelow(): number | null;
  /** A conversa aberta tem a caixa de texto. */
  hasComposer(): boolean;
  /** Texto da caixa como o usuário vê ('' quando vazia). */
  text(): string;
  /** A citação (resposta) pendente acima da caixa, lida como os blocos citados dos balões, ou null. */
  pendingQuote(): Quoted | null;
  /** A mensagem montada (com balão) da conversa aberta com esse data-id, lida; null se não estiver montada. */
  message(id: string): RawMessage | null;
  /** Clique de pessoa na caixa, foco e cursor no fim. true só se o foco ficou na caixa. */
  focus(pace: Pace): Promise<boolean>;
  /** Insere texto onde está o cursor (um execCommand insertText). false se a caixa não está com o foco ou recusou. */
  insertText(s: string): boolean;
  /**
   * Quebra de linha: beforeinput "insertLineBreak" na caixa (o comando do Shift+Enter). Nunca um parágrafo novo, nunca a tecla
   * Enter. false se a caixa não tem o foco ou se o editor não tratou o evento (não chamou preventDefault).
   */
  insertLineBreak(): boolean;
  /** Evento de tecla "de enfeite" em volta de uma inserção de 1 caractere imprimível (keydown antes, keyup depois). */
  key(type: 'keydown' | 'keyup', ch: string): void;
  /** Seleciona todo o conteúdo da caixa e apaga (beforeinput "deleteContentBackward"); false se o editor não tratou. */
  clear(): boolean;
}

/** Faixas de tempo (ms) da digitação, como uma pessoa. */
export const TYPING_PACE = {
  /** Olhar a caixa antes de clicar nela. */
  lookMs: [300, 800],
  /** Depois do foco, antes da primeira tecla. */
  startMs: [200, 500],
  /** Entre um caractere e o próximo. */
  charMs: [45, 140],
  /** Depois de espaço ou pontuação, às vezes (esta chance) uma pausa a mais. */
  wordPauseChance: 0.3,
  wordPauseMs: [80, 260],
  /** Raramente, uma pausa de quem parou para pensar. */
  thinkChance: 0.02,
  thinkMs: [600, 1500],
  /** Antes de cada quebra de linha. */
  lineBreakMs: [250, 700],
  /** Espera curta antes de conferir a caixa de novo (o editor pode atualizar a tela um instante depois). */
  settleMs: [150, 350],
} as const;

/** Faltando menos que isto do orçamento de digitação, o resto do texto vai de uma vez, sem mais pausas. */
export const TYPING_RUSH_RESERVE_MS = 1_500;
/** Guardado do prazo do type_draft para a conferência final (uma pausa curta e a leitura da caixa). */
export const TYPING_FINISH_RESERVE_MS = 1_500;

const mean = ([min, max]: readonly [number, number]): number => (min + max) / 2;

// ---------------------------------------------------------------------------------------------
// Teclas
// ---------------------------------------------------------------------------------------------

/** Um único caractere imprimível (um code point, sem controle, formato, separador de linha ou parágrafo). Enter, \n e \r não são. */
export function isPrintableKey(ch: string): boolean {
  return Array.from(ch).length === 1 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(ch);
}

/** Caracteres que um teclado comum produz com uma tecla (letras, números, pontuação, símbolos, espaço; sem emoji). */
function isKeyboardChar(ch: string): boolean {
  return ch.length === 1 && /^[\p{L}\p{N}\p{P}\p{S}\p{M} ]$/u.test(ch) && !/\p{Extended_Pictographic}/u.test(ch);
}

/**
 * Único lugar que cria eventos de teclado: keydown/keyup de UM caractere imprimível (key = o caractere). Lança erro para
 * qualquer outra coisa (Enter, quebra de linha, retorno de carro, texto com mais de um caractere): no WhatsApp Web a tecla
 * Enter ENVIA a mensagem, e quebra de linha nunca passa por aqui (só insertLineBreak).
 */
export function dispatchCharKey(target: Element, type: 'keydown' | 'keyup', ch: string): void {
  if (type !== 'keydown' && type !== 'keyup') throw new Error('tipo de evento de tecla recusado');
  if (!isPrintableKey(ch)) throw new Error('tecla recusada: só um caractere imprimível isolado ganha evento de tecla');
  const win = target.ownerDocument.defaultView as (Window & { KeyboardEvent?: typeof KeyboardEvent }) | null;
  const Ctor = win?.KeyboardEvent ?? KeyboardEvent;
  target.dispatchEvent(new Ctor(type, { key: ch, bubbles: true, composed: true, cancelable: true }));
}

/** Os únicos tipos de edição que viram beforeinput sintético. */
export type EditInputType = 'insertLineBreak' | 'deleteContentBackward';

/**
 * Único lugar que cria eventos de edição: um beforeinput sintético na caixa, só com inputType "insertLineBreak" (quebra de linha,
 * o comando do Shift+Enter) ou "deleteContentBackward" (apagar a seleção). Lança erro para qualquer outro tipo (em especial o de
 * parágrafo novo, que no WhatsApp pode virar envio). Devolve se o editor tratou o evento (defaultPrevented).
 */
export function dispatchEditInput(target: Element, inputType: EditInputType): boolean {
  if (inputType !== 'insertLineBreak' && inputType !== 'deleteContentBackward') throw new Error('tipo de edição recusado');
  const win = target.ownerDocument.defaultView as (Window & { InputEvent?: typeof InputEvent }) | null;
  const Ctor = win?.InputEvent ?? InputEvent;
  const event = new Ctor('beforeinput', { inputType, bubbles: true, cancelable: true, composed: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

// ---------------------------------------------------------------------------------------------
// Comparação e divisão do texto
// ---------------------------------------------------------------------------------------------

/**
 * Forma de comparar o texto da caixa com o pedido: CRLF vira \n, NFC, NBSP vira espaço, sem caracteres invisíveis de formato
 * (\p{Cf}, como o readComposerText) nem seletores de variação de emoji (o WhatsApp pode desenhar o emoji sem eles).
 */
export function comparableDraft(s: string): string {
  return normalizeDraftText(s).normalize('NFC').replace(/\xa0/g, ' ').replace(/\p{Cf}/gu, '').replace(/[\u{FE0E}\u{FE0F}]/gu, '');
}

/** Divide em grafemas (um emoji composto é um só), para nunca inserir meio caractere. */
export function graphemes(s: string): string[] {
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Seg === undefined) return Array.from(s);
  return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
}

const isSpace = (g: string | undefined): boolean => g !== undefined && /^\s+$/u.test(g);

/**
 * Fim da próxima rajada que começa em pos, com até size grafemas, sem passar do fim da linha. Com mais de um grafema e no meio
 * de uma palavra, corta depois do último espaço da rajada (se houver), como quem digita uma palavra de cada vez.
 */
export function burstEnd(line: readonly string[], pos: number, size: number): number {
  const end = Math.min(line.length, pos + Math.max(1, size));
  if (size <= 1 || end >= line.length || isSpace(line[end]) || isSpace(line[end - 1])) return end;
  for (let j = end - 1; j > pos; j--) if (isSpace(line[j])) return j + 1;
  return end;
}

// ---------------------------------------------------------------------------------------------
// Digitação
// ---------------------------------------------------------------------------------------------

export interface TypeDraftOptions {
  /** Título exato esperado no cabeçalho (o nome que o open_chat devolveu). */
  chat: string;
  text: string;
  allowUnread: boolean;
  /** id da mensagem que o rascunho deve citar (a citação pendente tem que ser dela). Sem quote, nenhuma citação pode estar pendente. */
  quote?: string | undefined;
  /** Prazo do type_draft inteiro, contado do começo (padrão TYPE_DRAFT_DEADLINE_MS). */
  deadlineMs?: number;
  /** Tempo máximo digitando (padrão TYPE_DRAFT_BUDGET_MS). */
  budgetMs?: number;
  /**
   * Chamado uma vez, depois das conferências e logo antes do primeiro caractere, com o título conferido. Só anota (a linha de base
   * do envio aprovado, baseline.ts); não muda nada da digitação.
   */
  onStart?: (chat: string) => void;
}

const MSG = {
  mismatch: 'A conversa aberta não é a pedida (o cabeçalho mostra outro nome): nada foi digitado.',
  unread:
    'A conversa aberta tem mensagens não lidas abaixo da tela: nada foi digitado. Só escreva com allowUnread se o usuário autorizou explicitamente.',
  noComposer: 'A conversa aberta não tem a caixa de texto (grupo em que só admins escrevem, contato bloqueado?): nada foi digitado.',
  exists:
    'A caixa de texto desta conversa já tem texto (provavelmente um rascunho do usuário): nada foi digitado nem tocado. Peça ao usuário para enviar ou apagar esse texto antes.',
  existsAfterFocus:
    'A caixa de texto ganhou texto logo depois do clique (o usuário começou a escrever?): nada foi digitado. Peça ao usuário para enviar ou apagar esse texto antes.',
  noFocus: 'Não consegui pôr o foco na caixa de texto: nada foi digitado.',
  rejected: 'A caixa de texto não aceitou o texto: nada foi digitado.',
  interrupted:
    'A conversa ou a caixa de texto mudou enquanto eu digitava (alguém mexeu na tela?): parei na hora. Parte do rascunho pode estar na caixa; nada foi enviado.',
  lateStart:
    'O tempo acabou antes de começar a digitar (a página está lenta, aba em segundo plano?): nada foi digitado. Tente de novo.',
  deadline:
    'O prazo do type_draft acabou no meio da digitação (a página ficou lenta, aba em segundo plano?): parei. Parte do rascunho pode estar na caixa; nada foi enviado.',
  lostFocus:
    'A caixa de texto parou de aceitar o texto (perdeu o foco?): parei na hora. Parte do rascunho pode estar na caixa; nada foi enviado.',
  quotePending:
    'Há uma resposta pendente na caixa de texto (a faixa de uma mensagem citada, acima da caixa), provavelmente do usuário: o rascunho ' +
    'viraria resposta a ela, então nada foi digitado nem tocado.',
  quoteMissing: 'A resposta à mensagem pedida não está na caixa de texto (nenhuma citação pendente): nada foi digitado.',
} as const;

/**
 * Digita o rascunho na caixa da conversa aberta, sem enviar. Antes de tocar em qualquer coisa: a conversa tem que ser `chat`
 * (CHAT_MISMATCH), sem não lidas abaixo da tela a não ser com allowUnread (CHAT_UNREAD), com caixa de texto (COMPOSER_NOT_FOUND)
 * e com a caixa VAZIA (DRAFT_EXISTS: nunca sobrescreve nem completa o que o usuário escreveu). Citação (resposta) pendente acima da
 * caixa: sem quote, nenhuma (QUOTE_PENDING); com quote, a da mensagem pedida (QUOTE_MISMATCH). Essas conferências se repetem
 * depois da pausa de olhar e depois do foco. Digita um caractere por vez com
 * pausas humanas; quando o tempo não dá (texto longo, aba escondida com timers lentos), junta mais caracteres por inserção,
 * cortando em fim de palavra. Entre as inserções confere se a conversa, a caixa e a citação continuam como deixamos
 * (DRAFT_INTERRUPTED). No fim, verified diz se a caixa tem exatamente o texto pedido e a citação continua a mesma; nada é
 * corrigido sozinho. quoting diz sempre se o rascunho cita uma mensagem.
 */
export async function typeDraft(page: ComposerPage, pace: Pace, opts: TypeDraftOptions): Promise<TypeDraftResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? TYPE_DRAFT_DEADLINE_MS);
  const target = cleanText(opts.chat);
  const text = normalizeDraftText(opts.text);
  const hidden0 = page.isHidden();
  const sameChat = (): boolean => {
    const title = page.headerTitle();
    return title !== null && cleanText(title) === target;
  };

  /**
   * A citação pendente é a esperada? Sem quote, nenhuma (QUOTE_PENDING); com quote, a da mensagem pedida (QUOTE_MISMATCH). Devolve
   * o que vai em quoting e a chave da faixa (para saber se ela mudou durante a digitação).
   */
  const checkQuote = (): Failure | { quoting: Quoting | false; key: string } => {
    const strip = page.pendingQuote();
    if (opts.quote === undefined) return strip === null ? { quoting: false, key: '' } : fail(ErrorCode.QUOTE_PENDING, MSG.quotePending);
    if (strip === null) return fail(ErrorCode.QUOTE_MISMATCH, MSG.quoteMissing);
    const match = matchQuote(strip, page.message(opts.quote));
    if (!match.ok) return fail(ErrorCode.QUOTE_MISMATCH, 'A resposta pendente na caixa não confere com a mensagem pedida (' + match.why + '): nada foi digitado.');
    return { quoting: quotingOf(opts.quote, strip), key: quoteKey(strip) };
  };

  // (a)-(d): conferências, sem tocar em nada.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  const below = page.unreadBelow();
  if (below !== null && below > 0 && !opts.allowUnread) return fail(ErrorCode.CHAT_UNREAD, MSG.unread);
  if (!page.hasComposer()) return fail(ErrorCode.COMPOSER_NOT_FOUND, MSG.noComposer);
  if (page.text() !== '') return fail(ErrorCode.DRAFT_EXISTS, MSG.exists);
  let quote = checkQuote();
  if ('ok' in quote) return quote;

  // Pausas de digitação: mede quanto cada uma levou de verdade (numa aba escondida, 1 s ou mais) para ajustar o ritmo.
  let charSleeps = 0;
  let charSleptMs = 0;
  const charSleep = async (ms: number): Promise<void> => {
    const a = pace.now();
    await pace.sleep(ms);
    charSleeps++;
    charSleptMs += pace.now() - a;
  };

  // (e) Olha a caixa, confere de novo (o usuário pode ter começado a escrever) e põe o foco.
  if (!page.isHidden()) await pace.sleep(between(pace, TYPING_PACE.lookMs));
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  if (!page.hasComposer()) return fail(ErrorCode.COMPOSER_NOT_FOUND, MSG.noComposer);
  if (page.text() !== '') return fail(ErrorCode.DRAFT_EXISTS, MSG.exists);
  quote = checkQuote();
  if ('ok' in quote) return quote;
  if (!(await page.focus(pace))) return fail(ErrorCode.COMPOSER_NOT_FOUND, MSG.noFocus);
  if (!page.isHidden()) await pace.sleep(between(pace, TYPING_PACE.startMs));
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  if (page.text() !== '') return fail(ErrorCode.DRAFT_EXISTS, MSG.existsAfterFocus);
  quote = checkQuote();
  if ('ok' in quote) return quote;
  const { quoting, key: quoteKey0 } = quote;
  /** A faixa de citação continua como estava antes de digitar (nenhuma apareceu, sumiu ou mudou). */
  const sameQuote = (): boolean => quoteKey(page.pendingQuote()) === quoteKey0;

  // Sem tempo para digitar e conferir antes do prazo (timers muito lentos): melhor não começar do que digitar depois de a
  // bridge desistir de esperar.
  if (deadline - pace.now() < TYPING_FINISH_RESERVE_MS + TYPING_RUSH_RESERVE_MS) return fail(ErrorCode.DRAFT_NOT_STARTED, MSG.lateStart);

  opts.onStart?.(target);

  // (f) Digitação.
  const lines = text.split('\n');
  const units = lines.map(graphemes);
  let remainingChars = units.reduce((n, l) => n + l.length, 0);
  let remainingBreaks = lines.length - 1;
  const typingEnd = Math.min(pace.now() + (opts.budgetMs ?? TYPE_DRAFT_BUDGET_MS), deadline - TYPING_FINISH_RESERVE_MS);
  let typed = '';
  let bursts = 0;
  let actions = 0;
  let rushing = false;

  /** Custo estimado de uma pausa entre caracteres: o pedido ou, se maior, a média do que as pausas levaram de verdade. */
  const sleepCost = (): number => Math.max(mean(TYPING_PACE.charMs), charSleeps > 0 ? charSleptMs / charSleeps : 0);
  const breakCost = (): number => Math.max(mean(TYPING_PACE.lineBreakMs), sleepCost());
  /** Quantos grafemas na próxima rajada: o que falta dividido pelas pausas que ainda cabem no orçamento. */
  const burstSize = (): number => {
    const left = typingEnd - TYPING_RUSH_RESERVE_MS - pace.now() - remainingBreaks * breakCost();
    const slots = Math.max(1, Math.floor(left / sleepCost()));
    return Math.max(1, Math.ceil(remainingChars / slots));
  };
  const slack = (): number =>
    typingEnd - TYPING_RUSH_RESERVE_MS - pace.now() - remainingChars * sleepCost() - remainingBreaks * breakCost();
  const shouldRush = (): boolean => rushing || typingEnd - pace.now() < TYPING_RUSH_RESERVE_MS;

  /** (g) A conversa, a caixa e a citação continuam como deixamos? Uma segunda olhada depois de uma pausa curta antes de desistir. */
  const consistent = async (): Promise<boolean> => {
    const ok = (): boolean => sameChat() && comparableDraft(page.text()) === comparableDraft(typed) && sameQuote();
    if (ok()) return true;
    await pace.sleep(between(pace, TYPING_PACE.settleMs));
    return ok();
  };
  const insertFailed = (): Failure =>
    actions === 0 ? fail(ErrorCode.COMPOSER_NOT_FOUND, MSG.rejected) : fail(ErrorCode.DRAFT_INTERRUPTED, MSG.lostFocus);
  /**
   * Prazo duro, conferido antes de TODA inserção e quebra de linha (também na reta final): uma pausa que demorou demais (aba
   * congelada, timers de 1 min) não pode fazer o resto do texto ser digitado depois de a bridge desistir.
   */
  const pastDeadline = (): Failure | null => {
    if (pace.now() <= deadline - TYPING_FINISH_RESERVE_MS) return null;
    return actions === 0 ? fail(ErrorCode.DRAFT_NOT_STARTED, MSG.lateStart) : fail(ErrorCode.DRAFT_INTERRUPTED, MSG.deadline);
  };
  const insert = (chunk: string, count: number): boolean => {
    const withKey = count === 1 && isKeyboardChar(chunk);
    if (withKey) page.key('keydown', chunk);
    const ok = page.insertText(chunk);
    if (withKey) page.key('keyup', chunk);
    if (!ok) return false;
    typed += chunk;
    bursts++;
    actions++;
    remainingChars -= count;
    return true;
  };

  for (let li = 0; li < units.length; li++) {
    const line = units[li]!;
    if (li > 0) {
      rushing = shouldRush();
      if (!rushing) {
        await pace.sleep(between(pace, TYPING_PACE.lineBreakMs));
        if (!(await consistent())) return fail(ErrorCode.DRAFT_INTERRUPTED, MSG.interrupted);
      }
      const late = pastDeadline();
      if (late) return late;
      if (!page.insertLineBreak()) return insertFailed();
      typed += '\n';
      actions++;
      remainingBreaks--;
    }
    let pos = 0;
    while (pos < line.length) {
      const late = pastDeadline();
      if (late) return late;
      rushing = shouldRush();
      if (rushing) {
        // Orçamento no fim: o resto da linha de uma vez (as quebras de linha continuam separadas).
        if (!insert(line.slice(pos).join(''), line.length - pos)) return insertFailed();
        pos = line.length;
        continue;
      }
      const size = burstSize();
      const end = burstEnd(line, pos, size);
      const chunk = line.slice(pos, end).join('');
      if (!insert(chunk, end - pos)) return insertFailed();
      pos = end;
      await charSleep(between(pace, TYPING_PACE.charMs));
      // Pausas a mais só no ritmo de um caractere por vez e quando sobra tempo para elas.
      if (size === 1) {
        let extra = 0;
        if (/[\s\p{P}]$/u.test(chunk) && pace.random() < TYPING_PACE.wordPauseChance) extra += between(pace, TYPING_PACE.wordPauseMs);
        if (pace.random() < TYPING_PACE.thinkChance) extra += between(pace, TYPING_PACE.thinkMs);
        if (extra > 0 && slack() > extra) await pace.sleep(extra);
      }
      if (!(await consistent())) return fail(ErrorCode.DRAFT_INTERRUPTED, MSG.interrupted);
    }
  }

  // (h) Conferência final: nunca "conserta" uma diferença digitando de novo; só avisa.
  await pace.sleep(between(pace, TYPING_PACE.settleMs));
  const verified = sameChat() && comparableDraft(page.text()) === comparableDraft(text) && sameQuote();
  return {
    chat: target,
    // Caracteres como o usuário os vê (um emoji composto conta 1), mais as quebras de linha.
    typed: units.reduce((n, l) => n + l.length, 0) + lines.length - 1,
    lines: lines.length,
    bursts,
    verified,
    durationMs: Math.max(0, Math.round(pace.now() - t0)),
    ...(hidden0 || page.isHidden() ? { tabHidden: true as const } : {}),
    quoting,
  };
}

export interface ClearDraftOptions {
  chat: string;
  /** O rascunho que nós digitamos: a caixa só é apagada se tiver exatamente este texto. */
  text: string;
}

/**
 * Apaga um rascunho que NÓS digitamos (teste manual; depois, o painel da sessão 2.3). Só apaga se a conversa aberta for `chat`
 * e a caixa tiver exatamente `text`; qualquer outro texto (do usuário) nunca é apagado.
 */
export async function clearDraft(page: ComposerPage, pace: Pace, opts: ClearDraftOptions): Promise<ClearDraftResult | Failure> {
  const target = cleanText(opts.chat);
  const want = comparableDraft(opts.text);
  const sameChat = (): boolean => {
    const title = page.headerTitle();
    return title !== null && cleanText(title) === target;
  };
  const mismatch = fail(ErrorCode.DRAFT_MISMATCH, 'O texto da caixa não é exatamente o rascunho informado: nada foi apagado.');
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta não é a pedida: nada foi apagado.');
  if (!page.hasComposer()) return fail(ErrorCode.COMPOSER_NOT_FOUND, 'A conversa aberta não tem a caixa de texto.');
  if (comparableDraft(page.text()) !== want) return mismatch;
  if (!(await page.focus(pace))) return fail(ErrorCode.COMPOSER_NOT_FOUND, 'Não consegui pôr o foco na caixa de texto: nada foi apagado.');
  // Confere de novo logo antes de apagar: o usuário pode ter mexido no meio.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta não é a pedida: nada foi apagado.');
  if (comparableDraft(page.text()) !== want) return mismatch;
  if (!page.clear()) return fail(ErrorCode.COMPOSER_NOT_FOUND, 'A caixa de texto não aceitou apagar: nada foi apagado.');
  await pace.sleep(between(pace, TYPING_PACE.settleMs));
  if (page.text() !== '') return fail(ErrorCode.DRAFT_INTERRUPTED, 'Mandei apagar, mas a caixa de texto não ficou vazia: confira a tela.');
  return { cleared: true };
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/** Põe o cursor no fim do último parágrafo da caixa (antes do `<br>` que o Lexical usa em linha vazia). */
function placeCaretAtEnd(doc: Document, box: Element): void {
  const selection = doc.getSelection();
  if (!selection) return;
  const block = box.lastElementChild ?? box;
  let lastText: Text | null = null;
  const walker = doc.createTreeWalker(block, 4 /* NodeFilter.SHOW_TEXT */);
  while (walker.nextNode()) lastText = walker.currentNode as Text;
  const range = doc.createRange();
  if (lastText) range.setStart(lastText, lastText.length);
  else range.setStart(block, 0);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * A caixa de texto de verdade, na conversa aberta. null se não houver conversa aberta. Texto por document.execCommand('insertText')
 * (a API de edição do navegador); quebra de linha e apagar por beforeinput sintético (dispatchEditInput). Tudo só com o foco e
 * o cursor DENTRO da caixa: se o foco saiu (o usuário clicou em outro lugar), nada é inserido, para o texto nunca cair em outro
 * campo (como a pesquisa).
 */
export function domComposerPage(doc: Document): ComposerPage | null {
  const root = (): Element | null => queryFirst(doc, CONVERSATION_SELECTORS.root);
  if (!root()) return null;
  const input = (): HTMLElement | null => {
    const r = root();
    const el = r ? queryFirst(r, COMPOSER_SELECTORS.input) : null;
    return el && typeof (el as HTMLElement).focus === 'function' ? (el as HTMLElement) : null;
  };
  const focused = (el: Element): boolean => {
    const active = doc.activeElement;
    return active !== null && (active === el || el.contains(active));
  };
  const caretInside = (el: Element): boolean => {
    const selection = doc.getSelection();
    return !!selection && selection.rangeCount > 0 && selection.anchorNode !== null && el.contains(selection.anchorNode);
  };
  /** A caixa, só se ela tem o foco e o cursor. */
  const ready = (): HTMLElement | null => {
    const el = input();
    return el && focused(el) && caretInside(el) ? el : null;
  };
  return {
    headerTitle: () => readHeaderTitle(doc),
    isHidden: () => doc.visibilityState === 'hidden',
    unreadBelow: () => readUnreadBelow(doc),
    hasComposer: () => input() !== null,
    pendingQuote: () => readPendingQuote(doc),
    message: (id) => readMessageById(doc, id),
    text() {
      const el = input();
      return el ? readComposerText(el) : '';
    },
    async focus(pace) {
      const el = input();
      if (!el) return false;
      await humanClick(el, pace);
      // A conversa pode ter sido redesenhada durante o clique.
      if (input() !== el) return false;
      el.focus();
      placeCaretAtEnd(doc, el);
      return focused(el) && caretInside(el);
    },
    insertText(s) {
      if (!ready()) return false;
      return doc.execCommand('insertText', false, s);
    },
    insertLineBreak() {
      const el = ready();
      return el ? dispatchEditInput(el, 'insertLineBreak') : false;
    },
    key(type, ch) {
      const el = ready();
      if (el) dispatchCharKey(el, type, ch);
    },
    clear() {
      const el = ready();
      const selection = doc.getSelection();
      if (!el || !selection) return false;
      const range = doc.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      return dispatchEditInput(el, 'deleteContentBackward');
    },
  };
}

const NO_CHAT = 'Nenhuma conversa aberta: abra a conversa (open_chat) antes de escrever o rascunho.';

/** Resposta do content script ao type_draft. Uma operação por aba de cada vez (BUSY). */
export async function answerTypeDraft(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<TypeDraftResult | Failure> {
  const parsed = typeDraftParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para type_draft (chat com 1–200 caracteres; text com 1–4000, não vazio, sem caracteres de controle; quote opcional, um id de mensagem).');
  }
  const page = domComposerPage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  return exclusive(() => {
    // Um type_draft novo invalida a linha de base do envio anterior; a nova só é anotada quando a digitação vai começar.
    clearBaseline();
    const onStart = (chat: string): void => noteBaseline({ chat, lastId: readLastMessageId(doc), at: pace.now() });
    return typeDraft(page, pace, { ...parsed.data, onStart });
  });
}

/** Resposta do content script ao clear_draft (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerClearDraft(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<ClearDraftResult | Failure> {
  const parsed = clearDraftParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para clear_draft.');
  const page = domComposerPage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  return exclusive(() => clearDraft(page, pace, parsed.data));
}
