import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CALL_END_PATH, SYNC_CONTACT_PARAM_DESCRIPTION, proposeDraftParamsSchema } from '@zap/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BridgeClient } from '../src/client';
import { createMcpServer } from '../src/server';
import {
  PROPOSE_KEPT_CONTACT_OFF_NOTE, PROPOSE_KEPT_NO_SYNC_NOTE, PROPOSE_NO_SYNC_NOTE, PROPOSE_OLD_EXTENSION_NOTE, PROPOSE_SAVE_CONTACT_NOTE, UNTRUSTED_CLOSE, UNTRUSTED_OPEN, proposeDraftHandler,
} from '../src/tools';

// Sessão 4.9 no MCP: o parâmetro sync_contact do propose_draft, o opt-out da sincronização com o celular do contato salvo (decisão do
// usuário de 2026-12-22: todo contato salvo sincroniza, salvo quando ele diz, para aquele contato, que não). Números da faixa reservada
// para ficção (Reino Unido +44 7700 900xxx) e nomes inventados.
const NUMBER = '+447700900123';
const NUMBER_INPUT = '+44 7700 900123';
const NAME = 'Fulano de Tal Dentista';
const DRAFT_ID = '3f2c9a1e-1b2c-4d5e-8f90-123456789abc';
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content[0]?.text ?? '';
type Seen = { method: string; params: any; tool: string | undefined };

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
});

