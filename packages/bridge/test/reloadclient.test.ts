import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { identityProof } from '@zap/shared/node';
import { afterEach, describe, expect, it } from 'vitest';
import { reloadViaBridge } from '../src/reloadclient';

// Sessão 0.9: o deploy só manda o token a quem provou que é a bridge do Zap. Servidores de mentira, em portas livres.
const TOKEN = 'token-inventado';
let server: http.Server | undefined;
afterEach(() => new Promise<void>((r) => { server?.closeAllConnections(); server ? server.close(() => r()) : r(); server = undefined; }));

async function fake(o: { token?: string; identity?: boolean; replies?: object[] }) {
  const seen: { auth: string | undefined; url: string }[] = [];
  const bodies: string[] = [];
  const replies = [...(o.replies ?? [])];
  let port = 0;
  server = http.createServer((req, res) => {
    const url = req.url ?? '';
    seen.push({ auth: req.headers.authorization, url: url.split('?')[0]! });
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      if (url.startsWith('/identity') && o.identity !== false) {
        const id = { build: 'a1', source: 'b2', managed: true };
        const nonce = new URLSearchParams(url.split('?')[1]).get('nonce')!;
        return res.end(JSON.stringify({ service: 'zap-bridge', ...id, proof: identityProof(o.token ?? TOKEN, nonce, port, id) }));
      }
      if (url === '/rpc') {
        bodies.push(body);
        return res.end(JSON.stringify(replies.shift() ?? { ok: true, result: { reloading: true } }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
  return { port, seen, bodies };
}
const err = (code: string) => ({ ok: false, error: { code, message: 'motivo' } });

describe('reloadViaBridge', () => {
  it('a bridge provou o token: pede a recarga e diz o que ela guardou', async () => {
    const s = await fake({ replies: [{ ok: true, result: { reloading: true, kept: { drafts: 1, sends: 2 } } }] });
    expect(await reloadViaBridge({ port: s.port, token: TOKEN })).toEqual({ kind: 'reloaded', kept: { drafts: 1, sends: 2 } });
    expect(s.seen).toEqual([{ auth: undefined, url: '/identity' }, { auth: 'Bearer ' + TOKEN, url: '/rpc' }]);
    expect(s.bodies).toEqual(['{"method":"reload_extension"}']);
  });

  it('outro programa, ou uma bridge com outro token: nunca recebe o token nem o pedido', async () => {
    for (const o of [{ identity: false }, { token: 'outro' }]) {
      const s = await fake(o);
      expect(await reloadViaBridge({ port: s.port, token: TOKEN })).toMatchObject({ kind: 'manual' });
      expect(s.seen.every((r) => r.auth === undefined && r.url !== '/rpc')).toBe(true);
      expect(JSON.stringify(s)).not.toContain(TOKEN);
      server!.closeAllConnections();
      await new Promise<void>((r) => server!.close(() => r()));
      server = undefined;
    }
  });

  it('ocupada: confere a identidade de novo e repete; ao desistir, ou com a fila sem guardar, não recarrega', async () => {
    const s = await fake({ replies: [err('BUSY'), { ok: true, result: {} }] });
    expect(await reloadViaBridge({ port: s.port, token: TOKEN, retryMs: 1, force: true })).toEqual({ kind: 'reloaded' });
    expect(s.seen.map((r) => r.url)).toEqual(['/identity', '/rpc', '/identity', '/rpc']);
    expect(s.bodies[0]).toContain('"force":true');
    const busy = await fake({ replies: [err('BUSY')] });
    expect(await reloadViaBridge({ port: busy.port, token: TOKEN, giveUpMs: 0 })).toMatchObject({ kind: 'stay' });
    const kept = await fake({ replies: [err('QUEUE_NOT_KEPT')] });
    expect(await reloadViaBridge({ port: kept.port, token: TOKEN })).toMatchObject({ kind: 'stay', why: expect.stringContaining('ZAP_RELOAD_ANYWAY') });
  });

  it('ninguém na porta: manda recarregar à mão', async () => {
    const s = await fake({});
    await new Promise<void>((r) => server!.close(() => r()));
    server = undefined;
    expect(await reloadViaBridge({ port: s.port, token: TOKEN })).toMatchObject({ kind: 'manual', why: expect.stringContaining('fora do ar') });
  });
});
