// @vitest-environment jsdom
import { WATCH_PORT_PREFIX, watchEventSchema } from '@zap/shared';
import type { WatchEvent, WatchState } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WATCH_COALESCE_MS, WATCH_PULSE_MS, WATCH_SETTLE_MS, answerWatchStart, clockMinutes, minutesAgo, stateOf } from '../src/watch';
import { WHATSAPP_APP_HTML, chatRow } from './fixtures/whatsapp-2026-12';
import type { ChatRowSpec } from './fixtures/whatsapp-2026-12';

// Tudo inventado. O relógio falso começa às 10:50; os observadores e as pausas são os de verdade, com o tempo adiantado à mão.
const ANA = 'Ana Exemplo';
const unread = (n: number): Pick<ChatRowSpec, 'unreadLabel' | 'unreadText'> => ({ unreadLabel: n + (n === 1 ? ' mensagem não lida' : ' mensagens não lidas'), unreadText: String(n) });
const OTHERS: ChatRowSpec[] = [
  { index: 1, title: 'Bruno Teste', time: '10:30', preview: 'Combinado então' },
  { index: 2, title: 'Carla Modelo', time: 'ontem', preview: 'Me liga quando puder', ...unread(2) },
];
/** A última do começo: do usuário, de dez minutos atrás. */
const ASKED: ChatRowSpec = { index: 0, title: ANA, time: '10:40', preview: 'Você vem hoje?', sentByMe: true };

let events: WatchEvent[];
let drop: (() => void)[];
let disconnected: number;
let names: string[];

const grid = (): Element => document.querySelector('[role="grid"]')!;
const show = (...rows: ChatRowSpec[]): void => { grid().innerHTML = rows.map(chatRow).join(''); };
const ana = (over: Partial<ChatRowSpec> = {}, others = OTHERS): void => show({ ...ASKED, sentByMe: false, ...over }, ...others);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
/** O tempo de a página mudar, ser olhada e uma dúvida se resolver. */
const settle = (): Promise<unknown> => pass(WATCH_COALESCE_MS + WATCH_SETTLE_MS + 100);

/** Começa uma observação nova; a de antes para, como quando a espera dela acaba. */
function start(over: { name?: string; askedAt?: number; after?: WatchState } = {}) {
  for (const fn of drop.splice(0)) fn();
  return answerWatchStart(document, { id: 'espera-1', name: ANA, askedAt: Date.now(), ...over }, (name) => {
    names.push(name);
    return {
      postMessage: (m) => { events.push(watchEventSchema.parse(m)); },
      disconnect: () => { disconnected++; },
      onDisconnect: { addListener: (fn) => { drop.push(fn); } },
    };
  }, () => new Date(), sleep);
}
const messages = () => events.filter((e) => e.kind === 'message');
const count = (): number => messages().reduce((n, e) => n + (e.kind === 'message' ? e.count : 0), 0);
const previews = (): (string | undefined)[] => messages().map((e) => (e.kind === 'message' ? e.message?.preview : undefined));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 20, 10, 50, 10) });
  document.body.innerHTML = WHATSAPP_APP_HTML;
  events = [];
  drop = [];
  names = [];
  disconnected = 0;
  show(ASKED, ...OTHERS);
});
afterEach(() => {
  for (const fn of drop) fn();
  vi.useRealTimers();
});

