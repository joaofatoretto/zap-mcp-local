import { describe, expect, it } from 'vitest';
import { HEARD_KEEP_MS, createListening, listensBeyond } from '../src/listening';

// Dados inventados. O armazenamento é um objeto, como o storage.session: sobrevive ao service worker.
const store = () => {
  const s = { value: undefined as unknown, load: async () => s.value, save: async (v: unknown) => { s.value = structuredClone(v); } };
  return s;
};
const ANY = { any: true, chats: [] };
const ANA = { any: false, chats: ['Ana Exemplo'] };
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('o que o agente está escutando', () => {
  it('agora: só as abertas; há pouco: também as que acabaram, até o tempo pedido', async () => {
    let now = 1_000_000;
    const l = createListening({ now: () => now, ...store() });
    expect(l.now()).toEqual({ any: false, chats: [] });
    l.start('a', ANY);
    l.start('b', ANA);
    expect(l.now()).toEqual({ any: true, chats: ['Ana Exemplo'] });
    l.end('a');
    l.end('a');
    expect(l.now()).toEqual({ any: false, chats: ['Ana Exemplo'] });
    now += 60_000;
    // O aviso acordou o agente e a observação parou, mas ele ainda está lendo o que um estranho mandou.
    expect(await l.recently(60_000)).toEqual({ any: true, chats: ['Ana Exemplo'] });
    expect(await l.recently(59_999)).toEqual({ any: false, chats: ['Ana Exemplo'] });
  });

  it('o service worker morreu: o que estava aberto vale como acabado agora, e o que já tinha acabado continua', async () => {
    let now = 1_000_000;
    const s = store();
    const before = createListening({ now: () => now, ...s, load: s.load, save: s.save });
    before.start('a', ANY);
    before.start('b', ANA);
    before.end('b');
    await flush();
    now += 600_000;
    const after = createListening({ now: () => now, load: s.load, save: s.save });
    expect(after.now()).toEqual({ any: false, chats: [] });
    expect(await after.recently(1_000)).toEqual({ any: true, chats: [] });
    expect(await after.recently(600_000)).toEqual({ any: true, chats: ['Ana Exemplo'] });
    // E essa hora fica guardada: outro reinício não a empurra para a frente.
    await flush();
    now += 60_000;
    expect(await createListening({ now: () => now, load: s.load, save: s.save }).recently(59_999)).toEqual({ any: false, chats: [] });
  });

  it('a mesma escuta que recomeça a cada aviso não enche a memória, e o antigo some; um armazenamento estragado não derruba', async () => {
    let now = 1_000_000;
    const s = store();
    s.value = [{ any: 'sim' }, null, 3];
    const l = createListening({ now: () => now, load: s.load, save: s.save });
    for (let i = 0; i < 50; i++) { l.start('a' + i, ANY); l.end('a' + i); }
    await flush();
    expect(s.value).toHaveLength(1);
    now += HEARD_KEEP_MS + 1;
    l.start('x', ANA);
    await flush();
    expect(s.value).toEqual([{ ...ANA, endedAt: null }]);
    const broken = createListening({ now: () => now, load: async () => { throw new Error('x'); }, save: async () => { throw new Error('x'); } });
    broken.start('a', ANA);
    expect(await broken.recently(1)).toEqual(ANA);
  });

  it('alguém fora da confiança: qualquer mensagem sempre é', () => {
    const trusted = (c: string): boolean => c === 'Ana Exemplo';
    expect([ANA, ANY, { any: false, chats: ['Ana Exemplo', 'Bruno Teste'] }, { any: false, chats: [] }].map((h) => listensBeyond(h, trusted))).toEqual([false, true, true, false]);
  });
});
