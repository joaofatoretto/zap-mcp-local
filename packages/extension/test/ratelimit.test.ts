import { BRIDGE_RATE_MAX_PER_HOUR, BRIDGE_RATE_MAX_PER_MINUTE, EXTENSION_RATE_PER_HOUR, EXTENSION_RATE_PER_MINUTE, RATE_HOUR_MS } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/logic';
import type { TabsApi } from '../src/logic';
import { createExtensionLimiter } from '../src/ratelimit';
import type { StampStore } from '../src/ratelimit';

const listChatsResult = { chats: [], total: 0, scanned: 0, stop: 'end' };
const req = (method: string, params?: unknown) => ({ type: 'request' as const, id: 'r1', method, ...(params === undefined ? {} : { params }) });

/** Aba simulada: anota o que foi mandado ao content script e responde conforme a mensagem. */
function fakeTabs(over: Partial<TabsApi> = {}) {
  const sent: string[] = [];
  const tabs: TabsApi = {
    query: async () => [{ id: 7 }],
    sendMessage: async (_id, m) => {
      const type = (m as { type: string }).type;
      sent.push(type);
      return type === 'zap:ping' ? { pong: true, whatsappReady: true, ts: 1 } : listChatsResult;
    },
    ...over,
  };
  return { tabs, sent };
}

function memoryStore(initial?: unknown) {
  const s = { value: initial, loads: 0, saves: [] as number[][] };
  const store: StampStore = {
    load: async () => {
      s.loads++;
      return s.value;
    },
    save: (stamps) => {
      s.saves.push(stamps);
      s.value = stamps;
    },
  };
  return { s, store };
}

