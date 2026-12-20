// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { DraftEntry } from '../src/drafts';
import { PANEL_ACCEPT, PANEL_APPROVE_SEND, PANEL_CANCEL_SEND, PANEL_DISCARD, PANEL_DISCARD_SEND, PANEL_DISMISS, PANEL_EDIT, PANEL_GET, PANEL_RESUME_SENDS } from '../src/panelapi';
import type { SendEntry, SendsView } from '../src/sends';
import type { ConnStatusRecord, PanelSnapshot } from '../src/panelapi';
import { SAVE_CONTACT_ACCEPT_NOTE, SAVE_CONTACT_PROFILE_WARNING, SAVE_CONTACT_SYNC_NOTE, nameRepeatsProfile, saveContactLine } from '../src/panelview';
import { CONFIRM_SEND_GUARD_MS, NEW_CHAT_TAG, NEW_NUMBER_TAG, NEW_NUMBER_WARNING, createPanel, newNumberLine, newNumberProfileLine, describeStatus, formatWait, newChatConfirm, newChatLine, sendTextStats, sendTextWarnings } from '../src/panelview';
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
  let clock = NOW;
  const panel = createPanel(document, root, {
    send: async (m) => {
      const msg = m as { type: string };
      sent.push(msg);
      return msg.type === PANEL_GET ? { ok: true, snapshot: snap } : reply(msg);
    },
    openOptions: () => void options++,
    now: () => clock,
  });
  return {
    root, panel, sent, options: () => options,
    setSnap: (s: PanelSnapshot) => (snap = s),
    /** Passa o relógio do painel (a trava do Confirmar envio, sessão 4.5). */
    advance: (ms: number) => (clock += ms),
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
    expect(m.root.querySelector('.list-hint')!.textContent).toBe('Proposto pelo Claude: revise antes de enviar ou aceitar');
    // Sessão 4.5: em toda linha, Enviar… vem primeiro (o principal) e Aceitar depois (secundário), também no rascunho que falhou.
    for (const row of rows) {
      expect([...row.querySelectorAll('.actions button')].map((b) => b.textContent)).toEqual(['Enviar…', 'Aceitar', 'Editar', 'Descartar']);
    }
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

  it('remarcação no fim do aceite (sessão 2.5): o aviso diz como ficou a marca de não lida; falha em destaque', async () => {
    const ok = mount({ conn: conn('connected'), drafts: [], lastAccept: { chat: 'Fulana Teste', ok: true, verified: true, at: NOW, remark: 'ok' } });
    await ok.panel.refresh();
    const n1 = ok.root.querySelector('.notice') as HTMLElement;
    expect(n1.textContent).toContain('A conversa continua marcada como não lida.');
    expect(n1.className).not.toContain('notice-warn');
    const bad = mount({ conn: conn('connected'), drafts: [], lastAccept: { chat: 'Fulana Teste', ok: true, verified: true, at: NOW, remark: 'failed' } });
    await bad.panel.refresh();
    const n2 = bad.root.querySelector('.notice') as HTMLElement;
    expect(n2.textContent).toContain('não consegui devolver a marca');
    expect(n2.className).toContain('notice-warn');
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

  it('aceite que falhou (sessão 2.5): o aviso fica com o editor aberto e depois de salvar, até Dispensar aviso', async () => {
    const warning = 'Não deu para saber como a digitação terminou: pode ter ficado parte do texto na caixa. Confira a caixa de texto da conversa no WhatsApp antes de aceitar de novo.';
    const failed = draft({ status: 'failed', error: { code: 'TIMEOUT', message: warning } });
    const m = mount({ conn: conn('connected'), drafts: [failed] });
    await m.panel.refresh();
    expect(m.root.querySelector('.error')!.textContent).toBe(warning);
    expect(m.root.querySelector('.error')!.getAttribute('role')).toBe('alert');
    expect(m.buttons('Dispensar aviso')).toHaveLength(1);
    // Com o editor aberto, o aviso continua acima dele.
    m.buttons('Editar')[0]!.click();
    const area = m.root.querySelector('textarea')!;
    const err = m.root.querySelector('.error')!;
    expect(err.textContent).toBe(warning);
    expect(err.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(m.buttons('Dispensar aviso')).toHaveLength(1);
    area.value = 'Texto revisado';
    area.dispatchEvent(new Event('input'));
    // O service worker mantém o status failed e o erro depois da edição.
    m.setSnap({ conn: conn('connected'), drafts: [{ ...failed, text: 'Texto revisado' }] });
    m.buttons('Salvar')[0]!.click();
    await settle();
    await settle();
    expect(m.root.querySelector('textarea')).toBeNull();
    expect(m.root.querySelector('.error')!.textContent).toBe(warning);
    expect(m.root.querySelector('.text')!.textContent).toBe('Texto revisado');
    // Dispensar manda a ação e o aviso some quando o rascunho vira pendente.
    m.setSnap({ conn: conn('connected'), drafts: [draft({ text: 'Texto revisado' })] });
    m.buttons('Dispensar aviso')[0]!.click();
    await settle();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_DISMISS)).toEqual({ type: PANEL_DISMISS, id: 'd1' });
    expect(m.root.querySelector('.error')).toBeNull();
    expect(m.buttons('Dispensar aviso')).toHaveLength(0);
  });

  it('Dispensar aviso: não aparece em rascunho pendente nem enquanto aceita; o erro da ação aparece na linha', async () => {
    const failed = draft({ status: 'failed', error: { code: 'TIMEOUT', message: 'Confira a caixa.' } });
    const m = mount({ conn: conn('connected'), drafts: [draft({ id: 'd2', chat: 'Beltrano Silva' }), failed] }, (msg) =>
      msg.type === PANEL_DISMISS ? { ok: false, error: { code: 'BUSY', message: 'Esse rascunho está sendo digitado agora.' } } : { ok: true });
    await m.panel.refresh();
    expect(m.buttons('Dispensar aviso')).toHaveLength(1);
    m.buttons('Dispensar aviso')[0]!.click();
    await settle();
    await settle();
    const rows = m.root.querySelectorAll('.draft');
    expect([...rows[1]!.querySelectorAll('.error')].map((e) => e.textContent)).toEqual(['Confira a caixa.', 'Esse rascunho está sendo digitado agora.']);
    // O aceite começa (status accepting, sem o erro): nada de aviso nem do botão.
    m.panel.set({ drafts: [draft({ id: 'd2', chat: 'Beltrano Silva' }), { ...failed, status: 'accepting' }] });
    expect(m.buttons('Dispensar aviso')).toHaveLength(0);
    // Ainda 'failed' no snapshot, mas o clique em Aceitar já está em andamento: sem botão.
    m.panel.set({ drafts: [draft({ id: 'd2', chat: 'Beltrano Silva' }), failed] });
    expect(m.buttons('Dispensar aviso')).toHaveLength(1);
    m.buttons('Aceitar')[1]!.click();
    expect(m.buttons('Dispensar aviso')).toHaveLength(0);
    await settle();
  });

  it('o aviso de um aceite que falhou entra como texto, nunca como HTML', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft({ status: 'failed', error: { code: 'X', message: '<img src=x onerror=alert(1)> confira' } })] });
    await m.panel.refresh();
    m.buttons('Editar')[0]!.click();
    expect(m.root.querySelector('img')).toBeNull();
    expect(m.root.querySelector('.error')!.textContent).toBe('<img src=x onerror=alert(1)> confira');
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

