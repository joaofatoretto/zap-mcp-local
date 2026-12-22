// Mensagens de voz (sessão 5.2): o lado do MCP do download_audio. A extensão clica em "Baixar" no menu da mensagem; o Chrome do Zap
// (Windows) salva o arquivo na pasta de downloads; daqui o MCP (WSL) acha a pasta, espera o arquivo novo aparecer e terminar, confere
// que é um Ogg e o move para <configDir>/audio (privado; a limpeza apaga o que passou de AUDIO_TTL_MS a cada download_audio e no
// início do MCP). Tudo o que toca o mundo de fora é injetável.
// Nenhuma mensagem de erro traz caminhos, nomes de arquivo ou conteúdo: só códigos e contagens.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';
import { AUDIO_DOWNLOAD_WAIT_MS, AUDIO_MAX_BYTES, AUDIO_TTL_MS, ErrorCode } from '@zap/shared';

/** Falha do lado dos arquivos: um código do ErrorCode e uma mensagem só com motivos e contagens. */
export class AudioFileError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AudioFileError';
  }
}

/** Subpasta de <configDir> com os áudios baixados. */
export const AUDIO_SUBDIR = 'audio';
/** Uma cópia pela metade (*.part) mais velha que isto é lixo de uma cópia interrompida. */
export const AUDIO_PART_TTL_MS = 60 * 60 * 1000;
/** Extensões aceitas para a mensagem de voz (o WhatsApp Web salva .ogg; Opus em Ogg). */
export const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set(['.ogg', '.opus', '.oga']);
/**
 * O nome que o WhatsApp Web dá ao download de uma mensagem de voz tem "WhatsApp" (algo como "WhatsApp Ptt <data> at <hora>.ogg").
 * A CONFERIR AO VIVO (sessão 5.2: o nome real ainda não foi visto). Um único áudio novo sem isso no nome é, provavelmente, um
 * download do usuário: DOWNLOAD_AMBIGUOUS, e nada é movido.
 */
export const WHATSAPP_DOWNLOAD_NAME = /whatsapp/i;
/** Cabeçalho de todo arquivo Ogg. */
const OGG_MAGIC = 'OggS';

export function audioDir(configDir: string): string {
  return join(configDir, AUDIO_SUBDIR);
}

const errnoCode = (err: unknown): string => {
  const c = (err as NodeJS.ErrnoException | undefined)?.code;
  return typeof c === 'string' && /^[A-Z0-9_]{1,32}$/.test(c) ? c : 'erro';
};

// Pasta de downloads ----------------------------------------------------------------------------

/** O que resolveDownloadsDir precisa do mundo de fora (as reais em defaultDownloadsDirDeps). */
export interface DownloadsDirDeps {
  env: Record<string, string | undefined>;
  /**
   * Pastas do Windows, como caminhos do Windows: LocalAppData e a pasta Downloads (a "known folder"; '' quando o Windows não disse).
   * Rejeita quando não dá para perguntar (mensagem curta, sem caminhos).
   */
  windowsFolders(): Promise<{ localAppData: string; downloads: string }>;
  /** wslpath -u: caminho do Windows para o do WSL. Rejeita quando não converte. */
  toWslPath(winPath: string): Promise<string>;
  /** Conteúdo do arquivo (utf8); null quando ele não existe. Rejeita nas outras falhas. */
  readText(path: string): Promise<string | null>;
  isDirectory(path: string): Promise<boolean>;
}

/** O que o processo já descobriu do Windows (perguntar ao powershell.exe leva ~1 s): a pasta LocalAppData e a Downloads, já no WSL. */
export interface DownloadsDirCache {
  localAppData?: string;
  knownDownloads?: string;
}

/** Preferences do perfil do Chrome do Zap (scripts/zap-chrome.ps1: --user-data-dir %LOCALAPPDATA%\Zap\Chrome; o perfil é Default). */
export const ZAP_CHROME_PREFS = ['Zap', 'Chrome', 'Default', 'Preferences'] as const;

const unavailable = (why: string): AudioFileError => new AudioFileError(ErrorCode.DOWNLOADS_DIR_UNAVAILABLE, why + ' Nada foi clicado.');

