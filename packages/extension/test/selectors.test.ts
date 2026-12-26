// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { probeDom } from '../src/probe';
import {
  CHAT_LIST_SELECTORS, CHAT_MENU_SELECTORS, COMPOSER_SELECTORS, CONTACT_INFO_SELECTORS, CONVERSATION_SELECTORS, MARK_READ_LABELS, MARK_UNREAD_LABELS, MENU_ITEM_LABELS,
  PERSONAL_ZONE_SELECTOR, PROBE_ROOT_SELECTORS,
  AUDIO_PAUSE_LABELS, AUDIO_PLAY_LABELS, DOWNLOAD_LABELS, KNOWN_UI_LABELS, MESSAGE_MENU_SELECTORS, isInsideAudioPlayer, readAudioPlayLabel, NEW_CHAT_SELECTORS, NEW_CONTACT_SELECTORS, REPLY_LABELS, SEARCH_PROBE_CANDIDATES, SEARCH_RESULT_SELECTORS, SEARCH_SELECTORS, SELECTORS, SELECTOR_GROUPS, messageDirection, messageMediaKind, parseAudioDuration,
  parseChatRowIndex, parseDateDivider, parsePrePlainText, parseUnreadCount, plainText, queryAllFirst, queryFirst, readAuthor, readDocument,
  readComposerText, readMessageMeta, readPoll, readVideoDuration, selectorList,
} from '../src/selectors';
import type { SelectorEntry } from '../src/selectors';
import {
  CHAT_LIST_ROW_COUNT, CHAT_ROWS, GROUP_ALBUM_ID, GROUP_POLL_HTML, GROUP_POLL_ID, GROUP_MESSAGE_HTML, GROUP_MESSAGE_IDS, MEDIA_IDS, MEDIA_MESSAGES_HTML, MESSAGES, WHATSAPP_APP_HTML, chatRow as chatRowHtml,
} from './fixtures/whatsapp-2026-12';
import { CONTEXT_BUTTON_HTML, HEADER_MENU_BUTTON_HTML, ROW_MENU_LABELS, menuHtml } from './fixtures/chatmenu-2026-12';
import { drawerHtml, newChatPageHtml } from './fixtures/newchat-2026-12';
import { LIVE_SCENARIOS, liveDrawerHtml } from './fixtures/newchat-number-live-2026-12';
import { MESSAGE_MENU_BUTTON_HTML, MESSAGE_MENU_LABELS, REACTION_BAR_HTML, REACTION_BUTTON_HTML, insertQuoteStrip, messageMenuHtml } from './fixtures/quote-2026-12';

const text = (el: Element | null): string | undefined => el?.textContent?.trim();
const chatRow = (title: string): Element => {
  const row = queryAllFirst(document, CHAT_LIST_SELECTORS.row).find((r) => text(queryFirst(r, CHAT_LIST_SELECTORS.title)) === title);
  if (!row) throw new Error('linha sem ' + title);
  return row;
};
const messageRows = (): Element[] => queryAllFirst(document, CONVERSATION_SELECTORS.messageRow);
const messageRow = (id: string): Element => {
  const row = messageRows().find((r) => queryFirst(r, CONVERSATION_SELECTORS.messageItem)?.getAttribute('data-id') === id);
  if (!row) throw new Error('linha sem ' + id);
  return row;
};
const [M_IN_FIRST, M_IN, M_OUT_FIRST, M_OUT_QUOTE, M_IN_QUOTE] = MESSAGES.map((m) => m.id) as [string, string, string, string, string];

beforeEach(() => {
  document.body.innerHTML = WHATSAPP_APP_HTML;
});

describe('raízes antigas', () => {
  it('SELECTORS, PROBE_ROOT_SELECTORS e PERSONAL_ZONE_SELECTOR continuam valendo', () => {
    expect(SELECTORS).toEqual({ appRoot: '#app', paneSide: '#pane-side', main: '#main', footer: 'footer' });
    for (const sel of [SELECTORS.appRoot, SELECTORS.paneSide, SELECTORS.main, SELECTORS.footer]) {
      expect(document.querySelector(sel), sel).not.toBeNull();
    }
    expect(Object.keys(PROBE_ROOT_SELECTORS)).toEqual(['app', 'pane-side', 'main', 'footer', 'body']);
    expect(PERSONAL_ZONE_SELECTOR).toContain('[data-testid="filter-button"]');
  });

  it('a sonda não devolve o nome das listas personalizadas dos filtros', () => {
    const json = JSON.stringify(probeDom(document.querySelector('#app')!));
    expect(json).not.toContain('Lista Inventada');
    expect(json).toContain('filter-button');
  });
});

describe('helpers de consulta', () => {
  const html = '<div id="r"><p class="a">1</p><p class="b">2</p><p class="b">3</p><section><p class="b">4</p></section></div>';
  const root = (): Element => {
    document.body.innerHTML = html;
    return document.querySelector('#r')!;
  };

  it('queryFirst: primário vence; sem primário, usa a primeira alternativa que achar', () => {
    const r = root();
    expect(text(queryFirst(r, { primary: 'p.a', fallbacks: ['p.b'] }))).toBe('1');
    expect(text(queryFirst(r, { primary: 'p.nada', fallbacks: ['p.zzz', 'p.b'] }))).toBe('2');
    expect(queryFirst(r, { primary: 'p.nada', fallbacks: ['p.zzz'] })).toBeNull();
    expect(queryFirst(r, { primary: 'p.nada' })).toBeNull();
  });

  it('queryAllFirst: devolve todos do primeiro seletor que achar algo', () => {
    const r = root();
    expect(queryAllFirst(r, { primary: 'p.b', fallbacks: ['p.a'] }).map(text)).toEqual(['2', '3', '4']);
    expect(queryAllFirst(r, { primary: 'p.nada', fallbacks: ['p.a'] }).map(text)).toEqual(['1']);
    expect(queryAllFirst(r, { primary: 'p.nada' })).toEqual([]);
  });

  it('notInside descarta quem está dentro do seletor dado', () => {
    const r = root();
    const e: SelectorEntry = { primary: 'p.b', notInside: 'section' };
    expect(queryAllFirst(r, e).map(text)).toEqual(['2', '3']);
    expect(selectorList({ primary: 'a', fallbacks: ['b', 'c'] })).toEqual(['a', 'b', 'c']);
  });
});

