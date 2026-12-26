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

describe('sessão 4.21: além das conversas liberadas, escutando ou lido há pouco', () => {
  const trusted = (c: string): boolean => c === 'Ana Exemplo';
  const HOUR = 60 * 60_000;
  /** session e mark são os storages: a recarga da extensão apaga só o primeiro. */
  function world(session?: unknown, ...marks: unknown[]) {
    const mark = marks.length === 0 ? { at: 0, live: false } : marks[0];
    const w = { now: 10 * HOUR, session, mark, heard: 0, broken: false };
    const make = () => createListening({
      now: () => w.now, load: async () => w.session, save: async (v) => void (w.session = structuredClone(v)),
      loadMark: async () => { if (w.broken) throw new Error('x'); return w.mark; }, saveMark: async (m) => void (w.mark = m), onHeard: () => void w.heard++,
    });
    return { w, make };
  }

  it('escutar alguém de fora, ler alguém de fora, e o tempo depois; quem está liberado não conta', async () => {
    const { w, make } = world();
    const l = make();
    expect(await l.exposure(HOUR, trusted)).toBeNull();
    l.start('a', ANA);
    l.read(ANA);
    expect(await l.exposure(HOUR, trusted)).toBeNull();
    l.start('b', { any: false, chats: ['Ana Exemplo', 'Bruno Teste'] });
    expect(w.heard).toBe(3);
    expect(await l.exposure(HOUR, trusted)).toEqual({ how: 'listening' });
    l.end('b');
    expect(await l.exposure(HOUR, trusted)).toEqual({ how: 'listening', until: w.now + HOUR });
    w.now += 1000;
    l.read({ any: false, chats: ['Bruno Teste'] });
    expect(await l.exposure(HOUR, trusted)).toEqual({ how: 'read', until: w.now + HOUR });
    // Tirada da confiança, ela conta pelo que já foi lido.
    expect(await l.exposure(HOUR, () => false)).toMatchObject({ how: 'listening' });
    w.now += HOUR + 1;
    l.end('a');
    expect(await l.exposure(HOUR, trusted)).toBeNull();
    // O relógio que volta não apaga nada.
    l.read(ANY);
    w.now -= 5 * HOUR;
    expect(await l.exposure(HOUR, trusted)).toMatchObject({ how: 'read' });
  });

  it.each([
    ['a hora nunca foi guardada', undefined, false], ['ela diz que algo estava aberto', { at: 0, live: true }, false], ['estragada', { at: 'x', live: false }, false],
    ['no futuro', { at: 99 * HOUR, live: false }, false], ['o storage não responde', { at: 0, live: false }, true],
  ])('sessão nova da extensão, e %s: não dá para saber, por esse tempo', async (_name, mark, broken) => {
    const { w, make } = world(undefined, mark);
    w.broken = broken;
    const l = make();
    expect(await l.exposure(HOUR, () => true)).toEqual({ how: 'unknown', until: w.now + HOUR });
    await flush();
    // O mesmo worker que dorme e acorda não recomeça a conta, e a próxima recarga sabe até quando esta não sabia.
    w.now += HOUR / 2;
    expect(await make().exposure(HOUR, () => true)).toEqual({ how: 'unknown', until: 11 * HOUR });
    w.session = undefined;
    w.broken = false;
    expect(await make().exposure(HOUR, () => true)).toEqual({ how: 'unknown', until: 11 * HOUR });
    w.now += HOUR;
    expect(await make().exposure(HOUR, () => true)).toBeNull();
  });

  it('sem conseguir guardar a hora, não dá para saber até conseguir: uma recarga acreditaria na hora antiga', async () => {
    const { w } = world([]);
    let fail = true;
    const l = createListening({
      now: () => w.now, load: async () => [], save: async () => {}, loadMark: async () => w.mark,
      saveMark: async (m) => { if (fail) throw new Error('disco'); w.mark = m; },
    });
    l.read(ANA);
    await flush();
    expect(await l.exposure(HOUR, () => true)).toMatchObject({ how: 'unknown' });
    fail = false;
    expect(await l.exposure(HOUR, () => true)).toBeNull();
    expect(w.mark).toEqual({ at: w.now, live: false });
    // Também no meio de uma escuta: é a pergunta do alarme, a cada 30 s, que tenta de novo.
    fail = true;
    l.start('a', { any: true, chats: [] });
    await flush();
    fail = false;
    expect(await l.exposure(1, () => true)).toEqual({ how: 'listening' });
    expect(w.mark).toEqual({ at: w.now, live: true });
    l.end('a');
    await flush();
    expect(w.mark).toEqual({ at: w.now, live: false });
    // E uma sessão nova que não consegue regravar a hora também não acredita nela.
    fail = true;
    const fresh = createListening({
      now: () => w.now + 5 * HOUR, load: async () => undefined, save: async () => {}, loadMark: async () => w.mark, saveMark: async () => { throw new Error('disco'); },
    });
    expect(await fresh.exposure(HOUR, () => true)).toMatchObject({ how: 'unknown' });
  });

  it('uma gravação lenta não passa por cima de uma mais nova, nem esconde que ela falhou', async () => {
    const { w } = world([]);
    const calls: { m: unknown; end(e?: Error): void }[] = [];
    const l = createListening({
      now: () => w.now, load: async () => [], save: async () => {}, loadMark: async () => w.mark,
      saveMark: (m) => new Promise<void>((ok, no) => void calls.push({ m, end: (e) => (e ? no(e) : ok()) })),
    });
    await flush();
    l.read(ANA);
    l.start('a', ANY);
    await flush();
    // Uma de cada vez, e a segunda já com a escuta aberta.
    expect(calls).toHaveLength(1);
    calls[0]!.end();
    await flush();
    expect(calls[1]!.m).toEqual({ at: w.now, live: true });
    calls[1]!.end(new Error('disco'));
    await flush();
    void l.exposure(1, () => true);
    await flush();
    expect(calls[2]!.m).toEqual({ at: w.now, live: true });
  });

  it('a recarga conta desde a última escuta ou leitura; e uma lista estragada também é não saber', async () => {
    const { w, make } = world([]);
    make().read(ANA);
    await flush();
    expect(JSON.stringify(w.mark)).toBe(JSON.stringify({ at: w.now, live: false }));
    w.session = undefined;
    w.now += 1000;
    expect(await make().exposure(HOUR, () => true)).toEqual({ how: 'unknown', until: w.now - 1000 + HOUR });
    expect(await world([{ any: 'sim' }], undefined).make().exposure(HOUR, () => true)).toMatchObject({ how: 'unknown' });
    expect(await world('x', undefined).make().exposure(HOUR, () => true)).toMatchObject({ how: 'unknown' });
  });
});
