// Triagem das não lidas: só reorganiza o que o list_chats devolveu (nome, prévia, hora, contagem, menção). Nunca abre uma conversa.
import {
  FLOW_STEPS_BY_TOOL, TRIAGE_CURSOR_KEY_LENGTH, TRIAGE_CURSOR_MAX_KEYS, TRIAGE_DEFAULT_MAX_CHARS, TRIAGE_DEFAULT_MAX_CHATS, TRIAGE_DEFAULT_PREVIEW_CHARS,
} from '@zap/shared';
import type { ChatListItem, ListChatsFilterFallback, ListChatsResult, ListChatsStop, TriageUnreadToolInput } from '@zap/shared';
import { noiseReasons, replyNeed } from './triagehints';
import type { NoiseReason, ReplyNeed, ReplyWhy } from './triagehints';

/**
 * Uma conversa da triagem: o que a lista mostra e os palpites (triagehints.ts). fromMe só aparece em likelyNoise (em toReply e
 * waiting a lista já diz quem mandou a última). reply e replyWhy só quando a última mensagem é de outra pessoa; noise só em likelyNoise.
 */
export type TriageChat = Omit<ChatListItem, 'fromMe' | 'preview'> & {
  preview?: string;
  /** Sessão 3.5: sem a prévia, que é ou pode ser a de uma mensagem escondida (hidden.ts). */
  hidden?: true;
  fromMe?: true;
  reply?: ReplyNeed;
  replyWhy?: ReplyWhy;
  noise?: NoiseReason[];
};

export interface TriageResult {
  /** Conversas não lidas vistas na lista (antes do orçamento). */
  unreadChats: number;
  /** Soma das contagens de não lidas (as só "marcadas como não lida" não têm contagem e não entram). */
  unreadMessages: number;
  /** Quantas das não lidas vistas parecem ruído (antes do orçamento). */
  likelyNoiseChats: number;
  /** Quantas conversas vieram abaixo (toReply + waiting + likelyNoise). */
  shown: number;
  /**
   * Só com cursor: quantas das não lidas vistas agora já tinham sido mostradas nas páginas anteriores (ficam de fora desta).
   */
  alreadyShown?: number;
  /**
   * Conversas não lidas que ficaram para as próximas páginas (orçamento: as que parecem ruído saem antes, e as mais novas antes das
   * mais antigas). As já mostradas (alreadyShown) não contam.
   */
  omitted: number;
  /** Só quando omitted > 0: o cursor para pedir as próximas (triage_unread com cursor). */
  nextCursor?: string;
  /** Quantas conversas a rolagem da lista viu e o total da lista. */
  scanned: number;
  total: number | null;
  stop: ListChatsStop;
  /** A lista inteira foi percorrida (as conversas arquivadas não entram): não há outra não lida que a triagem não tenha visto. */
  complete: boolean;
  tabHidden?: true;
  /** A lista foi percorrida com o filtro "Não lidas" do WhatsApp (scanned e total são da lista filtrada). */
  filtered?: true;
  /** O filtro não foi usado e a triagem percorreu a lista inteira (veja ListChatsFilterFallback). */
  filterFallback?: ListChatsFilterFallback;
  /** Com filterFallback: a lista lida foi a do filtro que estava ligado, que não é o "Tudo" (complete fica false). */
  otherFilter?: true;
  /** O filtro foi ligado e a volta ao filtro de antes não foi confirmada. */
  filterRestoreFailed?: true;
  /** Quantas leituras da lista foram juntadas (só quando mais de uma: a lista filtrada não coube numa leitura). */
  passes?: number;
  /** Como a ordem foi decidida: pela hora que a lista mostra, ou (hora ilegível) pela posição na lista, de baixo para cima. */
  orderedBy: 'time' | 'list';
  /** Não parecem ruído e a última mensagem é de outra pessoa (com reply e replyWhy). Da mais antiga para a mais nova. */
  toReply: TriageChat[];
  /** Não parecem ruído e esperam o outro: a última mensagem é do usuário. Da mais antiga para a mais nova. */
  waiting: TriageChat[];
  /**
   * Parecem ruído (noise traz os motivos), mas vêm todas, para o Claude julgar: silenciadas, conta do WhatsApp, eventos do sistema,
   * promoção, aviso automático, nome de empresa, número com prévia de vendas, só um link. Da mais antiga para a mais nova.
   */
  likelyNoise: TriageChat[];
}

