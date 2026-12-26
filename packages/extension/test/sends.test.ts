import { DRAFT_QUEUE_MAX, draftPayloadSchema, saveContactContentParamsSchema } from '@zap/shared';
import type { SaveContactOutcome } from '@zap/shared';
import {
  NEW_NUMBER_DAILY_CAP, SEND_APPROVAL_TTL_MS, SEND_DAILY_CAP, SEND_DAY_START_HOUR, SEND_FIRST_DELAY_MAX_MS, SEND_FIRST_DELAY_MIN_MS, SEND_GAP_MAX_MS, SEND_GAP_MIN_MS,
  SEND_HOURLY_CAP, SEND_HOUR_WINDOW_MS, SEND_QUEUE_MAX, SEND_SAME_CHAT_GAP_MAX_MS, SEND_SAME_CHAT_GAP_MIN_MS, chatNameKey, listSendsResultSchema,
  sendDraftContentParamsSchema,
} from '@zap/shared';
import type { DraftPayload, SendFlowOutcome } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import type { SendReply } from '../src/connection';
import { createDraftQueue } from '../src/drafts';
import type { DraftState } from '../src/drafts';
import {
  CONTACT_NOT_SAVED, CONTACT_SAVE_MAYBE, SEND_EXPIRED, SEND_LOST, SEND_STOPPED, SEND_UNVERIFIED, STALE_SEND_MS, contactFailure, createSendQueue, nextSendDayStart,
  capKey, parseCountRecord, parseSendState, sendDay, sendFailure, sentNotice, sha256Hex,
} from '../src/sends';
import type { SendCountRecord, SendState, TickContext } from '../src/sends';

// Dados inventados.
const T0 = new Date(2026, 2, 12, 15, 30).getTime();
const SECRET = 'Oi segredo, tudo bem?';

/** Enche a fila de rascunhos com outras conversas. */
async function fillDrafts(drafts: ReturnType<typeof createDraftQueue>): Promise<void> {
  for (let i = 0; i < DRAFT_QUEUE_MAX; i++) expect(await drafts.propose({ chat: 'Conversa inventada ' + i, text: 'oi' })).toMatchObject({ ok: true });
}

function setup(opts: {
  sends?: unknown; count?: unknown; failCountSave?: boolean; failSendSave?: () => boolean; digest?: (salt: string, key: string) => Promise<string>;
} = {}) {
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
    ...(opts.digest ? { digest: opts.digest } : {}),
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

/** Conversas distintas contadas hoje no registro guardado (resumos + extra). */
const dayCount = (s: ReturnType<typeof setup>): number => {
  const r = s.count() as SendCountRecord | undefined;
  return r ? r.chats.length + (r.extra ?? 0) : 0;
};
const SALT = 'ab'.repeat(32);
/** Um registro de hoje com n conversas inventadas, cada uma contada em at(i). */
async function record(n: number, at: (i: number) => number, day = sendDay(T0)): Promise<SendCountRecord> {
  const chats = [];
  for (let i = 0; i < n; i++) chats.push({ h: await sha256Hex(SALT, 'c:' + chatNameKey('Conversa Inventada ' + i)), at: at(i) });
  return { day, salt: SALT, chats };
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
    expect(st.today).toEqual({ day: sendDay(T0), count: 0, cap: SEND_DAILY_CAP, hour: { count: 0, cap: SEND_HOURLY_CAP } });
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
    expect(r).toEqual({ ok: true, value: { chat: 'fulana teste', text: SECRET, quoting: false, emojiConversion: false } });
    expect(dayCount(s)).toBe(1);
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(dayCount(s)).toBe(1);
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
    expect(r).toEqual({ ok: true, value: { chat: 'Fulana Teste', text: SECRET, quoting: true, emojiConversion: false, quote: 'XYZ123QUOTE01' } });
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

describe('dia do envio: vira às 8h, pela hora local (sessão 4.5)', () => {
  it('sendDay: antes das 8h ainda é o dia anterior; nextSendDayStart é a próxima virada', () => {
    expect(SEND_DAY_START_HOUR).toBe(8);
    expect(sendDay(new Date(2026, 2, 13, 7, 59, 59).getTime())).toBe('2026-03-12');
    expect(sendDay(new Date(2026, 2, 13, 8, 0).getTime())).toBe('2026-03-13');
    expect(sendDay(new Date(2026, 2, 13, 0, 0).getTime())).toBe('2026-03-12');
    expect(sendDay(new Date(2026, 2, 13, 23, 59).getTime())).toBe('2026-03-13');
    // Virada de mês e de ano.
    expect(sendDay(new Date(2026, 3, 1, 3, 0).getTime())).toBe('2026-03-31');
    expect(sendDay(new Date(2027, 0, 1, 7, 0).getTime())).toBe('2026-12-31');
    expect(nextSendDayStart(new Date(2026, 2, 13, 7, 59).getTime())).toBe(new Date(2026, 2, 13, 8, 0).getTime());
    expect(nextSendDayStart(new Date(2026, 2, 13, 8, 0).getTime())).toBe(new Date(2026, 2, 14, 8, 0).getTime());
  });

  it('um envio às 07:59 conta no dia anterior; às 08:00 a contagem do dia zera (a hora não)', async () => {
    const s = setup();
    s.setNow(new Date(2026, 2, 13, 7, 59).getTime() - SEND_FIRST_DELAY_MAX_MS);
    const { ticket, done } = await started(s);
    expect(s.now()).toBe(new Date(2026, 2, 13, 7, 59).getTime());
    expect((await s.sends.authorize({ chat: 'Fulana Teste', ticket })).ok).toBe(true);
    expect(s.count()).toMatchObject({ day: '2026-03-12' });
    s.reply({ ok: true, outcome: okOutcome() });
    await done;
    expect((await s.sends.state()).today).toMatchObject({ day: '2026-03-12', count: 1, hour: { count: 1 } });
    s.setNow(new Date(2026, 2, 13, 8, 0).getTime());
    expect((await s.sends.state()).today).toMatchObject({ day: '2026-03-13', count: 0, hour: { count: 1 } });
    expect(s.count()).toMatchObject({ day: '2026-03-13', chats: [] });
    expect((s.count() as SendCountRecord).carry).toHaveLength(1);
  });

  it('uma aprovação feita às 07:50 vence às 08:00; uma feita às 08:00 vale os 60 min', async () => {
    const s = setup();
    s.setNow(new Date(2026, 2, 13, 7, 50).getTime());
    await approved(s);
    s.setNow(new Date(2026, 2, 13, 7, 59, 59).getTime());
    await s.sends.tick(s.ctx({ connected: false }));
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'approved' });
    s.setNow(new Date(2026, 2, 13, 8, 0).getTime());
    await s.sends.tick(s.ctx({ connected: false }));
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'failed', error: { code: SEND_EXPIRED } });
    const b = setup();
    b.setNow(new Date(2026, 2, 13, 8, 0).getTime());
    await approved(b);
    b.advance(SEND_APPROVAL_TTL_MS);
    await b.sends.tick(b.ctx({ connected: false }));
    expect((await b.sends.state()).sends[0]).toMatchObject({ status: 'approved' });
  });
});

