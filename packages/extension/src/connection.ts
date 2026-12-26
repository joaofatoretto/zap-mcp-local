import {
  CLOSE_AUTH_FAILED, CLOSE_REPLACED, KEEPALIVE_INTERVAL_MS, PROTOCOL_VERSION, SEND_TIMEOUT_MS, WS_PATH, acceptRemarkSchema, draftFlowOutcomeSchema,
  parseBridgeMessage, sendFlowOutcomeSchema,
} from '@zap/shared';
import type { AcceptRemark, DraftFlowOutcome, DraftPayload, RequestMessage, ResponseMessage, SendFlowOutcome, WatchEvent } from '@zap/shared';
import { backoffDelay } from './logic';
import type { TypingEnd } from './typingend';

export type ConnectionState =
  | 'idle' | 'no_token' | 'connecting' | 'authenticating' | 'connected' | 'disconnected' | 'auth_failed' | 'replaced';
export interface ConnectionStatus {
  state: ConnectionState;
  attempt: number;
}

/**
 * Prazo de segurança do aceite do painel: a bridge roda open_chat, quote_message, type_draft, talvez cancel_quote e, na conversa já
 * aberta com a linha não lida, a remarcação conferida (até 4 mark_unread com 3 s entre eles; sessão 2.5), cada passo com o seu prazo
 * (até 30 s): 8 × 30 s + 9 s, com folga. Passou disto sem resposta, desiste (sem saber como terminou).
 */
export const ACCEPT_TIMEOUT_MS = 270_000;

/**
 * Como terminou um accept_draft mandado à bridge. ok: a bridge respondeu com um outcome válido (remark: como terminou a remarcação
 * no fim, quando a conversa estava marcada como não lida; um remark fora do formato é ignorado). Falha local: NOT_CONNECTED (nada
 * foi mandado), DISCONNECTED (a conexão caiu depois de mandar), TIMEOUT (passou do prazo) e INVALID_RESPONSE (outcome fora do
 * formato): nos três últimos não dá para saber como o fluxo terminou.
 */
export type AcceptReply =
  | { ok: true; outcome: DraftFlowOutcome; remark?: AcceptRemark; typing?: TypingEnd }
  | { ok: false; code: 'NOT_CONNECTED' | 'DISCONNECTED' | 'TIMEOUT' | 'INVALID_RESPONSE'; typing?: TypingEnd };

/**
 * Como terminou um send_approved mandado à bridge (sessão 4.1), com os mesmos códigos locais do AcceptReply. Só NOT_CONNECTED
 * garante que nada foi mandado; nos outros, não dá para saber se a mensagem saiu, a não ser com typing (typingend.ts, sessão 4.10): o
 * bilhete foi fechado sem uso, então o Enter não foi apertado, e typing diz o que sobrou na caixa.
 */
export type SendReply =
  | { ok: true; outcome: SendFlowOutcome; typing?: TypingEnd; /** Sessão 4.11: o Enter foi recusado e o texto que o Zap digitou saiu da caixa. */ boxCleared?: true }
  | { ok: false; code: 'NOT_CONNECTED' | 'DISCONNECTED' | 'TIMEOUT' | 'INVALID_RESPONSE'; typing?: TypingEnd };

/** Sessão 4.10: a bridge guardou (keep_queue) ou devolveu (take_queue; sem blob, ela não o tem mais) a fila selada do painel. */
export type QueueReply = { ok: true; blob?: string } | { ok: false; code: 'NOT_CONNECTED' | 'DISCONNECTED' | 'TIMEOUT' };
/** Prazo de cada um dos dois pedidos: a bridge só guarda ou devolve um texto da memória. */
export const QUEUE_TIMEOUT_MS = 5_000;

/** Depois de ser substituída por outra instância, não reconecta sozinha por este tempo. */
export const REPLACED_COOLDOWN_MS = 5 * 60_000;

export interface SocketLike {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  onerror: (() => void) | null;
}

export interface ConnectionDeps {
  getConfig(): Promise<{ token?: string; port: number }>;
  createSocket(url: string): SocketLike;
  handleRequest(req: RequestMessage): Promise<ResponseMessage>;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(h: unknown): void;
  /** Persistência do instante da substituição (o service worker pode morrer e acordar). */
  loadReplacedAt?(): Promise<number | undefined>;
  saveReplacedAt?(at: number | undefined): void;
  /** Chamado a cada mudança do status (o service worker publica no storage.session para o painel). */
  onStatus?(status: ConnectionStatus): void;
  /** id de cada accept_draft (um novo por aceite, para uma resposta atrasada nunca casar com outro aceite). */
  newId?(): string;
}

