import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import {
  AUTH_TIMEOUT_MS, QUEUE_KEEP_MS, CALL_END_PATH, CALL_ID_HEADER, CALL_ID_PATTERN, CLOSE_AUTH_FAILED, CLOSE_REPLACED, ErrorCode, IDLE_TIMEOUT_MS, KNOWN_METHODS, REQUEST_TIMEOUT_MS,
  REMARK_EXTRA_ATTEMPTS, REMARK_SETTLE_MS, SAVE_CONTACT_RPC_TIMEOUT_MS, TOOL_HEADER, TOOL_NAME_PATTERN, WAIT_PATH, WS_PATH, Method, muteParamsSchema, waitRequestSchema, draftPayloadSchema, parseExtensionMessage, retryAfterSeconds,
  rpcRequestSchema, runDraftFlow, runRemarkFlow, runSendFlow, sendTicketSchema,
} from '@zap/shared';
import type {
  AcceptRemark, BridgeMessage, CallEndResult, DraftFlowOutcome, DraftRpc, HealthResponse, RateLimits, RemarkOutcome, RemarkTiming, ResponseMessage, RpcResponse,
  SendFlowOutcome,
} from '@zap/shared';
import { IDENTITY_PATH, STOP_PATH, ensureToken, identityProof, isIdentityNonce, stopRequestSchema } from '@zap/shared/node';
import type { BridgeIdentity } from '@zap/shared/node';
import { WebSocket, WebSocketServer } from 'ws';
import { AuditLog, auditLogPath } from './audit';
import type { AuditFlow } from './audit';
import { Mutes } from './mutes';
import { BridgeRateLimiter } from './ratelimit';
import { loadRateState, saveRateState } from './ratestate';
import { WAIT_TIMING, Waits } from './waits';
import type { WaitTiming } from './waits';

export interface BridgeOptions {
  /** 0 = porta aleatória (testes). */
  port: number;
  configDir: string;
  extensionId: string;
  requestTimeoutMs?: number;
  /** Quanto a bridge espera um save_contact (padrão SAVE_CONTACT_RPC_TIMEOUT_MS, 45 s; os outros métodos esperam requestTimeoutMs). */
  saveContactTimeoutMs?: number;
  authTimeoutMs?: number;
  /** Conexão autenticada sem nenhuma mensagem por este tempo é derrubada. */
  idleTimeoutMs?: number;
  /** Nunca recebe conteúdo de mensagens, só eventos. */
  logger?: (msg: string) => void;
  /** Limite de ritmo (padrão 30 por minuto e 900 por hora; inteiros a partir de MIN_RATE_LIMIT). */
  rateLimit?: Partial<RateLimits>;
  /** Relógio do limite de ritmo e do log de auditoria (testes). */
  clock?: () => number;
  /** Arquivo do log de auditoria (padrão <configDir>/audit.log). */
  auditPath?: string;
  /** Tamanho em que o log de auditoria gira para audit.log.1 (padrão 5 MB). */
  auditMaxBytes?: number;
  /** Quanto a bridge guarda a fila selada do painel durante uma recarga da extensão (padrão QUEUE_KEEP_MS). */
  queueKeepMs?: number;
  /** Tempos da remarcação no fim do aceite do painel (padrão: 3 s de espera e 2 remarcações a mais; testes trocam o sleep). */
  remarkTiming?: Partial<RemarkTiming>;
  /** Tempos e tetos da espera por uma mensagem (sessão 1.8; testes). */
  waitTiming?: Partial<WaitTiming>;
  /** Quem é esta bridge (sessão 0.7): o build, o checkout e se foi o Zap que a subiu. Padrão: 'dev', sem checkout, à mão. */
  self?: Partial<Pick<BridgeIdentity, 'build' | 'source' | 'managed'>>;
  /** Chamado depois de aceitar um STOP_PATH (a linha de comando fecha e sai). Sem ele, a bridge não aceita parar por HTTP. */
  onStop?: () => void;
}

export interface Bridge {
  readonly token: string;
  readonly port: number;
  readonly rateLimits: RateLimits;
  /** Onde fica o log de auditoria. */
  readonly auditPath: string;
  listen(): Promise<number>;
  close(): Promise<void>;
}

const MAX_BODY_BYTES = 64 * 1024;
/** O pedido de quem acompanha leva os estados das conversas (até FOLLOW_STATES_MAX) e os avisos da última hora. */
const MAX_WAIT_BODY_BYTES = 512 * 1024;
const WAIT_LOST_MESSAGE = 'A extensão desconectou no meio da espera (o Chrome do Zap fechou ou ela se recarregou), e ela acabou.';
const WAIT_STOPPED_MESSAGE = 'A bridge do Zap parou ou reiniciou no meio da espera, e ela acabou.';
const STOPPING_MESSAGE = 'A bridge está reiniciando; tente de novo em alguns segundos. Nada foi aberto, digitado nem enviado.';
/** X-Zap-Tool dos passos do aceite do painel (FLOW_STEPS_BY_TOOL.accept_draft: o mesmo fluxo do draft_reply). */
const ACCEPT_TOOL = 'accept_draft';
/** X-Zap-Tool dos passos do envio aprovado no painel (FLOW_STEPS_BY_TOOL.send_approved: o fluxo do rascunho e o send_draft). */
const SEND_TOOL = 'send_approved';
const MAX_WS_PAYLOAD = 1024 * 1024;
/** Um código de erro como os do ErrorCode (o log da bridge só leva o código). */
const ERROR_CODE_PATTERN = /^[A-Z_]{1,64}$/;

interface Pending {
  ws: WebSocket;
  timer: NodeJS.Timeout;
  settle: (r: RpcResponse) => void;
}

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

/** Comparação em tempo constante (compara hashes de tamanho fixo). */
function tokensEqual(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}

