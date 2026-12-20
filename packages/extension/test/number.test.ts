// @vitest-environment jsdom
// Sessão 4.3: lookup_number e open_number (number.ts) contra uma página falsa e contra a fixture do painel com um número digitado
// (newchat-number-2026-12, SUPOSIÇÃO até a sonda ao vivo). Números só das faixas de ficção; nomes inventados.
import { CONTACT_RESULTS_MAX, LOOKUP_NUMBER_DEADLINE_MS, OPEN_NUMBER_DEADLINE_MS } from '@zap/shared';
import type { NumberProfile } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteOpenMark, readLastMessageId, takeOpenMark } from '../src/baseline';
import { cleanText } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import type { ContactItem } from '../src/contact';
import {
  NUMBER_MSG, answerLookupNumber, answerOpenNumber, domNumberPage, judgeNumber, lookupNumber, matchNumber, openNumber, sameProfile,
} from '../src/number';
import type { NumberPage } from '../src/number';
import numberSource from '../src/number.ts?raw';
import { conversationHtml, newChatPageHtml } from './fixtures/newchat-2026-12';
import {
  NOT_IN_CONTACTS, NUMBER, NUMBER_SCENARIOS, NUMBER_SHOWN, OTHER_NUMBER, PROFILE_ABOUT, PROFILE_NAME, US_NUMBER, US_SHOWN, numberDrawerHtml,
} from './fixtures/newchat-number-2026-12';
import type { NumberResultSpec } from './fixtures/newchat-number-2026-12';
import type { ChatRowSpec } from './fixtures/whatsapp-2026-12';

/** O número como a página o lê (cleanText tira as marcas de direção). */
const SHOWN = cleanText(NUMBER_SHOWN);
const PROFILE: NumberProfile = { title: SHOWN, subtitle: PROFILE_ABOUT };
/** Textos da tela que nunca podem aparecer numa mensagem de erro. */
const SCREEN_TEXTS = ['Clínica', 'Recado inventado', 'Fulana', 'Pessoa Inventada', '7700', '900123', '202', '555'];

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

/** Os itens como a página de verdade os lê (cleanText no título e na linha de baixo). */
function toItems(specs: readonly NumberResultSpec[]): ContactItem<string>[] {
  return specs.map((s, i): ContactItem<string> => {
    if ('header' in s) return { kind: 'header', text: s.header };
    if ('self' in s) return { kind: 'row', el: 'self', title: cleanText(s.self), self: true, subtitle: s.secondary ?? 'Mensagem para você' };
    if ('unreadable' in s) return { kind: 'row', el: 'row:' + i, title: null, self: false, subtitle: null };
    const sub = s.secondary === undefined || s.secondary === null ? null : cleanText(s.secondary);
    return { kind: 'row', el: 'row:' + i, title: cleanText(s.row + (s.emojiAlt ?? '')), self: false, subtitle: sub };
  });
}

type Ev = { kind: 'click'; el: string } | { kind: 'insert'; s: string };

interface FakeOptions {
  button?: boolean | 'disabled';
  noSearch?: boolean;
  focusOk?: boolean;
  dropFrom?: number;
  results?: readonly NumberResultSpec[];
  resultsAt?: (read: number) => readonly NumberResultSpec[] | null;
  incomplete?: boolean;
  /** Não lidas pelos dígitos (listedUnreadPhone): valor ou função da chamada N. */
  unreadPhone?: boolean | null | ((call: number) => boolean | null);
  /** Não lidas pelo nome (listedUnread). */
  unreadName?: boolean | null;
  /** Título do cabeçalho depois do clique na linha (padrão: o título da linha). */
  header?: string;
  before?: string;
  rowClick?: 'open' | 'noop';
  hidden?: boolean;
}

