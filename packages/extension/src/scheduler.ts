import { SEND_TIMER_MAX_MS, SEND_TIMER_SLACK_MS } from '@zap/shared';
import type { DraftPayload } from '@zap/shared';
import type { ConnectionStatus, SendReply } from './connection';
import type { TickContext, TickResult } from './sends';

/**
 * A ligação do agendador de envios (sessão 4.1): a fila decide se um envio começa agora (tick); este módulo só chama o tick nos
 * momentos certos e guarda o timer até o próximo instante útil. Quem chama kick: a mudança de status da conexão, o alarme de 30 s
 * (que acorda o worker), cada ação do painel, o fim de um aceite e o carregamento do worker; o próprio agendador chama de novo
 * quando um envio que ele começou termina. Módulo puro: a fila, a conexão, o relógio e os timers são injetados, para testar sem o
 * Chrome (o background.ts só faz a cola com o chrome.*).
 */

/** O teto da espera de um timer e a folga depois do instante pedido moram em @zap/shared (sendconfig.ts). */
export const MAX_SEND_TIMER_MS = SEND_TIMER_MAX_MS;
export { SEND_TIMER_SLACK_MS };

export interface SendSchedulerDeps {
  /** A fila de envios aprovados (só o tick). */
  sends: { tick(ctx: TickContext): Promise<TickResult> };
  /** O status atual da conexão com a bridge (só o state conta). */
  getStatus(): Pick<ConnectionStatus, 'state'>;
  /** Um aceite do painel está em andamento (fila de rascunhos). */
  acceptBusy(): boolean;
  /** Manda o envio à bridge (Connection.sendApproved). */
  sendApproved(ticket: string, draft: DraftPayload, automatic?: true): Promise<SendReply>;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SendScheduler {
  /** Olha a fila agora: começa um envio se der e (re)arma o timer do próximo instante útil. Nunca lança. */
  kick(): Promise<void>;
}

export function createSendScheduler(deps: SendSchedulerDeps): SendScheduler {
  /** O único timer vivo: um novo sempre troca o anterior. */
  let timer: unknown;
  let armed = false;

  async function kick(): Promise<void> {
    let r: TickResult;
    try {
      r = await deps.sends.tick({
        connected: deps.getStatus().state === 'connected',
        acceptBusy: () => deps.acceptBusy(),
        send: (ticket, draft, automatic) => (automatic ? deps.sendApproved(ticket, draft, automatic) : deps.sendApproved(ticket, draft)),
      });
    } catch {
      return;
    }
    // Terminado o envio, o próximo (depois do intervalo) é agendado pelo wakeAt do tick seguinte.
    if (r.started) void r.started.done.then(kick, () => kick());
    if (r.wakeAt !== undefined) {
      if (armed) deps.clearTimeout(timer);
      const wait = Math.min(Math.max(0, r.wakeAt - deps.now()) + SEND_TIMER_SLACK_MS, MAX_SEND_TIMER_MS);
      armed = true;
      timer = deps.setTimeout(() => {
        armed = false;
        void kick();
      }, wait);
    }
  }

  return { kick };
}
