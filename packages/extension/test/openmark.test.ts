// @vitest-environment jsdom
// Marca de abertura (sessão 4.1): o open_chat e o open_contact a anotam no sucesso; o type_draft só anota a linha de base do envio
// se a marca for recente, da mesma conversa e a última mensagem ainda for a dela. Dados inventados.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BASELINE_MAX_AGE_MS, OPEN_MARK_SETTLE, clearOpenMark, markOpened, markOpenedSettled, noteBaseline, noteOpenMark, openMarkAllows,
  readLastMessageId, takeBaseline, takeOpenMark,
} from '../src/baseline';
import type { OpenMark } from '../src/baseline';
import type { Pace } from '../src/chatlist';
import { answerTypeDraft } from '../src/draft';
import { answerOpenChat } from '../src/openchat';
import { answerOpenSelfChat } from '../src/selfchat';
import { COMPOSER_SELECTORS, queryFirst, readComposerText } from '../src/selectors';
import { CHAT_ROWS, HEADER_EMOJI_ALT, LIST_EMOJI, WHATSAPP_APP_HTML, chatRow, emojiHeaderTitle, messageRow } from './fixtures/whatsapp-2026-12';

const CHAT = 'Ana Exemplo';
/** O open_chat do fluxo de envio (o único que anota a marca). */
const OPEN = { name: CHAT, verifyRow: true };
const MARK: OpenMark = { chat: CHAT, lastId: 'M2', at: 1_000 };

describe('openMarkAllows', () => {
  const now = (extra: Partial<OpenMark> = {}) => ({ chat: CHAT, lastId: 'M2', at: 1_000, ...extra });

  it('marca recente, da mesma conversa e com a mesma última mensagem: sim', () => {
    expect(openMarkAllows(MARK, now())).toBe(true);
    expect(openMarkAllows(MARK, now({ at: 1_000 + BASELINE_MAX_AGE_MS - 1 }))).toBe(true);
    // Mesma conversa pelo cleanText (espaços juntados, sem as pontas).
    expect(openMarkAllows(MARK, now({ chat: '  Ana   Exemplo ' }))).toBe(true);
    // Conversa sem nenhuma mensagem, nas duas pontas.
    expect(openMarkAllows({ ...MARK, lastId: null }, now({ lastId: null }))).toBe(true);
  });

  it('sem marca, velha, do futuro, de outra conversa ou com outra última mensagem: não', () => {
    expect(openMarkAllows(null, now())).toBe(false);
    expect(openMarkAllows(MARK, now({ at: 1_000 + BASELINE_MAX_AGE_MS }))).toBe(false);
    expect(openMarkAllows(MARK, now({ at: 999 }))).toBe(false);
    expect(openMarkAllows(MARK, now({ chat: 'Bruno Teste' }))).toBe(false);
    // Sem maiúsculas/acentos não vale: só o cleanText igual.
    expect(openMarkAllows(MARK, now({ chat: 'ana exemplo' }))).toBe(false);
    expect(openMarkAllows(MARK, now({ lastId: 'M3' }))).toBe(false);
    expect(openMarkAllows(MARK, now({ lastId: null }))).toBe(false);
    expect(openMarkAllows({ ...MARK, lastId: null }, now())).toBe(false);
  });

  it('sessão 4.5: só o FE0E/FE0F não conta (sameChatName); outro emoji ou nenhum: não', () => {
    const mark = { ...MARK, chat: CHAT + ' ' + HEADER_EMOJI_ALT };
    expect(openMarkAllows(mark, now({ chat: CHAT + ' ' + LIST_EMOJI }))).toBe(true);
    expect(openMarkAllows(mark, now({ chat: CHAT + ' \u{2764}\u{fe0e}' }))).toBe(true);
    expect(openMarkAllows(mark, now({ chat: CHAT + ' \u{1f499}' }))).toBe(false);
    expect(openMarkAllows(mark, now({ chat: CHAT }))).toBe(false);
  });

  it('a marca é de uso único (takeOpenMark a apaga) e clearOpenMark a esquece', () => {
    noteOpenMark(MARK);
    expect(takeOpenMark()).toEqual(MARK);
    expect(takeOpenMark()).toBeNull();
    noteOpenMark(MARK);
    clearOpenMark();
    expect(takeOpenMark()).toBeNull();
  });

  it('sessão 4.3: a origem do open_number vai na marca e na linha de base (cópias); sem ela, nenhuma chave origin', () => {
    // Número da faixa de ficção (Reino Unido).
    const origin = { kind: 'number' as const, number: '+447700900123' };
    noteOpenMark({ ...MARK, origin });
    origin.number = '+447700900456';
    expect(takeOpenMark()).toEqual({ ...MARK, origin: { kind: 'number', number: '+447700900123' } });
    noteOpenMark(MARK);
    expect(takeOpenMark()).not.toHaveProperty('origin');
    const o2 = { kind: 'number' as const, number: '+447700900123' };
    noteBaseline({ chat: CHAT, lastId: 'M2', at: 1_000, origin: o2 });
    o2.number = '+447700900456';
    expect(takeBaseline()).toEqual({ chat: CHAT, lastId: 'M2', at: 1_000, origin: { kind: 'number', number: '+447700900123' } });
    noteBaseline({ chat: CHAT, lastId: 'M2', at: 1_000 });
    expect(takeBaseline()).not.toHaveProperty('origin');
    // A origem não muda a regra da marca.
    expect(openMarkAllows({ ...MARK, origin: o2 }, { chat: CHAT, lastId: 'M2', at: 1_000 })).toBe(true);
  });
});

