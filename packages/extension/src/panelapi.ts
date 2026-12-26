import { ErrorCode } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import { chatRefOf } from './autosend';
import type { AutoControl, AutoState } from './autosend';
import type { AutoGuard } from './autopilot';
import type { AutoSentItem } from './autolog';
import type { ConnectionStatus } from './connection';
import type { DraftEntry, DraftQueue, LastAccept } from './drafts';
import type { Exposure } from './listening';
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
 * Nenhum método da bridge nem tool do MCP aprova, cancela ou retoma envios. O outro caminho para a fila é o nível que o usuário deu à conversa
 * (sessão 4.21, autopilot.ts), e ele também só se escolhe aqui.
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

/**
 * Sessão 4.20: o envio automático. Só o painel manda estas mensagens, e só elas mudam o que está guardado: nenhum método da bridge, tool do MCP,
 * content script ou página liga, prolonga, solta nem escolhe um nível. PANEL_AUTO_ON: {ms}, também para recomeçar a contar.
 */
export const PANEL_AUTO_ON = 'zap:panel:auto_on';
export const PANEL_AUTO_OFF = 'zap:panel:auto_off';
export const PANEL_AUTO_STOP = 'zap:panel:auto_stop';
export const PANEL_AUTO_RELEASE = 'zap:panel:auto_release';
/** O usuário viu que a lista de níveis estava estragada. */
export const PANEL_AUTO_ACCEPT_DAMAGE = 'zap:panel:auto_accept_damage';
/**
 * {chat, was, level} e, no cartão de um rascunho, id; na lista de níveis, kind. was é o nível que a tela mostrava: outro no meio recusa. Um nível
 * novo só nasce do cartão de um rascunho que ainda está na fila, com o nome que ele mostra.
 */
export const PANEL_SET_LEVEL = 'zap:panel:set_level';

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
  /** Sessão 4.20: os níveis das conversas, o auto mode e o parar tudo. */
  auto?: AutoState;
  /** Sessão 4.21: o que saiu sem clique, e por que as conversas em Confiança pedem o clique agora. */
  autoOut?: AutoOut;
}
export interface AutoOut {
  /** Da mais nova para a mais antiga: só a conversa, a hora e como terminou. */
  sent: AutoSentItem[];
  exposure: Exposure | null;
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
  /** Sessão 4.20: a escolha do envio automático. */
  auto?: AutoControl;
  /** Sessão 4.21. */
  autoOut?(): Promise<AutoOut>;
  pilot?: Pick<AutoGuard, 'userActed'>;
}

/** Sessão 4.21: o usuário resolveu o rascunho: a conversa dele não espera mais por algo que o agente tirou. */
async function acted(deps: PanelDeps, id: unknown, run: () => Promise<{ ok: true } | { ok: false; error: ProtocolError }>): Promise<PanelReply> {
  const d = deps.pilot ? (await deps.queue.state()).drafts.find((x) => x.id === id) : undefined;
  const r = await run();
  if (r.ok && d) deps.pilot!.userActed(d, false);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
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

/**
 * Sessão 4.20: as mensagens do envio automático. Só guardam a escolha do usuário: nenhuma aprova nem envia, e um rascunho que já estava no painel
 * continua pedindo o clique (sessão 4.21).
 */
async function handleAuto(m: { type?: unknown; id?: unknown; ms?: unknown; chat?: unknown; kind?: unknown; was?: unknown; level?: unknown }, auto: AutoControl, deps: PanelDeps): Promise<PanelReply | undefined> {
  const reply = (r: { ok: true } | { ok: false; error: ProtocolError }): PanelReply => (r.ok ? { ok: true } : { ok: false, error: r.error });
  switch (m.type) {
    case PANEL_AUTO_ON:
      return reply(await auto.turnOn(m.ms));
    case PANEL_AUTO_OFF:
      return reply(await auto.turnOff());
    case PANEL_AUTO_STOP:
      return reply(await auto.stopAll());
    case PANEL_AUTO_RELEASE:
      return reply(await auto.release());
    case PANEL_AUTO_ACCEPT_DAMAGE:
      return reply(await auto.acceptDamage());
    case PANEL_SET_LEVEL: {
      const { drafts } = await deps.queue.state();
      const { sends } = await deps.sends.state();
      const d = drafts.find((x) => x.id === m.id);
      const listed = m.id === undefined && m.was !== null && (m.kind === 'chat' || m.kind === 'number');
      if (typeof m.chat !== 'string' || (d ? d.chat !== m.chat : !listed)) {
        return { ok: false, error: { code: ErrorCode.BAD_REQUEST, message: 'O rascunho mudou ou saiu da fila; nenhum nível foi mudado.' } };
      }
      const ref = chatRefOf(d ?? { chat: m.chat, ...(m.kind === 'number' ? { newNumber: true as const } : {}) }, [...drafts, ...sends]);
      return reply(await auto.setLevel({ ref, was: m.was, level: m.level }));
    }
    default:
      return undefined;
  }
}

/** Atende uma mensagem do painel (o remetente já foi conferido). undefined: não é mensagem do painel. */
export async function handlePanelMessage(message: unknown, deps: PanelDeps): Promise<PanelReply | undefined> {
  if (typeof message !== 'object' || message === null) return undefined;
  const m = message as { type?: unknown; id?: unknown; text?: unknown; save?: unknown; part?: unknown; was?: unknown; gone?: unknown };
  // Sessão 4.20: desligar e parar valem sempre, também no meio de uma recarga.
  if (deps.auto && (m.type === PANEL_AUTO_OFF || m.type === PANEL_AUTO_STOP)) return handleAuto(m, deps.auto, deps);
  if (m.type !== PANEL_GET && deps.keeper?.closing()) {
    // A cópia da fila já saiu: uma mudança agora se perderia.
    return { ok: false, error: { code: ErrorCode.BUSY, message: 'A extensão está se recarregando; tente de novo em alguns segundos. Nada mudou.' } };
  }
  switch (m.type) {
    case PANEL_GET: {
      const s = await deps.queue.state();
      const sends = await deps.sends.state();
      const queueNotice = await deps.keeper?.notice().catch(() => undefined);
      const auto = await deps.auto?.state();
      const autoOut = await deps.autoOut?.().catch(() => undefined);
      return {
        ok: true,
        snapshot: {
          conn: deps.getConn(), drafts: s.drafts, ...(s.lastAccept ? { lastAccept: s.lastAccept } : {}), sends, ...(queueNotice ? { queueNotice } : {}),
          ...(auto ? { auto } : {}), ...(autoOut ? { autoOut } : {}),
        },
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
      return acted(deps, m.id, () => deps.accept(m.id));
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
    case PANEL_DISCARD:
      return acted(deps, m.id, () => deps.queue.discard(m.id));
    case PANEL_DISMISS: {
      const r = await deps.queue.dismiss(m.id);
      return r.ok ? { ok: true } : r;
    }
    case PANEL_SET_SAVE_CONTACT: {
      const r = await deps.queue.setSaveContact(m.id, m.save);
      return r.ok ? { ok: true } : r;
    }
    default:
      return deps.auto ? handleAuto(m, deps.auto, deps) : undefined;
  }
}
