// Conversa de grupo aberta, para o read_messages (sessão 1.2). Mesma estrutura das sondas de 2026-12-17/18: separadores de
// data filhos do data-tab=8, grupos de linhas por sequência, mídia sem data-pre-plain-text, citações, enquete, álbum...
// Nomes, números, ids e textos são todos inventados.
import {
  OLDER_HISTORY_BUTTON, SCROLL_DOWN_BUTTON, SIDE_HTML, SVG, forwardSide, imageBody, pttBody, rawMessageRow, virtualizedRow,
} from './whatsapp-2026-12';

export const GROUP_TITLE = 'Grupo Inventado';

const preDiv = (time: string, date: string, author: string, inner: string): string =>
  `<div><div data-pre-plain-text="[${time}, ${date}] ${author}: " class="copyable-text">${inner}</div><div>{META}</div></div>`;
const textSpan = (text: string): string =>
  `<div><span data-testid="selectable-text" dir="ltr"><span>${text}</span></span><span><span aria-hidden="true"><span></span><span>00:00</span></span></span></div>`;
const bubbleAuthor = (name: string, phone?: string): string =>
  phone
    ? `<div role=""><span data-testid="author" tabindex="0" aria-label="${name}" dir="auto" role="button">${name}</span><span data-testid="author">${phone}</span></div><div></div>`
    : `<div role=""><span data-testid="author" tabindex="0" dir="auto" role="button">${name}</span></div><div></div>`;
const quote = (q: { author?: string; text: string; media?: boolean }): string =>
  `<div><div data-testid="quoted-message"><div role="button" aria-label="Mensagem citada" tabindex="0"><span data-testid="quoted-message-color-bar"></span><div><div><div>${
    q.author ? `<span data-testid="author" dir="auto">${q.author}</span>` : '<div role=""><span dir="auto">Você</span></div>'
  }</div><div></div><div role="button" dir="ltr">${q.media ? `<div data-testid="chat-msg-symbol"><span aria-hidden="true">${SVG}</span></div>` : ''}<span data-testid="selectable-text" dir="auto">${q.text}</span></div></div></div></div></div></div>`;
const meta = (time: string, edited = false): string => (edited ? `<span>Editada</span><span>${time}</span>` : `<span>${time}</span>`);
const divider = (text: string): string => `<div tabindex="-1"><div><span dir="auto">${text}</span></div></div>`;
const group = (...rows: string[]): string => `<div>${rows.join('')}</div>`;

/** Ids das mensagens do grupo, na ordem da tela. */
export const G = {
  hello: '3A22C0DE0001GRUP0001', ask: '3A22C0DE0002GRUP0002', photo: '3A22C0DE0003GRUP0003', reply: 'AC22C0DE0004BBBB0004CCCC0004DDDD',
  album: '3A22C0DE0005GRUP0005', like: '3A22C0DE0006GRUP0006', voice: 'AC22C0DE0007BBBB0007CCCC0007DDDD',
  edited: 'AC22C0DE0008BBBB0008CCCC0008DDDD', poll: '3A22C0DE0009GRUP0009', doc: '3A22C0DE0010GRUP0010',
  fwd: 'AC22C0DE0011BBBB0011CCCC0011DDDD', video: 'AC22C0DE0012BBBB0012CCCC0012DDDD', sticker: '3A22C0DE0013GRUP0013',
  virtual: '3A22C0DE0014GRUP0014', deleted: '3A22C0DE0015GRUP0015',
} as const;

const pollOption = (i: number, text: string, votes: number, mine: boolean): string => `
  <div><div tabindex="0" role="button"><div>
    <div><div><div><div role="none"><input id="_b_${i}_" dir="ltr" aria-label="${text} ${votes} votos" aria-checked="${mine}" type="checkbox"></div></div></div></div>
    <div><div><div><div data-testid="poll-option-row-label-${i}"><span data-testid="selectable-text" dir="auto">${text}</span></div></div>
      <div><div><span>${votes}</span></div></div></div></div>
  </div></div></div>`;

