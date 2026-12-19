import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../src/index';
import { countingExtension, fakeExtension, httpReq, rpc, startBridge } from './helpers';

let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });
const call = (id: string, tool = 'read_messages') => ({ 'X-Zap-Call': id, 'X-Zap-Tool': tool });

/** Bridge com limite baixo (9 por minuto: só 2 começos cabem com a folga de 8) e relógio controlado. */
async function limited(perMinute = 9, perHour = 600) {
  const c = { t: 1_000_000 };
  const logs: string[] = [];
  const s = await startBridge({ rateLimit: { perMinute, perHour }, clock: () => c.t, logger: (m) => logs.push(m) });
  bridge = s.bridge;
  return { ...s, clock: c, logs };
}

describe('limite de ritmo na bridge', () => {
  it('os limites padrão são 30/min e 900/h; limite abaixo de 8 nem sobe', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    expect(s.bridge.rateLimits).toEqual({ perMinute: 30, perHour: 900 });
    await expect(startBridge({ rateLimit: { perMinute: 7 } })).rejects.toThrow(/inválido/);
    await expect(startBridge({ rateLimit: { perMinute: 61 } })).rejects.toThrow(/inválido.*8 a 60/);
    await expect(startBridge({ rateLimit: { perHour: 1801 } })).rejects.toThrow(/inválido.*8 a 1800/);
  });

  it('começo sem folga: 429 RATE_LIMITED com janela, limite e segundos, Retry-After, e nada vai para a extensão', async () => {
    const s = await limited();
    const ext = await countingExtension(s.port, s.bridge.token);
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
    s.clock.t += 20_000;
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
    s.clock.t += 10_000;
    const r = await rpc(s.port, s.bridge.token, {}, body('open_chat', { name: 'Fulano Inventado' }));
    expect(r.status).toBe(429);
    expect(r.json.ok).toBe(false);
    expect(r.json.error.code).toBe('RATE_LIMITED');
    expect(r.json.error.message).toContain('minuto');
    expect(r.json.error.message).toContain('9 ações por minuto');
    expect(r.json.error.message).toContain('30 s');
    expect(r.json.error.message).toContain('Nada foi feito');
    expect(r.headers['retry-after']).toBe('30');
    expect(ext.seen).toEqual(['list_chats', 'list_chats']);
    // O log diz o método e a janela, nunca os parâmetros.
    expect(s.logs).toContain('limite de ritmo: open_chat recusado (minuto)');
    expect(s.logs.join('\n')).not.toContain('Fulano');
  });

  it('método desconhecido conta e, recusado, aparece no log sem o nome', async () => {
    const s = await limited(8);
    await countingExtension(s.port, s.bridge.token);
    expect((await rpc(s.port, s.bridge.token, {}, body('inventado'))).status).toBe(200);
    expect((await rpc(s.port, s.bridge.token, {}, body('inventado'))).status).toBe(429);
    expect(s.logs).toContain('limite de ritmo: método desconhecido recusado (minuto)');
  });

  it('a janela desliza: 60 s depois, volta a passar', async () => {
    const s = await limited();
    await countingExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(429);
    s.clock.t += 60_000;
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
  });

  it('janela da hora: a mensagem diz hora', async () => {
    const s = await limited(60, 9);
    await countingExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    s.clock.t += 5 * 60_000;
    const r = await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect(r.status).toBe(429);
    expect(r.json.error.message).toContain('9 ações por hora');
    expect(r.headers['retry-after']).toBe(String(55 * 60));
  });

  it('ping e dom_probe nunca são recusados nem contados', async () => {
    const s = await limited(8);
    const ext = await countingExtension(s.port, s.bridge.token);
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(429);
    for (let i = 0; i < 10; i++) {
      expect((await rpc(s.port, s.bridge.token, {}, body('ping'))).status).toBe(200);
      expect((await rpc(s.port, s.bridge.token, {}, body('dom_probe', { root: 'app' }))).status).toBe(200);
    }
    expect(ext.seen.filter((m) => m === 'ping')).toHaveLength(10);
  });

  it('continuação de uma chamada já começada passa onde um começo é recusado (a reserva dela), até o limite', async () => {
    const s = await limited();
    const ext = await countingExtension(s.port, s.bridge.token);
    expect((await rpc(s.port, s.bridge.token, call('chamada-1'), body('open_chat', { name: 'X' }))).status).toBe(200);
    // 1 usada + 5 reservadas pela chamada-1: um começo sem id (8 passos) ou de um draft_reply (8) não cabe.
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(429);
    expect((await rpc(s.port, s.bridge.token, call('chamada-2', 'draft_reply'), body('open_chat', { name: 'X' }))).status).toBe(429);
    // A chamada-1 faz os 5 passos que faltam (read_messages e quatro mark_unread)...
    expect((await rpc(s.port, s.bridge.token, call('chamada-1'), body('read_messages'))).status).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await rpc(s.port, s.bridge.token, call('chamada-1'), body('mark_unread', { name: 'X' }))).status).toBe(200);
    }
    // ...e ainda mais três, até a 9ª (9 <= 9). Cheio: a 10ª não passa.
    for (let i = 0; i < 3; i++) {
      expect((await rpc(s.port, s.bridge.token, call('chamada-1'), body('mark_unread', { name: 'X' }))).status).toBe(200);
    }
    const r = await rpc(s.port, s.bridge.token, call('chamada-1'), body('mark_unread', { name: 'X' }));
    expect(r.status).toBe(429);
    expect(r.json.error.code).toBe('RATE_LIMITED');
    expect(ext.seen).toEqual(['open_chat', 'read_messages', ...Array<string>(7).fill('mark_unread')]);
  });

  it('cancel_quote e clear_draft passam com a janela cheia (e contam); o resto é recusado', async () => {
    const s = await limited(8);
    const ext = await countingExtension(s.port, s.bridge.token);
    for (let i = 0; i < 8; i++) expect((await rpc(s.port, s.bridge.token, {}, body('clear_draft', { chat: 'X', text: 'y' }))).status).toBe(200);
    expect((await rpc(s.port, s.bridge.token, call('nova', 'draft_reply'), body('open_chat', { name: 'X' }))).status).toBe(429);
    expect((await rpc(s.port, s.bridge.token, call('nova', 'draft_reply'), body('cancel_quote', { chat: 'X' }))).status).toBe(200);
    expect(ext.seen).toEqual([...Array<string>(8).fill('clear_draft'), 'cancel_quote']);
  });

  it('não contam: extensão desconectada, corpo inválido, header inválido; conta: falha dentro da extensão', async () => {
    const s = await limited(8);
    for (let i = 0; i < 5; i++) {
      const r = await rpc(s.port, s.bridge.token, {}, body('list_chats'));
      expect(r.status).toBe(503);
      expect(r.json.error.code).toBe('EXTENSION_NOT_CONNECTED');
    }
    await fakeExtension(s.port, s.bridge.token); // responde UNKNOWN_METHOD a tudo que não é ping
    for (let i = 0; i < 5; i++) {
      expect((await rpc(s.port, s.bridge.token, {}, JSON.stringify({ params: {} }))).status).toBe(400);
      expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Call': 'a b' }, body('list_chats'))).status).toBe(400);
    }
    // Com 8 por minuto, só um começo cabe: o primeiro passa (e falha na extensão), o segundo é recusado.
    const first = await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect(first.status).toBe(200);
    expect(first.json.error.code).toBe('UNKNOWN_METHOD');
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).json.error.code).toBe('RATE_LIMITED');
  });

  it('headers X-Zap-Call e X-Zap-Tool: inválidos dão 400 BAD_REQUEST; válidos passam', async () => {
    const s = await limited(60, 600);
    const ext = await countingExtension(s.port, s.bridge.token);
    const bad: Record<string, string>[] = [
      { 'X-Zap-Call': 'com espaço' },
      { 'X-Zap-Call': 'a'.repeat(65) },
      { 'X-Zap-Call': 'sub_linha' },
      { 'X-Zap-Call': '' },
      { 'X-Zap-Tool': 'Read_Messages' },
      { 'X-Zap-Tool': 'read-messages' },
      { 'X-Zap-Tool': 'a'.repeat(41) },
      { 'X-Zap-Call': 'ok-1', 'X-Zap-Tool': 'tool9' },
    ];
    for (const h of bad) {
      const r = await rpc(s.port, s.bridge.token, h, body('list_chats'));
      expect(r.status, JSON.stringify(h)).toBe(400);
      expect(r.json.error.code).toBe('BAD_REQUEST');
    }
    expect(ext.seen).toEqual([]);
    expect((await rpc(s.port, s.bridge.token, call('3f2c9a1e-1b2c-4d5e-8f90-123456789abc', 'draft_reply'), body('list_chats'))).status).toBe(200);
    expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'))).status).toBe(200);
    expect(ext.seen).toHaveLength(2);
  });

  it('RATE_LIMITED vindo da extensão (a trava dela) também sai com 429', async () => {
    const s = await limited(60, 600);
    await countingExtension(s.port, s.bridge.token, () => ({ ok: false, error: { code: 'RATE_LIMITED', message: 'trava da extensão' } }));
    const r = await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect(r.status).toBe(429);
    expect(r.json.error).toEqual({ code: 'RATE_LIMITED', message: 'trava da extensão' });
  });

  it('GET /health nunca é limitado', async () => {
    const s = await limited(8);
    await countingExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    for (let i = 0; i < 5; i++) expect((await httpReq(s.port, { method: 'GET', path: '/health' })).status).toBe(200);
  });
});
