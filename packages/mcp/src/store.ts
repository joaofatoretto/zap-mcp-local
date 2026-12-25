// Banco local (sessão 3.1): as conversas e mensagens que o Zap já leu, num SQLite (node:sqlite) na máquina do usuário.
// O arquivo tem dados privados do WhatsApp dele: nunca logar conteúdo, nomes ou o caminho; avisos só com a operação e o código do erro.
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import { chatNameKey } from '@zap/shared';
import type { ChatMessage, ListChatsResult, ReadMessagesResult } from '@zap/shared';
import { HIDDEN_QUOTE_JSON, HiddenMessages } from './hidden';
import type { EraseResult, HiddenState, QuarantineReason, QuarantineResult, QuarantinedItem } from './hidden';
import { REACTION_CORE, isReactionPreview } from './reactionpreview';
import type { Transcript } from './transcribe';

/** Versão do esquema (PRAGMA user_version). */
export const SCHEMA_VERSION = 4;
/** Texto de cada resultado da busca é cortado aqui (textCut: true). */
export const SEARCH_TEXT_MAX = 1000;
export const SEARCH_DEFAULT_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 100;
/** Etiquetas (sessão 3.2): tamanho máximo de uma etiqueta (em caracteres, depois de normalizada) e quantas um contato pode ter. */
export const TAG_MAX_LENGTH = 40;
export const TAGS_PER_CONTACT_MAX = 20;
export const CONTACTS_DEFAULT_LIMIT = 30;
export const CONTACTS_MAX_LIMIT = 200;
/** A nota de cada contato é cortada aqui no list_contacts (noteCut: true). */
export const NOTE_LIST_MAX = 500;
/** Tamanho máximo de uma nota (em caracteres, depois de aparada). */
export const NOTE_MAX = 2000;
/** waiting_for_reply (sessão 3.2): padrões e limites; texto, prévia e nota de cada item são cortados em WAIT_TEXT_MAX. */
export const WAIT_DEFAULT_DAYS = 3;
export const WAIT_MAX_DAYS = 365;
export const WAIT_DEFAULT_LIMIT = 20;
export const WAIT_MAX_LIMIT = 100;
export const WAIT_TEXT_MAX = 200;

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
 * Data de uma mensagem em ISO 'YYYY-MM-DD': a do read_messages desde a sessão 1.6 (já ISO) ou a das leituras antigas, como o
 * WhatsApp (pt-BR) mostra ("17/12/2026" ou "1/2/2026"). null se não for uma data que existe.
 */
export function messageDateIso(date: string | null | undefined): string | null {
  const s = (date ?? '').trim();
  if (isValidYmd(s)) return s;
  const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (!d) return null;
  const ymd = d[3]! + '-' + d[2]!.padStart(2, '0') + '-' + d[1]!.padStart(2, '0');
  return isValidYmd(ymd) ? ymd : null;
}

/**
 * Data ('YYYY-MM-DD', ou a forma antiga "17/12/2026" / "1/2/2026") e hora ("09:05") → 'YYYY-MM-DDTHH:MM' (hora local do usuário),
 * ou só 'YYYY-MM-DD' sem hora válida. Sem data válida: null (a mensagem fica fora das buscas por período).
 */
