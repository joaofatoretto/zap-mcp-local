import { QUEUE_KEEP_MS, SEND_APPROVAL_TTL_MS } from '@zap/shared';
import type { NumberProfile } from '@zap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueReply, SendReply } from '../src/connection';
import { DRAFTS_KEY, LAST_ACCEPT_KEY, createDraftQueue } from '../src/drafts';
import { NUMBER_CHECKS_KEY, createNumberChecks } from '../src/numberchecks';
import {
  QUEUE_ALIVE_KEY, QUEUE_HANDOFF_KEY, QUEUE_LEDGER_KEY, QUEUE_PENDING_KEY, RELOAD_GIVE_UP_MS, createQueueKeeper, openQueue, queueNoticeText, sealQueue,
} from '../src/queuekeeper';
import type { KeyValueStore } from '../src/queuekeeper';
import { SEND_LOST, SEND_QUEUE_KEY, SEND_RELOADED, createSendQueue } from '../src/sends';

// Dados inventados.
const SECRET = 'texto-secreto-do-rascunho';
const CHAT = 'Fulana Inventada';
const T0 = new Date(2026, 2, 12, 15, 30).getTime();
const NUMBER = '+5511900000001';
const PROFILE: NumberProfile = { title: '+55 11 90000-0001', subtitle: '~Beltrana Inventada' };

const store = (m: Map<string, unknown>, fail: { set?: boolean; remove?: boolean } = {}): KeyValueStore => ({
  get: async (k) => structuredClone(m.get(k)),
  set: async (items) => {
    if (fail.set) throw new Error('disco');
    for (const [k, v] of Object.entries(items)) m.set(k, structuredClone(v));
  },
  remove: async (k) => {
    if (fail.remove) throw new Error('disco');
    m.delete(k);
  },
});

/** O Chrome e a bridge de mentira, que sobrevivem ao service worker. */
function world() {
  const w = {
    t: T0,
    local: new Map<string, unknown>(),
    session: new Map<string, unknown>(),
    /** Tudo o que já passou pelo disco. */
    disk: [] as string[],
    bridge: null as { ref: string; blob: string } | null,
    /** Tudo o que a bridge viu. */
    seen: [] as { ref: string; blob: string }[],
    link: 'ready' as 'offline' | 'unable' | 'ready',
    failLocal: {} as { set?: boolean; remove?: boolean },
    takeReply: undefined as QueueReply | undefined,
    reloads: 0,
    tabBusy: false,
    ids: 0,
  };
  const inner = store(w.local, w.failLocal);
  const local: KeyValueStore = { ...inner, set: async (items) => { w.disk.push(JSON.stringify(items)); return inner.set(items); } };
  /** Um service worker novo, com as filas de verdade. */
  const worker = () => {
    const session = store(w.session);
    const queue = createDraftQueue({
      now: () => w.t, newId: () => 'id-' + ++w.ids, sendBusy: () => sends.busy() || keeper.closing(), numbers, sendNumbers: () => sends.newNumbers(),
      store: {
        load: async () => { await keeper.ready(); return { drafts: w.session.get(DRAFTS_KEY), lastAccept: w.session.get(LAST_ACCEPT_KEY) }; },
        save: (s) => { keeper.noteDrafts(s); w.session.set(DRAFTS_KEY, structuredClone(s.drafts)); if (s.lastAccept) w.session.set(LAST_ACCEPT_KEY, s.lastAccept); },
      },
    });
    const sends = createSendQueue({
      now: () => w.t, random: () => 0, drafts: queue,
      store: {
        load: async () => { await keeper.ready(); return structuredClone(w.session.get(SEND_QUEUE_KEY)); },
        save: (s) => { keeper.noteSends(s); w.session.set(SEND_QUEUE_KEY, structuredClone(s)); },
      },
      countStore: { load: async () => w.local.get('sendCount'), save: (c) => void w.local.set('sendCount', c) },
      newNumberCountStore: { load: async () => w.local.get('newNumbers'), save: (c) => void w.local.set('newNumbers', c) },
    });
    const keeper = createQueueKeeper({
      now: () => w.t, local, session,
      snapshot: async () => ({ sends: await sends.snapshot(), drafts: await queue.state(), checks: await numbers.snapshot() }),
      adopt: async (raw) => {
        await numbers.adopt(raw.checks);
        return { sends: await sends.adopt(raw.sends), drafts: await queue.adopt(raw.drafts) };
      },
      busy: () => w.tabBusy || sends.busy() || queue.busy(),
      link: () => w.link,
      keep: async (ref, blob) => { w.bridge = { ref, blob }; w.seen.push(w.bridge); return { ok: true }; },
      take: async (ref) => {
        if (w.takeReply) return w.takeReply;
        const blob = w.bridge?.ref === ref ? w.bridge.blob : undefined;
        if (blob !== undefined) w.bridge = null;
        return { ok: true, ...(blob === undefined ? {} : { blob }) };
      },
      reload: () => { w.reloads++; w.session.clear(); },
    });
    return { queue, sends, keeper };
  };
  const numbers = createNumberChecks({
    now: () => w.t,
    store: { load: async () => w.session.get(NUMBER_CHECKS_KEY), save: (c) => void w.session.set(NUMBER_CHECKS_KEY, c) },
    countStore: { load: async () => undefined, save: () => {} },
  });
  return { w, worker, numbers };
}