describe('lista de conversas', () => {
  it('grid, linhas e botão de arquivadas', () => {
    const grid = queryFirst(document, CHAT_LIST_SELECTORS.grid)!;
    expect(grid.getAttribute('aria-label')).toBe('Lista de conversas');
    expect(grid.getAttribute('aria-rowcount')).toBe(String(CHAT_LIST_ROW_COUNT));
    const rows = queryAllFirst(document, CHAT_LIST_SELECTORS.row);
    expect(rows).toHaveLength(CHAT_ROWS.length);
    expect(rows.every((r) => r.parentElement === grid)).toBe(true);
    expect(queryFirst(document, CHAT_LIST_SELECTORS.archivedButton)?.tagName).toBe('BUTTON');
  });

  it('título, horário e posição de cada linha; o rótulo invisível de não lidas não vira título', () => {
    for (const spec of CHAT_ROWS) {
      const row = chatRow(spec.title);
      expect(text(queryFirst(row, CHAT_LIST_SELECTORS.title))).toBe(spec.title);
      expect(queryFirst(row, CHAT_LIST_SELECTORS.title)?.getAttribute('title')).toBe(spec.title);
      expect(text(queryFirst(row, CHAT_LIST_SELECTORS.timestamp))).toBe(spec.time);
      expect(parseChatRowIndex(row)).toBe(spec.index);
      expect(queryFirst(row, CHAT_LIST_SELECTORS.rowIndex)?.getAttribute('data-chatlist-index')).toBe(String(spec.index));
    }
  });

  it('prévia: texto, remetente (grupos) e ícone de mídia', () => {
    const one = chatRow('Ana Exemplo');
    expect(text(queryFirst(one, CHAT_LIST_SELECTORS.previewText))).toBe('Oi, tudo certo por aí?');
    expect(queryFirst(one, CHAT_LIST_SELECTORS.previewSender)).toBeNull();
    expect(queryFirst(one, CHAT_LIST_SELECTORS.previewMediaSymbol)).toBeNull();
    expect(queryFirst(one, CHAT_LIST_SELECTORS.preview)?.getAttribute('title')).toContain('Oi, tudo certo por aí?');

    const group = chatRow('Equipe Inventada');
    expect(text(queryFirst(group, CHAT_LIST_SELECTORS.previewSender))).toBe('Elisa Modelo');
    expect(text(queryFirst(group, CHAT_LIST_SELECTORS.previewText))).toBe('Reunião adiada para sexta');

    const photo = chatRow('Helena Fictícia');
    expect(queryFirst(photo, CHAT_LIST_SELECTORS.previewMediaSymbol)).not.toBeNull();
    expect(text(queryFirst(photo, CHAT_LIST_SELECTORS.previewText))).toBe('Foto');
    // O tique de status só existe na prévia de mensagem minha; o ícone de mídia e o remetente não contam.
    expect(queryFirst(chatRow('Bruno Teste'), CHAT_LIST_SELECTORS.previewStatusTick)).not.toBeNull();
    for (const title of ['Ana Exemplo', 'Equipe Inventada', 'Helena Fictícia']) {
      expect(queryFirst(chatRow(title), CHAT_LIST_SELECTORS.previewStatusTick), title).toBeNull();
    }
  });

  it('emblema de não lidas: contagem, "Não lidas" sem contagem e ausência', () => {
    const label = (title: string): string | null | undefined =>
      queryFirst(chatRow(title), CHAT_LIST_SELECTORS.unreadBadge)?.getAttribute('aria-label');
    expect(parseUnreadCount(label('Carla Modelo'))).toEqual({ count: 2, markedUnread: false });
    expect(parseUnreadCount(label('Equipe Inventada'))).toEqual({ count: 12, markedUnread: false });
    expect(parseUnreadCount(label('Helena Fictícia'))).toEqual({ count: 1, markedUnread: false });
    expect(parseUnreadCount(label('Diego Fictício'))).toEqual({ count: null, markedUnread: true });
    expect(queryFirst(chatRow('Ana Exemplo'), CHAT_LIST_SELECTORS.unreadBadge)).toBeNull();
    expect(parseUnreadCount(label('Ana Exemplo'))).toBeNull();
  });

  it('silenciada, fixada e menção', () => {
    const flag = (e: SelectorEntry): string[] =>
      queryAllFirst(document, CHAT_LIST_SELECTORS.row).filter((r) => queryFirst(r, e)).map((r) => text(queryFirst(r, CHAT_LIST_SELECTORS.title))!);
    expect(flag(CHAT_LIST_SELECTORS.muted)).toEqual(['Família Exemplo', 'Igor Modelo']);
    expect(flag(CHAT_LIST_SELECTORS.pinned)).toEqual(['Ana Exemplo', 'Bruno Teste']);
    expect(flag(CHAT_LIST_SELECTORS.mention)).toEqual(['Equipe Inventada']);
  });
});

describe('conversa aberta', () => {
  it('raiz, cabeçalho, título e área das mensagens', () => {
    expect(queryFirst(document, CONVERSATION_SELECTORS.root)?.id).toBe('main');
    expect(queryFirst(document, CONVERSATION_SELECTORS.header)?.tagName).toBe('HEADER');
    expect(text(queryFirst(document, CONVERSATION_SELECTORS.headerTitle))).toBe('Ana Exemplo');
    const messages = queryFirst(document, CONVERSATION_SELECTORS.messages)!;
    expect(messages.getAttribute('data-testid')).toBe('conversation-panel-messages');
    expect(messageRows().every((r) => messages.contains(r))).toBe(true);
  });

  it('uma linha por mensagem, inclusive as virtualizadas (sem balão)', () => {
    const rows = messageRows();
    expect(rows).toHaveLength(MESSAGES.length + 2);
    const withBubble = rows.filter((r) => queryFirst(r, CONVERSATION_SELECTORS.bubble));
    expect(withBubble).toHaveLength(MESSAGES.length);
    const ids = rows.map((r) => queryFirst(r, CONVERSATION_SELECTORS.messageItem)?.getAttribute('data-id'));
    expect(ids).toContain(M_IN_FIRST);
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
  });

  it('texto próprio, hora e data-pre-plain-text', () => {
    const row = messageRow(M_IN_FIRST);
    expect(text(queryFirst(row, CONVERSATION_SELECTORS.text))).toBe('Oi! Você viu o recado?');
    expect(text(queryFirst(row, CONVERSATION_SELECTORS.time))).toBe('09:14');
    expect(queryFirst(row, CONVERSATION_SELECTORS.meta)).not.toBeNull();
    expect(parsePrePlainText(queryFirst(row, CONVERSATION_SELECTORS.prePlainText)?.getAttribute('data-pre-plain-text'))).toEqual({
      time: '09:14', date: '17/12/2026', author: 'Ana Exemplo',
    });
  });

  it('citação: texto próprio não pega o texto citado; autor e texto da citação', () => {
    const row = messageRow(M_OUT_QUOTE);
    expect(text(queryFirst(row, CONVERSATION_SELECTORS.text))).toBe('Pode ser na quinta?');
    expect(queryAllFirst(row, CONVERSATION_SELECTORS.text)).toHaveLength(1);
    expect(queryFirst(row, CONVERSATION_SELECTORS.quoted)).not.toBeNull();
    expect(text(queryFirst(row, CONVERSATION_SELECTORS.quotedAuthor))).toBe('Ana Exemplo');
    expect(text(queryFirst(row, CONVERSATION_SELECTORS.quotedText))).toBe('Mandei ontem à noite.');
    expect(queryFirst(messageRow(M_IN), CONVERSATION_SELECTORS.quoted)).toBeNull();
    // a alternativa também ignora o texto citado
    expect(text(queryFirst(row, { ...CONVERSATION_SELECTORS.text, primary: 'nada' }))).toBe('Pode ser na quinta?');
  });

  it('autor dentro do balão (grupos) só na primeira da sequência; não confunde com o autor da citação', () => {
    expect(queryFirst(messageRow(M_OUT_QUOTE), CONVERSATION_SELECTORS.author)).toBeNull();
    document.body.innerHTML = '<div id="main"><div data-testid="conversation-panel-messages">' + GROUP_MESSAGE_HTML + '</div></div>';
    const first = messageRow(GROUP_MESSAGE_IDS.first);
    expect(text(queryFirst(first, CONVERSATION_SELECTORS.author))).toBe('Elisa Modelo');
    expect(parsePrePlainText(queryFirst(first, CONVERSATION_SELECTORS.prePlainText)?.getAttribute('data-pre-plain-text'))?.author).toBe('Elisa Modelo');
    // o autor não entra no texto da mensagem
    expect(text(queryFirst(first, CONVERSATION_SELECTORS.text))).toBe('Bom dia, pessoal!');
    const next = messageRow(GROUP_MESSAGE_IDS.next);
    expect(queryFirst(next, CONVERSATION_SELECTORS.author)).toBeNull();
    expect(parsePrePlainText(queryFirst(next, CONVERSATION_SELECTORS.prePlainText)?.getAttribute('data-pre-plain-text'))?.author).toBe('Elisa Modelo');
    // sem o testid, a alternativa estrutural acha o mesmo span
    const author = queryFirst(first, CONVERSATION_SELECTORS.author)!;
    author.removeAttribute('data-testid');
    expect(queryFirst(first, CONVERSATION_SELECTORS.author)).toBe(author);
    expect(messageDirection(first)).toBe('in');
    expect(messageDirection(next)).toBe('in');
  });

  it('álbum recebido de autor não salvo: sem data-pre-plain-text; nome de perfil pelo aria-label, telefone à parte; legenda', () => {
    document.body.innerHTML = '<div id="main"><div data-testid="conversation-panel-messages">' + GROUP_MESSAGE_HTML + '</div></div>';
    const row = messageRow(GROUP_ALBUM_ID);
    expect(messageMediaKind(row)).toBe('album');
    expect(queryAllFirst(row, CONVERSATION_SELECTORS.albumItem)).toHaveLength(3);
    expect(queryFirst(row, CONVERSATION_SELECTORS.prePlainText)).toBeNull();
    expect(readAuthor(row)).toEqual({ name: 'Zeca Perfil 🌵', phone: '+55 11 90000-0002' });
    expect(plainText(queryFirst(row, CONVERSATION_SELECTORS.text)!)).toBe('Fotos do passeio');
    expect(readMessageMeta(row)).toEqual({ time: '08:03', edited: false });
    expect(messageDirection(row)).toBe('in');
    // contato salvo: um span só, nome pelo texto
    expect(readAuthor(messageRow(GROUP_MESSAGE_IDS.first))).toEqual({ name: 'Elisa Modelo', phone: null });
    expect(readAuthor(messageRow(GROUP_MESSAGE_IDS.next))).toBeNull();
  });

  it('enquete: pergunta, opções, votos e o meu voto, sem clicar', () => {
    document.body.innerHTML = '<div id="main"><div data-testid="conversation-panel-messages">' + GROUP_POLL_HTML + '</div></div>';
    const row = messageRow(GROUP_POLL_ID);
    expect(messageMediaKind(row)).toBe('poll');
    expect(readPoll(row)).toEqual({
      question: 'Qual dia fica melhor?',
      options: [
        { text: 'Sábado, depois do almoço!', votes: 3, mine: false },
        { text: 'Domingo cedo.', votes: 1, mine: true },
      ],
    });
    expect(readAuthor(row)).toEqual({ name: 'Zeca Perfil', phone: '+55 11 90000-0002' });
    expect(messageDirection(row)).toBe('in');
    expect(readPoll(messageRow(GROUP_POLL_ID).ownerDocument.createElement('div'))).toBeNull();
  });

  it('a sonda mascara a foto do autor no grupo (fica fora da linha) e mostra os rótulos fixos', () => {
    document.body.innerHTML = '<div id="main"><div data-testid="conversation-panel-messages">' + GROUP_MESSAGE_HTML + MEDIA_MESSAGES_HTML + '</div></div>';
    const json = JSON.stringify(probeDom(document.querySelector('#main')!, { maxNodes: 5000, collapseRepeats: false }));
    expect(json).toContain('group-chat-profile-picture');
    expect(json).not.toContain('Elisa');
    expect(json).not.toContain('Zeca');
    expect(json).not.toContain('90000');
    expect(json).not.toContain('cardapio');
    expect(json).toContain('"aria-label":"Entregue"');
    expect(json).toContain('"aria-label":"Mensagem de voz"');
  });

  it('direção: rabos só na primeira da sequência, status em toda enviada', () => {
    const tails = (id: string): [boolean, boolean] => [
      queryFirst(messageRow(id), CONVERSATION_SELECTORS.tailIn) !== null,
      queryFirst(messageRow(id), CONVERSATION_SELECTORS.tailOut) !== null,
    ];
    expect(tails(M_IN_FIRST)).toEqual([true, false]);
    expect(tails(M_IN)).toEqual([false, false]);
    expect(tails(M_OUT_FIRST)).toEqual([false, true]);
    expect(tails(M_OUT_QUOTE)).toEqual([false, false]);

    const status = (id: string): Element | null => queryFirst(messageRow(id), CONVERSATION_SELECTORS.outgoingStatus);
    expect(status(M_OUT_QUOTE)?.getAttribute('aria-label')).toBe('Lida');
    expect(status(M_OUT_FIRST)).not.toBeNull();
    expect(status(M_IN)).toBeNull();
    expect(status(M_IN_QUOTE)).toBeNull();

    for (const m of MESSAGES) expect(messageDirection(messageRow(m.id)), m.id).toBe(m.out ? 'out' : 'in');
    const virtualized = messageRows().filter((r) => !queryFirst(r, CONVERSATION_SELECTORS.bubble));
    expect(virtualized.map(messageDirection)).toEqual(['unknown', 'unknown']);
  });
});

