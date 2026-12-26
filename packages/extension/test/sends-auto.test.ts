import { AUTO_QUEUE_MAX, SEND_QUEUE_MAX } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { createAutoControl } from '../src/autosend';
import type { AutoGuard, HoldReason } from '../src/autopilot';
import type { SendReply } from '../src/connection';
import { createDraftQueue } from '../src/drafts';
import { createSendQueue } from '../src/sends';
import type { SendEntry } from '../src/sends';

// Sessão 4.21: cada passo da fila decide sozinho, sem contar com os outros. As travas aqui são de mentira: hold diz o que elas respondem agora, e nada
// avisa a fila quando mudam. Dados inventados.
const T0 = new Date(2026, 2, 12, 15, 30).getTime();
const CHAT = 'Fulana Teste';
const ok = (lastId?: string): SendReply => ({ ok: true, outcome: { ok: true, opened: { name: CHAT, opened: true }, sent: { chat: CHAT, sent: true, verified: true, durationMs: 1, ...(lastId ? { lastId } : {}) } } });
const refused = (code: string, o: object = {}): SendReply => ({ ok: true, outcome: { ok: false, stage: 'send', error: { code, message: 'x' }, quote: 'none', typedLeft: true, ...o }, boxCleared: true }) as SendReply;

function setup(o: { texts?: string[] } = {}) {
  let t = T0;
  let n = 0;
  const w = { hold: null as HoldReason | null, count: null as HoldReason | null, seen: undefined as string | undefined, settled: [] as string[], checks: 0, held: 0 };
  const drafts = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, now: () => t, newId: () => 'd' + ++n });
  const guard: AutoGuard = {
    consider: async () => w.hold, check: async () => { w.checks++; return w.hold; }, count: async () => w.count, settle: async (id, s) => void w.settled.push(id + ':' + s),
    userActed: () => {}, seen: () => w.seen, sent: (_c, id) => void (w.seen = id),
  };
  const sends = createSendQueue({
    store: { load: async () => ({}), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts, now: () => t, random: () => 0, digest: async () => 'a'.repeat(64),
    newTicket: () => 'chave-de-teste-' + String(++n).padStart(4, '0'), guard, onHold: () => void w.held++,
  });
  let reply: ((r: SendReply) => void) | undefined;
  const calls: { ticket: string; text: string; automatic: unknown }[] = [];
  const tick = () => sends.tick({ connected: true, acceptBusy: () => false, send: (ticket, d, automatic) => { calls.push({ ticket, text: d.text, automatic }); return new Promise((r) => (reply = r)); } });
  const propose = async (chat = CHAT, texts = o.texts ?? ['Oi']) => {
    const r = await drafts.propose({ chat, text: texts[0], ...(texts.length > 1 ? { more: texts.slice(1) } : {}) });
    if (!r.ok) throw new Error(r.error.code);
    return { id: r.value.id, held: await sends.approveAuto(r.value.id) };
  };
  /** Proposto, começado e com a conversa aberta. */
  const running = async (open = CHAT) => {
    const { id } = await propose();
    t += 60_000;
    const { started } = await tick();
    if (open) await sends.noteOpened(open);
    const ticket = () => calls.at(-1)!.ticket;
    return { id, done: started!.done, authorize: (chat = CHAT) => sends.authorize({ chat, ticket: ticket() }), end: async (r: SendReply) => { reply!(r); await started!.done; } };
  };
  const state = async () => ({ drafts: (await drafts.state()).drafts.map((d) => [d.text, d.held]), sends: (await sends.state()).sends.map((e) => [e.text, e.status, e.auto === true]), halted: (await sends.state()).halted?.code });
  return { w, drafts, sends, tick, propose, running, state, calls, advance: (ms: number) => (t += ms) };
}

