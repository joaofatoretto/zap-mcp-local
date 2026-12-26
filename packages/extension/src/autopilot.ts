import {
  AUTO_EXPOSURE_MS, AUTO_MAX_WAIT_MS, AUTO_READ_FRESH_MS, chatNameKey, draftExposureSchema, foldChatName, suspectData,
} from '@zap/shared';
import type { DraftExposure, ProposeDraftResult } from '@zap/shared';
import { AUTO_SEND_LIVE, CLOCK_BACK_MS, chatRefOf, decideFor, levelFor } from './autosend';
import type { AutoReason, AutoState } from './autosend';
import type { AutoCap, AutoLog } from './autolog';
import { textsOf } from './drafts';
import type { DraftEntry, DraftQueue, QueueResult } from './drafts';
import type { Exposure, Listening } from './listening';
import type { SendEntry, SendQueue } from './sends';

/**
 * As travas do envio automático (sessão 4.21): decidem se um rascunho sai sem o clique do usuário. O autosend.ts diz o que ele escolheu; aqui entram as
 * condições, e cada uma só pode fazer uma coisa: pedir o clique. Quem envia é a fila de envios de sempre (sends.ts), que pergunta aqui ao pôr a
 * mensagem na fila, ao começar, antes de liberar o Enter e no último instante antes dele.
 * - Um rascunho só pode sair sem clique na hora em que é proposto. O que ficou esperando o clique, espera: mudar um nível, ligar o auto mode ou uma
 *   trava que abriu não solta nada que já estava no painel.
 * - Na dúvida, no erro ou sem alguma informação: o clique.
 * Módulo puro. Nenhum motivo sai daqui para o MCP nem para logs: só o painel os mostra.
 */

/** Por que uma mensagem pede o clique. Os do AutoReason que liberam nunca aparecem aqui. */
export type HoldReason =
  | Exclude<AutoReason, 'allow' | 'trust_on'>
  | AutoCap
  | 'not_live' | 'old_bridge' | 'offline' | 'restarted' | 'reaction' | 'doubt' | 'warning' | 'data' | 'maybe_data' | 'listening' | 'read' | 'unknown_read'
  | 'box' | 'order' | 'replaced' | 'lost' | 'halted' | 'queue_full' | 'late' | 'cancelled' | 'unread' | 'ambiguous' | 'not_found' | 'moved' | 'title' | 'no_answer' | 'error';

/**
 * chrome.storage.session: as conversas (sem maiúsculas nem acentos) que esperam o usuário sem ter rascunho no painel. No storage.local, só as que têm um
 * nível que libera (o nome delas já está lá): uma recarga ou o Chrome fechado não as soltam.
 */
export const AUTO_WAITING_KEY = 'autoWaiting';

/** O que as travas olham de um rascunho ou de um envio. */
export type AutoSubject = Pick<DraftEntry, 'id' | 'chat' | 'index' | 'text' | 'more' | 'newChat' | 'newNumber' | 'saveContact' | 'declinedContact' | 'reaction' | 'dataOrigins'> &
  Partial<Pick<DraftEntry, 'maybeSent' | 'error'>>;

export interface LockInput {
  subject: AutoSubject;
  state: AutoState;
  now: number;
  live: boolean;
  /** A bridge conectada; marks: ela marca o automático na auditoria. */
  bridge: { connected: boolean; marks: boolean };
  /** Os outros rascunhos e envios das filas (para as homônimas). */
  queue: readonly (DraftEntry | SendEntry)[];
  /** Algo que veio antes nesta conversa espera o usuário: um rascunho no painel, ou um envio que parou. */
  ahead: boolean;
  halted: boolean;
  /** O que o agente escuta ou leu além das conversas liberadas. */
  exposure: Exposure | null;
  /** O que o MCP disse que leu no banco local; undefined: ele não disse. */
  said: DraftExposure | undefined;
  /** O rascunho ainda pendente desta conversa que a proposta substituiu, ou outro que o agente tirou, esperava o clique. */
  replaced: boolean;
  /** O painel perdeu algo numa recarga, ou ainda o espera de volta, e o usuário não dispensou o aviso: não dá para saber o que vinha antes. */
  lost: boolean;
  cap: AutoCap | null;
}