export interface TriageBudget {
  maxChats: number;
  previewChars: number;
  maxChars: number;
}

export function triageBudget(input: TriageUnreadToolInput = {}): TriageBudget {
  return {
    maxChats: input.max_chats ?? TRIAGE_DEFAULT_MAX_CHATS,
    previewChars: input.preview_chars ?? TRIAGE_DEFAULT_PREVIEW_CHARS,
    maxChars: input.max_chars ?? TRIAGE_DEFAULT_MAX_CHARS,
  };
}

const isUnread = (c: ChatListItem): boolean => (c.unread ?? 0) > 0 || c.markedUnread === true;

// Hora da lista -> idade aproximada -----------------------------------------------------

/** Quantos dias atrás (0 = hoje) e, só para hoje, os minutos desde a meia-noite. */
export interface ListAge {
  days: number;
  minutes: number | null;
}

const WEEKDAYS: Record<string, number> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
  dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

const DAY_MS = 86_400_000;
const utcDay = (y: number, m: number, d: number): number => Date.UTC(y, m, d) / DAY_MS;

/**
 * Lê o que a lista mostra no lugar da hora: "10:42" (hoje), "ontem", dia da semana ("terça", últimos 6 dias) ou data
 * ("08/12/2026", dia/mês/ano, como no WhatsApp em português). null quando não reconhece o formato. O dia da semana usa o fuso do
 * processo que roda o MCP, que é o da mesma máquina da extensão.
 */
export function parseListTime(label: string, now: Date): ListAge | null {
  const s = label.normalize('NFD').replace(/\p{M}/gu, '').replace(/-feira/g, '').replace(/[.\p{Cf}]/gu, '').trim().toLowerCase();
  const clock = /^(\d{1,2}):(\d{2})\s*([ap]m)?$/.exec(s);
  if (clock) {
    let h = Number(clock[1]);
    if (clock[3]) h = (h % 12) + (clock[3] === 'pm' ? 12 : 0);
    const m = Number(clock[2]);
    return h < 24 && m < 60 ? { days: 0, minutes: h * 60 + m } : null;
  }
  if (s === 'hoje' || s === 'today') return { days: 0, minutes: null };
  if (s === 'ontem' || s === 'yesterday') return { days: 1, minutes: null };
  const wd = WEEKDAYS[s];
  if (wd !== undefined) {
    const back = (now.getDay() - wd + 7) % 7;
    return { days: back === 0 ? 7 : back, minutes: null };
  }
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (date) {
    const year = date[3]!.length === 2 ? 2000 + Number(date[3]) : Number(date[3]);
    const [day, month] = [Number(date[1]), Number(date[2])];
    const parsed = new Date(Date.UTC(year, month - 1, day));
    // Data impossível (31/02): o Date a "corrige" em silêncio; aqui vira rótulo desconhecido.
    if (parsed.getUTCDate() !== day || parsed.getUTCMonth() !== month - 1) return null;
    const days = utcDay(now.getFullYear(), now.getMonth(), now.getDate()) - utcDay(year, month - 1, day);
    return days >= 0 ? { days, minutes: null } : null;
  }
  return null;
}

/**
 * Da mais antiga para a mais nova. A lista vem da mais nova para a mais antiga, exceto as fixadas, que ficam no topo
 * mesmo velhas: por isso ordena pela hora que a lista mostra (dia; no mesmo dia, hora) e desempata (e decide, quando
 * algum rótulo não é reconhecido) pela posição na lista, de baixo para cima.
 */