/** Só download.prompt_for_download e download.default_directory; o resto do arquivo nunca sai daqui. */
export function parseDownloadPrefs(raw: string): { prompt: boolean; defaultDirectory?: string } {
  const prefs = JSON.parse(raw) as unknown;
  const download = typeof prefs === 'object' && prefs !== null ? (prefs as Record<string, unknown>).download : undefined;
  if (typeof download !== 'object' || download === null) return { prompt: false };
  const d = download as Record<string, unknown>;
  const dir = typeof d.default_directory === 'string' && d.default_directory.trim() !== '' ? d.default_directory.trim() : undefined;
  return { prompt: d.prompt_for_download === true, ...(dir === undefined ? {} : { defaultDirectory: dir }) };
}

/**
 * Pasta onde o Chrome do Zap salva os downloads, como caminho do WSL. ZAP_DOWNLOADS_DIR (absoluto, uma pasta que existe) ganha de tudo;
 * senão as preferências do perfil do Chrome do Zap: prompt_for_download true é DOWNLOADS_DIR_UNAVAILABLE (o Chrome abriria a janela
 * "Salvar como"); default_directory, se houver; senão a pasta Downloads do Windows. As preferências são lidas a cada chamada (o
 * usuário pode mudá-las); o que vem do powershell.exe fica no cache.
 */
export async function resolveDownloadsDir(deps: DownloadsDirDeps, cache: DownloadsDirCache = {}): Promise<string> {
  const fromEnv = deps.env.ZAP_DOWNLOADS_DIR;
  if (fromEnv !== undefined && fromEnv.trim() !== '') {
    if (!isAbsolute(fromEnv) || !(await deps.isDirectory(fromEnv).catch(() => false))) {
      throw unavailable('ZAP_DOWNLOADS_DIR não é o caminho absoluto de uma pasta que existe.');
    }
    return fromEnv;
  }
  if (cache.localAppData === undefined || cache.knownDownloads === undefined) {
    let folders: { localAppData: string; downloads: string };
    try {
      folders = await deps.windowsFolders();
    } catch (err) {
      throw unavailable('Não deu para perguntar ao Windows onde ficam as pastas do Chrome do Zap (' + shortReason(err) + ').');
    }
    try {
      const localAppData = await deps.toWslPath(folders.localAppData);
      const knownDownloads = folders.downloads === '' ? '' : await deps.toWslPath(folders.downloads);
      cache.localAppData = localAppData;
      cache.knownDownloads = knownDownloads;
    } catch (err) {
      throw unavailable('Não deu para converter as pastas do Windows para o WSL (' + shortReason(err) + ').');
    }
  }
  let raw: string | null;
  try {
    raw = await deps.readText(join(cache.localAppData, ...ZAP_CHROME_PREFS));
  } catch (err) {
    throw unavailable('Não deu para ler as preferências do Chrome do Zap (' + errnoCode(err) + ').');
  }
  let prefs: { prompt: boolean; defaultDirectory?: string } = { prompt: false };
  if (raw !== null) {
    try {
      prefs = parseDownloadPrefs(raw);
    } catch {
      throw unavailable('As preferências do Chrome do Zap não são um JSON válido agora (o Chrome pode estar gravando o arquivo); tente de novo em alguns segundos.');
    }
  }
  if (prefs.prompt) {
    throw unavailable('O Chrome do Zap pergunta onde salvar cada download ("Perguntar onde salvar cada arquivo" está ligado).');
  }
  let dir: string;
  if (prefs.defaultDirectory !== undefined) {
    try {
      dir = await deps.toWslPath(prefs.defaultDirectory);
    } catch (err) {
      throw unavailable('A pasta de downloads escolhida no Chrome do Zap não tem caminho no WSL (' + shortReason(err) + ').');
    }
  } else {
    if (!cache.knownDownloads) throw unavailable('O Windows não disse qual é a pasta Downloads.');
    dir = cache.knownDownloads;
  }
  if (!(await deps.isDirectory(dir).catch(() => false))) {
    throw unavailable('A pasta de downloads do Chrome do Zap não existe ou não está acessível pelo WSL.');
  }
  return dir;
}

/** Uma linha curta, sem pilha (as mensagens das dependências reais nunca têm caminhos). */
function shortReason(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  const line = m.split(/\r?\n/)[0]?.trim() ?? '';
  return line.length > 160 ? line.slice(0, 160) + '…' : line || 'falha sem mensagem';
}

