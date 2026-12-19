import { DRAFT_TEXT_MAX } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';
import { acceptedNotice, draftTextProblem } from './drafts';
import type { DraftEntry, LastAccept } from './drafts';
import { PANEL_ACCEPT, PANEL_DISCARD, PANEL_EDIT, PANEL_GET } from './panelapi';
import type { ConnStatusRecord, PanelReply, PanelSnapshot } from './panelapi';

/**
 * Render e estado do painel lateral (sessão 2.3), separados do chrome.* para testar com jsdom. Todo conteúdo (nomes de conversas,
 * textos, mensagens de erro) entra só por textContent e createElement: nada vira HTML, e nenhum atributo vem de dado.
 */

export interface PanelApi {
  /** chrome.runtime.sendMessage para o service worker. */
  send(message: unknown): Promise<unknown>;
  /** chrome.runtime.openOptionsPage. */
  openOptions(): void;
  now?(): number;
}

export type StatusTone = 'ok' | 'busy' | 'warn' | 'bad';
export interface StatusView {
  tone: StatusTone;
  label: string;
  detail?: string;
  /** Mostra o atalho para as opções (token). */
  options?: boolean;
}

/** O cabeçalho do painel para cada estado da conexão. */
export function describeStatus(conn: ConnStatusRecord | null): StatusView {
  switch (conn?.state) {
    case 'connected':
      return { tone: 'ok', label: 'Conectado' };
    case 'idle':
    case 'connecting':
    case 'authenticating':
      return { tone: 'busy', label: 'Conectando…' };
    case 'disconnected':
      return { tone: 'warn', label: 'Desconectado', detail: 'A bridge não respondeu; a extensão tenta de novo sozinha. Ela está rodando no WSL (pnpm bridge)?' };
    case 'auth_failed':
      return { tone: 'bad', label: 'Token inválido', detail: 'A bridge recusou o token. Cole nas opções o token de ~/.config/zap/token.', options: true };
    case 'no_token':
      return { tone: 'bad', label: 'Sem token', detail: 'Salve nas opções o token da bridge (~/.config/zap/token).', options: true };
    case 'replaced':
      return { tone: 'warn', label: 'Substituída', detail: 'Outra instância da extensão (outro perfil ou janela do Chrome) assumiu a conexão; esta tenta de novo em 5 minutos.' };
    default:
      return { tone: 'warn', label: 'Sem notícia', detail: 'O service worker da extensão ainda não respondeu.' };
  }
}

/** Hora curta (e o dia, se não for hoje). */
export function formatWhen(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString()
    ? time
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + time;
}

/** Quantos caracteres conta o limite (como o schema: CRLF vira uma quebra). */
export const draftLength = (text: string): number => text.replace(/\r\n?/g, '\n').length;

/** Aviso de sucesso fica visível por este tempo depois do aceite (ou até o usuário fechar). */
export const NOTICE_TTL_MS = 15 * 60_000;

const NOT_CONNECTED_REASON = 'Sem conexão com a bridge: aceitar fica desligado até conectar.';
const BUSY_REASON = 'Outro rascunho está sendo digitado; espere ele terminar.';

interface UiState {
  editing: { id: string; text: string; error?: string } | null;
  confirmDiscard: string | null;
  /** Clicou em Aceitar e o service worker ainda não respondeu. */
  starting: string | null;
  /** Erro de uma ação do painel (o service worker recusou), por rascunho. */
  rowErrors: Map<string, string>;
  dismissedAt: number;
  /** O rascunho em edição sumiu da fila (aceito pela bridge, descartado ou substituído por uma proposta nova do Claude). */
  lostEdit: boolean;
}

export interface PanelController {
  set(data: Partial<PanelSnapshot>): void;
  /** Pede a fila e o status ao service worker. */
  refresh(): Promise<void>;
  /** Relógio do painel: refaz a hora e o aviso; com um aceite em andamento, pede a fila (o service worker varre aceites perdidos). */
  tick(): Promise<void>;
}

