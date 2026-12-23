import { ErrorCode, NUMBER_CHECKS_MAX, NUMBER_CHECK_TTL_MS, NUMBER_LOOKUP_DAILY_CAP, e164Schema, numberProfileSchema } from '@zap/shared';
import type { NumberProfile, ProtocolError } from '@zap/shared';
import { localDay } from './sends';

/**
 * Consultas de número (sessão 4.3), no service worker: o registro das consultas (lookup_number) que ele mesmo viu darem certo e a
 * contagem de consultas do dia. O propose_draft com newNumber só passa com uma consulta recente desse número e leva o perfil dela
 * (nunca um perfil vindo do Claude). As consultas ficam no chrome.storage.session (só memória: somem quando o Chrome fecha; valem
 * NUMBER_CHECK_TTL_MS, no máximo NUMBER_CHECKS_MAX); a contagem do dia (só a data e um número) no chrome.storage.local, contada
 * antes de a consulta ir à aba: consultar números em massa (quem tem WhatsApp e com que nome) também é abuso.
 * O número e o perfil são dados do usuário e de terceiros: nada daqui vai para console nem para mensagem de erro. Módulo puro: o
 * armazenamento e o relógio são injetados, para testar sem o Chrome.
 */

/** Chave do chrome.storage.session com as consultas guardadas: [{number, profile, at}]. */
export const NUMBER_CHECKS_KEY = 'numberChecks';
/** Chave do chrome.storage.local com a contagem de consultas do dia: {day: 'AAAA-MM-DD' (data local), count}. */
export const NUMBER_LOOKUP_COUNT_KEY = 'numberLookupCount';

export interface NumberCheck {
  /** O número consultado, na forma canônica (e164Schema). */
  number: string;
  /** O que o WhatsApp mostrou para ele (texto de terceiros). */
  profile: NumberProfile;
  /** Quando a consulta deu certo. */
  at: number;
}

export interface NumberCheckStore {
  load(): Promise<unknown>;
  save(checks: NumberCheck[]): Promise<void> | void;
}
export interface LookupCountStore {
  load(): Promise<unknown>;
  save(count: { day: string; count: number }): Promise<void> | void;
}

export type NumberOutcome<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

export interface NumberChecks {
  /**
   * Conta uma consulta no teto do dia, antes de ela ir à aba (a contagem é guardada antes). No teto, contagem ilegível ou que não
   * dá para guardar: recusa (nada é consultado).
   */
  takeLookup(): Promise<NumberOutcome<{ count: number; cap: number }>>;
  /** Guarda uma consulta que deu certo (a mesma consulta de novo substitui a anterior; as mais antigas saem). */
  record(number: string, profile: NumberProfile): Promise<void>;
  /** O perfil de uma consulta desse número feita há no máximo NUMBER_CHECK_TTL_MS, ou undefined. */
  find(number: string): Promise<NumberProfile | undefined>;
  /** Sessão 4.10: as consultas ainda válidas, para atravessar uma recarga da extensão (queuekeeper.ts). */
  snapshot(): Promise<NumberCheck[]>;
  /** Sessão 4.10: põe de volta as consultas de antes da recarga, com a hora de cada uma (a validade não recomeça). */
  adopt(raw: unknown): Promise<void>;
  /** As consultas de hoje e o teto (só números). */
  lookupsToday(): Promise<{ day: string; count: number; cap: number }>;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Uma consulta guardada que não confere (versão antiga, estragada) é descartada: falha fechada, sem consulta. */
function parseCheck(raw: unknown): NumberCheck | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const number = e164Schema.safeParse(r.number);
  const profile = numberProfileSchema.safeParse(r.profile);
  if (!number.success || !profile.success || typeof r.at !== 'number' || !Number.isFinite(r.at)) return null;
  return { number: number.data, profile: profile.data, at: r.at };
}

/** As consultas como ficam no storage: só as válidas (um valor que não é lista não vale nada). */
export function parseNumberChecks(raw: unknown): NumberCheck[] {
  return Array.isArray(raw) ? raw.map(parseCheck).filter((c): c is NumberCheck => c !== null) : [];
}

