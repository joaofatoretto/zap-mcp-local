import { FOLLOW_JOIN_MS, WAIT_BATCH_MAX_MESSAGES, WAIT_BATCH_MAX_MS, WAIT_BEAT_MS, WAIT_MAX_OPEN, WAIT_QUIET_MS } from '@zap/shared';
import type { ChatWatchEvent, WaitResult, WaitStop, WaitedMessage, WatchBlind, WatchState } from '@zap/shared';

export interface WaitTiming {
  quietMs: number;
  maxMs: number;
  maxMessages: number;
  beatMs: number;
  maxOpen: number;
  /** Sessão 1.9: quanto um aviso pronto espera pelas sequências das outras conversas. */
  joinMs: number;
}
export const WAIT_TIMING: WaitTiming = {
  quietMs: WAIT_QUIET_MS, maxMs: WAIT_BATCH_MAX_MS, maxMessages: WAIT_BATCH_MAX_MESSAGES, beatMs: WAIT_BEAT_MS, maxOpen: WAIT_MAX_OPEN, joinMs: FOLLOW_JOIN_MS,
};

/** A sequência de uma conversa (puro: quem chama dá a hora). */
export class WaitBatch {
  private count = 0;
  private messages: WaitedMessage[] = [];
  /** A última contada tem o texto em messages (com um rascunho na caixa, a lista não o mostra). */
  private lastShown = false;
  private firstAt = 0;
  private lastAt = 0;
  /** Quando chegou ao máximo de mensagens. */
  private fullAt = Infinity;
  /** Sessão 1.9: podem ser mais que count. */
  atLeast = false;
  private already = false;
  private userReplied = false;
  private seen = false;
  private blind: WatchBlind | null = null;
  private state: WatchState | undefined;

  constructor(private readonly chat: string, private readonly deadlineAt: number, private readonly t: Pick<WaitTiming, 'quietMs' | 'maxMs' | 'maxMessages'>) {}

  /** Mensagens contadas até aqui. */
  get size(): number {
    return this.count;
  }

  /** Prévias guardadas. */
  get shown(): number {
    return this.messages.length;
  }

  /** Só o estado da linha anda (sessão 1.9: os avisos dela estão silenciados). */
  touch(state: WatchState): void {
    this.state = state;
  }

  /** Esquece a sequência e devolve quantas eram, e até onde ela foi contada (sessão 1.9). */
  drop(): { count: number; state: WatchState | undefined } {
    const n = this.count;
    this.count = 0;
    this.messages = [];
    this.lastShown = this.already = this.userReplied = false;
    this.fullAt = Infinity;
    this.atLeast = false;
    return { count: n, state: this.state };
  }

  /** Quando a sequência acaba, se nada mais chegar. */
  dueAt(): number {
    return this.count === 0 ? Infinity : Math.min(this.fullAt, this.firstAt + this.t.maxMs, this.lastAt + this.t.quietMs);
  }

  apply(event: ChatWatchEvent, now: number): void {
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
      if (event.atLeast) this.atLeast = true;
      if (event.message) this.messages.push(event.message);
      this.lastShown = event.message !== undefined;
      if (this.count >= this.t.maxMessages) this.fullAt = Math.min(this.fullAt, now);
      // Um aviso segurado pelo máximo por hora pode juntar mensagens por muito tempo.
      if (this.messages.length > this.t.maxMessages) this.messages.shift();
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
    return Math.min(this.deadlineAt, this.dueAt());
  }

  result(stop: WaitStop): WaitResult {
    const empty = this.count === 0;
    return {
      chat: this.chat, count: this.count, messages: [...this.messages], stop,
      ...(this.already ? { already: true as const } : {}),
      ...(this.userReplied ? { userReplied: true as const } : {}),
      ...(empty && !this.seen ? { neverSeen: true as const } : {}),
      ...(empty && this.blind !== null ? { blind: this.blind } : {}),
      ...(this.state === undefined ? {} : { state: this.state }),
    };
  }
}
