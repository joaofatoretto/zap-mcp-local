// @vitest-environment jsdom
// Sessões 4.3 e 4.9: lookup_number e open_number (number.ts) contra uma página falsa e contra a fixture do painel com um número inteiro
// digitado na forma da sonda ao vivo de 2026-12-22 (newchat-number-live-2026-12: o bloco solto com o cabeçalho "Não está na sua lista de
// contatos" e uma linha cell-frame-container sem list-item). A lista de contatos (list-item) segue a fixture da sessão 4.3
// (newchat-number-2026-12), agora só o caminho do contato salvo. Números só das faixas de ficção; nomes inventados.
import { CONTACT_RESULTS_MAX, LOOKUP_NUMBER_DEADLINE_MS, OPEN_NUMBER_DEADLINE_MS } from '@zap/shared';
import type { NumberProfile } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noteOpenMark, readLastMessageId, takeOpenMark } from '../src/baseline';
import { cleanText } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import type { ContactItem } from '../src/contact';
import {
  NUMBER_MSG, NUMBER_PANEL_MSG, answerLookupNumber, answerOpenNumber, domNumberPage, isNotInContactsHeading, judgeNumber, lookupNumber,
  matchNumber, numberResultsKey, openNumber, sameProfile,
} from '../src/number';
import type { NumberPage } from '../src/number';
import numberSource from '../src/number.ts?raw';
import { NOT_IN_CONTACTS_LABELS } from '../src/selectors';
import { conversationHtml, newChatPageHtml } from './fixtures/newchat-2026-12';
import { NOT_IN_CONTACTS, NUMBER_SCENARIOS, NUMBER_SHOWN, OTHER_NUMBER, US_NUMBER, US_SHOWN } from './fixtures/newchat-number-2026-12';
import {
  LIVE_NOT_IN_CONTACTS, LIVE_NUMBER, LIVE_OTHER_SHOWN, LIVE_PUSH_NAME, LIVE_SCENARIOS, LIVE_SHOWN, liveDrawerHtml, liveResultsAreaHtml,
} from './fixtures/newchat-number-live-2026-12';
import type { LiveSpec } from './fixtures/newchat-number-live-2026-12';
import type { ChatRowSpec } from './fixtures/whatsapp-2026-12';

const NUMBER = LIVE_NUMBER;
/** O número como a página o lê. */
const SHOWN = LIVE_SHOWN;
/** O perfil da forma vista ao vivo: o número no título e na linha de baixo. */
const PROFILE: NumberProfile = { title: SHOWN, subtitle: SHOWN };
/** Textos da tela que nunca podem aparecer numa mensagem de erro. */
const SCREEN_TEXTS = ['Clínica', 'Recado inventado', 'Fulana', 'Pessoa Inventada', 'Seção inventada', '7700', '900123', '202', '555'];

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

/**
 * Os itens como a página de verdade os lê (cleanText no título e na linha de baixo): os da lista e os soltos, na ordem dada. Na
 * linha solta i, o alvo do clique é 'loose:i' e o botão "Adicionar aos contatos" é 'add:i' (null sem botão ou com mais de um).
 */
function toItems(specs: readonly LiveSpec[]): ContactItem<string>[] {
  return specs.map((s, i): ContactItem<string> => {
    if ('header' in s) return { kind: 'header', text: s.header };
    if ('looseHeading' in s) return { kind: 'header', text: s.looseHeading, loose: true };
    if ('looseUnreadable' in s) return { kind: 'row', el: 'loose:' + i, title: null, self: false, subtitle: null, loose: true, addContact: 'add:' + i };
    if ('loose' in s) {
      const sub = s.secondary === undefined ? cleanText(s.loose) : s.secondary === null ? null : cleanText(s.secondary);
      return {
        kind: 'row', el: 'loose:' + i, title: cleanText(s.loose), self: false, subtitle: sub, loose: true,
        addContact: (s.addButtons ?? 1) === 1 ? 'add:' + i : null,
      };
    }
    if ('self' in s) return { kind: 'row', el: 'self', title: cleanText(s.self), self: true, subtitle: s.secondary ?? 'Mensagem para você' };
    if ('unreadable' in s) return { kind: 'row', el: 'row:' + i, title: null, self: false, subtitle: null };
    const sub = s.secondary === undefined || s.secondary === null ? null : cleanText(s.secondary);
    return { kind: 'row', el: 'row:' + i, title: cleanText(s.row + (s.emojiAlt ?? '')), self: false, subtitle: sub };
  });
}

/** Os resultados como a página do número os dá: pendentes sem linha nenhuma. */
function toResults(specs: readonly LiveSpec[], complete = true) {
  const items = toItems(specs);
  return { items, complete, ...(items.some((i) => i.kind === 'row') ? {} : { pending: true }) };
}

type Ev = { kind: 'click'; el: string } | { kind: 'insert'; s: string };