/** Mantém a conexão com a bridge: auth, keepalive e reconexão com backoff. */
export class Connection {
  private gen = 0;
  private socket: SocketLike | null = null;
  private retryTimer: unknown = null;
  private keepaliveTimer: unknown = null;
  private replacedAt: number | undefined;
  /** accept_draft mandados esperando o accept_draft_result, pelo id da mensagem. */
  private readonly pendingAccepts = new Map<string, { settle(reply: AcceptReply): void; timer: unknown }>();
  /** send_approved mandados esperando o send_approved_result, pelo id da mensagem. */
  private readonly pendingSends = new Map<string, { settle(reply: SendReply): void; timer: unknown }>();
  /** keep_queue e take_queue esperando a resposta (sessão 4.10). */
  private readonly pendingQueue = new Map<string, { settle(reply: QueueReply): void; timer: unknown }>();
  /** A bridge desta conexão sabe guardar a fila (auth_ok com keepsQueue). */
  private keepsQueue = false;
  /** A bridge desta conexão marca na auditoria o envio sem clique (sessão 4.21). */
  private marksAuto = false;
  private _status: ConnectionStatus = { state: 'idle', attempt: 0 };

  constructor(private readonly deps: ConnectionDeps) {}

  private get status(): ConnectionStatus {
    return this._status;
  }

  /** Toda troca de status passa por aqui, para o painel saber (só quando muda de fato). */
  private set status(next: ConnectionStatus) {
    const prev = this._status;
    this._status = next;
    if (prev.state !== next.state || prev.attempt !== next.attempt) {
      try {
        this.deps.onStatus?.({ ...next });
      } catch {
        // Publicar o status nunca derruba a conexão.
      }
    }
  }

  getStatus(): ConnectionStatus {
    return { ...this.status };
  }

  /**
   * Manda o rascunho aceito no painel à bridge ({type:'accept_draft'}) pela conexão atual e espera o accept_draft_result com o mesmo
   * id. Sem conexão, falha na hora (nada foi mandado); se a conexão cair no meio ou o prazo passar, falha sem saber como terminou.
   */
  sendAcceptDraft(draft: DraftPayload, timeoutMs: number = ACCEPT_TIMEOUT_MS): Promise<AcceptReply> {
    return this.startFlow(this.pendingAccepts, timeoutMs, (id) => ({ type: 'accept_draft', id, draft }));
  }

  /**
   * Manda um envio aprovado no painel à bridge ({type:'send_approved'}, sessão 4.1) com o bilhete de uso único e espera o
   * send_approved_result com o mesmo id. Como o sendAcceptDraft: sem conexão falha na hora (nada foi mandado); queda ou prazo, sem
   * saber como terminou. O bilhete e o texto só vão pelo socket, nunca para log. automatic (sessão 4.21): saiu sem clique; só para a auditoria.
   */
  sendApproved(ticket: string, draft: DraftPayload, timeoutMs: number = SEND_TIMEOUT_MS, automatic?: true): Promise<SendReply> {
    return this.startFlow(this.pendingSends, timeoutMs, (id) => ({ type: 'send_approved', id, ticket, draft, ...(automatic ? { automatic } : {}) }));
  }

  /** Conta à bridge o que uma observação viu (sessão 1.8). Sem conexão, nada: a espera já acabou por lá. */
  sendWatchEvent(id: string, event: WatchEvent): void {
    if (this.status.state !== 'connected' || !this.socket) return;
    try {
      this.socket.send(JSON.stringify({ type: 'watch_event', id, event }));
    } catch { /* o close cuida */ }
  }

  /** Conectada a uma bridge que guarda a fila do painel durante uma recarga (sessão 4.10). */
  canKeepQueue(): boolean {
    return this.status.state === 'connected' && this.keepsQueue;
  }

  /** Sessão 4.21: conectada a uma bridge que marca na auditoria o envio sem clique. */
  marksAutomatic(): boolean {
    return this.status.state === 'connected' && this.marksAuto;
  }

