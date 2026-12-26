// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { AUTO_MODE_DEFAULT_MS } from '@zap/shared';
import { AUTO_LEVELS_KEY, createAutoControl } from '../src/autosend';
import type { AutoLevel, AutoState, LevelEntry } from '../src/autosend';
import type { HoldReason } from '../src/autopilot';
import { AUTO_DAMAGED, AUTO_DATA_NOTE, AUTO_NOT_LIVE, AUTO_STOPPED_NOTE, autoLine, formatLeft, heldWhy } from '../src/autoview';
import { createDraftQueue } from '../src/drafts';
import type { DraftEntry } from '../src/drafts';
import { PANEL_AUTO_ON, PANEL_SET_LEVEL, handlePanelMessage } from '../src/panelapi';
import type { AutoOut, PanelDeps } from '../src/panelapi';
import { SEND_CLICK_LOCK_MS, createPanel } from '../src/panelview';
import { AUTO_BACK_MESSAGE, createSendQueue } from '../src/sends';
import type { SendEntry } from '../src/sends';
import autoViewSource from '../src/autoview.ts?raw';

// Dados inventados. O painel de verdade com o handlePanelMessage e o controle de verdade; só o storage e o relógio são de mentira.
const NOW = new Date(2026, 2, 12, 15, 30).getTime();
const HOUR = 60 * 60_000;
const flush = () => new Promise((r) => setTimeout(r, 0));
const level = (name: string, l: AutoLevel, kind: LevelEntry['kind'] = 'chat'): LevelEntry => ({ kind, name, level: l, at: NOW });

async function mount(o: { drafts?: Partial<DraftEntry>[]; levels?: LevelEntry[] | unknown; live?: boolean } = {}) {
  let clock = NOW;
  const now = () => clock;
  const memory = () => {
    const data = new Map<string, unknown>();
    return { data, get: async (k: string) => data.get(k), set: async (i: Record<string, unknown>) => void Object.entries(i).forEach(([k, v]) => data.set(k, v)), remove: async (k: string) => void data.delete(k) };
  };
  const local = memory();
  if (o.levels !== undefined) local.data.set(AUTO_LEVELS_KEY, Array.isArray(o.levels) ? { v: 1, chats: o.levels } : o.levels);
  const drafts = (o.drafts ?? [{}]).map((d, i) => ({ id: 'd' + (i + 1), chat: 'Fulana Teste', text: 'Oi!', status: 'pending', createdAt: NOW, updatedAt: NOW, ...d }));
  const queue = createDraftQueue({ store: { load: async () => ({ drafts }), save: () => {} }, now, sendNumbers: async () => [] });
  const deps: PanelDeps = {
    queue, sends: createSendQueue({ store: { load: async () => ({}), save: () => {} }, countStore: { load: async () => undefined, save: () => {} }, drafts: queue, now }),
    getConn: () => ({ state: 'connected', attempt: 0, since: NOW }), accept: async () => ({ ok: true }), auto: createAutoControl({ local, session: memory(), now }),
  };
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const sent: { type: string; [k: string]: unknown }[] = [];
  const panel = createPanel(document, root, {
    send: async (m) => {
      sent.push(m as { type: string });
      return handlePanelMessage(m, deps);
    },
    openOptions: () => {}, now, autoLive: o.live ?? true,
  });
  await panel.refresh();
  const advance = (ms: number) => void (clock += ms);
  advance(SEND_CLICK_LOCK_MS);
  const button = (label: string, within: ParentNode = root) => [...within.querySelectorAll('button')].find((b) => b.textContent === label);
  return {
    root, panel, sent, deps, advance, button,
    /** Um clique, com a trava de cliques já passada. */
    async click(label: string, within?: ParentNode) {
      const b = button(label, within);
      if (!b) throw new Error('sem o botão ' + label);
      advance(SEND_CLICK_LOCK_MS);
      b.focus();
      b.click();
      await flush();
    },
    async choose(label: string) {
      const line = [...root.querySelectorAll('.level-choice')].find((l) => l.querySelector('.level-label')!.textContent === label)!;
      (line.querySelector('input') as HTMLInputElement).click();
    },
    bar: () => root.querySelector('.auto-bar')!.textContent!,
    why: (i = 0) => root.querySelectorAll('.auto-why')[i]!.textContent!,
    state: () => deps.auto!.state(),
  };
}

