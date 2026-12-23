import http from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBridge } from '@zap/bridge';
import type { Bridge } from '@zap/bridge';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { BridgeClient, CALL_END_TIMEOUT_MS } from '../src/client';
import { createMcpServer, runToolCall } from '../src/server';
import { CALL_END_PATH, FLOW_RESERVE, FLOW_STEPS_BY_TOOL, flowSteps, runDraftFlow, runRemarkFlow } from '@zap/shared';
import { QUOTE_CANCELLED_NOTE, remarkFailedWarning, remarkTiming, remarkedChats } from '../src/tools';
import { createTranscriber } from '../src/transcribe';

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content[0]?.text ?? '';

type Seen = { method: string; params: any; call: string | undefined; tool: string | undefined };

/** Bridge falsa (HTTP): anota método e headers de cada RPC e responde com reply. */
async function fakeBridge(reply: (method: string, params: any) => { status?: number; body: unknown }) {
  const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-rl-'));
  writeFileSync(join(dir, 'token'), 'token-inventado\n');
  const seen: Seen[] = [];
  const ends: { call: string | undefined; tool: string | undefined; auth: string | undefined }[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const h = (n: string) => (typeof req.headers[n] === 'string' ? (req.headers[n] as string) : undefined);
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, extensionConnected: true }));
        return;
      }
      // O aviso de fim de chamada (sessão 2.5) que o MCP manda depois de cada tool que fez RPC: anotado à parte.
      if (req.url === CALL_END_PATH) {
        ends.push({ call: h('x-zap-call'), tool: h('x-zap-tool'), auth: h('authorization') });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { released: 0 } }));
        return;
      }
      const { method, params } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.push({ method, params, call: h('x-zap-call'), tool: h('x-zap-tool') });
      const out = reply(method, params);
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  return { client: new BridgeClient({ port, configDir: dir }), seen, ends };
}

const closers: (() => Promise<void>)[] = [];
let bridge: Bridge | undefined;
let realSleep: typeof remarkTiming.sleep;
beforeEach(() => {
  realSleep = remarkTiming.sleep;
  remarkTiming.sleep = async () => {};
});
afterEach(async () => {
  remarkTiming.sleep = realSleep;
  remarkedChats.clear();
  for (const c of closers.splice(0)) await c();
  await bridge?.close();
  bridge = undefined;
});

const ok = (result: unknown) => ({ body: { ok: true, result } });
const limited = (message = 'Limite de ritmo da bridge atingido. Há vaga de novo em 12 s. Nada foi feito nesta chamada.') =>
  ({ status: 429, body: { ok: false, error: { code: 'RATE_LIMITED', message } } });
const quoting = { id: 'MSG1', text: 'Mensagem inventada' };

/** Respostas de um fluxo feliz: conversa não lida aberta; a remarcação pega de primeira (marca, e a conferência vê a marca). */
function happy() {
  let marks = 0;
  return (method: string): { status?: number; body: unknown } => {
    switch (method) {
      case 'open_chat': return ok({ name: 'Ana Exemplo', opened: true, wasUnread: true });
      case 'read_messages': return ok({ chat: 'Ana Exemplo', messages: [], stop: 'limit' });
      case 'mark_unread': return ok({ name: 'Ana Exemplo', markedUnread: true, ...(marks++ % 2 === 1 ? { alreadyUnread: true } : {}) });
      case 'quote_message': return ok({ chat: 'Ana Exemplo', id: 'MSG1', quoting });
      case 'type_draft': return ok({ chat: 'Ana Exemplo', typed: 2, lines: 1, bursts: 1, verified: true, durationMs: 10, quoting });
      case 'cancel_quote': return ok({ cancelled: true });
      case 'list_chats': return ok({ chats: [], total: 0, scanned: 0, stop: 'end' });
      default: return ok({});
    }
  };
}

const tool = (client: BridgeClient, name: string) => (createMcpServer(client) as any)._registeredTools[name];