  /** Deixa a fila selada com a bridge (nunca com uma que não diz que sabe guardá-la: ela fecharia a conexão). */
  keepQueue(ref: string, blob: string): Promise<QueueReply> {
    if (!this.canKeepQueue()) return Promise.resolve({ ok: false, code: 'NOT_CONNECTED' });
    return this.startFlow(this.pendingQueue, QUEUE_TIMEOUT_MS, (id) => ({ type: 'keep_queue', id, ref, blob }));
  }

  /** Pede de volta a fila selada; a bridge a entrega uma vez só. */
  takeQueue(ref: string): Promise<QueueReply> {
    if (!this.canKeepQueue()) return Promise.resolve({ ok: false, code: 'NOT_CONNECTED' });
    return this.startFlow(this.pendingQueue, QUEUE_TIMEOUT_MS, (id) => ({ type: 'take_queue', id, ref }));
  }

  /** Um fluxo do painel pela conexão atual: um id novo, o prazo e a espera da resposta com o mesmo id. */
  private startFlow<R extends { ok: boolean }>(
    pending: Map<string, { settle(reply: R | { ok: false; code: 'NOT_CONNECTED' | 'TIMEOUT' }): void; timer: unknown }>,
    timeoutMs: number,
    message: (id: string) => unknown,
  ): Promise<R | { ok: false; code: 'NOT_CONNECTED' | 'TIMEOUT' }> {
    type Reply = R | { ok: false; code: 'NOT_CONNECTED' | 'TIMEOUT' };
    const socket = this.socket;
    if (this.status.state !== 'connected' || !socket) return Promise.resolve({ ok: false, code: 'NOT_CONNECTED' });
    const id = this.deps.newId?.() ?? crypto.randomUUID();
    return new Promise<Reply>((resolve) => {
      const settle = (reply: Reply): void => {
        const p = pending.get(id);
        if (!p) return;
        pending.delete(id);
        this.deps.clearTimeout(p.timer);
        resolve(reply);
      };
      const timer = this.deps.setTimeout(() => settle({ ok: false, code: 'TIMEOUT' }), timeoutMs);
      pending.set(id, { settle, timer });
      try {
        socket.send(JSON.stringify(message(id)));
      } catch {
        settle({ ok: false, code: 'NOT_CONNECTED' });
      }
    });
  }

  /** A conexão caiu ou foi trocada: os aceites e envios em andamento nunca terão resposta. */
  private failPendingAccepts(): void {
    for (const p of [...this.pendingAccepts.values()]) p.settle({ ok: false, code: 'DISCONNECTED' });
    for (const p of [...this.pendingSends.values()]) p.settle({ ok: false, code: 'DISCONNECTED' });
    for (const p of [...this.pendingQueue.values()]) p.settle({ ok: false, code: 'DISCONNECTED' });
  }

  /** (Re)inicia agora, descartando conexão, espera e quarentena anteriores. */
  restart(): void {
    this.teardown();
    this.replacedAt = undefined;
    this.deps.saveReplacedAt?.(undefined);
    this.status = { state: 'connecting', attempt: 0 };
    void this.connect(this.gen);
  }

  /** Não faz nada se já está conectada ou conectando, ou se está na quarentena de 5 min após substituição. */
  async ensureConnected(): Promise<void> {
    const s = this.status.state;
    if (s === 'connected' || s === 'connecting' || s === 'authenticating') return;
    let at = this.replacedAt;
    if (at === undefined && s === 'idle') at = await this.deps.loadReplacedAt?.();
    if (at !== undefined && this.deps.now() - at < REPLACED_COOLDOWN_MS) {
      this.replacedAt = at;
      if (s !== 'replaced') this.status = { state: 'replaced', attempt: 0 };
      return;
    }
    const now = this.status.state;
    if (now === 'connected' || now === 'connecting' || now === 'authenticating') return; // corrida
    this.restart();
  }

