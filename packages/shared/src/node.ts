// Utilidades só para Node (bridge e mcp). Não importar na extensão.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PORT } from './index';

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
