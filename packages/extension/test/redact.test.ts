// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { LABEL_ATTRS, VERBATIM_ATTRS, isInPersonalZone, looksSensitive, maskShape, redactAttributes, redactText } from '../src/redact';

/** Monta o HTML no documento e devolve o elemento marcado com data-x="alvo" (a marca é tirada antes). */
function target(html: string): Element {
  document.body.innerHTML = html;
  const el = document.querySelector('[data-x="alvo"]');
  if (!el) throw new Error('fixture sem alvo');
  el.removeAttribute('data-x');
  return el;
}

describe('maskShape', () => {
  it('letras viram a, dígitos viram 9, o resto fica', () => {
    expect(maskShape('Oi João, 21:35')).toBe('aa aaaa, 99:99');
    expect(maskShape('+55 (11) 90000-0001')).toBe('+99 (99) 99999-9999');
    expect(maskShape('a@b.com')).toBe('a@a.aaa');
    expect(maskShape('false_5511999999999@c.us_3EB0ABC')).toBe('aaaaa_9999999999999@a.aa_9aa9aaa');
  });
  it('cobre outros alfabetos, números e emoji', () => {
    expect(maskShape('Привет 你好 مرحبا')).toBe('aaaaaa aa aaaaa');
    expect(maskShape('²½ ١٢٣')).toBe('99 999');
    expect(maskShape('Oi 😀!')).toBe('aa 😀!');
  });
  it('acentos soltos (NFD) não mudam o tamanho; espaços em sequência viram um', () => {
    expect(maskShape('Joa' + String.fromCodePoint(0x303) + 'o')).toBe('aaaa');
    expect(maskShape('  Oi \n\t  você  ')).toBe('aa aaaa');
  });
  it('vazio e só espaços viram vazio', () => {
    expect(maskShape('')).toBe('');
    expect(maskShape('   \n ')).toBe('');
  });
  it('até 40 caracteres passa inteiro; acima corta e conta o resto', () => {
    expect(maskShape('x'.repeat(40))).toBe('a'.repeat(40));
    expect(maskShape('x'.repeat(41))).toBe('a'.repeat(40) + '…(+1)');
    expect(maskShape('1'.repeat(100))).toBe('9'.repeat(40) + '…(+60)');
  });
  it('conta caracteres, não unidades UTF-16', () => {
    expect(maskShape('😀'.repeat(41))).toBe('😀'.repeat(40) + '…(+1)');
  });
  it('o limite é configurável', () => {
    expect(maskShape('abcdef', 3)).toBe('aaa…(+3)');
  });
  it('nunca devolve letra ou dígito originais', () => {
    expect(maskShape('Maria Souza 11 98888-7777 maria@x.com')).toBe('aaaaa aaaaa 99 99999-9999 aaaaa@a.aaa');
    expect(maskShape('ABC def 012 345 6789 xyz')).toMatch(/^[a9 ]+$/);
  });
});

describe('looksSensitive', () => {
  it('4 ou mais dígitos, em qualquer lugar, ou "@"', () => {
    expect(looksSensitive('abc 123')).toBe(false);
    expect(looksSensitive('Lista de conversas')).toBe(false);
    expect(looksSensitive('1234')).toBe(true);
    expect(looksSensitive('12 34')).toBe(true);
    expect(looksSensitive('a1b2c3d4')).toBe(true);
    expect(looksSensitive('٠١٢٣')).toBe(true);
    expect(looksSensitive('fulano@x')).toBe(true);
    expect(looksSensitive('@')).toBe(true);
  });
});

describe('listas de atributos', () => {
  it('a allowlist e os rótulos são exatamente os combinados', () => {
    expect([...VERBATIM_ATTRS].sort()).toEqual([
      'aria-checked', 'aria-colcount', 'aria-colindex', 'aria-disabled', 'aria-expanded', 'aria-haspopup', 'aria-hidden',
      'aria-level', 'aria-live', 'aria-multiselectable', 'aria-posinset', 'aria-rowcount', 'aria-rowindex', 'aria-selected',
      'aria-setsize', 'contenteditable', 'data-icon', 'data-tab', 'data-testid', 'dir', 'draggable', 'role', 'spellcheck',
      'tabindex', 'type',
    ].sort());
    expect([...LABEL_ATTRS].sort()).toEqual(['alt', 'aria-description', 'aria-label', 'aria-placeholder', 'placeholder', 'title']);
  });
});

