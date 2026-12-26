import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { sendFlowOutcomeSchema } from '@zap/shared';
import type { Bridge } from '../src/index';
import { connectExt, rpc, startBridge } from './helpers';

// Envio aprovado no painel (sessão 4.1): a extensão manda send_approved pelo WebSocket e a bridge roda o fluxo de envio
// (runSendFlow). O send_draft pelo /rpc é sempre recusado. Dados inventados.
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const SECRET_TEXT = 'texto-secreto-do-envio';
const QUOTED_SECRET = 'citacao-secreta-zxc';
const TICKET = '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab';
const OTHER_TICKET = '9d1e2f3a-4b5c-4d6e-8f70-abcdefabcdef';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const quoting = { id: 'MSG1', author: 'Autor Citado Inventado', text: QUOTED_SECRET };
const typed = { chat: 'Ana Exemplo', typed: 22, lines: 1, bursts: 3, verified: true, durationMs: 4000, quoting: false };
const sent = { chat: 'Ana Exemplo', sent: true, verified: true, durationMs: 1800 };
const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Reply = object | Promise<object>;
/** Respostas da extensão simulada por método. */
function byMethod(over: Record<string, Reply> = {}) {
  return (m: { method: string }): Reply => {
    if (m.method in over) return over[m.method]!;
    switch (m.method) {
      case 'open_chat': return { ok: true, result: { name: 'Ana Exemplo', opened: true } };
      case 'quote_message': return { ok: true, result: { chat: 'Ana Exemplo', id: 'MSG1', quoting } };
      case 'type_draft': return { ok: true, result: typed };
      case 'cancel_quote': return { ok: true, result: { cancelled: true } };
      case 'send_draft': return { ok: true, result: sent };
      default: return { ok: true, result: {} };
    }
  };
}

/**
 * Extensão simulada autenticada: responde os requests com reply e manda send_approved (ou accept_draft), devolvendo o
 * send_approved_result (ou accept_draft_result). results guarda todo resultado que chegou.
 */
async function panelExtension(port: number, token: string, reply: (m: any) => Reply = byMethod()) {
  const c = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  const ok = await c.next();
  if (ok.type !== 'auth_ok') throw new Error('sem auth_ok');
  const seen: { method: string; params: any }[] = [];
  const results: any[] = [];
  const waiting = new Map<string, (r: any) => void>();
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'request') {
      seen.push({ method: m.method, params: m.params });
      void Promise.resolve(reply(m)).then((out) => {
        if (c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: 'response', id: m.id, ...out }));
      });
    } else if (m.type === 'send_approved_result' || m.type === 'accept_draft_result') {
      results.push(m);
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
  });
  const ask = (msg: { id: string; [k: string]: unknown }): Promise<any> =>
    new Promise((resolve) => {
      waiting.set(msg.id, resolve);
      c.ws.send(JSON.stringify(msg));
    });
  const send = (id: string, draft: unknown, ticket: string = TICKET) => ask({ type: 'send_approved', id, ticket, draft });
  const accept = (id: string, draft: unknown) => ask({ type: 'accept_draft', id, draft });
  return { ws: c.ws, closed: c.closed, seen, results, methods: () => seen.map((s) => s.method), send, accept };
}

async function setup(opts: { perMinute?: number } = {}) {
  const logs: string[] = [];
  const s = await startBridge({
    logger: (m) => logs.push(m),
    clock: () => 9_000_000,
    ...(opts.perMinute === undefined ? {} : { rateLimit: { perMinute: opts.perMinute, perHour: 600 } }),
  });
  bridge = s.bridge;
  const raw = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8') : '');
  const lines = () => raw().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { ...s, logs, lines, raw };
}