export function sortOldestFirst(chats: readonly ChatListItem[], now: Date): { sorted: ChatListItem[]; orderedBy: 'time' | 'list' } {
  const withPos = chats.map((chat, pos) => ({ chat, pos, age: parseListTime(chat.time, now) }));
  const byList = (a: { chat: ChatListItem; pos: number }, b: { chat: ChatListItem; pos: number }): number =>
    (b.chat.index ?? b.pos) - (a.chat.index ?? a.pos) || b.pos - a.pos;
  const allKnown = withPos.every((x) => x.age !== null);
  withPos.sort((a, b) => {
    if (allKnown) {
      const x = a.age!;
      const y = b.age!;
      if (x.days !== y.days) return y.days - x.days;
      if (x.minutes !== null && y.minutes !== null && x.minutes !== y.minutes) return x.minutes - y.minutes;
    }
    return byList(a, b);
  });
  return { sorted: withPos.map((x) => x.chat), orderedBy: allKnown ? 'time' : 'list' };
}

// Leitura em várias passagens ------------------------------------------------------------

/**
 * Quantas leituras da lista filtrada a triagem faz no máximo (cada uma cabe nos 30 s da bridge). É o número de passos que a bridge
 * reserva para a tool (FLOW_STEPS_BY_TOOL.triage_unread), para o limite de ritmo nunca cortar a triagem no meio nem usar a reserva de outra.
 */
export const TRIAGE_MAX_PASSES = FLOW_STEPS_BY_TOOL.triage_unread ?? 1;
/** Folga da continuação: começa umas linhas antes de onde a leitura anterior parou (a lista pode ter mudado). */
export const TRIAGE_PASS_OVERLAP = 5;

/** A leitura parou no tempo, com o filtro, com a aba visível: dá para continuar de onde parou (startIndex). */
export function canContinue(list: ListChatsResult): boolean {
  return list.filtered === true && list.stop === 'time' && list.tabHidden !== true && list.nextIndex !== undefined && list.nextIndex > TRIAGE_PASS_OVERLAP;
}

/**
 * Junta uma continuação (b, lida a partir de startIndex) à leitura anterior (a): as conversas sem repetir (a mesma conversa com o
 * mesmo nome, hora, prévia e contagem, vista nas duas pela folga), o fim da leitura e o total são os de b.
 */
export function mergeLists(a: ListChatsResult, b: ListChatsResult): ListChatsResult {
  // Os mesmos campos que separam homônimas na chave do cursor (triageChatKey) e na lista filtrada (chatfilter.ts).
  const key = (c: ChatListItem): string =>
    [c.name, c.time, c.preview, c.unread ?? '', c.markedUnread ? 'm' : '', c.sender ?? '', c.media ? 'm' : '', c.fromMe ? 'f' : ''].join(SEP);
  const seen = new Set(a.chats.map(key));
  const chats = [...a.chats, ...b.chats.filter((c) => !seen.has(key(c)))];
  const { nextIndex: _n, ...rest } = b;
  return {
    ...rest,
    chats,
    scanned: b.stop === 'end' && b.total !== null ? b.total : (b.nextIndex ?? a.scanned + b.scanned),
    ...(b.nextIndex !== undefined ? { nextIndex: b.nextIndex } : {}),
    ...(a.filterRestoreFailed || b.filterRestoreFailed ? { filterRestoreFailed: true as const } : {}),
  };
}

// Páginas (cursor) ---------------------------------------------------------------------

const KEY_SPACE = 36 ** TRIAGE_CURSOR_KEY_LENGTH;
const SEP = String.fromCharCode(0);

/**
 * O dia da última mensagem, como data (ano-mês-dia), a partir do rótulo da lista: "10:42" hoje e "ontem" amanhã dão o mesmo dia,
 * então a virada do dia não muda a chave. Rótulo ilegível: o próprio rótulo (no pior caso, a conversa volta numa página depois da
 * virada do dia: repetir é melhor que pular).
 */
function listDay(label: string, now: Date): string {
  const age = parseListTime(label, now);
  if (!age) return 'r:' + label;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - age.days);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

