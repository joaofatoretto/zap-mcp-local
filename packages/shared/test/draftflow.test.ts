import { describe, expect, it } from 'vitest';
import { CHECK_UNKNOWN_SENTENCE, DRAFT_TYPED_CLEARED, NUMBER_OPENED_MISMATCH_MESSAGE, draftFlowOutcomeSchema, runDraftFlow, thrownError } from '../src/index';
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

  it('sessão 4.5: DRAFT_INTERRUPTED em que a extensão apagou o texto (a caixa ficou vazia): como "falhou sem digitar", cancela a citação criada', async () => {
    const cleared = 'Parei a digitação: motivo (3 de 9 caracteres digitados). ' + DRAFT_TYPED_CLEARED + ' Nada foi enviado.';
    const f = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED', cleared) });
    const o = await runDraftFlow(f.rpc, withQuote);
    expect(f.methods()).toEqual(['open_chat', 'quote_message', 'type_draft', 'cancel_quote']);
    expect(o).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: cleared }, quote: 'cancelled', opened });
    // O cancelamento falha: left, com o erro da limpeza.
    const g = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED', cleared), cancel_quote: err('QUOTE_FAILED', 'y') });
    expect(await runDraftFlow(g.rpc, withQuote)).toMatchObject({ quote: 'left', quoteCleanupError: { code: 'QUOTE_FAILED', message: 'y' } });
    // Citação que já estava lá (não criada por nós): nada a cancelar.
    const h = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED', cleared) });
    expect(await runDraftFlow(h.rpc, plain)).toEqual({ ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED', message: cleared }, quote: 'none', opened });
    expect(h.methods()).not.toContain('cancel_quote');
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

describe('runDraftFlow com newChat (sessões 4.2 e 4.6: conversa nova com um contato salvo)', () => {
  const contact = ok({ name: 'Ana Exemplo', opened: true });
  const checked = (existing = false) => ok({ existing });
  const newChat: DraftFlowArgs = { chat: 'ana exemplo', text: 'Oi, Ana!', newChat: true };

  it('ordem: check_new_chat {name}, open_contact {name} (nunca open_chat nem list_chats, sem allowUnread) e type_draft no nome que ele devolveu', async () => {
    for (const existing of [false, true]) {
      const f = fakeRpc({ check_new_chat: checked(existing), open_contact: contact });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.seen).toEqual([
        { method: 'check_new_chat', params: { name: 'ana exemplo', open: true } },
        { method: 'open_contact', params: { name: 'ana exemplo' } },
        { method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'Oi, Ana!' } },
      ]);
      expect(f.methods()).not.toContain('open_chat');
      expect(f.methods()).not.toContain('list_chats');
      expect(f.seen.every((s) => !('allowUnread' in s.params))).toBe(true);
      expect(o).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, typed });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('sessão 4.5: nome com emoji (FE0F de um lado só): o check_new_chat e o open_contact recebem o nome como veio, o type_draft o título devolvido', async () => {
    for (const [asked, header] of [['Ana Exemplo \u{2764}\u{fe0f}', 'Ana Exemplo \u{2764}'], ['Ana Exemplo \u{2764}', 'Ana Exemplo \u{2764}\u{fe0f}']] as const) {
      const f = fakeRpc({ check_new_chat: checked(true), open_contact: ok({ name: header, opened: true }) });
      const o = await runDraftFlow(f.rpc, { ...newChat, chat: asked });
      expect(f.seen).toEqual([
        { method: 'check_new_chat', params: { name: asked, open: true } },
        { method: 'open_contact', params: { name: asked } },
        { method: 'type_draft', params: { chat: header, text: 'Oi, Ana!' } },
      ]);
      expect(o).toMatchObject({ ok: true, opened: { name: header, opened: true } });
    }
  });

  it('sessão 4.16: a conversa já existe e o check_new_chat a abriu: digita nela, sem open_contact', async () => {
    for (const opened of [true, false]) {
      const f = fakeRpc({ check_new_chat: ok({ existing: true, chat: 'Ana Exemplo', opened }), open_contact: contact });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.methods()).toEqual(['check_new_chat', 'type_draft']);
      expect(f.seen[1]).toMatchObject({ params: { chat: 'Ana Exemplo', text: 'Oi, Ana!' } });
      expect(o).toMatchObject({ ok: true, opened: { name: 'Ana Exemplo', opened } });
    }
    // Outro nome aberto (não acontece): para antes de digitar.
    const g = fakeRpc({ check_new_chat: ok({ existing: true, chat: 'Outra Pessoa', opened: true }), open_contact: contact });
    expect(await runDraftFlow(g.rpc, newChat)).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_MISMATCH' }, opened: { name: 'Outra Pessoa' } });
    expect(g.methods()).toEqual(['check_new_chat']);
  });

  it('sessão 4.5: uma não lida com o nome a menos do FE0F (o check_new_chat responde CHAT_UNREAD): para antes do open_contact', async () => {
    for (const asked of ['Ana Exemplo \u{2764}', 'Ana Exemplo \u{2764}\u{fe0f}']) {
      const f = fakeRpc({ check_new_chat: err('CHAT_UNREAD', 'Já existe uma conversa com esse nome com mensagens não lidas.'), open_contact: contact });
      const o = await runDraftFlow(f.rpc, { ...newChat, chat: asked });
      expect(f.methods()).toEqual(['check_new_chat']);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_UNREAD' } });
    }
  });

  it('erros do check_new_chat (não lida além do trecho lido, homônimas, aba escondida, pesquisa com texto...): para antes do open_contact', async () => {
    for (const code of [
      'CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY', 'SEARCH_NOT_FOUND', 'SEARCH_INTERRUPTED', 'CHAT_OPEN_FAILED',
      'CHAT_LIST_NOT_FOUND', 'RATE_LIMITED', 'BUSY', 'TIMEOUT', 'INTERNAL', 'UNKNOWN_METHOD',
    ]) {
      const f = fakeRpc({ check_new_chat: err(code), open_contact: contact });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.methods(), code).toEqual(['check_new_chat']);
      // Sem resposta (TIMEOUT), a mensagem diz que nada foi aberto e pede para conferir a pesquisa da lista.
      const message = code === 'TIMEOUT' ? 'x ' + CHECK_UNKNOWN_SENTENCE : 'x';
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message }, quote: 'none' });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
    const g = fakeRpc({ check_new_chat: coded('BRIDGE_DOWN', 'caiu'), open_contact: contact });
    expect(await runDraftFlow(g.rpc, newChat)).toEqual({ ok: false, stage: 'open', error: { code: 'BRIDGE_DOWN', message: 'caiu ' + CHECK_UNKNOWN_SENTENCE }, thrown: true, quote: 'none' });
    expect(g.methods()).toEqual(['check_new_chat']);
  });

  it('check_new_chat fora do formato: INVALID_RESPONSE (falha fechada), sem open_contact', async () => {
    for (const reply of [ok(undefined), ok({}), ok({ existing: 'sim' }), ok({ chats: [] }), ok(null)]) {
      const f = fakeRpc({ check_new_chat: reply, open_contact: contact });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.methods()).toEqual(['check_new_chat']);
      expect(o).toMatchObject({ ok: false, stage: 'open', quote: 'none', error: { code: 'INVALID_RESPONSE' } });
      expect(o).not.toHaveProperty('unknown');
      expect(o.ok === false && o.error.message).toContain('Nada foi aberto nem digitado');
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('erros do open_contact param no stage open, sem digitar nada', async () => {
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD', 'CHAT_OPEN_FAILED', 'RATE_LIMITED', 'BUSY']) {
      const f = fakeRpc({ check_new_chat: checked(), open_contact: err(code) });
      const o = await runDraftFlow(f.rpc, newChat);
      expect(f.methods(), code).toEqual(['check_new_chat', 'open_contact']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: 'x' }, quote: 'none' });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
    const g = fakeRpc({ check_new_chat: checked(), open_contact: coded('BRIDGE_DOWN', 'caiu') });
    expect(await runDraftFlow(g.rpc, newChat)).toEqual({ ok: false, stage: 'open', error: { code: 'BRIDGE_DOWN', message: 'caiu' }, thrown: true, quote: 'none' });
    expect(g.methods()).toEqual(['check_new_chat', 'open_contact']);
  });

  it('com index, quote ou allowUnread, ou com um nome que não é de contato: BAD_REQUEST sem nenhum RPC', async () => {
    const bad: DraftFlowArgs[] = [
      { ...newChat, index: 0 }, { ...newChat, quote: 'MSG1' }, { ...newChat, allowUnread: true }, { ...newChat, allowUnread: false },
      { ...newChat, chat: '+55 (11) 9999-0000' }, { ...newChat, chat: '12345' }, { ...newChat, chat: '@ana' }, { ...newChat, chat: 'Ana 123456' },
      { ...newChat, chat: 'Ana\u{2028}Teste' }, { ...newChat, chat: ' Ana' }, { ...newChat, chat: '' }, { ...newChat, chat: '\u{fe6b}ana' },
    ];
    for (const args of bad) {
      const f = fakeRpc({ check_new_chat: checked(), open_contact: contact });
      const o = await runDraftFlow(f.rpc, args);
      expect(f.seen, JSON.stringify(args)).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(o.ok === false && o.error.message).toContain('Nada foi aberto nem digitado');
    }
  });

  it('o type_draft falha depois do open_contact: stage type, sem cancel_quote (não há citação)', async () => {
    const f = fakeRpc({ check_new_chat: checked(), open_contact: contact, type_draft: err('DRAFT_EXISTS') });
    expect(await runDraftFlow(f.rpc, newChat)).toEqual({
      ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'none', opened: { name: 'Ana Exemplo', opened: true },
    });
    expect(f.methods()).toEqual(['check_new_chat', 'open_contact', 'type_draft']);
  });

  it('sem newChat, o fluxo de sempre: open_chat, sem check_new_chat e nunca open_contact', async () => {
    const f = fakeRpc({ check_new_chat: checked(), open_contact: contact });
    await runDraftFlow(f.rpc, { chat: 'Ana Exemplo', text: 'Oi' });
    expect(f.methods()).toEqual(['open_chat', 'type_draft']);
  });
});

