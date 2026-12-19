// Fixture do menu de uma mensagem e da citação pendente (sessão 2.4), com a estrutura vista nas sondas do menu_probe com target
// message de 2026-12-18 (docs/dom-map.md, "Menu da mensagem e citação pendente"): a seta do menu (icon-down-context) e o botão de
// reação que aparecem dentro do balão com o ponteiro por cima; dois [role=menu] montados sob #app (a barra de reações, sem itens,
// dentro de um div[role=dialog], e o menu de itens, com um button[role=menuitem] por item); e a citação pendente no footer
// (popup_panel > quoted-message + compose-quoted-message-cancel). Rótulos são textos fixos da interface; nomes e textos, inventados.
import { SVG } from './whatsapp-2026-12';

/** Itens do menu de uma mensagem minha de texto, na ordem vista. O sexto rótulo veio mascarado na sonda: aqui, um inventado. */
export const MESSAGE_MENU_LABELS: readonly string[] = ['Responder', 'Copiar', 'Reagir', 'Encaminhar', 'Fixar', 'Rótulo Inventado', 'Favoritar', 'Apagar'];

/** A seta do menu da mensagem (só existe com o ponteiro por cima do balão). O aria-label real veio mascarado; aqui, inventado. */
export const MESSAGE_MENU_BUTTON_HTML =
  `<div role="button" data-testid="icon-down-context" aria-label="Rótulo inventado do menu" tabindex="0"><span aria-hidden="true" data-icon="down-context">${SVG}</span></div>`;
/** O botão de reação, ao lado da seta (nunca é tocado). */
export const REACTION_BUTTON_HTML =
  `<div role="button" data-testid="reaction-entry-point" aria-label="Reagir" tabindex="0"><span aria-hidden="true">${SVG}</span></div>`;

/** A barra de reações: um [role=menu] sem nenhum [role=menuitem], dentro de um div[role=dialog]. Os emojis são botões comuns. */
export const REACTION_BAR_HTML =
  '<div data-fake-layer="reactions"><div role="dialog"><div role="menu" tabindex="-1"><div>' +
  ['👍', '❤️', '😂'].map((e) => `<button type="button" aria-label="${e}"><span>${e}</span></button>`).join('') +
  '</div></div></div></div>';

/** O menu de itens da mensagem (dentro de uma camada filha de #app). O primeiro item tem tabindex=0 (recebe o foco). */
export function messageMenuHtml(labels: readonly string[]): string {
  const item = (label: string, i: number): string =>
    `<button role="menuitem" type="button" tabindex="${i === 0 ? 0 : -1}" aria-label="${label}"><div><div><span>${label}</span></div></div></button>`;
  return `<div data-fake-layer="items"><span><div role="menu" tabindex="-1" aria-orientation="vertical"><div>${labels.map(item).join('')}</div></div></span></div>`;
}

export interface QuoteStripSpec {
  /** Autor de uma mensagem de outra pessoa (data-testid=author); sem ele, a citação é de mensagem minha ("Você"). */
  author?: string;
  text: string;
  /** Citação de mídia: o ícone chat-msg-symbol antes do texto (rótulo curto ou duração). */
  media?: boolean;
}

/** A citação pendente acima da caixa de texto (vai no começo do primeiro div do footer). */
export function quoteStripHtml(q: QuoteStripSpec): string {
  const author = q.author ? `<span data-testid="author" dir="auto">${q.author}</span>` : '<span dir="auto">Você</span>';
  const media = q.media ? `<div data-testid="chat-msg-symbol"><span aria-hidden="true">${SVG}</span></div>` : '';
  return `<span data-fake-strip=""><div data-testid="popup_panel"><div>
    <div><div data-testid="quoted-message"><div role="button" aria-label="Mensagem citada" tabindex="0" data-tab="9">
      <span data-testid="quoted-message-color-bar"></span>
      <div><div><div>${author}</div><div></div><div dir="ltr">${media}<span data-testid="selectable-text" dir="auto">${q.text}</span></div></div></div>
    </div></div></div>
    <div><span data-testid="compose-quoted-message-cancel"><button aria-label="Cancelar" type="button" data-tab="10"><span aria-hidden="true">${SVG}</span></button></span></div>
  </div></div></span>`;
}

/** Põe a citação pendente no footer da conversa aberta. */
export function insertQuoteStrip(doc: Document, q: QuoteStripSpec): void {
  doc.querySelector('#main footer > div')!.insertAdjacentHTML('afterbegin', quoteStripHtml(q));
}
