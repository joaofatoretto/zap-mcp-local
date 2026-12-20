// Fixture do painel "Nova conversa" com um NÚMERO digitado na pesquisa (sessão 4.3: lookup_number, open_number). Parte da estrutura
// da fixture newchat-2026-12 (sonda mascarada de 2026-12-18: drawer-left > … > new-chat-drawer, a pesquisa do painel e a lista
// contact-list-key com um [role=listitem][data-testid=list-item-N] por item).
// SUPOSIÇÃO, até a sonda ao vivo com um número digitado: a forma da linha de resultado de um número (role=button > cell-frame-title >
// span[title] com o número formatado, cercado das marcas de direção U+202A/U+202C; cell-frame-secondary > span[title] com a linha de
// baixo, que pode ser o nome do perfil ou o recado), o cabeçalho da seção ("Não está nos seus contatos") e o que aparece para um
// número sem WhatsApp (lista vazia). Nada disso foi visto: veja docs/dom-map.md, "Pesquisa por número".
// Números só das faixas reservadas para ficção (Reino Unido +44 7700 900xxx, EUA +1 202-555-01xx); nomes e recados inventados.
import { CONTACT_RESULTS_MAX } from '@zap/shared';
import { drawerHtml } from './newchat-2026-12';

/** O número pedido (canônico) e como a suposição diz que o WhatsApp o mostra. */
export const NUMBER = '+447700900123';
export const NUMBER_SHOWN = '\u{202a}+44 7700 900123\u{202c}';
/** Outro número (outra pessoa) da mesma faixa de ficção. */
export const OTHER_NUMBER = '+447700900456';
export const OTHER_SHOWN = '\u{202a}+44 7700 900456\u{202c}';
/** Um número dos EUA (faixa de ficção), formatado com parênteses e hífen. */
export const US_NUMBER = '+12025550123';
export const US_SHOWN = '\u{202a}+1 (202) 555-0123\u{202c}';
/** O perfil inventado que o WhatsApp mostraria. */
export const PROFILE_NAME = '~Clínica Exemplo';
export const PROFILE_ABOUT = 'Recado inventado da clínica';
/** Rótulo suposto da seção de números fora dos contatos (a confirmar ao vivo). */
export const NOT_IN_CONTACTS = 'Não está nos seus contatos';

/** Um item da lista: cabeçalho, linha (título e linha de baixo; null: sem linha de baixo), a "(você)" ou uma linha sem título. */
export type NumberResultSpec =
  | { header: string }
  | {
    row: string;
    secondary?: string | null;
    /** false: o título sem o atributo title (só o texto, com um emoji como <img alt>). */
    titleAttr?: boolean;
    /** Um emoji como <img alt> depois do texto do título (lido pelo plainText quando não há title). */
    emojiAlt?: string;
  }
  | { self: string; secondary?: string }
  | { unreadable: true };

function item(spec: NumberResultSpec, n: number): string {
  const open = `<div role="listitem" data-testid="list-item-${n}" style="transform: translateY(${n * 72}px); position: absolute;">`;
  if ('header' in spec) return `${open}<div data-testid="section-header"><span>${spec.header}</span></div></div>`;
  let title = '';
  let secondary: string | null = null;
  let you = '';
  if ('unreadable' in spec) {
    title = '';
  } else if ('self' in spec) {
    const t = spec.self;
    title = `<span dir="auto" title="${t}">${t}</span>`;
    secondary = spec.secondary ?? 'Mensagem para você';
    you = '<span data-testid="you-label">(você)</span>';
  } else {
    const emoji = spec.emojiAlt === undefined ? '' : `<img alt="${spec.emojiAlt}" draggable="false">`;
    const full = spec.row + (spec.emojiAlt ?? '');
    title = spec.titleAttr === false
      ? `<span dir="auto">${spec.row}${emoji}</span>`
      : `<span dir="auto" title="${full}">${spec.row}${emoji}</span>`;
    secondary = spec.secondary === undefined ? null : spec.secondary;
  }
  const second = secondary === null ? '' : `<div data-testid="cell-frame-secondary"><span dir="auto" title="${secondary}">${secondary}</span></div>`;
  const inner = `
      <div><img alt="" draggable="false"></div>
      <div>
        <div role="gridcell"><div data-testid="cell-frame-title"><div><span><div><div>
          ${title}${you}
        </div></div></span></div></div></div>
        ${second}
      </div>`;
  const row = 'self' in spec ? `<div data-testid="message-yourself-row">${inner}</div>` : `<div data-testid="cell-frame-container">${inner}</div>`;
  return `${open}<div role="button" tabindex="-1">${row}</div></div>`;
}