describe('runDraftFlow com newNumber (sessão 4.3: conversa nova com um número não salvo)', () => {
  // Número da faixa reservada para ficção (Reino Unido); perfil inventado.
  const NUMBER = '+447700900123';
  const profile = { title: 'Fulana Teste', subtitle: 'Disponível' };
  const openedNumber = ok({ name: '+44 7700 900123', opened: true });
  const checked = (existing = false) => ok({ existing });
  const newNumber: DraftFlowArgs = { chat: NUMBER, text: 'Olá! Gostaria de marcar um horário.', newNumber: true, profile };

  it('ordem: check_new_chat {number}, open_number {number, profile} e type_draft no título aberto; nunca open_chat, open_contact nem allowUnread', async () => {
    for (const existing of [false, true]) {
      const f = fakeRpc({ check_new_chat: checked(existing), open_number: openedNumber });
      const o = await runDraftFlow(f.rpc, newNumber);
      expect(f.seen).toEqual([
        // O título do perfil confirmado vai ao check_new_chat (uma conversa que a lista mostra pelo nome do perfil também conta).
        { method: 'check_new_chat', params: { number: NUMBER, title: 'Fulana Teste' } },
        { method: 'open_number', params: { number: NUMBER, profile } },
        { method: 'type_draft', params: { chat: '+44 7700 900123', text: 'Olá! Gostaria de marcar um horário.' } },
      ]);
      expect(f.seen.every((s) => !('allowUnread' in s.params) && !('allowMarked' in s.params) && !('verifyRow' in s.params))).toBe(true);
      expect(o).toEqual({ ok: true, opened: { name: '+44 7700 900123', opened: true }, typed });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('o cabeçalho com o título do perfil (a menos do FE0F) também vale', async () => {
    const f = fakeRpc({ check_new_chat: checked(), open_number: ok({ name: 'Fulana Teste \u{2764}', opened: true, tabHidden: true }) });
    const o = await runDraftFlow(f.rpc, { ...newNumber, profile: { title: 'Fulana Teste \u{2764}\u{fe0f}' } });
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    expect(f.seen[2]!.params.chat).toBe('Fulana Teste \u{2764}');
    // O título vai ao check_new_chat como o usuário o confirmou (a extensão compara dobrado).
    expect(f.seen[0]).toEqual({ method: 'check_new_chat', params: { number: NUMBER, title: 'Fulana Teste \u{2764}\u{fe0f}' } });
    expect(o.ok).toBe(true);
  });

  it('erros do check_new_chat param antes do open_number (sem resposta: a frase de conferir a pesquisa)', async () => {
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY', 'SEARCH_NOT_FOUND', 'SEARCH_INTERRUPTED', 'RATE_LIMITED', 'BUSY', 'TIMEOUT', 'EXTENSION_DISCONNECTED']) {
      const f = fakeRpc({ check_new_chat: err(code), open_number: openedNumber });
      const o = await runDraftFlow(f.rpc, newNumber);
      expect(f.methods(), code).toEqual(['check_new_chat']);
      const unknown = code === 'TIMEOUT' || code === 'EXTENSION_DISCONNECTED';
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: unknown ? 'x ' + CHECK_UNKNOWN_SENTENCE : 'x' }, quote: 'none' });
    }
    const g = fakeRpc({ check_new_chat: coded('BRIDGE_DOWN', 'caiu'), open_number: openedNumber });
    expect(await runDraftFlow(g.rpc, newNumber)).toEqual({ ok: false, stage: 'open', error: { code: 'BRIDGE_DOWN', message: 'caiu ' + CHECK_UNKNOWN_SENTENCE }, thrown: true, quote: 'none' });
    for (const reply of [ok(undefined), ok({}), ok({ existing: 'sim' })]) {
      const h = fakeRpc({ check_new_chat: reply, open_number: openedNumber });
      expect(await runDraftFlow(h.rpc, newNumber)).toMatchObject({ ok: false, stage: 'open', error: { code: 'INVALID_RESPONSE' } });
      expect(h.methods()).toEqual(['check_new_chat']);
    }
  });

  it('erros do open_number param no stage open, sem digitar nada', async () => {
    for (const code of [
      'NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD', 'CHAT_OPEN_FAILED',
      'RATE_LIMITED', 'BUSY', 'TIMEOUT',
    ]) {
      const f = fakeRpc({ check_new_chat: checked(), open_number: err(code) });
      const o = await runDraftFlow(f.rpc, newNumber);
      expect(f.methods(), code).toEqual(['check_new_chat', 'open_number']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: 'x' }, quote: 'none' });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
    const g = fakeRpc({ check_new_chat: checked(), open_number: coded('BRIDGE_DOWN', 'caiu') });
    expect(await runDraftFlow(g.rpc, newNumber)).toEqual({ ok: false, stage: 'open', error: { code: 'BRIDGE_DOWN', message: 'caiu' }, thrown: true, quote: 'none' });
    expect(g.methods()).toEqual(['check_new_chat', 'open_number']);
  });

  it('open_number fora do formato: INVALID_RESPONSE sem digitar; cabeçalho sem o número nem o perfil: CHAT_MISMATCH com opened, sem digitar', async () => {
    for (const reply of [ok(undefined), ok({ name: 'Fulana Teste', opened: false }), ok({ opened: true })]) {
      const f = fakeRpc({ check_new_chat: checked(), open_number: reply });
      const o = await runDraftFlow(f.rpc, newNumber);
      expect(f.methods()).toEqual(['check_new_chat', 'open_number']);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'INVALID_RESPONSE' }, quote: 'none' });
      expect(o).not.toHaveProperty('opened');
    }
    for (const name of ['Outra Pessoa', '+44 7700 900124', 'Fulana']) {
      const f = fakeRpc({ check_new_chat: checked(), open_number: ok({ name, opened: true }) });
      const o = await runDraftFlow(f.rpc, newNumber);
      expect(f.methods(), name).toEqual(['check_new_chat', 'open_number']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'CHAT_MISMATCH', message: NUMBER_OPENED_MISMATCH_MESSAGE }, quote: 'none', opened: { name, opened: true } });
      expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('sessão 4.9: o open_number conferiu o número nos dados do contato (verifiedBy): o nome que ele devolveu é a conversa do type_draft', async () => {
    // Uma conta comercial (nome inventado): o cabeçalho mostra o nome da empresa, nem o número nem o título do perfil.
    const BUSINESS = 'Padaria Inventada Ltda';
    const f = fakeRpc({ check_new_chat: checked(), open_number: ok({ name: BUSINESS, opened: true, verifiedBy: 'contact_info' }) });
    const o = await runDraftFlow(f.rpc, newNumber);
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    expect(f.seen[2]).toEqual({ method: 'type_draft', params: { chat: BUSINESS, text: 'Olá! Gostaria de marcar um horário.' } });
    expect(o).toMatchObject({ ok: true, opened: { name: BUSINESS, opened: true }, typed });
    expect(draftFlowOutcomeSchema.safeParse(o).success).toBe(true);
    // Sem verifiedBy, o mesmo nome para antes de digitar (CHAT_MISMATCH); um nome vazio com verifiedBy também.
    for (const reply of [{ name: BUSINESS, opened: true }, { name: '', opened: true, verifiedBy: 'contact_info' }, { name: ' \u{200b} ', opened: true, verifiedBy: 'contact_info' },
      // Revisão da sessão 4.9: um nome com forma de telefone e outros dígitos, mesmo com verifiedBy.
      { name: '+44 7700 900456', opened: true, verifiedBy: 'contact_info' }]) {
      const g = fakeRpc({ check_new_chat: checked(), open_number: ok(reply) });
      expect(await runDraftFlow(g.rpc, newNumber), JSON.stringify(reply)).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_MISMATCH', message: NUMBER_OPENED_MISMATCH_MESSAGE } });
      expect(g.methods()).toEqual(['check_new_chat', 'open_number']);
    }
    // Outro valor em verifiedBy: fora do formato (nada digitado).
    for (const verifiedBy of ['outro', true, 'CONTACT_INFO']) {
      const h = fakeRpc({ check_new_chat: checked(), open_number: ok({ name: BUSINESS, opened: true, verifiedBy }) });
      expect(await runDraftFlow(h.rpc, newNumber)).toMatchObject({ ok: false, stage: 'open', error: { code: 'INVALID_RESPONSE' } });
      expect(h.methods()).toEqual(['check_new_chat', 'open_number']);
    }
    // verifiedBy só vale no fluxo com número: o open_chat de sempre não olha para ele.
    const k = fakeRpc({ open_chat: ok({ name: 'Ana Exemplo', opened: true, verifiedBy: 'contact_info' }) });
    expect(await runDraftFlow(k.rpc, { chat: 'Ana Exemplo', text: 'Oi' })).toMatchObject({ ok: true });
  });

  it('type_draft falha depois do open_number: stage type com opened, sem cancel_quote', async () => {
    const f = fakeRpc({ check_new_chat: checked(), open_number: openedNumber, type_draft: err('DRAFT_EXISTS') });
    expect(await runDraftFlow(f.rpc, newNumber)).toEqual({
      ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS', message: 'x' }, quote: 'none', opened: { name: '+44 7700 900123', opened: true },
    });
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
  });

  it('BAD_REQUEST sem nenhum RPC e sem repetir o número: index, quote, allowUnread, allowMarked, newChat, verifyRow, número fora da forma canônica, perfil inválido ou ausente', async () => {
    const bad: DraftFlowArgs[] = [
      { ...newNumber, index: 0 }, { ...newNumber, quote: 'MSG1' }, { ...newNumber, allowUnread: false }, { ...newNumber, allowUnread: true },
      { ...newNumber, allowMarked: true }, { ...newNumber, newChat: true }, { ...newNumber, verifyRow: true },
      { ...newNumber, chat: '+44 7700 900123' }, { ...newNumber, chat: '447700900123' }, { ...newNumber, chat: 'Fulana Teste' }, { ...newNumber, chat: '+5511800000000' },
      { ...newNumber, profile: undefined }, { ...newNumber, profile: { title: '' } }, { ...newNumber, profile: { title: 'Fulana', extra: 1 } as never },
    ];
    for (const args of bad) {
      const f = fakeRpc({ check_new_chat: checked(), open_number: openedNumber });
      const o = await runDraftFlow(f.rpc, args);
      expect(f.seen, JSON.stringify(args)).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(o.ok === false && o.error.message).toContain('Nada foi aberto nem digitado');
      expect(JSON.stringify(o)).not.toContain('7700');
      expect(JSON.stringify(o)).not.toContain('Fulana');
    }
  });

  it('profile sem newNumber: BAD_REQUEST sem nenhum RPC (nem na conversa da lista, nem com newChat)', async () => {
    for (const args of [{ chat: 'Fulana Teste', text: 'Oi', profile }, { chat: 'Fulana Teste', text: 'Oi', newChat: true as const, profile }]) {
      const f = fakeRpc();
      expect(await runDraftFlow(f.rpc, args)).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' } });
      expect(f.seen).toEqual([]);
    }
  });
});

describe('sessão 2.7: emojiConversion no fluxo do rascunho', () => {
  it('vai só ao type_draft e só como true; sem ele, o RPC não leva nada (a extensão digita literal)', async () => {
    const f = fakeRpc({ type_draft: ok({ ...typed, quoting }) });
    await runDraftFlow(f.rpc, { ...withQuote, emojiConversion: true });
    expect(f.seen.map((s) => [s.method, s.params.emojiConversion])).toEqual([['open_chat', undefined], ['quote_message', undefined], ['type_draft', true]]);
    const g = fakeRpc();
    await runDraftFlow(g.rpc, plain);
    expect(g.seen.every((s) => !('emojiConversion' in s.params))).toBe(true);
  });
});
