// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { CLICK_PACE } from '../src/openchat';
import { OPEN_SELF_CHAT_DEADLINE_MS, answerOpenSelfChat, domSelfChatPage, openSelfChat, selfKey } from '../src/selfchat';
import type { SelfChatPage } from '../src/selfchat';
import { chatRow } from './fixtures/whatsapp-2026-12';

// Nomes inventados.
const SELF = 'Fulana Teste';

function fakePace(seed = 3) {
  let now = 0;
  let s = seed;
  const pace: Pace = {
    sleep: async (ms) => { now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return pace;
}

type El = 'button' | 'entry' | 'back';

/** Página falsa: o botão abre o painel (que mostra a linha depois de panelDelay ms), a linha abre a conversa. */
function fakePage(o: {
  button?: boolean | 'disabled'; entryName?: string | null; panelDelay?: number; never?: boolean; unread?: boolean | null;
  failOpen?: boolean; renamedBeforeClick?: string; back?: boolean; hidden?: boolean; header?: string;
} = {}, pace: Pace) {
  const clicks: El[] = [];
  let panelOpenedAt: number | null = null;
  let header: string | null = null;
  let reads = 0;
  const page: SelfChatPage<El> = {
    headerTitle: () => header,
    isHidden: () => o.hidden ?? false,
    newChatButton: () => (o.button === false ? null : { el: 'button' as const, disabled: o.button === 'disabled' }),
    selfEntry() {
      if (panelOpenedAt === null || o.never || pace.now() - panelOpenedAt < (o.panelDelay ?? 0)) return null;
      reads++;
      const name = reads > 1 && o.renamedBeforeClick !== undefined ? o.renamedBeforeClick : o.entryName === undefined ? SELF : o.entryName;
      return { el: 'entry', name };
    },
    backButton: () => (o.back === false || panelOpenedAt === null ? null : 'back'),
    listedUnread: () => (o.unread === undefined ? null : o.unread),
    async click(el) {
      clicks.push(el);
      if (el === 'button') panelOpenedAt = pace.now();
      if (el === 'back') panelOpenedAt = null;
      if (el === 'entry') {
        panelOpenedAt = null;
        if (!o.failOpen) header = o.header ?? SELF + ' (você)';
      }
    },
    async waitOpen(matches, timeoutMs, p) {
      if (header !== null && matches(header)) return header;
      await p.sleep(timeoutMs);
      return null;
    },
  };
  return { page, clicks };
}

describe('selfKey', () => {
  it('tira o "(você)" / "(you)", acentos e maiúsculas', () => {
    expect(selfKey('Fulana Teste (você)')).toBe('fulana teste');
    expect(selfKey('Fulana Teste (You)')).toBe('fulana teste');
    expect(selfKey('Fulána Teste')).toBe('fulana teste');
    expect(selfKey('(você)')).toBe('');
  });
});

describe('openSelfChat', () => {
  it('dois cliques (botão, linha) e devolve o título do cabeçalho', async () => {
    const pace = fakePace();
    const f = fakePage({ panelDelay: 400 }, pace);
    expect(await openSelfChat(f.page, pace)).toEqual({ name: SELF + ' (você)', opened: true });
    expect(f.clicks).toEqual(['button', 'entry']);
  });

  it('cabeçalho igual ao nome da linha (sem o rótulo) também vale', async () => {
    const pace = fakePace();
    const f = fakePage({ header: SELF }, pace);
    expect(await openSelfChat(f.page, pace)).toEqual({ name: SELF, opened: true });
  });

  it('sem o botão "Nova conversa": SELF_CHAT_NOT_FOUND sem clicar em nada', async () => {
    const pace = fakePace();
    const f = fakePage({ button: false }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'SELF_CHAT_NOT_FOUND' } });
    expect(f.clicks).toEqual([]);
  });

  it('botão desabilitado (o WhatsApp às vezes desabilita): SELF_CHAT_NOT_FOUND sem clicar', async () => {
    const pace = fakePace();
    const f = fakePage({ button: 'disabled' }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'SELF_CHAT_NOT_FOUND', message: expect.stringContaining('desabilitado') } });
    expect(f.clicks).toEqual([]);
  });

  it('o painel não mostra a linha: fecha o painel (voltar) e não abre nada, dentro do prazo', async () => {
    const pace = fakePace();
    const f = fakePage({ never: true }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'SELF_CHAT_NOT_FOUND' } });
    expect(f.clicks).toEqual(['button', 'back']);
    expect(pace.now()).toBeLessThan(OPEN_SELF_CHAT_DEADLINE_MS);
  });

  it('linha sem nome: fecha o painel sem clicar nela', async () => {
    for (const entryName of [null, '(você)']) {
      const pace = fakePace();
      const f = fakePage({ entryName }, pace);
      expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'SELF_CHAT_NOT_FOUND' } });
      expect(f.clicks).toEqual(['button', 'back']);
    }
  });

  it('com não lidas na lista: CHAT_UNREAD, fecha o painel e nunca clica na linha', async () => {
    const pace = fakePace();
    const f = fakePage({ unread: true }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.clicks).toEqual(['button', 'back']);
  });

  it('montada na lista sem não lidas: abre', async () => {
    const pace = fakePace();
    const f = fakePage({ unread: false }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ opened: true });
  });

  it('a linha mudou antes do clique: CHAT_OPEN_FAILED sem clicar nela', async () => {
    const pace = fakePace();
    const f = fakePage({ renamedBeforeClick: 'Beltrano' }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.clicks).toEqual(['button', 'back']);
  });

  it('a conversa não carrega: CHAT_OPEN_FAILED, dentro do prazo', async () => {
    const pace = fakePace();
    const f = fakePage({ failOpen: true }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.clicks).toEqual(['button', 'entry']);
    expect(pace.now()).toBeLessThanOrEqual(OPEN_SELF_CHAT_DEADLINE_MS);
  });

  it('cabeçalho de outra conversa depois do clique: CHAT_OPEN_FAILED', async () => {
    const pace = fakePace();
    const f = fakePage({ header: 'Beltrano' }, pace);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
  });

  it('não lidas aparecem durante a pausa antes do clique: CHAT_UNREAD sem clicar na linha', async () => {
    const pace = fakePace();
    const f = fakePage({}, pace);
    let calls = 0;
    f.page.listedUnread = () => (++calls > 1 ? true : null);
    expect(await openSelfChat(f.page, pace)).toMatchObject({ ok: false, error: { code: 'CHAT_UNREAD' } });
    expect(f.clicks).toEqual(['button', 'back']);
  });

  it('timers lentos (aba escondida): sem tempo antes do clique na linha, não clica nela', async () => {
    const pace = fakePace();
    // Cada pausa de olhar leva 11 s (timers esticados): depois da segunda, não sobra tempo para a conversa carregar.
    const slow: Pace = { ...pace, sleep: async (ms) => pace.sleep(ms >= CLICK_PACE.hoverMs[0] ? 11_000 : ms) };
    const f = fakePage({}, pace);
    expect(await openSelfChat(f.page, slow)).toMatchObject({ ok: false, error: { code: 'CHAT_OPEN_FAILED' } });
    expect(f.clicks).toEqual(['button', 'back']);
  });

  it('aba escondida: sem pausas de olhar, marca tabHidden', async () => {
    const pace = fakePace();
    const f = fakePage({ hidden: true }, pace);
    expect(await openSelfChat(f.page, pace)).toEqual({ name: SELF + ' (você)', opened: true, tabHidden: true });
  });
});

