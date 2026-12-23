import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_PORT } from '@zap/shared';
import { probeBridge, readToken, requestStop } from '@zap/shared/node';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BRIDGE_CLI, BRIDGE_LOG_FILE, BridgeSupervisor, autostartEnabled, bridgeEnv, limitsNotice } from '../src/bridgeup';
import type { BridgeUpOptions } from '../src/bridgeup';
import { BridgeClient } from '../src/client';
import { BRIDGE_CLAIM_FILE, claimLaunch, freshClaimSince, releaseLaunch } from '../src/launchclaim';
import { runToolCall } from '../src/server';
import { bridgeStatusHandler } from '../src/tools';

// Sessão 0.7: bridges de verdade (o cli.ts compilado), em portas livres e pastas temporárias, com builds de mentira (a marca do build
// trocada). Todo processo que sobe aqui tem a pasta da suíte na linha de comando: é por ela que a limpeza o acha.
const repo = join(__dirname, '..', '..', '..');
const base = realpathSync(mkdtempSync(join(tmpdir(), 'zap-bridgeup-')));
const MARK = 'zap-build:' + '0'.repeat(16);
const OLD = 'a'.repeat(16);
const NEW = 'b'.repeat(16);
let bundle = '';
let upModule = '';
let watchdog: ChildProcess | undefined;

const esbuildOptions = { bundle: true, platform: 'node', format: 'esm', target: 'node24', logLevel: 'silent' } as const;
// Se a suíte for interrompida (Ctrl+C), o afterEach não roda: este vigia limpa as bridges dela quando o processo do teste some.
const WATCH = `const fs = require('fs'); const [parent, base] = process.argv.slice(1);
setInterval(() => {
  try { process.kill(Number(parent), 0); return; } catch {}
  for (const p of fs.readdirSync('/proc')) {
    if (!/^\\d+$/.test(p) || p === String(process.pid)) continue;
    try { if (fs.readFileSync('/proc/' + p + '/cmdline', 'utf8').includes(base + '/')) process.kill(Number(p), 'SIGKILL'); } catch {}
  }
  fs.rmSync(base, { recursive: true, force: true });
  process.exit(0);
}, 500);`;
beforeAll(async () => {
  watchdog = spawn(process.execPath, ['-e', WATCH, String(process.pid), base], { detached: true, stdio: 'ignore' });
  watchdog.unref();
  const r = await build({
    ...esbuildOptions, entryPoints: [join(repo, 'packages/bridge/src/cli.ts')], external: ['ws'], write: false, define: { __ZAP_BUILD__: JSON.stringify(MARK) },
  });
  bundle = r.outputFiles[0]!.text;
  upModule = join(base, 'up.mjs');
  await build({ ...esbuildOptions, entryPoints: [join(repo, 'packages/mcp/src/bridgeup.ts')], outfile: upModule });
});

/** Processos vivos desta suíte (a pasta dela na linha de comando), filtrados por um trecho. */
function alive(part: string): number[] {
  return readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
    try {
      const cmd = readFileSync('/proc/' + p + '/cmdline', 'utf8');
      return cmd.includes(base) && cmd.includes(part);
    } catch {
      return false;
    }
  }).map(Number);
}
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
const servers: { close(): unknown }[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) s.close();
  for (const pid of alive('cli.js')) process.kill(pid, 'SIGKILL');
  for (let i = 0; i < 100 && alive('cli.js').length > 0; i++) await settle(20);
  expect(alive('cli.js')).toEqual([]);
});
afterAll(() => {
  watchdog?.kill();
  rmSync(base, { recursive: true, force: true });
});

