import { statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../src/index';
import http from 'node:http';
import { connectExt, fakeExtension, httpReq, ORIGIN, rpc, startBridge } from './helpers';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

describe('token', () => {
  it('cria o arquivo com 32 bytes hex e modo 600, e reaproveita', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    expect(s.bridge.token).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(join(s.dir, 'token')).mode & 0o777).toBe(0o600);
    const again = await startBridge({ configDir: s.dir });
    expect(again.bridge.token).toBe(s.bridge.token);
    await again.bridge.close();
  });
});

describe('caminho feliz', () => {
  it('ping: rpc -> bridge -> extensão -> volta', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    await fakeExtension(s.port, s.bridge.token);
    const r = await rpc(s.port, s.bridge.token);
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    expect(r.json.result).toMatchObject({ pong: true, whatsappReady: true });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    const h = await httpReq(s.port, { method: 'GET', path: '/health' });
    expect(h.json).toEqual({ ok: true, extensionConnected: true });
  });
  it('repassa erro da extensão', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    await fakeExtension(s.port, s.bridge.token);
    const r = await rpc(s.port, s.bridge.token, {}, JSON.stringify({ method: 'nope' }));
    expect(r.json).toEqual({ ok: false, error: { code: 'UNKNOWN_METHOD', message: 'x' } });
  });
});

describe('dom_probe', () => {
  it('encaminha método e params à extensão e devolve a árvore como veio', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'auth', token: s.bridge.token, version: '1' }));
    expect((await c.next()).type).toBe('auth_ok');
    const params = { root: 'main', maxDepth: 12, maxNodes: 500, collapseRepeats: true };
    const pending = rpc(s.port, s.bridge.token, {}, JSON.stringify({ method: 'dom_probe', params }));
    const req = await c.next();
    expect(req).toMatchObject({ type: 'request', method: 'dom_probe', params });
    const result = {
      root: 'main',
      tree: { tag: 'div', id: 'main', children: [{ tag: 'span', text: 'aa' }] },
      stats: { nodesVisited: 2, nodesReturned: 2, truncated: false },
    };
    c.ws.send(JSON.stringify({ type: 'response', id: req.id, ok: true, result }));
    const r = await pending;
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, result });
  });

  it('uma resposta grande (perto do teto da sonda) passa pelo WebSocket da bridge', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'auth', token: s.bridge.token, version: '1' }));
    await c.next();
    const pending = rpc(s.port, s.bridge.token, {}, JSON.stringify({ method: 'dom_probe', params: {} }));
    const req = await c.next();
    const children = Array.from({ length: 6000 }, (_, i) => ({ tag: 'div', classes: ['c' + i], text: 'a'.repeat(40) }));
    const result = { root: 'app', tree: { tag: 'div', children }, stats: { nodesVisited: 6001, nodesReturned: 6001, truncated: false } };
    const size = JSON.stringify(result).length;
    expect(size).toBeGreaterThan(500_000);
    expect(size).toBeLessThan(700_000);
    c.ws.send(JSON.stringify({ type: 'response', id: req.id, ok: true, result }));
    const r = await pending;
    expect(r.json.ok).toBe(true);
    expect(r.json.result.tree.children).toHaveLength(6000);
  });

  it('erro ROOT_NOT_FOUND da extensão chega ao chamador', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'auth', token: s.bridge.token, version: '1' }));
    await c.next();
    const pending = rpc(s.port, s.bridge.token, {}, JSON.stringify({ method: 'dom_probe', params: { root: 'main' } }));
    const req = await c.next();
    c.ws.send(JSON.stringify({ type: 'response', id: req.id, ok: false, error: { code: 'ROOT_NOT_FOUND', message: 'x' } }));
    const r = await pending;
    expect(r.json).toEqual({ ok: false, error: { code: 'ROOT_NOT_FOUND', message: 'x' } });
  });
});

describe('websocket', () => {
  it('token errado fecha com 4001', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'auth', token: 'errado', version: '1' }));
    expect(await c.closed).toBe(4001);
  });
  it('mensagem que não é auth fecha com 4001', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'keepalive' }));
    expect(await c.closed).toBe(4001);
  });
  it('sem Origin ou com Origin errada é recusado no upgrade', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    await expect(connectExt(s.port, {})).rejects.toThrow('HTTP 403');
    await expect(connectExt(s.port, { Origin: 'chrome-extension://zzzz' })).rejects.toThrow('HTTP 403');
    await expect(connectExt(s.port, { Origin: 'https://web.whatsapp.com' })).rejects.toThrow('HTTP 403');
  });
  it('caminho diferente de /ext é 404', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    await expect(connectExt(s.port, { Origin: ORIGIN }, '/outro')).rejects.toThrow('HTTP 404');
  });
  it('auth fora do prazo fecha com 4001', async () => {
    const s = await startBridge({ authTimeoutMs: 150 });
    bridge = s.bridge;
    const c = await connectExt(s.port);
    expect(await c.closed).toBe(4001);
  });
  it('a conexão nova substitui a antiga', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const first = await fakeExtension(s.port, s.bridge.token);
    const second = await fakeExtension(s.port, s.bridge.token);
    expect(await first.closed).toBe(4002);
    const r = await rpc(s.port, s.bridge.token);
    expect(r.json.ok).toBe(true);
    expect(second.ws.readyState).toBe(1);
  });
});

