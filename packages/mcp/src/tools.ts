import { ErrorCode } from '@zap/shared';
import type { DomProbeParams } from '@zap/shared';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { BridgeError } from './client';
import type { BridgeClient } from './client';

const text = (value: unknown, isError = false, pretty = true): CallToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, pretty ? 2 : undefined) }],
  ...(isError ? { isError: true } : {}),
});

const HINTS: Record<string, string> = {
  [ErrorCode.EXTENSION_NOT_CONNECTED]: 'Abra o Chrome com a extensão Zap e confira o token nas opções dela.',
  [ErrorCode.NO_WHATSAPP_TAB]: 'Abra https://web.whatsapp.com no Chrome.',
  [ErrorCode.CONTENT_SCRIPT_UNAVAILABLE]: 'Recarregue a aba do WhatsApp Web.',
  [ErrorCode.ROOT_NOT_FOUND]: 'Espere o WhatsApp Web terminar de carregar (ou abra uma conversa, para as raízes main e footer).',
  [ErrorCode.UNAUTHORIZED]: 'O token do arquivo ~/.config/zap/token não bate com o da bridge; reinicie a bridge (pnpm bridge).',
};

function failure(err: unknown): CallToolResult {
  if (err instanceof BridgeError) return text(err.message, true);
  return text('Erro inesperado: ' + (err as Error).message, true);
}

export async function pingHandler(client: BridgeClient): Promise<CallToolResult> {
  const t0 = performance.now();
  try {
    const r = await client.rpc('ping');
    const roundTripMs = Math.round(performance.now() - t0);
    if (!r.ok) {
      const hint = HINTS[r.error.code];
      return text(r.error.code + ': ' + r.error.message + (hint ? ' ' + hint : ''), true);
    }
    const result = typeof r.result === 'object' && r.result !== null ? r.result : { result: r.result };
    return text({ ...result, roundTripMs });
  } catch (err) {
    return failure(err);
  }
}

/** Estrutura mascarada do WhatsApp Web (sem textos nem dados pessoais), em JSON compacto. */
export async function domProbeHandler(client: BridgeClient, params: Partial<DomProbeParams> = {}): Promise<CallToolResult> {
  try {
    const r = await client.rpc('dom_probe', params);
    if (!r.ok) {
      const hint = HINTS[r.error.code];
      return text(r.error.code + ': ' + r.error.message + (hint ? ' ' + hint : ''), true);
    }
    return text(r.result, false, false);
  } catch (err) {
    return failure(err);
  }
}

export async function bridgeStatusHandler(client: BridgeClient): Promise<CallToolResult> {
  try {
    return text(await client.health());
  } catch (err) {
    return failure(err);
  }
}
