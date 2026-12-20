// @vitest-environment jsdom
import { CONTACT_RESULTS_MAX, OPEN_CONTACT_DEADLINE_MS } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteOpenMark, readLastMessageId, takeOpenMark } from '../src/baseline';
import type { Pace } from '../src/chatlist';
import {
  CONTACT_RESULTS_WAIT, answerOpenContact, domContactPage, isContactSection, matchContacts, openContact,
} from '../src/contact';
import type { ContactItem, ContactPage } from '../src/contact';
import { CLICK_PACE } from '../src/openchat';
import contactSource from '../src/contact.ts?raw';
import {
  NO_QUERY_RESULTS, SELF_NAME, conversationHtml, drawerHtml, newChatPageHtml,
} from './fixtures/newchat-2026-12';
import type { ResultSpec, RowShape } from './fixtures/newchat-2026-12';
import { HEADER_EMOJI_ALT, LIST_EMOJI } from './fixtures/whatsapp-2026-12';
import type { ChatRowSpec } from './fixtures/whatsapp-2026-12';

// Nomes inventados.
const BRUNO = 'Bruno Teste';
const FIXTURE_NAMES = ['Bruno', 'Ana Exemplo', 'Carla Modelo', SELF_NAME, 'Grupos', 'Brúno', 'bruno'];

function fakePace(seed = 7) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

type Ev = { kind: 'click'; el: string } | { kind: 'insert'; s: string };

interface FakeOptions {
  button?: boolean | 'disabled';
  /** O painel nunca mostra a pesquisa. */
  noSearch?: boolean;
  focusOk?: boolean;
  /** A pesquisa descarta o texto a partir deste caractere (o React perdeu a mudança). */
  dropFrom?: number;
  /** insertText recusa (o foco saiu) a partir desta inserção. */
  rejectFrom?: number;
  /** Resultados com algo na pesquisa (padrão: um contato BRUNO sob "Contatos"). */
  results?: readonly ResultSpec[];
  /** Resultados a partir da leitura N (para mudar antes do clique ou nunca assentar). */
  resultsAt?: (read: number) => readonly ResultSpec[] | null;
  unread?: boolean | null | ((call: number) => boolean | null);
  failOpen?: boolean;
  /** Título do cabeçalho depois do clique na linha (padrão: o título da linha). */
  header?: string;
  hidden?: boolean;
  /** A lista de resultados não está inteira (rola ou tem buracos); número: a partir da leitura N. */
  incomplete?: boolean | number;
  /** Conversa já aberta antes de tudo, com este título (nó do cabeçalho 'h0'). */
  before?: string;
  /**
   * O que o clique na linha faz: 'open' (padrão: fecha o painel e abre a conversa num cabeçalho novo), 'noop' (nada: o painel
   * continua aberto), 'keepPanel' (abre a conversa, mas o painel continua aberto).
   */
  rowClick?: 'open' | 'noop' | 'keepPanel';
  /** O seletor do nó do cabeçalho não acha nada (o título ainda é lido): conversation() devolve node null. */
  noHeaderNode?: boolean;
}

/** Página falsa: o botão abre o painel, o texto digitado vai para a pesquisa, a linha abre a conversa. */
function fakePage(o: FakeOptions, pace: Pace) {
  const events: Ev[] = [];
  let panel = false;
  let focused = false;
  let query = '';
  let inserts = 0;
  let reads = 0;
  let unreadCalls = 0;
  let header: string | null = o.before ?? null;
  let headerNode = 'h0';
  let nodes = 0;
  void pace;
  const toItems = (specs: readonly ResultSpec[]): ContactItem<string>[] =>
    specs.map((s, i) =>
      'header' in s ? { kind: 'header', text: s.header }
        : 'self' in s ? { kind: 'row', el: 'self', title: s.self, self: true }
        : { kind: 'row', el: 'row:' + i + ':' + s.contact, title: s.contact === '' ? null : s.contact, self: false });
  const complete = (): boolean =>
    o.incomplete === undefined || o.incomplete === false ? true : o.incomplete === true ? false : reads < o.incomplete;
  const page: ContactPage<string> = {
    isHidden: () => o.hidden ?? false,
    newChatButton: () => (o.button === false ? null : { el: 'button', disabled: o.button === 'disabled' }),
    hasSearch: () => panel && !o.noSearch,
    async focusSearch() {
      focused = o.focusOk ?? true;
      return focused;
    },
    insertText(s) {
      events.push({ kind: 'insert', s });
      if (!focused || (o.rejectFrom !== undefined && inserts >= o.rejectFrom)) return false;
      if (o.dropFrom === undefined || inserts < o.dropFrom) query += s;
      inserts++;
      return true;
    },
    searchValue: () => (panel ? query : null),
    results() {
      if (!panel) return null;
      reads++;
      if (o.resultsAt) {
        const at = o.resultsAt(reads);
        return at === null ? null : { items: toItems(at), complete: complete() };
      }
      return { items: toItems(query === '' ? NO_QUERY_RESULTS : o.results ?? [{ header: 'Contatos' }, { contact: BRUNO }]), complete: complete() };
    },
    panelOpen: () => panel,
    conversation: () => (header === null ? null : { node: o.noHeaderNode ? null : headerNode, title: header }),
    backButton: () => (panel ? 'back' : null),
    listedUnread: () => {
      unreadCalls++;
      return typeof o.unread === 'function' ? o.unread(unreadCalls) : o.unread ?? null;
    },
    async click(el) {
      events.push({ kind: 'click', el });
      if (el === 'button') panel = true;
      else if (el === 'back') panel = false;
      else if (o.rowClick !== 'noop') {
        if (o.rowClick !== 'keepPanel') panel = false;
        if (!o.failOpen) {
          header = o.header ?? el.split(':').slice(2).join(':');
          headerNode = 'h' + ++nodes;
        }
      }
    },
    async waitOpen(matches, extra, timeoutMs, p) {
      if (header !== null && matches(header) && extra()) return header;
      await p.sleep(timeoutMs);
      return null;
    },
  };
  const clicks = (): string[] => events.filter((e): e is Ev & { kind: 'click' } => e.kind === 'click').map((e) => e.el);
  return { page, events, clicks, query: () => query };
}

/** Nenhum evento de tecla (sessão 0.5): a pesquisa só recebe inserções de texto. */
function expectNoEnter(events: Ev[]): void {
  expect(events.map((e) => e.kind).filter((k) => k !== 'click' && k !== 'insert')).toEqual([]);
  for (const e of events) if (e.kind === 'insert') expect(e.s).not.toMatch(/[\r\n\t]/);
}

/** Nenhuma falha clica numa linha; nenhum evento de tecla fora de um caractere imprimível; mensagem sem nomes da fixture. */
function expectSafeFailure(r: unknown, clicks: string[], events: Ev[]): void {
  expect(r).toMatchObject({ ok: false });
  expect(clicks.filter((c) => c.startsWith('row:') || c === 'self')).toEqual([]);
  expectNoEnter(events);
  const message = (r as { error: { message: string } }).error.message;
  for (const n of FIXTURE_NAMES) expect(message.toLowerCase(), message).not.toContain(n.toLowerCase());
}

