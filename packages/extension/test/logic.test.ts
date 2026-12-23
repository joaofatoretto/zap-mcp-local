import { describe, expect, it } from 'vitest';
import { createDraftQueue } from '../src/drafts';
import { createSendQueue } from '../src/sends';
import { CONTENT_DOWNLOAD_AUDIO, CONTENT_SAVE_CONTACT, CONTENT_CHECK_NEW_CHAT, CONTENT_LOOKUP_NUMBER, CONTENT_OPEN_NUMBER, CONTENT_SEND_DRAFT, CONTENT_CANCEL_QUOTE, isNoReceiverError, CONTENT_CLEAR_DRAFT, CONTENT_LIST_CHATS, CONTENT_MARK_UNREAD, CONTENT_OPEN_CHAT, CONTENT_OPEN_CONTACT, CONTENT_OPEN_SELF_CHAT, CONTENT_PING, CONTENT_PROBE, CONTENT_QUOTE_MESSAGE, CONTENT_READ_MESSAGES, CONTENT_TYPE_DRAFT, answerPing, backoffDelay, ensureContentScripts, handleRequest, isTrustedHello } from '../src/logic';
import type { DraftMethods, NumberMethods, SendMethods, TabsApi } from '../src/logic';

const noReload = async () => ({ ok: true as const, value: { reloading: true as const } });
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
  it('só abas descartadas pelo Chrome (sessão 0.7): WHATSAPP_TAB_DISCARDED, sem mandar nada nem acordar', async () => {
    const boom = async () => { throw new Error('não deveria'); };
    const t = tabs({ query: async () => [{ id: 1, discarded: true }], sendMessage: boom, wake: boom });
    for (const m of ['ping', 'list_chats']) expect(await handleRequest(req(m), t)).toMatchObject({ ok: false, error: { code: 'WHATSAPP_TAB_DISCARDED' } });
  });
  it('wake_tab: acorda uma só, a usada por último; com uma aba viva não mexe em nada; sem aba, NO_WHATSAPP_TAB', async () => {
    const woken: number[] = [];
    const wake = async (id: number) => void woken.push(id);
    const run = (found: { id?: number; discarded?: boolean; lastAccessed?: number }[], over: Partial<TabsApi> = {}) =>
      handleRequest(req('wake_tab'), tabs({ query: async () => found, sendMessage: async () => { throw new Error('não deveria'); }, wake, ...over }));
    expect(await run([{ id: 1, discarded: true, lastAccessed: 5 }, { id: 2, discarded: true, lastAccessed: 9 }])).toMatchObject({ ok: true, result: { woken: true } });
    expect(woken).toEqual([2]);
    expect(await run([{ id: 1, discarded: true }, { id: 3 }])).toMatchObject({ ok: true, result: { woken: false } });
    expect(await run([])).toMatchObject({ ok: false, error: { code: 'NO_WHATSAPP_TAB' } });
    expect(await run([{ id: 1, discarded: true }], { wake: async () => { throw new Error('x'); } })).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(woken).toEqual([2]);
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
    expect(sent).toEqual({ type: CONTENT_LIST_CHATS, params: { unreadOnly: false, unreadFilter: false, startIndex: 0, limit: 20, debug: false } });
    expect(res).toEqual({ type: 'response', id: 'l1', ok: true, result: okResult });
  });

  it('unreadFilter (sessão 1.5) chega ao content script', async () => {
    let sent: any;
    await handleRequest(listReq({ unreadOnly: true, unreadFilter: true, limit: 200, startIndex: 95 }), tabs({ sendMessage: async (_id, m) => ((sent = m), okResult) }));
    expect(sent.params).toEqual({ unreadOnly: true, unreadFilter: true, startIndex: 95, limit: 200, debug: false });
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
    expect(sent).toEqual({ type: CONTENT_OPEN_CHAT, params: { name: 'Ana', index: 3, allowUnread: false, allowMarked: false, verifyRow: false } });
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

describe('handleRequest: open_contact (sessão 4.2)', () => {
  const rq = (params?: unknown) => ({ type: 'request' as const, id: 'c1', method: 'open_contact', ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });

  it('encaminha o nome ao content script, conta na trava e valida o resultado (campos extras saem)', async () => {
    let sent: unknown;
    const taken: (string | undefined)[] = [];
    const limiter = { take: async (m?: string) => (taken.push(m), { ok: true as const }) };
    const res = await handleRequest(rq({ name: 'Bruno Teste' }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { name: 'Bruno Teste', opened: true, extra: 'x' }),
    }), undefined, limiter);
    expect(sent).toEqual({ type: CONTENT_OPEN_CONTACT, params: { name: 'Bruno Teste' } });
    expect(taken).toEqual(['open_contact']);
    expect(res).toEqual({ type: 'response', id: 'c1', ok: true, result: { name: 'Bruno Teste', opened: true } });
    expect(await handleRequest(rq({ name: 'Bruno Teste' }), tabs({ sendMessage: async () => ({ name: 'Bruno Teste', opened: false }) })))
      .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    // Os erros do content script passam adiante.
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD', 'BUSY']) {
      expect(await handleRequest(rq({ name: 'Bruno Teste' }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) })))
        .toMatchObject({ ok: false, error: { code } });
    }
  });

  it('trava cheia: RATE_LIMITED sem mandar nada à aba', async () => {
    let sent = 0;
    const res = await handleRequest(rq({ name: 'Bruno Teste' }), tabs({ sendMessage: async () => (sent++, { name: 'x', opened: true }) }), undefined,
      { take: async () => ({ ok: false, message: 'devagar' }) });
    expect(res).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(sent).toBe(0);
  });

  it('params inválidos (número, @, controle, extra) são BAD_REQUEST sem tocar nas abas nem na trava, sem o nome na mensagem', async () => {
    const limiter = { take: async () => { throw new Error('não deveria contar'); } };
    const bad = [undefined, {}, { name: '' }, { name: '+55 11 90000-0000' }, { name: '@bruno' }, { name: 'Bruno\nTeste' }, { name: 'Bruno Teste', index: 0 }, { name: 'Bruno Teste', allowUnread: true }];
    for (const p of bad) {
      const res = await handleRequest(rq(p), noTabs, undefined, limiter);
      expect(res, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(res)).not.toContain('bruno');
      expect(JSON.stringify(res)).not.toContain('90000');
    }
  });
});

