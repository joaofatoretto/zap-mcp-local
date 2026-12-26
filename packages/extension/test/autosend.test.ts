import { describe, expect, it } from 'vitest';
import { AUTO_LEVELS_MAX, AUTO_MODE_CHOICES_MS, AUTO_MODE_DEFAULT_MS, AUTO_MODE_MAX_MS } from '@zap/shared';
import {
  AUTO_LEVELS_KEY, AUTO_MODE_KEY, AUTO_SEEN_KEY, AUTO_SEND_LIVE, AUTO_STOP_KEY, autoBadge, canRelease, chatRefOf, createAutoControl, decideAuto, decideFor, levelFor, modeState, parseLevels, parseMode,
  parseStop, storedLevel,
} from '../src/autosend';
import type { AutoLevel, AutoMode, AutoReason, AutoState, ChatRef, LevelAnswer, LevelEntry } from '../src/autosend';
import autosendSource from '../src/autosend.ts?raw';

// Dados inventados.
const NOW = new Date(2026, 2, 12, 15, 30).getTime();
const HOUR = 60 * 60_000;
const NUMBER = '+5511900000001';
const level = (name: string, l: AutoLevel, kind: LevelEntry['kind'] = 'chat'): LevelEntry => ({ kind, name, level: l, at: NOW });
const on: AutoMode = { kind: 'trust', since: NOW - 1000, until: NOW + HOUR };
const state = (levels: LevelEntry[], over: Partial<AutoState> = {}): AutoState => ({ levels, ...over });
type Target = Parameters<typeof chatRefOf>[0];
const chat = (name: string, over: Partial<Target> = {}): Target => ({ chat: name, ...over });

describe('decideAuto: todas as combinações', () => {
  const refs: Record<string, ChatRef> = {
    chat: { kind: 'chat', name: 'Fulana Teste' }, twin: { kind: 'chat', name: 'Fulana Teste', twin: true },
    contact: { kind: 'contact', name: 'Fulana Teste' }, number: { kind: 'number', name: NUMBER },
  };
  const modes: Record<string, AutoMode | undefined> = { on, off: undefined, ended: { kind: 'trust', since: NOW - HOUR, until: NOW } };
  const levels: LevelAnswer[] = ['allow', 'trust', 'ask', 'ask_similar', 'none', 'unreadable'];
  /** A tabela decidida pelo usuário, escrita de novo aqui: a primeira regra que serve vale. */
  const expected = (ref: string, l: LevelAnswer, mode: string, stopped: boolean): AutoReason => {
    if (l === 'ask' || l === 'ask_similar') return l;
    if (stopped) return 'stopped';
    if (ref !== 'chat') return ({ twin: 'twin', contact: 'new_chat', number: 'new_number' } as const)[ref as 'twin'];
    if (l !== 'trust') return l;
    return mode === 'on' ? 'trust_on' : mode === 'ended' ? 'trust_ended' : 'trust_off';
  };
  const all = Object.keys(refs).flatMap((ref) => levels.flatMap((l) => Object.keys(modes).flatMap((mode) => [false, true].map((stopped) => ({ ref, l, mode, stopped })))));

  it.each(all)('$ref, nível $l, auto mode $mode, parado $stopped', ({ ref, l, mode, stopped }) => {
    const d = decideAuto({ ref: refs[ref]!, level: l, mode: modes[mode], stopped, now: NOW });
    expect(d.reason).toBe(expected(ref, l, mode, stopped));
    expect(d.click).toBe(!['allow', 'trust_on'].includes(d.reason));
  });

  it('das 144, só saem sem clique: sempre permitir nos três modos, e confiança com ele ligado; nunca parado', () => {
    expect(all).toHaveLength(144);
    const go = all.filter((c) => !decideAuto({ ref: refs[c.ref]!, level: c.l, mode: modes[c.mode], stopped: c.stopped, now: NOW }).click);
    expect(go.map((c) => [c.ref, c.l, c.mode, c.stopped].join(' ')).sort()).toEqual(['chat allow ended false', 'chat allow off false', 'chat allow on false', 'chat trust on false']);
  });

  it('um valor que não existe pede o clique', () => {
    for (const l of ['sim', undefined, null, 'ALLOW', 'constructor']) expect(decideAuto({ ref: refs.chat!, level: l as LevelAnswer, mode: on, stopped: false, now: NOW }).click).toBe(true);
    expect(decideAuto({ ref: { kind: 'outro', name: 'x' } as unknown as ChatRef, level: 'allow', mode: on, stopped: false, now: NOW }).click).toBe(true);
  });

  it('o tempo: vale do instante em que ligou até antes do fim; relógio que voltou, registro impossível ou modo desconhecido é desligado', () => {
    expect(modeState(on, on.since)).toBe('on');
    expect(modeState(on, on.until - 1)).toBe('on');
    expect(modeState(on, on.until)).toBe('ended');
    expect(modeState(on, on.since - 1)).toBe('off');
    expect(modeState(on, NaN)).toBe('off');
    expect(modeState({ ...on, until: on.since + AUTO_MODE_MAX_MS }, NOW)).toBe('on');
    expect(modeState({ ...on, until: on.since + AUTO_MODE_MAX_MS + 1 }, NOW)).toBe('off');
    expect(modeState({ ...on, until: on.since }, on.since)).toBe('off');
    expect(modeState({ ...on, until: NaN }, NOW)).toBe('off');
    expect(modeState({ ...on, ended: true }, NOW)).toBe('ended');
    expect(modeState({ ...on, kind: 'all' } as unknown as AutoMode, NOW)).toBe('off');
  });
});

