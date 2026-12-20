import { NUMBER_CHECKS_MAX, NUMBER_CHECK_TTL_MS, NUMBER_LOOKUP_DAILY_CAP } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { createNumberChecks, parseNumberChecks } from '../src/numberchecks';
import type { NumberCheck } from '../src/numberchecks';
import numberChecksSource from '../src/numberchecks.ts?raw';
import backgroundSource from '../src/background.ts?raw';
import draftsSource from '../src/drafts.ts?raw';
import logicSource from '../src/logic.ts?raw';
import schedulerSource from '../src/scheduler.ts?raw';
import sendsSource from '../src/sends.ts?raw';

// Dados inventados: números só das faixas reservadas para ficção (Reino Unido +44 7700 900xxx, EUA +1 202-555-01xx).
const T0 = new Date(2026, 2, 12, 15, 30).getTime();
const UK = '+447700900123';
const US = '+12025550123';
const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };

function setup(opts: { checks?: unknown; count?: unknown; failLoad?: boolean; failSave?: boolean; failCountLoad?: boolean; failCountSave?: boolean } = {}) {
  let t = T0;
  let checks: unknown = opts.checks;
  let count: unknown = opts.count;
  const countSaves: unknown[] = [];
  const nc = createNumberChecks({
    store: {
      load: async () => {
        if (opts.failLoad) throw new Error('disco');
        return checks;
      },
      save: (c) => {
        if (opts.failSave) throw new Error('disco');
        checks = JSON.parse(JSON.stringify(c));
      },
    },
    countStore: {
      load: async () => {
        if (opts.failCountLoad) throw new Error('disco');
        return count;
      },
      save: (c) => {
        if (opts.failCountSave) throw new Error('disco');
        count = { ...c };
        countSaves.push({ ...c });
      },
    },
    now: () => t,
  });
  return { nc, advance: (ms: number) => (t += ms), checks: () => checks as NumberCheck[], count: () => count, countSaves };
}

describe('numberchecks: registro das consultas', () => {
  it('record e find: o perfil volta (uma cópia) e só para o mesmo número canônico', async () => {
    const s = setup();
    await s.nc.record(UK, PROFILE);
    expect(s.checks()).toEqual([{ number: UK, profile: PROFILE, at: T0 }]);
    const found = await s.nc.find(UK);
    expect(found).toEqual(PROFILE);
    found!.title = 'mexido';
    expect(await s.nc.find(UK)).toEqual(PROFILE);
    expect(await s.nc.find(US)).toBeUndefined();
    // Só a forma canônica: o mesmo número com separadores não casa.
    expect(await s.nc.find('+44 7700 900123')).toBeUndefined();
    expect(await s.nc.find(undefined as unknown as string)).toBeUndefined();
  });

  it('vale por NUMBER_CHECK_TTL_MS: depois disso, nenhuma consulta', async () => {
    const s = setup();
    await s.nc.record(UK, PROFILE);
    s.advance(NUMBER_CHECK_TTL_MS);
    expect(await s.nc.find(UK)).toEqual(PROFILE);
    s.advance(1);
    expect(await s.nc.find(UK)).toBeUndefined();
  });

  it('uma consulta do futuro (relógio voltou) não vale', async () => {
    const s = setup({ checks: [{ number: UK, profile: PROFILE, at: T0 + 60_000 }] });
    expect(await s.nc.find(UK)).toBeUndefined();
  });

  it('o mesmo número de novo substitui (o perfil novo vale); no máximo NUMBER_CHECKS_MAX, as mais antigas saem', async () => {
    const s = setup();
    await s.nc.record(UK, PROFILE);
    s.advance(1000);
    await s.nc.record(UK, { title: '+44 7700 900123' });
    expect(s.checks()).toEqual([{ number: UK, profile: { title: '+44 7700 900123' }, at: T0 + 1000 }]);
    expect(await s.nc.find(UK)).toEqual({ title: '+44 7700 900123' });
    const many = Array.from({ length: NUMBER_CHECKS_MAX + 2 }, (_, i) => '+4477009001' + String(i).padStart(2, '0'));
    for (const n of many) {
      s.advance(1000);
      await s.nc.record(n, { title: 'Perfil ' + n.slice(-2) });
    }
    expect(s.checks()).toHaveLength(NUMBER_CHECKS_MAX);
    expect(s.checks().map((c) => c.number)).toEqual(many.slice(-NUMBER_CHECKS_MAX));
    expect(await s.nc.find(UK)).toBeUndefined();
    expect(await s.nc.find(many[0]!)).toBeUndefined();
    expect(await s.nc.find(many.at(-1)!)).toEqual({ title: 'Perfil ' + many.at(-1)!.slice(-2) });
  });

  it('record recusa número fora da forma canônica ou perfil inválido (lança, nada guardado)', async () => {
    const s = setup();
    await expect(s.nc.record('+44 7700 900123', PROFILE)).rejects.toThrow();
    await expect(s.nc.record(UK, { title: '' })).rejects.toThrow();
    await expect(s.nc.record(UK, { title: 'X', extra: 1 } as never)).rejects.toThrow();
    expect(s.checks()).toBeUndefined();
  });

  it('valor guardado estragado é descartado (falha fechada: nenhuma consulta)', async () => {
    for (const bad of ['x', 1, { number: UK }, [{ number: UK, profile: PROFILE }], [{ number: UK, profile: { title: '' }, at: T0 }],
      [{ number: '+44 7700 900123', profile: PROFILE, at: T0 }], [{ number: UK, profile: { ...PROFILE, extra: 1 }, at: T0 }],
      [{ number: UK, profile: PROFILE, at: 'agora' }], [null]]) {
      const s = setup({ checks: bad });
      expect(await s.nc.find(UK), JSON.stringify(bad)).toBeUndefined();
    }
    // Uma entrada estragada não leva as boas junto.
    expect(parseNumberChecks([{ number: UK, profile: PROFILE, at: T0 }, { number: US }])).toEqual([{ number: UK, profile: PROFILE, at: T0 }]);
  });

  it('armazenamento ilegível: nenhuma consulta; save que falha: record lança', async () => {
    expect(await setup({ failLoad: true, checks: [{ number: UK, profile: PROFILE, at: T0 }] }).nc.find(UK)).toBeUndefined();
    await expect(setup({ failSave: true }).nc.record(UK, PROFILE)).rejects.toThrow();
  });
});

