import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AUDIO_MAX_BYTES, ErrorCode } from '@zap/shared';
import {
  AUDIO_PART_TTL_MS, AudioFileError, WHATSAPP_DOWNLOAD_NAME, WINDOWS_FOLDERS_COMMAND, cleanupAudioDir, cleanupAudioDirInBackground, isPartialName,
  mergeSnapshots, moveToAudioDir, parseDownloadPrefs, parseWindowsFolders, resolveDownloadsDir, snapshotDir, validateAudioFile, waitForNewDownload,
} from '../src/audiofiles';
import type { DownloadsDirDeps } from '../src/audiofiles';

// Dados inventados: nomes de arquivo, pastas e usuário do Windows.
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 7)]);
const VOICE = 'WhatsApp Ptt 2026-12-22 at 10.00.00 Inventado.ogg';
const UUID_OGG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.ogg$/;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try {
      chmodSync(d, 0o700);
    } catch {}
    rmSync(d, { recursive: true, force: true });
  }
});
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'zap-audio-'));
  dirs.push(d);
  return d;
}

/** Relógio falso: o sleep só avança o tempo (e roda o gancho, que simula o Chrome escrevendo). */
function clock(onSleep?: (n: number) => void) {
  let t = 1_000_000;
  let n = 0;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
      n++;
      onSleep?.(n);
    },
    sleeps: () => n,
  };
}

async function caught(p: Promise<unknown>): Promise<AudioFileError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AudioFileError);
    return err as AudioFileError;
  }
  throw new Error('não lançou');
}