function fakePage(o: FakeOptions = {}) {
  const events: Ev[] = [];
  let panel = false;
  let focused = false;
  let query = '';
  let inserts = 0;
  let reads = 0;
  let phoneCalls = 0;
  const nameCalls: string[] = [];
  let header: string | null = o.before ?? null;
  let headerNode = 'h0';
  let nodes = 0;
  let items: ContactItem<string>[] = [];
  const page: NumberPage<string> = {
    isHidden: () => o.hidden ?? false,
    newChatButton: () => (o.button === false ? null : { el: 'button', disabled: o.button === 'disabled' }),
    hasSearch: () => panel && !o.noSearch,
    async focusSearch() {
      focused = o.focusOk ?? true;
      return focused;
    },
    insertText(s) {
      events.push({ kind: 'insert', s });
      if (!focused) return false;
      if (o.dropFrom === undefined || inserts < o.dropFrom) query += s;
      inserts++;
      return true;
    },
    searchValue: () => (panel ? query : null),
    results() {
      if (!panel) return null;
      reads++;
      const specs = o.resultsAt ? o.resultsAt(reads) : query === '' ? [] : o.results ?? NUMBER_SCENARIOS.profile;
      if (specs === null) return null;
      items = toItems(specs);
      return { items, complete: !o.incomplete };
    },
    panelOpen: () => panel,
    conversation: () => (header === null ? null : { node: headerNode, title: header }),
    backButton: () => (panel ? 'back' : null),
    listedUnread: (name) => {
      nameCalls.push(name);
      return o.unreadName ?? null;
    },
    listedUnreadPhone: () => {
      phoneCalls++;
      return typeof o.unreadPhone === 'function' ? o.unreadPhone(phoneCalls) : o.unreadPhone ?? null;
    },
    async click(el) {
      events.push({ kind: 'click', el });
      if (el === 'button') panel = true;
      else if (el === 'back') panel = false;
      else if (o.rowClick !== 'noop') {
        panel = false;
        const row = items.find((i) => i.kind === 'row' && i.el === el);
        header = o.header ?? (row && row.kind === 'row' ? row.title : null);
        headerNode = 'h' + ++nodes;
      }
    },
    async waitOpen(matches, extra, timeoutMs, p) {
      if (header !== null && matches(header) && extra()) return header;
      await p.sleep(timeoutMs);
      return null;
    },
  };
  const clicks = (): string[] => events.filter((e): e is Ev & { kind: 'click' } => e.kind === 'click').map((e) => e.el);
  return { page, events, clicks, query: () => query, nameCalls };
}

/** Só inserções de texto (um caractere imprimível por vez) e cliques; nenhuma tecla. */
function expectNoEnter(events: Ev[]): void {
  expect(events.map((e) => e.kind).filter((k) => k !== 'click' && k !== 'insert')).toEqual([]);
  for (const e of events) if (e.kind === 'insert') expect(e.s).not.toMatch(/[\r\n\t]/);
}

/** A mensagem de erro não traz número (oito dígitos seguidos, mesmo separados) nem texto da tela. */
function expectCleanMessage(r: unknown): void {
  const message = (r as { error: { message: string } }).error.message;
  expect(message.replace(/[\s\-().+\u{202a}\u{202c}]/gu, ''), message).not.toMatch(/\d{8,}/);
  for (const t of SCREEN_TEXTS) expect(message, message).not.toContain(t);
}

/** Falha segura: nenhuma linha clicada, nenhuma tecla, o painel fechado (se abriu, o último clique é o voltar), mensagem limpa. */
function expectSafeFailure(r: unknown, f: ReturnType<typeof fakePage>): void {
  expect(r).toMatchObject({ ok: false });
  expect(f.clicks().filter((c) => c.startsWith('row:') || c === 'self')).toEqual([]);
  expect(f.page.panelOpen()).toBe(false);
  if (f.clicks().includes('button')) expect(f.clicks().at(-1)).toBe('back');
  expectNoEnter(f.events);
  expectCleanMessage(r);
}

// ---------------------------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------------------------

