import {
  AUTO_LEVELS_MAX, AUTO_MODE_CHOICES_MS, AUTO_MODE_MAX_MS, CHAT_NAME_MAX, ErrorCode, chatNameKey, e164Schema, foldChatName, phoneDigits,
} from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import type { QueueResult } from './drafts';

/**
 * Envio automático (sessão 4.20): a escolha do usuário, onde ela fica e a função que diz se uma conversa sairia sem o clique agora, e por quê.
 * NADA aqui envia nem aprova: quem usa a resposta, junto das travas, é o autopilot.ts (sessão 4.21).
 * - O nível de cada conversa e o "parar tudo" moram no chrome.storage.local (sobrevivem ao Chrome); o auto mode, no storage.session: some quando o
 *   Chrome fecha ou a extensão se recarrega, e com ele desligado as de confiança voltam a pedir o clique.
 * - Só o painel muda qualquer um deles (panelapi.ts): nenhum método da bridge, tool do MCP, content script ou página.
 * - Na dúvida (dado estragado, relógio que voltou, storage fora do ar), pede o clique.
 * Módulo puro: os storages e o relógio são injetados. Os nomes das conversas nunca vão para log nem para mensagem de erro.
 */

/**
 * O envio automático envia? true desde a sessão 4.21, com as travas do autopilot.ts. Em false, nada sai sem clique e o painel diz, em todo lugar, que
 * toda mensagem ainda o pede.
 */
export const AUTO_SEND_LIVE: boolean = true;

/** chrome.storage.local: {v: 1, chats: LevelEntry[]}. Tem nomes de conversas. */
export const AUTO_LEVELS_KEY = 'autoLevels';
/** chrome.storage.local: existe enquanto tudo está parado. */
export const AUTO_STOP_KEY = 'autoStop';
/** chrome.storage.session: o auto mode ligado (AutoMode). */
export const AUTO_MODE_KEY = 'autoMode';

/** allow: sempre permitir; trust: confiança (só com o auto mode ligado); ask: sempre pedir. Sem nível: pede. */
export type AutoLevel = 'allow' | 'trust' | 'ask';
export interface LevelEntry {
  /** chat: uma conversa da lista, pelo nome dela. number: um número novo (E.164), que só aceita ask. */
  kind: 'chat' | 'number';
  name: string;
  level: AutoLevel;
  at: number;
}
/** kind: só as conversas de confiança (a sessão 4.22 acrescenta o modo perigoso). Um kind desconhecido vale como desligado. */
export interface AutoMode {
  kind: 'trust';
  since: number;
  until: number;
  /** O fim já foi visto: não volta a valer, mesmo que o relógio volte. */
  ended?: true;
}
export interface AutoState {
  levels: LevelEntry[];
  /** O que estava guardado não era válido: só os "sempre pedir" legíveis valem, até o usuário dizer que viu. */
  damaged?: true;
  mode?: AutoMode;
  /** Tudo parado, desde quando (0: não dá para saber). */
  stopped?: { at: number };
}

// Identidade -----------------------------------------------------------------------------------
/**
 * De quem é um rascunho, para o nível. O Zap só conhece uma conversa pelo nome que a lista mostra, e um nome não é uma pessoa:
 * - chat: uma conversa da lista. twin: há mais de uma com esse nome (o rascunho, ou outro item das filas de rascunhos e de envios, traz o index).
 * - contact: conversa nova com um contato salvo. O nome é o que o usuário disse, e pode ser o de uma conversa ou grupo que já existe: não herda.
 * - number: conversa nova com um número.
 */
export type ChatRef = { kind: 'chat'; name: string; twin?: true } | { kind: 'contact'; name: string } | { kind: 'number'; name: string };
type Target = { chat: string; index?: number | undefined; newChat?: true | undefined; newNumber?: true | undefined };

export function chatRefOf(d: Target, queue: readonly Target[] = []): ChatRef {
  if (d.newNumber) return { kind: 'number', name: d.chat };
  if (d.newChat) return { kind: 'contact', name: d.chat };
  const key = chatNameKey(d.chat);
  const twin = [d, ...queue].some((x) => x.index !== undefined && chatNameKey(x.chat) === key);
  return { kind: 'chat', name: d.chat, ...(twin ? { twin: true as const } : {}) };
}

