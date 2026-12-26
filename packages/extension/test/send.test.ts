// @vitest-environment jsdom
import { SEND_DRAFT_DEADLINE_MS } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatListItem } from '@zap/shared';
import { BASELINE_MAX_AGE_MS, markOpened, noteBaseline, noteOpenMark, readLastMessageId, takeBaseline } from '../src/baseline';
import type { Baseline } from '../src/baseline';
import { answerListChats } from '../src/chatlist';
import { answerTypeDraft } from '../src/draft';
import type { Pace } from '../src/chatlist';
import type { Quoted, RawMessage } from '../src/messages';
import { COMPOSER_SELECTORS, queryFirst, readComposerText, suggestionsOpen } from '../src/selectors';
import { SEND_ENTER_RESERVE_MS, SEND_PACE, answerSendDraft, isSentBubble, pressEnter, sendDraft } from '../src/send';
import type { SendPage } from '../src/send';
import { insertQuoteStrip } from './fixtures/quote-2026-12';
import { CHAT_ROWS, HEADER_EMOJI_ALT, LIST_EMOJI, MESSAGES, WHATSAPP_APP_HTML, chatRow, emojiHeaderTitle, messageRow } from './fixtures/whatsapp-2026-12';
import { readMessageRow } from '../src/messages';

// Vite junta os arquivos na hora do teste (import.meta.glob); o TypeScript só precisa da forma.
declare global {
  interface ImportMeta {
    glob(pattern: string, opts: { query: '?raw'; import: 'default'; eager: true }): Record<string, string>;
  }
}
const SOURCES = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });

const CHAT = 'Ana Exemplo';
const TEXT = 'Oi, Ana! Pode ser na quinta às 10h?';

/** Uma mensagem lida, como o readMountedMessages devolve. */
const raw = (id: string, o: Partial<RawMessage> = {}): RawMessage => ({
  id, mounted: true, dir: 'in', firstOfSeq: false, bubbleAuthor: null, preAuthor: null, time: '09:00', date: null, text: 'oi',
  truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null, ...o,
});

interface FakeOptions {
  header?: string | null;
  box?: string;
  unread?: number | null;
  composer?: boolean;
  hidden?: boolean;
  quote?: Quoted | null;
  focused?: boolean;
  focusOk?: boolean;
  enterOk?: boolean;
  /** O que o WhatsApp faz no Enter: esvazia a caixa (padrão) e põe a mensagem enviada no fim (padrão). */
  clearsBox?: boolean;
  appends?: RawMessage | null;
  messages?: RawMessage[];
  /** Linhas montadas da lista de conversas (padrão: nenhuma, como se a linha não estivesse montada). */
  rows?: ChatListItem[];
  /** Sugestões abertas (sessão 4.11), e se o Escape as fecha (padrão: sim). */
  suggestions?: boolean;
  escapeCloses?: boolean;
}

interface Fake {
  page: SendPage;
  box: string;
  header: string | null;
  quote: Quoted | null;
  unread: number | null;
  messages: RawMessage[];
  rows: ChatListItem[];
  enters: number;
  focusClicks: number;
  suggestions: boolean;
  escapes: number;
  /** As leituras da página desde a última pausa; readsAtEnter: as que vieram logo antes do Enter. */
  readsSinceSleep: string[];
  readsAtEnter: string[] | null;
}

/** Página falsa: a caixa é uma string; o Enter esvazia a caixa e põe a mensagem no fim, como o WhatsApp. */
function fakeSendPage(o: FakeOptions = {}): Fake {
  const f: Fake = {
    page: undefined as unknown as SendPage,
    box: o.box ?? TEXT,
    header: o.header === undefined ? CHAT : o.header,
    quote: o.quote ?? null,
    unread: o.unread ?? null,
    messages: o.messages ?? [raw('M1'), raw('M2', { dir: 'out', text: 'Vi sim' })],
    rows: o.rows ?? [],
    enters: 0,
    focusClicks: 0,
    suggestions: o.suggestions ?? false,
    escapes: 0,
    readsSinceSleep: [],
    readsAtEnter: null,
  };
  let focused = o.focused ?? true;
  const read = <T>(what: string, v: T): T => (f.readsSinceSleep.push(what), v);
  f.page = {
    headerTitle: () => read('header', f.header),
    isHidden: () => o.hidden ?? false,
    unreadBelow: () => read('unread', f.unread),
    hasComposer: () => o.composer ?? true,
    text: () => read('text', f.box),
    pendingQuote: () => read('quote', f.quote),
    messages: () => read('messages', f.messages.slice()),
    message: (id) => read('message', f.messages.find((m) => m.id === id && m.mounted) ?? null),
    listRows: () => read('rows', f.rows.slice()),
    focused: () => focused,
    async focus() {
      f.focusClicks++;
      focused = o.focusOk ?? true;
      return focused;
    },
    suggestionsOpen: () => read('suggestions', f.suggestions),
    dismissSuggestions() {
      f.escapes++;
      if (o.escapeCloses ?? true) f.suggestions = false;
    },
    pressEnter() {
      if (o.enterOk === false) return false;
      f.enters++;
      f.readsAtEnter = f.readsSinceSleep.slice();
      if (o.clearsBox ?? true) f.box = '';
      const sent = o.appends === undefined ? raw('NEW1', { dir: 'out', text: TEXT }) : o.appends;
      if (sent) f.messages.push(sent);
      return true;
    },
  };
  return f;
}

