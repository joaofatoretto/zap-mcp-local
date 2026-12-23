// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { DraftEntry } from '../src/drafts';
import {
  PANEL_ACCEPT, PANEL_APPROVE_SEND, PANEL_CANCEL_SEND, PANEL_DISCARD, PANEL_DISCARD_SEND, PANEL_DISMISS, PANEL_DISMISS_QUEUE_NOTICE, PANEL_EDIT, PANEL_GET, PANEL_RESUME_SENDS, PANEL_SET_SAVE_CONTACT,
} from '../src/panelapi';
import type { SendEntry, SendsView } from '../src/sends';
import type { ConnStatusRecord, PanelSnapshot } from '../src/panelapi';
import {
  SAVE_CONTACT_ACCEPT_NOTE, SAVE_CONTACT_KEPT_OFF_NOTE, SAVE_CONTACT_NO_SYNC_NOTE, SAVE_CONTACT_OFF_NOTE, SAVE_CONTACT_PROFILE_WARNING, SAVE_CONTACT_SYNC_NOTE,
  SEND_CONTACT_DECLINED_LINE, SEND_CONTACT_NO_SYNC_LINE,
  nameRepeatsProfile, saveContactChoiceLabel, saveContactLine,
} from '../src/panelview';
import { LITERAL_EMOTICONS_MAX } from '@zap/shared';
import {
  emoticonModeNote, NEW_CHAT_TAG, NEW_NUMBER_TAG, NEW_NUMBER_WARNING, SEND_CLICK_LOCK_MS, SEND_HINT, createPanel, describeStatus, formatWait, formatWhen, newChatLine, newNumberLine,
  newNumberProfileLine, sendNotes, sendTextStats, sendTextWarnings,
} from '../src/panelview';
import panelSource from '../src/panel.ts?raw';
import panelViewSource from '../src/panelview.ts?raw';
import panelHtml from '../panel.html?raw';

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
    /** Passa o relógio do painel (a trava dos botões Enviar, sessão 4.5). */
    advance: (ms: number) => (clock += ms),
    buttons: (label: string) => [...root.querySelectorAll('button')].filter((b) => b.textContent === label) as HTMLButtonElement[],
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('painel: duas abas (sessão 4.10)', () => {
  const num = (over: Partial<DraftEntry> = {}): DraftEntry => draft({ chat: '+5511900000001', newNumber: true, profile: { title: '+55 11 90000-0001' }, saveContact: 'Fulana Inventada Dentista', ...over });
  const GONE = 'Esse rascunho não está mais na fila (já foi aprovado, aceito ou descartado).';
  const gone = { ok: false, error: { code: 'DRAFT_NOT_FOUND', message: GONE } };
  const alert = (m: ReturnType<typeof mount>) => m.root.querySelector('.gone-error') as HTMLElement;
  /** A outra aba aprovou o rascunho antes do pedido desta chegar. */
  const other = (over: Partial<SendEntry> = {}): PanelSnapshot => {
    const { status: _s, ...d } = num();
    return { conn: conn('connected'), drafts: [], sends: sendsView({ sends: [{ ...sendItem(), ...d, status: 'approved', ...over }] }) };
  };

  it('desmarcar o salvar contato depois de outra aba ter enviado: esta diz que o contato vai ser salvo, e como evitar', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView() }, (msg) => {
      if (msg.type !== PANEL_SET_SAVE_CONTACT) return { ok: true };
      m.setSnap(other());
      return gone;
    });
    await m.panel.refresh();
    (m.root.querySelector('.save-contact-check') as HTMLInputElement).click();
    await settle();
    expect(m.root.querySelectorAll('.draft:not(.send-item)')).toHaveLength(0);
    expect(alert(m)).not.toBeNull();
    expect(alert(m).hidden).toBe(false);
    expect(alert(m).getAttribute('role')).toBe('alert');
    expect(alert(m).textContent).toContain('o contato vai ser salvo');
    expect(alert(m).textContent).toContain('volte-o aos rascunhos');
    // Fica até o usuário fechar, mesmo com outros redesenhos.
    await m.panel.refresh();
    expect(alert(m).hidden).toBe(false);
    (alert(m).querySelector('button') as HTMLButtonElement).click();
    expect(alert(m).hidden).toBe(true);
  });

  it('o cartão sai da tela (pelo storage) antes de a resposta chegar: o erro aparece do mesmo jeito', async () => {
    let answer!: (v: unknown) => void;
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView() }, (msg) => (msg.type === PANEL_SET_SAVE_CONTACT ? new Promise((r) => { answer = r; }) : { ok: true }));
    await m.panel.refresh();
    (m.root.querySelector('.save-contact-check') as HTMLInputElement).click();
    m.setSnap(other());
    m.panel.set({ drafts: [] });
    answer(gone);
    await settle();
    expect(alert(m).textContent).toContain('o contato vai ser salvo');
  });

  it.each([['Enviar', PANEL_APPROVE_SEND], ['Aceitar', PANEL_ACCEPT]])('%s num rascunho que já saiu da fila: o erro aparece, com a conversa', async (label, type) => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() }, (msg) => {
      if (msg.type !== type) return { ok: true };
      m.setSnap({ conn: conn('connected'), drafts: [], sends: sendsView() });
      return gone;
    });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons(label)[0]!.click();
    await settle();
    expect(alert(m).textContent).toContain('Fulana Teste');
    expect(alert(m).textContent).toContain(GONE);
  });

  it('cancelar um envio que outra aba já tirou da fila: o erro aparece', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem()] }) }, (msg) => {
      if (msg.type !== PANEL_CANCEL_SEND) return { ok: true };
      m.setSnap({ conn: conn('connected'), drafts: [], sends: sendsView() });
      return { ok: false, error: { code: 'SEND_NOT_FOUND', message: 'Esse envio não está mais na fila (já saiu, foi cancelado ou descartado).' } };
    });
    await m.panel.refresh();
    m.buttons('Parar: voltar aos rascunhos')[0]!.click();
    await settle();
    expect(alert(m).textContent).toContain('não está mais na fila');
  });

  it('com o cartão ainda na lista, o erro fica nele, e não há aviso solto', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView() }, (msg) => (msg.type === PANEL_SET_SAVE_CONTACT ? { ok: false, error: { code: 'BUSY', message: 'ocupado' } } : { ok: true }));
    await m.panel.refresh();
    (m.root.querySelector('.save-contact-check') as HTMLInputElement).click();
    await settle();
    expect(m.root.querySelector('.draft .error')!.textContent).toBe('ocupado');
    expect(alert(m).hidden).toBe(true);
  });
});