/** O comando do PowerShell: sempre o mesmo, nada vem da tool nem do ambiente. Saída em UTF-8 (nomes de usuário com acento). */
export const WINDOWS_FOLDERS_COMMAND =
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
  "[Environment]::GetFolderPath('LocalApplicationData'); " +
  "try { (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path } catch { '' }";

const WINDOWS_ABSOLUTE = /^[A-Za-z]:\\/;
/** A marca de ordem de bytes que o PowerShell pode pôr antes da saída em UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/** Lê a saída do WINDOWS_FOLDERS_COMMAND: LocalAppData na 1ª linha, a Downloads na 2ª (pode faltar). */
export function parseWindowsFolders(stdout: string): { localAppData: string; downloads: string } {
  const lines = stdout.split(/\r?\n/).map((l) => l.split(BOM).join('').trim()).filter((l) => l.length > 0);
  const localAppData = lines[0] ?? '';
  if (!WINDOWS_ABSOLUTE.test(localAppData)) throw new Error('o PowerShell não devolveu a pasta LocalAppData');
  const downloads = lines[1] ?? '';
  return { localAppData, downloads: WINDOWS_ABSOLUTE.test(downloads) ? downloads : '' };
}

const RUN_TIMEOUT_MS = 20_000;

function run(file: string, args: string[], cwd?: string): Promise<string> {
  if (cwd && !existsSync(cwd)) return Promise.reject(new Error('a pasta de trabalho não existe: o MCP do Zap precisa rodar no WSL com o disco C montado'));
  return new Promise((resolvePromise, reject) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', timeout: RUN_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024, ...(cwd ? { cwd } : {}) },
      (err, stdout) => {
        if (!err) return resolvePromise(stdout);
        // Nunca a saída (pode ter caminhos com o usuário do Windows): só o motivo.
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        if (e.code === 'ENOENT') return reject(new Error(file + ' não encontrado (o MCP do Zap precisa rodar no WSL)'));
        if (e.killed) return reject(new Error(file + ' passou do tempo'));
        reject(new Error(file + ' falhou' + (typeof e.code === 'number' ? ' (código ' + e.code + ')' : '')));
      },
    );
  });
}

/** As dependências reais: powershell.exe e wslpath por execFile (nunca um shell), com cwd /mnt/c para o powershell.exe. */
export function defaultDownloadsDirDeps(env: Record<string, string | undefined> = process.env, cwd = '/mnt/c'): DownloadsDirDeps {
  return {
    env,
    windowsFolders: async () =>
      parseWindowsFolders(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_FOLDERS_COMMAND], cwd)),
    toWslPath: async (winPath) => {
      const out = (await run('wslpath', ['-u', winPath])).trim();
      if (!out.startsWith('/')) throw new Error('o wslpath não converteu o caminho');
      return out;
    },
    readText: async (path) => {
      try {
        return await readFile(path, 'utf8');
      } catch (err) {
        if (errnoCode(err) === 'ENOENT') return null;
        throw err;
      }
    },
    isDirectory: async (path) => {
      try {
        return (await stat(path)).isDirectory();
      } catch {
        return false;
      }
    },
  };
}

// Achar o arquivo novo ------------------------------------------------------------------------------

/** Os nomes que já estavam na pasta de downloads (de qualquer tipo: só o nome conta, como "já existia"). */
export type DirSnapshot = ReadonlySet<string>;

/** Os nomes da pasta (só o readdir: nada é aberto nem lido). */
export async function snapshotDir(dir: string): Promise<DirSnapshot> {
  try {
    return new Set(await readdir(dir));
  } catch (err) {
    throw unavailable('Não deu para listar a pasta de downloads (' + errnoCode(err) + ').');
  }
}

/** Junta os nomes de duas fotos da pasta: um arquivo que apareceu entre elas (do usuário) conta como "já existia". */
export function mergeSnapshots(a: DirSnapshot, b: DirSnapshot | undefined): DirSnapshot {
  return b ? new Set([...a, ...b]) : a;
}

/** Nomes de download em andamento do Chrome (e de outros programas): ainda não é o arquivo final. */
export function isPartialName(name: string): boolean {
  return /\.(crdownload|tmp|part)$/i.test(name) || name.startsWith('Unconfirmed ');
}

