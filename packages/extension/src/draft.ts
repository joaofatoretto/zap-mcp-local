// Rascunho na caixa de texto da conversa aberta: confere a conversa, põe o foco na caixa como uma pessoa e digita o texto em
// ritmo humano. NUNCA envia: nenhum evento de tecla Enter (nem com Shift), nenhum comando de parágrafo novo, nenhum clique no
// botão de enviar ou no de mensagem de voz.
// Como escreve: o texto vai por document.execCommand('insertText'), sem nenhum evento de tecla (sessão 0.5) (no Chrome o execCommand NÃO dispara beforeinput; o Lexical
// pega a mudança pelo DOM). A quebra de linha é um beforeinput sintético com inputType "insertLineBreak", que o Lexical trata
// como INSERT_LINE_BREAK_COMMAND, o mesmo comando em que o Shift+Enter termina (nunca KEY_ENTER_COMMAND). Apagar (clear_draft)
// é um beforeinput "deleteContentBackward" com todo o conteúdo selecionado. Os comandos insertLineBreak e delete do execCommand
// NÃO servem: o primeiro corrompe o estado do Lexical, o segundo não apaga nada. Conferido com o lexical 0.54 no Chromium;
// ainda não no WhatsApp real.
// Listas (sessão 2.6): o WhatsApp formata "1. ", "- " e "* " no começo de uma linha como item de lista e, na quebra de linha
// num item, põe sozinho o próximo marcador. Depois de cada quebra, a digitação lê a linha nova: não repete o marcador que o
// rascunho quer, ou sai da lista com mais uma quebra no item vazio (como uma pessoa); qualquer outra coisa para (afterLineBreak).
// Emoticons (sessão 2.7): o WhatsApp troca ":)" por emoji na hora em que o último caractere é digitado. O padrão é o texto literal: cada
// emoticon entra sozinho, a caixa é lida e, se ele virou o emoji dele, um Backspace (backspace.ts, a única tecla da digitação) o traz de
// volta (keepLiteral). Com emojiConversion, a troca fica e as conferências a aceitam (sessão 4.5).
import { DRAFT_TYPED_CLEARED, ErrorCode, LITERAL_EMOTICONS_MAX, autoListMarker, boxMatches, draftListPrefix, draftMatches, emoticonSpans, hasEmptyListItemInside, onlyKnownSwaps, swappedAtEnd, tooManyLiteralEmoticons, TYPE_DRAFT_BUDGET_MS, TYPE_DRAFT_DEADLINE_MS, clearDraftParamsSchema, normalizeDraftText, sameChatName, typeDraftParamsSchema } from '@zap/shared';
import type { ClearDraftResult, ProtocolError, Quoting, TypeDraftResult } from '@zap/shared';
import { pressBackspace } from './backspace';
import { between, cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { clearBaseline, noteBaseline, openMarkAllows, readLastMessageId, takeOpenMark } from './baseline';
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
  /**
   * Sessão 2.7: aperta Backspace uma vez (backspace.ts), para desfazer a troca de um emoticon por emoji. false, sem apertar nada, se a
   * caixa não tem o foco ou se o cursor não está recolhido no fim dela. true não diz o que o editor fez: leia a caixa.
   */
  pressBackspace(): boolean;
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
  /** Depois de cada quebra de linha, olhar a linha nova (o WhatsApp pode ter posto o marcador da lista, sessão 2.6). */
  markerLookMs: [60, 160],
  /** Sessão 2.7: entre ver o emoji no lugar do emoticon e apertar Backspace. */
  swapReactMs: [120, 320],
  /** Sessão 2.7: olhar a caixa depois do Backspace (e, com o orçamento no fim, depois de inserir o emoticon). */
  swapLookMs: [60, 160],
  /** Espera curta antes de conferir a caixa de novo (o editor pode atualizar a tela um instante depois). */
  settleMs: [150, 350],
} as const;

/** Faltando menos que isto do orçamento de digitação, o resto do texto vai de uma vez, sem mais pausas. */
export const TYPING_RUSH_RESERVE_MS = 1_500;
/** Guardado do prazo do type_draft para a conferência final (uma pausa curta e a leitura da caixa). */
export const TYPING_FINISH_RESERVE_MS = 1_500;

