// @vitest-environment jsdom
// Sessão 4.4: save_contact (savecontact.ts) contra a fixture do formulário "Novo contato" (newcontact-2026-12, SUPOSIÇÃO até a sonda ao
// vivo) e o painel "Nova conversa" (newchat-2026-12). Números só das faixas de ficção; nomes inventados.
import { SAVE_CONTACT_CONFIRM_MS, SAVE_CONTACT_DEADLINE_MS } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearOpenMark, noteOpenMark, takeNumberOpening, takeOpenMark } from '../src/baseline';
import { cleanText } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import {
  NUMBER_OPENING_MAX_AGE_MS, SAVE_MSG, answerSaveContact, countryCodes, domSaveContactPage, fieldDigits, judgeForm, nationalPart, readFormAt,
  saveContact,
} from '../src/savecontact';
import type { FormSnapshot, SaveContactOptions, SaveContactPage } from '../src/savecontact';
import { NEW_CHAT_SELECTORS, NEW_CONTACT_SELECTORS, queryFirst, selectorList } from '../src/selectors';
import type { SelectorEntry } from '../src/selectors';
import saveSource from '../src/savecontact.ts?raw';
import { conversationHtml, drawerHtml, newChatPageHtml } from './fixtures/newchat-2026-12';
import {
  CONTACT_NAME, CONTACT_NAME_ACCENTS, EXISTS_TEXT, NATIONAL, NOT_ON_WA_TEXT, NUMBER, NUMBER_HEADER, US_NATIONAL, US_NUMBER, formDrawerHtml, formHtml,
} from './fixtures/newcontact-2026-12';
import type { FormSpec } from './fixtures/newcontact-2026-12';

/** O cabeçalho da conversa com o número, como a página o lê (sem as marcas de direção). */
const HEADER = cleanText(NUMBER_HEADER);
/** Os únicos códigos que podem sair antes do clique em salvar (o fluxo os trata como "nada salvo"). */
const PRE_CLICK_CODES = [
  'CONTACT_FORM_UNEXPECTED', 'CONTACT_EXISTS', 'CONTACT_SAVE_NOT_AUTHORIZED', 'CHAT_MISMATCH', 'CHAT_NOT_OPEN', 'TAB_HIDDEN', 'BUSY', 'BAD_REQUEST',
];
/** Textos que nunca podem aparecer numa mensagem de erro (o nome, o número, o texto da tela). */
const SCREEN_TEXTS = ['Fulano', 'Dentista', 'Consultório', 'Cidade Exemplo', '7700', '900123', '2025550123', 'já está nos seus', 'Empresa'];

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

function expectCleanMessage(r: unknown): void {
  const message = (r as { error: { message: string } }).error.message;
  expect(message.replace(/[\s\-().+\u{202a}\u{202c}]/gu, ''), message).not.toMatch(/\d{5,}/);
  for (const t of SCREEN_TEXTS) expect(message, message).not.toContain(t);
}

type ExecCommand = (c: string, u?: boolean, v?: string) => boolean;
const setExecCommand = (fn: ExecCommand): void => {
  (document as unknown as { execCommand: ExecCommand }).execCommand = fn;
};

interface Rec { type: string; target: string }
let recorded: Rec[] = [];
let execCalls: string[] = [];
let typed: { field: string; s: string }[] = [];
let cleanup: (() => void)[] = [];

const describeTarget = (t: EventTarget | null): string => {
  if (!(t instanceof Element)) return 'outro';
  if (t.closest('[data-testid="chatlist-header"]')) return 'botão';
  if (t.closest('#side')) return 'lista';
  if (t.closest('[data-testid="new-chat-drawer-new-contact-cell"]')) return 'célula';
  const field = t.closest('[data-zap-field]')?.getAttribute('data-zap-field');
  if (field === 'back') return 'voltar-form';
  if (field) return field;
  if (t.closest('[data-testid="country-selector"]')) return 'país';
  if (t.closest('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')) return 'voltar';
  if (t.closest('[data-testid="new-chat-drawer"] input')) return 'pesquisa';
  return 'outro';
};

interface MountOptions {
  form?: FormSpec;
  /** Título do cabeçalho da conversa aberta (padrão: o número); null: nenhuma conversa. */
  header?: string | null;
  /** O que o clique em salvar faz: salva e fecha tudo (padrão), salva e volta ao painel, nada, ou fecha sem mudar o cabeçalho. */
  onSave?: 'saves' | 'savesPanel' | 'noop' | 'closesOnly';
  /** Para onde o Voltar do formulário leva: o painel (padrão), fecha tudo, ou nada. */
  formBack?: 'panel' | 'all' | 'none';
  /** Depois de digitar o telefone inteiro, aparece um aviso com esse texto. */
  alertAfterPhone?: string;
  /** Muda o que o campo guarda a cada caractere (o WhatsApp formatando, ou perdendo caracteres). */
  transform?: (field: string, value: string, ch: string) => string;
  /** O campo recusa o texto (execCommand false). */
  reject?: string;
}

