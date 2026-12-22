// Conferência do número pelos dados do contato (sessão 4.9): o open_number de uma conta comercial. Ao vivo (2026-12-22), o clique na
// linha do número no painel "Nova conversa" abriu a conversa certa, mas o cabeçalho mostrava o nome da empresa, não o número; o
// open_number não reconhecia esse título e falhava depois da espera (nada digitado). Agora, quando o painel fechou e o cabeçalho é um
// nó NOVO com um título que não é o número nem o título da linha, o open_number confere como uma pessoa: para um instante, clica no
// botão de dados do contato do cabeçalho da conversa aberta, espera o painel "Dados do contato" e lê o telefone dele (a linha da seção
// "Recado e número de telefone" e, numa conta comercial, o número do topo do cartão): só segue com exatamente os dígitos do número.
// Depois fecha o painel pelo "Fechar" dele e confere que o cabeçalho é o mesmo nó, com o mesmo título.
// Os seletores (CONTACT_INFO_SELECTORS) vieram de uma leitura ao vivo do coordenador (docs/dom-map.md, "Dados do contato"). Daqui só
// saem dígitos e contagens: o título, o nome da empresa e o recado (texto de terceiros) nunca vão para mensagens de erro nem logs. Não
// loga nada.
import { ErrorCode, phoneDigits } from '@zap/shared';
import { cleanText } from './chatlist';
import type { ContactPage, Failure, PanelRun } from './contact';
import { CLICK_PACE } from './pointer';
import { CONTACT_INFO_SELECTORS, CONVERSATION_SELECTORS, plainText, queryFirst, selectorList } from './selectors';
import type { SelectorEntry } from './selectors';

const fail = (code: string, message: string): Failure => ({ ok: false, error: { code, message } });

/**
 * Tempos da conferência: o painel tem até openMs para abrir e mostrar o número; o "Fechar" tem até closeMs para fechá-lo (e pode passar
 * do prazo do open_number em até closeOverrunMs: deixar o painel aberto é pior); sem minLeftMs de prazo, o botão nem é clicado. Um
 * painel que só mostra o número do topo do cartão (sem a linha de telefone) só vale depois de continuar assim por topOnlyMs (a linha de
 * telefone, que é a preferida, pode aparecer um instante depois), sempre dentro de openMs.
 */
export const CONTACT_INFO_WAIT = { openMs: 4_000, closeMs: 2_000, closeOverrunMs: 1_500, minLeftMs: 2_500, topOnlyMs: 1_000, lateMs: 600 } as const;
const POLL_MS = 150;

/** O que o painel "Dados do contato" mostra, reduzido a contagens e dígitos (o texto nunca sai da página). */
export interface ContactInfoRead {
  /** Quantas seções "Recado e número de telefone" há no painel. */
  sections: number;
  /** Os dígitos (phoneDigits) de cada linha de telefone dessas seções; null: o texto não tem forma de telefone. */
  phoneLines: (string | null)[];
  /** Os dígitos de cada span do número no topo do cartão comercial (CONTACT_INFO_SELECTORS.topCardNumber); null: sem forma de telefone. */
  topCard: (string | null)[];
  /**
   * Revisão da sessão 4.9: quantos cabeçalhos "Dados do contato" (contact-info-header, lido ao vivo) o painel tem. A página de verdade
   * sempre o lê; tem que ser exatamente 1 (o painel de um grupo, por exemplo, não é o de um contato). Ausente só em páginas de teste.
   */
  headers?: number;
}

/** O que a conferência precisa da página, além do painel "Nova conversa". Fácil de imitar nos testes. */
export interface ContactInfoPage<E = unknown> {
  /** Os botões de dados do contato dentro do cabeçalho header (o nó do cabeçalho da conversa aberta), pela união dos seletores. */
  infoButtons(header: E): E[];
  /** Quantos painéis "Dados do contato" estão montados na página. */
  infoDrawers(): number;
  /** O painel, se há exatamente um montado: o que ele mostra (só dígitos e contagens); senão null. */
  readInfo(): ContactInfoRead | null;
  /** Os botões "Fechar" do painel, se há exatamente um painel (pela união dos seletores); senão nenhum. */
  infoCloseButtons(): E[];
}

const PREFIX = 'A conversa abriu com um nome no cabeçalho (talvez uma conta comercial), e ';
const NOTHING = ' nada foi digitado (confira a tela antes de repetir).';

