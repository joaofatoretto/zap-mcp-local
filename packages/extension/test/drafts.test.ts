import { DRAFT_QUEUE_MAX, DRAFT_TYPED_CLEARED, draftSummarySchema } from '@zap/shared';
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
    // Sessão 4.5: a mensagem da extensão (motivo e contagens) vai junto; se ela já apagou o que digitou, não manda conferir a caixa.
    const cleared = 'Parei a digitação: a caixa de texto perdeu o foco (3 de 9 caracteres digitados). ' + DRAFT_TYPED_CLEARED + ' Nada foi enviado.';
    const m = acceptFailure(out('DRAFT_INTERRUPTED', { stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: cleared } }), false).message;
    expect(m).toContain('perdeu o foco');
    expect(m).not.toMatch(/parte do texto|Confira a caixa/);
    // Com a citação que o Zap pôs: cancelada (dito na mensagem) ou que ficou (pede para cancelá-la no X).
    const err = { code: 'DRAFT_INTERRUPTED', message: cleared };
    expect(acceptFailure(out('DRAFT_INTERRUPTED', { stage: 'type', error: err, quote: 'cancelled' }), true).message).toMatch(/foi cancelada/);
    const left = acceptFailure(out('DRAFT_INTERRUPTED', { stage: 'type', error: err, quote: 'left' }), true);
    expect(left.message).toMatch(/Ficou uma citação na caixa/);
    expect(boxWarning(left)).toBe(true);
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

