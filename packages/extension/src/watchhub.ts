import { WATCH_PORT_PREFIX, watchEventSchema } from '@zap/shared';
import type { WatchEvent } from '@zap/shared';
import type { Heard, Listening } from './listening';

/**
 * As observações abertas (sessão 1.8), no service worker: liga a porta de cada content script (watch.ts) à conexão com a bridge. Nada é
 * guardado: se o worker morre, as portas caem e as observações param; se a conexão com a bridge cai, a espera acabou por lá, e closeAll as para.
 * Módulo puro: a porta e o envio são injetados.
 */
export interface HubPort {
  name: string;
  disconnect(): void;
  onMessage: { addListener(fn: (message: unknown) => void): void };
  onDisconnect: { addListener(fn: () => void): void };
}

export interface WatchHub {
  /** A bridge pediu esta observação: a porta dela é aceita quando chegar. */
  expect(id: string, heard: Heard): void;
  connect(port: HubPort): void;
  /** Acaba com uma (a espera terminou); false se ela não existe mais. */
  stop(id: string): boolean;
  closeAll(): void;
  open(): number;
}

export function createWatchHub(send: (id: string, event: WatchEvent) => void, listening?: Pick<Listening, 'start' | 'end'>): WatchHub {
  const watches = new Map<string, HubPort | null>();
  const drop = (id: string): void => {
    watches.delete(id);
    listening?.end(id);
  };
  function stop(id: string): boolean {
    const port = watches.get(id);
    if (port === undefined) return false;
    drop(id);
    port?.disconnect();
    return true;
  }
  return {
    expect(id, heard) {
      watches.set(id, null);
      listening?.start(id, heard);
    },
    connect(port) {
      const id = port.name.slice(WATCH_PORT_PREFIX.length);
      // Só a que a bridge pediu nesta conexão, uma vez: qualquer outra (de antes de o worker reiniciar) para aqui.
      if (!port.name.startsWith(WATCH_PORT_PREFIX) || watches.get(id) !== null) return port.disconnect();
      watches.set(id, port);
      port.onMessage.addListener((message) => {
        const event = watchEventSchema.safeParse(message);
        if (event.success && watches.get(id) === port) send(id, event.data);
      });
      // A página fechou, recarregou ou foi descartada (o nosso próprio disconnect não passa por aqui).
      port.onDisconnect.addListener(() => {
        if (watches.get(id) !== port) return;
        drop(id);
        send(id, { kind: 'end', reason: 'gone' });
      });
    },
    stop,
    closeAll() {
      for (const id of [...watches.keys()]) stop(id);
    },
    open: () => watches.size,
  };
}
