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

describe('Connection: status publicado', () => {
  it('chama onStatus a cada mudança (e só quando muda)', async () => {
    const seen: string[] = [];
    const { conn, sockets } = setup('tok', { onStatus: (s: { state: string; attempt: number }) => seen.push(s.state + ':' + s.attempt) });
    conn.restart();
    await flush();
    sockets[0]!.onopen!();
    sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
    sockets[0]!.onclose!({ code: 4001 });
    expect(seen).toEqual(['connecting:0', 'authenticating:0', 'connected:0', 'auth_failed:1']);
  });
  it('sem token e substituída também são publicados', async () => {
    const seen: string[] = [];
    const a = setup(null, { onStatus: (s: { state: string }) => seen.push(s.state) });
    a.conn.restart();
    await flush();
    const b = setup('tok', { onStatus: (s: { state: string }) => seen.push(s.state) });
    b.conn.restart();
    await flush();
    b.sockets[0]!.onclose!({ code: 4002 });
    expect(seen).toEqual(['connecting', 'no_token', 'connecting', 'replaced']);
  });
});

describe('Connection: accept_draft', () => {
  const draft = { chat: 'Fulana Teste', text: 'Oi, tudo bem?' };
  const outcome = {
    ok: true,
    opened: { name: 'Fulana Teste', opened: true },
    typed: { chat: 'Fulana Teste', typed: 13, lines: 1, bursts: 13, verified: true, durationMs: 900, quoting: false },
  };
  async function ready() {
    let n = 0;
    const ctx = setup('tok', { newId: () => 'm' + ++n });
    ctx.conn.restart();
    await flush();
    ctx.sockets[0]!.onopen!();
    ctx.sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
    return ctx;
  }

  it('manda pela conexão e casa o resultado pelo id (outros ids e requests não se misturam)', async () => {
    const { conn, sockets } = await ready();
    const s = sockets[0]!;
    const p = conn.sendAcceptDraft(draft);
    expect(s.sent.at(-1)).toEqual({ type: 'accept_draft', id: 'm1', draft });
    s.onmessage!({ data: JSON.stringify({ type: 'accept_draft_result', id: 'outro', outcome }) });
    s.onmessage!({ data: JSON.stringify({ type: 'request', id: 'r9', method: 'ping' }) });
    await flush();
    expect(s.sent.at(-1)).toEqual({ type: 'response', id: 'r9', ok: true, result: 1 });
    s.onmessage!({ data: JSON.stringify({ type: 'accept_draft_result', id: 'm1', outcome }) });
    expect(await p).toEqual({ ok: true, outcome });
  });

  it('remark (sessão 2.5): válido vem junto do outcome; fora do formato é ignorado (o aceite continua valendo)', async () => {
    const { conn, sockets } = await ready();
    const s = sockets[0]!;
    const remarks = [
      { remarkedUnread: true },
      { remarkedUnread: 'unconfirmed' },
      { remarkedUnread: false, code: 'CHAT_NOT_FOUND', message: 'Não consegui devolver a marca de não lida da conversa (CHAT_NOT_FOUND).' },
    ];
    for (const [i, remark] of remarks.entries()) {
      const p = conn.sendAcceptDraft(draft);
      s.onmessage!({ data: JSON.stringify({ type: 'accept_draft_result', id: 'm' + (i + 1), outcome, remark }) });
      expect(await p).toEqual({ ok: true, outcome, remark });
    }
    for (const [i, bad] of [{ remarkedUnread: 'sim' }, { remarkedUnread: false, code: 'x'.repeat(65) }, 'ok', null].entries()) {
      const p = conn.sendAcceptDraft(draft);
      s.onmessage!({ data: JSON.stringify({ type: 'accept_draft_result', id: 'm' + (i + 4), outcome, remark: bad }) });
      expect(await p).toEqual({ ok: true, outcome });
    }
  });

  it('outcome fora do formato: INVALID_RESPONSE', async () => {
    const { conn, sockets } = await ready();
    const p = conn.sendAcceptDraft(draft);
    sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'accept_draft_result', id: 'm1', outcome: { ok: 'sim' } }) });
    expect(await p).toEqual({ ok: false, code: 'INVALID_RESPONSE' });
  });

  it('sem conexão falha na hora, sem mandar nada', async () => {
    const { conn, sockets } = setup();
    expect(await conn.sendAcceptDraft(draft)).toEqual({ ok: false, code: 'NOT_CONNECTED' });
    conn.restart();
    await flush();
    sockets[0]!.onopen!(); // autenticando
    expect(await conn.sendAcceptDraft(draft)).toEqual({ ok: false, code: 'NOT_CONNECTED' });
    expect(sockets[0]!.sent.some((m) => m.type === 'accept_draft')).toBe(false);
  });

  it('conexão que cai no meio: DISCONNECTED (e a resposta atrasada é ignorada)', async () => {
    const { conn, sockets } = await ready();
    const p = conn.sendAcceptDraft(draft);
    const s = sockets[0]!;
    const onmessage = s.onmessage!;
    s.onclose!({ code: 1006 });
    expect(await p).toEqual({ ok: false, code: 'DISCONNECTED' });
    onmessage({ data: JSON.stringify({ type: 'accept_draft_result', id: 'm1', outcome }) });
  });

  it('restart e substituição no meio também: DISCONNECTED', async () => {
    const a = await ready();
    const p1 = a.conn.sendAcceptDraft(draft);
    a.conn.restart();
    expect(await p1).toEqual({ ok: false, code: 'DISCONNECTED' });
    const b = await ready();
    const p2 = b.conn.sendAcceptDraft(draft);
    b.sockets[0]!.onclose!({ code: 4002 });
    expect(await p2).toEqual({ ok: false, code: 'DISCONNECTED' });
  });

  it('prazo de segurança: TIMEOUT', async () => {
    const { conn } = await ready();
    const p = conn.sendAcceptDraft(draft, 150_000);
    let done = false;
    void p.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(149_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ ok: false, code: 'TIMEOUT' });
  });
});

