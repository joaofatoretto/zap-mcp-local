import { describe, expect, it } from 'vitest';
import { createDraftQueue } from '../src/drafts';
import {
  PANEL_ACCEPT, PANEL_APPROVE_SEND, PANEL_CANCEL_SEND, PANEL_DISCARD, PANEL_DISCARD_SEND, PANEL_DISMISS, PANEL_EDIT, PANEL_GET,
  PANEL_RESUME_SENDS, PANEL_SET_SAVE_CONTACT, handlePanelMessage, isPanelSender,
} from '../src/panelapi';
import { createSendQueue } from '../src/sends';
import backgroundSource from '../src/background.ts?raw';
import logicSource from '../src/logic.ts?raw';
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
  function deps(): PanelDeps & { accepted: unknown[]; kicks: () => number } {
    let n = 0;
    let kicks = 0;
    const queue = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, now: () => 5, newId: () => 'd' + ++n });
    const sends = createSendQueue({ store: { load: async () => ({}), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts: queue, now: () => 5, random: () => 0 });
    const accepted: unknown[] = [];
    return {
      queue, accepted, sends, kicks: () => kicks,
      onSendsChanged: () => void kicks++,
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
  it('com uma recarga da extensão decidida (sessão 4.10), só a leitura vale: nada é aprovado nem mudado', async () => {
    const d = deps();
    await d.queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    d.keeper = { closing: () => true, notice: async () => undefined, dismissNotice: async () => {} };
    for (const type of [PANEL_APPROVE_SEND, PANEL_ACCEPT, PANEL_EDIT, PANEL_DISCARD]) {
      expect(await handlePanelMessage({ type, id: 'd1', text: 'oi' }, d)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    }
    expect(await handlePanelMessage({ type: PANEL_GET }, d)).toMatchObject({ ok: true, snapshot: { drafts: [{ id: 'd1' }], sends: { sends: [] } } });
    expect(d.accepted).toEqual([]);
  });
  it('dismiss: dispensa o aviso de um rascunho que falhou; id que não existe é recusado', async () => {
    const d = deps();
    await d.queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    const r = await d.queue.accept('d1', async () => ({ ok: false, code: 'TIMEOUT' }));
    if (r.ok) await r.value.done;
    // Editar um rascunho que falhou mantém o aviso.
    expect(await handlePanelMessage({ type: PANEL_EDIT, id: 'd1', text: 'oi de novo' }, d)).toEqual({ ok: true });
    expect(await handlePanelMessage({ type: PANEL_GET }, d)).toMatchObject({ ok: true, snapshot: { drafts: [{ id: 'd1', status: 'failed', error: { code: 'TIMEOUT' } }] } });
    expect(await handlePanelMessage({ type: PANEL_DISMISS, id: 'd1' }, d)).toEqual({ ok: true });
    const snap = await handlePanelMessage({ type: PANEL_GET }, d);
    expect(snap).toMatchObject({ ok: true, snapshot: { drafts: [{ id: 'd1', status: 'pending', text: 'oi de novo' }] } });
    expect((snap as { snapshot: { drafts: { error?: unknown }[] } }).snapshot.drafts[0]!.error).toBeUndefined();
    expect(await handlePanelMessage({ type: PANEL_DISMISS, id: 'nao-existe' }, d)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    expect(await handlePanelMessage({ type: PANEL_DISMISS }, d)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
  });
  it('envios: aprovar (texto idêntico), cancelar, descartar e retomar; cada mudança acorda o agendador', async () => {
    const d = deps();
    await d.queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    expect(await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1', text: 'oi?' }, d)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1' }, d)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(d.kicks()).toBe(0);
    expect(await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1', text: 'oi' }, d)).toEqual({ ok: true });
    expect(d.kicks()).toBe(1);
    const snap = await handlePanelMessage({ type: PANEL_GET }, d);
    expect(snap).toMatchObject({ ok: true, snapshot: { drafts: [], sends: { sends: [{ id: 'd1', text: 'oi', status: 'approved' }], today: { count: 0, cap: 50, hour: { count: 0, cap: 10 } } } } });
    expect(await handlePanelMessage({ type: PANEL_CANCEL_SEND, id: 'd1' }, d)).toEqual({ ok: true });
    expect((await d.queue.state()).drafts.map((x) => x.id)).toEqual(['d1']);
    await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1', text: 'oi' }, d);
    expect(await handlePanelMessage({ type: PANEL_DISCARD_SEND, id: 'd1' }, d)).toEqual({ ok: true });
    expect(await handlePanelMessage({ type: PANEL_DISCARD_SEND, id: 'd1' }, d)).toMatchObject({ ok: false, error: { code: 'SEND_NOT_FOUND' } });
    expect(await handlePanelMessage({ type: PANEL_RESUME_SENDS }, d)).toEqual({ ok: true });
    expect(d.kicks()).toBe(5);
  });

  it('sessão 4.7: marcar e desmarcar o salvar contato; a aprovação leva a escolha que o cartão mostrou', async () => {
    // Dados inventados: número da faixa reservada para ficção, nome inventado.
    const UK = '+447700900123';
    const NAME = 'Fulano de Tal Dentista';
    let n = 0;
    const queue = createDraftQueue({
      store: { load: async () => ({}), save: () => {} }, now: () => 5, newId: () => 'd' + ++n,
      numbers: { find: async (num) => (num === UK ? { title: 'Clínica Exemplo' } : undefined) }, sendNumbers: async () => [],
    });
    const sends = createSendQueue({
      store: { load: async () => ({}), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts: queue, now: () => 5, random: () => 0,
    });
    const d: PanelDeps = { queue, sends, getConn: () => null, accept: async () => ({ ok: true }) };
    await queue.propose({ chat: UK, text: 'oi', newNumber: true, saveContact: NAME });
    await queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    expect(PANEL_SET_SAVE_CONTACT).toBe('zap:panel:set_save_contact');
    expect(await handlePanelMessage({ type: PANEL_SET_SAVE_CONTACT, id: 'd1', save: false }, d)).toEqual({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ declinedContact: NAME });
    expect(await handlePanelMessage({ type: PANEL_SET_SAVE_CONTACT, id: 'd1', save: true }, d)).toEqual({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME });
    expect(await handlePanelMessage({ type: PANEL_SET_SAVE_CONTACT, id: 'd1' }, d)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handlePanelMessage({ type: PANEL_SET_SAVE_CONTACT, id: 'd2', save: false }, d)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await handlePanelMessage({ type: PANEL_SET_SAVE_CONTACT, id: 'nao-existe', save: false }, d)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    await handlePanelMessage({ type: PANEL_SET_SAVE_CONTACT, id: 'd1', save: false }, d);
    // O cartão mostrava marcado (outra aba desmarcou): recusa e nada é aprovado.
    expect(await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1', text: 'oi', save: true }, d)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect((await sends.state()).sends).toEqual([]);
    expect(await handlePanelMessage({ type: PANEL_APPROVE_SEND, id: 'd1', text: 'oi', save: false }, d)).toEqual({ ok: true });
    const [item] = (await sends.state()).sends;
    expect(item).toMatchObject({ id: 'd1', declinedContact: NAME });
    expect(item).not.toHaveProperty('saveContact');
  });

  it('mensagem desconhecida: undefined', async () => {
    expect(await handlePanelMessage({ type: 'zap:ping' }, deps())).toBeUndefined();
    expect(await handlePanelMessage(null, deps())).toBeUndefined();
  });
});

describe('service worker: só o painel aprova, cancela, descarta ou retoma envios', () => {
  it('handlePanelMessage só é chamado dentro do if (isPanelSender(...))', () => {
    const calls = backgroundSource.split('handlePanelMessage(').length - 1;
    expect(calls).toBe(1);
    const gate = backgroundSource.indexOf('if (isPanelSender(sender, chrome.runtime.id)) {');
    const call = backgroundSource.indexOf('handlePanelMessage(');
    expect(gate).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(gate);
    expect(backgroundSource.slice(gate, call)).not.toContain('}');
  });
  it('dispensar aviso é só do painel: nem a bridge (handleRequest) nem o service worker fora do if conhecem a ação', () => {
    expect(backgroundSource).not.toMatch(/dismiss/i);
    const gate = backgroundSource.indexOf('if (isPanelSender(sender, chrome.runtime.id)) {');
    expect(backgroundSource.slice(0, gate)).not.toContain('PANEL_DISMISS');
  });
  it('sessão 4.7: marcar ou desmarcar o salvar contato é só do painel: nem a bridge (handleRequest) nem o service worker fora do if', () => {
    for (const src of [backgroundSource, logicSource]) {
      expect(src).not.toMatch(/setSaveContact|PANEL_SET_SAVE_CONTACT|set_save_contact|declinedContact/);
    }
  });
  it('nenhum método da bridge aprova envios: handleRequest não conhece approve/resume/cancel', () => {
    expect(backgroundSource).not.toMatch(/approve:\s*\(/);
    // Sessão 4.21: o approveAuto só é chamado pelo proposeDraft (autopilot.ts), com as travas.
    expect(backgroundSource).not.toMatch(/approveAuto|\.approve\(/);
    // Sessão 4.4: só authorize, authorizeSave (o save_contact, com o bilhete do envio) e list; sessão 4.9: e o registro do nome que o
    // open_number conferiu nos dados do contato (noteNumberOpened), que não aprova nada.
    expect(backgroundSource).toContain([
      '      sends: {',
      '        authorize: (params) => sends.authorize(params), authorizeSave: (params) => sends.authorizeSave(params), list: () => sends.summaries(),',
      '        // Sessão 4.9: o nome que o open_number conferiu nos dados do contato (conta comercial), só para o envio em andamento.',
      '        noteNumberOpened: (number, name) => sends.noteNumberOpened(number, name),',
      // Sessão 4.13: só leitura (depois de qual mensagem a da vez sai).
      '        typeAfter: (params) => sends.typeAfter(params),',
      // Sessão 4.21: só restringem os passos de um envio sem clique já em andamento.
      '        // Sessão 4.21: num envio sem clique, a conversa vem da fila, e os passos param se ele voltou a pedir o clique.',
      '        openStep: (params) => sends.openStep(params), typeStep: () => sends.typeStep(), noteOpened: (name) => sends.noteOpened(name),',
      '      },',
    ].join('\n'));
  });
});
