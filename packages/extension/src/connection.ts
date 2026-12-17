import {
  CLOSE_AUTH_FAILED, CLOSE_REPLACED, KEEPALIVE_INTERVAL_MS, PROTOCOL_VERSION, WS_PATH, parseBridgeMessage,
} from '@zap/shared';
import type { RequestMessage, ResponseMessage } from '@zap/shared';
import { backoffDelay } from './logic';

export type ConnectionState =
  | 'idle' | 'no_token' | 'connecting' | 'authenticating' | 'connected' | 'disconnected' | 'auth_failed' | 'replaced';
export interface ConnectionStatus {
  state: ConnectionState;
  attempt: number;
}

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
}

/** Mantém a conexão com a bridge: auth, keepalive e reconexão com backoff. */
export class Connection {
  private status: ConnectionStatus = { state: 'idle', attempt: 0 };
  private gen = 0;
  private socket: SocketLike | null = null;
  private retryTimer: unknown = null;
  private keepaliveTimer: unknown = null;
  private replacedAt: number | undefined;

  constructor(private readonly deps: ConnectionDeps) {}

  getStatus(): ConnectionStatus {
    return { ...this.status };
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
    if (this.keepaliveTimer !== null) this.deps.clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
    this.socket = null;
    this.replacedAt = this.deps.now();
    this.deps.saveReplacedAt?.(this.replacedAt);
    this.status = { state: 'replaced', attempt: 0 };
  }

  private scheduleRetry(gen: number, state: ConnectionState): void {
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
