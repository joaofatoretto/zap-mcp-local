import { DRAFT_QUEUE_MAX } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import type { AcceptReply } from '../src/connection';
import { ACCEPT_LOST, REMARK_SENTENCES, STALE_ACCEPT_MS, acceptFailure, boxWarning, acceptedNotice, createDraftQueue, draftTextProblem, parseDraftState } from '../src/drafts';
import type { DraftState } from '../src/drafts';

// Dados inventados.
const OK_OUTCOME = {
  ok: true as const,
  opened: { name: 'Fulana Teste', opened: true },
  typed: { chat: 'Fulana Teste', typed: 10, lines: 1, bursts: 10, verified: true, durationMs: 900, quoting: false as const },
};

function setup(initial: { drafts?: unknown; lastAccept?: unknown } = {}) {
  let t = 1_000_000;
  let n = 0;
  const saves: DraftState[] = [];
  const queue = createDraftQueue({
    store: { load: async () => initial, save: (s) => void saves.push(JSON.parse(JSON.stringify(s))) },
    now: () => t,
    newId: () => 'id-' + ++n,
  });
  return { queue, saves, tick: (ms: number) => (t += ms), now: () => t };
}

const fulana = { chat: 'Fulana Teste', text: 'Oi, tudo bem?' };

describe('fila de rascunhos: propose', () => {
  it('põe na fila e guarda', async () => {
    const { queue, saves } = setup();
    const r = await queue.propose(fulana);
    expect(r).toEqual({ ok: true, value: { id: 'id-1', chat: 'Fulana Teste', queued: 1 } });
    expect(saves.at(-1)!.drafts).toMatchObject([{ id: 'id-1', chat: 'Fulana Teste', text: 'Oi, tudo bem?', status: 'pending' }]);
  });

  it('normaliza CRLF e recusa texto inválido sem repetir o texto no erro', async () => {
    const { queue } = setup();
    await queue.propose({ chat: 'Fulana Teste', text: 'linha 1\r\nlinha 2' });
    expect((await queue.state()).drafts[0]!.text).toBe('linha 1\nlinha 2');
    for (const bad of [{ chat: 'X', text: '   ' }, { chat: 'X', text: 'segredo\tsegredo' }, { chat: '', text: 'oi' }, { chat: 'X', text: 'oi', extra: 1 }, { chat: 'X', text: 'oi', quote: 'não é id' }]) {
      const r = await queue.propose(bad);
      expect(r).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toContain('segredo');
    }
  });

  it('um por conversa: substitui o pendente ou que falhou da mesma conversa (chat + index)', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    await queue.propose({ chat: 'Fulana Teste', index: 1, text: 'outra homônima' });
    const r = await queue.propose({ ...fulana, text: 'versão nova' });
    expect(r).toEqual({ ok: true, value: { id: 'id-3', chat: 'Fulana Teste', queued: 2, replaced: true } });
    const s = await queue.state();
    expect(s.drafts.map((d) => [d.id, d.text])).toEqual([['id-2', 'outra homônima'], ['id-3', 'versão nova']]);
  });

  it('substituir um que falhou mantém o aviso (status failed e error) no rascunho novo, com keptWarning (sessão 2.5)', async () => {
    const { queue, tick } = setup();
    await queue.propose(fulana);
    const r = await queue.accept('id-1', async () => ({ ok: false, code: 'TIMEOUT' }));
    if (r.ok) await r.value.done;
    const before = (await queue.state()).drafts[0]!;
    expect(before).toMatchObject({ id: 'id-1', status: 'failed', error: { code: 'TIMEOUT' } });
    tick(1000);
    const p = await queue.propose({ ...fulana, text: 'versão nova' });
    expect(p).toEqual({ ok: true, value: { id: 'id-2', chat: 'Fulana Teste', queued: 1, replaced: true, keptWarning: true } });
    const after = (await queue.state()).drafts;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: 'id-2', text: 'versão nova', status: 'failed', error: before.error });
    // O aviso sai só pelo usuário (dismiss); depois disso, uma proposta nova volta a ser pendente, sem keptWarning.
    expect(await queue.dismiss('id-2')).toEqual({ ok: true, value: { dismissed: true } });
    const again = await queue.propose({ ...fulana, text: 'terceira' });
    expect(again).toEqual({ ok: true, value: { id: 'id-3', chat: 'Fulana Teste', queued: 1, replaced: true } });
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'pending' });
    expect((await queue.state()).drafts[0]!.error).toBeUndefined();
  });

  it('substituir um que falhou sem mexer na caixa (CHAT_NOT_FOUND) não leva o aviso: o novo é pendente, sem keptWarning', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    const r = await queue.accept('id-1', async () => ({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'CHAT_NOT_FOUND', message: 'x' }, quote: 'none' } }));
    if (r.ok) await r.value.done;
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'CHAT_NOT_FOUND' } });
    expect(await queue.propose({ ...fulana, text: 'versão nova' })).toEqual({ ok: true, value: { id: 'id-2', chat: 'Fulana Teste', queued: 1, replaced: true } });
    expect((await queue.state()).drafts[0]).toMatchObject({ id: 'id-2', status: 'pending' });
  });

  it('boxWarning: só os avisos de conferir a caixa (sem resposta, digitação interrompida, citação que sobrou, aceite perdido)', () => {
    const quoting = true;
    const reply = (code: string, extra: object = {}): AcceptReply =>
      ({ ok: true, outcome: { ok: false, stage: 'type', error: { code, message: 'x' }, quote: 'none', ...extra } }) as AcceptReply;
    expect(boxWarning(acceptFailure({ ok: false, code: 'TIMEOUT' }, quoting))).toBe(true);
    expect(boxWarning(acceptFailure({ ok: false, code: 'DISCONNECTED' }, quoting))).toBe(true);
    expect(boxWarning(acceptFailure(reply('DRAFT_INTERRUPTED'), quoting))).toBe(true);
    expect(boxWarning(acceptFailure(reply('TIMEOUT', { unknown: true }), quoting))).toBe(true);
    expect(boxWarning(acceptFailure(reply('COMPOSER_NOT_FOUND', { quote: 'left' }), quoting))).toBe(true);
    expect(boxWarning(acceptFailure(reply('CHAT_UNREAD'), quoting))).toBe(false);
    expect(boxWarning(acceptFailure(reply('RATE_LIMITED'), quoting))).toBe(false);
    expect(boxWarning(acceptFailure(reply('DRAFT_EXISTS'), quoting))).toBe(false);
    expect(boxWarning(undefined)).toBe(false);
  });

  it('aceite sem resposta ao abrir uma conversa da lista: a mensagem lembra de conferir a marca de não lida (não numa conversa nova)', () => {
    const open = (newChat: boolean) => acceptFailure(
      { ok: true, outcome: { ok: false, stage: 'open', error: { code: 'TIMEOUT', message: 'x' }, quote: 'none', unknown: true } } as AcceptReply, false, newChat,
    ).message;
    expect(open(false)).toContain('confira se a marca continua');
    expect(open(true)).not.toContain('confira se a marca continua');
  });

  it('conversa em aceite: BUSY', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    let resolve!: (r: AcceptReply) => void;
    await queue.accept('id-1', () => new Promise((r) => (resolve = r)));
    expect(await queue.propose(fulana)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    resolve({ ok: true, outcome: OK_OUTCOME });
  });

  it('cheia: DRAFT_QUEUE_FULL (substituir ainda vale)', async () => {
    const { queue } = setup();
    for (let i = 0; i < DRAFT_QUEUE_MAX; i++) expect((await queue.propose({ chat: 'Conversa ' + i, text: 'oi' })).ok).toBe(true);
    expect(await queue.propose({ chat: 'Mais uma', text: 'oi' })).toMatchObject({ ok: false, error: { code: 'DRAFT_QUEUE_FULL' } });
    expect(await queue.propose({ chat: 'Conversa 3', text: 'de novo' })).toMatchObject({ ok: true, value: { replaced: true, queued: DRAFT_QUEUE_MAX } });
  });
});