describe('isContactSection e matchContacts', () => {
  it('rótulos conhecidos (sem maiúsculas nem acentos), uma letra só e "#" são de contatos; outros cabeçalhos não', () => {
    for (const h of ['Contatos', 'CONTATOS', 'Contacts', 'Contatos no WhatsApp', 'contacts on whatsapp', 'B', 'é', '#']) expect(isContactSection(h), h).toBe(true);
    for (const h of ['Grupos', 'Conversas', 'Groups', 'Chats', 'Mensagens', 'Outros contatos', 'AB', '', '##']) expect(isContactSection(h), h).toBe(false);
  });

  it('a seção de cada linha é a do último cabeçalho antes dela; sem cabeçalho antes não é contato; a "(você)" nunca é candidata', () => {
    const items: ContactItem<string>[] = [
      { kind: 'row', el: 'x', title: BRUNO, self: false },
      { kind: 'header', text: 'Contatos' },
      { kind: 'row', el: 'a', title: 'bruno teste', self: false },
      { kind: 'row', el: 'b', title: 'Carla Modelo', self: false },
      { kind: 'header', text: 'Grupos' },
      { kind: 'row', el: 'g', title: 'Brúno Teste', self: false },
      { kind: 'row', el: 's', title: BRUNO, self: true },
      { kind: 'row', el: 'n', title: null, self: false },
      { kind: 'row', el: 's2', title: null, self: true },
    ];
    const m = matchContacts(items, BRUNO);
    expect(m.rows).toBe(5);
    expect(m.candidates.map((c) => c.el)).toEqual(['a']);
    expect(m.others).toBe(3);
    // A linha sem nome legível conta (pode ser o contato); a "(você)" sem nome, não.
    expect(m.unreadable).toBe(1);
  });

  it('sessão 4.5: lista sem cabeçalho nenhum (a sonda com o nome digitado): as linhas contam como contatos, a "(você)" nunca', () => {
    const row = (el: string, title: string | null, self = false): ContactItem<string> => ({ kind: 'row', el, title, self });
    expect(matchContacts([row('a', BRUNO)], 'bruno teste')).toEqual({ rows: 1, candidates: [{ el: 'a', title: BRUNO }], others: 0, unreadable: 0 });
    expect(matchContacts([row('a', 'Ana Exemplo')], BRUNO)).toMatchObject({ rows: 1, candidates: [], others: 0 });
    expect(matchContacts([row('a', BRUNO), row('b', 'BRUNO TESTE')], BRUNO).candidates.map((c) => c.el)).toEqual(['a', 'b']);
    expect(matchContacts([row('s', BRUNO, true), row('a', 'Ana Exemplo')], BRUNO)).toMatchObject({ rows: 1, candidates: [], others: 1 });
    expect(matchContacts([row('a', BRUNO), row('n', null)], BRUNO)).toMatchObject({ candidates: [{ el: 'a' }], unreadable: 1 });
    // Com um cabeçalho em qualquer lugar da lista, vale a regra de antes: a linha antes do primeiro cabeçalho não é contato.
    for (const header of ['Grupos', 'Contatos', 'B']) {
      const m = matchContacts([row('a', BRUNO), { kind: 'header', text: header }, row('b', 'Ana Exemplo')], BRUNO);
      expect(m, header).toMatchObject({ rows: 2, candidates: [], others: 1 });
    }
  });
});

