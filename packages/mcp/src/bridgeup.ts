// Bridge sempre no ar (sessão 0.7): o MCP sobe a bridge quando nada responde na porta e troca por uma do build do disco a que ele mesmo
// subiu, quando o dist muda (um merge e um build). Regras:
// - só fala com o que provar que conhece o token (probeBridge); outro programa na porta nunca é tocado nem recebe o token;
// - nunca mata processo por nome nem por porta: para trocar de build, pede à bridge que pare, e ela recusa com algo em andamento;
// - só troca sozinho uma bridge do mesmo checkout e subida pelo Zap; as outras, avisa;
// - uma subida por vez entre processos (bridge-start.lock); se mesmo assim duas subissem, só uma fica com a porta;
// - uma subida que falhou não é repetida por RETRY_MS (nem por outro processo, que vê a reserva).
import { execFile, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DEFAULT_PORT } from '@zap/shared';
import { MANAGED_FLAG, probeBridge, readBuildId, readToken, requestStop, resolveRateLimits, sourceId } from '@zap/shared/node';
import type { BridgeProbe } from '@zap/shared/node';
import { BridgeError } from './client';
import { BRIDGE_CLAIM_FILE, claimLaunch, freshClaimSince, releaseLaunch } from './launchclaim';

export const BRIDGE_CLI = 'packages/bridge/dist/cli.js';
export const BRIDGE_LOG_FILE = 'bridge.log';
const LOG_MAX_BYTES = 1024 * 1024;

/** ZAP_BRIDGE_AUTOSTART: 'off' (ou 0, false, no) desliga; qualquer outra coisa, ou nada, liga. */
export function autostartEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !['off', '0', 'false', 'no'].includes((env.ZAP_BRIDGE_AUTOSTART ?? '').trim().toLowerCase());
}

/** O que a bridge recebe do ambiente do MCP: só isto (nada de NODE_OPTIONS nem de segredos de outros programas). */
const BRIDGE_ENV = ['HOME', 'TZ', 'LANG', 'LC_ALL', 'ZAP_PORT', 'ZAP_CONFIG_DIR', 'ZAP_RATE_PER_MINUTE', 'ZAP_RATE_PER_HOUR', 'ZAP_EXTENSION_ID'];
export function bridgeEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of BRIDGE_ENV) if (env[name] !== undefined) out[name] = env[name];
  return out;
}

export interface BridgeUpTiming {
  /** Até quando esperar a bridge nova responder. */
  startMs: number;
  /** Até quando esperar a porta ficar livre depois de a bridge aceitar parar. */
  stopMs: number;
  /** Depois de trocar a bridge: até quando esperar a extensão, que estava conectada, voltar. */
  reconnectMs: number;
  pollMs: number;
  /** Validade da reserva: uma subida que falhou não se repete antes disso. */
  retryMs: number;
  /** O mesmo aviso não volta numa tool antes disso (o bridge_status sempre o mostra). */
  warnEveryMs: number;
}
export const BRIDGE_UP_TIMING: Readonly<BridgeUpTiming> = Object.freeze({
  startMs: 20_000, stopMs: 5_000, reconnectMs: 8_000, pollMs: 100, retryMs: 60_000, warnEveryMs: 30 * 60_000,
});

export interface BridgeUpOptions {
  port: number;
  configDir: string;
  /** Raiz do checkout deste MCP: a bridge que ele sobe é a do mesmo dist. */
  root: string;
  autostart: boolean;
  env?: NodeJS.ProcessEnv;
  timing?: Partial<BridgeUpTiming>;
}

export type BridgeState =
  | 'current' | 'unbuilt' | 'started' | 'restarted'
  | 'staleBusy' | 'staleManual' | 'staleOtherCheckout' | 'staleAutostartOff' | 'staleNewBuildFails';

