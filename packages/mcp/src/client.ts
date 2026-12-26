import { randomUUID } from 'node:crypto';
import { CALL_END_PATH, ErrorCode, WAIT_PATH, waitLineSchema } from '@zap/shared';
import type { FollowParams, FollowResult, HealthResponse, RpcResponse, WaitParams, WaitResult } from '@zap/shared';
import { readToken } from '@zap/shared/node';

export class BridgeError extends Error {
  constructor(
    public readonly code: 'BRIDGE_DOWN' | 'NO_TOKEN' | 'BAD_REPLY' | 'BRIDGE_START_FAILED' | 'PORT_IN_USE' | 'OTHER_TOKEN' | 'BRIDGE_TOO_OLD',
    message: string,
    /** A conexão foi recusada: o pedido nem saiu daqui. */
    public readonly refused = false,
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
  /**
   * Quem deixa a bridge no ar (sessão 0.7, BridgeSupervisor; só o index.ts, e o chrome-main.ts com a subida desligada, o passam). Sem ele, o cliente só fala com a bridge que
   * houver, e nenhum teste sobe uma.
   */
  supervisor?: BridgeKeeper;
}

/** O que o cliente usa do BridgeSupervisor (bridgeup.ts). */
export interface BridgeKeeper {
  ensure(): Promise<unknown>;
  takeNotice(always?: boolean): string | undefined;
}

/** O aviso de fim de chamada nunca segura o resultado da tool por mais que isto. */
export const CALL_END_TIMEOUT_MS = 2_000;

/** Como uma espera (wait) acabou. */
export type WaitReply<R = WaitResult> = { ok: true; result: R } | { ok: false; error: { code: string; message: string } };

/** O que quem espera fica sabendo no caminho. */
export interface WaitHooks {
  /** Aborta quando quem chamou desistiu: a bridge vê a conexão fechar e para a observação. */
  signal?: AbortSignal | undefined;
  /** A observação começou; mounted: a conversa está entre as linhas desenhadas da lista; missing (follow): as posições das que não estão. */
  onStart?: (mounted: boolean, missing: readonly number[]) => void;
  /** A cada linha de vida da bridge. */
  onBeat?: () => void;
}
/** Sem nenhuma linha da bridge por este tempo, ela não está mais lá (ela escreve uma a cada WAIT_BEAT_MS). */
export const WAIT_SILENCE_MS = 90_000;
const WAIT_LOST: Extract<WaitReply, { ok: false }> = { ok: false, error: { code: ErrorCode.WAIT_INTERRUPTED, message: 'A bridge do Zap parou de responder no meio da espera, e ela acabou.' } };

/** Uma chamada de tool do MCP: todos os RPCs dela levam o mesmo id (o limite de ritmo da bridge nunca corta um fluxo no meio). */
export interface CallScope {
  id: string;
  tool: string;
}

export class BridgeClient {
  /** Este cliente já mandou algum RPC à bridge (só então o fim da chamada tem o que soltar). */
  private rpcSent = false;
  private endSent = false;
  private ready: Promise<unknown> | undefined;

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

  /**
   * Antes do primeiro pedido deste cliente (o começo de uma chamada de tool, nunca o meio de um fluxo): deixa a bridge no ar. Rejeita
   * com BridgeError quando não há bridge do Zap com que falar, e aí nem o token nem o pedido são mandados.
   */
  private up(): Promise<unknown> {
    return (this.ready ??= this.opts.supervisor?.ensure() ?? Promise.resolve());
  }

  /** O aviso sobre a bridge para acompanhar o resultado da chamada (nenhum, sem supervisor ou sem ter falado com ela). */
  bridgeNotice(always = false): string | undefined {
    return this.ready === undefined ? undefined : this.opts.supervisor?.takeNotice(always);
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
      throw new BridgeError('BRIDGE_DOWN', 'A bridge não está no ar: rode pnpm build e depois pnpm bridge na raiz do projeto Zap, e tente de novo.',
        (err as { cause?: { code?: unknown } }).cause?.code === 'ECONNREFUSED');
    }
    try {
      return { status: res.status, json: await res.json() };
    } catch {
      throw new BridgeError('BAD_REPLY', 'Resposta inesperada da bridge.');
    }
  }

  async health(): Promise<HealthResponse> {
    await this.up();
    const { json } = await this.fetchJson('/health', { method: 'GET' });
    return json as HealthResponse;
  }

