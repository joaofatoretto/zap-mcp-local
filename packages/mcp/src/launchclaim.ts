// Reserva de abertura do Chrome do Zap (sessão 0.6), compartilhada entre processos: cada sessão do Claude Code tem o seu MCP, e o
// pnpm chrome é outro processo. Quem vai abrir o Chrome do Zap cria antes, de forma atômica, o arquivo open-whatsapp.lock na pasta de
// configuração do Zap (a mesma do token), com a hora da reserva; enquanto ela for recente (menos que o intervalo), ninguém abre de novo.
// Este arquivo só usa node:* e sintaxe que o Node 24 roda direto (o scripts/zap-chrome.mjs o importa sem build).
import { randomBytes } from 'node:crypto';
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';

export const LAUNCH_CLAIM_FILE = 'open-whatsapp.lock';
/** Uma reserva com hora mais de 1 min no futuro (relógio mudou, lixo) não vale: conta como velha. */
const FUTURE_SLACK_MS = 60_000;

export type LaunchClaim =
  /** A reserva é nossa: pode abrir. */
  | { ok: true }
  /** Outro (ou nós mesmos) abriu há sinceMs: não abra. */
  | { ok: false; fresh: true; sinceMs: number }
  /** Não deu para criar nem conferir a reserva (erro do sistema de arquivos): não abra. */
  | { ok: false; fresh: false; message: string };

export function launchClaimPath(configDir: string): string {
  return join(configDir, LAUNCH_CLAIM_FILE);
}

const codeOf = (err: unknown): string => String((err as { code?: unknown } | null)?.code ?? 'erro');

/** Hora da reserva num arquivo: o número escrito nele; sem número legível (lixo, ou ainda vazio), a mtime. null se o arquivo sumiu. */
function claimTime(path: string): number | null {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8').trim();
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return null;
    throw err;
  }
  if (/^\d{1,16}$/.test(raw)) return Number(raw);
  try {
    return statSync(path).mtimeMs;
  } catch (err) {
    if (codeOf(err) === 'ENOENT') return null;
    throw err;
  }
}

function isFresh(time: number, nowMs: number, cooldownMs: number): boolean {
  return time <= nowMs + FUTURE_SLACK_MS && nowMs - time < cooldownMs;
}

/** Cria o arquivo só se ele não existe (wx), modo 600, com a hora. Lança EEXIST se já existe. */
function create(path: string, nowMs: number): void {
  const fd = openSync(path, 'wx', 0o600);
  try {
    writeSync(fd, String(Math.round(nowMs)) + '\n');
  } finally {
    closeSync(fd);
  }
}

/**
 * Tenta reservar a abertura. Nunca lança. Só um processo ganha: a criação é atômica (wx); uma reserva velha é tomada por rename
 * (só um rename ganha; quem perde vê ENOENT e tenta criar de novo), e se o arquivo renomeado na verdade era novo (alguém reservou
 * no meio), ele volta ao lugar (link) e a reserva conta como recente.
 */
