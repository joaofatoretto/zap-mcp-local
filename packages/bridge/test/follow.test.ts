import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WAIT_PATH, followParamsSchema } from '@zap/shared';
import type { ChatState, FollowParams, FollowResult, ListWatchEvent, MuteResult, WaitLine, WatchState } from '@zap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WAIT_TIMING } from '../src/batch';
import { FollowBatch } from '../src/follow';
import type { Bridge, BridgeOptions } from '../src/index';
import { MUTES_FILE, MUTE_ENDED_KEEP_MS, Mutes } from '../src/mutes';
import { Waits } from '../src/waits';
import { connectExt, rpc, startBridge } from './helpers';

// Dados inventados. As regras são testadas com a hora dada; depois, a bridge e a conexão de verdade com uma extensão simulada.
const [ANA, BRUNO, CARLA, H] = ['Ana Exemplo', 'Bruno Teste', 'Carla Modelo', 'Hélio Insistente'];
const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const state = (over: Partial<WatchState> = {}): WatchState => ({ count: 1, time: '10:50', key: 'abc', mine: false, group: false, ...over });
/** Mensagens novas, uma por conversa dada, como a extensão as conta. */
const got = (...list: [chat: string, preview: string, count?: number, over?: Partial<WatchState>][]): ListWatchEvent => ({
  kind: 'list', blind: null,
  changes: list.map(([chat, preview, count = 1, over]) => ({ chat, event: { kind: 'message', count, message: { time: '10:50', preview }, state: state(over) } })),
  states: list.map(([chat, , , over]) => ({ chat, state: state(over) })),
});
const tmp = (): string => mkdtempSync(join(tmpdir(), 'zap-follow-'));
const T0 = 1_800_000_000_000;

function follow(over: Partial<FollowParams> = {}, o: { deadline?: number; mutes?: Mutes } = {}) {
  const p: FollowParams = { chats: [], any: false, timeoutMs: 8 * HOUR, askedAt: T0, after: [], notices: [], perHour: 20, ...over };
  expect(followParamsSchema.safeParse(p).success).toBe(true);
  return new FollowBatch(p, T0 + (o.deadline ?? 8 * HOUR), WAIT_TIMING, o.mutes ?? new Mutes(tmp()));
}
const names = (r: FollowResult): string[] => r.chats.map((c) => c.chat);
const previews = (r: FollowResult, chat: string): string[] => r.chats.find((c) => c.chat === chat)!.messages.map((m) => m.preview);

