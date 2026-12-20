import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { SAVE_CONTACT_RPC_TIMEOUT_MS, REQUEST_TIMEOUT_MS, sendFlowOutcomeSchema } from '@zap/shared';
import { buildAuditEntry } from '../src/audit';
import type { Bridge, BridgeOptions } from '../src/index';
import { connectExt, rpc, startBridge } from './helpers';

// Sessão 4.4 (salvar contato novo) na bridge: o save_contact só sai do envio aprovado no painel (send_approved), depois do send_draft
// verificado e com o mesmo bilhete; o /rpc o recusa sempre; o aceite nunca salva; a auditoria nunca leva o número nem o nome do contato.
// Números da faixa reservada para ficção (Reino Unido +44 7700 900xxx) e nomes inventados.
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const NUMBER = '+447700900123';
const TITLE = '+44 7700 900123';
const NAME = 'Fulano de Tal Dentista';
const SECRET_TEXT = 'texto-secreto-do-envio';
const TICKET = '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab';
const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const profile = { title: 'Clínica Exemplo', subtitle: 'Recado inventado do perfil' };
const typed = { chat: TITLE, typed: 22, lines: 1, bursts: 3, verified: true, durationMs: 4000, quoting: false };
const sent = { chat: TITLE, sent: true, verified: true, durationMs: 1800 };
const saved = { saved: true, name: NAME, synced: true };
const draft = { chat: NUMBER, text: SECRET_TEXT, newNumber: true, profile, saveContact: NAME };
const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Reply = object | Promise<object>;
function byMethod(over: Record<string, Reply | ((m: any) => Reply)> = {}) {
  return (m: { method: string }): Reply => {
    const o = over[m.method];
    if (o !== undefined) return typeof o === 'function' ? (o as (m: any) => Reply)(m) : o;
    switch (m.method) {
      case 'check_new_chat': return { ok: true, result: { existing: false } };
      case 'open_number': return { ok: true, result: { name: TITLE, opened: true } };
      case 'type_draft': return { ok: true, result: typed };
      case 'send_draft': return { ok: true, result: sent };
      case 'save_contact': return { ok: true, result: saved };
      default: return { ok: true, result: {} };
    }
  };
}

/** Extensão simulada autenticada que responde os requests e manda send_approved ou accept_draft, devolvendo o resultado. */
async function panelExtension(port: number, token: string, reply: (m: any) => Reply = byMethod()) {
  const c = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  if ((await c.next()).type !== 'auth_ok') throw new Error('sem auth_ok');
  const seen: { method: string; params: any }[] = [];
  const waiting = new Map<string, (r: any) => void>();
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'request') {
      seen.push({ method: m.method, params: m.params });
      void Promise.resolve(reply(m)).then((out) => {
        if (c.ws.readyState === 1) c.ws.send(JSON.stringify({ type: 'response', id: m.id, ...out }));
      });
    } else if (m.type === 'send_approved_result' || m.type === 'accept_draft_result') {
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
  });
  const ask = (msg: { id: string; [k: string]: unknown }): Promise<any> =>
    new Promise((resolve) => {
      waiting.set(msg.id, resolve);
      c.ws.send(JSON.stringify(msg));
    });
  return {
    ws: c.ws, seen, methods: () => seen.map((s) => s.method),
    send: (id: string, d: unknown) => ask({ type: 'send_approved', id, ticket: TICKET, draft: d }),
    accept: (id: string, d: unknown) => ask({ type: 'accept_draft', id, draft: d }),
  };
}

async function setup(opts: Partial<BridgeOptions> = {}) {
  const logs: string[] = [];
  const s = await startBridge({ logger: (m) => logs.push(m), clock: () => 9_000_000, ...opts });
  bridge = s.bridge;
  const raw = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8') : '');
  const lines = () => raw().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { ...s, logs, lines, raw };
}

/** Nada do número, do nome do contato, do perfil, do texto nem do bilhete (o call, um UUID, fica fora da conferência de dígitos). */
function expectClean(...texts: string[]): void {
  for (const t of texts) {
    const text = t.replace(UUID_G, '');
    expect(text).not.toMatch(/\d{8}/);
    for (const secret of [NAME, 'Fulano', '7700', 'Recado inventado', SECRET_TEXT, TICKET]) expect(text).not.toContain(secret);
  }
}

