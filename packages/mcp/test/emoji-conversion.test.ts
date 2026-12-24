import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CALL_END_PATH, EMOJI_CONVERSION_PARAM_DESCRIPTION, proposeDraftParamsSchema } from '@zap/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BridgeClient } from '../src/client';
import { createMcpServer } from '../src/server';
import { DRAFT_EMOJI_NOTE, DRAFT_OLD_EXTENSION_NOTE, PROPOSE_EMOJI_NOTE, UNTRUSTED_CLOSE, UNTRUSTED_OPEN, draftReplyHandler, proposeDraftHandler } from '../src/tools';

// Sessão 2.7 no MCP: emoji_conversion no draft_reply e no propose_draft. O padrão é o texto literal. Nomes inventados.
const DRAFT_ID = '3f2c9a1e-1b2c-4d5e-8f90-123456789abc';
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content[0]?.text ?? '';
type Seen = { method: string; params: any; tool: string | undefined };

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

async function fakeBridge(reply: (method: string, params: any) => { status?: number; body: unknown }) {
  const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-emoji-'));
  writeFileSync(join(dir, 'token'), 'token-inventado\n');
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (req.url === CALL_END_PATH) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { released: 0 } }));
        return;
      }
      const { method, params } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const tool = req.headers['x-zap-tool'];
      seen.push({ method, params, tool: typeof tool === 'string' ? tool : undefined });
      const out = reply(method, params);
      res.writeHead(out.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  closers.push(() => new Promise<void>((r) => server.close(() => r())));
  return { client: new BridgeClient({ port, configDir: dir }), seen };
}

function unwrap(raw: string) {
  const a = raw.indexOf(UNTRUSTED_OPEN);
  const b = raw.lastIndexOf(UNTRUSTED_CLOSE);
  return { before: raw.slice(0, a), inner: JSON.parse(raw.slice(a + UNTRUSTED_OPEN.length, b).trim()), after: raw.slice(b + UNTRUSTED_CLOSE.length) };
}

const typed = { chat: 'Ana Exemplo', typed: 12, lines: 1, bursts: 12, verified: true, durationMs: 2400, quoting: false };
const reply = (over: object = {}) => (method: string) =>
  method === 'open_chat' ? { body: { ok: true, result: { name: 'Ana Exemplo', opened: true } } }
    : method === 'type_draft' ? { body: { ok: true, result: { ...typed, ...over } } }
      : { body: { ok: true, result: { id: DRAFT_ID, chat: 'Ana Exemplo', queued: 1 } } };

describe('propose_draft com emoji_conversion', () => {
  it('só true viaja (emojiConversion), com a nota; false ou ausente é literal, sem nada no RPC', async () => {
    const { client, seen } = await fakeBridge(reply());
    const notes = [];
    for (const mode of [{ emoji_conversion: true }, { emoji_conversion: false }, {}]) {
      notes.push(unwrap(textOf((await proposeDraftHandler(client, { chat: 'Ana Exemplo', text: 'Oi :)', ...mode })) as any)).before);
    }
    expect(seen.map((s) => s.params)).toEqual([
      { chat: 'Ana Exemplo', text: 'Oi :)', emojiConversion: true }, { chat: 'Ana Exemplo', text: 'Oi :)' }, { chat: 'Ana Exemplo', text: 'Oi :)' },
    ]);
    for (const s of seen) expect(proposeDraftParamsSchema.safeParse(s.params).success).toBe(true);
    expect(notes.map((n) => n.includes(PROPOSE_EMOJI_NOTE))).toEqual([true, false, false]);
  });
});

describe('draft_reply com emoji_conversion', () => {
  const run = async (args: { text: string; emoji_conversion?: boolean }, result: object) => {
    const { client, seen } = await fakeBridge(reply(result));
    const { before, inner } = unwrap(textOf((await draftReplyHandler(client, { chat: 'Ana Exemplo', ...args })) as any));
    return { before, inner, params: seen.find((s) => s.method === 'type_draft')!.params };
  };

  it('true vai ao type_draft e a nota diz que a troca fica; sem ele, literal e sem nota', async () => {
    const on = await run({ text: 'Oi :)', emoji_conversion: true }, {});
    expect(on.params).toEqual({ chat: 'Ana Exemplo', text: 'Oi :)', emojiConversion: true });
    expect(on.before).toContain(DRAFT_EMOJI_NOTE);
    const off = await run({ text: 'Oi :)' }, { swapsReverted: 1 });
    expect(off.params).toEqual({ chat: 'Ana Exemplo', text: 'Oi :)' });
    for (const n of [DRAFT_EMOJI_NOTE, DRAFT_OLD_EXTENSION_NOTE]) expect(off.before).not.toContain(n);
    expect(off.inner).not.toHaveProperty('swapsReverted');
  });

  it('literal numa extensão anterior (sem swapsReverted): aviso para conferir a caixa, só quando o texto tem emoticon', async () => {
    expect((await run({ text: 'Oi :)' }, {})).before).toContain(DRAFT_OLD_EXTENSION_NOTE);
    expect((await run({ text: 'Oi, tudo bem?' }, {})).before).not.toContain(DRAFT_OLD_EXTENSION_NOTE);
  });
});

describe('as descrições das tools', () => {
  it('as duas têm emoji_conversion (booleano, opcional) com o padrão literal', () => {
    const { client } = { client: new BridgeClient({ port: 1, configDir: tmpdir() }) };
    const tools = (createMcpServer(client) as any)._registeredTools;
    for (const name of ['draft_reply', 'propose_draft']) {
      const schema = tools[name].inputSchema;
      expect(schema.shape.emoji_conversion.description, name).toBe(EMOJI_CONVERSION_PARAM_DESCRIPTION);
      expect(EMOJI_CONVERSION_PARAM_DESCRIPTION).toMatch(/^Padrão false: emoticons .* saem como texto/);
      expect(schema.safeParse({ chat: 'Ana', text: 'Oi', emoji_conversion: 'sim' }).success, name).toBe(false);
    }
  });
});
