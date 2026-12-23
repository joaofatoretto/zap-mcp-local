// Reservas entre processos, num arquivo da pasta de configuração do Zap (a do token): cada sessão do Claude Code tem o seu MCP, e o
// pnpm chrome é outro processo. Quem vai abrir o Chrome do Zap (sessão 0.6, open-whatsapp.lock) ou subir a bridge (sessão 0.7,
// bridge-start.lock) reserva antes, com a hora; enquanto a reserva for recente (menos que o intervalo), ninguém faz de novo.
//
// Só um ganha, sem depender de tempo (sessão 0.7): a reserva é um arquivo criado de forma atômica (um temporário já escrito e um link
// exclusivo), e uma velha nunca é tirada do lugar para ser tomada: quem a toma cria a geração seguinte (open-whatsapp.lock, depois
// open-whatsapp.lock.1, .2...). Depois de criar, confere de novo a pasta: se há qualquer outra reserva recente, ou se a sua sumiu,
// desfaz a sua e recomeça. Por que dois nunca ganham: dos dois, o que cria por último lista a pasta depois de o outro ter criado, e o vê
// (a não ser que o outro já a tenha soltado). A faxina de um ganhador só pode levar uma reserva recente criada depois da conferência dele,
// e o dono dessa, ao conferir, vê o ganhador ou não acha a própria.
import { randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LAUNCH_CLAIM_FILE = 'open-whatsapp.lock';
/** Reserva de quem está subindo (ou reiniciando) a bridge (bridgeup.ts). */
export const BRIDGE_CLAIM_FILE = 'bridge-start.lock';
/** Uma reserva com hora mais de 1 min no futuro (relógio mudou, lixo) não vale: conta como velha. */
const FUTURE_SLACK_MS = 60_000;
/** Voltas até desistir (cada volta perdida quer dizer que outro mexeu na pasta no meio). */
const MAX_ATTEMPTS = 100;

export type LaunchClaim =
  /** A reserva é nossa: pode abrir. */
  | { ok: true }
  /** Outro (ou nós mesmos) abriu há sinceMs: não abra. */
  | { ok: false; fresh: true; sinceMs: number }
  /** Não deu para criar nem conferir a reserva (erro do sistema de arquivos): não abra. */
  | { ok: false; fresh: false; message: string };

interface Generation {
  n: number;
  path: string;
}

const codeOf = (err: unknown): string => String((err as { code?: unknown } | null)?.code ?? 'erro');

const generationPath = (configDir: string, file: string, n: number): string => join(configDir, n === 0 ? file : file + '.' + n);

/** As gerações da reserva que existem na pasta, da mais nova para a mais velha. Lança se a pasta não puder ser lida. */
function generations(configDir: string, file: string): Generation[] {
  const out: Generation[] = [];
  for (const name of readdirSync(configDir)) {
    if (name === file) out.push({ n: 0, path: join(configDir, name) });
    else if (name.startsWith(file + '.')) {
      const suffix = name.slice(file.length + 1);
      if (/^[1-9]\d{0,14}$/.test(suffix)) out.push({ n: Number(suffix), path: join(configDir, name) });
    }
  }
  return out.sort((a, b) => b.n - a.n);
}

/** O arquivo da reserva mais nova (ou onde a primeira seria criada, se não há nenhuma). */
export function launchClaimPath(configDir: string, file: string = LAUNCH_CLAIM_FILE): string {
  try {
    return generations(configDir, file)[0]?.path ?? generationPath(configDir, file, 0);
  } catch {
    return generationPath(configDir, file, 0);
  }
}

/** Hora da reserva num arquivo: o número escrito nele; sem número legível (lixo, vazio), a mtime. null se o arquivo sumiu. */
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

/** A hora da reserva recente mais nova, sem contar a geração `except`; null se não há nenhuma recente. */
function freshTime(list: Generation[], nowMs: number, cooldownMs: number, except?: number): number | null {
  for (const g of list) {
    if (g.n === except) continue;
    const time = claimTime(g.path);
    if (time !== null && isFresh(time, nowMs, cooldownMs)) return time;
  }
  return null;
}

function remove(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Cria a geração com a hora já escrita, modo 600, só se ela não existe (link é exclusivo). false se já existe. */
function createGeneration(configDir: string, file: string, n: number, nowMs: number): boolean {
  const path = generationPath(configDir, file, n);
  const tmp = join(configDir, '.' + file + '.' + process.pid + '.' + randomBytes(6).toString('hex') + '.tmp');
  try {
    writeFileSync(tmp, String(Math.round(nowMs)) + '\n', { flag: 'wx', mode: 0o600 });
    linkSync(tmp, path);
    return true;
  } catch (err) {
    if (codeOf(err) === 'EEXIST') return false;
    throw err;
  } finally {
    remove(tmp);
  }
}

/**
 * Tenta reservar (veja o topo do arquivo). Nunca lança. Só um processo ganha: de dois ganhadores, o que conferiu a pasta por último
 * teria visto a reserva recente do outro.
 */
export function claimLaunch(configDir: string, nowMs: number, cooldownMs: number, file: string = LAUNCH_CLAIM_FILE): LaunchClaim {
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    return { ok: false, fresh: false, message: 'não deu para criar a pasta de configuração do Zap (' + codeOf(err) + ')' };
  }
  try {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const before = generations(configDir, file);
      const taken = freshTime(before, nowMs, cooldownMs);
      if (taken !== null) return { ok: false, fresh: true, sinceMs: Math.max(0, nowMs - taken) };
      const n = before[0] === undefined ? 0 : before[0].n + 1;
      if (!createGeneration(configDir, file, n, nowMs)) continue; // outro criou esta geração antes: olha de novo
      const after = generations(configDir, file);
      if (!after.some((g) => g.n === n) || freshTime(after, nowMs, cooldownMs, n) !== null) {
        // Outro também reservou (partindo de uma leitura antiga da pasta), ou a faxina dele levou a nossa: desfaz a nossa e olha de novo.
        remove(generationPath(configDir, file, n));
        continue;
      }
      // Faxina das velhas, menos a anterior: quem lista a pasta agora sempre acha pelo menos uma das duas últimas.
      for (const g of after) if (g.n < n - 1) remove(g.path);
      return { ok: true };
    }
  } catch (err) {
    return { ok: false, fresh: false, message: 'não deu para criar ou ler a reserva (' + codeOf(err) + ')' };
  }
  return { ok: false, fresh: false, message: 'disputa pela reserva' };
}