const sendItem = (over: Partial<SendEntry> = {}): SendEntry => ({
  id: 's1', chat: 'Fulana Teste', text: 'Mensagem aprovada.', status: 'approved', createdAt: NOW - 300_000, approvedAt: NOW - 2_000,
  notBefore: NOW + 8_000, updatedAt: NOW - 2_000, ...over,
});
const sendsView = (over: Partial<SendsView> = {}): SendsView => ({ sends: [], today: { day: '2026-03-12', count: 0, cap: 20 }, ...over });

describe('painel: Enviar… com confirmação (sessão 4.1)', () => {
  it('dois cliques: Enviar… abre a confirmação com a conversa; só Confirmar envio manda o id e o texto mostrado', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    expect(m.sent.some((s) => s.type === PANEL_APPROVE_SEND)).toBe(false);
    const box = m.root.querySelector('.confirm-send')!;
    expect(box.querySelector('.confirm-send-title')!.textContent).toBe('Enviar esta mensagem para "Fulana Teste"?');
    expect(box.querySelector('.confirm-send-detail')!.textContent).toMatch(/sai sozinha daqui a alguns segundos, com intervalo.*cancelar/);
    // O texto inteiro aparece dentro da confirmação (sem corte), com a contagem; sem avisos para um texto comum.
    expect(box.querySelector('.confirm-send-text')!.textContent).toBe('Oi, tudo bem?\nAté quinta.');
    expect(box.querySelector('.confirm-send-stats')!.textContent).toBe('25 caracteres, 2 linhas');
    expect(box.querySelectorAll('.confirm-send-warn')).toHaveLength(0);
    m.advance(CONFIRM_SEND_GUARD_MS);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'd1', text: 'Oi, tudo bem?\nAté quinta.' });
  });

  it('Voltar fecha sem mandar; a confirmação fecha se o texto mudar (o usuário confere de novo)', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    m.buttons('Voltar')[0]!.click();
    expect(m.root.querySelector('.confirm-send')).toBeNull();
    m.buttons('Enviar…')[0]!.click();
    m.panel.set({ drafts: [draft({ text: 'texto trocado' })] });
    expect(m.root.querySelector('.confirm-send')).toBeNull();
    expect(m.buttons('Confirmar envio')).toHaveLength(0);
    expect(m.sent.some((s) => s.type === PANEL_APPROVE_SEND)).toBe(false);
  });

  it('a confirmação diz quando a fila não vai mandar logo (parada, teto, sem conexão)', async () => {
    const cases: [PanelSnapshot, RegExp][] = [
      [{ conn: conn('connected'), drafts: [draft()], sends: sendsView({ halted: { code: 'X', message: 'Falhou.', at: NOW } }) }, /parados.*retomar/],
      [{ conn: conn('connected'), drafts: [draft()], sends: sendsView({ today: { day: 'd', count: 20, cap: 20 } }) }, /teto de hoje.*vence na virada do dia/],
      [{ conn: conn('disconnected'), drafts: [draft()], sends: sendsView() }, /Sem conexão.*espera a conexão/],
    ];
    for (const [snap, re] of cases) {
      const m = mount(snap);
      await m.panel.refresh();
      m.buttons('Enviar…')[0]!.click();
      expect(m.root.querySelector('.confirm-send-detail')!.textContent).toMatch(re);
    }
  });

  it('aprovação recusada mostra o erro na linha; fila de envios cheia desliga o Enviar…', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() }, () => ({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } }));
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    m.advance(CONFIRM_SEND_GUARD_MS);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    await settle();
    expect(m.root.querySelector('.error')!.textContent).toBe('O rascunho mudou; confira e aprove de novo.');
    const full = Array.from({ length: 20 }, (_, i) => sendItem({ id: 's' + i }));
    const f = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView({ sends: full }) });
    await f.panel.refresh();
    expect(f.buttons('Enviar…')[0]!.disabled).toBe(true);
  });

  it('sessão 4.5: Enviar… é o botão principal e Aceitar o secundário, depois dele (ordem, classe e dica)', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    const buttons = [...m.root.querySelectorAll('.draft .actions button')] as HTMLButtonElement[];
    const [send, accept] = buttons;
    expect(send!.textContent).toBe('Enviar…');
    expect(accept!.textContent).toBe('Aceitar');
    // A ordem do DOM é a ordem do Tab (nenhum tabindex positivo).
    expect(buttons.indexOf(send!)).toBeLessThan(buttons.indexOf(accept!));
    expect(buttons.every((b) => b.tabIndex === 0)).toBe(true);
    expect(send!.classList.contains('send')).toBe(true);
    expect(accept!.className).toBe('btn');
    expect(m.root.querySelectorAll('.draft .btn.primary')).toHaveLength(0);
    expect(send!.title).toContain('nada sai antes de "Confirmar envio"');
    expect(accept!.title).toContain('sem enviar');
    expect(m.root.querySelector('.foot')!.textContent).toMatch(/^Nada é enviado sem você: Enviar….*Aceitar só põe o texto na caixa/);
  });

  it('sessão 4.5: cada botão desliga pela regra de antes e o Aceitar nunca vira o principal', async () => {
    // Sem conexão: o Aceitar desliga com o porquê; o Enviar… continua (a confirmação diz que espera a conexão).
    const off = mount({ conn: conn('disconnected'), drafts: [draft()], sends: sendsView() });
    await off.panel.refresh();
    expect(off.buttons('Enviar…')[0]!.disabled).toBe(false);
    expect(off.buttons('Aceitar')[0]!.disabled).toBe(true);
    expect(off.buttons('Aceitar')[0]!.title).toContain('Sem conexão');
    // Fila de envios cheia: o Enviar… fica no lugar, desligado com o porquê; o Aceitar continua secundário e ligado.
    const full = Array.from({ length: 20 }, (_, i) => sendItem({ id: 's' + i }));
    const f = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView({ sends: full }) });
    await f.panel.refresh();
    const [send, accept] = [...f.root.querySelectorAll('.draft:not(.send-item) .actions button')] as HTMLButtonElement[];
    expect(send!.textContent).toBe('Enviar…');
    expect(send!.disabled).toBe(true);
    expect(send!.title).toContain('fila de envios está cheia');
    expect(accept!.textContent).toBe('Aceitar');
    expect(accept!.disabled).toBe(false);
    expect(accept!.className).toBe('btn');
    // Parada e teto: o Enviar… continua (a confirmação diz que espera), como antes.
    for (const sends of [sendsView({ halted: { code: 'X', message: 'Falhou.', at: NOW } }), sendsView({ today: { day: 'd', count: 20, cap: 20 } })]) {
      const h = mount({ conn: conn('connected'), drafts: [draft()], sends });
      await h.panel.refresh();
      expect(h.buttons('Enviar…')[0]!.disabled).toBe(false);
    }
  });

  it('sessão 4.5: o foco nunca cai sozinho no Confirmar envio; Enviar… leva à caixa da confirmação e Voltar devolve ao Enviar…', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    expect(document.activeElement).toBe(document.body);
    m.buttons('Enviar…')[0]!.focus();
    m.buttons('Enviar…')[0]!.click();
    const box = m.root.querySelector('.confirm-send') as HTMLElement;
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute('role')).toBe('group');
    expect(box.getAttribute('aria-label')).toBe('Confirmação do envio');
    expect(box.tabIndex).toBe(-1);
    // A ordem da confirmação é a de antes: o texto, Confirmar envio e Voltar; nada aprovado só por abrir.
    expect([...m.root.querySelectorAll('.draft .actions button')].map((b) => b.textContent)).toEqual(['Confirmar envio', 'Voltar']);
    expect(m.sent.some((s) => s.type === PANEL_APPROVE_SEND)).toBe(false);
    m.buttons('Voltar')[0]!.click();
    expect(document.activeElement).toBe(m.buttons('Enviar…')[0]);
    expect(m.sent.some((s) => s.type === PANEL_APPROVE_SEND)).toBe(false);
  });

  it('sessão 4.5: Confirmar envio ignora cliques nos primeiros ' + CONFIRM_SEND_GUARD_MS + ' ms (duplo clique no Enviar…); Voltar não tem trava', async () => {
    expect(CONFIRM_SEND_GUARD_MS).toBe(500);
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    // O segundo clique do duplo clique cai no Confirmar envio: ignorado, a confirmação continua aberta e nada é aprovado.
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    m.advance(CONFIRM_SEND_GUARD_MS - 1);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    expect(m.sent.some((s) => s.type === PANEL_APPROVE_SEND)).toBe(false);
    expect(m.root.querySelector('.confirm-send')).not.toBeNull();
    expect(m.buttons('Confirmar envio')[0]!.disabled).toBe(false);
    m.advance(1);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    expect(m.sent.filter((s) => s.type === PANEL_APPROVE_SEND)).toEqual([{ type: PANEL_APPROVE_SEND, id: 'd1', text: 'Oi, tudo bem?\nAté quinta.' }]);
    // A trava conta de cada abertura: Voltar fecha na hora, e reabrir começa a contagem de novo.
    const v = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await v.panel.refresh();
    v.buttons('Enviar…')[0]!.click();
    v.buttons('Voltar')[0]!.click();
    expect(v.root.querySelector('.confirm-send')).toBeNull();
    v.advance(CONFIRM_SEND_GUARD_MS * 4);
    v.buttons('Enviar…')[0]!.click();
    v.buttons('Confirmar envio')[0]!.click();
    await settle();
    expect(v.sent.some((s) => s.type === PANEL_APPROVE_SEND)).toBe(false);
  });

  it('sessão 4.5: o foco da confirmação e da volta não rola o painel (preventScroll)', async () => {
    const calls: { el: Element; opts: FocusOptions | undefined }[] = [];
    const original = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (this: HTMLElement, opts?: FocusOptions) {
      calls.push({ el: this, opts });
      original.call(this, opts);
    };
    try {
      const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
      await m.panel.refresh();
      m.buttons('Enviar…')[0]!.click();
      m.buttons('Voltar')[0]!.click();
      expect(calls.map((c) => [(c.el as HTMLElement).className, c.opts])).toEqual([
        ['confirm-send', { preventScroll: true }],
        ['btn send', { preventScroll: true }],
      ]);
    } finally {
      HTMLElement.prototype.focus = original;
    }
  });

  it('sessão 4.5: aprovação recusada devolve o foco ao Enviar… da linha (outro Enter só reabre a confirmação)', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() }, () => ({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } }));
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    m.advance(CONFIRM_SEND_GUARD_MS);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    await settle();
    expect(m.sent.filter((s) => s.type === PANEL_APPROVE_SEND)).toHaveLength(1);
    expect(document.activeElement).toBe(m.buttons('Enviar…')[0]);
    m.buttons('Enviar…')[0]!.click();
    expect(m.sent.filter((s) => s.type === PANEL_APPROVE_SEND)).toHaveLength(1);
    expect(m.root.querySelector('.confirm-send')).not.toBeNull();
  });

  it('rascunho sendo digitado não tem Enviar…', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft({ status: 'accepting' })], sends: sendsView() });
    await m.panel.refresh();
    expect(m.buttons('Enviar…')).toHaveLength(0);
  });
});

