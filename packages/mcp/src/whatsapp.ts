import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pingResultSchema } from '@zap/shared';
import type { RpcResponse } from '@zap/shared';
import { BridgeError } from './client';
import type { BridgeClient } from './client';

/**
 * Abrir o WhatsApp do Zap (sessão 0.6): a tool open_whatsapp abre o Chrome do Zap (perfil próprio, scripts/zap-chrome.ps1) no
 * WhatsApp Web quando ele não está aberto, para o Claude nunca precisar pedir isso ao usuário. Uma segunda aba do WhatsApp Web toma a
 * sessão da primeira: por isso nada é aberto quando o WhatsApp pode já estar aberto (responde ao ping, a extensão pode reconectar, ou
 * não dá para saber). Tudo aqui recebe as dependências (o launcher, a checagem de processo, o relógio), para os testes simularem.
 */

/** Prazos e intervalos (ms). Os testes passam valores pequenos. */
export interface OpenWhatsappTiming {
  /** Depois de abrir (ou com a aba aberta e o WhatsApp carregando): até quando esperar o WhatsApp responder pronto. */
  readyDeadlineMs: number;
  /** Com o Chrome do Zap aberto e a extensão desconectada: até quando esperar ela reconectar (ela tenta de novo a cada 30 s no máximo). */
  reconnectDeadlineMs: number;
  /** Intervalo entre consultas ao /health enquanto a extensão não conecta. */
  healthPollMs: number;
  /** Intervalo entre pings (o ping não conta no limite de ritmo). */
  pingPollMs: number;
  /** Depois de uma abertura, não abre de novo por este tempo se o WhatsApp ainda não responde. */
  cooldownMs: number;
}

export const OPEN_WHATSAPP_TIMING: Readonly<OpenWhatsappTiming> = Object.freeze({
  readyDeadlineMs: 90_000,
  reconnectDeadlineMs: 40_000,
  healthPollMs: 1_000,
  pingPollMs: 2_500,
  cooldownMs: 180_000,
});