export function sentAt(date: string | undefined, time: string | undefined): string | null {
  const ymd = messageDateIso(date);
  if (!ymd) return null;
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
  /** Palavras (separadas por espaço) que precisam estar todas no texto ou na transcrição guardada, sem diferenciar acentos nem maiúsculas. */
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
  /** Só na busca (sessão 5.3): a transcrição guardada da mensagem de voz, à parte de text porque pode ter erros; cortada como ele. */
  transcript?: Transcript & { textCut?: true };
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

/** Um contato no list_contacts: um nome como o WhatsApp mostra (de conversa, de autor em grupos, ou os dois). */
export interface ContactItem {
  name: string;
  /** Etiquetas como foram gravadas (minúsculas), em ordem. */
  tags: string[];
  note?: string;
  /** A nota foi cortada em NOTE_LIST_MAX caracteres. */
  noteCut?: true;
  /** Onde o nome foi visto: como nome de conversa (list_chats, read_messages) e/ou como autor de mensagens (grupos). */
  seenAs: ('conversa' | 'autor')[];
  /** Última vez que o Zap viu o nome (ISO, UTC). */
  lastSeenAt: string;
}

export interface ContactQuery {
  /** Etiqueta (comparada sem acentos nem maiúsculas). */
  tag?: string;
  /** Parte do nome, sem diferenciar acentos nem maiúsculas. */
  contact?: string;
  limit?: number;
}

export interface ContactList {
  contacts: ContactItem[];
  /** Quantos contatos casam com os filtros (antes do limit). */
  total: number;
  /** Quantos contatos têm cada etiqueta (todos os contatos); só sem filtro de etiqueta. */
  tagCounts?: { tag: string; count: number }[];
}

export interface NoteResult {
  /** O nome do contato como está no banco. */
  contact: string;
  /** A nota gravada; null quando foi apagada (ou não havia). */
  note: string | null;
}

export interface TagResult {
  /** O nome do contato como está no banco. */
  contact: string;
  /** As etiquetas do contato depois da mudança, em ordem. */
  tags: string[];
  /** As que entraram agora (as que já estavam não contam). */
  added: string[];
  /** As que saíram agora (as que não estavam não contam). */
  removed: string[];
}

export interface WaitingQuery {
  /** Dias de calendário (hora local) desde a última mensagem recebida; 0 = todas que esperam, inclusive as de hoje. */
  days: number;
  /** Só as conversas cujo nome tem esta etiqueta. */
  tag?: string;
  /** Inclui as silenciadas (por padrão ficam de fora). */
  includeMuted?: boolean;
  limit?: number;
}

/** Uma conversa esperando resposta: a última mensagem que o Zap conhece foi recebida (não é do usuário). */
export interface WaitingItem {
  chat: string;
  /** Data (e hora, quando se sabe) da última mensagem, na hora local do usuário: 'YYYY-MM-DD' ou 'YYYY-MM-DDTHH:MM'. */
  since: string;
  /**
   * A última mensagem não tinha data (mídia sem legenda depois de um separador "HOJE", por exemplo): since é o dia da mensagem com
   * data mais nova da conversa (a última é desse dia ou depois) ou, sem nenhuma, o dia da última leitura.
   */
  sinceApprox?: true;
  /** Dias de calendário (hora local) de since até hoje. */
  daysWaiting: number;
  /** De onde veio a última mensagem: a leitura da conversa (read_messages) ou o retrato da lista (list_chats, triage_unread). */
  basis: 'leitura' | 'lista';
  /** Leitura: o autor da mensagem; lista: quem mandou a última (grupos). */
  author?: string;
  text?: string;
  textCut?: true;
  preview?: string;
  previewCut?: true;
  /** Não lidas no último retrato da lista. */
  unread?: number;
  muted?: true;
  tags: string[];
  note?: string;
  noteCut?: true;
}

export interface WaitingResult {
  chats: WaitingItem[];
  /** Quantas conversas esperam resposta (antes do limit). */
  total: number;
  /** Silenciadas que esperariam resposta e ficaram de fora (sem includeMuted). */
  mutedSkipped: number;
  /** Conversas sem nenhuma data reconhecível (nem na leitura, nem na lista), que ficaram de fora. */
  undated: number;
  /**
   * Só quando há alguma: conversas cuja linha na lista é uma reação e em que pode haver antes dela uma mensagem que o Zap não leu
   * (sessão 3.7). Também ficaram de fora.
   */
  unsure?: number;
}

/** Conversas que o Zap viu pela primeira vez desde um instante (relatório, sessão 3.3). */
export interface NewChatsQuery {
  /** Instante ISO (UTC): conversas com first_seen_at igual ou depois. */
  sinceIso: string;
  limit?: number;
}

export interface NewChatItem {
  chat: string;
  /** Quando o Zap viu a conversa pela primeira vez (ISO, UTC). */
  firstSeenAt: string;
  /** Não lidas no último retrato da lista. */
  unread?: number;
  muted?: true;
  tags: string[];
}

export interface NewChatsResult {
  chats: NewChatItem[];
  /** Quantas conversas novas há (antes do limit). */
  total: number;
}

/** Notas gravadas ou mudadas desde um instante (relatório, sessão 3.3). */
export interface RecentNotesQuery {
  sinceIso: string;
  limit?: number;
}

export interface RecentNoteItem {
  /** O nome do contato como está no banco. */
  contact: string;
  note: string;
  /** A nota foi cortada em NOTE_LIST_MAX caracteres. */
  noteCut?: true;
  /** Quando a nota foi gravada ou mudada (ISO, UTC). */
  updatedAt: string;
  tags: string[];
}

export interface RecentNotesResult {
  notes: RecentNoteItem[];
  /** Quantas notas mudaram no período (antes do limit). */
  total: number;
}

export type ContactErrorCode = 'BAD_REQUEST' | 'NOT_FOUND' | 'AMBIGUOUS' | 'TOO_MANY_TAGS';

/** Detalhes de um ContactError: só posições e contagens, nunca nomes, etiquetas ou notas. */
export interface ContactErrorDetail {
  /** BAD_REQUEST: a lista e a posição (1 em diante) da etiqueta recusada, e por quê. */
  list?: 'add' | 'remove' | 'tag' | 'note';
  position?: number;
  reason?: 'length' | 'chars' | 'conflict';
  /** AMBIGUOUS: quantos nomes casam; TOO_MANY_TAGS: com quantas etiquetas o contato ficaria. */
  count?: number;
}

/** Erro de um pedido sobre contatos (não é falha do banco): só um código e detalhes sem conteúdo. */
export class ContactError extends Error {
  constructor(
    readonly code: ContactErrorCode,
    readonly detail: ContactErrorDetail = {},
  ) {
    super('banco local: ' + code);
  }
}

/**
 * Etiqueta normalizada: NFC, sem espaços nas pontas, espaços internos viram um, minúsculas. De 1 a TAG_MAX_LENGTH caracteres; só
 * letras, números, espaço, "-" e "_". Inválida: { error } com o motivo.
 */
export function normalizeTag(raw: string): { tag: string; tagNorm: string } | { error: 'length' | 'chars' } {
  const tag = raw.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR').normalize('NFC');
  const length = [...tag].length;
  if (length < 1 || length > TAG_MAX_LENGTH) return { error: 'length' };
  if (!/^[\p{L}\p{N} _-]+$/u.test(tag)) return { error: 'chars' };
  return { tag, tagNorm: norm(tag) };
}

/** Data local (do fuso do processo) de um instante, como 'YYYY-MM-DD'. */
export function localYmd(d: Date): string {
  return ymdOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function ymdOf(year: number, month: number, day: number): string {
  return String(year) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

/** 'YYYY-MM-DD' menos n dias (aritmética de calendário em UTC, sem efeito de horário de verão). */
function ymdMinusDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d - n));
  return ymdOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Dias de calendário de a até b (os dois 'YYYY-MM-DD'). */
function daysBetween(a: string, b: string): number {
  const utc = (s: string): number => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

const WEEKDAYS: Record<string, number> = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };

/**
 * A hora ou o dia da última mensagem como a lista de conversas mostra, relativo ao dia (local) em que a lista foi lida:
 * "HH:MM" = aquele dia, naquela hora; "Hoje"; "Ontem"; um dia da semana ("terça-feira", "terça", "sábado") = o último dia com esse
 * nome antes do dia da lista (de 1 a 7 dias antes); "DD/MM/AAAA" (ou "D/M/AAAA"). Devolve 'YYYY-MM-DD' ou 'YYYY-MM-DDTHH:MM'
 * (como messages.sent_at), ou null quando não reconhece.
 */
export function listTimeToSentAt(listTime: string, listedAt: Date): string | null {
  const listed = localYmd(listedAt);
  const s = norm(listTime.trim());
  const hm = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (hm) {
    if (Number(hm[1]) > 23 || Number(hm[2]) > 59) return null;
    return listed + 'T' + hm[1]!.padStart(2, '0') + ':' + hm[2];
  }
  if (s === 'hoje') return listed;
  if (s === 'ontem') return ymdMinusDays(listed, 1);
  const wd = /^(domingo|segunda|terca|quarta|quinta|sexta|sabado)(-feira)?$/.exec(s);
  if (wd && (wd[2] === undefined || (wd[1] !== 'domingo' && wd[1] !== 'sabado'))) {
    const back = (listedAt.getDay() - WEEKDAYS[wd[1]!]! + 7) % 7 || 7;
    return ymdMinusDays(listed, back);
  }
  // A lista mostra a data como DD/MM/AAAA; a forma ISO (que o sentAt aceita para mensagens, sessão 1.6) não é um rótulo da lista.
  return /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s) ? sentAt(s, undefined) : null;
}

/**
 * Nota normalizada: quebras de linha do Windows viram "\n", aparada nas pontas. Até NOTE_MAX caracteres (contando emojis como um);
 * caracteres de controle (C0, DEL, C1) só tabulação e quebra de linha, e nenhum caractere que força a direção do texto (U+202A–U+202E,
 * U+2066–U+2069, que podem disfarçar o que a nota diz). Vazia é válida (apaga a nota).
 */
export function normalizeNote(raw: string): { note: string } | { error: 'length' | 'chars' } {
  const note = raw.replace(/\r\n?/g, '\n').trim();
  if ([...note].length > NOTE_MAX) return { error: 'length' };
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{202a}-\u{202e}\u{2066}-\u{2069}]/u.test(note)) return { error: 'chars' };
  return { note };
}

/** Como foi a leitura gravada por recordMessages. */
export interface ReadInfo {
  /** O read_messages tinha before (subiu no histórico): a última mensagem não é a mais nova da conversa. */
  before?: boolean;
}

export interface StoreCounts {
  chats: number;
  contacts: number;
  messages: number;
}

