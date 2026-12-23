// @vitest-environment jsdom
import {
  SEND_DAILY_CAP, SEND_FIRST_DELAY_MAX_MS, SEND_GAP_MAX_MS, SEQUENCE_PAUSE_EXTRA_MAX_MS, SEQUENCE_PAUSE_MAX_MS, SEQUENCE_PAUSE_MIN_MS, SEQUENCE_PAUSE_PER_CHAR_MS, SEQUENCE_RATE_WAITS_MAX,
  SEQUENCE_RATE_WAIT_MS, listDraftsResultSchema, listSendsResultSchema,
} from '@zap/shared';
import type { DraftPayload, SendFlowOutcome } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import type { SendReply } from '../src/connection';
import { createDraftQueue } from '../src/drafts';
import type { DraftEntry } from '../src/drafts';
import { CONTENT_TYPE_DRAFT, handleRequest } from '../src/logic';
import { PANEL_APPROVE_SEND, PANEL_CANCEL_SEND, PANEL_EDIT, PANEL_GET, PANEL_REMOVE_PART, PANEL_RESOLVE_SENT, handlePanelMessage } from '../src/panelapi';
import type { PanelSnapshot } from '../src/panelapi';
import { MAYBE_SENT_WARNING, SEND_CLICK_LOCK_MS, createPanel, sendStateLabel, sequenceLine } from '../src/panelview';
import { SEND_LOST, SEND_RELOADED, SEND_STOPPED, SEND_UNVERIFIED, createSendQueue, parseSendState, sentNotice } from '../src/sends';
import type { SendCountRecord, SendEntry, SendState, SendsView } from '../src/sends';

// Sequência de mensagens curtas (sessão 4.13). Dados inventados.
const T0 = new Date(2026, 2, 12, 15, 30).getTime();
const CHAT = 'Fulana Teste';
const TEXTS = ['Oi, Fulana!', 'Vi a proposta que você mandou ontem.', 'Fechamos na quinta?'];

function setup(stored?: unknown) {
  let t = T0;
  let n = 0;
  let tk = 0;
  let count: unknown;
  let saved: SendState | undefined;
  const drafts = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, now: () => t, newId: () => 'd' + ++n });
  const sends = createSendQueue({
    store: { load: async () => stored ?? {}, save: (s) => { saved = JSON.parse(JSON.stringify(s)); } },
    countStore: { load: async () => count, save: (c) => { count = c; } },
    drafts, now: () => t, random: () => 0, newTicket: () => 'ticket-' + String(++tk).padStart(12, '0'),
  });
  const calls: { ticket: string; draft: DraftPayload }[] = [];
  let pending!: (r: SendReply) => void;
  const ctx = { connected: true, acceptBusy: () => false, send: (ticket: string, draft: DraftPayload) => (calls.push({ ticket, draft }), new Promise<SendReply>((r) => (pending = r))) };
  return {
    drafts, sends, calls, ctx, advance: (ms: number) => (t += ms), now: () => t, saved: () => saved!, count: () => count as SendCountRecord,
    async approve(extra: object = {}, texts = TEXTS) {
      const p = await drafts.propose({ chat: CHAT, text: texts[0], more: texts.slice(1), ...extra });
      if (!p.ok) throw new Error('propose: ' + p.error.message);
      const a = await sends.approve(p.value.id, texts);
      if (!a.ok) throw new Error('approve: ' + a.error.message);
      t += SEND_FIRST_DELAY_MAX_MS;
      return p.value.id;
    },
    /** Começa a mensagem da vez, passa pelo authorize e responde. */
    async step(reply: SendReply, chat = CHAT) {
      const r = await sends.tick(ctx);
      if (!r.started) throw new Error('não começou; wakeAt ' + r.wakeAt);
      const auth = await sends.authorize({ chat, ticket: calls.at(-1)!.ticket });
      pending(reply);
      await r.started.done;
      return auth;
    },
    begin: async () => (await sends.tick(ctx)).started!,
    reply: (r: SendReply) => pending(r),
    entry: async () => (await sends.state()).sends[0],
  };
}
const went = (lastId?: string, verified = true): SendReply => ({
  ok: true, outcome: { ok: true, opened: { name: CHAT, opened: true }, sent: { chat: CHAT, sent: true, verified, durationMs: 9, ...(lastId ? { lastId } : {}) } },
});
const failed = (code: string, stage: 'open' | 'type' | 'send' = 'open', extra: object = {}): SendReply =>
  ({ ok: true, outcome: { ok: false, stage, error: { code, message: 'x.' }, quote: 'none', ...extra } as SendFlowOutcome });

