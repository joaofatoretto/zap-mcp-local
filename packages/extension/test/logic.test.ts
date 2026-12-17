import { describe, expect, it } from 'vitest';
import { CONTENT_PING, CONTENT_PROBE, answerPing, backoffDelay, handleRequest, isTrustedHello } from '../src/logic';
import type { TabsApi } from '../src/logic';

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