/** Só uma conversa da lista, sozinha com esse nome, pode sair sem clique. As outras só aceitam "sempre pedir". */
export const canRelease = (ref: ChatRef): boolean => ref.kind === 'chat' && ref.twin !== true;
/** Onde o nível de um rascunho é guardado. */
export const levelKind = (ref: ChatRef): LevelEntry['kind'] => (ref.kind === 'number' ? 'number' : 'chat');
/** A chave estrita de um nível: só o que a própria comparação de nomes do Zap ignora (chatNameKey). Maiúsculas e acentos contam. */
export const levelKey = (e: Pick<LevelEntry, 'kind' | 'name'>): string => e.kind + ':' + (e.kind === 'number' ? e.name : chatNameKey(e.name));

/** O nível guardado com o nome de um rascunho, mesmo que não valha para ele (por exemplo, com homônimas): o que a escolha do cartão mostra. */
export const storedLevel = (ref: ChatRef, levels: readonly LevelEntry[]): AutoLevel | null =>
  levels.find((e) => levelKey(e) === levelKey({ kind: levelKind(ref), name: ref.name }))?.level ?? null;

/** O que os níveis guardados dizem de uma conversa. ask_similar: o "sempre pedir" é de uma de nome parecido. unreadable: a lista estava estragada. */
export type LevelAnswer = AutoLevel | 'ask_similar' | 'none' | 'unreadable';

/**
 * O nível de uma conversa. "Sempre pedir" casa de forma larga (sem maiúsculas nem acentos, e um número com a conversa que o mostra como nome): errar
 * para ele só pede um clique a mais. Os que liberam casam só com o nome exato.
 */
export function levelFor(ref: ChatRef, state: Pick<AutoState, 'levels' | 'damaged'>): LevelAnswer {
  const own = storedLevel(ref, state.levels);
  if (own === 'ask') return 'ask';
  const digits = phoneDigits(ref.name);
  const alike = (e: LevelEntry): boolean =>
    foldChatName(e.name) === foldChatName(ref.name) || (digits !== null && phoneDigits(e.name) === digits);
  if (state.levels.some((e) => e.level === 'ask' && alike(e))) return 'ask_similar';
  if (own && canRelease(ref)) return own;
  return state.damaged ? 'unreadable' : 'none';
}

// A decisão ------------------------------------------------------------------------------------
export type AutoReason =
  | 'ask' | 'ask_similar' | 'stopped' | 'new_number' | 'new_chat' | 'twin' | 'unreadable' | 'none' | 'trust_off' | 'trust_ended'
  | 'allow' | 'trust_on';
/** click: precisa do clique em Enviar. */
export interface AutoDecision {
  click: boolean;
  reason: AutoReason;
}

/** Ligado, desligado, ou acabou o tempo. Um registro impossível, ou um relógio que voltou para antes de ligar, vale como desligado. */
export function modeState(mode: AutoMode | undefined, now: number): 'on' | 'off' | 'ended' {
  if (mode?.kind !== 'trust' || !Number.isFinite(now) || !(mode.until > mode.since) || !(mode.until - mode.since <= AUTO_MODE_MAX_MS) || now < mode.since) return 'off';
  return mode.ended || now >= mode.until ? 'ended' : 'on';
}

/**
 * Esta conversa sairia sem o clique agora, e por quê (sessão 4.20). Só diz o que o usuário escolheu: as travas da sessão 4.21 (dado sensível, o que
 * o agente está escutando, tetos) entram depois, e só sobre um click false; nenhuma pode virar um click true em false.
 * A ordem: sempre pedir ganha de tudo; depois, tudo parado; depois, o que o nome não identifica; só então o nível.
 */
export function decideAuto(i: { ref: ChatRef; level: LevelAnswer; mode?: AutoMode | undefined; stopped: boolean; now: number }): AutoDecision {
  const ask = (reason: AutoReason): AutoDecision => ({ click: true, reason });
  if (i.level === 'ask' || i.level === 'ask_similar') return ask(i.level);
  if (i.stopped) return ask('stopped');
  if (i.ref.kind === 'number') return ask('new_number');
  if (i.ref.kind === 'contact') return ask('new_chat');
  if (i.ref.kind !== 'chat' || i.ref.twin) return ask('twin');
  switch (i.level) {
    case 'allow':
      return { click: false, reason: 'allow' };
    case 'trust': {
      const mode = modeState(i.mode, i.now);
      return mode === 'on' ? { click: false, reason: 'trust_on' } : ask(mode === 'ended' ? 'trust_ended' : 'trust_off');
    }
    case 'unreadable':
      return ask('unreadable');
    default:
      return ask('none');
  }
}