describe('Connection: send_approved (sessão 4.1)', () => {
  const draft = { chat: 'Fulana Teste', text: 'Oi, tudo bem?' };
  const ticket = 'ticket-000000000001';
  const outcome = {
    ok: true,
    opened: { name: 'Fulana Teste', opened: true },
    sent: { chat: 'Fulana Teste', sent: true, verified: true, durationMs: 1500 },
  };
  async function ready() {
    let n = 0;
    const ctx = setup('tok', { newId: () => 'm' + ++n });
    ctx.conn.restart();
    await flush();
    ctx.sockets[0]!.onopen!();
    ctx.sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
    return ctx;
  }

  it('manda o bilhete e o rascunho e casa o send_approved_result pelo id (accept_draft_result não serve)', async () => {
    const { conn, sockets } = await ready();
    const s = sockets[0]!;
    const p = conn.sendApproved(ticket, draft);
    expect(s.sent.at(-1)).toEqual({ type: 'send_approved', id: 'm1', ticket, draft });
    s.onmessage!({ data: JSON.stringify({ type: 'accept_draft_result', id: 'm1', outcome }) });
    s.onmessage!({ data: JSON.stringify({ type: 'send_approved_result', id: 'outro', outcome }) });
    let done = false;
    void p.then(() => (done = true));
    await flush();
    expect(done).toBe(false);
    s.onmessage!({ data: JSON.stringify({ type: 'send_approved_result', id: 'm1', outcome }) });
    expect(await p).toEqual({ ok: true, outcome });
  });

  it('falha do fluxo passa como outcome; outcome fora do formato: INVALID_RESPONSE', async () => {
    const { conn, sockets } = await ready();
    const fail = { ok: false, stage: 'send', error: { code: 'SEND_MISMATCH', message: 'x' }, quote: 'none', typedLeft: true };
    const p1 = conn.sendApproved(ticket, draft);
    sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'send_approved_result', id: 'm1', outcome: fail }) });
    expect(await p1).toEqual({ ok: true, outcome: fail });
    const p2 = conn.sendApproved(ticket, draft);
    sockets[0]!.onmessage!({ data: JSON.stringify({ type: 'send_approved_result', id: 'm2', outcome: { ...outcome, sent: { sent: false } } }) });
    expect(await p2).toEqual({ ok: false, code: 'INVALID_RESPONSE' });
  });

  it('sem conexão: NOT_CONNECTED sem mandar nada; queda no meio: DISCONNECTED; prazo: TIMEOUT', async () => {
    const off = setup();
    expect(await off.conn.sendApproved(ticket, draft)).toEqual({ ok: false, code: 'NOT_CONNECTED' });
    const a = await ready();
    const p = a.conn.sendApproved(ticket, draft);
    a.sockets[0]!.onclose!({ code: 1006 });
    expect(await p).toEqual({ ok: false, code: 'DISCONNECTED' });
    const b = await ready();
    const q = b.conn.sendApproved(ticket, draft, 180_000);
    let done = false;
    void q.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(179_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await q).toEqual({ ok: false, code: 'TIMEOUT' });
  });
});