describe('mídia e marcas na mensagem', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="main"><div data-testid="conversation-panel-messages">' + MEDIA_MESSAGES_HTML + '</div></div>';
  });
  const C = CONVERSATION_SELECTORS;

  it('tipo de mídia de cada mensagem; texto puro dá null', () => {
    expect(messageMediaKind(messageRow(MEDIA_IDS.image))).toBe('image');
    expect(messageMediaKind(messageRow(MEDIA_IDS.imageIn))).toBe('image');
    expect(messageMediaKind(messageRow(MEDIA_IDS.audio))).toBe('audio');
    expect(messageMediaKind(messageRow(MEDIA_IDS.audioNoTestid))).toBe('audio');
    expect(messageMediaKind(messageRow(MEDIA_IDS.document))).toBe('document');
    expect(messageMediaKind(messageRow(MEDIA_IDS.sticker))).toBe('sticker');
    expect(messageMediaKind(messageRow(MEDIA_IDS.link))).toBe('link');
    expect(messageMediaKind(messageRow(MEDIA_IDS.video))).toBe('video');
    expect(messageDirection(messageRow(MEDIA_IDS.video))).toBe('out');
    expect(messageMediaKind(messageRow(MEDIA_IDS.edited))).toBeNull();
    // um rótulo inesperado no msg-meta de uma recebida com tail-in não a vira enviada
    const quotedRow = messageRow(MEDIA_IDS.quotedAudio);
    queryFirst(quotedRow, C.meta)!.insertAdjacentHTML('beforeend', '<span aria-label="Com estrela"></span>');
    expect(messageDirection(quotedRow)).toBe('in');
    // a citação de um áudio não faz da resposta um áudio
    expect(messageMediaKind(messageRow(MEDIA_IDS.quotedAudio))).toBeNull();
    expect(queryFirst(messageRow(MEDIA_IDS.quotedAudio), C.quotedMediaSymbol)).not.toBeNull();
    expect(text(queryFirst(messageRow(MEDIA_IDS.quotedAudio), C.quotedText))).toBe('0:12');
  });

  it('mídia sem legenda não tem data-pre-plain-text; hora e direção vêm do msg-meta', () => {
    const row = messageRow(MEDIA_IDS.image);
    expect(queryFirst(row, C.prePlainText)).toBeNull();
    expect(queryFirst(row, C.text)).toBeNull();
    expect(readMessageMeta(row)).toEqual({ time: '10:00', edited: false });
    expect(messageDirection(row)).toBe('out');
    expect(messageDirection(messageRow(MEDIA_IDS.audio))).toBe('out');
    expect(messageDirection(messageRow(MEDIA_IDS.imageIn))).toBe('in');
    // o botão "Encaminhar mídia" ao lado do balão não é status (fica fora do msg-meta)
    expect(queryFirst(messageRow(MEDIA_IDS.imageIn), C.outgoingStatus)).toBeNull();
  });

  it('áudio: duração pela barra, com ou sem o testid', () => {
    for (const id of [MEDIA_IDS.audio, MEDIA_IDS.audioNoTestid]) {
      expect(parseAudioDuration(queryFirst(messageRow(id), C.audioProgress)?.getAttribute('aria-valuetext')), id).toBe('0:12');
    }
  });

  it('áudio: o rótulo do botão de reproduzir só é lido (conhecido) e os controles do player são reconhecidos', () => {
    for (const id of [MEDIA_IDS.audio, MEDIA_IDS.audioNoTestid]) {
      const row = messageRow(id);
      expect(readAudioPlayLabel(row), id).toBe('Reproduzir mensagem de voz');
      const play = queryFirst(row, C.audioPlay)!;
      expect(play.tagName).toBe('BUTTON');
      play.setAttribute('aria-label', 'Pausar mensagem de voz');
      expect(readAudioPlayLabel(row)).toBe('Pausar mensagem de voz');
      // Rótulo desconhecido: null (não é lido como estado do player).
      play.setAttribute('aria-label', 'Rótulo Inventado');
      expect(readAudioPlayLabel(row)).toBeNull();
      play.setAttribute('aria-label', 'Reproduzir mensagem de voz');
      // O botão, a barra e o botão de velocidade estão dentro do player; o balão e a seta do menu não.
      expect(isInsideAudioPlayer(play)).toBe(true);
      expect(isInsideAudioPlayer(queryFirst(row, C.audioProgress)!)).toBe(true);
      expect(isInsideAudioPlayer(row.querySelector('button[aria-hidden="true"]')!)).toBe(true);
      expect(isInsideAudioPlayer(queryFirst(row, C.bubble)!)).toBe(false);
    }
    expect(readAudioPlayLabel(messageRow(MEDIA_IDS.image))).toBeNull();
    // A citação de um áudio não tem player.
    expect(readAudioPlayLabel(messageRow(MEDIA_IDS.quotedAudio))).toBeNull();
    for (const l of [...AUDIO_PLAY_LABELS, ...AUDIO_PAUSE_LABELS]) expect(KNOWN_UI_LABELS.has(l), l).toBe(true);
    expect(KNOWN_UI_LABELS.has('Controle deslizante de progresso do recado de voz')).toBe(true);
  });

  it('documento: nome e tipo', () => {
    const row = messageRow(MEDIA_IDS.document);
    expect(text(queryFirst(row, C.documentName))).toBe('cardapio-natal.pdf');
    expect(text(queryFirst(row, C.documentType))).toBe('pdf');
  });

  it('foto com legenda: o texto é a legenda (com emoji), não o emoji solto', () => {
    const row = messageRow(MEDIA_IDS.imageCaption);
    expect(messageMediaKind(row)).toBe('image');
    const caption = queryFirst(row, C.text)!;
    expect(caption.tagName).toBe('SPAN');
    expect(plainText(caption)).toBe('Olha que bonito ✨ a árvore');
    expect(queryAllFirst(row, C.text)).toHaveLength(1);
    expect(parsePrePlainText(queryFirst(row, C.prePlainText)?.getAttribute('data-pre-plain-text'))?.author).toBe('Eu Mesmo');
  });

  it('link no meio do texto: texto inteiro e o endereço', () => {
    const row = messageRow(MEDIA_IDS.inlineLink);
    expect(plainText(queryFirst(row, C.text)!)).toBe('Veja em https://exemplo.invalid/ depois');
    expect(queryFirst(row, C.link)?.getAttribute('href')).toBe('https://exemplo.invalid/');
    expect(messageMediaKind(row)).toBe('link');
  });

  it('figurinha, link e prévia de link', () => {
    expect(queryFirst(messageRow(MEDIA_IDS.sticker), C.sticker)?.querySelector('img')?.getAttribute('alt')).toBe('Gato acenando');
    const row = messageRow(MEDIA_IDS.link);
    expect(text(queryFirst(row, C.linkPreviewTitle))).toBe('Exemplo · Página inventada');
    expect(text(queryFirst(row, C.linkPreviewUrl))).toBe('exemplo.invalid');
    expect(queryFirst(row, C.link)?.getAttribute('href')).toBe('https://exemplo.invalid/');
  });

  it('encaminhada e editada não mudam a direção; emoji vira texto', () => {
    const fwd = messageRow(MEDIA_IDS.forwarded);
    expect(queryFirst(fwd, C.forwarded)).not.toBeNull();
    expect(queryFirst(messageRow(MEDIA_IDS.edited), C.forwarded)).toBeNull();
    expect(plainText(queryFirst(fwd, C.text)!)).toBe('Feliz Natal! 🎄 Abraços');
    const edited = messageRow(MEDIA_IDS.edited);
    expect(readMessageMeta(edited)).toEqual({ time: '10:05', edited: true });
    expect(messageDirection(edited)).toBe('out');
    expect(messageDirection(messageRow(MEDIA_IDS.quotedAudio))).toBe('in');
  });
});

