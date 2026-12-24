import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, openStore } from '../src/store';
import type { MessageStore } from '../src/store';

// Migração do esquema (sessão 3.2): um banco versão 1 (o da sessão 3.1) com dados vira versão 2 sem perder nada. Dados inventados.

// Cópia literal do esquema versão 1, como a sessão 3.1 o criou: o fixture não pode mudar junto com o módulo.
const V1_DDL = `
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  name_norm TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_listed_at TEXT,
  last_read_at TEXT,
  list_time TEXT,
  list_preview TEXT,
  list_sender TEXT,
  list_from_me INTEGER,
  list_unread INTEGER,
  list_marked_unread INTEGER,
  list_muted INTEGER,
  list_pinned INTEGER,
  list_mention INTEGER,
  list_media INTEGER
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  name_norm TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id INTEGER NOT NULL REFERENCES chats(id),
  contact_id INTEGER REFERENCES contacts(id),
  from_me INTEGER,
  author TEXT,
  author_norm TEXT,
  time TEXT,
  date TEXT,
  sent_at TEXT,
  text TEXT,
  text_norm TEXT,
  media TEXT,
  quoted TEXT,
  edited INTEGER,
  forwarded INTEGER,
  truncated INTEGER,
  unsupported INTEGER,
  first_read_at TEXT NOT NULL,
  last_read_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_chat_sent ON messages(chat_id, sent_at);
CREATE INDEX IF NOT EXISTS messages_sent ON messages(sent_at);
CREATE INDEX IF NOT EXISTS messages_contact ON messages(contact_id);
`;

const V1_DATA = `
INSERT INTO chats (id, name, name_norm, first_seen_at, last_seen_at, last_listed_at, last_read_at, list_time, list_preview, list_sender,
  list_from_me, list_unread, list_marked_unread, list_muted, list_pinned, list_mention, list_media)
VALUES
  (1, 'Ana Exemplo', 'ana exemplo', '2026-11-01T10:00:00.000Z', '2026-11-02T10:00:00.000Z', '2026-11-02T10:00:00.000Z',
   '2026-11-01T10:00:00.000Z', '09:00', 'Prévia inventada', NULL, 0, 1, 0, 0, 1, 0, 0),
  (2, 'Grupo Teste', 'grupo teste', '2026-11-01T11:00:00.000Z', '2026-11-01T11:00:00.000Z', NULL,
   '2026-11-01T11:00:00.000Z', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO contacts (id, name, name_norm, first_seen_at, last_seen_at)
VALUES (1, 'Ana Exemplo', 'ana exemplo', '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z'),
  (2, 'Bruno Teste', 'bruno teste', '2026-11-01T11:00:00.000Z', '2026-11-01T11:00:00.000Z');
INSERT INTO messages (id, chat_id, contact_id, from_me, author, author_norm, time, date, sent_at, text, text_norm, media, quoted,
  edited, forwarded, truncated, unsupported, first_read_at, last_read_at)
VALUES
  ('m1', 1, 1, 0, 'Ana Exemplo', 'ana exemplo', '09:00', '01/11/2026', '2026-11-01T09:00', 'Reunião de ação amanhã',
   'reuniao de acao amanha', NULL, NULL, NULL, NULL, NULL, NULL, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z'),
  ('m2', 1, NULL, 1, NULL, NULL, '09:05', '01/11/2026', '2026-11-01T09:05', 'Combinado', 'combinado', NULL,
   '{"author":"Ana Exemplo","text":"Reunião"}', 1, NULL, NULL, NULL, '2026-11-01T10:00:00.000Z', '2026-11-01T10:00:00.000Z'),
  ('g1', 2, 2, 0, 'Bruno Teste', 'bruno teste', '10:00', '01/11/2026', '2026-11-01T10:00', 'Foto da ação', 'foto da acao',
   '{"kind":"image"}', NULL, NULL, 1, NULL, NULL, '2026-11-01T11:00:00.000Z', '2026-11-01T11:00:00.000Z');
`;

// Cópias literais dos passos 2 (sessão 3.2) e 3 (sessão 5.1), com uma linha em cada tabela nova.
const V2_DDL = `
CREATE TABLE IF NOT EXISTS contact_tags (
  name TEXT NOT NULL,
  tag TEXT NOT NULL,
  tag_norm TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (name, tag_norm)
);
CREATE INDEX IF NOT EXISTS contact_tags_tag ON contact_tags(tag_norm);
CREATE TABLE IF NOT EXISTS contact_notes (
  name TEXT PRIMARY KEY,
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE chats ADD COLUMN last_msg_id TEXT;
INSERT INTO contact_tags VALUES ('Ana Exemplo', 'amigo', 'amigo', '2026-11-03T10:00:00.000Z');
INSERT INTO contact_notes VALUES ('Ana Exemplo', 'Nota inventada', '2026-11-03T10:00:00.000Z');
UPDATE chats SET last_msg_id = 'm2' WHERE id = 1;
`;
const V3_DDL = `
CREATE TABLE IF NOT EXISTS transcripts (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  language TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO transcripts VALUES ('g1', 'Fala inventada', 'pt', 'small', '2026-11-04T10:00:00.000Z');
`;
const V4_TABLES = ['blocked_messages', 'quarantined_messages', 'quarantined_copies', 'zap_state'];