export interface MessageStore {
  recordChatList(result: ListChatsResult): void;
  /** read.before: a leitura pediu as anteriores a uma mensagem (não chegou ao fim da conversa). */
  recordMessages(result: ReadMessagesResult, read?: ReadInfo): void;
  search(query: SearchQuery): SearchResult;
  /** Sessão 4.12: a mensagem com esse id, como a última leitura a deixou; null se nunca foi lida. */
  message(id: string): SearchHit | null;
  /**
   * Põe e tira etiquetas de um contato (um nome que o banco já conhece), numa transação só. Lança ContactError (BAD_REQUEST,
   * NOT_FOUND, AMBIGUOUS, TOO_MANY_TAGS) sem mudar nada.
   */
  tagContact(contact: string, add: string[], remove: string[]): TagResult;
  /** Os nomes conhecidos (conversas e autores), com etiquetas e nota. Lança ContactError (BAD_REQUEST) para uma etiqueta inválida. */
  listContacts(query: ContactQuery): ContactList;
  /**
   * Conversas cuja última mensagem conhecida (a mais nova entre a leitura e o retrato da lista) foi recebida há days dias ou mais.
   * Lança ContactError (BAD_REQUEST) para uma etiqueta inválida.
   */
  waitingForReply(query: WaitingQuery): WaitingResult;
  /**
   * Grava a nota de um contato (uma por nome); vazia, depois de aparada, apaga. Lança ContactError (BAD_REQUEST, NOT_FOUND,
   * AMBIGUOUS) sem mudar nada.
   */
  setNote(contact: string, note: string): NoteResult;
  /** As conversas vistas pela primeira vez desde sinceIso (a mais nova primeiro), com etiquetas; só leitura do banco. */
  newChats(query: NewChatsQuery): NewChatsResult;
  /** As notas gravadas ou mudadas desde sinceIso (a mais nova primeiro), com as etiquetas do contato; só leitura do banco. */
  recentNotes(query: RecentNotesQuery): RecentNotesResult;
  /** A transcrição guardada de uma mensagem de voz dessa conversa; null se não há. */
  transcript(chat: string, messageId: string): Transcript | null;
  /** Guarda a transcrição (troca a que houver). Só de uma mensagem que o banco já tem nessa conversa: senão, false e nada muda. */
  saveTranscript(chat: string, messageId: string, transcript: Transcript): boolean;
  /**
   * Sessão 4.17: passa por visit cada texto recebido que o Zap leu e que pode ter uma chave, um telefone, um e-mail ou um link (tem dígito,
   * "@" ou "."): as mensagens, as transcrições delas e a prévia de cada conversa na lista (preview). As enviadas pelo usuário ficam de
   * fora, e também a prévia de um rascunho ou de uma reação, que não é uma mensagem; uma sem direção conhecida entra. As em quarentena
   * (sessão 3.4) contam; as apagadas, não.
   */
  eachReceived(visit: (m: ReceivedText) => void): void;
  /** Sessão 4.17: as conversas guardadas com esse nome, sem diferenciar maiúsculas nem acentos. */
  chatsNamed(name: string): string[];
  /**
   * Sessão 3.4: esconde uma mensagem recebida, com a transcrição e as cópias dela (recuperável). Lança HiddenError (NOT_FOUND,
   * NOT_RECEIVED, DAILY_CAP, ALREADY_QUARANTINED, ALREADY_ERASED) sem mudar nada.
   */
  quarantine(id: string, reason: QuarantineReason): QuarantineResult;
  /** Apaga de vez uma mensagem, guardada ou em quarentena; fica só o id, bloqueado. Lança HiddenError (NOT_FOUND, ALREADY_ERASED). */
  eraseMessage(id: string): EraseResult;
  /** Recupera uma em quarentena ('restored') ou desbloqueia o id de uma apagada ('unblocked'). Lança HiddenError (NOT_HIDDEN). */
  restoreMessage(id: string): 'restored' | 'unblocked';
  hiddenState(id: string): HiddenState | null;
  /** As em quarentena, a mais nova primeiro, sem o conteúdo. */
  quarantined(limit: number): { items: QuarantinedItem[]; total: number };
  /** Uma mensagem guardada ou em quarentena, com a transcrição, para o usuário confirmar o que vai apagar; null se não há. */
  messageToErase(id: string): SearchHit | null;
  /** A leitura sem o conteúdo das mensagens escondidas (o mesmo objeto quando não há nenhuma). */
  maskHidden(result: ReadMessagesResult): ReadMessagesResult;
  /** Sessão 3.5: a lista sem a prévia das linhas que mostram, ou podem mostrar, uma escondida (o mesmo objeto quando não há nenhuma). Nada é gravado. */
  maskChatList(result: ListChatsResult): ListChatsResult;
  counts(): StoreCounts;
  close(): void;
}

/** Sessão 4.17: um texto recebido, para procurar de onde veio um dado do rascunho. */
export interface ReceivedText {
  chat: string;
  text: string;
  author?: string;
  /** Como messages.sent_at. A prévia da lista não tem. */
  sentAt?: string;
  /** É a transcrição de uma mensagem de voz. */
  voice?: true;
  /** É a prévia da conversa na lista. */
  preview?: true;
}

/**
 * A prévia de uma reação ('Reagiu com 👍 a: "..."'; num grupo, com o nome antes): o texto pode ser do usuário. Forma vista ao vivo em 2026-12-25
 * (sessão 4.18; a forma em reactionpreview.ts). Uma conversa com rascunho não entra: a linha dela não tem prévia.
 */
const NOT_A_MESSAGE_RE = new RegExp('^.{0,80}?' + REACTION_CORE, 'iu');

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

// Versão 2 (sessão 3.2): etiquetas e notas por contato, e chats.last_msg_id (o data-id da mensagem mais nova vista por uma leitura
// que chegou ao fim da conversa). "name" é o nome como o WhatsApp mostra, a mesma chave de chats.name e
// contacts.name (sem chave estrangeira: o nome pode estar numa das duas tabelas ou nas duas).
const SCHEMA_V2 = `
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
`;

