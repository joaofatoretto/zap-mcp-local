// Número não salvo (sessão 4.3): o lookup_number e o open_number, pelo mesmo painel "Nova conversa" do open_contact (contact.ts).
// Clica no botão "Nova conversa", digita o número canônico (E.164, "+" e dígitos) na pesquisa do painel, um caractere por vez, sem
// eventos de tecla e nunca a tecla de confirmar, confere que a pesquisa ficou com o número, espera os resultados assentarem e lê a
// lista inteira (sem rolar). Candidata: a linha cujo título ou linha de baixo, reduzidos aos dígitos (phoneDigits), são exatamente os
// dígitos do número; a linha "(você)" nunca.
// - lookup_number: lê o que o WhatsApp mostra para o número (título e linha de baixo da linha candidata) e fecha o painel pelo
//   Voltar, SEM clicar em nenhum resultado.
// - open_number: relê a linha logo antes do clique e só clica com exatamente uma candidata cujo perfil é o que o usuário confirmou
//   (pela chatNameKey); depois do clique, exige o painel fechado e o cabeçalho com o número ou com o título da linha, e anota a marca
//   de abertura do envio aprovado (baseline.ts), como o open_contact.
// O número vem só do usuário (validado em @zap/shared); o perfil é texto de terceiros. As mensagens de erro trazem só contagens:
// nunca o número, títulos ou linhas lidos da tela. Não loga nada.
import {
  CONTACT_RESULTS_MAX, ErrorCode, LOOKUP_NUMBER_DEADLINE_MS, NUMBER_PROFILE_SUBTITLE_MAX, NUMBER_PROFILE_TITLE_MAX, OPEN_NUMBER_DEADLINE_MS,
  chatNameKey, lookupNumberParamsSchema, numberProfileSchema, openNumberParamsSchema, phoneDigits, samePhone,
} from '@zap/shared';
import type { LookupNumberResult, NumberProfile, OpenNumberResult } from '@zap/shared';
import { OPEN_MARK_SETTLE, clearOpenMark, markOpenedSettled } from './baseline';
import { cleanText, isUnread, readChatRow, realPace } from './chatlist';
import type { Pace } from './chatlist';
import { MSG as CONTACT_MSG, clickResultAndWait, domContactPage, isContactSection, searchInPanel, startPanelRun } from './contact';
import type { ContactItem, ContactPage, ContactResults, Failure, PanelOpenMessages, PanelSearchMessages } from './contact';
import { domListPrepPage, prepareChatList } from './listprep';
import { exclusive } from './lock';
import { CLICK_PACE } from './openchat';
import { CHAT_LIST_SELECTORS, queryAllFirst } from './selectors';

const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/** O que o lookup_number e o open_number precisam da página: a do open_contact e as não lidas pelos dígitos. */
export interface NumberPage<E = unknown> extends ContactPage<E> {
  /**
   * A lista de conversas mostra uma conversa (linha montada) cujo título tem forma de telefone com os dígitos do número, com não
   * lidas? null se nenhuma está montada.
   */
  listedUnreadPhone(e164: string): boolean | null;
}

/** Uma linha candidata (título ou linha de baixo com os dígitos do número). */
export interface NumberCandidate<E> {
  el: E;
  title: string;
  subtitle: string | null;
  /** Sob um cabeçalho da seção de contatos (isContactSection): é um contato salvo. */
  inContacts: boolean;
}

/** O que a lista de resultados diz sobre o número. */
export interface NumberMatch<E> {
  /** Linhas de resultado (fora a "(você)" e os cabeçalhos). */
  rows: number;
  candidates: NumberCandidate<E>[];
  /** Linhas (fora a "(você)") sem título legível: podem ser o número. */
  unreadable: number;
  /**
   * Linhas na seção de contatos que não são candidatas (fora a "(você)"): com o número inteiro digitado, o WhatsApp só mostra ali
   * um contato salvo com esse número, mesmo que a linha mostre só o nome dele (a confirmar ao vivo). Falha fechada.
   */
  contactRows: number;
}

