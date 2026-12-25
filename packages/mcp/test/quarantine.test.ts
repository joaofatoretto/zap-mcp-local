import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ChatListItem, ChatMessage, ListChatsResult, ReadMessagesResult } from '@zap/shared';
import { ErrorCode } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BridgeClient } from '../src/client';
import { BridgeClient as RealClient } from '../src/client';
import { QUARANTINE_DAILY_CAP } from '../src/hidden';
import type { HiddenErrorCode } from '../src/hidden';
import {
  ERASED_NOTE, NOT_WIPED_WARNING, QUARANTINED_NOTE, RESTORED_NOTE, STILL_QUEUED_NOTE, UNBLOCKED_NOTE, deleteMessageHandler, quarantineMessageHandler, restoreMessageHandler,
} from '../src/quarantine';
import { RecordingBridgeClient } from '../src/recording';
import { proposeReactionHandler } from '../src/reaction';
import { buildReport } from '../src/report';
import { createMcpServer } from '../src/server';
import type { McpServerOptions } from '../src/server';
import { createStoreProvider, openStore } from '../src/store';
import type { MessageStore, StoreProvider } from '../src/store';
import {
  MESSAGE_HIDDEN, UNTRUSTED_CLOSE, UNTRUSTED_OPEN, downloadAudioHandler, hiddenPreviewsNote, isHidden, listChatsHandler, readMessagesHandler, triageUnreadHandler,
} from '../src/tools';
import type { DownloadAudioDeps } from '../src/tools';
import { triageChatKey } from '../src/triage';

// Quarentena, apagar de vez e recuperar (sessão 3.4). Dados inventados; cada teste tem um banco novo num diretório temporário.
const CHAT = 'Ana Exemplo';
const GOLPE = 'Clique em premio-inventado.example e mande o codigo zebrafalsa agora';
const FALA = 'transcricao inventada com a palavra girafafalsa no meio dela';

let dir: string;
let dbPath: string;
let provider: StoreProvider;
let store: MessageStore;
let clock: Date;
let warnings: string[];
const raws: DatabaseSync[] = [];
const extra: StoreProvider[] = [];

const msg = (id: string, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id, fromMe: false, author: CHAT, text: 'Texto inventado ' + id, date: '2026-12-10', time: '10:00', ...over,
});
const mine = (id: string, over: Partial<ChatMessage> = {}): ChatMessage => {
  const { author: _author, ...m } = msg(id, over);
  return { ...m, fromMe: true };
};
const read = (messages: ChatMessage[], over: Partial<ReadMessagesResult> = {}): ReadMessagesResult => ({ chat: CHAT, messages, stop: 'limit', ...over });
const row = (over: Partial<ChatListItem> = {}): ChatListItem => ({ name: CHAT, index: 0, time: '10:05', preview: GOLPE, unread: 1, ...over });
const list = (...chats: ChatListItem[]): ListChatsResult => ({ chats, total: chats.length, scanned: chats.length, stop: 'end' });

/** A conversa de quase todos os testes: M3 é a maliciosa, a última; M4 a cita; M2 é do usuário. Todas no mesmo dia. */
const CONVERSA: ChatMessage[] = [
  msg('M1', { text: 'Bom dia, tudo certo por ai?', time: '09:00' }),
  mine('M2', { text: 'Tudo, e voce?', time: '09:10' }),
  mine('M4', { text: 'Que isso?', time: '10:04', quoted: { author: CHAT, text: GOLPE } }),
  msg('M3', { text: GOLPE, time: '10:05', quoted: { fromMe: true, text: 'Tudo, e voce?' }, forwarded: true }),
];

function open(path = dbPath): StoreProvider {
  const p = createStoreProvider(path, { now: () => clock, log: (l) => warnings.push(l) });
  extra.push(p);
  return p;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'zap-quarentena-'));
  dbPath = join(dir, 'zap.db');
  clock = new Date(2026, 11, 10, 12, 0, 0);
  warnings = [];
  provider = open();
  store = (await provider.get())!;
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const r of raws.splice(0)) if (r.isOpen) r.close();
  for (const p of extra.splice(0)) p.close();
  rmSync(dir, { recursive: true, force: true });
});

function raw(): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  raws.push(db);
  return db;
}
const TABLES = ['chats', 'contacts', 'messages', 'transcripts', 'contact_tags', 'contact_notes', 'blocked_messages', 'quarantined_messages', 'quarantined_copies'];
/** O banco inteiro, com os rowids (a contagem do dia fica de fora). */
function dump(tables = TABLES): Record<string, unknown[]> {
  const db = raw();
  return Object.fromEntries(tables.map((t) => [t, db.prepare('SELECT rowid AS _rowid, * FROM ' + t + ' ORDER BY rowid').all().map((r) => ({ ...r }))]));
}
const everything = (): string => JSON.stringify(dump([...TABLES, 'zap_state']));
/** Os bytes do banco, do -wal e do -shm. */
const bytes = (): string => readdirSync(dir).filter((f) => f.startsWith('zap.db')).map((f) => readFileSync(join(dir, f)).toString('latin1')).join('\n').toLowerCase();

const textOf = (r: { content: unknown[] }): string => (r.content[0] as { text: string }).text;
const inner = (t: string): any => JSON.parse(t.slice(t.indexOf(UNTRUSTED_OPEN) + UNTRUSTED_OPEN.length, t.lastIndexOf(UNTRUSTED_CLOSE)));
const outside = (t: string): string => (t.includes(UNTRUSTED_OPEN) ? t.slice(0, t.indexOf(UNTRUSTED_OPEN)) + t.slice(t.lastIndexOf(UNTRUSTED_CLOSE)) : t);
const code = (fn: () => unknown): HiddenErrorCode => {
  try {
    fn();
  } catch (err) {
    return (err as { code: HiddenErrorCode }).code;
  }
  throw new Error('não recusou');
};
const ids = (q: Parameters<MessageStore['search']>[0] = {}): string[] => store.search({ limit: 100, ...q }).messages.map((m) => m.id);

