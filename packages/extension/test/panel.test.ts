// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { DraftEntry } from '../src/drafts';
import { PANEL_ACCEPT, PANEL_DISCARD, PANEL_EDIT, PANEL_GET } from '../src/panelapi';
import type { ConnStatusRecord, PanelSnapshot } from '../src/panelapi';
import { createPanel, describeStatus } from '../src/panelview';
import panelSource from '../src/panel.ts?raw';
import panelViewSource from '../src/panelview.ts?raw';

// Dados inventados.
const NOW = new Date(2026, 2, 12, 15, 30).getTime();
const conn = (state: ConnStatusRecord['state']): ConnStatusRecord => ({ state, attempt: 0, since: NOW - 60_000 });
const draft = (over: Partial<DraftEntry> = {}): DraftEntry => ({
  id: 'd1', chat: 'Fulana Teste', text: 'Oi, tudo bem?\nAté quinta.', status: 'pending', createdAt: NOW - 120_000, updatedAt: NOW - 120_000, ...over,
});

function mount(snapshot: PanelSnapshot, reply: (m: { type: string; [k: string]: unknown }) => unknown = () => ({ ok: true })) {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const sent: { type: string; [k: string]: unknown }[] = [];
  let options = 0;
  let snap = snapshot;
  const panel = createPanel(document, root, {
    send: async (m) => {
      const msg = m as { type: string };
      sent.push(msg);
      return msg.type === PANEL_GET ? { ok: true, snapshot: snap } : reply(msg);
    },
    openOptions: () => void options++,
    now: () => NOW,
  });
  return {
    root, panel, sent, options: () => options,
    setSnap: (s: PanelSnapshot) => (snap = s),
    buttons: (label: string) => [...root.querySelectorAll('button')].filter((b) => b.textContent === label) as HTMLButtonElement[],
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('painel: status', () => {
  it('cada estado tem rótulo e, fora do conectado, uma explicação', () => {
    expect(describeStatus(conn('connected'))).toEqual({ tone: 'ok', label: 'Conectado' });
    expect(describeStatus(conn('disconnected'))).toMatchObject({ label: 'Desconectado', detail: expect.stringContaining('tenta de novo') });
    expect(describeStatus(conn('connecting')).label).toBe('Conectando…');
    expect(describeStatus(conn('auth_failed'))).toMatchObject({ label: 'Token inválido', options: true });
    expect(describeStatus(conn('no_token'))).toMatchObject({ label: 'Sem token', options: true });
    expect(describeStatus(conn('replaced')).label).toBe('Substituída');
    expect(describeStatus(null).label).toBe('Sem notícia');
  });

  it('token inválido mostra o atalho para as opções', async () => {
    const m = mount({ conn: conn('auth_failed'), drafts: [] });
    await m.panel.refresh();
    expect(m.root.querySelector('.status-label')!.textContent).toBe('Token inválido');
    expect(m.root.querySelector('.status-detail')!.textContent).toContain('recusou o token');
    m.buttons('Abrir as opções')[0]!.click();
    expect(m.options()).toBe(1);
  });

  it('fila vazia', async () => {
    const m = mount({ conn: conn('connected'), drafts: [] });
    await m.panel.refresh();
    const empty = m.root.querySelector('.empty') as HTMLElement;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toBe('Nenhum rascunho na fila. Peça ao Claude para propor respostas.');
    expect(m.root.querySelector('.foot')!.textContent).toContain('Nada é enviado');
  });
});

describe('painel: lista', () => {
  it('mostra conversa, citação, hora, texto com quebras, erro e os botões', async () => {
    const m = mount({
      conn: conn('connected'),
      drafts: [
        draft(),
        draft({ id: 'd2', chat: 'Beltrano Silva', index: 1, quote: 'false_x@c.us_AAA', text: 'bom dia' }),
        draft({ id: 'd3', chat: 'Ciclana Teste', status: 'failed', error: { code: 'CHAT_UNREAD', message: 'A conversa tem mensagens não lidas e não foi aberta.' } }),
      ],
    });
    await m.panel.refresh();
    const rows = m.root.querySelectorAll('.draft');
    expect(rows).toHaveLength(3);
    expect(rows[0]!.querySelector('.chat')!.textContent).toBe('Fulana Teste');
    expect(rows[0]!.querySelector('.when')!.textContent).toBe('15:28');
    expect(rows[0]!.querySelector('.text')!.textContent).toBe('Oi, tudo bem?\nAté quinta.');
    expect(rows[0]!.querySelector('.reply-tag')).toBeNull();
    expect(rows[1]!.querySelector('.reply-tag')!.textContent).toContain('Responde a uma mensagem');
    expect(rows[1]!.querySelector('.chat-index')!.textContent).toBe('nº 2');
    expect(rows[2]!.querySelector('.error')!.textContent).toContain('não lidas');
    expect(m.buttons('Aceitar').every((b) => !b.disabled)).toBe(true);
    expect(m.root.querySelector('.list-hint')!.textContent).toBe('Proposto pelo Claude: revise antes de aceitar');
  });

  it('sem conexão, Aceitar fica desabilitado com o porquê', async () => {
    const m = mount({ conn: conn('disconnected'), drafts: [draft()] });
    await m.panel.refresh();
    const [b] = m.buttons('Aceitar');
    expect(b!.disabled).toBe(true);
    expect(b!.title).toContain('Sem conexão');
    expect(m.root.querySelector('.block-line')!.textContent).toContain('Sem conexão');
  });

  it('aceitar: manda o id, mostra Digitando… e desabilita os outros Aceitar', async () => {
    let release!: () => void;
    const m = mount({ conn: conn('connected'), drafts: [draft(), draft({ id: 'd2', chat: 'Beltrano Silva' })] }, (msg) =>
      msg.type === PANEL_ACCEPT ? new Promise((r) => (release = () => r({ ok: true }))) : { ok: true });
    await m.panel.refresh();
    m.buttons('Aceitar')[0]!.click();
    await settle();
    expect(m.sent.at(-1)).toEqual({ type: PANEL_ACCEPT, id: 'd1' });
    expect(m.root.querySelector('.typing')!.textContent).toBe('Digitando…');
    expect(m.buttons('Aceitar').map((b) => b.disabled)).toEqual([true]);
    // O service worker marca accepting na fila: continua assim até o fim.
    m.setSnap({ conn: conn('connected'), drafts: [draft({ status: 'accepting' }), draft({ id: 'd2', chat: 'Beltrano Silva' })] });
    release();
    await settle();
    await settle();
    expect(m.root.querySelector('.typing')).not.toBeNull();
    expect(m.buttons('Aceitar').map((b) => b.disabled)).toEqual([true]);
    // Terminou: aviso de sucesso.
    m.panel.set({ drafts: [draft({ id: 'd2', chat: 'Beltrano Silva' })], lastAccept: { chat: 'Fulana Teste', ok: true, verified: true, at: NOW } });
    expect(m.root.querySelector('.typing')).toBeNull();
    const notice = m.root.querySelector('.notice') as HTMLElement;
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('caixa de "Fulana Teste"');
    expect(notice.textContent).toContain('nada foi enviado');
    m.buttons('Ok')[0]!.click();
    expect(notice.hidden).toBe(true);
  });

  it('aceite recusado pelo service worker mostra o erro na linha', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()] }, () => ({ ok: false, error: { code: 'BUSY', message: 'Outro rascunho está sendo digitado agora.' } }));
    await m.panel.refresh();
    m.buttons('Aceitar')[0]!.click();
    await settle();
    await settle();
    expect(m.root.querySelector('.error')!.textContent).toBe('Outro rascunho está sendo digitado agora.');
  });

  it('verified false: o aviso pede para conferir', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], lastAccept: { chat: 'Fulana Teste', ok: true, verified: false, at: NOW } });
    await m.panel.refresh();
    expect(m.root.querySelector('.notice')!.textContent).toContain('confira o texto antes de enviar');
  });

  it('editar: textarea com contador, validação e salvar', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()] });
    await m.panel.refresh();
    m.buttons('Editar')[0]!.click();
    const area = m.root.querySelector('textarea')!;
    expect(area.value).toBe('Oi, tudo bem?\nAté quinta.');
    expect(m.root.querySelector('.counter')!.textContent).toBe('25 / 4000');
    area.value = '   ';
    area.dispatchEvent(new Event('input'));
    expect(m.root.querySelector('.editor-problem')!.textContent).toBe('O texto não pode ficar em branco.');
    expect(m.buttons('Salvar')[0]!.disabled).toBe(true);
    area.value = 'x'.repeat(4001);
    area.dispatchEvent(new Event('input'));
    expect(m.root.querySelector('.counter')!.classList.contains('over')).toBe(true);
    // Uma atualização da fila no meio não apaga o que está sendo digitado.
    m.panel.set({ conn: conn('disconnected') });
    expect(m.root.querySelector('textarea')).toBe(area);
    area.value = 'Texto revisado';
    area.dispatchEvent(new Event('input'));
    expect(m.buttons('Salvar')[0]!.disabled).toBe(false);
    m.buttons('Salvar')[0]!.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_EDIT)).toEqual({ type: PANEL_EDIT, id: 'd1', text: 'Texto revisado' });
    await settle();
    expect(m.root.querySelector('textarea')).toBeNull();
  });

  it('editar: erro do service worker fica no editor', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()] }, () => ({ ok: false, error: { code: 'BUSY', message: 'Esse rascunho está sendo digitado agora.' } }));
    await m.panel.refresh();
    m.buttons('Editar')[0]!.click();
    m.buttons('Salvar')[0]!.click();
    await settle();
    await settle();
    expect(m.root.querySelector('textarea')).not.toBeNull();
    expect(m.root.querySelector('.editor-problem')!.textContent).toBe('Esse rascunho está sendo digitado agora.');
  });

  it('descartar pede confirmação na própria linha', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()] });
    await m.panel.refresh();
    m.buttons('Descartar')[0]!.click();
    expect(m.root.querySelector('.confirm')!.textContent).toBe('Descartar este rascunho?');
    expect(m.sent.some((s) => s.type === PANEL_DISCARD)).toBe(false);
    m.buttons('Manter')[0]!.click();
    expect(m.root.querySelector('.confirm')).toBeNull();
    m.buttons('Descartar')[0]!.click();
    m.setSnap({ conn: conn('connected'), drafts: [] });
    m.buttons('Descartar')[0]!.click();
    await settle();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_DISCARD)).toEqual({ type: PANEL_DISCARD, id: 'd1' });
    expect(m.root.querySelectorAll('.draft')).toHaveLength(0);
  });
});

