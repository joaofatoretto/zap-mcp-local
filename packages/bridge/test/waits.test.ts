import http from 'node:http';
import { readFileSync } from 'node:fs';
import { WAIT_PATH } from '@zap/shared';
import type { WaitLine, WaitResult, WatchEvent, WatchState } from '@zap/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { Bridge, BridgeOptions } from '../src/index';
import { WAIT_TIMING, WaitBatch } from '../src/waits';
import { connectExt, httpReq, rpc, startBridge } from './helpers';
import type { Msgs } from './helpers';

// Dados inventados. A extensão é simulada; a bridge, a conexão e a resposta HTTP são as de verdade.
const ANA = 'Ana Exemplo';
const SECRET = 'segredo inventado';
const state = (over: Partial<WatchState> = {}): WatchState => ({ count: 1, time: '10:50', key: 'abc', mine: false, group: false, ...over });
const msg = (preview: string, over: object = {}): Extract<WatchEvent, { kind: 'message' }> => ({ kind: 'message', count: 1, message: { time: '10:50', preview }, state: state(), ...over });
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ok(); i++) await sleep(5);
  expect(ok()).toBe(true);
}

describe('a sequência (WaitBatch)', () => {
  const T = { quietMs: 8_000, maxMs: 60_000, maxMessages: 5 };
  const batch = (deadline = 1_000_000) => new WaitBatch(ANA, deadline, T);

  it('avisa quando a pessoa para por um tempo; cada mensagem nova recomeça a contagem', () => {
    const b = batch();
    expect(b.due(0)).toBeNull();
    b.apply(msg('um'), 1_000);
    b.apply(msg('dois'), 8_000);
    expect(b.due(15_999)).toBeNull();
    expect(b.nextAt()).toBe(16_000);
    expect(b.due(16_000)).toBe('quiet');
    expect(b.result('quiet')).toEqual({ chat: ANA, count: 2, messages: [{ time: '10:50', preview: 'um' }, { time: '10:50', preview: 'dois' }], stop: 'quiet', state: state() });
  });

  it('quem nunca para: o tempo máximo e o máximo de mensagens', () => {
    const slow = batch();
    for (let t = 0; t <= 56_000; t += 14_000) slow.apply(msg('x', { count: 1 }), t / 2);
    expect(slow.due(29_000)).toBe('max_messages');
    const two = batch();
    for (let t = 0; t < 60_000; t += 20_000) two.apply(msg('x'), t);
    two.apply(msg('y'), 59_000);
    expect(two.due(59_999)).toBeNull();
    expect(two.due(60_000)).toBe('max_time');
    const many = batch();
    many.apply(msg('x', { count: 30 }), 0);
    expect(many.due(0)).toBe('max_messages');
    expect(many.result('max_messages')).toMatchObject({ count: 30, messages: [{ preview: 'x' }] });
  });

  it('o prazo fecha a sequência no meio, e sem mensagem diz o que a lista mostrava', () => {
    const b = batch(5_000);
    b.apply(msg('um'), 4_000);
    expect(b.due(5_000)).toBe('deadline');
    expect(b.result('deadline').count).toBe(1);
    const none = batch(5_000);
    expect(none.result('deadline')).toEqual({ chat: ANA, count: 0, messages: [], stop: 'deadline', neverSeen: true });
    none.apply({ kind: 'view', seen: true, blind: null }, 1);
    none.apply({ kind: 'view', seen: false, blind: 'scrolled' }, 2);
    expect(none.result('deadline')).toEqual({ chat: ANA, count: 0, messages: [], stop: 'deadline', blind: 'scrolled' });
  });

  it('o texto que muda troca o da última; o usuário que responde fica dito, até a pessoa mandar outra', () => {
    const b = batch();
    b.apply({ kind: 'changed', message: { time: '10:40', preview: 'antiga editada' }, state: state() }, 0);
    b.apply({ kind: 'mine', state: state({ mine: true }) }, 0);
    expect(b.result('deadline')).toMatchObject({ count: 0, messages: [] });
    b.apply(msg('um'), 1);
    b.apply({ kind: 'changed', message: { time: '10:50', preview: 'um só' }, state: state() }, 2);
    b.apply({ kind: 'mine', state: state({ mine: true }) }, 3);
    expect(b.result('quiet')).toMatchObject({ count: 1, messages: [{ preview: 'um só' }], userReplied: true });
    b.apply({ kind: 'message', count: 1, state: state() }, 4);
    expect(b.result('quiet')).not.toHaveProperty('userReplied');
    // A que a lista não mostrou não apaga a de antes quando o texto aparece.
    b.apply({ kind: 'changed', message: { time: '10:50', preview: 'dois' }, state: state() }, 5);
    expect(b.result('quiet').messages.map((m) => m.preview)).toEqual(['um só', 'dois']);
  });

  it('os padrões: segundos para juntar, um minuto e 20 mensagens de teto', () => {
    expect(WAIT_TIMING).toEqual({ quietMs: 8_000, maxMs: 60_000, maxMessages: 20, beatMs: 20_000, maxOpen: 5, joinMs: 15_000 });
  });
});

