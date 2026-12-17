import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { Duplex } from 'node:stream';
import {
  AUTH_TIMEOUT_MS, CLOSE_AUTH_FAILED, CLOSE_REPLACED, ErrorCode, IDLE_TIMEOUT_MS, REQUEST_TIMEOUT_MS, WS_PATH,
  parseExtensionMessage, rpcRequestSchema,
} from '@zap/shared';
import type { BridgeMessage, HealthResponse, ResponseMessage, RpcResponse } from '@zap/shared';
import { ensureToken } from '@zap/shared/node';
import { WebSocket, WebSocketServer } from 'ws';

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
}

export interface Bridge {
  readonly token: string;
  readonly port: number;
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
  const token = ensureToken(options.configDir);
  const expectedOrigin = 'chrome-extension://' + options.extensionId;

  let boundPort = options.port;
  let current: WebSocket | null = null;
  const pending = new Map<string, Pending>();

  const hostAllowed = (host: string | undefined): boolean =>
    host === '127.0.0.1:' + boundPort || host === 'localhost:' + boundPort;

  function sendJson(res: http.ServerResponse, status: number, body: unknown, closeAfter = false): void {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(data),
      'Cache-Control': 'no-store',
      ...(closeAfter ? { Connection: 'close' } : {}),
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
      const tooLarge = () => sendJson(res, 413, fail(ErrorCode.PAYLOAD_TOO_LARGE, 'Corpo grande demais.'), true);
      if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return tooLarge();
      const raw = await readBody(req);
      if (raw === null) return tooLarge();
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'JSON inválido.'));
      }
      const parsed = rpcRequestSchema.safeParse(json);
      if (!parsed.success) return sendJson(res, 400, fail(ErrorCode.BAD_REQUEST, 'Corpo inválido.'));
      const out = await forward(parsed.data.method, parsed.data.params);
      const status = out.ok
        ? 200
        : out.error.code === ErrorCode.EXTENSION_NOT_CONNECTED || out.error.code === ErrorCode.EXTENSION_DISCONNECTED
          ? 503
          : out.error.code === ErrorCode.TIMEOUT
            ? 504
            : 200;
      return sendJson(res, status, out);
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