export const GROUP_ROWS_HTML = [
  divider('15/12/2026'),
  group(
    rawMessageRow({ id: G.hello, out: false, first: true, meta: meta('09:00'),
      body: bubbleAuthor('Rita Inventada') + preDiv('09:00', '15/12/2026', 'Rita Inventada', textSpan('Bom dia, grupo!')) }),
    rawMessageRow({ id: G.ask, out: false, meta: meta('09:01'),
      body: preDiv('09:01', '15/12/2026', 'Rita Inventada', textSpan('Alguém viu o recado?')) }),
    // Foto sem legenda: sem data-pre-plain-text (hora pelo msg-meta, autor e data herdados).
    rawMessageRow({ id: G.photo, out: false, meta: meta('09:02'), body: imageBody, side: forwardSide }),
  ),
  group(
    rawMessageRow({ id: G.reply, out: true, first: true, meta: meta('09:10'),
      body: preDiv('09:10', '15/12/2026', 'Eu Mesmo', quote({ author: 'Rita Inventada', text: 'Alguém viu o recado?' }) + textSpan('Vi sim')) }),
  ),
  divider('ONTEM'),
  group(
    // Álbum recebido de quem não é contato: nome de perfil + telefone no balão, sem data-pre-plain-text, legenda com "Ler mais".
    rawMessageRow({ id: G.album, out: false, first: true, meta: meta('10:00'), body: `
      <div data-testid="media-album">
        <div>${bubbleAuthor('Zeca Perfil', '+55 11 90000-0003')}</div>
        <div>${[1, 2, 3].map(() => '<div data-testid="media-album-grid-cell"><div data-testid="image-thumb" role="button" aria-label="Abrir imagem"></div></div>').join('')}</div>
        <div><div><span data-testid="album-caption selectable-text" dir="ltr"><span>Fotos do passeio</span></span><div role="button" data-testid="caption-read-more-button">Ler mais</div></div></div>
        <div>{META}</div>
      </div>` }),
    rawMessageRow({ id: G.like, out: false, meta: meta('10:01'),
      body: preDiv('10:01', '17/12/2026', '+55 11 90000-0003', textSpan('Gostaram?')) }),
  ),
  group(
    rawMessageRow({ id: G.voice, out: true, first: true, meta: meta('10:05'), body: pttBody(true) }),
    rawMessageRow({ id: G.edited, out: true, meta: meta('10:06', true),
      body: preDiv('10:06', '17/12/2026', 'Eu Mesmo', quote({ text: '0:12', media: true }) + textSpan('Ouçam o áudio')) }),
  ),
  group(
    rawMessageRow({ id: G.poll, out: false, first: true, meta: meta('10:10'), body: `
      <div aria-label="Enquete" data-testid="poll-bubble">
        <div role="button">${bubbleAuthor('Rita Inventada')}</div>
        <div data-pre-plain-text="[10:10, 17/12/2026] Rita Inventada: ">
          <div><div><span data-testid="selectable-text" dir="ltr"><span>Qual sabor de pizza?</span></span></div></div>
          <div>${pollOption(0, 'Calabresa', 2, true)}${pollOption(1, 'Marguerita', 0, false)}<div>{META}</div></div>
        </div>
      </div>` }),
    rawMessageRow({ id: G.doc, out: false, meta: meta('10:11'), side: forwardSide, body: `
      <div tabindex="0" data-testid="document-thumb" title="Baixar" role="button"><div data-testid="document-thumb-details"><div>
        <div><span dir="auto">relatorio-inventado.pdf</span></div><div><span title="3 páginas">3 páginas</span><span>•</span><span data-meta-key="type" data-testid="type" title="pdf">pdf</span></div>
      </div></div></div><div>{META}</div>` }),
  ),
  group(
    rawMessageRow({ id: G.fwd, out: true, first: true, meta: meta('10:20'),
      body: `<div data-testid="forwarded-header"><span aria-hidden="true">${SVG}</span><span>Encaminhada</span></div>` +
        preDiv('10:20', '17/12/2026', 'Eu Mesmo', '<div><span data-testid="selectable-text" dir="ltr"><span>Olha isso <img alt="🍕" data-testid="selectable-text" data-plain-text="🍕"><br>segunda linha</span></span></div>') }),
    rawMessageRow({ id: G.video, out: true, meta: meta('10:21'), side: forwardSide, body: `
      <div tabindex="0" data-testid="video-content" role="button"><div><button aria-label="Abrir vídeo"></button></div><span><div><span aria-hidden="true">${SVG}</span></div><span>0:15</span></span></div><div>{META}</div>` }),
  ),
  group(
    rawMessageRow({ id: G.sticker, out: false, first: true, meta: meta('10:30'), body: `
      ${bubbleAuthor('Rita Inventada')}<div><div data-testid="sticker_media_control"><span data-testid="sticker-container"><img alt="Figurinha inventada"></span></div></div><div><div>{META}</div></div>` }),
    virtualizedRow(G.virtual),
    // Mensagem apagada: balão sem texto selecionável nem mídia.
    rawMessageRow({ id: G.deleted, out: false, meta: meta('10:32'), body: '<div><span>Mensagem apagada</span></div><div>{META}</div>' }),
  ),
].join('');

export const GROUP_CONVERSATION_HTML = `
  <div id="main" data-testid="conversation-panel-wrapper">
    <div data-testid="conversation-panel-file-drop-surface">
      <header data-testid="conversation-header">
        <div data-testid="conversation-info-header"><div data-testid="conversation-info-header-content"><div data-testid="conversation-info-header-chat-title-name">
          <span data-testid="conversation-info-header-chat-title" dir="auto">${GROUP_TITLE}</span>
        </div></div></div>
      </header>
      <div data-testid="conversation-panel-body">
        <div><div>
          <span></span>
          <div><div>${SCROLL_DOWN_BUTTON('3 mensagens não lidas', '3')}</div></div>
          <div data-testid="conversation-panel-messages" data-scrolltracepolicy="wa.web.conversation.messages" tabindex="0">
            <div></div>
            ${OLDER_HISTORY_BUTTON}
            <div tabindex="0" data-tab="8">${GROUP_ROWS_HTML}<div></div></div>
            <div><span></span></div>
            <div></div>
          </div>
        </div></div>
      </div>
      <footer tabindex="-1"><div><div data-testid="compose-box"><div role="textbox" contenteditable="true" data-testid="conversation-compose-box-input"><p><br></p></div></div></div></footer>
    </div>
  </div>`;

/** Página com a lista (a mesma da fixture principal) e o grupo aberto. */
export const GROUP_APP_HTML = `<div id="app"><div data-testid="wa-web-main-screen">${SIDE_HTML}${GROUP_CONVERSATION_HTML}</div></div>`;
