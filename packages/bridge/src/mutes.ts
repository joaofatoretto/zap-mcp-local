// Avisos silenciados (sessão 1.9): o agente pausa os avisos de uma conversa que manda mensagens demais. Só no Zap: nada muda no WhatsApp. Mora na
// bridge porque todos os MCPs passam por ela, e num arquivo (modo 600) porque ela reinicia a cada build. Uma conversa silenciada continua
// sendo observada por quem a acompanha: só a contagem anda, nunca o texto.
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MUTES_MAX, chatNameKey, watchStateSchema } from '@zap/shared';
import type { ChatState, ChatWatchEvent, MutedChat, WatchState } from '@zap/shared';

/** Tem nomes de conversas, como o audit.log: nunca vai para o repositório. */
export const MUTES_FILE = 'mutes.json';
/** Uma que acabou com mensagens de que ninguém foi avisado fica guardada até este tempo. */
export const MUTE_ENDED_KEEP_MS = 24 * 60 * 60_000;

interface Mute {
  chat: string;
  until: number;
  count: number;
  /** O último estado contado: a próxima espera parte dele, e nada conta duas vezes. */
  state?: WatchState | undefined;
}

export interface EndedMute {
  chat: string;
  count: number;
  /** Quando acabou. */
  at: number;
}

function parse(raw: unknown): Mute[] {
  const list = (raw as { mutes?: unknown } | null)?.mutes;
  if (!Array.isArray(list)) return [];
  return list.flatMap((v: Partial<Mute> | null) => {
    if (typeof v?.chat !== 'string' || v.chat === '' || !Number.isFinite(v.until) || !Number.isSafeInteger(v.count) || v.count! < 0) return [];
    const state = watchStateSchema.safeParse(v.state);
    return [{ chat: v.chat.slice(0, 200), until: v.until!, count: v.count!, ...(state.success ? { state: state.data } : {}) }];
  }).slice(0, MUTES_MAX);
}

export class Mutes {
  private readonly list = new Map<string, Mute>();
  private dirty = false;

  constructor(private readonly dir: string, private readonly log: (msg: string) => void = () => {}) {
    try {
      for (const m of parse(JSON.parse(readFileSync(join(dir, MUTES_FILE), 'utf8')))) this.list.set(chatNameKey(m.chat), m);
    } catch {
      // Sem arquivo, ou ilegível: nada silenciado.
    }
  }

  isMuted(chat: string, now: number): boolean {
    return (this.list.get(chatNameKey(chat))?.until ?? 0) > now;
  }

  /** Silencia até until (outra vez: vale o prazo novo, e a contagem segue); false se já há demais. */
  set(chat: string, until: number, now: number): boolean {
    this.sweep(now);
    const key = chatNameKey(chat);
    const m = this.list.get(key);
    if (!m && this.list.size >= MUTES_MAX) return false;
    this.list.set(key, { count: 0, ...m, chat, until });
    this.dirty = true;
    this.save();
    return true;
  }

  /** Tira (desfeita, ou já contada a alguém) e devolve quantas chegaram e até onde foi contado; null se não havia. */
  take(chat: string): { count: number; state?: WatchState | undefined } | null {
    const key = chatNameKey(chat);
    const m = this.list.get(key);
    if (!m) return null;
    this.list.delete(key);
    this.dirty = true;
    this.save();
    return { count: m.count, state: m.state };
  }

  /** Mensagens que já estavam juntas quando ela foi silenciada, e o estado da linha então. */
  add(chat: string, n: number, state: WatchState | undefined): void {
    const m = this.list.get(chatNameKey(chat));
    if (!m) return;
    m.count += n;
    if (state) m.state = state;
    this.dirty = true;
  }

  /** O estado da linha de uma silenciada, sem mensagem nova (o usuário a leu, por exemplo). */
  refresh(chat: string, state: WatchState, now: number): void {
    const m = this.list.get(chatNameKey(chat));
    if (!m || m.until <= now) return;
    m.state = state;
    this.dirty = true;
  }

  /** Um evento de uma silenciada. Duas esperas que veem a mesma conversa contam a mesma mensagem uma vez. */
  apply(chat: string, event: ChatWatchEvent): void {
    const m = this.list.get(chatNameKey(chat));
    if (!m || event.kind === 'view') return;
    const { state } = event;
    if (event.kind === 'message') {
      const last = m.state;
      const same = last !== undefined && last.count === state.count && last.time === state.time && last.key === state.key && last.mine === state.mine;
      m.count += same ? 0 : last !== undefined && state.count > last.count ? Math.min(event.count, state.count - last.count) : event.count;
    }
    m.state = state;
    this.dirty = true;
  }

  /** O estado de onde a próxima espera dessa conversa parte. */
  stateOf(chat: string): WatchState | undefined {
    return this.list.get(chatNameKey(chat))?.state;
  }

  states(): ChatState[] {
    return [...this.list.values()].flatMap(({ chat, state }) => (state ? [{ chat, state }] : []));
  }

  active(now: number): MutedChat[] {
    this.sweep(now);
    return [...this.list.values()].filter((m) => m.until > now).map(({ chat, until, count }) => ({ chat, until, count }));
  }

  /** As que acabaram sozinhas com mensagens de que ninguém foi avisado ainda. */
  ended(now: number): EndedMute[] {
    this.sweep(now);
    return [...this.list.values()].filter((m) => m.until <= now).map(({ chat, count, until }) => ({ chat, count, at: until }));
  }

  /** Quando acaba a próxima. */
  nextEnd(now: number): number {
    return Math.min(Infinity, ...[...this.list.values()].map((m) => m.until).filter((t) => t > now));
  }

  private sweep(now: number): void {
    for (const [key, m] of this.list) {
      if (m.until > now || (m.count > 0 && m.until > now - MUTE_ENDED_KEEP_MS)) continue;
      this.list.delete(key);
      this.dirty = true;
    }
  }

  /** Grava de uma vez (temporário e rename), se algo mudou. Uma falha só perde a memória num reinício. */
  save(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const path = join(this.dir, MUTES_FILE);
    const tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp';
    try {
      writeFileSync(tmp, JSON.stringify({ mutes: [...this.list.values()] }) + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(tmp, path);
    } catch {
      rmSync(tmp, { force: true });
      this.log('não deu para guardar os avisos silenciados');
    }
  }
}