describe('um aviso para todas (FollowBatch)', () => {
  it('cada conversa junta a sua sequência; duas que acabam juntas vão no mesmo aviso', () => {
    const b = follow({ chats: [ANA, BRUNO] });
    b.apply(got([ANA, 'um'], [BRUNO, 'oi']), T0);
    b.apply(got([ANA, 'dois', 1, { count: 2 }]), T0 + 1 * SEC);
    expect(b.due(T0 + 8 * SEC)).toBeNull();
    expect(b.nextAt(T0 + 8 * SEC)).toBe(T0 + 9 * SEC);
    expect(b.due(T0 + 9 * SEC)).toBe('notice');
    const r = b.result('notice', T0 + 9 * SEC);
    expect(r).toMatchObject({ stop: 'notice', by: [ANA, BRUNO], chats: [{ chat: ANA, named: true, count: 2, stop: 'quiet' }, { chat: BRUNO, named: true, count: 1, stop: 'quiet' }] });
    expect([previews(r, ANA), previews(r, BRUNO)]).toEqual([['um', 'dois'], ['oi']]);
    expect(r.states).toEqual([{ chat: BRUNO, state: state() }, { chat: ANA, state: state({ count: 2 }) }]);
  });

  it('quem não para de mandar segura o aviso das outras só até o tempo de juntar, e vai junto como more', () => {
    const b = follow({ any: true });
    b.apply(got([ANA, 'oi']), T0);
    for (let t = 0; t <= 23; t += 3) {
      expect(b.due(T0 + t * SEC)).toBeNull();
      b.apply(got([H, 'h' + t]), T0 + t * SEC);
    }
    expect(b.nextAt(T0 + 22 * SEC)).toBe(T0 + 23 * SEC);
    expect(b.due(T0 + 23 * SEC)).toBe('notice');
    const r = b.result('notice', T0 + 23 * SEC);
    expect(r.chats.map((c) => [c.chat, c.named, c.stop])).toEqual([[ANA, false, 'quiet'], [H, false, 'more']]);
    expect(r.by).toEqual([ANA]);
  });

  it('os tetos de uma sequência valem por conversa', () => {
    const b = follow({ any: true });
    b.apply(got([H, 'x', 25]), T0);
    expect(b.due(T0)).toBe('notice');
    expect(b.result('notice', T0).chats).toMatchObject([{ count: 25, stop: 'max_messages' }]);
    const slow = follow({ any: true });
    for (let t = 0; t < 60; t += 6) slow.apply(got([H, 'x']), T0 + t * SEC);
    expect(slow.due(T0 + 59 * SEC)).toBeNull();
    expect(slow.due(T0 + 60 * SEC)).toBe('notice');
  });

  it('o aviso tem tamanho máximo: uma prévia de cada por vez, as nomeadas primeiro, e o resto vai contado', () => {
    const b = follow({ any: true, chats: [ANA] });
    for (let i = 0; i < 20; i++) b.apply(got([H, 'h' + i]), T0);
    for (let i = 0; i < 25; i++) b.apply(got(['Pessoa ' + i, 'oi', 2]), T0);
    b.apply(got([ANA, 'eu também']), T0);
    const r = b.result('notice', T0 + 8 * SEC);
    expect(r.chats).toHaveLength(20);
    expect(r.chats[0]).toMatchObject({ chat: ANA, messages: [{ preview: 'eu também' }] });
    expect(r.chats.every((c) => c.messages.length > 0)).toBe(true);
    expect(r.chats.reduce((n, c) => n + c.messages.length, 0)).toBe(30);
    // Das que insistiu, as mais novas; e nenhuma mensagem some da conta.
    expect(previews(r, H).at(-1)).toBe('h19');
    expect(r.more).toEqual({ chats: 7, messages: 14 });
    expect(r.chats.reduce((n, c) => n + c.count, 0) + r.more!.messages).toBe(20 + 50 + 1);
  });

  it('o prazo entrega o que houver, e diz a nomeada que nunca apareceu, a homônima e a lista fora de vista', () => {
    const b = follow({ chats: [ANA, BRUNO, CARLA] }, { deadline: 5 * SEC });
    b.apply({ ...got([ANA, 'oi']), blind: 'scrolled' }, T0 + 4 * SEC);
    expect(b.nextAt(T0 + 4 * SEC)).toBe(T0 + 5 * SEC);
    expect(b.due(T0 + 5 * SEC)).toBe('deadline');
    expect(b.result('deadline', T0 + 5 * SEC)).toMatchObject({ stop: 'deadline', chats: [{ chat: ANA, count: 1, stop: 'more' }], neverSeen: [BRUNO, CARLA], blind: 'scrolled' });
    const twin = follow({ any: true, chats: [ANA] });
    twin.apply({ ...got(), changes: [{ chat: 'Outra Exemplo', event: { kind: 'ambiguous' } }] }, T0);
    expect(twin.due(T0)).toBeNull();
    twin.apply({ ...got(), changes: [{ chat: ANA, event: { kind: 'ambiguous' } }] }, T0);
    expect(twin.due(T0)).toBe('notice');
    expect(twin.result('notice', T0)).toMatchObject({ chats: [], ambiguous: [ANA, 'Outra Exemplo'] });
  });
});

