// Número não salvo (sessões 4.3 e 4.9): o lookup_number e o open_number, pelo mesmo painel "Nova conversa" do open_contact (contact.ts).
// Clica no botão "Nova conversa", digita o número canônico (E.164, "+" e dígitos) na pesquisa do painel, um caractere por vez, sem
// eventos de tecla e nunca a tecla de confirmar, confere que a pesquisa ficou com o número, espera os resultados assentarem e lê
// tudo (sem rolar): a lista de contatos, se houver, e o bloco solto. A sonda ao vivo de 2026-12-22 (sessão 4.9) mostrou que um número
// que não está nos contatos aparece FORA da lista de contatos: um cabeçalho "Não está na sua lista de contatos" e uma linha
// cell-frame-container solta, com o botão "Adicionar aos contatos" (docs/dom-map.md, "Pesquisa por número"). Candidata: a linha cujo
// título ou linha de baixo, reduzidos aos dígitos (phoneDigits), são exatamente os dígitos do número; a linha "(você)" nunca. Só passa
// exatamente uma linha solta sob esse cabeçalho, sozinha (judgeNumber); uma candidata na lista de contatos é um contato salvo.
// - lookup_number: lê o que o WhatsApp mostra para o número (título e linha de baixo da linha solta) e fecha o painel pelo Voltar,
//   SEM clicar em nenhum resultado.
// - open_number: relê a linha logo antes do clique e só clica com exatamente uma candidata cujo perfil é o que o usuário confirmou
//   (pela chatNameKey), na coluna do título, nunca no botão "Adicionar aos contatos"; depois do clique, exige o painel fechado e o
//   cabeçalho com o número ou com o título da linha, e anota a marca de abertura do envio aprovado (baseline.ts), como o open_contact.
//   Sessão 4.9 (ao vivo, uma conta comercial): o cabeçalho pode mostrar o nome da empresa. Com o painel fechado e um cabeçalho NOVO
//   (outro nó) cujo título não é o número nem o título da linha (nem outro número), confere o número nos dados do contato
//   (contactinfo.ts) e só então abre, com verifiedBy 'contact_info' no resultado.
// O número vem só do usuário (validado em @zap/shared); o perfil é texto de terceiros. As mensagens de erro trazem só contagens:
// nunca o número, títulos, cabeçalhos ou linhas lidos da tela. Não loga nada.
import {
  CONTACT_RESULTS_MAX, ErrorCode, LOOKUP_NUMBER_DEADLINE_MS, NUMBER_PROFILE_SUBTITLE_MAX, NUMBER_PROFILE_TITLE_MAX, OPEN_NUMBER_DEADLINE_MS,
  chatNameKey, lookupNumberParamsSchema, numberProfileSchema, openNumberParamsSchema, phoneDigits, samePhone,
} from '@zap/shared';
import type { LookupNumberResult, NumberProfile, OpenNumberResult } from '@zap/shared';
import { OPEN_MARK_SETTLE, clearOpenMark, markOpenedSettled } from './baseline';
import { cleanText, isUnread, readChatRow, realPace } from './chatlist';
import type { Pace } from './chatlist';
import {
  CONTACT_OPEN_WAIT_MS, MSG as CONTACT_MSG, domContactPage, isContactSection, scrollsUpToHost, searchInPanel, startPanelRun,
} from './contact';
import type { ContactItem, ContactPage, ContactResults, Failure, PanelRun, PanelSearchMessages } from './contact';
import { CONTACT_INFO_MSG, domContactInfoPage, verifyByContactInfo } from './contactinfo';
import type { ContactInfoPage } from './contactinfo';
import { domListPrepPage, prepareChatList } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE, MIN_WAIT_AFTER_CLICK_MS, foldName } from './openchat';
import { CHAT_LIST_SELECTORS, NEW_CHAT_SELECTORS, NOT_IN_CONTACTS_LABELS, plainText, queryAllFirst, queryFirst, selectorList } from './selectors';

const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/**
 * O que o lookup_number e o open_number precisam da página: a do open_contact, as não lidas pelos dígitos e (sessão 4.9) o painel
 * "Dados do contato", para conferir o número de uma conta comercial (contactinfo.ts).
 */
export interface NumberPage<E = unknown> extends ContactPage<E>, ContactInfoPage<E> {
  /**
   * A lista de conversas mostra uma conversa (linha montada) cujo título tem forma de telefone com os dígitos do número, com não
   * lidas? null se nenhuma está montada.
   */
  listedUnreadPhone(e164: string): boolean | null;
  /**
   * Sessão 4.9: el pode receber o clique do open_number: não é, não está dentro nem contém o botão "Adicionar aos contatos", e o
   * retângulo dele não se sobrepõe ao do botão (o ponto do clique sai do retângulo do alvo).
   */
  isSafeTarget(el: E): boolean;
}