describe('fila de rascunhos: editar, descartar e resumo', () => {
  it('edita: valida o texto; um pendente continua pendente; um failed que não mexeu na caixa (CHAT_UNREAD) volta a pendente (sessão 2.5)', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    expect(await queue.edit('id-1', 'texto pendente')).toEqual({ ok: true, value: { edited: true } });
    expect((await queue.state()).drafts[0]).toMatchObject({ text: 'texto pendente', status: 'pending' });
    const r = await queue.accept('id-1', async () => ({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'x' }, quote: 'none' } }));
    if (r.ok) await r.value.done;
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'CHAT_UNREAD' } });
    expect(await queue.edit('id-1', '   ')).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: 'O texto não pode ficar em branco.' } });
    expect(await queue.edit('id-1', 'x'.repeat(4001))).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await queue.edit('id-1', 'texto novo')).toEqual({ ok: true, value: { edited: true } });
    const d = (await queue.state()).drafts[0]!;
    expect(d).toMatchObject({ text: 'texto novo', status: 'pending' });
    expect(d.error).toBeUndefined();
    expect(await queue.edit('nao-existe', 'oi')).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
  });

  it('editar um rascunho que falhou mantém o aviso (status failed e error) e troca só o texto', async () => {
    const { queue, tick } = setup();
    await queue.propose(fulana);
    const r = await queue.accept('id-1', async () => ({ ok: false, code: 'DISCONNECTED' }));
    if (r.ok) await r.value.done;
    const before = (await queue.state()).drafts[0]!;
    expect(before).toMatchObject({ status: 'failed', error: { code: 'EXTENSION_DISCONNECTED' } });
    tick(1000);
    expect(await queue.edit('id-1', 'texto novo')).toEqual({ ok: true, value: { edited: true } });
    const after = (await queue.state()).drafts[0]!;
    expect(after).toMatchObject({ text: 'texto novo', status: 'failed', error: before.error });
    expect(after.updatedAt).toBeGreaterThan(before.updatedAt);
    // Texto inválido continua recusado e não mexe em nada.
    expect(await queue.edit('id-1', '  ')).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect((await queue.state()).drafts[0]).toMatchObject({ text: 'texto novo', status: 'failed' });
  });

  it('dismiss: failed vira pending e perde o erro; pending não muda; accepting é BUSY; inexistente é DRAFT_NOT_FOUND', async () => {
    const { queue, tick, saves } = setup();
    await queue.propose(fulana);
    await queue.propose({ chat: 'Beltrano Silva', text: 'bom dia' });
    const r = await queue.accept('id-1', async () => ({ ok: false, code: 'TIMEOUT' }));
    if (r.ok) await r.value.done;
    await queue.edit('id-1', 'texto novo');
    tick(500);
    const failedAt = (await queue.state()).drafts[0]!.updatedAt;
    expect(await queue.dismiss('id-1')).toEqual({ ok: true, value: { dismissed: true } });
    const d = (await queue.state()).drafts[0]!;
    expect(d).toMatchObject({ id: 'id-1', text: 'texto novo', status: 'pending' });
    expect(d.error).toBeUndefined();
    expect(d.updatedAt).toBeGreaterThan(failedAt);
    expect(saves[saves.length - 1]!.drafts[0]!.status).toBe('pending');
    // Pendente sem aviso: inofensivo, nada muda (nem grava).
    const n = saves.length;
    const pendingAt = (await queue.state()).drafts[1]!.updatedAt;
    tick(500);
    expect(await queue.dismiss('id-2')).toEqual({ ok: true, value: { dismissed: true } });
    expect((await queue.state()).drafts[1]).toMatchObject({ status: 'pending', updatedAt: pendingAt });
    expect(saves).toHaveLength(n);
    expect(await queue.dismiss('nao-existe')).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    expect(await queue.dismiss(42)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    let resolve!: (r: AcceptReply) => void;
    await queue.accept('id-1', () => new Promise((res) => (resolve = res)));
    expect(await queue.dismiss('id-1')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    resolve({ ok: true, outcome: OK_OUTCOME });
  });

  it('aceitar de novo limpa o aviso ao começar e uma falha nova põe o aviso novo', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    const first = await queue.accept('id-1', async () => ({ ok: false, code: 'TIMEOUT' }));
    if (first.ok) await first.value.done;
    await queue.edit('id-1', 'texto novo');
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'TIMEOUT' } });
    let resolve!: (r: AcceptReply) => void;
    const second = await queue.accept('id-1', () => new Promise((res) => (resolve = res)));
    const during = (await queue.state()).drafts[0]!;
    expect(during.status).toBe('accepting');
    expect(during.error).toBeUndefined();
    resolve({ ok: false, code: 'DISCONNECTED' });
    if (second.ok) await second.value.done;
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'EXTENSION_DISCONNECTED' } });
  });

  it('descarta; recusa durante o aceite', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    await queue.propose({ chat: 'Beltrano Silva', text: 'bom dia' });
    let resolve!: (r: AcceptReply) => void;
    await queue.accept('id-1', () => new Promise((r) => (resolve = r)));
    expect(await queue.discard('id-1')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(await queue.edit('id-1', 'outro')).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect(await queue.discard('id-2')).toEqual({ ok: true, value: { discarded: true } });
    expect(await queue.discard('id-2')).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    resolve({ ok: true, outcome: OK_OUTCOME });
  });

  it('resumos sem o texto', async () => {
    const { queue } = setup();
    await queue.propose({ chat: 'Fulana Teste', index: 2, text: 'segredo segredo', quote: 'false_5511900000001@c.us_XYZ1231' });
    const s = await queue.summaries();
    expect(s.drafts).toEqual([{ id: 'id-1', chat: 'Fulana Teste', index: 2, status: 'pending', length: 15, quoting: true, createdAt: 1_000_000, updatedAt: 1_000_000 }]);
    expect(JSON.stringify(s)).not.toContain('segredo');
  });
});