/** Relógio falso compartilhado (no content script de verdade, todos usam o mesmo relógio). */
function fakePace(start = 0) {
  let now = start;
  let s = 7;
  const pace: Pace = {
    sleep: async (ms) => { now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return { pace, advance: (ms: number) => { now += ms; } };
}

describe('open_chat, type_draft e a linha de base (fixture)', () => {
  const MANAGED_EMPTY = '<p dir="auto" class="selectable-text copyable-text"><br data-lexical-managed-linebreak="true"></p>';
  const box = (): HTMLElement => queryFirst(document, COMPOSER_SELECTORS.input) as HTMLElement;
  const messagesEl = (): Element => document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!;
  /** execCommand falso, como o do Chrome: só insertText, no último parágrafo da caixa com o foco. */
  const fakeExecCommand = (command: string, _ui?: boolean, value?: string): boolean => {
    const editable = document.activeElement?.closest('[contenteditable="true"]');
    if (!editable || command !== 'insertText') return false;
    const p = editable.lastElementChild ?? editable.appendChild(document.createElement('p'));
    p.querySelector('br[data-lexical-managed-linebreak]')?.remove();
    p.appendChild(document.createTextNode(value ?? ''));
    return true;
  };
  const newMessage = (): void => {
    messagesEl().insertAdjacentHTML('beforeend', messageRow({ id: '3A11C0DE0042AAAA0042', text: 'Mensagem inventada', time: '10:05', out: false, author: CHAT }));
  };

  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    // Sem não lidas abaixo da tela (a fixture tem o botão com 2).
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    (document as unknown as { execCommand: typeof fakeExecCommand }).execCommand = fakeExecCommand;
    box().innerHTML = MANAGED_EMPTY;
    takeBaseline();
    clearOpenMark();
  });

  it('sessão 4.13, no meio de uma sequência: com a mensagem esperada no fim, digita; com uma resposta depois dela, nada é digitado', async () => {
    const { pace } = fakePace();
    const after = readLastMessageId(document)!;
    newMessage();
    expect(await answerTypeDraft(document, { chat: CHAT, text: 'Segunda', after }, pace)).toMatchObject({ ok: false, error: { code: 'SEQUENCE_INTERRUPTED' } });
    expect(readComposerText(box())).toBe('');
    expect(await answerTypeDraft(document, { chat: CHAT, text: 'Segunda', after: readLastMessageId(document) }, pace)).toMatchObject({ verified: true });
  });

  it('sessão 4.5: nome com emoji (FE0F no title da linha, <img> sem ele no cabeçalho): open_chat, type_draft e a linha de base casam', async () => {
    document.querySelector('[data-testid="conversation-info-header-chat-title"]')!.outerHTML = emojiHeaderTitle(CHAT);
    const title = document.querySelector('[data-chatlist-index="0"] [data-testid="cell-frame-title"] span[title]')!;
    title.setAttribute('title', CHAT + ' ' + LIST_EMOJI);
    title.innerHTML = CHAT + ' <img alt="' + LIST_EMOJI + '">';
    const { pace } = fakePace();
    const head = CHAT + ' ' + HEADER_EMOJI_ALT;
    // O nome pedido é o da lista (com o FE0F); o devolvido é o do cabeçalho, que o fluxo passa adiante.
    const opened = await answerOpenChat(document, { name: CHAT + ' ' + LIST_EMOJI, verifyRow: true }, pace);
    expect(opened).toEqual({ name: head, opened: false });
    const lastId = readLastMessageId(document);
    expect(await answerTypeDraft(document, { chat: head, text: 'Oi, tudo bem?' }, pace)).toMatchObject({ chat: head, verified: true });
    expect(takeBaseline()).toMatchObject({ chat: head, lastId });
  });

  it('open_chat (já aberta) e logo o type_draft: a linha de base é anotada com a última mensagem; a marca é consumida', async () => {
    const { pace } = fakePace();
    expect(await answerOpenChat(document, OPEN, pace)).toEqual({ name: CHAT, opened: false });
    const lastId = readLastMessageId(document);
    expect(lastId).not.toBeNull();
    expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace)).toMatchObject({ verified: true });
    expect(takeBaseline()).toMatchObject({ chat: CHAT, lastId });
    expect(takeOpenMark()).toBeNull();
  });

  it('chegou mensagem entre o open_chat e o começo da digitação: o rascunho é digitado igual, mas sem linha de base', async () => {
    const { pace } = fakePace();
    await answerOpenChat(document, OPEN, pace);
    const before = readLastMessageId(document);
    newMessage();
    expect(readLastMessageId(document)).not.toBe(before);
    expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace)).toMatchObject({ verified: true });
    expect(readComposerText(box())).toBe('Oi, tudo bem?');
    expect(takeBaseline()).toBeNull();
  });

  it('sem open_chat antes, com a marca velha ou já usada: sem linha de base', async () => {
    const { pace, advance } = fakePace();
    await answerTypeDraft(document, { chat: CHAT, text: 'Oi' }, pace);
    expect(takeBaseline()).toBeNull();

    box().innerHTML = MANAGED_EMPTY;
    await answerOpenChat(document, OPEN, pace);
    advance(BASELINE_MAX_AGE_MS);
    await answerTypeDraft(document, { chat: CHAT, text: 'Oi' }, pace);
    expect(takeBaseline()).toBeNull();

    // Uso único: o segundo type_draft depois de um open_chat não tem marca.
    box().innerHTML = MANAGED_EMPTY;
    await answerOpenChat(document, OPEN, pace);
    await answerTypeDraft(document, { chat: CHAT, text: 'Oi' }, pace);
    expect(takeBaseline()).not.toBeNull();
    box().innerHTML = MANAGED_EMPTY;
    await answerTypeDraft(document, { chat: CHAT, text: 'Oi' }, pace);
    expect(takeBaseline()).toBeNull();
  });

  it('um type_draft que falha antes de digitar também consome a marca', async () => {
    const { pace } = fakePace();
    await answerOpenChat(document, OPEN, pace);
    box().innerHTML = '<p>texto inventado do usuário</p>';
    expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi' }, pace)).toMatchObject({ ok: false, error: { code: 'DRAFT_EXISTS' } });
    expect(takeOpenMark()).toBeNull();
  });

  it('um open_chat que falha apaga a marca anterior (e não anota outra)', async () => {
    const { pace } = fakePace();
    await answerOpenChat(document, OPEN, pace);
    // Texto na pesquisa: SEARCH_NOT_EMPTY antes de ler qualquer linha.
    const input = document.querySelector('[data-testid="chat-list-search-container"] input') as HTMLInputElement;
    input.value = 'x';
    expect(await answerOpenChat(document, OPEN, pace)).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(takeOpenMark()).toBeNull();
  });

  it('um open_chat sem verifyRow, ou com allowUnread ou allowMarked, no meio apaga a marca e não anota outra: sem linha de base', async () => {
    for (const middle of [{ name: CHAT }, { name: CHAT, verifyRow: true, allowUnread: true }, { name: CHAT, verifyRow: true, allowMarked: true }]) {
      const { pace } = fakePace();
      box().innerHTML = MANAGED_EMPTY;
      expect(await answerOpenChat(document, OPEN, pace)).toEqual({ name: CHAT, opened: false });
      expect(await answerOpenChat(document, middle, pace)).toMatchObject({ name: CHAT, opened: false });
      expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi' }, pace)).toMatchObject({ verified: true });
      expect(takeBaseline()).toBeNull();
    }
  });

  it('o open_chat com verifyRow que acha a linha não lida (com allowUnread: unreadRow) não anota a marca', async () => {
    const { pace } = fakePace();
    // A linha da conversa na lista com uma não lida.
    const spec = CHAT_ROWS.find((r) => r.title === CHAT)!;
    document.querySelector('[data-testid="list-item-0"]')!.outerHTML = chatRow({ ...spec, unreadLabel: '1 mensagem não lida', unreadText: '1' });
    noteOpenMark(MARK);
    expect(await answerOpenChat(document, { ...OPEN, allowUnread: true }, pace)).toEqual({ name: CHAT, opened: false, unreadRow: true });
    expect(takeOpenMark()).toBeNull();
    // Sem allowUnread, o verifyRow recusa (CHAT_UNREAD) e também não anota.
    noteOpenMark(MARK);
    expect(await answerOpenChat(document, OPEN, pace)).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(takeOpenMark()).toBeNull();
  });

  it('sessão 4.3: o type_draft leva a origem da marca (open_number) para a linha de base', async () => {
    const { pace } = fakePace();
    noteOpenMark({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: '+447700900123' } });
    expect(await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace)).toMatchObject({ verified: true });
    // at: a hora do começo da digitação (o relógio falso andou nas pausas).
    expect(takeBaseline()).toEqual({ chat: CHAT, lastId: readLastMessageId(document), at: expect.any(Number), origin: { kind: 'number', number: '+447700900123' } });
  });

  it('sessão 4.3: um open_chat depois do open_number troca a marca por uma sem origem; a linha de base fica sem origem', async () => {
    const { pace } = fakePace();
    noteOpenMark({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: '+447700900123' } });
    expect(await answerOpenChat(document, OPEN, pace)).toEqual({ name: CHAT, opened: false });
    await answerTypeDraft(document, { chat: CHAT, text: 'Oi, tudo bem?' }, pace);
    const b = takeBaseline();
    expect(b).toMatchObject({ chat: CHAT });
    expect(b).not.toHaveProperty('origin');
  });

  it('sessão 4.3: o open_self_chat apaga a marca (e não anota outra), dê certo ou não', async () => {
    const { pace } = fakePace();
    noteOpenMark({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: '+447700900123' } });
    await answerOpenSelfChat(document, {}, pace);
    expect(takeOpenMark()).toBeNull();
  });

  it('a marca é anotada no sucesso, com a conversa devolvida, a última mensagem e a hora do relógio', async () => {
    const { pace } = fakePace(5_000);
    await answerOpenChat(document, OPEN, pace);
    expect(takeOpenMark()).toEqual({ chat: CHAT, lastId: readLastMessageId(document), at: 5_000 });
    markOpened(document, CHAT, 7);
    expect(takeOpenMark()).toEqual({ chat: CHAT, lastId: readLastMessageId(document), at: 7 });
  });
});

