import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readMessagesResultSchema } from '@zap/shared';
import type { ChatMessage, ListChatsResult, ReadMessagesResult } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, StoreError, createStoreProvider, messageDateIso, norm, openStore, resolveDbPath, sentAt } from '../src/store';
import type { MessageStore } from '../src/store';

// Banco local (sessão 3.1). Dados inventados; cada teste usa um diretório temporário novo, apagado no fim.
let dir: string;
let dbPath: string;
let clock: Date;
const opened: MessageStore[] = [];
const raws: DatabaseSync[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zap-db-'));
  dbPath = join(dir, 'zap.db');
  clock = new Date('2026-12-01T10:00:00.000Z');
});
afterEach(() => {
  for (const s of opened.splice(0)) s.close();
  for (const r of raws.splice(0)) if (r.isOpen) r.close();
  rmSync(dir, { recursive: true, force: true });
});

async function open(path = dbPath): Promise<MessageStore> {
  const s = await openStore(path, { now: () => clock });
  opened.push(s);
  return s;
}

/** Leitura direta do arquivo, para conferir colunas que a busca não devolve. */
function raw(path = dbPath): DatabaseSync {
  const db = new DatabaseSync(path);
  raws.push(db);
  return db;
}
const row = (sql: string, ...params: (string | number)[]): Record<string, unknown> =>
  raw().prepare(sql).get(...params) as Record<string, unknown>;

const mode = (p: string): number => statSync(p).mode & 0o777;

const read = (chat: string, messages: ChatMessage[]): ReadMessagesResult => ({ chat, messages, stop: 'limit' });
const list = (chats: ListChatsResult['chats']): ListChatsResult => ({ chats, total: chats.length, scanned: chats.length, stop: 'end' });

describe('resolveDbPath', () => {
  it('padrão no diretório de configuração, caminho próprio e off', () => {
    expect(resolveDbPath({}, '/cfg/zap')).toBe(join('/cfg/zap', 'zap.db'));
    expect(resolveDbPath({ ZAP_DB_PATH: '' }, '/cfg/zap')).toBe(join('/cfg/zap', 'zap.db'));
    expect(resolveDbPath({ ZAP_DB_PATH: '/outro/lugar.db' }, '/cfg/zap')).toBe('/outro/lugar.db');
    expect(resolveDbPath({ ZAP_DB_PATH: 'off' }, '/cfg/zap')).toBeNull();
    expect(resolveDbPath({ ZAP_DB_PATH: 'OFF' }, '/cfg/zap')).toBeNull();
    expect(resolveDbPath({ ZAP_DB_PATH: '~/zap/meu.db' }, '/cfg/zap', '/home/teste')).toBe(join('/home/teste', 'zap/meu.db'));
    // Relativo fica como veio: o openStore recusa (DB_PATH_NOT_ABSOLUTE) e o banco fica desligado.
    expect(resolveDbPath({ ZAP_DB_PATH: 'relativo.db' }, '/cfg/zap')).toBe('relativo.db');
  });
});

describe('normalização e datas', () => {
  it('norm tira acentos e maiúsculas', () => {
    expect(norm('Ação São JOÃO')).toBe('acao sao joao');
    expect(norm('Ünïcódé')).toBe('unicode');
  });

  it('messageDateIso: ISO fica, DD/MM/AAAA antigo vira ISO, o resto null', () => {
    expect(messageDateIso('2026-12-17')).toBe('2026-12-17');
    expect(messageDateIso('17/12/2026')).toBe('2026-12-17');
    expect(messageDateIso('1/2/2026')).toBe('2026-02-01');
    for (const d of ['31/02/2026', '2026-02-30', '2026-1-5', 'ontem', '', null, undefined]) expect(messageDateIso(d), String(d)).toBeNull();
  });

  it('sentAt: AAAA-MM-DD (desde a sessão 1.6) ou DD/MM/AAAA (e D/M/AAAA) com hora; sem hora, só o dia; data inválida, null', () => {
    expect(sentAt('2026-12-17', '10:00')).toBe('2026-12-17T10:00');
    expect(sentAt('2026-02-30', '10:00')).toBeNull();
    expect(sentAt('17/12/2026', '09:05')).toBe('2026-12-17T09:05');
    expect(sentAt('1/2/2026', '9:05')).toBe('2026-02-01T09:05');
    expect(sentAt('17/12/2026', undefined)).toBe('2026-12-17');
    expect(sentAt('17/12/2026', '25:00')).toBe('2026-12-17');
    expect(sentAt('31/02/2026', '10:00')).toBeNull();
    expect(sentAt('ontem', '10:00')).toBeNull();
    expect(sentAt(undefined, '10:00')).toBeNull();
  });
});