/** Um checkout de mentira com o dist da bridge do build dado. */
function checkout(id: string): { root: string; cli: string; build(id: string): void } {
  const root = mkdtempSync(join(base, 'repo-'));
  const cli = join(root, BRIDGE_CLI);
  mkdirSync(join(root, 'packages/bridge/dist'), { recursive: true });
  mkdirSync(join(root, 'packages/bridge/node_modules'));
  writeFileSync(join(root, 'packages/bridge/package.json'), '{"type":"module"}');
  symlinkSync(realpathSync(join(repo, 'packages/bridge/node_modules/ws')), join(root, 'packages/bridge/node_modules/ws'));
  const set = (b: string) => writeFileSync(cli, bundle.replaceAll(MARK, 'zap-build:' + b));
  set(id);
  return { root, cli, build: set };
}

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

async function setup(id = OLD, extra: Partial<BridgeUpOptions> = {}) {
  const co = checkout(id);
  const port = await freePort();
  const configDir = mkdtempSync(join(base, 'cfg-'));
  const o: BridgeUpOptions = { port, configDir, root: co.root, autostart: true, env: { HOME: homedir(), PATH: '/bin' }, timing: { reconnectMs: 300 }, ...extra };
  return { ...co, port, configDir, o, up: new BridgeSupervisor(o), more: (x: Partial<BridgeUpOptions> = {}) => new BridgeSupervisor({ ...o, ...x }) };
}
const running = async (s: { port: number; configDir: string }) => {
  const p = await probeBridge(s.port, readToken(s.configDir));
  return p.kind === 'zap' ? p.identity : p.kind;
};
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error('devia ter falhado'); }, (e: Error & { code: string }) => e);

/** Uma extensão conectada que nunca responde aos pedidos. */
async function extension(s: { port: number; configDir: string }): Promise<WebSocket> {
  const ws = new WebSocket('ws://127.0.0.1:' + s.port + '/ext', { headers: { Origin: 'chrome-extension://lheokepccjfkicjbfpmabfcmbnfmilid' } });
  servers.push({ close: () => ws.terminate() });
  await new Promise<void>((resolve, reject) => {
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: readToken(s.configDir), version: '1' })));
    ws.on('message', (d) => JSON.parse(String(d)).type === 'auth_ok' && resolve());
  });
  return ws;
}

