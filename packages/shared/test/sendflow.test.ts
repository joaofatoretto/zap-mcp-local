import { describe, expect, it } from 'vitest';
import { UNREAD_LIST_INCOMPLETE_MESSAGE, VERIFY_ROW_UNREAD_MESSAGE, draftFlowOutcomeSchema, runDraftFlow, runSendFlow, sendFlowOutcomeSchema } from '../src/index';
import type { RpcResponse, SendFlowArgs } from '../src/index';

// Fluxo do envio aprovado no painel (sessão 4.1). Dados inventados.
const TICKET = '0b6f3c1e-7a2d-4c1b-9e8f-1234567890ab';
const quoting = { id: 'MSG1', author: 'Ana Exemplo', text: 'Pode ser na quinta?' };
const typed = { chat: 'Ana Exemplo', typed: 2, lines: 1, bursts: 1, verified: true, durationMs: 10, quoting: false };
const sent = { chat: 'Ana Exemplo', sent: true, verified: true, durationMs: 900 };

type Reply = RpcResponse | Error;
const ok = (result: unknown): RpcResponse => ({ ok: true, result });
const err = (code: string, message = 'x'): RpcResponse => ({ ok: false, error: { code, message } });

/** rpc falso: anota método e params e responde por método (um Error é lançado). */
function fakeRpc(over: Record<string, Reply> = {}) {
  const seen: { method: string; params: any }[] = [];
  const rpc = async (method: string, params: unknown): Promise<RpcResponse> => {
    seen.push({ method, params });
    const r = method in over ? over[method]! : defaults(method);
    if (r instanceof Error) throw r;
    return r;
  };
  return { rpc, seen, methods: () => seen.map((s) => s.method) };
}
function defaults(method: string): RpcResponse {
  switch (method) {
    case 'open_chat': return ok({ name: 'Ana Exemplo', opened: true });
    case 'quote_message': return ok({ chat: 'Ana Exemplo', id: 'MSG1', quoting });
    case 'type_draft': return ok(typed);
    case 'cancel_quote': return ok({ cancelled: true });
    case 'send_draft': return ok(sent);
    default: return err('UNKNOWN_METHOD');
  }
}
const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

const plain: SendFlowArgs = { chat: 'ana exemplo', index: 2, text: 'Oi, Ana!\nAté já', ticket: TICKET };
const withQuote: SendFlowArgs = { chat: 'Ana Exemplo', text: 'Combinado', quote: 'MSG1', ticket: TICKET };

/** Confere o resultado com o schema e que nenhum RPC levou allowUnread nem allowMarked. */
function checked(o: unknown, f: ReturnType<typeof fakeRpc>) {
  expect(sendFlowOutcomeSchema.safeParse(o).success).toBe(true);
  expect(f.seen.every((s) => s.params === undefined || (!('allowUnread' in s.params) && !('allowMarked' in s.params)))).toBe(true);
  return o;
}