describe('fila de rascunhos: aceite', () => {
  it('manda só o payload, tira da fila no sucesso e guarda lastAccept sem texto', async () => {
    const { queue, saves } = setup();
    await queue.propose({ chat: 'Fulana Teste', text: 'Oi segredo', quote: 'false_5511900000001@c.us_XYZ1231' });
    let sent: unknown;
    const r = await queue.accept('id-1', async (p) => ((sent = p), { ok: true, outcome: { ...OK_OUTCOME, typed: { ...OK_OUTCOME.typed, verified: false } } }));
    expect(r.ok).toBe(true);
    expect(saves.at(-1)!.drafts[0]!.status).toBe('accepting');
    if (r.ok) await r.value.done;
    expect(sent).toEqual({ chat: 'Fulana Teste', text: 'Oi segredo', quote: 'false_5511900000001@c.us_XYZ1231' });
    const s = await queue.state();
    expect(s.drafts).toEqual([]);
    expect(s.lastAccept).toEqual({ chat: 'Fulana Teste', ok: true, verified: false, at: 1_000_000 });
    expect(JSON.stringify(s.lastAccept)).not.toContain('segredo');
  });

  it('remarcação no fim (sessão 2.5): lastAccept guarda o remark (ok, unconfirmed, failed), também numa falha do aceite', async () => {
    const cases: [object, string][] = [
      [{ remarkedUnread: true }, 'ok'],
      [{ remarkedUnread: 'unconfirmed' }, 'unconfirmed'],
      [{ remarkedUnread: false, code: 'MARK_UNREAD_FAILED', message: 'Não consegui.' }, 'failed'],
    ];
    for (const [remark, want] of cases) {
      const { queue } = setup();
      await queue.propose(fulana);
      const r = await queue.accept('id-1', async () => ({ ok: true, outcome: OK_OUTCOME, remark } as AcceptReply));
      if (r.ok) await r.value.done;
      expect((await queue.state()).lastAccept).toEqual({ chat: 'Fulana Teste', ok: true, verified: true, at: 1_000_000, remark: want });
    }
    const { queue } = setup();
    await queue.propose(fulana);
    const failed: AcceptReply = {
      ok: true,
      outcome: { ok: false, stage: 'type', error: { code: 'COMPOSER_NOT_FOUND', message: 'sem caixa' }, quote: 'none', opened: { name: 'Fulana Teste', opened: false, unreadRow: true } },
      remark: { remarkedUnread: false, code: 'CHAT_NOT_FOUND' },
    };
    const r = await queue.accept('id-1', async () => failed);
    if (r.ok) await r.value.done;
    const s = await queue.state();
    expect(s.lastAccept).toEqual({ chat: 'Fulana Teste', ok: false, code: 'COMPOSER_NOT_FOUND', at: 1_000_000, remark: 'failed' });
    expect(s.drafts[0]!.error!.message).toContain(REMARK_SENTENCES.failed);
    // Sem remark: nada muda.
    const plain = setup();
    await plain.queue.propose(fulana);
    const r2 = await plain.queue.accept('id-1', async () => ({ ok: true, outcome: OK_OUTCOME }));
    if (r2.ok) await r2.value.done;
    expect((await plain.queue.state()).lastAccept).not.toHaveProperty('remark');
  });

  it('parseDraftState: o remark do lastAccept só com um valor conhecido', () => {
    expect(parseDraftState({ lastAccept: { chat: 'X', ok: true, at: 5, remark: 'unconfirmed' } }).lastAccept).toEqual({ chat: 'X', ok: true, at: 5, remark: 'unconfirmed' });
    expect(parseDraftState({ lastAccept: { chat: 'X', ok: true, at: 5, remark: 'talvez' } }).lastAccept).toEqual({ chat: 'X', ok: true, at: 5 });
  });

  it('um aceite por vez na fila inteira', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    await queue.propose({ chat: 'Beltrano Silva', text: 'bom dia' });
    let resolve!: (r: AcceptReply) => void;
    const first = await queue.accept('id-1', () => new Promise((r) => (resolve = r)));
    expect(await queue.accept('id-2', async () => ({ ok: true, outcome: OK_OUTCOME }))).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    resolve({ ok: false, code: 'DISCONNECTED' });
    if (first.ok) await first.value.done;
    const d = (await queue.state()).drafts.find((x) => x.id === 'id-1')!;
    expect(d.status).toBe('failed');
    expect(d.error!.code).toBe('EXTENSION_DISCONNECTED');
    expect(d.error!.message).toContain('Confira a caixa');
    expect((await queue.accept('id-2', async () => ({ ok: true, outcome: OK_OUTCOME }))).ok).toBe(true);
  });

  it('falha: status failed com a mensagem por código; send que lança vira DISCONNECTED', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    const r = await queue.accept('id-1', async () => { throw new Error('caiu'); });
    if (r.ok) await r.value.done;
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'EXTENSION_DISCONNECTED' } });
    expect((await queue.state()).lastAccept).toMatchObject({ ok: false, code: 'EXTENSION_DISCONNECTED' });
    expect(await queue.accept('nao-existe', async () => ({ ok: true, outcome: OK_OUTCOME }))).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
  });

  it('um accepting velho que sobrou de um service worker morto vira failed ao carregar', async () => {
    const old = { id: 'a1', chat: 'Fulana Teste', text: 'oi', status: 'accepting', createdAt: 1, updatedAt: 1_000_000 - STALE_ACCEPT_MS - 1 };
    const fresh = { ...old, id: 'a2', chat: 'Beltrano Silva', updatedAt: 1_000_000 - 1000 };
    const { queue, tick } = setup({ drafts: [old, fresh, { lixo: true }], lastAccept: { chat: 'X', ok: true, at: 5 } });
    const s = await queue.state();
    expect(s.drafts.map((d) => [d.id, d.status])).toEqual([['a1', 'failed'], ['a2', 'accepting']]);
    expect(s.drafts[0]!.error!.code).toBe(ACCEPT_LOST);
    expect(s.lastAccept).toEqual({ chat: 'X', ok: true, at: 5 });
    // O mais novo também vira failed quando passar do prazo (ninguém mais vai terminar esse aceite).
    tick(STALE_ACCEPT_MS);
    expect((await queue.state()).drafts[1]!.status).toBe('failed');
  });
});