describe('handleRequest: check_new_chat (sessão 4.6)', () => {
  const rq = (params?: unknown) => ({ type: 'request' as const, id: 'k1', method: 'check_new_chat', ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });

  it('encaminha o nome ao content script, conta na trava e valida o resultado (campos extras saem; fora do formato: INVALID_RESPONSE)', async () => {
    let sent: unknown;
    const taken: (string | undefined)[] = [];
    const limiter = { take: async (m?: string) => (taken.push(m), { ok: true as const }) };
    const res = await handleRequest(rq({ name: 'Bruno Teste' }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { existing: true, extra: 'x' }),
    }), undefined, limiter);
    expect(sent).toEqual({ type: CONTENT_CHECK_NEW_CHAT, params: { name: 'Bruno Teste' } });
    expect(taken).toEqual(['check_new_chat']);
    expect(res).toEqual({ type: 'response', id: 'k1', ok: true, result: { existing: true } });
    for (const bad of [{}, { existing: 'sim' }, { chats: [] }]) {
      expect(await handleRequest(rq({ name: 'Bruno Teste' }), tabs({ sendMessage: async () => bad })), JSON.stringify(bad))
        .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY', 'SEARCH_INTERRUPTED', 'BUSY']) {
      expect(await handleRequest(rq({ name: 'Bruno Teste' }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) })))
        .toMatchObject({ ok: false, error: { code } });
    }
  });

  it('params inválidos (número, @, controle, extra) são BAD_REQUEST sem tocar nas abas nem na trava, sem o nome na mensagem', async () => {
    const limiter = { take: async () => { throw new Error('não deveria contar'); } };
    const bad = [undefined, {}, { name: '' }, { name: '+55 11 90000-0000' }, { name: '@bruno' }, { name: 'Bruno\nTeste' }, { name: 'Bruno Teste', index: 0 }];
    for (const p of bad) {
      const res = await handleRequest(rq(p), noTabs, undefined, limiter);
      expect(res, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(res)).not.toContain('bruno');
      expect(JSON.stringify(res)).not.toContain('90000');
    }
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
    expect(sent).toEqual({ type: CONTENT_TYPE_DRAFT, params: { chat: 'Ana', text: 'Oi\nTu', allowUnread: false, emojiConversion: false } });
    expect(res).toEqual({ type: 'response', id: 'd1', ok: true, result: okResult });
    for (const bad of [{ ...okResult, verified: 'sim' }, { ...okResult, tabHidden: false }, { cleared: true }]) {
      expect(await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async () => bad })))
        .toMatchObject({ error: { code: 'DRAFT_INTERRUPTED' } });
    }
  });

  it('type_draft sem resposta (sessão 4.10): a aba que recarregou ou falhou no meio pode ter ficado com texto; nunca digita em outra aba', async () => {
    const tried: number[] = [];
    const two = { query: async () => [{ id: 1, active: true }, { id: 2 }] };
    const lost = await handleRequest(rq('type_draft', { chat: 'Ana', text: 'segredo' }), tabs({
      ...two, sendMessage: async (id) => { tried.push(id); throw new Error('The message port closed before a response was received.'); },
    }));
    expect(lost).toMatchObject({ error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('pode ter ficado') } });
    expect(JSON.stringify(lost)).not.toContain('segredo');
    expect(tried).toEqual([1]);
    const broke = await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async () => ({ ok: false, error: { code: 'INTERNAL', message: 'x' } }) }));
    expect(broke).toMatchObject({ error: { code: 'DRAFT_INTERRUPTED' } });
    // Ninguém recebeu na primeira aba (sem content script): a próxima ainda vale.
    const next = await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({
      ...two, sendMessage: async (id) => { if (id === 1) throw new Error('Could not establish connection. Receiving end does not exist.'); return okResult; },
    }));
    expect(next).toMatchObject({ ok: true });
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
    expect(sent.params).toEqual({ chat: 'Ana', text: 'Oi', allowUnread: false, emojiConversion: false, quote: 'A1' });
    expect(res).toEqual({ type: 'response', id: 'd1', ok: true, result: { ...okResult, quoting } });
    expect(await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi', quote: 'a b' }), noTabs)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    const { quoting: _q, ...noQuoting } = okResult;
    expect(await handleRequest(rq('type_draft', { chat: 'Ana', text: 'Oi' }), tabs({ sendMessage: async () => noQuoting })))
      .toMatchObject({ error: { code: 'DRAFT_INTERRUPTED' } });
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

describe('handleRequest: download_audio (sessão 5.2)', () => {
  const rq = (params?: unknown) => ({ type: 'request' as const, id: 'a1', method: 'download_audio', ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });
  const done = { chat: 'Ana', id: 'A1', fromMe: false, duration: '0:12', via: 'button' };

  it('encaminha com allowUnread false e valida o resultado (campos extras saem)', async () => {
    let sent: unknown;
    const res = await handleRequest(rq({ chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async (_id, m) => ((sent = m), { ...done, extra: 1 }) }));
    expect(sent).toEqual({ type: CONTENT_DOWNLOAD_AUDIO, params: { chat: 'Ana', id: 'A1', allowUnread: false } });
    expect(CONTENT_DOWNLOAD_AUDIO).toBe('zap:downloadAudio');
    expect(res).toEqual({ type: 'response', id: 'a1', ok: true, result: done });
    const flags = { ...done, menuLeftOpen: true, playStateChanged: true, tabHidden: true, via: 'contextmenu' };
    expect(await handleRequest(rq({ chat: 'Ana', id: 'A1', allowUnread: true }), tabs({ sendMessage: async () => flags }))).toMatchObject({ ok: true, result: flags });
    for (const bad of [{ ...done, via: 'teclado' }, { ...done, playStateChanged: false }, { ...done, menuLeftOpen: false }, { chat: 'Ana' }]) {
      expect(await handleRequest(rq({ chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async () => bad })), JSON.stringify(bad)).toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
    for (const code of ['NOT_A_VOICE_MESSAGE', 'DOWNLOAD_FAILED', 'MENU_ITEM_NOT_FOUND', 'MESSAGE_NOT_FOUND', 'CHAT_MISMATCH', 'CHAT_UNREAD', 'BUSY']) {
      expect(await handleRequest(rq({ chat: 'Ana', id: 'A1' }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) })))
        .toMatchObject({ ok: false, error: { code } });
    }
  });

  it('parâmetros inválidos ou a mais são BAD_REQUEST sem tocar nas abas', async () => {
    for (const p of [undefined, {}, { chat: 'Ana' }, { id: 'A1' }, { chat: 'Ana', id: 'a b' }, { chat: 'Ana', id: 'A1', path: '/tmp' }, { chat: 'x'.repeat(201), id: 'A1' }, { chat: 'Ana', id: 'A1', allowUnread: 'sim' }]) {
      const res = await handleRequest(rq(p), noTabs);
      expect(res, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(res)).not.toContain('Ana');
    }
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
    const scheduled: boolean[] = [];
    const res = await handleRequest(req('reload_extension'), tabs({ query: async () => { throw new Error('não deveria'); } }), {
      reload: async (force) => { scheduled.push(force); return { ok: true, value: { reloading: true, kept: { drafts: 1, sends: 0 } } }; },
    });
    expect(res).toEqual({ type: 'response', id: 'r1', ok: true, result: { reloading: true, kept: { drafts: 1, sends: 0 } } });
    expect(scheduled).toEqual([false]);
  });
  it('a recusa (ação em andamento, fila que se perderia) volta como erro; parâmetros estranhos não recarregam', async () => {
    const refuse = { reload: async () => ({ ok: false as const, error: { code: 'BUSY', message: 'ocupada' } }) };
    expect(await handleRequest(req('reload_extension'), tabs({}), refuse)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    const never = { reload: async () => { throw new Error('não deveria'); } };
    expect(await handleRequest({ ...req('reload_extension'), params: { force: 1 } }, tabs({}), never)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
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
  const control = { reload: async () => { throw new Error('não'); }, drafts };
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
    const broken = { reload: noReload, drafts: { ...drafts, list: async () => { throw new Error('segredo'); } } };
    const res = await handleRequest(r('list_drafts'), noTabs, broken);
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify(res)).not.toContain('segredo');
  });
});

describe('handleRequest: send_draft e list_sends (sessão 4.1)', () => {
  const ticket = 'ticket-000000000001';
  const r = (method: string, params?: unknown) => ({ type: 'request' as const, id: 's1', method, ...(params === undefined ? {} : { params }) });
  const sentOk = { chat: 'Fulana Teste', sent: true, verified: true, durationMs: 1500 };
  function sendsFake(allow: boolean) {
    const authorized: unknown[] = [];
    const sends: SendMethods = {
      authorize: async (p) => {
        authorized.push(p);
        return allow
          ? { ok: true, value: { chat: 'Fulana Teste', text: 'texto da fila', quoting: true, emojiConversion: false, quote: 'XYZ123QUOTE01' } }
          : { ok: false, error: { code: 'SEND_NOT_AUTHORIZED', message: 'Envio sem autorização do painel: nada foi enviado.' } };
      },
      list: async () => ({ sends: [], today: { day: '2026-03-12', count: 2, cap: 50 } }),
    };
    return { sends, authorized };
  }
  const noTabs = tabs({
    query: async () => { throw new Error('não deveria procurar abas'); },
    sendMessage: async () => { throw new Error('não deveria falar com o content script'); },
  });

  it('sem a fila de envios: SEND_NOT_AUTHORIZED, nada vai à aba', async () => {
    expect(await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), noTabs)).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), noTabs, { reload: noReload }))
      .toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
  });

  it('isNoReceiverError', () => {
    expect(isNoReceiverError(new Error('Could not establish connection. Receiving end does not exist.'))).toBe(true);
    expect(isNoReceiverError(new Error('The message port closed before a response was received.'))).toBe(false);
    expect(isNoReceiverError(undefined)).toBe(false);
  });

  it('parâmetros fora do formato: SEND_NOT_AUTHORIZED na hora, sem aba, sem trava e sem chamar o authorize', async () => {
    const { sends, authorized } = sendsFake(true);
    const limiter = { take: async () => { throw new Error('não deveria contar'); } };
    for (const p of [{ chat: 'Fulana Teste', ticket, text: 'texto do rpc' }, { chat: 'Fulana Teste' }, { chat: 'Fulana Teste', ticket: 'curto' }]) {
      const res = await handleRequest(r('send_draft', p), noTabs, { reload: noReload, sends }, limiter);
      expect(res).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
      expect(JSON.stringify(res)).not.toContain('texto do rpc');
    }
    expect(authorized).toEqual([]);
  });

  it('authorize roda depois da aba e da trava: sem aba ou com a trava recusando, o bilhete e o teto não são gastos', async () => {
    const { sends, authorized } = sendsFake(true);
    const control = { reload: noReload, sends };
    expect(await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({ query: async () => [] }), control))
      .toMatchObject({ ok: false, error: { code: 'NO_WHATSAPP_TAB' } });
    expect(await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({ sendMessage: async () => { throw new Error('não deveria'); } }),
      control, { take: async () => ({ ok: false, message: 'devagar' }) })).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(authorized).toEqual([]);
  });

  it('não autorizado: o erro passa, nada vai à aba, sem repetir o bilhete', async () => {
    const { sends, authorized } = sendsFake(false);
    const order: string[] = [];
    const limiter = { take: async () => (order.push('trava'), { ok: true as const }) };
    const res = await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }),
      tabs({ query: async () => (order.push('aba'), [{ id: 7 }]), sendMessage: async () => { throw new Error('não deveria'); } }),
      { reload: noReload, sends: { ...sends, authorize: async (p) => (order.push('authorize'), sends.authorize(p)) } }, limiter);
    expect(res).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    expect(JSON.stringify(res)).not.toContain(ticket);
    expect(order).toEqual(['aba', 'trava', 'authorize']);
    expect(authorized).toEqual([{ chat: 'Fulana Teste', ticket }]);
  });

  it('autorizado: manda à aba o texto da fila (não o do RPC), passa pela trava e confere o resultado', async () => {
    const { sends } = sendsFake(true);
    let sent: unknown;
    const taken: (string | undefined)[] = [];
    const limiter = { take: async (m?: string) => (taken.push(m), { ok: true as const }) };
    const res = await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({ sendMessage: async (_id, m) => ((sent = m), { ...sentOk, extra: 1 }) }), { reload: noReload, sends }, limiter);
    expect(sent).toEqual({ type: CONTENT_SEND_DRAFT, params: { chat: 'Fulana Teste', text: 'texto da fila', quoting: true, emojiConversion: false, quote: 'XYZ123QUOTE01' } });
    expect(taken).toEqual(['send_draft']);
    expect(res).toEqual({ type: 'response', id: 's1', ok: true, result: sentOk });
    for (const bad of [{ ...sentOk, sent: false }, { chat: 'Fulana Teste' }, { ...sentOk, tabHidden: false }]) {
      expect(await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({ sendMessage: async () => bad }), { reload: noReload, sends }))
        .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    }
    expect(await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({ sendMessage: async () => ({ ok: false, error: { code: 'SEND_MISMATCH', message: 'x' } }) }), { reload: noReload, sends }))
      .toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
  });

  it('uma aba só: passa para a próxima só quando ninguém recebeu; outra falha no meio é CONTENT_SCRIPT_UNAVAILABLE na hora', async () => {
    const { sends } = sendsFake(true);
    const control = { reload: noReload, sends };
    const two = async () => [{ id: 1, active: true }, { id: 2 }];
    let tried: number[] = [];
    const noReceiver = await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({
      query: two,
      sendMessage: async (id) => {
        tried.push(id);
        if (id === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
        return sentOk;
      },
    }), control);
    expect(tried).toEqual([1, 2]);
    expect(noReceiver).toMatchObject({ ok: true, result: sentOk });
    tried = [];
    const closed = await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({
      query: two,
      sendMessage: async (id) => {
        tried.push(id);
        throw new Error('The message port closed before a response was received.');
      },
    }), control);
    expect(tried).toEqual([1]);
    expect(closed).toMatchObject({ ok: false, error: { code: 'CONTENT_SCRIPT_UNAVAILABLE', message: expect.stringContaining('não dá para saber se a mensagem saiu') } });
    // Os outros métodos continuam tentando a próxima aba.
    tried = [];
    await handleRequest(req('ping'), tabs({ query: two, sendMessage: async (id) => { tried.push(id); if (id === 1) throw new Error('port closed'); return { pong: true, whatsappReady: true, ts: 1 }; } }));
    expect(tried).toEqual([1, 2]);
  });

  it('authorize que lança: SEND_NOT_AUTHORIZED; list_sends que lança: INTERNAL', async () => {
    const sends: SendMethods = { authorize: async () => { throw new Error('segredo'); }, list: async () => { throw new Error('segredo'); } };
    const res = await handleRequest(r('send_draft', { chat: 'Fulana Teste', ticket }), tabs({ sendMessage: async () => { throw new Error('não deveria'); } }), { reload: noReload, sends });
    expect(res).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
    const list = await handleRequest(r('list_sends'), noTabs, { reload: noReload, sends });
    expect(list).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify([res, list])).not.toContain('segredo');
  });

  it('list_sends: sem aba e sem contar; parâmetros: BAD_REQUEST; sem a fila: UNKNOWN_METHOD', async () => {
    const { sends } = sendsFake(true);
    const limiter = { take: async () => { throw new Error('não conta'); } };
    expect(await handleRequest(r('list_sends'), noTabs, { reload: noReload, sends }, limiter))
      .toEqual({ type: 'response', id: 's1', ok: true, result: { sends: [], today: { day: '2026-03-12', count: 2, cap: 50 } } });
    expect(await handleRequest(r('list_sends', { x: 1 }), noTabs, { reload: noReload, sends }, limiter)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handleRequest(r('list_sends'), noTabs)).toMatchObject({ ok: false, error: { code: 'UNKNOWN_METHOD' } });
  });
});