/** Uma linha candidata (título ou linha de baixo com os dígitos do número). */
export interface NumberCandidate<E> {
  /** Onde clicar (na linha solta, a coluna do título: nunca o botão "Adicionar aos contatos"). */
  el: E;
  title: string;
  subtitle: string | null;
  /** Linha da lista de contatos sob um cabeçalho da seção de contatos, ou numa lista sem cabeçalho nenhum: é um contato salvo. */
  inContacts: boolean;
  /** A linha solta, fora da lista de contatos (sessão 4.9): a forma em que o WhatsApp mostra um número que não está nos contatos. */
  loose: boolean;
  /** O botão "Adicionar aos contatos" da linha solta (exatamente um, senão null); null numa linha da lista. Usado pelo save_contact. */
  addContact: E | null;
}

/** O que a lista de resultados diz sobre o número. */
export interface NumberMatch<E> {
  /** Linhas de resultado, da lista e soltas (fora a "(você)" e os cabeçalhos). */
  rows: number;
  candidates: NumberCandidate<E>[];
  /** Linhas (fora a "(você)") sem título legível: podem ser o número. */
  unreadable: number;
  /** Linhas da lista de contatos (fora a "(você)"), candidatas ou não. */
  listRows: number;
  /**
   * Linhas na seção de contatos que não são candidatas (fora a "(você)"): com o número inteiro digitado, o WhatsApp só mostra ali
   * um contato salvo com esse número, mesmo que a linha mostre só o nome dele. Falha fechada.
   */
  contactRows: number;
  /** Linhas soltas (fora a "(você)"), legíveis ou não. */
  looseRows: number;
  /** Linhas soltas sem cabeçalho antes delas ou sob um cabeçalho que não é de NOT_IN_CONTACTS_LABELS. */
  looseStray: number;
  /** Cabeçalhos soltos de NOT_IN_CONTACTS_LABELS. */
  notInContactsHeadings: number;
}

const NOT_IN_CONTACTS_KEYS: ReadonlySet<string> = new Set([...NOT_IN_CONTACTS_LABELS].map(foldName));

/** O cabeçalho do bloco solto é o de um número fora dos contatos (NOT_IN_CONTACTS_LABELS, sem maiúsculas nem acentos). */
export function isNotInContactsHeading(text: string): boolean {
  return NOT_IN_CONTACTS_KEYS.has(foldName(text));
}

/**
 * Classifica os resultados para o número (canônico). Candidata: a linha cujo título ou linha de baixo, reduzidos aos dígitos
 * (phoneDigits), são exatamente os dígitos do número; a "(você)" nunca conta.
 * - Linhas da lista de contatos (list-item): a seção de cada uma é a do último cabeçalho da lista antes dela; numa lista sem
 *   cabeçalho nenhum, todas contam como da seção de contatos (a regra do matchContacts do contact.ts).
 * - Linhas soltas (sessão 4.9, a forma vista ao vivo em 2026-12-22): a seção é a do último cabeçalho solto antes delas; sem ele, ou
 *   sob um que não é de NOT_IN_CONTACTS_LABELS, são linhas perdidas (looseStray).
 */
export function matchNumber<E>(items: readonly ContactItem<E>[], e164: string): NumberMatch<E> {
  const digits = e164.slice(1);
  const hit = (s: string | null | undefined): boolean => typeof s === 'string' && phoneDigits(s) === digits;
  const out: NumberMatch<E> = {
    rows: 0, candidates: [], unreadable: 0, listRows: 0, contactRows: 0, looseRows: 0, looseStray: 0, notInContactsHeadings: 0,
  };
  // Sem cabeçalho nenhum na lista de contatos, as linhas dela são da seção de contatos; com algum, começa fora dela.
  let inContacts = !items.some((item) => item.kind === 'header' && item.loose !== true);
  // A seção das linhas soltas: nenhum cabeçalho ainda, o de número fora dos contatos, ou outro.
  let looseSection: 'none' | 'notInContacts' | 'other' = 'none';
  for (const item of items) {
    if (item.kind === 'header') {
      if (item.loose === true) {
        looseSection = isNotInContactsHeading(item.text) ? 'notInContacts' : 'other';
        if (looseSection === 'notInContacts') out.notInContactsHeadings++;
      } else {
        inContacts = isContactSection(item.text);
      }
      continue;
    }
    // A linha "(você)" nunca conta (nem como candidata, nem como ilegível).
    if (item.self) continue;
    const loose = item.loose === true;
    out.rows++;
    if (loose) {
      out.looseRows++;
      if (looseSection !== 'notInContacts') out.looseStray++;
    } else {
      out.listRows++;
    }
    if (item.title === null) {
      out.unreadable++;
      continue;
    }
    const subtitle = item.subtitle ?? null;
    if (hit(item.title) || hit(subtitle)) {
      out.candidates.push({
        el: item.el, title: item.title, subtitle, inContacts: !loose && inContacts, loose, addContact: loose ? item.addContact ?? null : null,
      });
    } else if (!loose && inContacts) {
      out.contactRows++;
    }
  }
  return out;
}

/** O perfil que a linha mostra (o título e a linha de baixo, como lidos). */
export function rowProfile(c: { title: string; subtitle: string | null }): NumberProfile {
  return c.subtitle === null ? { title: c.title } : { title: c.title, subtitle: c.subtitle };
}