let dir: string;
let dbPath: string;
const opened: MessageStore[] = [];
const raws: DatabaseSync[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zap-migra-'));
  dbPath = join(dir, 'zap.db');
});
afterEach(() => {
  for (const s of opened.splice(0)) s.close();
  for (const r of raws.splice(0)) if (r.isOpen) r.close();
  rmSync(dir, { recursive: true, force: true });
});

async function open(): Promise<MessageStore> {
  const s = await openStore(dbPath, { now: () => new Date('2026-12-01T10:00:00.000Z') });
  opened.push(s);
  return s;
}
function raw(): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  raws.push(db);
  return db;
}
const version = (db: DatabaseSync): number => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
const objects = (db: DatabaseSync): { type: string; name: string; sql: string | null }[] =>
  db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all() as never;
const dump = (db: DatabaseSync, table: string): unknown[] => db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();

/** Um banco versão 1 de verdade, como a sessão 3.1 deixava (WAL, user_version 1), com dados inventados. */
function makeV1(): void {
  const db = new DatabaseSync(dbPath);
  db.exec(V1_DDL);
  db.exec('PRAGMA user_version = 1');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(V1_DATA);
  db.close();
  chmodSync(dbPath, 0o600);
}

/** Um banco versão 2 ou 3, como as sessões 3.2 e 5.1 deixavam. */
function makeOld(v: 2 | 3): void {
  makeV1();
  const db = new DatabaseSync(dbPath);
  db.exec(V2_DDL + (v === 3 ? V3_DDL : ''));
  db.exec('PRAGMA user_version = ' + v);
  db.close();
}

