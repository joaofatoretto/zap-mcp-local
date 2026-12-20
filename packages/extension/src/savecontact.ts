// Salvar contato novo (sessão 4.4): o método save_contact da bridge, o último passo do envio aprovado de um rascunho com newNumber e
// saveContact (depois de o send_draft sair e ser verificado). O service worker só o manda depois de autorizar o bilhete
// (SendQueue.authorizeSave), com o número e o nome tirados da fila de envios, nunca do RPC.
// Como uma pessoa: clica em "Nova conversa" e na célula "Novo contato" (o condutor do painel do contact.ts), lê o formulário, digita
// o nome inteiro no campo do nome (o sobrenome fica vazio) e só a parte nacional do número no telefone (os dígitos depois do +CC que o
// seletor de país mostra), um caractere por vez (execCommand insertText, sem eventos de tecla, nunca a tecla de confirmar), espera o
// formulário assentar, relê tudo e clica no botão de salvar. Confirma pelo formulário fechado e pelo cabeçalho da conversa com o nome.
// Falha fechada em tudo: antes do clique em salvar, só devolve CONTACT_FORM_UNEXPECTED, CONTACT_EXISTS, CONTACT_SAVE_NOT_AUTHORIZED,
// CHAT_MISMATCH, CHAT_NOT_OPEN, BAD_REQUEST (e BUSY, do exclusive), e fecha o formulário e o painel pelo Voltar sem salvar; depois do
// clique, só o resultado ou CONTACT_SAVE_UNCONFIRMED (pode ter salvo: nunca tenta de novo). Nunca mexe no interruptor de
// sincronizar com o telefone (só lê o estado), nunca escolhe outro país. As mensagens de erro trazem só contagens: nunca o número,
// o nome nem texto lido da tela. Não loga nada.
// Os seletores do formulário (NEW_CONTACT_SELECTORS) são SUPOSIÇÃO até a sonda ao vivo (docs/dom-map.md, "Formulário Novo contato").
import { ErrorCode, SAVE_CONTACT_CONFIRM_MS, SAVE_CONTACT_DEADLINE_MS, chatNameKey, sameChatName, saveContactContentParamsSchema } from '@zap/shared';
import type { SaveContactResult } from '@zap/shared';
import { takeNumberOpening } from './baseline';
import type { NumberOpening } from './baseline';
import { cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { domContactPage, openNewChatPanel, startPanelRun, typeLikePerson } from './contact';
import type { ContactPage, Failure } from './contact';
import { TYPING_PACE } from './draft';
import { exclusive } from './lock';
import { CLICK_PACE, foldName, humanClick } from './openchat';
import {
  NEW_CHAT_SELECTORS, NEW_CONTACT_EXISTS_TEXTS, NEW_CONTACT_NOT_ON_WHATSAPP_TEXTS, NEW_CONTACT_SAVE_LABELS, NEW_CONTACT_SELECTORS,
  NEW_CONTACT_TITLES, plainText, queryAllFirst, queryFirst, selectorList,
} from './selectors';
import type { SelectorEntry } from './selectors';

const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Quanto esperar a célula "Novo contato" no painel aberto (cortado ao prazo). */
export const NEW_CONTACT_CELL_WAIT_MS = 4_000;
/** Quanto esperar o formulário abrir depois do clique na célula (cortado ao prazo). */
export const NEW_CONTACT_FORM_WAIT_MS = 5_000;
/** Orçamento da digitação do nome e do telefone; faltando tempo, o resto vai sem pausas (ainda um caractere por vez). */
export const NEW_CONTACT_TYPING_BUDGET_MS = { name: 8_000, phone: 4_000 } as const;
/**
 * Espera do formulário assentar depois de digitar (o aviso de já salvo e o botão de salvar podem mudar um instante depois): no
 * mínimo minWaitMs e, depois, até duas leituras seguidas (com gapMs entre elas) iguais; no máximo maxWaitMs (cortado ao prazo).
 */
export const NEW_CONTACT_SETTLE = { minWaitMs: 1_000, gapMs: 400, maxWaitMs: 4_000 } as const;
/** Quanto esperar o painel reagir a um clique no Voltar, ao fechar sem salvar. */
export const NEW_CONTACT_CLOSE_WAIT_MS = 2_000;
/**
 * Faltando menos que isto do prazo, o salvar não é clicado: precisa sobrar tempo para confirmar (SAVE_CONTACT_CONFIRM_MS) e responder
 * antes de a bridge desistir.
 */
export const SAVE_CLICK_RESERVE_MS = SAVE_CONTACT_CONFIRM_MS + 1_000;
/**
 * A abertura pelo open_number vale por este tempo: o fluxo de envio (open_number, type_draft, send_draft, save_contact) faz um RPC
 * depois do outro, cada um com no máximo 30 s.
 */
export const NUMBER_OPENING_MAX_AGE_MS = 180_000;
/** Mínimo de dígitos na parte nacional do número (depois do +CC). */
const NATIONAL_MIN_DIGITS = 4;
const POLL_MS = 150;

/** Um campo de texto do formulário e o valor dele agora. */
export interface FormField<E> {
  el: E;
  value: string;
}

/**
 * O formulário como está montado (cada lista traz tudo o que os seletores da entrada acharam, juntos). Só memória: o valor dos
 * campos e o texto do formulário nunca saem daqui.
 */
export interface FormSnapshot<E> {
  firstName: FormField<E>[];
  lastName: FormField<E>[];
  phone: FormField<E>[];
  /** Todos os campos em que se digita (input de texto, textarea, contenteditable), fora os desabilitados e os só de leitura. */
  editable: E[];
  /** Os seletores de país e o texto que cada um mostra (com o rótulo). */
  country: { el: E; text: string }[];
  /** Os interruptores e o estado lido (null: não deu para ler). */
  switches: { el: E; checked: boolean | null }[];
  /** Os botões de salvar (pelo rótulo ou pelo texto) e se estão desabilitados. */
  save: { el: E; disabled: boolean }[];
  /** O formulário mostra o aviso de que o número já está nos contatos. */
  exists: boolean;
  /** O formulário mostra o aviso de que o número não tem WhatsApp. */
  notOnWhatsApp: boolean;
  /** Outros avisos com texto. */
  alerts: number;
}

/** O que o save_contact precisa da página: a do painel "Nova conversa" e o formulário. Fácil de imitar nos testes. */
export interface SaveContactPage<E = unknown> extends ContactPage<E> {
  /** A célula "Novo contato" do painel aberto (exatamente uma), ou null. */
  newContactCell(): E | null;
  /** Quantos formulários "Novo contato" estão montados. */
  forms(): number;
  /** O formulário, se há exatamente um montado; senão null. */
  readForm(): FormSnapshot<E> | null;
  /** Clique de pessoa no campo e foco. true só se o foco ficou nele. */
  focusField(el: E, pace: Pace): Promise<boolean>;
  /** Insere texto no campo, só se ele está com o foco (execCommand insertText). false se não está ou recusou. */
  insertInto(el: E, s: string): boolean;
  /** O botão de voltar do formulário (fecha sem salvar), ou null. */
  formBack(): E | null;
}

/** O formulário conferido: exatamente os campos mapeados, um país com um código, no máximo um interruptor, um botão de salvar. */
export interface CheckedForm<E> {
  first: FormField<E>;
  last: FormField<E>;
  phone: FormField<E>;
  country: E;
  /** O código do país, só os dígitos (sem o +). */
  cc: string;
  sync: { el: E; checked: boolean | null } | null;
  save: { el: E; disabled: boolean };
}

const CLOSED = 'fechei o formulário e o painel sem salvar nada.';

/** Mensagens do save_contact: só contagens e tempos, nunca o número, o nome nem texto da tela. */
export const SAVE_MSG = {
  noChat: 'Nenhuma conversa aberta: nada foi tocado, nenhum contato foi salvo.',
  notAuthorized: 'A conversa aberta não é a que o passo da conversa nova abriu para esse número (open_number), ou já passou tempo ' +
    'demais desde então: nada foi tocado, nenhum contato foi salvo.',
  headerMismatch: 'A conversa aberta não é a do envio (o cabeçalho mostra outro nome): nada foi tocado, nenhum contato foi salvo.',
  alreadyOpen: 'O painel "Nova conversa" ou o formulário "Novo contato" já estava aberto: nada foi tocado, nenhum contato foi salvo ' +
    '(feche o painel e confira a tela).',
  noButton: 'Não achei o botão "Nova conversa" no topo da lista; nada foi clicado, nenhum contato foi salvo.',
  disabled: 'O botão "Nova conversa" está desabilitado no WhatsApp Web agora; nada foi clicado, nenhum contato foi salvo.',
  noPanel: 'O painel "Nova conversa" não abriu como esperado; fechei o painel sem salvar nada.',
  noCell: 'Não achei a célula "Novo contato" (exatamente uma) no painel "Nova conversa"; ' + CLOSED,
  noForm: 'O formulário "Novo contato" não apareceu como esperado depois do clique na célula (nenhum ou mais de um): nada foi digitado ' +
    'nem salvo. Fechei o painel "Nova conversa" se ele ainda estava aberto; confira a tela (pode ter ficado outro painel aberto).',
  fields: (first: number, last: number, phone: number): string =>
    'O formulário "Novo contato" não tem os campos esperados (nome: ' + first + ', sobrenome: ' + last + ', telefone: ' + phone +
    '; o esperado é um de cada); ' + CLOSED,
  sameField: 'O formulário "Novo contato" mostra o mesmo campo para mais de uma coisa (nome, sobrenome, telefone); ' + CLOSED,
  extraFields: (n: number): string =>
    'O formulário "Novo contato" tem ' + n + ' campo(s) de texto (o esperado são 3: nome, sobrenome e telefone); ' + CLOSED,
  country: (n: number): string => 'O formulário "Novo contato" tem ' + n + ' seletor(es) de país (o esperado é 1); ' + CLOSED,
  countryCode: (n: number): string =>
    'O seletor de país do formulário mostra ' + n + ' código(s) de país (o esperado é 1); ' + CLOSED,
  countryOther: 'O país escolhido no formulário não é o do número (o número não começa com o código que o formulário mostra, ou sobra ' +
    'pouco depois dele); ' + CLOSED + ' Escolher outro país ainda não é feito pelo Zap: salve o contato à mão.',
  switches: (n: number): string =>
    'O formulário "Novo contato" tem ' + n + ' interruptores (o esperado é no máximo 1, o de sincronizar com o telefone); ' + CLOSED,
  saveButtons: (n: number): string =>
    'O formulário "Novo contato" tem ' + n + ' botão(ões) de salvar (o esperado é 1); ' + CLOSED,
  notEmpty: 'Os campos do formulário "Novo contato" não estavam vazios antes de eu digitar; ' + CLOSED,
  noFocus: 'Não consegui pôr o foco num campo do formulário "Novo contato"; ' + CLOSED,
  rejected: 'Um campo do formulário "Novo contato" não aceitou o texto; ' + CLOSED,
  lateTyping: 'O tempo acabou enquanto eu digitava no formulário "Novo contato" (página lenta?); ' + CLOSED,
  notTyped: 'O formulário "Novo contato" não ficou com o que eu digitei (o nome ou o telefone não confere, ou o sobrenome não ficou ' +
    'vazio); ' + CLOSED,
  formGone: 'O formulário "Novo contato" fechou antes de eu conferir; nada foi salvo (confira a tela).',
  unstable: 'O formulário "Novo contato" não parou de mudar depois da digitação; ' + CLOSED,
  exists: 'O formulário avisa que esse número já está nos contatos: ' + CLOSED,
  notOnWhatsApp: 'O formulário avisa que esse número não tem WhatsApp (não era o esperado: a mensagem acabou de ir para ele); ' + CLOSED,
  alerts: (n: number): string => 'O formulário "Novo contato" mostra ' + n + ' aviso(s) não esperado(s); ' + CLOSED,
  saveDisabled: 'O botão de salvar do formulário "Novo contato" está desabilitado; ' + CLOSED,
  changed: 'O formulário "Novo contato" mudou logo antes do clique em salvar; ' + CLOSED,
  chatChanged: 'A conversa aberta mudou durante o preenchimento do formulário: ' + CLOSED,
  late: 'O tempo acabou antes do clique em salvar (página lenta?); ' + CLOSED,
  internal: 'Algo falhou no formulário "Novo contato" antes do clique em salvar: nada foi salvo.',
  notClosedSuffix: 'ATENÇÃO: o formulário ou o painel não fechou: feche-o sem salvar e confira a tela.',
  unconfirmedForm: (s: string): string =>
    'Cliquei em salvar, mas o formulário "Novo contato" não fechou em ' + s + ' s: pode ter salvo. Confira os contatos no WhatsApp ' +
    'antes de tentar de novo (o Zap não tenta de novo).',
  unconfirmedHeader: (s: string): string =>
    'Cliquei em salvar e o formulário fechou, mas o cabeçalho da conversa não passou a mostrar o nome em ' + s + ' s: pode ter salvo. ' +
    'Confira os contatos no WhatsApp antes de tentar de novo (o Zap não tenta de novo).',
  unconfirmedSame: 'Cliquei em salvar, mas o cabeçalho da conversa já mostrava esse nome antes: não dá para confirmar que salvou. ' +
    'Confira os contatos no WhatsApp antes de tentar de novo (o Zap não tenta de novo).',
  unconfirmed: 'Cliquei em salvar, mas algo falhou na confirmação: pode ter salvo. Confira os contatos no WhatsApp antes de tentar de ' +
    'novo (o Zap não tenta de novo).',
} as const;

type Judged<E> = { ok: true; form: CheckedForm<E> } | { ok: false; code: string; message: string };

/**
 * Os códigos de país que o seletor mostra ("+55", "BR +55", "Brasil (+55)"): só os dígitos, sem repetição. Exatamente um vale.
 */
export function countryCodes(text: string): string[] {
  return [...new Set([...cleanText(text).matchAll(/\+\s?(\d{1,4})(?!\d)/gu)].map((m) => m[1]!))];
}

/** A parte nacional do número canônico depois do código cc (sem o +), ou null se o número não começa com +cc ou sobra pouco. */
export function nationalPart(e164: string, cc: string): string | null {
  if (!/^\d{1,4}$/.test(cc) || !e164.startsWith('+' + cc)) return null;
  const rest = e164.slice(1 + cc.length);
  return /^\d+$/.test(rest) && rest.length >= NATIONAL_MIN_DIGITS ? rest : null;
}

/** Os dígitos de um campo de telefone com forma de telefone (sem o +: só a parte nacional), ou null. */
export function fieldDigits(value: string): string | null {
  const t = value.normalize('NFC').replace(/\p{Cf}/gu, '');
  if (!/^[\s\u{a0}\u{202f}0-9\-.()]*$/u.test(t)) return null;
  const d = t.replace(/[^0-9]/g, '');
  return d === '' ? null : d;
}

/**
 * Confere a estrutura do formulário. typed: depois da digitação (o aviso de já salvo dá CONTACT_EXISTS; antes dela, um aviso já
 * na tela é formulário inesperado). Não confere valores nem se o botão de salvar está habilitado (quem chama, na hora certa).
 */
export function judgeForm<E>(f: FormSnapshot<E>, o: { typed: boolean }): Judged<E> {
  const no = (code: string, message: string): Judged<E> => ({ ok: false, code, message });
  if (f.exists) return o.typed ? no(ErrorCode.CONTACT_EXISTS, SAVE_MSG.exists) : no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.alerts(1));
  if (f.notOnWhatsApp) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.notOnWhatsApp);
  if (f.alerts > 0) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.alerts(f.alerts));
  const [first] = f.firstName;
  const [last] = f.lastName;
  const [phone] = f.phone;
  if (f.firstName.length !== 1 || f.lastName.length !== 1 || f.phone.length !== 1 || !first || !last || !phone) {
    return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.fields(f.firstName.length, f.lastName.length, f.phone.length));
  }
  if (first.el === last.el || first.el === phone.el || last.el === phone.el) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.sameField);
  if (f.editable.length !== 3 || ![first.el, last.el, phone.el].every((el) => f.editable.includes(el))) {
    return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.extraFields(f.editable.length));
  }
  const [country] = f.country;
  if (f.country.length !== 1 || !country) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.country(f.country.length));
  const codes = countryCodes(country.text);
  const [cc] = codes;
  if (codes.length !== 1 || cc === undefined) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.countryCode(codes.length));
  if (f.switches.length > 1) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.switches(f.switches.length));
  const [save] = f.save;
  if (f.save.length !== 1 || !save) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.saveButtons(f.save.length));
  return { ok: true, form: { first, last, phone, country: country.el, cc, sync: f.switches[0] ?? null, save } };
}

