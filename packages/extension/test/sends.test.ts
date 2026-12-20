import { NEW_NUMBER_DAILY_CAP, SEND_APPROVAL_TTL_MS, SEND_DAILY_CAP, SEND_FIRST_DELAY_MAX_MS, SEND_FIRST_DELAY_MIN_MS, SEND_GAP_MAX_MS, SEND_GAP_MIN_MS, SEND_QUEUE_MAX, listSendsResultSchema, sendDraftContentParamsSchema } from '@zap/shared';
import type { DraftPayload, SendFlowOutcome } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import type { SendReply } from '../src/connection';
import { createDraftQueue } from '../src/drafts';
import type { DraftState } from '../src/drafts';
import { SEND_EXPIRED, SEND_LOST, SEND_UNVERIFIED, STALE_SEND_MS, createSendQueue, localDay, nextLocalMidnight, sendFailure, sentNotice } from '../src/sends';
import type { SendState, TickContext } from '../src/sends';

// Dados inventados.
const T0 = new Date(2026, 2, 12, 15, 30).getTime();
const SECRET = 'Oi segredo, tudo bem?';

function setup(opts: { sends?: unknown; count?: unknown; failCountSave?: boolean; failSendSave?: () => boolean } = {}) {
  let t = T0;
  let r = 0;
  let n = 0;
  let tk = 0;
  const draftSaves: DraftState[] = [];
  const sendSaves: SendState[] = [];
  let count: unknown = opts.count;
  const countSaves: unknown[] = [];
  const drafts = createDraftQueue({
    store: { load: async () => ({}), save: (s) => void draftSaves.push(JSON.parse(JSON.stringify(s))) },
    now: () => t,
    newId: () => 'd' + ++n,
    sendBusy: () => sends.busy(),
  });
  const sends = createSendQueue({
    store: {
      load: async () => opts.sends ?? {},
      save: (s) => {
        if (opts.failSendSave?.()) throw new Error('disco');
        sendSaves.push(JSON.parse(JSON.stringify(s)));
      },
    },
    countStore: {
      load: async () => count,
      save: (c) => {
        if (opts.failCountSave) throw new Error('disco');
        count = { ...c };
        countSaves.push({ ...c });
      },
    },
    drafts,
    now: () => t,
    random: () => r,
    newTicket: () => 'ticket-' + String(++tk).padStart(12, '0'),
  });
  const calls: { ticket: string; draft: DraftPayload }[] = [];
  let pending: ((reply: SendReply) => void) | undefined;
  const ctx = (over: Partial<TickContext> = {}): TickContext => ({
    connected: true,
    acceptBusy: () => false,
    send: (ticket, draft) => {
      calls.push({ ticket, draft });
      return new Promise((res) => (pending = res));
    },
    ...over,
  });
  return {
    drafts, sends, ctx, calls, draftSaves, sendSaves, countSaves,
    reply: (x: SendReply) => pending!(x),
    advance: (ms: number) => (t += ms),
    setNow: (v: number) => (t = v),
    now: () => t,
    setRandom: (v: number) => (r = v),
    count: () => count,
    setCount: (c: unknown) => (count = c),
  };
}

const okOutcome = (verified = true): SendFlowOutcome => ({
  ok: true,
  opened: { name: 'Fulana Teste', opened: true },
  sent: { chat: 'Fulana Teste', sent: true, verified, durationMs: 1500 },
});

/** Proposta, aprovação e o instante em que já pode sair. */
async function approved(s: ReturnType<typeof setup>, chat = 'Fulana Teste', text = SECRET) {
  const p = await s.drafts.propose({ chat, text });
  if (!p.ok) throw new Error('propose');
  const a = await s.sends.approve(p.value.id, text);
  if (!a.ok) throw new Error('approve: ' + a.error.code);
  return { id: p.value.id, notBefore: a.value.notBefore };
}

/** Começa o envio (passa da espera) e devolve o bilhete e o done. */
async function started(s: ReturnType<typeof setup>, chat = 'Fulana Teste') {
  const { id } = await approved(s, chat);
  s.advance(SEND_FIRST_DELAY_MAX_MS);
  const r = await s.sends.tick(s.ctx());
  if (!r.started) throw new Error('não começou');
  return { id, done: r.started.done, ticket: s.calls.at(-1)!.ticket };
}