describe('matchNumber, judgeNumber e sameProfile', () => {
  it('candidata pelo título ou pela linha de baixo (só os dígitos contam: espaços, parênteses, hífen, marcas de direção)', () => {
    const m = matchNumber(toItems([
      { header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: 'x' }, { row: PROFILE_NAME, secondary: NUMBER_SHOWN },
      { row: 'Pessoa Inventada', secondary: 'Recado inventado' }, { row: cleanText(NUMBER_SHOWN).replace(/ /g, '\u{a0}') },
    ]), NUMBER);
    expect(m.candidates.map((c) => c.el)).toEqual(['row:1', 'row:2', 'row:4']);
    expect(m.rows).toBe(4);
    expect(matchNumber(toItems([{ row: US_SHOWN }]), US_NUMBER).candidates).toHaveLength(1);
  });

  it('um prefixo, um número maior ou outro número não são candidatos; um nome com dígitos também não', () => {
    for (const row of ['+44 7700 90012', '+44 7700 9001234', '+44 7700 900456', '447700900123x', 'Clínica 447700900123']) {
      expect(matchNumber(toItems([{ row }]), NUMBER).candidates, row).toHaveLength(0);
    }
  });

  it('a "(você)" nunca conta (nem como linha); a linha sem título é ilegível; linhas de contato sem o número contam à parte', () => {
    const m = matchNumber(toItems([
      { self: NUMBER_SHOWN }, { unreadable: true }, { header: 'Contatos' }, { row: 'Fulana Teste' }, { header: 'Grupos' }, { row: 'Grupo Inventado' },
    ]), NUMBER);
    expect(m).toMatchObject({ rows: 3, candidates: [], unreadable: 1, contactRows: 1 });
  });

  it('judgeNumber: a ordem das falhas e o sucesso', () => {
    const j = (specs: readonly NumberResultSpec[], complete = true) => judgeNumber({ items: toItems(specs), complete }, NUMBER);
    expect(j(NUMBER_SCENARIOS.profile)).toMatchObject({ ok: true, candidate: { title: SHOWN, subtitle: PROFILE_ABOUT, inContacts: false } });
    expect(j(NUMBER_SCENARIOS.profile, false)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS' });
    expect(j(NUMBER_SCENARIOS.long)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.tooMany(CONTACT_RESULTS_MAX + 2) });
    expect(j(NUMBER_SCENARIOS.unreadable)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.unreadable(1) });
    expect(j(NUMBER_SCENARIOS.underContacts)).toMatchObject({ ok: false, code: 'NUMBER_IS_CONTACT' });
    expect(j(NUMBER_SCENARIOS.contactByName)).toMatchObject({ ok: false, code: 'NUMBER_IS_CONTACT' });
    expect(j([...NUMBER_SCENARIOS.contactByName, { header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN }])).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS' });
    expect(j([{ header: 'B' }, { row: NUMBER_SHOWN }, { header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN }])).toMatchObject({ ok: false, code: 'NUMBER_IS_CONTACT' });
    expect(j(NUMBER_SCENARIOS.two)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.several(2) });
    expect(j(NUMBER_SCENARIOS.none)).toMatchObject({ ok: false, code: 'NUMBER_NOT_FOUND', message: NUMBER_MSG.notFound(0) });
    expect(j(NUMBER_SCENARIOS.otherOnly)).toMatchObject({ ok: false, code: 'NUMBER_NOT_FOUND', message: NUMBER_MSG.notFound(1) });
    expect(j(NUMBER_SCENARIOS.self)).toMatchObject({ ok: false, code: 'NUMBER_NOT_FOUND' });
    expect(j(NUMBER_SCENARIOS.selfAndNumber)).toMatchObject({ ok: true });
  });

  it('perfil maior que os máximos do schema: NUMBER_AMBIGUOUS (nunca cortado)', () => {
    const j = (specs: readonly NumberResultSpec[]) => judgeNumber({ items: toItems(specs), complete: true }, NUMBER);
    expect(j([{ row: NUMBER_SHOWN, secondary: 'r'.repeat(300) }])).toMatchObject({ ok: true });
    expect(j([{ row: NUMBER_SHOWN, secondary: 'r'.repeat(301) }])).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.tooLong });
    expect(j([{ row: 'n'.repeat(201), secondary: NUMBER_SHOWN }])).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.tooLong });
  });

  it('sameProfile: pela chatNameKey (só o FE0E/FE0F, os invisíveis e os espaços não contam); linha de baixo ausente nos dois ou igual', () => {
    expect(sameProfile({ title: 'Clínica \u{2764}\u{fe0f}' }, { title: 'Clínica  \u{2764}' })).toBe(true);
    expect(sameProfile({ title: 'Clínica', subtitle: 'a' }, { title: 'Clínica', subtitle: ' a ' })).toBe(true);
    expect(sameProfile({ title: 'Clínica', subtitle: 'a' }, { title: 'Clínica' })).toBe(false);
    expect(sameProfile({ title: 'Clínica' }, { title: 'Clínica', subtitle: 'a' })).toBe(false);
    expect(sameProfile({ title: 'Clínica' }, { title: 'clínica' })).toBe(false);
    expect(sameProfile({ title: 'Clínica' }, { title: 'Clinica' })).toBe(false);
    expect(sameProfile({ title: 'Clínica', subtitle: 'a' }, { title: 'Clínica', subtitle: 'b' })).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// lookup_number (página falsa)
// ---------------------------------------------------------------------------------------------

describe('lookupNumber (página falsa)', () => {
  it('uma linha com o número: lê o perfil e fecha pelo voltar, sem clicar em nenhuma linha; digita o número, um caractere por vez', async () => {
    const pace = fakePace();
    const f = fakePage();
    expect(await lookupNumber(f.page, pace, { number: NUMBER })).toEqual({ number: NUMBER, profile: PROFILE });
    expect(f.clicks()).toEqual(['button', 'back']);
    expect(f.query()).toBe(NUMBER);
    expect(f.events.filter((e) => e.kind === 'insert').map((e) => (e as { s: string }).s)).toEqual(Array.from(NUMBER));
    expectNoEnter(f.events);
    expect(f.page.panelOpen()).toBe(false);
    expect(pace.now()).toBeLessThan(LOOKUP_NUMBER_DEADLINE_MS);
  });

  it('as variantes do perfil: nome no título e número embaixo; só o número (sem linha de baixo); a "(você)" ao lado; EUA', async () => {
    const cases: [readonly NumberResultSpec[], NumberProfile, string][] = [
      [NUMBER_SCENARIOS.profileAsTitle, { title: PROFILE_NAME, subtitle: SHOWN }, NUMBER],
      [NUMBER_SCENARIOS.onlyNumber, { title: SHOWN }, NUMBER],
      [NUMBER_SCENARIOS.selfAndNumber, PROFILE, NUMBER],
      [[{ row: US_SHOWN, secondary: PROFILE_ABOUT }], { title: cleanText(US_SHOWN), subtitle: PROFILE_ABOUT }, US_NUMBER],
    ];
    for (const [results, profile, number] of cases) {
      const f = fakePage({ results });
      const r = await lookupNumber(f.page, fakePace(), { number });
      expect(r).toEqual({ number, profile });
      expect(Object.keys((r as { profile: object }).profile)).toEqual(Object.keys(profile));
      expect(f.clicks()).toEqual(['button', 'back']);
    }
  });

  it('cada falha da conferência: o código certo, painel fechado, nenhuma linha clicada, mensagem só com contagens', async () => {
    const cases: [readonly NumberResultSpec[], string, boolean?][] = [
      [NUMBER_SCENARIOS.none, 'NUMBER_NOT_FOUND'],
      [NUMBER_SCENARIOS.otherOnly, 'NUMBER_NOT_FOUND'],
      [NUMBER_SCENARIOS.self, 'NUMBER_NOT_FOUND'],
      [NUMBER_SCENARIOS.two, 'NUMBER_AMBIGUOUS'],
      [NUMBER_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS'],
      [NUMBER_SCENARIOS.long, 'NUMBER_AMBIGUOUS'],
      [NUMBER_SCENARIOS.profile, 'NUMBER_AMBIGUOUS', true],
      [NUMBER_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT'],
      [NUMBER_SCENARIOS.contactByName, 'NUMBER_IS_CONTACT'],
    ];
    for (const [results, code, incomplete] of cases) {
      const f = fakePage({ results, incomplete: incomplete ?? false });
      const r = await lookupNumber(f.page, fakePace(), { number: NUMBER });
      expect(r, code).toMatchObject({ ok: false, error: { code } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f);
    }
  });

  it('número sem WhatsApp: a mensagem é clara (confira o número com o código do país; pode não ter WhatsApp)', async () => {
    const f = fakePage({ results: [] });
    const r = await lookupNumber(f.page, fakePace(), { number: NUMBER });
    expect(r).toMatchObject({ ok: false, error: { code: 'NUMBER_NOT_FOUND', message: expect.stringContaining('código do país') } });
    expect((r as { error: { message: string } }).error.message).toContain('não ter WhatsApp');
  });

  it('falhas do painel e da digitação: CONTACT_SEARCH_FAILED; o painel aberto é fechado', async () => {
    const cases: [FakeOptions, string[]][] = [
      [{ button: false }, []],
      [{ button: 'disabled' }, []],
      [{ noSearch: true }, ['button', 'back']],
      [{ focusOk: false }, ['button', 'back']],
      [{ dropFrom: 5 }, ['button', 'back']],
      // Os resultados nunca param de mudar.
      [{ resultsAt: (n) => (n % 2 === 0 ? NUMBER_SCENARIOS.profile : NUMBER_SCENARIOS.two) }, ['button', 'back']],
      // O painel some antes da conferência.
      [{ resultsAt: () => null }, ['button', 'back']],
    ];
    for (const [o, clicks] of cases) {
      const f = fakePage(o);
      const r = await lookupNumber(f.page, fakePace(), { number: NUMBER });
      expect(r, JSON.stringify(o)).toMatchObject({ ok: false, error: { code: 'CONTACT_SEARCH_FAILED' } });
      expect(f.clicks()).toEqual(clicks);
      expectSafeFailure(r, f);
    }
  });

  it('nunca consulta as não lidas nem a conversa aberta (só lê o painel)', async () => {
    const f = fakePage({ unreadPhone: true, unreadName: true });
    expect(await lookupNumber(f.page, fakePace(), { number: NUMBER })).toMatchObject({ number: NUMBER });
    expect(f.nameCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// open_number (página falsa)
// ---------------------------------------------------------------------------------------------

describe('openNumber (página falsa)', () => {
  it('o perfil confirmado: clica só na linha do número e devolve o título do cabeçalho', async () => {
    const pace = fakePace();
    const f = fakePage();
    expect(await openNumber(f.page, pace, { number: NUMBER, profile: PROFILE })).toEqual({ name: SHOWN, opened: true });
    expect(f.clicks()).toEqual(['button', 'row:1']);
    expect(f.query()).toBe(NUMBER);
    expectNoEnter(f.events);
    expect(pace.now()).toBeLessThan(OPEN_NUMBER_DEADLINE_MS);
  });

  it('cabeçalho com o número (mesmos dígitos, outra formatação) ou com o título da linha: abre; outro título: CHAT_OPEN_FAILED', async () => {
    const profile = { title: PROFILE_NAME, subtitle: SHOWN };
    for (const header of ['+44 7700 900123', '\u{202a}+447700900123\u{202c}', PROFILE_NAME, PROFILE_NAME + '\u{fe0f}']) {
      const f = fakePage({ results: NUMBER_SCENARIOS.profileAsTitle, header });
      expect(await openNumber(f.page, fakePace(), { number: NUMBER, profile }), header).toEqual({ name: cleanText(header), opened: true });
    }
    for (const header of ['+44 7700 900456', 'Clínica Exemplo', 'Outra Pessoa']) {
      const f = fakePage({ results: NUMBER_SCENARIOS.profileAsTitle, header });
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile });
      expect(r, header).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
      expectCleanMessage(r);
    }
  });

  it('perfil diferente do confirmado (título, linha de baixo, uma linha de baixo a mais ou a menos): NUMBER_PROFILE_CHANGED sem clicar', async () => {
    const profiles: NumberProfile[] = [
      { title: SHOWN, subtitle: 'Outro recado' }, { title: SHOWN }, { title: 'Clínica Exemplo', subtitle: PROFILE_ABOUT },
    ];
    for (const profile of profiles) {
      const f = fakePage();
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile });
      expect(r, JSON.stringify(profile)).toMatchObject({ ok: false, error: { code: 'NUMBER_PROFILE_CHANGED', message: NUMBER_MSG.profileChanged } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f);
    }
    const g = fakePage({ results: NUMBER_SCENARIOS.onlyNumber });
    expect(await openNumber(g.page, fakePace(), { number: NUMBER, profile: PROFILE })).toMatchObject({ ok: false, error: { code: 'NUMBER_PROFILE_CHANGED' } });
  });

  it('o perfil muda entre a conferência e a releitura antes do clique: NUMBER_PROFILE_CHANGED; outra mudança: CHAT_OPEN_FAILED; nada clicado', async () => {
    const changed: readonly NumberResultSpec[] = [{ header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: 'Recado inventado novo' }];
    // Leituras 1 e 2 assentam a lista; a 3 é a releitura.
    const cases: [readonly NumberResultSpec[] | null, string][] = [
      [changed, 'NUMBER_PROFILE_CHANGED'], [NUMBER_SCENARIOS.two, 'CHAT_OPEN_FAILED'], [NUMBER_SCENARIOS.none, 'CHAT_OPEN_FAILED'],
      [null, 'CHAT_OPEN_FAILED'],
    ];
    for (const [later, code] of cases) {
      const f = fakePage({ resultsAt: (n) => (n <= 2 ? NUMBER_SCENARIOS.profile : later) });
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
      expect(r, code).toMatchObject({ ok: false, error: { code } });
      expect(f.clicks().filter((c) => c.startsWith('row:'))).toEqual([]);
      expectNoEnter(f.events);
      expectCleanMessage(r);
    }
  });

  it('cada falha da conferência é a do lookup_number, sem clicar', async () => {
    const cases: [readonly NumberResultSpec[], string][] = [
      [NUMBER_SCENARIOS.none, 'NUMBER_NOT_FOUND'], [NUMBER_SCENARIOS.two, 'NUMBER_AMBIGUOUS'], [NUMBER_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS'],
      [NUMBER_SCENARIOS.long, 'NUMBER_AMBIGUOUS'], [NUMBER_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT'], [NUMBER_SCENARIOS.self, 'NUMBER_NOT_FOUND'],
    ];
    for (const [results, code] of cases) {
      const f = fakePage({ results });
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
      expect(r, code).toMatchObject({ ok: false, error: { code } });
      expectSafeFailure(r, f);
    }
  });

  it('conversa montada na lista com esses dígitos e não lidas: CHAT_UNREAD sem clicar (também se chega na pausa antes do clique)', async () => {
    for (const unreadPhone of [true, (n: number) => n >= 2]) {
      const f = fakePage({ unreadPhone });
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
      expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD', message: NUMBER_MSG.unread } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f);
    }
    // Lida (false) ou não montada (null): abre.
    for (const unreadPhone of [false, null]) {
      const f = fakePage({ unreadPhone });
      expect(await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE })).toMatchObject({ opened: true });
    }
  });

  it('com um nome no título da linha, uma conversa montada com esse nome e não lidas também impede; com o número no título, o nome não é consultado', async () => {
    const f = fakePage({ results: NUMBER_SCENARIOS.profileAsTitle, unreadName: true });
    const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: { title: PROFILE_NAME, subtitle: SHOWN } });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.nameCalls).toEqual([PROFILE_NAME]);
    const g = fakePage({ unreadName: true });
    expect(await openNumber(g.page, fakePace(), { number: NUMBER, profile: PROFILE })).toMatchObject({ opened: true });
    expect(g.nameCalls).toEqual([]);
  });

  it('a conversa aberta antes já tinha o número: só vale com o cabeçalho num nó novo (clique engolido: CHAT_OPEN_FAILED)', async () => {
    const f = fakePage({ before: SHOWN, rowClick: 'noop' });
    const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('o clique não pegou') } });
    expect(f.clicks()).toEqual(['button', 'row:1', 'back']);
    expectCleanMessage(r);
    const g = fakePage({ before: '+447700900123' });
    expect(await openNumber(g.page, fakePace(), { number: NUMBER, profile: PROFILE })).toEqual({ name: SHOWN, opened: true });
  });

  it('a linha não abre a conversa (o painel fecha, o cabeçalho não muda): CHAT_OPEN_FAILED, mensagem limpa', async () => {
    const f = fakePage({ before: 'Outra Pessoa', header: 'Outra Pessoa' });
    const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('não carregou') } });
    expectCleanMessage(r);
  });

  it('aba escondida: sem pausas, e o resultado diz tabHidden', async () => {
    const f = fakePage({ hidden: true });
    expect(await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE })).toEqual({ name: SHOWN, opened: true, tabHidden: true });
  });
});

