import { randomUUID } from 'node:crypto';
import { CALL_END_PATH } from '@zap/shared';
import type { HealthResponse, RpcResponse } from '@zap/shared';
import { readToken } from '@zap/shared/node';

export class BridgeError extends Error {
  constructor(
    public readonly code: 'BRIDGE_DOWN' | 'NO_TOKEN' | 'BAD_REPLY',
    message: string,
  ) {
    super(message);
  }
}

export interface BridgeClientOptions {
  port: number;
  configDir: string;
  timeoutMs?: number;
  /** Prazo do aviso de fim de chamada (endCall; padrão CALL_END_TIMEOUT_MS). */
  endTimeoutMs?: number;
}

/** O aviso de fim de chamada nunca segura o resultado da tool por mais que isto. */
export const CALL_END_TIMEOUT_MS = 2_000;

/** Uma chamada de tool do MCP: todos os RPCs dela levam o mesmo id (o limite de ritmo da bridge nunca corta um fluxo no meio). */
export interface CallScope {
  id: string;
  tool: string;
}

export class BridgeClient {
  /** Este cliente já mandou algum RPC à bridge (só então o fim da chamada tem o que soltar). */
  private rpcSent = false;
  private endSent = false;

  constructor(
    private readonly opts: BridgeClientOptions,
    /** A chamada de tool a que este cliente pertence (veja forCall). */
    readonly call?: CallScope,
  ) {}

  /**
   * Um cliente para UMA chamada da tool: cada RPC dele manda os headers X-Zap-Call (um UUID novo por chamada, o mesmo em todos os
   * RPCs dela) e X-Zap-Tool (o nome da tool). A bridge conta o primeiro RPC como o começo de um fluxo e os seguintes como continuação.
   */
  forCall(tool: string): BridgeClient {
    return new BridgeClient(this.opts, { id: randomUUID(), tool });
  }

  private base(): string {
    return 'http://127.0.0.1:' + this.opts.port;
  }

  private async fetchJson(path: string, init: RequestInit): Promise<{ status: number; json: unknown }> {
    let res: Response;
    try {
      res = await fetch(this.base() + path, { ...init, signal: AbortSignal.timeout(this.opts.timeoutMs ?? 40_000) });
    } catch (err) {
      const name = (err as Error).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new BridgeError('BRIDGE_DOWN', 'A bridge não respondeu a tempo. Verifique se ela está no ar (rode pnpm build e depois pnpm bridge).');
      }
      throw new BridgeError('BRIDGE_DOWN', 'A bridge não está no ar: rode pnpm build e depois pnpm bridge na raiz do projeto Zap, e tente de novo.');
    }
    try {
      return { status: res.status, json: await res.json() };
    } catch {
      throw new BridgeError('BAD_REPLY', 'Resposta inesperada da bridge.');
    }
  }

  async health(): Promise<HealthResponse> {
    const { json } = await this.fetchJson('/health', { method: 'GET' });
    return json as HealthResponse;
  }

  async rpc(method: string, params?: unknown): Promise<RpcResponse> {
    const token = readToken(this.opts.configDir);
    if (!token) {
      throw new BridgeError('NO_TOKEN', 'Token não encontrado. Rode pnpm build e depois pnpm bridge uma vez para criá-lo e cole-o nas opções da extensão.');
    }
    this.rpcSent = true;
    const { json } = await this.fetchJson('/rpc', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        ...(this.call ? { 'X-Zap-Call': this.call.id, 'X-Zap-Tool': this.call.tool } : {}),
      },
      body: JSON.stringify({ method, ...(params === undefined ? {} : { params }) }),
    });
    const r = json as RpcResponse | null;
    if (!r || typeof r !== 'object' || typeof r.ok !== 'boolean') throw new BridgeError('BAD_REPLY', 'Resposta inesperada da bridge.');
    return r;
  }

  /**
   * Fim da chamada de tool (sessão 2.5): avisa a bridge (POST CALL_END_PATH com o mesmo X-Zap-Call) para ela soltar na hora a
   * reserva dos passos que a chamada não usou. Só manda se este cliente é de uma chamada (forCall) e já fez algum RPC, e uma vez só.
   * Nunca lança e nunca demora mais que endTimeoutMs: bridge fora do ar, token ausente ou resposta estranha são engolidos (a
   * bridge solta a reserva sozinha depois de 60 s parada).
   */
  async endCall(): Promise<void> {
    if (!this.call || !this.rpcSent || this.endSent) return;
    this.endSent = true;
    try {
      const token = readToken(this.opts.configDir);
      if (!token) return;
      const res = await fetch(this.base() + CALL_END_PATH, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'X-Zap-Call': this.call.id, 'X-Zap-Tool': this.call.tool },
        signal: AbortSignal.timeout(this.opts.endTimeoutMs ?? CALL_END_TIMEOUT_MS),
      });
      // Só para liberar a conexão; o conteúdo não importa.
      await res.arrayBuffer();
    } catch {
      // Sem a bridge, a reserva some sozinha (FLOW_IDLE_MS).
    }
  }
}
