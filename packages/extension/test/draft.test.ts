// @vitest-environment jsdom
import { DRAFT_TEXT_MAX, TYPE_DRAFT_BUDGET_MS, TYPE_DRAFT_DEADLINE_MS, canonicalDraft } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { answerListChats } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import {
  DRAFT_REFOCUS_MAX,
  TYPING_PACE, answerClearDraft, answerTypeDraft, burstEnd, clearDraft, comparableDraft, dispatchEditInput, graphemes,
  typeDraft,
} from '../src/draft';
import type { ComposerPage } from '../src/draft';
import type { Quoted, RawMessage } from '../src/messages';
import { COMPOSER_SELECTORS, queryFirst, readComposerText } from '../src/selectors';
import draftSource from '../src/draft.ts?raw';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

type Action =
  | { kind: 'focus' }
  | { kind: 'insertText'; value: string }
  | { kind: 'insertLineBreak' }
  | { kind: 'clear' };

interface FakeOptions {
  header?: string | null;
  box?: string;
  unread?: number | null;
  composer?: boolean;
  hidden?: boolean;
  focusOk?: boolean;
  /** insertText devolve false a partir desta inserção (0 = a primeira). */
  rejectFrom?: number;
  /** Chamado depois de cada ação (para simular alguém mexendo na tela). */
  after?: (a: Action, f: Fake) => void;
  /** Citação pendente acima da caixa (padrão: nenhuma). */
  quote?: Quoted | null;
  /** Mensagens montadas da conversa, por id (para conferir a citação). */
  messages?: Record<string, RawMessage>;
}

interface Fake {
  page: ComposerPage;
  actions: Action[];
  box: string;
  header: string | null;
  quote: Quoted | null;
  lastCall: string;
  inserts(): string[];
}

/** Página falsa: a caixa é uma string; cada ação fica registrada. */
function fakeComposer(o: FakeOptions = {}): Fake {
  const f: Fake = {
    page: undefined as unknown as ComposerPage,
    actions: [],
    box: o.box ?? '',
    header: o.header === undefined ? 'Ana Exemplo' : o.header,
    quote: o.quote ?? null,
    lastCall: '',
    inserts: () => f.actions.flatMap((a) => (a.kind === 'insertText' ? [a.value] : [])),
  };
  const record = (a: Action): void => {
    f.actions.push(a);
    o.after?.(a, f);
  };
  let insertCount = 0;
  f.page = {
    headerTitle: () => ((f.lastCall = 'header'), f.header),
    isHidden: () => o.hidden ?? false,
    unreadBelow: () => o.unread ?? null,
    hasComposer: () => o.composer ?? true,
    text: () => ((f.lastCall = 'text'), f.box),
    pendingQuote: () => f.quote,
    message: (id) => o.messages?.[id] ?? null,
    async focus() {
      f.lastCall = 'focus';
      record({ kind: 'focus' });
      return o.focusOk ?? true;
    },
    insertText(s) {
      f.lastCall = 'insertText';
      if (o.rejectFrom !== undefined && insertCount++ >= o.rejectFrom) return false;
      f.box += s;
      record({ kind: 'insertText', value: s });
      return true;
    },
    insertLineBreak() {
      f.lastCall = 'insertLineBreak';
      f.box += '\n';
      record({ kind: 'insertLineBreak' });
      return true;
    },
    // Esta página falsa só troca emoticons onde o teste diz (sessão 4.5, com emojiConversion): nada a desfazer.
    pressBackspace: () => { throw new Error('Backspace sem troca de emoticon'); },
    clear() {
      f.lastCall = 'clear';
      f.box = '';
      record({ kind: 'clear' });
      return true;
    },
  };
  return f;
}

/** Relógio falso: cada pausa custa o pedido ou, com cost, o que cost disser (ex.: 1000 ms numa aba escondida). */
function fakePace(o: { seed?: number; cost?: (ms: number) => number; onSleep?: (ms: number) => void } = {}) {
  let now = 0;
  let s = o.seed ?? 7;
  const sleeps: number[] = [];
  const pace: Pace = {
    sleep: async (ms) => {
      o.onSleep?.(ms);
      sleeps.push(ms);
      now += o.cost ? o.cost(ms) : ms;
    },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return { pace, sleeps };
}

/** Refaz o texto a partir das ações (inserções e quebras de linha), na ordem. */
const replay = (actions: Action[]): string =>
  actions.map((a) => (a.kind === 'insertText' ? a.value : a.kind === 'insertLineBreak' ? '\n' : '')).join('');

const opts = (text: string, extra: object = {}) => ({ chat: 'Ana Exemplo', text, allowUnread: false, ...extra });

describe('parar no meio (sessão 4.10)', () => {
  it('a extensão se recarregou: o content script que ficou para trás para e apaga só o que digitou', async () => {
    const f = fakeComposer();
    const r = await typeDraft(f.page, fakePace().pace, opts('Oi, Ana!', { orphaned: () => f.box.length >= 4 }));
    expect(r).toMatchObject({ error: { code: 'DRAFT_INTERRUPTED', message: expect.stringMatching(/se recarregou no meio.*4 de 8.*foi apagado/) } });
    expect(f.box).toBe('');
    expect(replay(f.actions)).toBe('Oi, ');
  });

  it('... e com a caixa diferente do que digitou (o usuário escreveu junto), não toca nela', async () => {
    const f = fakeComposer({ after: (a, x) => { if (a.kind === 'insertText' && x.box === 'Oi, ') x.box += 'meu'; } });
    const r = await typeDraft(f.page, fakePace().pace, opts('Oi, Ana!', { orphaned: () => f.box.endsWith('meu') }));
    expect(r).toMatchObject({ error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('não mexi nele') } });
    expect(f.box).toBe('Oi, meu');
  });

  it('... antes do primeiro caractere: nada é digitado', async () => {
    const f = fakeComposer();
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { orphaned: () => true }))).toMatchObject({ error: { code: 'DRAFT_NOT_STARTED' } });
    expect(f.box).toBe('');
  });

  it('perto do prazo (aba lenta), o apagar recusado não é tentado de novo: não segura a página depois de a bridge desistir', async () => {
    const f = fakeComposer();
    let tries = 0;
    f.page.clear = () => { tries++; return false; };
    // A pausa depois da primeira tentativa leva até o fim do prazo.
    const { pace } = fakePace({ cost: (ms) => (tries > 0 ? TYPE_DRAFT_DEADLINE_MS : ms) });
    const r = await typeDraft(f.page, pace, opts('Oi, Ana!', { orphaned: () => f.box.length >= 4 }));
    expect(r).toMatchObject({ error: { message: expect.stringContaining('não consegui') } });
    expect(tries).toBe(1);
  });

  it('o apagar recusado uma vez é tentado de novo, só com a caixa ainda igual ao digitado', async () => {
    for (const [between, box, says] of [['Oi, ', '', 'foi apagado'], ['Oi, e', 'Oi, e', 'não consegui']] as const) {
      const f = fakeComposer();
      const clear = f.page.clear;
      let refused = 0;
      f.page.clear = () => {
        if (refused++ > 0) return clear();
        f.box = between;
        return false;
      };
      const r = await typeDraft(f.page, fakePace().pace, opts('Oi, Ana!', { orphaned: () => f.box.length >= 4 }));
      expect(r).toMatchObject({ error: { message: expect.stringContaining(says) } });
      expect(f.box).toBe(box);
    }
  });
});

