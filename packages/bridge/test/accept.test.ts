import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { draftFlowOutcomeSchema } from '@zap/shared';
import type { Bridge } from '../src/index';
import { connectExt, rpc, startBridge } from './helpers';

// Aceite do painel (sessão 2.3): a extensão manda accept_draft pelo WebSocket e a bridge roda o fluxo do rascunho. Dados inventados.
let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const SECRET_TEXT = 'texto-secreto-do-rascunho';
const QUOTED_SECRET = 'citacao-secreta-qwe';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const quoting = { id: 'MSG1', author: 'Autor Citado Inventado', text: QUOTED_SECRET };
const typed = { chat: 'Ana Exemplo', typed: 25, lines: 1, bursts: 3, verified: true, durationMs: 4000, quoting: false };
const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });

type Reply = object | Promise<object>;
/** Respostas da extensão simulada por método. */
function byMethod(over: Record<string, Reply> = {}) {
  return (m: { method: string }): Reply => {
    if (m.method in over) return over[m.method]!;
    switch (m.method) {
      case 'open_chat': return { ok: true, result: { name: 'Ana Exemplo', opened: true } };
      case 'quote_message': return { ok: true, result: { chat: 'Ana Exemplo', id: 'MSG1', quoting } };
      case 'type_draft': return { ok: true, result: typed };
      case 'cancel_quote': return { ok: true, result: { cancelled: true } };
      case 'propose_draft': return { ok: true, result: { id: 'd1', chat: 'Ana Exemplo', queued: 1 } };
      default: return { ok: true, result: {} };
    }
  };
}

/** Extensão simulada autenticada: responde os requests com reply e manda accept_draft, devolvendo o accept_draft_result. */
async function panelExtension(port: number, token: string, reply: (m: any) => Reply = byMethod()) {
  const c = await connectExt(port);
  c.ws.send(JSON.stringify({ type: 'auth', token, version: '1' }));
  const ok = await c.next();
  if (ok.type !== 'auth_ok') throw new Error('sem auth_ok');
  const seen: { method: string; params: any }[] = [];
  const results = new Map<string, (r: any) => void>();
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'request') {
      seen.push({ method: m.method, params: m.params });
      void Promise.resolve(reply(m)).then((out) => c.ws.send(JSON.stringify({ type: 'response', id: m.id, ...out })));
    } else if (m.type === 'accept_draft_result') {
      results.get(m.id)?.(m);
      results.delete(m.id);
    }
  });
  const accept = (id: string, draft: unknown): Promise<any> =>
    new Promise((resolve) => {
      results.set(id, resolve);
      c.ws.send(JSON.stringify({ type: 'accept_draft', id, draft }));
    });
  return { ws: c.ws, closed: c.closed, seen, methods: () => seen.map((s) => s.method), accept };
}

async function setup(opts: { perMinute?: number } = {}) {
  const logs: string[] = [];
  const sleeps: number[] = [];
  const s = await startBridge({
    logger: (m) => logs.push(m),
    clock: () => 7_000_000,
    // A remarcação no fim do aceite (sessão 2.5) não espera de verdade: só anota.
    remarkTiming: { sleep: async (ms: number) => { sleeps.push(ms); } },
    ...(opts.perMinute === undefined ? {} : { rateLimit: { perMinute: opts.perMinute, perHour: 600 } }),
  });
  bridge = s.bridge;
  const lines = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  const raw = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8') : '');
  return { ...s, logs, lines, raw, sleeps };
}