describe('proposta em sequência', () => {
  it('entra como um rascunho só; o resumo diz quantas, sem o texto; substitui a pendente da conversa', async () => {
    const s = setup();
    await s.drafts.propose({ chat: CHAT, text: 'antiga' });
    expect(await s.drafts.propose({ chat: CHAT, text: TEXTS[0], more: TEXTS.slice(1) })).toMatchObject({ ok: true, value: { queued: 1, replaced: true, messages: 3 } });
    const sum = await s.drafts.summaries();
    expect(sum.drafts[0]).toMatchObject({ messages: 3, length: TEXTS.join('').length });
    expect(listDraftsResultSchema.safeParse({ ...sum, sidePanel: true }).success).toBe(true);
    expect(JSON.stringify(sum)).not.toContain('proposta que');
  });

  it('recusa mensagens demais, uma em branco, texto demais, número novo', async () => {
    const s = setup();
    for (const extra of [{ more: Array(6).fill('oi') }, { more: [' '] }, { more: [] }, { more: ['x'.repeat(3_999)] }, { chat: '+447700900123', newNumber: true, more: ['oi'] }]) {
      expect(await s.drafts.propose({ chat: CHAT, text: 'Oi', ...extra })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    expect((await s.drafts.state()).drafts).toEqual([]);
  });

  it('uma entrada guardada com o more estragado sai inteira: nunca sobra só a primeira mensagem', async () => {
    const base = { id: 'd1', chat: CHAT, text: 'Oi', status: 'pending', createdAt: 1, updatedAt: 1 };
    const q = createDraftQueue({ store: { load: async () => ({ drafts: [{ ...base, more: ['ok', 3] }, { ...base, id: 'd2', chat: 'Beltrano', more: ['ok'] }] }), save: () => {} } });
    expect((await q.state()).drafts.map((d) => d.id)).toEqual(['d2']);
  });

  it('não se aceita', async () => {
    const s = setup();
    await s.drafts.propose({ chat: CHAT, text: 'Oi', more: ['b'] });
    expect(await s.drafts.accept('d1', async () => { throw new Error('não'); })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('editar e tirar uma: só com o texto que o painel mostrou; tirar a primeira leva a citação; sobrando uma, é um rascunho comum', async () => {
    const s = setup();
    await s.drafts.propose({ chat: CHAT, text: 'a', more: ['b', 'c'], quote: 'MSG1' });
    expect(await s.drafts.edit('d1', 'B!', 1, 'b')).toMatchObject({ ok: true });
    for (const bad of [[undefined, undefined], [1, 'b'], [9, 'x'], ['1', 'B!']]) {
      expect(await s.drafts.edit('d1', 'z', ...(bad as [unknown, unknown]))).toMatchObject({ ok: false });
      expect(await s.drafts.removePart('d1', ...(bad as [unknown, unknown]))).toMatchObject({ ok: false });
    }
    expect(await s.drafts.edit('d1', 'x'.repeat(3_999), 1, 'B!')).toMatchObject({ ok: false, error: { message: expect.stringContaining('somadas') } });
    expect((await s.drafts.state()).drafts[0]).toMatchObject({ text: 'a', more: ['B!', 'c'], quote: 'MSG1' });
    await s.drafts.removePart('d1', 0, 'a');
    let d = (await s.drafts.state()).drafts[0]!;
    expect(d).toMatchObject({ text: 'B!', more: ['c'] });
    expect(d).not.toHaveProperty('quote');
    await s.drafts.removePart('d1', 1, 'c');
    d = (await s.drafts.state()).drafts[0]!;
    expect(d).not.toHaveProperty('more');
    expect(await s.drafts.removePart('d1', 0, 'B!')).toMatchObject({ ok: false });
  });

  it('aprovar exige exatamente as mensagens mostradas, na ordem', async () => {
    const s = setup();
    await s.drafts.propose({ chat: CHAT, text: 'a', more: ['b', 'c'] });
    for (const shown of ['a', ['a'], ['a', 'c', 'b'], ['a', 'b'], ['a', 'b', 'c', 'd'], undefined, 'a,b,c']) {
      expect(await s.sends.approve('d1', shown)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    expect(await s.sends.approve('d1', ['a', 'b', 'c'])).toMatchObject({ ok: true });
  });
});

describe('envio um após o outro', () => {
  it('manda uma por vez, com a citação só na primeira, cada uma depois da anterior, e conta como uma conversa', async () => {
    const s = setup();
    await s.approve({ quote: 'MSG1' });
    expect(await s.step(went('OUT1'))).toMatchObject({ ok: true, value: { text: TEXTS[0], quoting: true, quote: 'MSG1' } });
    expect(await s.entry()).toMatchObject({ status: 'approved', sent: [TEXTS[0]], text: TEXTS[1], more: [TEXTS[2]], afterId: 'OUT1' });
    s.advance(60_000);
    const second = await s.step(went('OUT2'));
    expect(second).toMatchObject({ ok: true, value: { text: TEXTS[1], quoting: false, after: 'OUT1' } });
    s.advance(60_000);
    expect(await s.step(went('OUT3'))).toMatchObject({ ok: true, value: { text: TEXTS[2], after: 'OUT2' } });
    // À bridge vai só a mensagem da vez, com um bilhete novo por mensagem.
    expect(s.calls.map((c) => c.draft)).toEqual([{ chat: CHAT, text: TEXTS[0], quote: 'MSG1' }, { chat: CHAT, text: TEXTS[1] }, { chat: CHAT, text: TEXTS[2] }]);
    expect(new Set(s.calls.map((c) => c.ticket)).size).toBe(3);
    const st = await s.sends.state();
    expect(st.sends).toEqual([]);
    expect(st.halted).toBeUndefined();
    expect(st.today).toMatchObject({ count: 1, cap: SEND_DAILY_CAP });
    expect(s.count().chats).toHaveLength(1);
    expect(st.lastSend).toMatchObject({ ok: true, sequence: { sent: 3, of: 3 } });
    expect(sentNotice(st.lastSend!)).toBe('As 3 mensagens saíram para "' + CHAT + '".');
  });

  it('a pausa cresce com o tamanho da próxima, com um máximo', async () => {
    const pauses: number[] = [];
    for (const next of ['ok', 'x'.repeat(100), 'x'.repeat(2_000)]) {
      const s = setup();
      await s.approve({}, ['Oi', next]);
      await s.step(went('OUT1'));
      const e = (await s.entry())!;
      pauses.push(e.notBefore - s.now());
      expect(await s.sends.tick(s.ctx)).toEqual({ wakeAt: e.notBefore });
    }
    // Sorteio no mínimo: a parte fixa mínima e metade da que cresce.
    expect(pauses).toEqual([
      SEQUENCE_PAUSE_MIN_MS + SEQUENCE_PAUSE_PER_CHAR_MS, SEQUENCE_PAUSE_MIN_MS + 50 * SEQUENCE_PAUSE_PER_CHAR_MS, SEQUENCE_PAUSE_MIN_MS + SEQUENCE_PAUSE_EXTRA_MAX_MS / 2,
    ]);
    expect(SEQUENCE_PAUSE_MAX_MS + SEQUENCE_PAUSE_EXTRA_MAX_MS).toBeLessThan(SEND_GAP_MAX_MS);
  });

  it('nenhum outro envio entra no meio, nem um aprovado antes', async () => {
    const s = setup();
    await s.drafts.propose({ chat: 'Beltrano', text: 'antes' });
    await s.approve();
    await s.step(went('OUT1'));
    // Aprovado agora, mas com a hora de aprovação igual ou menor que a da sequência não importa: a sequência vai até o fim.
    await s.sends.approve('d1', 'antes');
    s.advance(60_000);
    await s.step(went('OUT2'));
    s.advance(60_000);
    await s.step(went('OUT3'));
    expect(s.calls.map((c) => c.draft.chat)).toEqual([CHAT, CHAT, CHAT]);
    s.advance(SEND_GAP_MAX_MS);
    await s.begin();
    expect(s.calls.at(-1)!.draft.chat).toBe('Beltrano');
  });

  it('outra mensagem aprovada para a mesma conversa espera a sequência acabar, mesmo pronta durante a pausa', async () => {
    const s = setup();
    await s.approve({}, ['Oi', 'x'.repeat(400), 'fim']);
    const first = await s.begin();
    await s.sends.authorize({ chat: CHAT, ticket: s.calls.at(-1)!.ticket });
    const p = await s.drafts.propose({ chat: CHAT, text: 'outra' });
    if (!p.ok) throw new Error('propose');
    await s.sends.approve(p.value.id, 'outra');
    s.advance(SEND_FIRST_DELAY_MAX_MS);
    s.reply(went('OUT1'));
    await first.done;
    // O intervalo da mesma conversa (3 s) já passou e a pausa da sequência ainda não.
    s.advance(3_100);
    expect((await s.sends.tick(s.ctx)).started).toBeUndefined();
    s.advance(60_000);
    await s.step(went('OUT2'));
    s.advance(60_000);
    await s.step(went('OUT3'));
    expect(s.calls.map((c) => c.draft.text)).toEqual(['Oi', 'x'.repeat(400), 'fim']);
  });

  it('conversa nova com um contato: só a primeira passa por "Nova conversa"; as seguintes, pela conversa aberta', async () => {
    const s = setup();
    await s.approve({ newChat: true });
    await s.step(went('OUT1'));
    s.advance(60_000);
    await s.step(went('OUT2'));
    expect(s.calls.map((c) => c.draft)).toEqual([{ chat: CHAT, text: TEXTS[0], newChat: true }, { chat: CHAT, text: TEXTS[1] }]);
    expect(s.count().chats).toHaveLength(1);
  });

  it('homônimas: a posição na lista vale só para a primeira (o envio muda a ordem)', async () => {
    const s = setup();
    await s.approve({ index: 4 });
    await s.step(went('OUT1'));
    s.advance(60_000);
    await s.step(went('OUT2'));
    expect(s.calls.map((c) => c.draft.index)).toEqual([4, undefined]);
  });

  it('sem vaga no limite de ritmo no meio: espera e tenta de novo, sem parar a fila; no fim das esperas, para', async () => {
    const s = setup();
    await s.approve();
    await s.step(went('OUT1'));
    for (let i = 0; i < SEQUENCE_RATE_WAITS_MAX; i++) {
      s.advance(60_000 / 4);
      await s.step(failed('RATE_LIMITED'));
      expect(await s.entry()).toMatchObject({ status: 'approved', notBefore: s.now() + SEQUENCE_RATE_WAIT_MS });
    }
    s.advance(SEQUENCE_RATE_WAIT_MS);
    await s.step(failed('RATE_LIMITED'));
    expect(await s.entry()).toMatchObject({ status: 'failed', error: { code: 'RATE_LIMITED', message: expect.stringContaining('Já saiu 1 de 3') } });
  });
});

describe('parar no meio', () => {
  /** Uma sequência com a primeira já enviada e a segunda terminando com reply. */
  async function second(reply: SendReply) {
    const s = setup();
    await s.approve({ quote: 'MSG1' });
    await s.step(went('OUT1'));
    s.advance(60_000);
    await s.step(reply);
    return s;
  }

  it.each([['SEQUENCE_INTERRUPTED', 'type'], ['SEQUENCE_INTERRUPTED', 'send'], ['CHAT_UNREAD', 'open']] as const)('alguém respondeu (%s em %s): o resto não sai e a mensagem diz o que saiu e o que falta', async (code, stage) => {
    const s = await second(failed(code, stage));
    const e = (await s.entry())!;
    expect(e).toMatchObject({ status: 'failed', sent: [TEXTS[0]], text: TEXTS[1], more: [TEXTS[2]] });
    expect(e.error!.message).toContain('Chegou mensagem nova');
    expect(e.error!.message).toContain('Já saiu 1 de 3; faltam 2, que não saíram.');
    expect(e).not.toHaveProperty('uncertain');
    const st = await s.sends.state();
    expect(st.halted).toBeDefined();
    s.advance(60_000);
    await s.sends.resume();
    s.advance(SEND_GAP_MAX_MS);
    // Retomar não manda o resto: ele só volta pelos rascunhos, com uma aprovação nova.
    expect(await s.sends.tick(s.ctx)).toEqual({});
    expect(s.calls).toHaveLength(2);
    const sum = await s.sends.summaries();
    expect(sum.sends[0]).toMatchObject({ sequence: { sent: 1, of: 3 } });
    expect(listSendsResultSchema.safeParse(sum).success).toBe(true);
    await s.sends.cancel(e.id);
    const d = (await s.drafts.state()).drafts[0]!;
    expect(d).toMatchObject({ text: TEXTS[1], more: [TEXTS[2]] });
    expect(d).not.toHaveProperty('maybeSent');
    expect(d).not.toHaveProperty('quote');
  });

  it('uma falha no meio nunca diz que nada foi enviado', async () => {
    for (const r of [failed('DRAFT_EXISTS', 'type'), failed('SEND_MISMATCH', 'send'), failed('CHAT_NOT_FOUND'), { ok: false, code: 'NOT_CONNECTED' } as SendReply]) {
      const msg = (await (await second(r)).entry())!.error!.message;
      expect(msg).not.toMatch(/nada foi (digitado nem )?enviado/i);
      expect(msg).toContain('Já saiu 1 de 3');
    }
  });

  it.each([
    ['a bridge caiu', { ok: false, code: 'DISCONNECTED' } as SendReply], ['o Enter sem confirmação', failed('SEND_NOT_CONFIRMED', 'send', { unknown: true })],
  ])('sem saber se saiu (%s): volta aos rascunhos com a dúvida, e não se aprova até o usuário dizer', async (_n, reply) => {
    const s = await second(reply);
    const e = (await s.entry())!;
    expect(e).toMatchObject({ status: 'failed', uncertain: true });
    expect(e.error!.message).toContain('a 2ª pode ter saído; falta 1, que não saiu.');
    await s.sends.cancel(e.id);
    const id = e.id;
    expect((await s.drafts.state()).drafts[0]).toMatchObject({ maybeSent: true, text: TEXTS[1], more: [TEXTS[2]] });
    expect(await s.sends.approve(id, TEXTS.slice(1))).toMatchObject({ ok: false });
    // Já tinha saído: sai do rascunho, e só a que falta pode ir.
    expect(await s.drafts.resolveSent(id, true)).toMatchObject({ ok: true });
    expect((await s.drafts.state()).drafts[0]).toMatchObject({ text: TEXTS[2] });
    expect(await s.sends.approve(id, TEXTS[2])).toMatchObject({ ok: true });
  });

  it('a dúvida na última: "já saiu" descarta o rascunho; "não saiu" o libera', async () => {
    for (const gone of [true, false]) {
      const s = setup();
      const id = await s.approve({}, ['a', 'b']);
      await s.step(went('OUT1'));
      s.advance(60_000);
      await s.step({ ok: false, code: 'TIMEOUT' });
      await s.sends.cancel(id);
      expect(await s.drafts.accept(id, async () => { throw new Error('não'); })).toMatchObject({ ok: false });
      expect(await s.drafts.resolveSent(id, 'sim')).toMatchObject({ ok: false });
      await s.drafts.resolveSent(id, gone);
      expect((await s.drafts.state()).drafts).toHaveLength(gone ? 0 : 1);
      if (!gone) expect(await s.sends.approve(id, 'b')).toMatchObject({ ok: true });
    }
  });

  it.each([['não apareceu na conversa', went('OUT2', false)], ['sem o id da que saiu', went()]])('%s: ela conta como enviada, o resto não sai e a fila para', async (_n, reply) => {
    const s = await second(reply);
    const e = (await s.entry())!;
    expect(e).toMatchObject({ status: 'failed', sent: TEXTS.slice(0, 2), text: TEXTS[2], error: { code: SEND_UNVERIFIED } });
    expect(e).not.toHaveProperty('more');
    expect((await s.sends.state()).halted).toMatchObject({ code: SEND_UNVERIFIED });
    await s.sends.cancel(e.id);
    expect((await s.drafts.state()).drafts[0]).toMatchObject({ text: TEXTS[2] });
  });

  it('o usuário para: na pausa, o resto volta aos rascunhos; com uma saindo, para depois dela, sem parar a fila', async () => {
    const s = setup();
    const id = await s.approve();
    const run = await s.begin();
    expect(await s.sends.cancel(id)).toMatchObject({ ok: true });
    expect(await s.entry()).toMatchObject({ status: 'sending', stopping: true });
    s.reply(went('OUT1'));
    await run.done;
    expect(await s.entry()).toMatchObject({ status: 'failed', sent: [TEXTS[0]], error: { code: SEND_STOPPED } });
    expect((await s.sends.state()).halted).toBeUndefined();
    await s.sends.cancel(id);
    expect((await s.drafts.state()).drafts[0]).toMatchObject({ text: TEXTS[1] });

    const p = setup();
    const id2 = await p.approve();
    await p.step(went('OUT1'));
    await p.sends.cancel(id2);
    expect(await p.entry()).toBeUndefined();
    expect((await p.drafts.state()).drafts[0]).toMatchObject({ text: TEXTS[1], more: [TEXTS[2]] });
  });

  it('parar sem lugar nos rascunhos (já há um dessa conversa): o erro aparece, e o resto não sai mesmo assim', async () => {
    const s = setup();
    const id = await s.approve();
    await s.step(went('OUT1'));
    await s.drafts.propose({ chat: CHAT, text: 'outra' });
    expect(await s.sends.cancel(id)).toMatchObject({ ok: false, error: { code: 'BUSY', message: expect.stringContaining('A sequência parou') } });
    expect(await s.entry()).toMatchObject({ status: 'failed', error: { code: SEND_STOPPED } });
    s.advance(60_000);
    expect((await s.sends.tick(s.ctx)).started).toBeUndefined();
    // Resolvido o outro, o resto volta.
    await s.drafts.discard('d2');
    expect(await s.sends.cancel(id)).toMatchObject({ ok: true });
    expect((await s.drafts.state()).drafts[0]).toMatchObject({ text: TEXTS[1], more: [TEXTS[2]] });
  });

  it('uma proposta nova não apaga a dúvida, nem com outro index; depois da resposta, vale', async () => {
    const s = await second({ ok: false, code: 'DISCONNECTED' });
    const { id } = (await s.entry())!;
    await s.sends.cancel(id);
    for (const extra of [{}, { index: 3 }]) {
      expect(await s.drafts.propose({ chat: CHAT, text: TEXTS[1], ...extra })).toMatchObject({ ok: false, error: { code: 'DRAFT_MAYBE_SENT' } });
    }
    expect(await s.drafts.propose({ chat: 'Beltrano', text: 'oi' })).toMatchObject({ ok: true });
    await s.drafts.resolveSent(id, true);
    expect(await s.drafts.propose({ chat: CHAT, text: 'nova' })).toMatchObject({ ok: true, value: { replaced: true } });
  });

  it('recarga da extensão: na pausa, o resto volta sem aprovação; com uma saindo, incerta e com a fila parada; as que saíram não voltam', async () => {
    const s = setup();
    await s.approve();
    await s.step(went('OUT1'));
    const paused = await s.sends.snapshot();
    const a = setup();
    expect(await a.sends.adopt(paused)).toBe(1);
    expect(await a.entry()).toMatchObject({ status: 'failed', sent: [TEXTS[0]], text: TEXTS[1], error: { code: SEND_RELOADED, message: expect.stringContaining('Já saiu 1 de 3') } });
    expect(await a.sends.tick(a.ctx)).toEqual({});

    s.advance(60_000);
    await s.begin();
    const b = setup();
    await b.sends.adopt(await s.sends.snapshot());
    expect(await b.entry()).toMatchObject({ status: 'failed', uncertain: true, sent: [TEXTS[0]], error: { code: SEND_LOST } });
    expect((await b.sends.state()).halted).toMatchObject({ code: SEND_LOST });
  });

  it('o service worker morre na pausa: a fila guardada continua da mensagem certa', async () => {
    const s = setup();
    await s.approve();
    await s.step(went('OUT1'));
    const again = setup(s.saved());
    again.advance(60_000);
    expect(await again.step(went('OUT2'))).toMatchObject({ ok: true, value: { text: TEXTS[1], after: 'OUT1' } });
  });

  it('entradas guardadas estragadas saem: aprovada sem saber depois de qual mensagem, enviadas inválidas, mais que o máximo', () => {
    const base = { id: 'd1', chat: CHAT, text: 'b', status: 'approved', createdAt: 1, approvedAt: 1, notBefore: 1, updatedAt: 1 };
    const keep = (e: object) => parseSendState({ sends: [{ ...base, ...e }] }).sends.length;
    expect(keep({ sent: ['a'], afterId: 'OUT1' })).toBe(1);
    expect(keep({ sent: ['a'] })).toBe(0);
    expect(keep({ sent: ['a'], status: 'failed' })).toBe(1);
    expect(keep({ sent: [], afterId: 'OUT1' })).toBe(0);
    expect(keep({ sent: ['a', 1], afterId: 'OUT1' })).toBe(0);
    expect(keep({ sent: ['a', 'a', 'a'], more: ['c', 'c', 'c'], afterId: 'OUT1' })).toBe(0);
  });
});

describe('type_draft no meio da sequência', () => {
  it('o service worker diz à aba depois de qual mensagem, só no passo do envio em andamento', async () => {
    const s = setup();
    await s.approve();
    await s.step(went('OUT1'));
    s.advance(60_000);
    await s.begin();
    const seen: { type: string; params: { after?: string } }[] = [];
    const tab = { query: async () => [{ id: 1, active: true }], sendMessage: async (_id: number, m: unknown) => (seen.push(m as (typeof seen)[number]), { ok: false, error: { code: 'BUSY', message: 'x' } }) };
    const control = { reload: async () => { throw new Error('não'); }, sends: s.sends && { authorize: s.sends.authorize, list: s.sends.summaries, typeAfter: s.sends.typeAfter } };
    const type = (text: string, panel: boolean) =>
      handleRequest({ type: 'request', id: '1', method: 'type_draft', params: { chat: CHAT, text }, ...(panel ? { panel: true as const } : {}) }, tab as never, control as never);
    await type(TEXTS[1]!, true);
    await type(TEXTS[1]!, false);
    await type('outro texto', true);
    expect(seen.map((m) => [m.type, m.params.after])).toEqual([[CONTENT_TYPE_DRAFT, 'OUT1'], [CONTENT_TYPE_DRAFT, undefined], [CONTENT_TYPE_DRAFT, undefined]]);
  });
});

describe('painel', () => {
  const draft = (over: Partial<DraftEntry> = {}): DraftEntry => ({ id: 'd1', chat: CHAT, text: TEXTS[0]!, more: TEXTS.slice(1), status: 'pending', createdAt: T0, updatedAt: T0, ...over });
  const item = (over: Partial<SendEntry> = {}): SendEntry =>
    ({ id: 's1', chat: CHAT, text: TEXTS[1]!, more: [TEXTS[2]!], sent: [TEXTS[0]!], afterId: 'OUT1', status: 'approved', createdAt: T0, approvedAt: T0, notBefore: T0 + 4_000, updatedAt: T0, ...over });
  const view = (sends: SendEntry[]): SendsView => ({ sends, today: { day: '2026-03-12', count: 1, cap: 50, hour: { count: 1, cap: 10 } } });
  function mount(snap: Partial<PanelSnapshot>) {
    let data: PanelSnapshot = { conn: { state: 'connected', attempt: 0, since: T0 }, drafts: [], sends: view([]), ...snap };
    let clock = T0;
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const sent: { type: string; [k: string]: unknown }[] = [];
    const panel = createPanel(document, root, {
      send: async (m) => {
        const msg = m as { type: string };
        if (msg.type === PANEL_GET) return { ok: true, snapshot: data };
        sent.push(msg);
        return { ok: true };
      },
      openOptions: () => {}, now: () => clock,
    });
    return {
      root, panel, sent, advance: (ms: number) => (clock += ms), set: (d: Partial<PanelSnapshot>) => { data = { ...data, ...d }; return panel.refresh(); },
      buttons: (label: string) => [...root.querySelectorAll('button')].filter((b) => b.textContent === label) as HTMLButtonElement[],
      bubbles: () => [...root.querySelectorAll('.sequence .text')].map((x) => x.textContent),
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('mostra todas as mensagens, na ordem, e um clique aprova exatamente elas; sem "Aceitar"', async () => {
    const m = mount({ drafts: [draft({ quote: 'MSG1' })] });
    await m.panel.refresh();
    expect(m.bubbles()).toEqual(TEXTS);
    expect(m.root.textContent).toContain(sequenceLine(3));
    expect(m.root.querySelectorAll('.reply-tag')).toHaveLength(1);
    expect(m.root.querySelector('.sequence-item .reply-tag')).not.toBeNull();
    expect(m.buttons('Aceitar')).toHaveLength(0);
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons('Enviar as 3')[0]!.click();
    await settle();
    expect(m.sent).toEqual([{ type: PANEL_APPROVE_SEND, id: 'd1', text: TEXTS }]);
  });

  it('o texto das mensagens nunca vira HTML, e o aviso de link fica na mensagem que o tem', async () => {
    const m = mount({ drafts: [draft({ more: ['<img src=x onerror=alert(1)>', 'veja https://exemplo.invalid'] })] });
    await m.panel.refresh();
    expect(m.root.querySelector('img')).toBeNull();
    const items = [...m.root.querySelectorAll('.sequence-item')];
    expect(items.map((i) => i.querySelectorAll('.send-warn').length)).toEqual([0, 0, 1]);
  });

  it('tirar e editar mandam qual mensagem e o texto mostrado; em edição, sem Enviar', async () => {
    const m = mount({ drafts: [draft()] });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons('Tirar')[1]!.click();
    m.buttons('Tirar')[2]!.click();
    await settle();
    // O segundo clique, durante a ação ou logo depois dela, não tira a seguinte.
    m.buttons('Tirar')[1]!.click();
    await settle();
    expect(m.sent).toHaveLength(1);
    expect(m.sent.pop()).toEqual({ type: PANEL_REMOVE_PART, id: 'd1', part: 1, was: TEXTS[1] });
    m.buttons('Editar')[2]!.click();
    expect(m.root.querySelectorAll('textarea')).toHaveLength(1);
    expect(m.buttons('Enviar as 3')).toHaveLength(0);
    // As outras ficam paradas enquanto uma está em edição.
    expect([...m.buttons('Editar'), ...m.buttons('Tirar')].map((b) => b.disabled)).toEqual([true, true, true, true]);
    const area = m.root.querySelector('textarea')!;
    area.value = 'Quinta, então?';
    area.dispatchEvent(new Event('input'));
    m.buttons('Salvar')[0]!.click();
    await settle();
    expect(m.sent.pop()).toEqual({ type: PANEL_EDIT, id: 'd1', part: 2, was: TEXTS[2], text: 'Quinta, então?' });
  });

  it('a mensagem em edição mudou por fora: a edição cai, com o aviso', async () => {
    const m = mount({ drafts: [draft()] });
    await m.panel.refresh();
    m.buttons('Editar')[1]!.click();
    await m.set({ drafts: [draft({ more: [TEXTS[2]!] })] });
    expect(m.root.querySelector('textarea')).toBeNull();
    expect((m.root.querySelector('.lost-line') as HTMLElement).hidden).toBe(false);
  });

  it('a primeira pode já ter saído: pergunta, e o Enviar fica desligado até a resposta', async () => {
    const m = mount({ drafts: [draft({ maybeSent: true })] });
    await m.panel.refresh();
    expect(m.root.textContent).toContain(MAYBE_SENT_WARNING);
    expect(m.buttons('Enviar as 3')[0]!.disabled).toBe(true);
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons('Já saiu: tirar daqui')[0]!.click();
    await settle();
    expect(m.sent).toEqual([{ type: PANEL_RESOLVE_SENT, id: 'd1', gone: true }]);
  });

  it('o cartão do envio diz o que aconteceu com cada uma', async () => {
    const states = async (e: SendEntry) => {
      const m = mount({ sends: view([e]) });
      await m.panel.refresh();
      expect(m.bubbles()).toEqual(TEXTS);
      return [...m.root.querySelectorAll('.sequence-state')].map((x) => x.textContent);
    };
    expect(await states(item())).toEqual(['✓ Saiu', 'Falta', 'Falta']);
    expect(await states(item({ status: 'sending' }))).toEqual(['✓ Saiu', 'Saindo…', 'Falta']);
    expect(await states(item({ status: 'failed' }))).toEqual(['✓ Saiu', 'Não saiu', 'Não saiu']);
    expect(await states(item({ status: 'failed', uncertain: true }))).toEqual(['✓ Saiu', '? Pode ter saído: confira na conversa', 'Não saiu']);
  });

  it('dá para parar com uma saindo; o estado diz qual está saindo e quantas saíram', async () => {
    const m = mount({ sends: view([item({ status: 'sending' })]) });
    await m.panel.refresh();
    m.buttons('Parar depois desta')[0]!.click();
    await settle();
    expect(m.sent).toEqual([{ type: PANEL_CANCEL_SEND, id: 's1' }]);
    const conn = { state: 'connected' as const, attempt: 0, since: T0 };
    const label = (e: SendEntry) => sendStateLabel(e, view([e]), conn, T0);
    expect(label(item({ status: 'sending', stopping: true }))).toBe('Enviando a 2ª de 3; para depois dela…');
    expect(label(item())).toBe('Saiu 1 de 3; a próxima em ~4 s');
    expect(label(item({ status: 'failed' }))).toBe('Parou no meio: saiu 1 de 3');
    expect(label(item({ status: 'failed', uncertain: true }))).toBe('Parou no meio: saiu 1 de 3; a 2ª pode ter saído');
    const { sent: _sent, ...none } = item({ status: 'failed', uncertain: true });
    expect(label(none)).toBe('Parou no meio: a 1ª pode ter saído');
  });

  it('o aviso de enviada só aparece com a sequência inteira', async () => {
    const last = (sent: number) => ({ ...view([]), lastSend: { chat: CHAT, ok: true, verified: true, at: T0, sequence: { sent, of: 3 } } });
    const m = mount({ sends: last(2) });
    await m.panel.refresh();
    expect(m.root.textContent).not.toContain('saíram para');
    await m.set({ sends: last(3) });
    expect(m.root.textContent).toContain('As 3 mensagens saíram para');
  });

  it('as mensagens do painel chegam às filas', async () => {
    const s = setup();
    await s.drafts.propose({ chat: CHAT, text: 'a', more: ['b', 'c'] });
    const deps = { queue: s.drafts, sends: s.sends, getConn: () => null, accept: async () => ({ ok: true as const }) };
    expect(await handlePanelMessage({ type: PANEL_EDIT, id: 'd1', part: 1, was: 'b', text: 'B' }, deps)).toEqual({ ok: true });
    expect(await handlePanelMessage({ type: PANEL_REMOVE_PART, id: 'd1', part: 0, was: 'a' }, deps)).toEqual({ ok: true });
    expect(await handlePanelMessage({ type: PANEL_RESOLVE_SENT, id: 'd1', gone: true }, deps)).toMatchObject({ ok: false });
    expect(await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1', text: ['B', 'c'] }, deps)).toEqual({ ok: true });
  });
});