/** Os avisos de cada estado (nota do Zap, sem caminhos nem nada do WhatsApp). */
const WARNINGS: Partial<Record<BridgeState, string>> = {
  started: 'Nota: a bridge do Zap estava fora do ar e eu a subi agora. A extensão do Chrome reconecta em até ~30 s: se esta chamada disse que ela não está conectada, chame open_whatsapp, que espera por ela.',
  restarted: 'Nota: a bridge do Zap era de um build anterior e foi reiniciada com o do disco.',
  staleBusy: 'Nota: a bridge do Zap no ar é de um build anterior ao do disco; ela tem uma ação em andamento, então o Zap a reinicia numa próxima chamada.',
  staleManual:
    'ATENÇÃO: a bridge do Zap no ar é de um build anterior ao do disco e foi subida à mão (pnpm bridge), então o Zap não a reinicia sozinho. ' +
    'Avise o usuário para pará-la (pnpm bridge:stop na raiz do projeto Zap); depois o Zap sobe a nova.',
  staleOtherCheckout:
    'ATENÇÃO: a bridge do Zap no ar roda de outro checkout (outra pasta ou worktree) e é de um build diferente do deste MCP; o Zap não mexe nela. ' +
    'Avise o usuário: se algo falhar, pare aquela bridge onde ela foi subida (ou com pnpm bridge:stop) e tente de novo.',
  staleAutostartOff:
    'ATENÇÃO: a bridge do Zap no ar é de um build anterior ao do disco, e o reinício sozinho está desligado (ZAP_BRIDGE_AUTOSTART). Avise o usuário para reiniciá-la.',
  staleNewBuildFails:
    'ATENÇÃO: a bridge do Zap no ar é de um build anterior ao do disco, mas o build novo não passa na conferência; a antiga continua no ar. ' +
    'Avise o usuário para rodar pnpm build na raiz do projeto Zap.',
};

/**
 * Sessão 0.9: valem os limites de ritmo de quem subiu a bridge. Este MCP pede outros no ambiente dele? Só os que ele define contam; sem
 * nenhum, qualquer limite serve. Um valor inválido não avisa aqui (a subida da bridge já o recusa).
 */