describe('painel: a linha do cartão', () => {
  it('diz se precisa do clique e por quê, em cada nível', async () => {
    const m = await mount({
      drafts: [{ chat: 'Sem Nível' }, { chat: 'Permitida Teste' }, { chat: 'Confiança Teste' }, { chat: 'Pedir Teste' }, { chat: 'Dupla Teste', index: 1 }, { chat: 'Nova Teste', newChat: true }, { chat: 'pedir teste' }],
      levels: [level('Permitida Teste', 'allow'), level('Confiança Teste', 'trust'), level('Pedir Teste', 'ask'), level('Dupla Teste', 'allow')],
    });
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => m.why(i))).toEqual([
      'Pede o clique: esta conversa não tem nível.', 'Pede o clique: já esperava quando você liberou a conversa. As próximas saem sem clique.', 'Pede o clique: está em Confiança, mas o auto mode está desligado.',
      'Pede o clique: você escolheu Sempre pedir.', 'Pede o clique: há mais de uma conversa com este nome.', 'Pede o clique: conversa nova sempre pede.',
      'Pede o clique: uma conversa com quase o mesmo nome, ou o mesmo número, está em Sempre pedir.',
    ]);
    await m.click('Ligar…');
    await m.click('Ligar por 1 hora');
    expect(m.why(2)).toBe('Pede o clique: já esperava quando você liberou a conversa. As próximas saem sem clique.');
    // Acabou o tempo: o relógio de cada segundo já muda o cartão e a faixa.
    m.advance(HOUR);
    m.panel.clock();
    expect(m.why(2)).toBe('Pede o clique: está em Confiança, mas o auto mode terminou às ' + new Date(NOW + HOUR + 0).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + '.');
    expect(m.bar()).toContain('Auto mode terminou às');
    await m.click('Parar tudo');
    expect(m.why(1)).toBe('Pede o clique: está tudo parado.');
    expect(m.root.querySelectorAll('.auto-line')[1]!.querySelector('.level-tag')!.textContent).toBe('Sempre permitir');
  });

  it('enquanto o envio automático não envia, nenhum texto diz que algo sai sem clique', async () => {
    const m = await mount({ levels: [level('Fulana Teste', 'allow')], live: false });
    expect(m.why()).toBe('Pede o clique por enquanto: está em Sempre permitir. O envio automático ainda está em preparação.');
    expect(m.bar()).toContain(AUTO_NOT_LIVE);
    for (const open of ['Ligar…', 'Níveis (1)', 'Mudar nível']) {
      await m.click(open);
      expect(m.root.textContent, open).not.toMatch(/(?<!Nunca |Nada )\bsa(i|em) sem/i);
    }
    await m.click('Parar tudo');
    await m.click('Liberar…');
    expect(m.root.textContent).not.toMatch(/(?<!Nunca |Nada )\bsa(i|em) sem/i);
  });

  it('todas as razões têm texto', () => {
    const s: AutoState = { levels: [] };
    for (const reason of ['ask', 'ask_similar', 'stopped', 'new_number', 'new_chat', 'twin', 'unreadable', 'none', 'trust_off', 'trust_ended'] as const) {
      expect(autoLine({ click: true, reason }, s, true)).toMatchObject({ label: 'Pede o clique', why: expect.stringMatching(/\.$/) });
    }
  });
});