describe('fila de envios: tetos por conversa (sessão 4.5)', () => {
  it('constantes: 50 conversas por dia, 10 por hora numa janela de 60 min', () => {
    expect(SEND_DAILY_CAP).toBe(50);
    expect(SEND_HOURLY_CAP).toBe(10);
    expect(SEND_HOUR_WINDOW_MS).toBe(60 * 60_000);
  });

  it('teto do dia: uma conversa nova não começa nem agenda acordar; uma que já recebeu hoje sai (não gasta outro)', async () => {
    const s = setup({ count: await record(SEND_DAILY_CAP, () => T0 - 5 * SEND_HOUR_WINDOW_MS) });
    await approved(s, 'Bruno Teste');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(0);
    const st = await s.sends.state();
    expect(st.today).toMatchObject({ day: sendDay(T0), count: SEND_DAILY_CAP, cap: SEND_DAILY_CAP });
    expect(st.sends[0]).toMatchObject({ dayCapped: true });
    expect((await s.sends.summaries()).sends[0]).toMatchObject({ dayCapped: true });
    // A mesma conversa (o mesmo nome, a menos do FE0F: a chatNameKey, a regra estrita do envio) já contou hoje: sai, e o dia continua em 50.
    const p = await s.drafts.propose({ chat: 'Conversa  Inventada 3\u{fe0f}', text: 'oi' });
    if (!p.ok) throw new Error('propose');
    await s.sends.approve(p.value.id, 'oi');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe(p.value.id);
    expect((await s.sends.authorize({ chat: 'Conversa Inventada 3', ticket: s.calls[0]!.ticket })).ok).toBe(true);
    expect(dayCount(s)).toBe(SEND_DAILY_CAP);
  });

  it('authorize no teto do dia para uma conversa nova: SEND_DAILY_CAP, sem guardar nada', async () => {
    const s = setup({ count: await record(SEND_DAILY_CAP - 1, () => T0 - 5 * SEND_HOUR_WINDOW_MS) });
    const { ticket } = await started(s);
    // A contagem chegou ao teto depois de o envio começar.
    s.setCount(await record(SEND_DAILY_CAP, () => T0 - 5 * SEND_HOUR_WINDOW_MS));
    const r = await s.sends.authorize({ chat: 'Fulana Teste', ticket });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_DAILY_CAP' } });
    expect(s.countSaves).toEqual([]);
    // Um abaixo do teto: passa e chega ao teto.
    const b = setup({ count: await record(SEND_DAILY_CAP - 1, () => T0 - 5 * SEND_HOUR_WINDOW_MS) });
    const tb = (await started(b)).ticket;
    expect((await b.sends.authorize({ chat: 'Fulana Teste', ticket: tb })).ok).toBe(true);
    expect(dayCount(b)).toBe(SEND_DAILY_CAP);
  });

  it('mesma conversa no mesmo dia não gasta outro envio do teto; outra conversa gasta', async () => {
    const s = setup();
    for (const [chat, n] of [['Fulana Teste', 1], [' Fulana  Teste ', 1], ['Bruno Teste', 2], ['Fulana Teste', 2]] as const) {
      const { ticket, done } = await started(s, chat);
      expect((await s.sends.authorize({ chat, ticket })).ok).toBe(true);
      expect(dayCount(s)).toBe(n);
      s.reply({ ok: true, outcome: okOutcome() });
      await done;
      s.advance(SEND_GAP_MAX_MS);
    }
    expect((await s.sends.state()).today).toMatchObject({ count: 2, hour: { count: 2, cap: SEND_HOURLY_CAP } });
  });

  it('hora: com 10 conversas distintas na janela, uma conversa nova é segurada (não falha) até a mais antiga sair', async () => {
    // As 10 contaram há 50, 49, ..., 41 min: a mais antiga sai da janela daqui a 10 min.
    const oldest = T0 - 50 * 60_000;
    const s = setup({ count: await record(SEND_HOURLY_CAP, (i) => oldest + i * 60_000) });
    const { notBefore } = await approved(s, 'Bruno Teste');
    const freeAt = oldest + SEND_HOUR_WINDOW_MS;
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: freeAt });
    expect(notBefore).toBeLessThan(freeAt);
    const st = await s.sends.state();
    expect(st.sends[0]).toMatchObject({ status: 'approved', heldUntil: freeAt });
    expect(st.sends[0]!.dayCapped).toBeUndefined();
    expect(st.today.hour).toEqual({ count: SEND_HOURLY_CAP, cap: SEND_HOURLY_CAP, freeAt });
    expect(st.halted).toBeUndefined();
    const sum = await s.sends.summaries();
    expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
    expect(sum.sends[0]).toMatchObject({ heldUntil: freeAt });
    s.setNow(freeAt - 1);
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: freeAt });
    expect(s.calls).toHaveLength(0);
    // A mais antiga saiu da janela: libera.
    s.setNow(freeAt);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d1');
    expect((await s.sends.authorize({ chat: 'Bruno Teste', ticket: s.calls[0]!.ticket })).ok).toBe(true);
    expect(dayCount(s)).toBe(SEND_HOURLY_CAP + 1);
  });

  it('hora: uma conversa que já contou na janela não é segurada nem conta de novo; uma nova segurada não trava a que pode sair', async () => {
    const s = setup({ count: await record(SEND_HOURLY_CAP, (i) => T0 - (30 - i) * 60_000) });
    await approved(s, 'Bruno Teste');
    s.advance(1000);
    const again = await approved(s, 'Conversa Inventada 0');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const st = await s.sends.state();
    expect(st.sends.map((e) => [e.id, e.heldUntil !== undefined])).toEqual([['d1', true], [again.id, false]]);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe(again.id);
    const before = (s.count() as SendCountRecord).chats.map((c) => c.at);
    expect((await s.sends.authorize({ chat: 'Conversa Inventada 0', ticket: s.calls[0]!.ticket })).ok).toBe(true);
    // Contou na janela: a hora dela não muda (não conta de novo), e o dia continua.
    expect((s.count() as SendCountRecord).chats.map((c) => c.at)).toEqual(before);
    expect(dayCount(s)).toBe(SEND_HOURLY_CAP);
  });

  it('hora: a conversa que contou há mais de 60 min conta de novo na janela (a hora dela é renovada), sem gastar o dia', async () => {
    const s = setup({ count: await record(1, () => T0 - SEND_HOUR_WINDOW_MS - 1) });
    const { ticket } = await started(s, 'Conversa Inventada 0');
    expect((await s.sends.authorize({ chat: 'Conversa Inventada 0', ticket })).ok).toBe(true);
    const rec = s.count() as SendCountRecord;
    expect(rec.chats).toHaveLength(1);
    expect(rec.chats[0]!.at).toBe(s.now());
  });

  it('authorize com a janela da hora cheia para uma conversa nova: SEND_HOURLY_CAP, sem guardar nada', async () => {
    const s = setup();
    const { ticket } = await started(s);
    s.setCount(await record(SEND_HOURLY_CAP, () => s.now() - 60_000));
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_HOURLY_CAP' } });
    expect(s.countSaves).toEqual([]);
    expect(sendFailure({ ok: true, outcome: { ok: false, stage: 'send', error: { code: 'SEND_HOURLY_CAP', message: 'x' }, quote: 'none' } }, false).message)
      .toBe('O limite de 10 conversas por hora foi atingido (esta conversa não tinha recebido na última hora); nada foi enviado.');
    // Sessão 4.5: a digitação interrompida traz o motivo da extensão (só motivo e contagens) e, se ela apagou o que digitou, sem typedLeft.
    const why = 'Parei a digitação: a caixa de texto perdeu o foco (3 de 9 caracteres digitados). O que eu tinha digitado foi apagado: a caixa de texto ficou vazia. Nada foi enviado.';
    expect(sendFailure({ ok: true, outcome: { ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: why }, quote: 'none' } }, false).message)
      .toBe('A digitação foi interrompida (nada foi enviado). ' + why);
    expect(sendFailure({ ok: true, outcome: { ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: why }, quote: 'cancelled' } }, true).message)
      .toBe('A digitação foi interrompida (nada foi enviado). ' + why + ' A resposta (citação) que o Zap tinha posto na caixa foi cancelada.');
    expect(sendFailure({ ok: true, outcome: { ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: why }, quote: 'left' } }, true).message)
      .toMatch(/Ficou uma citação na caixa/);
  });

  it('virada do dia: os resumos de ontem são apagados do storage (o sal fica) e a contagem zera', async () => {
    const yesterday = sendDay(T0 - 24 * 3600_000);
    const s = setup({ count: await record(SEND_DAILY_CAP, () => T0 - 24 * 3600_000, yesterday) });
    expect((await s.sends.state()).today).toMatchObject({ day: sendDay(T0), count: 0, hour: { count: 0 } });
    expect(s.count()).toEqual({ day: sendDay(T0), salt: SALT, chats: [] });
    const { ticket } = await started(s);
    expect((await s.sends.authorize({ chat: 'Fulana Teste', ticket })).ok).toBe(true);
    expect(dayCount(s)).toBe(1);
    expect((s.count() as SendCountRecord).salt).toBe(SALT);
  });

  it('formato antigo ({day, count}) de hoje conta no dia (extra), de outro dia zera; estragado conta como teto atingido', async () => {
    const old = setup({ count: { day: sendDay(T0), count: 3 } });
    expect((await old.sends.state()).today.count).toBe(3);
    const { ticket } = await started(old);
    expect((await old.sends.authorize({ chat: 'Fulana Teste', ticket })).ok).toBe(true);
    expect(old.count()).toMatchObject({ day: sendDay(T0), chats: [{ at: old.now() }], extra: 3 });
    expect(dayCount(old)).toBe(4);
    const prev = setup({ count: { day: sendDay(T0 - 24 * 3600_000), count: SEND_DAILY_CAP } });
    expect((await prev.sends.state()).today.count).toBe(0);
    for (const bad of [
      { day: 'ontem', count: 'muitos' }, { day: sendDay(T0), salt: SALT, chats: [{ h: 'nome', at: 1 }] },
      { day: sendDay(T0), chats: [{ h: 'a'.repeat(64), at: 1 }] }, { day: sendDay(T0), salt: 'curto', chats: [] }, 'lixo',
    ]) {
      const s = setup({ count: bad });
      expect((await s.sends.state()).today.count, JSON.stringify(bad)).toBe(SEND_DAILY_CAP);
      expect(s.count()).toEqual({ day: sendDay(T0), chats: [], extra: SEND_DAILY_CAP });
    }
    expect(parseCountRecord({ day: sendDay(T0), salt: SALT, chats: [] })).toEqual({ day: sendDay(T0), salt: SALT, chats: [] });
  });

  it('compatibilidade: um resumo de hoje gravado sem o prefixo de capKey não bate; a conversa conta mais uma vez (lado seguro)', async () => {
    const legacy = await sha256Hex(SALT, chatNameKey('Fulana Teste'));
    const s = setup({ count: { day: sendDay(T0), salt: SALT, chats: [{ h: legacy, at: T0 - 2 * 60 * 60_000 }] } });
    const { ticket } = await started(s, 'Fulana Teste');
    expect((await s.sends.authorize({ chat: 'Fulana Teste', ticket })).ok).toBe(true);
    const rec = s.count() as SendCountRecord;
    expect(rec.chats.map((c) => c.h)).toEqual([legacy, await sha256Hex(SALT, 'c:' + chatNameKey('Fulana Teste'))]);
    expect(dayCount(s)).toBe(2);
  });

  it('o storage.local não guarda nomes: só a data, o sal, resumos SHA-256 e horas', async () => {
    const names = ['Fulana Teste', 'Bruno Teste', 'Ana Exemplo'];
    const s = setup();
    for (const chat of names) {
      const { ticket, done } = await started(s, chat);
      expect((await s.sends.authorize({ chat, ticket })).ok).toBe(true);
      s.reply({ ok: true, outcome: okOutcome() });
      await done;
      s.advance(SEND_GAP_MAX_MS);
    }
    const saved = JSON.stringify(s.countSaves);
    for (const n of names) {
      for (const v of [n, chatNameKey(n), n.split(' ')[0]!, n.split(' ')[0]!.toLowerCase()]) expect(saved, v).not.toContain(v);
    }
    expect(saved).not.toContain(SECRET);
    const rec = s.count() as SendCountRecord;
    expect(Object.keys(rec).sort()).toEqual(['chats', 'day', 'salt']);
    expect(rec.salt).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.chats).toHaveLength(3);
    for (const c of rec.chats) expect(Object.keys(c).sort()).toEqual(['at', 'h']);
    expect(rec.chats.every((c) => /^[0-9a-f]{64}$/.test(c.h))).toBe(true);
    // O resumo é do sal local + o nome dobrado: sem o sal não se refaz com o nome sozinho.
    expect(rec.chats[0]!.h).toBe(await sha256Hex(rec.salt!, 'c:' + chatNameKey('Fulana Teste')));
    expect(rec.chats[0]!.h).not.toBe(await sha256Hex('', 'c:' + chatNameKey('Fulana Teste')));
    // E a visão (painel e list_sends) não leva resumos nem o sal.
    const views = JSON.stringify([await s.sends.state(), await s.sends.summaries()]);
    expect(views).not.toContain(rec.salt!);
    for (const c of rec.chats) expect(views).not.toContain(c.h);
  });

  it('a janela da hora atravessa a virada das 8h: com 10 na janela, a 11ª (conversa nova) é segurada; o dia zera; os resumos da véspera saem depois da janela', async () => {
    const eve = new Date(2026, 2, 13, 7, 30).getTime();
    const midnight = new Date(2026, 2, 13, 8, 0).getTime();
    const s = setup({ count: await record(SEND_HOURLY_CAP, (i) => eve + i * 60_000, sendDay(eve)) });
    s.setNow(midnight + 5 * 60_000);
    const { notBefore } = await approved(s, 'Bruno Teste');
    const freeAt = eve + SEND_HOUR_WINDOW_MS;
    expect(notBefore).toBeLessThan(freeAt);
    let st = await s.sends.state();
    expect(st.today).toEqual({ day: sendDay(s.now()), count: 0, cap: SEND_DAILY_CAP, hour: { count: SEND_HOURLY_CAP, cap: SEND_HOURLY_CAP, freeAt } });
    expect(st.sends[0]).toMatchObject({ heldUntil: freeAt });
    // No storage: o dia novo sem resumos do dia; os da véspera ainda na janela ficam só no carry (e o sal).
    const rec = s.count() as SendCountRecord;
    expect(rec).toMatchObject({ day: sendDay(s.now()), salt: SALT, chats: [] });
    expect(rec.carry).toHaveLength(SEND_HOURLY_CAP);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: freeAt });
    expect(s.calls).toHaveLength(0);
    // Uma conversa que contou na véspera, ainda na janela, passa na frente e não conta de novo na hora (mas conta no dia novo).
    const again = await approved(s, 'Conversa Inventada 5');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe(again.id);
    expect((await s.sends.authorize({ chat: 'Conversa Inventada 5', ticket: s.calls[0]!.ticket })).ok).toBe(true);
    const after = s.count() as SendCountRecord;
    expect(after.chats).toEqual([{ h: await sha256Hex(SALT, 'c:' + chatNameKey('Conversa Inventada 5')), at: eve + 5 * 60_000 }]);
    expect(after.carry).toHaveLength(SEND_HOURLY_CAP - 1);
    s.reply({ ok: true, outcome: okOutcome() });
    await r.started!.done;
    st = await s.sends.state();
    expect(st.today).toMatchObject({ count: 1, hour: { count: SEND_HOURLY_CAP } });
    // A mais antiga sai da janela: a 11ª sai.
    s.setNow(Math.max(freeAt, st.nextSendAt!));
    expect((await s.sends.tick(s.ctx())).started?.id).toBe('d1');
    expect((await s.sends.authorize({ chat: 'Bruno Teste', ticket: s.calls[1]!.ticket })).ok).toBe(true);
    // Uma hora depois, os resumos da véspera saíram do disco.
    s.setNow(eve + 2 * SEND_HOUR_WINDOW_MS);
    await s.sends.state();
    expect((s.count() as SendCountRecord).carry).toBeUndefined();
    expect(JSON.stringify(s.countSaves)).not.toContain('Bruno');
  });

  it('segurado pela hora além dos 60 min de validade não vence e sai quando a janela abre', async () => {
    const s = setup({ count: await record(SEND_HOURLY_CAP, () => T0 - 60_000) });
    await approved(s, 'Bruno Teste');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: T0 - 60_000 + SEND_HOUR_WINDOW_MS });
    expect((await s.sends.state()).sends[0]).toMatchObject({ hourHeldUntil: T0 - 60_000 + SEND_HOUR_WINDOW_MS });
    // A janela abre e enche de novo (outras conversas, que já tinham contado, saíram antes): ele continua segurado.
    s.setNow(T0 + 50 * 60_000);
    s.setCount(await record(SEND_HOURLY_CAP, () => s.now() - 1000));
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    // Passou da validade (60 min) segurado: não vence.
    s.setNow(T0 + SEND_APPROVAL_TTL_MS + 30 * 60_000);
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'approved' });
    // A janela abre: sai.
    s.setNow(T0 + 50 * 60_000 - 1000 + SEND_HOUR_WINDOW_MS);
    const r = await s.sends.tick(s.ctx());
    expect(r.started?.id).toBe('d1');
    expect(s.calls).toHaveLength(1);
    // Sem ter sido segurado, a mesma espera vence (como antes).
    const plain = setup();
    await approved(plain);
    plain.setNow(T0 + SEND_APPROVAL_TTL_MS + 1);
    await plain.sends.tick(plain.ctx({ connected: false }));
    expect((await plain.sends.state()).sends[0]).toMatchObject({ status: 'failed', error: { code: SEND_EXPIRED } });
  });

  it('segurado pela hora e depois a bridge caída por horas: vence 60 min depois de a janela abrir (a espera da hora não gasta o prazo, a da bridge sim)', async () => {
    const s = setup({ count: await record(SEND_HOURLY_CAP, () => T0 - 60_000) });
    await approved(s, 'Bruno Teste');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const opens = T0 - 60_000 + SEND_HOUR_WINDOW_MS;
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: opens });
    // A bridge cai antes de a janela abrir e fica fora por horas (o alarme continua chamando o tick).
    s.setNow(opens + SEND_APPROVAL_TTL_MS);
    await s.sends.tick(s.ctx({ connected: false }));
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'approved', hourHeldUntil: opens });
    s.setNow(opens + SEND_APPROVAL_TTL_MS + 1);
    await s.sends.tick(s.ctx({ connected: false }));
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'failed', error: { code: SEND_EXPIRED } });
    expect(s.calls).toHaveLength(0);
  });

  it('registro com o dia "do futuro" (gravado à meia-noite pelo código antigo, lido antes das 8h): não zera e é regravado com o dia de hoje', async () => {
    const early = new Date(2026, 2, 13, 7, 30).getTime();
    const rec = { ...(await record(3, () => early - 5 * SEND_HOUR_WINDOW_MS, '2026-03-13')), extra: 2 };
    const s = setup({ count: rec });
    s.setNow(early);
    expect(sendDay(early)).toBe('2026-03-12');
    expect((await s.sends.state()).today).toMatchObject({ day: '2026-03-12', count: 5 });
    expect(s.count()).toEqual({ ...rec, day: '2026-03-12' });
    // Na virada das 8h, zera como qualquer dia.
    s.setNow(new Date(2026, 2, 13, 8, 0).getTime());
    expect((await s.sends.state()).today).toMatchObject({ day: '2026-03-13', count: 0 });
  });

  it('uma aprovação que já venceu não ganha prazo novo por ficar segurada pela hora no mesmo tick', async () => {
    const s = setup();
    await approved(s, 'Bruno Teste');
    // Fica mais de 60 min sem nenhum tick (o worker dormiu) e, quando acorda, a janela da hora está cheia.
    s.setNow(T0 + SEND_APPROVAL_TTL_MS + 60_000);
    s.setCount(await record(SEND_HOURLY_CAP, () => s.now() - 60_000));
    expect(await s.sends.tick(s.ctx())).toEqual({});
    const e = (await s.sends.state()).sends[0]!;
    expect(e).toMatchObject({ status: 'failed', error: { code: SEND_EXPIRED } });
    expect(e.hourHeldUntil).toBeUndefined();
    expect(s.calls).toHaveLength(0);
  });

  it('a virada do dia do envio (08:00) vence um envio segurado pela hora', async () => {
    const late = new Date(2026, 2, 13, 7, 40).getTime();
    const s = setup({ count: await record(SEND_HOURLY_CAP, () => late - 60_000, sendDay(late)) });
    s.setNow(late);
    await approved(s, 'Bruno Teste');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    expect((await s.sends.state()).sends[0]).toMatchObject({ hourHeldUntil: late - 60_000 + SEND_HOUR_WINDOW_MS, status: 'approved' });
    s.setNow(new Date(2026, 2, 13, 8, 0).getTime());
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'failed', error: { code: SEND_EXPIRED } });
    expect(s.calls).toHaveLength(0);
  });

  it('a chave por conversa é a chatNameKey (a do envio): nomes que diferem em maiúsculas ou acentos são conversas diferentes', async () => {
    const s = setup();
    for (const [chat, n] of [['Joao Teste', 1], ['João Teste', 2], ['joao teste', 3], ['Joao Teste\u{fe0f}', 3]] as const) {
      const { ticket, done } = await started(s, chat);
      expect((await s.sends.authorize({ chat, ticket })).ok).toBe(true);
      expect(dayCount(s), chat).toBe(n);
      s.reply({ ok: true, outcome: okOutcome() });
      await done;
      s.advance(SEND_GAP_MAX_MS);
    }
    expect((s.count() as SendCountRecord).chats[1]!.h).toBe(await sha256Hex((s.count() as SendCountRecord).salt!, 'c:' + chatNameKey('João Teste')));
    // O intervalo curto (mesma conversa) também usa a chatNameKey: outra caixa é outra conversa (intervalo longo).
    const g = setup();
    g.setRandom(0);
    await approved(g, 'Joao Teste', 'um');
    await approved(g, 'joao teste', 'dois');
    g.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await g.sends.tick(g.ctx());
    g.reply({ ok: true, outcome: okOutcome() });
    await r.started!.done;
    expect(await g.sends.tick(g.ctx())).toEqual({ wakeAt: g.now() + SEND_GAP_MIN_MS });
  });

  it('45 conversas no dia e 10 na última hora, 6 novas aprovadas: nada começa nem falha; todas ficam seguradas', async () => {
    const rec = await record(45, (i) => (i < 35 ? T0 - 5 * SEND_HOUR_WINDOW_MS : T0 - (45 - i) * 60_000));
    const s = setup({ count: rec });
    for (let i = 0; i < 6; i++) await approved(s, 'Conversa Nova ' + i, 'oi ' + i);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const firstFree = T0 - 10 * 60_000 + SEND_HOUR_WINDOW_MS;
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: firstFree });
    expect(s.calls).toHaveLength(0);
    const st = await s.sends.state();
    expect(st.halted).toBeUndefined();
    expect(st.sends.every((e) => e.status === 'approved' && typeof e.hourHeldUntil === 'number')).toBe(true);
    // A previsão: as 5 primeiras seguradas pela hora; a 6ª já não cabe no dia (50).
    expect(st.sends.map((e) => [e.heldUntil !== undefined, e.dayCapped === true])).toEqual([
      [true, false], [true, false], [true, false], [true, false], [true, false], [true, true],
    ]);
    // A janela abre: sai a primeira (a mais antiga).
    s.setNow(firstFree);
    expect((await s.sends.tick(s.ctx())).started?.id).toBe(st.sends[0]!.id);
  });

  it('sem crypto.subtle (o resumo falha): recusa o envio, nada guardado', async () => {
    const s = setup({ digest: async () => { throw new Error('sem crypto.subtle'); } });
    const { ticket } = await started(s);
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(s.countSaves).toEqual([]);
  });
});

