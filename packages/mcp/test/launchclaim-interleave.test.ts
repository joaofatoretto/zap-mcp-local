import { mkdtempSync, readdirSync as realReaddir, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_CLAIM_FILE, claimLaunch, releaseLaunch } from '../src/launchclaim';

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
const other = (d: string, time = NOW) => join(d, LAUNCH_CLAIM_FILE + '.' + time + '.' + 'c'.repeat(16));
/** before: o que o outro processo faz antes da enésima listagem (1: antes de olhar; 2: depois de a nossa ser criada; 3: ao recomeçar). */
function setup(before: Record<number, (dir: string) => void>): string {
  const dir = mkdtempSync(join(tmpdir(), 'zap-lock-'));
  hooks.n = 0;
  for (const [n, f] of Object.entries(before)) hooks.before.set(Number(n), () => f(dir));
  return dir;
}

describe('reserva: outro processo no meio', () => {
  it('outro reserva entre a nossa olhada e a nossa reserva, e fica: desistimos, e a dele continua', () => {
    const dir = setup({ 2: (d) => writeFileSync(other(d), '') });
    expect(claimLaunch(dir, NOW, COOL)).toMatchObject({ ok: false, fresh: true });
    expect(realReaddir(dir).map((f) => join(dir, f))).toEqual([other(dir)]);
  });
  it('outro reserva e também desiste (viu a nossa): recomeçamos e ganhamos', () => {
    const dir = setup({ 2: (d) => writeFileSync(other(d), ''), 3: (d) => unlinkSync(other(d)) });
    expect(claimLaunch(dir, NOW, COOL)).toEqual({ ok: true });
    expect(realReaddir(dir)).toHaveLength(1);
    expect(claimLaunch(dir, NOW + 5, COOL)).toMatchObject({ ok: false, fresh: true });
  });
  it('a faxina só leva as velhas, e a soltura só a nossa', () => {
    const dir = setup({});
    writeFileSync(other(dir, NOW - 2 * COOL), '');
    expect(claimLaunch(dir, NOW, COOL)).toEqual({ ok: true });
    expect(realReaddir(dir)).toHaveLength(1);
    // A de outro processo, com a mesma hora: não é nossa.
    writeFileSync(other(dir), '');
    expect(releaseLaunch(dir, NOW)).toBe(true);
    expect(releaseLaunch(dir, NOW)).toBe(false);
    expect(realReaddir(dir).map((f) => join(dir, f))).toEqual([other(dir)]);
  });
  it('reservas de dois módulos (dois processos) passo a passo, em toda ordem possível: nunca dois ganham', async () => {
    // O segundo roda inteiro num ponto da primeira: antes da primeira olhada, depois de ela criar a dela, ou ao recomeçar.
    vi.resetModules();
    const second = await import('../src/launchclaim');
    for (const old of [false, true]) for (const at of [1, 2, 3]) {
      let theirs: { ok: boolean } | undefined;
      const dir = setup({ [at]: (d) => (theirs = second.claimLaunch(d, NOW, COOL)) });
      if (old) writeFileSync(other(dir, NOW - 2 * COOL), '');
      const ours = claimLaunch(dir, NOW, COOL);
      expect([ours.ok, theirs?.ok ?? false].filter(Boolean), at + ' ' + old).toHaveLength(1);
    }
  });
});
