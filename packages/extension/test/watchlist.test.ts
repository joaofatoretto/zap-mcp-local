// @vitest-environment jsdom
import { WATCH_PORT_PREFIX, watchEventSchema } from '@zap/shared';
import type { ChatState, ListWatchEvent, WatchEvent } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WATCH_COALESCE_MS, WATCH_PULSE_MS, WATCH_SETTLE_MS } from '../src/watch';
import { answerWatchListStart } from '../src/watchlist';
import { WHATSAPP_APP_HTML, chatRow } from './fixtures/whatsapp-2026-12';
import type { ChatRowSpec } from './fixtures/whatsapp-2026-12';

// Tudo inventado; o relógio falso começa às 10:50.
const unread = (n: number): Pick<ChatRowSpec, 'unreadLabel' | 'unreadText'> => ({ unreadLabel: n + (n === 1 ? ' mensagem não lida' : ' mensagens não lidas'), unreadText: String(n) });
const ANA: ChatRowSpec = { index: 0, title: 'Ana Exemplo', time: '10:40', preview: 'Você vem hoje?', sentByMe: true };
const BRUNO: ChatRowSpec = { index: 1, title: 'Bruno Teste', time: '10:30', preview: 'Combinado então' };
const CARLA: ChatRowSpec = { index: 2, title: 'Carla Modelo', time: 'ontem', preview: 'Me liga quando puder', ...unread(2) };
const GRUPO: ChatRowSpec = { index: 3, title: 'Equipe Inventada', time: '10:20', preview: 'Oi', sender: 'Gil Teste' };
const MUDA: ChatRowSpec = { index: 4, title: 'Igor Modelo', time: '10:10', preview: 'Beleza', muted: true };
const ALL = [ANA, BRUNO, CARLA, GRUPO, MUDA];
/** A mesma conversa com uma mensagem nova. */
const got = (r: ChatRowSpec, preview: string, n = 1, time = '10:50'): ChatRowSpec => ({ ...r, sentByMe: false, time, preview, ...unread(n) });