  private teardown(): void {
    this.gen++;
    this.failPendingAccepts();
    if (this.retryTimer !== null) this.deps.clearTimeout(this.retryTimer);
    if (this.keepaliveTimer !== null) this.deps.clearInterval(this.keepaliveTimer);
    this.retryTimer = this.keepaliveTimer = null;
    const s = this.socket;
    this.socket = null;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      try { s.close(); } catch { /* já fechado */ }
    }
  }

  private async connect(gen: number): Promise<void> {
    let cfg: { token?: string; port: number };
    try {
      cfg = await this.deps.getConfig();
    } catch {
      if (gen === this.gen) this.scheduleRetry(gen, 'disconnected');
      return;
    }
    if (gen !== this.gen) return;
    if (!cfg.token) {
      this.status = { state: 'no_token', attempt: 0 };
      return;
    }
    this.status = { state: 'connecting', attempt: this.status.attempt };
    let socket: SocketLike;
    try {
      socket = this.deps.createSocket('ws://127.0.0.1:' + cfg.port + WS_PATH);
    } catch {
      this.scheduleRetry(gen, 'disconnected');
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (gen !== this.gen) return;
      this.status = { ...this.status, state: 'authenticating' };
      socket.send(JSON.stringify({ type: 'auth', token: cfg.token, version: PROTOCOL_VERSION }));
    };
    socket.onmessage = (ev) => {
      if (gen !== this.gen) return;
      const parsed = parseBridgeMessage(typeof ev.data === 'string' ? ev.data : '');
      if (!parsed.success) return;
      const msg = parsed.data;
      if (msg.type === 'auth_ok') {
        this.keepsQueue = msg.keepsQueue === true;
        this.marksAuto = msg.marksAutomatic === true;
        this.status = { state: 'connected', attempt: 0 };
        this.keepaliveTimer = this.deps.setInterval(() => {
          try { socket.send(JSON.stringify({ type: 'keepalive' })); } catch { /* o close cuida */ }
        }, KEEPALIVE_INTERVAL_MS);
      } else if (msg.type === 'accept_draft_result') {
        // Só a resposta de um aceite nosso em andamento; o outcome é conferido aqui (a bridge pode estar com defeito).
        const pending = this.pendingAccepts.get(msg.id);
        if (!pending) return;
        const outcome = draftFlowOutcomeSchema.safeParse(msg.outcome);
        // O remark é só informativo (o rascunho já está na caixa): fora do formato, é ignorado em vez de invalidar o aceite.
        const remark = msg.remark === undefined ? undefined : acceptRemarkSchema.safeParse(msg.remark);
        pending.settle(outcome.success
          ? { ok: true, outcome: outcome.data, ...(remark?.success ? { remark: remark.data } : {}) }
          : { ok: false, code: 'INVALID_RESPONSE' });
      } else if (msg.type === 'send_approved_result') {
        // Só a resposta de um envio nosso em andamento, conferida aqui.
        const pending = this.pendingSends.get(msg.id);
        if (!pending) return;
        const outcome = sendFlowOutcomeSchema.safeParse(msg.outcome);
        pending.settle(outcome.success ? { ok: true, outcome: outcome.data } : { ok: false, code: 'INVALID_RESPONSE' });
      } else if (msg.type === 'keep_queue_result') {
        this.pendingQueue.get(msg.id)?.settle({ ok: true });
      } else if (msg.type === 'take_queue_result') {
        this.pendingQueue.get(msg.id)?.settle({ ok: true, ...(msg.blob === undefined ? {} : { blob: msg.blob }) });
      } else if (this.status.state === 'connected') {
        void this.deps.handleRequest(msg).then((res) => {
          if (gen === this.gen) socket.send(JSON.stringify(res));
        });
      }
    };
    socket.onerror = () => {};
    socket.onclose = (ev) => {
      if (gen !== this.gen) return;
      if (ev.code === CLOSE_REPLACED) this.enterReplaced();
      else this.scheduleRetry(gen, ev.code === CLOSE_AUTH_FAILED ? 'auth_failed' : 'disconnected');
    };
  }

  private enterReplaced(): void {
    this.failPendingAccepts();
    if (this.keepaliveTimer !== null) this.deps.clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
    this.socket = null;
    this.replacedAt = this.deps.now();
    this.deps.saveReplacedAt?.(this.replacedAt);
    this.status = { state: 'replaced', attempt: 0 };
  }

  private scheduleRetry(gen: number, state: ConnectionState): void {
    this.failPendingAccepts();
    if (this.keepaliveTimer !== null) this.deps.clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
    this.socket = null;
    const delay = backoffDelay(this.status.attempt);
    this.status = { state, attempt: this.status.attempt + 1 };
    this.retryTimer = this.deps.setTimeout(() => {
      if (gen === this.gen) void this.connect(gen);
    }, delay);
  }
}