describe('openContact (página falsa)', () => {
  it('um contato exato: botão, digitação, clique na linha; devolve o título do cabeçalho', async () => {
    const pace = fakePace();
    const f = fakePage({}, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toEqual({ name: BRUNO, opened: true });
    expect(f.clicks()).toEqual(['button', 'row:1:' + BRUNO]);
    expect(f.query()).toBe(BRUNO);
    // Um caractere por inserção, sem eventos de tecla em volta.
    expect(f.events.filter((e) => e.kind === 'insert')).toHaveLength(BRUNO.length);
    expect(f.events.slice(0, 3).map((e) => e.kind)).toEqual(['click', 'insert', 'insert']);
    expectNoEnter(f.events);
    expect(pace.now()).toBeLessThan(OPEN_CONTACT_DEADLINE_MS);
  });

  it('pausas de pessoa: entre os caracteres, e o mínimo dos resultados depois do último', async () => {
    const pace = fakePace();
    const f = fakePage({}, pace);
    const at: number[] = [];
    const results = f.page.results.bind(f.page);
    f.page.results = () => (at.push(pace.now()), results());
    const typedAt: number[] = [];
    const insert = f.page.insertText.bind(f.page);
    f.page.insertText = (s) => (typedAt.push(pace.now()), insert(s));
    await openContact(f.page, pace, { name: BRUNO });
    expect(at[0]! - typedAt[typedAt.length - 1]!).toBeGreaterThanOrEqual(CONTACT_RESULTS_WAIT.minWaitMs);
    expect(new Set(typedAt).size).toBe(typedAt.length);
  });

  it('sem maiúsculas nem acentos: abre (o resultado traz o nome como está salvo)', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: 'Brúno Teste' }] }, pace);
    expect(await openContact(f.page, pace, { name: 'bruno teste' })).toEqual({ name: 'Brúno Teste', opened: true });
    expect(f.clicks()).toEqual(['button', 'row:1:Brúno Teste']);
  });

  it('sob o índice alfabético (cabeçalho de uma letra) também é contato; outros contatos na lista não atrapalham', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ header: 'B' }, { contact: 'Bruna Teste' }, { contact: BRUNO }, { contact: 'Bruno Testes' }] }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ opened: true });
    expect(f.clicks()).toEqual(['button', 'row:2:' + BRUNO]);
  });

  it('nenhum contato com o nome: CONTACT_NOT_FOUND e o painel fechado (voltar)', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: 'Bruna Teste' }] }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('lista vazia (sem resultados): CONTACT_NOT_FOUND', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [] }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(f.clicks()).toEqual(['button', 'back']);
  });

  it('lista com cabeçalho: a linha com o nome antes do primeiro cabeçalho não é contato (CONTACT_AMBIGUOUS), sem clicar nela', async () => {
    for (const header of ['Grupos', 'Contatos']) {
      const pace = fakePace();
      const f = fakePage({ results: [{ contact: BRUNO }, { header }, { contact: 'Ana Exemplo' }] }, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r, header).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f.clicks(), f.events);
    }
  });

  it('sessão 4.5: lista sem cabeçalho nenhum (a sonda com o nome digitado), uma linha com o nome exato: abre', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ contact: BRUNO }] }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toEqual({ name: BRUNO, opened: true });
    expect(f.clicks()).toEqual(['button', 'row:0:' + BRUNO]);
    expectNoEnter(f.events);
  });

  it('sessão 4.5: sem cabeçalho, nome que não casa (o nome curto) ou lista vazia: CONTACT_NOT_FOUND sem clicar', async () => {
    for (const results of [[{ contact: BRUNO }], []] as (readonly ResultSpec[])[]) {
      const pace = fakePace();
      const f = fakePage({ results }, pace);
      const r = await openContact(f.page, pace, { name: 'Bruno' });
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND', message: expect.stringContaining(results.length + ' resultado') } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f.clicks(), f.events);
    }
  });

  it('sessão 4.5: sem cabeçalho, dois homônimos (sem maiúsculas nem acentos): CONTACT_AMBIGUOUS sem clicar', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ contact: BRUNO }, { contact: 'Brúno TESTE' }] }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: expect.stringContaining('2 contatos') } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('sessão 4.5: sem cabeçalho, a "(você)" nunca: só ela casa, ou ela e um contato com o nome: CONTACT_AMBIGUOUS', async () => {
    for (const results of [[{ self: BRUNO }, { contact: 'Ana Exemplo' }], [{ self: BRUNO }, { contact: BRUNO }]] as (readonly ResultSpec[])[]) {
      const pace = fakePace();
      const f = fakePage({ results }, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f.clicks(), f.events);
    }
  });

  it('sessão 4.5: sem cabeçalho na espera, um cabeçalho que aparece até a releitura antes do clique: CHAT_OPEN_FAILED sem clicar', async () => {
    const pace = fakePace();
    const f = fakePage({ resultsAt: (n) => (n <= 2 ? [{ contact: BRUNO }] : [{ contact: BRUNO }, { header: 'Grupos' }, { contact: 'Ana Exemplo' }]) }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('sessão 4.5: sem cabeçalho, as outras proteções continuam (resultados demais, linha ilegível, telefone)', async () => {
    const many: ResultSpec[] = [{ contact: BRUNO }];
    for (let i = 0; i < CONTACT_RESULTS_MAX; i++) many.push({ contact: 'Bruno Inventado ' + String.fromCharCode(65 + i) });
    for (const [results, code] of [[many, 'CONTACT_AMBIGUOUS'], [[{ contact: BRUNO }, { contact: '' }], 'CONTACT_AMBIGUOUS']] as const) {
      const pace = fakePace();
      const f = fakePage({ results }, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r).toMatchObject({ ok: false, error: { code } });
      expectSafeFailure(r, f.clicks(), f.events);
    }
    const pace = fakePace();
    const f = fakePage({ incomplete: true, results: [{ contact: BRUNO }] }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    const p2 = fakePace();
    const g = fakePage({}, p2);
    const results = g.page.results.bind(g.page);
    g.page.results = () => (results() === null ? null : { items: [{ kind: 'row', el: 'row:0:x', title: '1234567', self: false }], complete: true });
    expect(await openContact(g.page, p2, { name: '1234567' })).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(g.clicks()).toEqual(['button', 'back']);
  });

  it('dois homônimos na seção de contatos: CONTACT_AMBIGUOUS, painel fechado', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: BRUNO }, { contact: 'BRUNO TESTE' }] }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: expect.stringContaining('2 contatos') } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('homônimo sob um cabeçalho que não é de contatos ("Grupos"): CONTACT_AMBIGUOUS', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: BRUNO }, { header: 'Grupos' }, { contact: BRUNO }] }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('só a linha "(você)" casa: erro sem clicar nela', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ self: SELF_NAME }, { header: 'Contatos' }, { contact: 'Ana Exemplo' }] }, pace);
    const r = await openContact(f.page, pace, { name: SELF_NAME });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('a "(você)" com o nome e também um contato com ele: CONTACT_AMBIGUOUS', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ self: BRUNO }, { header: 'Contatos' }, { contact: BRUNO }] }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(f.clicks()).toEqual(['button', 'back']);
  });

  it('resultados demais (mais que CONTACT_RESULTS_MAX linhas): CONTACT_AMBIGUOUS pedindo o nome completo', async () => {
    const pace = fakePace();
    const many: ResultSpec[] = [{ self: SELF_NAME }, { header: 'Contatos' }, { contact: BRUNO }];
    for (let i = 0; i < CONTACT_RESULTS_MAX; i++) many.push({ contact: 'Bruno Inventado ' + String.fromCharCode(65 + i) });
    const f = fakePage({ results: many }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: expect.stringContaining('nome completo') } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
    // Exatamente o máximo (a "(você)" e os cabeçalhos não contam): abre.
    const pace2 = fakePace();
    const f2 = fakePage({ results: many.slice(0, many.length - 1) }, pace2);
    expect(await openContact(f2.page, pace2, { name: BRUNO })).toMatchObject({ opened: true });
  });

  it('o título do candidato com forma de telefone (contato sem nome): CONTACT_NOT_FOUND sem clicar', async () => {
    // Defensivo: o nome pedido nunca é número; aqui a página devolve um número que "casa".
    const pace = fakePace();
    const f = fakePage({}, pace);
    const results = f.page.results.bind(f.page);
    f.page.results = () => (results() === null ? null : {
      items: [{ kind: 'header', text: 'Contatos' }, { kind: 'row', el: 'row:1:x', title: '1234567', self: false }], complete: true,
    });
    const r = await openContact(f.page, pace, { name: '1234567' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(f.clicks()).toEqual(['button', 'back']);
  });

  it('a pesquisa não ficou com o texto (o React descartou): CONTACT_SEARCH_FAILED, painel fechado', async () => {
    const pace = fakePace();
    const f = fakePage({ dropFrom: 3 }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });

  it('a pesquisa recusa a inserção (o foco saiu) ou não recebe o foco: CONTACT_SEARCH_FAILED, para de digitar', async () => {
    for (const o of [{ rejectFrom: 2 }, { focusOk: false }] as FakeOptions[]) {
      const pace = fakePace();
      const f = fakePage(o, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expect(f.events.filter((e) => e.kind === 'insert').length).toBeLessThanOrEqual(3);
    }
  });

  it('botão ausente ou desabilitado: CONTACT_SEARCH_FAILED sem clique nenhum', async () => {
    for (const button of [false, 'disabled'] as const) {
      const pace = fakePace();
      const f = fakePage({ button }, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
      expect(f.events).toEqual([]);
    }
  });

  it('o painel não mostra a pesquisa: CONTACT_SEARCH_FAILED, fecha o painel, nada digitado, dentro do prazo', async () => {
    const pace = fakePace();
    const f = fakePage({ noSearch: true }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expect(f.events.filter((e) => e.kind !== 'click')).toEqual([]);
    expect(pace.now()).toBeLessThan(OPEN_CONTACT_DEADLINE_MS);
  });

  it('não lidas na lista: CHAT_UNREAD sem clicar na linha (painel fechado); também quando aparecem logo antes do clique', async () => {
    for (const unread of [true, (n: number) => (n > 1 ? true : null)]) {
      const pace = fakePace();
      const f = fakePage({ unread }, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f.clicks(), f.events);
    }
    const pace = fakePace();
    const f = fakePage({ unread: false }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ opened: true });
  });

  it('a linha mudou antes do clique (outro título, um homônimo novo, outra seção, sumiu): CHAT_OPEN_FAILED sem clicar', async () => {
    const changes: (readonly ResultSpec[])[] = [
      [{ header: 'Contatos' }, { contact: 'Bruna Teste' }],
      [{ header: 'Contatos' }, { contact: BRUNO }, { contact: BRUNO }],
      [{ header: 'Grupos' }, { contact: BRUNO }],
      [],
    ];
    for (const later of changes) {
      const pace = fakePace();
      const stable: readonly ResultSpec[] = [{ header: 'Contatos' }, { contact: BRUNO }];
      // As duas leituras da espera iguais; a releitura antes do clique (a 3a) é outra.
      const f = fakePage({ resultsAt: (n) => (n <= 2 ? stable : later) }, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r, JSON.stringify(later)).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f.clicks(), f.events);
    }
  });

  it('resultados que não param de mudar: CONTACT_SEARCH_FAILED dentro do teto, sem clicar', async () => {
    const pace = fakePace();
    const f = fakePage({ resultsAt: (n) => [{ header: 'Contatos' }, { contact: BRUNO }, { contact: 'Ana ' + n }] }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expect(pace.now()).toBeLessThan(OPEN_CONTACT_DEADLINE_MS);
  });

  it('o painel some durante a espera dos resultados: CONTACT_SEARCH_FAILED', async () => {
    const pace = fakePace();
    const f = fakePage({ resultsAt: (n) => (n === 1 ? [{ header: 'Contatos' }, { contact: BRUNO }] : null) }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
    expect(f.clicks().filter((c) => c.startsWith('row:'))).toEqual([]);
  });

  it('a conversa não abriu (ou abriu outra): CHAT_OPEN_FAILED dizendo que pode ter aberto, dentro do prazo', async () => {
    for (const o of [{ failOpen: true }, { header: 'Ana Exemplo' }] as FakeOptions[]) {
      const pace = fakePace();
      const f = fakePage(o, pace);
      const r = await openContact(f.page, pace, { name: BRUNO });
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('pode ter aberto') } });
      expect(f.clicks()).toEqual(['button', 'row:1:' + BRUNO]);
      expect(pace.now()).toBeLessThanOrEqual(OPEN_CONTACT_DEADLINE_MS);
      for (const n of FIXTURE_NAMES) expect((r as { error: { message: string } }).error.message).not.toContain(n);
    }
  });

  it('timers lentos: sem tempo antes do clique na linha, CONTACT_SEARCH_FAILED sem clicar', async () => {
    const pace = fakePace();
    const f = fakePage({}, pace);
    // A pausa de olhar logo antes do clique (depois da primeira conferência das não lidas) leva 30 s: não sobra tempo para a
    // conversa carregar antes do prazo.
    let checked = false;
    const listed = f.page.listedUnread.bind(f.page);
    f.page.listedUnread = (n) => ((checked = true), listed(n));
    const slow: Pace = { ...pace, sleep: async (ms) => pace.sleep(checked && ms >= CLICK_PACE.hoverMs[0] && ms <= CLICK_PACE.hoverMs[1] ? 30_000 : ms) };
    const r = await openContact(f.page, slow, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED', message: expect.stringContaining('antes do clique') } });
    expect(f.clicks()).toEqual(['button', 'back']);
  });

  it('nome longo: termina de digitar dentro do orçamento (o resto sem pausas) e abre', async () => {
    const pace = fakePace();
    const long = 'Bruno Teste da Silva Inventado de Oliveira Exemplo Modelo Fulano Beltrano Sicrano Teste Final';
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: long }] }, pace);
    expect(await openContact(f.page, pace, { name: long, typingBudgetMs: 3_000 })).toMatchObject({ opened: true });
    expect(f.query()).toBe(long);
    expect(pace.now()).toBeLessThan(OPEN_CONTACT_DEADLINE_MS);
  });

  it('emoji no nome: inserido como as letras, um grafema por vez, sem evento de tecla', async () => {
    const pace = fakePace();
    const name = 'Bruno 👨‍👩‍👧 Teste';
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: name }] }, pace);
    expect(await openContact(f.page, pace, { name })).toMatchObject({ opened: true });
    expect(f.query()).toBe(name);
    const inserted = f.events.filter((e): e is Ev & { kind: 'insert' } => e.kind === 'insert').map((e) => e.s);
    expect(inserted).toContain('👨‍👩‍👧');
    expectNoEnter(f.events);
  });

  it('aba escondida: sem pausas de pessoa (só as esperas da página), marca tabHidden', async () => {
    const pace = fakePace();
    const f = fakePage({ hidden: true }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toEqual({ name: BRUNO, opened: true, tabHidden: true });
    expect(pace.now()).toBe(CONTACT_RESULTS_WAIT.minWaitMs + CONTACT_RESULTS_WAIT.gapMs);
  });

  it('nunca usa o cabeçalho como atalho: com a conversa de mesmo nome já aberta, faz o caminho todo e só vale com o cabeçalho novo', async () => {
    const pace = fakePace();
    const f = fakePage({ before: BRUNO }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toEqual({ name: BRUNO, opened: true });
    expect(f.clicks()).toEqual(['button', 'row:1:' + BRUNO]);
    expect(f.events.filter((e) => e.kind === 'insert')).toHaveLength(BRUNO.length);
    // Sem acento/caixa também é o "mesmo nome": o cabeçalho tem que mudar.
    const pace2 = fakePace();
    const f2 = fakePage({ before: 'BRÚNO teste', failOpen: true }, pace2);
    expect(await openContact(f2.page, pace2, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
  });

  it('conversa de mesmo nome já aberta e clique sem efeito (o painel não fecha): CHAT_OPEN_FAILED, fecha o painel', async () => {
    const pace = fakePace();
    const f = fakePage({ before: BRUNO, rowClick: 'noop' }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('não fechou') } });
    expect(f.clicks()).toEqual(['button', 'row:1:' + BRUNO, 'back']);
    for (const n of FIXTURE_NAMES) expect((r as { error: { message: string } }).error.message).not.toContain(n);
  });

  it('conversa de mesmo nome já aberta, o painel fecha mas o cabeçalho não muda: CHAT_OPEN_FAILED (não deu para confirmar)', async () => {
    const pace = fakePace();
    const f = fakePage({ before: BRUNO, failOpen: true }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('já tinha esse nome') } });
    expect(f.clicks()).toEqual(['button', 'row:1:' + BRUNO]);
  });

  it('conversa de mesmo nome já aberta e o nó do cabeçalho não é achado: CHAT_OPEN_FAILED mesmo com o clique abrindo (não dá para provar a troca)', async () => {
    const pace = fakePace();
    const f = fakePage({ before: BRUNO, noHeaderNode: true }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('já tinha esse nome') } });
    // Sem conversa de mesmo nome antes, o título novo basta mesmo sem o nó.
    const pace2 = fakePace();
    const g = fakePage({ before: 'Ana Exemplo', noHeaderNode: true }, pace2);
    expect(await openContact(g.page, pace2, { name: BRUNO })).toEqual({ name: BRUNO, opened: true });
  });

  it('outra conversa aberta antes: o título novo basta (com o painel fechado)', async () => {
    const pace = fakePace();
    const f = fakePage({ before: 'Ana Exemplo' }, pace);
    expect(await openContact(f.page, pace, { name: BRUNO })).toEqual({ name: BRUNO, opened: true });
  });

  it('a conversa certa aparece mas o painel continua aberto: CHAT_OPEN_FAILED, fecha o painel', async () => {
    const pace = fakePace();
    const f = fakePage({ rowClick: 'keepPanel' }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('não fechou') } });
    expect(f.clicks()).toEqual(['button', 'row:1:' + BRUNO, 'back']);
  });

  it('lista de resultados que rola ou com buracos: CONTACT_AMBIGUOUS sem clicar; se só a releitura vier assim, CHAT_OPEN_FAILED', async () => {
    const pace = fakePace();
    const f = fakePage({ incomplete: true }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: expect.stringContaining('nome completo') } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
    const pace2 = fakePace();
    const f2 = fakePage({ incomplete: 3 }, pace2);
    expect(await openContact(f2.page, pace2, { name: BRUNO })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f2.clicks()).toEqual(['button', 'back']);
  });

  it('sem cabeçalho nenhum: só abre se o contato for o ÚNICO resultado, na primeira leitura e na releitura', async () => {
    const run = async (o: FakeOptions) => {
      const pace = fakePace();
      const f = fakePage(o, pace);
      return { r: await openContact(f.page, pace, { name: BRUNO }), f };
    };
    // Dois resultados sem cabeçalho (um grupo ou um @usuário com outro nome poderia ser qualquer um deles): CONTACT_AMBIGUOUS.
    let x = await run({ results: [{ contact: BRUNO }, { contact: 'Ana Exemplo' }] });
    expect(x.r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: expect.stringContaining('único resultado') } });
    expect(x.f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(x.r, x.f.clicks(), x.f.events);
    // Um resultado só: abre.
    x = await run({ results: [{ contact: BRUNO }] });
    expect(x.r).toEqual({ name: BRUNO, opened: true });
    // Um resultado a mais na releitura logo antes do clique: CHAT_OPEN_FAILED sem clicar na linha.
    x = await run({ resultsAt: (n) => (n <= 2 ? [{ contact: BRUNO }] : [{ contact: BRUNO }, { contact: 'Ana Exemplo' }]) });
    expect(x.r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(x.f.clicks()).toEqual(['button', 'back']);
    // Sem o nome entre vários resultados sem cabeçalho: CONTACT_NOT_FOUND, como antes.
    x = await run({ results: [{ contact: 'Ana Exemplo' }, { contact: 'Carla Modelo' }] });
    expect(x.r).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    // Com o cabeçalho "Contatos", vale a regra da seção (outro contato junto não impede).
    x = await run({ results: [{ header: 'Contatos' }, { contact: BRUNO }, { contact: 'Ana Exemplo' }] });
    expect(x.r).toEqual({ name: BRUNO, opened: true });
  });

  it('uma linha de resultado sem nome legível: CONTACT_AMBIGUOUS sem clicar (pode ser o contato)', async () => {
    const pace = fakePace();
    const f = fakePage({ results: [{ header: 'Contatos' }, { contact: BRUNO }, { contact: '' }] }, pace);
    const r = await openContact(f.page, pace, { name: BRUNO });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS', message: expect.stringContaining('sem nome legível') } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f.clicks(), f.events);
  });
});

