// Salvar contato novo (sessões 4.4 e 4.9): o método save_contact da bridge, o último passo do envio aprovado de um rascunho com
// newNumber e saveContact (depois de o send_draft sair e ser verificado). O service worker só o manda depois de autorizar o bilhete
// (SendQueue.authorizeSave), com o número, o nome e o sync tirados da fila de envios, nunca do RPC.
// Como uma pessoa (sessão 4.9, pelo formulário que a sonda ao vivo de 2026-12-22 mostrou): abre "Nova conversa" e pesquisa o número
// exatamente como o open_number (o condutor do painel do contact.ts e a conferência judgeNumber do number.ts: uma só linha solta, de
// quem não está nos contatos, com exatamente os dígitos do número), relê a linha e clica no botão "Adicionar aos contatos" DELA
// (nunca na linha). O formulário abre na coluna da direita com o telefone já preenchido pelo WhatsApp: confere que ele traz exatamente
// a parte nacional do número e que o país é o do número (nunca digita no telefone, nunca escolhe outro país), digita o nome inteiro no
// campo do nome (o sobrenome fica vazio), um caractere por vez (execCommand insertText, sem eventos de tecla, nunca a tecla de
// confirmar), deixa o interruptor "Sincronizar contato com celular" como o envio pede (params.sync: ligado por padrão, decisão do
// usuário de 2026-12-22; desligado só com o opt-out do rascunho), espera o formulário assentar, relê tudo e clica no botão de salvar
// (o "Salvar contato" flutuante, que só aparece depois de um nome digitado). Confirma pelo formulário fechado e pelo cabeçalho da
// conversa com o nome; ou (sessão 4.9, uma conta comercial pode continuar com o nome da empresa no cabeçalho) pelo formulário fechado
// e pelo painel "Nova conversa", que ficou aberto na esquerda com o número na pesquisa, mostrando agora o número como um contato com
// esse nome (confirmSavedInPanel; SUPOSIÇÃO a confirmar ao vivo).
// Falha fechada em tudo: antes do clique em salvar, só devolve CONTACT_FORM_UNEXPECTED, CONTACT_EXISTS, CONTACT_SAVE_NOT_AUTHORIZED,
// CHAT_MISMATCH, CHAT_NOT_OPEN, BAD_REQUEST (e BUSY, do exclusive), e fecha o formulário (pelo "Fechar" do cabeçalho dele e, com um
// nome digitado, pelo "Descartar" do diálogo que o "Fechar" abre) e o painel (pelo Voltar) sem salvar; depois do clique, só o resultado ou CONTACT_SAVE_UNCONFIRMED (pode ter salvo: nunca tenta de novo). As
// mensagens de erro trazem só contagens: nunca o número, o nome nem texto lido da tela. Não loga nada.
// Confiança dos seletores (NEW_CONTACT_SELECTORS, docs/dom-map.md, "Formulário Novo contato"): a estrutura veio da sonda e o botão de
// salvar e o diálogo de descartar foram lidos ao vivo; onde o botão de salvar é montado (dentro do formulário ou só na coluna da
// direita) fica a confirmar no teste ao vivo.
import { ErrorCode, SAVE_CONTACT_CONFIRM_MS, SAVE_CONTACT_DEADLINE_MS, chatNameKey, sameChatName, saveContactContentParamsSchema } from '@zap/shared';
import type { SaveContactResult } from '@zap/shared';
import { takeNumberOpening } from './baseline';
import type { NumberOpening } from './baseline';
import { cleanText, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { isContactSection, searchInPanel, startPanelRun, typeLikePerson } from './contact';
import type { ContactResults, Failure } from './contact';
import { TYPING_PACE } from './draft';
import { exclusive } from './lock';
import { NUMBER_PANEL_MSG, domNumberPage, judgeNumber, numberResultsKey } from './number';
import type { NumberPage } from './number';
import { CLICK_PACE, foldName, humanClick } from './openchat';
import {
  NEW_CHAT_SELECTORS, NEW_CONTACT_DISCARD_LABELS, NEW_CONTACT_DISCARD_TEXTS, NEW_CONTACT_EXISTS_TEXTS, NEW_CONTACT_INFO_TEXTS,
  NEW_CONTACT_INVALID_TEXTS, NEW_CONTACT_NEVER_CLICK_LABELS, NEW_CONTACT_NOT_ON_WHATSAPP_TEXTS, NEW_CONTACT_SAVE_LABELS, NEW_CONTACT_SELECTORS, plainText, queryFirst, readComposerText, selectorList,
} from './selectors';
import type { SelectorEntry } from './selectors';

const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** Quanto esperar o formulário abrir depois do clique em "Adicionar aos contatos" (cortado ao prazo). */
export const NEW_CONTACT_FORM_WAIT_MS = 5_000;
/** Orçamento da digitação do nome; faltando tempo, o resto vai sem pausas (ainda um caractere por vez). */
export const NEW_CONTACT_TYPING_BUDGET_MS = 8_000;
/**
 * Espera do formulário assentar depois de digitar e acertar o interruptor (o aviso de já salvo e o botão de salvar podem mudar um
 * instante depois): no mínimo minWaitMs e, depois, até duas leituras seguidas (com gapMs entre elas) iguais; no máximo maxWaitMs
 * (cortado ao prazo).
 */
export const NEW_CONTACT_SETTLE = { minWaitMs: 1_000, gapMs: 400, maxWaitMs: 4_000 } as const;
/** Quanto esperar o formulário ou o painel reagir a um clique no "Fechar" ou no Voltar, ao fechar sem salvar. */
export const NEW_CONTACT_CLOSE_WAIT_MS = 2_000;
/** Sessão 4.9: quanto esperar o formulário mostrar o nome e o sobrenome vazios (e sem botão de salvar) depois de apagá-los. */
export const NEW_CONTACT_CLEAR_WAIT_MS = 2_000;
/**
 * Quanto o fechamento sem salvar pode passar do prazo do save_contact (SAVE_CONTACT_DEADLINE_MS, 40 s): a bridge espera 45 s
 * (SAVE_CONTACT_RPC_TIMEOUT_MS); sobra folga para a resposta chegar antes dela desistir.
 */
export const NEW_CONTACT_CLOSE_OVERRUN_MS = 2_500;
/** Quanto esperar o botão de salvar aparecer (e o formulário ficar como o esperado) depois de digitar o nome (cortado ao prazo). */
export const NEW_CONTACT_AFTER_TYPING_WAIT_MS = 3_000;
/**
 * Sessão 4.9: a segunda confirmação do salvar (só quando o cabeçalho não passou a mostrar o nome em SAVE_CONTACT_CONFIRM_MS): quanto
 * reler o painel "Nova conversa" (sem digitar nada), no máximo até NEW_CONTACT_CLOSE_OVERRUN_MS depois do prazo (a bridge espera 5 s
 * além dele).
 */
export const NEW_CONTACT_PANEL_CONFIRM_MS = 2_000;
/** Quanto esperar o interruptor mudar depois de um clique nele (cortado ao prazo). São no máximo duas tentativas. */
export const NEW_CONTACT_SWITCH_WAIT_MS = 2_000;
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

/** O interruptor "Sincronizar contato com celular" como lido. */
export interface SwitchRead<E> {
  el: E;
  /** O estado: aria-checked e, no checkbox, checked, os dois iguais; null se não deu para ler ou se discordam. */
  checked: boolean | null;
  /** Onde a pessoa clica para mudá-lo: o próprio interruptor, se ele tem tamanho na tela; senão o rótulo dele; null sem nenhum. */
  target: E | null;
  /** O rótulo dele (exatamente um label com o for no id dele), ou null. */
  label: E | null;
}

/** O que a linha de baixo do telefone ou um aviso diz (o texto nunca sai daqui). */
export type NoteKind = 'empty' | 'info' | 'exists' | 'notOnWhatsApp' | 'invalid' | 'unknown';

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
  /** Os seletores de país, o texto de cada um e os rótulos "País: ... +CC" dentro dele. */
  country: { el: E; text: string; labels: string[] }[];
  switches: SwitchRead<E>[];
  /**
   * Os botões de salvar (o testid do salvar, no formulário ou, sem nenhum lá, na coluna da direita dele), se estão desabilitados e se
   * o aria-label é o esperado (NEW_CONTACT_SAVE_LABELS, e nenhum de NEW_CONTACT_NEVER_CLICK_LABELS).
   */
  save: { el: E; disabled: boolean; labelled: boolean }[];
  /** A linha de baixo do telefone e os avisos: o pior que dizem (empty: nada; info: só o aviso informativo conhecido). */
  note: NoteKind;
  /** Quantos avisos com texto desconhecido (a linha de baixo do telefone e os role=alert / aria-live=assertive). */
  alerts: number;
}

