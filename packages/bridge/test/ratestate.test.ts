import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridge } from '../src/index';
import type { Bridge } from '../src/index';
import { RATE_STATE_FILE, loadRateState, saveRateState } from '../src/ratestate';
import { EXT_ID, countingExtension, rpc, startBridge } from './helpers';

// Sessão 0.9: a contagem do limite de ritmo atravessa o reinício da bridge.
const open: Bridge[] = [];
afterEach(async () => {
  for (const b of open.splice(0)) await b.close();
});
const body = JSON.stringify({ method: 'list_chats' });

describe('contagem do limite de ritmo no reinício', () => {
  it('as ações de antes continuam contando; vencidas, não; o arquivo é 600 e só tem instantes', async () => {
    const c = { t: 1_000_000_000 };
    const o = { rateLimit: { perMinute: 8 }, clock: () => c.t };
    const a = await startBridge(o);
    await countingExtension(a.port, a.bridge.token);
    expect((await rpc(a.port, a.bridge.token, {}, body)).status).toBe(200);
    await a.bridge.close();
    const path = join(a.dir, RATE_STATE_FILE);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ stamps: [c.t] });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readdirSync(a.dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);

    c.t += 10_000;
    const b = await startBridge({ ...o, configDir: a.dir });
    await countingExtension(b.port, b.bridge.token);
    const refused = await rpc(b.port, b.bridge.token, {}, body);
    expect(refused.status).toBe(429);
    expect(refused.headers['retry-after']).toBe('50');
    await b.bridge.close();

    c.t += 51_000;
    const d = await startBridge({ ...o, configDir: a.dir });
    open.push(d.bridge);
    await countingExtension(d.port, d.bridge.token);
    expect((await rpc(d.port, d.bridge.token, {}, body)).status).toBe(200);
  });

  it('arquivo estragado, ou com instantes no futuro: sobe e não prende vaga', async () => {
    for (const raw of ['{', 'null', '{"stamps":"x"}', JSON.stringify({ stamps: Array(50).fill(Date.now() + 3_000_000) })]) {
      const dir = mkdtempSync(join(tmpdir(), 'zap-test-'));
      writeFileSync(join(dir, RATE_STATE_FILE), raw);
      const s = await startBridge({ configDir: dir });
      open.push(s.bridge);
      await countingExtension(s.port, s.bridge.token);
      expect((await rpc(s.port, s.bridge.token, {}, body)).status, raw).toBe(200);
    }
  });

  it('uma bridge que nunca ouviu (porta em uso) não mexe na contagem da que está no ar; sem pasta, guardar falha sem lançar', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zap-test-'));
    saveRateState(dir, [1, 2]);
    await createBridge({ port: 0, configDir: dir, extensionId: EXT_ID }).close().catch(() => {});
    expect(loadRateState(dir)).toEqual([1, 2]);
    expect(saveRateState(join(dir, 'nao-existe'), [1])).toBe(false);
  });
});