describe('sobe a bridge quando nada responde', () => {
  it('sobe uma, com o ambiente mínimo, sem herdar nada do MCP; depois disso não faz mais nada', async () => {
    const s = await setup(OLD, {
      env: { HOME: homedir(), PATH: '/bin', NODE_OPTIONS: '--no-warnings', SEGREDO: 'x', ZAP_RATE_PER_MINUTE: '20', ZAP_DB_PATH: '/x' },
    });
    expect(await s.up.ensure()).toBe('started');
    expect(await running(s)).toMatchObject({ build: OLD, managed: true });
    const [pid, ...others] = alive('cli.js');
    expect(others).toEqual([]);
    const env = readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0').filter(Boolean).map((l) => l.split('=')[0]).sort();
    expect(env).toEqual(['HOME', 'ZAP_CONFIG_DIR', 'ZAP_PORT', 'ZAP_RATE_PER_MINUTE']);
    expect(realpathSync('/proc/' + pid + '/cwd')).toBe('/');
    expect(realpathSync('/proc/' + pid + '/fd/1')).toBe(join(s.configDir, BRIDGE_LOG_FILE));
    expect(statSync(join(s.configDir, BRIDGE_LOG_FILE)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(s.configDir, BRIDGE_LOG_FILE), 'utf8')).not.toContain(readToken(s.configDir));
    // A reserva saiu; as próximas chamadas só conferem.
    expect(freshClaimSince(s.configDir, Date.now(), 60_000, BRIDGE_CLAIM_FILE)).toBeNull();
    expect(await s.up.ensure()).toBe('current');
    expect(await s.more().ensure()).toBe('current');
    expect(alive('cli.js')).toEqual([pid]);
  });

  it('dez MCPs ao mesmo tempo, na primeira vez de todas: uma bridge só, um token só, e ela sobrevive a eles', async () => {
    const s = await setup();
    const code = 'const { BridgeSupervisor } = await import(' + JSON.stringify(upModule) + '); console.log("pronto"); process.stdin.once("data", async () => {' +
      'try { console.log(await new BridgeSupervisor(' + JSON.stringify(s.o) + ').ensure()); } catch (e) { console.log(e.code + " " + e.message); } process.exit(0); });';
    const procs = Array.from({ length: 10 }, () => {
      const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'inherit'] });
      const lines = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
      return { p, next: async () => String((await lines.next()).value), exit: new Promise((r) => p.on('exit', r)) };
    });
    await Promise.all(procs.map((x) => x.next()));
    for (const x of procs) x.p.stdin.write('vai\n');
    const out = await Promise.all(procs.map((x) => x.next()));
    await Promise.all(procs.map((x) => x.exit));
    expect(out.filter((x) => x === 'started')).toHaveLength(1);
    expect(out.filter((x) => x === 'current')).toHaveLength(9);
    expect(alive('cli.js')).toHaveLength(1);
    expect(await running(s)).toMatchObject({ build: OLD });
  }, 60_000);

  it('duas bridges subindo na mesma porta sem reserva nenhuma: uma fica, com o token do arquivo', async () => {
    const s = await setup();
    const kids = Array.from({ length: 6 }, () => spawn(process.execPath, [s.cli], { stdio: 'ignore', env: { ZAP_PORT: String(s.port), ZAP_CONFIG_DIR: s.configDir } }));
    const exits = kids.map((k) => new Promise<number | null>((r) => k.on('exit', r)));
    await Promise.race([Promise.all(exits), (async () => { while (alive('cli.js').length > 1 || typeof (await running(s)) === 'string') await settle(30); })()]);
    expect(alive('cli.js')).toHaveLength(1);
    expect(await running(s)).toMatchObject({ managed: false });
  }, 60_000);

  it('desligado: não sobe; o erro diz como subir', async () => {
    const s = await setup(OLD, { autostart: false });
    expect(await failure(s.up.ensure())).toMatchObject({ code: 'BRIDGE_DOWN', message: expect.stringContaining('pnpm bridge') });
    expect(alive('cli.js')).toEqual([]);
    expect(existsSync(join(s.configDir, BRIDGE_LOG_FILE))).toBe(false);
    for (const v of ['off', 'OFF', '0', 'false', 'no', ' off ']) expect(autostartEnabled({ ZAP_BRIDGE_AUTOSTART: v })).toBe(false);
    for (const v of ['', 'on', '1', undefined]) expect(autostartEnabled({ ZAP_BRIDGE_AUTOSTART: v })).toBe(true);
    expect(bridgeEnv({ ZAP_BRIDGE_AUTOSTART: 'on', PATH: '/bin', ANTHROPIC_API_KEY: 'x' })).toEqual({});
  });

  it('uma bridge que não sobe: erro com o motivo, sem repetir em laço, nem por outra sessão', async () => {
    const s = await setup(OLD, { env: { ZAP_RATE_PER_MINUTE: '3' } });
    const e = await failure(s.up.ensure());
    expect(e).toMatchObject({ code: 'BRIDGE_START_FAILED' });
    expect(e.message).toContain('ZAP_RATE_PER_MINUTE inválida');
    const log = () => readFileSync(join(s.configDir, BRIDGE_LOG_FILE), 'utf8');
    const before = log();
    const t0 = Date.now();
    expect(await failure(s.up.ensure())).toBe(e);
    expect(Date.now() - t0).toBeLessThan(1_000);
    // Outra sessão vê a reserva: espera só enquanto aquela subida ainda poderia dar certo.
    const other = await failure(s.more({ timing: { startMs: 400 } }).ensure());
    expect(other).toMatchObject({ code: 'BRIDGE_START_FAILED', message: expect.stringContaining('outra sessão') });
    expect(log()).toBe(before);
    // Passado o intervalo, tenta de novo.
    expect(await s.more({ env: {}, timing: { retryMs: 1 } }).ensure()).toBe('started');
  });

  it('quem espera a subida de outra sessão nunca diz que falhou com a bridge no ar', async () => {
    const s = await setup();
    const at = Date.now();
    claimLaunch(s.configDir, at, 60_000, BRIDGE_CLAIM_FILE);
    // A pergunta à porta de quem espera volta "ninguém" só depois de a outra sessão terminar tudo: subir, ver a bridge e soltar a reserva.
    const waiting = s.more({ timing: { pollMs: 5 } });
    const inner = waiting as unknown as { probe(): Promise<{ kind: string }> };
    const probe = inner.probe.bind(waiting);
    let calls = 0;
    inner.probe = async () => {
      const p = await probe();
      if (++calls === 2) {
        spawn(process.execPath, [s.cli, '--managed'], { stdio: 'ignore', env: { ZAP_PORT: String(s.port), ZAP_CONFIG_DIR: s.configDir } });
        while (typeof (await running(s)) === 'string') await settle(10);
        releaseLaunch(s.configDir, at, BRIDGE_CLAIM_FILE);
      }
      return p;
    };
    expect(await waiting.ensure()).toBe('current');
  });

  it('a reserva que ele esperava sai sem bridge no ar: sobe ele mesmo', async () => {
    const s = await setup();
    const at = Date.now();
    claimLaunch(s.configDir, at, 60_000, BRIDGE_CLAIM_FILE);
    const waiting = s.up.ensure();
    await settle(250);
    expect(alive('cli.js')).toEqual([]);
    releaseLaunch(s.configDir, at, BRIDGE_CLAIM_FILE);
    expect(await waiting).toBe('started');
  });

  it('dist ausente: manda compilar', async () => {
    const s = await setup();
    rmSync(s.cli);
    expect(await failure(s.up.ensure())).toMatchObject({ code: 'BRIDGE_START_FAILED', message: expect.stringContaining('pnpm build') });
  });

  it('um teste nunca sobe a bridge de verdade: nem na porta padrão, nem na pasta de configuração do usuário', async () => {
    const s = await setup();
    // Só a porta ou só a pasta já bastam para recusar. A pasta do usuário é só um texto aqui: a recusa vem antes de qualquer escrita nela.
    const guard = (o: Partial<BridgeUpOptions>) => {
      const up = s.more(o) as unknown as { launch(): Promise<void> };
      return failure(up.launch());
    };
    expect((await guard({ port: DEFAULT_PORT })).message).toContain('um teste não sobe a bridge de verdade');
    expect((await guard({ configDir: join(homedir(), '.config', 'zap') })).message).toContain('um teste não sobe a bridge de verdade');
    expect(alive('cli.js')).toEqual([]);
  });
});