/** O que o save_contact precisa da página: a do painel "Nova conversa" (a do open_number) e o formulário. Fácil de imitar nos testes. */
export interface SaveContactPage<E = unknown> extends NumberPage<E> {
  /** Quantos formulários "Novo contato" estão montados. */
  forms(): number;
  /** O formulário, se há exatamente um montado; senão null. */
  readForm(): FormSnapshot<E> | null;
  /** Clique de pessoa no campo, foco e cursor no fim dele. true só se o foco (e, num editor, o cursor) ficou nele. */
  focusField(el: E, pace: Pace): Promise<boolean>;
  /** Insere texto no campo, só se ele está com o foco (execCommand insertText). false se não está ou recusou. */
  insertInto(el: E, s: string): boolean;
  /**
   * Sessão 4.9: apaga um editor (nome ou sobrenome) que o WhatsApp preencheu, como uma pessoa: clique de pessoa, foco, selecionar tudo
   * dentro dele, execCommand delete. true só se ele ficou vazio.
   */
  clearField(el: E, pace: Pace): Promise<boolean>;
  /** O botão que fecha o formulário sem salvar ("Fechar", no cabeçalho dele), ou null. */
  formBack(): E | null;
  /**
   * Clique de pessoa no botão "Adicionar aos contatos" da linha do número. O único clique do Zap nesse botão: o click da página (o do
   * number.ts) o recusa. false (sem clicar) se el não é esse botão, não está montado ou não está na mesma linha solta que rowTarget
   * (o alvo da linha conferida).
   */
  clickAddContact(el: E, rowTarget: E, pace: Pace): Promise<boolean>;
  /** Quantos diálogos (role=alertdialog) estão abertos na página. */
  dialogs(): number;
  /**
   * O "Descartar" do diálogo "Deseja descartar as mudanças?": só com exatamente um diálogo aberto, com o texto conhecido
   * (NEW_CONTACT_DISCARD_TEXTS) e exatamente um botão de NEW_CONTACT_DISCARD_LABELS; senão null (nada é clicado num diálogo
   * desconhecido).
   */
  discardButton(): E | null;
}

