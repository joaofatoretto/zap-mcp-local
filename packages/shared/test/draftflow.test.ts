import { describe, expect, it } from 'vitest';
import { draftFlowOutcomeSchema, runDraftFlow, thrownError } from '../src/index';
import type { DraftFlowArgs, RpcResponse } from '../src/index';

// Dados inventados.
const quoting = { id: 'MSG1', author: 'Ana Exemplo', text: 'Pode ser na quinta?' };
const typed = { chat: 'Ana Exemplo', typed: 2, lines: 1, bursts: 1, verified: true, durationMs: 10, quoting: false };

type Reply = RpcResponse | Error;
const ok = (result: unknown): RpcResponse => ({ ok: true, result });
const err = (code: string, message = 'x'): RpcResponse => ({ ok: false, error: { code, message } });

/** rpc falso: anota método e params e responde por método (um Error é lançado, como um BridgeError no MCP). */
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
    default: return err('UNKNOWN_METHOD');
  }
}
/** Erro com code, como o BridgeError do MCP. */
const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

/** O que o open_chat devolveu: vai em toda falha depois de aberta (quote e type). */
const opened = { name: 'Ana Exemplo', opened: true };

const plain: DraftFlowArgs = { chat: 'ana exemplo', index: 2, text: 'Oi, Ana!\nAté já' };
const withQuote: DraftFlowArgs = { chat: 'Ana Exemplo', text: 'Combinado', quote: 'MSG1' };

