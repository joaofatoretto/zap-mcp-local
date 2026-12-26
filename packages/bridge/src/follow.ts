import {
  FOLLOW_NOTICE_CHATS, FOLLOW_NOTICE_MESSAGES, FOLLOW_STATES_MAX, chatNameKey,
} from '@zap/shared';
import type { ChatState, FollowParams, FollowResult, FollowedChat, ListWatchEvent, Notice, WatchBlind } from '@zap/shared';
import type { EndedMute, Mutes } from './mutes';
import { WaitBatch } from './batch';
import type { WaitTiming } from './batch';

const HOUR_MS = 60 * 60_000;

/** Quando abre uma vaga entre estes avisos, com este máximo por hora (0: há vaga). */
const freeAt = (list: readonly Notice[], max: number): number => (list.length >= max ? list[list.length - max]!.at + HOUR_MS : 0);

interface Followed {
  name: string;
  named: boolean;
  batch: WaitBatch;
  /** Quando apareceu outra com o mesmo nome. */
  ambiguousAt: number | null;
}
/** Uma conversa que já dá para avisar, e desde quando. */
interface Ready {
  key: string;
  at: number;
}

/**
 * O aviso de quem acompanha várias conversas ou qualquer mensagem (sessão 1.9; puro: quem chama dá a hora). Cada conversa junta a sua sequência
 * (WaitBatch). Sai um aviso só para todas: quando as que estão chegando acabam, ou joinMs depois da primeira que acabou, com o que houver das
 * outras (stop more). Cada aviso acorda o agente, então há um máximo por hora; nenhuma conversa sozinha, nem todas as não nomeadas juntas, gasta
 * mais da metade dele, e o último quarto da parte de quem não foi nomeado é de quem ainda não causou nenhum: quem manda sem parar não esconde as
 * outras. O que passa do máximo fica junto e sai no próximo aviso ou no prazo.
 */
export class FollowBatch {
  private readonly chats = new Map<string, Followed>();
  private readonly states = new Map<string, ChatState>();
  private blind: WatchBlind | null = null;
  /** Silêncios que acabaram e outra espera contou primeiro: esta também conta. */
  private readonly absorbed = new Map<string, EndedMute>();
  private readonly named: ReadonlySet<string>;

  constructor(private readonly p: FollowParams, private readonly deadlineAt: number, private readonly t: WaitTiming, private readonly mutes: Mutes) {
    this.named = new Set(p.chats.map(chatNameKey));
    for (const name of p.chats) this.chat(name);
  }

  private chat(name: string): Followed {
    const key = chatNameKey(name);
    let c = this.chats.get(key);
    if (!c) this.chats.set(key, c = { name, named: this.named.has(key), batch: new WaitBatch(name, Infinity, this.t), ambiguousAt: null });
    return c;
  }

  apply(event: ListWatchEvent, now: number): void {
    for (const { chat, event: e } of event.changes) {
      const c = this.chat(chat);
      if (e.kind === 'ambiguous') c.ambiguousAt = now;
      else if (this.mutes.isMuted(chat, now)) this.mutes.apply(chat, e);
      else c.batch.apply(e, now);
    }
    for (const s of event.states) {
      const key = chatNameKey(s.chat);
      this.states.delete(key);
      this.states.set(key, s);
      if (!s.out) this.mutes.refresh(s.chat, s.state, now);
    }
    this.blind = event.blind;
  }

  /** Silenciada agora: o que já estava junto passa a contar lá. */
  drop(chat: string) {
    const key = chatNameKey(chat);
    const dropped = this.chats.get(key)?.batch.drop();
    const absorbed = this.absorbed.get(key)?.count ?? 0;
    this.absorbed.delete(key);
    const seen = this.states.get(key);
    return { count: (dropped?.count ?? 0) + absorbed, state: seen && !seen.out ? seen.state : dropped?.state };
  }

  absorb(m: EndedMute): void {
    if (!this.covers(m)) return;
    const key = chatNameKey(m.chat);
    const had = this.absorbed.get(key);
    this.absorbed.set(key, had ? { ...had, count: had.count + m.count } : m);
  }