describe('aceite do painel (accept_draft pelo WebSocket)', () => {
  it('os passos do fluxo do painel vão marcados à extensão; os do /rpc, nunca, mesmo que peçam (sessão 4.10)', async () => {
    const s = await setup();
    const seen: { method: string; panel?: unknown }[] = [];
    const ext = await panelExtension(s.port, s.bridge.token, (m) => { seen.push({ method: m.method, panel: m.panel }); return byMethod()(m); });
    await ext.accept('a1', { chat: 'Ana Exemplo', text: 'oi' });
    await rpc(s.port, s.bridge.token, {}, JSON.stringify({ method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'oi' }, panel: true }));
    expect(seen).toEqual([{ method: 'open_chat', panel: true }, { method: 'type_draft', panel: true }, { method: 'type_draft', panel: undefined }]);
  });

  it('o fluxo inteiro: open_chat (sem allowUnread) e type_draft; accept_draft_result ok com o mesmo id; log sem conteúdo', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const res = await ext.accept('a1', { chat: 'Ana Exemplo', index: 2, text: SECRET_TEXT });
    expect(res.type).toBe('accept_draft_result');
    expect(res.id).toBe('a1');
    expect(draftFlowOutcomeSchema.safeParse(res.outcome).success).toBe(true);
    expect(res.outcome).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, typed });
    // allowMarked (sessão 2.5): o aceite pode abrir uma conversa só com a bolinha; só no open_chat, nunca allowUnread.
    expect(ext.seen).toEqual([
      { method: 'open_chat', params: { name: 'Ana Exemplo', index: 2, allowMarked: true } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: SECRET_TEXT } },
    ]);
    expect(s.logs).toContain('aceite do painel: ok');
    expect(s.logs.join('\n')).not.toContain(SECRET_TEXT);
    expect(s.logs.join('\n')).not.toContain('Ana Exemplo');
  });

  it('com quote e o type_draft falhando sem digitar: cancel_quote da citação que criamos (cancelled)', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: { ok: false, error: { code: 'DRAFT_EXISTS', message: 'caixa com texto' } } }));
    const res = await ext.accept('a2', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    expect(ext.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote']);
    expect(ext.seen[3]!.params).toEqual({ chat: 'Ana Exemplo', id: 'MSG1', quoting: { author: 'Autor Citado Inventado', text: QUOTED_SECRET } });
    expect(res.outcome).toEqual({
      ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'caixa com texto' }, quote: 'cancelled', opened: { name: 'Ana Exemplo', opened: true },
    });
    expect(res).not.toHaveProperty('remark');
    expect(s.logs).toContain('aceite do painel: DRAFT_EXISTS');
  });

  it('conversa com não lidas: CHAT_UNREAD para no open_chat e nada é aberto', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ open_chat: { ok: false, error: { code: 'CHAT_UNREAD', message: 'tem não lidas' } } }));
    const res = await ext.accept('a3', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    expect(ext.methods()).toEqual(['open_chat']);
    expect(ext.seen[0]!.params).not.toHaveProperty('allowUnread');
    expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'tem não lidas' }, quote: 'none' });
  });

  it('limite de ritmo apertado: RATE_LIMITED com os segundos, nada vai para a extensão, a recusa entra no log de auditoria', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    // 1 ação de 1 passo: o aceite (8 passos, com a remarcação) não cabe mais (1 + 8 > 8).
    for (let i = 0; i < 1; i++) expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'))).status).toBe(200);
    const before = ext.seen.length;
    const res = await ext.accept('a4', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(ext.seen.length).toBe(before);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'RATE_LIMITED' }, quote: 'none' });
    expect(res.outcome.error.message).toMatch(/\d+ s/);
    expect(res.outcome.error.message).toContain('Nada foi feito');
    expect(s.logs).toContain('limite de ritmo: open_chat recusado (minuto)');
    expect(s.logs).toContain('aceite do painel: RATE_LIMITED');
    const last = s.lines().at(-1);
    expect(last).toMatchObject({ tool: 'accept_draft', method: 'open_chat', flow: 'start', result: 'RATE_LIMITED' });
    expect(last.call).toMatch(UUID);
  });

  it('log de auditoria: uma linha por passo, tool accept_draft e o mesmo call (novo a cada aceite), sem o texto nem a citação', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ type_draft: { ok: true, result: { ...typed, quoting } } }));
    await ext.accept('a5', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    await ext.accept('a6', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'open_chat', 'type_draft']);
    expect(lines.every((l) => l.tool === 'accept_draft' && l.result === 'ok' && l.chat === 'Ana Exemplo')).toBe(true);
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation', 'start', 'continuation']);
    expect(lines[0].call).toMatch(UUID);
    expect(new Set(lines.slice(0, 3).map((l) => l.call)).size).toBe(1);
    expect(lines[3].call).toBe(lines[4].call);
    expect(lines[3].call).not.toBe(lines[0].call);
    expect(lines[2].outcome).toMatchObject({ typed: 25, verified: true, quoting: true });
    for (const secret of [SECRET_TEXT, QUOTED_SECRET, 'Autor Citado Inventado', 'MSG1']) expect(s.raw()).not.toContain(secret);
  });

  it('draft inválido: BAD_REQUEST sem fechar a conexão, sem repetir o texto e sem nada ir para a extensão', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    const bad = [
      { chat: 'Ana Exemplo', text: 'segredo\tcom tab' },
      { chat: 'Ana Exemplo', text: '   ' },
      { chat: '', text: 'segredo' },
      { chat: 'Ana Exemplo', text: 'segredo', quote: 'a b<x>' },
      { chat: 'Ana Exemplo', text: 'segredo', allowUnread: true },
      'segredo',
      null,
    ];
    for (const [i, draft] of bad.entries()) {
      const res = await ext.accept('bad' + i, draft);
      expect(res.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(res)).not.toContain('segredo');
    }
    expect(ext.seen).toEqual([]);
    expect(ext.ws.readyState).toBe(1);
    expect((await rpc(s.port, s.bridge.token)).json.ok).toBe(true);
    expect(s.logs.join('\n')).not.toContain('segredo');
  });

  it('dois aceites juntos: o segundo é recusado com BUSY (nada dele vai para a extensão); depois do primeiro, um novo passa', async () => {
    const s = await setup();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const ext = await panelExtension(s.port, s.bridge.token, (m) =>
      m.method === 'open_chat' ? held.then(() => ({ ok: true, result: { name: 'Ana Exemplo', opened: true } })) : byMethod()(m));
    const first = ext.accept('p1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (ext.seen.length === 0) await new Promise((r) => setTimeout(r, 5));
    const second = await ext.accept('p2', { chat: 'Bruno Exemplo', text: SECRET_TEXT });
    expect(second.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'BUSY' }, quote: 'none' });
    release();
    expect((await first).outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft']);
    expect((await ext.accept('p3', { chat: 'Ana Exemplo', text: SECRET_TEXT })).outcome.ok).toBe(true);
  });

  it('accept_draft antes da autenticação fecha a conexão (4001), como qualquer mensagem', async () => {
    const s = await setup();
    const c = await connectExt(s.port);
    c.ws.send(JSON.stringify({ type: 'accept_draft', id: 'x1', draft: { chat: 'Ana Exemplo', text: SECRET_TEXT } }));
    expect(await c.closed).toBe(4001);
  });

  it('a extensão cai no meio do aceite: o fluxo termina (unknown) e a resposta não vai para ninguém', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, (m) => (m.method === 'type_draft' ? new Promise<object>(() => {}) : byMethod()(m)));
    void ext.accept('c1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (!ext.methods().includes('type_draft')) await new Promise((r) => setTimeout(r, 5));
    ext.ws.close();
    for (let i = 0; i < 100 && !s.logs.includes('aceite do painel: EXTENSION_DISCONNECTED'); i++) await new Promise((r) => setTimeout(r, 5));
    expect(s.logs).toContain('aceite do painel: EXTENSION_DISCONNECTED');
    expect(s.lines().at(-1)).toMatchObject({ method: 'type_draft', result: 'EXTENSION_DISCONNECTED' });
  });
});

