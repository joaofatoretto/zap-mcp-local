// Único lugar com seletores do WhatsApp Web. O restante do código da extensão nunca os escreve inline.
// Fonte: sondas (dom_probe) rodadas no WhatsApp Web real em 2026-12-17 (interface em português); ver docs/dom-map.md.
// Regras: preferir data-testid / role / data-icon / ids; nunca usar as classes ofuscadas (x78zum5 e afins),
// que mudam a cada deploy do WhatsApp.
import { dividerDateToIso } from './dates';

export const SELECTORS = {
  /** Raiz do app; existe quando o WhatsApp Web terminou de montar a página. */
  appRoot: '#app',
  /** Lista de conversas. */
  paneSide: '#pane-side',
  /** Conversa aberta. */
  main: '#main',
  /** Rodapé da conversa (caixa de texto). */
  footer: 'footer',
} as const;

/** Raízes que a sonda do DOM (dom_probe) aceita, por nome. */
export const PROBE_ROOT_SELECTORS = {
  app: SELECTORS.appRoot,
  'pane-side': SELECTORS.paneSide,
  main: SELECTORS.main,
  footer: SELECTORS.footer,
  /** A página inteira: para achar a raiz quando o layout muda. */
  body: 'body',
} as const;

/**
 * "Zonas pessoais": um elemento que é (ou está dentro de) algum destes nunca devolve rótulos
 * (aria-label, title...) em claro, porque ali moram nomes, números e mensagens.
 */
export const PERSONAL_ZONE_SELECTOR = [
  '[role~="row"]',
  '[role~="listitem"]',
  '[role~="gridcell"]',
  '[role~="option"]',
  '[role~="article"]',
  '[data-id]',
  '[data-pre-plain-text]',
  '#main header',
  '[data-testid="conversation-header"]',
  // Botões dos filtros da lista de conversas: os títulos são os nomes das listas personalizadas do usuário.
  '[data-testid="filter-button"]',
  // Área das mensagens e lista de conversas inteiras: a foto do autor em grupos (group-chat-profile-picture) fica FORA
  // da linha e tem aria-label "Abrir os dados da conversa com <nome>" (vazou na sonda de grupo de 2026-12-17).
  '[data-testid="conversation-panel-messages"]',
  '[data-testid="group-chat-profile-picture"]',
  '[data-testid="chat-list"]',
  'footer [contenteditable]',
  // Citação pendente acima da caixa de texto (sessão 2.4): autor e texto da mensagem citada.
  'footer [data-testid="popup_panel"]',
  'footer [data-testid="quoted-message"]',
  // Sessão 1.6 (pesquisa): os resultados da pesquisa aparecem no painel lateral, com nomes, prévias e trechos de mensagens, numa
  // estrutura ainda não sondada. Tudo dentro de #pane-side (não o próprio, cujo id é estrutural) e qualquer grade ou lista do #side.
  '#pane-side *',
  '#side [role~="grid"]',
  '#side [role~="list"]',
  '#side [role~="listbox"]',
].join(',');

/**
 * Rótulos fixos da interface do WhatsApp Web (pt-BR e en) que a sonda pode mostrar em claro mesmo dentro de zonas
 * pessoais, quando o aria-label/title/alt é EXATAMENTE um deles. Servem para confirmar seletores que dependem de
 * texto (fixada, status da mensagem). Só dizem que o rótulo é igual a uma palavra pública da lista; não vale para texto.
 */
export const KNOWN_UI_LABELS: ReadonlySet<string> = new Set([
  // Filtros da lista (sessão 1.5): os padrões saem em claro na sonda; os nomes das listas do usuário continuam mascarados.
  'Tudo', 'Não lidas', 'Favoritas', 'Grupos', 'All', 'Unread', 'Favorites', 'Favourites', 'Groups', 'Filtros de conversas', 'Mais listas',
  // Lista de conversas
  'Conversa fixada', 'Fixada', 'Pinned chat', 'Pinned', 'Conversa silenciada', 'Silenciada', 'Muted', 'Menção', 'Mention',
  // Status das enviadas (msg-meta)
  'Pendente', 'Enviada', 'Entregue', 'Lida', 'Reproduzida', 'Pending', 'Sent', 'Delivered', 'Read', 'Played',
  // Marcas na mensagem
  'Editada', 'Edited', 'Encaminhada', 'Encaminhada com frequência', 'Forwarded', 'Forwarded many times',
  'Mensagem citada', 'Quoted message', 'Com estrela', 'Starred', 'Você:', 'You:',
  // Mídia
  'Abrir imagem', 'Abrir vídeo', 'Open image', 'Open video', 'Encaminhar mídia', 'Forward media', 'Mensagem de voz', 'Voice message',
  'Reproduzir mensagem de voz', 'Pausar mensagem de voz', 'Play voice message', 'Pause voice message',
  // Barra de progresso do player de voz (aria-label visto ao vivo em 2026-12-22) e o item "Baixar" do menu da mensagem (sessão 5.2)
  'Controle deslizante de progresso do recado de voz', 'Baixar', 'Download',
  'Imagem', 'Foto', 'Vídeo', 'Áudio', 'Documento', 'Figurinha', 'GIF', 'Image', 'Photo', 'Video', 'Audio', 'Document', 'Sticker',
  // Botões que aparecem com o ponteiro por cima de uma mensagem e na citação pendente (sessão 2.4, a confirmar)
  'Menu de contexto', 'Context menu', 'Mais opções', 'More options', 'Reagir', 'React', 'Responder', 'Reply',
  'Cancelar resposta', 'Cancelar citação', 'Cancelar', 'Fechar', 'Descartar', 'Cancel reply', 'Cancel', 'Close', 'Discard',
  'Mensagem apagada', 'Esta mensagem foi apagada', 'Você apagou esta mensagem', 'This message was deleted', 'You deleted this message',
  // Caixa de pesquisa da lista de conversas e botões que podem aparecer nela durante a busca (sessão 1.6, a confirmar pela sonda)
  'Pesquisar ou começar uma nova conversa', 'Search or start a new chat', 'Pesquisar', 'Search', 'Voltar', 'Back',
  // O grid da lista fica dentro de #pane-side, que virou zona pessoal na sessão 1.6; o rótulo dele é fixo.
  'Lista de conversas', 'Chat list',
  'Cancelar pesquisa', 'Limpar pesquisa', 'Limpar', 'Cancel search', 'Clear search', 'Clear',
]);

// ---------------------------------------------------------------------------------------------
// Mapa estruturado
// ---------------------------------------------------------------------------------------------

/** Um seletor com alternativas: tenta o primário e, se não achar nada, cada alternativa em ordem. */
export interface SelectorEntry {
  readonly primary: string;
  readonly fallbacks?: readonly string[];
  /** Descarta elementos que estejam dentro deste seletor (ex.: texto da mensagem vs. texto da citação). */
  readonly notInside?: string;
}

const entry = (primary: string, fallbacks: readonly string[] = [], notInside?: string): SelectorEntry =>
  notInside === undefined ? { primary, fallbacks } : { primary, fallbacks, notInside };

/** Primário seguido das alternativas. */
export function selectorList(e: SelectorEntry): string[] {
  return [e.primary, ...(e.fallbacks ?? [])];
}

function matches(root: ParentNode, selector: string, e: SelectorEntry): Element[] {
  const found = Array.from(root.querySelectorAll(selector));
  const excluded = e.notInside;
  return excluded === undefined ? found : found.filter((el) => el.closest(excluded) === null);
}

/** Primeiro elemento achado: tenta o primário e depois cada alternativa, em ordem. */
export function queryFirst(root: ParentNode, e: SelectorEntry): Element | null {
  for (const selector of selectorList(e)) {
    const [hit] = matches(root, selector, e);
    if (hit) return hit;
  }
  return null;
}

