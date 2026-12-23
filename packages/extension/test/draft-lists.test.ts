// @vitest-environment jsdom
// Sessão 2.6: rascunhos com listas numeradas e marcadores, numa página falsa que imita o editor do WhatsApp Web (lido ao vivo em
// 2026-12-22, docs/dom-map.md "Listas e marcadores no compositor"). Só texto inventado.
import { draftMatches } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { answerTypeDraft, typeDraft } from '../src/draft';
import type { ComposerPage } from '../src/draft';
import { COMPOSER_SELECTORS, queryFirst, readComposerText } from '../src/selectors';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

/** Mesmo formato do rascunho que falhou em 2026-12-22 (saudação, lista numerada no meio, linha em branco, fecho), com texto inventado. */
const DRAFT =
  'Oi, Carla!! Deu tudo certo, já conferi aqui :)\n\n' +
  'Só que esse acesso é o de testes do portal. Para valer de verdade, falta ativar a conta nova:\n' +
  '1. Entra no portal e confirma o cadastro (seus dados, documento e endereço)\n' +
  '2. Em Ajustes > Avisos, liga o e-mail e o SMS\n\n' +
  'Quando terminar, me avisa que eu te mando um link para conectar na agenda. É só clicar em autorizar e pronto!';

type Action = { kind: 'focus' } | { kind: 'insertText'; value: string } | { kind: 'insertLineBreak' } | { kind: 'clear' };
interface Para { kind: 'plain' | 'num' | 'bullet'; text: string }
/**
 * Quando o editor falso transforma o começo da linha em item de lista: 'char' só quando o espaço depois do marcador é digitado
 * sozinho (como o atalho de markdown do Lexical); 'burst' com qualquer inserção que deixe a linha começando com o marcador; 'off'
 * nunca (versão sem listas).
 */
type Mode = 'char' | 'burst' | 'off';

const nextMarker = (p: Para): string => (p.kind === 'num' ? String(Number(/^\d+/u.exec(p.text)![0]) + 1) + '. ' : '\u{2022} ');
const markerOnly = (p: Para): boolean => (p.kind === 'num' ? /^\d+\. $/u.test(p.text) : p.text === '\u{2022} ');

/** Página falsa com o editor de listas do WhatsApp: um parágrafo por linha, o marcador automático na quebra e a saída da lista. */
function listPage(
  mode: Mode,
  o: {
    autoNext?: (p: Para) => string;
    exitMakesNewLine?: boolean;
    failBreaksFrom?: number;
    /** O marcador automático só aparece na próxima inserção (editor que atualiza depois de a linha nova ser lida). */
    lateMarker?: boolean;
    /** Depois de cada quebra (n a partir de 1), para simular alguém mexendo na caixa. */
    onBreak?: (paras: Para[], n: number) => void;
  } = {},
) {
  const paras: Para[] = [{ kind: 'plain', text: '' }];
  const actions: Action[] = [];
  let breaks = 0;
  let late: Para | null = null;
  const text = (): string => paras.map((p) => p.text).join('\n');
  const page: ComposerPage = {
    headerTitle: () => 'Ana Exemplo',
    isHidden: () => false,
    unreadBelow: () => null,
    hasComposer: () => true,
    text,
    pendingQuote: () => null,
    message: () => null,
    async focus() {
      actions.push({ kind: 'focus' });
      return true;
    },
    insertText(s) {
      const p = paras.at(-1)!;
      if (late !== null) {
        p.kind = late.kind;
        p.text = late.text + p.text;
        late = null;
      }
      p.text += s;
      actions.push({ kind: 'insertText', value: s });
      const trigger =
        p.kind === 'plain' &&
        (mode === 'char' ? s === ' ' && /^(?:\d{1,9}\.|[-*]) $/u.test(p.text) : mode === 'burst' && /^(?:\d{1,9}\.|[-*]) /u.test(p.text));
      if (trigger) {
        if (/^\d/u.test(p.text)) p.kind = 'num';
        else {
          p.kind = 'bullet';
          p.text = '\u{2022}' + p.text.slice(1);
        }
      }
      return true;
    },
    insertLineBreak() {
      if (o.failBreaksFrom !== undefined && breaks >= o.failBreaksFrom) return false;
      breaks++;
      actions.push({ kind: 'insertLineBreak' });
      const p = paras.at(-1)!;
      if (p.kind === 'plain') paras.push({ kind: 'plain', text: '' });
      else if (markerOnly(p)) {
        if (o.exitMakesNewLine) paras.push({ kind: 'plain', text: '' });
        else paras[paras.length - 1] = { kind: 'plain', text: '' };
      } else if (o.lateMarker) {
        late = { kind: p.kind, text: nextMarker(p) };
        paras.push({ kind: 'plain', text: '' });
      } else paras.push({ kind: p.kind, text: o.autoNext?.(p) ?? nextMarker(p) });
      o.onBreak?.(paras, breaks);
      return true;
    },
    // Este editor falso nunca troca emoticons: a digitação não tem o que desfazer.
    pressBackspace: () => { throw new Error('Backspace sem troca de emoticon'); },
    clear() {
      paras.splice(0, paras.length, { kind: 'plain', text: '' });
      actions.push({ kind: 'clear' });
      return true;
    },
  };
  const count = (kind: Action['kind']): number => actions.filter((a) => a.kind === kind).length;
  return { page, actions, paras, text, count };
}

