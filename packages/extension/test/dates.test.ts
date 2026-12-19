import { afterEach, describe, expect, it } from 'vitest';
import { dividerDateToIso, isRelativeDivider, isoDate, localDayIso, numericDateToIso } from '../src/dates';

// Instantes montados com o construtor local (new Date(a, m, d, h, mi, s)): os testes valem em qualquer fuso.
const at = (y: number, m: number, d: number, h = 12, mi = 0, s = 0, ms = 0): Date => new Date(y, m - 1, d, h, mi, s, ms);

describe('numericDateToIso', () => {
  it('DD/MM/AAAA (pt-BR) vira AAAA-MM-DD, conferindo o calendário', () => {
    expect(numericDateToIso('17/12/2026')).toBe('2026-12-17');
    expect(numericDateToIso('1/2/2026')).toBe('2026-02-01');
    expect(numericDateToIso('\u{202a}03/01/2027\u{202c}')).toBe('2027-01-03');
    expect(numericDateToIso('17/12/26')).toBe('2026-12-17');
    expect(numericDateToIso('29/02/2028')).toBe('2028-02-29');
    for (const t of ['29/02/2027', '31/04/2026', '32/01/2026', '00/01/2026', '10/13/2026', '12/17/2026', '17/12', '2026-12-17', '', null, undefined]) {
      expect(numericDateToIso(t), String(t)).toBeNull();
    }
  });
});

describe('isoDate e localDayIso', () => {
  it('isoDate só aceita dias que existem', () => {
    expect(isoDate(2026, 12, 31)).toBe('2026-12-31');
    expect(isoDate(2024, 2, 29)).toBe('2024-02-29');
    expect(isoDate(2100, 2, 29)).toBeNull();
    expect(isoDate(2000, 2, 29)).toBe('2000-02-29');
    expect(isoDate(2026, 0, 1)).toBeNull();
    expect(isoDate(2026, 1, 1.5)).toBeNull();
  });

  it('localDayIso: o dia local, k dias antes, atravessando meses e anos', () => {
    expect(localDayIso(at(2026, 3, 1), 1)).toBe('2026-02-28');
    expect(localDayIso(at(2028, 3, 1), 1)).toBe('2028-02-29');
    expect(localDayIso(at(2027, 1, 1), 1)).toBe('2026-12-31');
    expect(localDayIso(at(2027, 1, 3), 6)).toBe('2026-12-28');
  });
});