describe('painel: aviso da recarga da extensão (sessão 4.10)', () => {
  it('diz o que se perdeu, só com contagens, até o usuário dispensar; esperando a bridge, sem botão', async () => {
    const lost = { state: 'done' as const, at: NOW, restored: { drafts: 0, sends: 0 }, lost: { drafts: 2, sends: 1 } };
    const m = mount({ conn: conn('connected'), drafts: [], queueNotice: { state: 'waiting', at: NOW, drafts: 2, sends: 1 } });
    await m.panel.refresh();
    const box = () => [...m.root.querySelectorAll('.notice')].find((n) => !(n as HTMLElement).hidden) as HTMLElement | undefined;
    expect(box()!.textContent).toContain('trazendo de volta 2 rascunhos e 1 envio');
    expect((box()!.querySelector('button') as HTMLButtonElement).hidden).toBe(true);
    m.setSnap({ conn: conn('connected'), drafts: [], queueNotice: lost });
    await m.panel.refresh();
    expect(box()!.textContent).toContain('perdeu 2 rascunhos e 1 envio');
    m.setSnap({ conn: conn('connected'), drafts: [] });
    (box()!.querySelector('button') as HTMLButtonElement).click();
    await settle();
    expect(m.sent.some((s) => s.type === PANEL_DISMISS_QUEUE_NOTICE)).toBe(true);
    expect(box()).toBeUndefined();
  });
});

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
    // Sessão 4.5: em toda linha, Enviar vem primeiro (o principal) e Aceitar depois (secundário), também no rascunho que falhou.
    for (const row of rows) {
      expect([...row.querySelectorAll('.actions button')].map((b) => b.textContent)).toEqual(['Enviar', 'Aceitar', 'Editar', 'Descartar']);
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
    (notice.querySelector('button') as HTMLButtonElement).click();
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
const sendsView = (over: Partial<SendsView> = {}): SendsView => ({ sends: [], today: { day: '2026-03-12', count: 0, cap: 50, hour: { count: 0, cap: 10 } }, ...over });

describe('painel: Enviar com um clique (sessão 4.5)', () => {
  /** Uma resposta do service worker que só chega quando o teste mandar. */
  function deferred() {
    let resolve!: (v: unknown) => void;
    const p = new Promise((r) => (resolve = r));
    return { p, resolve };
  }
  const approvals = (m: ReturnType<typeof mount>) => m.sent.filter((s) => s.type === PANEL_APPROVE_SEND);

  it('um clique em Enviar aprova: manda o id e o texto que o cartão mostra, sem confirmação', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    const send = m.buttons('Enviar')[0]!;
    expect(send.title).toBe(SEND_HINT);
    expect(SEND_HINT).toMatch(/sem outra confirmação.*daqui a alguns segundos \(6 a 8 s\).*parar em "Envios aprovados"/);
    expect(m.root.querySelector('.draft .text')!.textContent).toBe('Oi, tudo bem?\nAté quinta.');
    send.click();
    await settle();
    expect(approvals(m)).toEqual([{ type: PANEL_APPROVE_SEND, id: 'd1', text: 'Oi, tudo bem?\nAté quinta.' }]);
    expect(m.root.querySelector('.confirm-send')).toBeNull();
    expect(m.buttons('Confirmar envio')).toHaveLength(0);
    expect(m.buttons('Enviar…')).toHaveLength(0);
  });

  it('o cartão mostra o texto inteiro (sem altura máxima) e, antes do Enviar, os caracteres e as linhas', async () => {
    const text = Array.from({ length: 40 }, (_, i) => 'Linha inventada ' + (i + 1)).join('\n');
    const m = mount({ conn: conn('connected'), drafts: [draft({ text })], sends: sendsView() });
    await m.panel.refresh();
    const row = m.root.querySelector('.draft')!;
    expect(row.querySelector('.text')!.textContent).toBe(text);
    const stats = row.querySelector('.send-stats')!;
    expect(stats.textContent).toBe(sendTextStats(text));
    expect(stats.textContent).toMatch(/caracteres, 40 linhas$/);
    const all = [...row.querySelectorAll('.text, .send-stats, button')];
    expect(all.indexOf(row.querySelector('.text')!)).toBeLessThan(all.indexOf(stats));
    expect(all.indexOf(stats)).toBeLessThan(all.indexOf(m.buttons('Enviar')[0]!));
    // A regra .text do panel.html não corta a altura.
    const rule = panelHtml.slice(panelHtml.indexOf('    .text {'), panelHtml.indexOf('}', panelHtml.indexOf('    .text {')));
    expect(rule).toContain('white-space: pre-wrap');
    expect(rule).not.toContain('max-height');
  });

  it('clique duplo no mesmo cartão: um aprova; o segundo (aprovação sem resposta) é ignorado', async () => {
    const d = deferred();
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() }, () => d.p);
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons('Enviar')[0]!.click();
    m.buttons('Aprovando…')[0]?.click();
    await settle();
    expect(m.buttons('Aprovando…')[0]!.disabled).toBe(true);
    expect(approvals(m)).toHaveLength(1);
    d.resolve({ ok: true });
    await settle();
    await settle();
    expect(approvals(m)).toHaveLength(1);
  });

  it('enquanto uma aprovação não respondeu, o Enviar de outro cartão também é ignorado', async () => {
    const d = deferred();
    const m = mount({ conn: conn('connected'), drafts: [draft(), draft({ id: 'd2', chat: 'Bruno Teste', text: 'Outro texto.' })], sends: sendsView() }, () => d.p);
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons('Enviar')[0]!.click();
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m).map((s) => s.id)).toEqual(['d1']);
    d.resolve({ ok: true });
  });

  it('depois de uma aprovação, os botões Enviar de todos os cartões ignoram cliques por ' + SEND_CLICK_LOCK_MS + ' ms (a lista se redesenha)', async () => {
    expect(SEND_CLICK_LOCK_MS).toBe(800);
    const second = draft({ id: 'd2', chat: 'Bruno Teste', text: 'Outro texto.' });
    const m = mount({ conn: conn('connected'), drafts: [draft(), second], sends: sendsView() });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    // Aprovado, o primeiro sai da fila: o service worker devolve só o segundo, que sobe para debaixo do mouse.
    m.setSnap({ conn: conn('connected'), drafts: [second], sends: sendsView({ sends: [sendItem({ id: 'd1' })] }) });
    m.buttons('Enviar')[0]!.click();
    await settle();
    await settle();
    expect(m.root.querySelectorAll('.draft:not(.send-item)')).toHaveLength(1);
    // O segundo clique do duplo clique cai no Enviar do outro cartão: ignorado.
    m.buttons('Enviar')[0]!.click();
    await settle();
    m.advance(SEND_CLICK_LOCK_MS - 1);
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m).map((s) => s.id)).toEqual(['d1']);
    m.advance(1);
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m)).toEqual([
      { type: PANEL_APPROVE_SEND, id: 'd1', text: 'Oi, tudo bem?\nAté quinta.' },
      { type: PANEL_APPROVE_SEND, id: 'd2', text: 'Outro texto.' },
    ]);
  });

  it('aprovação recusada: o erro na linha e o foco de volta no Enviar dela (sem rolar o painel), também com a trava', async () => {
    const calls: { el: Element; opts: FocusOptions | undefined }[] = [];
    const original = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (this: HTMLElement, opts?: FocusOptions) {
      calls.push({ el: this, opts });
      original.call(this, opts);
    };
    try {
      const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() }, () => ({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } }));
      await m.panel.refresh();
      m.advance(SEND_CLICK_LOCK_MS);
    m.advance(SEND_CLICK_LOCK_MS);
      m.buttons('Enviar')[0]!.click();
      await settle();
      await settle();
      expect(m.root.querySelector('.error')!.textContent).toBe('O rascunho mudou; confira e aprove de novo.');
      expect(document.activeElement).toBe(m.buttons('Enviar')[0]);
      expect(calls.map((c) => [(c.el as HTMLElement).className, c.opts])).toEqual([['btn send', { preventScroll: true }]]);
      m.buttons('Enviar')[0]!.click();
      await settle();
      expect(approvals(m)).toHaveLength(1);
      // Passada a trava, um clique novo tenta de novo (o service worker confere o texto e o id outra vez).
      m.advance(SEND_CLICK_LOCK_MS);
      m.buttons('Enviar')[0]!.click();
      await settle();
      expect(approvals(m)).toHaveLength(2);
    } finally {
      HTMLElement.prototype.focus = original;
    }
  });

  it('os avisos ficam no cartão, antes do clique: link e linhas em branco no texto', async () => {
    const text = 'Oi!\n\n\n\n' + 'linha '.repeat(200) + '\nveja https://exemplo.test/promo\n';
    const m = mount({ conn: conn('connected'), drafts: [draft({ text }), draft({ id: 'd2', chat: 'Bruno Teste', text: 'Tudo certo.' })], sends: sendsView() });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    const [row, plain] = [...m.root.querySelectorAll('.draft')];
    expect(row!.querySelector('.text')!.textContent).toBe(text);
    const warns = [...row!.querySelectorAll('.send-warn')].map((w) => w.textContent);
    expect(warns).toEqual(sendTextWarnings(text).map((w) => 'Atenção: ' + w));
    expect(warns).toHaveLength(3);
    // Vêm antes dos botões (o Enviar).
    const all = [...row!.querySelectorAll('.send-warn, button')];
    expect(all.indexOf(row!.querySelector('.send-warn')!)).toBeLessThan(all.indexOf(row!.querySelector('button')!));
    expect(plain!.querySelectorAll('.send-warn, .send-note')).toHaveLength(0);
    (row!.querySelector('button.send') as HTMLButtonElement).click();
    await settle();
    expect(approvals(m)).toEqual([{ type: PANEL_APPROVE_SEND, id: 'd1', text }]);
  });

  it('o cartão diz quando a mensagem não sairia logo: parada, teto do dia, limite da hora (com a hora), sem conexão', async () => {
    const freeAt = NOW + 12 * 60_000;
    const cases: [PanelSnapshot, RegExp][] = [
      [{ conn: conn('connected'), drafts: [draft()], sends: sendsView({ halted: { code: 'X', message: 'Falhou.', at: NOW } }) }, /parados.*retomar/],
      [{ conn: conn('connected'), drafts: [draft()], sends: sendsView({ today: { day: 'd', count: 50, cap: 50, hour: { count: 3, cap: 10 } } }) },
        /^Teto do dia atingido \(50 conversas desde as 8h\): se esta conversa ainda não recebeu mensagem do Zap desde então, ela não sai e a aprovação vence às 8h\.$/],
      [{ conn: conn('connected'), drafts: [draft()], sends: sendsView({ today: { day: 'd', count: 12, cap: 50, hour: { count: 10, cap: 10, freeAt } } }) },
        new RegExp('^Limite da hora atingido \\(10 conversas\\): se esta conversa não recebeu mensagem do Zap na última hora, ela espera e sai depois de ' + formatWhen(freeAt, NOW) + '\\.$')],
      [{ conn: conn('disconnected'), drafts: [draft()], sends: sendsView() }, /Sem conexão.*espera a conexão/],
    ];
    for (const [snap, re] of cases) {
      const m = mount(snap);
      await m.panel.refresh();
      m.advance(SEND_CLICK_LOCK_MS);
    m.advance(SEND_CLICK_LOCK_MS);
      const notes = [...m.root.querySelectorAll('.draft .send-note')].map((n) => n.textContent);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatch(re);
      // O Enviar continua ligado: a aprovação espera.
      expect(m.buttons('Enviar')[0]!.disabled).toBe(false);
    }
    const ok = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await ok.panel.refresh();
    expect(ok.root.querySelectorAll('.send-note')).toHaveLength(0);
    expect(sendNotes(sendsView(), conn('connected'), NOW)).toEqual([]);
  });

  it('Enviar é o botão principal e Aceitar o secundário, depois dele (ordem, classe e dica); rodapé com os tetos', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView() });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    const buttons = [...m.root.querySelectorAll('.draft .actions button')] as HTMLButtonElement[];
    expect(buttons.map((b) => b.textContent)).toEqual(['Enviar', 'Aceitar', 'Editar', 'Descartar']);
    const [send, accept] = buttons;
    expect(buttons.every((b) => b.tabIndex === 0)).toBe(true);
    expect(send!.classList.contains('send')).toBe(true);
    expect(accept!.className).toBe('btn');
    expect(m.root.querySelectorAll('.draft .btn.primary')).toHaveLength(0);
    expect(accept!.title).toContain('sem enviar');
    expect(m.root.querySelector('.foot')!.textContent).toMatch(
      /^Nada é enviado sem você: Enviar manda a mensagem depois de alguns segundos \(dá para parar até ela sair\), com intervalo entre envios e no máximo 50 conversas por dia \(o dia vira às 8h\) e 10 por hora\. Aceitar só põe o texto na caixa/,
    );
  });

  it('cada botão desliga pela regra de antes: Aceitar sem conexão; Enviar só com a fila de envios cheia', async () => {
    const off = mount({ conn: conn('disconnected'), drafts: [draft()], sends: sendsView() });
    await off.panel.refresh();
    expect(off.buttons('Enviar')[0]!.disabled).toBe(false);
    expect(off.buttons('Aceitar')[0]!.disabled).toBe(true);
    expect(off.buttons('Aceitar')[0]!.title).toContain('Sem conexão');
    const full = Array.from({ length: 20 }, (_, i) => sendItem({ id: 's' + i }));
    const f = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView({ sends: full }) });
    await f.panel.refresh();
    f.advance(SEND_CLICK_LOCK_MS);
    const [send, accept] = [...f.root.querySelectorAll('.draft:not(.send-item) .actions button')] as HTMLButtonElement[];
    expect(send!.textContent).toBe('Enviar');
    expect(send!.disabled).toBe(true);
    expect(send!.title).toContain('fila de envios está cheia');
    expect(accept!.disabled).toBe(false);
    send!.click();
    await settle();
    expect(approvals(f)).toHaveLength(0);
  });

  it('rascunho sendo digitado não tem Enviar nem avisos de envio', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft({ status: 'accepting', text: 'veja www.exemplo.test' })], sends: sendsView() });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    expect(m.buttons('Enviar')).toHaveLength(0);
    expect(m.root.querySelectorAll('.send-warn')).toHaveLength(0);
  });

  it('revisão de segurança: o relógio que muda o estado de um envio (sai depois de HH:MM vira Sai em) renova a trava; a contagem regressiva não', async () => {
    const until = NOW + 60_000;
    const m = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView({ sends: [sendItem({ heldUntil: until, notBefore: NOW - 1000 })] }) });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    const state = () => m.root.querySelector('.send-item .send-state')!.textContent;
    expect(state()).toMatch(/^Limite de 10 conversas por hora: sai depois de/);
    // Passou a hora: o rótulo muda pelo clock(), sem render; um clique logo depois é ignorado.
    m.advance(until - NOW);
    m.panel.clock();
    expect(state()).toBe('Saindo…');
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m)).toHaveLength(0);
    m.advance(SEND_CLICK_LOCK_MS);
    m.panel.clock();
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m)).toHaveLength(1);
    // A contagem regressiva ("Sai em ~8 s", "~7 s") não trava.
    const c = mount({ conn: conn('connected'), drafts: [draft()], sends: sendsView({ sends: [sendItem()] }) });
    await c.panel.refresh();
    c.advance(SEND_CLICK_LOCK_MS);
    c.panel.clock();
    c.advance(1000);
    c.panel.clock();
    expect(c.root.querySelector('.send-item .send-state')!.textContent).toMatch(/^Sai em ~\d+ s$/);
    c.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(c)).toHaveLength(1);
  });

  it('revisão de segurança: um cartão que chega, sai, anda ou é refeito por algo que o usuário não fez renova a trava de todos os Enviar', async () => {
    const second = draft({ id: 'd2', chat: 'Bruno Teste', text: 'Outro texto.' });
    const m = mount({ conn: conn('connected'), drafts: [draft(), second], sends: sendsView() });
    await m.panel.refresh();
    // Acabou de abrir (os cartões chegaram): ignorado.
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m)).toHaveLength(0);
    m.advance(SEND_CLICK_LOCK_MS);
    // Um redesenho sem mudança (o relógio de 30 s) não trava.
    await m.panel.tick();
    const cases: [string, () => void][] = [
      // Uma proposta nova do Claude: o d1 sai e volta no fim (o d2 sobe para debaixo do mouse).
      ['proposta nova', () => m.panel.set({ drafts: [second, draft({ text: 'Texto novo do Claude.' })] })],
      // Um envio saiu: a seção de envios aprovados, acima da lista, encolhe e aparece o aviso de enviada.
      ['envio saiu', () => m.panel.set({ sends: sendsView({ sends: [sendItem()] }) })],
      ['aviso de enviada', () => m.panel.set({ sends: sendsView({ lastSend: { chat: 'Fulana Teste', ok: true, at: NOW }, today: { day: 'd', count: 1, cap: 50 } }) })],
      // Uma nota no cartão (a janela da hora encheu): os cartões são refeitos e mudam de altura.
      ['nota da hora', () => m.panel.set({ sends: sendsView({ today: { day: 'd', count: 12, cap: 50, hour: { count: 10, cap: 10, freeAt: NOW + 60_000 } } }) })],
      // A conexão caiu (a nota de sem conexão e o porquê do Aceitar).
      ['conexão', () => m.panel.set({ conn: conn('disconnected') })],
    ];
    for (const [name, change] of cases) {
      const before = approvals(m).length;
      change();
      m.buttons('Enviar')[0]!.click();
      await settle();
      m.advance(SEND_CLICK_LOCK_MS - 1);
      m.buttons('Enviar')[0]!.click();
      await settle();
      expect(approvals(m).length, name).toBe(before);
      m.advance(1);
      await m.panel.tick();
      expect(approvals(m).length, name).toBe(before);
    }
    // Passada a trava, sem mudança, o clique aprova o cartão que está lá.
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(approvals(m)).toHaveLength(1);
  });
});

