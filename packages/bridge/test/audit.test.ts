import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditLog, auditOutcome, buildAuditEntry } from '../src/audit';
import type { Bridge } from '../src/index';
import { countingExtension, rpc, startBridge } from './helpers';

let bridge: Bridge | undefined;
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
});

const body = (method: string, params?: unknown) => JSON.stringify({ method, ...(params === undefined ? {} : { params }) });
const T0 = Date.UTC(2026, 0, 2, 3, 4, 5);

/** Bridge com relógio controlado (cada leitura avança 7 ms) e o log de auditoria no diretório de teste. */
async function audited(opts: { perMinute?: number; auditMaxBytes?: number; auditPath?: string } = {}) {
  let t = T0;
  const logs: string[] = [];
  const s = await startBridge({
    rateLimit: { perMinute: opts.perMinute ?? 60, perHour: 600 },
    clock: () => (t += 7),
    logger: (m) => logs.push(m),
    ...(opts.auditMaxBytes === undefined ? {} : { auditMaxBytes: opts.auditMaxBytes }),
    ...(opts.auditPath === undefined ? {} : { auditPath: opts.auditPath }),
  });
  bridge = s.bridge;
  const lines = () => (existsSync(s.bridge.auditPath) ? readFileSync(s.bridge.auditPath, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { ...s, logs, lines };
}

const MSG_ID = 'true_5511999990000@c.us_3EB0AAAA0000INVENTADO';
const SECRETS = [
  'texto-secreto-do-rascunho', 'mensagem-secreta-xyz', 'previa-secreta-abc', 'Autor Inventado Secreto', 'citacao-secreta-qwe',
  'Autor Citado Secreto', MSG_ID, 'MSGBEFORE0001', 'MSGQUOTE0002', 'MSGPROBE0003', 'mensagem-de-erro-secreta', '5511999990000',
];

/** Extensão simulada que devolve resultados cheios de conteúdo (todo inventado). */
function contentReply(m: { method: string }): object {
  switch (m.method) {
    case 'list_chats':
      return { ok: true, result: { chats: [{ name: 'Ana Exemplo', time: '10:00', preview: 'previa-secreta-abc', sender: 'Autor Inventado Secreto' }], total: 1, scanned: 1, stop: 'end' } };
    case 'read_messages':
      return {
        ok: true,
        result: {
          chat: 'Grupo Inventado',
          messages: [{ id: MSG_ID, author: 'Autor Inventado Secreto', text: 'mensagem-secreta-xyz', quoted: { text: 'citacao-secreta-qwe' } }],
          stop: 'limit', notAtBottom: true, unreadBelow: 3,
        },
      };
    case 'quote_message':
      return { ok: true, result: { chat: 'Ana Exemplo', id: 'MSGQUOTE0002', quoting: { id: 'MSGQUOTE0002', text: 'citacao-secreta-qwe', author: 'Autor Citado Secreto' } } };
    case 'type_draft':
      return {
        ok: true,
        result: {
          chat: 'Ana Exemplo', typed: 25, lines: 1, bursts: 3, verified: true, durationMs: 4000,
          quoting: { id: 'MSGQUOTE0002', text: 'citacao-secreta-qwe', author: 'Autor Citado Secreto' },
        },
      };
    case 'menu_probe':
      return { ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: 'mensagem-de-erro-secreta ' + MSG_ID } };
    default:
      return { ok: true, result: {} };
  }
}

describe('log de auditoria', () => {
  it('sucesso: uma linha com t, tool, call, method, flow, chat, index, result, ms e o outcome permitido', async () => {
    const s = await audited();
    await countingExtension(s.port, s.bridge.token, () => ({ ok: true, result: { name: 'Ana Exemplo', opened: true, wasUnread: true, tabHidden: false } }));
    const call = '3f2c9a1e-1b2c-4d5e-8f90-123456789abc';
    const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Call': call, 'X-Zap-Tool': 'open_chat' }, body('open_chat', { name: 'Ana Exemplo', index: 4, allowUnread: true }));
    expect(r.status).toBe(200);
    await rpc(s.port, s.bridge.token, { 'X-Zap-Call': call, 'X-Zap-Tool': 'open_chat' }, body('mark_unread', { name: 'Ana Exemplo', index: 4 }));
    const [first, second] = s.lines();
    expect(first).toEqual({
      t: new Date(T0 + 7).toISOString(), tool: 'open_chat', call, method: 'open_chat', flow: 'start', chat: 'Ana Exemplo', index: 4,
      // O relógio avança 7 ms por leitura: começo, limite de ritmo e fim.
      result: 'ok', ms: 14, outcome: { opened: true, wasUnread: true, tabHidden: false },
    });
    expect(second).toMatchObject({ method: 'mark_unread', flow: 'continuation', call, chat: 'Ana Exemplo', index: 4 });
  });

  it('erro da extensão: só o código, nunca a mensagem; sem headers, sem tool nem call', async () => {
    const s = await audited();
    await countingExtension(s.port, s.bridge.token, () => ({ ok: false, error: { code: 'CHAT_NOT_FOUND', message: 'mensagem-de-erro-secreta' } }));
    await rpc(s.port, s.bridge.token, {}, body('open_chat', { name: 'Ana Exemplo' }));
    const [line] = s.lines();
    expect(line).toMatchObject({ method: 'open_chat', flow: 'start', chat: 'Ana Exemplo', result: 'CHAT_NOT_FOUND' });
    expect(line).not.toHaveProperty('tool');
    expect(line).not.toHaveProperty('call');
    expect(line).not.toHaveProperty('outcome');
    expect(readFileSync(s.bridge.auditPath, 'utf8')).not.toContain('mensagem-de-erro-secreta');
  });

  it('recusas também entram: RATE_LIMITED (com flow), BAD_REQUEST de header e de corpo, EXTENSION_NOT_CONNECTED', async () => {
    const s = await audited({ perMinute: 8 });
    await rpc(s.port, s.bridge.token, { 'X-Zap-Tool': 'list_chats' }, body('list_chats'));
    await countingExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    await rpc(s.port, s.bridge.token, { 'X-Zap-Call': 'outra', 'X-Zap-Tool': 'draft_reply' }, body('read_messages'));
    await rpc(s.port, s.bridge.token, { 'X-Zap-Call': 'com espaço', 'X-Zap-Tool': 'draft_reply' }, body('type_draft', { chat: 'Ana Exemplo', text: 'texto-secreto-do-rascunho' }));
    await rpc(s.port, s.bridge.token, {}, '{"params":{}}');
    await rpc(s.port, s.bridge.token, {}, 'não é json');
    await rpc(s.port, s.bridge.token, {}, body('ping'));
    await rpc(s.port, s.bridge.token, {}, body('metodo_inventado'));
    const lines = s.lines();
    expect(lines.map((l) => [l.method, l.result, l.flow ?? null])).toEqual([
      ['list_chats', 'EXTENSION_NOT_CONNECTED', null],
      ['list_chats', 'ok', 'start'],
      ['read_messages', 'RATE_LIMITED', 'start'],
      ['type_draft', 'BAD_REQUEST', null],
      ['desconhecido', 'BAD_REQUEST', null],
      ['desconhecido', 'BAD_REQUEST', null],
      ['ping', 'ok', null],
      ['desconhecido', 'RATE_LIMITED', 'start'],
    ]);
    expect(lines[0]).toMatchObject({ tool: 'list_chats' });
    expect(lines[2]).toMatchObject({ tool: 'draft_reply', call: 'outra' });
    // Header inválido: o valor inválido não vai para o log; o válido vai.
    expect(lines[3]).toMatchObject({ tool: 'draft_reply', chat: 'Ana Exemplo' });
    expect(lines[3]).not.toHaveProperty('call');
    expect(readFileSync(s.bridge.auditPath, 'utf8')).not.toContain('texto-secreto-do-rascunho');
  });

  it('limpezas entram como continuação, mesmo com a janela cheia', async () => {
    const s = await audited({ perMinute: 8 });
    await countingExtension(s.port, s.bridge.token);
    for (let i = 0; i < 9; i++) await rpc(s.port, s.bridge.token, {}, body('clear_draft', { chat: 'Ana Exemplo', text: 'texto-secreto-do-rascunho' }));
    await rpc(s.port, s.bridge.token, { 'X-Zap-Call': 'limpeza', 'X-Zap-Tool': 'draft_reply' }, body('cancel_quote', { chat: 'Ana Exemplo' }));
    const lines = s.lines();
    expect(lines).toHaveLength(10);
    for (const l of lines) expect(l).toMatchObject({ result: 'ok', flow: 'continuation', chat: 'Ana Exemplo' });
    expect(lines[9]).toMatchObject({ method: 'cancel_quote', call: 'limpeza', tool: 'draft_reply' });
    expect(readFileSync(s.bridge.auditPath, 'utf8')).not.toContain('texto-secreto-do-rascunho');
  });

  it('token errado não entra (não passou do token)', async () => {
    const s = await audited();
    await rpc(s.port, 'token-errado', {}, body('list_chats'));
    expect(s.lines()).toEqual([]);
  });

  it('chat do resultado quando os params não têm (read_messages sem chat, open_self_chat)', async () => {
    const s = await audited();
    await countingExtension(s.port, s.bridge.token, (m) =>
      m.method === 'open_self_chat' ? { ok: true, result: { name: 'Eu Inventado (você)', opened: true } } : contentReply(m));
    await rpc(s.port, s.bridge.token, {}, body('read_messages', { limit: 5 }));
    await rpc(s.port, s.bridge.token, {}, body('open_self_chat', {}));
    const [read, self] = s.lines();
    expect(read).toMatchObject({ method: 'read_messages', chat: 'Grupo Inventado', outcome: { stop: 'limit', notAtBottom: true, unreadBelow: 3, count: 1 } });
    expect(self).toMatchObject({ method: 'open_self_chat', chat: 'Eu Inventado (você)', outcome: { opened: true } });
  });

  it('nenhum conteúdo vaza: textos, prévias, mensagens, autores, citações, ids de mensagem, before, messageId, erro, token', async () => {
    const s = await audited();
    await countingExtension(s.port, s.bridge.token, contentReply);
    const tok = s.bridge.token;
    await rpc(s.port, tok, {}, body('list_chats', { limit: 5 }));
    await rpc(s.port, tok, {}, body('read_messages', { before: 'MSGBEFORE0001', limit: 10 }));
    await rpc(s.port, tok, {}, body('quote_message', { chat: 'Ana Exemplo', id: 'MSGQUOTE0002' }));
    await rpc(s.port, tok, {}, body('type_draft', { chat: 'Ana Exemplo', text: 'texto-secreto-do-rascunho', quote: 'MSGQUOTE0002' }));
    await rpc(s.port, tok, {}, body('cancel_quote', { chat: 'Ana Exemplo', id: 'MSGQUOTE0002', quoting: { text: 'citacao-secreta-qwe', author: 'Autor Citado Secreto' } }));
    await rpc(s.port, tok, {}, body('menu_probe', { target: 'message', chat: 'Ana Exemplo', messageId: 'MSGPROBE0003' }));
    await rpc(s.port, tok, {}, body('clear_draft', { chat: 'Ana Exemplo', text: 'texto-secreto-do-rascunho' }));
    const raw = readFileSync(s.bridge.auditPath, 'utf8');
    for (const secret of [...SECRETS, tok]) expect(raw, secret).not.toContain(secret);
    const lines = s.lines();
    expect(lines).toHaveLength(7);
    expect(lines[0]).toMatchObject({ method: 'list_chats', outcome: { stop: 'end', count: 1 } });
    expect(lines[0]).not.toHaveProperty('chat');
    expect(lines[2]).toMatchObject({ method: 'quote_message', chat: 'Ana Exemplo', outcome: { quoting: true } });
    expect(lines[3]).toMatchObject({ method: 'type_draft', outcome: { typed: 25, lines: 1, verified: true, quoting: true } });
    expect(lines[5]).toMatchObject({ method: 'menu_probe', result: 'MESSAGE_NOT_FOUND' });
    // Só as chaves permitidas, em todas as linhas.
    const allowed = new Set(['t', 'tool', 'call', 'method', 'flow', 'chat', 'index', 'result', 'ms', 'outcome']);
    for (const l of lines) for (const k of Object.keys(l)) expect(allowed.has(k), k).toBe(true);
  });

  it('download_audio (sessão 5.2): método e conversa entram; o id da mensagem e o que não está na lista fechada, nunca', async () => {
    const s = await audited();
    await countingExtension(s.port, s.bridge.token, () => ({
      ok: true,
      result: {
        chat: 'Ana Exemplo', id: MSG_ID, fromMe: false, duration: '0:47', via: 'contextmenu', menuLeftOpen: true, playStateChanged: true, tabHidden: false,
      },
    }));
    const call = '3f2c9a1e-1b2c-4d5e-8f90-123456789abd';
    const r = await rpc(s.port, s.bridge.token, { 'X-Zap-Call': call, 'X-Zap-Tool': 'download_audio' },
      body('download_audio', { chat: 'Ana Exemplo', id: MSG_ID, allowUnread: true }));
    expect(r.status).toBe(200);
    expect(r.json.ok).toBe(true);
    const [line] = s.lines();
    expect(line).toEqual({
      t: new Date(T0 + 7).toISOString(), tool: 'download_audio', call, method: 'download_audio', flow: 'start', chat: 'Ana Exemplo',
      result: 'ok', ms: 14, outcome: { tabHidden: false },
    });
    const raw = readFileSync(s.bridge.auditPath, 'utf8');
    for (const secret of [MSG_ID, '0:47', 'contextmenu', 'menuLeftOpen', 'playStateChanged', 'fromMe', 'allowUnread']) expect(raw, secret).not.toContain(secret);
    // Um erro do download: só o código.
    await bridge!.close();
    const e = await audited();
    await countingExtension(e.port, e.bridge.token, () => ({ ok: false, error: { code: 'NOT_A_VOICE_MESSAGE', message: 'mensagem-de-erro-secreta ' + MSG_ID } }));
    await rpc(e.port, e.bridge.token, {}, body('download_audio', { chat: 'Ana Exemplo', id: MSG_ID, allowUnread: false }));
    expect(e.lines()).toEqual([expect.objectContaining({ method: 'download_audio', chat: 'Ana Exemplo', result: 'NOT_A_VOICE_MESSAGE' })]);
    const raw2 = readFileSync(e.bridge.auditPath, 'utf8');
    expect(raw2).not.toContain(MSG_ID);
    expect(raw2).not.toContain('mensagem-de-erro-secreta');
  });

  it('arquivo em <configDir>/audit.log com modo 600', async () => {
    const s = await audited();
    expect(s.bridge.auditPath).toBe(join(s.dir, 'audit.log'));
    await countingExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect(statSync(s.bridge.auditPath).mode & 0o777).toBe(0o600);
  });

  it('um arquivo que já existia com outro modo volta a 600 na primeira escrita', async () => {
    const s = await audited();
    writeFileSync(s.bridge.auditPath, '', { mode: 0o644 });
    await countingExtension(s.port, s.bridge.token);
    await rpc(s.port, s.bridge.token, {}, body('list_chats'));
    expect(statSync(s.bridge.auditPath).mode & 0o777).toBe(0o600);
  });

  it('rotação: antes de passar do tamanho, audit.log vira audit.log.1 (o .1 antigo é substituído), ambos 600', async () => {
    const s = await audited({ auditMaxBytes: 600 });
    await countingExtension(s.port, s.bridge.token);
    for (let i = 0; i < 12; i++) await rpc(s.port, s.bridge.token, {}, body('open_chat', { name: 'Conversa ' + i }));
    const p = s.bridge.auditPath;
    expect(statSync(p).size).toBeLessThanOrEqual(600);
    expect(statSync(p + '.1').size).toBeLessThanOrEqual(600);
    expect(statSync(p + '.1').mode & 0o777).toBe(0o600);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(existsSync(p + '.2')).toBe(false);
    // A última conversa está no arquivo atual; as do meio foram perdidas com o .1 substituído.
    const current = s.lines();
    expect(current.at(-1)).toMatchObject({ chat: 'Conversa 11' });
    const old = readFileSync(p + '.1', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(old.at(-1).chat).toBe('Conversa ' + (11 - current.length));
    expect(old.some((l) => l.chat === 'Conversa 0')).toBe(false);
  });

  it('falha ao escrever (um diretório no lugar do arquivo): o pedido segue normal e o logger avisa uma vez, sem conteúdo', async () => {
    const s0 = await audited();
    const dirAsFile = join(s0.dir, 'audit-dir');
    mkdirSync(dirAsFile);
    await bridge!.close();
    const s = await audited({ auditPath: dirAsFile });
    await countingExtension(s.port, s.bridge.token);
    for (let i = 0; i < 3; i++) {
      const r = await rpc(s.port, s.bridge.token, {}, body('open_chat', { name: 'Ana Exemplo' }));
      expect(r.status).toBe(200);
      expect(r.json.ok).toBe(true);
    }
    const auditLogs = s.logs.filter((l) => l.startsWith('log de auditoria'));
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0]).toMatch(/^log de auditoria: falha na escrita \(EISDIR\)/);
    expect(auditLogs[0]).not.toContain('Ana');
  });
});