describe('parseAudioDuration e readMessageMeta', () => {
  it('parseAudioDuration', () => {
    expect(parseAudioDuration('0:00/0:12')).toBe('0:12');
    expect(parseAudioDuration('0:03 / 12:40')).toBe('12:40');
    expect(parseAudioDuration('0:00/1:02:03')).toBe('1:02:03');
    for (const v of [undefined, null, '', '0:12', 'abc/0:12']) expect(parseAudioDuration(v), String(v)).toBeNull();
  });

  it('readMessageMeta sem msg-meta dá null', () => {
    document.body.innerHTML = '<div role="row"><div></div></div>';
    expect(readMessageMeta(document.querySelector('[role="row"]')!)).toBeNull();
  });

  it('KNOWN_UI_LABELS traz só rótulos fixos', () => {
    expect(KNOWN_UI_LABELS.has('Conversa fixada')).toBe(true);
    expect(KNOWN_UI_LABELS.has('Ana Exemplo')).toBe(false);
  });
});

describe('compositor e pesquisa', () => {
  it('rodapé, caixa e campo editável', () => {
    expect(queryFirst(document, COMPOSER_SELECTORS.footer)?.tagName).toBe('FOOTER');
    expect(queryFirst(document, COMPOSER_SELECTORS.box)?.getAttribute('data-testid')).toBe('compose-box');
    const input = queryFirst(document, COMPOSER_SELECTORS.input)!;
    expect(input.getAttribute('contenteditable')).toBe('true');
    expect(input.getAttribute('role')).toBe('textbox');
  });

  it('campo editável vazio (sonda de 2026-12-18): Lexical, com o br gerenciado; o texto "Digite uma mensagem" fica fora', () => {
    const input = queryFirst(document, COMPOSER_SELECTORS.input)!;
    expect(input.getAttribute('tabindex')).toBe('10');
    expect(input.querySelector('br')?.getAttribute('data-lexical-managed-linebreak')).toBe('true');
    expect(readComposerText(input)).toBe('');
    expect(input.parentElement?.textContent).toContain('Digite uma mensagem');
  });

  it('readComposerText lê a caixa como o usuário vê', () => {
    const box = document.createElement('div');
    const read = (html: string): string => {
      box.innerHTML = html;
      return readComposerText(box);
    };
    expect(read('')).toBe('');
    expect(read('<p><br data-lexical-managed-linebreak="true"></p>')).toBe('');
    // Quebra de linha (Shift+Enter) dentro do parágrafo; o br gerenciado no fim não conta.
    expect(read('<p><span data-lexical-text="true">Oi, Ana</span><br><span data-lexical-text="true">Tudo bem?</span></p>')).toBe('Oi, Ana\nTudo bem?');
    expect(read('<p>Oi<br><br data-lexical-managed-linebreak="true"></p>')).toBe('Oi\n');
    // Dois parágrafos.
    expect(read('<p>Primeira</p><p>Segunda</p>')).toBe('Primeira\nSegunda');
    expect(read('<p>Primeira</p><p><br data-lexical-managed-linebreak="true"></p><p>Terceira</p>')).toBe('Primeira\n\nTerceira');
    // Emoji como imagem: data-plain-text, depois alt.
    expect(read('<p>Bom dia <img data-plain-text="😀" alt="x"> e <img alt="👍"></p>')).toBe('Bom dia 😀 e 👍');
    // NBSP vira espaço; caracteres invisíveis de formato saem.
    expect(read('<p>a\u{a0}b\u{200e}c</p>')).toBe('a bc');
    // Formas reais do Lexical 0.54 (Chromium): quebras dentro do parágrafo, linha vazia e quebra no fim.
    expect(read('<p><span data-lexical-text="true">Oi, tudo bem?</span><br><span data-lexical-text="true">Amanhã</span><br><br><span data-lexical-text="true">Abraço</span></p>'))
      .toBe('Oi, tudo bem?\nAmanhã\n\nAbraço');
    expect(read('<p><span>abc</span><br><br data-lexical-managed-linebreak="true"></p>')).toBe('abc\n');
    // Texto solto, sem parágrafo, também conta.
    expect(read('solto')).toBe('solto');
  });

  it('caixa de pesquisa é um input, não o compositor', () => {
    expect(queryFirst(document, SEARCH_SELECTORS.container)).not.toBeNull();
    const input = queryFirst(document, SEARCH_SELECTORS.input)!;
    expect(input.tagName).toBe('INPUT');
    expect(input.getAttribute('placeholder')).toBe('Pesquisar ou começar uma nova conversa');
    expect(input).not.toBe(queryFirst(document, COMPOSER_SELECTORS.input));
  });
});