describe('trava de segurança do limite de ritmo (extensão)', () => {
  it('limites padrão: o dobro do máximo da bridge, 120 por minuto e 1200 por hora', async () => {
    expect([EXTENSION_RATE_PER_MINUTE, EXTENSION_RATE_PER_HOUR]).toEqual([2 * BRIDGE_RATE_MAX_PER_MINUTE, 2 * BRIDGE_RATE_MAX_PER_HOUR]);
    expect([EXTENSION_RATE_PER_MINUTE, EXTENSION_RATE_PER_HOUR]).toEqual([120, 1200]);
    const c = { t: 0 };
    const l = createExtensionLimiter({ now: () => c.t });
    for (let i = 0; i < 120; i++) expect((await l.take('list_chats')).ok, String(i)).toBe(true);
    const r = await l.take('list_chats');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('120 ações por minuto');
  });

  it('cancel_quote e clear_draft nunca são recusados, mesmo com a janela cheia, mas contam', async () => {
    const c = { t: 0 };
    const { s, store } = memoryStore();
    const limiter = createExtensionLimiter({ now: () => c.t, store, limits: { perMinute: 2, perHour: 100 } });
    const { tabs, sent } = fakeTabs({
      sendMessage: async (_id, m) => {
        const type = (m as { type: string }).type;
        sent.push(type);
        return type === 'zap:cancelQuote' ? { cancelled: true } : type === 'zap:clearDraft' ? { cleared: true } : listChatsResult;
      },
    });
    await handleRequest(req('list_chats'), tabs, undefined, limiter);
    await handleRequest(req('list_chats'), tabs, undefined, limiter);
    expect(await handleRequest(req('type_draft', { chat: 'Ana Exemplo', text: 'Oi' }), tabs, undefined, limiter)).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(await handleRequest(req('cancel_quote', { chat: 'Ana Exemplo' }), tabs, undefined, limiter)).toMatchObject({ ok: true, result: { cancelled: true } });
    expect(await handleRequest(req('clear_draft', { chat: 'Ana Exemplo', text: 'Oi' }), tabs, undefined, limiter)).toMatchObject({ ok: true });
    expect(sent).toEqual(['zap:listChats', 'zap:listChats', 'zap:cancelQuote', 'zap:clearDraft']);
    // Contaram: 4 instantes guardados.
    expect(s.saves.at(-1)).toHaveLength(4);
  });

  it('cheio: RATE_LIMITED dizendo que é a extensão, sem mandar nada ao content script; 60 s depois volta', async () => {
    const c = { t: 1_000 };
    const limiter = createExtensionLimiter({ now: () => c.t, limits: { perMinute: 3, perHour: 100 } });
    const { tabs, sent } = fakeTabs();
    for (let i = 0; i < 3; i++) expect(await handleRequest(req('list_chats'), tabs, undefined, limiter)).toMatchObject({ ok: true });
    c.t = 21_000;
    const r = await handleRequest(req('list_chats'), tabs, undefined, limiter);
    expect(r).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    if (!r.ok) {
      expect(r.error.message).toContain('extensão');
      expect(r.error.message).toContain('minuto');
      expect(r.error.message).toContain('40 s');
      expect(r.error.message).toContain('Nada foi feito');
    }
    expect(sent).toEqual(['zap:listChats', 'zap:listChats', 'zap:listChats']);
    c.t = 61_000;
    expect(await handleRequest(req('list_chats'), tabs, undefined, limiter)).toMatchObject({ ok: true });
  });

  it('janela da hora', async () => {
    const c = { t: 0 };
    const limiter = createExtensionLimiter({ now: () => c.t, limits: { perMinute: 100, perHour: 2 } });
    const { tabs } = fakeTabs();
    await handleRequest(req('list_chats'), tabs, undefined, limiter);
    c.t = 120_000;
    await handleRequest(req('list_chats'), tabs, undefined, limiter);
    const r = await handleRequest(req('list_chats'), tabs, undefined, limiter);
    expect(r).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    if (!r.ok) expect(r.error.message).toContain('por hora');
  });

  it('ping e dom_probe nunca contam nem são recusados', async () => {
    const limiter = createExtensionLimiter({ now: () => 0, limits: { perMinute: 1, perHour: 1 } });
    const { tabs } = fakeTabs();
    expect(await handleRequest(req('list_chats'), tabs, undefined, limiter)).toMatchObject({ ok: true });
    expect(await handleRequest(req('list_chats'), tabs, undefined, limiter)).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    for (let i = 0; i < 5; i++) expect(await handleRequest(req('ping'), tabs, undefined, limiter)).toMatchObject({ ok: true });
    // dom_probe passa da trava (o content script simulado responde fora do formato, mas não é RATE_LIMITED).
    expect(await handleRequest(req('dom_probe', { root: 'app' }), tabs, undefined, limiter)).not.toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });

  it('não contam: parâmetros inválidos, método desconhecido e falta de aba', async () => {
    const limiter = createExtensionLimiter({ now: () => 0, limits: { perMinute: 1, perHour: 1 } });
    const noTab = fakeTabs({ query: async () => [] });
    for (let i = 0; i < 3; i++) {
      expect(await handleRequest(req('list_chats', { limit: 0 }), noTab.tabs, undefined, limiter)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
      expect(await handleRequest(req('inventado'), noTab.tabs, undefined, limiter)).toMatchObject({ error: { code: 'UNKNOWN_METHOD' } });
      expect(await handleRequest(req('list_chats'), noTab.tabs, undefined, limiter)).toMatchObject({ error: { code: 'NO_WHATSAPP_TAB' } });
    }
    const { tabs } = fakeTabs();
    expect(await handleRequest(req('list_chats'), tabs, undefined, limiter)).toMatchObject({ ok: true });
  });

  it('sem limiter (testes antigos, ou quem não injeta): nada muda', async () => {
    const { tabs, sent } = fakeTabs();
    for (let i = 0; i < 100; i++) await handleRequest(req('list_chats'), tabs);
    expect(sent).toHaveLength(100);
  });

  it('guarda os instantes depois de cada ação e carrega uma vez só: o reinício do worker não zera a conta', async () => {
    const c = { t: 10_000 };
    const { s, store } = memoryStore();
    const a = createExtensionLimiter({ now: () => c.t, store, limits: { perMinute: 2, perHour: 100 } });
    expect((await a.take()).ok).toBe(true);
    c.t = 11_000;
    expect((await a.take()).ok).toBe(true);
    expect(s.loads).toBe(1);
    expect(s.saves).toEqual([[10_000], [10_000, 11_000]]);
    // "Reinício": um limiter novo com o mesmo armazenamento já sabe das duas ações.
    const b = createExtensionLimiter({ now: () => c.t, store, limits: { perMinute: 2, perHour: 100 } });
    expect((await b.take()).ok).toBe(false);
    // A recusa não guarda nada.
    expect(s.saves).toHaveLength(2);
  });

  it('o carregamento ignora instantes de mais de uma hora e lixo; falha ao carregar ou guardar não trava nada', async () => {
    const c = { t: RATE_HOUR_MS + 5_000 };
    const { store } = memoryStore([1_000, 'x', RATE_HOUR_MS + 1_000]);
    const l = createExtensionLimiter({ now: () => c.t, store, limits: { perMinute: 2, perHour: 100 } });
    expect((await l.take()).ok).toBe(true);
    expect((await l.take()).ok).toBe(false);
    const broken = createExtensionLimiter({
      now: () => 0,
      store: { load: async () => { throw new Error('x'); }, save: async () => { throw new Error('y'); } },
      limits: { perMinute: 1, perHour: 1 },
    });
    expect((await broken.take()).ok).toBe(true);
    expect((await broken.take()).ok).toBe(false);
  });

  it('pedidos ao mesmo tempo não passam juntos pela última vaga', async () => {
    const { store } = memoryStore();
    const l = createExtensionLimiter({ now: () => 0, store, limits: { perMinute: 3, perHour: 100 } });
    const results = await Promise.all(Array.from({ length: 6 }, () => l.take()));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
  });
});
