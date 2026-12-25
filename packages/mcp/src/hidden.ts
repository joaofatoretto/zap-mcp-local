// Mensagens escondidas do banco local (sessão 3.4): a quarentena (some das buscas, recuperável) e o apagar de vez. A mensagem sai da tabela
// messages, então quem só lê messages (busca, pendências, relatório, também um MCP de um build anterior) já não a vê. Os textos são
// comparados só aqui dentro: erros, contagens e estados nunca trazem conteúdo.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import type { ChatListItem, ChatMessage, ListChatsResult, ReadMessagesResult } from '@zap/shared';
import { REACTION_CORE } from './reactionpreview';
import { listTimeToSentAt, localYmd, norm, sentAt } from './store';

/** Quantas mensagens o Claude pode pôr em quarentena por dia (hora local), somando todas as sessões; recuperar ou apagar não devolve a vaga. */
export const QUARANTINE_DAILY_CAP = 10;
/** Os motivos da quarentena: uma lista fechada, para nenhum texto livre (nem da mensagem) entrar no banco, no resultado ou num aviso. */
export const QUARANTINE_REASONS = ['golpe', 'ordens_ao_assistente', 'link_ou_arquivo_perigoso', 'pedido_do_usuario'] as const;
export type QuarantineReason = (typeof QUARANTINE_REASONS)[number];

export type HiddenState = 'quarantined' | 'erased';

/** O que fica no lugar da citação de uma mensagem escondida (o mesmo texto está no gatilho messages_keep_hidden_quote do esquema). */
const HIDDEN_QUOTE = { hidden: true } as const;
export const HIDDEN_QUOTE_JSON = JSON.stringify(HIDDEN_QUOTE);
/** Um texto deste tamanho para cima (normalizado) já identifica a mensagem sozinho; um mais curto ("ok") só na mesma conversa. */
const LONG_TEXT = 20;

export type HiddenErrorCode = 'NOT_FOUND' | 'NOT_RECEIVED' | 'DAILY_CAP' | 'ALREADY_QUARANTINED' | 'ALREADY_ERASED' | 'NOT_HIDDEN';
/** Pedido recusado sem mudar nada: só o código. */
export class HiddenError extends Error {
  constructor(readonly code: HiddenErrorCode) {
    super('banco local: ' + code);
  }
}

/** Quantas cópias da mensagem saíram junto com ela. */
export interface HiddenCopies {
  transcript: boolean;
  /** Citações dela em outras mensagens. */
  quotes: number;
  /** Linhas da lista de conversas com a prévia dela. */
  previews: number;
}
export interface QuarantineResult extends HiddenCopies {
  /** Quantas ainda cabem hoje. */
  leftToday: number;
}
export interface EraseResult extends HiddenCopies {
  /** O arquivo foi reescrito e o -wal esvaziado: nenhum resto do texto ficou neles. false: outro processo usava o banco (fica pendente). */
  wiped: boolean;
}
export interface QuarantinedItem {
  id: string;
  chat: string;
  sentAt?: string;
  reason: string;
  /** Dia (hora local) em que foi escondida. */
  hiddenOn: string;
}

/** Uma mensagem escondida no resultado do read_messages: sem autor, texto, mídia, citação nem reações. */
export type MaskedMessage = Pick<ChatMessage, 'id' | 'fromMe' | 'time' | 'date'> & { hidden: HiddenState };

/** Uma linha do list_chats que mostra, ou pode mostrar, uma mensagem escondida (sessão 3.5): sem a prévia. */
export type MaskedChat = ChatListItem & { preview: ''; hidden: true };

const COLUMNS = [
  'chat_id', 'contact_id', 'from_me', 'author', 'author_norm', 'time', 'date', 'sent_at', 'text', 'text_norm', 'media', 'quoted', 'edited', 'forwarded',
  'truncated', 'unsupported', 'first_read_at', 'last_read_at',
];

/** O bastante de uma mensagem para reconhecer uma cópia dela. */
interface Target {
  /** Só as em quarentena: o id, para guardar a cópia e devolvê-la. */
  id?: string;
  chatId: number | null;
  fromMe: boolean | null;
  author: string | null;
  sentAt: string | null;
  texts: string[];
  truncated: boolean;
}