/** Para a ordem dentro de uma conversa, um nome que só difere em maiúsculas ou acentos é a mesma: errar só faz esperar. */
export const sameThread = (a: { chat: string }, b: { chat: string }): boolean => foldChatName(a.chat) === foldChatName(b.chat);

/** As conversas que o usuário liberou (Sempre permitir ou Confiança), pelo nome exato: ler uma delas não expõe o agente a estranhos. */
export function trustedChat(state: Pick<AutoState, 'levels' | 'damaged'>): (chat: string) => boolean {
  return (chat) => ['allow', 'trust'].includes(levelFor({ kind: 'chat', name: chat }, state));
}

/**
 * null: sai sem clique. A ordem é a do que o usuário precisa saber primeiro: a escolha dele, o que a mensagem é, o que ela diz, o que o agente andou
 * lendo, a vez na conversa, os tetos.
 */
export function holdFor(i: LockInput): HoldReason | null {
  const d = i.subject;
  if (!i.live) return 'not_live';
  if (d.reaction) return 'reaction';
  const choice = decideFor(chatRefOf(d, i.queue), i.state, i.now);
  if (choice.click) return choice.reason as HoldReason;
  if (d.index !== undefined) return 'twin';
  if (d.saveContact !== undefined || d.declinedContact !== undefined) return 'new_number';
  if (d.maybeSent) return 'doubt';
  if (d.error) return 'warning';
  const data = suspectData(textsOf(d));
  if (data) return data === 'data' ? 'data' : 'maybe_data';
  // O MCP achou algum dado no texto, mesmo que daqui não se veja, ou não conseguiu conferir.
  if (d.dataOrigins) return 'data';
  if (choice.reason !== 'allow') {
    if (i.exposure) return i.exposure.how === 'listening' ? 'listening' : i.exposure.how === 'read' ? 'read' : 'unknown_read';
    if (!i.said) return 'unknown_read';
    const trusted = trustedChat(i.state);
    if (i.said.any || i.said.chats.some((c) => !trusted(c))) return 'read';
  }
  if (i.lost) return 'lost';
  if (i.replaced) return 'replaced';
  if (i.ahead) return 'order';
  if (i.halted) return 'halted';
  if (!i.bridge.connected) return 'offline';
  if (!i.bridge.marks) return 'old_bridge';
  return i.cap;
}

// O controle (service worker) --------------------------------------------------------------------

/** O que a fila de envios pergunta (sends.ts). Nada aqui lança. */
export interface AutoGuard {
  /** Um rascunho que acabou de ser proposto pode entrar na fila sem clique? null: pode. */
  consider(d: DraftEntry, sends: readonly SendEntry[], halted: boolean): Promise<HoldReason | null>;
  /**
   * Um envio sem clique ainda pode? null: pode. sends: a fila toda, na ordem em que entraram (é ela que diz quem veio antes, e não a hora: o relógio
   * pode voltar). counted: a mensagem da vez já foi contada (a última pergunta).
   */
  check(e: SendEntry, sends: readonly SendEntry[], o: { halted: boolean; counted?: boolean }): Promise<HoldReason | null>;
  /** Conta a mensagem da vez, antes de liberar o Enter. */
  count(e: SendEntry): Promise<HoldReason | null>;
  /** Como a mensagem contada terminou. */
  settle(id: string, state: 'sent' | 'unsure' | 'held'): Promise<void>;
  /** O usuário aprovou ou descartou algo desta conversa: ela não espera mais. */
  userActed(e: { chat: string }, clicked: boolean): void;
  /** A última mensagem da conversa que o agente leu há pouco: só depois dela a mensagem sai. */
  seen(chat: string): string | undefined;
  /** A mensagem saiu e apareceu: ela é a última agora. */
  sent(chat: string, lastId: string): void;
}

export interface Autopilot extends AutoGuard {
  /** Um pedido da bridge que não é passo do painel leu a conversa inteira até o fim: a última mensagem. */
  noteRead(chat: string, lastId: string): void;
  /** Guarda o que o MCP disse junto da proposta, e se ela substituiu um rascunho que esperava. */
  noteProposal(d: Pick<DraftEntry, 'id' | 'chat'>, o: { said: DraftExposure | undefined; replaced: boolean }): void;
  /** O agente (pela bridge) tirou um rascunho que esperava o clique: a conversa continua esperando. */
  noteDropped(d: { chat: string }): Promise<void>;
  /** As conversas que esperam sem rascunho no painel, para atravessar uma recarga da extensão com a fila (undefined: não deu para ler); e de volta. */
  waitingChats(): Promise<string[] | undefined>;
  adoptWaiting(raw: unknown): Promise<void>;
  /** Algo mudou agora (parar, desligar, um nível, uma escuta): uma decisão em andamento não vale mais. */
  touch(): void;
  epoch(): number;
}

