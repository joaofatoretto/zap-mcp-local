// Transcrição local das mensagens de voz (sessão 5.1), opcional: o MCP chama o Whisper (whisper/transcribe.py) no virtualenv que o
// scripts/whisper-setup.sh cria. O áudio vai pelo stdin e o texto volta pelo stdout: sem shell, sem caminho nos argumentos e sem
// arquivo com o texto. O stderr do Python é descartado (uma biblioteca poderia escrever caminhos nele) e os erros são só códigos.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const WHISPER_MODELS = ['tiny', 'base', 'small', 'medium', 'large-v3', 'large-v3-turbo'] as const;
/** Prazo de uma transcrição inteira, com a segunda tentativa na CPU (medidas em docs/arquitetura.md). */
export const TRANSCRIBE_TIMEOUT_MS = 10 * 60 * 1000;
/** Maior saída aceita do Python: horas de fala cabem com folga. */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

const SETUP = 'scripts/whisper-setup.sh --model large-v3-turbo --model small';

/** O que cada código quer dizer, para as mensagens do MCP. Os que faltam aqui saem só com o código. */
const REASONS: Record<string, string> = {
  TRANSCRIBE_OFF: 'a transcrição local está desligada (ZAP_TRANSCRIBE=off).',
  TRANSCRIBE_NOT_INSTALLED: 'a transcrição local não está instalada: o usuário pode instalá-la com ' + SETUP + ', na raiz do projeto Zap.',
  TRANSCRIBE_BAD_CONFIG:
    'configuração inválida: ZAP_TRANSCRIBE é auto, cpu, cuda ou off; ZAP_WHISPER_MODEL é auto, ' + WHISPER_MODELS.join(', ') +
    ' ou o caminho absoluto de uma pasta de modelo; ZAP_WHISPER_DIR é um caminho absoluto.',
  MODEL_MISSING: 'o modelo do Whisper não está nesta máquina, e o Zap nunca o baixa sozinho: o usuário pode baixá-lo com ' + SETUP + ', na raiz do projeto Zap.',
  CUDA_FAILED: 'a GPU não conseguiu (sem memória livre ou sem as bibliotecas CUDA), e ZAP_TRANSCRIBE=cuda não deixa usar a CPU.',
  BAD_AUDIO: 'o arquivo não pôde ser lido como áudio.',
  TRANSCRIBE_TIMEOUT: 'passou do tempo máximo.',
};

/** Falha da transcrição: só um código e o motivo fixo dele, nunca caminhos nem conteúdo. */
export class TranscribeError extends Error {
  constructor(readonly code: string) {
    super(REASONS[code] ?? 'a transcrição local falhou.');
    this.name = 'TranscribeError';
  }
}

export interface Transcript {
  text: string;
  /** Idioma detectado ("pt"). */
  language: string;
  /** Nome do modelo, ou "custom" para uma pasta do usuário. */
  model: string;
}

/** O que o Whisper devolveu: a transcrição e a duração do áudio que ele leu. */
export interface Transcription extends Transcript {
  seconds: number;
}

export interface Transcriber {
  /** O modelo que o usuário escolheu, ou null no automático. */
  readonly model: string | null;
  /** Por que não dá para transcrever agora (desligada, não instalada, mal configurada); null quando dá. Não roda nada. */
  unavailable(): TranscribeError | null;
  /** Transcreve um arquivo de áudio local. Rejeita só com TranscribeError. */
  transcribe(path: string): Promise<Transcription>;
}

const outputSchema = z.union([
  z.object({ ok: z.literal(true), text: z.string(), language: z.string().regex(/^[a-z]{2,3}$/), model: z.string().regex(/^[a-z0-9.-]{1,40}$/), seconds: z.number().nonnegative() }),
  z.object({ ok: z.literal(false), code: z.string().regex(/^[A-Z_]{1,40}$/) }),
]);

type Device = 'auto' | 'cuda' | 'cpu';

interface Config {
  device: Device;
  model: string;
  python: string;
}