describe('waitForNewDownload', () => {
  it('um .ogg novo e estável: achado; validado; movido para <configDir>/audio com nome aleatório, modo 600, pasta 700; o original sai', async () => {
    const dl = tmp();
    const config = join(tmp(), 'zap');
    writeFileSync(join(dl, 'antigo do usuario.ogg'), OGG);
    mkdirSync(join(dl, 'pasta do usuario'));
    const snap = await snapshotDir(dl);
    // Só os nomes (de qualquer tipo).
    expect([...snap].sort()).toEqual(['antigo do usuario.ogg', 'pasta do usuario']);
    writeFileSync(join(dl, VOICE), OGG);
    const c = clock();
    const found = await waitForNewDownload(dl, snap, { waitMs: 5000, pollMs: 500, now: c.now, sleep: c.sleep });
    expect(found).toEqual({ name: VOICE, path: join(dl, VOICE), size: OGG.length });
    // Tamanho igual em duas leituras seguidas: uma espera só.
    expect(c.sleeps()).toBe(1);
    expect(await validateAudioFile(found.path)).toBe(OGG.length);
    const moved = await moveToAudioDir(found.path, config);
    expect(moved.sourceLeft).toBeUndefined();
    expect(moved.size).toBe(OGG.length);
    expect(moved.path.startsWith(join(config, 'audio') + '/')).toBe(true);
    const base = moved.path.slice(join(config, 'audio').length + 1);
    expect(base).toMatch(UUID_OGG);
    expect(base).not.toContain('Inventado');
    expect(readFileSync(moved.path).equals(OGG)).toBe(true);
    expect(statSync(moved.path).mode & 0o777).toBe(0o600);
    expect(statSync(join(config, 'audio')).mode & 0o777).toBe(0o700);
    expect(existsSync(join(dl, VOICE))).toBe(false);
    expect(existsSync(join(dl, 'antigo do usuario.ogg'))).toBe(true);
    // Sem sobras da cópia.
    expect(readdirSync(join(config, 'audio'))).toEqual([base]);
    // Outro download: outro nome.
    writeFileSync(join(dl, VOICE), OGG);
    const again = await moveToAudioDir(join(dl, VOICE), config);
    expect(again.path).not.toBe(moved.path);
  });

  it('nada novo: DOWNLOAD_NOT_FOUND no prazo (curto, injetado), sem nomes na mensagem', async () => {
    const dl = tmp();
    writeFileSync(join(dl, VOICE), OGG);
    const snap = await snapshotDir(dl);
    const c = clock();
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 2000, pollMs: 500, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_NOT_FOUND);
    expect(e.message).not.toContain('Inventado');
    expect(c.sleeps()).toBe(4);
  });

  it('um .crdownload que não termina: DOWNLOAD_INCOMPLETE; nada é mexido', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, VOICE + '.crdownload'), OGG);
    writeFileSync(join(dl, 'Unconfirmed 123456.crdownload'), OGG);
    const c = clock();
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 2000, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_INCOMPLETE);
    expect(e.message).toContain('2 downloads em andamento');
    expect(e.message).not.toContain('Inventado');
    expect(readdirSync(dl).sort()).toEqual([VOICE + '.crdownload', 'Unconfirmed 123456.crdownload'].sort());
  });

  it('o parcial vira o .ogg final: espera e acha', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, 'Unconfirmed 99.crdownload'), OGG.subarray(0, 10));
    const c = clock((n) => {
      if (n === 2) {
        rmSync(join(dl, 'Unconfirmed 99.crdownload'));
        writeFileSync(join(dl, VOICE), OGG);
      }
    });
    const found = await waitForNewDownload(dl, snap, { waitMs: 5000, now: c.now, sleep: c.sleep });
    expect(found.name).toBe(VOICE);
  });

  it('dois arquivos novos: DOWNLOAD_AMBIGUOUS com a contagem; nada movido nem apagado', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, VOICE), OGG);
    writeFileSync(join(dl, 'Outro Inventado.ogg'), OGG);
    const c = clock();
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 2000, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_AMBIGUOUS);
    expect(e.message).toContain('2 arquivos');
    expect(e.message).not.toContain('Inventado');
    expect(readdirSync(dl).sort()).toEqual(['Outro Inventado.ogg', VOICE].sort());
  });

  it('um só arquivo novo de outro tipo (.pdf): DOWNLOAD_AMBIGUOUS e ele fica onde está', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, 'Contrato Inventado.pdf'), 'pdf');
    const c = clock();
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 2000, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_AMBIGUOUS);
    expect(e.message).not.toContain('Contrato');
    expect(readFileSync(join(dl, 'Contrato Inventado.pdf'), 'utf8')).toBe('pdf');
  });

  it('um só áudio novo sem "WhatsApp" no nome: DOWNLOAD_AMBIGUOUS (provavelmente do usuário), só com a contagem, e ele fica onde está', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, 'Podcast Inventado.ogg'), OGG);
    const c = clock();
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 2000, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_AMBIGUOUS);
    expect(e.message).toContain('1 arquivo de áudio');
    expect(e.message).not.toMatch(/Podcast|Inventado|\.ogg/);
    expect(readFileSync(join(dl, 'Podcast Inventado.ogg')).equals(OGG)).toBe(true);
    expect(readdirSync(dl)).toEqual(['Podcast Inventado.ogg']);
  });

  it('WHATSAPP_DOWNLOAD_NAME: "WhatsApp" no nome, sem diferenciar maiúsculas', () => {
    for (const n of [VOICE, 'whatsapp audio 1.opus', 'WHATSAPP-PTT.oga', 'Audio WhatsApp Inventado.ogg']) expect(WHATSAPP_DOWNLOAD_NAME.test(n), n).toBe(true);
    for (const n of ['Podcast Inventado.ogg', 'whats app.ogg', 'audio.ogg']) expect(WHATSAPP_DOWNLOAD_NAME.test(n), n).toBe(false);
  });

  it('mergeSnapshots: a união dos nomes; sem a segunda foto, a primeira', () => {
    const a = new Set(['a.ogg', 'b.pdf']);
    expect([...mergeSnapshots(a, new Set(['b.pdf', 'c.ogg']))].sort()).toEqual(['a.ogg', 'b.pdf', 'c.ogg']);
    expect(mergeSnapshots(a, undefined)).toBe(a);
  });

  it('links e pastas novos são ignorados (nunca seguidos); um .ogg comum ao lado deles é o achado', async () => {
    const dl = tmp();
    const outside = tmp();
    writeFileSync(join(outside, 'alvo.ogg'), OGG);
    const snap = await snapshotDir(dl);
    symlinkSync(join(outside, 'alvo.ogg'), join(dl, 'link Inventado.ogg'));
    mkdirSync(join(dl, 'pasta nova.ogg'));
    const c = clock();
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 1000, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_NOT_FOUND);
    writeFileSync(join(dl, VOICE), OGG);
    const found = await waitForNewDownload(dl, snap, { waitMs: 1000, now: c.now, sleep: c.sleep });
    expect(found.name).toBe(VOICE);
    // Um link nunca é aberto nem movido.
    expect((await caught(validateAudioFile(join(dl, 'link Inventado.ogg')))).code).toBe(ErrorCode.DOWNLOAD_INVALID);
    expect((await caught(moveToAudioDir(join(dl, 'link Inventado.ogg'), join(tmp(), 'zap')))).code).toBe(ErrorCode.DOWNLOAD_INVALID);
    expect(lstatSync(join(dl, 'link Inventado.ogg')).isSymbolicLink()).toBe(true);
    expect(existsSync(join(outside, 'alvo.ogg'))).toBe(true);
  });

  it('o arquivo crescendo: só quando o tamanho para de mudar', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, VOICE), OGG.subarray(0, 50));
    const c = clock((n) => {
      if (n <= 2) appendFileSync(join(dl, VOICE), OGG.subarray(0, 50));
    });
    const found = await waitForNewDownload(dl, snap, { waitMs: 5000, now: c.now, sleep: c.sleep });
    expect(found.size).toBe(150);
    expect(c.sleeps()).toBe(3);
  });

  it('crescendo até o prazo: DOWNLOAD_INCOMPLETE', async () => {
    const dl = tmp();
    const snap = await snapshotDir(dl);
    writeFileSync(join(dl, VOICE), OGG.subarray(0, 10));
    const c = clock(() => appendFileSync(join(dl, VOICE), 'x'));
    const e = await caught(waitForNewDownload(dl, snap, { waitMs: 1500, now: c.now, sleep: c.sleep }));
    expect(e.code).toBe(ErrorCode.DOWNLOAD_INCOMPLETE);
  });

  it('nomes de download em andamento', () => {
    for (const n of ['a.crdownload', 'a.CRDOWNLOAD', 'a.tmp', 'a.ogg.part', 'Unconfirmed 1.crdownload', 'Unconfirmed 123']) expect(isPartialName(n), n).toBe(true);
    for (const n of ['a.ogg', 'a.opus', 'part', 'Inventado.crdownload.ogg']) expect(isPartialName(n), n).toBe(false);
  });
});