describe('identidade: um nível nunca passa em silêncio para outra conversa', () => {
  const says = (d: Target, s: AutoState, queue: Target[] = []) => decideFor(chatRefOf(d, queue), s, NOW).reason;
  const allow = state([level('Fulana Teste', 'allow')]);

  it('só o nome exato libera: maiúsculas, acentos, letras de outro alfabeto e nome maior não', () => {
    expect(says(chat('Fulana Teste'), allow)).toBe('allow');
    // O que a comparação de nomes do Zap já ignora (chatNameKey): invisíveis, espaços repetidos.
    expect(says(chat('Fulana\u{200b}  Teste '), allow)).toBe('allow');
    for (const other of ['fulana teste', 'Fulána Teste', 'Ful\u{430}na Teste', 'Fulana Teste 2', 'Fulana', '']) expect(says(chat(other), allow), other).toBe('none');
  });

  it('homônimas: um rascunho com index, ou outro da fila com o mesmo nome e index, pede o clique', () => {
    expect(says(chat('Fulana Teste', { index: 0 }), allow)).toBe('twin');
    expect(says(chat('Fulana Teste'), allow, [chat('Fulana Teste', { index: 3 })])).toBe('twin');
    expect(says(chat('Fulana Teste'), allow, [chat('Beltrano Teste', { index: 3 })])).toBe('allow');
  });

  it('renomeada: o nome novo não tem nível', () => {
    expect(says(chat('Fulana Teste (trabalho)'), allow)).toBe('none');
  });

  it('conversa nova com um contato salvo de mesmo nome não herda: o nível pode ser de um grupo', () => {
    expect(says(chat('Fulana Teste', { newChat: true }), allow)).toBe('new_chat');
  });

  it('número novo não herda o da conversa que mostra esse número como nome', () => {
    expect(says(chat(NUMBER, { newNumber: true }), state([level('+55 11 90000-0001', 'allow')]))).toBe('new_number');
    expect(says(chat('+55 11 90000-0001'), state([level('+55 11 90000-0001', 'allow')]))).toBe('allow');
  });

  it('sempre pedir casa de forma larga: homônimas, conversa nova, sem acento, e o número com a conversa que o mostra', () => {
    const ask = state([level('João Teste', 'ask'), level('Joao Teste', 'allow')], { mode: on });
    expect(says(chat('João Teste', { index: 1 }), ask)).toBe('ask');
    expect(says(chat('João Teste', { newChat: true }), ask)).toBe('ask');
    expect(says(chat('Joao Teste'), ask)).toBe('ask_similar');
    expect(says(chat('JOÃO TESTE'), ask)).toBe('ask_similar');
    expect(says(chat('+55 11 90000-0001'), state([level(NUMBER, 'ask', 'number')]))).toBe('ask_similar');
    expect(says(chat(NUMBER, { newNumber: true }), state([level('+55 (11) 90000-0001', 'ask')]))).toBe('ask_similar');
  });

  it('o nível guardado continua à vista mesmo quando não vale', () => {
    const ref = chatRefOf(chat('Fulana Teste', { index: 0 }));
    expect(levelFor(ref, allow)).toBe('none');
    expect(storedLevel(ref, allow.levels)).toBe('allow');
    expect(canRelease(ref)).toBe(false);
  });
});

