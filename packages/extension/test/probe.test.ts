// @vitest-environment jsdom
import { domProbeResultSchema } from '@zap/shared';
import type { DomNode } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { answerProbe } from '../src/logic';
import { MAX_CLASSES, probeDom } from '../src/probe';
import { FIXTURE_HTML, SECRETS } from './fixture';

const load = (html: string): Element => {
  document.body.innerHTML = html;
  return document.body;
};
const walk = (n: DomNode, fn: (n: DomNode) => void): void => {
  fn(n);
  n.children?.forEach((c) => walk(c, fn));
};
const find = (n: DomNode, pred: (n: DomNode) => boolean | undefined): DomNode | undefined => {
  let hit: DomNode | undefined;
  walk(n, (x) => {
    if (!hit && pred(x)) hit = x;
  });
  return hit;
};
const count = (n: DomNode): number => {
  let c = 0;
  walk(n, () => c++);
  return c;
};

beforeEach(() => {
  document.body.innerHTML = FIXTURE_HTML;
});

describe('probeDom na fixture', () => {
  it('nenhum dado pessoal da fixture aparece na saída', () => {
    for (const root of ['#app', '#pane-side', '#main', 'footer']) {
      const json = JSON.stringify(probeDom(document.querySelector(root)!));
      for (const secret of SECRETS) expect(json.toLowerCase(), root + ' vazou ' + secret).not.toContain(secret.toLowerCase());
    }
  });

  it('devolve estrutura, classes, roles e rótulos estruturais', () => {
    const { tree } = probeDom(document.querySelector('#app')!);
    expect(tree).toMatchObject({ tag: 'div', id: 'app', classes: ['app-x1', 'wrapper-y2'], attrs: { 'data-testid': 'app-root' } });
    const grid = find(tree, (n) => n.role === 'grid')!;
    expect(grid.attrs).toMatchObject({ 'aria-label': 'Lista de conversas', 'aria-rowcount': '3', tabindex: '0' });
    const search = find(tree, (n) => n.attrs?.['data-tab'] === '3')!;
    expect(search).toMatchObject({ tag: 'div', role: 'textbox', attrs: { 'aria-label': 'Pesquisar', contenteditable: 'true' } });
    const profile = find(tree, (n) => n.role === 'button' && n.attrs?.['aria-label'] === 'Meu perfil')!;
    expect(profile.classes).toHaveLength(MAX_CLASSES);
    expect(profile.classes).toEqual(['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  });

  it('texto vira forma', () => {
    const { tree } = probeDom(document.querySelector('#pane-side')!);
    const time = find(tree, (n) => n.classes?.includes('time-x'))!;
    expect(time.text).toBe('99:99');
    const preview = find(tree, (n) => n.classes?.includes('preview-x'))!;
    expect(preview.text).toBe('aa, aaaa aaa? aaaaaaaa');
  });

  it('linhas da lista: rótulos mascarados, data-id só em forma', () => {
    const { tree } = probeDom(document.querySelector('#pane-side')!);
    const cell = find(tree, (n) => n.role === 'gridcell')!;
    expect(cell.attrs).toMatchObject({ tabindex: '-1', 'aria-colindex': '1', 'data-id': 'aaaaa_9999999999999@a.aa_9aa9aaa9' });
    const name = find(tree, (n) => n.classes?.includes('name-x'))!;
    expect(name.attrs).toMatchObject({ title: 'aaaaaa aaaaa', 'aria-label': 'aaaaaa aaaaa', dir: 'auto' });
    const img = find(tree, (n) => n.tag === 'img')!;
    expect(img.attrs).toEqual({ alt: 'aaaa aa aaaaaa aaaaa' });
  });

  it('conversa aberta: header mascarado, mensagens com data-pre-plain-text em forma', () => {
    const { tree } = probeDom(document.querySelector('#main')!);
    const header = find(tree, (n) => n.tag === 'header')!;
    const who = find(header, (n) => n.classes?.includes('who-x'))!;
    expect(who.attrs?.title).toBe('aaaaa aa aaaaaa aa aaaaaa aaaaa');
    const pre = find(tree, (n) => n.attrs?.['data-pre-plain-text'] !== undefined)!;
    expect(pre.attrs!['data-pre-plain-text']).toBe('[99:99, 99/9/9999] aaaaaa aaaaa:');
    expect(pre.classes).toEqual(['copyable-text']);
    const app = find(tree, (n) => n.role === 'application')!;
    expect(app.attrs?.['aria-label']).toBe('Lista de mensagens');
  });

  it('footer: caixa de texto mascarada, botões em claro, input e link sem vazar', () => {
    const { tree } = probeDom(document.querySelector('footer')!);
    expect(tree.tag).toBe('footer');
    const box = find(tree, (n) => n.attrs?.['data-tab'] === '10')!;
    expect(box.attrs).toMatchObject({ 'aria-label': 'aaaaaa aaa aaaaaaaa aaaa aaaaaa aaaaa', contenteditable: 'true', spellcheck: 'true' });
    expect(box.text).toBeUndefined();
    const span = find(box, (n) => n.tag === 'span')!;
    expect(span.text).toBe('aaaaaaaa aaaaaaa');
    expect(find(tree, (n) => n.attrs?.['aria-label'] === 'Enviar')).toBeDefined();
    const input = find(tree, (n) => n.tag === 'input')!;
    expect(input.attrs).toEqual({ type: 'text', value: 'aaaaaaa', placeholder: 'Pesquisar' });
    expect(input.text).toBeUndefined();
    const links = [] as (string | undefined)[];
    walk(tree, (n) => n.tag === 'a' && links.push(n.attrs?.href));
    expect(links).toEqual(['https://web.whatsapp.com', 'aaaaa://aaaaaaa.aaa/aaaaaaa']);
  });

  it('pula script e style; svg e canvas ficam sem filhos nem texto', () => {
    const { tree } = probeDom(document.querySelector('#app')!);
    expect(find(tree, (n) => n.tag === 'script' || n.tag === 'style')).toBeUndefined();
    const svg = find(tree, (n) => n.tag === 'svg')!;
    expect(svg.children).toBeUndefined();
    expect(svg.text).toBeUndefined();
    expect(svg.attrs).toMatchObject({ 'aria-hidden': 'true' });
    const icon = find(tree, (n) => n.attrs?.['data-icon'] === 'new-chat-outline')!;
    expect(icon.children).toHaveLength(1);
    const canvas = find(tree, (n) => n.tag === 'canvas')!;
    expect(canvas.children).toBeUndefined();
    expect(canvas.text).toBeUndefined();
    expect(JSON.stringify(tree)).not.toMatch(/"tag":"(path|title)"/);
  });

  it('só chaves do formato aparecem em cada nó', () => {
    const { tree } = probeDom(document.querySelector('#app')!);
    const allowed = new Set(['tag', 'id', 'role', 'classes', 'attrs', 'text', 'children', 'repeated']);
    walk(tree, (n) => {
      for (const k of Object.keys(n)) expect(allowed.has(k)).toBe(true);
    });
  });

  it('a saída passa no schema do protocolo e é JSON puro', () => {
    const out = probeDom(document.querySelector('#app')!);
    const res = { root: 'app', ...out };
    expect(domProbeResultSchema.safeParse(res).success).toBe(true);
    expect(JSON.parse(JSON.stringify(res))).toEqual(res);
  });

  it('não modifica a página', () => {
    const before = document.body.innerHTML;
    probeDom(document.querySelector('#app')!);
    expect(document.body.innerHTML).toBe(before);
  });
});

describe('collapseRepeats', () => {
  const rows = (n: number, extra = '') =>
    '<ul id="l">' + Array.from({ length: n }, (_, i) => `<li class="r"><span>x${i}</span>${extra}</li>`).join('') + '</ul>';

  it('3+ irmãos iguais: os 2 primeiros inteiros e um marcador com o resto', () => {
    const { tree, stats } = probeDom(load(rows(5)).querySelector('#l')!);
    expect(tree.children).toHaveLength(3);
    expect(tree.children![0]).toMatchObject({ tag: 'li', children: [{ tag: 'span', text: 'a9' }] });
    expect(tree.children![1]).toMatchObject({ tag: 'li' });
    expect(tree.children![2]).toEqual({ tag: '…', repeated: 3 });
    expect(stats).toEqual({ nodesVisited: 5, nodesReturned: 6, truncated: false });
  });
  it('exatamente 3 iguais: 2 + marcador de 1', () => {
    const { tree } = probeDom(load(rows(3)).querySelector('#l')!);
    expect(tree.children!.map((c) => c.tag)).toEqual(['li', 'li', '…']);
    expect(tree.children![2]!.repeated).toBe(1);
  });
  it('2 iguais não colapsam', () => {
    const { tree } = probeDom(load(rows(2)).querySelector('#l')!);
    expect(tree.children!.map((c) => c.tag)).toEqual(['li', 'li']);
  });
  it('collapseRepeats=false mantém todos', () => {
    const { tree } = probeDom(load(rows(5)).querySelector('#l')!, { collapseRepeats: false });
    expect(tree.children).toHaveLength(5);
    expect(find(tree, (n) => n.tag === '…')).toBeUndefined();
  });
  it('assinatura inclui classes, role e tags dos filhos diretos', () => {
    const html = '<div id="l"><p class="a"></p><p class="a"></p><p class="b"></p><p class="a"></p>' +
      '<p role="x"></p><p role="y"></p><p role="y"></p><p role="y"></p>' +
      '<p><i></i></p><p><i></i></p><p><b></b></p></div>';
    const { tree } = probeDom(load(html).querySelector('#l')!);
    // a a | b | a | x | y y y -> y y + marcador | <i> <i> | <b>
    expect(tree.children!.map((c) => c.tag + (c.classes?.[0] ?? c.role ?? '') + (c.repeated ?? ''))).toEqual([
      'pa', 'pa', 'pb', 'pa', 'px', 'py', 'py', '…1', 'p', 'p', 'p',
    ]);
  });
  it('classes em ordem diferente contam como a mesma assinatura', () => {
    const html = '<div id="l"><p class="a b"></p><p class="b a"></p><p class="a b"></p></div>';
    const { tree } = probeDom(load(html).querySelector('#l')!);
    expect(tree.children!.map((c) => c.tag)).toEqual(['p', 'p', '…']);
  });
  it('várias corridas no mesmo pai geram um marcador cada', () => {
    const html = '<div id="l">' + '<p class="a"></p>'.repeat(4) + '<p class="z"></p>' + '<p class="b"></p>'.repeat(5) + '</div>';
    const { tree } = probeDom(load(html).querySelector('#l')!);
    expect(tree.children!.map((c) => (c.repeated ? '…' + c.repeated : c.tag))).toEqual(['p', 'p', '…2', 'p', 'p', 'p', '…3']);
  });
  it('colapsa também nos níveis de baixo', () => {
    const html = '<div id="l"><section><p></p><p></p><p></p><p></p></section></div>';
    const { tree } = probeDom(load(html).querySelector('#l')!);
    expect(tree.children![0]!.children!.map((c) => c.repeated ?? c.tag)).toEqual(['p', 'p', 2]);
  });
  it('script e style não atrapalham a assinatura nem aparecem', () => {
    const html = '<div id="l"><p></p><script></script><p></p><style></style><p></p></div>';
    const { tree } = probeDom(load(html).querySelector('#l')!);
    expect(tree.children!.map((c) => c.tag)).toEqual(['p', 'p', '…']);
  });
  it('a fixture colapsa as 5 linhas da lista', () => {
    document.body.innerHTML = FIXTURE_HTML;
    const { tree } = probeDom(document.querySelector('[role="grid"]')!);
    expect(tree.children!.map((c) => c.repeated ?? c.role)).toEqual(['row', 'row', 3]);
  });
});

describe('limites', () => {
  const deep = (n: number) => '<div id="r">' + '<div>'.repeat(n) + 'x' + '</div>'.repeat(n) + '</div>';
  const wide = (n: number) => '<div id="r">' + Array.from({ length: n }, (_, i) => `<p class="c${i}"></p>`).join('') + '</div>';

  it('maxDepth corta a profundidade e marca truncated', () => {
    const { tree, stats } = probeDom(load(deep(10)).querySelector('#r')!, { maxDepth: 3 });
    let depth = 0;
    for (let n: DomNode | undefined = tree; n?.children; n = n.children[0]) depth++;
    expect(depth).toBe(3);
    expect(stats.truncated).toBe(true);
    expect(stats.nodesVisited).toBe(4);
  });
  it('árvore que cabe no maxDepth não é truncada', () => {
    const { stats } = probeDom(load(deep(3)).querySelector('#r')!, { maxDepth: 3 });
    expect(stats.truncated).toBe(false);
    expect(stats.nodesVisited).toBe(4);
  });
  it('maxNodes limita os nós visitados e marca truncated', () => {
    const { tree, stats } = probeDom(load(wide(50)).querySelector('#r')!, { maxNodes: 10, collapseRepeats: false });
    expect(stats.nodesVisited).toBe(10);
    expect(count(tree)).toBe(10);
    expect(stats.nodesReturned).toBe(10);
    expect(stats.truncated).toBe(true);
  });
  it('maxNodes é em largura: os níveis de cima aparecem antes dos de baixo', () => {
    const html = '<div id="r"><a><i></i><i></i></a><b><i></i></b></div>';
    const { tree } = probeDom(load(html).querySelector('#r')!, { maxNodes: 4, collapseRepeats: false });
    expect(tree.children!.map((c) => c.tag)).toEqual(['a', 'b']);
    expect(tree.children![0]!.children).toHaveLength(1);
    expect(tree.children![1]!.children).toBeUndefined();
  });
  it('nodesVisited nunca passa de maxNodes, nem com tudo colapsado ou raiz sozinha', () => {
    expect(probeDom(load(wide(5)).querySelector('#r')!, { maxNodes: 1 }).stats.nodesVisited).toBe(1);
    expect(probeDom(load(wide(5)).querySelector('#r')!, { maxNodes: 1 }).stats.truncated).toBe(true);
  });
  it('maxBytes limita o tamanho do JSON', () => {
    const { tree, stats } = probeDom(load(wide(500)).querySelector('#r')!, { maxBytes: 2000, collapseRepeats: false });
    expect(JSON.stringify(tree).length).toBeLessThanOrEqual(2000);
    expect(stats.truncated).toBe(true);
    expect(stats.nodesVisited).toBeLessThan(500);
  });
  it('o teto padrão mantém a resposta abaixo de 1 MiB mesmo em páginas enormes', () => {
    const big = '<div id="r">' + Array.from({ length: 6000 }, (_, i) =>
      `<div class="k${i} ${'long-obfuscated-class-name '.repeat(1)}" title="t${i}" data-foo="${'x'.repeat(200)}" aria-label="${'y'.repeat(100)}">${'texto '.repeat(30)}</div>`).join('') + '</div>';
    const out = probeDom(load(big).querySelector('#r')!, { maxNodes: 15000, collapseRepeats: false });
    expect(new TextEncoder().encode(JSON.stringify({ root: 'app', ...out })).length).toBeLessThan(1024 * 1024);
    expect(out.stats.truncated).toBe(true);
  });
  it('valores absurdos nas opções caem nos limites do protocolo', () => {
    const { stats } = probeDom(load(deep(100)).querySelector('#r')!, { maxDepth: 1000 });
    expect(stats.truncated).toBe(true);
    expect(stats.nodesVisited).toBe(81);
  });
});

describe('answerProbe', () => {
  it('acha cada raiz pelo nome e devolve o resultado com padrões aplicados', () => {
    const app = answerProbe(document, {}) as ReturnType<typeof probeDom> & { root: string };
    expect(app.root).toBe('app');
    expect(app.tree.id).toBe('app');
    expect((answerProbe(document, { root: 'pane-side' }) as { tree: DomNode }).tree.id).toBe('pane-side');
    expect((answerProbe(document, { root: 'main' }) as { tree: DomNode }).tree.id).toBe('main');
    expect((answerProbe(document, { root: 'footer' }) as { tree: DomNode }).tree.tag).toBe('footer');
    expect((answerProbe(document, undefined) as { root: string }).root).toBe('app');
  });
  it('respeita as opções', () => {
    const r = answerProbe(document, { root: 'pane-side', collapseRepeats: false }) as { stats: { nodesVisited: number } };
    const c = answerProbe(document, { root: 'pane-side', collapseRepeats: true }) as { stats: { nodesVisited: number } };
    expect(r.stats.nodesVisited).toBeGreaterThan(c.stats.nodesVisited);
  });
  it('raiz ausente: ROOT_NOT_FOUND', () => {
    document.body.innerHTML = '<div id="app"></div>';
    expect(answerProbe(document, { root: 'main' })).toMatchObject({ ok: false, error: { code: 'ROOT_NOT_FOUND' } });
    document.body.innerHTML = '';
    expect(answerProbe(document, {})).toMatchObject({ ok: false, error: { code: 'ROOT_NOT_FOUND' } });
  });
  it('parâmetros inválidos: BAD_REQUEST', () => {
    expect(answerProbe(document, { root: 'html' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(answerProbe(document, { maxNodes: 99999 })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });
});
