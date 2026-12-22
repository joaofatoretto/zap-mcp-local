import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createBridge } from '@zap/bridge';
import type { Bridge } from '@zap/bridge';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BridgeClient } from '../src/client';
import { createMcpServer } from '../src/server';
import { SERVER_INSTRUCTIONS, openWhatsappHandler, pingHandler } from '../src/tools';
import {
  OPEN_WHATSAPP_TIMING, ZAP_CHROME_SCRIPT, openWhatsapp, parseRunning, powershellArgs, resetOpenWhatsappState, zapRepoRoot,
} from '../src/whatsapp';
import type { OpenWhatsappDeps, OpenWhatsappTiming } from '../src/whatsapp';

// Sessão 0.6: open_whatsapp com uma bridge de verdade (porta 0), uma extensão simulada por WebSocket e o launcher e a checagem de
// processo simulados (contadores). Prazos curtos para a suíte ficar rápida.
const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const FAST: OpenWhatsappTiming = { readyDeadlineMs: 700, reconnectDeadlineMs: 500, healthPollMs: 15, pingPollMs: 15, cooldownMs: 60_000 };

let bridge: Bridge | undefined;
const sockets: WebSocket[] = [];
beforeEach(() => resetOpenWhatsappState());
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await bridge?.close();
  bridge = undefined;
  resetOpenWhatsappState();
});

async function start() {
  const dir = mkdtempSync(join(tmpdir(), 'zap-open-'));
  bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, requestTimeoutMs: 150 });
  const port = await bridge.listen();
  return { port, dir, client: new BridgeClient({ port, configDir: dir }) };
}

/** Como a extensão responde ao ping. */
type Mode = 'ready' | 'loading' | 'noTab' | 'silent' | { error: string };

/** Extensão simulada: responde ao ping conforme o modo (que o teste muda); conta os pings. */
function fakeExtension(port: number, token: string, ext: { mode: Mode; pings: number }): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ext', { headers: { Origin: 'chrome-extension://' + EXT_ID } });
    sockets.push(ws);
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token, version: '1' })));
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'auth_ok') resolve(ws);
      if (m.type !== 'request') return;
      if (m.method === 'ping') ext.pings++;
      const mode = ext.mode;
      if (mode === 'silent') return;
      const reply =
        mode === 'ready' || mode === 'loading'
          ? { ok: true, result: { pong: true, whatsappReady: mode === 'ready', ts: 1 } }
          : { ok: false, error: { code: mode === 'noTab' ? 'NO_WHATSAPP_TAB' : mode.error, message: 'simulado' } };
      ws.send(JSON.stringify({ type: 'response', id: m.id, ...reply }));
    });
  });
}

