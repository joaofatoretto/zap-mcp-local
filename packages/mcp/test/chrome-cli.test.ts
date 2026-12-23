import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runChromeCli } from '../src/chrome-cli';
import { BridgeError } from '../src/client';
import type { BridgeClient } from '../src/client';
import { claimLaunch, freshClaimSince } from '../src/launchclaim';
import { DEBUG_PORT_WARNING, bridgeStatusHandler } from '../src/tools';
import { powershellArgs } from '../src/whatsapp';

// pnpm chrome (sessão 0.7): bridge e launcher simulados.
type Reply = { ok: true } | string;
function setup(reply: Reply, launcher: Record<string, string | Error> = {}) {
  const configDir = mkdtempSync(join(tmpdir(), 'zap-chrome-'));
  const ran: string[] = [];
  const said: string[] = [];
  const methods: string[] = [];
  const client = {
    rpc: async (method: string) => {
      methods.push(method);
      if (method === 'wake_tab') return { ok: true, result: { woken: true } };
      if (reply === 'BRIDGE_DOWN') throw new BridgeError('BRIDGE_DOWN', 'x');
      return typeof reply === 'string' ? { ok: false, error: { code: reply, message: 'x' } } : { ok: true, result: {} };
    },
  } as unknown as BridgeClient;
  const run = (...argv: string[]) => runChromeCli(argv, {
    client, configDir, now: () => 1_000_000, print: (l) => void said.push(l),
    launcher: async (mode) => {
      ran.push(mode);
      const out = launcher[mode] ?? '';
      if (out instanceof Error) throw out;
      return out;
    },
  });
  return { run, ran, said: () => said.join('\n'), configDir, methods };
}

describe('pnpm chrome', () => {
  it('o WhatsApp já responde: não abre', async () => {
    const s = setup({ ok: true });
    expect(await s.run()).toBe(0);
    expect(s.ran).toEqual([]);
  });
  it('a bridge diz que não há aba: abre, com a reserva', async () => {
    const s = setup('NO_WHATSAPP_TAB');
    expect(await s.run()).toBe(0);
    expect(s.ran).toEqual(['open']);
    expect(freshClaimSince(s.configDir, 1_000_000, 60_000)).toBe(0);
  });
  it('aba descartada: acorda, não abre outra', async () => {
    const s = setup('WHATSAPP_TAB_DISCARDED');
    expect(await s.run()).toBe(0);
    expect(s.methods).toEqual(['ping', 'wake_tab']);
    expect(s.ran).toEqual([]);
  });
  it('bridge fora do ar, extensão desconectada ou erro: confere o processo; aberto ou sem dar para saber, não abre', async () => {
    for (const why of ['BRIDGE_DOWN', 'EXTENSION_NOT_CONNECTED', 'UNAUTHORIZED', 'CONTENT_SCRIPT_UNAVAILABLE', 'TIMEOUT']) {
      const open = setup(why, { running: 'running\r\n' });
      expect(await open.run(), why).toBe(1);
      expect(open.ran).toEqual(['running']);
      expect(open.said()).toContain('--force');
      for (const out of ['unknown', '', new Error('falhou')]) {
        const s = setup(why, { running: out });
        expect(await s.run()).toBe(1);
        expect(s.ran).toEqual(['running']);
      }
      const closed = setup(why, { running: 'not-running' });
      expect(await closed.run()).toBe(0);
      expect(closed.ran).toEqual(['running', 'open']);
    }
  });
  it('avisa da porta de depuração', async () => {
    const s = setup('BRIDGE_DOWN', { running: 'debug-port\nrunning' });
    expect(await s.run()).toBe(1);
    expect(s.said()).toContain('porta de depuração');
  });
  it('aberto há pouco por outro: não abre; --force abre e grava a reserva', async () => {
    const s = setup('NO_WHATSAPP_TAB');
    claimLaunch(s.configDir, 990_000, 60_000);
    expect(await s.run()).toBe(0);
    expect(s.said()).toContain('há 10 s');
    expect(s.ran).toEqual([]);
    expect(await s.run('--force')).toBe(0);
    expect(s.ran).toEqual(['open']);
    expect(freshClaimSince(s.configDir, 1_000_000, 5_000)).toBe(0);
  });
  it('só as opções conhecidas chegam ao launcher', async () => {
    const s = setup({ ok: true }, { shortcutDryRun: 'atalho' });
    expect(await s.run('-Shortcut', '-DryRun')).toBe(0);
    expect(s.ran).toEqual(['shortcutDryRun']);
    for (const bad of [['--remote-debugging-port=9333'], ['-ProfileDir', 'x" --remote-debugging-port=1'], ['-ChromePath', 'x'], ['--force', '-DryRun'], ['constructor']]) {
      expect(await s.run(...bad), bad.join(' ')).toBe(2);
    }
    expect(s.ran).toHaveLength(1);
  });
});

describe('porta de depuração', () => {
  const root = join(__dirname, '..', '..', '..');
  const files = (dir: string): string[] => readdirSync(dir).filter((f) => !['node_modules', 'dist', 'test'].includes(f)).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

  it('o caminho normal nunca a põe: nenhum argumento do launcher, nem as opções do zap-chrome.ps1', () => {
    for (const mode of ['open', 'running', 'shortcut', 'dryRun', 'shortcutDryRun'] as const) expect(powershellArgs('x.ps1', mode).join(' ')).not.toMatch(/debug/i);
    const ps1 = readFileSync(join(root, 'scripts/zap-chrome.ps1'), 'utf8').split('\n').filter((l) => !l.trimStart().startsWith('#'));
    // A única menção fora dos comentários é a conferência do -Running.
    expect(ps1.filter((l) => l.includes('remote-debugging')).map((l) => l.trim())).toEqual([expect.stringMatching(/^if \(\$cmd\.IndexOf\('--remote-debugging-'/)]);
  });
  it('nada do produto usa as ferramentas de desenvolvimento, e nada em scripts importa o fonte dos pacotes', () => {
    const product = ['bridge', 'mcp', 'extension', 'shared'].flatMap((p) => files(join(root, 'packages', p)));
    expect(product.length).toBeGreaterThan(50);
    for (const f of product) expect(readFileSync(f, 'utf8'), f).not.toMatch(/(from|import\(|require\()\s*['"][^'"]*(scripts\/dev|cdp|playwright|puppeteer)/i);
    for (const f of files(join(root, 'scripts'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/packages\/\w+\/src/);
  });
  it('o bridge_status diz se ela está aberta; sem dar para saber, não inventa', async () => {
    const client = { health: async () => ({ ok: true, extensionConnected: true }) } as unknown as BridgeClient;
    const status = async (v: () => Promise<boolean | null>) => (await bridgeStatusHandler(client, v)).content.map((c) => (c as { text: string }).text);
    expect(await status(async () => false)).toEqual([expect.stringMatching(/"chromeDebugPort": ?false/)]);
    expect(await status(async () => true)).toEqual([expect.stringMatching(/"chromeDebugPort": ?true/), DEBUG_PORT_WARNING]);
    expect(await status(async () => null)).toEqual([expect.stringMatching(/"chromeDebugPort": ?"unknown"/)]);
    expect(await status(async () => Promise.reject(new Error('x')))).toEqual([expect.stringMatching(/"chromeDebugPort": ?"unknown"/)]);
  });
});