/** Dois perfis são o mesmo: títulos iguais pela chatNameKey e linhas de baixo ausentes nos dois ou iguais pela chatNameKey. */
export function sameProfile(a: NumberProfile, b: NumberProfile): boolean {
  if (chatNameKey(a.title) !== chatNameKey(b.title)) return false;
  if (a.subtitle === undefined || b.subtitle === undefined) return a.subtitle === undefined && b.subtitle === undefined;
  return chatNameKey(a.subtitle) === chatNameKey(b.subtitle);
}

/**
 * Forma comparável dos resultados (para saber se pararam de mudar): com a linha de baixo, o que é solto e se a linha solta tem o
 * botão "Adicionar aos contatos". Fica só na memória.
 */
export function numberResultsKey<E>(r: ContactResults<E>): string {
  return JSON.stringify([
    r.complete, r.pending === true,
    r.items.map((i) => (i.kind === 'header'
      ? ['h', i.text, i.loose === true]
      : ['r', i.title, i.subtitle ?? null, i.self, i.loose === true, (i.addContact ?? null) !== null])),
  ]);
}

const CLOSED = 'fechei o painel sem abrir nada.';

/** Mensagens do lookup_number e do open_number: só contagens e tempos, nunca o número nem texto da tela. */
export const NUMBER_MSG = {
  notTyped: 'A pesquisa do painel "Nova conversa" não ficou com o número digitado (o foco saiu, ou o WhatsApp mudou o texto?); ' + CLOSED,
  lateTyping: 'O tempo acabou enquanto eu digitava o número na pesquisa (página lenta?); ' + CLOSED,
  tooMany: (n: number): string =>
    'A pesquisa do número mostrou resultados demais para conferir (' + n + ' linhas, o máximo é ' + CONTACT_RESULTS_MAX + '); ' + CLOSED,
  incomplete: 'A lista de resultados da pesquisa do número rola ou não está inteira na tela: não dá para conferir todos; ' + CLOSED,
  unreadable: (n: number): string => n + ' linha(s) de resultado sem título legível (podem ser esse número); ' + CLOSED,
  isContact: (n: number): string =>
    'O número é de um contato salvo (' + n + ' linha(s) na seção de contatos da pesquisa): ' + CLOSED + ' Para escrever a ele, use o ' +
    'propose_draft com new_chat e o nome do contato como o usuário o diz.',
  listOutside: (n: number): string =>
    n + ' linha(s) da lista de contatos com esse número fora da seção de contatos: não dá para saber o que são; ' + CLOSED,
  headingAlone: 'A pesquisa do número mostrou o cabeçalho de número fora dos contatos sem a linha do número; ' + CLOSED,
  looseAndList: (n: number): string =>
    'A pesquisa do número mostrou a linha de número fora dos contatos e mais ' + n + ' linha(s) na lista de contatos (podem ser um ' +
    'contato salvo com esse número): não dá para saber quem é; ' + CLOSED,
  looseStray: (n: number): string =>
    n + ' linha(s) fora da lista de contatos sem o cabeçalho de número fora dos contatos (ou sob outro cabeçalho): não dá para ' +
    'saber o que são; ' + CLOSED,
  looseSeveral: (n: number): string => n + ' linhas de número fora dos contatos: não dá para saber qual é; ' + CLOSED,
  looseMismatch: 'A linha de número fora dos contatos não mostra esse número (outros dígitos): não dá para saber quem é; ' + CLOSED,
  unsafeTarget: 'Na linha do número, não achei onde clicar longe do botão "Adicionar aos contatos": nada foi clicado (fechei o painel).',
  notFound: (rows: number): string =>
    'O WhatsApp não mostrou ninguém com esse número (' + rows + ' outro(s) resultado(s) na pesquisa); ' + CLOSED + ' Confira o número ' +
    'com o código do país (+ e o código, por exemplo +55 e o DDD no Brasil): ele pode estar errado ou não ter WhatsApp.',
  tooLong: 'O que o WhatsApp mostra para esse número é longo demais para conferir; ' + CLOSED,
  profileChanged: 'O que o WhatsApp mostra agora para esse número não é o perfil que o usuário confirmou na consulta: nada foi clicado ' +
    '(fechei o painel). Consulte o número de novo (lookup_number), mostre ao usuário e espere a confirmação dele.',
  unread: 'Já existe uma conversa com esse número com mensagens não lidas: não foi aberta (fechei o painel).',
  changed: 'Os resultados da pesquisa do número mudaram antes do clique; ' + CLOSED,
  late: 'O tempo acabou antes do clique no resultado do número (página lenta?); ' + CLOSED,
  notClosed: (s: string): string =>
    'Cliquei no resultado do número, mas o painel "Nova conversa" não fechou em ' + s + ' s: o clique não pegou (fechei o painel; nada ' +
    'foi digitado).',
  sameBefore: 'A conversa aberta antes do clique já tinha esse número ou esse nome e o cabeçalho não mudou: não deu para confirmar que o ' +
    'clique abriu a conversa do número (nada foi digitado; confira a tela antes de repetir).',
  notLoaded: (s: string): string =>
    'Cliquei no resultado do número, mas a conversa não carregou em ' + s + ' s (ela pode ter aberto: confira a tela antes de repetir).',
  otherNumber: 'Cliquei no resultado do número, mas a conversa que abriu mostra outro número no cabeçalho: nada foi digitado (confira a ' +
    'tela antes de repetir).',
} as const;