/** Dependências simuladas: launcher e checagem de processo com contadores e ações; sleep e relógio de verdade (prazos curtos). */
function fakeDeps(opts: { onLaunch?: () => void | Promise<void>; running?: () => Promise<boolean>; nowOffset?: () => number } = {}) {
  const counts = { launch: 0, running: 0 };
  const deps: OpenWhatsappDeps = {
    launch: async () => {
      counts.launch++;
      await opts.onLaunch?.();
    },
    zapChromeRunning: async () => {
      counts.running++;
      if (!opts.running) throw new Error('não devia conferir o processo');
      return opts.running();
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now() + (opts.nowOffset?.() ?? 0),
  };
  return { deps, counts };
}

const body = (r: { content: { type: string; text?: string }[] }) => JSON.parse(r.content[0]?.text ?? '');

describe('open_whatsapp', () => {
  it('WhatsApp já aberto: nada é aberto nem conferido', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, { mode: 'ready', pings: 0 });
    const { deps, counts } = fakeDeps();
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(r.isError).toBeUndefined();
    expect(body(r)).toMatchObject({ outcome: 'alreadyOpen', opened: false });
    expect(body(r).note).toContain('Repita');
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('NO_WHATSAPP_TAB: abre uma vez e espera o WhatsApp responder pronto', async () => {
    const { port, client } = await start();
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps({ onLaunch: () => void setTimeout(() => (ext.mode = 'ready'), 60) });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'opened', opened: true });
    expect(r.isError).toBeUndefined();
    expect(counts).toEqual({ launch: 1, running: 0 });
  });

  it('extensão desconectada e Chrome do Zap fechado: abre e espera a extensão conectar', async () => {
    const { port, client } = await start();
    const { deps, counts } = fakeDeps({
      running: async () => false,
      onLaunch: () => void setTimeout(() => void fakeExtension(port, bridge!.token, { mode: 'ready', pings: 0 }), 80),
    });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'opened', opened: true });
    expect(counts).toEqual({ launch: 1, running: 1 });
  });

  it('extensão desconectada e Chrome do Zap aberto: não abre, espera a extensão reconectar', async () => {
    const { port, client } = await start();
    const { deps, counts } = fakeDeps({
      running: async () => {
        setTimeout(() => void fakeExtension(port, bridge!.token, { mode: 'ready', pings: 0 }), 80);
        return true;
      },
    });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'alreadyOpen', opened: false, reconnected: true });
    expect(counts).toEqual({ launch: 0, running: 1 });
  });

  it('Chrome do Zap aberto, reconecta sem aba do WhatsApp: aí abre', async () => {
    const { port, client } = await start();
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    const { deps, counts } = fakeDeps({
      running: async () => {
        setTimeout(() => void fakeExtension(port, bridge!.token, ext), 50);
        return true;
      },
      onLaunch: () => void setTimeout(() => (ext.mode = 'ready'), 50),
    });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'opened', opened: true });
    expect(counts).toEqual({ launch: 1, running: 1 });
  });

  it('Chrome do Zap aberto e a extensão nunca reconecta: extensionNotConnected, sem abrir', async () => {
    const { client } = await start();
    const { deps, counts } = fakeDeps({ running: async () => true });
    const t0 = Date.now();
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(FAST.reconnectDeadlineMs - 20);
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ outcome: 'extensionNotConnected', opened: false });
    expect(body(r).note).toContain('token');
    expect(counts).toEqual({ launch: 0, running: 1 });
  });

  it('não dá para conferir o processo: cannotCheck, sem abrir', async () => {
    const { client } = await start();
    const { deps, counts } = fakeDeps({ running: async () => Promise.reject(new Error('powershell.exe falhou (código 1)')) });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ outcome: 'cannotCheck', opened: false, message: 'powershell.exe falhou (código 1)' });
    expect(counts).toEqual({ launch: 0, running: 1 });
  });

  it('bridge fora do ar: erro com a dica de subir a bridge, sem abrir nem conferir', async () => {
    const { dir } = await start();
    await bridge!.close();
    bridge = undefined;
    const { deps, counts } = fakeDeps();
    const r = await openWhatsappHandler(new BridgeClient({ port: 1, configDir: dir }), deps, FAST);
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ outcome: 'error', opened: false, code: 'BRIDGE_DOWN' });
    expect(body(r).note).toContain('pnpm bridge');
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('sem token: erro, sem abrir', async () => {
    const { deps, counts } = fakeDeps();
    const r = await openWhatsappHandler(new BridgeClient({ port: 1, configDir: mkdtempSync(join(tmpdir(), 'zap-empty-')) }), deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'error', code: 'NO_TOKEN' });
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('token errado (UNAUTHORIZED): erro, sem abrir', async () => {
    const { port } = await start();
    const other = mkdtempSync(join(tmpdir(), 'zap-wrong-'));
    writeFileSync(join(other, 'token'), '0'.repeat(64));
    const { deps, counts } = fakeDeps();
    const r = await openWhatsappHandler(new BridgeClient({ port, configDir: other }), deps, FAST);
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ outcome: 'error', code: 'UNAUTHORIZED' });
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('CONTENT_SCRIPT_UNAVAILABLE e TIMEOUT: erro com a dica, sem abrir', async () => {
    const { port, client } = await start();
    const ext = { mode: { error: 'CONTENT_SCRIPT_UNAVAILABLE' } as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps();
    const a = await openWhatsappHandler(client, deps, FAST);
    expect(body(a)).toMatchObject({ outcome: 'error', code: 'CONTENT_SCRIPT_UNAVAILABLE' });
    expect(body(a).note).toContain('Recarregue');
    ext.mode = 'silent';
    const b = await openWhatsappHandler(client, deps, FAST);
    expect(body(b)).toMatchObject({ outcome: 'error', code: 'TIMEOUT' });
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('o launcher falha: launchFailed com a mensagem curta', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, { mode: 'noTab', pings: 0 });
    const { deps, counts } = fakeDeps({ onLaunch: () => Promise.reject(new Error('powershell.exe não encontrado\n    at pilha')) });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ outcome: 'launchFailed', opened: false, message: 'powershell.exe não encontrado' });
    expect(counts.launch).toBe(1);
  });

  it('abriu e nunca responde: openedNoAnswer dentro do prazo', async () => {
    const { client } = await start();
    const { deps, counts } = fakeDeps({ running: async () => false });
    const t0 = Date.now();
    const r = await openWhatsappHandler(client, deps, FAST);
    const took = Date.now() - t0;
    expect(body(r)).toMatchObject({ outcome: 'openedNoAnswer', opened: true });
    expect(r.isError).toBe(true);
    expect(took).toBeGreaterThanOrEqual(FAST.readyDeadlineMs - 20);
    expect(took).toBeLessThan(FAST.readyDeadlineMs + 1000);
    expect(counts).toEqual({ launch: 1, running: 1 });
  });

  it('abriu, a aba responde mas o WhatsApp não fica pronto: openedNotReady (QR code?)', async () => {
    const { port, client } = await start();
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps({ onLaunch: () => void (ext.mode = 'loading') });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'openedNotReady', opened: true });
    expect(body(r).note).toContain('QR code');
    expect(counts.launch).toBe(1);
  });

  it('aba aberta e carregando: não abre; espera ficar pronta (ou notReady no prazo)', async () => {
    const { port, client } = await start();
    const ext = { mode: 'loading' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps();
    setTimeout(() => (ext.mode = 'ready'), 60);
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'alreadyOpen', opened: false });
    ext.mode = 'loading';
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'notReady', opened: false });
    expect(r.isError).toBe(true);
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('duas chamadas ao mesmo tempo: uma abertura só, o mesmo resultado', async () => {
    const { port, client } = await start();
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps({ onLaunch: () => void setTimeout(() => (ext.mode = 'ready'), 60) });
    const [a, b] = await Promise.all([openWhatsappHandler(client, deps, FAST), openWhatsappHandler(client, deps, FAST)]);
    expect(body(a)).toMatchObject({ outcome: 'opened' });
    expect(body(b)).toMatchObject({ outcome: 'opened' });
    expect(counts.launch).toBe(1);
  });

  it('intervalo depois de abrir: uma abertura que não respondeu não se repete logo; passado o intervalo, abre de novo', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, { mode: 'noTab', pings: 0 });
    let offset = 0;
    const { deps, counts } = fakeDeps({ nowOffset: () => offset });
    const t: OpenWhatsappTiming = { ...FAST, readyDeadlineMs: 120 };
    expect(body(await openWhatsappHandler(client, deps, t))).toMatchObject({ outcome: 'openedNoAnswer' });
    const again = await openWhatsappHandler(client, deps, t);
    expect(again.isError).toBe(true);
    expect(body(again)).toMatchObject({ outcome: 'recentlyOpened', opened: false });
    expect(counts.launch).toBe(1);
    offset = t.cooldownMs + 1;
    expect(body(await openWhatsappHandler(client, deps, t))).toMatchObject({ outcome: 'openedNoAnswer' });
    expect(counts.launch).toBe(2);
  });

  it('openWhatsapp usa os prazos padrão quando não recebe outros', () => {
    expect(OPEN_WHATSAPP_TIMING).toEqual({ readyDeadlineMs: 90_000, reconnectDeadlineMs: 40_000, healthPollMs: 1_000, pingPollMs: 2_500, cooldownMs: 180_000 });
    expect(typeof openWhatsapp).toBe('function');
  });
});