let events: ListWatchEvent[];
let drop: (() => void)[];
let names: string[];
const grid = (): Element => document.querySelector('[role="grid"]')!;
const show = (...rows: ChatRowSpec[]): void => { grid().innerHTML = rows.map(chatRow).join(''); };
/** Troca só a linha dela, como a página faz. */
const change = (r: ChatRowSpec): void => {
  const holder = document.createElement('div');
  holder.innerHTML = chatRow(r);
  grid().querySelector('[data-testid="list-item-' + r.index + '"]')!.firstElementChild!.replaceWith(holder.firstElementChild!.firstElementChild!);
};
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const settle = (): Promise<unknown> => pass(WATCH_COALESCE_MS + WATCH_SETTLE_MS + 100);
function start(over: { names?: string[]; any?: boolean; askedAt?: number; after?: ChatState[] } = {}) {
  for (const fn of drop.splice(0)) fn();
  return answerWatchListStart(document, { id: 'lista-1', names: [], any: false, askedAt: Date.now(), after: [], ...over }, (name) => {
    names.push(name);
    return {
      postMessage: (m) => { events.push(watchEventSchema.parse(m) as ListWatchEvent); }, disconnect: () => {},
      onDisconnect: { addListener: (fn) => { drop.push(fn); } },
    };
  }, () => new Date(), (ms) => new Promise((r) => setTimeout(r, ms)));
}
/** O que foi contado: conversa, quantas e a prévia. */
const told = (): unknown[] => events.flatMap((e) => e.changes.flatMap((c) => (c.event.kind === 'message' ? [[c.chat, c.event.count, c.event.message?.preview]] : [])));
const states = (): ChatState[] => [...new Map(events.flatMap((e) => e.states).map((s) => [s.chat, s])).values()];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 20, 10, 50, 10) });
  document.body.innerHTML = WHATSAPP_APP_HTML;
  events = [];
  drop = [];
  names = [];
  show(...ALL);
});
afterEach(() => {
  for (const fn of drop) fn();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('várias conversas nomeadas', () => {
  it('cada uma conta a sua, com o nome; as outras não contam', async () => {
    expect(start({ names: ['Ana Exemplo', 'Bruno Teste', 'Fora da Lista'] })).toEqual({ watching: true, missing: [2] });
    expect(names).toEqual([WATCH_PORT_PREFIX + 'lista-1']);
    show(got(ANA, 'Vou sim'), got(BRUNO, 'Fechado'), got(CARLA, 'Oi?', 3), GRUPO, MUDA);
    await settle();
    expect(told()).toEqual([['Ana Exemplo', 1, 'Vou sim'], ['Bruno Teste', 1, 'Fechado']]);
    expect(states().map((s) => s.chat).sort()).toEqual(['Ana Exemplo', 'Bruno Teste']);
  });

  it('um grupo e uma silenciada no WhatsApp contam quando nomeados; as não lidas que já estavam lá também', async () => {
    start({ names: ['Equipe Inventada', 'Igor Modelo', 'Carla Modelo'] });
    expect(told()).toEqual([['Carla Modelo', 2, 'Me liga quando puder']]);
    change(got(GRUPO, 'Reunião às 11'));
    change(got(MUDA, 'Tá aí?'));
    await settle();
    expect(told().slice(1)).toEqual([['Equipe Inventada', 1, 'Reunião às 11'], ['Igor Modelo', 1, 'Tá aí?']]);
  });

  it('homônimas: no começo, recusa sem dizer o nome; no meio, só ela acaba e as outras seguem', async () => {
    show(ANA, BRUNO, { ...BRUNO, index: 2 });
    const r = start({ names: ['Ana Exemplo', 'Bruno Teste'] });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS', message: expect.stringContaining('2º nome') } });
    expect(JSON.stringify(r)).not.toContain('Bruno');
    expect(names).toEqual([]);
    show(...ALL);
    start({ names: ['Ana Exemplo', 'Bruno Teste'] });
    show(ANA, BRUNO, { ...BRUNO, index: 2 });
    await settle();
    await settle();
    expect(events.flatMap((e) => e.changes)).toEqual([{ chat: 'Bruno Teste', event: { kind: 'ambiguous' } }]);
    show(got(ANA, 'Vou sim'), BRUNO, { ...BRUNO, index: 2 });
    await settle();
    expect(told()).toEqual([['Ana Exemplo', 1, 'Vou sim']]);
  });
});

describe('qualquer mensagem nova', () => {
  it('as não lidas de antes do pedido não contam; uma nova conta, também a de uma conversa que não estava montada', async () => {
    start({ any: true });
    await settle();
    expect(told()).toEqual([]);
    change(got(CARLA, 'Ainda dá?', 3));
    await settle();
    show(got({ ...ANA, title: 'Zeca Fictício' }, 'Bom dia', 4), { ...BRUNO, index: 1 });
    await settle();
    expect(told()).toEqual([['Carla Modelo', 1, 'Ainda dá?'], ['Zeca Fictício', 1, 'Bom dia']]);
    expect(events.flatMap((e) => e.changes).some((c) => c.event.kind === 'message' && c.event.already)).toBe(false);
  });

  it('grupos e silenciadas ficam de fora, sem texto; nomeados, entram', async () => {
    start({ any: true });
    change(got(GRUPO, 'segredo do grupo'));
    change(got(MUDA, 'segredo da silenciada'));
    await settle();
    // A última do grupo passa a ser do usuário e depois um aviso do sistema: continua grupo.
    change({ ...GRUPO, sender: undefined!, sentByMe: true, time: '10:50', preview: 'Beleza' });
    await settle();
    change({ ...GRUPO, sender: undefined!, time: '10:50', preview: 'Alguém entrou', ...unread(1) });
    await settle();
    expect(told()).toEqual([]);
    expect(JSON.stringify(events)).not.toContain('segredo');
    // Só o estado delas vai: na espera seguinte, o grupo continua grupo, mesmo com um aviso do sistema na linha.
    const after = states();
    events = [];
    vi.setSystemTime(new Date(2026, 11, 20, 10, 51));
    change({ ...GRUPO, sender: undefined!, time: '10:51', preview: 'Outro entrou', ...unread(2) });
    start({ any: true, after });
    await settle();
    expect(told()).toEqual([]);
    events = [];
    start({ any: true, names: ['Equipe Inventada'] });
    change(got(GRUPO, 'Agora vale', 3, '10:51'));
    await settle();
    expect(told()).toContainEqual(['Equipe Inventada', 1, 'Agora vale']);
  });

  it('um grupo com o nome de uma pessoa não a esconde: o Zap diz que há duas; dois grupos iguais ficam de fora calados', async () => {
    start({ any: true });
    const twins = (a: ChatRowSpec, b: ChatRowSpec): ChatRowSpec[] => [{ ...a, title: 'Nome Igual', index: 0 }, { ...b, title: 'Nome Igual', index: 1 }];
    show(...twins(got(GRUPO, 'do grupo'), got(BRUNO, 'da pessoa')));
    await settle();
    await settle();
    expect(events.flatMap((e) => e.changes)).toEqual([{ chat: 'Nome Igual', event: { kind: 'ambiguous' } }]);
    events = [];
    start({ any: true });
    show(...twins(got(GRUPO, 'um'), got(GRUPO, 'dois')));
    await settle();
    await settle();
    expect(events.flatMap((e) => e.changes)).toEqual([]);
  });

  it('uma pessoa com o nome de um grupo visto antes: o Zap diz, uma vez, que pode haver duas', async () => {
    start({ any: true });
    const after = states();
    expect(after.filter((s) => s.out).map((s) => s.chat)).toEqual(['Equipe Inventada', 'Igor Modelo']);
    events = [];
    show(ANA, BRUNO, CARLA);
    start({ any: true, after: after.map(({ chat, state }) => ({ chat, state })) });
    show({ ...got(BRUNO, 'sou uma pessoa', 1), title: 'Equipe Inventada' }, ANA);
    await settle();
    show({ ...got(BRUNO, 'e insisto', 2), title: 'Equipe Inventada' }, ANA);
    await settle();
    expect(events.flatMap((e) => e.changes)).toEqual([{ chat: 'Equipe Inventada', event: { kind: 'ambiguous' } }]);
  });

  it('o que não dá para saber é dito: pode ter chegado mais de uma, e a de antes da meia-noite que já aparece como "ontem"', async () => {
    vi.setSystemTime(new Date(2026, 11, 20, 23, 55));
    show(ANA);
    start({ any: true });
    vi.setSystemTime(new Date(2026, 11, 21, 0, 2));
    show(got(BRUNO, 'boa noite', 4, 'ontem'), { ...CARLA, unreadLabel: undefined!, unreadText: undefined! }, got({ ...MUDA, muted: false }, 'velha', 1, 'sábado'));
    await settle();
    expect(events.flatMap((e) => e.changes)).toMatchObject([{ chat: 'Bruno Teste', event: { kind: 'message', count: 1, atLeast: true } }]);
  });

  it('uma silenciada que deixa de ser passa a contar só o que chega depois', async () => {
    start({ any: true });
    change({ ...got(MUDA, 'uma', 1) });
    await settle();
    change({ ...got(MUDA, 'uma', 1), muted: false });
    await settle();
    expect(told()).toEqual([]);
    change({ ...got(MUDA, 'duas', 2), muted: false });
    await settle();
    expect(told()).toEqual([['Igor Modelo', 1, 'duas']]);
  });

  it('reação, rascunho e mensagem do usuário não contam', async () => {
    start({ any: true });
    change({ ...BRUNO, time: '10:50', reaction: { emoji: '👍' } });
    change({ ...ANA, time: '10:50', preview: 'Me avisa' });
    change({ ...CARLA, preview: '', draft: 'segredo inventado' });
    await settle();
    expect(told()).toEqual([]);
    expect(JSON.stringify(events)).not.toContain('segredo');
  });
});

describe('continuar de onde parou', () => {
  it('com os estados do aviso anterior: o que já foi contado não volta, e o que chegou no meio conta, em cada conversa', async () => {
    start({ any: true });
    change(got(ANA, 'Vou sim'));
    change(got(BRUNO, 'Fechado'));
    await settle();
    const after = states();
    expect(told()).toHaveLength(2);
    // Com o agente ocupado: duas da Ana, nada do Bruno, uma de quem nem estava na lista.
    events = [];
    for (const fn of drop.splice(0)) fn();
    show(got({ ...ANA, title: 'Zeca Fictício' }, 'Oi', 1, '10:51'), { ...got(ANA, 'E você?', 3, '10:51'), index: 1 }, { ...got(BRUNO, 'Fechado'), index: 2 });
    const askedAt = Date.now();
    vi.setSystemTime(new Date(2026, 11, 20, 10, 53));
    start({ any: true, after, askedAt });
    await settle();
    expect(told().sort()).toEqual([['Ana Exemplo', 2, 'E você?'], ['Zeca Fictício', 1, 'Oi']]);
  });

  it('a mesma contagem com outro texto é outra mensagem, mesmo que a conversa só volte à lista depois do começo', async () => {
    start({ names: ['Bruno Teste'] });
    change(got(BRUNO, 'Fechado'));
    await settle();
    const after = states();
    events = [];
    show(ANA);
    start({ names: ['Bruno Teste'], after });
    await settle();
    show(ANA, got(BRUNO, 'Outra, no mesmo minuto'));
    await settle();
    expect(told()).toEqual([['Bruno Teste', 1, 'Outra, no mesmo minuto']]);
  });
});

describe('só olha, com pouco custo, e sempre acaba', () => {
  it('nada é clicado, rolado, focado nem mudado na página', async () => {
    const touched: string[] = [];
    vi.spyOn(EventTarget.prototype, 'dispatchEvent').mockImplementation((e) => { touched.push(e.type); return true; });
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => { touched.push('focus'); });
    vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(() => { touched.push('click'); });
    vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(() => { touched.push('scroll'); });
    start({ any: true });
    change(got(BRUNO, 'Fechado'));
    const html = document.body.innerHTML;
    await pass(WATCH_PULSE_MS * 2);
    expect(told()).toHaveLength(1);
    expect(document.body.innerHTML).toBe(html);
    expect(touched).toEqual([]);
  });

  it('só a linha que mudou é lida de novo, e muitas mudanças juntas são uma olhada', async () => {
    show(...Array.from({ length: 300 }, (_, i): ChatRowSpec => ({ index: i, title: 'Pessoa ' + i, time: '10:20', preview: 'Oi ' + i })));
    start({ any: true });
    await pass(WATCH_COALESCE_MS + 10);
    const title = vi.spyOn(Element.prototype, 'getAttribute');
    /** Linhas lidas: cada leitura pede o title do nome uma vez. */
    const read = (): number => title.mock.contexts.filter((el, i) => title.mock.calls[i]![0] === 'title' && (el as Element).closest('[data-testid="cell-frame-title"]') !== null).length;
    for (let n = 0; n < 20; n++) change(got({ index: 7, title: 'Pessoa 7', time: '10:20', preview: '' }, 'rajada ' + n, n + 1));
    await pass(WATCH_COALESCE_MS + 10);
    expect(read()).toBe(1);
    expect(told()).toEqual([['Pessoa 7', 20, 'rajada 19']]);
  });

  it('de tempos em tempos relê tudo, e a troca do elemento da lista não deixa nada velho', async () => {
    start({ any: true });
    await pass(WATCH_COALESCE_MS + 10);
    const title = vi.spyOn(Element.prototype, 'getAttribute');
    const read = (): number => title.mock.contexts.filter((el, i) => title.mock.calls[i]![0] === 'title' && (el as Element).closest('[data-testid="cell-frame-title"]') !== null).length;
    await pass(WATCH_PULSE_MS);
    expect(read()).toBe(ALL.length);
    const pane = document.querySelector('#pane-side')!;
    pane.replaceWith(pane.cloneNode(true));
    await pass(WATCH_PULSE_MS);
    change(got(BRUNO, 'Fechado'));
    await pass(WATCH_COALESCE_MS + 10);
    expect(told()).toEqual([['Bruno Teste', 1, 'Fechado']]);
  });

  it('um elemento reaproveitado para outra conversa vale pela que ele mostra agora', async () => {
    start({ any: true });
    const row = grid().querySelector('[data-testid="list-item-1"] span[title="Bruno Teste"]')!;
    row.setAttribute('title', 'Zeca Fictício');
    await settle();
    expect(states().map((s) => s.chat)).toContain('Zeca Fictício');
  });

  it('a porta caiu: não sobra observador nem timer', async () => {
    start({ any: true });
    drop[0]!();
    events = [];
    change(got(BRUNO, 'Fechado'));
    await pass(WATCH_PULSE_MS * 2);
    expect(events).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('diz quando a lista não mostra as mais novas, e quando volta', async () => {
    show({ ...BRUNO, index: 40 });
    start({ any: true });
    expect(events.at(-1)!.blind).toBe('scrolled');
    show(...ALL);
    await settle();
    expect(events.at(-1)!.blind).toBeNull();
    const [all, , custom] = [...document.querySelectorAll('[data-testid="chat_list_filters_row"] button[aria-pressed]')];
    all!.setAttribute('aria-pressed', 'false');
    custom!.setAttribute('aria-pressed', 'true');
    await pass(WATCH_PULSE_MS);
    expect(events.at(-1)!.blind).toBe('filtered');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await pass(WATCH_PULSE_MS);
    expect(events.at(-1)!.blind).toBe('hidden');
  });

  it('sem a lista e com parâmetro errado: recusa sem abrir porta', () => {
    expect(answerWatchListStart(document, { id: 'x' }, () => { throw new Error('x'); })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.body.innerHTML = '';
    expect(start({ any: true })).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
    expect(names).toEqual([]);
  });
});