// Onde cada entrada é procurada: no documento, numa linha da lista de conversas ou numa linha de mensagem.
type Scope = 'doc' | 'chatRow' | 'msgRow';
const SCOPES: { [G in keyof typeof SELECTOR_GROUPS]: Record<keyof (typeof SELECTOR_GROUPS)[G], Scope> } = {
  chatList: {
    grid: 'doc', scroller: 'doc', row: 'doc', archivedButton: 'doc', rowIndex: 'chatRow', title: 'chatRow', timestamp: 'chatRow', preview: 'chatRow',
    previewText: 'chatRow', previewReaction: 'chatRow', previewSender: 'chatRow', previewMediaSymbol: 'chatRow', previewStatusTick: 'chatRow', unreadBadge: 'chatRow', muted: 'chatRow',
    pinned: 'chatRow', mention: 'chatRow', rowClickTarget: 'chatRow', selected: 'chatRow',
  },
  conversation: {
    root: 'doc', header: 'doc', headerTitle: 'doc', messages: 'doc', messageRow: 'doc', messageItem: 'msgRow', bubble: 'msgRow',
    text: 'msgRow', meta: 'msgRow', time: 'msgRow', prePlainText: 'msgRow', quoted: 'msgRow', quotedAuthor: 'msgRow',
    quotedText: 'msgRow', author: 'msgRow', tailIn: 'msgRow', tailOut: 'msgRow', outgoingStatus: 'msgRow',
    forwarded: 'msgRow', poll: 'msgRow', pollOption: 'msgRow', readMore: 'msgRow', album: 'msgRow', albumItem: 'msgRow', image: 'msgRow', video: 'msgRow', audio: 'msgRow', audioProgress: 'msgRow', audioPlay: 'msgRow', document: 'msgRow',
    documentName: 'msgRow', documentType: 'msgRow', sticker: 'msgRow', linkPreview: 'msgRow', linkPreviewTitle: 'msgRow',
    linkPreviewUrl: 'msgRow', link: 'msgRow', quotedMediaSymbol: 'msgRow', virtualized: 'msgRow',
    dateDivider: 'doc', olderHistoryButton: 'doc', scrollDownUnread: 'doc',
  },
  composer: { footer: 'doc', box: 'doc', input: 'doc' },
  search: { container: 'doc', input: 'doc', sidePanel: 'doc' },
};

/** Resolve cada entrada na fixture: devolve "grupo.chave" -> elemento achado (na primeira linha em que acha). */
function resolveAll(): Map<string, Element | null> {
  document.body.insertAdjacentHTML('beforeend', GROUP_MESSAGE_HTML + MEDIA_MESSAGES_HTML + GROUP_POLL_HTML);
  queryFirst(document, CHAT_LIST_SELECTORS.grid)!.insertAdjacentHTML('beforeend',
    chatRowHtml({ index: 90, title: 'Reação Inventada', time: '10:00', preview: 'Combinado', reaction: { emoji: '👍' } }));
  // A linha da conversa aberta (sessão 4.21).
  document.querySelector('[data-chatlist-index="0"]')!.setAttribute('aria-selected', 'true');
  const chatRows = queryAllFirst(document, CHAT_LIST_SELECTORS.row);
  const msgRows = Array.from(document.querySelectorAll('[role="row"]')).filter((r) => !chatRows.includes(r));
  const out = new Map<string, Element | null>();
  for (const [group, entries] of Object.entries(SELECTOR_GROUPS)) {
    for (const [key, e] of Object.entries(entries as Record<string, SelectorEntry>)) {
      const scope = (SCOPES as Record<string, Record<string, Scope>>)[group]![key]!;
      const roots: ParentNode[] = scope === 'doc' ? [document] : scope === 'chatRow' ? chatRows : msgRows;
      out.set(group + '.' + key, roots.map((r) => queryFirst(r, e)).find((el) => el !== null) ?? null);
    }
  }
  return out;
}

describe('todas as entradas', () => {
  it('cada entrada acha algo na fixture, no escopo certo', () => {
    const missing = [...resolveAll()].filter(([, el]) => el === null).map(([k]) => k);
    expect(missing).toEqual([]);
  });

  it('sem os data-testid, as alternativas continuam achando o mesmo elemento', () => {
    const before = resolveAll();
    document.querySelectorAll('[data-testid]').forEach((el) => el.removeAttribute('data-testid'));
    const after = resolveAll();
    // Só entram as entradas que têm alternativa sem data-testid.
    const resilient = [
      'chatList.grid', 'chatList.row', 'chatList.archivedButton', 'chatList.muted', 'conversation.root', 'conversation.header',
      'conversation.messageRow', 'conversation.messageItem', 'conversation.author', 'composer.footer',
      'composer.input', 'search.input',
    ];
    for (const key of resilient) {
      expect(after.get(key), key).not.toBeNull();
      expect(after.get(key), key).toBe(before.get(key));
    }
    // A alternativa da área de mensagens é o filho data-tab=8 (não o mesmo elemento), mas contém as mesmas linhas.
    expect(after.get('conversation.messages')?.contains(after.get('conversation.messageRow') ?? null)).toBe(true);
  });

  it('alternativas por texto e por data-icon', () => {
    const muted = queryFirst(chatRow('Igor Modelo'), CHAT_LIST_SELECTORS.muted)!;
    muted.removeAttribute('data-testid');
    expect(queryFirst(chatRow('Igor Modelo'), CHAT_LIST_SELECTORS.muted)).toBe(muted);
    muted.setAttribute('aria-label', 'Mute');
    expect(queryFirst(chatRow('Igor Modelo'), CHAT_LIST_SELECTORS.muted)).toBeNull();

    const pinned = queryFirst(chatRow('Bruno Teste'), CHAT_LIST_SELECTORS.pinned)!;
    for (const label of ['Chat fixado', 'Pinned chat']) {
      pinned.setAttribute('aria-label', label);
      expect(queryFirst(chatRow('Bruno Teste'), CHAT_LIST_SELECTORS.pinned), label).toBe(pinned);
    }

    const row = messageRow(M_OUT_FIRST);
    const tail = queryFirst(row, CONVERSATION_SELECTORS.tailOut)!;
    tail.removeAttribute('data-icon');
    expect(queryFirst(row, CONVERSATION_SELECTORS.tailOut)).toBe(tail);
    tail.removeAttribute('data-testid');
    expect(queryFirst(row, CONVERSATION_SELECTORS.tailOut)).toBeNull();
    // sem o status por aria-label, o ícone antigo (data-icon="msg-...") ainda vale
    const status = queryFirst(row, CONVERSATION_SELECTORS.outgoingStatus)!;
    status.removeAttribute('aria-label');
    status.setAttribute('data-icon', 'msg-dblcheck');
    expect(queryFirst(row, CONVERSATION_SELECTORS.outgoingStatus)).toBe(status);
    expect(messageDirection(row)).toBe('out');
  });
});

describe('parseUnreadCount', () => {
  it('pt-BR', () => {
    expect(parseUnreadCount('1 mensagem não lida')).toEqual({ count: 1, markedUnread: false });
    expect(parseUnreadCount('2 mensagens não lidas')).toEqual({ count: 2, markedUnread: false });
    expect(parseUnreadCount('1.234 mensagens não lidas')).toEqual({ count: 1234, markedUnread: false });
    expect(parseUnreadCount('Não lidas')).toEqual({ count: null, markedUnread: true });
    expect(parseUnreadCount('  Não lida ')).toEqual({ count: null, markedUnread: true });
    expect(parseUnreadCount('Marcada como não lida')).toEqual({ count: null, markedUnread: true });
  });

  it('en', () => {
    expect(parseUnreadCount('1 unread message')).toEqual({ count: 1, markedUnread: false });
    expect(parseUnreadCount('3 unread messages')).toEqual({ count: 3, markedUnread: false });
    expect(parseUnreadCount('1,234 unread messages')).toEqual({ count: 1234, markedUnread: false });
    expect(parseUnreadCount('Unread')).toEqual({ count: null, markedUnread: true });
    expect(parseUnreadCount('Marked as unread')).toEqual({ count: null, markedUnread: true });
  });

  it('forma decomposta (NFD), marcas invisíveis e maiúsculas', () => {
    expect(parseUnreadCount('2 mensagens ' + 'não'.normalize('NFD') + ' lidas')).toEqual({ count: 2, markedUnread: false });
    expect(parseUnreadCount('\u{202a}5 MENSAGENS NÃO LIDAS\u{202c}')).toEqual({ count: 5, markedUnread: false });
  });

  it('o que não é emblema de não lidas dá null', () => {
    for (const v of [undefined, null, '', '   ', 'Menção', 'Conversa silenciada', '5', 'mensagens não lidas', 'abc 2 mensagens não lidas']) {
      expect(parseUnreadCount(v), String(v)).toBeNull();
    }
  });
});