/** A decisão com tudo o que está guardado. */
export const decideFor = (ref: ChatRef, state: AutoState, now: number): AutoDecision =>
  decideAuto({ ref, level: levelFor(ref, state), mode: state.mode, stopped: state.stopped !== undefined, now });

// Leitura do que está guardado -------------------------------------------------------------------
const LEVELS: readonly unknown[] = ['allow', 'trust', 'ask'];
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parseLevel(raw: unknown): LevelEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { kind, name, level, at } = raw as Record<string, unknown>;
  if (typeof name !== 'string' || name.length > CHAT_NAME_MAX || !LEVELS.includes(level) || !isTime(at)) return null;
  if (kind === 'chat' ? chatNameKey(name) === '' : kind !== 'number' || level !== 'ask' || !e164Schema.safeParse(name).success) return null;
  return { kind, name, level: level as AutoLevel, at } as LevelEntry;
}

/** Os níveis guardados. Qualquer coisa fora do formato (ou a mesma conversa duas vezes): damaged, e nenhum que libera vale. */
export function parseLevels(raw: unknown): Pick<AutoState, 'levels' | 'damaged'> {
  if (raw === undefined) return { levels: [] };
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as { v?: unknown; chats?: unknown };
  const list: unknown[] = Array.isArray(r.chats) ? r.chats : [];
  const levels = list.map(parseLevel).filter((e): e is LevelEntry => e !== null);
  const keys = new Set(levels.map(levelKey));
  if (r.v === 1 && Array.isArray(r.chats) && list.length <= AUTO_LEVELS_MAX && keys.size === list.length) return { levels };
  const asks = new Map(levels.filter((e) => e.level === 'ask').map((e) => [levelKey(e), e]));
  return { levels: [...asks.values()].slice(0, AUTO_LEVELS_MAX), damaged: true };
}

export function parseMode(raw: unknown): AutoMode | undefined {
  const { kind, since, until, ended } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  // Qualquer ended conta como fim.
  return kind === 'trust' && isTime(since) && isTime(until) ? { kind, since, until, ...(ended === undefined ? {} : { ended: true as const }) } : undefined;
}

/** Parado é existir algo guardado, mesmo estragado: só o usuário solta. */
export function parseStop(raw: unknown): { at: number } | undefined {
  if (raw === undefined) return undefined;
  const at = (raw as { at?: unknown } | null)?.at;
  return { at: isTime(at) ? at : 0 };
}

// O ícone ----------------------------------------------------------------------------------------
/** O selo do ícone da extensão e a dica dele: à vista mesmo com o painel fechado. Nunca traz nomes. */
export function autoBadge(state: AutoState, now: number, live = AUTO_SEND_LIVE): { text: string; color: string; title: string } {
  const base = 'Zap: rascunhos e conexão';
  const soon = live ? '' : ' Ainda em preparação: toda mensagem pede o clique.';
  if (state.stopped) return { text: 'STOP', color: '#b3261e', title: 'Zap: envio automático parado por você.' + soon };
  if (modeState(state.mode, now) !== 'on') return { text: '', color: '#2c5fb8', title: base };
  const until = new Date(state.mode!.until).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return { text: 'AUTO', color: '#2c5fb8', title: 'Zap: auto mode ligado até ' + until + '.' + soon };
}

/**
 * chrome.storage.session: a hora mais nova que um service worker viu com o auto mode ligado (sessão 4.21), para o seguinte também notar que o relógio
 * voltou. Gravada no máximo a cada SEEN_SAVE_MS.
 */
export const AUTO_SEEN_KEY = 'autoSeen';
const SEEN_SAVE_MS = 20_000;
/** O relógio voltar mais do que isto (um acerto de hora é menor) acaba com o auto mode: senão ele duraria mais do que o usuário escolheu. */
export const CLOCK_BACK_MS = 60_000;