type Worker = ReturnType<ReturnType<typeof world>['worker']>;
async function propose(k: Worker, chat = CHAT, text = SECRET): Promise<string> {
  const r = await k.queue.propose({ chat, text });
  if (!r.ok) throw new Error(r.error.code);
  return r.value.id;
}
async function approve(k: Worker, chat = CHAT, text = SECRET): Promise<string> {
  const id = await propose(k, chat, text);
  const r = await k.sends.approve(id, text);
  if (!r.ok) throw new Error(r.error.code);
  return id;
}
/** O agendador, bem depois de toda espera. Devolve os envios que ele mandou à bridge. */
async function ticks(w: { t: number }, k: Worker, after = 10 * 60_000): Promise<string[]> {
  w.t += after;
  const sent: string[] = [];
  await k.sends.tick({ connected: true, acceptBusy: () => false, send: async (_t, d) => { sent.push(d.chat); return { ok: false, code: 'DISCONNECTED' }; } });
  return sent;
}

afterEach(() => { vi.useRealTimers(); });

describe('a fila do painel numa recarga da extensão', () => {
  it('lost (sessão 4.21): enquanto a cópia não volta, com algo perdido, ou com um envio no meio; e só até o usuário dispensar o aviso', async () => {
    const { w, worker } = world();
    const a = worker();
    expect(await a.keeper.lost()).toBe(false);
    await propose(a);
    await a.keeper.reload();
    const b = worker();
    expect(await b.keeper.lost()).toBe(true);
    await b.keeper.settle();
    expect(await b.keeper.lost()).toBe(false);
    w.session.clear();
    const c = worker();
    expect(await c.keeper.lost()).toBe(true);
    await c.keeper.dismissNotice();
    expect(await c.keeper.lost()).toBe(false);
    // Um envio que estava no meio, mesmo sem nada na conta.
    w.session.clear();
    w.local.set(QUEUE_LEDGER_KEY, { drafts: 0, sends: 0, busy: 'send' });
    expect(await worker().keeper.lost()).toBe(true);
  });

  it('o rascunho volta igual, uma vez só; nenhum texto passa pelo disco nem aberto pela bridge', async () => {
    const { w, worker } = world();
    const a = worker();
    const id = await propose(a);
    const before = (await a.queue.state()).drafts;
    expect(await a.keeper.reload()).toEqual({ ok: true, value: { reloading: true, kept: { drafts: 1, sends: 0 } } });
    expect(w.reloads).toBe(1);

    const b = worker();
    await b.keeper.settle();
    expect((await b.queue.state()).drafts).toEqual(before);
    expect(before[0]!.id).toBe(id);
    // Voltou inteiro e sem envio nenhum: sem aviso.
    expect(await b.keeper.notice()).toBeUndefined();
    await b.keeper.settle();
    expect((await b.queue.state()).drafts).toHaveLength(1);

    const outside = JSON.stringify([w.disk, w.seen, [...w.local]]);
    expect(outside).not.toContain(SECRET);
    expect(outside).not.toContain(CHAT);
    expect(w.local.has(QUEUE_HANDOFF_KEY)).toBe(false);
    expect(w.bridge).toBeNull();
  });

  it('a chave sai do disco antes de qualquer pedido à bridge, e um segundo service worker não traz nada de novo', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    await a.keeper.reload();
    const copy = { bridge: w.bridge, record: structuredClone(w.local.get(QUEUE_HANDOFF_KEY)) };
    expect(copy.record).toBeDefined();
    w.link = 'offline';
    const b = worker();
    await b.keeper.settle();
    expect(w.local.has(QUEUE_HANDOFF_KEY)).toBe(false);
    expect(queueNoticeText((await b.keeper.notice())!)).toContain('trazendo de volta 1 rascunho');
    // Dormiu e acordou antes de a bridge voltar: a chave estava na memória da sessão.
    w.link = 'ready';
    const c = worker();
    await c.keeper.settle();
    expect((await c.queue.state()).drafts).toHaveLength(1);
    // O usuário descarta; a bridge entrega de novo o mesmo texto (ou o disco volta atrás): nada reaparece nesta sessão.
    await c.queue.discard((await c.queue.state()).drafts[0]!.id);
    w.bridge = copy.bridge;
    w.local.set(QUEUE_HANDOFF_KEY, copy.record);
    const d = worker();
    await d.keeper.settle();
    expect((await d.queue.state()).drafts).toEqual([]);
    expect(w.local.has(QUEUE_HANDOFF_KEY)).toBe(false);
  });

  it('um envio aprovado volta sem aprovação: não sai sozinho nem com retomar; voltado aos rascunhos e aprovado de novo, sai', async () => {
    const { w, worker } = world();
    const a = worker();
    const id = await approve(a);
    await a.keeper.reload();
    const b = worker();
    await b.keeper.settle();
    const s = await b.sends.state();
    expect(s.sends).toMatchObject([{ id, status: 'failed', error: { code: SEND_RELOADED }, text: SECRET }]);
    expect(s.halted).toBeUndefined();
    await b.sends.resume();
    expect(await ticks(w, b)).toEqual([]);
    expect(queueNoticeText((await b.keeper.notice())!)).toBe(
      'A extensão se recarregou e trouxe de volta 1 envio. Nenhum deles sai sozinho: os que iam sair precisam do seu clique em Enviar.');
    await b.sends.cancel(id);
    expect((await b.sends.approve(id, SECRET)).ok).toBe(true);
    expect(await ticks(w, b, SEND_APPROVAL_TTL_MS / 2)).toEqual([CHAT]);
  });

  it('com um envio saindo, um aceite digitando ou uma ação na aba, recusa e nada muda; o bilhete continua valendo', async () => {
    const { w, worker } = world();
    const a = worker();
    await approve(a);
    w.t += 10 * 60_000;
    let answer!: (r: SendReply) => void;
    let ticket = '';
    const r = await a.sends.tick({ connected: true, acceptBusy: () => false, send: (t) => { ticket = t; return new Promise((res) => { answer = res; }); } });
    expect(r.started).toBeDefined();
    for (const force of [false, true]) expect(await a.keeper.reload(force)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(a.keeper.closing()).toBe(false);
    expect((await a.sends.authorize({ chat: CHAT, ticket })).ok).toBe(true);
    answer({ ok: false, code: 'DISCONNECTED' });
    await r.started!.done;
    w.tabBusy = true;
    expect(await a.keeper.reload()).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    w.tabBusy = false;
    expect(w.reloads).toBe(0);
    expect((await a.keeper.reload()).ok).toBe(true);
  });

  it('um "sending" que chegasse na cópia volta incerto, com a fila parada; um "accepting", com o aviso de conferir a caixa', async () => {
    const { worker } = world();
    const a = worker();
    await approve(a);
    await propose(a, 'Beltrano Inventado');
    const snap = { sends: await a.sends.snapshot(), drafts: await a.queue.state() };
    snap.sends.sends[0]!.status = 'sending';
    snap.drafts.drafts[0]!.status = 'accepting';
    const b = world().worker();
    expect(await b.sends.adopt(snap.sends)).toBe(1);
    expect(await b.queue.adopt(snap.drafts)).toBe(1);
    expect(await b.sends.state()).toMatchObject({ sends: [{ status: 'failed', error: { code: SEND_LOST } }], halted: { code: SEND_LOST } });
    expect((await b.queue.state()).drafts).toMatchObject([{ status: 'failed', error: { message: expect.stringContaining('Confira a caixa') } }]);
    // De novo: nada se repete.
    expect(await b.sends.adopt(snap.sends)).toBe(0);
    expect(await b.queue.adopt(snap.drafts)).toBe(0);
    expect((await b.sends.state()).sends).toHaveLength(1);
  });

  it('uma parada e as consultas de número também atravessam; a validade da consulta não recomeça', async () => {
    const { w, worker, numbers } = world();
    const a = worker();
    await numbers.record(NUMBER, PROFILE);
    await approve(a);
    const sent = await ticks(w, a);
    expect(sent).toEqual([CHAT]);
    await vi.waitFor(async () => expect((await a.sends.state()).halted?.code).toBe('EXTENSION_DISCONNECTED'));
    await a.keeper.reload();
    const b = worker();
    await b.keeper.settle();
    expect((await b.sends.state()).halted?.code).toBe('EXTENSION_DISCONNECTED');
    expect(await numbers.find(NUMBER)).toEqual(PROFILE);
    w.t = T0 + 31 * 60_000;
    expect(await numbers.find(NUMBER)).toBeUndefined();
  });

  it('a bridge que não guarda: recusa a recarga com algo no painel; com force, ou sem nada, recarrega, e o painel diz o que se perdeu', async () => {
    const { w, worker } = world();
    w.link = 'unable';
    const a = worker();
    await propose(a);
    await approve(a, 'Beltrano Inventado');
    const r = await a.keeper.reload();
    expect(r).toMatchObject({ ok: false, error: { code: 'QUEUE_NOT_KEPT', message: expect.stringContaining('rascunhos: 1; envios: 1') } });
    expect(JSON.stringify(r)).not.toContain('Inventad');
    expect([w.reloads, a.keeper.closing(), w.local.has(QUEUE_HANDOFF_KEY)]).toEqual([0, false, false]);
    expect(await a.keeper.reload(true)).toEqual({ ok: true, value: { reloading: true } });
    const b = worker();
    const text = queueNoticeText((await b.keeper.notice())!);
    expect(text).toContain('perdeu 1 rascunho e 1 envio');
    expect(text).toContain('não vão mais sair');
    await b.keeper.dismissNotice();
    expect(await b.keeper.notice()).toBeUndefined();
    expect((await b.keeper.reload()).ok).toBe(true);
  });

  it('recarga à mão, ou o Chrome fechado: avisa quantos se perderam e se havia um envio no meio', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a, 'Beltrano Inventado');
    await approve(a);
    w.t += 10 * 60_000;
    await a.sends.tick({ connected: true, acceptBusy: () => false, send: () => new Promise(() => {}) });
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toEqual({ drafts: 1, sends: 1, busy: 'send' }));
    w.session.clear();
    const b = worker();
    const n = (await b.keeper.notice())!;
    expect(n).toMatchObject({ state: 'done', lost: { drafts: 1, sends: 1 }, busy: 'send' });
    expect(queueNoticeText(n)).toContain('confira no WhatsApp se a mensagem saiu');
    // O aviso não se repete na próxima vez, e o service worker que só dormiu não avisa nada.
    await b.keeper.dismissNotice();
    await worker().keeper.ready();
    expect(await worker().keeper.notice()).toBeUndefined();
    w.session.clear();
    expect(await worker().keeper.notice()).toBeUndefined();
  });

  it('um aviso de perda não dispensado atravessa a recarga seguinte', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toMatchObject({ drafts: 1 }));
    w.session.clear();
    const b = worker();
    await propose(b, 'Beltrano Inventado');
    await b.keeper.reload();
    const c = worker();
    await c.keeper.settle();
    expect(await c.keeper.notice()).toMatchObject({ state: 'done', lost: { drafts: 1, sends: 0 } });
    expect((await c.queue.state()).drafts).toHaveLength(1);
  });

  it.each<[string, (w: ReturnType<typeof world>['w']) => void]>([
    ['a bridge reiniciou no meio', (w) => { w.bridge = null; }],
    ['o texto selado foi mudado', (w) => { w.bridge!.blob = (w.bridge!.blob[0] === 'A' ? 'B' : 'A') + w.bridge!.blob.slice(1); }],
    ['não é texto selado', (w) => { w.bridge!.blob = btoa(JSON.stringify({ drafts: { drafts: [] } })); }],
    ['a bridge não respondeu', (w) => { w.takeReply = { ok: false, code: 'TIMEOUT' }; }],
    ['uma bridge que não sabe guardar', (w) => { w.link = 'unable'; }],
    ['passou do prazo sem conexão', (w) => { w.link = 'offline'; w.t += QUEUE_KEEP_MS + 1; }],
  ])('nada volta e o painel diz quantos se perderam: %s', async (_name, breakIt) => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    await a.keeper.reload();
    breakIt(w);
    const b = worker();
    await b.keeper.settle();
    expect((await b.queue.state()).drafts).toEqual([]);
    expect(await b.keeper.notice()).toMatchObject({ state: 'done', lost: { drafts: 1, sends: 0 } });
    expect(w.session.get(QUEUE_PENDING_KEY) ?? null).toBeNull();
  });

  it('a conexão cai no pedido: espera a próxima, sem dar por perdido', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    await a.keeper.reload();
    const b = worker();
    w.takeReply = { ok: false, code: 'DISCONNECTED' };
    await b.keeper.settle();
    expect(await b.keeper.notice()).toMatchObject({ state: 'waiting', drafts: 1 });
    // Outra recarga antes de a fila voltar perderia tudo: recusada.
    expect(await b.keeper.reload(true)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    w.takeReply = undefined;
    await b.keeper.settle();
    expect((await b.queue.state()).drafts).toHaveLength(1);
  });

  it('sem conseguir apagar a chave do disco, ela não é usada', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    await a.keeper.reload();
    w.failLocal.remove = true;
    const b = worker();
    await b.keeper.settle();
    expect((await b.queue.state()).drafts).toEqual([]);
    expect(await b.keeper.notice()).toMatchObject({ lost: { drafts: 1 } });
  });

  it('sem conseguir guardar a chave, recusa a recarga', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    w.failLocal.set = true;
    expect(await a.keeper.reload()).toMatchObject({ ok: false, error: { code: 'QUEUE_NOT_KEPT' } });
    expect((await a.queue.state()).drafts).toHaveLength(1);
  });

  it('se o Chrome não recarregar, a extensão volta a aceitar ações e a chave sai do disco', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    vi.useFakeTimers();
    await a.keeper.reload();
    expect(a.keeper.closing()).toBe(true);
    await vi.advanceTimersByTimeAsync(RELOAD_GIVE_UP_MS);
    expect(a.keeper.closing()).toBe(false);
    expect(w.local.has(QUEUE_HANDOFF_KEY)).toBe(false);
  });

  it('o selo: cada recarga tem a sua chave, e o texto de uma não abre na outra', async () => {
    const one = await sealQueue({ x: SECRET });
    const two = await sealQueue({ x: SECRET });
    expect(await openQueue(one.ref, one.key, one.blob)).toEqual({ x: SECRET });
    expect(one.key).not.toBe(two.key);
    await expect(openQueue(two.ref, two.key, one.blob)).rejects.toThrow();
    await expect(openQueue(two.ref, one.key, one.blob)).rejects.toThrow();
  });

  it('um envio e um aceite que já tinham passado pela porta não começam com a recarga decidida', async () => {
    const { w, worker } = world();
    const a = worker();
    await approve(a);
    const other = await propose(a, 'Beltrano Inventado');
    w.t += 10 * 60_000;
    const sent: string[] = [];
    // Tudo começa junto, antes de a porta fechar: a recarga é decidida enquanto o agendador ainda lê o storage.
    const reload = a.keeper.reload();
    while (!a.keeper.closing()) await Promise.resolve();
    const tick = a.sends.tick({
      connected: true, acceptBusy: () => a.queue.busy() || a.keeper.closing(), send: async (_t, d) => { sent.push(d.chat); return { ok: false, code: 'DISCONNECTED' }; },
    });
    const accept = a.queue.accept(other, async () => { sent.push('aceite'); return { ok: false, code: 'DISCONNECTED' }; });
    expect((await reload).ok).toBe(true);
    expect((await tick).started).toBeUndefined();
    expect((await accept).ok).toBe(false);
    expect(sent).toEqual([]);
  });

  it('um service worker que morreu no meio de um envio não esquece que havia um, mesmo com a fila mudando depois', async () => {
    const { w, worker } = world();
    const a = worker();
    await approve(a);
    w.t += 10 * 60_000;
    await a.sends.tick({ connected: true, acceptBusy: () => false, send: () => new Promise(() => {}) });
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toMatchObject({ busy: 'send' }));
    const b = worker();
    await propose(b, 'Beltrano Inventado');
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toMatchObject({ drafts: 1, busy: 'send' }));
    w.session.clear();
    expect(await worker().keeper.notice()).toMatchObject({ lost: { drafts: 1, sends: 1 }, busy: 'send' });
  });

  it('... nem quando a recarga leva esse envio e a bridge perde a cópia', async () => {
    const { w, worker } = world();
    const a = worker();
    await approve(a);
    w.t += 10 * 60_000;
    await a.sends.tick({ connected: true, acceptBusy: () => false, send: () => new Promise(() => {}) });
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toMatchObject({ busy: 'send' }));
    const b = worker();
    expect((await b.keeper.reload()).ok).toBe(true);
    w.bridge = null;
    const c = worker();
    await c.keeper.settle();
    expect(await c.keeper.notice()).toMatchObject({ lost: { sends: 1 }, busy: 'send' });
  });

  it('o aviso de perda não dispensado sobrevive a fechar o Chrome de novo; dispensado, não volta', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toMatchObject({ drafts: 1 }));
    for (let i = 0; i < 2; i++) {
      w.session.clear();
      expect(await worker().keeper.notice()).toMatchObject({ lost: { drafts: 1, sends: 0 } });
    }
    const c = worker();
    await c.keeper.dismissNotice();
    await vi.waitFor(() => expect(w.local.get(QUEUE_LEDGER_KEY)).toEqual({ drafts: 0, sends: 0 }));
    w.session.clear();
    expect(await worker().keeper.notice()).toBeUndefined();
  });

  it('recarga recusada depois da cópia: a bridge não fica com ela', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    w.failLocal.set = true;
    expect((await a.keeper.reload()).ok).toBe(false);
    expect(w.seen).toHaveLength(1);
    await vi.waitFor(() => expect(w.bridge).toBeNull());
  });

  it('storage da sessão marcado: a fila que ainda está nele é a que vale', async () => {
    const { w, worker } = world();
    const a = worker();
    await propose(a);
    expect(w.session.get(QUEUE_ALIVE_KEY)).toBe(true);
    const b = worker();
    await b.keeper.settle();
    expect((await b.queue.state()).drafts).toHaveLength(1);
    expect(await b.keeper.notice()).toBeUndefined();
  });
});