describe('typeDraft', () => {
  it('texto de várias linhas: um caractere por inserção, quebras com insertLineBreak, na ordem; a caixa fica igual ao pedido', async () => {
    const text = 'Oi, Ana!\nTudo certo para amanhã?\n\nAbraço';
    const f = fakeComposer();
    const r = await typeDraft(f.page, fakePace().pace, opts(text));
    expect(r).toMatchObject({ chat: 'Ana Exemplo', typed: text.length, lines: 4, verified: true });
    expect(f.actions[0]).toEqual({ kind: 'focus' });
    expect(replay(f.actions)).toBe(text);
    expect(f.box).toBe(text);
    expect(f.actions.filter((a) => a.kind === 'insertLineBreak')).toHaveLength(3);
    expect(f.inserts().every((s) => graphemes(s).length === 1)).toBe(true);
    expect((r as { bursts: number }).bursts).toBe(f.inserts().length);
    // Nenhum \n passa por insertText: quebra de linha é sempre insertLineBreak.
    expect(f.inserts().some((s) => s.includes('\n'))).toBe(false);
  });

  it('nenhum evento de tecla: só inserções de texto e quebras de linha (sessão 0.5)', async () => {
    const f = fakeComposer();
    await typeDraft(f.page, fakePace().pace, opts('Bom dia 😀\nAté já'));
    expect(new Set(f.actions.map((a) => a.kind))).toEqual(new Set(['focus', 'insertText', 'insertLineBreak']));
    expect(f.inserts().join('')).toBe('Bom dia 😀Até já');
  });

  it('caixa com texto (rascunho do usuário): DRAFT_EXISTS sem nenhuma ação, nem foco', async () => {
    for (const box of ['meu rascunho', ' ', '\n']) {
      const f = fakeComposer({ box });
      const r = await typeDraft(f.page, fakePace().pace, opts('Oi'));
      expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS', message: expect.stringContaining('enviar ou apagar') } });
      expect(f.actions).toEqual([]);
      expect(f.box).toBe(box);
    }
  });

  it('o usuário começa a escrever durante a pausa antes do clique: DRAFT_EXISTS, sem foco', async () => {
    const f = fakeComposer();
    const { pace } = fakePace({ onSleep: () => { f.box = 'o'; } });
    expect(await typeDraft(f.page, pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS' } });
    expect(f.actions).toEqual([]);
  });

  it('outra conversa aberta (ou nenhuma): CHAT_MISMATCH sem nenhuma ação', async () => {
    for (const header of ['Bruno Teste', null]) {
      const f = fakeComposer({ header });
      expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
      expect(f.actions).toEqual([]);
    }
    // Caracteres invisíveis e espaços a mais no cabeçalho não atrapalham; maiúsculas/acentos sim (nome exato).
    const g = fakeComposer({ header: '\u{202a}Ana  Exemplo\u{202c}' });
    expect(await typeDraft(g.page, fakePace().pace, opts('Oi'))).toMatchObject({ verified: true });
    const h = fakeComposer({ header: 'ana exemplo' });
    expect(await typeDraft(h.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
  });

  it('não lidas abaixo da tela: CHAT_UNREAD sem nenhuma ação; com allowUnread, digita', async () => {
    const f = fakeComposer({ unread: 3 });
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.actions).toEqual([]);
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { allowUnread: true }))).toMatchObject({ verified: true });
    expect(f.box).toBe('Oi');
  });

  it('sem caixa de texto, ou sem foco: COMPOSER_NOT_FOUND sem digitar', async () => {
    const f = fakeComposer({ composer: false });
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'COMPOSER_NOT_FOUND' } });
    expect(f.actions).toEqual([]);
    const g = fakeComposer({ focusOk: false });
    expect(await typeDraft(g.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'COMPOSER_NOT_FOUND' } });
    expect(g.actions).toEqual([{ kind: 'focus' }]);
  });

  it('a caixa recusa a primeira inserção: COMPOSER_NOT_FOUND; recusa depois: DRAFT_INTERRUPTED', async () => {
    const f = fakeComposer({ rejectFrom: 0 });
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'COMPOSER_NOT_FOUND' } });
    const g = fakeComposer({ rejectFrom: 2 });
    const r = await typeDraft(g.page, fakePace().pace, opts('Olá, tudo bem?'));
    // Sessão 4.5: o foco é posto de volta no máximo DRAFT_REFOCUS_MAX vezes; depois para dizendo o motivo e apaga o que era nosso.
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringMatching(/perdeu o foco.*2 de 14 caracteres.*foi apagado.*Nada foi enviado/) } });
    expect(g.inserts()).toEqual(['O', 'l']);
    expect(g.actions.filter((a) => a.kind === 'focus')).toHaveLength(1 + DRAFT_REFOCUS_MAX + 1);
    expect(g.actions.at(-1)).toEqual({ kind: 'clear' });
    expect(g.box).toBe('');
  });

  it('o cabeçalho muda no meio da digitação: DRAFT_INTERRUPTED e nenhuma ação depois', async () => {
    const f = fakeComposer({
      after: (a, ff) => { if (a.kind === 'insertText' && ff.inserts().length === 3) ff.header = 'Bruno Teste'; },
    });
    const r = await typeDraft(f.page, fakePace().pace, opts('Olá, tudo bem?'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringMatching(/a conversa aberta mudou.*3 de 14.*não foi tocada/) } });
    expect(f.inserts()).toEqual(['O', 'l', 'á']);
    // A última ação é a inserção do 3º caractere: nada depois da conferência.
    expect(f.actions.at(-1)).toEqual({ kind: 'insertText', value: 'á' });
  });

  it('o texto da caixa diverge do que digitamos (alguém escreveu junto): DRAFT_INTERRUPTED', async () => {
    const f = fakeComposer({
      after: (a, ff) => { if (a.kind === 'insertText' && ff.inserts().length === 4) ff.box += 'x'; },
    });
    expect(await typeDraft(f.page, fakePace().pace, opts('Olá, tudo bem?'))).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
    expect(f.inserts()).toHaveLength(4);
  });

  it('o editor atualiza a caixa um instante depois: a segunda olhada aceita', async () => {
    // Depois de cada inserção, a caixa só mostra o último caractere a partir da 2ª pausa (a da segunda olhada).
    let lag = false;
    let sleepsSinceInsert = 0;
    let retries = 0;
    const f = fakeComposer();
    const text = f.page.text;
    f.page.text = () => (lag ? text().slice(0, -1) : text());
    const { pace } = fakePace({
      onSleep: (ms) => {
        if (lag && ++sleepsSinceInsert >= 2) { lag = false; retries++; }
        void ms;
      },
    });
    const insert = f.page.insertText;
    f.page.insertText = (s) => { lag = true; sleepsSinceInsert = 0; return insert(s); };
    expect(await typeDraft(f.page, pace, opts('Oi, tudo?'))).toMatchObject({ verified: true });
    expect(retries).toBeGreaterThan(0);
  });

  it('a caixa termina diferente do pedido: verified false (nada é redigitado)', async () => {
    const f = fakeComposer();
    const { pace } = fakePace({
      onSleep: () => { if (f.box === 'Oi, Ana' && f.lastCall === 'text') f.box = 'Oi, Ana 🙂'; },
    });
    const r = await typeDraft(f.page, pace, opts('Oi, Ana'));
    expect(r).toMatchObject({ verified: false, typed: 7 });
    expect(replay(f.actions)).toBe('Oi, Ana');
  });

  it('ritmo normal: texto curto vai um caractere por inserção, com pausas humanas', async () => {
    const f = fakeComposer();
    const { pace, sleeps } = fakePace();
    const r = await typeDraft(f.page, pace, opts('Oi, tudo bem?'));
    expect(r).toMatchObject({ bursts: 13, verified: true });
    expect(f.inserts()).toHaveLength(13);
    expect(sleeps.length).toBeGreaterThanOrEqual(13);
    expect(Math.min(...sleeps)).toBeGreaterThanOrEqual(TYPING_PACE.charMs[0]);
    expect((r as { durationMs: number }).durationMs).toBeLessThan(5_000);
  });

  it('aba escondida (cada pausa custa 1 s): 600 caracteres terminam no prazo, em rajadas maiores e cortadas em fim de palavra', async () => {
    const words = ['amanhã', 'reunião', 'combinado', 'certo', 'depois', 'falamos', 'obrigado', 'até'];
    let text = '';
    for (let i = 0; text.length < 600; i++) text += words[i % words.length] + (i % 9 === 8 ? '.\n' : ' ');
    text = text.slice(0, 600).trimEnd();
    for (const seed of [1, 2, 3, 4, 5]) {
      const f = fakeComposer({ hidden: true });
      const { pace } = fakePace({ seed, cost: (ms) => Math.max(1000, ms) });
      const r = await typeDraft(f.page, pace, opts(text));
      expect(r).toMatchObject({ verified: true, tabHidden: true });
      expect(pace.now()).toBeLessThanOrEqual(TYPE_DRAFT_DEADLINE_MS);
      expect(f.box).toBe(text);
      expect(f.inserts().length).toBeLessThan(60);
      expect(f.inserts().some((s) => s.length > 5)).toBe(true);
      // Rajadas grandes terminam em espaço ou no fim da linha (nunca no meio de uma palavra, quando há espaço nelas).
      for (const s of f.inserts()) if (s.length > 1 && s.includes(' ')) expect(text.split('\n').some((l) => l.endsWith(s)) || s.endsWith(' ')).toBe(true);
    }
  });

  it('pausas que custam 1 s desde o começo, muitas linhas: termina no prazo, cada quebra ainda é um insertLineBreak', async () => {
    const text = Array.from({ length: 300 }, (_, i) => 'item ' + i).join('\n');
    const f = fakeComposer();
    const { pace } = fakePace({ cost: (ms) => Math.max(1000, ms) });
    const r = await typeDraft(f.page, pace, opts(text));
    expect(r).toMatchObject({ verified: true, lines: 300 });
    expect(pace.now()).toBeLessThanOrEqual(TYPE_DRAFT_DEADLINE_MS);
    expect(f.actions.filter((a) => a.kind === 'insertLineBreak')).toHaveLength(299);
    expect(f.box).toBe(text);
  });

  it('texto no tamanho máximo, aba visível: digita no orçamento de 20 s', async () => {
    const text = ('palavra ').repeat(DRAFT_TEXT_MAX / 8).slice(0, DRAFT_TEXT_MAX);
    const f = fakeComposer();
    const { pace } = fakePace();
    const r = await typeDraft(f.page, pace, opts(text));
    expect(r).toMatchObject({ verified: true });
    expect(pace.now()).toBeLessThanOrEqual(TYPE_DRAFT_BUDGET_MS + 3_000);
    expect(pace.now()).toBeLessThanOrEqual(TYPE_DRAFT_DEADLINE_MS);
  });

  it('as pausas antes da digitação comeram o prazo: DRAFT_NOT_STARTED, sem digitar', async () => {
    const f = fakeComposer();
    const { pace } = fakePace({ cost: () => 1000 });
    const r = await typeDraft(f.page, pace, opts('Oi', { deadlineMs: 4000 }));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_STARTED', message: expect.stringContaining('nada foi digitado') } });
    expect(f.inserts()).toEqual([]);
  });

  it('prazo duro: uma pausa de 1 min no meio (aba congelada) para a digitação antes da próxima inserção', async () => {
    const text = 'Bom dia, tudo certo?\nAté amanhã';
    const f = fakeComposer();
    let n = 0;
    const { pace } = fakePace({ cost: (ms) => (++n === 8 ? 60_000 : ms) });
    const r = await typeDraft(f.page, pace, opts(text));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('prazo') } });
    const typedBefore = f.inserts().join('');
    expect(typedBefore.length).toBeGreaterThan(0);
    expect(typedBefore.length).toBeLessThan(10);
    // Nenhuma inserção depois da pausa longa: o resto não foi digitado de uma vez. Sessão 4.5: o que era nosso foi apagado.
    expect(f.actions.at(-1)).toEqual({ kind: 'clear' });
    expect(f.box).toBe('');
    expect(f.actions.some((a) => a.kind === 'insertLineBreak')).toBe(false);
  });

  it('a conversa muda ou a caixa ganha texto logo depois do foco: CHAT_MISMATCH / DRAFT_EXISTS, sem digitar', async () => {
    const f = fakeComposer({ after: (a, ff) => { if (a.kind === 'focus') ff.header = 'Bruno Teste'; } });
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    expect(f.inserts()).toEqual([]);
    const g = fakeComposer({ after: (a, gg) => { if (a.kind === 'focus') gg.box = 'o'; } });
    expect(await typeDraft(g.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS' } });
    expect(g.inserts()).toEqual([]);
  });

  it('typed conta caracteres como o usuário vê (emoji composto = 1) e as quebras de linha', async () => {
    const f = fakeComposer();
    expect(await typeDraft(f.page, fakePace().pace, opts('a👍🏽\nb👨‍👩‍👧'))).toMatchObject({ typed: 5, lines: 2, verified: true });
  });

  it('o editor não trata a quebra de linha: para na hora (DRAFT_INTERRUPTED) e não digita mais nada', async () => {
    const f = fakeComposer();
    f.page.insertLineBreak = () => { f.actions.push({ kind: 'insertLineBreak' }); return false; };
    const r = await typeDraft(f.page, fakePace().pace, opts('Oi\nAté'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
    // Tenta de novo com o foco de volta (no máximo 2 vezes), nunca digita a segunda linha e apaga o que era nosso.
    expect(f.actions.filter((a) => a.kind === 'insertLineBreak')).toHaveLength(1 + DRAFT_REFOCUS_MAX);
    expect(f.actions.at(-1)).toEqual({ kind: 'clear' });
    expect(f.inserts()).toEqual(['O', 'i']);
  });

  it('sessão 4.5 (desde a 2.7, só com emojiConversion): o WhatsApp troca emoticons por emoji na hora ("<3", ":)"): a digitação segue, termina verified e o clear_draft apaga', async () => {
    // Como o WhatsApp: logo depois de cada inserção, os emoticons da tabela viram emoji na caixa.
    const f = fakeComposer({ after: (a, ff) => { if (a.kind === 'insertText') ff.box = canonicalDraft(ff.box); } });
    const text = 'Oi <3 tudo :) bem';
    const r = await typeDraft(f.page, fakePace().pace, opts(text, { emojiConversion: true }));
    expect(r).toMatchObject({ verified: true });
    expect(r).not.toHaveProperty('swapsReverted');
    expect(f.box).toBe('Oi \u{2764} tudo \u{1F642} bem');
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
    expect(await clearDraft(f.page, fakePace().pace, { chat: 'Ana Exemplo', text })).toEqual({ cleared: true });
    expect(f.box).toBe('');
    // Outra troca (um emoji que não é o do emoticon) não passa: para e não apaga o que não é nosso.
    const g = fakeComposer({ after: (a, gg) => { if (a.kind === 'insertText') gg.box = gg.box.replace('<3', '\u{1F60D}'); } });
    expect(await typeDraft(g.page, fakePace().pace, opts('Oi <3 tudo', { emojiConversion: true }))).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('o texto da caixa mudou') } });
    expect(g.actions.some((a) => a.kind === 'clear')).toBe(false);
  });

  it('sessão 4.5: o foco sai da caixa no meio com o texto intacto: volta o foco como uma pessoa e termina verified', async () => {
    const f = fakeComposer();
    const insert = f.page.insertText.bind(f.page);
    let calls = 0;
    // A 4ª inserção é recusada uma vez (o foco tinha saído); a caixa continua só com o nosso texto.
    f.page.insertText = (s) => (++calls === 4 ? false : insert(s));
    const r = await typeDraft(f.page, fakePace().pace, opts('Olá, tudo bem?'));
    expect(r).toMatchObject({ verified: true });
    expect(f.box).toBe('Olá, tudo bem?');
    expect(f.actions.filter((a) => a.kind === 'focus')).toHaveLength(2);
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
  });

  it('sessão 4.5: a conversa troca durante o refoco: para (a conversa mudou), não digita mais e não apaga nada', async () => {
    // O foco sai na 4ª inserção; no clique de volta na caixa, outra conversa já está aberta.
    const f = fakeComposer({ after: (a, ff) => { if (a.kind === 'focus' && ff.inserts().length === 3) ff.header = 'Bruno Teste'; } });
    const insert = f.page.insertText.bind(f.page);
    let calls = 0;
    f.page.insertText = (s) => (++calls === 4 ? false : insert(s));
    const r = await typeDraft(f.page, fakePace().pace, opts('Olá, tudo bem?'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringMatching(/a conversa aberta mudou.*3 de 14.*não foi tocada/) } });
    expect(f.inserts()).toEqual(['O', 'l', 'á']);
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
    // O foco inicial e o refoco; nenhum foco a mais para apagar (outra conversa aberta).
    expect(f.actions.filter((a) => a.kind === 'focus')).toHaveLength(2);
    expect(f.actions.at(-1)).toEqual({ kind: 'focus' });
  });

  it('sessão 4.5: o foco sai e a caixa ganhou outro texto: para (o texto mudou) e não apaga o que não é nosso', async () => {
    const f = fakeComposer();
    const insert = f.page.insertText.bind(f.page);
    let calls = 0;
    f.page.insertText = (s) => {
      if (++calls === 4) {
        f.box += 'X';
        return false;
      }
      return insert(s);
    };
    const r = await typeDraft(f.page, fakePace().pace, opts('Olá, tudo bem?'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringMatching(/o texto da caixa mudou.*não mexi nele/) } });
    expect(f.box).toBe('OláX');
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
    expect(f.actions.filter((a) => a.kind === 'focus')).toHaveLength(1);
  });

  it('sessão 4.5: o foco sai logo depois de uma quebra de linha: não refoca (o cursor ficaria antes dela), para e apaga o que era nosso', async () => {
    const f = fakeComposer();
    const insert = f.page.insertText.bind(f.page);
    f.page.insertText = (s) => (f.box.endsWith('\n') ? false : insert(s));
    const r = await typeDraft(f.page, fakePace().pace, opts('Oi\nAté'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('foi apagado') } });
    expect(f.actions.filter((a) => a.kind === 'focus')).toHaveLength(2);
    expect(f.box).toBe('');
  });

  it('CRLF vira quebra de linha (insertLineBreak)', async () => {
    const f = fakeComposer();
    expect(await typeDraft(f.page, fakePace().pace, opts('a\r\nb\rc'))).toMatchObject({ lines: 3, verified: true });
    expect(f.box).toBe('a\nb\nc');
  });
});

