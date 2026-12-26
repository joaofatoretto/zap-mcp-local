/**
 * O que o agente está escutando ou leu há pouco (sessões 1.9 e 4.21), para o envio automático decidir: qualquer mensagem, ou quais conversas. Quem
 * escreve numa delas pode tentar induzir o agente a mandar algo a outra pessoa, e isso vale também depois, porque o que ele leu continua com ele:
 * por isso contam também as que acabaram há pouco (exposure).
 * - Escutar: as observações da lista (watchhub.ts). Ler: o que um pedido da bridge que não é passo do painel traz de conversas (background.ts).
 * - Os nomes ficam só no storage.session (memória), para um reinício do service worker não apagar o que acabou de ser escutado. No storage.local fica
 *   só uma hora (o mark), porque uma recarga da extensão ou o Chrome fechado apagam o resto: aí a resposta é "não dá para saber", e não "ninguém".
 * Módulo puro.
 */
export interface Heard {
  /** Qualquer mensagem nova. */
  any: boolean;
  /** As conversas nomeadas. */
  chats: string[];
}

/** read: lido, e não escutado. unknown: a extensão reiniciou, e o que veio antes se perdeu. */
type How = 'read' | 'unknown';
interface Entry extends Heard {
  endedAt: number | null;
  how?: How;
}

/** Por que as de Confiança pedem o clique agora. until: até quando, se nada mais acontecer; ausente: enquanto ele escuta. */
export interface Exposure {
  how: 'listening' | How;
  until?: number;
}

export interface Listening {
  start(id: string, heard: Heard): void;
  end(id: string): void;
  /** O agente leu estas conversas agora (sessão 4.21). */
  read(heard: Heard): void;
  /** Agora mesmo. */
  now(): Heard;
  /** Agora ou nos últimos ms. */
  recently(ms: number): Promise<Heard>;
  /** Agora ou nos últimos ms, algo além das conversas para quem trusted dá true (ou não dá para saber)? null: não. */
  exposure(ms: number, trusted: (chat: string) => boolean): Promise<Exposure | null>;
}

/** Guarda as que acabaram por este tempo: o máximo que dá para perguntar. */
export const HEARD_KEEP_MS = 24 * 60 * 60_000;
export const HEARD_KEY = 'heardChats';
/** chrome.storage.local: {at, live}, a última vez que o agente escutou ou leu algo, sem nomes. */
export const HEARD_MARK_KEY = 'heardMark';

/** Está escutando qualquer mensagem, ou alguém para quem trusted dá false? */
export const listensBeyond = (heard: Heard, trusted: (chat: string) => boolean): boolean => heard.any || heard.chats.some((c) => !trusted(c));

const isEntry = (v: unknown): v is Entry => {
  const e = v as Partial<Entry> | null;
  return typeof e === 'object' && e !== null && typeof e.any === 'boolean' && Array.isArray(e.chats) && e.chats.every((c) => typeof c === 'string') &&
    (e.endedAt === null || typeof e.endedAt === 'number') && (e.how === undefined || e.how === 'read' || e.how === 'unknown');
};

const merge = (list: readonly Heard[]): Heard => ({ any: list.some((h) => h.any), chats: [...new Set(list.flatMap((h) => h.chats))] });

