// @vitest-environment jsdom
import { MESSAGE_TEXT_MAX } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { collectMessages, domMessagesView, finalizeMessages, readMessageRow, readMountedMessages, readNoticeKeys, readUnreadBelow } from '../src/messages';
import type { RawMessage } from '../src/messages';
import { CONVERSATION_SELECTORS, queryAllFirst, queryFirst } from '../src/selectors';
import { G, GROUP_APP_HTML } from './fixtures/conversation-2026-12';
import { MESSAGES, WHATSAPP_APP_HTML, pttBody, rawMessageRow } from './fixtures/whatsapp-2026-12';

/** "Agora" das leituras de fixture: o dia seguinte ao das mensagens da fixture de grupo (o "ONTEM" dela é 17/12/2026). */
const NOW = new Date(2026, 11, 18, 12, 0, 0);

const rowById = (id: string): Element => {
  const row = queryAllFirst(document, CONVERSATION_SELECTORS.messageRow)
    .find((r) => queryFirst(r, CONVERSATION_SELECTORS.messageItem)?.getAttribute('data-id') === id);
  if (!row) throw new Error('sem linha ' + id);
  return row;
};

describe('conversa 1 a 1 (fixture principal)', () => {
  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
  });

  it('lê as mensagens montadas, na ordem, pulando as virtualizadas', () => {
    const raw = readMountedMessages(document);
    expect(raw.filter((r) => !r.mounted)).toHaveLength(2);
    const msgs = finalizeMessages(raw);
    expect(msgs.map((m) => m.id)).toEqual(MESSAGES.map((m) => m.id));
    expect(msgs[0]).toEqual({ id: MESSAGES[0]!.id, fromMe: false, author: 'Ana Exemplo', time: '09:14', date: '2026-12-17', text: 'Oi! Você viu o recado?' });
    expect(msgs[2]).toEqual({ id: MESSAGES[2]!.id, fromMe: true, time: '09:20', date: '2026-12-17', text: 'Vi sim, obrigado!' });
  });

  it('citações: de outra pessoa (com autor) e minha (fromMe)', () => {
    const msgs = finalizeMessages(readMountedMessages(document, NOW));
    expect(msgs[3]!.quoted).toEqual({ author: 'Ana Exemplo', text: 'Mandei ontem à noite.' });
    expect(msgs[3]!.text).toBe('Pode ser na quinta?');
    expect(msgs[4]!.quoted).toEqual({ fromMe: true, text: 'Pode ser na quinta?' });
    expect(msgs[4]!.text).toBe('Quinta está ótimo.');
  });

  it('o separador de data ("HOJE") antes da primeira linha é visto e vira a data do dia da leitura', () => {
    const raw = readMountedMessages(document, new Date(2026, 11, 17, 9, 30));
    expect(raw[0]).toMatchObject({ dividerBefore: true, dividerDate: '2026-12-17', mounted: false });
    expect(raw.slice(1).every((r) => !r.dividerBefore)).toBe(true);
  });

  it('botão de rolar até o fim: contagem de não lidas', () => {
    expect(readUnreadBelow(document)).toBe(2);
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')!.remove();
    expect(readUnreadBelow(document)).toBeNull();
  });
});