describe('teclas e texto', () => {
  it('dispatchEditInput só aceita insertLineBreak e deleteContentBackward e devolve se o editor tratou', () => {
    document.body.innerHTML = '<div id="box" contenteditable="true"></div>';
    const box = document.getElementById('box')!;
    const seen: string[] = [];
    let handle = true;
    box.addEventListener('beforeinput', (e) => { seen.push((e as InputEvent).inputType); if (handle) e.preventDefault(); });
    for (const bad of ['insertParagraph', 'insertText', 'deleteContentForward', 'insertFromPaste', '']) {
      expect(() => dispatchEditInput(box, bad as 'insertLineBreak'), bad).toThrow();
    }
    expect(seen).toEqual([]);
    expect(dispatchEditInput(box, 'insertLineBreak')).toBe(true);
    expect(dispatchEditInput(box, 'deleteContentBackward')).toBe(true);
    handle = false;
    expect(dispatchEditInput(box, 'insertLineBreak')).toBe(false);
    expect(seen).toEqual(['insertLineBreak', 'deleteContentBackward', 'insertLineBreak']);
  });

  it('burstEnd corta em fim de palavra quando a rajada tem mais de um caractere', () => {
    const line = graphemes('bom dia pessoal');
    expect(burstEnd(line, 0, 1)).toBe(1);
    expect(burstEnd(line, 0, 6)).toBe(4); // "bom "
    expect(burstEnd(line, 0, 4)).toBe(4);
    expect(burstEnd(line, 4, 20)).toBe(15);
    expect(burstEnd(graphemes('abcdefgh'), 0, 3)).toBe(3); // sem espaço: corta onde der
  });

  it('graphemes não parte emoji composto; comparableDraft ignora o que não se vê', () => {
    expect(graphemes('a👍🏽b')).toEqual(['a', '👍🏽', 'b']);
    expect(comparableDraft('a\r\nb\xa0c\u{200e}❤\u{fe0f}')).toBe(comparableDraft('a\nb c❤'));
  });
});