/** Relógio falso: cada pausa custa o pedido (ou o que cost disser); onSleep simula alguém mexendo na tela durante a pausa. */
function fakePace(o: { seed?: number; cost?: (ms: number) => number; onSleep?: (ms: number, n: number) => void; fake?: Fake } = {}) {
  let now = 0;
  let s = o.seed ?? 7;
  const sleeps: number[] = [];
  const pace: Pace = {
    sleep: async (ms) => {
      sleeps.push(ms);
      if (o.fake) o.fake.readsSinceSleep = [];
      o.onSleep?.(ms, sleeps.length);
      now += o.cost ? o.cost(ms) : ms;
    },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return { pace, sleeps };
}

/** A linha de base que o type_draft anotou: desta conversa, agora (relógio falso em 0), com a última mensagem M2. */
const BASE: Baseline = { chat: CHAT, lastId: 'M2', at: 0 };
const opts = (extra: object = {}) => ({ chat: CHAT, text: TEXT, quoting: false, baseline: BASE, ...extra });
const row = (name: string, extra: Partial<ChatListItem> = {}): ChatListItem => ({ name, time: '10:42', preview: 'oi', ...extra });
const QUOTE: Quoted = { author: 'Ana Exemplo', text: 'Mandei ontem à noite.' };
/** A mensagem que QUOTE cita (Q1) e a conversa com ela montada; a última continua M2 (a linha de base). */
const QMSG = raw('Q1', { text: 'Mandei ontem à noite.', preAuthor: 'Ana Exemplo' });
const withQuoted = (): RawMessage[] => [QMSG, raw('M1'), raw('M2', { dir: 'out', text: 'Vi sim' })];
const quoting = (extra: object = {}) => opts({ quoting: true, quote: 'Q1', ...extra });

/** Nenhuma mensagem de erro repete o texto aprovado nem o nome da conversa. */
const noContent = (r: unknown): void => {
  const s = JSON.stringify(r);
  expect(s).not.toContain(TEXT);
  expect(s).not.toContain('quinta');
  expect(s).not.toContain(CHAT);
};

describe('sendDraft (página falsa)', () => {
  it('caminho feliz: confere, pausa de pessoa, UM Enter, a caixa esvazia e a mensagem nova aparece (verified)', async () => {
    const f = fakeSendPage();
    const { pace, sleeps } = fakePace({ fake: f });
    const r = await sendDraft(f.page, pace, opts());
    // Sessão 4.13: com o id da mensagem que saiu (a seguinte de uma sequência só sai se ela ainda for a última).
    expect(r).toEqual({ chat: CHAT, sent: true, verified: true, durationMs: expect.any(Number), lastId: 'NEW1' });
    expect(f.enters).toBe(1);
    expect(f.focusClicks).toBe(0);
    // A pausa de conferir, entre 0,6 e 1,6 s; depois do Enter a caixa já estava vazia: nenhuma outra pausa.
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(SEND_PACE.pauseMs[0]);
    expect(sleeps[0]).toBeLessThanOrEqual(SEND_PACE.pauseMs[1]);
  });

  it('logo antes do Enter, sem pausa no meio, relê cabeçalho, caixa, citação, não lidas e mensagens', async () => {
    const f = fakeSendPage();
    await sendDraft(f.page, fakePace({ fake: f }).pace, opts());
    expect(new Set(f.readsAtEnter)).toEqual(new Set(['header', 'text', 'quote', 'unread', 'rows', 'messages', 'suggestions']));
  });

  it('a comparação da caixa é a do type_draft (NBSP, seletor de variação de emoji): confere e envia', async () => {
    const text = 'Até já 👍\u{FE0F} ok';
    const f = fakeSendPage({ box: 'Até\xa0já 👍 ok', appends: raw('NEW1', { dir: 'out', text: 'Até já 👍 ok' }) });
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text }));
    expect(r).toMatchObject({ sent: true, verified: true });
    expect(f.enters).toBe(1);
  });

  const mismatches: [string, FakeOptions, object?][] = [
    ['outra conversa', { header: 'Bruno Teste' }],
    ['sem conversa no cabeçalho', { header: null }],
    ['sem caixa de texto', { composer: false }],
    ['caixa vazia', { box: '' }],
    ['texto a mais', { box: TEXT + ' ' }],
    ['texto a mais (outra linha)', { box: TEXT + '\nP.S.' }],
    ['texto a menos', { box: TEXT.slice(0, -1) }],
    ['texto diferente', { box: TEXT.replace('quinta', 'sexta') }],
    ['citação pedida e ausente', { messages: withQuoted() }, { quoting: true, quote: 'Q1' }],
    ['citação de outra mensagem (a pendente não é a da mensagem aprovada)', { quote: QUOTE, messages: withQuoted() }, { quoting: true, quote: 'M1' }],
    ['a mensagem citada não está montada', { quote: QUOTE, messages: [raw('Q1', { mounted: false }), raw('M1'), raw('M2')] }, { quoting: true, quote: 'Q1' }],
    ['a mensagem citada não está na conversa', { quote: QUOTE }, { quoting: true, quote: 'Q9' }],
    ['citação de uma mensagem minha e a aprovada é de outra pessoa', { quote: { fromMe: true, text: 'Mandei ontem à noite.' }, messages: withQuoted() }, { quoting: true, quote: 'Q1' }],
    ['quoting sem o id da mensagem citada', { quote: QUOTE, messages: withQuoted() }, { quoting: true }],
    ['id da mensagem citada sem quoting', { messages: withQuoted() }, { quote: 'Q1' }],
    ['citação pendente sem ter sido pedida', { quote: QUOTE }],
    ['não lidas abaixo da tela', { unread: 2 }],
    ['sem conseguir o foco', { focused: false, focusOk: false }],
    ['a linha da conversa na lista tem não lidas', { rows: [row('Bruno Teste'), row(CHAT, { unread: 2 })] }],
    ['a linha da conversa na lista está marcada como não lida', { rows: [row(CHAT, { markedUnread: true })] }],
    ['uma homônima (sem acento/maiúsculas) na lista tem não lidas', { rows: [row(CHAT), row('ana exemplo', { unread: 1 })] }],
    ['sem linha de base', {}, { baseline: null }],
    ['linha de base velha', {}, { baseline: { ...BASE, at: -BASELINE_MAX_AGE_MS } }],
    ['linha de base do futuro (relógio estranho)', {}, { baseline: { ...BASE, at: 5_000 } }],
    ['linha de base de outra conversa', {}, { baseline: { ...BASE, chat: 'Bruno Teste' } }],
    ['chegou mensagem desde a linha de base (a última não é a anotada)', { messages: [raw('M1'), raw('M2'), raw('M3')] }],
    ['linha de base sem mensagens e agora há uma', { messages: [raw('M1')] }, { baseline: { ...BASE, lastId: null } }],
    ['a caixa não ficou com o foco na hora do Enter', { enterOk: false }],
  ];
  for (const [name, fo, extra] of mismatches) {
    it(`${name}: SEND_MISMATCH e o Enter não é apertado`, async () => {
      const f = fakeSendPage(fo);
      const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts(extra));
      expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
      noContent(r);
    });
  }

  const duringPause: [string, (f: Fake) => void, FakeOptions?, object?][] = [
    ['o texto da caixa mudou', (f) => { f.box += '!'; }],
    ['o usuário apagou a caixa', (f) => { f.box = ''; }],
    ['outra conversa abriu', (f) => { f.header = 'Bruno Teste'; }],
    ['apareceu uma citação', (f) => { f.quote = QUOTE; }],
    ['a citação sumiu', (f) => { f.quote = null; }, { quote: QUOTE, messages: withQuoted() }, { quoting: true, quote: 'Q1' }],
    ['a citação virou outra', (f) => { f.quote = { author: 'Bruno Teste', text: 'outra' }; }, { quote: QUOTE, messages: withQuoted() }, { quoting: true, quote: 'Q1' }],
    ['a mensagem citada saiu da tela', (f) => { f.messages[0] = raw('Q1', { mounted: false }); }, { quote: QUOTE, messages: withQuoted() }, { quoting: true, quote: 'Q1' }],
    ['a mensagem citada mudou (editada)', (f) => { f.messages[0] = { ...QMSG, text: 'Mandei hoje cedo.' }; }, { quote: QUOTE, messages: withQuoted() }, { quoting: true, quote: 'Q1' }],
    ['chegaram não lidas', (f) => { f.unread = 1; }],
    ['chegou uma mensagem nova', (f) => { f.messages.push(raw('M3')); }],
    ['a linha da conversa na lista ganhou não lidas', (f) => { f.rows = [row(CHAT, { unread: 1 })]; }, { rows: [row(CHAT)] }],
    ['a última linha virou outra (a anotada sumiu)', (f) => { f.messages.pop(); }],
    ['a linha de base venceu durante a pausa', () => {}, {}, { baseline: { ...BASE, at: -(BASELINE_MAX_AGE_MS - SEND_PACE.pauseMs[0] + 1) } }],
  ];
  for (const [name, change, fo, extra] of duringPause) {
    it(`mudança durante a pausa (${name}): o Enter não é apertado`, async () => {
      const f = fakeSendPage(fo);
      const r = await sendDraft(f.page, fakePace({ fake: f, onSleep: (_ms, n) => { if (n === 1) change(f); } }).pace, opts(extra));
      expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
      noContent(r);
    });
  }

  it('mudança durante o clique de foco: o Enter não é apertado', async () => {
    const f = fakeSendPage({ focused: false });
    const focus = f.page.focus.bind(f.page);
    f.page.focus = async (p) => { const ok = await focus(p); f.box += 'x'; return ok; };
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(f.focusClicks).toBe(1);
    expect(f.enters).toBe(0);
  });

  it('linhas da lista: outra conversa com não lidas, ou a da conversa montada sem não lidas, ou não montada: envia', async () => {
    for (const rows of [[row('Bruno Teste', { unread: 3 }), row(CHAT)], [], [row('Carla Modelo', { markedUnread: true })]]) {
      const f = fakeSendPage({ rows });
      expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts())).toMatchObject({ sent: true, verified: true });
      expect(f.enters).toBe(1);
    }
  });

  // Sessão 4.3: number (envio a um número novo) exige a linha de base com a origem do open_number e exatamente esse número.
  const NUM = '+447700900123';
  it('number: linha de base com a origem do open_number e o mesmo número: envia', async () => {
    const f = fakeSendPage();
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ number: NUM, baseline: { ...BASE, origin: { kind: 'number', number: NUM } } }));
    expect(r).toMatchObject({ sent: true, verified: true });
    expect(f.enters).toBe(1);
  });

  it('number: linha de base sem origem (open_chat/open_contact), de outro número, ou nenhuma: SEND_MISMATCH, nenhum Enter, sem o número', async () => {
    for (const baseline of [BASE, { ...BASE, origin: { kind: 'number' as const, number: '+447700900456' } }, null]) {
      const f = fakeSendPage();
      const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ number: NUM, baseline }));
      expect(r, JSON.stringify(baseline)).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
      noContent(r);
      expect(JSON.stringify(r).replace(/[\s\-().+]/g, '')).not.toMatch(/\d{8,}/);
    }
  });

  it('sem number, a origem da linha de base não muda nada: envia', async () => {
    const f = fakeSendPage();
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ baseline: { ...BASE, origin: { kind: 'number', number: NUM } } }))).toMatchObject({ sent: true });
    expect(f.enters).toBe(1);
  });

  it('linha de base vazia (conversa sem mensagens montadas) e nada mudou: envia', async () => {
    const f = fakeSendPage({ messages: [] });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ baseline: { ...BASE, lastId: null } }))).toMatchObject({ sent: true });
    expect(f.enters).toBe(1);
  });

  it('caixa sem o foco: um clique de pessoa nela e depois o Enter', async () => {
    const f = fakeSendPage({ focused: false });
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts());
    expect(r).toMatchObject({ sent: true, verified: true });
    expect(f.focusClicks).toBe(1);
    expect(f.enters).toBe(1);
  });

  it('com citação pedida e presente, da mensagem aprovada (a mesma do começo ao fim): envia, e confere a mensagem logo antes do Enter', async () => {
    const f = fakeSendPage({ quote: QUOTE, messages: withQuoted() });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, quoting())).toMatchObject({ sent: true, verified: true });
    expect(f.enters).toBe(1);
    expect(f.readsAtEnter).toContain('message');
  });

  it('citação de outra mensagem: a mensagem de erro diz o motivo (frase fixa) e que nada foi enviado, sem conteúdo', async () => {
    const f = fakeSendPage({ quote: QUOTE, messages: withQuoted() });
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, quoting({ quote: 'M1' }));
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH', message: expect.stringMatching(/não confere.*o texto da citação não é o da mensagem pedida.*nada foi enviado/) } });
    expect(f.enters).toBe(0);
    noContent(r);
    expect(JSON.stringify(r)).not.toContain('Mandei');
  });

  it('a mensagem citada sai da tela durante o clique de foco (a última conferência, sem pausa antes do Enter): o Enter não é apertado', async () => {
    const f = fakeSendPage({ quote: QUOTE, messages: withQuoted(), focused: false });
    const focus = f.page.focus.bind(f.page);
    f.page.focus = async (p) => { const ok = await focus(p); f.messages[0] = raw('Q1', { mounted: false }); return ok; };
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, quoting());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(f.focusClicks).toBe(1);
    expect(f.enters).toBe(0);
  });

  it('prazo: a pausa demorou demais (aba congelada) e não sobra tempo para confirmar: o Enter não é apertado', async () => {
    const f = fakeSendPage();
    const { pace } = fakePace({ fake: f, cost: () => SEND_DRAFT_DEADLINE_MS - SEND_ENTER_RESERVE_MS + 1 });
    const r = await sendDraft(f.page, pace, opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(f.enters).toBe(0);
  });

  it('a caixa não esvazia depois do Enter: SEND_NOT_CONFIRMED, um Enter só (nunca de novo)', async () => {
    const f = fakeSendPage({ clearsBox: false, appends: null });
    const { pace, sleeps } = fakePace({ fake: f });
    const r = await sendDraft(f.page, pace, opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_NOT_CONFIRMED' } });
    expect(f.enters).toBe(1);
    // Esperou cerca de SEND_PACE.emptyWaitMs (sem contar a pausa antes do Enter), não mais.
    const waited = sleeps.slice(1).reduce((a, b) => a + b, 0);
    expect(waited).toBeGreaterThanOrEqual(SEND_PACE.emptyWaitMs);
    expect(waited).toBeLessThan(SEND_PACE.emptyWaitMs + SEND_PACE.pollMs[1] + 1);
    noContent(r);
  });

  it('a caixa esvazia um pouco depois do Enter: espera e confirma', async () => {
    const f = fakeSendPage({ clearsBox: false });
    const { pace } = fakePace({ fake: f, onSleep: (_ms, n) => { if (n === 3) f.box = ''; } });
    expect(await sendDraft(f.page, pace, opts())).toMatchObject({ sent: true, verified: true });
    expect(f.enters).toBe(1);
  });

  it('verified false: a caixa esvaziou mas nenhuma mensagem nova minha com o texto apareceu no fim', async () => {
    for (const appends of [null, raw('NEW1', { dir: 'out', text: 'outro texto' }), raw('NEW1', { dir: 'in', text: TEXT }), raw('M2', { dir: 'out', text: TEXT })]) {
      const f = fakeSendPage({ appends, messages: [raw('M1'), raw('M2', { dir: 'out', text: 'Vi sim' })] });
      const { pace, sleeps } = fakePace({ fake: f });
      const r = await sendDraft(f.page, pace, opts());
      expect(r).toMatchObject({ sent: true, verified: false });
      expect(f.enters).toBe(1);
      // Procurou a mensagem por cerca de SEND_PACE.verifyWaitMs.
      expect(sleeps.slice(1).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(SEND_PACE.verifyWaitMs);
    }
  });

  it('a mensagem nova aparece um pouco depois: verified true', async () => {
    const f = fakeSendPage({ appends: null });
    const { pace } = fakePace({ fake: f, onSleep: (_ms, n) => { if (n === 4) f.messages.push(raw('NEW1', { dir: 'out', text: TEXT })); } });
    expect(await sendDraft(f.page, pace, opts())).toMatchObject({ sent: true, verified: true });
  });

  it('erro depois do Enter: SEND_NOT_CONFIRMED (não dá para saber se saiu)', async () => {
    const f = fakeSendPage({ clearsBox: false });
    let entered = false;
    const enter = f.page.pressEnter.bind(f.page);
    f.page.pressEnter = () => (entered = enter());
    const text = f.page.text.bind(f.page);
    f.page.text = () => { if (entered) throw new Error('falhou'); return text(); };
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_NOT_CONFIRMED' } });
    expect(f.enters).toBe(1);
  });

  it('aba escondida: tabHidden', async () => {
    const f = fakeSendPage({ hidden: true });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts())).toMatchObject({ sent: true, tabHidden: true });
  });
});