function readConfig(env: NodeJS.ProcessEnv, home: string): Config | TranscribeError {
  const mode = (env.ZAP_TRANSCRIBE ?? '').trim().toLowerCase() || 'auto';
  if (mode === 'off') return new TranscribeError('TRANSCRIBE_OFF');
  const model = (env.ZAP_WHISPER_MODEL ?? '').trim() || 'auto';
  const dir = (env.ZAP_WHISPER_DIR ?? '').trim() || join(home, '.local', 'share', 'zap', 'whisper');
  const knownModel = model === 'auto' || isAbsolute(model) || (WHISPER_MODELS as readonly string[]).includes(model);
  if ((mode !== 'auto' && mode !== 'cuda' && mode !== 'cpu') || !knownModel || !isAbsolute(dir)) return new TranscribeError('TRANSCRIBE_BAD_CONFIG');
  return { device: mode, model, python: join(dir, 'venv', 'bin', 'python') };
}

/** As variáveis que o Python precisa; o resto do ambiente do MCP (tokens de outros programas) não vai. */
const PASSED_ENV = ['PATH', 'HOME', 'HF_HOME', 'HF_HUB_CACHE', 'XDG_CACHE_HOME', 'LD_LIBRARY_PATH', 'CUDA_VISIBLE_DEVICES'];

/** Roda o Python uma vez. null: ele morreu sem responder (o ctranslate2 aborta o processo com algumas falhas da GPU). */
function runPython(cfg: Config, device: Device, audio: Buffer, env: NodeJS.ProcessEnv, script: string, timeoutMs: number): Promise<Transcription | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(cfg.python, ['-I', '-B', script, '--device', device, '--model', cfg.model], {
      cwd: '/',
      env: Object.fromEntries(PASSED_ENV.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]]]))),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let failed: TranscribeError | undefined;
    const kill = (code: string): void => {
      failed ??= new TranscribeError(code);
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => kill('TRANSCRIBE_TIMEOUT'), timeoutMs);
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_OUTPUT_BYTES) kill('TRANSCRIBE_FAILED');
      else chunks.push(c);
    });
    child.on('error', () => {
      clearTimeout(timer);
      reject(new TranscribeError('TRANSCRIBE_FAILED'));
    });
    child.on('close', () => {
      clearTimeout(timer);
      if (failed) return reject(failed);
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw === '') return resolve(null);
      let out;
      try {
        out = outputSchema.parse(JSON.parse(raw));
      } catch {
        return reject(new TranscribeError('TRANSCRIBE_FAILED'));
      }
      if (!out.ok) return reject(new TranscribeError(out.code));
      resolve({ text: out.text, language: out.language, model: out.model, seconds: out.seconds });
    });
    // O Python pode sair antes de ler tudo (EPIPE): o fim dele é que diz o que houve.
    child.stdin.on('error', () => {});
    child.stdin.end(audio);
  });
}

export interface TranscriberOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  timeoutMs?: number;
}

export function createTranscriber(options: TranscriberOptions = {}): Transcriber {
  const env = options.env ?? process.env;
  const cfg = readConfig(env, options.home ?? homedir());
  // O mesmo caminho a partir de src/ (testes) e de dist/ (bundle).
  const script = fileURLToPath(new URL('../whisper/transcribe.py', import.meta.url));
  let queue: Promise<unknown> = Promise.resolve();
  const unavailable = (): TranscribeError | null => {
    if (cfg instanceof TranscribeError) return cfg;
    return existsSync(cfg.python) ? null : new TranscribeError('TRANSCRIBE_NOT_INSTALLED');
  };
  const run = async (path: string): Promise<Transcription> => {
    const why = unavailable();
    if (why) throw why;
    const { device } = cfg as Config;
    const deadline = Date.now() + (options.timeoutMs ?? TRANSCRIBE_TIMEOUT_MS);
    const audio = await readFile(path).catch(() => {
      throw new TranscribeError('BAD_AUDIO');
    });
    const attempt = (d: Device): Promise<Transcription | null> => runPython(cfg as Config, d, audio, env, script, Math.max(1, deadline - Date.now()));
    const out = (await attempt(device)) ?? (device === 'auto' ? await attempt('cpu') : null);
    if (!out) throw new TranscribeError(device === 'cuda' ? 'CUDA_FAILED' : 'TRANSCRIBE_FAILED');
    return out;
  };
  return {
    model: cfg instanceof TranscribeError || cfg.model === 'auto' ? null : isAbsolute(cfg.model) ? 'custom' : cfg.model,
    unavailable,
    // Uma de cada vez: duas ao mesmo tempo disputam a memória da GPU.
    transcribe(path) {
      const next = queue.then(() => run(path));
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