describe('fila de envios: um clique, espera e cancelar na espera (sessão 4.5)', () => {
  it('o relógio volta entre dois cliques na mesma conversa: saem na ordem dos cliques (sessão 4.21)', async () => {
    const s = setup();
    await approved(s, 'Fulana Teste', 'primeira');
    s.advance(-2 * 60_000);
    await approved(s, 'Fulana Teste', 'segunda');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    // A segunda já poderia sair; a primeira ainda espera a hora dela.
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    s.advance(2 * 60_000);
    const r = await s.sends.tick(s.ctx());
    expect(s.calls.map((c) => c.draft.text)).toEqual(['primeira']);
    s.reply({ ok: true, outcome: okOutcome() });
    await r.started!.done;
    s.advance(SEND_SAME_CHAT_GAP_MAX_MS);
    await s.sends.tick(s.ctx());
    expect(s.calls.map((c) => c.draft.text)).toEqual(['primeira', 'segunda']);
  });

  it('entre conversas também vale a ordem dos cliques; e uma de nome só parecido não espera a outra', async () => {
    const s = setup();
    await approved(s, 'mae', 'primeira');
    s.advance(-2 * 60_000);
    await approved(s, 'Mãe', 'segunda');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    await s.sends.tick(s.ctx());
    expect(s.calls.map((c) => c.draft.text)).toEqual(['segunda']);
    const x = setup();
    await approved(x, 'mae', 'primeira');
    x.advance(-2 * 60_000);
    await approved(x, 'Outra Teste', 'segunda');
    x.advance(5 * 60_000);
    await x.sends.tick(x.ctx());
    expect(x.calls.map((c) => c.draft.text)).toEqual(['primeira']);
  });

  it('mensagens seguidas para a mesma conversa: 3 a 8 s entre elas; para outra conversa, 30 a 90 s', async () => {
    expect([SEND_SAME_CHAT_GAP_MIN_MS, SEND_SAME_CHAT_GAP_MAX_MS]).toEqual([3_000, 8_000]);
    const s = setup();
    s.setRandom(0);
    await approved(s, 'Fulana Teste', 'primeira');
    s.advance(100);
    await approved(s, 'Fulana Teste', 'segunda');
    s.advance(100);
    await approved(s, 'Bruno Teste', 'terceira');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r1 = await s.sends.tick(s.ctx());
    expect(r1.started?.id).toBe('d1');
    s.reply({ ok: true, outcome: okOutcome() });
    await r1.started!.done;
    const end1 = s.now();
    const st = await s.sends.state();
    expect(st.nextSameChatAt).toBe(end1 + SEND_SAME_CHAT_GAP_MIN_MS);
    expect(st.nextSendAt).toBe(end1 + SEND_GAP_MIN_MS);
    // A segunda é da mesma conversa (nome dobrado igual): sai depois do intervalo curto.
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: end1 + SEND_SAME_CHAT_GAP_MIN_MS });
    s.advance(SEND_SAME_CHAT_GAP_MIN_MS);
    const r2 = await s.sends.tick(s.ctx());
    expect(r2.started?.id).toBe('d2');
    expect(s.calls[1]!.draft.text).toBe('segunda');
    s.reply({ ok: true, outcome: okOutcome() });
    await r2.started!.done;
    const end2 = s.now();
    // A terceira é de outra conversa: espera o intervalo longo.
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: end2 + SEND_GAP_MIN_MS });
    s.advance(SEND_GAP_MIN_MS - 1);
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: end2 + SEND_GAP_MIN_MS });
    s.advance(1);
    const r3 = await s.sends.tick(s.ctx());
    expect(r3.started?.id).toBe('d3');
    // O sorteio vai até o máximo.
    s.setRandom(0.999999);
    s.reply({ ok: true, outcome: okOutcome() });
    await r3.started!.done;
    const st3 = await s.sends.state();
    expect(st3.nextSameChatAt! - s.now()).toBe(SEND_SAME_CHAT_GAP_MAX_MS);
    expect(st3.nextSendAt! - s.now()).toBe(SEND_GAP_MAX_MS);
  });

  it('a espera antes do primeiro envio é de 6 a 8 s; cancelar na espera volta aos rascunhos e nada sai', async () => {
    expect([SEND_FIRST_DELAY_MIN_MS, SEND_FIRST_DELAY_MAX_MS]).toEqual([6_000, 8_000]);
    const s = setup();
    s.setRandom(0);
    const { id, notBefore } = await approved(s);
    expect(notBefore - T0).toBe(SEND_FIRST_DELAY_MIN_MS);
    s.advance(SEND_FIRST_DELAY_MIN_MS - 1);
    expect(await s.sends.tick(s.ctx())).toEqual({ wakeAt: notBefore });
    expect(await s.sends.cancel(id)).toEqual({ ok: true, value: { cancelled: true } });
    expect((await s.drafts.state()).drafts).toMatchObject([{ id, status: 'pending', text: SECRET }]);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(0);
    expect(s.count()).toBeUndefined();
  });

  it('aprovar o mesmo rascunho duas vezes (clique duplo) só aprova uma vez; o segundo é um aviso, nunca outro envio', async () => {
    const s = setup();
    const p = await s.drafts.propose({ chat: 'Fulana Teste', text: SECRET });
    const q = await s.drafts.propose({ chat: 'Bruno Teste', text: 'outro' });
    if (!p.ok || !q.ok) throw new Error('propose');
    const [a, b] = await Promise.all([s.sends.approve(p.value.id, SECRET), s.sends.approve(p.value.id, SECRET)]);
    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false });
    expect(b.ok ? '' : b.error.message).not.toContain('segredo');
    expect((await s.sends.state()).sends.map((e) => e.id)).toEqual([p.value.id]);
    // O outro rascunho continua na fila de rascunhos: o clique duplo não aprovou dois.
    expect((await s.drafts.state()).drafts.map((d) => d.id)).toEqual([q.value.id]);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    await s.sends.tick(s.ctx());
    expect(await s.sends.tick(s.ctx())).toEqual({});
    expect(s.calls).toHaveLength(1);
  });
});

