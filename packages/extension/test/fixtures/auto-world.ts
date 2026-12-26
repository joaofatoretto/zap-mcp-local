import { vi } from 'vitest';
import { COMPOSER_SELECTORS, queryFirst, readComposerText } from '../../src/selectors';
import { searchResultsHtml } from './search-2026-12';
import { WHATSAPP_APP_HTML, chatRow, messageRow } from './whatsapp-2026-12';
import type { ChatRowSpec } from './whatsapp-2026-12';

/**
 * O caminho inteiro de um envio sem clique (sessão 4.21), sem o Chrome nem o WhatsApp: a bridge de verdade (HTTP e WebSocket numa porta qualquer, com
 * uma pasta de configuração temporária), o service worker e o content script de verdade, e uma página de mentira. Dados inventados.
 */
export const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const ANY = '[data-testid="conversation-panel-messages"] [data-tab="8"]';
const MANAGED_EMPTY = '<p dir="auto" class="selectable-text copyable-text"><br data-lexical-managed-linebreak="true"></p>';
type Listener = (...args: any[]) => unknown;
export interface World {
  /** Mensagens que "saíram" no WhatsApp de mentira: a conversa que estava aberta e o texto. */
  outbox: { chat: string; text: string }[];
  /** Um pedido de quem tem o token (o MCP). */
  rpc(method: string, params?: unknown): Promise<any>;
  panel(message: object): Promise<any>;
  snapshot(): Promise<any>;
  /** Anda o relógio de mentira, deixando os sockets de verdade andarem junto. */
  run(ms: number, until?: () => boolean | Promise<boolean>): Promise<void>;
  /** O relógio pula, sem os timers no meio. */
  jump(ms: number): void;
  /** Recarrega o service worker. session: o storage.session some (a extensão ou o Chrome reiniciou). */
  restart(o: { session: boolean }): Promise<void>;
  stopBridge(): Promise<void>;
  startBridge(): Promise<void>;
  /** A bridge some, e o service worker ainda não sabe: o fechamento do socket só chega a ele quando deafUntil terminar. */
  deafUntil: Promise<void> | null;
  audit(): any[];
  box(): string;
  header(): string;
  setChats(chats: (Pick<ChatRowSpec, 'title'> & Partial<ChatRowSpec>)[]): void;
  receive(chat: string, text: string): void;
  /** O usuário abre a conversa dessa posição, que pode ter o mesmo nome de outra. */
  open(index: number): void;
  /** Só estas posições da lista ficam montadas. */
  mount(indexes: number[]): void;
  /** Chamado a cada mensagem do service worker ao content script, antes de ela chegar. */
  onContent: ((type: string) => void) | null;
  /** Chamado a cada pergunta do content script ao service worker; o que devolver troca a resposta. */
  onGate: ((answer: Promise<unknown>, message: unknown) => unknown) | null;
  /** O alarme do Chrome com esse nome toca. */
  alarm(name: string): void;
  /** O storage.local recusa gravar esta chave. */
  refuse: string | null;
  /** O storage (local ou session) não lê esta chave. */
  unreadable: string | null;
  /** Uma mensagem ao service worker, com outro remetente. */
  message(m: unknown, sender: unknown): Promise<unknown>;
  local: Record<string, unknown>;
  session: Record<string, unknown>;
  /** Quantas vezes o Enter foi apertado. */
  enters: number;
  close(): Promise<void>;
}

const STEP_MS = 200;
const realTimeout = setTimeout;
/** Deixa os sockets de verdade andarem. */
const breathe = (): Promise<void> => new Promise((r) => void realTimeout(r, 1));

