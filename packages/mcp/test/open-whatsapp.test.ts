import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createBridge } from '@zap/bridge';
import type { Bridge } from '@zap/bridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { BridgeClient } from '../src/client';
import { createMcpServer } from '../src/server';
import { SERVER_INSTRUCTIONS, openWhatsappHandler, pingHandler } from '../src/tools';
import { BRIDGE_CLAIM_FILE, LAUNCH_CLAIM_FILE, claimLaunch, forceClaim, freshClaimSince, releaseLaunch } from '../src/launchclaim';
import {
  OPEN_WHATSAPP_TIMING, ZAP_CHROME_SCRIPT, defaultOpenWhatsappDeps, openWhatsapp, parseDebugPort, parseRunning, powershellArgs, resetOpenWhatsappState, zapRepoRoot,
} from '../src/whatsapp';
import type { OpenWhatsappDeps, OpenWhatsappTiming } from '../src/whatsapp';

// Sessão 0.6: open_whatsapp com uma bridge de verdade (porta 0), uma extensão simulada por WebSocket e o launcher e a checagem de
// processo simulados (contadores). Prazos curtos para a suíte ficar rápida.
const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const FAST: OpenWhatsappTiming = { totalDeadlineMs: 5_000, readyDeadlineMs: 700, reconnectDeadlineMs: 500, healthPollMs: 15, pingPollMs: 15, cooldownMs: 60_000, minLaunchLeftMs: 0 };

let bridge: Bridge | undefined;
const sockets: WebSocket[] = [];
beforeEach(() => resetOpenWhatsappState());
afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await bridge?.close();
  bridge = undefined;
  resetOpenWhatsappState();
});

async function start(requestTimeoutMs = 150) {
  const dir = mkdtempSync(join(tmpdir(), 'zap-open-'));
  bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, requestTimeoutMs });
  const port = await bridge.listen();
  return { port, dir, client: new BridgeClient({ port, configDir: dir }) };
}

/** Como a extensão responde ao ping. */
type Mode = 'ready' | 'loading' | 'noTab' | 'discarded' | 'silent' | { error: string };

/** Extensão simulada: responde ao ping conforme o modo (que o teste muda); conta os pings. */
function fakeExtension(port: number, token: string, ext: { mode: Mode; pings: number; wakes?: number; onWake?: () => void }): Promise<WebSocket> {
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
      if (m.method === 'wake_tab') {
        ext.wakes = (ext.wakes ?? 0) + 1;
        ext.onWake?.();
        ws.send(JSON.stringify({ type: 'response', id: m.id, ok: true, result: { woken: true } }));
        return;
      }
      if (mode === 'silent') return;
      const reply =
        mode === 'ready' || mode === 'loading'
          ? { ok: true, result: { pong: true, whatsappReady: mode === 'ready', ts: 1 } }
          : { ok: false, error: { code: mode === 'noTab' ? 'NO_WHATSAPP_TAB' : mode === 'discarded' ? 'WHATSAPP_TAB_DISCARDED' : mode.error, message: 'simulado' } };
      ws.send(JSON.stringify({ type: 'response', id: m.id, ...reply }));
    });
  });
}

/**
 * Dependências simuladas: launcher e checagem de processo com contadores e ações; a reserva de abertura de verdade, numa pasta de
 * configuração temporária (ou a dada, para simular processos que a dividem); sleep e relógio de verdade (prazos curtos).
 */