/** Classifica os resultados para o número (canônico): a seção de cada linha é a do último cabeçalho antes dela. */
export function matchNumber<E>(items: readonly ContactItem<E>[], e164: string): NumberMatch<E> {
  const digits = e164.slice(1);
  const hit = (s: string | null | undefined): boolean => typeof s === 'string' && phoneDigits(s) === digits;
  const out: NumberMatch<E> = { rows: 0, candidates: [], unreadable: 0, contactRows: 0 };
  let inContacts = false;
  for (const item of items) {
    if (item.kind === 'header') {
      inContacts = isContactSection(item.text);
      continue;
    }
    // A linha "(você)" nunca conta (nem como candidata, nem como ilegível).
    if (item.self) continue;
    out.rows++;
    if (item.title === null) {
      out.unreadable++;
      continue;
    }
    const subtitle = item.subtitle ?? null;
    if (hit(item.title) || hit(subtitle)) out.candidates.push({ el: item.el, title: item.title, subtitle, inContacts });
    else if (inContacts) out.contactRows++;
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

/** Forma comparável dos resultados (para saber se pararam de mudar): com a linha de baixo. Fica só na memória. */
function numberResultsKey<E>(r: ContactResults<E>): string {
  return JSON.stringify([r.complete, r.items.map((i) => (i.kind === 'header' ? ['h', i.text] : ['r', i.title, i.subtitle ?? null, i.self]))]);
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
  contactAndOther: (n: number): string =>
    'A pesquisa do número mostrou uma linha com o número e ' + n + ' contato(s) salvo(s) que podem ser dele: não dá para saber quem é; ' +
    CLOSED,
  several: (n: number): string => n + ' linhas de resultado com esse número: não dá para saber qual é; ' + CLOSED,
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
} as const;

/** As falhas do painel antes da conferência: as do open_contact, com "número" no lugar de "nome" onde importa. */
const PANEL_MSG: PanelSearchMessages = {
  noButton: CONTACT_MSG.noButton, disabled: CONTACT_MSG.disabled, noSearch: CONTACT_MSG.noSearch, noFocus: CONTACT_MSG.noFocus,
  notCleared: CONTACT_MSG.notCleared, rejected: CONTACT_MSG.rejected, notTyped: NUMBER_MSG.notTyped, lateTyping: NUMBER_MSG.lateTyping, panelGone: CONTACT_MSG.panelGone,
  unstable: CONTACT_MSG.unstable,
};
const OPEN_MSG: PanelOpenMessages = {
  late: NUMBER_MSG.late, notClosed: NUMBER_MSG.notClosed, sameBefore: NUMBER_MSG.sameBefore, notLoaded: NUMBER_MSG.notLoaded,
};

type Verdict<E> = { ok: true; candidate: NumberCandidate<E> } | { ok: false; code: string; message: string };

/**
 * A conferência dos resultados assentados, na ordem: resultados demais, lista incompleta, linha ilegível (NUMBER_AMBIGUOUS); uma
 * candidata na seção de contatos, ou nenhuma candidata e linhas na seção de contatos (NUMBER_IS_CONTACT); uma candidata e linhas na
 * seção de contatos, ou mais de uma candidata (NUMBER_AMBIGUOUS); nenhuma (NUMBER_NOT_FOUND); perfil maior que os máximos do schema
 * (NUMBER_AMBIGUOUS: cortar mudaria a comparação do open_number).
 */
export function judgeNumber<E>(results: ContactResults<E>, e164: string): Verdict<E> {
  const m = matchNumber(results.items, e164);
  const no = (code: string, message: string): Verdict<E> => ({ ok: false, code, message });
  if (m.rows > CONTACT_RESULTS_MAX) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.tooMany(m.rows));
  if (!results.complete) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.incomplete);
  if (m.unreadable > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.unreadable(m.unreadable));
  const saved = m.candidates.filter((c) => c.inContacts).length;
  if (saved > 0) return no(ErrorCode.NUMBER_IS_CONTACT, NUMBER_MSG.isContact(saved));
  if (m.candidates.length === 0 && m.contactRows > 0) return no(ErrorCode.NUMBER_IS_CONTACT, NUMBER_MSG.isContact(m.contactRows));
  if (m.candidates.length === 1 && m.contactRows > 0) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.contactAndOther(m.contactRows));
  if (m.candidates.length > 1) return no(ErrorCode.NUMBER_AMBIGUOUS, NUMBER_MSG.several(m.candidates.length));
  const candidate = m.candidates[0];
  if (candidate === undefined) return no(ErrorCode.NUMBER_NOT_FOUND, NUMBER_MSG.notFound(m.rows));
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
    panelWaitMs: opts.panelWaitMs, typingBudgetMs: opts.typingBudgetMs, key: numberResultsKey, msg: PANEL_MSG,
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
    panelWaitMs: opts.panelWaitMs, typingBudgetMs: opts.typingBudgetMs, key: numberResultsKey, msg: PANEL_MSG,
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

  // (7) Relê logo antes do clique: a mesma linha, sozinha, com o mesmo perfil e a mesma pesquisa.
  const fresh = page.results();
  const again = fresh === null ? null : judgeNumber(fresh, number);
  if (again !== null && again.ok && !sameProfile(rowProfile(again.candidate), opts.profile)) {
    return closeAndFail(ErrorCode.NUMBER_PROFILE_CHANGED, NUMBER_MSG.profileChanged);
  }
  if (
    again === null || !again.ok || again.candidate.title !== candidate.title || again.candidate.subtitle !== candidate.subtitle ||
    page.searchValue() !== number
  ) {
    return closeAndFail(ErrorCode.CHAT_OPEN_FAILED, NUMBER_MSG.changed);
  }
  const target = again.candidate;
  // Segunda conferência das não lidas (pode ter chegado mensagem durante a pausa).
  if (unreadListed(target.title)) return closeAndFail(ErrorCode.CHAT_UNREAD, NUMBER_MSG.unread);

  // (8) Clica e espera a conversa abrir com o número (os mesmos dígitos) ou com o título da linha; se a conversa de antes já casava,
  // o cabeçalho tem que ser outro nó.
  const rowKey = chatNameKey(target.title);
  const matches = (t: string): boolean => samePhone(t, number) || chatNameKey(t) === rowKey;
  const opened = await clickResultAndWait(run, target.el, matches, { openWaitMs: opts.openWaitMs, msg: OPEN_MSG });
  if (typeof opened !== 'string') return opened;
  return { name: cleanText(opened), opened: true, ...(run.hidden || page.isHidden() ? { tabHidden: true as const } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Página de verdade e respostas do content script
// ---------------------------------------------------------------------------------------------

export function domNumberPage(doc: Document): NumberPage<Element> {
  return {
    ...domContactPage(doc),
    listedUnreadPhone(e164) {
      const rows = queryAllFirst(doc, CHAT_LIST_SELECTORS.row).map((el) => readChatRow(el)).filter((r) => r !== null);
      const hit = rows.filter((r) => samePhone(r.item.name, e164));
      return hit.length === 0 ? null : hit.some((r) => isUnread(r.item));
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
