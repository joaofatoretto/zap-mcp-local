// Limite de ritmo (sessão 2.2): janelas deslizantes de 1 minuto e 1 hora, puras (o relógio vem de quem chama).
// Usado pela bridge (com a lógica de fluxos, em packages/bridge/src/ratelimit.ts) e pela extensão (a trava de segurança).

export const RATE_MINUTE_MS = 60_000;
export const RATE_HOUR_MS = 3_600_000;
export type RateWindowName = 'minuto' | 'hora';

export interface RateLimits {
  perMinute: number;
  perHour: number;
}

/** Por que uma ação foi recusada: a janela, o limite dela e quanto falta (ms) para abrir a vaga pedida. */
export interface RateRefusal {
  window: RateWindowName;
  limit: number;
  retryAfterMs: number;
}

/** Nunca guarda mais que isto (proteção contra um armazenamento corrompido). */
const MAX_STAMPS = 10_000;

/**
 * Os instantes (ms) das ações contadas na última hora, em ordem. Uma ação conta numa janela enquanto
 * instante > agora - janela; a vaga dela abre em instante + janela.
 */
export class ActionWindows {
  private stamps: number[] = [];

  constructor(readonly limits: RateLimits) {}

  private prune(now: number): void {
    const from = now - RATE_HOUR_MS;
    let i = 0;
    while (i < this.stamps.length && (this.stamps[i] as number) <= from) i++;
    if (i > 0) this.stamps.splice(0, i);
  }

  private inWindow(windowMs: number, now: number): number[] {
    const from = now - windowMs;
    return this.stamps.filter((t) => t > from);
  }

  /** Quantas ações contam na janela agora. */
  used(window: RateWindowName, now: number): number {
    this.prune(now);
    return this.inWindow(window === 'minuto' ? RATE_MINUTE_MS : RATE_HOUR_MS, now).length;
  }

  /**
   * Cabem mais need ações agora nas duas janelas? null se cabem; senão a recusa da janela que demora mais para abrir
   * as vagas (retryAfterMs é quando a need-ésima vaga abre).
   */
  check(now: number, need: number): RateRefusal | null {
    this.prune(now);
    let worst: RateRefusal | null = null;
    const windows: [RateWindowName, number, number][] = [
      ['minuto', RATE_MINUTE_MS, this.limits.perMinute],
      ['hora', RATE_HOUR_MS, this.limits.perHour],
    ];
    for (const [window, ms, limit] of windows) {
      const inside = this.inWindow(ms, now);
      const over = inside.length + need - limit;
      if (over <= 0) continue;
      // Para caber, as over ações mais antigas da janela têm que sair dela.
      const t = inside[over - 1];
      const retryAfterMs = t === undefined ? ms : Math.max(1, t + ms - now);
      if (!worst || retryAfterMs > worst.retryAfterMs) worst = { window, limit, retryAfterMs };
    }
    return worst;
  }

  /** Registra uma ação contada agora. */
  record(now: number): void {
    this.prune(now);
    const last = this.stamps[this.stamps.length - 1];
    this.stamps.push(now);
    // Relógio que voltou: mantém a ordem.
    if (last !== undefined && now < last) this.stamps.sort((a, b) => a - b);
  }

  /** Cópia dos instantes da última hora (para guardar). */
  snapshot(): number[] {
    return [...this.stamps];
  }

  /** Recarrega instantes guardados (ignora o que não for número ou já tiver saído da hora). */
  restore(raw: unknown, now: number): void {
    if (!Array.isArray(raw)) return;
    const from = now - RATE_HOUR_MS;
    const valid = raw.filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > from);
    this.stamps = [...this.stamps, ...valid].sort((a, b) => a - b).slice(-MAX_STAMPS);
  }
}

/** Segundos inteiros (pelo menos 1) até a vaga abrir. */
export function retryAfterSeconds(r: RateRefusal): number {
  return Math.max(1, Math.ceil(r.retryAfterMs / 1000));
}

/**
 * Mensagem de erro do RATE_LIMITED (pt-BR): quem recusou, a janela e o limite, em quantos segundos abre a vaga e que nada foi
 * feito. reserve: a recusa foi no começo de uma ação nova, que precisa de folga para reserve passos (bridge).
 */
export function rateLimitedMessage(who: 'bridge' | 'extensão', r: RateRefusal, reserve?: number): string {
  const per = r.window === 'minuto' ? 'por minuto' : 'por hora';
  const whoText = who === 'bridge' ? 'Limite de ritmo da bridge' : 'Limite de ritmo da extensão (a trava de segurança dentro do Chrome)';
  const reserveText = reserve !== undefined
    ? ', e uma ação nova só começa com folga para os ' + reserve + ' passos que ela pode precisar (para nunca parar no meio)'
    : '';
  return (
    whoText + ' atingido na janela de 1 ' + r.window + ': no máximo ' + r.limit + ' ações ' + per + reserveText + '. ' +
    'Há vaga de novo em ' + retryAfterSeconds(r) + ' s. Nada foi feito nesta chamada.'
  );
}
