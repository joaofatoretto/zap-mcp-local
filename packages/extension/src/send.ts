// Envio aprovado no painel (sessão 4.1): o ÚLTIMO passo, o único lugar da extensão que aperta Enter na caixa de texto do WhatsApp
// Web (no WhatsApp Web, Enter ENVIA a mensagem). O service worker só manda este passo depois de autorizar o bilhete do envio que o
// usuário aprovou no painel, com o texto da fila da extensão (nunca o do RPC).
// Antes do Enter confere tudo, e de novo, de forma síncrona, logo antes de apertar: a conversa aberta é a aprovada, a caixa tem
// exatamente o texto aprovado (nada a mais, nada a menos; sessão 2.7: literal, sem nenhum emoticon trocado por emoji, a não ser que o
// rascunho aprovado tenha emojiConversion), a citação pendente está lá só se o envio cita uma mensagem (e, quando
// cita, confere com a mensagem aprovada, que tem que estar montada: matchQuote), não há não lidas abaixo da tela nem na linha da
// conversa na lista, e nenhuma mensagem nova chegou desde o começo da digitação (a linha de
// base que o type_draft anotou, baseline.ts) e, num envio a um número novo (sessão 4.3), que a conversa foi aberta pelo open_number com
// esse número (a origem da linha de base). Qualquer diferença: o Enter NÃO é apertado (SEND_MISMATCH). Depois do Enter, espera a caixa esvaziar (senão SEND_NOT_CONFIRMED) e procura a mensagem nova enviada por mim
// no fim da conversa (verified), aceitando o texto desenhado sem os marcadores de formatação do WhatsApp (isSentBubble).
// Sessão 4.11: com sugestões abertas (o ":smile" abre as de emoji), o Enter escolheria uma em vez de enviar: fecha-as com um Escape, como
// uma pessoa, e confere tudo de novo; se continuam abertas, o Enter não é apertado.
// Sessão 4.21: num envio sem clique, pergunta antes ao service worker se ele ainda pode sair (gate), e as conferências correm de novo depois.
// Nunca clica no botão de enviar, nunca manda o formulário, nunca digita: um único keydown/keyup de Enter (pressEnter), sem Shift.
// Não sabe ver anexo ou prévia de mídia pendente (não há seletor para isso): o editor de mídia do WhatsApp tem a própria caixa de
// legenda, e o Enter daqui vai só para a caixa de texto da conversa. A confirmar num teste ao vivo.
import {
  AUTO_GATE_WAIT_MS, ErrorCode, SEND_DRAFT_DEADLINE_MS, SEND_EMPTY_WAIT_MS, SEND_PAUSE_MAX_MS, SEND_PAUSE_MIN_MS, SEND_POLL_MAX_MS, SEND_POLL_MIN_MS,
  SEND_VERIFY_WAIT_MS, messageIdSchema, sameChatName, sendDraftContentParamsSchema,
} from '@zap/shared';
import type { ChatListItem, ProtocolError, SendDraftResult } from '@zap/shared';
import { BASELINE_MAX_AGE_MS, lastMessageId, takeBaseline } from './baseline';
import type { Baseline } from './baseline';
import { between, cleanText, isUnread, readVisibleChats, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { comparableDraft } from './draft';
import { boxMatches, canonicalDraft } from '@zap/shared';
import { exclusive } from './lock';
import { readMountedMessages, readUnreadBelow } from './messages';
import type { Quoted, RawMessage } from './messages';
import { foldName, humanClick, readHeaderTitle } from './openchat';
import { pressEscape } from './chatmenu';
import { matchQuote, quoteKey, readMessageById, readPendingQuote } from './quote';
import { COMPOSER_SELECTORS, CONVERSATION_SELECTORS, queryFirst, readComposerText, suggestionsOpen } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** O que o envio precisa da página. Fácil de imitar nos testes. */
export interface SendPage {
  /** Título da conversa aberta (cabeçalho), ou null. */
  headerTitle(): string | null;
  isHidden(): boolean;
  /** Contagem de não lidas no botão de rolar até o fim da conversa aberta, ou null. */
  unreadBelow(): number | null;
  /** A conversa aberta tem a caixa de texto. */
  hasComposer(): boolean;
  /** Texto da caixa como o usuário vê ('' quando vazia). */
  text(): string;
  /** A citação (resposta) pendente acima da caixa, ou null. */
  pendingQuote(): Quoted | null;
  /** As linhas de mensagem montadas da conversa aberta, de cima para baixo. */
  messages(): RawMessage[];
  /** A mensagem montada (com balão) com esse data-id, lida; null se não estiver montada. */
  message(id: string): RawMessage | null;
  /** As linhas MONTADAS agora da lista de conversas, lidas sem rolar nem clicar. */
  listRows(): ChatListItem[];
  /** A caixa tem o foco (e o cursor). */
  focused(): boolean;
  /** Clique de pessoa na caixa e foco. true só se o foco ficou na caixa. */
  focus(pace: Pace): Promise<boolean>;
  /** Há sugestões abertas para o texto da caixa: o Enter escolheria uma em vez de enviar. */
  suggestionsOpen(): boolean;
  /** Escape na caixa, UMA vez, só com sugestões abertas (sem elas, o Escape fecharia a conversa). */
  dismissSuggestions(): void;
  /**
   * Põe o foco na caixa e aperta Enter UMA vez (keydown e keyup, sem Shift). false (e nada é disparado) se a caixa sumiu ou não
   * ficou com o foco.
   */
  pressEnter(): boolean;
}

/** Faixas de tempo (ms) do envio; os valores moram em @zap/shared (sendconfig.ts). */
export const SEND_PACE = {
  /** Pausa de quem confere a caixa antes de apertar Enter. */
  pauseMs: [SEND_PAUSE_MIN_MS, SEND_PAUSE_MAX_MS],
  /** Depois do Escape, quanto espera as sugestões fecharem. */
  suggestionsWaitMs: 1_000,
  /** Intervalo entre as leituras da caixa e das mensagens depois do Enter. */
  pollMs: [SEND_POLL_MIN_MS, SEND_POLL_MAX_MS],
  /** Quanto espera a caixa esvaziar depois do Enter. */
  emptyWaitMs: SEND_EMPTY_WAIT_MS,
  /** Depois de a caixa esvaziar, quanto espera a mensagem nova aparecer no fim da conversa. */
  verifyWaitMs: SEND_VERIFY_WAIT_MS,
} as const;

/**
 * Faltando menos que isto do prazo, o Enter não é apertado: precisa sobrar tempo para esperar a caixa esvaziar (e responder antes
 * de a bridge desistir).
 */
export const SEND_ENTER_RESERVE_MS = SEND_PACE.emptyWaitMs + 1_000;

const MSG = {
  noChat: 'A conversa aberta não é a do envio aprovado (o cabeçalho mostra outro nome): o Enter não foi apertado, nada foi enviado.',
  noComposer: 'A conversa aberta não tem a caixa de texto: o Enter não foi apertado, nada foi enviado.',
  text:
    'A caixa de texto não tem exatamente o texto aprovado (tem texto a mais, a menos ou diferente): o Enter não foi apertado, nada foi ' +
    'enviado. Confira a caixa de texto da conversa.',
  quoteMissing: 'O envio aprovado responde a uma mensagem, mas não há citação pendente na caixa: o Enter não foi apertado, nada foi enviado.',
  quotePending: 'Há uma citação pendente na caixa e o envio aprovado não responde a nenhuma mensagem: o Enter não foi apertado, nada foi enviado.',
  quoteNoId: 'O envio aprovado não diz direito a que mensagem responde: o Enter não foi apertado, nada foi enviado.',
  quoteChanged: 'A citação pendente na caixa mudou durante a conferência: o Enter não foi apertado, nada foi enviado.',
  unread: 'A conversa tem mensagens não lidas abaixo da tela: o Enter não foi apertado, nada foi enviado.',
  rowUnread:
    'A linha da conversa na lista mostra mensagens não lidas: o Enter não foi apertado, nada foi enviado. Leia a conversa antes de ' +
    'aprovar de novo.',
  baseline:
    'Chegou mensagem nova na conversa desde o começo do envio, ou não deu para conferir: o Enter não foi apertado, nada foi enviado. ' +
    'Leia a conversa antes de aprovar de novo.',
  moved: 'A última mensagem da conversa não é mais a que o Zap acabou de mandar (alguém respondeu?): o Enter não foi apertado, nada foi enviado.',
  numberOrigin:
    'A conversa aberta não foi aberta pelo passo da conversa nova com esse número (open_number): o Enter não foi apertado, nada foi ' +
    'enviado.',
  noFocus: 'Não consegui pôr o foco na caixa de texto: o Enter não foi apertado, nada foi enviado.',
  gate: 'Esta mensagem ia sair sem clique e voltou a pedi-lo logo antes do Enter: ele não foi apertado, nada foi enviado.',
  suggestions:
    'O WhatsApp abriu sugestões para o fim do texto (de emoji ou de menção) e elas não fecharam: o Enter escolheria uma, então não foi ' +
    'apertado, nada foi enviado.',
  late: 'O prazo do envio acabou antes do Enter (a página está lenta, aba em segundo plano?): o Enter não foi apertado, nada foi enviado.',
  notConfirmed:
    'O Enter foi apertado, mas a caixa de texto não esvaziou: não dá para saber se a mensagem saiu. Confira a conversa antes de retomar ' +
    'os envios.',
} as const;

/**
 * O texto como o balão é conferido, nos dois lados. Com emojiConversion, com os emoticons que o WhatsApp troca já trocados
 * (canonicalDraft, sessão 4.5). Sem ele (sessão 2.7), como está: um emoji no lugar de um emoticon não confere, e o envio fica como não
 * verificado (a mensagem já saiu; a fila para e o usuário confere).
 */
const bubbleText = (s: string, emojiConversion: boolean): string => (emojiConversion ? canonicalDraft(s) : comparableDraft(s));
/** Forma estrita de conferir o balão enviado: bubbleText com os espaços juntados e sem as pontas. */
function bubbleComparable(s: string, emojiConversion: boolean): string {
  return bubbleText(s, emojiConversion).replace(/\s+/gu, ' ').trim();
}
const ELLIPSIS_END_RE = /\s*(?:…|\.\.\.)$/u;

/**
 * Prefixos de lista ("- ", "* ", "• ") e de citação ("> ") no começo de uma linha, um ou vários seguidos (lista dentro de citação),
 * e depois deles, uma vez só (sessão 2.6), o número de uma lista numerada ("1. "; "2. 2. " continua com um "2. "). O WhatsApp pode
 * desenhar a lista e a citação sem eles no texto do balão (o número da lista numerada: a confirmar ao vivo).
 */
const LINE_PREFIX_RE = /^[ \t]*(?:[-*•][ \t]+|>[ \t]*)*(?:\d{1,9}\.[ \t]+)?/gmu;
/** Marcadores de formatação (*negrito*, _itálico_, ~riscado~, `código` e ```mono```): o balão mostra o texto sem eles. */
const FORMAT_MARK_RE = /[*_~`]/gu;

/**
 * Formas frouxas de comparar o texto aprovado com o balão (as duas aplicadas aos dois lados): sem os prefixos de lista e de citação
 * e sem os marcadores de formatação; (a) com os espaços e as quebras de linha juntados num espaço (o balão mantém as quebras, ou
 * as desenha como espaço); (b) sem as quebras de linha (com os espaços em volta) e com os outros espaços juntados (o balão desenha
 * a lista ou a citação em blocos, sem quebra no texto). Só tiram espaços e pontuação de marcação: letras, números, emoji e o resto
 * da pontuação ficam, na mesma ordem.
 */
function looseForms(s: string, emojiConversion: boolean): [string, string] {
  // Os emoticons são trocados antes de tirar os marcadores (":-*" e "^_^" têm * e _).
  const bare = bubbleText(s, emojiConversion).replace(LINE_PREFIX_RE, '').replace(FORMAT_MARK_RE, '');
  return [
    bare.replace(/\s+/gu, ' ').trim(),
    bare.replace(/[^\S\n]*\n\s*/gu, '').replace(/\s+/gu, ' ').trim(),
  ];
}

/**
 * A mensagem do fim da conversa é a que acabou de sair? Tem que ser nova (id que não estava antes do Enter), enviada por mim e com
 * o texto aprovado: igual (espaços juntados) ou, com a formatação do WhatsApp (marcadores, listas, citação), igual numa das formas
 * frouxas (looseForms). Com o balão cortado ("Ler mais" ou texto longo), basta o que aparece ser o começo do texto aprovado (na
 * forma estrita ou numa das frouxas). emojiConversion (sessão 2.7): o modo do rascunho aprovado; sem ele, literal.
 */
export function isSentBubble(msg: RawMessage | undefined, before: ReadonlySet<string>, text: string, emojiConversion = false): boolean {
  if (!msg || !msg.mounted || before.has(msg.id) || msg.dir !== 'out' || msg.text === null) return false;
  const shown = msg.truncated ? msg.text.replace(ELLIPSIS_END_RE, '') : msg.text;
  const pairs: [string, string][] = [[bubbleComparable(text, emojiConversion), bubbleComparable(shown, emojiConversion)]];
  const wantLoose = looseForms(text, emojiConversion);
  const gotLoose = looseForms(shown, emojiConversion);
  for (let k = 0; k < wantLoose.length; k++) pairs.push([wantLoose[k]!, gotLoose[k]!]);
  return pairs.some(([want, got]) => (msg.truncated ? got !== '' && want.startsWith(got) : want !== '' && got === want));
}

export interface SendDraftOptions {
  /** Título exato esperado no cabeçalho (o typed.chat do type_draft). */
  chat: string;
  /** O texto aprovado no painel (da fila da extensão). */
  text: string;
  /**
   * Sessão 2.7: o modo do rascunho aprovado (da fila). Só com true a caixa pode ter um emoticon trocado pelo emoji dele; senão, qualquer
   * emoji no lugar de um emoticon é SEND_MISMATCH e o Enter não é apertado.
   */
  emojiConversion?: boolean | undefined;
  /** O envio responde a uma mensagem: a citação pendente tem que estar na caixa. Sem ele, nenhuma pode estar. */
  quoting: boolean;
  /**
   * O id da mensagem que o envio aprovado cita (da fila da extensão). Vem se e só se quoting: a citação pendente tem que conferir
   * com essa mensagem (matchQuote), montada na tela. Sem ele com quoting, ou com ele sem quoting: o Enter não é apertado.
   */
  quote?: string | undefined;
  /**
   * A linha de base que o type_draft anotou no começo da digitação (baseline.ts), já consumida. Sem ela, ou velha, ou de outra
   * conversa, ou com a última mensagem diferente da de agora: o Enter não é apertado.
   */
  baseline: Baseline | null;
  /**
   * Sessão 4.3, só num item newNumber (da fila da extensão): o número canônico. Com ele, o Enter só é apertado se a linha de base
   * veio de uma conversa aberta pelo open_number com exatamente esse número (origin); sem ela, ou de outra abertura ou de outro
   * número: SEND_MISMATCH. Sem number, nada muda.
   */
  number?: string | undefined;
  /**
   * Sessão 4.13, no meio de uma sequência (da fila da extensão): o id da mensagem que o Zap acabou de mandar. Se ela não for mais a última da
   * conversa, SEQUENCE_INTERRUPTED e o Enter não é apertado.
   */
  after?: string | undefined;
  /**
   * Sessão 4.21, só num envio sem clique: pergunta ao service worker, no último instante, se ele ainda pode sair. Só um true, a tempo
   * (AUTO_GATE_WAIT_MS), deixa apertar o Enter.
   */
  gate?: (() => Promise<boolean>) | undefined;
  /** Prazo do send_draft inteiro, contado do começo (padrão SEND_DRAFT_DEADLINE_MS). */
  deadlineMs?: number;
}

/**
 * Confere a conversa e a caixa e aperta Enter uma vez. Ordem: conferências (a)–(f); pausa curta de pessoa; as conferências de novo,
 * mais a citação igual à de antes da pausa; foco na caixa (clique de pessoa, só se ela não estiver com o foco); as conferências
 * mais uma vez e então, sem nenhum await no meio, o Enter. Depois: espera a caixa esvaziar (SEND_NOT_CONFIRMED se não esvaziar) e procura a
 * mensagem nova enviada por mim no fim (verified). Nunca repete o texto nem o nome da conversa numa mensagem de erro.
 */
export async function sendDraft(page: SendPage, pace: Pace, opts: SendDraftOptions): Promise<SendDraftResult | Failure> {
  const t0 = pace.now();
  const deadline = t0 + (opts.deadlineMs ?? SEND_DRAFT_DEADLINE_MS);
  const target = cleanText(opts.chat);
  const folded = foldName(target);
  const want = comparableDraft(opts.text);
  const emojiConversion = opts.emojiConversion === true;
  const base = opts.baseline;
  const hidden0 = page.isHidden();

  /** (a)–(d), síncronas, sem tocar em nada. */
  const check = (): Failure | null => {
    const title = page.headerTitle();
    // Estrita: só o FE0E/FE0F não conta (sameChatName); maiúsculas, acentos e o resto valem.
    if (title === null || !sameChatName(title, target)) return fail(ErrorCode.SEND_MISMATCH, MSG.noChat);
    if (!page.hasComposer()) return fail(ErrorCode.SEND_MISMATCH, MSG.noComposer);
    // Estrita, literal (sessão 2.7); só com emojiConversion, menos as trocas de emoticons que o WhatsApp faz na caixa (sessão 4.5).
    if (want === '' || !boxMatches(page.text(), opts.text, emojiConversion)) return fail(ErrorCode.SEND_MISMATCH, MSG.text);
    const strip = page.pendingQuote();
    if (opts.quoting && strip === null) return fail(ErrorCode.SEND_MISMATCH, MSG.quoteMissing);
    if (!opts.quoting && strip !== null) return fail(ErrorCode.SEND_MISMATCH, MSG.quotePending);
    if (opts.quoting !== (opts.quote !== undefined)) return fail(ErrorCode.SEND_MISMATCH, MSG.quoteNoId);
    if (strip !== null && opts.quote !== undefined) {
      // A citação pendente é a da mensagem aprovada (a mesma conferência do type_draft). O motivo é uma frase fixa, sem conteúdo.
      const match = matchQuote(strip, page.message(opts.quote));
      if (!match.ok) {
        return fail(
          ErrorCode.SEND_MISMATCH,
          'A citação pendente na caixa não confere com a mensagem que o envio aprovado responde (' + match.why + '): o Enter não foi ' +
            'apertado, nada foi enviado.',
        );
      }
    }
    if (opts.after !== undefined && lastMessageId(page.messages()) !== opts.after) return fail(ErrorCode.SEQUENCE_INTERRUPTED, MSG.moved);
    const below = page.unreadBelow();
    if (below !== null && below > 0) return fail(ErrorCode.SEND_MISMATCH, MSG.unread);
    // (e) A linha da conversa na lista (as montadas com o mesmo nome; homônimas também contam) não pode ter não lidas: com a janela
    // sem foco ou a aba escondida, o WhatsApp não marca como lida a mensagem que chega na conversa aberta. Linha não montada: não
    // dá para saber por ela; a linha de base (f) cobre a maior parte desses casos.
    if (page.listRows().some((r) => foldName(r.name) === folded && isUnread(r))) return fail(ErrorCode.SEND_MISMATCH, MSG.rowUnread);
    // (f) Linha de base do começo da digitação: recente, desta conversa, e a última linha de mensagem ainda é a anotada (nenhuma
    // mensagem chegou desde então, nem as que o WhatsApp marca como lidas sozinho).
    const age = pace.now() - (base?.at ?? Number.NaN);
    if (base === null || !sameChatName(base.chat, target) || !(age >= 0 && age < BASELINE_MAX_AGE_MS)) {
      return fail(ErrorCode.SEND_MISMATCH, MSG.baseline);
    }
    if (lastMessageId(page.messages()) !== base.lastId) return fail(ErrorCode.SEND_MISMATCH, MSG.baseline);
    // (g) Sessão 4.3: um envio a um número novo só sai na conversa que o open_number abriu para esse número (o título sozinho pode
    // ser só o nome de um perfil comercial, que outra conversa também pode ter).
    if (opts.number !== undefined && (base.origin?.kind !== 'number' || base.origin.number !== opts.number)) {
      return fail(ErrorCode.SEND_MISMATCH, MSG.numberOrigin);
    }
    return null;
  };

  const first = check();
  if (first) return first;
  const quote0 = quoteKey(page.pendingQuote());
  /** (a)–(f) de novo, mais: a citação é a mesma do começo. */
  const unchanged = (): Failure | null => {
    const c = check();
    if (c) return c;
    if (quoteKey(page.pendingQuote()) !== quote0) return fail(ErrorCode.SEND_MISMATCH, MSG.quoteChanged);
    return null;
  };

  // Pausa de quem confere a caixa antes de apertar Enter; confere de novo e, só se a caixa não estiver com o foco, clica nela.
  await pace.sleep(between(pace, SEND_PACE.pauseMs));
  const again = unchanged();
  if (again) return again;
  if (!page.focused() && !(await page.focus(pace))) return fail(ErrorCode.SEND_MISMATCH, MSG.noFocus);
  if (page.suggestionsOpen()) {
    page.dismissSuggestions();
    const until = Math.min(pace.now() + SEND_PACE.suggestionsWaitMs, deadline);
    do await pace.sleep(between(pace, SEND_PACE.pollMs));
    while (page.suggestionsOpen() && pace.now() < until);
  }
  if (opts.gate) {
    const asked = pace.now();
    const allowed = await Promise.race([opts.gate().catch(() => false), pace.sleep(AUTO_GATE_WAIT_MS).then(() => false)]);
    // Um sim que demorou não vale: algo pode ter mudado desde que o service worker respondeu.
    if (allowed !== true || !(pace.now() - asked <= AUTO_GATE_WAIT_MS)) return fail(ErrorCode.AUTO_HELD, MSG.gate);
  }
  if (pace.now() > deadline - SEND_ENTER_RESERVE_MS) return fail(ErrorCode.SEND_MISMATCH, MSG.late);

  // Daqui até o Enter, nada de await: a última conferência e o Enter acontecem na mesma tarefa, sem a página mudar no meio.
  const last = unchanged();
  if (last) return last;
  if (!page.focused()) return fail(ErrorCode.SEND_MISMATCH, MSG.noFocus);
  if (page.suggestionsOpen()) return fail(ErrorCode.SEND_SUGGESTIONS_OPEN, MSG.suggestions);
  const beforeIds = new Set(page.messages().map((m) => m.id));
  if (!page.pressEnter()) return fail(ErrorCode.SEND_MISMATCH, MSG.noFocus);

  // Depois do Enter: a mensagem pode ter saído. Qualquer erro daqui em diante vira SEND_NOT_CONFIRMED (o usuário confere).
  try {
    const emptyUntil = Math.min(pace.now() + SEND_PACE.emptyWaitMs, deadline);
    while (page.text() !== '') {
      if (pace.now() >= emptyUntil) return fail(ErrorCode.SEND_NOT_CONFIRMED, MSG.notConfirmed);
      await pace.sleep(between(pace, SEND_PACE.pollMs));
    }
    const verifyUntil = Math.min(pace.now() + SEND_PACE.verifyWaitMs, deadline);
    let newest = page.messages().at(-1);
    let verified = isSentBubble(newest, beforeIds, opts.text, emojiConversion);
    while (!verified && pace.now() < verifyUntil) {
      await pace.sleep(between(pace, SEND_PACE.pollMs));
      newest = page.messages().at(-1);
      verified = isSentBubble(newest, beforeIds, opts.text, emojiConversion);
    }
    const lastId = verified ? messageIdSchema.safeParse(newest?.id) : undefined;
    return {
      chat: target,
      sent: true,
      verified,
      durationMs: Math.max(0, Math.round(pace.now() - t0)),
      ...(hidden0 || page.isHidden() ? { tabHidden: true as const } : {}),
      ...(lastId?.success ? { lastId: lastId.data } : {}),
    };
  } catch {
    return fail(ErrorCode.SEND_NOT_CONFIRMED, MSG.notConfirmed);
  }
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/**
 * O ÚNICO lugar da extensão que dispara a tecla Enter: foca a caixa e manda um keydown e um keyup de Enter (key e code Enter,
 * keyCode 13), sem Shift, Ctrl, Alt ou Meta. Nenhum outro evento de tecla, nenhum envio de formulário, nenhum clique no botão de
 * enviar. false (sem disparar nada) se a caixa não ficou com o foco.
 */
export function pressEnter(box: HTMLElement): boolean {
  const doc = box.ownerDocument;
  if (!box.isConnected) return false;
  box.focus();
  const active = doc.activeElement;
  if (active === null || (active !== box && !box.contains(active))) return false;
  const win = doc.defaultView as (Window & { KeyboardEvent?: typeof KeyboardEvent }) | null;
  const K = win?.KeyboardEvent ?? KeyboardEvent;
  const init = {
    key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
    shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
    bubbles: true, cancelable: true, composed: true,
  };
  const event = (type: 'keydown' | 'keyup'): KeyboardEvent => {
    const e = new K(type, init);
    // Navegadores que ignoram keyCode/which no init (campos antigos): o valor vai no próprio evento, para quem ainda os lê.
    if (e.keyCode !== 13) Object.defineProperty(e, 'keyCode', { get: () => 13 });
    if (e.which !== 13) Object.defineProperty(e, 'which', { get: () => 13 });
    return e;
  };
  box.dispatchEvent(event('keydown'));
  box.dispatchEvent(event('keyup'));
  return true;
}

/** A caixa de texto e a conversa de verdade. null se não houver conversa aberta. */
export function domSendPage(doc: Document): SendPage | null {
  const root = (): Element | null => queryFirst(doc, CONVERSATION_SELECTORS.root);
  if (!root()) return null;
  const input = (): HTMLElement | null => {
    const r = root();
    const el = r ? queryFirst(r, COMPOSER_SELECTORS.input) : null;
    return el && typeof (el as HTMLElement).focus === 'function' ? (el as HTMLElement) : null;
  };
  const focused = (): boolean => {
    const el = input();
    const active = doc.activeElement;
    return el !== null && active !== null && (active === el || el.contains(active));
  };
  return {
    headerTitle: () => readHeaderTitle(doc),
    isHidden: () => doc.visibilityState === 'hidden',
    unreadBelow: () => readUnreadBelow(doc),
    hasComposer: () => input() !== null,
    pendingQuote: () => readPendingQuote(doc),
    text() {
      const el = input();
      return el ? readComposerText(el) : '';
    },
    messages() {
      const r = root();
      return r ? readMountedMessages(r) : [];
    },
    message: (id) => readMessageById(doc, id),
    listRows: () => readVisibleChats(doc).map((r) => r.item),
    focused,
    async focus(pace) {
      const el = input();
      if (!el) return false;
      await humanClick(el, pace);
      // A conversa pode ter sido redesenhada durante o clique.
      if (input() !== el) return false;
      el.focus();
      return focused();
    },
    suggestionsOpen: () => suggestionsOpen(doc),
    dismissSuggestions() {
      const el = input();
      if (el && focused() && suggestionsOpen(doc)) pressEscape(el);
    },
    pressEnter() {
      const el = input();
      return el ? pressEnter(el) : false;
    },
  };
}

const NO_CHAT = 'Nenhuma conversa aberta: o Enter não foi apertado, nada foi enviado.';

/** Resposta do content script ao send_draft (só depois de o service worker autorizar o bilhete). Uma operação por aba de cada vez (BUSY). */
export async function answerSendDraft(
  doc: Document, rawParams: unknown, pace: Pace = realPace, ask?: (key: string) => Promise<boolean>,
): Promise<SendDraftResult | Failure> {
  const parsed = sendDraftContentParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para o envio (chat com 1–200 caracteres; text com 1–4000, não vazio, sem caracteres de controle; quoting booleano; quote, o id da mensagem citada, se e só se quoting): nada foi enviado.');
  }
  const page = domSendPage(doc);
  if (!page) return fail(ErrorCode.CHAT_NOT_OPEN, NO_CHAT);
  const { gate, ...params } = parsed.data;
  // A linha de base é consumida aqui (uso único), dê certo ou não. Com a chave e sem como perguntar, a resposta é não.
  return exclusive(() => sendDraft(page, pace, {
    ...params, baseline: takeBaseline(), ...(gate === undefined ? {} : { gate: async () => (ask ? ask(gate) : false) }),
  }));
}