/** O formulário conferido: exatamente os campos mapeados, um país com um código, um interruptor legível, um botão de salvar. */
export interface CheckedForm<E> {
  first: FormField<E>;
  last: FormField<E>;
  phone: FormField<E>;
  country: E;
  /** O código do país, só os dígitos (sem o +). */
  cc: string;
  sync: SwitchRead<E> & { checked: boolean };
  /** O botão de salvar: null antes de digitar (ele só aparece com um nome); exatamente um depois. */
  save: { el: E; disabled: boolean } | null;
  /** A linha de baixo do telefone mostra o aviso informativo conhecido. */
  info: boolean;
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
  search: (message: string): string => message + ' Nenhum contato foi salvo.',
  searchNotClosed: 'A pesquisa do número no painel "Nova conversa" falhou antes de abrir o formulário "Novo contato": nenhum contato foi ' +
    'salvo.',
  numberIsContact: 'A pesquisa do número no painel "Nova conversa" mostra o número como um contato salvo: ' + CLOSED,
  numberRow: 'A pesquisa do número no painel "Nova conversa" não mostrou exatamente uma linha com o número (nenhuma, mais de uma, ' +
    'ilegível, longa demais ou a lista incompleta); ' + CLOSED,
  notLoose: 'A linha do número no painel "Nova conversa" não está sozinha sob o cabeçalho de quem não está nos contatos, ou não tem ' +
    'exatamente um botão de adicionar aos contatos; ' + CLOSED,
  rowChanged: 'Os resultados da pesquisa do número mudaram antes do clique em adicionar aos contatos; ' + CLOSED,
  noForm: 'O formulário "Novo contato" não apareceu como esperado depois do clique em adicionar aos contatos (nenhum ou mais de um): ' +
    'nada foi digitado; ' + CLOSED,
  fields: (first: number, last: number, phone: number): string =>
    'O formulário "Novo contato" não tem os campos esperados (nome: ' + first + ', sobrenome: ' + last + ', telefone: ' + phone +
    '; o esperado é um de cada); ' + CLOSED,
  sameField: 'O formulário "Novo contato" mostra o mesmo campo para mais de uma coisa (nome, sobrenome, telefone); ' + CLOSED,
  extraFields: (n: number): string =>
    'O formulário "Novo contato" tem ' + n + ' campo(s) de texto (o esperado são 3: nome, sobrenome e telefone); ' + CLOSED,
  country: (n: number): string => 'O formulário "Novo contato" tem ' + n + ' seletor(es) de país (o esperado é 1); ' + CLOSED,
  countryCode: (n: number): string =>
    'O seletor de país do formulário mostra ' + n + ' código(s) de país (o esperado é 1); ' + CLOSED,
  countryLabel: (n: number): string =>
    'O seletor de país do formulário tem ' + n + ' rótulo(s) de país com exatamente um código (o esperado é 1, com o mesmo código do ' +
    'texto); ' + CLOSED,
  countryOther: 'O país escolhido no formulário não é o do número (o número não começa com o código que o formulário mostra, ou sobra ' +
    'pouco depois dele); ' + CLOSED + ' Escolher outro país ainda não é feito pelo Zap: salve o contato à mão.',
  phone: 'O telefone que o formulário "Novo contato" trouxe preenchido não é o número da conversa (vazio ou com outros dígitos); ' +
    CLOSED,
  switches: (n: number): string =>
    'O formulário "Novo contato" tem ' + n + ' interruptor(es) (o esperado é 1, o de sincronizar com o celular); ' + CLOSED,
  switchUnreadable: 'Não deu para ler o estado do interruptor de sincronizar com o celular (as duas marcas dele não concordam); ' + CLOSED,
  switchNoTarget: 'Não achei onde clicar no interruptor de sincronizar com o celular (sem tamanho na tela e sem exatamente um rótulo); ' +
    CLOSED,
  switchStuck: 'O interruptor de sincronizar com o celular não ficou como o envio pede depois de clicado (no máximo 2 tentativas); ' +
    CLOSED,
  switchChanged: 'O interruptor de sincronizar com o celular mudou depois de acertado; ' + CLOSED,
  saveButtons: (n: number): string =>
    'O formulário "Novo contato" tem ' + n + ' botão(ões) de salvar depois de digitar o nome (o esperado é 1); ' + CLOSED,
  saveEarly: (n: number): string =>
    'O formulário "Novo contato" já mostrava ' + n + ' botão(ões) de salvar antes de eu digitar o nome (o esperado é nenhum); ' + CLOSED,
  saveLabel: 'O botão de salvar do formulário "Novo contato" não tem o rótulo esperado; ' + CLOSED,
  notEmpty: 'O nome ou o sobrenome do formulário "Novo contato" não estava vazio antes de eu digitar; ' + CLOSED,
  notCleared: 'O nome ou o sobrenome do formulário "Novo contato" veio preenchido pelo WhatsApp e não ficou vazio depois de eu apagá-lo; ' +
    CLOSED,
  noFocus: 'Não consegui pôr o foco no campo do nome do formulário "Novo contato"; ' + CLOSED,
  rejected: 'O campo do nome do formulário "Novo contato" não aceitou o texto; ' + CLOSED,
  lateTyping: 'O tempo acabou enquanto eu digitava no formulário "Novo contato" (página lenta?); ' + CLOSED,
  notTyped: 'O formulário "Novo contato" não ficou com o que eu digitei (o nome não confere, o sobrenome não ficou vazio ou o ' +
    'telefone mudou); ' + CLOSED,
  formGone: 'O formulário "Novo contato" fechou antes de eu conferir; nada foi salvo (confira a tela).',
  unstable: 'O formulário "Novo contato" não parou de mudar depois da digitação; ' + CLOSED,
  exists: 'O formulário avisa que esse número já está nos contatos: ' + CLOSED,
  notOnWhatsApp: 'O formulário avisa que esse número não tem WhatsApp (não era o esperado: a mensagem acabou de ir para ele); ' + CLOSED,
  invalid: 'O formulário avisa que o número é inválido (não era o esperado: a mensagem acabou de ir para ele); ' + CLOSED,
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
    'Cliquei em salvar e o formulário fechou, mas o cabeçalho da conversa não passou a mostrar o nome em ' + s + ' s (nem o painel ' +
    '"Nova conversa" mostrou o número como esse contato): pode ter salvo. Confira os contatos no WhatsApp antes de tentar de novo (o ' +
    'Zap não tenta de novo).',
  unconfirmedSame: 'Cliquei em salvar, mas o cabeçalho da conversa já mostrava esse nome antes: não dá para confirmar que salvou. ' +
    'Confira os contatos no WhatsApp antes de tentar de novo (o Zap não tenta de novo).',
  unconfirmed: 'Cliquei em salvar, mas algo falhou na confirmação: pode ter salvo. Confira os contatos no WhatsApp antes de tentar de ' +
    'novo (o Zap não tenta de novo).',
} as const;

type Judged<E> = { ok: true; form: CheckedForm<E> } | { ok: false; code: string; message: string };

/**
 * Sessão 4.9, a segunda confirmação do salvar (SUPOSIÇÃO a confirmar ao vivo: o que o painel "Nova conversa" mostra depois de salvar
 * não foi visto). Numa conta comercial, o cabeçalho da conversa pode continuar com o nome da empresa depois de salvar. O painel "Nova
 * conversa" fica aberto na esquerda com o número na pesquisa; relido sem digitar nada, ele confirma o salvar só se: a pesquisa ainda é
 * exatamente o número; a lista está inteira e assentada (nem pendente, nem incompleta, nem com linha ilegível); não há mais nada solto
 * (nem a linha nem o cabeçalho de quem não está nos contatos); e há exatamente uma linha na lista (fora a "(você)"), na seção de
 * contatos (numa lista sem cabeçalho, todas são; com cabeçalhos, sob um de contatos), cujo título é o nome salvo (chatNameKey). Devolve
 * o título dessa linha, ou null.
 */
export function confirmSavedInPanel<E>(results: ContactResults<E> | null, search: string | null, number: string, name: string): string | null {
  if (results === null || search !== number || !results.complete || results.pending === true) return null;
  const items = results.items;
  if (items.some((i) => i.loose === true)) return null;
  let inContacts = !items.some((i) => i.kind === 'header');
  const rows: { title: string | null; inContacts: boolean }[] = [];
  for (const item of items) {
    if (item.kind === 'header') {
      inContacts = isContactSection(item.text);
      continue;
    }
    if (item.self) continue;
    rows.push({ title: item.title, inContacts });
  }
  const [row] = rows;
  if (rows.length !== 1 || row === undefined || row.title === null || !row.inContacts) return null;
  return chatNameKey(row.title) === chatNameKey(name) ? row.title : null;
}

/**
 * Os códigos de país que o seletor mostra ("+55", "BR +55", "País: Brasil +55"): só os dígitos, sem repetição. Exatamente um vale.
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

const fold = (s: string): string => foldName(cleanText(s));
const INFO_KEYS: ReadonlySet<string> = new Set(NEW_CONTACT_INFO_TEXTS.map(fold));
const EXISTS_KEYS = NEW_CONTACT_EXISTS_TEXTS.map(fold);
const NOT_ON_WA_KEYS = NEW_CONTACT_NOT_ON_WHATSAPP_TEXTS.map(fold);
const INVALID_KEYS = NEW_CONTACT_INVALID_TEXTS.map(fold);
const SAVE_KEYS: ReadonlySet<string> = new Set([...NEW_CONTACT_SAVE_LABELS].map(fold));

/**
 * O que um texto da linha de baixo do telefone ou de um aviso diz. O aviso informativo conhecido só vale INTEIRO (igualdade, nunca
 * "contém"); os de erro são procurados como trechos (qualquer um derruba a operação, só o código muda). Só esses elementos são lidos,
 * nunca o formulário inteiro: o nome digitado (dado do usuário) não está neles e não muda o resultado, qualquer que seja.
 */