describe('painel: envios aprovados', () => {
  it('lista com estado, contagem regressiva, linha de hoje, parar e Descartar', async () => {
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
        today: { day: '2026-03-12', count: 3, cap: 50, hour: { count: 2, cap: 10 } },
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
    expect(root.querySelector('.today-line')!.textContent).toBe('Desde as 8h: 3 de 50 conversas · última hora: 2 de 10');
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

  it('parada sem nada esperando: não há o que retomar, e o botão só dispensa o aviso', async () => {
    const m = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({ halted: { code: 'CONTACT_EXISTS', message: 'A mensagem saiu; o contato não foi salvo.', at: NOW }, sends: [] }),
    });
    await m.panel.refresh();
    const halt = m.root.querySelector('.halt') as HTMLElement;
    expect(halt.hidden).toBe(false);
    expect(halt.textContent).not.toContain('retomar');
    m.buttons('Entendi')[0]!.click();
    await settle();
    expect(m.sent.some((s) => s.type === PANEL_RESUME_SENDS)).toBe(true);
  });

  it('teto do dia atingido (conversas): faixa; o estado vem de cada envio (conversa nova não sai; a que já recebeu sai)', async () => {
    const m = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({ sends: [sendItem({ dayCapped: true }), sendItem({ id: 's2', chat: 'Bruno Teste', approvedAt: NOW - 1000 })], today: { day: 'd', count: 50, cap: 50, hour: { count: 1, cap: 10 } } }),
    });
    await m.panel.refresh();
    const cap = m.root.querySelector('.cap-banner') as HTMLElement;
    expect(cap.hidden).toBe(false);
    expect(cap.textContent).toBe('Teto diário atingido: 50 de 50 conversas desde as 8h. Mensagens para outras conversas não saem mais até as 8h, quando o ' +
      'dia do envio vira (as aprovadas vencem então; aprove de novo depois, se ainda quiser); as conversas que já receberam desde as 8h continuam.');
    const states = [...m.root.querySelectorAll('.send-state')].map((x) => x.textContent);
    expect(states).toEqual(['Teto do dia atingido: não sai (vence às 8h, quando o dia do envio vira)', 'Sai em ~8 s']);
  });

  it('sessão 4.5: envio segurado pelo limite da hora diz "sai depois de HH:MM"; o seguinte que pode sair não espera por ele', async () => {
    const until = NOW + 25 * 60_000;
    const m = mount({
      conn: conn('connected'), drafts: [],
      sends: sendsView({
        sends: [sendItem({ heldUntil: until }), sendItem({ id: 's2', chat: 'Bruno Teste', approvedAt: NOW - 1000 })],
        today: { day: 'd', count: 12, cap: 50, hour: { count: 10, cap: 10, freeAt: until } },
      }),
    });
    await m.panel.refresh();
    const states = [...m.root.querySelectorAll('.send-state')].map((x) => x.textContent);
    expect(states).toEqual(['Limite de 10 conversas por hora: sai depois de ' + formatWhen(until, NOW), 'Sai em ~8 s']);
    expect(m.root.querySelector('.today-line')!.textContent).toBe('Desde as 8h: 12 de 50 conversas · última hora: 10 de 10');
    expect((m.root.querySelector('.cap-banner') as HTMLElement).hidden).toBe(true);
  });

  it('aviso depois de um envio; sem nada, a seção some', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ lastSend: { chat: 'Fulana Teste', ok: true, verified: true, at: NOW }, today: { day: 'd', count: 1, cap: 50 } }) });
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
    expect(m.root.querySelectorAll('img, script')).toHaveLength(0);
    expect(m.root.querySelector('.send-item .chat')!.textContent).toBe(evil);
    expect(m.root.querySelector('.halt-text')!.textContent).toContain(evil);
    expect(m.root.querySelector('.draft:not(.send-item) .chat')!.textContent).toBe(evil);
  });
});