describe('parseChatRowIndex e parsePrePlainText', () => {
  const el = (html: string): Element => {
    document.body.innerHTML = html;
    return document.body.firstElementChild!;
  };

  it('parseChatRowIndex: data-chatlist-index, depois list-item-N, senão null', () => {
    expect(parseChatRowIndex(el('<div data-testid="list-item-4"><div data-chatlist-index="17"></div></div>'))).toBe(17);
    expect(parseChatRowIndex(el('<div data-testid="list-item-4"></div>'))).toBe(4);
    expect(parseChatRowIndex(el('<div data-chatlist-index="0"></div>'))).toBe(0);
    expect(parseChatRowIndex(el('<div data-testid="list-item-x"></div>'))).toBeNull();
    expect(parseChatRowIndex(el('<div data-chatlist-index="a"></div>'))).toBeNull();
    expect(parseChatRowIndex(el('<div></div>'))).toBeNull();
  });

  it('parsePrePlainText: hora, data e autor (que pode ter ":" e espaços)', () => {
    expect(parsePrePlainText('[09:14, 17/12/2026] Ana Exemplo: ')).toEqual({ time: '09:14', date: '17/12/2026', author: 'Ana Exemplo' });
    expect(parsePrePlainText('[9:05, 3/1/2026] Equipe: Plantão: ')).toEqual({ time: '9:05', date: '3/1/2026', author: 'Equipe: Plantão' });
    expect(parsePrePlainText('[9:05 PM, 12/17/2026] John Doe: ')).toEqual({ time: '9:05', date: '12/17/2026', author: 'John Doe' });
    expect(parsePrePlainText('[21:35:10, 17/12/2026] +55 11 90000-0001: ')?.author).toBe('+55 11 90000-0001');
    for (const v of [undefined, null, '', 'Ana: ', '[sem hora] Ana: ', '[09:14, 17/12/2026] sem dois pontos']) {
      expect(parsePrePlainText(v), String(v)).toBeNull();
    }
  });
});