describe('fila de envios: parada no primeiro erro', () => {
  it.each(['cancel', 'discard'] as const)('resolver o cartão que falhou (%s) libera a fila se não há mais nada esperando', async (action) => {
    const s = setup();
    const first = await started(s);
    s.reply({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'CHAT_OPEN_FAILED', message: 'x' }, quote: 'none' } });
    await first.done;
    expect((await s.sends.state()).halted).toMatchObject({ code: 'CHAT_OPEN_FAILED' });
    expect(await s.sends[action]('d1')).toMatchObject({ ok: true });
    expect((await s.sends.state()).halted).toBeUndefined();
    if (action === 'discard') return;
    // Um clique em Enviar basta: sai sem passar por "Retomar envios".
    expect(await s.sends.approve('d1', SECRET)).toMatchObject({ ok: true });
    s.advance(SEND_GAP_MAX_MS);
    expect((await s.sends.tick(s.ctx())).started?.id).toBe('d1');
  });

  it('resolver o cartão não libera a fila com outro esperando, nem sem saber se a mensagem saiu, nem um cartão que não a parou', async () => {
    const s = setup();
    const first = await started(s);
    await approved(s, 'Beltrano Silva');
    s.reply({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'CHAT_OPEN_FAILED', message: 'x' }, quote: 'none' } });
    await first.done;
    expect(await s.sends.cancel('d1')).toMatchObject({ ok: true });
    expect((await s.sends.state()).halted).toMatchObject({ code: 'CHAT_OPEN_FAILED' });

    const w = setup();
    const lost = await started(w);
    w.reply({ ok: false, code: 'TIMEOUT' });
    await lost.done;
    expect(await w.sends.cancel('d1')).toMatchObject({ ok: true });
    expect((await w.sends.state()).halted).toBeDefined();

    const old = { chat: 'Fulana Teste', text: SECRET, createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0 };
    const o = setup({ sends: { sends: [{ ...old, id: 'a1', status: 'failed', error: { code: SEND_EXPIRED, message: 'x' } }], halted: { code: SEND_UNVERIFIED, message: 'y', at: T0 } } });
    expect(await o.sends.discard('a1')).toMatchObject({ ok: true });
    expect((await o.sends.state()).halted).toMatchObject({ code: SEND_UNVERIFIED });
  });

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
  it('cancelar volta aos rascunhos como pending com o mesmo id; conflito de conversa: erro, e o envio fica, parado', async () => {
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
    expect((await s.sends.state()).sends).toMatchObject([{ id: 'd1', status: 'failed', error: { code: SEND_STOPPED } }]);
  });

  // Sessão 4.14: sem lugar nos rascunhos, a mensagem aprovada não sai mesmo assim.
  it.each([
    ['já há um rascunho da conversa', 'BUSY', 'Já há um rascunho dessa conversa'],
    ['a fila de rascunhos está cheia', 'DRAFT_QUEUE_FULL', 'A fila de rascunhos está cheia'],
  ])('cancelar quando %s: o envio para, o erro diz por quê, os outros seguem e ele volta quando houver lugar', async (_n, code, why) => {
    const s = setup();
    await approved(s);
    if (code === 'BUSY') await s.drafts.propose({ chat: 'Fulana Teste', text: 'outro' });
    else await fillDrafts(s.drafts);
    const r = await s.sends.cancel('d1');
    expect(r).toMatchObject({ ok: false, error: { code } });
    if (r.ok) throw new Error('cancel');
    expect(r.error.message).toContain('O envio parou: a mensagem não vai sair, mas não voltou aos rascunhos. ' + why);
    expect(r.error.message).not.toContain(SECRET);
    const st = await s.sends.state();
    expect(st.sends).toMatchObject([{ id: 'd1', text: SECRET, status: 'failed', error: { code: SEND_STOPPED } }]);
    expect(st.halted).toBeUndefined();
    // Guardado assim: um service worker novo também não o envia.
    expect(s.sendSaves.at(-1)!.sends[0]).toMatchObject({ id: 'd1', status: 'failed' });
    s.advance(SEND_FIRST_DELAY_MAX_MS + SEND_GAP_MAX_MS);
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    expect(s.calls).toEqual([]);
    // De novo, ainda sem lugar: o mesmo erro, e continua parado.
    expect(await s.sends.cancel('d1')).toEqual(r);
    const other = (await s.drafts.state()).drafts[0]!;
    await s.drafts.discard(other.id);
    expect(await s.sends.cancel('d1')).toEqual({ ok: true, value: { cancelled: true } });
    expect((await s.sends.state()).sends).toEqual([]);
    expect((await s.drafts.state()).drafts.at(-1)).toMatchObject({ id: 'd1', text: SECRET, status: 'pending' });
  });

  it('cancelar sem lugar um que já tinha falhado: o erro da falha fica, e a resposta não diz que ele não saiu', async () => {
    const s = setup();
    const { done } = await started(s);
    s.reply({ ok: false, code: 'TIMEOUT' });
    await done;
    const before = (await s.sends.state()).sends[0]!;
    await s.drafts.propose({ chat: 'Fulana Teste', text: 'outro' });
    const r = await s.sends.cancel('d1');
    expect(r).toMatchObject({ ok: false, error: { code: 'BUSY', message: expect.stringMatching(/^Este envio já estava parado e não voltou aos rascunhos\. /) } });
    expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'failed', error: before.error });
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
    expect(sendFailure(out('SEND_DAILY_CAP', { stage: 'send', typedLeft: true }), false).message).toMatch(/teto de 50 conversas por dia/);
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

  it('aprovado antes da virada das 8h (às 07:50) vence às 08:00 (mesmo com menos de 1 h), inclusive com a fila parada', async () => {
    const late = new Date(2026, 2, 13, 7, 50).getTime();
    const base = { chat: 'Fulana Teste', text: SECRET, createdAt: late, approvedAt: late, notBefore: late + 5000, updatedAt: late, status: 'approved' };
    const s = setup({ sends: { sends: [{ ...base, id: 'a1' }], halted: { code: 'X', message: 'parou', at: late } } });
    s.setNow(new Date(2026, 2, 13, 8, 0).getTime());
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
    expect(await s.sends.authorize({ chat: 'ana exemplo', ticket: s.calls[0]!.ticket })).toEqual({ ok: true, value: { chat: 'ana exemplo', text: SECRET, quoting: false, emojiConversion: false } });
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
      expect(await s.sends.authorize({ chat: typed, ticket })).toEqual({ ok: true, value: { chat: typed, text: SECRET, quoting: false, emojiConversion: false } });
      expect(dayCount(s)).toBe(1);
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
    return { drafts, sends, ctx, calls, order, advance: (ms: number) => (t += ms), count: () => count, numberCount: () => numberCount, setNumberCount: (c: unknown) => (numberCount = c), setCount: (c: unknown) => (count = c), failNumberLoadNow: () => (failNumberLoad = true) };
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

  // Sessão 4.14. Uma proposta com número é barrada com um envio desses na fila: o conflito só vem de uma corrida (o restore a imita).
  it.each([
    ['o mesmo número já nos rascunhos', 'BUSY', UK],
    ['outro número nos rascunhos', 'NEW_NUMBER_BUSY', UK2],
    ['a fila cheia', 'DRAFT_QUEUE_FULL', null],
  ])('cancelar sem lugar (%s): o envio para e nada sai', async (_n, code, chat) => {
    const s = setupN();
    const id = await approveNumber(s);
    if (chat === null) await fillDrafts(s.drafts);
    else await s.drafts.restore({ id: 'd99', chat, text: TEXT, newNumber: true, profile: { title: chat }, status: 'pending', createdAt: T0, updatedAt: T0 });
    const r = await s.sends.cancel(id);
    expect(r).toMatchObject({ ok: false, error: { code, message: expect.stringContaining('a mensagem não vai sair') } });
    expect(JSON.stringify(r)).not.toMatch(/7700|900123|900456/);
    expect((await s.sends.state()).sends).toMatchObject([{ id, newNumber: true, profile: PROFILE, status: 'failed', error: { code: SEND_STOPPED } }]);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect((await s.sends.tick(s.ctx)).started).toBeUndefined();
    expect(s.calls).toEqual([]);
    await s.drafts.discard((await s.drafts.state()).drafts[0]!.id);
    expect(await s.sends.cancel(id)).toMatchObject({ ok: true });
    expect((await s.drafts.state()).drafts.at(-1)).toMatchObject({ id, chat: UK, newNumber: true, profile: PROFILE });
  });

  it('authorize compara os dígitos do título (ou o título do perfil confirmado), não o nome dobrado', async () => {
    const bidi = String.fromCodePoint(0x202a) + '+44 7700 900123' + String.fromCodePoint(0x202c);
    for (const title of ['+44 7700 900123', bidi, 'Clínica Exemplo']) {
      const s = setupN();
      const { ticket } = await startNumber(s);
      const r = await s.sends.authorize({ chat: title, ticket });
      // Sessão 4.3: o número da fila vai ao content script (number), que só aperta Enter na conversa aberta pelo open_number com ele.
      expect(r, title).toEqual({ ok: true, value: { chat: title, text: TEXT, quoting: false, emojiConversion: false, number: UK } });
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
    // Sessão 4.5: o registro geral conta conversas; a chave de um número novo é o número canônico da fila (capKey), nunca o título.
    const rec = s.count() as SendCountRecord;
    expect(rec.day).toBe('2026-03-12');
    expect(rec.chats).toHaveLength(1);
    expect(rec.chats[0]!.h).toBe(await sha256Hex(rec.salt!, 'n:' + UK));
    expect(JSON.stringify(rec)).not.toContain('7700');
  });

  it('a contagem de números novos vira junto com o dia do envio (às SEND_DAY_START_HOUR, não à meia-noite)', async () => {
    const s = setupN({ numberCount: { day: '2026-03-12', count: NEW_NUMBER_DAILY_CAP } });
    // T0 é 12/03 às 15:30; 13/03 às 07:59 ainda é o dia do envio de 12/03: o teto continua atingido.
    s.advance(new Date(2026, 2, 13, SEND_DAY_START_HOUR - 1, 59).getTime() - T0);
    expect(sendDay(new Date(2026, 2, 13, SEND_DAY_START_HOUR - 1, 59).getTime())).toBe('2026-03-12');
    expect((await s.sends.state()).newNumbers).toEqual({ count: NEW_NUMBER_DAILY_CAP, cap: NEW_NUMBER_DAILY_CAP });
    // Às 08:00 vira: zera, como a contagem das conversas.
    s.advance(60_000);
    expect((await s.sends.state()).newNumbers).toEqual({ count: 0, cap: NEW_NUMBER_DAILY_CAP });
  });

  it('um registro de números novos "do futuro" (gravado à meia-noite pelo código antigo, lido às 07:00) conta como hoje e é regravado', async () => {
    const s = setupN({ numberCount: { day: '2026-03-13', count: NEW_NUMBER_DAILY_CAP } });
    // 13/03 às 07:00 ainda é o dia do envio de 12/03: o registro de 13/03 não zera (o lado seguro): o teto continua atingido.
    s.advance(new Date(2026, 2, 13, 7, 0).getTime() - T0);
    expect((await s.sends.state()).newNumbers).toEqual({ count: NEW_NUMBER_DAILY_CAP, cap: NEW_NUMBER_DAILY_CAP });
    expect(s.numberCount()).toEqual({ day: '2026-03-12', count: NEW_NUMBER_DAILY_CAP });
    // Um de antes de hoje zera.
    const old = setupN({ numberCount: { day: '2026-03-11', count: NEW_NUMBER_DAILY_CAP } });
    expect((await old.sends.state()).newNumbers).toEqual({ count: 0, cap: NEW_NUMBER_DAILY_CAP });
  });

  it('capKey: "n:" + o número canônico e "c:" + a chatNameKey; um nome igual ao número não divide a chave', () => {
    expect(capKey({ chat: UK, newNumber: true })).toBe('n:' + UK);
    expect(capKey({ chat: 'Fulana Teste' })).toBe('c:' + chatNameKey('Fulana Teste'));
    expect(capKey({ chat: UK })).not.toBe(capKey({ chat: UK, newNumber: true }));
  });

  it('os tetos por conversa (sessão 4.5) também valem para um número novo: janela da hora cheia, SEND_HOURLY_CAP, nada contado', async () => {
    const salt = 'ab'.repeat(32);
    const chats: { h: string; at: number }[] = [];
    for (let i = 0; i < SEND_HOURLY_CAP; i++) chats.push({ h: await sha256Hex(salt, 'c:' + chatNameKey('Conversa Inventada ' + i)), at: T0 - 60_000 });
    // O agendador segura o número novo com a janela cheia (não começa)...
    const held = setupN({ count: { day: '2026-03-12', salt, chats } });
    await approveNumber(held);
    held.advance(SEND_FIRST_DELAY_MAX_MS);
    expect((await held.sends.tick(held.ctx)).started).toBeUndefined();
    // ...e a autorização confere de novo: a janela encheu depois de começar, nada é contado.
    const s = setupN();
    const { ticket } = await startNumber(s);
    s.setCount({ day: '2026-03-12', salt, chats });
    expect(await s.sends.authorize({ chat: '+44 7700 900123', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_HOURLY_CAP' } });
    expect(s.order).toEqual([]);
    expect(s.numberCount()).toBeUndefined();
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

describe('fila de envios: salvar contato novo (saveContact, sessão 4.4)', () => {
  // Dados inventados: números só das faixas reservadas para ficção; nomes claramente inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  const TEXT = 'Oi, quero marcar uma consulta.';
  const TITLE = '+44 7700 900123';
  function setupC() {
    let t = T0;
    let n = 0;
    let tk = 0;
    const sendSaves: SendState[] = [];
    let numberCount: unknown;
    const drafts = createDraftQueue({
      store: { load: async () => ({}), save: () => {} },
      now: () => t,
      newId: () => 'd' + ++n,
      sendBusy: () => sends.busy(),
      numbers: { find: async (num) => (num === UK ? { ...PROFILE } : undefined) },
      sendNumbers: () => sends.newNumbers(),
    });
    let count: unknown;
    const sends = createSendQueue({
      store: { load: async () => ({}), save: (s) => void sendSaves.push(JSON.parse(JSON.stringify(s))) },
      countStore: { load: async () => count, save: (c) => void (count = { ...c }) },
      newNumberCountStore: { load: async () => numberCount, save: (c) => void (numberCount = { ...c }) },
      drafts,
      now: () => t,
      random: () => 0,
      newTicket: () => 'ticket-' + String(++tk).padStart(12, '0'),
    });
    const calls: { ticket: string; draft: DraftPayload }[] = [];
    let pending: ((reply: SendReply) => void) | undefined;
    const ctx: TickContext = {
      connected: true, acceptBusy: () => false,
      send: (ticket, draft) => (calls.push({ ticket, draft }), new Promise((res) => (pending = res))),
    };
    return {
      drafts, sends, ctx, calls, sendSaves,
      advance: (ms: number) => (t += ms),
      reply: (x: SendReply) => pending!(x),
      setNumberCount: (c: unknown) => (numberCount = c),
    };
  }
  type C = ReturnType<typeof setupC>;
  async function approveC(s: C, over: object = {}) {
    const p = await s.drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME, ...over });
    if (!p.ok) throw new Error('propose: ' + p.error.code);
    // Sessão 4.7: com nome proposto, a aprovação leva a escolha que o cartão mostrou (marcado).
    const named = (await s.drafts.state()).drafts.find((d) => d.id === p.value.id)!.saveContact !== undefined;
    const a = await s.sends.approve(p.value.id, TEXT, named ? true : undefined);
    if (!a.ok) throw new Error('approve: ' + a.error.code);
    return p.value.id;
  }
  async function startC(s: C, over: object = {}) {
    const id = await approveC(s, over);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx);
    if (!r.started) throw new Error('não começou');
    return { id, done: r.started.done, ticket: s.calls.at(-1)!.ticket };
  }
  /** Começa o envio e autoriza o send_draft (como a bridge faz antes do save_contact). */
  async function sentC(s: C, chat = TITLE, over: object = {}) {
    const st = await startC(s, over);
    const a = await s.sends.authorize({ chat, ticket: st.ticket });
    if (!a.ok) throw new Error('authorize: ' + a.error.code);
    return st;
  }
  const NOT = { ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } };
  const outcome = (contact?: SaveContactOutcome, verified = true): SendFlowOutcome => ({
    ok: true,
    opened: { name: TITLE, opened: true },
    sent: { chat: TITLE, sent: true, verified, durationMs: 1500 },
    ...(contact ? { contact } : {}),
  });

  it('a aprovação guarda o nome; o payload do envio o leva; list_sends e o painel mostram; cancelar o devolve aos rascunhos', async () => {
    const s = setupC();
    const { id } = await startC(s);
    expect(s.calls[0]!.draft).toEqual({ chat: UK, text: TEXT, newNumber: true, profile: PROFILE, saveContact: NAME });
    expect(draftPayloadSchema.safeParse(s.calls[0]!.draft).success).toBe(true);
    const sum = await s.sends.summaries();
    expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
    expect(sum.sends[0]).toMatchObject({ id, newNumber: true, saveContact: NAME });
    expect((await s.sends.state()).sends[0]).toMatchObject({ saveContact: NAME });
    const c = setupC();
    const cid = await approveC(c);
    expect(await c.sends.cancel(cid)).toEqual({ ok: true, value: { cancelled: true } });
    expect((await c.drafts.state()).drafts).toMatchObject([{ id: cid, newNumber: true, profile: PROFILE, saveContact: NAME, status: 'pending' }]);
  });

  it('authorizeSave sem envio em andamento, com bilhete errado ou parâmetros fora do formato: recusa, sem repetir bilhete, número ou nome', async () => {
    const s = setupC();
    expect(await s.sends.authorizeSave({ chat: TITLE, ticket: 'ticket-000000000001' })).toMatchObject(NOT);
    const { ticket } = await sentC(s);
    // Bilhete errado queima a vez do certo (falha fechada).
    const wrong = await s.sends.authorizeSave({ chat: TITLE, ticket: 'ticket-999999999999' });
    expect(wrong).toMatchObject(NOT);
    expect(JSON.stringify(wrong)).not.toMatch(/ticket-|7700|Fulano|Clínica/);
    expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject(NOT);
    // Número e nome nos parâmetros (strict): recusa e queima; nunca vêm do RPC.
    const b = setupC();
    const tb = (await sentC(b)).ticket;
    expect(await b.sends.authorizeSave({ chat: TITLE, ticket: tb, number: '+447700900999', name: 'Outro Nome Inventado' })).toMatchObject(NOT);
    expect(await b.sends.authorizeSave({ chat: TITLE, ticket: tb })).toMatchObject(NOT);
    for (const bad of [undefined, null, {}, { chat: TITLE }, { ticket: tb }, { chat: '', ticket: tb }, 'x']) {
      const c = setupC();
      const tc = (await sentC(c)).ticket;
      expect(await c.sends.authorizeSave(bad), JSON.stringify(bad)).toMatchObject(NOT);
      expect(await c.sends.authorizeSave({ chat: TITLE, ticket: tc })).toMatchObject(NOT);
    }
  });

  it('antes do send_draft autorizado: recusa e queima (nem depois do send_draft passa)', async () => {
    const s = setupC();
    const { ticket } = await startC(s);
    expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject(NOT);
    expect((await s.sends.authorize({ chat: TITLE, ticket })).ok).toBe(true);
    expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject(NOT);
  });

  it('send_draft recusado (teto de números novos): o save_contact também é recusado', async () => {
    const s = setupC();
    const { ticket } = await startC(s);
    s.setNumberCount({ day: sendDay(T0), count: NEW_NUMBER_DAILY_CAP });
    expect(await s.sends.authorize({ chat: TITLE, ticket })).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_DAILY_CAP' } });
    expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject(NOT);
  });

  it('certo: devolve a conversa, e o número e o nome da fila; uso único', async () => {
    for (const title of [TITLE, 'Clínica Exemplo']) {
      const s = setupC();
      const { ticket } = await sentC(s, title);
      const r = await s.sends.authorizeSave({ chat: title, ticket });
      // toEqual: nenhuma chave a mais.
      // Sessão 4.9: sem o opt-out, sync ligado (o padrão do usuário), sempre explícito.
      expect(r, title).toEqual({ ok: true, value: { chat: title, number: UK, name: NAME, sync: true } });
      expect(saveContactContentParamsSchema.safeParse(r.ok ? r.value : null).success).toBe(true);
      expect(await s.sends.authorizeSave({ chat: title, ticket }), title).toMatchObject(NOT);
    }
  });

  it('item sem saveContact, conversa que não confere ou diferente da do send_draft: recusa', async () => {
    const a = setupC();
    const ta = (await sentC(a, TITLE, { saveContact: undefined })).ticket;
    expect(await a.sends.authorizeSave({ chat: TITLE, ticket: ta })).toMatchObject(NOT);
    // O send_draft no título do número; o save_contact no título do perfil (outra conversa para o RPC): recusa.
    const b = setupC();
    const tb = (await sentC(b, TITLE)).ticket;
    expect(await b.sends.authorizeSave({ chat: 'Clínica Exemplo', ticket: tb })).toMatchObject(NOT);
    // Uma conversa da lista nunca salva contato.
    const c = setupC();
    const p = await c.drafts.propose({ chat: 'Fulana Teste', text: 'oi' });
    if (!p.ok) throw new Error('propose');
    await c.sends.approve(p.value.id, 'oi');
    c.advance(SEND_FIRST_DELAY_MAX_MS);
    await c.sends.tick(c.ctx);
    const tc = c.calls.at(-1)!.ticket;
    expect((await c.sends.authorize({ chat: 'Fulana Teste', ticket: tc })).ok).toBe(true);
    expect(await c.sends.authorizeSave({ chat: 'Fulana Teste', ticket: tc })).toMatchObject(NOT);
  });

  it('o send_draft numa conversa que não confere com o número nunca chega a abrir a vez do salvar', async () => {
    const s = setupC();
    const { ticket } = await startC(s);
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(await s.sends.authorizeSave({ chat: 'Fulana Teste', ticket })).toMatchObject(NOT);
  });

  it('depois do fim do envio, o bilhete não vale para salvar', async () => {
    const s = setupC();
    const { ticket, done } = await sentC(s);
    s.reply({ ok: true, outcome: outcome({ ok: true, result: { saved: true, name: NAME } }) });
    await done;
    expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject(NOT);
  });


  it('sessão 4.9: o nome que o open_number conferiu nos dados do contato vale no authorize e no authorizeSave só deste envio', async () => {
    const BUSINESS = 'Padaria Inventada Ltda';
    const s = setupC();
    const { ticket } = await startC(s);
    // Antes do registro: o nome da empresa não é o número nem o título do perfil.
    const plain = setupC();
    const tp = (await startC(plain)).ticket;
    expect(await plain.sends.authorize({ chat: BUSINESS, ticket: tp })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    // O registro: só o número do envio em andamento, com um nome válido.
    expect(await s.sends.noteNumberOpened('+447700900456', BUSINESS)).toBe(false);
    expect(await s.sends.noteNumberOpened(UK, '')).toBe(false);
    expect(await s.sends.noteNumberOpened(UK, 'x'.repeat(201))).toBe(false);
    expect(await s.sends.noteNumberOpened(UK, 42)).toBe(false);
    // Revisão da sessão 4.9: um nome com forma de telefone nunca é registrado.
    expect(await s.sends.noteNumberOpened(UK, '+44 7700 900456')).toBe(false);
    expect(await s.sends.noteNumberOpened(UK, BUSINESS)).toBe(true);
    // O mesmo nome de novo (só o FE0F de diferença) continua valendo.
    expect(await s.sends.noteNumberOpened(UK, BUSINESS + '\u{fe0f}')).toBe(true);
    // Outro nome não passa; o nome registrado passa, com o número da fila ao content script.
    const other = setupC();
    const to = (await startC(other)).ticket;
    expect(await other.sends.noteNumberOpened(UK, BUSINESS)).toBe(true);
    expect(await other.sends.authorize({ chat: 'Outra Empresa Inventada', ticket: to })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(await s.sends.authorize({ chat: BUSINESS, ticket })).toEqual({ ok: true, value: { chat: BUSINESS, text: TEXT, quoting: false, emojiConversion: false, number: UK } });
    // Depois do send_draft autorizado, nada mais é registrado; o salvar vale na mesma conversa.
    expect(await s.sends.noteNumberOpened(UK, 'Outro Nome Inventado')).toBe(false);
    expect(await s.sends.authorizeSave({ chat: BUSINESS, ticket })).toEqual({ ok: true, value: { chat: BUSINESS, number: UK, name: NAME, sync: true } });
  });

  it('sessão 4.9: dois nomes diferentes no mesmo envio derrubam o registro; sem envio (um aceite) nada é registrado', async () => {
    const BUSINESS = 'Padaria Inventada Ltda';
    const s = setupC();
    const { ticket } = await startC(s);
    expect(await s.sends.noteNumberOpened(UK, BUSINESS)).toBe(true);
    expect(await s.sends.noteNumberOpened(UK, 'Outra Empresa Inventada')).toBe(false);
    expect(await s.sends.noteNumberOpened(UK, BUSINESS)).toBe(false);
    expect(await s.sends.authorize({ chat: BUSINESS, ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    // Sem envio em andamento (o aceite do painel nunca corre junto de um envio): nada é registrado, e o envio que começa depois recusa.
    const a = setupC();
    await approveC(a);
    expect(await a.sends.noteNumberOpened(UK, BUSINESS)).toBe(false);
    a.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await a.sends.tick(a.ctx);
    if (!r.started) throw new Error('não começou');
    const ta = a.calls.at(-1)!.ticket;
    expect(await a.sends.authorize({ chat: BUSINESS, ticket: ta })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
  });

  it('sessão 4.9: o registro some quando o envio termina (o próximo envio do mesmo número não o herda)', async () => {
    const BUSINESS = 'Padaria Inventada Ltda';
    const s = setupC();
    const first = await startC(s);
    expect(await s.sends.noteNumberOpened(UK, BUSINESS)).toBe(true);
    // O envio termina sem sair (falha antes do Enter): a fila para; o usuário retoma e aprova de novo o mesmo número.
    s.reply({ ok: true, outcome: { ok: false, stage: 'open', quote: 'none', error: { code: 'CHAT_OPEN_FAILED', message: 'x' } } });
    await first.done;
    expect(await s.sends.noteNumberOpened(UK, BUSINESS)).toBe(false);
    await s.sends.discard(first.id);
    expect(await s.sends.resume()).toMatchObject({ ok: true });
    const second = await startC(s);
    expect(second.ticket).not.toBe(first.ticket);
    expect(await s.sends.authorize({ chat: BUSINESS, ticket: second.ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(await s.sends.authorizeSave({ chat: BUSINESS, ticket: second.ticket })).toMatchObject(NOT);
  });

  it('finish com o contato salvo: lastSend.contactSaved true, o nome só no painel (não no list_sends), sem parada', async () => {
    const s = setupC();
    const { done } = await sentC(s);
    s.reply({ ok: true, outcome: outcome({ ok: true, result: { saved: true, name: 'Nome lido da tela', synced: true } }) });
    await done;
    const st = await s.sends.state();
    expect(st.sends).toEqual([]);
    expect(st.halted).toBeUndefined();
    expect(st.lastSend).toEqual({ chat: UK, ok: true, verified: true, at: T0 + SEND_FIRST_DELAY_MAX_MS, contactSaved: true, contactName: NAME });
    // O nome com que salvou é o da fila, nunca o que a tela mostrou.
    expect(JSON.stringify(st)).not.toContain('Nome lido da tela');
    expect(sentNotice(st.lastSend!)).toBe('Mensagem enviada para "' + UK + '". Contato salvo como "' + NAME + '".');
    const sum = await s.sends.summaries();
    expect(sum.lastSend).toEqual({ chat: UK, ok: true, verified: true, at: T0 + SEND_FIRST_DELAY_MAX_MS, contactSaved: true });
    expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
    // Relido do storage, o nome continua para o painel.
    expect(parseSendState(s.sendSaves.at(-1)).lastSend).toMatchObject({ contactSaved: true, contactName: NAME });
  });

  it('finish com o salvar recusado antes do clique: a fila para com o código e a mensagem, sem nome nem número', async () => {
    const cases: [string, RegExp][] = [
      // Sessão 4.8: depois de uma troca de país, a pesquisa e o telefone podem ter recebido texto: só "nada foi salvo".
      ['CONTACT_FORM_UNEXPECTED', /formulário "Novo contato" do WhatsApp não estava como o esperado, então nada foi salvo \(o formulário foi fechado sem salvar\)/],
      ['CONTACT_EXISTS', /já está nos seus contatos/],
      ['CONTACT_SAVE_NOT_AUTHORIZED', /não deu para conferir que a conversa aberta/],
      ['CHAT_MISMATCH', /não deu para conferir que a conversa aberta/],
      ['TAB_HIDDEN', /segundo plano/],
      ['CODIGO_INVENTADO', /não deu certo \(CODIGO_INVENTADO\)/],
    ];
    for (const [code, re] of cases) {
      const s = setupC();
      const { done } = await sentC(s);
      s.reply({ ok: true, outcome: outcome({ ok: false, error: { code, message: 'detalhe com ' + NAME + ' e ' + UK } }) });
      await done;
      const st = await s.sends.state();
      expect(st.halted, code).toMatchObject({ code });
      expect(st.halted!.message.startsWith(CONTACT_NOT_SAVED), code).toBe(true);
      expect(st.halted!.message, code).toMatch(re);
      expect(st.halted!.message, code).not.toMatch(/Fulano|7700|detalhe/);
      expect(st.lastSend, code).toMatchObject({ ok: true, verified: true, contactSaved: false });
      expect(st.lastSend!.contactName).toBeUndefined();
      expect(sentNotice(st.lastSend!)).toContain('O contato não foi salvo');
    }
  });

  it('finish sem saber se salvou (unknown): a fila para com "confira os contatos antes de salvar à mão"', async () => {
    for (const code of ['TIMEOUT', 'CONTACT_SAVE_UNCONFIRMED', 'INVALID_RESPONSE']) {
      const s = setupC();
      const { done } = await sentC(s);
      s.reply({ ok: true, outcome: outcome({ ok: false, unknown: true, error: { code, message: 'x' } }) });
      await done;
      const st = await s.sends.state();
      expect(st.halted, code).toEqual({ code, message: CONTACT_SAVE_MAYBE, at: T0 + SEND_FIRST_DELAY_MAX_MS });
      expect(CONTACT_SAVE_MAYBE).toBe('A mensagem saiu, mas não dá para saber se o contato foi salvo; confira os contatos no WhatsApp antes de salvar à mão.');
      // Sem saber: nem salvo nem "não salvo" (contactSaved ausente) e o aviso do painel não diz que não salvou.
      expect(st.lastSend, code).toEqual({ chat: UK, ok: true, verified: true, at: T0 + SEND_FIRST_DELAY_MAX_MS, contactUnknown: true });
      expect(sentNotice(st.lastSend!), code).toBe(
        'Mensagem enviada para "' + UK + '". Não dá para saber se o contato foi salvo: confira os contatos no WhatsApp antes de salvar à mão.',
      );
      expect(sentNotice(st.lastSend!), code).not.toContain('não foi salvo');
      const sum = await s.sends.summaries();
      expect(sum.lastSend, code).toEqual({ chat: UK, ok: true, verified: true, at: T0 + SEND_FIRST_DELAY_MAX_MS, contactUnknown: true });
      expect(listSendsResultSchema.safeParse(sum).success, code).toBe(true);
      expect(parseSendState(s.sendSaves.at(-1)).lastSend, code).toMatchObject({ contactUnknown: true });
      expect(parseSendState(s.sendSaves.at(-1)).lastSend!.contactSaved, code).toBeUndefined();
    }
  });

  it('envio não verificado (CONTACT_SAVE_SKIPPED): a parada SEND_UNVERIFIED tem precedência e diz que o contato não foi salvo', async () => {
    const s = setupC();
    const { done } = await sentC(s);
    s.reply({ ok: true, outcome: outcome({ ok: false, error: { code: 'CONTACT_SAVE_SKIPPED', message: 'x' } }, false) });
    await done;
    const st = await s.sends.state();
    expect(st.halted).toMatchObject({ code: SEND_UNVERIFIED });
    expect(st.halted!.message).toMatch(/não apareceu na conversa como esperado; confira a conversa\. O contato não foi salvo\.$/);
    expect(st.lastSend).toMatchObject({ ok: true, verified: false, contactSaved: false });
    // Sozinho (sem a parada do não verificado), o CONTACT_SAVE_SKIPPED também tem mensagem própria.
    expect(contactFailure({ ok: false, error: { code: 'CONTACT_SAVE_SKIPPED', message: 'x' } }).message).toMatch(/^A mensagem saiu; o contato não foi salvo: o envio não foi verificado/);
  });

  it('item com saveContact e resposta sem contact (bridge que não fez o passo): vale como não salvo (CONTACT_SAVE_SKIPPED)', async () => {
    const s = setupC();
    const { done } = await sentC(s);
    s.reply({ ok: true, outcome: outcome() });
    await done;
    const st = await s.sends.state();
    expect(st.halted).toMatchObject({ code: 'CONTACT_SAVE_SKIPPED' });
    expect(st.lastSend).toMatchObject({ contactSaved: false });
  });

  it('sem saveContact, nada muda: sem contactSaved e sem parada (mesmo que a resposta traga um contact)', async () => {
    const s = setupC();
    const { done } = await sentC(s, TITLE, { saveContact: undefined });
    s.reply({ ok: true, outcome: outcome({ ok: false, error: { code: 'CONTACT_EXISTS', message: 'x' } }) });
    await done;
    const st = await s.sends.state();
    expect(st.halted).toBeUndefined();
    expect(st.lastSend).toEqual({ chat: UK, ok: true, verified: true, at: T0 + SEND_FIRST_DELAY_MAX_MS });
  });

  it('relido do storage: saveContact sem newNumber ou inválido faz a entrada sair; contactName só com contactSaved true e válido', async () => {
    const base = { id: 'd1', chat: UK, text: TEXT, status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0, newNumber: true, profile: PROFILE };
    expect(parseSendState({ sends: [{ ...base, saveContact: NAME }] }).sends).toHaveLength(1);
    for (const bad of [{ ...base, saveContact: 'a@b' }, { ...base, saveContact: '' }, { ...base, newNumber: undefined, profile: undefined, chat: 'Fulana Teste', saveContact: NAME }]) {
      expect(parseSendState({ sends: [bad] }).sends, JSON.stringify(bad)).toEqual([]);
    }
    const last = { chat: UK, ok: true, at: 1 };
    expect(parseSendState({ lastSend: { ...last, contactSaved: true, contactName: NAME } }).lastSend).toEqual({ ...last, contactSaved: true, contactName: NAME });
    expect(parseSendState({ lastSend: { ...last, contactSaved: false, contactName: NAME } }).lastSend).toEqual({ ...last, contactSaved: false });
    expect(parseSendState({ lastSend: { ...last, contactSaved: true, contactName: 'a@b' } }).lastSend).toEqual({ ...last, contactSaved: true });
    // contactUnknown só vale como true e sem contactSaved.
    expect(parseSendState({ lastSend: { ...last, contactUnknown: true } }).lastSend).toEqual({ ...last, contactUnknown: true });
    expect(parseSendState({ lastSend: { ...last, contactUnknown: false } }).lastSend).toEqual(last);
    expect(parseSendState({ lastSend: { ...last, contactUnknown: true, contactSaved: false } }).lastSend).toEqual({ ...last, contactSaved: false });
    expect(sentNotice({ ...last, contactSaved: true })).toBe('Mensagem enviada para "' + UK + '". Contato salvo.');
  });

  describe('sessão 4.7: salvar desmarcado no cartão', () => {
    /** Proposta com nome, desmarcada no painel, e aprovada com a escolha que o cartão mostrou (desmarcado). */
    async function approveOff(s: C) {
      const p = await s.drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME });
      if (!p.ok) throw new Error('propose: ' + p.error.code);
      if (!(await s.drafts.setSaveContact(p.value.id, false)).ok) throw new Error('setSaveContact');
      const a = await s.sends.approve(p.value.id, TEXT, false);
      if (!a.ok) throw new Error('approve: ' + a.error.code);
      return p.value.id;
    }

    it('aprovado desmarcado: o envio não leva nome, o save_contact é recusado e o fim não diz nada de contato', async () => {
      const s = setupC();
      const id = await approveOff(s);
      const [item] = (await s.sends.state()).sends;
      expect(item).toMatchObject({ id, newNumber: true, declinedContact: NAME });
      expect(item).not.toHaveProperty('saveContact');
      expect(s.sendSaves.at(-1)!.sends[0]).not.toHaveProperty('saveContact');
      const sum = await s.sends.summaries();
      expect(listSendsResultSchema.parse(sum)).toEqual(sum);
      expect(sum.sends[0]).toMatchObject({ id, declinedContact: NAME });
      expect(sum.sends[0]).not.toHaveProperty('saveContact');
      s.advance(SEND_FIRST_DELAY_MAX_MS);
      const r = await s.sends.tick(s.ctx);
      if (!r.started) throw new Error('não começou');
      // toEqual: nenhuma chave a mais (nem saveContact nem declinedContact vão à bridge).
      expect(s.calls[0]!.draft).toEqual({ chat: UK, text: TEXT, newNumber: true, profile: PROFILE });
      expect(draftPayloadSchema.safeParse(s.calls[0]!.draft).success).toBe(true);
      const ticket = s.calls[0]!.ticket;
      expect(await s.sends.authorize({ chat: TITLE, ticket })).toMatchObject({ ok: true });
      expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject(NOT);
      // Mesmo que a resposta trouxesse um contact, um envio desmarcado não tem resultado do salvar nem parada.
      s.reply({ ok: true, outcome: outcome({ ok: true, result: { saved: true, name: NAME } }) });
      await r.started.done;
      const st = await s.sends.state();
      expect(st.halted).toBeUndefined();
      expect(st.lastSend).toEqual({ chat: UK, ok: true, verified: true, at: T0 + SEND_FIRST_DELAY_MAX_MS });
    });

    it('a escolha que o cartão mostrou difere da fila (outra aba mudou): recusa, nada aprovado, o rascunho fica', async () => {
      const s = setupC();
      const p = await s.drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME });
      if (!p.ok) throw new Error('propose');
      await s.drafts.setSaveContact(p.value.id, false);
      for (const stale of [true, undefined]) {
        const r = await s.sends.approve(p.value.id, TEXT, stale);
        expect(r, String(stale)).toEqual({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } });
      }
      expect(await s.sends.approve(p.value.id, TEXT, 'false')).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect((await s.sends.state()).sends).toEqual([]);
      expect((await s.drafts.state()).drafts).toMatchObject([{ id: p.value.id, declinedContact: NAME, status: 'pending' }]);
      // E ao contrário: marcado de novo, aprovar como desmarcado recusa.
      await s.drafts.setSaveContact(p.value.id, true);
      expect(await s.sends.approve(p.value.id, TEXT, false)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(await s.sends.approve(p.value.id, TEXT, true)).toMatchObject({ ok: true });
      expect((await s.sends.state()).sends[0]).toMatchObject({ saveContact: NAME });
    });

    it('cancelar (aprovado ou que falhou) devolve o rascunho desmarcado; aprovar de novo continua sem nome', async () => {
      const s = setupC();
      const id = await approveOff(s);
      expect(await s.sends.cancel(id)).toEqual({ ok: true, value: { cancelled: true } });
      const [d] = (await s.drafts.state()).drafts;
      expect(d).toMatchObject({ id, newNumber: true, profile: PROFILE, declinedContact: NAME, status: 'pending' });
      expect(d).not.toHaveProperty('saveContact');
      expect(await s.sends.approve(id, TEXT, false)).toMatchObject({ ok: true });
      s.advance(SEND_FIRST_DELAY_MAX_MS);
      const r = await s.sends.tick(s.ctx);
      if (!r.started) throw new Error('não começou');
      expect(s.calls[0]!.draft).not.toHaveProperty('saveContact');
      // Falhou: cancelar devolve desmarcado também.
      s.reply({ ok: false, code: 'TIMEOUT' });
      await r.started.done;
      expect((await s.sends.state()).sends[0]).toMatchObject({ status: 'failed', declinedContact: NAME });
      expect(await s.sends.cancel(id)).toMatchObject({ ok: true });
      expect((await s.drafts.state()).drafts[0]).toMatchObject({ id, declinedContact: NAME });
      expect((await s.drafts.state()).drafts[0]).not.toHaveProperty('saveContact');
    });

    it('relido do storage (reinício do service worker): declinedContact vale; com saveContact junto, sem newNumber ou inválido, a entrada sai', async () => {
      const s = setupC();
      await approveOff(s);
      const saved = s.sendSaves.at(-1)!;
      const [back] = parseSendState(saved).sends;
      expect(back).toMatchObject({ declinedContact: NAME });
      expect(back).not.toHaveProperty('saveContact');
      const base = { id: 'd1', chat: UK, text: TEXT, status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0, newNumber: true, profile: PROFILE };
      expect(parseSendState({ sends: [{ ...base, declinedContact: NAME }] }).sends).toEqual([{ ...base, declinedContact: NAME }]);
      for (const bad of [
        { ...base, saveContact: NAME, declinedContact: NAME },
        { ...base, declinedContact: 'a@b' },
        { ...base, declinedContact: '' },
        { ...base, declinedContact: 3 },
        { ...base, newNumber: undefined, profile: undefined, chat: 'Fulana Teste', declinedContact: NAME },
      ]) {
        expect(parseSendState({ sends: [bad] }).sends, JSON.stringify(bad)).toEqual([]);
      }
    });
  });

  describe('sessão 4.9: sem sincronizar com o celular (syncContact false)', () => {
    it('o opt-out vai do rascunho ao envio (nunca no payload da bridge) e o authorizeSave manda sync false', async () => {
      const s = setupC();
      const { id, ticket } = await sentC(s, TITLE, { syncContact: false });
      expect(s.calls[0]!.draft).toEqual({ chat: UK, text: TEXT, newNumber: true, profile: PROFILE, saveContact: NAME });
      expect(draftPayloadSchema.safeParse(s.calls[0]!.draft).success).toBe(true);
      expect((await s.sends.state()).sends[0]).toMatchObject({ id, saveContact: NAME, syncContact: false });
      expect(s.sendSaves.at(-1)!.sends[0]).toMatchObject({ syncContact: false });
      const sum = await s.sends.summaries();
      expect(listSendsResultSchema.parse(sum)).toEqual(sum);
      expect(sum.sends[0]).toMatchObject({ id, saveContact: NAME, syncContact: false });
      const r = await s.sends.authorizeSave({ chat: TITLE, ticket });
      expect(r).toEqual({ ok: true, value: { chat: TITLE, number: UK, name: NAME, sync: false } });
      expect(saveContactContentParamsSchema.safeParse(r.ok ? r.value : null).success).toBe(true);
    });

    it('sem o opt-out: nada de syncContact na fila nem no list_sends, e sync true', async () => {
      const s = setupC();
      const { ticket } = await sentC(s);
      expect((await s.sends.state()).sends[0]).not.toHaveProperty('syncContact');
      expect((await s.sends.summaries()).sends[0]).not.toHaveProperty('syncContact');
      expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject({ ok: true, value: { sync: true } });
    });

    it('desmarcado e marcado de novo antes de aprovar: o opt-out continua (sync false)', async () => {
      const s = setupC();
      const p = await s.drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME, syncContact: false });
      if (!p.ok) throw new Error('propose');
      expect(await s.drafts.setSaveContact(p.value.id, false)).toMatchObject({ ok: true });
      expect((await s.drafts.state()).drafts[0]).toMatchObject({ declinedContact: NAME, syncContact: false });
      expect(await s.drafts.setSaveContact(p.value.id, true)).toMatchObject({ ok: true });
      expect((await s.sends.approve(p.value.id, TEXT, true)).ok).toBe(true);
      s.advance(SEND_FIRST_DELAY_MAX_MS);
      const st = await s.sends.tick(s.ctx);
      const ticket = s.calls.at(-1)!.ticket;
      expect(st.started).toBeTruthy();
      expect((await s.sends.authorize({ chat: TITLE, ticket })).ok).toBe(true);
      expect(await s.sends.authorizeSave({ chat: TITLE, ticket })).toMatchObject({ ok: true, value: { sync: false } });
    });

    it('aprovado desmarcado com o opt-out: o envio leva declinedContact e syncContact; cancelar devolve os dois; marcar de novo mantém o opt-out', async () => {
      const s = setupC();
      const p = await s.drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME, syncContact: false });
      if (!p.ok) throw new Error('propose');
      expect((await s.drafts.setSaveContact(p.value.id, false)).ok).toBe(true);
      expect((await s.sends.approve(p.value.id, TEXT, false)).ok).toBe(true);
      expect((await s.sends.state()).sends[0]).toMatchObject({ declinedContact: NAME, syncContact: false });
      expect((await s.sends.summaries()).sends[0]).toMatchObject({ declinedContact: NAME, syncContact: false });
      expect(await s.sends.cancel(p.value.id)).toMatchObject({ ok: true });
      expect((await s.drafts.state()).drafts[0]).toMatchObject({ id: p.value.id, declinedContact: NAME, syncContact: false });
      expect((await s.drafts.setSaveContact(p.value.id, true)).ok).toBe(true);
      expect((await s.drafts.state()).drafts[0]).toMatchObject({ saveContact: NAME, syncContact: false });
      // Aprovado marcado e cancelado: volta com o nome e o opt-out.
      expect((await s.sends.approve(p.value.id, TEXT, true)).ok).toBe(true);
      expect(await s.sends.cancel(p.value.id)).toMatchObject({ ok: true });
      expect((await s.drafts.state()).drafts[0]).toMatchObject({ saveContact: NAME, syncContact: false });
    });

    it('relido do storage: syncContact false com nome proposto vale; true, outro valor, sem nome ou sem newNumber tiram a entrada', async () => {
      const s = setupC();
      await sentC(s, TITLE, { syncContact: false });
      expect(parseSendState(s.sendSaves.at(-1)).sends[0]).toMatchObject({ saveContact: NAME, syncContact: false });
      const base = { id: 'd1', chat: UK, text: TEXT, status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0, newNumber: true, profile: PROFILE };
      expect(parseSendState({ sends: [{ ...base, saveContact: NAME, syncContact: false }] }).sends).toEqual([{ ...base, saveContact: NAME, syncContact: false }]);
      expect(parseSendState({ sends: [{ ...base, declinedContact: NAME, syncContact: false }] }).sends).toEqual([{ ...base, declinedContact: NAME, syncContact: false }]);
      for (const bad of [
        { ...base, saveContact: NAME, syncContact: true },
        { ...base, saveContact: NAME, syncContact: 'false' },
        { ...base, saveContact: NAME, syncContact: 0 },
        { ...base, saveContact: NAME, syncContact: null },
        { ...base, syncContact: false },
        { ...base, newNumber: undefined, profile: undefined, chat: 'Fulana Teste', syncContact: false },
      ]) {
        expect(parseSendState({ sends: [bad] }).sends, JSON.stringify(bad)).toEqual([]);
      }
    });
  });
});

describe('sessão 2.7: o modo dos emoticons na fila de envios', () => {
  async function approvedWith(s: ReturnType<typeof setup>, mode: { emojiConversion?: true }) {
    const p = await s.drafts.propose({ chat: 'Fulana Teste', text: SECRET, ...mode });
    if (!p.ok) throw new Error('propose');
    const a = await s.sends.approve(p.value.id, SECRET);
    if (!a.ok) throw new Error('approve');
    return p.value.id;
  }

  for (const mode of [{ emojiConversion: true as const }, {}]) {
    const on = 'emojiConversion' in mode;
    it((on ? 'com emojiConversion' : 'literal') + ': da aprovação ao Enter, o modo é o do rascunho; o send_draft o leva sempre explícito, da fila', async () => {
      const s = setup();
      const id = await approvedWith(s, mode);
      expect((await s.sends.state()).sends[0]!.emojiConversion).toBe(on ? true : undefined);
      expect(s.sendSaves.at(-1)!.sends[0]!.emojiConversion).toBe(on ? true : undefined);
      const sum = await s.sends.summaries();
      expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
      expect(sum.sends[0]!.emojiConversion).toBe(on ? true : undefined);
      s.advance(SEND_FIRST_DELAY_MAX_MS);
      expect((await s.sends.tick(s.ctx())).started?.id).toBe(id);
      expect(s.calls[0]!.draft).toEqual({ chat: 'Fulana Teste', text: SECRET, ...mode });
      const r = await s.sends.authorize({ chat: 'Fulana Teste', ticket: s.calls[0]!.ticket });
      expect(r).toEqual({ ok: true, value: { chat: 'Fulana Teste', text: SECRET, quoting: false, emojiConversion: on } });
      if (r.ok) expect(sendDraftContentParamsSchema.safeParse(r.value).success).toBe(true);
    });

    it((on ? 'com emojiConversion' : 'literal') + ': cancelar devolve o rascunho com o mesmo modo', async () => {
      const s = setup();
      const id = await approvedWith(s, mode);
      expect(await s.sends.cancel(id)).toMatchObject({ ok: true });
      expect((await s.drafts.state()).drafts[0]!.emojiConversion).toBe(on ? true : undefined);
    });
  }

  it('um pedido de send_draft que tenta dizer o modo não autoriza nada', async () => {
    const s = setup();
    await approvedWith(s, {});
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    await s.sends.tick(s.ctx());
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket: s.calls[0]!.ticket, emojiConversion: true })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
  });

  it('lido do storage: ausente (aprovado antes desta sessão) é literal; estragado, a entrada sai', () => {
    const base = { id: 'a', chat: 'Fulana Teste', text: 'Oi :)', status: 'approved', createdAt: 1, approvedAt: 1, notBefore: 1, updatedAt: 1 };
    const { sends } = parseSendState({ sends: [base, { ...base, id: 'b', emojiConversion: true }, { ...base, id: 'c', emojiConversion: false }] });
    expect(sends.map((e) => [e.id, e.emojiConversion])).toEqual([['a', undefined], ['b', true]]);
  });
});

describe('reações aprovadas (sessão 4.12)', () => {
  const SEEN = 'Mensagem secreta inventada';
  const reaction = { chat: 'Fulana Teste', text: '❤️', quote: 'MSG1', reaction: { fromMe: false, author: 'Fulana', text: SEEN } };
  async function reacting(s: ReturnType<typeof setup>) {
    await s.drafts.propose(reaction);
    const a = await s.sends.approve('d1', '❤️');
    if (!a.ok) throw new Error('approve');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    const r = await s.sends.tick(s.ctx());
    return { ticket: s.calls.at(-1)!.ticket, draft: s.calls.at(-1)!.draft, done: r.started!.done };
  }

  it('fica ao lado do rascunho da conversa; uma por mensagem; não se aceita nem se edita', async () => {
    const s = setup();
    expect((await s.drafts.propose(reaction)).ok).toBe(true);
    expect(await s.drafts.propose({ chat: 'Fulana Teste', text: SECRET })).toMatchObject({ ok: true, value: { queued: 2 } });
    expect(await s.drafts.propose({ ...reaction, quote: 'MSG2' })).toMatchObject({ ok: true, value: { queued: 3 } });
    expect(await s.drafts.propose({ ...reaction, text: '👍' })).toMatchObject({ ok: true, value: { queued: 3, replaced: true } });
    const id = (await s.drafts.state()).drafts.find((d) => d.text === '👍')!.id;
    expect(await s.drafts.edit(id, 'oi')).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await s.drafts.accept(id, async () => { throw new Error('nunca'); })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(s.drafts.busy()).toBe(false);
    const list = await s.drafts.summaries();
    expect(list.drafts.filter((d) => d.reaction)).toHaveLength(2);
    expect(JSON.stringify(list)).not.toContain(SEEN);
  });

  it('o último passo autorizado é a reação da fila, nunca um texto para enviar; conta no teto e o bilhete vale uma vez', async () => {
    const s = setup();
    const { ticket, draft, done } = await reacting(s);
    expect(draftPayloadSchema.safeParse(draft).success).toBe(true);
    expect(draft).toMatchObject({ reaction: reaction.reaction });
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toEqual({
      ok: true, value: { chat: 'Fulana Teste', id: 'MSG1', emoji: '❤️', target: reaction.reaction },
    });
    expect(dayCount(s)).toBe(1);
    expect(await s.sends.authorize({ chat: 'Fulana Teste', ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    s.reply({ ok: true, outcome: okOutcome() });
    await done;
    expect((await s.sends.state()).sends).toEqual([]);
  });

  it('cancelar a devolve como reação; estragada no storage, sai da fila em vez de virar mensagem', async () => {
    const s = setup();
    await s.drafts.propose(reaction);
    await s.sends.approve('d1', '❤️');
    expect((await s.sends.cancel('d1')).ok).toBe(true);
    expect((await s.drafts.state()).drafts).toMatchObject([{ text: '❤️', quote: 'MSG1', reaction: reaction.reaction }]);
    const entry = { id: 'x1', ...reaction, status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0 };
    expect(parseSendState({ sends: [entry] }).sends).toHaveLength(1);
    expect(parseSendState({ sends: [{ ...entry, reaction: { text: 1 } }, { ...entry, id: 'x2', quote: undefined }] }).sends).toEqual([]);
  });

  it.each([['já há um pedido para a mesma mensagem', 'BUSY'], ['a fila está cheia', 'DRAFT_QUEUE_FULL']])('cancelar quando %s: a reação não é feita', async (_n, code) => {
    const s = setup();
    await s.drafts.propose(reaction);
    await s.sends.approve('d1', '❤️');
    if (code === 'BUSY') await s.drafts.propose({ ...reaction, text: '👍' });
    else await fillDrafts(s.drafts);
    const r = await s.sends.cancel('d1');
    expect(r).toMatchObject({ ok: false, error: { code, message: expect.stringContaining('O envio parou: a reação não vai ser feita, mas o pedido não voltou aos rascunhos. ') } });
    if (code === 'BUSY') expect(r).toMatchObject({ error: { message: expect.stringContaining('reação a essa mensagem') } });
    expect(JSON.stringify(r)).not.toContain(SEEN);
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    expect(s.calls).toEqual([]);
    await s.drafts.discard((await s.drafts.state()).drafts[0]!.id);
    expect(await s.sends.cancel('d1')).toMatchObject({ ok: true });
    expect((await s.drafts.state()).drafts.at(-1)).toMatchObject({ text: '❤️', quote: 'MSG1', reaction: reaction.reaction });
  });

  it('recusada antes do clique: diz por quê, sem falar em texto na caixa nem em citação; não conferida: a fila para', async () => {
    const s = setup();
    const { done } = await reacting(s);
    s.reply({ ok: true, outcome: { ok: false, stage: 'send', quote: 'none', error: { code: 'REACTION_EXISTS', message: 'Você já reagiu.' } } });
    await done;
    const failed = (await s.sends.state()).sends[0]!;
    expect(failed.error).toEqual({ code: 'REACTION_EXISTS', message: 'Você já reagiu.' });
    expect(sentNotice({ chat: 'Fulana Teste', ok: true, verified: true, at: T0, reaction: true })).toBe('Reação feita em "Fulana Teste".');
    expect(sentNotice({ chat: 'Fulana Teste', ok: true, verified: true, at: T0, reaction: true, reactionRemoved: true })).toBe('Reação tirada em "Fulana Teste".');
    const w = setup();
    const x = await reacting(w);
    w.reply({ ok: false, code: 'TIMEOUT' });
    await x.done;
    expect((await w.sends.state()).halted!.message).toContain('como a reação ficou');
    expect((await w.sends.state()).halted!.message).not.toContain('se a mensagem saiu');
    const u = setup();
    const v = await reacting(u);
    u.reply({ ok: true, outcome: okOutcome(false) });
    await v.done;
    expect((await u.sends.state()).halted).toMatchObject({ code: SEND_UNVERIFIED, message: expect.stringContaining('A reação em') });
  });
});

describe('envio sem clique e a fila (sessão 4.21)', () => {
  const auto = (o: object = {}) => ({ id: 'a1', chat: 'Fulana Teste', text: SECRET, auto: true, status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0, updatedAt: T0, ...o });
  it('sem as travas (guard), nenhum entra nem sai: o que estiver marcado volta aos rascunhos', async () => {
    const s = setup({ sends: { sends: [auto()] } });
    expect((await s.sends.tick(s.ctx())).started).toBeUndefined();
    expect(s.calls).toEqual([]);
    expect((await s.drafts.state()).drafts).toMatchObject([{ id: 'a1', status: 'pending', held: 'not_live' }]);
    const p = await s.drafts.propose({ chat: 'Beltrano Teste', text: 'oi' });
    expect(await s.sends.approveAuto(p.ok ? p.value.id : '')).toBe('not_live');
    expect(await s.sends.gate('ticket-000000000001')).toBe(false);
  });
  it('uma recarga da extensão nunca o traz de volta aprovado, nem marcado', async () => {
    const s = setup();
    expect(await s.sends.adopt({ sends: [auto(), auto({ id: 'a2', chat: 'Beltrano Teste', status: 'sending' })] })).toBe(2);
    const { sends } = await s.sends.state();
    expect(sends.map((e) => [e.status, e.auto])).toEqual([['failed', undefined], ['failed', undefined]]);
  });
  it('a marca só dá mais uma conferência: um envio com clique nunca passa pela última pergunta', async () => {
    const s = setup();
    await started(s);
    const r = await s.sends.authorize({ chat: 'Fulana Teste', ticket: s.calls[0]!.ticket });
    expect(r.ok && 'gate' in r.value).toBe(false);
    expect(s.calls[0]!.draft).not.toHaveProperty('auto');
  });
});