/**
 * As falhas do painel antes da conferência: as do open_contact, com "número" no lugar de "nome" onde importa. Exportadas para o
 * save_contact (sessão 4.9), que pesquisa o número no mesmo painel.
 */
export const NUMBER_PANEL_MSG: PanelSearchMessages = {
  noButton: CONTACT_MSG.noButton, disabled: CONTACT_MSG.disabled, noSearch: CONTACT_MSG.noSearch, noFocus: CONTACT_MSG.noFocus,
  notCleared: CONTACT_MSG.notCleared, rejected: CONTACT_MSG.rejected, notTyped: NUMBER_MSG.notTyped, lateTyping: NUMBER_MSG.lateTyping, panelGone: CONTACT_MSG.panelGone,
  unstable: CONTACT_MSG.unstable,
};

type Verdict<E> = { ok: true; candidate: NumberCandidate<E> } | { ok: false; code: string; message: string };

/**
 * A conferência dos resultados assentados (falha fechada), na ordem:
 * 1. resultados demais, lista incompleta, linha ilegível (lista ou solta): NUMBER_AMBIGUOUS;
 * 2. sem linha solta (o caminho da lista de contatos): candidata da lista sob um cabeçalho que não é de contatos (NUMBER_AMBIGUOUS);
 *    candidata da lista na seção de contatos ou numa lista sem cabeçalho, ou nenhuma candidata e linhas na seção de contatos
 *    (NUMBER_IS_CONTACT: com o número inteiro digitado, a lista só mostra contatos salvos com esse número); o cabeçalho de número
 *    fora dos contatos sem linha nenhuma (NUMBER_AMBIGUOUS); senão, NUMBER_NOT_FOUND;
 * 3. com linha solta (a forma de um número que não está nos contatos, vista ao vivo em 2026-12-22): qualquer linha na lista de
 *    contatos ao lado, uma linha solta sem o cabeçalho de NOT_IN_CONTACTS_LABELS antes dela, mais de uma linha solta, ou a linha
 *    solta sem os dígitos do número: NUMBER_AMBIGUOUS (algo inesperado na tela; nunca NUMBER_NOT_FOUND). Só passa exatamente uma
 *    linha solta, sob esse cabeçalho, com os dígitos do número, e nada mais que possa ser o número;
 * 4. perfil maior que os máximos do schema (NUMBER_AMBIGUOUS: cortar mudaria a comparação do open_number).
 */
export function judgeNumber<E>(results: ContactResults<E>, e164: string): Verdict<E> {
  const m = matchNumber(results.items, e164);
  const no = (code: string, message: string): Verdict<E> => ({ ok: false, code, message });
  if (m.rows > CONTACT_RESULTS_MAX) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.tooMany(m.rows));
  if (!results.complete) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.incomplete);
  if (m.unreadable > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.unreadable(m.unreadable));
  const listCandidates = m.candidates.filter((c) => !c.loose);
  if (m.looseRows === 0) {
    const outside = listCandidates.filter((c) => !c.inContacts).length;
    if (outside > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.listOutside(outside));
    if (listCandidates.length > 0) return no(ErrorCode.NUMBER_IS_CONTACT, NUMBER_MSG.isContact(listCandidates.length));
    if (m.contactRows > 0) return no(ErrorCode.NUMBER_IS_CONTACT, NUMBER_MSG.isContact(m.contactRows));
    if (m.notInContactsHeadings > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.headingAlone);
    return no(ErrorCode.NUMBER_NOT_FOUND, NUMBER_MSG.notFound(m.rows));
  }
  if (m.listRows > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.looseAndList(m.listRows));
  if (m.looseStray > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.looseStray(m.looseStray));
  if (m.looseRows > 1) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.looseSeveral(m.looseRows));
  const candidate = m.candidates.find((c) => c.loose);
  if (candidate === undefined) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.looseMismatch);
  if (candidate.title.length > NUMBER_PROFILE_TITLE_MAX || (candidate.subtitle?.length ?? 0) > NUMBER_PROFILE_SUBTITLE_MAX ||
    !numberProfileSchema.safeParse(rowProfile(candidate)).success) {
    return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.tooLong);
  }
  return { ok: true, candidate };
}

export interface NumberPanelOptions {
  /** O número canônico (E.164). */
  number: string;
  deadlineMs?: number;
  panelWaitMs?: number;
  typingBudgetMs?: number;
}

/**
 * lookup_number: o painel, o número digitado, os resultados conferidos (judgeNumber) e o painel SEMPRE fechado pelo Voltar, sem
 * clicar em nenhuma linha. Devolve o número e o perfil da linha candidata.
 */
export async function lookupNumber<E>(page: NumberPage<E>, pace: Pace, opts: NumberPanelOptions): Promise<LookupNumberResult | Failure> {
  const run = startPanelRun(page, pace, opts.deadlineMs ?? LOOKUP_NUMBER_DEADLINE_MS);
  const settled = await searchInPanel(run, opts.number, {
    panelWaitMs: opts.panelWaitMs, typingBudgetMs: opts.typingBudgetMs, key: numberResultsKey, msg: NUMBER_PANEL_MSG,
  });
  if ('ok' in settled) return settled;
  const verdict = judgeNumber(settled, opts.number);
  if (!verdict.ok) return run.closeAndFail(verdict.code, verdict.message);
  await run.closePanel();
  return { number: opts.number, profile: rowProfile(verdict.candidate) };
}

