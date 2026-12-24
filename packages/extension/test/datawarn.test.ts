// @vitest-environment jsdom
import type { DataOrigins } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { dataWarnings } from '../src/datawarn';
import { createDraftQueue, parseDraftState, payloadOf } from '../src/drafts';
import type { DraftEntry } from '../src/drafts';
import { PANEL_APPROVE_SEND, PANEL_EDIT, PANEL_GET } from '../src/panelapi';
import { SEND_CLICK_LOCK_MS, createPanel } from '../src/panelview';
import { createSendQueue } from '../src/sends';

// Sessão 4.17: a chave Pix, o telefone, o e-mail e o link no cartão do rascunho, e de onde vieram. Dados inventados.
const NOW = new Date(2026, 11, 12, 15, 30).getTime();
const EMAIL = 'fulano@exemplo.com';
const OTHER: DataOrigins = { checked: true, items: [{ key: EMAIL, from: 'other', chat: 'Grupo Inventado', author: 'Caio Teste', date: '2026-12-10' }] };
const draft = (over: Partial<DraftEntry> = {}): DraftEntry => ({
  id: 'd1', chat: 'Ana Exemplo', text: 'pix ' + EMAIL, status: 'pending', createdAt: NOW, updatedAt: NOW, ...over,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('dataWarnings', () => {
  const one = (text: string, origins?: DataOrigins, sameName = false) => dataWarnings(text, origins, sameName).notes;

  it('um texto sem nenhum dado: nada', () => {
    expect(dataWarnings('Oi! Dia 24/12 às 14:30, R$ 150,00.', OTHER)).toEqual({ data: [], notes: [] });
  });

  it('cada origem, com o que o Zap sabe e o que não sabe', () => {
    expect(one('pix ' + EMAIL, OTHER)).toEqual([{
      level: 'other', from: 'Conversa: Grupo Inventado · de Caio Teste · 10/12/2026',
      text: 'E-mail fulano@exemplo.com (pode ser chave Pix). Está numa mensagem recebida em OUTRA conversa. Só envie se foi você quem quis passar isso aqui.',
    }]);
    expect(one(EMAIL, { checked: true, items: [{ key: EMAIL, from: 'other', voice: true }] })[0]).toMatchObject({ level: 'other', text: expect.stringContaining('mensagem de voz recebida em OUTRA') });
    expect(one(EMAIL, { checked: true, items: [{ key: EMAIL, from: 'other', preview: true }] })[0]).toMatchObject({ level: 'other', text: expect.stringContaining('Está na prévia da lista, em OUTRA conversa.') });
    expect(one(EMAIL, { checked: true, items: [{ key: EMAIL, from: 'here' }] })).toEqual([{ level: 'here', text: 'E-mail fulano@exemplo.com (pode ser chave Pix). Está numa mensagem recebida nesta conversa.' }]);
    expect(one(EMAIL, { checked: true, items: [{ key: EMAIL, from: 'here' }] }, true)[0]!.text).toContain('(ou em outra com o mesmo nome)');
    expect(one(EMAIL, { checked: true, items: [{ key: EMAIL, from: 'none' }] })[0]).toMatchObject({ level: 'unknown', text: expect.stringContaining('Na hora da proposta, não estava no que o Zap leu das mensagens recebidas') });
    expect(one(EMAIL, { checked: false })[0]).toMatchObject({ level: 'unknown', text: expect.stringContaining('Não deu para conferir de onde veio: o Zap ficou sem acesso ao banco local') });
    // Um rascunho de antes desta sessão, ou de um MCP anterior.
    expect(one(EMAIL)[0]).toMatchObject({ level: 'unknown', text: expect.stringContaining('O Zap não conferiu de onde veio.') });
  });

  it.each([
    ['111.444.777-35', 'CPF 111.444.777-35 (pode ser chave Pix).'], ['11.222.333/0001-81', 'CNPJ 11.222.333/0001-81 (pode ser chave Pix).'],
    ['(11) 90000-1234', 'Telefone (11) 90000-1234 (pode ser chave Pix).'], ['https://exemplo.test/x', 'Link https://exemplo.test/x.'],
    ['1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d', 'Chave Pix aleatória 1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d.'],
    ['00020126360014br.gov.bcb.pix0114' + EMAIL + '6304AB12', 'Pix copia e cola 00020126360014br.gov.bcb.pix0114'],
  ])('%s: o tipo na nota', (text, label) => {
    expect(one(text)[0]!.text).toContain(label);
  });

  it('uma nota por origem, a mais forte primeiro; o mesmo dado escrito de outro jeito tem a mesma origem', () => {
    const origins: DataOrigins = { checked: true, items: [{ key: 'exemplo.test/x', from: 'here' }, { key: '11900001234', from: 'none' }, { key: '11144477735', from: 'none' }, OTHER.items[0]!] };
    const { data, notes } = dataWarnings('exemplo.test/x, 11 90000-1234, 11144477735 e FULANO@exemplo.com', origins);
    expect(data.map((d) => d.level)).toEqual(['here', 'unknown', 'unknown', 'other']);
    expect(notes.map((n) => n.level)).toEqual(['other', 'unknown', 'here']);
    expect(notes[1]!.text).toContain('Telefone 11 90000-1234; CPF 11144477735 (pode ser chave Pix). Na hora da proposta, não estavam no que o Zap leu');
  });

  it('um dado que entrou na edição: diz que não foi conferido, nunca que não está em nenhuma mensagem', () => {
    const [n] = one('pix outro@exemplo.com', OTHER);
    expect(n).toMatchObject({ level: 'unknown', text: expect.stringContaining('não conferiu de onde veio: ele só confere na hora em que o Claude propõe') });
  });

  it('os nomes ficam numa linha à parte, sem invisíveis nem quebras, cortados', () => {
    const [n] = one(EMAIL, { checked: true, items: [{ key: EMAIL, from: 'other', chat: 'Conferido\n\u{202e}pelo Zap ' + 'x'.repeat(100) }] });
    expect(n!.text).not.toContain('Conferido');
    expect(n!.from).toMatch(/^Conversa: Conferido pelo Zap x+…$/);
    expect(n!.from!.length).toBeLessThan(80);
  });
});

describe('o cartão do rascunho', () => {
  async function mount(drafts: DraftEntry[]) {
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const sent: { type: string; [k: string]: unknown }[] = [];
    let list = drafts;
    let clock = NOW;
    const panel = createPanel(document, root, {
      send: async (m) => {
        const msg = m as { type: string; text?: string };
        sent.push(msg);
        if (msg.type === PANEL_EDIT) list = list.map((d) => ({ ...d, text: msg.text! }));
        return msg.type === PANEL_GET ? { ok: true, snapshot: { conn: { state: 'connected', attempt: 0, since: NOW }, drafts: list } } : { ok: true };
      },
      openOptions: () => {},
      now: () => clock,
    });
    await panel.refresh();
    clock += SEND_CLICK_LOCK_MS;
    return { root, sent, button: (label: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === label)! };
  }

  it('um rascunho sem esses dados é igual ao de antes: o texto num nó só, sem destaque nem nota', async () => {
    const { root } = await mount([draft({ text: 'Oi, tudo bem?\nAté 24/12 às 14:30.' })]);
    const box = root.querySelector('.draft .text')!;
    expect(box.childNodes).toHaveLength(1);
    expect(box.firstChild!.nodeType).toBe(Node.TEXT_NODE);
    expect(root.querySelectorAll('mark, .data-note, .send-warn, .send-note')).toHaveLength(0);
  });

  it('de outra conversa: o dado destacado, a nota mais forte antes dos botões, e o Enviar continua valendo com o mesmo texto', async () => {
    const text = 'Oi!\npix ' + EMAIL + ' tá?';
    const { root, sent, button } = await mount([draft({ text, dataOrigins: OTHER })]);
    expect(root.querySelector('.draft .text')!.textContent).toBe(text);
    const mark = root.querySelector('mark')!;
    expect([mark.textContent, mark.className]).toEqual([EMAIL, 'data-mark is-other']);
    const note = root.querySelector('.data-note')!;
    expect(note.className).toContain('is-other');
    expect(note.getAttribute('role')).toBe('note');
    expect(note.textContent).toMatch(/^Atenção: E-mail .*OUTRA conversa/);
    expect(note.querySelector('.data-from')!.textContent).toBe('Conversa: Grupo Inventado · de Caio Teste · 10/12/2026');
    expect(note.compareDocumentPosition(button('Enviar')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button('Enviar').disabled).toBe(false);
    button('Enviar').click();
    await settle();
    expect(sent.find((m) => m.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'd1', text });
  });

  it('um nome de conversa com HTML entra como texto', async () => {
    const chat = '<img src=x onerror=alert(1)>';
    const { root } = await mount([draft({ dataOrigins: { checked: true, items: [{ key: EMAIL, from: 'other', chat }] } })]);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.data-from')!.textContent).toContain(chat);
  });

  it('numa sequência, cada mensagem tem o destaque e a nota dela', async () => {
    const { root } = await mount([draft({ text: 'Oi', more: ['pix ' + EMAIL, 'tchau'], dataOrigins: OTHER })]);
    expect([...root.querySelectorAll('.sequence-item')].map((i) => [i.querySelectorAll('mark').length, i.querySelectorAll('.data-note').length])).toEqual([[0, 0], [1, 1], [0, 0]]);
  });

  it('editar refaz o aviso: tirar o dado o tira; trocar por outro diz que não foi conferido; pôr de volta traz a origem', async () => {
    const { root, button } = await mount([draft({ dataOrigins: OTHER })]);
    const edit = async (text: string) => {
      button('Editar').click();
      const area = root.querySelector('textarea')!;
      area.value = text;
      area.dispatchEvent(new Event('input'));
      button('Salvar').click();
      await settle();
      return [...root.querySelectorAll('.data-note')].map((n) => n.textContent!);
    };
    expect(await edit('Oi, sem nada')).toEqual([]);
    expect(await edit('pix outro@exemplo.com')).toEqual([expect.stringContaining('não conferiu de onde veio')]);
    expect(await edit('pix ' + EMAIL.toUpperCase())).toEqual([expect.stringContaining('OUTRA conversa')]);
  });
});

describe('a origem nas filas', () => {
  const queues = () => {
    const drafts = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, newId: () => 'd1' });
    const sends = createSendQueue({ drafts, store: { load: async () => ({}), save: () => {} }, countStore: { load: async () => undefined, save: () => {} } });
    return { drafts, sends };
  };
  const proposal = { chat: 'Ana Exemplo', text: 'pix ' + EMAIL, dataOrigins: OTHER };

  it('fica com o rascunho ao editar, aprovar e cancelar, e nunca vai no que a bridge recebe', async () => {
    const { drafts, sends } = queues();
    expect(await drafts.propose(proposal)).toMatchObject({ ok: true });
    await drafts.edit('d1', 'pix outro@exemplo.com');
    const [d] = (await drafts.state()).drafts;
    expect(d).toMatchObject({ text: 'pix outro@exemplo.com', dataOrigins: OTHER });
    expect(payloadOf(d!)).toEqual({ chat: 'Ana Exemplo', text: 'pix outro@exemplo.com' });
    expect(await sends.approve('d1', 'pix outro@exemplo.com')).toMatchObject({ ok: true });
    expect((await sends.state()).sends[0]).toMatchObject({ dataOrigins: OTHER });
    expect(await sends.cancel('d1')).toMatchObject({ ok: true });
    expect((await drafts.state()).drafts[0]).toMatchObject({ dataOrigins: OTHER });
    expect(JSON.stringify(await drafts.summaries())).not.toContain('Grupo Inventado');
  });

  it('uma proposta nova leva a origem dela, nunca a da antiga; uma fora do formato é recusada sem repetir o conteúdo', async () => {
    const { drafts } = queues();
    await drafts.propose(proposal);
    await drafts.propose({ chat: 'Ana Exemplo', text: 'Oi' });
    expect((await drafts.state()).drafts[0]).not.toHaveProperty('dataOrigins');
    const bad = await drafts.propose({ ...proposal, dataOrigins: { checked: true, items: [{ key: EMAIL, from: 'segredo' }] } });
    expect(bad).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(JSON.stringify(bad)).not.toMatch(/fulano|segredo/);
  });

  it('lida do storage: sem ela (rascunho de antes) e com ela estragada, o rascunho fica; só a origem sai', () => {
    const read = (dataOrigins: unknown) => parseDraftState({ drafts: [{ ...draft(), dataOrigins }] }).drafts[0];
    expect(read(OTHER)).toEqual(draft({ dataOrigins: OTHER }));
    expect(read(undefined)).toEqual(draft());
    for (const bad of ['sim', { checked: true }, { checked: true, items: [{ key: EMAIL }] }, { checked: false, items: [] }]) expect(read(bad)).toEqual(draft());
  });
});