describe('conversa de grupo (fixture de mídia)', () => {
  beforeEach(() => {
    document.body.innerHTML = GROUP_APP_HTML;
  });
  const byId = () => Object.fromEntries(finalizeMessages(readMountedMessages(document, NOW)).map((m) => [m.id, m]));

  it('ordem da tela; virtualizada fica de fora', () => {
    const ids = finalizeMessages(readMountedMessages(document, NOW)).map((m) => m.id);
    expect(ids).toEqual([G.hello, G.ask, G.photo, G.reply, G.album, G.like, G.voice, G.edited, G.poll, G.doc, G.fwd, G.video, G.sticker, G.deleted]);
  });

  it('autor: do balão na primeira da sequência, herdado nas seguintes (também na mídia sem data-pre-plain-text)', () => {
    const m = byId();
    expect(m[G.hello]).toMatchObject({ fromMe: false, author: 'Rita Inventada', text: 'Bom dia, grupo!' });
    expect(m[G.ask]).toMatchObject({ author: 'Rita Inventada' });
    expect(m[G.photo]).toMatchObject({ author: 'Rita Inventada', time: '09:02', media: { kind: 'image' } });
    expect(m[G.reply]!.author).toBeUndefined();
    // Quem não é contato: nome de perfil no balão; a seguinte (com o telefone no data-pre-plain-text) herda o nome.
    expect(m[G.album]).toMatchObject({ author: 'Zeca Perfil' });
    expect(m[G.like]).toMatchObject({ author: 'Zeca Perfil', text: 'Gostaram?' });
    expect(m[G.poll]).toMatchObject({ author: 'Rita Inventada' });
    expect(m[G.doc]).toMatchObject({ author: 'Rita Inventada' });
  });

  it('data: do data-pre-plain-text; mídia sem data herda a da vizinha do mesmo dia, sem cruzar separador', () => {
    const m = byId();
    expect(m[G.hello]!.date).toBe('2026-12-15');
    expect(m[G.photo]!.date).toBe('2026-12-15');
    // O álbum vem logo depois do separador "ONTEM" (17/12 para a leitura de 18/12): a data vem do separador, não da anterior.
    expect(m[G.album]!.date).toBe('2026-12-17');
    expect(m[G.voice]!.date).toBe('2026-12-17');
    expect(m[G.sticker]!.date).toBe('2026-12-17');
  });

  it('dia da semana no separador: a mídia sem data-pre-plain-text logo depois dele fica com a data certa', () => {
    const divider = queryAllFirst(document, CONVERSATION_SELECTORS.dateDivider).find((d) => d.textContent?.trim() === 'ONTEM')!;
    divider.querySelector('span')!.textContent = 'QUINTA-FEIRA';
    // Sábado, 19/12/2026: a quinta-feira da última semana é 17/12.
    const m = Object.fromEntries(finalizeMessages(readMountedMessages(document, new Date(2026, 11, 19, 8, 0))).map((x) => [x.id, x]));
    expect(m[G.album]!.date).toBe('2026-12-17');
    expect(m[G.photo]!.date).toBe('2026-12-15');
    // Texto que não é data: o separador só separa os dias (o álbum fica com a data da seguinte, do mesmo dia).
    divider.querySelector('span')!.textContent = 'ALGUM DIA';
    const n = Object.fromEntries(finalizeMessages(readMountedMessages(document, NOW)).map((x) => [x.id, x]));
    expect(n[G.album]!.date).toBe('2026-12-17');
  });

  it('o data-pre-plain-text vence o separador; num separador relativo, o da vizinha do mesmo dia vence o relógio', () => {
    // Página aberta de um dia para o outro (leitura em 25/12, separador ainda "ONTEM"): pelo relógio seria 24/12, mas a vizinha
    // do mesmo bloco diz 17/12, e o álbum (sem data-pre-plain-text) fica com ela.
    const m = Object.fromEntries(finalizeMessages(readMountedMessages(document, new Date(2026, 11, 25, 8, 0))).map((x) => [x.id, x]));
    expect(m[G.like]!.date).toBe('2026-12-17');
    expect(m[G.album]!.date).toBe('2026-12-17');
    expect(m[G.voice]!.date).toBe('2026-12-17');
  });

  it('"HOJE" logo depois da meia-noite: a data vem da vizinha do mesmo dia, não do relógio', () => {
    const divider = queryAllFirst(document, CONVERSATION_SELECTORS.dateDivider).find((d) => d.textContent?.trim() === 'ONTEM')!;
    divider.querySelector('span')!.textContent = 'HOJE';
    // 18/12 às 00:00:30: o separador ainda diz "HOJE" (desenhado em 17/12); pelo relógio daria 18/12.
    const raw = readMountedMessages(document, new Date(2026, 11, 18, 0, 0, 30));
    expect(raw.find((r) => r.id === G.album)).toMatchObject({ dividerBefore: true, dividerDate: '2026-12-18', dividerRelative: true });
    const m = Object.fromEntries(finalizeMessages(raw).map((x) => [x.id, x]));
    expect(m[G.album]!.date).toBe('2026-12-17');
    // O separador numérico não é relativo.
    expect(raw.find((r) => r.id === G.hello)!.dividerRelative).toBeUndefined();
  });

  it('separador com data DD/MM/AAAA vale como data', () => {
    const raw = readMountedMessages(document, NOW);
    expect(raw[0]).toMatchObject({ id: G.hello, dividerBefore: true, dividerDate: '2026-12-15' });
    const noDates: RawMessage[] = raw.map((r) => ({ ...r, date: r.id === G.hello ? null : r.date }));
    expect(finalizeMessages(noDates)[0]!.date).toBe('2026-12-15');
  });

  it('mídia como marcador: álbum, áudio, enquete, documento, vídeo, figurinha', () => {
    const m = byId();
    expect(m[G.album]).toMatchObject({ media: { kind: 'album', count: 3 }, text: 'Fotos do passeio', truncated: true });
    expect(m[G.voice]).toEqual({ id: G.voice, fromMe: true, time: '10:05', date: '2026-12-17', media: { kind: 'audio', duration: '0:12' } });
    expect(m[G.poll]!.media).toEqual({
      kind: 'poll', poll: { question: 'Qual sabor de pizza?', options: [{ text: 'Calabresa', votes: 2, mine: true }, { text: 'Marguerita', votes: 0 }] },
    });
    expect(m[G.poll]!.text).toBeUndefined();
    expect(m[G.doc]!.media).toEqual({ kind: 'document', fileName: 'relatorio-inventado.pdf', fileType: 'pdf' });
    expect(m[G.video]).toMatchObject({ fromMe: true, media: { kind: 'video', duration: '0:15' } });
    expect(m[G.sticker]).toMatchObject({ fromMe: false, author: 'Rita Inventada', media: { kind: 'sticker' } });
  });

  it('editada, encaminhada, citação de mídia minha, emoji e quebra de linha', () => {
    const m = byId();
    expect(m[G.edited]).toMatchObject({ edited: true, time: '10:06', quoted: { fromMe: true, text: '0:12', media: true }, text: 'Ouçam o áudio' });
    expect(m[G.fwd]).toMatchObject({ forwarded: true, text: 'Olha isso 🍕\nsegunda linha' });
    expect(m[G.reply]).toMatchObject({ fromMe: true, quoted: { author: 'Rita Inventada', text: 'Alguém viu o recado?' }, text: 'Vi sim' });
  });

  it('balão sem texto nem mídia (apagada): marcado, sem quebrar; depois de uma linha não desenhada, sem autor herdado', () => {
    expect(byId()[G.deleted]).toEqual({ id: G.deleted, fromMe: false, time: '10:32', date: '2026-12-17', unsupported: true });
  });

  it('texto longo é cortado no limite, com truncated', () => {
    const span = rowById(G.hello).querySelector('[data-testid="selectable-text"] > span')!;
    span.textContent = 'x'.repeat(MESSAGE_TEXT_MAX + 100);
    const r = readMessageRow(rowById(G.hello))!;
    expect(r.text!.length).toBe(MESSAGE_TEXT_MAX);
    expect(r.text!.endsWith('…')).toBe(true);
    expect(r.truncated).toBe(true);
  });

  it('JSON enxuto: nenhuma chave false, vazia ou undefined', () => {
    for (const m of finalizeMessages(readMountedMessages(document, NOW))) {
      for (const [k, v] of Object.entries(m)) {
        if (k !== 'fromMe') expect(v, k).not.toBe(false);
        expect(v, k).not.toBeUndefined();
        expect(v, k).not.toBe('');
      }
    }
  });

  it('linha sem data-id não é mensagem; linha virtualizada marca o lugar sem conteúdo', () => {
    document.body.innerHTML = '<div role="row"><div>nada</div></div>';
    expect(readMessageRow(document.querySelector('[role="row"]')!)).toBeNull();
    document.body.innerHTML = GROUP_APP_HTML;
    expect(readMessageRow(rowById(G.virtual))).toMatchObject({ id: G.virtual, mounted: false, text: null });
  });
});