// Painel "Nova conversa" como a sonda de 2026-12-18 mostrou (estrutura; nomes inventados).
const panel = (o: { youLabel?: boolean; name?: string } = {}) => `
  <div data-testid="drawer-left"><div><div data-testid="new-chat-drawer">
    <header><button aria-label="Voltar"><span></span></button><div data-testid="drawer-title-body"><h2>Nova conversa</h2></div></header>
    <div role="button" data-testid="new-chat-drawer-new-group-cell" aria-label="Novo grupo"><span>Novo grupo</span></div>
    <div data-testid="contact-list-key"><div><div>
      <div role="listitem" data-testid="list-item-0"><div role="button"><div data-testid="message-yourself-row">
        <div><img alt=""></div>
        <div><div role="gridcell"><div data-testid="cell-frame-title"><div><span><div><div>
          <span title="${o.name ?? SELF}">${o.name ?? SELF}</span>${o.youLabel === false ? '' : '<span data-testid="you-label">(você)</span>'}
        </div></div></span></div></div></div>
        <div data-testid="cell-frame-secondary"><span>Mensagem para você</span></div></div>
      </div></div></div>
      <div role="listitem" data-testid="list-item-1"><div data-testid="section-header"><span>#</span></div></div>
      <div role="listitem" data-testid="list-item-2"><div role="button"><div data-testid="cell-frame-title"><span title="Beltrano">Beltrano</span></div></div></div>
    </div></div></div>
  </div></div></div>`;