/** Mensagens da conferência: só contagens e tempos, nunca o número, o título nem o que o painel mostra. */
export const CONTACT_INFO_MSG = {
  changed: PREFIX + 'ela mudou antes de eu conferir o número nos dados do contato:' + NOTHING,
  late: PREFIX + 'o tempo acabou antes de eu conferir o número nos dados do contato:' + NOTHING,
  alreadyOpen: PREFIX + 'o painel "Dados do contato" já estava aberto (pode ser de outra conversa): não cliquei nele;' + NOTHING,
  noButton: (n: number): string =>
    PREFIX + 'não achei exatamente um botão de dados do contato no cabeçalho dela (' + n + ' achado(s)): não cliquei;' + NOTHING,
  notOpened: (s: string): string => PREFIX + 'o painel "Dados do contato" não abriu em ' + s + ' s:' + NOTHING,
  drawers: (n: number): string => PREFIX + n + ' painéis "Dados do contato" ficaram abertos (o esperado é 1):' + NOTHING,
  sections: (n: number): string =>
    PREFIX + 'os dados do contato mostram ' + n + ' seções de recado e telefone (o esperado é 1): não dá para conferir o número;' +
    NOTHING,
  phoneLines: (n: number): string =>
    PREFIX + 'os dados do contato mostram ' + n + ' linhas de telefone (o esperado é 1): não dá para conferir o número;' + NOTHING,
  notContact: PREFIX + 'o painel que abriu não é o de dados de um contato (sem exatamente um cabeçalho "Dados do contato"):' + NOTHING,
  noPhone: PREFIX + 'os dados do contato não mostram o telefone (nem a linha de telefone nem um número só no topo):' + NOTHING,
  digits: PREFIX + 'o telefone nos dados do contato não é o número pedido (outros dígitos, ou sem forma de telefone):' + NOTHING,
  topCard: PREFIX + 'o número no topo dos dados do contato não confere com o pedido (outros dígitos, ou mais de um):' + NOTHING,
  changedAfter: PREFIX + 'o cabeçalho mudou enquanto eu conferia os dados do contato:' + NOTHING,
  notClosedSuffix: 'ATENÇÃO: o painel "Dados do contato" ficou aberto na direita: feche-o e confira a tela.',
  notClosed: PREFIX + 'o número confere, mas o painel "Dados do contato" não fechou:' + NOTHING,
} as const;

type Judged = { ok: true; topOnly?: true } | { ok: false; message: string };

/**
 * Confere o painel lido contra o número canônico (falha fechada):
 * - mais de uma seção "Recado e número de telefone", ou mais de uma linha de telefone: falha;
 * - com a linha de telefone (o caminho principal): os dígitos dela têm que ser exatamente os do número; e, se o topo do cartão
 *   comercial mostra números (spans com forma de telefone), tem que ser exatamente um, com os mesmos dígitos;
 * - sem a linha de telefone: só passa o topo do cartão com exatamente um span, com forma de telefone e exatamente os dígitos (decisão
 *   da sessão 4.9: o topo sozinho é o número que o WhatsApp mostra para a conta comercial; qualquer outra coisa falha).
 */
export function judgeContactInfo(read: ContactInfoRead, e164: string): Judged {
  const digits = e164.slice(1);
  const no = (message: string): Judged => ({ ok: false, message });
  if (read.headers !== undefined && read.headers !== 1) return no(CONTACT_INFO_MSG.notContact);
  if (read.sections > 1) return no(CONTACT_INFO_MSG.sections(read.sections));
  if (read.phoneLines.length > 1) return no(CONTACT_INFO_MSG.phoneLines(read.phoneLines.length));
  const top = read.topCard.filter((d): d is string => d !== null);
  if (read.phoneLines.length === 1) {
    // Revisão da sessão 4.9: a linha de telefone só vale com exatamente uma seção "Recado e número de telefone".
    if (read.sections !== 1) return no(CONTACT_INFO_MSG.sections(read.sections));
    if (read.phoneLines[0] !== digits) return no(CONTACT_INFO_MSG.digits);
    if (top.length > 1 || (top.length === 1 && top[0] !== digits)) return no(CONTACT_INFO_MSG.topCard);
    return { ok: true };
  }
  if (read.topCard.length === 0) return no(CONTACT_INFO_MSG.noPhone);
  if (read.topCard.length !== 1 || read.topCard[0] !== digits) return no(CONTACT_INFO_MSG.topCard);
  return { ok: true, topOnly: true };
}

