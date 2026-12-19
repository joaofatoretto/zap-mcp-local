// Remarcação conferida (sessão 1.4, compartilhada na 2.5): devolve a marca de não lida de uma conversa pelo menu da linha
// (mark_unread), espera assentar e confere com outro mark_unread (que não clica se a linha já está marcada), até extraAttempts
// remarcações a mais. Um só fluxo para o open_chat, o read_messages e o draft_reply do MCP e para o aceite do painel (que a bridge
// roda): quem chama passa o rpc (cada passo é um RPC à extensão) e o timing. Sem dependências de Node.
import { thrownError } from './draftflow';
import type { DraftRpc } from './draftflow';
import type { ErrorCodeValue, MarkUnreadResult } from './index';

/**
 * Medido no WhatsApp real (2026-12-18): logo depois de abrir uma conversa não lida e descer até o fim, o WhatsApp ainda pode tirar a
 * marca que acabamos de pôr (o mark_unread viu o emblema e, 1,5 s depois, ele tinha sumido); remarcada 2 a 8 s depois de abrir, ela
 * ficou por pelo menos 10 s em 3 de 3 tentativas. Por isso, depois de remarcar, espera settleMs e confere.
 */
export const REMARK_SETTLE_MS = 3_000;
/** Remarcações a mais, se a conferência vir que a marca sumiu. O fluxo faz no máximo 1 + REMARK_EXTRA_ATTEMPTS + 1 mark_unread. */
export const REMARK_EXTRA_ATTEMPTS = 2;

export interface RemarkTiming {
  settleMs: number;
  extraAttempts: number;
  /** Trocável nos testes. */
  sleep: (ms: number) => Promise<void>;
}

/** A linha a remarcar: o nome e o index como a lista os mostra (os do pedido, não o título do cabeçalho). */
export interface RemarkTarget {
  name: string;
  index?: number | undefined;
}

/** ok: a marca foi vista na conferência (ou, com unconfirmed, o clique foi feito com a aba em segundo plano). */
export type RemarkOutcome = { ok: true; result: MarkUnreadResult; unconfirmed?: true } | { ok: false; code: string; message: string };

// Literal (e não ErrorCode.X): index.ts reexporta este módulo e pode ainda não ter terminado de carregar quando ele é avaliado.
const MARK_UNREAD_FAILED: ErrorCodeValue = 'MARK_UNREAD_FAILED';

/**
 * Uma resposta do mark_unread que não confirma nada: o clique feito com a aba em segundo plano sem a linha mudar (confirmed: false),
 * ou, com a aba em segundo plano, a marca vista na lista (a lista pode estar velha: o WhatsApp só a redesenha com a aba na frente).
 */
export const remarkUnconfirmed = (r: MarkUnreadResult): boolean => r.confirmed === false || (r.tabHidden === true && r.alreadyUnread === true);

/** Um mark_unread. Nunca lança: um erro lançado pelo rpc vira { ok: false } com o code dele (BridgeError) ou INTERNAL. */
async function markUnreadOnce(rpc: DraftRpc, target: RemarkTarget): Promise<RemarkOutcome> {
  try {
    const r = await rpc('mark_unread', { name: target.name, ...(target.index === undefined ? {} : { index: target.index }) });
    return r.ok ? { ok: true, result: r.result as MarkUnreadResult } : { ok: false, code: r.error.code, message: r.error.message };
  } catch (err) {
    const e = thrownError(err);
    return { ok: false, code: e.code, message: e.message };
  }
}

/**
 * Remarca e confere depois de assentar. Só devolve ok com a marca vista na conferência. Com a aba em segundo plano
 * (remarkUnconfirmed), para na hora com unconfirmed: nem espera, nem confere, nem remarca de novo (a lista não muda até a aba vir
 * para a frente, e repetir o clique poderia desfazer a marca). O mark_unread passa o ponteiro na linha e clica só no item do menu:
 * nunca clica na linha nem toca a caixa de texto da conversa aberta. Nunca lança.
 */
export async function runRemarkFlow(rpc: DraftRpc, target: RemarkTarget, timing: RemarkTiming): Promise<RemarkOutcome> {
  const first = await markUnreadOnce(rpc, target);
  if (!first.ok) return first;
  if (remarkUnconfirmed(first.result)) return { ...first, unconfirmed: true };
  let remarks = first.result.alreadyUnread ? 0 : 1;
  for (let check = 0; check <= timing.extraAttempts; check++) {
    await timing.sleep(timing.settleMs);
    const c = await markUnreadOnce(rpc, target);
    if (!c.ok) return c;
    if (remarkUnconfirmed(c.result)) return { ...c, unconfirmed: true };
    if (c.result.alreadyUnread) return c;
    remarks++;
  }
  return {
    ok: false, code: MARK_UNREAD_FAILED,
    message: 'o WhatsApp tirou a marca de não lida de novo depois de ' + remarks + ' remarcações; não consegui confirmar que ela ficou',
  };
}
