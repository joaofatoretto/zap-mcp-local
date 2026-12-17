import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBridge } from '@zap/bridge';
import type { Bridge } from '@zap/bridge';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BridgeClient } from '../src/client';
import { bridgeStatusHandler, domProbeHandler, pingHandler } from '../src/tools';
import { createMcpServer } from '../src/server';

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

async function start() {
  const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-'));
  bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, requestTimeoutMs: 300 });
  const port = await bridge.listen();
  return { port, dir, client: new BridgeClient({ port, configDir: dir }) };
}

function fakeExtension(port: number, token: string, respond: boolean): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ext', { headers: { Origin: 'chrome-extension://' + EXT_ID } });
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token, version: '1' })));
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'auth_ok') resolve(ws);
      if (m.type === 'request' && respond) {
        ws.send(JSON.stringify({ type: 'response', id: m.id, ok: true, result: { pong: true, whatsappReady: true, ts: 123 } }));
      }
    });
  });
}

const textOf = (r: { content: { type: string; text?: string }[] }) => r.content[0]?.text ?? '';

describe('tools', () => {
  it('ping faz a volta completa e devolve roundTripMs', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, true);
    const r = await pingHandler(client);
    expect(r.isError).toBeUndefined();
    const body = JSON.parse(textOf(r as any));
    expect(body).toMatchObject({ pong: true, whatsappReady: true, ts: 123 });
    expect(typeof body.roundTripMs).toBe('number');
  });

  it('ping sem extensão: erro com dica', async () => {
    const { client } = await start();
    const r = await pingHandler(client);
    expect(r.isError).toBe(true);
    expect(textOf(r as any)).toContain('EXTENSION_NOT_CONNECTED');
  });

  it('ping com extensão muda: TIMEOUT', async () => {
    const { port, client } = await start();
    await fakeExtension(port, bridge!.token, false);
    const r = await pingHandler(client);
    expect(r.isError).toBe(true);
    expect(textOf(r as any)).toContain('TIMEOUT');
  });

  it('bridge_status reflete a conexão', async () => {
    const { port, client } = await start();
    expect(JSON.parse(textOf((await bridgeStatusHandler(client)) as any))).toEqual({ ok: true, extensionConnected: false });
    await fakeExtension(port, bridge!.token, true);
    expect(JSON.parse(textOf((await bridgeStatusHandler(client)) as any))).toEqual({ ok: true, extensionConnected: true });
  });

  it('bridge fora do ar: mensagem em português mandando rodar pnpm bridge', async () => {
    const { dir } = await start();
    await bridge!.close();
    const client = new BridgeClient({ port: 1, configDir: dir });
    for (const r of [await pingHandler(client), await bridgeStatusHandler(client)]) {
      expect(r.isError).toBe(true);
      expect(textOf(r as any)).toContain('pnpm bridge');
    }
  });

  it('sem arquivo de token: erro claro', async () => {
    const client = new BridgeClient({ port: 1, configDir: mkdtempSync(join(tmpdir(), 'zap-empty-')) });
    const r = await pingHandler(client);
    expect(r.isError).toBe(true);
    expect(textOf(r as any)).toContain('pnpm bridge');
  });
});

describe('dom_probe', () => {
  const probeResult = {
    root: 'pane-side',
    tree: { tag: 'div', id: 'pane-side', children: [{ tag: 'span', text: 'aa 99' }, { tag: '…', repeated: 3 }] },
    stats: { nodesVisited: 2, nodesReturned: 3, truncated: false },
  };

  /** Extensão simulada: guarda o último request e responde conforme o método. */
  function probeExtension(port: number, token: string, reply: (m: any) => unknown): Promise<{ ws: WebSocket; seen: any[] }> {
    return new Promise((resolve, reject) => {
      const seen: any[] = [];
      const ws = new WebSocket('ws://127.0.0.1:' + port + '/ext', { headers: { Origin: 'chrome-extension://' + EXT_ID } });
      ws.on('error', reject);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token, version: '1' })));
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.type === 'auth_ok') resolve({ ws, seen });
        if (m.type === 'request') {
          seen.push(m);
          ws.send(JSON.stringify({ type: 'response', id: m.id, ...(reply(m) as object) }));
        }
      });
    });
  }

  it('faz a volta pela bridge, repassa os params e devolve JSON compacto', async () => {
    const { port, client } = await start();
    const ext = await probeExtension(port, bridge!.token, () => ({ ok: true, result: probeResult }));
    const r = await domProbeHandler(client, { root: 'pane-side', maxDepth: 10, collapseRepeats: false });
    expect(r.isError).toBeUndefined();
    const raw = textOf(r as any);
    expect(JSON.parse(raw)).toEqual(probeResult);
    expect(raw).toBe(JSON.stringify(probeResult)); // compacto, sem indentação
    expect(ext.seen).toHaveLength(1);
    expect(ext.seen[0]).toMatchObject({ method: 'dom_probe', params: { root: 'pane-side', maxDepth: 10, collapseRepeats: false } });
  });

  it('sem params manda um objeto vazio (a extensão aplica os padrões)', async () => {
    const { port, client } = await start();
    const ext = await probeExtension(port, bridge!.token, () => ({ ok: true, result: probeResult }));
    await domProbeHandler(client);
    expect(ext.seen[0]).toMatchObject({ method: 'dom_probe', params: {} });
  });

  it('erro da extensão vira erro do tool, com dica para ROOT_NOT_FOUND', async () => {
    const { port, client } = await start();
    await probeExtension(port, bridge!.token, () => ({ ok: false, error: { code: 'ROOT_NOT_FOUND', message: 'sem main' } }));
    const r = await domProbeHandler(client, { root: 'main' });
    expect(r.isError).toBe(true);
    expect(textOf(r as any)).toContain('ROOT_NOT_FOUND');
    expect(textOf(r as any)).toContain('sem main');
    expect(textOf(r as any)).toContain('conversa');
  });

  it('sem extensão e bridge fora do ar: erros claros', async () => {
    const { client, dir } = await start();
    const none = await domProbeHandler(client);
    expect(none.isError).toBe(true);
    expect(textOf(none as any)).toContain('EXTENSION_NOT_CONNECTED');
    await bridge!.close();
    const down = await domProbeHandler(new BridgeClient({ port: 1, configDir: dir }));
    expect(down.isError).toBe(true);
    expect(textOf(down as any)).toContain('pnpm bridge');
  });

  it('o servidor MCP registra dom_probe, com aviso de que só há estrutura mascarada', async () => {
    const { client } = await start();
    const server = createMcpServer(client) as any;
    const tool = server._registeredTools['dom_probe'];
    expect(tool).toBeDefined();
    expect(tool.description).toContain('apenas estrutura mascarada');
    const parsed = tool.inputSchema.safeParse({});
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ root: 'app', maxDepth: 40, maxNodes: 4000, collapseRepeats: true });
    expect(tool.inputSchema.safeParse({ root: 'html' }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ maxNodes: 15001 }).success).toBe(false);
  });
});
