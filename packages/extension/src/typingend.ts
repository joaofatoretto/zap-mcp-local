import { ErrorCode, typedCleared } from '@zap/shared';
import type { ResponseMessage } from '@zap/shared';

/**
 * O que sobrou na caixa quando a bridge some (ou desiste) no meio de um aceite ou de um envio (sessão 4.10). O passo da digitação roda no
 * content script e responde ao service worker mesmo sem a bridge: em vez de "não dá para saber", o painel diz o que aconteceu de fato, e
 * num envio o texto que ficou inteiro na caixa é apagado (clear_draft: só se a caixa tiver exatamente ele). Módulo puro.
 */

/** none: nada foi digitado; cleared: a caixa ficou vazia; complete: o texto inteiro está na caixa; maybe: não dá para saber. */
export type TypingEnd = 'none' | 'cleared' | 'complete' | 'maybe';

/** Quanto esperar o clear_draft: a aba pode ter parado de responder, e o envio não pode ficar preso nela. */
export const CLEAR_WAIT_MS = 15_000;
/** Quanto esperar a digitação acabar: o prazo dela (TYPE_DRAFT_DEADLINE_MS) cabe com folga. */
export const TYPING_END_WAIT_MS = 35_000;

/** Como a digitação acabou, pela resposta do type_draft (logic.ts já dá DRAFT_INTERRUPTED quando pode ter sobrado texto). */
export function typingEndOf(r: ResponseMessage): TypingEnd {
  // verified false: a caixa não ficou igual ao texto (ou a conversa mudou no fim): não é "o texto inteiro".
  if (r.ok) return (r.result as { verified?: unknown } | undefined)?.verified === true ? 'complete' : 'maybe';
  if (typedCleared(r.error)) return 'cleared';
  return r.error.code === ErrorCode.DRAFT_INTERRUPTED ? 'maybe' : 'none';
}

export interface TypingWatch {
  /** Um aceite ou envio começa: só a digitação deste texto interessa. */
  begin(text: string): void;
  /**
   * Um type_draft chegou da bridge; done é a resposta dele. panel: a bridge diz que é um passo do aceite ou envio em andamento. Um sem essa
   * marca e com o mesmo texto (um draft_reply do MCP, ou uma bridge antiga) nunca é tomado por ele: só tira a certeza.
   */
  observe(req: { params?: unknown; panel?: true | undefined }, done: Promise<ResponseMessage>): void;
  /** Como acabou a digitação do fluxo atual (espera ela acabar), e em que conversa. */
  end(): Promise<{ end: TypingEnd; chat?: string }>;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function createTypingWatch(wait: (ms: number) => Promise<void> = sleep): TypingWatch {
  let flow: { text: string; chat?: string; done?: Promise<ResponseMessage>; unsure?: true } | undefined;
  return {
    begin(text) {
      flow = { text };
    },
    observe(req, done) {
      const p = (req.params ?? {}) as { chat?: unknown; text?: unknown };
      if (!flow || p.text !== flow.text || typeof p.chat !== 'string') return;
      if (req.panel !== true) {
        flow.unsure = true;
        return;
      }
      flow.chat = p.chat;
      flow.done = done;
    },
    async end() {
      if (!flow?.done) return { end: flow?.unsure ? 'maybe' : 'none' };
      const end = await Promise.race([flow.done.then(typingEndOf, () => 'maybe' as const), wait(TYPING_END_WAIT_MS).then(() => 'maybe' as const)]);
      return { end, ...(flow.chat === undefined ? {} : { chat: flow.chat }) };
    },
  };
}

type Reply = { ok: false; code: string } | { ok: true; outcome: { ok: boolean; stage?: string; unknown?: true | undefined; typedLeft?: true | undefined } };

/** A bridge não disse como a digitação terminou: a conexão caiu, o prazo passou, ou o passo ficou sem resposta. */
export function typingUnknown(reply: Reply): boolean {
  if (!reply.ok) return reply.code === 'DISCONNECTED' || reply.code === 'TIMEOUT';
  return !reply.outcome.ok && reply.outcome.stage === 'type' && reply.outcome.unknown === true;
}

/** O passo do envio respondeu que o Enter não foi apertado, com o texto na caixa (a resposta prova: unknown nunca vem com ela). */
const refusedBeforeEnter = (reply: Reply): boolean =>
  reply.ok && !reply.outcome.ok && reply.outcome.stage === 'send' && reply.outcome.unknown !== true && reply.outcome.typedLeft === true;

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
  wait: (ms: number) => Promise<void> = sleep,
): Promise<R & { typing?: TypingEnd; boxCleared?: true }> {
  const clearWhole = async ({ end, chat }: { end: TypingEnd; chat?: string }): Promise<boolean> => end === 'complete' && chat !== undefined &&
    (await Promise.race([clear(chat).catch(() => false), wait(CLEAR_WAIT_MS).then(() => false)]));
  // Sessão 4.11: recusado antes do Enter, com o texto inteiro na caixa (que recusaria a próxima tentativa com DRAFT_EXISTS): apaga também.
  if (refusedBeforeEnter(reply)) return (await clearWhole(await watch.end())) ? { ...reply, boxCleared: true } : reply;
  if (!typingUnknown(reply) || !(await closeTicket())) return reply;
  const typed = await watch.end();
  const { end } = typed;
  const cleared = await clearWhole(typed);
  // Recusado, a caixa já não tem exatamente o texto (ou não dá para saber): nunca dizer que ele está lá inteiro.
  return { ...reply, typing: cleared ? 'cleared' : end === 'complete' ? 'maybe' : settled(reply, end) };
}
