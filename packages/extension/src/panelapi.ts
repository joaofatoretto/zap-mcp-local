import { ErrorCode } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import type { ConnectionStatus } from './connection';
import type { DraftEntry, DraftQueue, LastAccept } from './drafts';
import type { QueueKeeper, QueueNotice } from './queuekeeper';
import type { SendQueue, SendsView } from './sends';

/**
 * Conversa entre o painel lateral (panel.html) e o service worker (sessão 2.3), por chrome.runtime.sendMessage. O service worker só
 * atende páginas da própria extensão (isPanelSender): um content script nunca aceita, edita nem descarta um rascunho.
 */
export const PANEL_GET = 'zap:panel:get';
export const PANEL_ACCEPT = 'zap:panel:accept';
export const PANEL_EDIT = 'zap:panel:edit';
export const PANEL_DISCARD = 'zap:panel:discard';
/** Dispensa o aviso de um aceite que falhou ("Dispensar aviso"): o rascunho volta a pendente. Só o painel manda isto. */
export const PANEL_DISMISS = 'zap:panel:dismiss';
/**
 * Envio aprovado (sessão 4.1): só o clique "Enviar" do cartão no painel manda isto (sessão 4.5: um clique, sem confirmação), com o id
 * e o texto exato que o cartão mostra.
 * Nenhum método da bridge nem tool do MCP aprova, cancela ou retoma envios.
 */
export const PANEL_APPROVE_SEND = 'zap:panel:approve_send';
/** Volta um envio (aprovado ou que falhou) à fila de rascunhos. */
export const PANEL_CANCEL_SEND = 'zap:panel:cancel_send';
/** Tira um envio (aprovado ou que falhou) da fila. */
export const PANEL_DISCARD_SEND = 'zap:panel:discard_send';
/** Retoma os envios depois de uma parada. */
export const PANEL_RESUME_SENDS = 'zap:panel:resume_sends';
/**
 * Sessão 4.7: o usuário marca ou desmarca o "Salvar contato como …" no cartão de um rascunho para um número novo ({id, save}). Só o
 * painel manda isto: nenhum método da bridge nem tool do MCP muda essa escolha.
 */
export const PANEL_SET_SAVE_CONTACT = 'zap:panel:set_save_contact';

/**
 * Sessão 4.13, numa sequência: tira uma mensagem ({id, part, was}); e a resposta do usuário sobre a primeira que pode já ter saído ({id, gone}).
 * Editar uma é o PANEL_EDIT com part e was (o texto que o cartão mostrava).
 */
export const PANEL_REMOVE_PART = 'zap:panel:remove_part';
export const PANEL_RESOLVE_SENT = 'zap:panel:resolve_sent';

/** Sessão 4.10: dispensa o aviso do que se perdeu ou voltou numa recarga da extensão. */
export const PANEL_DISMISS_QUEUE_NOTICE = 'zap:panel:dismiss_queue_notice';

/** Chave do chrome.storage.session com o status da conexão (o painel reage por storage.onChanged). */
export const CONN_STATUS_KEY = 'connStatus';

/** O status da conexão como o service worker o publica: o estado do Connection e desde quando ele está nesse estado. */
export interface ConnStatusRecord extends ConnectionStatus {
  since: number;
}

export interface PanelSnapshot {
  conn: ConnStatusRecord | null;
  drafts: DraftEntry[];
  lastAccept?: LastAccept;
  /** A fila de envios aprovados, com o texto, e a contagem de hoje (sessão 4.1). */
  sends?: SendsView;
  /** Sessão 4.10: o que se perdeu ou voltou numa recarga da extensão (só contagens). */
  queueNotice?: QueueNotice;
}

export type PanelReply = { ok: true; snapshot?: PanelSnapshot } | { ok: false; error: ProtocolError };

/**
 * Só páginas da própria extensão, fora de qualquer aba (o content script sempre tem sender.tab), e só o painel: o mesmo id e a
 * URL do panel.html.
 */
