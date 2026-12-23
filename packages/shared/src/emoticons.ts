// Emoticons que o WhatsApp Web troca por emoji na caixa de texto (sessão 4.5). Ao vivo, o WhatsApp troca alguns emoticons por um
// emoji NA HORA em que o último caractere deles é digitado (também no meio do texto: "A <3 B" virou "A " + U+2764 logo depois do 3).
// Um rascunho aprovado com "<3" ficava diferente na caixa e a conferência do type_draft parava (DRAFT_INTERRUPTED).
// Decisão: o texto aprovado NUNCA muda; as conferências do texto da caixa aceitam exatamente estas trocas, nada além.
// Fonte: sonda ao vivo de 2026-12-20 na conversa consigo mesmo (type_draft de "Teste <emoticon>", leitura mascarada da caixa): o
// emoji fica num span de texto, sem img, com o caractere abaixo, sem FE0F. SÓ ENTRA AQUI O QUE FOI VISTO AO VIVO. Vistos e NÃO
// trocados (ficam fora de propósito): ":p" ":*" "B)" "xD" "XD" ":|" "</3" ":o" ":-O" ":/" "8)" ":3" ">:(" ":S" ":$" ";P" ":d".
// Na tolerância (draftMatches), a troca só é aceita no começo do texto ou depois de espaço/quebra de linha (atWordStart); colado numa
// palavra, o emoticon vale só literal. Cada ocorrência aceita pode vir trocada ou não.
// Sessão 2.7: o padrão é LITERAL: a digitação desfaz a troca (draft.ts) e a caixa tem que ficar igual ao texto aprovado (literalMatches);
// a tolerância acima só vale para um rascunho com emojiConversion. As duas regras se escolhem num lugar só, o boxMatches. Medido ao vivo
// em 2026-12-22: alguns emoticons trocam também colados numa letra ("<3", ":-)", ":-(", ":-D", ";-)", ":-P", ":'(", "(y)", "^_^",
// ":-*") ou num dígito ("<3", "(y)"); no modo literal a digitação olha a caixa depois de qualquer emoticon da tabela, em qualquer lugar.
// Sessão 2.6: draftMatches aceita também o marcador de lista "• " da caixa no lugar de "- "/"* " do texto pedido (lists.ts).

import { unbulletBox } from './lists';

/** Emoticon digitado -> o emoji que o WhatsApp Web põe no lugar (sonda ao vivo de 2026-12-20). */
export const WHATSAPP_EMOTICONS: Readonly<Record<string, string>> = {
  '<3': '\u{2764}',
  ':)': '\u{1F642}',
  ':-)': '\u{1F642}',
  ':(': '\u{1F641}',
  ':-(': '\u{1F641}',
  ':D': '\u{1F600}',
  ':-D': '\u{1F600}',
  ';)': '\u{1F609}',
  ';-)': '\u{1F609}',
  ':P': '\u{1F61B}',
  ':-P': '\u{1F61B}',
  ':O': '\u{1F62E}',
  ":'(": '\u{1F622}',
  '(y)': '\u{1F44D}',
  '^_^': '\u{1F601}',
  ':-*': '\u{1F618}',
};

/**
 * Vistos ao vivo e NÃO trocados que contêm um emoticon da tabela (">:(" contém ":("): nessas posições o texto vale como está.
 */
export const WHATSAPP_NOT_SWAPPED: readonly string[] = ['>:('];

/** Os emoticons, os mais longos primeiro (em cada posição vale o mais longo que casar). */
const EMOTICONS_LONGEST_FIRST: readonly string[] = Object.keys(WHATSAPP_EMOTICONS).sort((a, b) => b.length - a.length);

/**
 * Forma de comparar o texto da caixa com o pedido: CRLF vira \n, NFC, NBSP vira espaço, sem caracteres invisíveis de formato
 * (\p{Cf}, como o readComposerText) nem seletores de variação de emoji (o WhatsApp pode desenhar o emoji sem eles).
 */
export function comparableDraft(s: string): string {
  return s.replace(/\r\n?/g, '\n').normalize('NFC').replace(/\xa0/g, ' ').replace(/\p{Cf}/gu, '').replace(/[\u{FE0E}\u{FE0F}]/gu, '');
}

/**
 * O que começa em s[i]: um trecho visto e não trocado (WHATSAPP_NOT_SWAPPED: { keep }), o emoticon da tabela mais longo ({ e }),
 * ou null. anywhere (sessão 2.7): também colado numa palavra.
 */
