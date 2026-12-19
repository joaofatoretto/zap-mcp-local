import type { ChatListItem, ListChatsResult } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { buildTriage, cutText, parseListTime, sortOldestFirst, triageBudget } from '../src/triage';

// Sexta-feira, 18/12/2026, 15:00 (hora local).
const NOW = new Date(2026, 11, 18, 15, 0, 0);

const chat = (name: string, time: string, extra: Partial<ChatListItem> = {}): ChatListItem => ({
  name, time, preview: 'prévia de ' + name, unread: 1, ...extra,
});
const list = (chats: ChatListItem[], extra: Partial<ListChatsResult> = {}): ListChatsResult => ({
  chats, total: 100, scanned: 40, stop: 'end', ...extra,
});
const names = (cs: { name: string }[]): string[] => cs.map((c) => c.name);

describe('parseListTime', () => {
  it('hora de hoje, ontem, dia da semana e data', () => {
    expect(parseListTime('10:42', NOW)).toEqual({ days: 0, minutes: 642 });
    expect(parseListTime('9:05 PM', NOW)).toEqual({ days: 0, minutes: 21 * 60 + 5 });
    expect(parseListTime('12:10 AM', NOW)).toEqual({ days: 0, minutes: 10 });
    expect(parseListTime('ontem', NOW)).toEqual({ days: 1, minutes: null });
    expect(parseListTime('Yesterday', NOW)).toEqual({ days: 1, minutes: null });
    expect(parseListTime('terça', NOW)).toEqual({ days: 3, minutes: null });
    expect(parseListTime('Terça-feira', NOW)).toEqual({ days: 3, minutes: null });
    expect(parseListTime('sábado', NOW)).toEqual({ days: 6, minutes: null });
    expect(parseListTime('Monday', NOW)).toEqual({ days: 4, minutes: null });
    // O mesmo dia da semana de hoje só pode ser de uma semana atrás.
    expect(parseListTime('sexta', NOW)).toEqual({ days: 7, minutes: null });
    expect(parseListTime('08/12/2026', NOW)).toEqual({ days: 10, minutes: null });
    expect(parseListTime('31/12/25', NOW)).toEqual({ days: 352, minutes: null });
  });

  it('rótulo desconhecido ou impossível: null', () => {
    for (const s of ['', 'xyz', '25:00', '10:99', '32/13/2026', '31/02/2026', '19/12/2026', 'em breve']) expect(parseListTime(s, NOW), s).toBeNull();
  });
});

describe('sortOldestFirst', () => {
  it('a lista vem da mais nova para a mais antiga: sai invertida', () => {
    const l = [chat('a', '14:00', { index: 0 }), chat('b', '09:00', { index: 1 }), chat('c', 'ontem', { index: 2 }), chat('d', 'terça', { index: 3 }), chat('e', '01/12/2026', { index: 4 })];
    const r = sortOldestFirst(l, NOW);
    expect(names(r.sorted)).toEqual(['e', 'd', 'c', 'b', 'a']);
    expect(r.orderedBy).toBe('time');
  });

  it('fixada velha no topo da lista vai para o seu lugar pela hora; no mesmo dia, pela hora do dia', () => {
    const l = [
      chat('fixada-velha', 'terça', { index: 0, pinned: true }),
      chat('fixada-hoje', '08:00', { index: 1, pinned: true }),
      chat('hoje-tarde', '14:00', { index: 2 }),
      chat('hoje-manha', '09:30', { index: 3 }),
      chat('ontem-a', 'ontem', { index: 4 }),
      chat('ontem-b', 'ontem', { index: 5 }),
    ];
    // Entre as de ontem, sem hora, vale a posição: a de baixo é a mais antiga.
    expect(names(sortOldestFirst(l, NOW).sorted)).toEqual(['fixada-velha', 'ontem-b', 'ontem-a', 'fixada-hoje', 'hoje-manha', 'hoje-tarde']);
  });

  it('um rótulo que não dá para ler: ordem só pela posição na lista, de baixo para cima', () => {
    const l = [chat('a', '14:00', { index: 0 }), chat('b', 'sei lá', { index: 1 }), chat('c', 'ontem', { index: 2 })];
    const r = sortOldestFirst(l, NOW);
    expect(names(r.sorted)).toEqual(['c', 'b', 'a']);
    expect(r.orderedBy).toBe('list');
  });

  it('sem index usa a ordem em que vieram', () => {
    const l = [chat('a', 'ontem'), chat('b', 'ontem'), chat('c', 'ontem')];
    expect(names(sortOldestFirst(l, NOW).sorted)).toEqual(['c', 'b', 'a']);
  });
});

