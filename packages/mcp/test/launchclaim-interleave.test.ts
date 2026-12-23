import { mkdtempSync, readFileSync, readdirSync as realReaddir, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_CLAIM_FILE, claimLaunch } from '../src/launchclaim';

// Outro processo mexendo na pasta em momentos exatos da reserva (sessão 0.7): o que ele faz roda logo antes da enésima listagem.
const hooks = vi.hoisted(() => ({ before: new Map<number, () => void>(), n: 0 }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    readdirSync: ((...a: Parameters<typeof fs.readdirSync>) => {
      const action = hooks.before.get(++hooks.n);
      if (action) {
        const n = hooks.n;
        action();
        hooks.n = n;
      }
      return fs.readdirSync(...a);
    }) as typeof fs.readdirSync,
  };
});
afterEach(() => hooks.before.clear());

const COOL = 60_000;
const NOW = 1_000_000_000_000;
function setup(before: Record<number, (dir: string) => void>, old = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'zap-lock-'));
  if (old) writeFileSync(join(dir, LAUNCH_CLAIM_FILE), String(NOW - 2 * COOL));
  hooks.n = 0;
  for (const [n, f] of Object.entries(before)) hooks.before.set(Number(n), () => f(dir));
  return dir;
}

describe('reserva: outro processo no meio', () => {
  it('a nossa sumiu antes da conferência (a faxina de outro, que já soltou a dele): não ganha sem arquivo; reserva de novo', () => {
    const dir = setup({ 2: (d) => unlinkSync(join(d, LAUNCH_CLAIM_FILE)) });
    expect(claimLaunch(dir, NOW, COOL)).toEqual({ ok: true });
    expect(realReaddir(dir)).toEqual([LAUNCH_CLAIM_FILE]);
    expect(claimLaunch(dir, NOW + 5, COOL)).toMatchObject({ ok: false, fresh: true });
  });
  it('outra reserva recente, de geração menor ou maior, aparece antes da conferência: desiste da nossa', () => {
    for (const other of ['.1', '.7']) {
      const dir = setup({ 2: (d) => writeFileSync(join(d, LAUNCH_CLAIM_FILE + other), String(NOW)) }, other === '.7');
      if (other === '.1') writeFileSync(join(dir, LAUNCH_CLAIM_FILE + '.4'), String(NOW - 2 * COOL));
      expect(claimLaunch(dir, NOW, COOL), other).toMatchObject({ ok: false, fresh: true });
      const fresh = realReaddir(dir).filter((f) => Number(readFileSync(join(dir, f), 'utf8')) === NOW);
      expect(fresh).toEqual([LAUNCH_CLAIM_FILE + other]);
    }
  });
});
