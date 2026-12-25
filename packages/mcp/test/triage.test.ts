import type { ChatListItem, ListChatsResult } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { buildTriage, canContinue, cutText, makeTriageCursor, mergeLists, parseListTime, parseTriageCursor, sortOldestFirst, triageBudget, triageChatKey } from '../src/triage';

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

describe('paginação (cursor)', () => {
  const budget = triageBudget();
  const page = (chats: ChatListItem[], maxChats: number, cursor?: string) => buildTriage(list(chats), { ...budget, maxChats }, NOW, undefined, cursor);
  const shownNames = (t: ReturnType<typeof buildTriage>): string[] => [...names(t.toReply), ...names(t.waiting), ...names(t.likelyNoise)];
  // Lista inventada: 7 não lidas, da mais nova (topo) para a mais antiga; ordem da triagem: c6, c5, ..., c0.
  const base = (): ChatListItem[] => [0, 1, 2, 3, 4, 5, 6].map((i) => chat('c' + i, 'ontem', { index: i }));

  it('páginas seguidas: nada se repete, nada fica para trás, e a última não traz nextCursor', () => {
    const p1 = page(base(), 3);
    expect(shownNames(p1)).toEqual(['c6', 'c5', 'c4']);
    expect(p1).toMatchObject({ shown: 3, omitted: 4, unreadChats: 7 });
    expect(p1).not.toHaveProperty('alreadyShown');
    expect(p1.nextCursor).toMatch(/^v1\.[0-9a-z]{18}$/);
    const p2 = page(base(), 3, p1.nextCursor);
    expect(shownNames(p2)).toEqual(['c3', 'c2', 'c1']);
    expect(p2).toMatchObject({ shown: 3, alreadyShown: 3, omitted: 1, unreadChats: 7 });
    const p3 = page(base(), 3, p2.nextCursor);
    expect(shownNames(p3)).toEqual(['c0']);
    expect(p3).toMatchObject({ shown: 1, alreadyShown: 6, omitted: 0 });
    expect(p3).not.toHaveProperty('nextCursor');
    // Com o cursor da última página cheia, nada sobra.
    expect(page(base(), 3, makeTriageCursor([...parseTriageCursor(p2.nextCursor!), triageChatKey(base()[0]!, NOW)]))).toMatchObject({ shown: 0, omitted: 0, alreadyShown: 7 });
  });

  it('a lista muda entre as chamadas: as não mostradas continuam, a que ganhou mensagem nova volta, a que foi lida some sem buraco', () => {
    const p1 = page(base(), 3);
    expect(shownNames(p1)).toEqual(['c6', 'c5', 'c4']);
    // Entre as chamadas: chega mensagem em c2 (ainda não mostrada; sobe para o topo, hora de hoje), chega mensagem em c5 (já mostrada:
    // contagem e prévia mudam), c3 é lida no celular (sai da lista), e aparece uma conversa nova não lida (n1).
    const changed: ChatListItem[] = [
      chat('n1', '14:50', { index: 0 }),
      chat('c2', '14:40', { index: 1, unread: 2, preview: 'outra mensagem' }),
      chat('c5', '14:30', { index: 2, unread: 2, preview: 'mais uma' }),
      chat('c0', 'ontem', { index: 3 }), chat('c1', 'ontem', { index: 4 }), chat('c4', 'ontem', { index: 5 }), chat('c6', 'ontem', { index: 6 }),
    ].map((c, i) => ({ ...c, index: i }));
    const p2 = page(changed, 10, p1.nextCursor);
    // c6 e c4 já foram mostradas e não mudaram: não voltam. c1, c0 e c2 (que subiu) aparecem; c5 volta porque chegou mensagem; n1 é nova.
    expect(new Set(shownNames(p2))).toEqual(new Set(['c0', 'c1', 'c2', 'c5', 'n1']));
    expect(p2).toMatchObject({ alreadyShown: 2, omitted: 0, unreadChats: 7 });
  });

  it('as de ruído também paginam, depois das outras', () => {
    const chats = [chat('promo', '10:00', { index: 0, preview: 'Cupom de 50% OFF' }), chat('pessoa', '09:00', { index: 1, preview: 'Tudo bem?' })];
    const p1 = page(chats, 1);
    expect(shownNames(p1)).toEqual(['pessoa']);
    const p2 = page(chats, 1, p1.nextCursor);
    expect(names(p2.likelyNoise)).toEqual(['promo']);
    expect(p2).toMatchObject({ shown: 1, alreadyShown: 1, omitted: 0, likelyNoiseChats: 1 });
  });

  it('max_chars também pagina: o que não coube vem na página seguinte', () => {
    const chats = [0, 1, 2, 3, 4, 5].map((i) => chat('conversa-' + i, 'ontem', { index: i, preview: 'x'.repeat(150) }));
    const size = JSON.stringify(page(chats, 30)).length;
    const p1 = buildTriage(list(chats), { ...budget, maxChars: Math.floor(size / 2) }, NOW);
    expect(p1.omitted).toBeGreaterThan(0);
    expect(JSON.stringify(p1).length).toBeLessThanOrEqual(Math.floor(size / 2));
    const p2 = page(chats, 30, p1.nextCursor);
    expect(p2.shown).toBe(p1.omitted);
    expect(new Set([...shownNames(p1), ...shownNames(p2)]).size).toBe(6);
  });

  it('chave: muda com mensagem nova (prévia, remetente), não com a virada do dia, a posição nem a remarcação depois de ler', () => {
    const a = chat('Ana', '23:50', { index: 3, unread: 1, preview: 'oi' });
    const key = triageChatKey(a, NOW);
    const nextDay = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + 1, 0, 5);
    expect(triageChatKey({ ...a, time: 'ontem', index: 9 }, nextDay)).toBe(key);
    expect(triageChatKey({ ...a, index: 9 }, NOW)).toBe(key);
    expect(triageChatKey({ ...a, preview: 'oi de novo' }, NOW)).not.toBe(key);
    expect(triageChatKey({ ...a, preview: 'foto', media: true }, NOW)).not.toBe(key);
    // Lida com autorização e remarcada: a contagem vira a bolinha sem contagem, e a conversa não volta nas próximas páginas.
    const { unread: _u, ...marked } = a;
    expect(triageChatKey({ ...marked, markedUnread: true }, NOW)).toBe(key);
    expect(key).toMatch(/^[0-9a-z]{6}$/);
  });

  it('max_chars pequeno e cursor grande: toda página avança (o nextCursor não conta no max_chars) até acabar', () => {
    const chats = Array.from({ length: 120 }, (_, i) => chat('Conversa ' + i, 'ontem', { index: i, unread: 1, preview: 'prévia inventada ' + i }));
    const small = { ...budget, maxChats: 30, maxChars: 1000 };
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let p = 0; p < 200; p++) {
      const r = buildTriage(list(chats), small, NOW, undefined, cursor);
      expect(r.shown).toBeGreaterThan(0);
      for (const n of shownNames(r)) {
        expect(seen.has(n)).toBe(false);
        seen.add(n);
      }
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    expect(seen.size).toBe(120);
  });

  it('recuo que leu a lista de outro filtro (otherFilter): complete false', () => {
    const r = buildTriage(list([chat('a', 'ontem', { unread: 1 })], { stop: 'end', filterFallback: 'not_applied', otherFilter: true }), budget, NOW);
    expect(r).toMatchObject({ complete: false, otherFilter: true, filterFallback: 'not_applied' });
  });

  it('mergeLists: homônimas com a mesma hora, prévia e contagem, de remetentes diferentes, não se juntam', () => {
    const g = chat('Grupo Inventado', '08:15', { unread: 1, preview: 'bom dia', sender: 'Pessoa Um' });
    const m = mergeLists(list([g], { filtered: true, stop: 'time', nextIndex: 1 }), list([g, { ...g, sender: 'Pessoa Dois' }], { filtered: true, stop: 'end' }));
    expect(m.chats).toHaveLength(2);
  });

  it('chave: homônimas com a mesma contagem e prévia se separam pelo dia, pelo remetente ou pela mídia; a já mostrada não esconde a outra', () => {
    const a = chat('Grupo Inventado', '10:00', { index: 1, unread: 1, preview: 'bom dia' });
    const key = triageChatKey(a, NOW);
    expect(triageChatKey({ ...a, time: 'ontem' }, NOW)).not.toBe(key);
    expect(triageChatKey({ ...a, sender: 'Pessoa Inventada' }, NOW)).not.toBe(key);
    expect(triageChatKey({ ...a, media: true }, NOW)).not.toBe(key);
    // Na paginação: as duas homônimas aparecem, uma em cada página, sem que mostrar a primeira esconda a segunda.
    const twins = [a, { ...a, index: 2, time: 'ontem' }];
    const p1 = page(twins, 1);
    expect(p1).toMatchObject({ shown: 1, omitted: 1 });
    const p2 = page(twins, 1, p1.nextCursor);
    expect(p2).toMatchObject({ shown: 1, omitted: 0, alreadyShown: 1 });
  });

  it('cursor: sem repetidas e com no máximo 400 chaves (ficam as mais recentes)', () => {
    expect(makeTriageCursor(['aaaaaa', 'bbbbbb', 'aaaaaa'])).toBe('v1.bbbbbbaaaaaa');
    expect(parseTriageCursor('v1.bbbbbbaaaaaa')).toEqual(['bbbbbb', 'aaaaaa']);
    expect(parseTriageCursor('v1.')).toEqual([]);
    const keys = Array.from({ length: 450 }, (_, i) => i.toString(36).padStart(6, '0'));
    const c = makeTriageCursor(keys);
    expect(parseTriageCursor(c)).toEqual(keys.slice(50));
  });

  it('filtro: os campos do list_chats chegam à triagem', () => {
    const l = list([chat('x', '10:00')], { filtered: true, total: 1, scanned: 1, stop: 'end' });
    expect(buildTriage(l, budget, NOW)).toMatchObject({ filtered: true, complete: true });
    const fb = buildTriage(list([chat('x', '10:00')], { filterFallback: 'not_applied', filterRestoreFailed: true }), budget, NOW);
    expect(fb).toMatchObject({ filterFallback: 'not_applied', filterRestoreFailed: true });
    expect(fb).not.toHaveProperty('filtered');
  });
});