// Versão 3 (sessão 5.1): a transcrição local de uma mensagem de voz que o banco já tem.
const SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS transcripts (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  language TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

// Versão 4 (sessão 3.4): mensagens escondidas (hidden.ts). blocked_messages: os ids que não podem voltar para messages, em quarentena ou
// apagados de vez; de uma apagada só sobra o id. quarantined_messages: a mensagem inteira (as colunas de messages) com a transcrição.
// quarantined_copies: as citações e as prévias tiradas junto, para recuperar. chats.list_hold: até quando (hora da mensagem apagada mais
// nova) a prévia da lista ainda pode ser dela. Os gatilhos valem para qualquer processo com o banco aberto, também um MCP de antes.
const SCHEMA_V4 = `
CREATE TABLE IF NOT EXISTS blocked_messages (id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS quarantined_messages (
  id TEXT PRIMARY KEY REFERENCES blocked_messages(id) ON DELETE CASCADE,
  msg_rowid INTEGER NOT NULL,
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
  last_read_at TEXT NOT NULL,
  transcript_text TEXT,
  transcript_language TEXT,
  transcript_model TEXT,
  transcript_created_at TEXT,
  was_last INTEGER NOT NULL,
  reason TEXT NOT NULL,
  quarantined_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quarantined_copies (
  message_id TEXT NOT NULL REFERENCES quarantined_messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (message_id, kind, target)
);
CREATE TABLE IF NOT EXISTS zap_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
ALTER TABLE chats ADD COLUMN list_hold TEXT;
CREATE TRIGGER IF NOT EXISTS messages_blocked BEFORE INSERT ON messages
WHEN EXISTS (SELECT 1 FROM blocked_messages WHERE id = NEW.id)
BEGIN
  SELECT RAISE(IGNORE);
END;
CREATE TRIGGER IF NOT EXISTS messages_keep_hidden_quote AFTER UPDATE OF quoted ON messages
WHEN OLD.quoted = '{"hidden":true}' AND NEW.quoted IS NOT NULL AND NEW.quoted <> OLD.quoted
BEGIN
  UPDATE messages SET quoted = OLD.quoted WHERE id = NEW.id;
END;
`;

/** Passos da migração: MIGRATIONS[v] leva o banco da versão v para v + 1. */
const MIGRATIONS: readonly string[] = [SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4];

// Os nomes conhecidos: conversas e autores, um por nome (o mesmo nome nas duas tabelas é um contato só).
const KNOWN_NAMES = `
WITH seen AS (
  SELECT name, name_norm, last_seen_at, 1 AS as_chat, 0 AS as_author FROM chats
  UNION ALL
  SELECT name, name_norm, last_seen_at, 0, 1 FROM contacts
),
known AS (
  SELECT name, min(name_norm) AS name_norm, max(last_seen_at) AS last_seen_at, max(as_chat) AS as_chat, max(as_author) AS as_author
  FROM seen GROUP BY name
)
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

interface WaitChatRow {
  id: number;
  name: string;
  name_norm: string;
  last_listed_at: string | null;
  last_read_at: string | null;
  list_time: string | null;
  list_preview: string | null;
  list_from_me: number | null;
  list_unread: number | null;
  list_muted: number | null;
  list_sender: string | null;
}

interface LastReadRow {
  chat_id: number;
  from_me: number;
  author: string | null;
  text: string | null;
  sent_at: string | null;
}

/** A última mensagem de uma conversa segundo uma das bases, e quando essa base foi observada (ISO, UTC). */
interface WaitBasis {
  kind: 'leitura' | 'lista';
  sentAt: string;
  fromMe: boolean;
  observed: string;
  read?: LastReadRow;
  /** sentAt é uma estimativa (a mensagem não tinha data). */
  approx?: boolean;
  /** A leitura não chegou ao fim da conversa: pode haver mensagens mais novas que esta. */
  partial?: boolean;
}

/**
 * A mais nova entre a última mensagem lida e a da lista: pela data; no mesmo dia, pela hora quando as duas têm hora; senão (ou
 * empatadas) a observação mais recente, e no empate total a leitura.
 */
function newerBasis(read: WaitBasis, list: WaitBasis): WaitBasis {
  const dr = read.sentAt.slice(0, 10);
  const dl = list.sentAt.slice(0, 10);
  if (dr !== dl) return dr > dl ? read : list;
  const tr = read.sentAt.slice(11);
  const tl = list.sentAt.slice(11);
  if (tr !== '' && tl !== '' && tr !== tl) return tr > tl ? read : list;
  return list.observed > read.observed ? list : read;
}

/** As não lidas da lista, só se ela é pelo menos tão recente quanto a última leitura (ler a conversa zera a contagem no WhatsApp); senão 0. */
function freshUnread(chat: WaitChatRow): number {
  const fresh = chat.last_read_at === null || (chat.last_listed_at !== null && chat.last_listed_at >= chat.last_read_at);
  return fresh ? chat.list_unread ?? 0 : 0;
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
  /** Só na busca: a transcrição guardada (NULL sem ela). */
  transcript_text?: string | null;
  transcript_language?: string | null;
  transcript_model?: string | null;
}

function toHit(row: MessageRow): SearchHit {
  const hit: SearchHit = { chat: row.chat_name, id: row.id, firstReadAt: row.first_read_at };
  if (row.from_me !== null) hit.fromMe = row.from_me === 1;
  if (row.author !== null) hit.author = row.author;
  // Linhas gravadas antes da sessão 1.6 têm a data como o WhatsApp mostrava (DD/MM/AAAA): sai sempre ISO.
  if (row.date !== null) hit.date = messageDateIso(row.date) ?? row.date;
  if (row.time !== null) hit.time = row.time;
  if (row.text !== null) {
    if (row.text.length > SEARCH_TEXT_MAX) {
      hit.text = cutText(row.text, SEARCH_TEXT_MAX);
      hit.textCut = true;
    } else {
      hit.text = row.text;
    }
  }
  if (typeof row.transcript_text === 'string') {
    const cut = row.transcript_text.length > SEARCH_TEXT_MAX;
    hit.transcript = {
      text: cut ? cutText(row.transcript_text, SEARCH_TEXT_MAX) : row.transcript_text,
      ...(cut ? { textCut: true as const } : {}),
      language: row.transcript_language ?? '',
      model: row.transcript_model ?? '',
    };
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
  private readonly hidden: HiddenMessages;

  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date,
  ) {
    this.hidden = new HiddenMessages({ db, now, stmt: (sql) => this.stmt(sql), transaction: (fn) => this.transaction(fn) });
    // Um apagar de antes que não conseguiu limpar o arquivo (outro processo usava o banco).
    this.hidden.retryWipe();
  }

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

  /**
   * O nome com que o banco já guarda este nome (sessão 4.5): o igual; senão um que só difere pelos seletores de variação U+FE0E e
   * U+FE0F (chatNameKey igual; o title da lista traz o FE0F e o cabeçalho, de onde vem o read_messages, não), procurado pelo
   * name_norm (que já não tem o FE0F) e, entre vários, o mais antigo. Primeiro na tabela do registro, depois na outra (o mesmo nome
   * nas duas é um contato só). Nada assim: o próprio nome. Duplicatas gravadas antes continuam como estão.
   */
  private storedName(name: string, first: 'chats' | 'contacts'): string {
    const key = chatNameKey(name);
    for (const table of first === 'chats' ? ['chats', 'contacts'] : ['contacts', 'chats']) {
      if (this.stmt('SELECT 1 FROM ' + table + ' WHERE name = ?').get(name)) return name;
      const rows = this.stmt('SELECT name FROM ' + table + ' WHERE name_norm = ? ORDER BY id').all(norm(name)) as { name: string }[];
      const hit = rows.find((r) => chatNameKey(r.name) === key);
      if (hit) return hit.name;
    }
    return name;
  }

  recordChatList(result: ListChatsResult): void {
    const at = this.now();
    const now = at.toISOString();
    // A identidade da conversa é o nome como a lista mostra (o index é só a posição). Homônimas na mesma lista (também as que só
    // diferem pelo FE0E/FE0F) viram uma linha: fica o retrato da primeira (a mais acima, a de atividade mais recente).
    const seen = new Set<string>();
    this.transaction(() => {
      const anyHidden = this.hidden.any();
      for (const c of result.chats) {
        const key = chatNameKey(c.name);
        if (seen.has(key)) continue;
        seen.add(key);
        const name = this.storedName(c.name, 'chats');
        // Sessão 3.4: a última mensagem da linha é uma escondida (grava a linha sem ela) ou uma reação a uma, ou algo parecido (grava sem a prévia).
        const hides = anyHidden ? this.hidden.hidesListRow(name, c, at) : null;
        const shown = hides === 'row'
          ? { time: null, preview: null, sender: null, from_me: null, media: null }
          : { time: c.time, preview: hides === null ? c.preview : null, sender: nullable(c.sender), from_me: bool01(c.fromMe), media: bool01(c.media) };
        this.stmt(UPSERT_LISTED_CHAT).run({
          name, name_norm: norm(name), now, ...shown, unread: c.unread ?? 0,
          marked_unread: bool01(c.markedUnread), muted: bool01(c.muted), pinned: bool01(c.pinned), mention: bool01(c.mention),
        });
      }
    });
  }

  recordMessages(result: ReadMessagesResult, read: ReadInfo = {}): void {
    // Sessão 4.5: sem o nome da conversa (cabeçalho ilegível) não grava nada; quem chama (recording.ts) avisa.
    if (chatNameKey(result.chat) === '') return;
    const now = this.now().toISOString();
    this.transaction(() => {
      const name = this.storedName(result.chat, 'chats');
      const chat = this.stmt(UPSERT_READ_CHAT).get({ name, name_norm: norm(name), now }) as { id: number };
      // Sessão 3.4: uma mensagem escondida não volta para o banco, nem pela citação de outra.
      const hidden = this.hidden.inReading(chat.id, result.messages);
      const shown = hidden ? result.messages.filter((m) => hidden.state(m.id) === null) : result.messages;
      for (const m of shown) this.recordMessage(chat.id, m, now, hidden?.keepQuote(m));
      // As mensagens vêm da mais antiga para a mais nova (readMessagesResultSchema): a última é a mais nova da tela. Só uma leitura
      // que chegou ao fim (sem before e sem notAtBottom) sabe qual é a mais nova da conversa; leitura vazia não muda nada.
      if (result.messages.length > 0 && read.before !== true && result.notAtBottom !== true) {
        const newest = shown.at(-1);
        if (newest) this.stmt('UPDATE chats SET last_msg_id = ? WHERE id = ?').run(newest.id, chat.id);
        if (hidden) this.hidden.markLast(chat.id, result.messages.at(-1)!.id);
      }
    });
  }

  private recordMessage(chatId: number, m: ChatMessage, now: string, quoteHidden = false): void {
    // Sessão 5.2: um autor deduzido (authorInferred, não lido no balão nem no data-pre-plain-text) nunca vai para o banco: a
    // mensagem é gravada sem autor (e sem contato), e uma leitura que o leu de verdade o grava depois.
    const author = m.authorInferred === true ? undefined : m.author;
    let contactId: number | null = null;
    if (author !== undefined && m.fromMe !== true) {
      const name = this.storedName(author, 'contacts');
      const c = this.stmt(UPSERT_CONTACT).get({ name, name_norm: norm(name), now }) as { id: number };
      contactId = c.id;
    }
    const params: Record<string, SQLInputValue> = {
      id: m.id, chat_id: chatId, contact_id: contactId,
      from_me: m.fromMe === undefined ? null : m.fromMe ? 1 : 0,
      author: nullable(author), author_norm: author === undefined ? null : norm(author),
      time: nullable(m.time), date: nullable(m.date), sent_at: sentAt(m.date, m.time),
      text: nullable(m.text), text_norm: m.text === undefined ? null : norm(m.text),
      media: json(m.media), quoted: quoteHidden ? HIDDEN_QUOTE_JSON : json(m.quoted),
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
      // A transcrição não tem coluna normalizada: são poucas, e o zap_norm (openStore) só roda nas mensagens que têm uma.
      where.push("(m.text_norm LIKE ? ESCAPE '\\' OR (t.text IS NOT NULL AND zap_norm(t.text) LIKE ? ESCAPE '\\'))");
      const p = likeContains(word);
      params.push(p, p);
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
    const from = ' FROM messages m JOIN chats c ON c.id = m.chat_id LEFT JOIN transcripts t ON t.message_id = m.id' + (where.length ? ' WHERE ' + where.join(' AND ') : '');
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? SEARCH_DEFAULT_LIMIT), 1), SEARCH_MAX_LIMIT);
    const total = (this.stmt('SELECT count(*) AS n' + from).get(...params) as { n: number }).n;
    const rows = this.stmt(
      'SELECT m.id, c.name AS chat_name, m.from_me, m.author, m.date, m.time, m.text, m.media, m.quoted, m.edited, m.forwarded,' +
        ' m.truncated, m.unsupported, m.first_read_at, t.text AS transcript_text, t.language AS transcript_language,' +
        ' t.model AS transcript_model' + from +
        ' ORDER BY m.sent_at IS NULL, m.sent_at DESC, m.last_read_at DESC, m.rowid DESC LIMIT ?',
    ).all(...params, limit) as unknown as MessageRow[];
    return { messages: rows.map(toHit), total };
  }

  message(id: string): SearchHit | null {
    const row = this.stmt(
      'SELECT m.id, c.name AS chat_name, m.from_me, m.author, m.date, m.time, m.text, m.media, m.quoted, m.edited, m.forwarded,' +
        ' m.truncated, m.unsupported, m.first_read_at FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ?',
    ).get(id) as unknown as MessageRow | undefined;
    return row ? toHit(row) : null;
  }

  /**
   * O nome como está no banco: igual ao pedido; senão o único que só difere pelo FE0E/FE0F (chatNameKey igual, sessão 4.5); senão o
   * único igual sem acentos nem maiúsculas.
   */
  private resolveContact(input: string): string {
    const exact = 'SELECT name FROM chats WHERE name = $name UNION SELECT name FROM contacts WHERE name = $name';
    const trimmed = input.trim();
    for (const name of trimmed === input ? [input] : [input, trimmed]) {
      if (this.stmt(exact).get({ name })) return name;
    }
    const key = norm(trimmed);
    const rows = this.stmt(
      'SELECT name FROM chats WHERE name_norm = $key UNION SELECT name FROM contacts WHERE name_norm = $key',
    ).all({ key }) as { name: string }[];
    if (key === '' || rows.length === 0) throw new ContactError('NOT_FOUND');
    const same = rows.filter((r) => chatNameKey(r.name) === chatNameKey(trimmed));
    if (same.length === 1) return same[0]!.name;
    if (rows.length > 1) throw new ContactError('AMBIGUOUS', { count: rows.length });
    return rows[0]!.name;
  }

  private tagsOf(name: string): string[] {
    return (this.stmt('SELECT tag FROM contact_tags WHERE name = ? ORDER BY tag_norm, tag').all(name) as { tag: string }[]).map((r) => r.tag);
  }

  tagContact(contact: string, add: string[], remove: string[]): TagResult {
    // Valida tudo antes de tocar no banco; repetidas (mesma forma sem acentos) contam uma vez, valendo a primeira grafia.
    // A mesma etiqueta em add e em remove é um pedido contraditório (BAD_REQUEST).
    const parse = (list: 'add' | 'remove', raws: string[], conflicts?: Map<string, string>): Map<string, string> => {
      const out = new Map<string, string>();
      raws.forEach((raw, i) => {
        const t = normalizeTag(raw);
        if ('error' in t) throw new ContactError('BAD_REQUEST', { list, position: i + 1, reason: t.error });
        if (conflicts?.has(t.tagNorm)) throw new ContactError('BAD_REQUEST', { list, position: i + 1, reason: 'conflict' });
        if (!out.has(t.tagNorm)) out.set(t.tagNorm, t.tag);
      });
      return out;
    };
    const toAdd = parse('add', add);
    const toRemove = parse('remove', remove, toAdd);
    const now = this.now().toISOString();
    let result!: TagResult;
    this.transaction(() => {
      const name = this.resolveContact(contact);
      const removed: string[] = [];
      for (const tagNorm of toRemove.keys()) {
        const row = this.stmt('DELETE FROM contact_tags WHERE name = ? AND tag_norm = ? RETURNING tag').get(name, tagNorm) as { tag: string } | undefined;
        if (row) removed.push(row.tag);
      }
      const added: string[] = [];
      for (const [tagNorm, tag] of toAdd) {
        const row = this.stmt(
          'INSERT INTO contact_tags (name, tag, tag_norm, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(name, tag_norm) DO NOTHING RETURNING tag',
        ).get(name, tag, tagNorm, now) as { tag: string } | undefined;
        if (row) added.push(row.tag);
      }
      const tags = this.tagsOf(name);
      // Passou do limite: a transação desfaz as remoções e inclusões deste pedido.
      if (tags.length > TAGS_PER_CONTACT_MAX) throw new ContactError('TOO_MANY_TAGS', { count: tags.length });
      result = { contact: name, tags, added, removed };
    });
    return result;
  }

  listContacts(query: ContactQuery): ContactList {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.tag !== undefined) {
      const t = normalizeTag(query.tag);
      if ('error' in t) throw new ContactError('BAD_REQUEST', { list: 'tag', position: 1, reason: t.error });
      where.push('EXISTS (SELECT 1 FROM contact_tags t WHERE t.name = k.name AND t.tag_norm = ?)');
      params.push(t.tagNorm);
    }
    if (query.contact !== undefined && query.contact.trim() !== '') {
      where.push("k.name_norm LIKE ? ESCAPE '\\'");
      params.push(likeContains(query.contact.trim()));
    }
    const from = KNOWN_NAMES + ' SELECT %COLUMNS% FROM known k LEFT JOIN contact_notes n ON n.name = k.name' +
      (where.length ? ' WHERE ' + where.join(' AND ') : '');
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? CONTACTS_DEFAULT_LIMIT), 1), CONTACTS_MAX_LIMIT);
    const total = (this.stmt(from.replace('%COLUMNS%', 'count(*) AS n')).get(...params) as { n: number }).n;
    const rows = this.stmt(
      from.replace('%COLUMNS%', 'k.name, k.last_seen_at, k.as_chat, k.as_author, n.note') + ' ORDER BY k.name_norm, k.name LIMIT ?',
    ).all(...params, limit) as { name: string; last_seen_at: string; as_chat: number; as_author: number; note: string | null }[];
    const contacts = rows.map((row): ContactItem => {
      const item: ContactItem = { name: row.name, tags: this.tagsOf(row.name), seenAs: [], lastSeenAt: row.last_seen_at };
      if (row.note !== null) {
        if (row.note.length > NOTE_LIST_MAX) {
          item.note = cutText(row.note, NOTE_LIST_MAX);
          item.noteCut = true;
        } else {
          item.note = row.note;
        }
      }
      if (row.as_chat === 1) item.seenAs.push('conversa');
      if (row.as_author === 1) item.seenAs.push('autor');
      // Ordem das chaves: name, tags, note, noteCut, seenAs, lastSeenAt.
      const { seenAs, lastSeenAt, ...rest } = item;
      return { ...rest, seenAs, lastSeenAt };
    });
    const result: ContactList = { contacts, total };
    if (query.tag === undefined) {
      // A grafia mostrada de cada etiqueta é a gravada primeiro.
      result.tagCounts = this.stmt(
        'SELECT (SELECT t2.tag FROM contact_tags t2 WHERE t2.tag_norm = t.tag_norm ORDER BY t2.created_at, t2.rowid LIMIT 1) AS tag,' +
          ' count(*) AS count FROM contact_tags t GROUP BY t.tag_norm ORDER BY count DESC, tag',
      ).all() as { tag: string; count: number }[];
    }
    return result;
  }

  setNote(contact: string, note: string): NoteResult {
    const n = normalizeNote(note);
    if ('error' in n) throw new ContactError('BAD_REQUEST', { list: 'note', reason: n.error });
    const now = this.now().toISOString();
    let result!: NoteResult;
    this.transaction(() => {
      const name = this.resolveContact(contact);
      if (n.note === '') {
        this.stmt('DELETE FROM contact_notes WHERE name = ?').run(name);
        result = { contact: name, note: null };
      } else {
        this.stmt(
          'INSERT INTO contact_notes (name, note, updated_at) VALUES (?, ?, ?)' +
            ' ON CONFLICT(name) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at',
        ).run(name, n.note, now);
        result = { contact: name, note: n.note };
      }
    });
    return result;
  }

  /**
   * A base "leitura" de uma conversa: a mensagem de last_msg_id, com a data dela ou, sem data, uma estimativa (sinceApprox): o dia
   * da mensagem com data mais nova da conversa (a dela é esse dia ou depois) ou, sem nenhuma, o dia local da última leitura. Sem
   * last_msg_id: a mensagem mais nova com data e autoria conhecida.
   */
  private readBasis(chat: WaitChatRow, latest: LastReadRow | undefined, newestDated: string | undefined, dated: LastReadRow | undefined): WaitBasis | null {
    const observed = chat.last_read_at ?? '';
    if (latest) {
      const base = { kind: 'leitura' as const, fromMe: latest.from_me === 1, observed, read: latest };
      if (latest.sent_at !== null) return { ...base, sentAt: latest.sent_at };
      if (newestDated !== undefined) return { ...base, sentAt: newestDated.slice(0, 10), approx: true };
      if (chat.last_read_at !== null) return { ...base, sentAt: localYmd(new Date(chat.last_read_at)), approx: true };
    }
    if (!dated || dated.sent_at === null) return null;
    return { kind: 'leitura', sentAt: dated.sent_at, fromMe: dated.from_me === 1, observed, read: dated, partial: true };
  }

  waitingForReply(query: WaitingQuery): WaitingResult {
    const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(Math.trunc(v), min), max);
    const days = clamp(query.days, 0, WAIT_MAX_DAYS);
    const limit = clamp(query.limit ?? WAIT_DEFAULT_LIMIT, 1, WAIT_MAX_LIMIT);
    const params: SQLInputValue[] = [];
    let where = '';
    if (query.tag !== undefined) {
      const t = normalizeTag(query.tag);
      if ('error' in t) throw new ContactError('BAD_REQUEST', { list: 'tag', position: 1, reason: t.error });
      where = ' WHERE EXISTS (SELECT 1 FROM contact_tags t WHERE t.name = c.name AND t.tag_norm = ?)';
      params.push(t.tagNorm);
    }
    const chats = this.stmt(
      'SELECT c.id, c.name, c.name_norm, c.last_listed_at, c.last_read_at, c.list_time, c.list_preview, c.list_from_me, c.list_unread,' +
        ' c.list_muted, c.list_sender FROM chats c' + where,
    ).all(...params) as unknown as WaitChatRow[];
    // A mensagem mais nova vista por uma leitura que chegou ao fim (last_msg_id), com autoria conhecida, mesmo sem data (mídia sem
    // legenda depois de um separador "HOJE" não tem sent_at); e a data mais nova de cada conversa, para estimar a dela.
    const newest = new Map<number, LastReadRow>();
    for (const row of this.stmt(
      'SELECT c.id AS chat_id, m.from_me, m.author, m.text, m.sent_at FROM chats c JOIN messages m ON m.id = c.last_msg_id' +
        ' AND m.chat_id = c.id WHERE m.from_me IS NOT NULL',
    ).all() as unknown as LastReadRow[]) {
      newest.set(row.chat_id, row);
    }
    const newestDated = new Map<number, string>();
    for (const row of this.stmt('SELECT chat_id, max(sent_at) AS sent_at FROM messages WHERE sent_at IS NOT NULL GROUP BY chat_id').all() as {
      chat_id: number; sent_at: string;
    }[]) {
      newestDated.set(row.chat_id, row.sent_at);
    }
    // Sem last_msg_id (dados da versão 1, só leituras com before): a mensagem mais nova com data e autoria conhecida.
    const lastRead = new Map<number, LastReadRow>();
    for (const row of this.stmt(
      'SELECT chat_id, from_me, author, text, sent_at FROM (SELECT chat_id, from_me, author, text, sent_at, row_number() OVER' +
        ' (PARTITION BY chat_id ORDER BY sent_at DESC, rowid DESC) AS rn FROM messages WHERE sent_at IS NOT NULL AND from_me IS NOT NULL)' +
        ' WHERE rn = 1',
    ).all() as unknown as LastReadRow[]) {
      lastRead.set(row.chat_id, row);
    }
    const today = localYmd(this.now());
    let mutedSkipped = 0;
    let undated = 0;
    let unsure = 0;
    const waiting: { chat: WaitChatRow; basis: WaitBasis; daysWaiting: number }[] = [];
    for (const chat of chats) {
      const fromRead = this.readBasis(chat, newest.get(chat.id), newestDated.get(chat.id), lastRead.get(chat.id));
      // Sessão 3.7: uma reação (de quem for, com ou sem tique) não é uma mensagem: não espera resposta, não é a resposta do usuário e não dá a
      // data. Vale a leitura.
      const reaction = chat.list_preview !== null && isReactionPreview(chat.list_preview, chat.list_sender ?? undefined);
      let fromList: WaitBasis | null = null;
      if (!reaction && chat.last_listed_at !== null && chat.list_time !== null && chat.list_from_me !== null) {
        const at = listTimeToSentAt(chat.list_time, new Date(chat.last_listed_at));
        if (at !== null) fromList = { kind: 'lista', sentAt: at, fromMe: chat.list_from_me === 1, observed: chat.last_listed_at };
      }
      const muted = chat.list_muted === 1;
      const basis = fromRead && fromList ? newerBasis(fromRead, fromList) : (fromRead ?? fromList);
      if (!basis) {
        // Silenciadas fora do resultado não contam aqui: ficariam de fora de qualquer jeito.
        if (!muted || query.includeMuted) {
          if (reaction) unsure++;
          else undated++;
        }
        continue;
      }
      // Atrás da reação pode haver uma mensagem recebida que o Zap não leu: há não lidas desde a leitura (não se sabe se o WhatsApp conta a
      // reação nelas), ou a leitura não chegou ao fim. Se há, ela é mais nova que a lida: espera no máximo os daysWaiting desta.
      const maybeUnseen = reaction && basis.fromMe && (freshUnread(chat) > 0 || basis.partial === true);
      if (basis.fromMe && !maybeUnseen) continue;
      // Uma data "no futuro" (relógios ou fusos diferentes) conta como hoje.
      const daysWaiting = Math.max(0, daysBetween(basis.sentAt.slice(0, 10), today));
      if (daysWaiting < days) continue;
      if (muted && !query.includeMuted) {
        if (!maybeUnseen) mutedSkipped++;
        continue;
      }
      if (maybeUnseen) {
        unsure++;
        continue;
      }
      waiting.push({ chat, basis, daysWaiting });
    }
    waiting.sort((a, b) =>
      b.daysWaiting - a.daysWaiting ||
      (a.basis.sentAt < b.basis.sentAt ? -1 : a.basis.sentAt > b.basis.sentAt ? 1 : 0) ||
      (a.chat.name_norm < b.chat.name_norm ? -1 : a.chat.name_norm > b.chat.name_norm ? 1 : 0) ||
      (a.chat.name < b.chat.name ? -1 : a.chat.name > b.chat.name ? 1 : 0),
    );
    const cut = (s: string): { value: string; cut: boolean } =>
      s.length > WAIT_TEXT_MAX ? { value: cutText(s, WAIT_TEXT_MAX), cut: true } : { value: s, cut: false };
    const items = waiting.slice(0, limit).map(({ chat, basis, daysWaiting }): WaitingItem => {
      const item: WaitingItem = {
        chat: chat.name, since: basis.sentAt, ...(basis.approx ? { sinceApprox: true as const } : {}), daysWaiting, basis: basis.kind, tags: [],
      };
      if (basis.read) {
        if (basis.read.author !== null) item.author = basis.read.author;
        if (basis.read.text !== null) {
          const t = cut(basis.read.text);
          item.text = t.value;
          if (t.cut) item.textCut = true;
        }
      } else {
        // Em grupos, a lista mostra quem mandou a última mensagem.
        if (chat.list_sender !== null && chat.list_sender !== '') item.author = chat.list_sender;
      }
      if (!basis.read && chat.list_preview !== null && chat.list_preview !== '') {
        const p = cut(chat.list_preview);
        item.preview = p.value;
        if (p.cut) item.previewCut = true;
      }
      const unread = freshUnread(chat);
      if (unread > 0) item.unread = unread;
      if (chat.list_muted === 1) item.muted = true;
      item.tags = this.tagsOf(chat.name);
      const note = (this.stmt('SELECT note FROM contact_notes WHERE name = ?').get(chat.name) as { note: string } | undefined)?.note;
      if (note !== undefined) {
        const n = cut(note);
        item.note = n.value;
        if (n.cut) item.noteCut = true;
      }
      // Ordem das chaves: as da mensagem primeiro, etiquetas e nota no fim.
      const { tags, note: itemNote, noteCut, ...rest } = item;
      return { ...rest, tags, ...(itemNote === undefined ? {} : { note: itemNote }), ...(noteCut ? { noteCut } : {}) };
    });
    return { chats: items, total: waiting.length, mutedSkipped, undated, ...(unsure > 0 ? { unsure } : {}) };
  }

  newChats(query: NewChatsQuery): NewChatsResult {
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? WAIT_DEFAULT_LIMIT), 1), WAIT_MAX_LIMIT);
    const total = (this.stmt('SELECT count(*) AS n FROM chats WHERE first_seen_at >= ?').get(query.sinceIso) as { n: number }).n;
    const rows = this.stmt(
      'SELECT name, first_seen_at, list_unread, list_muted FROM chats WHERE first_seen_at >= ? ORDER BY first_seen_at DESC, name_norm, name LIMIT ?',
    ).all(query.sinceIso, limit) as { name: string; first_seen_at: string; list_unread: number | null; list_muted: number | null }[];
    const chats = rows.map((row): NewChatItem => ({
      chat: row.name,
      firstSeenAt: row.first_seen_at,
      ...(row.list_unread !== null && row.list_unread > 0 ? { unread: row.list_unread } : {}),
      ...(row.list_muted === 1 ? { muted: true as const } : {}),
      tags: this.tagsOf(row.name),
    }));
    return { chats, total };
  }

  recentNotes(query: RecentNotesQuery): RecentNotesResult {
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? WAIT_DEFAULT_LIMIT), 1), WAIT_MAX_LIMIT);
    const total = (this.stmt('SELECT count(*) AS n FROM contact_notes WHERE updated_at >= ?').get(query.sinceIso) as { n: number }).n;
    const rows = this.stmt('SELECT name, note, updated_at FROM contact_notes WHERE updated_at >= ? ORDER BY updated_at DESC, name LIMIT ?')
      .all(query.sinceIso, limit) as { name: string; note: string; updated_at: string }[];
    const notes = rows.map((row): RecentNoteItem => {
      const cut = row.note.length > NOTE_LIST_MAX;
      return {
        contact: row.name,
        note: cut ? cutText(row.note, NOTE_LIST_MAX) : row.note,
        ...(cut ? { noteCut: true as const } : {}),
        updatedAt: row.updated_at,
        tags: this.tagsOf(row.name),
      };
    });
    return { notes, total };
  }

  transcript(chat: string, messageId: string): Transcript | null {
    const row = this.stmt(
      'SELECT t.text, t.language, t.model FROM transcripts t JOIN messages m ON m.id = t.message_id JOIN chats c ON c.id = m.chat_id ' +
        'WHERE t.message_id = ? AND c.name = ?',
    ).get(messageId, this.storedName(chat, 'chats')) as { text: string; language: string; model: string } | undefined;
    return row ? { text: row.text, language: row.language, model: row.model } : null;
  }

  saveTranscript(chat: string, messageId: string, transcript: Transcript): boolean {
    const known = this.stmt('SELECT 1 FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ? AND c.name = ?')
      .get(messageId, this.storedName(chat, 'chats'));
    if (!known) return false;
    this.stmt('INSERT OR REPLACE INTO transcripts (message_id, text, language, model, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(messageId, transcript.text, transcript.language, transcript.model, this.now().toISOString());
    return true;
  }

  eachReceived(visit: (m: ReceivedText) => void): void {
    const maybe = (column: string): string => '(' + column + " GLOB '*[0-9@.]*' OR " + column + " LIKE '%arroba%')";
    const received = '(m.from_me IS NULL OR m.from_me = 0)';
    const sql = "SELECT c.name AS chat, m.author, m.sent_at, m.text, 'text' AS kind FROM messages m JOIN chats c ON c.id = m.chat_id" +
      ' WHERE ' + received + ' AND ' + maybe('m.text') +
      " UNION ALL SELECT c.name, m.author, m.sent_at, t.text, 'voice' FROM transcripts t JOIN messages m ON m.id = t.message_id JOIN chats c ON c.id = m.chat_id" +
      ' WHERE ' + received + ' AND ' + maybe('t.text') +
      " UNION ALL SELECT name, list_sender, NULL, list_preview, 'preview' FROM chats WHERE list_from_me = 0 AND " + maybe('list_preview') +
      // Sessão 3.4: as em quarentena contam (o cartão mostra só a origem, nunca o texto), com a transcrição; as apagadas não estão aqui.
      " UNION ALL SELECT c.name, m.author, m.sent_at, m.text, 'text' FROM quarantined_messages m JOIN chats c ON c.id = m.chat_id WHERE " + maybe('m.text') +
      " UNION ALL SELECT c.name, m.author, m.sent_at, m.transcript_text, 'voice' FROM quarantined_messages m JOIN chats c ON c.id = m.chat_id WHERE " + maybe('m.transcript_text');
    for (const raw of this.stmt(sql).iterate()) {
      const r = raw as unknown as { chat: string; author: string | null; sent_at: string | null; text: string; kind: 'text' | 'voice' | 'preview' };
      if (r.kind === 'preview' && NOT_A_MESSAGE_RE.test(r.text)) continue;
      visit({
        chat: r.chat, text: r.text, ...(r.author ? { author: r.author } : {}), ...(r.sent_at !== null ? { sentAt: r.sent_at } : {}),
        ...(r.kind === 'text' ? {} : { [r.kind]: true as const }),
      });
    }
  }

  chatsNamed(name: string): string[] {
    return (this.stmt('SELECT name FROM chats WHERE name_norm = ? ORDER BY id').all(norm(name)) as { name: string }[]).map((r) => r.name);
  }

  quarantine(id: string, reason: QuarantineReason): QuarantineResult {
    return this.hidden.quarantine(id, reason);
  }

  eraseMessage(id: string): EraseResult {
    return this.hidden.erase(id);
  }

  restoreMessage(id: string): 'restored' | 'unblocked' {
    return this.hidden.restore(id);
  }

  hiddenState(id: string): HiddenState | null {
    return this.hidden.state(id);
  }

  quarantined(limit: number): { items: QuarantinedItem[]; total: number } {
    return this.hidden.list(limit);
  }

  messageToErase(id: string): SearchHit | null {
    const cols = 'm.id, c.name AS chat_name, m.from_me, m.author, m.date, m.time, m.text, m.media, m.quoted, m.edited, m.forwarded, m.truncated, m.unsupported, m.first_read_at, ';
    const row = (this.stmt(
      'SELECT ' + cols + 't.text AS transcript_text, t.language AS transcript_language, t.model AS transcript_model FROM messages m' +
        ' JOIN chats c ON c.id = m.chat_id LEFT JOIN transcripts t ON t.message_id = m.id WHERE m.id = ?',
    ).get(id) ?? this.stmt(
      'SELECT ' + cols + 'm.transcript_text, m.transcript_language, m.transcript_model FROM quarantined_messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ?',
    ).get(id)) as unknown as MessageRow | undefined;
    return row ? toHit(row) : null;
  }

  maskHidden(result: ReadMessagesResult): ReadMessagesResult {
    const chat = this.stmt('SELECT id FROM chats WHERE name = ?').get(this.storedName(result.chat, 'chats')) as { id: number } | undefined;
    return this.hidden.mask(chat?.id ?? null, result);
  }

  maskChatList(result: ListChatsResult): ListChatsResult {
    return this.hidden.maskList(result, (name) => this.storedName(name, 'chats'), this.now());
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
    db.function('zap_norm', { deterministic: true }, (s) => (typeof s === 'string' ? norm(s) : null));
    chmodIfExists(path + '-wal');
    chmodIfExists(path + '-shm');
  } catch (err) {
    db.close();
    throw err;
  }
  return new SqliteMessageStore(db, options.now ?? (() => new Date()));
}

const userVersion = (db: DatabaseSync): number => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

/**
 * Sobe o esquema um passo de cada vez (0→1, 1→2...), cada passo na sua transação, que também grava o user_version daquele passo:
 * uma falha desfaz só o passo em que estava. A versão é relida dentro de cada transação (outro processo do MCP pode ter migrado antes).
 */
function migrate(db: DatabaseSync): void {
  const first = userVersion(db);
  if (first > SCHEMA_VERSION) throw new StoreError('DB_VERSION_NEWER');
  if (first === SCHEMA_VERSION) return;
  for (;;) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const version = userVersion(db);
      if (version > SCHEMA_VERSION) throw new StoreError('DB_VERSION_NEWER');
      if (version === SCHEMA_VERSION) {
        db.exec('COMMIT');
        return;
      }
      if (version === 0) {
        // Versão 0 com tabelas: não é um banco nosso (ZAP_DB_PATH apontando para outro SQLite); não mexe nele.
        const tables = (db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get() as { n: number }).n;
        if (tables > 0) throw new StoreError('DB_NOT_ZAP');
      }
      db.exec(MIGRATIONS[version]!);
      db.exec('PRAGMA user_version = ' + (version + 1));
      db.exec('COMMIT');
    } catch (err) {
      rollbackQuietly(db);
      throw err;
    }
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