describe('painel: ligar, desligar e parar', () => {
  it('ligar são dois passos, com 1 hora escolhida; desligar é um clique; o tempo que falta aparece', async () => {
    const m = await mount();
    expect(m.bar()).toContain('Auto mode desligado');
    await m.click('Ligar…');
    expect(m.sent.some((s) => s.type === PANEL_AUTO_ON)).toBe(false);
    const select = m.root.querySelector('select')!;
    expect(select.value).toBe(String(AUTO_MODE_DEFAULT_MS));
    expect(document.activeElement).toBe(select);
    select.value = String(2 * HOUR);
    select.dispatchEvent(new Event('change'));
    await m.click('Ligar por 2 horas');
    expect(m.bar()).toContain('Auto mode ligado');
    expect(m.bar()).toContain('faltam 2 h');
    expect(document.activeElement!.textContent).toBe('Desligar');
    m.advance(31 * 60_000);
    m.panel.clock();
    expect(m.bar()).toContain('faltam 1 h 29 min');
    await m.click('Tempo…');
    await m.click('Mudar para 2 horas');
    expect(m.bar()).toContain('faltam 2 h');
    await m.click('Desligar');
    expect(m.bar()).toContain('Auto mode desligado');
    expect(document.activeElement!.textContent).toBe('Ligar…');
  });

  it('um clique duplo em Ligar… não liga: a trava de cliques vale para o confirmar', async () => {
    const m = await mount();
    await m.click('Ligar…');
    m.button('Ligar por 1 hora')!.click();
    await flush();
    expect((await m.state()).mode).toBeUndefined();
    m.advance(SEND_CLICK_LOCK_MS);
    m.button('Ligar por 1 hora')!.click();
    await flush();
    expect((await m.state()).mode).toBeDefined();
  });

  it('parar é um clique, mesmo logo depois de a tela mudar; soltar são dois, e Escape desiste', async () => {
    const m = await mount({ levels: [level('Fulana Teste', 'allow')] });
    await m.click('Ligar…');
    m.button('Parar tudo')!.click();
    await flush();
    expect(m.bar()).toContain('Tudo parado');
    expect(m.bar()).toContain(AUTO_STOPPED_NOTE);
    expect(m.button('Ligar…')).toBeUndefined();
    expect(m.root.querySelector('select')).toBeNull();
    await m.click('Liberar…');
    expect((await m.state()).stopped).toBeDefined();
    expect(document.activeElement!.textContent).toBe('Deixar parado');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(m.button('Liberar')).toBeUndefined();
    await m.click('Liberar…');
    await m.click('Liberar');
    expect(await m.state()).toEqual({ levels: [level('Fulana Teste', 'allow')] });
  });

  it('a faixa e os cartões mudarem de lugar renova a trava do Enviar', async () => {
    const m = await mount();
    await m.click('Ligar…');
    m.button('Enviar')!.click();
    await flush();
    expect(m.sent.some((s) => s.type === 'zap:panel:approve_send')).toBe(false);
  });
});