describe('save_contact pelo /rpc', () => {
  it('é recusado sempre (403 FORBIDDEN), antes do limite de ritmo, sem ir à extensão e sem contar; a auditoria não leva o número nem o nome', async () => {
    const s = await setup({ rateLimit: { perMinute: 8, perHour: 600 } });
    const ext = await panelExtension(s.port, s.bridge.token);
    const attempts: [Record<string, string>, unknown][] = [
      [{}, { chat: TITLE, ticket: TICKET }],
      [{ 'X-Zap-Tool': 'send_approved', 'X-Zap-Call': '3f2c9a1e-1b2c-4d5e-8f90-123456789abc' }, { chat: TITLE, ticket: TICKET }],
      [{ 'X-Zap-Tool': 'propose_draft' }, { chat: 'Clínica Exemplo', ticket: TICKET, number: NUMBER, name: NAME }],
      [{}, { name: NAME, number: NUMBER }],
      [{}, undefined],
    ];
    for (let i = 0; i < 3; i++) {
      for (const [headers, params] of attempts) {
        const r = await rpc(s.port, s.bridge.token, headers, body('save_contact', params));
        expect(r.status).toBe(403);
        expect(r.json).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
        expect(r.json.error.message).toContain('Nada foi salvo');
        expect(r.json.error.message).toContain('painel');
        expectClean(JSON.stringify(r.json));
      }
    }
    expect(ext.seen).toEqual([]);
    expect(s.logs).toContain('/rpc: save_contact recusado');
    // Nada foi contado: um começo sem tool conhecida (8 passos) ainda cabe em 8 por minuto.
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
    const lines = s.lines().filter((l) => l.method === 'save_contact');
    expect(lines).toHaveLength(3 * attempts.length);
    expect(lines.every((l) => l.result === 'FORBIDDEN' && l.flow === undefined)).toBe(true);
    // A conversa só de params.chat (mascarada com forma de telefone); sem chat, nenhuma (nunca o name nem o number).
    expect(lines.slice(0, attempts.length).map((l) => l.chat)).toEqual(['[número]', '[número]', 'Clínica Exemplo', undefined, undefined]);
    expectClean(s.raw(), s.logs.join('\n'));
  });

  it('recusado mesmo sem a extensão conectada (403, não 503)', async () => {
    const s = await setup();
    const r = await rpc(s.port, s.bridge.token, {}, body('save_contact', { chat: TITLE, ticket: TICKET }));
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('FORBIDDEN');
  });
});