describe('fila de rascunhos: número novo (newNumber, sessão 4.3)', () => {
  // Dados inventados: números só das faixas reservadas para ficção.
  const UK = '+447700900123';
  const UK2 = '+447700900456';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  function setupN(opts: { checks?: Record<string, { title: string; subtitle?: string }>; sendNumbers?: () => Promise<string[]>; initial?: { drafts?: unknown } } = {}) {
    let n = 0;
    const checks = opts.checks ?? { [UK]: PROFILE };
    const saves: DraftState[] = [];
    const queue = createDraftQueue({
      store: { load: async () => opts.initial ?? {}, save: (s) => void saves.push(JSON.parse(JSON.stringify(s))) },
      now: () => 1_000_000,
      newId: () => 'id-' + ++n,
      numbers: { find: async (num) => (checks[num] ? { ...checks[num]! } : undefined) },
      sendNumbers: opts.sendNumbers ?? (async () => []),
    });
    return { queue, saves };
  }
  const proposal = (over: object = {}) => ({ chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, ...over });

  it('com uma consulta recente: o perfil vem da consulta guardada e vai para a entrada, o aceite e o payload', async () => {
    const { queue, saves } = setupN();
    const r = await queue.propose(proposal());
    expect(r).toEqual({ ok: true, value: { id: 'id-1', chat: UK, queued: 1 } });
    expect(saves.at(-1)!.drafts).toMatchObject([{ id: 'id-1', chat: UK, newNumber: true, profile: PROFILE, status: 'pending' }]);
    expect((await queue.summaries()).drafts).toEqual([
      { id: 'id-1', chat: UK, status: 'pending', length: 30, quoting: false, newNumber: true, createdAt: 1_000_000, updatedAt: 1_000_000 },
    ]);
    let sent: unknown;
    const a = await queue.accept('id-1', async (d) => ((sent = d), { ok: true, outcome: OK_OUTCOME }));
    if (a.ok) await a.value.done;
    expect(sent).toEqual({ chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, profile: PROFILE });
  });

  it('sem consulta recente desse número: NUMBER_NOT_CHECKED, nada na fila (também sem o registro, ou se ele falhar)', async () => {
    const { queue } = setupN({ checks: {} });
    const r = await queue.propose(proposal());
    expect(r).toMatchObject({ ok: false, error: { code: 'NUMBER_NOT_CHECKED' } });
    expect(JSON.stringify(r)).not.toMatch(/7700|900123/);
    expect((await queue.state()).drafts).toEqual([]);
    const bare = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, sendNumbers: async () => [] });
    expect(await bare.propose(proposal())).toMatchObject({ ok: false, error: { code: 'NUMBER_NOT_CHECKED' } });
    const broken = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, numbers: { find: async () => { throw new Error('disco'); } }, sendNumbers: async () => [] });
    expect(await broken.propose(proposal())).toMatchObject({ ok: false, error: { code: 'NUMBER_NOT_CHECKED' } });
    // A consulta de outro número não vale para este.
    const other = setupN({ checks: { [UK2]: PROFILE } });
    expect(await other.queue.propose(proposal())).toMatchObject({ ok: false, error: { code: 'NUMBER_NOT_CHECKED' } });
  });

  it('um perfil nos parâmetros é recusado (BAD_REQUEST): só a consulta dá o perfil', async () => {
    const { queue } = setupN();
    const r = await queue.propose(proposal({ profile: { title: 'Outra Pessoa' } }));
    expect(r).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(JSON.stringify(r)).not.toMatch(/7700|900123|Outra Pessoa/);
    expect((await queue.state()).drafts).toEqual([]);
  });

  it('número fora da forma canônica, com index, quote ou newChat: BAD_REQUEST sem o número na mensagem', async () => {
    const { queue } = setupN();
    for (const bad of [proposal({ chat: '+44 7700 900123' }), proposal({ chat: '447700900123' }), proposal({ index: 0 }), proposal({ quote: 'false_x@c.us_AAA' }), proposal({ newChat: true }), proposal({ newNumber: false })]) {
      const r = await queue.propose(bad);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toMatch(/7700|900123/);
    }
  });

  it('uma conversa nova com número de cada vez: outro número na fila de rascunhos é NEW_NUMBER_BUSY; o mesmo número substitui', async () => {
    const { queue } = setupN({ checks: { [UK]: PROFILE, [UK2]: { title: '+44 7700 900456' } } });
    await queue.propose(proposal());
    await queue.propose({ chat: 'Fulana Teste', text: 'conversa da lista' });
    const busy = await queue.propose(proposal({ chat: UK2 }));
    expect(busy).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
    expect(JSON.stringify(busy)).not.toMatch(/7700|900123|900456/);
    const again = await queue.propose(proposal({ text: 'versão nova' }));
    expect(again).toEqual({ ok: true, value: { id: 'id-3', chat: UK, queued: 2, replaced: true } });
    expect((await queue.state()).drafts.map((d) => [d.chat, d.text])).toEqual([['Fulana Teste', 'conversa da lista'], [UK, 'versão nova']]);
    // Descartado o rascunho com número, outro número pode entrar.
    await queue.discard('id-3');
    expect(await queue.propose(proposal({ chat: UK2 }))).toMatchObject({ ok: true });
  });

  it('ocupada e sem consulta (sessão 4.10): diz que está ocupada, para o MCP não gastar uma consulta à toa', async () => {
    const busy = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, sendNumbers: async () => ['+5511900000009'], numbers: { find: async () => undefined } });
    expect(await busy.propose({ chat: '+5511900000001', text: 'oi', newNumber: true })).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
  });
  it('um item com número na fila de envios (mesmo número ou outro) é NEW_NUMBER_BUSY; sem a fila de envios ou se ela falhar, também', async () => {
    for (const sendNumbers of [async () => [UK2], async () => [UK], async () => { throw new Error('x'); }]) {
      const { queue } = setupN({ sendNumbers });
      expect(await queue.propose(proposal())).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
      expect((await queue.state()).drafts).toEqual([]);
    }
    const noSends = createDraftQueue({ store: { load: async () => ({}), save: () => {} }, numbers: { find: async () => PROFILE } });
    expect(await noSends.propose(proposal())).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
    // Uma proposta sem newNumber nem consulta a fila de envios.
    const { queue } = setupN({ sendNumbers: async () => { throw new Error('não deveria'); } });
    expect(await queue.propose({ chat: 'Fulana Teste', text: 'oi' })).toMatchObject({ ok: true });
  });

  it('o número não se confunde com uma conversa da lista cujo nome é o próprio número', async () => {
    const { queue } = setupN();
    await queue.propose({ chat: UK, text: 'conversa da lista' });
    const r = await queue.propose(proposal());
    expect(r).toEqual({ ok: true, value: { id: 'id-2', chat: UK, queued: 2 } });
  });

  it('relido do storage: entrada com newNumber sem perfil, perfil sem newNumber, perfil estragado ou número fora da forma canônica sai', () => {
    const base = { id: 'id-1', chat: UK, text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1 };
    const ok = parseDraftState({ drafts: [{ ...base, newNumber: true, profile: PROFILE }] });
    expect(ok.drafts).toEqual([{ ...base, newNumber: true, profile: PROFILE }]);
    for (const bad of [
      { ...base, newNumber: true },
      { ...base, profile: PROFILE },
      { ...base, newNumber: 'sim', profile: PROFILE },
      { ...base, newNumber: true, profile: { title: '' } },
      { ...base, newNumber: true, profile: { ...PROFILE, extra: 1 } },
      { ...base, chat: '+44 7700 900123', newNumber: true, profile: PROFILE },
      { ...base, newNumber: true, newChat: true, profile: PROFILE },
    ]) {
      expect(parseDraftState({ drafts: [bad] }).drafts, JSON.stringify(bad)).toEqual([]);
    }
  });

  it('take com check: o erro recusa e a entrada fica; restore devolve newNumber e o perfil', async () => {
    const { queue } = setupN();
    await queue.propose(proposal());
    const refused = await queue.take('id-1', 'Oi, quero marcar uma consulta.', () => ({ code: 'NEW_NUMBER_BUSY', message: 'x' }));
    expect(refused).toEqual({ ok: false, error: { code: 'NEW_NUMBER_BUSY', message: 'x' } });
    expect((await queue.state()).drafts).toHaveLength(1);
    const taken = await queue.take('id-1', 'Oi, quero marcar uma consulta.', () => null);
    expect(taken).toMatchObject({ ok: true, value: { newNumber: true, profile: PROFILE } });
    if (!taken.ok) throw new Error('take');
    expect(await queue.restore(taken.value)).toEqual({ ok: true, value: { restored: true } });
    expect((await queue.state()).drafts).toMatchObject([{ id: 'id-1', chat: UK, newNumber: true, profile: PROFILE, status: 'pending' }]);
  });

  it('restore de um número com outro número já nos rascunhos: NEW_NUMBER_BUSY', async () => {
    const { queue } = setupN({ checks: { [UK]: PROFILE, [UK2]: { title: 'Outro Perfil' } } });
    await queue.propose(proposal());
    const r = await queue.restore({ id: 'id-9', chat: UK2, text: 'oi', newNumber: true, profile: { title: 'Outro Perfil' }, status: 'pending', createdAt: 1, updatedAt: 1 });
    expect(r).toMatchObject({ ok: false, error: { code: 'NEW_NUMBER_BUSY' } });
  });

  it('acceptFailure em modo número: mensagens claras para os erros do open_number e da conferência, sem o número', () => {
    const fail = (code: string) => acceptFailure({ ok: true, outcome: { ok: false, stage: 'open', error: { code, message: 'detalhe' }, quote: 'none' } }, false, false, true);
    expect(fail('NUMBER_NOT_FOUND').message).toMatch(/não mostrou esse número.*código do país.*pode não ter WhatsApp.*Nada foi digitado\.$/);
    expect(fail('NUMBER_AMBIGUOUS').message).toContain('mais de um resultado com esse número');
    expect(fail('NUMBER_IS_CONTACT').message).toContain('já está nos seus contatos');
    expect(fail('NUMBER_PROFILE_CHANGED').message).toContain('perfil diferente do que você confirmou');
    expect(fail('CONTACT_SEARCH_FAILED').message).toMatch(/^Número novo: a pesquisa de "Nova conversa"/);
    expect(fail('CHAT_UNREAD').message).toBe('Já existe uma conversa com esse número, com mensagens não lidas; ela não foi aberta. Nada foi digitado. Abra e leia você mesmo no WhatsApp e aceite de novo.');
    expect(fail('CHAT_AMBIGUOUS').message).toContain('mais de uma conversa com esse número');
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'CHAT_UNREAD', 'CHAT_AMBIGUOUS']) {
      expect(fail(code).code).toBe(code);
      expect(fail(code).message).not.toMatch(/\d{4}/);
    }
    // O CHAT_MISMATCH do fluxo passa com a mensagem dele.
    expect(fail('CHAT_MISMATCH').message).toBe('detalhe');
    // Sem newNumber, CHAT_UNREAD continua com a mensagem de antes.
    expect(acceptFailure({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'x' }, quote: 'none' } }, false).message)
      .toBe('A conversa tem mensagens não lidas e não foi aberta. Abra e leia você mesmo no WhatsApp e aceite de novo.');
  });

  it('o aceite que falha guarda a mensagem do modo número', async () => {
    const { queue } = setupN();
    await queue.propose(proposal());
    const a = await queue.accept('id-1', async () => ({ ok: true, outcome: { ok: false, stage: 'open', error: { code: 'NUMBER_PROFILE_CHANGED', message: 'x' }, quote: 'none' } }));
    if (a.ok) await a.value.done;
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'NUMBER_PROFILE_CHANGED', message: expect.stringContaining('perfil diferente') } });
  });
});

