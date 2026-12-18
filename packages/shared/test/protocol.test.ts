import { describe, expect, it } from 'vitest';
import {
  CLOSE_AUTH_FAILED, DEFAULT_PORT, EXTENSION_ID, PROTOCOL_VERSION, WS_PATH,
  domNodeSchema, domProbeParamsSchema, domProbeResultSchema, parseBridgeMessage, parseExtensionMessage,
  listChatsParamsSchema, listChatsResultSchema, listChatsToolInputSchema, pingResultSchema, rpcRequestSchema,
  ErrorCode, Method, openChatParamsSchema, openChatResultSchema, openChatToolInputSchema, readMessagesParamsSchema, readMessagesResultSchema,
  readMessagesToolInputSchema,
} from '../src/index';

describe('constantes', () => {
  it('têm os valores decididos', () => {
    expect(DEFAULT_PORT).toBe(47821);
    expect(WS_PATH).toBe('/ext');
    expect(CLOSE_AUTH_FAILED).toBe(4001);
    expect(EXTENSION_ID).toMatch(/^[a-p]{32}$/);
  });
});

describe('mensagens da extensão', () => {
  it('aceita auth, keepalive e response', () => {
    expect(parseExtensionMessage(JSON.stringify({ type: 'auth', token: 't', version: PROTOCOL_VERSION })).success).toBe(true);
    expect(parseExtensionMessage({ type: 'keepalive' }).success).toBe(true);
    expect(parseExtensionMessage({ type: 'response', id: '1', ok: true, result: { a: 1 } }).success).toBe(true);
    expect(parseExtensionMessage({ type: 'response', id: '1', ok: false, error: { code: 'X', message: 'm' } }).success).toBe(true);
  });
  it('recusa mensagens inválidas', () => {
    expect(parseExtensionMessage('{nope').success).toBe(false);
    expect(parseExtensionMessage({ type: 'auth', version: '1' }).success).toBe(false);
    expect(parseExtensionMessage({ type: 'auth', token: '', version: '1' }).success).toBe(false);
    expect(parseExtensionMessage({ type: 'response', id: '1', ok: false }).success).toBe(false);
    expect(parseExtensionMessage({ type: 'response', ok: true }).success).toBe(false);
    expect(parseExtensionMessage({ type: 'request', id: '1', method: 'ping' }).success).toBe(false);
    expect(parseExtensionMessage(42).success).toBe(false);
    expect(parseExtensionMessage(null).success).toBe(false);
  });
  it('o erro de parse não vaza o conteúdo', () => {
    const r = parseExtensionMessage({ type: 'auth', token: 123, version: '1' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).not.toContain('123');
  });
});

describe('mensagens da bridge', () => {
  it('aceita auth_ok e request', () => {
    expect(parseBridgeMessage({ type: 'auth_ok' }).success).toBe(true);
    expect(parseBridgeMessage({ type: 'request', id: 'a', method: 'ping' }).success).toBe(true);
    expect(parseBridgeMessage({ type: 'request', id: 'a', method: 'ping', params: { x: 1 } }).success).toBe(true);
  });
  it('recusa request sem id ou método', () => {
    expect(parseBridgeMessage({ type: 'request', method: 'ping' }).success).toBe(false);
    expect(parseBridgeMessage({ type: 'request', id: 'a' }).success).toBe(false);
    expect(parseBridgeMessage({ type: 'keepalive' }).success).toBe(false);
  });
});

describe('ping e rpc', () => {
  it('valida o resultado do ping', () => {
    expect(pingResultSchema.safeParse({ pong: true, whatsappReady: false, ts: 1 }).success).toBe(true);
    expect(pingResultSchema.safeParse({ pong: false, whatsappReady: false, ts: 1 }).success).toBe(false);
    expect(pingResultSchema.safeParse({ pong: true, ts: 1 }).success).toBe(false);
  });
  it('valida o corpo do /rpc', () => {
    expect(rpcRequestSchema.safeParse({ method: 'ping' }).success).toBe(true);
    expect(rpcRequestSchema.safeParse({ method: '' }).success).toBe(false);
    expect(rpcRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('dom_probe', () => {
  it('aplica os padrões', () => {
    expect(domProbeParamsSchema.parse({})).toEqual({ root: 'app', maxDepth: 40, maxNodes: 4000, collapseRepeats: true });
  });
  it('aceita valores dentro dos limites', () => {
    expect(domProbeParamsSchema.parse({ root: 'footer', maxDepth: 80, maxNodes: 15000, collapseRepeats: false }))
      .toEqual({ root: 'footer', maxDepth: 80, maxNodes: 15000, collapseRepeats: false });
  });
  it('recusa raiz desconhecida e números fora dos limites', () => {
    expect(domProbeParamsSchema.safeParse({ root: 'html' }).success).toBe(false);
    expect(domProbeParamsSchema.safeParse({ root: 'body' }).success).toBe(true);
    expect(domProbeParamsSchema.safeParse({ maxDepth: 81 }).success).toBe(false);
    expect(domProbeParamsSchema.safeParse({ maxDepth: 0 }).success).toBe(false);
    expect(domProbeParamsSchema.safeParse({ maxNodes: 15001 }).success).toBe(false);
    expect(domProbeParamsSchema.safeParse({ maxNodes: 1.5 }).success).toBe(false);
    expect(domProbeParamsSchema.safeParse({ collapseRepeats: 'sim' }).success).toBe(false);
  });
  it('valida a árvore e descarta campos desconhecidos (nada além da estrutura passa)', () => {
    const tree = { tag: 'div', children: [{ tag: 'span', text: 'aaa', innerHTML: 'segredo' }, { tag: '…', repeated: 3 }] };
    const parsed = domNodeSchema.parse(tree);
    expect(parsed).toEqual({ tag: 'div', children: [{ tag: 'span', text: 'aaa' }, { tag: '…', repeated: 3 }] });
    expect(domNodeSchema.safeParse({ tag: 1 }).success).toBe(false);
    const res = { root: 'main', tree, stats: { nodesVisited: 2, nodesReturned: 3, truncated: false } };
    expect(domProbeResultSchema.safeParse(res).success).toBe(true);
    expect(domProbeResultSchema.safeParse({ ...res, stats: { nodesVisited: 2 } }).success).toBe(false);
  });
});

describe('list_chats', () => {
  it('params: padrões e limites', () => {
    expect(listChatsParamsSchema.parse({})).toEqual({ unreadOnly: false, limit: 20, debug: false });
    expect(listChatsParamsSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(listChatsParamsSchema.safeParse({ limit: 201 }).success).toBe(false);
    expect(listChatsParamsSchema.safeParse({ limit: 1.5 }).success).toBe(false);
    expect(listChatsToolInputSchema.parse({})).toEqual({});
  });
  it('resultado: aceita o formato enxuto e recusa marcas false ou contagem zero', () => {
    const ok = { chats: [{ name: 'A', time: '10:00', preview: 'p', unread: 3, muted: true }], total: null, scanned: 1, stop: 'end' };
    expect(listChatsResultSchema.safeParse(ok).success).toBe(true);
    expect(listChatsResultSchema.safeParse({ ...ok, stop: 'outro' }).success).toBe(false);
    expect(listChatsResultSchema.safeParse({ ...ok, chats: [{ name: 'A', time: '', preview: '', muted: false }] }).success).toBe(false);
    expect(listChatsResultSchema.safeParse({ ...ok, chats: [{ name: 'A', time: '', preview: '', unread: 0 }] }).success).toBe(false);
  });
});

describe('open_chat e read_messages', () => {
  it('métodos e códigos de erro novos', () => {
    expect(Method.open_chat).toBe('open_chat');
    expect(Method.read_messages).toBe('read_messages');
    for (const c of ['CHAT_UNREAD', 'CHAT_NOT_FOUND', 'CHAT_AMBIGUOUS', 'CHAT_NOT_OPEN', 'CHAT_OPEN_FAILED', 'MESSAGE_NOT_FOUND']) {
      expect((ErrorCode as Record<string, string>)[c]).toBe(c);
    }
  });

  it('list_chats: index é opcional e não negativo', () => {
    const ok = { chats: [{ name: 'A', index: 0, time: '', preview: '' }], total: 1, scanned: 1, stop: 'end' };
    expect(listChatsResultSchema.safeParse(ok).success).toBe(true);
    expect(listChatsResultSchema.safeParse({ ...ok, chats: [{ name: 'A', index: -1, time: '', preview: '' }] }).success).toBe(false);
  });

  it('open_chat: allowUnread é false por padrão; nome obrigatório e limitado', () => {
    expect(openChatParamsSchema.parse({ name: 'Ana' })).toEqual({ name: 'Ana', allowUnread: false });
    expect(openChatParamsSchema.safeParse({}).success).toBe(false);
    expect(openChatParamsSchema.safeParse({ name: '' }).success).toBe(false);
    expect(openChatParamsSchema.safeParse({ name: 'x'.repeat(201) }).success).toBe(false);
    expect(openChatParamsSchema.safeParse({ name: 'a', index: 1.5 }).success).toBe(false);
    expect(openChatResultSchema.safeParse({ name: 'Ana', opened: true, wasUnread: true }).success).toBe(true);
    expect(openChatResultSchema.safeParse({ name: 'Ana', opened: true, wasUnread: false }).success).toBe(false);
    expect(openChatToolInputSchema.safeParse({ chat: 'Ana', index: 2, allow_unread: true }).success).toBe(true);
    expect(openChatToolInputSchema.safeParse({}).success).toBe(false);
  });

  it('read_messages: padrões e limites', () => {
    expect(readMessagesParamsSchema.parse({})).toEqual({ limit: 30, allowUnread: false, debug: false });
    expect(readMessagesParamsSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(readMessagesParamsSchema.safeParse({ limit: 201 }).success).toBe(false);
    expect(readMessagesParamsSchema.safeParse({ before: '' }).success).toBe(false);
    expect(readMessagesParamsSchema.safeParse({ before: 'x'.repeat(129) }).success).toBe(false);
    expect(readMessagesToolInputSchema.parse({})).toEqual({});
  });

  it('read_messages: resultado enxuto; marcas false e campos desconhecidos são recusados/descartados', () => {
    const msg = {
      id: 'A1', fromMe: false, author: 'Ana', time: '10:00', date: '17/12/2026', text: 'oi', edited: true,
      quoted: { fromMe: true, text: 'x' }, media: { kind: 'poll', poll: { question: 'q', options: [{ text: 'a', votes: null, mine: true }] } },
    };
    const ok = { chat: 'Ana', messages: [msg], stop: 'top', unreadBelow: 2 };
    expect(readMessagesResultSchema.parse({ ...ok, messages: [{ ...msg, html: '<b>x</b>' }] }).messages[0]).toEqual(msg);
    expect(readMessagesResultSchema.safeParse({ ...ok, stop: 'end' }).success).toBe(false);
    expect(readMessagesResultSchema.safeParse({ ...ok, unreadBelow: 0 }).success).toBe(false);
    expect(readMessagesResultSchema.safeParse({ ...ok, messages: [{ ...msg, edited: false }] }).success).toBe(false);
    expect(readMessagesResultSchema.safeParse({ ...ok, messages: [{ ...msg, media: { kind: 'gif' } }] }).success).toBe(false);
  });
});