describe('aceite do painel numa conversa já aberta com a linha não lida (sessão 2.5)', () => {
  const rowOpen = { ok: true, result: { name: 'Ana Exemplo', opened: false, unreadRow: true } };
  const marked = (extra: object = {}) => ({ ok: true, result: { name: 'Ana Exemplo', markedUnread: true, ...extra } });
  /** mark_unread que marca e, na conferência, acha a marca. */
  const sticky = () => {
    let n = 0;
    return () => (n++ % 2 === 0 ? marked() : marked({ alreadyUnread: true }));
  };

  it('sem unreadRow (conversa lida): nenhum mark_unread e nenhum remark', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ open_chat: { ok: true, result: { name: 'Ana Exemplo', opened: false } } }));
    const res = await ext.accept('r0', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft']);
    expect(res).not.toHaveProperty('remark');
  });

  it('com unreadRow: digita e, depois, remarca e confere (com o nome e o index do rascunho); mesmo call e tool em todos os passos', async () => {
    const s = await setup();
    const mark = sticky();
    const ext = await panelExtension(s.port, s.bridge.token, (m) => (m.method === 'mark_unread' ? mark() : byMethod({ open_chat: rowOpen })(m)));
    const res = await ext.accept('r1', { chat: 'Ana Exemplo', index: 2, text: SECRET_TEXT, quote: 'MSG1' });
    expect(res.outcome).toMatchObject({ ok: true, opened: { opened: false, unreadRow: true } });
    expect(res.remark).toEqual({ remarkedUnread: true });
    expect(ext.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'mark_unread', 'mark_unread']);
    expect(ext.seen[3]!.params).toEqual({ name: 'Ana Exemplo', index: 2 });
    expect(ext.seen[0]!.params).not.toHaveProperty('allowUnread');
    expect(s.sleeps).toEqual([3000]);
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'mark_unread', 'mark_unread']);
    expect(lines.every((l) => l.tool === 'accept_draft')).toBe(true);
    expect(new Set(lines.map((l) => l.call)).size).toBe(1);
    expect(lines[0].call).toMatch(UUID);
    expect(lines.slice(1).every((l) => l.flow === 'continuation')).toBe(true);
    expect(s.logs).toContain('aceite do painel: ok (remarcada)');
    expect(s.raw()).not.toContain(SECRET_TEXT);
  });

  it('aba em segundo plano: remark unconfirmed depois de um só mark_unread, sem esperar', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ open_chat: rowOpen, mark_unread: marked({ confirmed: false, tabHidden: true }) }));
    const res = await ext.accept('r2', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.remark).toEqual({ remarkedUnread: 'unconfirmed' });
    expect(ext.methods()).toEqual(['open_chat', 'type_draft', 'mark_unread']);
    expect(s.sleeps).toEqual([]);
  });

  it('a remarcação falha: remark false com o código e uma mensagem da bridge (sem o texto da extensão)', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({
      open_chat: rowOpen, mark_unread: { ok: false, error: { code: 'CHAT_NOT_FOUND', message: 'mensagem-da-extensao-xyz' } },
    }));
    const res = await ext.accept('r3', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome.ok).toBe(true);
    expect(res.remark).toMatchObject({ remarkedUnread: false, code: 'CHAT_NOT_FOUND' });
    expect(res.remark.message).toContain('CHAT_NOT_FOUND');
    expect(JSON.stringify(res.remark)).not.toContain('mensagem-da-extensao-xyz');
    expect(s.logs).toContain('aceite do painel: ok (remarcação falhou: CHAT_NOT_FOUND)');
  });

  it('falha depois de aberta (type_draft com a citação cancelada): remarca depois do cancel_quote', async () => {
    const s = await setup();
    const mark = sticky();
    const ext = await panelExtension(s.port, s.bridge.token, (m) => (m.method === 'mark_unread' ? mark()
      : byMethod({ open_chat: rowOpen, type_draft: { ok: false, error: { code: 'COMPOSER_NOT_FOUND', message: 'x' } } })(m)));
    const res = await ext.accept('r4', { chat: 'Ana Exemplo', text: SECRET_TEXT, quote: 'MSG1' });
    expect(res.outcome).toMatchObject({ ok: false, stage: 'type', quote: 'cancelled', opened: { unreadRow: true } });
    expect(res.remark).toEqual({ remarkedUnread: true });
    expect(ext.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote', 'mark_unread', 'mark_unread']);
  });

  it('conversa só marcada como não lida (a bolinha, sem contagem), aberta pelo aceite (wasUnread): digita e devolve a marca no fim', async () => {
    const s = await setup();
    const mark = sticky();
    const ext = await panelExtension(s.port, s.bridge.token, (m) => (m.method === 'mark_unread' ? mark()
      : byMethod({ open_chat: { ok: true, result: { name: 'Ana Exemplo', opened: true, wasUnread: true } } })(m)));
    const res = await ext.accept('w1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome).toMatchObject({ ok: true, opened: { opened: true, wasUnread: true } });
    expect(res.remark).toEqual({ remarkedUnread: true });
    expect(ext.methods()).toEqual(['open_chat', 'type_draft', 'mark_unread', 'mark_unread']);
    expect(ext.seen[0]!.params).toEqual({ name: 'Ana Exemplo', allowMarked: true });
    expect(ext.seen[1]!.params).not.toHaveProperty('allowMarked');
    expect(ext.seen[2]!.params).toEqual({ name: 'Ana Exemplo' });
    expect(s.logs).toContain('aceite do painel: ok (remarcada)');
  });

  it('allowMarked pelo /rpc (o MCP): FORBIDDEN, nada vai para a extensão nem conta; sem ele (ou false), o open_chat passa', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token);
    for (const v of [true, 'sim', 1, null]) {
      const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'open_chat' }, body('open_chat', { name: 'Ana Exemplo', allowMarked: v }));
      expect(r.status).toBe(403);
      expect(r.json).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    expect(ext.seen).toEqual([]);
    expect(s.logs).toContain('/rpc: open_chat com allowMarked recusado');
    expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'open_chat' }, body('open_chat', { name: 'Ana Exemplo', allowMarked: false }))).status).toBe(200);
    expect((await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'open_chat' }, body('open_chat', { name: 'Ana Exemplo' }))).status).toBe(200);
    expect(ext.methods()).toEqual(['open_chat', 'open_chat']);
  });

  it('outro aceite no meio da remarcação é recusado com BUSY', async () => {
    const s = await setup();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const ext = await panelExtension(s.port, s.bridge.token, (m) =>
      m.method === 'mark_unread' ? held.then(() => marked({ confirmed: false, tabHidden: true })) : byMethod({ open_chat: rowOpen })(m));
    const first = ext.accept('b1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    while (!ext.methods().includes('mark_unread')) await new Promise((r) => setTimeout(r, 5));
    const second = await ext.accept('b2', { chat: 'Bruno Exemplo', text: SECRET_TEXT });
    expect(second.outcome).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    expect((await first).remark).toEqual({ remarkedUnread: 'unconfirmed' });
  });
});