const mean = ([min, max]: readonly [number, number]): number => (min + max) / 2;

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

// A forma de comparar o texto da caixa (comparableDraft) e as trocas de emoticons do WhatsApp (draftMatches) moram no shared
// (emoticons.ts, sessão 4.5); comparableDraft continua exportada daqui para quem já a importa.
export { comparableDraft } from '@zap/shared';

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
  /** Sessão 2.7: a troca de emoticon por emoji do WhatsApp fica. Sem ele (ou false), a caixa tem que ficar com o texto literal. */
  emojiConversion?: boolean | undefined;
  /** Prazo do type_draft inteiro, contado do começo (padrão TYPE_DRAFT_DEADLINE_MS). */
  deadlineMs?: number;
  /** Tempo máximo digitando (padrão TYPE_DRAFT_BUDGET_MS). */
  budgetMs?: number;
  /**
   * Chamado uma vez, depois das conferências e logo antes do primeiro caractere, com o título conferido. Só anota (a linha de base
   * do envio aprovado, baseline.ts); não muda nada da digitação.
   */
  onStart?: (chat: string) => void;
  /** Sessão 4.13, no meio de uma sequência: a última mensagem da conversa já não é a que o Zap acabou de mandar. Conferido até o primeiro caractere. */
  moved?: () => boolean;
  /** Sessão 4.10: a extensão se recarregou e este content script ficou sem ela: ninguém mais vai ler a resposta. */
  orphaned?: () => boolean;
  /** Sessão 4.21: o envio sem clique que pediu esta digitação foi segurado (stopTyping). */
  held?: () => boolean;
}

/** Por que a digitação parou (DRAFT_INTERRUPTED): vai na mensagem, sem conteúdo nenhum. */
export type DraftStopReason = 'chat' | 'text' | 'quote' | 'focus' | 'deadline' | 'emoji' | 'caret' | 'reloaded' | 'held';
export const DRAFT_STOP_REASONS: Readonly<Record<DraftStopReason, string>> = {
  chat: 'a conversa aberta mudou (o cabeçalho mostra outro nome)',
  text: 'o texto da caixa mudou (não é mais o que eu tinha digitado)',
  quote: 'a resposta (citação) pendente acima da caixa mudou',
  focus: 'a caixa de texto perdeu o foco e não o recuperou (ou parou de aceitar o texto)',
  deadline: 'o prazo do type_draft acabou (a página ficou lenta, aba em segundo plano?)',
  reloaded: 'a extensão se recarregou no meio',
  held: 'esta mensagem ia sair sem clique e voltou a pedi-lo',
  emoji: 'o WhatsApp trocou um emoticon por emoji e não deu para voltar ao texto',
  caret: 'o WhatsApp trocou um emoticon por emoji, e o foco ou o cursor saiu do fim da caixa antes de eu desfazer a troca',
};
/** Quantas vezes o foco é posto de volta na caixa quando sai dela no meio da digitação (com o texto intacto). */
export const DRAFT_REFOCUS_MAX = 2;