function fakeDeps(
  opts: {
    onLaunch?: () => void | Promise<void>;
    running?: () => Promise<boolean>;
    nowOffset?: () => number;
    configDir?: string;
    counts?: { launch: number; running: number };
  } = {},
) {
  const counts = opts.counts ?? { launch: 0, running: 0 };
  const configDir = opts.configDir ?? mkdtempSync(join(tmpdir(), 'zap-claim-'));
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
    claimLaunch: (nowMs, cooldownMs) => claimLaunch(configDir, nowMs, cooldownMs),
    releaseLaunch: (claimedAtMs) => {
      releaseLaunch(configDir, claimedAtMs);
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now() + (opts.nowOffset?.() ?? 0),
  };
  return { deps, counts, configDir };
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

  it('aba descartada pelo Chrome (sessão 0.7): acorda a mesma aba e espera ela carregar; nunca abre outra', async () => {
    const { port, client } = await start();
    const ext: { mode: Mode; pings: number; wakes?: number; onWake?: () => void } = { mode: 'discarded', pings: 0 };
    // Recarregando: primeiro sem content script, depois carregando, depois pronta.
    ext.onWake = () => {
      ext.mode = { error: 'CONTENT_SCRIPT_UNAVAILABLE' };
      setTimeout(() => (ext.mode = 'loading'), 60);
      setTimeout(() => (ext.mode = 'ready'), 120);
    };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts, configDir } = fakeDeps();
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(r.isError).toBeUndefined();
    expect(body(r)).toMatchObject({ outcome: 'awakened', opened: false });
    expect(ext.wakes).toBe(1);
    expect(counts).toEqual({ launch: 0, running: 0 });
    expect(freshClaimSince(configDir, Date.now(), FAST.cooldownMs)).toBeNull();
    // Acordada e nunca pronta: notReady, sem abrir.
    ext.mode = 'discarded';
    ext.onWake = () => void (ext.mode = 'loading');
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'notReady', opened: false });
    expect(counts.launch).toBe(0);
  });

  it('a extensão reconecta com a aba descartada, ou ela aparece descartada com a reserva na mão: acorda, não abre', async () => {
    const { port, client } = await start();
    const ext: { mode: Mode; pings: number; wakes?: number; onWake?: () => void } = { mode: 'discarded', pings: 0 };
    ext.onWake = () => void (ext.mode = 'ready');
    const { deps, counts } = fakeDeps({
      running: async () => {
        setTimeout(() => void fakeExtension(port, bridge!.token, ext), 40);
        return true;
      },
    });
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'awakened' });
    const second = {
      pings: 0, wakes: 0, onWake: undefined as (() => void) | undefined,
      get mode(): Mode {
        return this.wakes > 0 ? 'ready' : this.pings >= 2 ? 'discarded' : 'noTab';
      },
    };
    await fakeExtension(port, bridge!.token, second as unknown as { mode: Mode; pings: number });
    const held = fakeDeps();
    expect(body(await openWhatsappHandler(client, held.deps, FAST))).toMatchObject({ outcome: 'awakened' });
    expect(freshClaimSince(held.configDir, Date.now(), FAST.cooldownMs)).toBeNull();
    expect(counts.launch + held.counts.launch).toBe(0);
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

  it('a aba carregando passa a dizer que não há aba, ou a extensão cai: nunca abre daí', async () => {
    const { port, client } = await start();
    const ext = { mode: 'loading' as Mode, pings: 0 };
    const ws = await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps({ running: async () => false });
    setTimeout(() => (ext.mode = 'noTab'), 40);
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'notReady', opened: false });
    ext.mode = 'loading';
    setTimeout(() => ws.terminate(), 40);
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'notReady', opened: false });
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('reconectou carregando: espera ficar pronto (alreadyOpen); reconectou com erro: erro, sem abrir', async () => {
    const { port, client } = await start();
    const ext = { mode: 'loading' as Mode, pings: 0 };
    const { deps, counts } = fakeDeps({
      running: async () => {
        setTimeout(() => void fakeExtension(port, bridge!.token, ext), 40);
        return true;
      },
    });
    setTimeout(() => (ext.mode = 'ready'), 200);
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'alreadyOpen', reconnected: true });
    for (const ws of sockets.splice(0)) ws.terminate();
    await new Promise((r) => setTimeout(r, 30));
    ext.mode = { error: 'CONTENT_SCRIPT_UNAVAILABLE' };
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'error', code: 'CONTENT_SCRIPT_UNAVAILABLE' });
    expect(counts).toEqual({ launch: 0, running: 2 });
  });

  it('a reserva recente de outro também segura o caminho "extensão desconectada, Chrome fechado"', async () => {
    const { port, client } = await start();
    const { deps, counts, configDir } = fakeDeps({ running: async () => false });
    expect(claimLaunch(configDir, Date.now() - 5_000, FAST.cooldownMs)).toEqual({ ok: true });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'recentlyOpened', opened: false });
    expect(body(r).sinceSeconds).toBeGreaterThanOrEqual(5);
    expect(counts).toEqual({ launch: 0, running: 1 });
    // A abertura do outro responde durante a espera: alreadyOpen, ainda sem abrir.
    setTimeout(() => void fakeExtension(port, bridge!.token, { mode: 'ready', pings: 0 }), 60);
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'alreadyOpen', opened: false });
    expect(counts.launch).toBe(0);
  });

  it('dois processos (duas instâncias do módulo) com a mesma pasta de configuração: uma abertura só', async () => {
    const { port, client } = await start();
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    vi.resetModules();
    const a = await import('../src/whatsapp');
    vi.resetModules();
    const b = await import('../src/whatsapp');
    expect(a.openWhatsapp).not.toBe(b.openWhatsapp);
    const counts = { launch: 0, running: 0 };
    const configDir = mkdtempSync(join(tmpdir(), 'zap-shared-'));
    const onLaunch = () => void setTimeout(() => (ext.mode = 'ready'), 60);
    const da = fakeDeps({ configDir, counts, onLaunch }).deps;
    const db = fakeDeps({ configDir, counts, onLaunch }).deps;
    const outs = await Promise.all([a.openWhatsapp(client, da, FAST), b.openWhatsapp(client, db, FAST)]);
    expect(counts.launch).toBe(1);
    expect(outs.map((o) => o.outcome).sort()).toEqual(['alreadyOpen', 'opened']);
  });

  it('a reserva não pode ser criada (erro do sistema de arquivos): cannotCheck, sem abrir', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, { mode: 'noTab', pings: 0 });
    const notADir = join(mkdtempSync(join(tmpdir(), 'zap-file-')), 'arquivo');
    writeFileSync(notADir, 'x');
    const { deps, counts } = fakeDeps({ configDir: notADir });
    const r = await openWhatsappHandler(client, deps, FAST);
    expect(body(r)).toMatchObject({ outcome: 'cannotCheck', opened: false });
    expect(counts.launch).toBe(0);
  });

  it('prazo total: ping preso numa extensão muda (bridge com prazo maior) volta dentro do prazo', async () => {
    const { port, client } = await start(10_000);
    await fakeExtension(port, bridge!.token, { mode: 'silent', pings: 0 });
    const { deps, counts } = fakeDeps();
    const t = { ...FAST, totalDeadlineMs: 400 };
    const t0 = Date.now();
    const r = await openWhatsappHandler(client, deps, t);
    expect(Date.now() - t0).toBeLessThan(400 + 250);
    expect(body(r)).toMatchObject({ outcome: 'error', code: 'TIMEOUT' });
    expect(counts).toEqual({ launch: 0, running: 0 });
  });

  it('prazo total: depois de abrir, pings presos e um prazo de pronto maior ainda param no prazo total', async () => {
    const { port, client } = await start(10_000);
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts } = fakeDeps({ onLaunch: () => void (ext.mode = 'silent') });
    const t = { ...FAST, totalDeadlineMs: 500, readyDeadlineMs: 10_000 };
    const t0 = Date.now();
    const r = await openWhatsappHandler(client, deps, t);
    const took = Date.now() - t0;
    expect(body(r)).toMatchObject({ outcome: 'openedNoAnswer', opened: true });
    expect(took).toBeGreaterThanOrEqual(450);
    expect(took).toBeLessThan(500 + 250);
    expect(counts.launch).toBe(1);
  });

  it('prazo total: um launcher que não volta e uma conferência de processo que não volta também param no prazo', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, { mode: 'noTab', pings: 0 });
    const hang = fakeDeps({ onLaunch: () => new Promise<void>(() => undefined) });
    const t = { ...FAST, totalDeadlineMs: 300 };
    let t0 = Date.now();
    expect(body(await openWhatsappHandler(client, hang.deps, t))).toMatchObject({ outcome: 'openedNoAnswer' });
    expect(Date.now() - t0).toBeLessThan(300 + 250);
    for (const ws of sockets.splice(0)) ws.terminate();
    await new Promise((r) => setTimeout(r, 30));
    const stuck = fakeDeps({ running: () => new Promise<boolean>(() => undefined) });
    t0 = Date.now();
    expect(body(await openWhatsappHandler(client, stuck.deps, t))).toMatchObject({ outcome: 'cannotCheck' });
    expect(Date.now() - t0).toBeLessThan(300 + 250);
    expect(stuck.counts.launch).toBe(0);
  });

  it('openWhatsapp usa os prazos padrão quando não recebe outros', () => {
    expect(OPEN_WHATSAPP_TIMING).toEqual({ totalDeadlineMs: 110_000, readyDeadlineMs: 90_000, reconnectDeadlineMs: 40_000, healthPollMs: 1_000, pingPollMs: 2_500, cooldownMs: 180_000, minLaunchLeftMs: 20_000 });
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
    expect(parseRunning('debug-port\r\nrunning\r\n')).toBe(true);
    expect(parseDebugPort('debug-port\r\nrunning\r\n')).toBe(true);
    expect(parseDebugPort('running\r\n')).toBe(false);
    expect(parseDebugPort('not-running')).toBe(false);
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
    const rule = SERVER_INSTRUCTIONS.split('\n').find((l) => l.startsWith('7.'))!;
    for (const s of ['open_whatsapp', 'NO_WHATSAPP_TAB', 'WHATSAPP_TAB_DISCARDED', 'EXTENSION_NOT_CONNECTED', 'EXTENSION_DISCONNECTED', 'sem perguntar ao usuário', 'Nunca o abra de outro jeito', 'Playwright']) expect(rule).toContain(s);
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

describe('reserva de abertura (open-whatsapp.lock)', () => {
  const COOL = 180_000;
  const dir = () => mkdtempSync(join(tmpdir(), 'zap-lock-'));

  const claims = (d: string) => readdirSync(d).filter((f) => f.startsWith(LAUNCH_CLAIM_FILE));

  it('cria com a hora, modo 600; uma segunda reserva recente é recusada com o tempo desde a primeira', () => {
    const d = dir();
    const now = 1_000_000_000_000;
    expect(claimLaunch(d, now, COOL)).toEqual({ ok: true });
    expect(claims(d)).toEqual([expect.stringMatching(new RegExp('^open-whatsapp\\.lock\\.' + now + '\\.[0-9a-f]{16}$'))]);
    expect(statSync(join(d, claims(d)[0]!)).mode & 0o777).toBe(0o600);
    expect(claimLaunch(d, now + 10_000, COOL)).toEqual({ ok: false, fresh: true, sinceMs: 10_000 });
    expect(freshClaimSince(d, now + 10_000, COOL)).toBe(10_000);
    expect(claims(d)).toHaveLength(1);
  });

  it('velha (passou o intervalo) ou com hora muito no futuro: é tomada, e sai da pasta', () => {
    const d = dir();
    const now = 1_000_000_000_000;
    expect(claimLaunch(d, now, COOL)).toEqual({ ok: true });
    expect(claimLaunch(d, now + COOL, COOL)).toEqual({ ok: true });
    expect(freshClaimSince(d, now + COOL, COOL)).toBe(0);
    expect(claims(d)).toHaveLength(1);
    const e = dir();
    expect(claimLaunch(e, now + 10 * COOL, COOL)).toEqual({ ok: true });
    expect(claimLaunch(e, now, COOL)).toEqual({ ok: true });
  });

  it('o arquivo único das versões anteriores ainda vale: a hora dentro dele, ou a mtime se for ilegível', () => {
    const d = dir();
    const path = join(d, LAUNCH_CLAIM_FILE);
    writeFileSync(path, String(Date.now() - 5_000));
    expect(claimLaunch(d, Date.now(), COOL)).toMatchObject({ ok: false, fresh: true });
    writeFileSync(path, 'lixo');
    expect(claimLaunch(d, Date.now(), COOL)).toMatchObject({ ok: false, fresh: true });
    const old = new Date(Date.now() - 2 * COOL);
    utimesSync(path, old, old);
    expect(claimLaunch(d, Date.now(), COOL)).toEqual({ ok: true });
    expect(existsSync(path)).toBe(false);
  });

  it('--force grava sem conferir', () => {
    const d = dir();
    expect(claimLaunch(d, 5, COOL)).toEqual({ ok: true });
    expect(forceClaim(d, 1_000_000)).toBe(true);
    expect(freshClaimSince(d, 1_000_000, COOL)).toBe(0);
  });

  /**
   * N processos Node de verdade (o Node 24 roda o .ts direto) que já carregaram o módulo e esperam: cada pasta que recebem é uma rodada,
   * e todos tentam reservar ao mesmo tempo. Sem prazo a acertar: a rodada acaba quando todos responderam.
   */
  function racers(n: number) {
    const url = pathToFileURL(join(__dirname, '..', 'src', 'launchclaim.ts')).href;
    const code = 'import { createInterface } from "node:readline"; const m = await import(' + JSON.stringify(url) + '); console.log("pronto");' +
      'for await (const d of createInterface({ input: process.stdin })) console.log(JSON.stringify(m.claimLaunch(d, Date.now(), ' + COOL + ')));';
    const procs = Array.from({ length: n }, () => {
      const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'ignore'] });
      const lines = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
      return { p, next: async () => String((await lines.next()).value) };
    });
    return {
      ready: () => Promise.all(procs.map((x) => x.next())),
      round: (d: string) => {
        for (const x of procs) x.p.stdin.write(d + '\n');
        return Promise.all(procs.map(async (x) => JSON.parse(await x.next()) as { ok: boolean; fresh?: boolean }));
      },
      stop: () => procs.forEach((x) => x.p.kill()),
    };
  }

  // Sessão 0.7: a tomada de uma reserva velha por rename deixava dois ou mais ganharem (mais da metade das rodadas com os processos
  // sincronizados); este teste falhava só às vezes porque os processos quase nunca chegavam juntos.
  it('processos ao mesmo tempo: só um ganha em toda rodada, sem reserva, com uma velha e com várias velhas', async () => {
    const r = racers(8);
    try {
      await r.ready();
      for (let i = 0; i < 150; i++) {
        const d = dir();
        const old = String(Date.now() - 2 * COOL);
        if (i % 3 > 0) writeFileSync(join(d, LAUNCH_CLAIM_FILE), old);
        if (i % 3 > 1) for (const g of ['a', 'b']) writeFileSync(join(d, LAUNCH_CLAIM_FILE + '.' + old + '.' + g.repeat(16)), '');
        const out = await r.round(d);
        expect(out.filter((x) => x.ok), 'rodada ' + i).toHaveLength(1);
        expect(out.filter((x) => !x.ok && x.fresh === true), 'rodada ' + i).toHaveLength(7);
      }
    } finally {
      r.stop();
    }
  }, 120_000);

  it('uma reserva solta logo depois não deixa duas valendo ao mesmo tempo; a pasta não acumula reservas', () => {
    const d = dir();
    let now = 1_000_000_000_000;
    for (let i = 0; i < 6; i++) {
      expect(claimLaunch(d, now, COOL)).toEqual({ ok: true });
      expect(claimLaunch(d, now + 1, COOL)).toMatchObject({ ok: false, fresh: true });
      now += COOL;
    }
    expect(readdirSync(d)).toHaveLength(1);
    expect(claimLaunch(d, now, COOL)).toEqual({ ok: true });
    expect(releaseLaunch(d, now)).toBe(true);
    expect(claimLaunch(d, now + 1, COOL)).toEqual({ ok: true });
  });

  it('duas reservas com nomes diferentes não se misturam', () => {
    const d = dir();
    expect(claimLaunch(d, 5, COOL)).toEqual({ ok: true });
    expect(claimLaunch(d, 5, COOL, BRIDGE_CLAIM_FILE)).toEqual({ ok: true });
    expect(releaseLaunch(d, 5, BRIDGE_CLAIM_FILE)).toBe(true);
    expect(freshClaimSince(d, 6, COOL)).toBe(1);
  });
});