describe('abrir o banco', () => {
  it('cria o esquema, arquivo 600 (e o -wal), diretório novo 700; reabrir mantém os dados e a versão', async () => {
    const nested = join(dir, 'novo', 'zap.db');
    const s = await open(nested);
    expect(mode(nested)).toBe(0o600);
    expect(mode(join(dir, 'novo'))).toBe(0o700);
    s.recordMessages(read('Ana Exemplo', [{ id: 'm1', fromMe: false, author: 'Ana Exemplo', text: 'Oi', date: '01/12/2026', time: '10:00' }]));
    if (existsSync(nested + '-wal')) expect(mode(nested + '-wal')).toBe(0o600);
    if (existsSync(nested + '-shm')) expect(mode(nested + '-shm')).toBe(0o600);
    const tables = (raw(nested).prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
    expect(tables).toEqual([
      'blocked_messages', 'chats', 'contact_notes', 'contact_tags', 'contacts', 'messages', 'quarantined_copies', 'quarantined_messages', 'transcripts', 'zap_state',
    ]);
    const indexes = (raw(nested).prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name);
    expect(indexes.sort()).toEqual(['contact_tags_tag', 'messages_chat_sent', 'messages_contact', 'messages_sent']);
    s.close();
    const again = await open(nested);
    expect(again.counts()).toEqual({ chats: 1, contacts: 1, messages: 1 });
    expect((raw(nested).prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(4);
  });

  it('um banco de versão mais nova não é aberto (DB_VERSION_NEWER)', async () => {
    const db = raw();
    db.exec('PRAGMA user_version = ' + (SCHEMA_VERSION + 1));
    db.close();
    await expect(openStore(dbPath)).rejects.toBeInstanceOf(StoreError);
    await expect(openStore(dbPath)).rejects.toMatchObject({ code: 'DB_VERSION_NEWER' });
  });

  it('arquivo que não é banco: erro, sem lançar nada além do erro', async () => {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(dbPath, 'isto não é um banco sqlite, é texto inventado '.repeat(50));
    await expect(openStore(dbPath)).rejects.toBeTruthy();
  });

  it('caminho relativo (ou :memory:) é recusado sem criar arquivo', async () => {
    await expect(openStore('relativo-inventado.db')).rejects.toMatchObject({ code: 'DB_PATH_NOT_ABSOLUTE' });
    await expect(openStore(':memory:')).rejects.toMatchObject({ code: 'DB_PATH_NOT_ABSOLUTE' });
    expect(existsSync('relativo-inventado.db')).toBe(false);
  });

  it('outro SQLite (versão 0 com tabelas) não é aberto nem alterado (DB_NOT_ZAP): nem modo, nem journal, nem tabelas', async () => {
    const { chmodSync } = await import('node:fs');
    const db = raw();
    db.exec('CREATE TABLE messages (x TEXT)');
    db.close();
    chmodSync(dbPath, 0o644);
    await expect(openStore(dbPath)).rejects.toMatchObject({ code: 'DB_NOT_ZAP' });
    expect(mode(dbPath)).toBe(0o644);
    const check = raw();
    expect((check.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('delete');
    expect((check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number }).n).toBe(1);
    expect((check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(0);
  });
});

describe('createStoreProvider: avisos', () => {
  it('um aviso por operação e código (uma falha passageira não esconde outra), e um log que lança não quebra nada', async () => {
    const lines: string[] = [];
    const p = createStoreProvider(dbPath, { log: (l) => lines.push(l) });
    p.warn('gravar read_messages', { errcode: 5 });
    p.warn('gravar read_messages', { errcode: 5 });
    p.warn('gravar read_messages', { errcode: 13 });
    expect(lines).toEqual([
      'zap: banco local: falha ao gravar read_messages (SQLITE_BUSY)',
      'zap: banco local: falha ao gravar read_messages (SQLITE_FULL)',
    ]);
    const throwing = createStoreProvider(dbPath, { log: () => { throw new Error('stderr fechado'); }, open: async () => { throw new Error('x'); } });
    expect(() => throwing.warn('gravar list_chats', new Error('Ana Exemplo'))).not.toThrow();
    await expect(throwing.get()).resolves.toBeNull();
  });
});

describe('recordMessages', () => {
  const m1: ChatMessage = { id: 'false_1@c.us_A1', fromMe: false, author: 'Ana Exemplo', text: 'Bom dia', date: '01/12/2026', time: '09:00' };
  const m2: ChatMessage = { id: 'true_1@c.us_A2', fromMe: true, text: 'Bom dia, Ana', date: '01/12/2026', time: '09:01' };

  it('reler a mesma conversa não duplica; ler as anteriores (before) acrescenta', async () => {
    const s = await open();
    s.recordMessages(read('Ana Exemplo', [m1, m2]));
    s.recordMessages(read('Ana Exemplo', [m1, m2]));
    expect(s.counts()).toEqual({ chats: 1, contacts: 1, messages: 2 });
    const older: ChatMessage = { id: 'false_1@c.us_A0', fromMe: false, author: 'Ana Exemplo', text: 'Ontem', date: '30/11/2026', time: '18:00' };
    s.recordMessages(read('Ana Exemplo', [older]));
    expect(s.counts()).toEqual({ chats: 1, contacts: 1, messages: 3 });
  });

  it('first_read_at fica, last_read_at avança (relógio injetado); a conversa guarda a última leitura', async () => {
    const s = await open();
    s.recordMessages(read('Ana Exemplo', [m1]));
    clock = new Date('2026-12-02T08:00:00.000Z');
    s.recordMessages(read('Ana Exemplo', [m1]));
    expect(row('SELECT first_read_at, last_read_at FROM messages WHERE id = ?', m1.id)).toEqual({
      first_read_at: '2026-12-01T10:00:00.000Z', last_read_at: '2026-12-02T08:00:00.000Z',
    });
    expect(row('SELECT first_seen_at, last_seen_at, last_read_at, last_listed_at FROM chats')).toEqual({
      first_seen_at: '2026-12-01T10:00:00.000Z', last_seen_at: '2026-12-02T08:00:00.000Z', last_read_at: '2026-12-02T08:00:00.000Z', last_listed_at: null,
    });
    expect(row('SELECT sent_at FROM messages WHERE id = ?', m1.id)).toEqual({ sent_at: '2026-12-01T09:00' });
  });

  it('mensagem editada: o texto novo substitui, com text_norm e edited', async () => {
    const s = await open();
    s.recordMessages(read('Ana Exemplo', [m1]));
    s.recordMessages(read('Ana Exemplo', [{ ...m1, text: 'Boa TARDE, ação', edited: true }]));
    expect(row('SELECT text, text_norm, edited FROM messages WHERE id = ?', m1.id)).toEqual({ text: 'Boa TARDE, ação', text_norm: 'boa tarde, acao', edited: 1 });
    // A leitura seguinte sem a marca não a apaga.
    s.recordMessages(read('Ana Exemplo', [{ ...m1, text: 'Boa TARDE, ação' }]));
    expect(row('SELECT edited FROM messages WHERE id = ?', m1.id)).toEqual({ edited: 1 });
  });

  it('texto cortado não substitui o inteiro; inteiro substitui o cortado', async () => {
    const s = await open();
    const full = 'Texto longo inventado '.repeat(10);
    s.recordMessages(read('Ana Exemplo', [{ ...m1, text: full }]));
    s.recordMessages(read('Ana Exemplo', [{ ...m1, text: full.slice(0, 30), truncated: true }]));
    expect(row('SELECT text, truncated FROM messages WHERE id = ?', m1.id)).toEqual({ text: full, truncated: null });
    const other: ChatMessage = { id: 'false_1@c.us_B1', fromMe: false, author: 'Ana Exemplo', text: 'Começo', truncated: true };
    s.recordMessages(read('Ana Exemplo', [other]));
    s.recordMessages(read('Ana Exemplo', [{ ...other, text: 'Começo e fim', truncated: undefined }]));
    expect(row('SELECT text, text_norm, truncated FROM messages WHERE id = ?', other.id)).toEqual({ text: 'Começo e fim', text_norm: 'comeco e fim', truncated: null });
  });

  it('campos ausentes na leitura nova não apagam os guardados', async () => {
    const s = await open();
    const rich: ChatMessage = {
      ...m1, media: { kind: 'image' }, quoted: { author: 'Bruno Teste', text: 'Pergunta' }, forwarded: true,
    };
    s.recordMessages(read('Ana Exemplo', [rich]));
    s.recordMessages(read('Ana Exemplo', [{ id: m1.id }]));
    expect(row('SELECT from_me, author, text, date, time, sent_at, media, quoted, forwarded FROM messages WHERE id = ?', m1.id)).toEqual({
      from_me: 0, author: 'Ana Exemplo', text: 'Bom dia', date: '01/12/2026', time: '09:00', sent_at: '2026-12-01T09:00',
      media: JSON.stringify({ kind: 'image' }), quoted: JSON.stringify({ author: 'Bruno Teste', text: 'Pergunta' }), forwarded: 1,
    });
    expect(row('SELECT contact_id IS NOT NULL AS c FROM messages WHERE id = ?', m1.id)).toEqual({ c: 1 });
  });

  it('contatos: um por autor, mesmo em várias conversas; mensagens minhas não criam contato', async () => {
    const s = await open();
    s.recordMessages(read('Grupo Teste', [
      { id: 'g1', fromMe: false, author: 'Ana Exemplo', text: 'a' },
      { id: 'g2', fromMe: false, author: 'Bruno Teste', text: 'b' },
      { id: 'g3', fromMe: false, author: 'Ana Exemplo', text: 'c' },
      { id: 'g4', fromMe: true, text: 'eu' },
    ]));
    s.recordMessages(read('Ana Exemplo', [{ id: 'a1', fromMe: false, author: 'Ana Exemplo', text: 'd' }]));
    expect(s.counts()).toEqual({ chats: 2, contacts: 2, messages: 5 });
    expect(row('SELECT contact_id FROM messages WHERE id = ?', 'g4')).toEqual({ contact_id: null });
    const ana = row('SELECT id FROM contacts WHERE name = ?', 'Ana Exemplo').id;
    expect(row('SELECT count(*) AS n FROM messages WHERE contact_id = ?', ana as number)).toEqual({ n: 3 });
  });

  it('conversa renomeada: a mensagem relida passa para a conversa nova (identidade pelo nome)', async () => {
    const s = await open();
    s.recordMessages(read('Grupo Teste', [{ id: 'g1', fromMe: false, author: 'Ana Exemplo', text: 'a' }]));
    s.recordMessages(read('Grupo Teste Renomeado', [{ id: 'g1', fromMe: false, author: 'Ana Exemplo', text: 'a' }]));
    expect(s.counts()).toEqual({ chats: 2, contacts: 1, messages: 1 });
    expect(row('SELECT c.name FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ?', 'g1')).toEqual({ name: 'Grupo Teste Renomeado' });
  });

  it('uma falha no meio desfaz a leitura inteira (transação)', async () => {
    const s = await open();
    const bad = { id: 'x1', text: 'ok' } as ChatMessage;
    const broken = { id: 'x2', text: 'quebra', media: { toJSON: () => { throw new Error('falha inventada'); } } } as unknown as ChatMessage;
    expect(() => s.recordMessages(read('Ana Exemplo', [bad, broken]))).toThrow();
    expect(s.counts()).toEqual({ chats: 0, contacts: 0, messages: 0 });
  });
});

describe('recordMessages: authorInferred (sessão 5.2)', () => {
  it('uma mensagem com o autor deduzido é gravada sem autor e sem contato (o autor deduzido nunca vai para o banco)', async () => {
    const s = await open();
    const voice: ChatMessage = { id: 'false_1@c.us_VOZ1', fromMe: false, author: 'Ana Exemplo', authorInferred: true, media: { kind: 'audio', duration: '0:12' } };
    expect(readMessagesResultSchema.safeParse(read('Ana Exemplo', [voice])).success).toBe(true);
    s.recordMessages(read('Ana Exemplo', [voice]));
    expect(row('SELECT author, author_norm, contact_id, media FROM messages WHERE id = ?', voice.id)).toEqual({
      author: null, author_norm: null, contact_id: null, media: JSON.stringify(voice.media),
    });
    expect(s.counts()).toEqual({ chats: 1, contacts: 0, messages: 1 });
  });

  it('um autor lido de verdade antes não é apagado por uma leitura depois em que ele veio deduzido', async () => {
    const s = await open();
    const base: ChatMessage = { id: 'false_1@c.us_VOZ2', fromMe: false, media: { kind: 'audio' } };
    s.recordMessages(read('Ana Exemplo', [{ ...base, author: 'Ana Exemplo' }]));
    s.recordMessages(read('Ana Exemplo', [{ ...base, author: 'Caio Inventado', authorInferred: true }]));
    expect(row('SELECT author FROM messages WHERE id = ?', base.id)).toEqual({ author: 'Ana Exemplo' });
    expect(row('SELECT count(*) AS n FROM contacts WHERE name = ?', 'Caio Inventado')).toEqual({ n: 0 });
  });
});

describe('recordChatList', () => {
  it('upsert pelo nome com o retrato da lista; chaves ausentes viram 0/null', async () => {
    const s = await open();
    s.recordChatList(list([
      { name: 'Ana Exemplo', index: 0, time: '10:42', preview: 'Até mais', unread: 2, pinned: true, mention: true },
      { name: 'Grupo Teste', index: 1, time: 'ontem', preview: 'Foto', sender: 'Bruno Teste', media: true, muted: true, fromMe: true },
    ]));
    expect(s.counts()).toEqual({ chats: 2, contacts: 0, messages: 0 });
    expect(row('SELECT list_time, list_preview, list_sender, list_from_me, list_unread, list_marked_unread, list_muted, list_pinned, list_mention, list_media, last_listed_at, last_read_at FROM chats WHERE name = ?', 'Ana Exemplo')).toEqual({
      list_time: '10:42', list_preview: 'Até mais', list_sender: null, list_from_me: 0, list_unread: 2, list_marked_unread: 0, list_muted: 0,
      list_pinned: 1, list_mention: 1, list_media: 0, last_listed_at: '2026-12-01T10:00:00.000Z', last_read_at: null,
    });
    clock = new Date('2026-12-01T11:00:00.000Z');
    s.recordChatList(list([{ name: 'Ana Exemplo', index: 0, time: '11:00', preview: 'Nova', markedUnread: true }]));
    expect(s.counts().chats).toBe(2);
    expect(row('SELECT list_time, list_preview, list_unread, list_marked_unread, list_pinned, list_mention, first_seen_at, last_listed_at FROM chats WHERE name = ?', 'Ana Exemplo')).toEqual({
      list_time: '11:00', list_preview: 'Nova', list_unread: 0, list_marked_unread: 1, list_pinned: 0, list_mention: 0,
      first_seen_at: '2026-12-01T10:00:00.000Z', last_listed_at: '2026-12-01T11:00:00.000Z',
    });
    expect(row('SELECT name_norm FROM chats WHERE name = ?', 'Grupo Teste')).toEqual({ name_norm: 'grupo teste' });
  });

  it('lista e leitura da mesma conversa: uma linha só', async () => {
    const s = await open();
    s.recordChatList(list([{ name: 'Ana Exemplo', index: 0, time: '10:42', preview: 'Oi' }]));
    clock = new Date('2026-12-01T10:05:00.000Z');
    s.recordMessages(read('Ana Exemplo', [{ id: 'a1', fromMe: false, author: 'Ana Exemplo', text: 'Oi' }]));
    expect(s.counts()).toEqual({ chats: 1, contacts: 1, messages: 1 });
    expect(row('SELECT list_preview, last_listed_at, last_read_at FROM chats')).toEqual({
      list_preview: 'Oi', last_listed_at: '2026-12-01T10:00:00.000Z', last_read_at: '2026-12-01T10:05:00.000Z',
    });
  });

  it('homônimas na mesma lista viram uma linha (limite conhecido): fica o retrato da mais acima', async () => {
    const s = await open();
    s.recordChatList(list([
      { name: 'Ana Exemplo', index: 0, time: '10:42', preview: 'Primeira' },
      { name: 'Ana Exemplo', index: 5, time: 'ontem', preview: 'Segunda' },
    ]));
    expect(s.counts().chats).toBe(1);
    expect(row('SELECT list_preview FROM chats')).toEqual({ list_preview: 'Primeira' });
  });

  describe('sessão 4.5: nomes que só diferem pelo FE0E/FE0F (a lista traz o FE0F, o cabeçalho do read_messages não)', () => {
    const LIST = 'Lia Inventada \u{2764}\u{fe0f}';
    const HEAD = 'Lia Inventada \u{2764}';

    it('lista e leitura casam na mesma linha, que mantém o nome que já estava (nos dois sentidos)', async () => {
      for (const [first, second] of [[LIST, HEAD], [HEAD, LIST]] as const) {
        const s = await open(join(dir, 'fe0f-' + first.length + '.db'));
        s.recordChatList(list([{ name: first, index: 0, time: '10:42', preview: 'Oi' }]));
        clock = new Date('2026-12-01T10:05:00.000Z');
        s.recordMessages(read(second, [{ id: 'l1-' + first.length, fromMe: true, text: 'Oi' }]));
        s.recordChatList(list([{ name: second, index: 0, time: '10:50', preview: 'De novo' }]));
        expect(s.counts()).toEqual({ chats: 1, contacts: 0, messages: 1 });
        const db = raw(join(dir, 'fe0f-' + first.length + '.db'));
        expect(db.prepare('SELECT name, list_preview, last_read_at FROM chats').get()).toEqual({
          name: first, list_preview: 'De novo', last_read_at: '2026-12-01T10:05:00.000Z',
        });
        clock = new Date('2026-12-01T10:00:00.000Z');
      }
    });

    it('na mesma lista, as duas grafias são homônimas: uma linha só (a de cima)', async () => {
      const s = await open();
      s.recordChatList(list([{ name: LIST, index: 0, time: '10:42', preview: 'Primeira' }, { name: HEAD, index: 3, time: 'ontem', preview: 'Segunda' }]));
      expect(s.counts().chats).toBe(1);
      expect(row('SELECT name, list_preview FROM chats')).toEqual({ name: LIST, list_preview: 'Primeira' });
    });

    it('autor de grupo com a outra grafia: o contato fica com o nome já gravado (o da conversa, ou o do contato)', async () => {
      const s = await open();
      s.recordChatList(list([{ name: LIST, index: 0, time: '10:42', preview: 'Oi' }]));
      s.recordMessages(read('Grupo Inventado', [{ id: 'g1', fromMe: false, author: HEAD, text: 'Oi' }, { id: 'g2', fromMe: false, author: LIST, text: 'Tchau' }]));
      expect(s.counts()).toEqual({ chats: 2, contacts: 1, messages: 2 });
      expect(row('SELECT name FROM contacts')).toEqual({ name: LIST });
    });

    it('outro emoji, emoji a menos, maiúscula ou acento continuam outra conversa', async () => {
      const s = await open();
      s.recordChatList(list([{ name: LIST, index: 0, time: '10:42', preview: 'Oi' }]));
      for (const [i, other] of ['Lia Inventada \u{1f499}', 'Lia Inventada', 'lia inventada \u{2764}', 'Lía Inventada \u{2764}'].entries()) {
        s.recordMessages(read(other, [{ id: 'o' + i, fromMe: true, text: 'Oi' }]));
      }
      expect(s.counts().chats).toBe(5);
    });

    it('sem o nome da conversa (vazio, só espaços, invisíveis ou seletores de variação): recordMessages não grava nada', async () => {
      const s = await open();
      for (const [i, chat] of ['', '   ', '\u{202a}\u{202c}', '\u{fe0f}'].entries()) {
        s.recordMessages(read(chat, [{ id: 'v' + i, fromMe: false, author: 'Ana Exemplo', text: 'Oi' }]));
      }
      expect(s.counts()).toEqual({ chats: 0, contacts: 0, messages: 0 });
    });

    it('duplicatas gravadas antes ficam como estão: o nome igual continua indo para a linha dele', async () => {
      const s = await open();
      s.recordChatList(list([{ name: LIST, index: 0, time: '10:42', preview: 'Oi' }]));
      raw().prepare("INSERT INTO chats (name, name_norm, first_seen_at, last_seen_at) VALUES (?, ?, 'x', 'x')").run(HEAD, norm(HEAD));
      s.recordMessages(read(HEAD, [{ id: 'd1', fromMe: true, text: 'Oi' }]));
      expect(s.counts().chats).toBe(2);
      expect(row('SELECT c.name FROM messages m JOIN chats c ON c.id = m.chat_id')).toEqual({ name: HEAD });
    });
  });
});