describe('quem está na porta não é a nossa bridge: nunca tocado, nunca recebe o token', () => {
  async function other(handler: http.RequestListener) {
    const s = await setup();
    writeFileSync(join(s.configDir, 'token'), 'f'.repeat(64));
    const seen: http.IncomingHttpHeaders[] = [];
    const server = http.createServer((req, res) => {
      seen.push(req.headers);
      handler(req, res);
    });
    await new Promise<void>((r) => server.listen(s.port, '127.0.0.1', () => r()));
    servers.push(server);
    const client = new BridgeClient({ port: s.port, configDir: s.configDir, supervisor: s.up });
    return { ...s, seen, client };
  }
  const noToken = (seen: http.IncomingHttpHeaders[]) => expect(seen.some((h) => JSON.stringify(h).includes('f'.repeat(64)))).toBe(false);

  it('outro programa', async () => {
    const o = await other((_req, res) => res.end('oi'));
    expect(await failure(o.client.rpc('ping'))).toMatchObject({ code: 'PORT_IN_USE' });
    noToken(o.seen);
    expect(alive('cli.js')).toEqual([]);
  });

  it('um que finge ser a bridge, com uma prova errada', async () => {
    const o = await other((_req, res) => res.end(JSON.stringify({ service: 'zap-bridge', build: OLD, source: 'x', managed: true, proof: '0'.repeat(64) })));
    expect(await failure(o.client.rpc('ping'))).toMatchObject({ code: 'OTHER_TOKEN' });
    noToken(o.seen);
  });

  it('um que aceita e não responde', async () => {
    const o = await other(() => undefined);
    expect(await failure(o.client.rpc('ping'))).toMatchObject({ code: 'BRIDGE_DOWN' });
    noToken(o.seen);
  }, 20_000);

  it('uma bridge do Zap com outro token', async () => {
    const s = await setup();
    await s.up.ensure();
    const configDir = mkdtempSync(join(base, 'cfg-'));
    expect(await failure(s.more({ configDir }).ensure())).toMatchObject({ code: 'OTHER_TOKEN' });
    writeFileSync(join(configDir, 'token'), 'e'.repeat(64));
    expect(await failure(s.more({ configDir }).ensure())).toMatchObject({ code: 'OTHER_TOKEN' });
    expect(await running(s)).toMatchObject({ build: OLD });
  });

  it('o que se parece com uma bridge anterior à sessão 0.7: não prova quem é, não recebe o token; o erro diz para pará-la', async () => {
    const o = await other((req, res) => {
      const health = req.url === '/health';
      res.statusCode = health ? 200 : 404;
      res.end(JSON.stringify(health ? { ok: true, extensionConnected: false } : { ok: false, error: { code: 'NOT_FOUND', message: '' } }));
    });
    expect(await failure(o.client.rpc('ping'))).toMatchObject({ code: 'BRIDGE_TOO_OLD', message: expect.stringContaining('parar o processo') });
    noToken(o.seen);
    expect(alive('cli.js')).toEqual([]);
  });

  it('o pnpm chrome compilado também não manda o token a outro programa', async () => {
    const o = await other((_req, res) => res.end('oi'));
    const out = join(base, 'chrome.mjs');
    await build({ ...esbuildOptions, entryPoints: [join(repo, 'packages/mcp/src/chrome-main.ts')], outfile: out });
    // PATH vazio: o PowerShell não é achado, e nada é aberto.
    const p = spawn(process.execPath, [out], { env: { PATH: '/nada', ZAP_PORT: String(o.port), ZAP_CONFIG_DIR: o.configDir }, stdio: ['ignore', 'pipe', 'inherit'] });
    let said = '';
    p.stdout.on('data', (d) => (said += d));
    expect(await new Promise((r) => p.on('close', r))).toBe(1);
    expect(said).toContain('PORT_IN_USE');
    expect(o.seen.length).toBeGreaterThan(0);
    noToken(o.seen);
  });
});