describe('painel: o nível de uma conversa', () => {
  it('no cartão: abrir mostra o que vale agora, e só Salvar muda; o foco volta; "Voltar a pedir" tira com um clique', async () => {
    const m = await mount();
    await m.click('Mudar nível');
    const checked = () => m.root.querySelector<HTMLInputElement>('.level-choice input:checked')!;
    expect(checked().closest('label')!.textContent).toContain('Sem nível');
    // O nome inteiro, que o cabeçalho do cartão corta.
    expect(m.root.querySelector('.level-form .level-name')!.textContent).toBe('Fulana Teste');
    expect(document.activeElement).toBe(checked());
    expect(m.button('Salvar')!.disabled).toBe(true);
    await m.choose('Sempre permitir');
    expect((await m.state()).levels).toEqual([]);
    await m.click('Salvar');
    expect((await m.state()).levels).toEqual([expect.objectContaining({ name: 'Fulana Teste', level: 'allow' })]);
    // Sessão 4.21: este rascunho já esperava: só os próximos saem sem clique.
    expect(m.why()).toContain('As próximas saem sem clique');
    expect(document.activeElement!.textContent).toBe('Mudar nível');
    await m.click('Voltar a pedir');
    expect((await m.state()).levels).toEqual([]);
  });

  it('uma proposta nova do Claude no meio da escolha fecha a escolha e não muda nenhum nível', async () => {
    const m = await mount();
    await m.click('Mudar nível');
    await m.choose('Sempre permitir');
    await m.deps.queue.propose({ chat: 'Fulana Teste', text: 'outra coisa' });
    await m.panel.refresh();
    expect(m.root.querySelector('.level-form')).toBeNull();
    expect((await m.state()).levels).toEqual([]);
  });

  it('homônimas, conversa nova e número novo: só Sem nível e Sempre pedir, e o porquê', async () => {
    for (const [d, why] of [
      [{ index: 0 }, 'não sabe qual é qual'], [{ newChat: true }, 'conversa nova só aceita'], [{ chat: '+5511900000001', newNumber: true, profile: { title: '+55 11 90000-0001' } }, 'número novo só aceita'],
    ] as [Partial<DraftEntry>, string][]) {
      const m = await mount({ drafts: [d] });
      await m.click('Mudar nível');
      expect([...m.root.querySelectorAll('.level-label')].map((l) => l.textContent)).toEqual(['Sem nível', 'Sempre pedir']);
      expect(m.root.querySelector('.level-form')!.textContent).toContain(why);
    }
  });

  it('na lista: todas as conversas com nível, mudar e tirar; o número sai formatado', async () => {
    const m = await mount({ drafts: [], levels: [level('Pedir Teste', 'ask'), level('Bia Teste', 'trust'), level('Ana Teste', 'trust'), level('+5511900000001', 'ask', 'number'), level('Zé Teste', 'allow')] });
    await m.click('Níveis (5)');
    const names = () => [...m.root.querySelectorAll('.level-name')].map((n) => n.textContent);
    expect(names()).toEqual(['Zé Teste', 'Ana Teste', 'Bia Teste', '+55 11 90000-0001', 'Pedir Teste']);
    const item = (i: number) => m.root.querySelectorAll('.level-item')[i]!;
    await m.click('Mudar nível', item(1));
    await m.choose('Sempre pedir');
    await m.click('Salvar');
    expect((await m.state()).levels.find((e) => e.name === 'Ana Teste')!.level).toBe('ask');
    await m.click('Tirar', item(0));
    expect(names()).toEqual(['Bia Teste', '+55 11 90000-0001', 'Ana Teste', 'Pedir Teste']);
    await m.click('Mudar nível', item(1));
    await m.choose('Sem nível');
    await m.click('Salvar');
    expect(names()).toHaveLength(3);
  });

  it('outra aba do painel mudou o nível: a escolha antiga é recusada, com o erro ali', async () => {
    const m = await mount();
    await m.click('Mudar nível');
    await m.choose('Confiança');
    await m.deps.auto!.setLevel({ ref: { kind: 'chat', name: 'Fulana Teste' }, was: null, level: 'ask' });
    await m.click('Salvar');
    expect((await m.state()).levels[0]!.level).toBe('ask');
    expect(m.root.querySelector('.auto-line .error')!.textContent).toContain('mudou');
    // A tela já mostra o nível de agora: salvar de novo vale.
    expect(m.why()).toContain('você escolheu Sempre pedir');
    await m.click('Salvar');
    expect((await m.state()).levels[0]!.level).toBe('trust');
  });

  it('o rascunho saiu da fila na hora do clique: o erro aparece na faixa', async () => {
    const m = await mount({ levels: [level('Fulana Teste', 'allow')] });
    await m.deps.queue.propose({ chat: 'Fulana Teste', text: 'outra coisa' });
    await m.click('Voltar a pedir');
    expect((await m.state()).levels).toHaveLength(1);
    expect(m.bar()).toContain('O nível não foi mudado.');
  });

  it('um clique duplo em Tirar não tira o nível da linha de baixo', async () => {
    const m = await mount({ drafts: [], levels: [level('Joao Teste', 'allow'), level('Ana Teste', 'trust'), level('João Teste', 'ask')] });
    await m.click('Níveis (3)');
    await m.click('Tirar', m.root.querySelectorAll('.level-item')[1]!);
    (m.button('Tirar', m.root.querySelectorAll('.level-item')[1]!) as HTMLButtonElement).click();
    await flush();
    expect((await m.state()).levels.map((e) => e.name)).toEqual(['Joao Teste', 'João Teste']);
  });

  it('homônima já aprovada, na fila de envios: continua contando', async () => {
    const m = await mount({ drafts: [{ index: 1 }, { chat: 'Fulana Teste' }], levels: [level('Fulana Teste', 'allow')] });
    await m.click('Enviar');
    expect((await m.deps.sends.state()).sends).toHaveLength(1);
    expect(m.why()).toBe('Pede o clique: há mais de uma conversa com este nome.');
    await m.click('Mudar nível');
    expect(m.root.querySelectorAll('.level-choice')).toHaveLength(2);
  });

  it('dados estragados: o aviso aparece até o usuário ver, e nada vale', async () => {
    const m = await mount({ levels: { v: 7, chats: [level('Fulana Teste', 'allow')] } });
    expect(m.root.textContent).toContain(AUTO_DAMAGED);
    expect(m.why()).toBe('Pede o clique: os níveis guardados estavam estragados.');
    await m.click('Entendi');
    expect(m.root.textContent).not.toContain(AUTO_DAMAGED);
    expect(await m.state()).toEqual({ levels: [] });
  });
});