export interface OpenNumberOptions extends NumberPanelOptions {
  /** O perfil que o usuário confirmou (o do lookup_number). */
  profile: NumberProfile;
  openWaitMs?: number;
}

/**
 * open_number: o mesmo painel e a mesma conferência do lookup_number; o perfil da candidata tem que ser o confirmado
 * (NUMBER_PROFILE_CHANGED, nada clicado); conversa montada na lista com os mesmos dígitos (ou, com um título de nome, o mesmo nome)
 * e não lidas: CHAT_UNREAD; relê a linha logo antes do clique; clica nela e espera a conversa com o número ou com o título da linha.
 */
export async function openNumber<E>(page: NumberPage<E>, pace: Pace, opts: OpenNumberOptions): Promise<OpenNumberResult | Failure> {
  const run = startPanelRun(page, pace, opts.deadlineMs ?? OPEN_NUMBER_DEADLINE_MS);
  const { closeAndFail, pause } = run;
  const number = opts.number;
  const settled = await searchInPanel(run, number, {
    panelWaitMs: opts.panelWaitMs, typingBudgetMs: opts.typingBudgetMs, key: numberResultsKey, msg: NUMBER_PANEL_MSG,
  });
  if ('ok' in settled) return settled;

  // (5) A mesma conferência do lookup_number, e o perfil confirmado pelo usuário.
  const verdict = judgeNumber(settled, number);
  if (!verdict.ok) return closeAndFail(verdict.code, verdict.message);
  const candidate = verdict.candidate;
  if (!sameProfile(rowProfile(candidate), opts.profile)) return closeAndFail(ErrorCode.NUMBER_PROFILE_CHANGED, NUMBER_MSG.profileChanged);

  // (6) A regra das não lidas: uma conversa montada na lista com esses dígitos (ou, se a linha mostra um nome, com esse nome) e não
  // lidas: não abre. Pelo nome também é o lado seguro (um homônimo não lido só impede a abertura).
  const unreadListed = (title: string): boolean =>
    page.listedUnreadPhone(number) === true || (phoneDigits(title) === null && page.listedUnread(title) === true);
  if (unreadListed(candidate.title)) return closeAndFail(ErrorCode.CHAT_UNREAD, NUMBER_MSG.unread);
  await pause(CLICK_PACE.hoverMs);

  // (7) Relê logo antes do clique: a mesma linha solta, sozinha, sob o cabeçalho de número fora dos contatos (o judgeNumber só passa
  // assim), com o mesmo perfil e a mesma pesquisa.
  const fresh = page.results();
  const again = fresh === null ? null : judgeNumber(fresh, number);
  if (again !== null && again.ok && !sameProfile(rowProfile(again.candidate), opts.profile)) {
    return closeAndFail(ErrorCode.NUMBER_PROFILE_CHANGED, NUMBER_MSG.profileChanged);
  }
  if (
    again === null || !again.ok || !again.candidate.loose || again.candidate.title !== candidate.title ||
    again.candidate.subtitle !== candidate.subtitle || page.searchValue() !== number
  ) {
    return closeAndFail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.changed);
  }
  const target = again.candidate;
  // Segunda conferência das não lidas (pode ter chegado mensagem durante a pausa).
  if (unreadListed(target.title)) return closeAndFail(ErrorCode.CHAT_UNREAD, NUMBER_MSG.unread);
  // Sessão 4.9: o alvo do clique é a coluna do título da linha solta, nunca o botão "Adicionar aos contatos" (nem algo que o contenha
  // ou que fique por cima dele na tela).
  if (!page.isSafeTarget(target.el)) return closeAndFail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.unsafeTarget);

  // (8) Clica e espera a conversa abrir com o número (os mesmos dígitos) ou com o título da linha; se a conversa de antes já casava,
  // o cabeçalho tem que ser outro nó. Sessão 4.9: um cabeçalho num nó novo com outro título também encerra a espera (passo 9).
  const rowKey = chatNameKey(target.title);
  const matches = (t: string): boolean => samePhone(t, number) || chatNameKey(t) === rowKey;
  const opened = await clickNumberAndWait(run, target.el, matches, (t) => samePhone(t, number), opts.openWaitMs);
  if ('ok' in opened) return opened;
  if (opened.wasOpen) {
    // Ao vivo em 2026-12-23: a conversa do número já estava aberta, e o clique nela fecha o painel sem trocar o cabeçalho. O painel
    // fechado mostra que o clique pegou; a espera dá tempo de uma conversa diferente (um grupo com esse número no nome) dar lugar à do
    // número. Os "Dados do contato" não servem aqui: os de uma pessoa comum fora dos contatos não passaram na conferência ao vivo.
    await pace.sleep(ALREADY_OPEN_SETTLE_MS);
    const now = page.conversation();
    if (page.panelOpen() || now === null || now.title === null || !samePhone(now.title, number)) {
      return fail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.sameBefore);
    }
  }
  const hidden = run.hidden || page.isHidden() ? { tabHidden: true as const } : {};
  if (opened.matched) return { name: cleanText(opened.title), opened: true, ...hidden };

  // (9) Sessão 4.9 (ao vivo, uma conta comercial): o cabeçalho num nó novo mostra outro nome. Outro número no cabeçalho é outra
  // conversa (falha, sem conferir nada); um nome é conferido nos dados do contato: o telefone tem que ser exatamente o número.
  if (phoneDigits(opened.title) !== null) return fail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.otherNumber);
  if (opened.node === null) return fail(ErrorCode.CHAT_OPEN_FAILED, CONTACT_INFO_MSG.changed);
  const verified = await verifyByContactInfo(run, page, number, { node: opened.node, title: opened.title });
  if (verified !== null) return verified;
  return {
    name: cleanText(opened.title), opened: true, verifiedBy: 'contact_info',
    ...(run.hidden || page.isHidden() ? { tabHidden: true as const } : {}),
  };
}