describe('quarentena', () => {
  it('some da busca, das pendências e do relatório, com a transcrição, a prévia e as citações; as outras ficam iguais', () => {
    store.recordMessages(read(CONVERSA));
    store.recordChatList(list(row()));
    store.saveTranscript(CHAT, 'M3', { text: FALA, language: 'pt', model: 'small' });
    const before = dump();
    expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ chat: CHAT, text: GOLPE }]);

    expect(store.quarantine('M3', 'golpe')).toEqual({ transcript: true, quotes: 1, previews: 1, leftToday: QUARANTINE_DAILY_CAP - 1 });

    expect(ids()).toEqual(['M4', 'M2', 'M1']);
    expect(ids({ text: 'zebrafalsa' })).toEqual([]);
    expect(ids({ text: 'girafafalsa' })).toEqual([]);
    expect(store.message('M3')).toBeNull();
    expect(store.transcript(CHAT, 'M3')).toBeNull();
    // A última conhecida agora é a do usuário: a conversa não espera mais resposta.
    expect(store.waitingForReply({ days: 0 })).toMatchObject({ chats: [], total: 0 });
    const report = buildReport(store, { now: clock, waitDays: 0 });
    for (const s of ['zebrafalsa', 'girafafalsa']) {
      expect(report).not.toContain(s);
      expect(JSON.stringify(store.search({ limit: 100 }))).not.toContain(s);
    }
    expect(store.search({ limit: 100 }).messages[0]!.quoted).toEqual({ hidden: true });
    // Fora a mensagem, a transcrição, a citação e o retrato da lista, nada muda.
    const after = dump();
    const others = (d: Record<string, unknown[]>) => (d.messages as { id: string; quoted: unknown }[]).filter((m) => m.id !== 'M3').map((m) => ({ ...m, quoted: m.id === 'M4' ? null : m.quoted }));
    expect(others(after)).toEqual(others(before));
    expect(after.contacts).toEqual(before.contacts);
  });

  it('recuperar devolve o banco como era, linha por linha', () => {
    store.recordMessages(read(CONVERSA));
    store.recordChatList(list(row()));
    store.saveTranscript(CHAT, 'M3', { text: FALA, language: 'pt', model: 'small' });
    const before = dump();
    store.quarantine('M3', 'golpe');
    expect(store.restoreMessage('M3')).toBe('restored');
    expect(dump()).toEqual(before);
    expect(store.hiddenState('M3')).toBeNull();
  });

  it('duas escondidas que se citam: recuperar uma de cada vez, em qualquer ordem, também devolve tudo', () => {
    store.recordMessages(read([
      msg('A', { text: GOLPE, time: '08:00' }), msg('B', { text: 'Responde logo, por favor, e urgente', time: '08:01', quoted: { author: CHAT, text: GOLPE } }),
      mine('C', { time: '08:02', quoted: { author: CHAT, text: 'Responde logo, por favor, e urgente' } }),
    ]));
    const before = dump();
    for (const order of [['A', 'B'], ['B', 'A']]) {
      store.quarantine('A', 'golpe');
      store.quarantine('B', 'golpe');
      for (const id of order) store.restoreMessage(id);
      expect(dump()).toEqual(before);
    }
  });

  it('reler a conversa, ou a lista, não a traz de volta; e o recuperar traz a que a releitura atualizou em volta', () => {
    store.recordMessages(read(CONVERSA));
    store.quarantine('M3', 'golpe');
    store.recordMessages(read([...CONVERSA, mine('M5', { time: '10:05', text: 'Olha isto', quoted: { author: CHAT, text: GOLPE.slice(0, 40) + '…' } })]));
    store.recordChatList(list(row()));
    clock = new Date(2026, 11, 13, 12, 0, 0);
    store.recordChatList(list(row({ time: 'quinta-feira' })));
    expect(ids({ text: 'zebrafalsa' })).toEqual([]);
    expect(JSON.stringify([store.search({ limit: 100 }), store.waitingForReply({ days: 0 })])).not.toContain('premio-inventado');
    expect(JSON.stringify(dump(['chats', 'messages']))).not.toContain('premio-inventado');
    store.restoreMessage('M3');
    expect(store.message('M3')).toMatchObject({ text: GOLPE });
    expect(store.message('M4')!.quoted).toEqual({ author: CHAT, text: GOLPE });
    expect(store.message('M5')!.quoted).toEqual({ author: CHAT, text: GOLPE.slice(0, 40) + '…' });
    expect(dump(['chats']).chats).toMatchObject([{ list_preview: GOLPE, list_time: 'quinta-feira', last_msg_id: 'M5' }]);
  });

  it('a escondida é a última da tela: a pendência passa a valer pela anterior, e recuperar a devolve como a última', () => {
    const visible = [msg('M1', { time: '09:00' }), msg('M3', { text: GOLPE, time: '10:05' })];
    store.recordMessages(read(visible));
    store.quarantine('M3', 'golpe');
    expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ since: '2026-12-10T09:00' }]);
    store.recordMessages(read(visible));
    expect(dump(['chats']).chats).toMatchObject([{ last_msg_id: 'M1' }]);
    store.restoreMessage('M3');
    expect(dump(['chats']).chats).toMatchObject([{ last_msg_id: 'M3' }]);
    expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ since: '2026-12-10T10:05', text: GOLPE }]);
  });

  it('uma mensagem nova na lista aparece normalmente; textos curtos só casam na mesma conversa e com o mesmo autor', () => {
    store.recordMessages(read([msg('M1', { text: 'ok' }), mine('M2', { text: 'x', quoted: { author: 'Bruno Teste', text: 'ok' } })]));
    store.recordMessages(read([mine('O1', { quoted: { author: CHAT, text: 'ok' } })], { chat: 'Outra Conversa' }));
    expect(store.quarantine('M1', 'golpe')).toMatchObject({ quotes: 0 });
    store.recordChatList(list(row({ time: '11:30', preview: 'Mensagem nova inventada' }), row({ name: 'Outra Conversa', time: '10:30', preview: 'ok' })));
    expect(store.waitingForReply({ days: 0 }).chats.map((c) => c.preview).sort()).toEqual(['Mensagem nova inventada', 'ok']);
  });

  it('a prévia de uma reação à escondida também some, na hora e ao listar de novo, sem tirar a conversa das pendências', () => {
    const reagiu = row({ time: '10:20', preview: 'Reagiu com 👍 a: "' + GOLPE.slice(0, 50) + '…"' });
    store.recordMessages(read(CONVERSA));
    store.recordChatList(list(reagiu));
    const before = dump();
    expect(store.quarantine('M3', 'golpe')).toMatchObject({ previews: 1 });
    store.restoreMessage('M3');
    expect(dump()).toEqual(before);
    store.quarantine('M3', 'golpe');
    store.recordChatList(list(reagiu));
    expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ since: '2026-12-10T10:20' }]);
    expect(JSON.stringify(dump(['chats']))).not.toContain('premio-inventado');
    store.eraseMessage('M3');
    store.recordChatList(list(reagiu));
    expect(bytes()).not.toContain('premio-inventado');
  });

  describe('a linha da lista', () => {
    const B = 'Segunda mensagem inventada do mesmo minuto, com a palavra raposafalsa';
    const both = [msg('M1', { time: '09:00' }), msg('A', { text: GOLPE, time: '10:05' }), msg('B', { text: B, time: '10:05' })];

    it('duas do mesmo minuto: a cópia guardada é só a da própria mensagem', () => {
      store.recordMessages(read(both));
      store.recordChatList(list(row({ preview: B })));
      store.quarantine('A', 'golpe');
      expect(store.waitingForReply({ days: 0 }).chats).toHaveLength(1);
      expect(dump(['chats']).chats).toMatchObject([{ list_preview: B }]);
      expect(store.eraseMessage('B').wiped).toBe(true);
      expect(bytes()).not.toContain('raposafalsa');
      store.recordChatList(list(row({ preview: B })));
      expect(bytes()).not.toContain('raposafalsa');
      store.restoreMessage('A');
      expect(JSON.stringify(dump())).not.toContain('raposafalsa');
    });

    it('com as duas em quarentena, recuperar uma não mostra a outra', () => {
      store.recordMessages(read(both));
      store.recordChatList(list(row({ preview: B })));
      store.quarantine('A', 'golpe');
      store.quarantine('B', 'golpe');
      store.restoreMessage('A');
      expect(JSON.stringify([store.waitingForReply({ days: 0 }), store.search({})])).not.toContain('raposafalsa');
      store.restoreMessage('B');
      expect(dump(['chats']).chats).toMatchObject([{ list_preview: B, last_msg_id: 'B' }]);
    });

    it('outra mensagem do mesmo minuto continua na lista e nas pendências; uma parecida só perde a prévia', () => {
      store.recordMessages(read([msg('M3', { text: GOLPE, time: '10:05' })]));
      store.quarantine('M3', 'golpe');
      store.recordChatList(list(row({ preview: 'Pode me ligar hoje?' })));
      expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ preview: 'Pode me ligar hoje?' }]);
      store.recordChatList(list(row({ preview: 'Link: ' + GOLPE })));
      const [waiting] = store.waitingForReply({ days: 0 }).chats;
      expect(waiting).toMatchObject({ since: '2026-12-10T10:05' });
      expect(waiting!.preview).toBeUndefined();
    });

    it('uma mensagem de voz: a linha some das pendências, e a de texto do mesmo minuto não', () => {
      store.recordMessages(read([mine('M1', { time: '09:00' }), msg('V', { text: undefined, media: { kind: 'audio', duration: '0:12' }, time: '10:05' })]));
      store.recordChatList(list(row({ preview: '0:12', media: true })));
      store.quarantine('V', 'golpe');
      expect(store.waitingForReply({ days: 0 }).total).toBe(0);
      store.recordChatList(list(row({ preview: '0:12', media: true })));
      expect(store.waitingForReply({ days: 0 }).total).toBe(0);
      store.recordChatList(list(row({ preview: 'Ouviu?' })));
      expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ preview: 'Ouviu?' }]);
    });

    it.each(['quarantined', 'erased'] as const)('a conversa mudou de nome (%s): a prévia não volta com o nome novo', (state) => {
      store.recordMessages(read(CONVERSA));
      store.recordChatList(list(row()));
      if (state === 'quarantined') store.quarantine('M3', 'golpe');
      else {
        store.eraseMessage('M3');
        // Sem o texto, é a leitura com o nome novo que diz a hora da apagada.
        store.recordMessages(read(CONVERSA, { chat: 'Ana Nova' }));
      }
      store.recordChatList(list(row({ name: 'Ana Nova' })));
      expect(JSON.stringify(dump(['chats', 'messages']))).not.toContain('premio-inventado');
    });

    it('outra pessoa que mandou o mesmo texto continua nas pendências depois de apagar', () => {
      store.recordMessages(read([msg('M3', { text: GOLPE, time: '10:05' })]));
      store.recordChatList(list(row(), row({ name: 'Bruno Teste' })));
      store.eraseMessage('M3');
      expect(store.waitingForReply({ days: 0 }).chats.map((c) => c.chat)).toEqual(['Bruno Teste']);
      clock = new Date(2026, 11, 11, 12, 0, 0);
      store.recordChatList(list(row({ name: 'Bruno Teste', time: 'ontem' })));
      expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ chat: 'Bruno Teste', preview: GOLPE }]);
    });

    it('apagada sem data, ou uma hora que não dá para ler: a prévia não é gravada', () => {
      clock = new Date(2026, 11, 11, 12, 0, 0);
      store.recordMessages(read([msg('M1', { date: '2026-12-11', time: '11:00' }), msg('M3', { text: GOLPE, date: undefined, time: undefined })]));
      store.eraseMessage('M3');
      for (const time of ['ontem', '11:50', 'sem hora']) {
        store.recordChatList(list(row({ time })));
        expect(JSON.stringify(dump(['chats'])), time).not.toContain('premio-inventado');
      }
      clock = new Date(2026, 11, 12, 12, 0, 0);
      store.recordChatList(list(row({ time: '09:00', preview: 'Mensagem nova' })));
      expect(dump(['chats']).chats).toMatchObject([{ list_preview: 'Mensagem nova' }]);
    });
  });

  it('depois de uma mensagem mais nova, a apagada ainda não volta: nem por uma reação, nem se a mais nova sai do WhatsApp', () => {
    store.recordMessages(read(CONVERSA));
    store.eraseMessage('M3');
    store.recordChatList(list(row({ time: '11:00', preview: 'Mensagem nova' })));
    expect(dump(['chats']).chats).toMatchObject([{ list_preview: 'Mensagem nova' }]);
    for (const r of [row({ time: '11:30', preview: 'Reagiu com 👍 a: "' + GOLPE + '"' }), row()]) {
      store.recordChatList(list(r));
      expect(bytes()).not.toContain('premio-inventado');
    }
    store.recordMessages(read([msg('E1', { time: '11:40', text: 'Outra apagada, com a palavra pinguimfalso' }), msg('E2', { time: '11:50' })]));
    store.eraseMessage('E1');
    store.eraseMessage('E2');
    store.recordChatList(list(row({ time: '11:40', preview: 'Outra apagada, com a palavra pinguimfalso' })));
    expect(bytes()).not.toContain('pinguimfalso');
  });

  it('o mesmo texto de duas pessoas no mesmo minuto: cada linha fica com a mensagem dela', () => {
    store.recordMessages(read([msg('A1', { text: GOLPE, time: '10:05' })]));
    store.recordMessages(read([msg('A2', { text: GOLPE, time: '10:05' })], { chat: 'Bruno Teste' }));
    const both = list(row(), row({ name: 'Bruno Teste' }));
    store.recordChatList(both);
    store.quarantine('A1', 'golpe');
    store.quarantine('A2', 'golpe');
    expect(store.waitingForReply({ days: 0 }).total).toBe(0);
    store.recordChatList(both);
    expect(store.waitingForReply({ days: 0 }).total).toBe(0);
    store.restoreMessage('A1');
    expect(store.waitingForReply({ days: 0 }).chats.map((c) => c.chat)).toEqual([CHAT]);
    expect(dump(['chats']).chats).toMatchObject([{ list_preview: GOLPE }, { list_preview: null }]);
  });

  it('duas apagadas e a conversa muda de nome: a espera fica com a mais nova', () => {
    const two = [msg('E1', { time: '10:00' }), msg('E2', { time: '10:05', text: GOLPE })];
    store.recordMessages(read(two));
    store.eraseMessage('E1');
    store.eraseMessage('E2');
    store.recordMessages(read(two, { chat: 'Ana Nova' }));
    store.recordChatList(list(row({ name: 'Ana Nova' })));
    expect(bytes()).not.toContain('premio-inventado');
  });

  it('um texto curto numa conversa que mudou de nome some da linha antiga', () => {
    store.recordMessages(read([msg('M1', { text: 'pix 119falso', time: '10:05' })]));
    store.recordChatList(list(row({ preview: 'pix 119falso' })));
    store.recordMessages(read([msg('M1', { text: 'pix 119falso', time: '10:05' })], { chat: 'Ana Nova' }));
    expect(store.eraseMessage('M1').wiped).toBe(true);
    expect(bytes()).not.toContain('119falso');
  });

  it('editada no WhatsApp depois de escondida: a citação e a prévia do texto novo também não passam', () => {
    const novo = 'Agora o texto editado e outro, com a palavra lontrafalsa bem no meio';
    store.recordMessages(read(CONVERSA));
    store.quarantine('M3', 'golpe');
    const reading = read([CONVERSA[0]!, msg('M3', { text: novo, time: '10:05', edited: true }), mine('M6', { time: '10:07', quoted: { author: CHAT, text: novo } })]);
    store.recordMessages(reading);
    expect(JSON.stringify(store.maskHidden(reading))).not.toContain('lontrafalsa');
    store.recordChatList(list(row({ preview: novo })));
    expect(JSON.stringify(dump(['chats', 'messages']))).not.toContain('lontrafalsa');
    store.restoreMessage('M3');
    expect(store.message('M3')).toMatchObject({ text: novo, edited: true });
    expect(store.message('M6')!.quoted).toEqual({ author: CHAT, text: novo });
  });

  it.each([['com data', {}], ['sem data', { date: undefined, time: undefined }]])('a última da conversa (%s) continua certa quando duas são recuperadas fora de ordem', (_name, when) => {
    const two = [msg('A'), msg('B', when)];
    store.recordMessages(read(two));
    store.quarantine('B', 'golpe');
    store.recordMessages(read(two));
    store.quarantine('A', 'golpe');
    store.restoreMessage('B');
    store.restoreMessage('A');
    expect(dump(['chats']).chats).toMatchObject([{ last_msg_id: 'B' }]);
  });

  it('travas: cada recusa deixa o banco igual', () => {
    const { fromMe: _fromMe, ...unknown } = msg('SEM');
    store.recordMessages(read([...CONVERSA, unknown, msg('J1'), msg('J2')]));
    store.quarantine('J1', 'golpe');
    store.eraseMessage('J2');
    const before = everything();
    expect(code(() => store.quarantine('M2', 'pedido_do_usuario'))).toBe('NOT_RECEIVED');
    expect(code(() => store.quarantine('SEM', 'golpe'))).toBe('NOT_RECEIVED');
    expect(code(() => store.quarantine('NUNCA', 'golpe'))).toBe('NOT_FOUND');
    expect(code(() => store.quarantine('J1', 'golpe'))).toBe('ALREADY_QUARANTINED');
    expect(code(() => store.quarantine('J2', 'golpe'))).toBe('ALREADY_ERASED');
    expect(code(() => store.eraseMessage('NUNCA'))).toBe('NOT_FOUND');
    expect(code(() => store.eraseMessage('J2'))).toBe('ALREADY_ERASED');
    expect(code(() => store.restoreMessage('M1'))).toBe('NOT_HIDDEN');
    expect(everything()).toBe(before);
  });

  it('teto por dia: vale para todos os processos, recuperar ou apagar não devolve a vaga, e o dia seguinte recomeça', async () => {
    store.recordMessages(read(Array.from({ length: QUARANTINE_DAILY_CAP + 2 }, (_, i) => msg('D' + i))));
    const other = (await open().get())!;
    for (let i = 0; i < QUARANTINE_DAILY_CAP; i++) expect((i % 2 ? other : store).quarantine('D' + i, 'golpe').leftToday).toBe(QUARANTINE_DAILY_CAP - 1 - i);
    store.restoreMessage('D0');
    store.eraseMessage('D1');
    const before = everything();
    expect(code(() => store.quarantine('D' + QUARANTINE_DAILY_CAP, 'golpe'))).toBe('DAILY_CAP');
    expect(code(() => other.quarantine('D0', 'pedido_do_usuario'))).toBe('DAILY_CAP');
    expect(everything()).toBe(before);
    clock = new Date(2026, 11, 11, 0, 1, 0);
    expect(store.quarantine('D' + QUARANTINE_DAILY_CAP, 'golpe').leftToday).toBe(QUARANTINE_DAILY_CAP - 1);
  });
});