describe('painel: o foco e a edição num redesenho', () => {
  it('o tempo acaba: quem edita um rascunho não perde o editor, e quem está no Enviar continua nele', async () => {
    const m = await mount({ drafts: [{}, { chat: 'Beltrano Teste' }], levels: [level('Fulana Teste', 'trust'), level('Beltrano Teste', 'trust')] });
    await m.click('Ligar…');
    await m.click('Ligar por 1 hora');
    await m.click('Editar');
    const area = m.root.querySelector('textarea')!;
    area.focus();
    m.advance(HOUR);
    m.panel.clock();
    expect(m.root.querySelector('textarea')).toBe(area);
    expect(document.activeElement).toBe(area);
    const enviar = m.button('Enviar')!;
    enviar.focus();
    await m.deps.auto!.stopAll();
    await m.panel.refresh();
    expect(m.why()).toBe('Pede o clique: está tudo parado.');
    expect(document.activeElement).toBe(enviar);
    // E o Enviar fica travado: a linha acima dele mudou.
    const before = m.sent.length;
    enviar.click();
    await flush();
    expect(m.sent).toHaveLength(before);
  });

  it.each([['Tempo…', 'Ligar…'], ['Desligar', 'Ligar…'], ['Parar tudo', 'Liberar…']])('o foco em %s passa para %s quando ele some', async (from, to) => {
    const m = await mount();
    await m.click('Ligar…');
    await m.click('Ligar por 1 hora');
    m.button(from)!.focus();
    if (to === 'Liberar…') await m.deps.auto!.stopAll();
    else m.advance(HOUR);
    await m.panel.refresh();
    expect(document.activeElement!.textContent).toBe(to);
  });

  it('fechar a lista pelo Fechar continua com o foco quando ela se redesenha', async () => {
    const m = await mount({ levels: [level('Fulana Teste', 'trust')] });
    await m.click('Níveis (1)');
    m.button('Fechar')!.focus();
    await m.deps.auto!.setLevel({ ref: { kind: 'chat', name: 'Fulana Teste' }, was: 'trust', level: 'ask' });
    await m.panel.refresh();
    expect(document.activeElement!.textContent).toBe('Fechar');
  });
});

