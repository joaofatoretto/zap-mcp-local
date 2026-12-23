import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorCode, Method, pingResultSchema } from '@zap/shared';
import type { RpcResponse } from '@zap/shared';
import { resolveConfigDir } from '@zap/shared/node';
import { BridgeError } from './client';
import type { BridgeClient } from './client';
import { claimLaunch, releaseLaunch } from './launchclaim';
import type { LaunchClaim } from './launchclaim';

/**
 * Abrir o WhatsApp do Zap (sessão 0.6): a tool open_whatsapp abre o Chrome do Zap (perfil próprio, scripts/zap-chrome.ps1) no
 * WhatsApp Web quando ele não está aberto, para o Claude nunca precisar pedir isso ao usuário. Uma segunda aba do WhatsApp Web toma a
 * sessão da primeira: por isso nada é aberto quando o WhatsApp pode já estar aberto (responde ao ping, a extensão pode reconectar, ou
 * não dá para saber). Tudo aqui recebe as dependências (o launcher, a checagem de processo, o relógio), para os testes simularem.
 */

/** Prazos e intervalos (ms). Os testes passam valores pequenos. */
export interface OpenWhatsappTiming {
  /** Prazo da chamada inteira: toda fase (a conferência do processo e o launcher inclusive) cabe nele. */
  totalDeadlineMs: number;
  /** Depois de abrir (ou com a aba aberta e o WhatsApp carregando): até quando esperar o WhatsApp responder pronto. */
  readyDeadlineMs: number;
  /** Com o Chrome do Zap aberto e a extensão desconectada: até quando esperar ela reconectar (ela tenta de novo a cada 30 s no máximo). */
  reconnectDeadlineMs: number;
  /** Intervalo entre consultas ao /health enquanto a extensão não conecta. */
  healthPollMs: number;
  /** Intervalo entre pings (o ping não conta no limite de ritmo). */
  pingPollMs: number;
  /** Depois de uma abertura (deste ou de outro processo, pela reserva em arquivo), ninguém abre de novo por este tempo. */
  cooldownMs: number;
  /** Sem pelo menos este tempo sobrando no prazo da chamada, não abre (abriria sem poder esperar o WhatsApp). */
  minLaunchLeftMs: number;
}

export const OPEN_WHATSAPP_TIMING: Readonly<OpenWhatsappTiming> = Object.freeze({
  totalDeadlineMs: 110_000,
  readyDeadlineMs: 90_000,
  reconnectDeadlineMs: 40_000,
  healthPollMs: 1_000,
  pingPollMs: 2_500,
  cooldownMs: 180_000,
  minLaunchLeftMs: 20_000,
});

