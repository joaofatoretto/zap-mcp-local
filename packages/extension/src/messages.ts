// Leitura da conversa aberta (painel direito): extrai as mensagens montadas e rola o histórico para cima em ritmo humano.
// Só lê o DOM e mexe na rolagem; nunca clica (nem em "Ler mais", nem no botão de mensagens antigas, nem numa enquete).
import { ErrorCode, MESSAGE_TEXT_MAX, QUOTED_TEXT_MAX, READ_MESSAGES_BUDGET_MS, readMessagesParamsSchema } from '@zap/shared';
import type { ChatMessage, MessageMedia, ProtocolError, ReadMessagesResult, ReadMessagesStop } from '@zap/shared';
import { HUMAN_PACE, between, cleanText, humanStep, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { isRelativeDivider, numericDateToIso } from './dates';
import { exclusive } from './lock';
import { readHeaderTitle } from './openchat';
import {
  CONVERSATION_SELECTORS, REACTION_SELECTORS, messageDirection, messageMediaKind, parseAudioDuration, parseDateDivider, parsePrePlainText,
  UNREAD_DIVIDER_RE, parseUnreadCount, plainText, queryAllFirst, queryFirst, readAuthor, readDocument, readMessageMeta, readPoll,
  readVideoDuration,
} from './selectors';
import type { MessageDirection } from './selectors';

type Failure = { ok: false; error: ProtocolError };
const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Uma citação lida: a de um balão (resposta) ou a pendente acima da caixa de texto (mesmo bloco quoted-message). */
export type Quoted = NonNullable<ChatMessage['quoted']>;

/** Uma linha lida como está na tela, antes de juntar com as vizinhas (autor herdado, data inferida). */
export interface RawMessage {
  id: string;
  /** false: linha virtualizada (fora da tela, só o invólucro com o data-id): não dá para ler agora. */
  mounted: boolean;
  dir: MessageDirection;
  /** Primeira de uma sequência (tem o rabo do balão). */
  firstOfSeq: boolean;
  /** Autor escrito no balão (grupos, primeira recebida da sequência): nome, ou o telefone de quem não é contato. */
  bubbleAuthor: string | null;
  /** Autor do data-pre-plain-text (texto e legendas; mídia sem legenda não tem). */
  preAuthor: string | null;
  time: string | null;
  /** Data ISO (AAAA-MM-DD) do data-pre-plain-text, ou null (mídia sem ele, ou data que não se reconhece). */
  date: string | null;
  text: string | null;
  truncated: boolean;
  media: MessageMedia | null;
  quoted: Quoted | null;
  edited: boolean;
  forwarded: boolean;
  /** Os emojis das reações no balão, sem repetir (sessão 4.12); ausente sem nenhuma. */
  reactions?: string[];
  /** Há um separador de data logo antes desta linha (começa outro dia). */
  dividerBefore: boolean;
  /** A data ISO (AAAA-MM-DD) do separador ("HOJE", "ONTEM", dia da semana, DD/MM/AAAA...), ou null se não deu para saber. */
  dividerDate: string | null;
  /** O separador é relativo ("HOJE", "ONTEM", dia da semana): a data de uma vizinha do mesmo dia vale mais que a calculada. */
  dividerRelative?: boolean;
}

/** Tira só as marcas invisíveis de direção (mantém o ZWJ dos emojis compostos) e as pontas em branco. */
function cleanMessageText(s: string): string {
  return s.normalize('NFC').replace(/[\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu, '').trim();
}

function cut(s: string, max: number): { text: string; cut: boolean } {
  return s.length > max ? { text: s.slice(0, max - 1).trimEnd() + '…', cut: true } : { text: s, cut: false };
}

function readMedia(row: Element): MessageMedia | null {
  const c = CONVERSATION_SELECTORS;
  const kind = messageMediaKind(row);
  if (kind === null) return null;
  const media: MessageMedia = { kind };
  if (kind === 'audio') {
    const d = parseAudioDuration(queryFirst(row, c.audioProgress)?.getAttribute('aria-valuetext'));
    // "0:00" é a barra ainda sem a duração carregada (sessão 5.1).
    if (d && !/^[0:]+$/.test(d)) media.duration = d;
  } else if (kind === 'video') {
    const d = readVideoDuration(row);
    if (d) media.duration = d;
  } else if (kind === 'document') {
    const doc = readDocument(row);
    if (doc?.fileName) media.fileName = doc.fileName;
    if (doc?.fileType) media.fileType = doc.fileType;
  } else if (kind === 'album') {
    const n = queryAllFirst(row, c.albumItem).length;
    if (n > 0) media.count = n;
  } else if (kind === 'poll') {
    const poll = readPoll(row);
    if (poll) {
      media.poll = {
        question: cleanMessageText(poll.question),
        options: poll.options.map((o) => ({ text: cleanMessageText(o.text), votes: o.votes, ...(o.mine ? { mine: true as const } : {}) })),
      };
    }
  }
  return media;
}

function readQuoted(row: Element): Quoted | null {
  const block = queryFirst(row, CONVERSATION_SELECTORS.quoted);
  return block ? readQuotedBlock(block) : null;
}

/**
 * Lê um bloco quoted-message (o de um balão ou a citação pendente acima da caixa de texto, que tem a mesma estrutura): autor
 * (data-testid=author) ou fromMe (citação de mensagem minha: "Você", sem o testid), texto cortado em QUOTED_TEXT_MAX e media.
 */
export function readQuotedBlock(block: Element): Quoted {
  const c = CONVERSATION_SELECTORS;
  const q: Quoted = {};
  const authorEl = queryFirst(block, c.quotedAuthor);
  // Citação de uma mensagem minha: o autor vem como "Você", sem o data-testid="author".
  if (authorEl) {
    const name = cleanText(authorEl.getAttribute('aria-label') || plainText(authorEl));
    if (name) q.author = name;
  } else {
    q.fromMe = true;
  }
  const textEl = queryFirst(block, c.quotedText);
  const text = textEl ? cleanMessageText(plainText(textEl)) : '';
  if (text) q.text = cut(text, QUOTED_TEXT_MAX).text;
  if (queryFirst(block, c.quotedMediaSymbol)) q.media = true;
  return q;
}

/** Lê uma linha de mensagem. null quando a linha não tem data-id (não é mensagem). */
export function readMessageRow(row: Element): RawMessage | null {
  const c = CONVERSATION_SELECTORS;
  const id = queryFirst(row, c.messageItem)?.getAttribute('data-id');
  if (!id) return null;
  const base: RawMessage = {
    id, mounted: false, dir: 'unknown', firstOfSeq: false, bubbleAuthor: null, preAuthor: null, time: null, date: null,
    text: null, truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null,
  };
  // Sem balão: virtualizada (ou linha de sistema). Não dá para ler, mas o id marca o lugar.
  if (!queryFirst(row, c.bubble)) return base;
  const pre = parsePrePlainText(queryFirst(row, c.prePlainText)?.getAttribute('data-pre-plain-text'));
  const meta = readMessageMeta(row);
  const author = readAuthor(row);
  const media = readMedia(row);
  let text: string | null = null;
  let truncated = false;
  // Na enquete, a pergunta já vai em media.poll.
  if (media?.kind !== 'poll') {
    const textEl = queryFirst(row, c.text);
    const raw = textEl ? cleanMessageText(plainText(textEl)) : '';
    if (raw) {
      const r = cut(raw, MESSAGE_TEXT_MAX);
      text = r.text;
      truncated = r.cut;
    }
  }
  // Só emojis curtos: um alt fora disso não é uma reação.
  const reactions = [...new Set(queryAllFirst(row, REACTION_SELECTORS.shownEmoji).map((i) => i.getAttribute('alt') ?? ''))]
    .filter((e) => e !== '' && e.length <= 32 && !/[\p{L}\s]/u.test(e));
  // "Ler mais": o DOM só tem o começo do texto. Nunca clicar; só avisar.
  if (queryFirst(row, c.readMore)) truncated = true;
  return {
    ...base,
    mounted: true,
    dir: messageDirection(row),
    firstOfSeq: queryFirst(row, c.tailIn) !== null || queryFirst(row, c.tailOut) !== null,
    bubbleAuthor: author ? (author.name ?? author.phone) : null,
    preAuthor: pre ? cleanText(pre.author) || null : null,
    time: pre?.time ?? meta?.time ?? null,
    date: pre ? numericDateToIso(pre.date) : null,
    text,
    truncated,
    media,
    quoted: readQuoted(row),
    edited: meta?.edited ?? false,
    forwarded: queryFirst(row, c.forwarded) !== null,
    ...(reactions.length > 0 ? { reactions } : {}),
  };
}

/**
 * Avisos do sistema montados agora: linhas desenhadas (não virtualizadas), sem balão e com texto. Devolve uma chave por aviso (o
 * data-id, ou o texto quando não há id) só para contar sem repetir entre os passos da rolagem; o texto nunca sai daqui.
 */
export function readNoticeKeys(root: ParentNode): string[] {
  const c = CONVERSATION_SELECTORS;
  const keys: string[] = [];
  for (const row of queryAllFirst(root, c.messageRow)) {
    if (queryFirst(row, c.bubble) || queryFirst(row, c.virtualized)) continue;
    const text = cleanText(row.textContent ?? '');
    if (text === '' || UNREAD_DIVIDER_RE.test(text)) continue;
    const id = queryFirst(row, c.messageItem)?.getAttribute('data-id');
    keys.push(id ? 'id:' + id : 'tx:' + text);
  }
  return keys;
}

/**
 * Linhas de mensagem montadas (de cima para baixo, na ordem do DOM), marcando as que vêm logo depois de um separador de data.
 * now: o instante da leitura, para "HOJE", "ONTEM" e os dias da semana (fuso local); tirado uma vez no começo da leitura.
 */
export function readMountedMessages(root: ParentNode, now: Date = new Date()): RawMessage[] {
  const rows = queryAllFirst(root, CONVERSATION_SELECTORS.messageRow);
  const dividers = new Set(queryAllFirst(root, CONVERSATION_SELECTORS.dateDivider));
  // 4 = DOCUMENT_POSITION_FOLLOWING: a antes de b.
  const all = [...rows, ...dividers].sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & 4 ? -1 : 1));
  const out: RawMessage[] = [];
  let pending: { date: string | null; relative: boolean } | null = null;
  for (const el of all) {
    if (dividers.has(el)) {
      pending = { date: parseDateDivider(el.textContent, now), relative: isRelativeDivider(el.textContent) };
      continue;
    }
    const msg = readMessageRow(el);
    if (!msg) continue;
    if (pending) {
      msg.dividerBefore = true;
      msg.dividerDate = pending.date;
      if (pending.relative) msg.dividerRelative = true;
      pending = null;
    }
    out.push(msg);
  }
  return out;
}