describe('higiene dos seletores', () => {
  const all = (): string[] => [
    ...Object.values(SELECTORS),
    ...Object.values(PROBE_ROOT_SELECTORS),
    PERSONAL_ZONE_SELECTOR,
    ...Object.values(SEARCH_PROBE_CANDIDATES),
    ...[...Object.values(SELECTOR_GROUPS), NEW_CHAT_SELECTORS, NEW_CONTACT_SELECTORS, CONTACT_INFO_SELECTORS, CHAT_MENU_SELECTORS, MESSAGE_MENU_SELECTORS, SEARCH_RESULT_SELECTORS].flatMap((group) =>
      Object.values(group as Record<string, SelectorEntry>).flatMap((e) => [...selectorList(e), ...(e.notInside ? [e.notInside] : [])]),
    ),
  ];

  it('nenhum seletor usa classe ofuscada (x78zum5 e afins)', () => {
    const strings = all();
    expect(strings.length).toBeGreaterThan(80);
    for (const s of strings) expect(s, s).not.toMatch(/\.x[0-9a-z]{4,8}\b/);
    // a regra pega o que deve pegar
    expect('div.x78zum5 > span').toMatch(/\.x[0-9a-z]{4,8}\b/);
  });

  it('nenhum seletor usa classe nenhuma nem ids gerados (_r_q_)', () => {
    for (const s of all()) {
      const outsideQuotes = s.replace(/"[^"]*"/g, '""');
      expect(outsideQuotes, s).not.toMatch(/\.[a-z_]/i);
      expect(s, s).not.toMatch(/#_r_/);
    }
  });

  it('todo seletor é válido para o jsdom e as entradas não repetem seletores', () => {
    for (const s of all()) expect(() => document.querySelector(s), s).not.toThrow();
    for (const group of [...Object.values(SELECTOR_GROUPS), NEW_CHAT_SELECTORS, NEW_CONTACT_SELECTORS, CONTACT_INFO_SELECTORS, CHAT_MENU_SELECTORS, MESSAGE_MENU_SELECTORS, SEARCH_RESULT_SELECTORS]) {
      for (const [key, e] of Object.entries(group as Record<string, SelectorEntry>)) {
        const list = selectorList(e);
        expect(new Set(list).size, key).toBe(list.length);
      }
    }
  });
});

describe('helpers da sessão 1.2', () => {

  it('readVideoDuration e readDocument', () => {
    document.body.innerHTML = '<div id="main"><div data-testid="conversation-panel-messages">' + MEDIA_MESSAGES_HTML + '</div></div>';
    expect(readVideoDuration(messageRow(MEDIA_IDS.video))).toBe('0:15');
    expect(readVideoDuration(messageRow(MEDIA_IDS.image))).toBeNull();
    expect(readDocument(messageRow(MEDIA_IDS.document))).toEqual({ fileName: 'cardapio-natal.pdf', fileType: 'pdf' });
    expect(readDocument(messageRow(MEDIA_IDS.audio))).toBeNull();
  });

  it('parseDateDivider: o texto do separador vira data ISO no fuso local (regras em dates.test.ts)', () => {
    // Sábado, 19/12/2026.
    const now = new Date(2026, 11, 19, 10, 0);
    expect(parseDateDivider('17/12/2026', now)).toBe('2026-12-17');
    expect(parseDateDivider('\u{202a}1/2/2026\u{202c}', now)).toBe('2026-02-01');
    expect(parseDateDivider('HOJE', now)).toBe('2026-12-19');
    expect(parseDateDivider('ONTEM', now)).toBe('2026-12-18');
    expect(parseDateDivider('TERÇA-FEIRA', now)).toBe('2026-12-15');
    for (const t of ['', null, undefined, '17/12', 'SÁBADO']) expect(parseDateDivider(t, now)).toBeNull();
  });

  it('plainText: <br> vira quebra de linha', () => {
    document.body.innerHTML = '<span id="t">a<br>b <img data-plain-text="🙂" alt="x"></span>';
    expect(plainText(document.querySelector('#t')!)).toBe('a\nb 🙂');
  });

  it('separador de data, botão de mensagens antigas e não lidas abaixo, na fixture', () => {
    const c = CONVERSATION_SELECTORS;
    expect(queryAllFirst(document, c.dateDivider).map((d) => d.textContent?.trim())).toEqual(['HOJE']);
    expect(queryFirst(document, c.olderHistoryButton)?.closest('[data-testid="conversation-panel-messages"]')).not.toBeNull();
    expect(parseUnreadCount(queryFirst(document, c.scrollDownUnread)?.getAttribute('aria-label'))).toEqual({ count: 2, markedUnread: false });
    // As bolinhas das linhas da lista não contam como "não lidas abaixo" da conversa aberta.
    expect(queryAllFirst(document, c.scrollDownUnread)).toHaveLength(1);
  });

  it('onde clicar na linha da lista: o miolo da linha', () => {
    expect(queryFirst(chatRow('Bruno Teste'), CHAT_LIST_SELECTORS.rowClickTarget)?.getAttribute('data-testid')).toBe('cell-frame-container');
  });
});

// Menu da conversa (sessão 1.4). Onde cada entrada é procurada: no documento, na linha da lista (com o ponteiro por cima) ou
// dentro do menu aberto. A tabela é tipada: uma entrada nova em CHAT_MENU_SELECTORS sem escopo aqui não compila.
type MenuScope = 'doc' | 'chatRow' | 'menu';
const MENU_SCOPES: Record<keyof typeof CHAT_MENU_SELECTORS, MenuScope> = {
  rowMenuButton: 'chatRow', menu: 'doc', menuItem: 'menu', headerMenuButton: 'doc',
};

describe('menu da conversa (CHAT_MENU_SELECTORS)', () => {
  /** A página com a seta na linha "Bruno Teste" (como depois de passar o ponteiro), o "Mais opções" no cabeçalho e um menu aberto. */
  const load = (): { row: Element; button: Element; menu: Element } => {
    const row = chatRow('Bruno Teste');
    const slot = row.querySelector('[role="gridcell"][aria-colindex="1"] > span:nth-child(3)')!;
    slot.innerHTML = CONTEXT_BUTTON_HTML;
    document.querySelector('#main header > div > div > span')!.insertAdjacentHTML('beforeend', HEADER_MENU_BUTTON_HTML);
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', menuHtml(ROW_MENU_LABELS));
    return { row, button: slot.firstElementChild!, menu: document.querySelector('[role="menu"]')! };
  };
  const resolve = (): Map<string, Element | null> => {
    const row = chatRow('Bruno Teste');
    const menu = queryFirst(document, CHAT_MENU_SELECTORS.menu);
    const out = new Map<string, Element | null>();
    for (const [key, scope] of Object.entries(MENU_SCOPES)) {
      const root: ParentNode | null = scope === 'doc' ? document : scope === 'chatRow' ? row : menu;
      out.set(key, root ? queryFirst(root, CHAT_MENU_SELECTORS[key as keyof typeof CHAT_MENU_SELECTORS]) : null);
    }
    return out;
  };

  it('cada entrada acha o elemento certo na fixture, no escopo certo', () => {
    const { button, menu } = load();
    const found = resolve();
    expect([...found].filter(([, el]) => el === null).map(([k]) => k)).toEqual([]);
    expect(found.get('rowMenuButton')).toBe(button);
    expect(found.get('menu')).toBe(menu);
    expect(found.get('headerMenuButton')?.getAttribute('aria-label')).toBe('Mais opções');
    expect(queryAllFirst(menu, CHAT_MENU_SELECTORS.menuItem).map((i) => i.getAttribute('aria-label'))).toEqual(ROW_MENU_LABELS);
    // O menu fica fora da lista; a seta, dentro da linha; o "Pesquisar" do cabeçalho não é botão de menu.
    expect(document.querySelector('#pane-side')!.contains(menu)).toBe(false);
    expect(queryAllFirst(document, CHAT_MENU_SELECTORS.headerMenuButton)).toHaveLength(1);
  });

  it('sem a seta (ponteiro fora da linha), nenhuma linha tem botão de menu', () => {
    for (const row of queryAllFirst(document, CHAT_LIST_SELECTORS.row)) expect(queryFirst(row, CHAT_MENU_SELECTORS.rowMenuButton)).toBeNull();
  });

  it('alternativas: sem data-testid a seta ainda é achada; sem role=menuitem, os botões do menu', () => {
    const { button, menu } = load();
    button.removeAttribute('data-testid');
    expect(queryFirst(chatRow('Bruno Teste'), CHAT_MENU_SELECTORS.rowMenuButton)).toBe(button);
    menu.querySelectorAll('[role="menuitem"]').forEach((i) => i.removeAttribute('role'));
    expect(queryAllFirst(menu, CHAT_MENU_SELECTORS.menuItem)).toHaveLength(ROW_MENU_LABELS.length);
  });

  it('rótulos: o item que é clicado e o "já não lida" fazem parte dos rótulos conhecidos e não se misturam', () => {
    expect([...MARK_UNREAD_LABELS]).toEqual(['Marcar como não lida', 'Mark as unread']);
    for (const l of [...MARK_UNREAD_LABELS, ...MARK_READ_LABELS]) expect(MENU_ITEM_LABELS.has(l), l).toBe(true);
    for (const l of MARK_UNREAD_LABELS) expect(MARK_READ_LABELS.has(l), l).toBe(false);
    for (const l of ROW_MENU_LABELS) expect(MENU_ITEM_LABELS.has(l), l).toBe(true);
  });
});

// Menu da mensagem e citação pendente (sessão 2.4). Onde cada entrada é procurada: no documento, na linha da mensagem (com o
// ponteiro por cima do balão) ou dentro do menu aberto. A tabela é tipada: uma entrada nova sem escopo aqui não compila.
type MessageMenuScope = 'doc' | 'messageRow' | 'menu';
const MESSAGE_MENU_SCOPES: Record<keyof typeof MESSAGE_MENU_SELECTORS, MessageMenuScope> = {
  menuButton: 'messageRow', quoteStrip: 'doc', quoteCancel: 'doc', menuItem: 'menu',
};

describe('menu da mensagem e citação pendente (MESSAGE_MENU_SELECTORS)', () => {
  /** A página com a seta no balão de M_IN_FIRST (como depois de passar o ponteiro), os dois menus abertos e a citação no footer. */
  const load = (): { row: Element; button: Element; itemMenu: Element; strip: Element } => {
    const row = messageRow(M_IN_FIRST);
    row.querySelector('[data-testid="msg-container"]')!.insertAdjacentHTML('beforeend', MESSAGE_MENU_BUTTON_HTML + REACTION_BUTTON_HTML);
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', REACTION_BAR_HTML + messageMenuHtml(MESSAGE_MENU_LABELS));
    insertQuoteStrip(document, { author: 'Ana Exemplo', text: 'Mandei ontem à noite.' });
    return {
      row,
      button: row.querySelector('[data-testid="icon-down-context"]')!,
      itemMenu: document.querySelector('[data-fake-layer="items"] [role="menu"]')!,
      strip: document.querySelector('footer [data-testid="quoted-message"]')!,
    };
  };

  it('cada entrada acha o elemento certo na fixture, no escopo certo', () => {
    const { row, button, itemMenu, strip } = load();
    const found = new Map<string, Element | null>();
    for (const [key, scope] of Object.entries(MESSAGE_MENU_SCOPES)) {
      const root: ParentNode = scope === 'doc' ? document : scope === 'messageRow' ? row : itemMenu;
      found.set(key, queryFirst(root, MESSAGE_MENU_SELECTORS[key as keyof typeof MESSAGE_MENU_SELECTORS]));
    }
    expect([...found].filter(([, el]) => el === null).map(([k]) => k)).toEqual([]);
    expect(found.get('menuButton')).toBe(button);
    expect(found.get('quoteStrip')).toBe(strip);
    expect(found.get('quoteCancel')?.getAttribute('aria-label')).toBe('Cancelar');
    expect(queryAllFirst(itemMenu, MESSAGE_MENU_SELECTORS.menuItem).map((i) => i.getAttribute('aria-label'))).toEqual(MESSAGE_MENU_LABELS);
    // A citação dos balões (dentro das mensagens) nunca é a citação pendente.
    expect(queryAllFirst(document, MESSAGE_MENU_SELECTORS.quoteStrip)).toEqual([strip]);
  });

  it('sem o ponteiro por cima, nenhum balão tem a seta; sem citação pendente, nada no footer', () => {
    for (const row of messageRows()) expect(queryFirst(row, MESSAGE_MENU_SELECTORS.menuButton)).toBeNull();
    expect(queryFirst(document, MESSAGE_MENU_SELECTORS.quoteStrip)).toBeNull();
    expect(queryFirst(document, MESSAGE_MENU_SELECTORS.quoteCancel)).toBeNull();
    // Os blocos citados dos balões existem, mas fora do footer.
    expect(document.querySelectorAll('[data-testid="quoted-message"]').length).toBeGreaterThan(0);
  });

  it('a barra de reações (um [role=menu] com botões comuns) não tem itens para o menu da mensagem', () => {
    load();
    const bar = document.querySelector('[data-fake-layer="reactions"] [role="menu"]')!;
    expect(queryAllFirst(bar, MESSAGE_MENU_SELECTORS.menuItem)).toEqual([]);
    // (o menu da conversa aceita "button" como alternativa; o da mensagem não)
    expect(queryAllFirst(bar, CHAT_MENU_SELECTORS.menuItem).length).toBeGreaterThan(0);
  });

  it('alternativas: sem data-testid a seta é achada pelo ícone; sem o button, o span do cancelar', () => {
    const { row, button } = load();
    button.removeAttribute('data-testid');
    expect(queryFirst(row, MESSAGE_MENU_SELECTORS.menuButton)?.getAttribute('data-icon')).toBe('down-context');
    const cancel = document.querySelector('footer [data-testid="compose-quoted-message-cancel"]')!;
    cancel.innerHTML = '';
    expect(queryFirst(document, MESSAGE_MENU_SELECTORS.quoteCancel)).toBe(cancel);
  });

  it('rótulos: o único item clicado é "Responder"/"Reply", conhecido, e "Responder em particular" não está nele', () => {
    expect([...REPLY_LABELS]).toEqual(['Responder', 'Reply']);
    for (const l of REPLY_LABELS) expect(MENU_ITEM_LABELS.has(l), l).toBe(true);
    expect(REPLY_LABELS.has('Responder em particular')).toBe(false);
    // Sessão 5.2: o único item que o download_audio clica é "Baixar"/"Download", exato, conhecido e diferente de "Responder".
    expect([...DOWNLOAD_LABELS]).toEqual(['Baixar', 'Download']);
    for (const l of DOWNLOAD_LABELS) {
      expect(MENU_ITEM_LABELS.has(l), l).toBe(true);
      expect(KNOWN_UI_LABELS.has(l), l).toBe(true);
      expect(REPLY_LABELS.has(l), l).toBe(false);
    }
    for (const l of MESSAGE_MENU_LABELS.filter((x) => x !== 'Rótulo Inventado')) expect(MENU_ITEM_LABELS.has(l), l).toBe(true);
  });

  it('a citação pendente é zona pessoal: a sonda não mostra autor nem texto', () => {
    load();
    const json = JSON.stringify(probeDom(document.querySelector('#main footer')!));
    expect(json).not.toContain('Ana Exemplo');
    expect(json).not.toContain('Mandei ontem');
    expect(json).toContain('popup_panel');
  });
});

// Painel "Nova conversa" (sessões 2.1 e 4.2). Onde cada entrada é procurada: no documento, no painel aberto, na lista de
// resultados ou num item dela. A tabela é tipada: uma entrada nova em NEW_CHAT_SELECTORS sem escopo aqui não compila.
// Sessão 4.9: 'picker' (o conteúdo do seletor) e 'looseItem' (a linha solta) são procurados na fixture da sonda de 2026-12-22.
type NewChatScope = 'doc' | 'drawer' | 'list' | 'selfItem' | 'contactItem' | 'headerItem' | 'picker' | 'looseItem';
const NEW_CHAT_SCOPES: Record<keyof typeof NEW_CHAT_SELECTORS, NewChatScope> = {
  button: 'doc', drawer: 'doc', host: 'doc', selfRow: 'drawer', youLabel: 'selfItem', entryName: 'selfItem', back: 'drawer',
  search: 'drawer', contactList: 'drawer', resultItem: 'list', sectionHeader: 'headerItem', resultTitle: 'contactItem', resultClickTarget: 'contactItem',
  resultSubtitle: 'contactItem', pickerContents: 'drawer', looseRow: 'picker', looseHeading: 'picker', looseClickTarget: 'looseItem',
  addContactButton: 'looseItem',
};
const LIVE_SCOPES: ReadonlySet<NewChatScope> = new Set(['picker', 'looseItem']);

describe('painel "Nova conversa" (NEW_CHAT_SELECTORS)', () => {
  const load = () => {
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ query: 'Bru', results: [{ self: 'Fulana Teste' }, { header: 'Contatos' }, { contact: 'Bruno Teste' }] }) });
    const drawer = document.querySelector('[data-testid="new-chat-drawer"]')!;
    const list = drawer.querySelector('[data-testid="contact-list-key"]')!;
    const item = (n: number): Element => list.querySelector('[data-testid="list-item-' + n + '"]')!;
    return { drawer, list, selfItem: item(0), headerItem: item(1), contactItem: item(2) };
  };

  it('cada entrada acha o elemento certo na fixture, no escopo certo', () => {
    const roots = load();
    const found = new Map<string, Element | null>();
    for (const [key, scope] of Object.entries(NEW_CHAT_SCOPES)) {
      if (LIVE_SCOPES.has(scope) || (scope === 'drawer' && key === 'pickerContents')) continue;
      const root: ParentNode = scope === 'doc' ? document : roots[scope as Exclude<NewChatScope, 'doc' | 'picker' | 'looseItem'>];
      found.set(key, queryFirst(root, NEW_CHAT_SELECTORS[key as keyof typeof NEW_CHAT_SELECTORS]));
    }
    expect([...found].filter(([, el]) => el === null).map(([k]) => k)).toEqual([]);
    expect(found.get('search')?.getAttribute('placeholder')).toBe('Pesquisar nome, número ou @nome de usuário');
    expect(queryAllFirst(roots.list, NEW_CHAT_SELECTORS.resultItem)).toHaveLength(3);
    expect(found.get('sectionHeader')?.textContent).toBe('Contatos');
    expect(found.get('resultTitle')?.getAttribute('title')).toBe('Bruno Teste');
    expect(found.get('resultClickTarget')?.getAttribute('data-testid')).toBe('cell-frame-container');
    expect(found.get('resultClickTarget')?.parentElement?.parentElement).toBe(roots.contactItem);
    // A linha de baixo (sessão 4.3) não é o título.
    expect(found.get('resultSubtitle')?.getAttribute('title')).toBe('Recado inventado');
    expect(queryFirst(roots.headerItem, NEW_CHAT_SELECTORS.resultSubtitle)).toBeNull();
    // O cabeçalho não tem linha; a linha de contato não tem cabeçalho nem rótulo "(você)".
    expect(queryFirst(roots.headerItem, NEW_CHAT_SELECTORS.resultTitle)).toBeNull();
    expect(queryFirst(roots.contactItem, NEW_CHAT_SELECTORS.sectionHeader)).toBeNull();
    expect(queryFirst(roots.contactItem, NEW_CHAT_SELECTORS.youLabel)).toBeNull();
  });

  it('sessão 4.9: as entradas do bloco solto na fixture da sonda de 2026-12-22 (número digitado), no escopo certo', () => {
    document.body.innerHTML = newChatPageHtml({ drawer: liveDrawerHtml({ query: '+447700900123', results: LIVE_SCENARIOS.profile }) });
    const drawer = document.querySelector('[data-testid="new-chat-drawer"]')!;
    const picker = queryFirst(drawer, NEW_CHAT_SELECTORS.pickerContents)!;
    expect(picker.getAttribute('data-testid')).toBe('new_chat_contact_picker_contents');
    const rows = queryAllFirst(picker, NEW_CHAT_SELECTORS.looseRow);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.getAttribute('data-tab')).toBe('4');
    // O h2 do título do painel (no header) não é cabeçalho solto; o do bloco solto é.
    expect(queryAllFirst(picker, NEW_CHAT_SELECTORS.looseHeading).map((h) => h.textContent)).toEqual(['Não está na sua lista de contatos']);
    expect(queryFirst(row, NEW_CHAT_SELECTORS.looseClickTarget)?.getAttribute('aria-colindex')).toBe('2');
    expect(queryFirst(row, NEW_CHAT_SELECTORS.addContactButton)?.getAttribute('aria-label')).toBe('Adicionar aos contatos');
    expect(queryFirst(row, NEW_CHAT_SELECTORS.resultTitle)?.getAttribute('title')).toBe('+44 7700 900123');
    expect(queryFirst(row, NEW_CHAT_SELECTORS.resultSubtitle)?.getAttribute('title')).toBe('+44 7700 900123');
    expect(queryFirst(drawer, NEW_CHAT_SELECTORS.back)).not.toBeNull();
    expect(queryFirst(drawer, NEW_CHAT_SELECTORS.contactList)).toBeNull();
    // Uma linha de contato (list-item) e as células fixas do painel nunca são linhas soltas.
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ query: 'Bru', results: [{ header: 'Contatos' }, { contact: 'Bruno Teste' }], shape: '2026-12-20' }) });
    const picker2 = document.querySelector('[data-testid="new_chat_contact_picker_contents"]')!;
    expect(queryAllFirst(picker2, NEW_CHAT_SELECTORS.looseRow)).toEqual([]);
    const cell = document.createElement('div');
    cell.setAttribute('data-testid', 'new-chat-drawer-new-contact-cell');
    cell.innerHTML = '<div data-testid="cell-frame-container"><h2>Novo contato</h2></div>';
    picker2.appendChild(cell);
    expect(queryAllFirst(picker2, NEW_CHAT_SELECTORS.looseRow)).toEqual([]);
    expect(queryAllFirst(picker2, NEW_CHAT_SELECTORS.looseHeading)).toEqual([]);
  });

  it('a pesquisa do painel nunca é a da lista de conversas, e a da lista continua a mesma com o painel aberto', () => {
    const { drawer } = load();
    const panelSearch = queryFirst(drawer, NEW_CHAT_SELECTORS.search)!;
    const listSearch = queryFirst(document, SEARCH_SELECTORS.input)!;
    expect(panelSearch).not.toBe(listSearch);
    expect(listSearch.closest('#side')).not.toBeNull();
    expect(panelSearch.closest('[data-testid="new-chat-drawer"]')).toBe(drawer);
  });

  it('alternativas: sem os data-testid dos itens e da pesquisa, o role=listitem e o placeholder; o título não cai no subtítulo', () => {
    const { drawer, list, contactItem } = load();
    list.querySelectorAll('[data-testid^="list-item-"]').forEach((el) => el.removeAttribute('data-testid'));
    expect(queryAllFirst(list, NEW_CHAT_SELECTORS.resultItem)).toHaveLength(3);
    drawer.querySelector('[data-testid="chat-list-search-container"]')!.removeAttribute('data-testid');
    expect(queryFirst(drawer, NEW_CHAT_SELECTORS.search)?.getAttribute('data-tab')).toBe('3');
    contactItem.querySelector('[data-testid="cell-frame-title"] span[title]')!.removeAttribute('title');
    expect(queryFirst(contactItem, NEW_CHAT_SELECTORS.resultTitle)?.textContent).toBe('Bruno Teste');
  });
});
