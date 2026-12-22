// Sessão 4.8: os códigos de país (callingcodes.ts), só dados públicos e números de ficção.
import { describe, expect, it } from 'vitest';
import { CALLING_CODE_REGIONS, NATIONAL_MIN_DIGITS, callingCodeOf, countrySearchTerms, flagOf, mainRegionOf, regionsOf } from '../src/callingcodes';

describe('callingcodes', () => {
  it('a tabela: códigos só de dígitos, sem um ser prefixo de outro, cada região uma vez, a principal primeiro', () => {
    const codes = Object.keys(CALLING_CODE_REGIONS);
    expect(codes.length).toBeGreaterThan(200);
    for (const cc of codes) {
      expect(cc).toMatch(/^[1-9]\d{0,3}$/);
      expect(codes.filter((other) => other !== cc && other.startsWith(cc)), cc).toEqual([]);
      for (const r of CALLING_CODE_REGIONS[cc]!) expect(r).toMatch(/^[A-Z]{2}$/);
    }
    const regions = Object.values(CALLING_CODE_REGIONS).flat();
    expect(new Set(regions).size).toBe(regions.length);
    expect(mainRegionOf('1')).toBe('US');
    expect(mainRegionOf('7')).toBe('RU');
    expect(mainRegionOf('44')).toBe('GB');
    expect(mainRegionOf('61')).toBe('AU');
    expect(regionsOf('44')).toEqual(['GB', 'GG', 'IM', 'JE']);
    expect(regionsOf('800')).toEqual([]);
    expect(mainRegionOf('800')).toBeNull();
    expect(regionsOf('constructor')).toEqual([]);
  });

  it('callingCodeOf: o código com que o número começa (Reino Unido, EUA, Rússia, Austrália, França, Portugal)', () => {
    expect(callingCodeOf('+447700900123')).toBe('44');
    expect(callingCodeOf('+12025550123')).toBe('1');
    expect(callingCodeOf('+70000000001')).toBe('7');
    expect(callingCodeOf('+61491570156')).toBe('61');
    expect(callingCodeOf('+33639981234')).toBe('33');
    expect(callingCodeOf('+351000000001')).toBe('351');
    // Um número das Bahamas (+1 242) continua com o código 1 (o 242 é parte do número nacional).
    expect(callingCodeOf('+12425550123')).toBe('1');
    // Códigos sem país (+800) não estão na tabela. (Números obviamente falsos, fora das faixas de ficção que não existem nesses países.)
    expect(callingCodeOf('+80000000001')).toBeNull();
    // Curto demais depois do código, ou fora da forma canônica.
    expect(NATIONAL_MIN_DIGITS).toBe(4);
    expect(callingCodeOf('+44123')).toBeNull();
    expect(callingCodeOf('+441234')).toBe('44');
    expect(callingCodeOf('447700900123')).toBeNull();
    expect(callingCodeOf('+44 7700 900123')).toBeNull();
    expect(callingCodeOf('+')).toBeNull();
    expect(callingCodeOf('')).toBeNull();
  });

  it('flagOf: os dois símbolos indicadores regionais', () => {
    expect(flagOf('GB')).toBe('\u{1f1ec}\u{1f1e7}');
    expect(flagOf('US')).toBe('\u{1f1fa}\u{1f1f8}');
    expect(flagOf('BR')).toBe('\u{1f1e7}\u{1f1f7}');
    expect(flagOf('gb')).toBeNull();
    expect(flagOf('GBR')).toBeNull();
    expect(flagOf(null)).toBeNull();
  });

  it('countrySearchTerms: o nome do país principal na língua da página e depois os dígitos', () => {
    expect(countrySearchTerms('44', 'pt-BR')).toEqual(['Reino Unido', '44']);
    expect(countrySearchTerms('1', 'pt-BR')).toEqual(['Estados Unidos', '1']);
    expect(countrySearchTerms('61', 'pt-BR')).toEqual(['Austrália', '61']);
    expect(countrySearchTerms('33', 'pt')).toEqual(['França', '33']);
    expect(countrySearchTerms('44', 'en')).toEqual(['United Kingdom', '44']);
    expect(countrySearchTerms('7', 'en-US')).toEqual(['Russia', '7']);
    // Uma língua inválida: só os dígitos; um código desconhecido: só os dígitos.
    expect(countrySearchTerms('44', 'não é língua')).toEqual(['44']);
    expect(countrySearchTerms('800', 'pt-BR')).toEqual(['800']);
    expect(countrySearchTerms('', 'pt-BR')).toEqual([]);
  });
});