// ---------------------------------------------------------------------------------------------
// De ponta a ponta com a fixture (jsdom)
// ---------------------------------------------------------------------------------------------

type ExecCommand = (c: string, u?: boolean, v?: string) => boolean;
const setExecCommand = (fn: ExecCommand): void => {
  (document as unknown as { execCommand: ExecCommand }).execCommand = fn;
};

describe('answerLookupNumber e answerOpenNumber (fixture de ponta a ponta)', () => {
  interface Rec { type: string; key?: string; target: string }
  let recorded: Rec[] = [];
  let execCalls: string[] = [];
  let typed: string[] = [];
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

  /** O WhatsApp falso: o botão abre o painel, a pesquisa mostra results(q), a linha abre a conversa, o voltar fecha. */
  function mount(o: {
    results?: (q: string) => readonly NumberResultSpec[];
    openTitle?: (rowTitle: string) => string | null;
    rows?: readonly ChatRowSpec[];
    before?: string;
  } = {}) {
    for (const c of cleanup) c();
    cleanup = [];
    document.body.innerHTML = newChatPageHtml({ ...(o.rows ? { rows: o.rows } : {}), ...(o.before ? { conversation: conversationHtml(o.before) } : {}) });
    const slot = (name: string): Element => document.querySelector('[data-zap-slot="' + name + '"]')!;
    const results = o.results ?? ((q: string) => (q === NUMBER ? NUMBER_SCENARIOS.profile : []));
    const render = (q: string): void => {
      const list = slot('drawer').querySelector('[data-testid="contact-list-key"]')!;
      const tmp = document.createElement('div');
      tmp.innerHTML = numberDrawerHtml({ results: q === '' ? [] : results(q) });
      list.replaceWith(tmp.querySelector('[data-testid="contact-list-key"]')!);
    };
    execCalls = [];
    typed = [];
    setExecCommand((c, _u, v) => {
      execCalls.push(c);
      typed.push(v ?? '');
      const el = document.activeElement as HTMLInputElement | null;
      if (c !== 'insertText' || !el || el.localName !== 'input') return false;
      el.value += v ?? '';
      render(el.value);
      return true;
    });
    const onClick = (e: Event): void => {
      const where = describeTarget(e.target);
      if (where === 'botão') slot('drawer').innerHTML = numberDrawerHtml();
      else if (where === 'voltar') slot('drawer').innerHTML = '';
      else if (where.startsWith('list-item-')) {
        const row = (e.target as Element).closest('[data-testid^="list-item-"]')!;
        const title = cleanText(row.querySelector('[data-testid="cell-frame-title"] span')!.textContent ?? '');
        slot('drawer').innerHTML = '';
        const opened = o.openTitle ? o.openTitle(title) : title;
        if (opened !== null) slot('main').innerHTML = conversationHtml(opened);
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
  const noKeys = (): void => {
    expect(recorded.filter((r) => r.type !== 'click')).toEqual([]);
    expect(execCalls.every((c) => c === 'insertText')).toBe(true);
  };
  const drawerOpen = (): boolean => document.querySelector('[data-testid="new-chat-drawer"]') !== null;

  it('lookup: botão, pesquisa, voltar; nenhuma linha clicada; o número digitado igual ao canônico; a pesquisa da lista intocada', async () => {
    mount();
    noteOpenMark({ chat: 'Outra Inventada', lastId: null, at: 0 });
    const r = await answerLookupNumber(document, { number: NUMBER }, fakePace());
    expect(r).toEqual({ number: NUMBER, profile: PROFILE });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    expect(typed.join('')).toBe(NUMBER);
    expect(typed.every((s) => Array.from(s).length === 1)).toBe(true);
    noKeys();
    expect(drawerOpen()).toBe(false);
    expect((document.querySelector('#side input') as HTMLInputElement).value).toBe('');
    // O lookup não mexe na marca de abertura do envio.
    expect(takeOpenMark()).toMatchObject({ chat: 'Outra Inventada' });
  });

  it('lookup: o perfil lido da tela sem as marcas de direção; título sem title lido com o emoji (alt), como no cabeçalho', async () => {
    mount({ results: () => [{ row: PROFILE_NAME, secondary: NUMBER_SHOWN, titleAttr: false, emojiAlt: '\u{2764}' }] });
    expect(await answerLookupNumber(document, { number: NUMBER }, fakePace())).toEqual({
      number: NUMBER, profile: { title: PROFILE_NAME + '\u{2764}', subtitle: SHOWN },
    });
    mount({ results: () => NUMBER_SCENARIOS.onlyNumber });
    expect(await answerLookupNumber(document, { number: NUMBER }, fakePace())).toEqual({ number: NUMBER, profile: { title: SHOWN } });
  });

  it('lookup: as falhas fecham o painel sem clicar numa linha (nenhum, dois, contato, ilegível, buraco na lista)', async () => {
    const cases: [readonly NumberResultSpec[], string, number?][] = [
      [NUMBER_SCENARIOS.none, 'NUMBER_NOT_FOUND'], [NUMBER_SCENARIOS.two, 'NUMBER_AMBIGUOUS'], [NUMBER_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT'],
      [NUMBER_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS'], [NUMBER_SCENARIOS.long, 'NUMBER_AMBIGUOUS'],
    ];
    for (const [results, code] of cases) {
      mount({ results: () => results });
      const r = await answerLookupNumber(document, { number: NUMBER }, fakePace());
      expect(r, code).toMatchObject({ ok: false, error: { code } });
      expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
      expect(drawerOpen()).toBe(false);
      noKeys();
      expectCleanMessage(r);
    }
    // Um buraco nos list-item-N (a lista virtualizada não montou tudo): a lista não está inteira.
    const r = await (async () => {
      mount({ results: () => NUMBER_SCENARIOS.profile });
      const orig = document.execCommand;
      setExecCommand((c, u, v) => {
        const ok = (orig as unknown as ExecCommand).call(document, c, u, v);
        const list = document.querySelector('[data-testid="new-chat-drawer"] [data-testid="contact-list-key"]');
        if (list) {
          const tmp = document.createElement('div');
          tmp.innerHTML = numberDrawerHtml({ results: NUMBER_SCENARIOS.profile, skip: 1 });
          list.replaceWith(tmp.querySelector('[data-testid="contact-list-key"]')!);
        }
        return ok;
      });
      return answerLookupNumber(document, { number: NUMBER }, fakePace());
    })();
    expect(r).toMatchObject({ ok: false, error: { code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.incomplete } });
    expect(drawerOpen()).toBe(false);
  });

  it('sessão 4.5: um "Nova conversa" já aberto por cima da lista é fechado pelo Voltar antes (lookup e open), e o resto segue igual', async () => {
    mount();
    document.querySelector('[data-zap-slot="drawer"]')!.innerHTML = numberDrawerHtml();
    expect(await answerLookupNumber(document, { number: NUMBER }, fakePace())).toEqual({ number: NUMBER, profile: PROFILE });
    expect(clicked()).toEqual(['voltar', 'botão', 'pesquisa', 'voltar']);
    expect(drawerOpen()).toBe(false);
    noKeys();
    mount();
    document.querySelector('[data-zap-slot="drawer"]')!.innerHTML = numberDrawerHtml();
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace())).toEqual({ name: SHOWN, opened: true });
    expect(clicked()).toEqual(['voltar', 'botão', 'pesquisa', 'list-item-1']);
    noKeys();
  });

  it('open: clica só na linha conferida, abre a conversa e anota a marca de abertura com o título aberto', async () => {
    mount();
    const pace = fakePace();
    noteOpenMark({ chat: 'Outra Inventada', lastId: null, at: 0 });
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, pace)).toEqual({ name: SHOWN, opened: true });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'list-item-1']);
    expect(typed.join('')).toBe(NUMBER);
    noKeys();
    // Sessão 4.3: a marca diz que a conversa foi aberta pelo open_number, com o número canônico pedido.
    expect(takeOpenMark()).toEqual({ chat: SHOWN, lastId: readLastMessageId(document), at: pace.now(), origin: { kind: 'number', number: NUMBER } });
  });

  it('open: o cabeçalho mostra o número formatado de outro jeito: abre; mostra outro número: CHAT_OPEN_FAILED sem marca', async () => {
    mount({ openTitle: () => '+44 7700 900 123' });
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace())).toEqual({ name: '+44 7700 900 123', opened: true });
    expect(takeOpenMark()).toMatchObject({ chat: '+44 7700 900 123' });
    mount({ openTitle: () => '+44 7700 900456' });
    const r = await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(takeOpenMark()).toBeNull();
    expectCleanMessage(r);
  });

  it('open: perfil mudado e conversa não lida com os mesmos dígitos na lista: nada clicado, painel fechado, marca apagada', async () => {
    mount();
    noteOpenMark({ chat: SHOWN, lastId: null, at: 0 });
    let r = await answerOpenNumber(document, { number: NUMBER, profile: { title: SHOWN, subtitle: 'Outro recado' } }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'NUMBER_PROFILE_CHANGED' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    expect(takeOpenMark()).toBeNull();
    mount({ rows: [{ index: 0, title: '\u{202a}+44 7700 900123\u{202c}', time: '10:00', preview: 'oi', unreadLabel: '1 mensagem não lida', unreadText: '1' }] });
    r = await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    expect(drawerOpen()).toBe(false);
    noKeys();
    // Outro número não lido na lista não atrapalha.
    mount({ rows: [{ index: 0, title: '+44 7700 900456', time: '10:00', preview: 'oi', unreadLabel: '1 mensagem não lida', unreadText: '1' }] });
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace())).toMatchObject({ opened: true });
  });

  it('domNumberPage.listedUnreadPhone: só linhas montadas com os mesmos dígitos; null sem nenhuma', () => {
    document.body.innerHTML = newChatPageHtml({
      rows: [
        { index: 0, title: '+44 7700 900123', time: '10:00', preview: 'oi', unreadLabel: 'Não lidas' },
        { index: 1, title: '+1 (202) 555-0123', time: '09:00', preview: 'tchau' },
      ],
    });
    const page = domNumberPage(document);
    expect(page.listedUnreadPhone(NUMBER)).toBe(true);
    expect(page.listedUnreadPhone(US_NUMBER)).toBe(false);
    expect(page.listedUnreadPhone(OTHER_NUMBER)).toBeNull();
  });

  it('params inválidos: BAD_REQUEST sem clicar nem digitar, sem o número na mensagem', async () => {
    mount();
    const badLookup: unknown[] = [
      undefined, {}, { number: '+44 7700 900123' }, { number: '447700900123' }, { number: '+0447700900' }, { number: NUMBER, extra: 1 },
      { number: '+5511800000000' }, { number: '+55119000000000' }, { number: 447700900123 }, { name: 'Fulana Teste' },
    ];
    for (const p of badLookup) {
      const r = await answerLookupNumber(document, p, fakePace());
      expect(r, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expectCleanMessage(r);
    }
    const badOpen: unknown[] = [
      { number: NUMBER }, { number: NUMBER, profile: {} }, { number: NUMBER, profile: { title: '' } },
      { number: NUMBER, profile: { title: 'x', extra: 'y' } }, { number: NUMBER, profile: PROFILE, allowUnread: true },
      { number: '+44 7700 900123', profile: PROFILE }, { number: NUMBER, profile: { title: 'x'.repeat(201) } },
    ];
    for (const p of badOpen) {
      const r = await answerOpenNumber(document, p, fakePace());
      expect(r, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expectCleanMessage(r);
    }
    expect(recorded).toEqual([]);
    expect(execCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte
// ---------------------------------------------------------------------------------------------

describe('código-fonte do number.ts', () => {
  const code = numberSource;
  it('nunca usa tecla, Enter, submit, clique de DOM, envio, log nem partes internas do WhatsApp; não digita sozinho (usa o condutor)', () => {
    expect(code).not.toMatch(/['"`](?:Numpad)?Enter['"`]/);
    expect(code).not.toMatch(/(keyCode|which|charCode)\s*:\s*13\b/);
    expect(code).not.toMatch(/insertParagraph|insertLineBreak|keypress|keydown|keyup|pressEnter|execCommand/);
    expect(code).not.toMatch(/submit/i);
    expect(code).not.toMatch(/\.click\(\)/);
    expect(code).not.toMatch(/dispatchEvent\(|new \w*Event\(/);
    expect(code).not.toMatch(/\bsend/i);
    expect(code).not.toMatch(/__lexical|window\.Store|webpack|wa-js/i);
    expect(code).not.toMatch(/console\./);
  });

  it('os seletores vêm só do selectors.ts (nenhum data-testid escrito aqui)', () => {
    expect(code).not.toMatch(/data-testid|querySelector\(/);
  });
});
