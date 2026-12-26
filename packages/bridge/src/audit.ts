import { appendFileSync, chmodSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_NAME_MAX, FOLLOW_STOPS, KNOWN_METHODS, LIST_CHATS_STOPS, READ_MESSAGES_STOPS, WAIT_STOPS, maskPhoneLike } from '@zap/shared';
import type { RpcResponse } from '@zap/shared';

/**
 * Log de auditoria da bridge (sessão 2.2): uma linha JSON por pedido /rpc autenticado, escrita quando o pedido termina, em
 * <configDir>/audit.log (fora do repositório; modo 600). Só entram os campos de uma lista fechada (AuditEntry): nunca o texto
 * de rascunhos, mensagens, prévias, autores, citações, ids de mensagem (têm telefones), mensagens de erro, o token nem os
 * parâmetros em geral (como o bilhete de um envio aprovado). O nome da conversa entra: o arquivo é do próprio usuário, na máquina dele.
 * Telefones não entram (sessão 4.3): um valor com forma de telefone (o número de um lookup_number, de um open_number ou de uma conversa
 * com número não salvo, onde o título é o próprio número) sai como "[número]" (maskPhoneLike); nem o perfil que o WhatsApp mostra.
 * save_contact (sessão 4.4): a conversa sai só de params.chat (mascarada como as outras), nunca de params.name nem do resultado (o
 * name do resultado é o nome com que o contato foi salvo); o número e o nome do contato nunca entram.
 */
export const AUDIT_FILE = 'audit.log';
/** Antes de uma escrita que passaria disto, audit.log vira audit.log.1 (substituindo o .1 antigo). */
export const AUDIT_MAX_BYTES = 5 * 1024 * 1024;

export function auditLogPath(configDir: string): string {
  return join(configDir, AUDIT_FILE);
}

export type AuditFlow = 'start' | 'continuation';

/** Uma linha do log. Nada fora destes campos é escrito. */
export interface AuditEntry {
  /** Hora do começo do pedido (ISO). */
  t: string;
  /** X-Zap-Tool, quando veio e é válido. */
  tool?: string;
  /** X-Zap-Call, quando veio e é válido. */
  call?: string;
  /** Nome do método, se for conhecido; senão 'desconhecido'. */
  method: string;
  /** Sessão 4.21: um passo de um envio que saiu sem o clique do usuário, pelo nível que ele deu à conversa. */
  automatic?: true;
  /** Como o limite de ritmo tratou o pedido (só para métodos contados que chegaram a ele). */
  flow?: AuditFlow;
  /** A conversa: params.name, params.chat ou params.number; sem eles, o name ou chat do resultado. Cortado em CHAT_NAME_MAX; telefone vira "[número]". */
  chat?: string;
  /** params.index, se veio. */
  index?: number;
  /** 'ok' ou o código do erro (nunca a mensagem). */
  result: string;
  /** Duração em ms. */
  ms: number;
  /** Só as chaves de OUTCOME_* do resultado, com o tipo certo. */
  outcome?: Record<string, boolean | number | string>;
}