export function noteKind(text: string): NoteKind {
  const key = fold(text);
  if (key === '') return 'empty';
  if (INFO_KEYS.has(key)) return 'info';
  if (EXISTS_KEYS.some((k) => key.includes(k))) return 'exists';
  if (NOT_ON_WA_KEYS.some((k) => key.includes(k))) return 'notOnWhatsApp';
  if (INVALID_KEYS.some((k) => key.includes(k))) return 'invalid';
  return 'unknown';
}

/**
 * Confere a estrutura do formulário: os avisos primeiro (o de já salvo é CONTACT_EXISTS), depois os campos, o país (o texto e o
 * rótulo do seletor com o mesmo código), o interruptor (exatamente um, legível) e o botão de salvar: nenhum antes de digitar o nome
 * (typed false: ele só aparece com um nome), exatamente um, com o rótulo esperado, depois. Não confere os valores nem se o botão está
 * habilitado (quem chama, na hora certa).
 */
export function judgeForm<E>(f: FormSnapshot<E>, o: { typed: boolean; allowSave?: boolean }): Judged<E> {
  const no = (code: string, message: string): Judged<E> => ({ ok: false, code, message });
  if (f.note === 'exists') return no(ErrorCode.CONTACT_EXISTS, SAVE_MSG.exists);
  if (f.note === 'notOnWhatsApp') return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.notOnWhatsApp);
  if (f.note === 'invalid') return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.invalid);
  if (f.alerts > 0 || f.note === 'unknown') return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.alerts(Math.max(1, f.alerts)));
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
  const labelled = country.labels.filter((l) => countryCodes(l).length === 1);
  if (country.labels.length !== 1 || labelled.length !== 1) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.countryLabel(labelled.length));
  if (countryCodes(labelled[0]!)[0] !== cc) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.countryLabel(0));
  const [sync] = f.switches;
  if (f.switches.length !== 1 || !sync) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.switches(f.switches.length));
  if (sync.checked === null) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.switchUnreadable);
  let save: { el: E; disabled: boolean } | null = null;
  // Sessão 4.9 (ao vivo, depois do envio a uma conta comercial): o WhatsApp pode abrir o formulário com o nome e o sobrenome já
  // preenchidos (do nome da empresa), e aí o botão de salvar já existe antes de digitar. Só nesse caso ele vale antes da digitação:
  // no máximo um, com o rótulo esperado (o Zap apaga os campos antes de digitar o nome; nunca clica nele antes disso).
  // allowSave: logo depois de apagar o nome preenchido, o botão pode demorar a sumir (ou não sumir): no máximo um, com o rótulo.
  const prefilled = first.value !== '' || last.value !== '' || o.allowSave === true;
  if (!o.typed && !prefilled) {
    if (f.save.length > 0) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.saveEarly(f.save.length));
  } else if (!o.typed) {
    const [one] = f.save;
    if (f.save.length > 1) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.saveButtons(f.save.length));
    if (one !== undefined && !one.labelled) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.saveLabel);
  } else {
    const [one] = f.save;
    if (f.save.length !== 1 || !one) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.saveButtons(f.save.length));
    if (!one.labelled) return no(ErrorCode.CONTACT_FORM_UNEXPECTED, SAVE_MSG.saveLabel);
    save = { el: one.el, disabled: one.disabled };
  }
  return {
    ok: true,
    form: { first, last, phone, country: country.el, cc, sync: { ...sync, checked: sync.checked }, save, info: f.note === 'info' },
  };
}

/** Forma comparável do formulário conferido (valores, país, interruptor, botão, aviso informativo). Fica só na memória. */
function formKey<E>(c: CheckedForm<E>): string {
  return JSON.stringify([c.first.value, c.last.value, c.phone.value, c.cc, c.sync.checked, c.save?.disabled ?? 'none', c.info]);
}

/** Os mesmos elementos (campos, país, interruptor e botão) nas duas leituras. */
function sameElements<E>(a: CheckedForm<E>, b: CheckedForm<E>): boolean {
  return a.first.el === b.first.el && a.last.el === b.last.el && a.phone.el === b.phone.el && a.country === b.country &&
    a.sync.el === b.sync.el && (a.save === null || b.save === null || a.save.el === b.save.el);
}

export interface SaveContactOptions {
  /** A conversa em que o envio saiu (o typed.chat do type_draft). */
  chat: string;
  /** O número canônico (da fila de envios). */
  number: string;
  /** O nome do contato (da fila de envios). */
  name: string;
  /**
   * Sessão 4.9: o interruptor "Sincronizar contato com celular" ligado (true) ou desligado (false), como o service worker o tirou da
   * fila de envios (o padrão é SYNC_CONTACT_WITH_PHONE_DEFAULT, do @zap/shared, lá; aqui só se segue o que veio).
   */
  sync: boolean;
  /** A abertura pelo open_number, já consumida (baseline.ts). */
  opening: NumberOpening | null;
  deadlineMs?: number;
  panelWaitMs?: number;
  formWaitMs?: number;
  switchWaitMs?: number;
  confirmMs?: number;
}

/** O estado da operação, para a falha inesperada (uma exceção): se o salvar já foi clicado e como fechar o formulário. */
interface SaveState {
  clicked: boolean;
  closeAll: (() => Promise<boolean>) | null;
}