describe('mensagem nova', () => {
  it('a contagem subiu: conta quantas, com a última prévia', async () => {
    expect(start()).toEqual({ watching: true, mounted: true });
    expect(names).toEqual([WATCH_PORT_PREFIX + 'espera-1']);
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await pass(WATCH_COALESCE_MS + 10);
    expect(messages()).toEqual([{ kind: 'message', count: 1, message: { time: '10:50', preview: 'Vou sim' }, state: expect.objectContaining({ count: 1, mine: false }) }]);
    ana({ time: '10:50', preview: 'Levo o bolo', ...unread(3) });
    await settle();
    expect(count()).toBe(3);
    expect(previews()).toEqual(['Vou sim', 'Levo o bolo']);
  });

  it('o mesmo texto de novo, no mesmo minuto: a contagem prova', async () => {
    ana({ time: '10:50', preview: 'ok', ...unread(1) });
    start();
    await settle();
    expect(messages()).toMatchObject([{ count: 1, already: true }]);
    ana({ time: '10:50', preview: 'ok', ...unread(2) });
    await settle();
    expect(count()).toBe(2);
  });

  it('conversa aberta em foco: sem contagem, valem a hora e o texto, depois de a linha assentar', async () => {
    start();
    ana({ time: '10:50', preview: 'Vou sim' });
    await pass(WATCH_COALESCE_MS + 10);
    expect(messages()).toEqual([]);
    await pass(WATCH_SETTLE_MS);
    expect(previews()).toEqual(['Vou sim']);
    ana({ time: '10:50', preview: 'Levo o bolo' });
    await settle();
    expect(previews()).toEqual(['Vou sim', 'Levo o bolo']);
  });

  it('a contagem que chega um instante depois do texto (visto ao vivo) não conta duas vezes', async () => {
    start();
    ana({ time: '10:50', preview: 'Vou sim' });
    await pass(WATCH_COALESCE_MS + 10);
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await settle();
    expect(count()).toBe(1);
    expect(previews()).toEqual(['Vou sim']);
  });

  it('o mesmo texto que o usuário tinha acabado de mandar', async () => {
    show({ ...ASKED, time: '10:50', preview: 'Bom dia' }, ...OTHERS);
    start();
    ana({ time: '10:50', preview: 'Bom dia' });
    await settle();
    expect(previews()).toEqual(['Bom dia']);
  });

  it('o usuário leu e veio outra: a mesma contagem, com a hora andando', async () => {
    ana({ time: '10:41', preview: 'Oi', ...unread(1) });
    start();
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await settle();
    expect(count()).toBe(2);
  });

  it('duas seguidas antes de a primeira assentar: conta as duas', async () => {
    start();
    ana({ time: '10:50', preview: 'Vou sim' });
    await pass(WATCH_COALESCE_MS + 10);
    ana({ time: '10:50', preview: 'Levo o bolo' });
    await settle();
    expect(previews()).toEqual(['Vou sim', 'Levo o bolo']);
    expect(count()).toBe(2);
  });

  it('com um rascunho na caixa, a linha não mostra a mensagem: conta sem o texto, e a prévia vem quando aparecer', async () => {
    show({ ...ASKED, preview: '', sentByMe: false, draft: 'segredo inventado' }, ...OTHERS);
    start();
    ana({ time: '10:50', preview: '', draft: 'segredo inventado', ...unread(1) });
    await settle();
    expect(messages()).toMatchObject([{ count: 1 }]);
    expect(previews()).toEqual([undefined]);
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await settle();
    expect(count()).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'changed', message: { time: '10:50', preview: 'Vou sim' } }));
    expect(JSON.stringify(events)).not.toContain('segredo');
  });

  it('grupo: quem mandou e a mídia vão junto', async () => {
    show({ index: 0, title: 'Equipe Inventada', time: '10:40', preview: 'Oi', sender: 'Gil Teste' });
    start({ name: 'Equipe Inventada' });
    show({ index: 0, title: 'Equipe Inventada', time: '10:50', preview: 'Foto', media: 'Foto', sender: 'Elisa Modelo', ...unread(1) });
    await settle();
    expect(messages()).toMatchObject([{ count: 1, message: { time: '10:50', preview: 'Foto', sender: 'Elisa Modelo', media: true } }]);
  });
});