describe('clearDraft', () => {
  it('apaga só o rascunho exato, na conversa certa', async () => {
    const f = fakeComposer({ box: 'Oi, Ana\nAté já' });
    expect(await clearDraft(f.page, fakePace().pace, { chat: 'Ana Exemplo', text: 'Oi, Ana\r\nAté já' })).toEqual({ cleared: true });
    expect(f.actions).toEqual([{ kind: 'focus' }, { kind: 'clear' }]);
    expect(f.box).toBe('');
  });

  it('texto diferente (o usuário mexeu): DRAFT_MISMATCH e nada é tocado', async () => {
    for (const box of ['Oi, Ana!', 'Oi, An', '', 'Oi, Ana e mais']) {
      const f = fakeComposer({ box });
      expect(await clearDraft(f.page, fakePace().pace, { chat: 'Ana Exemplo', text: 'Oi, Ana' })).toMatchObject({ ok: false, error: { code: 'DRAFT_MISMATCH' } });
      expect(f.actions).toEqual([]);
      expect(f.box).toBe(box);
    }
  });

  it('outra conversa: CHAT_MISMATCH; mudou entre o foco e o apagar: não apaga', async () => {
    const f = fakeComposer({ header: 'Bruno Teste', box: 'Oi' });
    expect(await clearDraft(f.page, fakePace().pace, { chat: 'Ana Exemplo', text: 'Oi' })).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    const g = fakeComposer({ box: 'Oi', after: (a, gg) => { if (a.kind === 'focus') gg.box = 'Oi!'; } });
    expect(await clearDraft(g.page, fakePace().pace, { chat: 'Ana Exemplo', text: 'Oi' })).toMatchObject({ ok: false, error: { code: 'DRAFT_MISMATCH' } });
    expect(g.actions).toEqual([{ kind: 'focus' }]);
    expect(g.box).toBe('Oi!');
  });
});