export function isAudioName(name: string): boolean {
  return AUDIO_EXTENSIONS.has(extname(name).toLowerCase());
}

export interface WaitOptions {
  waitMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** O arquivo novo achado (o nome fica só aqui dentro: nunca vai para mensagens). */
export interface NewDownload {
  name: string;
  path: string;
  size: number;
}

const plural = (n: number, one: string, many: string): string => n + ' ' + (n === 1 ? one : many);

/**
 * Espera um arquivo novo (fora do snapshot) na pasta de downloads: sucesso só sem downloads em andamento, com exatamente um arquivo
 * final novo, de áudio (.ogg, .opus, .oga) com "WhatsApp" no nome (WHATSAPP_DOWNLOAD_NAME), comum (não link) e com o mesmo tamanho
 * em duas leituras seguidas. Mais de um final novo (a qualquer momento), um só de outro tipo ou um áudio sem "WhatsApp" no nome:
 * DOWNLOAD_AMBIGUOUS. No prazo: DOWNLOAD_INCOMPLETE (ainda em andamento ou mudando de
 * tamanho) ou DOWNLOAD_NOT_FOUND. Nunca mexe em nada da pasta.
 */
export async function waitForNewDownload(dir: string, snapshot: DirSnapshot, opts: WaitOptions = {}): Promise<NewDownload> {
  const waitMs = opts.waitMs ?? AUDIO_DOWNLOAD_WAIT_MS;
  const pollMs = opts.pollMs ?? 500;
  const now = opts.now ?? (() => Date.now());
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = now() + waitMs;
  let last: { name: string; size: number } | undefined;
  let sawPartial = false;
  for (;;) {
    let names: string[];
    try {
      names = await readdir(dir);
    } catch (err) {
      throw unavailable('Não deu para listar a pasta de downloads (' + errnoCode(err) + ').');
    }
    const fresh = names.filter((n) => !snapshot.has(n));
    const partials = fresh.filter(isPartialName);
    const finals: { name: string; size: number }[] = [];
    for (const name of fresh) {
      if (isPartialName(name)) continue;
      try {
        const st = await lstat(join(dir, name));
        // Pastas, links e o resto não são o nosso download: ficam de fora (e nunca são seguidos).
        if (st.isFile()) finals.push({ name, size: st.size });
      } catch {
        // Sumiu entre a listagem e a leitura: a próxima volta vê de novo.
      }
    }
    if (finals.length > 1) {
      throw new AudioFileError(
        ErrorCode.DOWNLOAD_AMBIGUOUS,
        'Apareceram ' + finals.length + ' arquivos novos na pasta de downloads ao mesmo tempo; não dá para saber qual é a mensagem de voz. Nada foi movido nem apagado.',
      );
    }
    const only = finals[0];
    if (only && !isAudioName(only.name)) {
      throw new AudioFileError(
        ErrorCode.DOWNLOAD_AMBIGUOUS,
        'Apareceu 1 arquivo novo na pasta de downloads que não é de áudio (provavelmente do usuário). Nada foi movido nem apagado.',
      );
    }
    if (only && !WHATSAPP_DOWNLOAD_NAME.test(only.name)) {
      throw new AudioFileError(
        ErrorCode.DOWNLOAD_AMBIGUOUS,
        'Apareceu 1 arquivo de áudio novo na pasta de downloads, mas sem o nome que o WhatsApp Web dá às mensagens de voz ' +
          '(provavelmente do usuário). Nada foi movido nem apagado.',
      );
    }
    if (partials.length > 0) sawPartial = true;
    if (only && partials.length === 0 && last && last.name === only.name && last.size === only.size) {
      return { name: only.name, path: join(dir, only.name), size: only.size };
    }
    last = only;
    if (now() >= deadline) {
      if (partials.length > 0 || only) {
        throw new AudioFileError(
          ErrorCode.DOWNLOAD_INCOMPLETE,
          'O download não terminou no prazo (' + plural(partials.length, 'download em andamento', 'downloads em andamento') +
            ' na pasta de downloads' + (only ? ', e um arquivo de áudio novo ainda mudando de tamanho' : '') + '). Nada foi movido.',
        );
      }
      throw new AudioFileError(
        ErrorCode.DOWNLOAD_NOT_FOUND,
        'Nenhum arquivo novo apareceu na pasta de downloads em ' + Math.round(waitMs / 1000) + ' s' +
          (sawPartial ? ' (um download em andamento apareceu e sumiu)' : '') + '. Nada foi movido.',
      );
    }
    await sleep(Math.max(0, Math.min(pollMs, deadline - now())));
  }
}

// Conferir e mover ------------------------------------------------------------------------------------

/** Abre sem seguir links e confere que é um arquivo comum (o fd vale para o resto: um link trocado no meio não é seguido). */
async function openRegular(path: string): Promise<{ fh: FileHandle; size: number }> {
  let fh: FileHandle;
  try {
    fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (err) {
    throw new AudioFileError(ErrorCode.DOWNLOAD_INVALID, 'Não deu para abrir o arquivo novo como um arquivo comum (' + errnoCode(err) + '). Nada foi movido.');
  }
  const st = await fh.stat();
  if (!st.isFile()) {
    await fh.close();
    throw new AudioFileError(ErrorCode.DOWNLOAD_INVALID, 'O arquivo novo não é um arquivo comum. Nada foi movido.');
  }
  return { fh, size: st.size };
}

function checkSize(size: number, maxBytes: number): void {
  if (size <= 0) throw new AudioFileError(ErrorCode.DOWNLOAD_INVALID, 'O arquivo novo está vazio. Nada foi movido.');
  if (size > maxBytes) {
    throw new AudioFileError(
      ErrorCode.DOWNLOAD_INVALID,
      'O arquivo novo tem mais de ' + Math.round(maxBytes / (1024 * 1024)) + ' MB, grande demais para uma mensagem de voz. Nada foi movido.',
    );
  }
}

/** Confere o tamanho (mais que 0, até AUDIO_MAX_BYTES) e o cabeçalho OggS. Devolve o tamanho; senão DOWNLOAD_INVALID (o arquivo fica). */
export async function validateAudioFile(path: string, maxBytes: number = AUDIO_MAX_BYTES): Promise<number> {
  const { fh, size } = await openRegular(path);
  try {
    checkSize(size, maxBytes);
    const head = Buffer.alloc(4);
    const { bytesRead } = await fh.read(head, 0, 4, 0);
    if (bytesRead < 4 || head.toString('latin1') !== OGG_MAGIC) {
      throw new AudioFileError(ErrorCode.DOWNLOAD_INVALID, 'O arquivo novo não começa com o cabeçalho de um áudio Ogg. Nada foi movido.');
    }
    return size;
  } finally {
    await fh.close();
  }
}

/** Garante <configDir>/audio, pasta comum (não link), modo 700. */
async function ensureAudioDir(configDir: string): Promise<string> {
  const dir = audioDir(configDir);
  try {
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (!st.isDirectory()) throw Object.assign(new Error('não é uma pasta'), { code: 'ENOTDIR' });
    await chmod(dir, 0o700);
  } catch (err) {
    throw new AudioFileError(ErrorCode.INTERNAL, 'Não deu para preparar a pasta de áudios do Zap (' + errnoCode(err) + '). Nada foi movido.');
  }
  return dir;
}

export interface MovedAudio {
  /** Caminho do WSL do áudio movido: <configDir>/audio/<uuid>.ogg (nunca leva o nome original). */
  path: string;
  size: number;
  /** A cópia deu certo, mas o original não pôde ser apagado da pasta de downloads. */
  sourceLeft?: true;
}

/**
 * Copia o áudio para <configDir>/audio/<uuid>.ogg (pela parte temporária <uuid>.ogg.part, criada com wx e modo 600, fsync, rename,
 * chmod 600 e o tamanho conferido) e só então apaga o original (renomear de /mnt/c para o ext4 daria EXDEV). Se o original não sair,
 * a cópia fica e sourceLeft vem true. Uma falha antes do fim apaga a parte temporária e deixa o original onde estava.
 */
export async function moveToAudioDir(src: string, configDir: string, maxBytes: number = AUDIO_MAX_BYTES): Promise<MovedAudio> {
  const dir = await ensureAudioDir(configDir);
  const id = randomUUID();
  const part = join(dir, id + '.ogg.part');
  const dest = join(dir, id + '.ogg');
  const { fh: input, size } = await openRegular(src);
  try {
    checkSize(size, maxBytes);
    // O cabeçalho de novo, pelo mesmo descritor que vai ser copiado (um arquivo trocado depois do validateAudioFile não passa).
    const head = Buffer.alloc(4);
    const { bytesRead: headRead } = await input.read(head, 0, 4, 0);
    if (headRead < 4 || head.toString('latin1') !== OGG_MAGIC) {
      throw new AudioFileError(ErrorCode.DOWNLOAD_INVALID, 'O arquivo novo não começa com o cabeçalho de um áudio Ogg. Nada foi movido.');
    }
    let out: FileHandle;
    try {
      out = await open(part, 'wx', 0o600);
    } catch (err) {
      throw new AudioFileError(ErrorCode.INTERNAL, 'Não deu para criar o arquivo na pasta de áudios do Zap (' + errnoCode(err) + '). Nada foi movido.');
    }
    let copied = 0;
    try {
      const buf = Buffer.alloc(1024 * 1024);
      for (;;) {
        const { bytesRead } = await input.read(buf, 0, buf.length, copied);
        if (bytesRead === 0) break;
        await out.write(buf, 0, bytesRead);
        copied += bytesRead;
        if (copied > maxBytes) break;
      }
      await out.sync();
    } finally {
      await out.close();
    }
    if (copied !== size) {
      throw new AudioFileError(ErrorCode.DOWNLOAD_INCOMPLETE, 'O arquivo mudou de tamanho durante a cópia. Nada foi movido.');
    }
    await rename(part, dest);
    await chmod(dest, 0o600);
    if ((await stat(dest)).size !== size) {
      await unlink(dest).catch(() => undefined);
      throw new AudioFileError(ErrorCode.INTERNAL, 'A cópia do áudio ficou com outro tamanho. Nada foi movido.');
    }
  } catch (err) {
    await unlink(part).catch(() => undefined);
    if (err instanceof AudioFileError) throw err;
    throw new AudioFileError(ErrorCode.INTERNAL, 'Não deu para copiar o áudio para a pasta do Zap (' + errnoCode(err) + '). Nada foi movido.');
  } finally {
    await input.close();
  }
  try {
    await unlink(src);
    return { path: dest, size };
  } catch {
    return { path: dest, size, sourceLeft: true };
  }
}

// Limpeza -------------------------------------------------------------------------------------------------

/**
 * Apaga de <configDir>/audio os arquivos comuns (nunca links nem pastas) mais velhos que AUDIO_TTL_MS, e as partes temporárias (*.part)
 * mais velhas que AUDIO_PART_TTL_MS. Nada fora dessa pasta. Nunca lança: as falhas só são contadas.
 */
export async function cleanupAudioDir(
  configDir: string, nowMs: number = Date.now(), ttlMs: number = AUDIO_TTL_MS,
): Promise<{ deleted: number; errors: number }> {
  const dir = audioDir(configDir);
  let deleted = 0;
  let errors = 0;
  let names: string[];
  try {
    const st = await lstat(dir);
    if (!st.isDirectory()) return { deleted, errors: 1 };
    names = await readdir(dir);
  } catch (err) {
    return { deleted, errors: errnoCode(err) === 'ENOENT' ? 0 : 1 };
  }
  for (const name of names) {
    const path = join(dir, name);
    try {
      const st = await lstat(path);
      if (!st.isFile()) continue;
      const age = nowMs - st.mtimeMs;
      if (age > ttlMs || (name.endsWith('.part') && age > AUDIO_PART_TTL_MS)) {
        await unlink(path);
        deleted++;
      }
    } catch {
      errors++;
    }
  }
  return { deleted, errors };
}

/**
 * A limpeza no início do MCP (além da de cada download_audio): roda em segundo plano, nunca lança nem atrasa o início (uma falha,
 * até síncrona, é engolida). Sem ela, um áudio velho ficaria na pasta até o próximo download_audio.
 */
export function cleanupAudioDirInBackground(
  configDir: string, cleanup: (configDir: string) => Promise<unknown> = cleanupAudioDir,
): void {
  try {
    void cleanup(configDir).catch(() => undefined);
  } catch {
    // Nunca derruba o início do MCP.
  }
}
