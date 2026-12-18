// Fixture do menu da conversa (sessão 1.4), com a estrutura vista nas sondas do menu_probe de 2026-12-18 (docs/dom-map.md,
// "Menu da conversa"): a seta do menu (context-btn) que aparece na última coluna da linha com o ponteiro por cima, e o menu
// (div[role=menu] com um button[role=menuitem] por item, aria-label = texto visível) montado fora da lista, sob #app.
// Os rótulos dos itens são textos fixos da interface do WhatsApp; não há dado de usuário aqui.
import { SVG } from './whatsapp-2026-12';

/** Itens do menu da linha de uma conversa lida (a ordem vista na sonda). */
export const ROW_MENU_LABELS: readonly string[] = [
  'Arquivar conversa', 'Silenciar notificações', 'Fixar conversa', 'Marcar como não lida', 'Adicionar aos favoritos', 'Mudar lista',
  'Bloquear', 'Limpar conversa', 'Apagar conversa',
];
/** O mesmo menu numa conversa não lida: "Marcar como lida" no lugar de "Marcar como não lida". */
export const ROW_MENU_LABELS_UNREAD: readonly string[] = ROW_MENU_LABELS.map((l) => (l === 'Marcar como não lida' ? 'Marcar como lida' : l));
/** Itens do menu "Mais opções" do cabeçalho de um grupo (não tem "Marcar como não lida"). */
export const HEADER_MENU_LABELS: readonly string[] = [
  'Dados do grupo', 'Pesquisar', 'Selecionar mensagens', 'Reativar notificações', 'Tema da conversa', 'Adicionar aos favoritos',
  'Adicionar à lista', 'Exportar conversa', 'Fechar conversa', 'Limpar conversa', 'Sair do grupo',
];

/** A seta do menu da linha (vai no terceiro span da última coluna da linha, só com o ponteiro por cima). */
export const CONTEXT_BUTTON_HTML =
  `<button data-testid="context-btn" aria-haspopup="menu" aria-expanded="false" tabindex="-1" type="button"><span aria-hidden="true">${SVG}</span></button>`;

/** Botão "Mais opções" do cabeçalho da conversa aberta (o único do header com aria-haspopup=menu). */
export const HEADER_MENU_BUTTON_HTML =
  `<div><button data-tab="6" aria-label="Mais opções" aria-disabled="false" aria-haspopup="menu" aria-expanded="false" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></div>`;

/** O menu aberto, como o WhatsApp o monta (dentro de uma camada filha de #app). O primeiro item tem tabindex=0 (recebe o foco). */
export function menuHtml(labels: readonly string[]): string {
  const item = (label: string, i: number): string =>
    `<button role="menuitem" type="button" tabindex="${i === 0 ? 0 : -1}" aria-label="${label}"><div><div><span>${label}</span></div></div></button>`;
  // Separador antes de "Bloquear" (no menu da linha), como na sonda.
  const items = labels.map((l, i) => (l === 'Bloquear' ? '<div role="separator"></div>' : '') + item(l, i)).join('');
  return `<div><span><div role="menu" tabindex="-1" aria-orientation="vertical"><div>${items}</div></div></span></div>`;
}

/** Emblema "marcada como não lida" (sem contagem), como a lista mostra. */
export const MARKED_UNREAD_BADGE_HTML =
  '<div aria-hidden="true"><span data-testid="icon-unread-count" aria-label="Não lidas"><span></span></span></div>';