describe('typeDraft e a citação pendente (sessão 2.4)', () => {
  const MSG_A: RawMessage = {
    id: 'A1', mounted: true, dir: 'in', firstOfSeq: true, bubbleAuthor: null, preAuthor: 'Ana Exemplo', time: '10:00', date: null,
    text: 'Pode ser na quinta?', truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null,
  };
  const STRIP_A: Quoted = { author: 'Ana Exemplo', text: 'Pode ser na quinta?' };
  const STRIP_OTHER: Quoted = { fromMe: true, text: 'Outra mensagem' };

  it('sem quote e sem citação: digita e devolve quoting: false', async () => {
    const f = fakeComposer();
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ verified: true, quoting: false });
  });

  it('sem quote, com uma citação pendente (do usuário): QUOTE_PENDING sem nenhuma ação, nem foco', async () => {
    const f = fakeComposer({ quote: STRIP_OTHER });
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING', message: expect.stringContaining('nada foi digitado') } });
    expect(f.actions).toEqual([]);
  });

  it('a citação aparece na pausa antes do clique: QUOTE_PENDING sem foco; logo depois do foco: QUOTE_PENDING sem digitar', async () => {
    const f = fakeComposer();
    const { pace } = fakePace({ onSleep: () => { f.quote = STRIP_OTHER; } });
    expect(await typeDraft(f.page, pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING' } });
    expect(f.actions).toEqual([]);
    const g = fakeComposer({ after: (a, gg) => { if (a.kind === 'focus') gg.quote = STRIP_OTHER; } });
    expect(await typeDraft(g.page, fakePace().pace, opts('Oi'))).toMatchObject({ ok: false, error: { code: 'QUOTE_PENDING' } });
    expect(g.actions).toEqual([{ kind: 'focus' }]);
  });

  it('com quote e a citação certa: digita e devolve quoting com a mensagem citada', async () => {
    const f = fakeComposer({ quote: STRIP_A, messages: { A1: MSG_A } });
    const r = await typeDraft(f.page, fakePace().pace, opts('Combinado', { quote: 'A1' }));
    expect(r).toMatchObject({ verified: true, quoting: { id: 'A1', author: 'Ana Exemplo', text: 'Pode ser na quinta?' } });
    expect(f.box).toBe('Combinado');
  });

  it('com quote: sem citação, citação de outra mensagem ou mensagem fora da tela dão QUOTE_MISMATCH sem nenhuma ação', async () => {
    const cases: [FakeOptions, string][] = [
      [{ messages: { A1: MSG_A } }, 'não está na caixa'],
      [{ quote: STRIP_OTHER, messages: { A1: MSG_A } }, 'não confere'],
      [{ quote: STRIP_A }, 'montada'],
    ];
    for (const [o, msg] of cases) {
      const f = fakeComposer(o);
      expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { quote: 'A1' }))).toMatchObject({ ok: false, error: { code: 'QUOTE_MISMATCH', message: expect.stringContaining(msg) } });
      expect(f.actions).toEqual([]);
    }
  });

  it('a citação aparece, some ou muda no meio da digitação: DRAFT_INTERRUPTED', async () => {
    const changes: [FakeOptions, (f: Fake) => void][] = [
      [{}, (f) => { f.quote = STRIP_OTHER; }],
      [{ quote: STRIP_A, messages: { A1: MSG_A } }, (f) => { f.quote = null; }],
      [{ quote: STRIP_A, messages: { A1: MSG_A } }, (f) => { f.quote = { ...STRIP_A, text: 'Outra' }; }],
    ];
    for (const [o, change] of changes) {
      let n = 0;
      const f = fakeComposer({ ...o, after: (a, ff) => { if (a.kind === 'insertText' && ++n === 3) change(ff); } });
      const r = await typeDraft(f.page, fakePace().pace, opts('Olá, tudo bem?', o.quote ? { quote: 'A1' } : {}));
      expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
      expect(f.inserts().length).toBe(3);
    }
  });

  it('a citação aparece na conferência final (depois de todo o texto): verified false, quoting como antes; nada é corrigido', async () => {
    const f = fakeComposer();
    // A pausa da conferência final é a única de 150–350 ms com o texto inteiro na caixa ('Oi' não tem pausa de palavra).
    const { pace } = fakePace({ onSleep: (ms) => { if (f.box === 'Oi' && ms >= TYPING_PACE.settleMs[0] && ms <= TYPING_PACE.settleMs[1]) f.quote = STRIP_OTHER; } });
    expect(await typeDraft(f.page, pace, opts('Oi'))).toMatchObject({ verified: false, quoting: false });
    expect(f.box).toBe('Oi');
  });
});

