// @vitest-environment jsdom
// Sessões 4.4 e 4.9: save_contact (savecontact.ts) contra a fixture do formulário "Novo contato" (newcontact-2026-12, na forma da
// sonda ao vivo de 2026-12-22 e do que o coordenador leu na tela) e o painel "Nova conversa" com o número digitado
// (newchat-number-live-2026-12, da mesma sonda). Números só das faixas de ficção; nomes inventados.
import { SAVE_CONTACT_CONFIRM_MS, SAVE_CONTACT_DEADLINE_MS, SYNC_CONTACT_WITH_PHONE_DEFAULT } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearOpenMark, noteOpenMark, takeNumberOpening, takeOpenMark } from '../src/baseline';
import { cleanText } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import {
  NEW_CONTACT_CLOSE_OVERRUN_MS, NEW_CONTACT_PANEL_CONFIRM_MS, NUMBER_OPENING_MAX_AGE_MS, SAVE_MSG, answerSaveContact, confirmSavedInPanel, countryCodes,
  domSaveContactPage, fieldDigits, judgeForm, nationalPart, noteKind, readFormAt, saveContact,
} from '../src/savecontact';
import type { ContactItem } from '../src/contact';
import type { FormSnapshot, SaveContactOptions, SaveContactPage } from '../src/savecontact';
import {
  NEW_CONTACT_DISCARD_LABELS, NEW_CONTACT_DISCARD_TEXTS, NEW_CONTACT_NEVER_CLICK_LABELS, NEW_CONTACT_SAVE_LABELS, NEW_CONTACT_SELECTORS, queryFirst,
  readComposerText, selectorList,
} from '../src/selectors';
import type { SelectorEntry } from '../src/selectors';
import saveSource from '../src/savecontact.ts?raw';
import { conversationHtml, newChatPageHtml } from './fixtures/newchat-2026-12';
import { LIVE_NOT_IN_CONTACTS, LIVE_SCENARIOS, LIVE_SHOWN, liveDrawerHtml, liveResultsAreaHtml } from './fixtures/newchat-number-live-2026-12';
import type { LiveSpec } from './fixtures/newchat-number-live-2026-12';
import {
  CONTACT_NAME, CONTACT_NAME_ACCENTS, DISCARD_TEXT, EXISTS_TEXT, INFO_TEXT, INVALID_TEXT, NATIONAL, NATIONAL_SHOWN, NOT_ON_WA_TEXT, NUMBER,
  NUMBER_HEADER, US_NATIONAL, US_NUMBER, USERNAME_TEXT, discardDialogHtml, formDrawerHtml, lexicalHtml, saveButtonHtml,
} from './fixtures/newcontact-2026-12';
import type { FormSpec, SaveSpec } from './fixtures/newcontact-2026-12';

/** O cabeçalho da conversa com o número, como a página o lê (sem as marcas de direção). */
const HEADER = cleanText(NUMBER_HEADER);
/** Os únicos códigos que podem sair antes do clique em salvar (o fluxo os trata como "nada salvo"). */
const PRE_CLICK_CODES = [
  'CONTACT_FORM_UNEXPECTED', 'CONTACT_EXISTS', 'CONTACT_SAVE_NOT_AUTHORIZED', 'CHAT_MISMATCH', 'CHAT_NOT_OPEN', 'TAB_HIDDEN', 'BUSY', 'BAD_REQUEST',
];
/** Textos que nunca podem aparecer numa mensagem de erro (o nome, o número, o texto da tela). */
const SCREEN_TEXTS = [
  'Fulano', 'Dentista', 'Consultório', 'Cidade Exemplo', '7700', '900123', '2025550123', 'já está nos seus', 'já está no WhatsApp', 'Empresa',
  'Reino Unido', 'nome de usuário', 'Descrição inventada', 'inventado', 'descartar as mudanças',
];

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

const messageOf = (r: unknown): string => (r as { error: { message: string } }).error.message;

function expectCleanMessage(r: unknown): void {
  const message = messageOf(r);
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
  if (t.closest('[data-testid="new-chat-add-contact-btn"]')) return 'adicionar';
  const field = t.closest('[data-zap-field]')?.getAttribute('data-zap-field');
  if (field) return field;
  if (t.closest('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')) return 'voltar';
  if (t.closest('[data-testid="new-chat-drawer"] input')) return 'pesquisa';
  if (t.closest('[data-testid="cell-frame-container"]')) return 'linha';
  return 'outro';
};

interface MountOptions {
  form?: FormSpec;
  /** Os resultados da pesquisa do número (padrão: a forma da sonda, o cabeçalho solto e a linha com o número). */
  results?: readonly LiveSpec[];
  /** Título do cabeçalho da conversa aberta (padrão: o número); null: nenhuma conversa. */
  header?: string | null;
  /** false: o clique em "Adicionar aos contatos" não abre nada. */
  formOpens?: boolean;
  /**
   * O que o clique em salvar faz: salva, fecha o formulário e o painel fica aberto (padrão), salva e fecha tudo, nada, ou fecha sem
   * mudar o cabeçalho.
   */
  onSave?: 'saves' | 'savesAll' | 'noop' | 'closesOnly';
  /** O "Fechar" do formulário: fecha (padrão; com um nome digitado, abre o diálogo de descartar) ou não faz nada. */
  fechar?: 'closes' | 'none';
  /**
   * O diálogo que o "Fechar" abre com um nome digitado: o conhecido, cujo "Descartar" fecha o formulário (padrão); um desconhecido
   * (outro texto); com dois "Descartar"; ou um "Descartar" que não fecha nada.
   */
  discard?: 'known' | 'unknown' | 'two' | 'stuck';
  /** O botão de salvar que aparece quando o nome ganha texto (padrão 'ok'; 'none': nenhum). */
  save?: SaveSpec | 'none';
  /** Onde ele aparece: no formulário (padrão) ou na coluna da direita, fora do formulário. */
  saveWhere?: 'form' | 'drawer';
  /**
   * O interruptor: o React redesenha o aria-checked depois do change (padrão), o clique não muda nada (stuck), ou o aria-checked
   * nunca acompanha (noAria: as duas marcas discordam).
   */
  switchMode?: 'react' | 'stuck' | 'noAria';
  /** Muda o que o editor do nome guarda a cada caractere (o WhatsApp perdendo caracteres). */
  transform?: (field: string, value: string, ch: string) => string;
  /** Depois de cada caractere no editor (para mexer em outro campo). */
  onType?: (field: string, value: string) => void;
  /** O campo recusa o texto (execCommand false). */
  reject?: string;
  /**
   * Sessão 4.9: com onSave 'closesOnly' (o cabeçalho não muda, como numa conta comercial), o que o painel "Nova conversa", que fica
   * aberto, passa a mostrar depois do salvar (os resultados), e o texto da pesquisa dele (padrão: o mesmo).
   */
  afterSave?: readonly LiveSpec[];
  afterSaveQuery?: string;
  /** Sessão 4.9: o delete não apaga esse campo (o WhatsApp recusando). */
  clearFails?: string;
  /** Sessão 4.9: o botão de salvar continua lá depois de apagar o nome e o sobrenome preenchidos. */
  saveStaysAfterClear?: boolean;
}

const slot = (name: string): Element => document.querySelector('[data-zap-slot="' + name + '"]')!;
const editorText = (field: string): string | null => {
  const el = document.querySelector('[data-zap-field="' + field + '"]');
  return el ? readComposerText(el) : null;
};

/**
 * O WhatsApp falso: o botão abre o painel com o número já nos resultados, o "Adicionar aos contatos" abre o formulário na coluna da
 * direita (o painel fica), o nome digitado faz aparecer o botão de salvar, o salvar fecha o formulário e muda o cabeçalho, o "Fechar"
 * fecha o formulário (com um nome digitado, abre o diálogo de descartar), o Voltar fecha o painel.
 */