/** Forma comparável do formulário conferido (valores, país, interruptor, botão, avisos). Fica só na memória. */
function formKey<E>(c: CheckedForm<E>): string {
  return JSON.stringify([c.first.value, c.last.value, c.phone.value, c.cc, c.sync?.checked ?? 'none', c.save.disabled]);
}

/** Os mesmos elementos (campos, país, interruptor e botão) nas duas leituras. */
function sameElements<E>(a: CheckedForm<E>, b: CheckedForm<E>): boolean {
  return a.first.el === b.first.el && a.last.el === b.last.el && a.phone.el === b.phone.el && a.country === b.country &&
    (a.sync?.el ?? null) === (b.sync?.el ?? null) && a.save.el === b.save.el;
}

export interface SaveContactOptions {
  /** A conversa em que o envio saiu (o typed.chat do type_draft). */
  chat: string;
  /** O número canônico (da fila de envios). */
  number: string;
  /** O nome do contato (da fila de envios). */
  name: string;
  /** A abertura pelo open_number, já consumida (baseline.ts). */
  opening: NumberOpening | null;
  deadlineMs?: number;
  panelWaitMs?: number;
  cellWaitMs?: number;
  formWaitMs?: number;
  confirmMs?: number;
}

/** O estado da operação, para a falha inesperada (uma exceção): se o salvar já foi clicado e como fechar o formulário. */
interface SaveState {
  clicked: boolean;
  closeAll: (() => Promise<boolean>) | null;
}