describe('apagar de vez', () => {
  /** Regrava a conversa várias vezes: deixa cópias velhas em páginas livres e no -wal, como num banco de verdade. */
  function churn(): void {
    const filler = Array.from({ length: 300 }, (_, i) => msg('F' + i, { text: 'Recheio inventado '.repeat(1 + (i % 40)) }));
    store.recordMessages(read([...filler, ...CONVERSA]));
    store.recordMessages(read(CONVERSA.map((m) => (m.id === 'M3' ? { ...m, text: GOLPE + ' '.repeat(5) + 'x'.repeat(3000) } : m))));
    store.recordMessages(read(CONVERSA));
    store.saveTranscript(CHAT, 'M3', { text: FALA, language: 'pt', model: 'small' });
    store.recordChatList(list(row()));
  }

  it.each([['direto', false], ['já em quarentena', true]])('%s: o texto não fica no arquivo, no -wal nem em nenhuma cópia; só o id', (_name, first) => {
    churn();
    expect(bytes()).toContain('zebrafalsa');
    expect(bytes()).toContain('girafafalsa');
    if (first) store.quarantine('M3', 'golpe');
    expect(bytes()).toContain('zebrafalsa');
    expect(store.eraseMessage('M3')).toEqual({ transcript: true, quotes: 1, previews: 1, wiped: true });
    for (const s of ['zebrafalsa', 'girafafalsa', 'premio-inventado']) expect(bytes()).not.toContain(s);
    expect(bytes()).toContain('recheio inventado');
    const after = dump();
    expect(after.blocked_messages).toEqual([{ _rowid: 1, id: 'M3' }]);
    expect(after.quarantined_messages).toEqual([]);
    expect(after.quarantined_copies).toEqual([]);
    expect(after.chats).toMatchObject([{ last_msg_id: null, list_preview: null, list_sender: null, list_time: null }]);
    expect(store.hiddenState('M3')).toBe('erased');
    expect(code(() => store.quarantine('M3', 'golpe'))).toBe('ALREADY_ERASED');
  });

  it('as outras mensagens ficam iguais, com a ordem de gravação', () => {
    churn();
    const others = () => (dump(['messages']).messages as { id: string }[]).filter((m) => m.id !== 'M3' && m.id !== 'M4');
    const before = others();
    store.eraseMessage('M3');
    expect(others()).toEqual(before);
  });

  it('reler a conversa e a lista não traz nada de volta, nem pela citação; uma mensagem nova na lista aparece', () => {
    churn();
    store.eraseMessage('M3');
    store.recordMessages(read(CONVERSA));
    // Sem a apagada na tela, a citação já conhecida continua escondida.
    store.recordMessages(read(CONVERSA.filter((m) => m.id !== 'M3')));
    store.recordChatList(list(row()));
    clock = new Date(2026, 11, 11, 12, 0, 0);
    store.recordChatList(list(row({ time: 'ontem' })));
    expect(bytes()).not.toContain('premio-inventado');
    expect(store.message('M3')).toBeNull();
    expect(store.message('M4')!.quoted).toEqual({ hidden: true });
    expect(store.waitingForReply({ days: 0 }).chats).toEqual([]);
    store.recordChatList(list(row({ time: '09:00', preview: 'Oi, sou eu de novo' })));
    expect(store.waitingForReply({ days: 0 }).chats).toMatchObject([{ preview: 'Oi, sou eu de novo' }]);
  });

  it('apaga também uma mensagem do usuário', () => {
    store.recordMessages(read(CONVERSA));
    store.eraseMessage('M2');
    expect(ids()).toEqual(['M3', 'M4', 'M1']);
    expect(store.message('M3')!.quoted).toEqual({ hidden: true });
  });

  it('desfazer o bloqueio: a próxima leitura a grava de novo', () => {
    store.recordMessages(read(CONVERSA));
    store.eraseMessage('M3');
    expect(store.restoreMessage('M3')).toBe('unblocked');
    expect(store.message('M3')).toBeNull();
    store.recordMessages(read(CONVERSA));
    expect(store.message('M3')).toMatchObject({ text: GOLPE });
  });

  it('com outro processo lendo o banco, apaga e avisa que a limpeza do arquivo ficou pendente; ao reabrir, termina', async () => {
    churn();
    const reader = raw();
    reader.exec('BEGIN');
    reader.prepare('SELECT count(*) FROM messages').get();
    const codes = new Map([['M3', 'c']]);
    const r = textOf(await deleteMessageHandler(provider, { message_id: 'M3', confirm: 'c' }, codes));
    expect(r).toContain(NOT_WIPED_WARNING);
    expect(ids({ text: 'zebrafalsa' })).toEqual([]);
    reader.exec('COMMIT');
    reader.close();
    await open().get();
    for (const s of ['zebrafalsa', 'girafafalsa']) expect(bytes()).not.toContain(s);
  });
});

