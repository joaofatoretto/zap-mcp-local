// As ações contadas pelo limite de ritmo atravessam o reinício da bridge (sessão 0.9): sem isto, cada troca de build zeraria as janelas de
// 1 minuto e de 1 hora, e o limite que protege a conta do usuário deixaria passar mais do que diz. O arquivo só tem instantes (ms), nada do
// WhatsApp. É gravado quando a bridge para (pedido, SIGTERM, Ctrl+C); morta de repente, a contagem se perde, e fica a trava da extensão.
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const RATE_STATE_FILE = 'ratelimit.json';

/** Os instantes guardados, crus (quem usa confere cada um); undefined sem arquivo ou com um ilegível. Nunca lança. */
export function loadRateState(configDir: string): unknown {
  try {
    return (JSON.parse(readFileSync(join(configDir, RATE_STATE_FILE), 'utf8')) as { stamps?: unknown } | null)?.stamps;
  } catch {
    return undefined;
  }
}

/** Grava de uma vez (temporário e rename), modo 600. false se não deu: a bridge para do mesmo jeito. */
export function saveRateState(configDir: string, stamps: readonly number[]): boolean {
  const path = join(configDir, RATE_STATE_FILE);
  const tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify({ stamps }) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(tmp, path);
    return true;
  } catch {
    rmSync(tmp, { force: true });
    return false;
  }
}
