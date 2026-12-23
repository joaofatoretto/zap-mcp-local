import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TranscribeError, WHISPER_MODELS, createTranscriber } from '../src/transcribe';

// Um "Python" falso (um script de shell no lugar do venv/bin/python): nada de Whisper, GPU nem rede. Dados inventados.
let root: string;
let audio: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zap-tr-'));
  audio = join(root, 'a.ogg');
  writeFileSync(audio, 'OggS audio inventado');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Instala o Python falso com esse corpo; $ROOT é a pasta do teste. */
function install(body: string): void {
  const bin = join(root, 'venv', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'python'), '#!/bin/sh\nROOT=' + root + '\n' + body + '\n');
  chmodSync(join(bin, 'python'), 0o755);
}
const make = (env: NodeJS.ProcessEnv = {}, timeoutMs?: number) =>
  createTranscriber({ env: { PATH: process.env.PATH, ZAP_WHISPER_DIR: root, ...env }, home: root, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
const answer = (o: object): string => "printf '%s\\n' '" + JSON.stringify(o) + "'";
const OK = answer({ ok: true, text: 'Olá, tudo bem?', language: 'pt', model: 'small', device: 'cpu', seconds: 3 });
const codeOf = async (p: Promise<unknown>): Promise<string> => {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(TranscribeError);
  return (err as TranscribeError).code;
};

describe('configuração', () => {
  it('sem o virtualenv: não instalada, com o comando para instalar', () => {
    const why = make().unavailable();
    expect(why?.code).toBe('TRANSCRIBE_NOT_INSTALLED');
    expect(why?.message).toContain('scripts/whisper-setup.sh');
    expect(createTranscriber({ env: {}, home: root }).unavailable()?.code).toBe('TRANSCRIBE_NOT_INSTALLED');
  });

  it('ZAP_TRANSCRIBE=off desliga mesmo instalada; valores inválidos são recusados', () => {
    install(OK);
    expect(make().unavailable()).toBeNull();
    expect(make({ ZAP_TRANSCRIBE: 'off' }).unavailable()?.code).toBe('TRANSCRIBE_OFF');
    for (const env of [{ ZAP_TRANSCRIBE: 'talvez' }, { ZAP_WHISPER_MODEL: '../modelo' }, { ZAP_WHISPER_MODEL: '--device' }, { ZAP_WHISPER_DIR: 'relativo' }]) {
      expect(make(env).unavailable()?.code, JSON.stringify(env)).toBe('TRANSCRIBE_BAD_CONFIG');
    }
  });

  it('model: null no automático, o nome escolhido, ou custom para uma pasta', () => {
    expect(make().model).toBeNull();
    expect(make({ ZAP_WHISPER_MODEL: 'large-v3' }).model).toBe('large-v3');
    expect(make({ ZAP_WHISPER_MODEL: '/modelos/meu' }).model).toBe('custom');
  });

  it('os modelos aceitos são os que o Python conhece', () => {
    const py = readFileSync(new URL('../whisper/transcribe.py', import.meta.url), 'utf8');
    const repos = py.slice(py.indexOf('REPOS = {'), py.indexOf('}', py.indexOf('REPOS = {')));
    expect([...repos.matchAll(/^ {4}"([^"]+)":/gm)].map((m) => m[1])).toEqual([...WHISPER_MODELS]);
  });
});

describe('transcrever', () => {
  it('o áudio vai pelo stdin, nunca o caminho; só as variáveis necessárias passam; o texto volta', async () => {
    install('cat > "$ROOT/stdin"; echo "$@" > "$ROOT/args"; env > "$ROOT/env"; ' + OK);
    const out = await make({ ZAP_WHISPER_MODEL: 'small', ZAP_TRANSCRIBE: 'cpu', TOKEN_INVENTADO: 'segredo' }).transcribe(audio);
    expect(out).toEqual({ text: 'Olá, tudo bem?', language: 'pt', model: 'small', seconds: 3 });
    expect(readFileSync(join(root, 'stdin'), 'utf8')).toBe('OggS audio inventado');
    const args = readFileSync(join(root, 'args'), 'utf8');
    expect(args).toContain('--device cpu --model small');
    expect(args).not.toContain('a.ogg');
    expect(readFileSync(join(root, 'env'), 'utf8')).not.toContain('segredo');
  });

  it('um código do Python vira TranscribeError; o stderr dele não aparece', async () => {
    install('cat > /dev/null; echo "conteudo no stderr" >&2; ' + answer({ ok: false, code: 'MODEL_MISSING' }) + '; exit 1');
    const err = await make().transcribe(audio).catch((e: unknown) => e as TranscribeError);
    expect(err).toMatchObject({ code: 'MODEL_MISSING' });
    expect((err as Error).message).toContain('nunca o baixa sozinho');
    expect((err as Error).message).not.toContain('stderr');
  });

  it('saída que não é a esperada: TRANSCRIBE_FAILED, sem repetir a saída', async () => {
    install('cat > /dev/null; echo "texto solto inventado"');
    const err = await make().transcribe(audio).catch((e: unknown) => e as TranscribeError);
    expect(err).toMatchObject({ code: 'TRANSCRIBE_FAILED' });
    expect((err as Error).message).not.toContain('inventado');
  });

  it('o processo morre sem responder: no automático tenta de novo na CPU; com cuda, não', async () => {
    install('cat > /dev/null; echo "$5" >> "$ROOT/devices"; case "$5" in cpu) ' + OK + ';; *) kill -ABRT $$;; esac');
    expect((await make().transcribe(audio)).text).toBe('Olá, tudo bem?');
    expect(readFileSync(join(root, 'devices'), 'utf8')).toBe('auto\ncpu\n');
    expect(await codeOf(make({ ZAP_TRANSCRIBE: 'cuda' }).transcribe(audio))).toBe('CUDA_FAILED');
  });

  it('passou do prazo: o processo é encerrado', async () => {
    install('exec sleep 30');
    const t0 = Date.now();
    expect(await codeOf(make({}, 200).transcribe(audio))).toBe('TRANSCRIBE_TIMEOUT');
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('uma de cada vez, e uma falha não trava a fila', async () => {
    install('cat > /dev/null; if [ -e "$ROOT/lock" ]; then touch "$ROOT/overlap"; fi; touch "$ROOT/lock"; sleep 0.2; rm "$ROOT/lock"; ' + OK);
    const t = make();
    const all = await Promise.allSettled([t.transcribe(audio), t.transcribe(join(root, 'nao-existe.ogg')), t.transcribe(audio)]);
    expect(all.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(existsSync(join(root, 'overlap'))).toBe(false);
  });
});

// Só com um áudio dado à mão e a instalação de verdade (scripts/whisper-setup.sh):
//   ZAP_WHISPER_TEST_AUDIO=/caminho/fala.ogg pnpm --filter @zap/mcp exec vitest run test/transcribe.test.ts
const realAudio = process.env.ZAP_WHISPER_TEST_AUDIO;
describe.skipIf(!realAudio)('Whisper de verdade (opcional)', () => {
  it('transcreve o áudio dado', { timeout: 300_000 }, async () => {
    const out = await createTranscriber().transcribe(realAudio!);
    expect(out.text.length).toBeGreaterThan(0);
    expect(WHISPER_MODELS).toContain(out.model);
  });
});