/** O WhatsApp falso: o botão abre o painel, a célula abre o formulário, o salvar fecha e muda o cabeçalho, os Voltar fecham. */
function mount(o: MountOptions = {}): void {
  for (const c of cleanup) c();
  cleanup = [];
  const header = o.header === undefined ? NUMBER_HEADER : o.header;
  document.body.innerHTML = newChatPageHtml({ conversation: header === null ? null : conversationHtml(header) });
  const slot = (name: string): Element => document.querySelector('[data-zap-slot="' + name + '"]')!;
  execCalls = [];
  typed = [];
  setExecCommand((c, _u, v) => {
    execCalls.push(c);
    const el = document.activeElement as HTMLInputElement | null;
    const field = el?.getAttribute('data-zap-field') ?? 'outro';
    typed.push({ field, s: v ?? '' });
    if (c !== 'insertText' || !el || el.localName !== 'input' || field === o.reject) return false;
    el.value = o.transform ? o.transform(field, el.value, v ?? '') : el.value + (v ?? '');
    if (field === 'phone' && o.alertAfterPhone !== undefined && el.value.replace(/\D/g, '').length >= 10) {
      const form = el.closest('[data-testid="new-contact-drawer"]')!;
      form.insertAdjacentHTML('beforeend', '<div role="alert"><span>' + o.alertAfterPhone + '</span></div>');
    }
    return true;
  });
  const onClick = (e: Event): void => {
    const where = describeTarget(e.target);
    if (where === 'botão') slot('drawer').innerHTML = drawerHtml();
    else if (where === 'célula') slot('drawer').innerHTML = formDrawerHtml(o.form ?? {});
    else if (where === 'voltar-form') {
      const back = o.formBack ?? 'panel';
      if (back === 'panel') slot('drawer').innerHTML = drawerHtml();
      else if (back === 'all') slot('drawer').innerHTML = '';
    } else if (where === 'voltar') slot('drawer').innerHTML = '';
    else if (where === 'save') {
      const first = (document.querySelector('[data-zap-field="first"]') as HTMLInputElement | null)?.value ?? '';
      const mode = o.onSave ?? 'saves';
      if (mode === 'noop') return;
      slot('drawer').innerHTML = mode === 'savesPanel' ? drawerHtml() : '';
      if (mode !== 'closesOnly') slot('main').innerHTML = conversationHtml(first);
    }
  };
  recorded = [];
  const record = (e: Event): void => {
    recorded.push({ type: e.type, target: describeTarget(e.target) });
  };
  for (const type of ['keydown', 'keypress', 'keyup', 'click', 'submit', 'beforeinput', 'change']) {
    window.addEventListener(type, record, true);
    cleanup.push(() => window.removeEventListener(type, record, true));
  }
  document.addEventListener('click', onClick);
  cleanup.push(() => document.removeEventListener('click', onClick));
}

const clicked = (): string[] => recorded.filter((r) => r.type === 'click').map((r) => r.target);
const typedInto = (field: string): string => typed.filter((t) => t.field === field).map((t) => t.s).join('');
const drawerOpen = (): boolean => document.querySelector('[data-testid="new-chat-drawer"]') !== null;
const formOpen = (): boolean => document.querySelector('[data-testid="new-contact-drawer"]') !== null || document.querySelector('[data-zap-field="first"]') !== null;
const headerShown = (): string | null => document.querySelector('[data-testid="conversation-info-header-chat-title"]')?.getAttribute('title') ?? null;

/** Nenhuma tecla, nenhum envio de formulário, só insertText um grafema por vez; o interruptor e o país nunca clicados. */
function noKeys(): void {
  expect(recorded.filter((r) => r.type !== 'click')).toEqual([]);
  expect(execCalls.every((c) => c === 'insertText')).toBe(true);
  expect(typed.every((t) => Array.from(t.s).length === 1 && !/[\r\n\t]/.test(t.s))).toBe(true);
  expect(clicked().filter((c) => c === 'sync' || c === 'país')).toEqual([]);
}

/** A abertura pelo open_number (o que o answerOpenNumber anota no sucesso). */
function opened(o: { chat?: string; number?: string; at?: number } = {}): void {
  noteOpenMark({ chat: o.chat ?? HEADER, lastId: null, at: o.at ?? 0, origin: { kind: 'number', number: o.number ?? NUMBER } });
}

const PARAMS = { chat: HEADER, number: NUMBER, name: CONTACT_NAME };

