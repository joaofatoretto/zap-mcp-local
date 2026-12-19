import { FLOW_RESERVE, RATE_MINUTE_MS, flowSteps } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { BridgeRateLimiter, CALL_TTL_MS, FLOW_IDLE_MS, MAX_CALL_IDS, normalizeLimits } from '../src/ratelimit';

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

describe('BridgeRateLimiter', () => {
  it('padrões 30/min e 900/h; limites abaixo de FLOW_RESERVE (ou não inteiros) são recusados', () => {
    expect(new BridgeRateLimiter().limits).toEqual({ perMinute: 30, perHour: 900 });
    expect(normalizeLimits({ perMinute: 6 })).toEqual({ perMinute: 6, perHour: 900 });
    expect(() => new BridgeRateLimiter({ perMinute: 5 })).toThrow(/perMinute/);
    expect(() => new BridgeRateLimiter({ perHour: 7.5 })).toThrow(/perHour/);
    // Nunca acima dos máximos da bridge (60/min, 1800/h), a metade da trava da extensão, que não conhece fluxos.
    expect(normalizeLimits({ perMinute: 60, perHour: 1800 })).toEqual({ perMinute: 60, perHour: 1800 });
    expect(() => new BridgeRateLimiter({ perMinute: 61 })).toThrow(/perMinute.*6 a 60/);
    expect(() => new BridgeRateLimiter({ perHour: 1801 })).toThrow(/perHour.*6 a 1800/);
  });

  it('métodos não contados passam sempre e não gastam nada', () => {
    const c = clock();
    const l = new BridgeRateLimiter({ perMinute: 6, perHour: 6 }, c.now);
    expect(l.admit('list_chats')).toMatchObject({ ok: true, counted: true, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: false, kind: 'start' });
    for (const m of ['ping', 'dom_probe', 'reload_extension']) expect(l.admit(m), m).toEqual({ ok: true, counted: false });
    expect(l.used('minuto')).toBe(1);
  });

  it('começo precisa de vaga para os passos da tool (sem tool: FLOW_RESERVE); continuação só de 1 vaga', () => {
    const c = clock();
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 100 }, c.now);
    // Sem id, nada fica reservado: 0+6, 1+6, 2+6 <= 8 passam; o 4º (3+6) não.
    expect(l.admit('list_chats')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: true, kind: 'start' });
    const refused = l.admit('open_chat', 'b');
    expect(refused).toMatchObject({ ok: false, kind: 'start', refusal: { window: 'minuto', limit: 8 } });
    if (!refused.ok) expect(refused.message).toContain('6 passos');
    // A recusa não conta e não lembra o id: o próximo RPC de 'b' ainda é um começo.
    expect(l.used('minuto')).toBe(3);
    expect(l.admit('read_messages', 'b', 'read_messages')).toMatchObject({ ok: false, kind: 'start' });
    // Uma tool de passos conhecidos pede só os dela: draft_reply (4) cabe (3 + 4 <= 8) e reserva os 3 que faltam.
    expect(flowSteps('draft_reply')).toBe(4);
    expect(l.admit('open_chat', 'd', 'draft_reply')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.reserved()).toBe(3);
    // A chamada 'd' continua até o limite (usadas + 1 <= 8), gastando a própria reserva.
    for (let i = 0; i < 4; i++) expect(l.admit('type_draft', 'd'), String(i)).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(8);
    expect(l.reserved()).toBe(0);
    expect(l.admit('type_draft', 'd')).toMatchObject({ ok: false, kind: 'continuation', refusal: { window: 'minuto' } });
  });

  it('dois fluxos começados juntos: o segundo só começa se couber junto com a reserva do primeiro, e os dois terminam os 6 passos no limite', () => {
    const l = new BridgeRateLimiter({ perMinute: 12, perHour: 100 }, clock().now);
    expect(l.admit('open_chat', 'a', 'read_messages')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.reserved()).toBe(5);
    // 1 usada + 5 reservadas + 6 = 12: cabe.
    expect(l.admit('open_chat', 'b', 'read_messages')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.reserved()).toBe(10);
    // Um terceiro começo, mesmo de 1 passo, não cabe (2 + 10 + 1 > 12).
    expect(l.admit('list_chats', 'c', 'list_chats')).toMatchObject({ ok: false, kind: 'start' });
    // Os dois fluxos, intercalados, fazem os 5 passos que faltam cada um.
    const steps = ['read_messages', 'mark_unread', 'mark_unread', 'mark_unread', 'mark_unread'];
    for (const m of steps) {
      expect(l.admit(m, 'a'), 'a ' + m).toMatchObject({ ok: true, kind: 'continuation' });
      expect(l.admit(m, 'b'), 'b ' + m).toMatchObject({ ok: true, kind: 'continuation' });
    }
    expect(l.used('minuto')).toBe(12);
    expect(l.reserved()).toBe(0);
  });

  it('sem a reserva, um começo no meio cortaria um fluxo: com ela, o começo é recusado e o fluxo termina', () => {
    const l = new BridgeRateLimiter({ perMinute: 7, perHour: 100 }, clock().now);
    l.admit('open_chat', 'a', 'read_messages');
    // Antes, 1 + 6 <= 7 deixaria começar outro fluxo, que gastaria as vagas do primeiro.
    expect(l.admit('open_chat', 'b', 'read_messages')).toMatchObject({ ok: false, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: false, kind: 'start' });
    for (let i = 0; i < 5; i++) expect(l.admit('mark_unread', 'a')).toMatchObject({ ok: true });
  });

  it('a reserva acaba quando a chamada fez os passos da tool ou ficou parada FLOW_IDLE_MS', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 60, perHour: 600 }, c.now);
    l.admit('list_chats', 'lista', 'list_chats');
    expect(l.reserved()).toBe(0);
    l.admit('open_chat', 'a', 'read_messages');
    expect(l.reserved()).toBe(5);
    c.t = FLOW_IDLE_MS - 1;
    expect(l.reserved()).toBe(5);
    c.t = FLOW_IDLE_MS;
    expect(l.reserved()).toBe(0);
    // Ela continua lembrada: um RPC dela é continuação e volta a reservar o que falta.
    expect(l.admit('read_messages', 'a')).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l.reserved()).toBe(4);
  });

  it('retry-after de um começo conta com a reserva das chamadas ativas', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 10, perHour: 100 }, c.now);
    l.admit('open_chat', 'a', 'read_messages');
    c.t = 10_000;
    l.admit('list_chats', 'p', 'list_chats');
    c.t = 20_000;
    l.admit('list_chats', 'q', 'list_chats');
    c.t = 30_000;
    // 3 usadas + 5 reservadas + 4 = 12: duas têm que sair; a 2ª mais antiga (10 s) sai em 70 s.
    expect(l.admit('open_chat', 'd', 'draft_reply')).toMatchObject({ ok: false, refusal: { window: 'minuto', retryAfterMs: 40_000 } });
  });

  it('RPC sem id é sempre um começo e não reserva nada', () => {
    const l = new BridgeRateLimiter({ perMinute: FLOW_RESERVE + 1, perHour: 100 }, clock().now);
    expect(l.admit('open_chat')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.reserved()).toBe(0);
    expect(l.admit('read_messages')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.admit('mark_unread')).toMatchObject({ ok: false, kind: 'start' });
  });

  it('cancel_quote e clear_draft nunca são recusados, nem com a janela cheia; contam, valem como continuação e gastam a reserva', () => {
    const l = new BridgeRateLimiter({ perMinute: 6, perHour: 100 }, clock().now);
    l.admit('open_chat', 'x', 'draft_reply');
    l.admit('quote_message', 'x');
    expect(l.reserved()).toBe(2);
    for (let i = 0; i < 4; i++) expect(l.admit('clear_draft')).toMatchObject({ ok: true, counted: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(6);
    // Cheia: o type_draft da chamada é recusado...
    expect(l.admit('type_draft', 'x')).toMatchObject({ ok: false, kind: 'continuation' });
    // ...e a limpeza dela passa mesmo assim (7 > 6), contada.
    expect(l.admit('cancel_quote', 'x')).toMatchObject({ ok: true, counted: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(7);
    expect(l.reserved()).toBe(1);
    expect(l.admit('cancel_quote', 'y')).toMatchObject({ ok: true, kind: 'continuation' });
    // Uma limpeza não faz o id começar: o próximo RPC de 'y' é um começo.
    expect(l.admit('type_draft', 'y')).toMatchObject({ ok: false, kind: 'start' });
  });

  it('a janela desliza: depois de 60 s as vagas voltam; retryAfterMs conta da ação certa', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 7, perHour: 100 }, c.now);
    l.admit('open_chat');
    c.t = 20_000;
    l.admit('open_chat');
    c.t = 30_000;
    // 2 usadas + 6 - 7 = 1 tem que sair: a de 0 s sai em 60 s, faltam 30 s.
    const r = l.admit('open_chat');
    expect(r).toMatchObject({ ok: false, refusal: { window: 'minuto', limit: 7, retryAfterMs: 30_000 } });
    if (!r.ok) {
      expect(r.message).toContain('Há vaga de novo em 30 s');
      expect(r.message).toContain('Nada foi feito');
      expect(r.message).toContain('7 ações por minuto');
    }
    c.t = RATE_MINUTE_MS;
    expect(l.admit('open_chat')).toMatchObject({ ok: true });
  });

  it('janela da hora: recusa mesmo com o minuto livre', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 60, perHour: 7 }, c.now);
    l.admit('open_chat');
    c.t = 10 * 60_000;
    l.admit('open_chat');
    c.t = 20 * 60_000;
    expect(l.admit('open_chat')).toMatchObject({ ok: false, refusal: { window: 'hora', limit: 7, retryAfterMs: 40 * 60_000 } });
    c.t = 60 * 60_000;
    expect(l.admit('open_chat')).toMatchObject({ ok: true });
  });

  it('o id da chamada vence em 10 min (vira começo de novo) e a memória tem teto', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 60, perHour: 600 }, c.now, { maxCallIds: 5 });
    l.admit('open_chat', 'velha');
    c.t = CALL_TTL_MS - 1;
    expect(l.admit('read_messages', 'velha')).toMatchObject({ kind: 'continuation' });
    c.t = CALL_TTL_MS;
    expect(l.rememberedCalls()).toBe(0);
    expect(l.admit('read_messages', 'velha')).toMatchObject({ kind: 'start' });
    expect(MAX_CALL_IDS).toBe(1_000);
    for (let i = 0; i < 8; i++) l.admit('list_chats', 'id-' + i);
    expect(l.rememberedCalls()).toBe(5);
    // As mais antigas saíram primeiro; as mais novas continuam lembradas.
    expect(l.admit('read_messages', 'id-7')).toMatchObject({ kind: 'continuation' });
    expect(l.admit('read_messages', 'id-0')).toMatchObject({ kind: 'start' });
  });
});