describe('open_whatsapp: programas reais trocados por falsos (wslpath, powershell.exe no PATH)', () => {
  const savedPath = process.env.PATH;
  const savedEnv = { mode: process.env.FAKE_PS_MODE, argv: process.env.FAKE_PS_ARGV };
  afterEach(() => {
    process.env.PATH = savedPath;
    if (savedEnv.mode === undefined) delete process.env.FAKE_PS_MODE;
    else process.env.FAKE_PS_MODE = savedEnv.mode;
    if (savedEnv.argv === undefined) delete process.env.FAKE_PS_ARGV;
    else process.env.FAKE_PS_ARGV = savedEnv.argv;
  });

  function fakeBin(withPowershell = true): { bin: string; argvFile: string } {
    const bin = mkdtempSync(join(tmpdir(), 'zap-bin-'));
    const argvFile = join(bin, 'argv.txt');
    writeFileSync(join(bin, 'wslpath'), '#!/bin/sh\nprintf "%s\\n" "C:\\zap\\scripts\\zap-chrome.ps1"\n');
    chmodSync(join(bin, 'wslpath'), 0o755);
    if (withPowershell) {
      writeFileSync(
        join(bin, 'powershell.exe'),
        [
          '#!/bin/sh',
          'for a in "$@"; do printf "%s\\n" "$a"; done > "$FAKE_PS_ARGV"',
          'case "$FAKE_PS_MODE" in',
          '  running) echo running ;;',
          '  not-running) echo not-running ;;',
          '  unknown) echo unknown ;;',
          '  fail) echo "At C:\\Users\\Fulano\\zap-chrome.ps1:1 segredo"; exit 3 ;;',
          '  sleep) sleep 5 ;;',
          '  *) echo "Chrome do Zap aberto." ;;',
          'esac',
          '',
        ].join('\n'),
      );
      chmodSync(join(bin, 'powershell.exe'), 0o755);
    }
    process.env.PATH = bin + ':' + savedPath;
    process.env.FAKE_PS_ARGV = argvFile;
    return { bin, argvFile };
  }
  const deps = (o: { cwd?: string; timeoutMs?: number } = {}) =>
    defaultOpenWhatsappDeps({ configDir: mkdtempSync(join(tmpdir(), 'zap-cfg-')), cwd: o.cwd ?? tmpdir(), timeoutMs: o.timeoutMs ?? 2_000 });
  const argv = (f: string) => readFileSync(f, 'utf8').split('\n').filter((l) => l.length > 0);
  const fixed = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\zap\\scripts\\zap-chrome.ps1'];

  it('abrir e conferir passam exatamente os argumentos fixos', async () => {
    const { argvFile } = fakeBin();
    process.env.FAKE_PS_MODE = 'open';
    await deps().launch();
    expect(argv(argvFile)).toEqual(fixed);
    process.env.FAKE_PS_MODE = 'running';
    expect(await deps().zapChromeRunning()).toBe(true);
    expect(argv(argvFile)).toEqual([...fixed, '-Running']);
    process.env.FAKE_PS_MODE = 'not-running';
    expect(await deps().zapChromeRunning()).toBe(false);
  });

  it('unknown do -Running: rejeita (não dá para saber)', async () => {
    fakeBin();
    process.env.FAKE_PS_MODE = 'unknown';
    await expect(deps().zapChromeRunning()).rejects.toThrow('linha de comando');
  });

  it('código de saída diferente de 0: só o código, nunca a saída do PowerShell', async () => {
    fakeBin();
    process.env.FAKE_PS_MODE = 'fail';
    const err = await deps().launch().then(() => undefined, (e: Error) => e);
    expect(err?.message).toBe('powershell.exe falhou (código 3)');
    expect(err?.message).not.toContain('Fulano');
    expect(err?.message).not.toContain('segredo');
  });

  it('passou do tempo', async () => {
    fakeBin();
    process.env.FAKE_PS_MODE = 'sleep';
    await expect(deps({ timeoutMs: 200 }).launch()).rejects.toThrow('passou do tempo');
  });

  it('sem powershell.exe: ENOENT vira "não encontrado"; sem a pasta de trabalho, diz isso', async () => {
    const { bin } = fakeBin(false);
    process.env.PATH = bin;
    await expect(deps().launch()).rejects.toThrow('powershell.exe não encontrado');
    fakeBin();
    await expect(deps({ cwd: '/caminho-que-nao-existe-zap' }).launch()).rejects.toThrow('não existe: o MCP do Zap precisa rodar no WSL com o disco C montado');
  });
});

