// @vitest-environment jsdom
// Sessão 4.5: a preparação da lista (listprep.ts) antes de ler qualquer linha: fecha o painel aberto por cima da lista pelo botão de
// voltar dele e apaga o texto da pesquisa da lista (decisão do usuário), falhando fechado sem ler linha nenhuma quando não dá. Os
// testes de ponta a ponta por método ficam em findsearch.test.ts, searchprobe.test.ts e contact.test.ts. Nomes e textos inventados.
import { afterEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { domChatListView } from '../src/chatlist';
import { LIST_PREP, LIST_PREP_MSG, domListPrepPage, preparedPage, prepareChatList, readLeftPanel } from '../src/listprep';
import type { ListPrepPage } from '../src/listprep';
import { readSearchText } from '../src/search';
import type { SearchPage } from '../src/search';
import { drawerHtml, newChatPageHtml } from './fixtures/newchat-2026-12';
import { fakeEditor } from './fixtures/search-editor';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

function fakePace(): Pace & { t: () => number } {
  let now = 0;
  return { sleep: async (ms) => { now += ms; }, random: () => 0.5, now: () => now, t: () => now };
}

afterEach(() => {
  document.body.innerHTML = '';
  Reflect.deleteProperty(document, 'visibilityState');
});

interface FakeOpts {
  /** Painéis empilhados (o último é o de cima); cada um com botão de voltar ou não. */
  panels?: { back: boolean; sticky?: boolean }[];
  text?: string;
  hidden?: boolean;
  /** O delete não apaga. */
  stuck?: boolean;
  /** Sem os comandos de edição. */
  noEditor?: boolean;
  /** Depois de apagar, a lista não volta. */
  listNeverBack?: boolean;
  /** Depois de apagar, o grid fica vazio com aria-rowcount 0 (lista vazia). */
  emptyList?: boolean;
  /** A caixa de pesquisa não está na página. */
  noBox?: boolean;
  /** O grid no começo (padrão: 'list' sem texto, 'results' com texto). */
  grid?: 'list' | 'empty' | 'results';
}

/** Página falsa: registra cliques, leituras de linhas não existem aqui (a preparação nunca lê linha). */
function fakePage(o: FakeOpts = {}) {
  const log: string[] = [];
  const panels = (o.panels ?? []).map((p, i) => ({ ...p, el: 'back-' + i }));
  let value = o.text ?? '';
  let focused = false;
  let grid: 'list' | 'empty' | 'results' = o.grid ?? (value === '' ? 'list' : 'results');
  const box: SearchPage = {
    isHidden: () => o.hidden === true,
    value: () => value,
    isFocused: () => focused,
    async click() { log.push('click:search'); focused = true; return true; },
    focus: () => { focused = true; },
    selectAll: () => {},
    insertText: () => { log.push('insert'); return false; },
    deleteSelection() {
      log.push('delete');
      if (o.stuck) return false;
      value = '';
      if (!o.listNeverBack) grid = o.emptyList ? 'empty' : 'list';
      return true;
    },
    blur: () => { focused = false; },
    resultsSignature: () => value + '|' + grid,
  };
  const page: ListPrepPage<string> = {
    isHidden: () => o.hidden === true,
    panel() {
      const top = panels.at(-1);
      return top === undefined ? null : { back: top.back ? top.el : null };
    },
    async click(el) {
      log.push('click:' + el);
      const top = panels.at(-1);
      if (top && top.el === el && !top.sticky) panels.pop();
    },
    searchText: () => (o.noBox ? null : value),
    box: o.noEditor ? null : box,
    gridState: () => grid,
  };
  return { page, log, value: () => value, focused: () => focused };
}

describe('prepareChatList', () => {
  it('lista pronta (sem painel, pesquisa vazia): nada é tocado e não leva tempo', async () => {
    const pace = fakePace();
    const f = fakePage();
    expect(await prepareChatList(f.page, pace)).toEqual({ panelsClosed: 0, searchCleared: false });
    expect(f.log).toEqual([]);
    expect(pace.t()).toBe(0);
  });

  it('texto do usuário na pesquisa: apaga (clique, delete), confere a lista de volta e segue', async () => {
    const f = fakePage({ text: 'texto do usuário' });
    expect(await prepareChatList(f.page, fakePace())).toEqual({ panelsClosed: 0, searchCleared: true });
    expect(f.log).toEqual(['click:search', 'delete']);
    expect(f.value()).toBe('');
  });

  it('lista vazia de verdade depois de apagar (grid vazio, aria-rowcount 0, depois de mudar): segue', async () => {
    const f = fakePage({ text: 'abc', emptyList: true });
    expect(await prepareChatList(f.page, fakePace())).toEqual({ panelsClosed: 0, searchCleared: true });
  });

  it('não consegue apagar, a lista não volta ou sem como apagar: SEARCH_NOT_EMPTY, nunca com o texto na mensagem', async () => {
    for (const [o, part] of [
      [{ stuck: true }, 'tentei apagá-lo e não consegui (16 caracteres ficaram)'],
      [{ listNeverBack: true }, 'a lista não voltou em 2.0 s'],
      [{ noEditor: true }, 'não tenho como apagá-lo'],
    ] as const) {
      const f = fakePage({ text: 'texto do usuário', ...o });
      const r = await prepareChatList(f.page, fakePace());
      expect(r).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY', message: expect.stringContaining(part) } });
      expect(JSON.stringify(r)).not.toContain('texto do usuário');
      expect(f.log.filter((l) => l === 'insert')).toEqual([]);
    }
  });

  it('caixa vazia ou não achada: só segue com o grid mostrando a lista (ou vazio de verdade); com resultados, CHAT_LIST_NOT_FOUND', async () => {
    for (const noBox of [false, true]) {
      for (const [grid, ok] of [['list', true], ['empty', true], ['results', false]] as const) {
        const f = fakePage({ noBox, grid });
        const r = await prepareChatList(f.page, fakePace());
        if (ok) expect(r, noBox + grid).toEqual({ panelsClosed: 0, searchCleared: false });
        else expect(r, noBox + grid).toEqual({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND', message: LIST_PREP_MSG.notList } });
        expect(f.log).toEqual([]);
      }
    }
  });

  it('o apagar não esvazia a caixa: o foco sai dela mesmo assim (o que o usuário digitar depois não cai na pesquisa)', async () => {
    const f = fakePage({ text: 'texto do usuário', stuck: true });
    expect(await prepareChatList(f.page, fakePace())).toMatchObject({ ok: false, error: { code: 'SEARCH_NOT_EMPTY' } });
    expect(f.log).toEqual(['click:search', 'delete']);
    expect(f.focused()).toBe(false);
  });

  it('painel por cima da lista: um clique no voltar dele e segue; dois níveis, dois cliques; depois apaga a pesquisa', async () => {
    let f = fakePage({ panels: [{ back: true }] });
    expect(await prepareChatList(f.page, fakePace())).toEqual({ panelsClosed: 1, searchCleared: false });
    expect(f.log).toEqual(['click:back-0']);
    f = fakePage({ panels: [{ back: true }, { back: true }], text: 'abc' });
    expect(await prepareChatList(f.page, fakePace())).toEqual({ panelsClosed: 2, searchCleared: true });
    expect(f.log).toEqual(['click:back-1', 'click:back-0', 'click:search', 'delete']);
  });

  it('painel que não fecha, sem voltar ou fundo demais: CHAT_LIST_NOT_FOUND, nunca dois cliques no mesmo botão, pesquisa intacta', async () => {
    let f = fakePage({ panels: [{ back: true, sticky: true }], text: 'abc' });
    expect(await prepareChatList(f.page, fakePace())).toEqual({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND', message: LIST_PREP_MSG.panelStuck(1.5) } });
    expect(f.log).toEqual(['click:back-0']);
    expect(f.value()).toBe('abc');
    f = fakePage({ panels: [{ back: false }], text: 'abc' });
    expect(await prepareChatList(f.page, fakePace())).toEqual({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND', message: LIST_PREP_MSG.panelNoBack } });
    expect(f.log).toEqual([]);
    f = fakePage({ panels: [{ back: true }, { back: true }, { back: true }] });
    expect(await prepareChatList(f.page, fakePace())).toMatchObject({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND' } });
    expect(f.log).toEqual(['click:back-2', 'click:back-1']);
  });

  it('sessão 4.5: depois de fechar o painel ou apagar a pesquisa, espera o foco parar (até 1 s) e tira o foco da pesquisa', async () => {
    // O foco muda 3 vezes nos primeiros 300 ms (o WhatsApp devolvendo o foco) e depois para.
    for (const o of [{ panels: [{ back: true }] }, { text: 'abc' }]) {
      const f = fakePage(o);
      const pace = fakePace();
      const t0 = { v: -1 };
      const seq = ['a', 'b', 'c'];
      let blurs = 0;
      f.page.activeElement = () => {
        if (t0.v < 0) t0.v = pace.t();
        return seq[Math.min(seq.length - 1, Math.floor((pace.t() - t0.v) / 100))];
      };
      f.page.blurSearch = () => { blurs++; };
      const before = pace.t();
      expect(await prepareChatList(f.page, pace)).toMatchObject({ panelsClosed: o.panels ? 1 : 0 });
      expect(blurs).toBe(1);
      // Esperou o foco parar 300 ms depois da última mudança (aos 200 ms), sem passar de 1 s.
      expect(pace.t() - before).toBeGreaterThanOrEqual(500);
      // Um foco que nunca para: no máximo LIST_PREP.focusSettleMaxMs.
      const g = fakePage(o);
      const pace2 = fakePace();
      let n = 0;
      g.page.activeElement = () => ++n;
      await prepareChatList(g.page, pace2);
      expect(pace2.t()).toBeLessThanOrEqual(LIST_PREP.focusSettleMaxMs + 3_000);
    }
    // Nada a fazer: não espera nem mexe no foco.
    const h = fakePage();
    let calls = 0;
    h.page.activeElement = () => ++calls;
    h.page.blurSearch = () => { calls += 100; };
    const pace3 = fakePace();
    await prepareChatList(h.page, pace3);
    expect(calls).toBe(0);
    expect(pace3.t()).toBe(0);
  });

  it('aba em segundo plano: TAB_HIDDEN sem fechar o painel nem apagar a pesquisa', async () => {
    for (const o of [{ panels: [{ back: true }] }, { text: 'abc' }]) {
      const f = fakePage({ ...o, hidden: true });
      expect(await prepareChatList(f.page, fakePace())).toMatchObject({ ok: false, error: { code: 'TAB_HIDDEN' } });
      expect(f.log).toEqual([]);
    }
  });

  it('pior caso dentro do previsto (~7,1 s): dois painéis que demoram, o apagar e a lista que não volta', async () => {
    const pace = fakePace();
    const f = fakePage({ panels: [{ back: true }, { back: true, sticky: true }], text: 'abc', listNeverBack: true });
    await prepareChatList(f.page, pace);
    expect(pace.t()).toBeLessThanOrEqual(LIST_PREP.panelCloseWaitMs + 600);
    const pace2 = fakePace();
    const f2 = fakePage({ panels: [{ back: true }, { back: true }], text: 'abc', listNeverBack: true });
    await prepareChatList(f2.page, pace2);
    expect(pace2.t()).toBeLessThanOrEqual(2 * (520 + 140 + LIST_PREP.panelCloseWaitMs) + 800 + 2 * LIST_PREP.listWaitMs);
  });
});

describe('a página de verdade (fixtures)', () => {
  it('a pesquisa da lista nunca é a do painel "Nova conversa", também sem role=textbox (a forma da sonda ao vivo) e com o painel antes no DOM', () => {
    document.body.innerHTML = newChatPageHtml({ drawer: drawerHtml({ query: 'texto no painel' }) });
    const list = document.querySelector('#side input') as HTMLInputElement;
    list.value = 'texto na lista';
    expect(readSearchText(document)).toBe('texto na lista');
    list.removeAttribute('role');
    expect(readSearchText(document)).toBe('texto na lista');
    list.closest('[data-testid="chat-list-search-container"]')!.removeAttribute('data-testid');
    expect(readSearchText(document)).toBe('texto na lista');
    // Sem a pesquisa da lista: null (nunca a do painel).
    list.remove();
    expect(readSearchText(document)).toBeNull();
  });

  it('readLeftPanel: nada aberto, o "Nova conversa" e outro painel do drawer-left com o voltar; nunca um voltar da lista', () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    expect(readLeftPanel(document)).toBeNull();
    // Um voltar dentro da lista (a seta da pesquisa) nunca conta.
    document.querySelector('[data-testid="chat-list-search-container"]')!.insertAdjacentHTML('beforeend', '<button aria-label="Voltar"></button>');
    expect(readLeftPanel(document)).toBeNull();
    // A coluna vazia não é painel.
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', '<div data-testid="drawer-left"><span></span></div>');
    expect(readLeftPanel(document)).toBeNull();
    // Outro painel (inventado) com o voltar no cabeçalho.
    document.querySelector('[data-testid="drawer-left"]')!.innerHTML = '<div><header><div role="button" aria-label="Voltar"></div><h2>Painel Inventado</h2></header></div>';
    expect(readLeftPanel(document)?.back?.getAttribute('aria-label')).toBe('Voltar');
    document.querySelector('[data-testid="drawer-left"]')!.remove();
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', drawerHtml({ query: 'x' }));
    const back = readLeftPanel(document)?.back;
    expect(back?.closest('[data-testid="new-chat-drawer"] header')).not.toBeNull();
    // O "Nova conversa" sem o voltar: painel aberto sem botão (falha fechada na preparação).
    back!.remove();
    expect(readLeftPanel(document)).toEqual({ back: null });
  });

  it('domListPrepPage: fecha o "Nova conversa" pelo Voltar e apaga a pesquisa da lista, sem tocar a pesquisa do painel nem a caixa de texto', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', drawerHtml({ query: 'texto no painel' }));
    const drawerInput = document.querySelector('[data-testid="new-chat-drawer"] input') as HTMLInputElement;
    const list = document.querySelector('#side input') as HTMLInputElement;
    list.value = 'texto na lista';
    const composer = document.querySelector('[data-testid="conversation-compose-box-input"]')!;
    const before = composer.innerHTML;
    const touched: string[] = [];
    for (const t of ['focus', 'click']) {
      composer.addEventListener(t, () => touched.push('composer:' + t));
      drawerInput.addEventListener(t, () => touched.push('drawerInput:' + t));
    }
    const onBack = (e: Event): void => {
      if ((e.target as Element).closest('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')) document.querySelector('[data-testid="drawer-left"]')?.remove();
    };
    document.addEventListener('click', onBack);
    const r = await prepareChatList(domListPrepPage(document, fakeEditor(document)), fakePace());
    expect(r).toEqual({ panelsClosed: 1, searchCleared: true });
    expect(document.querySelector('[data-testid="new-chat-drawer"]')).toBeNull();
    expect(list.value).toBe('');
    expect(drawerInput.value).toBe('texto no painel');
    expect(touched).toEqual([]);
    expect(composer.innerHTML).toBe(before);
    document.removeEventListener('click', onBack);
  });

  it('sessão 4.5: o WhatsApp devolve o foco à pesquisa da lista logo depois de o painel fechar: a preparação tira o foco dela', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', drawerHtml({ query: 'x' }));
    const list = document.querySelector('#side input') as HTMLInputElement;
    const onBack = (e: Event): void => {
      if (!(e.target as Element).closest('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')) return;
      document.querySelector('[data-testid="drawer-left"]')?.remove();
    };
    document.addEventListener('click', onBack);
    const pace = fakePace();
    // 200 ms depois do fechamento, o foco vai para a pesquisa da lista.
    let closedAt = -1;
    const orig = pace.sleep;
    pace.sleep = async (ms) => {
      await orig(ms);
      if (closedAt < 0 && document.querySelector('[data-testid="drawer-left"]') === null) closedAt = pace.t();
      if (closedAt >= 0 && pace.t() - closedAt >= 200 && pace.t() - closedAt < 300) {
        list.focus();
        stolen = true;
      }
    };
    let stolen = false;
    const r = await prepareChatList(domListPrepPage(document, fakeEditor(document)), pace);
    document.removeEventListener('click', onBack);
    expect(r).toEqual({ panelsClosed: 1, searchCleared: false });
    // A preparação esperou o foco assentar (ele foi para a pesquisa no meio da espera) e o tirou de lá.
    expect(stolen).toBe(true);
    expect(document.activeElement).not.toBe(list);
  });

  it('preparedPage: a página do método (a lista, o scroller) só é montada DEPOIS da preparação; sem ela, CHAT_LIST_NOT_FOUND', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    document.querySelector('#app')!.insertAdjacentHTML('beforeend', drawerHtml({ query: 'x' }));
    // Ao fechar o painel, o WhatsApp troca o nó que rola a lista.
    document.addEventListener('click', (e) => {
      if (!(e.target as Element).closest('[data-testid="new-chat-drawer"] button[aria-label="Voltar"]')) return;
      document.querySelector('[data-testid="drawer-left"]')?.remove();
      const pane = document.querySelector('#pane-side')!;
      pane.replaceWith(pane.cloneNode(true));
    }, { once: true });
    let drawerAtBuild: boolean | null = null;
    const r = await preparedPage(document, fakePace(), fakeEditor(document), () => {
      drawerAtBuild = document.querySelector('[data-testid="new-chat-drawer"]') !== null;
      return domChatListView(document);
    }, 'sem lista');
    if ('ok' in r) throw new Error(r.error.code);
    expect(drawerAtBuild).toBe(false);
    // O scroller guardado é o nó novo, na página.
    r.page.setTop(40);
    expect((document.querySelector('#pane-side') as HTMLElement).scrollTop).toBe(40);
    expect(await preparedPage(document, fakePace(), undefined, () => null, 'sem lista'))
      .toEqual({ ok: false, error: { code: 'CHAT_LIST_NOT_FOUND', message: 'sem lista' } });
  });

  it('gridState: as linhas da lista (data-chatlist-index) são "list"; um resultado sem ele, "results"; vazio com aria-rowcount 0, "empty"', () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const page = domListPrepPage(document);
    expect(page.gridState()).toBe('list');
    expect(page.box).toBeNull();
    const grid = document.querySelector('[data-testid="chat-list"] [role="grid"]')!;
    grid.querySelector('[data-chatlist-index]')!.removeAttribute('data-chatlist-index');
    expect(page.gridState()).toBe('results');
    grid.innerHTML = '';
    expect(page.gridState()).toBe('results');
    grid.setAttribute('aria-rowcount', '0');
    expect(page.gridState()).toBe('empty');
  });
});