/**
 * Chave de uma conversa no cursor: um resumo (FNV-1a de 32 bits, em 6 caracteres de base 36) do nome, da prévia inteira e do que a
 * lista mostra da última mensagem (o dia dela, o remetente no grupo, se é mídia, se é minha). Muda quando chega mensagem nova (a
 * prévia muda), mas não com a virada do dia (conta o dia, não o rótulo) nem com a posição na lista. A contagem de não lidas fica de
 * fora: ler uma conversa com autorização e remarcá-la troca a contagem pela bolinha sem contagem, e ela voltaria sem mensagem nova;
 * o custo é uma mensagem nova com a mesma prévia, no mesmo dia e do mesmo remetente não trazer a conversa de volta. O dia, o
 * remetente e a mídia separam homônimas com a mesma prévia (senão mostrar uma esconderia a outra nas páginas seguintes); homônimas
 * iguais em tudo isso ainda colidem (risco aceito: a lista não mostra mais nada estável que as separe; silenciada e fixada mudam por
 * ação do usuário e fariam uma já mostrada voltar). Não dá para voltar ao nome a partir dela. Sem a prévia (hidden, sessão 3.5), entra no
 * lugar dela a hora, quando a lista a mostra: outra mensagem escondida no mesmo dia muda a chave (e a virada do dia também: ela se repete).
 */
export function triageChatKey(c: ChatListItem, now: Date = new Date()): string {
  const preview = 'hidden' in c ? 'hidden ' + (parseListTime(c.time, now)?.minutes ?? '') : c.preview;
  const s = [c.name, preview, listDay(c.time, now), c.sender ?? '', c.media ? 'm' : '', c.fromMe ? 'f' : ''].join(SEP);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % KEY_SPACE).toString(36).padStart(TRIAGE_CURSOR_KEY_LENGTH, '0');
}

/** As chaves de um cursor ("v1." + chaves de 6 caracteres), na ordem em que foram mostradas. O formato já vem conferido pelo schema. */
export function parseTriageCursor(cursor: string): string[] {
  const body = cursor.startsWith('v1.') ? cursor.slice(3) : '';
  const keys: string[] = [];
  for (let i = 0; i + TRIAGE_CURSOR_KEY_LENGTH <= body.length; i += TRIAGE_CURSOR_KEY_LENGTH) keys.push(body.slice(i, i + TRIAGE_CURSOR_KEY_LENGTH));
  return keys;
}

/** Monta o cursor: sem chaves repetidas e, passando de TRIAGE_CURSOR_MAX_KEYS, só as mais recentes. */
export function makeTriageCursor(keys: readonly string[]): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (let i = keys.length - 1; i >= 0 && unique.length < TRIAGE_CURSOR_MAX_KEYS; i--) {
    const k = keys[i]!;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(k);
  }
  return 'v1.' + unique.reverse().join('');
}

// Orçamento --------------------------------------------------------------------------

/** Corta no limite com "…", sem partir um par substituto (emoji). */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 0) return '';
  let end = max - 1;
  const code = s.charCodeAt(end - 1);
  if (end > 0 && code >= 0xd800 && code <= 0xdbff) end--;
  return s.slice(0, end).trimEnd() + '…';
}

/** Os palpites são calculados com a prévia inteira; o corte de preview_chars vem depois. */
function toTriageChat(c: ChatListItem, previewChars: number, noise: NoiseReason[]): TriageChat {
  const { fromMe, preview, ...rest } = c;
  const cut = cutText(preview, previewChars);
  return {
    ...rest,
    ...(cut === '' ? {} : { preview: cut }),
    ...(fromMe === true && noise.length > 0 ? { fromMe: true as const } : {}),
    ...(fromMe === true ? {} : replyNeed(c)),
    ...(noise.length > 0 ? { noise } : {}),
  };
}

/**
 * Monta a triagem a partir do que o list_chats devolveu (com unreadOnly): ordena da mais antiga para a mais nova, põe as que
 * parecem ruído no fim (likelyNoise), separa as outras entre as que esperam resposta do usuário (toReply: última mensagem recebida)
 * e as que esperam o outro (waiting: última dele) e corta no orçamento: no máximo maxChats conversas, prévias de previewChars
 * caracteres e, se o JSON ainda passar de maxChars, sai uma por vez, primeiro as de ruído e, em cada parte, as mais novas.
 * measure é o tamanho de um valor já serializado (a tool usa o JSON com os escapes de < e >).
 */