describe('envio aprovado no painel (send_approved pelo WebSocket)', () => {
  it('o fluxo inteiro: open_chat (sem allowUnread, com verifyRow), type_draft e send_draft {chat: typed.chat, ticket}; send_approved_result ok', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: { ok: true, result: { ...typed, chat: 'Ana Exemplo (cabeçalho)' } } }));
    const res = await ext.send('s1', { chat: 'ana exemplo', index: 2, text: SECRET_TEXT });
    expect(res.type).toBe('send_approved_result');
    expect(res.id).toBe('s1');
    expect(sendFlowOutcomeSchema.safeParse(res.outcome).success).toBe(true);
    expect(res.outcome).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, sent });
    expect(ext.seen).toEqual([
      { method: 'open_chat', params: { name: 'ana exemplo', index: 2, verifyRow: true } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: SECRET_TEXT } },
      { method: 'send_draft', params: { chat: 'Ana Exemplo (cabeçalho)', ticket: TICKET } },
    ]);
    expect(s.logs).toContain('envio do painel: ok');
    for (const secret of [SECRET_TEXT, TICKET, 'Ana Exemplo']) expect(s.logs.join('\n')).not.toContain(secret);
  });

  it('com quote: open_chat, quote_message, type_draft (com quote) e send_draft, nessa ordem', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: { ok: true, result: { ...typed, quoting } } }));
    const res = await ext.send('s2', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    expect(res.outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'send_draft']);
    expect(ext.seen.every((x) => !('allowUnread' in x.params))).toBe(true);
    expect(ext.seen[2]!.params).toEqual({ chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
  });

  it('log de auditoria: uma linha por passo, tool send_approved e o mesmo call (novo a cada envio), sem o texto, o bilhete nem a citação', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: { ok: true, result: { ...typed, quoting } } }));
    await ext.send('s3', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    await ext.send('s4', { chat: 'Ana Exemplo', text: SECRET_TEXT }, OTHER_TICKET);
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'send_draft', 'open_chat', 'type_draft', 'send_draft']);
    expect(lines.every((l) => l.tool === 'send_approved' && l.result === 'ok' && l.chat === 'Ana Exemplo')).toBe(true);
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation', 'continuation', 'start', 'continuation', 'continuation']);
    expect(lines[0].call).toMatch(UUID);
    expect(new Set(lines.slice(0, 4).map((l) => l.call)).size).toBe(1);
    expect(new Set(lines.slice(4).map((l) => l.call)).size).toBe(1);
    expect(lines[4].call).not.toBe(lines[0].call);
    expect(lines[3].outcome).toEqual({ sent: true, verified: true });
    for (const secret of [SECRET_TEXT, QUOTED_SECRET, TICKET, OTHER_TICKET, 'Autor Citado Inventado', 'MSG1']) expect(s.raw()).not.toContain(secret);
  });

  it('a caixa não conferiu (typed.verified false): nada de send_draft; SEND_MISMATCH no passo type, typedLeft', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: { ok: true, result: { ...typed, verified: false } } }));
    const res = await ext.send('s5', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(ext.methods()).toEqual(['open_chat', 'type_draft']);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' }, quote: 'none', typedLeft: true });
    expect(sendFlowOutcomeSchema.safeParse(res.outcome).success).toBe(true);
    expect(s.logs).toContain('envio do painel: SEND_MISMATCH');
  });

  it('conversa com não lidas: CHAT_UNREAD para no open_chat; nada é aberto, digitado nem enviado', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ open_chat: { ok: false, error: { code: 'CHAT_UNREAD', message: 'tem não lidas' } } }));
    const res = await ext.send('s6', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    expect(ext.methods()).toEqual(['open_chat']);
    expect(ext.seen[0]!.params).toEqual({ name: 'Ana Exemplo', verifyRow: true });
    expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'tem não lidas' }, quote: 'none' });
  });

  it('o send_draft falha sem confirmação (SEND_NOT_CONFIRMED): stage send, unknown (a mensagem pode ter saído)', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ send_draft: { ok: false, error: { code: 'SEND_NOT_CONFIRMED', message: 'caixa não esvaziou' } } }));
    const res = await ext.send('s7', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome).toEqual({
      ok: false, stage: 'send', error: { code: 'SEND_NOT_CONFIRMED', message: 'caixa não esvaziou' }, quote: 'none', typedLeft: true, unknown: true,
    });
    expect(s.lines().at(-1)).toMatchObject({ method: 'send_draft', tool: 'send_approved', result: 'SEND_NOT_CONFIRMED' });
  });

  it('o service worker recusa o bilhete (SEND_NOT_AUTHORIZED): stage send, sem unknown', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ send_draft: { ok: false, error: { code: 'SEND_NOT_AUTHORIZED', message: 'sem envio' } } }));
    const res = await ext.send('s8', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome).toMatchObject({ ok: false, stage: 'send', error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(res.outcome).not.toHaveProperty('unknown');
  });

  it('um fluxo do painel por vez: com um aceite em andamento, o envio é recusado com BUSY (nada dele vai para a extensão), e vice-versa', async () => {
    const s = await setup();
    let release!: () => void;
    let held = new Promise<void>((r) => (release = r));
    const ext = await panelExtension(s.port, s.bridge.token, (m) =>
      m.method === 'open_chat' ? held.then(() => ({ ok: true, result: { name: 'Ana Exemplo', opened: true } })) : byMethod()(m));
    const accepting = ext.accept('a1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (ext.seen.length === 0) await sleep(5);
    const busy = await ext.send('s9', { chat: 'Bruno Exemplo', text: SECRET_TEXT });
    expect(busy.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'BUSY' }, quote: 'none' });
    expect(JSON.stringify(busy)).not.toContain(SECRET_TEXT);
    release();
    expect((await accepting).outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft']);

    // Agora o envio segura o open_chat e o aceite é que é recusado.
    held = new Promise<void>((r) => (release = r));
    const before = ext.seen.length;
    const sending = ext.send('s10', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (ext.seen.length === before) await sleep(5);
    const busyAccept = await ext.accept('a2', { chat: 'Bruno Exemplo', text: SECRET_TEXT });
    expect(busyAccept.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'BUSY' } });
    const busySend = await ext.send('s11', { chat: 'Bruno Exemplo', text: SECRET_TEXT }, OTHER_TICKET);
    expect(busySend.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'BUSY' } });
    release();
    expect((await sending).outcome.ok).toBe(true);
    expect(ext.methods().slice(before)).toEqual(['open_chat', 'type_draft', 'send_draft']);
    expect(ext.seen.filter((x) => x.method === 'send_draft').map((x) => x.params.ticket)).toEqual([TICKET]);
  });

  it('a conexão é substituída no meio: o fluxo para (nada de send_draft) e a resposta não vai para a antiga nem para a nova', async () => {
    const s = await setup();
    const old = await panelExtension(s.port, s.bridge.token, (m) => (m.method === 'type_draft' ? new Promise<object>(() => {}) : byMethod()(m)));
    void old.send('s12', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (!old.methods().includes('type_draft')) await sleep(5);
    const fresh = await panelExtension(s.port, s.bridge.token);
    expect(await old.closed).toBe(4002);
    for (let i = 0; i < 100 && !s.logs.some((l) => l.startsWith('envio do painel:')); i++) await sleep(5);
    expect(s.logs).toContain('envio do painel: EXTENSION_DISCONNECTED');
    await sleep(30);
    expect(fresh.seen).toEqual([]);
    expect(fresh.results).toEqual([]);
    expect(old.results).toEqual([]);
    expect(old.methods()).toEqual(['open_chat', 'type_draft']);
    expect(s.lines().at(-1)).toMatchObject({ method: 'type_draft', tool: 'send_approved', result: 'EXTENSION_DISCONNECTED' });
  });

  it('a extensão cai no meio do envio: o fluxo termina (unknown) e a resposta não vai para ninguém', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, (m) => (m.method === 'send_draft' ? new Promise<object>(() => {}) : byMethod()(m)));
    void ext.send('s13', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (!ext.methods().includes('send_draft')) await sleep(5);
    ext.ws.close();
    for (let i = 0; i < 100 && !s.logs.includes('envio do painel: EXTENSION_DISCONNECTED'); i++) await sleep(5);
    expect(s.logs).toContain('envio do painel: EXTENSION_DISCONNECTED');
    expect(s.lines().at(-1)).toMatchObject({ method: 'send_draft', result: 'EXTENSION_DISCONNECTED' });
  });

  it('open_contact e check_new_chat pelo /rpc durante um envio do painel: BUSY (409), nada vai para a extensão; depois do envio, passam', async () => {
    for (const method of ['open_contact', 'check_new_chat']) {
      const s = await setup();
      let release: () => void = () => {};
      const gate = new Promise<object>((r) => { release = () => r({ ok: true, result: typed }); });
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: gate, check_new_chat: { ok: true, result: { existing: false } } }));
      const pending = ext.send('s-busy', { chat: 'Ana Exemplo', text: SECRET_TEXT });
      while (!ext.methods().includes('type_draft')) await sleep(5);
      const busy = await rpc(s.port, s.bridge.token, {}, body(method, { name: 'Bruno Teste' }));
      expect(busy.status, method).toBe(409);
      expect(busy.json).toMatchObject({ ok: false, error: { code: 'BUSY' } });
      expect(busy.json.error.message).not.toContain('Bruno');
      expect(ext.methods()).not.toContain(method);
      expect(s.logs).toContain('/rpc: ' + method + ' recusado durante um fluxo do painel');
      release();
      expect((await pending).outcome.ok).toBe(true);
      const after = await rpc(s.port, s.bridge.token, {}, body(method, { name: 'Bruno Teste' }));
      expect(after.status).toBe(200);
      expect(ext.methods()).toContain(method);
      ext.ws.close();
      await ext.closed;
    }
  });

  it('draft inválido: BAD_REQUEST sem fechar a conexão, sem repetir o texto e sem nada ir para a extensão', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const bad = [
      { chat: 'Ana Exemplo', text: 'segredo\tcom tab' },
      { chat: 'Ana Exemplo', text: '   ' },
      { chat: '', text: 'segredo' },
      { chat: 'Ana Exemplo', text: 'segredo', quote: 'a b<x>' },
      { chat: 'Ana Exemplo', text: 'segredo', allowUnread: true },
      { chat: 'Ana Exemplo', text: 'segredo', ticket: OTHER_TICKET },
      'segredo',
      null,
    ];
    for (const [i, draft] of bad.entries()) {
      const res = await ext.send('bad' + i, draft);
      expect(res.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(sendFlowOutcomeSchema.safeParse(res.outcome).success).toBe(true);
      expect(JSON.stringify(res)).not.toContain('segredo');
      expect(JSON.stringify(res)).not.toContain(TICKET);
    }
    expect(ext.seen).toEqual([]);
    expect(ext.ws.readyState).toBe(1);
    expect((await rpc(s.port, s.bridge.token)).json.ok).toBe(true);
    expect(s.logs.join('\n')).not.toContain('segredo');
  });

  it('bilhete inválido (ou sem bilhete): mensagem inválida, a conexão é fechada (1008) e nada vai para a extensão', async () => {
    for (const ticket of ['curto', 'a'.repeat(65), 'bilhete com espaço e acentuação', 42, undefined]) {
      const s = await setup();
      const ext = await panelExtension(s.port, s.bridge.token);
      ext.ws.send(JSON.stringify({ type: 'send_approved', id: 't1', ...(ticket === undefined ? {} : { ticket }), draft: { chat: 'Ana Exemplo', text: SECRET_TEXT } }));
      expect(await ext.closed).toBe(1008);
      expect(ext.seen).toEqual([]);
      expect(ext.results).toEqual([]);
      expect(s.logs.join('\n')).not.toContain(SECRET_TEXT);
      expect(s.logs.join('\n')).not.toContain('curto');
      await bridge?.close();
      bridge = undefined;
    }
  });

  it('send_approved antes da autenticação fecha a conexão (4001), como qualquer mensagem', async () => {
    const s = await setup();
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'send_approved', id: 'x1', ticket: TICKET, draft: { chat: 'Ana Exemplo', text: SECRET_TEXT } }));
    expect(await c.closed).toBe(4001);
  });

  it('limite de ritmo: o envio reserva 5 passos (send_approved), não os 8 de uma tool desconhecida', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    // 3 ações usadas: 3 + 5 cabe em 8 (com FLOW_RESERVE seria 3 + 8 > 8).
    for (let i = 0; i < 3; i++) expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'))).status).toBe(200);
    const res = await ext.send('r1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['list_chats', 'list_chats', 'list_chats', 'open_chat', 'type_draft', 'send_draft']);
  });

  it('limite de ritmo apertado: RATE_LIMITED com os segundos, nada vai para a extensão, a recusa entra no log de auditoria', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    // 4 ações de 1 passo: o envio (5 passos) não cabe mais (4 + 5 > 8).
    for (let i = 0; i < 4; i++) expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'))).status).toBe(200);
    const before = ext.seen.length;
    const res = await ext.send('r2', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(ext.seen.length).toBe(before);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'RATE_LIMITED' }, quote: 'none' });
    expect(res.outcome.error.message).toMatch(/\d+ s/);
    expect(res.outcome.error.message).toContain('5 passos');
    expect(s.logs).toContain('limite de ritmo: open_chat recusado (minuto)');
    expect(s.logs).toContain('envio do painel: RATE_LIMITED');
    const last = s.lines().at(-1);
    expect(last).toMatchObject({ tool: 'send_approved', method: 'open_chat', flow: 'start', result: 'RATE_LIMITED' });
    expect(last.call).toMatch(UUID);
  });
});