describe('isInPersonalZone', () => {
  it.each([
    ['role="row"', '<div role="row"><span data-x="alvo"></span></div>'],
    ['role="listitem"', '<div role="listitem"><span data-x="alvo"></span></div>'],
    ['role="gridcell"', '<div role="gridcell"><span data-x="alvo"></span></div>'],
    ['role="option"', '<div role="option"><span data-x="alvo"></span></div>'],
    ['role="article"', '<div role="article"><span data-x="alvo"></span></div>'],
    ['role com vários valores', '<div role="presentation row"><span data-x="alvo"></span></div>'],
    ['data-id', '<div data-id="x"><span data-x="alvo"></span></div>'],
    ['data-pre-plain-text', '<div data-pre-plain-text="[1] a: "><span data-x="alvo"></span></div>'],
    ['#main header', '<div id="main"><header><div><span data-x="alvo"></span></div></header></div>'],
    ['caixa contenteditable do footer', '<footer><div contenteditable="true"><p><span data-x="alvo"></span></p></div></footer>'],
    ['o próprio nó role=row', '<div role="row" data-x="alvo"></div>'],
    ['o próprio nó com data-id', '<div data-id="x" data-x="alvo"></div>'],
    ['o próprio header de #main', '<div id="main"><header data-x="alvo"></header></div>'],
    ['a própria caixa contenteditable do footer', '<footer><div contenteditable="" data-x="alvo"></div></footer>'],
  ])('dentro: %s', (_name, html) => {
    expect(isInPersonalZone(target(html))).toBe(true);
  });
  it.each([
    ['grade da lista (role=grid)', '<div role="grid"><span data-x="alvo"></span></div>'],
    ['header fora de #main', '<header><span data-x="alvo"></span></header>'],
    ['contenteditable fora do footer', '<div contenteditable="true" data-x="alvo"></div>'],
    ['botão do footer, fora da caixa', '<footer><button data-x="alvo"></button></footer>'],
    ['"row" só como parte de outro valor de role', '<div role="rowgroup"><span data-x="alvo"></span></div>'],
    ['raiz do app', '<div id="app"><div data-x="alvo"></div></div>'],
  ])('fora: %s', (_name, html) => {
    expect(isInPersonalZone(target(html))).toBe(false);
  });
});

describe('redactAttributes: allowlist', () => {
  it('devolve em claro os atributos estruturais', () => {
    const el = target(`<div data-x="alvo" role="row" tabindex="-1" contenteditable="true" dir="auto" data-tab="10" data-icon="msg-check"
      data-testid="cell-frame" aria-selected="true" aria-expanded="false" aria-hidden="true" aria-checked="mixed" aria-disabled="false"
      aria-multiselectable="true" aria-haspopup="menu" aria-live="polite" aria-level="2" spellcheck="false" draggable="true"></div>`);
    const r = redactAttributes(el);
    expect(r.role).toBe('row');
    expect(r.attrs).toEqual({
      tabindex: '-1', contenteditable: 'true', dir: 'auto', 'data-tab': '10', 'data-icon': 'msg-check', 'data-testid': 'cell-frame',
      'aria-selected': 'true', 'aria-expanded': 'false', 'aria-hidden': 'true', 'aria-checked': 'mixed', 'aria-disabled': 'false',
      'aria-multiselectable': 'true', 'aria-haspopup': 'menu', 'aria-live': 'polite', 'aria-level': '2', spellcheck: 'false', draggable: 'true',
    });
  });
  it('valores só numéricos passam, mesmo longos', () => {
    const el = target('<div data-x="alvo" aria-rowcount="12345" aria-colcount="3" aria-rowindex="1500" aria-colindex="2" aria-setsize="99999" aria-posinset="-1"></div>');
    expect(redactAttributes(el).attrs).toEqual({
      'aria-rowcount': '12345', 'aria-colcount': '3', 'aria-rowindex': '1500', 'aria-colindex': '2', 'aria-setsize': '99999', 'aria-posinset': '-1',
    });
  });
  it('de um input, só type em claro; name e value em forma', () => {
    const el = target('<input data-x="alvo" type="text" name="telefone" value="segredo" autocomplete="off">');
    expect(redactAttributes(el).attrs).toEqual({ type: 'text', name: 'aaaaaaaa', value: 'aaaaaaa', autocomplete: 'aaa' });
  });
  it('valor da allowlist que parece dado pessoal é mascarado mesmo assim', () => {
    const el = target('<div data-x="alvo" data-testid="chat-5511900000001" data-icon="a@b" role="x 12345 y"></div>');
    const r = redactAttributes(el);
    expect(r.attrs).toEqual({ 'data-testid': 'aaaa-9999999999999', 'data-icon': 'a@a' });
    expect(r.role).toBe('a 99999 a');
  });
  it('sem atributos: nada', () => {
    expect(redactAttributes(target('<div data-x="alvo" class="c"></div>'))).toEqual({});
  });
});