/**
 * save_contact: confere a conversa (sem tocar em nada), pesquisa o número no painel, clica no "Adicionar aos contatos" da linha dele,
 * confere o formulário e o telefone preenchido, digita o nome, acerta o interruptor, espera assentar, relê e clica em salvar; confirma
 * pelo formulário fechado e pelo cabeçalho com o nome. Uma exceção no meio não escapa: antes do clique em salvar vira
 * CONTACT_FORM_UNEXPECTED (com o formulário e o painel fechados), depois dele CONTACT_SAVE_UNCONFIRMED.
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

type Checked<E> = { ok: true; form: CheckedForm<E> } | { ok: false; code: string; message: string; gone?: true };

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
  const wanted = o.sync;

  /**
   * Fecha o formulário (pelo "Fechar" dele) e o painel (pelo Voltar); nunca salva. Com um nome digitado, o "Fechar" abre o diálogo
   * "Deseja descartar as mudanças?": só nele, conhecido, clica no "Descartar" (uma vez só); num diálogo desconhecido não clica nada.
   * true se o formulário, o painel e o diálogo ficaram fechados.
   */
  const closeAll = async (): Promise<boolean> => {
    let discarded = false;
    // Revisão da sessão 4.9: fechar não passa muito do prazo (a bridge espera SAVE_CONTACT_RPC_TIMEOUT_MS, 5 s além dele; sem resposta,
    // o fluxo de envio diria "pode ter salvo" sem que nada tenha sido clicado).
    const closeStop = deadline + NEW_CONTACT_CLOSE_OVERRUN_MS;
    for (let i = 0; i < 5 && pace.now() < closeStop; i++) {
      const forms = page.forms();
      const panel = page.panelOpen();
      const dialogs = page.dialogs();
      let target: E | null;
      if (dialogs > 0) {
        target = discarded ? null : page.discardButton();
        discarded = true;
      } else {
        target = forms > 0 ? page.formBack() : panel ? page.backButton() : null;
      }
      if (target === null) break;
      await pause(CLICK_PACE.hoverMs);
      await page.click(target, pace);
      const until = Math.min(pace.now() + NEW_CONTACT_CLOSE_WAIT_MS, closeStop);
      while (page.forms() === forms && page.panelOpen() === panel && page.dialogs() === dialogs && pace.now() < until) await pace.sleep(POLL_MS);
      // Depois do "Descartar", o diálogo e o formulário fecham juntos (ou um depois do outro): espera os dois.
      while (dialogs > 0 && (page.dialogs() > 0 || page.forms() > 0) && pace.now() < until) await pace.sleep(POLL_MS);
    }
    return page.forms() === 0 && !page.panelOpen() && page.dialogs() === 0;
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

  // (1) O painel "Nova conversa" e o número digitado na pesquisa dele, exatamente como o open_number (o condutor do contact.ts).
  const settled = await searchInPanel(run, o.number, { panelWaitMs: o.panelWaitMs, key: numberResultsKey, msg: NUMBER_PANEL_MSG });
  if ('ok' in settled) {
    // O condutor já tentou fechar o painel; o código vira o do save_contact (o fluxo de envio só conhece os dele antes do clique).
    let closed = page.forms() === 0 && !page.panelOpen();
    if (!closed) closed = await closeAll().catch(() => false);
    // Revisão da sessão 4.9: a mensagem do condutor diz que fechou o painel; se não fechou, vai a genérica com o aviso.
    return fail(ErrorCode.CONTACT_FORM_UNEXPECTED, closed ? SAVE_MSG.search(settled.error.message) : SAVE_MSG.searchNotClosed + ' ' + SAVE_MSG.notClosedSuffix);
  }

  // (2) A mesma conferência do open_number (judgeNumber) e, além dela, a linha solta (sob o cabeçalho de quem não está nos contatos)
  // com exatamente um botão "Adicionar aos contatos".
  const verdict = judgeNumber(settled, o.number);
  if (!verdict.ok) {
    return verdict.code === ErrorCode.NUMBER_IS_CONTACT ? failClosed(ErrorCode.CONTACT_EXISTS, SAVE_MSG.numberIsContact) : unexpected(SAVE_MSG.numberRow);
  }
  const candidate = verdict.candidate;
  if (!candidate.loose || candidate.addContact === null) return unexpected(SAVE_MSG.notLoose);
  await pause(CLICK_PACE.hoverMs);

  // (3) Relê logo antes do clique: a mesma linha, sozinha, com o mesmo título e a mesma linha de baixo, e a mesma pesquisa. O clique é
  // no botão da linha relida, nunca na linha (clicar na linha abriria a conversa).
  const fresh = page.results();
  const again = fresh === null ? null : judgeNumber(fresh, o.number);
  if (
    again === null || !again.ok || again.candidate.title !== candidate.title || again.candidate.subtitle !== candidate.subtitle ||
    page.searchValue() !== o.number
  ) {
    return unexpected(SAVE_MSG.rowChanged);
  }
  const add = again.candidate.addContact;
  if (!again.candidate.loose || add === null) return unexpected(SAVE_MSG.notLoose);
  if (!(await page.clickAddContact(add, again.candidate.el, pace))) return unexpected(SAVE_MSG.rowChanged);
  const formUntil = Math.min(deadline, pace.now() + (o.formWaitMs ?? NEW_CONTACT_FORM_WAIT_MS));
  while (page.readForm() === null && pace.now() < formUntil) await pace.sleep(POLL_MS);
  await pause(TYPING_PACE.lookMs);

  // (4) A estrutura do formulário, o país do número, o telefone já preenchido com a parte nacional e o nome e o sobrenome vazios.
  const snap0 = page.readForm();
  if (snap0 === null) return unexpected(SAVE_MSG.noForm);
  const j0 = judgeForm(snap0, { typed: false });
  if (!j0.ok) return failClosed(j0.code, j0.message);
  let f0 = j0.form;
  const national = nationalPart(o.number, f0.cc);
  if (national === null) return unexpected(SAVE_MSG.countryOther);
  // O WhatsApp preenche o telefone com o número da linha; o Zap nunca digita nele. Vazio ou outros dígitos: não é o formulário certo.
  if (fieldDigits(f0.phone.value) !== national) return unexpected(SAVE_MSG.phone);
  // Sessão 4.9 (ao vivo): o nome e o sobrenome podem vir preenchidos pelo WhatsApp (o nome de uma conta comercial). Como uma pessoa,
  // cada campo com texto é apagado (clique, selecionar tudo, apagar) e conferido vazio; depois o formulário tem que ficar com os dois
  // vazios, os mesmos elementos e o mesmo telefone (o botão de salvar pode continuar lá: nunca é clicado antes da digitação e das
  // conferências do fim). Só então o nome é digitado.
  if (f0.first.value !== '' || f0.last.value !== '') {
    for (const field of [f0.first, f0.last]) {
      if (field.value === '') continue;
      await pause(CLICK_PACE.hoverMs);
      if (!(await page.clearField(field.el, pace))) return unexpected(SAVE_MSG.notCleared);
    }
    const prev = f0;
    const clearUntil = Math.min(pace.now() + NEW_CONTACT_CLEAR_WAIT_MS, deadline - clickReserve);
    const cleared = (): CheckedForm<E> | null => {
      const snap = page.readForm();
      const j = snap === null ? null : judgeForm(snap, { typed: false, allowSave: true });
      if (j === null || !j.ok) return null;
      const f = j.form;
      const same = f.first.el === prev.first.el && f.last.el === prev.last.el && f.phone.el === prev.phone.el && f.country === prev.country;
      return same && f.first.value === '' && f.last.value === '' && f.phone.value === prev.phone.value && f.cc === prev.cc
        ? { ...f, save: null } : null;
    };
    let after = cleared();
    while (after === null && pace.now() < clearUntil) {
      await pace.sleep(POLL_MS);
      after = cleared();
    }
    if (after === null) return unexpected(SAVE_MSG.notCleared);
    f0 = after;
  }

  /**
   * Uma leitura do formulário depois da digitação: conferida (com exatamente um botão de salvar), com os mesmos elementos de antes, o
   * nome digitado, o sobrenome vazio, o telefone igual ao preenchido e, com syncSet, o interruptor como o envio pede.
   */
  const check = (snap: FormSnapshot<E> | null, syncSet: boolean): Checked<E> => {
    if (snap === null) return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.formGone, gone: true };
    const j = judgeForm(snap, { typed: true });
    if (!j.ok) return j;
    const f = j.form;
    if (!sameElements(f, f0) || f.cc !== f0.cc) return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.changed };
    if (f.first.value !== o.name || f.last.value !== '' || f.phone.value !== f0.phone.value || fieldDigits(f.phone.value) !== national) {
      return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.notTyped };
    }
    if (syncSet && f.sync.checked !== wanted) return { ok: false, code: ErrorCode.CONTACT_FORM_UNEXPECTED, message: SAVE_MSG.switchChanged };
    return j;
  };

  // (5) A digitação de pessoa: o nome inteiro no campo do nome (um editor Lexical). O sobrenome e o telefone não são tocados.
  const typingStop = deadline - clickReserve - NEW_CONTACT_SETTLE.minWaitMs;
  if (!(await page.focusField(f0.first.el, pace))) return unexpected(SAVE_MSG.noFocus);
  await pause(TYPING_PACE.startMs);
  const typed = await typeLikePerson(run, o.name, (ch) => page.insertInto(f0.first.el, ch), { stopAt: typingStop, budgetMs: NEW_CONTACT_TYPING_BUDGET_MS });
  if (typed === 'late') return unexpected(SAVE_MSG.lateTyping);
  if (typed === 'rejected') return unexpected(SAVE_MSG.rejected);
  // O botão de salvar só aparece com um nome digitado: espera (curto) a leitura conferida.
  await pause(TYPING_PACE.lookMs);
  const typedUntil = Math.min(pace.now() + NEW_CONTACT_AFTER_TYPING_WAIT_MS, deadline - clickReserve);
  let afterTyping = check(page.readForm(), false);
  while (!afterTyping.ok && !afterTyping.gone && afterTyping.code !== ErrorCode.CONTACT_EXISTS && pace.now() < typedUntil) {
    await pace.sleep(POLL_MS);
    afterTyping = check(page.readForm(), false);
  }
  if (!afterTyping.ok) return failClosed(afterTyping.code, afterTyping.message);

  // (6) O interruptor "Sincronizar contato com celular": se não está como o envio pede, um clique de pessoa nele (no próprio
  // interruptor, ou no rótulo dele se ele não tem tamanho na tela) e a espera dele mudar; no máximo mais uma tentativa, no rótulo.
  // Ainda diferente (ou ilegível): nada é salvo.
  const switchWait = o.switchWaitMs ?? NEW_CONTACT_SWITCH_WAIT_MS;
  let sw = afterTyping.form.sync;
  for (let attempt = 0; sw.checked !== wanted && attempt < 2; attempt++) {
    const target = attempt === 0 ? sw.target : sw.label;
    if (target === null) return unexpected(attempt === 0 ? SAVE_MSG.switchNoTarget : SAVE_MSG.switchStuck);
    await pause(CLICK_PACE.hoverMs);
    await page.click(target, pace);
    const until = Math.min(pace.now() + switchWait, deadline - clickReserve);
    let now = check(page.readForm(), false);
    while (pace.now() < until && !(now.ok && now.form.sync.checked === wanted)) {
      await pace.sleep(POLL_MS);
      now = check(page.readForm(), false);
    }
    // Um estado que não dá para ler (as duas marcas discordando) depois da espera, ou o formulário mudando: falha, sem outro clique.
    if (!now.ok) return failClosed(now.code, now.message);
    sw = now.form.sync;
  }
  if (sw.checked !== wanted) return unexpected(SAVE_MSG.switchStuck);

  // (7) Espera assentar: um mínimo e depois duas leituras seguidas iguais (o aviso de já salvo e o botão podem demorar).
  await pace.sleep(NEW_CONTACT_SETTLE.minWaitMs);
  const settleUntil = Math.min(pace.now() + NEW_CONTACT_SETTLE.maxWaitMs, deadline - clickReserve);
  let previous = check(page.readForm(), true);
  let stable: CheckedForm<E> | null = null;
  for (;;) {
    if (!previous.ok && (previous.gone || previous.code === ErrorCode.CONTACT_EXISTS)) break;
    if (pace.now() >= settleUntil) break;
    await pace.sleep(NEW_CONTACT_SETTLE.gapMs);
    const current = check(page.readForm(), true);
    if (previous.ok && current.ok && sameElements(current.form, previous.form) && formKey(current.form) === formKey(previous.form)) {
      stable = current.form;
      break;
    }
    previous = current;
  }
  if (stable === null) {
    if (!previous.ok) return failClosed(previous.code, previous.message);
    return unexpected(pace.now() >= deadline - clickReserve ? SAVE_MSG.late : SAVE_MSG.unstable);
  }
  const saveButton = stable.save;
  if (saveButton === null) return unexpected(SAVE_MSG.saveButtons(0));
  if (saveButton.disabled) return unexpected(SAVE_MSG.saveDisabled);

  // (8) Relê tudo logo antes do clique: os mesmos elementos, os mesmos valores, o interruptor igual, o botão habilitado, a mesma conversa.
  await pause(CLICK_PACE.hoverMs);
  const last = check(page.readForm(), true);
  if (!last.ok) return failClosed(last.code, last.message);
  if (!sameElements(last.form, stable) || formKey(last.form) !== formKey(stable)) return unexpected(SAVE_MSG.changed);
  const before = page.conversation();
  if (before === null || before.title === null || !sameChatName(before.title, o.chat)) {
    return failClosed(ErrorCode.CHAT_MISMATCH, SAVE_MSG.chatChanged);
  }
  if (deadline - pace.now() < clickReserve) return unexpected(SAVE_MSG.late);
  const synced = last.form.sync.checked;
  const key = chatNameKey(o.name);
  const sameBefore = chatNameKey(before.title) === key;

  // (9) O clique em salvar. Daqui em diante, só o resultado ou CONTACT_SAVE_UNCONFIRMED; nada é tentado de novo.
  state.clicked = true;
  await page.click(saveButton.el, pace);
  try {
    const waitMs = Math.max(0, Math.min(confirmMs, deadline - pace.now()));
    const opened = await page.waitOpen((t) => chatNameKey(t) === key, () => page.forms() === 0, waitMs, pace);
    const seconds = (waitMs / 1000).toFixed(1);
    if (opened === null || sameBefore) {
      if (page.forms() > 0) return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, SAVE_MSG.unconfirmedForm(seconds));
      // Sessão 4.9 (SUPOSIÇÃO a confirmar ao vivo): uma conta comercial pode continuar com o nome da empresa no cabeçalho. A segunda
      // confirmação relê o painel "Nova conversa" que ficou aberto na esquerda, sem digitar nada (confirmSavedInPanel), por pouco tempo.
      const until = Math.min(pace.now() + NEW_CONTACT_PANEL_CONFIRM_MS, deadline + NEW_CONTACT_CLOSE_OVERRUN_MS);
      let saved = confirmSavedInPanel(page.results(), page.searchValue(), o.number, o.name);
      while (saved === null && page.panelOpen() && page.forms() === 0 && pace.now() < until) {
        await pace.sleep(POLL_MS);
        saved = confirmSavedInPanel(page.results(), page.searchValue(), o.number, o.name);
      }
      // Revisão da sessão 4.9: o cabeçalho que já mostrava o nome antes (sameBefore: o nome escolhido é o da empresa) também tenta o
      // painel; sem confirmação, a mensagem de antes.
      if (saved === null || page.forms() > 0) {
        return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, opened !== null && sameBefore ? SAVE_MSG.unconfirmedSame : SAVE_MSG.unconfirmedHeader(seconds));
      }
      // Salvo: o painel é fechado pelo Voltar (não salva nada).
      await run.closePanel();
      return { saved: true, name: cleanText(saved), synced };
    }
    // Salvo: o painel "Nova conversa" que ficou aberto na esquerda é fechado pelo Voltar (não salva nada).
    if (page.panelOpen()) await run.closePanel();
    return { saved: true, name: cleanText(opened), synced };
  } catch {
    return fail(ErrorCode.CONTACT_SAVE_UNCONFIRMED, SAVE_MSG.unconfirmed);
  }
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/** Em ordem de documento. */
function inDocumentOrder(els: Element[]): Element[] {
  return [...els].sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & 4 /* DOCUMENT_POSITION_FOLLOWING */ ? -1 : 1));
}