describe('send_draft pelo /rpc', () => {
  it('sempre recusado (403 FORBIDDEN), com ou sem bilhete e headers; nada chega à extensão; não conta no limite; linha de auditoria sem o bilhete', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    const attempts: [Record<string, string>, string][] = [
      [{}, body('send_draft', { chat: 'Ana Exemplo', ticket: TICKET })],
      [{ 'X-Zap-Tool': 'send_approved', 'X-Zap-Call': '3f2c9a1e-1b2c-4d5e-8f90-123456789abc' }, body('send_draft', { chat: 'Ana Exemplo', ticket: TICKET })],
      [{ 'X-Zap-Tool': 'draft_reply' }, body('send_draft', { chat: 'Ana Exemplo', ticket: TICKET, text: SECRET_TEXT })],
      [{}, body('send_draft')],
      [{ 'X-Zap-Call': 'inválido com espaço' }, body('send_draft', { chat: 'Ana Exemplo' })],
    ];
    for (let i = 0; i < 4; i++) {
      for (const [headers, b] of attempts) {
        const r = await rpc(s.port, s.bridge.token, headers, b);
        expect(r.status).toBe(403);
        expect(r.json.ok).toBe(false);
        expect(r.json.error.code).toBe('FORBIDDEN');
        expect(r.json.error.message).toContain('painel');
        expect(JSON.stringify(r.json)).not.toContain(TICKET);
        expect(JSON.stringify(r.json)).not.toContain(SECRET_TEXT);
      }
    }
    expect(ext.seen).toEqual([]);
    // Nada foi contado: um começo sem tool conhecida (8 passos) ainda cabe em 8 por minuto.
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
    const lines = s.lines().filter((l) => l.method === 'send_draft');
    expect(lines).toHaveLength(4 * attempts.length);
    expect(lines.every((l) => l.result === 'FORBIDDEN' && l.flow === undefined)).toBe(true);
    expect(lines[0]).toMatchObject({ chat: 'Ana Exemplo' });
    expect(s.raw()).not.toContain(TICKET);
    expect(s.raw()).not.toContain(SECRET_TEXT);
    expect(s.logs).toContain('/rpc: send_draft recusado');
    expect(s.logs.join('\n')).not.toContain(TICKET);
  });

  it('recusado mesmo sem a extensão conectada (403, não 503)', async () => {
    const s = await setup();
    const r = await rpc(s.port, s.bridge.token, {}, body('send_draft', { chat: 'Ana Exemplo', ticket: TICKET }));
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('FORBIDDEN');
  });
});