// O controle (service worker) --------------------------------------------------------------------
export interface AutoStore {
  get(key: string): Promise<unknown>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Um pedido do painel para mudar um nível. was: o nível que a tela mostrava (null: nenhum). */
export interface LevelChange {
  ref: ChatRef;
  was: unknown;
  level: unknown;
}

/** Só o handlePanelMessage chama o que muda algo. */
export interface AutoControl {
  /** Nunca lança: sem conseguir ler, tudo parado e nenhum nível que libera. */
  state(): Promise<AutoState>;
  /** Liga (ou recomeça a contar) por ms, um dos AUTO_MODE_CHOICES_MS. Recusado com tudo parado. */
  turnOn(ms: unknown): Promise<QueueResult<{ until: number }>>;
  turnOff(): Promise<QueueResult<{ off: true }>>;
  /** Para tudo o que sairia sem clique, também as de sempre permitir, e desliga o auto mode. */
  stopAll(): Promise<QueueResult<{ stopped: true }>>;
  /** Solta o parar tudo; o auto mode continua desligado. */
  release(): Promise<QueueResult<{ released: true }>>;
  setLevel(change: LevelChange): Promise<QueueResult<{ level: AutoLevel | null }>>;
  /** O usuário viu que a lista estava estragada: fica só o que se salvou dela. */
  acceptDamage(): Promise<QueueResult<{ accepted: true }>>;
}

const fail = (code: string, message: string): { ok: false; error: ProtocolError } => ({ ok: false, error: { code, message } });
const notSaved = (what: string) => fail(ErrorCode.INTERNAL, 'Não deu para guardar a mudança: ' + what);

export function createAutoControl(deps: {
  local: AutoStore; session: AutoStore; now?: () => number;
  /** Mudou, e já está guardado. */
  onChange?: () => void;
  /** Sessão 4.21: o usuário pediu agora para mudar algo (sem await antes): uma decisão que já começou não vale mais. */
  onAsk?: () => void;
}): AutoControl {
  const now = deps.now ?? Date.now;
  /** O parar e o desligar valem neste service worker mesmo que o storage não os guarde. */
  let held: { at: number } | undefined;
  let forcedOff = false;
  /** A hora mais nova que este service worker já viu, e a que está guardada (undefined: ainda não lida). */
  let seen = 0;
  let seenSaved: number | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn);
    chain = run.catch(() => {});
    return run;
  };
  const changed = <T>(value: T): { ok: true; value: T } => {
    deps.onChange?.();
    return { ok: true, value };
  };
  const readLevels = async (): Promise<Pick<AutoState, 'levels' | 'damaged'> | null> => {
    try {
      return parseLevels(await deps.local.get(AUTO_LEVELS_KEY));
    } catch {
      return null;
    }
  };
  const readStop = async (): Promise<{ at: number } | undefined> => {
    if (held) return held;
    try {
      return parseStop(await deps.local.get(AUTO_STOP_KEY));
    } catch {
      return { at: 0 };
    }
  };
  const readMode = async (): Promise<AutoMode | undefined> => {
    if (seenSaved === undefined) {
      const raw = await deps.session.get(AUTO_SEEN_KEY).catch(() => undefined);
      seenSaved = isTime(raw) ? raw : 0;
      seen = Math.max(seen, seenSaved);
    }
    const t = now();
    const back = t < seen - CLOCK_BACK_MS;
    seen = back ? t : Math.max(seen, t);
    if (forcedOff) return undefined;
    try {
      const mode = parseMode(await deps.session.get(AUTO_MODE_KEY));
      if (mode && !mode.ended && !back && seen - seenSaved >= SEEN_SAVE_MS) {
        seenSaved = seen;
        await deps.session.set({ [AUTO_SEEN_KEY]: seen }).catch(() => {});
      }
      if (!mode || mode.ended || (!back && modeState(mode, t) === 'on')) return mode;
      const over: AutoMode = { ...mode, ended: true };
      // Sem conseguir gravar, vale a próxima leitura.
      await deps.session.set({ [AUTO_MODE_KEY]: over }).catch(() => {});
      return over;
    } catch {
      return undefined;
    }
  };
  const dropMode = async (): Promise<boolean> => {
    forcedOff = true;
    try {
      await deps.session.remove(AUTO_MODE_KEY);
      return true;
    } catch {
      return false;
    }
  };
  const saveLevels = async (levels: LevelEntry[]): Promise<boolean> => {
    try {
      await deps.local.set({ [AUTO_LEVELS_KEY]: { v: 1, chats: levels } });
      return true;
    } catch {
      return false;
    }
  };

  return {
    state: () => serial(async () => {
      const [levels, stopped, mode] = await Promise.all([readLevels(), readStop(), readMode()]);
      return { ...(levels ?? { levels: [], damaged: true as const }), ...(mode ? { mode } : {}), ...(stopped ? { stopped } : {}) };
    }),

    turnOn: (ms) => serial(async () => {
      if (!(AUTO_MODE_CHOICES_MS as readonly unknown[]).includes(ms)) return fail(ErrorCode.BAD_REQUEST, 'Escolha um dos tempos do painel; o auto mode não mudou.');
      if (await readStop()) return fail(ErrorCode.BAD_REQUEST, 'Está tudo parado: libere antes de ligar o auto mode.');
      const since = now();
      const until = since + (ms as number);
      try {
        await deps.session.set({ [AUTO_MODE_KEY]: { kind: 'trust', since, until } satisfies AutoMode });
      } catch {
        return notSaved('o auto mode não foi ligado.');
      }
      forcedOff = false;
      seen = since;
      seenSaved = since;
      await deps.session.set({ [AUTO_SEEN_KEY]: since }).catch(() => {});
      return changed({ until });
    }),

    turnOff: () => {
      deps.onAsk?.();
      return serial(async () => {
        const done = await dropMode();
        const r = changed({ off: true as const });
        return done ? r : notSaved('o auto mode está desligado agora, mas isso pode não durar. Tente de novo.');
      });
    },

    stopAll: () => {
      // Antes de esperar a vez: nenhuma leitura pedida daqui em diante vê uma conversa liberada.
      held = { at: now() };
      deps.onAsk?.();
      return serial(async () => {
        held ??= { at: now() };
        let saved = true;
        try {
          await deps.local.set({ [AUTO_STOP_KEY]: held });
        } catch {
          saved = false;
        }
        const off = await dropMode();
        const r = changed({ stopped: true as const });
        return saved && off ? r : notSaved('está tudo parado agora, mas isso pode não durar. Tente de novo.');
      });
    },

    release: () => serial(async () => {
      // O parar pode não ter conseguido apagar o auto mode: soltar nunca o traz de volta.
      if (!(await dropMode())) return notSaved('continua tudo parado.');
      try {
        await deps.local.remove(AUTO_STOP_KEY);
      } catch {
        return notSaved('continua tudo parado.');
      }
      held = undefined;
      return changed({ released: true as const });
    }),

    setLevel: ({ ref, was, level }) => (deps.onAsk?.(), serial(async () => {
      if (level !== null && !LEVELS.includes(level)) return fail(ErrorCode.BAD_REQUEST, 'Nível inválido; nada mudou.');
      if ((level === 'allow' || level === 'trust') && !canRelease(ref)) return fail(ErrorCode.BAD_REQUEST, 'Esta conversa só aceita "Sempre pedir"; nada mudou.');
      const saved = await readLevels();
      if (!saved) return fail(ErrorCode.INTERNAL, 'Não deu para ler os níveis guardados; nada mudou.');
      if (saved.damaged) return fail(ErrorCode.BAD_REQUEST, 'Os níveis guardados estavam estragados: antes, confira o aviso no alto do painel. Nada mudou.');
      const kind = levelKind(ref);
      const key = levelKey({ kind, name: ref.name });
      const old = saved.levels.find((e) => levelKey(e) === key);
      if ((old?.level ?? null) !== was) return fail(ErrorCode.BAD_REQUEST, 'O nível desta conversa mudou; confira e escolha de novo.');
      const next = saved.levels.filter((e) => e !== old);
      if (level !== null) {
        const entry = parseLevel({ kind, name: ref.name, level, at: now() });
        if (!entry) return fail(ErrorCode.BAD_REQUEST, 'Não dá para guardar um nível para esta conversa; nada mudou.');
        if (next.length >= AUTO_LEVELS_MAX) return fail(ErrorCode.BAD_REQUEST, 'Já há ' + AUTO_LEVELS_MAX + ' conversas com nível: tire alguma antes. Nada mudou.');
        next.push(entry);
      }
      if (!(await saveLevels(next))) return notSaved('o nível continua como estava.');
      return changed({ level: level as AutoLevel | null });
    })),

    acceptDamage: () => serial(async () => {
      const saved = await readLevels();
      if (!saved) return fail(ErrorCode.INTERNAL, 'Não deu para ler os níveis guardados; tente de novo.');
      if (saved.damaged && !(await saveLevels(saved.levels))) return notSaved('tente de novo.');
      return changed({ accepted: true as const });
    }),
  };
}