describe('auditOutcome e buildAuditEntry (puros)', () => {
  it('só as chaves da lista, com o tipo certo; stop só se conhecido; quoting vira booleano', () => {
    expect(auditOutcome({
      opened: 'sim', wasUnread: true, typed: '9', lines: 2, unreadBelow: Number.NaN, stop: 'inventado', quoting: false,
      chats: 'x', messages: [1, 2, 3], name: 'Ana Exemplo', text: 'conteúdo', cancelled: false, cleared: true,
    })).toEqual({ wasUnread: true, lines: 2, quoting: false, count: 3, cancelled: false, cleared: true });
    expect(auditOutcome({ stop: 'top', quoting: { id: 'MSGQUOTE0002', text: 'citacao' } })).toEqual({ stop: 'top', quoting: true });
    expect(auditOutcome({})).toBeUndefined();
    // mark_unread / mark_read sem confirmação (aba em segundo plano): o confirmed entra; a nota (texto livre) nunca.
    expect(auditOutcome({ name: 'Ana Exemplo', markedUnread: true, tabHidden: true, confirmed: false, note: 'nota' }))
      .toEqual({ markedUnread: true, tabHidden: true, confirmed: false });
    expect(auditOutcome({ name: 'Ana Exemplo', read: true, confirmed: false, windowUnfocused: true, note: 'nota' }))
      .toEqual({ read: true, confirmed: false, windowUnfocused: true });
    expect(auditOutcome('texto')).toBeUndefined();
    expect(auditOutcome([1])).toBeUndefined();
  });

  it('result: só códigos no formato dos do ErrorCode; outra coisa vira desconhecido', () => {
    const code = (c: string) => buildAuditEntry({ startedAt: T0, endedAt: T0, method: 'open_chat', response: { ok: false, error: { code: c, message: 'x' } } }).result;
    expect(code('CHAT_NOT_FOUND')).toBe('CHAT_NOT_FOUND');
    expect(code('A'.repeat(64))).toBe('A'.repeat(64));
    for (const bad of ['', 'A'.repeat(65), 'chat_not_found', 'CODE-1', 'CODE 1', 'Ana Exemplo', 'CÓDIGO', '5511999990000']) {
      expect(code(bad), bad).toBe('desconhecido');
    }
  });

  it('chat cortado em 200; index só inteiro; método desconhecido; código de erro, nunca a mensagem', () => {
    const e = buildAuditEntry({
      startedAt: T0, endedAt: T0 + 1234, method: 'xyz', params: { chat: 'a'.repeat(300), index: 1.5 },
      response: { ok: false, error: { code: 'TIMEOUT', message: 'mensagem-de-erro-secreta' } },
    });
    expect(e).toEqual({ t: new Date(T0).toISOString(), method: 'desconhecido', chat: 'a'.repeat(200), result: 'TIMEOUT', ms: 1234 });
  });

  it('AuditLog direto: escreve uma linha por registro', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zap-audit-'));
    try {
      const log = new AuditLog(join(dir, 'audit.log'));
      log.record({ startedAt: T0, endedAt: T0, method: 'ping', response: { ok: true, result: { pong: true } } });
      log.record({ startedAt: T0, endedAt: T0, method: 'ping', response: { ok: true, result: { pong: true } } });
      expect(readFileSync(join(dir, 'audit.log'), 'utf8').trim().split('\n')).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