describe('painel: avisos do texto que vai sair (revisão de segurança)', () => {
  it('sessão 4.5 (desde a 2.7, com emojiConversion): emoticons que o WhatsApp troca por emoji: uma nota no cartão, sem mudar o texto; fora da tabela, nada', () => {
    const w = [emoticonModeNote('Oi <3 tudo :) bem <3', true)];
    expect(w).toEqual(['O WhatsApp troca alguns emoticons por emoji ao digitar ("<3" vira \u{2764}, ":)" vira \u{1F642}): a mensagem sai com o emoji; o texto aqui não muda.']);
    expect(emoticonModeNote('Oi :p tudo :o e >:( bem', true)).toBeNull();
    // Colado numa palavra, sem nota (a troca só é aceita no começo de uma palavra).
    expect(emoticonModeNote('Data:Domingo, f(y) e oi:)', true)).toBeNull();
  });

  it('sessão 2.7: no modo literal (o padrão), a nota diz que os emoticons saem como texto; sem emoticon, nada; demais, um aviso', () => {
    expect(emoticonModeNote('Oi <3 tudo :) bem <3', false)).toBe('Os emoticons saem como texto, como estão aqui (<3 :)): o Zap desfaz a troca por emoji que o WhatsApp faz ao digitar.');
    expect(emoticonModeNote('f(y)', false)).toContain('(y)');
    expect(emoticonModeNote('Oi :p tudo :o e >:( bem', false)).toBeNull();
    expect(sendTextWarnings('Oi <3 tudo :) bem')).toEqual([]);
    const many = ':) '.repeat(LITERAL_EMOTICONS_MAX);
    expect(sendTextWarnings(many + 'fim')).toEqual([]);
    expect(sendTextWarnings(many + ':)').join(' ')).toMatch(/mais de 40 emoticons.*não vai digitar/);
    expect(sendTextWarnings(many + ':)', true)).toEqual([]);
  });

  it('sessão 2.7: o cartão do rascunho e o do envio dizem qual modo vale, e mudam com ele', async () => {
    const text = 'Combinado :)';
    const note = (row: Element) => [...row.querySelectorAll('.emoticon-mode')].map((n) => n.textContent);
    for (const [mode, expected] of [[{}, /saem como texto/], [{ emojiConversion: true as const }, /sai com o emoji/]] as const) {
      const m = mount({ conn: conn('connected'), drafts: [draft({ text, ...mode })], sends: sendsView({ sends: [sendItem({ id: 'e-modo', text, ...mode })] }) });
      await m.panel.refresh();
      for (const row of [m.root.querySelector('.draft:not(.send-item)')!, m.root.querySelector('.send-item')!]) {
        expect(note(row)).toHaveLength(1);
        expect(note(row)[0]).toMatch(expected);
        expect(row.querySelector('.text')!.textContent).toBe(text);
      }
    }
  });

  it('sessão 2.6: listas: nota do marcador para "- "/"* " no começo de uma linha; aviso do item vazio no meio do texto', () => {
    const bullet = 'O WhatsApp mostra "- " e "* " no começo de uma linha como marcador de lista (•).';
    expect(sendTextWarnings('Levar:\n- pão\n* café')).toEqual([bullet]);
    expect(sendTextWarnings('Passos:\n1. um\n2. dois\n\nFim')).toEqual([]);
    expect(sendTextWarnings('a - b e 2*3')).toEqual([]);
    const w = sendTextWarnings('1. um\n2. \n3. três');
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('o Zap não vai digitar este texto');
    expect(sendTextWarnings('Itens:\n1. um\n2. ')).toEqual([]);
  });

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

  it('envio vencido aparece como Venceu, com Voltar aos rascunhos e Descartar', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem({ status: 'failed', error: { code: 'SEND_EXPIRED', message: 'A aprovação venceu sem a mensagem sair; aprove de novo se ainda quiser.' } })] }) });
    await m.panel.refresh();
    const row = m.root.querySelector('.send-item')!;
    expect(row.querySelector('.send-state')!.textContent).toBe('Venceu');
    expect(row.querySelector('.error')!.textContent).toContain('venceu');
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Voltar aos rascunhos', 'Descartar']);
    expect((m.root.querySelector('.halt') as HTMLElement).hidden).toBe(true);
  });

  it('parado sem lugar nos rascunhos (sessão 4.14): diz que não sai e por quê, e o botão passa a "Voltar aos rascunhos"', async () => {
    const why = 'O envio parou: a mensagem não vai sair, mas não voltou aos rascunhos. Já há um rascunho dessa conversa no painel.';
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem()] }) }, (msg) => {
      if (msg.type !== PANEL_CANCEL_SEND) return { ok: true };
      m.setSnap({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem({ status: 'failed', error: { code: 'SEND_STOPPED', message: 'Você parou este envio: a mensagem não saiu.' } })] }) });
      return { ok: false, error: { code: 'BUSY', message: why } };
    });
    await m.panel.refresh();
    m.buttons('Parar: voltar aos rascunhos')[0]!.click();
    await settle();
    const row = m.root.querySelector('.send-item')!;
    expect(row.querySelector('.send-state')!.textContent).toBe('Parado por você: não sai');
    expect([...row.querySelectorAll('.error')].map((x) => x.textContent)).toEqual(['Você parou este envio: a mensagem não saiu.', why]);
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Voltar aos rascunhos', 'Descartar']);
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

  it('sem confirmação, o cartão de conversa nova diz como o contato é achado antes do Enviar, que manda o texto do cartão', async () => {
    const m = mount({ conn: conn('connected'), drafts: [ana()], sends: sendsView() });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    const row = m.root.querySelector('.draft')!;
    const line = row.querySelector('.new-chat-line')!;
    expect(line.textContent).toContain('só segue se achar exatamente um contato salvo com ele');
    const all = [...row.querySelectorAll('.new-chat-line, button')];
    const go = m.buttons('Enviar')[0]!;
    expect(all.indexOf(line)).toBeLessThan(all.indexOf(go));
    go.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'n1', text: 'Oi, Ana! Quero marcar uma consulta.' });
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
    expect(m.root.querySelector('img')).toBeNull();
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
    expect([...row!.querySelectorAll('.actions button')].map((b) => b.textContent)).toEqual(['Enviar', 'Aceitar', 'Editar', 'Descartar']);
  });

  it('sessão 4.5: a nota de emoticon (o WhatsApp troca "<3" pelo coração) aparece também no cartão de um número novo, antes do Enviar', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ text: 'Obrigado pela consulta <3', emojiConversion: true })], sends: sendsView({ newNumbers: { count: 0, cap: 3 } }) });
    await m.panel.refresh();
    const row = m.root.querySelector('.draft')!;
    expect(row.querySelector('.emoticon-mode')!.textContent).toContain('"<3" vira');
    expect(row.querySelector('.text')!.textContent).toBe('Obrigado pela consulta <3');
  });

  it('número do Brasil aparece formatado; perfil sem linha de baixo mostra só o título', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ chat: '+5511999990000', profile: { title: '+55 11 99999-0000' } })], sends: sendsView() });
    await m.panel.refresh();
    expect(m.root.querySelector('.draft .chat')!.textContent).toBe('+55 11 99999-0000');
    expect(newNumberLine('+5511999990000')).toBe('Número: +55 11 99999-0000');
    expect(m.root.querySelector('.new-number-profile')!.textContent).toBe('O WhatsApp mostra: +55 11 99999-0000');
    expect(newNumberProfileLine({ title: 'A', subtitle: 'B' })).toBe('O WhatsApp mostra: A · B');
  });

  it('sem confirmação (sessão 4.5), o cartão mostra o número, o perfil, o aviso e os números novos de hoje antes do Enviar; um clique aprova', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView({ newNumbers: { count: 2, cap: 3 } }) });
    await m.panel.refresh();
    const row = m.root.querySelector('.draft')!;
    const box = row.querySelector('.new-number-box')!;
    expect(box.querySelector('.new-number-number')!.textContent).toBe('Número: +447700900123');
    expect(box.querySelector('.new-number-profile')!.textContent).toBe('O WhatsApp mostra: Clínica Exemplo · Atendimento de segunda a sexta');
    expect(box.querySelector('.new-number-warn')!.textContent).toBe(NEW_NUMBER_WARNING);
    expect(box.querySelector('.new-number-today')!.textContent).toBe('Números novos desde as 8h: 2 de 3');
    // Fora do teto, nenhuma nota de "não sai hoje".
    expect(row.querySelector('.send-note')).toBeNull();
    const go = m.buttons('Enviar')[0]!;
    const all = [...row.querySelectorAll('.new-number-box, .text, button')];
    expect(all.indexOf(box)).toBeLessThan(all.indexOf(go));
    // A trava de cliques vale também na abertura do painel (10e16f2).
    m.advance(SEND_CLICK_LOCK_MS);
    go.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'p1', text: 'Oi, quero marcar uma consulta.' });
    expect(m.root.querySelector('.confirm-send')).toBeNull();
  });

  it('no teto de números novos, o cartão diz que ela não sai hoje (só no rascunho com número); a linha do dia mostra a contagem', async () => {
    const m = mount({
      conn: conn('connected'), drafts: [num(), draft()],
      sends: sendsView({ today: { day: '2026-03-12', count: 4, cap: 50, hour: { count: 1, cap: 10 } }, newNumbers: { count: 3, cap: 3 } }),
    });
    await m.panel.refresh();
    const [row, plain] = [...m.root.querySelectorAll('.draft')];
    expect(row!.querySelector('.new-number-today')!.textContent).toBe('Números novos desde as 8h: 3 de 3');
    expect(row!.querySelector('.send-note')!.textContent).toBe(
      'Teto de números novos atingido (3 envios desde as 8h): se aprovar agora, ela não sai e a aprovação vence às 8h, quando o dia do envio vira.',
    );
    expect(plain!.querySelector('.send-note')).toBeNull();
    expect(sendNotes(sendsView({ newNumbers: { count: 3, cap: 3 } }), conn('connected'), NOW)).toEqual([]);
    expect(m.root.querySelector('.today-line')!.textContent).toBe('Desde as 8h: 4 de 50 conversas · última hora: 1 de 10 · números novos: 3 de 3');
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
    expect(numRow!.querySelector('.send-state')!.textContent).toBe('Teto de números novos atingido: não sai (vence às 8h, quando o dia do envio vira)');
    expect(plainRow!.querySelector('.send-state')!.textContent).toBe('Saindo…');
    expect(plainRow!.querySelector('.new-number-tag')).toBeNull();
  });

  it('o perfil (texto de terceiros) entra só como texto: nenhum elemento criado a partir dele', async () => {
    const evil = { title: 'Clínica <img src=x onerror="alert(1)">', subtitle: '<script>alert(2)</script>' };
    const m = mount({ conn: conn('connected'), drafts: [num({ profile: evil })], sends: sendsView({ sends: [sendItem({ id: 's9', chat: '+447700900456', newNumber: true, profile: evil })] }) });
    await m.panel.refresh();
    expect(m.root.querySelector('img, script')).toBeNull();
    const lines = [...m.root.querySelectorAll('.new-number-profile')].map((l) => l.textContent);
    // O cartão e o item da fila de envios (sem confirmação desde a sessão 4.5).
    expect(lines).toHaveLength(2);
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
    // Sessão 4.7: uma caixa marcada com o nome ("Salvar contato como …").
    expect(row!.querySelector('.save-contact-name')!.textContent).toBe('Salvar contato como ' + NAME);
    expect((row!.querySelector('.save-contact-check') as HTMLInputElement).checked).toBe(true);
    expect(saveContactLine(NAME)).toBe('Ao enviar, salva o contato como: ' + NAME);
    expect(row!.querySelector('.save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    // Sessão 4.7: para não salvar, desmarca a caixa (não descarta mais o rascunho).
    expect(SAVE_CONTACT_SYNC_NOTE).toBe('Ao enviar, salva o contato, que sincroniza com a agenda do celular. Para não salvar, desmarque a caixa.');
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

  it('sem confirmação (sessão 4.5), o bloco do salvar (nome, nota da agenda, aviso) fica no cartão antes do Enviar; um clique aprova', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ saveContact: 'Clínica Exemplo Dentista' })], sends: sendsView({ newNumbers: { count: 0, cap: 3 } }) });
    await m.panel.refresh();
    const row = m.root.querySelector('.draft')!;
    const save = row.querySelector('.save-contact-box')!;
    expect(save.querySelector('.save-contact-name')!.textContent).toBe('Salvar contato como Clínica Exemplo Dentista');
    expect(save.querySelector('.save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    expect(save.querySelector('.save-contact-warn')!.textContent).toBe(SAVE_CONTACT_PROFILE_WARNING);
    const go = m.buttons('Enviar')[0]!;
    const all = [...row.querySelectorAll('.save-contact-box, button')];
    expect(all.indexOf(save)).toBeLessThan(all.indexOf(go));
    // A aprovação leva o id, o texto e (sessão 4.7) a escolha que a caixa mostra; o nome vem da fila do service worker. A trava de
    // cliques vale na abertura.
    m.advance(SEND_CLICK_LOCK_MS);
    go.click();
    await settle();
    expect(m.sent.find((s) => s.type === PANEL_APPROVE_SEND)).toEqual({ type: PANEL_APPROVE_SEND, id: 'p1', text: 'Oi, quero marcar uma consulta.', save: true });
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
    expect(m.root.querySelector('img, script')).toBeNull();
    const lines = [...m.root.querySelectorAll('.save-contact-name')].map((l) => l.textContent);
    // O cartão e o item da fila de envios (sem confirmação desde a sessão 4.5).
    // A fila de envios vem antes dos rascunhos no painel.
    expect(lines).toEqual(['Ao enviar, salva o contato como: ' + evil, 'Salvar contato como ' + evil]);
  });
});