describe('painel: conteúdo nunca vira HTML', () => {
  it('nome, texto e erro com marcação aparecem como texto', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const m = mount({
      conn: conn('connected'),
      drafts: [draft({ chat: evil, text: evil + '<script>alert(2)</script>', status: 'failed', error: { code: 'X', message: evil } })],
      lastAccept: { chat: evil, ok: true, at: NOW },
    });
    await m.panel.refresh();
    expect(m.root.querySelectorAll('img, script')).toHaveLength(0);
    expect(m.root.querySelector('.chat')!.textContent).toBe(evil);
    expect(m.root.querySelector('.error')!.textContent).toBe(evil);
    expect(m.root.querySelector('.notice-text')!.textContent).toContain(evil);
    m.buttons('Editar')[0]!.click();
    expect(m.root.querySelectorAll('img, script')).toHaveLength(0);
  });

  it('o código do painel não usa APIs que interpretam HTML', () => {
    for (const src of [panelSource, panelViewSource]) {
      expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|srcdoc/);
      // Atributos só com valores fixos: nenhum setAttribute com valor vindo de variável.
      for (const call of src.match(/setAttribute\([^)]*\)/g) ?? []) expect(call).toMatch(/setAttribute\('[a-z-]+', '[^']*'\)/);
    }
  });
});