/** Com a conversa do número já aberta antes do clique: quanto esperar, com o painel fechado, antes de reler o cabeçalho. */
const ALREADY_OPEN_SETTLE_MS = 1_500;

/** A conversa que abriu depois do clique: o título, se ele casa com o número ou com a linha, e o nó do cabeçalho (null sem ele). */
interface NumberOpened<E> {
  title: string;
  matched: boolean;
  node: E | null;
  /** A conversa de antes do clique já mostrava o número, e o cabeçalho é o mesmo nó: falta esperar e reler. */
  wasOpen: boolean;
}

/**
 * Os passos finais do open_number (sessão 4.9; a mesma regra do clickResultAndWait do contact.ts, que o open_contact segue usando, e
 * mais um caso): com tempo para a conversa carregar, clica na linha el e espera o painel fechado, a área de mensagens e um cabeçalho
 * que (a) casa (matches) e, se a conversa de antes já casava, é outro nó; ou (b) não casa, mas é um nó NOVO (outro nó que o de antes;
 * sem conversa antes, qualquer nó, mas um nó) ou tem um título diferente do de antes do clique. No caso (b), quem chama confere o
 * número nos dados do contato; ou (c) já mostrava o número (isNumber) antes do clique e continua no mesmo nó (wasOpen): quem chama espera
 * e relê o cabeçalho. Devolve a conversa ou a falha (com o painel fechado).
 */
async function clickNumberAndWait<E>(
  run: PanelRun<E>, el: E, matches: (title: string) => boolean, isNumber: (title: string) => boolean, openWaitMs: number | undefined,
): Promise<NumberOpened<E> | Failure> {
  const { page, pace, deadline, closePanel, closeAndFail } = run;
  // Aba escondida, timers lentos: sem tempo para a conversa carregar antes do timeout da bridge, não clica.
  if (deadline - pace.now() < MIN_WAIT_AFTER_CLICK_MS) return closeAndFail(ErrorCode.CONTACT_SEARCH_FAILED, NUMBER_MSG.late);
  const before = page.conversation();
  const sameTitleBefore = before !== null && before.title !== null && matches(before.title);
  /** O cabeçalho agora é um nó novo: outro nó que o de antes (sem o nó de antes, não dá para provar); sem conversa antes, um nó. */
  const newNode = (): boolean => {
    const now = page.conversation();
    if (now === null || now.node === null) return false;
    if (before === null) return true;
    return before.node !== null && now.node !== before.node;
  };
  // Revisão do subcoordenador: o React pode reaproveitar o nó do cabeçalho ao trocar de conversa; então um título que não casa vale
  // também se mudou em relação ao de antes do clique (sem maiúsculas nem acentos). O número é conferido nos dados do contato de
  // qualquer jeito; um cabeçalho igual ao de antes (mesmo nó, mesmo título) continua esperando.
  const changedFrom = (t: string): boolean => before !== null && before.title !== null && chatNameKey(t) !== chatNameKey(before.title);
  const numberBefore = before !== null && before.title !== null && isNumber(before.title);
  const accepts = (t: string): boolean =>
    (matches(t) ? !sameTitleBefore || newNode() || (numberBefore && isNumber(t)) : newNode() || changedFrom(t));
  await page.click(el, pace);

  const waitMs = Math.max(0, Math.min(openWaitMs ?? CONTACT_OPEN_WAIT_MS, deadline - pace.now()));
  const title = await page.waitOpen(accepts, () => !page.panelOpen(), waitMs, pace);
  if (title !== null) {
    return { title, matched: matches(title), node: page.conversation()?.node ?? null, wasOpen: matches(title) && sameTitleBefore && !newNode() };
  }
  const seconds = (waitMs / 1000).toFixed(1);
  const stillOpen = page.panelOpen();
  await closePanel();
  if (stillOpen) return fail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.notClosed(seconds));
  if (sameTitleBefore && !newNode()) return fail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.sameBefore);
  return fail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.notLoaded(seconds));
}

// ---------------------------------------------------------------------------------------------
// Página de verdade e respostas do content script
// ---------------------------------------------------------------------------------------------