const messagesOf = (e: { more?: string[] | undefined }): number => 1 + (e.more?.length ?? 0);

export function createAutopilot(deps: {
  auto: { state(): Promise<AutoState> };
  listening: Pick<Listening, 'exposure'>;
  log: Pick<AutoLog, 'room' | 'add' | 'settle' | 'clicked'>;
  drafts(): Promise<readonly DraftEntry[]>;
  /** As conversas que esperam o usuário mesmo sem rascunho no painel, para um service worker novo. */
  waiting?: { load(): Promise<unknown>; save(names: string[]): Promise<void> };
  bridge(): { connected: boolean; marks: boolean };
  /** O painel perdeu algo, ou espera algo de volta (queuekeeper.ts), e o usuário ainda não dispensou o aviso. */
  lost?(): Promise<boolean>;
  now?: () => number;
  live?: boolean;
}): Autopilot {
  const now = deps.now ?? Date.now;
  const live = deps.live ?? AUTO_SEND_LIVE;
  let changes = 0;
  /** Só na memória: um service worker novo não sabe de nenhuma destas, e pede o clique. */
  const proposals = new Map<string, { said: DraftExposure | undefined; replaced: boolean }>();
  /** Conversas (foldChatName) cujo rascunho que esperava o clique o agente tirou. undefined: ainda não lidas do storage. */
  let waiting: Set<string> | undefined;
  const isNames = (raw: unknown): raw is string[] => Array.isArray(raw) && raw.every((x) => typeof x === 'string');
  /** Lança se não der para ler: aí pede o clique. Estragada: esperam todas as que têm nível, até o usuário agir em cada uma. */
  async function waitingSet(): Promise<Set<string>> {
    if (waiting) return waiting;
    const raw = await deps.waiting?.load();
    const names = raw === undefined ? [] : isNames(raw) ? raw : (await deps.auto.state()).levels.map((l) => foldChatName(l.name));
    return (waiting ??= new Set(names));
  }
  /** Uma gravação de cada vez: a última é a que fica. */
  let saving: Promise<unknown> = Promise.resolve();
  async function changeWaiting(change: (s: Set<string>) => void): Promise<void> {
    try {
      const s = await waitingSet();
      change(s);
      await (saving = saving.catch(() => {}).then(() => deps.waiting?.save([...s])));
    } catch {
      // Sem ler, tudo pede o clique; sem gravar, vale neste service worker.
    }
  }
  const reads = new Map<string, { lastId: string; at: number }>();

  /** waits: o que veio antes, já filtrado. */
  async function decide(e: AutoSubject, queue: { drafts: readonly DraftEntry[]; sends: readonly SendEntry[]; earlier: readonly SendEntry[]; waits: readonly { chat: string }[] }, halted: boolean, messages: number): Promise<HoldReason | null> {
    const before = changes;
    try {
      const proposal = proposals.get(e.id);
      if (!proposal) return 'restarted';
      const state = await deps.auto.state();
      const exposure = await deps.listening.exposure(AUTO_EXPOSURE_MS, trustedChat(state));
      const ahead = queue.earlier.filter((x) => x.auto && x.status === 'approved');
      const count = (list: readonly SendEntry[]): number => list.reduce((n, x) => n + messagesOf(x), 0);
      const cap = await deps.log.room({ id: e.id, chat: e.chat, messages }, { chat: count(ahead.filter((x) => sameThread(x, e))), all: count(ahead) });
      const hold = holdFor({
        subject: e, state, now: now(), live, bridge: deps.bridge(), queue: [...queue.drafts, ...queue.sends], ahead: queue.waits.some((x) => sameThread(x, e)), halted, exposure,
        said: proposal.said, replaced: proposal.replaced || (await waitingSet()).has(foldChatName(e.chat)), lost: await deps.lost?.() ?? false, cap,
      });
      // Algo mudou no meio das leituras: decide de novo, com o que vale agora.
      return hold === null && changes !== before ? await decide(e, queue, halted, messages) : hold;
    } catch {
      return 'error';
    }
  }

  return {
    touch: () => void changes++,
    epoch: () => changes,

    noteProposal(d, o) {
      if (proposals.size > 200) proposals.delete(proposals.keys().next().value!);
      proposals.set(d.id, o);
    },
    waitingChats: () => waitingSet().then((s) => [...s], () => undefined),
    adoptWaiting: (raw) => changeWaiting((s) => isNames(raw) && raw.forEach((n) => s.add(n))),
    noteDropped: (d) => changeWaiting((s) => s.add(foldChatName(d.chat))),
    noteRead(chat, lastId) {
      if (reads.size > 500) reads.delete(reads.keys().next().value!);
      reads.set(chatNameKey(chat), { lastId, at: now() });
    },
    async consider(d, sends, halted) {
      try {
        // É a proposta mais nova: tudo o que já está no painel, ou parado na fila, veio antes.
        const drafts = (await deps.drafts()).filter((x) => x.id !== d.id);
        return await decide(d, { drafts, sends, earlier: sends, waits: [...drafts, ...sends.filter((x) => x.status === 'failed')] }, halted, messagesOf(d));
      } catch {
        return 'error';
      }
    },

    async check(e, sends, o) {
      const age = now() - e.approvedAt;
      if (e.sent === undefined && (age > AUTO_MAX_WAIT_MS || age < -CLOCK_BACK_MS)) return 'late';
      const earlier = sends.slice(0, Math.max(0, sends.findIndex((x) => x.id === e.id)));
      try {
        // Um rascunho no painel veio depois (o que já estava lá barrou a entrada), a não ser que tenha voltado desta fila: isso a própria fila vê.
        const drafts = await deps.drafts();
        const waits = [...drafts.filter((x) => x.createdAt <= e.createdAt), ...earlier.filter((x) => x.status === 'failed')];
        return await decide(e, { drafts, sends: sends.filter((x) => x.id !== e.id), earlier, waits }, o.halted, messagesOf(e) - (o.counted ? 1 : 0));
      } catch {
        return 'error';
      }
    },
    count: async (e) => ((await deps.log.add(e)) ? null : 'count_unreadable'),
    settle: (id, state) => deps.log.settle(id, state),
    userActed(e, clicked) {
      void changeWaiting((s) => s.delete(foldChatName(e.chat)));
      if (clicked) void deps.log.clicked(e.chat);
    },
    seen(chat) {
      const r = reads.get(chatNameKey(chat));
      return r && Math.abs(now() - r.at) <= AUTO_READ_FRESH_MS ? r.lastId : undefined;
    },
    sent(chat, lastId) {
      const r = reads.get(chatNameKey(chat));
      if (r) reads.set(chatNameKey(chat), { ...r, lastId });
    },
  };
}