describe('open_whatsapp: reserva solta depois de abrir e prazo mínimo para abrir', () => {
  it('releaseLaunch solta só a reserva que é nossa', () => {
    const d = mkdtempSync(join(tmpdir(), 'zap-rel-'));
    const now = Date.now();
    expect(claimLaunch(d, now, 60_000)).toEqual({ ok: true });
    expect(releaseLaunch(d, now - 1)).toBe(false);
    expect(freshClaimSince(d, now, 60_000)).toBe(0);
    expect(releaseLaunch(d, now)).toBe(true);
    expect(freshClaimSince(d, now, 60_000)).toBeNull();
    expect(releaseLaunch(d, now)).toBe(false);
  });

  it('abriu e o WhatsApp respondeu: a reserva sai, e uma janela fechada logo depois pode ser reaberta', async () => {
    const { port, client } = await start();
    const ext = { mode: 'noTab' as Mode, pings: 0 };
    await fakeExtension(port, bridge!.token, ext);
    const { deps, counts, configDir } = fakeDeps({ onLaunch: () => void setTimeout(() => (ext.mode = 'ready'), 40) });
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'opened' });
    expect(freshClaimSince(configDir, Date.now(), FAST.cooldownMs)).toBeNull();
    ext.mode = 'noTab';
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'opened' });
    expect(counts.launch).toBe(2);
  });

  it('com a reserva na mão, confere de novo: se o WhatsApp já responde, solta a reserva e não abre', async () => {
    const { port, client } = await start();
    const ext = {
      pings: 0,
      get mode(): Mode {
        return this.pings >= 2 ? 'ready' : 'noTab';
      },
    };
    await fakeExtension(port, bridge!.token, ext as unknown as { mode: Mode; pings: number });
    const { deps, counts, configDir } = fakeDeps();
    expect(body(await openWhatsappHandler(client, deps, FAST))).toMatchObject({ outcome: 'alreadyOpen', opened: false });
    expect(counts.launch).toBe(0);
    expect(freshClaimSince(configDir, Date.now(), FAST.cooldownMs)).toBeNull();
  });

  it('sem tempo para abrir e esperar: não reserva nem abre', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, { mode: 'noTab', pings: 0 });
    const { deps, counts, configDir } = fakeDeps();
    const r = await openWhatsappHandler(client, deps, { ...FAST, minLaunchLeftMs: FAST.totalDeadlineMs + 1 });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ outcome: 'error', opened: false, code: 'TIMEOUT' });
    expect(counts.launch).toBe(0);
    expect(freshClaimSince(configDir, Date.now(), FAST.cooldownMs)).toBeNull();
  });
});
