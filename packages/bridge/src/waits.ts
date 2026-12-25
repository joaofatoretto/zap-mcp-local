import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import {
  ErrorCode, Method, WAIT_BATCH_MAX_MESSAGES, WAIT_BATCH_MAX_MS, WAIT_BEAT_MS, WAIT_MAX_OPEN, WAIT_QUIET_MS, watchStartResultSchema,
} from '@zap/shared';
import type { RpcResponse, WaitLine, WaitParams, WaitResult, WaitStop, WaitedMessage, WatchBlind, WatchEvent, WatchState } from '@zap/shared';

/**
 * Esperar a resposta de alguém (sessão 1.8). Cada espera é um pedido HTTP que fica aberto (WAIT_PATH) e uma observação na extensão com o mesmo
 * id: a extensão só conta o que viu, e aqui a sequência é juntada (WaitBatch), porque os timers de uma página escondida atrasam. O fim é sempre
 * um só (finish): o aviso, o prazo, uma queda ou a desistência de quem esperava; ele para a observação e escreve uma linha de auditoria. As
 * prévias só ficam na memória até lá, e nunca vão para o log.
 */
export interface WaitTiming {
  quietMs: number;
  maxMs: number;
  maxMessages: number;
  beatMs: number;
  maxOpen: number;
}
export const WAIT_TIMING: WaitTiming = {
  quietMs: WAIT_QUIET_MS, maxMs: WAIT_BATCH_MAX_MS, maxMessages: WAIT_BATCH_MAX_MESSAGES, beatMs: WAIT_BEAT_MS, maxOpen: WAIT_MAX_OPEN,
};

/** A sequência de uma conversa (puro: quem chama dá a hora). */
export class WaitBatch {
  private count = 0;
  private messages: WaitedMessage[] = [];
  /** A última contada tem o texto em messages (com um rascunho na caixa, a lista não o mostra). */
  private lastShown = false;
  private firstAt = 0;
  private lastAt = 0;
  private already = false;
  private userReplied = false;
  private seen = false;
  private blind: WatchBlind | null = null;
  private state: WatchState | undefined;

  constructor(private readonly chat: string, private readonly deadlineAt: number, private readonly t: Pick<WaitTiming, 'quietMs' | 'maxMs' | 'maxMessages'>) {}

  apply(event: Exclude<WatchEvent, { kind: 'end' }>, now: number): void {
    if (event.kind === 'view') {
      this.seen ||= event.seen;
      this.blind = event.blind;
      return;
    }
    this.state = event.state;
    if (event.kind === 'mine') {
      this.userReplied = this.count > 0;
    } else if (event.kind === 'changed') {
      // Só da sequência: a última já contada, com o texto de agora.
      if (this.count === 0) return;
      if (this.lastShown) this.messages.pop();
      this.messages.push(event.message);
      this.lastShown = true;
    } else {
      if (this.count === 0) this.firstAt = now;
      this.lastAt = now;
      this.count += event.count;
      this.userReplied = false;
      if (event.already) this.already = true;
      if (event.message) this.messages.push(event.message);
      this.lastShown = event.message !== undefined;
    }
  }

  /** O motivo para avisar agora, ou null. */
  due(now: number): WaitStop | null {
    if (this.count >= this.t.maxMessages) return 'max_messages';
    if (this.count > 0 && now >= this.firstAt + this.t.maxMs) return 'max_time';
    if (this.count > 0 && now >= this.lastAt + this.t.quietMs) return 'quiet';
    return now >= this.deadlineAt ? 'deadline' : null;
  }

  /** Quando olhar de novo, se nada chegar. */
  nextAt(): number {
    return this.count === 0 ? this.deadlineAt : Math.min(this.deadlineAt, this.firstAt + this.t.maxMs, this.lastAt + this.t.quietMs);
  }

  result(stop: WaitStop): WaitResult {
    const empty = this.count === 0;
    return {
      chat: this.chat, count: this.count, messages: this.messages.slice(-this.t.maxMessages), stop,
      ...(this.already ? { already: true as const } : {}),
      ...(this.userReplied ? { userReplied: true as const } : {}),
      ...(empty && !this.seen ? { neverSeen: true as const } : {}),
      ...(empty && this.blind !== null ? { blind: this.blind } : {}),
      ...(this.state === undefined ? {} : { state: this.state }),
    };
  }
}

export interface WaitDeps {
  /** Manda um pedido à extensão conectada agora (com o prazo de sempre). */
  call(method: string, params: unknown): Promise<RpcResponse>;
  /** Uma linha do log de auditoria: só a conversa e como acabou. */
  record(startedAt: number, chat: string, response: RpcResponse): void;
  timing: WaitTiming;
}