const MSG = {
  mismatch: 'A conversa aberta não é a pedida (o cabeçalho mostra outro nome): nada foi digitado.',
  unread:
    'A conversa aberta tem mensagens não lidas abaixo da tela: nada foi digitado. Só escreva com allowUnread se o usuário autorizou explicitamente.',
  noComposer: 'A conversa aberta não tem a caixa de texto (grupo em que só admins escrevem, contato bloqueado?): nada foi digitado.',
  exists:
    'A caixa de texto desta conversa já tem texto (provavelmente um rascunho do usuário): nada foi digitado nem tocado. Peça ao usuário para enviar ou apagar esse texto antes.',
  existsAfterFocus:
    'A caixa de texto ganhou texto logo depois do clique (o usuário começou a escrever?): nada foi digitado. Peça ao usuário para enviar ou apagar esse texto antes.',
  moved: 'A última mensagem da conversa não é mais a que o Zap acabou de mandar (alguém respondeu?): nada foi digitado.',
  noFocus: 'Não consegui pôr o foco na caixa de texto: nada foi digitado.',
  rejected: 'A caixa de texto não aceitou o texto: nada foi digitado.',
  lateStart:
    'O tempo acabou antes de começar a digitar (a página está lenta, aba em segundo plano?): nada foi digitado. Tente de novo.',
  quotePending:
    'Há uma resposta pendente na caixa de texto (a faixa de uma mensagem citada, acima da caixa), provavelmente do usuário: o rascunho ' +
    'viraria resposta a ela, então nada foi digitado nem tocado.',
  quoteMissing: 'A resposta à mensagem pedida não está na caixa de texto (nenhuma citação pendente): nada foi digitado.',
  emptyListItem:
    'O rascunho tem, antes de outra linha, uma linha só com o marcador de uma lista (como "2. " ou "- ", sem nada depois): o WhatsApp ' +
    'acaba a lista nessa linha e a caixa não ficaria igual ao texto. Nada foi digitado: escreva algo nessa linha ou tire-a.',
  tooManyEmoticons:
    'O rascunho tem mais de ' + LITERAL_EMOTICONS_MAX + ' emoticons: não dá tempo de desfazer a troca de cada um por emoji. Nada foi ' +
    'digitado: use menos emoticons.',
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
 * Sessão 2.7: sem emojiConversion, a única coisa desfeita é a troca de um emoticon por emoji que o WhatsApp acabou de fazer (keepLiteral),
 * e a caixa tem que ficar igual ao texto, sem tolerância de emoji.
 */
export async function typeDraft(page: ComposerPage, pace: Pace, opts: TypeDraftOptions): Promise<TypeDraftResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? TYPE_DRAFT_DEADLINE_MS);
  const target = cleanText(opts.chat);
  const text = normalizeDraftText(opts.text);
  const hidden0 = page.isHidden();
  const sameChat = (): boolean => {
    const title = page.headerTitle();
    return title !== null && sameChatName(title, target);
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

  // Sessão 2.6: um item de lista vazio no meio do texto não tem como ficar na caixa (a quebra seguinte acaba a lista): nem começa.
  if (hasEmptyListItemInside(text)) return fail(ErrorCode.BAD_REQUEST, MSG.emptyListItem);
  // Sessão 2.7: o modo dos emoticons vale para toda conferência do texto da caixa daqui em diante.
  const emojiConversion = opts.emojiConversion === true;
  if (!emojiConversion && tooManyLiteralEmoticons(text)) return fail(ErrorCode.BAD_REQUEST, MSG.tooManyEmoticons);
  // (a)-(d): conferências, sem tocar em nada.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, MSG.mismatch);
  if (opts.moved?.()) return fail(ErrorCode.SEQUENCE_INTERRUPTED, MSG.moved);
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

  if (opts.moved?.()) return fail(ErrorCode.SEQUENCE_INTERRUPTED, MSG.moved);
  opts.onStart?.(target);

  // (f) Digitação.
  const lines = text.split('\n');
  const units = lines.map(graphemes);
  let remainingChars = units.reduce((n, l) => n + l.length, 0);
  /** Caracteres do rascunho como o usuário os vê, mais as quebras de linha (para as mensagens: só contagens). */
  const totalChars = remainingChars + lines.length - 1;
  let remainingBreaks = lines.length - 1;
  /** Sessão 2.7: onde os emoticons de cada linha começam e terminam (só no modo literal: com emojiConversion nada muda na digitação). */
  const emoticons = units.map((l) => (emojiConversion ? [] : emoticonSpans(l)));
  let remainingEmoticons = emoticons.reduce((n, l) => n + l.length, 0);
  let swapsReverted = 0;
  const typingEnd = Math.min(pace.now() + (opts.budgetMs ?? TYPE_DRAFT_BUDGET_MS), deadline - TYPING_FINISH_RESERVE_MS);
  let typed = '';
  let bursts = 0;
  let actions = 0;
  let rushing = false;
  /**
   * Sessão 2.6: o marcador de lista que o WhatsApp pôs sozinho na linha nova e que ainda não entrou em typed ('' quando não há).
   * A caixa esperada é typed + pending (as conferências e a parada usam as duas).
   */
  let pending = '';

  /** Custo estimado de uma pausa entre caracteres: o pedido ou, se maior, a média do que as pausas levaram de verdade. */
  const sleepCost = (): number => Math.max(mean(TYPING_PACE.charMs), charSleeps > 0 ? charSleptMs / charSleeps : 0);
  const breakCost = (): number => Math.max(mean(TYPING_PACE.lineBreakMs), sleepCost()) + Math.max(mean(TYPING_PACE.markerLookMs), sleepCost());
  /**
   * Sessão 2.7: o custo estimado de um emoticon literal. O mínimo (com o orçamento no fim): olhar depois de inserir e depois do Backspace.
   * No ritmo normal, também a pausa antes do Backspace e até duas inserções a mais (ele entra sozinho, cortando a rajada).
   */
  const rushSwapCost = (): number => 2 * Math.max(mean(TYPING_PACE.swapLookMs), sleepCost());
  const swapCost = (): number => rushSwapCost() + Math.max(mean(TYPING_PACE.swapReactMs), sleepCost()) + 2 * sleepCost();
  /** O que fica guardado para a reta final: o resto de uma vez, mais o mínimo de cada emoticon que falta. */
  const rushReserve = (): number => TYPING_RUSH_RESERVE_MS + remainingEmoticons * rushSwapCost();
  /** Quantos grafemas na próxima rajada: o que falta dividido pelas pausas que ainda cabem no orçamento. */
  const burstSize = (): number => {
    const left = typingEnd - TYPING_RUSH_RESERVE_MS - pace.now() - remainingBreaks * breakCost() - remainingEmoticons * swapCost();
    const slots = Math.max(1, Math.floor(left / sleepCost()));
    return Math.max(1, Math.ceil(remainingChars / slots));
  };
  const slack = (): number =>
    typingEnd - TYPING_RUSH_RESERVE_MS - pace.now() - remainingChars * sleepCost() - remainingBreaks * breakCost() - remainingEmoticons * swapCost();
  const shouldRush = (): boolean => rushing || typingEnd - pace.now() < rushReserve();

  /** (g) O que mudou em relação ao que deixamos (null: nada): a conversa, a citação pendente ou o texto da caixa. */
  const changed = (): DraftStopReason | null => {
    if (!sameChat()) return 'chat';
    if (!sameQuote()) return 'quote';
    if (!boxMatches(page.text(), typed + pending, emojiConversion)) return 'text';
    return null;
  };
  /** (g) A conversa, a caixa e a citação continuam como deixamos? Uma segunda olhada depois de uma pausa curta antes de desistir. */
  const consistent = async (): Promise<DraftStopReason | null> => {
    if (changed() === null) return null;
    await pace.sleep(between(pace, TYPING_PACE.settleMs));
    return changed();
  };
  /**
   * Para a digitação (DRAFT_INTERRUPTED) dizendo por quê, só com o motivo e contagens. Se a conversa é a pedida e a caixa tem
   * EXATAMENTE o que digitamos até aqui, apaga isso (como o clear_draft: foco, todo o conteúdo selecionado e beforeinput
   * deleteContentBackward) e confere vazia; com qualquer outra coisa na caixa (ou outra conversa aberta), não toca. No modo literal
   * (sessão 2.7), o nosso texto com emoticons que ficaram trocados pelo emoji deles também é nosso: só para apagar, nunca para seguir.
   */
  const stop = async (reason: DraftStopReason): Promise<Failure> => {
    const done = graphemes(typed).length;
    const head = 'Parei a digitação: ' + DRAFT_STOP_REASONS[reason] + ' (' + done + ' de ' + totalChars + ' caracteres digitados).';
    let tail: string;
    const ours = (): boolean => sameChat() && (emojiConversion ? draftMatches : onlyKnownSwaps)(page.text(), typed + pending);
    if (typed === '') tail = ' Nada tinha sido digitado.';
    else if (ours()) {
      let cleared = false;
      // Sessão 4.10: recusado, tenta mais uma vez, com a mesma conferência: só com a caixa ainda igual ao que digitamos.
      // Perto do prazo, não: numa aba lenta, ela passaria do tempo que a bridge espera, com a página ainda ocupada.
      for (let i = 0; i < 2 && !cleared && ours() && (i === 0 || pace.now() < deadline - TYPING_FINISH_RESERVE_MS); i++) {
        if (await page.focus(pace) && ours()) page.clear();
        await pace.sleep(between(pace, TYPING_PACE.settleMs));
        cleared = sameChat() && page.text() === '';
      }
      tail = cleared ? ' ' + DRAFT_TYPED_CLEARED
        : ' Tentei apagar o que eu tinha digitado e não consegui: parte do rascunho pode ter ficado na caixa.';
    } else if (!sameChat()) tail = ' A caixa da conversa pedida não foi tocada de novo: parte do rascunho pode ter ficado nela.';
    else tail = ' A caixa tem outro texto: não mexi nele (parte do rascunho pode estar lá).';
    return fail(ErrorCode.DRAFT_INTERRUPTED, head + tail + ' Nada foi enviado.');
  };
  /**
   * A caixa recusou a inserção (o foco saiu dela). Se a conversa, a citação e o texto continuam exatamente como deixamos, põe o foco
   * de volta como uma pessoa (clique na caixa, cursor no fim) e devolve null para tentar de novo, no máximo DRAFT_REFOCUS_MAX vezes;
   * senão o motivo da parada. Logo depois de uma quebra de linha não refoca: o cursor no fim do último texto ficaria antes dela.
   */
  let refocuses = 0;
  const regainFocus = async (): Promise<DraftStopReason | null> => {
    const why = await consistent();
    if (why !== null) return why;
    if (refocuses >= DRAFT_REFOCUS_MAX || typed.endsWith('\n')) return 'focus';
    refocuses++;
    if (!page.isHidden()) await pace.sleep(between(pace, TYPING_PACE.settleMs));
    if (!(await page.focus(pace))) return 'focus';
    return changed();
  };
  /** Insere com uma nova tentativa depois de recuperar o foco. Devolve null quando inseriu, ou a falha. */
  const insertOrStop = async (fn: () => boolean): Promise<Failure | null> => {
    for (;;) {
      if (fn()) return null;
      const why = await regainFocus();
      if (why !== null) return actions === 0 && why === 'focus' ? fail(ErrorCode.COMPOSER_NOT_FOUND, MSG.rejected) : stop(why);
      const late = pastDeadline();
      if (late) return late;
    }
  };
  /**
   * Prazo duro, conferido antes de TODA inserção e quebra de linha (também na reta final): uma pausa que demorou demais (aba
   * congelada, timers de 1 min) não pode fazer o resto do texto ser digitado depois de a bridge desistir. Também para se a extensão se
   * recarregou (sessão 4.10).
   */
  const pastDeadline = (): Promise<Failure> | null => {
    const why = opts.orphaned?.() ? 'reloaded' : opts.held?.() ? 'held' : pace.now() > deadline - TYPING_FINISH_RESERVE_MS ? 'deadline' : null;
    if (why === null) return null;
    return actions === 0 ? Promise.resolve(fail(ErrorCode.DRAFT_NOT_STARTED, MSG.lateStart)) : stop(why);
  };
  const insert = (chunk: string, count: number): boolean => {
    // Só o execCommand: o Chrome gera o input dele (isTrusted). Sem keydown/keyup sintéticos em volta (sessão 0.5): um input do
    // navegador cercado de teclas sintéticas é uma mistura que nenhum teclado produz.
    if (!page.insertText(chunk)) return false;
    typed += chunk;
    bursts++;
    actions++;
    remainingChars -= count;
    return true;
  };

  /**
   * Sessão 2.6: depois de uma quebra de linha, a linha nova da caixa: '' (vazia), o marcador de lista que o WhatsApp pôs sozinho
   * (autoListMarker: o número seguinte ao da linha de cima, ou "• " depois de "• "), ou null (outra coisa: o texto antes da quebra
   * mudou, outra conversa ou citação, ou uma linha nova que não sabemos ler).
   */
  const newLineState = (): string | null => {
    if (!sameChat() || !sameQuote()) return null;
    const box = page.text();
    const cut = box.lastIndexOf('\n');
    if (cut < 0 || !boxMatches(box.slice(0, cut + 1), typed, emojiConversion)) return null;
    const last = box.slice(cut + 1);
    if (last === '') return '';
    const above = box.slice(0, cut);
    return autoListMarker(above.slice(above.lastIndexOf('\n') + 1), last);
  };
  /**
   * Sessão 2.6: logo depois da quebra de linha que abre a linha `line` do rascunho, olha a linha nova. Vazia: nada a fazer (0). Com
   * o marcador automático: se a linha do rascunho começa com ele (o mesmo número; "- ", "* " ou "• " para o marcador), ele conta
   * como digitado e devolve quantos grafemas do começo da linha pular; senão (linha vazia, texto comum, outro número), sai da lista
   * como uma pessoa, com mais uma quebra de linha no item vazio, e confere que a linha ficou vazia. Qualquer outra coisa: para
   * (DRAFT_INTERRUPTED, só com contagens). Nunca digita nem apaga o marcador: só insertText do rascunho e a quebra de linha.
   */
  const afterLineBreak = async (line: readonly string[]): Promise<number | Failure> => {
    // Com o orçamento no fim (rushing), sem a olhada: a caixa é lida logo (o editor já tratou a quebra); só uma linha nova que não
    // sabemos ler ganha uma segunda olhada depois de uma pausa curta.
    if (!rushing) await pace.sleep(between(pace, TYPING_PACE.markerLookMs));
    let marker = newLineState();
    if (marker === null) {
      await pace.sleep(between(pace, TYPING_PACE.settleMs));
      marker = newLineState();
    }
    if (marker === null) return stop(changed() ?? 'text');
    if (marker === '') return 0;
    pending = marker;
    const prefix = draftListPrefix(marker, line.join(''));
    const n = prefix === null ? 0 : graphemes(prefix).length;
    if (prefix !== null && line.slice(0, n).join('') === prefix) {
      typed += prefix;
      pending = '';
      remainingChars -= n;
      return n;
    }
    // Sair da lista: mais uma quebra de linha no item vazio (o WhatsApp tira o marcador e a linha fica vazia, sem linha nova).
    rushing = shouldRush();
    if (!rushing) await pace.sleep(between(pace, TYPING_PACE.lineBreakMs));
    const why = await consistent();
    if (why !== null) return stop(why);
    const late = pastDeadline();
    if (late) return late;
    const failed = await insertOrStop(() => {
      if (!page.insertLineBreak()) return false;
      pending = '';
      actions++;
      return true;
    });
    if (failed) return failed;
    if (!rushing) await pace.sleep(between(pace, TYPING_PACE.markerLookMs));
    // A caixa esperada agora é typed, que termina na quebra: a linha nova tem que estar vazia.
    const after = await consistent();
    if (after !== null) return stop(after);
    return 0;
  };

  /**
   * Sessão 2.7, só no modo literal: logo depois de inserir o último caractere de um emoticon, olha a caixa. Igual ao digitado: segue. Com
   * exatamente o digitado e SÓ esse emoticon trocado pelo emoji dele (swappedAtEnd): uma pausa de quem viu, a mesma leitura de novo e,
   * sem nenhum await no meio, UM Backspace; a caixa tem que voltar a ser igual ao digitado. Nunca um segundo Backspace para a mesma
   * troca, nunca digita de novo. Qualquer outra coisa para (DRAFT_INTERRUPTED, só o motivo e contagens). null: segue.
   */
  const keepLiteral = async (): Promise<Failure | null> => {
    const swapped = swappedAtEnd(typed);
    if (swapped === null) return null;
    const see = (): 'literal' | 'swapped' | 'other' => {
      if (!sameChat() || !sameQuote()) return 'other';
      const box = page.text();
      return boxMatches(box, typed, false) ? 'literal' : boxMatches(box, swapped, false) ? 'swapped' : 'other';
    };
    // No ritmo normal a pausa entre os caracteres já passou; com o orçamento no fim, só esta olhada curta.
    if (rushing) await pace.sleep(between(pace, TYPING_PACE.swapLookMs));
    let seen = see();
    if (seen === 'other') {
      await pace.sleep(between(pace, TYPING_PACE.settleMs));
      seen = see();
    }
    if (seen === 'swapped' && !rushing && !page.isHidden()) {
      await pace.sleep(between(pace, TYPING_PACE.swapReactMs));
      seen = see();
    }
    if (seen === 'literal') return null;
    if (seen === 'other') return stop(changed() ?? 'text');
    const late = pastDeadline();
    if (late) return late;
    // Sem refocar: um clique na caixa poderia fazer o editor esquecer a troca, e o Backspace apagaria o emoji.
    if (!page.pressBackspace()) return stop('caret');
    actions++;
    await pace.sleep(between(pace, TYPING_PACE.swapLookMs));
    if (see() !== 'literal') {
      await pace.sleep(between(pace, TYPING_PACE.settleMs));
      if (see() !== 'literal') return stop('emoji');
    }
    swapsReverted++;
    return null;
  };

  /** Se a inserção terminou num emoticon (só no modo literal há spans), confere que ele ficou como texto. */
  const afterEmoticon = async (spans: readonly { end: number }[], at: number): Promise<Failure | null> => {
    if (!spans.some((s) => s.end === at)) return null;
    const failed = await keepLiteral();
    remainingEmoticons--;
    return failed;
  };

  for (let li = 0; li < units.length; li++) {
    const line = units[li]!;
    const spans = emoticons[li]!;
    /** Onde a inserção que começa em from tem que parar: no começo ou no fim do próximo emoticon (ele entra sozinho), ou no fim da linha. */
    const cutAfter = (from: number): number =>
      spans.reduce((cut, s) => (s.start > from ? Math.min(cut, s.start) : s.end > from ? Math.min(cut, s.end) : cut), line.length);
    let pos = 0;
    if (li > 0) {
      rushing = shouldRush();
      if (!rushing) {
        await pace.sleep(between(pace, TYPING_PACE.lineBreakMs));
        const why = await consistent();
        if (why !== null) return stop(why);
      }
      const late = pastDeadline();
      if (late) return late;
      const failed = await insertOrStop(() => {
        if (!page.insertLineBreak()) return false;
        typed += '\n';
        actions++;
        remainingBreaks--;
        return true;
      });
      if (failed) return failed;
      const skip = await afterLineBreak(line);
      if (typeof skip !== 'number') return skip;
      pos = skip;
    }
    while (pos < line.length) {
      const late = pastDeadline();
      if (late) return late;
      rushing = shouldRush();
      if (rushing) {
        // Orçamento no fim: o resto da linha de uma vez (as quebras de linha e os emoticons do modo literal continuam separados).
        const restEnd = cutAfter(pos);
        const rest = line.slice(pos, restEnd).join('');
        const failed = await insertOrStop(() => insert(rest, restEnd - pos));
        if (failed) return failed;
        pos = restEnd;
        const kept = await afterEmoticon(spans, pos);
        if (kept) return kept;
        continue;
      }
      const size = burstSize();
      const end = Math.min(burstEnd(line, pos, size), cutAfter(pos));
      const chunk = line.slice(pos, end).join('');
      const failed = await insertOrStop(() => insert(chunk, end - pos));
      if (failed) return failed;
      pos = end;
      await charSleep(between(pace, TYPING_PACE.charMs));
      const kept = await afterEmoticon(spans, pos);
      if (kept) return kept;
      // Pausas a mais só no ritmo de um caractere por vez e quando sobra tempo para elas.
      if (size === 1) {
        let extra = 0;
        if (/[\s\p{P}]$/u.test(chunk) && pace.random() < TYPING_PACE.wordPauseChance) extra += between(pace, TYPING_PACE.wordPauseMs);
        if (pace.random() < TYPING_PACE.thinkChance) extra += between(pace, TYPING_PACE.thinkMs);
        if (extra > 0 && slack() > extra) await pace.sleep(extra);
      }
      const why = await consistent();
      if (why !== null) return stop(why);
    }
  }

  // (h) Conferência final: nunca "conserta" uma diferença digitando de novo; só avisa.
  await pace.sleep(between(pace, TYPING_PACE.settleMs));
  // Sessão 2.7: igual ao texto pedido, literal; só com emojiConversion as trocas de emoticon por emoji da sessão 4.5 são aceitas.
  const verified = sameChat() && boxMatches(page.text(), text, emojiConversion) && sameQuote();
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
    ...(emojiConversion ? {} : { swapsReverted }),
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
  const sameChat = (): boolean => {
    const title = page.headerTitle();
    return title !== null && sameChatName(title, target);
  };
  const mismatch = fail(ErrorCode.DRAFT_MISMATCH, 'O texto da caixa não é exatamente o rascunho informado: nada foi apagado.');
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta não é a pedida: nada foi apagado.');
  if (!page.hasComposer()) return fail(ErrorCode.COMPOSER_NOT_FOUND, 'A conversa aberta não tem a caixa de texto.');
  if (!draftMatches(page.text(), opts.text)) return mismatch;
  if (!(await page.focus(pace))) return fail(ErrorCode.COMPOSER_NOT_FOUND, 'Não consegui pôr o foco na caixa de texto: nada foi apagado.');
  // Confere de novo logo antes de apagar: o usuário pode ter mexido no meio.
  if (!sameChat()) return fail(ErrorCode.CHAT_MISMATCH, 'A conversa aberta não é a pedida: nada foi apagado.');
  if (!draftMatches(page.text(), opts.text)) return mismatch;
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
    pressBackspace() {
      const el = ready();
      return el ? pressBackspace(el) : false;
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

/** Sessão 4.21: a digitação em andamento de um envio sem clique (stoppable), que o service worker pode mandar parar. */
let stoppable: { stopped: boolean } | null = null;
/** Para essa digitação antes do próximo caractere, e o que ela digitou sai da caixa. Nenhuma outra digitação é tocada. */
export function stopTyping(): void {
  if (stoppable) stoppable.stopped = true;
}

/** Resposta do content script ao type_draft. Uma operação por aba de cada vez (BUSY). */
export async function answerTypeDraft(
  doc: Document, rawParams: unknown, pace: Pace = realPace, orphaned?: () => boolean,
): Promise<TypeDraftResult | Failure> {
  const parsed = typeDraftParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para type_draft (chat com 1–200 caracteres; text com 1–4000, não vazio, sem caracteres de controle; quote opcional, um id de mensagem).');
  }
  const page = domComposerPage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  return exclusive(() => {
    // Um type_draft novo invalida a linha de base do envio anterior; a nova só é anotada quando a digitação vai começar, e só se a
    // marca de abertura (do open_chat ou do open_contact) for recente, da mesma conversa e a última mensagem ainda for a dela: uma
    // mensagem que chegou entre a abertura e agora deixa o envio sem linha de base (o send_draft recusa). A marca é de uso único:
    // este type_draft a consome, comece a digitar ou não. O rascunho em si não muda (a linha de base só importa para o envio).
    // A origem da marca (sessão 4.3: aberta pelo open_number, e com qual número) vai junto para a linha de base.
    clearBaseline();
    const mark = takeOpenMark();
    const onStart = (chat: string): void => {
      const now = { chat, lastId: readLastMessageId(doc), at: pace.now() };
      if (openMarkAllows(mark, now)) noteBaseline({ ...now, ...(mark?.origin === undefined ? {} : { origin: mark.origin }) });
    };
    const { after, stoppable: canStop, ...params } = parsed.data;
    const run = { stopped: false };
    if (canStop) stoppable = run;
    const moved = after === undefined ? {} : { moved: () => readLastMessageId(doc) !== after };
    return typeDraft(page, pace, { ...params, ...moved, onStart, ...(orphaned ? { orphaned } : {}), ...(canStop ? { held: () => run.stopped } : {}) })
      .finally(() => {
        if (stoppable === run) stoppable = null;
      });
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