// ---------------------------------------------------------------------------------------------
// A página de verdade (jsdom), com um execCommand falso que edita o DOM como o Lexical
// ---------------------------------------------------------------------------------------------

const MANAGED_EMPTY = '<p dir="auto" class="selectable-text copyable-text"><br data-lexical-managed-linebreak="true"></p>';

interface Recorded {
  type: string;
  key?: string;
  inputType?: string;
  inButton: boolean;
  inBox: boolean;
}

describe('domComposerPage (fixture)', () => {
  let commands: string[];
  let events: Recorded[];
  const box = (): HTMLElement => queryFirst(document, COMPOSER_SELECTORS.input) as HTMLElement;

  /** O último parágrafo da caixa, sem o br gerenciado do Lexical (linha vazia). */
  const lastParagraph = (editable: Element): Element => {
    let p = editable.lastElementChild;
    if (!p) {
      p = document.createElement('p');
      editable.appendChild(p);
    }
    p.querySelector('br[data-lexical-managed-linebreak]')?.remove();
    return p;
  };

  /**
   * execCommand falso, como o do Chrome: só insertText funciona (sem beforeinput: o Chrome não dispara; o Lexical pega a mudança
   * pelo DOM). Qualquer outro comando fica registrado e não faz nada.
   */
  function fakeExecCommand(command: string, _ui?: boolean, value?: string): boolean {
    commands.push(command);
    const editable = document.activeElement?.closest('[contenteditable="true"]');
    if (!editable || command !== 'insertText') return false;
    lastParagraph(editable).appendChild(document.createTextNode(value ?? ''));
    editable.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }));
    return true;
  }

  /** Lexical falso: trata o beforeinput de quebra de linha e de apagar na caixa (preventDefault), se lexicalHandles. */
  let lexicalHandles = true;
  const fakeLexical = (e: Event): void => {
    const editable = e.target instanceof Element ? e.target.closest('[contenteditable="true"]') : null;
    if (!lexicalHandles || !editable || !(e instanceof InputEvent)) return;
    if (e.inputType === 'insertLineBreak') {
      lastParagraph(editable).appendChild(document.createElement('br'));
      e.preventDefault();
    } else if (e.inputType === 'deleteContentBackward') {
      editable.innerHTML = MANAGED_EMPTY;
      e.preventDefault();
    }
  };

  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    // Sem não lidas abaixo da tela (a fixture tem o botão com 2).
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    commands = [];
    events = [];
    lexicalHandles = true;
    (document as unknown as { execCommand: typeof fakeExecCommand }).execCommand = fakeExecCommand;
    document.addEventListener('beforeinput', fakeLexical);
    const listener = (e: Event): void => {
      const t = e.target instanceof Element ? e.target : null;
      events.push({
        type: e.type,
        ...(e instanceof KeyboardEvent ? { key: e.key } : {}),
        ...(e instanceof InputEvent ? { inputType: e.inputType } : {}),
        inButton: t?.closest('button, [role="button"]') !== null && t !== null,
        inBox: t !== null && box().contains(t),
      });
    };
    for (const type of ['keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'submit']) {
      window.addEventListener(type, listener, true);
    }
    return () => {
      document.removeEventListener('beforeinput', fakeLexical);
      for (const type of ['keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'submit']) {
        window.removeEventListener(type, listener, true);
      }
    };
  });

  const neverSends = (): void => {
    expect(events.filter((e) => e.key === 'Enter')).toEqual([]);
    expect(events.filter((e) => e.type === 'keypress')).toEqual([]);
    // Nenhum evento de tecla ao digitar (sessão 0.5): o texto entra só pelo execCommand.
    expect(events.filter((e) => e.type === 'keydown' || e.type === 'keyup')).toEqual([]);
    expect(events.filter((e) => e.inputType === 'insertParagraph')).toEqual([]);
    expect(commands).not.toContain('insertParagraph');
    expect(events.filter((e) => e.inButton)).toEqual([]);
    expect(events.filter((e) => e.type === 'submit')).toEqual([]);
    // Todo evento de mouse e de tecla vai para a caixa de texto (nunca para o botão de voz, anexar, emoji ou enviar).
    expect(events.filter((e) => !e.inBox)).toEqual([]);
  };

  it('texto por execCommand insertText, quebra de linha por beforeinput insertLineBreak; sem Enter, sem botão, sem envio', async () => {
    const text = 'Oi, Ana!\nAté amanhã 😀\n\nAbraço';
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text }, fakePace().pace);
    expect(r).toMatchObject({ chat: 'Ana Exemplo', verified: true, lines: 4, typed: graphemes(text).length });
    expect(readComposerText(box())).toBe(text);
    expect(new Set(commands)).toEqual(new Set(['insertText']));
    expect(events.filter((e) => e.type === 'beforeinput').map((e) => e.inputType)).toEqual(['insertLineBreak', 'insertLineBreak', 'insertLineBreak']);
    expect(events.some((e) => e.type === 'click' && e.inBox)).toBe(true);
    expect(events.filter((e) => e.type === 'beforeinput').map((e) => e.inputType)).toContain('insertLineBreak');
    neverSends();
  });

  it('não lidas abaixo da tela, outra conversa, caixa com texto: nenhum evento sai', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    expect(await answerTypeDraft(document, { chat: 'Bruno Teste', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    box().innerHTML = '<p>meu rascunho</p>';
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS' } });
    expect(readComposerText(box())).toBe('meu rascunho');
    expect(events).toEqual([]);
    expect(commands).toEqual([]);
    expect(document.activeElement).not.toBe(box());
  });

  it('foco fora da caixa no meio da digitação: para (nada cai em outro campo)', async () => {
    const search = document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement;
    // O foco sai depois de alguns caracteres já digitados.
    const { pace } = fakePace({ onSleep: () => { if (readComposerText(box()).length >= 3) search.focus(); } });
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Olá, tudo bem com você?' }, pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('perdeu o foco') } });
    expect(search.value).toBe('');
    // Sessão 4.5: o foco volta no máximo 2 vezes; roubado de novo, para e apaga o que era nosso (a caixa tinha só ele).
    expect(readComposerText(box())).toBe('');
    expect(events.filter((e) => e.type === 'beforeinput').map((e) => e.inputType)).toEqual(['deleteContentBackward']);
    neverSends();
  });

  it('sessão 4.5: o foco sai uma vez no meio da digitação: volta com um clique na caixa e termina verified', async () => {
    const search = document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement;
    let stolen = false;
    const { pace } = fakePace({ onSleep: () => { if (!stolen && readComposerText(box()).length >= 3) { stolen = true; search.focus(); } } });
    const text = 'Olá, tudo bem com você?';
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text }, pace);
    expect(r).toMatchObject({ verified: true });
    expect(readComposerText(box())).toBe(text);
    expect(search.value).toBe('');
    expect(events.filter((e) => e.type === 'click' && e.inBox)).toHaveLength(2);
    neverSends();
  });

  it('o editor não trata o beforeinput da quebra de linha: para e não digita mais nada', async () => {
    lexicalHandles = false;
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi\nAté' }, fakePace().pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
    expect(commands).toEqual(['insertText', 'insertText']);
    // A quebra sem tratamento é tentada de novo com o foco de volta (no máximo 2 vezes) e nada mais é digitado; o editor também não
    // trata o apagar (tentado duas vezes, sessão 4.10), então o que era nosso fica e a mensagem diz isso.
    expect(events.filter((e) => e.type === 'beforeinput').map((e) => e.inputType))
      .toEqual(['insertLineBreak', 'insertLineBreak', 'insertLineBreak', 'deleteContentBackward', 'deleteContentBackward']);
    expect(readComposerText(box())).toBe('Oi');
    expect(r).toMatchObject({ error: { message: expect.stringContaining('Tentei apagar') } });
    neverSends();
  });

  it('clear_draft: o editor não trata o apagar: COMPOSER_NOT_FOUND e o texto fica', async () => {
    await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace);
    lexicalHandles = false;
    expect(await answerClearDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'COMPOSER_NOT_FOUND' } });
    expect(readComposerText(box())).toBe('Oi');
  });

  it('clear_draft apaga só o nosso rascunho', async () => {
    await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi\nAté' }, fakePace().pace);
    expect(await answerClearDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'DRAFT_MISMATCH' } });
    expect(readComposerText(box())).toBe('Oi\nAté');
    expect(await answerClearDraft(document, { chat: 'Ana Exemplo', text: 'Oi\nAté' }, fakePace().pace)).toEqual({ cleared: true });
    expect(readComposerText(box())).toBe('');
    expect(box().innerHTML).toBe(MANAGED_EMPTY);
    expect(events.filter((e) => e.type === 'beforeinput').map((e) => e.inputType)).toEqual(['insertLineBreak', 'deleteContentBackward']);
    neverSends();
  });

  it('erros: parâmetros inválidos e nenhuma conversa aberta', async () => {
    const p = fakePace().pace;
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'x'.repeat(DRAFT_TEXT_MAX + 1) }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'a\tb' }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: '   \n ' }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerTypeDraft(document, { text: 'Oi' }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerClearDraft(document, {}, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.querySelector('#main')!.remove();
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, p)).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
    expect(events).toEqual([]);
  });

  it('sem caixa de texto na conversa: COMPOSER_NOT_FOUND', async () => {
    document.querySelector('#main footer')!.remove();
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'COMPOSER_NOT_FOUND' } });
    expect(events).toEqual([]);
  });

  it('uma operação por aba: type_draft no meio de um list_chats devolve BUSY', async () => {
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const list = answerListChats(document, {}, { ...fakePace().pace, sleep: () => gate });
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await list;
    expect(commands).toEqual([]);
  });
});

