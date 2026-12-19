import { describe, expect, it } from 'vitest';
import { REMARK_EXTRA_ATTEMPTS, REMARK_SETTLE_MS, remarkUnconfirmed, runRemarkFlow } from '../src/index';
import type { RemarkTiming, RpcResponse } from '../src/index';

// Dados inventados.
const ok = (result: unknown): RpcResponse => ({ ok: true, result });
const marked = (extra: object = {}) => ok({ name: 'Ana Exemplo', markedUnread: true, ...extra });

/** rpc falso: responde na ordem da lista (a última se repete); um Error é lançado. */
function fakeRpc(replies: (RpcResponse | Error)[]) {
  const seen: { method: string; params: any }[] = [];
  const rpc = async (method: string, params: unknown): Promise<RpcResponse> => {
    seen.push({ method, params });
    const r = replies[Math.min(seen.length - 1, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    return r;
  };
  return { rpc, seen };
}
function timing(): RemarkTiming & { slept: number[] } {
  const slept: number[] = [];
  return { settleMs: REMARK_SETTLE_MS, extraAttempts: REMARK_EXTRA_ATTEMPTS, sleep: async (ms) => { slept.push(ms); }, slept };
}

describe('runRemarkFlow', () => {
  it('marca, espera e confere (alreadyUnread na conferência): ok com a conferência; nome e index vão no mark_unread', async () => {
    const f = fakeRpc([marked(), marked({ alreadyUnread: true })]);
    const tm = timing();
    const r = await runRemarkFlow(f.rpc, { name: 'Ana Exemplo', index: 3 }, tm);
    expect(r).toEqual({ ok: true, result: { name: 'Ana Exemplo', markedUnread: true, alreadyUnread: true } });
    expect(f.seen).toEqual([
      { method: 'mark_unread', params: { name: 'Ana Exemplo', index: 3 } },
      { method: 'mark_unread', params: { name: 'Ana Exemplo', index: 3 } },
    ]);
    expect(tm.slept).toEqual([REMARK_SETTLE_MS]);
  });

  it('a marca some: remarca até extraAttempts vezes a mais e desiste com MARK_UNREAD_FAILED (1 + extra + 1 chamadas)', async () => {
    const f = fakeRpc([marked()]);
    const r = await runRemarkFlow(f.rpc, { name: 'Ana Exemplo' }, timing());
    expect(f.seen).toHaveLength(1 + REMARK_EXTRA_ATTEMPTS + 1);
    expect(f.seen[0]!.params).toEqual({ name: 'Ana Exemplo' });
    expect(r).toMatchObject({ ok: false, code: 'MARK_UNREAD_FAILED' });
    if (!r.ok) expect(r.message).toContain('4 remarcações');
  });

  it('aba em segundo plano: para na hora com unconfirmed, sem esperar nem repetir', async () => {
    for (const first of [marked({ confirmed: false, tabHidden: true }), marked({ alreadyUnread: true, tabHidden: true })]) {
      const f = fakeRpc([first]);
      const tm = timing();
      const r = await runRemarkFlow(f.rpc, { name: 'Ana Exemplo' }, tm);
      expect(r).toMatchObject({ ok: true, unconfirmed: true });
      expect(f.seen).toHaveLength(1);
      expect(tm.slept).toEqual([]);
    }
    // Na conferência também.
    const g = fakeRpc([marked(), marked({ confirmed: false, tabHidden: true })]);
    expect(await runRemarkFlow(g.rpc, { name: 'Ana Exemplo' }, timing())).toMatchObject({ ok: true, unconfirmed: true });
    expect(g.seen).toHaveLength(2);
  });

  it('erro da extensão ou lançado: ok false com o código (sem code: INTERNAL "Erro inesperado"); nunca lança', async () => {
    const a = fakeRpc([{ ok: false, error: { code: 'CHAT_NOT_FOUND', message: 'x' } }]);
    expect(await runRemarkFlow(a.rpc, { name: 'Ana Exemplo' }, timing())).toEqual({ ok: false, code: 'CHAT_NOT_FOUND', message: 'x' });
    const b = fakeRpc([marked(), Object.assign(new Error('caiu'), { code: 'BRIDGE_DOWN' })]);
    expect(await runRemarkFlow(b.rpc, { name: 'Ana Exemplo' }, timing())).toEqual({ ok: false, code: 'BRIDGE_DOWN', message: 'caiu' });
    const c = fakeRpc([new Error('boom')]);
    expect(await runRemarkFlow(c.rpc, { name: 'Ana Exemplo' }, timing())).toEqual({ ok: false, code: 'INTERNAL', message: 'Erro inesperado: boom' });
  });

  it('remarkUnconfirmed: confirmed false, ou a marca vista com a aba em segundo plano', () => {
    expect(remarkUnconfirmed({ name: 'A', markedUnread: true, confirmed: false })).toBe(true);
    expect(remarkUnconfirmed({ name: 'A', markedUnread: true, alreadyUnread: true, tabHidden: true })).toBe(true);
    expect(remarkUnconfirmed({ name: 'A', markedUnread: true, tabHidden: true })).toBe(false);
    expect(remarkUnconfirmed({ name: 'A', markedUnread: true, alreadyUnread: true })).toBe(false);
  });
});
