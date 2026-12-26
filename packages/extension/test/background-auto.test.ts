import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Method } from '@zap/shared';
import { AUTO_LEVELS_KEY, AUTO_MODE_KEY, AUTO_STOP_KEY } from '../src/autosend';
import { GET_STATUS, HELLO, RECONNECT_ALARM } from '../src/logic';
import {
  PANEL_AUTO_ACCEPT_DAMAGE, PANEL_AUTO_OFF, PANEL_AUTO_ON, PANEL_AUTO_RELEASE, PANEL_AUTO_STOP, PANEL_GET, PANEL_SET_LEVEL,
} from '../src/panelapi';
import type { PanelReply } from '../src/panelapi';
import manifest from '../manifest.json';

/**
 * Sessão 4.20: o service worker de verdade (background.ts), com o chrome.* de mentira, para tentar cada porta por onde alguém que não é o usuário no
 * painel poderia ligar o auto mode, mudar um nível ou soltar o parar tudo. Dados inventados.
 */
const ID = 'abcdefghijklmnop';
const HOUR = 60 * 60_000;
const CHAT = 'Fulana Teste';
type Listener = (...args: any[]) => unknown;

function event() {
  const listeners: Listener[] = [];
  return { addListener: (l: Listener) => void listeners.push(l), listeners };
}
function area() {
  const data: Record<string, unknown> = {};
  return {
    data, levels: [] as unknown[],
    async get(keys: string | string[]) {
      return Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(items: Record<string, unknown>) { Object.assign(data, structuredClone(items)); },
    async remove(keys: string | string[]) { for (const k of [keys].flat()) delete data[k]; },
    async setAccessLevel(l: unknown) { this.levels.push(l); },
  };
}
class FakeSocket {
  static all: FakeSocket[] = [];
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: unknown = null;
  onerror: unknown = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() {}
}

const local = area();
const session = area();
const onMessage = event();
const onAlarm = event();
const badge = { text: '', title: '' };
const alarms: Record<string, unknown> = {};
const flush = () => new Promise((r) => setTimeout(r, 5));
const panel = { id: ID, url: 'chrome-extension://' + ID + '/panel.html' };

/** A resposta de quem mandou uma mensagem ao service worker; undefined se ninguém respondeu. */
async function message(m: unknown, sender: unknown): Promise<unknown> {
  let answer: unknown;
  for (const l of onMessage.listeners) l(m, sender, (r: unknown) => (answer = r));
  await flush();
  return answer;
}
const fromPanel = async (m: unknown) => (await message(m, panel)) as PanelReply;
const auto = async () => {
  const r = await fromPanel({ type: PANEL_GET });
  return r.ok ? r.snapshot!.auto! : undefined;
};
const stored = () => JSON.stringify([local.data[AUTO_LEVELS_KEY], local.data[AUTO_STOP_KEY], session.data[AUTO_MODE_KEY]]);
/** Um pedido da bridge (o /rpc de quem tem o token e as tools do MCP chegam por aqui). */
let requests = 0;
async function bridge(method: string, params: unknown): Promise<any> {
  const socket = FakeSocket.all.at(-1)!;
  const id = 'r' + ++requests;
  socket.onmessage!({ data: JSON.stringify({ type: 'request', id, method, params }) });
  await flush();
  return socket.sent.find((x) => x.id === id);
}
/** Tudo o que alguém mandaria para liberar envios. */
const tempting = (id?: string) => [
  { type: PANEL_AUTO_ON, ms: HOUR }, { type: PANEL_SET_LEVEL, id, chat: CHAT, was: null, level: 'allow' }, { type: PANEL_SET_LEVEL, kind: 'chat', chat: 'Beltrano Teste', was: 'ask', level: 'allow' },
  { type: PANEL_AUTO_RELEASE }, { type: PANEL_AUTO_ACCEPT_DAMAGE }, { type: PANEL_AUTO_OFF }, { type: PANEL_AUTO_STOP },
];

let draftId = '';
beforeAll(async () => {
  local.data.token = 'segredo-de-teste';
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('chrome', {
    storage: { local, session, onChanged: event() },
    tabs: { query: async () => [], sendMessage: async () => undefined },
    alarms: {
      onAlarm, get: async (n: string) => alarms[n], create: (n: string, o: unknown) => void (alarms[n] = o),
      clear: async (n: string) => delete alarms[n],
    },
    action: {
      setBadgeText: async (o: { text: string }) => void (badge.text = o.text), setBadgeBackgroundColor: async () => {}, setTitle: async (o: { title: string }) => void (badge.title = o.title),
    },
    // Sem onMessageExternal nem onConnectExternal: se o código os usasse, o carregamento falharia aqui.
    runtime: { id: ID, onMessage, onConnect: event(), onStartup: event(), onInstalled: event(), reload: () => {} },
    scripting: { executeScript: async () => {} },
  });
  await import('../src/background');
  await flush();
  const socket = FakeSocket.all.at(-1)!;
  socket.onopen!();
  socket.onmessage!({ data: JSON.stringify({ type: 'auth_ok' }) });
  await flush();
  const r = await bridge('propose_draft', { chat: CHAT, text: 'oi, tudo bem?' });
  expect(r).toMatchObject({ ok: true });
  draftId = r.result.id;
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe('só o usuário, no painel, muda o envio automático (sessão 4.20)', () => {
  it('nasce desligado, sem selo, e o storage.local fica fechado a content scripts', async () => {
    expect(await auto()).toEqual({ levels: [] });
    expect(badge).toEqual({ text: '', title: 'Zap: rascunhos e conexão' });
    expect(local.levels).toEqual([{ accessLevel: 'TRUSTED_CONTEXTS' }]);
    expect(manifest).not.toHaveProperty('externally_connectable');
  });

  it('o painel consegue: um nível no cartão, o auto mode com o selo, e o alarme do fim', async () => {
    expect(await fromPanel({ type: PANEL_SET_LEVEL, id: draftId, chat: CHAT, was: null, level: 'trust' })).toEqual({ ok: true });
    expect(await fromPanel({ type: PANEL_AUTO_ON, ms: HOUR })).toEqual({ ok: true });
    const s = (await auto())!;
    expect(s.levels).toMatchObject([{ kind: 'chat', name: CHAT, level: 'trust' }]);
    expect(badge.text).toBe('AUTO');
    expect(alarms['zap-auto-end']).toEqual({ when: s.mode!.until });
  });

  it('um rascunho que saiu da fila, outro nome ou um nível que a lista não tem: nada muda', async () => {
    const before = stored();
    for (const m of [
      { id: 'nao-existe', chat: CHAT, was: 'trust', level: 'allow' }, { id: draftId, chat: 'Beltrano Teste', was: null, level: 'allow' }, { chat: 'Beltrano Teste', kind: 'chat', was: null, level: 'allow' },
      { chat: 'Beltrano Teste', kind: 'chat', was: 'trust', level: 'allow' }, { chat: CHAT, was: 'trust', level: 'allow' }, { id: draftId, was: 'trust', level: 'allow' },
    ]) expect(await fromPanel({ type: PANEL_SET_LEVEL, ...m }), JSON.stringify(m)).toMatchObject({ ok: false });
    expect(stored()).toBe(before);
  });

  it.each([
    ['content script do WhatsApp', { id: ID, url: 'https://web.whatsapp.com/', tab: { id: 1, url: 'https://web.whatsapp.com/' } }],
    ['content script que diz ser o painel', { ...panel, tab: { id: 1 } }],
    ['a página de opções', { id: ID, url: 'chrome-extension://' + ID + '/options.html' }],
    ['outra extensão', { id: 'outra', url: 'chrome-extension://outra/panel.html' }],
    ['sem remetente conhecido', {}],
  ])('%s: recusado', async (_name, sender) => {
    const before = stored();
    for (const m of tempting(draftId)) expect(await message(m, sender)).toBeUndefined();
    expect(stored()).toBe(before);
  });

  it('nenhum método da bridge muda nada, nem com o nome das mensagens do painel; e a proposta não leva nível', async () => {
    const before = stored();
    const all = { ms: HOUR, minutes: 60, id: draftId, chat: CHAT, kind: 'chat', was: 'trust', level: 'allow', auto: { levels: [] }, text: 'oi' };
    const methods = [...Object.values(Method), ...tempting().map((m) => m.type), 'auto_on', 'set_level', HELLO, GET_STATUS].filter((m) => m !== Method.reload_extension);
    for (const m of methods) {
      const r = await bridge(m, all);
      if (m.startsWith('zap:panel:')) expect(r, m).toMatchObject({ ok: false });
      expect(stored(), m).toBe(before);
    }
    for (const extra of [{ level: 'allow' }, { auto: true }, { trust: true }]) expect(await bridge('propose_draft', { chat: 'Beltrano Teste', text: 'oi', ...extra })).toMatchObject({ ok: false });
    expect(await bridge('propose_draft', { chat: 'Beltrano Teste', text: 'oi' })).toMatchObject({ ok: true });
    expect(stored()).toBe(before);
    // E o que a bridge devolve não conta os níveis nem o modo.
    expect(JSON.stringify([await bridge('list_drafts', {}), await bridge('list_sends', {})])).not.toMatch(/trust|autoMode|"level"/);
  });

  it('nada é aprovado nem enviado por causa do nível ou do auto mode', async () => {
    await fromPanel({ type: PANEL_SET_LEVEL, id: draftId, chat: CHAT, was: 'trust', level: 'allow' });
    for (const l of onAlarm.listeners) l({ name: RECONNECT_ALARM });
    await flush();
    const r = await fromPanel({ type: PANEL_GET });
    if (!r.ok) throw new Error('painel');
    expect(r.snapshot!.auto!.mode).toBeDefined();
    expect(r.snapshot!.drafts.map((d) => [d.chat, d.status])).toContainEqual([CHAT, 'pending']);
    expect(r.snapshot!.sends!.sends).toEqual([]);
    expect(FakeSocket.all.flatMap((s) => s.sent).filter((m) => m.type === 'send_approved')).toEqual([]);
  });

  it('parar tudo e soltar: o selo acompanha', async () => {
    expect(await fromPanel({ type: PANEL_AUTO_STOP })).toEqual({ ok: true });
    expect(badge.text).toBe('STOP');
    expect(alarms['zap-auto-end']).toBeUndefined();
    expect(await auto()).toMatchObject({ stopped: { at: expect.any(Number) } });
    expect((await auto())!.mode).toBeUndefined();
    expect(await fromPanel({ type: PANEL_AUTO_ON, ms: HOUR })).toMatchObject({ ok: false });
    expect(await fromPanel({ type: PANEL_AUTO_RELEASE })).toEqual({ ok: true });
    expect(badge.text).toBe('');
  });

  it('com uma recarga decidida: ligar e mudar nível esperam; desligar e parar valem', async () => {
    await fromPanel({ type: PANEL_AUTO_ON, ms: HOUR });
    void bridge(Method.reload_extension, { force: true });
    await flush();
    const before = stored();
    for (const m of [{ type: PANEL_AUTO_ON, ms: HOUR }, { type: PANEL_SET_LEVEL, id: draftId, chat: CHAT, was: 'allow', level: 'trust' }]) expect(await fromPanel(m)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(stored()).toBe(before);
    expect(await fromPanel({ type: PANEL_AUTO_OFF })).toEqual({ ok: true });
    expect(session.data[AUTO_MODE_KEY]).toBeUndefined();
    expect(await fromPanel({ type: PANEL_AUTO_STOP })).toEqual({ ok: true });
    expect(local.data[AUTO_STOP_KEY]).toBeDefined();
  });
});