describe('painel: desmarcar o salvar contato no cartão (sessão 4.7)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nomes e perfil inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  const TEXT = 'Oi, quero marcar uma consulta.';
  const num = (over: Partial<DraftEntry> = {}) =>
    draft({ id: 'p1', chat: UK, text: TEXT, newNumber: true, profile: PROFILE, saveContact: NAME, ...over });
  const off = (over: Partial<DraftEntry> = {}) => num({ saveContact: undefined, declinedContact: NAME, ...over });
  function deferred() {
    let resolve!: (v: unknown) => void;
    const p = new Promise((r) => (resolve = r));
    return { p, resolve };
  }
  const check = (root: HTMLElement) => root.querySelector('.save-contact-check') as HTMLInputElement;
  const toggles = (m: ReturnType<typeof mount>) => m.sent.filter((s) => s.type === PANEL_SET_SAVE_CONTACT);

  it('uma caixa de seleção de verdade, com rótulo: marcada com saveContact, desmarcada com declinedContact', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView() });
    await m.panel.refresh();
    const box = check(m.root);
    expect(box.tagName).toBe('INPUT');
    expect(box.type).toBe('checkbox');
    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(false);
    // O rótulo envolve a caixa: o nome acessível é o texto dele.
    expect(box.closest('label')!.textContent).toBe('Salvar contato como ' + NAME);
    expect(saveContactChoiceLabel(NAME)).toBe('Salvar contato como ' + NAME);
    const u = mount({ conn: conn('connected'), drafts: [off()], sends: sendsView() });
    await u.panel.refresh();
    expect(check(u.root).checked).toBe(false);
    expect(check(u.root).closest('label')!.textContent).toBe('Salvar contato como ' + NAME);
  });

  it('desmarcada: diz que o envio não salva; a nota da agenda, o aviso do perfil e a nota do Aceitar só aparecem marcada', async () => {
    const repeats = 'Clínica Exemplo Dentista';
    const m = mount({ conn: conn('connected'), drafts: [off({ declinedContact: repeats })], sends: sendsView() });
    await m.panel.refresh();
    const row = m.root.querySelector('.draft')!;
    expect(row.querySelector('.save-contact-off')!.textContent).toBe(SAVE_CONTACT_OFF_NOTE);
    expect(SAVE_CONTACT_OFF_NOTE).toBe('Ao enviar, não salva o contato.');
    expect(row.querySelector('.save-contact-box')!.classList.contains('is-off')).toBe(true);
    expect(row.querySelector('.save-contact-sync, .save-contact-warn, .save-contact-accept-note, .save-contact-kept-off')).toBeNull();
    expect(m.buttons('Aceitar')[0]!.title).not.toContain('contato');
    const on = mount({ conn: conn('connected'), drafts: [num({ saveContact: repeats })], sends: sendsView() });
    await on.panel.refresh();
    const onRow = on.root.querySelector('.draft')!;
    expect(onRow.querySelector('.save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    expect(onRow.querySelector('.save-contact-warn')!.textContent).toBe(SAVE_CONTACT_PROFILE_WARNING);
    expect(onRow.querySelector('.save-contact-accept-note')!.textContent).toBe(SAVE_CONTACT_ACCEPT_NOTE);
    expect(onRow.querySelector('.save-contact-off')).toBeNull();
  });

  it('desmarcar manda PANEL_SET_SAVE_CONTACT {id, save}; enquanto não responde, a caixa mostra a escolha pedida e ignora cliques, o Enviar fica desligado e o foco fica na caixa', async () => {
    const gate = deferred();
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView() }, (msg) => (msg.type === PANEL_SET_SAVE_CONTACT ? gate.p : { ok: true }));
    await m.panel.refresh();
    const before = check(m.root);
    before.focus();
    before.click();
    await settle();
    expect(toggles(m)).toEqual([{ type: PANEL_SET_SAVE_CONTACT, id: 'p1', save: false }]);
    expect(PANEL_SET_SAVE_CONTACT).toBe('zap:panel:set_save_contact');
    // Revisão da sessão 4.7: esperando, a caixa já mostra desmarcada (com a nota de desmarcada), não o estado antigo.
    const waiting = check(m.root);
    expect(waiting).not.toBe(before);
    expect(waiting.checked).toBe(false);
    expect(waiting.getAttribute('aria-disabled')).toBe('true');
    expect(waiting.disabled).toBe(false);
    expect(document.activeElement).toBe(waiting);
    expect(m.root.querySelector('.draft .save-contact-off')!.textContent).toBe(SAVE_CONTACT_OFF_NOTE);
    expect(m.root.querySelector('.draft .save-contact-sync')).toBeNull();
    expect(m.buttons('Enviar')[0]!.disabled).toBe(true);
    // Outro clique enquanto espera é desfeito e não manda nada.
    waiting.click();
    await settle();
    expect(waiting.checked).toBe(false);
    expect(toggles(m)).toHaveLength(1);
    // O service worker trocou os campos: o painel lê a fila de novo.
    m.setSnap({ conn: conn('connected'), drafts: [off({ updatedAt: NOW })], sends: sendsView() });
    gate.resolve({ ok: true });
    await settle();
    await settle();
    const after = check(m.root);
    expect(after.checked).toBe(false);
    expect(after.disabled).toBe(false);
    expect(after.hasAttribute('aria-disabled')).toBe(false);
    expect(document.activeElement).toBe(after);
    expect(m.root.querySelector('.draft .save-contact-off')!.textContent).toBe(SAVE_CONTACT_OFF_NOTE);
    expect(m.root.querySelector('.draft .text')!.textContent).toBe(TEXT);
    // A linha mudou de altura: a trava do Enviar renova; passada, o Enviar leva a escolha desmarcada.
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(m.sent.filter((s) => s.type === PANEL_APPROVE_SEND)).toEqual([]);
    m.advance(SEND_CLICK_LOCK_MS);
    m.buttons('Enviar')[0]!.click();
    await settle();
    expect(m.sent.filter((s) => s.type === PANEL_APPROVE_SEND)).toEqual([{ type: PANEL_APPROVE_SEND, id: 'p1', text: TEXT, save: false }]);
  });

  it('marcar de novo manda save true; recusado, a linha mostra o erro e a caixa volta ao estado da fila', async () => {
    const m = mount({ conn: conn('connected'), drafts: [off()], sends: sendsView() }, (msg) =>
      msg.type === PANEL_SET_SAVE_CONTACT ? { ok: false, error: { code: 'BUSY', message: 'Esse rascunho está sendo digitado agora; espere o aceite terminar.' } } : { ok: true });
    await m.panel.refresh();
    check(m.root).click();
    await settle();
    await settle();
    expect(toggles(m)).toEqual([{ type: PANEL_SET_SAVE_CONTACT, id: 'p1', save: true }]);
    const row = m.root.querySelector('.draft')!;
    expect(row.querySelector('.error')!.textContent).toBe('Esse rascunho está sendo digitado agora; espere o aceite terminar.');
    expect(check(m.root).checked).toBe(false);
    expect(document.activeElement).toBe(check(m.root));
  });

  it('com o aceite em andamento, a caixa fica desligada', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ status: 'accepting' })], sends: sendsView() });
    await m.panel.refresh();
    expect(check(m.root).disabled).toBe(true);
  });

  it('proposta nova mantida desmarcada (contactKeptOff): o cartão diz isso, com o nome da proposta nova', async () => {
    const m = mount({ conn: conn('connected'), drafts: [off({ declinedContact: 'Consultório Exemplo Oftalmologista', contactKeptOff: true })], sends: sendsView() });
    await m.panel.refresh();
    const note = m.root.querySelector('.save-contact-kept-off')!;
    expect(note.textContent).toBe(SAVE_CONTACT_KEPT_OFF_NOTE);
    expect(SAVE_CONTACT_KEPT_OFF_NOTE).toBe('Proposta nova do Claude: o salvar contato continua desmarcado, como você deixou. Marque a caixa se quiser salvar com este nome.');
    expect(note.getAttribute('role')).toBe('note');
    expect(check(m.root).checked).toBe(false);
    expect(check(m.root).closest('label')!.textContent).toBe('Salvar contato como Consultório Exemplo Oftalmologista');
    // A marca muda a linha (ela é refeita).
    m.setSnap({ conn: conn('connected'), drafts: [off({ declinedContact: 'Consultório Exemplo Oftalmologista' })], sends: sendsView() });
    await m.panel.refresh();
    expect(m.root.querySelector('.save-contact-kept-off')).toBeNull();
  });

  it('o item em "Envios aprovados" de um desmarcado diz que não salva o contato (sem o nome)', async () => {
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [sendItem({ id: 's1', chat: UK, newNumber: true, profile: PROFILE, declinedContact: NAME })] }) });
    await m.panel.refresh();
    const item = m.root.querySelector('.send-item')!;
    expect(item.querySelector('.save-contact-off')!.textContent).toBe(SEND_CONTACT_DECLINED_LINE);
    expect(SEND_CONTACT_DECLINED_LINE).toBe('Não salva o contato (você desmarcou).');
    expect(item.querySelector('.save-contact-name')).toBeNull();
    expect(item.textContent).not.toContain(NAME);
  });

  it('o nome desmarcado entra só como texto', async () => {
    const evil = 'Fulano <img src=x onerror="alert(1)"> Dentista';
    const m = mount({ conn: conn('connected'), drafts: [off({ declinedContact: evil, contactKeptOff: true })], sends: sendsView() });
    await m.panel.refresh();
    expect(m.root.querySelector('img, script')).toBeNull();
    expect(m.root.querySelector('.save-contact-name')!.textContent).toBe('Salvar contato como ' + evil);
  });
});