describe('fila de rascunhos: salvar contato novo (saveContact, sessão 4.4)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nomes claramente inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  function setupS() {
    let n = 0;
    const saves: DraftState[] = [];
    const queue = createDraftQueue({
      store: { load: async () => ({}), save: (s) => void saves.push(JSON.parse(JSON.stringify(s))) },
      now: () => 1_000_000,
      newId: () => 'id-' + ++n,
      numbers: { find: async (num) => (num === UK ? { ...PROFILE } : undefined) },
      sendNumbers: async () => [],
    });
    return { queue, saves };
  }
  const proposal = (over: object = {}) => ({ chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, saveContact: NAME, ...over });

  it('com newNumber: a entrada guarda o nome; list_drafts mostra o nome; o aceite (só digitar) nunca o manda à bridge', async () => {
    const { queue, saves } = setupS();
    expect(await queue.propose(proposal())).toEqual({ ok: true, value: { id: 'id-1', chat: UK, queued: 1 } });
    expect(saves.at(-1)!.drafts).toMatchObject([{ id: 'id-1', chat: UK, newNumber: true, profile: PROFILE, saveContact: NAME, status: 'pending' }]);
    const sum = (await queue.summaries()).drafts;
    expect(sum).toEqual([
      { id: 'id-1', chat: UK, status: 'pending', length: 30, quoting: false, newNumber: true, saveContact: NAME, createdAt: 1_000_000, updatedAt: 1_000_000 },
    ]);
    expect(draftSummarySchema.safeParse(sum[0]).success).toBe(true);
    let sent: unknown;
    const a = await queue.accept('id-1', async (d) => ((sent = d), { ok: true, outcome: OK_OUTCOME }));
    if (a.ok) await a.value.done;
    // toEqual: nenhuma chave a mais (sem saveContact).
    expect(sent).toEqual({ chat: UK, text: 'Oi, quero marcar uma consulta.', newNumber: true, profile: PROFILE });
  });

  it('sem newNumber (conversa da lista ou newChat) ou nome inválido: BAD_REQUEST sem repetir o nome, nada na fila', async () => {
    const { queue } = setupS();
    const bads = [
      { chat: 'Fulana Teste', text: 'oi', saveContact: NAME },
      { chat: 'Fulana Teste', text: 'oi', newChat: true, saveContact: NAME },
      proposal({ saveContact: '' }),
      proposal({ saveContact: ' ' + NAME }),
      proposal({ saveContact: 'Fulano @dentista' }),
      proposal({ saveContact: '+44 7700 900999' }),
      proposal({ saveContact: 'Fulano 123456' }),
      proposal({ saveContact: 'Fulano' + String.fromCodePoint(0x202e) + 'Dentista' }),
      proposal({ saveContact: 'x'.repeat(101) }),
      proposal({ saveContact: 42 }),
    ];
    for (const bad of bads) {
      const r = await queue.propose(bad);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toMatch(/Fulano|dentista|7700/i);
    }
    expect((await queue.state()).drafts).toEqual([]);
  });

  it('a proposta nova do mesmo número substitui com o saveContact dela; sem nome, fica com o de antes (sessão 4.18)', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    expect(await queue.propose(proposal({ saveContact: 'Consultório Exemplo Oftalmologista' }))).toMatchObject({ ok: true, value: { replaced: true } });
    expect((await queue.state()).drafts).toMatchObject([{ id: 'id-2', saveContact: 'Consultório Exemplo Oftalmologista' }]);
    const { saveContact: _omit, ...withoutSave } = proposal();
    expect(await queue.propose({ ...withoutSave, text: 'Texto corrigido.' })).toMatchObject({ ok: true, value: { replaced: true, keptSaveContact: true } });
    expect((await queue.state()).drafts).toMatchObject([{ id: 'id-3', text: 'Texto corrigido.', saveContact: 'Consultório Exemplo Oftalmologista' }]);
    // O usuário mudou de ideia: desmarca no cartão, e nenhuma proposta religa.
    expect(await queue.setSaveContact('id-3', false)).toMatchObject({ ok: true });
    const off = await queue.propose(withoutSave);
    expect(off).toMatchObject({ ok: true, value: { keptContactOff: true } });
    expect(off.ok && off.value).not.toHaveProperty('keptSaveContact');
    expect((await queue.state()).drafts[0]).not.toHaveProperty('saveContact');
  });

  it('noSaveContact (sessão 4.19): o usuário disse para não salvar, e o rascunho novo não herda o nome nem o opt-out; depois, um nome novo volta a valer', async () => {
    const { queue, saves } = setupS();
    const { saveContact: _omit, ...withoutSave } = proposal();
    await queue.propose(proposal({ syncContact: false }));
    const r = await queue.propose({ ...withoutSave, noSaveContact: true });
    expect(r).toEqual({ ok: true, value: { id: 'id-2', chat: UK, queued: 1, replaced: true } });
    for (const key of ['saveContact', 'declinedContact', 'syncContact', 'contactKeptOff', 'noSaveContact']) expect(saves.at(-1)!.drafts[0], key).not.toHaveProperty(key);
    // Sem o campo, a proposta seguinte mantém o que vale agora: não salvar.
    await queue.propose(withoutSave);
    expect((await queue.state()).drafts[0]).not.toHaveProperty('saveContact');
    await queue.propose(proposal());
    expect((await queue.state()).drafts).toMatchObject([{ saveContact: NAME }]);
    // O que o usuário desmarcou no cartão continua lá, desmarcado: só ele marca de novo.
    await queue.setSaveContact('id-4', false);
    expect(await queue.propose({ ...withoutSave, noSaveContact: true })).toMatchObject({ ok: true, value: { keptContactOff: true } });
    expect((await queue.state()).drafts).toMatchObject([{ declinedContact: NAME, contactKeptOff: true }]);
    expect((await queue.state()).drafts[0]).not.toHaveProperty('saveContact');
    // Só com newNumber e sem saveContact.
    for (const bad of [{ chat: 'Ana Exemplo', text: 'Oi', noSaveContact: true }, proposal({ noSaveContact: true }), { ...withoutSave, noSaveContact: false }]) {
      expect(await queue.propose(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
  });

  it('sem nada para herdar, uma proposta sem nome não salva (sessão 4.18): rascunho sem nome, ou descartado antes', async () => {
    const { queue } = setupS();
    const { saveContact: _omit, ...withoutSave } = proposal();
    for (const id of ['id-1', 'id-2']) {
      const r = await queue.propose(withoutSave);
      expect(r).toMatchObject({ ok: true, value: { id } });
      expect(r.ok && r.value).not.toHaveProperty('keptSaveContact');
      expect((await queue.state()).drafts[0]).not.toHaveProperty('saveContact');
    }
    await queue.propose(proposal());
    await queue.discard('id-3');
    await queue.propose(withoutSave);
    expect((await queue.state()).drafts[0]).not.toHaveProperty('saveContact');
  });

  it('take e restore levam o nome; relido do storage, saveContact sem newNumber ou inválido faz a entrada sair', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    // Sessão 4.7: a escolha que o cartão mostrou (marcado) vai junto.
    const taken = await queue.take('id-1', 'Oi, quero marcar uma consulta.', undefined, true);
    expect(taken).toMatchObject({ ok: true, value: { saveContact: NAME } });
    if (!taken.ok) throw new Error('take');
    expect(await queue.restore(taken.value)).toEqual({ ok: true, value: { restored: true } });
    expect((await queue.state()).drafts).toMatchObject([{ id: 'id-1', saveContact: NAME, status: 'pending' }]);
    const base = { id: 'id-1', chat: UK, text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1, newNumber: true, profile: PROFILE };
    expect(parseDraftState({ drafts: [{ ...base, saveContact: NAME }] }).drafts).toEqual([{ ...base, saveContact: NAME }]);
    for (const bad of [
      { ...base, saveContact: 'Fulano @x' },
      { ...base, saveContact: '' },
      { ...base, saveContact: 7 },
      { id: 'id-1', chat: 'Fulana Teste', text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1, saveContact: NAME },
    ]) {
      expect(parseDraftState({ drafts: [bad] }).drafts, JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('fila de rascunhos: desmarcar o salvar contato no cartão (sessão 4.7)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nomes claramente inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  const OTHER = 'Consultório Exemplo Oftalmologista';
  const TEXT = 'Oi, quero marcar uma consulta.';
  function setupS(initial: { drafts?: unknown } = {}) {
    let n = 0;
    let t = 1_000_000;
    const saves: DraftState[] = [];
    const queue = createDraftQueue({
      store: { load: async () => initial, save: (s) => void saves.push(JSON.parse(JSON.stringify(s))) },
      now: () => t,
      newId: () => 'id-' + ++n,
      numbers: { find: async (num) => (num === UK ? { ...PROFILE } : undefined) },
      sendNumbers: async () => [],
    });
    return { queue, saves, tick: (ms: number) => (t += ms) };
  }
  const proposal = (over: object = {}) => ({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME, ...over });
  const noName = /Fulano|Consultório|Dentista|7700/;

  it('desmarcar move o nome para declinedContact sem mexer no texto nem no status; marcar de novo volta o mesmo nome; repetir não muda nada', async () => {
    const { queue, saves, tick } = setupS();
    await queue.propose(proposal());
    tick(5_000);
    expect(await queue.setSaveContact('id-1', false)).toEqual({ ok: true, value: { save: false } });
    const [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-1', text: TEXT, status: 'pending', declinedContact: NAME, updatedAt: 1_005_000 });
    expect(d!.saveContact).toBeUndefined();
    expect(saves.at(-1)!.drafts[0]).toMatchObject({ declinedContact: NAME });
    expect(saves.at(-1)!.drafts[0]).not.toHaveProperty('saveContact');
    // list_drafts: declinedContact, e nada de saveContact.
    const [sum] = (await queue.summaries()).drafts;
    expect(sum).toMatchObject({ id: 'id-1', newNumber: true, declinedContact: NAME });
    expect(sum).not.toHaveProperty('saveContact');
    expect(draftSummarySchema.parse(sum)).toEqual(sum);
    // Já desmarcado: nada muda nem é guardado de novo.
    const before = saves.length;
    expect(await queue.setSaveContact('id-1', false)).toEqual({ ok: true, value: { save: false } });
    expect(saves).toHaveLength(before);
    // Marcar de novo: o mesmo nome que o Claude propôs.
    expect(await queue.setSaveContact('id-1', true)).toEqual({ ok: true, value: { save: true } });
    const [back] = (await queue.state()).drafts;
    expect(back).toMatchObject({ saveContact: NAME, text: TEXT, status: 'pending' });
    expect(back).not.toHaveProperty('declinedContact');
    expect(await queue.setSaveContact('id-1', true)).toEqual({ ok: true, value: { save: true } });
    expect(saves).toHaveLength(before + 1);
  });

  it('recusas: id que não existe, pedido que não é booleano, sem nome proposto, sem newNumber, aceite em andamento (sem repetir nome nem número)', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    await queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    expect(await queue.setSaveContact('nao-existe', false)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    expect(await queue.setSaveContact(undefined, false)).toMatchObject({ ok: false, error: { code: 'DRAFT_NOT_FOUND' } });
    for (const bad of [undefined, 'false', 0, null]) {
      expect(await queue.setSaveContact('id-1', bad), String(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    const list = await queue.setSaveContact('id-2', false);
    expect(list).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(list.ok ? '' : list.error.message).toBe('Esse rascunho não propõe salvar contato.');
    // A recusa não muda o rascunho: continua marcado.
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME });
    // Número novo sem nome proposto.
    const { saveContact: _omit, ...withoutSave } = proposal();
    const b = setupS();
    await b.queue.propose(withoutSave);
    expect(await b.queue.setSaveContact('id-1', true)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect((await b.queue.state()).drafts[0]).not.toHaveProperty('saveContact');
    // Aceite em andamento: BUSY.
    let finish!: (r: AcceptReply) => void;
    const a = await queue.accept('id-1', () => new Promise((res) => (finish = res)));
    const busy = await queue.setSaveContact('id-1', false);
    expect(busy).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    for (const r of [list, busy]) expect(JSON.stringify(r)).not.toMatch(noName);
    finish({ ok: false, code: 'TIMEOUT' });
    if (a.ok) await a.value.done;
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME, status: 'failed' });
  });

  it('um aceite que falhou mantém a escolha; desmarcar um que falhou não mexe no status nem no aviso; o aceite nunca leva nome', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    expect(await queue.setSaveContact('id-1', false)).toMatchObject({ ok: true });
    let sent: unknown;
    const a = await queue.accept('id-1', async (d) => ((sent = d), { ok: false, code: 'TIMEOUT' }));
    if (a.ok) await a.value.done;
    expect(sent).toEqual({ chat: UK, text: TEXT, newNumber: true, profile: PROFILE });
    const [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ status: 'failed', error: { code: 'TIMEOUT' }, declinedContact: NAME });
    expect(d).not.toHaveProperty('saveContact');
    expect(await queue.setSaveContact('id-1', true)).toMatchObject({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ status: 'failed', error: { code: 'TIMEOUT' }, saveContact: NAME });
  });

  it('take só com a escolha que o cartão mostrou: outra (ou nenhuma, num rascunho com nome) recusa e o rascunho fica; restore volta desmarcado', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    await queue.setSaveContact('id-1', false);
    for (const stale of [true, undefined, 'false', 0]) {
      const r = await queue.take('id-1', TEXT, undefined, stale);
      expect(r, String(stale)).toEqual({ ok: false, error: { code: 'BAD_REQUEST', message: 'O rascunho mudou; confira e aprove de novo.' } });
    }
    expect((await queue.state()).drafts).toHaveLength(1);
    const taken = await queue.take('id-1', TEXT, undefined, false);
    expect(taken).toMatchObject({ ok: true, value: { id: 'id-1', declinedContact: NAME } });
    if (!taken.ok) throw new Error('take');
    expect(taken.value).not.toHaveProperty('saveContact');
    expect(await queue.restore(taken.value)).toEqual({ ok: true, value: { restored: true } });
    const [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-1', declinedContact: NAME, status: 'pending' });
    expect(d).not.toHaveProperty('saveContact');
    // Um restore que trouxesse os dois (não acontece) fica do lado seguro: desmarcado.
    const b = setupS();
    await b.queue.restore({ ...d!, id: 'id-9', saveContact: OTHER });
    expect((await b.queue.state()).drafts[0]).toMatchObject({ declinedContact: NAME });
    expect((await b.queue.state()).drafts[0]).not.toHaveProperty('saveContact');
    // Num rascunho sem nome, a escolha não vem.
    const c = setupS();
    await c.queue.propose({ chat: 'Fulana Teste', text: 'oi' });
    expect(await c.queue.take('id-1', 'oi', undefined, true)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await c.queue.take('id-1', 'oi')).toMatchObject({ ok: true });
  });

  it('sobrevive ao reinício do service worker (storage); combinações estragadas fazem a entrada sair (falha fechada)', async () => {
    const a = setupS();
    await a.queue.propose(proposal());
    await a.queue.setSaveContact('id-1', false);
    // Outro service worker lê o que foi guardado.
    const b = setupS({ drafts: a.saves.at(-1)!.drafts });
    const [d] = (await b.queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-1', declinedContact: NAME });
    expect(d).not.toHaveProperty('saveContact');
    expect(await b.queue.take('id-1', TEXT, undefined, true)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const base = { id: 'id-1', chat: UK, text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1, newNumber: true, profile: PROFILE };
    expect(parseDraftState({ drafts: [{ ...base, declinedContact: NAME }] }).drafts).toEqual([{ ...base, declinedContact: NAME }]);
    expect(parseDraftState({ drafts: [{ ...base, declinedContact: NAME, contactKeptOff: true }] }).drafts)
      .toEqual([{ ...base, declinedContact: NAME, contactKeptOff: true }]);
    for (const bad of [
      { ...base, saveContact: NAME, declinedContact: NAME },
      { ...base, saveContact: OTHER, declinedContact: NAME },
      { ...base, declinedContact: '' },
      { ...base, declinedContact: 'Fulano @x' },
      { ...base, declinedContact: '+44 7700 900999' },
      { ...base, declinedContact: 7 },
      { ...base, declinedContact: null },
      { id: 'id-1', chat: 'Fulana Teste', text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1, declinedContact: NAME },
      { ...base, contactKeptOff: true },
      { ...base, saveContact: NAME, contactKeptOff: true },
      { ...base, declinedContact: NAME, contactKeptOff: false },
      { ...base, declinedContact: NAME, contactKeptOff: 'sim' },
    ]) {
      expect(parseDraftState({ drafts: [bad] }).drafts, JSON.stringify(bad)).toEqual([]);
    }
  });

  it('o propose_draft nunca aceita declinedContact nem contactKeptOff (só o painel desmarca)', async () => {
    const { queue } = setupS();
    for (const bad of [
      proposal({ declinedContact: NAME }),
      { ...proposal(), saveContact: undefined, declinedContact: NAME },
      proposal({ contactKeptOff: true }),
    ]) {
      const r = await queue.propose(bad);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toMatch(noName);
    }
    expect((await queue.state()).drafts).toEqual([]);
  });

  it('sem religar: a proposta nova com nome sobre um rascunho desmarcado fica desmarcada (keptContactOff, o nome novo, contactKeptOff)', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    await queue.setSaveContact('id-1', false);
    expect(await queue.propose(proposal({ saveContact: OTHER, text: 'Versão nova.' }))).toEqual({
      ok: true, value: { id: 'id-2', chat: UK, queued: 1, replaced: true, keptContactOff: true },
    });
    const [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-2', text: 'Versão nova.', declinedContact: OTHER, contactKeptOff: true, status: 'pending' });
    expect(d).not.toHaveProperty('saveContact');
    expect((await queue.summaries()).drafts[0]).toMatchObject({ declinedContact: OTHER });
    expect((await queue.summaries()).drafts[0]).not.toHaveProperty('saveContact');
    // Outra proposta ainda: continua desmarcada.
    expect(await queue.propose(proposal())).toMatchObject({ ok: true, value: { keptContactOff: true } });
    expect((await queue.state()).drafts[0]).toMatchObject({ id: 'id-3', declinedContact: NAME, contactKeptOff: true });
    // Mexer na caixa tira a marca; marcar salva com o nome da proposta nova.
    expect(await queue.setSaveContact('id-3', true)).toMatchObject({ ok: true });
    const [on] = (await queue.state()).drafts;
    expect(on).toMatchObject({ saveContact: NAME });
    expect(on).not.toHaveProperty('contactKeptOff');
    expect(on).not.toHaveProperty('declinedContact');
  });

  it('sem religar: a proposta nova sem nome leva adiante o nome desmarcado; depois, uma com nome continua desmarcada; sobre um marcado, continua marcada', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    await queue.setSaveContact('id-1', false);
    const { saveContact: _omit, ...withoutSave } = proposal();
    // Revisão da sessão 4.7: sem nome na proposta nova, o nome desmarcado de antes fica (desmarcado), e a caixa continua no cartão.
    expect(await queue.propose(withoutSave)).toEqual({ ok: true, value: { id: 'id-2', chat: UK, queued: 1, replaced: true, keptContactOff: true } });
    const [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-2', declinedContact: NAME, contactKeptOff: true });
    expect(d).not.toHaveProperty('saveContact');
    // E uma proposta com nome depois disso não religa: fica desmarcada, com o nome novo.
    expect(await queue.propose(proposal({ saveContact: OTHER }))).toEqual({ ok: true, value: { id: 'id-3', chat: UK, queued: 1, replaced: true, keptContactOff: true } });
    const [d3] = (await queue.state()).drafts;
    expect(d3).toMatchObject({ id: 'id-3', declinedContact: OTHER, contactKeptOff: true });
    expect(d3).not.toHaveProperty('saveContact');
    // Só o usuário marca de novo; daí em diante, como na 4.4.
    expect(await queue.setSaveContact('id-3', true)).toMatchObject({ ok: true });
    expect(await queue.propose(proposal())).toEqual({ ok: true, value: { id: 'id-4', chat: UK, queued: 1, replaced: true } });
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME });
    // Marcado: a proposta nova traz o nome dela, sem keptContactOff; uma sem nome fica com o de antes (sessão 4.18).
    expect(await queue.propose(withoutSave)).toEqual({ ok: true, value: { id: 'id-5', chat: UK, queued: 1, replaced: true, keptSaveContact: true } });
    const [same] = (await queue.state()).drafts;
    expect(same).toMatchObject({ saveContact: NAME });
    for (const k of ['declinedContact', 'contactKeptOff']) expect(same).not.toHaveProperty(k);
    expect(await queue.propose(proposal({ saveContact: OTHER }))).toEqual({ ok: true, value: { id: 'id-6', chat: UK, queued: 1, replaced: true } });
    const [on] = (await queue.state()).drafts;
    expect(on).toMatchObject({ saveContact: OTHER });
    expect(on).not.toHaveProperty('declinedContact');
    expect(on).not.toHaveProperty('contactKeptOff');
  });
});

describe('fila de rascunhos: sem sincronizar com o celular (syncContact false, sessão 4.9)', () => {
  // Dados inventados: número só da faixa reservada para ficção; nomes claramente inventados.
  const UK = '+447700900123';
  const PROFILE = { title: 'Clínica Exemplo', subtitle: 'Atendimento de segunda a sexta' };
  const NAME = 'Fulano de Tal Dentista';
  const OTHER = 'Consultório Exemplo Oftalmologista';
  const TEXT = 'Oi, quero marcar uma consulta.';
  function setupS(initial: { drafts?: unknown } = {}) {
    let n = 0;
    const saves: DraftState[] = [];
    const queue = createDraftQueue({
      store: { load: async () => initial, save: (s) => void saves.push(JSON.parse(JSON.stringify(s))) },
      now: () => 1_000_000,
      newId: () => 'id-' + ++n,
      numbers: { find: async (num) => (num === UK ? { ...PROFILE } : undefined) },
      sendNumbers: async () => [],
    });
    return { queue, saves };
  }
  const proposal = (over: object = {}) => ({ chat: UK, text: TEXT, newNumber: true, saveContact: NAME, ...over });
  const noName = /Fulano|Consultório|Dentista|7700/;

  it('com saveContact: guarda syncContact false; list_drafts o mostra; o aceite (payload da bridge) nunca o leva', async () => {
    const { queue, saves } = setupS();
    expect(await queue.propose(proposal({ syncContact: false }))).toEqual({ ok: true, value: { id: 'id-1', chat: UK, queued: 1 } });
    expect(saves.at(-1)!.drafts).toMatchObject([{ id: 'id-1', saveContact: NAME, syncContact: false }]);
    const [sum] = (await queue.summaries()).drafts;
    expect(sum).toMatchObject({ saveContact: NAME, syncContact: false });
    expect(draftSummarySchema.safeParse(sum).success).toBe(true);
    let sent: unknown;
    const a = await queue.accept('id-1', async (d) => ((sent = d), { ok: true, outcome: OK_OUTCOME }));
    if (!a.ok) throw new Error('accept');
    await a.value.done;
    expect(sent).toEqual({ chat: UK, text: TEXT, newNumber: true, profile: PROFILE });
  });

  it('sem o opt-out: nenhuma chave syncContact (sincroniza, o padrão)', async () => {
    const { queue } = setupS();
    await queue.propose(proposal());
    expect((await queue.state()).drafts[0]).not.toHaveProperty('syncContact');
    expect((await queue.summaries()).drafts[0]).not.toHaveProperty('syncContact');
  });

  it('syncContact sem saveContact, com outro valor ou sem newNumber: BAD_REQUEST, sem repetir nome nem número', async () => {
    const { queue } = setupS();
    const { saveContact: _omit, ...withoutSave } = proposal();
    void _omit;
    for (const bad of [
      { ...withoutSave, syncContact: false },
      { ...withoutSave, syncContact: true },
      proposal({ syncContact: 'true' }),
      proposal({ syncContact: 'false' }),
      proposal({ syncContact: 0 }),
      { chat: 'Fulana Teste', text: 'oi', syncContact: false },
      { chat: 'Fulana Teste', text: 'oi', saveContact: NAME, syncContact: false },
    ]) {
      const r = await queue.propose(bad);
      expect(r, JSON.stringify(bad)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(JSON.stringify(r)).not.toMatch(noName);
    }
    expect((await queue.state()).drafts).toEqual([]);
  });

  it('desmarcar e marcar de novo o salvar mantém o opt-out; take e restore o levam', async () => {
    const { queue } = setupS();
    await queue.propose(proposal({ syncContact: false }));
    expect(await queue.setSaveContact('id-1', false)).toMatchObject({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ declinedContact: NAME, syncContact: false });
    expect((await queue.summaries()).drafts[0]).toMatchObject({ declinedContact: NAME, syncContact: false });
    expect(await queue.setSaveContact('id-1', true)).toMatchObject({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME, syncContact: false });
    const taken = await queue.take('id-1', TEXT, undefined, true);
    expect(taken).toMatchObject({ ok: true, value: { saveContact: NAME, syncContact: false } });
    if (!taken.ok) throw new Error('take');
    expect(await queue.restore(taken.value)).toMatchObject({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ id: 'id-1', saveContact: NAME, syncContact: false });
  });

  it('sessão 4.18: corrigir o rascunho não perde o opt-out, nem com outro nome nem sem nome; só syncContact true o tira', async () => {
    const { queue } = setupS();
    const kept = { replaced: true, keptNoSync: true };
    const first = await queue.propose(proposal({ syncContact: false }));
    expect(first.ok && first.value).not.toHaveProperty('keptNoSync');
    expect(await queue.propose(proposal({ text: 'Versão nova.' }))).toEqual({ ok: true, value: { id: 'id-2', chat: UK, queued: 1, ...kept } });
    expect((await queue.state()).drafts[0]).toMatchObject({ text: 'Versão nova.', saveContact: NAME, syncContact: false });
    expect(await queue.propose(proposal({ saveContact: OTHER }))).toEqual({ ok: true, value: { id: 'id-3', chat: UK, queued: 1, ...kept } });
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: OTHER, syncContact: false });
    const { saveContact: _omit, ...withoutSave } = proposal();
    void _omit;
    expect(await queue.propose(withoutSave)).toEqual({ ok: true, value: { id: 'id-4', chat: UK, queued: 1, ...kept, keptSaveContact: true } });
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: OTHER, syncContact: false });
    // Repetido na proposta, não é herança.
    expect(await queue.propose(proposal({ syncContact: false }))).toEqual({ ok: true, value: { id: 'id-5', chat: UK, queued: 1, replaced: true } });
    // O usuário voltou atrás: sincroniza, e nada fica guardado como true nem volta na próxima.
    for (const over of [{ syncContact: true }, {}]) {
      const r = await queue.propose(proposal(over));
      expect(r.ok && r.value).not.toHaveProperty('keptNoSync');
      expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME });
      expect((await queue.state()).drafts[0]).not.toHaveProperty('syncContact');
    }
    // Com o opt-out sobre um sem: fica com o opt-out.
    await queue.propose(proposal({ syncContact: false }));
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME, syncContact: false });
  });

  it('sessão 4.18: syncContact true não religa o salvar que o usuário desmarcou', async () => {
    const { queue } = setupS();
    await queue.propose(proposal({ syncContact: false }));
    await queue.setSaveContact('id-1', false);
    expect(await queue.propose(proposal({ syncContact: true }))).toEqual({ ok: true, value: { id: 'id-2', chat: UK, queued: 1, replaced: true, keptContactOff: true } });
    const [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ declinedContact: NAME, contactKeptOff: true });
    for (const k of ['saveContact', 'syncContact']) expect(d).not.toHaveProperty(k);
  });

  it('proposta nova sobre um rascunho desmarcado: o opt-out fica, com nome ou sem (o nome desmarcado de antes)', async () => {
    const { queue } = setupS();
    await queue.propose(proposal({ syncContact: false }));
    await queue.setSaveContact('id-1', false);
    // Com nome e sem o opt-out: desmarcada (4.7), e sem sincronizar se o usuário marcar de novo (4.18).
    expect(await queue.propose(proposal({ saveContact: OTHER }))).toMatchObject({ ok: true, value: { keptContactOff: true, keptNoSync: true } });
    let [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-2', declinedContact: OTHER, contactKeptOff: true, syncContact: false });
    // Com nome e com o opt-out: desmarcada, com o opt-out.
    expect(await queue.propose(proposal({ syncContact: false }))).toMatchObject({ ok: true, value: { keptContactOff: true } });
    [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-3', declinedContact: NAME, syncContact: false, contactKeptOff: true });
    // Sem nome: o nome desmarcado de antes fica, e o opt-out junto.
    const { saveContact: _omit, ...withoutSave } = proposal();
    void _omit;
    expect(await queue.propose(withoutSave)).toMatchObject({ ok: true, value: { keptContactOff: true } });
    [d] = (await queue.state()).drafts;
    expect(d).toMatchObject({ id: 'id-4', declinedContact: NAME, syncContact: false, contactKeptOff: true });
    // Marcar de novo: salva sem sincronizar.
    expect(await queue.setSaveContact('id-4', true)).toMatchObject({ ok: true });
    expect((await queue.state()).drafts[0]).toMatchObject({ saveContact: NAME, syncContact: false });
    // E sem nome sobre um desmarcado sem o opt-out: nada de opt-out.
    const b = setupS();
    await b.queue.propose(proposal());
    await b.queue.setSaveContact('id-1', false);
    await b.queue.propose(withoutSave);
    expect((await b.queue.state()).drafts[0]).toMatchObject({ declinedContact: NAME, contactKeptOff: true });
    expect((await b.queue.state()).drafts[0]).not.toHaveProperty('syncContact');
  });

  it('relido do storage: syncContact false com nome proposto vale; true, outro valor, sem nome ou sem newNumber tiram a entrada', async () => {
    const a = setupS();
    await a.queue.propose(proposal({ syncContact: false }));
    const b = setupS({ drafts: a.saves.at(-1)!.drafts });
    expect((await b.queue.state()).drafts[0]).toMatchObject({ id: 'id-1', saveContact: NAME, syncContact: false });
    const base = { id: 'id-1', chat: UK, text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1, newNumber: true, profile: PROFILE };
    expect(parseDraftState({ drafts: [{ ...base, saveContact: NAME, syncContact: false }] }).drafts).toEqual([{ ...base, saveContact: NAME, syncContact: false }]);
    expect(parseDraftState({ drafts: [{ ...base, declinedContact: NAME, syncContact: false, contactKeptOff: true }] }).drafts)
      .toEqual([{ ...base, declinedContact: NAME, syncContact: false, contactKeptOff: true }]);
    for (const bad of [
      { ...base, saveContact: NAME, syncContact: true },
      { ...base, saveContact: NAME, syncContact: 'false' },
      { ...base, saveContact: NAME, syncContact: null },
      { ...base, declinedContact: NAME, syncContact: 0 },
      { ...base, syncContact: false },
      { id: 'id-1', chat: 'Fulana Teste', text: 'oi', status: 'pending', createdAt: 1, updatedAt: 1, syncContact: false },
    ]) {
      expect(parseDraftState({ drafts: [bad] }).drafts, JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('sessão 2.7: o modo dos emoticons na fila de rascunhos', () => {
  const emoji = { ...fulana, text: 'Combinado :)', emojiConversion: true as const };
  it('guardado, no resumo e no que o aceite manda à bridge; sem ele (literal), nada aparece em lugar nenhum', async () => {
    const { queue, saves } = setup();
    await queue.propose(emoji);
    await queue.propose({ chat: 'Beltrano Silva', text: 'Combinado :)' });
    expect(saves.at(-1)!.drafts.map((d) => d.emojiConversion)).toEqual([true, undefined]);
    const { drafts } = await queue.summaries();
    expect(drafts.map((d) => d.emojiConversion)).toEqual([true, undefined]);
    for (const d of drafts) expect(draftSummarySchema.safeParse(d).success).toBe(true);
    const payloads: unknown[] = [];
    for (const id of ['id-1', 'id-2']) {
      const r = await queue.accept(id, async (p) => { payloads.push(p); return { ok: true, outcome: OK_OUTCOME }; });
      if (r.ok) await r.value.done;
    }
    expect(payloads).toEqual([{ chat: 'Fulana Teste', text: 'Combinado :)', emojiConversion: true }, { chat: 'Beltrano Silva', text: 'Combinado :)' }]);
  });
  it('editar o texto não muda o modo; uma proposta nova leva o dela (não o da substituída)', async () => {
    const { queue } = setup();
    await queue.propose(emoji);
    await queue.edit('id-1', 'Outro texto <3');
    expect((await queue.state()).drafts[0]).toMatchObject({ text: 'Outro texto <3', emojiConversion: true });
    await queue.propose(fulana);
    expect((await queue.state()).drafts[0]).not.toHaveProperty('emojiConversion');
  });
  it('lido do storage: ausente (um rascunho anterior a esta sessão) é literal; estragado, a entrada sai', () => {
    const base = { id: 'a', chat: 'Fulana Teste', text: 'Oi :)', status: 'pending', createdAt: 1, updatedAt: 1 };
    const { drafts } = parseDraftState({ drafts: [base, { ...base, id: 'b', emojiConversion: true }, { ...base, id: 'c', emojiConversion: false }, { ...base, id: 'd', emojiConversion: 'sim' }] });
    expect(drafts.map((d) => [d.id, d.emojiConversion])).toEqual([['a', undefined], ['b', true]]);
  });
  it('propose_draft com outro valor: BAD_REQUEST, nada na fila', async () => {
    const { queue } = setup();
    for (const bad of [false, 'sim', 1]) expect(await queue.propose({ ...fulana, emojiConversion: bad })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect((await queue.state()).drafts).toEqual([]);
  });
});