/** O que a tool precisa do mundo de fora. */
export interface OpenWhatsappDeps {
  /** Roda o launcher do Windows (abre uma janela nova do Chrome do Zap no WhatsApp Web); rejeita com uma mensagem curta. */
  launch(): Promise<void>;
  /** true se há um chrome.exe com o perfil do Zap; rejeita quando não dá para saber. */
  zapChromeRunning(): Promise<boolean>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export type OpenWhatsappOutcome =
  /** O WhatsApp já respondia (ou respondeu depois que a extensão reconectou, ou que a página terminou de carregar); nada foi aberto. */
  | { outcome: 'alreadyOpen'; opened: false; reconnected?: true }
  /** Abriu o Chrome do Zap e o WhatsApp Web responde pronto. */
  | { outcome: 'opened'; opened: true }
  /** Abriu, a aba responde, mas o WhatsApp Web não terminou de carregar no prazo (talvez peça o QR code). */
  | { outcome: 'openedNotReady'; opened: true }
  /** Mandou abrir, mas a extensão nunca conectou ou o ping nunca deu certo no prazo. */
  | { outcome: 'openedNoAnswer'; opened: true }
  /** A aba do WhatsApp já estava aberta, mas não terminou de carregar no prazo; nada foi aberto. */
  | { outcome: 'notReady'; opened: false }
  /** O Chrome do Zap está aberto e a extensão não conectou no prazo; nada foi aberto. */
  | { outcome: 'extensionNotConnected'; opened: false }
  /** Não deu para saber se o Chrome do Zap está aberto; nada foi aberto. */
  | { outcome: 'cannotCheck'; opened: false; message: string }
  /** Uma abertura recente ainda não respondeu; nada foi aberto de novo. */
  | { outcome: 'recentlyOpened'; opened: false; sinceSeconds: number }
  /** O launcher falhou (talvez o Chrome tenha aberto mesmo assim). */
  | { outcome: 'launchFailed'; opened: false; message: string }
  /** Erro da bridge ou da extensão que abrir não resolve (bridge fora do ar, token, content script, tempo); nada foi aberto. */
  | { outcome: 'error'; opened: false; code: string; message: string };

/** Erros do ping que dizem que a extensão não está conectada à bridge. */
const NOT_CONNECTED_CODES: ReadonlySet<string> = new Set(['EXTENSION_NOT_CONNECTED', 'EXTENSION_DISCONNECTED']);

type PingState =
  | { kind: 'ready' }
  | { kind: 'loading' }
  | { kind: 'noTab' }
  | { kind: 'notConnected' }
  | { kind: 'error'; code: string; message: string };

async function pingState(client: BridgeClient): Promise<PingState> {
  let r: RpcResponse;
  try {
    r = await client.rpc('ping');
  } catch (err) {
    if (err instanceof BridgeError) return { kind: 'error', code: err.code, message: err.message };
    return { kind: 'error', code: 'UNEXPECTED', message: 'Erro inesperado: ' + (err as Error).message };
  }
  if (!r.ok) {
    if (r.error.code === 'NO_WHATSAPP_TAB') return { kind: 'noTab' };
    if (NOT_CONNECTED_CODES.has(r.error.code)) return { kind: 'notConnected' };
    return { kind: 'error', code: r.error.code, message: r.error.message };
  }
  const parsed = pingResultSchema.safeParse(r.result);
  if (!parsed.success) return { kind: 'error', code: 'BAD_REPLY', message: 'O ping voltou fora do formato esperado.' };
  return { kind: parsed.data.whatsappReady ? 'ready' : 'loading' };
}

async function extensionConnected(client: BridgeClient): Promise<boolean> {
  try {
    return (await client.health()).extensionConnected === true;
  } catch {
    return false;
  }
}

/** Estado do módulo: uma abertura de cada vez, e a hora da última. */
let inFlight: Promise<OpenWhatsappOutcome> | undefined;
let lastLaunchAt: number | undefined;

/** Só para os testes: esquece a chamada em andamento e a última abertura. */
export function resetOpenWhatsappState(): void {
  inFlight = undefined;
  lastLaunchAt = undefined;
}

/**
 * Abre o WhatsApp Web no Chrome do Zap se ele não estiver aberto (veja OpenWhatsappOutcome). Uma chamada por vez: uma segunda, enquanto
 * a primeira roda, espera o mesmo resultado (nunca uma segunda abertura).
 */
export function openWhatsapp(client: BridgeClient, deps: OpenWhatsappDeps, timing: Partial<OpenWhatsappTiming> = {}): Promise<OpenWhatsappOutcome> {
  if (inFlight) return inFlight;
  const pending = runOpen(client, deps, { ...OPEN_WHATSAPP_TIMING, ...timing });
  inFlight = pending;
  const clear = () => {
    if (inFlight === pending) inFlight = undefined;
  };
  pending.then(clear, clear);
  return pending;
}

async function runOpen(client: BridgeClient, deps: OpenWhatsappDeps, t: OpenWhatsappTiming): Promise<OpenWhatsappOutcome> {
  const first = await pingState(client);
  switch (first.kind) {
    case 'ready':
      return { outcome: 'alreadyOpen', opened: false };
    case 'loading':
      // A aba existe e o WhatsApp está carregando: abrir outra tomaria a sessão. Só espera.
      return waitLoading(client, deps, t, false);
    case 'noTab':
      // A extensão está conectada (o Chrome do Zap está aberto) e não há aba do WhatsApp: abrir é seguro.
      return launchAndWait(client, deps, t);
    case 'error':
      return { outcome: 'error', opened: false, code: first.code, message: first.message };
    case 'notConnected':
      break;
  }
  // Extensão desconectada: o Chrome do Zap pode estar aberto (com o WhatsApp) e a extensão só reconectando.
  let running: boolean;
  try {
    running = await deps.zapChromeRunning();
  } catch (err) {
    return { outcome: 'cannotCheck', opened: false, message: shortMessage(err) };
  }
  if (!running) return launchAndWait(client, deps, t);
  const deadline = deps.now() + t.reconnectDeadlineMs;
  for (;;) {
    if (await extensionConnected(client)) {
      const s = await pingState(client);
      if (s.kind === 'ready') return { outcome: 'alreadyOpen', opened: false, reconnected: true };
      if (s.kind === 'loading') return waitLoading(client, deps, t, true);
      if (s.kind === 'noTab') return launchAndWait(client, deps, t);
      if (s.kind === 'error') return { outcome: 'error', opened: false, code: s.code, message: s.message };
      // notConnected: caiu de novo entre o /health e o ping; segue esperando.
    }
    if (deps.now() >= deadline) return { outcome: 'extensionNotConnected', opened: false };
    await deps.sleep(t.healthPollMs);
  }
}

/** A aba do WhatsApp existe mas não está pronta: espera sem abrir nada. */
async function waitLoading(client: BridgeClient, deps: OpenWhatsappDeps, t: OpenWhatsappTiming, reconnected: boolean): Promise<OpenWhatsappOutcome> {
  const deadline = deps.now() + t.readyDeadlineMs;
  for (;;) {
    if (deps.now() >= deadline) return { outcome: 'notReady', opened: false };
    await deps.sleep(t.pingPollMs);
    const s = await pingState(client);
    if (s.kind === 'ready') return reconnected ? { outcome: 'alreadyOpen', opened: false, reconnected: true } : { outcome: 'alreadyOpen', opened: false };
    if (s.kind === 'error') return { outcome: 'error', opened: false, code: s.code, message: s.message };
    // loading, noTab (a aba fechou?) ou notConnected: nunca abre daqui; espera até o prazo.
  }
}

/** Abre (se não abriu há pouco) e espera a extensão conectar e o WhatsApp responder pronto. */
async function launchAndWait(client: BridgeClient, deps: OpenWhatsappDeps, t: OpenWhatsappTiming): Promise<OpenWhatsappOutcome> {
  const start = deps.now();
  if (lastLaunchAt !== undefined && start - lastLaunchAt < t.cooldownMs) {
    return { outcome: 'recentlyOpened', opened: false, sinceSeconds: Math.max(0, Math.round((start - lastLaunchAt) / 1000)) };
  }
  // Marcada antes do launcher: uma falha por tempo pode ter aberto a janela mesmo assim.
  lastLaunchAt = start;
  try {
    await deps.launch();
  } catch (err) {
    return { outcome: 'launchFailed', opened: false, message: shortMessage(err) };
  }
  const deadline = start + t.readyDeadlineMs;
  let sawLoading = false;
  for (;;) {
    const connected = await extensionConnected(client);
    if (connected) {
      const s = await pingState(client);
      if (s.kind === 'ready') return { outcome: 'opened', opened: true };
      if (s.kind === 'loading') sawLoading = true;
      // noTab (a aba ainda não registrou), notConnected, erro passageiro (CONTENT_SCRIPT_UNAVAILABLE, TIMEOUT): espera até o prazo.
    }
    if (deps.now() >= deadline) return sawLoading ? { outcome: 'openedNotReady', opened: true } : { outcome: 'openedNoAnswer', opened: true };
    await deps.sleep(connected ? t.pingPollMs : t.healthPollMs);
  }
}

/** Uma linha curta, sem pilha. */
function shortMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  const line = m.split('\n')[0]?.trim() ?? '';
  return line.length > 200 ? line.slice(0, 200) + '…' : line || 'falha sem mensagem';
}