describe('redactAttributes: rótulos', () => {
  it('fora de zonas pessoais ficam em claro', () => {
    const el = target('<div data-x="alvo" role="grid" aria-label="Lista de conversas" title="Conversas" placeholder="Pesquisar" aria-placeholder="Pesquisar ou começar uma nova conversa" aria-description="Lista" alt="ícone"></div>');
    expect(redactAttributes(el).attrs).toEqual({
      'aria-label': 'Lista de conversas', title: 'Conversas', placeholder: 'Pesquisar',
      'aria-placeholder': 'Pesquisar ou começar uma nova conversa', 'aria-description': 'Lista', alt: 'ícone',
    });
  });
  it.each([['aria-label'], ['title'], ['placeholder'], ['aria-placeholder'], ['aria-description'], ['alt']])('%s: claro fora, mascarado dentro', (name) => {
    const outside = target(`<div data-x="alvo" ${name}="Rótulo 12"></div>`);
    expect(redactAttributes(outside).attrs).toEqual({ [name]: 'Rótulo 12' });
    const inside = target(`<div role="row"><div data-x="alvo" ${name}="Rótulo 12"></div></div>`);
    expect(redactAttributes(inside).attrs).toEqual({ [name]: 'aaaaaa 99' });
  });
  it.each([
    ['role="row"', '<div role="row"><span data-x="alvo" aria-label="Maria Souza"></span></div>'],
    ['role="listitem"', '<ul><li role="listitem"><span data-x="alvo" aria-label="Maria Souza"></span></li></ul>'],
    ['role="gridcell"', '<div role="gridcell"><span data-x="alvo" aria-label="Maria Souza"></span></div>'],
    ['role="option"', '<div role="option"><span data-x="alvo" aria-label="Maria Souza"></span></div>'],
    ['role="article"', '<div role="article"><span data-x="alvo" aria-label="Maria Souza"></span></div>'],
    ['data-id', '<div data-id="x"><span data-x="alvo" aria-label="Maria Souza"></span></div>'],
    ['data-pre-plain-text', '<div data-pre-plain-text="[1] a: "><span data-x="alvo" aria-label="Maria Souza"></span></div>'],
    ['#main header', '<div id="main"><header><span data-x="alvo" aria-label="Maria Souza"></span></header></div>'],
    ['caixa do footer (descendente)', '<footer><div contenteditable="true"><span data-x="alvo" aria-label="Maria Souza"></span></div></footer>'],
    ['caixa do footer (ela mesma)', '<footer><div contenteditable="true" data-x="alvo" aria-label="Maria Souza"></div></footer>'],
    ['o próprio nó da zona', '<div role="row" data-x="alvo" aria-label="Maria Souza"></div>'],
  ])('dentro de zona (%s) o rótulo é mascarado', (_n, html) => {
    expect(redactAttributes(target(html)).attrs).toMatchObject({ 'aria-label': 'aaaaa aaaaa' });
  });
  it('zonas aninhadas continuam mascarando', () => {
    const el = target('<div role="row"><div role="gridcell"><div data-id="a"><div id="main"><header><span data-x="alvo" title="Maria"></span></header></div></div></div></div>');
    expect(redactAttributes(el).attrs).toEqual({ title: 'aaaaa' });
  });
  it('fora de zona, 4+ dígitos ou "@" mascaram o rótulo', () => {
    expect(redactAttributes(target('<div data-x="alvo" aria-label="Ligar para 5511900000001"></div>')).attrs)
      .toEqual({ 'aria-label': 'aaaaa aaaa 9999999999999' });
    expect(redactAttributes(target('<div data-x="alvo" title="dia 12/03/2026"></div>')).attrs).toEqual({ title: 'aaa 99/99/9999' });
    expect(redactAttributes(target('<div data-x="alvo" title="fulano@exemplo.com"></div>')).attrs).toEqual({ title: 'aaaaaa@aaaaaaa.aaa' });
    expect(redactAttributes(target('<div data-x="alvo" title="@"></div>')).attrs).toEqual({ title: '@' });
  });
  it('fora de zona, até 3 dígitos ainda passam', () => {
    expect(redactAttributes(target('<div data-x="alvo" aria-label="99+ não lidas, 1"></div>')).attrs).toEqual({ 'aria-label': '99+ não lidas, 1' });
  });
  it('rótulo longo mascarado é truncado em 40', () => {
    const el = target(`<div role="row"><div data-x="alvo" title="${'palavra '.repeat(20)}"></div></div>`);
    expect(redactAttributes(el).attrs!.title).toBe('aaaaaaa '.repeat(20).trim().slice(0, 40) + '…(+119)');
  });
});