describe('propose_draft pelo /rpc', () => {
  it('chega à extensão (atendido pelo service worker) e não conta no limite de ritmo', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    for (let i = 0; i < 10; i++) {
      const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'propose_draft' }, body('propose_draft', { chat: 'Ana Exemplo', text: SECRET_TEXT }));
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ ok: true, result: { id: 'd1', chat: 'Ana Exemplo', queued: 1 } });
    }
    expect(ext.methods()).toEqual(Array<string>(10).fill('propose_draft'));
    expect(ext.seen[0]!.params).toEqual({ chat: 'Ana Exemplo', text: SECRET_TEXT });
    // Nada foi contado: um começo sem tool conhecida (8 passos) ainda cabe em 8 por minuto.
    expect((await rpc(s.port, s.bridge.token, {}, body('list_chats'))).status).toBe(200);
    // O log de auditoria tem as propostas, sem o texto e sem flow (não contadas).
    const lines = s.lines().filter((l) => l.method === 'propose_draft');
    expect(lines).toHaveLength(10);
    expect(lines.every((l) => l.flow === undefined && l.chat === 'Ana Exemplo')).toBe(true);
    expect(s.raw()).not.toContain(SECRET_TEXT);
  });
});

describe('aceite de uma conversa nova com um contato salvo (newChat, sessões 4.2 e 4.6)', () => {
  const contact = { check_new_chat: { ok: true, result: { existing: false } }, open_contact: { ok: true, result: { name: 'Ana Exemplo', opened: true } } };
  const CHECK = { method: 'check_new_chat', params: { name: 'Ana Exemplo', open: true } };

  it('o fluxo: check_new_chat {name}, open_contact {name} (nunca open_chat nem list_chats, sem allowUnread) e type_draft; contado e auditado com tool accept_draft', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(contact));
    const res = await ext.accept('n1', { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
    expect(res.outcome).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, typed });
    expect(ext.seen).toEqual([
      CHECK,
      { method: 'open_contact', params: { name: 'Ana Exemplo' } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: SECRET_TEXT } },
    ]);
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['check_new_chat', 'open_contact', 'type_draft']);
    expect(lines.every((l) => l.tool === 'accept_draft' && l.result === 'ok')).toBe(true);
    expect(lines.every((l) => l.chat === 'Ana Exemplo')).toBe(true);
    // Contado no limite de ritmo: o check_new_chat é o começo do fluxo, os outros a continuação, com o mesmo call (3 dos 8 passos).
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation']);
    expect(lines[0].call).toMatch(UUID);
    expect(new Set(lines.map((l) => l.call)).size).toBe(1);
    expect(s.raw()).not.toContain(SECRET_TEXT);
    expect(s.logs).toContain('aceite do painel: ok');
    expect(s.logs.join('\n')).not.toContain('Ana Exemplo');
  });

  it('a conferência pela pesquisa recusa (não lida, homônimas, aba escondida, pesquisa com texto, sem resposta): para antes do open_contact', async () => {
    const s = await setup();
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY', 'SEARCH_INTERRUPTED', 'CHAT_OPEN_FAILED']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...contact, check_new_chat: { ok: false, error: { code, message: '2 conversas' } } }));
      const res = await ext.accept('c-' + code, { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
      expect(ext.methods(), code).toEqual(['check_new_chat']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: '2 conversas' }, quote: 'none' });
      expect(s.logs).toContain('aceite do painel: ' + code);
      ext.ws.close();
      await ext.closed;
    }
    // Fora do formato: falha fechada.
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...contact, check_new_chat: { ok: true, result: { chats: [] } } }));
    const res = await ext.accept('c-bad', { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
    expect(ext.methods()).toEqual(['check_new_chat']);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'INVALID_RESPONSE' }, quote: 'none' });
  });

  it('erro da pesquisa do contato: para no open_contact, nada digitado', async () => {
    const s = await setup();
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...contact, open_contact: { ok: false, error: { code, message: '2 resultados' } } }));
      const res = await ext.accept('e-' + code, { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true });
      expect(ext.methods(), code).toEqual(['check_new_chat', 'open_contact']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: '2 resultados' }, quote: 'none' });
      expect(s.logs).toContain('aceite do painel: ' + code);
      ext.ws.close();
      await ext.closed;
    }
  });

  it('newChat inválido (com quote, com index, com número, com @, com allowUnread, newChat false): BAD_REQUEST sem nenhum passo', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(contact));
    const base = { chat: 'Ana Exemplo', text: SECRET_TEXT, newChat: true };
    const bad = [
      { ...base, quote: 'MSG1' }, { ...base, index: 0 }, { ...base, chat: '+55 (11) 9999-0000' }, { ...base, chat: '12345' }, { ...base, chat: '@ana' },
      { ...base, allowUnread: true }, { ...base, newChat: false },
    ];
    for (const [i, draft] of bad.entries()) {
      const res = await ext.accept('nb' + i, draft);
      expect(res.outcome, JSON.stringify(draft)).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(res)).not.toContain(SECRET_TEXT);
    }
    expect(ext.seen).toEqual([]);
    expect(s.lines()).toEqual([]);
  });
});

