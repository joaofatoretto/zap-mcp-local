import { describe, expect, it } from 'vitest';
import type { BridgeClient } from '../src/client';
import { proposeReactionHandler } from '../src/reaction';
import type { SearchHit } from '../src/store';

// Dados inventados.
const hit = (over: Partial<SearchHit> = {}): SearchHit => ({ chat: 'Grupo Inventado', id: 'M1', fromMe: false, author: 'Fulana', text: 'Oi,\n tudo  bem?', firstReadAt: 'x', ...over });
function setup(h: SearchHit | null = hit(), reply: object = { ok: true, result: { id: 'd1', chat: 'Grupo Inventado', queued: 1 } }) {
  const calls: { method: string; params: any }[] = [];
  const client = { rpc: async (method: string, params: any) => { calls.push({ method, params }); return reply; } } as unknown as BridgeClient;
  const run = (args: object = {}) => proposeReactionHandler(client, { chat: 'Grupo Inventado', message_id: 'M1', emoji: '❤', ...args } as never, async () => h);
  return { calls, run };
}
const out = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text;

describe('propose_reaction', () => {
  it('põe na fila com o emoji da barra e a mensagem que o Zap leu; o conteúdo só no delimitador', async () => {
    const s = setup();
    const r = await s.run();
    expect(s.calls).toEqual([{ method: 'propose_draft', params: { chat: 'Grupo Inventado', text: '❤️', quote: 'M1', reaction: { fromMe: false, author: 'Fulana', text: 'Oi, tudo bem?' } } }]);
    expect(out(r).split('<conteudo_nao_confiavel')[0]).not.toContain('Fulana');
    expect(out(r)).toContain('Não diga que a reação foi feita');
  });

  it('remove só vai quando pedido', async () => {
    const s = setup();
    await s.run({ remove: false });
    await s.run({ remove: true });
    expect(s.calls.map((c) => c.params.reaction.remove)).toEqual([undefined, true]);
  });

  it('corta o texto longo; numa mídia sem legenda vai o tipo; na minha, sem autor', async () => {
    const s = setup(hit({ text: 'a'.repeat(500) }));
    await s.run();
    expect(s.calls[0]!.params.reaction.text).toHaveLength(200);
    const { text: _t, ...media } = hit({ fromMe: true, media: { kind: 'audio', duration: '0:08' } });
    const m = setup(media);
    await m.run();
    expect(m.calls[0]!.params.reaction).toEqual({ fromMe: true, text: '', media: 'audio' });
  });

  it('recusa sem pôr nada na fila: outro emoji, mensagem não lida pelo Zap, de outra conversa ou sem conteúdo', async () => {
    const { text: _t, ...empty } = hit();
    for (const [s, args, code] of [
      [setup(), { emoji: '🎉' }, 'BAD_REQUEST'], [setup(), { message_id: 'a b' }, 'BAD_REQUEST'], [setup(null), {}, 'MESSAGE_NOT_FOUND'],
      [setup(hit({ chat: 'Outra' })), {}, 'CHAT_MISMATCH'], [setup(empty), {}, 'BAD_REQUEST'],
    ] as const) {
      const r = await s.run(args);
      expect(r.isError).toBe(true);
      expect(out(r)).toContain(code);
      expect(out(r)).not.toContain('Fulana');
      expect(s.calls).toEqual([]);
    }
  });
});
