import { describe, expect, it } from 'vitest';
import { REACTION_EMOJIS, draftPayloadSchema, proposeDraftParamsSchema, reactionEmoji, runSendFlow, sendFlowOutcomeSchema } from '../src/index';
import type { RpcResponse } from '../src/index';

// Reações (sessão 4.12). Dados inventados.
const TICKET = '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab';
const base = { chat: 'Ana Exemplo', text: '❤️', quote: 'MSG1', reaction: { fromMe: false, author: 'Ana', text: 'Oi' } };
const sent = { chat: 'Ana Exemplo', sent: true, verified: true, durationMs: 900 };
const err = (code: string): RpcResponse => ({ ok: false, error: { code, message: 'x' } });
function rpcWith(over: Record<string, RpcResponse | Error> = {}) {
  const seen: { method: string; params: unknown }[] = [];
  const all: Record<string, RpcResponse | Error> = { open_chat: { ok: true, result: { name: 'Ana Exemplo', opened: true } }, send_draft: { ok: true, result: sent }, ...over };
  return { seen, rpc: async (method: string, params: unknown) => { seen.push({ method, params }); const r = all[method]!; if (r instanceof Error) throw r; return r; } };
}

describe('payload de uma reação', () => {
  it('só um emoji da barra, numa mensagem de uma conversa da lista, com o que o cartão mostra', () => {
    for (const s of [draftPayloadSchema, proposeDraftParamsSchema]) {
      expect(s.safeParse(base).success).toBe(true);
      for (const bad of [
        { text: 'oi' }, { text: '🎉' }, { quote: undefined }, { reaction: { fromMe: false, text: '' } }, { reaction: true }, { newChat: true, quote: undefined }, { emojiConversion: true },
        { reaction: { fromMe: false, text: 'Oi', extra: 1 } },
      ]) expect(s.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(REACTION_EMOJIS.map(reactionEmoji)).toEqual([...REACTION_EMOJIS]);
    expect([reactionEmoji('❤'), reactionEmoji('🎉'), reactionEmoji('❤️❤️')]).toEqual(['❤️', null, null]);
  });
});

describe('fluxo de uma reação aprovada', () => {
  it('abre a conversa conferindo a linha e manda o último passo com o bilhete: nunca cita nem digita', async () => {
    const f = rpcWith();
    const o = await runSendFlow(f.rpc, { ...base, index: 1, ticket: TICKET });
    expect(f.seen).toEqual([
      { method: 'open_chat', params: { name: 'Ana Exemplo', index: 1, verifyRow: true } }, { method: 'send_draft', params: { chat: 'Ana Exemplo', ticket: TICKET } },
    ]);
    expect(o).toMatchObject({ ok: true, sent });
    expect(sendFlowOutcomeSchema.safeParse(o).success).toBe(true);
  });

  it('conversa não lida, ou que não abre: para antes do último passo', async () => {
    for (const open of [err('CHAT_UNREAD'), err('CHAT_NOT_FOUND'), { ok: true as const, result: { name: 'Ana Exemplo', opened: false, unreadRow: true } }, { ok: true as const, result: {} }]) {
      const f = rpcWith({ open_chat: open });
      expect(await runSendFlow(f.rpc, { ...base, ticket: TICKET })).toMatchObject({ ok: false, stage: 'open', quote: 'none' });
      expect(f.seen.map((s) => s.method)).toEqual(['open_chat']);
    }
  });

  it('recusas antes do clique são certas; o resto (sem resposta, não confirmada) não dá para saber; nunca diz que sobrou texto', async () => {
    for (const code of ['REACTION_FAILED', 'REACTION_EXISTS', 'MESSAGE_NOT_FOUND', 'CHAT_MISMATCH', 'CHAT_UNREAD', 'SEND_DAILY_CAP', 'SEND_NOT_AUTHORIZED']) {
      const o = await runSendFlow(rpcWith({ send_draft: err(code) }).rpc, { ...base, ticket: TICKET });
      expect(o, code).toMatchObject({ ok: false, stage: 'send' });
      expect(o, code).not.toHaveProperty('unknown');
      expect(o, code).not.toHaveProperty('typedLeft');
    }
    for (const r of [err('REACTION_NOT_CONFIRMED'), err('TIMEOUT'), err('INTERNAL'), new Error('caiu')]) {
      expect(await runSendFlow(rpcWith({ send_draft: r }).rpc, { ...base, ticket: TICKET })).toMatchObject({ ok: false, stage: 'send', unknown: true });
    }
  });
});