describe('painel: sem sincronizar com o celular (syncContact false, sessão 4.9)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nomes e perfil inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  const num = (over: Partial<DraftEntry> = {}) =>
    draft({ id: 'p1', chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, profile: PROFILE, saveContact: NAME, ...over });

  it('cartão marcado com o opt-out: a nota diz que salva sem sincronizar (no lugar da nota da agenda); sem o opt-out, a de sempre', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ syncContact: false }), num({ id: 'p2', chat: '+447700900456' })], sends: sendsView() });
    await m.panel.refresh();
    const [noSync, sync] = [...m.root.querySelectorAll('.draft')];
    const note = noSync!.querySelector('.save-contact-sync')!;
    expect(note.textContent).toBe(SAVE_CONTACT_NO_SYNC_NOTE);
    expect(note.classList.contains('save-contact-no-sync')).toBe(true);
    expect(noSync!.querySelectorAll('.save-contact-sync')).toHaveLength(1);
    expect(SAVE_CONTACT_NO_SYNC_NOTE).toBe('Ao enviar, salva o contato, sem sincronizar com o celular, como você pediu. Para não salvar, desmarque a caixa.');
    expect(sync!.querySelector('.save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    expect(sync!.querySelector('.save-contact-no-sync')).toBeNull();
  });

  it('cartão desmarcado com o opt-out: só diz que não salva', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num({ saveContact: undefined, declinedContact: NAME, syncContact: false })], sends: sendsView() });
    await m.panel.refresh();
    const row = m.root.querySelector('.draft')!;
    expect(row.querySelector('.save-contact-off')!.textContent).toBe(SAVE_CONTACT_OFF_NOTE);
    expect(row.querySelector('.save-contact-sync, .save-contact-no-sync')).toBeNull();
  });

  it('o opt-out entra na assinatura do cartão: mudar só ele refaz a nota', async () => {
    const m = mount({ conn: conn('connected'), drafts: [num()], sends: sendsView() });
    await m.panel.refresh();
    expect(m.root.querySelector('.draft .save-contact-sync')!.textContent).toBe(SAVE_CONTACT_SYNC_NOTE);
    m.panel.set({ drafts: [num({ syncContact: false })] });
    expect(m.root.querySelector('.draft .save-contact-sync')!.textContent).toBe(SAVE_CONTACT_NO_SYNC_NOTE);
  });

  it('fila de envios: com saveContact e o opt-out, a linha "Não sincroniza com o celular"; sem ele, nada; mudar só ele refaz o item', async () => {
    const item = (over: Partial<SendEntry> = {}) => sendItem({ id: 's1', chat: UK, newNumber: true, profile: PROFILE, saveContact: NAME, ...over });
    const m = mount({ conn: conn('connected'), drafts: [], sends: sendsView({ sends: [item({ syncContact: false })] }) });
    await m.panel.refresh();
    expect(m.root.querySelector('.send-item .save-contact-name')!.textContent).toBe('Ao enviar, salva o contato como: ' + NAME);
    expect(m.root.querySelector('.send-item .save-contact-no-sync')!.textContent).toBe(SEND_CONTACT_NO_SYNC_LINE);
    expect(SEND_CONTACT_NO_SYNC_LINE).toBe('Não sincroniza com o celular (você pediu).');
    m.panel.set({ sends: sendsView({ sends: [item()] }) });
    expect(m.root.querySelector('.send-item .save-contact-no-sync')).toBeNull();
    // Desmarcado: não salva, então nada de sincronização.
    m.panel.set({ sends: sendsView({ sends: [item({ saveContact: undefined, declinedContact: NAME, syncContact: false })] }) });
    expect(m.root.querySelector('.send-item .save-contact-off')!.textContent).toBe(SEND_CONTACT_DECLINED_LINE);
    expect(m.root.querySelector('.send-item .save-contact-no-sync')).toBeNull();
  });
});

