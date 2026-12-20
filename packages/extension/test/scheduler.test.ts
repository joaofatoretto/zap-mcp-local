import { SEND_FIRST_DELAY_MIN_MS, SEND_GAP_MIN_MS, SEND_HOURLY_CAP, SEND_HOUR_WINDOW_MS, chatNameKey } from '@zap/shared';
import type { DraftPayload, SendFlowOutcome } from '@zap/shared';
import { describe, expect, it, vi } from 'vitest';
import type { ConnectionState, SendReply } from '../src/connection';
import { createDraftQueue } from '../src/drafts';
import { MAX_SEND_TIMER_MS, SEND_TIMER_SLACK_MS, createSendScheduler } from '../src/scheduler';
import { createSendQueue, sendDay } from '../src/sends';
import type { TickContext, TickResult } from '../src/sends';

// Dados inventados.
const T0 = new Date(2026, 2, 12, 15, 30).getTime();

/** Deixa as promessas pendentes andarem (sem esperar tempo de verdade). */
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

/** Relógio e timers falsos: advance dispara os timers vencidos na ordem, com o relógio parado no instante de cada um. */
function fakeClock() {
  let t = T0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const created: { id: number; ms: number }[] = [];
  const cleared: number[] = [];
  return {
    now: () => t,
    setTimeout: (fn: () => void, ms: number): unknown => {
      const id = ++seq;
      timers.set(id, { at: t + ms, fn });
      created.push({ id, ms });
      return id;
    },
    clearTimeout: (h: unknown): void => {
      cleared.push(h as number);
      timers.delete(h as number);
    },
    live: () => timers.size,
    created,
    cleared,
    setNow: (v: number) => (t = v),
    async advance(ms: number) {
      const target = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, x]) => x.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = Math.max(t, due[1].at);
        due[1].fn();
        await flush();
      }
      t = target;
    },
  };
}

const okReply: SendReply = {
  ok: true,
  outcome: { ok: true, opened: { name: 'Fulana Teste', opened: true }, sent: { chat: 'Fulana Teste', sent: true, verified: true, durationMs: 1000 } } as SendFlowOutcome,
};