describe('painel: envios aprovados', () => {
  it('lista com estado, contagem regressiva, linha de hoje, Cancelar envio e Descartar', async () => {
    let now = NOW;
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const sent: { type: string; id?: string }[] = [];
    const snap: PanelSnapshot = {
      conn: conn('connected'), drafts: [],
      sends: sendsView({
        sends: [
          sendItem({ id: 's1', chat: 'Fulana Teste' }),
          sendItem({ id: 's2', chat: 'Beltrano Silva', approvedAt: NOW - 1000, quote: 'false_x@c.us_AAA' }),
        ],
        today: { day: '2026-03-12', count: 3, cap: 20 },
      }),
    };
    const panel = createPanel(document, root, {
      send: async (msg) => (sent.push(msg as { type: string }), (msg as { type: string }).type === PANEL_GET ? { ok: true, snapshot: snap } : { ok: true }),
      openOptions: () => {},
      now: () => now,
    });
    await panel.refresh();
    const rows = root.querySelectorAll('.send-item');
    expect(rows).toHaveLength(2);
    expect(root.querySelector('.sends .list-title')!.textContent).toBe('Envios aprovados 2');
    expect(root.querySelector('.today-line')!.textContent).toBe('Hoje: 3 de 20 envios');
    expect(rows[0]!.querySelector('.text')!.textContent).toBe('Mensagem aprovada.');
    expect(rows[0]!.querySelector('.send-state')!.textContent).toBe('Sai em ~8 s');
    expect(rows[1]!.querySelector('.send-state')!.textContent).toBe('Aguardando a vez');
    expect(rows[1]!.querySelector('.reply-tag')).not.toBeNull();
    now += 3_000;
    const node = rows[0];
    panel.clock();
    expect(root.querySelectorAll('.send-item')[0]).toBe(node);
    expect(rows[0]!.querySelector('.send-state')!.textContent).toBe('Sai em ~5 s');
    now += 10_000;
    panel.clock();
    expect(rows[0]!.querySelector('.send-state')!.textContent).toBe('Saindo…');
    (rows[0]!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(sent.find((s) => s.type === PANEL_CANCEL_SEND)).toEqual({ type: PANEL_CANCEL_SEND, id: 's1' });
    const discard = [...rows[1]!.querySelectorAll('button')].find((b) => b.textContent === 'Descartar') as HTMLButtonElement;
    discard.click();
    expect(root.querySelector('.send-item .confirm')!.textContent).toMatch(/Descartar este envio\?/);
    expect(sent.some((s) => s.type === PANEL_DISCARD_SEND)).toBe(false);
    const confirm = [...root.querySelectorAll('.send-item button')].find((b) => b.textContent === 'Descartar' && b.className.includes('danger')) as HTMLButtonElement;
    confirm.click();
    await settle();
    expect(sent.find((s) => s.type === PANEL_DISCARD_SEND)).toEqual({ type: PANEL_DISCARD_SEND, id: 's2' });
    expect(formatWait(120_000)).toBe('~2 min');
  });

  it('enviando: sem botões; falhou: a mensagem; sem conexão: os aprovados esperam', async () => {
    const m = mount({
      conn: conn('disconnected'), drafts: [],
      sends: sendsView({ sends: [
        sendItem({ id: 's1', status: 'sending' }),
        sendItem({ id: 's2', status: 'failed', error: { code: 'CHAT_UNREAD', message: 'A conversa tem mensagens não lidas; nada foi enviado.' } }),
        sendItem({ id: 's3' }),
      ] }),
    });
    await m.panel.refresh();
    const rows = m.root.querySelectorAll('.send-item');
    expect(rows[0]!.querySelector('.send-state')!.textContent).toBe('Enviando…');
    expect(rows[0]!.querySelectorAll('button')).toHaveLength(0);
    expect(rows[1]!.querySelector('.send-state')!.textContent).toBe('Falhou');
    expect(rows[1]!.querySelector('.error')!.textContent).toContain('não lidas');
    expect(rows[2]!.querySelector('.send-state')!.textContent).toBe('Esperando a conexão com a bridge');
    expect(m.root.querySelector('.sends-wait')!.textContent).toBe('Sem conexão com a bridge: os aprovados esperam a conexão para sair.');
  });

  it('parada: faixa com o motivo e Retomar envios', async () => {
    const m = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({ halted: { code: 'TIMEOUT', message: 'Não dá para saber se a mensagem saiu; confira a conversa antes de retomar.', at: NOW }, sends: [sendItem()] }),
    });
    await m.panel.refresh();
    const halt = m.root.querySelector('.halt') as HTMLElement;
    expect(halt.hidden).toBe(false);
    expect(halt.textContent).toContain('Envios parados');
    expect(halt.textContent).toContain('Nada mais sai até você retomar.');
    expect(m.root.querySelector('.send-item .send-state')!.textContent).toBe('Parado: espera você retomar');
    m.setSnap({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem()] }) });
    m.buttons('Retomar envios')[0]!.click();
    await settle();
    await settle();
    expect(m.sent.some((s) => s.type === PANEL_RESUME_SENDS)).toBe(true);
    expect(halt.hidden).toBe(true);
  });

  it('teto atingido: faixa e estado', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem()], today: { day: 'd', count: 20, cap: 20 } }) });
    await m.panel.refresh();
    const cap = m.root.querySelector('.cap-banner') as HTMLElement;
    expect(cap.hidden).toBe(false);
    expect(cap.textContent).toBe('Teto diário atingido: 20 de 20 envios hoje. Nada mais sai hoje; os aprovados vencem na virada do dia (aprove de novo amanhã, se ainda quiser).');
    expect(m.root.querySelector('.send-state')!.textContent).toBe('Teto de hoje atingido: não sai hoje (vence na virada do dia)');
  });

  it('aviso depois de um envio; sem nada, a seção some', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ lastSend: { chat: 'Fulana Teste', ok: true, verified: true, at: NOW }, today: { day: 'd', count: 1, cap: 20 } }) });
    await m.panel.refresh();
    const notices = [...m.root.querySelectorAll('.notice')] as HTMLElement[];
    const shown = notices.filter((n) => !n.hidden);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.textContent).toContain('Mensagem enviada para "Fulana Teste".');
    const e = mount({ conn: conn('connected'), drafts: [], sends: sendsView() });
    await e.panel.refresh();
    expect((e.root.querySelector('.sends') as HTMLElement).hidden).toBe(true);
    expect((e.root.querySelector('.halt') as HTMLElement).hidden).toBe(true);
    expect((e.root.querySelector('.cap-banner') as HTMLElement).hidden).toBe(true);
  });

  it('tick: com um envio em andamento pede a fila ao service worker', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem({ status: 'sending' })] }) });
    await m.panel.refresh();
    const before = m.sent.length;
    await m.panel.tick();
    expect(m.sent.length).toBe(before + 1);
  });

  it('conteúdo dos envios nunca vira HTML', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    const m = mount({
      conn: conn('connected'), drafts: [draft({ chat: evil })],
      sends: sendsView({
        sends: [sendItem({ chat: evil, text: evil + '<script>alert(2)</script>', status: 'failed', error: { code: 'X', message: evil } })],
        halted: { code: 'X', message: evil, at: NOW },
        lastSend: { chat: evil, ok: true, at: NOW },
      }),
    });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    expect(m.root.querySelectorAll('img, script')).toHaveLength(0);
    expect(m.root.querySelector('.send-item .chat')!.textContent).toBe(evil);
    expect(m.root.querySelector('.halt-text')!.textContent).toContain(evil);
    expect(m.root.querySelector('.confirm-send-title')!.textContent).toContain(evil);
  });
});