async function fakeBridge(reply: (method: string, params: any) => { status?: number; body: unknown }) {
  const dir = mkdtempSync(join(tmpdir(), 'zap-mcp-save-contact-'));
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

const queued = () => ({ body: { ok: true, result: { id: DRAFT_ID, chat: NUMBER, queued: 1 } } });

function unwrap(raw: string) {
  const a = raw.indexOf(UNTRUSTED_OPEN);
  const b = raw.lastIndexOf(UNTRUSTED_CLOSE);
  return { before: raw.slice(0, a), inner: JSON.parse(raw.slice(a + UNTRUSTED_OPEN.length, b).trim()), after: raw.slice(b + UNTRUSTED_CLOSE.length) };
}

describe('propose_draft com sync_contact (sessão 4.9)', () => {
  it('sync_contact false com save_contact: manda syncContact false (passa no proposeDraftParamsSchema) e a nota do opt-out, fora do delimitador e sem o nome', async () => {
    const { client, seen } = await fakeBridge(() => queued());
    const r = await proposeDraftHandler(client, { chat: NUMBER_INPUT, text: 'Olá!', new_number: true, save_contact: NAME, sync_contact: false });
    expect(r.isError).toBeUndefined();
    expect(seen[0]!.params).toEqual({ chat: NUMBER, text: 'Olá!', newNumber: true, saveContact: NAME, syncContact: false });
    expect(proposeDraftParamsSchema.safeParse(seen[0]!.params).success).toBe(true);
    const { before, inner, after } = unwrap(textOf(r));
    expect(inner).toEqual({ id: DRAFT_ID, chat: NUMBER, queued: 1 });
    expect(before).toContain(PROPOSE_SAVE_CONTACT_NOTE);
    expect(before).toContain(PROPOSE_NO_SYNC_NOTE);
    expect(after).toBe('');
    expect(before).not.toContain(NAME);
    for (const s of ['não sincroniza com o celular', 'o cartão do painel diz isso']) {
      expect(PROPOSE_NO_SYNC_NOTE, s).toContain(s);
    }
  });

  it('sync_contact true vai explícito (tira o opt-out de um rascunho anterior, sessão 4.18); omitido, nada vai; nenhum dos dois tem a nota', async () => {
    const { client, seen } = await fakeBridge(() => queued());
    for (const sync_contact of [true, undefined]) {
      const r = await proposeDraftHandler(client, { chat: NUMBER_INPUT, text: 'Oi', new_number: true, save_contact: NAME, ...(sync_contact === undefined ? {} : { sync_contact }) });
      expect(unwrap(textOf(r)).before).not.toContain(PROPOSE_NO_SYNC_NOTE);
      expect(seen.at(-1)!.params).toEqual({ chat: NUMBER, text: 'Oi', newNumber: true, saveContact: NAME, ...(sync_contact ? { syncContact: true } : {}) });
      expect(proposeDraftParamsSchema.safeParse(seen.at(-1)!.params).success).toBe(true);
    }
    // As duas notas vão juntas com o opt-out: a do salvar não pode dizer que sincroniza sempre.
    expect(PROPOSE_SAVE_CONTACT_NOTE).toContain('sincroniza com o celular, se nenhuma nota abaixo disser que não');
  });

  it('sem sync_contact, com o opt-out do rascunho anterior (keptNoSync, sessão 4.18): a nota diz que não sincroniza e como voltar atrás, depois da do salvar', async () => {
    const result = { id: DRAFT_ID, chat: NUMBER, queued: 1, replaced: true, keptNoSync: true };
    const { client, seen } = await fakeBridge(() => ({ body: { ok: true, result } }));
    const { before, inner } = unwrap(textOf(await proposeDraftHandler(client, { chat: NUMBER_INPUT, text: 'Texto corrigido.', new_number: true, save_contact: NAME })));
    expect(seen[0]!.params).toEqual({ chat: NUMBER, text: 'Texto corrigido.', newNumber: true, saveContact: NAME });
    expect(inner).toEqual(result);
    expect(before.indexOf(PROPOSE_SAVE_CONTACT_NOTE)).toBeGreaterThan(-1);
    expect(before.indexOf(PROPOSE_KEPT_NO_SYNC_NOTE)).toBeGreaterThan(before.indexOf(PROPOSE_SAVE_CONTACT_NOTE));
    expect(before).not.toContain(PROPOSE_NO_SYNC_NOTE);
    expect(before).not.toContain(NAME);
    for (const s of ['não sincroniza com o celular', 'sync_contact: true']) expect(PROPOSE_KEPT_NO_SYNC_NOTE).toContain(s);
  });

  it('uma extensão anterior recusa o true: propõe de novo sem ele (ela nunca herda o opt-out), sem perder a origem dos dados', async () => {
    const args = { chat: NUMBER_INPUT, text: 'pix fulano@exemplo.com', new_number: true, save_contact: NAME, sync_contact: true };
    const params = { chat: NUMBER, text: args.text, newNumber: true, saveContact: NAME };
    const dataOrigins = { checked: false as const };
    // Só o true é novo para ela (4.17), ou os dois campos são (antes da 4.17).
    for (const refused of [['syncContact'], ['syncContact', 'dataOrigins']]) {
      const { client, seen } = await fakeBridge((_m, p) =>
        refused.some((k) => (k === 'syncContact' ? p[k] === true : k in p)) ? { body: { ok: false, error: { code: 'BAD_REQUEST', message: 'x' } } } : queued());
      const r = await proposeDraftHandler(client, args, undefined, async () => dataOrigins);
      expect(r.isError).toBeUndefined();
      expect(seen.map((s) => s.params)).toEqual([
        { ...params, syncContact: true, dataOrigins }, { ...params, dataOrigins }, ...(refused.length > 1 ? [params] : []),
      ]);
      expect(textOf(r).includes(PROPOSE_OLD_EXTENSION_NOTE)).toBe(refused.length > 1);
    }
    // Recusado por outro motivo: para, com o erro.
    const { client, seen } = await fakeBridge(() => ({ body: { ok: false, error: { code: 'BAD_REQUEST', message: 'x' } } }));
    expect((await proposeDraftHandler(client, args)).isError).toBe(true);
    expect(seen).toHaveLength(2);
  });

  it('sync_contact sem save_contact: BAD_REQUEST sem RPC e sem repetir nome nem número', async () => {
    const { client, seen } = await fakeBridge(() => queued());
    for (const args of [
      { chat: NUMBER_INPUT, text: 'segredo', new_number: true, sync_contact: false },
      { chat: NUMBER_INPUT, text: 'segredo', new_number: true, sync_contact: true },
      { chat: 'Ana Exemplo', text: 'segredo', sync_contact: false },
      { chat: 'Ana Exemplo', text: 'segredo', new_chat: true, sync_contact: false },
    ]) {
      const r = await proposeDraftHandler(client, args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
      const t = textOf(r);
      expect(t.startsWith('BAD_REQUEST: sync_contact só vale com save_contact')).toBe(true);
      expect(t).toContain('Nada foi posto na fila.');
      expect(t).not.toMatch(/segredo|Ana Exemplo|7700/);
    }
    expect(seen).toEqual([]);
  });

  it('mantida desmarcada (keptContactOff) com o opt-out: o aviso da 4.7 e a nota do opt-out', async () => {
    const { client } = await fakeBridge(() => ({ body: { ok: true, result: { id: DRAFT_ID, chat: NUMBER, queued: 1, replaced: true, keptContactOff: true } } }));
    const { before } = unwrap(textOf(await proposeDraftHandler(client, { chat: NUMBER_INPUT, text: 'Oi', new_number: true, save_contact: NAME, sync_contact: false })));
    expect(before).toContain(PROPOSE_KEPT_CONTACT_OFF_NOTE);
    expect(before).toContain(PROPOSE_NO_SYNC_NOTE);
    expect(before).not.toContain(PROPOSE_SAVE_CONTACT_NOTE);
  });

  it('o parâmetro diz o padrão e o opt-out', async () => {
    const { client } = await fakeBridge(() => queued());
    const tool = (createMcpServer(client) as any)._registeredTools['propose_draft'];
    expect(tool.inputSchema.shape.sync_contact.description).toBe(SYNC_CONTACT_PARAM_DESCRIPTION);
    expect(SYNC_CONTACT_PARAM_DESCRIPTION).toMatch(/sincroniza com o celular \(o padrão\); false só quando o usuário disse, na conversa com você, para não sincronizar este contato/);
  });
});