describe('migração do esquema', () => {
  it('versão 1 com dados vira versão 4: tabelas novas, nada perdido, busca segue achando', async () => {
    makeV1();
    const before = raw();
    const rowsBefore = { chats: dump(before, 'chats'), contacts: dump(before, 'contacts'), messages: dump(before, 'messages') };
    const v1Objects = objects(before);
    before.close();

    const s = await open();
    const after = raw();
    expect(version(after)).toBe(4);
    expect(SCHEMA_VERSION).toBe(4);
    const names = objects(after).map((o) => o.type + ':' + o.name);
    expect(names).toEqual([
      'index:contact_tags_tag', 'index:messages_chat_sent', 'index:messages_contact', 'index:messages_sent',
      'table:blocked_messages', 'table:chats', 'table:contact_notes', 'table:contact_tags', 'table:contacts', 'table:messages',
      'table:quarantined_copies', 'table:quarantined_messages', 'table:transcripts', 'table:zap_state',
      'trigger:messages_blocked', 'trigger:messages_keep_hidden_quote',
    ]);
    // As tabelas da versão 1 ficam como eram (definição e linhas); chats só ganha as colunas last_msg_id e list_hold, vazias.
    for (const o of v1Objects.filter((x) => x.name !== 'chats')) expect(objects(after)).toContainEqual(o);
    const chatsCols = (after.prepare('PRAGMA table_info(chats)').all() as { name: string }[]).map((c) => c.name);
    expect(chatsCols.slice(17)).toEqual(['last_msg_id', 'list_hold']);
    expect({ chats: dump(after, 'chats'), contacts: dump(after, 'contacts'), messages: dump(after, 'messages') }).toEqual({
      ...rowsBefore, chats: (rowsBefore.chats as object[]).map((r) => ({ ...r, last_msg_id: null, list_hold: null })),
    });
    for (const t of V4_TABLES) expect(dump(after, t), t).toEqual([]);
    expect(dump(after, 'contact_tags')).toEqual([]);
    expect(dump(after, 'contact_notes')).toEqual([]);
    const cols = (t: string): string[] => (after.prepare('PRAGMA table_info(' + t + ')').all() as { name: string }[]).map((c) => c.name);
    expect(cols('contact_tags')).toEqual(['name', 'tag', 'tag_norm', 'created_at']);
    expect(cols('contact_notes')).toEqual(['name', 'note', 'updated_at']);
    expect(dump(after, 'transcripts')).toEqual([]);
    expect(cols('transcripts')).toEqual(['message_id', 'text', 'language', 'model', 'created_at']);

    expect(s.counts()).toEqual({ chats: 2, contacts: 2, messages: 3 });
    expect(s.search({ text: 'acao' }).messages.map((m) => m.id)).toEqual(['g1', 'm1']);
    expect(s.search({ text: 'combinado' }).messages[0]).toMatchObject({ id: 'm2', fromMe: true, edited: true, quoted: { author: 'Ana Exemplo' } });
    // E os dados antigos já servem para as etiquetas e as pendências (sem last_msg_id: a mensagem mais nova com data).
    expect(s.tagContact('ana exemplo', ['amigo'], []).tags).toEqual(['amigo']);
    expect(s.waitingForReply({ days: 0 }).chats.find((c) => c.chat === 'Grupo Teste')).toMatchObject({ basis: 'leitura', since: '2026-11-01T10:00' });
    expect(statSync(dbPath).mode & 0o777).toBe(0o600);
  });

  it('reabrir um banco já migrado não muda nada', async () => {
    makeV1();
    (await open()).close();
    opened.length = 0;
    const r1 = raw();
    const snapshot = { objects: objects(r1), chats: dump(r1, 'chats'), messages: dump(r1, 'messages'), v: version(r1) };
    r1.close();
    await open();
    const r2 = raw();
    expect({ objects: objects(r2), chats: dump(r2, 'chats'), messages: dump(r2, 'messages'), v: version(r2) }).toEqual(snapshot);
  });

  it('banco novo vai direto para a versão 4', async () => {
    await open();
    const db = raw();
    expect(version(db)).toBe(4);
    expect(objects(db).filter((o) => o.type === 'table').map((o) => o.name)).toEqual([
      'blocked_messages', 'chats', 'contact_notes', 'contact_tags', 'contacts', 'messages', 'quarantined_copies', 'quarantined_messages', 'transcripts', 'zap_state',
    ]);
  });

  it('versão mais nova (5) é recusada (DB_VERSION_NEWER) e fica intacta', async () => {
    makeV1();
    const db = raw();
    db.exec('PRAGMA user_version = 5');
    const snapshot = { objects: objects(db), messages: dump(db, 'messages') };
    db.close();
    chmodSync(dbPath, 0o644);
    await expect(openStore(dbPath)).rejects.toMatchObject({ code: 'DB_VERSION_NEWER' });
    const check = raw();
    expect(version(check)).toBe(5);
    expect({ objects: objects(check), messages: dump(check, 'messages') }).toEqual(snapshot);
    expect(statSync(dbPath).mode & 0o777).toBe(0o644);
  });

  it('outro SQLite (versão 0 com tabelas) segue recusado (DB_NOT_ZAP), sem tabelas novas', async () => {
    const db = raw();
    db.exec('CREATE TABLE coisa (x TEXT)');
    db.close();
    await expect(openStore(dbPath)).rejects.toMatchObject({ code: 'DB_NOT_ZAP' });
    const check = raw();
    expect(version(check)).toBe(0);
    expect(objects(check).map((o) => o.name)).toEqual(['coisa']);
  });

  it.each([2, 3] as const)('versão %i com dados vira versão 4 sem perder nenhuma linha, e a quarentena já funciona nela', async (v) => {
    makeOld(v);
    const tables = ['chats', 'contacts', 'messages', 'contact_tags', 'contact_notes', ...(v === 3 ? ['transcripts'] : [])];
    const before = raw();
    const rows = Object.fromEntries(tables.map((t) => [t, dump(before, t)]));
    const defs = objects(before).filter((o) => o.name !== 'chats');
    before.close();
    const s = await open();
    const after = raw();
    expect(version(after)).toBe(4);
    for (const o of defs) expect(objects(after)).toContainEqual(o);
    const migrated = { ...rows, chats: (rows.chats as object[]).map((r) => ({ ...r, list_hold: null })) };
    const now = (): object => Object.fromEntries(tables.map((t) => [t, dump(after, t)]));
    expect(now()).toEqual(migrated);
    s.quarantine('g1', 'golpe');
    expect(s.message('g1')).toBeNull();
    s.restoreMessage('g1');
    expect(now()).toEqual(migrated);
  });

  it('uma falha no meio do passo 3→4 o desfaz inteiro: o banco fica na versão 3, com os dados, e a próxima abertura o termina', async () => {
    makeOld(3);
    const db = raw();
    // Uma coluna com o nome da nova faz o ALTER falhar, depois de criadas as tabelas.
    db.exec('ALTER TABLE chats ADD COLUMN list_hold TEXT');
    const before = { objects: objects(db), messages: dump(db, 'messages'), transcripts: dump(db, 'transcripts') };
    db.close();
    await expect(openStore(dbPath)).rejects.toBeTruthy();
    const check = raw();
    expect(version(check)).toBe(3);
    expect({ objects: objects(check), messages: dump(check, 'messages'), transcripts: dump(check, 'transcripts') }).toEqual(before);
    check.exec('ALTER TABLE chats DROP COLUMN list_hold');
    check.close();
    expect((await open()).counts()).toEqual({ chats: 2, contacts: 2, messages: 3 });
    expect(version(raw())).toBe(4);
  });

  it('uma falha no passo 1→2 desfaz só esse passo: o banco fica na versão 1, com os dados', async () => {
    makeV1();
    const db = raw();
    // Um objeto com o nome do índice novo faz o passo 1→2 falhar no meio (depois de criar contact_tags).
    db.exec('CREATE TABLE contact_tags_tag (x TEXT)');
    const messages = dump(db, 'messages');
    db.close();
    await expect(openStore(dbPath)).rejects.toBeTruthy();
    const check = raw();
    expect(version(check)).toBe(1);
    const tables = objects(check).filter((o) => o.type === 'table').map((o) => o.name);
    expect(tables).not.toContain('contact_tags');
    expect(tables).not.toContain('contact_notes');
    expect(dump(check, 'messages')).toEqual(messages);
  });
});