describe('validateAudioFile e moveToAudioDir', () => {
  it('sem o cabeçalho OggS, vazio ou grande demais: DOWNLOAD_INVALID e o arquivo fica', async () => {
    const dl = tmp();
    const config = join(tmp(), 'zap');
    const cases: [string, Buffer][] = [['nao ogg.ogg', Buffer.from('ID3 não é ogg')], ['vazio.ogg', Buffer.alloc(0)], ['curto.ogg', Buffer.from('Og')]];
    for (const [name, data] of cases) {
      writeFileSync(join(dl, name), data);
      const e = await caught(validateAudioFile(join(dl, name)));
      expect(e.code, name).toBe(ErrorCode.DOWNLOAD_INVALID);
      expect(e.message).not.toContain(name);
      expect(readFileSync(join(dl, name)).equals(data)).toBe(true);
    }
    writeFileSync(join(dl, 'grande.ogg'), OGG);
    const big = await caught(validateAudioFile(join(dl, 'grande.ogg'), 100));
    expect(big.code).toBe(ErrorCode.DOWNLOAD_INVALID);
    expect(big.message).toContain('grande demais');
    expect((await caught(moveToAudioDir(join(dl, 'grande.ogg'), config, 100))).code).toBe(ErrorCode.DOWNLOAD_INVALID);
    expect(existsSync(join(dl, 'grande.ogg'))).toBe(true);
    // Nenhuma sobra (.part) na pasta de áudios.
    expect(readdirSync(join(config, 'audio'))).toEqual([]);
    expect(AUDIO_MAX_BYTES).toBe(64 * 1024 * 1024);
  });

  it('o original que não pode ser apagado: a cópia fica e sourceLeft vem true', async () => {
    if (process.getuid?.() === 0) return;
    const dl = tmp();
    const config = join(tmp(), 'zap');
    writeFileSync(join(dl, VOICE), OGG);
    chmodSync(dl, 0o500);
    try {
      const moved = await moveToAudioDir(join(dl, VOICE), config);
      expect(moved.sourceLeft).toBe(true);
      expect(readFileSync(moved.path).equals(OGG)).toBe(true);
      expect(existsSync(join(dl, VOICE))).toBe(true);
    } finally {
      chmodSync(dl, 0o700);
    }
  });

  it('uma pasta de áudios que já existia com outro modo volta a 700', async () => {
    const dl = tmp();
    const config = join(tmp(), 'zap');
    mkdirSync(join(config, 'audio'), { recursive: true, mode: 0o755 });
    chmodSync(join(config, 'audio'), 0o755);
    writeFileSync(join(dl, VOICE), OGG);
    await moveToAudioDir(join(dl, VOICE), config);
    expect(statSync(join(config, 'audio')).mode & 0o777).toBe(0o700);
  });
});