describe('dividerDateToIso', () => {
  // Sábado, 19/12/2026.
  const SAT = at(2026, 12, 19, 15, 0);

  it('HOJE e ONTEM, em qualquer caixa, com marcas invisíveis e em inglês', () => {
    expect(dividerDateToIso('HOJE', SAT)).toBe('2026-12-19');
    expect(dividerDateToIso('Hoje', SAT)).toBe('2026-12-19');
    expect(dividerDateToIso('\u{202a} ONTEM \u{202c}', SAT)).toBe('2026-12-18');
    expect(dividerDateToIso('TODAY', SAT)).toBe('2026-12-19');
    expect(dividerDateToIso('Yesterday', SAT)).toBe('2026-12-18');
  });

  it('virada da meia-noite: 23:59:59.999 e 00:00:00 do dia seguinte', () => {
    const before = at(2026, 12, 18, 23, 59, 59, 999);
    const after = at(2026, 12, 19, 0, 0, 0, 0);
    expect(dividerDateToIso('HOJE', before)).toBe('2026-12-18');
    expect(dividerDateToIso('HOJE', after)).toBe('2026-12-19');
    expect(dividerDateToIso('ONTEM', before)).toBe('2026-12-17');
    expect(dividerDateToIso('ONTEM', after)).toBe('2026-12-18');
    // Sexta 23:59 -> quarta é 2 dias antes; sábado 00:00 -> 3 dias antes: a mesma quarta.
    expect(dividerDateToIso('QUARTA-FEIRA', before)).toBe('2026-12-16');
    expect(dividerDateToIso('QUARTA-FEIRA', after)).toBe('2026-12-16');
    // Quinta: 1 dia antes da sexta (seria ONTEM: null) e 2 dias antes do sábado.
    expect(dividerDateToIso('QUINTA-FEIRA', before)).toBeNull();
    expect(dividerDateToIso('QUINTA-FEIRA', after)).toBe('2026-12-17');
  });

  it('dias da semana: o mais recente entre 2 e 6 dias antes; acentos, caixa e "-feira" opcionais', () => {
    expect(dividerDateToIso('QUINTA-FEIRA', SAT)).toBe('2026-12-17');
    expect(dividerDateToIso('quarta-feira', SAT)).toBe('2026-12-16');
    expect(dividerDateToIso('TERÇA-FEIRA', SAT)).toBe('2026-12-15');
    expect(dividerDateToIso('terca', SAT)).toBe('2026-12-15');
    expect(dividerDateToIso('Terça feira', SAT)).toBe('2026-12-15');
    expect(dividerDateToIso('SEGUNDA-FEIRA', SAT)).toBe('2026-12-14');
    expect(dividerDateToIso('DOMINGO', SAT)).toBe('2026-12-13');
    expect(dividerDateToIso('Tuesday', SAT)).toBe('2026-12-15');
    // Com o acento decomposto (NFD).
    expect(dividerDateToIso('TERC\u{327}A-FEIRA', SAT)).toBe('2026-12-15');
    // O próprio dia (seria HOJE) e o de ontem (seria ONTEM) não são dia da semana.
    expect(dividerDateToIso('SÁBADO', SAT)).toBeNull();
    expect(dividerDateToIso('SEXTA-FEIRA', SAT)).toBeNull();
    // Segunda, 21/12: sábado é 2 dias antes, terça 6.
    expect(dividerDateToIso('sábado', at(2026, 12, 21))).toBe('2026-12-19');
    expect(dividerDateToIso('TERÇA-FEIRA', at(2026, 12, 21))).toBe('2026-12-15');
  });

  it('virada do ano: ONTEM em 1º de janeiro, dia da semana do ano anterior', () => {
    // Sexta, 01/01/2027.
    const ny = at(2027, 1, 1, 0, 0, 1);
    expect(dividerDateToIso('ONTEM', ny)).toBe('2026-12-31');
    expect(dividerDateToIso('TERÇA-FEIRA', ny)).toBe('2026-12-29');
    expect(dividerDateToIso('SÁBADO', ny)).toBe('2026-12-26');
  });

  it('dia bissexto', () => {
    // Quarta, 01/03/2028: ONTEM é 29/02; segunda é 28/02.
    expect(dividerDateToIso('ONTEM', at(2028, 3, 1))).toBe('2028-02-29');
    expect(dividerDateToIso('SEGUNDA-FEIRA', at(2028, 3, 1))).toBe('2028-02-28');
    expect(dividerDateToIso('29/02/2028', at(2028, 3, 1))).toBe('2028-02-29');
    expect(dividerDateToIso('29/02/2027', at(2028, 3, 1))).toBeNull();
  });

  it('data numérica e por extenso', () => {
    expect(dividerDateToIso('17/12/2026', SAT)).toBe('2026-12-17');
    expect(dividerDateToIso('3 de março de 2025', SAT)).toBe('2025-03-03');
    expect(dividerDateToIso('17 DE DEZEMBRO', SAT)).toBe('2026-12-17');
    // Sem ano, no começo de janeiro: dezembro é do ano anterior.
    expect(dividerDateToIso('28 de dezembro', at(2027, 1, 3))).toBe('2026-12-28');
    expect(dividerDateToIso('2 de janeiro', at(2027, 1, 3))).toBe('2027-01-02');
    expect(dividerDateToIso('3 de janeiro', at(2027, 1, 3, 0, 0))).toBe('2027-01-03');
    // 29/02 sem ano num ano não bissexto: o 29/02 do ano anterior, se existir.
    expect(dividerDateToIso('29 de fevereiro', at(2030, 1, 10))).toBeNull();
    expect(dividerDateToIso('29 de fevereiro', at(2025, 1, 10))).toBe('2024-02-29');
    expect(dividerDateToIso('31 de abril de 2026', SAT)).toBeNull();
  });

  it('outros textos: null', () => {
    for (const t of ['', '   ', null, undefined, 'MENSAGENS NÃO LIDAS', '17/12', 'feira', 'amanhã', '32 de dezembro', '5 de brumário de 2026']) {
      expect(dividerDateToIso(t, SAT), String(t)).toBeNull();
    }
  });
});

describe('isRelativeDivider', () => {
  it('"HOJE", "ONTEM" e dias da semana (também os que não viram data) são relativos; datas e outros textos, não', () => {
    for (const t of ['HOJE', 'Hoje', '\u{202a} ONTEM \u{202c}', 'TODAY', 'Yesterday', 'TERÇA-FEIRA', 'terca', 'SÁBADO', 'Sunday']) {
      expect(isRelativeDivider(t), t).toBe(true);
    }
    for (const t of ['17/12/2026', '17 de dezembro', '17 de dezembro de 2026', 'ALGUM DIA', '', null, undefined]) {
      expect(isRelativeDivider(t), String(t)).toBe(false);
    }
  });
});

describe('fuso da máquina (TZ)', () => {
  // O tsconfig da extensão não tem os tipos do Node: o process do vitest, tipado à mão.
  const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
  const original = env.TZ;
  afterEach(() => {
    if (original === undefined) delete env.TZ;
    else env.TZ = original;
  });

  it('o mesmo instante dá o dia local de cada fuso', () => {
    // 02:30 UTC de 19/12/2026: ainda 18/12 em São Paulo (UTC-3), já 19/12 em Tóquio (UTC+9).
    const instant = Date.UTC(2026, 11, 19, 2, 30);
    env.TZ = 'America/Sao_Paulo';
    const sp = new Date(instant);
    // Só confere se o Node aplicou o fuso trocado em tempo de execução.
    if (sp.getHours() !== 23) return;
    expect(dividerDateToIso('HOJE', sp)).toBe('2026-12-18');
    expect(dividerDateToIso('ONTEM', sp)).toBe('2026-12-17');
    env.TZ = 'Asia/Tokyo';
    const tk = new Date(instant);
    expect(dividerDateToIso('HOJE', tk)).toBe('2026-12-19');
    expect(dividerDateToIso('ONTEM', tk)).toBe('2026-12-18');
  });
});
