// Utilidades só para Node (bridge e mcp). Não importar na extensão.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  BRIDGE_RATE_MAX_PER_HOUR, BRIDGE_RATE_MAX_PER_MINUTE, BRIDGE_RATE_PER_HOUR, BRIDGE_RATE_PER_MINUTE, DEFAULT_PORT, MIN_RATE_LIMIT,
} from './index';
import type { RateLimits } from './index';

export function resolveConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.ZAP_CONFIG_DIR || join(homedir(), '.config', 'zap');
}

export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.ZAP_PORT;
  if (!raw) return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error('ZAP_PORT inválida: ' + raw);
  return n;
}

function parseRate(env: NodeJS.ProcessEnv, name: string, fallback: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw.trim());
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < MIN_RATE_LIMIT || n > max) {
    // Diz o porquê do lado que passou: abaixo do mínimo, o maior fluxo de uma tool não cabe; acima do máximo, sobra pouca folga.
    const why = /^\d+$/.test(raw.trim()) && n < MIN_RATE_LIMIT
      ? '; menos que ' + MIN_RATE_LIMIT + ' não cabe o maior fluxo de uma tool (o draft_reply ou o aceite do painel com a remarcação da conversa)'
      : /^\d+$/.test(raw.trim()) && n > max
        ? '; mais que isso deixaria pouca folga para a trava da extensão'
        : '';
    throw new Error(name + ' inválida: ' + JSON.stringify(raw) + ' (use um número inteiro de ações de ' + MIN_RATE_LIMIT + ' a ' + max + why + ')');
  }
  return n;
}

/**
 * Limites de ritmo da bridge: ZAP_RATE_PER_MINUTE (de MIN_RATE_LIMIT a BRIDGE_RATE_MAX_PER_MINUTE) e ZAP_RATE_PER_HOUR (de
 * MIN_RATE_LIMIT a BRIDGE_RATE_MAX_PER_HOUR), a metade da trava da extensão, que não conhece fluxos. Valor inválido lança erro.
 */
export function resolveRateLimits(env: NodeJS.ProcessEnv = process.env): RateLimits {
  return {
    perMinute: parseRate(env, 'ZAP_RATE_PER_MINUTE', BRIDGE_RATE_PER_MINUTE, BRIDGE_RATE_MAX_PER_MINUTE),
    perHour: parseRate(env, 'ZAP_RATE_PER_HOUR', BRIDGE_RATE_PER_HOUR, BRIDGE_RATE_MAX_PER_HOUR),
  };
}

export function tokenPath(configDir: string): string {
  return join(configDir, 'token');
}

/** Lê o token; null se o arquivo não existe ou está vazio. */
export function readToken(configDir: string): string | null {
  try {
    const t = readFileSync(tokenPath(configDir), 'utf8').trim();
    return t.length > 0 ? t : null;
  } catch {
    return null;
  }
}

/** Devolve o token existente ou cria um novo (32 bytes hex, modo 600). */
export function ensureToken(configDir: string): string {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  chmodSync(configDir, 0o700);
  const existing = readToken(configDir);
  if (existing) {
    chmodSync(tokenPath(configDir), 0o600);
    return existing;
  }
  const token = randomBytes(32).toString('hex');
  writeFileSync(tokenPath(configDir), token + '\n', { mode: 0o600 });
  chmodSync(tokenPath(configDir), 0o600);
  return token;
}
