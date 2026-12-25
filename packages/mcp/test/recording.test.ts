import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBridge } from '@zap/bridge';
import type { Bridge } from '@zap/bridge';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { BridgeClient } from '../src/client';
import { RecordingBridgeClient } from '../src/recording';
import { createStoreProvider } from '../src/store';
import type { MessageStore, StoreProvider } from '../src/store';
import { listChatsHandler, readMessagesHandler, remarkedChats, triageUnreadHandler } from '../src/tools';

// Gravação no banco local pelas tools que já leem (sessão 3.1). Dados inventados.
const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const NAMES = ['Ana Exemplo', 'Grupo Teste', 'Bruno Teste'];
const TEXTS = ['Mensagem secreta inventada', 'Prévia inventada'];

const LIST = {
  chats: [
    { name: 'Ana Exemplo', index: 0, time: '10:42', preview: 'Prévia inventada', unread: 1 },
    { name: 'Grupo Teste', index: 1, time: 'ontem', preview: 'Oi', sender: 'Bruno Teste' },
  ],
  total: 2, scanned: 2, stop: 'end',
};
const READ = {
  chat: 'Ana Exemplo',
  messages: [
    { id: 'false_1@c.us_R1', fromMe: false, author: 'Ana Exemplo', text: 'Mensagem secreta inventada', date: '01/12/2026', time: '10:00' },
    { id: 'true_1@c.us_R2', fromMe: true, text: 'Resposta inventada', date: '01/12/2026', time: '10:01' },
  ],
  stop: 'top',
};

let bridge: Bridge | undefined;
const dirs: string[] = [];
const providers: StoreProvider[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  remarkedChats.clear();
  await bridge?.close();
  bridge = undefined;
  for (const p of providers.splice(0)) p.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'zap-rec-'));
  dirs.push(d);
  return d;
}

function provider(path: string | null, opts: Parameters<typeof createStoreProvider>[1] = {}): StoreProvider {
  const p = createStoreProvider(path, opts);
  providers.push(p);
  return p;
}

/** Bridge de verdade com uma extensão simulada que responde cada método com o resultado dado. */
async function start(results: Record<string, unknown>): Promise<{ port: number; dir: string }> {
  const dir = tempDir();
  // Limite de ritmo no máximo: os testes fazem muitas chamadas seguidas.
  bridge = createBridge({ port: 0, configDir: dir, extensionId: EXT_ID, requestTimeoutMs: 300, rateLimit: { perMinute: 60, perHour: 1800 } });
  const port = await bridge.listen();
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ext', { headers: { Origin: 'chrome-extension://' + EXT_ID } });
    ws.on('error', reject);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: bridge!.token, version: '1' })));
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'auth_ok') resolve();
      if (m.type === 'request') {
        const reply = m.method in results
          ? { ok: true, result: results[m.method] }
          : { ok: false, error: { code: 'UNKNOWN_METHOD', message: 'x' } };
        ws.send(JSON.stringify({ type: 'response', id: m.id, ...reply }));
      }
    });
  });
  return { port, dir };
}

const textOf = (r: { content: { type: string; text?: string }[] }): string => r.content[0]?.text ?? '';

/** Um banco cujos métodos lançam erros com conteúdo inventado na mensagem (que nunca pode ir para o stderr). */
const throwingStore: MessageStore = {
  recordChatList: () => { throw Object.assign(new Error('falhou com Ana Exemplo: Prévia inventada'), { errcode: 5 }); },
  recordMessages: () => { throw new Error('falhou com Mensagem secreta inventada'); },
  search: () => { throw new Error('x'); },
  message: () => { throw new Error('x'); },
  tagContact: () => { throw new Error('x'); },
  listContacts: () => { throw new Error('x'); },
  waitingForReply: () => { throw new Error('x'); },
  setNote: () => { throw new Error('x'); },
  newChats: () => { throw new Error('x'); },
  recentNotes: () => { throw new Error('x'); },
  transcript: () => { throw new Error('x'); },
  saveTranscript: () => { throw new Error('x'); },
  eachReceived: () => { throw new Error('x'); },
  chatsNamed: () => { throw new Error('x'); },
  quarantine: () => { throw new Error('x'); },
  eraseMessage: () => { throw new Error('x'); },
  restoreMessage: () => { throw new Error('x'); },
  hiddenState: () => { throw new Error('x'); },
  quarantined: () => { throw new Error('x'); },
  messageToErase: () => { throw new Error('x'); },
  maskHidden: () => { throw new Error('falhou com Mensagem secreta inventada'); },
  maskChatList: () => { throw new Error('falhou com Prévia inventada'); },
  counts: () => ({ chats: 0, contacts: 0, messages: 0 }),
  close: () => {},
};