describe('envio aprovado de uma conversa nova com um contato salvo (newChat, sessões 4.2 e 4.6)', () => {
  const contact = { check_new_chat: { ok: true, result: { existing: true } }, open_contact: { ok: true, result: { name: 'Ana Exemplo', opened: true } } };

  it('o fluxo: check_new_chat {name}, open_contact {name}, type_draft e send_draft {chat, ticket}; contado e auditado com tool send_approved', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(contact));
    const res = await ext.send('n1', { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
    expect(res.outcome).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, sent });
    expect(ext.seen).toEqual([
      { method: 'check_new_chat', params: { name: 'Ana Exemplo', open: true } },
      { method: 'open_contact', params: { name: 'Ana Exemplo' } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: SECRET_TEXT } },
      { method: 'send_draft', params: { chat: 'Ana Exemplo', ticket: TICKET } },
    ]);
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['check_new_chat', 'open_contact', 'type_draft', 'send_draft']);
    expect(lines.every((l) => l.tool === 'send_approved' && l.result === 'ok')).toBe(true);
    expect(lines.every((l) => l.chat === 'Ana Exemplo')).toBe(true);
    // 4 dos 5 passos do send_approved.
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation', 'continuation']);
    expect(new Set(lines.map((l) => l.call)).size).toBe(1);
    for (const secret of [SECRET_TEXT, TICKET]) expect(s.raw()).not.toContain(secret);
    expect(s.logs).toContain('envio do painel: ok');
  });

  it('a conferência pela pesquisa recusa (uma não lida além do trecho que a lista mostra, homônimas, aba escondida): nada aberto nem enviado', async () => {
    const s = await setup();
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...contact, check_new_chat: { ok: false, error: { code, message: '1 conversa' } } }));
      const res = await ext.send('c-' + code, { chat: 'ana exemplo', text: SECRET_TEXT, newChat: true });
      expect(ext.methods(), code).toEqual(['check_new_chat']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: '1 conversa' }, quote: 'none' });
      expect(s.logs).toContain('envio do painel: ' + code);
      ext.ws.close();
      await ext.closed;
    }
  });

  it('erro da pesquisa do contato: para no open_contact; nada digitado, nenhum send_draft', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...contact, open_contact: { ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: '2 contatos' } } }));
    const res = await ext.send('n2', { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
    expect(ext.methods()).toEqual(['check_new_chat', 'open_contact']);
    expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code: 'CONTACT_AMBIGUOUS', message: '2 contatos' }, quote: 'none' });
    expect(s.logs).toContain('envio do painel: CONTACT_AMBIGUOUS');
  });

  it('o type_draft não conferiu: o send_draft não sai', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...contact, type_draft: { ok: true, result: { ...typed, verified: false } } }));
    const res = await ext.send('n3', { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
    expect(ext.methods()).toEqual(['check_new_chat', 'open_contact', 'type_draft']);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' } });
  });

  it('newChat inválido (com quote, com index, com número, com @): BAD_REQUEST sem nenhum passo', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(contact));
    const base = { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true };
    const bad = [{ ...base, quote: 'MSG1' }, { ...base, index: 1 }, { ...base, chat: '+55 (11) 9999-0000' }, { ...base, chat: 'Ana 123456' }, { ...base, chat: '@ana' }];
    for (const [i, draft] of bad.entries()) {
      const res = await ext.send('nb' + i, draft);
      expect(res.outcome, JSON.stringify(draft)).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(res)).not.toContain(SECRET_TEXT);
    }
    expect(ext.seen).toEqual([]);
    expect(s.lines()).toEqual([]);
  });
});