/**
 * Todos os elementos achados por todos os seletores da entrada (o primário e as alternativas, juntos, sem repetir), em ordem de
 * documento. outermost: um elemento dentro de outro achado não conta à parte (um span dentro do botão).
 */
function unionOf(root: ParentNode, e: SelectorEntry, o: { outermost?: boolean } = {}): Element[] {
  const found = new Set<Element>();
  for (const s of selectorList(e)) for (const el of Array.from(root.querySelectorAll(s))) found.add(el);
  const all = inDocumentOrder([...found]);
  return o.outermost ? all.filter((el) => !all.some((other) => other !== el && other.contains(el))) : all;
}

const textOf = (el: Element): string => cleanText(plainText(el));

/** Os formulários "Novo contato" montados (o testid save-contact-drawer da sonda), em qualquer lugar da página. */
function formRoots(doc: Document): Element[] {
  return unionOf(doc, NEW_CONTACT_SELECTORS.form, { outermost: true });
}

/** Campo em que se digita agora: input/textarea sem disabled nem readonly; contenteditable (o seletor já tira o "false"). */
function isEditable(el: Element): boolean {
  if (el.localName === 'input' || el.localName === 'textarea') {
    const f = el as HTMLInputElement;
    return !f.disabled && !f.readOnly;
  }
  return true;
}