  async rpc(method: string, params?: unknown): Promise<RpcResponse> {
    await this.up();
    const token = readToken(this.opts.configDir);
    if (!token) {
      throw new BridgeError('NO_TOKEN', 'Token não encontrado. Rode pnpm build e depois pnpm bridge uma vez para criá-lo e cole-o nas opções da extensão.');
    }
    const first = !this.rpcSent;
    this.rpcSent = true;
    const send = () => this.fetchJson('/rpc', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        ...(this.call ? { 'X-Zap-Call': this.call.id, 'X-Zap-Tool': this.call.tool } : {}),
      },
      body: JSON.stringify({ method, ...(params === undefined ? {} : { params }) }),
    });
    const { json } = await send().catch(async (err: unknown) => {
      // A bridge saiu (outra sessão a reiniciou) entre a conferência e o primeiro pedido da chamada, que nem foi mandado: de novo, uma vez.
      if (!first || !this.opts.supervisor || !(err instanceof BridgeError && err.refused)) throw err;
      this.ready = undefined;
      await this.up();
      return send();
    });
    const r = json as RpcResponse | null;
    if (!r || typeof r !== 'object' || typeof r.ok !== 'boolean') throw new BridgeError('BAD_REPLY', 'Resposta inesperada da bridge.');
    return r;
  }

  /**
   * Espera a próxima mensagem de uma conversa (sessão 1.8): um pedido que fica aberto até a resposta, o prazo ou uma queda. Não passa pelo
   * /rpc: não conta no limite de ritmo nem ocupa as outras tools. Só rejeita com BridgeError (a espera nem começou).
   */
  wait(params: WaitParams, hooks: WaitHooks = {}): Promise<WaitReply> {
    return this.openWait<WaitResult>(params, hooks);
  }

  /** O mesmo para várias conversas ou qualquer mensagem (sessão 1.9): acaba no próximo aviso. */
  follow(params: FollowParams, hooks: WaitHooks = {}): Promise<WaitReply<FollowResult>> {
    return this.openWait<FollowResult>(params, hooks);
  }

  private async openWait<R extends WaitResult | FollowResult>(params: WaitParams | FollowParams, hooks: WaitHooks): Promise<WaitReply<R>> {
    await this.up();
    const token = readToken(this.opts.configDir);
    if (!token) throw new BridgeError('NO_TOKEN', 'Token não encontrado. Rode pnpm build e depois pnpm bridge uma vez para criá-lo e cole-o nas opções da extensão.');
    const silent = new AbortController();
    let timer = setTimeout(() => silent.abort(), WAIT_SILENCE_MS);
    try {
      let res: Response;
      try {
        res = await fetch(this.base() + WAIT_PATH, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
          signal: AbortSignal.any([silent.signal, ...(hooks.signal ? [hooks.signal] : [])]),
        });
      } catch {
        if (hooks.signal?.aborted) return WAIT_LOST;
        throw new BridgeError('BRIDGE_DOWN', 'A bridge não está no ar: rode pnpm build e depois pnpm bridge na raiz do projeto Zap, e tente de novo.');
      }
      if (!res.headers.get('content-type')?.startsWith('application/x-ndjson') || !res.body) {
        // Recusada antes de começar.
        const r = await res.json().catch(() => null) as RpcResponse | null;
        if (r?.ok === false && typeof r.error?.code === 'string') return r;
        throw new BridgeError('BAD_REPLY', 'Resposta inesperada da bridge.');
      }
      let rest = '';
      const decoder = new TextDecoder();
      try {
        for await (const chunk of res.body) {
          clearTimeout(timer);
          timer = setTimeout(() => silent.abort(), WAIT_SILENCE_MS);
          rest += decoder.decode(chunk, { stream: true });
          const lines = rest.split('\n');
          rest = lines.pop()!;
          for (const raw of lines) {
            const line = waitLineSchema.safeParse(JSON.parse(raw));
            if (!line.success) continue;
            if (line.data.t === 'end') return line.data.response as WaitReply<R>;
            if (line.data.t === 'started') hooks.onStart?.(line.data.mounted, line.data.missing ?? []);
            else hooks.onBeat?.();
          }
        }
      } catch {
        // A conexão caiu, ficou calada ou foi abortada.
      }
      return WAIT_LOST;
    } finally {
      clearTimeout(timer);
      silent.abort();
    }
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