describe('painel: confirmação do envio mostra tudo (revisão de segurança)', () => {
  it('avisos: link, 3+ linhas em branco seguidas, linhas em branco no começo ou no fim', () => {
    expect(sendTextWarnings('Oi, tudo bem?\n\nAté quinta.')).toEqual([]);
    for (const t of ['veja https://exemplo.test/x', 'veja http://a.b', 'veja www.exemplo.test', 'veja exemplo.com.br/promo', 'site.io/']) {
      expect(sendTextWarnings(t).join(' '), t).toMatch(/link/);
    }
    expect(sendTextWarnings('fim de frase. Outra frase')).toEqual([]);
    // Domínio solto com sufixo comum (o WhatsApp também o vira link) e linhas "em branco" feitas de caracteres invisíveis.
    expect(sendTextWarnings('veja exemplo.com hoje').join(' ')).toMatch(/link/);
    expect(sendTextWarnings('obrigado.Até amanhã')).toEqual([]);
    const blank = String.fromCodePoint(0x2800);
    const zw = String.fromCodePoint(0x200b);
    expect(sendTextWarnings('oi\n' + blank + '\n' + zw + '\n' + blank + zw + '\nescondido').join(' ')).toMatch(/3 linhas em branco seguidas/);
    expect(sendTextWarnings('oi\n\n\n\nescondido').join(' ')).toMatch(/3 linhas em branco seguidas/);
    expect(sendTextWarnings('oi\n \n\n\n\nescondido').join(' ')).toMatch(/4 linhas em branco seguidas/);
    expect(sendTextWarnings('\noi').join(' ')).toMatch(/começa ou termina com linhas em branco/);
    expect(sendTextWarnings('oi\n  ').join(' ')).toMatch(/começa ou termina/);
    expect(sendTextStats('a')).toBe('1 caractere, 1 linha');
    expect(sendTextStats('ab\r\ncd')).toBe('5 caracteres, 2 linhas');
  });

  it('texto longo aparece inteiro, com os avisos em destaque, e Confirmar envio manda o texto exato', async () => {
    const text = 'Oi!\n\n\n\n' + 'linha '.repeat(200) + '\nveja https://exemplo.test/promo\n';
    const m = mount({ conn: conn('connected'), drafts: [draft({ text })], sends: sendsView() });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    const box = m.root.querySelector('.confirm-send')!;
    expect(box.querySelector('.confirm-send-text')!.textContent).toBe(text);
    // Fora da confirmação não há outra cópia (cortada) do texto na linha.
    expect(m.root.querySelector('.draft .text')).toBeNull();
    const warns = [...box.querySelectorAll('.confirm-send-warn')].map((w) => w.textContent);
    expect(warns).toHaveLength(3);
    expect(warns.every((w) => w!.startsWith('Atenção: '))).toBe(true);
    m.advance(CONFIRM_SEND_GUARD_MS);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'd1', text });
  });

  it('envio vencido aparece como Venceu, com Cancelar envio e Descartar', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem({ status: 'failed', error: { code: 'SEND_EXPIRED', message: 'A aprovação venceu sem a mensagem sair; aprove de novo se ainda quiser.' } })] }) });
    await m.panel.refresh();
    const row = m.root.querySelector('.send-item')!;
    expect(row.querySelector('.send-state')!.textContent).toBe('Venceu');
    expect(row.querySelector('.error')!.textContent).toContain('venceu');
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Cancelar envio', 'Descartar']);
    expect((m.root.querySelector('.halt') as HTMLElement).hidden).toBe(true);
  });
});

