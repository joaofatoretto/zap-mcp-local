import { describe, expect, it } from 'vitest';
import { CONTENT_CANCEL_QUOTE, CONTENT_CLEAR_DRAFT, CONTENT_LIST_CHATS, CONTENT_MARK_UNREAD, CONTENT_OPEN_CHAT, CONTENT_OPEN_SELF_CHAT, CONTENT_PING, CONTENT_PROBE, CONTENT_QUOTE_MESSAGE, CONTENT_READ_MESSAGES, CONTENT_TYPE_DRAFT, answerPing, backoffDelay, ensureContentScripts, handleRequest, isTrustedHello } from '../src/logic';
import type { DraftMethods, TabsApi } from '../src/logic';

const req = (method: string) => ({ type: 'request' as const, id: 'r1', method });
const tabs = (over: Partial<TabsApi>): TabsApi => ({
  query: async () => [{ id: 7 }],
  sendMessage: async () => ({ pong: true, whatsappReady: true, ts: 1 }),
  ...over,
});

describe('backoffDelay', () => {
  it('vai de 1 s a 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(backoffDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 25000, 25000, 25000]);
  });
});

describe('handleRequest', () => {
  it('ping encaminha ao content script da aba do WhatsApp', async () => {
    let sent: unknown;
    let queried = '';
    const res = await handleRequest(req('ping'), tabs({
      query: async (u) => ((queried = u), [{ id: 7 }]),
      sendMessage: async (id, m) => ((sent = [id, m]), { pong: true, whatsappReady: false, ts: 5 }),
    }));
    expect(queried).toBe('https://web.whatsapp.com/*');
    expect(sent).toEqual([7, { type: CONTENT_PING }]);
    expect(res).toEqual({ type: 'response', id: 'r1', ok: true, result: { pong: true, whatsappReady: false, ts: 5 } });
  });
  it('sem aba: NO_WHATSAPP_TAB', async () => {
    const res = await handleRequest(req('ping'), tabs({ query: async () => [] }));
    expect(res).toMatchObject({ ok: false, error: { code: 'NO_WHATSAPP_TAB' } });
  });
  it('content script ausente: CONTENT_SCRIPT_UNAVAILABLE', async () => {
    const res = await handleRequest(req('ping'), tabs({ sendMessage: async () => { throw new Error('x'); } }));
    expect(res).toMatchObject({ ok: false, error: { code: 'CONTENT_SCRIPT_UNAVAILABLE' } });
  });
  it('várias abas: tenta a ativa primeiro, pula descartadas e cai para a próxima quando uma não responde', async () => {
    const tried: number[] = [];
    const res = await handleRequest(req('ping'), tabs({
      query: async () => [
        { id: 1, lastAccessed: 50 },
        { id: 2, discarded: true, active: true },
        { id: 3, active: true, lastAccessed: 10 },
        { id: 4, lastAccessed: 90 },
      ],
      sendMessage: async (id) => {
        tried.push(id);
        if (id !== 1) throw new Error('sem content script');
        return { pong: true, whatsappReady: true, ts: 9 };
      },
    }));
    expect(tried).toEqual([3, 4, 1]);
    expect(res).toMatchObject({ ok: true, result: { pong: true } });
  });
  it('resposta fora do formato: INVALID_RESPONSE', async () => {
    const res = await handleRequest(req('ping'), tabs({ sendMessage: async () => ({ hello: 1 }) }));
    expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_RESPONSE' } });
  });
  it('método desconhecido devolve erro sem tocar nas abas', async () => {
    const res = await handleRequest(req('sendMessage'), tabs({ query: async () => { throw new Error('não deveria'); } }));
    expect(res).toMatchObject({ ok: false, error: { code: 'UNKNOWN_METHOD' } });
  });
});

