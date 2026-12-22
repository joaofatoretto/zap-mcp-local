// Fixture do painel "Nova conversa" com um NÚMERO inteiro digitado na pesquisa, na forma da sonda ao vivo de 2026-12-22 (sessão 4.9;
// docs/dom-map.md, "Pesquisa por número"). Só a ESTRUTURA vem da sonda (texto mascarado nela); todo texto aqui é inventado, com números
// só da faixa reservada para ficção (Reino Unido +44 7700 900xxx).
// Forma vista: drawer-left > … > new-chat-drawer > div > network_directory_slide_picker > new_chat_contact_picker_contents, com:
// - header: Voltar, o título (drawer-title-body > h2) e um botão "Número de telefone";
// - chat-list-search-container com o input (na sonda, o número como a pessoa o digitou; aqui, o que o teste digitar);
// - div > span vazio;
// - um div com (a) div[tabindex=0][data-tab=3] > div vazio (nenhum contact-list-key) e (b) o bloco solto div[tabindex=-1]: o
//   cabeçalho div > div > div > h2 > span ("Não está na sua lista de contatos") e UMA linha div[data-testid=cell-frame-container]
//   [tabindex=0][data-tab=4], sem list-item: avatar, div > div[aria-colindex=2] > cell-frame-title > span[title][dir=auto] (o número
//   formatado), cell-frame-secondary > div > span[title][dir=auto] (o número de novo, na sonda) e div > span > button
//   [data-testid=new-chat-add-contact-btn][aria-label="Adicionar aos contatos"].
// SUPOSIÇÃO (não visto): a lista de contatos (contact-list-key, com list-item-N) dentro de div[tabindex=0][data-tab=3] quando há
// contatos com o número; o nome do perfil na linha de baixo (pushName); os casos com dois cabeçalhos, duas linhas, sem cabeçalho etc.
// (feitos para testar a falha fechada). A sonda não registra o atributo role: a fixture também não o põe na linha solta.
import { CONTACT_RESULTS_MAX } from '@zap/shared';
import { SVG } from './whatsapp-2026-12';
import { numberResultsHtml } from './newchat-number-2026-12';
import type { NumberResultSpec } from './newchat-number-2026-12';

/** O número pedido (canônico) e como a pessoa o vê na linha solta (inventado, na forma "+44 7700 900123"). */
export const LIVE_NUMBER = '+447700900123';
export const LIVE_SHOWN = '+44 7700 900123';
/** Outro número da mesma faixa de ficção. */
export const LIVE_OTHER_SHOWN = '+44 7700 900456';
/** Um nome de perfil inventado (o "~Nome" que o WhatsApp mostraria na linha de baixo de outros números: suposição). */
export const LIVE_PUSH_NAME = '~Clínica Exemplo';
/** O cabeçalho do bloco solto em pt-BR (a forma do texto mascarado da sonda). */
export const LIVE_NOT_IN_CONTACTS = 'Não está na sua lista de contatos';
/** O rótulo do botão da linha solta. */
export const LIVE_ADD_CONTACT = 'Adicionar aos contatos';

/**
 * Um item dos resultados: os da lista de contatos (NumberResultSpec, dentro de contact-list-key) ou os do bloco solto: um cabeçalho
 * solto, uma linha solta (addButtons: quantos botões "Adicionar aos contatos", padrão 1; secondary null: sem linha de baixo) ou uma
 * linha solta sem título.
 */
export type LiveSpec =
  | NumberResultSpec
  | { looseHeading: string }
  | { loose: string; secondary?: string | null; addButtons?: number }
  | { looseUnreadable: true };

const isLoose = (s: LiveSpec): boolean => 'looseHeading' in s || 'loose' in s || 'looseUnreadable' in s;

function addButton(): string {
  return `<button tabindex="0" data-tab="4" data-testid="new-chat-add-contact-btn" aria-disabled="false" type="button" aria-label="${LIVE_ADD_CONTACT}"><span aria-hidden="true">${SVG}</span></button>`;
}