describe('painel: edição sobrevive a mudanças na fila', () => {
  it('um rascunho antes do editado some: o textarea continua o mesmo e com o foco', async () => {
    const b = draft({ id: 'd1', chat: 'Beltrano Silva' });
    const c = draft({ id: 'd2', chat: 'Ciclana Teste' });
    const m = mount({ conn: conn('connected'), drafts: [b, c] });
    await m.panel.refresh();
    m.buttons('Editar')[1]!.click();
    const area = m.root.querySelector('textarea')!;
    area.focus();
    area.value = 'meio digitado';
    area.dispatchEvent(new Event('input'));
    m.panel.set({ drafts: [c] });
    expect(m.root.querySelector('textarea')).toBe(area);
    expect(document.activeElement).toBe(area);
    m.panel.set({ drafts: [draft({ id: 'd3', chat: 'Fulana Teste' }), c] });
    expect(m.root.querySelector('textarea')).toBe(area);
    expect(document.activeElement).toBe(area);
    expect(area.value).toBe('meio digitado');
  });

  it('o erro do editor aparece sem refazer o textarea', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()] }, () => ({ ok: false, error: { code: 'X', message: 'Recusado.' } }));
    await m.panel.refresh();
    m.buttons('Editar')[0]!.click();
    const area = m.root.querySelector('textarea')!;
    m.buttons('Salvar')[0]!.click();
    await settle();
    await settle();
    expect(m.root.querySelector('textarea')).toBe(area);
    expect(m.root.querySelector('.editor-problem')!.textContent).toBe('Recusado.');
    area.value = 'outro';
    area.dispatchEvent(new Event('input'));
    expect(m.root.querySelector('.editor-problem')!.textContent).toBe('');
    m.panel.set({ conn: conn('disconnected') });
    expect(m.root.querySelector('textarea')).toBe(area);
  });

  it('o rascunho em edição sai da fila: avisa que a edição não foi salva', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()] });
    await m.panel.refresh();
    m.buttons('Editar')[0]!.click();
    m.panel.set({ drafts: [draft({ id: 'd9', text: 'proposta nova' })] });
    expect(m.root.querySelector('textarea')).toBeNull();
    const lost = m.root.querySelector('.lost-line') as HTMLElement;
    expect(lost.hidden).toBe(false);
    expect(lost.textContent).toContain('edição não foi salva');
  });

  it('tick: com um aceite em andamento pede a fila ao service worker', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft({ status: 'accepting' })] });
    await m.panel.refresh();
    const before = m.sent.length;
    m.setSnap({ conn: conn('connected'), drafts: [draft({ status: 'failed', error: { code: 'ACCEPT_LOST', message: 'Confira a caixa.' } })] });
    await m.panel.tick();
    expect(m.sent.length).toBe(before + 1);
    expect(m.root.querySelector('.typing')).toBeNull();
    expect(m.root.querySelector('.error')!.textContent).toBe('Confira a caixa.');
    await m.panel.tick();
    expect(m.sent.length).toBe(before + 1);
  });
});