describe('fila de rascunhos: take e restore (envio aprovado, sessão 4.1)', () => {
  it('take: só pending/failed e só com o texto idêntico; tira da fila e devolve a entrada', async () => {
    const { queue } = setup();
    await queue.propose({ chat: 'Fulana Teste', text: 'Oi segredo' });
    const changed = await queue.take('id-1', 'Oi segredo!');
    expect(changed).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } });
    expect(JSON.stringify(changed)).not.toContain('segredo');
    expect(await queue.take('id-1', 5)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await queue.take('nao-existe', 'x')).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    const r = await queue.take('id-1', 'Oi segredo');
    expect(r).toMatchObject({ ok: true, value: { id: 'id-1', chat: 'Fulana Teste', text: 'Oi segredo', status: 'pending' } });
    expect((await queue.state()).drafts).toEqual([]);
  });

  it('take de um rascunho sendo aceito: BUSY', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
    await queue.accept('id-1', () => new Promise(() => {}));
    expect(queue.busy()).toBe(true);
    expect(await queue.take('id-1', fulana.text)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
  });

  it('restore: volta como pending com o mesmo id; conversa com rascunho ou fila cheia: erro', async () => {
    const { queue } = setup();
    const entry = { id: 'x1', chat: 'Fulana Teste', text: 'oi', quote: 'false_5511900000001@c.us_XYZ1231', status: 'failed' as const, createdAt: 5, updatedAt: 6 };
    expect(await queue.restore(entry)).toEqual({ ok: true, value: { restored: true } });
    expect((await queue.state()).drafts).toEqual([{ id: 'x1', chat: 'Fulana Teste', text: 'oi', quote: entry.quote, status: 'pending', createdAt: 5, updatedAt: 1_000_000 }]);
    expect(await queue.restore({ ...entry, id: 'x2' })).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    const full = setup();
    for (let i = 0; i < DRAFT_QUEUE_MAX; i++) await full.queue.propose({ chat: 'Conversa ' + i, text: 'oi' });
    expect(await full.queue.restore({ ...entry, chat: 'Outra' })).toMatchObject({ ok: false, error: { code: 'DRAFT_QUEUE_FULL' } });
  });

  it('aceite com um envio saindo: BUSY (aceite e envio nunca correm juntos)', async () => {
    let sending = true;
    const queue = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, newId: () => 'id-1', sendBusy: () => sending });
    await queue.propose(fulana);
    expect(await queue.accept('id-1', async () => ({ ok: true, outcome: OK_OUTCOME }))).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    expect((await queue.state()).drafts[0]!.status).toBe('pending');
    sending = false;
    expect((await queue.accept('id-1', async () => ({ ok: true, outcome: OK_OUTCOME }))).ok).toBe(true);
  });
});