// Dependências reais -------------------------------------------------------------------------------

/** O launcher, relativo à raiz do repositório. */
export const ZAP_CHROME_SCRIPT = 'scripts/zap-chrome.ps1';
const LAUNCH_TIMEOUT_MS = 30_000;

/**
 * Raiz do repositório do Zap: o bundle fica em packages/mcp/dist/index.js e o fonte em packages/mcp/src/*.ts, os dois três níveis abaixo.
 */
export function zapRepoRoot(moduleUrl: string = import.meta.url): string {
  return resolve(dirname(fileURLToPath(moduleUrl)), '..', '..', '..');
}

/**
 * Os argumentos do powershell.exe: sempre os mesmos, nada vem da tool nem do ambiente. 'open' abre o WhatsApp Web numa janela nova do
 * Chrome do Zap; 'running' só diz se o Chrome do Zap está aberto (-Running).
 */
export function powershellArgs(winScriptPath: string, mode: 'open' | 'running'): string[] {
  return ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', winScriptPath, ...(mode === 'running' ? ['-Running'] : [])];
}

/** Lê o -Running: 'running' ou 'not-running' na última linha; qualquer outra coisa é não saber. */
export function parseRunning(stdout: string): boolean {
  const last = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0).pop();
  if (last === 'running') return true;
  if (last === 'not-running') return false;
  throw new Error('o -Running do launcher respondeu fora do esperado');
}

function run(file: string, args: string[], cwd?: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', timeout: LAUNCH_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024, ...(cwd ? { cwd } : {}) },
      (err, stdout) => {
        if (!err) return resolvePromise(stdout);
        // Nunca a saída do PowerShell (pode ter caminhos com o usuário do Windows): só o motivo.
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        if (e.code === 'ENOENT') return reject(new Error(file + ' não encontrado (o MCP do Zap precisa rodar no WSL)'));
        if (e.killed) return reject(new Error(file + ' passou do tempo (' + LAUNCH_TIMEOUT_MS / 1000 + ' s)'));
        reject(new Error(file + ' falhou' + (typeof e.code === 'number' ? ' (código ' + e.code + ')' : '')));
      },
    );
  });
}

async function windowsScriptPath(root: string): Promise<string> {
  const script = join(root, ZAP_CHROME_SCRIPT);
  if (!existsSync(script)) throw new Error(ZAP_CHROME_SCRIPT + ' não encontrado no repositório do Zap');
  const win = (await run('wslpath', ['-w', script])).trim();
  if (!win) throw new Error('wslpath não converteu o caminho do launcher');
  return win;
}

/** As dependências reais: o launcher pelo powershell.exe do Windows (execFile, nunca um shell), com cwd /mnt/c. */
export function defaultOpenWhatsappDeps(root: string = zapRepoRoot()): OpenWhatsappDeps {
  return {
    launch: async () => {
      await run('powershell.exe', powershellArgs(await windowsScriptPath(root), 'open'), '/mnt/c');
    },
    zapChromeRunning: async () => parseRunning(await run('powershell.exe', powershellArgs(await windowsScriptPath(root), 'running'), '/mnt/c')),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  };
}