describe('handleRequest: lookup_number e open_number (sessão 4.3)', () => {
  // Dados inventados: números só das faixas reservadas para ficção.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const rq = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'n1', method, ...(params === undefined ? {} : { params }) });
  const noTabs = tabs({ query: async () => { throw new Error('não deveria'); } });
  function numbersFake(over: Partial<NumberMethods> = {}) {
    const order: string[] = [];
    const recorded: unknown[] = [];
    const numbers: NumberMethods = {
      takeLookup: async () => (order.push('teto'), { ok: true, value: { count: 1, cap: 10 } }),
      record: async (n, p) => void recorded.push([n, p]),
      ...over,
    };
    return { numbers, order, recorded, control: { reload: noReload, numbers } };
  }

  it('lookup_number: aba, trava, teto do dia (antes da aba), content script, resultado validado e guardado', async () => {
    const f = numbersFake();
    let sent: unknown;
    const limiter = { take: async (m?: string) => (f.order.push('trava:' + m), { ok: true as const }) };
    const res = await handleRequest(rq('lookup_number', { number: UK }), tabs({
      query: async () => (f.order.push('aba'), [{ id: 7 }]),
      sendMessage: async (_id, m) => ((sent = m), f.order.push('content'), { number: UK, profile: PROFILE, extra: 1 }),
    }), f.control, limiter);
    expect(f.order).toEqual(['aba', 'trava:lookup_number', 'teto', 'content']);
    expect(sent).toEqual({ type: CONTENT_LOOKUP_NUMBER, params: { number: UK } });
    expect(res).toEqual({ type: 'response', id: 'n1', ok: true, result: { number: UK, profile: PROFILE } });
    expect(f.recorded).toEqual([[UK, PROFILE]]);
  });

  it('lookup_number no teto: o erro do teto, sem mandar nada à aba nem guardar', async () => {
    const f = numbersFake({ takeLookup: async () => ({ ok: false, error: { code: 'NUMBER_LOOKUP_CAP', message: 'teto' } }) });
    let sent = 0;
    const res = await handleRequest(rq('lookup_number', { number: UK }), tabs({ sendMessage: async () => (sent++, { number: UK, profile: PROFILE }) }), f.control);
    expect(res).toMatchObject({ ok: false, error: { code: 'NUMBER_LOOKUP_CAP' } });
    expect(sent).toBe(0);
    expect(f.recorded).toEqual([]);
    // O teto que lança também recusa.
    const g = numbersFake({ takeLookup: async () => { throw new Error('disco'); } });
    expect(await handleRequest(rq('lookup_number', { number: UK }), tabs({ sendMessage: async () => (sent++, { number: UK, profile: PROFILE }) }), g.control))
      .toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(sent).toBe(0);
  });

  it('lookup_number sem aba ou com a trava cheia não gasta o teto', async () => {
    const f = numbersFake();
    expect(await handleRequest(rq('lookup_number', { number: UK }), tabs({ query: async () => [] }), f.control)).toMatchObject({ error: { code: 'NO_WHATSAPP_TAB' } });
    expect(await handleRequest(rq('lookup_number', { number: UK }), tabs({}), f.control, { take: async () => ({ ok: false, message: 'devagar' }) }))
      .toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(f.order).toEqual([]);
  });

  it('lookup_number sem o registro de consultas: recusa sem tocar nas abas', async () => {
    expect(await handleRequest(rq('lookup_number', { number: UK }), noTabs)).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(await handleRequest(rq('lookup_number', { number: UK }), noTabs, { reload: noReload })).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('só guarda um resultado válido e do número pedido; erros do content script passam sem guardar', async () => {
    const f = numbersFake();
    for (const bad of [{ number: '+12025550123', profile: PROFILE }, { number: UK }, { number: UK, profile: { title: '' } }, { number: '+44 7700 900123', profile: PROFILE }]) {
      expect(await handleRequest(rq('lookup_number', { number: UK }), tabs({ sendMessage: async () => bad }), f.control), JSON.stringify(bad))
        .toMatchObject({ ok: false, error: { code: 'INVALID_RESPONSE' } });
    }
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'CONTACT_SEARCH_FAILED', 'BUSY']) {
      expect(await handleRequest(rq('lookup_number', { number: UK }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) }), f.control))
        .toMatchObject({ ok: false, error: { code } });
    }
    expect(f.recorded).toEqual([]);
    // Não conseguiu guardar: erro (o rascunho seria recusado), sem o número.
    const g = numbersFake({ record: async () => { throw new Error('disco'); } });
    const res = await handleRequest(rq('lookup_number', { number: UK }), tabs({ sendMessage: async () => ({ number: UK, profile: PROFILE }) }), g.control);
    expect(res).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify(res)).not.toMatch(/7700|900123|Clínica/);
  });

  it('lookup_number: params inválidos são BAD_REQUEST sem tocar nas abas, na trava nem no teto, sem o número na mensagem', async () => {
    const f = numbersFake();
    const limiter = { take: async () => { throw new Error('não deveria contar'); } };
    for (const p of [undefined, {}, { number: '' }, { number: '+44 7700 900123' }, { number: '447700900123' }, { number: '+55119000000000' }, { number: '+5511800000000' }, { number: UK, extra: 1 }, { name: 'Fulana' }]) {
      const res = await handleRequest(rq('lookup_number', p), noTabs, f.control, limiter);
      expect(res, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(res)).not.toMatch(/7700|900123|90000/);
    }
    expect(f.order).toEqual([]);
  });

  it('open_number: encaminha número e perfil, conta na trava e valida o resultado; nunca guarda consulta', async () => {
    const f = numbersFake();
    let sent: unknown;
    const taken: (string | undefined)[] = [];
    const limiter = { take: async (m?: string) => (taken.push(m), { ok: true as const }) };
    const res = await handleRequest(rq('open_number', { number: UK, profile: PROFILE }), tabs({
      sendMessage: async (_id, m) => ((sent = m), { name: '+44 7700 900123', opened: true, extra: 1 }),
    }), f.control, limiter);
    expect(sent).toEqual({ type: CONTENT_OPEN_NUMBER, params: { number: UK, profile: PROFILE } });
    expect(taken).toEqual(['open_number']);
    expect(res).toEqual({ type: 'response', id: 'n1', ok: true, result: { name: '+44 7700 900123', opened: true } });
    expect(f.order).toEqual([]);
    expect(f.recorded).toEqual([]);
    expect(await handleRequest(rq('open_number', { number: UK, profile: PROFILE }), tabs({ sendMessage: async () => ({ name: 'x', opened: false }) })))
      .toMatchObject({ error: { code: 'INVALID_RESPONSE' } });
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'CONTACT_SEARCH_FAILED']) {
      expect(await handleRequest(rq('open_number', { number: UK, profile: PROFILE }), tabs({ sendMessage: async () => ({ ok: false, error: { code, message: 'x' } }) })))
        .toMatchObject({ ok: false, error: { code } });
    }
    const limiterNo = { take: async () => { throw new Error('não deveria contar'); } };
    for (const p of [{ number: UK }, { profile: PROFILE }, { number: '+44 7700 900123', profile: PROFILE }, { number: UK, profile: { title: '' } }, { number: UK, profile: PROFILE, extra: 1 }]) {
      const r = await handleRequest(rq('open_number', p), noTabs, undefined, limiterNo);
      expect(r, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toMatch(/7700|900123|Clínica/);
    }
  });

  it('check_new_chat aceita {number} canônico e encaminha ao content script; inválido é BAD_REQUEST genérico, sem o número', async () => {
    let sent: unknown;
    const res = await handleRequest(rq('check_new_chat', { number: UK }), tabs({ sendMessage: async (_id, m) => ((sent = m), { existing: false }) }));
    expect(sent).toEqual({ type: CONTENT_CHECK_NEW_CHAT, params: { number: UK } });
    expect(res).toMatchObject({ ok: true, result: { existing: false } });
    // Com o título do perfil confirmado (sessão 4.3), que vai junto ao content script.
    await handleRequest(rq('check_new_chat', { number: UK, title: 'Clínica Exemplo' }), tabs({ sendMessage: async (_id, m) => ((sent = m), { existing: false }) }));
    expect(sent).toEqual({ type: CONTENT_CHECK_NEW_CHAT, params: { number: UK, title: 'Clínica Exemplo' } });
    for (const p of [{ number: '+44 7700 900123' }, { number: UK, name: 'Fulana Teste' }, { number: UK, title: '' }, { name: 'Fulana Teste', title: 'Fulana Teste' }]) {
      const r = await handleRequest(rq('check_new_chat', p), noTabs);
      expect(r).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toMatch(/7700|900123|Fulana/);
    }
  });
});

