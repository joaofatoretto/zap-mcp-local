// @vitest-environment jsdom
import { REACTION_EMOJIS, reactionText } from '@zap/shared';
import type { ReactContentParams } from '@zap/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { readMountedMessages } from '../src/messages';
import { answerReact } from '../src/react';
import { COMPOSER_SELECTORS, queryFirst } from '../src/selectors';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

// A barra e o botão como na sonda de 2026-12-23; dados inventados.
const CHAT = 'Ana Exemplo';
let log: string[];
let mine: string | null;
let o: { noButton?: boolean; noBar?: boolean; emojis?: string[]; sticky?: boolean; ignores?: boolean };
const messages = () => readMountedMessages(document.querySelector('#main')!).filter((m) => m.mounted && m.text);
const row = (id: string) => document.querySelector('[data-id="' + id + '"]')!;
const bar = () => document.querySelector('[data-fake-bar]');

function openBar(id: string): void {
  const buttons = (o.emojis ?? [...REACTION_EMOJIS]).map((e) => `<button type="button" aria-pressed="${e === mine}"><span><img alt="${e}"></span></button>`).join('');
  document.body.insertAdjacentHTML('beforeend',
    `<div data-fake-bar><div role="dialog"><div role="menu" tabindex="-1">${buttons}<span><button type="button" aria-label="Reagir à mensagem"></button></span></div></div></div>`);
  const b = bar()!;
  b.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') { log.push('escape'); if (!o.sticky) b.remove(); } });
  b.addEventListener('click', (e) => {
    const emoji = (e.target as Element).closest('button')?.querySelector('img')?.getAttribute('alt') ?? 'mais';
    log.push('emoji:' + emoji);
    b.remove();
    if (!o.ignores && emoji === mine) row(id).querySelector('[data-testid="reaction-bubble"]')?.remove();
    else if (!o.ignores) row(id).querySelector('[data-testid="msg-container"]')!.insertAdjacentHTML('beforeend', `<div data-testid="reaction-bubble" role="button"><img alt="${emoji}"></div>`);
  });
}

/** Relógio falso; onSleep mexe na página no meio. */
function pace(onSleep?: (n: number) => void): Pace {
  let now = 0;
  let n = 0;
  return { now: () => now, random: () => 0.5, sleep: async (ms) => { now += ms; onSleep?.(++n); } };
}
const params = (over: Partial<ReactContentParams> = {}): ReactContentParams => {
  const m = messages().at(-1)!;
  return { chat: CHAT, id: m.id, emoji: '❤️', target: { fromMe: m.dir === 'out', text: m.text!.slice(0, 200), ...(m.media ? { media: m.media.kind } : {}) }, ...over };
};
const run = (p = params(), k = pace()) => answerReact(document, p, k);
const box = () => queryFirst(document, COMPOSER_SELECTORS.input)!;

beforeEach(() => {
  document.body.innerHTML = WHATSAPP_APP_HTML;
  document.querySelector('[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]')?.remove();
  log = [];
  mine = null;
  o = {};
  for (const m of messages()) {
    const bubble = row(m.id).querySelector('[data-testid="msg-container"]')!;
    bubble.addEventListener('mouseover', () => {
      if (o.noButton || bubble.querySelector('[data-testid="reaction-entry-point"]')) return;
      bubble.insertAdjacentHTML('beforeend', '<div role="button" data-testid="reaction-entry-point" aria-label="Reagir"></div>');
      bubble.lastElementChild!.addEventListener('click', () => { log.push('reagir'); if (!o.noBar) openBar(m.id); });
    });
  }
});

