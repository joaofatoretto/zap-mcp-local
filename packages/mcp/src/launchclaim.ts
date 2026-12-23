// Reservas entre processos, na pasta de configuração do Zap (a do token): cada sessão do Claude Code tem o seu MCP, e o pnpm chrome é
// outro processo. Quem vai abrir o Chrome do Zap (sessão 0.6, open-whatsapp.lock) ou subir a bridge (sessão 0.7, bridge-start.lock)
// reserva antes, com a hora; enquanto a reserva for recente (menos que o intervalo), ninguém faz de novo.
//
// Só um ganha (sessão 0.7). Cada reserva é um arquivo com nome só dela (open-whatsapp.lock.<hora>.<aleatório>), que nunca se repete: quem
// quer reservar olha a pasta, cria a sua e olha de novo; se há outra recente, tira a sua e recomeça depois de uma espera curta. Enquanto é
// recente, uma reserva só é apagada pelo dono. Por isso dois nunca ganham: o que criou por último olhou a pasta com as duas lá, e viu a
// outra (a não ser que o dono já a tivesse soltado). E sempre há um: quem desiste viu a reserva de alguém que segue na disputa.
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export const LAUNCH_CLAIM_FILE = 'open-whatsapp.lock';
/** Reserva de quem está subindo (ou reiniciando) a bridge (bridgeup.ts). */
export const BRIDGE_CLAIM_FILE = 'bridge-start.lock';
/** Uma reserva com hora mais de 1 min no futuro (relógio mudou, lixo) não vale: conta como velha. */
const FUTURE_SLACK_MS = 60_000;
/** Voltas até desistir (cada volta perdida quer dizer que outro reservou no mesmo instante). */
const MAX_ATTEMPTS = 50;

export type LaunchClaim =
  /** A reserva é nossa: pode abrir. */
  | { ok: true }
  /** Outro (ou nós mesmos) reservou há sinceMs: não abra. */
  | { ok: false; fresh: true; sinceMs: number }
  /** Não deu para criar nem conferir a reserva (erro do sistema de arquivos): não abra. */
  | { ok: false; fresh: false; message: string };

interface Claim {
  path: string;
  time: number;
}

const codeOf = (err: unknown): string => String((err as { code?: unknown } | null)?.code ?? 'erro');

/** As reservas na pasta, da mais nova para a mais velha. Lança se a pasta não puder ser lida. */
function list(configDir: string, file: string): Claim[] {
  const out: Claim[] = [];
  for (const name of readdirSync(configDir)) {
    const path = join(configDir, name);
    if (name === file) {
      // O arquivo único das versões anteriores à sessão 0.7: a hora está dentro dele.
      const time = legacyTime(path);
      if (time !== null) out.push({ path, time });
    } else if (name.startsWith(file + '.')) {
      const m = /^(\d{1,16})\.[0-9a-f]{16}$/.exec(name.slice(file.length + 1));
      if (m) out.push({ path, time: Number(m[1]) });
    }
  }
  return out.sort((a, b) => b.time - a.time);
}

/** A hora escrita no arquivo; sem número legível, a mtime. null se o arquivo sumiu. */
function legacyTime(path: string): number | null {
  try {
    const raw = readFileSync(path, 'utf8').trim();
    return /^\d{1,16}$/.test(raw) ? Number(raw) : statSync(path).mtimeMs;
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return null;
    throw err;
  }
}

function isFresh(time: number, nowMs: number, cooldownMs: number): boolean {
  return time <= nowMs + FUTURE_SLACK_MS && nowMs - time < cooldownMs;
}

function remove(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Cria a nossa reserva (arquivo vazio, modo 600; a hora vai no nome). */
function create(configDir: string, file: string, nowMs: number): Claim {
  const time = Math.max(0, Math.round(nowMs));
  const path = join(configDir, file + '.' + time + '.' + randomBytes(8).toString('hex'));
  closeSync(openSync(path, 'wx', 0o600));
  return { path, time };
}

/** As reservas que este processo ganhou e não soltou, pela pasta, o nome e a hora: só elas o releaseLaunch apaga. */
const held = new Map<string, string>();
const heldKey = (configDir: string, file: string, time: number): string => join(configDir, file) + '|' + Math.max(0, Math.round(time));

/** Espera sem devolver o controle (a reserva é síncrona, e a espera é de poucos ms). */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Tenta reservar (veja o topo do arquivo). Nunca lança. */
export function claimLaunch(configDir: string, nowMs: number, cooldownMs: number, file: string = LAUNCH_CLAIM_FILE): LaunchClaim {
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    return { ok: false, fresh: false, message: 'não deu para criar a pasta de configuração do Zap (' + codeOf(err) + ')' };
  }
  let mine: Claim | undefined;
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const taken = list(configDir, file).find((c) => isFresh(c.time, nowMs, cooldownMs));
      if (taken) return { ok: false, fresh: true, sinceMs: Math.max(0, nowMs - taken.time) };
      mine = create(configDir, file, nowMs);
      const own = mine.path;
      const others = list(configDir, file).filter((c) => c.path !== own);
      if (!others.some((c) => isFresh(c.time, nowMs, cooldownMs))) {
        for (const old of others) remove(old.path);
        held.set(heldKey(configDir, file, nowMs), own);
        return { ok: true };
      }
      remove(own);
      mine = undefined;
      pause(1 + Math.random() * Math.min(50, 4 * (attempt + 1)));
    }
  } catch (err) {
    if (mine) remove(mine.path);
    return { ok: false, fresh: false, message: 'não deu para criar ou ler a reserva (' + codeOf(err) + ')' };
  }
  return { ok: false, fresh: false, message: 'disputa pela reserva' };
}

/**
 * Solta a reserva que este processo fez em claimedAtMs (depois de uma abertura que respondeu pronta, por exemplo), para ninguém precisar
 * esperar o intervalo. Nunca lança nem apaga a de outro; true se soltou.
 */
export function releaseLaunch(configDir: string, claimedAtMs: number, file: string = LAUNCH_CLAIM_FILE): boolean {
  const key = heldKey(configDir, file, claimedAtMs);
  const path = held.get(key);
  held.delete(key);
  return path !== undefined && remove(path);
}

/** Só olha a reserva, sem criar: os ms desde ela se for recente, ou null (sem reserva, velha ou ilegível). Nunca lança. */
export function freshClaimSince(configDir: string, nowMs: number, cooldownMs: number, file: string = LAUNCH_CLAIM_FILE): number | null {
  try {
    const fresh = list(configDir, file).find((c) => isFresh(c.time, nowMs, cooldownMs));
    return fresh ? Math.max(0, nowMs - fresh.time) : null;
  } catch {
    return null;
  }
}

/** Grava a reserva sem conferir (pnpm chrome --force). Nunca lança; false se falhou. */
export function forceClaim(configDir: string, nowMs: number, file: string = LAUNCH_CLAIM_FILE): boolean {
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    create(configDir, file, nowMs);
    return true;
  } catch {
    return false;
  }
}
