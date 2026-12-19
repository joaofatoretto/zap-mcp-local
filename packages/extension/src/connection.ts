import {
  CLOSE_AUTH_FAILED, CLOSE_REPLACED, KEEPALIVE_INTERVAL_MS, PROTOCOL_VERSION, WS_PATH, draftFlowOutcomeSchema, parseBridgeMessage,
} from '@zap/shared';
import type { DraftFlowOutcome, DraftPayload, RequestMessage, ResponseMessage } from '@zap/shared';
import { backoffDelay } from './logic';

export type ConnectionState =
  | 'idle' | 'no_token' | 'connecting' | 'authenticating' | 'connected' | 'disconnected' | 'auth_failed' | 'replaced';
export interface ConnectionStatus {
  state: ConnectionState;
  attempt: number;
}

/**
 * Prazo de segurança do aceite do painel: a bridge roda open_chat, quote_message, type_draft e talvez cancel_quote, cada um com o
 * seu prazo; passou disto sem resposta, desiste (sem saber como terminou).
 */
export const ACCEPT_TIMEOUT_MS = 150_000;

/**
 * Como terminou um accept_draft mandado à bridge. ok: a bridge respondeu com um outcome válido. Falha local: NOT_CONNECTED (nada
 * foi mandado), DISCONNECTED (a conexão caiu depois de mandar), TIMEOUT (passou do prazo) e INVALID_RESPONSE (outcome fora do
 * formato): nos três últimos não dá para saber como o fluxo terminou.
 */
export type AcceptReply =
  | { ok: true; outcome: DraftFlowOutcome }
  | { ok: false; code: 'NOT_CONNECTED' | 'DISCONNECTED' | 'TIMEOUT' | 'INVALID_RESPONSE' };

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
    const socket = this.socket;
    if (this.status.state !== 'connected' || !socket) return Promise.resolve({ ok: false, code: 'NOT_CONNECTED' });
    const id = this.deps.newId?.() ?? crypto.randomUUID();
    return new Promise<AcceptReply>((resolve) => {
      const settle = (reply: AcceptReply): void => {
        const p = this.pendingAccepts.get(id);
        if (!p) return;
        this.pendingAccepts.delete(id);
        this.deps.clearTimeout(p.timer);
        resolve(reply);
      };
      const timer = this.deps.setTimeout(() => settle({ ok: false, code: 'TIMEOUT' }), timeoutMs);
      this.pendingAccepts.set(id, { settle, timer });
      try {
        socket.send(JSON.stringify({ type: 'accept_draft', id, draft }));
      } catch {
        settle({ ok: false, code: 'NOT_CONNECTED' });
      }
    });
  }

  /** A conexão caiu ou foi trocada: os aceites em andamento nunca terão resposta. */
  private failPendingAccepts(): void {
    for (const p of [...this.pendingAccepts.values()]) p.settle({ ok: false, code: 'DISCONNECTED' });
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
        this.status = { state: 'connected', attempt: 0 };
        this.keepaliveTimer = this.deps.setInterval(() => {
          try { socket.send(JSON.stringify({ type: 'keepalive' })); } catch { /* o close cuida */ }
        }, KEEPALIVE_INTERVAL_MS);
      } else if (msg.type === 'accept_draft_result') {
        // Só a resposta de um aceite nosso em andamento; o outcome é conferido aqui (a bridge pode estar com defeito).
        const pending = this.pendingAccepts.get(msg.id);
        if (!pending) return;
        const outcome = draftFlowOutcomeSchema.safeParse(msg.outcome);
        pending.settle(outcome.success ? { ok: true, outcome: outcome.data } : { ok: false, code: 'INVALID_RESPONSE' });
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
