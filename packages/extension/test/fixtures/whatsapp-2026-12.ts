// Fixture sintética que imita a estrutura REAL do WhatsApp Web vista pelas sondas de 2026-12-17
// (interface em português): mesmas tags, roles, data-testid, data-icon, aria-* e aninhamento.
// Nomes, números e textos são todos inventados. Classes ofuscadas (x78zum5 e afins) ficam de fora de propósito.
// Quando o WhatsApp mudar o layout: rode de novo o dom_probe e ajuste esta fixture junto com src/selectors.ts (docs/dom-map.md).

const LRE = '\u{202a}';
const PDF = '\u{202c}';
export const SVG = '<svg viewBox="0 0 16 16" height="16" width="16" preserveAspectRatio="xMidYMid meet" fill="none"><path d="M1 2L3 4"/></svg>';

export interface ChatRowSpec {
  index: number;
  title: string;
  time: string;
  preview: string;
  /** Nome de quem mandou a última mensagem, em grupos. */
  sender?: string;
  /** Rótulo curto da mídia na prévia (ex.: "Foto"): mostra o ícone chat-msg-symbol antes dele. */
  media?: string;
  /** Tique de status da última mensagem (enviada por mim). */
  sentByMe?: boolean;
  /** aria-label do emblema de não lidas. */
  unreadLabel?: string;
  /** Texto dentro do emblema (a contagem). */
  unreadText?: string;
  muted?: boolean;
  pinned?: boolean;
  mention?: boolean;
  /**
   * A última é uma reação à mensagem de preview (ou media), vista ao vivo em 2026-12-25: o title traz só a mensagem, e a frase fica num span sem
   * dir. by: o nome de quem reagiu, que aparece nos grupos.
   */
  reaction?: { emoji: string; by?: string };
  /** Há um rascunho na caixa (visto ao vivo em 2026-12-25): a linha não tem o last-msg-status, só "Rascunho: " e o texto. */
  draft?: string;
}