describe('finalizeMessages (sequências)', () => {
  const raw = (o: Partial<RawMessage> & { id: string }): RawMessage => ({
    mounted: true, dir: 'in', firstOfSeq: false, bubbleAuthor: null, preAuthor: null, time: '10:00', date: null, text: 't',
    truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null, ...o,
  });

  it('uma enviada no meio quebra a sequência: a recebida seguinte não herda o autor anterior', () => {
    const out = finalizeMessages([
      raw({ id: 'a', firstOfSeq: true, bubbleAuthor: 'Rita' }),
      raw({ id: 'b', dir: 'out', firstOfSeq: true }),
      raw({ id: 'c' }),
    ]);
    expect(out.map((m) => m.author)).toEqual(['Rita', undefined, undefined]);
  });

  it('data-pre-plain-text de outra pessoa no meio: troca o autor', () => {
    const out = finalizeMessages([
      raw({ id: 'a', firstOfSeq: true, bubbleAuthor: 'Rita', preAuthor: 'Rita' }),
      raw({ id: 'b', preAuthor: 'Beto' }),
      raw({ id: 'c' }),
    ]);
    expect(out.map((m) => m.author)).toEqual(['Rita', 'Beto', 'Beto']);
  });

  it('linha não desenhada com separador: o separador passa para a próxima (a data não atravessa)', () => {
    const out = finalizeMessages([
      raw({ id: 'a', date: '2026-12-15' }),
      raw({ id: 'v', mounted: false, dir: 'unknown', text: null, dividerBefore: true }),
      raw({ id: 'm', text: null, media: { kind: 'image' } }),
    ]);
    expect(out.map((x) => x.id)).toEqual(['a', 'm']);
    expect(out[1]!.date).toBeUndefined();
  });

  it('separador numérico numa linha não desenhada vale como data da próxima', () => {
    const out = finalizeMessages([
      raw({ id: 'a', date: '2026-12-15' }),
      raw({ id: 'v', mounted: false, dir: 'unknown', text: null, dividerBefore: true, dividerDate: '2026-12-16' }),
      raw({ id: 'm', text: null, media: { kind: 'image' } }),
    ]);
    expect(out[1]!.date).toBe('2026-12-16');
  });

  it('a data do separador vale para as seguintes até o próximo separador; a da própria mensagem vence', () => {
    const out = finalizeMessages([
      raw({ id: 'a', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: '2026-12-16' }),
      raw({ id: 'b', text: null, media: { kind: 'audio' } }),
      raw({ id: 'c', date: '2026-12-16' }),
      raw({ id: 'd', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: '2026-12-18' }),
      raw({ id: 'e', date: '2026-12-18' }),
      // Separador que não virou data: não herda a de antes; só a da seguinte do mesmo dia.
      raw({ id: 'f', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: null }),
      raw({ id: 'g', text: null, media: { kind: 'image' } }),
    ]);
    expect(out.map((m) => m.date)).toEqual(['2026-12-16', '2026-12-16', '2026-12-16', '2026-12-18', '2026-12-18', undefined, undefined]);
  });

  it('separador relativo: a primeira data do mesmo bloco vence a do relógio; sem ela (ou depois de uma lacuna), vale a calculada', () => {
    const out = finalizeMessages([
      // "ONTEM" calculado como 18/12, mas a vizinha do mesmo bloco diz 17/12.
      raw({ id: 'a', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: '2026-12-18', dividerRelative: true }),
      raw({ id: 'b', text: null, media: { kind: 'audio' } }),
      raw({ id: 'c', date: '2026-12-17' }),
      // Bloco sem nenhuma data própria: fica a calculada (e não a do bloco seguinte).
      raw({ id: 'd', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: '2026-12-19', dividerRelative: true }),
      // Separador relativo numa linha não desenhada: passa para a próxima, que acha a data no bloco.
      raw({ id: 'v', mounted: false, dir: 'unknown', text: null, dividerBefore: true, dividerDate: '2026-12-20', dividerRelative: true }),
      raw({ id: 'e', text: null, media: { kind: 'image' } }),
      raw({ id: 'f', date: '2026-12-19' }),
      // Uma linha nunca desenhada pode esconder outro separador: a data depois dela não vale para o bloco.
      raw({ id: 'g', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: '2026-12-21', dividerRelative: true }),
      raw({ id: 'w', mounted: false, dir: 'unknown', text: null }),
      raw({ id: 'h', date: '2026-12-22' }),
      // Separador numérico: a data dele vale, mesmo com uma vizinha diferente (o próprio data-pre-plain-text sempre vence).
      raw({ id: 'i', text: null, media: { kind: 'image' }, dividerBefore: true, dividerDate: '2026-12-23' }),
      raw({ id: 'j', date: '2026-12-24' }),
    ]);
    expect(out.map((m) => [m.id, m.date])).toEqual([
      ['a', '2026-12-17'], ['b', '2026-12-17'], ['c', '2026-12-17'], ['d', '2026-12-19'], ['e', '2026-12-19'], ['f', '2026-12-19'],
      ['g', '2026-12-21'], ['h', '2026-12-22'], ['i', '2026-12-23'], ['j', '2026-12-24'],
    ]);
  });

  it('linha não desenhada no meio quebra a sequência: a mídia seguinte não herda o autor', () => {
    const out = finalizeMessages([
      raw({ id: 'a', firstOfSeq: true, bubbleAuthor: 'Rita' }),
      raw({ id: 'v', mounted: false, dir: 'unknown', text: null }),
      raw({ id: 'm', text: null, media: { kind: 'image' } }),
    ]);
    expect(out.map((x) => x.author)).toEqual(['Rita', undefined]);
  });

  it('direção desconhecida: sem fromMe', () => {
    expect(finalizeMessages([raw({ id: 'a', dir: 'unknown' })])[0]!.fromMe).toBeUndefined();
  });
});

