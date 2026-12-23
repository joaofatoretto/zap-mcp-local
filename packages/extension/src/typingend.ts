import { ErrorCode, typedCleared } from '@zap/shared';
import type { ResponseMessage } from '@zap/shared';

/**
 * O que sobrou na caixa quando a bridge some (ou desiste) no meio de um aceite ou de um envio (sessão 4.10). O passo da digitação roda no
 * content script e responde ao service worker mesmo sem a bridge: em vez de "não dá para saber", o painel diz o que aconteceu de fato, e
 * num envio o texto que ficou inteiro na caixa é apagado (clear_draft: só se a caixa tiver exatamente ele). Módulo puro.
 */

/** none: nada foi digitado; cleared: a caixa ficou vazia; complete: o texto inteiro está na caixa; maybe: não dá para saber. */
export type TypingEnd = 'none' | 'cleared' | 'complete' | 'maybe';

/** Quanto esperar a digitação acabar: o prazo dela (TYPE_DRAFT_DEADLINE_MS) cabe com folga. */
export const TYPING_END_WAIT_MS = 35_000;

/** Como a digitação acabou, pela resposta do type_draft (logic.ts já dá DRAFT_INTERRUPTED quando pode ter sobrado texto). */
export function typingEndOf(r: ResponseMessage): TypingEnd {
  if (r.ok) return 'complete';
  if (typedCleared(r.error)) return 'cleared';
  return r.error.code === ErrorCode.DRAFT_INTERRUPTED ? 'maybe' : 'none';
}

export interface TypingWatch {
  /** Um aceite ou envio começa: só a digitação deste texto interessa. */
  begin(text: string): void;
  /** Um type_draft chegou da bridge; done é a resposta dele. */
  observe(params: unknown, done: Promise<ResponseMessage>): void;
  /** Como acabou a digitação do fluxo atual (espera ela acabar), e em que conversa. */
  end(): Promise<{ end: TypingEnd; chat?: string }>;
}

export function createTypingWatch(wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): TypingWatch {
  let flow: { text: string; chat?: string; done?: Promise<ResponseMessage> } | undefined;
  return {
    begin(text) {
      flow = { text };
    },
    observe(params, done) {
      const p = (params ?? {}) as { chat?: unknown; text?: unknown };
      if (!flow || p.text !== flow.text || typeof p.chat !== 'string') return;
      flow.chat = p.chat;
      flow.done = done;
    },
    async end() {
      if (!flow?.done) return { end: 'none' };
      const end = await Promise.race([flow.done.then(typingEndOf, () => 'maybe' as const), wait(TYPING_END_WAIT_MS).then(() => 'maybe' as const)]);
      return { end, ...(flow.chat === undefined ? {} : { chat: flow.chat }) };
    },
  };
}

type Reply = { ok: false; code: string } | { ok: true; outcome: { ok: boolean; stage?: string; unknown?: true | undefined } };

/** A bridge não disse como a digitação terminou: a conexão caiu, o prazo passou, ou o passo ficou sem resposta. */
export function typingUnknown(reply: Reply): boolean {
  if (!reply.ok) return reply.code === 'DISCONNECTED' || reply.code === 'TIMEOUT';
  return !reply.outcome.ok && reply.outcome.stage === 'type' && reply.outcome.unknown === true;
}

/**
 * Sem digitação vista, só a conexão caída prova que nada foi digitado (nenhum pedido chega mais); com a bridge ainda ligada, um type_draft
 * poderia vir depois.
 */
const settled = (reply: Reply, end: TypingEnd): TypingEnd => (end === 'none' && !reply.ok && reply.code === 'TIMEOUT' ? 'maybe' : end);

/** Depois de um aceite: acrescenta como a digitação acabou. O texto inteiro na caixa é o que o usuário pediu: fica. */
export async function afterAccept<R extends Reply>(reply: R, watch: Pick<TypingWatch, 'end'>): Promise<R & { typing?: TypingEnd }> {
  if (!typingUnknown(reply)) return reply;
  return { ...reply, typing: settled(reply, (await watch.end()).end) };
}

/**
 * Depois de um envio. closeTicket gasta o bilhete e diz se ele ainda não tinha sido usado: só então é certo que o Enter não foi nem será
 * apertado, e o texto inteiro que ficou na caixa pode ser apagado. Com o bilhete já usado, nada muda (não dá para saber se saiu).
 */
export async function afterSend<R extends Reply>(
  reply: R, watch: Pick<TypingWatch, 'end'>, closeTicket: () => Promise<boolean>, clear: (chat: string) => Promise<boolean>,
): Promise<R & { typing?: TypingEnd }> {
  if (!typingUnknown(reply) || !(await closeTicket())) return reply;
  const { end, chat } = await watch.end();
  const cleared = end === 'complete' && chat !== undefined && (await clear(chat).catch(() => false));
  return { ...reply, typing: cleared ? 'cleared' : settled(reply, end) };
}