describe('envio aprovado de uma conversa nova com um número não salvo (newNumber, sessão 4.3)', () => {
  const NUMBER = '+447700900123';
  const TITLE = '+44 7700 900123';
  const profile = { title: 'Fulana Teste', subtitle: 'Recado inventado do perfil' };
  const numberTyped = { ...typed, chat: TITLE };
  const numberSent = { ...sent, chat: TITLE };
  const flow = {
    check_new_chat: { ok: true, result: { existing: false } },
    open_number: { ok: true, result: { name: TITLE, opened: true } },
    type_draft: { ok: true, result: numberTyped },
    send_draft: { ok: true, result: numberSent },
  };
  const draft = { chat: NUMBER, text: SECRET_TEXT, newNumber: true, profile };

  it('o fluxo: check_new_chat {number}, open_number {number, profile}, type_draft e send_draft {chat, ticket}; contado e auditado com tool send_approved, sem o número', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(flow));
    const res = await ext.send('nn1', draft);
    expect(res.outcome).toEqual({ ok: true, opened: { name: TITLE, opened: true }, sent: numberSent });
    expect(ext.seen).toEqual([
      { method: 'check_new_chat', params: { number: NUMBER, title: 'Fulana Teste' } },
      { method: 'open_number', params: { number: NUMBER, profile } },
      { method: 'type_draft', params: { chat: TITLE, text: SECRET_TEXT } },
      { method: 'send_draft', params: { chat: TITLE, ticket: TICKET } },
    ]);
    const lines = s.lines();
    expect(JSON.stringify(lines)).not.toContain('Fulana Teste');
    expect(lines.map((l) => l.method)).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft']);
    expect(lines.every((l) => l.tool === 'send_approved' && l.result === 'ok')).toBe(true);
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation', 'continuation']);
    expect(new Set(lines.map((l) => l.call)).size).toBe(1);
    expect(lines.every((l) => l.chat === '[número]')).toBe(true);
    // O call do log de auditoria é um UUID aleatório (pode ter 8 dígitos seguidos): fora da conferência.
    for (const text of [s.raw().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ''), s.logs.join('\n')]) {
      expect(text).not.toMatch(/\d{8}/);
      for (const secret of [SECRET_TEXT, TICKET, '7700', 'Fulana', 'Recado inventado']) expect(text).not.toContain(secret);
    }
    expect(s.logs).toContain('envio do painel: ok');
  });

  it('recusas da conferência e da abertura: nada digitado, nenhum send_draft', async () => {
    const s = await setup();
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, check_new_chat: { ok: false, error: { code, message: '1 conversa' } } }));
      const res = await ext.send('c-' + code, draft);
      expect(ext.methods(), code).toEqual(['check_new_chat']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: '1 conversa' }, quote: 'none' });
      ext.ws.close();
      await ext.closed;
    }
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, open_number: { ok: false, error: { code, message: 'sem o número' } } }));
      const res = await ext.send('o-' + code, draft);
      expect(ext.methods(), code).toEqual(['check_new_chat', 'open_number']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: 'sem o número' }, quote: 'none' });
      expect(s.logs).toContain('envio do painel: ' + code);
      ext.ws.close();
      await ext.closed;
    }
  });

  it('o teto diário de envios a números novos (NEW_NUMBER_DAILY_CAP) no send_draft: recusa antes do Enter, nada enviado', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, send_draft: { ok: false, error: { code: 'NEW_NUMBER_DAILY_CAP', message: 'teto' } } }));
    const res = await ext.send('cap', draft);
    expect(ext.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft']);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'send', error: { code: 'NEW_NUMBER_DAILY_CAP' }, typedLeft: true });
    expect(res.outcome.unknown).toBeUndefined();
  });

  it('o type_draft não conferiu: o send_draft não sai', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, type_draft: { ok: true, result: { ...numberTyped, verified: false } } }));
    const res = await ext.send('nv', draft);
    expect(ext.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' } });
  });

  it('newNumber inválido (sem profile, com index, com quote, com newChat, número fora da forma canônica): BAD_REQUEST sem nenhum passo', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(flow));
    const { profile: _p, ...noProfile } = draft;
    const bad = [noProfile, { ...draft, index: 1 }, { ...draft, quote: 'MSG1' }, { ...draft, newChat: true }, { ...draft, chat: '+44 7700 900123' }, { ...draft, chat: '07700900123' }];
    for (const [i, d] of bad.entries()) {
      const res = await ext.send('nnb' + i, d);
      expect(res.outcome, JSON.stringify(d)).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(res)).not.toContain(SECRET_TEXT);
      expect(JSON.stringify(res)).not.toContain('7700');
    }
    expect(ext.seen).toEqual([]);
    expect(s.lines()).toEqual([]);
  });
});

