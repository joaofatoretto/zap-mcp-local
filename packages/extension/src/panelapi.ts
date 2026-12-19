import type { ProtocolError } from '@zap/shared';
import type { ConnectionStatus } from './connection';
import type { DraftEntry, DraftQueue, LastAccept } from './drafts';

/**
 * Conversa entre o painel lateral (panel.html) e o service worker (sessão 2.3), por chrome.runtime.sendMessage. O service worker só
 * atende páginas da própria extensão (isPanelSender): um content script nunca aceita, edita nem descarta um rascunho.
 */
export const PANEL_GET = 'zap:panel:get';
export const PANEL_ACCEPT = 'zap:panel:accept';
export const PANEL_EDIT = 'zap:panel:edit';
export const PANEL_DISCARD = 'zap:panel:discard';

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
}

/** Atende uma mensagem do painel (o remetente já foi conferido). undefined: não é mensagem do painel. */
export async function handlePanelMessage(message: unknown, deps: PanelDeps): Promise<PanelReply | undefined> {
  if (typeof message !== 'object' || message === null) return undefined;
  const m = message as { type?: unknown; id?: unknown; text?: unknown };
  switch (m.type) {
    case PANEL_GET: {
      const s = await deps.queue.state();
      return { ok: true, snapshot: { conn: deps.getConn(), drafts: s.drafts, ...(s.lastAccept ? { lastAccept: s.lastAccept } : {}) } };
    }
    case PANEL_ACCEPT:
      return deps.accept(m.id);
    case PANEL_EDIT: {
      const r = await deps.queue.edit(m.id, m.text);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_DISCARD: {
      const r = await deps.queue.discard(m.id);
      return r.ok ? { ok: true } : r;
    }
    default:
      return undefined;
  }
}