/** Um agendador com a fila falsa: cada tick devolve o próximo resultado da lista (depois, {}). */
function setup(opts: { results?: (TickResult | Error)[]; state?: ConnectionState; acceptBusy?: boolean } = {}) {
  const clock = fakeClock();
  const results = [...(opts.results ?? [])];
  const ctxs: TickContext[] = [];
  const tick = vi.fn(async (ctx: TickContext): Promise<TickResult> => {
    ctxs.push(ctx);
    const r = results.shift();
    if (r instanceof Error) throw r;
    return r ?? {};
  });
  const state = { value: opts.state ?? 'connected' as ConnectionState, acceptBusy: opts.acceptBusy ?? false };
  const sendApproved = vi.fn(async (_ticket: string, _draft: DraftPayload): Promise<SendReply> => okReply);
  const scheduler = createSendScheduler({
    sends: { tick },
    getStatus: () => ({ state: state.value }),
    acceptBusy: () => state.acceptBusy,
    sendApproved,
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  return { clock, tick, ctxs, state, sendApproved, scheduler, results };
}

describe('agendador de envios: o que repassa à fila', () => {
  it('connected é true só com a conexão em connected, lida a cada passada', async () => {
    const s = setup();
    await s.scheduler.kick();
    expect(s.ctxs[0]!.connected).toBe(true);
    for (const st of ['idle', 'no_token', 'connecting', 'authenticating', 'disconnected', 'auth_failed', 'replaced'] as const) {
      s.state.value = st;
      await s.scheduler.kick();
      expect(s.ctxs.at(-1)!.connected).toBe(false);
    }
    s.state.value = 'connected';
    await s.scheduler.kick();
    expect(s.ctxs.at(-1)!.connected).toBe(true);
    expect(s.tick).toHaveBeenCalledTimes(9);
  });

  it('acceptBusy segue a fila de rascunhos na hora em que a fila pergunta', async () => {
    const s = setup();
    await s.scheduler.kick();
    const ctx = s.ctxs[0]!;
    expect(ctx.acceptBusy()).toBe(false);
    s.state.acceptBusy = true;
    expect(ctx.acceptBusy()).toBe(true);
  });

  it('send chega ao sendApproved com o bilhete e o payload, e devolve a resposta dele', async () => {
    const s = setup();
    await s.scheduler.kick();
    const draft: DraftPayload = { chat: 'Fulana Teste', index: 1, text: 'Oi, tudo bem?', quote: 'trecho' };
    const reply = await s.ctxs[0]!.send('ticket-0001', draft);
    expect(s.sendApproved).toHaveBeenCalledWith('ticket-0001', draft);
    expect(reply).toBe(okReply);
  });
});

describe('agendador de envios: depois de um envio', () => {
  it('quando o envio começa, um novo tick roda só depois que ele termina', async () => {
    let finish!: () => void;
    const done = new Promise<void>((res) => (finish = res));
    const s = setup({ results: [{ started: { id: 'd1', done } }] });
    await s.scheduler.kick();
    await flush();
    expect(s.tick).toHaveBeenCalledTimes(1);
    finish();
    await flush();
    expect(s.tick).toHaveBeenCalledTimes(2);
  });

  it('se o done rejeita, nada quebra (sem rejeição solta) e o tick volta a rodar', async () => {
    let fail!: (e: Error) => void;
    const done = new Promise<void>((_, rej) => (fail = rej));
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    (globalThis as { process?: { on?: (n: string, f: (e: unknown) => void) => void } }).process?.on?.('unhandledRejection', onUnhandled);
    const s = setup({ results: [{ started: { id: 'd1', done } }] });
    await s.scheduler.kick();
    fail(new Error('x'));
    await flush();
    expect(s.tick).toHaveBeenCalledTimes(2);
    expect(unhandled).toEqual([]);
  });

  it('o tick depois do envio que agenda wakeAt arma o timer do intervalo', async () => {
    const done = Promise.resolve();
    const s = setup({ results: [{ started: { id: 'd1', done } }, { wakeAt: T0 + 40_000 }] });
    await s.scheduler.kick();
    await flush();
    expect(s.tick).toHaveBeenCalledTimes(2);
    expect(s.clock.created).toEqual([{ id: 1, ms: 40_000 + SEND_TIMER_SLACK_MS }]);
  });
});

describe('agendador de envios: o timer', () => {
  it('wakeAt arma um timer com a espera certa mais a folga e, ao disparar, roda o tick', async () => {
    const s = setup({ results: [{ wakeAt: T0 + 10_000 }] });
    await s.scheduler.kick();
    expect(s.clock.created).toEqual([{ id: 1, ms: 10_000 + SEND_TIMER_SLACK_MS }]);
    expect(s.tick).toHaveBeenCalledTimes(1);
    await s.clock.advance(10_000);
    expect(s.tick).toHaveBeenCalledTimes(1);
    await s.clock.advance(SEND_TIMER_SLACK_MS);
    expect(s.tick).toHaveBeenCalledTimes(2);
    // Disparou e não armou outro (o segundo tick não pediu wakeAt).
    expect(s.clock.live()).toBe(0);
  });

  it('wakeAt no passado espera só a folga', async () => {
    const s = setup({ results: [{ wakeAt: T0 - 5_000 }] });
    await s.scheduler.kick();
    expect(s.clock.created).toEqual([{ id: 1, ms: SEND_TIMER_SLACK_MS }]);
  });

  it('a espera é limitada a 60 s', async () => {
    const s = setup({ results: [{ wakeAt: T0 + 10 * 60_000 }] });
    await s.scheduler.kick();
    expect(s.clock.created).toEqual([{ id: 1, ms: MAX_SEND_TIMER_MS }]);
    expect(MAX_SEND_TIMER_MS).toBe(60_000);
    // Passado o limite o tick roda de novo (e, ainda longe, arma outro limitado).
    s.results.push({ wakeAt: T0 + 10 * 60_000 });
    await s.clock.advance(MAX_SEND_TIMER_MS);
    expect(s.tick).toHaveBeenCalledTimes(2);
    expect(s.clock.created.map((c) => c.ms)).toEqual([60_000, 60_000]);
    expect(s.clock.live()).toBe(1);
  });

  it('um timer novo troca o anterior: só um vivo', async () => {
    const s = setup({ results: [{ wakeAt: T0 + 30_000 }, { wakeAt: T0 + 20_000 }, { wakeAt: T0 + 5_000 }] });
    await s.scheduler.kick();
    await s.scheduler.kick();
    await s.scheduler.kick();
    expect(s.clock.created).toHaveLength(3);
    expect(s.clock.cleared).toEqual([1, 2]);
    expect(s.clock.live()).toBe(1);
    // Só o último dispara.
    await s.clock.advance(5_000 + SEND_TIMER_SLACK_MS);
    expect(s.tick).toHaveBeenCalledTimes(4);
    await s.clock.advance(60_000);
    expect(s.tick).toHaveBeenCalledTimes(4);
  });

  it('chamadas seguidas sem esperar (concorrentes) também deixam um timer só', async () => {
    const s = setup({ results: [{ wakeAt: T0 + 30_000 }, { wakeAt: T0 + 30_000 }, { wakeAt: T0 + 30_000 }] });
    await Promise.all([s.scheduler.kick(), s.scheduler.kick(), s.scheduler.kick()]);
    expect(s.clock.live()).toBe(1);
    expect(s.clock.created).toHaveLength(3);
  });

  it('um tick sem wakeAt não arma nada', async () => {
    const s = setup({ results: [{}, {}] });
    await s.scheduler.kick();
    await s.scheduler.kick();
    expect(s.clock.created).toEqual([]);
    expect(s.clock.live()).toBe(0);
  });

  it('um tick que lança não arma timer nem quebra, e o próximo kick funciona', async () => {
    const s = setup({ results: [new Error('disco'), { wakeAt: T0 + 1_000 }] });
    await expect(s.scheduler.kick()).resolves.toBeUndefined();
    expect(s.clock.created).toEqual([]);
    await s.scheduler.kick();
    expect(s.clock.created).toHaveLength(1);
  });

  it('o timer que dispara cuida de um tick que lança, sem rejeição', async () => {
    const s = setup({ results: [{ wakeAt: T0 + 1_000 }, new Error('disco')] });
    await s.scheduler.kick();
    await s.clock.advance(1_000 + SEND_TIMER_SLACK_MS);
    expect(s.tick).toHaveBeenCalledTimes(2);
    expect(s.clock.live()).toBe(0);
  });

  it('um tick que lança não desarma o timer que já estava vivo', async () => {
    const s = setup({ results: [{ wakeAt: T0 + 20_000 }, new Error('disco')] });
    await s.scheduler.kick();
    await s.scheduler.kick();
    expect(s.clock.live()).toBe(1);
    await s.clock.advance(20_000 + SEND_TIMER_SLACK_MS);
    expect(s.tick).toHaveBeenCalledTimes(3);
  });
});

describe('agendador de envios: com a fila de verdade', () => {
  /** Um resumo de 64 hex determinístico (o teste não precisa de SHA-256 de verdade). */
  const fakeDigest = async (salt: string, key: string): Promise<string> =>
    [...(salt.slice(0, 4) + '|' + key)].map((c) => c.codePointAt(0)!.toString(16).padStart(4, '0')).join('').padStart(64, '0').slice(-64);
  /** A fila de envios e a de rascunhos reais, com armazenamento em memória e o relógio e o sorteio do teste. */
  function real(initialCount?: unknown) {
    const clock = fakeClock();
    let n = 0;
    let tk = 0;
    let count: unknown = initialCount;
    const drafts = createDraftQueue({
      store: { load: async () => ({}), save: () => {} },
      now: clock.now,
      newId: () => 'd' + ++n,
      sendBusy: () => sends.busy(),
    });
    const sends = createSendQueue({
      store: { load: async () => ({}), save: () => {} },
      countStore: { load: async () => count, save: (c) => void (count = { ...c }) },
      drafts,
      now: clock.now,
      random: () => 0,
      newTicket: () => 'ticket-' + String(++tk).padStart(12, '0'),
      // Resumo falso (só microtarefas): o crypto.subtle de verdade resolve fora do relógio falso.
      digest: fakeDigest,
    });
    const calls: { at: number; ticket: string; draft: DraftPayload }[] = [];
    const pending: ((r: SendReply) => void)[] = [];
    const scheduler = createSendScheduler({
      sends,
      getStatus: () => ({ state: 'connected' }),
      acceptBusy: () => drafts.busy(),
      sendApproved: (ticket, draft) => {
        calls.push({ at: clock.now(), ticket, draft });
        return new Promise<SendReply>((res) => pending.push(res));
      },
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
    });
    const approve = async (chat: string, text: string) => {
      const p = await drafts.propose({ chat, text });
      if (!p.ok) throw new Error('propose');
      const a = await sends.approve(p.value.id, text);
      if (!a.ok) throw new Error('approve');
      return p.value.id;
    };
    return { clock, sends, scheduler, calls, pending, approve };
  }

  it('aprova, acorda no notBefore, manda, e depois do resultado respeita o intervalo até o próximo', async () => {
    const s = real();
    await s.approve('Fulana Teste', 'Primeira');
    await s.approve('Beltrano Teste', 'Segunda');
    // O painel avisa que a fila mudou: o tick vê que ainda não é hora e arma o timer até o notBefore.
    await s.scheduler.kick();
    expect(s.calls).toEqual([]);
    expect(s.clock.live()).toBe(1);
    expect(s.clock.created.at(-1)!.ms).toBe(SEND_FIRST_DELAY_MIN_MS + SEND_TIMER_SLACK_MS);

    // Acorda no notBefore e o primeiro (o mais antigo) sai, com o bilhete e o texto aprovados.
    await s.clock.advance(SEND_FIRST_DELAY_MIN_MS + SEND_TIMER_SLACK_MS);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.draft).toEqual({ chat: 'Fulana Teste', text: 'Primeira' });
    expect(s.calls[0]!.ticket).toBe('ticket-000000000001');
    expect(s.sends.busy()).toBe(true);

    // Enquanto o envio está em andamento, outro kick não começa um segundo.
    await s.scheduler.kick();
    expect(s.calls).toHaveLength(1);

    // O resultado chega: o agendador olha de novo sozinho e arma o timer do intervalo (sem sair antes dele).
    const resultAt = s.clock.now();
    s.pending[0]!(okReply);
    await flush();
    expect(s.sends.busy()).toBe(false);
    expect(s.calls).toHaveLength(1);
    expect(s.clock.live()).toBe(1);
    expect(s.clock.created.at(-1)!.ms).toBe(SEND_GAP_MIN_MS + SEND_TIMER_SLACK_MS);

    await s.clock.advance(SEND_GAP_MIN_MS - 1);
    expect(s.calls).toHaveLength(1);
    await s.clock.advance(1 + SEND_TIMER_SLACK_MS);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]!.draft).toEqual({ chat: 'Beltrano Teste', text: 'Segunda' });
    expect(s.calls[1]!.at - resultAt).toBeGreaterThanOrEqual(SEND_GAP_MIN_MS);

    // O segundo termina e a fila esvazia: nada fica armado.
    s.pending[1]!(okReply);
    await flush();
    expect(s.clock.live()).toBe(0);
    expect((await s.sends.state()).sends).toEqual([]);
  });

  it('um envio que falha para a fila: o agendador não arma timer nem manda o seguinte', async () => {
    const s = real();
    await s.approve('Fulana Teste', 'Primeira');
    await s.approve('Beltrano Teste', 'Segunda');
    await s.scheduler.kick();
    await s.clock.advance(SEND_FIRST_DELAY_MIN_MS + SEND_TIMER_SLACK_MS);
    expect(s.calls).toHaveLength(1);
    s.pending[0]!({ ok: false, code: 'TIMEOUT' });
    await flush();
    expect((await s.sends.state()).halted).toBeDefined();
    await s.clock.advance(10 * 60_000);
    expect(s.calls).toHaveLength(1);
    expect(s.clock.live()).toBe(0);
  });

  it('sessão 4.5: cancelar durante a espera antes do primeiro envio: o timer acorda e nada sai', async () => {
    const s = real();
    const id = await s.approve('Fulana Teste', 'Primeira');
    await s.scheduler.kick();
    expect(s.clock.live()).toBe(1);
    await s.clock.advance(SEND_FIRST_DELAY_MIN_MS - 1000);
    expect(await s.sends.cancel(id)).toEqual({ ok: true, value: { cancelled: true } });
    // O painel avisa que a fila mudou (onSendsChanged): o agendador olha de novo.
    await s.scheduler.kick();
    await s.clock.advance(5 * 60_000);
    expect(s.calls).toEqual([]);
    expect((await s.sends.state()).sends).toEqual([]);
  });

  it('sessão 4.5: com 10 conversas na janela da hora, uma conversa nova espera a mais antiga sair e então sai sozinha', async () => {
    const salt = 'cd'.repeat(32);
    const oldest = T0 - 50 * 60_000;
    const chats = [];
    for (let i = 0; i < SEND_HOURLY_CAP; i++) chats.push({ h: await fakeDigest(salt, 'c:' + chatNameKey('Conversa Inventada ' + i)), at: oldest + i * 60_000 });
    const s = real({ day: sendDay(T0), salt, chats });
    await s.approve('Bruno Teste', 'Oi, Bruno!');
    await s.scheduler.kick();
    const freeAt = oldest + SEND_HOUR_WINDOW_MS;
    await s.clock.advance(freeAt - T0 - 1);
    expect(s.calls).toEqual([]);
    expect((await s.sends.state()).halted).toBeUndefined();
    await s.clock.advance(60_000);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]!.draft.chat).toBe('Bruno Teste');
    expect(s.calls[0]!.at).toBeGreaterThanOrEqual(freeAt);
  });
});