describe('redactAttributes: demais atributos', () => {
  it('data-id e data-pre-plain-text: só o nome e o valor em forma', () => {
    const el = target('<div data-x="alvo" data-id="false_5511999999999@c.us_3EB0ABC" data-pre-plain-text="[21:35, 12/3/2026] Maria Souza: "></div>');
    expect(redactAttributes(el).attrs).toEqual({
      'data-id': 'aaaaa_9999999999999@a.aa_9aa9aaa',
      'data-pre-plain-text': '[99:99, 99/9/9999] aaaaa aaaaa:',
    });
  });
  it('qualquer atributo fora das listas é mascarado', () => {
    const el = target('<div data-x="alvo" data-foo="Segredo 42" style="transform: translateY(72px)" aria-labelledby="abc" lang="pt-BR" data-ref="tok_9f8e7d"></div>');
    expect(redactAttributes(el).attrs).toEqual({
      'data-foo': 'aaaaaaa 99',
      style: 'aaaaaaaaa: aaaaaaaaaa(99aa)',
      'aria-labelledby': 'aaa',
      lang: 'aa-aa',
      'data-ref': 'aaa_9a9a9a',
    });
  });
  it('nunca devolve o valor em claro de atributos desconhecidos', () => {
    const el = target('<div data-x="alvo" data-token="Zx9Qw7" data-id="ABC123"></div>');
    expect(JSON.stringify(redactAttributes(el))).not.toMatch(/Zx9Qw7|ABC123/);
  });
  it('href: só esquema e host quando é web.whatsapp.com', () => {
    const h = (v: string) => redactAttributes(target(`<a data-x="alvo" href="${v}">x</a>`)).attrs!.href;
    expect(h('https://web.whatsapp.com/send?phone=5511900000001')).toBe('https://web.whatsapp.com');
    expect(h('https://web.whatsapp.com')).toBe('https://web.whatsapp.com');
    expect(h('https://WEB.WHATSAPP.COM/x')).toBe('https://web.whatsapp.com');
    expect(h('https://web.whatsapp.com?a=1')).toBe('https://web.whatsapp.com');
  });
  it('href de qualquer outro lugar é mascarado', () => {
    const h = (v: string) => redactAttributes(target(`<a data-x="alvo" href="${v}">x</a>`)).attrs!.href;
    expect(h('https://exemplo.com/segredo')).toBe('aaaaa://aaaaaaa.aaa/aaaaaaa');
    expect(h('https://web.whatsapp.com.evil.com/x')).toBe('aaaaa://aaa.aaaaaaaa.aaa.aaaa.aaa/a');
    expect(h('https://web.whatsapp.com@evil.com/x')).toBe('aaaaa://aaa.aaaaaaaa.aaa@aaaa.aaa/a');
    expect(h('http://web.whatsapp.com/x')).toBe('aaaa://aaa.aaaaaaaa.aaa/a');
    expect(h('https://api.whatsapp.com/send?phone=5511')).toBe('aaaaa://aaa.aaaaaaaa.aaa/aaaa?aaaaa=9999');
    expect(h('tel:+5511900000001')).toBe('aaa:+9999999999999');
    expect(h('/relativo')).toBe('/aaaaaaaa');
  });
  it('src, srcset e poster nunca saem', () => {
    const el = target('<img data-x="alvo" src="blob:https://web.whatsapp.com/abc" srcset="a.png 1x" poster="p.png" alt="foto" width="40">');
    expect(redactAttributes(el).attrs).toEqual({ alt: 'foto', width: '99' });
  });
  it('class não entra (a sonda trata à parte)', () => {
    expect(redactAttributes(target('<div data-x="alvo" class="x1 y2"></div>'))).toEqual({});
  });
  it('id: em claro fora de zona, mascarado dentro ou se parece dado pessoal', () => {
    expect(redactAttributes(target('<div data-x="alvo" id="pane-side"></div>')).id).toBe('pane-side');
    expect(redactAttributes(target('<div role="row"><div data-x="alvo" id="pane-side"></div></div>')).id).toBe('aaaa-aaaa');
    expect(redactAttributes(target('<div data-x="alvo" id="chat_5511900000001"></div>')).id).toBe('aaaa_9999999999999');
  });
  it('nomes de atributo estranhos são descartados', () => {
    const el = document.createElement('div');
    el.setAttribute('data-y', 'a');
    el.setAttribute('x'.repeat(80), 'a');
    expect(Object.keys(redactAttributes(el).attrs!)).toEqual(['data-y']);
  });
});

