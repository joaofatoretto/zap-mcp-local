/**
 * O que o agente está escutando (sessão 1.9), para quem precisa saber disso dentro da extensão (o auto mode das sessões 4.20 a 4.22): qualquer
 * mensagem, ou quais conversas. Quem escreve numa conversa escutada pode tentar induzir o agente, e isso vale também logo depois do aviso, quando
 * a observação já parou e ele está lendo e propondo: por isso o recently também conta as que acabaram há pouco.
 * Módulo puro; os nomes ficam só no storage.session (memória), para um reinício do service worker não apagar o que acabou de ser escutado.
 */
export interface Heard {
  /** Qualquer mensagem nova. */
  any: boolean;
  /** As conversas nomeadas. */
  chats: string[];
}

interface Entry extends Heard {
  endedAt: number | null;
}

export interface Listening {
  start(id: string, heard: Heard): void;
  end(id: string): void;
  /** Agora mesmo. */
  now(): Heard;
  /** Agora ou nos últimos ms. */
  recently(ms: number): Promise<Heard>;
}

/** Guarda as que acabaram por este tempo: o máximo que dá para perguntar. */
export const HEARD_KEEP_MS = 24 * 60 * 60_000;
export const HEARD_KEY = 'heardChats';

/** Está escutando qualquer mensagem, ou alguém para quem trusted dá false? */
export const listensBeyond = (heard: Heard, trusted: (chat: string) => boolean): boolean => heard.any || heard.chats.some((c) => !trusted(c));

const isEntry = (v: unknown): v is Entry => {
  const e = v as Partial<Entry> | null;
  return typeof e === 'object' && e !== null && typeof e.any === 'boolean' && Array.isArray(e.chats) && e.chats.every((c) => typeof c === 'string') &&
    (e.endedAt === null || typeof e.endedAt === 'number');
};

const merge = (list: readonly Heard[]): Heard => ({ any: list.some((h) => h.any), chats: [...new Set(list.flatMap((h) => h.chats))] });

export function createListening(d: { now(): number; load(): Promise<unknown>; save(entries: unknown): Promise<void> }): Listening {
  const live = new Map<string, Heard>();
  let past: Entry[] = [];
  const loaded = d.load().then((raw) => {
    // As que estavam abertas quando o worker morreu acabaram com ele: valem como acabadas agora.
    if (!Array.isArray(raw)) return;
    past = [...raw.filter(isEntry).map((e) => ({ ...e, endedAt: e.endedAt ?? d.now() })), ...past];
    save();
  }).catch(() => undefined);
  let saving: Promise<unknown> = loaded;
  function save(): void {
    saving = saving.then(() => {
      past = past.filter((e) => e.endedAt! > d.now() - HEARD_KEEP_MS);
      return d.save([...past, ...[...live.values()].map((h) => ({ ...h, endedAt: null }))]);
    }).catch(() => undefined);
  }
  return {
    start(id, heard) {
      live.set(id, heard);
      save();
    },
    end(id) {
      const heard = live.get(id);
      if (!heard) return;
      live.delete(id);
      // A mesma escuta recomeça a cada aviso: só a última conta.
      const same = JSON.stringify([heard.any, heard.chats]);
      past = [...past.filter((e) => JSON.stringify([e.any, e.chats]) !== same), { ...heard, endedAt: d.now() }];
      save();
    },
    now: () => merge([...live.values()]),
    async recently(ms) {
      await loaded;
      return merge([...live.values(), ...past.filter((e) => e.endedAt! >= d.now() - ms)]);
    },
  };
}