/**
 * save_contact: confere a conversa (sem tocar em nada), abre o painel e o formulário, confere o formulário, digita, espera assentar,
 * confere, relê e clica em salvar; confirma pelo formulário fechado e pelo cabeçalho com o nome. Uma exceção no meio não escapa:
 * antes do clique em salvar vira CONTACT_FORM_UNEXPECTED (com o formulário e o painel fechados), depois dele CONTACT_SAVE_UNCONFIRMED.
 */
export async function saveContact<E>(page: SaveContactPage<E>, pace: Pace, o: SaveContactOptions): Promise<SaveContactResult | Failure> {
  const state: SaveState = { clicked: false, closeAll: null };
  try {
    return await runSaveContact(page, pace, o, state);
  } catch {
    if (state.clicked) return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, SAVE_MSG.unconfirmed);
    let closed = state.closeAll === null;
    try {
      if (state.closeAll !== null) closed = await state.closeAll();
    } catch {
      closed = false;
    }
    return fail(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.internal + ' ' + (closed ? 'Fechei o formulário e o painel.' : SAVE_MSG.notClosedSuffix));
  }
}

async function runSaveContact<E>(page: SaveContactPage<E>, pace: Pace, o: SaveContactOptions, state: SaveState): Promise<SaveContactResult | Failure> {
  // (0) Pré-condições, sem tocar em nada: a conversa aberta é a do envio e foi aberta pelo open_number com esse número, há pouco.
  const title = page.conversation()?.title ?? null;
  if (title === null) return fail(ErrorCode.CHAT_NOT_OPEN, SAVE_MSG.noChat);
  const op = o.opening;
  const age = pace.now() - (op?.at ?? Number.NaN);
  if (op === null || op.number !== o.number || !(age >= 0 && age < NUMBER_OPENING_MAX_AGE_MS) || !sameChatName(op.chat, title)) {
    return fail(ErrorCode.CONTACT_SAVE_NOT_AUTHORIZED, SAVE_MSG.notAuthorized);
  }
  if (!sameChatName(title, o.chat)) return fail(ErrorCode.CONTACT_SAVE_NOT_AUTHORIZED, SAVE_MSG.headerMismatch);
  if (page.forms() > 0 || page.panelOpen()) return fail(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.alreadyOpen);

  const run = startPanelRun(page, pace, o.deadlineMs ?? SAVE_CONTACT_DEADLINE_MS);
  const { deadline, pause } = run;
  const confirmMs = o.confirmMs ?? SAVE_CONTACT_CONFIRM_MS;
  const clickReserve = confirmMs + 1_000;

  /** Fecha o formulário e o painel pelo Voltar (nunca salva). true se os dois ficaram fechados. */
  const closeAll = async (): Promise<boolean> => {
    for (let i = 0; i < 4; i++) {
      const forms = page.forms();
      const panel = page.panelOpen();
      const back = forms > 0 ? page.formBack() : panel ? page.backButton() : null;
      if (back === null) break;
      await pause(CLICK_PACE.hoverMs);
      await page.click(back, pace);
      const until = pace.now() + NEW_CONTACT_CLOSE_WAIT_MS;
      while (page.forms() === forms && page.panelOpen() === panel && pace.now() < until) await pace.sleep(POLL_MS);
    }
    return page.forms() === 0 && !page.panelOpen();
  };
  state.closeAll = closeAll;
  const failClosed = async (code: string, message: string): Promise<Failure> => {
    let closed = false;
    try {
      closed = await closeAll();
    } catch {
      closed = false;
    }
    return fail(code, closed ? message : message.replace(CLOSED, 'nada foi salvo.') + ' ' + SAVE_MSG.notClosedSuffix);
  };
  const unexpected = (message: string): Promise<Failure> => failClosed(ErrorCode.CONTACT_FORM_UNEXPECTED, message);

  // (1) O painel "Nova conversa" (o condutor do contact.ts), a célula "Novo contato" e o formulário.
  const panel = await openNewChatPanel(run, {
    panelWaitMs: o.panelWaitMs, code: ErrorCode.CONTACT_FORM_UNEXPECTED,
    msg: { noButton: SAVE_MSG.noButton, disabled: SAVE_MSG.disabled, noSearch: SAVE_MSG.noPanel },
  });
  if (panel !== null) return panel;
  const cellUntil = Math.min(deadline, pace.now() + (o.cellWaitMs ?? NEW_CONTACT_CELL_WAIT_MS));
  while (page.newContactCell() === null && pace.now() < cellUntil) await pace.sleep(POLL_MS);
  const cell = page.newContactCell();
  if (cell === null) return unexpected(SAVE_MSG.noCell);
  await pause(CLICK_PACE.hoverMs);
  await page.click(cell, pace);
  const formUntil = Math.min(deadline, pace.now() + (o.formWaitMs ?? NEW_CONTACT_FORM_WAIT_MS));
  while (page.readForm() === null && pace.now() < formUntil) await pace.sleep(POLL_MS);
  await pause(TYPING_PACE.lookMs);

  // (2) A estrutura do formulário, o país do número e os campos vazios.
  const snap0 = page.readForm();
  if (snap0 === null) return unexpected(SAVE_MSG.noForm);
  const j0 = judgeForm(snap0, { typed: false });
  if (!j0.ok) return failClosed(j0.code, j0.message);
  const f0 = j0.form;
  const national = nationalPart(o.number, f0.cc);
  if (national === null) return unexpected(SAVE_MSG.countryOther);
  if (f0.first.value !== '' || f0.last.value !== '' || f0.phone.value !== '') return unexpected(SAVE_MSG.notEmpty);

  // (3) A digitação de pessoa: o nome inteiro no campo do nome, a parte nacional no telefone. O sobrenome não é tocado.
  const typingStop = deadline - clickReserve - NEW_CONTACT_SETTLE.minWaitMs;
  const typeField = async (field: FormField<E>, text: string, budgetMs: number): Promise<Failure | null> => {
    if (!(await page.focusField(field.el, pace))) return unexpected(SAVE_MSG.noFocus);
    await pause(TYPING_PACE.startMs);
    const typed = await typeLikePerson(run, text, (ch) => page.insertInto(field.el, ch), { stopAt: typingStop, budgetMs });
    if (typed === 'late') return unexpected(SAVE_MSG.lateTyping);
    if (typed === 'rejected') return unexpected(SAVE_MSG.rejected);
    return null;
  };
  const nameFail = await typeField(f0.first, o.name, NEW_CONTACT_TYPING_BUDGET_MS.name);
  if (nameFail) return nameFail;
  await pause(TYPING_PACE.lookMs);
  const phoneFail = await typeField(f0.phone, national, NEW_CONTACT_TYPING_BUDGET_MS.phone);
  if (phoneFail) return phoneFail;

  /** Uma leitura do formulário depois da digitação: conferida, com os mesmos elementos de antes e o que foi digitado. */
  const check = (snap: FormSnapshot<E> | null): { ok: true; form: CheckedForm<E> } | { ok: false; code: string; message: string; gone?: true } => {
    if (snap === null) return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.formGone, gone: true };
    const j = judgeForm(snap, { typed: true });
    if (!j.ok) return j;
    const f = j.form;
    if (!sameElements(f, f0) || f.cc !== f0.cc) return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.changed };
    if (f.first.value !== o.name || f.last.value !== '' || fieldDigits(f.phone.value) !== national) {
      return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.notTyped };
    }
    return j;
  };

  // (4) Espera assentar: um mínimo e depois duas leituras seguidas iguais (o aviso de já salvo e o botão podem demorar).
  await pace.sleep(NEW_CONTACT_SETTLE.minWaitMs);
  const settleUntil = Math.min(pace.now() + NEW_CONTACT_SETTLE.maxWaitMs, deadline - clickReserve);
  let previous = check(page.readForm());
  let settled: CheckedForm<E> | null = null;
  for (;;) {
    if (!previous.ok && (previous.gone || previous.code === ErrorCode.CONTACT_EXISTS)) break;
    if (pace.now() >= settleUntil) break;
    await pace.sleep(NEW_CONTACT_SETTLE.gapMs);
    const current = check(page.readForm());
    if (previous.ok && current.ok && sameElements(current.form, previous.form) && formKey(current.form) === formKey(previous.form)) {
      settled = current.form;
      break;
    }
    previous = current;
  }
  if (settled === null) {
    if (!previous.ok) return failClosed(previous.code, previous.message);
    return unexpected(pace.now() >= deadline - clickReserve ? SAVE_MSG.late : SAVE_MSG.unstable);
  }
  if (settled.save.disabled) return unexpected(SAVE_MSG.saveDisabled);

  // (5) Relê tudo logo antes do clique: os mesmos elementos, os mesmos valores, o botão habilitado, a mesma conversa.
  await pause(CLICK_PACE.hoverMs);
  const last = check(page.readForm());
  if (!last.ok) return failClosed(last.code, last.message);
  if (!sameElements(last.form, settled) || formKey(last.form) !== formKey(settled)) return unexpected(SAVE_MSG.changed);
  const before = page.conversation();
  if (before === null || before.title === null || !sameChatName(before.title, o.chat)) {
    return failClosed(ErrorCode.CHAT_MISMATCH, SAVE_MSG.chatChanged);
  }
  if (deadline - pace.now() < clickReserve) return unexpected(SAVE_MSG.late);
  const synced = last.form.sync?.checked ?? null;
  const key = chatNameKey(o.name);
  const sameBefore = chatNameKey(before.title) === key;

  // (6) O clique em salvar. Daqui em diante, só o resultado ou CONTACT_SAVE_UNCONFIRMED; nada é tentado de novo.
  state.clicked = true;
  await page.click(last.form.save.el, pace);
  try {
    const waitMs = Math.max(0, Math.min(confirmMs, deadline - pace.now()));
    const opened = await page.waitOpen((t) => chatNameKey(t) === key, () => page.forms() === 0, waitMs, pace);
    const seconds = (waitMs / 1000).toFixed(1);
    if (opened === null) {
      return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, page.forms() > 0 ? SAVE_MSG.unconfirmedForm(seconds) : SAVE_MSG.unconfirmedHeader(seconds));
    }
    if (sameBefore) return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, SAVE_MSG.unconfirmedSame);
    // Salvo: se o painel "Nova conversa" ficou aberto por trás, fecha pelo Voltar (não salva nada).
    if (page.panelOpen()) await run.closePanel();
    return { saved: true, name: cleanText(opened), ...(synced === null ? {} : { synced }) };
  } catch {
    return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, SAVE_MSG.unconfirmed);
  }
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/**
 * Todos os elementos achados por todos os seletores da entrada (o primário e as alternativas, juntos, sem repetir). outermost: um
 * elemento dentro de outro achado não conta à parte (um input dentro do role=switch, um span dentro do botão).
 */