describe('isTrustedHello', () => {
  const wa = { id: 'me', tab: { url: 'https://web.whatsapp.com/' } };
  it('aceita só hello da própria extensão numa aba do WhatsApp Web', () => {
    expect(isTrustedHello({ type: 'zap:hello' }, wa, 'me')).toBe(true);
    expect(isTrustedHello({ type: 'zap:hello' }, { ...wa, id: 'other' }, 'me')).toBe(false);
    expect(isTrustedHello({ type: 'zap:hello' }, { id: 'me', tab: { url: 'https://evil.example/' } }, 'me')).toBe(false);
    expect(isTrustedHello({ type: 'zap:hello' }, { id: 'me' }, 'me')).toBe(false);
    expect(isTrustedHello({ type: 'zap:other' }, wa, 'me')).toBe(false);
    expect(isTrustedHello(null, wa, 'me')).toBe(false);
  });
});

describe('answerPing', () => {
  it('whatsappReady depende de #app existir', () => {
    expect(answerPing({ querySelector: () => ({}) }, () => 9)).toEqual({ pong: true, whatsappReady: true, ts: 9 });
    expect(answerPing({ querySelector: () => null }, () => 9)).toEqual({ pong: true, whatsappReady: false, ts: 9 });
  });
});

describe('handleRequest: dom_probe', () => {
  const probeReq = (params?: unknown) => ({ type: 'request' as const, id: 'p1', method: 'dom_probe', ...(params === undefined ? {} : { params }) });
  const okResult = {
    root: 'main',
    tree: { tag: 'div', id: 'main', children: [{ tag: 'span', text: 'aaa' }] },
    stats: { nodesVisited: 2, nodesReturned: 2, truncated: false },
  };

  it('encaminha ao content script com os padrões aplicados e devolve o resultado', async () => {
    let sent: unknown;
    const res = await handleRequest(probeReq({ root: 'main' }), tabs({ sendMessage: async (id, m) => ((sent = [id, m]), okResult) }));
    expect(sent).toEqual([7, { type: CONTENT_PROBE, params: { root: 'main', maxDepth: 40, maxNodes: 4000, collapseRepeats: true } }]);
    expect(res).toEqual({ type: 'response', id: 'p1', ok: true, result: okResult });
  });
  it('sem params usa os padrões', async () => {
    let sent: any;
    await handleRequest(probeReq(), tabs({ sendMessage: async (_id, m) => ((sent = m), okResult) }));
    expect(sent.params).toEqual({ root: 'app', maxDepth: 40, maxNodes: 4000, collapseRepeats: true });
  });
  it('params inválidos: BAD_REQUEST, sem tocar nas abas', async () => {
    const t = tabs({ query: async () => { throw new Error('não deveria'); } });
    for (const p of [{ root: 'html' }, { maxDepth: 500 }, { maxNodes: 0 }, 'x']) {
      expect(await handleRequest(probeReq(p), t)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
  });
  it('sem aba: NO_WHATSAPP_TAB; content script ausente: CONTENT_SCRIPT_UNAVAILABLE', async () => {
    expect(await handleRequest(probeReq(), tabs({ query: async () => [] }))).toMatchObject({ error: { code: 'NO_WHATSAPP_TAB' } });
    expect(await handleRequest(probeReq(), tabs({ sendMessage: async () => { throw new Error('x'); } })))
      .toMatchObject({ error: { code: 'CONTENT_SCRIPT_UNAVAILABLE' } });
  });
  it('erro do content script (raiz ausente) passa adiante com o código', async () => {
    const res = await handleRequest(probeReq({ root: 'main' }), tabs({
      sendMessage: async () => ({ ok: false, error: { code: 'ROOT_NOT_FOUND', message: 'sem main' } }),
    }));
    expect(res).toEqual({ type: 'response', id: 'p1', ok: false, error: { code: 'ROOT_NOT_FOUND', message: 'sem main' } });
  });
  it('resposta fora do formato: INVALID_RESPONSE', async () => {
    for (const bad of [{ hello: 1 }, { ...okResult, tree: { tag: 5 } }, { ...okResult, stats: {} }, null, 'x']) {
      expect(await handleRequest(probeReq(), tabs({ sendMessage: async () => bad }))).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
  });
  it('só a estrutura do formato sai: campos extras do content script são descartados', async () => {
    const res = await handleRequest(probeReq(), tabs({
      sendMessage: async () => ({ ...okResult, innerHTML: '<b>segredo</b>', tree: { tag: 'div', outerHTML: 'segredo', textContent: 'segredo' } }),
    }));
    expect(res).toMatchObject({ ok: true, result: { tree: { tag: 'div' } } });
    expect(JSON.stringify(res)).not.toContain('segredo');
  });
});

describe('handleRequest: list_chats', () => {
  const listReq = (params?: unknown) => ({ type: 'request' as const, id: 'l1', method: 'list_chats', ...(params === undefined ? {} : { params }) });
  const okResult = { chats: [{ name: 'Ana', time: '10:00', preview: 'oi', unread: 2 }], total: 10, scanned: 10, stop: 'end' };

  it('encaminha ao content script com os padrões aplicados', async () => {
    let sent: unknown;
    const res = await handleRequest(listReq(), tabs({ sendMessage: async (_id, m) => ((sent = m), okResult) }));
    expect(sent).toEqual({ type: CONTENT_LIST_CHATS, params: { unreadOnly: false, limit: 20, debug: false } });
    expect(res).toEqual({ type: 'response', id: 'l1', ok: true, result: okResult });
  });

  it('params inválidos: BAD_REQUEST sem tocar nas abas', async () => {
    const res = await handleRequest(listReq({ limit: 500 }), tabs({ query: async () => { throw new Error('não deveria'); } }));
    expect(res).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('erro do content script (BUSY) passa adiante; resultado fora do formato vira INVALID_RESPONSE', async () => {
    const busy = await handleRequest(listReq(), tabs({ sendMessage: async () => ({ ok: false, error: { code: 'BUSY', message: 'x' } }) }));
    expect(busy).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    const bad = await handleRequest(listReq(), tabs({ sendMessage: async () => ({ chats: [{ name: 1 }] }) }));
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_RESPONSE' } });
  });
});

describe('handleRequest: open_chat e read_messages', () => {
  const rq = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'o1', method, ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });

  it('open_chat: encaminha com os padrões e valida o resultado', async () => {
    let sent: unknown;
    const res = await handleRequest(rq('open_chat', { name: 'Ana', index: 3 }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { name: 'Ana', opened: true, extra: 'descartado' }),
    }));
    expect(sent).toEqual({ type: CONTENT_OPEN_CHAT, params: { name: 'Ana', index: 3, allowUnread: false } });
    expect(res).toEqual({ type: 'response', id: 'o1', ok: true, result: { name: 'Ana', opened: true } });
  });

  it('open_chat: params inválidos sem tocar nas abas; CHAT_UNREAD do content script passa adiante', async () => {
    for (const p of [{}, { name: '' }, { name: 'a', index: -1 }, { name: 'a', allowUnread: 'sim' }]) {
      expect(await handleRequest(rq('open_chat', p), noTabs)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    const unread = await handleRequest(rq('open_chat', { name: 'Ana' }), tabs({
      sendMessage: async () => ({ ok: false, error: { code: 'CHAT_UNREAD', message: 'x' } }),
    }));
    expect(unread).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
  });

  it('read_messages: encaminha com os padrões; resultado fora do formato vira INVALID_RESPONSE', async () => {
    let sent: unknown;
    const okResult = { chat: 'Ana', messages: [{ id: 'A1', fromMe: false, text: 'oi', time: '10:00' }], stop: 'limit' };
    const res = await handleRequest(rq('read_messages'), tabs({ sendMessage: async (_id, m) => ((sent = m), okResult) }));
    expect(sent).toEqual({ type: CONTENT_READ_MESSAGES, params: { limit: 30, allowUnread: false, debug: false } });
    expect(res).toEqual({ type: 'response', id: 'o1', ok: true, result: okResult });
    for (const bad of [{ ...okResult, stop: 'end' }, { ...okResult, messages: [{ text: 'sem id' }] }, { ...okResult, messages: [{ id: 'a', edited: false }] }]) {
      expect(await handleRequest(rq('read_messages'), tabs({ sendMessage: async () => bad }))).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
    expect(await handleRequest(rq('read_messages', { limit: 201 }), noTabs)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
  });
});

describe('handleRequest: open_self_chat', () => {
  const rq = (params?: unknown) => ({ type: 'request' as const, id: 's1', method: 'open_self_chat', ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });

  it('encaminha sem parâmetros e valida o resultado; parâmetro extra é BAD_REQUEST sem tocar nas abas', async () => {
    let sent: unknown;
    const res = await handleRequest(rq(), tabs({ sendMessage: async (_id, m) => ((sent = m), { name: 'Fulana', opened: true, extra: 'x' }) }));
    expect(sent).toEqual({ type: CONTENT_OPEN_SELF_CHAT, params: {} });
    expect(res).toEqual({ type: 'response', id: 's1', ok: true, result: { name: 'Fulana', opened: true } });
    expect(await handleRequest(rq({ name: 'x' }), noTabs)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handleRequest(rq(), tabs({ sendMessage: async () => ({ name: 'Fulana', opened: false }) })))
      .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
  });
});

describe('handleRequest: mark_unread', () => {
  const rq = (params?: unknown) => ({ type: 'request' as const, id: 'm1', method: 'mark_unread', ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });

  it('encaminha name e index ao content script e valida o resultado (campos extras saem)', async () => {
    let sent: unknown;
    const res = await handleRequest(rq({ name: 'Ana', index: 3 }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { name: 'Ana', index: 3, markedUnread: true, extra: 'x' }),
    }));
    expect(sent).toEqual({ type: CONTENT_MARK_UNREAD, params: { name: 'Ana', index: 3 } });
    expect(res).toEqual({ type: 'response', id: 'm1', ok: true, result: { name: 'Ana', index: 3, markedUnread: true } });
    const already = await handleRequest(rq({ name: 'Ana' }), tabs({ sendMessage: async () => ({ name: 'Ana', markedUnread: true, alreadyUnread: true, tabHidden: true }) }));
    expect(already).toMatchObject({ ok: true, result: { alreadyUnread: true, tabHidden: true } });
    // Sem confirmação (aba em segundo plano): confirmed e a nota passam pela validação.
    const unconfirmed = { name: 'Ana', markedUnread: true, tabHidden: true, confirmed: false, note: 'não dá para confirmar agora' };
    expect(await handleRequest(rq({ name: 'Ana' }), tabs({ sendMessage: async () => unconfirmed }))).toMatchObject({ ok: true, result: unconfirmed });
  });

  it('mark_read: o resultado não confirmado passa; MARK_READ_FAILED (código próprio) passa adiante', async () => {
    const rr = (params: unknown) => ({ type: 'request' as const, id: 'r1', method: 'mark_read', params });
    const unconfirmed = { name: 'Ana', read: true, tabHidden: true, confirmed: false, note: 'não dá para confirmar agora' };
    expect(await handleRequest(rr({ name: 'Ana' }), tabs({ sendMessage: async () => unconfirmed }))).toMatchObject({ ok: true, result: unconfirmed });
    expect(await handleRequest(rr({ name: 'Ana' }), tabs({ sendMessage: async () => ({ name: 'Ana', read: true, confirmed: true }) })))
      .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    expect(await handleRequest(rr({ name: 'Ana' }), tabs({ sendMessage: async () => ({ ok: false, error: { code: 'MARK_READ_FAILED', message: 'x' } }) })))
      .toMatchObject({ ok: false, error: { code: 'MARK_READ_FAILED' } });
  });

  it('params inválidos são BAD_REQUEST sem tocar nas abas; resultado fora do formato vira INVALID_RESPONSE; erros passam adiante', async () => {
    for (const p of [undefined, {}, { name: '' }, { name: 'x'.repeat(201) }, { name: 'Ana', index: -1 }, { name: 'Ana', allowUnread: true }]) {
      expect(await handleRequest(rq(p), noTabs), JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    for (const bad of [{ name: 'Ana', markedUnread: false }, { name: 'Ana' }, { name: 'Ana', markedUnread: true, alreadyUnread: false }]) {
      expect(await handleRequest(rq({ name: 'Ana' }), tabs({ sendMessage: async () => bad }))).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
    for (const code of ['MENU_ITEM_NOT_FOUND', 'MARK_UNREAD_FAILED', 'CHAT_NOT_FOUND', 'BUSY']) {
      expect(await handleRequest(rq({ name: 'Ana' }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) })))
        .toMatchObject({ ok: false, error: { code } });
    }
  });
});

describe('handleRequest: type_draft e clear_draft', () => {
  const rq = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'd1', method, ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });
  const okResult = { chat: 'Ana', typed: 5, lines: 2, bursts: 4, verified: true, durationMs: 1200, quoting: false };

  it('type_draft: encaminha com CRLF normalizado e allowUnread false; valida o resultado', async () => {
    let sent: unknown;
    const res = await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi\r\nTu' }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { ...okResult, extra: 'descartado' }),
    }));
    expect(sent).toEqual({ type: CONTENT_TYPE_DRAFT, params: { chat: 'Ana', text: 'Oi\nTu', allowUnread: false } });
    expect(res).toEqual({ type: 'response', id: 'd1', ok: true, result: okResult });
    for (const bad of [{ ...okResult, verified: 'sim' }, { ...okResult, tabHidden: false }, { cleared: true }]) {
      expect(await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async () => bad })))
        .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
  });

  it('type_draft: texto longo demais, em branco ou com caractere de controle é BAD_REQUEST sem tocar nas abas (e sem o texto na mensagem)', async () => {
    for (const text of ['x'.repeat(4001), '', '  \n ', 'a\tb', 'a\u{7}b', 'a\u{0}b', 'a\u{85}b']) {
      const res = await handleRequest(rq('type_draft', { chat: 'Ana', text }), noTabs);
      expect(res).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      if (text.length > 3) expect(JSON.stringify(res)).not.toContain(text.slice(0, 3));
    }
    expect(await handleRequest(rq('type_draft', { chat: '', text: 'Oi' }), noTabs)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(await handleRequest(rq('type_draft', { chat: 'Ana' }), noTabs)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    // 4000 caracteres depois de trocar CRLF: vale.
    let sent: any;
    await handleRequest(rq('type_draft', { chat: 'Ana', text: 'a\r\n'.repeat(2000) }), tabs({ sendMessage: async (_id, m) => ((sent = m), okResult) }));
    expect(sent.params.text).toHaveLength(4000);
  });

  it('type_draft: quote vai junto; quoting volta como a extensão mandou (só as chaves conhecidas)', async () => {
    let sent: any;
    const quoting = { id: 'A1', author: 'Ana', text: 'oi' };
    const res = await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi', quote: 'A1' }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { ...okResult, quoting: { ...quoting, html: 'x' } }),
    }));
    expect(sent.params).toEqual({ chat: 'Ana', text: 'Oi', allowUnread: false, quote: 'A1' });
    expect(res).toEqual({ type: 'response', id: 'd1', ok: true, result: { ...okResult, quoting } });
    expect(await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi', quote: 'a b' }), noTabs)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    const { quoting: _q, ...noQuoting } = okResult;
    expect(await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async () => noQuoting })))
      .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
  });

  it('erros do content script passam adiante (DRAFT_EXISTS)', async () => {
    const res = await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({
      sendMessage: async () => ({ ok: false, error: { code: 'DRAFT_EXISTS', message: 'x' } }),
    }));
    expect(res).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS' } });
  });

  it('clear_draft: encaminha e só aceita {cleared: true}', async () => {
    let sent: unknown;
    const res = await handleRequest(rq('clear_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async (_id, m) => ((sent = m), { cleared: true }) }));
    expect(sent).toEqual({ type: CONTENT_CLEAR_DRAFT, params: { chat: 'Ana', text: 'Oi' } });
    expect(res).toEqual({ type: 'response', id: 'd1', ok: true, result: { cleared: true } });
    expect(await handleRequest(rq('clear_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async () => ({ cleared: false }) })))
      .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    expect(await handleRequest(rq('clear_draft', { chat: 'Ana' }), noTabs)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
  });
});

describe('handleRequest: quote_message e cancel_quote', () => {
  const rq = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'q1', method, ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });
  const quoted = { chat: 'Ana', id: 'A1', quoting: { id: 'A1', fromMe: true, text: 'oi' }, via: 'button' };

  it('quote_message: encaminha com allowUnread false e valida o resultado (campos extras saem)', async () => {
    let sent: unknown;
    const res = await handleRequest(rq('quote_message', { chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async (_id, m) => ((sent = m), { ...quoted, extra: 1 }) }));
    expect(sent).toEqual({ type: CONTENT_QUOTE_MESSAGE, params: { chat: 'Ana', id: 'A1', allowUnread: false } });
    expect(res).toEqual({ type: 'response', id: 'q1', ok: true, result: quoted });
    for (const bad of [{ ...quoted, quoting: false }, { ...quoted, alreadyQuoted: false }, { chat: 'Ana', id: 'A1' }]) {
      expect(await handleRequest(rq('quote_message', { chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async () => bad }))).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
    for (const code of ['QUOTE_PENDING', 'QUOTE_MISMATCH', 'QUOTE_FAILED', 'MENU_ITEM_NOT_FOUND', 'MESSAGE_NOT_FOUND', 'BUSY']) {
      expect(await handleRequest(rq('quote_message', { chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) })))
        .toMatchObject({ ok: false, error: { code } });
    }
  });

  it('quote_message: parâmetros inválidos ou a mais são BAD_REQUEST sem tocar nas abas', async () => {
    for (const p of [undefined, {}, { chat: 'Ana' }, { id: 'A1' }, { chat: 'Ana', id: 'a b' }, { chat: 'Ana', id: 'A1', text: 'Oi' }, { chat: 'x'.repeat(201), id: 'A1' }]) {
      expect(await handleRequest(rq('quote_message', p), noTabs), JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
  });

  it('cancel_quote: encaminha e só aceita {cancelled: boolean}', async () => {
    let sent: unknown;
    const res = await handleRequest(rq('cancel_quote', { chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async (_id, m) => ((sent = m), { cancelled: true }) }));
    expect(sent).toEqual({ type: CONTENT_CANCEL_QUOTE, params: { chat: 'Ana', id: 'A1' } });
    await handleRequest(rq('cancel_quote', { chat: 'Ana', id: 'A1', quoting: { author: 'Ana', text: 'oi' } }), tabs({ sendMessage: async (_id, m) => ((sent = m), { cancelled: true }) }));
    expect(sent).toEqual({ type: CONTENT_CANCEL_QUOTE, params: { chat: 'Ana', id: 'A1', quoting: { author: 'Ana', text: 'oi' } } });
    expect(res).toEqual({ type: 'response', id: 'q1', ok: true, result: { cancelled: true } });
    expect(await handleRequest(rq('cancel_quote', { chat: 'Ana' }), tabs({ sendMessage: async () => ({}) }))).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    for (const p of [{}, { chat: 'Ana', extra: 1 }, { chat: 'Ana', id: '' }]) {
      expect(await handleRequest(rq('cancel_quote', p), noTabs)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
  });
});

describe('handleRequest: reload_extension', () => {
  it('responde antes e agenda o reload, sem tocar nas abas', async () => {
    let scheduled = 0;
    const res = await handleRequest(req('reload_extension'), tabs({ query: async () => { throw new Error('não deveria'); } }), {
      scheduleReload: () => { scheduled++; },
    });
    expect(res).toEqual({ type: 'response', id: 'r1', ok: true, result: { reloading: true } });
    expect(scheduled).toBe(1);
  });
  it('sem controle da extensão (ex.: testes antigos), é método desconhecido', async () => {
    const res = await handleRequest(req('reload_extension'), tabs({ query: async () => [] }));
    expect(res).toMatchObject({ ok: false, error: { code: 'UNKNOWN_METHOD' } });
  });
});

describe('ensureContentScripts', () => {
  it('injeta só nas abas sem content script respondendo, pulando descartadas', async () => {
    const injected: number[] = [];
    const n = await ensureContentScripts(
      tabs({
        query: async () => [{ id: 1 }, { id: 2 }, { id: 3, discarded: true }, {}],
        sendMessage: async (id, m) => {
          expect(m).toEqual({ type: CONTENT_PING });
          if (id === 2) throw new Error('sem receptor');
          return { pong: true, whatsappReady: true, ts: 1 };
        },
      }),
      async (id) => { injected.push(id); },
    );
    expect(injected).toEqual([2]);
    expect(n).toBe(1);
  });
  it('falha na injeção ou na consulta não quebra', async () => {
    expect(await ensureContentScripts(tabs({ sendMessage: async () => { throw new Error('x'); } }), async () => { throw new Error('y'); })).toBe(0);
    expect(await ensureContentScripts(tabs({ query: async () => { throw new Error('x'); } }), async () => {})).toBe(0);
  });
});

describe('handleRequest: fila de rascunhos do painel', () => {
  const noTabs = tabs({
    query: async () => { throw new Error('não deveria procurar abas'); },
    sendMessage: async () => { throw new Error('não deveria falar com o content script'); },
  });
  const calls: unknown[][] = [];
  const drafts: DraftMethods = {
    propose: async (p) => (calls.push(['propose', p]), { ok: true, value: { id: 'd1', chat: 'Fulana Teste', queued: 1 } }),
    list: async () => (calls.push(['list']), { drafts: [], sidePanel: true }),
    accept: async (id) => (calls.push(['accept', id]), id === 'd1' ? { ok: true, value: { started: true } } : { ok: false, error: { code: 'DRAFT_NOT_FOUND', message: 'x' } }),
    discard: async (id) => (calls.push(['discard', id]), { ok: true, value: { discarded: true } }),
  };
  const control = { scheduleReload: () => { throw new Error('não'); }, drafts };
  const limiter = { take: async () => { throw new Error('não conta na trava'); } };
  const r = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'q1', method, ...(params === undefined ? {} : { params }) });

  it('atende os 4 métodos sem tocar em abas nem na trava', async () => {
    expect(await handleRequest(r('propose_draft', { chat: 'Fulana Teste', text: 'oi' }), noTabs, control, limiter))
      .toEqual({ type: 'response', id: 'q1', ok: true, result: { id: 'd1', chat: 'Fulana Teste', queued: 1 } });
    expect(await handleRequest(r('list_drafts'), noTabs, control, limiter)).toEqual({ type: 'response', id: 'q1', ok: true, result: { drafts: [], sidePanel: true } });
    expect(await handleRequest(r('accept_draft', { id: 'd1' }), noTabs, control, limiter)).toMatchObject({ ok: true, result: { started: true } });
    expect(await handleRequest(r('accept_draft', { id: 'd2' }), noTabs, control, limiter)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    expect(await handleRequest(r('discard_draft', { id: 'd1' }), noTabs, control, limiter)).toMatchObject({ ok: true, result: { discarded: true } });
    expect(calls).toEqual([['propose', { chat: 'Fulana Teste', text: 'oi' }], ['list'], ['accept', 'd1'], ['accept', 'd2'], ['discard', 'd1']]);
  });

  it('parâmetros inválidos: BAD_REQUEST', async () => {
    for (const [m, p] of [['list_drafts', { x: 1 }], ['accept_draft', {}], ['accept_draft', { id: '../x' }], ['discard_draft', { id: 5 }]] as const) {
      expect(await handleRequest(r(m, p), noTabs, control, limiter)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
  });

  it('sem a fila injetada (content script não atende): UNKNOWN_METHOD', async () => {
    expect(await handleRequest(r('list_drafts'), noTabs)).toMatchObject({ ok: false, error: { code: 'UNKNOWN_METHOD' } });
  });

  it('a fila que lança vira INTERNAL', async () => {
    const broken = { scheduleReload: () => {}, drafts: { ...drafts, list: async () => { throw new Error('segredo'); } } };
    const res = await handleRequest(r('list_drafts'), noTabs, broken);
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify(res)).not.toContain('segredo');
  });
});