/** Um código de erro como os do ErrorCode; outra coisa vira 'desconhecido' (o código vem da extensão). */
const ERROR_CODE_PATTERN = /^[A-Z_]{1,64}$/;
const OUTCOME_BOOLEANS = [
  'opened', 'wasUnread', 'alreadyUnread', 'alreadyRead', 'markedUnread', 'read', 'verified', 'cancelled', 'cleared', 'alreadyQuoted',
  'tabHidden', 'notAtBottom', 'confirmed', 'windowUnfocused', 'sent', 'saved', 'synced',
] as const;
const OUTCOME_NUMBERS = ['typed', 'lines', 'unreadBelow'] as const;
const KNOWN_STOPS: ReadonlySet<string> = new Set<string>([...LIST_CHATS_STOPS, ...READ_MESSAGES_STOPS, ...WAIT_STOPS, ...FOLLOW_STOPS]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nameOf = (o: Record<string, unknown>): string | undefined =>
  typeof o.name === 'string' && o.name.length > 0 ? o.name
    : typeof o.chat === 'string' && o.chat.length > 0 ? o.chat
    : typeof o.number === 'string' && o.number.length > 0 ? o.number
    : undefined;

/** O que o resultado diz sobre o efeito do pedido, só pela lista fechada (nunca conteúdo). */
export function auditOutcome(result: unknown): Record<string, boolean | number | string> | undefined {
  if (!isRecord(result)) return undefined;
  const out: Record<string, boolean | number | string> = {};
  for (const k of OUTCOME_BOOLEANS) if (typeof result[k] === 'boolean') out[k] = result[k];
  for (const k of OUTCOME_NUMBERS) {
    const v = result[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  if (typeof result.stop === 'string' && KNOWN_STOPS.has(result.stop)) out.stop = result.stop;
  if (Array.isArray(result.chats)) out.count = result.chats.length;
  else if (Array.isArray(result.messages)) out.count = result.messages.length;
  // Só se há citação, nunca o conteúdo dela.
  if ('quoting' in result) out.quoting = isRecord(result.quoting);
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface AuditInput {
  startedAt: number;
  endedAt: number;
  tool?: string | undefined;
  call?: string | undefined;
  /** O método como veio no corpo (undefined se o corpo não chegou a ser lido). */
  method?: string | undefined;
  flow?: AuditFlow | undefined;
  automatic?: true | undefined;
  params?: unknown;
  response: RpcResponse;
}

/** Monta a linha só com os campos permitidos. */
export function buildAuditEntry(i: AuditInput): AuditEntry {
  const params = isRecord(i.params) ? i.params : undefined;
  const result = i.response.ok ? i.response.result : undefined;
  // save_contact: só a conversa dos params (o nome do contato, em params.name de um pedido forjado ou no name do resultado, nunca).
  const chat = i.method === 'save_contact'
    ? (typeof params?.chat === 'string' && params.chat.length > 0 ? params.chat : undefined)
    : (params && nameOf(params)) ?? (isRecord(result) ? nameOf(result) : undefined);
  const index = params?.index;
  const outcome = i.response.ok ? auditOutcome(result) : undefined;
  return {
    t: new Date(i.startedAt).toISOString(),
    ...(i.tool === undefined ? {} : { tool: i.tool }),
    ...(i.call === undefined ? {} : { call: i.call }),
    method: i.method !== undefined && KNOWN_METHODS.has(i.method) ? i.method : 'desconhecido',
    ...(i.automatic === true ? { automatic: true as const } : {}),
    ...(i.flow === undefined ? {} : { flow: i.flow }),
    ...(chat === undefined ? {} : { chat: maskPhoneLike(chat).slice(0, CHAT_NAME_MAX) }),
    ...(typeof index === 'number' && Number.isSafeInteger(index) ? { index } : {}),
    result: i.response.ok ? 'ok' : ERROR_CODE_PATTERN.test(i.response.error.code) ? i.response.error.code : 'desconhecido',
    ms: Math.max(0, Math.round(i.endedAt - i.startedAt)),
    ...(outcome ? { outcome } : {}),
  };
}

/**
 * Escreve as linhas (append síncrono). Uma falha nunca quebra nem atrasa o pedido: é engolida e avisada ao logger da bridge uma
 * vez por tipo (operação e código do erro), sem conteúdo.
 */
export class AuditLog {
  private readonly reported = new Set<string>();
  private modeChecked = false;

  constructor(
    readonly path: string,
    private readonly maxBytes: number = AUDIT_MAX_BYTES,
    private readonly logger: (msg: string) => void = () => {},
  ) {}

  private report(op: string, err: unknown): void {
    const code = typeof (err as NodeJS.ErrnoException)?.code === 'string' ? (err as NodeJS.ErrnoException).code : 'erro';
    const key = op + ':' + code;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    this.logger('log de auditoria: falha ' + op + ' (' + code + '); os pedidos continuam');
  }

  append(entry: AuditEntry): void {
    const line = JSON.stringify(entry) + '\n';
    let size = 0;
    try {
      size = statSync(this.path).size;
    } catch {
      // Ainda não existe: será criado com modo 600.
      this.modeChecked = false;
    }
    if (size > 0 && size + Buffer.byteLength(line) > this.maxBytes) {
      try {
        renameSync(this.path, this.path + '.1');
        this.modeChecked = false;
      } catch (err) {
        this.report('na rotação', err);
      }
    }
    try {
      appendFileSync(this.path, line, { mode: 0o600 });
      if (!this.modeChecked) {
        chmodSync(this.path, 0o600);
        this.modeChecked = true;
      }
    } catch (err) {
      this.report('na escrita', err);
    }
  }

  /** Monta e escreve a linha; nunca lança. */
  record(input: AuditInput): void {
    try {
      this.append(buildAuditEntry(input));
    } catch (err) {
      this.report('ao montar a linha', err);
    }
  }
}