describe('runDraftFlow', () => {
  it('sucesso: open_chat e type_draft com o nome que o open_chat devolveu; o resultado segue o schema', async () => {
    const f = fakeRpc();
    const o = await runDraftFlow(f.rpc, plain);
    expect(f.seen).toEqual([
      { method: 'open_chat', params: { name: 'ana exemplo', index: 2 } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'Oi, Ana!\nAté já' } },
    ]);
    expect(o).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, typed });
    expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
  });

  it('allowUnread vai para os três RPCs; sem ele, para nenhum', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, quoting }) });
    await runDraftFlow(f.rpc, { ...withQuote, allowUnread: true });
    expect(f.seen.map((s) => s.params.allowUnread)).toEqual([true, true, true]);
    expect(f.seen[1]!.params).toEqual({ chat: 'Ana Exemplo', id: 'MSG1', allowUnread: true });
    expect(f.seen[2]!.params).toEqual({ chat: 'Ana Exemplo', text: 'Combinado', allowUnread: true, quote: 'MSG1' });
    const g = fakeRpc({ type_draft: ok({ ...typed, quoting }) });
    await runDraftFlow(g.rpc, withQuote);
    expect(g.seen.every((s) => !('allowUnread' in s.params))).toBe(true);
  });

  it('allowMarked (só o aceite do painel, sessão 2.5) vai só para o open_chat; ignorado com newChat', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, quoting }) });
    await runDraftFlow(f.rpc, { ...withQuote, allowMarked: true });
    expect(f.seen[0]!.params).toEqual({ name: 'Ana Exemplo', allowMarked: true });
    expect(f.seen.slice(1).every((s) => !('allowMarked' in s.params) && !('allowUnread' in s.params))).toBe(true);
    const g = fakeRpc({ list_chats: ok({ chats: [], scanned: 0, total: 0, stop: 'end' }), open_contact: ok({ name: 'Ana Exemplo', opened: true }) });
    await runDraftFlow(g.rpc, { chat: 'Ana Exemplo', text: 'Oi', newChat: true, allowMarked: true });
    expect(g.seen.every((s) => !('allowMarked' in s.params))).toBe(true);
  });

  it('CHAT_UNREAD no open_chat: para ali, nada mais é chamado', async () => {
    const f = fakeRpc({ open_chat: err('CHAT_UNREAD', 'tem não lidas') });
    const o = await runDraftFlow(f.rpc, withQuote);
    expect(f.methods()).toEqual(['open_chat']);
    expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD', message: 'tem não lidas' }, quote: 'none' });
    expect(o).not.toHaveProperty('opened');
    expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
  });

  it('texto ou quote inválido: BAD_REQUEST sem nenhum RPC e sem repetir o texto', async () => {
    for (const args of [{ chat: 'X', text: 'a\tsegredo' }, { chat: 'X', text: '   ' }, { chat: 'X', text: 'segredo', quote: 'a b<x>' }]) {
      const f = fakeRpc();
      const o = await runDraftFlow(f.rpc, args);
      expect(f.seen).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(o)).not.toContain('segredo');
    }
  });

  it('citação criada e type_draft falha sem digitar: cancel_quote com a impressão digital (sem o id) → cancelled', async () => {
    const f = fakeRpc({ type_draft: err('DRAFT_EXISTS') });
    const o = await runDraftFlow(f.rpc, withQuote);
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote']);
    expect(f.seen[3]!.params).toEqual({ chat: 'Ana Exemplo', id: 'MSG1', quoting: { author: 'Ana Exemplo', text: 'Pode ser na quinta?' } });
    expect(o).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'cancelled', opened });
  });

  it('o cancelamento falha (ou lança): left, com o erro da limpeza', async () => {
    const f = fakeRpc({ type_draft: err('QUOTE_MISMATCH'), cancel_quote: err('QUOTE_FAILED', 'y') });
    expect(await runDraftFlow(f.rpc, withQuote)).toEqual({
      ok: false, stage: 'type', error: { code: 'QUOTE_MISMATCH', message: 'x' }, quote: 'left', quoteCleanupError: { code: 'QUOTE_FAILED', message: 'y' }, opened,
    });
    const g = fakeRpc({ type_draft: err('COMPOSER_NOT_FOUND'), cancel_quote: coded('BRIDGE_DOWN', 'caiu') });
    expect(await runDraftFlow(g.rpc, withQuote)).toMatchObject({ quote: 'left', quoteCleanupError: { code: 'BRIDGE_DOWN', message: 'caiu' } });
  });

  it('quote_message: QUOTE_LEFT_PENDING → maybe_left; TIMEOUT ou lançado → maybe_left e unknown; outro erro → none; nunca digita', async () => {
    const cases: [Reply, object][] = [
      [err('QUOTE_LEFT_PENDING'), { stage: 'quote', quote: 'maybe_left' }],
      [err('TIMEOUT'), { stage: 'quote', quote: 'maybe_left', unknown: true }],
      [err('EXTENSION_DISCONNECTED'), { stage: 'quote', quote: 'maybe_left', unknown: true }],
      [coded('BRIDGE_DOWN', 'caiu'), { stage: 'quote', quote: 'maybe_left', unknown: true, thrown: true, error: { code: 'BRIDGE_DOWN', message: 'caiu' } }],
      [err('QUOTE_FAILED'), { stage: 'quote', quote: 'none' }],
    ];
    for (const [reply, want] of cases) {
      const f = fakeRpc({ quote_message: reply });
      const o = await runDraftFlow(f.rpc, withQuote);
      expect(f.methods()).toEqual(['open_chat', 'quote_message']);
      expect(o).toMatchObject({ ok: false, ...want, opened });
      if (!('unknown' in want)) expect(o).not.toHaveProperty('unknown');
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('DRAFT_INTERRUPTED com citação criada → kept (sem cancelar); sem citação → none', async () => {
    const f = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED') });
    expect(await runDraftFlow(f.rpc, withQuote)).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: 'x' }, quote: 'kept', opened });
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft']);
    const g = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED') });
    expect(await runDraftFlow(g.rpc, plain)).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: 'x' }, quote: 'none', opened });
  });

  it('type_draft sem resposta (TIMEOUT) ou lançado: unknown (thrown quando lançou), a citação criada fica (kept)', async () => {
    const f = fakeRpc({ type_draft: err('TIMEOUT') });
    expect(await runDraftFlow(f.rpc, withQuote)).toEqual({ ok: false, stage: 'type', error: { code: 'TIMEOUT', message: 'x' }, unknown: true, quote: 'kept', opened });
    expect(f.methods()).not.toContain('cancel_quote');
    const g = fakeRpc({ type_draft: coded('BRIDGE_DOWN', 'A bridge não respondeu a tempo.') });
    expect(await runDraftFlow(g.rpc, plain)).toEqual({
      ok: false, stage: 'type', error: { code: 'BRIDGE_DOWN', message: 'A bridge não respondeu a tempo.' }, unknown: true, thrown: true, quote: 'none', opened,
    });
  });

  it('o open_chat lança: thrown, sem unknown (nada foi feito); erro sem code vira INTERNAL "Erro inesperado"', async () => {
    const f = fakeRpc({ open_chat: coded('NO_TOKEN', 'sem token') });
    expect(await runDraftFlow(f.rpc, plain)).toEqual({ ok: false, stage: 'open', error: { code: 'NO_TOKEN', message: 'sem token' }, thrown: true, quote: 'none' });
    const g = fakeRpc({ open_chat: new Error('boom') });
    expect(await runDraftFlow(g.rpc, plain)).toMatchObject({ error: { code: 'INTERNAL', message: 'Erro inesperado: boom' }, thrown: true });
    expect(thrownError('texto')).toEqual({ code: 'INTERNAL', message: 'Erro inesperado: texto' });
  });

  it('a citação já estava lá (alreadyQuoted): o type_draft falhando não a cancela', async () => {
    const f = fakeRpc({ quote_message: ok({ chat: 'Ana Exemplo', id: 'MSG1', quoting, alreadyQuoted: true }), type_draft: err('DRAFT_EXISTS') });
    expect(await runDraftFlow(f.rpc, withQuote)).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'none', opened });
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft']);
  });

  it('sem quote e type_draft falha: nada de limpeza', async () => {
    const f = fakeRpc({ type_draft: err('QUOTE_PENDING') });
    expect(await runDraftFlow(f.rpc, plain)).toMatchObject({ stage: 'type', quote: 'none' });
    expect(f.methods()).toEqual(['open_chat', 'type_draft']);
  });

  it('falha depois de aberta leva o opened do open_chat (unreadRow incluído) e segue o schema', async () => {
    const f = fakeRpc({ open_chat: ok({ name: 'Ana Exemplo', opened: false, unreadRow: true }), type_draft: err('COMPOSER_NOT_FOUND') });
    const o = await runDraftFlow(f.rpc, plain);
    expect(o).toEqual({ ok: false, stage: 'type', error: { code: 'COMPOSER_NOT_FOUND', message: 'x' }, quote: 'none', opened: { name: 'Ana Exemplo', opened: false, unreadRow: true } });
    expect(draftFlowOutcomeSchema.parse(o)).toEqual(o);
    const g = fakeRpc({ quote_message: err('MESSAGE_NOT_FOUND') });
    expect(await runDraftFlow(g.rpc, withQuote)).toEqual({ ok: false, stage: 'quote', error: { code: 'MESSAGE_NOT_FOUND', message: 'x' }, quote: 'none', opened });
  });
});

