import { ErrorCode } from '@zap/shared';
import type { DomProbeParams, ListChatsResult, ListChatsToolInput } from '@zap/shared';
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
  [ErrorCode.CHAT_LIST_NOT_FOUND]: 'Espere o WhatsApp Web terminar de carregar e deixe a lista de conversas na tela.',
  [ErrorCode.BUSY]: 'Espere a leitura anterior terminar (leva até uns 20 s).',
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

const STOP_NOTES: Partial<Record<ListChatsResult['stop'], string>> = {
  time: 'Parou no tempo máximo antes de juntar tudo: peça um limite menor ou rode de novo.',
  stalled: 'A lista parou de atualizar ao rolar (aba do WhatsApp Web em segundo plano?): deixe a aba visível e rode de novo.',
  hidden: 'A aba do WhatsApp Web está em segundo plano: só as conversas já montadas no topo da lista foram lidas, sem rolar. Para ler mais, deixe a janela do Chrome visível com a aba do WhatsApp na frente e rode de novo.',
};

/** Conversas da lista (sem abrir nenhuma), em JSON compacto. */
export async function listChatsHandler(client: BridgeClient, args: ListChatsToolInput = {}): Promise<CallToolResult> {
  try {
    const params = {
      ...(args.unread_only === undefined ? {} : { unreadOnly: args.unread_only }),
      ...(args.limit === undefined ? {} : { limit: args.limit }),
    };
    const r = await client.rpc('list_chats', params);
    if (!r.ok) {
      const hint = HINTS[r.error.code];
      return text(r.error.code + ': ' + r.error.message + (hint ? ' ' + hint : ''), true);
    }
    const result = r.result as ListChatsResult;
    const note = result.tabHidden ? STOP_NOTES.hidden : STOP_NOTES[result.stop];
    return text(note ? { ...result, note } : result, false, false);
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
