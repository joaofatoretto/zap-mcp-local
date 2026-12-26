import {
  AUTO_CHAT_HOURLY_CAP, AUTO_EXPOSURE_MS, AUTO_HOURLY_CAP, AUTO_LOG_KEEP_MS, AUTO_MAX_WAIT_MS, AUTO_MODE_MAX_MS, AUTO_STREAK_MAX, AUTO_STREAK_RESET_MS, KNOWN_METHODS, Method,
} from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { AUTO_SENT_KEY, createAutoLog, parseBook } from '../src/autolog';
import { createAutopilot, holdFor } from '../src/autopilot';
import type { HoldReason, LockInput } from '../src/autopilot';
import type { AutoLevel, AutoState } from '../src/autosend';
import type { DraftEntry } from '../src/drafts';
import { createReadWatch, lastRead } from '../src/readwatch';
import type { SendEntry } from '../src/sends';

// Sessão 4.21: as travas do envio sem clique. Dados inventados.
const NOW = new Date(2026, 2, 12, 15, 30).getTime();
const HOUR = 60 * 60_000;
const CHAT = 'Fulana Teste';
const draft = (o: Partial<DraftEntry> = {}): DraftEntry => ({ id: 'd1', chat: CHAT, text: 'Oi, tudo bem?', status: 'pending', createdAt: NOW, updatedAt: NOW, ...o });
const send = (o: Partial<SendEntry> = {}): SendEntry => ({ ...(draft() as unknown as SendEntry), status: 'approved', approvedAt: NOW, notBefore: NOW, ...o });
const state = (level: AutoLevel | null, o: Partial<AutoState> = {}): AutoState => ({ levels: level ? [{ kind: 'chat', name: CHAT, level, at: NOW }] : [], ...o });
const ON = { mode: { kind: 'trust' as const, since: NOW - 1000, until: NOW + HOUR } };
const input = (o: Partial<LockInput> = {}): LockInput => ({
  subject: draft(), state: state('allow'), now: NOW, live: true, bridge: { connected: true, marks: true }, queue: [], ahead: false, halted: false, exposure: null,
  said: { chats: [] }, replaced: false, lost: false, cap: null, ...o,
});

/** Cada trava, sozinha, e se ela vale também para Sempre permitir. */
const LOCKS: [HoldReason, Partial<LockInput>, 'all' | 'trust'][] = [
  ['not_live', { live: false }, 'all'],
  ['reaction', { subject: draft({ reaction: { fromMe: false, text: 'oi' } as DraftEntry['reaction'] }) }, 'all'],
  ['new_chat', { subject: draft({ newChat: true }) }, 'all'],
  ['new_number', { subject: draft({ chat: '+447700900123', newNumber: true, profile: { title: '+44 7700 900123' } }) }, 'all'],
  ['new_number', { subject: draft({ saveContact: 'Fulana Dentista' }) }, 'all'],
  ['new_number', { subject: draft({ declinedContact: 'Fulana Dentista' }) }, 'all'],
  ['twin', { subject: draft({ index: 0 }) }, 'all'],
  ['twin', { queue: [draft({ id: 'x', index: 2 })] }, 'all'],
  ['doubt', { subject: draft({ maybeSent: true }) }, 'all'],
  ['warning', { subject: draft({ error: { code: 'X', message: 'x' } }) }, 'all'],
  ['data', { subject: draft({ text: 'chave fulana@exemplo.com' }) }, 'all'],
  ['data', { subject: draft({ more: ['ok', 'https://exemplo.invalid/x'] }) }, 'all'],
  ['maybe_data', { subject: draft({ text: 'exemplo ponto com' }) }, 'all'],
  ['data', { subject: draft({ dataOrigins: { checked: true, items: [] } }) }, 'all'],
  ['listening', { exposure: { how: 'listening' } }, 'trust'],
  ['read', { exposure: { how: 'read', until: NOW + 1 } }, 'trust'],
  ['unknown_read', { exposure: { how: 'unknown', until: NOW + 1 } }, 'trust'],
  ['unknown_read', { said: undefined }, 'trust'],
  ['read', { said: { any: true, chats: [] } }, 'trust'],
  ['read', { said: { chats: ['Beltrano Teste'] } }, 'trust'],
  ['lost', { lost: true }, 'all'],
  ['replaced', { replaced: true }, 'all'],
  ['order', { ahead: true }, 'all'],
  ['halted', { halted: true }, 'all'],
  ['offline', { bridge: { connected: false, marks: false } }, 'all'],
  ['old_bridge', { bridge: { connected: true, marks: false } }, 'all'],
  ...(['chat_cap', 'hour_cap', 'streak', 'count_unreadable'] as const).map((cap) => [cap, { cap }, 'all'] as [HoldReason, Partial<LockInput>, 'all']),
];