describe('sessão 4.11: sugestões abertas na hora do Enter', () => {
  it('sem sugestões, nenhum Escape; abertas, UM Escape, espera fecharem e só então o Enter', async () => {
    const none = fakeSendPage();
    await sendDraft(none.page, fakePace({ fake: none }).pace, opts());
    expect(none.escapes).toBe(0);
    const f = fakeSendPage({ suggestions: true });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts())).toMatchObject({ sent: true, verified: true });
    expect([f.escapes, f.enters]).toEqual([1, 1]);
  });
  it('não fecham, ou reabrem: SEND_SUGGESTIONS_OPEN, sem Enter e sem um segundo Escape', async () => {
    const f = fakeSendPage({ suggestions: true, escapeCloses: false });
    const { pace, sleeps } = fakePace({ fake: f });
    const r = await sendDraft(f.page, pace, opts());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_SUGGESTIONS_OPEN', message: expect.stringContaining('sugestões') } });
    expect([f.escapes, f.enters]).toEqual([1, 0]);
    expect(sleeps.slice(1).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(SEND_PACE.suggestionsWaitMs);
    noContent(r);
  });
  it('o Escape mudou outra coisa (a conversa fechou, o texto sumiu, o foco saiu): sem Enter', async () => {
    for (const harm of [(f: Fake) => { f.header = null; }, (f: Fake) => { f.box = ''; }, (f: Fake) => { f.page.focused = () => false; }]) {
      const f = fakeSendPage({ suggestions: true });
      const escape = f.page.dismissSuggestions.bind(f.page);
      f.page.dismissSuggestions = () => { escape(); harm(f); };
      expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts())).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
    }
  });
});

describe('sessão 4.5: emoticons que o WhatsApp troca por emoji na caixa (desde a sessão 2.7, só com emojiConversion)', () => {
  const T = 'Oi <3 tudo :) bem';
  const SWAPPED = 'Oi \u{2764} tudo \u{1F642} bem';
  it('send_draft aceita a caixa com as trocas da tabela (uma, as duas ou nenhuma) e envia', async () => {
    for (const box of [SWAPPED, 'Oi \u{2764} tudo :) bem', T]) {
      const f = fakeSendPage({ box, appends: raw('NEW1', { dir: 'out', text: SWAPPED }) });
      const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text: T, emojiConversion: true }));
      expect(r, box).toMatchObject({ sent: true, verified: true });
      expect(f.enters).toBe(1);
    }
  });
  it('send_draft recusa qualquer outra troca: outro emoji, ":p" trocado, a direção contrária (SEND_MISMATCH, sem Enter)', async () => {
    for (const [box, text] of [
      ['Oi \u{1F60D} tudo \u{1F642} bem', T],
      ['Oi \u{1F61B}', 'Oi :p'],
      ['Oi <3', 'Oi \u{2764}'],
      [SWAPPED + '!', T],
    ] as const) {
      const f = fakeSendPage({ box });
      const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text, emojiConversion: true }));
      expect(r, box).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
    }
  });
  it('sessão 2.6: send_draft aceita a caixa com "• " onde o texto aprovado tem "- "/"* "; recusa "2. 2." e o marcador fora do lugar', async () => {
    const text = 'Levar:\n- pão\n* café\n1. um\n2. dois';
    const ok = 'Levar:\n\u{2022} pão\n\u{2022} café\n1. um\n2. dois';
    const f = fakeSendPage({ box: ok, appends: raw('NEW1', { dir: 'out', text: ok }) });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text }))).toMatchObject({ sent: true, verified: true });
    expect(f.enters).toBe(1);
    for (const box of ['Levar:\n\u{2022} pão\n\u{2022} café\n1. um\n2. 2. dois', 'Levar: \u{2022} pão\n\u{2022} café\n1. um\n2. dois', 'Levar:\n\u{2022} pão\n\u{2022} café\n1. um']) {
      const g = fakeSendPage({ box });
      expect(await sendDraft(g.page, fakePace({ fake: g }).pace, opts({ text })), box).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(g.enters).toBe(0);
    }
  });
  it('isSentBubble aceita o balão com o emoji (e com a formatação), recusa outro emoji', () => {
    const before = new Set(['M1', 'M2']);
    expect(isSentBubble(raw('N', { dir: 'out', text: SWAPPED }), before, T, true)).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Oi \u{2764}\u{FE0F} tudo bem \u{1F618}' }), before, '*Oi* <3 tudo bem :-*', true)).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Oi \u{1F60D} tudo \u{1F642} bem' }), before, T, true)).toBe(false);
  });
});