/** Os botões "Adicionar aos contatos" dentro de el, pela união de todos os seletores da entrada (sem repetir). */
function addContactButtons(el: Element): Element[] {
  const found = new Set<Element>();
  for (const s of selectorList(NEW_CHAT_SELECTORS.addContactButton)) for (const b of Array.from(el.querySelectorAll(s))) found.add(b);
  return [...found];
}

/** Os retângulos se sobrepõem (com área: um retângulo vazio, como no jsdom, não se sobrepõe a nada). */
function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** O alvo não toca nenhum dos botões: não é, não está dentro, não contém e não se sobrepõe na tela. */
function clearOf(target: Element, buttons: readonly Element[]): boolean {
  const r = target.getBoundingClientRect();
  return buttons.every((b) => b !== target && !b.contains(target) && !target.contains(b) && !overlaps(r, b.getBoundingClientRect()));
}

/**
 * Lê uma linha solta (sessão 4.9): o título e a linha de baixo como nas linhas da lista (o atributo title e, sem ele, o texto com
 * os emojis), o botão "Adicionar aos contatos" (exatamente um na linha, senão null) e onde clicar: a coluna do título
 * (looseClickTarget) que não toca o botão. Sem esse alvo, a linha vale como ilegível (falha fechada).
 */
function readLooseRow(row: Element): ContactItem<Element> {
  const titleEl = queryFirst(row, NEW_CHAT_SELECTORS.resultTitle);
  const title = titleEl ? cleanText(titleEl.getAttribute('title') || plainText(titleEl)) : '';
  const subEl = queryFirst(row, NEW_CHAT_SELECTORS.resultSubtitle);
  const subtitle = subEl ? cleanText(subEl.getAttribute('title') || plainText(subEl)) : '';
  const self = queryFirst(row, NEW_CHAT_SELECTORS.youLabel) !== null || queryFirst(row, NEW_CHAT_SELECTORS.selfRow) !== null;
  const buttons = addContactButtons(row);
  let target: Element | null = null;
  for (const s of selectorList(NEW_CHAT_SELECTORS.looseClickTarget)) {
    target = Array.from(row.querySelectorAll(s)).find((el) => buttons.every((b) => b !== el && !b.contains(el) && !el.contains(b))) ?? null;
    if (target !== null) break;
  }
  return {
    kind: 'row', el: target ?? row, title: title === '' || target === null ? null : title, self, subtitle: subtitle === '' ? null : subtitle,
    loose: true, addContact: buttons.length === 1 ? buttons[0]! : null,
  };
}

/**
 * O bloco solto do conteúdo do seletor (sessão 4.9): os cabeçalhos soltos e as linhas soltas, na ordem do documento, e se dá para
 * conferir todos (nada entre eles e a coluna rola). null sem nenhum dos dois.
 */
function readLooseBlock(picker: Element): { items: ContactItem<Element>[]; complete: boolean } | null {
  const heads = queryAllFirst(picker, NEW_CHAT_SELECTORS.looseHeading);
  const rows = queryAllFirst(picker, NEW_CHAT_SELECTORS.looseRow);
  if (heads.length === 0 && rows.length === 0) return null;
  const all = [...heads.map((el) => ({ el, head: true })), ...rows.map((el) => ({ el, head: false }))];
  const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
  all.sort((a, b) => (a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & FOLLOWING ? -1 : 1));
  const items = all.map(({ el, head }): ContactItem<Element> =>
    (head ? { kind: 'header', text: cleanText(el.textContent ?? ''), loose: true } : readLooseRow(el)));
  const scrolls = all.some(({ el }) => el.parentElement !== null && scrollsUpToHost(el.parentElement));
  return { items, complete: !scrolls };
}

/**
 * A página do lookup_number e do open_number: a do open_contact, com os resultados da pesquisa acrescidos do bloco solto (sessão
 * 4.9). A sonda ao vivo de 2026-12-22 mostrou que, com um número inteiro digitado que não está nos contatos, o WhatsApp não usa a
 * lista de contatos (contact-list-key, ausente): mostra um bloco solto com o cabeçalho "Não está na sua lista de contatos" e uma
 * linha cell-frame-container sem list-item (confirmado ao vivo pelo coordenador: dois h2 no conteúdo do seletor, o título do painel no
 * header, que nunca conta, e o do bloco; 1 cell-frame-container; 0 list-item-N). Os itens são os da lista (se houver) seguidos dos soltos; complete só se os dois estão
 * inteiros. Sem linha nenhuma (nem na lista nem solta: a resposta do WhatsApp ainda pode estar vindo), os resultados são pendentes
 * (ContactResults.pending) e só assentam depois de CONTACT_RESULTS_WAIT.pendingMinMs. O open_contact não muda: ele usa a
 * domContactPage.
 */