describe('holdFor', () => {
  it('sem nenhuma trava: sai em Sempre permitir, e em Confiança com o auto mode ligado', () => {
    expect(holdFor(input())).toBeNull();
    expect(holdFor(input({ state: state('trust', ON) }))).toBeNull();
    // Lido no banco: as conversas liberadas não contam.
    expect(holdFor(input({ state: state('trust', ON), said: { chats: [CHAT] } }))).toBeNull();
    expect(holdFor(input({ queue: [draft({ id: 'x', chat: 'Beltrano Teste' }), send({ id: 'z' })] }))).toBeNull();
  });

  it.each(LOCKS)('%s', (reason, lock, scope) => {
    expect(holdFor(input(lock))).toBe(scope === 'all' ? reason : null);
    expect(holdFor(input({ state: state('trust', ON), ...lock }))).toBe(reason);
  });

  it('todas as combinações: só sai com o nível, o modo, nada parado e nenhuma trava', () => {
    const levels: (AutoLevel | null)[] = ['allow', 'trust', 'ask', null];
    const modes = [{}, ON, { mode: { ...ON.mode, until: NOW } }, { mode: { ...ON.mode, ended: true as const } }, { mode: { ...ON.mode, until: NOW + AUTO_MODE_MAX_MS + HOUR } }];
    let out = 0;
    for (const level of levels) for (const mode of modes) for (const stopped of [false, true]) for (const damaged of [false, true]) {
      const s = state(level, { ...mode, ...(stopped ? { stopped: { at: NOW } } : {}), ...(damaged ? { damaged: true as const } : {}) });
      const chosen = !stopped && (level === 'allow' || (level === 'trust' && mode === ON));
      // Nenhuma, uma e duas travas ao mesmo tempo.
      const applies = LOCKS.filter(([, , scope]) => scope === 'all' || level !== 'allow');
      expect(holdFor(input({ state: s })) === null).toBe(chosen);
      for (const [, a] of applies) for (const [, b] of applies) {
        expect(holdFor(input({ state: s, ...a, ...b }))).not.toBeNull();
        out++;
      }
    }
    expect(out).toBeGreaterThan(25_000);
  });
});

function pilot(o: { state?: AutoState; drafts?: DraftEntry[]; fail?: 'state' | 'exposure' | 'drafts' | 'log' | 'waiting'; onState?: () => void; session?: { waiting?: unknown } } = {}) {
  let t = NOW;
  let current = o.state ?? state('allow');
  const data: Record<string, unknown> = {};
  const session = o.session ?? {};
  const boom = (k: string): void => { if (o.fail === k) throw new Error('fora do ar'); };
  const log = createAutoLog({ now: () => t, load: async () => { boom('log'); return structuredClone(data[AUTO_SENT_KEY]); }, save: async (b) => void (data[AUTO_SENT_KEY] = structuredClone(b)) });
  const p = createAutopilot({
    auto: { state: async () => { boom('state'); const s = current; o.onState?.(); return s; } }, listening: { exposure: async () => { boom('exposure'); return null; } }, log,
    drafts: async () => { boom('drafts'); return o.drafts ?? []; }, bridge: () => ({ connected: true, marks: true }), now: () => t, live: true,
    waiting: { load: async () => { boom('waiting'); return session.waiting; }, save: async (v) => void (session.waiting = [...v]) },
  });
  return { p, log, data, set: (s: AutoState) => (current = s), advance: (ms: number) => (t += ms) };
}
const said = { said: { chats: [] }, replaced: false };