interface OpenWait {
  batch: WaitBatch;
  finish(response: RpcResponse, stopWatch?: boolean): void;
  /** Olha se já dá para avisar e arma o próximo timer. */
  poke(): void;
}

const fail = (code: string, message: string): RpcResponse => ({ ok: false, error: { code, message } });

/** O status HTTP de uma recusa de antes de começar. */
const statusOf = (code: string): number =>
  code === ErrorCode.EXTENSION_NOT_CONNECTED || code === ErrorCode.EXTENSION_DISCONNECTED ? 503 : code === ErrorCode.TIMEOUT ? 504 : code === ErrorCode.BUSY ? 409 : 200;

export class Waits {
  private readonly waits = new Map<string, OpenWait>();

  constructor(private readonly deps: WaitDeps) {}

  get size(): number {
    return this.waits.size;
  }

  /** Abre a espera: a resposta HTTP só acaba no fim dela. */
  async open(res: http.ServerResponse, params: WaitParams): Promise<void> {
    const { timing } = this.deps;
    const startedAt = Date.now();
    const id = randomUUID();
    const batch = new WaitBatch(params.chat, startedAt + params.timeoutMs, timing);
    let streaming = false;
    let ended = false;
    let timer: NodeJS.Timeout | undefined;
    let beat: NodeJS.Timeout | undefined;
    const write = (line: WaitLine): void => void res.write(JSON.stringify(line) + '\n');
    const finish: OpenWait['finish'] = (response, stopWatch = true) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearInterval(beat);
      this.waits.delete(id);
      if (stopWatch) void this.deps.call(Method.watch_stop, { id });
      if (!res.destroyed && !res.writableEnded) {
        if (streaming) {
          write({ t: 'end', response: response as Extract<WaitLine, { t: 'end' }>['response'] });
          res.end();
        } else {
          const body = JSON.stringify(response);
          res.writeHead(response.ok ? 200 : statusOf(response.error.code), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(body);
        }
      }
      this.deps.record(startedAt, params.chat, response);
    };
    const poke = (): void => {
      if (ended || !streaming) return;
      const now = Date.now();
      const stop = batch.due(now);
      if (stop !== null) return finish({ ok: true, result: batch.result(stop) });
      clearTimeout(timer);
      timer = setTimeout(poke, Math.max(1, batch.nextAt() - now));
    };
    if (this.waits.size >= timing.maxOpen) {
      return finish(fail(ErrorCode.BUSY, 'Já há ' + timing.maxOpen + ' esperas abertas; nada começou. Espere uma acabar ou cancele uma.'), false);
    }
    // Na lista antes do pedido: a extensão já conta o que viu antes de responder a ele.
    this.waits.set(id, { batch, finish, poke });
    // Quem esperava fechou a conexão (cancelou, ou o MCP saiu).
    res.on('close', () => finish(fail(ErrorCode.WAIT_CANCELLED, 'Quem esperava desistiu.')));
    const started = await this.deps.call(Method.watch_start, { id, name: params.chat, askedAt: params.askedAt, ...(params.after === undefined ? {} : { after: params.after }) });
    if (ended) {
      // Acabou enquanto a extensão começava: o watch_stop de antes pode ter chegado cedo demais.
      void this.deps.call(Method.watch_stop, { id });
      return;
    }
    if (!started.ok) return finish(started);
    streaming = true;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    const found = watchStartResultSchema.safeParse(started.result);
    write({ t: 'started', mounted: found.success && found.data.mounted });
    beat = setInterval(() => write({ t: 'beat' }), timing.beatMs);
    poke();
  }

  /** Um evento da extensão. O de uma espera que não existe mais só manda parar a observação. */
  event(id: string, event: WatchEvent): void {
    const wait = this.waits.get(id);
    if (!wait) {
      if (event.kind !== 'end') void this.deps.call(Method.watch_stop, { id });
      return;
    }
    if (event.kind === 'end') {
      wait.finish(event.reason === 'ambiguous'
        ? fail(ErrorCode.CHAT_AMBIGUOUS, 'Apareceu outra conversa com o mesmo nome na lista: não dá para saber qual delas respondeu, e a espera acabou.')
        : fail(ErrorCode.WAIT_INTERRUPTED, 'A página do WhatsApp fechou, recarregou ou foi descartada pelo Chrome no meio da espera, e ela acabou.'), false);
      return;
    }
    wait.batch.apply(event, Date.now());
    wait.poke();
  }

  /** A extensão se foi, ou a bridge vai parar: todas acabam agora. */
  endAll(code: string, message: string): void {
    for (const w of [...this.waits.values()]) w.finish(fail(code, message), false);
  }
}