describe('autor inferido numa conversa individual (sessão 5.2)', () => {
  const raw = (o: Partial<RawMessage> & { id: string }): RawMessage => ({
    mounted: true, dir: 'in', firstOfSeq: false, bubbleAuthor: null, preAuthor: null, time: '10:00', date: null, text: null,
    truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null, ...o,
  });
  const voice = (id: string, o: Partial<RawMessage> = {}): RawMessage => raw({ id, firstOfSeq: true, media: { kind: 'audio', duration: '0:12' }, ...o });
  const text = (id: string, author: string, o: Partial<RawMessage> = {}): RawMessage => raw({ id, firstOfSeq: true, preAuthor: author, text: 'Oi', ...o });

  it('1 a 1 com texto e voz: a voz sem autor fica com o único autor das recebidas, marcada authorInferred', () => {
    const out = finalizeMessages([
      voice('v1'),
      raw({ id: 'o1', dir: 'out', firstOfSeq: true, preAuthor: 'Eu Inventado', text: 'Tudo bem?' }),
      text('t1', 'Lia Inventada'),
      voice('v2'),
      raw({ id: 'o2', dir: 'out', firstOfSeq: true, media: { kind: 'audio' } }),
    ]);
    const byId = Object.fromEntries(out.map((m) => [m.id, m]));
    expect(byId.v1).toMatchObject({ author: 'Lia Inventada', authorInferred: true, media: { kind: 'audio' } });
    expect(byId.v2).toMatchObject({ author: 'Lia Inventada', authorInferred: true });
    // A do próprio data-pre-plain-text não é inferida; as minhas nunca ganham autor.
    expect(byId.t1).toEqual(expect.objectContaining({ author: 'Lia Inventada' }));
    expect(byId.t1!.authorInferred).toBeUndefined();
    expect(byId.o1!.author).toBeUndefined();
    expect(byId.o2).not.toHaveProperty('authorInferred');
  });

  it('a continuação de uma sequência já tem autor (herdado): não é marcada como inferida', () => {
    const out = finalizeMessages([text('t1', 'Lia Inventada'), voice('v1', { firstOfSeq: false })]);
    expect(out[1]).toMatchObject({ author: 'Lia Inventada' });
    expect(out[1]!.authorInferred).toBeUndefined();
  });

  it('com nome de autor num balão (sinal de grupo): nada é inferido', () => {
    const out = finalizeMessages([
      text('t1', 'Lia Inventada', { bubbleAuthor: 'Lia Inventada' }),
      raw({ id: 'o1', dir: 'out', firstOfSeq: true, text: 'Oi' }),
      voice('v1'),
    ]);
    expect(out[2]!.author).toBeUndefined();
    expect(out[2]!.authorInferred).toBeUndefined();
  });

  it('dois autores diferentes nas recebidas: nada é inferido', () => {
    const out = finalizeMessages([
      text('t1', 'Lia Inventada'),
      raw({ id: 'o1', dir: 'out', firstOfSeq: true, text: 'Oi' }),
      text('t2', 'Caio Inventado'),
      raw({ id: 'o2', dir: 'out', firstOfSeq: true, text: 'Oi' }),
      voice('v1'),
    ]);
    expect(out[4]!.author).toBeUndefined();
    expect(out.some((m) => m.authorInferred)).toBe(false);
  });

  it('grupo, leitura que começa no meio da sequência de textos de uma pessoa, seguida da voz de outra: nada é inferido', () => {
    // Num grupo, o nome só aparece no balão da primeira da sequência; aqui ela ficou acima da leitura (sem nenhum nome nos balões).
    const out = finalizeMessages([
      text('t1', 'Lia Inventada', { firstOfSeq: false }),
      text('t2', 'Lia Inventada', { firstOfSeq: false }),
      voice('v1'),
    ]);
    expect(out[2]!.author).toBeUndefined();
    expect(out.some((m) => m.authorInferred)).toBe(false);
  });

  it('sem uma recebida que abre sequência com data-pre-plain-text, nada é inferido (com ela, sim)', () => {
    const rows = [text('t1', 'Lia Inventada', { firstOfSeq: false }), raw({ id: 'o1', dir: 'out', firstOfSeq: true, text: 'Oi' }), voice('v1')];
    expect(finalizeMessages(rows)[2]!.authorInferred).toBeUndefined();
    const withProof = finalizeMessages([...rows, raw({ id: 'o2', dir: 'out', firstOfSeq: true, text: 'Oi' }), text('t2', 'Lia Inventada')]);
    expect(withProof[2]).toMatchObject({ author: 'Lia Inventada', authorInferred: true });
  });

  it('sem nenhuma mensagem de texto recebida: nada é inferido', () => {
    const out = finalizeMessages([voice('v1'), raw({ id: 'o1', dir: 'out', firstOfSeq: true, preAuthor: 'Eu Inventado', text: 'Oi' }), voice('v2')]);
    expect(out.map((m) => m.author)).toEqual([undefined, undefined, undefined]);
    expect(out.some((m) => m.authorInferred)).toBe(false);
  });

  it('na fixture 1 a 1: uma mensagem de voz recebida depois de uma enviada ganha o nome do contato (inferido)', () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const id = '3EB0C0DE0000VOZ00001';
    const rows = document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!;
    rows.insertAdjacentHTML('beforeend', rawMessageRow({ id, out: false, first: true, body: pttBody(true) }));
    const msgs = finalizeMessages(readMountedMessages(document, NOW));
    const v = msgs.find((m) => m.id === id)!;
    expect(v).toMatchObject({ fromMe: false, author: 'Ana Exemplo', authorInferred: true, media: { kind: 'audio', duration: '0:12' } });
    // As de texto continuam com o autor do data-pre-plain-text, sem a marca.
    expect(msgs.filter((m) => m.id !== id).some((m) => m.authorInferred)).toBe(false);
  });
});

