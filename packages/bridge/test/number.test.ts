import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { buildAuditEntry } from '../src/audit';
import type { Bridge } from '../src/index';
import { connectExt, countingExtension, rpc, startBridge } from './helpers';

// Sessão 4.3 (número não salvo) na bridge: o open_number é recusado pelo /rpc, o lookup_number espera um fluxo do painel, e nenhum
// telefone chega ao log de auditoria nem ao log da bridge. Números e nomes inventados (faixa reservada para ficção do Reino Unido).
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const NUMBER = '+447700900123';
const TITLE = '+44 7700 900123';
const profile = { title: 'Fulana Teste', subtitle: 'Recado inventado do perfil' };
const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function start(perMinute = 60) {
  const c = { t: Date.UTC(2026, 11, 20, 10, 0, 0) };
  const logs: string[] = [];
  const s = await startBridge({ rateLimit: { perMinute, perHour: 600 }, clock: () => c.t, logger: (m) => logs.push(m) });
  bridge = s.bridge;
  const raw = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8') : '');
  const lines = () => raw().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { ...s, clock: c, logs, lines, raw };
}

describe('open_number pelo /rpc', () => {
  it('é recusado sempre (403 FORBIDDEN), antes do limite de ritmo, sem ir à extensão e sem contar', async () => {
    const s = await start(8);
    const ext = await countingExtension(s.port, s.bridge.token);
    // Com tool, sem tool, com call: sempre recusado, e as recusas não gastam o limite (8 por minuto).
    for (let i = 0; i < 12; i++) {
      const headers: Record<string, string> = i % 3 === 0 ? {} : { 'X-Zap-Tool': 'send_approved', 'X-Zap-Call': 'c' + i };
      const res = await rpc(s.port, s.bridge.token, headers, body('open_number', { number: NUMBER, profile }));
      expect(res.status).toBe(403);
      expect(res.json).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(JSON.stringify(res.json)).not.toMatch(/\d{8}/);
      expect(res.json.error.message).toContain('Nada foi aberto');
    }
    expect(ext.seen).toEqual([]);
    expect(s.logs).toContain('/rpc: open_number recusado');
    // O limite continua inteiro: um ping contado (list_chats) passa.
    const ok = await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect(ok.status).toBe(200);
    expect(ext.seen).toEqual(['list_chats']);
    // A auditoria registra a recusa sem o número nem o perfil.
    const refused = s.lines().filter((l) => l.method === 'open_number');
    expect(refused).toHaveLength(12);
    expect(refused.every((l) => l.result === 'FORBIDDEN' && l.chat === '[número]' && l.flow === undefined)).toBe(true);
    for (const text of [s.raw().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ''), s.logs.join('\n')]) {
      expect(text).not.toMatch(/\d{8}/);
      expect(text).not.toContain('Fulana');
      expect(text).not.toContain('Recado');
    }
  });

  it('com número inválido ou sem params também é 403, sem repetir nada', async () => {
    const s = await start();
    const ext = await countingExtension(s.port, s.bridge.token);
    for (const params of [undefined, {}, { number: 'não é número' }, { number: NUMBER }]) {
      const res = await rpc(s.port, s.bridge.token, {}, body('open_number', params));
      expect(res.status).toBe(403);
    }
    expect(ext.seen).toEqual([]);
  });
});