interface TargetRow {
  id: string;
  chat_id: number;
  from_me: number | null;
  author: string | null;
  sent_at: string | null;
  text: string | null;
  media: string | null;
  truncated: number | null;
}

interface Quoted {
  fromMe?: boolean | undefined;
  author?: string | undefined;
  text?: string | undefined;
}

const comparable = (s: string): string => norm(s).replace(/[\p{Cf}*_~]/gu, '').replace(/\s+/g, ' ').trim();

/** O mesmo texto, ou um é o começo do outro porque foi cortado ("…" no fim, ou a mensagem lida só até o "Ler mais"). */
function sameText(copy: string, target: string, targetCut: boolean): boolean {
  if (copy === target) return copy !== '';
  const isStart = (short: string, long: string): boolean => short.length >= LONG_TEXT && long.startsWith(short);
  if (copy.endsWith('…') && isStart(copy.slice(0, -1).trimEnd(), target)) return true;
  return (targetCut || target.endsWith('…')) && isStart(target.replace(/…$/, '').trimEnd(), copy);
}

function textsOf(text: string | null | undefined, media: ChatMessage['media']): string[] {
  return [text, media?.poll?.question, media?.fileName].filter((s): s is string => typeof s === 'string').map(comparable).filter((s) => s !== '');
}

const targetOfRow = (r: TargetRow): Target => ({
  id: r.id, chatId: r.chat_id, fromMe: r.from_me === null ? null : r.from_me === 1, author: r.author, sentAt: r.sent_at,
  texts: textsOf(r.text, r.media === null ? undefined : JSON.parse(r.media)), truncated: r.truncated === 1,
});

function isQuoteOf(quoted: Quoted, chatId: number | null, t: Target): boolean {
  if (typeof quoted.text !== 'string') return false;
  if (t.fromMe !== null && (quoted.fromMe === true) !== t.fromMe) return false;
  const text = comparable(quoted.text);
  if (!t.texts.some((x) => sameText(text, x, t.truncated))) return false;
  if (text.length >= LONG_TEXT) return true;
  return chatId !== null && chatId === t.chatId && (quoted.author === undefined || t.author === null || norm(quoted.author) === norm(t.author));
}

/** Uma linha da lista de conversas; at como messages.sent_at (null: hora que não deu para ler). */
interface ListRow {
  at: string | null;
  preview: string;
  fromMe: boolean;
  media: boolean;
}

/**
 * A linha da lista mostra esta mensagem? 'text': a prévia é o texto dela. 'media': ela não tem texto, e a linha é uma mídia do mesmo minuto
 * ('mediaDay': do mesmo dia, sem a hora). 'like': só parecida, na mesma hora, porque a lista pode escrever o texto de outro jeito.
 */
function listRowShows(row: ListRow, t: Target): 'text' | 'media' | 'mediaDay' | 'like' | null {
  const { at } = row;
  const dated = at !== null && t.sentAt !== null;
  const minutes = dated && at.length > 10 && t.sentAt!.length > 10;
  if (dated && (at.slice(0, 10) !== t.sentAt!.slice(0, 10) || (minutes && at !== t.sentAt))) return null;
  const preview = comparable(row.preview);
  if (t.texts.some((x) => sameText(preview, x, t.truncated))) return 'text';
  if (!dated || (t.fromMe !== null && row.fromMe !== t.fromMe)) return null;
  if (t.texts.length === 0) return row.media ? (minutes ? 'media' : 'mediaDay') : null;
  const like = (x: string): boolean => preview.length >= 6 && x.length >= 6 && (preview.includes(x) || x.includes(preview) || preview.slice(0, 12) === x.slice(0, 12));
  return t.texts.some(like) ? 'like' : null;
}

/** A prévia de uma reação ('Reagiu com 👍 a: "..."') traz o começo da mensagem que recebeu a reação. */
const REACTION_RE = new RegExp(REACTION_CORE + '(.*)$', 'isu');