export function createListening(d: {
  now(): number; load(): Promise<unknown>; save(entries: unknown): Promise<void>;
  /** Sessão 4.21: a hora no storage.local. Sem eles, uma sessão nova começa como "ninguém". */
  loadMark?(): Promise<unknown>; saveMark?(mark: { at: number; live: boolean }): Promise<void>;
  /** Algo passou a contar agora (sem await antes: quem decide um envio neste instante precisa saber). */
  onHeard?(): void;
}): Listening {
  const live = new Map<string, Heard>();
  let past: Entry[] = [];
  /** Uma sessão nova da extensão: vale a última hora conhecida; sem ela (ou com uma escuta aberta), agora. */
  const newSession = async (): Promise<void> => {
    if (!d.loadMark) return;
    const mark = await d.loadMark().catch(() => undefined) as { at?: unknown; live?: unknown } | undefined;
    const known = typeof mark?.at === 'number' && Number.isFinite(mark.at) && mark.live === false && mark.at <= d.now();
    // Regravada agora: o próximo começo sabe até quando esta sessão não sabia, e uma que não se consegue gravar também não se pode acreditar.
    await writeMark(known ? mark.at as number : d.now());
    past = [{ any: true, chats: [], how: 'unknown', endedAt: known && !unmarked ? mark.at as number : d.now() }, ...past];
    save();
  };
  const loaded = d.load().then((raw) => {
    if (raw === undefined || (d.loadMark && !Array.isArray(raw))) return newSession();
    // As que estavam abertas quando o worker morreu acabaram com ele: valem como acabadas agora.
    if (!Array.isArray(raw)) return undefined;
    past = [...raw.filter(isEntry).map((e) => ({ ...e, endedAt: e.endedAt ?? d.now() })), ...past];
    save();
    // Alguma estragada: também não dá para saber.
    if (!raw.every(isEntry)) return newSession();
    // O worker de antes pode ter morrido sem conseguir gravar a hora.
    return past.some((e) => e.how !== 'unknown') ? writeMark() : undefined;
  }, newSession).catch(() => undefined);
  let saving: Promise<unknown> = loaded;
  function save(): void {
    saving = saving.then(() => {
      past = past.filter((e) => e.endedAt! > d.now() - HEARD_KEEP_MS);
      return d.save([...past, ...[...live.values()].map((h) => ({ ...h, endedAt: null }))]);
    }).catch(() => undefined);
  }
  /** A hora no disco não é a de agora: se a extensão se recarregasse, ela não saberia que não sabe. Até conseguir gravar, vale "não dá para saber". */
  let unmarked = false;
  let marking: Promise<void> = Promise.resolve();
  /** at: a hora conhecida, se nada foi escutado nem lido nesta sessão. Uma gravação de cada vez, com o que vale na vez dela: a última é a que fica. */
  function writeMark(at = d.now()): Promise<void> {
    if (!d.saveMark) return Promise.resolve();
    return (marking = marking.then(async () => {
      const heard = past.filter((e) => e.how !== 'unknown').map((e) => e.endedAt!);
      try {
        await d.saveMark!({ at: live.size > 0 ? d.now() : heard.length > 0 ? Math.max(...heard) : at, live: live.size > 0 });
        unmarked = false;
      } catch {
        unmarked = true;
      }
    }));
  }
  /** Depois de algo ser escutado ou lido: o disco fica sabendo quando, e quem espera para enviar também. */
  function heardNow(): void {
    void writeMark();
    d.onHeard?.();
  }
  const add = (e: Entry): void => {
    // A mesma escuta recomeça a cada aviso, e a mesma conversa é lida várias vezes: só a última conta.
    const same = (x: Entry): boolean => JSON.stringify([x.any, x.chats, x.how]) === JSON.stringify([e.any, e.chats, e.how]);
    past = [...past.filter((x) => !same(x)), e];
    save();
  };
  return {
    start(id, heard) {
      live.set(id, heard);
      save();
      heardNow();
    },
    end(id) {
      const heard = live.get(id);
      if (!heard) return;
      live.delete(id);
      add({ ...heard, endedAt: d.now() });
      heardNow();
    },
    read(heard) {
      add({ ...heard, endedAt: d.now(), how: 'read' });
      heardNow();
    },
    now: () => merge([...live.values()]),
    async recently(ms) {
      await loaded;
      return merge([...live.values(), ...past.filter((e) => e.endedAt! >= d.now() - ms)]);
    },
    async exposure(ms, trusted) {
      await loaded;
      // Antes de qualquer resposta: também é por aqui que o alarme tenta gravar de novo (background.ts), inclusive no meio de uma escuta.
      if (unmarked) await writeMark();
      if ([...live.values()].some((h) => listensBeyond(h, trusted))) return { how: 'listening' };
      if (unmarked) return { how: 'unknown', until: d.now() + ms };
      const last = past.filter((e) => e.endedAt! >= d.now() - ms && listensBeyond(e, trusted)).sort((a, b) => b.endedAt! - a.endedAt!)[0];
      return last ? { how: last.how ?? 'listening', until: last.endedAt! + ms } : null;
    },
  };
}