describe('o que está guardado: estragado ou desconhecido pede o clique', () => {
  const good = [level('Fulana Teste', 'allow'), level('Beltrano Teste', 'ask'), level(NUMBER, 'ask', 'number')];
  it('o formato certo volta igual; nada guardado é nenhum nível', () => {
    expect(parseLevels({ v: 1, chats: good })).toEqual({ levels: good });
    expect(parseLevels(undefined)).toEqual({ levels: [] });
  });
  const cases: [string, unknown][] = [
    ['null', null], ['texto', 'x'], ['lista solta', good], ['outra versão', { v: 2, chats: good }], ['sem versão', { chats: good }], ['chats de outro tipo', { v: 1, chats: {} }],
    ['um nível desconhecido', { v: 1, chats: [...good, { ...good[0]!, name: 'Outra', level: 'tudo' }] }], ['um nome vazio', { v: 1, chats: [...good, level('\u{200b}', 'allow')] }],
    ['um sem hora', { v: 1, chats: [...good, { ...good[0]!, name: 'Outra', at: undefined }] }], ['um número que libera', { v: 1, chats: [...good, level('+5511900000002', 'allow', 'number')] }],
    ['a mesma conversa duas vezes', { v: 1, chats: [...good, level('Fulana  Teste', 'trust')] }],
    ['mais que o máximo', { v: 1, chats: Array.from({ length: AUTO_LEVELS_MAX + 1 }, (_x, i) => level('Teste ' + i, 'allow')) }],
  ];
  it.each(cases)('%s: nenhum que libera vale, e os sempre pedir legíveis ficam', (_name, raw) => {
    const s = parseLevels(raw);
    expect(s.damaged).toBe(true);
    expect(s.levels.every((e) => e.level === 'ask')).toBe(true);
    expect(decideFor(chatRefOf(chat('Fulana Teste')), { ...s, mode: on }, NOW)).toEqual({ click: true, reason: 'unreadable' });
  });
  it('estragado, o sempre pedir que se salvou continua valendo', () => {
    expect(decideFor(chatRefOf(chat('Beltrano Teste')), { ...parseLevels({ v: 9, chats: good }) }, NOW).reason).toBe('ask');
  });
  it('o auto mode estragado é desligado; o parar, existindo, vale mesmo estragado', () => {
    for (const raw of [undefined, null, true, 'on', {}, { kind: 'all', since: 1, until: 2 }, { kind: 'trust', since: '1', until: 2 }, { kind: 'trust', since: 1 }]) expect(parseMode(raw)).toBeUndefined();
    expect(parseMode(on)).toEqual(on);
    expect(parseStop(undefined)).toBeUndefined();
    for (const raw of [null, false, 0, '', {}, { at: 'x' }]) expect(parseStop(raw)).toEqual({ at: 0 });
    expect(parseStop({ at: 7 })).toEqual({ at: 7 });
  });
});

