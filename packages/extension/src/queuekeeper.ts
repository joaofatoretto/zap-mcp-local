import { ErrorCode, QUEUE_BLOB_MAX, QUEUE_KEEP_MS } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import type { QueueReply } from './connection';
import type { DraftState } from './drafts';
import type { NumberCheck } from './numberchecks';
import type { SendState } from './sends';

/**
 * A fila do painel numa recarga da extensão (sessão 4.10). O chrome.storage.session, onde os rascunhos e os envios moram, é apagado
 * quando a extensão se recarrega (deploy:win) ou o Chrome fecha, e o texto nunca vai para o disco. Então, numa recarga pedida pela
 * bridge, o service worker sela a fila (AES-GCM) com uma chave feita na hora, deixa o texto selado na memória da bridge e só guarda no
 * chrome.storage.local a chave e contagens; o service worker novo gasta a chave (apagada do disco antes de tudo) e pega a fila de volta,
 * uma vez só.
 * - A bridge, o MCP e quem mais tiver o token não leem nem forjam a fila: só têm o texto selado, e a chave nunca passa por eles.
 * - Nada volta aprovado nem com bilhete (SendQueue.adopt), e nada volta duas vezes: a chave some antes de ser usada.
 * - O que não volta (recarga à mão, Chrome fechado, bridge reiniciada no meio) vira um aviso no painel, só com contagens.
 * Módulo puro: o storage, a conexão e o relógio são injetados, para testar sem o Chrome.
 */

/** chrome.storage.local: a chave da fila selada, só entre a recarga e o primeiro instante do service worker novo. */
export const QUEUE_HANDOFF_KEY = 'queueHandoff';
/** chrome.storage.local: quantos rascunhos e envios há no painel, para saber o que se perdeu. Só contagens. */
export const QUEUE_LEDGER_KEY = 'queueLedger';
/** chrome.storage.session: existe enquanto a sessão da extensão é a mesma (some com a fila). */
export const QUEUE_ALIVE_KEY = 'queueAlive';
/** chrome.storage.session: a chave já tirada do disco, esperando a bridge devolver a fila. */
export const QUEUE_PENDING_KEY = 'queuePending';
/** chrome.storage.session: o aviso do painel (QueueNotice). */
export const QUEUE_NOTICE_KEY = 'queueNotice';

export interface Counts {
  drafts: number;
  sends: number;
}
type Busy = { busy?: 'send' | 'accept' };
/** O que havia no painel (busy: um envio ou um aceite em andamento) e unread: o que já se perdeu e o usuário ainda não dispensou. */
type Ledger = Counts & Busy & { unread?: Counts & Busy };
/** busy: a cópia tem um envio ou um aceite que um service worker que morreu deixou no meio. */
type HandoffRecord = Counts & Busy & { ref: string; key: string; at: number };
/** O aviso do painel: esperando a bridge devolver a fila, ou o que voltou e o que se perdeu. */
export type QueueNotice =
  | ({ state: 'waiting'; at: number } & Counts)
  | ({ state: 'done'; at: number; restored: Counts; lost: Counts } & Busy);

export interface QueueSnapshot {
  drafts: DraftState;
  sends: SendState;
  checks: NumberCheck[];
  /** Sessão 4.21: as conversas que esperam o usuário sem ter rascunho no painel (autopilot.ts). */
  waiting?: string[];
}

