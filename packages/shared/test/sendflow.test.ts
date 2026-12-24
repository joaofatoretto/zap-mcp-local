import { describe, expect, it } from 'vitest';
import {
  CHECK_UNKNOWN_SENTENCE, CONTACT_SAVE_SKIPPED_MESSAGE, DRAFT_TYPED_CLEARED, VERIFY_ROW_UNREAD_MESSAGE, draftFlowOutcomeSchema, runDraftFlow, runSendFlow,
  sendFlowOutcomeSchema,
} from '../src/index';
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
    // Sessão 4.5: a extensão já apagou o que tinha digitado (a mensagem diz isso): sem typedLeft.
    const c = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED', 'Parei a digitação: motivo (3 de 9 caracteres digitados). ' + DRAFT_TYPED_CLEARED + ' Nada foi enviado.') });
    const co = await runSendFlow(c.rpc, plain);
    expect(co).toMatchObject({ ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED' } });
    expect(co).not.toHaveProperty('typedLeft');
    // Com a citação que criamos e o texto apagado: a citação é cancelada (a faixa não fica sozinha na caixa), sem send_draft.
    const cq = fakeRpc({ type_draft: err('DRAFT_INTERRUPTED', 'Parei. ' + DRAFT_TYPED_CLEARED) });
    const cqo = await runSendFlow(cq.rpc, withQuote);
    expect(cqo).toMatchObject({ ok: false, stage: 'type', quote: 'cancelled' });
    expect(cqo).not.toHaveProperty('typedLeft');
    expect(cq.methods()).toContain('cancel_quote');
    expect(cq.methods()).not.toContain('send_draft');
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

  it('send_draft recusado antes do Enter (SEND_MISMATCH, SEND_NOT_AUTHORIZED, SEND_DAILY_CAP, RATE_LIMITED, SEQUENCE_INTERRUPTED): stage send, sem unknown', async () => {
    for (const code of ['SEND_MISMATCH', 'SEND_NOT_AUTHORIZED', 'SEND_DAILY_CAP', 'RATE_LIMITED', 'SEQUENCE_INTERRUPTED']) {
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

describe('runSendFlow com newChat (sessões 4.2 e 4.6: conversa nova com um contato salvo)', () => {
  const contact = ok({ name: 'Ana Exemplo', opened: true });
  const checkedNone = ok({ existing: false });
  const newChat: SendFlowArgs = { chat: 'ana exemplo', text: 'Oi, Ana!', ticket: TICKET, newChat: true };

  it('check_new_chat {name}, open_contact {name}, type_draft e send_draft com o bilhete; nunca open_chat, list_chats nem allowUnread', async () => {
    for (const existing of [false, true]) {
      const f = fakeRpc({ check_new_chat: ok({ existing }), open_contact: contact });
      const o = await runSendFlow(f.rpc, newChat);
      expect(f.seen).toEqual([
        { method: 'check_new_chat', params: { name: 'ana exemplo', open: true } },
        { method: 'open_contact', params: { name: 'ana exemplo' } },
        { method: 'type_draft', params: { chat: 'Ana Exemplo', text: 'Oi, Ana!' } },
        { method: 'send_draft', params: { chat: 'Ana Exemplo', ticket: TICKET } },
      ]);
      expect(o).toEqual({ ok: true, opened: { name: 'Ana Exemplo', opened: true }, sent });
      checked(o, f);
    }
  });

  it('a conferência pela pesquisa recusa (não lida além do trecho lido, homônimas, aba escondida, pesquisa com texto): nada aberto nem enviado', async () => {
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'SEARCH_NOT_EMPTY', 'SEARCH_INTERRUPTED', 'SEARCH_NOT_FOUND', 'CHAT_OPEN_FAILED', 'TIMEOUT']) {
      const f = fakeRpc({ check_new_chat: err(code), open_contact: contact });
      const o = await runSendFlow(f.rpc, newChat);
      expect(f.methods(), code).toEqual(['check_new_chat']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: code === 'TIMEOUT' ? 'x ' + CHECK_UNKNOWN_SENTENCE : 'x' }, quote: 'none' });
      expect(o).not.toHaveProperty('typedLeft');
      checked(o, f);
    }
  });

  it('check_new_chat fora do formato ou lançando: para, nada aberto nem enviado', async () => {
    const f = fakeRpc({ check_new_chat: ok({ existing: 1 }), open_contact: contact });
    expect(await runSendFlow(f.rpc, newChat)).toMatchObject({ ok: false, stage: 'open', error: { code: 'INVALID_RESPONSE' }, quote: 'none' });
    expect(f.methods()).toEqual(['check_new_chat']);
    const g = fakeRpc({ check_new_chat: coded('BRIDGE_DOWN', 'caiu'), open_contact: contact });
    const o = await runSendFlow(g.rpc, newChat);
    expect(o).toEqual({ ok: false, stage: 'open', error: { code: 'BRIDGE_DOWN', message: 'caiu ' + CHECK_UNKNOWN_SENTENCE }, thrown: true, quote: 'none' });
    expect(g.methods()).toEqual(['check_new_chat']);
    checked(o, g);
  });

  it('erros do open_contact param no stage open: nada digitado, nenhum send_draft', async () => {
    for (const code of ['CONTACT_NOT_FOUND', 'CONTACT_AMBIGUOUS', 'CONTACT_SEARCH_FAILED', 'CHAT_UNREAD', 'RATE_LIMITED']) {
      const f = fakeRpc({ check_new_chat: checkedNone, open_contact: err(code) });
      const o = await runSendFlow(f.rpc, newChat);
      expect(f.methods(), code).toEqual(['check_new_chat', 'open_contact']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: 'x' }, quote: 'none' });
      checked(o, f);
    }
  });

  it('o send_draft só sai depois de um type_draft verified', async () => {
    const f = fakeRpc({ check_new_chat: checkedNone, open_contact: contact, type_draft: ok({ ...typed, verified: false }) });
    const o = await runSendFlow(f.rpc, newChat);
    expect(f.methods()).toEqual(['check_new_chat', 'open_contact', 'type_draft']);
    expect(o).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' }, typedLeft: true });
    const g = fakeRpc({ check_new_chat: checkedNone, open_contact: contact, type_draft: err('DRAFT_EXISTS') });
    expect(await runSendFlow(g.rpc, newChat)).toMatchObject({ ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS' } });
    expect(g.methods()).toEqual(['check_new_chat', 'open_contact', 'type_draft']);
  });

  it('com index, quote ou nome inválido: BAD_REQUEST sem nenhum RPC', async () => {
    for (const args of [
      { ...newChat, index: 1 }, { ...newChat, quote: 'MSG1' }, { ...newChat, chat: '+55 (11) 9999-0000' }, { ...newChat, chat: '@ana' },
      { ...newChat, chat: '12345' },
    ]) {
      const f = fakeRpc({ check_new_chat: checkedNone, open_contact: contact });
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
    const g = fakeRpc({ check_new_chat: ok({ existing: false }), open_contact: ok({ name: 'Ana Exemplo', opened: true }) });
    await runDraftFlow(g.rpc, { chat: 'Ana Exemplo', text: 'Oi', newChat: true, verifyRow: true });
    expect(g.methods()).toEqual(['check_new_chat', 'open_contact', 'type_draft']);
    expect(g.seen[0]).toEqual({ method: 'check_new_chat', params: { name: 'Ana Exemplo', open: true } });
    expect(g.seen[1]).toEqual({ method: 'open_contact', params: { name: 'Ana Exemplo' } });
  });
});

describe('runSendFlow com newNumber (sessão 4.3)', () => {
  // Número da faixa reservada para ficção (EUA); perfil inventado.
  const NUMBER = '+12025550123';
  const profile = { title: 'Clínica Exemplo' };
  const openedNumber = ok({ name: 'Clínica Exemplo', opened: true });
  const newNumber: SendFlowArgs = { chat: NUMBER, text: 'Olá! Gostaria de marcar uma consulta.', ticket: TICKET, newNumber: true, profile };

  it('check_new_chat {number}, open_number {number, profile}, type_draft e send_draft com o bilhete; nunca open_chat, verifyRow nem allowUnread', async () => {
    const f = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: openedNumber, type_draft: ok({ ...typed, chat: 'Clínica Exemplo' }) });
    const o = await runSendFlow(f.rpc, newNumber);
    expect(f.seen).toEqual([
      { method: 'check_new_chat', params: { number: NUMBER, title: 'Clínica Exemplo' } },
      { method: 'open_number', params: { number: NUMBER, profile } },
      { method: 'type_draft', params: { chat: 'Clínica Exemplo', text: 'Olá! Gostaria de marcar uma consulta.' } },
      { method: 'send_draft', params: { chat: 'Clínica Exemplo', ticket: TICKET } },
    ]);
    expect(f.seen.every((s) => !('verifyRow' in s.params))).toBe(true);
    expect(o).toEqual({ ok: true, opened: { name: 'Clínica Exemplo', opened: true }, sent });
    checked(o, f);
  });

  it('falhas do check_new_chat e do open_number: nada aberto nem enviado', async () => {
    for (const code of ['CHAT_UNREAD', 'CHAT_AMBIGUOUS', 'TAB_HIDDEN', 'TIMEOUT']) {
      const f = fakeRpc({ check_new_chat: err(code), open_number: openedNumber });
      const o = await runSendFlow(f.rpc, newNumber);
      expect(f.methods(), code).toEqual(['check_new_chat']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: code === 'TIMEOUT' ? 'x ' + CHECK_UNKNOWN_SENTENCE : 'x' }, quote: 'none' });
      checked(o, f);
    }
    for (const code of ['NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'CONTACT_SEARCH_FAILED', 'RATE_LIMITED']) {
      const f = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: err(code) });
      const o = await runSendFlow(f.rpc, newNumber);
      expect(f.methods(), code).toEqual(['check_new_chat', 'open_number']);
      expect(o).toEqual({ ok: false, stage: 'open', error: { code, message: 'x' }, quote: 'none' });
      expect(o).not.toHaveProperty('typedLeft');
      checked(o, f);
    }
    const g = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: ok({ name: 'Outra Pessoa', opened: true }) });
    expect(await runSendFlow(g.rpc, newNumber)).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_MISMATCH' } });
    expect(g.methods()).toEqual(['check_new_chat', 'open_number']);
  });

  it('o send_draft só sai depois de um type_draft verified', async () => {
    const f = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: openedNumber, type_draft: ok({ ...typed, verified: false }) });
    expect(await runSendFlow(f.rpc, newNumber)).toMatchObject({ ok: false, stage: 'type', error: { code: 'SEND_MISMATCH' }, typedLeft: true });
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    const g = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: openedNumber, type_draft: err('DRAFT_EXISTS') });
    expect(await runSendFlow(g.rpc, newNumber)).toMatchObject({ ok: false, stage: 'type', error: { code: 'DRAFT_EXISTS' } });
    expect(g.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
  });

  it('NEW_NUMBER_DAILY_CAP no send_draft é recusa antes do Enter (sem unknown)', async () => {
    const f = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: openedNumber, send_draft: err('NEW_NUMBER_DAILY_CAP') });
    const o = await runSendFlow(f.rpc, newNumber);
    expect(o).toMatchObject({ ok: false, stage: 'send', error: { code: 'NEW_NUMBER_DAILY_CAP' }, typedLeft: true });
    expect(o).not.toHaveProperty('unknown');
    checked(o, f);
  });

  it('BAD_REQUEST sem nenhum RPC: index, quote, newChat junto, número fora da forma canônica, sem perfil, perfil sem newNumber', async () => {
    const { newNumber: _n, ...noFlag } = newNumber;
    for (const args of [
      { ...newNumber, index: 1 }, { ...newNumber, quote: 'MSG1' }, { ...newNumber, newChat: true as const }, { ...newNumber, chat: '+1 202-555-0123' },
      { ...newNumber, profile: undefined }, { ...noFlag, chat: 'Clínica Exemplo' },
    ]) {
      const f = fakeRpc({ check_new_chat: ok({ existing: false }), open_number: openedNumber });
      const o = await runSendFlow(f.rpc, args);
      expect(f.seen, JSON.stringify(args)).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(o)).not.toContain('555');
      expect(sendFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });
});

