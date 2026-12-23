// @vitest-environment jsdom
// Sessão 2.7: o type_draft mantém os emoticons como texto (o padrão), num editor falso que imita a troca do WhatsApp Web e a reversão com
// Backspace. Só texto inventado.
import { DRAFT_TYPED_CLEARED, LITERAL_EMOTICONS_MAX, WHATSAPP_EMOTICONS } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pressBackspace } from '../src/backspace';
import type { Pace } from '../src/chatlist';
import { answerTypeDraft, typeDraft } from '../src/draft';
import type { ComposerPage } from '../src/draft';
import type { Quoted } from '../src/messages';
import { COMPOSER_SELECTORS, queryFirst, readComposerText } from '../src/selectors';
import { EmoticonEditor, SWAPS_AFTER_DIGIT, SWAPS_AFTER_LETTER, swapFor } from './fixtures/emoticon-editor';
import type { EditorOptions } from './fixtures/emoticon-editor';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

const ALL = Object.keys(WHATSAPP_EMOTICONS);

interface PageOptions extends EditorOptions {
  hidden?: boolean;
  /** Depois de cada inserção (n a partir de 1), para simular alguém mexendo. */
  onInsert?: (ed: EmoticonEditor, n: number) => void;
  /** Antes de cada Backspace. false: a página recusa a tecla (foco ou cursor fora do lugar). */
  allowBackspace?: () => boolean;
}

function editorPage(o: PageOptions = {}) {
  const ed = new EmoticonEditor(o);
  /** O cabeçalho e a citação pendente, para um teste mudar no meio. */
  const screen: { header: string; quote: Quoted | null } = { header: 'Ana Exemplo', quote: null };
  const inserts: string[] = [];
  let clears = 0;
  /** O que a caixa tinha a cada Backspace. */
  const atBackspace: string[] = [];
  const page: ComposerPage = {
    headerTitle: () => screen.header,
    isHidden: () => o.hidden ?? false,
    unreadBelow: () => null,
    hasComposer: () => true,
    text: () => ed.text,
    pendingQuote: () => screen.quote,
    message: () => null,
    focus: async () => true,
    insertText(s) {
      inserts.push(s);
      ed.insert(s);
      o.onInsert?.(ed, inserts.length);
      return true;
    },
    insertLineBreak() {
      ed.lineBreak();
      return true;
    },
    pressBackspace() {
      if (o.allowBackspace?.() === false) return false;
      atBackspace.push(ed.text);
      ed.backspace();
      return true;
    },
    clear() {
      clears++;
      ed.clear();
      return true;
    },
  };
  return { page, ed, screen, inserts, atBackspace, clears: () => clears };
}

