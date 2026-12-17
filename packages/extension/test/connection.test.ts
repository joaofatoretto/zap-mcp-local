import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connection } from '../src/connection';
import type { SocketLike } from '../src/connection';

class FakeSocket implements SocketLike {
  sent: any[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {}
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() { this.closed = true; }
}

function setup(token: string | null = 'tok', extra: Record<string, unknown> = {}) {
  const sockets: FakeSocket[] = [];
  const conn = new Connection({
    getConfig: async () => {
      if (extra.failConfig) throw new Error('storage');
      return { ...(token ? { token } : {}), port: 4000 };
    },
    createSocket: (url) => { const s = new FakeSocket(url); sockets.push(s); return s; },
    handleRequest: async (r) => ({ type: 'response', id: r.id, ok: true, result: 1 }),
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as any),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h as any),
    ...extra,
  });
  return { conn, sockets };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Connection', () => {
  it('sem token não conecta', async () => {
    const { conn, sockets } = setup(null);
    conn.restart();
    await flush();
    expect(conn.getStatus().state).toBe('no_token');
    expect(sockets).toHaveLength(0);
  });

  it('autentica, fica conectada, manda keepalive e responde requests', async () => {
    const { conn, sockets } = setup();
    conn.restart();
    await flush();
    const s = sockets[0]!;
    expect(s.url).toBe('ws://127.0.0.1:4000/ext');
    s.onopen!();
    expect(s.sent[0]).toEqual({ type: 'auth', token: 'tok', version: '1' });
    s.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
    expect(conn.getStatus().state).toBe('connected');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.sent.at(-1)).toEqual({ type: 'keepalive' });
    s.onmessage!({ data: JSON.stringify({ type: 'request', id: 'a', method: 'ping' }) });
    await flush();
    expect(s.sent.at(-1)).toEqual({ type: 'response', id: 'a', ok: true, result: 1 });
  });

  it('reconecta com backoff 1 s, 2 s, ... e zera após auth_ok', async () => {
    const { conn, sockets } = setup();
    conn.restart();
    await flush();
    sockets[0]!.onclose!({ code: 1006 });
    expect(conn.getStatus()).toEqual({ state: 'disconnected', attempt: 1 });
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onclose!({ code: 1006 });
    await vi.advanceTimersByTimeAsync(1999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);
    sockets[2]!.onopen!();
    sockets[2]!.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
    expect(conn.getStatus().attempt).toBe(0);
  });

  it('close 4001 vira auth_failed', async () => {
    const { conn, sockets } = setup();
    conn.restart();
    await flush();
    sockets[0]!.onclose!({ code: 4001 });
    expect(conn.getStatus().state).toBe('auth_failed');
  });

  it('restart descarta o socket antigo', async () => {
    const { conn, sockets } = setup();
    conn.restart();
    await flush();
    conn.restart();
    await flush();
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets).toHaveLength(2);
  });

  async function connected(conn: Connection, sockets: FakeSocket[], i = 0) {
    conn.restart();
    await flush();
    sockets[i]!.onopen!();
    sockets[i]!.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
  }

  it('ensureConnected é no-op quando conectada ou conectando', async () => {
    const { conn, sockets } = setup();
    conn.restart(); // conectando
    await conn.ensureConnected();
    await flush();
    expect(sockets).toHaveLength(1);
    sockets[0]!.onopen!();
    sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
    await conn.ensureConnected();
    await flush();
    expect(sockets).toHaveLength(1);
    expect(conn.getStatus().state).toBe('connected');
  });

  it('ensureConnected reconecta quando desconectada ou ociosa', async () => {
    const { conn, sockets } = setup();
    await conn.ensureConnected(); // idle
    await flush();
    expect(sockets).toHaveLength(1);
    sockets[0]!.onclose!({ code: 1006 });
    await conn.ensureConnected(); // disconnected, sem esperar o backoff
    await flush();
    expect(sockets).toHaveLength(2);
  });

  it('close 4002 vira replaced e não reconecta sozinha por 5 minutos', async () => {
    const { conn, sockets } = setup();
    await connected(conn, sockets);
    sockets[0]!.onclose!({ code: 4002 });
    expect(conn.getStatus().state).toBe('replaced');
    await vi.advanceTimersByTimeAsync(60_000);
    await conn.ensureConnected();
    await flush();
    expect(sockets).toHaveLength(1);
    expect(conn.getStatus().state).toBe('replaced');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await conn.ensureConnected();
    await flush();
    expect(sockets).toHaveLength(2);
    expect(conn.getStatus().state).toBe('connecting');
  });

  it('a quarentena sobrevive à morte do service worker (estado persistido)', async () => {
    let saved: number | undefined;
    const { conn, sockets } = setup('tok', { saveReplacedAt: (a: number | undefined) => (saved = a) });
    await connected(conn, sockets);
    sockets[0]!.onclose!({ code: 4002 });
    expect(saved).toBe(Date.now());
    const fresh = setup('tok', { loadReplacedAt: async () => saved });
    await fresh.conn.ensureConnected();
    await flush();
    expect(fresh.sockets).toHaveLength(0);
    expect(fresh.conn.getStatus().state).toBe('replaced');
  });

  it('restart explícito (token novo) ignora a quarentena', async () => {
    const { conn, sockets } = setup();
    await connected(conn, sockets);
    sockets[0]!.onclose!({ code: 4002 });
    conn.restart();
    await flush();
    expect(sockets).toHaveLength(2);
  });

  it('falha ao ler a configuração agenda nova tentativa', async () => {
    const { conn, sockets } = setup('tok', { failConfig: true });
    conn.restart();
    await flush();
    expect(conn.getStatus()).toEqual({ state: 'disconnected', attempt: 1 });
    expect(sockets).toHaveLength(0);
  });
});