describe('acceptFailure', () => {
  const out = (code: string, extra: Record<string, unknown> = {}): AcceptReply => ({
    ok: true, outcome: { ok: false, stage: 'open', error: { code, message: 'mensagem da bridge' }, quote: 'none', ...extra } as never,
  });
  it('mensagens por código', () => {
    expect(acceptFailure(out('CHAT_UNREAD'), false).message).toMatch(/não lidas.*Abra e leia você mesmo/);
    expect(acceptFailure(out('DRAFT_EXISTS'), false).message).toMatch(/Já há texto seu na caixa/);
    expect(acceptFailure(out('QUOTE_PENDING'), false).message).toMatch(/citação/);
    expect(acceptFailure(out('RATE_LIMITED'), false).message).toBe('Limite de ritmo: mensagem da bridge');
    expect(acceptFailure(out('CHAT_NOT_FOUND'), false).message).toMatch(/não está na lista/);
    expect(acceptFailure(out('CHAT_AMBIGUOUS'), false).message).toMatch(/mais de uma conversa/);
    // Sessão 4.6: numa conversa nova não há index a pedir; a mensagem é a da conferência pela pesquisa.
    const amb = acceptFailure(out('CHAT_AMBIGUOUS'), false, true).message;
    expect(amb).toMatch(/^Conversa nova: a pesquisa da lista do WhatsApp mostrou mais de uma conversa com esse nome.*nada foi aberto\. Nada foi digitado\. Se a conversa com o contato já existe, abra-a você mesmo/);
    expect(amb).not.toContain('index');
    expect(acceptFailure(out('TAB_HIDDEN'), false, true)).toEqual({ code: 'TAB_HIDDEN', message: 'mensagem da bridge' });
    expect(acceptFailure(out('DRAFT_INTERRUPTED', { stage: 'type' }), false).message).toMatch(/parte do texto/);
    expect(acceptFailure(out('TIMEOUT', { stage: 'type', unknown: true }), false).message).toMatch(/parte do texto/);
    expect(acceptFailure(out('MESSAGE_NOT_FOUND', { stage: 'quote' }), true).message).toMatch(/mensagem citada não está na tela/);
    expect(acceptFailure(out('COMPOSER_NOT_FOUND'), false)).toEqual({ code: 'COMPOSER_NOT_FOUND', message: 'mensagem da bridge' });
    expect(acceptFailure(out('DRAFT_NOT_STARTED', { stage: 'type', quote: 'left' }), true).message).toMatch(/Ficou uma citação na caixa/);
    expect(acceptFailure(out('TIMEOUT', { stage: 'quote', unknown: true, quote: 'maybe_left' }), true).message).toMatch(/Ficou uma citação/);
    expect(acceptFailure({ ok: false, code: 'TIMEOUT' }, false).code).toBe('TIMEOUT');
    expect(acceptFailure({ ok: false, code: 'NOT_CONNECTED' }, false).message).toMatch(/nada foi feito/);
  });
  it('aviso de sucesso', () => {
    expect(acceptedNotice({ chat: 'Fulana Teste', ok: true, verified: true, at: 1 })).toMatch(/caixa de "Fulana Teste".*nada foi enviado/);
    expect(acceptedNotice({ chat: 'Fulana Teste', ok: true, verified: false, at: 1 })).toMatch(/confira o texto antes de enviar/);
    // Sessão 2.5: a frase sobre a marca de não lida vem depois.
    const ok = acceptedNotice({ chat: 'Fulana Teste', ok: true, verified: true, at: 1, remark: 'ok' });
    expect(ok.endsWith(' A conversa continua marcada como não lida.')).toBe(true);
    expect(acceptedNotice({ chat: 'Fulana Teste', ok: true, at: 1, remark: 'unconfirmed' })).toContain('segundo plano não deu para confirmar');
    expect(acceptedNotice({ chat: 'Fulana Teste', ok: true, at: 1, remark: 'failed' })).toContain('não consegui devolver a marca');
    expect(acceptedNotice({ chat: 'Fulana Teste', ok: true, at: 1 })).not.toContain('não lida');
  });
  it('falha do aceite com remark: a frase da marca vai no fim da mensagem', () => {
    const outcome = { ok: false as const, stage: 'type' as const, error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'none' as const };
    expect(acceptFailure({ ok: true, outcome, remark: { remarkedUnread: true } }, false).message).toMatch(/Já há texto.* A conversa continua marcada como não lida\.$/);
    expect(acceptFailure({ ok: true, outcome, remark: { remarkedUnread: 'unconfirmed' } }, false).message).toContain(REMARK_SENTENCES.unconfirmed);
    expect(acceptFailure({ ok: true, outcome }, false).message).not.toContain('marcada como não lida');
  });
  it('draftTextProblem', () => {
    expect(draftTextProblem('oi')).toBeNull();
    expect(draftTextProblem('')).toMatch(/branco/);
    expect(draftTextProblem('a\tb')).toMatch(/controle/);
    expect(draftTextProblem('a'.repeat(4001))).toMatch(/4000/);
  });
});

