import { DRAFT_TYPED_CLEARED, SEND_FIRST_DELAY_MAX_MS } from '@zap/shared';
import type { ResponseMessage } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import type { AcceptReply, SendReply } from '../src/connection';
import { acceptFailure, boxWarning, createDraftQueue } from '../src/drafts';
import { createSendQueue, sendFailure } from '../src/sends';
import { afterAccept, afterSend, createTypingWatch } from '../src/typingend';
import type { TypingEnd } from '../src/typingend';

// Dados inventados.
const CHAT = 'Fulana Inventada';
const TEXT = 'texto-secreto';
const ok: ResponseMessage = { type: 'response', id: '1', ok: true, result: { verified: true } };
const failed = (code: string, message = 'x'): ResponseMessage => ({ type: 'response', id: '1', ok: false, error: { code, message } });
const dropped = { ok: false as const, code: 'DISCONNECTED' as const };
const late = { ok: false as const, code: 'TIMEOUT' as const };
const unknownType: SendReply & AcceptReply = {
  ok: true, outcome: { ok: false, stage: 'type', unknown: true, quote: 'none', error: { code: 'TIMEOUT', message: 'A extensão não respondeu a tempo.' } },
};

function watching(response?: ResponseMessage | 'never', params: unknown = { chat: CHAT, text: TEXT }) {
  const w = createTypingWatch(async () => {});
  w.begin(TEXT);
  if (response === 'never') w.observe({ params, panel: true }, new Promise(() => {}));
  else if (response) w.observe({ params, panel: true }, new Promise((r) => setTimeout(() => r(response), 1)));
  return w;
}
const slow = (response: ResponseMessage) => {
  const w = createTypingWatch(() => new Promise(() => {}));
  w.begin(TEXT);
  w.observe({ params: { chat: CHAT, text: TEXT }, panel: true }, new Promise((r) => setTimeout(() => r(response), 5)));
  return w;
};

describe('como a digitação acabou quando a bridge some', () => {
  it.each<[string, ResponseMessage, TypingEnd]>([
    ['terminou', ok, 'complete'], ['terminou com a caixa diferente', { type: 'response', id: '1', ok: true, result: { verified: false } }, 'maybe'], ['parou e apagou', failed('DRAFT_INTERRUPTED', 'Parei. ' + DRAFT_TYPED_CLEARED), 'cleared'],
    ['parou e pode ter sobrado', failed('DRAFT_INTERRUPTED'), 'maybe'], ['recusou antes de digitar', failed('DRAFT_EXISTS'), 'none'],
  ])('%s', async (_n, r, end) => {
    expect(await slow(r).end()).toEqual({ end, chat: CHAT });
  });

  it('sem type_draft, ou de outro texto (um draft_reply do MCP): nada é deste fluxo; sem resposta no prazo: pode ter sobrado', async () => {
    expect(await watching().end()).toEqual({ end: 'none' });
    expect(await watching(ok, { chat: CHAT, text: 'outro texto' }).end()).toEqual({ end: 'none' });
    expect((await watching('never').end()).end).toBe('maybe');
  });

  it('um type_draft com o mesmo texto que não é do painel (draft_reply do MCP, bridge antiga) nunca é tomado pelo do envio', async () => {
    const w = createTypingWatch(async () => {});
    w.begin(TEXT);
    w.observe({ params: { chat: 'Beltrano Inventado', text: TEXT } }, Promise.resolve(ok));
    expect(await w.end()).toEqual({ end: 'maybe' });
    // Os dois juntos: vale só o do painel, com a conversa dele.
    const both = createTypingWatch(() => new Promise(() => {}));
    both.begin(TEXT);
    both.observe({ params: { chat: CHAT, text: TEXT }, panel: true }, Promise.resolve(ok));
    both.observe({ params: { chat: 'Beltrano Inventado', text: TEXT } }, Promise.resolve(failed('BUSY')));
    expect(await both.end()).toEqual({ end: 'complete', chat: CHAT });
  });

  it('a aba que não responde ao apagar não prende o envio', async () => {
    const r = await afterSend(dropped as SendReply, slow(ok), async () => true, () => new Promise(() => {}), async () => {});
    expect(r.typing).toBe('maybe');
  });

  it('aceite em que a bridge ainda respondeu: diz como ficou a marca de não lida', async () => {
    const r = await afterAccept({ ...unknownType, remark: { remarkedUnread: false, code: 'BUSY' } } as AcceptReply, slow(ok));
    expect(acceptFailure(r, false).message).toContain('não consegui devolver a marca');
    expect(acceptFailure({ ...dropped, typing: 'cleared' }, false).message).toContain('confira se a marca continua');
    expect(acceptFailure({ ...dropped, typing: 'cleared' }, false, true).message).not.toContain('marca');
  });

  it('aceite: o texto inteiro fica na caixa, e o cartão diz isso; uma resposta normal da bridge não muda', async () => {
    const r = await afterAccept(dropped as AcceptReply, slow(ok));
    expect(r.typing).toBe('complete');
    const e = acceptFailure(r, false);
    expect(e).toMatchObject({ code: 'EXTENSION_DISCONNECTED', message: expect.stringContaining('texto inteiro ficou na caixa') });
    expect(boxWarning(e)).toBe(true);
    const cleared = acceptFailure(await afterAccept(dropped as AcceptReply, slow(failed('DRAFT_INTERRUPTED', DRAFT_TYPED_CLEARED))), false);
    expect(cleared.message).toContain('foi apagado');
    expect(boxWarning(cleared)).toBe(false);
    const refused: AcceptReply = { ok: true, outcome: { ok: false, stage: 'open', quote: 'none', error: { code: 'CHAT_UNREAD', message: 'x' } } };
    expect(await afterAccept(refused, slow(ok))).toBe(refused);
  });

  it('com a bridge ainda ligada (só o prazo passou) e nenhuma digitação vista, não afirma que nada foi digitado', async () => {
    expect((await afterAccept(late as AcceptReply, watching())).typing).toBe('maybe');
    expect((await afterAccept(dropped as AcceptReply, watching())).typing).toBe('none');
  });
});