/**
 * Solta a reserva feita em claimedAtMs (depois de uma abertura que respondeu pronta, por exemplo), para ninguém precisar esperar o
 * intervalo. Só solta a nossa: um arquivo de reserva nunca é trocado no lugar, então o que tem a hora que gravamos é o nosso. Nunca
 * lança; true se soltou.
 */
export function releaseLaunch(configDir: string, claimedAtMs: number, file: string = LAUNCH_CLAIM_FILE): boolean {
  const ours = String(Math.round(claimedAtMs));
  try {
    const mine = generations(configDir, file).find((g) => {
      try {
        return readFileSync(g.path, 'utf8').trim() === ours;
      } catch {
        return false;
      }
    });
    return mine !== undefined && remove(mine.path);
  } catch {
    return false;
  }
}

/** Só olha a reserva, sem criar: os ms desde ela se for recente, ou null (sem reserva, velha ou ilegível). Nunca lança. */
export function freshClaimSince(configDir: string, nowMs: number, cooldownMs: number, file: string = LAUNCH_CLAIM_FILE): number | null {
  try {
    const time = freshTime(generations(configDir, file), nowMs, cooldownMs);
    return time === null ? null : Math.max(0, nowMs - time);
  } catch {
    return null;
  }
}

/** Grava a reserva sem conferir (pnpm chrome --force), por cima da que houver. Nunca lança; false se falhou. */
export function forceClaim(configDir: string, nowMs: number, file: string = LAUNCH_CLAIM_FILE): boolean {
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const last = generations(configDir, file)[0];
      if (createGeneration(configDir, file, last === undefined ? 0 : last.n + 1, nowMs)) return true;
    }
  } catch {
    // cai no false
  }
  return false;
}