describe('painel: conteúdo e estado', () => {
  it('nomes entram só como texto, e nenhum atributo vem de dado', async () => {
    const name = '<img src=x onerror=alert(1)>';
    const m = await mount({ drafts: [{ chat: name }], levels: [level(name, 'allow')] });
    await m.click('Níveis (1)');
    await m.click('Mudar nível', m.root.querySelector('.level-item')!);
    expect(m.root.querySelector('img')).toBeNull();
    expect(m.root.querySelector('.level-name')!.textContent).toBe(name);
    expect([...m.root.querySelectorAll('.auto-bar *, .auto-box *, .auto-line *')].flatMap((e) => [...e.attributes]).some((a) => a.value.includes('onerror'))).toBe(false);
    expect(autoViewSource).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|console\./);
  });

  it('o rascunho nunca diz ao painel um nível: um campo a mais na fila é ignorado', async () => {
    const m = await mount({ drafts: [{ level: 'allow', auto: true } as Partial<DraftEntry>] });
    expect(m.why()).toBe('Pede o clique: esta conversa não tem nível.');
    await m.click('Mudar nível');
    expect(m.sent.some((s) => s.type === PANEL_SET_LEVEL)).toBe(false);
  });

  it('formatLeft', () => {
    expect([30_000, 60_000, 61_000, 59 * 60_000, HOUR, HOUR + 1, 4 * HOUR].map(formatLeft)).toEqual(['menos de 1 min', '1 min', '2 min', '59 min', '1 h', '1 h 01 min', '4 h']);
  });
});