function fakePace(o: { seed?: number; cost?: (ms: number) => number; onSleep?: () => void } = {}) {
  let now = 0;
  let s = o.seed ?? 11;
  const pace: Pace = {
    sleep: async (ms) => {
      now += o.cost ? o.cost(ms) : ms;
      o.onSleep?.();
    },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}
const opts = (text: string, extra: object = {}) => ({ chat: 'Ana Exemplo', text, allowUnread: false, ...extra });
const message = (r: unknown): string => (r as { error: { message: string } }).error.message;

describe('o editor falso confere com o que foi medido ao vivo (2026-12-22)', () => {
  it('no começo de uma palavra trocam os 16; colados numa letra ou num dígito, só os medidos; ">:(" e os fora da tabela, nunca', () => {
    const typed = (t: string): string => {
      const ed = new EmoticonEditor();
      for (const c of t) ed.insert(c);
      return ed.text;
    };
    for (const e of ALL) {
      expect(typed('oi ' + e), e).toBe('oi ' + WHATSAPP_EMOTICONS[e]);
      expect(typed('oi' + e) !== 'oi' + e, e).toBe(SWAPS_AFTER_LETTER.includes(e));
    }
    expect([typed('1<3'), typed('4(y)'), typed('2:)'), typed('3:D')]).toEqual(['1\u{2764}', '4\u{1F44D}', '2:)', '3:D']);
    expect(SWAPS_AFTER_DIGIT).toEqual(['<3', '(y)']);
    expect(typed(':):)<3')).toBe('\u{1F642}:)\u{2764}');
    expect(typed('Data :Domingo')).toBe('Data \u{1F600}omingo');
    for (const e of [':p', ':*', 'B)', 'xD', ':|', ':o', ':/', '>:(']) expect(typed('a ' + e + ' b'), e).toBe('a ' + e + ' b');
    // De uma vez: o emoticon sozinho troca; "Teste :)" inteiro, não.
    expect(swapFor(':)', ':)')).toBe(':)');
    expect(swapFor('Teste :)', 'Teste :)')).toBeNull();
  });
});

describe('sessão 2.7: type_draft literal', () => {
  const cases: [string, string, number][] = [
    ['no meio', 'Oi <3 tudo bem', 1],
    ['no fim', 'Combinado :)', 1],
    ['no começo, e no começo de uma linha depois de linha em branco', ':) oi\n\n:( tchau', 2],
    ['vários seguidos', 'w :) :) <3 :(', 4],
    ['sem espaço entre eles', ':):)<3', 2],
    ['seguidos de pontuação', 'Oi :), tudo :D! certo ;)...', 3],
    ['no meio de uma palavra', 'Data :Domingo', 1],
    ['sobrepostos (":(" e depois "(y)" com o parêntese dele)', 'a :(y) b', 2],
    ['os 16 num texto só', ALL.join(' e '), 16],
    ['colados numa letra', ALL.map((e) => 'oi' + e).join(' '), SWAPS_AFTER_LETTER.length],
    ['colados num dígito', '1<3 4(y) 2:) 3:D', 2],
    ['fora da tabela', 'a :p b :* c B) d xD e >:( f :/ g', 0],
    ['com um emoji de verdade no texto', 'Oi \u{1F642} :) \u{2764}\u{FE0F} <3', 2],
  ];
  for (const [name, text, swaps] of cases) {
    it(name + ': a caixa fica igual ao texto, com um Backspace por troca', async () => {
      const f = editorPage();
      const r = await typeDraft(f.page, fakePace(), opts(text));
      expect(r).toMatchObject({ verified: true, swapsReverted: swaps });
      expect(f.ed.text).toBe(text);
      expect(f.ed.swaps).toBe(swaps);
      expect(f.ed.backspaces).toBe(swaps);
      expect(f.clears()).toBe(0);
    });
  }

  it('cada emoticon da tabela, em qualquer posição: o Backspace só sai com a caixa terminando no emoji dele', async () => {
    for (const e of ALL) {
      for (const text of [e, 'oi ' + e, 'oi ' + e + ' fim', 'oi' + e, '7' + e, 'a\n' + e + '\nb']) {
        const f = editorPage();
        expect(await typeDraft(f.page, fakePace(), opts(text)), text).toMatchObject({ verified: true });
        expect(f.ed.text, text).toBe(text);
        for (const box of f.atBackspace) expect(box.endsWith(WHATSAPP_EMOTICONS[e]!), text).toBe(true);
      }
    }
  });

  it('com emojiConversion: a troca fica, nenhum Backspace, verified', async () => {
    const f = editorPage();
    const r = await typeDraft(f.page, fakePace(), opts('Oi <3 tudo :) bem', { emojiConversion: true }));
    expect(r).toMatchObject({ verified: true });
    expect(r).not.toHaveProperty('swapsReverted');
    expect(f.ed.text).toBe('Oi \u{2764} tudo \u{1F642} bem');
    expect(f.ed.backspaces).toBe(0);
  });

  it('rajadas: o emoticon entra sozinho na inserção, e a caixa fica literal quer o editor troque no fim de uma rajada, quer não', async () => {
    const text = 'Uma mensagem comprida para forçar rajadas, com um :) no meio e outro <3 aqui. '.repeat(12) + 'Fim :-)';
    for (const burstsSwap of [false, true]) {
      const f = editorPage({ burstsSwap });
      const r = await typeDraft(f.page, fakePace(), opts(text));
      expect(r).toMatchObject({ verified: true, swapsReverted: 25 });
      expect(f.ed.text).toBe(text);
      expect(f.inserts.some((s) => s.length > 3)).toBe(true);
      // Nenhuma inserção leva um emoticon junto com outro texto.
      for (const s of f.inserts) expect(ALL.some((e) => s.includes(e) && s !== e), s).toBe(false);
    }
  });

  it('prazo: ' + LITERAL_EMOTICONS_MAX + ' emoticons num texto de 4000 caracteres cabem no type_draft; o tempo conta os Backspaces', async () => {
    const chunk = 'palavra comum aqui '.repeat(5);
    const text = Array.from({ length: LITERAL_EMOTICONS_MAX }, () => ':) ' + chunk).join('').slice(0, 3999).trimEnd();
    expect(text.length).toBeGreaterThan(3900);
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const t of [text, ':) '.repeat(LITERAL_EMOTICONS_MAX).trimEnd()]) {
        const f = editorPage();
        const r = await typeDraft(f.page, fakePace({ seed }), opts(t));
        expect(r).toMatchObject({ verified: true, swapsReverted: LITERAL_EMOTICONS_MAX });
        expect(f.ed.text).toBe(t);
        expect((r as { durationMs: number }).durationMs).toBeLessThanOrEqual(25_000);
      }
    }
  });

  it('prazo com a página lenta: a reta final guarda tempo para cada emoticon que falta (sem isso, eles passariam do prazo)', async () => {
    for (const floor of [150, 200, 250]) {
      const f = editorPage();
      const text = 'Começo comum da mensagem. ' + ':) '.repeat(floor === 250 ? 30 : LITERAL_EMOTICONS_MAX) + 'fim';
      const r = await typeDraft(f.page, fakePace({ cost: (ms) => Math.max(floor, ms) }), opts(text));
      expect(r, String(floor)).toMatchObject({ verified: true });
      expect(f.ed.text).toBe(text);
    }
  });

  it('o ritmo volta ao normal depois dos emoticons: o texto comum que sobra não vai em rajadas', async () => {
    const f = editorPage();
    const tail = 'e agora um resto de mensagem comum, sem nada para desfazer';
    expect(await typeDraft(f.page, fakePace(), opts(':) '.repeat(12) + tail))).toMatchObject({ verified: true, swapsReverted: 12 });
    expect(f.inserts.slice(-tail.length).join('')).toBe(tail);
  });

  it('aba em segundo plano (pausas de 1 s): poucos emoticons cabem; com muitos, para pelo prazo e apaga o que digitou', async () => {
    const slow = { cost: (ms: number) => Math.max(1000, ms) };
    const f = editorPage({ hidden: true });
    expect(await typeDraft(f.page, fakePace(slow), opts('Oi :) tudo bem? <3 Até quinta :-)'))).toMatchObject({ verified: true, swapsReverted: 3, tabHidden: true });
    expect(f.ed.text).toBe('Oi :) tudo bem? <3 Até quinta :-)');
    const g = editorPage({ hidden: true });
    const r = await typeDraft(g.page, fakePace(slow), opts(':) '.repeat(20) + 'fim'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('prazo') } });
    expect(message(r)).toContain(DRAFT_TYPED_CLEARED);
    expect(g.ed.text).toBe('');
  });

  it('emoticons demais: recusado antes de tocar em qualquer coisa; com emojiConversion, digita', async () => {
    const text = ':) '.repeat(LITERAL_EMOTICONS_MAX + 1) + 'fim';
    const f = editorPage();
    expect(await typeDraft(f.page, fakePace(), opts(text))).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: expect.stringContaining('Nada foi digitado') } });
    expect(f.inserts).toEqual([]);
    const g = editorPage();
    expect(await typeDraft(g.page, fakePace(), opts(text, { emojiConversion: true }))).toMatchObject({ verified: true });
  });
});