describe('chamadas de tool e headers do limite de ritmo', () => {
  it('o cliente sem escopo não manda os headers; forCall manda um UUID novo por chamada e o nome da tool', async () => {
    const { client, seen } = await fakeBridge(happy());
    await client.rpc('list_chats', {});
    const a = client.forCall('list_chats');
    const b = client.forCall('list_chats');
    await a.rpc('list_chats', {});
    await a.rpc('list_chats', {});
    await b.rpc('list_chats', {});
    expect(seen[0]).toMatchObject({ call: undefined, tool: undefined });
    expect(seen[1]!.call).toMatch(UUID);
    expect(seen[1]).toMatchObject({ tool: 'list_chats' });
    expect(seen[2]!.call).toBe(seen[1]!.call);
    expect(seen[3]!.call).toMatch(UUID);
    expect(seen[3]!.call).not.toBe(seen[1]!.call);
    expect(a.call).toEqual({ id: seen[1]!.call, tool: 'list_chats' });
  });

  it('draft_reply com quote numa conversa não lida: open_chat, quote_message, type_draft e a remarcação com o mesmo id; outra chamada, outro id', async () => {
    const { client, seen } = await fakeBridge(happy());
    const draft = tool(client, 'draft_reply');
    const r = await draft.handler({ chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }, {});
    expect(r.isError).toBeUndefined();
    expect(seen.map((s) => s.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'mark_unread', 'mark_unread']);
    expect(new Set(seen.map((s) => s.call)).size).toBe(1);
    expect(seen[0]!.call).toMatch(UUID);
    expect(seen.every((s) => s.tool === 'draft_reply')).toBe(true);
    await draft.handler({ chat: 'Ana Exemplo', text: 'Oi' }, {});
    expect(seen[5]!.call).toMatch(UUID);
    expect(seen[5]!.call).not.toBe(seen[0]!.call);
  });

  it('read_messages numa conversa não lida: abrir, ler, remarcar e conferir levam o mesmo id', async () => {
    const { client, seen } = await fakeBridge(happy());
    const r = await tool(client, 'read_messages').handler({ chat: 'Ana Exemplo', allow_unread: true }, {});
    expect(r.isError).toBeUndefined();
    expect(seen.map((s) => s.method)).toEqual(['open_chat', 'read_messages', 'mark_unread', 'mark_unread']);
    expect(new Set(seen.map((s) => s.call)).size).toBe(1);
    expect(seen.every((s) => s.tool === 'read_messages')).toBe(true);
  });

  it('todas as tools registradas mandam o nome certo', async () => {
    const { client, seen } = await fakeBridge(happy());
    const tools = (createMcpServer(client) as any)._registeredTools;
    await tools.ping.handler({});
    await tools.list_chats.handler({}, {});
    await tools.triage_unread.handler({}, {});
    await tools.mark_unread.handler({ chat: 'Ana Exemplo' }, {});
    await tools.open_chat.handler({ chat: 'Ana Exemplo', keep_read: true }, {});
    await tools.propose_draft.handler({ chat: 'Ana Exemplo', text: 'Oi' }, {});
    expect(seen.map((s) => s.tool)).toEqual(['ping', 'list_chats', 'triage_unread', 'mark_unread', 'open_chat', 'open_chat', 'propose_draft']);
  });
});