describe('envio aprovado com saveContact (send_approved)', () => {
  it('o fluxo: check_new_chat, open_number, type_draft, send_draft e, depois dele, save_contact {chat: typed.chat, ticket}; o resultado chega à extensão em outcome.contact', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const res = await ext.send('sc1', draft);
    expect(res.type).toBe('send_approved_result');
    expect(sendFlowOutcomeSchema.safeParse(res.outcome).success).toBe(true);
    expect(res.outcome).toEqual({ ok: true, opened: { name: TITLE, opened: true }, sent, contact: { ok: true, result: saved } });
    expect(ext.seen).toEqual([
      { method: 'check_new_chat', params: { number: NUMBER, title: 'Clínica Exemplo' } },
      { method: 'open_number', params: { number: NUMBER, profile } },
      { method: 'type_draft', params: { chat: TITLE, text: SECRET_TEXT } },
      { method: 'send_draft', params: { chat: TITLE, ticket: TICKET } },
      // Nunca o número nem o nome: o service worker os tira da própria fila de envios.
      { method: 'save_contact', params: { chat: TITLE, ticket: TICKET } },
    ]);
    expect(s.logs).toContain('envio do painel: ok (contato: salvo)');
    // Auditoria: uma linha por passo, a do save_contact com a conversa mascarada, o resultado e só saved/synced do resultado.
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft', 'save_contact']);
    expect(lines.every((l) => l.tool === 'send_approved' && l.result === 'ok' && l.chat === '[número]')).toBe(true);
    // Conta no limite de ritmo: 5 passos do mesmo envio (os 5 do send_approved).
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation', 'continuation', 'continuation']);
    expect(new Set(lines.map((l) => l.call)).size).toBe(1);
    expect(lines[4]!.outcome).toEqual({ saved: true, synced: true });
    expectClean(s.raw(), s.logs.join('\n'));
  });

  it('conversa aberta com o título do perfil: a auditoria do save_contact leva o título como veio, nunca o nome do contato (o name do resultado)', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({
      open_number: { ok: true, result: { name: 'Clínica Exemplo', opened: true } },
      type_draft: { ok: true, result: { ...typed, chat: 'Clínica Exemplo' } },
      send_draft: { ok: true, result: { ...sent, chat: 'Clínica Exemplo' } },
    }));
    const res = await ext.send('sc2', draft);
    expect(res.outcome.contact).toEqual({ ok: true, result: saved });
    expect(ext.seen.at(-1)).toEqual({ method: 'save_contact', params: { chat: 'Clínica Exemplo', ticket: TICKET } });
    const last = s.lines().at(-1);
    expect(last).toMatchObject({ method: 'save_contact', chat: 'Clínica Exemplo', result: 'ok' });
    expectClean(s.raw());
  });

  it('a falha do salvar não é falha do envio: outcome ok com contact e o código; só o código na auditoria e no log', async () => {
    const s = await setup();
    for (const [code, unknown] of [['CONTACT_EXISTS', false], ['CONTACT_FORM_UNEXPECTED', false], ['CONTACT_SAVE_UNCONFIRMED', true]] as const) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ save_contact: { ok: false, error: { code, message: 'mensagem-secreta ' + NAME } } }));
      const res = await ext.send('f-' + code, draft);
      expect(res.outcome.ok, code).toBe(true);
      expect(res.outcome.contact).toEqual({ ok: false, error: { code, message: 'mensagem-secreta ' + NAME }, ...(unknown ? { unknown: true } : {}) });
      expect(s.lines().at(-1)).toMatchObject({ method: 'save_contact', result: code, chat: '[número]' });
      expect(s.logs).toContain('envio do painel: ok (contato: ' + code + ')');
      ext.ws.close();
    }
    expect(s.raw()).not.toContain('mensagem-secreta');
    expectClean(s.raw(), s.logs.join('\n'));
  });

  it('envio não verificado: nada de save_contact; contact CONTACT_SAVE_SKIPPED', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ send_draft: { ok: true, result: { ...sent, verified: false } } }));
    const res = await ext.send('sc3', draft);
    expect(ext.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft']);
    expect(res.outcome).toMatchObject({ ok: true, contact: { ok: false, error: { code: 'CONTACT_SAVE_SKIPPED' } } });
    expect(s.logs).toContain('envio do painel: ok (contato: CONTACT_SAVE_SKIPPED)');
  });

  it('o envio não saiu (send_draft recusado): nada de save_contact nem contact', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ send_draft: { ok: false, error: { code: 'SEND_MISMATCH', message: 'x' } } }));
    const res = await ext.send('sc4', draft);
    expect(ext.methods()).not.toContain('save_contact');
    expect(res.outcome).toMatchObject({ ok: false, stage: 'send', error: { code: 'SEND_MISMATCH' } });
    expect(res.outcome).not.toHaveProperty('contact');
  });

  it('saveContact sem newNumber (conversa da lista ou contato salvo) ou com nome inválido: BAD_REQUEST sem nenhum passo e sem repetir o nome', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const bad = [
      { chat: 'Ana Exemplo', text: SECRET_TEXT, saveContact: NAME },
      { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true, saveContact: NAME },
      { ...draft, saveContact: '@fulano' },
      { ...draft, saveContact: 'Fulano 123456' },
      { ...draft, saveContact: '' },
    ];
    for (const [i, d] of bad.entries()) {
      const res = await ext.send('b' + i, d);
      expect(res.outcome, JSON.stringify(d)).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(res)).not.toContain('Fulano');
      expect(JSON.stringify(res)).not.toContain(SECRET_TEXT);
    }
    expect(ext.seen).toEqual([]);
    expect(s.lines()).toEqual([]);
  });

  it('limite de ritmo: o save_contact conta como ação (o envio com ele usa os 5 passos do send_approved)', async () => {
    const s = await setup({ rateLimit: { perMinute: 8, perHour: 600 } });
    const ext = await panelExtension(s.port, s.bridge.token);
    for (let i = 0; i < 3; i++) expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'))).status).toBe(200);
    const res = await ext.send('rl', draft);
    expect(res.outcome.contact).toEqual({ ok: true, result: saved });
    // 3 + 5 = 8: a janela do minuto está cheia, e outro pedido contado é recusado.
    const over = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'));
    expect(over.status).toBe(429);
    expect(ext.methods().filter((m) => m === 'list_chats')).toHaveLength(3);
  });
});

describe('o aceite nunca salva contato', () => {
  it('accept_draft de um rascunho com saveContact: só check_new_chat, open_number e type_draft; nenhum passo leva o nome', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const res = await ext.accept('a1', draft);
    expect(res.type).toBe('accept_draft_result');
    expect(res.outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    expect(JSON.stringify(ext.seen)).not.toContain(NAME);
    expect(JSON.stringify(res)).not.toContain(NAME);
    expect(s.lines().map((l) => l.method)).not.toContain('save_contact');
    expectClean(s.raw());
  });
});

