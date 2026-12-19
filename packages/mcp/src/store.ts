// Banco local (sessão 3.1): as conversas e mensagens que o Zap já leu, num SQLite (node:sqlite) na máquina do usuário.
// O arquivo tem dados privados do WhatsApp dele: nunca logar conteúdo, nomes ou o caminho; avisos só com a operação e o código do erro.
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import type { ChatMessage, ListChatsResult, ReadMessagesResult } from '@zap/shared';

/** Versão do esquema (PRAGMA user_version). */
export const SCHEMA_VERSION = 1;
/** Texto de cada resultado da busca é cortado aqui (textCut: true). */
export const SEARCH_TEXT_MAX = 1000;
export const SEARCH_DEFAULT_LIMIT = 30;
export const SEARCH_MAX_LIMIT = 100;

/**
 * Caminho do banco: ZAP_DB_PATH vazio ou ausente usa <configDir>/zap.db (por padrão ~/.config/zap/zap.db, ao lado do token);
 * 'off' desliga o banco (null); qualquer outro valor é o caminho do arquivo.
 */
export function resolveDbPath(env: NodeJS.ProcessEnv, configDir: string, home: string = homedir()): string | null {
  const raw = env.ZAP_DB_PATH?.trim();
  if (!raw) return join(configDir, 'zap.db');
  if (raw.toLowerCase() === 'off') return null;
  // ~ e ~/x viram o diretório do usuário; um caminho relativo (ou :memory:) dependeria de onde o MCP roda (talvez dentro do
  // repositório) e é recusado: openStore falha com DB_PATH_NOT_ABSOLUTE e o banco fica desligado.
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? join(home, raw.slice(2)) : raw;
  return expanded;
}

/** Forma de comparar textos: sem acentos (NFD sem as marcas combinantes) e em minúsculas. "Ação" e "acao" viram "acao". */
export function norm(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Data e hora como o WhatsApp (pt-BR) mostra ("17/12/2026" ou "1/2/2026", "09:05") → 'YYYY-MM-DDTHH:MM' (hora local do usuário),
 * ou só 'YYYY-MM-DD' sem hora válida. Sem data válida: null (a mensagem fica fora das buscas por período).
 */
export function sentAt(date: string | undefined, time: string | undefined): string | null {
  const d = date ? /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date.trim()) : null;
  if (!d) return null;
  const day = Number(d[1]);
  const month = Number(d[2]);
  const year = Number(d[3]);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  const ymd = String(year) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  const t = time ? /^(\d{1,2}):(\d{2})$/.exec(time.trim()) : null;
  if (!t || Number(t[1]) > 23 || Number(t[2]) > 59) return ymd;
  return ymd + 'T' + t[1]!.padStart(2, '0') + ':' + t[2];
}