/** A conversa aberta, como a conferência a recebeu: o nó do cabeçalho e o título lido. */
export interface VerifiedTarget<E> {
  node: E;
  title: string;
}

/**
 * A conferência pelos dados do contato (passo 9 do open_number). null: o número confere, o painel fechou e o cabeçalho é o mesmo nó
 * com o mesmo título; senão a falha (CHAT_OPEN_FAILED; nada foi digitado). Nunca clica em nada além do botão de dados do contato do
 * cabeçalho da conversa aberta e do "Fechar" do painel.
 */
export async function verifyByContactInfo<E>(
  run: PanelRun<E>, page: ContactPage<E> & ContactInfoPage<E>, e164: string, target: VerifiedTarget<E>,
): Promise<Failure | null> {
  const { pace, deadline, pause } = run;
  const failed = (message: string): Failure => fail(ErrorCode.CHAT_OPEN_FAILED, message);
  const same = (): boolean => {
    const c = page.conversation();
    return c !== null && c.node === target.node && c.title === target.title && !page.panelOpen();
  };

  // (a) Como uma pessoa: um instante olhando o cabeçalho. A conversa tem que continuar a mesma.
  await pause(CLICK_PACE.hoverMs);
  if (!same()) return failed(CONTACT_INFO_MSG.changed);
  if (deadline - pace.now() < CONTACT_INFO_WAIT.minLeftMs) return failed(CONTACT_INFO_MSG.late);
  // Um painel já aberto pode ser o de outra conversa: nada é clicado.
  if (page.infoDrawers() > 0) return failed(CONTACT_INFO_MSG.alreadyOpen);
  const buttons = page.infoButtons(target.node);
  const [button] = buttons;
  if (buttons.length !== 1 || button === undefined) return failed(CONTACT_INFO_MSG.noButton(buttons.length));

  // (b) O clique de pessoa no botão e a espera do painel com o número (limitada ao prazo).
  await page.click(button, pace);
  const openMs = Math.max(0, Math.min(CONTACT_INFO_WAIT.openMs, deadline - pace.now()));
  const openUntil = pace.now() + openMs;
  const check = (): Judged => {
    const n = page.infoDrawers();
    if (n === 0) return { ok: false, message: CONTACT_INFO_MSG.notOpened((openMs / 1000).toFixed(1)) };
    if (n > 1) return { ok: false, message: CONTACT_INFO_MSG.drawers(n) };
    const read = page.readInfo();
    if (read === null) return { ok: false, message: CONTACT_INFO_MSG.notOpened((openMs / 1000).toFixed(1)) };
    return judgeContactInfo(read, e164);
  };
  let verdict = check();
  // Só o topo do cartão: espera um pouco a linha de telefone (a preferida) aparecer; continuando assim por topOnlyMs, vale.
  let topOnlySince: number | null = null;
  while (pace.now() < openUntil) {
    if (verdict.ok && verdict.topOnly !== true) break;
    if (verdict.ok) {
      topOnlySince ??= pace.now();
      if (pace.now() - topOnlySince >= CONTACT_INFO_WAIT.topOnlyMs) break;
    } else {
      topOnlySince = null;
    }
    await pace.sleep(POLL_MS);
    verdict = check();
  }

  // (c) Fecha o painel pelo "Fechar" dele (dê certo ou não a conferência) e espera ele sumir.
  const closed = await closeInfo(run, page);
  if (!verdict.ok) return failed(closed ? verdict.message : verdict.message + ' ' + CONTACT_INFO_MSG.notClosedSuffix);
  if (!closed) return failed(CONTACT_INFO_MSG.notClosed + ' ' + CONTACT_INFO_MSG.notClosedSuffix);
  // (d) O cabeçalho continua o mesmo nó, com o mesmo título.
  if (!same()) return failed(CONTACT_INFO_MSG.changedAfter);
  return null;
}