describe('cutText', () => {
  it('corta com reticências e não parte um emoji', () => {
    expect(cutText('abc', 3)).toBe('abc');
    expect(cutText('abcdef', 4)).toBe('abc…');
    expect(cutText('abcdef', 0)).toBe('');
    const emoji = String.fromCodePoint(0x1f600);
    const cut = cutText('ab' + emoji + 'cd', 4); // o corte em 3 unidades partiria o emoji ao meio
    expect(cut).toBe('ab…');
    expect(/\p{Cs}/u.test(cut)).toBe(false); // nenhum par substituto partido
  });
});

describe('buildTriage', () => {
  const budget = triageBudget();

  it('separa o que o usuário deve responder do que espera o outro, da mais antiga para a mais nova', () => {
    const l = list([
      chat('nova-recebida', '14:00', { index: 0 }),
      { name: 'minha', time: '13:00', preview: 'ok', index: 1, fromMe: true, markedUnread: true },
      { name: 'lida', time: '12:00', preview: 'oi', index: 2 },
      chat('antiga-recebida', 'ontem', { index: 3, unread: 4, mention: true }),
    ]);
    const t = buildTriage(l, budget, NOW);
    expect(names(t.toReply)).toEqual(['antiga-recebida', 'nova-recebida']);
    expect(names(t.waiting)).toEqual(['minha']);
    expect(t).toMatchObject({ unreadChats: 3, unreadMessages: 5, shown: 3, omitted: 0, scanned: 40, total: 100, stop: 'end', complete: true, orderedBy: 'time' });
  });

  it('o fromMe não aparece em toReply e waiting (já está na lista em que ela entrou); as outras chaves ficam; waiting não tem reply', () => {
    const t = buildTriage(list([chat('x', '10:00', { fromMe: true, index: 7, pinned: true, sender: 'Você' })]), budget, NOW);
    expect(t.waiting[0]).toEqual({ name: 'x', index: 7, time: '10:00', preview: 'prévia de x', unread: 1, pinned: true, sender: 'Você' });
    expect(JSON.stringify(t)).not.toContain('fromMe');
  });

  it('toReply traz reply e replyWhy; ruído vai para likelyNoise, no fim, com os motivos (e fromMe quando é do usuário)', () => {
    const l = list([
      chat('pergunta', '14:00', { index: 0, preview: 'Você vem amanhã?' }),
      chat('silenciada-minha', '13:00', { index: 1, muted: true, fromMe: true, markedUnread: true, unread: undefined }),
      chat('promo', '12:00', { index: 2, preview: 'Cupom de 20% OFF só hoje' }),
      chat('obrigado', '11:00', { index: 3, preview: 'Muito obrigado!' }),
      chat('grupo-silenciado', 'ontem', { index: 4, muted: true, unread: 30, mention: true, preview: '@todos bom dia' }),
      chat('varias', 'ontem', { index: 5, unread: 3, preview: 'Valeu!' }),
    ]);
    const t = buildTriage(l, budget, NOW);
    expect(t.toReply).toEqual([
      { name: 'varias', index: 5, time: 'ontem', preview: 'Valeu!', unread: 3, reply: 'incerto', replyWhy: 'varias_nao_lidas' },
      { name: 'obrigado', index: 3, time: '11:00', preview: 'Muito obrigado!', unread: 1, reply: 'provavelmente_nao', replyWhy: 'fecho' },
      { name: 'pergunta', index: 0, time: '14:00', preview: 'Você vem amanhã?', unread: 1, reply: 'precisa', replyWhy: 'pergunta' },
    ]);
    expect(t.waiting).toEqual([]);
    // Da mais antiga para a mais nova também entre as de ruído; a menção não tira do ruído.
    expect(names(t.likelyNoise)).toEqual(['grupo-silenciado', 'promo', 'silenciada-minha']);
    expect(t.likelyNoise[0]).toMatchObject({ noise: ['silenciada'], mention: true, reply: 'incerto', replyWhy: 'varias_nao_lidas' });
    expect(t.likelyNoise[1]).toMatchObject({ noise: ['promocao'], reply: 'provavelmente_nao', replyWhy: 'aviso' });
    expect(t.likelyNoise[2]).toEqual({ name: 'silenciada-minha', index: 1, time: '13:00', preview: 'prévia de silenciada-minha', muted: true, markedUnread: true, fromMe: true, noise: ['silenciada'] });
    expect(t).toMatchObject({ unreadChats: 6, likelyNoiseChats: 3, shown: 6, omitted: 0 });
  });

  it('os palpites usam a prévia inteira, mesmo com preview_chars 0 ou curto', () => {
    const l = list([chat('a', '10:00', { preview: 'Bom dia! Tudo bem por aí? Queria saber uma coisa: aproveite a promoção' })]);
    const none = buildTriage(l, { ...budget, previewChars: 0 }, NOW);
    expect(none.likelyNoise[0]).toMatchObject({ noise: ['promocao'], reply: 'provavelmente_nao' });
    expect(none.likelyNoise[0]).not.toHaveProperty('preview');
  });

  it('orçamento: as de ruído saem antes das outras, e em cada parte as mais novas primeiro', () => {
    const l = list([
      chat('ruido-novo', '14:00', { index: 0, muted: true }),
      chat('nova', '13:00', { index: 1 }),
      chat('ruido-velho', 'ontem', { index: 2, muted: true }),
      chat('velha', 'ontem', { index: 3 }),
    ]);
    const three = buildTriage(l, { ...budget, maxChats: 3 }, NOW);
    expect(names(three.toReply)).toEqual(['velha', 'nova']);
    expect(names(three.likelyNoise)).toEqual(['ruido-velho']);
    expect(three).toMatchObject({ shown: 3, omitted: 1, likelyNoiseChats: 2 });
    const two = buildTriage(l, { ...budget, maxChats: 2 }, NOW);
    expect(names(two.toReply)).toEqual(['velha', 'nova']);
    expect(two.likelyNoise).toEqual([]);
    const one = buildTriage(l, { ...budget, maxChats: 1 }, NOW);
    expect(names(one.toReply)).toEqual(['velha']);
  });

  it('só entram as não lidas, mesmo que a lista traga outras', () => {
    const lida = { name: 'lida', time: '10:00', preview: 'oi' };
    const t = buildTriage(list([lida, chat('nao-lida', '11:00')]), budget, NOW);
    expect(names(t.toReply)).toEqual(['nao-lida']);
    expect(t.unreadChats).toBe(1);
  });

  it('max_chats: ficam as mais antigas e as mais novas viram omitted', () => {
    const l = list([0, 1, 2, 3, 4].map((i) => chat('c' + i, 'ontem', { index: i })));
    const t = buildTriage(l, { ...budget, maxChats: 2 }, NOW);
    expect(names(t.toReply)).toEqual(['c4', 'c3']);
    expect(t).toMatchObject({ unreadChats: 5, shown: 2, omitted: 3 });
  });

  it('preview_chars corta cada prévia; 0 tira a prévia', () => {
    const l = list([chat('x', '10:00', { preview: 'a'.repeat(300) })]);
    expect(buildTriage(l, { ...budget, previewChars: 50 }, NOW).toReply[0]!.preview).toBe('a'.repeat(49) + '…');
    const none = buildTriage(l, { ...budget, previewChars: 0 }, NOW).toReply[0]!;
    expect(none).not.toHaveProperty('preview');
  });

  it('max_chars: se o JSON passar do orçamento, as mais novas saem primeiro', () => {
    const l = list([0, 1, 2, 3, 4, 5].map((i) => chat('conversa-' + i, 'ontem', { index: i, preview: 'x'.repeat(100) })));
    const full = buildTriage(l, budget, NOW);
    expect(full.omitted).toBe(0);
    const size = JSON.stringify(full).length;
    const t = buildTriage(l, { ...budget, maxChars: Math.floor(size * 0.6) }, NOW);
    expect(JSON.stringify(t).length).toBeLessThanOrEqual(Math.floor(size * 0.6));
    expect(t.shown).toBeGreaterThan(0);
    expect(t.shown).toBeLessThan(6);
    expect(t.omitted).toBe(6 - t.shown);
    // O que ficou é o começo da fila (as mais antigas).
    expect(names(t.toReply)).toEqual(['conversa-5', 'conversa-4', 'conversa-3', 'conversa-2', 'conversa-1', 'conversa-0'].slice(0, t.shown));
  });

  it('complete: só quando a lista inteira foi percorrida', () => {
    const l = [chat('x', '10:00')];
    expect(buildTriage(list(l, { stop: 'end' }), budget, NOW).complete).toBe(true);
    expect(buildTriage(list(l, { stop: 'time' }), budget, NOW).complete).toBe(false);
    expect(buildTriage(list(l, { stop: 'limit' }), budget, NOW).complete).toBe(false);
    expect(buildTriage(list(l, { stop: 'limit', total: 40, scanned: 40 }), budget, NOW).complete).toBe(true);
    expect(buildTriage(list(l, { stop: 'hidden', tabHidden: true }), budget, NOW)).toMatchObject({ complete: false, tabHidden: true });
  });

  it('lista vazia: triagem vazia', () => {
    expect(buildTriage(list([]), budget, NOW)).toMatchObject({ unreadChats: 0, likelyNoiseChats: 0, shown: 0, omitted: 0, toReply: [], waiting: [], likelyNoise: [] });
  });

  it('padrões do orçamento', () => {
    expect(triageBudget()).toEqual({ maxChats: 30, previewChars: 160, maxChars: 12000 });
    expect(triageBudget({ max_chats: 5, preview_chars: 0, max_chars: 2000 })).toEqual({ maxChats: 5, previewChars: 0, maxChars: 2000 });
  });
});
