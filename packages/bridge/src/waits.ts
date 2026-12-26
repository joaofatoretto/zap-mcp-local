import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import { ErrorCode, FOLLOW_STATES_MAX, Method, chatNameKey, maskPhoneLike, watchListStartResultSchema, watchStartResultSchema } from '@zap/shared';
import type {
  ChatState, FollowParams, FollowResult, MuteParams, MuteResult, RpcResponse, WaitLine, WaitParams, WaitResult, WatchEvent, WatchState, WatchListStartParams, WatchStartParams,
} from '@zap/shared';
import { WaitBatch } from './batch';
import type { WaitTiming } from './batch';
import { FollowBatch } from './follow';
import type { EndedMute, Mutes } from './mutes';

export { WAIT_TIMING, WaitBatch } from './batch';
export type { WaitTiming } from './batch';

/**
 * Esperar a resposta de alguém (sessão 1.8) e acompanhar várias conversas ou qualquer mensagem (sessão 1.9). Cada espera é um pedido HTTP que
 * fica aberto (WAIT_PATH) e uma observação na extensão com o mesmo id: a extensão só conta o que viu, e aqui a sequência é juntada (WaitBatch,
 * FollowBatch), porque os timers de uma página escondida atrasam. O fim é sempre um só (finish): o aviso, o prazo, uma queda ou a desistência de
 * quem esperava; ele para a observação e escreve uma linha de auditoria. As prévias só ficam na memória até lá, e nunca vão para o log.
 */
interface Gather {
  /** O que a observação contou. */
  apply(event: Exclude<WatchEvent, { kind: 'end' }>, now: number): void;
  /** O motivo para avisar agora, ou null. */
  due(now: number): string | null;
  nextAt(now: number): number;
  result(stop: string, now: number): WaitResult | FollowResult;
  /** Os avisos desta conversa acabaram de ser silenciados: quantas mensagens dela estavam juntas, e até onde foi contado. */
  drop(chat: string): { count: number; state: WatchState | undefined };
  /** O silêncio de uma conversa acabou, e outra espera contou primeiro. */
  absorb(m: EndedMute): void;
}

/** A espera de uma conversa só (sessão 1.8), com o silêncio da sessão 1.9 por cima. */
class OneChat implements Gather {
  private readonly batch: WaitBatch;
  private absorbed = 0;

  constructor(private readonly chat: string, private readonly deadlineAt: number, timing: WaitTiming, private readonly mutes: Mutes) {
    this.batch = new WaitBatch(chat, deadlineAt, timing);
  }

  private missed(now: number): number {
    const key = chatNameKey(this.chat);
    return this.absorbed + (this.mutes.ended(now).find((m) => chatNameKey(m.chat) === key)?.count ?? 0);
  }

  absorb(m: EndedMute): void {
    if (chatNameKey(m.chat) === chatNameKey(this.chat)) this.absorbed += m.count;
  }

  apply(event: Exclude<WatchEvent, { kind: 'end' }>, now: number): void {
    if (event.kind === 'list') return;
    if (event.kind === 'view' || !this.mutes.isMuted(this.chat, now)) return this.batch.apply(event, now);
    this.mutes.apply(this.chat, event);
    this.batch.touch(event.state);
  }

  due(now: number) {
    // O silêncio acabou com mensagens: avisa já.
    return this.missed(now) > 0 ? 'quiet' : this.batch.due(now);
  }

  nextAt(now: number): number {
    return Math.min(this.batch.nextAt(), this.mutes.nextEnd(now));
  }

  result(stop: string, now: number): WaitResult {
    const missed = this.missed(now);
    const state = missed > this.absorbed ? this.mutes.take(this.chat)?.state : undefined;
    const key = chatNameKey(this.chat);
    const muted = this.mutes.active(now).find((m) => chatNameKey(m.chat) === key);
    const r = this.batch.result(stop as WaitResult['stop']);
    return { ...(state ? { state } : {}), ...r, count: r.count + missed, ...(muted ? { muted: { until: muted.until, count: muted.count } } : {}) };
  }

  drop(chat: string) {
    if (chatNameKey(chat) !== chatNameKey(this.chat)) return { count: 0, state: undefined };
    const { count, state } = this.batch.drop();
    const absorbed = this.absorbed;
    this.absorbed = 0;
    return { count: count + absorbed, state };
  }
}

export interface WaitDeps {
  /** Manda um pedido à extensão conectada agora (com o prazo de sempre). */
  call(method: string, params: unknown): Promise<RpcResponse>;
  /** Uma linha do log de auditoria: só a conversa (as nomeadas, ao acompanhar) e como acabou. */
  record(startedAt: number, method: string, chat: string | undefined, response: RpcResponse): void;
  mutes: Mutes;
  timing: WaitTiming;
}

interface OpenWait {
  batch: Gather;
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