describe('lookup_number pelo /rpc', () => {
  it('é uma ação contada (com X-Zap-Tool lookup_number reserva 1 passo); a auditoria leva o método, não o número nem o perfil', async () => {
    const s = await start(8);
    const ext = await countingExtension(s.port, s.bridge.token, () => ({ ok: true, result: { number: NUMBER, profile } }));
    const res = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'lookup_number', 'X-Zap-Call': 'lk1' }, body('lookup_number', { number: NUMBER }));
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, result: { number: NUMBER, profile } });
    expect(ext.seen).toEqual(['lookup_number']);
    expect(s.lines()).toEqual([expect.objectContaining({ method: 'lookup_number', tool: 'lookup_number', flow: 'start', chat: '[número]', result: 'ok' })]);
    // Só 1 passo reservado: sete consultas depois da primeira ainda cabem nos 8 por minuto.
    for (let i = 2; i <= 8; i++) {
      const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'lookup_number', 'X-Zap-Call': 'lk' + i }, body('lookup_number', { number: NUMBER }));
      expect(r.status, 'consulta ' + i).toBe(200);
    }
    const over = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'lookup_number', 'X-Zap-Call': 'lk9' }, body('lookup_number', { number: NUMBER }));
    expect(over.status).toBe(429);
    expect(s.logs).toContain('limite de ritmo: lookup_number recusado (minuto)');
    for (const text of [s.raw().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ''), s.logs.join('\n')]) {
      expect(text).not.toMatch(/\d{8}/);
      expect(text).not.toContain('Fulana');
    }
  });

  it('erro da extensão: só o código na auditoria, nunca a mensagem nem o número', async () => {
    const s = await start();
    await countingExtension(s.port, s.bridge.token, () => ({ ok: false, error: { code: 'NUMBER_NOT_FOUND', message: 'mensagem-de-erro-secreta ' + TITLE } }));
    await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'lookup_number' }, body('lookup_number', { number: NUMBER }));
    expect(s.lines()[0]).toMatchObject({ method: 'lookup_number', chat: '[número]', result: 'NUMBER_NOT_FOUND' });
    expect(s.raw()).not.toContain('mensagem-de-erro-secreta');
    expect(s.raw().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '')).not.toMatch(/\d{8}/);
  });

  it('durante um aceite ou envio do painel: BUSY (409), nada vai para a extensão; depois, passa', async () => {
    for (const kind of ['accept_draft', 'send_approved'] as const) {
      const s = await start();
      const c = await connectExt(s.port);
      c.ws.send(JSON.stringify({ type: 'auth', token: s.bridge.token, version: '1' }));
      expect((await c.next()).type).toBe('auth_ok');
      const seen: string[] = [];
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => { release = r; });
      c.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.type !== 'request') return;
        seen.push(m.method);
        const out = m.method === 'type_draft' ? gate.then(() => ({ ok: true, result: { chat: 'Ana Exemplo', typed: 3, lines: 1, bursts: 1, verified: true, durationMs: 10, quoting: false } }))
          : Promise.resolve(m.method === 'open_chat' ? { ok: true, result: { name: 'Ana Exemplo', opened: true } } : { ok: true, result: m.method === 'send_draft' ? { chat: 'Ana Exemplo', sent: true, verified: true, durationMs: 10 } : {} });
        void out.then((o) => c.ws.send(JSON.stringify({ type: 'response', id: m.id, ...o })));
      });
      const result = new Promise<any>((resolve) => c.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.type === 'accept_draft_result' || m.type === 'send_approved_result') resolve(m);
      }));
      const msg = kind === 'accept_draft'
        ? { type: 'accept_draft', id: 'b1', draft: { chat: 'Ana Exemplo', text: 'texto' } }
        : { type: 'send_approved', id: 'b1', ticket: '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab', draft: { chat: 'Ana Exemplo', text: 'texto' } };
      c.ws.send(JSON.stringify(msg));
      while (!seen.includes('type_draft')) await sleep(5);
      const busy = await rpc(s.port, s.bridge.token, {}, body('lookup_number', { number: NUMBER }));
      expect(busy.status, kind).toBe(409);
      expect(busy.json).toMatchObject({ ok: false, error: { code: 'BUSY' } });
      expect(JSON.stringify(busy.json)).not.toMatch(/\d{8}/);
      expect(seen).not.toContain('lookup_number');
      expect(s.logs).toContain('/rpc: lookup_number recusado durante um fluxo do painel');
      release();
      expect((await result).outcome.ok).toBe(true);
      const after = await rpc(s.port, s.bridge.token, {}, body('lookup_number', { number: NUMBER }));
      expect(after.status).toBe(200);
      expect(seen).toContain('lookup_number');
      c.ws.close();
      await c.closed;
      await bridge?.close();
      bridge = undefined;
    }
  });
});

describe('check_new_chat {number} pelo /rpc', () => {
  it('a auditoria mascara o número', async () => {
    const s = await start();
    await countingExtension(s.port, s.bridge.token, () => ({ ok: true, result: { existing: false } }));
    const res = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'accept_draft' }, body('check_new_chat', { number: NUMBER }));
    expect(res.status).toBe(200);
    expect(s.lines()[0]).toMatchObject({ method: 'check_new_chat', chat: '[número]', result: 'ok' });
    expect(s.raw().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '')).not.toMatch(/\d{8}/);
  });
});

describe('a auditoria nunca leva um telefone', () => {
  const at = { startedAt: 1_000, endedAt: 1_010 };
  const okResponse = { ok: true as const, result: {} };

  it('todo método com número nos params, ou um título formatado como número, sai como [número]', () => {
    const cases: { method: string; params: unknown; result?: unknown }[] = [
      { method: 'lookup_number', params: { number: NUMBER } },
      { method: 'open_number', params: { number: NUMBER, profile } },
      { method: 'check_new_chat', params: { number: NUMBER } },
      { method: 'check_new_chat', params: { number: NUMBER, title: 'Clínica Exemplo' } },
      { method: 'type_draft', params: { chat: TITLE, text: 'texto' } },
      { method: 'send_draft', params: { chat: TITLE, ticket: 'x'.repeat(20) } },
      { method: 'open_chat', params: { name: '+44 7700 900123' } },
      { method: 'lookup_number', params: {}, result: { number: NUMBER, profile } },
      { method: 'open_number', params: {}, result: { name: TITLE, opened: true } },
      { method: 'type_draft', params: { chat: '(77) 0090-0123 45' } },
    ];
    for (const c of cases) {
      const entry = buildAuditEntry({ ...at, tool: 'accept_draft', method: c.method, params: c.params, response: { ok: true, result: c.result ?? {} } });
      expect(entry.chat, JSON.stringify(c)).toBe('[número]');
      const line = JSON.stringify(entry);
      expect(line).not.toMatch(/\d{8}/);
      expect(line).not.toContain('Fulana');
    }
  });

  it('nome comum e nome com poucos dígitos não são mascarados; o resto da linha continua igual', () => {
    expect(buildAuditEntry({ ...at, method: 'open_chat', params: { name: 'Fulana Teste' }, response: okResponse }).chat).toBe('Fulana Teste');
    expect(buildAuditEntry({ ...at, method: 'open_chat', params: { name: 'Sala 12' }, response: okResponse }).chat).toBe('Sala 12');
  });
});