describe('createAutoControl', () => {
  const area = () => {
    const data = new Map<string, unknown>();
    const broken = { get: false, set: false, remove: false };
    const check = (k: keyof typeof broken) => { if (broken[k]) throw new Error('storage'); };
    return {
      data, broken,
      get: async (k: string) => (check('get'), structuredClone(data.get(k))),
      set: async (items: Record<string, unknown>) => { check('set'); for (const [k, v] of Object.entries(items)) data.set(k, structuredClone(v)); },
      remove: async (k: string) => { check('remove'); data.delete(k); },
    };
  };
  const setup = (local = area(), session = area()) => {
    let clock = NOW;
    let changes = 0;
    const make = () => createAutoControl({ local, session, now: () => clock, onChange: () => void changes++ });
    return { local, session, auto: make(), make, advance: (ms: number) => (clock += ms), changes: () => changes };
  };
  const ref = chatRefOf(chat('Fulana Teste'));

  it('nasce desligado, sem nível e sem parar nada', async () => {
    expect(await setup().auto.state()).toEqual({ levels: [] });
  });

  it('liga por um dos tempos do painel, e só por eles; recomeçar conta de agora; o tempo acaba sozinho', async () => {
    const t = setup();
    expect(await t.auto.turnOn(AUTO_MODE_DEFAULT_MS)).toEqual({ ok: true, value: { until: NOW + HOUR } });
    expect((await t.auto.state()).mode).toEqual({ kind: 'trust', since: NOW, until: NOW + HOUR });
    for (const ms of [undefined, null, 1, '3600000', AUTO_MODE_MAX_MS + 1, Infinity, -HOUR, [HOUR]]) expect((await t.auto.turnOn(ms)).ok).toBe(false);
    expect((await t.auto.state()).mode!.until).toBe(NOW + HOUR);
    t.advance(HOUR / 2);
    await t.auto.turnOn(AUTO_MODE_CHOICES_MS[0]);
    expect((await t.auto.state()).mode!.until).toBe(NOW + HOUR / 2 + AUTO_MODE_CHOICES_MS[0]);
    t.advance(AUTO_MODE_CHOICES_MS[0]);
    expect(modeState((await t.auto.state()).mode, NOW + HOUR / 2 + AUTO_MODE_CHOICES_MS[0])).toBe('ended');
  });

  it('o Chrome ou a extensão reinicia (o storage.session some): o auto mode está desligado; os níveis e o parar ficam', async () => {
    const t = setup();
    await t.auto.setLevel({ ref, was: null, level: 'trust' });
    await t.auto.turnOn(HOUR);
    // O service worker só dormiu: tudo continua.
    expect(decideFor(ref, await t.make().state(), NOW).reason).toBe('trust_on');
    expect([...t.local.data.keys()]).toEqual([AUTO_LEVELS_KEY]);
    const again = setup(t.local);
    expect(decideFor(ref, await again.auto.state(), NOW)).toEqual({ click: true, reason: 'trust_off' });
    expect((await again.auto.state()).levels).toEqual([level('Fulana Teste', 'trust')]);
    await again.auto.stopAll();
    expect((await setup(t.local).auto.state()).stopped).toEqual({ at: NOW });
  });

  it('acabado o tempo, o relógio voltar não religa; voltar antes do fim também acaba com ele, e um acerto pequeno não', async () => {
    const t = setup();
    const mode = async (auto = t.auto) => modeState((await auto.state()).mode, NOW + HOUR - 600_000);
    await t.auto.turnOn(HOUR);
    t.advance(HOUR);
    await t.auto.state();
    t.advance(-600_000);
    expect(await mode()).toBe('ended');
    // Também depois de o service worker dormir.
    expect(await mode(t.make())).toBe('ended');
    // Ligar de novo com o relógio atrasado vale.
    await t.auto.turnOn(HOUR);
    expect(await mode()).toBe('on');
    t.advance(1_200_000);
    await t.auto.state();
    t.advance(-30_000);
    expect(await mode()).toBe('on');
    t.advance(-600_000);
    expect(await mode()).toBe('ended');
  });

  it('o parar que não apagou o auto mode avisa, e soltar nunca o traz de volta', async () => {
    const t = setup();
    await t.auto.setLevel({ ref, was: null, level: 'trust' });
    await t.auto.turnOn(HOUR);
    t.session.broken.remove = true;
    expect(await t.auto.stopAll()).toMatchObject({ ok: false });
    // O service worker dormiu e acordou.
    const woke = t.make();
    expect(await woke.release()).toMatchObject({ ok: false });
    expect(decideFor(ref, await woke.state(), NOW).reason).toBe('stopped');
    t.session.broken.remove = false;
    expect(await woke.release()).toMatchObject({ ok: true });
    expect(decideFor(ref, await t.make().state(), NOW).reason).toBe('trust_off');
  });

  it('parar tudo segura também as de sempre permitir, desliga o auto mode, e só soltar desfaz; soltar não religa', async () => {
    const t = setup();
    await t.auto.setLevel({ ref, was: null, level: 'allow' });
    await t.auto.turnOn(HOUR);
    expect(await t.auto.stopAll()).toEqual({ ok: true, value: { stopped: true } });
    expect(decideFor(ref, await t.auto.state(), NOW)).toEqual({ click: true, reason: 'stopped' });
    expect(await t.auto.turnOn(HOUR)).toMatchObject({ ok: false });
    t.advance(30 * 24 * HOUR);
    expect((await t.make().state()).stopped).toEqual({ at: NOW });
    await t.auto.release();
    expect(await t.auto.state()).toEqual({ levels: [level('Fulana Teste', 'allow')] });
  });

  it('parar vale já, sem esperar o storage nem a vez', async () => {
    const t = setup();
    await t.auto.setLevel({ ref, was: null, level: 'allow' });
    // Uma leitura que já estava na fila também: quem perguntou antes não sai com a resposta de antes.
    const asked = t.auto.state();
    const stopping = t.auto.stopAll();
    expect((await asked).stopped).toBeDefined();
    expect((await t.auto.state()).stopped).toBeDefined();
    await stopping;
  });

  it('storage fora do ar: sem ler, tudo parado e nenhum nível libera; sem gravar, parar e desligar valem assim mesmo e o erro aparece', async () => {
    const t = setup();
    await t.auto.setLevel({ ref, was: null, level: 'allow' });
    await t.auto.turnOn(HOUR);
    t.local.broken.get = true;
    expect(decideFor(ref, await t.auto.state(), NOW).click).toBe(true);
    expect(await t.auto.state()).toMatchObject({ levels: [], damaged: true, stopped: { at: 0 } });
    expect(await t.auto.setLevel({ ref, was: null, level: 'allow' })).toMatchObject({ ok: false });
    t.local.broken.get = false;
    t.session.broken.remove = true;
    expect(await t.auto.turnOff()).toMatchObject({ ok: false });
    expect((await t.auto.state()).mode).toBeUndefined();
    t.local.broken.set = true;
    expect(await t.auto.stopAll()).toMatchObject({ ok: false });
    expect((await t.auto.state()).stopped).toBeDefined();
    t.local.broken.remove = true;
    expect(await t.auto.release()).toMatchObject({ ok: false });
    expect((await t.auto.state()).stopped).toBeDefined();
  });

  it('níveis: põe, muda e tira; o que a tela mostrava tem que ser o guardado; cada mudança avisa', async () => {
    const t = setup();
    expect(await t.auto.setLevel({ ref, was: null, level: 'trust' })).toEqual({ ok: true, value: { level: 'trust' } });
    expect(await t.auto.setLevel({ ref, was: null, level: 'allow' })).toMatchObject({ ok: false });
    expect(await t.auto.setLevel({ ref, was: undefined, level: 'allow' })).toMatchObject({ ok: false });
    expect(await t.auto.setLevel({ ref, was: 'trust', level: 'tudo' })).toMatchObject({ ok: false });
    expect(await t.auto.setLevel({ ref, was: 'trust', level: undefined })).toMatchObject({ ok: false });
    expect((await t.auto.state()).levels).toEqual([level('Fulana Teste', 'trust')]);
    await t.auto.setLevel({ ref, was: 'trust', level: 'ask' });
    expect((await t.auto.state()).levels).toEqual([level('Fulana Teste', 'ask')]);
    await t.auto.setLevel({ ref, was: 'ask', level: null });
    expect((await t.auto.state()).levels).toEqual([]);
    expect(t.changes()).toBe(3);
  });

  it('homônimas, conversa nova e número novo só aceitam sempre pedir', async () => {
    const t = setup();
    for (const other of [chat('Fulana Teste', { index: 1 }), chat('Fulana Teste', { newChat: true }), chat(NUMBER, { newNumber: true })]) {
      const r = chatRefOf(other);
      for (const l of ['allow', 'trust']) expect(await t.auto.setLevel({ ref: r, was: null, level: l })).toMatchObject({ ok: false });
      expect(await t.auto.setLevel({ ref: r, was: null, level: 'ask' })).toMatchObject({ ok: true });
      expect(await t.auto.setLevel({ ref: r, was: 'ask', level: null })).toMatchObject({ ok: true });
    }
  });

  it('a lista estragada não é regravada por uma mudança: só depois de o usuário ver o aviso, e nada que libera volta', async () => {
    const t = setup();
    const raw = { v: 1, chats: [level('Fulana Teste', 'allow'), level('Beltrano Teste', 'ask'), 'lixo'] };
    t.local.data.set(AUTO_LEVELS_KEY, raw);
    expect(await t.auto.setLevel({ ref, was: null, level: 'allow' })).toMatchObject({ ok: false });
    expect(t.local.data.get(AUTO_LEVELS_KEY)).toEqual(raw);
    await t.auto.acceptDamage();
    expect(await t.auto.state()).toEqual({ levels: [level('Beltrano Teste', 'ask')] });
  });

  it('no máximo AUTO_LEVELS_MAX conversas; trocar e tirar continuam valendo; o erro nunca traz o nome', async () => {
    const t = setup();
    t.local.data.set(AUTO_LEVELS_KEY, { v: 1, chats: Array.from({ length: AUTO_LEVELS_MAX }, (_x, i) => level('Teste ' + i, 'trust')) });
    const r = await t.auto.setLevel({ ref, was: null, level: 'allow' });
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).not.toContain('Fulana');
    expect(await t.auto.setLevel({ ref: chatRefOf(chat('Teste 0')), was: 'trust', level: 'allow' })).toMatchObject({ ok: true });
    expect(await t.auto.setLevel({ ref: chatRefOf(chat('Teste 1')), was: 'trust', level: null })).toMatchObject({ ok: true });
    expect(await t.auto.setLevel({ ref, was: null, level: 'allow' })).toMatchObject({ ok: true });
  });

  it('as chaves: níveis e parar no storage.local, o auto mode só no storage.session', async () => {
    const t = setup();
    await t.auto.setLevel({ ref, was: null, level: 'trust' });
    await t.auto.turnOn(HOUR);
    // Sessão 4.21: e a hora mais nova vista, só para notar que o relógio voltou.
    expect([...t.session.data.keys()].sort()).toEqual([AUTO_MODE_KEY, AUTO_SEEN_KEY]);
    await t.auto.stopAll();
    expect([...t.session.data.keys()]).toEqual([AUTO_SEEN_KEY]);
    expect([...t.local.data.keys()].sort()).toEqual([AUTO_LEVELS_KEY, AUTO_STOP_KEY].sort());
  });
});