export function domNumberPage(doc: Document): NumberPage<Element> {
  const base = domContactPage(doc);
  return {
    ...base,
    // Sessão 4.9: o painel "Dados do contato" (contactinfo.ts), para conferir o número de uma conta comercial.
    ...domContactInfoPage(doc),
    results() {
      const r = base.results();
      if (r === null) return null;
      const drawer = queryFirst(doc, NEW_CHAT_SELECTORS.drawer);
      const picker = drawer ? queryFirst(drawer, NEW_CHAT_SELECTORS.pickerContents) : null;
      const loose = picker ? readLooseBlock(picker) : null;
      const items = [...r.items, ...(loose?.items ?? [])];
      const pending = !items.some((i) => i.kind === 'row');
      return { items, complete: r.complete && (loose?.complete ?? true), ...(pending ? { pending: true } : {}) };
    },
    listedUnreadPhone(e164) {
      const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((el) => readChatRow(el)).filter((r) => r !== null);
      const hit = rows.filter((r) => samePhone(r.item.name, e164));
      return hit.length === 0 ? null : hit.some((r) => isUnread(r.item));
    },
    isSafeTarget(el) {
      if (!el.isConnected) return false;
      // Os botões da linha solta em que o alvo está (ou, fora de uma, os do painel inteiro) e os que o contêm.
      const row = selectorList(NEW_CHAT_SELECTORS.looseRow).map((s) => el.closest(s)).find((x) => x !== null) ?? null;
      const scope = row ?? queryFirst(doc, NEW_CHAT_SELECTORS.drawer) ?? doc.documentElement;
      return clearOf(el, addContactButtons(scope)) && selectorList(NEW_CHAT_SELECTORS.addContactButton).every((s) => el.closest(s) === null);
    },
    // Defesa em profundidade: o clique nunca vai para um alvo que toque o botão "Adicionar aos contatos" (o open_number já conferiu).
    async click(el, pace) {
      const touches = selectorList(NEW_CHAT_SELECTORS.addContactButton).some((s) => el.closest(s) !== null) ||
        queryFirst(el, NEW_CHAT_SELECTORS.addContactButton) !== null;
      if (touches) return;
      await base.click(el, pace);
    },
  };
}

/** Resposta do content script ao lookup_number. Uma operação por aba de cada vez (BUSY). Não mexe na marca de abertura. */
export async function answerLookupNumber(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<LookupNumberResult | Failure> {
  const parsed = lookupNumberParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(ErrorCode.BAD_REQUEST, 'Parâmetros inválidos para lookup_number (number: o número na forma canônica, + e os dígitos).');
  }
  return exclusive(async () => {
    // Sessão 4.5: como no open_contact, antes de abrir o "Nova conversa" a lista fica como uma pessoa a deixaria (um painel aberto por
    // cima dela, inclusive um "Nova conversa" já aberto, é fechado pelo Voltar dele; o texto da pesquisa da lista é apagado). Se não
    // der, nada é consultado. O tempo disso sai do prazo.
    const start = pace.now();
    const prep = await prepareChatList(domListPrepPage(doc), pace);
    if ('ok' in prep) return fail(prep.error.code, prep.error.message + ' Nada foi consultado.');
    return lookupNumber(domNumberPage(doc), pace, { number: parsed.data.number, deadlineMs: LOOKUP_NUMBER_DEADLINE_MS - (pace.now() - start) });
  });
}

/** Resposta do content script ao open_number (não é tool do MCP). Uma operação por aba de cada vez (BUSY). */
export async function answerOpenNumber(doc: Document, rawParams: unknown, pace: Pace = realPace): Promise<OpenNumberResult | Failure> {
  const parsed = openNumberParamsSchema.safeParse(rawParams ?? {});
  if (!parsed.success) {
    return fail(
      ErrorCode.BAD_REQUEST,
      'Parâmetros inválidos para open_number (number: o número na forma canônica; profile: o perfil confirmado no lookup_number).',
    );
  }
  return exclusive(async () => {
    // Marca de abertura do envio aprovado (baseline.ts), como no open_contact: apagada no começo, anotada só no sucesso, depois de
    // as linhas da conversa aberta agora assentarem.
    clearOpenMark();
    const start = pace.now();
    // Sessão 4.5: a mesma preparação da lista do open_contact (painel por cima fechado, pesquisa da lista apagada: a conferência das
    // não lidas, listedUnread/listedUnreadPhone, lê as linhas da lista). Se não der, nada é aberto. O tempo disso sai do prazo.
    const prep = await prepareChatList(domListPrepPage(doc), pace);
    if ('ok' in prep) return fail(prep.error.code, prep.error.message + ' Nada foi aberto.');
    const r = await openNumber(domNumberPage(doc), pace, {
      number: parsed.data.number, profile: parsed.data.profile, deadlineMs: OPEN_NUMBER_DEADLINE_MS - (pace.now() - start),
    });
    if (!('ok' in r)) {
      // Sessão 4.3: a marca diz que a conversa foi aberta pelo open_number com este número; o último passo do envio aprovado de um
      // item newNumber só sai com essa origem (o título do cabeçalho, sozinho, pode ser só o nome de um perfil comercial).
      await markOpenedSettled(doc, r.name, pace, {
        fresh: true, hidden: r.tabHidden === true || doc.visibilityState === 'hidden',
        endBy: start + OPEN_NUMBER_DEADLINE_MS + OPEN_MARK_SETTLE.overDeadlineMs,
        origin: { kind: 'number', number: parsed.data.number },
      });
    }
    return r;
  });
}