function mount(o: MountOptions = {}): void {
  for (const c of cleanup) c();
  cleanup = [];
  const header = o.header === undefined ? NUMBER_HEADER : o.header;
  document.body.innerHTML = newChatPageHtml({ conversation: header === null ? null : conversationHtml(header) });
  document.querySelector('[data-testid="wa-web-main-screen"] > div')!.insertAdjacentHTML('beforeend', '<div data-zap-slot="right"></div>');
  document.querySelector('#app')!.insertAdjacentHTML('beforeend', '<div data-zap-slot="dialog"></div>');
  execCalls = [];
  typed = [];
  setExecCommand((c, _u, v) => {
    execCalls.push(c);
    const el = document.activeElement as HTMLElement | null;
    const field = el ? describeTarget(el) : 'outro';
    typed.push({ field, s: v ?? '' });
    // Sessão 4.9: o delete (selecionar tudo + apagar) esvazia o editor com o foco, a não ser que clearFails seja esse campo; sem nome
    // nem sobrenome, o WhatsApp tira o botão de salvar (a não ser com saveStaysAfterClear).
    if (c === 'delete' && el && el.getAttribute('contenteditable') === 'true') {
      if (field === o.clearFails) return true;
      el.innerHTML = lexicalHtml('');
      if (!o.saveStaysAfterClear && (editorText('first') ?? '') === '' && (editorText('last') ?? '') === '') {
        document.querySelectorAll('[data-testid="save-contact-btn"]').forEach((b) => b.remove());
      }
      return true;
    }
    if (c !== 'insertText' || !el || field === o.reject) return false;
    if (el.localName === 'input') {
      (el as HTMLInputElement).value += v ?? '';
      return true;
    }
    if (el.getAttribute('contenteditable') === 'true') {
      const cur = readComposerText(el);
      const next = o.transform ? o.transform(field, cur, v ?? '') : cur + (v ?? '');
      el.innerHTML = lexicalHtml(next);
      // O WhatsApp monta o botão de salvar quando o nome ganha texto.
      const save = o.save ?? 'ok';
      if (field === 'first' && next !== '' && save !== 'none' && document.querySelector('[data-testid="save-contact-btn"]') === null) {
        const where = o.saveWhere === 'drawer'
          ? document.querySelector('[data-testid="drawer-right"] > span')
          : document.querySelector('[data-testid="save-contact-drawer"]');
        where?.insertAdjacentHTML('beforeend', saveButtonHtml(save));
      }
      o.onType?.(field, next);
      return true;
    }
    return false;
  });
  const onClick = (e: Event): void => {
    const where = describeTarget(e.target);
    if (where === 'botão') slot('drawer').innerHTML = liveDrawerHtml({ results: o.results ?? LIVE_SCENARIOS.profile });
    else if (where === 'adicionar') {
      if (o.formOpens !== false) slot('right').innerHTML = formDrawerHtml(o.form ?? {});
    } else if (where === 'fechar') {
      if ((o.fechar ?? 'closes') === 'none') return;
      if ((editorText('first') ?? '') === '') slot('right').innerHTML = '';
      else {
        const d = o.discard ?? 'known';
        slot('dialog').innerHTML = discardDialogHtml(d === 'unknown' ? { text: 'Diálogo inventado?' } : d === 'two' ? { discards: 2 } : {});
      }
    } else if (where === 'descartar') {
      if ((o.discard ?? 'known') === 'stuck') return;
      slot('dialog').innerHTML = '';
      slot('right').innerHTML = '';
    } else if (where === 'cancelar') slot('dialog').innerHTML = '';
    else if (where === 'voltar') slot('drawer').innerHTML = '';
    else if (where === 'save') {
      const name = editorText('first') ?? '';
      const mode = o.onSave ?? 'saves';
      if (mode === 'noop') return;
      slot('right').innerHTML = '';
      if (mode === 'savesAll') slot('drawer').innerHTML = '';
      if (mode !== 'closesOnly') slot('main').innerHTML = conversationHtml(name);
      if (o.afterSave) renderPanel(o.afterSave);
      if (o.afterSaveQuery !== undefined) (document.querySelector('[data-testid="new-chat-drawer"] input') as HTMLInputElement).value = o.afterSaveQuery;
    }
  };
  // O React do interruptor: o change do checkbox redesenha o aria-checked (ou não, ou o clique não pega).
  const onSwitchClick = (e: Event): void => {
    if (o.switchMode === 'stuck' && describeTarget(e.target) === 'sync') e.preventDefault();
  };
  const onChange = (e: Event): void => {
    const t = e.target as HTMLInputElement;
    if (describeTarget(t) === 'sync' && (o.switchMode ?? 'react') === 'react') t.setAttribute('aria-checked', String(t.checked));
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
  document.addEventListener('click', onSwitchClick, true);
  document.addEventListener('change', onChange);
  cleanup.push(() => document.removeEventListener('click', onClick));
  cleanup.push(() => document.removeEventListener('click', onSwitchClick, true));
  cleanup.push(() => document.removeEventListener('change', onChange));
}

const clicked = (): string[] => recorded.filter((r) => r.type === 'click').map((r) => r.target);
/** Sessão 4.9: os resultados do painel "Nova conversa" aberto passam a ser specs (a pesquisa fica como está). */
const renderPanel = (specs: readonly LiveSpec[]): void => {
  document.querySelector('[data-testid="new_chat_contact_picker_contents"]')!.lastElementChild!.innerHTML = liveResultsAreaHtml(specs);
};
const typedInto = (field: string): string => typed.filter((t) => t.field === field).map((t) => t.s).join('');
const drawerOpen = (): boolean => document.querySelector('[data-testid="new-chat-drawer"]') !== null;
const dialogOpen = (): boolean => document.querySelector('[role="alertdialog"]') !== null;
const formOpen = (): boolean => document.querySelector('[data-testid="save-contact-drawer"]') !== null || document.querySelector('[data-zap-field="first"]') !== null;
const headerShown = (): string | null => document.querySelector('[data-testid="conversation-info-header-chat-title"]')?.getAttribute('title') ?? null;
const switchEl = (): HTMLInputElement | null => document.querySelector('[data-zap-field="sync"]');

/**
 * Nenhuma tecla, nenhum envio de formulário, só insertText um grafema por vez, só na pesquisa e no nome; nunca clica no país, no
 * telefone, no sobrenome, no "Remover", no "Adicionar nome de usuário", no "Cancelar", nem na linha do número; o único change é o
 * do interruptor.
 */
function noKeys(): void {
  expect(recorded.filter((r) => r.type !== 'click' && !(r.type === 'change' && r.target === 'sync'))).toEqual([]);
  expect(execCalls.every((c) => c === 'insertText')).toBe(true);
  expect(typed.every((t) => Array.from(t.s).length === 1 && !/[\r\n\t]/.test(t.s))).toBe(true);
  expect(typed.every((t) => t.field === 'pesquisa' || t.field === 'first')).toBe(true);
  expect(clicked().filter((c) => ['país', 'phone', 'last', 'remover', 'username', 'cancelar', 'linha', 'lista', 'outro'].includes(c))).toEqual([]);
}

/** A abertura pelo open_number (o que o answerOpenNumber anota no sucesso). */
function opened(o: { chat?: string; number?: string; at?: number } = {}): void {
  noteOpenMark({ chat: o.chat ?? HEADER, lastId: null, at: o.at ?? 0, origin: { kind: 'number', number: o.number ?? NUMBER } });
}

const PARAMS = { chat: HEADER, number: NUMBER, name: CONTACT_NAME, sync: SYNC_CONTACT_WITH_PHONE_DEFAULT };

/**
 * Falha antes do clique em salvar: código da lista, salvar nunca clicado, formulário, diálogo e painel fechados, nenhuma tecla,
 * mensagem limpa.
 */
function expectSafeFailure(r: unknown, code: string): void {
  expect(r).toMatchObject({ ok: false, error: { code } });
  expect(PRE_CLICK_CODES).toContain(code);
  expect(clicked()).not.toContain('save');
  expect(formOpen()).toBe(false);
  expect(drawerOpen()).toBe(false);
  expect(dialogOpen()).toBe(false);
  noKeys();
  expectCleanMessage(r);
}

async function run(o: MountOptions = {}, params: Record<string, unknown> = {}): Promise<unknown> {
  mount(o);
  opened();
  return answerSaveContact(document, { ...PARAMS, ...params }, fakePace());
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

describe('countryCodes, nationalPart, fieldDigits e noteKind', () => {
  it('o código do país: só um, com ou sem espaço depois do +; marcas de direção não atrapalham', () => {
    expect(countryCodes('GB +44')).toEqual(['44']);
    expect(countryCodes('País: Reino Unido +44')).toEqual(['44']);
    expect(countryCodes('\u{202a}+ 1\u{202c}')).toEqual(['1']);
    expect(countryCodes('Reino Unido')).toEqual([]);
    expect(countryCodes('+44 +1')).toEqual(['44', '1']);
    expect(countryCodes('+12345')).toEqual([]);
  });

  it('a parte nacional: o número começa com +CC e sobram pelo menos 4 dígitos', () => {
    expect(nationalPart(NUMBER, '44')).toBe(NATIONAL);
    expect(nationalPart(US_NUMBER, '1')).toBe(US_NATIONAL);
    expect(nationalPart(NUMBER, '55')).toBeNull();
    expect(nationalPart(NUMBER, '447')).toBe('700900123');
    expect(nationalPart('+4412', '44')).toBeNull();
    expect(nationalPart(NUMBER, '')).toBeNull();
  });

  it('os dígitos do telefone: formatado vale; + ou letras não', () => {
    expect(fieldDigits(NATIONAL_SHOWN)).toBe(NATIONAL);
    expect(fieldDigits('(202) 555-0123')).toBe(US_NATIONAL);
    expect(fieldDigits('\u{202a}7700\u{a0}900123\u{202c}')).toBe(NATIONAL);
    expect(fieldDigits('+44 7700 900123')).toBeNull();
    expect(fieldDigits('7700a900123')).toBeNull();
    expect(fieldDigits('')).toBeNull();
  });

  it('noteKind: o aviso informativo só inteiro; os de erro como trechos; o resto é desconhecido', () => {
    expect(noteKind('')).toBe('empty');
    expect(noteKind(INFO_TEXT)).toBe('info');
    expect(noteKind('Este número de telefone já está no WhatsApp.')).toBe('info');
    expect(noteKind('  ESSE NUMERO DE TELEFONE JA ESTA NO WHATSAPP.  ')).toBe('info');
    expect(noteKind('This phone number is on WhatsApp.')).toBe('info');
    expect(noteKind(INFO_TEXT + ' Mais um texto inventado')).toBe('unknown');
    expect(noteKind('Esse número de telefone já está no WhatsApp')).toBe('unknown');
    expect(noteKind(EXISTS_TEXT)).toBe('exists');
    expect(noteKind('This phone number is already in your contacts.')).toBe('exists');
    expect(noteKind(NOT_ON_WA_TEXT)).toBe('notOnWhatsApp');
    expect(noteKind(INVALID_TEXT)).toBe('invalid');
    expect(noteKind('Aviso inventado')).toBe('unknown');
  });

  it('os rótulos do salvar, do diálogo de descartar e os botões que nunca são clicados', () => {
    expect([...NEW_CONTACT_SAVE_LABELS]).toEqual(['Salvar contato', 'Save contact']);
    expect(NEW_CONTACT_NEVER_CLICK_LABELS.has(USERNAME_TEXT)).toBe(true);
    expect(NEW_CONTACT_DISCARD_TEXTS).toContain(DISCARD_TEXT);
    expect(NEW_CONTACT_DISCARD_LABELS.has('Descartar')).toBe(true);
    expect(NEW_CONTACT_DISCARD_LABELS.has('Cancelar')).toBe(false);
  });
});


describe('confirmSavedInPanel (sessão 4.9, a segunda confirmação do salvar)', () => {
  const row = (title: string | null, o: { self?: boolean; loose?: boolean } = {}): ContactItem<string> =>
    ({ kind: 'row', el: 'r', title, self: o.self ?? false, subtitle: null, ...(o.loose ? { loose: true } : {}) });
  const res = (items: ContactItem<string>[], o: { complete?: boolean; pending?: boolean } = {}) =>
    ({ items, complete: o.complete ?? true, ...(o.pending ? { pending: true } : {}) });
  const ok = (items: ContactItem<string>[], search: string | null = NUMBER, o: { complete?: boolean; pending?: boolean } = {}) =>
    confirmSavedInPanel(res(items, o), search, NUMBER, CONTACT_NAME);

  it('exatamente uma linha na seção de contatos com o nome salvo, a pesquisa igual ao número, nada solto: devolve o título', () => {
    expect(ok([row(CONTACT_NAME)])).toBe(CONTACT_NAME);
    expect(ok([row(CONTACT_NAME + '\u{fe0f}')])).toBe(CONTACT_NAME + '\u{fe0f}');
    expect(ok([{ kind: 'header', text: 'Contatos' }, row(CONTACT_NAME)])).toBe(CONTACT_NAME);
    expect(ok([row('Fulana Teste', { self: true }), row(CONTACT_NAME)])).toBe(CONTACT_NAME);
  });

  it('qualquer outra coisa: null', () => {
    expect(confirmSavedInPanel(null, NUMBER, NUMBER, CONTACT_NAME)).toBeNull();
    expect(ok([row(CONTACT_NAME)], '+44')).toBeNull();
    expect(ok([row(CONTACT_NAME)], null)).toBeNull();
    expect(ok([row(CONTACT_NAME)], NUMBER, { complete: false })).toBeNull();
    expect(ok([row(CONTACT_NAME)], NUMBER, { pending: true })).toBeNull();
    expect(ok([])).toBeNull();
    expect(ok([row(CONTACT_NAME), row(CONTACT_NAME)])).toBeNull();
    expect(ok([row(CONTACT_NAME), row('Outra Pessoa Inventada')])).toBeNull();
    expect(ok([row(CONTACT_NAME.toUpperCase())])).toBeNull();
    expect(ok([row(null)])).toBeNull();
    expect(ok([{ kind: 'header', text: 'Grupos' }, row(CONTACT_NAME)])).toBeNull();
    expect(ok([row(CONTACT_NAME), { kind: 'header', text: 'Não está na sua lista de contatos', loose: true }])).toBeNull();
    expect(ok([row(CONTACT_NAME), row(LIVE_SHOWN, { loose: true })])).toBeNull();
    expect(ok([row(CONTACT_NAME, { loose: true })])).toBeNull();
  });
});

describe('judgeForm e readFormAt (fixture da sonda)', () => {
  /** O formulário (com o botão de salvar já montado, como depois de digitar, se save for dado). */
  const read = (spec: FormSpec = {}, save?: SaveSpec): FormSnapshot<Element> => {
    document.body.innerHTML = formDrawerHtml(spec);
    const form = document.querySelector('[data-testid="save-contact-drawer"]') ?? document.querySelector('[data-testid="drawer-right"] > span > div > div')!;
    if (save !== undefined) form.insertAdjacentHTML('beforeend', saveButtonHtml(save));
    return readFormAt(form);
  };

  it('o formulário da sonda: um campo de cada, o telefone preenchido, o país com o mesmo código no texto e no rótulo, um interruptor, nenhum salvar', () => {
    const snap = read();
    expect(snap).toMatchObject({ note: 'info', alerts: 0, save: [] });
    expect(snap.editable).toHaveLength(3);
    expect(snap.firstName.map((f) => f.value)).toEqual(['']);
    expect(snap.lastName.map((f) => f.value)).toEqual(['']);
    expect(snap.phone.map((f) => f.value)).toEqual([NATIONAL_SHOWN]);
    const j = judgeForm(snap, { typed: false });
    expect(j).toMatchObject({ ok: true, form: { cc: '44', sync: { checked: false }, save: null, info: true } });
    // Na fixture (jsdom) o checkbox não tem tamanho: o alvo do clique é o rótulo dele.
    expect(j.ok && (j.form.sync.target as Element).getAttribute('data-zap-field')).toBe('syncLabel');
    // Depois de digitar: exatamente um salvar, com o rótulo.
    const typedSnap = read({ values: { first: 'Ana' } }, 'ok');
    expect(typedSnap.save).toMatchObject([{ disabled: false, labelled: true }]);
    const jt = judgeForm(typedSnap, { typed: true });
    expect(jt.ok && (jt.form.save!.el as Element).getAttribute('data-zap-field')).toBe('save');
  });

  it('cada diferença dá CONTACT_FORM_UNEXPECTED (o aviso de já salvo, CONTACT_EXISTS)', () => {
    const bad: [FormSpec, string][] = [
      [{ first: 'none' }, SAVE_MSG.fields(0, 1, 1)], [{ last: 'none' }, SAVE_MSG.fields(1, 0, 1)], [{ phone: 'none' }, SAVE_MSG.fields(1, 1, 0)],
      [{ twoFirst: true }, SAVE_MSG.fields(2, 1, 1)], [{ extra: 'input' }, SAVE_MSG.extraFields(4)], [{ extra: 'textarea' }, SAVE_MSG.extraFields(4)],
      [{ extra: 'editable' }, SAVE_MSG.extraFields(4)], [{ country: null }, SAVE_MSG.country(0)], [{ twoCountries: true }, SAVE_MSG.country(2)],
      [{ country: 'Reino Unido' }, SAVE_MSG.countryCode(0)], [{ country: '+44 +1' }, SAVE_MSG.countryCode(2)],
      [{ countryLabel: null }, SAVE_MSG.countryLabel(0)], [{ countryLabel: 'País: Reino Unido' }, SAVE_MSG.countryLabel(0)],
      [{ countryLabel: 'País: Brasil +55' }, SAVE_MSG.countryLabel(0)],
      [{ twoSwitches: true }, SAVE_MSG.switches(2)], [{ sync: null }, SAVE_MSG.switches(0)], [{ sync: 'mixed' }, SAVE_MSG.switchUnreadable],
      [{ sync: 'disagree' }, SAVE_MSG.switchUnreadable], [{ saveEarly: true }, SAVE_MSG.saveEarly(1)],
      [{ alert: 'Algum aviso inventado' }, SAVE_MSG.alerts(1)], [{ note: 'Aviso inventado' }, SAVE_MSG.alerts(1)],
      [{ note: NOT_ON_WA_TEXT }, SAVE_MSG.notOnWhatsApp], [{ alert: NOT_ON_WA_TEXT }, SAVE_MSG.notOnWhatsApp],
      [{ note: INVALID_TEXT }, SAVE_MSG.invalid], [{ phoneInvalid: true }, SAVE_MSG.invalid],
    ];
    for (const [spec, message] of bad) {
      expect(judgeForm(read(spec), { typed: false }), JSON.stringify(spec)).toEqual({ ok: false, code: 'CONTACT_FORM_UNEXPECTED', message });
    }
    for (const spec of [{ note: EXISTS_TEXT }, { alert: EXISTS_TEXT }, { note: 'This phone number is already in your contacts.' }] as FormSpec[]) {
      expect(judgeForm(read(spec), { typed: false }), JSON.stringify(spec)).toEqual({ ok: false, code: 'CONTACT_EXISTS', message: SAVE_MSG.exists });
    }
    // Depois de digitar: nenhum salvar, dois, ou um sem o rótulo esperado (ou com o de um botão que nunca se clica).
    const typedBad: [SaveSpec | undefined, string][] = [
      [undefined, SAVE_MSG.saveButtons(0)], ['two', SAVE_MSG.saveButtons(2)], ['unlabelled', SAVE_MSG.saveLabel], ['never', SAVE_MSG.saveLabel],
    ];
    for (const [save, message] of typedBad) {
      expect(judgeForm(read({}, save), { typed: true }), String(save)).toEqual({ ok: false, code: 'CONTACT_FORM_UNEXPECTED', message });
    }
  });

  it('o salvar fora do formulário, na coluna da direita dele, conta; um no formulário e outro na coluna, são dois', () => {
    document.body.innerHTML = formDrawerHtml();
    const form = document.querySelector('[data-testid="save-contact-drawer"]')!;
    document.querySelector('[data-testid="drawer-right"] > span')!.insertAdjacentHTML('beforeend', saveButtonHtml());
    expect(readFormAt(form).save).toHaveLength(1);
    form.insertAdjacentHTML('beforeend', saveButtonHtml());
    expect(readFormAt(form).save).toHaveLength(2);
    // Fora da coluna da direita (no documento), não conta.
    document.body.innerHTML = formDrawerHtml() + saveButtonHtml();
    expect(readFormAt(document.querySelector('[data-testid="save-contact-drawer"]')!).save).toHaveLength(0);
  });

  it('variações que passam: campo desabilitado a mais, sem testid nos editores, em inglês, sem a linha de baixo ou vazia', () => {
    for (const spec of [
      { extra: 'disabled' }, { first: 'aria', last: 'aria', phone: 'aria' }, { first: 'en', last: 'en' }, { note: null }, { note: '' },
      { sync: 'on' }, { alert: INFO_TEXT },
    ] as FormSpec[]) {
      expect(judgeForm(read(spec), { typed: false }), JSON.stringify(spec)).toMatchObject({ ok: true });
    }
    expect(read({ note: '' })).toMatchObject({ note: 'empty' });
    expect(judgeForm(read({ sync: 'on' }), { typed: false })).toMatchObject({ ok: true, form: { sync: { checked: true } } });
    expect(judgeForm(read({}, 'disabled'), { typed: true })).toMatchObject({ ok: true, form: { save: { disabled: true } } });
    expect(judgeForm(read({}, 'en'), { typed: true })).toMatchObject({ ok: true });
    expect(judgeForm(read({ values: { first: 'Ana' } }), { typed: false })).toMatchObject({ ok: true, form: { first: { value: 'Ana' } } });
  });

  it('o nome digitado (dado do usuário) e o diálogo de descartar nunca viram aviso: só a linha de baixo do telefone e os avisos são lidos', () => {
    for (const name of [EXISTS_TEXT, NOT_ON_WA_TEXT, 'Aviso inventado', INFO_TEXT]) {
      expect(read({ values: { first: name, last: name } }), name).toMatchObject({ note: 'info', alerts: 0 });
    }
    // Um diálogo (role=alertdialog, com aria-live) dentro do formulário, até com o texto de já salvo: não é aviso.
    document.body.innerHTML = formDrawerHtml();
    const form = document.querySelector('[data-testid="save-contact-drawer"]')!;
    form.insertAdjacentHTML('beforeend', discardDialogHtml().replace('role="alertdialog"', 'role="alertdialog" aria-live="assertive"'));
    form.insertAdjacentHTML('beforeend', discardDialogHtml({ text: EXISTS_TEXT }));
    expect(readFormAt(form)).toMatchObject({ note: 'info', alerts: 0 });
  });

  it('os seletores do formulário (NEW_CONTACT_SELECTORS) acham o que devem na fixture', () => {
    document.body.innerHTML = formDrawerHtml({ alert: 'Aviso inventado' }) + discardDialogHtml();
    const form = queryFirst(document, NEW_CONTACT_SELECTORS.form)!;
    form.insertAdjacentHTML('beforeend', saveButtonHtml());
    const country = queryFirst(form, NEW_CONTACT_SELECTORS.country)!;
    const scopes: [keyof typeof NEW_CONTACT_SELECTORS, ParentNode][] = [
      ['form', document], ['rightDrawer', document], ['discardDialog', document], ['panelHeader', form], ['firstName', form], ['lastName', form],
      ['phone', form], ['editable', form], ['country', form], ['countryLabel', country], ['phoneNote', form], ['syncSwitch', form],
      ['switchLabel', form], ['save', form], ['button', form], ['alert', form], ['back', queryFirst(form, NEW_CONTACT_SELECTORS.panelHeader)!],
    ];
    for (const [key, root] of scopes) expect(queryFirst(root, NEW_CONTACT_SELECTORS[key]), key).not.toBeNull();
    // Toda entrada tem um escopo no teste.
    expect(new Set(scopes.map(([k]) => k))).toEqual(new Set(Object.keys(NEW_CONTACT_SELECTORS)));
    for (const e of Object.values(NEW_CONTACT_SELECTORS) as SelectorEntry[]) {
      for (const s of selectorList(e)) expect(() => document.querySelector(s), s).not.toThrow();
    }
    // O alerta do formulário não casa com o diálogo (role=alertdialog).
    expect(selectorList(NEW_CONTACT_SELECTORS.alert).some((s) => document.querySelector('[role="alertdialog"]')!.matches(s))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// De ponta a ponta com a fixture (jsdom)
// ---------------------------------------------------------------------------------------------

describe('answerSaveContact (fixture de ponta a ponta)', () => {
  it('sucesso: pesquisa o número, clica no "Adicionar aos contatos" (nunca na linha), confere o telefone, digita só o nome, liga o interruptor, salva', async () => {
    const r = await run();
    expect(r).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
    expect(clicked()).toEqual(['botão', 'pesquisa', 'adicionar', 'first', 'syncLabel', 'sync', 'save', 'voltar']);
    expect(typedInto('pesquisa')).toBe(NUMBER);
    expect(typedInto('first')).toBe(CONTACT_NAME);
    noKeys();
    expect(recorded.filter((x) => x.type === 'change')).toEqual([{ type: 'change', target: 'sync' }]);
    expect(formOpen()).toBe(false);
    expect(drawerOpen()).toBe(false);
    expect(headerShown()).toBe(CONTACT_NAME);
    // A abertura pelo open_number foi consumida (uso único).
    expect(takeNumberOpening()).toBeNull();
    expect(SYNC_CONTACT_WITH_PHONE_DEFAULT).toBe(true);
  });

  it('o nome fica só no Nome, o sobrenome vazio, o telefone como veio e o interruptor ligado (no formulário, logo depois do clique em salvar)', async () => {
    const r = await run({ onSave: 'noop' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
    expect(editorText('first')).toBe(CONTACT_NAME);
    expect(editorText('last')).toBe('');
    expect((document.querySelector('[data-zap-field="phone"]') as HTMLInputElement).value).toBe(NATIONAL_SHOWN);
    expect(switchEl()?.checked).toBe(true);
    expect(switchEl()?.getAttribute('aria-checked')).toBe('true');
  });

  it('o salvar montado fora do formulário (na coluna da direita) também vale', async () => {
    expect(await run({ saveWhere: 'drawer' })).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
  });

  it('sync false: o interruptor desligado fica desligado (nunca clicado); ligado, é desligado', async () => {
    let r = await run({}, { sync: false });
    expect(r).toEqual({ saved: true, name: CONTACT_NAME, synced: false });
    expect(clicked()).not.toContain('sync');
    expect(clicked()).not.toContain('syncLabel');
    r = await run({ form: { sync: 'on' } }, { sync: false });
    expect(r).toEqual({ saved: true, name: CONTACT_NAME, synced: false });
    expect(clicked().filter((c) => c === 'syncLabel')).toHaveLength(1);
    // Já ligado e sync true: nada é clicado.
    r = await run({ form: { sync: 'on' } });
    expect(r).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
    expect(clicked()).not.toContain('syncLabel');
    noKeys();
  });

  it('o interruptor com tamanho na tela é clicado ele mesmo (não o rótulo)', async () => {
    mount();
    opened();
    const rect = { x: 10, y: 10, left: 10, top: 10, width: 30, height: 18, right: 40, bottom: 28, toJSON: () => ({}) };
    const proto = HTMLInputElement.prototype;
    const original = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLInputElement) {
      return this.getAttribute('data-zap-field') === 'sync' ? (rect as DOMRect) : original.call(this);
    };
    try {
      expect(await answerSaveContact(document, PARAMS, fakePace())).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
    } finally {
      proto.getBoundingClientRect = original;
    }
    expect(clicked()).toEqual(['botão', 'pesquisa', 'adicionar', 'first', 'sync', 'save', 'voltar']);
  });

  it('o interruptor não muda com o clique: duas tentativas (a segunda no rótulo), nada salvo, fechado pelo Fechar, Descartar e Voltar', async () => {
    const r = await run({ switchMode: 'stuck' });
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(messageOf(r)).toBe(SAVE_MSG.switchStuck);
    expect(clicked().filter((c) => c === 'syncLabel')).toHaveLength(2);
    expect(clicked().slice(-3)).toEqual(['fechar', 'descartar', 'voltar']);
  });

  it('as duas marcas do interruptor discordam depois do clique (aria-checked não acompanha): nada salvo, sem outro clique', async () => {
    const r = await run({ switchMode: 'noAria' });
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(messageOf(r)).toBe(SAVE_MSG.switchUnreadable);
    expect(clicked().filter((c) => c === 'syncLabel')).toHaveLength(1);
  });

  it('sem interruptor, dois, ilegível, ou sem onde clicar (sem tamanho e sem rótulo): nada salvo, qualquer que seja o sync', async () => {
    const cases: [FormSpec, boolean, string][] = [
      [{ sync: null }, true, SAVE_MSG.switches(0)], [{ sync: null }, false, SAVE_MSG.switches(0)],
      [{ twoSwitches: true }, true, SAVE_MSG.switches(2)], [{ twoSwitches: true }, false, SAVE_MSG.switches(2)],
      [{ sync: 'mixed' }, true, SAVE_MSG.switchUnreadable], [{ sync: 'disagree' }, false, SAVE_MSG.switchUnreadable],
      [{ noSwitchLabel: true }, true, SAVE_MSG.switchNoTarget],
    ];
    for (const [form, sync, message] of cases) {
      const r = await run({ form }, { sync });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r), JSON.stringify(form)).toBe(message);
      expect(clicked()).not.toContain('sync');
    }
    // Sem rótulo, mas nada a mudar (sync false, desligado): salva.
    expect(await run({ form: { noSwitchLabel: true } }, { sync: false })).toMatchObject({ saved: true, synced: false });
  });

  it('o telefone preenchido vazio, com outros dígitos, ou inválido: nada digitado, nunca digita no telefone, fechado pelo Fechar (sem diálogo) e Voltar', async () => {
    for (const form of [{ phoneValue: '' }, { phoneValue: '7700 900456' }, { phoneValue: '7700 90012' }, { phoneValue: '+44 7700 900123' }] as FormSpec[]) {
      const r = await run({ form });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r), JSON.stringify(form)).toBe(SAVE_MSG.phone);
      expect(typedInto('first')).toBe('');
      expect(clicked().slice(-2)).toEqual(['fechar', 'voltar']);
    }
    const r = await run({ form: { phoneInvalid: true } });
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(messageOf(r)).toBe(SAVE_MSG.invalid);
  });

  it('país diferente do número, ou texto e rótulo do país discordando: nada digitado, nunca escolhe outro país', async () => {
    for (const country of ['BR +55', 'US +1', 'IE +353']) {
      const r = await run({ form: { country, countryLabel: 'País: Outro ' + country.slice(3) } });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r)).toBe(SAVE_MSG.countryOther);
      expect(typedInto('first')).toBe('');
    }
    for (const form of [{ countryLabel: 'País: Brasil +55' }, { country: 'BR +55' }, { countryLabel: null }] as FormSpec[]) {
      const r = await run({ form });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r), JSON.stringify(form)).toBe(SAVE_MSG.countryLabel(0));
    }
  });

  it('número dos EUA (+1), nome com acentos, campos sem testid (pelo aria-label)', async () => {
    mount({
      form: { country: 'US +1', countryLabel: 'País: Estados Unidos +1', phoneValue: '(202) 555-0123', first: 'aria', last: 'aria', phone: 'aria' },
      results: [{ looseHeading: 'Não está na sua lista de contatos' }, { loose: '+1 202-555-0123' }],
      header: '+1 202-555-0123',
    });
    opened({ chat: '+1 202-555-0123', number: US_NUMBER });
    const r = await answerSaveContact(document, { chat: '+1 202-555-0123', number: US_NUMBER, name: CONTACT_NAME_ACCENTS, sync: true }, fakePace());
    expect(r).toEqual({ saved: true, name: CONTACT_NAME_ACCENTS, synced: true });
    expect(typedInto('first')).toBe(CONTACT_NAME_ACCENTS);
    noKeys();
  });

  it('sessão 4.9 (ao vivo): nome e sobrenome preenchidos pelo WhatsApp (com o botão de salvar já montado) são apagados como pessoa, e o nome é digitado só no Nome', async () => {
    const cases: MountOptions[] = [
      { form: { values: { first: 'Padaria', last: 'Inventada Ltda' }, saveEarly: true } },
      { form: { values: { first: 'Padaria' }, saveEarly: true } },
      { form: { values: { last: 'Inventada' } } },
      { form: { values: { first: 'Padaria', last: 'Inventada Ltda' }, saveEarly: true }, saveStaysAfterClear: true },
    ];
    for (const c of cases) {
      const r = await run(c);
      expect(r, JSON.stringify(c)).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
      expect(typedInto('first'), JSON.stringify(c)).toBe(CONTACT_NAME);
      expect(typed.filter((t) => t.field !== 'pesquisa' && t.field !== 'first' && t.field !== 'last')).toEqual([]);
      expect(typed.filter((t) => t.field === 'last').every((t) => t.s === '')).toBe(true);
      expect(execCalls.filter((x) => x === 'delete').length).toBe((c.form!.values!.first ? 1 : 0) + (c.form!.values!.last ? 1 : 0));
      expect(execCalls.every((x) => x === 'insertText' || x === 'delete')).toBe(true);
      expect(clicked().filter((x) => x === 'save')).toHaveLength(1);
    }
  });

  it('sessão 4.9: o nome preenchido que não sai com o delete, ou dois botões de salvar já montados: nada digitado nem salvo', async () => {
    for (const field of ['first', 'last']) {
      const r = await run({ form: { values: { first: 'Padaria', last: 'Inventada' }, saveEarly: true }, clearFails: field });
      // Como o expectSafeFailure, mas o delete do clearField é esperado (nenhuma tecla, nada digitado).
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED', message: SAVE_MSG.notCleared } });
      expect(formOpen() || drawerOpen() || dialogOpen()).toBe(false);
      expect(execCalls.every((x) => x === 'insertText' || x === 'delete')).toBe(true);
      expect(recorded.filter((x) => x.type !== 'click')).toEqual([]);
      expectCleanMessage(r);
      expect(typedInto('first')).toBe('');
      expect(clicked()).not.toContain('save');
    }
    // Sem nome nem sobrenome preenchidos, o botão de salvar antes de digitar continua inesperado.
    const r = await run({ form: { saveEarly: true } });
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(typedInto('first')).toBe('');
  });

  it('a linha de baixo do telefone: o aviso informativo, vazia ou ausente passam; desconhecida, um aviso role=alert ou os de erro, não', async () => {
    for (const note of [INFO_TEXT, 'Este número de telefone já está no WhatsApp.', '', null]) {
      expect(await run({ form: { note } }), String(note)).toMatchObject({ saved: true });
    }
    const cases: [FormSpec, string, string][] = [
      [{ note: 'Aviso inventado' }, 'CONTACT_FORM_UNEXPECTED', SAVE_MSG.alerts(1)],
      [{ note: INFO_TEXT + ' Texto a mais' }, 'CONTACT_FORM_UNEXPECTED', SAVE_MSG.alerts(1)],
      [{ alert: 'Aviso inventado' }, 'CONTACT_FORM_UNEXPECTED', SAVE_MSG.alerts(1)],
      [{ note: 'Aviso inventado', alert: 'Outro aviso inventado' }, 'CONTACT_FORM_UNEXPECTED', SAVE_MSG.alerts(2)],
      [{ note: NOT_ON_WA_TEXT }, 'CONTACT_FORM_UNEXPECTED', SAVE_MSG.notOnWhatsApp],
      [{ note: INVALID_TEXT }, 'CONTACT_FORM_UNEXPECTED', SAVE_MSG.invalid],
      [{ note: EXISTS_TEXT }, 'CONTACT_EXISTS', SAVE_MSG.exists],
      [{ note: 'This phone number is already in your contacts.' }, 'CONTACT_EXISTS', SAVE_MSG.exists],
      [{ alert: EXISTS_TEXT }, 'CONTACT_EXISTS', SAVE_MSG.exists],
    ];
    for (const [form, code, message] of cases) {
      const r = await run({ form });
      expectSafeFailure(r, code);
      expect(messageOf(r), JSON.stringify(form)).toBe(message);
      expect(typedInto('first')).toBe('');
      expect(clicked().slice(-2)).toEqual(['fechar', 'voltar']);
    }
  });

  it('o aviso de já salvo aparece depois de digitar: CONTACT_EXISTS, salvar nunca clicado, descartado', async () => {
    const r = await run({
      onType: (field, value) => {
        if (field === 'first' && value === CONTACT_NAME) document.querySelector('#contact-phone-number-fields-error span')!.textContent = EXISTS_TEXT;
      },
    });
    expectSafeFailure(r, 'CONTACT_EXISTS');
    expect(typedInto('first')).toBe(CONTACT_NAME);
    expect(clicked().slice(-3)).toEqual(['fechar', 'descartar', 'voltar']);
  });

  it('um nome igual ao aviso informativo, ao de já salvo ou ao do diálogo não muda nada: salva com esse nome', async () => {
    for (const name of ['Esse número de telefone já está no WhatsApp', 'Já está nos seus contatos Dentista', 'Número de telefone inválido Clínica', 'Deseja descartar as mudanças']) {
      const r = await run({}, { name });
      expect(r, name).toEqual({ saved: true, name, synced: true });
      expect(typedInto('first')).toBe(name);
    }
  });

  it('o salvar já aparece antes de digitar: nada digitado', async () => {
    const r = await run({ form: { saveEarly: true } });
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(messageOf(r)).toBe(SAVE_MSG.saveEarly(1));
    expect(typedInto('first')).toBe('');
  });

  it('o salvar depois de digitar: nenhum, dois, sem o rótulo, com o rótulo de um botão que nunca se clica, ou desabilitado: nada salvo, descartado', async () => {
    const cases: [MountOptions['save'], string][] = [
      ['none', SAVE_MSG.saveButtons(0)], ['two', SAVE_MSG.saveButtons(2)], ['unlabelled', SAVE_MSG.saveLabel], ['never', SAVE_MSG.saveLabel],
      ['disabled', SAVE_MSG.saveDisabled],
    ];
    for (const [save, message] of cases) {
      const r = await run({ save });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r), String(save)).toBe(message);
      expect(clicked().slice(-3)).toEqual(['fechar', 'descartar', 'voltar']);
    }
    expect(await run({ save: 'en' })).toMatchObject({ saved: true });
  });

  it('o diálogo de descartar: desconhecido, com dois "Descartar", ou um "Descartar" que não fecha: ATENÇÃO, nunca salva nem clica outra coisa', async () => {
    for (const discard of ['unknown', 'two', 'stuck'] as const) {
      const r = await run({ discard, switchMode: 'stuck' });
      expect(r, discard).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED' } });
      expect(messageOf(r)).toContain(SAVE_MSG.notClosedSuffix);
      expect(messageOf(r)).not.toContain('fechei');
      expect(clicked()).not.toContain('save');
      expect(clicked()).not.toContain('voltar');
      expect(clicked().filter((c) => c === 'descartar'), discard).toHaveLength(discard === 'stuck' ? 1 : 0);
      expect(clicked().filter((c) => c === 'fechar')).toHaveLength(1);
      noKeys();
      expectCleanMessage(r);
    }
  });

  it('formulário diferente do mapeado: nada digitado, fechado pelo "Fechar" e o painel pelo Voltar', async () => {
    const specs: FormSpec[] = [
      { first: 'none' }, { last: 'none' }, { phone: 'none' }, { twoFirst: true }, { extra: 'input' }, { extra: 'textarea' }, { extra: 'editable' },
      { country: null }, { twoCountries: true }, { country: 'Reino Unido' },
    ];
    for (const form of specs) {
      const r = await run({ form });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(typedInto('first'), JSON.stringify(form)).toBe('');
      expect(clicked().slice(-2), JSON.stringify(form)).toEqual(['fechar', 'voltar']);
    }
  });

  it('o formulário não abre, ou abre sem o testid: nada digitado', async () => {
    let r = await run({ formOpens: false });
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(messageOf(r)).toBe(SAVE_MSG.noForm);
    expect(clicked()).toEqual(['botão', 'pesquisa', 'adicionar', 'voltar']);
    // Sem o testid, o que abriu na direita não é reconhecido como o formulário: fecha o painel, nada digitado.
    r = await run({ form: { testid: false } });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED', message: SAVE_MSG.noForm } });
    expect(typedInto('first')).toBe('');
    expect(clicked()).toEqual(['botão', 'pesquisa', 'adicionar', 'voltar']);
    noKeys();
    expectCleanMessage(r);
  });

  it('a linha do número sem o botão "Adicionar aos contatos", ou com dois: nada clicado na linha, painel fechado', async () => {
    for (const results of [LIVE_SCENARIOS.noAddButton, LIVE_SCENARIOS.twoAddButtons]) {
      const r = await run({ results });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r)).toBe(SAVE_MSG.notLoose);
      expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    }
  });

  it('a pesquisa do número ambígua ou sem a linha (a conferência do judgeNumber): nada clicado; um contato salvo: CONTACT_EXISTS', async () => {
    const ambiguous = [
      LIVE_SCENARIOS.none, LIVE_SCENARIOS.headingOnly, LIVE_SCENARIOS.noHeading, LIVE_SCENARIOS.unknownHeading, LIVE_SCENARIOS.headingThenUnknown,
      LIVE_SCENARIOS.two, LIVE_SCENARIOS.twoSame, LIVE_SCENARIOS.otherOnly, LIVE_SCENARIOS.unreadable, LIVE_SCENARIOS.looseAndContact,
      LIVE_SCENARIOS.looseAndListNumber, LIVE_SCENARIOS.long,
    ];
    for (const results of ambiguous) {
      const r = await run({ results });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(messageOf(r)).toBe(SAVE_MSG.numberRow);
      expect(clicked()).toEqual(['botão', 'pesquisa', 'voltar']);
    }
    const r = await run({ results: LIVE_SCENARIOS.underContacts });
    expectSafeFailure(r, 'CONTACT_EXISTS');
    expect(messageOf(r)).toBe(SAVE_MSG.numberIsContact);
  });

  it('a linha muda entre a conferência e o clique: nada clicado', async () => {
    const counting = (onRead: (n: number) => void): { page: SaveContactPage<Element>; reads: () => number } => {
      const page = domSaveContactPage(document);
      let n = 0;
      return { page: { ...page, results: () => { n++; onRead(n); return page.results(); } }, reads: () => n };
    };
    mount();
    const probe = counting(() => {});
    expect(await saveContact(probe.page, fakePace(), { ...PARAMS, opening: { chat: HEADER, number: NUMBER, at: 0 } })).toMatchObject({ saved: true });
    const lastRead = probe.reads();
    const swaps: (() => void)[] = [
      () => { slot('drawer').innerHTML = liveDrawerHtml({ query: NUMBER, results: LIVE_SCENARIOS.two }); },
      () => { slot('drawer').innerHTML = liveDrawerHtml({ query: NUMBER, results: LIVE_SCENARIOS.pushName }); },
      () => { slot('drawer').innerHTML = liveDrawerHtml({ query: NUMBER, results: LIVE_SCENARIOS.noAddButton }); },
      () => { (document.querySelector('[data-testid="new-chat-drawer"] input') as HTMLInputElement).value = NUMBER + '4'; },
    ];
    for (const swap of swaps) {
      mount();
      const h = counting((n) => { if (n === lastRead) swap(); });
      const r = await saveContact(h.page, fakePace(), { ...PARAMS, opening: { chat: HEADER, number: NUMBER, at: 0 } });
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
      expect(clicked()).not.toContain('adicionar');
    }
  });

  it('o "Fechar" do formulário não faz nada: a mensagem avisa com ATENÇÃO e não diz que fechou', async () => {
    const r = await run({ form: { phoneValue: '' }, fechar: 'none' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED' } });
    expect(messageOf(r)).toContain('ATENÇÃO');
    expect(messageOf(r)).not.toContain('fechei');
    expect(clicked()).not.toContain('save');
    expect(clicked().filter((c) => c === 'fechar').length).toBeGreaterThan(0);
    expectCleanMessage(r);
  });

  it('revisão da sessão 4.9: o fechamento sem salvar não passa do prazo mais NEW_CONTACT_CLOSE_OVERRUN_MS, mesmo com o "Fechar" mudo', async () => {
    mount({ form: { phoneValue: '' }, fechar: 'none' });
    opened();
    let now = 0;
    const pace: Pace = { sleep: async (ms) => { now += ms; }, random: () => 0.5, now: () => now };
    const params = { ...PARAMS, opening: takeNumberOpening(), deadlineMs: 9_000 } as unknown as SaveContactOptions;
    const r = await saveContact(domSaveContactPage(document), pace, params);
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED' } });
    expect(messageOf(r)).toContain('ATENÇÃO');
    expect(clicked()).not.toContain('save');
    expect(now).toBeLessThanOrEqual(9_000 + NEW_CONTACT_CLOSE_OVERRUN_MS + 1_000);
  });

  it('o nome que não pegou (o editor perde um caractere, o sobrenome recebe texto, o telefone muda) ou o campo recusa: nada salvo', async () => {
    const cases: MountOptions[] = [
      { transform: (f, v, ch) => (f === 'first' && ch === 'D' ? v : v + ch) },
      { reject: 'first' },
      {
        onType: (f, v) => {
          if (f === 'first' && v.endsWith(' ')) document.querySelector('[data-zap-field="last"]')!.innerHTML = lexicalHtml('x');
        },
      },
      {
        onType: (f, v) => {
          if (f === 'first' && v.endsWith(' ')) (document.querySelector('[data-zap-field="phone"]') as HTMLInputElement).value = '7700 900124';
        },
      },
    ];
    for (const o of cases) {
      const r = await run(o);
      expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    }
    expect(messageOf(await run(cases[0]!))).toBe(SAVE_MSG.notTyped);
    expect(messageOf(await run(cases[1]!))).toBe(SAVE_MSG.rejected);
  });

  it('salvou e fechou tudo: nada mais é clicado', async () => {
    expect(await run({ onSave: 'savesAll' })).toMatchObject({ saved: true });
    expect(clicked().at(-1)).toBe('save');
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

  it('cabeçalho que não é a conversa do envio, nenhuma conversa, painel ou formulário já aberto: nada é tocado', async () => {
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
    for (const fill of [(): void => { slot('right').innerHTML = formDrawerHtml(); }, (): void => { slot('drawer').innerHTML = liveDrawerHtml(); }]) {
      mount();
      fill();
      opened();
      r = await answerSaveContact(document, PARAMS, fakePace());
      expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_FORM_UNEXPECTED', message: SAVE_MSG.alreadyOpen } });
      expect(recorded).toEqual([]);
    }
  });

  it('salvar não confirmado: o formulário não fecha, ou fecha sem o cabeçalho mudar: CONTACT_SAVE_UNCONFIRMED, nada mais clicado', async () => {
    let r = await run({ onSave: 'noop' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
    expect(messageOf(r)).toBe(SAVE_MSG.unconfirmedForm((SAVE_CONTACT_CONFIRM_MS / 1000).toFixed(1)));
    expect(clicked().filter((c) => c === 'save')).toHaveLength(1);
    expect(clicked().at(-1)).toBe('save');
    noKeys();
    expectCleanMessage(r);
    r = await run({ onSave: 'closesOnly' });
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
    expect(clicked().at(-1)).toBe('save');
    expectCleanMessage(r);
  });


  it('sessão 4.9 (conta comercial): o cabeçalho não muda, mas o painel "Nova conversa" mostra o número como o contato salvo: confirmado', async () => {
    const BUSINESS = 'Padaria Inventada Ltda';
    for (const afterSave of [[{ row: CONTACT_NAME, secondary: 'Recado inventado' }], [{ header: 'Contatos' }, { row: CONTACT_NAME }], [{ self: 'Fulana Teste' }, { row: CONTACT_NAME }]] as LiveSpec[][]) {
      mount({ header: BUSINESS, onSave: 'closesOnly', afterSave });
      opened({ chat: BUSINESS });
      const r = await answerSaveContact(document, { ...PARAMS, chat: BUSINESS }, fakePace());
      expect(r, JSON.stringify(afterSave)).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
      // O salvar uma vez só; depois, só o Voltar do painel (nada digitado de novo).
      expect(clicked().filter((c) => c === 'save')).toHaveLength(1);
      expect(clicked().at(-1)).toBe('voltar');
      expect(drawerOpen()).toBe(false);
      expect(headerShown()).toBe(BUSINESS);
      noKeys();
    }
  });

  it('sessão 4.9: a segunda confirmação falha fechada (ainda a linha solta, duas linhas, outro nome, a pesquisa mudou, sob outro cabeçalho)', async () => {
    const BUSINESS = 'Padaria Inventada Ltda';
    const HEAD: LiveSpec = { looseHeading: LIVE_NOT_IN_CONTACTS };
    const cases: MountOptions[] = [
      {},
      { afterSave: LIVE_SCENARIOS.profile },
      { afterSave: [{ row: CONTACT_NAME }, { row: CONTACT_NAME }] },
      { afterSave: [{ row: CONTACT_NAME }, { row: 'Outra Pessoa Inventada' }] },
      { afterSave: [{ row: 'Outro Nome Inventado' }] },
      { afterSave: [{ row: CONTACT_NAME }, HEAD, { loose: LIVE_SHOWN }] },
      { afterSave: [{ row: CONTACT_NAME }, HEAD] },
      { afterSave: [{ header: 'Grupos' }, { row: CONTACT_NAME }] },
      { afterSave: [{ unreadable: true }] },
      { afterSave: [{ row: CONTACT_NAME }], afterSaveQuery: '+44' },
      { afterSave: [{ row: CONTACT_NAME }], afterSaveQuery: '' },
      { afterSave: [] },
    ];
    const seconds = (SAVE_CONTACT_CONFIRM_MS / 1000).toFixed(1);
    for (const c of cases) {
      mount({ header: BUSINESS, onSave: 'closesOnly', ...c });
      opened({ chat: BUSINESS });
      const r = await answerSaveContact(document, { ...PARAMS, chat: BUSINESS }, fakePace());
      expect(r, JSON.stringify(c)).toEqual({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED', message: SAVE_MSG.unconfirmedHeader(seconds) } });
      // Nunca tenta de novo nem clica em mais nada depois do salvar.
      expect(clicked().filter((x) => x === 'save')).toHaveLength(1);
      expect(clicked().at(-1)).toBe('save');
      noKeys();
      expectCleanMessage(r);
    }
    // O painel fechou junto (salvou e fechou tudo, sem mudar o cabeçalho): não dá para confirmar.
    mount({ header: BUSINESS, onSave: 'closesOnly', afterSave: [{ row: CONTACT_NAME }] });
    opened({ chat: BUSINESS });
    const closeAll = (e: Event): void => {
      if (describeTarget(e.target) === 'save') slot('drawer').innerHTML = '';
    };
    document.addEventListener('click', closeAll);
    cleanup.push(() => document.removeEventListener('click', closeAll));
    expect(await answerSaveContact(document, { ...PARAMS, chat: BUSINESS }, fakePace())).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
  });

  it('o cabeçalho já mostrava o nome antes de salvar: não dá para confirmar (CONTACT_SAVE_UNCONFIRMED)', async () => {
    mount({ header: CONTACT_NAME });
    opened({ chat: CONTACT_NAME });
    const r = await answerSaveContact(document, { ...PARAMS, chat: CONTACT_NAME }, fakePace());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED', message: SAVE_MSG.unconfirmedSame } });
    // Revisão da sessão 4.9: o nome escolhido é o mesmo do cabeçalho (o da empresa); o painel "Nova conversa" confirma: salvo.
    mount({ header: CONTACT_NAME, onSave: 'closesOnly', afterSave: [{ row: CONTACT_NAME }] });
    opened({ chat: CONTACT_NAME });
    expect(await answerSaveContact(document, { ...PARAMS, chat: CONTACT_NAME }, fakePace())).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
    expect(clicked().filter((c) => c === 'save')).toHaveLength(1);
  });

  it('params inválidos (inclusive sem o sync): BAD_REQUEST sem tocar em nada nem consumir a abertura', async () => {
    mount();
    opened();
    const { sync: _sync, ...noSync } = PARAMS;
    const bad: unknown[] = [
      undefined, {}, noSync, { ...PARAMS, sync: 'true' }, { ...PARAMS, sync: 1 }, { chat: HEADER, number: NUMBER, sync: true },
      { ...PARAMS, number: '+44 7700 900123' }, { ...PARAMS, name: '@fulano' }, { ...PARAMS, name: '+44 7700 900123' }, { ...PARAMS, name: ' Fulano' },
      { ...PARAMS, extra: 1 }, { ...PARAMS, ticket: 'x' }, { ...PARAMS, chat: '' },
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

  it('o formulário muda logo antes do clique (telefone, salvar redesenhado, interruptor, salvar desabilitado, avisos): nada salvo', async () => {
    mount();
    const probe = hooked(() => {});
    await saveContact(probe.page, fakePace(), opts());
    const lastRead = probe.reads();
    const save = (): Element => document.querySelector('[data-testid="save-contact-btn"]')!;
    const mutations: (() => void)[] = [
      () => { (document.querySelector('[data-zap-field="phone"]') as HTMLInputElement).value += '1'; },
      () => { save().replaceWith(save().cloneNode(true)); },
      () => {
        const sw = switchEl()!;
        sw.checked = false;
        sw.setAttribute('aria-checked', 'false');
      },
      () => { save().setAttribute('aria-disabled', 'true'); },
      () => { save().insertAdjacentHTML('afterend', saveButtonHtml()); },
      () => { document.querySelector('#contact-phone-number-fields-error span')!.textContent = EXISTS_TEXT; },
      () => { document.querySelector('#contact-phone-number-fields-error span')!.textContent = ''; },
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
      expect(dialogOpen()).toBe(false);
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
      if (n === lastRead) slot('main').innerHTML = conversationHtml('Outra Conversa Inventada');
    });
    const r = await saveContact(h.page, fakePace(), opts());
    expectSafeFailure(r, 'CHAT_MISMATCH');
  });


  it('sessão 4.9: a segunda confirmação espera a linha do contato aparecer no painel, só dentro do tempo dela', async () => {
    const withRowAt = (k: number): SaveContactPage<Element> => {
      const page = domSaveContactPage(document);
      let after = 0;
      return {
        ...page,
        results: () => {
          if (clicked().includes('save') && ++after === k) renderPanel([{ row: CONTACT_NAME }]);
          return page.results();
        },
      };
    };
    mount({ onSave: 'closesOnly' });
    const first = await saveContact(withRowAt(4), fakePace(), opts());
    expect(first, JSON.stringify(first)).toEqual({ saved: true, name: CONTACT_NAME, synced: true });
    expect(clicked().at(-1)).toBe('voltar');
    mount({ onSave: 'closesOnly' });
    const r = await saveContact(withRowAt(Math.ceil(NEW_CONTACT_PANEL_CONFIRM_MS / 150) + 3), fakePace(), opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'CONTACT_SAVE_UNCONFIRMED' } });
    expect(clicked().at(-1)).toBe('save');
  });

  it('o formulário não para de mudar: CONTACT_FORM_UNEXPECTED', async () => {
    mount();
    let flip = false;
    const h = hooked(() => {
      // Depois de o interruptor estar ligado, o aviso pisca (some e volta) a cada leitura.
      if (switchEl()?.getAttribute('aria-checked') !== 'true') return;
      flip = !flip;
      const note = document.querySelector('#contact-phone-number-fields-error span');
      if (note) note.textContent = flip ? '' : INFO_TEXT;
    });
    const r = await saveContact(h.page, fakePace(), opts());
    expectSafeFailure(r, 'CONTACT_FORM_UNEXPECTED');
    expect(messageOf(r)).toBe(SAVE_MSG.unstable);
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

  it('o clique genérico da página nunca pega o "Adicionar aos contatos"; só o clickAddContact, nesse botão e na linha conferida', async () => {
    mount();
    slot('drawer').innerHTML = liveDrawerHtml({ results: LIVE_SCENARIOS.two });
    const page = domSaveContactPage(document);
    const [add, otherAdd] = Array.from(document.querySelectorAll('[data-testid="new-chat-add-contact-btn"]'));
    const [rowTitle, otherTitle] = Array.from(document.querySelectorAll('[data-testid="cell-frame-container"] [aria-colindex="2"]'));
    await page.click(add!, fakePace());
    expect(clicked()).toEqual([]);
    expect(await page.clickAddContact(rowTitle!, rowTitle!, fakePace())).toBe(false);
    expect(await page.clickAddContact(otherAdd!, rowTitle!, fakePace())).toBe(false);
    expect(clicked()).toEqual([]);
    expect(await page.clickAddContact(add!, rowTitle!, fakePace())).toBe(true);
    expect(await page.clickAddContact(otherAdd!, otherTitle!, fakePace())).toBe(true);
    expect(clicked()).toEqual(['adicionar', 'adicionar']);
  });

  it('o Descartar só num diálogo conhecido com exatamente um Descartar', () => {
    mount();
    const page = domSaveContactPage(document);
    expect(page.discardButton()).toBeNull();
    slot('dialog').innerHTML = discardDialogHtml();
    expect(page.dialogs()).toBe(1);
    expect(page.discardButton()?.getAttribute('data-zap-field')).toBe('descartar');
    for (const html of [discardDialogHtml({ text: 'Diálogo inventado?' }), discardDialogHtml({ discards: 2 }), discardDialogHtml() + discardDialogHtml(),
      discardDialogHtml({ discards: 0 })]) {
      slot('dialog').innerHTML = html;
      expect(page.discardButton(), html).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte
// ---------------------------------------------------------------------------------------------

describe('código-fonte do savecontact.ts', () => {
  const code = saveSource;
  it('nunca usa tecla, Enter, envio de formulário, clique de DOM, eventos, log nem partes internas do WhatsApp; só o insertText', () => {
    expect(code).not.toMatch(/['"`](?:Numpad)?Enter['"`]/);
    expect(code).not.toMatch(/(keyCode|which|charCode)\s*:\s*13\b/);
    expect(code).not.toMatch(/insertParagraph|insertLineBreak|keypress|keydown|keyup|pressEnter/);
    expect(code).not.toMatch(/submit|requestSubmit/i);
    expect(code).not.toMatch(/\.click\(\)/);
    expect(code).not.toMatch(/dispatchEvent\(|new \w*Event\(/);
    expect(code).not.toMatch(/__lexical|window\.Store|webpack|wa-js/i);
    expect(code).not.toMatch(/console\./);
    const exec = code.match(/execCommand\([^)]*\)/g) ?? [];
    // Sessão 4.9: e o delete, só no clearField (o nome e o sobrenome que o WhatsApp preencheu).
    expect(exec).toEqual(["execCommand('insertText', false, s)", "execCommand('delete')"]);
  });

  it('nunca clica no país nem digita no telefone; os seletores vêm só do selectors.ts; o padrão do sync não mora aqui', () => {
    expect(code).not.toMatch(/click\([^)]*country/i);
    expect(code).not.toMatch(/insertInto\([^)]*phone/i);
    expect(code).not.toMatch(/data-testid|querySelector\(/);
    expect(code).not.toMatch(/SYNC_CONTACT_WITH_PHONE_DEFAULT\s*=/);
    expect(code).not.toMatch(/import[^;]*SYNC_CONTACT_WITH_PHONE_DEFAULT/);
  });
});