describe('runSendFlow', () => {
  it('sucesso: open_chat, type_draft e send_draft com o chat do typed (o cabeçalho) e o bilhete; resultado {ok, opened, sent}', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, chat: 'Ana Exemplo ✓' }) });
    const o = await runSendFlow(f.rpc, plain);
    expect(f.seen).toEqual([
      { method: 'open_chat', params: { name: 'ana exemplo', index: 2, verifyRow: true } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'Oi, Ana!\nAté já' } },
      { method: 'send_draft', params: { chat: 'Ana Exemplo ✓', ticket: TICKET } },
    ]);
    expect(o).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, sent });
    checked(o, f);
  });

  it('com quote: open_chat, quote_message, type_draft (com quote) e send_draft; o send_draft nunca leva o texto', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, quoting }) });
    const o = await runSendFlow(f.rpc, withQuote);
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'send_draft']);
    expect(f.seen[2]!.params).toEqual({ chat: 'Ana Exemplo', text: 'Combinado', quote: 'MSG1' });
    expect(f.seen[3]!.params).toEqual({ chat: 'Ana Exemplo', ticket: TICKET });
    expect(o.ok).toBe(true);
    checked(o, f);
  });

  it('open_chat nunca vai com allowUnread: CHAT_UNREAD para ali, nada mais é chamado', async () => {
    const f = fakeRpc({ open_chat: err('CHAT_UNREAD', 'tem não lidas') });
    const o = await runSendFlow(f.rpc, withQuote);
    expect(f.seen).toEqual([{ method: 'open_chat', params: { name: 'Ana Exemplo', verifyRow: true } }]);
    expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'tem não lidas' }, quote: 'none' });
    checked(o, f);
  });

  it('open_chat só com name, index e verifyRow: true, mesmo com allowUnread ou allowMarked no objeto de args por engano', async () => {
    for (const args of [{ ...plain, allowUnread: true, allowMarked: true }, { ...withQuote, allowUnread: true, allowMarked: true, verifyRow: false }]) {
      const f = fakeRpc();
      const o = await runSendFlow(f.rpc, args as SendFlowArgs);
      expect(o.ok).toBe(true);
      const open = f.seen.find((s) => s.method === 'open_chat')!;
      expect(Object.keys(open.params).sort()).toEqual('index' in args ? ['index', 'name', 'verifyRow'] : ['name', 'verifyRow']);
      expect(open.params.verifyRow).toBe(true);
      // Nenhum passo leva allowUnread nem allowMarked (nem o quote_message, nem o type_draft).
      checked(o, f);
    }
  });

  it('o open_chat devolve a conversa com não lidas (unreadRow ou wasUnread): CHAT_UNREAD no passo open, antes de citar e digitar', async () => {
    for (const opened of [{ name: 'Ana Exemplo', opened: false, unreadRow: true }, { name: 'Ana Exemplo', opened: true, wasUnread: true }]) {
      for (const args of [plain, withQuote]) {
        const f = fakeRpc({ open_chat: ok(opened) });
        const o = await runSendFlow(f.rpc, args);
        expect(f.methods()).toEqual(['open_chat']);
        expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: VERIFY_ROW_UNREAD_MESSAGE }, quote: 'none', opened });
        expect(o).not.toHaveProperty('typedLeft');
        // A mensagem não traz nome nenhum.
        expect(VERIFY_ROW_UNREAD_MESSAGE).not.toContain('Ana');
        checked(o, f);
      }
    }
  });

  it('texto ou quote inválido: BAD_REQUEST sem nenhum RPC e sem repetir o texto', async () => {
    for (const args of [{ chat: 'X', text: 'a\tsegredo', ticket: TICKET }, { chat: 'X', text: '   ', ticket: TICKET }, { chat: 'X', text: 'segredo', quote: 'a b<x>', ticket: TICKET }]) {
      const f = fakeRpc();
      const o = await runSendFlow(f.rpc, args);
      expect(f.seen).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(o)).not.toContain('segredo');
      checked(o, f);
    }
  });

  it('o quote_message falha: nada é digitado nem enviado (quote como no fluxo do rascunho)', async () => {
    const cases: [Reply, object][] = [
      [err('QUOTE_FAILED'), { stage: 'quote', quote: 'none' }],
      [err('QUOTE_LEFT_PENDING'), { stage: 'quote', quote: 'maybe_left' }],
      [err('TIMEOUT'), { stage: 'quote', quote: 'maybe_left', unknown: true }],
      [coded('BRIDGE_DOWN', 'caiu'), { stage: 'quote', quote: 'maybe_left', unknown: true, thrown: true }],
    ];
    for (const [reply, want] of cases) {
      const f = fakeRpc({ quote_message: reply });
      const o = await runSendFlow(f.rpc, withQuote);
      expect(f.methods()).toEqual(['open_chat', 'quote_message']);
      expect(o).toMatchObject({ ok: false, ...want });
      expect(o).not.toHaveProperty('typedLeft');
      checked(o, f);
    }
  });

  it('o type_draft falha sem digitar: nada de send_draft; a citação que criamos é cancelada; sem typedLeft', async () => {
    const f = fakeRpc({ type_draft: err('DRAFT_EXISTS') });
    const o = await runSendFlow(f.rpc, withQuote);
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote']);
    // O opened do fluxo do rascunho é só repassado (o envio não remarca).
    const opened = { name: 'Ana Exemplo', opened: true };
    expect(o).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'cancelled', opened });
    checked(o, f);
    const g = fakeRpc({ type_draft: err('CHAT_MISMATCH') });
    expect(await runSendFlow(g.rpc, plain)).toEqual({ ok: false, stage: 'type', error: { code: 'CHAT_MISMATCH', message: 'x' }, quote: 'none', opened });
    expect(g.methods()).toEqual(['open_chat', 'type_draft']);
  });

  it('o type_draft pode ter digitado (DRAFT_INTERRUPTED, TIMEOUT, lançado): nada de send_draft, typedLeft', async () => {
    const cases: [Reply, object][] = [
      [err('DRAFT_INTERRUPTED'), { stage: 'type', quote: 'none', typedLeft: true }],
      [err('TIMEOUT'), { stage: 'type', quote: 'none', unknown: true, typedLeft: true }],
      [err('EXTENSION_DISCONNECTED'), { stage: 'type', quote: 'none', unknown: true, typedLeft: true }],
      [coded('BRIDGE_DOWN', 'caiu'), { stage: 'type', quote: 'none', unknown: true, thrown: true, typedLeft: true }],
    ];
    for (const [reply, want] of cases) {
      const f = fakeRpc({ type_draft: reply });
      const o = await runSendFlow(f.rpc, plain);
      expect(f.methods()).toEqual(['open_chat', 'type_draft']);
      expect(o).toMatchObject({ ok: false, ...want });
      checked(o, f);
    }
    // Com a citação que criamos: ela fica (kept), como no fluxo do rascunho.
    const g = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED') });
    expect(await runSendFlow(g.rpc, withQuote)).toMatchObject({ stage: 'type', quote: 'kept', typedLeft: true });
    expect(g.methods()).not.toContain('send_draft');
  });

  it('typed.verified false: o Enter não é apertado (nada de send_draft); SEND_MISMATCH no passo type, typedLeft', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, verified: false }) });
    const o = await runSendFlow(f.rpc, plain);
    expect(f.methods()).toEqual(['open_chat', 'type_draft']);
    expect(o).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' }, quote: 'none', typedLeft: true });
    expect(o).not.toHaveProperty('unknown');
    checked(o, f);
    const g = fakeRpc({ type_draft: ok({ ...typed, verified: false, quoting }) });
    expect(await runSendFlow(g.rpc, withQuote)).toMatchObject({ stage: 'type', error: { code: 'SEND_MISMATCH' }, quote: 'kept', typedLeft: true });
    expect(g.methods()).not.toContain('send_draft');
  });

  it('send_draft sem resposta (TIMEOUT, EXTENSION_DISCONNECTED), sem confirmação (SEND_NOT_CONFIRMED) ou lançado: unknown no passo send', async () => {
    const cases: [Reply, object][] = [
      [err('TIMEOUT'), { error: { code: 'TIMEOUT' } }],
      [err('EXTENSION_DISCONNECTED'), { error: { code: 'EXTENSION_DISCONNECTED' } }],
      [err('SEND_NOT_CONFIRMED'), { error: { code: 'SEND_NOT_CONFIRMED' } }],
      [coded('BRIDGE_DOWN', 'caiu'), { error: { code: 'BRIDGE_DOWN', message: 'caiu' }, thrown: true }],
      [new Error('boom'), { error: { code: 'INTERNAL', message: 'Erro inesperado: boom' }, thrown: true }],
    ];
    for (const [reply, want] of cases) {
      const f = fakeRpc({ send_draft: reply });
      const o = await runSendFlow(f.rpc, plain);
      expect(f.methods()).toEqual(['open_chat', 'type_draft', 'send_draft']);
      expect(o).toMatchObject({ ok: false, stage: 'send', quote: 'none', typedLeft: true, unknown: true, ...want });
      checked(o, f);
    }
  });

  it('send_draft recusado antes do Enter (SEND_MISMATCH, SEND_NOT_AUTHORIZED, SEND_DAILY_CAP, RATE_LIMITED): stage send, sem unknown', async () => {
    for (const code of ['SEND_MISMATCH', 'SEND_NOT_AUTHORIZED', 'SEND_DAILY_CAP', 'RATE_LIMITED']) {
      const f = fakeRpc({ send_draft: err(code) });
      const o = await runSendFlow(f.rpc, withQuote);
      expect(o).toEqual({ ok: false, stage: 'send', error: { code, message: 'x' }, quote: 'kept', typedLeft: true });
      checked(o, f);
    }
  });

  it('o resultado de falha do fluxo do rascunho também segue o schema do envio (mesmas chaves)', async () => {
    const f = fakeRpc({ open_chat: err('CHAT_NOT_FOUND') });
    const o = await runSendFlow(f.rpc, plain);
    expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    checked(o, f);
  });

  it('erro do send_draft que não é recusa conhecida antes do Enter (aba sumiu, erro interno, código desconhecido): unknown', async () => {
    for (const code of ['CONTENT_SCRIPT_UNAVAILABLE', 'INTERNAL', 'INVALID_RESPONSE', 'ALGO_NOVO']) {
      const f = fakeRpc({ send_draft: err(code) });
      const o = checked(await runSendFlow(f.rpc, plain), f) as any;
      expect(o).toMatchObject({ ok: false, stage: 'send', unknown: true, typedLeft: true });
    }
    for (const code of ['SEND_MISMATCH', 'SEND_NOT_AUTHORIZED', 'SEND_DAILY_CAP', 'RATE_LIMITED', 'BUSY']) {
      const f = fakeRpc({ send_draft: err(code) });
      const o = checked(await runSendFlow(f.rpc, plain), f) as any;
      expect(o.ok).toBe(false);
      expect(o.unknown).toBeUndefined();
    }
  });
});