/** O que a tool precisa do mundo de fora. */
export interface OpenWhatsappDeps {
  /** Roda o launcher do Windows (abre uma janela nova do Chrome do Zap no WhatsApp Web); rejeita com uma mensagem curta. */
  launch(): Promise<void>;
  /** true se há um chrome.exe com o perfil do Zap; rejeita quando não dá para saber. */
  zapChromeRunning(): Promise<boolean>;
  /**
   * Reserva a abertura, entre processos (veja launchclaim.ts), logo antes do launcher. Nunca lança: ok, uma reserva recente de outro
   * (ou nossa), ou um erro do sistema de arquivos (aí não abre).
   */
  claimLaunch(nowMs: number, cooldownMs: number): LaunchClaim;
  /** Solta a reserva feita em claimedAtMs, se ela ainda é a nossa (depois de uma abertura que respondeu pronta, ou de não abrir). Nunca lança. */
  releaseLaunch(claimedAtMs: number): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export type OpenWhatsappOutcome =
  /** O WhatsApp já respondia (ou respondeu depois que a extensão reconectou, ou que a página terminou de carregar); nada foi aberto. */
  | { outcome: 'alreadyOpen'; opened: false; reconnected?: true }
  /** O Chrome tinha descartado a aba do WhatsApp (sessão 0.7): ela foi acordada e responde pronta; nada foi aberto. */
  | { outcome: 'awakened'; opened: false }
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
  /** Uma abertura recente (deste ou de outro processo) ainda não respondeu no prazo; nada foi aberto de novo. */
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
  | { kind: 'discarded' }
  | { kind: 'notConnected' }
  /** O prazo da chamada acabou antes da resposta: conta como sem resposta. */
  | { kind: 'timeout' }
  | { kind: 'error'; code: string; message: string };

const TIMED_OUT = Symbol('timeout');

/** A promessa ou TIMED_OUT, o que vier antes de ms (a promessa segue sozinha; o resultado dela é ignorado). */
function within<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  if (ms <= 0) {
    p.catch(() => undefined);
    return Promise.resolve(TIMED_OUT);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((r) => {
    timer = setTimeout(() => r(TIMED_OUT), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/** Uma chamada: o prazo total e os deps. Cada consulta corre contra o tempo que sobra. */
interface Ctx {
  client: BridgeClient;
  deps: OpenWhatsappDeps;
  t: OpenWhatsappTiming;
  /** Fim da chamada inteira (relógio de deps.now). */
  end: number;
}

const left = (c: Ctx): number => c.end - c.deps.now();
/** O prazo de uma fase: o dela ou o da chamada, o que vier antes. */
const phaseDeadline = (c: Ctx, ms: number): number => Math.min(c.deps.now() + ms, c.end);

async function pingState(c: Ctx): Promise<PingState> {
  let r: RpcResponse | typeof TIMED_OUT;
  try {
    r = await within(c.client.rpc('ping'), left(c));
  } catch (err) {
    if (err instanceof BridgeError) return { kind: 'error', code: err.code, message: err.message };
    return { kind: 'error', code: 'UNEXPECTED', message: 'Erro inesperado: ' + (err as Error).message };
  }
  if (r === TIMED_OUT) return { kind: 'timeout' };
  if (!r.ok) {
    if (r.error.code === 'NO_WHATSAPP_TAB') return { kind: 'noTab' };
    if (r.error.code === ErrorCode.WHATSAPP_TAB_DISCARDED) return { kind: 'discarded' };
    if (NOT_CONNECTED_CODES.has(r.error.code)) return { kind: 'notConnected' };
    return { kind: 'error', code: r.error.code, message: r.error.message };
  }
  const parsed = pingResultSchema.safeParse(r.result);
  if (!parsed.success) return { kind: 'error', code: 'BAD_REPLY', message: 'O ping voltou fora do formato esperado.' };
  return { kind: parsed.data.whatsappReady ? 'ready' : 'loading' };
}

async function extensionConnected(c: Ctx): Promise<boolean> {
  try {
    const h = await within(c.client.health(), left(c));
    return h !== TIMED_OUT && h.extensionConnected === true;
  } catch {
    return false;
  }
}

/** Dorme ms, sem passar do fim da chamada. */
const nap = (c: Ctx, ms: number): Promise<void> => c.deps.sleep(Math.max(0, Math.min(ms, left(c))));

/** Estado do módulo: uma abertura de cada vez neste processo (entre processos, a reserva em arquivo). */
let inFlight: Promise<OpenWhatsappOutcome> | undefined;

/** Só para os testes: esquece a chamada em andamento. */
export function resetOpenWhatsappState(): void {
  inFlight = undefined;
}

/**
 * Abre o WhatsApp Web no Chrome do Zap se ele não estiver aberto (veja OpenWhatsappOutcome). Uma chamada por vez neste processo: uma
 * segunda, enquanto a primeira roda, espera o mesmo resultado; entre processos, só quem ganha a reserva em arquivo abre. Tudo cabe no
 * prazo totalDeadlineMs.
 */
export function openWhatsapp(client: BridgeClient, deps: OpenWhatsappDeps, timing: Partial<OpenWhatsappTiming> = {}): Promise<OpenWhatsappOutcome> {
  if (inFlight) return inFlight;
  const t = { ...OPEN_WHATSAPP_TIMING, ...timing };
  const pending = runOpen({ client, deps, t, end: deps.now() + t.totalDeadlineMs });
  inFlight = pending;
  const clear = () => {
    if (inFlight === pending) inFlight = undefined;
  };
  pending.then(clear, clear);
  return pending;
}

const timeoutError = (): OpenWhatsappOutcome => ({
  outcome: 'error', opened: false, code: 'TIMEOUT', message: 'A bridge ou a extensão não respondeu ao ping dentro do prazo do open_whatsapp.',
});

async function runOpen(c: Ctx): Promise<OpenWhatsappOutcome> {
  const first = await pingState(c);
  switch (first.kind) {
    case 'ready':
      return { outcome: 'alreadyOpen', opened: false };
    case 'loading':
      // A aba existe e o WhatsApp está carregando: abrir outra tomaria a sessão. Só espera.
      return waitWithoutLaunch(c, false, { outcome: 'notReady', opened: false });
    case 'noTab':
      // A extensão está conectada (o Chrome do Zap está aberto) e não há aba do WhatsApp: abrir é seguro.
      return launchAndWait(c);
    case 'discarded':
      return wakeAndWait(c);
    case 'timeout':
      return timeoutError();
    case 'error':
      return { outcome: 'error', opened: false, code: first.code, message: first.message };
    case 'notConnected':
      break;
  }
  // Extensão desconectada: o Chrome do Zap pode estar aberto (com o WhatsApp) e a extensão só reconectando. A conferência tem o
  // próprio prazo (30 s), mas conta no da chamada.
  let running: boolean | typeof TIMED_OUT;
  try {
    running = await within(c.deps.zapChromeRunning(), left(c));
  } catch (err) {
    return { outcome: 'cannotCheck', opened: false, message: shortMessage(err) };
  }
  if (running === TIMED_OUT) return { outcome: 'cannotCheck', opened: false, message: 'a conferência do processo passou do prazo' };
  if (!running) return launchAndWait(c);
  const deadline = phaseDeadline(c, c.t.reconnectDeadlineMs);
  for (;;) {
    if (await extensionConnected(c)) {
      const s = await pingState(c);
      if (s.kind === 'ready') return { outcome: 'alreadyOpen', opened: false, reconnected: true };
      if (s.kind === 'loading') return waitWithoutLaunch(c, true, { outcome: 'notReady', opened: false });
      if (s.kind === 'noTab') return launchAndWait(c);
      if (s.kind === 'discarded') return wakeAndWait(c);
      if (s.kind === 'error') return { outcome: 'error', opened: false, code: s.code, message: s.message };
      // notConnected (caiu de novo entre o /health e o ping) ou timeout: segue esperando.
    }
    if (c.deps.now() >= deadline) return { outcome: 'extensionNotConnected', opened: false };
    await nap(c, c.t.healthPollMs);
  }
}

/**
 * Espera o WhatsApp ficar pronto sem abrir nada (a aba existe e carrega, ou outro abriu há pouco), até o prazo de pronto (ou o da
 * chamada): pronto → alreadyOpen; no prazo → atDeadline. Nunca abre daqui, nem se o ping passar a dizer que não há aba.
 */
async function waitWithoutLaunch(c: Ctx, reconnected: boolean, atDeadline: OpenWhatsappOutcome): Promise<OpenWhatsappOutcome> {
  const deadline = phaseDeadline(c, c.t.readyDeadlineMs);
  for (;;) {
    if (c.deps.now() >= deadline) return atDeadline;
    await nap(c, c.t.pingPollMs);
    if (!(await extensionConnected(c))) continue;
    const s = await pingState(c);
    if (s.kind === 'ready') return reconnected ? { outcome: 'alreadyOpen', opened: false, reconnected: true } : { outcome: 'alreadyOpen', opened: false };
    if (s.kind === 'discarded') return wakeAndWait(c);
    if (s.kind === 'error') return { outcome: 'error', opened: false, code: s.code, message: s.message };
    // loading, noTab (a aba fechou ou ainda não registrou), notConnected ou timeout: espera até o prazo.
  }
}

/**
 * A aba do WhatsApp existe, mas o Chrome a descartou: acorda essa aba (wake_tab, na extensão) e espera ela carregar. Nunca abre outra.
 * Duas sessões ao mesmo tempo não atrapalham: a segunda acha a aba já viva.
 */
async function wakeAndWait(c: Ctx): Promise<OpenWhatsappOutcome> {
  let r: RpcResponse | typeof TIMED_OUT;
  try {
    r = await within(c.client.rpc(Method.wake_tab), left(c));
  } catch (err) {
    return { outcome: 'error', opened: false, code: err instanceof BridgeError ? err.code : 'UNEXPECTED', message: shortMessage(err) };
  }
  if (r === TIMED_OUT) return timeoutError();
  if (!r.ok) return { outcome: 'error', opened: false, code: r.error.code, message: r.error.message };
  const deadline = phaseDeadline(c, c.t.readyDeadlineMs);
  for (;;) {
    const s = await pingState(c);
    if (s.kind === 'ready') return { outcome: 'awakened', opened: false };
    // Recarregando: sem content script por enquanto (erro passageiro), carregando, ou a extensão reconectando.
    if (c.deps.now() >= deadline) return { outcome: 'notReady', opened: false };
    await nap(c, c.t.pingPollMs);
  }
}

/** Reserva a abertura (entre processos), abre e espera a extensão conectar e o WhatsApp responder pronto. */
async function launchAndWait(c: Ctx): Promise<OpenWhatsappOutcome> {
  if (left(c) < c.t.minLaunchLeftMs) {
    return {
      outcome: 'error', opened: false, code: 'TIMEOUT',
      message: 'Não sobrou tempo no prazo do open_whatsapp para abrir o Chrome do Zap e esperar o WhatsApp; nada foi aberto. Chame open_whatsapp de novo.',
    };
  }
  const start = c.deps.now();
  const claim = c.deps.claimLaunch(start, c.t.cooldownMs);
  if (!claim.ok) {
    if (!claim.fresh) return { outcome: 'cannotCheck', opened: false, message: claim.message };
    // Alguém (outra sessão, o pnpm chrome ou esta mesma) abriu há pouco: não abre de novo; espera aquela abertura responder.
    const since = claim.sinceMs;
    return waitWithoutLaunch(c, false, { outcome: 'recentlyOpened', opened: false, sinceSeconds: Math.round((since + (c.deps.now() - start)) / 1000) });
  }
  // Com a reserva na mão, confere de novo: outro processo pode ter aberto, visto o WhatsApp pronto e soltado a reserva entre o nosso
  // primeiro ping e a reserva. Se já há aba (pronta, carregando ou com erro), solta a nossa e não abre.
  const again = await pingState(c);
  if (again.kind !== 'noTab' && again.kind !== 'notConnected') {
    c.deps.releaseLaunch(start);
    if (again.kind === 'ready') return { outcome: 'alreadyOpen', opened: false };
    if (again.kind === 'loading') return waitWithoutLaunch(c, false, { outcome: 'notReady', opened: false });
    if (again.kind === 'discarded') return wakeAndWait(c);
    if (again.kind === 'timeout') return timeoutError();
    return { outcome: 'error', opened: false, code: again.code, message: again.message };
  }
  // A reserva fica mesmo se o launcher falhar: uma falha por tempo pode ter aberto a janela. Só sai quando o WhatsApp responde pronto.
  let launched: void | typeof TIMED_OUT;
  try {
    launched = await within(c.deps.launch(), left(c));
  } catch (err) {
    return { outcome: 'launchFailed', opened: false, message: shortMessage(err) };
  }
  if (launched === TIMED_OUT) return { outcome: 'openedNoAnswer', opened: true };
  const deadline = Math.min(start + c.t.readyDeadlineMs, c.end);
  let sawLoading = false;
  for (;;) {
    const connected = await extensionConnected(c);
    if (connected) {
      const s = await pingState(c);
      if (s.kind === 'ready') {
        c.deps.releaseLaunch(start);
        return { outcome: 'opened', opened: true };
      }
      if (s.kind === 'loading') sawLoading = true;
      // noTab (a aba ainda não registrou), notConnected, timeout, erro passageiro (CONTENT_SCRIPT_UNAVAILABLE, TIMEOUT): espera até o prazo.
    }
    if (c.deps.now() >= deadline) return sawLoading ? { outcome: 'openedNotReady', opened: true } : { outcome: 'openedNoAnswer', opened: true };
    await nap(c, connected ? c.t.pingPollMs : c.t.healthPollMs);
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
 * Tudo o que o launcher pode receber: nada além disto chega a ele, então o caminho normal nunca abre o Chrome com outras opções (uma
 * porta de depuração, por exemplo). 'open' abre o WhatsApp Web numa janela nova do Chrome do Zap; 'running' só diz se ele está aberto
 * (-Running); os outros são do pnpm chrome.
 */
const LAUNCHER_ARGS = {
  open: [], running: ['-Running'], shortcut: ['-Shortcut'], dryRun: ['-DryRun'], shortcutDryRun: ['-Shortcut', '-DryRun'],
} as const;
export type LauncherMode = keyof typeof LAUNCHER_ARGS;

/** Os argumentos do powershell.exe: sempre os mesmos por modo, nada vem da tool nem do ambiente. */
export function powershellArgs(winScriptPath: string, mode: LauncherMode): string[] {
  return ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', winScriptPath, ...LAUNCHER_ARGS[mode]];
}

/** Lê o -Running: 'running' ou 'not-running' na última linha; qualquer outra coisa é não saber. */
export function parseRunning(stdout: string): boolean {
  const last = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0).pop();
  if (last === 'running') return true;
  if (last === 'not-running') return false;
  if (last === 'unknown') throw new Error('o Windows não mostrou a linha de comando de algum chrome.exe desta sessão');
  throw new Error('o -Running do launcher respondeu fora do esperado');
}

/** O -Running escreve uma linha debug-port antes da resposta quando o Chrome do Zap roda com a porta de depuração (sessão 0.7). */
export function parseDebugPort(stdout: string): boolean {
  return parseRunning(stdout) && stdout.split(/\r?\n/).some((l) => l.trim() === 'debug-port');
}

function run(file: string, args: string[], cwd?: string, timeoutMs: number = LAUNCH_TIMEOUT_MS): Promise<string> {
  // Sem a pasta, o execFile também dá ENOENT, que pareceria o programa faltando.
  if (cwd && !existsSync(cwd)) return Promise.reject(new Error(cwd + ' não existe: o MCP do Zap precisa rodar no WSL com o disco C montado'));
  return new Promise((resolvePromise, reject) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024, ...(cwd ? { cwd } : {}) },
      (err, stdout) => {
        if (!err) return resolvePromise(stdout);
        // Nunca a saída do PowerShell (pode ter caminhos com o usuário do Windows): só o motivo.
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
        if (e.code === 'ENOENT') return reject(new Error(file + ' não encontrado (o MCP do Zap precisa rodar no WSL)'));
        if (e.killed) return reject(new Error(file + ' passou do tempo (' + timeoutMs / 1000 + ' s)'));
        reject(new Error(file + ' falhou' + (typeof e.code === 'number' ? ' (código ' + e.code + ')' : '')));
      },
    );
  });
}

async function windowsScriptPath(root: string, timeoutMs: number): Promise<string> {
  const script = join(root, ZAP_CHROME_SCRIPT);
  if (!existsSync(script)) throw new Error(ZAP_CHROME_SCRIPT + ' não encontrado no repositório do Zap');
  const win = (await run('wslpath', ['-w', script], undefined, timeoutMs)).trim();
  if (!win) throw new Error('wslpath não converteu o caminho do launcher');
  return win;
}

/** Onde as dependências reais procuram as coisas; os testes trocam. */
export interface DefaultDepsOptions {
  /** Raiz do repositório do Zap (padrão: a deste módulo). */
  root?: string;
  /** Pasta de configuração do Zap, onde fica a reserva de abertura (padrão: resolveConfigDir(), a do token). */
  configDir?: string;
  /** Pasta onde o powershell.exe roda (padrão /mnt/c: fora do WSL ele reclama de caminhos UNC). */
  cwd?: string;
  /** Prazo de cada programa (padrão 30 s). */
  timeoutMs?: number;
}

/** Roda o zap-chrome.ps1 num dos modos fixos e devolve a saída dele (pode ter caminhos do Windows: nunca vai para o Claude). */
export async function runLauncher(mode: LauncherMode, opts: DefaultDepsOptions = {}): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? LAUNCH_TIMEOUT_MS;
  return run('powershell.exe', powershellArgs(await windowsScriptPath(opts.root ?? zapRepoRoot(), timeoutMs), mode), opts.cwd ?? '/mnt/c', timeoutMs);
}

/** O Chrome do Zap está rodando com a porta de depuração aberta? null sem dar para saber. Só consulta, não abre nada. */
export async function chromeDebugPort(opts: DefaultDepsOptions = {}): Promise<boolean | null> {
  try {
    return parseDebugPort(await runLauncher('running', opts));
  } catch {
    return null;
  }
}

/** As dependências reais: o launcher pelo powershell.exe do Windows (execFile, nunca um shell) e a reserva em arquivo. */
export function defaultOpenWhatsappDeps(opts: DefaultDepsOptions = {}): OpenWhatsappDeps {
  const configDir = opts.configDir ?? resolveConfigDir();
  return {
    launch: async () => {
      await runLauncher('open', opts);
    },
    zapChromeRunning: async () => parseRunning(await runLauncher('running', opts)),
    claimLaunch: (nowMs, cooldownMs) => claimLaunch(configDir, nowMs, cooldownMs),
    releaseLaunch: (claimedAtMs) => {
      releaseLaunch(configDir, claimedAtMs);
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  };
}