  private covers(m: EndedMute): boolean {
    return this.p.any || this.named.has(chatNameKey(m.chat));
  }

  /** A partir de quando esta conversa pode causar um aviso, com os avisos já dados. */
  private allowedAt(key: string, notices: readonly Notice[]): number {
    const { perHour, any, chats } = this.p;
    let at = freeAt(notices, perHour);
    if (any || chats.length > 1) {
      const mine = notices.filter((n) => n.by.some((c) => chatNameKey(c) === key));
      at = Math.max(at, freeAt(mine, Math.max(1, Math.ceil(perHour / 2))));
      // O fim do máximo é de quem ainda não causou nenhum: alguns insistentes não calam os outros por uma hora. Não vale contra uma nomeada com any.
      if (!any || !this.named.has(key)) {
        const { list, max, spare } = this.pool(notices);
        at = Math.max(at, freeAt(list, max));
        if (mine.length > 0) at = Math.max(at, Math.min(mine.at(-1)!.at + HOUR_MS, freeAt(list, max - spare)));
      }
    }
    return at;
  }

  /** Os avisos que dividem o mesmo máximo: com any, os das não nomeadas (a metade, se há nomeadas); só com nomeadas, todos. */
  private pool(notices: readonly Notice[]): { list: readonly Notice[]; max: number; spare: number } {
    const { perHour, any, chats } = this.p;
    const split = any && chats.length > 0;
    const max = split ? Math.max(1, Math.ceil(perHour / 2)) : perHour;
    return { list: split ? notices.filter((n) => !n.by.some((c) => this.named.has(chatNameKey(c)))) : notices, max, spare: Math.floor(max / 4) };
  }

  /** As silenciadas daqui que acabaram com mensagens. */
  private ended(now: number): EndedMute[] {
    return this.mutes.ended(now).filter((m) => this.covers(m));
  }

  /** Quando cada conversa com algo a contar pode causar um aviso (no futuro, ou já). */
  private readyTimes(now: number): (Ready & { held: boolean })[] {
    const dues = new Map<string, number>();
    for (const [key, c] of this.chats) {
      if (c.ambiguousAt !== null && c.named) dues.set(key, c.ambiguousAt);
      else if (c.batch.size > 0 && !this.mutes.isMuted(c.name, now)) dues.set(key, c.batch.dueAt());
    }
    for (const m of [...this.ended(now), ...this.absorbed.values()]) {
      const key = chatNameKey(m.chat);
      dues.set(key, Math.min(m.at, dues.get(key) ?? Infinity));
    }
    return [...dues].map(([key, due]) => {
      const allowed = this.allowedAt(key, this.p.notices);
      return { key, at: Math.max(due, allowed), held: allowed > due };
    });
  }

  due(now: number): FollowResult['stop'] | null {
    if (now >= this.deadlineAt) return 'deadline';
    return now >= this.fireAt(now) ? 'notice' : null;
  }

  private fireAt(now: number): number {
    const all = this.readyTimes(now);
    const ready = all.filter((r) => r.at <= now);
    // Nada pronto: a primeira que ficar. Com alguma, espera as que ainda estão chegando, mas não as que o máximo por hora segura.
    if (ready.length === 0) return Math.min(Infinity, ...all.map((r) => r.at));
    const open = all.filter((r) => r.at > now && !r.held).map((r) => r.at);
    return open.length === 0 ? now : Math.min(Math.max(...open), Math.min(...ready.map((r) => r.at)) + this.t.joinMs);
  }

  nextAt(now: number): number {
    return Math.min(this.deadlineAt, this.fireAt(now), this.mutes.nextEnd(now));
  }

