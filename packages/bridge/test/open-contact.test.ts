import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../src/index';
import { countingExtension, rpc, startBridge } from './helpers';

// Sessão 4.2: o open_contact pelo /rpc é uma ação como as outras (conta no limite de ritmo) e sai na auditoria com o nome pedido
// como conversa, sem conteúdo. Nomes inventados.
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });

async function start(perMinute: number) {
  const c = { t: Date.UTC(2026, 11, 19, 10, 0, 0) };
  const logs: string[] = [];
  const s = await startBridge({ rateLimit: { perMinute, perHour: 600 }, clock: () => c.t, logger: (m) => logs.push(m) });
  bridge = s.bridge;
  const lines = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { ...s, clock: c, logs, lines };
}

describe('open_contact na bridge', () => {
  it('conta no limite de ritmo: com o limite cheio, 429 e nada vai para a extensão; o log não traz o nome', async () => {
    // Sem X-Zap-Tool, cada começo reserva FLOW_RESERVE (8, sessão 2.5): com o limite 8, o segundo já não cabe.
    const s = await start(8);
    const ext = await countingExtension(s.port, s.bridge.token, () => ({ ok: true, result: { name: 'Bruno Teste', opened: true } }));
    const first = await rpc(s.port, s.bridge.token, {}, body('open_contact', { name: 'Bruno Teste' }));
    expect(first.status).toBe(200);
    expect(first.json).toMatchObject({ ok: true, result: { name: 'Bruno Teste', opened: true } });
    const second = await rpc(s.port, s.bridge.token, {}, body('open_contact', { name: 'Bruno Teste' }));
    expect(second.status).toBe(429);
    expect(second.json.error.code).toBe('RATE_LIMITED');
    expect(ext.seen).toEqual(['open_contact']);
    expect(s.logs).toContain('limite de ritmo: open_contact recusado (minuto)');
    expect(s.logs.join('\n')).not.toContain('Bruno');
  });

  it('auditoria: método open_contact, chat = o nome pedido, opened no resultado; num erro, só o código', async () => {
    const s = await start(60);
    await countingExtension(s.port, s.bridge.token, (m) =>
      m.params?.name === 'Bruno Teste'
        ? { ok: true, result: { name: 'Bruno Teste', opened: true, tabHidden: true } }
        : { ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: 'mensagem-de-erro-secreta' } });
    await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'accept_draft' }, body('open_contact', { name: 'Bruno Teste' }));
    s.clock.t += 1_000;
    await rpc(s.port, s.bridge.token, {}, body('open_contact', { name: 'Ana Exemplo' }));
    const [ok, failed] = s.lines();
    expect(ok).toMatchObject({ method: 'open_contact', tool: 'accept_draft', chat: 'Bruno Teste', result: 'ok', outcome: { opened: true, tabHidden: true } });
    expect(failed).toMatchObject({ method: 'open_contact', chat: 'Ana Exemplo', result: 'CONTACT_AMBIGUOUS' });
    expect(failed.outcome).toBeUndefined();
    expect(readFileSync(s.bridge.auditPath, 'utf8')).not.toContain('mensagem-de-erro-secreta');
  });
});