export function chatRow(r: ChatRowSpec): string {
  const symbol = (inner: string): string => `<span aria-hidden="true">${inner}</span>`;
  const status = r.sentByMe ? `<div>${symbol(SVG)}</div>` : '';
  const sender = r.sender ? `<div><div><span dir="auto">${r.sender}</span></div></div><span>:</span>` : '';
  const mediaSymbol = r.media ? `<div data-testid="chat-msg-symbol">${symbol(SVG)}</div>` : '';
  const text = r.media ?? r.preview;
  const said = r.reaction
    ? `<span>${r.reaction.by ? `<div><div><span dir="auto">${r.reaction.by}</span></div></div> reagiu` : 'Reagiu'} com <img crossorigin="anonymous" alt="${r.reaction.emoji}" draggable="false" src="data:,"> a:</span><span> </span>"${mediaSymbol}<span dir="ltr">${text}"</span>`
    : `${status}${sender}${mediaSymbol}<span dir="${r.sender ? 'ltr' : 'auto'}">${text}</span>`;
  const titlePreview = LRE + (r.sender ? r.sender + ': ' : '') + text + PDF;
  const badges = [
    r.mention ? `<div data-testid="icon-mentions" aria-label="Menção">${symbol(SVG)}</div>` : '',
    r.muted ? `<div data-testid="mute-notifications-refreshed" aria-label="Conversa silenciada">${symbol(SVG)}</div>` : '',
    r.pinned ? `<div aria-label="Conversa fixada">${symbol(SVG)}</div>` : '',
    r.unreadLabel
      ? `<div aria-hidden="true"><span data-testid="icon-unread-count" aria-label="${r.unreadLabel}"><span>${r.unreadText ?? ''}</span></span></div>`
      : '',
  ].join('');
  // Com não lidas, o WhatsApp põe um span invisível com o texto do rótulo antes do nome.
  const hiddenLabel = r.unreadLabel && r.unreadText ? `<span>${r.unreadLabel}</span>` : '';
  return `
  <div role="row" data-testid="list-item-${r.index}" style="transform: translateY(${r.index * 72}px); position: absolute;">
    <div role="gridcell" tabindex="0">
      <div tabindex="-1" aria-selected="false" data-chatlist-index="${r.index}">
        <div data-testid="cell-frame-container">
          <div><div><div><div><img draggable="false" height="49" width="49" alt="" aria-hidden="true" referrerpolicy="no-referrer-when-downgrade"></div></div></div></div>
          <div>
            <div role="gridcell" aria-colindex="2">
              <div data-testid="cell-frame-title">${hiddenLabel}<span title="${r.title}" dir="auto" style="--max-lines: 1;">${r.title}</span></div>
              <div data-testid="cell-frame-primary-detail"><span data-testid="chat-list-timestamp"><span>${r.time}</span></span></div>
            </div>
            <div data-testid="cell-frame-secondary">
              <div>
                ${r.draft === undefined ? `<span title="${titlePreview}" data-testid="last-msg-status">${said}</span>` : `<div><span>Rascunho: </span><span dir="auto">${r.draft}</span></div>`}
              </div>
              <div role="gridcell" aria-colindex="1"><span>${badges}</span><span></span><span></span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

export const CHAT_ROWS: readonly ChatRowSpec[] = [
  { index: 0, title: 'Ana Exemplo', time: '10:42', preview: 'Oi, tudo certo por aí?', pinned: true },
  { index: 1, title: 'Bruno Teste', time: '09:15', preview: 'Combinado então', pinned: true, sentByMe: true },
  { index: 2, title: 'Carla Modelo', time: 'ontem', preview: 'Me liga quando puder', unreadLabel: '2 mensagens não lidas', unreadText: '2' },
  { index: 3, title: 'Diego Fictício', time: 'ontem', preview: 'Vou ver isso amanhã', unreadLabel: 'Não lidas' },
  {
    index: 4, title: 'Equipe Inventada', time: 'terça', preview: 'Reunião adiada para sexta', sender: 'Elisa Modelo',
    unreadLabel: '12 mensagens não lidas', unreadText: '12', mention: true,
  },
  { index: 5, title: 'Família Exemplo', time: 'segunda', preview: 'Bom domingo a todos', sender: 'Gil Teste', muted: true },
  { index: 6, title: 'Helena Fictícia', time: '08/12/2026', preview: 'Foto', media: 'Foto', unreadLabel: '1 mensagem não lida', unreadText: '1' },
  { index: 7, title: 'Igor Modelo', time: '07/12/2026', preview: 'Beleza', muted: true, unreadLabel: '3 mensagens não lidas', unreadText: '3' },
];

export const CHAT_LIST_ROW_COUNT = 529;

// Sonda de 2026-12-19: cada filtro é div > div[role=none][filter-button] > span > button[aria-pressed]; o ligado tem aria-pressed="true".
// O "Não lidas" traz a contagem ao lado do rótulo; as cópias escondidas (aria-hidden) medem o que cabe na fileira.
const filterButton = (id: string, label: string, pressed = false, count = ''): string => `
      <div><div role="none" data-testid="filter-button">
        <span><button id="${id}" data-tab="3" aria-pressed="${pressed}" tabindex="0" type="button"><div><div><div><span title="${label}"><span><span>${label}</span></span></span></div>${count === '' ? '' : `<div><span>${count}</span></div>`}</div></div></button></span>
      </div></div>`;

export const SIDE_HTML = `
  <div id="side">
    <div>
      <div data-testid="chat-list-search-container">
        <div><div dir="ltr"><div><div>
          <div><span aria-hidden="true">${SVG}</span></div>
          <div><input id="_r_q_" role="textbox" aria-label="Pesquisar ou começar uma nova conversa" autocomplete="off" dir="ltr" placeholder="Pesquisar ou começar uma nova conversa" type="text" value="" data-tab="3"></div>
        </div></div></div></div>
      </div>
      <div role="group" tabindex="-1" aria-label="Filtros de conversas" data-testid="chat_list_filters_row">
        ${filterButton('all-filter', 'Tudo', true)}
        ${filterButton('label_item_1', 'Não lidas', false, '12')}
        ${filterButton('label_item_9', 'Lista Inventada')}
        <div role="none"><span><button id="additional-filters" aria-label="Mais listas" data-tab="3" aria-expanded="false" aria-haspopup="menu" aria-pressed="false" tabindex="0" type="button"><div><span aria-hidden="true">${SVG}</span></div></button></span></div>
        <div data-testid="chat_list_filter_menu_portal"></div>
        <div aria-hidden="true">${filterButton('label_item_8', 'Outra Lista Inventada')}</div>
      </div>
    </div>
    <div id="pane-side" data-scrolltracepolicy="wa.web.conversation.list">
      <button tabindex="0" data-tab="4" data-testid="chatlist-panel-archived-button" aria-disabled="false" type="button" aria-label="Arquivadas">
        <div data-testid="cell-frame-container"><div><div><div><span aria-hidden="true">${SVG}</span></div></div></div><div><div role="group"><div data-testid="cell-frame-title"><span>Arquivadas</span></div></div></div></div>
      </button>
      <div>
        <div data-testid="chat-list" tabindex="-1">
          <div role="grid" aria-label="Lista de conversas" aria-rowcount="${CHAT_LIST_ROW_COUNT}" style="height: 38088px;">${CHAT_ROWS.map(chatRow).join('')}
          </div>
        </div>
      </div>
    </div>
  </div>`;

export interface MessageSpec {
  id: string;
  text: string;
  time: string;
  /** Direção (só decide o HTML; os seletores têm que descobrir sozinhos). */
  out: boolean;
  /** Primeira mensagem de uma sequência: ganha o rabo (tail-in/tail-out) e o rótulo invisível "Nome:". */
  first?: boolean;
  /** Nome que vem no rótulo invisível e no data-pre-plain-text. */
  author: string;
  quote?: { author?: string; text: string };
  /** Autor dentro do balão (grupos): só na primeira mensagem de uma sequência recebida. */
  groupAuthor?: string;
}

export function messageRow(m: MessageSpec): string {
  const tail = m.first
    ? `<span data-testid="tail-${m.out ? 'out' : 'in'}" aria-hidden="true" data-icon="tail-${m.out ? 'out' : 'in'}">${SVG}</span>`
    : '';
  const offscreenLabel = m.first ? `<span aria-label="${m.out ? 'Você' : m.author}:"></span>` : '';
  const quote = m.quote
    ? `<div><div data-testid="quoted-message"><div role="button" aria-label="Mensagem citada" tabindex="0"><span data-testid="quoted-message-color-bar"></span><div><div><div>${
        m.quote.author ? `<span data-testid="author" dir="auto">${m.quote.author}</span>` : '<span dir="auto">Você</span>'
      }<div></div><div role="button" dir="ltr"><span data-testid="selectable-text" dir="auto" class="quoted-mention selectable-text copyable-text">${m.quote.text}</span></div></div></div></div></div></div>`
    : '';
  const groupAuthor = m.groupAuthor
    ? `<div role=""><span data-testid="author" tabindex="0" dir="auto" role="button">${m.groupAuthor}</span></div><div></div>`
    : '';
  const status = m.out ? `<div><span aria-hidden="false" aria-label="Lida">${SVG}</span></div>` : '';
  return `
  <div><div>
    <div role="row" tabindex="-1">
      <div tabindex="-1" data-id="${m.id}" data-testid="conv-msg-${m.id}">
        <div data-virtualized="false">
          <div>
            <div>
              <span></span>
              <div data-testid="msg-container">${tail}
                <div>
                  <div>${offscreenLabel}
                    <div>
                      <div>
                        ${groupAuthor}<div data-pre-plain-text="[${m.time}, 17/12/2026] ${m.author}: " class="copyable-text">${quote}
                          <div><span data-testid="selectable-text" dir="ltr"><span>${m.text}</span></span><span><span aria-hidden="true"><span></span><span>${m.time}</span></span></span></div>
                        </div>
                        <div><div role="button" data-testid="msg-meta"><span dir="auto"><span>${m.time}</span></span>${status}</div></div>
                      </div>
                    </div>
                    <span></span>
                  </div>
                </div>
              </div>
              <div data-testid="addon-bubble-container"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div></div>`;
}

/** Linha fora da tela: a virtualização deixa só o invólucro, sem balão. */
export const virtualizedRow = (id: string): string => `
  <div><div>
    <div role="row" tabindex="-1">
      <div tabindex="-1" data-id="${id}" data-testid="conv-msg-${id}"><div data-virtualized="true"><div></div></div></div>
    </div>
  </div></div>`;

/** Conversa "Ana Exemplo" (1 a 1). */
export const MESSAGES: readonly MessageSpec[] = [
  { id: '3A11C0DE0001AAAA0001', text: 'Oi! Você viu o recado?', time: '09:14', out: false, first: true, author: 'Ana Exemplo' },
  { id: '3A11C0DE0002AAAA0002', text: 'Mandei ontem à noite.', time: '09:14', out: false, author: 'Ana Exemplo' },
  { id: 'AC11C0DE0003BBBB0003CCCC0003DDDD', text: 'Vi sim, obrigado!', time: '09:20', out: true, first: true, author: 'Eu Mesmo' },
  {
    id: 'AC11C0DE0004BBBB0004CCCC0004DDDD', text: 'Pode ser na quinta?', time: '09:21', out: true, author: 'Eu Mesmo',
    quote: { author: 'Ana Exemplo', text: 'Mandei ontem à noite.' },
  },
  {
    id: '3A11C0DE0005AAAA0005', text: 'Quinta está ótimo.', time: '09:25', out: false, first: true, author: 'Ana Exemplo',
    quote: { text: 'Pode ser na quinta?' },
  },
];

/**
 * Topo do histórico (sonda de 2026-12-18): um div com um button sem atributos e um texto longo, antes do data-tab=8.
 * O texto aqui é inventado (o real veio mascarado).
 */
export const OLDER_HISTORY_BUTTON = '<div><button><div><div>Texto inventado do botão de mensagens antigas</div></div></button></div>';

/**
 * Botão de rolar até o fim, com a contagem de não lidas (sessão 0.3: icon-unread-count no conversation-panel-body, fora das
 * mensagens). A estrutura em volta é hipótese: só o icon-unread-count foi visto.
 */
export const SCROLL_DOWN_BUTTON = (label: string, count: string): string =>
  `<div role="button" tabindex="0" aria-label="Rolar para baixo"><span data-testid="icon-unread-count" aria-label="${label}"><span>${count}</span></span><span aria-hidden="true">${SVG}</span></div>`;

/** O emoji do cabeçalho na sonda de 2026-12-19: só U+2764, sem o seletor de variação U+FE0F que o title da linha da lista traz. */
export const HEADER_EMOJI_ALT = '\u{2764}';
/** O mesmo emoji como o title da linha da lista o traz (U+2764 U+FE0F). */
export const LIST_EMOJI = '\u{2764}\u{fe0f}';

/**
 * Título do cabeçalho de uma conversa cujo nome termina com um emoji, como a sonda mascarada de 2026-12-19 o viu: o span do título
 * SEM o atributo title, o nome num nó de texto e o emoji como <img> dentro do span, com o alt sem o FE0F (sem data-plain-text).
 */
export const emojiHeaderTitle = (name: string, alt: string = HEADER_EMOJI_ALT): string =>
  `<span data-testid="conversation-info-header-chat-title" dir="auto">${name} <img crossorigin="anonymous" class="emoji" alt="${alt}" draggable="false" tabindex="-1"></span>`;

export const CONVERSATION_HTML = `
  <div id="main" data-testid="conversation-panel-wrapper" data-chat-theme-incoming-bubble="x" data-chat-theme-outgoing-bubble="x">
    <div data-testid="conversation-panel-file-drop-surface">
      <header data-testid="conversation-header">
        <div data-testid="conversation-info-header">
          <div>
            <div data-testid="conversation-header-avatar"><div><img draggable="false" height="40" width="40" alt="" aria-hidden="true"></div></div>
            <button id="_r_c_" tabindex="0" data-tab="6" data-testid="conversation-info-header-button" aria-disabled="false" title="Dados do perfil" type="button" aria-label="Dados do perfil"></button>
            <div data-testid="conversation-info-header-content">
              <div><div id="_r_d_"><div data-testid="conversation-info-header-chat-title-name"><div><div><span data-testid="conversation-info-header-chat-title" dir="auto">Ana Exemplo</span></div></div></div></div></div>
            </div>
          </div>
        </div>
        <div><div><span><div><button data-tab="6" aria-label="Pesquisar" aria-disabled="false" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></div></span></div></div>
      </header>
      <div data-testid="conversation-panel-body">
        <div>
          <div>
            <span></span>
            <div><div>${SCROLL_DOWN_BUTTON('2 mensagens não lidas', '2')}</div></div>
            <div data-testid="conversation-panel-messages" data-scrolltracepolicy="wa.web.conversation.messages" tabindex="0">
              <div></div>
              ${OLDER_HISTORY_BUTTON}
              <div tabindex="0" data-tab="8">
                <div tabindex="-1"><div><span dir="auto">HOJE</span></div></div>${virtualizedRow('3A11C0DE0000AAAA0000')}${virtualizedRow('3A11C0DE0000AAAA0099')}${MESSAGES.map(messageRow).join('')}
              </div>
            </div>
          </div>
        </div>
      </div>
      <footer tabindex="-1">
        <div>
          <div data-testid="compose-box">
            <span><div><div><div tabindex="-1"><div><div>
              <span><button data-tab="10" aria-label="Anexar" aria-disabled="false" aria-expanded="false" aria-haspopup="menu" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></span>
            </div>
            <div><div data-testid="chat_thread_expressions_button_slot"><div data-testid="chat_thread_expressions_button_wrapper" aria-hidden="false"><div><span><button data-tab="10" aria-label="Emojis, GIFs, figurinhas" aria-disabled="false" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></span></div></div><div data-testid="chat_thread_sticker_suggestion_overlay"></div></div></div>
            <div><div role="textbox" contenteditable="true" data-testid="conversation-compose-box-input" spellcheck="true" tabindex="10" aria-autocomplete="list" aria-label="Digite uma mensagem para Ana Exemplo" data-tab="10"><p dir="auto" class="selectable-text copyable-text"><br data-lexical-managed-linebreak="true"></p></div><div aria-hidden="true"><div>Digite uma mensagem</div></div></div>
            <div><div><button aria-label="Mensagem de voz" data-tab="11" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button></div></div>
            </div></div></div></span>
          </div>
        </div>
      </footer>
    </div>
  </div>`;

/**
 * Grupo (sonda de grupo de 2026-12-17): a primeira mensagem de uma sequência recebida traz o autor (data-testid="author")
 * e, FORA da linha, a foto do autor com aria-label "Abrir os dados da conversa com <nome>"; as seguintes, só o data-pre-plain-text.
 */
export const GROUP_AVATAR_HTML = `<div><div><div><div data-testid="group-chat-profile-picture" tabindex="0" aria-label="Abrir os dados da conversa com Elisa Modelo" role="button"><img alt="" draggable="false" tabindex="-1"></div></div></div></div>`;
export const GROUP_MESSAGE_IDS = { first: '3A11C0DE0006AAAA0006', next: '3A11C0DE0007AAAA0007' } as const;
export const GROUP_MESSAGE_HTML =
  GROUP_AVATAR_HTML +
  messageRow({
    id: GROUP_MESSAGE_IDS.first, text: 'Bom dia, pessoal!', time: '08:01', out: false, first: true, author: 'Elisa Modelo', groupAuthor: 'Elisa Modelo',
  }) +
  messageRow({ id: GROUP_MESSAGE_IDS.next, text: 'Alguém vem hoje?', time: '08:02', out: false, author: 'Elisa Modelo' }) +
  GROUP_AVATAR_HTML +
  rawMessageRow({
    id: '3A11C0DE0008ALBUM008', out: false, first: true, body: `
    <div data-testid="media-album">
      <div><div role=""><span data-testid="author" tabindex="0" aria-label="Zeca Perfil 🌵" dir="auto" role="button"><img crossorigin="anonymous" alt="🌵" draggable="false" tabindex="-1"></span><span data-testid="author">+55 11 90000-0002</span></div><div></div></div>
      <div>${[1, 2, 3].map(() => `<div data-testid="media-album-grid-cell"><div><div><div><div tabindex="0" data-testid="image-thumb" aria-label="Abrir imagem" role="button"><span></span><div data-testid="media-url-provider"><div><img draggable="true"></div></div></div></div></div></div></div>`).join('')}</div>
      <div><div><span data-testid="album-caption selectable-text" dir="ltr"><span>Fotos do passeio</span></span><div role="button" data-testid="caption-read-more-button">Ler mais</div><span><span aria-hidden="true"><span>08:03</span></span></span></div></div>
      <div><div data-testid="msg-meta"><span dir="auto"><span>08:03</span></span></div></div>
    </div>`,
  });
export const GROUP_ALBUM_ID = '3A11C0DE0008ALBUM008';

/** Enquete recebida num grupo (sonda de 2026-12-17). Cada opção é role=button (clicar vota). */
const pollOption = (i: number, text: string, votes: number, mine: boolean): string => `
  <div><div tabindex="0" role="button"><div>
    <div><div><div><div role="none"><div aria-hidden="true" tabindex="-1"><span></span></div><input id="_a_${i}_" dir="ltr" aria-label="${text} ${votes} votos" aria-checked="${mine}" type="checkbox"></div></div></div></div>
    <div><div><div><div data-testid="poll-option-row-label-${i}"><span data-testid="selectable-text" dir="auto">${text}</span></div></div>
      <div><div><div><div><img alt="" draggable="false" tabindex="-1"></div></div></div><div><span>${votes}</span></div></div></div></div>
  </div></div></div>`;
export const GROUP_POLL_ID = '3A11C0DE0009POLL0009';
export const GROUP_POLL_HTML = rawMessageRow({
  id: GROUP_POLL_ID, out: false, body: `
  <div aria-label="Enquete enviada por Zeca Perfil" data-testid="poll-bubble">
    <div role="button"><span data-testid="author" tabindex="0" aria-label="Zeca Perfil" dir="auto" role="button">Zeca</span><span data-testid="author">+55 11 90000-0002</span></div>
    <div></div>
    <div data-pre-plain-text="[08:10, 17/12/2026] +55 11 90000-0002: ">
      <div><div><span data-testid="selectable-text" dir="ltr"><span>Qual dia fica melhor?</span></span></div></div>
      <div><div data-testid="poll-selectable-options-hint"><span aria-hidden="true"></span><span>Selecione uma opção</span></div></div>
      <div>${pollOption(0, 'Sábado, depois do almoço!', 3, false)}${pollOption(1, 'Domingo cedo.', 1, true)}<div><div data-testid="msg-meta"><span dir="auto"><span>08:10</span></span></div></div></div>
      <div><button data-testid="poll-view-votes" aria-disabled="false" tabindex="0" title="Mostrar votos" role="button"><div>Mostrar votos</div></button></div>
    </div>
  </div>`,
});

/**
 * Linha de mensagem com corpo livre (mídia). Mesmo invólucro de messageRow; o corpo vai onde o real põe
 * (foto/áudio/documento/figurinha sem legenda NÃO têm data-pre-plain-text). Estrutura da sonda de mídia de 2026-12-17.
 */
export function rawMessageRow(o: { id: string; out: boolean; first?: boolean; body: string; meta?: string; side?: string }): string {
  const tail = o.first
    ? `<span data-testid="tail-${o.out ? 'out' : 'in'}" aria-hidden="true" data-icon="tail-${o.out ? 'out' : 'in'}">${SVG}</span>`
    : '';
  const label = o.first ? `<span aria-label="${o.out ? 'Você' : 'Ana Exemplo'}:"></span>` : '';
  const status = o.out ? `<div><span aria-hidden="false" aria-label="Entregue">${SVG}</span></div>` : '';
  const meta = `<div data-testid="msg-meta" role="button"><span dir="auto">${o.meta ?? '<span>10:00</span>'}</span>${status}</div>`;
  return `
  <div><div>
    <div role="row" tabindex="-1">
      <div tabindex="-1" data-id="${o.id}" data-testid="conv-msg-${o.id}">
        <div data-virtualized="false"><div><div>
          <span></span>
          <div data-testid="msg-container">${tail}
            <div><div>${label}<div>${o.body.replace('{META}', meta)}</div><span></span><div></div></div></div>
            ${o.side ?? ''}
          </div>
          <div data-testid="addon-bubble-container"></div>
        </div></div></div>
      </div>
    </div>
  </div></div>`;
}

const pre = (inner: string, author = 'Eu Mesmo'): string =>
  `<div><div data-pre-plain-text="[10:00, 17/12/2026] ${author}: " class="copyable-text">${inner}</div><div>{META}</div></div>`;
export const forwardSide = `<div><div tabindex="0" aria-label="Encaminhar mídia" role="button"><span aria-hidden="true">${SVG}</span></div></div>`;

/** Ids das mensagens de mídia, por tipo. */
export const MEDIA_IDS = {
  image: '3EB0MEDIA0001IMAGE01', audio: '3EB0MEDIA0002AUDIO01', document: '3EB0MEDIA0003DOCUM01', sticker: '3EB0MEDIA0004STICK01',
  link: '3EB0MEDIA0005LINK001', forwarded: '3EB0MEDIA0006FORWD01', edited: '3EB0MEDIA0007EDITD01', quotedAudio: '3EB0MEDIA0008QUOTE01',
  imageIn: '3EB0MEDIA0009IMGIN01', audioNoTestid: '3EB0MEDIA0010AUDIO02', video: '3EB0MEDIA0011VIDEO01',
  imageCaption: '3EB0MEDIA0012CAPTN01', inlineLink: '3EB0MEDIA0013INLNK01',
} as const;

export const pttBody = (waveformTestid: boolean): string => `
  <div data-testid="ptt_audio_body"><div><div tabindex="-1"><div><div>
    <button aria-label="Reproduzir mensagem de voz" aria-disabled="false" tabindex="0" type="button"><span aria-hidden="true">${SVG}</span></button>
  </div><div>
    <span aria-label="Mensagem de voz"></span><div aria-hidden="true">0:12</div>
    <div><div><div ${waveformTestid ? 'data-testid="ptt-message-waveform" ' : ''}aria-label="Barra de reprodução" aria-valuenow="0" aria-valuetext="0:00/0:12" aria-valuemin="0" aria-valuemax="12" tabindex="0" role="slider"><canvas width="200" height="24"></canvas></div></div></div>
  </div></div></div>
  <div><div><button tabindex="-1" data-testid="ptt-playback-speed-btn" type="button" aria-hidden="true"><div>1×</div></button></div></div></div>
  <div>{META}</div>`;

export const imageBody = `<div tabindex="0" data-testid="image-thumb" aria-label="Abrir imagem" role="button"><span></span><div data-testid="media-url-provider"><div><img draggable="true"></div></div><div></div></div><div>{META}</div>`;

/** Conversa com mídia (sonda de 2026-12-17; a foto recebida é hipótese: mesma estrutura da enviada). */
export const MEDIA_MESSAGES_HTML = [
  rawMessageRow({ id: MEDIA_IDS.image, out: true, first: true, body: imageBody, side: forwardSide }),
  rawMessageRow({ id: MEDIA_IDS.audio, out: true, body: pttBody(true) }),
  rawMessageRow({ id: MEDIA_IDS.audioNoTestid, out: true, body: pttBody(false) }),
  rawMessageRow({
    id: MEDIA_IDS.document, out: true, side: forwardSide, body: `
    <div tabindex="0" data-testid="document-thumb" title="Baixar &quot;cardapio-natal.pdf&quot;" role="button"><div><div></div></div>
      <div data-testid="document-thumb-details"><div><div><div><div><span data-testid="document-PDF-icon" aria-hidden="true" data-icon="document-PDF-icon"></span><div>pdf</div></div></div></div>
        <div><div><span dir="auto">cardapio-natal.pdf</span></div><div><span title="2 páginas">2 páginas</span><span>•</span><span data-meta-key="type" data-testid="type" title="pdf">pdf</span><span>•</span><span title="180 kB">180 kB</span></div></div>
      </div></div>
    </div><div>{META}</div>`,
  }),
  rawMessageRow({
    id: MEDIA_IDS.sticker, out: true, body: `
    <div><div data-testid="sticker_media_control"><span><span data-testid="sticker-container"><div tabindex="0" aria-label="Gato acenando" role="button"><img alt="Gato acenando" draggable="false"><canvas width="190" height="190"></canvas></div></span></span></div></div><div><div>{META}</div></div>`,
  }),
  rawMessageRow({
    id: MEDIA_IDS.link, out: true, side: forwardSide, body: pre(`
    <div data-testid="link-preview-container"><div data-testid="high-quality-layout"><img data-testid="link-preview-thumbnail-jpeg" alt=""></div><div>
      <div title="Exemplo · Página inventada"><span data-testid="link-preview-title" dir="ltr">Exemplo · Página inventada</span></div>
      <div data-testid="link-description"><span title="Descrição inventada" dir="ltr">Descrição inventada</span></div>
      <div data-testid="url-element"><span dir="ltr">exemplo.invalid</span></div></div></div>
    <div><span data-testid="selectable-text" dir="ltr"><span><a href="https://exemplo.invalid/" target="_blank" rel="noopener noreferrer" dir="ltr" title="https://exemplo.invalid/" data-testid="selectable-text">https://exemplo.invalid/</a></span></span></div>`),
  }),
  rawMessageRow({
    id: MEDIA_IDS.forwarded, out: true, first: true, body: `<div data-testid="forwarded-header"><span aria-hidden="true">${SVG}</span><span>Encaminhada</span></div>` +
      pre(`<div><span data-testid="selectable-text" dir="ltr"><span>Feliz Natal! <img crossorigin="anonymous" alt="🎄" draggable="false" data-testid="selectable-text" data-plain-text="🎄" tabindex="-1"> Abraços</span></span></div>`),
  }),
  rawMessageRow({
    id: MEDIA_IDS.edited, out: true, meta: '<span>Editada</span><span>10:05</span>',
    body: pre('<div><span data-testid="selectable-text" dir="ltr"><span>Texto corrigido</span></span></div>'),
  }),
  rawMessageRow({
    id: MEDIA_IDS.quotedAudio, out: false, first: true, body: pre(`
    <div><div data-testid="quoted-message"><div aria-label="Mensagem citada" tabindex="0" role="button"><span data-testid="quoted-message-color-bar"></span><div><div>
      <div role=""><span dir="auto">Você</span></div><div></div>
      <div role="button"><div data-testid="chat-msg-symbol"><span aria-hidden="true">${SVG}</span></div><span data-testid="selectable-text" dir="auto">0:12</span></div>
    </div></div></div></div></div>
    <div><span data-testid="selectable-text" dir="ltr"><span>Ouvi, valeu</span></span></div>`, 'Ana Exemplo'),
  }),
  rawMessageRow({ id: MEDIA_IDS.imageIn, out: false, body: imageBody }),
  // Foto com legenda: o data-pre-plain-text envolve a foto E a legenda; a legenda tem outro testid e emojis em <img>.
  rawMessageRow({
    id: MEDIA_IDS.imageCaption, out: true, side: forwardSide, body: `
    <div><div data-pre-plain-text="[10:00, 17/12/2026] Eu Mesmo: " class="copyable-text"><div>
      <div data-testid="image-thumb" tabindex="0" aria-label="Abrir imagem" role="button"><span></span><div data-testid="media-url-provider"><div><img alt="Olha que bonito ✨ a árvore" draggable="true"></div></div></div>
      <div><div><span data-testid="image-caption selectable-text" dir="ltr"><span>Olha que bonito <img crossorigin="anonymous" alt="✨" draggable="false" data-testid="selectable-text" data-plain-text="✨" tabindex="-1"> a árvore</span></span><span><span aria-hidden="true"><span></span><span>10:00</span></span></span></div></div>
    </div></div><div>{META}</div></div>`,
  }),
  // Link no meio do texto: o <a> fica dentro do span do texto.
  rawMessageRow({
    id: MEDIA_IDS.inlineLink, out: true, body: pre(
      '<div><span data-testid="selectable-text" dir="ltr"><span>Veja em <a href="https://exemplo.invalid/" target="_blank" rel="noopener noreferrer" dir="ltr" title="https://exemplo.invalid/" data-testid="selectable-text">https://exemplo.invalid/</a> depois</span></span></div>',
    ),
  }),
  rawMessageRow({
    id: MEDIA_IDS.video, out: true, side: forwardSide, body: `
    <div tabindex="0" data-testid="video-content" role="button"><div><button aria-label="Abrir vídeo"><span aria-hidden="true">${SVG}</span></button></div>
      <div><div><span aria-hidden="true">${SVG}</span></div></div><div></div><div></div><div></div><span><div><span aria-hidden="true">${SVG}</span></div><span>0:15</span></span>
    </div><div>{META}</div>`,
  }),
].join('');

/** Página inteira (o que existe sob #app). */
export const WHATSAPP_APP_HTML = `
<div id="app">
  <div>
    <div tabindex="-1">
      <div data-testid="wa-web-main-screen">
        <div tabindex="-1">
          <header tabindex="0" data-testid="chatlist-header" data-tab="2"><div><div data-testid="navbar-primary-section"></div></div></header>
          ${SIDE_HTML}
          ${CONVERSATION_HTML}
        </div>
      </div>
    </div>
  </div>
</div>`;