/** 'YYYY-MM-DD' que existe no calendário. */
export function isValidYmd(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const month = Number(m[2]);
  const day = Number(m[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(Number(m[1]), month, 0)).getUTCDate();
}

export interface SearchQuery {
  /** Palavras (separadas por espaço) que precisam estar todas no texto, sem diferenciar acentos nem maiúsculas. */
  text?: string;
  /** Contido no autor da mensagem ou no nome da conversa. */
  contact?: string;
  /** Contido no nome da conversa. */
  chat?: string;
  /** 'YYYY-MM-DD', inclusivo. Com período, mensagens sem data ficam de fora. */
  since?: string;
  until?: string;
  fromMe?: boolean;
  limit?: number;
}

/** Uma mensagem achada: só as chaves que valem, como no JSON do read_messages. */
export interface SearchHit {
  chat: string;
  id: string;
  fromMe?: boolean;
  author?: string;
  date?: string;
  time?: string;
  text?: string;
  /** O texto foi cortado em SEARCH_TEXT_MAX caracteres na resposta da busca (o banco tem o texto inteiro que foi lido). */
  textCut?: true;
  media?: unknown;
  quoted?: unknown;
  edited?: true;
  forwarded?: true;
  truncated?: true;
  unsupported?: true;
  /** Quando o Zap leu a mensagem pela primeira vez (ISO, UTC). */
  firstReadAt: string;
}

export interface SearchResult {
  messages: SearchHit[];
  /** Quantas mensagens casam com os filtros (antes do limit). */
  total: number;
}

export interface StoreCounts {
  chats: number;
  contacts: number;
  messages: number;
}

export interface MessageStore {
  recordChatList(result: ListChatsResult): void;
  recordMessages(result: ReadMessagesResult): void;
  search(query: SearchQuery): SearchResult;
  counts(): StoreCounts;
  close(): void;
}

export interface StoreOptions {
  /** Relógio dos campos *_at (testes). */
  now?: () => Date;
}

const SCHEMA_V1 = `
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

const UPSERT_LISTED_CHAT = `
INSERT INTO chats (name, name_norm, first_seen_at, last_seen_at, last_listed_at, list_time, list_preview, list_sender, list_from_me,
  list_unread, list_marked_unread, list_muted, list_pinned, list_mention, list_media)
VALUES ($name, $name_norm, $now, $now, $now, $time, $preview, $sender, $from_me, $unread, $marked_unread, $muted, $pinned, $mention, $media)
ON CONFLICT(name) DO UPDATE SET
  last_seen_at = excluded.last_seen_at, last_listed_at = excluded.last_listed_at, list_time = excluded.list_time,
  list_preview = excluded.list_preview, list_sender = excluded.list_sender, list_from_me = excluded.list_from_me,
  list_unread = excluded.list_unread, list_marked_unread = excluded.list_marked_unread, list_muted = excluded.list_muted,
  list_pinned = excluded.list_pinned, list_mention = excluded.list_mention, list_media = excluded.list_media
`;

const UPSERT_READ_CHAT = `
INSERT INTO chats (name, name_norm, first_seen_at, last_seen_at, last_read_at) VALUES ($name, $name_norm, $now, $now, $now)
ON CONFLICT(name) DO UPDATE SET last_seen_at = excluded.last_seen_at, last_read_at = excluded.last_read_at
RETURNING id
`;

const UPSERT_CONTACT = `
INSERT INTO contacts (name, name_norm, first_seen_at, last_seen_at) VALUES ($name, $name_norm, $now, $now)
ON CONFLICT(name) DO UPDATE SET last_seen_at = excluded.last_seen_at
RETURNING id
`;

// Releitura da mesma mensagem (mesmo data-id): first_read_at fica; o resto segue as regras de cada campo.
// O texto novo só não substitui quando vem cortado e o guardado é inteiro; truncated e text_norm acompanham o texto escolhido.
const KEEP_TEXT = 'excluded.text IS NULL OR (excluded.truncated = 1 AND text IS NOT NULL AND truncated IS NULL)';
const UPSERT_MESSAGE = `
INSERT INTO messages (id, chat_id, contact_id, from_me, author, author_norm, time, date, sent_at, text, text_norm, media, quoted,
  edited, forwarded, truncated, unsupported, first_read_at, last_read_at)
VALUES ($id, $chat_id, $contact_id, $from_me, $author, $author_norm, $time, $date, $sent_at, $text, $text_norm, $media, $quoted,
  $edited, $forwarded, $truncated, $unsupported, $now, $now)
ON CONFLICT(id) DO UPDATE SET
  chat_id = excluded.chat_id,
  contact_id = COALESCE(excluded.contact_id, contact_id),
  from_me = COALESCE(excluded.from_me, from_me),
  author = COALESCE(excluded.author, author),
  author_norm = COALESCE(excluded.author_norm, author_norm),
  time = COALESCE(excluded.time, time),
  date = COALESCE(excluded.date, date),
  sent_at = COALESCE(excluded.sent_at, sent_at),
  text = CASE WHEN ${KEEP_TEXT} THEN text ELSE excluded.text END,
  text_norm = CASE WHEN ${KEEP_TEXT} THEN text_norm ELSE excluded.text_norm END,
  truncated = CASE WHEN ${KEEP_TEXT} THEN truncated ELSE excluded.truncated END,
  media = COALESCE(excluded.media, media),
  quoted = COALESCE(excluded.quoted, quoted),
  edited = COALESCE(excluded.edited, edited),
  forwarded = COALESCE(excluded.forwarded, forwarded),
  unsupported = COALESCE(excluded.unsupported, unsupported),
  last_read_at = excluded.last_read_at
`;

const flag = (v: true | undefined): number | null => (v === true ? 1 : null);
const bool01 = (v: true | undefined): number => (v === true ? 1 : 0);
const json = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));
const nullable = (v: string | undefined): string | null => (v === undefined ? null : v);

/** LIKE com ESCAPE '\\': % e _ do usuário valem como letras. */
function likeContains(s: string): string {
  return '%' + norm(s).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

/** Corta sem partir um par substituto (emoji). */
function cutText(s: string, max: number): string {
  let end = max;
  const c = s.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end -= 1;
  return s.slice(0, end);
}

interface MessageRow {
  id: string;
  chat_name: string;
  from_me: number | null;
  author: string | null;
  date: string | null;
  time: string | null;
  text: string | null;
  media: string | null;
  quoted: string | null;
  edited: number | null;
  forwarded: number | null;
  truncated: number | null;
  unsupported: number | null;
  first_read_at: string;
}

function toHit(row: MessageRow): SearchHit {
  const hit: SearchHit = { chat: row.chat_name, id: row.id, firstReadAt: row.first_read_at };
  if (row.from_me !== null) hit.fromMe = row.from_me === 1;
  if (row.author !== null) hit.author = row.author;
  if (row.date !== null) hit.date = row.date;
  if (row.time !== null) hit.time = row.time;
  if (row.text !== null) {
    if (row.text.length > SEARCH_TEXT_MAX) {
      hit.text = cutText(row.text, SEARCH_TEXT_MAX);
      hit.textCut = true;
    } else {
      hit.text = row.text;
    }
  }
  if (row.media !== null) hit.media = JSON.parse(row.media);
  if (row.quoted !== null) hit.quoted = JSON.parse(row.quoted);
  if (row.edited === 1) hit.edited = true;
  if (row.forwarded === 1) hit.forwarded = true;
  if (row.truncated === 1) hit.truncated = true;
  if (row.unsupported === 1) hit.unsupported = true;
  // Mantém a ordem das chaves parecida com a do read_messages (chat e id primeiro, firstReadAt no fim).
  const { firstReadAt, ...rest } = hit;
  return { ...rest, firstReadAt };
}

class SqliteMessageStore implements MessageStore {
  private readonly statements = new Map<string, StatementSync>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date,
  ) {}

  private stmt(sql: string): StatementSync {
    let s = this.statements.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.statements.set(sql, s);
    }
    return s;
  }

  private transaction(fn: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (err) {
      rollbackQuietly(this.db);
      throw err;
    }
  }

  recordChatList(result: ListChatsResult): void {
    const now = this.now().toISOString();
    // A identidade da conversa é o nome como a lista mostra (o index é só a posição). Homônimas na mesma lista viram uma linha:
    // fica o retrato da primeira (a mais acima, a de atividade mais recente).
    const seen = new Set<string>();
    this.transaction(() => {
      for (const c of result.chats) {
        if (seen.has(c.name)) continue;
        seen.add(c.name);
        this.stmt(UPSERT_LISTED_CHAT).run({
          name: c.name, name_norm: norm(c.name), now,
          time: c.time, preview: c.preview, sender: nullable(c.sender), from_me: bool01(c.fromMe), unread: c.unread ?? 0,
          marked_unread: bool01(c.markedUnread), muted: bool01(c.muted), pinned: bool01(c.pinned), mention: bool01(c.mention),
          media: bool01(c.media),
        });
      }
    });
  }

  recordMessages(result: ReadMessagesResult): void {
    const now = this.now().toISOString();
    this.transaction(() => {
      const chat = this.stmt(UPSERT_READ_CHAT).get({ name: result.chat, name_norm: norm(result.chat), now }) as { id: number };
      for (const m of result.messages) this.recordMessage(chat.id, m, now);
    });
  }

  private recordMessage(chatId: number, m: ChatMessage, now: string): void {
    let contactId: number | null = null;
    if (m.author !== undefined && m.fromMe !== true) {
      const c = this.stmt(UPSERT_CONTACT).get({ name: m.author, name_norm: norm(m.author), now }) as { id: number };
      contactId = c.id;
    }
    const params: Record<string, SQLInputValue> = {
      id: m.id, chat_id: chatId, contact_id: contactId,
      from_me: m.fromMe === undefined ? null : m.fromMe ? 1 : 0,
      author: nullable(m.author), author_norm: m.author === undefined ? null : norm(m.author),
      time: nullable(m.time), date: nullable(m.date), sent_at: sentAt(m.date, m.time),
      text: nullable(m.text), text_norm: m.text === undefined ? null : norm(m.text),
      media: json(m.media), quoted: json(m.quoted),
      edited: flag(m.edited), forwarded: flag(m.forwarded), truncated: flag(m.truncated), unsupported: flag(m.unsupported),
      now,
    };
    this.stmt(UPSERT_MESSAGE).run(params);
  }

  search(query: SearchQuery): SearchResult {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    // Palavras que ficam vazias depois de norm() (só marcas combinantes) não filtram nada e são ignoradas; o schema da tool
    // já recusa um text só de espaços.
    for (const word of (query.text ?? '').trim().split(/\s+/).filter((w) => norm(w).length > 0)) {
      where.push("m.text_norm LIKE ? ESCAPE '\\'");
      params.push(likeContains(word));
    }
    if (query.contact !== undefined && query.contact.trim() !== '') {
      where.push("(m.author_norm LIKE ? ESCAPE '\\' OR c.name_norm LIKE ? ESCAPE '\\')");
      const p = likeContains(query.contact.trim());
      params.push(p, p);
    }
    if (query.chat !== undefined && query.chat.trim() !== '') {
      where.push("c.name_norm LIKE ? ESCAPE '\\'");
      params.push(likeContains(query.chat.trim()));
    }
    if (query.since !== undefined) {
      where.push('m.sent_at >= ?');
      params.push(query.since);
    }
    if (query.until !== undefined) {
      // sent_at é 'YYYY-MM-DD' ou 'YYYY-MM-DDTHH:MM': compara só o dia, para o until valer o dia inteiro.
      where.push('m.sent_at IS NOT NULL AND substr(m.sent_at, 1, 10) <= ?');
      params.push(query.until);
    }
    if (query.fromMe !== undefined) {
      where.push('m.from_me = ?');
      params.push(query.fromMe ? 1 : 0);
    }
    const from = ' FROM messages m JOIN chats c ON c.id = m.chat_id' + (where.length ? ' WHERE ' + where.join(' AND ') : '');
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? SEARCH_DEFAULT_LIMIT), 1), SEARCH_MAX_LIMIT);
    const total = (this.stmt('SELECT count(*) AS n' + from).get(...params) as { n: number }).n;
    const rows = this.stmt(
      'SELECT m.id, c.name AS chat_name, m.from_me, m.author, m.date, m.time, m.text, m.media, m.quoted, m.edited, m.forwarded,' +
        ' m.truncated, m.unsupported, m.first_read_at' + from +
        ' ORDER BY m.sent_at IS NULL, m.sent_at DESC, m.last_read_at DESC, m.rowid DESC LIMIT ?',
    ).all(...params, limit) as unknown as MessageRow[];
    return { messages: rows.map(toHit), total };
  }

  counts(): StoreCounts {
    const n = (table: string): number => (this.stmt('SELECT count(*) AS n FROM ' + table).get() as { n: number }).n;
    return { chats: n('chats'), contacts: n('contacts'), messages: n('messages') };
  }

  close(): void {
    this.statements.clear();
    if (this.db.isOpen) this.db.close();
  }
}

function chmodIfExists(path: string): void {
  if (existsSync(path)) chmodSync(path, 0o600);
}

/** Erro ao abrir o banco: só um código, sem caminho nem conteúdo. */
export class StoreError extends Error {
  constructor(readonly code: string) {
    super('banco local: ' + code);
  }
}

/**
 * Abre (ou cria) o banco: diretório criado com modo 700 se não existir, arquivo criado com modo 600 (e conferido com chmod, como
 * o token), WAL, migrações por user_version. node:sqlite é carregado só aqui (import dinâmico): se não carregar, quem chama
 * desliga o banco.
 */
export async function openStore(path: string, options: StoreOptions = {}): Promise<MessageStore> {
  if (!isAbsolute(path)) throw new StoreError('DB_PATH_NOT_ABSOLUTE');
  const { DatabaseSync } = await import('node:sqlite');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // Cria com 600 só se não existir; um arquivo que já existe só é tocado (chmod, WAL) depois de o esquema conferir que é nosso.
  closeSync(openSync(path, 'a', 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 250');
    migrate(db);
    chmodSync(path, 0o600);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA foreign_keys = ON');
    chmodIfExists(path + '-wal');
    chmodIfExists(path + '-shm');
  } catch (err) {
    db.close();
    throw err;
  }
  return new SqliteMessageStore(db, options.now ?? (() => new Date()));
}

function migrate(db: DatabaseSync): void {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (version > SCHEMA_VERSION) throw new StoreError('DB_VERSION_NEWER');
  if (version === SCHEMA_VERSION) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Versão 0 com tabelas: não é um banco nosso (ZAP_DB_PATH apontando para outro SQLite); não mexe nele.
    const tables = (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get() as { n: number }).n;
    if (tables > 0) throw new StoreError('DB_NOT_ZAP');
    db.exec(SCHEMA_V1);
    db.exec('PRAGMA user_version = ' + SCHEMA_VERSION);
    db.exec('COMMIT');
  } catch (err) {
    rollbackQuietly(db);
    throw err;
  }
}

/** ROLLBACK que nunca esconde o erro original (se ele mesmo falhar, a conexão segue e o próximo BEGIN diz o que houve). */
function rollbackQuietly(db: DatabaseSync): void {
  try {
    if (db.isTransaction) db.exec('ROLLBACK');
  } catch {
    // Mantém o erro original.
  }
}

/** Nomes dos códigos primários do SQLite mais prováveis aqui. */
const SQLITE_CODES: Record<number, string> = {
  1: 'SQLITE_ERROR', 5: 'SQLITE_BUSY', 6: 'SQLITE_LOCKED', 8: 'SQLITE_READONLY', 10: 'SQLITE_IOERR', 11: 'SQLITE_CORRUPT',
  13: 'SQLITE_FULL', 14: 'SQLITE_CANTOPEN', 19: 'SQLITE_CONSTRAINT', 26: 'SQLITE_NOTADB',
};

/** Código curto de um erro (nunca a mensagem, que poderia trazer um caminho ou dados). */
export function errorCode(err: unknown): string {
  const e = err as { code?: unknown; errcode?: unknown; name?: unknown } | null;
  if (e instanceof StoreError) return e.code;
  if (e && typeof e.errcode === 'number') return SQLITE_CODES[e.errcode & 0xff] ?? 'SQLITE_' + e.errcode;
  if (e && typeof e.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(e.code)) return e.code;
  if (e && typeof e.name === 'string' && /^[A-Za-z]{1,40}$/.test(e.name)) return e.name;
  return 'desconhecido';
}

/**
 * O banco, aberto uma vez na primeira vez que alguém precisa dele. Se não abrir, avisa uma vez e fica desligado (não tenta de novo a
 * cada chamada). warn() avisa no stderr uma vez por operação, só com a operação e o código do erro.
 */
export interface StoreProvider {
  /** ZAP_DB_PATH=off. */
  readonly disabled: boolean;
  get(): Promise<MessageStore | null>;
  warn(operation: string, err: unknown): void;
  close(): void;
}

export interface StoreProviderOptions extends StoreOptions {
  /** Abre o banco (testes); padrão openStore. */
  open?: (path: string, options: StoreOptions) => Promise<MessageStore>;
  /** Escreve uma linha de aviso; padrão o stderr (o stdout é do protocolo MCP). */
  log?: (line: string) => void;
}

export function createStoreProvider(path: string | null, options: StoreProviderOptions = {}): StoreProvider {
  const open = options.open ?? openStore;
  const log = options.log ?? ((line: string) => void process.stderr.write(line + '\n'));
  const warned = new Set<string>();
  let opening: Promise<MessageStore | null> | undefined;
  let opened: MessageStore | null = null;
  const provider: StoreProvider = {
    disabled: path === null,
    warn(operation, err) {
      try {
        // Uma vez por operação e código: uma falha passageira (SQLITE_BUSY) não esconde outra depois (SQLITE_FULL).
        const code = errorCode(err);
        const key = operation + ' ' + code;
        if (warned.has(key)) return;
        warned.add(key);
        log('zap: banco local: falha ao ' + operation + ' (' + code + ')');
      } catch {
        // Avisar nunca pode quebrar nada.
      }
    },
    get() {
      if (path === null) return Promise.resolve(null);
      opening ??= (async () => {
        try {
          opened = await open(path, options.now ? { now: options.now } : {});
          return opened;
        } catch (err) {
          provider.warn('abrir o banco', err);
          return null;
        }
      })();
      return opening;
    },
    close() {
      try {
        opened?.close();
      } catch {
        // Fechar no fim do processo: nada a fazer.
      }
    },
  };
  return provider;
}