let bridge: Bridge | undefined;
let log: string[] = [];
const open: http.ClientRequest[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) r.destroy();
  await bridge?.close();
  bridge = undefined;
  log = [];
});

type Reply = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };
/** Extensão simulada: responde o watch_start com reply e anota o que a bridge pediu. */
async function extension(port: number, token: string, reply: Reply = { ok: true, result: { watching: true, mounted: true } }) {
  const c: Msgs = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  await c.next();
  const started: { id: string; name: string; askedAt: number; after?: WatchState }[] = [];
  const stopped: string[] = [];
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type !== 'request') return;
    if (m.method === 'watch_start') started.push(m.params);
    if (m.method === 'watch_stop') stopped.push(m.params.id);
    const r = m.method === 'watch_start' ? reply : m.method === 'watch_stop' ? { ok: true, result: { stopped: true } } : { ok: true, result: { chats: [], total: 0, scanned: 0, stop: 'end' } };
    c.ws.send(JSON.stringify({ type: 'response', id: m.id, ...r }));
  });
  return { ws: c.ws, started, stopped, say: (event: WatchEvent, id = started.at(-1)!.id) => c.ws.send(JSON.stringify({ type: 'watch_event', id, event })) };
}

async function setup(timing: BridgeOptions['waitTiming'] = {}, reply?: Reply) {
  const s = await startBridge({ waitTiming: { quietMs: 60, maxMs: 400, maxMessages: 5, beatMs: 25, ...timing }, logger: (m) => { log.push(m); } });
  bridge = s.bridge;
  return { ...s, token: s.bridge.token, ext: await extension(s.port, s.bridge.token, reply) };
}