describe('RecordingBridgeClient', () => {
  it('grava o list_chats, o read_messages e o list_chats do triage_unread', async () => {
    const { port, dir } = await start({ list_chats: LIST, open_chat: { name: 'Ana Exemplo', opened: true }, read_messages: READ });
    const p = provider(join(dir, 'zap.db'));
    const client = new RecordingBridgeClient({ port, configDir: dir }, p);
    expect((await listChatsHandler(client.forCall('list_chats'), {})).isError).toBeUndefined();
    const store = (await p.get())!;
    expect(store.counts()).toEqual({ chats: 2, contacts: 0, messages: 0 });
    expect((await readMessagesHandler(client.forCall('read_messages'), { chat: 'Ana Exemplo' })).isError).toBeUndefined();
    expect(store.counts()).toEqual({ chats: 2, contacts: 1, messages: 2 });
    // Ler de novo não duplica nada.
    await readMessagesHandler(client.forCall('read_messages'), { chat: 'Ana Exemplo' });
    expect(store.counts()).toEqual({ chats: 2, contacts: 1, messages: 2 });
    expect(store.search({ text: 'secreta' }).total).toBe(1);
  });

  it('read_messages sem before diz ao banco que chegou ao fim; com before, não', async () => {
    const { port, dir } = await start({ open_chat: { name: 'Ana Exemplo', opened: true }, read_messages: READ });
    const p = provider(join(dir, 'zap.db'));
    const store = (await p.get())!;
    const spy = vi.spyOn(store, 'recordMessages');
    const client = new RecordingBridgeClient({ port, configDir: dir }, p);
    await readMessagesHandler(client.forCall('read_messages'), { chat: 'Ana Exemplo' });
    await readMessagesHandler(client.forCall('read_messages'), { chat: 'Ana Exemplo', before: 'false_9@c.us_R9' });
    expect(spy.mock.calls.map((c) => c[1])).toEqual([{ before: false }, { before: true }]);
  });

  it('triage_unread grava pela lista (sem abrir nada)', async () => {
    const { port, dir } = await start({ list_chats: LIST });
    const p = provider(join(dir, 'zap.db'));
    await triageUnreadHandler(new RecordingBridgeClient({ port, configDir: dir }, p).forCall('triage_unread'), {});
    expect((await p.get())!.counts()).toEqual({ chats: 2, contacts: 0, messages: 0 });
  });

  it('banco que lança ou que não abre: as respostas são idênticas às sem banco, e o stderr não tem conteúdo', async () => {
    const { port, dir } = await start({ list_chats: LIST, open_chat: { name: 'Ana Exemplo', opened: true }, read_messages: READ });
    const writes: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write);
    const plain = new BridgeClient({ port, configDir: dir });
    const throwing = new RecordingBridgeClient({ port, configDir: dir }, provider(join(dir, 'a.db'), { open: async () => throwingStore }));
    const failing = new RecordingBridgeClient(
      { port, configDir: dir },
      provider(join(dir, 'b.db'), { open: async () => { throw new Error('não abriu: Ana Exemplo'); } }),
    );
    const notADb = join(dir, 'texto.db');
    writeFileSync(notADb, 'Mensagem secreta inventada '.repeat(100));
    const corrupt = new RecordingBridgeClient({ port, configDir: dir }, provider(notADb));
    for (const run of [
      (c: BridgeClient) => listChatsHandler(c.forCall('list_chats'), {}),
      (c: BridgeClient) => readMessagesHandler(c.forCall('read_messages'), { chat: 'Ana Exemplo' }),
      (c: BridgeClient) => triageUnreadHandler(c.forCall('triage_unread'), {}),
    ]) {
      const expected = await run(plain);
      for (const c of [throwing, failing, corrupt]) {
        const got = await run(c);
        expect(got).toEqual(expected);
      }
    }
    const lines = writes.join('');
    expect(lines).toContain('zap: banco local: falha ao gravar list_chats (SQLITE_BUSY)');
    expect(lines).toContain('zap: banco local: falha ao gravar read_messages (Error)');
    expect(lines).toContain('zap: banco local: falha ao abrir o banco (Error)');
    expect(lines).toContain('zap: banco local: falha ao abrir o banco (SQLITE_NOTADB)');
    // Uma vez por operação em cada banco, mesmo com várias chamadas.
    expect(lines.split('falha ao gravar list_chats').length - 1).toBe(1);
    for (const s of [...NAMES, ...TEXTS, dir]) expect(lines).not.toContain(s);
  });

  it('resultado com formato inesperado: não grava, não lança e devolve a resposta como veio', async () => {
    const weird = { chats: 'não é lista', total: 1 };
    const { port, dir } = await start({ list_chats: weird, read_messages: { chat: 'Ana Exemplo', messages: [{ texto: 'sem id' }], stop: 'top' } });
    const warnings: string[] = [];
    const p = provider(join(dir, 'zap.db'), { log: (l) => warnings.push(l) });
    const client = new RecordingBridgeClient({ port, configDir: dir }, p).forCall('list_chats');
    const r = await client.rpc('list_chats', {});
    expect(r).toEqual({ ok: true, result: weird });
    const r2 = await client.rpc('read_messages', {});
    expect(r2.ok).toBe(true);
    expect((await p.get())!.counts()).toEqual({ chats: 0, contacts: 0, messages: 0 });
    expect(warnings).toEqual([
      'zap: banco local: falha ao gravar list_chats (FORMATO_INESPERADO)',
      'zap: banco local: falha ao gravar read_messages (FORMATO_INESPERADO)',
    ]);
  });

  it('sessão 4.5: read_messages com o cabeçalho ilegível (chat vazio ou só invisíveis): não grava nada e avisa uma vez, sem conteúdo', async () => {
    const { port, dir } = await start({ read_messages: { ...READ, chat: '' } });
    const warnings: string[] = [];
    const p = provider(join(dir, 'zap.db'), { log: (l) => warnings.push(l) });
    const client = new RecordingBridgeClient({ port, configDir: dir }, p).forCall('read_messages');
    const r = await client.rpc('read_messages', {});
    expect(r).toEqual({ ok: true, result: { ...READ, chat: '' } });
    await client.rpc('read_messages', {});
    expect((await p.get())!.counts()).toEqual({ chats: 0, contacts: 0, messages: 0 });
    expect(warnings).toEqual(['zap: banco local: falha ao gravar read_messages (SEM_CONVERSA)']);
  });

  it('devolve o mesmo objeto da bridge; erros da bridge passam sem gravar', async () => {
    const { port, dir } = await start({});
    const p = provider(join(dir, 'zap.db'));
    const r = await new RecordingBridgeClient({ port, configDir: dir }, p).rpc('list_chats', {});
    expect(r.ok).toBe(false);
    expect((await p.get())!.counts().chats).toBe(0);
  });

  it('ZAP_DB_PATH=off: não abre nada e não avisa', async () => {
    const { port, dir } = await start({ list_chats: LIST });
    const warnings: string[] = [];
    const open = vi.fn();
    const p = provider(null, { log: (l) => warnings.push(l), open });
    await listChatsHandler(new RecordingBridgeClient({ port, configDir: dir }, p).forCall('list_chats'), {});
    expect(open).not.toHaveBeenCalled();
    expect(warnings).toEqual([]);
    expect(p.disabled).toBe(true);
  });

  it('o banco abre uma vez só, e uma falha ao abrir não se repete a cada chamada', async () => {
    const { port, dir } = await start({ list_chats: LIST });
    const warnings: string[] = [];
    const open = vi.fn(async () => { throw new Error('x'); });
    const p = provider(join(dir, 'zap.db'), { log: (l) => warnings.push(l), open });
    const client = new RecordingBridgeClient({ port, configDir: dir }, p);
    await listChatsHandler(client.forCall('list_chats'), {});
    await listChatsHandler(client.forCall('list_chats'), {});
    expect(open).toHaveBeenCalledTimes(1);
    expect(warnings).toEqual(['zap: banco local: falha ao abrir o banco (Error)']);
  });

  it('forCall: um X-Zap-Call novo por chamada, o mesmo em todos os RPCs dela, e o X-Zap-Tool', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'token'), 'token-inventado\n');
    const seen: Record<string, string>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return new Response(JSON.stringify({ ok: true, result: LIST }));
    });
    const p = provider(join(dir, 'zap.db'));
    const root = new RecordingBridgeClient({ port: 1, configDir: dir }, p);
    const a = root.forCall('read_messages');
    const b = root.forCall('list_chats');
    expect(a).toBeInstanceOf(RecordingBridgeClient);
    expect(a.call?.tool).toBe('read_messages');
    await a.rpc('list_chats', {});
    await a.rpc('list_chats', {});
    await b.rpc('list_chats', {});
    await root.rpc('list_chats', {});
    expect(seen[0]!['X-Zap-Call']).toBe(a.call!.id);
    expect(seen[1]!['X-Zap-Call']).toBe(a.call!.id);
    expect(seen[0]!['X-Zap-Tool']).toBe('read_messages');
    expect(seen[2]!['X-Zap-Call']).toBe(b.call!.id);
    expect(seen[2]!['X-Zap-Tool']).toBe('list_chats');
    expect(a.call!.id).not.toBe(b.call!.id);
    expect(seen[3]!['X-Zap-Call']).toBeUndefined();
    // Os RPCs de cada chamada também foram gravados (no mesmo banco).
    expect((await p.get())!.counts().chats).toBe(2);
  });
});