describe('limites de ritmo de outro MCP (sessão 0.9)', () => {
  const run = { perMinute: 30, perHour: 900 };
  it('só avisa quando este MCP define um limite diferente do da bridge no ar', () => {
    expect(limitsNotice({}, { perMinute: 60, perHour: 1800 })).toBeUndefined();
    expect(limitsNotice({ ZAP_RATE_PER_MINUTE: '30' }, run)).toBeUndefined();
    expect(limitsNotice({ ZAP_RATE_PER_MINUTE: '20' }, undefined)).toBeUndefined();
    expect(limitsNotice({ ZAP_RATE_PER_MINUTE: 'x' }, run)).toBeUndefined();
    expect(limitsNotice({ ZAP_RATE_PER_MINUTE: '20' }, run)).toMatch(/ATENÇÃO.*30 ações por minuto.*20/s);
    expect(limitsNotice({ ZAP_RATE_PER_HOUR: '100' }, run)).toContain('bridge:stop');
  });
  it('com uma bridge de verdade: a de quem subiu vale, e o outro MCP avisa uma vez (o bridge_status, sempre)', async () => {
    const s = await setup();
    await s.up.ensure();
    const other = new BridgeSupervisor({ port: s.port, configDir: s.configDir, root: s.root, autostart: true, env: { ...process.env, ZAP_RATE_PER_MINUTE: '20' } });
    expect(await other.ensure()).toBe('current');
    expect(other.takeNotice()).toContain('30 ações por minuto');
    expect(other.takeNotice()).toBeUndefined();
    expect(other.takeNotice(true)).toContain('30 ações por minuto');
  });
});

