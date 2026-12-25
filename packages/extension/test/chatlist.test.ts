// @vitest-environment jsdom
import { LIST_CHATS_PREVIEW_MAX } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanText, isUnread, readChatRow, readChatTotal, readVisibleChats } from '../src/chatlist';
import { CHAT_LIST_ROW_COUNT, CHAT_ROWS, WHATSAPP_APP_HTML, chatRow } from './fixtures/whatsapp-2026-12';

beforeEach(() => {
  document.body.innerHTML = WHATSAPP_APP_HTML;
});

const rowEl = (html: string): Element => {
  document.body.innerHTML = '<div data-testid="chat-list"><div role="grid">' + html + '</div></div>';
  return document.querySelector('[role="row"]')!;
};

describe('readVisibleChats (fixture)', () => {
  it('lê todas as linhas montadas, na ordem, com nome, hora e prévia', () => {
    const rows = readVisibleChats(document);
    expect(rows.map((r) => r.index)).toEqual(CHAT_ROWS.map((r) => r.index));
    expect(rows.map((r) => r.item.name)).toEqual(CHAT_ROWS.map((r) => r.title));
    expect(rows.map((r) => r.item.time)).toEqual(CHAT_ROWS.map((r) => r.time));
    expect(rows[0]!.item).toEqual({ name: 'Ana Exemplo', index: 0, time: '10:42', preview: 'Oi, tudo certo por aí?', pinned: true });
  });

  it('não lidas: contagem, marcada sem contagem, e nada nas lidas', () => {
    const byName = Object.fromEntries(readVisibleChats(document).map((r) => [r.item.name, r.item]));
    expect(byName['Carla Modelo']).toMatchObject({ unread: 2 });
    expect(byName['Carla Modelo']!.markedUnread).toBeUndefined();
    expect(byName['Diego Fictício']).toMatchObject({ markedUnread: true });
    expect(byName['Diego Fictício']!.unread).toBeUndefined();
    expect(byName['Equipe Inventada']).toMatchObject({ unread: 12, mention: true });
    expect(byName['Igor Modelo']).toMatchObject({ unread: 3, muted: true });
    expect(byName['Ana Exemplo']!.unread).toBeUndefined();
    expect(byName['Bruno Teste']!.markedUnread).toBeUndefined();
    expect(Object.values(byName).filter(isUnread).map((i) => i.name)).toEqual([
      'Carla Modelo', 'Diego Fictício', 'Equipe Inventada', 'Helena Fictícia', 'Igor Modelo',
    ]);
  });

  it('grupo: remetente separado da prévia; mídia marcada; silenciada', () => {
    const byName = Object.fromEntries(readVisibleChats(document).map((r) => [r.item.name, r.item]));
    expect(byName['Equipe Inventada']).toMatchObject({ sender: 'Elisa Modelo', preview: 'Reunião adiada para sexta' });
    expect(byName['Família Exemplo']).toEqual({ name: 'Família Exemplo', index: 5, time: 'segunda', preview: 'Bom domingo a todos', sender: 'Gil Teste', muted: true });
    expect(byName['Helena Fictícia']).toMatchObject({ preview: 'Foto', media: true, unread: 1 });
    expect(byName['Bruno Teste']!.media).toBeUndefined();
  });

  it('JSON enxuto: só chaves que valem', () => {
    for (const { item } of readVisibleChats(document)) {
      for (const [k, v] of Object.entries(item)) {
        expect(v, k).not.toBe(false);
        expect(v, k).not.toBeUndefined();
      }
    }
  });

  it('prévia sem os caracteres invisíveis de direção (U+202A / U+202C)', () => {
    for (const { item } of readVisibleChats(document)) expect(item.preview).not.toMatch(/\p{Cf}/u);
  });

  it('total vem do aria-rowcount', () => {
    expect(readChatTotal(document)).toBe(CHAT_LIST_ROW_COUNT);
    document.body.innerHTML = '';
    expect(readChatTotal(document)).toBeNull();
    expect(readVisibleChats(document)).toEqual([]);
  });
});

describe('prévia que não é uma mensagem (sessão 4.18, formas vistas ao vivo em 2026-12-25)', () => {
  const read = (r: Parameters<typeof chatRow>[0]) => readChatRow(rowEl(chatRow(r)))!.item;
  const base = { index: 0, title: 'Ana Exemplo', time: '10:00' };

  it('reação: a prévia é o texto que a tela mostra, com quem reagiu nos grupos, e não só a mensagem que a recebeu', () => {
    expect(read({ ...base, preview: 'manda no 11 90000-1234', reaction: { emoji: '👍' } }))
      .toEqual({ name: 'Ana Exemplo', index: 0, time: '10:00', preview: 'Reagiu com 👍 a: "manda no 11 90000-1234"' });
    expect(read({ ...base, preview: 'Combinado', reaction: { emoji: '❤️', by: 'Carla Inventada' } }).preview).toBe('Carla Inventada reagiu com ❤️ a: "Combinado"');
    expect(read({ ...base, preview: '', media: 'Foto', reaction: { emoji: '😂' } })).toMatchObject({ preview: 'Reagiu com 😂 a: "Foto"', media: true });
  });

  it('uma mensagem que fala de reação, ou de alguém com esse nome, continua como veio', () => {
    expect(read({ ...base, preview: 'Reagiu com 👍 a: “nada”' }).preview).toBe('Reagiu com 👍 a: “nada”');
    expect(read({ ...base, preview: 'Oi', sender: 'Reagiu Inventado' })).toMatchObject({ preview: 'Oi', sender: 'Reagiu Inventado' });
  });

  it('rascunho na caixa: a prévia sai vazia, e o texto dele nunca é lido', () => {
    const item = read({ ...base, preview: '', draft: 'segredo inventado' });
    expect(item).toEqual({ name: 'Ana Exemplo', index: 0, time: '10:00', preview: '' });
  });
});