describe('reação aprovada', () => {
  it('abre a barra, clica só no emoji aprovado e vê a reação no balão; a caixa de texto não muda', async () => {
    const before = box().innerHTML;
    const p = params();
    expect(await run(p)).toMatchObject({ chat: CHAT, sent: true, verified: true });
    expect(log).toEqual(['reagir', 'emoji:❤️']);
    expect(box().innerHTML).toBe(before);
    expect(messages().find((m) => m.id === p.id)!.reactions).toEqual(['❤️']);
  });

  it('o coração sem o seletor de variação na barra é o mesmo emoji', async () => {
    o.emojis = ['👍', '❤'];
    expect(await run()).toMatchObject({ sent: true });
    expect(log.at(-1)).toBe('emoji:❤');
  });

  it('o usuário já reagiu: com o mesmo emoji, nada é clicado e já está feita; com outro, recusa sem trocar', async () => {
    mine = '❤️';
    expect(await run()).toMatchObject({ sent: true, verified: true });
    mine = '😂';
    expect(await run()).toMatchObject({ ok: false, error: { code: 'REACTION_EXISTS' } });
    expect(log).toEqual(['reagir', 'escape', 'reagir', 'escape']);
    expect(bar()).toBeNull();
  });

  it('tirar: só a reação do usuário com o emoji aprovado; sem nenhuma, já está feito; com outra, recusa', async () => {
    const p = params();
    const off = { ...p, target: { ...p.target, remove: true as const } };
    expect(await run(off)).toMatchObject({ sent: true, verified: true });
    expect(log).toEqual(['reagir', 'escape']);
    await run(p);
    mine = '❤️';
    log = [];
    expect(await run(off)).toMatchObject({ sent: true, verified: true });
    expect(log).toEqual(['reagir', 'emoji:❤️']);
    expect(messages().find((m) => m.id === p.id)!.reactions).toBeUndefined();
    mine = '😂';
    log = [];
    expect(await run(off)).toMatchObject({ ok: false, error: { code: 'REACTION_EXISTS' } });
    expect(log).toEqual(['reagir', 'escape']);
  });

  it('tirar, com outras pessoas no mesmo emoji: confere pela contagem; clique ignorado, ou só uma reação nova de alguém, não confere', async () => {
    const p = params();
    const off = { ...p, target: { ...p.target, remove: true as const } };
    mine = '❤️';
    const bubble = (n: string) => {
      row(p.id).querySelector('[data-testid="reaction-bubble"]')?.remove();
      row(p.id).querySelector('[data-testid="msg-container"]')!.insertAdjacentHTML('beforeend', '<button data-testid="reaction-bubble"><img alt="❤️"><span>' + n + '</span></button>');
    };
    o.ignores = true;
    const after = (n: string) => pace(() => { if (log.at(-1) === 'emoji:❤️') bubble(n); });
    for (const [n, verified] of [['2', true], ['4', false], ['3', false]] as const) {
      bubble('3');
      log = [];
      expect(await run(off, after(n)), n).toMatchObject({ sent: true, verified });
    }
    bubble('3');
    log = [];
    expect(await run(off, pace(() => { if (log.at(-1) === 'emoji:❤️') row(p.id)?.remove(); }))).toMatchObject({ sent: true, verified: false });
  });

  it('tirar um emoji que a barra não mostra: não diz que já está feito', async () => {
    o.emojis = ['👍', '😂'];
    const p = params();
    expect(await run({ ...p, target: { ...p.target, remove: true } })).toMatchObject({ ok: false, error: { code: 'REACTION_FAILED' } });
    expect(log).toEqual(['reagir', 'escape']);
  });

  it.each<[string, () => void, string]>([
    ['a mensagem mudou de texto', () => {}, 'REACTION_FAILED'],
    ['sem o botão', () => { o.noButton = true; }, 'REACTION_FAILED'],
    ['a barra não abre', () => { o.noBar = true; }, 'REACTION_FAILED'],
    ['a barra não tem o emoji', () => { o.emojis = ['👍', '😂']; }, 'REACTION_FAILED'],
  ])('%s: nenhum emoji clicado', async (name, set, code) => {
    set();
    const p = params();
    const r = await run(name.startsWith('a mensagem') ? { ...p, target: { ...p.target, text: 'outro texto' } } : p);
    expect(r).toMatchObject({ ok: false, error: { code } });
    expect(log.some((l) => l.startsWith('emoji'))).toBe(false);
    expect(bar()).toBeNull();
    expect(JSON.stringify(r)).not.toContain(p.target.text);
  });

  it('um texto que ganhou algo no fim (editado) não é mais o do cartão; um longo confere pelo começo', async () => {
    const p = params();
    const el = [...row(p.id).querySelectorAll('[data-testid="selectable-text"] *')].find((e) => e.children.length === 0 && e.textContent!.trim() !== '') ?? row(p.id).querySelector('[data-testid="selectable-text"]')!;
    el.append(' Não, cancelado');
    expect(await run(p)).toMatchObject({ ok: false, error: { code: 'REACTION_FAILED' } });
    el.append(' x'.repeat(200));
    expect(await run({ ...params(), target: { ...p.target, text: reactionText(messages().find((m) => m.id === p.id)!.text) } })).toMatchObject({ sent: true });
  });

  it('outra conversa, mensagem fora da tela, não lidas abaixo, direção trocada: nada é tocado', async () => {
    const p = params();
    expect(await run({ ...p, chat: 'Bruno Teste' })).toMatchObject({ error: { code: 'CHAT_MISMATCH' } });
    expect(await run({ ...p, id: 'AAAABBBBCCCCDDDD' })).toMatchObject({ error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(await run({ ...p, target: { ...p.target, fromMe: !p.target.fromMe } })).toMatchObject({ error: { code: 'REACTION_FAILED' } });
    expect(await run({ ...p, emoji: '🎉' as never })).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(log).toEqual([]);
  });

  it('a conversa troca ou o texto muda com a barra aberta: fecha a barra sem clicar no emoji', async () => {
    const title = () => document.querySelector('[data-testid="conversation-info-header-chat-title"]')!;
    const p = params();
    const r = await run(p, pace(() => { if (bar()) { title().textContent = 'Bruno Teste'; title().setAttribute('title', 'Bruno Teste'); } }));
    expect(r).toMatchObject({ ok: false, error: { code: 'CHAT_MISMATCH' } });
    expect(log).toEqual(['reagir', 'escape']);
  });

  it('clicado e a reação não aparece: feito, mas não conferido (a fila para e o usuário confere); nunca um segundo clique nem Escape', async () => {
    o.ignores = true;
    expect(await run()).toMatchObject({ sent: true, verified: false });
    expect(log).toEqual(['reagir', 'emoji:❤️']);
  });
});