describe('duração das mensagens de voz recém-abertas (sessão 5.1)', () => {
  const id = '3EB0C0DE0000VOZ00002';
  const bar = (): Element => rowById(id).querySelector('[role="slider"]')!;
  /** A conversa logo depois de abrir: o balão de voz já está desenhado, com a barra no estado inicial. */
  const open = (valueText: string | null): void => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const rows = document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!;
    rows.insertAdjacentHTML('beforeend', rawMessageRow({ id, out: false, first: true, body: pttBody(true) }));
    if (valueText === null) bar().removeAttribute('aria-valuetext');
    else bar().setAttribute('aria-valuetext', valueText);
  };
  /** Lê a última mensagem; loaded: em que espera a barra ganha a duração. */
  const read = async (loaded: number, hidden = false) => {
    let sleeps = 0;
    let t = 0;
    const pace = {
      now: () => t, random: () => 0.5,
      sleep: async (ms: number) => {
        t += ms;
        if (++sleeps === loaded) bar().setAttribute('aria-valuetext', '0:00/0:08');
      },
    };
    const view = { ...domMessagesView(document, NOW)!, isHidden: () => hidden };
    const r = await collectMessages(view, pace, { limit: 1, allowUnread: false });
    if ('ok' in r) throw new Error('a leitura falhou');
    return { media: r.messages[0]!.media, sleeps };
  };

  it('a barra que ganha a duração depois da primeira leitura: a mensagem sai com ela', async () => {
    for (const initial of [null, '0:00/0:00']) {
      open(initial);
      expect(await read(2)).toEqual({ media: { kind: 'audio', duration: '0:08' }, sleeps: 2 });
    }
  });

  it('com a duração já na tela, nenhuma espera a mais', async () => {
    open('0:00/0:12');
    expect(await read(0)).toEqual({ media: { kind: 'audio', duration: '0:12' }, sleeps: 0 });
  });

  it('a duração que nunca vem: a espera tem fim e a mensagem sai sem ela', async () => {
    open(null);
    expect(await read(0)).toEqual({ media: { kind: 'audio' }, sleeps: 4 });
    // Aba escondida: nenhuma espera.
    expect(await read(0, true)).toEqual({ media: { kind: 'audio' }, sleeps: 0 });
  });
});