describe('código-fonte do draft.ts', () => {
  const code = draftSource;
  it('nunca usa insertParagraph, a tecla Enter, keypress, submit ou partes internas do WhatsApp', () => {
    expect(code).not.toContain('insertParagraph');
    expect(code).not.toMatch(/['"`]Enter['"`]/);
    expect(code).not.toMatch(/key(Code)?:\s*13/);
    expect(code).not.toContain('keypress');
    expect(code).not.toMatch(/submit/i);
    expect(code).not.toMatch(/\.click\(/);
    expect(code).not.toMatch(/__lexical|window\.Store|webpack|wa-js/i);
  });

  it('só o dispatchEditInput cria eventos, e nenhum de tecla (sessão 0.5); o execCommand só insere texto', () => {
    expect(code.match(/dispatchEvent\(/g)).toHaveLength(1);
    expect(code.match(/new Ctor\(/g)).toHaveLength(1);
    expect(code).not.toMatch(/KeyboardEvent|dispatchCharKey/);
    const commands = [...code.matchAll(/execCommand\('([^']+)'/g)].map((m) => m[1]);
    expect(new Set(commands)).toEqual(new Set(['insertText']));
    expect(code).not.toMatch(/execCommand\([^'"]/);
    // Os únicos inputType que saem são os dois aceitos pelo dispatchEditInput.
    const inputTypes = [...code.matchAll(/dispatchEditInput\(\w+, '([^']+)'\)/g)].map((m) => m[1]);
    expect(new Set(inputTypes)).toEqual(new Set(['insertLineBreak', 'deleteContentBackward']));
  });
});

describe('sessão 4.5: type_draft e clear_draft com emoji no nome (o FE0F só no title da lista)', () => {
  const HEAD = 'Ana Exemplo \u{2764}';
  const LIST = 'Ana Exemplo \u{2764}\u{fe0f}';

  it('o cabeçalho sem o FE0F e a conversa pedida com ele (ou o contrário): digita, sem CHAT_MISMATCH', async () => {
    for (const [header, chat] of [[HEAD, LIST], [LIST, HEAD], [HEAD, HEAD]] as const) {
      const f = fakeComposer({ header });
      expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { chat }))).toMatchObject({ verified: true });
    }
  });

  it('outro emoji, nenhum emoji, maiúscula ou acento diferente: CHAT_MISMATCH sem nenhuma ação', async () => {
    for (const header of ['Ana Exemplo \u{1f499}', 'Ana Exemplo', 'ana exemplo \u{2764}', 'Âna Exemplo \u{2764}']) {
      const f = fakeComposer({ header });
      expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { chat: LIST }))).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
      expect(f.actions).toEqual([]);
    }
  });

  it('clear_draft: o mesmo nome a menos do FE0F apaga; outro emoji não', async () => {
    const f = fakeComposer({ header: HEAD, box: 'Oi' });
    expect(await clearDraft(f.page, fakePace().pace, { chat: LIST, text: 'Oi' })).toMatchObject({ cleared: true });
    const g = fakeComposer({ header: 'Ana Exemplo \u{1f499}', box: 'Oi' });
    expect(await clearDraft(g.page, fakePace().pace, { chat: LIST, text: 'Oi' })).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    expect(g.box).toBe('Oi');
  });
});

describe('typeDraft no meio de uma sequência (sessão 4.13)', () => {
  it('alguém respondeu antes de começar: nada é tocado', async () => {
    const f = fakeComposer();
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { moved: () => true }))).toMatchObject({ ok: false, error: { code: 'SEQUENCE_INTERRUPTED' } });
    expect(f.actions).toEqual([]);
  });

  it('alguém respondeu nas pausas antes do primeiro caractere: nada é digitado', async () => {
    const f = fakeComposer();
    const moved = () => f.actions.length > 0;
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { moved }))).toMatchObject({ ok: false, error: { code: 'SEQUENCE_INTERRUPTED' } });
    expect(f.inserts()).toEqual([]);
  });

  it('ninguém respondeu: digita', async () => {
    const f = fakeComposer();
    expect(await typeDraft(f.page, fakePace().pace, opts('Oi', { moved: () => false }))).toMatchObject({ verified: true });
  });
});
