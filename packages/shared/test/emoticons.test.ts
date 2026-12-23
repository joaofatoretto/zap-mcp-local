import { describe, expect, it } from 'vitest';
import {
  LITERAL_EMOTICONS_MAX, WHATSAPP_EMOTICONS, boxMatches, canonicalDraft, comparableDraft, draftMatches, emoticonAtEnd, emoticonSpans, hasWhatsAppEmoticon,
  literalMatches, onlyKnownSwaps, swappedAtEnd, tooManyLiteralEmoticons, whatsAppEmoticonsIn,
} from '../src/index';

// Sessão 4.5: os emoticons que o WhatsApp Web troca por emoji na caixa (sonda ao vivo de 2026-12-20). Textos inventados.
describe('emoticons do WhatsApp', () => {
  it('a tabela é exatamente a da sonda ao vivo', () => {
    expect(WHATSAPP_EMOTICONS).toEqual({
      '<3': '\u{2764}', ':)': '\u{1F642}', ':-)': '\u{1F642}', ':(': '\u{1F641}', ':-(': '\u{1F641}', ':D': '\u{1F600}', ':-D': '\u{1F600}',
      ';)': '\u{1F609}', ';-)': '\u{1F609}', ':P': '\u{1F61B}', ':-P': '\u{1F61B}', ':O': '\u{1F62E}', ":'(": '\u{1F622}', '(y)': '\u{1F44D}',
      '^_^': '\u{1F601}', ':-*': '\u{1F618}',
    });
  });

  it('draftMatches aceita cada emoticon da tabela trocado pelo emoji dele (no meio do texto, uns trocados e outros não)', () => {
    const want = 'Oi <3 tudo :) bem :-) e ^_^ (y)';
    expect(draftMatches('Oi \u{2764} tudo \u{1F642} bem \u{1F642} e \u{1F601} \u{1F44D}', want)).toBe(true);
    expect(draftMatches('Oi \u{2764} tudo :) bem :-) e ^_^ (y)', want)).toBe(true);
    expect(draftMatches(want, want)).toBe(true);
    // O emoji com o seletor de variação (o WhatsApp pode desenhá-lo sem ele) e o CRLF continuam valendo.
    expect(draftMatches('A \u{2764}\u{FE0F}\nB', 'A <3\r\nB')).toBe(true);
    // O mais longo primeiro: ":-)" é um emoticon só; ":'(" também.
    expect(draftMatches('\u{1F622}', ":'(")).toBe(true);
    expect(draftMatches(':-\u{1F642}', ':-)')).toBe(false);
    for (const [e, emoji] of Object.entries(WHATSAPP_EMOTICONS)) expect(draftMatches('x ' + emoji + ' y', 'x ' + e + ' y'), e).toBe(true);
  });

  it('draftMatches recusa qualquer outra troca: outro emoji, um emoticon fora da tabela trocado, a direção contrária, texto a mais', () => {
    expect(draftMatches('Oi \u{1F60D}', 'Oi <3')).toBe(false);
    expect(draftMatches('Oi \u{1F61B}', 'Oi :p')).toBe(false);
    expect(draftMatches('Oi \u{1F62E}', 'Oi :o')).toBe(false);
    expect(draftMatches('Oi \u{1F62E}', 'Oi :-O')).toBe(false);
    expect(draftMatches('Oi <3', 'Oi \u{2764}')).toBe(false);
    expect(draftMatches('Oi \u{2764}!', 'Oi <3')).toBe(false);
    expect(draftMatches('Oi \u{2764}', 'Oi <3 ')).toBe(false);
    expect(draftMatches('Oi :)', 'Oi <3')).toBe(false);
    // Caracteres de expressão regular no texto não viram padrão.
    expect(draftMatches('a.b \u{2764}', 'a*b <3')).toBe(false);
    expect(draftMatches('(a) [b] {c} $ ^ | \\ / - \u{2764}', '(a) [b] {c} $ ^ | \\ / - <3')).toBe(true);
  });

  it('colado numa palavra (sem espaço antes), o emoticon só vale literal até ser medido ao vivo; no começo e depois de quebra de linha, vale', () => {
    expect(draftMatches('Data:Domingo', 'Data:Domingo')).toBe(true);
    expect(draftMatches('Data\u{1F600}omingo', 'Data:Domingo')).toBe(false);
    expect(draftMatches('f\u{1F44D}', 'f(y)')).toBe(false);
    expect(draftMatches('oi\u{1F642}', 'oi:)')).toBe(false);
    expect(draftMatches('\u{2764} oi', '<3 oi')).toBe(true);
    expect(draftMatches('oi\n\u{1F642}', 'oi\n:)')).toBe(true);
    expect(draftMatches('oi\t\u{1F642}', 'oi\t:)')).toBe(true);
    expect(canonicalDraft('f(y) e (y)')).toBe('f(y) e \u{1F44D}');
    expect(whatsAppEmoticonsIn('Data:Domingo f(y) oi:)')).toEqual([]);
    expect(hasWhatsAppEmoticon('Data:Domingo e :D')).toBe(true);
  });

  it('a tabela não troca o que não está nela (os vistos e não trocados ao vivo)', () => {
    for (const e of [':p', ':*', 'B)', 'xD', 'XD', ':|', '</3', ':o', ':-O', ':/', '8)', ':3', '>:(', ':S', ':$', ';P', ':d']) {
      const t = 'a ' + e + ' b';
      expect(hasWhatsAppEmoticon(t), e).toBe(false);
      expect(canonicalDraft(t), e).toBe(comparableDraft(t));
    }
    // ">:(" contém ":(", mas ao vivo não foi trocado: nunca aceita o emoji no lugar.
    expect(draftMatches('a >\u{1F641} b', 'a >:( b')).toBe(false);
    expect(draftMatches('a >:( b \u{1F641}', 'a >:( b :(')).toBe(true);
    expect(whatsAppEmoticonsIn('Oi <3 e <3 e :-) e :p')).toEqual(['<3', ':-)']);
    expect(canonicalDraft('Oi <3 :-* ^_^')).toBe('Oi \u{2764} \u{1F618} \u{1F601}');
  });
});