describe('open_whatsapp: launcher real (só os argumentos, nada é executado)', () => {
  it('argumentos fixos: abrir sem argumentos ao script; conferir só com -Running', () => {
    const p = 'C:\\zap\\scripts\\zap-chrome.ps1';
    expect(powershellArgs(p, 'open')).toEqual(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', p]);
    expect(powershellArgs(p, 'running')).toEqual(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', p, '-Running']);
  });

  it('a raiz do repositório tem o launcher', () => {
    expect(existsSync(join(zapRepoRoot(), ZAP_CHROME_SCRIPT))).toBe(true);
  });

  it('lê a resposta do -Running', () => {
    expect(parseRunning('running\r\n')).toBe(true);
    expect(parseRunning('not-running\n')).toBe(false);
    expect(() => parseRunning('')).toThrow();
    expect(() => parseRunning('talvez')).toThrow();
  });
});

describe('open_whatsapp no servidor MCP e nas instruções', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it('a tool está registrada sem parâmetros e a descrição diz para chamar sem perguntar', async () => {
    const server = createMcpServer(new BridgeClient({ port: 1, configDir: tmpdir() }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'teste', version: '0.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    close = async () => {
      await client.close();
      await server.close();
    };
    const tool = (await client.listTools()).tools.find((t) => t.name === 'open_whatsapp');
    expect(tool).toBeDefined();
    expect(Object.keys(tool!.inputSchema.properties ?? {})).toEqual([]);
    expect(tool!.description).toContain('sem perguntar ao usuário');
    expect(tool!.description).toContain('NO_WHATSAPP_TAB');
    expect(tool!.description).toContain('Chrome do Zap');
  });

  it('as instruções e as dicas de NO_WHATSAPP_TAB e EXTENSION_NOT_CONNECTED mandam chamar open_whatsapp', async () => {
    const rule = SERVER_INSTRUCTIONS.split('\n').find((l) => l.startsWith('6.'))!;
    for (const s of ['open_whatsapp', 'NO_WHATSAPP_TAB', 'EXTENSION_NOT_CONNECTED', 'sem perguntar ao usuário', 'Playwright']) expect(rule).toContain(s);
    // As dicas aparecem no erro do ping.
    const { port, client } = await start();
    const none = (await pingHandler(client)).content[0] as { text: string };
    expect(none.text).toContain('EXTENSION_NOT_CONNECTED');
    expect(none.text).toContain('open_whatsapp');
    expect(none.text).toContain('token');
    await fakeExtension(port, bridge!.token, { mode: 'noTab', pings: 0 });
    const noTab = (await pingHandler(client)).content[0] as { text: string };
    expect(noTab.text).toContain('NO_WHATSAPP_TAB');
    expect(noTab.text).toContain('open_whatsapp');
  });
});