/** Falha antes do clique em salvar: código da lista, salvar nunca clicado, formulário e painel fechados, nenhuma tecla, mensagem limpa. */
function expectSafeFailure(r: unknown, code: string): void {
  expect(r).toMatchObject({ ok: false, error: { code } });
  expect(PRE_CLICK_CODES).toContain(code);
  expect(clicked()).not.toContain('save');
  expect(formOpen()).toBe(false);
  expect(drawerOpen()).toBe(false);
  noKeys();
  expectCleanMessage(r);
}

beforeEach(() => {
  cleanup = [];
  clearOpenMark();
});
afterEach(() => {
  for (const c of cleanup) c();
  clearOpenMark();
});

// ---------------------------------------------------------------------------------------------
// Peças puras
// ---------------------------------------------------------------------------------------------

describe('countryCodes, nationalPart e fieldDigits', () => {
  it('o código do país: só um, com ou sem espaço depois do +; marcas de direção não atrapalham', () => {
    expect(countryCodes('GB +44')).toEqual(['44']);
    expect(countryCodes('Reino Unido (+44) +44')).toEqual(['44']);
    expect(countryCodes('\u{202a}+ 1\u{202c}')).toEqual(['1']);
    expect(countryCodes('Reino Unido')).toEqual([]);
    expect(countryCodes('+44 +1')).toEqual(['44', '1']);
    expect(countryCodes('+12345')).toEqual([]);
  });

  it('a parte nacional: o número começa com +CC e sobram pelo menos 4 dígitos', () => {
    expect(nationalPart(NUMBER, '44')).toBe(NATIONAL);
    expect(nationalPart(US_NUMBER, '1')).toBe(US_NATIONAL);
    expect(nationalPart(NUMBER, '55')).toBeNull();
    expect(nationalPart(NUMBER, '45')).toBeNull();
    expect(nationalPart(NUMBER, '447')).toBe('700900123');
    expect(nationalPart('+4412', '44')).toBeNull();
    expect(nationalPart(NUMBER, '')).toBeNull();
    expect(nationalPart(NUMBER, 'x')).toBeNull();
  });

  it('os dígitos do campo do telefone: formatado (espaços, hífen, parênteses) vale; + ou letras não', () => {
    expect(fieldDigits('7700 900123')).toBe(NATIONAL);
    expect(fieldDigits('(202) 555-0123')).toBe(US_NATIONAL);
    expect(fieldDigits('\u{202a}7700\u{a0}900123\u{202c}')).toBe(NATIONAL);
    expect(fieldDigits('+44 7700 900123')).toBeNull();
    expect(fieldDigits('7700a900123')).toBeNull();
    expect(fieldDigits('')).toBeNull();
  });
});