describe('build novo no disco', () => {
  it('a bridge que o Zap subiu, parada: troca pela do disco, espera a extensão voltar e avisa', async () => {
    const s = await setup(OLD, { timing: { reconnectMs: 5_000 } });
    await s.up.ensure();
    const ws = await extension(s);
    // Como a de verdade: tenta de novo até a bridge nova responder.
    ws.on('close', async () => {
      for (;;) {
        await settle(100);
        if (await extension(s).then(() => true, () => false)) return;
      }
    });
    s.build(NEW);
    const client = new BridgeClient({ port: s.port, configDir: s.configDir, supervisor: s.up });
    const r = await runToolCall(client, 'bridge_status', (c) => bridgeStatusHandler(c));
    expect(JSON.parse((r.content[0] as { text: string }).text)).toEqual({ ok: true, extensionConnected: true });
    expect((r.content[1] as { text: string }).text).toContain('reiniciada');
    expect(await running(s)).toMatchObject({ build: NEW, managed: true });
    expect(alive('cli.js')).toHaveLength(1);
    expect(await s.up.ensure()).toBe('current');
  }, 30_000);

  it('com um pedido em andamento, ou uma chamada de tool aberta entre dois passos: não corta; troca quando ela termina', async () => {
    const s = await setup();
    await s.up.ensure();
    const ws = await extension(s);
    const requests: { id: string }[] = [];
    ws.on('message', (d) => requests.push(JSON.parse(String(d))));
    s.build(NEW);
    const call = new BridgeClient({ port: s.port, configDir: s.configDir }).forCall('triage_unread');
    const inFlight = call.rpc('list_chats');
    while (requests.length === 0) await settle(10);
    expect(await s.up.ensure()).toBe('staleBusy');
    ws.send(JSON.stringify({ type: 'response', id: requests[0]!.id, ok: true, result: 1 }));
    expect(await inFlight).toEqual({ ok: true, result: 1 });
    // Fez todos os passos reservados, mas a tool ainda não terminou (o triage_unread lê em várias passagens).
    expect(await s.up.ensure()).toBe('staleBusy');
    expect(await running(s)).toMatchObject({ build: OLD });
    await call.endCall();
    expect(await s.up.ensure()).toBe('restarted');
    expect(await running(s)).toMatchObject({ build: NEW });
  }, 30_000);

  it('várias sessões veem o build novo ao mesmo tempo: uma troca só', async () => {
    const s = await setup();
    await s.up.ensure();
    s.build(NEW);
    const states = await Promise.all(Array.from({ length: 6 }, () => s.more().ensure()));
    expect(states.filter((x) => x === 'restarted')).toHaveLength(1);
    // As outras esperam a nova: nenhuma segue com a que está parando.
    expect(states.filter((x) => x === 'current')).toHaveLength(5);
    expect(await running(s)).toMatchObject({ build: NEW });
    expect(alive('cli.js')).toHaveLength(1);
  }, 30_000);

  it('subida à mão (pnpm bridge), de outro checkout, ou com o reinício desligado: avisa e não mexe', async () => {
    const s = await setup();
    const byHand = spawn(process.execPath, [s.cli], { stdio: 'ignore', env: { ZAP_PORT: String(s.port), ZAP_CONFIG_DIR: s.configDir } });
    while (typeof (await running(s)) === 'string') await settle(30);
    s.build(NEW);
    expect(await s.up.ensure()).toBe('staleManual');
    expect(s.up.takeNotice()).toContain('ATENÇÃO');
    expect(s.up.takeNotice()).toBeUndefined();
    expect(s.up.takeNotice(true)).toContain('ATENÇÃO');
    expect(byHand.exitCode).toBeNull();
    expect(await running(s)).toMatchObject({ build: OLD, managed: false });
  });

  it('dois checkouts com builds diferentes, um depois do outro, muitas vezes: a mesma bridge do começo ao fim', async () => {
    const s = await setup();
    await s.up.ensure();
    const pid = alive('cli.js');
    const theirs = s.more({ root: checkout(NEW).root });
    for (let i = 0; i < 5; i++) {
      expect(await theirs.ensure()).toBe('staleOtherCheckout');
      expect(await s.up.ensure()).toBe('current');
    }
    s.build(NEW);
    expect(await s.more({ autostart: false }).ensure()).toBe('staleAutostartOff');
    expect(alive('cli.js')).toEqual(pid);
    // O mesmo build em outra pasta não é problema nenhum.
    expect(await s.more({ root: checkout(OLD).root }).ensure()).toBe('current');
  }, 30_000);

  it('um build novo que não roda: a antiga continua no ar', async () => {
    const s = await setup();
    await s.up.ensure();
    writeFileSync(s.cli, '// zap-build:' + NEW + '\nthrow new Error("quebrado");\n');
    expect(await s.up.ensure()).toBe('staleNewBuildFails');
    expect(await running(s)).toMatchObject({ build: OLD });
    // Consertado com o mesmo hash (a falha era de fora do bundle): vale de novo depois do intervalo.
    s.build(NEW);
    expect(await s.up.ensure()).toBe('staleNewBuildFails');
    const patient = s.more({ timing: { retryMs: 300, reconnectMs: 300 } });
    writeFileSync(s.cli, '// zap-build:' + NEW + '\nthrow new Error("quebrado");\n');
    expect(await patient.ensure()).toBe('staleNewBuildFails');
    s.build(NEW);
    await settle(350);
    expect(await patient.ensure()).toBe('restarted');
  }, 30_000);

  it('a bridge sai entre a conferência e o primeiro pedido: sobe outra e manda uma vez; no meio de uma chamada, não', async () => {
    const s = await setup();
    let ensures = 0;
    const supervisor = {
      takeNotice: () => undefined,
      ensure: async () => {
        ensures++;
        const r = await s.up.ensure();
        if (ensures === 1) for (const pid of alive('cli.js')) process.kill(pid, 'SIGKILL');
        while (ensures === 1 && (await running(s)) !== 'none') await settle(10);
        return r;
      },
    };
    const call = new BridgeClient({ port: s.port, configDir: s.configDir, supervisor }).forCall('ping');
    expect(await call.rpc('ping')).toMatchObject({ ok: false, error: { code: 'EXTENSION_NOT_CONNECTED' } });
    expect(ensures).toBe(2);
    for (const pid of alive('cli.js')) process.kill(pid, 'SIGKILL');
    while ((await running(s)) !== 'none') await settle(10);
    expect(await failure(call.rpc('ping'))).toMatchObject({ code: 'BRIDGE_DOWN' });
    expect(ensures).toBe(2);
  });

  it('o usuário para a bridge com bridge:stop; a próxima chamada a sobe', async () => {
    const s = await setup();
    await s.up.ensure();
    expect(await requestStop(s.port, readToken(s.configDir)!, { build: OLD, by: 'user' })).toEqual({ ok: true });
    while ((await running(s)) !== 'none') await settle(20);
    expect(await s.up.ensure()).toBe('started');
  });
});