describe('envio do painel solta a reserva no fim (sessão 2.5)', () => {
  it('depois do envio, os passos que ele não usou ficam livres na hora: um começo que caberia só sem a reserva passa', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    // O envio usa 3 passos (open_chat, type_draft e send_draft) dos 5 do send_approved; sem soltar, reservaria 2 e um open_chat
    // (5 passos: 3 + 2 + 5 > 8) seria recusado.
    const res = await ext.send('r1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft', 'send_draft']);
    const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Call': 'depois-do-envio', 'X-Zap-Tool': 'open_chat' }, body('open_chat', { name: 'Ana Exemplo' }));
    expect(r.status).toBe(200);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft', 'send_draft', 'open_chat']);
  });
});

describe('sessão 2.7: emojiConversion no envio e no aceite', () => {
  it('o type_draft leva o modo do rascunho; o send_draft, nunca; um valor inválido é recusado antes de qualquer passo', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const text = 'Combinado :)';
    expect((await ext.send('m1', { chat: 'Ana Exemplo', text, emojiConversion: true })).outcome.ok).toBe(true);
    expect((await ext.send('m2', { chat: 'Ana Exemplo', text })).outcome.ok).toBe(true);
    expect((await ext.accept('m3', { chat: 'Ana Exemplo', text, emojiConversion: true })).outcome.ok).toBe(true);
    expect(ext.seen.filter((x) => x.method === 'type_draft').map((x) => x.params)).toEqual([
      { chat: 'Ana Exemplo', text, emojiConversion: true }, { chat: 'Ana Exemplo', text }, { chat: 'Ana Exemplo', text, emojiConversion: true },
    ]);
    expect(ext.seen.filter((x) => x.method === 'send_draft').every((x) => !('emojiConversion' in x.params))).toBe(true);
    const before = ext.seen.length;
    expect((await ext.send('m4', { chat: 'Ana Exemplo', text, emojiConversion: false })).outcome).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(ext.seen).toHaveLength(before);
    ext.ws.close();
  });
});

