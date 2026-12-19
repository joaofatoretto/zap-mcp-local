// Fixture do painel "Nova conversa" com a pesquisa de contatos (sessão 4.2). Estrutura da sonda mascarada do app de 2026-12-18 com o
// painel aberto (docs/dom-map.md, "Painel Nova conversa"): drawer-left > … > new-chat-drawer com o header (Voltar), a pesquisa
// (chat-list-search-container com um input sem role=textbox), as células "Novo grupo"/"Novo contato" e a lista contact-list-key, com
// um [role=listitem][data-testid=list-item-N] por item: a linha "(você)" (message-yourself-row + you-label), cabeçalhos de seção
// (section-header) e linhas de contato.
// SUPOSIÇÃO: a forma de uma linha de contato (role=button > cell-frame-title > span[title]) e os cabeçalhos da pesquisa com texto
// ("Contatos", "Grupos"...) não foram vistos (a sonda colapsou os nós repetidos e foi tirada sem texto na pesquisa): seguem a
// linha "(você)". Todos os nomes são inventados.
import { SVG, chatRow, emojiHeaderTitle } from './whatsapp-2026-12';
import type { ChatRowSpec } from './whatsapp-2026-12';

/** Um item da lista de resultados: cabeçalho de seção, linha de contato ou a linha da própria pessoa. */
export type ResultSpec =
  | { header: string }
  | { contact: string; about?: string }
  | { self: string };

/** Nome inventado da própria pessoa (a linha "(você)"). */
export const SELF_NAME = 'Fulana Teste';

function item(spec: ResultSpec, n: number): string {
  const open = `<div role="listitem" data-testid="list-item-${n}" style="transform: translateY(${n * 72}px); position: absolute;">`;
  if ('header' in spec) return `${open}<div data-testid="section-header"><span>${spec.header}</span></div></div>`;
  const isSelf = 'self' in spec;
  const name = isSelf ? spec.self : spec.contact;
  const about = isSelf ? 'Mensagem para você' : spec.about ?? 'Recado inventado';
  const you = isSelf ? '<span data-testid="you-label">(você)</span>' : '';
  const inner = `
      <div><img alt="" draggable="false"></div>
      <div>
        <div role="gridcell"><div data-testid="cell-frame-title"><div><span><div><div>
          <span dir="auto" title="${name}">${name}</span>${you}
        </div></div></span></div></div></div>
        <div data-testid="cell-frame-secondary"><span dir="auto" title="${about}">${about}</span></div>
      </div>`;
  const row = isSelf ? `<div data-testid="message-yourself-row">${inner}</div>` : `<div data-testid="cell-frame-container">${inner}</div>`;
  return `${open}<div role="button" tabindex="-1">${row}</div></div>`;
}

/** Os itens na ordem dada, numerados list-item-0, 1, ... (reverse: o DOM em ordem inversa, como numa lista virtualizada). */
export function resultsHtml(specs: readonly ResultSpec[], o: { reverse?: boolean } = {}): string {
  const items = specs.map((s, i) => item(s, i));
  return (o.reverse ? items.reverse() : items).join('');
}

/** A lista sem nada na pesquisa: a linha "(você)", o índice "#" e alguns contatos. */
export const NO_QUERY_RESULTS: readonly ResultSpec[] = [
  { self: SELF_NAME }, { header: '#' }, { contact: 'Ana Exemplo' }, { contact: 'Bruno Teste' }, { contact: 'Carla Modelo' },
];

/** O painel aberto, com o texto da pesquisa e a lista de resultados. */
export function drawerHtml(o: { query?: string; results?: readonly ResultSpec[]; reverse?: boolean; list?: boolean; search?: boolean } = {}): string {
  const search = o.search === false ? '' : `
      <div data-testid="chat-list-search-container"><div><div dir="ltr"><div><div>
        <div><span aria-hidden="true">${SVG}</span></div>
        <div><input aria-label="Pesquisar nome ou número" autocomplete="off" dir="ltr" placeholder="Pesquisar nome, número ou @nome de usuário" type="text" value="${o.query ?? ''}" data-tab="3"></div>
      </div></div></div></div></div>`;
  const list = o.list === false ? '' : `<div data-testid="contact-list-key"><div><div>${resultsHtml(o.results ?? NO_QUERY_RESULTS, { reverse: o.reverse ?? false })}</div></div></div>`;
  return `
  <div data-testid="drawer-left"><div><div data-testid="new-chat-drawer">
    <header><button aria-label="Voltar" type="button"><span aria-hidden="true">${SVG}</span></button><div data-testid="drawer-title-body"><h2>Nova conversa</h2></div></header>
    ${search}
    <div role="button" data-testid="new-chat-drawer-new-group-cell" aria-label="Novo grupo"><span>Novo grupo</span></div>
    <div role="button" data-testid="new-chat-drawer-new-contact-cell" aria-label="Novo contato"><span>Novo contato</span></div>
    <button aria-label="Número de telefone" type="button"><span aria-hidden="true">${SVG}</span></button>
    ${list}
  </div></div></div>`;
}

/** Linhas da lista de conversas por trás do painel (a pesquisa principal fica em #side, como na fixture da página). */
export function sideHtml(rows: readonly ChatRowSpec[]): string {
  return `
  <div id="side">
    <div data-testid="chat-list-search-container"><div><div dir="ltr"><div><div>
      <div><input id="_r_q_" role="textbox" aria-label="Pesquisar ou começar uma nova conversa" autocomplete="off" dir="ltr" placeholder="Pesquisar ou começar uma nova conversa" type="text" value="" data-tab="3"></div>
    </div></div></div></div></div>
    <div id="pane-side"><div data-testid="chat-list"><div role="grid" aria-label="Lista de conversas" aria-rowcount="${rows.length}">${rows.map(chatRow).join('')}</div></div></div>
  </div>`;
}

/**
 * Uma conversa aberta (cabeçalho com o título e a área de mensagens), para o waitForOpen. Com emojiAlt: o título como a sonda de
 * 2026-12-19 viu um nome com emoji (sem title; o nome num nó de texto e o emoji como <img> com esse alt; emojiHeaderTitle).
 */
export function conversationHtml(title: string, o: { emojiAlt?: string } = {}): string {
  const head = o.emojiAlt === undefined
    ? `<div data-testid="conversation-info-header-chat-title" title="${title}"><span dir="auto">${title}</span></div>`
    : emojiHeaderTitle(title, o.emojiAlt);
  return `<div id="main"><header data-testid="conversation-header">${head}</header><div data-testid="conversation-panel-body"><div data-testid="conversation-panel-messages"></div></div></div>`;
}

/** A página: cabeçalho da lista com o botão "Nova conversa", a lista, o painel (se aberto) e a conversa (se houver). */
export function newChatPageHtml(o: { button?: 'ok' | 'disabled' | 'none'; drawer?: string | null; rows?: readonly ChatRowSpec[]; conversation?: string | null } = {}): string {
  const button = o.button === 'none' ? '' : o.button === 'disabled'
    ? '<button aria-label="Nova conversa" aria-disabled="true" disabled type="button"></button>'
    : '<button aria-label="Nova conversa" type="button"></button>';
  return `
<div id="app"><div><div tabindex="-1"><div data-testid="wa-web-main-screen"><div tabindex="-1">
  <header data-testid="chatlist-header"><div data-testid="new-chat-prefetch-wrapper">${button}</div></header>
  <div data-zap-slot="drawer">${o.drawer ?? ''}</div>
  ${sideHtml(o.rows ?? [])}
  <div data-zap-slot="main">${o.conversation ?? ''}</div>
</div></div></div></div></div>`;
}