describe('fila de envios: aprovação', () => {
  it('só com o texto idêntico ao da fila: o rascunho sai dos rascunhos e entra como approved, com o mesmo id', async () => {
    const s = setup();
    await s.drafts.propose({ chat: 'Fulana Teste', text: SECRET });
    const wrong = await s.sends.approve('d1', SECRET + ' ');
    expect(wrong).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } });
    expect(JSON.stringify(wrong)).not.toContain('segredo');
    expect(await s.sends.approve('d1', undefined)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect((await s.drafts.state()).drafts).toHaveLength(1);
    const ok = await s.sends.approve('d1', SECRET);
    expect(ok).toEqual({ ok: true, value: { approved: true, notBefore: T0 + SEND_FIRST_DELAY_MIN_MS } });
    expect((await s.drafts.state()).drafts).toEqual([]);
    const st = await s.sends.state();
    expect(st.sends).toMatchObject([{ id: 'd1', chat: 'Fulana Teste', text: SECRET, status: 'approved', approvedAt: T0, notBefore: T0 + SEND_FIRST_DELAY_MIN_MS }]);
    expect(st.today).toEqual({ day: localDay(T0), count: 0, cap: SEND_DAILY_CAP });
    expect(await s.sends.approve('d1', SECRET)).toMatchObject({ ok: false });
    expect(await s.sends.approve('nao-existe', SECRET)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    expect(await s.sends.approve('../x', SECRET)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('uma proposta nova do Claude no meio não troca o texto aprovado', async () => {
    const s = setup();
    await approved(s);
    const p = await s.drafts.propose({ chat: 'Fulana Teste', text: 'outro texto' });
    expect(p).toMatchObject({ ok: true, value: { id: 'd2' } });
    const st = await s.sends.state();
    expect(st.sends.map((e) => [e.id, e.text])).toEqual([['d1', SECRET]]);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    await s.sends.tick(s.ctx());
    expect(s.calls[0]!.draft).toEqual({ chat: 'Fulana Teste', text: SECRET });
  });

  it('rascunho sendo aceito (digitado): BUSY; fila de envios cheia: SEND_QUEUE_FULL e o rascunho fica', async () => {
    const s = setup();
    await s.drafts.propose({ chat: 'Fulana Teste', text: 'oi' });
    await s.drafts.accept('d1', () => new Promise(() => {}));
    expect(await s.sends.approve('d1', 'oi')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    const f = setup();
    for (let i = 0; i < SEND_QUEUE_MAX; i++) await approved(f, 'Conversa ' + i, 'oi');
    await f.drafts.propose({ chat: 'Mais uma', text: 'oi' });
    const id = (await f.drafts.state()).drafts[0]!.id;
    expect(await f.sends.approve(id, 'oi')).toMatchObject({ ok: false, error: { code: 'SEND_QUEUE_FULL' } });
    expect((await f.drafts.state()).drafts.map((d) => d.id)).toEqual([id]);
  });

  it('espera aleatória entre a aprovação e o envio (random injetado)', async () => {
    const s = setup();
    s.setRandom(0.999999);
    const { notBefore } = await approved(s);
    expect(notBefore).toBe(T0 + SEND_FIRST_DELAY_MAX_MS);
    s.setRandom(0.5);
    const b = await approved(s, 'Beltrano Silva');
    expect(b.notBefore).toBeGreaterThan(T0 + SEND_FIRST_DELAY_MIN_MS);
    expect(b.notBefore).toBeLessThan(T0 + SEND_FIRST_DELAY_MAX_MS);
  });
});

describe('fila de envios: agendador', () => {
  it('sem conexão ou antes da hora não começa; na hora manda o bilhete e o texto da fila', async () => {
    const s = setup();
    const { notBefore } = await approved(s);
    expect(await s.sends.tick(s.ctx({ connected: false }))).toEqual({});
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: notBefore });
    s.setNow(notBefore);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d1');
    expect(s.calls).toEqual([{ ticket: 'ticket-000000000001', draft: { chat: 'Fulana Teste', text: SECRET } }]);
    expect((await s.sends.state()).sends[0]!.status).toBe('sending');
    // O bilhete nunca é guardado.
    expect(JSON.stringify(s.sendSaves)).not.toContain('ticket-');
    expect(s.sends.busy()).toBe(true);
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(1);
  });

  it('o mais antigo primeiro; depois de um envio, intervalo aleatório antes do próximo', async () => {
    const s = setup();
    await approved(s, 'Fulana Teste');
    s.advance(1000);
    await approved(s, 'Beltrano Silva');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d1');
    s.setRandom(0);
    s.reply({ ok: true, outcome: okOutcome() });
    await r.started!.done;
    const st = await s.sends.state();
    expect(st.sends.map((e) => e.id)).toEqual(['d2']);
    expect(st.nextSendAt).toBe(s.now() + SEND_GAP_MIN_MS);
    expect(st.lastSend).toEqual({ chat: 'Fulana Teste', ok: true, verified: true, at: s.now() });
    expect(st.halted).toBeUndefined();
    expect(sentNotice(st.lastSend!)).toBe('Mensagem enviada para "Fulana Teste".');
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: s.now() + SEND_GAP_MIN_MS });
    s.advance(SEND_GAP_MIN_MS);
    expect((await s.sends.tick(s.ctx())).started?.id).toBe('d2');
    expect(SEND_GAP_MAX_MS).toBeGreaterThan(SEND_GAP_MIN_MS);
  });

  it('aceite e envio são exclusivos: com um aceite em andamento não começa; com um envio, o aceite é BUSY', async () => {
    const s = setup();
    await approved(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx({ acceptBusy: () => true }))).toEqual({});
    expect(s.calls).toHaveLength(0);
    await s.sends.tick(s.ctx());
    await s.drafts.propose({ chat: 'Beltrano Silva', text: 'bom dia' });
    expect(await s.drafts.accept('d2', async () => ({ ok: false, code: 'NOT_CONNECTED' }))).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    // E o contrário: aceite em andamento, o drafts.busy() fica true (background passa isso ao agendador).
    const a = setup();
    await a.drafts.propose({ chat: 'Beltrano Silva', text: 'bom dia' });
    await a.drafts.accept('d1', () => new Promise(() => {}));
    expect(a.drafts.busy()).toBe(true);
  });

  it('send que lança vira DISCONNECTED (não dá para saber) e a fila para', async () => {
    const s = setup();
    await approved(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx({ send: async () => { throw new Error('caiu'); } }));
    await r.started!.done;
    const st = await s.sends.state();
    expect(st.sends[0]).toMatchObject({ status: 'failed', error: { code: 'EXTENSION_DISCONNECTED' } });
    expect(st.halted).toMatchObject({ code: 'EXTENSION_DISCONNECTED' });
    expect(st.halted!.message).toContain('Não dá para saber se a mensagem saiu');
  });
});