function fakePace(o: { cost?: (ms: number) => number } = {}) {
  let now = 0;
  let s = 11;
  const pace: Pace = {
    sleep: async (ms) => {
      now += o.cost ? o.cost(ms) : ms;
    },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

/** Com orçamento folgado, a digitação vai um caractere por vez (o editor 'char' vê o espaço sozinho); o padrão junta caracteres. */
const opts = (text: string) => ({ chat: 'Ana Exemplo', text, allowUnread: false, budgetMs: 120_000, deadlineMs: 180_000 });
const tightOpts = (text: string) => ({ chat: 'Ana Exemplo', text, allowUnread: false });
const lineCount = (t: string): number => t.split('\n').length;

describe('sessão 2.6: type_draft com lista numerada (o rascunho que falhou, com texto inventado)', () => {
  for (const mode of ['char', 'burst', 'off'] as const) {
    it(`editor ${mode}: não repete o número automático, sai da lista antes da linha em branco e a caixa fica igual ao rascunho`, async () => {
      const f = listPage(mode);
      const r = await typeDraft(f.page, fakePace(), opts(DRAFT));
      expect(r).toMatchObject({ chat: 'Ana Exemplo', verified: true, lines: lineCount(DRAFT) });
      // O número da lista não muda o texto: a caixa tem exatamente o rascunho (nada de "2. 2.").
      expect(f.text()).toBe(DRAFT);
      expect(f.paras.filter((p) => p.kind === 'num')).toHaveLength(mode === 'off' ? 0 : 2);
      // Uma quebra por linha e, com a lista, mais uma para sair dela (antes da linha em branco).
      expect(f.count('insertLineBreak')).toBe(lineCount(DRAFT) - 1 + (mode === 'off' ? 0 : 1));
      // Com o "2. " automático, a linha 2 começa a ser digitada depois dele.
      const inserted = f.actions.flatMap((a) => (a.kind === 'insertText' ? [a.value] : [])).join('');
      expect(inserted.includes('2. ')).toBe(mode === 'off');
      expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
    });
  }

  it('orçamento padrão (dois caracteres por inserção) e aba lenta (pausas de 1 s, rajadas): também confere, nos três editores', async () => {
    for (const mode of ['char', 'burst', 'off'] as const) {
      const f = listPage(mode);
      expect(await typeDraft(f.page, fakePace(), tightOpts(DRAFT)), mode).toMatchObject({ verified: true });
      expect(f.text(), mode).toBe(DRAFT);
      expect(f.actions.some((a) => a.kind === 'insertText' && a.value.length > 1), mode).toBe(true);
    }
    for (const mode of ['char', 'burst', 'off'] as const) {
      const f = listPage(mode);
      const r = await typeDraft(f.page, fakePace({ cost: (ms) => Math.max(1000, ms) }), tightOpts(DRAFT));
      expect(r, mode).toMatchObject({ verified: true });
      expect(f.text(), mode).toBe(DRAFT);
    }
  });
});

describe('sessão 2.6: marcadores e saídas da lista', () => {
  it('"- " e "* " viram "• " na caixa e continuam sozinhos; a conferência aceita só essa troca', async () => {
    const text = 'Pra levar no sábado:\n- água\n- protetor\n* chapéu\n\nAté lá!';
    const f = listPage('char');
    const r = await typeDraft(f.page, fakePace(), opts(text));
    expect(r).toMatchObject({ verified: true });
    expect(f.text()).toBe('Pra levar no sábado:\n\u{2022} água\n\u{2022} protetor\n\u{2022} chapéu\n\nAté lá!');
    expect(draftMatches(f.text(), text)).toBe(true);
    expect(f.count('insertLineBreak')).toBe(lineCount(text) - 1 + 1);
  });

  it('texto comum logo depois de um item (sem linha em branco): sai da lista com mais uma quebra, sem linha a mais', async () => {
    const text = '1. Primeiro passo\nDepois disso é só esperar.';
    const f = listPage('char');
    expect(await typeDraft(f.page, fakePace(), opts(text))).toMatchObject({ verified: true });
    expect(f.text()).toBe(text);
    expect(f.paras.map((p) => p.kind)).toEqual(['num', 'plain']);
    expect(f.count('insertLineBreak')).toBe(2);
  });

  it('outro número na linha seguinte, ou lista nova depois da linha em branco: sai da lista e digita o número do rascunho', async () => {
    for (const text of ['1. Um\n3. Três', '1. Um\n\n2. Dois', '1. Um\n1. De novo', 'Itens:\n1. um\n2. ']) {
      const f = listPage('char');
      expect(await typeDraft(f.page, fakePace(), opts(text)), text).toMatchObject({ verified: true });
      expect(f.text(), text).toBe(text);
    }
  });

  it('lista que continua até o fim, com mais de 9 itens: nenhum número digitado depois do primeiro', async () => {
    const text = Array.from({ length: 12 }, (_, i) => String(i + 1) + '. item ' + String(i + 1)).join('\n');
    const f = listPage('char');
    expect(await typeDraft(f.page, fakePace(), opts(text))).toMatchObject({ verified: true });
    expect(f.text()).toBe(text);
    const inserted = f.actions.flatMap((a) => (a.kind === 'insertText' ? [a.value] : [])).join('');
    expect(inserted.startsWith('1. item 1')).toBe(true);
    expect(inserted.includes('10. ')).toBe(false);
    expect(f.count('insertLineBreak')).toBe(11);
  });
});

describe('sessão 2.6: misturas', () => {
  it('começa com marcadores (com emoticons), depois uma lista numerada e texto: verified', async () => {
    const text = '- Oi :)\n- tudo certo? <3\n1. primeiro\n2. segundo\nFim.';
    for (const mode of ['char', 'burst', 'off'] as const) {
      const f = listPage(mode);
      expect(await typeDraft(f.page, fakePace(), opts(text)), mode).toMatchObject({ verified: true });
      expect(draftMatches(f.text(), text), mode).toBe(true);
      if (mode !== 'off') expect(f.text(), mode).toBe('\u{2022} Oi :)\n\u{2022} tudo certo? <3\n1. primeiro\n2. segundo\nFim.');
    }
  });
});

describe('sessão 2.6: o que não é a lista conhecida para do lado seguro', () => {
  it('marcador automático inesperado (outro número): DRAFT_INTERRUPTED só com contagens; nada mais é digitado nem apagado', async () => {
    const f = listPage('char', { autoNext: () => '7. ' });
    const r = await typeDraft(f.page, fakePace(), opts(DRAFT));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('o texto da caixa mudou') } });
    const msg = (r as { error: { message: string } }).error.message;
    for (const word of ['Carla', 'portal', 'Ajustes', '7.']) expect(msg).not.toContain(word);
    const last = f.actions.at(-1)!;
    expect(last.kind).toBe('insertLineBreak');
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
  });

  it('a quebra no item vazio cria uma linha nova em vez de sair da lista: para, sem digitar a linha seguinte', async () => {
    const f = listPage('char', { exitMakesNewLine: true });
    const r = await typeDraft(f.page, fakePace(), opts('1. Um\nTexto'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED' } });
    expect(f.text()).toBe('1. Um\n2. \n');
    expect(f.actions.some((a) => a.kind === 'insertText' && a.value.includes('T'))).toBe(false);
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
  });

  it('a caixa para de aceitar a quebra que sai da lista: para e apaga o que era nosso (com o marcador automático)', async () => {
    // Quebras: 0 abre a linha 2 (põe "2. "), 1 sairia da lista.
    const f = listPage('char', { failBreaksFrom: 1 });
    const r = await typeDraft(f.page, fakePace(), opts('1. Um\nTexto'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('perdeu o foco') } });
    expect(f.actions.at(-1)).toEqual({ kind: 'clear' });
    expect(f.text()).toBe('');
  });

  it('marcador que só aparece depois de a linha nova ser lida: para do lado seguro (sem apagar o que não é exatamente nosso)', async () => {
    for (const text of ['1. Um\n2. Dois', '1. Um\nTexto']) {
      const f = listPage('char', { lateMarker: true });
      const r = await typeDraft(f.page, fakePace(), opts(text));
      expect(r, text).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('o texto da caixa mudou') } });
      expect(f.actions.some((a) => a.kind === 'clear'), text).toBe(false);
    }
  });

  it('alguém escreve na linha nova enquanto o marcador automático está lá: para, sem apagar nada', async () => {
    const f = listPage('char', { onBreak: (paras, n) => { if (n === 1) paras.at(-1)!.text += 'x'; } });
    const r = await typeDraft(f.page, fakePace(), opts('1. Um\n2. Dois'));
    expect(r).toMatchObject({ ok: false, error: { code: 'DRAFT_INTERRUPTED', message: expect.stringContaining('o texto da caixa mudou') } });
    expect(f.text()).toBe('1. Um\n2. x');
    expect(f.actions.some((a) => a.kind === 'clear')).toBe(false);
  });

  it('item vazio no meio do texto ("2. " ou "- " sozinho antes de outra linha): recusado antes de tocar em qualquer coisa', async () => {
    for (const text of ['1. Um\n2. \n3. Três', 'Lista:\n- \nFim', '* \nFim', 'a\n\u{2022} \nb']) {
      const f = listPage('char');
      const r = await typeDraft(f.page, fakePace(), opts(text));
      expect(r, text).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: expect.stringContaining('Nada foi digitado') } });
      expect(f.actions, text).toEqual([]);
    }
    // Na última linha, ou com algo depois do marcador, segue.
    for (const text of ['Itens:\n1. um\n2. ', '1. Um\n2.  \nFim', '- a\n-\nb']) {
      const f = listPage('off');
      expect(await typeDraft(f.page, fakePace(), opts(text)), text).toMatchObject({ verified: true });
    }
  });

  it('"• " no meio da linha, ou onde o rascunho não tem "- "/"* ", não é aceito', () => {
    expect(draftMatches('Oi \u{2022} tudo', 'Oi - tudo')).toBe(false);
    expect(draftMatches('\u{2022} tudo', 'tudo')).toBe(false);
    expect(draftMatches('\u{2022} tudo', '+ tudo')).toBe(false);
    expect(draftMatches('- tudo', '\u{2022} tudo')).toBe(false);
    expect(draftMatches('\u{2022} tudo', '- tudo')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Na página de verdade (fixture), com um Lexical falso que monta os parágrafos como o WhatsApp de 2026-12-22.
// ---------------------------------------------------------------------------------------------

const P_PLAIN = 'text-indent: 0px; margin-top: 0px; margin-bottom: 0px;';
const P_NUM = 'text-indent: -2ch; margin-top: 0px; margin-bottom: 0px; padding-inline-start: calc(0.75 * var(--lexical-indent-base-value, 40px));';
const P_BULLET = 'text-indent: -12px; margin-top: 0px; margin-bottom: 0px; padding-inline-start: calc(0.75 * var(--lexical-indent-base-value, 40px));';

function span(text: string, plain?: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.setAttribute('data-lexical-text', 'true');
  if (plain !== undefined) s.setAttribute('data-plain-text', plain);
  s.textContent = text;
  return s;
}
function paragraph(style: string, ...children: Node[]): HTMLParagraphElement {
  const p = document.createElement('p');
  p.setAttribute('dir', 'ltr');
  p.setAttribute('style', style);
  if (children.length === 0) {
    const br = document.createElement('br');
    br.setAttribute('data-lexical-managed-linebreak', 'true');
    p.appendChild(br);
  } else for (const c of children) p.appendChild(c);
  return p;
}
const itemKind = (p: Element): 'num' | 'bullet' | null => {
  const style = p.getAttribute('style') ?? '';
  return style.startsWith('text-indent: -2ch') ? 'num' : style.startsWith('text-indent: -12px') ? 'bullet' : null;
};

describe('sessão 2.6: domComposerPage com o editor de listas (fixture)', () => {
  const box = (): HTMLElement => queryFirst(document, COMPOSER_SELECTORS.input) as HTMLElement;
  let inputTypes: string[];
  let commands: string[];
  let keys: number;

  /** execCommand falso: só insertText, no fim do último parágrafo; o atalho de lista quando o espaço fecha "1." ou "-"/"*". */
  function fakeExecCommand(command: string, _ui?: boolean, value?: string): boolean {
    commands.push(command);
    const editable = document.activeElement?.closest('[contenteditable="true"]');
    if (!editable || command !== 'insertText') return false;
    let p = editable.lastElementChild;
    if (!p) editable.appendChild((p = paragraph(P_PLAIN)));
    p.querySelector('br[data-lexical-managed-linebreak]')?.remove();
    p.appendChild(document.createTextNode(value ?? ''));
    // Como o WhatsApp real (o "2. " automático apareceu num rascunho digitado em rajadas): vale qualquer inserção que deixe a
    // linha começando com o marcador.
    const t = p.textContent ?? '';
    const num = /^(\d{1,9}\.) /u.exec(t);
    if (itemKind(p) === null && (num !== null || /^[-*] /u.test(t))) {
      const item = num !== null ? paragraph(P_NUM, span(num[1]!), span(t.slice(num[1]!.length))) : paragraph(P_BULLET, span('\u{2022}', '*'), span(t.slice(1)));
      p.replaceWith(item);
      caretAtEnd(item);
    }
    return true;
  }
  const caretAtEnd = (p: Element): void => {
    const range = document.createRange();
    range.selectNodeContents(p);
    range.collapse(false);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
  };
  /** Lexical falso: a quebra cria um parágrafo novo; num item, o próximo marcador; num item vazio, sai da lista. */
  const fakeLexical = (e: Event): void => {
    const editable = e.target instanceof Element ? e.target.closest('[contenteditable="true"]') : null;
    if (!editable || !(e instanceof InputEvent)) return;
    inputTypes.push(e.inputType);
    if (e.inputType === 'insertLineBreak') {
      const p = editable.lastElementChild!;
      const kind = itemKind(p);
      const t = p.textContent ?? '';
      let next: Element;
      if (kind === null) editable.appendChild((next = paragraph(P_PLAIN)));
      else if (/^(?:\d+\.|\u{2022}) $/u.test(t)) p.replaceWith((next = paragraph(P_PLAIN)));
      else if (kind === 'num') editable.appendChild((next = paragraph(P_NUM, span(String(Number(/^\d+/u.exec(t)![0]) + 1) + '.'), span(' '))));
      else editable.appendChild((next = paragraph(P_BULLET, span('\u{2022}', '*'), span(' '))));
      caretAtEnd(next);
      e.preventDefault();
    } else if (e.inputType === 'deleteContentBackward') {
      editable.innerHTML = '<p><br data-lexical-managed-linebreak="true"></p>';
      e.preventDefault();
    }
  };
  const onKey = (): void => {
    keys++;
  };

  beforeEach(() => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
    inputTypes = [];
    commands = [];
    keys = 0;
    (document as unknown as { execCommand: typeof fakeExecCommand }).execCommand = fakeExecCommand;
    document.addEventListener('beforeinput', fakeLexical);
    for (const t of ['keydown', 'keypress', 'keyup']) window.addEventListener(t, onKey, true);
  });
  afterEach(() => {
    document.removeEventListener('beforeinput', fakeLexical);
    for (const t of ['keydown', 'keypress', 'keyup']) window.removeEventListener(t, onKey, true);
  });

  it('o rascunho com lista numerada: verified, a caixa lida igual ao rascunho, só insertText e insertLineBreak, nenhuma tecla', async () => {
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text: DRAFT }, fakePace());
    // A digitação padrão junta caracteres numa inserção: o editor falso (como o real) faz a lista mesmo assim.
    expect(commands.length).toBeLessThan(DRAFT.length);
    expect(r).toMatchObject({ chat: 'Ana Exemplo', verified: true, lines: lineCount(DRAFT) });
    expect(readComposerText(box())).toBe(DRAFT);
    expect(box().querySelectorAll('p[style^="text-indent: -2ch"]')).toHaveLength(2);
    expect(new Set(commands)).toEqual(new Set(['insertText']));
    expect(new Set(inputTypes)).toEqual(new Set(['insertLineBreak']));
    expect(inputTypes).toHaveLength(lineCount(DRAFT));
    expect(keys).toBe(0);
  });

  it('marcadores: a caixa mostra "• " (span com data-plain-text "*") e a conferência aceita', async () => {
    const text = 'Lista:\n- pão\n- café\nE só.';
    const r = await answerTypeDraft(document, { chat: 'Ana Exemplo', text }, fakePace());
    expect(r).toMatchObject({ verified: true });
    expect(readComposerText(box())).toBe('Lista:\n\u{2022} pão\n\u{2022} café\nE só.');
    expect(box().querySelectorAll('span[data-plain-text="*"]')).toHaveLength(2);
    expect(keys).toBe(0);
  });
});