/** Os params de um open_chat pedem allowMarked (qualquer valor diferente de false/ausente conta, para não deixar passar nada estranho). */
function hasAllowMarked(params: unknown): boolean {
  return typeof params === 'object' && params !== null && 'allowMarked' in params && (params as { allowMarked?: unknown }).allowMarked !== false;
}

function fail(code: string, message: string): RpcResponse {
  return { ok: false, error: { code, message } };
}

export function createBridge(options: BridgeOptions): Bridge {
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const saveContactTimeoutMs = options.saveContactTimeoutMs ?? SAVE_CONTACT_RPC_TIMEOUT_MS;
  const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const log = options.logger ?? (() => {});
  const clock = options.clock ?? Date.now;
  const limiter = new BridgeRateLimiter(options.rateLimit, clock);
  const token = ensureToken(options.configDir);
  // Sessão 0.9: as ações de antes de um reinício continuam contando.
  limiter.restore(loadRateState(options.configDir));
  let listening = false;
  const expectedOrigin = 'chrome-extension://' + options.extensionId;
  const audit = new AuditLog(options.auditPath ?? auditLogPath(options.configDir), options.auditMaxBytes, log);
  const remarkTiming: RemarkTiming = {
    settleMs: REMARK_SETTLE_MS,
    extraAttempts: REMARK_EXTRA_ATTEMPTS,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...options.remarkTiming,
  };

  const self = { build: 'dev', source: 'dev', managed: false, ...options.self };
  /** Pedidos /rpc sendo tratados agora (do token até a resposta). */
  let activeRpcs = 0;
  /** Aceitou parar: nada novo começa daqui em diante. */
  let stopping = false;
  let boundPort = options.port;
  let current: WebSocket | null = null;
  /**
   * Sessão 4.10: a fila do painel, selada pela extensão, enquanto ela se recarrega (keep_queue, take_queue). Texto opaco: nunca é lido,
   * logado nem alcançável pelo /rpc. Só na memória: um por vez, entregue uma vez só, apagado depois de QUEUE_KEEP_MS.
   */
  let keptQueue: { ref: string; blob: string; timer: NodeJS.Timeout } | null = null;
  const dropKeptQueue = (): void => {
    if (keptQueue) clearTimeout(keptQueue.timer);
    keptQueue = null;
  };
  const pending = new Map<string, Pending>();

  const hostAllowed = (host: string | undefined): boolean =>
    host === '127.0.0.1:' + boundPort || host === 'localhost:' + boundPort;

  function sendJson(res: http.ServerResponse, status: number, body: unknown, closeAfter = false, extra: Record<string, string> = {}): void {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(data),
      'Cache-Control': 'no-store',
      ...(closeAfter ? { Connection: 'close' } : {}),
      ...extra,
    });
    // Fecha o socket só depois de a resposta sair, senão o cliente vê ECONNRESET em vez do 413.
    if (closeAfter) res.end(data, () => res.socket?.destroy());
    else res.end(data);
  }

  function failPending(ws: WebSocket, code: string, message: string): void {
    for (const [id, p] of pending) {
      if (p.ws !== ws) continue;
      clearTimeout(p.timer);
      pending.delete(id);
      p.settle(fail(code, message));
    }
  }

  const connected = (): boolean => current !== null && current.readyState === WebSocket.OPEN;

  /** Headers da chamada de tool do MCP (opcionais): o id da chamada e o nome da tool. Inválidos: erro. */
  function readCallHeaders(req: http.IncomingMessage): { ok: true; callId?: string; tool?: string } | { ok: false; message: string } {
    const callId = req.headers[CALL_ID_HEADER];
    const tool = req.headers[TOOL_HEADER];
    if (callId !== undefined && (typeof callId !== 'string' || !CALL_ID_PATTERN.test(callId))) {
      return { ok: false, message: 'Header X-Zap-Call inválido (letras, dígitos e hífen, 1 a 64).' };
    }
    if (tool !== undefined && (typeof tool !== 'string' || !TOOL_NAME_PATTERN.test(tool))) {
      return { ok: false, message: 'Header X-Zap-Tool inválido (letras minúsculas e _, 1 a 40).' };
    }
    return { ok: true, ...(callId === undefined ? {} : { callId }), ...(tool === undefined ? {} : { tool }) };
  }

  /** Nome do método para o log: só os conhecidos (o corpo vem de fora). */
  const methodForLog = (m: string): string => (KNOWN_METHODS.has(m) ? m : 'método desconhecido');

  function forward(method: string, params: unknown, panel: boolean): Promise<RpcResponse> {
    const ws = current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve(fail(ErrorCode.EXTENSION_NOT_CONNECTED, 'A extensão não está conectada à bridge.'));
    }
    // O save_contact (sessão 4.4) digita como pessoa um nome de até 100 caracteres: tem timeout próprio, acima do prazo do content
    // script (SAVE_CONTACT_DEADLINE_MS); os outros métodos esperam REQUEST_TIMEOUT_MS.
    const timeoutMs = method === Method.save_contact ? saveContactTimeoutMs : requestTimeoutMs;
    return new Promise<RpcResponse>((resolve) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(fail(ErrorCode.TIMEOUT, 'A extensão não respondeu a tempo.'));
      }, timeoutMs);
      pending.set(id, { ws, timer, settle: resolve });
      const msg: BridgeMessage = { type: 'request', id, method, ...(params === undefined ? {} : { params }), ...(panel ? { panel: true as const } : {}) };
      ws.send(JSON.stringify(msg));
    });
  }

  /** As esperas por uma mensagem (sessão 1.8). Não contam no limite de ritmo, não seguram os outros pedidos nem uma troca de build. */
  const mutes = new Mutes(options.configDir, log);
  const waits = new Waits({
    call: (method, params) => forward(method, params, false),
    record: (startedAt, method, chat, response) => audit.record({ startedAt, endedAt: Date.now(), tool: 'wait_for_message', method, params: chat === undefined ? {} : { name: chat }, response }),
    mutes,
    timing: { ...WAIT_TIMING, ...options.waitTiming },
  });

  function readBody(req: http.IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<string | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let over = false;
      req.on('data', (c: Buffer) => {
        if (over) return;
        size += c.length;
        if (size > maxBytes) {
          over = true;
          chunks.length = 0;
          req.pause();
          resolve(null);
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', () => resolve(null));
    });
  }

  /** O que o log de auditoria fica sabendo do pedido enquanto ele é tratado. */
  interface RpcContext {
    tool?: string;
    call?: string;
    method?: string;
    params?: unknown;
    flow?: AuditFlow;
    automatic?: true;
  }
  interface RpcReply {
    status: number;
    body: RpcResponse;
    closeAfter?: boolean;
    extra?: Record<string, string>;
  }

  /** /rpc depois do token: lê o corpo, confere os headers e o limite de ritmo e repassa à extensão. */
  async function authedRpc(req: http.IncomingMessage, ctx: RpcContext): Promise<RpcReply> {
    // Para o log, só os headers válidos.
    const toolHeader = req.headers[TOOL_HEADER];
    if (typeof toolHeader === 'string' && TOOL_NAME_PATTERN.test(toolHeader)) ctx.tool = toolHeader;
    const callHeader = req.headers[CALL_ID_HEADER];
    if (typeof callHeader === 'string' && CALL_ID_PATTERN.test(callHeader)) ctx.call = callHeader;
    const tooLarge: RpcReply = { status: 413, body: fail(ErrorCode.PAYLOAD_TOO_LARGE, 'Corpo grande demais.'), closeAfter: true };
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return tooLarge;
    const raw = await readBody(req);
    if (raw === null) return tooLarge;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return { status: 400, body: fail(ErrorCode.BAD_REQUEST, 'JSON inválido.') };
    }
    const parsed = rpcRequestSchema.safeParse(json);
    if (!parsed.success) return { status: 400, body: fail(ErrorCode.BAD_REQUEST, 'Corpo inválido.') };
    ctx.method = parsed.data.method;
    ctx.params = parsed.data.params;
    // O send_draft (o Enter) só sai do fluxo de envio que a própria bridge roda quando o usuário aprova no painel (send_approved
    // pelo WebSocket): pelo /rpc, nunca, com ou sem bilhete. Recusado antes do limite de ritmo; a linha de auditoria sai como a de
    // qualquer pedido (sem o bilhete).
    if (parsed.data.method === Method.send_draft) {
      log('/rpc: send_draft recusado');
      return {
        status: 403,
        body: fail(ErrorCode.FORBIDDEN, 'send_draft não é aceito pelo /rpc: só o painel do Zap envia, com o clique do usuário ou pelo nível que ele deu à conversa. Nada foi enviado.'),
      };
    }
    // allowMarked (abrir uma conversa só marcada como não lida, sessão 2.5) é só do aceite, que a própria bridge roda: pelo /rpc,
    // nunca (o MCP abre não lidas só com allowUnread, com autorização explícita). Defesa em profundidade, não trava: quem tem o token
    // pode pedir um aceite (accept_draft) ou passar allowUnread; as tools do MCP não expõem nenhum dos dois.
    if (parsed.data.method === Method.open_chat && hasAllowMarked(parsed.data.params)) {
      log('/rpc: open_chat com allowMarked recusado');
      return {
        status: 403,
        body: fail(ErrorCode.FORBIDDEN, 'allowMarked só vale no aceite do painel; pelo /rpc, use allowUnread com autorização explícita do usuário. Nada foi aberto.'),
      };
    }
    // O open_number (sessão 4.3) abre uma conversa com um número não salvo e nunca é uma ação do Claude: só os fluxos do painel (o aceite e o
    // envio aprovado, que a bridge roda pelo WebSocket, depois do lookup_number e da confirmação do usuário) o chamam. Pelo /rpc, nunca,
    // com ou sem token: recusado antes do limite de ritmo, como o send_draft. A linha de auditoria não leva o número (maskPhoneLike).
    if (parsed.data.method === Method.open_number) {
      log('/rpc: open_number recusado');
      return {
        status: 403,
        body: fail(ErrorCode.FORBIDDEN, 'open_number não é aceito pelo /rpc: só os fluxos do painel do Zap (depois do lookup_number e da confirmação do usuário) abrem uma conversa com um número não salvo. Nada foi aberto.'),
      };
    }
    // O save_contact (sessão 4.4) salva um número como contato na conta do usuário (sincroniza com a agenda do celular) e nunca é uma
    // ação do Claude: só o envio aprovado no painel, que a bridge roda pelo WebSocket, o chama, depois do send_draft verificado e com o
    // mesmo bilhete. Pelo /rpc, nunca, com ou sem token nem bilhete: recusado antes do limite de ritmo, como o send_draft e o
    // open_number. A linha de auditoria leva só a conversa (mascarada se tiver forma de telefone), nunca o número nem o nome.
    if (parsed.data.method === Method.save_contact) {
      log('/rpc: save_contact recusado');
      return {
        status: 403,
        body: fail(ErrorCode.FORBIDDEN, 'save_contact não é aceito pelo /rpc: um contato só é salvo no envio aprovado pelo usuário no painel do Zap. Nada foi salvo.'),
      };
    }
    // Uma observação da lista só existe para uma espera do WAIT_PATH, que a para no fim: pelo /rpc, ficaria solta na página.
    if (parsed.data.method === Method.watch_start || parsed.data.method === Method.watch_list_start || parsed.data.method === Method.watch_stop) {
      log('/rpc: ' + parsed.data.method + ' recusado');
      return { status: 403, body: fail(ErrorCode.FORBIDDEN, 'As observações da lista só começam por ' + WAIT_PATH + '. Nada foi feito.') };
    }
    // Sessão 1.9: silenciar é da bridge, com ou sem extensão; não age no WhatsApp nem conta no limite.
    if (parsed.data.method === Method.mute_notices) {
      const params = muteParamsSchema.safeParse(parsed.data.params ?? {});
      if (!params.success) return { status: 400, body: fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para mute_notices.') };
      return { status: 200, body: waits.mute(params.data) };
    }
    // O open_contact (sessão 4.2) anota a marca de abertura do envio (baseline.ts, na extensão): pelo /rpc, no meio de um aceite ou
    // envio do painel, ele poderia reabrir a conversa do envio e regravar a marca depois de uma mensagem nova. Espera o fluxo acabar.
    // O check_new_chat (sessão 4.6) também espera: ele digita na pesquisa da lista, e no meio de um fluxo do painel a lista com os
    // resultados (ou a pesquisa que não ficou limpa) atrapalharia as conferências dos passos seguintes.
    // O lookup_number (sessão 4.3) usa o mesmo painel "Nova conversa" e a pesquisa dele: no meio de um fluxo do painel, atrapalharia as
    // conferências dos passos seguintes. Espera o fluxo acabar.
    const panelBusyMethods: ReadonlySet<string> = new Set<string>([Method.open_contact, Method.check_new_chat, Method.lookup_number]);
    if (panelBusyMethods.has(parsed.data.method) && panelFlowBusy) {
      const m = parsed.data.method;
      log('/rpc: ' + m + ' recusado durante um fluxo do painel');
      return {
        status: 409,
        body: fail(ErrorCode.BUSY, 'Um aceite ou envio do painel está em andamento: o ' + m + ' pelo /rpc espera ele terminar. Nada foi aberto nem consultado.'),
      };
    }
    const call = readCallHeaders(req);
    if (!call.ok) return { status: 400, body: fail(ErrorCode.BAD_REQUEST, call.message) };
    return dispatch(parsed.data.method, parsed.data.params, call.callId, call.tool, ctx);
  }

  /**
   * Um pedido já lido e conferido, do /rpc ou de um passo de um fluxo do painel (aceite ou envio aprovado): extensão conectada? → limite de ritmo → extensão.
   * panel (sessão 4.10): é um passo de um fluxo do painel, e a extensão fica sabendo. Anota em ctx o que o log de auditoria precisa. O status HTTP só importa para o /rpc.
   */
  async function dispatch(method: string, params: unknown, callId: string | undefined, tool: string | undefined, ctx: RpcContext, panel = false): Promise<RpcReply> {
    ctx.method = method;
    ctx.params = params;
    // Só conta o que vai mesmo para a extensão: sem ela conectada, nada é contado.
    if (!connected()) return { status: 503, body: fail(ErrorCode.EXTENSION_NOT_CONNECTED, 'A extensão não está conectada à bridge.') };
    const admission = limiter.admit(method, callId, tool);
    if (!admission.ok) ctx.flow = admission.kind;
    else if (admission.counted) ctx.flow = admission.kind;
    if (!admission.ok) {
      // Nunca repassa um pedido recusado. O log não leva parâmetros.
      log('limite de ritmo: ' + methodForLog(method) + ' recusado (' + admission.refusal.window + ')');
      return {
        status: 429,
        body: fail(ErrorCode.RATE_LIMITED, admission.message),
        extra: { 'Retry-After': String(retryAfterSeconds(admission.refusal)) },
      };
    }
    const out = await forward(method, params, panel);
    const status = out.ok
      ? 200
      : out.error.code === ErrorCode.EXTENSION_NOT_CONNECTED || out.error.code === ErrorCode.EXTENSION_DISCONNECTED
        ? 503
        : out.error.code === ErrorCode.TIMEOUT
          ? 504
          : out.error.code === ErrorCode.RATE_LIMITED
            ? 429
            : 200;
    return { status, body: out };
  }

  /**
   * Portão do /rpc e do CALL_END_PATH: só POST, sem Origin e com o token em tempo constante. Se recusar, já respondeu e devolve false.
   */
  function authorizedPost(req: http.IncomingMessage, res: http.ServerResponse): boolean {
    if (req.method !== 'POST') {
      sendJson(res, 405, fail(ErrorCode.METHOD_NOT_ALLOWED, 'Use POST.'));
      return false;
    }
    // Navegadores sempre mandam Origin em requisições cross-origin; o MCP não manda.
    if (req.headers.origin !== undefined) {
      sendJson(res, 403, fail(ErrorCode.FORBIDDEN, 'Requisições com Origin são recusadas.'));
      return false;
    }
    const auth = req.headers.authorization ?? '';
    const m = /^Bearer (.+)$/.exec(auth);
    if (!m || !m[1] || !tokensEqual(m[1], token)) {
      sendJson(res, 401, fail(ErrorCode.UNAUTHORIZED, 'Token ausente ou inválido.'));
      return false;
    }
    return true;
  }

  /**
   * Fim de uma chamada de tool do MCP (CALL_END_PATH, já com o token): solta na hora a reserva dos passos que ela não usou. Não
   * conta no limite de ritmo, não vai para a extensão e não entra no log de auditoria (não é ação no WhatsApp). O corpo é ignorado.
   */
  async function callEnd(req: http.IncomingMessage): Promise<RpcReply> {
    const tooLarge: RpcReply = { status: 413, body: fail(ErrorCode.PAYLOAD_TOO_LARGE, 'Corpo grande demais.'), closeAfter: true };
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES || (await readBody(req)) === null) return tooLarge;
    const call = readCallHeaders(req);
    if (!call.ok) return { status: 400, body: fail(ErrorCode.BAD_REQUEST, call.message) };
    if (call.callId === undefined) return { status: 400, body: fail(ErrorCode.BAD_REQUEST, 'Falta o header X-Zap-Call (o id da chamada que terminou).') };
    const result: CallEndResult = { released: limiter.end(call.callId) };
    return { status: 200, body: { ok: true, result } };
  }

  /**
   * Pedido de parada (sessão 0.7), já com o token: do MCP, para trocar uma bridge de um build antigo ('auto', só se foi o Zap que a
   * subiu), ou do pnpm bridge:stop ('user'). Quem decide é a bridge, num passo só: com um pedido em andamento, um aceite ou envio do
   * painel, ou uma chamada de tool aberta, recusa com BUSY e nada muda. O build é o que quem pede viu: se já é outra bridge, recusa.
   */
  async function stop(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const raw = await readBody(req);
    if (raw === null) return sendJson(res, 413, fail(ErrorCode.PAYLOAD_TOO_LARGE, 'Corpo grande demais.'), true);
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'JSON inválido.'));
    }
    const parsed = stopRequestSchema.safeParse(json);
    if (!parsed.success) return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'Corpo inválido.'));
    if (!options.onStop) return sendJson(res, 403, fail(ErrorCode.FORBIDDEN, 'Esta bridge não aceita parar por HTTP.'));
    if (parsed.data.by === 'auto' && !self.managed) {
      return sendJson(res, 403, fail(ErrorCode.FORBIDDEN, 'Esta bridge foi subida à mão: só quem a subiu a reinicia.'));
    }
    if (parsed.data.build !== self.build) return sendJson(res, 409, fail('BRIDGE_CHANGED', 'A bridge no ar já é de outro build.'));
    // Sessão 4.10: com a fila do painel guardada (a extensão está se recarregando), trocar de build agora a perderia.
    const holdingQueue = keptQueue !== null && parsed.data.by === 'auto';
    if (stopping || panelFlowBusy || activeRpcs > 0 || pending.size > 0 || limiter.openCalls() > 0 || holdingQueue) {
      return sendJson(res, 409, fail(ErrorCode.BUSY, 'Há uma ação em andamento; a bridge continua no ar.'));
    }
    stopping = true;
    // As esperas acabam antes, com a bridge ainda no ar para dizer isso a quem espera.
    waits.endAll(ErrorCode.WAIT_INTERRUPTED, WAIT_STOPPED_MESSAGE);
    log(parsed.data.by === 'auto' ? 'parando para o build novo subir' : 'parando a pedido do usuário');
    res.once('close', () => options.onStop?.());
    sendJson(res, 200, { ok: true, result: { stopping: true } }, true);
  }

  async function handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];
    // Anti DNS rebinding: o Host tem que ser o loopback com a nossa porta.
    if (!hostAllowed(req.headers.host)) {
      return sendJson(res, 403, fail(ErrorCode.FORBIDDEN, 'Host não permitido.'));
    }
    if (path === '/health') {
      if (req.method !== 'GET') return sendJson(res, 405, fail(ErrorCode.METHOD_NOT_ALLOWED, 'Use GET.'));
      const body: HealthResponse = { ok: true, extensionConnected: current?.readyState === WebSocket.OPEN };
      return sendJson(res, 200, body);
    }
    if (path === IDENTITY_PATH) {
      if (req.method !== 'GET') return sendJson(res, 405, fail(ErrorCode.METHOD_NOT_ALLOWED, 'Use GET.'));
      if (req.headers.origin !== undefined) return sendJson(res, 403, fail(ErrorCode.FORBIDDEN, 'Requisições com Origin são recusadas.'));
      const nonce = new URLSearchParams((req.url ?? '').split('?')[1] ?? '').get('nonce');
      if (!isIdentityNonce(nonce)) return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'nonce inválido (32 dígitos hex).'));
      const identity: BridgeIdentity = { service: 'zap-bridge', ...self, rateLimits: { ...limiter.limits }, proof: identityProof(token, nonce, boundPort, self) };
      return sendJson(res, 200, identity);
    }
    if (path === STOP_PATH) {
      if (!authorizedPost(req, res)) return;
      return stop(req, res);
    }
    if (path === CALL_END_PATH) {
      if (!authorizedPost(req, res)) return;
      const reply = await callEnd(req);
      return sendJson(res, reply.status, reply.body, reply.closeAfter ?? false);
    }
    if (path === WAIT_PATH) {
      if (!authorizedPost(req, res)) return;
      const raw = await readBody(req, MAX_WAIT_BODY_BYTES);
      if (raw === null) return sendJson(res, 413, fail(ErrorCode.PAYLOAD_TOO_LARGE, 'Corpo grande demais.'), true);
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'JSON inválido.'));
      }
      const params = waitRequestSchema.safeParse(json);
      if (!params.success) return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'Corpo inválido.'));
      if (stopping) return sendJson(res, 503, fail(ErrorCode.BUSY, STOPPING_MESSAGE));
      return waits.open(res, params.data);
    }
    if (path === '/rpc') {
      if (!authorizedPost(req, res)) return;
      // Daqui em diante todo pedido vira uma linha do log de auditoria, escrita depois de a resposta sair.
      const startedAt = clock();
      const ctx: RpcContext = {};
      activeRpcs++;
      let reply: RpcReply;
      try {
        reply = stopping ? { status: 503, body: fail(ErrorCode.BUSY, STOPPING_MESSAGE) } : await authedRpc(req, ctx);
      } finally {
        activeRpcs--;
      }
      sendJson(res, reply.status, reply.body, reply.closeAfter ?? false, reply.extra ?? {});
      audit.record({ startedAt, endedAt: clock(), ...ctx, response: reply.body });
      return;
    }
    return sendJson(res, 404, fail(ErrorCode.NOT_FOUND, 'Rota inexistente.'));
  }

  /**
   * Um fluxo do painel rodando agora, aceite ou envio aprovado (um por vez: a bridge digita numa conversa de cada vez, e um aceite
   * nunca corre junto com um envio).
   */
  let panelFlowBusy = false;

  /** Falha do aceite antes de abrir qualquer conversa. */
  const acceptRefused = (code: string, message: string): DraftFlowOutcome => ({ ok: false, stage: 'open', error: { code, message }, quote: 'none' });

  /** O resultado da remarcação para a extensão: só o estado e o código, com uma mensagem nossa (nunca a da extensão nem do WhatsApp). */
  function acceptRemark(r: RemarkOutcome): AcceptRemark {
    if (r.ok) return { remarkedUnread: r.unconfirmed ? 'unconfirmed' : true };
    const code = ERROR_CODE_PATTERN.test(r.code) ? r.code : 'desconhecido';
    return { remarkedUnread: false, code, message: 'Não consegui devolver a marca de não lida da conversa (' + code + ').' };
  }

  /**
   * Aceite do painel (sessão 2.3): roda o fluxo do rascunho (runDraftFlow, o mesmo do draft_reply do MCP, sem allowUnread; com newChat,
   * sessão 4.2, o primeiro passo é o open_contact no lugar do open_chat; com newNumber, sessão 4.3, o open_number com o número e o perfil
   * conferido, depois do check_new_chat {number}) com cada
   * passo pelo mesmo caminho de um /rpc (limite de ritmo com X-Zap-Tool accept_draft e um X-Zap-Call novo por aceite; uma linha do
   * log de auditoria por passo) e responde accept_draft_result com o mesmo id, se a conexão ainda for a atual. O texto do rascunho
   * nunca vai para log nem para mensagem de erro.
   * Sessão 2.5: o aceite nunca passa allowUnread: uma conversa com contagem de não lidas nunca é aberta (CHAT_UNREAD). Passa
   * allowMarked: uma conversa só marcada como não lida (a bolinha, sem contagem; opened.wasUnread) é aberta, e a conversa JÁ ABERTA
   * com a linha não lida (opened.unreadRow) é digitada; no fim (sucesso, ou falha depois de aberta), a bridge devolve a marca de não lida com a remarcação conferida
   * (runRemarkFlow, pelo mesmo caminho dos outros passos, com o mesmo X-Zap-Call) e manda o resultado em remark. A remarcação usa
   * o menu da linha na lista (nunca clica na linha nem toca a caixa de texto): o rascunho fica na caixa. Não há keep_read no painel.
   */
  async function acceptDraft(ws: WebSocket, id: string, raw: unknown): Promise<void> {
    const reply = (outcome: DraftFlowOutcome, remark?: AcceptRemark): void => {
      const code = outcome.ok ? 'ok' : ERROR_CODE_PATTERN.test(outcome.error.code) ? outcome.error.code : 'desconhecido';
      const back = remark === undefined ? '' : remark.remarkedUnread === true ? ' (remarcada)' : remark.remarkedUnread === 'unconfirmed'
        ? ' (remarcada sem confirmar)' : ' (remarcação falhou: ' + (remark.code ?? 'desconhecido') + ')';
      log('aceite do painel: ' + code + back);
      if (current !== ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'accept_draft_result', id, outcome, ...(remark ? { remark } : {}) } satisfies BridgeMessage));
    };
    const draft = draftPayloadSchema.safeParse(raw);
    if (!draft.success) {
      return reply(acceptRefused(ErrorCode.BAD_REQUEST, 'Rascunho inválido (conversa, texto de 1 a 4000 caracteres sem caracteres de controle, quote; numa conversa nova, o nome de um contato salvo ou um número com o perfil conferido, sem index nem quote). Nada foi aberto nem digitado.'));
    }
    // Sessão 4.12: aceitar é digitar na caixa; uma reação só sai pelo envio aprovado.
    if (draft.data.reaction !== undefined) return reply(acceptRefused(ErrorCode.BAD_REQUEST, 'Uma reação não se aceita: só o "Reagir" do painel a faz. Nada foi aberto nem digitado.'));
    if (stopping) return reply(acceptRefused(ErrorCode.BUSY, STOPPING_MESSAGE));
    if (panelFlowBusy) return reply(acceptRefused(ErrorCode.BUSY, 'Outro aceite ou envio do painel está em andamento; espere ele terminar e aceite de novo. Nada foi aberto nem digitado.'));
    panelFlowBusy = true;
    const callId = randomUUID();
    let outcome: DraftFlowOutcome;
    let remark: AcceptRemark | undefined;
    // Cada passo (o fluxo do rascunho e a remarcação) passa pelo limite de ritmo e vira uma linha do log de auditoria.
    const step: DraftRpc = async (method, params) => {
      const startedAt = clock();
      const ctx: RpcContext = { tool: ACCEPT_TOOL, call: callId };
      const r = await dispatch(method, params, callId, ACCEPT_TOOL, ctx, true);
      audit.record({ startedAt, endedAt: clock(), ...ctx, response: r.body });
      return r.body;
    };
    try {
      // Uma conversa só marcada como não lida (a bolinha, sem contagem) pode ser aberta pelo aceite (o clique do usuário no painel é
      // sobre ela, e não há mensagem não lida a perder); a marca volta no fim, abaixo. Com contagem, o open_chat dá CHAT_UNREAD.
      // Conversa nova (contato salvo, sessão 4.2, ou número não salvo, sessão 4.3; este leva o perfil conferido): o fluxo abre pelo painel
      // "Nova conversa" e não aceita allowMarked.
      const fresh = draft.data.newChat === true || draft.data.newNumber === true;
      // O aceite só digita: nunca salva contato (sessão 4.4). O saveContact do rascunho fica fora do fluxo do aceite.
      const { saveContact: _neverInAccept, ...typing } = draft.data;
      outcome = await runDraftFlow(step, fresh ? typing : { ...typing, allowMarked: true });
      // Depois de tudo (da digitação e do cancel_quote, se houve): remarcar antes poderia ser desfeito pela digitação.
      const opened = outcome.opened;
      if (opened && draft.data.newNumber !== true && (opened.wasUnread === true || opened.unreadRow === true)) {
        const target = { name: draft.data.chat, ...(draft.data.index === undefined ? {} : { index: draft.data.index }) };
        remark = acceptRemark(await runRemarkFlow(step, target, remarkTiming));
      }
    } catch {
      // Não deveria acontecer (o rpc acima não lança); não dá para saber onde o fluxo parou.
      outcome = {
        ok: false, stage: 'type', error: { code: ErrorCode.INTERNAL, message: 'Erro interno no aceite; confira a caixa de texto da conversa.' },
        unknown: true, quote: draft.data.quote === undefined ? 'none' : 'maybe_left',
      };
    } finally {
      // Só depois da remarcação: nenhum outro fluxo do painel começa no meio dela. O aceite terminou: solta na hora a reserva dos
      // passos que ele não usou (sessão 2.5), como o MCP faz no fim de uma tool.
      limiter.end(callId);
      panelFlowBusy = false;
    }
    reply(outcome, remark);
  }

  /** Falha do envio antes de abrir qualquer conversa (nada foi enviado). */
  const sendRefused = (code: string, message: string): SendFlowOutcome => ({ ok: false, stage: 'open', error: { code, message }, quote: 'none' });

  /**
   * Envio aprovado no painel (sessão 4.1): a extensão manda send_approved quando o agendador dela começa um envio que o usuário
   * aprovou. Roda o fluxo de envio (runSendFlow: open_chat sem allowUnread, ou open_contact com newChat, ou open_number com newNumber (sessão 4.3), quote_message, type_draft e, só se a caixa conferiu, o
   * send_draft com o bilhete; com saveContact, sessão 4.4, depois do send_draft verificado, o save_contact com o mesmo bilhete, cujo
   * resultado vai em outcome.contact) com cada passo pelo mesmo caminho de um /rpc (limite de ritmo com X-Zap-Tool send_approved e um
   * X-Zap-Call novo por envio; uma linha do log de auditoria por passo) e responde send_approved_result com o mesmo id, se a conexão
   * ainda for a atual. Os passos só vão para a conexão que pediu o envio: se ela for trocada no meio, o resto do fluxo não sai. O
   * texto e o bilhete nunca vão para log nem para mensagem de erro; é o service worker quem confere o bilhete no send_draft.
   * automatic (sessão 4.21): a extensão diz que a mensagem não teve o clique (o nível da conversa). Só marca as linhas do log: quem decide é ela.
   */
  async function sendApproved(ws: WebSocket, id: string, rawTicket: unknown, raw: unknown, automatic = false): Promise<void> {
    const reply = (outcome: SendFlowOutcome): void => {
      const code = outcome.ok ? 'ok' : ERROR_CODE_PATTERN.test(outcome.error.code) ? outcome.error.code : 'desconhecido';
      // Sessão 4.4: com saveContact, o log diz também como terminou o salvar (só o código, nunca o nome nem o número).
      const contact = !outcome.ok || outcome.contact === undefined ? ''
        : ' (contato: ' + (outcome.contact.ok ? 'salvo' : ERROR_CODE_PATTERN.test(outcome.contact.error.code) ? outcome.contact.error.code : 'desconhecido') + ')';
      log('envio do painel' + (automatic ? ' (sem clique)' : '') + ': ' + code + contact);
      if (current !== ws || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'send_approved_result', id, outcome } satisfies BridgeMessage));
    };
    const draft = draftPayloadSchema.safeParse(raw);
    if (!draft.success) {
      return reply(sendRefused(ErrorCode.BAD_REQUEST, 'Envio inválido (conversa, texto de 1 a 4000 caracteres sem caracteres de controle, quote; numa conversa nova, o nome de um contato salvo ou um número com o perfil conferido, sem index nem quote). Nada foi aberto nem enviado.'));
    }
    const ticket = sendTicketSchema.safeParse(rawTicket);
    if (!ticket.success) return reply(sendRefused(ErrorCode.BAD_REQUEST, 'Bilhete do envio inválido. Nada foi aberto nem enviado.'));
    if (stopping) return reply(sendRefused(ErrorCode.BUSY, STOPPING_MESSAGE));
    if (panelFlowBusy) return reply(sendRefused(ErrorCode.BUSY, 'Outro aceite ou envio do painel está em andamento. Nada foi aberto nem enviado.'));
    panelFlowBusy = true;
    const callId = randomUUID();
    let outcome: SendFlowOutcome;
    try {
      outcome = await runSendFlow(async (method, params) => {
        const startedAt = clock();
        const ctx: RpcContext = { tool: SEND_TOOL, call: callId, method, params, ...(automatic ? { automatic: true as const } : {}) };
        const r: RpcReply = current === ws
          ? await dispatch(method, params, callId, SEND_TOOL, ctx, true)
          : { status: 503, body: fail(ErrorCode.EXTENSION_DISCONNECTED, 'A conexão com a extensão mudou no meio do envio; o resto do fluxo não foi feito.') };
        audit.record({ startedAt, endedAt: clock(), ...ctx, response: r.body });
        return r.body;
      // O payload inteiro vai ao fluxo, saveContact incluído (sessão 4.4: só com newNumber, conferido pelo draftPayloadSchema acima e
      // de novo no runSendFlow); o save_contact sai só depois do send_draft verificado, com o mesmo bilhete.
      }, { ...draft.data, ticket: ticket.data });
    } catch {
      // Não deveria acontecer (o rpc acima não lança); não dá para saber onde o fluxo parou, nem se a mensagem saiu.
      outcome = {
        ok: false, stage: 'send', error: { code: ErrorCode.INTERNAL, message: 'Erro interno no envio; não dá para saber se a mensagem saiu. Confira a conversa.' },
        unknown: true, quote: draft.data.quote === undefined ? 'none' : 'maybe_left', typedLeft: true,
      };
    } finally {
      // O envio terminou: solta na hora a reserva dos passos que ele não usou (sessão 2.5).
      limiter.end(callId);
      panelFlowBusy = false;
    }
    reply(outcome);
  }

  const server = http.createServer((req, res) => {
    handleHttp(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, fail(ErrorCode.INTERNAL, 'Erro interno.'));
      else res.end();
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });

  function rejectUpgrade(socket: Duplex, status: number, text: string): void {
    socket.write('HTTP/1.1 ' + status + ' ' + text + '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    socket.destroy();
  }

  server.on('upgrade', (req, socket: Duplex, head: Buffer) => {
    socket.on('error', () => {});
    const path = (req.url ?? '/').split('?')[0];
    if (path !== WS_PATH) return rejectUpgrade(socket, 404, 'Not Found');
    if (!hostAllowed(req.headers.host)) return rejectUpgrade(socket, 403, 'Forbidden');
    if (req.headers.origin !== expectedOrigin) {
      log('upgrade recusado: origem inválida');
      return rejectUpgrade(socket, 403, 'Forbidden');
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws));
  });

  function onConnection(ws: WebSocket): void {
    let authed = false;
    let lastSeen = Date.now();
    let idleTimer: NodeJS.Timeout | null = null;
    const authTimer = setTimeout(() => {
      if (!authed) {
        log('auth expirou');
        ws.close(CLOSE_AUTH_FAILED, 'auth timeout');
      }
    }, authTimeoutMs);

    ws.on('message', (data, isBinary) => {
      lastSeen = Date.now();
      if (isBinary) return ws.close(1003, 'text only');
      const parsed = parseExtensionMessage(data.toString('utf8'));
      if (!authed) {
        if (parsed.success && parsed.data.type === 'auth' && tokensEqual(parsed.data.token, token)) {
          authed = true;
          clearTimeout(authTimer);
          idleTimer = setInterval(() => {
            // Socket morto (sem FIN): o keepalive para de chegar. terminate() dispara 'close' abaixo.
            if (Date.now() - lastSeen > idleTimeoutMs) {
              log('conexão ociosa derrubada');
              ws.terminate();
            }
          }, Math.max(10, Math.min(5_000, Math.floor(idleTimeoutMs / 4))));
          const old = current;
          current = ws;
          if (old && old !== ws) {
            failPending(old, ErrorCode.EXTENSION_DISCONNECTED, 'Conexão substituída por outra.');
            waits.endAll(ErrorCode.EXTENSION_DISCONNECTED, WAIT_LOST_MESSAGE);
            old.close(CLOSE_REPLACED, 'replaced');
            log('conexão antiga substituída');
          }
          ws.send(JSON.stringify({ type: 'auth_ok', keepsQueue: true, marksAutomatic: true } satisfies BridgeMessage));
          log('extensão conectada');
        } else {
          log('auth recusada');
          ws.close(CLOSE_AUTH_FAILED, 'unauthorized');
        }
        return;
      }
      if (!parsed.success) return ws.close(1008, 'invalid message');
      const msg = parsed.data;
      if (msg.type === 'response') {
        const p = pending.get(msg.id);
        if (!p || p.ws !== ws) return;
        clearTimeout(p.timer);
        pending.delete(msg.id);
        const r: ResponseMessage = msg;
        p.settle(r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error });
      } else if (msg.type === 'accept_draft') {
        // Só da conexão atual (uma substituída já está fechando).
        if (ws === current) acceptDraft(ws, msg.id, msg.draft).catch(() => {});
      } else if (msg.type === 'send_approved') {
        // Só da conexão atual. Nenhum caminho do /rpc chega aqui: o envio só começa por esta mensagem da extensão.
        if (ws === current) sendApproved(ws, msg.id, msg.ticket, msg.draft, msg.automatic === true).catch(() => {});
      } else if (msg.type === 'watch_event') {
        if (ws === current) waits.event(msg.id, msg.event);
      } else if (msg.type === 'keep_queue') {
        if (ws !== current) return;
        dropKeptQueue();
        const timer = setTimeout(dropKeptQueue, options.queueKeepMs ?? QUEUE_KEEP_MS);
        timer.unref();
        keptQueue = { ref: msg.ref, blob: msg.blob, timer };
        ws.send(JSON.stringify({ type: 'keep_queue_result', id: msg.id, kept: true } satisfies BridgeMessage));
      } else if (msg.type === 'take_queue') {
        if (ws !== current) return;
        // Uma vez só: apagado antes de sair. Outro ref não leva nada nem apaga o que está guardado.
        const blob = keptQueue?.ref === msg.ref ? keptQueue.blob : undefined;
        if (blob !== undefined) dropKeptQueue();
        ws.send(JSON.stringify({ type: 'take_queue_result', id: msg.id, ...(blob === undefined ? {} : { blob }) } satisfies BridgeMessage));
      }
      // keepalive e auth repetido: nada a fazer.
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (idleTimer) clearInterval(idleTimer);
      failPending(ws, ErrorCode.EXTENSION_DISCONNECTED, 'A extensão desconectou.');
      if (current === ws) {
        current = null;
        waits.endAll(ErrorCode.EXTENSION_DISCONNECTED, WAIT_LOST_MESSAGE);
        log('extensão desconectada');
      }
    });
    ws.on('error', () => {});
  }

  return {
    token,
    rateLimits: limiter.limits,
    auditPath: audit.path,
    get port() {
      return boundPort;
    },
    listen() {
      return new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(options.port, '127.0.0.1', () => {
          server.off('error', reject);
          const addr = server.address();
          if (addr && typeof addr === 'object') boundPort = addr.port;
          listening = true;
          resolve(boundPort);
        });
      });
    },
    async close() {
      // Antes de soltar a porta: a próxima bridge lê o arquivo ao subir. Uma que nunca ouviu não mexe na contagem da que está no ar.
      if (listening && !saveRateState(options.configDir, limiter.snapshot())) log('não deu para guardar a contagem do limite de ritmo');
      listening = false;
      waits.endAll(ErrorCode.WAIT_INTERRUPTED, WAIT_STOPPED_MESSAGE);
      mutes.save();
      dropKeptQueue();
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.settle(fail(ErrorCode.EXTENSION_DISCONNECTED, 'Bridge encerrada.'));
      }
      pending.clear();
      for (const c of wss.clients) c.terminate();
      wss.close();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