function unionOf(root: ParentNode, e: SelectorEntry, o: { outermost?: boolean } = {}): Element[] {
  const found = new Set<Element>();
  for (const s of selectorList(e)) for (const el of Array.from(root.querySelectorAll(s))) found.add(el);
  const all = [...found];
  return o.outermost ? all.filter((el) => !all.some((other) => other !== el && other.contains(el))) : all;
}

const TITLE_KEYS: ReadonlySet<string> = new Set([...NEW_CONTACT_TITLES].map(foldName));
const SAVE_KEYS: ReadonlySet<string> = new Set([...NEW_CONTACT_SAVE_LABELS].map(foldName));
const EXISTS_KEYS = NEW_CONTACT_EXISTS_TEXTS.map(foldName);
const NOT_ON_WA_KEYS = NEW_CONTACT_NOT_ON_WHATSAPP_TEXTS.map(foldName);

const textKey = (el: Element): string => foldName(cleanText(plainText(el)));

/**
 * Os formulários "Novo contato" montados: pelos seletores do formulário (os de fora) e, sem nenhum, pelo título do cabeçalho de um
 * painel da coluna da esquerda (o pai do cabeçalho, se ele tem só esse cabeçalho).
 */
function formRoots(doc: Document): Element[] {
  const direct = unionOf(doc, NEW_CONTACT_SELECTORS.form, { outermost: true });
  if (direct.length > 0) return direct;
  const host = queryFirst(doc, NEW_CHAT_SELECTORS.host) ?? doc;
  const roots: Element[] = [];
  for (const header of queryAllFirst(host, NEW_CONTACT_SELECTORS.panelHeader)) {
    if (!TITLE_KEYS.has(textKey(header))) continue;
    const parent = header.parentElement;
    if (parent !== null && queryAllFirst(parent, NEW_CONTACT_SELECTORS.panelHeader).length === 1 && !roots.includes(parent)) roots.push(parent);
  }
  return roots;
}