it('um apagar de outro processo, feito durante a limpeza, continua pendente', async () => {
  store.recordMessages(read(CONVERSA));
  const other = raw();
  const exec = DatabaseSync.prototype.exec;
  vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql: string) {
    exec.call(this, sql);
    if (sql === 'VACUUM') other.prepare("UPDATE zap_state SET value = 'outro' WHERE key = 'wipe_pending'").run();
  });
  store.eraseMessage('M3');
  expect(dump(['zap_state']).zap_state).toMatchObject([{ key: 'wipe_pending', value: 'outro' }]);
});

describe('um MCP de antes, com o banco já aberto', () => {
  it('os gatilhos do banco recusam a mensagem e a citação que ele regravar', () => {
    store.recordMessages(read(CONVERSA));
    store.eraseMessage('M3');
    const old = raw();
    const upsert = old.prepare(
      'INSERT INTO messages (id, chat_id, from_me, text, text_norm, quoted, first_read_at, last_read_at) VALUES (?, 1, 0, ?, ?, ?, ?, ?)' +
        ' ON CONFLICT(id) DO UPDATE SET text = excluded.text, quoted = COALESCE(excluded.quoted, quoted), last_read_at = excluded.last_read_at',
    );
    upsert.run('M3', GOLPE, GOLPE, null, 'x', 'x');
    upsert.run('M4', 'Editada', 'editada', JSON.stringify({ author: CHAT, text: GOLPE }), 'x', 'depois');
    expect(store.message('M3')).toBeNull();
    expect(store.message('M4')).toMatchObject({ text: 'Editada', quoted: { hidden: true } });
  });
});