/** heardMark: a última vez que o agente leu ou escutou algo, como a extensão a guardou (padrão: ontem). */
export async function createWorld(chats: string[], o: { heardMark?: unknown } = {}): Promise<World> {
  const node = async (name: string): Promise<any> => import(/* @vite-ignore */ name);
  const [{ mkdtempSync, readFileSync, existsSync, rmSync }, { tmpdir }, { join }, { createRequire }, http] = await Promise.all(['node:fs', 'node:os', 'node:path', 'node:module', 'node:http'].map(node));
  const bridgePath = decodeURIComponent(new URL('../../../bridge/src/index.ts', import.meta.url).pathname);
  const { createBridge } = await node(bridgePath);
  const WS = createRequire(bridgePath)('ws');
  const dir: string = mkdtempSync(join(tmpdir(), 'zap-auto-'));
  let bridge: any;
  let port = 0;

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: new Date(2026, 2, 12, 15, 30) });

  // O WhatsApp de mentira ------------------------------------------------------------------------
  document.body.innerHTML = WHATSAPP_APP_HTML;
  document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
  const boxEl = (): HTMLElement => queryFirst(document, COMPOSER_SELECTORS.input) as HTMLElement;
  const messagesEl = (): Element => document.querySelector(ANY)!;
  const titleEl = (): Element => document.querySelector('[data-testid="conversation-info-header-chat-title"]')!;
  const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
  const input = document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement;
  let rows: ChatRowSpec[] = [];
  let n = 0;
  const threads = new Map<string, string>();
  const boxes = new Map<string, string>();
  const newId = (): string => 'AC11C0DE' + String(++n).padStart(16, '0');
  /** A linha da conversa aberta (a posição: pode haver homônimas), como o WhatsApp a marca. */
  let openRow = -1;
  const drawList = (): void => {
    const q = input.value.toLowerCase();
    if (q === '') {
      grid.innerHTML = rows.map(chatRow).join('');
      grid.querySelector('[data-chatlist-index="' + openRow + '"]')?.setAttribute('aria-selected', 'true');
      return;
    }
    const hits = rows.filter((r) => r.title.toLowerCase().includes(q)).map(({ index: _i, ...r }) => ({ spec: r }));
    grid.innerHTML = searchResultsHtml([{ label: 'Conversas', rows: hits }, { label: 'Mensagens', rows: [] }]).html;
  };
  const world = { outbox: [] as World['outbox'], enters: 0, onContent: null, onGate: null, deafUntil: null, refuse: null, unreadable: null } as unknown as World;
  const openChat = (chat: string, index = rows.findIndex((r) => r.title === chat)): void => {
    openRow = index;
    threads.set(titleEl().textContent!, messagesEl().innerHTML);
    boxes.set(titleEl().textContent!, boxEl().innerHTML);
    titleEl().textContent = chat;
    messagesEl().innerHTML = threads.get(chat) ?? '';
    boxEl().innerHTML = boxes.get(chat) ?? MANAGED_EMPTY;
    if (input.value === '') drawList();
  };
  const ac = new AbortController();
  const on = (type: string, fn: (e: any) => void): void => document.addEventListener(type, fn, { signal: ac.signal });
  input.addEventListener('input', drawList, { signal: ac.signal });
  on('click', (e) => {
    const row = (e.target as Element).closest('[role="row"]');
    const title = row?.querySelector('[data-testid="cell-frame-title"] span[title]')?.getAttribute('title');
    const index = row?.querySelector('[data-chatlist-index]')?.getAttribute('data-chatlist-index');
    if (title) openChat(title, index === undefined || index === null ? undefined : Number(index));
  });
  on('keydown', (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !boxEl().contains(e.target as Node)) return;
    world.enters++;
    const text = readComposerText(boxEl());
    boxEl().innerHTML = MANAGED_EMPTY;
    world.outbox.push({ chat: titleEl().textContent!, text });
    messagesEl().insertAdjacentHTML('beforeend', messageRow({ id: newId(), text, time: '15:30', out: true, first: true, author: 'Eu Mesmo' }));
  });
  on('beforeinput', (e: InputEvent) => {
    if (e.inputType !== 'deleteContentBackward') return;
    e.preventDefault();
    boxEl().innerHTML = MANAGED_EMPTY;
  });
  (document as any).execCommand = (command: string, _ui?: boolean, value = ''): boolean => {
    const el = document.activeElement;
    if (el === input) {
      input.value = command === 'delete' ? '' : input.value + value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const editable = el?.closest('[contenteditable="true"]');
    if (!editable || command !== 'insertText') return false;
    const p = editable.lastElementChild ?? editable.appendChild(document.createElement('p'));
    p.querySelector('br[data-lexical-managed-linebreak]')?.remove();
    p.appendChild(document.createTextNode(value));
    return true;
  };

  // O Chrome de mentira --------------------------------------------------------------------------
  const event = () => {
    const listeners: Listener[] = [];
    return { addListener: (l: Listener) => void listeners.push(l), removeListener: () => {}, listeners };
  };
  const area = (data: Record<string, unknown>) => ({
    async get(keys: string | string[]) {
      if (world.unreadable !== null && [keys].flat().includes(world.unreadable)) throw new Error('disco');
      return Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(items: Record<string, unknown>) {
      if (data === world.local && world.refuse !== null && world.refuse in items) throw new Error('disco');
      Object.assign(data, structuredClone(items));
    },
    async remove(keys: string | string[]) { for (const k of [keys].flat()) delete data[k]; },
    async setAccessLevel() {},
  });
  world.local = { heardMark: 'heardMark' in o ? o.heardMark : { at: Date.now() - 24 * 60 * 60_000, live: false } };
  world.session = {};
  let toWorker = event();
  let toContent = event();
  let onAlarm = event();
  /** Só o socket do service worker vivo entrega algo. */
  let generation = 0;
  const TAB = { id: 7, url: 'https://web.whatsapp.com/' };
  const deliver = (target: { listeners: Listener[] }, m: unknown, sender: unknown): Promise<unknown> => new Promise((resolve, reject) => {
    let answered = false;
    let waits = false;
    const reply = (r: unknown): void => {
      answered = true;
      resolve(structuredClone(r));
    };
    for (const l of target.listeners) waits = l(structuredClone(m), sender, reply) === true || waits;
    if (!answered && !waits) target.listeners.length === 0 ? reject(new Error('Could not establish connection. Receiving end does not exist.')) : resolve(undefined);
  });
  const boot = async (): Promise<void> => {
    generation++;
    const mine = generation;
    toWorker = event();
    toContent = event();
    const worker = toWorker;
    const content = toContent;
    const alarms: Record<string, unknown> = {};
    const chrome = {
      storage: { local: area(world.local), session: area(world.session), onChanged: event() },
      tabs: {
        query: async () => [{ ...TAB, active: true }],
        sendMessage: async (_id: number, m: { type: string }) => {
          world.onContent?.(m.type);
          return deliver(content, m, { id: EXT_ID });
        },
      },
      alarms: { onAlarm: (onAlarm = event()), get: async (k: string) => alarms[k], create: (k: string, o: unknown) => void (alarms[k] = o), clear: async (k: string) => delete alarms[k] },
      action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
      runtime: {
        id: EXT_ID, onMessage: worker, onConnect: event(), onStartup: event(), onInstalled: event(), reload: () => {}, connect: () => ({}),
        // Só o content script manda por aqui.
        sendMessage: async (m: { type?: string }) => {
          const answer = deliver(worker, m, { id: EXT_ID, url: TAB.url, tab: TAB });
          return m.type === 'zap:autoGate' && world.onGate ? world.onGate(answer, m) : answer;
        },
      },
      scripting: { executeScript: async () => {} },
    };
    vi.stubGlobal('chrome', chrome);
    vi.stubGlobal('WebSocket', class {
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onclose: ((ev: { code: number }) => void) | null = null;
      onerror: (() => void) | null = null;
      private readonly ws: any;
      constructor(url: string) {
        this.ws = new WS(url, { headers: { Origin: 'chrome-extension://' + EXT_ID } });
        const alive = (): boolean => mine === generation;
        this.ws.on('open', () => alive() && this.onopen?.());
        this.ws.on('message', (d: unknown) => alive() && this.onmessage?.({ data: String(d) }));
        this.ws.on('close', async (code: number) => {
          await world.deafUntil;
          if (alive()) this.onclose?.({ code });
        });
        this.ws.on('error', () => alive() && this.onerror?.());
        sockets.push(this.ws);
      }
      send(d: string): void { this.ws.send(d); }
      close(): void { this.ws.close(); }
    });
    vi.resetModules();
    await import('../../src/background');
    chrome.runtime.onMessage = content;
    await import('../../src/content');
  };
  const sockets: any[] = [];

  Object.assign(world, {
    async startBridge() {
      bridge = createBridge({ port, configDir: dir, extensionId: EXT_ID, remarkTiming: { settleMs: 1 } });
      port = await bridge.listen();
      Object.assign(world.local, { token: bridge.token, port });
    },
    stopBridge: async () => { await bridge?.close(); },
    async run(ms: number, until?: () => boolean | Promise<boolean>) {
      for (let left = ms; left > 0; left -= STEP_MS) {
        if (await until?.()) return;
        await vi.advanceTimersByTimeAsync(STEP_MS);
        await breathe();
      }
    },
    alarm: (name: string) => onAlarm.listeners.forEach((l) => l({ name })),
    jump: (ms: number) => void vi.setSystemTime(Date.now() + ms),
    rpc: (method: string, params: unknown = {}) => {
      let answer: any;
      const done = new Promise<any>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/rpc', headers: { Authorization: 'Bearer ' + bridge.token, 'Content-Type': 'application/json' } }, (res: any) => {
          let raw = '';
          res.on('data', (c: unknown) => (raw += String(c)));
          res.on('end', () => resolve((answer = JSON.parse(raw))));
        });
        req.on('error', reject);
        req.end(JSON.stringify({ method, params }));
      });
      // O relógio só anda enquanto a resposta não vem.
      return Promise.race([done, world.run(60_000, () => answer !== undefined).then(() => done)]);
    },
    message: async (m: unknown, sender: unknown) => {
      let out: unknown;
      let got = false;
      void deliver(toWorker, m, sender).then((r) => {
        out = r;
        got = true;
      }, () => (got = true));
      for (let i = 0; i < 200 && !got; i++) await breathe();
      return out;
    },
    panel: (m: object) => world.message(m, { id: EXT_ID, url: 'chrome-extension://' + EXT_ID + '/panel.html' }),
    snapshot: async () => (await world.panel({ type: 'zap:panel:get' })).snapshot,
    async restart(o: { session: boolean }) {
      if (o.session) for (const k of Object.keys(world.session)) delete world.session[k];
      for (const s of sockets.splice(0)) s.terminate();
      await boot();
      await world.run(3_000, async () => (await world.snapshot())?.conn?.state === 'connected');
    },
    audit: () => {
      const p = join(dir, 'audit.log');
      return existsSync(p) ? readFileSync(p, 'utf8').trim().split('\n').map((l: string) => JSON.parse(l)) : [];
    },
    box: () => readComposerText(boxEl()),
    header: () => titleEl().textContent!,
    setChats(next: (Pick<ChatRowSpec, 'title'> & Partial<ChatRowSpec>)[]) {
      rows = next.map((r, index) => ({ time: '15:00', preview: 'Oi', ...r, index }) as ChatRowSpec);
      openRow = rows.findIndex((r) => r.title === titleEl().textContent);
      drawList();
    },
    receive(chat: string, text: string) {
      const html = messageRow({ id: newId(), text, time: '15:31', out: false, author: chat });
      if (titleEl().textContent === chat) messagesEl().insertAdjacentHTML('beforeend', html);
      else threads.set(chat, (threads.get(chat) ?? '') + html);
    },
    open: (index: number) => openChat(rows[index]!.title, index),
    mount: (indexes: number[]) => grid.querySelectorAll('[role="row"]').forEach((r, i) => indexes.includes(i) || r.remove()),
    async close() {
      ac.abort();
      generation++;
      for (const s of sockets.splice(0)) s.terminate();
      await bridge?.close();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      rmSync(dir, { recursive: true, force: true });
      document.body.innerHTML = '';
    },
  } satisfies Partial<World>);
  world.setChats(chats.map((title) => ({ title })));
  for (const c of chats) threads.set(c, messageRow({ id: newId(), text: 'Oi, tudo bem?', time: '15:00', out: false, author: c }));
  openChat(chats[0]!);
  await world.startBridge();
  await boot();
  await world.run(5_000, async () => (await world.snapshot())?.conn?.state === 'connected');
  return world;
}