describe('handleRequest: save_contact (sessão 4.4)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nome claramente inventado.
  const UK = '+447700900123';
  const NAME = 'Fulano de Tal Dentista';
  const ticket = 'ticket-000000000001';
  const rq = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'c1', method, ...(params === undefined ? {} : { params }) });
  const saved = { saved: true, name: NAME, synced: true };
  function sendsFake(allow: boolean) {
    const asked: unknown[] = [];
    const sends: SendMethods = {
      authorize: async () => { throw new Error('não deveria autorizar envio'); },
      authorizeSave: async (p) => {
        asked.push(p);
        return allow
          ? { ok: true, value: { chat: '+44 7700 900123', number: UK, name: NAME, sync: true } }
          : { ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED', message: 'Salvar contato sem um envio aprovado com esse pedido em andamento: nada foi salvo.' } };
      },
      list: async () => ({ sends: [], today: { day: '2026-03-12', count: 0, cap: 20 } }),
    };
    return { sends, asked };
  }
  const noTabs = tabs({
    query: async () => { throw new Error('não deveria procurar abas'); },
    sendMessage: async () => { throw new Error('não deveria falar com o content script'); },
  });

  it('sem a fila de envios, sem authorizeSave ou com parâmetros fora do formato: CONTACT_SAVE_NOT_AUTHORIZED na hora, sem aba nem trava', async () => {
    const limiter = { take: async () => { throw new Error('não deveria contar'); } };
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), noTabs)).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    const { authorizeSave: _a, ...withoutSave } = sendsFake(true).sends;
    void _a;
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), noTabs, { reload: noReload, sends: withoutSave }, limiter))
      .toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    const { sends, asked } = sendsFake(true);
    for (const p of [{ chat: '+44 7700 900123' }, { chat: '+44 7700 900123', ticket, number: '+447700900999', name: 'Outro Nome' }, { chat: '+44 7700 900123', ticket: 'curto' }]) {
      const res = await handleRequest(rq('save_contact', p), noTabs, { reload: noReload, sends }, limiter);
      expect(res, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
      expect(JSON.stringify(res)).not.toMatch(/Outro Nome|900999|ticket-/);
    }
    expect(asked).toEqual([]);
  });

  it('recusa da fila: o erro passa, nada vai à aba; ordem aba, trava, authorizeSave; conta como uma ação', async () => {
    const { sends, asked } = sendsFake(false);
    const order: string[] = [];
    const taken: (string | undefined)[] = [];
    const limiter = { take: async (m?: string) => (order.push('trava'), taken.push(m), { ok: true as const }) };
    const res = await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }),
      tabs({ query: async () => (order.push('aba'), [{ id: 7 }]), sendMessage: async () => { throw new Error('não deveria tocar a aba'); } }),
      { reload: noReload, sends: { ...sends, authorizeSave: async (p) => (order.push('authorizeSave'), sends.authorizeSave!(p)) } }, limiter);
    expect(res).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    expect(JSON.stringify(res)).not.toContain(ticket);
    expect(order).toEqual(['aba', 'trava', 'authorizeSave']);
    expect(taken).toEqual(['save_contact']);
    expect(asked).toEqual([{ chat: '+44 7700 900123', ticket }]);
  });

  it('sem aba ou com a trava recusando: a vez de salvar não é gasta', async () => {
    const { sends, asked } = sendsFake(true);
    const control = { reload: noReload, sends };
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({ query: async () => [] }), control))
      .toMatchObject({ ok: false, error: { code: 'NO_WHATSAPP_TAB' } });
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({ sendMessage: async () => { throw new Error('não deveria'); } }),
      control, { take: async () => ({ ok: false, message: 'devagar' }) })).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(asked).toEqual([]);
  });

  it('autorizado: manda à aba a conversa, o número e o nome da fila (não do RPC) e confere o resultado', async () => {
    const { sends } = sendsFake(true);
    let sent: unknown;
    const res = await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({ sendMessage: async (_id, m) => ((sent = m), saved) }), { reload: noReload, sends });
    expect(sent).toEqual({ type: CONTENT_SAVE_CONTACT, params: { chat: '+44 7700 900123', number: UK, name: NAME, sync: true } });
    expect(CONTENT_SAVE_CONTACT).toBe('zap:saveContact');
    expect(res).toEqual({ type: 'response', id: 'c1', ok: true, result: saved });
    for (const bad of [{ saved: false, name: NAME }, { saved: true }, { saved: true, name: '' }]) {
      expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({ sendMessage: async () => bad }), { reload: noReload, sends }))
        .toMatchObject({ ok: false, error: { code: 'INVALID_RESPONSE' } });
    }
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({ sendMessage: async () => ({ ok: false, error: { code: 'CONTACT_EXISTS', message: 'x' } }) }), { reload: noReload, sends }))
      .toMatchObject({ ok: false, error: { code: 'CONTACT_EXISTS' } });
  });

  it('authorizeSave que lança: CONTACT_SAVE_NOT_AUTHORIZED; uma aba só (falha no meio é CONTENT_SCRIPT_UNAVAILABLE "não dá para saber")', async () => {
    const throwing: SendMethods = { ...sendsFake(true).sends, authorizeSave: async () => { throw new Error('segredo'); } };
    const res = await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({ sendMessage: async () => { throw new Error('não deveria'); } }), { reload: noReload, sends: throwing });
    expect(res).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    expect(JSON.stringify(res)).not.toContain('segredo');
    const { sends } = sendsFake(true);
    const tried: number[] = [];
    const closed = await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tabs({
      query: async () => [{ id: 1, active: true }, { id: 2 }],
      sendMessage: async (id) => {
        tried.push(id);
        throw new Error('The message port closed before a response was received.');
      },
    }), { reload: noReload, sends });
    expect(tried).toEqual([1]);
    expect(closed).toMatchObject({ ok: false, error: { code: 'CONTENT_SCRIPT_UNAVAILABLE', message: expect.stringContaining('não dá para saber se o contato foi salvo') } });
  });

  it('com a fila de verdade: o save_contact da bridge só chega à aba depois do send_draft, com o número e o nome da fila', async () => {
    const PROFILE = { title: 'Clínica Exemplo' };
    const TEXT = 'Oi, quero marcar uma consulta.';
    async function started(extra: object = {}) {
      let t = 1_000_000;
      const drafts = createDraftQueue({
        store: { load: async () => ({}), save: () => {} }, now: () => t,
        numbers: { find: async (n) => (n === UK ? PROFILE : undefined) }, sendNumbers: async () => [],
      });
      const queue = createSendQueue({
        store: { load: async () => ({}), save: () => {} },
        countStore: { load: async () => undefined, save: () => {} },
        newNumberCountStore: { load: async () => undefined, save: () => {} },
        drafts, now: () => t, random: () => 0, newTicket: () => ticket,
      });
      const p = await drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME, ...extra });
      if (!p.ok) throw new Error('propose');
      // Sessão 4.9: desmarcar e marcar de novo o salvar não perde o opt-out da sincronização.
      if (!(await drafts.setSaveContact(p.value.id, false)).ok || !(await drafts.setSaveContact(p.value.id, true)).ok) throw new Error('setSaveContact');
      if (!(await queue.approve(p.value.id, TEXT, true)).ok) throw new Error('approve');
      t += 60_000;
      const drafted: unknown[] = [];
      if (!(await queue.tick({ connected: true, acceptBusy: () => false, send: (_tk, d) => (drafted.push(d), new Promise(() => {})) })).started) throw new Error('tick');
      const control = { reload: noReload, sends: { authorize: (x: unknown) => queue.authorize(x), authorizeSave: (x: unknown) => queue.authorizeSave(x), list: () => queue.summaries() } };
      const seen: { type: string; params?: unknown }[] = [];
      const tab = tabs({
        sendMessage: async (_id, m) => {
          seen.push(m as { type: string });
          return (m as { type: string }).type === CONTENT_SAVE_CONTACT ? saved : { chat: '+44 7700 900123', sent: true, verified: true, durationMs: 1 };
        },
      });
      return { control, seen, tab, drafted };
    }
    // Antes do send_draft: recusa sem tocar a aba (e queima a vez).
    const a = await started();
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), a.tab, a.control)).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    expect(a.seen).toEqual([]);
    expect(await handleRequest(rq('send_draft', { chat: '+44 7700 900123', ticket }), a.tab, a.control)).toMatchObject({ ok: true });
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), a.tab, a.control)).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    expect(a.seen.map((m) => m.type)).toEqual([CONTENT_SEND_DRAFT]);
    // Na ordem certa: send_draft e depois save_contact, com o número e o nome da fila; uma segunda vez é recusada.
    const b = await started();
    expect(await handleRequest(rq('send_draft', { chat: '+44 7700 900123', ticket }), b.tab, b.control)).toMatchObject({ ok: true });
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), b.tab, b.control)).toMatchObject({ ok: true, result: saved });
    // Sessão 4.9: sem o opt-out, o sync vai ligado (o padrão do usuário: todo contato salvo sincroniza com o celular).
    expect(b.seen.at(-1)).toEqual({ type: CONTENT_SAVE_CONTACT, params: { chat: '+44 7700 900123', number: UK, name: NAME, sync: true } });
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), b.tab, b.control)).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    expect(b.seen).toHaveLength(2);
    // Sessão 4.9: com o opt-out (syncContact false no propose_draft), o sync vai desligado; o payload da bridge nunca o leva.
    const c = await started({ syncContact: false });
    expect(c.drafted).toEqual([{ chat: UK, text: TEXT, newNumber: true, profile: PROFILE, saveContact: NAME }]);
    expect(await handleRequest(rq('send_draft', { chat: '+44 7700 900123', ticket }), c.tab, c.control)).toMatchObject({ ok: true });
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), c.tab, c.control)).toMatchObject({ ok: true, result: saved });
    expect(c.seen.at(-1)).toEqual({ type: CONTENT_SAVE_CONTACT, params: { chat: '+44 7700 900123', number: UK, name: NAME, sync: false } });
  });


  it('sessão 4.9: o open_number com verifiedBy registra o nome para o envio em andamento (a fila de verdade), só com o número pedido', async () => {
    const PROFILE = { title: '+44 7700 900123' };
    const TEXT = 'Oi, quero encomendar pães.';
    const BUSINESS = 'Padaria Inventada Ltda';
    const opened = { name: BUSINESS, opened: true as const, verifiedBy: 'contact_info' as const };
    async function setupQueue(start: boolean) {
      let t = 1_000_000;
      const drafts = createDraftQueue({
        store: { load: async () => ({}), save: () => {} }, now: () => t,
        numbers: { find: async (n) => (n === UK ? PROFILE : undefined) }, sendNumbers: async () => [],
      });
      const queue = createSendQueue({
        store: { load: async () => ({}), save: () => {} },
        countStore: { load: async () => undefined, save: () => {} },
        newNumberCountStore: { load: async () => undefined, save: () => {} },
        drafts, now: () => t, random: () => 0, newTicket: () => ticket,
      });
      const p = await drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME });
      if (!p.ok) throw new Error('propose');
      if (!(await queue.approve(p.value.id, TEXT, true)).ok) throw new Error('approve');
      t += 60_000;
      const tick = async () => {
        if (!(await queue.tick({ connected: true, acceptBusy: () => false, send: () => new Promise(() => {}) })).started) throw new Error('tick');
      };
      if (start) await tick();
      const notes: unknown[] = [];
      const control = {
        reload: noReload,
        sends: {
          authorize: (x: unknown) => queue.authorize(x), authorizeSave: (x: unknown) => queue.authorizeSave(x), list: () => queue.summaries(),
          noteNumberOpened: (n: string, name: string) => (notes.push([n, name]), queue.noteNumberOpened(n, name)),
        },
      };
      const seen: { type: string; params?: unknown }[] = [];
      const reply = (r: unknown) => tabs({
        sendMessage: async (_id, m) => {
          seen.push(m as { type: string });
          const type = (m as { type: string }).type;
          return type === CONTENT_OPEN_NUMBER ? r : type === CONTENT_SAVE_CONTACT ? saved : { chat: BUSINESS, sent: true, verified: true, durationMs: 1 };
        },
      });
      return { control, seen, reply, notes, tick };
    }
    const openReq = (number = UK) => rq('open_number', { number, profile: PROFILE });

    // O envio em andamento, o número dele e verifiedBy: o send_draft e o save_contact na conversa com o nome da empresa passam.
    const a = await setupQueue(true);
    expect(await handleRequest(openReq(), a.reply(opened), a.control)).toEqual({ type: 'response', id: 'c1', ok: true, result: opened });
    expect(a.notes).toEqual([[UK, BUSINESS]]);
    expect(await handleRequest(rq('send_draft', { chat: BUSINESS, ticket }), a.reply(opened), a.control)).toMatchObject({ ok: true });
    expect(a.seen.at(-1)).toEqual({ type: CONTENT_SEND_DRAFT, params: { chat: BUSINESS, text: TEXT, quoting: false, emojiConversion: false, number: UK } });
    expect(await handleRequest(rq('save_contact', { chat: BUSINESS, ticket }), a.reply(opened), a.control)).toMatchObject({ ok: true, result: saved });
    expect(a.seen.at(-1)).toEqual({ type: CONTENT_SAVE_CONTACT, params: { chat: BUSINESS, number: UK, name: NAME, sync: true } });

    // Sem verifiedBy, nada é registrado e o nome da empresa é recusado.
    const b = await setupQueue(true);
    const { verifiedBy: _v, ...plain } = opened;
    expect(await handleRequest(openReq(), b.reply(plain), b.control)).toMatchObject({ ok: true, result: plain });
    expect(b.notes).toEqual([]);
    expect(await handleRequest(rq('send_draft', { chat: BUSINESS, ticket }), b.reply(plain), b.control)).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });

    // A resposta de um open_number de outro número não vale para este envio.
    const c = await setupQueue(true);
    expect(await handleRequest(openReq('+447700900456'), c.reply(opened), c.control)).toMatchObject({ ok: true });
    expect(c.notes).toEqual([['+447700900456', BUSINESS]]);
    expect(await handleRequest(rq('send_draft', { chat: BUSINESS, ticket }), c.reply(opened), c.control)).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });

    // Um aceite (nenhum envio em andamento): o open_number não registra nada, e o envio que começa depois recusa o nome.
    const d = await setupQueue(false);
    expect(await handleRequest(openReq(), d.reply(opened), d.control)).toMatchObject({ ok: true });
    await d.tick();
    expect(await handleRequest(rq('send_draft', { chat: BUSINESS, ticket }), d.reply(opened), d.control)).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });

    // A fila que falha ao registrar não muda a resposta do open_number.
    const e = await setupQueue(true);
    const boom = { ...e.control, sends: { ...e.control.sends, noteNumberOpened: async () => { throw new Error('x'); } } };
    expect(await handleRequest(openReq(), e.reply(opened), boom)).toMatchObject({ ok: true, result: opened });
    // Um open_number que falhou nunca registra.
    const f = await setupQueue(true);
    expect(await handleRequest(openReq(), f.reply({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: 'x' } }), f.control)).toMatchObject({ ok: false });
    expect(f.notes).toEqual([]);
  });

  it('com a fila de verdade (sessão 4.7): desmarcado no painel, o save_contact da bridge nunca chega à aba, nem depois do send_draft', async () => {
    const PROFILE = { title: 'Clínica Exemplo' };
    const TEXT = 'Oi, quero marcar uma consulta.';
    let t = 1_000_000;
    const drafts = createDraftQueue({
      store: { load: async () => ({}), save: () => {} }, now: () => t,
      numbers: { find: async (n) => (n === UK ? PROFILE : undefined) }, sendNumbers: async () => [],
    });
    const queue = createSendQueue({
      store: { load: async () => ({}), save: () => {} },
      countStore: { load: async () => undefined, save: () => {} },
      newNumberCountStore: { load: async () => undefined, save: () => {} },
      drafts, now: () => t, random: () => 0, newTicket: () => ticket,
    });
    const p = await drafts.propose({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME });
    if (!p.ok) throw new Error('propose');
    expect(await drafts.setSaveContact(p.value.id, false)).toMatchObject({ ok: true });
    expect(await queue.approve(p.value.id, TEXT, false)).toMatchObject({ ok: true });
    t += 60_000;
    const drafted: unknown[] = [];
    if (!(await queue.tick({ connected: true, acceptBusy: () => false, send: (_tk, d) => (drafted.push(d), new Promise(() => {})) })).started) throw new Error('tick');
    expect(drafted).toEqual([{ chat: UK, text: TEXT, newNumber: true, profile: PROFILE }]);
    const control = { reload: noReload, sends: { authorize: (x: unknown) => queue.authorize(x), authorizeSave: (x: unknown) => queue.authorizeSave(x), list: () => queue.summaries() } };
    const seen: { type: string }[] = [];
    const tab = tabs({
      sendMessage: async (_id, m) => {
        seen.push(m as { type: string });
        return (m as { type: string }).type === CONTENT_SAVE_CONTACT ? saved : { chat: '+44 7700 900123', sent: true, verified: true, durationMs: 1 };
      },
    });
    expect(await handleRequest(rq('send_draft', { chat: '+44 7700 900123', ticket }), tab, control)).toMatchObject({ ok: true });
    expect(await handleRequest(rq('save_contact', { chat: '+44 7700 900123', ticket }), tab, control)).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
    expect(seen.map((m) => m.type)).toEqual([CONTENT_SEND_DRAFT]);
  });
});