export function createNumberChecks(opts: { store: NumberCheckStore; countStore: LookupCountStore; now?: () => number }): NumberChecks {
  const now = opts.now ?? Date.now;
  // Uma operação por vez: a contagem e o registro não se cruzam.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn);
    chain = run.catch(() => {});
    return run;
  };
  const fresh = (c: NumberCheck, t: number): boolean => c.at <= t && t - c.at <= NUMBER_CHECK_TTL_MS;

  async function loadChecks(): Promise<NumberCheck[]> {
    try {
      return parseNumberChecks(await opts.store.load());
    } catch {
      // Armazenamento indisponível: nenhuma consulta (o propose_draft com newNumber recusa).
      return [];
    }
  }

  /**
   * A contagem de hoje. ok false: não deu para ler (recusa). Um valor estragado conta como teto atingido hoje (falha fechada) e é
   * regravado assim, para a virada do dia zerar (como a contagem de envios).
   */
  async function readCount(t: number): Promise<{ ok: true; day: string; count: number } | { ok: false }> {
    const today = localDay(t);
    let raw: unknown;
    try {
      raw = await opts.countStore.load();
    } catch {
      return { ok: false };
    }
    if (raw === undefined || raw === null) return { ok: true, day: today, count: 0 };
    const r = raw as { day?: unknown; count?: unknown };
    if (typeof r !== 'object' || typeof r.day !== 'string' || !DAY_RE.test(r.day) || typeof r.count !== 'number' || !Number.isInteger(r.count) || r.count < 0) {
      try {
        await opts.countStore.save({ day: today, count: NUMBER_LOOKUP_DAILY_CAP });
      } catch {
        // Fica estragado: continua contando como teto atingido.
      }
      return { ok: true, day: today, count: NUMBER_LOOKUP_DAILY_CAP };
    }
    return { ok: true, day: today, count: r.day === today ? r.count : 0 };
  }

  return {
    takeLookup: () => serial(async () => {
      const t = now();
      const c = await readCount(t);
      if (!c.ok) {
        return { ok: false, error: { code: ErrorCode.INTERNAL, message: 'Não deu para ler a contagem de consultas de número de hoje: nada foi consultado.' } };
      }
      if (c.count >= NUMBER_LOOKUP_DAILY_CAP) {
        return {
          ok: false,
          error: {
            code: ErrorCode.NUMBER_LOOKUP_CAP,
            message: 'O teto de ' + NUMBER_LOOKUP_DAILY_CAP + ' consultas de número por dia foi atingido: nada foi consultado. Tente amanhã.',
          },
        };
      }
      try {
        // Conta antes de ir à aba: uma consulta que falha no meio também conta.
        await opts.countStore.save({ day: c.day, count: c.count + 1 });
      } catch {
        return { ok: false, error: { code: ErrorCode.INTERNAL, message: 'Não deu para guardar a contagem de consultas de número de hoje: nada foi consultado.' } };
      }
      return { ok: true, value: { count: c.count + 1, cap: NUMBER_LOOKUP_DAILY_CAP } };
    }),

    record: (number, profile) => serial(async () => {
      const n = e164Schema.parse(number);
      const p = numberProfileSchema.parse(profile);
      const t = now();
      const kept = (await loadChecks()).filter((c) => c.number !== n && fresh(c, t));
      const next = [...kept, { number: n, profile: { ...p }, at: t }].slice(-NUMBER_CHECKS_MAX);
      await opts.store.save(next);
    }),

    find: (number) => serial(async () => {
      if (!e164Schema.safeParse(number).success) return undefined;
      const t = now();
      const hit = (await loadChecks()).filter((c) => c.number === number && fresh(c, t)).at(-1);
      return hit ? { ...hit.profile } : undefined;
    }),

    snapshot: () => serial(async () => {
      const t = now();
      return (await loadChecks()).filter((c) => fresh(c, t));
    }),

    adopt: (raw) => serial(async () => {
      const t = now();
      const have = (await loadChecks()).filter((c) => fresh(c, t));
      const back = parseNumberChecks(raw).filter((c) => fresh(c, t) && !have.some((h) => h.number === c.number));
      if (back.length > 0) await opts.store.save([...back, ...have].slice(-NUMBER_CHECKS_MAX));
    }),

    lookupsToday: () => serial(async () => {
      const t = now();
      const c = await readCount(t);
      return { day: localDay(t), count: c.ok ? c.count : NUMBER_LOOKUP_DAILY_CAP, cap: NUMBER_LOOKUP_DAILY_CAP };
    }),
  };
}