/** Todos os elementos do primeiro seletor (primário ou alternativa) que achar alguma coisa. */
export function queryAllFirst(root: ParentNode, e: SelectorEntry): Element[] {
  for (const selector of selectorList(e)) {
    const found = matches(root, selector, e);
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * Lista de conversas (painel esquerdo). Estrutura vista:
 * #pane-side > div > [data-testid=chat-list] > [role=grid] > [role=row][data-testid=list-item-N].
 * Os seletores de linha (rowIndex...mention) são relativos à linha; os demais, ao documento.
 */
export const CHAT_LIST_SELECTORS = {
  /** O grid; aria-rowcount traz o total de conversas (só uma janela das linhas fica montada). */
  grid: entry(
    '[data-testid="chat-list"] [role="grid"]',
    ['#pane-side [role="grid"]', '[role="grid"][aria-label="Lista de conversas"]', '[role="grid"][aria-label="Chat list"]'],
  ),
  /** Elemento que rola a lista (o grid é virtualizado: só as linhas perto da tela ficam montadas). */
  scroller: entry('#pane-side', ['[data-testid="chat-list"]']),
  /** Linhas montadas do grid. */
  row: entry(
    '[data-testid="chat-list"] [role="grid"] > [role="row"]',
    ['#pane-side [role="grid"] [role="row"]', '#pane-side [data-testid^="list-item-"]'],
  ),
  /** Botão "Arquivadas" no topo da lista (fora do grid). */
  archivedButton: entry(
    '[data-testid="chatlist-panel-archived-button"]',
    ['#pane-side > button[aria-label^="Arquivadas"]', '#pane-side > button[aria-label^="Archived"]'],
  ),
  /** Dentro da linha: elemento com data-chatlist-index (posição da conversa); veja parseChatRowIndex. */
  rowIndex: entry('[data-chatlist-index]'),
  /** Dentro da linha: ela é a da conversa aberta (sessão 4.21). O atributo foi visto na sonda; que o "true" é a aberta, a confirmar ao vivo. */
  selected: entry('[aria-selected="true"]'),
  /** Dentro da linha: nome da conversa, o span[title] (o texto vizinho é um rótulo invisível de "N mensagens não lidas"). */
  title: entry(
    '[data-testid="cell-frame-title"] span[title]',
    ['[data-testid="cell-frame-label"] span[title]', '[data-testid="cell-frame-title"] span[dir="auto"]'],
  ),
  /** Dentro da linha: horário/dia da última mensagem. */
  timestamp: entry('[data-testid="chat-list-timestamp"]'),
  /** Dentro da linha: prévia da última mensagem; o atributo title traz a prévia inteira. */
  preview: entry('[data-testid="cell-frame-secondary"] [data-testid="last-msg-status"]', ['[data-testid="last-msg-status"]']),
  /** Dentro da linha: texto da prévia (filho direto da prévia). */
  previewText: entry('[data-testid="last-msg-status"] > span[dir]'),
  /**
   * Sessão 4.18: o começo da prévia de uma reação ("Reagiu com 👍 a:"; num grupo, com o nome antes), fora do title e do span[dir] da mensagem
   * que a recebeu. Noutras prévias este span pode ter outra coisa: vale com o REACTION_PREVIEW_RE.
   */
  previewReaction: entry('[data-testid="last-msg-status"] > span:not([dir])'),
  /** Dentro da linha: nome de quem mandou a última mensagem, em grupos (vem antes de um span com ":"). */
  previewSender: entry('[data-testid="last-msg-status"] > div > div > span[dir="auto"]'),
  /**
   * Dentro da linha: tique de status da última mensagem, só quando ela é minha (recebida não tem). Sonda de 2026-12-18 (23 linhas,
   * 5 com tique): é o primeiro filho da prévia, `div` sem data-testid, com `span[aria-hidden=true] > svg`; o svg não traz
   * data-icon, aria-label nem title (nem dá para saber enviada/entregue/lida pelo DOM). O ícone de mídia (chat-msg-symbol) e os de
   * evento (subtype-*) têm data-testid, por isso ficam de fora. As alternativas são os rótulos antigos (msg-check, msg-dblcheck...).
   */
  previewStatusTick: entry(
    '[data-testid="last-msg-status"] > div:not([data-testid]) > span[aria-hidden="true"] > svg',
    ['[data-testid="last-msg-status"] [data-icon^="msg-"]', '[data-testid="last-msg-status"] [data-testid^="msg-"]'],
  ),
  /** Dentro da linha: ícone do tipo de mídia na prévia (foto, áudio...), antes do rótulo curto. */
  previewMediaSymbol: entry('[data-testid="chat-msg-symbol"]'),
  /** Dentro da linha: bolinha de não lidas; o aria-label traz a contagem (veja parseUnreadCount). */
  unreadBadge: entry('[data-testid="icon-unread-count"]'),
  /** Dentro da linha: conversa silenciada. */
  muted: entry(
    '[data-testid="mute-notifications-refreshed"]',
    ['[aria-label="Conversa silenciada"]', '[aria-label*="ilenciad"]', '[data-icon="muted"]'],
  ),
  /** Dentro da linha: conversa fixada. Rótulo "Conversa fixada" confirmado em claro na sonda de 2026-12-17 (2 linhas fixadas). */
  pinned: entry(
    '[role="gridcell"] [aria-label="Conversa fixada"]',
    [
      '[aria-label*="fixad"]', '[aria-label*="inned"]', '[data-icon^="pinned"]',
      // Último recurso, por estrutura: ícone com rótulo e sem data-testid na coluna de ícones da linha (vale na sonda: só as 2 linhas fixadas).
      '[role="gridcell"][aria-colindex="1"] div[aria-label]:not([data-testid])',
    ],
  ),
  /** Dentro da linha: marcador de menção (@). */
  mention: entry('[data-testid="icon-mentions"]'),
  /**
   * Dentro da linha: onde o open_chat clica (o miolo da linha; o evento sobe até o gridcell, como num clique de verdade).
   * Sessão 1.2: estrutura vista em todas as linhas da sonda; o clique em si só é confirmado no teste manual.
   */
  rowClickTarget: entry('[data-testid="cell-frame-container"]', [
    // Resultado da pesquisa que é a conversa consigo mesmo (sonda de 2026-12-19): não tem cell-frame-container nem menu da linha.
    '[data-testid="message-yourself-row"]', '[data-chatlist-index]', '[role="gridcell"]',
  ]),
} as const;

/**
 * Filtros da lista de conversas (sessão 1.5). Sonda de 2026-12-19 (`app`): acima de #pane-side, dentro de #side, um
 * `div[role=group][data-testid=chat_list_filters_row]` (aria-label "Filtros de conversas") com um `div[role=none][data-testid=filter-button]
 * > span > button[aria-pressed]` por filtro ("Tudo", "Não lidas" com uma contagem ao lado, Favoritas, Grupos e as listas do usuário), o
 * botão "Mais listas" (`#additional-filters`, aria-haspopup=menu, sem span[title]) e cópias escondidas dos filtros (dentro de
 * `[aria-hidden=true]`, para medir o que cabe na fileira), que ficam de fora. O filtro ligado tem aria-pressed="true" (só um).
 */
export const CHAT_FILTER_SELECTORS = {
  /** A fileira de filtros. */
  row: entry('[data-testid="chat_list_filters_row"]', ['#side [role="group"][aria-label="Filtros de conversas"]', '#side [role="group"][aria-label="Chat filters"]']),
  /** Relativo à fileira: o botão de cada filtro. */
  button: entry('[data-testid="filter-button"] button[aria-pressed]'),
  /** Relativo ao botão: o rótulo (span[title] com o nome do filtro; nos filtros do usuário, o nome da lista). */
  label: entry('span[title]'),
  /** Cópias escondidas dos filtros (o botão dentro disto não é o que a pessoa vê). */
  hiddenCopy: '[aria-hidden="true"]',
} as const;

/**
 * Texto do separador "N mensagens não lidas" que o WhatsApp põe numa conversa aberta com não lidas: não é aviso do sistema (o
 * read_messages não o conta em notices). Hipótese: não foi visto numa sonda (pode ser uma linha sem balão).
 */
export const UNREAD_DIVIDER_RE = /^\d+\s+(?:mensagem|mensagens)\s+não\s+lidas?$|^\d+\s+unread\s+messages?$/i;

/** O texto do previewReaction numa reação (visto ao vivo em 2026-12-25: "Reagiu com 👍 a:"); reagi e reacted, por hipótese. */
export const REACTION_PREVIEW_RE = /\b(?:reagiu|reagi|reacted)\b/i;

/**
 * Prévias que não são uma mensagem (sessão 1.8): "digitando", "gravando áudio" e uma apagada. Hipótese: textos fixos da interface, não vistos numa
 * sonda. Uma mensagem de verdade com esse texto ainda conta pela contagem de não lidas.
 */
export const NOT_A_MESSAGE_PREVIEW_RE =
  /^(?:.{1,80} está )?(?:digitando|gravando(?: um)? áudio|typing|recording audio)\s*(?:\.{3}|…)$|^(?:(?:esta )?mensagem (?:foi )?apagada|você apagou (?:esta|uma) mensagem|this message was deleted|you deleted this message)\.?$/i;

/** Rótulo do filtro "Não lidas" (o único filtro que o código liga). */
export const UNREAD_FILTER_LABELS: ReadonlySet<string> = new Set(['Não lidas', 'Unread']);
/** Rótulos do filtro "Tudo" (a lista inteira), em pt-BR e en. */
export const ALL_FILTER_LABELS: ReadonlySet<string> = new Set(['Tudo', 'All']);

/**
 * Conversa aberta (painel direito). Estrutura vista:
 * #main > ... > header[conversation-header] e [conversation-panel-body] > [conversation-panel-messages] > ... > [role=row]
 * > [data-testid=conv-msg-<id>][data-id] > ... > [msg-container]. Os seletores de messageItem em diante são relativos à linha.
 */
export const CONVERSATION_SELECTORS = {
  root: entry('#main', ['[data-testid="conversation-panel-wrapper"]']),
  header: entry('[data-testid="conversation-header"]', ['#main header']),
  /**
   * Nome do contato/grupo no cabeçalho. Ao vivo (2026-12-19) o span não tem title: o nome é um nó de texto e cada emoji um
   * <img alt="❤"> dentro dele, com o alt sem o FE0F que o title da linha da lista traz. Leia só com readHeaderTitle (openchat.ts,
   * plainText) e compare com chatNameKey/sameChatName (@zap/shared).
   */
  headerTitle: entry(
    '[data-testid="conversation-info-header-chat-title"]',
    ['[data-testid="conversation-info-header-chat-title-name"]', '#main header span[dir="auto"]'],
  ),
  /** Rolagem com as mensagens (virtualizada: linhas fora da tela ficam vazias). */
  messages: entry('[data-testid="conversation-panel-messages"]', ['#main [data-tab="8"]']),
  /** Uma linha por mensagem (também as vazias, com data-virtualized="true"). */
  messageRow: entry(
    '[data-testid="conversation-panel-messages"] [role="row"]',
    ['#main [data-tab="8"] [role="row"]', '#main [role="row"]'],
  ),
  /** Dentro da linha: carrega data-id (id estável da mensagem, sem prefixo de direção). */
  messageItem: entry('[data-testid^="conv-msg-"]', ['[data-id]']),
  /** Dentro da linha: o balão. Só existe quando a linha está montada (não virtualizada). */
  bubble: entry('[data-testid="msg-container"]'),
  /**
   * Dentro da linha: o invólucro de uma linha virtualizada (fora da tela, sem conteúdo). Sonda de 2026-12-19 (`main`): a linha é
   * `[role=row] > div[data-id][conv-msg-…] > div[data-virtualized]`, "true" vazia e "false" desenhada. Uma linha desenhada, sem balão e
   * com texto é um aviso do sistema (entrou, saiu, mudou a imagem, criptografia...): o read_messages só os conta (notices).
   */
  virtualized: entry('[data-virtualized="true"]'),
  /**
   * Dentro da linha: texto da própria mensagem (não o da citação). Em foto ou álbum com legenda, o texto é a legenda
   * (span[data-testid="image-caption selectable-text"] ou "album-caption selectable-text", mais fundo; o álbum nem tem data-pre-plain-text). Os emojis são <img data-testid="selectable-text">:
   * por isso a última alternativa exige span. Leia com plainText para manter os emojis.
   */
  text: entry(
    '[data-pre-plain-text] > div > [data-testid="selectable-text"]',
    ['[data-testid*="caption"][data-testid~="selectable-text"]', 'span[data-testid="selectable-text"]'],
    '[data-testid="quoted-message"]',
  ),
  /** Dentro da linha: bloco de hora e status. */
  meta: entry('[data-testid="msg-meta"]'),
  /** Dentro da linha: a hora (HH:MM) mostrada no balão. */
  time: entry('[data-testid="msg-meta"] span[dir="auto"]'),
  /** Dentro da linha: atributo "[HH:MM, DD/MM/AAAA] Autor: " (veja parsePrePlainText). */
  prePlainText: entry('[data-pre-plain-text]'),
  /** Dentro da linha: mensagem citada (resposta). */
  quoted: entry('[data-testid="quoted-message"]'),
  /** Dentro da linha: autor da citação. */
  quotedAuthor: entry('[data-testid="quoted-message"] [data-testid="author"]'),
  /** Dentro da linha: texto da citação. */
  quotedText: entry('[data-testid="quoted-message"] [data-testid="selectable-text"]'),
  /**
   * Dentro da linha: autor da mensagem em grupos (span[role=button] num div[role=""] antes do data-pre-plain-text).
   * Só na PRIMEIRA mensagem de uma sequência recebida; nas seguintes, use parsePrePlainText.
   */
  author: entry('[data-testid="author"]', ['div[role=""] > span[role="button"][dir="auto"]'], '[data-testid="quoted-message"]'),
  /** Dentro da linha: só na primeira mensagem de uma sequência recebida. */
  tailIn: entry('[data-icon="tail-in"]', ['[data-testid="tail-in"]']),
  /** Dentro da linha: só na primeira mensagem de uma sequência enviada. */
  tailOut: entry('[data-icon="tail-out"]', ['[data-testid="tail-out"]']),
  /** Dentro da linha: marca de mensagem enviada por mim, presente em TODA mensagem enviada (o ícone de status Enviada/Entregue/Lida no msg-meta). */
  outgoingStatus: entry('[data-testid="msg-meta"] [aria-label]', ['[data-testid="msg-meta"] [data-icon^="msg-"]']),
  /** Dentro da linha: cabeçalho "Encaminhada" acima do texto (fora do msg-meta). */
  forwarded: entry('[data-testid="forwarded-header"]', ['[data-icon^="forwarded"]']),
  // ---- Mídia (sonda de 2026-12-17). Foto, áudio e documento sem legenda NÃO têm data-pre-plain-text: hora pelo msg-meta. ----
  /** Dentro da linha: foto (miniatura clicável). Fora da citação, que também pode ter miniatura. */
  image: entry('[data-testid="image-thumb"]', ['[data-testid="media-url-provider"]'], '[data-testid="quoted-message"]'),
  /** Dentro da linha: enquete. Cada opção é um role=button: CLICAR VOTA. Só ler (veja readPoll). */
  poll: entry('[data-testid="poll-bubble"]', [], '[data-testid="quoted-message"]'),
  /** Dentro da linha: rótulo de cada opção da enquete (poll-option-row-label-0, -1...). */
  pollOption: entry('[data-testid^="poll-option-row-label-"]', [], '[data-testid="quoted-message"]'),
  /** Dentro da linha: botão "Ler mais" de legenda longa (o texto lido fica cortado até clicar). */
  readMore: entry('[data-testid$="read-more-button"]'),
  /** Dentro da linha: álbum (várias fotos/vídeos num balão, sem data-pre-plain-text). */
  album: entry('[data-testid="media-album"]', [], '[data-testid="quoted-message"]'),
  /** Dentro da linha: cada item do álbum (cada um tem seu image-thumb). */
  albumItem: entry('[data-testid="media-album-grid-cell"]', [], '[data-testid="quoted-message"]'),
  /** Dentro da linha: vídeo (botão com a miniatura; um span vizinho traz a duração "0:15"). */
  video: entry('[data-testid="video-content"]', ['[data-testid^="video-"]', 'video'], '[data-testid="quoted-message"]'),
  /** Dentro da linha: mensagem de voz (ptt). */
  audio: entry(
    '[data-testid="ptt_audio_body"]',
    ['[data-testid="ptt-message-waveform"]', '[role="slider"][aria-valuetext]'],
    '[data-testid="quoted-message"]',
  ),
  /** Dentro da linha: barra de progresso do áudio; aria-valuetext = "posição/duração" (veja parseAudioDuration). Nem sempre tem o testid. */
  audioProgress: entry(
    '[data-testid="ptt-message-waveform"][aria-valuetext]',
    ['[data-testid="ptt_audio_body"] [role="slider"][aria-valuetext]'],
    '[data-testid="quoted-message"]',
  ),
  /**
   * Dentro da linha: o botão de reproduzir/pausar da mensagem de voz (aria-label "Reproduzir mensagem de voz" ao vivo em 2026-12-22).
   * SÓ LEITURA: o download_audio lê o rótulo antes e depois do clique em "Baixar" para saber se o estado do player mudou; nada no
   * código clica nele. Filtre pelo rótulo com readAudioPlayLabel (AUDIO_PLAY_LABELS / AUDIO_PAUSE_LABELS).
   */
  audioPlay: entry(
    '[data-testid="ptt_audio_body"] button[aria-label]',
    ['[data-testid="ptt_audio_body"] [role="button"][aria-label]'],
    '[data-testid="quoted-message"]',
  ),
  /** Dentro da linha: documento (o title traz o nome do arquivo). */
  document: entry('[data-testid="document-thumb"]', ['[data-testid="document-thumb-details"]'], '[data-testid="quoted-message"]'),
  /** Dentro da linha: nome do arquivo do documento. */
  documentName: entry('[data-testid="document-thumb-details"] span[dir="auto"]', ['[data-testid="document-thumb"] span[dir="auto"]']),
  /** Dentro da linha: extensão do documento ("pdf"); os irmãos trazem páginas e tamanho. */
  documentType: entry('[data-testid="document-thumb-details"] [data-testid="type"]', ['[data-testid="document-thumb"] [data-meta-key="type"]']),
  /** Dentro da linha: figurinha (o alt da imagem descreve a figurinha). */
  sticker: entry('[data-testid="sticker-container"]', ['[data-testid="sticker_media_control"]']),
  /** Dentro da linha: cartão de prévia de link. */
  linkPreview: entry('[data-testid="link-preview-container"]'),
  /** Dentro da linha: título da prévia de link. */
  linkPreviewTitle: entry('[data-testid="link-preview-title"]'),
  /** Dentro da linha: domínio mostrado na prévia de link. */
  linkPreviewUrl: entry('[data-testid="url-element"]'),
  /** Dentro da linha: link no texto da própria mensagem (a href traz o endereço). */
  link: entry('[data-testid="selectable-text"] a[href]', ['[data-pre-plain-text] a[href]'], '[data-testid="quoted-message"]'),
  /** Dentro da linha: ícone de mídia na citação (o texto citado vira rótulo curto ou duração, como na lista). */
  quotedMediaSymbol: entry('[data-testid="quoted-message"] [data-testid="chat-msg-symbol"]'),
  // ---- Rolagem do histórico (sonda de 2026-12-18, sessão 1.2). Relativos ao documento. ----
  /**
   * Separador de data entre as mensagens ("HOJE", "ONTEM", "TERÇA-FEIRA", "17/12/2026"): div[tabindex=-1] filho direto do
   * data-tab=8, ao lado dos grupos de linhas. O texto vira data AAAA-MM-DD no fuso local (veja parseDateDivider).
   */
  dateDivider: entry(
    '[data-testid="conversation-panel-messages"] [data-tab="8"] > div[tabindex="-1"]',
    ['#main [data-tab="8"] > div[tabindex="-1"]'],
  ),
  /**
   * Botão no topo do histórico (antes do data-tab=8), com um texto longo (o de buscar mensagens mais antigas no celular).
   * NUNCA clicar. Só indica que o começo do histórico carregado foi alcançado quando a rolagem está no topo.
   */
  olderHistoryButton: entry('[data-testid="conversation-panel-messages"] > div:not([data-tab]) > button'),
  /**
   * Contagem de não lidas no botão de rolar até o fim (no conversation-panel-body, fora das mensagens): aparece quando há
   * mensagens novas abaixo da tela. aria-label como na lista (veja parseUnreadCount).
   */
  scrollDownUnread: entry(
    '[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]',
    ['#main [data-testid="icon-unread-count"]'],
    '[data-testid="conversation-panel-messages"]',
  ),
} as const;

/** Caixa de texto da conversa. */
export const COMPOSER_SELECTORS = {
  footer: entry('#main footer', ['footer']),
  box: entry('footer [data-testid="compose-box"]', ['[data-testid="compose-box"]']),
  /**
   * Campo editável: div[role=textbox][contenteditable=true][data-lexical-editor=true], tabindex 10, aria-label "Digite uma mensagem
   * para <nome>" (sonda do footer de 2026-12-18). Vazio, é exatamente `<p><br data-lexical-managed-linebreak="true"></p>`; o texto
   * "Digite uma mensagem" fica num div irmão, FORA do campo. Leia com readComposerText.
   */
  input: entry(
    '[data-testid="conversation-compose-box-input"]',
    ['footer [role="textbox"][contenteditable="true"]', 'footer [contenteditable="true"]'],
  ),
} as const;

/**
 * Sessão 4.11: sugestões que o WhatsApp abre enquanto se digita na caixa; com elas abertas, o Enter escolhe uma em vez de enviar.
 * emoji (sonda de 2026-12-23, só a estrutura): ":smile" no fim do texto monta um div[data-wa-app-portal] em div#wa-popovers-bucket, FORA do
 * #main, com uma fileira de button[aria-label=<emoji>] > span[role=button][data-emoji]; sem sugestões não há portal nenhum.
 * mention (sonda de 2026-12-23, num grupo): "@" abre, no mesmo portal, um button por pessoa (contact-mention-list-item) e o de todos
 * (mention-all-list-item); não há listbox, e o aria-activedescendant da caixa continua vazio.
 */
export const SUGGESTION_SELECTORS = {
  emoji: entry('#wa-popovers-bucket [data-wa-app-portal] button [data-emoji]', ['[data-wa-app-portal] button [data-emoji]']),
  mention: entry('[data-wa-app-portal] [data-testid="contact-mention-list-item"]', ['[data-testid="contact-mention-list-item"]', '[data-testid="mention-all-list-item"]']),
} as const;

/** Há sugestões abertas para o que está na caixa de texto (o Enter escolheria uma)? */
export function suggestionsOpen(doc: Document): boolean {
  return queryFirst(doc, SUGGESTION_SELECTORS.emoji) !== null || queryFirst(doc, SUGGESTION_SELECTORS.mention) !== null;
}

/** Caixa de pesquisa da lista de conversas (um input de verdade, diferente do compositor). */
export const SEARCH_SELECTORS = {
  container: entry('[data-testid="chat-list-search-container"]'),
  /**
   * A pesquisa da LISTA. Sessão 4.5 (sonda ao vivo): ela é um input type=text (data-tab=3, tabindex=0) que pode vir sem role=textbox, e
   * o painel "Nova conversa" (new-chat-drawer, dentro do drawer-left) tem OUTRO chat-list-search-container com um input type=text
   * data-tab=3. Por isso nenhuma alternativa vale dentro de um painel da coluna da esquerda (notInside): a pesquisa do painel nunca é
   * tomada pela da lista.
   */
  input: entry(
    '[data-testid="chat-list-search-container"] input[role="textbox"]',
    [
      '#side [data-testid="chat-list-search-container"] input[type="text"]', '#side input[type="text"][data-tab="3"]',
      'input[aria-label^="Pesquisar ou"]', 'input[aria-label^="Search or"]',
    ],
    '[data-testid="drawer-left"], [data-testid="new-chat-drawer"]',
  ),
  /**
   * Painel lateral inteiro (pesquisa, filtros e lista): a raiz da sonda da pesquisa (search_probe, sessão 1.6). Onde os resultados
   * aparecem ainda não foi sondado; a alternativa é a lista. O botão de limpar a pesquisa também não: fica para a fase 2.
   */
  sidePanel: entry('#side', ['#pane-side']),
} as const;

/**
 * Sessão 4.9: o estado vazio da pesquisa da lista (lido ao vivo pelo coordenador em 2026-12-22, um número sem conversa nem contato
 * digitado na pesquisa): o #pane-side fica sem nenhum elemento com aria-rowcount e sem linhas, e mostra um
 * div[data-testid=search-no-chats-or-contacts-container] com um h2 > span de texto fixo (SEARCH_EMPTY_TEXTS) e uma ilustração (svg),
 * além de um span solto com o mesmo texto. Relativo ao painel lateral (SEARCH_SELECTORS.sidePanel). O check_new_chat só o aceita como
 * "nenhuma conversa" com o contêiner E o texto conhecido no título dele, os dois.
 */
export const SEARCH_EMPTY_SELECTORS = {
  container: entry('[data-testid="search-no-chats-or-contacts-container"]'),
  /** Relativo ao contêiner: o título com o texto fixo. */
  title: entry('h2'),
} as const;

/**
 * Texto do título do estado vazio da pesquisa (texto fixo da interface; comparado inteiro, depois do cleanText). O pt-BR foi lido ao
 * vivo; o en é SUPOSIÇÃO.
 */
export const SEARCH_EMPTY_TEXTS: ReadonlySet<string> = new Set([
  'Nenhuma conversa, contato ou mensagem encontrada', 'No chats, contacts or messages found',
]);

/**
 * Resultados da pesquisa (sonda ao vivo de 2026-12-19): aparecem no MESMO grid da lista ([data-testid=chat-list] [role=grid] >
 * [role=row][data-testid=list-item-N]), sem data-chatlist-index (o N é a posição nos resultados, nunca a da lista). Entre eles há
 * linhas de cabeçalho de seção (h2 > span com um texto fixo: "Conversas", "Mensagens", talvez "Contatos"). As mensagens achadas
 * (seção "Mensagens") também são lidas pelo readChatRow, com o nome da conversa: só contam as linhas da seção "Conversas".
 * Relativo a uma linha do grid.
 */
export const SEARCH_RESULT_SELECTORS = {
  /** O cabeçalho de seção dentro de uma linha do grid. */
  sectionHeader: entry('h2', ['[role="heading"]']),
  /** Onde clicar numa linha de conversa dos resultados (sem cabeçalho de seção visto, só estas contam). */
  chatTarget: entry('[data-testid="cell-frame-container"]', ['[data-testid="message-yourself-row"]']),
  /** Linha de resultado com o miolo normal da lista (cell-frame-container): a que tem o menu da linha. */
  withMenu: entry('[data-testid="cell-frame-container"]'),
  /** A conversa consigo mesmo nos resultados: message-yourself-row no lugar do cell-frame-container, sem menu da linha. */
  selfRow: entry('[data-testid="message-yourself-row"]'),
} as const;

/**
 * Botão de limpar a pesquisa da lista (sessão 1.6). A CONFERIR AO VIVO: a sonda de 2026-12-19 não precisou dele (o select-all +
 * execCommand('delete') limpou) e não mostrou o rótulo; estes são os rótulos usuais do WhatsApp Web. Só dentro do contêiner da
 * pesquisa e só com um rótulo de limpar: é a segunda tentativa do clearSearch quando o delete não esvazia a caixa (só com o nosso
 * texto nela). Fora do SELECTOR_GROUPS porque a fixture da página não tem a pesquisa com texto.
 */
export const SEARCH_CLEAR_SELECTORS = {
  button: entry('[data-testid="chat-list-search-container"] button[aria-label="Cancelar pesquisa"]', [
    '[data-testid="chat-list-search-container"] button[aria-label="Limpar pesquisa"]',
    '[data-testid="chat-list-search-container"] button[aria-label="Cancel search"]',
    '[data-testid="chat-list-search-container"] button[aria-label="Clear search"]',
  ]),
} as const;
/**
 * Painel aberto na coluna da esquerda, por cima da lista de conversas (sessão 4.5): o "Nova conversa" (new-chat-drawer) e os outros
 * que o WhatsApp monta no drawer-left (Perfil, Configurações, Arquivadas...; só o "Nova conversa" foi sondado). Antes de ler ou
 * mexer na lista, o Zap fecha o painel como uma pessoa, pelo botão de voltar DELE (listprep.ts): nunca Escape, nunca clique fora.
 * Um painel conta como aberto se o new-chat-drawer está montado, ou se o drawer-left tem um botão de voltar. Fora do SELECTOR_GROUPS
 * porque a fixture da página não tem painel aberto.
 */
export const LEFT_PANEL_SELECTORS = {
  /** A coluna onde os painéis são montados (o mesmo NEW_CHAT_SELECTORS.host). */
  host: entry('[data-testid="drawer-left"]'),
  /** O painel "Nova conversa" (o mesmo NEW_CHAT_SELECTORS.drawer), procurado na página inteira. */
  newChat: entry('[data-testid="new-chat-drawer"]'),
  /**
   * Relativo ao painel (ou ao drawer-left): o botão de voltar do cabeçalho dele. Nunca um botão da lista (#side) nem de uma caixa de
   * pesquisa (a seta de voltar que a pesquisa pode mostrar).
   */
  back: entry(
    'button[aria-label="Voltar"]',
    ['button[aria-label="Back"]', '[role="button"][aria-label="Voltar"]', '[role="button"][aria-label="Back"]'],
    '#side, [data-testid="chat-list-search-container"]',
  ),
} as const;

/** Textos dos cabeçalhos de seção dos resultados: a de conversas (a única que conta) e a de mensagens. */
export const SEARCH_CHATS_SECTION_LABELS: ReadonlySet<string> = new Set(['Conversas', 'Chats']);
export const SEARCH_MESSAGES_SECTION_LABELS: ReadonlySet<string> = new Set(['Mensagens', 'Messages']);

/**
 * Sonda da pesquisa (sessão 1.6): seletores genéricos, relativos ao painel lateral, só para CONTAR elementos com cara de linha ou de
 * lista antes, durante e depois da busca (a estrutura dos resultados ainda não é conhecida). Nunca servem para clicar.
 */
export const SEARCH_PROBE_CANDIDATES: Readonly<Record<string, string>> = {
  grid: '[role="grid"]',
  row: '[role="row"]',
  gridcell: '[role="gridcell"]',
  list: '[role="list"]',
  listitem: '[role="listitem"]',
  listbox: '[role="listbox"]',
  option: '[role="option"]',
  roleButton: '[role="button"]',
  listItemTestid: '[data-testid^="list-item-"]',
  chatlistIndex: '[data-chatlist-index]',
  cellFrame: '[data-testid="cell-frame-container"]',
  cellTitle: '[data-testid="cell-frame-title"]',
  titledSpan: 'span[title]',
  chatList: '[data-testid="chat-list"]',
  rowCount: '[aria-rowcount]',
};

/**
 * Textos fixos que os resultados da pesquisa podem mostrar como cabeçalho de seção ou aviso (pt-BR e en; a confirmar pela sonda).
 * A sonda diz onde eles aparecem (cadeia de elementos), sem mostrar nenhum outro texto.
 */
export const SEARCH_SECTION_LABELS: ReadonlySet<string> = new Set([
  'Conversas', 'Chats', 'Mensagens', 'Messages', 'Contatos', 'Contacts', 'Grupos', 'Groups', 'Grupos em comum', 'Groups in common',
  'Outros contatos', 'Other contacts', 'Nenhuma conversa, contato ou mensagem encontrada', 'No chats, contacts or messages found',
  'Procurando mensagens…', 'Procurando mensagens...', 'Looking for messages…', 'Looking for messages...',
]);

/**
 * Painel "Nova conversa" (o botão no topo da lista de conversas abre, por cima da lista, o painel de contatos; a primeira
 * linha é a conversa consigo mesmo, com o nome e o rótulo "(você)"). Estrutura vista (sonda de 2026-12-18):
 * [data-testid=drawer-left] … [data-testid=new-chat-drawer] … header > button[aria-label=Voltar]; …
 * [data-testid=contact-list-key] … [role=listitem][data-testid=list-item-0] > [role=button] > [data-testid=message-yourself-row]
 * > … [data-testid=cell-frame-title] … span[title] (nome) + span[data-testid=you-label]. Usado pelo open_self_chat (teste manual da
 * digitação) e pelo open_contact (sessão 4.2: a pesquisa do painel e as linhas de resultado). Fora do SELECTOR_GROUPS porque a
 * fixture da página não tem o painel aberto; os escopos estão no teste de seletores, com a fixture newchat-2026-12.
 */
export const NEW_CHAT_SELECTORS = {
  /** No cabeçalho da lista (chatlist-header > header > new-chat-prefetch-wrapper > button), nunca em outro lugar da página. */
  button: entry('[data-testid="chatlist-header"] button[aria-label="Nova conversa"]', [
    '[data-testid="chatlist-header"] button[aria-label="New chat"]', '[data-testid="chatlist-header"] [data-testid="new-chat-prefetch-wrapper"] button',
  ]),
  /** Contêiner do painel aberto. */
  drawer: entry('[data-testid="new-chat-drawer"]'),
  /**
   * O contêiner da coluna da esquerda onde o painel é montado (sonda: drawer-left &gt; … &gt; new-chat-drawer). O open_contact procura
   * rolagem da lista de resultados até ele (exclusive): qual elemento rola de verdade não foi visto.
   */
  host: entry('[data-testid="drawer-left"]'),
  /** Relativo ao painel: a linha da conversa consigo mesmo (é nela que a pessoa clica). */
  selfRow: entry('[data-testid="message-yourself-row"]'),
  /** Relativo à linha: o rótulo "(você)" que confirma que é a própria pessoa. */
  youLabel: entry('[data-testid="you-label"]'),
  /** Relativo à linha: o nome (atributo title). */
  entryName: entry('[data-testid="cell-frame-title"] span[title]', ['span[title]']),
  /** Relativo ao painel: botão de voltar (fecha sem abrir nada). */
  back: entry('button[aria-label="Voltar"]', ['button[aria-label="Back"]']),
  /**
   * Relativo ao painel: a pesquisa de contatos (sessão 4.2). Sonda mascarada de 2026-12-18: dentro do new-chat-drawer há um
   * [data-testid=chat-list-search-container] com um input (aria-label, autocomplete, dir=ltr, placeholder "Pesquisar nome, número ou
   * @nome de usuário", type=text, data-tab=3), sem role=textbox. A lista de conversas tem OUTRO chat-list-search-container
   * (SEARCH_SELECTORS): por isso esta entrada só vale procurada dentro do painel, nunca no documento.
   */
  search: entry('[data-testid="chat-list-search-container"] input[type="text"]', [
    '[data-testid="chat-list-search-container"] input', 'input[placeholder^="Pesquisar nome"]', 'input[placeholder^="Search name"]',
  ]),
  /**
   * Relativo ao painel: a lista de contatos / resultados da pesquisa. O mesmo contêiner sem e com texto na pesquisa (sonda de
   * 2026-12-20 com o nome digitado: new-chat-drawer > div > network_directory_slide_picker > new_chat_contact_picker_contents >
   * div > contact-list-key > div > div (com a altura no style) > itens).
   */
  contactList: entry('[data-testid="contact-list-key"]'),
  /**
   * Relativo à lista: os itens, em ordem pelo N de list-item-N (sonda sem pesquisa: list-item-0 é a linha "(você)", list-item-1 um
   * cabeçalho "#"; sonda de 2026-12-20 com o nome de um contato digitado: um item só, list-item-0, a linha do contato). Cada item
   * é um cabeçalho de seção ou uma linha.
   */
  resultItem: entry('[data-testid^="list-item-"]', ['[role="listitem"]']),
  /**
   * Relativo ao item: o cabeçalho de seção (o texto é rótulo fixo da interface: "#", uma letra...). Na sonda de 2026-12-20 com o
   * nome digitado (1 resultado), nenhum section-header em lugar nenhum da lista: nem "Contatos" nem letra.
   */
  sectionHeader: entry('[data-testid="section-header"]'),
  /**
   * Relativo ao item: o nome da linha (atributo title, com o emoji; o texto traz o emoji como img alt), como na linha "(você)".
   * Sonda de 2026-12-20 (linha de contato com o nome digitado): cell-frame-container > div > div[aria-colindex=2] >
   * div[data-testid=cell-frame-title] > div > span > div > div > span[title][dir=auto]. Sem a alternativa de um span[title]
   * qualquer: o subtítulo (cell-frame-secondary, o recado: span[data-testid=selectable-text][title]) também tem title.
   */
  resultTitle: entry('[data-testid="cell-frame-title"] span[title]', ['[data-testid="cell-frame-title"] span[dir="auto"]']),
  /**
   * Relativo ao item: onde a pessoa clica. Sonda de 2026-12-20: list-item-N > div[tabindex=-1] >
   * div[data-testid=cell-frame-container] (avatar, título, recado), sem [role=button] no item. Alternativas: o cell-frame-container
   * filho de qualquer div do item, o [role=button] filho do item (a forma da linha "(você)" na sonda de 2026-12-18) e um
   * [role=button] dentro dele; sem nenhum, o open_contact clica no próprio item. Vale também para o open_number (sessão 4.3).
   */
  resultClickTarget: entry(':scope > [tabindex] > [data-testid="cell-frame-container"]', [
    ':scope > div > [data-testid="cell-frame-container"]', ':scope > [role="button"]', '[role="button"]',
  ]),
  /**
   * Relativo ao item (ou à linha solta, sessão 4.9): a linha de baixo da linha de resultado (o recado de um contato; para um número
   * digitado, o que o WhatsApp mostra embaixo). A sonda ao vivo de 2026-12-22 com um número inteiro digitado confirmou a forma na
   * linha solta (cell-frame-secondary > div > span[title][dir=auto], com o número formatado; confiança alta na forma); que ali
   * apareça o nome do perfil para outros números ainda é SUPOSIÇÃO. O texto é o atributo title do span e, sem ele, o texto com os
   * emojis (plainText). Veja docs/dom-map.md, "Pesquisa por número".
   */
  resultSubtitle: entry('[data-testid="cell-frame-secondary"] span[title]', ['[data-testid="cell-frame-secondary"] span[dir="auto"]']),
  /**
   * Relativo ao painel: o conteúdo do seletor de contatos (sessão 4.9). Sonda ao vivo de 2026-12-22 com um número inteiro digitado
   * (confiança alta): new-chat-drawer > div > network_directory_slide_picker > new_chat_contact_picker_contents, com o header
   * (Voltar, título, botão "Número de telefone"), a pesquisa (chat-list-search-container), um div > span vazio e um div com (a)
   * div[tabindex=0][data-tab=3] > div vazio (nenhum contact-list-key) e (b) o bloco solto do número, div[tabindex=-1].
   */
  pickerContents: entry('[data-testid="new_chat_contact_picker_contents"]'),
  /**
   * Relativo ao conteúdo do seletor (pickerContents): a linha solta, fora da lista de contatos (sessão 4.9). Na sonda de 2026-12-22
   * (confiança alta na forma; uma sonda só, com um número só): um div[data-testid=cell-frame-container][tabindex=0][data-tab=4] filho
   * direto do bloco div[tabindex=-1], sem list-item, sem section-header, com o avatar, div[aria-colindex=2] > cell-frame-title >
   * span[title][dir=auto] (o número formatado), cell-frame-secondary > div > span[title][dir=auto] (o número de novo; para outros
   * números, talvez o nome do perfil: SUPOSIÇÃO) e o botão "Adicionar aos contatos" (addContactButton). Nunca dentro de um item da
   * lista de contatos nem das células fixas do painel ("Novo grupo", "Novo contato"...).
   */
  looseRow: entry('[data-testid="cell-frame-container"]', [],
    '[data-testid^="list-item-"], [role="listitem"], [data-testid="contact-list-key"], [data-testid^="new-chat-drawer-"]'),
  /**
   * Relativo ao conteúdo do seletor: o cabeçalho do bloco solto (sessão 4.9). Sonda de 2026-12-22 (confiança alta na forma): o bloco
   * div[tabindex=-1] começa por div > div > div > h2 > span com o texto (mascarado na sonda; pela forma, "Não está na sua lista de
   * contatos", NOT_IN_CONTACTS_LABELS) e depois a linha solta. Fora o h2 do título do painel (no header), os da lista de contatos e os
   * de dentro de uma linha. A seção de cada linha solta é a do último destes antes dela, na ordem do documento. Confirmado ao vivo
   * pelo coordenador (2026-12-22, número canônico digitado): o conteúdo do seletor tem dois h2, "Nova conversa" (dentro do header,
   * excluído aqui) e "Não está na sua lista de contatos" (o do bloco da linha solta), exatamente 1 cell-frame-container e 0 list-item-N.
   */
  looseHeading: entry('h2', [], 'header, [data-testid="contact-list-key"], [data-testid^="list-item-"], [data-testid="cell-frame-container"]'),
  /**
   * Relativo à linha solta: onde a pessoa clica para abrir a conversa com o número (sessão 4.9): a coluna do título
   * (div[aria-colindex=2], vista na sonda de 2026-12-22) e, sem ela, o cell-frame-title. Nunca o botão "Adicionar aos contatos", que
   * fica noutro ramo da linha (o number.ts confere que o alvo não o contém nem está nele). O role (gridcell) não veio na sonda.
   */
  looseClickTarget: entry('[aria-colindex="2"]', ['[role="gridcell"]', '[data-testid="cell-frame-title"]']),
  /**
   * Relativo à linha solta: o botão "Adicionar aos contatos" (sessão 4.9; usado pelo save_contact). Sonda de 2026-12-22 (confiança
   * alta): div > span > button[data-testid=new-chat-add-contact-btn][aria-label="Adicionar aos contatos"][type=button], o último
   * filho da linha. A alternativa em inglês do aria-label é SUPOSIÇÃO. A linha tem que ter exatamente um (pela união dos seletores).
   */
  addContactButton: entry('button[data-testid="new-chat-add-contact-btn"]', [
    'button[aria-label="Adicionar aos contatos"]', 'button[aria-label="Add to contacts"]',
  ]),
} as const;

/**
 * Cabeçalhos da seção de contatos na lista de resultados do painel "Nova conversa" (texto fixo da interface, pt-BR e en; a
 * comparação é sem maiúsculas nem acentos). Além destes, um cabeçalho de uma letra só ou "#" (o índice alfabético) também é
 * de contatos. Só valem quando a lista tem algum cabeçalho: na sonda de 2026-12-20 a pesquisa com o nome de um contato (1
 * resultado) não mostrou cabeçalho nenhum, e aí as linhas contam como contatos (contact.ts, matchContacts). Se outros cabeçalhos
 * aparecerem com mais resultados, ainda a ver.
 */
export const CONTACT_SECTION_LABELS: ReadonlySet<string> = new Set(['Contatos', 'Contacts', 'Contatos no WhatsApp', 'Contacts on WhatsApp']);

/**
 * O cabeçalho do bloco solto do painel "Nova conversa" com um número inteiro digitado (sessão 4.9; texto fixo da interface; a
 * comparação é sem maiúsculas nem acentos, como CONTACT_SECTION_LABELS). A sonda ao vivo de 2026-12-22 mostrou o texto mascarado
 * com a forma de "Não está na sua lista de contatos" (confiança alta para o pt-BR); as formas em inglês são SUPOSIÇÃO. Uma linha
 * solta só vale como o número fora dos contatos sob um destes (number.ts, matchNumber).
 */
export const NOT_IN_CONTACTS_LABELS: ReadonlySet<string> = new Set([
  'Não está na sua lista de contatos', 'Not in your contacts', 'Not in your contact list',
]);

/**
 * Formulário "Novo contato" (sessões 4.4 e 4.9, save_contact). Sonda ao vivo de 2026-12-22 (texto mascarado; docs/dom-map.md,
 * "Formulário Novo contato"): o botão "Adicionar aos contatos" da linha do número no painel "Nova conversa"
 * (NEW_CHAT_SELECTORS.addContactButton, number.ts) abre o formulário na coluna da DIREITA, drawer-right > span > div[tabindex=-1] >
 * div[data-testid=save-contact-drawer], e o painel "Nova conversa" continua aberto na esquerda. Dentro dele: o cabeçalho (header,
 * com o botão "Fechar" e o título no drawer-title-body), o nome e o sobrenome (editores Lexical: div[contenteditable=true][role=textbox]
 * com data-testid contact-first-name-input / contact-last-name-input; vazios, <p dir=auto><br data-lexical-managed-linebreak></p>),
 * o seletor de país (div[role=button][data-testid=phone-number-country-selector], com um div[aria-label="País: Brasil +55"] de texto
 * "BR +55"), o telefone JÁ PREENCHIDO com a parte nacional formatada (input[type=text][data-testid=phone-number-input] dentro de um
 * <form>, com um span aria-hidden espelho), a linha #contact-phone-number-fields-error (na sonda, um aviso informativo de que o número
 * está no WhatsApp), o botão "Remover número de telefone" (nunca clicado), o interruptor "Sincronizar contato com celular"
 * (input#sync-contact-switch[type=checkbox][role=switch] com aria-checked=false por padrão, e um label[for] com o texto e uma
 * descrição) e, por último, o botão "Adicionar nome de usuário" (texto, sem aria-label), que NÃO é o salvar e nunca é clicado.
 * Lido ao vivo pelo coordenador em 2026-12-22 (confiança alta): o salvar é div[role=button][data-testid=save-contact-btn]
 * [aria-label="Salvar contato"], o botão verde flutuante no pé do formulário, e SÓ EXISTE depois que um nome foi digitado no campo do
 * nome; o "Fechar" com um nome digitado não fecha: abre um div[role=alertdialog] "Deseja descartar as mudanças?" com os botões
 * "Descartar" e "Cancelar".
 * O save_contact falha fechado em qualquer diferença: os campos são procurados pela UNIÃO de todos os seletores de cada entrada (um
 * campo achado por dois seletores diferentes, ou dois campos, não passam), e qualquer campo editável fora dos três mapeados derruba a
 * operação. Fora do SELECTOR_GROUPS (a fixture da página não tem o formulário); os escopos estão no teste do save_contact, com a
 * fixture newcontact-2026-12.
 */
export const NEW_CONTACT_SELECTORS = {
  /** O formulário aberto (sonda de 2026-12-22; confiança alta). Tem que haver exatamente um montado. */
  form: entry('[data-testid="save-contact-drawer"]'),
  /** Relativo ao formulário: o cabeçalho (o "Fechar" mora nele; o salvar, nunca). Sonda: header filho do formulário. */
  panelHeader: entry('header'),
  /**
   * Relativo ao formulário: o campo do nome, um editor Lexical (sonda; confiança alta). Recebe o nome inteiro. Lido com
   * readComposerText (vazio é '').
   */
  firstName: entry('[data-testid="contact-first-name-input"]', [
    '[contenteditable="true"][aria-label="Nome"]', '[contenteditable="true"][aria-label="First name"]',
  ]),
  /** Relativo ao formulário: o campo do sobrenome, outro editor Lexical (sonda; confiança alta). Nunca recebe nada. */
  lastName: entry('[data-testid="contact-last-name-input"]', [
    '[contenteditable="true"][aria-label="Sobrenome"]', '[contenteditable="true"][aria-label="Last name"]',
  ]),
  /**
   * Relativo ao formulário: o telefone (sonda; confiança alta). Vem preenchido pelo WhatsApp com a parte nacional formatada; com o país
   * do número, o save_contact só confere os dígitos. Sessão 4.8: depois de trocar o país, se o telefone ficou vazio (ou com o número
   * inteiro, que é apagado antes), a parte nacional é digitada nele, sempre conferido vazio logo antes.
   */
  phone: entry('input[data-testid="phone-number-input"]', [
    'input[aria-label="Número de telefone"]', 'input[aria-label="Phone number"]',
  ]),
  /**
   * Relativo ao formulário: todo campo em que se digita (input de texto, textarea, contenteditable). Os desabilitados e os só de
   * leitura não contam (o checkbox do interruptor também não). Tem que ser exatamente os três acima.
   */
  editable: entry(
    'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"])',
    ['textarea', '[contenteditable]:not([contenteditable="false"])'],
  ),
  /**
   * Relativo ao formulário: o seletor de país (sonda; confiança alta). O texto mostra "BR +55". Sessão 4.8: clicado só quando o código
   * dele não é o do número, para abrir a lista de países (COUNTRY_PICKER_SELECTORS).
   */
  country: entry('[data-testid="phone-number-country-selector"]'),
  /**
   * Relativo ao seletor de país: o elemento com o rótulo "País: Brasil +55" (sonda; confiança alta). O código dele tem que ser o
   * mesmo do texto do seletor.
   */
  countryLabel: entry('[aria-label^="País:"]', ['[aria-label^="Country:"]']),
  /**
   * Relativo ao formulário: a linha de baixo do telefone (sonda; confiança alta para o elemento). Na sonda mostrava um aviso
   * informativo ("Esse número de telefone já está no WhatsApp.", lido ao vivo), que não é erro: veja NEW_CONTACT_INFO_TEXTS.
   */
  phoneNote: entry('#contact-phone-number-fields-error'),
  /**
   * Relativo ao formulário: o interruptor "Sincronizar contato com celular" (sonda: input#sync-contact-switch[type=checkbox]
   * [role=switch] com aria-checked; confiança alta). Os dois seletores juntos (união, só os de fora) têm que achar exatamente um. O
   * estado vem do aria-checked e, no checkbox, do checked (os dois têm que concordar).
   */
  syncSwitch: entry('[role="switch"]', ['input[type="checkbox"]']),
  /**
   * Relativo ao formulário: os rótulos ligados a um campo (sonda: label[for] do interruptor). O do interruptor é o label cujo for é o
   * id dele; é onde a pessoa clica quando o checkbox não tem tamanho na tela, e na segunda tentativa.
   */
  switchLabel: entry('label[for]'),
  /**
   * O botão de salvar (lido ao vivo em 2026-12-22; confiança alta): div[role=button][data-testid=save-contact-btn][aria-label="Salvar
   * contato"], flutuante. Só aparece depois de um nome digitado: antes, nenhum é o esperado. Contado na coluna da direita que contém o
   * formulário (rightDrawer: o formulário e o que estiver em volta dele nela; sem ela, só no formulário), nunca no documento inteiro
   * (se ele fica dentro do formulário ou só na coluna, a confirmar no teste ao vivo); exatamente um no total, com o aria-label de
   * NEW_CONTACT_SAVE_LABELS.
   */
  save: entry('[data-testid="save-contact-btn"]'),
  /** A coluna da direita, ancestral do formulário (sonda: drawer-right > span > div > save-contact-drawer). */
  rightDrawer: entry('[data-testid="drawer-right"]'),
  /** Relativo a um contêiner (o formulário, o diálogo de descartar): os botões. Sonda: button e o div[role=button] do país. */
  button: entry('button', ['[role="button"]']),
  /**
   * O diálogo "Deseja descartar as mudanças?" que o "Fechar" abre com um nome digitado (lido ao vivo; confiança alta para o role e os
   * textos; onde ele é montado não foi visto, por isso procurado na página inteira). Nunca é aviso do formulário. Só é clicado o
   * "Descartar" (NEW_CONTACT_DISCARD_LABELS), e só num diálogo com o texto conhecido (NEW_CONTACT_DISCARD_TEXTS).
   */
  discardDialog: entry('[role="alertdialog"]'),
  /** Relativo ao formulário: avisos (sonda: nenhum no formulário; suposição). Qualquer um com texto não conhecido derruba a operação. */
  alert: entry('[role="alert"]', ['[aria-live="assertive"]']),
  /**
   * Relativo ao cabeçalho do formulário: o botão que fecha o formulário sem salvar (sonda: aria-label "Fechar"; confiança alta). As
   * alternativas Voltar/Back/Close são suposição.
   */
  back: entry('button[aria-label="Fechar"]', ['button[aria-label="Close"]', 'button[aria-label="Voltar"]', 'button[aria-label="Back"]']),
} as const;

/**
 * A lista de países que o seletor de país do formulário "Novo contato" abre (sessão 4.8). Fonte: sonda do coordenador com o Playwright
 * em 2026-12-22, só a estrutura (texto mascarado): o clique no seletor monta um div[data-testid=popover] na raiz do app
 * (div#wa-popovers-bucket), FORA do formulário, com um editor Lexical de pesquisa (div[contenteditable=true][data-testid=search-input]
 * [role=textbox][data-lexical-editor], vazio <p dir=auto><br data-lexical-managed-linebreak></p>) e div[data-testid=dropdown] > div >
 * div[role=listbox][data-testid=menu-controller-focus-receiver][aria-activedescendant] > ... > div[role=listitem][data-testid=list-item-N]
 * > button[role=option][aria-label] > div[role=button][data-testid=cell-frame-container] com a bandeira (img.emoji[alt=<bandeira>]), o
 * nome do país, uma segunda linha (o nome na língua do país, parece) e div[dir=ltr] > span[dir=ltr] com o código ("+1", "+375"). Uns 18
 * itens montados por vez (lista virtual). Os popovers são procurados na página inteira e só contam os com uma pesquisa ou uma lista
 * dentro; tem que haver exatamente um, com exatamente uma pesquisa e uma lista. O que a pesquisa casa (nome, dígitos ou os dois), se o clique no botão da opção escolhe o país e se a lista
 * fecha sozinha ficam a conferir ao vivo (docs/dom-map.md, "Seletor de país do formulário Novo contato"). Fora do SELECTOR_GROUPS; os
 * escopos estão no teste do save_contact, com a fixture newcontact-2026-12.
 */
export const COUNTRY_PICKER_SELECTORS = {
  /**
   * A lista suspensa aberta (sonda; confiança alta para o testid). Na página inteira. Só conta um popover que tem uma pesquisa (search)
   * ou uma lista (listbox) dentro: outro popover (uma dica que o WhatsApp deixe montada) é ignorado, nunca recebe o Escape.
   */
  popover: entry('[data-testid="popover"]'),
  /** Relativo ao popover: o editor Lexical da pesquisa (sonda; confiança alta). A alternativa pelo role é suposição. */
  search: entry('[data-testid="search-input"][contenteditable="true"]', ['[role="textbox"][contenteditable="true"]']),
  /** Relativo ao popover: a lista de países (sonda; confiança alta). */
  listbox: entry('[role="listbox"]'),
  /** Relativo à lista: cada país, um botão (sonda; confiança alta). */
  option: entry('button[role="option"]', ['[role="option"]']),
  /**
   * Relativo à opção: onde a pessoa clica para escolher (sonda: o div[role=button][data-testid=cell-frame-container] de dentro do
   * botão; confiança alta na forma). O humanClick despacha os eventos no próprio elemento: clicar no de dentro faz o clique subir até o
   * botão, e não o contrário. Exatamente um na opção; senão o clique vai no botão da opção. Qual dos dois o WhatsApp ouve, a conferir ao
   * vivo.
   */
  optionClick: entry('[data-testid="cell-frame-container"]'),
  /**
   * Relativo à opção: o código (sonda: div[dir=ltr] > span[dir=ltr] "+N"; confiança alta na forma). Vale o texto "+" e 1 a 4 dígitos;
   * os dois elementos aninhados contam como um (o de fora); exatamente um por opção, senão a opção fica sem código.
   */
  optionCode: entry('[dir="ltr"]'),
  /** Relativo à opção: a bandeira (sonda: img.emoji com o alt da bandeira; confiança alta). Exatamente uma por opção. */
  optionFlag: entry('img[alt]'),
} as const;

/**
 * O aria-label do botão de salvar (save-contact-btn), comparado sem maiúsculas nem acentos, por igualdade. "Salvar contato" lido ao
 * vivo em 2026-12-22; "Save contact" é suposição.
 */
export const NEW_CONTACT_SAVE_LABELS: ReadonlySet<string> = new Set(['Salvar contato', 'Save contact']);
/**
 * Botões conhecidos do formulário que NUNCA são clicados (rótulo ou texto; lidos ao vivo em 2026-12-22, o en é suposição). O
 * "Adicionar nome de usuário" é o último button do formulário e abre um campo a mais; um deles com o testid do salvar derruba a
 * operação.
 */
export const NEW_CONTACT_NEVER_CLICK_LABELS: ReadonlySet<string> = new Set([
  'Adicionar nome de usuário', 'Add username', 'Remover número de telefone', 'Remove phone number',
]);
/** O texto do diálogo que o "Fechar" abre com um nome digitado (lido ao vivo; o en é suposição). Comparado inteiro. */
export const NEW_CONTACT_DISCARD_TEXTS: readonly string[] = ['Deseja descartar as mudanças?', 'Discard changes?'];
/** O botão do diálogo que descarta o que foi digitado e fecha o formulário sem salvar (lido ao vivo; o en é suposição). */
export const NEW_CONTACT_DISCARD_LABELS: ReadonlySet<string> = new Set(['Descartar', 'Discard']);
/**
 * Avisos informativos da linha de baixo do telefone que NÃO são erro (comparados inteiros, sem maiúsculas nem acentos, por
 * igualdade, nunca "contém"). "Esse número de telefone já está no WhatsApp." lido ao vivo em 2026-12-22 (confiança alta); a variante
 * com "Este" e o en são suposição.
 */
export const NEW_CONTACT_INFO_TEXTS: readonly string[] = [
  'Esse número de telefone já está no WhatsApp.', 'Este número de telefone já está no WhatsApp.', 'This phone number is on WhatsApp.',
];
/**
 * Trechos do aviso de que o número já está nos contatos (procurados SÓ na linha de baixo do telefone e nos avisos, nunca no
 * formulário inteiro, sem maiúsculas nem acentos): CONTACT_EXISTS. SUPOSIÇÃO: o texto real não foi visto.
 */
export const NEW_CONTACT_EXISTS_TEXTS: readonly string[] = [
  'já está nos seus contatos', 'já está na sua lista de contatos', 'já está salvo', 'já é um contato', 'contato já existe',
  'already in your contacts', 'already a contact', 'already saved', 'contact already exists',
];
/**
 * Trechos do aviso de que o número não tem WhatsApp (só na linha de baixo do telefone e nos avisos): o número acabou de receber a
 * mensagem, então esse aviso quer dizer que o formulário não é o esperado. SUPOSIÇÃO.
 */
export const NEW_CONTACT_NOT_ON_WHATSAPP_TEXTS: readonly string[] = [
  'não está no whatsapp', 'não tem whatsapp', 'não usa o whatsapp', 'not on whatsapp', "isn't on whatsapp", 'is not on whatsapp',
];
/** Trechos do aviso de número inválido (só na linha de baixo do telefone e nos avisos). SUPOSIÇÃO. */
export const NEW_CONTACT_INVALID_TEXTS: readonly string[] = [
  'número de telefone inválido', 'número inválido', 'número de telefone não é válido', 'invalid phone number', 'not a valid phone number',
  'phone number is invalid',
];

/**
 * Dados do contato (sessão 4.9, open_number de uma conta comercial; contactinfo.ts). Lidos ao vivo pelo coordenador em 2026-12-22
 * (leitura só da estrutura, sem tocar em nada; docs/dom-map.md, "Dados do contato"): numa conta comercial, o cabeçalho da conversa
 * aberta mostra o nome da empresa, não o número. O botão do cabeçalho
 * button[data-testid=conversation-info-header-button][aria-label="Informações de contato"] abre, na coluna da direita,
 * drawer-right > div[data-testid=chat-info-drawer], com: button[aria-label="Fechar"]; div[data-testid=contact-info-header] ("Dados do
 * contato"); numa conta comercial, div[data-testid=business-top-card-name-title] > span[data-testid=selectable-text] (o nome) seguido de
 * um span com o número formatado; mais abaixo, div[data-testid=section-about-and-phone-number] (o título "Recado e número de
 * telefone"), com div[data-testid=container] (o recado) e div[data-testid=container_with_separator] > span[data-testid=selectable-text]
 * > span (o número formatado). Os dois números traziam exatamente os dígitos do número. Fora do SELECTOR_GROUPS (a fixture da página não
 * tem o painel); os escopos estão no teste do open_number, com a fixture contactinfo-2026-12. O que é SUPOSIÇÃO está dito em cada
 * entrada.
 */
export const CONTACT_INFO_SELECTORS = {
  /**
   * Relativo ao cabeçalho da conversa aberta (CONVERSATION_SELECTORS.header): o botão que abre os dados do contato (lido ao vivo;
   * confiança alta). Procurado pela UNIÃO de todos os seletores (o rótulo em inglês é suposição); tem que haver exatamente um.
   */
  headerButton: entry('button[data-testid="conversation-info-header-button"]', [
    'button[aria-label="Informações de contato"]', 'button[aria-label="Contact info"]',
  ]),
  /** O painel aberto, na página (drawer-right > chat-info-drawer; lido ao vivo, confiança alta). Tem que haver exatamente um. */
  drawer: entry('[data-testid="chat-info-drawer"]'),
  /**
   * Relativo ao painel: o botão "Fechar" (lido ao vivo; "Close" é suposição). Pela união; tem que haver exatamente um no painel.
   */
  close: entry('button[aria-label="Fechar"]', ['button[aria-label="Close"]']),
  /**
   * Relativo ao painel: o cabeçalho "Dados do contato" (div[data-testid=contact-info-header], lido ao vivo; confiança alta). Revisão da
   * sessão 4.9: tem que haver exatamente um (o painel de um grupo ou de outra coisa não passa).
   */
  header: entry('[data-testid="contact-info-header"]'),
  /** Relativo ao painel: a seção "Recado e número de telefone" (lida ao vivo; confiança alta). */
  aboutAndPhone: entry('[data-testid="section-about-and-phone-number"]'),
  /**
   * Relativo à seção "Recado e número de telefone": a linha do telefone (container_with_separator > span[selectable-text] > span com o
   * número formatado; lida ao vivo, confiança alta). Lida pelo texto (plainText) e reduzida aos dígitos (phoneDigits).
   */
  phoneLine: entry('[data-testid="container_with_separator"] > span[data-testid="selectable-text"]'),
  /**
   * Relativo ao painel: o número no topo do cartão de uma conta comercial, o span depois do nome (lido ao vivo: "seguido de um span
   * com o número"). Se esse span é irmão do nome, dentro do business-top-card-name-title (o primário), ou irmão do próprio
   * business-top-card-name-title (a alternativa), não ficou claro na leitura: os dois são procurados juntos (união), e todos os spans
   * irmãos que vêm depois contam (dois números no topo derrubam a conferência). Só conta como número o que tem forma de telefone.
   */
  topCardNumber: entry('[data-testid="business-top-card-name-title"] > span[data-testid="selectable-text"] ~ span', [
    '[data-testid="business-top-card-name-title"] ~ span',
  ]),
} as const;

/**
 * O rótulo do botão do cabeçalho (CONTACT_INFO_SELECTORS.headerButton) numa conversa com uma pessoa (sessão 4.16; lido ao vivo em
 * 2026-12-23: "Informações de contato"; num grupo, o mesmo botão diz "Dados do grupo"). O em inglês é suposição.
 */
export const PERSON_HEADER_LABELS: ReadonlySet<string> = new Set(['Informações de contato', 'Contact info']);

/**
 * Menu da conversa (sessão 1.4): o menu da linha da lista (aberto pela seta, context-btn, que aparece quando o ponteiro passa por
 * cima da linha; o clique com o botão direito na linha é a alternativa) e o menu "Mais opções" do cabeçalho da conversa aberta. Os itens do menu são achados pelo texto fixo da interface (MENU_ITEM_LABELS).
 */
export const CHAT_MENU_SELECTORS = {
  /** Relativo à linha da lista: o botão de menu (seta) que aparece quando o ponteiro passa por cima da linha. */
  rowMenuButton: entry('[data-testid="context-btn"]', ['[role="gridcell"] button[aria-haspopup="menu"]']),
  /** O menu aberto (montado fora da lista, num contêiner filho de #app). */
  menu: entry('[role="menu"]'),
  /** Relativo ao menu: os itens (um button por item, aria-label = texto visível). */
  menuItem: entry('[role="menuitem"]', ['button']),
  /** Botão "Mais opções" do cabeçalho da conversa aberta (o único botão do cabeçalho com aria-haspopup=menu). */
  headerMenuButton: entry('#main header button[aria-haspopup="menu"]', ['#main [data-testid="conversation-header"] button[aria-haspopup="menu"]']),
} as const;

/** Rótulo (aria-label ou texto) do ÚNICO item de menu que o código clica: "Marcar como não lida". */
export const MARK_UNREAD_LABELS: ReadonlySet<string> = new Set(['Marcar como não lida', 'Mark as unread']);
/** Rótulo que aparece no lugar dele quando a conversa já está não lida (nunca é clicado). */
export const MARK_READ_LABELS: ReadonlySet<string> = new Set(['Marcar como lida', 'Mark as read']);

/** Textos fixos dos itens de menu da conversa (pt-BR e en). A sonda do menu (menu_probe) diz quais deles apareceram. */
export const MENU_ITEM_LABELS: ReadonlySet<string> = new Set([
  'Marcar como não lida', 'Marcar como lida', 'Mark as unread', 'Mark as read',
  'Arquivar conversa', 'Desarquivar conversa', 'Archive chat', 'Unarchive chat',
  'Silenciar notificações', 'Reativar notificações', 'Mute notifications', 'Unmute notifications',
  'Fixar conversa', 'Desafixar conversa', 'Pin chat', 'Unpin chat',
  'Adicionar aos Favoritos', 'Adicionar aos favoritos', 'Remover dos Favoritos', 'Remover dos favoritos', 'Add to favourites', 'Add to favorites', 'Remove from favourites', 'Remove from favorites',
  'Adicionar à lista', 'Add to list', 'Mudar lista', 'Change list', 'Tema da conversa', 'Exportar conversa', 'Export chat', 'Pesquisar', 'Search', 'Bloquear', 'Block', 'Apagar conversa', 'Delete chat', 'Limpar conversa', 'Clear chat',
  'Sair do grupo', 'Exit group', 'Fechar conversa', 'Close chat', 'Dados do contato', 'Contact info', 'Dados do grupo', 'Group info',
  'Selecionar mensagens', 'Select messages', 'Mensagens temporárias', 'Disappearing messages', 'Denunciar', 'Report',
  'Abrir conversa em outra janela', 'Abrir em nova janela', 'Pop out chat', 'Desbloquear', 'Unblock',
  // Menu de uma mensagem (sessão 2.4)
  'Responder', 'Reply', 'Responder em particular', 'Reply privately', 'Reagir', 'React', 'Encaminhar', 'Forward', 'Fixar', 'Pin',
  'Desafixar', 'Unpin', 'Favoritar', 'Star', 'Desfavoritar', 'Unstar', 'Apagar', 'Delete', 'Copiar', 'Copy', 'Editar', 'Edit',
  'Dados da mensagem', 'Message info', 'Selecionar', 'Select', 'Baixar', 'Download', 'Adicionar texto à nota', 'Traduzir', 'Translate',
]);

/**
 * Menu de uma mensagem da conversa aberta e citação pendente acima da caixa de texto (sessão 2.4). Sonda de 2026-12-18
 * (menu_probe com target message, na conversa consigo mesmo):
 * - com o ponteiro por cima do balão (pointerover/mouseover/move no msg-container) aparecem, dentro do balão, o botão do menu
 *   div[role=button][data-testid=icon-down-context] e o botão de reação div[role=button][data-testid=reaction-entry-point]
 *   (nunca tocado);
 * - o clique de pessoa no botão abre um div[role=menu] fora da conversa (#app > … ), com um button[role=menuitem] por item e
 *   aria-label = texto: "Responder", "Copiar", "Reagir", "Encaminhar", "Fixar", (um item mascarado), "Favoritar", "Apagar";
 * - o clique em "Responder" fecha o menu e monta, no footer, acima da caixa de texto:
 *   footer … span > div[data-testid=popup_panel] > div > ( div > [data-testid=quoted-message] > div[role=button][aria-label="Mensagem citada"]
 *   > … autor (span[dir=auto]; "Você" sem data-testid=author quando a citada é minha) e texto ([data-testid=selectable-text]) ) +
 *   ( div > span[data-testid=compose-quoted-message-cancel] > button[aria-label=Cancelar] ). É o mesmo bloco quoted-message dos
 *   balões, então o leitor de citação das mensagens lê a faixa.
 * - o clique em "Cancelar" desmonta a faixa; a caixa de texto continua vazia.
 */
export const MESSAGE_MENU_SELECTORS = {
  /**
   * Relativo à linha da mensagem: o botão (seta) do menu, que só existe com o ponteiro por cima do balão. A alternativa acha o ícone;
   * quem clica usa o botão em volta dele (CLICKABLE_SELECTOR, dentro da linha).
   */
  menuButton: entry('[data-testid="icon-down-context"]', ['[data-icon="down-context"]']),
  /** A citação pendente acima da caixa de texto (o bloco quoted-message dentro do popup_panel do footer). */
  quoteStrip: entry('footer [data-testid="popup_panel"] [data-testid="quoted-message"]', ['footer [data-testid="quoted-message"]']),
  /** O botão que cancela a citação pendente (button[aria-label=Cancelar] dentro do span compose-quoted-message-cancel). */
  quoteCancel: entry('footer [data-testid="compose-quoted-message-cancel"] button', ['footer [data-testid="compose-quoted-message-cancel"]']),
  /**
   * Relativo a um menu aberto: os itens do menu da mensagem, só [role=menuitem] (sem a alternativa "button" do menu da conversa: a
   * barra de reações também é um [role=menu] e pode ter botões; ela não pode parecer um menu de itens).
   */
  menuItem: entry('[role="menuitem"]'),
} as const;

/**
 * Reações (sessão 4.12, sonda de 2026-12-23 na conversa consigo mesmo; a dos balões, da sessão 1.2). O "Reagir" do balão abre, fora da
 * conversa, div[role=dialog] > … > div[role=menu] com um button[aria-pressed] por emoji rápido (img[alt=<emoji>]; aria-pressed=true: o usuário
 * já reagiu com ele) e um último button, sem aria-pressed ("Reagir à mensagem", mais emojis), que nunca é clicado. Um Escape fecha a barra.
 */
export const REACTION_SELECTORS = {
  /** Relativo à linha da mensagem: o botão "Reagir" ao lado do balão, que só existe com o ponteiro por cima dele. */
  button: entry('[data-testid="reaction-entry-point"]'),
  /** A barra dos emojis rápidos, na página inteira. */
  bar: entry('[role="dialog"] [role="menu"]'),
  /** Relativos à barra: um emoji, e a imagem dele. */
  option: entry('button[aria-pressed]'),
  optionEmoji: entry('img[alt]'),
  /** Relativos à linha da mensagem: as reações que o balão mostra, e cada emoji delas. */
  shown: entry('[data-testid="reaction-bubble"]'),
  shownEmoji: entry('[data-testid="reaction-bubble"] img[alt]'),
} as const;

/** O elemento clicável em volta de um ícone achado por seletor (closest): um button ou um [role=button]. */
export const CLICKABLE_SELECTOR = 'button, [role="button"]';

/** Rótulo do ÚNICO item do menu da mensagem que o código clica: "Responder" (nunca "Responder em particular"). */
export const REPLY_LABELS: ReadonlySet<string> = new Set(['Responder', 'Reply']);
/**
 * Rótulo do ÚNICO item do menu da mensagem que o download_audio clica (sessão 5.2): "Baixar" (ou "Download"), exato. Nenhum outro
 * item do menu de uma mensagem de voz vira alvo de clique. O item no menu de uma mensagem de voz ainda está "a conferir ao vivo".
 */
export const DOWNLOAD_LABELS: ReadonlySet<string> = new Set(['Baixar', 'Download']);
/** Rótulos do botão do player de voz parado (só lidos; nunca clicados). */
export const AUDIO_PLAY_LABELS: ReadonlySet<string> = new Set(['Reproduzir mensagem de voz', 'Play voice message']);
/** Rótulos do botão do player de voz tocando (só lidos; nunca clicados). */
export const AUDIO_PAUSE_LABELS: ReadonlySet<string> = new Set(['Pausar mensagem de voz', 'Pause voice message']);
/**
 * Os controles do player de uma mensagem de voz (o corpo inteiro, a barra de progresso, o botão de velocidade, um slider). O
 * download_audio nunca despacha evento num elemento dentro deles (veja isInsideAudioPlayer).
 */
export const AUDIO_PLAYER_SELECTOR =
  '[data-testid="ptt_audio_body"], [data-testid="ptt-message-waveform"], [data-testid="ptt-playback-speed-btn"], [role="slider"]';
/** Rótulos possíveis do botão que cancela a citação pendente (a confirmar pela sonda). */
export const QUOTE_CANCEL_LABELS: ReadonlySet<string> = new Set([
  'Cancelar resposta', 'Cancelar citação', 'Cancelar', 'Fechar', 'Descartar', 'Cancel reply', 'Cancel', 'Close', 'Discard',
]);

/** Todos os grupos, para iterar (testes, doc). */
export const SELECTOR_GROUPS = {
  chatList: CHAT_LIST_SELECTORS,
  conversation: CONVERSATION_SELECTORS,
  composer: COMPOSER_SELECTORS,
  search: SEARCH_SELECTORS,
} as const;

// ---------------------------------------------------------------------------------------------
// Helpers puros no nível do seletor
// ---------------------------------------------------------------------------------------------

export interface UnreadInfo {
  /** Quantas mensagens não lidas; null quando a conversa só foi marcada como não lida (sem contagem). */
  count: number | null;
  markedUnread: boolean;
}

// Sem \b: em JS ele não reconhece "ã" como letra.
const UNREAD_COUNT_RE = /^(\d[\d.,\s]*)\+?\s+(?:(?:mensagem|mensagens)\s+n[aã]o\s+lidas?|unread\s+messages?)$/;
const MARKED_UNREAD_RE = /^(?:n[aã]o\s+lidas?|marcad[ao]s?\s+como\s+n[aã]o\s+lidas?|unread|marked\s+as\s+unread)$/;

/**
 * Lê o aria-label do emblema de não lidas, em pt-BR e en.
 * "1 mensagem não lida" / "12 mensagens não lidas" / "1 unread message" -> {count, markedUnread:false};
 * "Não lidas" / "Unread" (marcada como não lida, sem contagem) -> {count:null, markedUnread:true};
 * qualquer outra coisa -> null.
 */
export function parseUnreadCount(ariaLabel: string | null | undefined): UnreadInfo | null {
  if (!ariaLabel) return null;
  const label = ariaLabel.normalize('NFC').replace(/\p{Cf}/gu, '').trim().toLowerCase();
  const counted = UNREAD_COUNT_RE.exec(label);
  if (counted?.[1] !== undefined) {
    const count = Number.parseInt(counted[1].replace(/[.,\s]/g, ''), 10);
    return Number.isFinite(count) ? { count, markedUnread: false } : null;
  }
  return MARKED_UNREAD_RE.test(label) ? { count: null, markedUnread: true } : null;
}

const LIST_ITEM_TESTID_RE = /^list-item-(\d+)$/;

/** Posição da conversa na lista: data-chatlist-index (na linha ou num descendente) ou, na falta, o N de list-item-N da linha. */
export function parseChatRowIndex(row: Element): number | null {
  return listRowIndex(row) ?? listItemPosition(row);
}

/**
 * Só o data-chatlist-index (na linha ou num descendente), sem a alternativa do list-item-N. As linhas da lista de verdade têm (sondas
 * de 2026-12-17 e 2026-12-18); os resultados da pesquisa não (sonda de 2026-12-19). O open_chat, o mark_unread e o mark_read só
 * contam como linha da lista as que têm.
 */
export function listRowIndex(row: Element): number | null {
  const inner = row.matches('[data-chatlist-index]') ? row : row.querySelector('[data-chatlist-index]');
  const raw = inner?.getAttribute('data-chatlist-index');
  return raw !== undefined && raw !== null && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

/** O N de list-item-N da linha (na lista, a posição; nos resultados da pesquisa, a posição nos resultados), ou null. */
export function listItemPosition(row: Element): number | null {
  const raw = LIST_ITEM_TESTID_RE.exec(row.getAttribute('data-testid') ?? '')?.[1];
  return raw !== undefined && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : null;
}

export interface PrePlainText {
  /** "HH:MM" (sem segundos). */
  time: string;
  /** Data como veio (ex.: "17/12/2026"). */
  date: string;
  /** Nome de quem mandou (o próprio usuário nas mensagens enviadas). */
  author: string;
}

// "[21:35, 12/3/2026] Fulana Teste: " (a data depende da região; o autor pode ter ":" dentro).
const PRE_PLAIN_TEXT_RE = /^\[(\d{1,2}:\d{2})(?::\d{2})?(?:\s?[AP]M)?,\s*([^\]]+)\]\s(.*):\s?$/su;

/** Lê o atributo data-pre-plain-text de uma mensagem. null se o formato não for reconhecido. */
export function parsePrePlainText(value: string | null | undefined): PrePlainText | null {
  const m = value ? PRE_PLAIN_TEXT_RE.exec(value) : null;
  if (!m || m[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  return { time: m[1], date: m[2].trim(), author: m[3] };
}

/** Duração de um áudio a partir do aria-valuetext da barra ("0:00/0:12" -> "0:12"); null se não reconhecer. */
export function parseAudioDuration(valueText: string | null | undefined): string | null {
  const m = valueText ? /^\s*\d{1,2}(?::\d{2}){1,2}\s*\/\s*(\d{1,2}(?::\d{2}){1,2})\s*$/.exec(valueText) : null;
  return m?.[1] ?? null;
}

/**
 * Rótulo do botão de reproduzir/pausar da mensagem de voz da linha, só quando é um rótulo conhecido (AUDIO_PLAY_LABELS ou
 * AUDIO_PAUSE_LABELS); null sem o botão ou com outro rótulo. Só lê: nunca clica.
 */
export function readAudioPlayLabel(row: Element): string | null {
  for (const el of queryAllFirst(row, CONVERSATION_SELECTORS.audioPlay)) {
    const label = (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim();
    if (AUDIO_PLAY_LABELS.has(label) || AUDIO_PAUSE_LABELS.has(label)) return label;
  }
  return null;
}

/** O elemento é (ou está dentro de) um controle do player de voz (AUDIO_PLAYER_SELECTOR)? */
export function isInsideAudioPlayer(el: Element): boolean {
  return el.closest(AUDIO_PLAYER_SELECTOR) !== null;
}

const META_TIME_RE = /^\d{1,2}:\d{2}(?:\s?[AP]M)?$/i;

export interface MessageMeta {
  /** Hora mostrada no balão ("HH:MM"). */
  time: string | null;
  /** O balão tem a marca "Editada" (um texto a mais, antes da hora, dentro do msg-meta). */
  edited: boolean;
}

/**
 * Lê o msg-meta de uma linha de mensagem. Numa mensagem editada o span da hora tem dois filhos: "Editada" e a hora.
 * Não depende do texto "Editada": qualquer texto que não seja hora conta como marca de edição.
 */
export function readMessageMeta(row: Element): MessageMeta | null {
  const timeEl = queryFirst(row, CONVERSATION_SELECTORS.time);
  if (!timeEl) return null;
  const parts = Array.from(timeEl.children).map((c) => c.textContent?.trim() ?? '').filter((t) => t !== '');
  if (parts.length === 0) parts.push(timeEl.textContent?.trim() ?? '');
  const time = parts.filter((t) => META_TIME_RE.test(t)).pop() ?? null;
  return { time, edited: parts.some((t) => !META_TIME_RE.test(t)) };
}

const DURATION_RE = /^\d{1,2}(?::\d{2}){1,2}$/;

/** Duração mostrada no vídeo (um span "0:15" dentro do bloco do vídeo); null se não achar. */
export function readVideoDuration(row: Element): string | null {
  const video = queryFirst(row, CONVERSATION_SELECTORS.video);
  if (!video) return null;
  for (const span of Array.from(video.querySelectorAll('span'))) {
    const t = span.textContent?.trim() ?? '';
    if (DURATION_RE.test(t)) return t;
  }
  return null;
}

export interface DocumentInfo {
  fileName: string | null;
  fileType: string | null;
}

/** Nome e extensão do documento (sem baixar nada); null se a linha não for documento. */
export function readDocument(row: Element): DocumentInfo | null {
  if (!queryFirst(row, CONVERSATION_SELECTORS.document)) return null;
  const name = queryFirst(row, CONVERSATION_SELECTORS.documentName);
  const type = queryFirst(row, CONVERSATION_SELECTORS.documentType);
  const clean = (el: Element | null): string | null => (el ? plainText(el).replace(/\p{Cf}/gu, '').trim() || null : null);
  return { fileName: clean(name), fileType: clean(type) };
}

/**
 * Data ISO (AAAA-MM-DD) do texto de um separador de dia, no fuso local de now: "HOJE", "ONTEM", dia da semana (só dentro da
 * última semana), "17/12/2026", "17 de dezembro [de 2026]" (regras em dates.ts). Outro texto: null (só separa os dias).
 */
export function parseDateDivider(text: string | null | undefined, now: Date = new Date()): string | null {
  return dividerDateToIso(text, now);
}

export type MediaKind = 'poll' | 'album' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'link';

/** Tipo de mídia da própria mensagem (não da citação); 'album' vence foto/vídeo; 'link' só quando não há outra mídia. null = só texto. */
export function messageMediaKind(row: Element): MediaKind | null {
  const c = CONVERSATION_SELECTORS;
  if (queryFirst(row, c.poll)) return 'poll';
  if (queryFirst(row, c.sticker)) return 'sticker';
  if (queryFirst(row, c.audio)) return 'audio';
  if (queryFirst(row, c.document)) return 'document';
  if (queryFirst(row, c.album)) return 'album';
  if (queryFirst(row, c.video)) return 'video';
  if (queryFirst(row, c.image)) return 'image';
  if (queryFirst(row, c.linkPreview) || queryFirst(row, c.link)) return 'link';
  return null;
}

/** Texto de um elemento com os emojis, que o WhatsApp desenha como <img data-plain-text="😀" alt="😀">. */
export function plainText(el: Element): string {
  let out = '';
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 3) out += node.nodeValue ?? '';
    else if (node.nodeType === 1) {
      const child = node as Element;
      out += child.localName === 'img' ? (child.getAttribute('data-plain-text') ?? child.getAttribute('alt') ?? '')
        : child.localName === 'br' ? '\n' : plainText(child);
    }
  }
  return out;
}

/** Elementos de bloco que o Lexical põe direto na caixa de texto (um por parágrafo). */
const COMPOSER_BLOCKS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre']);

/** Texto de um nó da caixa de texto: `<br>` do usuário é quebra de linha, o do Lexical não; emoji vira o caractere. */
function composerNodeText(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  if (el.localName === 'br') return el.hasAttribute('data-lexical-managed-linebreak') ? '' : '\n';
  if (el.localName === 'img') return el.getAttribute('data-plain-text') ?? el.getAttribute('alt') ?? '';
  return Array.from(el.childNodes, composerNodeText).join('');
}

/**
 * Texto da caixa de texto (Lexical) como o usuário vê: parágrafos (`<p>`) unidos por quebra de linha; dentro de um parágrafo,
 * `<br>` é quebra de linha, menos o `<br data-lexical-managed-linebreak>` que o Lexical põe para a linha vazia ter altura;
 * emoji (`<img>`) vira o data-plain-text ou o alt; NBSP vira espaço comum; caracteres invisíveis de formato (\p{Cf}) saem.
 * Caixa vazia (`<p><br data-lexical-managed-linebreak="true"></p>`, ou sem filhos): ''.
 */
export function readComposerText(input: Element): string {
  const paragraphs: string[] = [];
  // Texto solto fora de parágrafo não é o que o Lexical faz, mas o usuário o vê como uma linha.
  let loose: string | null = null;
  for (const node of Array.from(input.childNodes)) {
    if (node.nodeType === 1 && COMPOSER_BLOCKS.has((node as Element).localName)) {
      if (loose !== null) paragraphs.push(loose);
      loose = null;
      paragraphs.push(composerNodeText(node));
    } else {
      loose = (loose ?? '') + composerNodeText(node);
    }
  }
  if (loose !== null) paragraphs.push(loose);
  return paragraphs.join('\n').replace(/\xa0/g, ' ').replace(/\p{Cf}/gu, '');
}

export interface MessageAuthor {
  /** Nome como aparece no balão: o do contato salvo ou, para quem não está salvo, o nome de perfil. */
  name: string | null;
  /** Telefone mostrado ao lado do nome de perfil quando o autor não é um contato salvo. */
  phone: string | null;
}

const PHONE_RE = /^\+?[\d\s().-]{8,}$/;

/**
 * Autor dentro do balão (grupos; só na primeira mensagem recebida de uma sequência). Contato salvo: um span author com o nome.
 * Não salvo: dois spans author, o primeiro com o nome de perfil no aria-label (o conteúdo visível pode ser só os emojis)
 * e o segundo com o telefone. null quando a linha não tem autor.
 */
export function readAuthor(row: Element): MessageAuthor | null {
  const spans = queryAllFirst(row, CONVERSATION_SELECTORS.author);
  if (spans.length === 0) return null;
  let name: string | null = null;
  let phone: string | null = null;
  for (const span of spans) {
    const label = span.getAttribute('aria-label')?.trim();
    const value = label || plainText(span).trim();
    if (value === '') continue;
    if (PHONE_RE.test(value)) phone ??= value;
    else name ??= value;
  }
  return { name: name ?? phone, phone };
}

export interface PollOption {
  text: string;
  /** Votos mostrados ao lado da opção; null se não achar o número. */
  votes: number | null;
  /** O próprio usuário votou nesta opção (aria-checked da caixa). */
  mine: boolean;
}

export interface Poll {
  question: string;
  options: PollOption[];
}

/** Lê uma enquete sem tocar nela (clicar numa opção vota). null se a linha não for enquete. */
export function readPoll(row: Element): Poll | null {
  const bubble = queryFirst(row, CONVERSATION_SELECTORS.poll);
  if (!bubble) return null;
  const optionSel = CONVERSATION_SELECTORS.pollOption.primary;
  const questionEl = Array.from(bubble.querySelectorAll('[data-pre-plain-text] [data-testid="selectable-text"]')).find(
    (el) => el.closest(optionSel) === null,
  );
  const options = queryAllFirst(bubble, CONVERSATION_SELECTORS.pollOption).map((label) => {
    // A linha da opção é o role=button que contém o rótulo, a caixa (input checkbox) e a contagem (um span só com dígitos).
    const optionRow = label.closest('[role="button"]') ?? label.parentElement ?? label;
    const box = optionRow.querySelector('input[type="checkbox"]');
    const count = Array.from(optionRow.querySelectorAll('span'))
      .filter((s) => s.closest(optionSel) === null && /^\d+$/.test(s.textContent?.trim() ?? ''))
      .pop();
    return {
      text: plainText(label).trim(),
      votes: count ? Number.parseInt(count.textContent!.trim(), 10) : null,
      mine: box?.getAttribute('aria-checked') === 'true',
    };
  });
  return { question: questionEl ? plainText(questionEl).trim() : '', options };
}

export type MessageDirection = 'in' | 'out' | 'unknown';

/**
 * Direção de uma linha de mensagem. tail-in/tail-out só existem na primeira mensagem de uma sequência;
 * o que existe em toda mensagem enviada é o ícone de status no msg-meta (e só nelas).
 * Linha sem balão (virtualizada) -> 'unknown'.
 */
export function messageDirection(row: Element): MessageDirection {
  // Os rabos são certeza; o tail-in vem antes do status para um rótulo inesperado no msg-meta de uma recebida não virar 'out'.
  if (queryFirst(row, CONVERSATION_SELECTORS.tailOut)) return 'out';
  if (queryFirst(row, CONVERSATION_SELECTORS.tailIn)) return 'in';
  if (queryFirst(row, CONVERSATION_SELECTORS.outgoingStatus)) return 'out';
  return queryFirst(row, CONVERSATION_SELECTORS.bubble) ? 'in' : 'unknown';
}
