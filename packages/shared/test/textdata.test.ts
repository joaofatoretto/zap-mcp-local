import { describe, expect, it } from 'vitest';
import { dataMatcher, findTextData, prepareText } from '../src/index';

// Sessão 4.17. Dados inventados (os CPFs e CNPJs são os de exemplo de sempre).
const UUID = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const BRCODE = '00020126580014br.gov.bcb.pix0136' + UUID + '5204000053039865802BR5914FULANO INVENTA6008SAO JOAO62070503***6304AB12';
const kinds = (t: string) => findTextData(t).map((d) => [d.kind, d.value]);

describe('findTextData', () => {
  it.each([
    ['meu CPF é 111.444.777-35, tá?', 'cpf', '111.444.777-35', '11144477735'],
    ['11144477735', 'cpf', '11144477735', '11144477735'],
    ['111 444 777 35', 'cpf', '111 444 777 35', '11144477735'],
    ['CNPJ 11.222.333/0001-81.', 'cnpj', '11.222.333/0001-81', '11222333000181'],
    ['11222333000181', 'cnpj', '11222333000181', '11222333000181'],
    ['12.ABC.345/01DE-35', 'cnpj', '12.ABC.345/01DE-35', '12abc34501de35'],
    ['12ABC34501DE35', 'cnpj', '12ABC34501DE35', '12abc34501de35'],
    ['me liga: (11) 90000-1234', 'phone', '(11) 90000-1234', '11900001234'],
    ['+55 11 90000-1234', 'phone', '+55 11 90000-1234', '11900001234'],
    ['5511900001234', 'phone', '5511900001234', '11900001234'],
    ['11 9 0000 1234', 'phone', '11 9 0000 1234', '11900001234'],
    ['(011) 3000-1234', 'phone', '(011) 3000-1234', '1130001234'],
    ['liga no 90000-1234!', 'phone', '90000-1234', '900001234'],
    ['fixo 3456-1234', 'phone', '3456-1234', '34561234'],
    ['0800 123 4567', 'phone', '0800 123 4567', '08001234567'],
    ['+1 555 010 1234', 'phone', '+1 555 010 1234', '+15550101234'],
    ['Pix: Fulano.Teste+1@Exemplo.com.br.', 'email', 'Fulano.Teste+1@Exemplo.com.br', 'fulano.teste+1@exemplo.com.br'],
    ['chave ' + UUID.toUpperCase(), 'random_key', UUID.toUpperCase(), UUID.replaceAll('-', '')],
    ['paga aqui ' + BRCODE + ' ok?', 'pix_code', BRCODE, BRCODE.replace(/\s/g, '').toLowerCase()],
    ['veja https://Exemplo.test/x?a=1.', 'link', 'https://Exemplo.test/x?a=1', 'exemplo.test/x?a=1'],
    ['(http://a.b)', 'link', 'http://a.b', 'a.b'],
    ['veja www.exemplo.test', 'link', 'www.exemplo.test', 'exemplo.test'],
    ['veja exemplo.com.br/promo/', 'link', 'exemplo.com.br/promo/', 'exemplo.com.br/promo'],
    ['site.io/', 'link', 'site.io/', 'site.io'],
    ['veja exemplo.com hoje', 'link', 'exemplo.com', 'exemplo.com'],
    ['chama em wa.me/5511900001234', 'link', 'wa.me/5511900001234', 'wa.me/5511900001234'],
    ['bit.ly/AbC', 'link', 'bit.ly/AbC', 'bit.ly/AbC'],
    ['veja fulano@gmail.com-Banco Inventado', 'email', 'fulano@gmail.com', 'fulano@gmail.com'],
    ['pix fulano@gmail.com.Obrigado', 'email', 'fulano@gmail.com', 'fulano@gmail.com'],
    ['joão@exemplo.com', 'email', 'joão@exemplo.com', 'joão@exemplo.com'],
    ['Linkhttps://exemplo.test', 'link', 'https://exemplo.test', 'exemplo.test'],
    ['pix11900001234', 'phone', '11900001234', '11900001234'],
    ['CPF111.444.777-35', 'cpf', '111.444.777-35', '11144477735'],
    ['1-11144477735', 'cpf', '11144477735', '11144477735'],
    ['(11900001234', 'phone', '11900001234', '11900001234'],
    ['chave' + UUID, 'random_key', UUID, UUID.replaceAll('-', '')],
    [BRCODE + 'Obrigado', 'pix_code', BRCODE, BRCODE.replace(/\s/g, '').toLowerCase()],
    ['pix-segurança.com', 'link', 'pix-segurança.com', 'pix-segurança.com'],
  ])('%s: %s', (text, kind, value, key) => {
    const [d, ...rest] = findTextData(text);
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ kind, value, key });
    expect(text.slice(d!.start, d!.end)).toBe(value);
  });

  it('11 dígitos sem formato que valem como CPF e como telefone', () => {
    // DDD 11, celular; dos 100 finais, só um fecha os dígitos verificadores de CPF.
    const both = Array.from({ length: 100 }, (_, i) => '119876543' + String(i).padStart(2, '0')).filter((t) => findTextData(t)[0]?.kind === 'cpf_or_phone');
    expect(both).toHaveLength(1);
  });

  it.each(['*', '_', '~', '"', '```'])('a formatação do WhatsApp em volta (%s) não esconde nada', (mark) => {
    for (const datum of ['111.444.777-35', '11144477735', '11.222.333/0001-81', '(11) 90000-1234', '+55 11 90000-1234', '90000-1234', '0800 123 4567', 'fulano@exemplo.com', UUID, BRCODE,
      'https://exemplo.test/x', 'exemplo.com']) {
      expect(findTextData('pix ' + mark + datum + mark + ' ok').map((d) => d.value), mark + datum).toEqual([datum]);
    }
  });

  it('dois números grudados por / ou vírgula', () => {
    expect(kinds('11900001234/11900005678')).toEqual([['phone', '11900001234'], ['phone', '11900005678']]);
    expect(kinds('11900001234,11900005678')).toHaveLength(2);
    expect(kinds('(11) 3000-1234/3000-5678')).toEqual([['phone', '(11) 3000-1234'], ['phone', '3000-5678']]);
  });

  it('caracteres invisíveis, de largura total e traços diferentes não escondem o dado, e o trecho é o do texto original', () => {
    const text = 'pix 111.\u{200b}444.777\u{2011}３５ hoje';
    const [d] = findTextData(text);
    expect(d).toMatchObject({ kind: 'cpf', key: '11144477735' });
    expect(d!.value).toBe('111.\u{200b}444.777\u{2011}３５');
    expect(findTextData('😀 (11) 90000-1234')[0]).toMatchObject({ start: 3, value: '(11) 90000-1234' });
  });

  it('vários dados, na ordem do texto, sem se cruzarem', () => {
    expect(kinds('CPF 111.444.777-35 ou fulano@exemplo.com, dúvidas 11 90000-1234 e https://exemplo.test/11900001234')).toEqual([
      ['cpf', '111.444.777-35'], ['email', 'fulano@exemplo.com'], ['phone', '11 90000-1234'], ['link', 'https://exemplo.test/11900001234'],
    ]);
  });

  it.each([
    'Oi, tudo bem?\nAté quinta.', 'dia 24/12/2026 às 14:30', '24.12.2026', '24-12-2026 14:30', '2026-12-24T14:30', '24/12 14h30 e 25/12 15h',
    'R$ 1.234.567,89', 'R$ 3456-1234', 'deu 12.500,00 no total', 'R$ 11900001234', 'entre 3500-4000 reais', 'temporada 2025-2026', '11 2025-2026',
    'das 14:00 às 18:30', 'CEP 01310-100', 'pedido 12345678', 'pedido 123456', 'protocolo 202612241430', 'nota 11144477734', 'placa ABC1D23',
    'código AB11900001234', '1.2.3', 'versão 10.20.30', 'fim de frase. Outra frase', 'obrigado.Até amanhã', 'e/ou', 'nota 9.5/10', '3x de 150,00',
    '1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11', 'arroba @fulano', 'apto 1203 bloco 4', '100% de 2000', 'ABCDEFGHIJKL12', '000.000', '00000000000',
    'aluguel de 2350-2780 reais', '+10 000 000', 'processo 0001234-56.2024.8.26.0100', '34191.79001 01043.510047 91020.150008 8 84410026000', 'cartão 5555 4444 3333 1111',
    'EAN 7891234567895', '12/11 90/2026', '1.234.567,89', 'R$1.500,00/mês', '10/12/2026-15/12/2026', 'Rua 7, 123, ap 45', '1. leite\n2. pão\n3. café',
  ])('não é um dado: %s', (text) => {
    expect(findTextData(text)).toEqual([]);
  });

  it('um texto grande e repetitivo não trava', () => {
    const t0 = performance.now();
    for (const s of ['a.', '1', '1 ', '000201', '(11)', 'a@', '000201br.gov.bcb.pix', '9-', 'www.', '+1 ']) findTextData(s.repeat(Math.ceil(4000 / s.length)));
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('dataMatcher', () => {
  it('tudo o que findTextData acha num texto está nesse texto', () => {
    const text = 'pix _11900001234_, 111.444.777-35; 11.222.333/0001-81 fulano@exemplo.com–Banco\n1-90000-9999 www.Exemplo.test/A?b=C👍 ' + UUID + '\n' + BRCODE + 'fim +1 555 010 1234';
    const data = findTextData(text);
    expect(data.map((d) => d.kind)).toEqual(['phone', 'cpf', 'cnpj', 'email', 'phone', 'link', 'random_key', 'pix_code', 'phone']);
    for (const d of data) expect(dataMatcher(d)(prepareText(text)), d.value).toBe(true);
  });

  const has = (datum: string, message: string, voice = false): boolean => dataMatcher(findTextData(datum)[0]!)(prepareText(message, voice));

  it.each([
    ['111.444.777-35', 'meu cpf: 11144477735'], ['111.444.777-35', '1 1 1 4 4 4 7 7 7 3 5'], ['11144477735', 'é 111.444.777-35.'],
    ['111.444.777-35', '1️⃣1️⃣1️⃣444777-35'],
    ['11.222.333/0001-81', 'CNPJ 11222333000181'], ['12.ABC.345/01DE-35', '12abc34501de35'],
    ['(11) 90000-1234', '+55 11 90000-1234'], ['(11) 90000-1234', 'wa.me/5511900001234'], ['(11) 90000-1234', 'chama no 90000-1234'],
    ['(11) 90000-1234', 'chama no 9 0000 1234 às 10'], ['90000-1234', '(11) 90000-1234'], ['90000-1234', '5511900001234'], ['3456-1234', '34561234'],
    ['+1 555 010 1234', '+1 (555) 010-1234'], ['0800 123 4567', '08001234567'],
    ['fulano@exemplo.com', 'Pix: FULANO@exemplo.com.'], [UUID, 'chave ' + UUID.toUpperCase()], [UUID, BRCODE],
    [BRCODE, 'copia e cola:\n' + BRCODE], [BRCODE, BRCODE.replace('FULANO INVENTA', 'FULANO\nINVENTA')],
    ['https://exemplo.test/x', 'exemplo.test/x/'], ['exemplo.test/x', 'veja (https://www.Exemplo.test/x), tá?'], ['exemplo.com', '*exemplo.com*'],
    ['(11) 90000-1234', 'Rua A 45\n90000-1234'], ['(11) 90000-1234', 'Fulano 2026\n90000-1234'], ['(11) 90000-1234', 'em 24/12 90000-1234'], ['(11) 90000-1234', 'desde 2020. 90000-1234'],
    ['exemplo.com', 'exemplo.com👍'], ['exemplo.com', 'exemplo.com,Fulano'], ['exemplo.com', '/exemplo.com|'], ['exemplo.com', 'exemplo.com–Fulano'],
    ['fulano@exemplo.com', '…fulano@exemplo.com'], ['fulano@exemplo.com', '_fulano@exemplo.com_'], ['fulano@gmail.com', 'fulano@gmail.com.Obrigado'],
    ['https://exemplo.test/a…½ﬁ?x', 'https://exemplo.test/a…½ﬁ?x'], ['exemplo.com/promoção', 'exemplo.com/promoção'.normalize('NFD')],
  ])('%s está em: %s', (datum, message) => {
    expect(has(datum, message)).toBe(true);
  });

  it.each([
    ['111.444.777-35', '111.444.777-36'], ['111.444.777-35', '111, 444, 777, 35'], ['(11) 90000-1234', '(21) 90000-1234'], ['(11) 90000-1234', 'DDD 21, 90000-1234'], ['(11) 90000-1234', '21: 90000-1234'],
    ['(11) 90000-1234', '(21)    90000-1234'], ['bit.ly/AbCd', 'bit.ly/aBcD'], ['(11) 90000-1234', '190000-12345'],
    ['90000-1234', '190000-1234'], ['3456-1234', '13456-1234'], ['fulano@exemplo.com', 'outrofulano@exemplo.com'], ['fulano@exemplo.com', 'fulano@exemplo.com.br'],
    ['exemplo.com', 'exemplo.com/pagar'], ['exemplo.com', 'golpe-exemplo.com'], ['exemplo.com', 'sub.exemplo.com'], ['exemplo.com', 'fulano@exemplo.com'],
    ['exemplo.com', 'exemplo.com.br'], ['exemplo.test/x', 'exemplo.test/xy'], [UUID, UUID.replace('1b2c', '1b2d')], [BRCODE, BRCODE.replace('AB12', 'AB13')],
  ])('%s não está em: %s', (datum, message) => {
    expect(has(datum, message)).toBe(false);
  });

  it('numa transcrição valem as vírgulas entre os dígitos, o "arroba" e o "ponto"', () => {
    expect(has('111.444.777-35', 'meu CPF é 111, 444, 777, 35.', true)).toBe(true);
    expect(has('fulano.teste@exemplo.com', 'é fulano ponto teste arroba exemplo ponto com', true)).toBe(true);
    expect(has('fulano.teste@exemplo.com', 'é fulano ponto teste arroba exemplo ponto com')).toBe(false);
  });
});