describe('timeout próprio do save_contact', () => {
  it('o padrão é SAVE_CONTACT_RPC_TIMEOUT_MS (45 s), acima dos 30 s dos outros métodos', () => {
    expect(SAVE_CONTACT_RPC_TIMEOUT_MS).toBe(45_000);
    expect(SAVE_CONTACT_RPC_TIMEOUT_MS).toBeGreaterThan(REQUEST_TIMEOUT_MS);
  });

  it('o save_contact espera saveContactTimeoutMs; os outros passos, requestTimeoutMs', async () => {
    const s = await setup({ requestTimeoutMs: 100, saveContactTimeoutMs: 600 });
    // O save_contact responde depois do timeout comum, dentro do próprio: salvo.
    const slow = await panelExtension(s.port, s.bridge.token, byMethod({ save_contact: () => sleep(300).then(() => ({ ok: true, result: saved })) }));
    const res = await slow.send('t1', draft);
    expect(res.outcome.contact).toEqual({ ok: true, result: saved });
    slow.ws.close();
    // Sem resposta: TIMEOUT depois do próprio prazo; o envio continua ok e o contato fica "pode ter salvo".
    const mute = await panelExtension(s.port, s.bridge.token, byMethod({ save_contact: new Promise<object>(() => {}) }));
    const t0 = Date.now();
    const res2 = await mute.send('t2', draft);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(550);
    expect(res2.outcome).toMatchObject({ ok: true, contact: { ok: false, unknown: true, error: { code: 'TIMEOUT' } } });
    expect(s.lines().at(-1)).toMatchObject({ method: 'save_contact', result: 'TIMEOUT' });
    mute.ws.close();
    // Outro passo tão lento quanto: TIMEOUT no prazo comum, e o envio para antes do send_draft.
    const slowType = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: () => sleep(300).then(() => ({ ok: true, result: typed })) }));
    const res3 = await slowType.send('t3', draft);
    expect(res3.outcome).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(slowType.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
  });
});

describe('list_drafts e list_sends com saveContact', () => {
  it('passam pela bridge sem mudança (o nome a salvar vai ao painel e ao teste manual); a auditoria não leva o nome', async () => {
    const s = await setup();
    const draftSummary = { id: '3f2c9a1e-1b2c-4d5e-8f90-123456789abc', chat: NUMBER, status: 'pending', length: 22, quoting: false, newNumber: true, saveContact: NAME, createdAt: 1, updatedAt: 1 };
    const results: Record<string, object> = {
      list_drafts: { drafts: [draftSummary] },
      list_sends: { sends: [{ ...draftSummary, status: 'approved', notBefore: 2, approvedAt: 1 }], today: { day: '2026-12-20', count: 1, cap: 20 }, lastSend: { chat: NUMBER, ok: true, verified: true, at: 3, contactSaved: true } },
    };
    const ext = await panelExtension(s.port, s.bridge.token, (m) => ({ ok: true, result: results[m.method] ?? {} }));
    for (const method of ['list_drafts', 'list_sends']) {
      const r = await rpc(s.port, s.bridge.token, {}, body(method));
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: true, result: results[method] });
    }
    expect(ext.methods()).toEqual(['list_drafts', 'list_sends']);
    expect(s.lines().map((l) => l.method)).toEqual(['list_drafts', 'list_sends']);
    expectClean(s.raw());
  });
});

describe('buildAuditEntry do save_contact', () => {
  const at = { startedAt: 1_000, endedAt: 1_010 };
  it('a conversa só de params.chat, mascarada; nunca params.name, params.number nem o name do resultado', () => {
    const cases: [unknown, unknown, string | undefined][] = [
      [{ chat: TITLE, ticket: TICKET }, saved, '[número]'],
      [{ chat: 'Clínica Exemplo', ticket: TICKET }, saved, 'Clínica Exemplo'],
      [{ chat: TITLE, ticket: TICKET, name: NAME, number: NUMBER }, saved, '[número]'],
      [{ name: NAME, number: NUMBER }, saved, undefined],
      [{}, saved, undefined],
      [undefined, saved, undefined],
    ];
    for (const [params, result, chat] of cases) {
      const entry = buildAuditEntry({ ...at, tool: 'send_approved', method: 'save_contact', params, response: { ok: true, result } });
      expect(entry.chat, JSON.stringify(params)).toBe(chat);
      expect(entry.outcome).toEqual({ saved: true, synced: true });
      expectClean(JSON.stringify(entry));
    }
    const failed = buildAuditEntry({ ...at, method: 'save_contact', params: { chat: TITLE, ticket: TICKET }, response: { ok: false, error: { code: 'CONTACT_EXISTS', message: NAME } } });
    expect(failed).toMatchObject({ method: 'save_contact', chat: '[número]', result: 'CONTACT_EXISTS' });
    expect(failed).not.toHaveProperty('outcome');
    expectClean(JSON.stringify(failed));
  });
});