describe('fila de envios: authorize (o send_draft)', () => {
  it('sem envio em andamento, bilhete errado, já usado, de outra conversa ou parâmetros a mais: SEND_NOT_AUTHORIZED', async () => {
    const s = setup();
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket: 'ticket-000000000001' })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    const { ticket } = await started(s);
    // Bilhete errado queima o certo (falha fechada).
    const wrong = await s.sends.authorize({ chat: 'Fulana Teste', ticket: 'ticket-999999999999' });
    expect(wrong).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(JSON.stringify(wrong)).not.toContain('ticket-');
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(s.countSaves).toEqual([]);

    const b = setup();
    const t2 = (await started(b)).ticket;
    expect(await b.sends.authorize({ chat: 'Beltrano Silva', ticket: t2 })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    const c = setup();
    const t3 = (await started(c)).ticket;
    expect(await c.sends.authorize({ chat: 'Fulana Teste', ticket: t3, text: 'outro texto' })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(await c.sends.authorize({ chat: 'Fulana Teste', ticket: t3 })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(b.countSaves).toEqual([]);
    expect(c.countSaves).toEqual([]);
  });

  it('certo: devolve o texto da fila (não do RPC), conta antes de responder e o bilhete vale uma vez só', async () => {
    const s = setup();
    const { ticket } = await started(s);
    // O nome do cabeçalho pode diferir em acento/caixa (foldName).
    const r = await s.sends.authorize({ chat: 'fulana teste', ticket });
    // Sem newNumber, nunca number (toEqual: nenhuma chave a mais).
    expect(r).toEqual({ ok: true, value: { chat: 'fulana teste', text: SECRET, quoting: false } });
    expect(s.count()).toEqual({ day: localDay(T0), count: 1 });
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(s.count()).toEqual({ day: localDay(T0), count: 1 });
  });

  it('envio que cita uma mensagem: devolve quoting e o id da mensagem citada (quote), os dois da fila', async () => {
    const s = setup();
    const p = await s.drafts.propose({ chat: 'Fulana Teste', text: SECRET, quote: 'XYZ123QUOTE01' });
    if (!p.ok) throw new Error('propose');
    expect((await s.sends.approve(p.value.id, SECRET)).ok).toBe(true);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect((await s.sends.tick(s.ctx())).started).toBeDefined();
    expect(s.calls.at(-1)!.draft).toMatchObject({ quote: 'XYZ123QUOTE01' });
    const r = await s.sends.authorize({ chat: 'Fulana Teste', ticket: s.calls.at(-1)!.ticket });
    expect(r).toEqual({ ok: true, value: { chat: 'Fulana Teste', text: SECRET, quoting: true, quote: 'XYZ123QUOTE01' } });
    // O que vai à aba passa no schema do content script.
    if (r.ok) expect(sendDraftContentParamsSchema.safeParse(r.value).success).toBe(true);
  });

  it('contagem que não dá para guardar: recusa (nada vai à aba)', async () => {
    const s = setup({ failCountSave: true });
    const { ticket } = await started(s);
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
  });

  it('o bilhete termina com o envio: chegando depois do fim, é recusado', async () => {
    const s = setup();
    const { ticket, done } = await started(s);
    s.reply({ ok: false, code: 'TIMEOUT' });
    await done;
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
  });
});

describe('fila de envios: teto diário', () => {
  it('no teto: não começa nem agenda acordar (os aprovados de hoje vencem na virada do dia)', async () => {
    const s = setup({ count: { day: localDay(T0), count: SEND_DAILY_CAP } });
    await approved(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(0);
    expect((await s.sends.state()).today).toEqual({ day: localDay(T0), count: SEND_DAILY_CAP, cap: SEND_DAILY_CAP });
  });

  it('authorize no teto (a contagem chegou ao teto depois de o envio começar): SEND_DAILY_CAP, sem contar', async () => {
    const s = setup({ count: { day: localDay(T0), count: SEND_DAILY_CAP - 1 } });
    const { ticket } = await started(s);
    s.setCount({ day: localDay(T0), count: SEND_DAILY_CAP });
    const r = await s.sends.authorize({ chat: 'Fulana Teste', ticket });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_DAILY_CAP' } });
    expect(s.countSaves).toEqual([]);
    // Um abaixo do teto: passa e chega ao teto.
    const b = setup({ count: { day: localDay(T0), count: SEND_DAILY_CAP - 1 } });
    const tb = (await started(b)).ticket;
    expect((await b.sends.authorize({ chat: 'Fulana Teste', ticket: tb })).ok).toBe(true);
    expect(b.count()).toEqual({ day: localDay(T0), count: SEND_DAILY_CAP });
  });

  it('virada do dia zera a contagem', async () => {
    const yesterday = localDay(T0 - 24 * 3600_000);
    const s = setup({ count: { day: yesterday, count: SEND_DAILY_CAP } });
    expect((await s.sends.state()).today.count).toBe(0);
    const { ticket } = await started(s);
    expect((await s.sends.authorize({ chat: 'Fulana Teste', ticket })).ok).toBe(true);
    expect(s.count()).toEqual({ day: localDay(T0), count: 1 });
  });

  it('contagem estragada conta como teto atingido hoje (falha fechada) e é regravada', async () => {
    const s = setup({ count: { day: 'ontem', count: 'muitos' } });
    expect((await s.sends.state()).today.count).toBe(SEND_DAILY_CAP);
    expect(s.count()).toEqual({ day: localDay(T0), count: SEND_DAILY_CAP });
  });
});

describe('fila de envios: parada no primeiro erro', () => {
  it('falha: item failed, fila parada; os aprovados esperam; retomar volta a enviar', async () => {
    const s = setup();
    const first = await started(s);
    await approved(s, 'Beltrano Silva');
    s.reply({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'x' }, quote: 'none' } });
    await first.done;
    let st = await s.sends.state();
    expect(st.sends.map((e) => [e.id, e.status])).toEqual([['d1', 'failed'], ['d2', 'approved']]);
    expect(st.sends[0]!.error!.message).toMatch(/não lidas; nada foi enviado/);
    expect(st.halted).toMatchObject({ code: 'CHAT_UNREAD' });
    expect(st.lastSend).toMatchObject({ chat: 'Fulana Teste', ok: false, code: 'CHAT_UNREAD' });
    s.advance(SEND_GAP_MAX_MS + SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(1);
    s.setRandom(0);
    expect(await s.sends.resume()).toEqual({ ok: true, value: { resumed: true } });
    st = await s.sends.state();
    expect(st.halted).toBeUndefined();
    // O primeiro depois de retomar espera a espera inicial (dá tempo de cancelar).
    expect(st.nextSendAt).toBe(s.now() + SEND_FIRST_DELAY_MIN_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: s.now() + SEND_FIRST_DELAY_MIN_MS });
    s.advance(SEND_FIRST_DELAY_MIN_MS);
    // O que falhou nunca sai sozinho de novo: só o aprovado.
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d2');
  });

  it('a mensagem saiu sem confirmação (verified false): sai da fila, mas a fila para', async () => {
    const s = setup();
    const { done } = await started(s);
    s.reply({ ok: true, outcome: okOutcome(false) });
    await done;
    const st = await s.sends.state();
    expect(st.sends).toEqual([]);
    expect(st.halted).toMatchObject({ code: SEND_UNVERIFIED });
    expect(st.lastSend).toMatchObject({ ok: true, verified: false });
    expect(sentNotice(st.lastSend!)).toContain('confira a conversa');
  });

  it('um sending velho de um service worker que morreu vira failed (SEND_LOST) e para; um recente segura o agendador', async () => {
    const base = { chat: 'Fulana Teste', text: SECRET, createdAt: 1, approvedAt: 1, notBefore: 1 };
    const s = setup({
      sends: { sends: [
        { ...base, id: 'a1', status: 'sending', updatedAt: T0 - STALE_SEND_MS - 1 },
        { ...base, id: 'a2', chat: 'Beltrano Silva', status: 'approved', updatedAt: 1 },
        { lixo: true },
      ] },
    });
    const st = await s.sends.state();
    expect(st.sends.map((e) => [e.id, e.status])).toEqual([['a1', 'failed'], ['a2', 'approved']]);
    expect(st.sends[0]!.error!.code).toBe(SEND_LOST);
    expect(st.halted).toMatchObject({ code: SEND_LOST });

    const fresh = setup({ sends: { sends: [{ ...base, id: 'a1', status: 'sending', updatedAt: T0 - 1000 }, { ...base, id: 'a2', status: 'approved', updatedAt: 1 }] } });
    expect(await fresh.sends.tick(fresh.ctx())).toEqual({ wakeAt: T0 - 1000 + STALE_SEND_MS + 1 });
    fresh.advance(STALE_SEND_MS);
    expect(await fresh.sends.tick(fresh.ctx())).toEqual({});
    expect((await fresh.sends.state()).halted).toMatchObject({ code: SEND_LOST });
    expect(fresh.calls).toHaveLength(0);
  });
});