describe('runSendFlow com newChat (sessão 4.2: conversa nova com um contato salvo)', () => {
  const contact = ok({ name: 'Ana Exemplo', opened: true });
  const unread = (chats: object[]) => ok({ chats, total: 40, scanned: 40, stop: 'end' });
  const newChat: SendFlowArgs = { chat: 'ana exemplo', text: 'Oi, Ana!', ticket: TICKET, newChat: true };

  it('list_chats das não lidas, open_contact {name}, type_draft e send_draft com o bilhete; nunca open_chat nem allowUnread', async () => {
    const f = fakeRpc({ list_chats: unread([{ name: 'Bruno Teste', time: '10:00', preview: 'x', unread: 1 }]), open_contact: contact });
    const o = await runSendFlow(f.rpc, newChat);
    expect(f.seen).toEqual([
      { method: 'list_chats', params: { unreadOnly: true, limit: 200 } },
      { method: 'open_contact', params: { name: 'ana exemplo' } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'Oi, Ana!' } },
      { method: 'send_draft', params: { chat: 'Ana Exemplo', ticket: TICKET } },
    ]);
    expect(o).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, sent });
    checked(o, f);
  });

  it('uma não lida com o mesmo nome dobrado: CHAT_UNREAD, sem open_contact nem send_draft', async () => {
    const f = fakeRpc({ list_chats: unread([{ name: 'ÁNA Exemplo', time: '10:00', preview: 'x', unread: 3 }]), open_contact: contact });
    const o = await runSendFlow(f.rpc, newChat);
    expect(f.methods()).toEqual(['list_chats']);
    expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD' }, quote: 'none' });
    expect(o).not.toHaveProperty('typedLeft');
    checked(o, f);
  });

  it('lista das não lidas lida com a aba escondida (stop hidden) ou noutro filtro: CHAT_OPEN_FAILED, sem open_contact', async () => {
    const partial = (extra: object) => ok({ chats: [], total: 40, scanned: 20, ...extra });
    for (const extra of [{ stop: 'hidden', tabHidden: true }, { stop: 'end', filterFallback: 'missing', otherFilter: true }, { stop: 'time', otherFilter: true }]) {
      const f = fakeRpc({ list_chats: partial(extra), open_contact: contact });
      const o = await runSendFlow(f.rpc, newChat);
      expect(f.methods(), JSON.stringify(extra)).toEqual(['list_chats']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_OPEN_FAILED', message: UNREAD_LIST_INCOMPLETE_MESSAGE }, quote: 'none' });
      checked(o, f);
    }
  });

  it('uma não lida com o mesmo nome numa lista escondida: CHAT_UNREAD (e não CHAT_OPEN_FAILED)', async () => {
    const f = fakeRpc({ list_chats: ok({ chats: [{ name: 'Ana Exemplo', time: '10:00', preview: 'x', unread: 2 }], total: 40, scanned: 20, stop: 'hidden', tabHidden: true }), open_contact: contact });
    const o = await runSendFlow(f.rpc, newChat);
    expect(f.methods()).toEqual(['list_chats']);
    expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD' } });
  });

  it('lista que parou no tempo, parada ou no limite (aba visível, filtro Tudo) segue, como no aceite; e a lida até o fim também', async () => {
    for (const extra of [{ stop: 'time' }, { stop: 'stalled' }, { stop: 'limit' }, { stop: 'end', filterFallback: 'not_applied' }]) {
      const f = fakeRpc({ list_chats: ok({ chats: [], total: 400, scanned: 130, ...extra }), open_contact: contact });
      const o = await runSendFlow(f.rpc, newChat);
      expect(f.methods(), JSON.stringify(extra)).toEqual(['list_chats', 'open_contact', 'type_draft', 'send_draft']);
      expect(o.ok).toBe(true);
      checked(o, f);
    }
  });

  it('o aceite (runDraftFlow sem strictUnreadList) segue mesmo com a lista escondida, como na sessão 4.2', async () => {
    const f = fakeRpc({ list_chats: ok({ chats: [], total: 40, scanned: 20, stop: 'hidden', tabHidden: true }), open_contact: contact });
    const o = await runDraftFlow(f.rpc, { chat: 'ana exemplo', text: 'Oi, Ana!', newChat: true });
    expect(f.methods()).toEqual(['list_chats', 'open_contact', 'type_draft']);
    expect(o.ok).toBe(true);
  });

  it('list_chats com erro: para, nada aberto nem enviado', async () => {
    const f = fakeRpc({ list_chats: err('TIMEOUT'), open_contact: contact });
    const o = await runSendFlow(f.rpc, newChat);
    expect(f.methods()).toEqual(['list_chats']);
    expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'TIMEOUT', message: 'x' }, quote: 'none' });
    checked(o, f);
  });

  it('erros do open_contact param no stage open: nada digitado, nenhum send_draft', async () => {
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD', 'RATE_LIMITED']) {
      const f = fakeRpc({ list_chats: unread([]), open_contact: err(code) });
      const o = await runSendFlow(f.rpc, newChat);
      expect(f.methods(), code).toEqual(['list_chats', 'open_contact']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: 'x' }, quote: 'none' });
      checked(o, f);
    }
  });

  it('o send_draft só sai depois de um type_draft verified', async () => {
    const f = fakeRpc({ list_chats: unread([]), open_contact: contact, type_draft: ok({ ...typed, verified: false }) });
    const o = await runSendFlow(f.rpc, newChat);
    expect(f.methods()).toEqual(['list_chats', 'open_contact', 'type_draft']);
    expect(o).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' }, typedLeft: true });
    const g = fakeRpc({ list_chats: unread([]), open_contact: contact, type_draft: err('DRAFT_EXISTS') });
    expect(await runSendFlow(g.rpc, newChat)).toMatchObject({ ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS' } });
    expect(g.methods()).toEqual(['list_chats', 'open_contact', 'type_draft']);
  });

  it('com index, quote ou nome inválido: BAD_REQUEST sem nenhum RPC', async () => {
    for (const args of [
      { ...newChat, index: 1 }, { ...newChat, quote: 'MSG1' }, { ...newChat, chat: '+55 (11) 9999-0000' }, { ...newChat, chat: '@ana' },
      { ...newChat, chat: '12345' },
    ]) {
      const f = fakeRpc({ list_chats: unread([]), open_contact: contact });
      const o = await runSendFlow(f.rpc, args);
      expect(f.seen, JSON.stringify(args)).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(sendFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });
});

describe('runDraftFlow com verifyRow (sessão 4.1)', () => {
  it('sem verifyRow (draft_reply, aceite do painel): nada muda; a conversa já aberta com a linha não lida segue para a digitação', async () => {
    const f = fakeRpc({ open_chat: ok({ name: 'Ana Exemplo', opened: false, unreadRow: true }) });
    const o = await runDraftFlow(f.rpc, { chat: 'Ana Exemplo', text: 'Oi', allowMarked: true });
    expect(f.seen[0]).toEqual({ method: 'open_chat', params: { name: 'Ana Exemplo', allowMarked: true } });
    expect(f.methods()).toEqual(['open_chat', 'type_draft']);
    expect(o.ok).toBe(true);
  });

  it('verifyRow vai só ao open_chat (nunca ao quote_message, ao type_draft nem ao open_contact)', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, quoting }) });
    await runDraftFlow(f.rpc, { chat: 'Ana Exemplo', text: 'Oi', quote: 'MSG1', verifyRow: true });
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft']);
    expect(f.seen.filter((s) => 'verifyRow' in s.params).map((s) => s.method)).toEqual(['open_chat']);
    const g = fakeRpc({
      list_chats: ok({ chats: [], total: 0, scanned: 0, stop: 'end' }), open_contact: ok({ name: 'Ana Exemplo', opened: true }),
    });
    await runDraftFlow(g.rpc, { chat: 'Ana Exemplo', text: 'Oi', newChat: true, verifyRow: true });
    expect(g.methods()).toEqual(['list_chats', 'open_contact', 'type_draft']);
    expect(g.seen[1]).toEqual({ method: 'open_contact', params: { name: 'Ana Exemplo' } });
  });
});
