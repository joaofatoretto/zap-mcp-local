import { randomUUID } from 'node:crypto';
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
}

/** Uma chamada de tool do MCP: todos os RPCs dela levam o mesmo id (o limite de ritmo da bridge nunca corta um fluxo no meio). */
export interface CallScope {
  id: string;
  tool: string;
}

export class BridgeClient {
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
}
