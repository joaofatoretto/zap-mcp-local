import { describe, expect, it } from 'vitest';
import {
  acceptRemarkSchema, listDraftsResultSchema, CLOSE_AUTH_FAILED, DEFAULT_PORT, EXTENSION_ID, PROTOCOL_VERSION, WS_PATH,
  domNodeSchema, domProbeParamsSchema, domProbeResultSchema, parseBridgeMessage, parseExtensionMessage,
  listChatsParamsSchema, listChatsResultSchema, listChatsToolInputSchema, pingResultSchema, rpcRequestSchema,
  ErrorCode, Method, openChatParamsSchema, openChatResultSchema, openChatToolInputSchema, readMessagesParamsSchema, readMessagesResultSchema,
  readMessagesToolInputSchema, DRAFT_TEXT_MAX, REQUEST_TIMEOUT_MS, TYPE_DRAFT_BUDGET_MS, TYPE_DRAFT_DEADLINE_MS, clearDraftParamsSchema,
  clearDraftResultSchema, draftReplyToolInputSchema, draftTextSchema, normalizeDraftText, typeDraftParamsSchema, typeDraftResultSchema,
  openSelfChatParamsSchema, openSelfChatResultSchema, MARK_UNREAD_BUDGET_MS, MARK_UNREAD_DEADLINE_MS, markUnreadParamsSchema,
  markUnreadResultSchema, markUnreadToolInputSchema, markReadResultSchema,
  QUOTE_MESSAGE_DEADLINE_MS, cancelQuoteParamsSchema, cancelQuoteResultSchema, quoteMessageParamsSchema, quoteMessageResultSchema,
  FLOW_STEPS_BY_TOOL, KNOWN_METHODS, SEND_DAILY_CAP, SEND_DRAFT_DEADLINE_MS, SEND_FIRST_DELAY_MAX_MS, SEND_FIRST_DELAY_MIN_MS, SEND_GAP_MAX_MS,
  SEND_GAP_MIN_MS, SEND_QUEUE_MAX, SEND_STATUSES, SEND_TIMEOUT_MS, SAVE_CONTACT_RPC_TIMEOUT_MS, UNCOUNTED_METHODS, listSendsParamsSchema, listSendsResultSchema,
  sendDraftContentParamsSchema, sendDraftParamsSchema, sendDraftResultSchema, sendFlowOutcomeSchema, sendTicketSchema,
  draftPayloadSchema, proposeDraftParamsSchema,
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
    expect(listChatsParamsSchema.parse({})).toEqual({ unreadOnly: false, unreadFilter: false, startIndex: 0, limit: 20, debug: false });
    expect(listChatsParamsSchema.safeParse({ startIndex: -1 }).success).toBe(false);
    expect(listChatsParamsSchema.parse({ unreadFilter: true }).unreadFilter).toBe(true);
    expect(listChatsParamsSchema.safeParse({ unreadFilter: 'sim' }).success).toBe(false);
    expect(listChatsParamsSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(listChatsParamsSchema.safeParse({ limit: 201 }).success).toBe(false);
    expect(listChatsParamsSchema.safeParse({ limit: 1.5 }).success).toBe(false);
    expect(listChatsToolInputSchema.parse({})).toEqual({});
  });
  it('resultado: aceita o formato enxuto e recusa marcas false ou contagem zero', () => {
    const ok = { chats: [{ name: 'A', time: '10:00', preview: 'p', unread: 3, muted: true }], total: null, scanned: 1, stop: 'end' };
    expect(listChatsResultSchema.safeParse(ok).success).toBe(true);
    // Sessão 1.5: campos do filtro "Não lidas".
    expect(listChatsResultSchema.safeParse({ ...ok, filtered: true, filterRestoreFailed: true }).success).toBe(true);
    expect(listChatsResultSchema.safeParse({ ...ok, filterFallback: 'not_applied' }).success).toBe(true);
    expect(listChatsResultSchema.safeParse({ ...ok, filterFallback: 'hidden' }).success).toBe(false);
    expect(listChatsResultSchema.safeParse({ ...ok, filtered: false }).success).toBe(false);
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
    expect(openChatParamsSchema.parse({ name: 'Ana' })).toEqual({ name: 'Ana', allowUnread: false, allowMarked: false, verifyRow: false });
    expect(openChatParamsSchema.parse({ name: 'Ana', allowMarked: true })).toEqual({ name: 'Ana', allowUnread: false, allowMarked: true, verifyRow: false });
    expect(openChatParamsSchema.safeParse({ name: 'Ana', allowMarked: 'sim' }).success).toBe(false);
    // verifyRow (sessão 4.1, só o fluxo de envio): booleano, false por padrão.
    expect(openChatParamsSchema.parse({ name: 'Ana', verifyRow: true })).toEqual({ name: 'Ana', allowUnread: false, allowMarked: false, verifyRow: true });
    expect(openChatParamsSchema.safeParse({ name: 'Ana', verifyRow: 'sim' }).success).toBe(false);
    expect(openChatParamsSchema.safeParse({}).success).toBe(false);
    expect(openChatParamsSchema.safeParse({ name: '' }).success).toBe(false);
    expect(openChatParamsSchema.safeParse({ name: 'x'.repeat(201) }).success).toBe(false);
    expect(openChatParamsSchema.safeParse({ name: 'a', index: 1.5 }).success).toBe(false);
    expect(openChatResultSchema.safeParse({ name: 'Ana', opened: true, wasUnread: true }).success).toBe(true);
    expect(openChatResultSchema.safeParse({ name: 'Ana', opened: true, wasUnread: false }).success).toBe(false);
    expect(openChatResultSchema.safeParse({ name: 'Ana', opened: false, unreadRow: true }).success).toBe(true);
    expect(openChatResultSchema.safeParse({ name: 'Ana', opened: false, unreadRow: false }).success).toBe(false);
    // A pesquisa ficou com o texto do Zap: só a contagem (inteiro positivo), nos três resultados que podem passar pela pesquisa.
    expect(openChatResultSchema.parse({ name: 'Ana', opened: true, searchLeftText: 3 })).toEqual({ name: 'Ana', opened: true, searchLeftText: 3 });
    for (const bad of [0, -1, 1.5, 'Ana']) expect(openChatResultSchema.safeParse({ name: 'Ana', opened: true, searchLeftText: bad }).success).toBe(false);
    expect(markUnreadResultSchema.parse({ name: 'Ana', markedUnread: true, searchLeftText: 3 })).toMatchObject({ searchLeftText: 3 });
    expect(markReadResultSchema.parse({ name: 'Ana', read: true, searchLeftText: 3 })).toMatchObject({ searchLeftText: 3 });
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

describe('open_self_chat', () => {
  it('método, código de erro, sem parâmetros e resultado enxuto', () => {
    expect(Method.open_self_chat).toBe('open_self_chat');
    expect(ErrorCode.SELF_CHAT_NOT_FOUND).toBe('SELF_CHAT_NOT_FOUND');
    expect(openSelfChatParamsSchema.parse({})).toEqual({});
    expect(openSelfChatParamsSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(openSelfChatResultSchema.parse({ name: 'Fulana', opened: true, extra: 1 })).toEqual({ name: 'Fulana', opened: true });
    expect(openSelfChatResultSchema.safeParse({ name: 'Fulana', opened: false }).success).toBe(false);
    expect(openSelfChatResultSchema.safeParse({ name: 'Fulana', opened: true, tabHidden: false }).success).toBe(false);
  });
});

describe('type_draft, clear_draft e draft_reply', () => {
  it('métodos, códigos de erro e prazos', () => {
    expect(Method.type_draft).toBe('type_draft');
    expect(Method.clear_draft).toBe('clear_draft');
    for (const c of ['COMPOSER_NOT_FOUND', 'CHAT_MISMATCH', 'DRAFT_EXISTS', 'DRAFT_INTERRUPTED', 'DRAFT_MISMATCH', 'DRAFT_NOT_STARTED']) {
      expect((ErrorCode as Record<string, string>)[c]).toBe(c);
    }
    expect(DRAFT_TEXT_MAX).toBe(4000);
    expect(TYPE_DRAFT_BUDGET_MS).toBeLessThan(TYPE_DRAFT_DEADLINE_MS);
    expect(TYPE_DRAFT_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });

  it('texto do rascunho: CRLF/CR viram \\n; 1 a 4000 caracteres depois disso; nada em branco; sem caracteres de controle', () => {
    expect(normalizeDraftText('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
    expect(draftTextSchema.parse('Oi\r\nTudo bem? 😀')).toBe('Oi\nTudo bem? 😀');
    expect(draftTextSchema.safeParse('x'.repeat(DRAFT_TEXT_MAX)).success).toBe(true);
    expect(draftTextSchema.safeParse('x'.repeat(DRAFT_TEXT_MAX + 1)).success).toBe(false);
    expect(draftTextSchema.parse('a\r\n'.repeat(2000))).toHaveLength(4000);
    for (const bad of ['', ' ', '\n\n', ' \r\n ', 'a\tb', 'a\u{0}b', 'a\u{1b}b', 'a\u{7f}b', 'a\u{85}b', 'a\u{b}b', 'a\u{c}b', 'a\u{2028}b', 'a\u{2029}b']) {
      expect(draftTextSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(draftTextSchema.safeParse(5).success).toBe(false);
  });

  it('type_draft: allowUnread false por padrão; chat obrigatório e limitado; resultado enxuto', () => {
    expect(typeDraftParamsSchema.parse({ chat: 'Ana', text: 'Oi' })).toEqual({ chat: 'Ana', text: 'Oi', allowUnread: false, emojiConversion: false });
    expect(typeDraftParamsSchema.safeParse({ text: 'Oi' }).success).toBe(false);
    expect(typeDraftParamsSchema.safeParse({ chat: 'x'.repeat(201), text: 'Oi' }).success).toBe(false);
    const ok = { chat: 'Ana', typed: 2, lines: 1, bursts: 2, verified: true, durationMs: 900, quoting: false as const };
    expect(typeDraftResultSchema.parse({ ...ok, html: '<b>' })).toEqual(ok);
    // quoting é obrigatório: false, ou a mensagem citada (só as chaves conhecidas).
    const { quoting: _q, ...noQuoting } = ok;
    expect(typeDraftResultSchema.safeParse(noQuoting).success).toBe(false);
    expect(typeDraftResultSchema.safeParse({ ...ok, quoting: true }).success).toBe(false);
    expect(typeDraftResultSchema.parse({ ...ok, quoting: { id: 'A1', fromMe: true, text: 'oi', html: 'x' } }).quoting).toEqual({ id: 'A1', fromMe: true, text: 'oi' });
    expect(typeDraftResultSchema.safeParse({ ...ok, quoting: { id: 'A1', fromMe: false } }).success).toBe(false);
    // quote: id de mensagem (como o read_messages devolve), opcional.
    expect(typeDraftParamsSchema.parse({ chat: 'Ana', text: 'Oi', quote: 'false_5511900000000@c.us_3EB0AA' }).quote).toBe('false_5511900000000@c.us_3EB0AA');
    for (const quote of ['', 'a b', 'x'.repeat(201), '<script>', 'a/b']) {
      expect(typeDraftParamsSchema.safeParse({ chat: 'Ana', text: 'Oi', quote }).success, quote).toBe(false);
    }
    expect(typeDraftResultSchema.safeParse({ ...ok, tabHidden: true }).success).toBe(true);
    expect(typeDraftResultSchema.safeParse({ ...ok, tabHidden: false }).success).toBe(false);
    expect(typeDraftResultSchema.safeParse({ ...ok, lines: 0 }).success).toBe(false);
  });

  it('clear_draft: chat e texto obrigatórios; resultado só {cleared: true}', () => {
    expect(clearDraftParamsSchema.parse({ chat: 'Ana', text: 'Oi\r\n' })).toEqual({ chat: 'Ana', text: 'Oi\n' });
    expect(clearDraftParamsSchema.safeParse({ chat: 'Ana' }).success).toBe(false);
    expect(clearDraftResultSchema.safeParse({ cleared: true }).success).toBe(true);
    expect(clearDraftResultSchema.safeParse({ cleared: false }).success).toBe(false);
  });

  it('draft_reply (MCP): chat e text obrigatórios; index e allow_unread opcionais', () => {
    expect(draftReplyToolInputSchema.safeParse({ chat: 'Ana', text: 'Oi', index: 3, allow_unread: true }).success).toBe(true);
    expect(draftReplyToolInputSchema.safeParse({ chat: 'Ana' }).success).toBe(false);
    expect(draftReplyToolInputSchema.safeParse({ chat: 'Ana', text: 'x'.repeat(DRAFT_TEXT_MAX + 1) }).success).toBe(false);
    expect(draftReplyToolInputSchema.shape.text.description).toContain('quebras de linha valem');
    expect(draftReplyToolInputSchema.shape.allow_unread.description).toContain('explicitamente');
  });
});

describe('mark_unread (sessão 1.4)', () => {
  it('método, códigos de erro e prazos abaixo do timeout da bridge', () => {
    expect(Method.mark_unread).toBe('mark_unread');
    expect(ErrorCode.MENU_ITEM_NOT_FOUND).toBe('MENU_ITEM_NOT_FOUND');
    expect(ErrorCode.MARK_UNREAD_FAILED).toBe('MARK_UNREAD_FAILED');
    expect(ErrorCode.MARK_READ_FAILED).toBe('MARK_READ_FAILED');
    expect(MARK_UNREAD_BUDGET_MS).toBeLessThan(MARK_UNREAD_DEADLINE_MS);
    expect(MARK_UNREAD_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });

  it('params: name 1–200 e index opcional; nada além disso (strict)', () => {
    expect(markUnreadParamsSchema.parse({ name: 'Ana' })).toEqual({ name: 'Ana' });
    expect(markUnreadParamsSchema.parse({ name: 'Ana', index: 0 })).toEqual({ name: 'Ana', index: 0 });
    for (const bad of [{}, { name: '' }, { name: 'x'.repeat(201) }, { name: 'Ana', index: -1 }, { name: 'Ana', index: 1.5 }, { name: 'Ana', allowUnread: true }]) {
      expect(markUnreadParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('resultado: markedUnread sempre true; alreadyUnread e tabHidden só como true; campos extras saem', () => {
    const ok = { name: 'Ana', index: 2, markedUnread: true };
    expect(markUnreadResultSchema.parse({ ...ok, extra: 1 })).toEqual(ok);
    expect(markUnreadResultSchema.parse({ name: 'Ana', markedUnread: true, alreadyUnread: true, tabHidden: true }))
      .toEqual({ name: 'Ana', markedUnread: true, alreadyUnread: true, tabHidden: true });
    for (const bad of [{ name: 'Ana' }, { ...ok, markedUnread: false }, { ...ok, alreadyUnread: false }, { ...ok, tabHidden: false }, { ...ok, index: -1 }]) {
      expect(markUnreadResultSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('não confirmado (aba em segundo plano): confirmed só como false, com nota curta; o mesmo no mark_read', () => {
    const unconfirmed = { name: 'Ana', markedUnread: true, tabHidden: true, confirmed: false, note: 'Cliquei; não dá para confirmar agora.' };
    expect(markUnreadResultSchema.parse(unconfirmed)).toEqual(unconfirmed);
    const read = { name: 'Ana', read: true, tabHidden: true, confirmed: false, note: 'Cliquei; não dá para confirmar agora.' };
    expect(markReadResultSchema.parse(read)).toEqual(read);
    expect(markReadResultSchema.parse({ name: 'Ana', read: true, alreadyRead: true, tabHidden: true })).toEqual({ name: 'Ana', read: true, alreadyRead: true, tabHidden: true });
    const unfocused = { name: 'Ana', read: true, confirmed: false, windowUnfocused: true, note: 'vale quando a janela receber o foco' };
    expect(markReadResultSchema.parse(unfocused)).toEqual(unfocused);
    expect(markReadResultSchema.safeParse({ ...unfocused, windowUnfocused: false }).success).toBe(false);
    for (const schema of [markUnreadResultSchema, markReadResultSchema]) {
      const base = schema === markReadResultSchema ? { name: 'Ana', read: true } : { name: 'Ana', markedUnread: true };
      for (const bad of [{ ...base, confirmed: true }, { ...base, note: 'x'.repeat(501) }, { ...base, tabHidden: false }]) {
        expect(schema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      }
    }
  });

  it('tools: mark_unread {chat, index?}; keep_read opcional no open_chat e no read_messages, descrito como pedido do usuário', () => {
    expect(markUnreadToolInputSchema.parse({ chat: 'Ana', index: 4 })).toEqual({ chat: 'Ana', index: 4 });
    expect(markUnreadToolInputSchema.safeParse({}).success).toBe(false);
    for (const schema of [openChatToolInputSchema, readMessagesToolInputSchema]) {
      expect(schema.parse({ chat: 'Ana', keep_read: true })).toMatchObject({ keep_read: true });
      expect(schema.parse({ chat: 'Ana' })).not.toHaveProperty('keep_read');
      expect(schema.safeParse({ chat: 'Ana', keep_read: 'sim' }).success).toBe(false);
      expect(schema.shape.keep_read.description).toContain('usuário pediu');
    }
  });
});

describe('quote_message e cancel_quote (sessão 2.4)', () => {
  it('métodos, códigos de erro e prazo', () => {
    expect(Method.quote_message).toBe('quote_message');
    expect(Method.cancel_quote).toBe('cancel_quote');
    for (const c of ['QUOTE_PENDING', 'QUOTE_MISMATCH', 'QUOTE_FAILED', 'QUOTE_LEFT_PENDING']) expect((ErrorCode as Record<string, string>)[c]).toBe(c);
    expect(QUOTE_MESSAGE_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });

  it('quote_message: estrito; allowUnread false por padrão; id com o formato do read_messages', () => {
    expect(quoteMessageParamsSchema.parse({ chat: 'Ana', id: 'A1' })).toEqual({ chat: 'Ana', id: 'A1', allowUnread: false });
    for (const bad of [{ chat: 'Ana' }, { id: 'A1' }, { chat: 'Ana', id: '' }, { chat: 'Ana', id: 'a b' }, { chat: 'Ana', id: 'A1', extra: 1 }, { chat: '', id: 'A1' }]) {
      expect(quoteMessageParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const ok = { chat: 'Ana', id: 'A1', quoting: { id: 'A1', author: 'Ana', text: 'oi' } };
    expect(quoteMessageResultSchema.parse({ ...ok, extra: 1 })).toEqual(ok);
    expect(quoteMessageResultSchema.safeParse({ ...ok, alreadyQuoted: true, via: 'button', menuLeftOpen: true, tabHidden: true }).success).toBe(true);
    for (const bad of [{ ...ok, alreadyQuoted: false }, { ...ok, via: 'teclado' }, { ...ok, quoting: false }, { chat: 'Ana', id: 'A1' }]) {
      expect(quoteMessageResultSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('cancel_quote: estrito, id opcional; resultado {cancelled}', () => {
    expect(cancelQuoteParamsSchema.parse({ chat: 'Ana' })).toEqual({ chat: 'Ana' });
    expect(cancelQuoteParamsSchema.parse({ chat: 'Ana', id: 'A1' })).toEqual({ chat: 'Ana', id: 'A1' });
    expect(cancelQuoteParamsSchema.safeParse({ chat: 'Ana', text: 'x' }).success).toBe(false);
    // quoting: a impressão digital da citação (sem o id), estrita.
    expect(cancelQuoteParamsSchema.parse({ chat: 'Ana', id: 'A1', quoting: { fromMe: true, text: 'oi' } })).toEqual({ chat: 'Ana', id: 'A1', quoting: { fromMe: true, text: 'oi' } });
    for (const quoting of [{ id: 'A1', text: 'oi' }, { fromMe: false }, { text: 'x'.repeat(301) }]) {
      expect(cancelQuoteParamsSchema.safeParse({ chat: 'Ana', quoting }).success, JSON.stringify(quoting)).toBe(false);
    }
    expect(cancelQuoteParamsSchema.safeParse({}).success).toBe(false);
    expect(cancelQuoteResultSchema.safeParse({ cancelled: false }).success).toBe(true);
    expect(cancelQuoteResultSchema.safeParse({}).success).toBe(false);
  });

  it('draft_reply (MCP): quote opcional, com o formato de id', () => {
    expect(draftReplyToolInputSchema.safeParse({ chat: 'Ana', text: 'Oi', quote: 'A1' }).success).toBe(true);
    expect(draftReplyToolInputSchema.safeParse({ chat: 'Ana', text: 'Oi', quote: 'a b' }).success).toBe(false);
  });
});

describe('envio aprovado no painel (sessão 4.1)', () => {
  const TICKET = '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab';
  const sent = { chat: 'Ana', sent: true, verified: true, durationMs: 900 };

  it('métodos, códigos de erro e constantes', () => {
    expect(Method.send_draft).toBe('send_draft');
    expect(Method.list_sends).toBe('list_sends');
    expect(KNOWN_METHODS.has('send_draft')).toBe(true);
    // send_draft conta no limite de ritmo; list_sends (só leitura) não.
    expect(UNCOUNTED_METHODS.has('send_draft')).toBe(false);
    expect(UNCOUNTED_METHODS.has('list_sends')).toBe(true);
    for (const c of ['SEND_NOT_AUTHORIZED', 'SEND_DAILY_CAP', 'SEND_HOURLY_CAP', 'SEND_MISMATCH', 'SEND_NOT_CONFIRMED', 'SEND_QUEUE_FULL', 'SEND_NOT_FOUND']) {
      expect((ErrorCode as Record<string, string>)[c]).toBe(c);
    }
    expect(SEND_DAILY_CAP).toBe(50);
    expect(SEND_QUEUE_MAX).toBe(20);
    expect(SEND_FIRST_DELAY_MIN_MS).toBeGreaterThan(0);
    expect(SEND_FIRST_DELAY_MIN_MS).toBeLessThan(SEND_FIRST_DELAY_MAX_MS);
    expect(SEND_GAP_MIN_MS).toBeGreaterThanOrEqual(SEND_FIRST_DELAY_MAX_MS);
    expect(SEND_GAP_MIN_MS).toBeLessThan(SEND_GAP_MAX_MS);
    // O prazo do content script fica abaixo do timeout de um RPC da bridge; o do service worker cobre os passos somados.
    expect(SEND_DRAFT_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
    // 5 RPCs de 30 s; com o save_contact (sessão 4.4, timeout próprio de 45 s na bridge), 4 de 30 s e ele: 165 s; o SEND_TIMEOUT_MS de 210 s dá 45 s de folga.
    expect(SEND_TIMEOUT_MS).toBeGreaterThan(5 * REQUEST_TIMEOUT_MS);
    expect(SEND_TIMEOUT_MS).toBeGreaterThan(4 * REQUEST_TIMEOUT_MS + SAVE_CONTACT_RPC_TIMEOUT_MS);
    expect(FLOW_STEPS_BY_TOOL.send_approved).toBe(5);
  });

  it('bilhete: 16 a 64 de letras, dígitos e hífen (um UUID passa)', () => {
    expect(sendTicketSchema.safeParse(TICKET).success).toBe(true);
    expect(sendTicketSchema.safeParse('a'.repeat(64)).success).toBe(true);
    for (const bad of ['', 'curto', 'a'.repeat(15), 'a'.repeat(65), TICKET + ' ', 'bilhete_com_sublinhado', 'bilhete/com/barra', 42, null]) {
      expect(sendTicketSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });

  it('send_approved (extensão -> bridge): id, bilhete válido e draft (conferido depois pela bridge)', () => {
    const msg = { type: 'send_approved', id: 's1', ticket: TICKET, draft: { chat: 'Ana', text: 'Oi' } };
    expect(parseExtensionMessage(msg).success).toBe(true);
    expect(parseExtensionMessage({ ...msg, draft: 'qualquer coisa' }).success).toBe(true);
    for (const bad of [{ ...msg, ticket: 'curto' }, { ...msg, id: '' }, { ...msg, id: 'x'.repeat(65) }, { type: 'send_approved', id: 's1', draft: {} }]) {
      expect(parseExtensionMessage(bad).success, JSON.stringify(bad)).toBe(false);
    }
    // Só a extensão manda send_approved; a bridge nunca.
    expect(parseBridgeMessage(msg).success).toBe(false);
    const r = parseExtensionMessage({ ...msg, ticket: 'bilhete inválido segredo' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error).not.toContain('segredo');
  });

  it('send_approved_result (bridge -> extensão): id e outcome', () => {
    const res = { type: 'send_approved_result', id: 's1', outcome: { ok: true } };
    expect(parseBridgeMessage(res).success).toBe(true);
    expect(parseBridgeMessage({ ...res, id: '' }).success).toBe(false);
    expect(parseExtensionMessage(res).success).toBe(false);
  });

  it('send_draft: params estritos {chat, ticket} (nada de texto: o texto vem da fila da extensão)', () => {
    expect(sendDraftParamsSchema.parse({ chat: 'Ana', ticket: TICKET })).toEqual({ chat: 'Ana', ticket: TICKET });
    for (const bad of [
      { chat: 'Ana' }, { ticket: TICKET }, { chat: '', ticket: TICKET }, { chat: 'x'.repeat(201), ticket: TICKET },
      { chat: 'Ana', ticket: 'curto' }, { chat: 'Ana', ticket: TICKET, text: 'Oi' }, { chat: 'Ana', ticket: TICKET, allowUnread: true },
    ]) {
      expect(sendDraftParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('send_draft no content script: {chat, text, quoting, quote?} estritos; texto como o do rascunho; quote se e só se quoting', () => {
    // Sessão 2.7: emojiConversion é obrigatório (sem ele, uma ponta de outra versão recusa antes do Enter em vez de adivinhar o modo).
    const lit = { emojiConversion: false };
    expect(sendDraftContentParamsSchema.parse({ chat: 'Ana', text: 'Oi\r\nTchau', quoting: false, ...lit })).toEqual({ chat: 'Ana', text: 'Oi\nTchau', quoting: false, ...lit });
    expect(sendDraftContentParamsSchema.parse({ chat: 'Ana', text: 'Oi', quoting: true, quote: 'MSGQUOTE0002', emojiConversion: true }))
      .toEqual({ chat: 'Ana', text: 'Oi', quoting: true, quote: 'MSGQUOTE0002', emojiConversion: true });
    for (const m of [{}, { emojiConversion: 'sim' }, { emojiConversion: null }]) {
      expect(sendDraftContentParamsSchema.safeParse({ chat: 'Ana', text: 'Oi', quoting: false, ...m }).success).toBe(false);
    }
    // Sessão 4.3: number (canônico) num item newNumber; número de ficção (Reino Unido).
    expect(sendDraftContentParamsSchema.parse({ chat: 'Clínica Exemplo', text: 'Oi', quoting: false, number: '+447700900123', ...lit }))
      .toEqual({ chat: 'Clínica Exemplo', text: 'Oi', quoting: false, number: '+447700900123', ...lit });
    for (const bad of [
      { chat: 'Ana', text: 'Oi' }, { chat: 'Ana', text: 'a\tb', quoting: false }, { chat: 'Ana', text: ' ', quoting: true },
      { chat: 'Ana', text: 'Oi', quoting: false, ticket: TICKET }, { chat: '', text: 'Oi', quoting: false },
      // Citação incoerente ou com id inválido.
      { chat: 'Ana', text: 'Oi', quoting: true }, { chat: 'Ana', text: 'Oi', quoting: false, quote: 'MSGQUOTE0002' },
      { chat: 'Ana', text: 'Oi', quoting: true, quote: '' }, { chat: 'Ana', text: 'Oi', quoting: true, quote: 'id com espaço' },
      { chat: 'Ana', text: 'Oi', quoting: true, quote: 'x'.repeat(1000) }, { chat: 'Ana', text: 'Oi', quoting: true, quote: 42 },
      { chat: 'Ana', text: 'Oi', quoting: true, quote: null },
      // Sessão 4.3: number só na forma canônica.
      { chat: 'Ana', text: 'Oi', quoting: false, number: '+44 7700 900123' }, { chat: 'Ana', text: 'Oi', quoting: false, number: '447700900123' },
      { chat: 'Ana', text: 'Oi', quoting: false, number: 447700900123 },
    ]) {
      expect(sendDraftContentParamsSchema.safeParse({ ...bad, ...lit }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('resultado do send_draft: sent sempre true; tabHidden só como true; campos extras saem', () => {
    expect(sendDraftResultSchema.parse({ ...sent, text: 'segredo' })).toEqual(sent);
    expect(sendDraftResultSchema.safeParse({ ...sent, verified: false, tabHidden: true }).success).toBe(true);
    for (const bad of [{ ...sent, sent: false }, { ...sent, tabHidden: false }, { ...sent, durationMs: -1 }, { chat: 'Ana', sent: true }]) {
      expect(sendDraftResultSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('outcome do fluxo de envio: ok com opened e sent; falha com stage, quote e as marcas só como true', () => {
    const opened = { name: 'Ana', opened: true };
    expect(sendFlowOutcomeSchema.safeParse({ ok: true, opened, sent }).success).toBe(true);
    expect(sendFlowOutcomeSchema.safeParse({ ok: true, opened }).success).toBe(false);
    const failure = { ok: false, stage: 'send', error: { code: 'SEND_NOT_CONFIRMED', message: 'x' }, quote: 'none' };
    expect(sendFlowOutcomeSchema.safeParse({ ...failure, unknown: true, thrown: true, typedLeft: true }).success).toBe(true);
    for (const stage of ['open', 'quote', 'type', 'send']) expect(sendFlowOutcomeSchema.safeParse({ ...failure, stage }).success).toBe(true);
    for (const bad of [
      { ...failure, stage: 'cancel' }, { ...failure, quote: 'talvez' }, { ...failure, unknown: false }, { ...failure, typedLeft: false },
      { ok: false, stage: 'send', quote: 'none' },
    ]) {
      expect(sendFlowOutcomeSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('list_sends: sem parâmetros; resumo sem texto nem bilhete', () => {
    expect(SEND_STATUSES).toEqual(['approved', 'sending', 'failed']);
    expect(listSendsParamsSchema.parse({})).toEqual({});
    expect(listSendsParamsSchema.safeParse({ id: 'x' }).success).toBe(false);
    const item = { id: 'd1', chat: 'Ana', status: 'approved', length: 12, quoting: false, notBefore: 2, approvedAt: 1, updatedAt: 1 };
    const res = { sends: [item], today: { day: '2026-12-19', count: 3, cap: SEND_DAILY_CAP } };
    expect(listSendsResultSchema.parse(res)).toEqual(res);
    // Campos a mais (como o texto ou o bilhete) saem.
    const parsed = listSendsResultSchema.parse({ ...res, sends: [{ ...item, text: 'segredo', ticket: TICKET }] });
    expect(JSON.stringify(parsed)).not.toContain('segredo');
    expect(JSON.stringify(parsed)).not.toContain(TICKET);
    const full = {
      ...res, halted: { code: 'SEND_NOT_CONFIRMED', at: 5 }, nextSendAt: 9,
      lastSend: { chat: 'Ana', ok: false, code: 'SEND_NOT_CONFIRMED', at: 5 },
    };
    expect(listSendsResultSchema.safeParse(full).success).toBe(true);
    for (const bad of [
      { ...res, sends: [{ ...item, status: 'sent' }] }, { ...res, sends: [{ ...item, id: 'a b' }] }, { sends: [] },
      { ...res, today: { day: '2026-12-19', count: -1, cap: 20 } }, { ...res, today: { day: '2026-12-19', count: 0, cap: 0 } },
    ]) {
      expect(listSendsResultSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('remarcação no fim do aceite do painel (sessão 2.5)', () => {
  it('acceptRemarkSchema e o accept_draft_result com remark opcional (qualquer valor passa na mensagem; a extensão confere)', () => {
    for (const ok of [{ remarkedUnread: true }, { remarkedUnread: 'unconfirmed' }, { remarkedUnread: false, code: 'CHAT_NOT_FOUND', message: 'Não consegui.' }]) {
      expect(acceptRemarkSchema.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
    }
    for (const bad of [{}, { remarkedUnread: 'sim' }, { remarkedUnread: false, code: '' }, { remarkedUnread: true, message: 'x'.repeat(501) }]) {
      expect(acceptRemarkSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const msg = parseBridgeMessage(JSON.stringify({ type: 'accept_draft_result', id: 'a1', outcome: {}, remark: { remarkedUnread: 'qualquer' } }));
    expect(msg.success).toBe(true);
    expect(parseBridgeMessage(JSON.stringify({ type: 'accept_draft_result', id: 'a1', outcome: {} })).success).toBe(true);
    const base = { drafts: [], sidePanel: true };
    expect(listDraftsResultSchema.safeParse({ ...base, lastAccept: { chat: 'Ana', ok: true, at: 1, remark: 'failed' } }).success).toBe(true);
    expect(listDraftsResultSchema.safeParse({ ...base, lastAccept: { chat: 'Ana', ok: true, at: 1, remark: 'talvez' } }).success).toBe(false);
  });

  it('draft_reply aceita keep_read', () => {
    expect(draftReplyToolInputSchema.safeParse({ chat: 'Ana', text: 'Oi', keep_read: true }).success).toBe(true);
    expect(draftReplyToolInputSchema.shape.keep_read.description).toContain('usuário pediu');
  });
});

describe('sessão 2.7: emojiConversion no protocolo', () => {
  it('payload e propose_draft: só true ou ausente; qualquer outro valor é recusado', () => {
    for (const schema of [draftPayloadSchema, proposeDraftParamsSchema]) {
      expect(schema.parse({ chat: 'Ana', text: 'Oi :)', emojiConversion: true })).toEqual({ chat: 'Ana', text: 'Oi :)', emojiConversion: true });
      expect(schema.parse({ chat: 'Ana', text: 'Oi :)' })).toEqual({ chat: 'Ana', text: 'Oi :)' });
      for (const bad of [false, 'true', 1, null]) expect(schema.safeParse({ chat: 'Ana', text: 'Oi', emojiConversion: bad }).success, String(bad)).toBe(false);
    }
  });
  it('type_draft: literal (false) por padrão', () => {
    expect(typeDraftParamsSchema.parse({ chat: 'Ana', text: 'Oi', emojiConversion: true }).emojiConversion).toBe(true);
    expect(typeDraftParamsSchema.safeParse({ chat: 'Ana', text: 'Oi', emojiConversion: 'sim' }).success).toBe(false);
  });
});