describe('RATE_LIMITED no MCP', () => {
  it('erro com a mensagem da bridge e a dica: nada feito, esperar, nunca repetir em laço nem contornar, avisar o usuário', async () => {
    const { client } = await fakeBridge(() => limited());
    const raw = textOf(await tool(client, 'list_chats').handler({}, {}));
    expect(raw).toContain('RATE_LIMITED');
    expect(raw).toContain('12 s');
    expect(raw).toContain('Nada foi feito nesta chamada');
    expect(raw).toContain('nunca repita em laço');
    expect(raw).toContain('contornar');
    expect(raw).toContain('usuário');
  });

  it('no meio da remarcação (mark_unread recusado): o aviso de falha vai no topo, com RATE_LIMITED', async () => {
    const base = happy();
    const msg = 'Limite de ritmo da extensão atingido. Nada foi feito nesta chamada.';
    const { client, seen } = await fakeBridge((m) => (m === 'mark_unread' ? limited(msg) : base(m)));
    const r = await tool(client, 'read_messages').handler({ chat: 'Ana Exemplo', allow_unread: true }, {});
    const raw = textOf(r);
    expect(r.isError).toBeUndefined();
    expect(seen.map((s) => s.method)).toEqual(['open_chat', 'read_messages', 'mark_unread']);
    expect(raw.split('\n')[0]).toBe(remarkFailedWarning('RATE_LIMITED', msg));
    expect(raw).toContain('"remarkedUnread":false');
  });

  it('type_draft recusado depois da citação: a citação que criamos é cancelada (cancel_quote, mesmo id) e a marca volta depois', async () => {
    const base = happy();
    const { client, seen } = await fakeBridge((m) => (m === 'type_draft' ? limited() : base(m)));
    const r = await tool(client, 'draft_reply').handler({ chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }, {});
    const raw = textOf(r);
    expect(r.isError).toBe(true);
    expect(seen.map((s) => s.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote', 'mark_unread', 'mark_unread']);
    expect(new Set(seen.map((s) => s.call)).size).toBe(1);
    expect(seen[3]!.params).toEqual({ chat: 'Ana Exemplo', id: 'MSG1', quoting: { text: 'Mensagem inventada' } });
    expect(raw).toContain('RATE_LIMITED');
    expect(raw).toContain(QUOTE_CANCELLED_NOTE);
  });
});

describe('limite de ritmo de ponta a ponta (bridge de verdade)', () => {
  /**
   * Bridge com perMinute por minuto, relógio parado e extensão simulada. onRequest pode fazer algo antes de a extensão responder
   * (por exemplo, encher a janela) e devolve a resposta; sem ele, as respostas de happy().
   */
  async function realBridge(perMinute = 8, onRequest?: (method: string, client: BridgeClient) => Promise<object>) {
    const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-rl-'));
    bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, rateLimit: { perMinute, perHour: 600 }, clock: () => 5_000_000 });
    const port = await bridge.listen();
    const client = new BridgeClient({ port, configDir: dir });
    const reply = happy();
    const seen: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket('ws://127.0.0.1:' + port + '/ext', { headers: { Origin: 'chrome-extension://' + EXT_ID } });
      ws.on('error', reject);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: bridge!.token, version: '1' })));
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.type === 'auth_ok') resolve();
        if (m.type === 'request') {
          seen.push(m.method);
          void (async () => {
            const out = onRequest ? await onRequest(m.method, client) : (reply(m.method).body as object);
            ws.send(JSON.stringify({ type: 'response', id: m.id, ...out }));
          })();
        }
      });
    });
    return { client, seen };
  }

  it('um fluxo que começou termina mesmo quando um começo novo já seria recusado', async () => {
    const { client, seen } = await realBridge();
    const tools = (createMcpServer(client) as any)._registeredTools;
    // 1 usada: o read_messages começa (1 + 0 reservadas + 6 <= 8) e as 3 continuações dele passam (5 usadas no fim).
    expect((await tools.list_chats.handler({}, {})).isError).toBeUndefined();
    const r = await tools.read_messages.handler({ chat: 'Ana Exemplo', allow_unread: true }, {});
    expect(r.isError).toBeUndefined();
    expect(textOf(r)).toContain('"remarkedUnread":true');
    // Um começo novo (5 usadas + 8 do draft_reply > 8; os 2 passos que o read_messages não usou ele soltou no fim) é recusado sem
    // chegar à extensão.
    const refused = await tools.draft_reply.handler({ chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }, {});
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain('RATE_LIMITED');
    expect(textOf(refused)).toContain('nunca repita em laço');
    expect(seen).toEqual(['list_chats', 'open_chat', 'read_messages', 'mark_unread', 'mark_unread']);
    // ping não conta e passa.
    expect((await tools.ping.handler({})).isError).toBeUndefined();
  });

  it('fim de chamada: um open_chat que usou 1 dos 5 passos solta os outros 4 na hora, e um read_messages logo depois passa', async () => {
    const base = happy();
    // Conversa lida: o open_chat não remarca (1 passo). Sem o aviso de fim, ele reservaria 4 e o read_messages (1 + 4 + 6 > 8)
    // seria recusado por até 60 s.
    const { client, seen } = await realBridge(8, async (method) =>
      method === 'open_chat' ? { ok: true, result: { name: 'Ana Exemplo', opened: true } } : (base(method).body as object));
    const tools = (createMcpServer(client) as any)._registeredTools;
    expect((await tools.open_chat.handler({ chat: 'Ana Exemplo' }, {})).isError).toBeUndefined();
    const r = await tools.read_messages.handler({ chat: 'Ana Exemplo' }, {});
    expect(r.isError).toBeUndefined();
    expect(seen).toEqual(['open_chat', 'open_chat', 'read_messages']);
  });

  it('janela cheia no meio do draft_reply: o type_draft é recusado pela bridge e o cancel_quote da limpeza passa', async () => {
    const base = happy();
    // Enquanto o quote_message "roda", limpezas de fora (sempre admitidas, mas contadas) enchem a janela: 2 + 6 = 8. A conversa
    // está lida (sem remarcação no fim).
    const { client, seen } = await realBridge(8, async (method, c) => {
      if (method === 'open_chat') return { ok: true, result: { name: 'Ana Exemplo', opened: false } };
      if (method === 'quote_message') {
        for (let i = 0; i < 6; i++) {
          const r = await c.rpc('clear_draft', { chat: 'Ana Exemplo', text: 'Oi' });
          if (!r.ok) throw new Error('clear_draft recusado');
        }
      }
      if (method === 'clear_draft') return { ok: true, result: { cleared: true } };
      return base(method).body as object;
    });
    const r = await tool(client, 'draft_reply').handler({ chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }, {});
    const raw = textOf(r);
    expect(r.isError).toBe(true);
    // O type_draft nunca chegou à extensão; o cancel_quote chegou.
    expect(seen).toEqual(['open_chat', 'quote_message', ...Array<string>(6).fill('clear_draft'), 'cancel_quote']);
    expect(raw).toContain('RATE_LIMITED');
    expect(raw).toContain(QUOTE_CANCELLED_NOTE);
    expect(raw).not.toContain('ATENÇÃO');
  });
});