describe('painel: conversa nova com um contato salvo (newChat, sessão 4.2)', () => {
  const ana = (over: Partial<DraftEntry> = {}) => draft({ id: 'n1', chat: 'Ana Exemplo', text: 'Oi, Ana! Quero marcar uma consulta.', newChat: true, ...over });

  it('o cartão do rascunho mostra o selo "Conversa nova" e a linha do contato salvo; sem newChat, nada disso', async () => {
    const m = mount({ conn: conn('connected'), drafts: [ana(), draft()], sends: sendsView() });
    await m.panel.refresh();
    const [row, plain] = [...m.root.querySelectorAll('.draft')];
    expect(row!.querySelector('.new-chat-tag')!.textContent).toBe(NEW_CHAT_TAG);
    expect(NEW_CHAT_TAG).toBe('Conversa nova');
    const line = row!.querySelector('.new-chat-line')!.textContent!;
    expect(line).toBe(newChatLine('Ana Exemplo'));
    expect(line).toMatch(/^Contato salvo: Ana Exemplo\. O Zap procura esse nome em "Nova conversa" do WhatsApp e só segue se achar exatamente um contato salvo com ele; se a conversa já existir, ela é aberta\.$/);
    expect(row!.querySelector('.chat-index')).toBeNull();
    expect(plain!.querySelector('.new-chat-tag')).toBeNull();
    expect(plain!.querySelector('.new-chat-line')).toBeNull();
    // Aceitar (pôr na caixa) também vale para conversa nova.
    const accept = [...row!.querySelectorAll('button')].find((b) => b.textContent === 'Aceitar') as HTMLButtonElement;
    expect(accept.disabled).toBe(false);
    accept.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_ACCEPT)).toEqual({ type: PANEL_ACCEPT, id: 'n1' });
  });

  it('a confirmação do Enviar… diz que é conversa nova e como o contato é achado, antes do Confirmar envio', async () => {
    const m = mount({ conn: conn('connected'), drafts: [ana()], sends: sendsView() });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    const box = m.root.querySelector('.confirm-send')!;
    const note = box.querySelector('.confirm-send-newchat')!;
    expect(note.textContent).toBe(newChatConfirm('Ana Exemplo'));
    expect(note.textContent).toContain('Conversa nova com o contato salvo "Ana Exemplo"');
    expect(note.textContent).toContain('só envia se achar exatamente um contato salvo com ele; senão, nada é aberto nem enviado');
    expect(note.textContent).toContain('Se a conversa com ele já existir, ela é aberta');
    // Vem antes do texto e do botão que aprova.
    const all = [...m.root.querySelectorAll('.confirm-send-newchat, .confirm-send-text, button')];
    const go = m.buttons('Confirmar envio')[0]!;
    expect(all.indexOf(note)).toBeLessThan(all.indexOf(box.querySelector('.confirm-send-text')!));
    expect(all.indexOf(note)).toBeLessThan(all.indexOf(go));
    m.advance(CONFIRM_SEND_GUARD_MS);
    go.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'n1', text: 'Oi, Ana! Quero marcar uma consulta.' });
    // Sem newChat, a confirmação não tem essa nota.
    const p = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await p.panel.refresh();
    p.buttons('Enviar…')[0]!.click();
    expect(p.root.querySelector('.confirm-send-newchat')).toBeNull();
  });

  it('o envio aprovado com newChat mostra o selo e a linha; trocar o modo refaz o cartão', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem({ chat: 'Ana Exemplo', newChat: true })] }) });
    await m.panel.refresh();
    const row = m.root.querySelector('.send-item')!;
    expect(row.querySelector('.new-chat-tag')!.textContent).toBe('Conversa nova');
    expect(row.querySelector('.new-chat-line')!.textContent).toBe(newChatLine('Ana Exemplo'));
    m.panel.set({ drafts: [draft({ id: 'n1', chat: 'Ana Exemplo' })], sends: sendsView() });
    expect(m.root.querySelector('.new-chat-tag')).toBeNull();
    m.panel.set({ drafts: [ana()] });
    expect(m.root.querySelector('.draft .new-chat-tag')).not.toBeNull();
  });

  it('o nome entra só como texto (nenhum elemento criado a partir dele)', async () => {
    const evil = 'Ana <img src=x onerror="alert(1)">';
    const m = mount({ conn: conn('connected'), drafts: [ana({ chat: evil })], sends: sendsView({ sends: [sendItem({ id: 's2', chat: evil, newChat: true })] }) });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    expect(m.root.querySelector('img')).toBeNull();
    expect(m.root.querySelector('.confirm-send-newchat')!.textContent).toContain(evil);
    expect([...m.root.querySelectorAll('.new-chat-line')].every((l) => l.textContent!.includes(evil))).toBe(true);
  });
});

