import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge } from '../src/index';
import { connectExt, rpc, startBridge } from './helpers';

// Sessão 4.10: a bridge guarda a fila selada do painel enquanto a extensão se recarrega. Dados inventados.
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const REF = 'a'.repeat(32);
const BLOB = 'c2VsYWRv';
async function ext(port: number, token: string) {
  const c = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  expect(await c.next()).toEqual({ type: 'auth_ok', keepsQueue: true, marksAutomatic: true });
  return { ...c, ask: (m: object) => { c.ws.send(JSON.stringify(m)); return c.next(); } };
}

describe('fila selada na memória da bridge', () => {
  it('guarda, entrega à conexão seguinte uma vez só, e nada vai para o log nem para a auditoria', async () => {
    const logs: string[] = [];
    const s = await startBridge({ logger: (m) => logs.push(m) });
    bridge = s.bridge;
    const a = await ext(s.port, s.bridge.token);
    expect(await a.ask({ type: 'keep_queue', id: '1', ref: REF, blob: BLOB })).toEqual({ type: 'keep_queue_result', id: '1', kept: true });
    a.ws.close();
    await a.closed;
    const b = await ext(s.port, s.bridge.token);
    // Outro ref não leva nada nem apaga o que está guardado.
    expect(await b.ask({ type: 'take_queue', id: '2', ref: 'b'.repeat(32) })).toEqual({ type: 'take_queue_result', id: '2' });
    expect(await b.ask({ type: 'take_queue', id: '3', ref: REF })).toEqual({ type: 'take_queue_result', id: '3', blob: BLOB });
    expect(await b.ask({ type: 'take_queue', id: '4', ref: REF })).toEqual({ type: 'take_queue_result', id: '4' });
    expect(logs.join('\n')).not.toContain(BLOB);
    expect(existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8') : '').not.toContain(BLOB);
  });

  it('passado o prazo, não tem mais nada', async () => {
    const s = await startBridge({ queueKeepMs: 30 });
    bridge = s.bridge;
    const a = await ext(s.port, s.bridge.token);
    await a.ask({ type: 'keep_queue', id: '1', ref: REF, blob: BLOB });
    await new Promise((r) => setTimeout(r, 80));
    expect(await a.ask({ type: 'take_queue', id: '2', ref: REF })).toEqual({ type: 'take_queue_result', id: '2' });
  });

  it('pelo /rpc não há como guardar nem pegar: os nomes vão à extensão como qualquer método desconhecido', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const a = await ext(s.port, s.bridge.token);
    await a.ask({ type: 'keep_queue', id: '1', ref: REF, blob: BLOB });
    a.ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'request') a.ws.send(JSON.stringify({ type: 'response', id: m.id, ok: false, error: { code: 'UNKNOWN_METHOD', message: 'x' } }));
    });
    for (const method of ['take_queue', 'keep_queue']) {
      const r = await rpc(s.port, s.bridge.token, {}, JSON.stringify({ method, params: { ref: REF, blob: BLOB } }));
      expect(r.json).toMatchObject({ ok: false, error: { code: 'UNKNOWN_METHOD' } });
      expect(JSON.stringify(r.json)).not.toContain(BLOB);
    }
  });

  it('um texto fora do formato fecha a conexão', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const a = await ext(s.port, s.bridge.token);
    a.ws.send(JSON.stringify({ type: 'keep_queue', id: '1', ref: REF, blob: 'não é base64' }));
    expect(await a.closed).toBe(1008);
  });
});