describe('o máximo de avisos por hora', () => {
  const past = (n: number, by: string[], every = MIN): FollowParams['notices'] => Array.from({ length: n }, (_, i) => ({ at: T0 - (n - i) * every, by }));

  it('atingido, segura e junta até a vaga abrir, e o último aviso antes disso já diz quando', () => {
    const b = follow({ chats: [ANA], perHour: 3, notices: past(2, [ANA]) });
    b.apply(got([ANA, 'terceira']), T0);
    const last = b.result('notice', T0 + 8 * SEC);
    expect(last.nextAt).toBe(T0 - 2 * MIN + HOUR);
    const next = follow({ chats: [ANA], perHour: 3, notices: [...past(2, [ANA]), { at: T0 + 8 * SEC, by: last.by }] });
    for (let i = 0; i < 50; i++) next.apply(got([ANA, 'm' + i]), T0 + (10 + i) * SEC);
    const open = T0 + 58 * MIN;
    expect(next.due(open - 1)).toBeNull();
    expect(next.nextAt(T0 + MIN)).toBe(open);
    expect(next.due(open)).toBe('notice');
    const r = next.result('notice', open);
    expect(r.chats).toMatchObject([{ chat: ANA, count: 50 }]);
    expect(previews(r, ANA)).toHaveLength(20);
    expect(previews(r, ANA).at(-1)).toBe('m49');
  });

  it('o prazo entrega o que o máximo segurava', () => {
    const b = follow({ chats: [ANA], perHour: 1, notices: past(1, [ANA]) }, { deadline: 10 * MIN });
    b.apply(got([ANA, 'oi']), T0);
    expect(b.due(T0 + 9 * MIN)).toBeNull();
    expect(b.due(T0 + 10 * MIN)).toBe('deadline');
    expect(b.result('deadline', T0 + 10 * MIN).chats).toMatchObject([{ chat: ANA, count: 1 }]);
  });

  it('uma conversa sozinha gasta no máximo a metade: a outra é avisada na hora, e a que insiste vai de carona', () => {
    const notices = past(10, [H]);
    const b = follow({ any: true, notices });
    b.apply(got([H, 'de novo']), T0);
    expect(b.due(T0 + 30 * MIN)).toBeNull();
    b.apply(got([ANA, 'socorro']), T0 + 30 * MIN);
    // A que está segurada não atrasa o aviso da outra.
    expect(b.due(T0 + 30 * MIN + 8 * SEC)).toBe('notice');
    const r = b.result('notice', T0 + 30 * MIN + 8 * SEC);
    expect(names(r)).toEqual([ANA, H]);
    expect(r.by).toEqual([ANA]);
    expect(r).not.toHaveProperty('nextAt');
    expect(r.chats[1]!.heldUntil).toBe(T0 - 10 * MIN + HOUR);
    // Sozinha no pedido, ela pode gastar todos.
    const only = follow({ chats: [H], notices });
    only.apply(got([H, 'x']), T0);
    expect(only.due(T0 + 8 * SEC)).toBe('notice');
  });

  it('todas as não nomeadas juntas também só gastam a metade: sobra para as que o usuário nomeou', () => {
    const notices = Array.from({ length: 10 }, (_, i) => ({ at: T0 - (10 - i) * MIN, by: ['Robô ' + i] }));
    const b = follow({ any: true, chats: [ANA], notices });
    b.apply(got(['Robô 99', 'compre']), T0);
    expect(b.due(T0 + 8 * SEC)).toBeNull();
    b.apply(got([ANA, 'oi']), T0 + 9 * SEC);
    expect(b.due(T0 + 17 * SEC)).toBe('notice');
    expect(b.result('notice', T0 + 17 * SEC).by).toEqual([ANA]);
  });

  it('dois insistentes não calam um terceiro: o último quarto é de quem ainda não causou aviso na hora', () => {
    const notices = Array.from({ length: 15 }, (_, i) => ({ at: T0 - (30 - i) * MIN, by: [i % 2 === 0 ? H : 'Outro Insistente'] }));
    const b = follow({ any: true, notices });
    b.apply(got([H, 'x'], ['Outro Insistente', 'y']), T0);
    expect(b.due(T0 + 10 * MIN)).toBeNull();
    b.apply(got([ANA, 'socorro']), T0 + 10 * MIN);
    expect(b.due(T0 + 10 * MIN + 8 * SEC)).toBe('notice');
    const r = b.result('notice', T0 + 10 * MIN + 8 * SEC);
    expect(r).toMatchObject({ by: [ANA], repeatAt: T0 - 29 * MIN + HOUR });
    expect(r).not.toHaveProperty('nextAt');
    // Os insistentes voltam quando a parte deles abre.
    const later = follow({ any: true, notices });
    later.apply(got([H, 'x']), T0);
    expect(later.nextAt(T0 + MIN)).toBe(T0 - 30 * MIN + HOUR);
  });

  it('o que as não nomeadas gastam não tira a vez de uma nomeada; esgotada a parte delas, o aviso diz até quando', () => {
    const notices = [...Array.from({ length: 10 }, (_, i) => ({ at: T0 - (40 - i) * MIN, by: ['Robô ' + i] })), ...past(5, [ANA])];
    const b = follow({ any: true, chats: [ANA], notices });
    b.apply(got([ANA, 'mais uma'], ['Robô 1', 'x']), T0);
    expect(b.due(T0 + 8 * SEC)).toBe('notice');
    const r = b.result('notice', T0 + 8 * SEC);
    expect(r).toMatchObject({ by: [ANA], othersAt: T0 - 40 * MIN + HOUR });
    expect(r).not.toHaveProperty('nextAt');
    // Dentro da parte das não nomeadas, o último quarto também é de quem ainda não causou nenhum.
    const some = Array.from({ length: 8 }, (_, i) => ({ at: T0 - (20 - i) * MIN, by: [H] }));
    const strangers = follow({ any: true, chats: [ANA], notices: some });
    strangers.apply(got([H, 'x']), T0);
    expect(strangers.due(T0 + MIN)).toBeNull();
    strangers.apply(got([BRUNO, 'oi']), T0 + MIN);
    expect(strangers.due(T0 + MIN + 8 * SEC)).toBe('notice');
  });

  it('só com nomeadas, uma sozinha também não passa da metade; e o fim de um silêncio respeita o máximo', () => {
    const b = follow({ chats: [ANA, H], notices: past(10, [H]) });
    b.apply(got([H, 'x']), T0);
    expect(b.due(T0 + 8 * SEC)).toBeNull();
    const mutes = new Mutes(tmp());
    mutes.set(H, T0 + MIN, T0);
    mutes.add(H, 3, state());
    const full = follow({ chats: [H], perHour: 2, notices: past(2, [H]) }, { mutes });
    expect(full.due(T0 + 2 * MIN)).toBeNull();
    expect(full.due(T0 - 2 * MIN + HOUR)).toBe('notice');
  });

  it('uma conversa vista pela primeira vez pode ter mandado mais: o aviso diz', () => {
    const b = follow({ any: true });
    b.apply({ kind: 'list', blind: null, states: [], changes: [{ chat: ANA, event: { kind: 'message', count: 1, atLeast: true, state: state({ count: 5 }) } }] }, T0);
    expect(b.result('notice', T0 + 8 * SEC).chats).toMatchObject([{ chat: ANA, count: 1, atLeast: true }]);
  });

  it('alguém hostil mandando sem parar por oito horas: os avisos têm teto, e nada some da conta', () => {
    let notices: FollowParams['notices'] = [];
    let total = 0;
    let sent = 0;
    let now = T0;
    const at: number[] = [];
    let b = follow({ any: true });
    for (; now < T0 + 8 * HOUR; now += 5 * SEC) {
      b.apply(got([H, 'x']), now);
      sent++;
      if (b.due(now) !== 'notice') continue;
      const r = b.result('notice', now);
      total += r.chats.reduce((n, c) => n + c.count, 0);
      at.push(now);
      notices = [...notices, { at: now, by: r.by }].filter((n) => n.at > now - HOUR);
      b = follow({ any: true, notices });
    }
    total += b.result('deadline', now).chats.reduce((n, c) => n + c.count, 0);
    expect(total).toBe(sent);
    for (const t of at) expect(at.filter((x) => x > t - HOUR && x <= t).length).toBeLessThanOrEqual(10);
    expect(at.length).toBeGreaterThan(70);
  });
});