export function claimLaunch(configDir: string, nowMs: number, cooldownMs: number): LaunchClaim {
  const path = launchClaimPath(configDir);
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    return { ok: false, fresh: false, message: 'não deu para criar a pasta de configuração do Zap (' + codeOf(err) + ')' };
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      create(path, nowMs);
      return { ok: true };
    } catch (err) {
      if (codeOf(err) !== 'EEXIST') return { ok: false, fresh: false, message: 'não deu para criar a reserva de abertura (' + codeOf(err) + ')' };
    }
    let time: number | null;
    try {
      time = claimTime(path);
    } catch (err) {
      return { ok: false, fresh: false, message: 'não deu para ler a reserva de abertura (' + codeOf(err) + ')' };
    }
    if (time === null) continue; // sumiu entre a criação e a leitura: tenta de novo
    if (isFresh(time, nowMs, cooldownMs)) return { ok: false, fresh: true, sinceMs: Math.max(0, nowMs - time) };
    // Velha: toma de forma atômica. Limite conhecido: entre o rename e o link de volta (quando a "velha" já era uma nova) o arquivo
    // some por um instante, e um terceiro processo que reserve nesse instante não a veria (três chamadas no mesmo milissegundo).
    const tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex');
    try {
      renameSync(path, tmp);
    } catch (err) {
      if (codeOf(err) === 'ENOENT') continue; // outro tomou antes
      return { ok: false, fresh: false, message: 'não deu para trocar a reserva velha (' + codeOf(err) + ')' };
    }
    try {
      const taken = claimTime(tmp);
      if (taken !== null && isFresh(taken, nowMs, cooldownMs)) {
        // Pegamos uma reserva nova (alguém reservou entre a leitura e o rename): devolve ao lugar.
        try {
          linkSync(tmp, path);
        } catch (err) {
          // EEXIST: já há outra no lugar, também nova.
          if (codeOf(err) !== 'EEXIST') return { ok: false, fresh: false, message: 'não deu para devolver a reserva (' + codeOf(err) + ')' };
        }
        return { ok: false, fresh: true, sinceMs: Math.max(0, nowMs - taken) };
      }
    } catch (err) {
      return { ok: false, fresh: false, message: 'não deu para ler a reserva tomada (' + codeOf(err) + ')' };
    } finally {
      try {
        unlinkSync(tmp);
      } catch {
        // Uma cópia temporária esquecida não atrapalha: só o arquivo da reserva conta.
      }
    }
  }
  return { ok: false, fresh: false, message: 'disputa pela reserva de abertura' };
}

/**
 * Solta a reserva depois de uma abertura que respondeu pronta (o WhatsApp já responde ao ping, então ninguém abre outra), para o
 * usuário poder fechar a janela e o Claude reabrir sem esperar o intervalo. Só solta se a reserva ainda é a nossa (a hora que
 * gravamos): ela sai do lugar por rename e, se for de outro, volta por link. Nunca lança; true se soltou.
 * Limite conhecido, como na tomada de uma reserva velha: entre o rename e o link de volta o arquivo some por um instante; um terceiro
 * processo que reserve bem nesse instante abriria sem ver a reserva do outro (três chamadas no mesmo milissegundo).
 */
export function releaseLaunch(configDir: string, claimedAtMs: number): boolean {
  const path = launchClaimPath(configDir);
  const tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex');
  try {
    renameSync(path, tmp);
  } catch {
    return false;
  }
  let ours = false;
  try {
    ours = readFileSync(tmp, 'utf8').trim() === String(Math.round(claimedAtMs));
  } catch {
    ours = false;
  }
  if (!ours) {
    try {
      linkSync(tmp, path);
    } catch {
      // EEXIST: já há outra reserva no lugar.
    }
  }
  try {
    unlinkSync(tmp);
  } catch {
    // nada a limpar
  }
  return ours;
}

/** Só olha a reserva, sem criar: os ms desde ela se for recente, ou null (sem reserva, velha ou ilegível). Nunca lança. */
export function freshClaimSince(configDir: string, nowMs: number, cooldownMs: number): number | null {
  try {
    const time = claimTime(launchClaimPath(configDir));
    return time !== null && isFresh(time, nowMs, cooldownMs) ? Math.max(0, nowMs - time) : null;
  } catch {
    return null;
  }
}

/** Grava a reserva sem conferir (pnpm chrome --force): um arquivo temporário renomeado por cima, modo 600. Nunca lança; false se falhou. */
export function forceClaim(configDir: string, nowMs: number): boolean {
  const path = launchClaimPath(configDir);
  const tmp = path + '.' + process.pid + '.' + randomBytes(6).toString('hex');
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    create(tmp, nowMs);
    renameSync(tmp, path);
    return true;
  } catch {
    try {
      unlinkSync(tmp);
    } catch {
      // nada a limpar
    }
    return false;
  }
}