  /** O pedido de quem espera, como a extensão e o log o veem. */
  private plan(id: string, params: WaitParams | FollowParams, startedAt: number): { batch: Gather; method: string; start: WatchStartParams | WatchListStartParams; label: string | undefined } {
    const { timing, mutes } = this.deps;
    const deadlineAt = startedAt + params.timeoutMs;
    if ('chat' in params) {
      const { chat, askedAt } = params;
      const after = mutes.stateOf(chat) ?? params.after;
      return { batch: new OneChat(chat, deadlineAt, timing, mutes), method: Method.watch_start, start: { id, name: chat, askedAt, ...(after === undefined ? {} : { after }) }, label: chat };
    }
    // De uma silenciada, o que já foi contado aqui não conta de novo.
    const after = new Map<string, ChatState>(params.after.map((a) => [chatNameKey(a.chat), a]));
    for (const m of mutes.states()) after.set(chatNameKey(m.chat), m);
    return {
      batch: new FollowBatch(params, deadlineAt, timing, mutes), method: Method.watch_list_start,
      start: { id, names: params.chats, any: params.any, askedAt: params.askedAt, after: [...after.values()].slice(-FOLLOW_STATES_MAX) },
      label: params.chats.length === 0 ? undefined : params.chats.map(maskPhoneLike).join(', '),
    };
  }

  /** Abre a espera: a resposta HTTP só acaba no fim dela. */
  async open(res: http.ServerResponse, params: WaitParams | FollowParams): Promise<void> {
    const { timing, mutes } = this.deps;
    const startedAt = Date.now();
    const id = randomUUID();
    const { batch, method, start, label } = this.plan(id, params, startedAt);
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
      mutes.save();
      this.deps.record(startedAt, method, label, response);
    };
    const poke = (): void => {
      if (ended || !streaming) return;
      const now = Date.now();
      const stop = batch.due(now);
      if (stop !== null) {
        const before = mutes.ended(now);
        const result = batch.result(stop, now);
        const left = new Set(mutes.ended(now).map((m) => chatNameKey(m.chat)));
        finish({ ok: true, result });
        // O fim de um silêncio contado aqui sai da lista: quem mais espera por essa conversa (noutro MCP) também conta.
        const others = [...this.waits.values()];
        for (const m of before) if (!left.has(chatNameKey(m.chat))) for (const w of others) w.batch.absorb(m);
        for (const w of others) w.poke();
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(poke, Math.max(1, batch.nextAt(now) - now));
    };
    if (this.waits.size >= timing.maxOpen) {
      return finish(fail(ErrorCode.BUSY, 'Já há ' + timing.maxOpen + ' esperas abertas; nada começou. Espere uma acabar ou cancele uma.'), false);
    }
    if ('chat' in params && mutes.isMuted(params.chat, startedAt)) {
      return finish(fail(ErrorCode.NOTICES_MUTED, 'Os avisos desta conversa estão silenciados no Zap; nada ficou esperando.'), false);
    }
    // Na lista antes do pedido: a extensão já conta o que viu antes de responder a ele.
    this.waits.set(id, { batch, finish, poke });
    // Quem esperava fechou a conexão (cancelou, ou o MCP saiu).
    res.on('close', () => finish(fail(ErrorCode.WAIT_CANCELLED, 'Quem esperava desistiu.')));
    const started = await this.deps.call(method, start);
    if (ended) {
      // Acabou enquanto a extensão começava: o watch_stop de antes pode ter chegado cedo demais.
      void this.deps.call(Method.watch_stop, { id });
      return;
    }
    if (!started.ok) return finish(started);
    streaming = true;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    const one = watchStartResultSchema.safeParse(started.result);
    const list = watchListStartResultSchema.safeParse(started.result);
    write(list.success ? { t: 'started', mounted: list.data.missing.length === 0, missing: list.data.missing } : { t: 'started', mounted: one.success && one.data.mounted });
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

  /** mute_notices (sessão 1.9): silencia, desfaz ou só lista. As esperas abertas ficam sabendo na hora. */
  mute({ chat, minutes }: MuteParams): RpcResponse {
    const { mutes } = this.deps;
    const now = Date.now();
    let ended: MuteResult['ended'] = [];
    if (chat === undefined) {
      ended = mutes.ended(now).map(({ chat: name }) => ({ chat: name, count: 0, ...mutes.take(name) }));
    } else if (minutes === 0) {
      const taken = mutes.take(chat);
      if (taken !== null) ended = [{ chat, ...taken }];
    } else {
      if (!mutes.set(chat, now + minutes! * 60_000, now)) return fail(ErrorCode.BUSY, 'Já há conversas demais silenciadas no Zap; nada mudou.');
      // Duas esperas que juntavam a mesma conversa viram as mesmas mensagens: vale a que viu mais.
      const [most] = [...this.waits.values()].map((w) => w.batch.drop(chat)).sort((a, b) => b.count - a.count);
      if (most) mutes.add(chat, most.count, most.state);
      mutes.save();
    }
    for (const w of [...this.waits.values()]) w.poke();
    return { ok: true, result: { muted: mutes.active(now), ended } satisfies MuteResult };
  }

  /** A extensão se foi, ou a bridge vai parar: todas acabam agora. */
  endAll(code: string, message: string): void {
    for (const w of [...this.waits.values()]) w.finish(fail(code, message), false);
  }
}