function tokenAt(s: string, i: number, anywhere = false): { keep: string } | { e: string } | null {
  for (const k of WHATSAPP_NOT_SWAPPED) if (s.startsWith(k, i)) return { keep: k };
  if (!anywhere && !atWordStart(s, i)) return null;
  for (const e of EMOTICONS_LONGEST_FIRST) if (s.startsWith(e, i)) return { e };
  return null;
}

/**
 * A posição começa uma "palavra": o começo do texto, ou logo depois de um espaço ou quebra de linha. Só aí a troca é aceita, até ela
 * ser medida ao vivo colada numa palavra ("Data:Domingo", "f(y)"): colado, o emoticon só vale literal (se o WhatsApp trocar, a
 * conferência para do lado seguro, DRAFT_INTERRUPTED ou SEND_MISMATCH).
 */
function atWordStart(s: string, i: number): boolean {
  return i === 0 || /\s/u.test(s[i - 1]!);
}

/** O texto tem algum emoticon da tabela no começo de uma palavra (o painel avisa que o WhatsApp vai trocá-lo; o texto não muda). */
export function hasWhatsAppEmoticon(s: string): boolean {
  return whatsAppEmoticonsIn(s).length > 0;
}

/**
 * Os emoticons da tabela que aparecem no texto, sem repetir, na ordem (para a nota do painel). anywhere (sessão 2.7): também os colados
 * numa palavra, que a digitação literal também olha.
 */
export function whatsAppEmoticonsIn(s: string, anywhere = false): string[] {
  const t = comparableDraft(s);
  const out: string[] = [];
  for (let i = 0; i < t.length; ) {
    const tok = tokenAt(t, i, anywhere);
    if (tok === null) i++;
    else if ('keep' in tok) i += tok.keep.length;
    else {
      if (!out.includes(tok.e)) out.push(tok.e);
      i += tok.e.length;
    }
  }
  return out;
}

/** comparableDraft com as trocas da tabela aplicadas (o mais longo primeiro). Simétrica: só para a conferência do balão já enviado. */
export function canonicalDraft(s: string): string {
  const t = comparableDraft(s);
  let out = '';
  for (let i = 0; i < t.length; ) {
    const tok = tokenAt(t, i);
    if (tok === null) {
      out += t[i];
      i++;
    } else if ('keep' in tok) {
      out += tok.keep;
      i += tok.keep.length;
    } else {
      out += WHATSAPP_EMOTICONS[tok.e]!;
      i += tok.e.length;
    }
  }
  return out;
}

/** Escapa para uma RegExp com a flag u (só os caracteres de sintaxe e a barra: o hífen não pode ser escapado fora de classe). */
const escapeRe = (s: string): string => s.replace(/[\^$\\.*+?()[\]{}|/]/g, '\\$&');

/**
 * A caixa (actual) tem o texto pedido (expected), na forma comparableDraft, aceitando só as trocas do WhatsApp: cada emoticon da
 * tabela no texto pedido pode estar na caixa como ele mesmo ou como o emoji dele, cada ocorrência por si (não se sabe se o
 * WhatsApp troca sem espaço antes). Só nessa direção: um emoji no texto pedido nunca casa com o emoticon na caixa, e nada fora da
 * tabela é aceito (outro emoji, ":p" trocado...). Além disso, só o marcador de lista da sessão 2.6 (unbulletBox): "• " no começo de
 * uma linha da caixa onde o texto pedido tem "- " ou "* " no começo da mesma linha. Usada em toda conferência do texto da caixa
 * antes do envio.
 */
export function draftMatches(actual: string, expected: string): boolean {
  return matchesWithSwaps(actual, expected, false);
}

function matchesWithSwaps(actual: string, expected: string, anywhere: boolean): boolean {
  const want = comparableDraft(expected);
  // Sessão 2.6: "• " no começo de uma linha da caixa vale o "- " ou "* " do começo da mesma linha do texto pedido (lists.ts).
  const got = unbulletBox(comparableDraft(actual), want);
  if (got === want) return true;
  let pattern = '';
  let swaps = false;
  for (let i = 0; i < want.length; ) {
    const tok = tokenAt(want, i, anywhere);
    if (tok === null) {
      const ch = String.fromCodePoint(want.codePointAt(i)!);
      pattern += escapeRe(ch);
      i += ch.length;
    } else if ('keep' in tok) {
      pattern += escapeRe(tok.keep);
      i += tok.keep.length;
    } else {
      pattern += '(?:' + escapeRe(tok.e) + '|' + escapeRe(WHATSAPP_EMOTICONS[tok.e]!) + ')';
      swaps = true;
      i += tok.e.length;
    }
  }
  return swaps && new RegExp('^' + pattern + '$', 'u').test(got);
}