/** Campo em que se digita agora: input/textarea sem disabled nem readonly; contenteditable (o seletor já tira o "false"). */
function isEditable(el: Element): boolean {
  if (el.localName === 'input' || el.localName === 'textarea') {
    const f = el as HTMLInputElement;
    return !f.disabled && !f.readOnly;
  }
  return true;
}

function fieldOf(el: Element): FormField<Element> {
  const value = el.localName === 'input' || el.localName === 'textarea' ? (el as HTMLInputElement).value : plainText(el);
  return { el, value };
}

function switchState(el: Element): boolean | null {
  const aria = el.getAttribute('aria-checked');
  if (aria === 'true') return true;
  if (aria === 'false') return false;
  if (el.localName === 'input' && (el as HTMLInputElement).type === 'checkbox') return (el as HTMLInputElement).checked;
  return null;
}

const isDisabled = (el: Element): boolean => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';

/** Lê o formulário (só memória: os valores e o texto nunca saem do content script). */
export function readFormAt(root: Element): FormSnapshot<Element> {
  const S = NEW_CONTACT_SELECTORS;
  const labelled = unionOf(root, S.save, { outermost: true });
  const byText = unionOf(root, S.button, { outermost: true }).filter((b) => SAVE_KEYS.has(textKey(b)));
  const saves = [...new Set([...labelled, ...byText])];
  const saveEls = saves.filter((el) => !saves.some((other) => other !== el && other.contains(el)));
  const text = textKey(root);
  const isExists = (t: string): boolean => EXISTS_KEYS.some((k) => t.includes(k));
  const isNotOnWa = (t: string): boolean => NOT_ON_WA_KEYS.some((k) => t.includes(k));
  const alerts = unionOf(root, S.alert, { outermost: true }).map(textKey).filter((t) => t !== '' && !isExists(t) && !isNotOnWa(t));
  return {
    firstName: unionOf(root, S.firstName).map(fieldOf),
    lastName: unionOf(root, S.lastName).map(fieldOf),
    phone: unionOf(root, S.phone).map(fieldOf),
    editable: unionOf(root, S.editable).filter(isEditable),
    country: unionOf(root, S.country, { outermost: true }).map((el) => ({
      el, text: cleanText(plainText(el) + ' ' + (el.getAttribute('aria-label') ?? '')),
    })),
    switches: unionOf(root, S.syncSwitch, { outermost: true }).map((el) => ({ el, checked: switchState(el) })),
    save: saveEls.map((el) => ({ el, disabled: isDisabled(el) })),
    exists: isExists(text),
    notOnWhatsApp: isNotOnWa(text),
    alerts: alerts.length,
  };
}