const side = (rows: string) => `<div id="pane-side"><div data-testid="chat-list"><div role="grid" aria-rowcount="2">${rows}</div></div></div>`;

describe('domSelfChatPage', () => {
  it('o botão só vale no cabeçalho da lista; desabilitado é marcado', () => {
    document.body.innerHTML = '<div id="app"><button aria-label="Nova conversa"></button></div>';
    expect(domSelfChatPage(document).newChatButton()).toBeNull();
    document.body.innerHTML = '<div id="app"><div data-testid="chatlist-header"><header><button aria-label="Nova conversa" aria-disabled="true" disabled></button></header></div></div>';
    expect(domSelfChatPage(document).newChatButton()?.disabled).toBe(true);
  });

  it('acha o botão, a linha da própria pessoa (com o rótulo) e o nome, e o voltar do painel', () => {
    document.body.innerHTML = '<div id="app"><div data-testid="chatlist-header"><header><button aria-label="Nova conversa"></button></header></div>' + panel() + '</div>';
    const page = domSelfChatPage(document);
    expect(page.newChatButton()?.el.getAttribute('aria-label')).toBe('Nova conversa');
    expect(page.newChatButton()?.disabled).toBe(false);
    const entry = page.selfEntry();
    expect(entry?.name).toBe(SELF);
    expect(entry?.el.getAttribute('data-testid')).toBe('message-yourself-row');
    expect(page.backButton()?.getAttribute('aria-label')).toBe('Voltar');
  });

  it('sem o painel aberto, ou sem o rótulo "(você)", não há linha nem voltar', () => {
    document.body.innerHTML = '<div id="app"><div data-testid="chatlist-header"><header><button aria-label="Nova conversa"></button></header></div><button aria-label="Voltar"></button></div>';
    const page = domSelfChatPage(document);
    expect(page.selfEntry()).toBeNull();
    expect(page.backButton()).toBeNull();
    document.body.innerHTML = '<div id="app">' + panel({ youLabel: false }) + '</div>';
    expect(domSelfChatPage(document).selfEntry()).toBeNull();
  });

  it('listedUnread: só responde pela linha montada da lista com o mesmo nome', () => {
    document.body.innerHTML = '<div id="app">' + side(
      chatRow({ index: 0, title: SELF + ' (você)', time: '10:00', preview: 'oi', unreadLabel: '2 mensagens não lidas', unreadText: '2' }) +
      chatRow({ index: 1, title: 'Beltrano', time: '09:00', preview: 'tchau' }),
    ) + '</div>';
    const page = domSelfChatPage(document);
    expect(page.listedUnread(SELF)).toBe(true);
    expect(page.listedUnread('Beltrano')).toBe(false);
    expect(page.listedUnread('Ciclana')).toBeNull();
  });

  it('answerOpenSelfChat: parâmetros extras são BAD_REQUEST sem clicar', async () => {
    document.body.innerHTML = '<div id="app"><div data-testid="chatlist-header"><header><button aria-label="Nova conversa"></button></header></div></div>';
    let clicked = 0;
    document.querySelector('button')!.addEventListener('click', () => clicked++);
    expect(await answerOpenSelfChat(document, { name: 'x' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(clicked).toBe(0);
  });
});