  /** O aviso. As silenciadas que acabaram saem da lista delas aqui: já foram contadas. */
  result(stop: FollowResult['stop'], now: number): FollowResult {
    const by = this.readyTimes(now).filter((r) => r.at <= now).map((r) => r.key);
    const whileMuted = new Map<string, number>();
    for (const m of this.absorbed.values()) {
      this.chat(m.chat);
      whileMuted.set(chatNameKey(m.chat), m.count);
    }
    for (const m of this.ended(now)) {
      this.chat(m.chat);
      const key = chatNameKey(m.chat);
      whileMuted.set(key, (whileMuted.get(key) ?? 0) + m.count);
      const state = this.mutes.take(m.chat)?.state;
      if (state && !this.states.has(key)) this.states.set(key, { chat: m.chat, state });
    }
    const notices: Notice[] = by.length === 0 ? this.p.notices : [...this.p.notices, { at: now, by: by.map((k) => this.chats.get(k)!.name) }];
    const told = [...this.chats].filter(([key, c]) => whileMuted.has(key) || (c.batch.size > 0 && !this.mutes.isMuted(c.name, now)));
    // As nomeadas e as que causaram o aviso primeiro: o que não couber é das outras.
    const rank = ([key, c]: [string, Followed]): number => (c.named ? 0 : by.includes(key) ? 1 : 2);
    told.sort((a, b) => rank(a) - rank(b));
    const shown = told.slice(0, FOLLOW_NOTICE_CHATS);
    const rest = told.slice(FOLLOW_NOTICE_CHATS);
    // Uma prévia de cada por vez, das mais novas: quem mandou muitas não tira o lugar das outras.
    const quota = new Map(shown.map(([key]) => [key, 0]));
    let left = FOLLOW_NOTICE_MESSAGES;
    for (let more = true; more && left > 0;) {
      more = false;
      for (const [key, c] of shown) {
        if (left === 0 || quota.get(key)! >= c.batch.shown) continue;
        quota.set(key, quota.get(key)! + 1);
        left--;
        more = true;
      }
    }
    const nextAt = freeAt(notices, this.p.perHour);
    const { list, max, spare } = this.pool(notices);
    const othersAt = list === notices ? 0 : freeAt(list, max);
    const repeatAt = (this.p.any || this.p.chats.length > 1) && spare > 0 ? freeAt(list, max - spare) : 0;
    const count = (key: string, c: Followed): number => c.batch.size + (whileMuted.get(key) ?? 0);
    const chats = shown.map(([key, c]): FollowedChat => {
      const r = c.batch.result('quiet');
      const due = c.batch.due(now);
      const heldUntil = this.allowedAt(key, notices);
      const n = quota.get(key)!;
      const missed = whileMuted.get(key) ?? 0;
      return {
        chat: c.name, named: c.named, count: count(key, c), ...(c.batch.atLeast ? { atLeast: true as const } : {}), messages: n === 0 ? [] : r.messages.slice(-n),
        stop: due === null || due === 'deadline' ? (c.batch.size === 0 ? 'quiet' : 'more') : due,
        ...(r.already ? { already: true as const } : {}),
        ...(r.userReplied ? { userReplied: true as const } : {}),
        ...(missed > 0 ? { whileMuted: missed } : {}),
        ...(heldUntil > Math.max(now, nextAt, othersAt, repeatAt) ? { heldUntil } : {}),
      };
    });
    const ambiguous = [...this.chats.values()].filter((c) => c.ambiguousAt !== null).map((c) => c.name).slice(0, FOLLOW_NOTICE_CHATS);
    const neverSeen = stop === 'deadline' ? this.p.chats.filter((name) => !this.states.has(chatNameKey(name))) : [];
    const muted = this.mutes.active(now).slice(0, FOLLOW_NOTICE_CHATS);
    return {
      chats, stop, by: notices === this.p.notices ? [] : notices.at(-1)!.by.slice(0, FOLLOW_NOTICE_CHATS),
      ...(rest.length > 0 ? { more: { chats: rest.length, messages: rest.reduce((n, [key, c]) => n + count(key, c), 0) } } : {}),
      ...(nextAt > now ? { nextAt } : {}),
      ...(othersAt > now ? { othersAt } : {}),
      ...(repeatAt > now ? { repeatAt } : {}),
      ...(this.blind === null ? {} : { blind: this.blind }),
      ...(neverSeen.length > 0 ? { neverSeen } : {}),
      ...(ambiguous.length > 0 ? { ambiguous } : {}),
      ...(muted.length > 0 ? { muted } : {}),
      states: [...this.states.values()].slice(-FOLLOW_STATES_MAX),
    };
  }
}