describe('aceite de uma conversa nova com um número não salvo (newNumber, sessão 4.3)', () => {
  const NUMBER = '+447700900123';
  const TITLE = '+44 7700 900123';
  const profile = { title: 'Fulana Teste', subtitle: 'Recado inventado do perfil' };
  const numberTyped = { ...typed, chat: TITLE };
  const flow = {
    check_new_chat: { ok: true, result: { existing: false } },
    open_number: { ok: true, result: { name: TITLE, opened: true } },
    type_draft: { ok: true, result: numberTyped },
  };
  const draft = { chat: NUMBER, text: SECRET_TEXT, newNumber: true, profile };

  it('o fluxo: check_new_chat {number}, open_number {number, profile} e type_draft (nunca open_chat, open_contact nem allowMarked); contado e auditado com tool accept_draft, sem o número', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(flow));
    const res = await ext.accept('nn1', draft);
    expect(res.outcome).toEqual({ ok: true, opened: { name: TITLE, opened: true }, typed: numberTyped });
    expect(res).not.toHaveProperty('remark');
    expect(ext.seen).toEqual([
      { method: 'check_new_chat', params: { number: NUMBER, title: 'Fulana Teste' } },
      { method: 'open_number', params: { number: NUMBER, profile } },
      { method: 'type_draft', params: { chat: TITLE, text: SECRET_TEXT } },
    ]);
    const lines = s.lines();
    expect(lines.map((l) => l.method)).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    // O título do perfil que vai ao check_new_chat não entra na auditoria.
    expect(JSON.stringify(lines)).not.toContain('Fulana Teste');
    expect(lines.every((l) => l.tool === 'accept_draft' && l.result === 'ok')).toBe(true);
    expect(lines.map((l) => l.flow)).toEqual(['start', 'continuation', 'continuation']);
    expect(new Set(lines.map((l) => l.call)).size).toBe(1);
    // Nenhum telefone nem o perfil no log de auditoria nem no log da bridge.
    expect(lines.every((l) => l.chat === '[número]')).toBe(true);
    // O call do log de auditoria é um UUID aleatório (pode ter 8 dígitos seguidos): fora da conferência.
    for (const text of [s.raw().replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ''), s.logs.join('\n')]) {
      expect(text).not.toMatch(/\d{8}/);
      for (const secret of [SECRET_TEXT, '7700', 'Fulana', 'Recado inventado']) expect(text).not.toContain(secret);
    }
    expect(s.logs).toContain('aceite do painel: ok');
  });

  it('a conferência pela lista e a abertura recusam: para no passo, nada digitado', async () => {
    const s = await setup();
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, check_new_chat: { ok: false, error: { code, message: '2 conversas' } } }));
      const res = await ext.accept('nc-' + code, draft);
      expect(ext.methods(), code).toEqual(['check_new_chat']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: '2 conversas' }, quote: 'none' });
      ext.ws.close();
      await ext.closed;
    }
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'CONTACT_SEARCH_FAILED']) {
      const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, open_number: { ok: false, error: { code, message: 'sem repetir o número' } } }));
      const res = await ext.accept('no-' + code, draft);
      expect(ext.methods(), code).toEqual(['check_new_chat', 'open_number']);
      expect(res.outcome).toEqual({ ok: false, stage: 'open', error: { code, message: 'sem repetir o número' }, quote: 'none' });
      expect(s.logs).toContain('aceite do painel: ' + code);
      ext.ws.close();
      await ext.closed;
    }
  });

  it('o cabeçalho aberto não tem o número nem o perfil confirmado: CHAT_MISMATCH antes de digitar', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod({ ...flow, open_number: { ok: true, result: { name: 'Outra Pessoa', opened: true } } }));
    const res = await ext.accept('nm', draft);
    expect(ext.methods()).toEqual(['check_new_chat', 'open_number']);
    expect(res.outcome).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_MISMATCH' } });
  });

  it('newNumber inválido (sem profile, com index, com quote, com newChat, número fora da forma canônica, profile sem newNumber): BAD_REQUEST sem nenhum passo e sem repetir o número', async () => {
    const s = await setup();
    const ext = await panelExtension(s.port, s.bridge.token, byMethod(flow));
    const { profile: _p, ...noProfile } = draft;
    const bad = [
      noProfile, { ...draft, index: 0 }, { ...draft, quote: 'MSG1' }, { ...draft, newChat: true }, { ...draft, chat: '+44 7700 900123' },
      { ...draft, chat: '7700900123' }, { ...draft, chat: 'Fulana Teste' }, { ...draft, profile: { title: '' } }, { ...draft, allowUnread: true },
      { chat: 'Ana Exemplo', text: SECRET_TEXT, profile },
    ];
    for (const [i, d] of bad.entries()) {
      const res = await ext.accept('nnb' + i, d);
      expect(res.outcome, JSON.stringify(d)).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(res)).not.toContain(SECRET_TEXT);
      expect(JSON.stringify(res)).not.toContain('7700');
    }
    expect(ext.seen).toEqual([]);
    expect(s.lines()).toEqual([]);
    expect(s.logs.join('\n')).not.toContain('7700');
  });
});

describe('aceite do painel solta a reserva no fim (sessão 2.5)', () => {
  it('depois do aceite, os passos que ele não usou ficam livres na hora: um começo que caberia só sem a reserva passa', async () => {
    const s = await setup({ perMinute: 8 });
    const ext = await panelExtension(s.port, s.bridge.token);
    // O aceite usa 2 passos (open_chat e type_draft) dos 8 do accept_draft; sem soltar, reservaria 6 e um list_chats
    // (2 + 6 + 1 > 8) seria recusado.
    const res = await ext.accept('r1', { chat: 'Ana Exemplo', text: SECRET_TEXT });
    expect(res.outcome.ok).toBe(true);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft']);
    const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Call': 'depois-do-aceite', 'X-Zap-Tool': 'list_chats' }, body('list_chats'));
    expect(r.status).toBe(200);
    expect(ext.methods()).toEqual(['open_chat', 'type_draft', 'list_chats']);
  });
});