describe('markOpenedSettled: a marca de uma conversa aberta agora espera as linhas assentarem', () => {
  /** Página falsa: a última linha de mensagem é ids[i], e cada pausa avança i (até o fim da lista). */
  function fakeConversation(ids: (string | null)[]) {
    let i = 0;
    const doc = { now: () => ids[Math.min(i, ids.length - 1)] ?? null, step: () => { i++; } };
    return { doc };
  }
  /** Relógio falso; cada pausa custa o pedido vezes slow e chama onSleep. */
  function pace0(o: { slow?: number; onSleep?: () => void } = {}) {
    let now = 0;
    let s = 3;
    const sleeps: number[] = [];
    const pace: Pace = {
      sleep: async (ms) => { sleeps.push(ms); o.onSleep?.(); now += ms * (o.slow ?? 1); },
      random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
      now: () => now,
    };
    return { pace, sleeps };
  }
  const MANAGED = (ids: (string | null)[]) => {
    // Desenha a conversa da fixture com só a última linha mudando: a leitura de verdade (readLastMessageId).
    const f = fakeConversation(ids);
    const render = (): void => {
      const id = f.doc.now();
      const el = document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!;
      el.querySelectorAll('[data-zap-extra]').forEach((x) => x.remove());
      if (id !== null) {
        el.insertAdjacentHTML('beforeend', messageRow({ id, text: 'Mensagem inventada', time: '10:05', out: false, author: CHAT }));
        el.lastElementChild!.setAttribute('data-zap-extra', '');
      }
    };
    render();
    return { step: () => { f.doc.step(); render(); } };
  };
  const ID = (n: number) => '3A11C0DE00' + String(n).padStart(2, '0') + 'AAAA0042';

  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    clearOpenMark();
  });

  it('a última linha muda durante o desenho e depois assenta: anota a assentada', async () => {
    const c = MANAGED([ID(1), ID(2), ID(3), ID(3)]);
    const { pace, sleeps } = pace0({ onSleep: c.step });
    await markOpenedSettled(document, CHAT, pace, { fresh: true, hidden: false, endBy: Infinity });
    expect(takeOpenMark()).toMatchObject({ chat: CHAT, lastId: ID(3) });
    expect(sleeps).toHaveLength(3);
    for (const ms of sleeps) expect(ms).toBeGreaterThanOrEqual(OPEN_MARK_SETTLE.gapMs[0]), expect(ms).toBeLessThanOrEqual(OPEN_MARK_SETTLE.gapMs[1]);
  });

  it('não assenta: para no teto (pelo relógio, nenhuma pausa começa depois dele) e anota o último lido', async () => {
    const c = MANAGED(Array.from({ length: 50 }, (_, i) => ID(i)));
    const { pace } = pace0({ onSleep: c.step });
    await markOpenedSettled(document, CHAT, pace, { fresh: true, hidden: false, endBy: Infinity });
    expect(pace.now()).toBeLessThanOrEqual(OPEN_MARK_SETTLE.maxMs);
    expect(takeOpenMark()).toMatchObject({ lastId: readLastMessageId(document), at: pace.now() });
  });

  it('timers lentos: o teto vale pelo relógio, não pelo número de leituras; endBy corta antes do teto', async () => {
    const c = MANAGED(Array.from({ length: 50 }, (_, i) => ID(i)));
    const slow = pace0({ slow: 3, onSleep: c.step });
    await markOpenedSettled(document, CHAT, slow.pace, { fresh: true, hidden: false, endBy: Infinity });
    expect(slow.sleeps.length).toBeLessThanOrEqual(2);
    expect(takeOpenMark()).not.toBeNull();
    const cut = pace0({ onSleep: c.step });
    await markOpenedSettled(document, CHAT, cut.pace, { fresh: true, hidden: false, endBy: 450 });
    expect(cut.pace.now()).toBeLessThanOrEqual(450);
    expect(takeOpenMark()).not.toBeNull();
  });

  it('nenhuma linha ainda (null) não conta como assentada: espera aparecer', async () => {
    // A conversa ainda sem nenhuma linha desenhada.
    document.querySelector('[data-testid="conversation-panel-messages"] [data-tab="8"]')!.innerHTML = '';
    expect(readLastMessageId(document)).toBeNull();
    const c = MANAGED([null, null, ID(7), ID(7)]);
    const { pace } = pace0({ onSleep: c.step });
    await markOpenedSettled(document, CHAT, pace, { fresh: true, hidden: false, endBy: Infinity });
    expect(takeOpenMark()).toMatchObject({ lastId: ID(7) });
  });

  it('já aberta (fresh false) ou aba escondida: anota na hora, sem pausa', async () => {
    for (const o of [{ fresh: false, hidden: false }, { fresh: true, hidden: true }]) {
      const { pace, sleeps } = pace0();
      await markOpenedSettled(document, CHAT, pace, { ...o, endBy: Infinity });
      expect(sleeps).toEqual([]);
      expect(takeOpenMark()).toEqual({ chat: CHAT, lastId: readLastMessageId(document), at: 0 });
    }
  });

  it('sessão 4.3: com origin (o open_number), a marca a leva', async () => {
    const { pace } = pace0();
    await markOpenedSettled(document, CHAT, pace, { fresh: false, hidden: false, endBy: Infinity, origin: { kind: 'number', number: '+447700900123' } });
    expect(takeOpenMark()).toEqual({ chat: CHAT, lastId: readLastMessageId(document), at: 0, origin: { kind: 'number', number: '+447700900123' } });
  });

  it('a leitura lança: não propaga, e a marca fica apagada', async () => {
    const broken = { querySelector: () => { throw new Error('quebrou'); }, querySelectorAll: () => { throw new Error('quebrou'); } } as unknown as ParentNode;
    noteOpenMark(MARK);
    await expect(markOpenedSettled(broken, CHAT, pace0().pace, { fresh: true, hidden: false, endBy: Infinity })).resolves.toBeUndefined();
    expect(takeOpenMark()).toBeNull();
    noteOpenMark(MARK);
    expect(() => markOpened(broken, CHAT, 0)).not.toThrow();
    expect(takeOpenMark()).toBeNull();
  });
});