const isReply = (v: unknown): v is PanelReply => typeof v === 'object' && v !== null && typeof (v as { ok?: unknown }).ok === 'boolean';
const replyError = (v: unknown): string | null =>
  !isReply(v) ? 'O service worker não respondeu; tente de novo.' : v.ok ? null : (v as { error: ProtocolError }).error.message;

export function createPanel(doc: Document, root: HTMLElement, api: PanelApi): PanelController {
  const now = () => (api.now ? api.now() : Date.now());
  let data: PanelSnapshot = { conn: null, drafts: [] };
  const ui: UiState = { editing: null, confirmDiscard: null, starting: null, rowErrors: new Map(), dismissedAt: 0, lostEdit: false };

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const button = (label: string, cls: string, onClick: () => void): HTMLButtonElement => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  // Esqueleto fixo: cabeçalho, aviso, lista e rodapé.
  const header = el('header', 'status');
  const dot = el('span', 'dot');
  const statusLabel = el('span', 'status-label');
  const since = el('span', 'status-since');
  const statusLine = el('div', 'status-line');
  statusLine.append(dot, statusLabel, since);
  const statusDetail = el('p', 'status-detail');
  const optionsBtn = button('Abrir as opções', 'linklike', () => api.openOptions());
  header.append(statusLine, statusDetail);

  const notice = el('div', 'notice');
  notice.setAttribute('role', 'status');
  const noticeText = el('p', 'notice-text');
  notice.append(noticeText, button('Ok', 'notice-close', () => {
    ui.dismissedAt = data.lastAccept?.at ?? now();
    render();
  }));

  const listHead = el('div', 'list-head');
  const listTitle = el('h2', 'list-title', 'Rascunhos');
  const listCount = el('span', 'list-count');
  listTitle.append(' ', listCount);
  const listHint = el('p', 'list-hint', 'Proposto pelo Claude: revise antes de aceitar');
  const blockLine = el('p', 'block-line');
  const lostLine = el('p', 'lost-line', 'O rascunho que você editava saiu da fila (aceito, descartado ou trocado por uma proposta nova do Claude); a edição não foi salva.');
  listHead.append(listTitle, listHint, blockLine);
  const list = el('div', 'list');
  const empty = el('p', 'empty', 'Nenhum rascunho na fila. Peça ao Claude para propor respostas.');
  const footer = el('footer', 'foot', 'Aceitar põe o texto na caixa da conversa em ritmo humano. Nada é enviado: você revisa e aperta Enter no WhatsApp.');
  const main = el('main', 'body');
  main.append(notice, lostLine, listHead, list, empty);
  root.replaceChildren(header, main, footer);

  /**
   * Os nós de cada rascunho, pelo id, com a assinatura do que mostram (só refaz o que mudou: não perde o foco de quem edita).
   * refresh: atualiza por dentro uma linha que não foi refeita (o erro do editor).
   */
  const rows = new Map<string, { node: HTMLElement; sig: string; refresh?: () => void }>();
  /** O editor aberto registra aqui como se atualizar. */
  let editorRefresh: (() => void) | undefined;

  function acceptBlock(): string | null {
    if (data.conn?.state !== 'connected') return NOT_CONNECTED_REASON;
    if (ui.starting !== null || data.drafts.some((d) => d.status === 'accepting')) return BUSY_REASON;
    return null;
  }

  async function act(id: string, message: unknown): Promise<boolean> {
    let reply: unknown;
    try {
      reply = await api.send(message);
    } catch {
      reply = undefined;
    }
    const problem = replyError(reply);
    if (problem === null) ui.rowErrors.delete(id);
    else ui.rowErrors.set(id, problem);
    return problem === null;
  }

  async function accept(d: DraftEntry): Promise<void> {
    if (acceptBlock() !== null) return;
    ui.starting = d.id;
    ui.lostEdit = false;
    ui.rowErrors.delete(d.id);
    render();
    await act(d.id, { type: PANEL_ACCEPT, id: d.id });
    ui.starting = null;
    await refresh();
  }

  async function saveEdit(id: string): Promise<void> {
    const editing = ui.editing;
    if (!editing || editing.id !== id) return;
    const problem = draftTextProblem(editing.text);
    if (problem) {
      editing.error = problem;
      render();
      return;
    }
    if (await act(id, { type: PANEL_EDIT, id, text: editing.text })) {
      if (ui.editing?.id === id) ui.editing = null;
    } else if (ui.editing?.id === id) {
      ui.editing.error = ui.rowErrors.get(id);
      ui.rowErrors.delete(id);
    }
    await refresh();
  }

  async function discard(id: string): Promise<void> {
    ui.confirmDiscard = null;
    ui.lostEdit = false;
    await act(id, { type: PANEL_DISCARD, id });
    await refresh();
  }

  function buildEditor(d: DraftEntry): HTMLElement {
    const editing = ui.editing!;
    const box = el('div', 'editor');
    const area = el('textarea', 'editor-text');
    area.value = editing.text;
    area.rows = Math.min(12, Math.max(4, editing.text.split('\n').length + 1));
    area.spellcheck = true;
    const meta = el('div', 'editor-meta');
    const counter = el('span', 'counter');
    const problemEl = el('span', 'editor-problem');
    problemEl.setAttribute('aria-live', 'polite');
    meta.append(problemEl, counter);
    const save = button('Salvar', 'btn primary', () => void saveEdit(d.id));
    const cancel = button('Cancelar', 'btn', () => {
      ui.editing = null;
      render();
    });
    const update = (): void => {
      const n = draftLength(area.value);
      counter.textContent = n + ' / ' + DRAFT_TEXT_MAX;
      counter.classList.toggle('over', n > DRAFT_TEXT_MAX);
      const problem = draftTextProblem(area.value);
      problemEl.textContent = editing.error ?? problem ?? '';
      save.disabled = problem !== null;
    };
    area.addEventListener('input', () => {
      editing.text = area.value;
      delete editing.error;
      update();
    });
    update();
    editorRefresh = update;
    const actions = el('div', 'actions');
    actions.append(save, cancel);
    box.append(area, meta, actions);
    return box;
  }

  function buildRow(d: DraftEntry, block: string | null): HTMLElement {
    const accepting = d.status === 'accepting' || ui.starting === d.id;
    const row = el('article', 'draft' + (d.status === 'failed' ? ' is-failed' : '') + (accepting ? ' is-accepting' : ''));
    const head = el('div', 'draft-head');
    const chat = el('span', 'chat', d.chat);
    head.append(chat);
    if (d.index !== undefined) head.append(el('span', 'chat-index', 'nº ' + (d.index + 1)));
    const when = el('time', 'when', formatWhen(d.createdAt, now()));
    head.append(when);
    row.append(head);
    if (d.quote !== undefined) row.append(el('p', 'reply-tag', '↩ Responde a uma mensagem'));

    const editing = ui.editing?.id === d.id;
    if (editing) {
      row.append(buildEditor(d));
      return row;
    }
    row.append(el('div', 'text', d.text));
    const rowError = ui.rowErrors.get(d.id);
    if (d.status === 'failed' && d.error) {
      const box = el('p', 'error', d.error.message);
      box.setAttribute('role', 'alert');
      row.append(box);
    }
    if (rowError) {
      const box = el('p', 'error', rowError);
      box.setAttribute('role', 'alert');
      row.append(box);
    }
    const actions = el('div', 'actions');
    if (accepting) {
      const typing = el('span', 'typing', 'Digitando…');
      typing.setAttribute('role', 'status');
      actions.append(typing);
    } else if (ui.confirmDiscard === d.id) {
      actions.append(
        el('span', 'confirm', 'Descartar este rascunho?'),
        button('Descartar', 'btn danger', () => void discard(d.id)),
        button('Manter', 'btn', () => {
          ui.confirmDiscard = null;
          render();
        }),
      );
    } else {
      const acceptBtn = button('Aceitar', 'btn primary', () => void accept(d));
      if (block !== null) {
        acceptBtn.disabled = true;
        acceptBtn.title = block;
      }
      actions.append(
        acceptBtn,
        button('Editar', 'btn', () => {
          ui.editing = { id: d.id, text: d.text };
          ui.confirmDiscard = null;
          ui.lostEdit = false;
          render();
        }),
        button('Descartar', 'btn quiet', () => {
          ui.confirmDiscard = d.id;
          render();
        }),
      );
    }
    row.append(actions);
    return row;
  }

  function renderStatus(): void {
    const view = describeStatus(data.conn);
    header.className = 'status tone-' + view.tone;
    statusLabel.textContent = view.label;
    since.textContent = data.conn ? 'desde ' + formatWhen(data.conn.since, now()) : '';
    statusDetail.textContent = view.detail ?? '';
    statusDetail.hidden = !view.detail;
    if (view.options) statusDetail.append(' ', optionsBtn);
  }

  function renderNotice(): void {
    const last: LastAccept | undefined = data.lastAccept;
    const show = !!last && last.ok && last.at > ui.dismissedAt && now() - last.at < NOTICE_TTL_MS;
    notice.hidden = !show;
    notice.className = 'notice' + (last?.verified === false ? ' notice-warn' : '');
    noticeText.textContent = show && last ? acceptedNotice(last) : '';
  }

  function renderList(): void {
    const block = acceptBlock();
    listCount.textContent = data.drafts.length ? String(data.drafts.length) : '';
    blockLine.textContent = data.drafts.length && block === NOT_CONNECTED_REASON ? block : '';
    blockLine.hidden = blockLine.textContent === '';
    empty.hidden = data.drafts.length > 0;
    listHead.hidden = data.drafts.length === 0;
    // Primeiro tira o que saiu da fila: assim as linhas que ficam não precisam mudar de lugar (mover um nó tira o foco dele).
    const seen = new Set(data.drafts.map((d) => d.id));
    for (const [id, entry] of rows) {
      if (seen.has(id)) continue;
      entry.node.remove();
      rows.delete(id);
      ui.rowErrors.delete(id);
      if (ui.editing?.id === id) {
        ui.editing = null;
        ui.lostEdit = true;
      }
      if (ui.confirmDiscard === id) ui.confirmDiscard = null;
    }
    lostLine.hidden = !ui.lostEdit;
    let cursor: ChildNode | null = list.firstChild;
    for (const d of data.drafts) {
      const editing = ui.editing?.id === d.id;
      // O erro do editor não entra: ele se atualiza por dentro (refazer a linha tiraria o foco de quem digita).
      const sig = JSON.stringify([
        d.status, d.chat, d.index, d.quote, d.text, d.error, d.createdAt, editing, ui.confirmDiscard === d.id,
        editing ? null : block, ui.starting === d.id, ui.rowErrors.get(d.id) ?? null,
      ]);
      let entry = rows.get(d.id);
      if (!entry || entry.sig !== sig) {
        editorRefresh = undefined;
        const node = buildRow(d, block);
        if (entry) {
          if (entry.node === cursor) cursor = cursor.nextSibling;
          entry.node.remove();
        }
        entry = { node, sig, ...(editing && editorRefresh ? { refresh: editorRefresh } : {}) };
        rows.set(d.id, entry);
      } else {
        entry.refresh?.();
      }
      // Só move o que estiver fora do lugar.
      if (entry.node !== cursor) list.insertBefore(entry.node, cursor);
      cursor = entry.node.nextSibling;
    }
  }

  function render(): void {
    renderStatus();
    renderNotice();
    renderList();
  }

  async function refresh(): Promise<void> {
    let reply: unknown;
    try {
      reply = await api.send({ type: PANEL_GET });
    } catch {
      reply = undefined;
    }
    if (isReply(reply) && reply.ok && reply.snapshot) data = reply.snapshot;
    render();
  }

  render();
  return {
    set(next) {
      data = { ...data, ...next };
      render();
    },
    refresh,
    async tick() {
      if (data.drafts.some((d) => d.status === 'accepting') && ui.starting === null) await refresh();
      else render();
    },
  };
}