describe('cada passo decide de novo', () => {
  it('na entrada, no começo, no authorize e na última pergunta; a chave é de uso único e só dele', async () => {
    const s = setup();
    s.w.hold = 'data';
    expect((await s.propose()).held).toBe('data');
    expect((await s.state()).sends).toEqual([]);

    const b = setup();
    await b.propose();
    b.advance(60_000);
    b.w.hold = 'stopped';
    expect((await b.tick()).started).toBeUndefined();
    expect(await b.state()).toEqual({ drafts: [['Oi', 'stopped']], sends: [], halted: undefined });

    const c = setup();
    const r1 = await c.running();
    c.w.hold = 'stopped';
    expect(await r1.authorize()).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    await r1.end(refused('AUTO_HELD'));
    expect(await c.state()).toEqual({ drafts: [['Oi', 'stopped']], sends: [], halted: undefined });

    const d = setup();
    const r2 = await d.running();
    const v = await r2.authorize();
    if (!v.ok || !('gate' in v.value)) throw new Error('sem chave');
    expect(await d.sends.gate('outra-chave-de-teste')).toBe(false);
    d.w.hold = 'none';
    expect(await d.sends.gate(v.value.gate)).toBe(false);
    d.w.hold = null;
    expect(await d.sends.gate(v.value.gate)).toBe(false);
    await r2.end(refused('AUTO_HELD'));
    expect((await d.state()).drafts).toEqual([['Oi', 'none']]);
    expect(d.w.settled).toEqual(['d1:held']);

    const e = setup();
    const r3 = await e.running();
    const y = await r3.authorize();
    expect(await e.sends.gate(y.ok && 'gate' in y.value ? y.value.gate : '')).toBe(true);
    await r3.end(ok('M1'));
    expect(e.w.settled).toEqual(['d1:sent']);
    expect(e.calls).toEqual([{ ticket: expect.any(String), text: 'Oi', automatic: true }]);
  });

  it('a mensagem é contada antes de liberar; sem conseguir contar, não sai', async () => {
    const s = setup();
    const r = await s.running();
    s.w.count = 'count_unreadable';
    expect(await r.authorize()).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    await r.end(refused('AUTO_HELD'));
    expect((await s.state()).drafts).toEqual([['Oi', 'count_unreadable']]);
  });

  it.each([['nenhuma aberta com unique', '', CHAT], ['aberta outra', 'Beltrano Teste', CHAT], ['digitada em outra que só difere em maiúsculas', CHAT, 'fulana teste']])('%s: o Enter não é liberado', async (_n, opened, typed) => {
    const s = setup();
    const r = await s.running(opened);
    expect(await r.authorize(typed)).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    await r.end(refused('AUTO_HELD'));
    expect((await s.state()).drafts).toEqual([['Oi', 'title']]);
  });

  it('o open_chat e a digitação valem pela fila, não pelo que a bridge pede; segurado, param', async () => {
    const s = setup();
    s.w.seen = 'M7';
    const r = await s.running();
    expect(await s.sends.openStep({ name: 'Beltrano Teste', index: 3, allowUnread: true, allowMarked: true, verifyRow: false })).toEqual({
      ok: true, value: { name: CHAT, index: undefined, allowUnread: false, allowMarked: false, verifyRow: true, unique: true },
    });
    expect(await s.sends.typeStep()).toEqual({ ok: true, value: { stoppable: true } });
    expect(await s.sends.typeAfter({ chat: CHAT, text: 'Oi' })).toBe('M7');
    s.w.hold = 'read';
    await s.sends.review();
    expect(s.w.held).toBe(1);
    expect(await s.sends.openStep({ name: CHAT })).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    expect(await s.sends.typeStep()).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    // Segurado, continua: a trava que abre no meio não o solta.
    s.w.hold = null;
    expect(await r.authorize()).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
  });
});