describe('numberchecks: teto diário de consultas', () => {
  it('conta e guarda antes (count+1) até o teto; no teto recusa com NUMBER_LOOKUP_CAP sem contar', async () => {
    const s = setup();
    for (let i = 1; i <= NUMBER_LOOKUP_DAILY_CAP; i++) {
      expect(await s.nc.takeLookup()).toEqual({ ok: true, value: { count: i, cap: NUMBER_LOOKUP_DAILY_CAP } });
    }
    expect(s.count()).toEqual({ day: '2026-03-12', count: NUMBER_LOOKUP_DAILY_CAP });
    const r = await s.nc.takeLookup();
    expect(r).toMatchObject({ ok: false, error: { code: 'NUMBER_LOOKUP_CAP' } });
    expect(s.countSaves).toHaveLength(NUMBER_LOOKUP_DAILY_CAP);
    expect(await s.nc.lookupsToday()).toEqual({ day: '2026-03-12', count: NUMBER_LOOKUP_DAILY_CAP, cap: NUMBER_LOOKUP_DAILY_CAP });
  });

  it('a contagem de outro dia não vale: zera na virada', async () => {
    const s = setup({ count: { day: '2026-03-11', count: NUMBER_LOOKUP_DAILY_CAP } });
    expect(await s.nc.takeLookup()).toEqual({ ok: true, value: { count: 1, cap: NUMBER_LOOKUP_DAILY_CAP } });
    expect(s.count()).toEqual({ day: '2026-03-12', count: 1 });
  });

  it('contagem estragada conta como teto atingido (e é regravada assim)', async () => {
    for (const bad of ['x', { day: '2026-03-12' }, { day: 'ontem', count: 1 }, { day: '2026-03-12', count: -1 }, { day: '2026-03-12', count: 1.5 }]) {
      const s = setup({ count: bad });
      expect(await s.nc.takeLookup(), JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'NUMBER_LOOKUP_CAP' } });
      expect(s.count()).toEqual({ day: '2026-03-12', count: NUMBER_LOOKUP_DAILY_CAP });
    }
  });

  it('ilegível ou sem conseguir guardar: recusa (nada é consultado)', async () => {
    const unread = setup({ failCountLoad: true });
    expect(await unread.nc.takeLookup()).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(await unread.nc.lookupsToday()).toMatchObject({ count: NUMBER_LOOKUP_DAILY_CAP });
    const unsaved = setup({ failCountSave: true });
    expect(await unsaved.nc.takeLookup()).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('nenhuma mensagem de erro traz o número; o módulo não escreve em console', async () => {
    const s = setup({ count: { day: '2026-03-12', count: NUMBER_LOOKUP_DAILY_CAP } });
    await s.nc.record(UK, PROFILE);
    const r = await s.nc.takeLookup();
    expect(JSON.stringify(r)).not.toMatch(/7700|900123/);
    expect(numberChecksSource).not.toMatch(/console\./);
  });
});

describe('nenhum número em log', () => {
  it('o service worker, as filas e o agendador não escrevem em console (nenhum número, nome nem texto vai para log)', () => {
    for (const src of [backgroundSource, draftsSource, logicSource, schedulerSource, sendsSource, numberChecksSource]) {
      expect(src).not.toMatch(/console\.(log|info|debug|warn|error|trace)/);
    }
  });
});