describe('runDraftFlow com newChat (sessão 4.2: conversa nova com um contato salvo)', () => {
  const contact = ok({ name: 'Ana Exemplo', opened: true });
  const unread = (chats: object[], stop = 'end') => ok({ chats, total: 40, scanned: 40, stop });
  const row = (name: string) => ({ name, time: '10:00', preview: 'x', unread: 2 });
  const newChat: DraftFlowArgs = { chat: 'ana exemplo', text: 'Oi, Ana!', newChat: true };

  it('ordem: list_chats das não lidas, open_contact {name} (nunca open_chat, sem allowUnread) e type_draft no nome que ele devolveu', async () => {
    const f = fakeRpc({ list_chats: unread([row('Bruno Teste')]), open_contact: contact });
    const o = await runDraftFlow(f.rpc, newChat);
    expect(f.seen).toEqual([
      { method: 'list_chats', params: { unreadOnly: true, limit: 200 } },
      { method: 'open_contact', params: { name: 'ana exemplo' } },
      { method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'Oi, Ana!' } },
    ]);
    expect(f.methods()).not.toContain('open_chat');
    expect(f.seen.every((s) => !('allowUnread' in s.params))).toBe(true);
    expect(o).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, typed });
    expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
  });

  it('uma não lida com o mesmo nome (sem maiúsculas, acentos, espaços a mais nem NBSP): CHAT_UNREAD sem open_contact e sem o nome na mensagem', async () => {
    for (const [asked, listed] of [
      ['ana exemplo', 'Ana Exemplo'], ['Ana Exemplo', 'ÁNA  EXÊMPLO'], ['Ana Exemplo', ' Ana\u{a0}Exemplo '], ['Ana Exemplo', 'Ana\u{200b} Exemplo'],
      ['Joao Teste', 'João Teste'],
    ]) {
      const f = fakeRpc({ list_chats: unread([row('Outra Pessoa'), { ...row(listed!), unread: undefined, markedUnread: true }]), open_contact: contact });
      const o = await runDraftFlow(f.rpc, { ...newChat, chat: asked! });
      expect(f.methods(), listed).toEqual(['list_chats']);
      expect(o).toEqual({
        ok: false, stage: 'open', quote: 'none',
        error: { code: 'CHAT_UNREAD', message: 'Já existe uma conversa com esse nome com mensagens não lidas; nada foi aberto nem digitado.' },
      });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('outra não lida (nome diferente) não para o fluxo; lista incompleta (time, stalled, hidden) segue', async () => {
    for (const stop of ['end', 'limit', 'time', 'stalled', 'hidden']) {
      const f = fakeRpc({ list_chats: unread([row('Ana Exemplo Silva'), row('Ana')], stop), open_contact: contact });
      expect((await runDraftFlow(f.rpc, newChat)).ok, stop).toBe(true);
      expect(f.methods()).toEqual(['list_chats', 'open_contact', 'type_draft']);
    }
  });

  it('list_chats com erro, sem resposta ou fora do formato: para (falha fechada), sem open_contact', async () => {
    const cases: [Reply, object][] = [
      [err('RATE_LIMITED'), { error: { code: 'RATE_LIMITED', message: 'x' } }],
      [err('TIMEOUT'), { error: { code: 'TIMEOUT', message: 'x' } }],
      [err('CHAT_LIST_NOT_FOUND'), { error: { code: 'CHAT_LIST_NOT_FOUND', message: 'x' } }],
      [coded('BRIDGE_DOWN', 'caiu'), { error: { code: 'BRIDGE_DOWN', message: 'caiu' }, thrown: true }],
      [ok({ chats: 'não' }), { error: { code: 'INVALID_RESPONSE' } }],
      [ok(undefined), { error: { code: 'INVALID_RESPONSE' } }],
    ];
    for (const [reply, want] of cases) {
      const f = fakeRpc({ list_chats: reply, open_contact: contact });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.methods()).toEqual(['list_chats']);
      expect(o).toMatchObject({ ok: false, stage: 'open', quote: 'none', ...want });
      expect(o).not.toHaveProperty('unknown');
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('erros do open_contact param no stage open, sem digitar nada', async () => {
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD', 'CHAT_OPEN_FAILED', 'RATE_LIMITED', 'BUSY']) {
      const f = fakeRpc({ list_chats: unread([]), open_contact: err(code) });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.methods(), code).toEqual(['list_chats', 'open_contact']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: 'x' }, quote: 'none' });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
    const g = fakeRpc({ list_chats: unread([]), open_contact: coded('BRIDGE_DOWN', 'caiu') });
    expect(await runDraftFlow(g.rpc, newChat)).toEqual({ ok: false, stage: 'open', error: { code: 'BRIDGE_DOWN', message: 'caiu' }, thrown: true, quote: 'none' });
    expect(g.methods()).toEqual(['list_chats', 'open_contact']);
  });

  it('com index, quote ou allowUnread, ou com um nome que não é de contato: BAD_REQUEST sem nenhum RPC', async () => {
    const bad: DraftFlowArgs[] = [
      { ...newChat, index: 0 }, { ...newChat, quote: 'MSG1' }, { ...newChat, allowUnread: true }, { ...newChat, allowUnread: false },
      { ...newChat, chat: '+55 (11) 9999-0000' }, { ...newChat, chat: '12345' }, { ...newChat, chat: '@ana' }, { ...newChat, chat: 'Ana 123456' },
      { ...newChat, chat: 'Ana\u{2028}Teste' }, { ...newChat, chat: ' Ana' }, { ...newChat, chat: '' }, { ...newChat, chat: '\u{fe6b}ana' },
    ];
    for (const args of bad) {
      const f = fakeRpc({ list_chats: unread([]), open_contact: contact });
      const o = await runDraftFlow(f.rpc, args);
      expect(f.seen, JSON.stringify(args)).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(o.ok === false && o.error.message).toContain('Nada foi aberto nem digitado');
    }
  });

  it('o type_draft falha depois do open_contact: stage type, sem cancel_quote (não há citação)', async () => {
    const f = fakeRpc({ list_chats: unread([]), open_contact: contact, type_draft: err('DRAFT_EXISTS') });
    expect(await runDraftFlow(f.rpc, newChat)).toEqual({
      ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'none', opened: { name: 'Ana Exemplo', opened: true },
    });
    expect(f.methods()).toEqual(['list_chats', 'open_contact', 'type_draft']);
  });

  it('sem newChat, o fluxo de sempre: open_chat, sem list_chats e nunca open_contact', async () => {
    const f = fakeRpc({ open_contact: contact });
    await runDraftFlow(f.rpc, { chat: 'Ana Exemplo', text: 'Oi' });
    expect(f.methods()).toEqual(['open_chat', 'type_draft']);
  });
});