describe('sessão 2.7: o envio literal (o padrão)', () => {
  const T = 'Oi <3 tudo :) bem';
  it('a caixa com qualquer emoticon trocado por emoji: SEND_MISMATCH, o Enter nunca é apertado (também com o modo ausente)', async () => {
    for (const mode of [{ emojiConversion: false }, {}]) {
      for (const box of ['Oi \u{2764} tudo \u{1F642} bem', 'Oi \u{2764} tudo :) bem', 'Oi <3 tudo \u{1F642} bem', T + ' ', 'Oi <3 tudo : bem']) {
        const f = fakeSendPage({ box });
        const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text: T, ...mode }));
        expect(r, box).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
        expect(f.enters, box).toBe(0);
        expect(JSON.stringify(r)).not.toContain('tudo');
      }
    }
  });
  it('o WhatsApp troca o emoticon durante a pausa ou durante o clique de foco: o Enter não é apertado', async () => {
    const f = fakeSendPage({ box: T });
    const swap = (): void => { f.box = 'Oi \u{2764} tudo :) bem'; };
    expect(await sendDraft(f.page, fakePace({ fake: f, onSleep: swap }).pace, opts({ text: T }))).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(f.enters).toBe(0);
    const g = fakeSendPage({ box: T, focused: false });
    const focus = g.page.focus.bind(g.page);
    g.page.focus = async (p) => { g.box = 'Oi <3 tudo \u{1F642} bem'; return focus(p); };
    expect(await sendDraft(g.page, fakePace({ fake: g }).pace, opts({ text: T }))).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(g.enters).toBe(0);
  });
  it('a caixa literal: envia; o balão com o texto literal confere, com um emoji no lugar do emoticon fica não verificado', async () => {
    for (const [bubble, verified] of [[T, true], ['Oi \u{2764} tudo \u{1F642} bem', false]] as const) {
      const f = fakeSendPage({ box: T, appends: raw('NEW1', { dir: 'out', text: bubble }) });
      expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text: T, emojiConversion: false })), bubble).toMatchObject({ sent: true, verified });
      expect(f.enters).toBe(1);
    }
    // Os marcadores de formatação continuam saindo dos dois lados (":-*" e "^_^" têm * e _).
    const before = new Set(['M1']);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Oi tudo bem :-* ^_^' }), before, '*Oi* tudo bem :-* ^_^')).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Oi tudo bem \u{1F618}' }), before, '*Oi* tudo bem :-*')).toBe(false);
  });
  it('listas (sessão 2.6): o "• " no lugar de "- " continua aceito no modo literal; com um emoticon trocado no item, não', async () => {
    const text = 'Levar:\n- pão :)\n- café';
    const f = fakeSendPage({ box: 'Levar:\n\u{2022} pão :)\n\u{2022} café', appends: raw('NEW1', { dir: 'out', text }) });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ text }))).toMatchObject({ sent: true, verified: true });
    const g = fakeSendPage({ box: 'Levar:\n\u{2022} pão \u{1F642}\n\u{2022} café' });
    expect(await sendDraft(g.page, fakePace({ fake: g }).pace, opts({ text }))).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(g.enters).toBe(0);
  });
});