interface FakeOptions {
  button?: boolean | 'disabled';
  noSearch?: boolean;
  focusOk?: boolean;
  dropFrom?: number;
  results?: readonly LiveSpec[];
  resultsAt?: (read: number) => readonly LiveSpec[] | null;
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
  /** O alvo do clique toca o botão "Adicionar aos contatos" (isSafeTarget false). */
  unsafe?: boolean;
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
  const safeCalls: string[] = [];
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
      const specs = o.resultsAt ? o.resultsAt(reads) : query === '' ? [] : o.results ?? LIVE_SCENARIOS.profile;
      if (specs === null) return null;
      const r = toResults(specs, !o.incomplete);
      items = r.items;
      return r;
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
    isSafeTarget: (el) => {
      safeCalls.push(el);
      return !o.unsafe && !el.startsWith('add:');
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
  return { page, events, clicks, query: () => query, nameCalls, safeCalls, reads: () => reads };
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

/** Falha segura: nenhuma linha nem botão clicado, nenhuma tecla, o painel fechado (se abriu, o último clique é o voltar), mensagem limpa. */
function expectSafeFailure(r: unknown, f: ReturnType<typeof fakePage>): void {
  expect(r).toMatchObject({ ok: false });
  expect(f.clicks().filter((c) => c.startsWith('row:') || c.startsWith('loose:') || c.startsWith('add:') || c === 'self')).toEqual([]);
  expect(f.page.panelOpen()).toBe(false);
  if (f.clicks().includes('button')) expect(f.clicks().at(-1)).toBe('back');
  expectNoEnter(f.events);
  expectCleanMessage(r);
}

// ---------------------------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------------------------

describe('matchNumber, judgeNumber e sameProfile', () => {
  const j = (specs: readonly LiveSpec[], complete = true, number = NUMBER) => judgeNumber(toResults(specs, complete), number);

  it('o cabeçalho do bloco solto: os rótulos de NOT_IN_CONTACTS_LABELS sem maiúsculas nem acentos; outros não', () => {
    expect([...NOT_IN_CONTACTS_LABELS]).toContain(LIVE_NOT_IN_CONTACTS);
    for (const t of [LIVE_NOT_IN_CONTACTS, 'NAO ESTA NA SUA LISTA DE CONTATOS', 'Not in your contacts', '  Não  está na sua lista de contatos ']) {
      expect(isNotInContactsHeading(t), t).toBe(true);
    }
    for (const t of ['Contatos', 'Não está nos seus contatos', 'Seção inventada', '', 'Não está na sua lista']) expect(isNotInContactsHeading(t), t).toBe(false);
  });

  it('candidata pelo título ou pela linha de baixo (só os dígitos contam: espaços, parênteses, hífen, marcas de direção)', () => {
    const m = matchNumber(toItems([
      { looseHeading: LIVE_NOT_IN_CONTACTS }, { loose: NUMBER_SHOWN, secondary: 'x' }, { loose: LIVE_PUSH_NAME, secondary: NUMBER_SHOWN },
      { loose: 'Pessoa Inventada', secondary: 'Recado inventado' }, { loose: SHOWN.replace(/ /g, '\u{a0}'), secondary: null },
    ]), NUMBER);
    expect(m.candidates.map((c) => c.el)).toEqual(['loose:1', 'loose:2', 'loose:4']);
    expect(m).toMatchObject({ rows: 4, looseRows: 4, listRows: 0, looseStray: 0, notInContactsHeadings: 1 });
    expect(m.candidates[0]).toMatchObject({ loose: true, inContacts: false, addContact: 'add:1' });
    expect(matchNumber(toItems([{ row: US_SHOWN }]), US_NUMBER).candidates).toHaveLength(1);
  });

  it('um prefixo, um número maior ou outro número não são candidatos; um nome com dígitos também não', () => {
    for (const loose of ['+44 7700 90012', '+44 7700 9001234', '+44 7700 900456', '447700900123x', 'Clínica 447700900123']) {
      expect(matchNumber(toItems([{ looseHeading: LIVE_NOT_IN_CONTACTS }, { loose, secondary: null }]), NUMBER).candidates, loose).toHaveLength(0);
    }
  });

  it('a "(você)" nunca conta; a linha sem título é ilegível; linhas de contato sem o número contam à parte; a lista sem cabeçalho é de contatos', () => {
    const m = matchNumber(toItems([
      { self: SHOWN }, { unreadable: true }, { header: 'Contatos' }, { row: 'Fulana Teste' }, { header: 'Grupos' }, { row: 'Grupo Inventado' },
    ]), NUMBER);
    expect(m).toMatchObject({ rows: 3, candidates: [], unreadable: 1, contactRows: 1, listRows: 3, looseRows: 0 });
    const headerless = matchNumber(toItems([{ row: SHOWN }, { row: 'Fulana Teste' }]), NUMBER);
    expect(headerless.candidates).toMatchObject([{ el: 'row:0', inContacts: true, loose: false, addContact: null }]);
    expect(headerless.contactRows).toBe(1);
    // Um cabeçalho solto não muda a seção da lista (e vice-versa).
    const mixed = matchNumber(toItems([
      { header: 'Contatos' }, { looseHeading: LIVE_NOT_IN_CONTACTS }, { row: SHOWN }, { header: 'Grupos' }, { loose: SHOWN },
    ]), NUMBER);
    expect(mixed.candidates.map((c) => [c.el, c.inContacts, c.loose])).toEqual([['row:2', true, false], ['loose:4', false, true]]);
    expect(mixed.looseStray).toBe(0);
  });

  it('linhas soltas perdidas: sem cabeçalho antes, ou sob um cabeçalho desconhecido (o último antes da linha manda)', () => {
    expect(matchNumber(toItems(LIVE_SCENARIOS.noHeading), NUMBER).looseStray).toBe(1);
    expect(matchNumber(toItems(LIVE_SCENARIOS.unknownHeading), NUMBER).looseStray).toBe(1);
    expect(matchNumber(toItems(LIVE_SCENARIOS.headingThenUnknown), NUMBER).looseStray).toBe(1);
    expect(matchNumber(toItems([{ looseHeading: 'Seção inventada' }, { looseHeading: LIVE_NOT_IN_CONTACTS }, { loose: SHOWN }]), NUMBER).looseStray).toBe(0);
  });

  it('judgeNumber: a linha solta sob o cabeçalho, sozinha, com os dígitos: ok, com o botão "Adicionar aos contatos" na candidata', () => {
    expect(j(LIVE_SCENARIOS.profile)).toEqual({
      ok: true, candidate: { el: 'loose:1', title: SHOWN, subtitle: SHOWN, inContacts: false, loose: true, addContact: 'add:1' },
    });
    expect(j(LIVE_SCENARIOS.pushName)).toMatchObject({ ok: true, candidate: { title: SHOWN, subtitle: LIVE_PUSH_NAME } });
    expect(j(LIVE_SCENARIOS.profileAsTitle)).toMatchObject({ ok: true, candidate: { title: LIVE_PUSH_NAME, subtitle: SHOWN } });
    expect(j(LIVE_SCENARIOS.onlyNumber)).toMatchObject({ ok: true, candidate: { title: SHOWN, subtitle: null } });
    expect(j(LIVE_SCENARIOS.selfAndNumber)).toMatchObject({ ok: true, candidate: { el: 'loose:2' } });
    // Sem botão ou com dois: a linha vale, mas a candidata fica sem botão (o save_contact recusa).
    expect(j(LIVE_SCENARIOS.noAddButton)).toMatchObject({ ok: true, candidate: { addContact: null } });
    expect(j(LIVE_SCENARIOS.twoAddButtons)).toMatchObject({ ok: true, candidate: { addContact: null } });
  });

  it('judgeNumber: as falhas fechadas, na ordem', () => {
    const cases: [readonly LiveSpec[], string, string, boolean?][] = [
      [LIVE_SCENARIOS.profile, 'NUMBER_AMBIGUOUS', NUMBER_MSG.incomplete, false],
      [LIVE_SCENARIOS.long, 'NUMBER_AMBIGUOUS', NUMBER_MSG.tooMany(CONTACT_RESULTS_MAX + 1)],
      [LIVE_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS', NUMBER_MSG.unreadable(1)],
      [LIVE_SCENARIOS.noHeading, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseStray(1)],
      [LIVE_SCENARIOS.unknownHeading, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseStray(1)],
      [LIVE_SCENARIOS.headingThenUnknown, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseStray(1)],
      [LIVE_SCENARIOS.two, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseSeveral(2)],
      [LIVE_SCENARIOS.twoSame, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseSeveral(2)],
      [LIVE_SCENARIOS.otherOnly, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseMismatch],
      [LIVE_SCENARIOS.looseAndContact, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseAndList(1)],
      [LIVE_SCENARIOS.looseAndListNumber, 'NUMBER_AMBIGUOUS', NUMBER_MSG.looseAndList(1)],
      [LIVE_SCENARIOS.headingOnly, 'NUMBER_AMBIGUOUS', NUMBER_MSG.headingAlone],
      [LIVE_SCENARIOS.listOtherHeader, 'NUMBER_AMBIGUOUS', NUMBER_MSG.listOutside(1)],
      [LIVE_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT', NUMBER_MSG.isContact(1)],
      [LIVE_SCENARIOS.listNoHeader, 'NUMBER_IS_CONTACT', NUMBER_MSG.isContact(1)],
      [LIVE_SCENARIOS.contactByName, 'NUMBER_IS_CONTACT', NUMBER_MSG.isContact(1)],
      [LIVE_SCENARIOS.none, 'NUMBER_NOT_FOUND', NUMBER_MSG.notFound(0)],
      [LIVE_SCENARIOS.self, 'NUMBER_NOT_FOUND', NUMBER_MSG.notFound(0)],
      [[{ looseHeading: 'Seção inventada' }], 'NUMBER_NOT_FOUND', NUMBER_MSG.notFound(0)],
    ];
    for (const [specs, code, message, complete] of cases) {
      expect(j(specs, complete ?? true), JSON.stringify(specs)).toEqual({ ok: false, code, message });
    }
  });

  it('a forma suposta na sessão 4.3 (a linha do número como list-item sob um cabeçalho "não está nos contatos") não passa mais', () => {
    expect(j(NUMBER_SCENARIOS.profile)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.listOutside(1) });
    expect(j(NUMBER_SCENARIOS.onlyNumber)).toMatchObject({ ok: false, code: 'NUMBER_IS_CONTACT' });
    expect(j(NUMBER_SCENARIOS.underContacts)).toMatchObject({ ok: false, code: 'NUMBER_IS_CONTACT' });
    expect(j([{ header: 'B' }, { row: NUMBER_SHOWN }, { header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN }])).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS' });
  });

  it('perfil maior que os máximos do schema: NUMBER_AMBIGUOUS (nunca cortado)', () => {
    const head: LiveSpec = { looseHeading: LIVE_NOT_IN_CONTACTS };
    expect(j([head, { loose: SHOWN, secondary: 'r'.repeat(300) }])).toMatchObject({ ok: true });
    expect(j([head, { loose: SHOWN, secondary: 'r'.repeat(301) }])).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.tooLong });
    expect(j([head, { loose: 'n'.repeat(201), secondary: SHOWN }])).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.tooLong });
  });