describe('judgeForm e readFormAt (fixture)', () => {
  const read = (spec: FormSpec = {}): FormSnapshot<Element> => {
    document.body.innerHTML = formDrawerHtml(spec);
    return readFormAt(document.querySelector('[data-testid="new-contact-drawer"]') ?? document.querySelector('[data-testid="drawer-left"] > div > div')!);
  };

  it('o formulário esperado: um campo de cada, um país com código, um interruptor, um salvar', () => {
    const snap = read();
    expect(snap).toMatchObject({ exists: false, notOnWhatsApp: false, alerts: 0 });
    expect(snap.editable).toHaveLength(3);
    const j = judgeForm(snap, { typed: false });
    expect(j).toMatchObject({ ok: true, form: { cc: '44', sync: { checked: true }, save: { disabled: false } } });
  });

  it('cada diferença dá CONTACT_FORM_UNEXPECTED (e o aviso de já salvo, CONTACT_EXISTS só depois de digitar)', () => {
    const bad: [FormSpec, string][] = [
      [{ first: 'none' }, SAVE_MSG.fields(0, 1, 1)], [{ last: 'none' }, SAVE_MSG.fields(1, 0, 1)], [{ phone: 'none' }, SAVE_MSG.fields(1, 1, 0)],
      [{ twoFirst: true }, SAVE_MSG.fields(2, 1, 1)], [{ extra: 'input' }, SAVE_MSG.extraFields(4)], [{ extra: 'textarea' }, SAVE_MSG.extraFields(4)],
      [{ extra: 'editable' }, SAVE_MSG.extraFields(4)], [{ country: null }, SAVE_MSG.country(0)], [{ twoCountries: true }, SAVE_MSG.country(2)],
      [{ country: 'Reino Unido' }, SAVE_MSG.countryCode(0)], [{ country: '+44 +1' }, SAVE_MSG.countryCode(2)],
      [{ twoSwitches: true }, SAVE_MSG.switches(2)], [{ save: 'none' }, SAVE_MSG.saveButtons(0)], [{ save: 'two' }, SAVE_MSG.saveButtons(2)],
      [{ alert: 'Algum aviso inventado' }, SAVE_MSG.alerts(1)], [{ alert: NOT_ON_WA_TEXT }, SAVE_MSG.notOnWhatsApp],
      [{ alert: EXISTS_TEXT }, SAVE_MSG.alerts(1)],
    ];
    for (const [spec, message] of bad) {
      expect(judgeForm(read(spec), { typed: false }), JSON.stringify(spec)).toEqual({ ok: false, code: 'CONTACT_FORM_UNEXPECTED', message });
    }
    expect(judgeForm(read({ alert: EXISTS_TEXT }), { typed: true })).toEqual({ ok: false, code: 'CONTACT_EXISTS', message: SAVE_MSG.exists });
  });

  it('variações que passam: campo desabilitado a mais, placeholder, inglês, salvar pelo texto, sem interruptor, checkbox', () => {
    for (const spec of [
      { extra: 'disabled' }, { first: 'placeholder', last: 'placeholder', phone: 'placeholder' }, { first: 'en', last: 'en', phone: 'en' },
      { save: 'text' }, { sync: null }, { sync: 'checkbox' }, { sync: 'unknown' }, { testid: false },
    ] as FormSpec[]) {
      expect(judgeForm(read(spec), { typed: false }), JSON.stringify(spec)).toMatchObject({ ok: true });
    }
    expect(judgeForm(read({ sync: 'checkbox' }), { typed: false })).toMatchObject({ ok: true, form: { sync: { checked: true } } });
    expect(judgeForm(read({ sync: 'unknown' }), { typed: false })).toMatchObject({ ok: true, form: { sync: { checked: null } } });
    expect(judgeForm(read({ sync: null }), { typed: false })).toMatchObject({ ok: true, form: { sync: null } });
    expect(judgeForm(read({ save: 'disabled' }), { typed: false })).toMatchObject({ ok: true, form: { save: { disabled: true } } });
  });

  it('os seletores do formulário (NEW_CONTACT_SELECTORS) acham o que devem na fixture', () => {
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml() });
    const drawer = queryFirst(document, NEW_CHAT_SELECTORS.drawer)!;
    expect(queryFirst(drawer, NEW_CONTACT_SELECTORS.cell)?.getAttribute('aria-label')).toBe('Novo contato');
    document.body.innerHTML = formDrawerHtml({ alert: 'Aviso inventado' });
    const form = queryFirst(document, NEW_CONTACT_SELECTORS.form)!;
    const scopes: [keyof typeof NEW_CONTACT_SELECTORS, ParentNode][] = [
      ['panelHeader', document], ['firstName', form], ['lastName', form], ['phone', form], ['editable', form], ['country', form],
      ['syncSwitch', form], ['save', form], ['button', form], ['alert', form], ['back', form],
    ];
    for (const [key, root] of scopes) expect(queryFirst(root, NEW_CONTACT_SELECTORS[key]), key).not.toBeNull();
    // Toda entrada tem um escopo no teste (a célula e o formulário acima).
    expect(new Set([...scopes.map(([k]) => k), 'cell', 'form'])).toEqual(new Set(Object.keys(NEW_CONTACT_SELECTORS)));
    for (const e of Object.values(NEW_CONTACT_SELECTORS) as SelectorEntry[]) {
      for (const s of selectorList(e)) expect(() => document.querySelector(s), s).not.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// De ponta a ponta com a fixture (jsdom)
// ---------------------------------------------------------------------------------------------

describe('answerSaveContact (fixture de ponta a ponta)', () => {
  it('sucesso: painel, célula, nome e telefone digitados como pessoa, salvar, cabeçalho com o nome, synced lido', async () => {
    mount();
    opened();
    const r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
    expect(clicked()).toEqual(['botão', 'célula', 'first', 'phone', 'save']);
    expect(typedInto('first')).toBe(CONTACT_NAME);
    expect(typedInto('phone')).toBe(NATIONAL);
    expect(typedInto('last')).toBe('');
    noKeys();
    expect(formOpen()).toBe(false);
    expect(drawerOpen()).toBe(false);
    expect(headerShown()).toBe(CONTACT_NAME);
    // A abertura pelo open_number foi consumida (uso único).
    expect(takeNumberOpening()).toBeNull();
  });

  it('interruptor desligado, sem estado legível, como checkbox, ou ausente: synced conforme o lido, nunca clicado', async () => {
    const cases: [FormSpec['sync'], boolean | undefined][] = [['false', false], ['unknown', undefined], ['checkbox', true], [null, undefined]];
    for (const [sync, synced] of cases) {
      mount({ form: { sync } });
      opened();
      const r = await answerSaveContact(document, PARAMS, fakePace());
      expect(r, String(sync)).toEqual({ saved: true, name: CONTACT_NAME, ...(synced === undefined ? {} : { synced }) });
      noKeys();
    }
  });

  it('número dos EUA (+1), nome com acentos, formulário achado pelo título, campos por placeholder, salvar pelo texto', async () => {
    mount({ form: { country: 'US +1', testid: false, first: 'placeholder', last: 'placeholder', phone: 'placeholder', save: 'text' }, header: '+1 202-555-0123' });
    opened({ chat: '+1 202-555-0123', number: US_NUMBER });
    const r = await answerSaveContact(document, { chat: '+1 202-555-0123', number: US_NUMBER, name: CONTACT_NAME_ACCENTS }, fakePace());
    expect(r).toEqual({ saved: true, name: CONTACT_NAME_ACCENTS, synced: true });
    expect(typedInto('phone')).toBe(US_NATIONAL);
    expect(typedInto('first')).toBe(CONTACT_NAME_ACCENTS);
    noKeys();
  });

  it('o WhatsApp formata o telefone enquanto se digita: confere pelos dígitos', async () => {
    mount({ transform: (f, v, ch) => (f === 'phone' && v.replace(/\D/g, '').length === 4 ? v + ' ' + ch : v + ch) });
    opened();
    expect(await answerSaveContact(document, PARAMS, fakePace())).toMatchObject({ saved: true });
  });

  it('salvou e voltou ao painel "Nova conversa": fecha o painel pelo Voltar', async () => {
    mount({ onSave: 'savesPanel' });
    opened();
    expect(await answerSaveContact(document, PARAMS, fakePace())).toMatchObject({ saved: true });
    expect(clicked()).toEqual(['botão', 'célula', 'first', 'phone', 'save', 'voltar']);
    expect(drawerOpen()).toBe(false);
  });

  it('formulário diferente do mapeado: CONTACT_FORM_UNEXPECTED, nada digitado, formulário e painel fechados pelo Voltar', async () => {
    const specs: FormSpec[] = [
      { first: 'none' }, { last: 'none' }, { phone: 'none' }, { twoFirst: true }, { extra: 'input' }, { extra: 'textarea' }, { extra: 'editable' },
      { country: null }, { twoCountries: true }, { country: 'Reino Unido' }, { twoSwitches: true }, { save: 'none' }, { save: 'two' },
      { alert: 'Aviso inventado' }, { alert: NOT_ON_WA_TEXT },
    ];
    for (const form of specs) {
      mount({ form });
      opened();
      const r = await answerSaveContact(document, PARAMS, fakePace());
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(typed, JSON.stringify(form)).toEqual([]);
      expect(clicked().slice(-2), JSON.stringify(form)).toEqual(['voltar-form', 'voltar']);
    }
  });

  it('o clique na célula abre um painel que não é o formulário: nada digitado, a mensagem manda conferir a tela', async () => {
    mount({ form: { title: 'Outro painel', testid: false } });
    opened();
    const r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED', message: SAVE_MSG.noForm } });
    expect(typed).toEqual([]);
    expect(clicked()).toEqual(['botão', 'célula']);
    noKeys();
    expectCleanMessage(r);
  });

  it('país diferente do número: CONTACT_FORM_UNEXPECTED, nada digitado, nunca escolhe outro país', async () => {
    for (const country of ['BR +55', 'US +1', 'IE +353']) {
      mount({ form: { country } });
      opened();
      const r = await answerSaveContact(document, PARAMS, fakePace());
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect((r as { error: { message: string } }).error.message).toBe(SAVE_MSG.countryOther);
      expect(typed).toEqual([]);
    }
  });

  it('campo não vazio antes de digitar: CONTACT_FORM_UNEXPECTED, nada digitado', async () => {
    for (const values of [{ first: 'Ana' }, { last: 'Exemplo' }, { phone: '1' }]) {
      mount({ form: { values } });
      opened();
      const r = await answerSaveContact(document, PARAMS, fakePace());
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect((r as { error: { message: string } }).error.message).toBe(SAVE_MSG.notEmpty);
      expect(typed).toEqual([]);
    }
  });

  it('valor que não pegou (nome ou telefone perdem um caractere, o sobrenome recebe texto) ou campo que recusa: nada salvo', async () => {
    const cases: MountOptions[] = [
      { transform: (f, v, ch) => (f === 'first' && ch === 'D' ? v : v + ch) },
      { transform: (f, v, ch) => (f === 'phone' && v.length === 3 ? v : v + ch) },
      { transform: (f, v, ch) => (f === 'phone' ? v + ch + (v.length === 9 ? '9' : '') : v + ch) },
      { transform: (f, v, ch) => (f === 'first' ? v + ch : v + ch), reject: 'phone' },
      { reject: 'first' },
    ];
    for (const o of cases) {
      mount(o);
      opened();
      const r = await answerSaveContact(document, PARAMS, fakePace());
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    }
    // O sobrenome ganha texto sozinho (o WhatsApp dividiu o nome?): não confere.
    mount({
      transform: (f, v, ch) => {
        if (f === 'first' && ch === ' ') (document.querySelector('[data-zap-field="last"]') as HTMLInputElement).value = 'x';
        return v + ch;
      },
    });
    opened();
    const r = await answerSaveContact(document, PARAMS, fakePace());
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect((r as { error: { message: string } }).error.message).toBe(SAVE_MSG.notTyped);
  });

  it('número já nos contatos (aviso depois de digitar): CONTACT_EXISTS, salvar nunca clicado, tudo fechado', async () => {
    mount({ alertAfterPhone: EXISTS_TEXT });
    opened();
    const r = await answerSaveContact(document, PARAMS, fakePace());
    expectSafeFailure(r, 'CONTACT_EXISTS');
    expect(typedInto('phone')).toBe(NATIONAL);
    expect(clicked().slice(-2)).toEqual(['voltar-form', 'voltar']);
    mount({ alertAfterPhone: 'This phone number is already in your contacts.' });
    opened();
    expectSafeFailure(await answerSaveContact(document, PARAMS, fakePace()), 'CONTACT_EXISTS');
  });

  it('botão de salvar desabilitado depois de digitar: CONTACT_FORM_UNEXPECTED', async () => {
    mount({ form: { save: 'disabled' } });
    opened();
    const r = await answerSaveContact(document, PARAMS, fakePace());
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect((r as { error: { message: string } }).error.message).toBe(SAVE_MSG.saveDisabled);
  });

  it('o Voltar do formulário fecha tudo, ou não faz nada: a mensagem diz se ficou aberto', async () => {
    mount({ form: { save: 'none' }, formBack: 'all' });
    opened();
    let r = await answerSaveContact(document, PARAMS, fakePace());
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(clicked().slice(-1)).toEqual(['voltar-form']);
    mount({ form: { save: 'none' }, formBack: 'none' });
    opened();
    r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED' } });
    expect((r as { error: { message: string } }).error.message).toContain('ATENÇÃO');
    expect((r as { error: { message: string } }).error.message).not.toContain('fechei');
    expect(clicked()).not.toContain('save');
    expectCleanMessage(r);
  });

  it('sem a marca do open_number, de outro número, velha, de outra conversa, sem origem, ou já usada: nada é tocado', async () => {
    const setups: (() => void)[] = [
      () => {},
      () => opened({ number: US_NUMBER }),
      () => opened({ at: -NUMBER_OPENING_MAX_AGE_MS }),
      () => opened({ at: 5 }),
      () => opened({ chat: 'Outra Conversa Inventada' }),
      () => noteOpenMark({ chat: HEADER, lastId: null, at: 0 }),
      () => {
        opened();
        noteOpenMark({ chat: HEADER, lastId: null, at: 0 });
      },
      () => {
        opened();
        clearOpenMark();
      },
    ];
    for (const setup of setups) {
      mount();
      setup();
      const r = await answerSaveContact(document, PARAMS, fakePace());
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
      expect(recorded).toEqual([]);
      expect(typed).toEqual([]);
      expectCleanMessage(r);
    }
    // Uso único: depois de um save_contact (mesmo recusado), a abertura não vale mais.
    mount();
    opened();
    await answerSaveContact(document, { ...PARAMS, number: US_NUMBER }, fakePace());
    expect(await answerSaveContact(document, PARAMS, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED' } });
  });

  it('o type_draft (takeOpenMark) não consome a abertura pelo número', async () => {
    mount();
    opened();
    expect(takeOpenMark()).toMatchObject({ origin: { kind: 'number', number: NUMBER } });
    expect(await answerSaveContact(document, PARAMS, fakePace())).toMatchObject({ saved: true });
  });

  it('cabeçalho que não é a conversa do envio, nenhuma conversa, painel já aberto: nada é tocado', async () => {
    mount({ header: 'Outra Conversa Inventada' });
    opened({ chat: 'Outra Conversa Inventada' });
    let r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_NOT_AUTHORIZED', message: SAVE_MSG.headerMismatch } });
    expect(recorded).toEqual([]);
    mount({ header: null });
    opened();
    r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
    expect(recorded).toEqual([]);
    mount();
    document.querySelector('[data-zap-slot="drawer"]')!.innerHTML = formDrawerHtml();
    opened();
    r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED', message: SAVE_MSG.alreadyOpen } });
    expect(recorded).toEqual([]);
  });

  it('salvar não confirmado: o formulário não fecha, ou fecha sem o cabeçalho mudar: CONTACT_SAVE_UNCONFIRMED, nada mais clicado', async () => {
    mount({ onSave: 'noop' });
    opened();
    let r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
    expect((r as { error: { message: string } }).error.message).toBe(SAVE_MSG.unconfirmedForm((SAVE_CONTACT_CONFIRM_MS / 1000).toFixed(1)));
    expect(clicked().filter((c) => c === 'save')).toHaveLength(1);
    expect(clicked().at(-1)).toBe('save');
    noKeys();
    expectCleanMessage(r);
    mount({ onSave: 'closesOnly' });
    opened();
    r = await answerSaveContact(document, PARAMS, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
    expect(clicked().at(-1)).toBe('save');
    expectCleanMessage(r);
  });

  it('o cabeçalho já mostrava o nome antes de salvar: não dá para confirmar (CONTACT_SAVE_UNCONFIRMED)', async () => {
    mount({ header: CONTACT_NAME });
    opened({ chat: CONTACT_NAME });
    const r = await answerSaveContact(document, { ...PARAMS, chat: CONTACT_NAME }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED', message: SAVE_MSG.unconfirmedSame } });
  });

  it('params inválidos: BAD_REQUEST sem tocar em nada nem consumir a abertura', async () => {
    mount();
    opened();
    const bad: unknown[] = [
      undefined, {}, { chat: HEADER, number: NUMBER }, { ...PARAMS, number: '+44 7700 900123' }, { ...PARAMS, name: '@fulano' },
      { ...PARAMS, name: '+44 7700 900123' }, { ...PARAMS, name: ' Fulano' }, { ...PARAMS, extra: 1 }, { ...PARAMS, ticket: 'x' }, { ...PARAMS, chat: '' },
    ];
    for (const p of bad) {
      const r = await answerSaveContact(document, p, fakePace());
      expect(r, JSON.stringify(p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expectCleanMessage(r);
    }
    expect(recorded).toEqual([]);
    expect(await answerSaveContact(document, PARAMS, fakePace())).toMatchObject({ saved: true });
  });

  it('uma operação por aba: outra chamada durante o save_contact dá BUSY', async () => {
    mount();
    opened();
    const first = answerSaveContact(document, PARAMS, fakePace());
    expect(await answerSaveContact(document, PARAMS, fakePace())).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(await first).toMatchObject({ saved: true });
  });
});

// ---------------------------------------------------------------------------------------------
// Mudanças no meio, prazo e exceções (a página de verdade, com ganchos)
// ---------------------------------------------------------------------------------------------

describe('saveContact: releitura antes do clique, prazo e exceções', () => {
  const opts = (o: Partial<SaveContactOptions> = {}): SaveContactOptions => ({
    ...PARAMS, opening: { chat: HEADER, number: NUMBER, at: 0 }, ...o,
  });
  /** A página de verdade com um gancho em cada leitura do formulário (n: a leitura de número n, contando de 1). */
  const hooked = (onRead: (n: number) => void, extra: Partial<SaveContactPage<Element>> = {}): { page: SaveContactPage<Element>; reads: () => number } => {
    const page = domSaveContactPage(document);
    let n = 0;
    return {
      page: { ...page, readForm: () => { n++; onRead(n); return page.readForm(); }, ...extra },
      reads: () => n,
    };
  };

  it('quantas leituras um sucesso faz (a última é a releitura logo antes do clique)', async () => {
    mount();
    const h = hooked(() => {});
    expect(await saveContact(h.page, fakePace(), opts())).toMatchObject({ saved: true });
    expect(h.reads()).toBeGreaterThan(3);
  });

  it('o formulário muda logo antes do clique (valor, botão redesenhado, aviso): CONTACT_FORM_UNEXPECTED, salvar nunca clicado', async () => {
    mount();
    const probe = hooked(() => {});
    await saveContact(probe.page, fakePace(), opts());
    const lastRead = probe.reads();
    const mutations: (() => void)[] = [
      () => { (document.querySelector('[data-zap-field="phone"]') as HTMLInputElement).value += '1'; },
      () => { document.querySelector('[data-zap-field="save"]')!.replaceWith(document.querySelector('[data-zap-field="save"]')!.cloneNode(true)); },
      () => { document.querySelector('[data-zap-field="sync"]')!.setAttribute('aria-checked', 'false'); },
      () => { document.querySelector('[data-zap-field="save"]')!.setAttribute('disabled', ''); },
      () => { document.querySelector('[data-testid="new-contact-drawer"]')!.insertAdjacentHTML('beforeend', '<div role="alert">' + EXISTS_TEXT + '</div>'); },
    ];
    for (const mutate of mutations) {
      mount();
      const h = hooked((n) => { if (n === lastRead) mutate(); });
      const r = await saveContact(h.page, fakePace(), opts());
      expect(r).toMatchObject({ ok: false });
      expect(PRE_CLICK_CODES).toContain((r as { error: { code: string } }).error.code);
      expect(clicked()).not.toContain('save');
      expect(formOpen()).toBe(false);
      expect(drawerOpen()).toBe(false);
      expectCleanMessage(r);
    }
  });

  it('a conversa aberta muda durante o preenchimento: CHAT_MISMATCH, salvar nunca clicado', async () => {
    mount();
    const probe = hooked(() => {});
    await saveContact(probe.page, fakePace(), opts());
    const lastRead = probe.reads();
    mount();
    const h = hooked((n) => {
      if (n === lastRead) document.querySelector('[data-zap-slot="main"]')!.innerHTML = conversationHtml('Outra Conversa Inventada');
    });
    const r = await saveContact(h.page, fakePace(), opts());
    expectSafeFailure(r, 'CHAT_MISMATCH');
  });

  it('o formulário não para de mudar: CONTACT_FORM_UNEXPECTED', async () => {
    mount();
    let flip = false;
    const h = hooked((n) => {
      if (n < 3) return;
      flip = !flip;
      document.querySelector('[data-zap-field="sync"]')?.setAttribute('aria-checked', flip ? 'false' : 'true');
    });
    const r = await saveContact(h.page, fakePace(), opts());
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect((r as { error: { message: string } }).error.message).toBe(SAVE_MSG.unstable);
  });

  it('prazo: sem tempo para digitar ou para confirmar depois do clique, o salvar não é clicado', async () => {
    for (const deadlineMs of [3_000, 9_000, 12_000, SAVE_CONTACT_CONFIRM_MS + 3_000]) {
      mount();
      const r = await saveContact(domSaveContactPage(document), fakePace(), opts({ deadlineMs }));
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    }
    // Com o prazo padrão, um nome longo ainda cabe (o resto vai sem pausas, um caractere por vez).
    mount();
    const long = 'Clínica Exemplo de Odontologia e Ortodontia Avançada da Cidade Exemplo Fulano de Tal';
    const r = await saveContact(domSaveContactPage(document), fakePace(), opts({ name: long }));
    expect(r).toMatchObject({ saved: true, name: long });
    expect(typed.filter((t) => t.field === 'first')).toHaveLength(Array.from(long).length);
    expect(SAVE_CONTACT_DEADLINE_MS).toBeGreaterThanOrEqual(25_000);
  });

  it('uma exceção antes do clique vira CONTACT_FORM_UNEXPECTED (tudo fechado); depois do clique, CONTACT_SAVE_UNCONFIRMED', async () => {
    mount();
    const before = hooked((n) => {
      if (n === 2) throw new Error('falha inventada');
    });
    let r = await saveContact(before.page, fakePace(), opts());
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    mount();
    const page = domSaveContactPage(document);
    r = await saveContact({ ...page, waitOpen: async () => { throw new Error('falha inventada'); } }, fakePace(), opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED', message: SAVE_MSG.unconfirmed } });
    expect(clicked().filter((c) => c === 'save')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte
// ---------------------------------------------------------------------------------------------

describe('código-fonte do savecontact.ts', () => {
  const code = saveSource;
  it('nunca usa tecla, Enter, submit, clique de DOM, eventos, log nem partes internas do WhatsApp; só o insertText', () => {
    expect(code).not.toMatch(/['"`](?:Numpad)?Enter['"`]/);
    expect(code).not.toMatch(/(keyCode|which|charCode)\s*:\s*13\b/);
    expect(code).not.toMatch(/insertParagraph|insertLineBreak|keypress|keydown|keyup|pressEnter/);
    expect(code).not.toMatch(/submit|requestSubmit/i);
    expect(code).not.toMatch(/\.click\(\)/);
    expect(code).not.toMatch(/dispatchEvent\(|new \w*Event\(/);
    expect(code).not.toMatch(/__lexical|window\.Store|webpack|wa-js/i);
    expect(code).not.toMatch(/console\./);
    const exec = code.match(/execCommand\([^)]*\)/g) ?? [];
    expect(exec).toEqual(["execCommand('insertText', false, s)"]);
  });

  it('nunca clica no interruptor nem no país; os seletores vêm só do selectors.ts', () => {
    expect(code).not.toMatch(/click\([^)]*(sync|switch|country)/i);
    expect(code).not.toMatch(/data-testid|querySelector\(/);
  });
});