describe('autopilot', () => {
  it('uma proposta que ele não viu (service worker novo), ou qualquer leitura que falha: o clique', async () => {
    const x = pilot();
    expect(await x.p.consider(draft(), [], false)).toBe('restarted');
    x.p.noteProposal(draft(), said);
    expect(await x.p.consider(draft(), [], false)).toBeNull();
    for (const fail of ['state', 'exposure', 'drafts', 'log', 'waiting'] as const) {
      const y = pilot({ fail });
      y.p.noteProposal(draft(), said);
      expect(await y.p.consider(draft(), [], false), fail).toBe(fail === 'log' ? 'count_unreadable' : 'error');
      expect(await y.p.check(send({ auto: true }), [], { halted: false }), fail).toBe(fail === 'log' ? 'count_unreadable' : 'error');
    }
  });

  it('algo muda no meio da decisão: vale o que é agora', async () => {
    let once = true;
    const x = pilot({ onState: () => { if (once) { once = false; x.set(state('allow', { stopped: { at: NOW } })); x.p.touch(); } } });
    x.p.noteProposal(draft(), said);
    expect(await x.p.consider(draft(), [], false)).toBe('stopped');
  });

  it('esperou demais, ou o relógio voltou: o clique; no meio de uma sequência, o tempo não conta', async () => {
    const x = pilot();
    x.p.noteProposal(draft(), said);
    const check = (e: Partial<SendEntry>) => x.p.check(send({ auto: true, ...e }), [], { halted: false });
    expect(await check({})).toBeNull();
    x.advance(AUTO_MAX_WAIT_MS + 1);
    expect(await check({})).toBe('late');
    expect(await check({ sent: ['a'], afterId: 'x' })).toBeNull();
    expect(await check({ approvedAt: NOW + 2 * HOUR })).toBe('late');
  });

  it('o rascunho que o agente tirou continua segurando a conversa, até o usuário agir nela', async () => {
    const x = pilot();
    await x.p.noteDropped(draft());
    x.p.noteProposal(draft(), said);
    expect(await x.p.consider(draft(), [], false)).toBe('replaced');
    x.p.userActed({ chat: 'Beltrano Teste' }, true);
    expect(await x.p.consider(draft(), [], false)).toBe('replaced');
    x.p.userActed(draft(), false);
    expect(await x.p.consider(draft(), [], false)).toBeNull();
  });

  it('um service worker novo ainda sabe quais conversas esperam; estragada, esperam todas as com nível, até o usuário agir', async () => {
    const session: { waiting?: unknown } = {};
    await pilot({ session }).p.noteDropped({ chat: 'FULANA téste' });
    const x = pilot({ session });
    x.p.noteProposal(draft(), said);
    expect(await x.p.consider(draft(), [], false)).toBe('replaced');
    for (const waiting of ['x', [1], null]) {
      const y = pilot({ session: { waiting } });
      y.p.noteProposal(draft(), said);
      expect(await y.p.consider(draft(), [], false)).toBe('replaced');
      y.p.userActed(draft(), false);
      expect(await y.p.consider(draft(), [], false)).toBeNull();
    }
    expect(await x.p.waitingChats()).toEqual(['fulana teste']);
    const z = pilot();
    await z.p.adoptWaiting('x');
    await z.p.adoptWaiting(['fulana teste']);
    z.p.noteProposal(draft(), said);
    expect(await z.p.consider(draft(), [], false)).toBe('replaced');
  });

  it('a ordem é a da fila, e não a da hora: o relógio que volta não põe nada na frente', async () => {
    const x = pilot({ drafts: [draft({ id: 'antes', createdAt: NOW + 5 * 60_000 }), draft()] });
    x.p.noteProposal(draft(), said);
    expect(await x.p.consider(draft(), [], false)).toBe('order');
    const y = pilot();
    y.p.noteProposal(draft(), said);
    expect(await y.p.consider(draft(), [send({ id: 'antes', status: 'failed', createdAt: NOW + 5 * 60_000 })], false)).toBe('order');
    // Já na fila: a que parou antes dela segura; a que parou depois, ou um rascunho que chegou depois, não.
    const me = send({ auto: true });
    expect(await y.p.check(me, [send({ id: 'a', status: 'failed', createdAt: NOW + 1 }), me], { halted: false })).toBe('order');
    expect(await y.p.check(me, [me, send({ id: 'b', status: 'failed', createdAt: NOW - 1 })], { halted: false })).toBeNull();
    const z = pilot({ drafts: [draft({ id: 'depois', createdAt: NOW + 1 })] });
    z.p.noteProposal(draft(), said);
    expect(await z.p.check(me, [me], { halted: false })).toBeNull();
  });

  it('os tetos contam as que já esperam na frente', async () => {
    const x = pilot();
    x.p.noteProposal(draft(), said);
    const ahead = (chat: string, n: number) => Array.from({ length: n }, (_, i) => send({ id: chat + i, chat, auto: true, approvedAt: NOW - 1 }));
    expect(await x.p.consider(draft(), ahead(CHAT, AUTO_CHAT_HOURLY_CAP - 1), false)).toBeNull();
    expect(await x.p.consider(draft(), ahead(CHAT, AUTO_CHAT_HOURLY_CAP), false)).toBe('chat_cap');
    expect(await x.p.consider(draft({ more: ['b'] }), ahead(CHAT, AUTO_CHAT_HOURLY_CAP - 1), false)).toBe('chat_cap');
    expect(await x.p.consider(draft(), ahead('Outra Teste', AUTO_HOURLY_CAP), false)).toBe('hour_cap');
    // As do clique não gastam.
    expect(await x.p.consider(draft(), ahead(CHAT, AUTO_CHAT_HOURLY_CAP).map(({ auto: _a, ...e }) => e), false)).toBeNull();
  });

  it('a última mensagem lida vale por meia hora, e a que o Zap mandou vira a última', () => {
    const x = pilot();
    expect(x.p.seen(CHAT)).toBeUndefined();
    x.p.sent(CHAT, 'M9');
    expect(x.p.seen(CHAT)).toBeUndefined();
    x.p.noteRead(CHAT, 'M1');
    x.p.sent(CHAT, 'M2');
    expect(x.p.seen(CHAT)).toBe('M2');
    x.advance(AUTO_EXPOSURE_MS + 1);
    expect(x.p.seen(CHAT)).toBeUndefined();
  });
});

