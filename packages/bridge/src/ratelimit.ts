import {
  ActionWindows, BRIDGE_RATE_MAX_PER_HOUR, BRIDGE_RATE_MAX_PER_MINUTE, BRIDGE_RATE_PER_HOUR, BRIDGE_RATE_PER_MINUTE, CLEANUP_METHODS,
  MIN_RATE_LIMIT, flowSteps, isCountedAction, rateLimitedMessage,
} from '@zap/shared';
import type { RateLimits, RateRefusal, RateWindowName } from '@zap/shared';

/** Por quanto tempo a bridge lembra uma chamada de tool que já começou (um fluxo inteiro leva bem menos). */
export const CALL_TTL_MS = 10 * 60_000;
/** No máximo quantas chamadas lembra (as mais antigas saem primeiro). */
export const MAX_CALL_IDS = 1_000;
/**
 * Rede de segurança: uma chamada sem nenhum RPC há este tempo deixa de reservar os passos que faltam. O normal é o fim da chamada
 * soltar a reserva na hora (end: o MCP avisa em CALL_END_PATH quando a tool termina, e a bridge no fim do aceite e do envio do
 * painel); este prazo só vale quando o aviso não chega (o MCP caiu ou a bridge estava fora do ar). Cada RPC tem timeout de 30 s e
 * a maior espera entre dois RPCs de um fluxo é a conferência da remarcação (3 s).
 */
export const FLOW_IDLE_MS = 60_000;

/**
 * Para parar a bridge (sessão 0.7), uma chamada sem fim avisado conta como aberta por este tempo desde o começo do último RPC. Mais que o
 * FLOW_IDLE_MS, com folga: o maior intervalo dentro de uma tool (o download_audio espera o arquivo) passa de 50 s.
 */
export const OPEN_CALL_MS = 3 * 60_000;

export type AdmissionKind = 'start' | 'continuation';
export type Admission =
  | { ok: true; counted: false }
  | { ok: true; counted: true; kind: AdmissionKind }
  | { ok: false; kind: AdmissionKind; refusal: RateRefusal; message: string };

/** Uma chamada de tool que já começou. */
interface CallState {
  startedAt: number;
  lastAt: number;
  /** RPCs contados da chamada até agora. */
  steps: number;
  /** Passos que a tool pode precisar (flowSteps). */
  budget: number;
  /** O MCP avisou que a chamada terminou (end). */
  ended?: boolean;
}

/**
 * Confere e normaliza os limites: inteiros de MIN_RATE_LIMIT (o maior fluxo tem que caber) até BRIDGE_RATE_MAX_PER_* (a metade
 * da trava da extensão, que não conhece fluxos).
 */
export function normalizeLimits(limits: Partial<RateLimits> = {}): RateLimits {
  const out = { perMinute: limits.perMinute ?? BRIDGE_RATE_PER_MINUTE, perHour: limits.perHour ?? BRIDGE_RATE_PER_HOUR };
  const max: RateLimits = { perMinute: BRIDGE_RATE_MAX_PER_MINUTE, perHour: BRIDGE_RATE_MAX_PER_HOUR };
  for (const name of ['perMinute', 'perHour'] as const) {
    const v = out[name];
    if (!Number.isSafeInteger(v) || v < MIN_RATE_LIMIT || v > max[name]) {
      throw new Error('Limite de ritmo inválido (' + name + '): use um inteiro de ' + MIN_RATE_LIMIT + ' a ' + max[name] + '.');
    }
  }
  return out;
}

/**
 * Limite de ritmo da bridge (puro; o relógio é injetável). Conta os RPCs que agem no WhatsApp (isCountedAction) em janelas
 * deslizantes de 1 minuto e 1 hora. Uma chamada de tool do MCP faz vários RPCs com o mesmo id (header X-Zap-Call) e diz a tool
 * (X-Zap-Tool):
 * - o primeiro RPC de um id (ou um RPC sem id) é um COMEÇO. Ele precisa de vaga para todos os passos da tool (flowSteps) além dos
 *   já reservados pelas chamadas ativas: usadas + reservadas + passos <= limite, nas duas janelas. Uma chamada está ativa enquanto
 *   fez menos passos que os da tool e o último RPC dela foi há menos de FLOW_IDLE_MS; ela reserva os passos que faltam;
 * - um RPC de um id que já começou é uma CONTINUAÇÃO: passa com usadas + 1 <= limite (gasta a própria reserva);
 * - cancel_quote e clear_draft (desfazem uma mudança nossa) nunca são recusados: passam sempre, contam nas janelas e valem como
 *   continuação (gastam a reserva da chamada, se ela for conhecida);
 * - quando a tool termina, end(id) solta na hora os passos que ela não usou: a chamada deixa de reservar (um RPC que ainda chegue
 *   com o id é continuação, sem reservar de novo). Sem o end, a reserva acaba sozinha depois de FLOW_IDLE_MS parada.
 * Assim a bridge nunca corta no meio um fluxo que deixou começar, nem quando dois começam juntos. Só chame admit para um pedido
 * que vai mesmo para a extensão: quem passa é contado na hora.
 */