export interface KeyValueStore {
  get(key: string): Promise<unknown>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface QueueKeeperDeps {
  local: KeyValueStore;
  session: KeyValueStore;
  /** As filas como estão agora (lidas depois de toda operação que já tinha começado). */
  snapshot(): Promise<QueueSnapshot>;
  /** Devolve às filas o que veio de volta; elas conferem tudo de novo e dizem quantos entraram. */
  adopt(raw: { drafts?: unknown; sends?: unknown; checks?: unknown; waiting?: unknown }): Promise<Counts>;
  /** Um aceite, um envio ou uma ação numa aba do WhatsApp está em andamento. */
  busy(): boolean;
  /** A bridge: fora do ar, conectada mas sem saber guardar a fila (um build anterior), ou pronta. */
  link(): 'offline' | 'unable' | 'ready';
  keep(ref: string, blob: string): Promise<QueueReply>;
  take(ref: string): Promise<QueueReply>;
  /** Agenda chrome.runtime.reload() para logo depois de a resposta sair. */
  reload(): void;
  now?(): number;
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

export interface QueueKeeper {
  /** Termina quando se sabe se a sessão da extensão é nova; as filas só são lidas e gravadas depois disso. */
  ready(): Promise<void>;
  /** A fila de rascunhos (ou a de envios) mudou: atualiza as contagens no disco. */
  noteDrafts(s: DraftState): void;
  noteSends(s: SendState): void;
  /** Conectou à bridge, ou passou um tempo: pega de volta a fila que estiver esperando. */
  settle(): Promise<void>;
  /** Recarrega a extensão com a fila guardada na bridge; recusa se algo está em andamento ou se a fila se perderia (force: vai assim mesmo). */
  reload(force?: boolean): Promise<Outcome<{ reloading: true; kept?: Counts }>>;
  /** A recarga já foi decidida: nenhuma ação nova começa (o que mudasse depois da cópia se perderia). */
  closing(): boolean;
  notice(): Promise<QueueNotice | undefined>;
  /** Sessão 4.21: algo do painel se perdeu, ou ainda está para voltar, ou não dá para saber: o que vinha antes numa conversa pode não estar mais à vista. */
  lost(): Promise<boolean>;
  dismissNotice(): Promise<void>;
}

/** Se a recarga não acontecer (não deveria), a extensão volta a aceitar ações depois disto. */
export const RELOAD_GIVE_UP_MS = 10_000;

const NONE: Counts = { drafts: 0, sends: 0 };
const some = (c: Counts): boolean => c.drafts > 0 || c.sends > 0;
const less = (a: Counts, b: Counts): Counts => ({ drafts: Math.max(0, a.drafts - b.drafts), sends: Math.max(0, a.sends - b.sends) });

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const asRecord = (raw: unknown): Record<string, unknown> => (typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {});
const parseCounts = (raw: unknown): Counts => {
  const r = asRecord(raw);
  return { drafts: isCount(r.drafts) ? r.drafts : 0, sends: isCount(r.sends) ? r.sends : 0 };
};
const parseBusy = (raw: unknown): Busy => {
  const v = asRecord(raw).busy;
  return v === 'send' || v === 'accept' ? { busy: v } : {};
};

function parseHandoff(raw: unknown): HandoffRecord | null {
  const r = asRecord(raw);
  return typeof r.ref === 'string' && /^[0-9a-f]{32}$/.test(r.ref) && typeof r.key === 'string' && typeof r.at === 'number' && isCount(r.drafts) && isCount(r.sends)
    ? { ref: r.ref, key: r.key, at: r.at, drafts: r.drafts, sends: r.sends, ...parseBusy(r) } : null;
}

export function parseQueueNotice(raw: unknown): QueueNotice | undefined {
  const r = asRecord(raw);
  if (typeof r.at !== 'number') return undefined;
  if (r.state === 'waiting') return { state: 'waiting', at: r.at, ...parseCounts(r) };
  return r.state === 'done' ? { state: 'done', at: r.at, restored: parseCounts(r.restored), lost: parseCounts(r.lost), ...parseBusy(r) } : undefined;
}

// Selo -------------------------------------------------------------------------------------------

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** O nome do texto guardado entra no selo: um texto de outra recarga não abre. */
const sealedAs = (ref: string, iv: Uint8Array<ArrayBuffer>): AesGcmParams => ({
  name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('zap-queue-1:' + ref),
});

/** Sela value com uma chave nova. O texto selado (iv + AES-GCM) vai para a bridge; a chave, nunca. */
export async function sealQueue(value: unknown): Promise<{ ref: string; key: string; blob: string }> {
  const ref = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt(sealedAs(ref, iv), key, new TextEncoder().encode(JSON.stringify(value))));
  const all = new Uint8Array(iv.length + sealed.length);
  all.set(iv);
  all.set(sealed, iv.length);
  return { ref, key: toBase64(raw), blob: toBase64(all) };
}

/** Abre o texto selado. Lança se ele foi mudado, se é de outra recarga ou se a chave não é a dele. */
export async function openQueue(ref: string, key: string, blob: string): Promise<unknown> {
  const all = fromBase64(blob);
  const k = await crypto.subtle.importKey('raw', fromBase64(key), 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(sealedAs(ref, all.slice(0, 12)), k, all.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ------------------------------------------------------------------------------------------------

export function createQueueKeeper(deps: QueueKeeperDeps): QueueKeeper {
  const now = deps.now ?? Date.now;
  /** O que há nas filas agora (sem o que ainda está para voltar). */
  let ledger: Counts = NONE;
  let draftsBusy = false;
  let sendsBusy = false;
  /** O que se perdeu e o usuário ainda não dispensou: também no disco, para o aviso sobreviver a outra recarga ou ao Chrome fechado. */
  let unread: Counts & Busy = NONE;
  let pending: HandoffRecord | undefined;
  let taking: Promise<void> | undefined;
  let closing = false;
  let writes: Promise<unknown> = Promise.resolve();

  /** Não deu para saber o que havia antes; e a última gravação das contagens falhou (settle tenta de novo). */
  let blind = false;
  let unwritten = false;
  const started = start().catch(() => {
    // Storage fora do ar: as filas seguem como sem este módulo.
    blind = true;
  });

  async function start(): Promise<void> {
    const before = asRecord(await deps.local.get(QUEUE_LEDGER_KEY));
    unread = { ...parseCounts(before.unread), ...parseBusy(before.unread) };
    if ((await deps.session.get(QUEUE_ALIVE_KEY)) === true) {
      // O mesmo service worker que dormiu e acordou: a fila está no storage.session, e uma chave que sobrou no disco não serve mais.
      pending = parseHandoff(await deps.session.get(QUEUE_PENDING_KEY)) ?? undefined;
      ledger = less(parseCounts(before), pending ?? NONE);
      sendsBusy = before.busy === 'send';
      draftsBusy = before.busy === 'accept';
      await deps.local.remove(QUEUE_HANDOFF_KEY);
      return;
    }
    let rec = parseHandoff(await deps.local.get(QUEUE_HANDOFF_KEY));
    try {
      // Antes de qualquer uso: a mesma chave nunca serve a dois service workers. Sem conseguir apagá-la, ela não é usada.
      await deps.local.remove(QUEUE_HANDOFF_KEY);
    } catch {
      rec = null;
    }
    if (rec && fresh(rec)) {
      const waiting: QueueNotice | null = some(rec) ? { state: 'waiting', at: now(), drafts: rec.drafts, sends: rec.sends } : null;
      await deps.session.set({ [QUEUE_ALIVE_KEY]: true, [QUEUE_PENDING_KEY]: rec, [QUEUE_NOTICE_KEY]: waiting });
      pending = rec;
      writeLedger();
    } else {
      addLoss(parseCounts(before), parseBusy(before));
      // O disco primeiro: se o service worker morrer aqui, o próximo ainda sabe o que se perdeu.
      writeLedger();
      await writes;
      await deps.session.set({ [QUEUE_ALIVE_KEY]: true, [QUEUE_NOTICE_KEY]: doneNotice(NONE) });
    }
  }

  function addLoss(lost: Counts, busy: Busy = {}): void {
    unread = { drafts: unread.drafts + lost.drafts, sends: unread.sends + lost.sends, ...parseBusy(unread), ...busy };
  }

  /** O aviso do que voltou agora e de tudo o que se perdeu e não foi dispensado. Rascunhos que voltaram iguais não pedem aviso. */
  function doneNotice(restored: Counts, extra: Counts & Busy = NONE): QueueNotice | null {
    const lost = { drafts: unread.drafts + extra.drafts, sends: unread.sends + extra.sends };
    const busy = { ...parseBusy(unread), ...parseBusy(extra) };
    return some(lost) || busy.busy || restored.sends > 0 ? { state: 'done', at: now(), restored, lost, ...busy } : null;
  }

  function fresh(rec: HandoffRecord): boolean {
    const age = now() - rec.at;
    return age >= 0 && age <= QUEUE_KEEP_MS;
  }

  const busyNow = (): Busy => (sendsBusy ? { busy: 'send' } : draftsBusy ? { busy: 'accept' } : {});

  /** As contagens do painel, mais as do que ainda está para voltar: se o Chrome fechar agora, é isso que se perdeu. */
  function writeLedger(): void {
    const next: Ledger = {
      drafts: ledger.drafts + (pending?.drafts ?? 0), sends: ledger.sends + (pending?.sends ?? 0),
      ...busyNow(),
      ...(some(unread) || unread.busy ? { unread } : {}),
    };
    writes = writes.then(() => deps.local.set({ [QUEUE_LEDGER_KEY]: next })).then(() => void (unwritten = false), () => void (unwritten = true));
  }

  function settle(): Promise<void> {
    if (taking) return taking;
    const run = (async () => {
      await started;
      if (unwritten) writeLedger();
      const p = pending;
      if (!p) return;
      let reply: QueueReply = { ok: true };
      if (fresh(p)) {
        const link = deps.link();
        if (link === 'offline') return;
        // A conexão caiu no meio: pede de novo na próxima. (Se a bridge já tinha entregue, ela responde que não tem mais.)
        if (link === 'ready') reply = await deps.take(p.ref);
        if (!reply.ok && reply.code !== 'TIMEOUT') return;
      }
      // Daqui em diante a chave está gasta. O aviso é guardado primeiro como se tudo tivesse se perdido: se o service worker morrer no
      // meio, o painel diz isso, e nada tenta voltar de novo.
      pending = undefined;
      // Sem conseguir guardar, segue: a bridge já não tem a cópia, então ela não volta duas vezes, e largá-la aqui a perderia.
      await deps.session.set({ [QUEUE_PENDING_KEY]: null, [QUEUE_NOTICE_KEY]: doneNotice(NONE, p) }).catch(() => {});
      let back = NONE;
      if (reply.ok && reply.blob !== undefined) {
        try {
          back = await deps.adopt(asRecord(await openQueue(p.ref, p.key, reply.blob)));
        } catch {
          // Mudado, de outra recarga ou estragado: perdido.
        }
      }
      const lost = less(p, back);
      addLoss(lost, some(lost) ? parseBusy(p) : {});
      writeLedger();
      await deps.session.set({ [QUEUE_PENDING_KEY]: null, [QUEUE_NOTICE_KEY]: doneNotice(back) });
    })();
    taking = run.finally(() => {
      taking = undefined;
    });
    // Quem não espera (o alarme, a conexão) não precisa tratar a falha: a próxima chamada tenta de novo.
    taking.catch(() => {});
    return taking;
  }

  const busyError = (): { ok: false; error: ProtocolError } => ({
    ok: false,
    error: { code: ErrorCode.BUSY, message: 'Um aceite, um envio ou outra ação no WhatsApp está em andamento: nada foi recarregado. Tente de novo quando terminar.' },
  });

  async function notice(): Promise<QueueNotice | undefined> {
    await started;
    return parseQueueNotice(await deps.session.get(QUEUE_NOTICE_KEY));
  }

  async function reload(force = false): Promise<Outcome<{ reloading: true; kept?: Counts }>> {
    await settle().catch(() => {});
    if (closing || pending || deps.busy()) return busyError();
    closing = true;
    let going = false;
    let kept = false;
    let ref: string | undefined;
    try {
      const snap = await deps.snapshot();
      const counts: Counts = { drafts: snap.drafts.drafts.length, sends: snap.sends.sends.length };
      try {
        const sealed = await sealQueue(snap);
        ref = sealed.ref;
        if (deps.link() === 'ready' && sealed.blob.length <= QUEUE_BLOB_MAX && (await deps.keep(sealed.ref, sealed.blob)).ok) {
          // A chave só vai para o disco com o texto selado já guardado; sai de lá no primeiro instante do service worker novo.
          kept = true;
          await deps.local.set({ [QUEUE_HANDOFF_KEY]: { ref: sealed.ref, key: sealed.key, at: now(), ...counts, ...busyNow() } satisfies HandoffRecord });
        }
      } catch {
        // Não deu para guardar: tratado abaixo.
        kept = false;
      }
      // Nada começa depois de closing, mas uma ação que já tinha passado pela porta pode ter começado enquanto a cópia era feita.
      if (deps.busy()) return busyError();
      if (!kept && some(counts) && !force) {
        return {
          ok: false,
          error: {
            code: ErrorCode.QUEUE_NOT_KEPT,
            message: 'A recarga perderia o que está no painel (rascunhos: ' + counts.drafts + '; envios: ' + counts.sends + '), porque a bridge não o guardou: nada foi recarregado.',
          },
        };
      }
      going = true;
      deps.reload();
      setTimeout(() => void reopen(ref), RELOAD_GIVE_UP_MS);
      return { ok: true, value: { reloading: true, ...(kept ? { kept: counts } : {}) } };
    } finally {
      if (!going) await reopen(ref);
    }
  }

  /** Sem recarga: a chave sai do disco (a fila continua no storage.session) e as ações voltam a valer. */
  async function reopen(ref: string | undefined): Promise<void> {
    await deps.local.remove(QUEUE_HANDOFF_KEY).catch(() => {});
    closing = false;
    // A cópia que ficou na bridge não serve mais, e enquanto está lá a bridge não troca de build.
    if (ref !== undefined && deps.link() === 'ready') void deps.take(ref).catch(() => {});
  }

  return {
    ready: () => started,
    noteDrafts(s) {
      ledger = { ...ledger, drafts: s.drafts.length };
      draftsBusy = s.drafts.some((d) => d.status === 'accepting');
      writeLedger();
    },
    noteSends(s) {
      ledger = { ...ledger, sends: s.sends.length };
      sendsBusy = s.sends.some((e) => e.status === 'sending');
      writeLedger();
    },
    settle,
    lost: async () => {
      const n = await notice();
      return blind || (n !== undefined && (n.state === 'waiting' || some(n.lost) || n.busy !== undefined));
    },
    reload,
    closing: () => closing,
    notice,
    async dismissNotice() {
      if ((await notice())?.state !== 'done') return;
      unread = NONE;
      writeLedger();
      await deps.session.set({ [QUEUE_NOTICE_KEY]: null });
    },
  };
}

const plural = (n: number, one: string, many: string): string => n + ' ' + (n === 1 ? one : many);
const countsText = (c: Counts): string =>
  [...(c.drafts > 0 ? [plural(c.drafts, 'rascunho', 'rascunhos')] : []), ...(c.sends > 0 ? [plural(c.sends, 'envio', 'envios')] : [])].join(' e ');

/** O aviso do painel (só contagens). */
export function queueNoticeText(n: QueueNotice): string {
  if (n.state === 'waiting') return 'A extensão se recarregou: trazendo de volta ' + countsText(n) + '…';
  const out: string[] = [];
  if (some(n.lost)) {
    out.push('A extensão se recarregou ou o Chrome fechou, e o painel perdeu ' + countsText(n.lost) +
      ': o Zap nunca grava o texto das mensagens em disco. Peça ao Claude para propor de novo.');
    if (n.lost.sends > 0) out.push('As mensagens aprovadas que ainda não tinham saído não vão mais sair.');
  }
  if (n.busy === 'send') out.push('Um envio estava em andamento: confira no WhatsApp se a mensagem saiu e se sobrou texto na caixa.');
  if (n.busy === 'accept') out.push('Um rascunho estava sendo digitado: confira se sobrou texto na caixa da conversa.');
  if (n.restored.sends > 0) {
    out.push('A extensão se recarregou e trouxe de volta ' + countsText(n.restored) +
      '. Nenhum deles sai sozinho: os que iam sair precisam do seu clique em Enviar.');
  }
  return out.join(' ');
}