describe('envio: a bridge some no meio', () => {
  /** Um envio em andamento numa fila de verdade; a bridge some quando drop é chamado. */
  async function sending(w: ReturnType<typeof slow>, clears = true) {
    let t = new Date(2026, 2, 12, 15, 30).getTime();
    const cleared: string[] = [];
    const drafts = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, now: () => t, newId: () => 'd1' });
    const sends = createSendQueue({
      store: { load: async () => ({}), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts, now: () => t, random: () => 0,
    });
    await drafts.propose({ chat: CHAT, text: TEXT });
    await sends.approve('d1', TEXT);
    t += SEND_FIRST_DELAY_MAX_MS;
    let drop!: (r: SendReply) => void;
    let ticket = '';
    const r = await sends.tick({
      connected: true, acceptBusy: () => false,
      send: async (tk) => {
        ticket = tk;
        const reply = await new Promise<SendReply>((res) => { drop = res; });
        return afterSend(reply, w, () => sends.closeTicket(tk), async (chat) => { cleared.push(chat); return clears; });
      },
    });
    return { sends, cleared, ticket, drop: async (reply: SendReply) => { drop(reply); await r.started!.done; return (await sends.state()).sends[0]!; } };
  }

  it.each<[string, SendReply]>([['a conexão caiu', dropped], ['o passo ficou sem resposta', unknownType]])(
    '%s antes do Enter: nada saiu, o texto que ficou inteiro na caixa é apagado e o bilhete não vale mais', async (_n, reply) => {
      const s = await sending(slow(ok));
      const e = await s.drop(reply);
      expect(s.cleared).toEqual([CHAT]);
      expect(e).toMatchObject({ status: 'failed', error: { message: expect.stringMatching(/Nada foi enviado\. O que o Zap tinha digitado foi apagado/) } });
      expect(e.error!.message).not.toContain('Não dá para saber');
      expect(e.error!.message).not.toContain(TEXT);
      expect(await s.sends.authorize({ chat: CHAT, ticket: s.ticket })).toMatchObject({ ok: false, error: { code: 'SEND_NOT_AUTHORIZED' } });
      expect((await s.sends.state()).halted).toBeDefined();
    });

  it('com o Enter já autorizado: não toca na caixa e continua dizendo que não dá para saber', async () => {
    const s = await sending(slow(ok));
    expect((await s.sends.authorize({ chat: CHAT, ticket: s.ticket })).ok).toBe(true);
    const e = await s.drop(dropped);
    expect(s.cleared).toEqual([]);
    expect(e.error!.message).toContain('Não dá para saber se a mensagem saiu');
  });

  // Sessão 4.11: o passo do envio respondeu que o Enter não foi apertado, com o texto inteiro na caixa.
  const refused = (over: object = {}): SendReply => ({
    ok: true, outcome: { ok: false, stage: 'send', quote: 'none', typedLeft: true, error: { code: 'SEND_MISMATCH', message: 'x' }, ...over },
  });
  it('recusado antes do Enter: apaga o texto que o Zap digitou e diz isso; a caixa mexida fica como está', async () => {
    const s = await sending(slow(ok));
    const e = await s.drop(refused());
    expect(s.cleared).toEqual([CHAT]);
    expect(e).toMatchObject({ status: 'failed', error: { code: 'SEND_MISMATCH', message: expect.stringContaining('foi apagado') } });
    expect(e.error!.message).not.toContain('pode ter ficado');
    const kept = await sending(slow(ok), false);
    expect((await kept.drop(refused())).error!.message).toContain('pode ter ficado na caixa');
  });
  it('as sugestões do WhatsApp não fecharam: o painel diz para mudar o fim do texto', async () => {
    const s = await sending(slow(ok));
    const e = await s.drop(refused({ error: { code: 'SEND_SUGGESTIONS_OPEN', message: 'x' } }));
    expect(e.error!.message).toMatch(/Mude o fim do texto.*foi apagado/s);
  });
  it('sem certeza de que o Enter não foi apertado, ou com a digitação não conferida: não toca na caixa', async () => {
    const maybe = await sending(slow(ok));
    expect((await maybe.drop(refused({ unknown: true, error: { code: 'SEND_NOT_CONFIRMED', message: 'x' } }))).error!.message).toContain('Não dá para saber');
    expect(maybe.cleared).toEqual([]);
    const half = await sending(slow({ type: 'response', id: '1', ok: true, result: { verified: false } }));
    await half.drop(refused());
    expect(half.cleared).toEqual([]);
  });

  it('enquanto a digitação não acaba, um send_draft atrasado com o bilhete certo já não passa', async () => {
    const s = await sending(slow(ok));
    const done = s.drop(dropped);
    await new Promise((r) => setTimeout(r, 1));
    expect((await s.sends.authorize({ chat: CHAT, ticket: s.ticket })).ok).toBe(false);
    await done;
  });

  it('a caixa não tinha mais exatamente o texto: não apaga, e diz que ele pode estar lá; parte do texto: também', async () => {
    const kept = await sending(slow(ok), false);
    const message = (await kept.drop(dropped)).error!.message;
    expect(message).toContain('pode ter ficado na caixa');
    expect(message).not.toContain('inteiro');
    const half = await sending(slow(failed('DRAFT_INTERRUPTED')));
    expect((await half.drop(dropped)).error!.message).toContain('pode ter ficado na caixa');
    expect(half.cleared).toEqual([]);
  });

  it('o bilhete de outro envio não fecha o que está em andamento', async () => {
    const s = await sending(slow(ok));
    expect(await s.sends.closeTicket('ticket-de-outro-envio')).toBe(false);
    expect((await s.sends.authorize({ chat: CHAT, ticket: s.ticket })).ok).toBe(true);
    await s.drop(dropped);
  });

  it('com citação, lembra dela', () => {
    expect(sendFailure({ ...dropped, typing: 'cleared' }, true).message).toContain('citação');
    expect(sendFailure({ ...dropped, typing: 'none' }, false)).toEqual({ code: 'EXTENSION_DISCONNECTED', message: 'A conexão com a bridge caiu no meio do envio. Nada foi enviado. Nada tinha sido digitado.' });
  });
});
