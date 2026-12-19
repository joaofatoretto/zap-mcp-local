import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createBridge } from '../src/index';
import type { Bridge, BridgeOptions } from '../src/index';

export const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
export const ORIGIN = 'chrome-extension://' + EXT_ID;

export async function startBridge(opts: Partial<BridgeOptions> = {}): Promise<{ bridge: Bridge; port: number; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'zap-test-'));
  const bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, ...opts });
  const port = await bridge.listen();
  return { bridge, port, dir };
}

export interface Msgs {
  ws: WebSocket;
  next(): Promise<any>;
  closed: Promise<number>;
}

export function connectExt(port: number, headers: Record<string, string> = { Origin: ORIGIN }, path = '/ext'): Promise<Msgs> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + path, { headers });
    const queue: any[] = [];
    const waiters: ((m: any) => void)[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      const w = waiters.shift();
      if (w) w(m);
      else queue.push(m);
    });
    const closed = new Promise<number>((res) => ws.on('close', (code) => res(code)));
    ws.on('open', () =>
      resolve({
        ws,
        closed,
        next: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiters.push(r))),
      }),
    );
    ws.on('unexpected-response', (_req, res) => reject(new Error('HTTP ' + res.statusCode)));
    ws.on('error', reject);
  });
}

/** Extensão simulada já autenticada que responde ping. */
export async function fakeExtension(port: number, token: string, respond = true): Promise<Msgs> {
  const c = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  const ok = await c.next();
  if (ok.type !== 'auth_ok') throw new Error('sem auth_ok');
  if (respond) {
    c.ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'request') {
        c.ws.send(
          JSON.stringify(
            m.method === 'ping'
              ? { type: 'response', id: m.id, ok: true, result: { pong: true, whatsappReady: true, ts: Date.now() } }
              : { type: 'response', id: m.id, ok: false, error: { code: 'UNKNOWN_METHOD', message: 'x' } },
          ),
        );
      }
    });
  }
  return c;
}

/** Extensão simulada que anota os métodos recebidos e responde com reply (padrão: ok com resultado vazio). */
export async function countingExtension(
  port: number, token: string, reply: (m: any) => object = () => ({ ok: true, result: {} }),
): Promise<{ seen: string[] }> {
  const c = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  const ok = await c.next();
  if (ok.type !== 'auth_ok') throw new Error('sem auth_ok');
  const seen: string[] = [];
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type !== 'request') return;
    seen.push(m.method);
    c.ws.send(JSON.stringify({ type: 'response', id: m.id, ...reply(m) }));
  });
  return { seen };
}

export function httpReq(
  port: number,
  opts: { method?: string; path?: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method: opts.method ?? 'POST', path: opts.path ?? '/rpc', headers: opts.headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString();
          let json: any = null;
          try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
        });
      },
    );
    req.on('error', reject);
    if ((opts.method ?? 'POST') === 'GET') req.end();
    else req.end(opts.body ?? JSON.stringify({ method: 'ping' }));
  });
}

export const rpc = (port: number, token: string, extra: Record<string, string> = {}, body?: string) =>
  httpReq(port, { headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra }, ...(body ? { body } : {}) });
