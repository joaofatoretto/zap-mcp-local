import { ActionWindows, CLEANUP_METHODS, EXTENSION_RATE_PER_HOUR, EXTENSION_RATE_PER_MINUTE, rateLimitedMessage } from '@zap/shared';
import type { RateLimits } from '@zap/shared';

/**
 * Trava de segurança do limite de ritmo, no service worker (sessão 2.2): as mesmas janelas da bridge (1 minuto e 1 hora), com
 * limites mais altos (EXTENSION_RATE_PER_MINUTE e EXTENSION_RATE_PER_HOUR, o dobro do máximo da bridge) e sem a lógica de fluxos.
 * Só pega o que passar da bridge (outra bridge, bridge com defeito). Recusa antes de mandar qualquer coisa ao content script. As
 * limpezas (CLEANUP_METHODS: cancel_quote, clear_draft) nunca são recusadas, mas contam.
 */
export interface ActionLimiter {
  /** Conta uma ação agora, se couber nas duas janelas (uma limpeza passa sempre); senão devolve a mensagem do RATE_LIMITED. */
  take(method?: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

/** Onde os instantes ficam guardados (chrome.storage.session no service worker), para o reinício do worker não zerar a conta. */
export interface StampStore {
  load(): Promise<unknown>;
  save(stamps: number[]): Promise<void> | void;
}

export function createExtensionLimiter(opts: { now?: () => number; store?: StampStore; limits?: Partial<RateLimits> } = {}): ActionLimiter {
  const now = opts.now ?? Date.now;
  const windows = new ActionWindows({
    perMinute: opts.limits?.perMinute ?? EXTENSION_RATE_PER_MINUTE,
    perHour: opts.limits?.perHour ?? EXTENSION_RATE_PER_HOUR,
  });
  const store = opts.store;
  // Carrega uma vez só (no primeiro pedido). No máximo uns 3600 números: cabe com folga no storage.session.
  let loaded: Promise<void> | undefined;
  const ensureLoaded = (): Promise<void> =>
    (loaded ??= (async () => {
      if (!store) return;
      try {
        windows.restore(await store.load(), now());
      } catch {
        // Armazenamento indisponível: começa a contar do zero.
      }
    })());
  return {
    async take(method) {
      await ensureLoaded();
      // Daqui até o record não há await: dois pedidos ao mesmo tempo não passam juntos pela mesma vaga.
      const t = now();
      const refusal = method !== undefined && CLEANUP_METHODS.has(method) ? null : windows.check(t, 1);
      if (refusal) return { ok: false, message: rateLimitedMessage('extensão', refusal) };
      windows.record(t);
      if (store) {
        try {
          void Promise.resolve(store.save(windows.snapshot())).catch(() => {});
        } catch {
          // Falha ao guardar: a conta continua em memória.
        }
      }
      return { ok: true };
    },
  };
}