describe('o que não é resposta', () => {
  const quiet = async (change: () => void): Promise<void> => {
    start();
    await settle();
    change();
    await settle();
    await pass(WATCH_PULSE_MS * 2);
    expect(messages()).toEqual([]);
  };

  it('uma reação, e a volta da prévia quando ela sai', async () => {
    ana({ time: '10:49', preview: 'Que horas?' });
    start({ askedAt: Date.now() });
    await settle();
    ana({ time: '10:50', preview: 'Você vem hoje?', reaction: { emoji: '👍' } });
    await settle();
    ana({ time: '10:49', preview: 'Que horas?' });
    await settle();
    expect(messages()).toEqual([]);
  });

  it('uma mensagem do próprio usuário', () => quiet(() => show({ ...ASKED, time: '10:50', preview: 'Me avisa' }, ...OTHERS)));

  it('uma mensagem do usuário que aparece antes do tique dela', async () => {
    start();
    ana({ time: '10:50', preview: 'Me avisa' });
    await pass(WATCH_COALESCE_MS + 500);
    show({ ...ASKED, time: '10:50', preview: 'Me avisa' }, ...OTHERS);
    await settle();
    expect(messages()).toEqual([]);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'mine' }));
  });

  it('um rascunho', () => quiet(() => ana({ preview: '', draft: 'segredo inventado' })));

  it('a bolinha de não lida, posta e tirada', async () => {
    ana({ time: '10:41', preview: 'Oi' });
    start();
    ana({ time: '10:41', preview: 'Oi', unreadLabel: 'Não lidas' });
    await settle();
    ana({ time: '10:41', preview: 'Oi' });
    await settle();
    expect(messages()).toEqual([]);
  });

  it('a contagem que zera porque o usuário leu', async () => {
    ana({ time: '10:41', preview: 'Oi', ...unread(2) });
    start();
    await settle();
    expect(count()).toBe(2);
    ana({ time: '10:41', preview: 'Oi' });
    await settle();
    expect(count()).toBe(2);
  });

  it('a linha redesenhada, noutra posição ou com a hora que virou "ontem"', () => quiet(() => {
    show({ ...OTHERS[0]!, index: 0 }, { ...ASKED, index: 1 });
    show({ ...ASKED, index: 5, time: 'ontem' });
  }));

  it('uma mensagem antiga editada, e a última apagada (volta a de antes)', async () => {
    ana({ time: '10:41', preview: 'Vou as 8' });
    start();
    ana({ time: '10:41', preview: 'Vou às 9' });
    await settle();
    ana({ time: '09:12', preview: 'Bom dia' });
    await settle();
    expect(messages()).toEqual([]);
  });

  it('"digitando" e uma apagada, também no minuto de agora', () => quiet(() => {
    for (const preview of ['digitando…', 'Mensagem apagada', 'Você apagou esta mensagem']) ana({ time: '10:50', preview });
  }));

  it('um aviso do sistema num grupo, também com não lidas: não troca o texto da resposta', async () => {
    show({ index: 0, title: 'Equipe Inventada', time: '10:40', preview: 'Oi', sender: 'Gil Teste' });
    start({ name: 'Equipe Inventada' });
    show({ index: 0, title: 'Equipe Inventada', time: '10:50', preview: 'Vou sim', sender: 'Gil Teste', ...unread(1) });
    await settle();
    show({ index: 0, title: 'Equipe Inventada', time: '10:50', preview: 'Alguém entrou', ...unread(1) });
    await settle();
    expect(previews()).toEqual(['Vou sim']);
    expect(events.some((e) => e.kind === 'changed')).toBe(false);
  });

  it('um aviso do sistema num grupo, sem contagem', async () => {
    show({ index: 0, title: 'Equipe Inventada', time: '10:40', preview: 'Oi', sender: 'Gil Teste' });
    start({ name: 'Equipe Inventada' });
    show({ index: 0, title: 'Equipe Inventada', time: '10:50', preview: 'Alguém entrou' });
    await settle();
    expect(messages()).toEqual([]);
  });

  it('uma mensagem de outra conversa', () => quiet(() => show(ASKED, { ...OTHERS[0]!, time: '10:50', preview: 'Oi', ...unread(1) })));
});

