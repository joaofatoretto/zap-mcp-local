import { DRAFT_QUEUE_MAX } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import type { AcceptReply } from '../src/connection';
import { ACCEPT_LOST, STALE_ACCEPT_MS, acceptFailure, acceptedNotice, createDraftQueue, draftTextProblem } from '../src/drafts';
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
  it('edita: valida o texto, volta para pending e limpa o erro', async () => {
    const { queue } = setup();
    await queue.propose(fulana);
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
  });
  it('draftTextProblem', () => {
    expect(draftTextProblem('oi')).toBeNull();
    expect(draftTextProblem('')).toMatch(/branco/);
    expect(draftTextProblem('a\tb')).toMatch(/controle/);
    expect(draftTextProblem('a'.repeat(4001))).toMatch(/4000/);
  });
});