describe('avisos do sistema (sessão 1.5)', () => {
  // Estrutura suposta (não vista ainda numa sonda): linha com data-id, desenhada (data-virtualized="false"), sem balão, com texto.
  const notice = (id: string | null, text: string): string =>
    '<div role="row"><div tabindex="-1"' + (id ? ' data-id="' + id + '" data-testid="conv-msg-' + id + '"' : '') +
    '><div data-virtualized="false"><div><span dir="auto">' + text + '</span></div></div></div></div>';
  const virtual = (id: string): string =>
    '<div role="row"><div tabindex="-1" data-id="' + id + '" data-testid="conv-msg-' + id + '"><div data-virtualized="true"><div></div></div></div></div>';
  const chat = (rows: string): string =>
    '<div id="main"><header data-testid="conversation-header"></header><div data-testid="conversation-panel-body"><div data-testid="conversation-panel-messages">' +
    '<div tabindex="0" data-tab="8">' + rows + '</div></div></div></div>';

  it('conta só as linhas desenhadas sem balão e com texto; virtualizadas e mensagens não contam', () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const before = readNoticeKeys(document);
    // A fixture principal só tem mensagens (e duas virtualizadas): nenhum aviso.
    expect(before).toEqual([]);
    document.body.innerHTML = chat(notice('AAA111', 'Pessoa Inventada entrou usando o link') + notice(null, 'Mensagens protegidas') + virtual('BBB222') + notice('CCC333', '   ') + notice(null, '3 mensagens não lidas'));
    const keys = readNoticeKeys(document);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe('id:AAA111');
    expect(finalizeMessages(readMountedMessages(document))).toEqual([]);
  });

  it('read_messages: notices conta os avisos sem repetir entre leituras; sem avisos, o campo não vem', async () => {
    document.body.innerHTML = chat(notice('AAA111', 'Aviso inventado um') + notice('AAA112', 'Aviso inventado dois') + notice(null, 'Aviso sem id'));
    const view = domMessagesView(document)!;
    const pace = { sleep: async () => {}, random: () => 0.5, now: (() => { let t = 0; return () => (t += 100); })() };
    const r = await collectMessages(view, pace, { limit: 30, allowUnread: false });
    expect(r).toMatchObject({ messages: [], notices: 3 });
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const r2 = await collectMessages(domMessagesView(document)!, pace, { limit: 30, allowUnread: false });
    expect(r2).not.toHaveProperty('notices');
  });
});