describe('fila de envios: cancelar, descartar e list_sends', () => {
  it('cancelar volta aos rascunhos como pending com o mesmo id; conflito de conversa: erro e o envio fica', async () => {
    const s = setup();
    await approved(s);
    expect(await s.sends.cancel('d1')).toEqual({ ok: true, value: { cancelled: true } });
    expect((await s.drafts.state()).drafts).toMatchObject([{ id: 'd1', chat: 'Fulana Teste', text: SECRET, status: 'pending' }]);
    expect((await s.sends.state()).sends).toEqual([]);
    expect(await s.sends.cancel('d1')).toMatchObject({ ok: false, error: { code: 'SEND_NOT_FOUND' } });
    // Aprova de novo e o Claude propõe outro para a mesma conversa: cancelar não pode juntar dois rascunhos da conversa.
    await s.sends.approve('d1', SECRET);
    await s.drafts.propose({ chat: 'Fulana Teste', text: 'outro' });
    expect(await s.sends.cancel('d1')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect((await s.sends.state()).sends.map((e) => e.id)).toEqual(['d1']);
  });

  it('descartar (approved ou failed); sending não se cancela nem descarta', async () => {
    const s = setup();
    await started(s);
    expect(await s.sends.cancel('d1')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(await s.sends.discard('d1')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    s.reply({ ok: false, code: 'NOT_CONNECTED' });
    await new Promise((r) => setTimeout(r, 0));
    expect((await s.sends.state()).sends[0]!.status).toBe('failed');
    expect(await s.sends.discard('d1')).toEqual({ ok: true, value: { discarded: true } });
    expect(await s.sends.discard('d1')).toMatchObject({ ok: false, error: { code: 'SEND_NOT_FOUND' } });
  });

  it('list_sends: no formato, sem o texto e sem o bilhete', async () => {
    const s = setup();
    const { ticket } = await started(s);
    await approved(s, 'Beltrano Silva');
    const list = await s.sends.summaries();
    expect(listSendsResultSchema.safeParse(list).success).toBe(true);
    expect(list.sends.map((e) => [e.id, e.status, e.length])).toEqual([['d1', 'sending', SECRET.length], ['d2', 'approved', SECRET.length]]);
    expect(JSON.stringify(list)).not.toContain('segredo');
    expect(JSON.stringify(list)).not.toContain(ticket);
  });
});

describe('sendFailure', () => {
  const out = (code: string, extra: Record<string, unknown> = {}): SendReply => ({
    ok: true, outcome: { ok: false, stage: 'open', error: { code, message: 'mensagem da bridge' }, quote: 'none', ...extra } as never,
  });
  it('mensagens por código, sem nunca dizer que nada saiu quando não dá para saber', () => {
    expect(sendFailure(out('CHAT_UNREAD'), false).message).toBe('A conversa tem mensagens não lidas; nada foi enviado. Leia você mesmo no WhatsApp e aprove de novo.');
    expect(sendFailure(out('DRAFT_EXISTS'), false).message).toMatch(/Já há texto seu na caixa/);
    expect(sendFailure(out('QUOTE_PENDING'), false).message).toMatch(/citação/);
    expect(sendFailure(out('RATE_LIMITED'), false).message).toMatch(/^Limite de ritmo: mensagem da bridge/);
    expect(sendFailure(out('CHAT_NOT_FOUND'), false).message).toMatch(/não está na lista/);
    expect(sendFailure(out('CHAT_AMBIGUOUS'), false).message).toMatch(/mais de uma conversa/);
    // Sessão 4.6: conversa nova, sem index a pedir.
    const amb = sendFailure(out('CHAT_AMBIGUOUS'), false, true).message;
    expect(amb).toMatch(/^Conversa nova: a pesquisa da lista do WhatsApp.*Nada foi digitado nem enviado\. Se a conversa com o contato já existe, abra-a você mesmo/);
    expect(amb).not.toContain('index');
    expect(sendFailure(out('TAB_HIDDEN'), false, true).message).toBe('mensagem da bridge Nada foi enviado.');
    expect(sendFailure(out('SEND_MISMATCH', { stage: 'send', typedLeft: true }), false).message)
      .toMatch(/Enter não foi apertado.*O texto pode ter ficado na caixa, sem ser enviado: apague ou envie você mesmo/);
    expect(sendFailure(out('SEND_DAILY_CAP', { stage: 'send', typedLeft: true }), false).message).toMatch(/teto de 20 envios/);
    expect(sendFailure(out('SEND_NOT_AUTHORIZED', { stage: 'send' }), false).message).toMatch(/nada foi enviado/);
    for (const code of ['SEND_NOT_CONFIRMED', 'TIMEOUT', 'EXTENSION_DISCONNECTED']) {
      const m = sendFailure(out(code, { stage: 'send', unknown: true, typedLeft: true }), false).message;
      expect(m).toBe('Não dá para saber se a mensagem saiu; confira a conversa antes de retomar.');
    }
    expect(sendFailure(out('TIMEOUT', { stage: 'quote', unknown: true, quote: 'maybe_left' }), true).message).toMatch(/Ficou uma citação/);
    expect(sendFailure(out('MESSAGE_NOT_FOUND', { stage: 'quote' }), true).message).toMatch(/mensagem citada/);
    expect(sendFailure({ ok: false, code: 'NOT_CONNECTED' }, false).message).toMatch(/nada foi enviado/);
    for (const code of ['DISCONNECTED', 'TIMEOUT', 'INVALID_RESPONSE'] as const) {
      expect(sendFailure({ ok: false, code }, false).message).toContain('Não dá para saber se a mensagem saiu');
    }
  });
});

describe('fila de envios: aprovação vence e tick falha fechado (revisão de segurança)', () => {
  it('approved há mais de SEND_APPROVAL_TTL_MS vira failed (SEND_EXPIRED) sem parar a fila e sem sair', async () => {
    const s = setup();
    await approved(s);
    s.advance(10 * 60_000);
    await approved(s, 'Beltrano Silva');
    s.setNow(T0 + SEND_APPROVAL_TTL_MS + 1);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d2');
    expect(s.calls.map((c) => c.draft.chat)).toEqual(['Beltrano Silva']);
    const st = await s.sends.state();
    expect(st.sends.map((e) => [e.id, e.status, e.error?.code])).toEqual([['d1', 'failed', SEND_EXPIRED], ['d2', 'sending', undefined]]);
    expect(st.sends[0]!.error!.message).toBe('A aprovação venceu sem a mensagem sair; aprove de novo se ainda quiser.');
    expect(st.halted).toBeUndefined();
    expect(st.lastSend).toBeUndefined();
    // Vencido volta aos rascunhos como qualquer falha.
    expect(await s.sends.cancel('d1')).toEqual({ ok: true, value: { cancelled: true } });
  });

  it('aprovado num dia local anterior vence (mesmo com menos de 1 h), inclusive com a fila parada', async () => {
    const late = new Date(2026, 2, 12, 23, 50).getTime();
    const base = { chat: 'Fulana Teste', text: SECRET, createdAt: late, approvedAt: late, notBefore: late + 5000, updatedAt: late, status: 'approved' };
    const s = setup({ sends: { sends: [{ ...base, id: 'a1' }], halted: { code: 'X', message: 'parou', at: late } } });
    s.setNow(new Date(2026, 2, 13, 0, 5).getTime());
    expect(await s.sends.tick(s.ctx())).toEqual({});
    const st = await s.sends.state();
    expect(st.sends[0]).toMatchObject({ status: 'failed', error: { code: SEND_EXPIRED } });
    expect(st.halted).toMatchObject({ code: 'X' });
    expect(s.calls).toHaveLength(0);
  });

  it('se guardar o sending falhar, desfaz e não começa', async () => {
    let failing = false;
    const s = setup({ failSendSave: () => failing });
    await approved(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    failing = true;
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(0);
    expect(s.sends.busy()).toBe(false);
    failing = false;
    expect((await s.sends.state()).sends[0]!.status).toBe('approved');
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d1');
    expect(s.calls).toHaveLength(1);
  });
});

describe('fila de envios: conversa nova com um contato salvo (newChat, sessão 4.2)', () => {
  const ana = { chat: 'Ana Exemplo', text: SECRET, newChat: true as const };
  const out = (code: string, extra: Record<string, unknown> = {}): SendReply => ({
    ok: true, outcome: { ok: false, stage: 'open', error: { code, message: 'contagem 3' }, quote: 'none', ...extra } as never,
  });

  async function approvedNew(s: ReturnType<typeof setup>) {
    const p = await s.drafts.propose(ana);
    if (!p.ok) throw new Error('propose');
    const a = await s.sends.approve(p.value.id, SECRET);
    if (!a.ok) throw new Error('approve');
    return p.value.id;
  }

  it('aprovar preserva newChat; list_sends mostra newChat: true (sem o texto); o send_approved leva newChat', async () => {
    const s = setup();
    const id = await approvedNew(s);
    expect((await s.sends.state()).sends).toMatchObject([{ id, chat: 'Ana Exemplo', newChat: true, status: 'approved' }]);
    const sum = await s.sends.summaries();
    expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
    expect(sum.sends[0]).toMatchObject({ id, newChat: true, quoting: false });
    expect(sum.sends[0]).not.toHaveProperty('index');
    expect(JSON.stringify(sum)).not.toContain('segredo');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe(id);
    expect(s.calls[0]!.draft).toEqual({ chat: 'Ana Exemplo', text: SECRET, newChat: true });
    // O send_draft do fim do fluxo vem com o título do cabeçalho da conversa aberta pela pesquisa (mesmo nome, sem acento/caixa).
    expect(await s.sends.authorize({ chat: 'ana exemplo', ticket: s.calls[0]!.ticket })).toEqual({ ok: true, value: { chat: 'ana exemplo', text: SECRET, quoting: false } });
  });

  it('um envio sem newChat continua sem newChat no payload e no resumo', async () => {
    const s = setup();
    await approved(s);
    expect((await s.sends.summaries()).sends[0]).not.toHaveProperty('newChat');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    await s.sends.tick(s.ctx());
    expect(s.calls[0]!.draft).toEqual({ chat: 'Fulana Teste', text: SECRET });
  });

  it('cancelar volta aos rascunhos ainda com newChat', async () => {
    const s = setup();
    const id = await approvedNew(s);
    expect(await s.sends.cancel(id)).toEqual({ ok: true, value: { cancelled: true } });
    expect((await s.drafts.state()).drafts).toMatchObject([{ id, chat: 'Ana Exemplo', text: SECRET, newChat: true, status: 'pending' }]);
  });

  it('a pesquisa do contato falha: item failed com a mensagem própria, a fila para; nada foi enviado', async () => {
    const s = setup();
    const id = await approvedNew(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx());
    s.reply(out('CONTACT_AMBIGUOUS'));
    await r.started!.done;
    const st = await s.sends.state();
    expect(st.sends[0]).toMatchObject({ id, status: 'failed', newChat: true, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(st.sends[0]!.error!.message).toContain('Nada foi digitado nem enviado');
    expect(st.halted).toMatchObject({ code: 'CONTACT_AMBIGUOUS' });
    expect(s.count()).toBeUndefined();
  });

  it('sendFailure: CONTACT_NOT_FOUND, CONTACT_AMBIGUOUS, CONTACT_SEARCH_FAILED e o CHAT_UNREAD de conversa nova', () => {
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS']) {
      const m = sendFailure(out(code), false, true);
      expect(m.code).toBe(code);
      expect(m.message).toContain('nada foi aberto');
      expect(m.message).toContain('Nada foi digitado nem enviado');
      expect(m.message).toContain('como o contato está salvo no celular');
      expect(m.message).toContain('proposta nova com o nome exato');
      expect(m.message).toContain('número não salvo não vale aqui');
      expect(m.message).not.toContain('contagem 3');
    }
    expect(sendFailure(out('CONTACT_SEARCH_FAILED'), false, true).message).toMatch(/nada foi aberto.*Nada foi digitado nem enviado\.$/);
    expect(sendFailure(out('CHAT_UNREAD'), false, true).message).toMatch(/Já existe uma conversa com esse nome, com mensagens não lidas; ela não foi aberta e nada foi enviado/);
    expect(sendFailure(out('CHAT_UNREAD'), false).message).toBe('A conversa tem mensagens não lidas; nada foi enviado. Leia você mesmo no WhatsApp e aprove de novo.');
  });

  it('do storage: newChat válido fica; estragado (não true, com index ou com número) descarta a entrada', async () => {
    const base = { text: 'oi', status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0 + 9000, updatedAt: T0 };
    const s = setup({ sends: { sends: [
      { ...base, id: 's1', chat: 'Ana Exemplo', newChat: true }, { ...base, id: 's2', chat: 'Ana Exemplo', newChat: 'sim' },
      { ...base, id: 's3', chat: 'Ana Exemplo', newChat: true, index: 0 }, { ...base, id: 's4', chat: '12345', newChat: true },
      { ...base, id: 's5', chat: 'Bruno Teste' },
    ] } });
    expect((await s.sends.state()).sends.map((e) => [e.id, e.newChat])).toEqual([['s1', true], ['s5', undefined]]);
  });
});

describe('sessão 4.5: emoji no nome da conversa (o FE0F só no title da lista)', () => {
  const LIST = 'Fulana Teste \u{2764}\u{fe0f}';
  const HEAD = 'Fulana Teste \u{2764}';

  it('authorize: o cabeçalho (sem o FE0F) e a conversa da fila (com ele), ou o contrário: autoriza e conta', async () => {
    for (const [queued, typed] of [[LIST, HEAD], [HEAD, LIST]] as const) {
      const s = setup();
      const { ticket } = await started(s, queued);
      expect(await s.sends.authorize({ chat: typed, ticket })).toEqual({ ok: true, value: { chat: typed, text: SECRET, quoting: false } });
      expect(s.count()).toEqual({ day: localDay(T0), count: 1 });
    }
  });

  it('authorize: outro emoji, nenhum emoji ou outra letra: SEND_NOT_AUTHORIZED, nada contado', async () => {
    for (const typed of ['Fulana Teste \u{1f499}', 'Fulana Teste', 'Fulana Testes \u{2764}']) {
      const s = setup();
      const { ticket } = await started(s, LIST);
      expect(await s.sends.authorize({ chat: typed, ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
      expect(s.countSaves).toEqual([]);
    }
  });

  it('fila de rascunhos: uma proposta para o mesmo nome a menos do FE0F troca a anterior; com outro emoji, não', async () => {
    const s = setup();
    expect(await s.drafts.propose({ chat: LIST, text: SECRET })).toMatchObject({ ok: true, value: { queued: 1 } });
    const again = await s.drafts.propose({ chat: HEAD, text: 'Outro texto inventado' });
    expect(again).toMatchObject({ ok: true, value: { queued: 1, replaced: true } });
    const other = await s.drafts.propose({ chat: 'Fulana Teste \u{1f499}', text: SECRET });
    expect(other).toMatchObject({ ok: true, value: { queued: 2 } });
    expect(other.ok && 'replaced' in other.value).toBe(false);
  });
});

describe('fila de envios: número novo (newNumber, sessão 4.3)', () => {
  // Dados inventados: números só das faixas reservadas para ficção.
  const UK = '+447700900123';
  const UK2 = '+447700900456';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const TEXT = 'Oi, quero marcar uma consulta.';
  function setupN(opts: { count?: unknown; numberCount?: unknown; noNumberStore?: boolean; failNumberSave?: boolean; failNumberLoad?: boolean; failCountSave?: boolean } = {}) {
    let t = T0;
    let n = 0;
    let tk = 0;
    let count: unknown = opts.count;
    let numberCount: unknown = opts.numberCount;
    let failNumberLoad = opts.failNumberLoad === true;
    const order: string[] = [];
    const checks: Record<string, { title: string; subtitle?: string }> = { [UK]: PROFILE, [UK2]: { title: '+44 7700 900456' } };
    const drafts = createDraftQueue({
      store: { load: async () => ({}), save: () => {} },
      now: () => t,
      newId: () => 'd' + ++n,
      sendBusy: () => sends.busy(),
      numbers: { find: async (num) => checks[num] },
      sendNumbers: () => sends.newNumbers(),
    });
    const sends = createSendQueue({
      store: { load: async () => ({}), save: () => {} },
      countStore: {
        load: async () => count,
        save: (c) => {
          if (opts.failCountSave) throw new Error('disco');
          order.push('geral');
          count = { ...c };
        },
      },
      ...(opts.noNumberStore ? {} : {
        newNumberCountStore: {
          load: async () => {
            if (failNumberLoad) throw new Error('disco');
            return numberCount;
          },
          save: (c: { day: string; count: number }) => {
            if (opts.failNumberSave) throw new Error('disco');
            order.push('números');
            numberCount = { ...c };
          },
        },
      }),
      drafts,
      now: () => t,
      random: () => 0,
      newTicket: () => 'ticket-' + String(++tk).padStart(12, '0'),
    });
    const calls: { ticket: string; draft: DraftPayload }[] = [];
    const ctx: TickContext = { connected: true, acceptBusy: () => false, send: (ticket, draft) => (calls.push({ ticket, draft }), new Promise(() => {})) };
    return { drafts, sends, ctx, calls, order, advance: (ms: number) => (t += ms), count: () => count, numberCount: () => numberCount, setNumberCount: (c: unknown) => (numberCount = c), failNumberLoadNow: () => (failNumberLoad = true) };
  }
  async function approveNumber(s: ReturnType<typeof setupN>, chat = UK) {
    const p = await s.drafts.propose({ chat, text: TEXT, newNumber: true });
    if (!p.ok) throw new Error('propose: ' + p.error.code);
    const a = await s.sends.approve(p.value.id, TEXT);
    if (!a.ok) throw new Error('approve: ' + a.error.code);
    return p.value.id;
  }
  async function startNumber(s: ReturnType<typeof setupN>) {
    const id = await approveNumber(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx);
    if (!r.started) throw new Error('não começou');
    return { id, ticket: s.calls.at(-1)!.ticket };
  }

  it('a aprovação guarda newNumber e o perfil; o payload à bridge leva os dois; list_sends só newNumber', async () => {
    const s = setupN();
    await startNumber(s);
    expect(s.calls[0]!.draft).toEqual({ chat: UK, text: TEXT, newNumber: true, profile: PROFILE });
    const sum = await s.sends.summaries();
    expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
    expect(sum.sends[0]).toMatchObject({ chat: UK, newNumber: true });
    expect(JSON.stringify(sum)).not.toContain('Clínica');
    expect(await s.sends.newNumbers()).toEqual([UK]);
    const view = await s.sends.state();
    expect(view.sends[0]).toMatchObject({ newNumber: true, profile: PROFILE });
    expect(view.newNumbers).toEqual({ count: 0, cap: NEW_NUMBER_DAILY_CAP });
  });

  it('aprovar um número com outro item com número na fila de envios: NEW_NUMBER_BUSY e o rascunho fica', async () => {
    const s = setupN();
    await approveNumber(s);
    // Um rascunho de outro número entra pelo restore (uma corrida que a proposta não viu): a aprovação o barra.
    const restored = await s.drafts.restore({ id: 'd9', chat: UK2, text: TEXT, newNumber: true, profile: { title: '+44 7700 900456' }, status: 'pending', createdAt: T0, updatedAt: T0 });
    expect(restored.ok).toBe(true);
    const r = await s.sends.approve('d9', TEXT);
    expect(r).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
    expect(JSON.stringify(r)).not.toMatch(/7700|900456/);
    expect((await s.drafts.state()).drafts.map((d) => d.id)).toEqual(['d9']);
    // Uma conversa da lista continua sendo aprovada normalmente.
    const p = await s.drafts.propose({ chat: 'Fulana Teste', text: 'oi' });
    if (!p.ok) throw new Error('propose');
    expect(await s.sends.approve(p.value.id, 'oi')).toMatchObject({ ok: true });
    // E uma proposta nova com número fica barrada enquanto houver um na fila de envios (o mesmo número também).
    expect(await s.drafts.propose({ chat: UK, text: 'outra', newNumber: true })).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
  });

  it('cancelar volta newNumber e o perfil aos rascunhos', async () => {
    const s = setupN();
    const id = await approveNumber(s);
    expect(await s.sends.cancel(id)).toEqual({ ok: true, value: { cancelled: true } });
    expect((await s.drafts.state()).drafts).toMatchObject([{ id, chat: UK, newNumber: true, profile: PROFILE, status: 'pending' }]);
    expect(await s.sends.newNumbers()).toEqual([]);
  });

  it('authorize compara os dígitos do título (ou o título do perfil confirmado), não o nome dobrado', async () => {
    const bidi = String.fromCodePoint(0x202a) + '+44 7700 900123' + String.fromCodePoint(0x202c);
    for (const title of ['+44 7700 900123', bidi, 'Clínica Exemplo']) {
      const s = setupN();
      const { ticket } = await startNumber(s);
      const r = await s.sends.authorize({ chat: title, ticket });
      // Sessão 4.3: o número da fila vai ao content script (number), que só aperta Enter na conversa aberta pelo open_number com ele.
      expect(r, title).toEqual({ ok: true, value: { chat: title, text: TEXT, quoting: false, number: UK } });
      expect(sendDraftContentParamsSchema.safeParse(r.ok ? r.value : null).success).toBe(true);
    }
    for (const title of ['+44 7700 900124', 'Fulana Teste', 'clinica exemplo', '447700900123x']) {
      const s = setupN();
      const { ticket } = await startNumber(s);
      expect(await s.sends.authorize({ chat: title, ticket }), title).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    }
  });

  it('conta as duas contagens antes de liberar (a de números novos primeiro)', async () => {
    const s = setupN();
    const { ticket } = await startNumber(s);
    expect(await s.sends.authorize({ chat: '+44 7700 900123', ticket })).toMatchObject({ ok: true });
    expect(s.order).toEqual(['números', 'geral']);
    expect(s.numberCount()).toEqual({ day: '2026-03-12', count: 1 });
    expect(s.count()).toEqual({ day: '2026-03-12', count: 1 });
  });

  it('no teto de números novos: NEW_NUMBER_DAILY_CAP, nada contado', async () => {
    const s = setupN();
    const { ticket } = await startNumber(s);
    s.setNumberCount({ day: '2026-03-12', count: NEW_NUMBER_DAILY_CAP });
    const r = await s.sends.authorize({ chat: UK, ticket });
    expect(r).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_DAILY_CAP' } });
    expect(s.order).toEqual([]);
  });

  it('qualquer falha de leitura ou de gravação das contagens: SEND_NOT_AUTHORIZED, nada liberado', async () => {
    for (const opts of [{ failNumberLoad: true }, { failNumberSave: true }, { failCountSave: true }, { noNumberStore: true }]) {
      const s = setupN(opts);
      const id = await approveNumber(s);
      s.advance(SEND_FIRST_DELAY_MAX_MS);
      // Sem a contagem de números legível, o item nem começa (o tick o pula).
      if (opts.failNumberLoad || opts.noNumberStore) {
        expect(await s.sends.tick(s.ctx), JSON.stringify(opts)).toEqual({});
        continue;
      }
      const r0 = await s.sends.tick(s.ctx);
      expect(r0.started?.id).toBe(id);
      const r = await s.sends.authorize({ chat: UK, ticket: s.calls.at(-1)!.ticket });
      expect(r, JSON.stringify(opts)).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    }
  });

  it('sem a contagem de números novos legível, o authorize também recusa (se o item chegou a começar)', async () => {
    const s = setupN();
    const { ticket } = await startNumber(s);
    // A contagem fica ilegível depois de começar: o authorize lê de novo e recusa, sem contar nada.
    s.failNumberLoadNow();
    expect(await s.sends.authorize({ chat: UK, ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(s.order).toEqual([]);
  });

  it('contagem de números novos estragada conta como teto', async () => {
    const s = setupN({ numberCount: 'estragado' });
    await approveNumber(s);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx)).toEqual({});
    expect(s.numberCount()).toEqual({ day: '2026-03-12', count: NEW_NUMBER_DAILY_CAP });
    expect((await s.sends.state()).newNumbers).toEqual({ count: NEW_NUMBER_DAILY_CAP, cap: NEW_NUMBER_DAILY_CAP });
  });

  it('tick: no teto de números novos o item com número espera; uma conversa da lista atrás dele sai', async () => {
    const s = setupN({ numberCount: { day: '2026-03-12', count: NEW_NUMBER_DAILY_CAP } });
    await approveNumber(s);
    s.advance(1000);
    const p = await s.drafts.propose({ chat: 'Fulana Teste', text: 'oi' });
    if (!p.ok) throw new Error('propose');
    await s.sends.approve(p.value.id, 'oi');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx);
    expect(r.started?.id).toBe(p.value.id);
    expect(s.calls.map((c) => c.draft.chat)).toEqual(['Fulana Teste']);
    // Só o item com número, no teto: nada começa nem há o que acordar (vence como no teto geral).
    const s2 = setupN({ numberCount: { day: '2026-03-12', count: NEW_NUMBER_DAILY_CAP } });
    await approveNumber(s2);
    s2.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s2.sends.tick(s2.ctx)).toEqual({});
  });

  it('sendFailure em modo número: mensagens para os erros do open_number, da conferência e do teto, sem o número', () => {
    const fail = (code: string, stage: 'open' | 'send' = 'open') =>
      sendFailure({ ok: true, outcome: { ok: false, stage, error: { code, message: 'detalhe' }, quote: 'none' } }, false, false, true);
    expect(fail('NUMBER_NOT_FOUND').message).toMatch(/não mostrou esse número.*Nada foi digitado nem enviado\.$/);
    expect(fail('NUMBER_AMBIGUOUS').message).toContain('mais de um resultado com esse número');
    expect(fail('NUMBER_IS_CONTACT').message).toContain('já está nos seus contatos');
    expect(fail('NUMBER_PROFILE_CHANGED').message).toContain('perfil diferente do que você confirmou');
    expect(fail('CHAT_UNREAD').message).toBe('Já existe uma conversa com esse número, com mensagens não lidas; ela não foi aberta. Nada foi enviado. Leia você mesmo no WhatsApp e aprove de novo.');
    expect(fail('CHAT_AMBIGUOUS').message).toContain('mais de uma conversa com esse número');
    expect(fail('NEW_NUMBER_DAILY_CAP', 'send').message).toBe('O teto de ' + NEW_NUMBER_DAILY_CAP + ' envios por dia a números novos foi atingido; nada foi enviado.');
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'CHAT_UNREAD', 'CHAT_AMBIGUOUS']) {
      expect(fail(code).message).not.toMatch(/\d{4}/);
    }
  });

  it('relido do storage: envio com newNumber sem o perfil ou com perfil estragado sai da fila (nunca vira conversa da lista)', async () => {
    const base = { id: 'd1', chat: UK, text: TEXT, status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0 };
    expect((await createSendQueue({ store: { load: async () => ({ sends: [{ ...base, newNumber: true, profile: PROFILE }] }), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts: createDraftQueue({ store: { load: async () => ({}), save: () => {} } }), now: () => T0 }).state()).sends)
      .toHaveLength(1);
    for (const bad of [{ ...base, newNumber: true }, { ...base, profile: PROFILE }, { ...base, newNumber: true, profile: { title: '' } }]) {
      const s = createSendQueue({ store: { load: async () => ({ sends: [bad] }), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts: createDraftQueue({ store: { load: async () => ({}), save: () => {} } }), now: () => T0 });
      expect((await s.state()).sends, JSON.stringify(bad)).toEqual([]);
    }
  });
});