/** O valor de um campo: o de um input/textarea, ou o texto de um editor Lexical como a pessoa o vê (vazio, `<p><br></p>`, é ''). */
function fieldOf(el: Element): FormField<Element> {
  const value = el.localName === 'input' || el.localName === 'textarea' ? (el as HTMLInputElement).value : readComposerText(el);
  return { el, value };
}

/**
 * O estado do interruptor: o aria-checked e, num input checkbox, o checked; os que existem têm que concordar. null: nenhum dos dois
 * legível, um aria-checked que não é true/false, ou os dois discordando (o React ainda não redesenhou: quem chama espera).
 */
function switchState(el: Element): boolean | null {
  const states: boolean[] = [];
  const aria = el.getAttribute('aria-checked');
  if (aria !== null) {
    if (aria !== 'true' && aria !== 'false') return null;
    states.push(aria === 'true');
  }
  if (el.localName === 'input' && (el as HTMLInputElement).type === 'checkbox') states.push((el as HTMLInputElement).checked);
  if (states.length === 0 || states.some((s) => s !== states[0])) return null;
  return states[0]!;
}

/** O elemento tem tamanho na tela (dá para pôr o ponteiro nele). */
function hasBox(el: Element): boolean {
  if (el.hasAttribute('hidden')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function readSwitch(root: Element, el: Element): SwitchRead<Element> {
  const id = el.getAttribute('id') ?? '';
  const labels = id === '' ? [] : unionOf(root, NEW_CONTACT_SELECTORS.switchLabel).filter((l) => l.getAttribute('for') === id);
  const label = labels.length === 1 ? labels[0]! : null;
  // Um checkbox escondido (sem tamanho) não recebe o ponteiro de uma pessoa: ela clica no rótulo, que o liga ou desliga.
  return { el, checked: switchState(el), target: hasBox(el) ? el : label, label };
}

const isDisabled = (el: Element): boolean => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';

const NEVER_KEYS: ReadonlySet<string> = new Set([...NEW_CONTACT_NEVER_CLICK_LABELS].map(fold));
const DISCARD_TEXT_KEYS: ReadonlySet<string> = new Set(NEW_CONTACT_DISCARD_TEXTS.map(fold));
const DISCARD_KEYS: ReadonlySet<string> = new Set([...NEW_CONTACT_DISCARD_LABELS].map(fold));

/**
 * Os botões de salvar (o testid save-contact-btn, lido ao vivo). Ele é flutuante e onde é montado (dentro do formulário ou só na
 * coluna da direita) fica a confirmar ao vivo: por isso são contados na coluna da direita que contém o formulário (o formulário e o
 * que estiver em volta dele nela) e, sem ela, só no formulário; nunca no documento inteiro. Exatamente um no total vale. labelled:
 * o aria-label é de NEW_CONTACT_SAVE_LABELS e nem o rótulo nem o texto são de um botão que nunca se clica.
 */
function readSave(root: Element): { el: Element; disabled: boolean; labelled: boolean }[] {
  const right = selectorList(NEW_CONTACT_SELECTORS.rightDrawer).map((s) => root.closest(s)).find((x) => x !== null) ?? null;
  const found = unionOf(right ?? root, NEW_CONTACT_SELECTORS.save, { outermost: true });
  return found.map((el) => {
    const label = fold(el.getAttribute('aria-label') ?? '');
    const labelled = SAVE_KEYS.has(label) && !NEVER_KEYS.has(label) && !NEVER_KEYS.has(fold(textOf(el)));
    return { el, disabled: isDisabled(el), labelled };
  });
}

/** Lê o formulário (só memória: os valores e o texto nunca saem do content script). */
export function readFormAt(root: Element): FormSnapshot<Element> {
  const S = NEW_CONTACT_SELECTORS;
  const switches = unionOf(root, S.syncSwitch, { outermost: true }).map((el) => readSwitch(root, el));
  // Só a linha de baixo do telefone e os avisos são lidos (nunca o formulário inteiro): o nome digitado não entra na conta.
  const notes = [...unionOf(root, S.phoneNote), ...unionOf(root, S.alert)];
  // O diálogo de descartar (role=alertdialog) nunca é aviso do formulário.
  const inDialog = (el: Element): boolean => selectorList(S.discardDialog).some((s) => el.closest(s) !== null);
  const noteEls = [...new Set(notes)].filter((el) => !inDialog(el) && !notes.some((other) => other !== el && other.contains(el)));
  const kinds = noteEls.map((el) => noteKind(textOf(el)));
  const phones = unionOf(root, S.phone);
  const invalid = phones.some((el) => el.getAttribute('aria-invalid') === 'true');
  const order: NoteKind[] = ['exists', 'notOnWhatsApp', 'invalid', 'unknown', 'info', 'empty'];
  const worst = order.find((k) => kinds.includes(k) || (k === 'invalid' && invalid)) ?? 'empty';
  return {
    firstName: unionOf(root, S.firstName).map(fieldOf),
    lastName: unionOf(root, S.lastName).map(fieldOf),
    phone: phones.map(fieldOf),
    editable: unionOf(root, S.editable).filter(isEditable),
    country: unionOf(root, S.country, { outermost: true }).map((el) => ({
      el, text: textOf(el), labels: unionOf(el, S.countryLabel).map((l) => cleanText(l.getAttribute('aria-label') ?? '')),
    })),
    switches,
    save: readSave(root),
    note: worst,
    alerts: kinds.filter((k) => k === 'unknown').length,
  };
}

/** Põe o cursor no fim do último parágrafo de um editor (antes do `<br>` que o Lexical usa em linha vazia). */
function caretAtEnd(doc: Document, box: Element): void {
  const selection = doc.getSelection();
  if (!selection) return;
  const block = box.lastElementChild ?? box;
  let lastText: Text | null = null;
  const walker = doc.createTreeWalker(block, 4 /* NodeFilter.SHOW_TEXT */);
  while (walker.nextNode()) lastText = walker.currentNode as Text;
  const range = doc.createRange();
  if (lastText) range.setStart(lastText, lastText.length);
  else range.setStart(block, 0);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function domSaveContactPage(doc: Document): SaveContactPage<Element> {
  const one = (): Element | null => {
    const roots = formRoots(doc);
    return roots.length === 1 ? roots[0]! : null;
  };
  const isInput = (el: Element): boolean => el.localName === 'input' || el.localName === 'textarea';
  const focused = (el: Element): boolean => {
    const active = doc.activeElement;
    return active !== null && (active === el || el.contains(active));
  };
  const caretInside = (el: Element): boolean => {
    const selection = doc.getSelection();
    return !!selection && selection.rangeCount > 0 && selection.anchorNode !== null && el.contains(selection.anchorNode);
  };
  /** O campo tem o foco e, num editor, o cursor: só assim o texto não cai em outro lugar. */
  const ready = (el: Element): boolean => el.isConnected && focused(el) && (isInput(el) || caretInside(el));
  return {
    ...domNumberPage(doc),
    forms: () => formRoots(doc).length,
    readForm() {
      const root = one();
      return root === null ? null : readFormAt(root);
    },
    async focusField(el, pace) {
      await humanClick(el, pace);
      if (!el.isConnected) return false;
      (el as HTMLElement).focus();
      if (!isInput(el)) caretAtEnd(doc, el);
      return ready(el);
    },
    insertInto(el, s) {
      if (!ready(el)) return false;
      return doc.execCommand('insertText', false, s);
    },
    async clearField(el, pace) {
      // Só os editores (o nome e o sobrenome são Lexical); um input nunca é apagado por aqui.
      if (isInput(el)) return false;
      await humanClick(el, pace);
      if (!el.isConnected) return false;
      (el as HTMLElement).focus();
      const selection = doc.getSelection();
      if (!selection || !focused(el)) return false;
      selection.selectAllChildren(el);
      if (!caretInside(el)) return false;
      doc.execCommand('delete');
      return el.isConnected && readComposerText(el) === '';
    },
    async clickAddContact(el, rowTarget, pace) {
      if (!el.isConnected || !selectorList(NEW_CHAT_SELECTORS.addContactButton).some((s) => el.matches(s))) return false;
      // O botão tem que estar na mesma linha solta que o alvo da linha conferida (nunca o de outra linha).
      const row = selectorList(NEW_CHAT_SELECTORS.looseRow).map((s) => el.closest(s)).find((x) => x !== null) ?? null;
      if (row === null || !row.contains(rowTarget)) return false;
      await humanClick(el, pace);
      return true;
    },
    dialogs: () => unionOf(doc, NEW_CONTACT_SELECTORS.discardDialog, { outermost: true }).length,
    discardButton() {
      const dialogs = unionOf(doc, NEW_CONTACT_SELECTORS.discardDialog, { outermost: true });
      const [dialog] = dialogs;
      if (dialogs.length !== 1 || !dialog) return null;
      // O texto conhecido num elemento do diálogo fora dos botões (o título), inteiro.
      const buttons = unionOf(dialog, NEW_CONTACT_SELECTORS.button, { outermost: true });
      const known = Array.from(dialog.getElementsByTagName('*')).some((el) =>
        !buttons.some((b) => b === el || b.contains(el)) && DISCARD_TEXT_KEYS.has(fold(textOf(el))));
      if (!known) return null;
      const discard = buttons.filter((b) => DISCARD_KEYS.has(fold(textOf(b))) || DISCARD_KEYS.has(fold(b.getAttribute('aria-label') ?? '')));
      return discard.length === 1 ? discard[0]! : null;
    },
    formBack() {
      const root = one();
      const header = root === null ? null : queryFirst(root, NEW_CONTACT_SELECTORS.panelHeader);
      return header === null ? null : queryFirst(header, NEW_CONTACT_SELECTORS.back);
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
        'sem @ nem forma de telefone; sync: true ou false): nada foi tocado, nenhum contato foi salvo.',
    );
  }
  return exclusive(() => saveContact(domSaveContactPage(doc), pace, { ...parsed.data, opening: takeNumberOpening() }));
}