// ---------------------------------------------------------------------------------------------
// A página de verdade (jsdom) com a fixture do painel
// ---------------------------------------------------------------------------------------------

type ExecCommand = (c: string, u?: boolean, v?: string) => boolean;
const setExecCommand = (fn: ExecCommand): void => {
  (document as unknown as { execCommand: ExecCommand }).execCommand = fn;
};

describe('domContactPage (fixture)', () => {
  it('acha o botão, a pesquisa DO PAINEL (não a da lista), os itens em ordem e o voltar', () => {
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ reverse: true }) });
    const page = domContactPage(document);
    expect(page.newChatButton()?.disabled).toBe(false);
    expect(page.hasSearch()).toBe(true);
    expect(page.searchValue()).toBe('');
    const results = page.results()!;
    expect(results.complete).toBe(true);
    const items = results.items;
    expect(items.map((i) => (i.kind === 'header' ? 'h:' + i.text : (i.self ? 's:' : 'r:') + i.title))).toEqual([
      's:' + SELF_NAME, 'h:#', 'r:Ana Exemplo', 'r:Bruno Teste', 'r:Carla Modelo',
    ]);
    // Onde clicar: o cell-frame-container da linha (aqui dentro do role=button); o título não é o subtítulo (que também tem title).
    const bruno = items[3] as ContactItem<Element> & { kind: 'row' };
    expect(bruno.el.getAttribute('data-testid')).toBe('cell-frame-container');
    expect(bruno.el.closest('[data-testid^="list-item-"]')?.getAttribute('data-testid')).toBe('list-item-3');
    expect(page.backButton()?.getAttribute('aria-label')).toBe('Voltar');
  });

  it('sessão 4.5: a forma da sonda com o nome digitado: itens lidos, nome pelo title (com o emoji), clique no cell-frame-container', () => {
    const results: ResultSpec[] = [
      { contact: BRUNO, about: 'Recado com title' },
      { contact: 'Ana Exemplo ' + LIST_EMOJI, emoji: { text: 'Ana Exemplo ', alt: HEADER_EMOJI_ALT } },
    ];
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ query: 'x', results, shape: '2026-12-20' }) });
    const page = domContactPage(document);
    const r = page.results()!;
    expect(r.complete).toBe(true);
    expect(r.items.map((i) => (i.kind === 'row' ? [i.title, i.self] : i.text))).toEqual([[BRUNO, false], ['Ana Exemplo ' + LIST_EMOJI, false]]);
    for (const [n, i] of r.items.entries()) {
      const el = (i as ContactItem<Element> & { kind: 'row' }).el;
      expect(el.getAttribute('data-testid')).toBe('cell-frame-container');
      expect(el.parentElement?.getAttribute('tabindex')).toBe('-1');
      expect(el.parentElement?.parentElement?.getAttribute('data-testid')).toBe('list-item-' + n);
    }
    // Sem o title, o texto com o emoji da <img> (sem o FE0F).
    document.querySelectorAll('[data-testid="cell-frame-title"] span[title]').forEach((el) => el.removeAttribute('title'));
    expect(page.results()!.items.map((i) => (i.kind === 'row' ? i.title : null))).toEqual([BRUNO, 'Ana Exemplo ' + HEADER_EMOJI_ALT]);
    // Alternativas do lugar do clique: sem o tabindex, o cell-frame-container filho de uma div do item; sem ele, o próprio item.
    const item0 = document.querySelector('[data-testid="list-item-0"]')!;
    item0.firstElementChild!.removeAttribute('tabindex');
    expect((page.results()!.items[0] as ContactItem<Element> & { kind: 'row' }).el.getAttribute('data-testid')).toBe('cell-frame-container');
    item0.querySelector('[data-testid="cell-frame-container"]')!.removeAttribute('data-testid');
    expect((page.results()!.items[0] as ContactItem<Element> & { kind: 'row' }).el).toBe(item0);
  });

  it('sem o painel: sem pesquisa, sem resultados (null) e sem voltar; painel sem lista: []; botão desabilitado ou ausente', () => {
    document.body.innerHTML = newChatPageHtml();
    const page = domContactPage(document);
    expect(page.hasSearch()).toBe(false);
    expect(page.searchValue()).toBeNull();
    expect(page.results()).toBeNull();
    expect(page.backButton()).toBeNull();
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ list: false }) });
    expect(domContactPage(document).results()).toEqual({ items: [], complete: true });
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ search: false }) });
    expect(domContactPage(document).hasSearch()).toBe(false);
    document.body.innerHTML = newChatPageHtml({ button: 'disabled' });
    expect(domContactPage(document).newChatButton()?.disabled).toBe(true);
    document.body.innerHTML = newChatPageHtml({ button: 'none' });
    expect(domContactPage(document).newChatButton()).toBeNull();
  });

  it('o texto só entra na pesquisa do painel com o foco; a pesquisa da lista nunca recebe nada', async () => {
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml() });
    const calls: string[] = [];
    setExecCommand((c, _u, v) => {
      calls.push(c);
      const el = document.activeElement as HTMLInputElement | null;
      if (c !== 'insertText' || !el || el.localName !== 'input') return false;
      el.value += v ?? '';
      return true;
    });
    const page = domContactPage(document);
    expect(page.insertText('x')).toBe(false);
    expect(await page.focusSearch(fakePace())).toBe(true);
    expect(page.insertText('B')).toBe(true);
    expect(page.searchValue()).toBe('B');
    const mainSearch = document.querySelector('#side input') as HTMLInputElement;
    expect(mainSearch.value).toBe('');
    mainSearch.focus();
    expect(page.insertText('r')).toBe(false);
    expect(calls).toEqual(['insertText']);
  });

  it('lista inteira só sem rolagem e com list-item-0..N-1 sem buracos', () => {
    const setSize = (el: Element, scroll: number, client: number, overflow = 'auto'): void => {
      Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scroll });
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: client });
      (el as HTMLElement).style.overflowY = overflow;
    };
    const load = (): { page: ReturnType<typeof domContactPage>; list: Element; drawer: Element } => {
      document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml() });
      return {
        page: domContactPage(document),
        list: document.querySelector('[data-testid="contact-list-key"]')!,
        drawer: document.querySelector('[data-testid="new-chat-drawer"]')!,
      };
    };
    let d = load();
    setSize(d.list, 300, 300);
    setSize(d.drawer, 604, 600);
    expect(d.page.results()?.complete).toBe(true);
    // A lista (ou um contêiner entre ela e o painel, ou o próprio painel) rola: não dá para ver tudo.
    for (const pick of [(x: typeof d) => x.list, (x: typeof d) => x.list.firstElementChild!, (x: typeof d) => x.drawer]) {
      d = load();
      setSize(pick(d), 900, 300);
      expect(d.page.results()?.complete).toBe(false);
    }
    // Um contêiner que transborda sem rolar (overflow hidden ou visible) não esconde resultados.
    for (const overflow of ['hidden', 'visible']) {
      d = load();
      setSize(d.list, 900, 300, overflow);
      expect(d.page.results()?.complete).toBe(true);
    }
    // Um contêiner entre a coluna (drawer-left) e o painel que rola também esconde resultados.
    d = load();
    setSize(d.drawer.parentElement!, 900, 300);
    expect(d.page.results()?.complete).toBe(false);
    // Um elemento acima do painel que rola não conta.
    d = load();
    setSize(document.querySelector('[data-testid="drawer-left"]')!, 900, 300);
    expect(d.page.results()?.complete).toBe(true);
    // Buraco nos N, começo fora do 0, item sem N.
    d = load();
    d.list.querySelector('[data-testid="list-item-2"]')!.setAttribute('data-testid', 'list-item-9');
    expect(d.page.results()?.complete).toBe(false);
    d = load();
    d.list.querySelector('[data-testid="list-item-0"]')!.remove();
    expect(d.page.results()?.complete).toBe(false);
    d = load();
    d.list.querySelector('[data-testid="list-item-1"]')!.removeAttribute('data-testid');
    expect(d.page.results()?.complete).toBe(false);
  });

  it('linha sem título legível vira title null; o painel aberto e o cabeçalho da conversa aberta (nó e título)', () => {
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ results: [{ header: 'Contatos' }, { contact: '' }] }), conversation: conversationHtml(BRUNO) });
    const page = domContactPage(document);
    expect(page.results()?.items[1]).toMatchObject({ kind: 'row', title: null, self: false });
    expect(page.panelOpen()).toBe(true);
    const conv = page.conversation()!;
    expect(conv.title).toBe(BRUNO);
    expect(conv.node).toBe(document.querySelector('[data-testid="conversation-header"]'));
    document.body.innerHTML = newChatPageHtml();
    expect(domContactPage(document).panelOpen()).toBe(false);
    expect(domContactPage(document).conversation()).toBeNull();
  });

  it('listedUnread: só a linha montada da lista com o mesmo nome (sem maiúsculas nem acentos)', () => {
    document.body.innerHTML = newChatPageHtml({
      rows: [
        { index: 0, title: 'Brúno Teste', time: '10:00', preview: 'oi', unreadLabel: '2 mensagens não lidas', unreadText: '2' },
        { index: 1, title: 'Ana Exemplo', time: '09:00', preview: 'tchau' },
      ],
    });
    const page = domContactPage(document);
    expect(page.listedUnread(BRUNO)).toBe(true);
    expect(page.listedUnread('Ana Exemplo')).toBe(false);
    expect(page.listedUnread('Carla Modelo')).toBeNull();
  });
});