describe('isSentBubble', () => {
  const before = new Set(['M1', 'M2']);
  it('nova, minha e com o texto (espaços e quebras de linha juntados)', () => {
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Oi\nAté  amanhã' }), before, 'Oi\nAté amanhã')).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Oi Até amanhã' }), before, 'Oi\nAté amanhã')).toBe(true);
  });
  it('recusa: já existia, recebida, sem balão, sem texto, texto diferente, ausente', () => {
    expect(isSentBubble(raw('M2', { dir: 'out', text: 'x' }), before, 'x')).toBe(false);
    expect(isSentBubble(raw('N', { dir: 'in', text: 'x' }), before, 'x')).toBe(false);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'x', mounted: false }), before, 'x')).toBe(false);
    expect(isSentBubble(raw('N', { dir: 'out', text: null }), before, 'x')).toBe(false);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'xy' }), before, 'x')).toBe(false);
    expect(isSentBubble(undefined, before, 'x')).toBe(false);
  });
  it('formatação do WhatsApp: o balão mostra o texto sem os marcadores (negrito, itálico, riscado, código, mono)', () => {
    const out = (text: string, o: Partial<RawMessage> = {}) => raw('N', { dir: 'out', text, ...o });
    expect(isSentBubble(out('Oi, tudo bem?'), before, '*Oi*, _tudo_ ~bem~?')).toBe(true);
    expect(isSentBubble(out('Use o comando npm test amanhã'), before, 'Use o comando `npm test` amanhã')).toBe(true);
    expect(isSentBubble(out('bloco\nem mono'), before, '```bloco\nem mono```')).toBe(true);
    expect(isSentBubble(out('Às 10h no consultório'), before, '*_Às 10h_* no ~consultório~')).toBe(true);
    // Marcador que o WhatsApp não desenha (fica no balão como está): também confere.
    expect(isSentBubble(out('2*3 = 6'), before, '2*3 = 6')).toBe(true);
  });

  it('sessão 2.6: lista numerada no balão, com os números no texto ou desenhados sem eles; marcador "• " ou "* "', () => {
    const out = (text: string) => raw('N', { dir: 'out', text });
    const list = 'Falta:\n1. Abrir o portal\n2. Confirmar o cadastro\n\nDepois me avisa.';
    expect(isSentBubble(out(list), before, list)).toBe(true);
    expect(isSentBubble(out('Falta:\nAbrir o portal\nConfirmar o cadastro\n\nDepois me avisa.'), before, list)).toBe(true);
    expect(isSentBubble(out('Falta:Abrir o portalConfirmar o cadastroDepois me avisa.'), before, list)).toBe(true);
    expect(isSentBubble(out('Lista:\n\u{2022} pão\n\u{2022} café'), before, 'Lista:\n- pão\n* café')).toBe(true);
    // Outro texto continua recusado; um número no meio da linha (sem espaço depois do ponto) fica como está.
    expect(isSentBubble(out('Falta:\nAbrir o portal\nConfirmar outra coisa\n\nDepois me avisa.'), before, list)).toBe(false);
    expect(isSentBubble(out('A 5 km'), before, 'A 2.5 km')).toBe(false);
    // O número sai uma vez só por linha: o "2. 2." do bug não confere com o texto aprovado.
    expect(isSentBubble(out('Falta:\n1. Abrir o portal\n2. 2. Confirmar o cadastro\n\nDepois me avisa.'), before, list)).toBe(false);
  });

  it('listas ("- ", "* ") e citação ("> ") no começo da linha: com ou sem as quebras de linha no balão', () => {
    const out = (text: string) => raw('N', { dir: 'out', text });
    const list = 'Levar:\n- documento\n- exame de 2025\n* receita';
    expect(isSentBubble(out('Levar:\ndocumento\nexame de 2025\nreceita'), before, list)).toBe(true);
    expect(isSentBubble(out('Levar: documento exame de 2025 receita'), before, list)).toBe(true);
    expect(isSentBubble(out('Levar:documentoexame de 2025receita'), before, list)).toBe(true);
    // Mistura: o parágrafo mantém a quebra e a lista não.
    expect(isSentBubble(out('Levar:\ndocumentoexame de 2025receita'), before, list)).toBe(true);
    // A lista desenhada como está (com os marcadores): confere também.
    expect(isSentBubble(out(list), before, list)).toBe(true);
    const cited = '> Pode ser na terça?\nPode sim, às *9h*.';
    expect(isSentBubble(out('Pode ser na terça?\nPode sim, às 9h.'), before, cited)).toBe(true);
    expect(isSentBubble(out('Pode ser na terça?Pode sim, às 9h.'), before, cited)).toBe(true);
    expect(isSentBubble(out('• um\n• dois'), before, '- um\n- dois')).toBe(true);
  });

  it('formatação: texto diferente em letras ou números, recebida, já existia ou sem balão continua recusando', () => {
    const out = (text: string, o: Partial<RawMessage> = {}) => raw('N', { dir: 'out', text, ...o });
    expect(isSentBubble(out('Oi, tudo bom?'), before, '*Oi*, _tudo_ ~bem~?')).toBe(false);
    expect(isSentBubble(out('Às 11h no consultório'), before, '*Às 10h* no consultório')).toBe(false);
    expect(isSentBubble(out('Levar:\ndocumento\nexame de 2024'), before, 'Levar:\n- documento\n- exame de 2025')).toBe(false);
    expect(isSentBubble(out('Levar: documento'), before, 'Levar:\n- documento\n- exame')).toBe(false);
    expect(isSentBubble(out('Levar: documento exame extra'), before, 'Levar:\n- documento\n- exame')).toBe(false);
    expect(isSentBubble(out('Pode sim'), before, '> Pode ser na terça?\nPode sim')).toBe(false);
    expect(isSentBubble(out('Oi, tudo bem?', { dir: 'in' }), before, '*Oi*, _tudo_ ~bem~?')).toBe(false);
    expect(isSentBubble(out('Oi, tudo bem?', { dir: 'unknown' }), before, '*Oi*, _tudo_ ~bem~?')).toBe(false);
    expect(isSentBubble(raw('M2', { dir: 'out', text: 'Oi, tudo bem?' }), before, '*Oi*, _tudo_ ~bem~?')).toBe(false);
    expect(isSentBubble(out('Oi, tudo bem?', { mounted: false }), before, '*Oi*, _tudo_ ~bem~?')).toBe(false);
    // Só marcadores dos dois lados: nada sobra para conferir.
    expect(isSentBubble(out('**'), before, '*_*')).toBe(false);
  });

  it('formatação: nunca confere com letras ou números diferentes (forma frouxa só tira espaços e marcação)', () => {
    const skeleton = (s: string) => (s.match(/[\p{L}\p{N}]/gu) ?? []).join('');
    const texts = ['*Oi*, _tudo_ ~bem~?', 'Levar:\n- documento\n- exame de 2025', '> Pode ser?\nPode sim, às *9h*.', '```a_b``` c', 'x - y * z'];
    const bubbles = ['Oi, tudo bem?', 'Oi tudo bem', 'Levar:documentoexame de 2025', 'Pode ser?Pode sim, às 9h.', 'a_b c', 'ab c', 'x - y * z', 'Oi, tudo bom?', 'Levar: documento exame de 2026'];
    for (const t of texts) {
      for (const b of bubbles) {
        if (isSentBubble(raw('N', { dir: 'out', text: b }), before, t)) expect(skeleton(b), b + ' / ' + t).toBe(skeleton(t));
        if (isSentBubble(raw('N', { dir: 'out', text: b + '…', truncated: true }), before, t)) expect(skeleton(t).startsWith(skeleton(b))).toBe(true);
      }
    }
  });

  it('formatação com o balão cortado: basta ser o começo, na forma frouxa', () => {
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Um texto longo que…', truncated: true }), before, '*Um texto longo* que continua')).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Levar:documentoexa…', truncated: true }), before, 'Levar:\n- documento\n- exame')).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Um texto curto…', truncated: true }), before, '*Um texto longo* que continua')).toBe(false);
    expect(isSentBubble(raw('N', { dir: 'out', text: '*_…', truncated: true }), before, '*Um texto longo*')).toBe(false);
  });

  it('balão cortado ("Ler mais"): basta ser o começo do texto aprovado', () => {
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Um texto longo…', truncated: true }), before, 'Um texto longo que continua')).toBe(true);
    expect(isSentBubble(raw('N', { dir: 'out', text: 'Outro…', truncated: true }), before, 'Um texto longo')).toBe(false);
    expect(isSentBubble(raw('N', { dir: 'out', text: '…', truncated: true }), before, 'Um texto longo')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// A página de verdade (jsdom)
// ---------------------------------------------------------------------------------------------

const MANAGED_EMPTY = '<p dir="auto" class="selectable-text copyable-text"><br data-lexical-managed-linebreak="true"></p>';

interface Recorded {
  type: string;
  key?: string;
  code?: string;
  keyCode?: number;
  shiftKey?: boolean;
  inButton: boolean;
  inBox: boolean;
}

describe('domSendPage e pressEnter (fixture)', () => {
  let events: Recorded[];
  /** O WhatsApp de mentira: no keydown Enter sem Shift na caixa, esvazia a caixa (whatsappClears) e põe a mensagem minha no fim (whatsappSends). */
  let whatsappSends: boolean;
  let whatsappClears: boolean;
  /** Como o WhatsApp de mentira desenha o texto no balão (padrão: as quebras de linha viram <br>). */
  let whatsappRenders: ((text: string) => string) | null;
  const box = (): HTMLElement => queryFirst(document, COMPOSER_SELECTORS.input) as HTMLElement;
  const messagesEl = (): Element => document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!;
  const setBox = (lines: string[]): void => {
    box().innerHTML = '<p dir="auto" class="selectable-text copyable-text">' +
      lines.map((l) => `<span data-lexical-text="true">${l}</span>`).join('<br>') + '</p>';
  };
  const fakeWhatsApp = (e: Event): void => {
    if (!(e instanceof KeyboardEvent) || e.type !== 'keydown' || e.key !== 'Enter' || e.shiftKey) return;
    if (!(e.target instanceof Element) || !box().contains(e.target)) return;
    const text = readComposerText(box());
    e.preventDefault();
    if (whatsappClears) box().innerHTML = MANAGED_EMPTY;
    if (whatsappSends) {
      messagesEl().insertAdjacentHTML('beforeend', messageRow({
        id: 'AC11C0DE0009BBBB0009CCCC0009DDDD', text: whatsappRenders ? whatsappRenders(text) : text.split('\n').join('<br>'), time: '10:00', out: true, first: true, author: 'Eu Mesmo',
      }));
    }
  };

  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    // Sem não lidas abaixo da tela (a fixture tem o botão com 2).
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    setBox([TEXT]);
    // A linha de base que o type_draft teria anotado (relógio falso em 0).
    takeBaseline();
    noteBaseline({ chat: CHAT, lastId: readLastMessageId(document), at: 0 });
    events = [];
    whatsappSends = true;
    whatsappClears = true;
    whatsappRenders = null;
    document.addEventListener('keydown', fakeWhatsApp);
    const types = ['keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'submit'];
    const listener = (e: Event): void => {
      const t = e.target instanceof Element ? e.target : null;
      events.push({
        type: e.type,
        ...(e instanceof KeyboardEvent ? { key: e.key, code: e.code, keyCode: e.keyCode, shiftKey: e.shiftKey } : {}),
        inButton: t !== null && t.closest('button, [role="button"]') !== null,
        inBox: t !== null && box() !== null && box().contains(t),
      });
    };
    for (const type of types) window.addEventListener(type, listener, true);
    return () => {
      document.removeEventListener('keydown', fakeWhatsApp);
      for (const type of types) window.removeEventListener(type, listener, true);
    };
  });

  const keys = () => events.filter((e) => e.type === 'keydown' || e.type === 'keyup' || e.type === 'keypress');
  const noOtherEvents = (): void => {
    expect(events.filter((e) => e.inButton)).toEqual([]);
    expect(events.filter((e) => e.type === 'submit' || e.type === 'keypress' || e.type === 'beforeinput' || e.type === 'input')).toEqual([]);
    expect(events.filter((e) => !e.inBox)).toEqual([]);
  };

  it('caminho feliz: um keydown e um keyup de Enter (sem Shift) na caixa, nada mais; a caixa esvazia e a mensagem aparece', async () => {
    setBox(['Oi, Ana!', 'Pode ser na quinta?']);
    const r = await answerSendDraft(document, { chat: CHAT, text: 'Oi, Ana!\nPode ser na quinta?', quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ chat: CHAT, sent: true, verified: true });
    expect(keys()).toEqual([
      { type: 'keydown', key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: false, inButton: false, inBox: true },
      { type: 'keyup', key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: false, inButton: false, inBox: true },
    ]);
    expect(readComposerText(box())).toBe('');
    noOtherEvents();
  });

  it('sessão 4.5: cabeçalho sem title com o emoji como <img> sem o FE0F e a conversa pedida com o FE0F: um Enter, enviado', async () => {
    document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML = emojiHeaderTitle(CHAT);
    takeBaseline();
    noteBaseline({ chat: CHAT + ' ' + HEADER_EMOJI_ALT, lastId: readLastMessageId(document), at: 0 });
    const r = await answerSendDraft(document, { chat: CHAT + ' ' + LIST_EMOJI, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ sent: true, verified: true });
    expect(keys().filter((e) => e.type === 'keydown')).toHaveLength(1);
    noOtherEvents();
  });

  it('sessão 4.5: o cabeçalho com o emoji (img) e a conversa pedida sem ele, ou com outro emoji: SEND_MISMATCH, nenhum evento', async () => {
    document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML = emojiHeaderTitle(CHAT);
    for (const chat of [CHAT, CHAT + ' \u{1f499}']) {
      takeBaseline();
      noteBaseline({ chat, lastId: readLastMessageId(document), at: 0 });
      expect(await answerSendDraft(document, { chat, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    }
    expect(events).toEqual([]);
  });

  it('sessão 4.5 (regressão): o cabeçalho "Ana Exemplo" + outro emoji (ou img sem alt) e a conversa pedida "Ana Exemplo": SEND_MISMATCH, nenhum evento', async () => {
    for (const img of ['<img class="emoji" alt="\u{1f499}">', '<img class="emoji">', '<img class="emoji" alt="">']) {
      document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML =
        '<span data-testid="conversation-info-header-chat-title" dir="auto">' + CHAT + ' ' + img + '</span>';
      takeBaseline();
      noteBaseline({ chat: CHAT, lastId: readLastMessageId(document), at: 0 });
      expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace), img).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    }
    expect(events).toEqual([]);
  });

  /** As sugestões de emoji como na sonda de 2026-12-23: um portal fora do #main; o Escape na caixa o tira. */
  const openSuggestions = (o: { swallow?: boolean } = {}): void => {
    document.body.insertAdjacentHTML('beforeend',
      '<div id="wa-popovers-bucket"><div data-wa-app-portal=""><div><button aria-label="\u{1f642}" type="button"><div><span role="button" data-emoji="\u{1f642}"></span></div></button></div></div></div>');
    box().addEventListener('keydown', (e) => { if (e.key === 'Escape' && !o.swallow) document.querySelector('[data-wa-app-portal]')?.remove(); });
  };
  it('sessão 4.11: sugestões de emoji abertas: um Escape na caixa e depois um Enter; se não fecham, nenhum Enter', async () => {
    box().focus();
    openSuggestions();
    const send = () => answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(await send()).toMatchObject({ sent: true, verified: true });
    expect(keys().filter((e) => e.type === 'keydown').map((e) => e.key)).toEqual(['Escape', 'Enter']);
    noOtherEvents();
  });
  it('sessão 4.11: as sugestões não fecham: SEND_SUGGESTIONS_OPEN, nenhum Enter', async () => {
    box().focus();
    openSuggestions({ swallow: true });
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_SUGGESTIONS_OPEN' } });
    expect(keys().filter((e) => e.type === 'keydown').map((e) => e.key)).toEqual(['Escape']);
    expect(readComposerText(box())).toBe(TEXT);
  });
  it('sessão 4.11: um portal sem sugestões (uma dica) não conta; a lista de menções de um grupo conta (uma pessoa ou só "todos")', () => {
    expect(suggestionsOpen(document)).toBe(false);
    document.body.insertAdjacentHTML('beforeend', '<div id="wa-popovers-bucket"><div data-wa-app-portal=""><span>dica</span></div></div>');
    expect(suggestionsOpen(document)).toBe(false);
    for (const testid of ['contact-mention-list-item', 'mention-all-list-item']) {
      document.querySelector('[data-wa-app-portal]')!.innerHTML = '<div><button type="button"><div data-testid="' + testid + '">Ana</div></button></div>';
      expect(suggestionsOpen(document), testid).toBe(true);
    }
  });

  it('caixa sem o foco: clique de pessoa na caixa (nunca num botão) e depois o Enter', async () => {
    (document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement).focus();
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ sent: true, verified: true });
    expect(events.some((e) => e.type === 'click' && e.inBox)).toBe(true);
    expect(keys().filter((e) => e.type === 'keydown')).toHaveLength(1);
    noOtherEvents();
  });

  it('o WhatsApp não envia (a caixa não esvazia): SEND_NOT_CONFIRMED, um Enter só', async () => {
    whatsappClears = false;
    whatsappSends = false;
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_NOT_CONFIRMED' } });
    expect(keys().filter((e) => e.type === 'keydown')).toHaveLength(1);
    noContent(r);
  });

  it('a caixa esvazia mas a mensagem não aparece: verified false', async () => {
    whatsappSends = false;
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ sent: true, verified: false });
  });

  it('conferências na página: outra conversa, texto diferente, citação, não lidas: nenhum evento sai', async () => {
    const p = () => fakePace().pace;
    expect(await answerSendDraft(document, { chat: 'Bruno Teste', text: TEXT, quoting: false, emojiConversion: false }, p())).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT + '!', quoting: false, emojiConversion: false }, p())).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: MESSAGES[1]!.id }, p())).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    document.querySelector('[data-testid="conversation-panel-body"] > div > div')!.insertAdjacentHTML(
      'afterbegin',
      '<div><span data-testid="icon-unread-count" aria-label="1 mensagem não lida"><span>1</span></span></div>',
    );
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, p());
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    noContent(r);
    expect(events).toEqual([]);
    expect(readComposerText(box())).toBe(TEXT);
  });

  describe('citação conferida com a mensagem aprovada', () => {
    // MESSAGES[1]: "Mandei ontem à noite.", de Ana Exemplo; MESSAGES[0]: outra mensagem dela.
    const strip = () => insertQuoteStrip(document, { author: 'Ana Exemplo', text: 'Mandei ontem à noite.' });

    it('a citação pendente é a da mensagem aprovada: um Enter', async () => {
      strip();
      const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: MESSAGES[1]!.id }, fakePace().pace);
      expect(r).toMatchObject({ sent: true, verified: true });
      expect(keys().filter((e) => e.type === 'keydown')).toHaveLength(1);
    });

    it('a citação pendente é de outra mensagem: nenhum evento sai', async () => {
      strip();
      const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: MESSAGES[0]!.id }, fakePace().pace);
      expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      noContent(r);
      expect(events).toEqual([]);
      expect(readComposerText(box())).toBe(TEXT);
    });

    it('a mensagem citada não está montada (não está na página, ou virtualizada): nenhum evento sai', async () => {
      strip();
      const p = () => fakePace().pace;
      expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: '3A11C0DE0099AAAA0099' }, p())).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      noteBaseline({ chat: CHAT, lastId: readLastMessageId(document), at: 0 });
      const row = document.querySelector(`[data-id="${MESSAGES[1]!.id}"] [data-virtualized]`)!;
      row.setAttribute('data-virtualized', 'true');
      row.innerHTML = '<div></div>';
      expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: MESSAGES[1]!.id }, p())).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(events).toEqual([]);
    });

    it('parâmetros incoerentes (quoting sem quote, quote sem quoting, quote inválido): BAD_REQUEST, nada sai', async () => {
      strip();
      const p = () => fakePace().pace;
      for (const params of [
        { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false },
        { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false, quote: MESSAGES[1]!.id },
        { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: 'id com espaço' },
        { chat: CHAT, text: TEXT, quoting: true, emojiConversion: false, quote: '' },
      ]) {
        const r = await answerSendDraft(document, params, p());
        expect(r, JSON.stringify(params)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
        noContent(r);
      }
      expect(events).toEqual([]);
    });
  });

  describe('texto com formatação do WhatsApp (o leitor de verdade)', () => {
    /** Balão desenhado como o WhatsApp Web (suposição: strong, em, del, code; lista e citação em blocos, sem <br>). */
    const formatted = '<strong>Oi</strong>, <em>tudo</em> <del>bem</del>? Use <code>npm test</code>.';
    const readBubble = (html: string) => {
      const host = document.createElement('div');
      host.innerHTML = messageRow({ id: 'AC11C0DE0010BBBB0010CCCC0010DDDD', text: html, time: '10:00', out: true, first: true, author: 'Eu Mesmo' });
      return readMessageRow(host.querySelector('[role="row"]')!)!;
    };

    it('o leitor junta o texto dos elementos de formatação sem os marcadores, e o envio confere', () => {
      const read = readBubble(formatted);
      expect(read.text).toBe('Oi, tudo bem? Use npm test.');
      expect(isSentBubble(read, new Set(), '*Oi*, _tudo_ ~bem~? Use `npm test`.')).toBe(true);
      expect(isSentBubble(read, new Set(), '*Oi*, _tudo_ ~bom~? Use `npm test`.')).toBe(false);
      expect(isSentBubble({ ...read, dir: 'in' }, new Set(), '*Oi*, _tudo_ ~bem~? Use `npm test`.')).toBe(false);
      expect(isSentBubble(read, new Set([read.id]), '*Oi*, _tudo_ ~bem~? Use `npm test`.')).toBe(false);
    });

    it('lista e citação em blocos (sem <br>): o leitor perde as quebras e o envio confere mesmo assim', () => {
      const list = readBubble('Levar:<br><ul><li>documento</li><li>exame</li></ul>');
      expect(list.text).toBe('Levar:\ndocumentoexame');
      expect(isSentBubble(list, new Set(), 'Levar:\n- documento\n- exame')).toBe(true);
      expect(isSentBubble(list, new Set(), 'Levar:\n- documento\n- exames')).toBe(false);
      const cited = readBubble('<blockquote>Pode ser na terça?</blockquote>Pode sim, às <strong>9h</strong>.');
      expect(cited.text).toBe('Pode ser na terça?Pode sim, às 9h.');
      expect(isSentBubble(cited, new Set(), '> Pode ser na terça?\nPode sim, às *9h*.')).toBe(true);
    });

    it('send_draft de um texto formatado: um Enter e verified true', async () => {
      const text = '*Oi*, _tudo_ ~bem~? Use `npm test`.';
      setBox([text]);
      whatsappRenders = () => formatted;
      const r = await answerSendDraft(document, { chat: CHAT, text, quoting: false, emojiConversion: false }, fakePace().pace);
      expect(r).toMatchObject({ sent: true, verified: true });
      expect(keys().filter((e) => e.type === 'keydown')).toHaveLength(1);
    });
  });

  it('mensagem nova chega durante a pausa: nenhum evento sai', async () => {
    const { pace } = fakePace({
      onSleep: (_ms, n) => {
        if (n === 1) messagesEl().insertAdjacentHTML('beforeend', messageRow({ id: '3A11C0DE0010AAAA0010', text: 'Mais uma coisa', time: '10:01', out: false, author: CHAT }));
      },
    });
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(events).toEqual([]);
  });

  it('erros: parâmetros inválidos (sem repetir o texto) e nenhuma conversa aberta', async () => {
    const p = fakePace().pace;
    const bad = await answerSendDraft(document, { chat: CHAT, text: TEXT }, p);
    expect(bad).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    noContent(bad);
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false, ticket: 'x' }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerSendDraft(document, { chat: CHAT, text: 'a\tb', quoting: false, emojiConversion: false }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    // Sessão 4.3: number fora da forma canônica.
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false, number: '+44 7700 900123' }, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerSendDraft(document, undefined, p)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.querySelector('#main')!.remove();
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, p)).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
    expect(events).toEqual([]);
  });

  it('uma operação por aba: send_draft no meio de um list_chats devolve BUSY e nada sai', async () => {
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const list = answerListChats(document, {}, { ...fakePace().pace, sleep: () => gate });
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await list;
    expect(keys()).toEqual([]);
  });

  it('a linha da conversa na lista tem não lidas (conversa aberta e rolada até o fim): nenhum evento sai', async () => {
    const spec = CHAT_ROWS.find((r) => r.title === CHAT)!;
    const el = document.querySelector('[data-testid="list-item-0"]')!;
    el.outerHTML = chatRow({ ...spec, unreadLabel: '1 mensagem não lida', unreadText: '1' });
    const r = await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    noContent(r);
    expect(events).toEqual([]);
  });

  it('sem linha de base (nenhum type_draft antes), ou já usada por outro send_draft: nenhum evento sai', async () => {
    takeBaseline();
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    noteBaseline({ chat: CHAT, lastId: readLastMessageId(document), at: 0 });
    // O primeiro send_draft consome a anotação mesmo falhando (texto diferente); o segundo, com o texto certo, não tem anotação.
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT + '!', quoting: false, emojiConversion: false }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(await answerSendDraft(document, { chat: CHAT, text: TEXT, quoting: false, emojiConversion: false }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(events).toEqual([]);
  });

  describe('type_draft e depois send_draft (a linha de base de verdade)', () => {
    /** execCommand falso, como o do Chrome: só insertText, no último parágrafo da caixa com o foco. */
    const fakeExecCommand = (command: string, _ui?: boolean, value?: string): boolean => {
      const editable = document.activeElement?.closest('[contenteditable="true"]');
      if (!editable || command !== 'insertText') return false;
      const p = editable.lastElementChild ?? editable.appendChild(document.createElement('p'));
      p.querySelector('br[data-lexical-managed-linebreak]')?.remove();
      p.appendChild(document.createTextNode(value ?? ''));
      return true;
    };
    beforeEach(() => {
      (document as unknown as { execCommand: typeof fakeExecCommand }).execCommand = fakeExecCommand;
      box().innerHTML = MANAGED_EMPTY;
      takeBaseline();
      // A marca de abertura que o open_chat teria anotado (relógio falso em 0): sem ela, o type_draft não anota a linha de base.
      markOpened(document, CHAT, 0);
    });
    const enters = () => events.filter((e) => e.type === 'keydown' && e.key === 'Enter');

    it('o type_draft anota a conversa e a última linha; o send_draft confere e aperta um Enter', async () => {
      // O mesmo relógio para os dois (no content script de verdade, os dois usam Date.now).
      const { pace } = fakePace();
      expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace)).toMatchObject({ verified: true });
      const r = await answerSendDraft(document, { chat: CHAT, text: 'Oi, tudo bem?', quoting: false, emojiConversion: false }, pace);
      expect(r).toMatchObject({ sent: true, verified: true });
      expect(enters()).toHaveLength(1);
    });

    it('chegou mensagem (marcada como lida sozinha) entre o type_draft e o send_draft: nenhum Enter', async () => {
      const { pace } = fakePace();
      await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace);
      messagesEl().insertAdjacentHTML('beforeend', messageRow({ id: '3A11C0DE0011AAAA0011', text: 'Esquece o que eu disse', time: '10:02', out: false, author: CHAT }));
      const r = await answerSendDraft(document, { chat: CHAT, text: 'Oi, tudo bem?', quoting: false, emojiConversion: false }, pace);
      expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(enters()).toEqual([]);
      expect(readComposerText(box())).toBe('Oi, tudo bem?');
    });

    // Sessão 4.3: um envio a um número novo (number, da fila) só sai na conversa que o open_number abriu para esse número.
    // Números da faixa de ficção (Reino Unido).
    const NUM = '+447700900123';
    const numberCases: [string, (() => void) | null, boolean][] = [
      ['aberta pelo open_number com o mesmo número: um Enter', () => noteOpenMark({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: NUM } }), true],
      ['aberta pelo open_contact/open_chat (sem origem): nenhum Enter', null, false],
      ['aberta pelo open_number com outro número: nenhum Enter', () => noteOpenMark({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: '+447700900456' } }), false],
    ];
    for (const [name, mark, sends] of numberCases) {
      it(`envio a um número novo, conversa ${name}`, async () => {
        if (mark) mark();
        const { pace } = fakePace();
        expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace)).toMatchObject({ verified: true });
        const r = await answerSendDraft(document, { chat: CHAT, text: 'Oi, tudo bem?', quoting: false, emojiConversion: false, number: NUM }, pace);
        if (sends) {
          expect(r).toMatchObject({ sent: true, verified: true });
          expect(enters()).toHaveLength(1);
        } else {
          expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
          expect(JSON.stringify(r).replace(/[\s\-().+]/g, '')).not.toMatch(/\d{8,}/);
          expect(enters()).toEqual([]);
          expect(readComposerText(box())).toBe('Oi, tudo bem?');
        }
      });
    }

    it('sem number (envio que não é a um número novo), uma marca com origem do open_number não muda nada: um Enter', async () => {
      noteOpenMark({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: NUM } });
      const { pace } = fakePace();
      await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace);
      expect(await answerSendDraft(document, { chat: CHAT, text: 'Oi, tudo bem?', quoting: false, emojiConversion: false }, pace)).toMatchObject({ sent: true });
      expect(enters()).toHaveLength(1);
    });

    it('um type_draft novo que falha apaga a anotação do anterior: nenhum Enter', async () => {
      const { pace } = fakePace();
      await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace);
      // A caixa já tem texto: DRAFT_EXISTS antes de digitar (nenhuma anotação nova).
      expect(await answerTypeDraft(document, { chat: CHAT, text: 'Outro' }, pace)).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS' } });
      const r = await answerSendDraft(document, { chat: CHAT, text: 'Oi, tudo bem?', quoting: false, emojiConversion: false }, pace);
      expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(enters()).toEqual([]);
    });
  });

  it('pressEnter: caixa fora da página não dispara nada', () => {
    const el = box();
    el.remove();
    expect(pressEnter(el)).toBe(false);
    expect(keys()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Código-fonte: só o send.ts aperta Enter, e só num lugar
// ---------------------------------------------------------------------------------------------

describe('código-fonte da extensão', () => {
  const files = Object.entries(SOURCES).map(([path, code]) => ({ name: path.replace(/^.*\/src\//, ''), code }));
  const send = files.find((f) => f.name === 'send.ts')!.code;

  it('acha os arquivos da extensão', () => {
    expect(files.map((f) => f.name)).toEqual(expect.arrayContaining(['send.ts', 'draft.ts', 'content.ts', 'logic.ts', 'chatmenu.ts']));
  });

  it('nenhum outro arquivo dispara a tecla Enter (key Enter, keyCode 13) nem chama pressEnter', () => {
    for (const { name, code } of files) {
      if (name === 'send.ts') continue;
      expect(code, name).not.toMatch(/['"`](?:Numpad)?Enter['"`]/);
      expect(code, name).not.toMatch(/(keyCode|which|charCode)\s*:\s*13\b/);
      expect(code, name).not.toContain('pressEnter');
    }
  });

  it('sessão 2.7: só o backspace.ts aperta Backspace, com a tecla fixa, sem receber qual tecla apertar; só o draft.ts o chama', () => {
    // Sem os comentários (eles citam o que não se usa).
    const code = files.find((f) => f.name === 'backspace.ts')!.code.replace(/^\s*(?:\/\/|\/\*\*|\*).*$/gmu, '');
    expect(code.match(/dispatchEvent\(/g)).toHaveLength(2);
    expect(code.match(/new K\(type, init\)/g)).toHaveLength(1);
    expect([...code.matchAll(/\bkey: ('[^']*')/g)].map((m) => m[1])).toEqual(["'Backspace'"]);
    expect([...code.matchAll(/\bcode: ('[^']*')/g)].map((m) => m[1])).toEqual(["'Backspace'"]);
    expect([...code.matchAll(/\b(?:keyCode|which): (\d+)/g)].map((m) => m[1])).toEqual(['8', '8']);
    // A única função exportada recebe só a caixa.
    expect(code.match(/export /g)).toHaveLength(1);
    expect(code).toContain('export function pressBackspace(box: HTMLElement): boolean {');
    expect(code).not.toMatch(/keypress|submit|execCommand|insertText|insertParagraph|insertLineBreak|\.click\(/);
    for (const { name, code: other } of files) {
      if (name === 'backspace.ts') continue;
      expect(other, name).not.toMatch(/['"`]Backspace['"`]/);
      if (name !== 'draft.ts') expect(other, name).not.toContain('pressBackspace');
    }
    // Na digitação, um só lugar aperta, e nenhum await entre a leitura que viu a troca e a tecla.
    const draft = files.find((f) => f.name === 'draft.ts')!.code;
    expect(draft.match(/page\.pressBackspace\(\)/g)).toHaveLength(1);
    const press = draft.indexOf('page.pressBackspace()');
    const lastSee = draft.lastIndexOf('seen = see();', press);
    expect(lastSee).toBeGreaterThan(0);
    expect(draft.slice(lastSee, press)).not.toMatch(/\bawait\b/);
  });

  it('send.ts: um só lugar cria e dispara a tecla (keydown e keyup de Enter), e o Enter é apertado uma vez só', () => {
    expect(send.match(/dispatchEvent\(/g)).toHaveLength(2);
    expect(send.match(/new K\(/g)).toHaveLength(1);
    expect(send.match(/['"`]Enter['"`]/g)).toHaveLength(2); // key e code, no init do pressEnter
    // pressEnter: a definição, a chamada da página de verdade e UMA chamada no sendDraft.
    expect(send.match(/export function pressEnter\(/g)).toHaveLength(1);
    expect(send.match(/\bpressEnter\(el\)/g)).toHaveLength(1);
    expect(send.match(/page\.pressEnter\(\)/g)).toHaveLength(1);
    expect(send).toMatch(/shiftKey: false/);
  });

  it('send.ts: nunca clica no botão de enviar, nunca faz submit, nunca digita, nunca toca partes internas do WhatsApp', () => {
    expect(send).not.toMatch(/\.click\(/);
    expect(send).not.toMatch(/submit/i);
    expect(send).not.toContain('keypress');
    expect(send).not.toMatch(/execCommand|insertText|insertParagraph|insertLineBreak|dispatchCharKey|dispatchEditInput/);
    expect(send).not.toMatch(/__lexical|window\.Store|webpack|wa-js/i);
    expect(send).not.toMatch(/console\./);
  });

  it('send.ts: nenhum await entre a última conferência e o Enter', () => {
    const start = send.indexOf('const last = unchanged();');
    const enter = send.indexOf('page.pressEnter()');
    expect(start).toBeGreaterThan(0);
    expect(enter).toBeGreaterThan(start);
    expect(send.slice(start, enter)).not.toMatch(/\bawait\b/);
  });
});

describe('sessão 4.5: sendDraft com emoji no nome (o FE0F só no title da lista)', () => {
  const LIST = CHAT + ' ' + LIST_EMOJI;
  const HEAD = CHAT + ' ' + HEADER_EMOJI_ALT;

  it('o cabeçalho sem o FE0F e a conversa e a linha de base com ele (ou o contrário): envia', async () => {
    for (const [header, chat, base] of [[HEAD, LIST, HEAD], [LIST, HEAD, LIST], [HEAD, HEAD, LIST]] as const) {
      const f = fakeSendPage({ header });
      expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ chat, baseline: { ...BASE, chat: base } }))).toMatchObject({ sent: true });
      expect(f.enters).toBe(1);
    }
  });

  it('outro emoji, nenhum emoji, maiúscula ou acento diferente no cabeçalho ou na linha de base: SEND_MISMATCH, sem Enter', async () => {
    const cases: [string, string][] = [
      [CHAT + ' \u{1f499}', HEAD], [CHAT, HEAD], ['ana exemplo ' + HEADER_EMOJI_ALT, HEAD], ['Âna Exemplo ' + HEADER_EMOJI_ALT, HEAD],
      [HEAD, CHAT + ' \u{1f499}'], [HEAD, CHAT],
    ];
    for (const [header, base] of cases) {
      const f = fakeSendPage({ header });
      expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ chat: LIST, baseline: { ...BASE, chat: base } }))).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
    }
  });

  it('a linha da lista com o FE0F e não lida conta como a da conversa aberta: SEND_MISMATCH', async () => {
    const f = fakeSendPage({ header: HEAD, rows: [row(LIST, { markedUnread: true })] });
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ chat: HEAD, baseline: { ...BASE, chat: HEAD } }))).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
    expect(f.enters).toBe(0);
  });
});

describe('sendDraft no meio de uma sequência (sessão 4.13)', () => {
  it('a última mensagem ainda é a que o Zap mandou: envia; sem conferir a que saiu, sem lastId', async () => {
    const f = fakeSendPage();
    expect(await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ after: 'M2' }))).toMatchObject({ verified: true, lastId: 'NEW1' });
    const g = fakeSendPage({ appends: null });
    const r = await sendDraft(g.page, fakePace({ fake: g }).pace, opts({ after: 'M2' }));
    expect(r).toMatchObject({ sent: true, verified: false });
    expect(r).not.toHaveProperty('lastId');
  });

  it('outra mensagem no fim (alguém respondeu), antes ou durante a pausa: SEQUENCE_INTERRUPTED, sem Enter', async () => {
    const f = fakeSendPage();
    const r = await sendDraft(f.page, fakePace({ fake: f }).pace, opts({ after: 'M1' }));
    expect(r).toMatchObject({ ok: false, error: { code: 'SEQUENCE_INTERRUPTED' } });
    noContent(r);
    const g = fakeSendPage();
    const { pace } = fakePace({ fake: g, onSleep: () => { g.messages.push(raw('M3')); } });
    expect(await sendDraft(g.page, pace, opts({ after: 'M2' }))).toMatchObject({ ok: false, error: { code: 'SEQUENCE_INTERRUPTED' } });
    expect([f.enters, g.enters]).toEqual([0, 0]);
  });
});

describe('a última pergunta de um envio sem clique (sessão 4.21)', () => {
  const run = async (gate: () => Promise<boolean>, o: { fake?: Fake; cost?: (ms: number) => number } = {}) => {
    const f = o.fake ?? fakeSendPage();
    const r = await sendDraft(f.page, fakePace({ fake: f, ...(o.cost ? { cost: o.cost } : {}) }).pace, opts({ gate }));
    return { r, f };
  };
  it('sim: um Enter; a pergunta vem depois da pausa, uma vez', async () => {
    let asked = 0;
    const { r, f } = await run(async () => { asked++; return true; });
    expect(r).toMatchObject({ sent: true });
    expect([asked, f.enters]).toEqual([1, 1]);
  });
  it.each<[string, () => Promise<boolean>]>([
    ['não', async () => false], ['nem sim nem não', async () => 'true' as unknown as boolean], ['o service worker sumiu', async () => { throw new Error('x'); }], ['sem resposta', () => new Promise(() => {})],
  ])('%s: AUTO_HELD, nenhum Enter', async (_name, gate) => {
    const { r, f } = await run(gate);
    expect(r).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    expect(f.enters).toBe(0);
    noContent(r);
  });
  it('um sim que demorou não vale', async () => {
    let now = 0;
    const f = fakeSendPage();
    const pace: Pace = { sleep: async (ms) => void (now += ms > 1_000 ? 0 : ms), random: () => 0, now: () => now };
    const r = await sendDraft(f.page, pace, opts({ gate: async () => { now += 1_501; return true; } }));
    expect(r).toMatchObject({ ok: false, error: { code: 'AUTO_HELD' } });
    expect(f.enters).toBe(0);
  });
  it('a conversa, a caixa ou a última mensagem mudou enquanto ele respondia: o sim não basta', async () => {
    for (const change of [(f: Fake) => (f.header = 'Bruno Teste'), (f: Fake) => (f.box = 'outra coisa'), (f: Fake) => f.messages.push(raw('M3'))]) {
      const f = fakeSendPage();
      const { r } = await run(async () => { change(f); return true; }, { fake: f });
      expect(r).toMatchObject({ ok: false, error: { code: 'SEND_MISMATCH' } });
      expect(f.enters).toBe(0);
    }
  });
  it('depois do sim, nada de espera antes do Enter: tudo é relido na mesma tarefa', async () => {
    const f = fakeSendPage();
    await run(async () => { f.readsSinceSleep = []; return true; }, { fake: f });
    expect(new Set(f.readsAtEnter)).toEqual(new Set(['header', 'text', 'quote', 'unread', 'rows', 'messages', 'suggestions']));
  });
});