/**
 * Junta as linhas lidas (da mais antiga para a mais nova) no formato da resposta: herda o autor dentro de uma sequência
 * recebida (só a primeira mostra o nome no balão), dá data a quem não tem (a do separador do dia, que vale até o próximo
 * separador, ou a da vizinha do mesmo dia, sem cruzar um separador; a do data-pre-plain-text da própria mensagem sempre vence)
 * e deixa só as chaves que valem. Num separador relativo ("HOJE", "ONTEM", dia da semana), a data do data-pre-plain-text de uma
 * mensagem do mesmo dia (a primeira que tiver, depois dele, sem cruzar outro separador nem uma linha nunca desenhada) vale mais
 * que a calculada pelo relógio da máquina, que erra perto da meia-noite ou com a página aberta de um dia para o outro. Linhas não
 * montadas ficam de fora. As datas são ISO (AAAA-MM-DD).
 */
export function finalizeMessages(raw: RawMessage[]): ChatMessage[] {
  // Percorre a lista inteira: uma linha nunca desenhada (sem balão) fica de fora, mas o separador de data dela passa para a
  // próxima desenhada, e ela quebra a sequência de autor (não dá para saber quem a mandou).
  const rows: (RawMessage & { gapBefore: boolean })[] = [];
  let pendingDivider = false;
  let pendingDate: string | null = null;
  let pendingRelative = false;
  let gap = false;
  for (const r of raw) {
    if (!r.mounted) {
      if (r.dividerBefore) {
        pendingDivider = true;
        pendingDate = r.dividerDate;
        pendingRelative = r.dividerRelative === true;
      }
      gap = true;
      continue;
    }
    const dividerBefore = r.dividerBefore || pendingDivider;
    // O separador mais perto (o da própria linha) é o que vale.
    const dividerDate = r.dividerBefore ? r.dividerDate : pendingDivider ? pendingDate : null;
    const dividerRelative = r.dividerBefore ? r.dividerRelative === true : pendingDivider && pendingRelative;
    rows.push({ ...r, dividerBefore, dividerDate, dividerRelative, gapBefore: gap });
    pendingDivider = false;
    pendingDate = null;
    pendingRelative = false;
    gap = false;
  }
  // Separador relativo: a data de uma mensagem do mesmo bloco (do separador até o próximo, sem passar por uma linha nunca
  // desenhada, que pode esconder outro separador) vence a calculada.
  rows.forEach((r, i) => {
    if (!r.dividerBefore || !r.dividerRelative) return;
    for (let j = i; j < rows.length && (j === i || (!rows[j]!.dividerBefore && !rows[j]!.gapBefore)); j++) {
      if (rows[j]!.date) {
        r.dividerDate = rows[j]!.date;
        return;
      }
    }
  });
  // Datas: para frente (a anterior do mesmo dia) e depois para trás (a seguinte do mesmo dia).
  const dates: (string | null)[] = rows.map((r) => r.date);
  let last: string | null = null;
  rows.forEach((r, i) => {
    if (r.dividerBefore) last = r.dividerDate;
    if (dates[i]) last = dates[i]!;
    else if (last) dates[i] = last;
  });
  for (let i = rows.length - 2; i >= 0; i--) {
    if (!dates[i] && dates[i + 1] && !rows[i + 1]!.dividerBefore) dates[i] = dates[i + 1]!;
  }

  const out: ChatMessage[] = [];
  // Sequência recebida em curso: o autor dela e o autor do data-pre-plain-text que a identifica.
  let seqAuthor: string | null = null;
  let seqPre: string | null = null;
  let prevIn = false;
  rows.forEach((r, i) => {
    let author: string | null = null;
    if (r.gapBefore) prevIn = false;
    if (r.dir === 'in') {
      const continues = !r.bubbleAuthor && !r.firstOfSeq && prevIn && seqAuthor !== null
        && (r.preAuthor === null || seqPre === null || r.preAuthor === seqPre);
      if (continues) {
        // Continuação da sequência: o balão não repete o nome. Se a primeira não tinha data-pre-plain-text (mídia), o desta
        // passa a identificar a sequência.
        author = seqAuthor;
        seqPre ??= r.preAuthor;
      } else {
        author = r.bubbleAuthor ?? r.preAuthor;
        seqAuthor = author;
        seqPre = r.preAuthor;
      }
    }
    prevIn = r.dir === 'in';
    const m: ChatMessage = { id: r.id };
    if (r.dir !== 'unknown') m.fromMe = r.dir === 'out';
    if (author) m.author = author;
    if (r.time) m.time = r.time;
    if (dates[i]) m.date = dates[i]!;
    if (r.text) m.text = r.text;
    if (r.media) m.media = r.media;
    if (r.quoted) m.quoted = r.quoted;
    if (r.edited) m.edited = true;
    if (r.forwarded) m.forwarded = true;
    if (r.reactions) m.reactions = r.reactions;
    if (r.truncated) m.truncated = true;
    if (!r.text && !r.media) m.unsupported = true;
    out.push(m);
  });
  inferSingleAuthor(rows, out);
  return out;
}