describe('silenciar (Mutes)', () => {
  it('conta sem avisar nem guardar texto; ao acabar, avisa quantas, com as que vierem depois', () => {
    const mutes = new Mutes(tmp());
    const b = follow({ any: true, chats: [ANA] }, { mutes });
    mutes.set(H, T0 + 30 * MIN, T0);
    for (let i = 0; i < 40; i++) b.apply(got([H, 'segredo ' + i, 1, { count: i + 1, key: 'k' + i }]), T0 + i * SEC);
    expect(b.due(T0 + 20 * MIN)).toBeNull();
    expect(b.nextAt(T0 + 20 * MIN)).toBe(T0 + 30 * MIN);
    b.apply(got([ANA, 'oi']), T0 + 21 * MIN);
    const during = b.result('notice', T0 + 22 * MIN);
    expect(names(during)).toEqual([ANA]);
    expect(during.muted).toEqual([{ chat: H, until: T0 + 30 * MIN, count: 40 }]);
    expect(JSON.stringify(during)).not.toContain('segredo');
    expect(b.due(T0 + 30 * MIN)).toBe('notice');
    const after = b.result('notice', T0 + 30 * MIN);
    expect(after.chats.find((c) => c.chat === H)).toMatchObject({ count: 40, whileMuted: 40, messages: [] });
    // Já foi dito: não volta.
    expect(mutes.ended(T0 + 31 * MIN)).toEqual([]);
  });

  it('a que acaba silenciada sem ninguém escutando é dita na próxima vez', () => {
    const dir = tmp();
    const mutes = new Mutes(dir);
    mutes.set(ANA, T0 + MIN, T0);
    mutes.apply(ANA, got([ANA, 'x', 3, { count: 3 }]).changes[0]!.event as never);
    mutes.save();
    const b = follow({ chats: [ANA] }, { mutes: new Mutes(dir) });
    expect(b.due(T0 + 2 * MIN)).toBe('notice');
    const other = follow({ chats: [BRUNO] }, { mutes: new Mutes(dir) });
    expect(other.due(T0 + 2 * MIN)).toBeNull();
    expect(b.result('notice', T0 + 2 * MIN)).toMatchObject({ by: [ANA], chats: [{ chat: ANA, count: 3, whileMuted: 3 }] });
  });

  it('duas esperas que veem a mesma conversa contam cada mensagem uma vez', () => {
    const mutes = new Mutes(tmp());
    mutes.set(H, T0 + HOUR, T0);
    const say = (count: number, unread: number, key: string): void => mutes.apply(H, got([H, 'x', count, { count: unread, key }]).changes[0]!.event as never);
    say(1, 1, 'a'); say(1, 1, 'a');
    say(1, 2, 'b'); say(2, 3, 'c'); say(1, 3, 'c');
    expect(mutes.active(T0)[0]!.count).toBe(3);
    // O usuário leu (a contagem voltou ao zero) e veio outra.
    mutes.apply(H, { kind: 'mine', state: state({ count: 0, mine: true, key: 'd' }) });
    say(1, 1, 'e');
    expect(mutes.active(T0)[0]!.count).toBe(4);
  });

  it('o usuário leu a silenciada: a conta parte da linha de agora', () => {
    const mutes = new Mutes(tmp());
    const b = follow({ any: true }, { mutes });
    mutes.set(H, T0 + HOUR, T0);
    b.apply(got([H, 'x', 3, { count: 3 }]), T0);
    b.apply({ kind: 'list', blind: null, changes: [], states: [{ chat: H, state: state({ count: 0 }) }] }, T0 + SEC);
    expect(mutes.states()).toEqual([{ chat: H, state: state({ count: 0 }) }]);
    b.apply(got([H, 'y', 5, { count: 5 }]), T0 + 2 * SEC);
    expect(mutes.active(T0)[0]!.count).toBe(8);
  });

  it('o aviso que conta um silêncio devolve até onde contou, mesmo sem nada novo na linha', () => {
    const mutes = new Mutes(tmp());
    mutes.set(ANA, T0 + MIN, T0);
    mutes.add(ANA, 5, state({ count: 5 }));
    const b = follow({ chats: [ANA] }, { mutes });
    expect(b.result('notice', T0 + 2 * MIN).states).toEqual([{ chat: ANA, state: state({ count: 5 }) }]);
  });

  it('um silêncio contado por outra espera soma com o seguinte, e silenciar de novo o leva junto', () => {
    const mutes = new Mutes(tmp());
    const notices = [{ at: T0 - MIN, by: [H] }];
    const b = follow({ chats: [H], perHour: 1, notices }, { mutes });
    // Outra espera contou 3, e esta, segurada pelo máximo, ainda não. Depois veio outro silêncio, com 4.
    b.absorb({ chat: H, count: 3, at: T0 });
    mutes.set(H, T0 + 2 * MIN, T0 + MIN);
    mutes.add(H, 4, state({ count: 7 }));
    const open = T0 - MIN + HOUR;
    expect(b.due(open)).toBe('notice');
    expect(b.result('notice', open).chats).toMatchObject([{ chat: H, count: 7, whileMuted: 7 }]);
    expect(mutes.ended(open)).toEqual([]);
    const again = follow({ chats: [H] }, { mutes });
    again.absorb({ chat: H, count: 3, at: T0 });
    again.absorb({ chat: H, count: 2, at: T0 });
    expect(again.due(T0)).toBe('notice');
    mutes.set(H, open + HOUR, open);
    expect(again.drop(H)).toEqual({ count: 5, state: undefined });
    expect(again.due(open)).toBeNull();
  });

  it('o estado de quem ficou de fora não mexe na conta de uma silenciada', () => {
    const mutes = new Mutes(tmp());
    mutes.set(H, T0 + HOUR, T0);
    mutes.add(H, 1, state({ count: 1 }));
    const b = follow({ any: true }, { mutes });
    b.apply({ kind: 'list', blind: null, changes: [], states: [{ chat: H, state: state({ count: 6, group: true }), out: true }] }, T0);
    expect(mutes.stateOf(H)).toEqual(state({ count: 1 }));
    expect(b.drop(H)).toEqual({ count: 0, state: undefined });
  });

  it('silenciar de novo muda só o prazo, e há um máximo de conversas silenciadas', () => {
    const mutes = new Mutes(tmp());
    mutes.set(H, T0 + MIN, T0);
    mutes.add(H, 4, state());
    mutes.set(H, T0 + HOUR, T0);
    expect(mutes.active(T0)).toEqual([{ chat: H, until: T0 + HOUR, count: 4 }]);
    for (let i = 0; i < 49; i++) expect(mutes.set('Pessoa ' + i, T0 + HOUR, T0)).toBe(true);
    expect(mutes.set(ANA, T0 + HOUR, T0)).toBe(false);
    expect(mutes.set(H, T0 + 2 * HOUR, T0)).toBe(true);
  });

  it('sobrevive a um reinício da bridge, num arquivo só do usuário; some depois de um dia; um arquivo estragado não derruba', () => {
    const dir = tmp();
    const a = new Mutes(dir);
    a.set(ANA, T0 + HOUR, T0);
    a.add(ANA, 2, state());
    a.set(BRUNO, T0 + MIN, T0);
    a.save();
    expect(statSync(join(dir, MUTES_FILE)).mode & 0o777).toBe(0o600);
    const b = new Mutes(dir);
    expect(b.isMuted(ANA, T0)).toBe(true);
    expect(b.isMuted('Ana Exempló', T0)).toBe(false);
    expect(b.active(T0 + 2 * MIN)).toEqual([{ chat: ANA, until: T0 + HOUR, count: 2 }]);
    expect(b.ended(T0 + 2 * MIN)).toEqual([]);
    expect(b.ended(T0 + 2 * HOUR)).toEqual([{ chat: ANA, count: 2, at: T0 + HOUR }]);
    expect(b.ended(T0 + HOUR + MUTE_ENDED_KEEP_MS)).toEqual([]);
    for (const raw of ['{', '{"mutes": 3}', '{"mutes": [null, {"chat": 3}, {"chat": "Ana", "until": "x", "count": 1}]}']) {
      writeFileSync(join(dir, MUTES_FILE), raw);
      expect(new Mutes(dir).active(0)).toEqual([]);
    }
  });
});