describe('answerOpenContact (fixture de ponta a ponta)', () => {
  interface Rec { type: string; key?: string; target: string }
  let recorded: Rec[] = [];
  let execCalls: string[] = [];
  let cleanup: (() => void)[] = [];
  const describeTarget = (t: EventTarget | null): string => {
    if (!(t instanceof Element)) return 'outro';
    if (t.closest('[data-testid="chatlist-header"]')) return 'botão';
    if (t.closest('#side')) return 'lista';
    const item = t.closest('[data-testid^="list-item-"]');
    if (item) return item.getAttribute('data-testid')!;
    if (t.closest('button[aria-label="Voltar"]')) return 'voltar';
    if (t.closest('[data-testid="new-chat-drawer"] input')) return 'pesquisa';
    return 'outro';
  };

  /** Monta a página e simula o WhatsApp: o botão abre o painel, a pesquisa filtra, a linha abre a conversa, o voltar fecha. */
  function mount(o: {
    results?: (q: string) => readonly ResultSpec[];
    openTitle?: (row: string) => string | null;
    rows?: readonly ChatRowSpec[];
    /** Conversa já aberta antes de tudo, com este título. */
    before?: string;
    /** O clique na linha é engolido: nada acontece (o painel continua aberto). */
    swallowRowClick?: boolean;
    /** O cabeçalho aberto pelo clique traz o título sem title, com o emoji como <img> com este alt (conversationHtml). */
    headerEmojiAlt?: string;
    /** A forma das linhas de resultado (padrão: a da sonda de 2026-12-18). */
    shape?: RowShape;
    /** Sessão 4.5: o painel já está aberto antes de tudo, com este texto na pesquisa dele. */
    openWith?: string;
    /** Sessão 4.5: o painel abre (pelo botão) com este texto na pesquisa (o WhatsApp guardou o texto de antes). */
    reopenWith?: string;
    /** Sessão 4.5: texto na pesquisa da LISTA antes de tudo. */
    listQuery?: string;
    /** Sessão 4.5: o Voltar do painel é engolido (o painel não fecha). */
    swallowBack?: boolean;
    /** Sessão 4.5: o execCommand('delete') não apaga nada. */
    deleteFails?: boolean;
  } = {}) {
    for (const c of cleanup) c();
    cleanup = [];
    document.body.innerHTML = newChatPageHtml({ ...(o.rows ? { rows: o.rows } : {}), ...(o.before ? { conversation: conversationHtml(o.before) } : {}) });
    const slot = (name: string): Element => document.querySelector('[data-zap-slot="' + name + '"]')!;
    const defaults = (q: string): readonly ResultSpec[] => [{ header: 'Contatos' }, { contact: q === BRUNO ? BRUNO : 'Ana Exemplo' }];
    /** Troca só a lista de resultados (a pesquisa continua o mesmo input, com o foco). */
    const render = (q: string): void => {
      const list = slot('drawer').querySelector('[data-testid="contact-list-key"]')!;
      const tmp = document.createElement('div');
      tmp.innerHTML = drawerHtml({ results: q === '' ? NO_QUERY_RESULTS : (o.results ?? defaults)(q), ...(o.shape ? { shape: o.shape } : {}) });
      list.replaceWith(tmp.querySelector('[data-testid="contact-list-key"]')!);
    };
    execCalls = [];
    setExecCommand((c, _u, v) => {
      execCalls.push(c);
      const el = document.activeElement as HTMLInputElement | null;
      if (!el || el.localName !== 'input') return false;
      const inDrawer = el.closest('[data-testid="new-chat-drawer"]') !== null;
      if (c === 'delete') {
        if (o.deleteFails) return false;
        // Apaga a seleção (a pesquisa do painel refaz a lista; a da lista não muda nada no grid desta página).
        const s = el.selectionStart ?? el.value.length;
        const e = el.selectionEnd ?? s;
        el.value = el.value.slice(0, s) + el.value.slice(e);
        if (inDrawer) render(el.value);
        return true;
      }
      if (c !== 'insertText') return false;
      el.value += v ?? '';
      if (inDrawer) render(el.value);
      return true;
    });
    const drawerOpts = (query?: string) => ({ ...(o.shape ? { shape: o.shape } : {}), ...(query !== undefined ? { query } : {}) });
    if (o.openWith !== undefined) slot('drawer').innerHTML = drawerHtml(drawerOpts(o.openWith));
    if (o.listQuery !== undefined) (document.querySelector('#side input') as HTMLInputElement).value = o.listQuery;
    const onClick = (e: Event): void => {
      const where = describeTarget(e.target);
      if (where === 'botão') slot('drawer').innerHTML = drawerHtml(drawerOpts(o.reopenWith));
      else if (where === 'voltar') { if (!o.swallowBack) slot('drawer').innerHTML = ''; }
      else if (where.startsWith('list-item-') && !o.swallowRowClick) {
        const row = (e.target as Element).closest('[data-testid^="list-item-"]')!;
        const title = row.querySelector('[data-testid="cell-frame-title"] span[title]')!.getAttribute('title')!;
        slot('drawer').innerHTML = '';
        const opened = o.openTitle ? o.openTitle(title) : title;
        if (opened !== null) slot('main').innerHTML = conversationHtml(opened, o.headerEmojiAlt === undefined ? {} : { emojiAlt: o.headerEmojiAlt });
      }
    };
    recorded = [];
    const record = (e: Event): void => {
      recorded.push({ type: e.type, ...(e instanceof KeyboardEvent ? { key: e.key } : {}), target: describeTarget(e.target) });
    };
    for (const type of ['keydown', 'keypress', 'keyup', 'click', 'submit', 'beforeinput']) {
      window.addEventListener(type, record, true);
      cleanup.push(() => window.removeEventListener(type, record, true));
    }
    document.addEventListener('click', onClick);
    cleanup.push(() => document.removeEventListener('click', onClick));
  }

  beforeEach(() => {
    cleanup = [];
  });
  afterEach(() => {
    for (const c of cleanup) c();
  });

  const clicked = (): string[] => recorded.filter((r) => r.type === 'click').map((r) => r.target);
  const noEnter = (): void => {
    expect(recorded.filter((r) => r.type === 'keypress' || r.type === 'submit' || r.type === 'beforeinput')).toEqual([]);
    for (const r of recorded.filter((x) => x.type === 'keydown' || x.type === 'keyup')) {
      expect(Array.from(r.key ?? '')).toHaveLength(1);
      expect(r.target).toBe('pesquisa');
    }
  };

  it('sessão 4.5: painel já aberto com texto na pesquisa dele e texto na pesquisa da lista: fecha pelo Voltar, apaga a da lista, abre o painel e apaga a dele antes de digitar', async () => {
    const rows: ChatRowSpec[] = [{ index: 0, title: 'Ana Exemplo', time: '10:00', preview: 'Oi' }];
    mount({ rows, openWith: 'texto velho', reopenWith: 'texto velho', listQuery: 'texto da lista' });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toEqual({ name: BRUNO, opened: true });
    expect(clicked()).toEqual(['voltar', 'lista', 'botão', 'pesquisa', 'list-item-1']);
    expect(execCalls).toEqual(['delete', 'delete', ...Array(BRUNO.length).fill('insertText')]);
    expect((document.querySelector('#side input') as HTMLInputElement).value).toBe('');
    noEnter();
  });

  it('sessão 4.5: o painel aberto antes não fecha pelo Voltar: falha sem abrir nada (um clique no Voltar só, nenhuma linha)', async () => {
    mount({ openWith: 'texto velho', swallowBack: true });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND', message: expect.stringContaining('Nada foi aberto') } });
    expect(clicked()).toEqual(['voltar']);
    expect(execCalls).toEqual([]);
  });

  it('sessão 4.5: a pesquisa do painel abre com texto e não dá para apagá-lo: CONTACT_SEARCH_FAILED sem digitar, o painel fechado', async () => {
    mount({ reopenWith: 'texto velho', deleteFails: true });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED', message: expect.stringContaining('já tinha texto') } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    expect(execCalls).toEqual(['delete']);
  });

  it('abre: clica no botão, digita na pesquisa do painel, clica só na linha conferida; nada de Enter', async () => {
    mount();
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toEqual({ name: BRUNO, opened: true });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'list-item-1']);
    expect(execCalls).toEqual(Array(BRUNO.length).fill('insertText'));
    expect(recorded.filter((x) => x.type === 'keydown' || x.type === 'keyup')).toEqual([]);
    expect((document.querySelector('#side input') as HTMLInputElement).value).toBe('');
    noEnter();
  });

  it('marca de abertura do envio (sessão 4.1): anotada no sucesso com o nome devolvido; uma falha apaga a anterior', async () => {
    mount();
    const pace = fakePace();
    noteOpenMark({ chat: 'Outra Inventada', lastId: null, at: 0 });
    expect(await answerOpenContact(document, { name: BRUNO }, pace)).toEqual({ name: BRUNO, opened: true });
    expect(takeOpenMark()).toEqual({ chat: BRUNO, lastId: readLastMessageId(document), at: pace.now() });
    mount({ results: () => [{ header: 'Contatos' }, { contact: 'Ana Exemplo' }] });
    noteOpenMark({ chat: BRUNO, lastId: null, at: 0 });
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(takeOpenMark()).toBeNull();
  });

  it('nenhum contato: CONTACT_NOT_FOUND, fecha pelo voltar, nenhuma linha clicada', async () => {
    mount({ results: () => [{ header: 'Contatos' }, { contact: 'Ana Exemplo' }] });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    expect(document.querySelector('[data-testid="new-chat-drawer"]')).toBeNull();
    noEnter();
  });

  it('homônimo em "Grupos": CONTACT_AMBIGUOUS; não lidas: CHAT_UNREAD; nenhum clica numa linha', async () => {
    mount({ results: () => [{ header: 'Contatos' }, { contact: BRUNO }, { header: 'Grupos' }, { contact: BRUNO }] });
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    noEnter();
    mount({ rows: [{ index: 0, title: BRUNO, time: '10:00', preview: 'oi', unreadLabel: '1 mensagem não lida', unreadText: '1' }] });
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    noEnter();
  });

  it('conversa de mesmo nome já aberta e o clique na linha engolido: CHAT_OPEN_FAILED (nunca sucesso pelo título velho)', async () => {
    mount({ before: BRUNO, swallowRowClick: true });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'list-item-1', 'voltar']);
    noEnter();
  });

  it('conversa de mesmo nome já aberta, o painel fecha e a conversa não é redesenhada: CHAT_OPEN_FAILED', async () => {
    mount({ before: BRUNO, openTitle: () => null });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('já tinha esse nome') } });
  });

  it('conversa de mesmo nome já aberta e o clique abre o contato (cabeçalho novo): sucesso', async () => {
    mount({ before: BRUNO });
    const old = document.querySelector('[data-testid="conversation-header"]');
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toEqual({ name: BRUNO, opened: true });
    expect(document.querySelector('[data-testid="conversation-header"]')).not.toBe(old);
    expect(clicked()).toEqual(['botão', 'pesquisa', 'list-item-1']);
  });

  it('a conversa não abre: CHAT_OPEN_FAILED depois do clique', async () => {
    mount({ openTitle: () => null });
    const r = await answerOpenContact(document, { name: BRUNO }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'list-item-1']);
    noEnter();
  });

  it('params inválidos (número, @, controle, vazio, extra): BAD_REQUEST sem clicar nem digitar, sem o nome na mensagem', async () => {
    mount();
    const bad: unknown[] = [
      undefined, {}, { name: '' }, { name: '+55 11 90000-0000' }, { name: '5511900000000' }, { name: 'Bruno 123456' }, { name: '@bruno' },
      { name: 'Bruno\nTeste' }, { name: 'Bruno\x07' }, { name: ' Bruno' }, { name: 'x'.repeat(101) }, { name: BRUNO, index: 1 }, { name: 3 },
    ];
    for (const p of bad) {
      const r = await answerOpenContact(document, p, fakePace());
      expect(r, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect((r as { error: { message: string } }).error.message).not.toContain('Bruno');
    }
    expect(recorded).toEqual([]);
    expect(execCalls).toEqual([]);
  });

  it('sessão 4.5: contato com o FE0F no title e o cabeçalho sem title, com o emoji como <img> sem o FE0F: abre e anota a marca', async () => {
    const saved = BRUNO + ' ' + LIST_EMOJI;
    for (const name of [saved, BRUNO + ' ' + HEADER_EMOJI_ALT]) {
      mount({ results: () => [{ header: 'Contatos' }, { contact: saved }], openTitle: () => BRUNO, headerEmojiAlt: HEADER_EMOJI_ALT });
      const pace = fakePace();
      expect(await answerOpenContact(document, { name }, pace)).toEqual({ name: BRUNO + ' ' + HEADER_EMOJI_ALT, opened: true });
      expect(takeOpenMark()).toMatchObject({ chat: BRUNO + ' ' + HEADER_EMOJI_ALT });
      expect(clicked()).toEqual(['botão', 'pesquisa', 'list-item-1']);
      noEnter();
    }
  });

  it('sessão 4.5: o cabeçalho abre com outro emoji (ou sem o emoji): CHAT_OPEN_FAILED, sem marca', async () => {
    for (const alt of ['\u{1f499}', '']) {
      mount({ results: () => [{ header: 'Contatos' }, { contact: BRUNO + ' ' + LIST_EMOJI }], openTitle: () => BRUNO, headerEmojiAlt: alt });
      expect(await answerOpenContact(document, { name: BRUNO + ' ' + LIST_EMOJI }, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
      expect(takeOpenMark()).toBeNull();
    }
  });
});

describe('sessão 4.5: answerOpenContact com a forma da sonda de 2026-12-20 (pesquisa sem cabeçalhos)', () => {
  // Uma simulação mínima, como a do bloco de ponta a ponta, com as linhas na forma da sonda de 2026-12-20.
  let cleanup: (() => void)[] = [];
  afterEach(() => {
    for (const c of cleanup) c();
    cleanup = [];
  });
  const filter = (names: readonly ResultSpec[]) => (q: string): readonly ResultSpec[] =>
    names.filter((s) => 'contact' in s && s.contact.toLowerCase().startsWith(q.toLowerCase()));

  /** O WhatsApp de mentira: botão abre o painel, a pesquisa filtra (sem cabeçalhos), a linha abre a conversa, o voltar fecha. */
  function mount(results: (q: string) => readonly ResultSpec[], o: { openTitle?: (t: string) => string; headerEmojiAlt?: string } = {}) {
    for (const c of cleanup) c();
    cleanup = [];
    document.body.innerHTML = newChatPageHtml();
    const slot = (name: string): Element => document.querySelector('[data-zap-slot="' + name + '"]')!;
    setExecCommand((c, _u, v) => {
      const el = document.activeElement as HTMLInputElement | null;
      if (c !== 'insertText' || !el || el.localName !== 'input') return false;
      el.value += v ?? '';
      const tmp = document.createElement('div');
      tmp.innerHTML = drawerHtml({ results: results(el.value), shape: '2026-12-20' });
      slot('drawer').querySelector('[data-testid="contact-list-key"]')!.replaceWith(tmp.querySelector('[data-testid="contact-list-key"]')!);
      return true;
    });
    const clicks: { item: string | null; testid: string | null }[] = [];
    const onClick = (e: Event): void => {
      const t = e.target as Element;
      const item = t.closest('[data-testid^="list-item-"]');
      clicks.push({ item: item?.getAttribute('data-testid') ?? null, testid: t.getAttribute('data-testid') });
      if (t.closest('[data-testid="chatlist-header"]')) slot('drawer').innerHTML = drawerHtml({ shape: '2026-12-20' });
      else if (t.closest('button[aria-label="Voltar"]')) slot('drawer').innerHTML = '';
      else if (item) {
        const title = item.querySelector('[data-testid="cell-frame-title"] span[title]')!.getAttribute('title')!;
        slot('drawer').innerHTML = '';
        slot('main').innerHTML = conversationHtml(o.openTitle ? o.openTitle(title) : title, o.headerEmojiAlt === undefined ? {} : { emojiAlt: o.headerEmojiAlt });
      }
    };
    document.addEventListener('click', onClick);
    cleanup.push(() => document.removeEventListener('click', onClick));
    return clicks;
  }
  const rowClicks = (clicks: { item: string | null; testid: string | null }[]) => clicks.filter((c) => c.item !== null);

  it('o nome exato, um resultado sem cabeçalho: abre com um clique no cell-frame-container da linha', async () => {
    const clicks = mount(filter([{ contact: BRUNO }, { contact: 'Ana Exemplo' }]));
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toEqual({ name: BRUNO, opened: true });
    expect(rowClicks(clicks)).toEqual([{ item: 'list-item-0', testid: 'cell-frame-container' }]);
    expect(takeOpenMark()).toMatchObject({ chat: BRUNO });
  });

  it('com emoji: o title da linha com o FE0F, o texto com a <img>; o cabeçalho sem o FE0F: abre', async () => {
    const saved = BRUNO + ' ' + LIST_EMOJI;
    const clicks = mount(filter([{ contact: saved, emoji: { text: BRUNO + ' ', alt: HEADER_EMOJI_ALT } }]), { openTitle: () => BRUNO, headerEmojiAlt: HEADER_EMOJI_ALT });
    expect(await answerOpenContact(document, { name: saved }, fakePace())).toEqual({ name: BRUNO + ' ' + HEADER_EMOJI_ALT, opened: true });
    expect(rowClicks(clicks)).toEqual([{ item: 'list-item-0', testid: 'cell-frame-container' }]);
  });

  it('o nome curto (1 resultado que não casa) e um nome inventado (0 resultados): CONTACT_NOT_FOUND, só o voltar', async () => {
    for (const [name, n] of [['Bruno', 1], ['Zeferino Inventado', 0]] as const) {
      const clicks = mount(filter([{ contact: BRUNO }]));
      const r = await answerOpenContact(document, { name }, fakePace());
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_NOT_FOUND', message: expect.stringContaining(n + ' resultado') } });
      expect(rowClicks(clicks)).toEqual([]);
      expect(document.querySelector('[data-testid="new-chat-drawer"]')).toBeNull();
    }
  });

  it('dois homônimos sem cabeçalho: CONTACT_AMBIGUOUS, nenhuma linha clicada', async () => {
    const clicks = mount(filter([{ contact: BRUNO }, { contact: BRUNO }]));
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(rowClicks(clicks)).toEqual([]);
  });

  it('com um cabeçalho de outra seção na lista, a linha antes dele não é contato: CONTACT_AMBIGUOUS', async () => {
    const clicks = mount(() => [{ contact: BRUNO }, { header: 'Grupos' }, { contact: 'Ana Exemplo' }]);
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(rowClicks(clicks)).toEqual([]);
  });

  it('a linha "(você)" nunca, nem sem cabeçalho', async () => {
    const clicks = mount(() => [{ self: BRUNO }]);
    expect(await answerOpenContact(document, { name: BRUNO }, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_AMBIGUOUS' } });
    expect(rowClicks(clicks)).toEqual([]);
  });
});

describe('sessão 4.5: openContact com emoji no nome (página falsa)', () => {
  const LIST = BRUNO + ' ' + LIST_EMOJI;
  const HEAD = BRUNO + ' ' + HEADER_EMOJI_ALT;
  const results = [{ header: 'Contatos' }, { contact: LIST }] as const;

  it('a linha com o FE0F e o cabeçalho sem ele: abre e devolve o título do cabeçalho', async () => {
    const pace = fakePace();
    const f = fakePage({ results, header: HEAD }, pace);
    expect(await openContact(f.page, pace, { name: LIST })).toEqual({ name: HEAD, opened: true });
  });

  it('o cabeçalho com outro emoji: CHAT_OPEN_FAILED', async () => {
    const pace = fakePace();
    const f = fakePage({ results, header: BRUNO + ' \u{1f499}' }, pace);
    expect(await openContact(f.page, pace, { name: LIST })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
  });

  it('a conversa aberta antes tem o mesmo nome a menos do FE0F: exige o cabeçalho novo (clique engolido: CHAT_OPEN_FAILED)', async () => {
    const pace = fakePace();
    const f = fakePage({ results, before: HEAD, rowClick: 'noop' }, pace);
    expect(await openContact(f.page, pace, { name: LIST })).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    const p2 = fakePace();
    const g = fakePage({ results, before: HEAD, header: HEAD }, p2);
    expect(await openContact(g.page, p2, { name: LIST })).toEqual({ name: HEAD, opened: true });
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte
// ---------------------------------------------------------------------------------------------

describe('código-fonte do contact.ts', () => {
  const code = contactSource;
  it('nunca usa a tecla Enter, insertParagraph, keypress, submit, clique de DOM, botão de enviar ou partes internas do WhatsApp', () => {
    expect(code).not.toMatch(/['"`](?:Numpad)?Enter['"`]/);
    expect(code).not.toMatch(/(keyCode|which|charCode)\s*:\s*13\b/);
    expect(code).not.toContain('insertParagraph');
    expect(code).not.toContain('insertLineBreak');
    expect(code).not.toContain('keypress');
    expect(code).not.toMatch(/submit/i);
    expect(code).not.toContain('pressEnter');
    expect(code).not.toMatch(/\.click\(\)/);
    expect(code).not.toMatch(/send/i);
    expect(code).not.toMatch(/__lexical|window\.Store|webpack|wa-js/i);
    expect(code).not.toMatch(/console\./);
  });

  it('não cria eventos: nenhuma tecla, e o execCommand só insere texto (e apaga o texto que já estava na pesquisa do painel, sessão 4.5)', () => {
    expect(code).not.toMatch(/dispatchEvent\(|new \w*Event\(/);
    expect(code).not.toMatch(/dispatchCharKey|keydown|keyup/);
    const commands = [...code.matchAll(/execCommand\('([^']+)'/g)].map((m) => m[1]);
    expect(commands).toEqual(['insertText', 'delete']);
    expect(code).not.toMatch(/execCommand\([^'"]/);
  });
});