/**
 * Autor inferido (sessão 5.2): só numa leitura que prova ser de uma conversa individual (1 a 1). As três condições:
 * - nenhum nome de autor nos balões;
 * - pelo menos uma recebida que abre uma sequência (firstOfSeq) com data-pre-plain-text (texto ou legenda) e SEM nome no balão:
 *   num grupo, a primeira recebida de texto de uma sequência sempre mostra o nome do autor no balão, então essa linha é a prova de
 *   que não é grupo (uma leitura que começa no meio da sequência de textos de uma pessoa não prova nada);
 * - as recebidas com data-pre-plain-text têm UM só autor.
 * Aí as recebidas ainda sem autor (mensagens de voz e outras mídias sem legenda, fora de uma sequência) ficam com esse nome e
 * authorInferred. Senão, nada muda. rows e out andam juntos (um ChatMessage por linha montada, na mesma ordem).
 */
function inferSingleAuthor(rows: readonly RawMessage[], out: ChatMessage[]): void {
  if (rows.some((r) => r.bubbleAuthor !== null)) return;
  const oneToOne = rows.some((r) => r.mounted && r.dir === 'in' && r.firstOfSeq && r.preAuthor !== null && r.bubbleAuthor === null);
  if (!oneToOne) return;
  const names = new Set(rows.filter((r) => r.dir === 'in' && r.preAuthor !== null).map((r) => r.preAuthor));
  if (names.size !== 1) return;
  const name = [...names][0];
  if (!name) return;
  out.forEach((m, i) => {
    if (rows[i]?.dir === 'in' && m.author === undefined) {
      m.author = name;
      m.authorInferred = true;
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Rolagem do histórico
// ---------------------------------------------------------------------------------------------

/** O que a leitura precisa da conversa aberta. Fácil de imitar nos testes. */
export interface MessagesView {
  /** Linhas montadas agora, de cima (mais antiga) para baixo. */
  read(): RawMessage[];
  /**
   * Posição do topo da linha com esse data-id dentro do conteúdo rolável (a mesma escala do scrollTop), também de um invólucro
   * virtualizado; null se a linha não está no DOM ou não tem caixa (a posição não serve).
   */
  offsetOf(id: string): number | null;
  getTop(): number;
  setTop(top: number): void;
  clientHeight(): number;
  scrollHeight(): number;
  /** Contagem no botão de rolar até o fim (não lidas abaixo da tela), ou null. */
  unreadBelow(): number | null;
  /** O botão de buscar mensagens antigas (topo do histórico carregado) está na página. */
  olderHistoryButton(): boolean;
  isHidden(): boolean;
  /** Chaves dos avisos do sistema montados agora (veja readNoticeKeys); opcional nos testes. */
  notices?(): string[];
}

export interface CollectMessagesOptions {
  limit: number;
  before?: string | undefined;
  allowUnread: boolean;
  budgetMs?: number;
  debug?: boolean;
  /**
   * Onde a leitura anterior desta conversa deixou a tela, quando ela foi uma página (before) que começou no fim e ficou parada na
   * página, em vez de voltar ao fim (veja collectMessages). Sem isso (testes), toda leitura que começou no fim volta ao fim.
   */
  parking?: { get(): Parked | null; set(p: Parked | null): void };
}

/**
 * Onde a paginação começou (o fim da conversa naquela hora), levado de página em página: a descida de volta nunca passa dele.
 * rows: as linhas desenhadas no fim, com a distância até o topo da tela (a posição exata, com qualquer uma montada; null sem a
 * posição de nenhuma). fromBottom: a distância do topo da tela até o fim do conteúdo naquela hora; com antigas entrando por cima
 * ela não muda, então scrollHeight - fromBottom estima o lugar (com n px de mensagens novas no fim, a estimativa fica n px abaixo).
 */
export interface ParkOrigin {
  rows: { id: string; gap: number }[] | null;
  fromBottom: number;
}

/** Onde uma leitura deixou a tela parada (veja collectMessages): o scrollTop e a altura do conteúdo naquela hora. */
export interface Parked {
  top: number;
  height: number;
  /** Linhas desenhadas na hora, com a distância até o topo da tela (como a âncora da leitura). */
  rows?: { id: string; gap: number }[];
  /** O before que continua dali: o id da mensagem mais antiga que a leitura que parou a tela devolveu. */
  next?: string;
  origin: ParkOrigin;
  /** pace.now() da hora em que a tela parou. */
  at: number;
}

/** Pior caso de um passo do fillGapBelow (o passo de pessoa com as pausas dele, mais uma pausa), para só começar o que cabe no orçamento. */
const GAP_STEP_WORST_MS = 5_500;

/** As telas paradas numa página, por conversa (título do cabeçalho), na memória do content script; no máximo 32. */
const PARKED = new Map<string, Parked>();
/** Quantos passos tem a descida de volta à origem depois de uma tela parada (cada um com a pausa de HUMAN_PACE). */
const PARK_DESCENT_TRIES = 10;
/** A descida de volta só vale com a tela parada há no máximo isto (depois, mensagens novas sem aviso podem ter chegado). */
export const PARK_FRESH_MS = 120_000;

export type MessagesTraceEntry = NonNullable<ReadMessagesResult['trace']>[number];
export type CollectedMessages = Omit<ReadMessagesResult, 'chat'>;

/** Esperas da leitura (ms), além do HUMAN_PACE da lista. */
export const HISTORY_PACE = {
  /** Conversa recém-aberta ainda sem linhas: espera até waitRowsTries × waitRowsMs. */
  waitRowsMs: 250,
  waitRowsTries: 12,
  /** No topo: o WhatsApp busca as mais antigas e as põe acima; espera até topRetries × stallWaitMs antes de dizer 'top'. */
  topRetries: 3,
  /**
   * Aproximação da before (sessão 1.6): puxões rápidos para cima de fastScreens telas, com fastPauseMs entre eles, como quem gira
   * a roda depressa ou arrasta a barra, até a linha dela ficar a fastRowAt da altura da tela (de cima: no pé da tela, para as
   * anteriores já ficarem montadas acima, como na primeira página). No máximo fastMaxSteps.
   */
  fastScreens: [1.8, 2.6],
  fastPauseMs: [120, 300],
  fastRowAt: 0.95,
  fastMaxSteps: 60,
  /**
   * Volta para o fim (leitura que começou no fim): depois de pôr a rolagem no fim, espera restoreSettleMs e confere; se a altura
   * mudou (o WhatsApp ainda trazia as antigas que a subida pediu, e elas entram por cima) ou a tela não está no fim, põe de novo,
   * no máximo restoreRetries vezes.
   */
  restoreSettleMs: 400,
  /** Passos, no máximo, para preencher uma lacuna da página abaixo da tela (fillGapBelow). */
  gapFillSteps: 12,
  restoreRetries: 2,
  /** Mensagens de voz devolvidas sem duração: relê as linhas montadas até durationTries × durationWaitMs (sessão 5.1). */
  durationWaitMs: 250,
  durationTries: 4,
} as const;

/** Marca de um buraco entre ilhas para o finalizeMessages: uma linha nunca desenhada com um separador de data desconhecida. */
const HOLE: RawMessage = {
  id: '', mounted: false, dir: 'unknown', firstOfSeq: false, bubbleAuthor: null, preAuthor: null, time: null, date: null, text: null,
  truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: true, dividerDate: null,
};

/**
 * Lê as mensagens da conversa aberta. Sem before: as `limit` mais recentes. Se a tela não está no fim, só desce até lá com
 * allowUnread (descer pode marcar como lidas mensagens novas); sem ele, lê de onde a tela está para cima e marca notAtBottom.
 * Com before: rola para cima até achar essa mensagem e junta as `limit` anteriores a ela, contíguas (a página nunca tem
 * buraco: parando antes, por tempo ou no topo, ela vem menor). Se o invólucro dela já está no DOM
 * acima da tela (o WhatsApp guarda os invólucros com o data-id das linhas que não desenha), chega perto dela antes com puxões
 * rápidos (HISTORY_PACE.fast*), para a página N não custar mais que a primeira. Sobe em passos de 55–85% da tela com pausas
 * aleatórias, descarta as já vistas (mesmo data-id) e, no fim, volta a rolagem para onde estava: se começou no fim, para o fim
 * (conferindo depois de uma espera, porque as antigas que a subida pediu podem entrar por cima depois da volta; sem allowUnread,
 * nunca abaixo do ponto de início); senão, para o mesmo lugar contado do fim (as antigas entram por cima). Com opts.parking, uma
 * página com before que começou no fim fica parada na página (Parked), e a leitura seguinte continua dali ou desce de volta à
 * origem da paginação (veja a tela parada no corpo).
 */
export async function collectMessages(view: MessagesView, pace: Pace, opts: CollectMessagesOptions): Promise<CollectedMessages | Failure> {
  // Pior caso (aba visível), contado de t0: espera das primeiras linhas (até 3 s); a descida de uma tela parada (a pausa de até
  // 0,6 s e até PARK_DESCENT_TRIES passos de até 1,3 s, o orçamento conferido antes de cada um: termina antes dos 18 s ou passa
  // deles em no máximo 1,3 s, e aí a leitura para logo no tempo); a descida até o fim com allowUnread (até 1,3 s) e a aproximação
  // rápida da before (orçamento conferido antes de cada puxão de até 0,3 s; se ela passou da before, a volta leva até 1,6 s)
  // ficam dentro do orçamento de 18 s ou passam dele em no máximo 1,9 s; depois, o orçamento é conferido no começo de cada volta;
  // a última volta começa antes dos 18 s e leva no máximo SCAN_STEP_WORST_MS (5,5 s: passo, pausa longa e esperas de lista
  // parada) ou as esperas do topo (2,1 s); depois a volta da rolagem (até 0,6 s; se a leitura começou no fim, até 1,4 s: a pausa,
  // a espera de 0,4 s que confere o lugar e, se precisou, mais uma). O preenchimento de uma lacuna abaixo da tela (fillGapBelow) só
  // começa cada movimento se ele cabe no orçamento (GAP_STEP_WORST_MS, 5,5 s, de folga), então termina antes dos 18 s. A espera da
  // duração das mensagens de voz soma até 1 s. Total ~26 s, abaixo dos 30 s da bridge.
  // Aba escondida: não rola nem pausa, só a espera das linhas (limitada pelo relógio).
  const budgetMs = opts.budgetMs ?? READ_MESSAGES_BUDGET_MS;
  const t0 = pace.now();
  const hidden0 = view.isHidden();
  // De onde a leitura começa (refeitos depois da descida de uma tela parada, que muda o começo).
  let startFromBottom = view.scrollHeight() - view.getTop();
  let startHeight = view.scrollHeight();
  const order: string[] = [];
  const byId = new Map<string, RawMessage>();
  /**
   * Ids com um possível buraco logo antes deles (entre eles e o anterior em order): uma leitura que não encosta em nada já visto
   * (uma ilha solta depois de um puxão, se o DOM não guardar os invólucros do meio) entra no topo de order sem as linhas do meio.
   * O buraco some quando uma leitura mostra os dois vizinhos lado a lado. Nenhuma página atravessa um buraco.
   */
  const holes = new Set<string>();
  /** Linhas sem balão vistas entre duas desenhadas da mesma leitura (avisos do sistema, e não invólucros fora da tela). */
  const blanks = new Set<string>();
  /** A última leitura de take(). */
  let lastRead: RawMessage[] = [];
  const trace: MessagesTraceEntry[] = [];
  const notices = new Set<string>();

  /**
   * Completa a duração das mensagens de voz já lidas sem ela (sessão 5.1). O WhatsApp desenha o balão antes de a barra ter a duração:
   * as mais recentes são lidas assim que a conversa abre e, como vale a primeira leitura de cada linha, ficavam sem ela.
   */
  const fillDurations = (rows: RawMessage[]): void => {
    for (const r of rows) {
      const known = byId.get(r.id)?.media;
      if (known?.kind === 'audio' && known.duration === undefined && r.media?.duration !== undefined) known.duration = r.media.duration;
    }
  };

  /** Lê as linhas montadas e encaixa as novas na ordem; devolve quantas mensagens legíveis novas apareceram. fast: marca no trace. */
  const take = (fast = false): number => {
    for (const k of view.notices?.() ?? []) notices.add(k);
    const rows = view.read();
    lastRead = rows;
    fillDurations(rows);
    let fresh = 0;
    const firstKnown = rows.find((r) => byId.has(r.id));
    const knownBefore = opts.debug ? rows.reduce((n, r) => n + (byId.has(r.id) ? 1 : 0), 0) : 0;
    // Uma leitura sem nada já visto (ilha solta, depois de um puxão) entra no topo, com um buraco entre ela e o resto.
    if (!firstKnown && rows.length > 0 && order.length > 0) holes.add(order[0]!);
    // Linhas novas antes da primeira conhecida entram logo acima dela (subindo, são as mais antigas).
    let insertAt = firstKnown ? order.indexOf(firstKnown.id) : 0;
    for (const r of rows) {
      const prev = byId.get(r.id);
      if (prev) {
        insertAt = order.indexOf(r.id) + 1;
        if (!prev.mounted && r.mounted) {
          byId.set(r.id, {
            ...r, dividerBefore: r.dividerBefore || prev.dividerBefore, dividerDate: r.dividerDate ?? prev.dividerDate,
            ...(r.dividerRelative || (!r.dividerBefore && prev.dividerRelative) ? { dividerRelative: true } : {}),
          });
          fresh++;
        } else if (r.dividerBefore && !prev.dividerBefore) {
          prev.dividerBefore = true;
          prev.dividerDate = r.dividerDate;
          if (r.dividerRelative) prev.dividerRelative = true;
        }
        continue;
      }
      byId.set(r.id, r);
      // Entrando logo antes de uma linha com buraco, a nova também fica com um (os que ficaram lado a lado fecham logo abaixo).
      if (holes.has(order[insertAt] ?? '')) holes.add(r.id);
      order.splice(insertAt, 0, r.id);
      insertAt++;
      if (r.mounted) fresh++;
    }
    // Vizinhas lado a lado nesta leitura e em order: não há buraco entre elas.
    for (let k = 1; k < rows.length && holes.size > 0; k++) {
      const id = rows[k]!.id;
      if (holes.has(id) && order[order.indexOf(id) - 1] === rows[k - 1]!.id) holes.delete(id);
    }
    const firstDrawn = rows.findIndex((r) => r.mounted);
    let lastDrawnRow = -1;
    rows.forEach((r, k) => { if (r.mounted) lastDrawnRow = k; });
    for (let k = firstDrawn + 1; k < lastDrawnRow; k++) if (!rows[k]!.mounted) blanks.add(rows[k]!.id);
    if (opts.debug) {
      const spanFirst = rows.length > 0 ? order.indexOf(rows[0]!.id) : -1;
      const spanLast = rows.length > 0 ? order.indexOf(rows.at(-1)!.id) : -1;
      const b = opts.before !== undefined ? order.indexOf(opts.before) : -1;
      const info = opts.before !== undefined ? pageInfo(opts.before) : null;
      trace.push({
        top: view.getTop(), clientHeight: view.clientHeight(), scrollHeight: view.scrollHeight(), mounted: rows.length, fresh,
        hidden: view.isHidden(), ...(fast ? { fast: true as const } : {}),
        spanFirst, spanLast, contiguous: rows.length === 0 || spanLast - spanFirst + 1 === rows.length, known: knownBefore,
        ...(!firstKnown && rows.length > 0 && knownBefore === 0 && order.length > rows.length ? { island: true as const } : {}),
        holes: holes.size, orderLen: order.length,
        ...(opts.before !== undefined ? { beforeAt: b, beforeDrawn: b >= 0 && byId.get(opts.before)!.mounted } : {}),
        ...(info ? { page: info.page.length, ...(info.cut ? { cut: info.cut } : {}) } : {}),
      });
    }
    return fresh;
  };
  const mountedCount = (ids: string[]): number => ids.reduce((n, id) => n + (byId.get(id)?.mounted ? 1 : 0), 0);
  /**
   * A página antes da before: as até `limit` mensagens desenhadas logo antes dela, contíguas (nenhum invólucro ainda não lido nem
   * buraco de ilha entre elas e a before; um aviso do sistema no meio não conta). null: a própria before não foi desenhada (só um
   * invólucro dela não garante que as anteriores lidas são as vizinhas).
   */
  const pageInfo = (before: string): { page: string[]; cut: 'hole' | 'wrapper' | 'start' | null; cutId?: string } | null => {
    const i = order.indexOf(before);
    if (i < 0 || !byId.get(before)!.mounted) return null;
    const page: string[] = [];
    let cut: 'hole' | 'wrapper' | 'start' | null = null;
    let k = i - 1;
    for (; k >= 0 && page.length < opts.limit; k--) {
      if (holes.has(order[k + 1]!)) { cut = 'hole'; break; }
      const id = order[k]!;
      if (byId.get(id)!.mounted) page.push(id);
      else if (!blanks.has(id)) { cut = 'wrapper'; break; }
    }
    if (k < 0 && page.length < opts.limit) cut = 'start';
    return { page: page.reverse(), cut, ...(cut === 'wrapper' ? { cutId: order[k]! } : {}) };
  };
  const pageBefore = (before: string): string[] | null => pageInfo(before)?.page ?? null;
  const enough = (): boolean =>
    opts.before === undefined ? mountedCount(order) >= opts.limit : (pageBefore(opts.before)?.length ?? 0) >= opts.limit;
  /** A before está na página, mas abaixo de tudo o que está desenhado (só subindo, nunca chega nela). */
  const beforeBelowView = (): boolean => {
    if (opts.before === undefined) return false;
    const i = order.indexOf(opts.before);
    if (i < 0 || byId.get(opts.before)!.mounted) return false;
    const lastDrawn = order.reduce((acc, id, k) => (byId.get(id)!.mounted ? k : acc), -1);
    return lastDrawn >= 0 && i > lastDrawn;
  };
  const atBottom = (): boolean => view.getTop() + view.clientHeight() >= view.scrollHeight() - 4;

  /** Uma linha desenhada e a distância do topo da tela até ela: põe a tela de novo no mesmo lugar do conteúdo (offsetOf + gap). */
  type Anchor = { id: string; gap: number }[];
  /** Quantas linhas uma âncora guarda (espalhadas pela tela). */
  const ANCHOR_ROWS = 6;
  /**
   * As linhas desenhadas de uma leitura (da mais nova para a mais antiga), cada uma com a distância até o topo da tela; null se
   * nenhuma dá posição. Várias, e não só a última: o WhatsApp desmonta as linhas longe da tela (ao vivo, 2026-12-19, depois de
   * subir umas 150 mensagens a última linha sumia do DOM), e qualquer uma delas que esteja montada na volta acha o mesmo lugar.
   */
  const anchorOf = (rows: RawMessage[]): Anchor | null => {
    const top = view.getTop();
    const drawn = rows.filter((x) => x.mounted).reverse();
    // No máximo ANCHOR_ROWS linhas espalhadas pela tela (a mais nova primeiro): cada posição custa uma medida no DOM.
    const step = Math.max(1, Math.ceil(drawn.length / ANCHOR_ROWS));
    const out: Anchor = [];
    for (let k = 0; k < drawn.length && out.length < ANCHOR_ROWS; k += step) {
      const r = drawn[k]!;
      const off = view.offsetOf(r.id);
      if (off !== null) out.push({ id: r.id, gap: top - off });
    }
    return out.length > 0 ? out : null;
  };
  /** Onde pôr a tela para voltar ao lugar da âncora (as antigas que entraram por cima empurram tudo); null sem a posição. */
  const anchorTop = (a: Anchor | null): number | null => {
    for (const p of a ?? []) {
      const off = view.offsetOf(p.id);
      if (off !== null) return Math.max(0, Math.round(off + p.gap));
    }
    return null;
  };

  /**
   * Chega perto da before com puxões rápidos para cima (só para cima: cada alvo fica acima de onde a tela está), enquanto o
   * invólucro dela der uma posição, até ela ficar a fastRowAt da altura da tela (ou até a página já estar lida no caminho). Depois
   * a leitura segue como sempre. Se os puxões passaram dela (alturas dos invólucros erradas, conteúdo que mudou), ela fica abaixo de
   * tudo o que está desenhado e, subindo, nunca apareceria. O que os puxões leram fica (as ilhas soltas com um buraco antes, que
   * nenhuma página atravessa), e a tela volta para o lugar já lido mais perto abaixo da before (o de um puxão que ainda não tinha
   * chegado a ela, ou o começo, pela posição de uma linha lida ali: as antigas que os puxões trouxeram entram por cima), nunca abaixo
   * do começo da aproximação; daí sobe passo a passo, como antes. Sem a posição dessas linhas, o mesmo lugar contado do fim.
   */
  const approachBefore = async (id: string): Promise<void> => {
    const from = view.getTop();
    const fromBottom = view.scrollHeight() - from;
    // Onde a tela estava antes dos puxões e depois de cada um, para voltar a um lugar já lido.
    const startAnchor = anchorOf(lastRead);
    const anchors: Anchor[] = startAnchor ? [startAnchor] : [];
    let steps = 0;
    for (; steps < HISTORY_PACE.fastMaxSteps; steps++) {
      if (view.isHidden() || pace.now() - t0 >= budgetMs || enough()) break;
      const off = view.offsetOf(id);
      if (off === null) break;
      const top = view.getTop();
      const h = view.clientHeight();
      const target = Math.max(0, Math.round(off - h * HISTORY_PACE.fastRowAt));
      // Já perto (menos de meia tela acima do alvo): daqui para cima é a leitura normal.
      if (target >= top - h / 2) break;
      const [minS, maxS] = HISTORY_PACE.fastScreens;
      view.setTop(Math.max(target, top - Math.round(h * (minS + pace.random() * (maxS - minS)))));
      moved = true;
      await pace.sleep(between(pace, HISTORY_PACE.fastPauseMs));
      take(true);
      const a = anchorOf(lastRead);
      if (a) anchors.push(a);
      if (view.getTop() >= top) break; // a rolagem não andou
    }
    if (steps === 0 || enough()) return;
    const rows = view.read();
    const at = rows.findIndex((r) => r.id === id);
    if (at >= 0 && rows[at]!.mounted) return;
    let lastDrawn = -1;
    rows.forEach((r, k) => { if (r.mounted) lastDrawn = k; });
    if (at < 0 || (lastDrawn >= 0 && at > lastDrawn)) {
      // O lugar já lido mais perto abaixo da before: a âncora (última linha desenhada) mais alta que ainda vem depois dela.
      const bi = order.indexOf(id);
      let best: Anchor | null = null;
      let bestAt = Infinity;
      for (const a of bi < 0 ? [] : anchors) {
        const k = order.indexOf(a[0]!.id);
        if (k > bi && k < bestAt) { best = a; bestAt = k; }
      }
      const maxTop = Math.max(0, view.scrollHeight() - view.clientHeight());
      // Nunca abaixo do começo: o mesmo lugar do conteúdo (pela âncora) ou, sem a posição dela, o mesmo lugar contado do fim.
      const floor = anchorTop(startAnchor) ?? Math.max(0, Math.min(from, view.scrollHeight() - fromBottom));
      await pace.sleep(between(pace, HISTORY_PACE.fastPauseMs));
      view.setTop(Math.min(anchorTop(best) ?? floor, floor, maxTop));
      await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
      take(true);
    }
  };

  /** O scrollTop do lugar da origem: o exato (com uma linha dela montada) ou null. */
  const originTop = (o: ParkOrigin): number | null => {
    const at = anchorTop(o.rows);
    return at === null ? null : Math.min(at, Math.max(0, view.scrollHeight() - view.clientHeight()));
  };
  /**
   * Sem nenhuma linha da origem montada: a estimativa do lugar (pela distância até o fim) menos uma tela, como margem para
   * mensagens novas que chegaram no fim (a estimativa fica abaixo do lugar exato tanto quanto elas ocupam). Nunca sobe por isso.
   */
  const originMargin = (o: ParkOrigin): number => {
    // Nenhuma linha da origem está no DOM, nem como invólucro: o WhatsApp guarda só uma janela de ~100 mensagens e, depois de uma
    // paginação funda, descarregou as mais novas (ao vivo, 2026-12-19: a altura do conteúdo encolhia enquanto a tela subia). Então
    // o fim do que está carregado é mais antigo que a origem (só mensagens que já estavam lá antes da paginação): vai até ele, e o
    // WhatsApp carrega as seguintes, até a origem voltar ao DOM. Com a margem de uma tela ele nunca chegava ao fim carregado e não
    // carregava nada (a descida parava uma tela acima, com notAtBottom).
    const ids = new Set((o.rows ?? []).map((r) => r.id));
    if (ids.size > 0 && !view.read().some((r) => ids.has(r.id))) return Math.max(view.getTop(), view.scrollHeight() - view.clientHeight());
    return Math.max(view.getTop(), view.scrollHeight() - o.fromBottom - view.clientHeight());
  };
  const atOrigin = (o: ParkOrigin): boolean => {
    const at = originTop(o);
    return at !== null && Math.abs(view.getTop() - at) <= 2;
  };

  /**
   * Preenche uma lacuna da página abaixo da tela. Ao vivo (2026-12-19, trace só com posições): passando de ~100 mensagens, o
   * WhatsApp carrega um lote de antigas por cima e descarrega as mais novas embaixo (guarda uma janela de ~100), e a tela não fica
   * no mesmo conteúdo: ela pula várias telas para cima. As linhas entre a tela nova e as já lidas (logo acima da página) ficam só
   * como invólucro, abaixo da tela, e subindo nunca seriam desenhadas: a página parava nelas (corte "wrapper"), e a leitura subia
   * até o tempo acabar (página vazia ou curta, "top"/"time", e MESSAGE_NOT_FOUND na seguinte). Aqui: se a página corta num
   * invólucro abaixo da tela, desce até ele (fica perto do pé da tela, e as linhas acima dele são desenhadas), sobe em passos de
   * pessoa até a lacuna fechar ou encostar na região de onde a subida estava, e volta para lá (pela posição das linhas lidas ali).
   * Descer aqui é seguro: a lacuna fica acima da before, no histórico antigo, longe das mensagens novas do fim. false: não havia
   * lacuna abaixo da tela.
   */
  let gapFillOff = false;
  const fillGapBelow = async (): Promise<boolean> => {
    if (opts.before === undefined || gapFillOff) return false;
    const before = opts.before;
    const h = view.clientHeight();
    // Prazo: cada movimento só começa se ele e a pausa cabem no orçamento (o passo de pessoa, no pior caso, GAP_STEP_WORST_MS).
    const fits = (ms: number): boolean => pace.now() - t0 + ms < budgetMs;
    /**
     * O ponto mais baixo onde o topo da tela pode ir: o pé da tela nunca passa do topo da before nem de nenhuma linha mais nova que
     * ela que esteja no DOM (a primeira delas com posição). Sem nenhuma delas no DOM (a janela do WhatsApp já descarregou tudo da
     * before para baixo), tudo o que está carregado é mais antigo que a before: o limite é o fim do carregado. Medido com as mesmas
     * posições do invólucro, um erro nelas desloca os dois juntos.
     */
    const floorTop = (): number => {
      const b = order.indexOf(before);
      for (let k = b; k >= 0 && k < order.length; k++) {
        const off = view.offsetOf(order[k]!);
        if (off !== null) return Math.max(0, off - h);
      }
      return Math.max(0, view.scrollHeight() - h);
    };
    const cutOff = (): number | null => {
      const nx = pageInfo(before);
      if (!nx || nx.cut !== 'wrapper' || !nx.cutId || nx.page.length >= opts.limit) return null;
      return view.offsetOf(nx.cutId);
    };
    const top0 = view.getTop();
    const first = cutOff();
    if (first === null || first < top0 + h || !fits(GAP_STEP_WORST_MS * 2)) return false;
    // As posições batem com a tela? Uma linha desenhada agora tem que estar perto dela (desenhadas: a tela e uma margem). Senão
    // (posições deslocadas), descer por elas poderia passar da before: não preenche nesta leitura.
    const drawnNow = lastRead.filter((r) => r.mounted);
    const probe = drawnNow[Math.floor(drawnNow.length / 2)];
    const probeOff = probe ? view.offsetOf(probe.id) : null;
    if (probeOff === null || probeOff < top0 - 2 * h || probeOff > top0 + 3 * h) {
      gapFillOff = true;
      return false;
    }
    const target = (off: number): number => Math.max(0, Math.min(Math.round(off - h * 0.85), floorTop()));
    // Já no limite (a lacuna não cabe na tela sem passar da before): nada a fazer.
    if (target(first) <= top0 + 2) return false;
    const back = anchorOf(lastRead);
    const backTop = (): number => anchorTop(back) ?? top0;
    await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
    const pageBefore0 = pageInfo(before)?.page.length ?? 0;
    view.setTop(target(first));
    moved = true;
    await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
    take();
    // As posições não batem (o invólucro não foi desenhado e a página não cresceu): não tenta de novo nesta leitura.
    if ((pageInfo(before)?.page.length ?? 0) <= pageBefore0) gapFillOff = true;
    for (let i = 0; !gapFillOff && i < HISTORY_PACE.gapFillSteps && fits(GAP_STEP_WORST_MS * 2) && !view.isHidden(); i++) {
      const off = cutOff();
      // Fechou, ou a lacuna que sobra já está na região de onde a subida estava (ela segue dali).
      if (off === null || off <= backTop() + h) break;
      // Ainda abaixo da tela: põe o invólucro perto do pé da tela de novo (sem passar do limite); senão, sobe um passo de pessoa.
      const t = target(off);
      if (off >= view.getTop() + h && t > view.getTop() + 2) view.setTop(t);
      else await humanStep(view, pace, -1);
      await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
      take();
    }
    // Volta para onde a subida estava, se ainda falta página e cabe no prazo (senão o fim da leitura cuida da tela).
    if (!enough() && fits(GAP_STEP_WORST_MS) && Math.abs(view.getTop() - backTop()) > 2) {
      await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
      view.setTop(backTop());
      await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
      take();
    }
    return true;
  };

  /**
   * Volta para o fim, numa leitura que começou no fim. As antigas que a subida pediu podem chegar depois da volta e entrar por
   * cima (a tela fica acima do fim): espera HISTORY_PACE.restoreSettleMs e, se a altura mudou ou a tela não está no lugar, põe de
   * novo, até restoreRetries vezes. Sem allowUnread, o alvo nunca passa do ponto de início: com a âncora (as linhas desenhadas
   * no começo, na mesma altura da tela), o mesmo lugar do conteúdo, haja ou não a contagem de não lidas do botão (não confirmada
   * ao vivo): uma mensagem nova que chegou durante a leitura fica abaixo da tela. Sem nenhuma linha da âncora montada (ao vivo,
   * 2026-12-19: depois de subir umas 150 mensagens o WhatsApp desmonta as mais novas e não as monta de novo a tempo), desce só até
   * a estimativa menos uma tela (originMargin), e nem isso com a contagem do botão; a conferência seguinte, com uma linha da âncora
   * montada, acerta pelo lugar exato. Sem a âncora (sem a posição de nenhuma linha no começo), só volta ao fim se nada indica
   * mensagem nova (nem a contagem, nem a altura diferente da do começo); senão não desce. Devolve false quando havia âncora e a
   * tela não terminou no lugar dela (quem chama deixa a tela parada, para a próxima leitura terminar a descida).
   */
  const returnToBottom = async (): Promise<boolean> => {
    const origin: ParkOrigin | null = anchor ? { rows: anchor, fromBottom: startFromBottom } : null;
    const target = (): number => {
      const bottom = Math.max(0, view.scrollHeight() - view.clientHeight());
      if (opts.allowUnread) return bottom;
      if (origin) {
        const at = originTop(origin);
        if (at !== null) return at;
        return view.unreadBelow() !== null ? Math.min(bottom, view.getTop()) : Math.min(bottom, originMargin(origin));
      }
      return view.unreadBelow() === null && view.scrollHeight() === startHeight ? bottom : Math.min(bottom, view.getTop());
    };
    if (Math.abs(view.getTop() - target()) > 2) {
      await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
      view.setTop(target());
    }
    for (let i = 0; i < HISTORY_PACE.restoreRetries && !view.isHidden(); i++) {
      const height = view.scrollHeight();
      await pace.sleep(HISTORY_PACE.restoreSettleMs);
      const t = target();
      if (view.scrollHeight() === height && Math.abs(view.getTop() - t) <= 2) break;
      view.setTop(t);
    }
    return opts.allowUnread || origin === null || atOrigin(origin);
  };

  // Conversa recém-aberta: espera as primeiras linhas aparecerem (limitado pelo relógio: numa aba escondida cada espera dura 1 s ou mais).
  for (let i = 0; i < HISTORY_PACE.waitRowsTries && view.read().length === 0; i++) {
    if (pace.now() - t0 >= HISTORY_PACE.waitRowsTries * HISTORY_PACE.waitRowsMs) break;
    await pace.sleep(HISTORY_PACE.waitRowsMs);
  }

  const unreadBelow = view.unreadBelow();
  // A leitura começou no fim: no fim ela volta para o fim (e não para "o mesmo lugar contado do fim", que fica errado se o
  // WhatsApp ainda trouxer as antigas depois da volta). Guarda as linhas desenhadas e a distância delas até o topo da tela:
  // sem allowUnread, a volta para nelas (o ponto de início), sem descer mais (uma mensagem nova abaixo fica fora da tela).
  //
  // Tela parada (parking): a tela está onde uma leitura nossa desta conversa a deixou (ninguém rolou depois). Com o before que
  // continua aquela página (parked.next), segue dali, sem notAtBottom; com outro before, é o caminho de sempre. Sem before, com a
  // tela parada há pouco (PARK_FRESH_MS) e sem a contagem de não lidas do botão, desce de volta à origem da paginação (o fim de
  // quando ela começou, nunca abaixo dele: uma mensagem que chegou depois fica fora da tela) e lê as últimas; se não chega lá, ou
  // há mensagens novas abaixo da origem, lê dali para cima com notAtBottom e deixa a tela parada de novo, para a próxima tentar.
  // Aba escondida: a leitura não mexe na rolagem, e a tela parada fica como está.
  const parked = opts.parking?.get() ?? null;
  if (!hidden0) opts.parking?.set(null);
  /**
   * A mesma tela: as mesmas linhas no mesmo lugar da tela (o WhatsApp ainda pode trazer antigas por cima depois da página, e aí
   * o scrollTop e a altura mudam). Só quando a tela parada não guardou linhas: o mesmo scrollTop ou a mesma distância até o fim.
   */
  const recognizes = (p: Parked): boolean => {
    if (atBottom()) return false;
    if (p.rows) {
      const at = anchorTop(p.rows);
      return at !== null && Math.abs(view.getTop() - at) <= 4;
    }
    return Math.abs(view.getTop() - p.top) <= 2 || Math.abs(view.scrollHeight() - view.getTop() - (p.height - p.top)) <= 2;
  };
  const ours = !hidden0 && parked !== null && recognizes(parked);
  let moved = false;
  /** A descida de uma tela parada não terminou no fim: a tela fica parada de novo, com a mesma origem, no fim da leitura. */
  let repark = false;
  if (ours && opts.before === undefined && unreadBelow === null && pace.now() - parked.at <= PARK_FRESH_MS) {
    const origin = parked.origin;
    await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
    // O WhatsApp descarregou as mais novas enquanto a tela estava lá em cima: ao chegar perto do fim ele as monta de novo e o fim
    // se afasta (ao vivo, 2026-12-19, ~2,7 mil px). Cada passo vai ao lugar exato da origem (com uma linha dela montada) ou, sem
    // nenhuma, até a estimativa menos uma tela, e espera; até PARK_DESCENT_TRIES passos, dentro do orçamento, parando se a
    // contagem de não lidas aparecer. Com allowUnread, o alvo é o fim.
    for (let i = 0; i < PARK_DESCENT_TRIES && view.unreadBelow() === null && pace.now() - t0 < budgetMs; i++) {
      if (opts.allowUnread ? atBottom() : atOrigin(origin)) break;
      const exact = opts.allowUnread ? Math.max(0, view.scrollHeight() - view.clientHeight()) : originTop(origin);
      const target = exact ?? originMargin(origin);
      if (Math.abs(view.getTop() - target) > 2) {
        view.setTop(target);
        moved = true;
      }
      await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
    }
    repark = !opts.allowUnread && !atBottom();
    // A leitura começa daqui: a volta no fim é para este lugar.
    startFromBottom = view.scrollHeight() - view.getTop();
    startHeight = view.scrollHeight();
  }
  const continuing = ours && opts.before !== undefined && opts.before === parked.next;
  const startedAtBottom = !hidden0 && !repark && (atBottom() || continuing);
  const anchor = startedAtBottom && atBottom() ? anchorOf(view.read()) : null;
  /** O id da mensagem mais antiga que esta leitura devolve (o before que continua dali). */
  const oldestReturned = (): string | undefined => {
    if (opts.before !== undefined) return pageBefore(opts.before)?.[0];
    return order.filter((id) => byId.get(id)!.mounted).slice(-opts.limit)[0];
  };
  /** Deixa a tela parada aqui, com a origem da paginação. */
  const park = (origin: ParkOrigin, at: number): void => {
    const rows = anchorOf(view.read());
    const next = oldestReturned();
    opts.parking?.set({
      top: view.getTop(), height: view.scrollHeight(), ...(rows ? { rows } : {}), ...(next !== undefined ? { next } : {}), origin, at,
    });
  };
  // Só conta se a linha estiver montada: um invólucro virtualizado pode estar longe da tela (acima ou abaixo).
  const beforeMounted = opts.before !== undefined && view.read().some((r) => r.id === opts.before && r.mounted);
  let notAtBottom = false;
  let beforeBelow = false;
  let stop: ReadMessagesStop;
  try {
    if (!hidden0 && !beforeMounted && !continuing && !atBottom()) {
      // Ler "as últimas" começa do fim. Mas rolar para baixo pode marcar como lidas mensagens novas abaixo da tela, e a
      // contagem do botão de rolar até o fim é um seletor não confirmado: sem allowUnread, NUNCA rola para baixo. Lê de onde
      // a tela está para cima e avisa (notAtBottom). Depois do open_chat e das nossas leituras sem before a tela fica no fim;
      // depois de uma página com before ela fica parada na página até a próxima leitura (veja a tela parada acima).
      if (!opts.allowUnread) {
        notAtBottom = true;
      } else {
        view.setTop(Math.max(0, view.scrollHeight() - view.clientHeight()));
        moved = true;
        await pace.sleep(between(pace, HUMAN_PACE.pauseMs));
      }
    } else if (hidden0 && !atBottom()) {
      notAtBottom = true;
    }
    take();
    // Paginação (sessão 1.6): a before costuma estar longe, acima da tela (a leitura anterior voltou a rolagem para o fim).
    // Com o invólucro dela no DOM, chega perto rápido em vez de passar devagar por tudo o que já foi lido.
    if (opts.before !== undefined && !hidden0 && !byId.get(opts.before)?.mounted && !(notAtBottom && beforeBelowView())) {
      await approachBefore(opts.before);
    }
    let idleSteps = 0;
    for (;;) {
      if (enough()) { stop = 'limit'; break; }
      // Lacuna abaixo da tela (ao vivo, 2026-12-19): veja fillGapBelow.
      if (opts.before !== undefined && !hidden0 && !view.isHidden() && pace.now() - t0 < budgetMs && (await fillGapBelow())) {
        idleSteps = 0;
        continue;
      }
      // Sem poder descer (sem allowUnread), uma before abaixo da tela não vai aparecer: nem começa a subir.
      if (notAtBottom && beforeBelowView()) { beforeBelow = true; stop = 'limit'; break; }
      if (hidden0 || view.isHidden()) { stop = 'hidden'; break; }
      if (pace.now() - t0 >= budgetMs) { stop = 'time'; break; }

      const before = view.getTop();
      if (before <= 1) {
        // No topo: o WhatsApp pode estar trazendo mensagens mais antigas (a altura cresce e a rolagem desce um pouco).
        const height = view.scrollHeight();
        const tries = view.olderHistoryButton() ? 1 : HISTORY_PACE.topRetries;
        let grew = false;
        for (let i = 0; i < tries && !grew; i++) {
          await pace.sleep(HUMAN_PACE.stallWaitMs);
          grew = take() > 0 || view.scrollHeight() > height || view.getTop() > 1;
        }
        if (!grew) { stop = 'top'; break; }
        idleSteps = 0;
        continue;
      }
      await humanStep(view, pace, -1);
      moved = true;
      let fresh = take();
      idleSteps = fresh === 0 ? idleSteps + 1 : 0;
      if (idleSteps >= HUMAN_PACE.stallSteps) {
        for (let retry = 0; fresh === 0 && retry < HUMAN_PACE.stallRetries; retry++) {
          await pace.sleep(HUMAN_PACE.stallWaitMs);
          fresh = take();
        }
        if (fresh === 0) { stop = 'stalled'; break; }
        idleSteps = 0;
      }
    }
  } finally {
    if (startedAtBottom && opts.before !== undefined && opts.parking && !atBottom()) {
      // Página (before) que começou no fim (ou que continua uma tela parada): a tela fica parada na página, e a próxima página
      // continua dali. Voltar ao fim faria o WhatsApp descarregar o histórico antigo (ao vivo, 2026-12-19: a altura do conteúdo
      // encolhia de novo), e cada página subiria tudo outra vez desde o fim até acabar o tempo. A próxima leitura sem before desce
      // de volta à origem (veja a tela parada acima). Também com a aba escondida no fim: parar não mexe na rolagem.
      park(continuing ? parked.origin : { rows: anchor, fromBottom: startFromBottom }, pace.now());
    } else if (moved && startedAtBottom) {
      // Não chegou ao lugar da âncora (nenhuma linha dela montada, ou a contagem de não lidas apareceu): a tela fica parada, e a
      // próxima leitura sem before termina a descida pelas regras da tela parada.
      if (!(await returnToBottom()) && anchor) park({ rows: anchor, fromBottom: startFromBottom }, pace.now());
    } else if (moved) {
      // Volta para o mesmo lugar contado do fim (e não para o mesmo scrollTop): as mensagens antigas que o WhatsApp carregou
      // entram por cima e empurram tudo para baixo.
      const target = Math.max(0, view.scrollHeight() - startFromBottom);
      if (Math.abs(view.getTop() - target) > 2) {
        await pace.sleep(between(pace, HUMAN_PACE.restorePauseMs));
        view.setTop(target);
      }
    }
    if (repark && parked) {
      park(parked.origin, parked.at);
    } else if (ours && parked && !continuing && opts.before !== undefined && recognizes(parked)) {
      // Um before fora de sequência leu pelo caminho de sempre e a tela voltou para onde estava parada: continua parada.
      opts.parking?.set(parked);
    }
  }

  // Um buraco de ilha vira um separador de data desconhecida: a data e o autor de uma vizinha não passam por ele.
  const all = finalizeMessages(order.flatMap((id, k) => (k > 0 && holes.has(id) ? [HOLE, byId.get(id)!] : [byId.get(id)!])));
  let messages: ChatMessage[];
  if (opts.before !== undefined) {
    const page = pageBefore(opts.before);
    if (page === null) {
      const why = beforeBelow ? 'ela está abaixo da tela' : stop === 'hidden' ? 'a aba está em segundo plano, então o histórico não foi rolado'
        : stop === 'top' ? 'cheguei ao começo do histórico carregado'
        : stop === 'time' ? 'parou no tempo máximo' : 'o histórico parou de carregar';
      const below = notAtBottom ? '; a tela não estava no fim e, sem allowUnread, a leitura não rola para baixo' : '';
      return fail(ErrorCode.MESSAGE_NOT_FOUND, 'A mensagem before não apareceu (' + why + below + ').');
    }
    // Só as contíguas logo antes da before (sem buraco): parando antes do limite (tempo, topo), a página vem menor.
    const keep = new Set(page);
    messages = all.filter((m) => keep.has(m.id));
  } else {
    messages = all;
  }
  messages = messages.slice(-opts.limit);
  // As que ainda faltam: espera a barra carregar, sem rolar. finalizeMessages leva o mesmo objeto media, então completar um completa o outro.
  const missing = (): boolean => messages.some((m) => m.media?.kind === 'audio' && m.media.duration === undefined);
  for (let i = 0; i < HISTORY_PACE.durationTries && missing() && !view.isHidden(); i++) {
    await pace.sleep(HISTORY_PACE.durationWaitMs);
    fillDurations(view.read());
  }
  return {
    messages,
    stop,
    ...(unreadBelow !== null ? { unreadBelow } : {}),
    ...(notAtBottom ? { notAtBottom: true as const } : {}),
    ...(hidden0 || view.isHidden() ? { tabHidden: true as const } : {}),
    ...(notices.size > 0 ? { notices: notices.size } : {}),
    ...(opts.debug ? { trace } : {}),
  };
}

/** Contagem do botão de rolar até o fim; presente sem número legível conta como 1. */
export function readUnreadBelow(doc: ParentNode): number | null {
  const badge = queryFirst(doc, CONVERSATION_SELECTORS.scrollDownUnread);
  if (!badge) return null;
  const parsed = parseUnreadCount(badge.getAttribute('aria-label'));
  if (parsed?.count) return parsed.count;
  const n = Number.parseInt((badge.textContent ?? '').replace(/\D/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** A conversa aberta de verdade. null se não houver conversa aberta. */
export function domMessagesView(doc: Document, now: Date = new Date()): MessagesView | null {
  const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
  const scroller = root ? queryFirst(root, CONVERSATION_SELECTORS.messages) : null;
  if (!root || !scroller) return null;
  return {
    read: () => readMountedMessages(root, now),
    offsetOf: (id) => {
      const c = CONVERSATION_SELECTORS;
      const row = queryAllFirst(root, c.messageRow).find((r) => queryFirst(r, c.messageItem)?.getAttribute('data-id') === id);
      if (!row) return null;
      const box = row.getBoundingClientRect();
      // Sem caixa (fora do layout; no jsdom, sempre): a posição não serve.
      if (box.height <= 0) return null;
      return box.top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    },
    getTop: () => scroller.scrollTop,
    setTop: (top) => {
      scroller.scrollTop = top;
      // Como na lista: numa aba que o Chrome não desenha, o evento scroll não sai sozinho.
      scroller.dispatchEvent(new Event('scroll'));
    },
    clientHeight: () => scroller.clientHeight,
    scrollHeight: () => scroller.scrollHeight,
    unreadBelow: () => readUnreadBelow(doc),
    olderHistoryButton: () => queryFirst(doc, CONVERSATION_SELECTORS.olderHistoryButton) !== null,
    isHidden: () => doc.visibilityState === 'hidden',
    notices: () => readNoticeKeys(root),
  };
}

/** Resposta do content script ao read_messages: lê a conversa aberta. Uma operação por aba de cada vez (BUSY). */
export async function answerReadMessages(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<ReadMessagesResult | Failure> {
  const parsed = readMessagesParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para read_messages.');
  // O "agora" das datas ("HOJE", "ONTEM", dias da semana) é tirado uma vez, no começo da leitura.
  const view = domMessagesView(doc, new Date(pace.now()));
  if (!view) return fail(ErrorCode.CHAT_NOT_OPEN, 'Nenhuma conversa aberta no WhatsApp Web.');
  return exclusive(async () => {
    const title = readHeaderTitle(doc) ?? '';
    const parking = {
      get: (): Parked | null => PARKED.get(title) ?? null,
      set(p: Parked | null): void {
        PARKED.delete(title);
        if (p && title !== '') PARKED.set(title, p);
        while (PARKED.size > 32) PARKED.delete(PARKED.keys().next().value!);
      },
    };
    const r = await collectMessages(view, pace, { ...parsed.data, parking });
    if ('ok' in r) return r;
    return { chat: readHeaderTitle(doc) ?? '', ...r };
  });
}
