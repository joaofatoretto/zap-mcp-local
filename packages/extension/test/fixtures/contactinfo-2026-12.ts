// Fixture do painel "Dados do contato" de uma conta comercial (sessão 4.9), na forma que o coordenador leu ao vivo em 2026-12-22 (só a
// estrutura; docs/dom-map.md, "Dados do contato"): o cabeçalho da conversa aberta mostra o nome da empresa, e o botão
// conversation-info-header-button[aria-label="Informações de contato"] dele abre, na coluna da direita, drawer-right >
// chat-info-drawer com o "Fechar", o contact-info-header ("Dados do contato"), o topo do cartão comercial
// (business-top-card-name-title > span[selectable-text] com o nome, seguido de um span com o número formatado) e a seção
// section-about-and-phone-number (o título "Recado e número de telefone", div[data-testid=container] com o recado e
// container_with_separator > span[selectable-text] > span com o número formatado).
// SUPOSIÇÃO (não visto): os invólucros entre essas peças (spans, divs, section); onde exatamente o span do número fica no topo do
// cartão (irmão do nome, o padrão aqui, ou irmão do business-top-card-name-title: topCardAfterTitle); a posição do título dentro do
// botão do cabeçalho. Todo texto é inventado: o nome da empresa, o recado e números só da faixa de ficção (+44 7700 900xxx).
import { SVG } from './whatsapp-2026-12';

/** O nome inventado de uma conta comercial (o que o cabeçalho mostra no lugar do número). */
export const BUSINESS_NAME = 'Padaria Inventada Ltda';
/** Um recado inventado (o texto do div[data-testid=container]). */
export const BUSINESS_ABOUT = 'Recado inventado da padaria: aberta das 7h às 19h';

/**
 * A conversa aberta de uma conta comercial: o cabeçalho com o botão de dados do contato (o título dentro dele) e a área de mensagens.
 * buttons: quantos botões de dados do contato (padrão 1; o segundo só pelo aria-label).
 */
export function businessConversationHtml(title: string, o: { buttons?: number } = {}): string {
  const n = o.buttons ?? 1;
  const titleHtml = `<div data-testid="conversation-info-header-chat-title"><span dir="auto">${title}</span></div>`;
  const first = n >= 1
    ? `<button data-testid="conversation-info-header-button" aria-label="Informações de contato" type="button" tabindex="0">${titleHtml}</button>`
    : `<div>${titleHtml}</div>`;
  const more = Array.from({ length: Math.max(0, n - 1) }, () => '<button aria-label="Informações de contato" type="button"></button>').join('');
  return `<div id="main"><header data-testid="conversation-header">
    <div data-testid="conversation-header-avatar"><div><img draggable="false" height="40" width="40" alt="" aria-hidden="true"></div></div>
    <div>${first}${more}</div>
  </header><div data-testid="conversation-panel-body"><div data-testid="conversation-panel-messages"></div></div></div>`;
}

/** O que o painel "Dados do contato" mostra. */
export interface ContactInfoSpec {
  /** O nome no topo do cartão comercial (padrão BUSINESS_NAME); null: sem o topo do cartão (um contato comum). */
  name?: string | null;
  /** Os números depois do nome no topo do cartão (padrão: um, o shown). */
  topCard?: readonly string[];
  /** O span do número no topo do cartão fica depois do business-top-card-name-title (e não dentro dele, depois do nome). */
  topCardAfterTitle?: boolean;
  /** As linhas de telefone da seção (padrão: uma, o shown). */
  phoneLines?: readonly string[];
  /** Quantas seções "Recado e número de telefone" (padrão 1; 0: nenhuma). */
  sections?: number;
  /** As linhas de telefone ficam depois da seção (irmãs dela), e não dentro: a outra leitura possível da estrutura ao vivo. */
  linesAfterSection?: boolean;
  /** Sem o cabeçalho "Dados do contato" (contact-info-header): um painel que não é o de um contato (o de um grupo, por exemplo). */
  noContactHeader?: boolean;
  /** Quantos botões "Fechar" (padrão 1). */
  closeButtons?: number;
}

/** O painel aberto (drawer-right > … > chat-info-drawer), para o número como a tela o mostra (shown). */
export function contactInfoDrawerHtml(shown: string, o: ContactInfoSpec = {}): string {
  const name = o.name === undefined ? BUSINESS_NAME : o.name;
  const top = o.topCard ?? [shown];
  const numbers = top.map((t) => `<span dir="auto">${t}</span>`).join('');
  const card = name === null ? '' : o.topCardAfterTitle
    ? `<div><div data-testid="business-top-card-name-title"><span data-testid="selectable-text" dir="auto">${name}</span></div>${numbers}</div>`
    : `<div><div data-testid="business-top-card-name-title"><span data-testid="selectable-text" dir="auto">${name}</span>${numbers}</div></div>`;
  const lines = (o.phoneLines ?? [shown])
    .map((l) => `<div data-testid="container_with_separator"><span data-testid="selectable-text" dir="auto"><span>${l}</span></span></div>`)
    .join('');
  const section = `<div data-testid="section-about-and-phone-number">
      <div><span>Recado e número de telefone</span></div>
      <div data-testid="container"><span data-testid="selectable-text" dir="auto">${BUSINESS_ABOUT}</span></div>
      ${o.linesAfterSection ? '' : lines}
    </div>${o.linesAfterSection ? lines : ''}`;
  const close = Array.from({ length: o.closeButtons ?? 1 }, () =>
    `<div><button aria-label="Fechar" type="button" tabindex="0"><span aria-hidden="true">${SVG}</span></button></div>`).join('');
  return `<div data-testid="drawer-right"><span><div tabindex="-1"><div data-testid="chat-info-drawer">
    <header>${close}${o.noContactHeader ? '<div><h1>Dados do grupo</h1></div>' : '<div data-testid="contact-info-header"><h1>Dados do contato</h1></div>'}</header>
    <section>${card}${Array.from({ length: o.sections ?? 1 }, () => section).join('')}</section>
  </div></div></span></div>`;
}
