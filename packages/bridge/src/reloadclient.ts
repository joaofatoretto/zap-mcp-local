// O pedido de recarga do deploy:win (deploy-win.mjs, que compila este arquivo na hora). Sessão 0.9: o token só vai para quem provou, antes
// de cada pedido, que é a bridge do Zap (probeBridge), como no MCP e no pnpm chrome.
import { probeBridge } from '@zap/shared/node';
import type { BridgeProbe } from '@zap/shared/node';

/** Enquanto um aceite ou um envio está em andamento, a extensão recusa se recarregar (BUSY): tenta de novo por este tempo. */
export const BUSY_RETRY_MS = 5_000;
export const BUSY_GIVE_UP_MS = 3 * 60_000;

export type ReloadOutcome =
  | { kind: 'reloaded'; kept?: { drafts: number; sends: number } }
  /** A extensão não foi recarregada de propósito. */
  | { kind: 'stay'; why: string }
  /** Não deu para pedir: o usuário recarrega à mão. */
  | { kind: 'manual'; why: string };

export interface ReloadOptions {
  port: number;
  token: string;
  force?: boolean;
  retryMs?: number;
  giveUpMs?: number;
  log?: (line: string) => void;
}

const NOT_ZAP: Record<Exclude<BridgeProbe['kind'], 'zap'>, string> = {
  none: 'bridge fora do ar (pnpm bridge)',
  silent: 'a bridge não respondeu a tempo',
  otherToken: 'a bridge no ar não conhece o token desta pasta de configuração; nada foi mandado a ela',
  legacy: 'a bridge no ar é antiga e não prova quem é; nada foi mandado a ela (pare-a uma vez)',
  foreign: 'a porta está com outro programa, não com a bridge do Zap; nada foi mandado a ele',
};

interface Reply { ok?: unknown; result?: { kept?: { drafts: number; sends: number } }; error?: { code?: unknown; message?: unknown } }

/**
 * Pede à extensão (pela bridge) que se recarregue: ela relê os arquivos copiados e injeta o content script novo nas abas do WhatsApp já
 * abertas. A fila do painel atravessa a recarga selada na memória da bridge (sessão 4.10). Nunca lança.
 */
export async function reloadViaBridge(o: ReloadOptions): Promise<ReloadOutcome> {
  const giveUp = Date.now() + (o.giveUpMs ?? BUSY_GIVE_UP_MS);
  for (;;) {
    const p = await probeBridge(o.port, o.token);
    if (p.kind !== 'zap') return { kind: 'manual', why: NOT_ZAP[p.kind] };
    let body: Reply | null;
    try {
      const res = await fetch('http://127.0.0.1:' + o.port + '/rpc', {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + o.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'reload_extension', ...(o.force ? { params: { force: true } } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
      body = (await res.json()) as Reply | null;
    } catch {
      return { kind: 'manual', why: 'a bridge não respondeu ao pedido' };
    }
    if (body?.ok === true) return { kind: 'reloaded', ...(body.result?.kept ? { kept: body.result.kept } : {}) };
    const code = typeof body?.error?.code === 'string' ? body.error.code : 'resposta inesperada da bridge';
    if (code === 'BUSY' && Date.now() < giveUp) {
      o.log?.('Há um aceite, um envio ou outra ação em andamento; tento de novo em alguns segundos.');
      await new Promise((r) => setTimeout(r, o.retryMs ?? BUSY_RETRY_MS));
      continue;
    }
    if (code === 'BUSY') return { kind: 'stay', why: 'A extensão continua ocupada com um aceite, um envio ou outra ação: rode de novo quando terminar.' };
    if (code === 'QUEUE_NOT_KEPT') {
      return {
        kind: 'stay',
        why: String(body?.error?.message ?? '') + ' Envie ou descarte o que está no painel e rode de novo, ou rode com ZAP_RELOAD_ANYWAY=1 para recarregar e perder a fila. (Recarregar à mão também a perde.)',
      };
    }
    return { kind: 'manual', why: code === 'UNKNOWN_METHOD' ? 'a versão carregada no Chrome ainda não sabe se recarregar' : code };
  }
}