describe('/rpc', () => {
  it('sem token ou com token errado: 401', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    await fakeExtension(s.port, s.bridge.token);
    const a = await httpReq(s.port, { headers: { 'Content-Type': 'application/json' } });
    expect(a.status).toBe(401);
    expect(a.json.error.code).toBe('UNAUTHORIZED');
    const b = await rpc(s.port, 'errado');
    expect(b.status).toBe(401);
    const c = await httpReq(s.port, { headers: { Authorization: s.bridge.token } });
    expect(c.status).toBe(401);
  });
  it('com header Origin: 403 mesmo com token correto', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const r = await rpc(s.port, s.bridge.token, { Origin: 'https://web.whatsapp.com' });
    expect(r.status).toBe(403);
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('Host inválido: 403', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const r = await rpc(s.port, s.bridge.token, { Host: 'evil.example.com' });
    expect(r.status).toBe(403);
    const ok = await rpc(s.port, s.bridge.token, { Host: 'localhost:' + s.port });
    expect(ok.status).toBe(503); // passou do Host; sem extensão
  });
  it('extensão desconectada: 503 EXTENSION_NOT_CONNECTED', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const r = await rpc(s.port, s.bridge.token);
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe('EXTENSION_NOT_CONNECTED');
  });
  it('extensão muda: 504 TIMEOUT', async () => {
    const s = await startBridge({ requestTimeoutMs: 150 });
    bridge = s.bridge;
    await fakeExtension(s.port, s.bridge.token, false);
    const r = await rpc(s.port, s.bridge.token);
    expect(r.status).toBe(504);
    expect(r.json.error.code).toBe('TIMEOUT');
  });
  it('corpo inválido: 400; método errado: 405; rota desconhecida: 404', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    expect((await rpc(s.port, s.bridge.token, {}, '{nope')).status).toBe(400);
    expect((await rpc(s.port, s.bridge.token, {}, JSON.stringify({ x: 1 }))).status).toBe(400);
    expect((await httpReq(s.port, { method: 'GET', path: '/rpc' })).status).toBe(405);
    expect((await httpReq(s.port, { method: 'GET', path: '/x' })).status).toBe(404);
  });
});

describe('endurecimento', () => {
  it('Host inválido é recusado em /health e no upgrade do WebSocket', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const h = await httpReq(s.port, { method: 'GET', path: '/health', headers: { Host: 'evil.example.com' } });
    expect(h.status).toBe(403);
    await expect(connectExt(s.port, { Origin: ORIGIN, Host: 'evil.example.com' })).rejects.toThrow('HTTP 403');
  });

  it('corpo grande demais devolve 413 de verdade (não ECONNRESET)', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const big = JSON.stringify({ method: 'ping', params: 'x'.repeat(200_000) });
    const r = await rpc(s.port, s.bridge.token, {}, big);
    expect(r.status).toBe(413);
    expect(r.json.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('Content-Length acima do limite é recusado antes de ler o corpo', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: s.port, method: 'POST', path: '/rpc', headers: { Authorization: 'Bearer ' + s.bridge.token, 'Content-Length': '50000000' } },
        (res) => { res.resume(); resolve(res.statusCode ?? 0); },
      );
      req.on('error', reject);
      req.write('{"method":"ping"');
    });
    expect(status).toBe(413);
  });

  it('request em andamento quando a extensão desconecta: 503 EXTENSION_DISCONNECTED', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const ext = await fakeExtension(s.port, s.bridge.token, false);
    const inflight = rpc(s.port, s.bridge.token);
    await sleep(80);
    ext.ws.close();
    const r = await inflight;
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe('EXTENSION_DISCONNECTED');
  });

  it('request em andamento quando a conexão é substituída: 503 EXTENSION_DISCONNECTED', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    await fakeExtension(s.port, s.bridge.token, false);
    const inflight = rpc(s.port, s.bridge.token);
    await sleep(80);
    await fakeExtension(s.port, s.bridge.token, true);
    const r = await inflight;
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe('EXTENSION_DISCONNECTED');
  });

  it('resposta tardia vinda do socket substituído é ignorada', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const old = await fakeExtension(s.port, s.bridge.token, false);
    // Impede o cliente antigo de processar o close, para ele ainda conseguir enviar.
    (old.ws as any)._socket.pause();
    const fresh = await fakeExtension(s.port, s.bridge.token, false);
    const inflight = rpc(s.port, s.bridge.token);
    const req = await fresh.next();
    expect(req.type).toBe('request');
    old.ws.send(JSON.stringify({ type: 'response', id: req.id, ok: true, result: { evil: true } }));
    const early = await Promise.race([inflight.then(() => 'resolved'), sleep(150).then(() => 'pending')]);
    expect(early).toBe('pending');
    fresh.ws.send(JSON.stringify({ type: 'response', id: req.id, ok: true, result: { good: true } }));
    const r = await inflight;
    expect(r.json).toEqual({ ok: true, result: { good: true } });
  });

  it('conexão autenticada sem mensagens é derrubada (socket morto)', async () => {
    const s = await startBridge({ idleTimeoutMs: 200 });
    bridge = s.bridge;
    const ext = await fakeExtension(s.port, s.bridge.token, false);
    const inflight = rpc(s.port, s.bridge.token);
    await ext.closed; // terminate() no servidor
    const r = await inflight;
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe('EXTENSION_DISCONNECTED');
    const h = await httpReq(s.port, { method: 'GET', path: '/health' });
    expect(h.json.extensionConnected).toBe(false);
  });

  it('keepalive mantém a conexão viva', async () => {
    const s = await startBridge({ idleTimeoutMs: 300 });
    bridge = s.bridge;
    const ext = await fakeExtension(s.port, s.bridge.token, true);
    for (let i = 0; i < 6; i++) {
      await sleep(100);
      ext.ws.send(JSON.stringify({ type: 'keepalive' }));
    }
    const h = await httpReq(s.port, { method: 'GET', path: '/health' });
    expect(h.json.extensionConnected).toBe(true);
  });
});