describe('painel: conversa nova com um número não salvo (newNumber, sessão 4.3)', () => {
  // Dados inventados: números só das faixas reservadas para ficção; o perfil é inventado.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const num = (over: Partial<DraftEntry> = {}) =>
    draft({ id: 'p1', chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, profile: PROFILE, ...over });

  it('o cartão mostra o selo "Número novo", o número, o que o WhatsApp mostra e o aviso; sem newNumber, nada disso', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num(), draft()], sends: sendsView({ newNumbers: { count: 1, cap: 3 } }) });
    await m.panel.refresh();
    const [row, plain] = [...m.root.querySelectorAll('.draft')];
    expect(row!.querySelector('.chat')!.textContent).toBe('+447700900123');
    const tag = row!.querySelector('.new-number-tag')!;
    expect(tag.textContent).toBe(NEW_NUMBER_TAG);
    expect(NEW_NUMBER_TAG).toBe('Número novo');
    // Mesma aparência do selo da conversa nova (sessão 4.2).
    expect(tag.classList.contains('new-chat-tag')).toBe(true);
    expect(row!.querySelector('.new-number-number')!.textContent).toBe('Número: +447700900123');
    expect(row!.querySelector('.new-number-profile')!.textContent).toBe('O WhatsApp mostra: Clínica Exemplo · Atendimento de segunda a sexta');
    expect(row!.querySelector('.new-number-warn')!.textContent).toBe('Não está nos seus contatos: confira se é a pessoa certa antes de enviar.');
    expect(NEW_NUMBER_WARNING).toBe('Não está nos seus contatos: confira se é a pessoa certa antes de enviar.');
    expect(plain!.querySelector('.new-number-tag, .new-number-box')).toBeNull();
    expect([...row!.querySelectorAll('.actions button')].map((b) => b.textContent)).toEqual(['Enviar…', 'Aceitar', 'Editar', 'Descartar']);
  });

  it('número do Brasil aparece formatado; perfil sem linha de baixo mostra só o título', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ chat: '+5511999990000', profile: { title: '+55 11 99999-0000' } })], sends: sendsView() });
    await m.panel.refresh();
    expect(m.root.querySelector('.draft .chat')!.textContent).toBe('+55 11 99999-0000');
    expect(newNumberLine('+5511999990000')).toBe('Número: +55 11 99999-0000');
    expect(m.root.querySelector('.new-number-profile')!.textContent).toBe('O WhatsApp mostra: +55 11 99999-0000');
    expect(newNumberProfileLine({ title: 'A', subtitle: 'B' })).toBe('O WhatsApp mostra: A · B');
  });

  it('a confirmação repete o número, o perfil, o aviso e os números novos de hoje, antes do Confirmar envio', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView({ newNumbers: { count: 2, cap: 3 } }) });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    const box = m.root.querySelector('.confirm-send')!;
    expect(box.querySelector('.confirm-send-title')!.textContent).toBe('Enviar esta mensagem para "+447700900123"?');
    const note = box.querySelector('.confirm-send-newnumber')!;
    expect(note.querySelector('.new-number-number')!.textContent).toBe('Número: +447700900123');
    expect(note.querySelector('.new-number-profile')!.textContent).toBe('O WhatsApp mostra: Clínica Exemplo · Atendimento de segunda a sexta');
    expect(note.querySelector('.new-number-warn')!.textContent).toBe(NEW_NUMBER_WARNING);
    expect(note.querySelector('.new-number-today')!.textContent).toBe('Números novos hoje: 2 de 3');
    expect(box.querySelector('.confirm-send-detail')!.textContent).toContain('Ela sai sozinha');
    const all = [...m.root.querySelectorAll('.confirm-send-newnumber, .confirm-send-text, button')];
    const go = m.buttons('Confirmar envio')[0]!;
    expect(all.indexOf(note)).toBeLessThan(all.indexOf(box.querySelector('.confirm-send-text')!));
    expect(all.indexOf(note)).toBeLessThan(all.indexOf(go));
    m.advance(CONFIRM_SEND_GUARD_MS);
    go.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'p1', text: 'Oi, quero marcar uma consulta.' });
  });

  it('no teto de números novos, a confirmação diz que ela não sai hoje; a linha do dia mostra a contagem', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView({ today: { day: '2026-03-12', count: 4, cap: 20 }, newNumbers: { count: 3, cap: 3 } }) });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    expect(m.root.querySelector('.new-number-today')!.textContent).toBe('Números novos hoje: 3 de 3');
    expect(m.root.querySelector('.confirm-send-detail')!.textContent).toBe('O teto de hoje para números novos (3 envios) foi atingido: ela não sai hoje e a aprovação vence na virada do dia.');
    expect(m.root.querySelector('.today-line')!.textContent).toBe('Hoje: 4 de 20 envios · números novos: 3 de 3');
  });

  it('o envio aprovado com número mostra selo, número, perfil e aviso; no teto de números, espera e a conversa da lista vai antes', async () => {
    const view = sendsView({
      sends: [
        sendItem({ id: 's1', chat: UK, newNumber: true, profile: PROFILE, approvedAt: NOW - 5_000, notBefore: NOW - 1_000 }),
        sendItem({ id: 's2', chat: 'Fulana Teste', approvedAt: NOW - 2_000, notBefore: NOW - 1_000 }),
      ],
      newNumbers: { count: 3, cap: 3 },
    });
    const m = mount({ conn: conn('connected'), drafts: [], sends: view });
    await m.panel.refresh();
    const [numRow, plainRow] = [...m.root.querySelectorAll('.send-item')];
    expect(numRow!.querySelector('.chat')!.textContent).toBe('+447700900123');
    expect(numRow!.querySelector('.new-number-tag')!.textContent).toBe('Número novo');
    expect(numRow!.querySelector('.new-number-profile')!.textContent).toBe('O WhatsApp mostra: Clínica Exemplo · Atendimento de segunda a sexta');
    expect(numRow!.querySelector('.new-number-warn')!.textContent).toBe(NEW_NUMBER_WARNING);
    expect(numRow!.querySelector('.send-state')!.textContent).toBe('Teto de números novos de hoje atingido: não sai hoje (vence na virada do dia)');
    expect(plainRow!.querySelector('.send-state')!.textContent).toBe('Saindo…');
    expect(plainRow!.querySelector('.new-number-tag')).toBeNull();
  });

  it('o perfil (texto de terceiros) entra só como texto: nenhum elemento criado a partir dele', async () => {
    const evil = { title: 'Clínica <img src=x onerror="alert(1)">', subtitle: '<script>alert(2)</script>' };
    const m = mount({ conn: conn('connected'), drafts: [num({ profile: evil })], sends: sendsView({ sends: [sendItem({ id: 's9', chat: '+447700900456', newNumber: true, profile: evil })] }) });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    expect(m.root.querySelector('img, script')).toBeNull();
    const lines = [...m.root.querySelectorAll('.new-number-profile')].map((l) => l.textContent);
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l === 'O WhatsApp mostra: ' + evil.title + ' · ' + evil.subtitle)).toBe(true);
  });
});