function looseItem(spec: LiveSpec): string {
  if ('looseHeading' in spec) return `<div><div><div><h2><span>${spec.looseHeading}</span></h2></div></div></div>`;
  const unreadable = 'looseUnreadable' in spec;
  const title = unreadable || !('loose' in spec) ? '' : `<span title="${spec.loose}" dir="auto">${spec.loose}</span>`;
  const secondary = 'loose' in spec ? (spec.secondary === undefined ? spec.loose : spec.secondary) : null;
  const second = secondary === null ? '' : `<div data-testid="cell-frame-secondary"><div><span title="${secondary}" dir="auto">${secondary}</span></div></div>`;
  const buttons = 'loose' in spec ? spec.addButtons ?? 1 : 1;
  return `<div data-tab="4" tabindex="0" data-testid="cell-frame-container">
      <div><div><div><img alt="" draggable="false" tabindex="-1"></div></div></div>
      <div>
        <div aria-colindex="2"><div data-testid="cell-frame-title">${title}</div></div>
        ${second}
      </div>
      <div><span>${Array.from({ length: buttons }, addButton).join('')}</span></div>
    </div>`;
}

/**
 * A área de resultados (o último div do conteúdo do seletor): a lista de contatos, se algum item é dela (senão, o div vazio da
 * sonda), e o bloco solto, se algum item é dele. list: true força a lista (vazia) mesmo sem itens dela.
 */
export function liveResultsAreaHtml(specs: readonly LiveSpec[], o: { list?: boolean } = {}): string {
  const listSpecs = specs.filter((s) => !isLoose(s)) as NumberResultSpec[];
  const looseSpecs = specs.filter(isLoose);
  const list = listSpecs.length > 0 || o.list === true
    ? `<div data-testid="contact-list-key"><div><div>${numberResultsHtml(listSpecs)}</div></div></div>`
    : '<div></div>';
  const loose = looseSpecs.length === 0 ? '' : `<div tabindex="-1">${looseSpecs.map(looseItem).join('')}</div>`;
  return `<div tabindex="0" data-tab="3">${list}</div>${loose}`;
}

/** O painel aberto na forma da sonda de 2026-12-22, com o texto da pesquisa e os resultados dados. */
export function liveDrawerHtml(o: { query?: string; results?: readonly LiveSpec[]; list?: boolean } = {}): string {
  return `
  <div data-testid="drawer-left"><div><div data-testid="new-chat-drawer">
    <div><div data-testid="network_directory_slide_picker"><div data-testid="new_chat_contact_picker_contents">
      <header><div>
        <div><div><span><div><button data-tab="2" aria-label="Voltar" aria-disabled="false" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></div></span></div></div>
        <div data-testid="drawer-title-body"><h2><span><span><span>Nova conversa</span></span></span></h2></div>
        <span><div><div><span><div><button data-tab="2" aria-label="Número de telefone" aria-disabled="false" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></div></span></div></div></span>
      </div></header>
      <div data-testid="chat-list-search-container"><div><div><div dir="ltr"><div><div>
        <div><span aria-hidden="true">${SVG}</span></div>
        <div><input aria-label="" autocomplete="off" dir="ltr" type="text" value="${o.query ?? ''}" data-tab="3"></div>
      </div></div></div></div></div></div>
      <div><span></span></div>
      <div>${liveResultsAreaHtml(o.results ?? [], o.list === undefined ? {} : { list: o.list })}</div>
    </div></div></div>
  </div></div></div>`;
}

const filler = (i: number): NumberResultSpec => ({ row: 'Pessoa Inventada ' + (i + 1), secondary: 'Recado inventado' });
const HEAD: LiveSpec = { looseHeading: LIVE_NOT_IN_CONTACTS };