describe('sessão 2.7: o que não é a troca conhecida para do lado seguro, com no máximo um Backspace por troca', () => {
  const noContent = (r: unknown): void => {
    for (const w of ['Oi', 'tudo', ':)', '\u{1F642}']) expect(message(r)).not.toContain(w);
  };

  it('o Backspace não faz nada: um só, para ("não deu para voltar ao texto") e apaga o que era nosso', async () => {
    const f = editorPage({ backspace: 'ignore' });
    const r = await typeDraft(f.page, fakePace(), opts('Oi :) tudo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('trocou um emoticon por emoji e não deu para voltar ao texto (5 de 10') } });
    noContent(r);
    expect(f.ed.backspaces).toBe(1);
    expect(f.clears()).toBe(1);
    expect(f.ed.text).toBe('');
  });

  it('o Backspace apaga o emoji em vez de desfazer (como o deleteContentBackward medido): um só, para, sem digitar de novo nem apagar', async () => {
    const f = editorPage({ backspace: 'delete' });
    const r = await typeDraft(f.page, fakePace(), opts('Oi :) tudo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('não mexi nele') } });
    noContent(r);
    expect(f.ed.backspaces).toBe(1);
    expect(f.ed.text).toBe('Oi ');
    expect(f.clears()).toBe(0);
  });

  it('outro emoji no lugar, texto a mais junto da troca, ou duas trocas: nenhum Backspace', async () => {
    const last = 'Oi :)'.length;
    for (const change of ['Oi \u{1F60D}', 'Oi \u{1F642}x', 'Oi\u{1F642}', 'oi \u{1F642}', 'x']) {
      const f = editorPage({ onInsert: (ed, n) => { if (n === last) ed.text = change; } });
      const r = await typeDraft(f.page, fakePace(), opts('Oi :) tudo'));
      expect(r, change).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('o texto da caixa mudou') } });
      expect(f.ed.backspaces, change).toBe(0);
      expect(f.clears(), change).toBe(0);
      expect(f.ed.text, change).toBe(change);
    }
  });

  it('a troca só aparece depois de mais texto digitado: nenhum Backspace (apagaria outra coisa); para e apaga o que era nosso', async () => {
    const f = editorPage({ onInsert: (ed, n) => { ed.text = n === 5 ? 'Oi :)' : n === 7 ? 'Oi \u{1F642} t' : ed.text; } });
    const r = await typeDraft(f.page, fakePace(), opts('Oi :) tudo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
    expect(f.ed.backspaces).toBe(0);
    expect(f.ed.text).toBe('');
  });

  it('o usuário escreve ou desfaz a troca na pausa antes do Backspace: a tecla não sai', async () => {
    for (const [after, ok] of [['Oi \u{1F642}!', false], ['Oi :)', true]] as const) {
      const f = editorPage();
      let seen = 0;
      const pace = fakePace({ onSleep: () => { if (f.ed.text === 'Oi \u{1F642}' && ++seen === 2) f.ed.text = after; } });
      const r = await typeDraft(f.page, pace, opts('Oi :)'));
      expect(f.ed.backspaces, after).toBe(0);
      expect(f.ed.text, after).toBe(after);
      if (ok) expect(r).toMatchObject({ verified: true, swapsReverted: 0 });
      else expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
    }
  });

  it('a caixa sem o foco (ou o cursor fora do fim) na hora da tecla: para dizendo isso e apaga o que era nosso', async () => {
    const f = editorPage({ allowBackspace: () => false });
    const r = await typeDraft(f.page, fakePace(), opts('Oi :) tudo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('saiu do fim da caixa') } });
    expect(f.ed.backspaces).toBe(0);
    expect(f.ed.text).toBe('');
  });

  it('a conversa ou a citação muda na pausa antes do Backspace: a tecla não sai', async () => {
    const changes: [(s: { header: string; quote: Quoted | null }) => void, string][] = [
      [(s) => { s.header = 'Bruno Teste'; }, 'a conversa aberta mudou'],
      [(s) => { s.quote = { fromMe: true, text: 'Outra mensagem' }; }, 'citação'],
    ];
    for (const [change, why] of changes) {
      const f = editorPage();
      let seen = 0;
      // A 1ª pausa com o emoji na caixa é a de entre caracteres; a 2ª, a de antes do Backspace.
      const pace = fakePace({ onSleep: () => { if (f.ed.text === 'Oi \u{1F642}' && ++seen === 2) change(f.screen); } });
      const r = await typeDraft(f.page, pace, opts('Oi :) tudo'));
      expect(r, why).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining(why) } });
      expect(f.ed.backspaces, why).toBe(0);
    }
  });

  it('a pausa antes do Backspace estoura o prazo: a tecla não sai', async () => {
    const f = editorPage();
    let seen = 0;
    const pace = fakePace({ cost: (ms) => (f.ed.text === 'Oi \u{1F642}' && ++seen === 2 ? 60_000 : ms) });
    const r = await typeDraft(f.page, pace, opts('Oi :) tudo'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('prazo') } });
    expect(f.ed.backspaces).toBe(0);
    expect(f.ed.text).toBe('');
  });

  it('o editor só mostra o emoticon de volta um pouco depois do Backspace: a segunda olhada confere, sem outra tecla', async () => {
    const f = editorPage();
    const late: { text: string | null; pauses: number } = { text: null, pauses: 0 };
    f.page.pressBackspace = () => {
      const before = f.ed.text;
      f.ed.backspace();
      late.text = f.ed.text;
      f.ed.text = before;
      return true;
    };
    const pace = fakePace({ onSleep: () => { if (late.text !== null && ++late.pauses === 2) { f.ed.text = late.text; late.text = null; } } });
    expect(await typeDraft(f.page, pace, opts('Oi :)'))).toMatchObject({ verified: true, swapsReverted: 1 });
    expect(f.ed.backspaces).toBe(1);
  });

  it('uma troca que só aparece no fim de tudo: verified false (o envio não aperta Enter)', async () => {
    const f = editorPage();
    // Depois do Backspace vêm duas pausas: a de olhar (a troca foi desfeita) e a da conferência final, em que o editor troca de novo.
    let after = 0;
    const pace = fakePace({ onSleep: () => { if (f.ed.backspaces === 1 && ++after === 2) f.ed.text = 'Oi tudo \u{1F642}'; } });
    // Sem as pausas a mais de palavra e de pensar.
    pace.random = () => 0.99;
    expect(await typeDraft(f.page, pace, opts('Oi tudo :)'))).toMatchObject({ verified: false, swapsReverted: 1 });
    expect(f.ed.backspaces).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Na página de verdade (fixture): a tecla sintética, o cursor e o foco
// ---------------------------------------------------------------------------------------------

describe('sessão 2.7: domComposerPage e pressBackspace (fixture)', () => {
  const box = (): HTMLElement => queryFirst(document, COMPOSER_SELECTORS.input) as HTMLElement;
  let ed: EmoticonEditor;
  let events: { type: string; key?: string; code?: string; keyCode?: number; mods?: boolean; inBox: boolean }[];

  /** Desenha o texto do editor falso na caixa (um parágrafo por linha) e põe o cursor no fim. */
  function draw(): void {
    const el = box();
    el.replaceChildren(...ed.text.split('\n').map((l) => {
      const p = document.createElement('p');
      if (l === '') p.innerHTML = '<br data-lexical-managed-linebreak="true">';
      else {
        const s = document.createElement('span');
        s.setAttribute('data-lexical-text', 'true');
        s.textContent = l;
        p.appendChild(s);
      }
      return p;
    }));
    const lastText = el.lastElementChild!.querySelector('span')?.firstChild ?? null;
    document.getSelection()!.collapse(lastText ?? el.lastElementChild!, lastText ? lastText.textContent!.length : 0);
  }
  const fakeExecCommand = (command: string, _ui?: boolean, value?: string): boolean => {
    if (command !== 'insertText' || !document.activeElement?.closest('[contenteditable="true"]')) return false;
    ed.insert(value ?? '');
    draw();
    return true;
  };
  const onBeforeInput = (e: Event): void => {
    if (!(e instanceof InputEvent)) return;
    if (e.inputType === 'insertLineBreak') ed.lineBreak();
    else if (e.inputType === 'deleteContentBackward') ed.clear();
    else return;
    draw();
    e.preventDefault();
  };
  const onKeydown = (e: KeyboardEvent): void => {
    if (e.key !== 'Backspace' || !box().contains(e.target as Node)) return;
    ed.backspace();
    draw();
    e.preventDefault();
  };
  const record = (e: Event): void => {
    const k = e as KeyboardEvent;
    events.push({
      type: e.type, inBox: box().contains(e.target as Node),
      ...(e instanceof KeyboardEvent ? { key: k.key, code: k.code, keyCode: k.keyCode, mods: k.shiftKey || k.ctrlKey || k.altKey || k.metaKey } : {}),
    });
  };
  const RECORDED = ['keydown', 'keypress', 'keyup', 'submit'];

  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    ed = new EmoticonEditor();
    events = [];
    (document as unknown as { execCommand: typeof fakeExecCommand }).execCommand = fakeExecCommand;
    document.addEventListener('beforeinput', onBeforeInput);
    document.addEventListener('keydown', onKeydown);
    for (const t of RECORDED) window.addEventListener(t, record, true);
  });
  afterEach(() => {
    document.removeEventListener('beforeinput', onBeforeInput);
    document.removeEventListener('keydown', onKeydown);
    for (const t of RECORDED) window.removeEventListener(t, record, true);
  });

  it('um keydown e um keyup de Backspace por troca, sem modificador, só na caixa; nenhuma outra tecla, nunca Enter', async () => {
    const text = 'Oi, Ana <3\n\nTudo certo :) até :-D\nData :Domingo, ok<3';
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text }, fakePace());
    expect(r).toMatchObject({ verified: true, swapsReverted: 5, lines: 4 });
    expect(readComposerText(box())).toBe(text);
    const key = { key: 'Backspace', code: 'Backspace', keyCode: 8, mods: false, inBox: true };
    expect(events).toEqual(Array.from({ length: 5 }, () => [{ type: 'keydown', ...key }, { type: 'keyup', ...key }]).flat());
  });

  it('com emojiConversion: nenhuma tecla, a caixa com os emojis', async () => {
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi <3', emojiConversion: true }, fakePace());
    expect(r).toMatchObject({ verified: true });
    expect(readComposerText(box())).toBe('Oi \u{2764}');
    expect(events).toEqual([]);
  });

  it('texto sem emoticon: nenhuma tecla', async () => {
    expect(await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi, tudo bem? :p\nAté' }, fakePace())).toMatchObject({ verified: true, swapsReverted: 0 });
    expect(events).toEqual([]);
  });

  it('pressBackspace não dispara nada com seleção, com o cursor fora do fim, sem o foco ou fora da página', () => {
    ed.insert('Oi amigos');
    draw();
    const el = box();
    const node = el.querySelector('span')!.firstChild!;
    // Sem o foco.
    (document.activeElement as HTMLElement | null)?.blur();
    expect(pressBackspace(el)).toBe(false);
    el.focus();
    const sel = document.getSelection()!;
    // Uma seleção: a tecla apagaria tudo o que está selecionado.
    sel.setBaseAndExtent(node, 0, node, node.textContent!.length);
    expect(pressBackspace(el)).toBe(false);
    // Cursor no meio, ou antes de uma imagem de emoji.
    sel.collapse(node, 2);
    expect(pressBackspace(el)).toBe(false);
    sel.collapse(node, node.textContent!.length);
    const img = document.createElement('img');
    el.querySelector('p')!.appendChild(img);
    expect(pressBackspace(el)).toBe(false);
    img.remove();
    // Cursor fora da caixa.
    sel.collapse(document.body, 0);
    expect(pressBackspace(el)).toBe(false);
    expect(events).toEqual([]);
    sel.collapse(node, node.textContent!.length);
    expect(pressBackspace(el)).toBe(true);
    expect(events.map((e) => e.type)).toEqual(['keydown', 'keyup']);
    el.remove();
    expect(pressBackspace(el)).toBe(false);
  });

  it('o usuário seleciona o texto antes da tecla: nada é apagado por ela; para', async () => {
    const pace = fakePace({
      onSleep: () => {
        const node = box().querySelector('span')?.firstChild;
        if (node && node.textContent!.endsWith('\u{1F642}')) document.getSelection()!.setBaseAndExtent(node, 0, node, node.textContent!.length);
      },
    });
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text: 'Oi :) tudo' }, pace);
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('saiu do fim da caixa') } });
    expect(events).toEqual([]);
  });
});