describe('painel: salvar contato novo (saveContact, sessão 4.4)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nomes e perfil inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  const num = (over: Partial<DraftEntry> = {}) =>
    draft({ id: 'p1', chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, profile: PROFILE, saveContact: NAME, ...over });

  it('o cartão mostra o nome, a nota da agenda do celular e a nota do Aceitar; sem saveContact, nada disso', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num(), num({ id: 'p2', saveContact: undefined }), draft()], sends: sendsView() });
    await m.panel.refresh();
    const [row, noSave, plain] = [...m.root.querySelectorAll('.draft')];
    expect(row!.querySelector('.save-contact-name')!.textContent).toBe('Ao enviar, salva o contato como: ' + NAME);
    expect(saveContactLine(NAME)).toBe('Ao enviar, salva o contato como: ' + NAME);
    expect(row!.querySelector('.save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    expect(SAVE_CONTACT_SYNC_NOTE).toBe('O contato sincroniza com a agenda do celular. Para não salvar, descarte este rascunho e peça de novo sem salvar.');
    expect(row!.querySelector('.save-contact-warn')).toBeNull();
    const note = row!.querySelector('.save-contact-accept-note')!;
    expect(note.textContent).toBe('Aceitar só digita: o contato só é salvo no envio aprovado.');
    expect(SAVE_CONTACT_ACCEPT_NOTE).toBe(note.textContent);
    // Perto do Aceitar: logo antes dos botões; e na dica do próprio botão.
    expect(note.nextElementSibling!.classList.contains('actions')).toBe(true);
    const accept = [...row!.querySelectorAll('button')].find((b) => b.textContent === 'Aceitar')!;
    expect(accept.title).toContain(SAVE_CONTACT_ACCEPT_NOTE);
    for (const r of [noSave!, plain!]) {
      expect(r.querySelector('.save-contact-box, .save-contact-name, .save-contact-accept-note')).toBeNull();
      expect([...r.querySelectorAll('button')].find((b) => b.textContent === 'Aceitar')!.title).not.toContain('contato');
    }
  });

  it('o nome que repete o perfil da consulta (texto de terceiros) ganha o aviso', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ saveContact: 'Clínica Exemplo Dentista' })], sends: sendsView() });
    await m.panel.refresh();
    const warn = m.root.querySelector('.save-contact-warn')!;
    expect(warn.textContent).toBe('O nome repete o que o perfil do WhatsApp mostra (texto de terceiros): confira se é o nome que você quer.');
    expect(SAVE_CONTACT_PROFILE_WARNING).toBe(warn.textContent);
    expect(nameRepeatsProfile('Clínica Exemplo Dentista', PROFILE)).toBe(true);
    expect(nameRepeatsProfile('clínica exemplo', PROFILE)).toBe(true);
    expect(nameRepeatsProfile('Clínica Exemplo\u{FE0F}', { title: 'Clínica Exemplo' })).toBe(true);
    expect(nameRepeatsProfile(NAME, PROFILE)).toBe(false);
    expect(nameRepeatsProfile('Clínica', PROFILE)).toBe(false);
    expect(nameRepeatsProfile(NAME, undefined)).toBe(false);
    expect(nameRepeatsProfile(NAME, { title: '+44 7700 900123' })).toBe(false);
  });

  it('o nome que repete a linha de baixo do perfil (o nome do dono, com "~") também ganha o aviso', async () => {
    const number = { title: '+44 7700 900123', subtitle: '~Fulano Golpista' };
    expect(nameRepeatsProfile('Fulano Golpista Dentista', number)).toBe(true);
    expect(nameRepeatsProfile('Fulano Golpista', { ...number, subtitle: '~ Fulano Golpista' })).toBe(true);
    // Sem acentos nem maiúsculas.
    expect(nameRepeatsProfile('JOSÉ golpista dentista', { title: '+44 7700 900123', subtitle: '~José Golpista' })).toBe(true);
    expect(nameRepeatsProfile('Jose Golpista Dentista', { title: '+44 7700 900123', subtitle: '~José Golpista' })).toBe(true);
    expect(nameRepeatsProfile('José Golpista', { title: '+44 7700 900123', subtitle: '~Jose Golpista' })).toBe(true);
    // O título com nome e a linha de baixo com o recado: qualquer um dos dois.
    expect(nameRepeatsProfile('Atendimento de segunda a sexta', PROFILE)).toBe(true);
    // Nome que não repete, título ou linha de baixo só com número (ou vazia) nunca dispara.
    expect(nameRepeatsProfile(NAME, number)).toBe(false);
    expect(nameRepeatsProfile(NAME, { title: '+44 7700 900123' })).toBe(false);
    expect(nameRepeatsProfile(NAME, { title: '+44 7700 900123', subtitle: '+44 7700 900456' })).toBe(false);
    expect(nameRepeatsProfile(NAME, { title: '+44 7700 900123', subtitle: '~' })).toBe(false);
    expect(nameRepeatsProfile(NAME, { title: '+44 7700 900123', subtitle: '' })).toBe(false);
    expect(nameRepeatsProfile('Fulano 7700', { title: '+44 7700 900123', subtitle: '7700' })).toBe(false);
  });

  it('com a linha de baixo "~Fulano Golpista" e o nome "Fulano Golpista Dentista", o cartão mostra o aviso', async () => {
    const m = mount({
      conn: conn('connected'),
      drafts: [num({ saveContact: 'Fulano Golpista Dentista', profile: { title: '+44 7700 900123', subtitle: '~Fulano Golpista' } })],
      sends: sendsView(),
    });
    await m.panel.refresh();
    expect(m.root.querySelector('.save-contact-warn')!.textContent).toBe(SAVE_CONTACT_PROFILE_WARNING);
    const ok = mount({
      conn: conn('connected'),
      drafts: [num({ saveContact: NAME, profile: { title: '+44 7700 900123', subtitle: '~Fulano Golpista' } })],
      sends: sendsView(),
    });
    await ok.panel.refresh();
    expect(ok.root.querySelector('.save-contact-warn')).toBeNull();
  });

  it('a confirmação do envio repete "e salvar o contato como", com a nota da agenda, antes do Confirmar envio', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ saveContact: 'Clínica Exemplo Dentista' })], sends: sendsView({ newNumbers: { count: 0, cap: 3 } }) });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    const box = m.root.querySelector('.confirm-send')!;
    expect(box.querySelector('.confirm-send-title')!.textContent).toBe('Enviar esta mensagem para "+447700900123" e salvar o contato como: Clínica Exemplo Dentista?');
    const save = box.querySelector('.confirm-send-save')!;
    expect(save.querySelector('.save-contact-name')!.textContent).toBe('Ao enviar, salva o contato como: Clínica Exemplo Dentista');
    expect(save.querySelector('.save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    expect(save.querySelector('.save-contact-warn')!.textContent).toBe(SAVE_CONTACT_PROFILE_WARNING);
    const all = [...m.root.querySelectorAll('.confirm-send-save, button')];
    expect(all.indexOf(save)).toBeLessThan(all.indexOf(m.buttons('Confirmar envio')[0]!));
    // A aprovação continua só com o id e o texto (o nome vem da fila do service worker).
    m.advance(CONFIRM_SEND_GUARD_MS);
    m.buttons('Confirmar envio')[0]!.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'p1', text: 'Oi, quero marcar uma consulta.' });
  });

  it('fila de envios: o item mostra o nome; o último envio diz "contato salvo como …" ou que não salvou', async () => {
    const m = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({
        sends: [sendItem({ id: 's1', chat: UK, newNumber: true, profile: PROFILE, saveContact: NAME })],
        lastSend: { chat: '+447700900456', ok: true, verified: true, at: NOW, contactSaved: true, contactName: 'Consultório Exemplo Oftalmologista' },
        today: { day: 'd', count: 1, cap: 20 },
      }),
    });
    await m.panel.refresh();
    expect(m.root.querySelector('.send-item .save-contact-name')!.textContent).toBe('Ao enviar, salva o contato como: ' + NAME);
    const shown = ([...m.root.querySelectorAll('.notice')] as HTMLElement[]).filter((n) => !n.hidden);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.querySelector('.notice-text')!.textContent).toBe('Mensagem enviada para "+447700900456". Contato salvo como "Consultório Exemplo Oftalmologista".');
    expect(shown[0]!.classList.contains('notice-warn')).toBe(false);
    const f = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({
        lastSend: { chat: '+447700900456', ok: true, verified: true, at: NOW, contactSaved: false },
        halted: { code: 'CONTACT_EXISTS', message: 'A mensagem saiu; o contato não foi salvo: o WhatsApp diz que esse número já está nos seus contatos; nada foi salvo.', at: NOW },
        today: { day: 'd', count: 1, cap: 20 },
      }),
    });
    await f.panel.refresh();
    const n = ([...f.root.querySelectorAll('.notice')] as HTMLElement[]).find((x) => !x.hidden)!;
    expect(n.textContent).toContain('O contato não foi salvo');
    expect(n.classList.contains('notice-warn')).toBe(true);
    expect(f.root.querySelector('.halt-text')!.textContent).toContain('o contato não foi salvo');
    // Sem saber se salvou: o aviso não diz "não foi salvo" e também fica em destaque.
    const u = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({
        lastSend: { chat: '+447700900456', ok: true, verified: true, at: NOW, contactUnknown: true },
        halted: { code: 'TIMEOUT', message: 'A mensagem saiu, mas não dá para saber se o contato foi salvo; confira os contatos no WhatsApp antes de salvar à mão.', at: NOW },
        today: { day: 'd', count: 1, cap: 20 },
      }),
    });
    await u.panel.refresh();
    const un = ([...u.root.querySelectorAll('.notice')] as HTMLElement[]).find((x) => !x.hidden)!;
    expect(un.querySelector('.notice-text')!.textContent).toBe(
      'Mensagem enviada para "+447700900456". Não dá para saber se o contato foi salvo: confira os contatos no WhatsApp antes de salvar à mão.',
    );
    expect(un.classList.contains('notice-warn')).toBe(true);
  });

  it('o nome entra só como texto: nenhum elemento criado a partir dele', async () => {
    const evil = 'Fulano <img src=x onerror="alert(1)"> Dentista';
    const m = mount({
      conn: conn('connected'), drafts: [num({ saveContact: evil })],
      sends: sendsView({ sends: [sendItem({ id: 's9', chat: '+447700900456', newNumber: true, profile: PROFILE, saveContact: evil })] }),
    });
    await m.panel.refresh();
    m.buttons('Enviar…')[0]!.click();
    expect(m.root.querySelector('img, script')).toBeNull();
    expect(m.root.querySelector('.confirm-send-title')!.textContent).toContain(evil);
    const lines = [...m.root.querySelectorAll('.save-contact-name')].map((l) => l.textContent);
    // O cartão, a confirmação e o item da fila de envios.
    expect(lines).toEqual(Array(3).fill('Ao enviar, salva o contato como: ' + evil));
  });
});