describe('redactText', () => {
  it('devolve a forma do texto direto', () => {
    expect(redactText(target('<span data-x="alvo">Oi João, 21:35</span>'))).toBe('aa aaaa, 99:99');
  });
  it('só texto direto: o dos filhos não entra', () => {
    expect(redactText(target('<div data-x="alvo">abc <b>segredo</b> def</div>'))).toBe('aaa aaa');
  });
  it('sem texto direto: undefined', () => {
    expect(redactText(target('<div data-x="alvo"><b>x</b></div>'))).toBeUndefined();
    expect(redactText(target('<div data-x="alvo">  \n </div>'))).toBeUndefined();
    expect(redactText(target('<div data-x="alvo"><!-- segredo --></div>'))).toBeUndefined();
  });
  it('trunca em 40 com o sufixo', () => {
    expect(redactText(target('<div data-x="alvo">' + 'palavra '.repeat(10) + '</div>'))).toBe('aaaaaaa '.repeat(10).trim().slice(0, 40) + '…(+39)');
  });
  it('input: o valor atual (.value) nunca é lido', () => {
    const el = target('<input data-x="alvo" value="padrao">') as HTMLInputElement;
    el.value = 'digitado pelo usuario';
    expect(redactText(el)).toBeUndefined();
    expect(JSON.stringify(redactAttributes(el))).not.toMatch(/digitado|padrao|usuario/);
  });
  it('textarea e contenteditable: só em forma', () => {
    expect(redactText(target('<textarea data-x="alvo">rascunho 123</textarea>'))).toBe('aaaaaaaa 999');
    expect(redactText(target('<div data-x="alvo" contenteditable="true">rascunho 123</div>'))).toBe('aaaaaaaa 999');
  });
});

describe('rótulos fixos da interface', () => {
  it('em zona pessoal, um rótulo igual a um da lista sai em claro; o resto continua mascarado', () => {
    const pinned = target('<div role="row"><div data-x="alvo" aria-label="Conversa fixada" title="Ana Exemplo"></div></div>');
    expect(redactAttributes(pinned).attrs).toEqual({ 'aria-label': 'Conversa fixada', title: 'aaa aaaaaaa' });
    const status = target('<div data-id="X1"><span data-x="alvo" aria-label="' + String.fromCodePoint(0x202a) + 'Entregue' + String.fromCodePoint(0x202c) + '"></span></div>');
    expect(redactAttributes(status).attrs?.['aria-label']).toBe('Entregue');
  });

  it('só casa o rótulo inteiro, e nunca vale para texto', () => {
    const partial = target('<div role="row"><span data-x="alvo" aria-label="Lida por Ana">Lida</span></div>');
    expect(redactAttributes(partial).attrs?.['aria-label']).toBe('aaaa aaa aaa');
    expect(redactText(partial)).toBe('aaaa');
  });
});