describe('cleanupAudioDir', () => {
  it('apaga só os arquivos comuns velhos da pasta de áudios (e as partes velhas); links, pastas e o resto ficam', async () => {
    const config = tmp();
    const audio = join(config, 'audio');
    mkdirSync(audio);
    const now = Date.now();
    const at = (path: string, ageMs: number) => utimesSync(path, (now - ageMs) / 1000, (now - ageMs) / 1000);
    const DAY = 24 * 60 * 60 * 1000;
    writeFileSync(join(audio, 'velho.ogg'), OGG);
    at(join(audio, 'velho.ogg'), DAY + 60_000);
    writeFileSync(join(audio, 'novo.ogg'), OGG);
    at(join(audio, 'novo.ogg'), DAY - 60_000);
    writeFileSync(join(audio, 'parte-velha.ogg.part'), OGG);
    at(join(audio, 'parte-velha.ogg.part'), AUDIO_PART_TTL_MS + 60_000);
    writeFileSync(join(audio, 'parte-nova.ogg.part'), OGG);
    at(join(audio, 'parte-nova.ogg.part'), 10 * 60_000);
    mkdirSync(join(audio, 'pasta-velha'));
    at(join(audio, 'pasta-velha'), 2 * DAY);
    // Fora da pasta de áudios: nunca é tocado, nem pelo link.
    writeFileSync(join(config, 'token'), 'token-inventado');
    at(join(config, 'token'), 30 * DAY);
    symlinkSync(join(config, 'token'), join(audio, 'link-velho.ogg'));
    const r = await cleanupAudioDir(config, now);
    expect(r).toEqual({ deleted: 2, errors: 0 });
    expect(readdirSync(audio).sort()).toEqual(['link-velho.ogg', 'novo.ogg', 'parte-nova.ogg.part', 'pasta-velha'].sort());
    expect(readFileSync(join(config, 'token'), 'utf8')).toBe('token-inventado');
  });

  it('sem a pasta de áudios: nada a fazer, sem erro', async () => {
    expect(await cleanupAudioDir(join(tmp(), 'nao-existe'))).toEqual({ deleted: 0, errors: 0 });
  });

  it('cleanupAudioDirInBackground (início do MCP): não espera, nunca lança (nem com falha síncrona ou rejeição) e apaga o velho', async () => {
    const seen: string[] = [];
    expect(cleanupAudioDirInBackground('/config/inventada', async (d) => {
      seen.push(d);
      throw new Error('falha simulada');
    })).toBeUndefined();
    expect(() => cleanupAudioDirInBackground('/config/inventada', () => {
      throw new Error('falha síncrona simulada');
    })).not.toThrow();
    // Não bloqueia: devolve antes de a limpeza terminar.
    let release!: () => void;
    let done = false;
    cleanupAudioDirInBackground('/config/inventada', () => new Promise<void>((r) => { release = r; }).then(() => { done = true; }));
    expect(done).toBe(false);
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(done).toBe(true);
    expect(seen).toEqual(['/config/inventada']);
    // Com a limpeza de verdade: o áudio velho sai.
    const config = tmp();
    mkdirSync(join(config, 'audio'));
    const old = join(config, 'audio', 'velho.ogg');
    writeFileSync(old, OGG);
    const twoDaysAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(old, twoDaysAgo, twoDaysAgo);
    cleanupAudioDirInBackground(config);
    for (let i = 0; i < 50 && existsSync(old); i++) await new Promise((r) => setTimeout(r, 10));
    expect(existsSync(old)).toBe(false);
  });
});

