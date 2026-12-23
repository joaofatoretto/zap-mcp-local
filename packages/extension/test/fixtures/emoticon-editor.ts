// Editor falso que imita a troca de emoticons por emoji do WhatsApp Web e a reversão com Backspace, como medidas ao vivo em 2026-12-22
// (docs/dom-map.md, "Emoticons no compositor"). Só o texto: quem usa decide como o guarda (string ou DOM).
import { WHATSAPP_EMOTICONS } from '@zap/shared';

/** Trocam também colados numa letra; colados num emoticon anterior, o que foi visto (":):)<3") segue a mesma lista. */
export const SWAPS_AFTER_LETTER: readonly string[] = ['<3', ':-)', ':-(', ':-D', ';-)', ':-P', ":'(", '(y)', '^_^', ':-*'];
/** Trocam também colados num dígito. */
export const SWAPS_AFTER_DIGIT: readonly string[] = ['<3', '(y)'];

const LONGEST_FIRST = Object.keys(WHATSAPP_EMOTICONS).sort((a, b) => b.length - a.length);

export interface EditorOptions {
  /** Uma inserção de vários caracteres que só TERMINA num emoticon também troca (não foi visto: "Teste :)" de uma vez não trocou). */
  burstsSwap?: boolean;
  /** O que o Backspace faz logo depois de uma troca: devolve o emoticon (visto), apaga o emoji, ou nada. */
  backspace?: 'restore' | 'delete' | 'ignore';
}

/** O emoticon que o editor troca quando a inserção s deixa a linha terminando nele, ou null. */
export function swapFor(line: string, s: string, o: EditorOptions = {}): string | null {
  const e = LONGEST_FIRST.find((x) => line.endsWith(x));
  if (e === undefined) return null;
  // De uma vez: o emoticon sozinho troca; com mais texto na mesma inserção, não (a não ser com burstsSwap).
  if (s.length > e.length && !o.burstsSwap) return null;
  const before = line.slice(0, -e.length).at(-1);
  if (before === undefined || /\s/u.test(before)) return e;
  return (/\d/u.test(before) ? SWAPS_AFTER_DIGIT : SWAPS_AFTER_LETTER).includes(e) ? e : null;
}

/** O editor como uma string só (as linhas unidas por \n). */
export class EmoticonEditor {
  text = '';
  swaps = 0;
  backspaces = 0;
  /** A troca que o próximo Backspace desfaz: só logo depois dela. */
  private undo: { emoticon: string; emoji: string } | null = null;
  constructor(private readonly o: EditorOptions = {}) {}

  insert(s: string): void {
    this.text += s;
    this.undo = null;
    const line = this.text.slice(this.text.lastIndexOf('\n') + 1);
    const e = swapFor(line, s, this.o);
    if (e === null) return;
    const emoji = WHATSAPP_EMOTICONS[e]!;
    this.text = this.text.slice(0, -e.length) + emoji;
    this.undo = { emoticon: e, emoji };
    this.swaps++;
  }

  lineBreak(): void {
    this.text += '\n';
    this.undo = null;
  }

  backspace(): void {
    this.backspaces++;
    if (this.o.backspace === 'ignore') return;
    if (this.undo !== null) {
      this.text = this.text.slice(0, -this.undo.emoji.length) + (this.o.backspace === 'delete' ? '' : this.undo.emoticon);
      this.undo = null;
    } else this.text = Array.from(this.text).slice(0, -1).join('');
  }

  clear(): void {
    this.text = '';
    this.undo = null;
  }
}