describe('fromMe (tique de status na prévia)', () => {
  it('só a conversa cuja última mensagem é minha vem com fromMe', () => {
    const byName = Object.fromEntries(readVisibleChats(document).map((r) => [r.item.name, r.item]));
    expect(byName['Bruno Teste']).toEqual({ name: 'Bruno Teste', index: 1, time: '09:15', preview: 'Combinado então', pinned: true, fromMe: true });
    const mine = Object.values(byName).filter((i) => i.fromMe).map((i) => i.name);
    expect(mine).toEqual(['Bruno Teste']);
  });

  it('mídia (chat-msg-symbol) e remetente de grupo não são confundidos com o tique', () => {
    const media = readChatRow(rowEl(chatRow({ index: 0, title: 'Foto Teste', time: '10:00', preview: 'Foto', media: 'Foto' })))!.item;
    expect(media).toMatchObject({ media: true });
    expect(media.fromMe).toBeUndefined();
    const group = readChatRow(rowEl(chatRow({ index: 0, title: 'Grupo Teste', time: '10:00', preview: 'Oi', sender: 'Ana Exemplo' })))!.item;
    expect(group.sender).toBe('Ana Exemplo');
    expect(group.fromMe).toBeUndefined();
  });

  it('minha mensagem em grupo, minha foto e minha mensagem não lida: fromMe junto com as outras marcas', () => {
    const g = readChatRow(rowEl(chatRow({ index: 0, title: 'Grupo Teste', time: '10:00', preview: 'Fechado', sender: 'Você', sentByMe: true })))!.item;
    expect(g).toMatchObject({ sender: 'Você', fromMe: true });
    const photo = readChatRow(rowEl(chatRow({ index: 0, title: 'Foto Teste', time: '10:00', preview: 'Foto', media: 'Foto', sentByMe: true })))!.item;
    expect(photo).toMatchObject({ media: true, fromMe: true });
    const unread = readChatRow(rowEl(chatRow({ index: 0, title: 'Marcada', time: '10:00', preview: 'Ok', sentByMe: true, unreadLabel: 'Não lidas' })))!.item;
    expect(unread).toMatchObject({ markedUnread: true, fromMe: true });
  });

  it('o rótulo antigo (data-icon msg-check) também vale', () => {
    const el = rowEl(chatRow({ index: 0, title: 'Antigo', time: '10:00', preview: 'Ok' }));
    el.querySelector('[data-testid="last-msg-status"]')!.insertAdjacentHTML('afterbegin', '<span data-icon="msg-dblcheck"></span>');
    expect(readChatRow(el)!.item.fromMe).toBe(true);
  });
});

describe('readChatRow (casos de borda)', () => {
  it('prévia sem title: cai para o texto do span, com emojis', () => {
    const row = rowEl(chatRow({ index: 0, title: 'Ana', time: '10:00', preview: 'x' }));
    const preview = row.querySelector('[data-testid="last-msg-status"]')!;
    preview.removeAttribute('title');
    preview.querySelector(':scope > span[dir]')!.innerHTML = 'oi <img data-plain-text="😀" alt="😀"> tudo';
    expect(readChatRow(row)!.item.preview).toBe('oi 😀 tudo');
  });

  it('prévia longa é cortada com reticências', () => {
    const long = 'x'.repeat(LIST_CHATS_PREVIEW_MAX + 50);
    const { item } = readChatRow(rowEl(chatRow({ index: 0, title: 'Ana', time: '10:00', preview: long })))!;
    expect(item.preview.length).toBe(LIST_CHATS_PREVIEW_MAX);
    expect(item.preview.endsWith('…')).toBe(true);
  });

  it('sem data-chatlist-index nem list-item-N, o item sai sem index', () => {
    const row = rowEl(chatRow({ index: 2, title: 'Ana', time: '10:00', preview: 'x' }));
    row.removeAttribute('data-testid');
    row.querySelector('[data-chatlist-index]')!.removeAttribute('data-chatlist-index');
    const read = readChatRow(row)!;
    expect(read.index).toBeNull();
    expect('index' in read.item).toBe(false);
  });

  it('linha sem nome (ainda vazia) é ignorada', () => {
    expect(readChatRow(rowEl('<div role="row" data-testid="list-item-0"></div>'))).toBeNull();
  });

  it('linha sem prévia (ex.: "digitando...") devolve prévia vazia, sem quebrar', () => {
    const row = rowEl(chatRow({ index: 3, title: 'Ana', time: '10:00', preview: 'x' }));
    row.querySelector('[data-testid="cell-frame-secondary"]')!.remove();
    expect(readChatRow(row)).toEqual({ index: 3, item: { name: 'Ana', index: 3, time: '10:00', preview: '' } });
  });

  it('o rótulo invisível de não lidas antes do nome não entra no nome', () => {
    const row = rowEl(chatRow({ index: 0, title: 'Carla', time: 'ontem', preview: 'x', unreadLabel: '2 mensagens não lidas', unreadText: '2' }));
    expect(readChatRow(row)!.item.name).toBe('Carla');
  });

  it('cleanText junta espaços e tira invisíveis', () => {
    expect(cleanText('\u{202a}  a \n b\u{202c} ')).toBe('a b');
  });
});