/**
 * O propose_draft (sessão 4.21): põe o rascunho na fila do painel como sempre e, só nesta hora, vê se ele sai sem clique. A resposta diz só isto, sem o
 * motivo: quem induzisse o agente não aprende como escrever para passar, e a conversa que esperou o clique continua esperando com outro texto.
 */
export async function proposeDraft(
  d: { queue: Pick<DraftQueue, 'propose' | 'hold'>; sends: Pick<SendQueue, 'approveAuto'>; pilot: Pick<Autopilot, 'noteProposal'>; kick(): void }, params: unknown,
): Promise<QueueResult<ProposeDraftResult>> {
  const r = await d.queue.propose(params);
  if (!r.ok) return r;
  const { id, chat } = r.value;
  let hold: HoldReason | null = 'error';
  try {
    const said = draftExposureSchema.safeParse((params as { exposure?: unknown }).exposure);
    d.pilot.noteProposal({ id, chat }, { said: said.success ? said.data : undefined, replaced: r.value.replaced === true });
    hold = await d.sends.approveAuto(id);
  } catch {
    // Pede o clique.
  }
  if (hold === null) {
    d.kick();
    return { ok: true, value: { ...r.value, queued: Math.max(0, r.value.queued - 1), automatic: true } };
  }
  await d.queue.hold(id, hold).catch(() => {});
  return r;
}