describe('sessão 2.7: o modo literal (o padrão)', () => {
  const T = 'Oi <3 tudo :) bem';
  it('literalMatches: igual ao texto, sem nenhuma troca; só a forma de comparar e o marcador de lista passam', () => {
    expect(literalMatches(T, T)).toBe(true);
    for (const box of ['Oi \u{2764} tudo \u{1F642} bem', 'Oi \u{2764} tudo :) bem', 'Oi <3 tudo \u{1F642} bem', T + ' ', 'Oi <3 tudo bem', '']) {
      expect(literalMatches(box, T), box).toBe(false);
    }
    expect(literalMatches('a\n\u{2764}', 'a\r\n\u{2764}\u{FE0F}')).toBe(true);
    expect(literalMatches('Oi:\n\u{2022} um :)', 'Oi:\n- um :)')).toBe(true);
    expect(literalMatches('Oi:\n\u{2022} um \u{1F642}', 'Oi:\n- um :)')).toBe(false);
    expect(literalMatches('Oi:\n- um', 'Oi:\n\u{2022} um')).toBe(false);
  });

  it('boxMatches escolhe a regra pelo modo: a tolerância só com emojiConversion', () => {
    const swapped = 'Oi \u{2764} tudo \u{1F642} bem';
    expect(boxMatches(swapped, T, false)).toBe(false);
    expect(boxMatches(swapped, T, true)).toBe(true);
    expect(boxMatches(T, T, false)).toBe(true);
    // Colado numa palavra, a tolerância da sessão 4.5 continua não valendo.
    expect(boxMatches('oi\u{2764}', 'oi<3', true)).toBe(false);
  });

  it('swappedAtEnd: só o emoticon do fim trocado, em qualquer lugar; os outros ficam como estão', () => {
    for (const [e, emoji] of Object.entries(WHATSAPP_EMOTICONS)) {
      for (const head of ['', 'oi ', 'oi', '1', 'a :) b ', 'x\n']) {
        expect(emoticonAtEnd(head + e), head + e).toBe(e);
        expect(swappedAtEnd(head + e), head + e).toBe(head + emoji);
      }
    }
    for (const t of ['', 'oi', ':) ', ':p', ':', 'oi :-', '\u{1F642}']) expect(swappedAtEnd(t), t).toBeNull();
  });

  it('emoticonSpans: onde cada um começa e termina, também sobrepostos e colados', () => {
    const spans = (s: string) => emoticonSpans(Array.from(s)).map((x) => s.slice(x.start, x.end));
    expect(spans("oi :) e:-) :'( ok")).toEqual([':)', ':-)', ":'("]);
    expect(spans(':):)<3')).toEqual([':)', ':)', '<3']);
    expect(spans('a :(y) b')).toEqual([':(', '(y)']);
    expect(spans('Data :Domingo')).toEqual([':D']);
    expect(spans('nada aqui :p')).toEqual([]);
  });

  it('onlyKnownSwaps (só para apagar o que é nosso): as trocas da tabela em qualquer lugar, nada além', () => {
    expect(onlyKnownSwaps('oi\u{2764} e \u{1F642}', 'oi<3 e :)')).toBe(true);
    expect(onlyKnownSwaps('oi<3 e :)', 'oi<3 e :)')).toBe(true);
    // Sobrepostos: a troca do "(y)" de ":(y)" também é nossa.
    expect(onlyKnownSwaps(':\u{1F44D}', ':(y)')).toBe(true);
    expect(onlyKnownSwaps(':\u{1F44D}x', ':(y)')).toBe(false);
    expect(onlyKnownSwaps('oi\u{1F60D} e :)', 'oi<3 e :)')).toBe(false);
    expect(onlyKnownSwaps('oi\u{2764} e :) x', 'oi<3 e :)')).toBe(false);
  });

  it('tooManyLiteralEmoticons e whatsAppEmoticonsIn com os colados', () => {
    expect(tooManyLiteralEmoticons(':)'.repeat(LITERAL_EMOTICONS_MAX))).toBe(false);
    expect(tooManyLiteralEmoticons(':)\n'.repeat(LITERAL_EMOTICONS_MAX) + '<3')).toBe(true);
    expect(whatsAppEmoticonsIn('Data:Domingo f(y) oi:) >:(', true)).toEqual([':D', '(y)', ':)']);
  });
});