describe('o ícone', () => {
  it('mostra o auto mode ligado e tudo parado, sem nomes; parado ganha; acabou o tempo, some', () => {
    const s = state([level('Fulana Teste', 'allow')], { mode: on });
    expect(autoBadge(s, NOW, true)).toMatchObject({ text: 'AUTO', title: expect.stringContaining('ligado até 16:30') });
    expect(autoBadge({ ...s, stopped: { at: 1 } }, NOW, true)).toMatchObject({ text: 'STOP', title: expect.stringContaining('parado') });
    expect(autoBadge(s, on.until, true).text).toBe('');
    expect(autoBadge(state([]), NOW, true).text).toBe('');
    expect(JSON.stringify(autoBadge(s, NOW, false))).not.toContain('Fulana');
    expect(autoBadge(s, NOW, false).title).toContain('toda mensagem pede o clique');
  });
});

describe('sessão 4.20: só a escolha, nenhum envio', () => {
  it('o AUTO_SEND_LIVE está ligado desde a sessão 4.21, e o módulo não conhece a fila de envios nem o agendador', () => {
    expect(AUTO_SEND_LIVE).toBe(true);
    expect(autosendSource).not.toMatch(/from '\.\/(sends|scheduler|send|connection|panelapi)'/);
    expect(autosendSource).not.toMatch(/approve\(|console\./);
  });
});