export function isPanelSender(sender: { id?: string; tab?: unknown; url?: string }, extensionId: string): boolean {
  return (
    sender.id === extensionId &&
    sender.tab === undefined &&
    typeof sender.url === 'string' &&
    sender.url.startsWith('chrome-extension://' + extensionId + '/panel.html')
  );
}

export interface PanelDeps {
  queue: DraftQueue;
  getConn(): ConnStatusRecord | null;
  /** O mesmo aceite do accept_draft: recusa sem conexão, senão começa na fila. */
  accept(id: unknown): Promise<{ ok: true } | { ok: false; error: ProtocolError }>;
  /** A fila de envios aprovados (sessão 4.1). */
  sends: SendQueue;
  /** A fila de envios mudou pelo painel: o agendador olha de novo. */
  onSendsChanged?(): void;
  /** Sessão 4.10 (queuekeeper.ts): o aviso da recarga, e se uma recarga já foi decidida (aí nenhuma ação do painel vale). */
  keeper?: Pick<QueueKeeper, 'notice' | 'dismissNotice' | 'closing'>;
}

function sendsChanged(deps: PanelDeps, r: { ok: true } | { ok: false; error: ProtocolError }): PanelReply {
  if (!r.ok) return { ok: false, error: r.error };
  try {
    deps.onSendsChanged?.();
  } catch {
    // O agendador também acorda pelo alarme.
  }
  return { ok: true };
}

/** Atende uma mensagem do painel (o remetente já foi conferido). undefined: não é mensagem do painel. */
export async function handlePanelMessage(message: unknown, deps: PanelDeps): Promise<PanelReply | undefined> {
  if (typeof message !== 'object' || message === null) return undefined;
  const m = message as { type?: unknown; id?: unknown; text?: unknown; save?: unknown; part?: unknown; was?: unknown; gone?: unknown };
  if (m.type !== PANEL_GET && deps.keeper?.closing()) {
    // A cópia da fila já saiu: uma mudança agora se perderia.
    return { ok: false, error: { code: ErrorCode.BUSY, message: 'A extensão está se recarregando; tente de novo em alguns segundos. Nada mudou.' } };
  }
  switch (m.type) {
    case PANEL_GET: {
      const s = await deps.queue.state();
      const sends = await deps.sends.state();
      const queueNotice = await deps.keeper?.notice().catch(() => undefined);
      return {
        ok: true,
        snapshot: { conn: deps.getConn(), drafts: s.drafts, ...(s.lastAccept ? { lastAccept: s.lastAccept } : {}), sends, ...(queueNotice ? { queueNotice } : {}) },
      };
    }
    case PANEL_DISMISS_QUEUE_NOTICE:
      await deps.keeper?.dismissNotice();
      return { ok: true };
    case PANEL_APPROVE_SEND:
      // Sessão 4.7: com a escolha do salvar contato que o cartão mostrou (só num rascunho com nome proposto).
      return sendsChanged(deps, await deps.sends.approve(m.id, m.text, m.save));
    case PANEL_CANCEL_SEND:
      return sendsChanged(deps, await deps.sends.cancel(m.id));
    case PANEL_DISCARD_SEND:
      return sendsChanged(deps, await deps.sends.discard(m.id));
    case PANEL_RESUME_SENDS:
      return sendsChanged(deps, await deps.sends.resume());
    case PANEL_ACCEPT:
      return deps.accept(m.id);
    case PANEL_EDIT: {
      const r = await deps.queue.edit(m.id, m.text, m.part, m.was);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_REMOVE_PART: {
      const r = await deps.queue.removePart(m.id, m.part, m.was);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_RESOLVE_SENT: {
      const r = await deps.queue.resolveSent(m.id, m.gone);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_DISCARD: {
      const r = await deps.queue.discard(m.id);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_DISMISS: {
      const r = await deps.queue.dismiss(m.id);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_SET_SAVE_CONTACT: {
      const r = await deps.queue.setSaveContact(m.id, m.save);
      return r.ok ? { ok: true } : r;
    }
    default:
      return undefined;
  }
}