export function limitsNotice(env: NodeJS.ProcessEnv, running: { perMinute: number; perHour: number } | undefined): string | undefined {
  if (!running) return undefined;
  const set = (name: string): boolean => (env[name] ?? '').trim() !== '';
  let want;
  try {
    want = resolveRateLimits(env);
  } catch {
    return undefined;
  }
  const differs = (set('ZAP_RATE_PER_MINUTE') && want.perMinute !== running.perMinute) || (set('ZAP_RATE_PER_HOUR') && want.perHour !== running.perHour);
  if (!differs) return undefined;
  return 'ATENÇÃO: os limites de ritmo em vigor são os da bridge no ar (' + running.perMinute + ' ações por minuto e ' + running.perHour + ' por hora), e não os deste MCP (' +
    want.perMinute + ' e ' + want.perHour + '): valem os de quem a subiu. Avise o usuário para usar os mesmos ZAP_RATE_PER_MINUTE e ZAP_RATE_PER_HOUR em todos os MCPs do Zap ' +
    'e parar a bridge uma vez (pnpm bridge:stop na raiz do projeto Zap); a próxima chamada a sobe com eles.';
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class BridgeSupervisor {
  private readonly t: BridgeUpTiming;
  private readonly cli: string;
  private inFlight: Promise<BridgeState> | undefined;
  private failure: { at: number; error: BridgeError } | undefined;
  /** Build do disco que não passou no --check, e quando: a conferência só se repete depois de retryMs (a falha pode ter sido passageira). */
  private badBuild: { id: string; at: number } | undefined;
  private readonly shown = new Map<BridgeState, number>();
  private last: BridgeState | undefined;
  /** Os limites da bridge que respondeu por último (sessão 0.9). */
  private limits: { perMinute: number; perHour: number } | undefined;
  private limitsShownAt: number | undefined;

  constructor(private readonly o: BridgeUpOptions) {
    this.t = { ...BRIDGE_UP_TIMING, ...o.timing };
    this.cli = join(o.root, BRIDGE_CLI);
  }

  /**
   * Deixa uma bridge do Zap no ar, do build do disco quando dá para trocar com segurança. Chamado antes do primeiro pedido de cada
   * chamada de tool e no início do MCP. Lança BridgeError quando não há bridge com que falar.
   */
  ensure(): Promise<BridgeState> {
    if (this.inFlight) return this.inFlight;
    const p = this.run().then((s) => (this.last = s));
    this.inFlight = p;
    const clear = (): void => {
      this.inFlight = undefined;
    };
    p.then(clear, clear);
    return p;
  }

  /** O aviso do estado atual, se houver, para acompanhar o resultado de uma tool (o mesmo aviso não se repete em seguida). */
  takeNotice(always = false): string | undefined {
    const notices = [this.stateNotice(always), this.takeLimitsNotice(always)].filter((n) => n !== undefined);
    return notices.length === 0 ? undefined : notices.join('\n');
  }

  private takeLimitsNotice(always: boolean): string | undefined {
    const notice = limitsNotice(this.o.env ?? process.env, this.limits);
    if (notice === undefined || (!always && this.limitsShownAt !== undefined && Date.now() - this.limitsShownAt < this.t.warnEveryMs)) return undefined;
    this.limitsShownAt = Date.now();
    return notice;
  }

  private stateNotice(always: boolean): string | undefined {
    const state = this.last;
    const notice = state === undefined ? undefined : WARNINGS[state];
    if (state === undefined || notice === undefined) return undefined;
    if (state === 'started' || state === 'restarted') this.last = 'current';
    else {
      const at = this.shown.get(state);
      if (!always && at !== undefined && Date.now() - at < this.t.warnEveryMs) return undefined;
      this.shown.set(state, Date.now());
    }
    return notice;
  }

  private async probe(): Promise<BridgeProbe> {
    const p = await probeBridge(this.o.port, readToken(this.o.configDir));
    if (p.kind === 'zap') this.limits = p.identity.rateLimits;
    return p;
  }

  private async run(): Promise<BridgeState> {
    let p = await this.probe();
    // Uma máquina muito carregada, ou uma bridge que está fechando: uma segunda chance antes de dizer que não responde.
    if (p.kind === 'silent') {
      await wait(this.t.pollMs);
      p = await this.probe();
    }
    if (p.kind === 'none') return this.start();
    return this.judge(p);
  }

  /** Alguém responde na porta: serve? é do build do disco? */
  private async judge(p: Exclude<BridgeProbe, { kind: 'none' }>): Promise<BridgeState> {
    this.failure = undefined;
    switch (p.kind) {
      case 'foreign':
        throw new BridgeError('PORT_IN_USE', 'A porta ' + this.o.port + ' está com outro programa, que não é a bridge do Zap: nada foi mandado a ele nem mexido nele. ' +
          'Avise o usuário para liberar a porta (ou usar outra com ZAP_PORT, no MCP e nas opções da extensão).');
      case 'silent':
        throw new BridgeError('BRIDGE_DOWN', 'A porta ' + this.o.port + ' aceita a conexão mas não responde; nada foi feito. Se for a bridge do Zap travada, o usuário precisa ' +
          'parar o processo dela (o Zap nunca o mata); depois o Zap sobe outra (ou rode pnpm bridge).');
      case 'otherToken':
        throw new BridgeError('OTHER_TOKEN', readToken(this.o.configDir) === null
          ? 'Há uma bridge do Zap na porta ' + this.o.port + ', mas não achei o token na pasta de configuração deste MCP (~/.config/zap, ou ZAP_CONFIG_DIR).'
          : 'A bridge do Zap na porta ' + this.o.port + ' não conhece o token do arquivo deste MCP (outra pasta de configuração, ou o token mudou depois de ela subir). ' +
            'Avise o usuário para reiniciá-la.');
      case 'legacy':
        // Não tem como provar quem é: nem ela recebe o token.
        throw new BridgeError('BRIDGE_TOO_OLD', 'A bridge no ar na porta ' + this.o.port + ' é de uma versão antiga do Zap, que não sabe provar quem é nem reiniciar sozinha: ' +
          'nada foi mandado a ela. Avise o usuário para parar o processo dela, uma vez só; na próxima chamada o Zap sobe a nova e cuida dela.');
      case 'zap': {
        const disk = readBuildId(this.cli);
        if (disk === null) return 'unbuilt';
        if (p.identity.build === disk) return 'current';
        if (p.identity.source !== sourceId(this.cli)) return 'staleOtherCheckout';
        if (!p.identity.managed) return 'staleManual';
        if (!this.o.autostart) return 'staleAutostartOff';
        return this.restart(p.identity.build, disk);
      }
    }
  }

  private claim(at: number): ReturnType<typeof claimLaunch> {
    return claimLaunch(this.o.configDir, at, this.t.retryMs, BRIDGE_CLAIM_FILE);
  }
  private release(at: number): void {
    releaseLaunch(this.o.configDir, at, BRIDGE_CLAIM_FILE);
  }

  private async start(): Promise<BridgeState> {
    if (!this.o.autostart || this.o.port === 0) {
      throw new BridgeError('BRIDGE_DOWN', 'A bridge não está no ar, e o Zap não a sobe sozinho aqui (ZAP_BRIDGE_AUTOSTART desligado): rode pnpm build e depois pnpm bridge na raiz do projeto Zap, e tente de novo.');
    }
    if (!existsSync(this.cli)) {
      throw new BridgeError('BRIDGE_START_FAILED', 'A bridge não está no ar e ainda não foi compilada: rode pnpm build na raiz do projeto Zap e tente de novo.');
    }
    if (this.failure && Date.now() - this.failure.at < this.t.retryMs) throw this.failure.error;
    const at = Date.now();
    const claim = this.claim(at);
    if (!claim.ok) {
      if (!claim.fresh) throw new BridgeError('BRIDGE_START_FAILED', 'A bridge não está no ar e não a subi: ' + claim.message + '.');
      return this.waitForOther(claim.sinceMs);
    }
    // Com a reserva na mão, olha de novo: outro processo pode ter subido a bridge e soltado a reserva no meio.
    const again = await this.probe();
    if (again.kind !== 'none') {
      this.release(at);
      return this.judge(again);
    }
    await this.launch();
    this.release(at);
    return 'started';
  }

  /** Outro processo reservou a subida há sinceMs: espera a bridge dele, só enquanto ela ainda pode estar subindo. */
  private async waitForOther(sinceMs: number): Promise<BridgeState> {
    const until = Date.now() + this.t.startMs - sinceMs;
    while (Date.now() < until) {
      await wait(this.t.pollMs);
      // A reserva antes da porta: quem sobe só a solta depois de a bridge responder, então "sem reserva" e depois "ninguém na porta"
      // quer dizer que aquela subida acabou (a bridge subiu e caiu, ou o dono desistiu): é a nossa vez.
      const over = freshClaimSince(this.o.configDir, Date.now(), this.t.retryMs, BRIDGE_CLAIM_FILE) === null;
      const p = await this.probe();
      if (p.kind !== 'none' && p.kind !== 'silent') return this.judge(p);
      if (over) return this.start();
    }
    throw new BridgeError('BRIDGE_START_FAILED', 'A bridge não está no ar: outra sessão tentou subi-la há pouco e ela não respondeu.' +
      ' O Zap só tenta de novo cerca de ' + Math.round(this.t.retryMs / 1000) + ' s depois daquela tentativa; se continuar, avise o usuário (pnpm bridge na raiz do projeto Zap mostra o erro).');
  }

  /** Sobe a bridge do dist e espera ela provar quem é. A reserva é de quem chama; numa falha ela fica, para ninguém repetir logo. */
  private async launch(): Promise<void> {
    let child: ReturnType<typeof spawnBridge>;
    try {
      child = spawnBridge(this.cli, this.o);
    } catch (err) {
      throw this.failed(err instanceof BridgeError ? err.message : 'não deu para criar o processo (' + ((err as NodeJS.ErrnoException).code ?? 'erro') + ').');
    }
    const until = Date.now() + this.t.startMs;
    for (;;) {
      await wait(this.t.pollMs);
      const ended = child.ended();
      const p = await this.probe();
      if (p.kind === 'zap') return;
      if (p.kind === 'foreign' || p.kind === 'otherToken' || p.kind === 'legacy') {
        // Alguém pegou a porta antes: a nossa sai sozinha (porta em uso).
        await this.judge(p);
        return;
      }
      if (ended) throw this.failed('ela saiu logo ao subir' + this.why(child.logStart));
      if (Date.now() >= until) {
        child.stop();
        throw this.failed('ela não respondeu em ' + Math.round(this.t.startMs / 1000) + ' s' + this.why(child.logStart));
      }
    }
  }

  private failed(reason: string): BridgeError {
    const error = new BridgeError('BRIDGE_START_FAILED', 'Tentei subir a bridge do Zap e não deu: ' + reason +
      ' O Zap não tenta de novo por ' + Math.round(this.t.retryMs / 1000) + ' s; avise o usuário (pnpm build e depois pnpm bridge na raiz do projeto Zap mostram o erro).');
    this.failure = { at: Date.now(), error };
    return error;
  }

  /** A última linha da própria bridge no log dela a partir de start (as mensagens da bridge nunca têm conteúdo do WhatsApp). */
  private why(start: number): string {
    try {
      const lines = readFileSync(join(this.o.configDir, BRIDGE_LOG_FILE)).subarray(start).toString('utf8').split('\n');
      const own = lines.filter((l) => l.startsWith('[zap-bridge] ')).pop()?.slice('[zap-bridge] '.length, 300);
      if (own) return ': ' + own.replace(/\.$/, '') + '.';
    } catch {
      // sem log
    }
    return '.';
  }

  /** Troca a bridge (nossa, do mesmo checkout, de um build anterior) pela do disco. */
  private async restart(running: string, disk: string): Promise<BridgeState> {
    if (this.badBuild?.id === disk && Date.now() - this.badBuild.at < this.t.retryMs) return 'staleNewBuildFails';
    const at = Date.now();
    const claim = this.claim(at);
    if (!claim.ok) return claim.fresh ? this.waitForSwap(claim.sinceMs, disk) : 'staleBusy';
    let keepClaim = false;
    try {
      const again = await this.probe();
      if (again.kind !== 'zap' || again.identity.build !== running) {
        if (again.kind !== 'none') return again.kind === 'zap' && again.identity.build === disk ? 'current' : 'staleBusy';
      } else {
        if ((await checkBuild(this.cli, this.o)) !== disk) {
          // Um build no meio (o disco mudou agora) só vale para esta chamada.
          if (readBuildId(this.cli) === disk) this.badBuild = { id: disk, at: Date.now() };
          return 'staleNewBuildFails';
        }
        const connected = await this.extensionConnected();
        const token = readToken(this.o.configDir);
        if (token === null) return 'staleBusy';
        const stopped = await requestStop(this.o.port, token, { build: running, by: 'auto' });
        if (!stopped.ok) return 'staleBusy';
        const until = Date.now() + this.t.stopMs;
        while ((await this.probe()).kind !== 'none') {
          if (Date.now() >= until) throw this.failed('a bridge antiga aceitou parar, mas a porta não ficou livre.');
          await wait(this.t.pollMs);
        }
        keepClaim = true;
        await this.launch();
        keepClaim = false;
        if (connected) await this.waitExtension();
        return 'restarted';
      }
      // Sumiu entre uma pergunta e outra: sobe a nova.
      keepClaim = true;
      await this.launch();
      keepClaim = false;
      return 'started';
    } finally {
      if (!keepClaim) this.release(at);
    }
  }

  /**
   * Outra sessão reservou a troca há sinceMs: espera a bridge nova, para não falar com uma que está parando. Se a reserva sai e a
   * antiga continua, ela recusou parar (algo em andamento): segue com ela.
   */
  private async waitForSwap(sinceMs: number, disk: string): Promise<BridgeState> {
    const until = Date.now() + this.t.startMs - sinceMs;
    for (;;) {
      const over = freshClaimSince(this.o.configDir, Date.now(), this.t.retryMs, BRIDGE_CLAIM_FILE) === null || Date.now() >= until;
      const p = await this.probe();
      if (p.kind === 'zap' && p.identity.build === disk) return 'current';
      if (p.kind === 'zap' && over) return 'staleBusy';
      if (p.kind === 'none' && over) return this.start();
      if (p.kind !== 'zap' && p.kind !== 'none' && (p.kind !== 'silent' || over)) return this.judge(p);
      await wait(this.t.pollMs);
    }
  }

  private async extensionConnected(): Promise<boolean> {
    try {
      const res = await fetch('http://127.0.0.1:' + this.o.port + '/health', { signal: AbortSignal.timeout(2_000) });
      return ((await res.json()) as { extensionConnected?: unknown }).extensionConnected === true;
    } catch {
      return false;
    }
  }

  private async waitExtension(): Promise<void> {
    const until = Date.now() + this.t.reconnectMs;
    while (Date.now() < until && !(await this.extensionConnected())) await wait(this.t.pollMs);
  }
}

/** O ambiente da bridge com a porta e a pasta deste MCP, explícitas. */
const childEnv = (o: BridgeUpOptions): Record<string, string> => ({
  ...bridgeEnv(o.env), ZAP_PORT: String(o.port), ZAP_CONFIG_DIR: resolve(o.configDir),
});

/** Roda o cli.js com --check: carrega o build e confere a configuração, sem abrir a porta. Devolve o build, ou null se falhou. */
function checkBuild(cli: string, o: BridgeUpOptions): Promise<string | null> {
  return new Promise((done) => {
    execFile(process.execPath, [cli, '--check'], { env: childEnv(o), cwd: '/', timeout: 10_000, encoding: 'utf8' }, (err, out) => done(err ? null : out.trim()));
  });
}

/**
 * Sobe a bridge como um processo próprio: sem shell, numa sessão nova (sobrevive ao MCP), sem os descritores do MCP (o stdout dele é do
 * protocolo), com o ambiente mínimo e a saída em bridge.log (modo 600; eventos, nunca conteúdo).
 */
function spawnBridge(cli: string, o: BridgeUpOptions): { ended(): boolean; stop(): void; logStart: number } {
  // Rede de segurança: uma suíte de testes nunca sobe uma bridge na porta padrão nem com a pasta de configuração de verdade.
  if (process.env.VITEST !== undefined && (o.port === DEFAULT_PORT || resolve(o.configDir) === join(homedir(), '.config', 'zap'))) {
    throw new BridgeError('BRIDGE_START_FAILED', 'recusado: um teste não sobe a bridge de verdade.');
  }
  mkdirSync(o.configDir, { recursive: true, mode: 0o700 });
  const logPath = join(o.configDir, BRIDGE_LOG_FILE);
  let logStart = 0;
  try {
    logStart = statSync(logPath).size;
    if (logStart > LOG_MAX_BYTES) {
      renameSync(logPath, logPath + '.1');
      logStart = 0;
    }
  } catch {
    // ainda não existe
  }
  const fd = openSync(logPath, 'a', 0o600);
  try {
    const child = spawn(process.execPath, [cli, MANAGED_FLAG], { cwd: '/', env: childEnv(o), detached: true, stdio: ['ignore', fd, fd] });
    let ended = false;
    child.on('exit', () => (ended = true));
    child.on('error', () => (ended = true));
    child.unref();
    return { ended: () => ended, stop: () => void child.kill('SIGTERM'), logStart };
  } finally {
    closeSync(fd);
  }
}