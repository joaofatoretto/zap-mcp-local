import { describe, expect, it } from 'vitest';
import { WHATSAPP_BULLET, autoListMarker, draftListPrefix, draftMatches, hasEmptyListItemInside, hasWhatsAppBullet, unbulletBox } from '../src/index';

// Sessão 2.6: listas e marcadores do WhatsApp na caixa de texto (lists.ts). Só texto inventado.
describe('lists', () => {
  it('unbulletBox troca "• " de volta só no começo da linha em que o texto pedido tem "- " ou "* "', () => {
    expect(WHATSAPP_BULLET).toBe('\u{2022}');
    expect(unbulletBox('Lista:\n\u{2022} a\n\u{2022} b', 'Lista:\n- a\n* b')).toBe('Lista:\n- a\n* b');
    expect(unbulletBox('\u{2022} a', 'a')).toBe('\u{2022} a');
    expect(unbulletBox('x \u{2022} a', 'x - a')).toBe('x \u{2022} a');
    expect(unbulletBox('\u{2022}a', '-a')).toBe('\u{2022}a');
    // Número de linhas diferente: nada muda.
    expect(unbulletBox('\u{2022} a\n', '- a')).toBe('\u{2022} a\n');
  });

  it('draftMatches: o marcador e os emoticons juntos; nada além', () => {
    expect(draftMatches('\u{2022} a \u{1F642}\n\u{2022} b', '- a :)\n- b')).toBe(true);
    expect(draftMatches('\u{2022} a\n\u{2022} b', '- a\n- c')).toBe(false);
    expect(draftMatches('\u{2022} a', '\u{2022} a')).toBe(true);
    expect(draftMatches('- a', '\u{2022} a')).toBe(false);
    expect(draftMatches('* a', '- a')).toBe(false);
    expect(draftMatches('\u{2022}  a', '- a')).toBe(false);
    expect(draftMatches('1. a\n2. b', '1. a\n2. b')).toBe(true);
    expect(draftMatches('1. a\n2. 2. b', '1. a\n2. b')).toBe(false);
  });

  it('autoListMarker: só o número seguinte ao da linha de cima, ou "• " depois de "• "', () => {
    expect(autoListMarker('1. a', '2. ')).toBe('2. ');
    expect(autoListMarker('9. a', '10. ')).toBe('10. ');
    expect(autoListMarker('\u{2022} a', '\u{2022} ')).toBe('\u{2022} ');
    expect(autoListMarker('1. a', '3. ')).toBeNull();
    expect(autoListMarker('1. a', '2.')).toBeNull();
    expect(autoListMarker('1. a', '2. b')).toBeNull();
    expect(autoListMarker('a', '2. ')).toBeNull();
    expect(autoListMarker('1. a', '\u{2022} ')).toBeNull();
    expect(autoListMarker('- a', '\u{2022} ')).toBeNull();
    expect(autoListMarker('\u{2022} a', '2. ')).toBeNull();
  });

  it('hasEmptyListItemInside e hasWhatsAppBullet', () => {
    expect(hasEmptyListItemInside('1. a\n2. \n3. c')).toBe(true);
    expect(hasEmptyListItemInside('a\r\n- \r\nb')).toBe(true);
    expect(hasEmptyListItemInside('a\n\u{2022} \nb')).toBe(true);
    expect(hasEmptyListItemInside('1. a\n2. ')).toBe(false);
    expect(hasEmptyListItemInside('1. a\n2.\n3. c')).toBe(false);
    expect(hasEmptyListItemInside('1. a\n2.  \n3. c')).toBe(false);
    expect(hasWhatsAppBullet('x\n- a')).toBe(true);
    expect(hasWhatsAppBullet('* a')).toBe(true);
    expect(hasWhatsAppBullet('a - b')).toBe(false);
    expect(hasWhatsAppBullet('-a')).toBe(false);
  });

  it('draftListPrefix: o mesmo número, ou "- ", "* " e "• " para o marcador', () => {
    expect(draftListPrefix('2. ', '2. Dois')).toBe('2. ');
    expect(draftListPrefix('2. ', '2. ')).toBe('2. ');
    expect(draftListPrefix('2. ', '3. Três')).toBeNull();
    expect(draftListPrefix('2. ', '2.Dois')).toBeNull();
    expect(draftListPrefix('2. ', '')).toBeNull();
    expect(draftListPrefix('\u{2022} ', '- a')).toBe('- ');
    expect(draftListPrefix('\u{2022} ', '* a')).toBe('* ');
    expect(draftListPrefix('\u{2022} ', '\u{2022} a')).toBe('\u{2022} ');
    expect(draftListPrefix('\u{2022} ', '-a')).toBeNull();
    expect(draftListPrefix('\u{2022} ', 'a')).toBeNull();
    expect(draftListPrefix('x', 'x')).toBeNull();
  });
});