describe('resolveDownloadsDir', () => {
  // Pastas inventadas do Windows e o que o wslpath daria para elas.
  const WIN_LOCAL = 'C:\\Users\\Fulano Inventado\\AppData\\Local';
  const WIN_DL = 'C:\\Users\\Fulano Inventado\\Downloads';
  const WIN_OTHER = 'D:\\Baixados Inventados';

  function fake(over: Partial<DownloadsDirDeps> & { prefs?: string | null; existing?: string[] } = {}) {
    const root = tmp();
    const local = join(root, 'local');
    const downloads = join(root, 'Downloads');
    const other = join(root, 'Baixados');
    mkdirSync(downloads);
    mkdirSync(other);
    const calls = { folders: 0, wsl: [] as string[], read: [] as string[] };
    let prefs = over.prefs === undefined ? null : over.prefs;
    const deps: DownloadsDirDeps = {
      env: {},
      windowsFolders: async () => {
        calls.folders++;
        return { localAppData: WIN_LOCAL, downloads: WIN_DL };
      },
      toWslPath: async (p) => {
        calls.wsl.push(p);
        if (p === WIN_LOCAL) return local;
        if (p === WIN_DL) return downloads;
        if (p === WIN_OTHER) return other;
        throw new Error('o wslpath não converteu o caminho');
      },
      readText: async (p) => {
        calls.read.push(p);
        return prefs;
      },
      isDirectory: async (p) => existsSync(p) && statSync(p).isDirectory(),
      ...over,
    };
    return { deps, calls, local, downloads, other, root, setPrefs: (s: string | null) => { prefs = s; } };
  }
  const noLeak = (e: AudioFileError) => {
    expect(e.code).toBe(ErrorCode.DOWNLOADS_DIR_UNAVAILABLE);
    expect(e.message).not.toContain('Fulano');
    expect(e.message).not.toContain('Inventad');
    expect(e.message).toContain('Nada foi clicado');
  };

  it('ZAP_DOWNLOADS_DIR ganha de tudo (absoluto e existente); relativo ou inexistente é DOWNLOADS_DIR_UNAVAILABLE', async () => {
    const f = fake();
    const dir = tmp();
    expect(await resolveDownloadsDir({ ...f.deps, env: { ZAP_DOWNLOADS_DIR: dir } })).toBe(dir);
    expect(f.calls.folders).toBe(0);
    expect(f.calls.read).toEqual([]);
    noLeak(await caught(resolveDownloadsDir({ ...f.deps, env: { ZAP_DOWNLOADS_DIR: 'Downloads' } })));
    noLeak(await caught(resolveDownloadsDir({ ...f.deps, env: { ZAP_DOWNLOADS_DIR: join(dir, 'nao-existe') } })));
    // Vazio conta como ausente.
    expect(await resolveDownloadsDir({ ...f.deps, env: { ZAP_DOWNLOADS_DIR: '' } })).toBe(f.downloads);
  });

  it('sem Preferences (ou sem as chaves de download): a pasta Downloads do Windows; o powershell.exe só na primeira vez', async () => {
    const f = fake();
    const cache = {};
    expect(await resolveDownloadsDir(f.deps, cache)).toBe(f.downloads);
    expect(f.calls.read).toEqual([join(f.local, 'Zap', 'Chrome', 'Default', 'Preferences')]);
    f.setPrefs(JSON.stringify({ profile: { name: 'Pessoa 1' }, download: { directory_upgrade: true } }));
    expect(await resolveDownloadsDir(f.deps, cache)).toBe(f.downloads);
    expect(f.calls.folders).toBe(1);
  });

  it('prompt_for_download true: DOWNLOADS_DIR_UNAVAILABLE (relido a cada chamada)', async () => {
    const f = fake();
    const cache = {};
    expect(await resolveDownloadsDir(f.deps, cache)).toBe(f.downloads);
    f.setPrefs(JSON.stringify({ download: { prompt_for_download: true, default_directory: WIN_OTHER } }));
    const e = await caught(resolveDownloadsDir(f.deps, cache));
    noLeak(e);
    expect(e.message).toContain('pergunta onde salvar');
  });

  it('default_directory: o caminho dela no WSL', async () => {
    const f = fake({ prefs: JSON.stringify({ download: { prompt_for_download: false, default_directory: WIN_OTHER } }) });
    expect(await resolveDownloadsDir(f.deps)).toBe(f.other);
    expect(f.calls.wsl).toContain(WIN_OTHER);
    // Uma pasta escolhida que não converte ou não existe: indisponível, nunca a Downloads no lugar.
    const g = fake({ prefs: JSON.stringify({ download: { default_directory: 'E:\\Sumiu Inventado' } }) });
    noLeak(await caught(resolveDownloadsDir(g.deps)));
  });

  it('falhas: powershell, wslpath, leitura, JSON inválido, Downloads ausente ou inexistente', async () => {
    noLeak(await caught(resolveDownloadsDir(fake({ windowsFolders: async () => { throw new Error('powershell.exe falhou (código 1)'); } }).deps)));
    noLeak(await caught(resolveDownloadsDir(fake({ toWslPath: async () => { throw new Error('o wslpath não converteu o caminho'); } }).deps)));
    noLeak(await caught(resolveDownloadsDir(fake({ readText: async () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } }).deps)));
    noLeak(await caught(resolveDownloadsDir(fake({ prefs: '{"download": {' }).deps)));
    noLeak(await caught(resolveDownloadsDir(fake({ windowsFolders: async () => ({ localAppData: WIN_LOCAL, downloads: '' }) }).deps)));
    const f = fake();
    rmSync(f.downloads, { recursive: true });
    noLeak(await caught(resolveDownloadsDir(f.deps)));
  });

  it('parseDownloadPrefs só olha as duas chaves', () => {
    expect(parseDownloadPrefs('{}')).toEqual({ prompt: false });
    expect(parseDownloadPrefs('{"download": {"prompt_for_download": "true", "default_directory": "  "}}')).toEqual({ prompt: false });
    expect(parseDownloadPrefs('{"download": {"prompt_for_download": true, "default_directory": "D:\\\\X"}}')).toEqual({ prompt: true, defaultDirectory: 'D:\\X' });
    expect(() => parseDownloadPrefs('não é json')).toThrow();
  });

  it('parseWindowsFolders: CRLF, BOM, Downloads ausente; sem LocalAppData lança', () => {
    const bom = String.fromCharCode(0xfeff);
    expect(parseWindowsFolders(bom + WIN_LOCAL + '\r\n' + WIN_DL + '\r\n')).toEqual({ localAppData: WIN_LOCAL, downloads: WIN_DL });
    expect(parseWindowsFolders(WIN_LOCAL + '\r\n')).toEqual({ localAppData: WIN_LOCAL, downloads: '' });
    expect(parseWindowsFolders(WIN_LOCAL + '\r\n\r\nlixo')).toEqual({ localAppData: WIN_LOCAL, downloads: '' });
    expect(() => parseWindowsFolders('')).toThrow();
    expect(() => parseWindowsFolders('%LOCALAPPDATA%')).toThrow();
    // O comando é fixo e pergunta só as duas pastas.
    expect(WINDOWS_FOLDERS_COMMAND).toContain("GetFolderPath('LocalApplicationData')");
    expect(WINDOWS_FOLDERS_COMMAND).toContain("NameSpace('shell:Downloads').Self.Path");
  });
});
