import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import {
  AUTH_TIMEOUT_MS, CALL_ID_HEADER, CALL_ID_PATTERN, CLOSE_AUTH_FAILED, CLOSE_REPLACED, ErrorCode, IDLE_TIMEOUT_MS, KNOWN_METHODS, REQUEST_TIMEOUT_MS,
  TOOL_HEADER, TOOL_NAME_PATTERN, WS_PATH, parseExtensionMessage, retryAfterSeconds, rpcRequestSchema,
} from '@zap/shared';
import type { BridgeMessage, HealthResponse, RateLimits, ResponseMessage, RpcResponse } from '@zap/shared';
import { ensureToken } from '@zap/shared/node';
import { WebSocket, WebSocketServer } from 'ws';
import { AuditLog, auditLogPath } from './audit';
import type { AuditFlow } from './audit';
import { BridgeRateLimiter } from './ratelimit';

export interface BridgeOptions {
  /** 0 = porta aleatória (testes). */
  port: number;
  configDir: string;
  extensionId: string;
  requestTimeoutMs?: number;
  authTimeoutMs?: number;
  /** Conexão autenticada sem nenhuma mensagem por este tempo é derrubada. */
  idleTimeoutMs?: number;
  /** Nunca recebe conteúdo de mensagens, só eventos. */
  logger?: (msg: string) => void;
  /** Limite de ritmo (padrão 30 por minuto e 300 por hora; inteiros a partir de MIN_RATE_LIMIT). */
  rateLimit?: Partial<RateLimits>;
  /** Relógio do limite de ritmo e do log de auditoria (testes). */
  clock?: () => number;
  /** Arquivo do log de auditoria (padrão <configDir>/audit.log). */
  auditPath?: string;
  /** Tamanho em que o log de auditoria gira para audit.log.1 (padrão 5 MB). */
  auditMaxBytes?: number;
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
const MAX_WS_PAYLOAD = 1024 * 1024;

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

function fail(code: string, message: string): RpcResponse {
  return { ok: false, error: { code, message } };
}

export function createBridge(options: BridgeOptions): Bridge {
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const log = options.logger ?? (() => {});
  const clock = options.clock ?? Date.now;
  const limiter = new BridgeRateLimiter(options.rateLimit, clock);
  const token = ensureToken(options.configDir);
  const expectedOrigin = 'chrome-extension://' + options.extensionId;
  const audit = new AuditLog(options.auditPath ?? auditLogPath(options.configDir), options.auditMaxBytes, log);

  let boundPort = options.port;
  let current: WebSocket | null = null;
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

  function forward(method: string, params: unknown): Promise<RpcResponse> {
    const ws = current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve(fail(ErrorCode.EXTENSION_NOT_CONNECTED, 'A extensão não está conectada à bridge.'));
    }
    return new Promise<RpcResponse>((resolve) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(fail(ErrorCode.TIMEOUT, 'A extensão não respondeu a tempo.'));
      }, requestTimeoutMs);
      pending.set(id, { ws, timer, settle: resolve });
      const msg: BridgeMessage = { type: 'request', id, method, ...(params === undefined ? {} : { params }) };
      ws.send(JSON.stringify(msg));
    });
  }

  function readBody(req: http.IncomingMessage): Promise<string | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let over = false;
      req.on('data', (c: Buffer) => {
        if (over) return;
        size += c.length;
        if (size > MAX_BODY_BYTES) {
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
    const call = readCallHeaders(req);
    if (!call.ok) return { status: 400, body: fail(ErrorCode.BAD_REQUEST, call.message) };
    // Só conta o que vai mesmo para a extensão: sem ela conectada, nada é contado.
    if (!connected()) return { status: 503, body: fail(ErrorCode.EXTENSION_NOT_CONNECTED, 'A extensão não está conectada à bridge.') };
    const admission = limiter.admit(parsed.data.method, call.callId, call.tool);
    if (!admission.ok) ctx.flow = admission.kind;
    else if (admission.counted) ctx.flow = admission.kind;
    if (!admission.ok) {
      // Nunca repassa um pedido recusado. O log não leva parâmetros.
      log('limite de ritmo: ' + methodForLog(parsed.data.method) + ' recusado (' + admission.refusal.window + ')');
      return {
        status: 429,
        body: fail(ErrorCode.RATE_LIMITED, admission.message),
        extra: { 'Retry-After': String(retryAfterSeconds(admission.refusal)) },
      };
    }
    const out = await forward(parsed.data.method, parsed.data.params);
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
    if (path === '/rpc') {
      if (req.method !== 'POST') return sendJson(res, 405, fail(ErrorCode.METHOD_NOT_ALLOWED, 'Use POST.'));
      // Navegadores sempre mandam Origin em requisições cross-origin; o MCP não manda.
      if (req.headers.origin !== undefined) {
        return sendJson(res, 403, fail(ErrorCode.FORBIDDEN, 'Requisições com Origin são recusadas.'));
      }
      const auth = req.headers.authorization ?? '';
      const m = /^Bearer (.+)$/.exec(auth);
      if (!m || !m[1] || !tokensEqual(m[1], token)) {
        return sendJson(res, 401, fail(ErrorCode.UNAUTHORIZED, 'Token ausente ou inválido.'));
      }
      // Daqui em diante todo pedido vira uma linha do log de auditoria, escrita depois de a resposta sair.
      const startedAt = clock();
      const ctx: RpcContext = {};
      const reply = await authedRpc(req, ctx);
      sendJson(res, reply.status, reply.body, reply.closeAfter ?? false, reply.extra ?? {});
      audit.record({ startedAt, endedAt: clock(), ...ctx, response: reply.body });
      return;
    }
    return sendJson(res, 404, fail(ErrorCode.NOT_FOUND, 'Rota inexistente.'));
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
            old.close(CLOSE_REPLACED, 'replaced');
            log('conexão antiga substituída');
          }
          ws.send(JSON.stringify({ type: 'auth_ok' } satisfies BridgeMessage));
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
      }
      // keepalive e auth repetido: nada a fazer.
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (idleTimer) clearInterval(idleTimer);
      failPending(ws, ErrorCode.EXTENSION_DISCONNECTED, 'A extensão desconectou.');
      if (current === ws) {
        current = null;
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
          resolve(boundPort);
        });
      });
    },
    async close() {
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
