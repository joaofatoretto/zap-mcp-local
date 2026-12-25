import { WATCH_PORT_PREFIX } from '@zap/shared';
import type { WatchEvent } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../src/logic';
import type { TabsApi } from '../src/logic';
import { createWatchHub } from '../src/watchhub';
import type { HubPort, WatchHub } from '../src/watchhub';

const MINE: WatchEvent = { kind: 'mine', state: { count: 0, time: '10:50', key: 'abc', mine: true, group: false } };

function port(id: string) {
  let onMessage: (m: unknown) => void = () => {};
  let onDrop: () => void = () => {};
  const p = {
    name: WATCH_PORT_PREFIX + id, closed: 0,
    disconnect() { p.closed++; },
    onMessage: { addListener: (fn: (m: unknown) => void) => { onMessage = fn; } },
    onDisconnect: { addListener: (fn: () => void) => { onDrop = fn; } },
    say: (m: unknown) => onMessage(m),
    drop: () => onDrop(),
  };
  return p satisfies HubPort & { closed: number };
}

let sent: [string, WatchEvent][];
let hub: WatchHub;
beforeEach(() => {
  sent = [];
  hub = createWatchHub((id, e) => { sent.push([id, e]); });
});

describe('observações no service worker', () => {
  it('repassa os eventos da porta que a bridge pediu, e só os que têm a forma certa', () => {
    hub.expect('a');
    const p = port('a');
    hub.connect(p);
    p.say(MINE);
    p.say({ kind: 'message', count: -1 });
    p.say('oi');
    expect(sent).toEqual([['a', MINE]]);
  });

  it('uma porta que ninguém pediu, ou repetida, é fechada', () => {
    const stray = port('x');
    hub.connect(stray);
    expect(stray.closed).toBe(1);
    hub.expect('a');
    hub.connect(port('a'));
    const twin = port('a');
    hub.connect(twin);
    expect(twin.closed).toBe(1);
  });

  it('a página se foi: avisa a bridge uma vez', () => {
    hub.expect('a');
    const p = port('a');
    hub.connect(p);
    p.drop();
    p.drop();
    expect(sent).toEqual([['a', { kind: 'end', reason: 'gone' }]]);
    expect(hub.open()).toBe(0);
  });

  it('stop e closeAll fecham as portas, sem avisar de volta', () => {
    for (const id of ['a', 'b', 'c']) hub.expect(id);
    const [a, b] = [port('a'), port('b')];
    hub.connect(a);
    hub.connect(b);
    expect(hub.stop('a')).toBe(true);
    expect(hub.stop('a')).toBe(false);
    a.say(MINE);
    hub.closeAll();
    expect([a.closed, b.closed, hub.open(), sent.length]).toEqual([1, 1, 0, 0]);
    // A que ainda ia chegar também para.
    const c = port('c');
    hub.connect(c);
    expect(c.closed).toBe(1);
  });
});

describe('watch_start e watch_stop no service worker', () => {
  const seen: unknown[] = [];
  const tabs = (reply: unknown): TabsApi => ({ query: async () => [{ id: 1 }], sendMessage: async (_tab, m) => { seen.push(m); return reply; } });
  const req = (method: string, params: unknown) => ({ type: 'request' as const, id: 'r', method, params });
  const PARAMS = { id: 'a', name: 'Ana Exemplo', askedAt: 1 };
  const control = () => ({ reload: async () => { throw new Error('x'); }, watches: hub });

  it('watch_start vai à aba, fora da trava do limite de ritmo; watch_stop fica no worker', async () => {
    const limiter = { take: async () => { throw new Error('não devia contar'); } };
    const r = await handleRequest(req('watch_start', PARAMS), tabs({ watching: true, mounted: false }), control(), limiter as never);
    expect(r).toMatchObject({ ok: true, result: { watching: true, mounted: false } });
    expect(seen.at(-1)).toEqual({ type: 'zap:watchStart', params: PARAMS });
    const n = seen.length;
    expect(await handleRequest(req('watch_stop', { id: 'a' }), tabs(null), control(), limiter as never)).toMatchObject({ ok: true, result: { stopped: true } });
    expect(seen.length).toBe(n);
  });

  it('parâmetro errado e erro da página: nunca o nome da conversa', async () => {
    expect(await handleRequest(req('watch_start', { ...PARAMS, id: '' }), tabs(null), control())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handleRequest(req('watch_stop', {}), tabs(null), control())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const r = await handleRequest(req('watch_start', PARAMS), tabs({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: 'x' } }), control());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
  });
});