export class BridgeRateLimiter {
  readonly limits: RateLimits;
  private readonly windows: ActionWindows;
  /** id da chamada -> estado (ordem de inserção = ordem de início). */
  private readonly calls = new Map<string, CallState>();
  private readonly maxCallIds: number;

  constructor(
    limits: Partial<RateLimits> = {},
    private readonly now: () => number = Date.now,
    /** Teto de ids lembrados (testes; com os limites permitidos ele nem é alcançado em 10 min). */
    opts: { maxCallIds?: number } = {},
  ) {
    this.maxCallIds = opts.maxCallIds ?? MAX_CALL_IDS;
    this.limits = normalizeLimits(limits);
    this.windows = new ActionWindows(this.limits);
  }

  private pruneCalls(t: number): void {
    for (const [id, c] of this.calls) {
      if (c.startedAt > t - CALL_TTL_MS) break;
      this.calls.delete(id);
    }
  }

  private remember(id: string, state: CallState): void {
    this.calls.delete(id);
    this.calls.set(id, state);
    while (this.calls.size > this.maxCallIds) {
      const oldest = this.calls.keys().next().value;
      if (oldest === undefined) break;
      this.calls.delete(oldest);
    }
  }

  /** Passos reservados agora pelas chamadas ativas (as que ainda podem precisar de passos e não estão paradas). */
  private reservedAt(t: number): number {
    let reserved = 0;
    for (const c of this.calls.values()) {
      if (c.steps < c.budget && t - c.lastAt < FLOW_IDLE_MS) reserved += c.budget - c.steps;
    }
    return reserved;
  }

  /** Decide (e, se passar, conta) um RPC. callId e tool: os headers X-Zap-Call e X-Zap-Tool, já validados. */
  admit(method: string, callId?: string, tool?: string): Admission {
    if (!isCountedAction(method)) return { ok: true, counted: false };
    const t = this.now();
    this.pruneCalls(t);
    const known = callId !== undefined ? this.calls.get(callId) : undefined;
    const cleanup = CLEANUP_METHODS.has(method);
    const kind: AdmissionKind = cleanup || known ? 'continuation' : 'start';
    if (!cleanup) {
      const steps = flowSteps(tool);
      const need = kind === 'start' ? this.reservedAt(t) + steps : 1;
      const refusal = this.windows.check(t, need);
      if (refusal) {
        return { ok: false, kind, refusal, message: rateLimitedMessage('bridge', refusal, kind === 'start' ? steps : undefined) };
      }
    }
    this.windows.record(t);
    if (known) {
      known.steps++;
      known.lastAt = t;
    } else if (kind === 'start' && callId !== undefined) {
      this.remember(callId, { startedAt: t, lastAt: t, steps: 1, budget: flowSteps(tool) });
    }
    return { ok: true, counted: true, kind };
  }

  /**
   * Fim da chamada de tool callId: solta na hora a reserva dos passos que ela não usou e devolve quantos foram soltos. Id
   * desconhecido (ou já esquecido), fim repetido, chamada que já usou todos os passos ou parada há FLOW_IDLE_MS: 0, nada a soltar.
   * As janelas não mudam (o que foi contado continua contado). Depois do fim, a chamada nunca mais reserva: um RPC que ainda
   * chegue com o id é continuação (usadas + 1 <= limite), nunca um começo novo.
   */
  end(callId: string): number {
    const t = this.now();
    this.pruneCalls(t);
    const c = this.calls.get(callId);
    if (!c) return 0;
    const released = c.steps < c.budget && t - c.lastAt < FLOW_IDLE_MS ? c.budget - c.steps : 0;
    // Terminada: sem passos a reservar, nem se um RPC atrasado a "acordar" (steps só cresce).
    c.budget = Math.min(c.budget, c.steps);
    c.ended = true;
    return released;
  }

  /** Os instantes contados na última hora, para guardar quando a bridge para. */
  snapshot(): number[] {
    return this.windows.snapshot();
  }

  /** Volta a contar as ações de antes de um reinício. Instantes no futuro (relógio que voltou) não contam: prenderiam as vagas. */
  restore(raw: unknown): void {
    if (!Array.isArray(raw)) return;
    const t = this.now();
    this.windows.restore(raw.filter((s) => typeof s === 'number' && s <= t), t);
  }

  /** Ações contadas na janela agora (testes e diagnóstico). */
  used(window: RateWindowName): number {
    return this.windows.used(window, this.now());
  }

  /** Passos reservados agora (testes e diagnóstico). */
  reserved(): number {
    const t = this.now();
    this.pruneCalls(t);
    return this.reservedAt(t);
  }

  /**
   * Chamadas de tool que começaram e não avisaram o fim, com um RPC há menos de OPEN_CALL_MS: podem mandar mais passos (também as que
   * já fizeram todos os reservados, como o triage_unread em várias passagens). A bridge não para com uma delas aberta (sessão 0.7).
   */
  openCalls(): number {
    const t = this.now();
    let open = 0;
    for (const c of this.calls.values()) if (!c.ended && t - c.lastAt < OPEN_CALL_MS) open++;
    return open;
  }

  /** Quantas chamadas a bridge lembra agora (testes). */
  rememberedCalls(): number {
    this.pruneCalls(this.now());
    return this.calls.size;
  }
}