/** Os itens numerados list-item-0, 1, ...; skip: pula esse N (um buraco, como numa lista virtualizada que não montou tudo). */
export function numberResultsHtml(specs: readonly NumberResultSpec[], o: { skip?: number } = {}): string {
  let n = 0;
  return specs.map((s) => {
    if (o.skip !== undefined && n === o.skip) n++;
    return item(s, n++);
  }).join('');
}

const EMPTY_LIST = '<div data-testid="contact-list-key"><div><div></div></div></div>';

/** O painel aberto com o texto da pesquisa e os itens dados (a lista da fixture newchat trocada pela dos números). */
export function numberDrawerHtml(o: { query?: string; results?: readonly NumberResultSpec[]; skip?: number } = {}): string {
  const base = drawerHtml({ query: o.query ?? '', results: [] });
  if (!base.includes(EMPTY_LIST)) throw new Error('fixture newchat mudou: lista vazia não encontrada');
  return base.replace(EMPTY_LIST, () =>
    `<div data-testid="contact-list-key"><div><div>${numberResultsHtml(o.results ?? [], o.skip === undefined ? {} : { skip: o.skip })}</div></div></div>`);
}

const filler = (i: number): NumberResultSpec => ({ row: 'Pessoa Inventada ' + (i + 1), secondary: 'Recado inventado' });

/** Os cenários da pesquisa com NUMBER digitado (todos SUPOSIÇÃO até a sonda ao vivo). */
export const NUMBER_SCENARIOS = {
  /** Uma linha com o número no título e o recado do perfil embaixo, sob o cabeçalho suposto. */
  profile: [{ header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: PROFILE_ABOUT }],
  /** Variante: o nome do perfil no título e o número embaixo. */
  profileAsTitle: [{ header: NOT_IN_CONTACTS }, { row: PROFILE_NAME, secondary: NUMBER_SHOWN }],
  /** Só o número, sem linha de baixo e sem cabeçalho. */
  onlyNumber: [{ row: NUMBER_SHOWN, secondary: null }],
  /** Número sem WhatsApp (suposição: a lista vazia). */
  none: [],
  /** Outra linha que não é o número (um resultado parecido). */
  otherOnly: [{ header: NOT_IN_CONTACTS }, { row: OTHER_SHOWN, secondary: PROFILE_ABOUT }],
  /** Duas linhas com o número. */
  two: [{ header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: PROFILE_ABOUT }, { row: PROFILE_NAME, secondary: NUMBER_SHOWN }],
  /** O número na seção de contatos: um contato salvo. */
  underContacts: [{ header: 'Contatos' }, { row: NUMBER_SHOWN, secondary: 'Recado inventado' }],
  /** Um contato salvo que mostra só o nome (o WhatsApp achou pelo número). */
  contactByName: [{ header: 'Contatos' }, { row: 'Fulana Teste', secondary: 'Recado inventado' }],
  /** A linha "(você)" com o número (a própria pessoa digitou o próprio número): nunca é candidata. */
  self: [{ self: NUMBER_SHOWN }],
  /** A "(você)" e a linha do número. */
  selfAndNumber: [{ self: 'Fulana Teste' }, { header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: PROFILE_ABOUT }],
  /** Uma linha sem título legível ao lado da do número. */
  unreadable: [{ header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: PROFILE_ABOUT }, { unreadable: true }],
  /** Uma lista longa: mais linhas do que dá para conferir, com o número no meio. */
  long: [
    { header: NOT_IN_CONTACTS }, { row: NUMBER_SHOWN, secondary: PROFILE_ABOUT },
    ...Array.from({ length: CONTACT_RESULTS_MAX + 1 }, (_, i) => filler(i)),
  ],
} satisfies Record<string, readonly NumberResultSpec[]>;