/** Abre uma espera e junta as linhas da resposta. */
function wait(port: number, token: string, over: object = {}) {
  const lines: WaitLine[] = [];
  let status = 0;
  let body = '';
  let closed = false;
  const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: WAIT_PATH, headers: { Authorization: 'Bearer ' + token } });
  open.push(req);
  const done = new Promise<void>((resolve) => {
    req.on('response', (res) => {
      status = res.statusCode ?? 0;
      res.on('data', (d) => {
        body += d;
        const parts = body.split('\n');
        body = parts.pop()!;
        for (const p of parts) lines.push(JSON.parse(p));
      });
      res.on('close', () => { closed = true; resolve(); });
    });
    req.on('error', () => { closed = true; resolve(); });
  });
  req.end(JSON.stringify({ chat: ANA, timeoutMs: 60_000, askedAt: 1, ...over }));
  const end = async (): Promise<Reply> => {
    await done;
    const last = lines.at(-1);
    return last?.t === 'end' ? last.response as Reply : JSON.parse(body);
  };
  return { req, lines, end, status: () => status, closed: () => closed };
}
const result = async (w: ReturnType<typeof wait>): Promise<WaitResult> => {
  const r = await w.end();
  if (!r.ok) throw new Error(r.error.code);
  return r.result as WaitResult;
};
const auditLines = (): { method: string; tool?: string; chat?: string; result: string; outcome?: object }[] =>
  readFileSync(bridge!.auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('a espera pela bridge', () => {
  it('pede a observação, manda linhas de vida e responde com a sequência junta', async () => {
    const { port, token, ext } = await setup();
    const w = wait(port, token, { after: state({ count: 0 }) });
    await until(() => w.lines.some((l) => l.t === 'beat'));
    expect(w.lines[0]).toEqual({ t: 'started', mounted: true });
    expect(ext.started).toEqual([{ id: expect.any(String), name: ANA, askedAt: 1, after: state({ count: 0 }) }]);
    ext.say(msg('Vou sim', { already: true }));
    await sleep(20);
    ext.say(msg('Levo o bolo'));
    expect(await result(w)).toEqual({
      chat: ANA, count: 2, messages: [{ time: '10:50', preview: 'Vou sim' }, { time: '10:50', preview: 'Levo o bolo' }], stop: 'quiet', already: true, state: state(),
    });
    await until(() => ext.stopped.length === 1);
    expect(ext.stopped).toEqual([ext.started[0]!.id]);
  });

  it('os dois tetos avisam mesmo que a pessoa não pare', async () => {
    const { port, token, ext } = await setup();
    const many = wait(port, token);
    await until(() => ext.started.length === 1);
    for (let i = 0; i < 5; i++) ext.say(msg('m' + i));
    expect(await result(many)).toMatchObject({ count: 5, stop: 'max_messages' });
    await bridge!.close();

    const s = await setup({ maxMessages: 1_000, maxMs: 200 });
    const long = wait(s.port, s.token);
    await until(() => s.ext.started.length === 1);
    let on = true;
    void (async () => { while (on) { s.ext.say(msg('x')); await sleep(15); } })();
    expect(await result(long)).toMatchObject({ stop: 'max_time' });
    on = false;
  });

  it('o prazo acaba sem mensagem', async () => {
    const { port, token, ext } = await setup();
    expect(await result(wait(port, token, { timeoutMs: 1_000 }))).toEqual({ chat: ANA, count: 0, messages: [], stop: 'deadline', neverSeen: true });
    await until(() => ext.stopped.length === 1);
  });

  it('quem espera desiste: a observação para', async () => {
    const { port, token, ext } = await setup();
    const w = wait(port, token);
    await until(() => w.lines.length > 0);
    w.req.destroy();
    await until(() => ext.stopped.length === 1);
    expect(auditLines().at(-1)).toMatchObject({ method: 'watch_start', result: 'WAIT_CANCELLED' });
  });

  it('desiste antes de a extensão responder: a observação que começa depois também para', async () => {
    const s = await startBridge();
    bridge = s.bridge;
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'auth', token: s.bridge.token, version: '1' }));
    await c.next();
    const w = wait(s.port, s.bridge.token);
    const start = await c.next();
    expect(start.method).toBe('watch_start');
    w.req.destroy();
    const early = await c.next();
    c.ws.send(JSON.stringify({ type: 'response', id: start.id, ok: true, result: { watching: true, mounted: true } }));
    const late = await c.next();
    expect([early, late].map((m) => [m.method, m.params.id])).toEqual([['watch_stop', start.params.id], ['watch_stop', start.params.id]]);
  });

  it('a página se foi, apareceu uma homônima ou a extensão caiu: acaba na hora, dizendo por quê', async () => {
    const { port, token, ext } = await setup();
    const ended = async (go: () => void): Promise<Reply> => {
      const n = ext.started.length;
      const w = wait(port, token);
      await until(() => w.lines.length > 0 && ext.started.length > n);
      go();
      return w.end();
    };
    expect(await ended(() => ext.say({ kind: 'end', reason: 'gone' }))).toMatchObject({ ok: false, error: { code: 'WAIT_INTERRUPTED' } });
    expect(await ended(() => ext.say({ kind: 'end', reason: 'ambiguous' }))).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(await ended(() => ext.ws.close())).toMatchObject({ ok: false, error: { code: 'EXTENSION_DISCONNECTED' } });
    expect(await wait(port, token).end()).toMatchObject({ ok: false, error: { code: 'EXTENSION_NOT_CONNECTED' } });
  });

  it('outra conexão toma o lugar: a espera da antiga acaba', async () => {
    const { port, token } = await setup();
    const w = wait(port, token);
    await until(() => w.lines.length > 0);
    await extension(port, token);
    expect(await w.end()).toMatchObject({ ok: false, error: { code: 'EXTENSION_DISCONNECTED' } });
  });

  it('a bridge para: não espera a espera acabar, e avisa', async () => {
    let stopped = 0;
    const s = await startBridge({ waitTiming: { beatMs: 25 }, self: { build: 'b1', managed: true }, onStop: () => { stopped++; } });
    bridge = s.bridge;
    await extension(s.port, s.bridge.token);
    const w = wait(s.port, s.bridge.token);
    await until(() => w.lines.length > 0);
    const r = await httpReq(s.port, { path: '/bridge/stop', headers: { Authorization: 'Bearer ' + s.bridge.token }, body: JSON.stringify({ build: 'b1', by: 'auto' }) });
    expect(r.status).toBe(200);
    expect(await w.end()).toMatchObject({ ok: false, error: { code: 'WAIT_INTERRUPTED' } });
    await until(() => stopped === 1);
    // O fechamento direto também avisa.
    await bridge.close();
    const s2 = await setup();
    const w2 = wait(s2.port, s2.token);
    await until(() => w2.lines.length > 0);
    await bridge!.close();
    expect(await w2.end()).toMatchObject({ ok: false, error: { code: 'WAIT_INTERRUPTED' } });
  });

  it('extensão de antes, conversa ambígua: a recusa chega como veio, sem começar', async () => {
    const { port, token } = await setup({}, { ok: false, error: { code: 'UNKNOWN_METHOD', message: 'Método desconhecido.' } });
    const w = wait(port, token);
    expect(await w.end()).toEqual({ ok: false, error: { code: 'UNKNOWN_METHOD', message: 'Método desconhecido.' } });
    expect(w.lines).toEqual([]);
  });

  it('não gasta o limite de ritmo nem segura as outras tools, com várias ao mesmo tempo e um teto delas', async () => {
    const { port, token, ext } = await setup({ maxOpen: 2 });
    const [a, b] = [wait(port, token), wait(port, token, { chat: 'Bruno Teste' })];
    await until(() => ext.started.length === 2 && a.lines.length > 0 && b.lines.length > 0);
    expect(await wait(port, token).end()).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    for (let i = 0; i < 30; i++) expect((await rpc(port, token, { 'X-Zap-Tool': 'list_chats' }, JSON.stringify({ method: 'list_chats' }))).status).toBe(200);
    expect((await rpc(port, token, { 'X-Zap-Tool': 'list_chats' }, JSON.stringify({ method: 'list_chats' }))).status).toBe(429);
    // Cada espera só recebe o que é dela.
    ext.say(msg('para a Ana'), ext.started.find((s) => s.name === ANA)!.id);
    expect((await result(a)).messages).toEqual([{ time: '10:50', preview: 'para a Ana' }]);
    expect(b.closed()).toBe(false);
  });

  it('um evento de uma espera que já acabou só manda parar a observação', async () => {
    const { ext } = await setup();
    ext.say(msg('tarde demais'), 'espera-antiga');
    await until(() => ext.stopped.includes('espera-antiga'));
  });

  it('token, corpo e Origin conferidos; pelo /rpc, nenhuma observação', async () => {
    const { port, token, ext } = await setup();
    expect(await wait(port, 'outro').end()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    expect(await wait(port, token, { timeoutMs: 1 }).end()).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect((await httpReq(port, { path: WAIT_PATH, headers: { Authorization: 'Bearer ' + token, Origin: 'https://web.whatsapp.com' }, body: '{}' })).status).toBe(403);
    expect((await httpReq(port, { method: 'GET', path: WAIT_PATH, headers: { Authorization: 'Bearer ' + token } })).status).toBe(405);
    for (const method of ['watch_start', 'watch_stop']) expect((await rpc(port, token, {}, JSON.stringify({ method, params: { id: 'x', name: ANA, askedAt: 1 } }))).status).toBe(403);
    expect(ext.started).toEqual([]);
  });

  it('o log de auditoria leva só a conversa e como acabou; o conteúdo não vai para log nenhum', async () => {
    const { port, token, ext } = await setup();
    const w = wait(port, token);
    await until(() => ext.started.length === 1);
    ext.say(msg(SECRET, { message: { time: '10:50', preview: SECRET, sender: 'Elisa Modelo' } }));
    await result(w);
    expect(auditLines().at(-1)).toEqual({ t: expect.any(String), tool: 'wait_for_message', method: 'watch_start', chat: ANA, result: 'ok', ms: expect.any(Number), outcome: { stop: 'quiet', count: 1 } });
    const all = readFileSync(bridge!.auditPath, 'utf8') + log.join('\n');
    expect(all).not.toContain(SECRET);
    expect(all).not.toContain('Elisa');
  });
});