describe('FLOW_STEPS_BY_TOOL cobre os fluxos do MCP', () => {
  it('as contas: read_messages 2 + remarcação, open_chat 1 + remarcação, draft_reply 4 + remarcação, accept_draft o mesmo fluxo, propose_draft 1, todas <= FLOW_RESERVE', () => {
    const remark = 1 + remarkTiming.extraAttempts + 1;
    expect(2 + remark).toBeLessThanOrEqual(FLOW_STEPS_BY_TOOL.read_messages!);
    expect(1 + remark).toBeLessThanOrEqual(FLOW_STEPS_BY_TOOL.open_chat!);
    expect(4 + remark).toBeLessThanOrEqual(FLOW_STEPS_BY_TOOL.draft_reply!);
    expect(FLOW_STEPS_BY_TOOL.draft_reply).toBe(FLOW_RESERVE);
    expect(FLOW_STEPS_BY_TOOL.accept_draft).toBe(FLOW_STEPS_BY_TOOL.draft_reply);
    expect(FLOW_STEPS_BY_TOOL.propose_draft).toBe(1);
    for (const n of Object.values(FLOW_STEPS_BY_TOOL)) expect(n).toBeLessThanOrEqual(FLOW_RESERVE);
  });

  it('o pior caso de cada tool, contado de verdade, cabe nos passos dela', async () => {
    const base = happy();
    let listCalls = 0;
    // A marca nunca fica (a conferência remarca até desistir) e o type_draft falha sem digitar (a limpeza roda).
    const { client, seen } = await fakeBridge((m) =>
      m === 'mark_unread' ? ok({ name: 'Ana Exemplo', markedUnread: true })
        // A triagem com a lista filtrada maior que uma leitura: cada passagem avança e ela continua até o máximo de passagens.
        : m === 'list_chats' ? ok({ chats: [], total: 3000, scanned: 90, stop: 'time', filtered: true, nextIndex: 90 * ++listCalls })
        : m === 'type_draft' ? { body: { ok: false, error: { code: 'COMPOSER_NOT_FOUND', message: 'x' } } }
          : base(m));
    const tools = (createMcpServer(client) as any)._registeredTools;
    const worst: [string, object][] = [
      ['read_messages', { chat: 'Ana Exemplo', allow_unread: true }],
      ['open_chat', { chat: 'Ana Exemplo', allow_unread: true }],
      ['draft_reply', { chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }],
      ['draft_reply', { chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1', keep_read: true }],
      ['list_chats', {}],
      ['triage_unread', {}],
      ['mark_unread', { chat: 'Ana Exemplo' }],
      ['propose_draft', { chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }],
    ];
    for (const [name, args] of worst) {
      const before = seen.length;
      remarkedChats.clear();
      await tools[name].handler(args, {});
      const calls = seen.slice(before);
      expect(new Set(calls.map((x) => x.call)).size, name).toBe(1);
      expect(calls.length, name).toBeLessThanOrEqual(flowSteps(name));
      if (name === 'read_messages') expect(calls).toHaveLength(FLOW_STEPS_BY_TOOL.read_messages!);
      if (name === 'draft_reply') {
        const back = (args as { keep_read?: boolean }).keep_read ? ['mark_read'] : Array<string>(4).fill('mark_unread');
        expect(calls.map((x) => x.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote', ...back]);
        if (back.length === 4) expect(calls).toHaveLength(FLOW_STEPS_BY_TOOL.draft_reply!);
      }
      if (name === 'propose_draft') expect(calls.map((x) => x.method)).toEqual(['propose_draft']);
      if (name === 'triage_unread') expect(calls.map((x) => x.method)).toEqual(['list_chats', 'list_chats', 'list_chats']);
    }
    // O aceite do painel: a bridge roda o mesmo runDraftFlow com X-Zap-Tool accept_draft e, com a conversa marcada, a mesma
    // remarcação; o pior caso também cabe (8 passos).
    const before = seen.length;
    const accept = client.forCall('accept_draft');
    const rpc = (m: string, p: unknown) => accept.rpc(m, p);
    const outcome = await runDraftFlow(rpc, { chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' });
    expect(outcome.opened).toBeDefined();
    await runRemarkFlow(rpc, { name: 'Ana Exemplo' }, { ...remarkTiming, sleep: async () => {} });
    const calls = seen.slice(before);
    expect(calls.map((x) => x.method)).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote', ...Array<string>(4).fill('mark_unread')]);
    expect(calls.every((x) => x.tool === 'accept_draft')).toBe(true);
    expect(new Set(calls.map((x) => x.call)).size).toBe(1);
    expect(calls.length).toBeLessThanOrEqual(flowSteps('accept_draft'));
  });
});

describe('download_audio no limite de ritmo (sessão 5.2)', () => {
  /** Dependências do download_audio com pastas de teste e relógio falso: nenhum arquivo aparece (o pior caso espera o prazo todo). */
  function audioDeps() {
    const root = mkdtempSync(join(tmpdir(), 'zap-mcp-rl-audio-'));
    mkdirSync(join(root, 'Downloads'));
    let t = 0;
    return () => ({
      configDir: join(root, 'config'),
      resolveDownloadsDir: async () => join(root, 'Downloads'),
      now: () => t,
      sleep: async (ms: number) => {
        t += ms;
      },
      waitMs: 2000,
      transcriber: createTranscriber({ env: { ZAP_TRANSCRIBE: 'off' } }),
    });
  }

  it('pior caso: open_chat + download_audio + a remarcação conferida = FLOW_STEPS_BY_TOOL.download_audio, mesmo id e X-Zap-Tool', async () => {
    const remark = 1 + remarkTiming.extraAttempts + 1;
    expect(2 + remark).toBe(FLOW_STEPS_BY_TOOL.download_audio);
    expect(FLOW_STEPS_BY_TOOL.download_audio).toBeLessThanOrEqual(FLOW_RESERVE);
    // A marca nunca fica (a conferência remarca até desistir) e o arquivo nunca aparece.
    const { client, seen } = await fakeBridge((m) =>
      m === 'mark_unread' ? ok({ name: 'Ana Exemplo', markedUnread: true })
        : m === 'download_audio' ? ok({ chat: 'Ana Exemplo', id: 'MSG1' })
          : happy()(m));
    const tools = (createMcpServer(client, { downloadAudioDeps: audioDeps() }) as any)._registeredTools;
    const r = await tools.download_audio.handler({ chat: 'Ana Exemplo', message_id: 'MSG1', allow_unread: true }, {});
    expect(textOf(r)).toContain('DOWNLOAD_NOT_FOUND');
    expect(seen.map((x) => x.method)).toEqual(['open_chat', 'download_audio', ...Array<string>(4).fill('mark_unread')]);
    expect(seen).toHaveLength(FLOW_STEPS_BY_TOOL.download_audio!);
    expect(seen.length).toBeLessThanOrEqual(flowSteps('download_audio'));
    expect(new Set(seen.map((x) => x.call)).size).toBe(1);
    expect(seen.every((x) => x.tool === 'download_audio')).toBe(true);
    // Com keep_read: o mark_read no lugar da remarcação.
    const before = seen.length;
    await tools.download_audio.handler({ chat: 'Ana Exemplo', message_id: 'MSG1', allow_unread: true, keep_read: true }, {});
    expect(seen.slice(before).map((x) => x.method)).toEqual(['open_chat', 'download_audio', 'mark_read']);
  });
});

describe('fim de chamada (sessão 2.5): o MCP avisa a bridge quando a tool termina', () => {
  it('draft_reply: um aviso só, depois dos RPCs, com o mesmo X-Zap-Call, o nome da tool e o token', async () => {
    const { client, seen, ends } = await fakeBridge(happy());
    const r = await tool(client, 'draft_reply').handler({ chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1' }, {});
    expect(r.isError).toBeUndefined();
    expect(ends).toEqual([{ call: seen[0]!.call, tool: 'draft_reply', auth: 'Bearer token-inventado' }]);
    expect(new Set(seen.map((s) => s.call))).toEqual(new Set([ends[0]!.call]));
    // Outra chamada, outro aviso com o id dela.
    await tool(client, 'list_chats').handler({}, {});
    expect(ends).toHaveLength(2);
    expect(ends[1]).toMatchObject({ call: seen.at(-1)!.call, tool: 'list_chats' });
    expect(ends[1]!.call).not.toBe(ends[0]!.call);
  });

  it('também quando a tool devolve erro (RATE_LIMITED) ou o handler lança', async () => {
    const { client, seen, ends } = await fakeBridge(() => limited());
    const r = await tool(client, 'open_chat').handler({ chat: 'Ana Exemplo' }, {});
    expect(r.isError).toBe(true);
    expect(ends).toEqual([{ call: seen[0]!.call, tool: 'open_chat', auth: 'Bearer token-inventado' }]);
    await expect(runToolCall(client, 'mark_unread', async (c) => {
      await c.rpc('mark_unread', { name: 'Ana Exemplo' });
      throw new Error('falha inventada');
    })).rejects.toThrow('falha inventada');
    expect(ends).toHaveLength(2);
    expect(ends[1]).toMatchObject({ call: seen[1]!.call, tool: 'mark_unread' });
  });

  it('sem RPC, nenhum aviso: bridge_status (só /health), token ausente, handler que falha antes de qualquer RPC', async () => {
    const { client, seen, ends } = await fakeBridge(happy());
    expect((await tool(client, 'bridge_status').handler({})).isError).toBeUndefined();
    const port = Number((client as any).opts.port);
    const noToken = new BridgeClient({ port, configDir: mkdtempSync(join(tmpdir(), 'zap-mcp-rl-vazio-')) });
    expect((await tool(noToken, 'ping').handler({})).isError).toBe(true);
    await expect(runToolCall(client, 'open_chat', async () => { throw new Error('antes do RPC'); })).rejects.toThrow('antes do RPC');
    expect(seen).toEqual([]);
    expect(ends).toEqual([]);
  });

  it('endCall: uma vez só; cliente sem chamada não manda; bridge fora do ar ou muda não lança nem passa do prazo', async () => {
    const { client, ends } = await fakeBridge(happy());
    const c = client.forCall('list_chats');
    await c.rpc('list_chats', {});
    await c.endCall();
    await c.endCall();
    expect(ends).toHaveLength(1);
    await client.rpc('list_chats', {});
    await client.endCall();
    expect(ends).toHaveLength(1);
    // Bridge fora do ar: o RPC falha, o aviso é engolido.
    const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-rl-'));
    writeFileSync(join(dir, 'token'), 'token-inventado\n');
    const down = new BridgeClient({ port: 1, configDir: dir }).forCall('open_chat');
    await expect(down.rpc('open_chat', { name: 'X' })).rejects.toThrow();
    await expect(down.endCall()).resolves.toBeUndefined();
    // Bridge que nunca responde ao aviso: endCall desiste no prazo.
    const asked: string[] = [];
    const mute = http.createServer((req) => {
      // Nunca responde a nada.
      asked.push(req.url ?? '');
    });
    await new Promise<void>((r) => mute.listen(0, '127.0.0.1', () => r()));
    closers.push(() => new Promise<void>((r) => { mute.closeAllConnections(); mute.close(() => r()); }));
    const mutePort = (mute.address() as { port: number }).port;
    const slow = new BridgeClient({ port: mutePort, configDir: dir, endTimeoutMs: 100, timeoutMs: 100 }).forCall('open_chat');
    await expect(slow.rpc('open_chat', { name: 'X' })).rejects.toThrow();
    const t0 = Date.now();
    await expect(slow.endCall()).resolves.toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(asked).toEqual(['/rpc', CALL_END_PATH]);
    expect(CALL_END_TIMEOUT_MS).toBe(2_000);
  });

  it('bridge de verdade: o aviso de uma tool sem RPC contado ou de id desconhecido é inofensivo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-rl-'));
    bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, rateLimit: { perMinute: 8, perHour: 600 } });
    const port = await bridge.listen();
    const client = new BridgeClient({ port, configDir: dir });
    // Sem extensão: o RPC volta EXTENSION_NOT_CONNECTED (não contado) e o aviso solta 0, sem erro.
    const r = await tool(client, 'list_chats').handler({}, {});
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('EXTENSION_NOT_CONNECTED');
  });
});