describe('painel: reações (sessão 4.12)', () => {
  const target = { fromMe: false, author: 'Fulana', text: '<b>Oi</b> ❤️', date: '2026-03-12', time: '14:54' };
  const reactionDraft = draft({ id: 'r1', text: '❤️', quote: 'MSG1', reaction: target });
  it('mostra o emoji e a mensagem (como texto) e só "Reagir" e "Descartar"; o clique aprova com o emoji mostrado', async () => {
    const m = mount({ conn: conn('connected'), drafts: [reactionDraft] });
    await m.panel.refresh();
    m.advance(SEND_CLICK_LOCK_MS);
    const row = m.root.querySelector('.draft')!;
    expect(row.textContent).toContain('Reagir com ❤️ a esta mensagem:');
    expect(row.querySelector('.reaction-who')!.textContent).toBe('Fulana · 12/03/2026 14:54');
    expect(row.querySelector('.text')!.textContent).toBe('<b>Oi</b> ❤️');
    expect(row.querySelector('b')).toBeNull();
    const buttons = [...row.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Reagir', 'Descartar']);
    buttons[0]!.click();
    await new Promise((r) => setTimeout(r));
    expect(m.sent.find((x) => x.type === PANEL_APPROVE_SEND)).toMatchObject({ id: 'r1', text: '❤️' });
  });
  it('tirar a reação: o cartão e o botão dizem isso', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft({ text: '❤️', quote: 'MSG1', reaction: { ...target, remove: true } })] });
    await m.panel.refresh();
    expect(m.root.querySelector('.reaction')!.textContent).toContain('Tirar a sua reação ❤️ desta mensagem:');
    expect([...m.root.querySelectorAll('.draft button')].map((b) => b.textContent)).toEqual(['Tirar reação', 'Descartar']);
  });
  it('a minha mensagem e uma mídia sem legenda', async () => {
    const m = mount({ conn: conn('connected'), drafts: [draft({ text: '👍', quote: 'MSG2', reaction: { fromMe: true, text: '', media: 'audio' } })] });
    await m.panel.refresh();
    expect(m.root.querySelector('.reaction')!.textContent).toBe('Reagir com 👍 a esta mensagem:Você[mensagem de voz]');
  });
});
