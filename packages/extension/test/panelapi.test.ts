import { describe, expect, it } from 'vitest';
import { createDraftQueue } from '../src/drafts';
import { PANEL_ACCEPT, PANEL_DISCARD, PANEL_EDIT, PANEL_GET, handlePanelMessage, isPanelSender } from '../src/panelapi';
import type { PanelDeps } from '../src/panelapi';

describe('isPanelSender', () => {
  const id = 'abcdefghijklmnop';
  it('só o panel.html da própria extensão, fora de abas', () => {
    expect(isPanelSender({ id, url: 'chrome-extension://' + id + '/panel.html' }, id)).toBe(true);
    expect(isPanelSender({ id, url: 'chrome-extension://' + id + '/panel.html?x=1' }, id)).toBe(true);
    // Content script: sempre tem tab.
    expect(isPanelSender({ id, url: 'chrome-extension://' + id + '/panel.html', tab: { id: 3 } }, id)).toBe(false);
    expect(isPanelSender({ id, url: 'https://web.whatsapp.com/', tab: { id: 3 } }, id)).toBe(false);
    // Outra extensão, outra página da extensão, sem url.
    expect(isPanelSender({ id: 'outra', url: 'chrome-extension://outra/panel.html' }, id)).toBe(false);
    expect(isPanelSender({ id, url: 'chrome-extension://outra/panel.html' }, id)).toBe(false);
    expect(isPanelSender({ id, url: 'chrome-extension://' + id + '/options.html' }, id)).toBe(false);
    expect(isPanelSender({ id }, id)).toBe(false);
  });
});

describe('handlePanelMessage', () => {
  function deps(): PanelDeps & { accepted: unknown[] } {
    let n = 0;
    const queue = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, now: () => 5, newId: () => 'd' + ++n });
    const accepted: unknown[] = [];
    return {
      queue, accepted,
      getConn: () => ({ state: 'connected', attempt: 0, since: 1 }),
      accept: async (id) => (accepted.push(id), { ok: true }),
    };
  }
  it('get, edit, discard e accept', async () => {
    const d = deps();
    await d.queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    expect(await handlePanelMessage({ type: PANEL_GET }, d)).toMatchObject({
      ok: true, snapshot: { conn: { state: 'connected' }, drafts: [{ id: 'd1', text: 'oi' }] },
    });
    expect(await handlePanelMessage({ type: PANEL_EDIT, id: 'd1', text: 'oi de novo' }, d)).toEqual({ ok: true });
    expect(await handlePanelMessage({ type: PANEL_EDIT, id: 'd1', text: '' }, d)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handlePanelMessage({ type: PANEL_ACCEPT, id: 'd1' }, d)).toEqual({ ok: true });
    expect(d.accepted).toEqual(['d1']);
    expect(await handlePanelMessage({ type: PANEL_DISCARD, id: 'd1' }, d)).toEqual({ ok: true });
    expect(await handlePanelMessage({ type: PANEL_DISCARD, id: 'd1' }, d)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
  });
  it('mensagem desconhecida: undefined', async () => {
    expect(await handlePanelMessage({ type: 'zap:ping' }, deps())).toBeUndefined();
    expect(await handlePanelMessage(null, deps())).toBeUndefined();
  });
});