// Pela bridge de verdade ---------------------------------------------------------------------

let bridge: Bridge | undefined;
let log: string[] = [];
const open: http.ClientRequest[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) r.destroy();
  await bridge?.close();
  bridge = undefined;
  log = [];
});
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ok(); i++) await sleep(5);
  expect(ok()).toBe(true);
}

async function setup(opts: Partial<BridgeOptions> = {}) {
  const s = await startBridge({ waitTiming: { quietMs: 60, maxMs: 400, maxMessages: 5, beatMs: 25, joinMs: 100 }, logger: (m) => { log.push(m); }, ...opts });
  bridge = s.bridge;
  const c = await connectExt(s.port);
  c.ws.send(JSON.stringify({ type: 'auth', token: s.bridge.token, version: '1' }));
  await c.next();
  const started: { method: string; id: string; names?: string[]; any?: boolean; after?: ChatState[] }[] = [];
  const stopped: string[] = [];
  let seen = 0;
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type !== 'request') return;
    seen++;
    if (m.method === 'watch_stop') stopped.push(m.params.id);
    else started.push({ method: m.method, ...m.params });
    const result = m.method === 'watch_list_start' ? { watching: true, missing: [] } : m.method === 'watch_start' ? { watching: true, mounted: true } : { stopped: true };
    c.ws.send(JSON.stringify({ type: 'response', id: m.id, ok: true, result }));
  });
  const say = (event: object, id = started.at(-1)!.id): void => c.ws.send(JSON.stringify({ type: 'watch_event', id, event }));
  const mute = async (params: object = {}): Promise<{ status: number; json: { ok: boolean; result: MuteResult; error?: { code: string } } }> =>
    rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'mute_notices' }, JSON.stringify({ method: 'mute_notices', params }));
  return { ...s, token: s.bridge.token, started, stopped, say, mute, requests: () => seen, ws: c.ws };
}
function request(port: number, token: string, body: object) {
  const lines: WaitLine[] = [];
  let text = '';
  const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: WAIT_PATH, headers: { Authorization: 'Bearer ' + token } });
  open.push(req);
  const done = new Promise<void>((resolve) => {
    req.on('response', (res) => {
      res.on('data', (d) => {
        text += d;
        const parts = text.split('\n');
        text = parts.pop()!;
        for (const p of parts) lines.push(JSON.parse(p));
      });
      res.on('close', () => resolve());
    });
    req.on('error', () => resolve());
  });
  req.end(JSON.stringify(body));
  const end = async (): Promise<any> => {
    await done;
    const last = lines.at(-1);
    return last?.t === 'end' ? last.response : JSON.parse(text);
  };
  return { req, lines, end };
}
const following = (over: object = {}): object => ({ chats: [ANA, BRUNO], any: false, timeoutMs: 60_000, askedAt: 1, after: [], notices: [], perHour: 20, ...over });
const audit = (): any[] => readFileSync(bridge!.auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('acompanhar pela bridge', () => {
  it('uma observação para todas, um aviso, e a observação para; a auditoria leva só as nomeadas', async () => {
    const s = await setup();
    const w = request(s.port, s.token, following({ any: true, after: [{ chat: ANA, state: state() }] }));
    await until(() => w.lines.length > 0);
    expect(w.lines[0]).toEqual({ t: 'started', mounted: true, missing: [] });
    expect(s.started).toEqual([{ method: 'watch_list_start', id: expect.any(String), names: [ANA, BRUNO], any: true, askedAt: 1, after: [{ chat: ANA, state: state() }] }]);
    s.say(got([ANA, 'segredo um'], ['Zeca Fictício', 'segredo dois']));
    expect(await w.end()).toMatchObject({ ok: true, result: { stop: 'notice', chats: [{ chat: ANA, named: true }, { chat: 'Zeca Fictício', named: false }] } });
    await until(() => s.stopped.length === 1);
    expect(audit().at(-1)).toEqual({
      t: expect.any(String), tool: 'wait_for_message', method: 'watch_list_start', chat: ANA + ', ' + BRUNO, result: 'ok', ms: expect.any(Number), outcome: { stop: 'notice', count: 2 },
    });
    const all = readFileSync(bridge!.auditPath, 'utf8') + log.join('\n');
    expect(all).not.toMatch(/segredo|Zeca/);
  });

  it('desistir, a página que se vai e a extensão que cai: acaba na hora, e nada fica observando', async () => {
    const s = await setup();
    const go = async (end: (w: ReturnType<typeof request>) => void) => {
      const w = request(s.port, s.token, following());
      await until(() => w.lines.length > 0);
      end(w);
      return w;
    };
    await go((w) => w.req.destroy());
    await until(() => s.stopped.length === 1);
    expect(audit().at(-1)).toMatchObject({ result: 'WAIT_CANCELLED' });
    expect(await (await go(() => s.say({ kind: 'end', reason: 'gone' }))).end()).toMatchObject({ ok: false, error: { code: 'WAIT_INTERRUPTED' } });
    expect(await (await go(() => s.ws.close())).end()).toMatchObject({ ok: false, error: { code: 'EXTENSION_DISCONNECTED' } });
  });

  it('pedido errado e observação pelo /rpc: recusados; um número entre as nomeadas não vai para o log', async () => {
    const s = await setup();
    expect(await request(s.port, s.token, following({ chats: [] })).end()).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect((await rpc(s.port, s.token, {}, JSON.stringify({ method: 'watch_list_start', params: { id: 'x', names: [], any: true, askedAt: 1, after: [] } }))).status).toBe(403);
    expect(s.started).toEqual([]);
    const w = request(s.port, s.token, following({ chats: ['+55 11 90000-0000', ANA] }));
    await until(() => w.lines.length > 0);
    s.say(got([ANA, 'x']));
    await w.end();
    expect(audit().at(-1).chat).toBe('[número], ' + ANA);
  });

  it('um pedido com muitos estados passa do corpo dos outros, e cabe', async () => {
    const s = await setup();
    const after = Array.from({ length: 500 }, (_, i) => ({ chat: 'Pessoa inventada com um nome comprido, para ocupar bastante espaço no pedido ' + i, state: state() }));
    const w = request(s.port, s.token, following({ any: true, after }));
    await until(() => w.lines.length > 0);
    expect(s.started[0]!.after).toHaveLength(500);
  });
});

describe('silenciar pela bridge', () => {
  it('silenciada no meio de uma espera calada: o fim do silêncio avisa na hora dele, sem esperar outra mensagem', async () => {
    vi.useFakeTimers({ now: T0 });
    try {
      const mutes = new Mutes(tmp());
      const ids: string[] = [];
      const waits = new Waits({
        call: async (method, params) => { ids.push((params as { id: string }).id); return { ok: true, result: method === 'watch_stop' ? { stopped: true } : { watching: true, missing: [] } }; },
        record: () => {}, timing: WAIT_TIMING, mutes,
      });
      let out = '';
      const res = { on: () => res, writeHead: () => res, write: (s: string) => { out += s; return true; }, end: () => res, destroyed: false, writableEnded: false };
      // Outra pessoa (outro MCP) espera só por essa conversa: também fica sabendo.
      let out2 = '';
      const res2 = { ...res, on: () => res2, write: (s: string) => { out2 += s; return true; }, end: () => res2 };
      await waits.open(res as unknown as http.ServerResponse, following({ any: true, timeoutMs: 8 * HOUR }) as FollowParams);
      await waits.open(res2 as unknown as http.ServerResponse, { chat: H, timeoutMs: 8 * HOUR, askedAt: T0 });
      waits.mute({ chat: H, minutes: 60 });
      waits.event(ids[0]!, got([H, 'x', 3, { count: 3 }]));
      waits.mute({ chat: H, minutes: 30 });
      await vi.advanceTimersByTimeAsync(30 * MIN - 1);
      expect(out + out2).not.toContain('"end"');
      await vi.advanceTimersByTimeAsync(1);
      const last = (s: string): object => JSON.parse(s.trim().split('\n').at(-1)!);
      expect(last(out)).toMatchObject({ t: 'end', response: { ok: true, result: { chats: [{ chat: H, count: 3, whileMuted: 3 }] } } });
      expect(last(out2)).toMatchObject({ t: 'end', response: { ok: true, result: { chat: H, count: 3, stop: 'quiet' } } });
      expect(waits.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('na própria bridge, sem ir à extensão nem gastar o limite; lista, desfaz e diz quantas chegaram; a auditoria conta', async () => {
    const s = await setup();
    const before = s.requests();
    expect((await s.mute()).json.result).toEqual({ muted: [], ended: [] });
    for (let i = 0; i < 40; i++) expect((await s.mute({ chat: H, minutes: 60 })).status).toBe(200);
    expect((await s.mute()).json.result).toEqual({ muted: [{ chat: H, until: expect.any(Number), count: 0 }], ended: [] });
    const w = request(s.port, s.token, following({ any: true }));
    await until(() => w.lines.length > 0);
    s.say(got([H, 'segredo', 2, { count: 2 }]));
    await sleep(150);
    expect(w.lines.some((l) => l.t === 'end')).toBe(false);
    expect((await s.mute({ chat: H, minutes: 0 })).json.result).toEqual({ muted: [], ended: [{ chat: H, count: 2, state: state({ count: 2 }) }] });
    expect((await s.mute({ chat: H, minutes: 0 })).json.result).toEqual({ muted: [], ended: [] });
    expect(s.requests()).toBe(before + 1);
    s.say(got([H, 'agora sim', 1, { count: 3 }]));
    expect(await w.end()).toMatchObject({ ok: true, result: { chats: [{ chat: H, count: 1 }] } });
    expect(audit().filter((l) => l.method === 'mute_notices' && l.chat === H).length).toBe(42);
    for (const bad of [{ chat: H }, { minutes: 5 }, { chat: H, minutes: 481 }, { chat: H, minutes: -1 }]) expect((await s.mute(bad)).status).toBe(400);
  });

  it('silenciar no meio leva o que já estava junto; a próxima espera parte do que já foi contado', async () => {
    const s = await setup({ waitTiming: { quietMs: 5_000, maxMs: 60_000, maxMessages: 50, beatMs: 25, joinMs: 100 } });
    const w = request(s.port, s.token, following({ any: true }));
    await until(() => w.lines.length > 0);
    s.say(got([H, 'um', 3, { count: 3 }]));
    await sleep(30);
    await s.mute({ chat: H, minutes: 60 });
    s.say(got([H, 'quatro', 1, { count: 4 }]));
    await sleep(30);
    expect((await s.mute()).json.result.muted).toMatchObject([{ chat: H, count: 4 }]);
    // Guardado quando a espera acaba, também por desistência: uma bridge que morre de repente não esquece.
    w.req.destroy();
    await until(() => s.stopped.length === 1);
    expect(new Mutes(s.dir).active(Date.now())).toMatchObject([{ chat: H, count: 4 }]);
    const again = request(s.port, s.token, following({ any: true, after: [{ chat: H, state: state({ count: 0 }) }] }));
    await until(() => again.lines.length > 0);
    expect(s.started.at(-1)!.after).toEqual([{ chat: H, state: state({ count: 4 }) }]);
  });

  it('silenciar no meio de uma sequência e perder a espera antes de outra mensagem: a seguinte não conta as mesmas de novo', async () => {
    const s = await setup({ waitTiming: { quietMs: 5_000, maxMs: 60_000, maxMessages: 50, beatMs: 25, joinMs: 100 } });
    const both = [request(s.port, s.token, following({ any: true })), request(s.port, s.token, following({ any: true }))];
    await until(() => both.every((w) => w.lines.length > 0));
    for (const w of s.started) s.say(got([H, 'cinco', 5, { count: 5 }]), w.id);
    await sleep(30);
    // Duas esperas viram as mesmas cinco.
    expect((await s.mute({ chat: H, minutes: 60 })).json.result.muted).toMatchObject([{ chat: H, count: 5 }]);
    for (const w of both) w.req.destroy();
    const again = request(s.port, s.token, following({ any: true }));
    await until(() => again.lines.length > 0);
    expect(s.started.at(-1)!.after).toEqual([{ chat: H, state: state({ count: 5 }) }]);
  });

  it('a bridge reinicia: continua silenciada', async () => {
    const s = await setup();
    await s.mute({ chat: H, minutes: 60 });
    await bridge!.close();
    const s2 = await setup({ configDir: s.dir });
    expect((await s2.mute()).json.result.muted).toMatchObject([{ chat: H, count: 0 }]);
  });

  it('a espera de uma conversa só: silenciada, nem começa; silenciada no meio, segura e diz no prazo quantas chegaram', async () => {
    const s = await setup();
    await s.mute({ chat: ANA, minutes: 60 });
    expect(await request(s.port, s.token, { chat: ANA, timeoutMs: 60_000, askedAt: 1 }).end()).toMatchObject({ ok: false, error: { code: 'NOTICES_MUTED' } });
    expect(s.started).toEqual([]);
    await s.mute({ chat: ANA, minutes: 0 });
    const w = request(s.port, s.token, { chat: ANA, timeoutMs: 1_000, askedAt: 1 });
    await until(() => w.lines.length > 0);
    await s.mute({ chat: ANA, minutes: 60 });
    s.say({ kind: 'message', count: 2, message: { time: '10:50', preview: 'segredo' }, state: state({ count: 2 }) });
    const r = await w.end();
    expect(r).toMatchObject({ ok: true, result: { count: 0, messages: [], stop: 'deadline', muted: { count: 2 } } });
  });

  it('a espera de uma conversa só cujo silêncio já acabou com mensagens: diz na hora quantas foram, uma vez', async () => {
    const dir = tmp();
    writeFileSync(join(dir, MUTES_FILE), JSON.stringify({ mutes: [{ chat: ANA, until: Date.now() - MIN, count: 5, state: state({ count: 5 }) }] }));
    const s = await setup({ configDir: dir });
    const ask = { chat: ANA, timeoutMs: 1_000, askedAt: 1, after: state({ count: 1 }) };
    expect(await request(s.port, s.token, ask).end()).toMatchObject({ ok: true, result: { count: 5, messages: [], stop: 'quiet', state: state({ count: 5 }) } });
    expect(s.started[0]!.after).toEqual(state({ count: 5 }));
    expect(await request(s.port, s.token, ask).end()).toMatchObject({ ok: true, result: { count: 0, stop: 'deadline' } });
  });
});