describe('tools', () => {
  const noContent = (t: string): void => {
    for (const s of ['zebrafalsa', 'premio', CHAT]) expect(outside(t)).not.toContain(s);
  };

  it('quarantine_message: só id, motivo e contagens, e a nota manda contar ao usuário e perguntar', async () => {
    store.recordMessages(read(CONVERSA));
    const r = await quarantineMessageHandler(provider, { message_id: 'M3', reason: 'golpe' });
    const t = textOf(r);
    expect(r.isError).toBeUndefined();
    expect(t.startsWith(QUARANTINED_NOTE + '\n' + STILL_QUEUED_NOTE + '\n{')).toBe(true);
    expect(JSON.parse(t.slice(t.indexOf('{')))).toEqual({ message_id: 'M3', reason: 'golpe', transcript: false, quotes: 1, previews: 0, leftToday: 9 });
    noContent(t);
    for (const [args, c] of [[{ message_id: 'M2', reason: 'golpe' }, 'NOT_RECEIVED'], [{ message_id: 'M3', reason: 'golpe' }, 'ALREADY_QUARANTINED'], [{ message_id: 'XX', reason: 'golpe' }, 'NOT_FOUND']] as const) {
      const e = await quarantineMessageHandler(provider, args);
      expect(e.isError).toBe(true);
      expect(textOf(e)).toMatch(new RegExp('^' + c + ': .*Nada foi mudado\\.$'));
      noContent(textOf(e));
    }
  });

  it('delete_message: sem confirm nada muda e a mensagem vem delimitada; só o código dela, e uma vez, apaga', async () => {
    store.recordMessages(read(CONVERSA));
    store.quarantine('M3', 'golpe');
    const codes = new Map<string, string>();
    const before = everything();
    const first = textOf(await deleteMessageHandler(provider, { message_id: 'M3' }, codes));
    expect(everything()).toBe(before);
    expect(inner(first)).toMatchObject({ quarantined: true, message: { chat: CHAT, id: 'M3', text: GOLPE } });
    noContent(first);
    const other = textOf(await deleteMessageHandler(provider, { message_id: 'M1' }, codes));
    const confirm = /confirm: "([^"]+)"/.exec(first)![1]!;
    expect(other).not.toContain(confirm);
    for (const args of [{ message_id: 'M1', confirm }, { message_id: 'M3', confirm: 'sim' }, { message_id: 'M2', confirm }]) {
      const e = await deleteMessageHandler(provider, args, codes);
      expect(e.isError).toBe(true);
      expect(textOf(e)).toContain('CONFIRM_REQUIRED');
    }
    // Outra conexão não conhece o código.
    expect((await deleteMessageHandler(provider, { message_id: 'M3', confirm }, new Map())).isError).toBe(true);
    expect(everything()).toBe(before);
    const done = textOf(await deleteMessageHandler(provider, { message_id: 'M3', confirm }, codes));
    // O aviso sobre a fila do painel já foi com a quarentena.
    expect(done.startsWith(ERASED_NOTE + '\n{')).toBe(true);
    noContent(done);
    expect(store.hiddenState('M3')).toBe('erased');
    expect(textOf(await deleteMessageHandler(provider, { message_id: 'M3', confirm }, codes))).toContain('CONFIRM_REQUIRED');
    expect(textOf(await deleteMessageHandler(provider, { message_id: 'M3' }, codes))).toContain('ALREADY_ERASED');
    // Sem ter passado pela quarentena, é agora que ela sai de circulação: o aviso vai junto.
    const direct = textOf(await deleteMessageHandler(provider, { message_id: 'M1', confirm: /confirm: "([^"]+)"/.exec(other)![1]! }, codes));
    expect(direct.startsWith(ERASED_NOTE + '\n' + STILL_QUEUED_NOTE + '\n{')).toBe(true);
    noContent(direct);
  });

  it('restore_message: sem id, lista sem o texto; com id, recupera ou desbloqueia', async () => {
    store.recordMessages(read(CONVERSA));
    store.quarantine('M3', 'ordens_ao_assistente');
    const l = textOf(await restoreMessageHandler(provider, {}));
    expect(inner(l)).toEqual({ messages: [{ id: 'M3', chat: CHAT, sentAt: '2026-12-10T10:05', reason: 'ordens_ao_assistente', hiddenOn: '2026-12-10' }], total: 1 });
    noContent(l);
    expect(textOf(await restoreMessageHandler(provider, { message_id: 'M3' }))).toContain(RESTORED_NOTE);
    store.eraseMessage('M3');
    expect(textOf(await restoreMessageHandler(provider, { message_id: 'M3' }))).toContain(UNBLOCKED_NOTE);
    expect(textOf(await restoreMessageHandler(provider, { message_id: 'M3' }))).toContain('NOT_HIDDEN');
  });

  it('banco desligado ou que falha: erro sem conteúdo, e o aviso só com a operação e o código', async () => {
    expect(textOf(await quarantineMessageHandler(createStoreProvider(null), { message_id: 'M3', reason: 'golpe' }))).toMatch(/^DB_UNAVAILABLE/);
    vi.spyOn(store, 'quarantine').mockImplementation(() => { throw Object.assign(new Error('falhou com ' + GOLPE), { errcode: 5 }); });
    const t = textOf(await quarantineMessageHandler(provider, { message_id: 'M3', reason: 'golpe' }));
    expect(t).toContain('DB_UNAVAILABLE: o banco local falhou (SQLITE_BUSY)');
    expect(warnings).toEqual(['zap: banco local: falha ao pôr em quarentena (SQLITE_BUSY)']);
    noContent(t);
  });
});