/** Os cenários com LIVE_NUMBER digitado. profile é a forma vista ao vivo; os demais testam variantes e a falha fechada. */
export const LIVE_SCENARIOS = {
  /** A forma da sonda: o cabeçalho e uma linha com o número no título e na linha de baixo. */
  profile: [HEAD, { loose: LIVE_SHOWN }],
  /** Variante (suposição): o nome do perfil na linha de baixo. */
  pushName: [HEAD, { loose: LIVE_SHOWN, secondary: LIVE_PUSH_NAME }],
  /** Variante (suposição): o nome do perfil no título e o número embaixo. */
  profileAsTitle: [HEAD, { loose: LIVE_PUSH_NAME, secondary: LIVE_SHOWN }],
  /** Só o número, sem linha de baixo. */
  onlyNumber: [HEAD, { loose: LIVE_SHOWN, secondary: null }],
  /** Sem o botão "Adicionar aos contatos", ou com dois: a linha vale, mas sem botão para o save_contact. */
  noAddButton: [HEAD, { loose: LIVE_SHOWN, addButtons: 0 }],
  twoAddButtons: [HEAD, { loose: LIVE_SHOWN, addButtons: 2 }],
  /** Nada (suposição para um número sem WhatsApp). */
  none: [],
  /** O cabeçalho sem a linha. */
  headingOnly: [HEAD],
  /** A linha sem o cabeçalho, ou sob um cabeçalho desconhecido. */
  noHeading: [{ loose: LIVE_SHOWN }],
  unknownHeading: [{ looseHeading: 'Seção inventada' }, { loose: LIVE_SHOWN }],
  /** O cabeçalho conhecido e depois outro, desconhecido, antes da linha. */
  headingThenUnknown: [HEAD, { looseHeading: 'Seção inventada' }, { loose: LIVE_SHOWN }],
  /** Duas linhas soltas (com o número e com outro). */
  two: [HEAD, { loose: LIVE_SHOWN }, { loose: LIVE_OTHER_SHOWN }],
  twoSame: [HEAD, { loose: LIVE_SHOWN }, { loose: LIVE_SHOWN, secondary: LIVE_PUSH_NAME }],
  /** Uma linha solta com outro número. */
  otherOnly: [HEAD, { loose: LIVE_OTHER_SHOWN }],
  /** Uma linha solta sem título. */
  unreadable: [HEAD, { looseUnreadable: true }],
  /** Lista de contatos (suposição): o número sob "Contatos", sem cabeçalho nenhum, sob outro cabeçalho, só o nome. */
  underContacts: [{ header: 'Contatos' }, { row: LIVE_SHOWN, secondary: 'Recado inventado' }],
  listNoHeader: [{ row: LIVE_SHOWN, secondary: 'Recado inventado' }],
  listOtherHeader: [{ header: 'Grupos' }, { row: LIVE_SHOWN, secondary: 'Recado inventado' }],
  contactByName: [{ header: 'Contatos' }, { row: 'Fulana Teste', secondary: 'Recado inventado' }],
  /** A linha solta e uma linha na lista de contatos ao mesmo tempo. */
  looseAndContact: [{ header: 'Contatos' }, { row: 'Fulana Teste', secondary: 'Recado inventado' }, HEAD, { loose: LIVE_SHOWN }],
  looseAndListNumber: [{ row: LIVE_SHOWN }, HEAD, { loose: LIVE_SHOWN }],
  /** A "(você)" com o número; e a "(você)" ao lado da linha solta. */
  self: [{ self: LIVE_SHOWN }],
  selfAndNumber: [{ self: 'Fulana Teste' }, HEAD, { loose: LIVE_SHOWN }],
  /** Mais linhas do que dá para conferir. */
  long: [...Array.from({ length: CONTACT_RESULTS_MAX }, (_, i) => filler(i)), HEAD, { loose: LIVE_SHOWN }],
} satisfies Record<string, readonly LiveSpec[]>;