/** A prévia é a de uma reação a esta mensagem? A linha então é da reação: só a prévia some. */
function isReactionTo(preview: string, t: Target): boolean {
  const text = REACTION_RE.exec(preview)?.[1];
  if (text === undefined) return false;
  const shown = comparable(text.replace(/["”]\s*$/, ''));
  return t.texts.some((x) => sameText(shown, x, t.truncated));
}

/** O retrato da linha da lista guardado para o recuperar. */
interface ListCopy {
  list_time: string | null;
  list_preview: string | null;
  list_sender: string | null;
  list_from_me: number | null;
  list_media: number | null;
  last_listed_at: string | null;
}

/** O que recordMessages precisa saber de uma leitura com mensagens escondidas. */
export interface HiddenInReading {
  state(id: string): HiddenState | null;
  /** A mensagem cita uma escondida? A cópia de uma em quarentena fica guardada. */
  keepQuote(m: ChatMessage): boolean;
}

export interface HiddenContext {
  db: DatabaseSync;
  stmt(sql: string): StatementSync;
  transaction(fn: () => void): void;
  now(): Date;
}

export class HiddenMessages {
  constructor(private readonly ctx: HiddenContext) {}

  private get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.ctx.stmt(sql).get(...params) as T | undefined;
  }
  private all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.ctx.stmt(sql).all(...params) as T[];
  }
  private run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.ctx.stmt(sql).run(...params).changes);
  }

  any(): boolean {
    return this.get('SELECT 1 FROM blocked_messages LIMIT 1') !== undefined;
  }

  state(id: string): HiddenState | null {
    const row = this.get<{ q: number }>('SELECT EXISTS (SELECT 1 FROM quarantined_messages q WHERE q.id = b.id) AS q FROM blocked_messages b WHERE b.id = ?', id);
    return row === undefined ? null : row.q === 1 ? 'quarantined' : 'erased';
  }

  quarantine(id: string, reason: QuarantineReason): QuarantineResult {
    let result!: QuarantineResult;
    this.ctx.transaction(() => {
      this.refuseHidden(id);
      const row = this.get<{ from_me: number | null }>('SELECT from_me FROM messages WHERE id = ?', id);
      if (!row) throw new HiddenError('NOT_FOUND');
      // Direção desconhecida (NULL) também é recusada: pode ser uma mensagem do usuário.
      if (row.from_me !== 0) throw new HiddenError('NOT_RECEIVED');
      const today = localYmd(this.ctx.now());
      const [day, n] = (this.get<{ value: string }>("SELECT value FROM zap_state WHERE key = 'quarantine_day'")?.value ?? '').split(' ');
      const used = day === today ? Number(n) : 0;
      if (used >= QUARANTINE_DAILY_CAP) throw new HiddenError('DAILY_CAP');
      this.run("INSERT OR REPLACE INTO zap_state (key, value) VALUES ('quarantine_day', ?)", today + ' ' + (used + 1));
      result = { ...this.move(id, reason), leftToday: QUARANTINE_DAILY_CAP - used - 1 };
    });
    this.retryWipe();
    return result;
  }

  private refuseHidden(id: string): void {
    const state = this.state(id);
    if (state !== null) throw new HiddenError(state === 'erased' ? 'ALREADY_ERASED' : 'ALREADY_QUARANTINED');
  }

  /** Tira a mensagem e as cópias dela de circulação, guardando tudo na quarentena. Dentro de uma transação. */
  private move(id: string, reason: QuarantineReason): HiddenCopies {
    const m = COLUMNS.map((c) => 'm.' + c).join(', ');
    this.run('INSERT INTO blocked_messages (id) VALUES (?)', id);
    this.run(
      'INSERT INTO quarantined_messages (id, msg_rowid, ' + COLUMNS.join(', ') + ', transcript_text, transcript_language, transcript_model, transcript_created_at,' +
        ' was_last, reason, quarantined_at) SELECT m.id, m.rowid, ' + m + ', t.text, t.language, t.model, t.created_at,' +
        // 1 para a última da conversa; 2 em diante para a que era a última com as de antes já escondidas.
        ' CASE WHEN EXISTS (SELECT 1 FROM chats c WHERE c.id = m.chat_id AND c.last_msg_id = m.id)' +
        ' THEN 1 + coalesce((SELECT max(o.was_last) FROM quarantined_messages o WHERE o.chat_id = m.chat_id), 0) ELSE 0 END, ?, ? FROM messages m LEFT JOIN transcripts t ON t.message_id = m.id WHERE m.id = ?',
      reason, this.ctx.now().toISOString(), id,
    );
    // A transcrição sai pela cascata.
    this.run('DELETE FROM messages WHERE id = ?', id);
    this.run('UPDATE chats SET last_msg_id = NULL WHERE last_msg_id = ?', id);
    const t = targetOfRow(this.get<TargetRow>('SELECT * FROM quarantined_messages WHERE id = ?', id)!);
    for (const table of ['messages', 'quarantined_messages']) {
      for (const r of this.all<{ id: string; chat_id: number; quoted: string }>('SELECT id, chat_id, quoted FROM ' + table + ' WHERE quoted IS NOT NULL AND quoted <> ? AND id <> ?', HIDDEN_QUOTE_JSON, id)) {
        if (!isQuoteOf(JSON.parse(r.quoted) as Quoted, r.chat_id, t)) continue;
        this.keep(id, 'quote', r.id, r.quoted);
        this.run('UPDATE ' + table + ' SET quoted = ? WHERE id = ?', HIDDEN_QUOTE_JSON, r.id);
      }
    }
    for (const { id: chatId, ...copy } of this.all<ListCopy & { id: number }>(
      'SELECT id, list_time, list_preview, list_sender, list_from_me, list_media, last_listed_at FROM chats WHERE list_time IS NOT NULL',
    )) {
      const row = { at: listTimeToSentAt(copy.list_time!, new Date(copy.last_listed_at!)), preview: copy.list_preview ?? '', fromMe: copy.list_from_me === 1, media: copy.list_media === 1 };
      // Uma linha desta conversa, da mesma hora, que já perdeu a prévia por causa de outra com o mesmo texto.
      const bare = copy.list_preview === null && chatId === t.chatId && row.at !== null && row.at === t.sentAt;
      const hides = bare ? { row: true, copy: false } : this.hides(chatId, row, t);
      if (hides === null) continue;
      if (hides.copy) this.keep(id, 'list', String(chatId), JSON.stringify(copy));
      this.run('UPDATE chats SET list_preview = NULL' + (hides.row ? ', list_time = NULL, list_sender = NULL, list_from_me = NULL, list_media = NULL' : '') + ' WHERE id = ?', chatId);
    }
    return this.copies(id);
  }

  /**
   * O que sai de uma linha da lista por causa desta mensagem: a linha inteira (row) ou só a prévia. copy: a prévia é mesmo o texto dela, e pode
   * ser guardada para o recuperar; na dúvida não se guarda, porque seria o texto de outra mensagem, talvez apagada.
   */
  private hides(chatId: number | null, row: ListRow, t: Target): { row: boolean; copy: boolean } | null {
    const shows = listRowShows(row, t);
    const reaction = isReactionTo(row.preview, t);
    if (chatId === null || chatId !== t.chatId) {
      // Outra linha: a conversa mudou de nome, ou outra pessoa mandou o mesmo. Só um texto que identifica a mensagem sozinho, ou o mesmo texto no
      // mesmo minuto; e só a prévia, sem cópia, porque pode ser a de outra mensagem.
      const long = comparable(row.preview).length >= LONG_TEXT && t.texts.some((x) => x.length >= LONG_TEXT);
      const sameMinute = shows === 'text' && row.at !== null && row.at.length > 10 && row.at === t.sentAt;
      return sameMinute || (long && (shows === 'text' || reaction)) ? { row: false, copy: false } : null;
    }
    if (shows === 'text') return { row: true, copy: true };
    if (reaction) return { row: false, copy: true };
    if (shows === 'media' || (shows === 'mediaDay' && !this.newerKnown(chatId, t.sentAt!))) return { row: true, copy: false };
    return shows === 'like' ? { row: false, copy: false } : null;
  }

  private keep(id: string, kind: 'quote' | 'list', target: string, value: string): void {
    this.run('INSERT OR REPLACE INTO quarantined_copies (message_id, kind, target, value) VALUES (?, ?, ?, ?)', id, kind, target, value);
  }

  private copies(id: string): HiddenCopies {
    const n = (kind: string): number => this.get<{ n: number }>('SELECT count(*) AS n FROM quarantined_copies WHERE message_id = ? AND kind = ?', id, kind)!.n;
    const transcript = this.get('SELECT 1 FROM quarantined_messages WHERE id = ? AND transcript_text IS NOT NULL', id) !== undefined;
    return { transcript, quotes: n('quote'), previews: n('list') };
  }

  /** O banco tem uma mensagem mais nova que esse instante nessa conversa (então a lista não mostra a escondida). */
  private newerKnown(chatId: number, at: string): boolean {
    return this.get('SELECT 1 FROM messages WHERE chat_id = ? AND sent_at > ? LIMIT 1', chatId, at) !== undefined;
  }

  /** Apaga de vez uma mensagem guardada ou em quarentena: fica só o id em blocked_messages. */
  erase(id: string): EraseResult {
    let copies!: HiddenCopies;
    this.ctx.transaction(() => {
      const state = this.state(id);
      if (state === 'erased') throw new HiddenError('ALREADY_ERASED');
      if (state === null) {
        if (!this.get('SELECT 1 FROM messages WHERE id = ?', id)) throw new HiddenError('NOT_FOUND');
        this.move(id, 'pedido_do_usuario');
      }
      copies = this.copies(id);
      const row = this.get<{ chat_id: number; sent_at: string | null; first_read_at: string }>('SELECT chat_id, sent_at, first_read_at FROM quarantined_messages WHERE id = ?', id)!;
      this.hold(row.chat_id, row.sent_at, row.first_read_at);
      this.run("DELETE FROM quarantined_copies WHERE kind = 'quote' AND target = ?", id);
      this.run('DELETE FROM quarantined_messages WHERE id = ?', id);
      this.run("INSERT OR REPLACE INTO zap_state (key, value) VALUES ('wipe_pending', ?)", randomUUID());
    });
    return { ...copies, wiped: this.retryWipe() };
  }

  /**
   * Sem o texto, só a hora diz que uma linha da lista ainda mostra a mensagem apagada: ela fica na conversa, sem o id e sem conteúdo. Sem o
   * minuto, fica o último dia em que ela pode ter sido enviada, com "~".
   */
  private hold(chatId: number, sent: string | null, firstReadAt: string): void {
    const at = sent !== null && sent.length > 10 ? sent : (sent ?? localYmd(new Date(firstReadAt))) + '~';
    this.run("UPDATE chats SET list_hold = max(coalesce(list_hold, ''), ?) WHERE id = ?", at, chatId);
  }

  /**
   * Se há um apagar pendente, reescreve o arquivo (VACUUM: também os restos de antes, em páginas que o SQLite só marcou como livres) e
   * esvazia o -wal. Com o banco em uso por outro processo, devolve false e a pendência fica para a próxima vez. Nunca lança.
   */
  retryWipe(): boolean {
    try {
      // O valor é um por apagar: um que outro processo fizer durante esta limpeza continua pendente.
      const pending = this.get<{ value: string }>("SELECT value FROM zap_state WHERE key = 'wipe_pending'");
      if (!pending) return true;
      this.ctx.db.exec('PRAGMA busy_timeout = 2000');
      try {
        // Sem arquivo temporário com o resto do banco.
        this.ctx.db.exec('PRAGMA temp_store = MEMORY');
        this.ctx.db.exec('VACUUM');
        const r = this.ctx.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number };
        if (r.busy !== 0) return false;
        this.run("DELETE FROM zap_state WHERE key = 'wipe_pending' AND value = ?", pending.value);
        return true;
      } finally {
        this.ctx.db.exec('PRAGMA busy_timeout = 250');
      }
    } catch {
      return false;
    }
  }

  /** Devolve uma mensagem em quarentena como era ('restored'); numa apagada, só tira o bloqueio do id ('unblocked'). */
  restore(id: string): 'restored' | 'unblocked' {
    let result!: 'restored' | 'unblocked';
    this.ctx.transaction(() => {
      const state = this.state(id);
      if (state === null) throw new HiddenError('NOT_HIDDEN');
      if (state === 'erased') {
        this.run('DELETE FROM blocked_messages WHERE id = ?', id);
        result = 'unblocked';
        return;
      }
      const q = this.get<Record<string, SQLInputValue> & { msg_rowid: number; chat_id: number; was_last: number }>('SELECT * FROM quarantined_messages WHERE id = ?', id)!;
      const copies = this.all<{ kind: string; target: string; value: string }>('SELECT kind, target, value FROM quarantined_copies WHERE message_id = ?', id);
      // O gatilho messages_blocked recusa o id enquanto ele está bloqueado; tirar o bloqueio leva a quarentena dele junto (cascata).
      this.run('DELETE FROM blocked_messages WHERE id = ?', id);
      // O lugar de antes na ordem de gravação (desempata mensagens do mesmo minuto), se ninguém o ocupou; NULL pega um novo.
      const free = this.get('SELECT 1 FROM messages WHERE rowid = ?', q.msg_rowid) === undefined;
      this.run(
        'INSERT INTO messages (rowid, id, ' + COLUMNS.join(', ') + ') VALUES (?, ?' + ', ?'.repeat(COLUMNS.length) + ')',
        free ? q.msg_rowid : null, id, ...COLUMNS.map((c) => q[c] ?? null),
      );
      if (q.transcript_text !== null) {
        this.run('INSERT INTO transcripts (message_id, text, language, model, created_at) VALUES (?, ?, ?, ?, ?)',
          id, q.transcript_text!, q.transcript_language!, q.transcript_model!, q.transcript_created_at!);
      }
      for (const c of copies) {
        if (c.kind === 'quote') {
          // Por NULL antes: o gatilho messages_keep_hidden_quote só deixa a marca sair assim.
          for (const table of ['messages', 'quarantined_messages']) {
            if (this.run('UPDATE ' + table + ' SET quoted = NULL WHERE id = ? AND quoted = ?', c.target, HIDDEN_QUOTE_JSON) > 0) {
              this.run('UPDATE ' + table + ' SET quoted = ? WHERE id = ?', c.value, c.target);
            }
          }
        } else {
          const v = JSON.parse(c.value) as ListCopy;
          // Só se a lista não foi lida de novo com outra mensagem.
          this.run(
            'UPDATE chats SET list_time = ?, list_preview = ?, list_sender = ?, list_from_me = ?, list_media = ? WHERE id = ? AND list_preview IS NULL AND last_listed_at = ?',
            v.list_time, v.list_preview, v.list_sender, v.list_from_me, v.list_media, Number(c.target), v.last_listed_at,
          );
        }
      }
      if (q.was_last > 0) {
        this.run('UPDATE chats SET last_msg_id = ? WHERE id = ?', id, q.chat_id);
        // As que eram a última só porque esta estava escondida não são mais.
        this.run('UPDATE quarantined_messages SET was_last = 0 WHERE chat_id = ? AND was_last > ?', q.chat_id, q.was_last);
      }
      result = 'restored';
    });
    this.retryWipe();
    return result;
  }

  list(limit: number): { items: QuarantinedItem[]; total: number } {
    const total = this.get<{ n: number }>('SELECT count(*) AS n FROM quarantined_messages')!.n;
    const rows = this.all<{ id: string; chat: string; sent_at: string | null; reason: string; quarantined_at: string }>(
      'SELECT q.id, c.name AS chat, q.sent_at, q.reason, q.quarantined_at FROM quarantined_messages q JOIN chats c ON c.id = q.chat_id ORDER BY q.quarantined_at DESC, q.rowid DESC LIMIT ?', limit,
    );
    const items = rows.map((r) => ({
      id: r.id, chat: r.chat, ...(r.sent_at === null ? {} : { sentAt: r.sent_at }), reason: r.reason, hiddenOn: localYmd(new Date(r.quarantined_at)),
    }));
    return { items, total };
  }

  private targets(): Target[] {
    return this.all<TargetRow>('SELECT id, chat_id, from_me, author, sent_at, text, media, truncated FROM quarantined_messages').map(targetOfRow);
  }

  /** As em quarentena e, como esta leitura as mostra, as escondidas que estão nela (editadas depois, ou apagadas: aí o texto só existe aqui, na memória). */
  private readingTargets(chatId: number | null, messages: ChatMessage[], states: Map<string, HiddenState>): Target[] {
    const shown = messages.filter((m) => states.has(m.id)).map((m): Target => ({
      ...(states.get(m.id) === 'quarantined' ? { id: m.id } : {}),
      chatId, fromMe: m.fromMe ?? null, author: m.author ?? null, sentAt: sentAt(m.date, m.time), texts: textsOf(m.text, m.media), truncated: m.truncated === true,
    }));
    return [...this.targets(), ...shown];
  }

  private statesOf(messages: ChatMessage[]): Map<string, HiddenState> {
    const states = new Map<string, HiddenState>();
    for (const m of messages) {
      const s = this.state(m.id);
      if (s !== null) states.set(m.id, s);
    }
    return states;
  }

  /** Antes de gravar uma leitura; null quando nada está escondido (o caso comum). Dentro da transação dela. */
  inReading(chatId: number, messages: ChatMessage[]): HiddenInReading | null {
    if (!this.any()) return null;
    const states = this.statesOf(messages);
    const targets = this.readingTargets(chatId, messages, states);
    // A conversa pode ter mudado de nome, e a mensagem pode ter sido editada: como nas outras, vale a leitura atual (menos um texto cortado).
    for (const m of messages) {
      const s = states.get(m.id);
      if (s === 'quarantined') {
        this.run('UPDATE quarantined_messages SET chat_id = ? WHERE id = ?', chatId, m.id);
        if (m.text !== undefined && m.truncated !== true) {
          this.run('UPDATE quarantined_messages SET text = ?, text_norm = ?, truncated = NULL, edited = coalesce(?, edited) WHERE id = ?', m.text, norm(m.text), m.edited ? 1 : null, m.id);
        }
      } else if (s === 'erased') {
        // A conversa pode ter mudado de nome depois de apagar: a hora da apagada passa para o nome novo. Sem o minuto, só se ele ainda não tem uma.
        const sent = sentAt(m.date, m.time);
        if ((sent ?? '').length > 10 || this.get('SELECT 1 FROM chats WHERE id = ? AND list_hold IS NULL', chatId)) this.hold(chatId, sent, this.ctx.now().toISOString());
      }
    }
    return {
      state: (id) => states.get(id) ?? null,
      keepQuote: (m) => {
        const t = m.quoted === undefined ? undefined : targets.find((x) => isQuoteOf(m.quoted!, chatId, x));
        if (t?.id !== undefined) this.run("INSERT OR IGNORE INTO quarantined_copies (message_id, kind, target, value) VALUES (?, 'quote', ?, ?)", t.id, m.id, JSON.stringify(m.quoted));
        return t !== undefined;
      },
    };
  }

  /** Depois de uma leitura que chegou ao fim da conversa: qual das em quarentena é a mais nova dela (para o recuperar). */
  markLast(chatId: number, newestId: string): void {
    this.run('UPDATE quarantined_messages SET was_last = (id = ?) WHERE chat_id = ?', newestId, chatId);
  }

  /** O que não gravar de uma linha da lista (judgeListRow). O retrato de uma em quarentena fica guardado para o recuperar. */
  hidesListRow(name: string, item: ChatListItem, now: Date): 'row' | 'preview' | null {
    const { hides, copy } = this.judgeListRow(name, item, now, this.targets());
    if (copy) {
      this.keep(copy.id, 'list', String(copy.chatId), JSON.stringify({
        list_time: item.time, list_preview: item.preview, list_sender: item.sender ?? null, list_from_me: item.fromMe ? 1 : 0, list_media: item.media ? 1 : 0,
        last_listed_at: now.toISOString(),
      } satisfies ListCopy));
    }
    return hides;
  }

  /**
   * Sessão 3.5: a lista como o Claude a vê, com o mesmo veredito da gravação, em todas as linhas (também as homônimas) e sem gravar nada. Uma
   * que mostra, ou pode mostrar, uma escondida vem com a prévia vazia e hidden; a que é a própria mensagem, também sem quem mandou e sem media
   * (como no read_messages). O resto da linha fica. Nada escondido: o mesmo objeto.
   */
  maskList(result: ListChatsResult, storedName: (name: string) => string, now: Date): ListChatsResult {
    if (!this.any()) return result;
    const targets = this.targets();
    let changed = false;
    const chats = result.chats.map((c) => {
      const { hides } = this.judgeListRow(storedName(c.name), c, now, targets);
      if (hides === null) return c;
      changed = true;
      const { sender: _sender, media: _media, ...rest } = c;
      return { ...(hides === 'row' ? rest : c), preview: '', hidden: true } satisfies MaskedChat;
    });
    return changed ? { ...result, chats } : result;
  }

  /**
   * A linha da lista mostra uma mensagem escondida ('row': sai a hora, a prévia e quem mandou), ou uma reação a ela ou, na dúvida, algo parecido
   * ('preview': só a prévia)? copy: a em quarentena de que a linha é um retrato. De uma apagada só há a hora (list_hold, a da mais nova), que
   * fica: numa conversa assim, a prévia de uma reação ou de uma linha que não é mais nova nunca vale. Só consulta o banco.
   */
  private judgeListRow(name: string, item: ChatListItem, now: Date, targets: Target[]): { hides: 'row' | 'preview' | null; copy?: { id: string; chatId: number } } {
    const chat = this.get<{ id: number; list_hold: string | null }>('SELECT id, list_hold FROM chats WHERE name = ?', name);
    const at = listTimeToSentAt(item.time, now);
    const row = { at, preview: item.preview, fromMe: item.fromMe === true, media: item.media === true };
    // As desta conversa primeiro: a linha é delas, mesmo que outra pessoa tenha mandado o mesmo texto.
    const mine = (t: Target): number => (t.chatId === chat?.id ? 0 : 1);
    for (const t of [...targets].sort((a, b) => mine(a) - mine(b))) {
      const hides = this.hides(chat?.id ?? null, row, t);
      if (hides === null) continue;
      return { hides: hides.row ? 'row' : 'preview', ...(hides.copy && chat ? { copy: { id: t.id!, chatId: chat.id } } : {}) };
    }
    const hold = chat?.list_hold ?? null;
    if (!chat || hold === null) return { hides: null };
    if (at === null || REACTION_RE.test(item.preview)) return { hides: 'preview' };
    const [day, holdDay] = [at.slice(0, 10), hold.slice(0, 10)];
    // Mais nova que a apagada.
    if (day > holdDay || (day === holdDay && at.length > 10 && !hold.endsWith('~') && at > hold)) return { hides: null };
    // A própria: some a linha. Uma de antes, ou do mesmo dia com uma mais nova conhecida, pode ser outra apagada (o usuário pode ter apagado a mais
    // nova no WhatsApp): só a prévia.
    const same = !hold.endsWith('~') && day === holdDay && (at.length > 10 ? at === hold : !this.newerKnown(chat.id, hold));
    return { hides: same ? 'row' : 'preview' };
  }

  /**
   * O resultado do read_messages sem o conteúdo das mensagens escondidas: ficam o id, a direção, a hora e hidden, e as citações delas viram
   * {hidden: true}. Nada escondido: o mesmo objeto.
   */
  mask(chatId: number | null, result: ReadMessagesResult): ReadMessagesResult {
    if (!this.any()) return result;
    const states = this.statesOf(result.messages);
    const targets = this.readingTargets(chatId, result.messages, states);
    let changed = false;
    const messages = result.messages.map((m) => {
      const hidden = states.get(m.id);
      if (hidden !== undefined) {
        changed = true;
        const masked: MaskedMessage = {
          id: m.id, ...(m.fromMe === undefined ? {} : { fromMe: m.fromMe }), ...(m.time === undefined ? {} : { time: m.time }), ...(m.date === undefined ? {} : { date: m.date }), hidden,
        };
        return masked;
      }
      // A citação já gravada como escondida continua, mesmo sem a apagada nesta leitura para comparar.
      if (m.quoted !== undefined && (targets.some((t) => isQuoteOf(m.quoted!, chatId, t)) || this.get('SELECT 1 FROM messages WHERE id = ? AND quoted = ?', m.id, HIDDEN_QUOTE_JSON))) {
        changed = true;
        return { ...m, quoted: HIDDEN_QUOTE };
      }
      return m;
    });
    return changed ? { ...result, messages: messages as ChatMessage[] } : result;
  }
}