describe('leitura em várias passagens', () => {
  it('canContinue: só com o filtro, parada no tempo, aba visível e nextIndex', () => {
    const base = list([], { filtered: true, stop: 'time', nextIndex: 90 });
    expect(canContinue(base)).toBe(true);
    expect(canContinue({ ...base, filtered: undefined })).toBe(false);
    expect(canContinue({ ...base, stop: 'end' })).toBe(false);
    expect(canContinue({ ...base, tabHidden: true })).toBe(false);
    const { nextIndex: _n, ...noNext } = base;
    expect(canContinue(noNext)).toBe(false);
  });

  it('mergeLists: junta sem repetir a folga, e o fim e o total são os da continuação', () => {
    const a = list([chat('a', 'ontem'), chat('b', 'ontem'), chat('c', 'ontem')], { filtered: true, stop: 'time', total: 6, scanned: 3, nextIndex: 3 });
    const b = list([chat('c', 'ontem'), chat('d', 'ontem'), chat('e', 'ontem'), chat('f', 'ontem')], { filtered: true, stop: 'end', total: 6, scanned: 4, filterRestoreFailed: true });
    const m = mergeLists(a, b);
    expect(names(m.chats)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(m).toMatchObject({ stop: 'end', total: 6, scanned: 6, filtered: true, filterRestoreFailed: true });
    expect(m).not.toHaveProperty('nextIndex');
    const t = buildTriage(m, triageBudget(), NOW, undefined, undefined, 2);
    expect(t).toMatchObject({ complete: true, passes: 2, unreadChats: 6 });
    const partial = mergeLists(a, { ...b, stop: 'time', nextIndex: 5 });
    expect(partial).toMatchObject({ stop: 'time', scanned: 5, nextIndex: 5 });
  });
});

describe('reação na triagem (sessão 1.7)', () => {
  it('a reação a uma pergunta do usuário não sai como pergunta nem como promoção: incerto, fora do ruído', () => {
    const r = buildTriage(list([
      chat('Ana Exemplo', '14:00', { preview: 'Reagiu com 👍 a: "Você quer 50% de desconto?"' }),
      chat('Turma Inventada', '13:00', { preview: 'Carla Inventada reagiu com ❤️ a: "Você vem amanhã?"', unread: 3 }),
    ]), triageBudget(), NOW);
    expect(r.likelyNoise).toEqual([]);
    expect(r.toReply.map((c) => [c.name, c.reply, c.replyWhy])).toEqual([
      ['Turma Inventada', 'incerto', 'varias_nao_lidas'],
      ['Ana Exemplo', 'incerto', 'reacao'],
    ]);
  });
});