describe('como termina', () => {
  it.each<[string, string, object, HoldReason | null]>([
    ['não lida', 'CHAT_UNREAD', { stage: 'open', typedLeft: undefined }, 'unread'], ['repetida', 'CHAT_AMBIGUOUS', { stage: 'open', typedLeft: undefined }, 'ambiguous'],
    ['a conversa andou, na digitação', 'SEQUENCE_INTERRUPTED', { stage: 'type', typedLeft: undefined }, 'moved'],
    ['um texto do usuário na caixa', 'DRAFT_EXISTS', { stage: 'type', typedLeft: undefined }, 'box'], ['uma resposta do usuário na caixa', 'QUOTE_PENDING', { stage: 'type', typedLeft: undefined }, 'box'],
    ['a digitação parou no meio', 'DRAFT_INTERRUPTED', { stage: 'type' }, null],
    ['outra falha', 'SEND_MISMATCH', {}, null], ['não dá para saber', 'AUTO_HELD', { unknown: true }, null], ['ficou uma citação', 'AUTO_HELD', { quote: 'kept' }, null],
  ])('%s: volta aos rascunhos só com a certeza de que nada saiu nem ficou na caixa; senão, a fila para', async (_n, code, o, held) => {
    const s = setup();
    const r = await s.running();
    await r.authorize();
    await r.end(refused(code, o));
    const st = await s.state();
    if (held) expect(st).toEqual({ drafts: [['Oi', held]], sends: [], halted: undefined });
    else expect(st).toEqual({ drafts: [], sends: [['Oi', 'failed', false]], halted: code });
  });
  it('o texto que ficou na caixa também para a fila', async () => {
    const s = setup();
    const r = await s.running();
    const { boxCleared: _b, ...left } = refused('AUTO_HELD') as { boxCleared?: true };
    await r.end(left as SendReply);
    expect(await s.state()).toMatchObject({ sends: [['Oi', 'failed', false]], halted: 'AUTO_HELD' });
  });
  it('sem lugar nos rascunhos: fica parada na fila de envios, sem parar os outros, e nunca sai', async () => {
    const s = setup();
    await s.propose();
    await s.drafts.propose({ chat: CHAT, text: 'outra' });
    s.w.hold = 'stopped';
    await s.sends.review();
    expect(await s.state()).toEqual({ drafts: [['outra', undefined]], sends: [['Oi', 'failed', false]], halted: undefined });
    s.w.hold = null;
    s.advance(60_000);
    expect((await s.tick()).started).toBeUndefined();
    expect(((await s.sends.state()).sends[0] as SendEntry).held).toBe('stopped');
  });
  it('a que volta leva junto as que esperavam atrás dela na mesma conversa, e só elas; também quando o usuário a para', async () => {
    for (const how of ['review', 'cancel'] as const) {
      const s = setup();
      const a = await s.propose(CHAT, ['um']);
      await s.propose(CHAT, ['dois']);
      await s.propose('Beltrano Teste', ['outra']);
      if (how === 'cancel') await s.sends.cancel(a.id);
      else {
        // Só a primeira não pode mais; o relógio voltou, e nada disso depende da hora.
        s.advance(-10 * 60_000);
        const old = s.w.hold;
        s.w.hold = 'moved';
        const once = s.sends.review();
        s.w.hold = 'moved';
        await once;
        s.w.hold = old;
      }
      const st = await s.state();
      expect(st.drafts[0], how).toEqual(['um', how === 'cancel' ? 'cancelled' : 'moved']);
      expect(st.sends.find((x) => x[0] === 'dois'), how).toEqual(['dois', 'failed', false]);
      if (how === 'cancel') expect(st.sends.find((x) => x[0] === 'outra')).toEqual(['outra', 'approved', true]);
    }
  });
  it('as sem clique nunca enchem a fila: sobra lugar para o clique', async () => {
    const s = setup();
    for (let i = 0; i < AUTO_QUEUE_MAX; i++) expect((await s.propose('Conversa ' + i)).held).toBeNull();
    expect((await s.propose('Mais Uma')).held).toBe('queue_full');
    const d = (await s.drafts.state()).drafts[0]!;
    // Nem as que voltaram a pedir o clique sem caber nos rascunhos.
    await s.drafts.propose({ chat: 'Conversa 0', text: 'outra' });
    s.w.hold = 'stopped';
    await s.sends.review();
    s.w.hold = null;
    // Até os rascunhos encherem.
    for (let i = 0; i < SEND_QUEUE_MAX; i++) await s.propose('Nova ' + i).catch(() => {});
    expect((await s.sends.state()).sends.length).toBeLessThanOrEqual(AUTO_QUEUE_MAX);
    expect(await s.sends.approve(d.id, d.text)).toMatchObject({ ok: true });
  });
  it('nenhuma passa na frente de outra da mesma conversa, nem a do clique', async () => {
    const s = setup();
    await s.propose(CHAT, ['um']);
    const d = await s.drafts.propose({ chat: CHAT, text: 'dois' });
    await s.sends.approve(d.ok ? d.value.id : '', 'dois');
    // A do clique espera menos, e já poderia sair; e o relógio voltar não troca a ordem.
    s.advance(8_000);
    expect((await s.tick()).started).toBeUndefined();
    s.advance(60_000);
    await s.tick();
    expect(s.calls.map((c) => c.text)).toEqual(['um']);
  });
});

describe('o que o usuário pede vale no instante do clique', () => {
  it('parar, desligar e mudar um nível avisam antes de qualquer await', () => {
    const area = { get: () => new Promise<unknown>(() => {}), set: () => new Promise<void>(() => {}), remove: () => new Promise<void>(() => {}) };
    let asked = 0;
    const c = createAutoControl({ local: area, session: area, onAsk: () => void asked++ });
    void c.stopAll();
    expect(asked).toBe(1);
    void c.turnOff();
    expect(asked).toBe(2);
    void c.setLevel({ ref: { kind: 'chat', name: CHAT }, was: null, level: 'ask' });
    expect(asked).toBe(3);
  });
});