export function domSaveContactPage(doc: Document): SaveContactPage<Element> {
  const one = (): Element | null => {
    const roots = formRoots(doc);
    return roots.length === 1 ? roots[0]! : null;
  };
  return {
    ...domContactPage(doc),
    newContactCell() {
      const d = queryFirst(doc, NEW_CHAT_SELECTORS.drawer);
      const cells = d ? unionOf(d, NEW_CONTACT_SELECTORS.cell, { outermost: true }) : [];
      return cells.length === 1 ? cells[0]! : null;
    },
    forms: () => formRoots(doc).length,
    readForm() {
      const root = one();
      return root === null ? null : readFormAt(root);
    },
    async focusField(el, pace) {
      await humanClick(el, pace);
      if (!el.isConnected) return false;
      (el as HTMLElement).focus();
      return doc.activeElement === el;
    },
    insertInto(el, s) {
      if (doc.activeElement !== el) return false;
      return doc.execCommand('insertText', false, s);
    },
    formBack() {
      const root = one();
      if (root === null) return null;
      const header = queryFirst(root, NEW_CONTACT_SELECTORS.panelHeader);
      return (header ? queryFirst(header, NEW_CONTACT_SELECTORS.back) : null) ?? queryFirst(root, NEW_CONTACT_SELECTORS.back);
    },
  };
}

/**
 * Resposta do content script ao save_contact (só depois de o service worker autorizar o bilhete; não é tool do MCP). Uma operação por
 * aba de cada vez (BUSY). A abertura pelo open_number é consumida aqui (uso único), dê certo ou não.
 */
export async function answerSaveContact(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<SaveContactResult | Failure> {
  const parsed = saveContactContentParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(
      ErrorCode.BAD_REQUEST,
      'Parâmetros inválidos para save_contact (chat: a conversa do envio; number: o número na forma canônica; name: o nome do contato, ' +
        'sem @ nem forma de telefone): nada foi tocado, nenhum contato foi salvo.',
    );
  }
  return exclusive(() => saveContact(domSaveContactPage(doc), pace, { ...parsed.data, opening: takeNumberOpening() }));
}