export function buildTriage(
  list: ListChatsResult,
  budget: TriageBudget,
  now: Date,
  measure: (value: unknown) => number = (v) => JSON.stringify(v).length,
  cursor?: string,
  passes = 1,
): TriageResult {
  const unread = list.chats.filter(isUnread);
  const { sorted, orderedBy } = sortOldestFirst(unread, now);
  const shownBefore = cursor === undefined ? [] : parseTriageCursor(cursor);
  const seen = new Set(shownBefore);
  const withNoise = sorted.map((chat) => ({ chat, key: triageChatKey(chat, now), noise: noiseReasons(chat) }));
  // Páginas: as que já foram mostradas (cursor) saem da fila; o resto segue a mesma ordem, então a página seguinte continua de
  // onde a anterior parou, mesmo que a lista tenha mudado entre as chamadas (nada é contado por posição).
  const fresh = withNoise.filter((x) => !seen.has(x.key));
  const alreadyShown = withNoise.length - fresh.length;
  // Prioridade do orçamento: primeiro as que não parecem ruído, depois as de ruído; em cada parte, da mais antiga para a mais nova.
  const noisy = fresh.filter((x) => x.noise.length > 0);
  const queue = [...fresh.filter((x) => x.noise.length === 0), ...noisy];
  const noiseCount = withNoise.filter((x) => x.noise.length > 0).length;
  const make = (k: number): TriageResult => {
    const kept = queue.slice(0, k).map((x) => ({ ...x, out: toTriageChat(x.chat, budget.previewChars, x.noise) }));
    const clean = kept.filter((x) => x.noise.length === 0);
    const omitted = queue.length - kept.length;
    return {
      unreadChats: unread.length,
      unreadMessages: unread.reduce((n, c) => n + (c.unread ?? 0), 0),
      likelyNoiseChats: noiseCount,
      shown: kept.length,
      ...(cursor === undefined ? {} : { alreadyShown }),
      omitted,
      ...(omitted > 0 ? { nextCursor: makeTriageCursor([...shownBefore, ...kept.map((x) => x.key)]) } : {}),
      scanned: list.scanned,
      total: list.total,
      stop: list.stop,
      // Um recuo que leu a lista de outro filtro (otherFilter) não viu a lista inteira.
      complete: list.otherFilter !== true && (list.stop === 'end' || (list.total !== null && list.scanned >= list.total)),
      ...(list.tabHidden ? { tabHidden: true as const } : {}),
      ...(list.filtered ? { filtered: true as const } : {}),
      ...(list.filterFallback ? { filterFallback: list.filterFallback } : {}),
      ...(list.otherFilter ? { otherFilter: true as const } : {}),
      ...(list.filterRestoreFailed ? { filterRestoreFailed: true as const } : {}),
      ...(passes > 1 ? { passes } : {}),
      orderedBy,
      toReply: clean.filter((x) => x.chat.fromMe !== true).map((x) => x.out),
      waiting: clean.filter((x) => x.chat.fromMe === true).map((x) => x.out),
      likelyNoise: kept.filter((x) => x.noise.length > 0).map((x) => x.out),
    };
  };
  let k = Math.min(queue.length, budget.maxChats);
  // Sai primeiro o fim da fila: as de ruído mais novas, depois as outras mais novas; a mais antiga que não é ruído fica por último.
  // O nextCursor não conta no max_chars (ele cresce a cada página, até ~2400 caracteres, e comeria o lugar das conversas até a
  // página voltar vazia com o mesmo cursor); e uma página com conversas na fila mostra pelo menos uma, para sempre avançar.
  const size = (r: TriageResult): number => {
    const { nextCursor: _c, ...rest } = r;
    return measure(rest);
  };
  let result = make(k);
  while (k > 1 && size(result) > budget.maxChars) result = make(--k);
  return result;
}