describe('autolog: os tetos próprios e o que saiu', () => {
  const NONE = { chat: 0, all: 0 };
  async function sendMany(x: ReturnType<typeof pilot>, n: number, chat = CHAT, id = (i: number) => 'p' + i) {
    for (let i = 0; i < n; i++) {
      expect(await x.log.add({ id: id(i), chat })).toBe(true);
      await x.log.settle(id(i), 'sent');
    }
  }
  it('por conversa, ao todo e a janela de uma hora', async () => {
    const x = pilot();
    // As mensagens de uma sequência têm o mesmo id: uma proposta só para a conta das seguidas.
    await sendMany(x, AUTO_CHAT_HOURLY_CAP, CHAT, () => 'p');
    expect(await x.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('chat_cap');
    expect(await x.log.room({ id: 'n', chat: 'Outra Teste', messages: 1 }, NONE)).toBeNull();
    for (const chat of ['Outra Teste', 'Mais Uma', 'E Outra']) await sendMany(x, 9, chat, () => chat);
    expect(await x.log.room({ id: 'n', chat: 'Nova Teste', messages: 1 }, NONE)).toBe('hour_cap');
    x.advance(HOUR + 1);
    expect(await x.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBeNull();
  });

  it('dois robôs: param depois de tantas propostas seguidas, em qualquer ritmo, até o usuário clicar nessa conversa', async () => {
    for (const every of [60_000, 20 * 60_000, AUTO_STREAK_RESET_MS - 1]) {
      const x = pilot();
      let out = 0;
      for (let i = 0; i < 100; i++) {
        x.advance(every);
        if ((await x.log.room({ id: 'p' + i, chat: CHAT, messages: 1 }, NONE)) !== null) continue;
        await x.log.add({ id: 'p' + i, chat: CHAT });
        out++;
      }
      // Recusadas, elas não contam como resposta: a conta só recomeça depois de um silêncio de verdade.
      expect(out, String(every)).toBeLessThanOrEqual(AUTO_STREAK_MAX * Math.ceil((100 * every) / AUTO_STREAK_RESET_MS + 1));
    }
    const x = pilot();
    await sendMany(x, AUTO_STREAK_MAX);
    expect(await x.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('streak');
    await x.log.clicked('Outra Teste');
    expect(await x.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('streak');
    await x.log.clicked(CHAT);
    expect(await x.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBeNull();
  });

  it('o relógio que volta não abre vaga; estragado, vale como cheio por uma hora', async () => {
    const x = pilot();
    await sendMany(x, AUTO_CHAT_HOURLY_CAP, CHAT, () => 'p');
    x.advance(-5 * HOUR);
    expect(await x.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('chat_cap');
    for (const bad of ['x', { v: 2, items: [], streaks: [] }, { v: 1, items: [{ id: 'a', chat: '', at: 1, state: 'sent' }], streaks: [] }, { v: 1, items: [], streaks: [{ chat: CHAT, n: 0, id: 'a', at: 1 }] }, null]) {
      const y = pilot();
      y.data[AUTO_SENT_KEY] = bad;
      expect(parseBook(bad)).toBeNull();
      expect(await y.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('count_unreadable');
      expect(await y.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('count_unreadable');
      // Nem contar por cima apaga o bloqueio.
      expect(await y.log.add({ id: 'n', chat: CHAT })).toBe(false);
      expect(await y.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBe('count_unreadable');
      y.advance(HOUR + 1);
      expect(await y.log.room({ id: 'n', chat: CHAT, messages: 1 }, NONE)).toBeNull();
    }
  });

  it('a lista: a mais nova primeiro, sem as seguradas, com a dúvida, só por uma semana, e nunca o texto', async () => {
    const x = pilot();
    await sendMany(x, 1, 'Velha Teste');
    x.advance(AUTO_LOG_KEEP_MS);
    await x.log.add({ id: 'a', chat: CHAT });
    await x.log.settle('a', 'held');
    await x.log.add({ id: 'b', chat: CHAT });
    expect((await x.log.list()).map((i) => [i.id, i.state])).toEqual([['b', 'going']]);
    x.advance(10 * 60_000);
    expect((await x.log.list()).map((i) => [i.id, i.state])).toEqual([['b', 'unsure']]);
    expect(Object.keys((x.data[AUTO_SENT_KEY] as any).items[0]).sort()).toEqual(['at', 'chat', 'id', 'state']);
  });
});

describe('readwatch: o que os pedidos do agente trazem', () => {
  const ok = (result: unknown) => ({ type: 'response' as const, id: '1', ok: true as const, result });
  const no = { type: 'response' as const, id: '1', ok: false as const, error: { code: 'X', message: 'x' } };
  const ANY = { any: true, chats: [] };
  const ONE = { any: false, chats: [CHAT] };
  it('uma conversa só pelo nome dela, se a lista a mostra sozinha; listas e o que não conhece, qualquer uma; passos do painel e erros, nada', () => {
    const w = createReadWatch();
    expect(w.read({ method: Method.read_messages, params: {} }, ok({ chat: CHAT, messages: [] }), true)).toEqual(ONE);
    expect(w.read({ method: Method.open_chat, params: { name: CHAT } }, ok({ name: CHAT, opened: true }), true)).toEqual(ONE);
    expect(w.read({ method: Method.read_messages, params: {} }, ok({ chat: CHAT, messages: [] }), false)).toEqual(ANY);
    for (const method of [Method.list_chats, Method.lookup_number, 'metodo_novo']) expect(w.read({ method }, ok({}), true), method).toEqual(ANY);
    expect(w.read({ method: Method.open_chat, params: { name: CHAT }, panel: true }, ok({ name: CHAT }), true)).toBeNull();
    expect(w.read({ method: Method.list_chats }, no, true)).toBeNull();
  });
  it('um nome que já apareceu repetido, ou aberto pela posição, nunca mais vale como uma conversa só', () => {
    const a = createReadWatch();
    expect(a.read({ method: Method.open_chat, params: { name: CHAT, index: 2 } }, ok({ name: CHAT, opened: true }), true)).toEqual(ANY);
    expect(a.read({ method: Method.read_messages, params: {} }, ok({ chat: CHAT, messages: [] }), true)).toEqual(ANY);
    const b = createReadWatch();
    b.read({ method: Method.list_chats }, ok({ chats: [{ name: CHAT }, { name: 'Beltrano Teste' }, { name: 'FULANA teste' }] }), false);
    expect(b.read({ method: Method.read_messages, params: {} }, ok({ chat: CHAT, messages: [] }), true)).toEqual(ANY);
    expect(b.read({ method: Method.read_messages, params: {} }, ok({ chat: 'Beltrano Teste', messages: [] }), true)).toEqual({ any: false, chats: ['Beltrano Teste'] });
  });
  it('os métodos que trazem conteúdo são estes: um novo precisa ser pensado', () => {
    const reads = [...KNOWN_METHODS].filter((method) => createReadWatch().read({ method, params: { chat: CHAT } }, ok({}), true) !== null).sort();
    expect(reads).toEqual(['download_audio', 'list_chats', 'lookup_number', 'open_chat', 'quote_message', 'read_messages', 'type_draft']);
  });
  it('a última mensagem só de uma leitura que foi até o fim', () => {
    const r = { chat: CHAT, messages: [{ id: 'M1' }, { id: 'M2' }] };
    const read = (params: object, result: object) => lastRead({ method: Method.read_messages, params }, ok(result));
    expect(read({}, r)).toEqual({ chat: CHAT, lastId: 'M2' });
    for (const [params, result] of [[{ before: 'M9' }, r], [{}, { ...r, notAtBottom: true }], [{}, { ...r, unreadBelow: 1 }], [{}, { ...r, messages: [] }]] as [object, object][]) expect(read(params, result)).toBeNull();
  });
});