/**
 * Sessão 2.7: a caixa (actual) tem exatamente o texto pedido (expected), na forma comparableDraft, sem nenhuma troca de emoticon por
 * emoji. A única exceção é o marcador de lista da sessão 2.6 (unbulletBox).
 */
export function literalMatches(actual: string, expected: string): boolean {
  const want = comparableDraft(expected);
  return unbulletBox(comparableDraft(actual), want) === want;
}

/**
 * Sessão 2.7: a conferência do texto da caixa, pelo modo do rascunho: literal (o padrão: literalMatches) ou, só com emojiConversion, a
 * tolerância da sessão 4.5 (draftMatches). O modo é sempre dito por quem chama, sem padrão: ninguém fica com a tolerância por engano.
 */
export function boxMatches(actual: string, expected: string, emojiConversion: boolean): boolean {
  return emojiConversion ? draftMatches(actual, expected) : literalMatches(actual, expected);
}

/**
 * Sessão 2.7: a caixa tem o que digitamos, talvez com emoticons da tabela trocados, em qualquer lugar (também colados numa palavra). SÓ
 * para decidir se o que está na caixa é nosso e pode ser apagado quando a digitação para; nunca para liberar um envio.
 */
export function onlyKnownSwaps(actual: string, expected: string): boolean {
  if (matchesWithSwaps(actual, expected, true)) return true;
  // Emoticons sobrepostos (":(y)"): a divisão acima vê ":(" e perde o "(y)" que acabou de ser trocado.
  const last = swappedAtEnd(expected);
  return last !== null && literalMatches(actual, last);
}

/** Sessão 2.7: o emoticon da tabela com que o texto termina (em qualquer lugar, também colado), ou null. */
export function emoticonAtEnd(s: string): string | null {
  const t = comparableDraft(s);
  return EMOTICONS_LONGEST_FIRST.find((e) => t.endsWith(e)) ?? null;
}

/**
 * Sessão 2.7: como fica a caixa se o WhatsApp trocar SÓ o emoticon do fim do que foi digitado pelo emoji dele (na forma
 * comparableDraft); null se o texto não termina num emoticon da tabela.
 */
export function swappedAtEnd(typed: string): string | null {
  const e = emoticonAtEnd(typed);
  return e === null ? null : comparableDraft(typed).slice(0, -e.length) + WHATSAPP_EMOTICONS[e]!;
}

/**
 * Sessão 2.7: onde terminam os emoticons da tabela numa linha dividida em partes (os grafemas que a digitação insere): start e end são
 * posições em parts (end não incluído). ":(y)" tem dois (":(" e "(y)"): cada um pode ser trocado na hora em que termina.
 */
export function emoticonSpans(parts: readonly string[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (let end = 1; end <= parts.length; end++) {
    const e = emoticonAtEnd(parts.slice(Math.max(0, end - EMOTICON_MAX_LENGTH), end).join(''));
    if (e !== null) out.push({ start: Math.max(0, end - e.length), end });
  }
  return out;
}
const EMOTICON_MAX_LENGTH = Math.max(...EMOTICONS_LONGEST_FIRST.map((e) => e.length));

/**
 * Sessão 2.7: quantos emoticons um rascunho literal pode ter. Desfazer cada troca custa umas leituras da caixa e uma tecla, e o
 * type_draft tem 25 s ao todo: com mais que isto, ele recusa antes de tocar em qualquer coisa e o cartão do painel avisa.
 */
export const LITERAL_EMOTICONS_MAX = 40;

/** Sessão 2.7: o texto tem mais emoticons do que a digitação literal consegue desfazer no prazo. */
export function tooManyLiteralEmoticons(text: string): boolean {
  return comparableDraft(text).split('\n').reduce((n, l) => n + emoticonSpans(Array.from(l)).length, 0) > LITERAL_EMOTICONS_MAX;
}