/** Fecha o painel "Dados do contato" (um clique de pessoa no "Fechar", uma vez só). true se não ficou nenhum painel aberto. */
async function closeInfo<E>(run: PanelRun<E>, page: ContactInfoPage<E> & Pick<ContactPage<E>, 'click'>): Promise<boolean> {
  const { pace, deadline, pause } = run;
  // Revisão da sessão 4.9: um painel que abre atrasado (depois da espera) também tem que ser fechado: olha mais um instante.
  const lateUntil = Math.min(pace.now() + CONTACT_INFO_WAIT.lateMs, deadline + CONTACT_INFO_WAIT.closeOverrunMs);
  while (page.infoDrawers() === 0 && pace.now() < lateUntil) await pace.sleep(POLL_MS);
  if (page.infoDrawers() === 0) return true;
  const buttons = page.infoCloseButtons();
  const [close] = buttons;
  if (buttons.length !== 1 || close === undefined) return false;
  await pause(CLICK_PACE.hoverMs);
  await page.click(close, pace);
  const until = Math.min(pace.now() + CONTACT_INFO_WAIT.closeMs, deadline + CONTACT_INFO_WAIT.closeOverrunMs);
  while (page.infoDrawers() > 0 && pace.now() < until) await pace.sleep(POLL_MS);
  return page.infoDrawers() === 0;
}

// ---------------------------------------------------------------------------------------------
// Página de verdade
// ---------------------------------------------------------------------------------------------

/**
 * Todos os elementos achados por todos os seletores da entrada (o primário e as alternativas, juntos, sem repetir), fora os que estão
 * dentro de outro achado (um span dentro do botão não conta à parte).
 */
function unionOf(root: ParentNode, e: SelectorEntry): Element[] {
  const found = new Set<Element>();
  for (const s of selectorList(e)) for (const el of Array.from(root.querySelectorAll(s))) found.add(el);
  const all = [...found];
  return all.filter((el) => !all.some((other) => other !== el && other.contains(el)));
}

/** Os dígitos do texto do elemento (com os emojis como texto), ou null sem forma de telefone. */
const digitsOf = (el: Element): string | null => phoneDigits(cleanText(plainText(el)));

export function domContactInfoPage(doc: Document): ContactInfoPage<Element> {
  const drawers = (): Element[] => unionOf(doc, CONTACT_INFO_SELECTORS.drawer);
  const one = (): Element | null => {
    const all = drawers();
    return all.length === 1 ? all[0]! : null;
  };
  return {
    infoButtons(header) {
      // Só o cabeçalho da conversa aberta agora (#main), e só se ele ainda está na página.
      const root = queryFirst(doc, CONVERSATION_SELECTORS.root);
      if (!header.isConnected || root === null || !root.contains(header)) return [];
      return unionOf(header, CONTACT_INFO_SELECTORS.headerButton);
    },
    infoDrawers: () => drawers().length,
    readInfo() {
      const drawer = one();
      if (drawer === null) return null;
      const sections = unionOf(drawer, CONTACT_INFO_SELECTORS.aboutAndPhone);
      const inSections = [...new Set(sections.flatMap((s) => unionOf(s, CONTACT_INFO_SELECTORS.phoneLine)))];
      // Revisão do subcoordenador: a leitura ao vivo diz "a seção, depois o recado, depois a linha do telefone", sem deixar claro se a
      // linha fica DENTRO da seção ou ao lado dela. Sem nenhuma linha dentro da seção, valem as linhas do painel inteiro que têm forma
      // de telefone (exatamente uma, com exatamente os dígitos: judgeContactInfo).
      // Revisão da sessão 4.9: o painel inteiro não (num painel de grupo, a linha de um membro teria a mesma forma): só com exatamente
      // uma seção, e só no pai dela.
      const scope = sections.length === 1 ? sections[0]!.parentElement : null;
      const lines = inSections.length > 0
        ? inSections
        : scope === null ? [] : unionOf(scope, CONTACT_INFO_SELECTORS.phoneLine).filter((el) => digitsOf(el) !== null);
      return {
        headers: unionOf(drawer, CONTACT_INFO_SELECTORS.header).length,
        sections: sections.length,
        phoneLines: lines.map(digitsOf),
        topCard: unionOf(drawer, CONTACT_INFO_SELECTORS.topCardNumber).map(digitsOf),
      };
    },
    infoCloseButtons() {
      const drawer = one();
      return drawer === null ? [] : unionOf(drawer, CONTACT_INFO_SELECTORS.close);
    },
  };
}