describe('conversa nova com um contato salvo (newChat, sessão 4.2)', () => {
  const ana = { chat: 'Ana Exemplo', text: 'Oi, Ana! Aqui é da clínica inventada.', newChat: true as const };
  const out = (code: string): AcceptReply => ({ ok: true, outcome: { ok: false, stage: 'open', error: { code, message: 'contagem 2' }, quote: 'none' } });

  it('propose guarda newChat; o resumo (list_drafts) mostra newChat: true sem o texto; sem newChat, nada muda', async () => {
    const { queue, saves } = setup();
    expect(await queue.propose(ana)).toEqual({ ok: true, value: { id: 'id-1', chat: 'Ana Exemplo', queued: 1 } });
    await queue.propose({ chat: 'Bruno Teste', text: 'bom dia' });
    expect(saves.at(-1)!.drafts[0]).toMatchObject({ id: 'id-1', chat: 'Ana Exemplo', newChat: true, status: 'pending' });
    const s = await queue.summaries();
    expect(s.drafts[0]).toEqual({ id: 'id-1', chat: 'Ana Exemplo', status: 'pending', length: ana.text.length, quoting: false, newChat: true, createdAt: 1_000_000, updatedAt: 1_000_000 });
    expect(s.drafts[1]).not.toHaveProperty('newChat');
    expect(JSON.stringify(s)).not.toContain('clínica');
  });

  it('propose com newChat e index, quote, número, @ ou newChat false: BAD_REQUEST, nada na fila', async () => {
    const { queue } = setup();
    for (const bad of [
      { ...ana, index: 1 }, { ...ana, quote: 'false_5511900000001@c.us_XYZ1231' }, { ...ana, chat: '+55 (11) 9999-0000' }, { ...ana, chat: '12345' },
      { ...ana, chat: '@ana' }, { ...ana, newChat: false }, { ...ana, chat: 'Ana 123456' },
    ]) {
      const r = await queue.propose(bad);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toContain('clínica');
    }
    expect((await queue.state()).drafts).toEqual([]);
  });

  it('um rascunho por conversa: uma proposta com newChat para o mesmo nome substitui a pendente sem newChat (e vice-versa)', async () => {
    const { queue } = setup();
    await queue.propose({ chat: 'Ana Exemplo', text: 'versão da lista' });
    expect(await queue.propose(ana)).toEqual({ ok: true, value: { id: 'id-2', chat: 'Ana Exemplo', queued: 1, replaced: true } });
    expect((await queue.state()).drafts).toMatchObject([{ id: 'id-2', newChat: true }]);
    expect(await queue.propose({ chat: 'Ana Exemplo', text: 'de novo pela lista' })).toMatchObject({ ok: true, value: { replaced: true } });
    expect((await queue.state()).drafts[0]).not.toHaveProperty('newChat');
    // Uma homônima com index é outra conversa: não é substituída.
    await queue.propose({ chat: 'Ana Exemplo', index: 1, text: 'homônima' });
    expect(await queue.propose(ana)).toMatchObject({ ok: true, value: { replaced: true, queued: 2 } });
  });

  it('aceite: o payload leva newChat (sem index nem quote)', async () => {
    const { queue } = setup();
    await queue.propose(ana);
    let sent: unknown;
    const r = await queue.accept('id-1', async (p) => ((sent = p), { ok: true, outcome: OK_OUTCOME }));
    if (r.ok) await r.value.done;
    expect(sent).toEqual({ chat: 'Ana Exemplo', text: ana.text, newChat: true });
  });

  it('aceite que falha na pesquisa do contato: failed com a mensagem própria (nada aberto nem digitado, conferir o nome)', async () => {
    const { queue } = setup();
    await queue.propose(ana);
    const r = await queue.accept('id-1', async () => out('CONTACT_NOT_FOUND'));
    if (r.ok) await r.value.done;
    const d = (await queue.state()).drafts[0]!;
    expect(d).toMatchObject({ status: 'failed', newChat: true, error: { code: 'CONTACT_NOT_FOUND' } });
    expect(d.error!.message).toContain('nada foi aberto');
    expect(d.error!.message).toContain('Nada foi digitado');
    expect((await queue.summaries()).drafts[0]).toMatchObject({ newChat: true, error: 'CONTACT_NOT_FOUND' });
  });

  it('acceptFailure: CONTACT_NOT_FOUND, CONTACT_AMBIGUOUS, CONTACT_SEARCH_FAILED e o CHAT_UNREAD de conversa nova', () => {
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS']) {
      const m = acceptFailure(out(code), false, true);
      expect(m.code).toBe(code);
      expect(m.message).toContain('nada foi aberto');
      expect(m.message).toContain('Nada foi digitado');
      expect(m.message).toContain('como o contato está salvo no celular');
      expect(m.message).toContain('proposta nova com o nome exato');
      expect(m.message).toContain('número não salvo não vale aqui');
      // Nunca repete a mensagem da extensão (que só tem contagens, mas é o formato das outras).
      expect(m.message).not.toContain('contagem 2');
    }
    expect(acceptFailure(out('CONTACT_AMBIGUOUS'), false, true).message).toContain('mais de um contato');
    expect(acceptFailure(out('CONTACT_NOT_FOUND'), false, true).message).toContain('nenhum contato salvo');
    const search = acceptFailure(out('CONTACT_SEARCH_FAILED'), false, true);
    expect(search.message).toMatch(/nada foi aberto.*Nada foi digitado/);
    expect(search.message).toContain('tente de novo');
    // Os códigos valem mesmo sem saber que era conversa nova (outra versão da fila).
    expect(acceptFailure(out('CONTACT_NOT_FOUND'), false).message).toContain('nenhum contato salvo');
    expect(acceptFailure(out('CHAT_UNREAD'), false, true).message).toMatch(/Já existe uma conversa com esse nome, com mensagens não lidas; ela não foi aberta/);
    expect(acceptFailure(out('CHAT_UNREAD'), false).message).toMatch(/^A conversa tem mensagens não lidas/);
  });

  it('take e restore preservam newChat; um newChat estragado no storage é descartado (nunca vira conversa da lista)', async () => {
    const { queue } = setup();
    await queue.propose(ana);
    const t = await queue.take('id-1', ana.text);
    expect(t).toMatchObject({ ok: true, value: { id: 'id-1', newChat: true } });
    if (t.ok) expect(await queue.restore({ ...t.value, status: 'failed' })).toEqual({ ok: true, value: { restored: true } });
    expect((await queue.state()).drafts).toMatchObject([{ id: 'id-1', newChat: true, status: 'pending' }]);
    const base = { chat: 'Ana Exemplo', text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1 };
    const loaded = setup({ drafts: [
      { ...base, id: 'a1', newChat: true }, { ...base, id: 'a2', newChat: 'sim' }, { ...base, id: 'a3', newChat: false },
      { ...base, id: 'a4', newChat: true, chat: '+55 (11) 9999-0000' }, { ...base, id: 'a5', newChat: true, index: 1 }, { ...base, id: 'a6', chat: 'Bruno Teste' },
    ] });
    const s = await loaded.queue.state();
    expect(s.drafts.map((d) => [d.id, d.newChat])).toEqual([['a1', true], ['a6', undefined]]);
  });
});