describe('o começo', () => {
  it('já havia não lidas: conta na hora, como already', async () => {
    ana({ time: 'ontem', preview: 'Me responde', ...unread(4) });
    start();
    expect(messages()).toEqual([{ kind: 'message', count: 4, already: true, message: { time: 'ontem', preview: 'Me responde' }, state: expect.anything() }]);
  });

  it('chegou entre o pedido e a observação, e já foi lida: conta; a de antes do pedido, não', async () => {
    ana({ time: '10:49', preview: 'Vou sim' });
    start({ askedAt: new Date(2026, 11, 20, 10, 49, 5).getTime() });
    await settle();
    expect(messages()).toMatchObject([{ count: 1, already: true, message: { preview: 'Vou sim' } }]);
    events = [];
    start();
    await settle();
    expect(messages()).toEqual([]);
  });

  it('com o estado do aviso anterior: o que já foi avisado não volta, e o que chegou no meio conta', async () => {
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    start();
    const seen = messages()[0]!;
    const after = seen.kind === 'message' ? seen.state : undefined;
    events = [];
    start({ after: after! });
    await settle();
    expect(messages()).toEqual([]);
    // O agente leu a conversa e ela voltou só com a bolinha; depois chegou outra.
    ana({ time: '10:50', preview: 'Vou sim', unreadLabel: 'Não lidas' });
    await settle();
    expect(messages()).toEqual([]);
    ana({ time: '10:51', preview: 'E você?', ...unread(1) });
    // O estado guardado ainda tem a contagem do aviso: a mesma contagem, com outra mensagem, é uma nova.
    events = [];
    start({ after: after! });
    await settle();
    expect(messages()).toMatchObject([{ count: 1, message: { preview: 'E você?' } }]);
    expect(messages()[0]).not.toHaveProperty('already');
    ana({ time: '10:50', preview: 'Outra, no mesmo minuto', ...unread(1) });
    events = [];
    start({ after: after! });
    expect(messages()).toMatchObject([{ count: 1, message: { preview: 'Outra, no mesmo minuto' } }]);
  });

  it('três chegaram depois de o usuário ler: conta as três', async () => {
    ana({ time: '10:50', preview: 'c', ...unread(3) });
    start({ after: { count: 5, time: '10:41', key: 'outra', mine: false, group: false } });
    await settle();
    expect(count()).toBe(3);
  });

  it('sem a lista, parâmetro errado e homônimas: recusa sem abrir porta nem dizer o nome', () => {
    show(ASKED, { ...ASKED, index: 1 });
    expect(start()).toMatchObject({ ok: false, error: { code: 'CHAT_AMBIGUOUS' } });
    expect(JSON.stringify(start())).not.toContain(ANA);
    expect(start({ name: '' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.body.innerHTML = '<div id="app"></div>';
    expect(start()).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
    expect(names).toEqual([]);
  });

  it('um nome parecido é outra conversa', async () => {
    show({ ...ASKED, title: 'Jose Fictício' });
    expect(start({ name: 'José Fictício' })).toEqual({ watching: true, mounted: false });
    show({ ...ASKED, title: 'Jose Fictício', sentByMe: false, time: '10:50', preview: 'Oi', ...unread(1) });
    await settle();
    expect(messages()).toEqual([]);
  });
});

describe('fora das linhas montadas', () => {
  it('a mensagem traz a conversa para o topo', async () => {
    show(...OTHERS);
    expect(start()).toEqual({ watching: true, mounted: false });
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await settle();
    expect(messages()).toMatchObject([{ count: 1, message: { preview: 'Vou sim' } }]);
    expect(messages()[0]).not.toHaveProperty('already');
  });

  it('o usuário rolou até ela: a mensagem antiga não conta, a seguinte sim', async () => {
    show(...OTHERS);
    start();
    ana({ index: 30, time: 'terça', preview: 'Tchau', ...unread(1) });
    await settle();
    expect(messages()).toEqual([]);
    ana({ time: '10:50', preview: 'Vou sim', ...unread(2) });
    await settle();
    expect(count()).toBe(1);
  });

  it('saiu das montadas e voltou: vale o último estado', async () => {
    start();
    show(...OTHERS);
    await settle();
    show(ASKED, ...OTHERS);
    await settle();
    expect(messages()).toEqual([]);
    show(...OTHERS);
    await settle();
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await settle();
    expect(count()).toBe(1);
  });

  it('diz quando a lista não está à vista: rolada, em pesquisa, com um filtro, janela minimizada', async () => {
    show({ ...OTHERS[0]!, index: 40 });
    start();
    const views = () => events.flatMap((e) => (e.kind === 'view' ? [[e.seen, e.blind]] : []));
    expect(views()).toEqual([[false, 'scrolled']]);
    // Resultados da pesquisa: linhas sem posição na lista, mesmo com o nome.
    show(ASKED);
    for (const el of document.querySelectorAll('[data-chatlist-index]')) el.removeAttribute('data-chatlist-index');
    await settle();
    expect(views().at(-1)).toEqual([false, 'search']);
    const [all, , custom] = [...document.querySelectorAll('[data-testid="chat_list_filters_row"] button[aria-pressed]')];
    all!.setAttribute('aria-pressed', 'false');
    custom!.setAttribute('aria-pressed', 'true');
    show(...OTHERS);
    await pass(WATCH_PULSE_MS);
    expect(views().at(-1)).toEqual([false, 'filtered']);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await pass(WATCH_PULSE_MS);
    expect(views().at(-1)).toEqual([false, 'hidden']);
    vi.restoreAllMocks();
    show(ASKED, ...OTHERS);
    await settle();
    expect(views().at(-1)).toEqual([true, null]);
  });
});

describe('só olha, e sempre acaba', () => {
  it('nada é clicado, rolado, focado nem mudado na página', async () => {
    const touched: string[] = [];
    const dispatch = vi.spyOn(EventTarget.prototype, 'dispatchEvent').mockImplementation(function (this: EventTarget, e) { touched.push('evento ' + e.type); return true; });
    const focus = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => { touched.push('focus'); });
    const click = vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(() => { touched.push('click'); });
    const top = vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(() => { touched.push('scroll'); });
    start();
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    const html = document.body.innerHTML;
    await settle();
    await pass(WATCH_PULSE_MS * 3);
    expect(count()).toBe(1);
    expect(document.body.innerHTML).toBe(html);
    for (const s of [dispatch, focus, click, top]) s.mockRestore();
    expect(touched).toEqual([]);
  });

  it('a porta caiu: para de observar e não sobra nem um timer', async () => {
    const off = vi.spyOn(MutationObserver.prototype, 'disconnect');
    start();
    drop[0]!();
    expect(off).toHaveBeenCalled();
    off.mockRestore();
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await pass(WATCH_PULSE_MS * 2);
    expect(messages()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('o WhatsApp trocou o elemento da lista: observa o novo', async () => {
    start();
    const pane = document.querySelector('#pane-side')!;
    pane.replaceWith(pane.cloneNode(true));
    await pass(WATCH_PULSE_MS);
    ana({ time: '10:50', preview: 'Vou sim', ...unread(1) });
    await pass(WATCH_COALESCE_MS + 10);
    expect(count()).toBe(1);
  });

  it('apareceu uma homônima: acaba, mas não por uma linha desenhada duas vezes por um instante', async () => {
    start();
    show(ASKED, { ...ASKED, index: 1 });
    await pass(WATCH_COALESCE_MS + 100);
    show(ASKED, ...OTHERS);
    await settle();
    expect(events.some((e) => e.kind === 'end')).toBe(false);
    show(ASKED, { ...ASKED, index: 1, preview: 'Outra' });
    await settle();
    await settle();
    expect(events.at(-1)).toEqual({ kind: 'end', reason: 'ambiguous' });
    expect(disconnected).toBe(1);
  });
});

describe('a hora da lista', () => {
  it('lê 24 h e 12 h; o resto não é hora', () => {
    expect(['10:42', '0:05', '12:10 AM', '12:10 PM', '1:05 p.m.', 'ontem', '08/12/2026', ''].map(clockMinutes)).toEqual([642, 5, 10, 730, 785, null, null, null]);
  });

  it('há quantos minutos, passando pela meia-noite e com um minuto à frente', () => {
    const at = (h: number, m: number) => new Date(2026, 11, 20, h, m);
    expect(minutesAgo('23:58', at(0, 3))).toBe(5);
    expect(minutesAgo('10:51', at(10, 50))).toBe(0);
    expect(minutesAgo('ontem', at(10, 50))).toBeNull();
  });

  it('a virada da meia-noite não esconde a resposta', async () => {
    vi.setSystemTime(new Date(2026, 11, 20, 23, 58));
    show({ ...ASKED, time: '23:57' });
    start();
    vi.setSystemTime(new Date(2026, 11, 21, 0, 1));
    ana({ time: '00:01', preview: 'Cheguei' });
    await settle();
    expect(previews()).toEqual(['Cheguei']);
  });

  it('o estado não leva o texto', () => {
    const s = stateOf({ kind: 'received', item: { name: ANA, time: '10:50', preview: 'segredo inventado' } });
    expect(JSON.stringify(s)).not.toContain('segredo');
    expect(JSON.stringify(s)).not.toContain(ANA);
  });
});