describe('runSendFlow com saveContact (sessão 4.4: salvar o número novo como contato depois do envio)', () => {
  // Número da faixa reservada para ficção (Reino Unido); perfil e nomes inventados.
  const NUMBER = '+447700900123';
  const profile = { title: 'Clínica Exemplo' };
  const NAME = 'Fulano de Tal Dentista';
  const saved = { saved: true, name: NAME, synced: true };
  const base = { check_new_chat: ok({ existing: false }), open_number: ok({ name: 'Clínica Exemplo', opened: true }), type_draft: ok({ ...typed, chat: 'Clínica Exemplo' }) };
  const args: SendFlowArgs = { chat: NUMBER, text: 'Olá! Gostaria de marcar uma consulta.', ticket: TICKET, newNumber: true, profile, saveContact: NAME };
  const opened = { name: 'Clínica Exemplo', opened: true };

  it('sessão 4.9: conta comercial (nome inventado) conferida nos dados do contato: digita, envia e salva na conversa com esse nome', async () => {
    const BUSINESS = 'Padaria Inventada Ltda';
    const f = fakeRpc({
      ...base, open_number: ok({ name: BUSINESS, opened: true, verifiedBy: 'contact_info' }), type_draft: ok({ ...typed, chat: BUSINESS }),
      save_contact: ok(saved),
    });
    const o = await runSendFlow(f.rpc, { ...args, profile: { title: '+44 7700 900123' } });
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft', 'save_contact']);
    expect(f.seen[2]!.params).toMatchObject({ chat: BUSINESS });
    expect(f.seen[3]).toEqual({ method: 'send_draft', params: { chat: BUSINESS, ticket: TICKET } });
    expect(f.seen[4]).toEqual({ method: 'save_contact', params: { chat: BUSINESS, ticket: TICKET } });
    expect(o).toMatchObject({ ok: true, contact: { ok: true, result: saved } });
    expect(sendFlowOutcomeSchema.safeParse(o).success).toBe(true);
    // Sem verifiedBy: para antes de digitar.
    const g = fakeRpc({ ...base, open_number: ok({ name: BUSINESS, opened: true }), save_contact: ok(saved) });
    expect(await runSendFlow(g.rpc, { ...args, profile: { title: '+44 7700 900123' } })).toMatchObject({ ok: false, stage: 'open', error: { code: 'CHAT_MISMATCH' } });
    expect(g.methods()).toEqual(['check_new_chat', 'open_number']);
  });

  it('depois do send_draft ok e verificado: save_contact com a conversa do type_draft e o mesmo bilhete (sem número nem nome); contact ok', async () => {
    const f = fakeRpc({ ...base, save_contact: ok(saved) });
    const o = await runSendFlow(f.rpc, args);
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft', 'save_contact']);
    expect(f.seen[3]).toEqual({ method: 'send_draft', params: { chat: 'Clínica Exemplo', ticket: TICKET } });
    expect(f.seen[4]).toEqual({ method: 'save_contact', params: { chat: 'Clínica Exemplo', ticket: TICKET } });
    expect(o).toEqual({ ok: true, opened, sent, contact: { ok: true, result: saved } });
    checked(o, f);
    // synced é opcional.
    const g = fakeRpc({ ...base, save_contact: ok({ saved: true, name: NAME }) });
    expect(await runSendFlow(g.rpc, args)).toEqual({ ok: true, opened, sent, contact: { ok: true, result: { saved: true, name: NAME } } });
  });

  it('sessão 4.5: DRAFT_INTERRUPTED com o que digitamos apagado (DRAFT_TYPED_CLEARED), num número novo com saveContact: sem typedLeft, sem send_draft nem save_contact', async () => {
    const cleared = err('DRAFT_INTERRUPTED', 'Parei a digitação: motivo (3 de 9 caracteres digitados). ' + DRAFT_TYPED_CLEARED + ' Nada foi enviado.');
    for (const a of [args, { ...args, saveContact: undefined }]) {
      const f = fakeRpc({ ...base, type_draft: cleared });
      const o = await runSendFlow(f.rpc, a);
      expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
      expect(o).toMatchObject({ ok: false, stage: 'type', error: { code: 'DRAFT_INTERRUPTED' } });
      expect(o).not.toHaveProperty('typedLeft');
      expect(o).not.toHaveProperty('contact');
    }
    // Sem o apagado: o texto pode ter ficado na caixa (typedLeft), como antes.
    const g = fakeRpc({ ...base, type_draft: err('DRAFT_INTERRUPTED') });
    expect(await runSendFlow(g.rpc, args)).toMatchObject({ ok: false, stage: 'type', typedLeft: true });
    expect(g.methods()).not.toContain('save_contact');
  });

  it('sem saveContact: nenhum save_contact e nenhum contact (o fluxo da 4.3 fica igual)', async () => {
    const { saveContact: _s, ...plainNumber } = args;
    const f = fakeRpc({ ...base, save_contact: ok(saved) });
    const o = await runSendFlow(f.rpc, plainNumber);
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft']);
    expect(o).toEqual({ ok: true, opened, sent });
    expect(o).not.toHaveProperty('contact');
    const g = fakeRpc({ ...base, save_contact: ok(saved) });
    expect(await runSendFlow(g.rpc, { ...plainNumber, saveContact: undefined })).not.toHaveProperty('contact');
    expect(g.methods()).not.toContain('save_contact');
  });

  it('envio não verificado (sent.verified false): o save_contact não é chamado; contact CONTACT_SAVE_SKIPPED, sem unknown; o envio continua ok', async () => {
    const unverified = { ...sent, verified: false };
    const f = fakeRpc({ ...base, send_draft: ok(unverified), save_contact: ok(saved) });
    const o = await runSendFlow(f.rpc, args);
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft']);
    expect(o).toEqual({ ok: true, opened, sent: unverified, contact: { ok: false, error: { code: 'CONTACT_SAVE_SKIPPED', message: CONTACT_SAVE_SKIPPED_MESSAGE } } });
    expect(JSON.stringify(o)).not.toContain(NAME);
    checked(o, f);
  });

  it('nada de save_contact quando o envio não saiu (falha antes ou no send_draft)', async () => {
    const cases: Record<string, Reply>[] = [
      { check_new_chat: err('CHAT_UNREAD') }, { open_number: err('NUMBER_PROFILE_CHANGED') }, { type_draft: err('DRAFT_EXISTS') },
      { type_draft: ok({ ...typed, chat: 'Clínica Exemplo', verified: false }) },
      { send_draft: err('SEND_MISMATCH') }, { send_draft: err('NEW_NUMBER_DAILY_CAP') }, { send_draft: err('TIMEOUT') }, { send_draft: coded('BRIDGE_DOWN', 'caiu') },
    ];
    for (const over of cases) {
      const f = fakeRpc({ ...base, save_contact: ok(saved), ...over });
      const o = await runSendFlow(f.rpc, args);
      expect(o.ok, JSON.stringify(over)).toBe(false);
      expect(f.methods()).not.toContain('save_contact');
      expect(o).not.toHaveProperty('contact');
      checked(o, f);
    }
  });

  it('falha do salvar não vira falha do envio: recusas antes do clique sem unknown', async () => {
    for (const code of ['CONTACT_FORM_UNEXPECTED', 'CONTACT_EXISTS', 'CONTACT_SAVE_NOT_AUTHORIZED', 'CHAT_MISMATCH', 'RATE_LIMITED', 'BUSY', 'NO_WHATSAPP_TAB']) {
      const f = fakeRpc({ ...base, save_contact: err(code) });
      const o = await runSendFlow(f.rpc, args);
      expect(o, code).toEqual({ ok: true, opened, sent, contact: { ok: false, error: { code, message: 'x' } } });
      checked(o, f);
    }
  });

  it('sem resposta, sem confirmação, lançado ou erro desconhecido: contact com unknown (pode ter salvo); o envio continua ok', async () => {
    const cases: [Reply, object][] = [
      [err('TIMEOUT'), { code: 'TIMEOUT' }],
      [err('EXTENSION_DISCONNECTED'), { code: 'EXTENSION_DISCONNECTED' }],
      [err('CONTACT_SAVE_UNCONFIRMED'), { code: 'CONTACT_SAVE_UNCONFIRMED' }],
      [err('CONTENT_SCRIPT_UNAVAILABLE'), { code: 'CONTENT_SCRIPT_UNAVAILABLE' }],
      [err('INTERNAL'), { code: 'INTERNAL' }],
      [err('ALGO_NOVO'), { code: 'ALGO_NOVO' }],
      [coded('BRIDGE_DOWN', 'caiu'), { code: 'BRIDGE_DOWN', message: 'caiu' }],
      [new Error('boom'), { code: 'INTERNAL', message: 'Erro inesperado: boom' }],
    ];
    for (const [reply, error] of cases) {
      const f = fakeRpc({ ...base, save_contact: reply });
      const o = await runSendFlow(f.rpc, args);
      expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft', 'send_draft', 'save_contact']);
      expect(o).toMatchObject({ ok: true, opened, sent, contact: { ok: false, unknown: true, error } });
      checked(o, f);
    }
  });

  it('resultado do save_contact fora do saveContactResultSchema: INVALID_RESPONSE com unknown', async () => {
    for (const bad of [undefined, null, {}, { saved: false, name: NAME }, { saved: true }, { saved: true, name: '' }, { saved: true, name: NAME, synced: 'sim' }, 'ok']) {
      const f = fakeRpc({ ...base, save_contact: ok(bad) });
      const o = await runSendFlow(f.rpc, args);
      expect(o, JSON.stringify(bad)).toMatchObject({ ok: true, sent, contact: { ok: false, unknown: true, error: { code: 'INVALID_RESPONSE' } } });
      checked(o, f);
    }
  });

  it('saveContact sem newNumber (conversa da lista, newChat) ou com nome inválido: BAD_REQUEST antes de qualquer RPC, sem repetir o nome', async () => {
    const { newNumber: _n, profile: _p, ...noNumber } = args;
    for (const bad of [
      { ...plain, saveContact: NAME }, { ...withQuote, saveContact: NAME }, { chat: 'ana exemplo', text: 'Oi', ticket: TICKET, newChat: true as const, saveContact: NAME },
      { ...noNumber, chat: 'Clínica Exemplo' },
      { ...args, saveContact: '' }, { ...args, saveContact: ' Fulano' }, { ...args, saveContact: '@fulano' }, { ...args, saveContact: '+44 7700 900123' },
      { ...args, saveContact: 'Fulano 123456' }, { ...args, saveContact: 'Fulano\u{200b}Dentista' }, { ...args, saveContact: 'x'.repeat(101) },
    ]) {
      const f = fakeRpc({ ...base, save_contact: ok(saved) });
      const o = await runSendFlow(f.rpc, bad as SendFlowArgs);
      expect(f.seen, JSON.stringify(bad)).toEqual([]);
      expect(o).toMatchObject({ ok: false, stage: 'open', error: { code: 'BAD_REQUEST' }, quote: 'none' });
      expect(JSON.stringify(o)).not.toContain('Fulano');
      expect(JSON.stringify(o)).not.toContain('7700');
      expect(sendFlowOutcomeSchema.safeParse(o).success).toBe(true);
    }
  });

  it('o aceite (runDraftFlow) nunca salva: saveContact nos args por engano não chama save_contact', async () => {
    const f = fakeRpc({ ...base, save_contact: ok(saved) });
    const o = await runDraftFlow(f.rpc, { chat: NUMBER, text: 'Oi', newNumber: true, profile, saveContact: NAME } as Parameters<typeof runDraftFlow>[1]);
    expect(o.ok).toBe(true);
    expect(f.methods()).toEqual(['check_new_chat', 'open_number', 'type_draft']);
    expect(f.seen.every((s) => !('saveContact' in s.params))).toBe(true);
  });

  it('nenhum passo leva o nome nem o número ao save_contact (o service worker os tira da fila)', async () => {
    const f = fakeRpc({ ...base, save_contact: ok(saved) });
    await runSendFlow(f.rpc, args);
    const save = f.seen.find((s) => s.method === 'save_contact')!;
    expect(Object.keys(save.params).sort()).toEqual(['chat', 'ticket']);
    expect(f.seen.filter((s) => JSON.stringify(s.params).includes(NAME))).toEqual([]);
  });
});

describe('sessão 2.7: emojiConversion no fluxo do envio', () => {
  it('vai só ao type_draft; o send_draft continua só com a conversa e o bilhete (o modo do Enter sai da fila da extensão)', async () => {
    const f = fakeRpc();
    checked(await runSendFlow(f.rpc, { ...plain, emojiConversion: true }), f);
    expect(f.seen.map((s) => [s.method, s.params.emojiConversion])).toEqual([['open_chat', undefined], ['type_draft', true], ['send_draft', undefined]]);
    expect(f.seen[2]!.params).toEqual({ chat: 'Ana Exemplo', ticket: TICKET });
    const g = fakeRpc();
    await runSendFlow(g.rpc, plain);
    expect(g.seen.every((s) => !('emojiConversion' in s.params))).toBe(true);
  });
});