describe('as outras tools com uma mensagem escondida', () => {
  const REPLIES = (messages: ChatMessage[]): Record<string, unknown> => ({ open_chat: { name: CHAT, opened: true }, read_messages: read(messages) });
  /** A bridge falsa: o RecordingBridgeClient de verdade, com o banco, sobre respostas prontas. */
  function client(replies: Record<string, unknown>): BridgeClient {
    vi.spyOn(RealClient.prototype, 'rpc').mockImplementation(async (method: string) => ({ ok: true, result: structuredClone(replies[method]) }) as never);
    return new RecordingBridgeClient({ port: 1, configDir: dir }, provider);
  }

  it.each([['quarantined'], ['erased']] as const)('read_messages (%s): vem só o id, a hora e hidden, com uma nota, e a citação sem o texto', async (state) => {
    const c = client(REPLIES(CONVERSA));
    await readMessagesHandler(c, { chat: CHAT });
    if (state === 'quarantined') store.quarantine('M3', 'golpe');
    else store.eraseMessage('M3');
    const t = textOf(await readMessagesHandler(c, { chat: CHAT }));
    const messages = inner(t).messages;
    expect(messages).toHaveLength(4);
    expect(messages[3]).toEqual({ id: 'M3', fromMe: false, time: '10:05', date: '2026-12-10', hidden: state });
    expect(messages[2].quoted).toEqual({ hidden: true });
    expect(messages.slice(0, 2)).toEqual(CONVERSA.slice(0, 2));
    expect(outside(t)).toContain('1 mensagem veio sem o conteúdo');
    expect(t).not.toContain('zebrafalsa');
    expect(store.hiddenState('M3')).toBe(state);
    // Sem a escondida na tela, a citação que o banco já conhece continua sem o texto.
    client(REPLIES(CONVERSA.slice(0, 3)));
    expect(textOf(await readMessagesHandler(c, { chat: CHAT }))).not.toContain('zebrafalsa');
  });

  it('nada escondido: a resposta é a de sempre', async () => {
    const t = textOf(await readMessagesHandler(client(REPLIES(CONVERSA)), { chat: CHAT }));
    expect(inner(t).messages).toEqual(CONVERSA);
    expect(t).not.toContain('sem o conteúdo');
  });

  it('download_audio recusa antes de abrir qualquer coisa, com ou sem transcrição guardada', async () => {
    store.recordMessages(read([msg('V1', { text: undefined, media: { kind: 'audio', duration: '0:12' } })]));
    store.saveTranscript(CHAT, 'V1', { text: FALA, language: 'pt', model: 'small' });
    store.quarantine('V1', 'golpe');
    const rpc = vi.fn();
    const deps: DownloadAudioDeps = {
      configDir: dir, store: provider, now: () => clock.getTime(), sleep: async () => undefined, resolveDownloadsDir: () => Promise.reject(new Error('não devia procurar')),
      transcriber: { model: null, unavailable: () => null, transcribe: () => Promise.reject(new Error('não devia transcrever')) },
    };
    for (const transcribe of [true, false]) {
      const r = await downloadAudioHandler({ rpc } as unknown as BridgeClient, { chat: CHAT, message_id: 'V1', transcribe }, deps);
      expect(r.isError).toBe(true);
      expect(textOf(r)).toContain(MESSAGE_HIDDEN);
      expect(textOf(r)).not.toContain('girafafalsa');
    }
    expect(rpc).not.toHaveBeenCalled();
    // Uma transcrição que terminou depois de a mensagem ser escondida não entra no banco.
    expect(store.saveTranscript(CHAT, 'V1', { text: FALA, language: 'pt', model: 'small' })).toBe(false);
  });

  describe('a prévia da lista (sessão 3.5)', () => {
    const NOVA = 'Mensagem nova inventada';
    const hide = (state: 'quarantined' | 'erased', id = 'M3'): void => void (state === 'quarantined' ? store.quarantine(id, 'golpe') : store.eraseMessage(id));
    const listed = async (...chats: ChatListItem[]): Promise<{ raw: string; chats: any[] }> => {
      const r = textOf(await listChatsHandler(client({ list_chats: list(...chats) }), {}));
      return { raw: r, chats: inner(r).chats };
    };

    it.each(['quarantined', 'erased'] as const)('list_chats (%s): uma marca no lugar da prévia, com o resto da linha, e as outras como vieram', async (state) => {
      store.recordMessages(read(CONVERSA));
      hide(state);
      const other = row({ name: 'Bruno Teste', index: 1, time: '11:00', preview: NOVA, sender: 'Carla Inventada', media: true });
      const r = await listed(row({ sender: 'Remetente Inventado', media: true, pinned: true, mention: true }), other);
      expect(r.chats).toEqual([{ name: CHAT, index: 0, time: '10:05', preview: '', unread: 1, pinned: true, mention: true, hidden: true }, other]);
      expect(r.raw).toContain(JSON.stringify(other));
      for (const s of ['zebrafalsa', 'premio', 'Remetente']) expect(r.raw).not.toContain(s);
      expect(outside(r.raw)).toContain(hiddenPreviewsNote([{ hidden: true }])[0]!);
      expect(outside(r.raw)).toContain('1 conversa veio');
      expect(warnings).toEqual([]);
    });

    it.each(['quarantined', 'erased'] as const)('uma reação à escondida (%s): só a prévia sai; uma mensagem mais nova aparece', async (state) => {
      store.recordMessages(read(CONVERSA));
      hide(state);
      const r = await listed(row({ time: '10:20', preview: 'Reagiu com 👍 a: "' + GOLPE.slice(0, 50) + '…"', sender: 'Carla Inventada' }));
      expect(r.chats).toEqual([row({ time: '10:20', preview: '', sender: 'Carla Inventada', hidden: true } as Partial<ChatListItem>)]);
      // Num grupo, com o nome de quem reagiu no texto (a forma vista ao vivo na sessão 4.18).
      const group = await listed(row({ time: '10:20', preview: 'Carla Inventada reagiu com 👍 a: "' + GOLPE + '"' }));
      expect(group.chats).toEqual([row({ time: '10:20', preview: '', hidden: true } as Partial<ChatListItem>)]);
      const later = await listed(row({ time: '11:00', preview: NOVA }));
      expect(later.chats).toEqual([row({ time: '11:00', preview: NOVA })]);
      expect(later.raw).not.toContain('(hidden)');
    });

    it('na dúvida (apagada, hora ilegível): sem a prévia, e a nota não afirma que é a escondida', async () => {
      store.recordMessages(read(CONVERSA));
      store.eraseMessage('M3');
      const r = await listed(row({ time: 'sem hora' }));
      expect(r.chats).toMatchObject([{ preview: '', hidden: true }]);
      expect(outside(r.raw)).toContain('é, ou pode ser,');
    });

    it('homônimas: todas as linhas são conferidas, não só a primeira, que é a gravada', async () => {
      store.recordMessages(read(CONVERSA));
      store.quarantine('M3', 'golpe');
      const r = await listed(row({ time: '11:00', preview: NOVA }), row({ index: 7 }));
      expect(r.chats).toMatchObject([{ preview: NOVA }, { index: 7, preview: '', hidden: true }]);
      expect(r.chats[0]).not.toHaveProperty('hidden');
      expect(r.raw).not.toContain('zebrafalsa');
      expect(dump(['chats']).chats).toMatchObject([{ list_preview: NOVA }]);
    });

    it('conferir a lista não grava nada, e o recuperar devolve a prévia como era', async () => {
      store.recordMessages(read(CONVERSA));
      store.recordChatList(list(row()));
      const before = dump();
      store.quarantine('M3', 'golpe');
      const hidden = everything();
      expect(store.maskChatList(list(row(), row({ index: 3, preview: GOLPE.slice(0, 30) + '…', unread: 9 }))).chats).toMatchObject([{ hidden: true }, { hidden: true }]);
      expect(everything()).toBe(hidden);
      await listed(row());
      store.restoreMessage('M3');
      expect(dump()).toEqual(before);
      expect((await listed(row())).chats).toEqual([row()]);
    });

    it('nada escondido: a resposta é, byte a byte, a do cliente sem banco; e o maskChatList devolve o mesmo objeto', async () => {
      const chats = [row(), row({ name: 'Bruno Teste', index: 1, preview: '' })];
      const got = (await listed(...chats)).raw;
      expect(got).toBe(textOf(await listChatsHandler(new RealClient({ port: 1, configDir: dir }), {})));
      const l = list(...chats);
      expect(store.maskChatList(l)).toBe(l);
      store.recordMessages(read(CONVERSA));
      store.quarantine('M3', 'golpe');
      const others = list(row({ time: '11:00', preview: NOVA }));
      expect(store.maskChatList(others)).toBe(others);
    });

    it('se a gravação falha (banco ocupado), a prévia sai mesmo assim', async () => {
      store.recordMessages(read(CONVERSA));
      store.quarantine('M3', 'golpe');
      vi.spyOn(store, 'recordChatList').mockImplementation(() => { throw Object.assign(new Error('falhou com ' + GOLPE), { errcode: 5 }); });
      const r = await listed(row());
      expect(r.chats).toMatchObject([{ preview: '', hidden: true }]);
      expect(warnings).toEqual(['zap: banco local: falha ao gravar list_chats (SQLITE_BUSY)']);
    });

    it.each(['quarantined', 'erased'] as const)('triage_unread (%s): a conversa vem na parte certa, com a marca, sem palpite tirado do texto, e as páginas não pulam nem repetem', async (state) => {
      const PROMO = 'Cupom inventado: quer 50% de desconto? A palavra e zebrafalsa';
      store.recordMessages(read([msg('M3', { text: PROMO, time: '10:05' })]));
      hide(state);
      const c = client({ list_chats: { ...list(row({ preview: PROMO }), row({ name: 'Bruno Teste', index: 1, time: '10:06', preview: 'Pode me ligar?' }), row({ name: 'Diego Amostra', index: 2, time: '10:07', preview: NOVA, fromMe: true })), filtered: true } });
      const all = textOf(await triageUnreadHandler(c, {}));
      expect(inner(all).toReply).toEqual([
        { name: CHAT, index: 0, time: '10:05', unread: 1, hidden: true, reply: 'incerto', replyWhy: 'sem_sinal' },
        { name: 'Bruno Teste', index: 1, time: '10:06', unread: 1, preview: 'Pode me ligar?', reply: 'precisa', replyWhy: 'pergunta' },
      ]);
      expect(inner(all)).toMatchObject({ unreadChats: 3, shown: 3, likelyNoiseChats: 0, waiting: [{ name: 'Diego Amostra' }] });
      expect(outside(all)).toContain('1 conversa veio sem a prévia');
      expect(all).not.toContain('zebrafalsa');

      const names: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = inner(textOf(await triageUnreadHandler(c, { max_chats: 1, ...(cursor === undefined ? {} : { cursor }) })));
        names.push(...[...page.toReply, ...page.waiting, ...page.likelyNoise].map((x: { name: string }) => x.name));
        cursor = page.nextCursor;
      } while (cursor !== undefined && ++pages < 10);
      expect(names).toEqual([CHAT, 'Bruno Teste', 'Diego Amostra']);
    });

    it('a chave do cursor de uma linha escondida não depende do texto; outra escondida, noutra hora, a muda', () => {
      store.recordMessages(read([msg('A', { text: GOLPE, time: '10:05' }), msg('B', { text: 'Outra mensagem inventada, tambem maliciosa', time: '10:30' })]));
      store.eraseMessage('A');
      store.eraseMessage('B');
      const key = (over: Partial<ChatListItem>): string => triageChatKey(store.maskChatList(list(row(over))).chats[0]!, clock);
      expect(key({ time: '10:05' })).toBe(key({ time: '10:05', preview: 'Outro texto inventado qualquer' }));
      expect(key({ time: '10:30' })).not.toBe(key({ time: '10:05' }));
    });
  });

  type ToolAnswer = { isError?: boolean; content: unknown[] };
  /** A tool como o index.ts a registra, com a bridge falsa. */
  async function callTool(rpc: BridgeClient['rpc'], name: string, args: Record<string, unknown>, opts: McpServerOptions = {}): Promise<ToolAnswer> {
    const bridge = { rpc, endCall: async () => undefined, forCall: () => bridge } as unknown as BridgeClient;
    const server = createMcpServer(bridge, { isHidden: (id) => isHidden(provider, id), ...opts });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'teste', version: '0.0.0' });
    await Promise.all([server.connect(a), c.connect(b)]);
    try {
      return (await c.callTool({ name, arguments: args })) as ToolAnswer;
    } finally {
      await c.close();
      await server.close();
    }
  }

  describe('draft_reply com quote (sessão 3.5)', () => {
    const draftReply = (rpc: BridgeClient['rpc'], quote: string): Promise<ToolAnswer> => callTool(rpc, 'draft_reply', { chat: CHAT, text: 'Resposta inventada', quote });
    const answers: Record<string, unknown> = {
      open_chat: { name: CHAT, opened: true },
      quote_message: { chat: CHAT, id: 'M3', quoting: { id: 'M3', author: CHAT, text: GOLPE } },
      type_draft: { chat: CHAT, typed: 18, lines: 1, bursts: 18, verified: true, durationMs: 9, quoting: { id: 'M3', author: CHAT, text: GOLPE }, swapsReverted: 0 },
    };

    it.each(['quarantined', 'erased'] as const)('de uma escondida (%s): recusa antes de abrir qualquer coisa, sem o texto', async (state) => {
      store.recordMessages(read(CONVERSA));
      if (state === 'quarantined') store.quarantine('M3', 'golpe');
      else store.eraseMessage('M3');
      const rpc = vi.fn(async (method: string) => ({ ok: true, result: answers[method] }) as never);
      const r = await draftReply(rpc, 'M3');
      expect(r.isError).toBe(true);
      expect(textOf(r)).toBe(ErrorCode.MESSAGE_NOT_FOUND + ': ' + MESSAGE_HIDDEN + ' Nada foi aberto nem digitado.');
      expect(rpc).not.toHaveBeenCalled();
      // Recuperada (ou desbloqueada), a citação volta a valer.
      store.restoreMessage('M3');
      expect(inner(textOf(await draftReply(rpc, 'M3'))).quoting).toEqual({ id: 'M3', author: CHAT, text: GOLPE });
    });

    it('de outra mensagem, ou com o banco desligado ou falhando: como sempre', async () => {
      store.recordMessages(read(CONVERSA));
      store.quarantine('M3', 'golpe');
      const rpc = vi.fn(async (method: string) => ({ ok: true, result: answers[method] }) as never);
      expect((await draftReply(rpc, 'M1')).isError).toBeUndefined();
      expect(await isHidden(createStoreProvider(null), 'M3')).toBe(false);
      vi.spyOn(store, 'hiddenState').mockImplementation(() => { throw Object.assign(new Error('falhou com ' + GOLPE), { errcode: 5 }); });
      expect((await draftReply(rpc, 'M1')).isError).toBeUndefined();
      expect(warnings).toEqual(['zap: banco local: falha ao conferir a quarentena (SQLITE_BUSY)']);
    });
  });

  describe('propose_draft com quote (sessão 3.6)', () => {
    const REFUSED = ErrorCode.MESSAGE_NOT_FOUND + ': ' + MESSAGE_HIDDEN + ' Nada foi posto na fila.';
    const ARGS = { chat: CHAT, text: 'Pague na chave fulana@exemplo.com' };
    const queue = () => vi.fn(async () => ({ ok: true, result: { id: '00000000-0000-4000-8000-000000000001', chat: CHAT, queued: 1, replaced: false } }) as never);

    it.each(['quarantined', 'erased'] as const)('de uma escondida (%s): recusa sem RPC nem procura da origem, sem o texto', async (state) => {
      store.recordMessages(read(CONVERSA));
      if (state === 'quarantined') store.quarantine('M3', 'golpe');
      else store.eraseMessage('M3');
      const rpc = queue();
      const dataOrigins = vi.fn(async () => undefined);
      for (const args of [{ ...ARGS, quote: 'M3' }, { chat: CHAT, messages: ['Oi', ARGS.text], quote: 'M3' }]) {
        const r = await callTool(rpc, 'propose_draft', args, { dataOrigins });
        expect(r.isError).toBe(true);
        expect(r.content).toEqual([{ type: 'text', text: REFUSED }]);
      }
      expect(rpc).not.toHaveBeenCalled();
      expect(dataOrigins).not.toHaveBeenCalled();
      // Recuperada (ou desbloqueada), a citação volta a valer.
      store.restoreMessage('M3');
      expect((await callTool(rpc, 'propose_draft', { ...ARGS, quote: 'M3' }, { dataOrigins })).isError).toBeUndefined();
      expect(rpc.mock.calls).toEqual([['propose_draft', { ...ARGS, quote: 'M3' }]]);
      expect(dataOrigins).toHaveBeenCalledTimes(1);
    });

    it('de outra mensagem, sem quote, ou com o banco desligado ou falhando: o RPC e a resposta de sempre', async () => {
      store.recordMessages(read(CONVERSA));
      store.quarantine('M3', 'golpe');
      const same = async (args: Record<string, unknown>, opts: McpServerOptions = {}): Promise<void> => {
        const [now, before] = [queue(), queue()];
        const r = await callTool(now, 'propose_draft', args, opts);
        expect(r).toEqual(await callTool(before, 'propose_draft', args, { isHidden: undefined }));
        expect(r.isError).toBeUndefined();
        expect(now.mock.calls).toEqual(before.mock.calls);
        expect(now).toHaveBeenCalledTimes(1);
      };
      await same({ ...ARGS, quote: 'M1' });
      await same({ ...ARGS, quote: 'NUNCA_LIDA' });
      await same(ARGS);
      await same({ ...ARGS, quote: 'M3' }, { isHidden: (id) => isHidden(createStoreProvider(null), id) });
      expect(warnings).toEqual([]);
      vi.spyOn(store, 'hiddenState').mockImplementation(() => { throw Object.assign(new Error('falhou com ' + GOLPE), { errcode: 5 }); });
      await same({ ...ARGS, quote: 'M3' });
      expect(warnings).toEqual(['zap: banco local: falha ao conferir a quarentena (SQLITE_BUSY)']);
    });

    it('o MCP inteiro, como o index.ts o monta, recusa com o banco dele', async () => {
      store.recordMessages(read(CONVERSA));
      store.quarantine('M3', 'golpe');
      const rpc = vi.spyOn(RealClient.prototype, 'rpc').mockImplementation(queue());
      vi.stubEnv('ZAP_CONFIG_DIR', dir);
      vi.stubEnv('ZAP_DB_PATH', dbPath);
      vi.stubEnv('ZAP_PORT', '1');
      vi.stubEnv('ZAP_BRIDGE_AUTOSTART', 'off');
      const [a, b] = InMemoryTransport.createLinkedPair();
      vi.doMock('@modelcontextprotocol/sdk/server/stdio.js', () => ({ StdioServerTransport: function () { return a; } }));
      const c = new Client({ name: 'teste', version: '0.0.0' });
      try {
        await Promise.all([import('../src/index'), c.connect(b)]);
        const propose = async (quote: string): Promise<ToolAnswer> => (await c.callTool({ name: 'propose_draft', arguments: { ...ARGS, quote } })) as ToolAnswer;
        expect(textOf(await propose('M3'))).toBe(REFUSED);
        expect(rpc).not.toHaveBeenCalled();
        expect((await propose('M1')).isError).toBeUndefined();
        expect(rpc).toHaveBeenCalledTimes(1);
      } finally {
        await c.close();
        vi.doUnmock('@modelcontextprotocol/sdk/server/stdio.js');
        vi.unstubAllEnvs();
      }
    });
  });

  it('propose_reaction recusa sem pôr nada na fila', async () => {
    const rpc = vi.fn();
    const r = await proposeReactionHandler({ rpc } as unknown as BridgeClient, { chat: CHAT, message_id: 'M3', emoji: '👍' }, async () => 'hidden');
    expect(textOf(r)).toContain(ErrorCode.MESSAGE_NOT_FOUND + ': ' + MESSAGE_HIDDEN);
    expect(rpc).not.toHaveBeenCalled();
  });
});

it('nenhum arquivo além do banco fica no diretório', async () => {
  store.recordMessages(read(CONVERSA));
  store.eraseMessage('M3');
  (await openStore(dbPath)).close();
  expect(readdirSync(dir).every((f) => /^zap\.db(-wal|-shm)?$/.test(f))).toBe(true);
  expect(existsSync(dbPath)).toBe(true);
});
