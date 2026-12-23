import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureToken, identityProof, probeBridge, readBuildId, requestStop, sourceId } from '@zap/shared/node';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../src/index';
import { connectExt, fakeExtension, httpReq, rpc, startBridge } from './helpers';

// Identidade e parada da bridge (sessão 0.7).
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const SELF = { build: 'a1b2', source: 'c3d4', managed: true };
const NONCE = '0123456789abcdef0123456789abcdef';
async function setup(self: Partial<typeof SELF> = {}) {
  let stops = 0;
  const logs: string[] = [];
  const s = await startBridge({ self: { ...SELF, ...self }, onStop: () => void stops++, logger: (m) => logs.push(m) });
  bridge = s.bridge;
  const stop = (body: unknown = { build: SELF.build, by: 'auto' }, headers: Record<string, string> = { Authorization: 'Bearer ' + s.bridge.token }) =>
    httpReq(s.port, { path: '/bridge/stop', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { ...s, token: s.bridge.token, stop, stops: () => stops, logs };
}
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('GET /identity', () => {
  it('prova que conhece o token, para aquele nonce, aquela porta e o que diz de si; nunca revela o token', async () => {
    const s = await setup();
    const r = await httpReq(s.port, { method: 'GET', path: '/identity?nonce=' + NONCE });
    expect(r).toMatchObject({ status: 200, json: { service: 'zap-bridge', ...SELF, proof: identityProof(s.token, NONCE, s.port, SELF) } });
    expect(JSON.stringify(r.json)).not.toContain(s.token);
    const proofs = [
      identityProof(s.token, NONCE, s.port, SELF), identityProof(s.token, NONCE.replace('0', '1'), s.port, SELF), identityProof(s.token, NONCE, 1, SELF),
      identityProof(s.token, NONCE, s.port, { ...SELF, managed: false }), identityProof('outro', NONCE, s.port, SELF),
    ];
    expect(new Set(proofs).size).toBe(proofs.length);
    expect(await probeBridge(s.port, s.token)).toEqual({ kind: 'zap', identity: expect.objectContaining(SELF) });
    expect(await probeBridge(s.port, 'outro')).toEqual({ kind: 'otherToken' });
    expect(await probeBridge(s.port, null)).toEqual({ kind: 'otherToken' });
  });

  it('recusa nonce estranho, Origin, Host de fora e outros métodos', async () => {
    const s = await setup();
    const get = (path: string, headers?: Record<string, string>) => httpReq(s.port, { method: 'GET', path, ...(headers ? { headers } : {}) });
    for (const q of ['', '?nonce=', '?nonce=abc', '?nonce=' + NONCE.toUpperCase(), '?nonce=' + NONCE + '00']) expect((await get('/identity' + q)).status).toBe(400);
    expect((await get('/identity?nonce=' + NONCE, { Origin: 'https://exemplo.com' })).status).toBe(403);
    expect((await get('/identity?nonce=' + NONCE, { Host: 'exemplo.com' })).status).toBe(403);
    expect((await httpReq(s.port, { path: '/identity?nonce=' + NONCE })).status).toBe(405);
  });
});

describe('POST /bridge/stop', () => {
  it('parada, com o token e o build certo: aceita uma vez e recusa o que chegar depois', async () => {
    const s = await setup();
    const ext = await connectExt(s.port);
    ext.ws.send(JSON.stringify({ type: 'auth', token: s.token, version: '1' }));
    await ext.next();
    expect(await requestStop(s.port, s.token, { build: SELF.build, by: 'auto' })).toEqual({ ok: true });
    await settle();
    expect(s.stops()).toBe(1);
    // A linha de comando ainda não fechou: nada novo começa.
    expect(await rpc(s.port, s.token)).toMatchObject({ status: 503, json: { ok: false, error: { code: 'BUSY' } } });
    expect((await s.stop()).json.error.code).toBe('BUSY');
    ext.ws.send(JSON.stringify({ type: 'send_approved', id: 'e1', ticket: '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab', draft: { chat: 'Ana Exemplo', text: 'oi' } }));
    expect(await ext.next()).toMatchObject({ type: 'send_approved_result', id: 'e1', outcome: { ok: false, stage: 'open', error: { code: 'BUSY' } } });
    ext.ws.send(JSON.stringify({ type: 'accept_draft', id: 'a1', draft: { chat: 'Ana Exemplo', text: 'oi' } }));
    expect(await ext.next()).toMatchObject({ type: 'accept_draft_result', id: 'a1', outcome: { ok: false, stage: 'open', error: { code: 'BUSY' } } });
    expect(s.stops()).toBe(1);
  });

  it('sem token, com Origin, corpo estranho, build que já não é o dela, subida à mão: recusa', async () => {
    const s = await setup();
    expect((await s.stop(undefined, {})).status).toBe(401);
    expect((await s.stop(undefined, { Authorization: 'Bearer ' + s.token, Origin: 'https://exemplo.com' })).status).toBe(403);
    for (const b of ['x', '{}', { build: SELF.build }, { build: SELF.build, by: 'outro' }]) expect((await s.stop(b)).status).toBe(400);
    expect((await s.stop({ build: 'zzz', by: 'auto' })).json.error.code).toBe('BRIDGE_CHANGED');
    await s.bridge.close();
    const m = await setup({ managed: false });
    expect((await m.stop()).json.error.code).toBe('FORBIDDEN');
    expect(m.stops()).toBe(0);
    expect((await m.stop({ build: SELF.build, by: 'user' })).status).toBe(200);
    await settle();
    expect([s.stops(), m.stops()]).toEqual([0, 1]);
  });

  it('sem onStop (só a linha de comando para a bridge): recusa', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    expect(await requestStop(s.port, s.bridge.token, { build: 'dev', by: 'user' })).toEqual({ ok: false, code: 'FORBIDDEN' });
  });

  it('no meio de um envio aprovado ou de um aceite do painel, em qualquer passo: recusa, e o fluxo vai até o fim', async () => {
    for (const type of ['send_approved', 'accept_draft'] as const) {
      const s = await setup();
      const ext = await connectExt(s.port);
      ext.ws.send(JSON.stringify({ type: 'auth', token: s.token, version: '1' }));
      await ext.next();
      ext.ws.send(JSON.stringify({ type, id: 'f1', draft: { chat: 'Ana Exemplo', text: 'oi' }, ...(type === 'send_approved' ? { ticket: '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab' } : {}) }));
      const steps: string[] = [];
      for (;;) {
        const m = await ext.next();
        if (m.type !== 'request') {
          expect(m).toMatchObject({ id: 'f1', outcome: { ok: true } });
          break;
        }
        steps.push(m.method);
        // Antes de cada resposta, alguém tenta parar a bridge.
        expect((await s.stop()).json.error.code).toBe('BUSY');
        const result = m.method === 'open_chat' ? { name: 'Ana Exemplo', opened: true }
          : m.method === 'type_draft' ? { chat: 'Ana Exemplo', typed: 2, lines: 1, bursts: 1, verified: true, durationMs: 1, quoting: false }
            : { chat: 'Ana Exemplo', sent: true, verified: true, durationMs: 1 };
        ext.ws.send(JSON.stringify({ type: 'response', id: m.id, ok: true, result }));
      }
      expect(steps).toEqual(type === 'send_approved' ? ['open_chat', 'type_draft', 'send_draft'] : ['open_chat', 'type_draft']);
      expect(s.stops()).toBe(0);
      expect((await s.stop()).status).toBe(200);
      await s.bridge.close();
    }
  });

  it('com a fila do painel guardada (sessão 4.10), não troca sozinha de build até a extensão pegá-la; o usuário pode parar', async () => {
    const s = await setup();
    const ext = await connectExt(s.port);
    ext.ws.send(JSON.stringify({ type: 'auth', token: s.token, version: '1' }));
    await ext.next();
    const ref = 'a'.repeat(32);
    ext.ws.send(JSON.stringify({ type: 'keep_queue', id: 'k1', ref, blob: 'c2VsYWRv' }));
    await ext.next();
    expect((await s.stop()).json.error.code).toBe('BUSY');
    ext.ws.send(JSON.stringify({ type: 'take_queue', id: 't1', ref }));
    await ext.next();
    ext.ws.send(JSON.stringify({ type: 'keep_queue', id: 'k2', ref, blob: 'c2VsYWRv' }));
    await ext.next();
    expect((await s.stop({ build: SELF.build, by: 'user' })).status).toBe(200);
  });

  it('uma chamada de tool aberta segura a parada até o fim dela', async () => {
    const s = await setup();
    await fakeExtension(s.port, s.token);
    const call = { 'X-Zap-Call': 'c1', 'X-Zap-Tool': 'list_chats' };
    await rpc(s.port, s.token, call, JSON.stringify({ method: 'list_chats' }));
    expect((await s.stop()).json.error.code).toBe('BUSY');
    await httpReq(s.port, { path: '/call/end', headers: { Authorization: 'Bearer ' + s.token, ...call } });
    expect((await s.stop()).status).toBe(200);
    // O log diz só o motivo.
    expect(s.logs.at(-1)).toBe('parando para o build novo subir');
  });
});

describe('arquivos', () => {
  it('token: criação atômica, modo 600, sem temporários; um arquivo vazio é trocado', () => {
    const d = mkdtempSync(join(tmpdir(), 'zap-token-'));
    const t = ensureToken(d);
    expect(t).toMatch(/^[0-9a-f]{64}$/);
    expect(ensureToken(d)).toBe(t);
    expect(readdirSync(d)).toEqual(['token']);
    expect(statSync(join(d, 'token')).mode & 0o777).toBe(0o600);
    writeFileSync(join(d, 'token'), '');
    const again = ensureToken(d);
    expect(readFileSync(join(d, 'token'), 'utf8').trim()).toBe(again);
    expect(readdirSync(d)).toEqual(['token']);
  });

  it('build e checkout', () => {
    const d = mkdtempSync(join(tmpdir(), 'zap-build-'));
    const cli = join(d, 'cli.js');
    expect(readBuildId(cli)).toBeNull();
    writeFileSync(cli, 'nada');
    expect(readBuildId(cli)).toBeNull();
    writeFileSync(cli, 'var x = "zap-build:0123456789abcdef";');
    expect(readBuildId(cli)).toBe('0123456789abcdef');
    expect(sourceId(cli)).toMatch(/^[0-9a-f]{16}$/);
    expect(sourceId(cli)).not.toBe(sourceId(join(tmpdir(), 'cli.js')));
    expect(existsSync(cli)).toBe(true);
  });
});
