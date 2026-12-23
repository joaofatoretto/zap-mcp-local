// Identidade da bridge (sessão 0.7), só para Node: como o MCP e a linha de comando sabem se o que responde na porta é a bridge do Zap,
// de que build ela é, e como pedem para ela parar. Nada aqui manda o token a quem não provou que o conhece.
import { createHash, createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

/** GET: a identidade, com a prova de que a bridge conhece o token (sem token no pedido; recusa Origin e Host estranhos). */
export const IDENTITY_PATH = '/identity';
/** POST com o token: pede para a bridge parar. Ela mesma decide, e recusa com um fluxo em andamento. */
export const STOP_PATH = '/bridge/stop';
/** Argumento da linha de comando: a bridge foi subida pelo próprio Zap (o MCP), e só essa ele reinicia sozinho. */
export const MANAGED_FLAG = '--managed';

const NONCE_PATTERN = /^[0-9a-f]{32}$/;
export const isIdentityNonce = (v: unknown): v is string => typeof v === 'string' && NONCE_PATTERN.test(v);

export const bridgeIdentitySchema = z.object({
  service: z.literal('zap-bridge'),
  /** Hash do código compilado que está rodando ('dev' fora do dist). */
  build: z.string().regex(/^[0-9a-z]{1,64}$/),
  /** De que checkout ela roda: um hash da pasta do dist (nunca o caminho). */
  source: z.string().regex(/^[0-9a-z]{1,64}$/),
  managed: z.boolean(),
  /** Os limites de ritmo em vigor (sessão 0.9): só informação, fora da prova. Ausente numa bridge anterior. */
  rateLimits: z.object({ perMinute: z.number().int(), perHour: z.number().int() }).optional(),
  proof: z.string().regex(/^[0-9a-f]{64}$/),
});
export type BridgeIdentity = z.infer<typeof bridgeIdentitySchema>;

/** Quem pede a parada: 'auto' (o MCP, para trocar de build; só vale para uma bridge managed) ou 'user' (pnpm bridge:stop). */
export const stopRequestSchema = z.object({ build: z.string().min(1).max(64), by: z.enum(['auto', 'user']) });
export type StopRequest = z.infer<typeof stopRequestSchema>;

/** A prova: HMAC do token sobre o nonce de quem pergunta, a porta e o que a bridge diz de si. */
export function identityProof(token: string, nonce: string, port: number, id: Pick<BridgeIdentity, 'build' | 'source' | 'managed'>): string {
  return createHmac('sha256', token).update(['zap-bridge-identity', nonce, port, id.build, id.source, id.managed].join('\n')).digest('hex');
}

/** O build gravado num dist/cli.js (o build.mjs põe o hash no lugar da marca); null sem o arquivo ou sem a marca. */
export function readBuildId(cliPath: string): string | null {
  try {
    return /zap-build:([0-9a-f]{16})/.exec(readFileSync(cliPath, 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Um hash da pasta (real) do cli.js: diz se duas bridges são do mesmo checkout sem revelar o caminho. */
export function sourceId(cliPath: string): string {
  let dir = dirname(cliPath);
  try {
    dir = realpathSync(dir);
  } catch {
    // sem a pasta, vale o caminho dado
  }
  return createHash('sha256').update(dir).digest('hex').slice(0, 16);
}

export type BridgeProbe =
  /** Ninguém escuta na porta. */
  | { kind: 'none' }
  /** Provou que conhece o nosso token. */
  | { kind: 'zap'; identity: BridgeIdentity }
  /** Diz ser a bridge do Zap, mas a prova não bate com o nosso token (ou não temos token). */
  | { kind: 'otherToken' }
  /** Uma bridge do Zap anterior à sessão 0.7: responde o /health, sem identidade nem prova. */
  | { kind: 'legacy' }
  /** Outro programa. */
  | { kind: 'foreign' }
  /** Aceita a conexão e não responde (no prazo, ou corta antes). */
  | { kind: 'silent' };

async function getJson(url: string, timeoutMs: number): Promise<{ status: number; json: unknown } | 'none' | 'silent' | 'foreign'> {
  let status: number;
  let raw: string;
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    status = res.status;
    raw = await res.text();
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'silent';
    if (e.cause?.code === 'ECONNREFUSED') return 'none';
    // Conexão cortada antes da resposta: pode ser uma bridge fechando agora, não prova outro programa.
    return ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(e.cause?.code ?? '') ? 'silent' : 'foreign';
  }
  try {
    return { status, json: JSON.parse(raw) };
  } catch {
    return 'foreign';
  }
}

/** Pergunta à porta quem está lá. Nunca lança e nunca manda o token. */
export async function probeBridge(port: number, token: string | null, timeoutMs = 2_000): Promise<BridgeProbe> {
  const base = 'http://127.0.0.1:' + port;
  const nonce = randomBytes(16).toString('hex');
  const r = await getJson(base + IDENTITY_PATH + '?nonce=' + nonce, timeoutMs);
  if (typeof r === 'string') return { kind: r };
  if (r.status === 200) {
    const id = bridgeIdentitySchema.safeParse(r.json);
    if (!id.success) return { kind: 'foreign' };
    const expected = token === null ? null : Buffer.from(identityProof(token, nonce, port, id.data), 'hex');
    const got = Buffer.from(id.data.proof, 'hex');
    if (expected === null || expected.length !== got.length || !timingSafeEqual(expected, got)) return { kind: 'otherToken' };
    return { kind: 'zap', identity: id.data };
  }
  const code = (r.json as { ok?: unknown; error?: { code?: unknown } } | null)?.error?.code;
  if (r.status !== 404 || code !== 'NOT_FOUND') return { kind: 'foreign' };
  const h = await getJson(base + '/health', timeoutMs);
  if (typeof h === 'string') return { kind: h };
  const health = h.json as { ok?: unknown; extensionConnected?: unknown } | null;
  return h.status === 200 && health?.ok === true && typeof health.extensionConnected === 'boolean' ? { kind: 'legacy' } : { kind: 'foreign' };
}

export type StopOutcome =
  /** A bridge vai parar já. */
  | { ok: true }
  /** Recusou (code: BUSY, FORBIDDEN, BRIDGE_CHANGED...) ou não respondeu (NO_ANSWER). */
  | { ok: false; code: string };

/** Pede para a bridge parar. Só depois de um probeBridge 'zap': manda o token. Nunca lança. */
export async function requestStop(port: number, token: string, req: StopRequest, timeoutMs = 5_000): Promise<StopOutcome> {
  try {
    const res = await fetch('http://127.0.0.1:' + port + STOP_PATH, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = (await res.json()) as { ok?: unknown; error?: { code?: unknown } };
    if (body.ok === true) return { ok: true };
    return { ok: false, code: typeof body.error?.code === 'string' ? body.error.code : 'BAD_REPLY' };
  } catch {
    return { ok: false, code: 'NO_ANSWER' };
  }
}