describe('reação aprovada (sessão 4.12)', () => {
  const reaction = { chat: 'Ana Exemplo', text: '❤️', quote: 'MSG1', reaction: { fromMe: false, text: SECRET_TEXT } };
  it('só abre a conversa e dá o último passo; a mensagem e o emoji não vão para o log nem para a auditoria', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    expect((await ext.send('s1', reaction)).outcome).toMatchObject({ ok: true });
    expect(ext.methods()).toEqual(['open_chat', 'send_draft']);
    for (const secret of [SECRET_TEXT, '❤️', TICKET]) expect(s.logs.join('\n') + s.raw()).not.toContain(secret);
  });
  it('um aceite nunca reage nem digita o emoji', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    expect((await ext.accept('a1', reaction)).outcome).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(ext.methods()).toEqual([]);
  });
});

describe('envio sem clique (sessão 4.21)', () => {
  it('a auditoria marca cada passo, sem conteúdo; o fluxo é o mesmo, e um envio com clique não tem a marca', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const ask = (id: string, extra: object) => new Promise<void>((resolve) => {
      ext.ws.on('message', (d) => { if (JSON.parse(d.toString()).id === id && JSON.parse(d.toString()).type === 'send_approved_result') resolve(); });
      ext.ws.send(JSON.stringify({ type: 'send_approved', id, ticket: TICKET, draft: { chat: 'Ana Exemplo', text: SECRET_TEXT }, ...extra }));
    });
    await ask('a1', { automatic: true });
    await ask('a2', {});
    expect(s.lines().map((l) => [l.method, l.automatic])).toEqual([
      ['open_chat', true], ['type_draft', true], ['send_draft', true], ['open_chat', undefined], ['type_draft', undefined], ['send_draft', undefined],
    ]);
    expect(ext.seen.slice(0, 3)).toEqual(ext.seen.slice(3));
    expect(s.logs).toEqual(expect.arrayContaining(['envio do painel (sem clique): ok', 'envio do painel: ok']));
    for (const secret of [SECRET_TEXT, TICKET]) expect(s.raw()).not.toContain(secret);
  });

  it('a bridge não decide nem libera: uma recusa da extensão (AUTO_HELD) é "não saiu", com certeza', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ send_draft: { ok: false, error: { code: 'AUTO_HELD', message: 'x' } } }));
    const res = await ext.send('a3', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome).toMatchObject({ ok: false, stage: 'send', error: { code: 'AUTO_HELD' }, typedLeft: true });
    expect(res.outcome.unknown).toBeUndefined();
  });

  it('pelo /rpc, a marca não faz nada', async () => {
    const s = await setup();
    await panelExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, JSON.stringify({ method: 'open_chat', params: { name: 'Ana Exemplo' }, automatic: true }));
    expect(s.lines().at(-1)).not.toHaveProperty('automatic');
  });
});