describe('sessão 4.21: o que sai sem clique, no painel', () => {
  const T1 = NOW - 5 * 60_000;
  const withOut = async (o: Parameters<typeof mount>[0], out: Partial<AutoOut>) => {
    const m = await mount(o);
    m.deps.autoOut = async () => ({ sent: [], exposure: null, ...out });
    await m.panel.refresh();
    return m;
  };

  it('a faixa conta as de Confiança e as de Sempre permitir, também com o auto mode desligado', async () => {
    const m = await mount({ levels: [level('Um Teste', 'allow'), level('Dois Teste', 'allow'), level('Fulana Teste', 'trust')] });
    expect(m.bar()).toContain('Em Sempre permitir (2 conversas), saem sem clique mesmo assim.');
    await m.click('Ligar…');
    expect(m.root.querySelector('.auto-box')!.textContent).toContain('as de Confiança voltam a pedir, até 30 min depois');
    await m.click('Ligar por 1 hora');
    expect(m.bar()).toContain('Saem sem clique: em Confiança, 1 conversa; em Sempre permitir, 2 conversas.');
    await m.click('Parar tudo');
    expect(m.bar()).not.toContain('saem sem clique');
    expect((await mount({ levels: [level('Fulana Teste', 'trust')] })).bar()).not.toContain('sem clique');
  });

  it('onde o usuário libera, o painel diz que o Zap não vê todo dado sensível', async () => {
    const m = await mount();
    await m.click('Ligar…');
    expect(m.root.querySelector('.auto-box')!.textContent).toContain(AUTO_DATA_NOTE);
    await m.click('Mudar nível');
    expect(m.root.querySelector('.level-form')!.textContent).toContain(AUTO_DATA_NOTE);
    expect(AUTO_DATA_NOTE).toMatch(/podem passar/);
  });

  it('por que as de Confiança pedem o clique agora, até a hora passar', async () => {
    const m = await withOut({ levels: [level('Fulana Teste', 'trust')] }, { exposure: { how: 'listening' } });
    // Com o auto mode desligado, elas pedem de qualquer jeito.
    expect(m.root.querySelector('.auto-warn')).toBeNull();
    await m.click('Ligar…');
    await m.click('Ligar por 1 hora');
    const warn = () => m.root.querySelector('.auto-warn')?.textContent ?? null;
    expect(m.bar()).toContain('Saem sem clique: só em Sempre permitir, nenhuma conversa.');
    expect(warn()).toMatch(/^Confiança pede o clique por agora: o Claude está escutando qualquer mensagem, ou alguém fora das liberadas\. Um estranho/);
    for (const [how, text] of [['read', 'leu conversas fora das liberadas (volta às'], ['listening', 'escutou conversas'], ['unknown', 'não dá para saber']] as const) {
      m.deps.autoOut = async () => ({ sent: [], exposure: { how, until: NOW + 10 * 60_000 } });
      await m.panel.refresh();
      expect(warn(), how).toContain(text);
    }
    m.advance(10 * 60_000);
    m.panel.clock();
    expect(warn()).toBeNull();
  });

  it('a lista do que saiu: conversa e hora, a dúvida, e só texto', async () => {
    const m = await withOut({}, { sent: [{ id: 'a', chat: '<b>Fulana</b>', at: T1, state: 'sent' }, { id: 'b', chat: 'Beltrano Teste', at: T1 - 24 * HOUR, state: 'unsure' }] });
    await m.click('Saíram (2)');
    const rows = [...m.root.querySelectorAll('.sent-list li')].map((li) => li.textContent);
    expect(rows).toEqual(['<b>Fulana</b>15:25', 'Beltrano Testeconfira na conversa11/03 15:25']);
    expect(m.root.querySelector('.sent-list b')).toBeNull();
    await m.click('Fechar');
    expect(document.activeElement!.textContent).toBe('Saíram (2)');
  });

  it('o cartão diz por que voltou a pedir o clique, e todo motivo tem texto', async () => {
    const m = await mount({ drafts: [{ held: 'data' }, { chat: 'Dois Teste', held: 'algo_novo' as HoldReason }], levels: [level('Fulana Teste', 'allow'), level('Dois Teste', 'allow')] });
    expect(m.why(0)).toBe('Pede o clique: o texto tem uma chave Pix, um telefone, um e-mail ou um link.');
    expect(m.why(1)).toContain('já esperava quando você liberou a conversa');
    const reasons: HoldReason[] = [
      'reaction', 'data', 'maybe_data', 'listening', 'read', 'unknown_read', 'order', 'replaced', 'chat_cap', 'hour_cap', 'streak', 'count_unreadable', 'ask', 'ask_similar', 'stopped', 'none', 'twin', 'new_chat', 'new_number', 'unreadable', 'trust_off', 'trust_ended', 'halted', 'offline', 'old_bridge',
      'restarted', 'late', 'queue_full', 'cancelled', 'unread', 'ambiguous', 'not_found', 'moved', 'title', 'no_answer', 'doubt', 'warning', 'error',
    ];
    for (const r of reasons) expect(heldWhy(r), r).toMatch(/\.$/);
  });

  it('em Envios aprovados: a marca, a contagem e parar, também com ela saindo; a que não coube nos rascunhos diz o motivo', async () => {
    const m = await mount({ drafts: [] });
    const e = { id: 's1', chat: 'Fulana Teste', text: 'Oi!', auto: true, status: 'approved', createdAt: NOW, approvedAt: NOW, notBefore: NOW + 15_000, updatedAt: NOW };
    const show = (x: object) => m.panel.set({ sends: { sends: [{ ...e, ...x } as SendEntry], today: { day: '', count: 0, cap: 50, hour: { count: 0, cap: 10 } } } });
    const card = () => m.root.querySelector('.send-item')!;
    show({});
    expect(card().querySelector('.auto-tag')!.textContent).toBe('Sem clique');
    expect(card().querySelector('.send-state')!.textContent).toMatch(/^Sai sem clique em ~1\d s$/);
    expect(m.button('Parar: voltar aos rascunhos')).toBeDefined();
    show({ status: 'sending' });
    await m.click('Parar');
    expect(m.sent.at(-2)).toEqual({ type: 'zap:panel:cancel_send', id: 's1' });
    show({ status: 'failed', auto: undefined, held: 'stopped', error: { code: 'AUTO_HELD', message: AUTO_BACK_MESSAGE } });
    expect(card().querySelector('.send-state')!.textContent).toBe('Voltou a pedir o clique: não sai');
    expect(card().querySelector('.error')!.textContent).toBe(AUTO_BACK_MESSAGE + ' O motivo: está tudo parado.');
    show({ status: 'failed', auto: undefined, held: 'moved', error: { code: 'AUTO_HELD', message: AUTO_BACK_MESSAGE } });
    expect(card().querySelector('.error')!.textContent).toBe(AUTO_BACK_MESSAGE + ' O motivo: a conversa andou depois que o Claude a leu.');
  });
});