  it('numberResultsKey: muda com o que é solto e com o botão da linha; não leva o elemento', () => {
    const k = (specs: readonly LiveSpec[]) => numberResultsKey(toResults(specs));
    expect(k(LIVE_SCENARIOS.profile)).toBe(k(LIVE_SCENARIOS.profile));
    expect(k(LIVE_SCENARIOS.profile)).not.toBe(k(LIVE_SCENARIOS.noAddButton));
    expect(k([{ looseHeading: 'A' }])).not.toBe(k([{ header: 'A' }]));
    expect(k([])).not.toBe(numberResultsKey({ items: [], complete: true }));
    expect(k(LIVE_SCENARIOS.profile)).not.toContain('loose:');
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
  it('a linha solta com o número: lê o perfil e fecha pelo voltar, sem clicar em nenhuma linha; digita o número, um caractere por vez', async () => {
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

  it('as variantes do perfil: nome do perfil embaixo; nome no título e número embaixo; só o número; a "(você)" ao lado; EUA', async () => {
    const head: LiveSpec = { looseHeading: LIVE_NOT_IN_CONTACTS };
    const cases: [readonly LiveSpec[], NumberProfile, string][] = [
      [LIVE_SCENARIOS.pushName, { title: SHOWN, subtitle: LIVE_PUSH_NAME }, NUMBER],
      [LIVE_SCENARIOS.profileAsTitle, { title: LIVE_PUSH_NAME, subtitle: SHOWN }, NUMBER],
      [LIVE_SCENARIOS.onlyNumber, { title: SHOWN }, NUMBER],
      [LIVE_SCENARIOS.selfAndNumber, PROFILE, NUMBER],
      [[head, { loose: US_SHOWN, secondary: 'Recado inventado' }], { title: cleanText(US_SHOWN), subtitle: 'Recado inventado' }, US_NUMBER],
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
    const cases: [readonly LiveSpec[], string, boolean?][] = [
      [LIVE_SCENARIOS.none, 'NUMBER_NOT_FOUND'],
      [LIVE_SCENARIOS.self, 'NUMBER_NOT_FOUND'],
      [LIVE_SCENARIOS.headingOnly, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.otherOnly, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.noHeading, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.unknownHeading, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.two, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.long, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.looseAndContact, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.listOtherHeader, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.profile, 'NUMBER_AMBIGUOUS', true],
      [LIVE_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT'],
      [LIVE_SCENARIOS.listNoHeader, 'NUMBER_IS_CONTACT'],
      [LIVE_SCENARIOS.contactByName, 'NUMBER_IS_CONTACT'],
    ];
    for (const [results, code, incomplete] of cases) {
      const f = fakePage({ results, incomplete: incomplete ?? false });
      const r = await lookupNumber(f.page, fakePace(), { number: NUMBER });
      expect(r, code + ' ' + JSON.stringify(results)).toMatchObject({ ok: false, error: { code } });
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

  it('resultados pendentes (nenhuma linha ainda) não assentam cedo: a linha solta que chega depois é lida', async () => {
    // Leituras 1 a 4 (uns 1,2 s) sem linha nenhuma; depois, a linha solta. Sem a espera dos pendentes, assentaria vazio (NOT_FOUND).
    const f = fakePage({ resultsAt: (n) => (n <= 4 ? [] : LIVE_SCENARIOS.profile) });
    expect(await lookupNumber(f.page, fakePace(), { number: NUMBER })).toEqual({ number: NUMBER, profile: PROFILE });
    // Só o cabeçalho e depois a linha: também espera.
    const g = fakePage({ resultsAt: (n) => (n <= 4 ? LIVE_SCENARIOS.headingOnly : LIVE_SCENARIOS.profile) });
    expect(await lookupNumber(g.page, fakePace(), { number: NUMBER })).toEqual({ number: NUMBER, profile: PROFILE });
    // Revisão da sessão 4.9: a linha que chega depois de uns 4 s (o WhatsApp demorando a responder) ainda é lida; antes, com 2,5 s de
    // espera dos pendentes, assentava vazio e dava um NUMBER_NOT_FOUND enganoso.
    const late = fakePage({ resultsAt: (n) => (n <= 9 ? [] : LIVE_SCENARIOS.profile) });
    expect(await lookupNumber(late.page, fakePace(), { number: NUMBER })).toEqual({ number: NUMBER, profile: PROFILE });
    // Pendente o tempo todo: assenta no fim da espera dos pendentes, como está (NUMBER_NOT_FOUND), com o painel fechado.
    const pace = fakePace();
    const h = fakePage({ resultsAt: () => [] });
    const r = await lookupNumber(h.page, pace, { number: NUMBER });
    expect(r).toMatchObject({ ok: false, error: { code: 'NUMBER_NOT_FOUND' } });
    expect(h.reads()).toBeGreaterThan(5);
    expectSafeFailure(r, h);
  });

  it('falhas do painel e da digitação: CONTACT_SEARCH_FAILED; o painel aberto é fechado', async () => {
    const cases: [FakeOptions, string[]][] = [
      [{ button: false }, []],
      [{ button: 'disabled' }, []],
      [{ noSearch: true }, ['button', 'back']],
      [{ focusOk: false }, ['button', 'back']],
      [{ dropFrom: 5 }, ['button', 'back']],
      // Os resultados nunca param de mudar.
      [{ resultsAt: (n) => (n % 2 === 0 ? LIVE_SCENARIOS.profile : LIVE_SCENARIOS.two) }, ['button', 'back']],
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
    expect(NUMBER_PANEL_MSG.notTyped).toBe(NUMBER_MSG.notTyped);
  });

  it('nunca consulta as não lidas nem a conversa aberta (só lê o painel), nem o alvo do clique', async () => {
    const f = fakePage({ unreadPhone: true, unreadName: true });
    expect(await lookupNumber(f.page, fakePace(), { number: NUMBER })).toMatchObject({ number: NUMBER });
    expect(f.nameCalls).toEqual([]);
    expect(f.safeCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// open_number (página falsa)
// ---------------------------------------------------------------------------------------------

describe('openNumber (página falsa)', () => {
  it('o perfil confirmado: clica só na linha solta (o alvo do título, nunca o botão) e devolve o título do cabeçalho', async () => {
    const pace = fakePace();
    const f = fakePage();
    expect(await openNumber(f.page, pace, { number: NUMBER, profile: PROFILE })).toEqual({ name: SHOWN, opened: true });
    expect(f.clicks()).toEqual(['button', 'loose:1']);
    expect(f.safeCalls).toEqual(['loose:1']);
    expect(f.query()).toBe(NUMBER);
    expectNoEnter(f.events);
    expect(pace.now()).toBeLessThan(OPEN_NUMBER_DEADLINE_MS);
  });

  it('o alvo do clique toca o botão "Adicionar aos contatos": CHAT_OPEN_FAILED sem clicar', async () => {
    const f = fakePage({ unsafe: true });
    const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: NUMBER_MSG.unsafeTarget } });
    expect(f.clicks()).toEqual(['button', 'back']);
    expectSafeFailure(r, f);
  });

  it('cabeçalho com o número (mesmos dígitos, outra formatação) ou com o título da linha: abre; outro título: CHAT_OPEN_FAILED', async () => {
    const profile = { title: LIVE_PUSH_NAME, subtitle: SHOWN };
    for (const header of ['+44 7700 900123', '\u{202a}+447700900123\u{202c}', LIVE_PUSH_NAME, LIVE_PUSH_NAME + '\u{fe0f}']) {
      const f = fakePage({ results: LIVE_SCENARIOS.profileAsTitle, header });
      expect(await openNumber(f.page, fakePace(), { number: NUMBER, profile }), header).toEqual({ name: cleanText(header), opened: true });
    }
    for (const header of ['+44 7700 900456', 'Clínica Exemplo', 'Outra Pessoa']) {
      const f = fakePage({ results: LIVE_SCENARIOS.profileAsTitle, header });
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile });
      expect(r, header).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
      expectCleanMessage(r);
    }
  });

  it('perfil diferente do confirmado (título, linha de baixo, uma linha de baixo a mais ou a menos): NUMBER_PROFILE_CHANGED sem clicar', async () => {
    const profiles: NumberProfile[] = [
      { title: SHOWN, subtitle: 'Outro recado' }, { title: SHOWN }, { title: 'Clínica Exemplo', subtitle: SHOWN },
    ];
    for (const profile of profiles) {
      const f = fakePage();
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile });
      expect(r, JSON.stringify(profile)).toMatchObject({ ok: false, error: { code: 'NUMBER_PROFILE_CHANGED', message: NUMBER_MSG.profileChanged } });
      expect(f.clicks()).toEqual(['button', 'back']);
      expectSafeFailure(r, f);
    }
    const g = fakePage({ results: LIVE_SCENARIOS.onlyNumber });
    expect(await openNumber(g.page, fakePace(), { number: NUMBER, profile: PROFILE })).toMatchObject({ ok: false, error: { code: 'NUMBER_PROFILE_CHANGED' } });
  });

  it('a releitura antes do clique: perfil mudado (NUMBER_PROFILE_CHANGED); outra mudança, a linha fora do bloco solto ou sem o cabeçalho (CHAT_OPEN_FAILED); nada clicado', async () => {
    const changed: readonly LiveSpec[] = [{ looseHeading: LIVE_NOT_IN_CONTACTS }, { loose: SHOWN, secondary: 'Recado inventado novo' }];
    // Leituras 1 e 2 assentam a lista; a 3 é a releitura.
    const cases: [readonly LiveSpec[] | null, string][] = [
      [changed, 'NUMBER_PROFILE_CHANGED'], [LIVE_SCENARIOS.two, 'CHAT_OPEN_FAILED'], [LIVE_SCENARIOS.none, 'CHAT_OPEN_FAILED'],
      [null, 'CHAT_OPEN_FAILED'], [LIVE_SCENARIOS.noHeading, 'CHAT_OPEN_FAILED'], [LIVE_SCENARIOS.unknownHeading, 'CHAT_OPEN_FAILED'],
      [[{ row: SHOWN }], 'CHAT_OPEN_FAILED'], [LIVE_SCENARIOS.looseAndContact, 'CHAT_OPEN_FAILED'],
    ];
    for (const [later, code] of cases) {
      const f = fakePage({ resultsAt: (n) => (n <= 2 ? LIVE_SCENARIOS.profile : later) });
      const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
      expect(r, code + ' ' + JSON.stringify(later)).toMatchObject({ ok: false, error: { code } });
      expect(f.clicks().filter((c) => c.startsWith('row:') || c.startsWith('loose:') || c.startsWith('add:'))).toEqual([]);
      expectNoEnter(f.events);
      expectCleanMessage(r);
    }
  });

  it('cada falha da conferência é a do lookup_number, sem clicar', async () => {
    const cases: [readonly LiveSpec[], string][] = [
      [LIVE_SCENARIOS.none, 'NUMBER_NOT_FOUND'], [LIVE_SCENARIOS.two, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.long, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT'], [LIVE_SCENARIOS.self, 'NUMBER_NOT_FOUND'],
      [LIVE_SCENARIOS.noHeading, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.otherOnly, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.looseAndContact, 'NUMBER_AMBIGUOUS'],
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
    const f = fakePage({ results: LIVE_SCENARIOS.profileAsTitle, unreadName: true });
    const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: { title: LIVE_PUSH_NAME, subtitle: SHOWN } });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.nameCalls).toEqual([LIVE_PUSH_NAME]);
    const g = fakePage({ unreadName: true });
    expect(await openNumber(g.page, fakePace(), { number: NUMBER, profile: PROFILE })).toMatchObject({ opened: true });
    expect(g.nameCalls).toEqual([]);
  });

  it('a conversa aberta antes já tinha o número: só vale com o cabeçalho num nó novo (clique engolido: CHAT_OPEN_FAILED)', async () => {
    const f = fakePage({ before: SHOWN, rowClick: 'noop' });
    const r = await openNumber(f.page, fakePace(), { number: NUMBER, profile: PROFILE });
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED', message: expect.stringContaining('o clique não pegou') } });
    expect(f.clicks()).toEqual(['button', 'loose:1', 'back']);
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
// A página de verdade (domNumberPage) com a fixture da sonda de 2026-12-22
// ---------------------------------------------------------------------------------------------

describe('domNumberPage.results (fixture da sonda de 2026-12-22)', () => {
  const page = (results: readonly LiveSpec[], o: { list?: boolean } = {}) => {
    document.body.innerHTML = newChatPageHtml({ drawer: liveDrawerHtml({ query: NUMBER, results, ...o }) });
    return domNumberPage(document);
  };

  it('a forma vista: sem lista de contatos, o bloco solto inteiro (cabeçalho e linha), o alvo na coluna do título e o botão da linha', () => {
    const r = page(LIVE_SCENARIOS.profile).results()!;
    expect(r.complete).toBe(true);
    expect(r.pending).toBeUndefined();
    expect(r.items.map((i) => (i.kind === 'header' ? ['h', i.text, i.loose] : ['r', i.title, i.subtitle, i.self, i.loose]))).toEqual([
      ['h', LIVE_NOT_IN_CONTACTS, true], ['r', SHOWN, SHOWN, false, true],
    ]);
    const row = r.items[1] as Extract<ContactItem<Element>, { kind: 'row' }>;
    expect(row.el.getAttribute('aria-colindex')).toBe('2');
    expect(row.addContact?.getAttribute('aria-label')).toBe('Adicionar aos contatos');
    expect(row.el.contains(row.addContact!)).toBe(false);
    expect(row.addContact!.contains(row.el)).toBe(false);
    expect(judgeNumber(r, NUMBER)).toMatchObject({ ok: true, candidate: { el: row.el, addContact: row.addContact, loose: true } });
  });

  it('o título do painel (h2 no header) nunca é cabeçalho solto; sem linha nenhuma, pendente; sem o painel, null', () => {
    const empty = page([]).results()!;
    expect(empty).toEqual({ items: [], complete: true, pending: true });
    expect(page(LIVE_SCENARIOS.headingOnly).results()).toMatchObject({ items: [{ kind: 'header', loose: true }], pending: true });
    expect(page([], { list: true }).results()).toEqual({ items: [], complete: true, pending: true });
    document.body.innerHTML = newChatPageHtml();
    expect(domNumberPage(document).results()).toBeNull();
  });

  it('lista de contatos e bloco solto juntos: os itens da lista primeiro, depois os soltos', () => {
    const r = page(LIVE_SCENARIOS.looseAndContact).results()!;
    expect(r.items.map((i) => [i.kind, i.loose === true])).toEqual([['header', false], ['row', false], ['header', true], ['row', true]]);
    expect(judgeNumber(r, NUMBER)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS' });
    expect(judgeNumber(page(LIVE_SCENARIOS.underContacts).results()!, NUMBER)).toMatchObject({ ok: false, code: 'NUMBER_IS_CONTACT' });
  });

  it('botões: nenhum ou dois na linha dão addContact null; a linha solta sem título é ilegível', () => {
    const row = (specs: readonly LiveSpec[]) => page(specs).results()!.items.find((i) => i.kind === 'row') as Extract<ContactItem<Element>, { kind: 'row' }>;
    expect(row(LIVE_SCENARIOS.noAddButton).addContact).toBeNull();
    expect(row(LIVE_SCENARIOS.twoAddButtons).addContact).toBeNull();
    expect(row(LIVE_SCENARIOS.unreadable).title).toBeNull();
    // O botão só pelo aria-label (sem o data-testid) ainda é achado; um a mais só pelo aria-label conta como segundo.
    page(LIVE_SCENARIOS.profile);
    const btn = document.querySelector('button[aria-label="Adicionar aos contatos"]')!;
    btn.removeAttribute('data-testid');
    let r = domNumberPage(document).results()!.items[1] as Extract<ContactItem<Element>, { kind: 'row' }>;
    expect(r.addContact).toBe(btn);
    const extra = document.createElement('button');
    extra.setAttribute('aria-label', 'Add to contacts');
    btn.parentElement!.appendChild(extra);
    r = domNumberPage(document).results()!.items[1] as Extract<ContactItem<Element>, { kind: 'row' }>;
    expect(r.addContact).toBeNull();
  });

  it('sem a coluna aria-colindex, o alvo é o cell-frame-title; um alvo que contém o botão nunca é escolhido (a linha fica ilegível)', () => {
    page(LIVE_SCENARIOS.profile);
    const col = document.querySelector('[aria-colindex="2"]')!;
    col.removeAttribute('aria-colindex');
    let row = domNumberPage(document).results()!.items[1] as Extract<ContactItem<Element>, { kind: 'row' }>;
    expect(row.el.getAttribute('data-testid')).toBe('cell-frame-title');
    // O botão dentro da coluna do título e do cell-frame-title: não há alvo que não o toque.
    const btn = document.querySelector('button[data-testid="new-chat-add-contact-btn"]')!;
    document.querySelector('[data-testid="cell-frame-title"]')!.appendChild(btn);
    row = domNumberPage(document).results()!.items[1] as Extract<ContactItem<Element>, { kind: 'row' }>;
    expect(row.title).toBeNull();
    expect(judgeNumber(domNumberPage(document).results()!, NUMBER)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS' });
  });

  it('isSafeTarget: a coluna do título sim; o botão, algo dentro dele, a linha inteira (que o contém) e um alvo sobreposto a ele não', () => {
    const p = page(LIVE_SCENARIOS.profile);
    const col = document.querySelector('[aria-colindex="2"]')!;
    const btn = document.querySelector('button[data-testid="new-chat-add-contact-btn"]')!;
    const row = document.querySelector('[data-tab="4"][data-testid="cell-frame-container"]')!;
    expect(p.isSafeTarget(col)).toBe(true);
    expect(p.isSafeTarget(btn)).toBe(false);
    expect(p.isSafeTarget(btn.querySelector('span')!)).toBe(false);
    expect(p.isSafeTarget(row)).toBe(false);
    // Na tela, a coluna do título por cima do botão: não.
    const rect = (l: number, t: number, w: number, h: number) => ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON: () => ({}) }) as DOMRect;
    col.getBoundingClientRect = () => rect(80, 0, 300, 72);
    btn.getBoundingClientRect = () => rect(400, 20, 32, 32);
    expect(p.isSafeTarget(col)).toBe(true);
    btn.getBoundingClientRect = () => rect(360, 20, 32, 32);
    expect(p.isSafeTarget(col)).toBe(false);
    // Um alvo que saiu da página: não.
    col.remove();
    expect(p.isSafeTarget(col)).toBe(false);
  });

  it('a área de resultados rola: a lista não está inteira', () => {
    page(LIVE_SCENARIOS.profile);
    const block = document.querySelector('[data-tab="4"][data-testid="cell-frame-container"]')!.parentElement!;
    Object.defineProperty(block, 'clientHeight', { value: 100, configurable: true });
    Object.defineProperty(block, 'scrollHeight', { value: 300, configurable: true });
    // Transbordar sem rolar (overflow visible) não esconde nada; rolar (auto) esconde.
    expect(domNumberPage(document).results()!.complete).toBe(true);
    (block as HTMLElement).style.overflowY = 'auto';
    const r = domNumberPage(document).results()!;
    expect(r.complete).toBe(false);
    expect(judgeNumber(r, NUMBER)).toMatchObject({ ok: false, code: 'NUMBER_AMBIGUOUS', message: NUMBER_MSG.incomplete });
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
    if (t.closest('[data-testid="new-chat-add-contact-btn"]')) return 'adicionar';
    const item = t.closest('[data-testid^="list-item-"]');
    if (item) return item.getAttribute('data-testid')!;
    if (t.closest('[data-testid="cell-frame-container"]')) return 'linha-solta';
    if (t.closest('button[aria-label="Voltar"]')) return 'voltar';
    if (t.closest('[data-testid="new-chat-drawer"] input')) return 'pesquisa';
    return 'outro';
  };

  /** O WhatsApp falso: o botão abre o painel, a pesquisa mostra results(q), a linha abre a conversa, o botão da linha nada, o voltar fecha. */
  function mount(o: {
    results?: (q: string) => readonly LiveSpec[];
    openTitle?: (rowTitle: string) => string | null;
    rows?: readonly ChatRowSpec[];
    before?: string;
  } = {}) {
    for (const c of cleanup) c();
    cleanup = [];
    document.body.innerHTML = newChatPageHtml({ ...(o.rows ? { rows: o.rows } : {}), ...(o.before ? { conversation: conversationHtml(o.before) } : {}) });
    const slot = (name: string): Element => document.querySelector('[data-zap-slot="' + name + '"]')!;
    const results = o.results ?? ((q: string) => (q === NUMBER ? LIVE_SCENARIOS.profile : []));
    const render = (q: string): void => {
      const area = slot('drawer').querySelector('[data-testid="new_chat_contact_picker_contents"]')!.lastElementChild!;
      area.innerHTML = liveResultsAreaHtml(q === '' ? [] : results(q));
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
      if (where === 'botão') slot('drawer').innerHTML = liveDrawerHtml();
      else if (where === 'voltar') slot('drawer').innerHTML = '';
      else if (where === 'linha-solta' || where.startsWith('list-item-')) {
        const row = (e.target as Element).closest('[data-testid^="list-item-"], [data-testid="cell-frame-container"]')!;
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
  /** Todos os eventos de ponteiro e de mouse do clique na linha caem na coluna do título, nunca no botão da linha. */
  const pointerTargets: string[] = [];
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

  it('lookup: o nome do perfil na linha de baixo; só o número; a linha solta que só chega depois de um tempo', async () => {
    mount({ results: () => LIVE_SCENARIOS.pushName });
    expect(await answerLookupNumber(document, { number: NUMBER }, fakePace())).toEqual({
      number: NUMBER, profile: { title: SHOWN, subtitle: LIVE_PUSH_NAME },
    });
    mount({ results: () => LIVE_SCENARIOS.onlyNumber });
    expect(await answerLookupNumber(document, { number: NUMBER }, fakePace())).toEqual({ number: NUMBER, profile: { title: SHOWN } });
  });

  it('lookup: as falhas fecham o painel sem clicar numa linha nem no botão dela', async () => {
    const cases: [readonly LiveSpec[], string][] = [
      [LIVE_SCENARIOS.none, 'NUMBER_NOT_FOUND'], [LIVE_SCENARIOS.two, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.underContacts, 'NUMBER_IS_CONTACT'],
      [LIVE_SCENARIOS.listNoHeader, 'NUMBER_IS_CONTACT'], [LIVE_SCENARIOS.unreadable, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.long, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.noHeading, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.unknownHeading, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.otherOnly, 'NUMBER_AMBIGUOUS'],
      [LIVE_SCENARIOS.looseAndContact, 'NUMBER_AMBIGUOUS'], [LIVE_SCENARIOS.headingOnly, 'NUMBER_AMBIGUOUS'],
    ];
    for (const [results, code] of cases) {
      mount({ results: () => results });
      const r = await answerLookupNumber(document, { number: NUMBER }, fakePace());
      expect(r, code + ' ' + JSON.stringify(results)).toMatchObject({ ok: false, error: { code } });
      expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
      expect(drawerOpen()).toBe(false);
      noKeys();
      expectCleanMessage(r);
    }
  });

  it('sessão 4.5: um "Nova conversa" já aberto por cima da lista é fechado pelo Voltar antes (lookup e open), e o resto segue igual', async () => {
    mount();
    document.querySelector('[data-zap-slot="drawer"]')!.innerHTML = liveDrawerHtml();
    expect(await answerLookupNumber(document, { number: NUMBER }, fakePace())).toEqual({ number: NUMBER, profile: PROFILE });
    expect(clicked()).toEqual(['voltar', 'botão', 'pesquisa', 'voltar']);
    expect(drawerOpen()).toBe(false);
    noKeys();
    mount();
    document.querySelector('[data-zap-slot="drawer"]')!.innerHTML = liveDrawerHtml();
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace())).toEqual({ name: SHOWN, opened: true });
    expect(clicked()).toEqual(['voltar', 'botão', 'pesquisa', 'linha-solta']);
    noKeys();
  });

  it('open: clica só na linha solta (na coluna do título, nunca no botão "Adicionar aos contatos"), abre a conversa e anota a marca', async () => {
    mount();
    pointerTargets.length = 0;
    const onPointer = (e: Event): void => {
      const t = e.target as Element;
      if (t.closest('[data-testid="cell-frame-container"]')) pointerTargets.push(t.closest('[data-testid="new-chat-add-contact-btn"]') ? 'botão-da-linha' : t.getAttribute('aria-colindex') === '2' ? 'coluna-do-título' : 'outro');
    };
    for (const type of ['pointerover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      window.addEventListener(type, onPointer, true);
      cleanup.push(() => window.removeEventListener(type, onPointer, true));
    }
    const pace = fakePace();
    noteOpenMark({ chat: 'Outra Inventada', lastId: null, at: 0 });
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, pace)).toEqual({ name: SHOWN, opened: true });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'linha-solta']);
    expect(clicked()).not.toContain('adicionar');
    expect(pointerTargets.length).toBeGreaterThan(0);
    expect(new Set(pointerTargets)).toEqual(new Set(['coluna-do-título']));
    expect(typed.join('')).toBe(NUMBER);
    noKeys();
    // Sessão 4.3: a marca diz que a conversa foi aberta pelo open_number, com o número canônico pedido.
    expect(takeOpenMark()).toEqual({ chat: SHOWN, lastId: readLastMessageId(document), at: pace.now(), origin: { kind: 'number', number: NUMBER } });
  });

  it('open: o cabeçalho mostra o número formatado de outro jeito: abre; mostra outro número: CHAT_OPEN_FAILED sem marca', async () => {
    mount({ openTitle: () => '+44 7700 900 123' });
    expect(await answerOpenNumber(document, { number: NUMBER, profile: PROFILE }, fakePace())).toEqual({ name: '+44 7700 900 123', opened: true });
    expect(takeOpenMark()).toMatchObject({ chat: '+44 7700 900 123' });
    mount({ openTitle: () => LIVE_OTHER_SHOWN });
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

  it('domNumberPage.click nunca clica no botão "Adicionar aos contatos" (nem num alvo dentro dele ou que o contenha)', async () => {
    mount();
    document.querySelector('[data-zap-slot="drawer"]')!.innerHTML = liveDrawerHtml({ query: NUMBER, results: LIVE_SCENARIOS.profile });
    const page = domNumberPage(document);
    const btn = document.querySelector('button[data-testid="new-chat-add-contact-btn"]')!;
    const row = document.querySelector('[data-tab="4"][data-testid="cell-frame-container"]')!;
    await page.click(btn, fakePace());
    await page.click(btn.querySelector('span')!, fakePace());
    await page.click(row, fakePace());
    expect(clicked()).toEqual([]);
    expect(drawerOpen()).toBe(true);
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
