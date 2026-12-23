import { FLOW_RESERVE, RATE_MINUTE_MS, flowSteps } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { BridgeRateLimiter, CALL_TTL_MS, FLOW_IDLE_MS, MAX_CALL_IDS, OPEN_CALL_MS, normalizeLimits } from '../src/ratelimit';

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

describe('BridgeRateLimiter', () => {
  it('padrões 30/min e 900/h; limites abaixo de FLOW_RESERVE (ou não inteiros) são recusados', () => {
    expect(new BridgeRateLimiter().limits).toEqual({ perMinute: 30, perHour: 900 });
    expect(normalizeLimits({ perMinute: 8 })).toEqual({ perMinute: 8, perHour: 900 });
    expect(() => new BridgeRateLimiter({ perMinute: 7 })).toThrow(/perMinute/);
    expect(() => new BridgeRateLimiter({ perHour: 7.5 })).toThrow(/perHour/);
    // Nunca acima dos máximos da bridge (60/min, 1800/h), a metade da trava da extensão, que não conhece fluxos.
    expect(normalizeLimits({ perMinute: 60, perHour: 1800 })).toEqual({ perMinute: 60, perHour: 1800 });
    expect(() => new BridgeRateLimiter({ perMinute: 61 })).toThrow(/perMinute.*8 a 60/);
    expect(() => new BridgeRateLimiter({ perHour: 1801 })).toThrow(/perHour.*8 a 1800/);
  });

  it('chamadas abertas (sessão 0.7): até o fim avisado, ou OPEN_CALL_MS depois do último RPC, também sem passos reservados', () => {
    const c = clock();
    const l = new BridgeRateLimiter({}, c.now);
    l.admit('list_chats', 'a', 'list_chats');
    l.admit('download_audio', 'b', 'download_audio');
    expect([l.reserved(), l.openCalls()]).toEqual([5, 2]);
    c.t += FLOW_IDLE_MS;
    expect([l.reserved(), l.openCalls()]).toEqual([0, 2]);
    l.end('a');
    expect(l.openCalls()).toBe(1);
    c.t += OPEN_CALL_MS - FLOW_IDLE_MS - 1;
    expect(l.openCalls()).toBe(1);
    c.t += 1;
    expect(l.openCalls()).toBe(0);
  });

  it('métodos não contados passam sempre e não gastam nada', () => {
    const c = clock();
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 8 }, c.now);
    expect(l.admit('list_chats')).toMatchObject({ ok: true, counted: true, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: false, kind: 'start' });
    for (const m of ['ping', 'dom_probe', 'reload_extension']) expect(l.admit(m), m).toEqual({ ok: true, counted: false });
    expect(l.used('minuto')).toBe(1);
  });

  it('começo precisa de vaga para os passos da tool (sem tool: FLOW_RESERVE); continuação só de 1 vaga', () => {
    const c = clock();
    const l = new BridgeRateLimiter({ perMinute: 10, perHour: 100 }, c.now);
    // Sem id, nada fica reservado: 0+8, 1+8, 2+8 <= 10 passam; o 4º (3+8) não.
    expect(l.admit('list_chats')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.admit('list_chats')).toMatchObject({ ok: true, kind: 'start' });
    const refused = l.admit('open_chat', 'b');
    expect(refused).toMatchObject({ ok: false, kind: 'start', refusal: { window: 'minuto', limit: 10 } });
    if (!refused.ok) expect(refused.message).toContain('8 passos');
    // A recusa não conta e não lembra o id: o próximo RPC de 'b' ainda é um começo.
    expect(l.used('minuto')).toBe(3);
    expect(l.admit('open_chat', 'b', 'draft_reply')).toMatchObject({ ok: false, kind: 'start' });
    // Uma tool de passos conhecidos pede só os dela: open_chat (5) cabe (3 + 5 <= 10) e reserva os 4 que faltam.
    expect(flowSteps('open_chat')).toBe(5);
    expect(l.admit('open_chat', 'd', 'open_chat')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.reserved()).toBe(4);
    // A chamada 'd' continua até o limite (usadas + 1 <= 10), gastando a própria reserva.
    for (let i = 0; i < 6; i++) expect(l.admit('mark_unread', 'd'), String(i)).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(10);
    expect(l.reserved()).toBe(0);
    expect(l.admit('mark_unread', 'd')).toMatchObject({ ok: false, kind: 'continuation', refusal: { window: 'minuto' } });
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
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 100 }, clock().now);
    l.admit('open_chat', 'a', 'read_messages');
    // Antes, 1 + 6 <= 8 deixaria começar outro fluxo, que gastaria as vagas do primeiro.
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
    const l = new BridgeRateLimiter({ perMinute: 14, perHour: 100 }, c.now);
    l.admit('open_chat', 'a', 'read_messages');
    c.t = 10_000;
    l.admit('list_chats', 'p', 'list_chats');
    c.t = 20_000;
    l.admit('list_chats', 'q', 'list_chats');
    c.t = 30_000;
    // 3 usadas + 5 reservadas + 8 = 16: duas têm que sair; a 2ª mais antiga (10 s) sai em 70 s.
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
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 100 }, clock().now);
    l.admit('open_chat', 'x', 'draft_reply');
    l.admit('quote_message', 'x');
    expect(l.reserved()).toBe(6);
    for (let i = 0; i < 6; i++) expect(l.admit('clear_draft')).toMatchObject({ ok: true, counted: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(8);
    // Cheia: o type_draft da chamada é recusado...
    expect(l.admit('type_draft', 'x')).toMatchObject({ ok: false, kind: 'continuation' });
    // ...e a limpeza dela passa mesmo assim (9 > 8), contada.
    expect(l.admit('cancel_quote', 'x')).toMatchObject({ ok: true, counted: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(9);
    expect(l.reserved()).toBe(5);
    expect(l.admit('cancel_quote', 'y')).toMatchObject({ ok: true, kind: 'continuation' });
    // Uma limpeza não faz o id começar: o próximo RPC de 'y' é um começo.
    expect(l.admit('type_draft', 'y')).toMatchObject({ ok: false, kind: 'start' });
  });

  it('a janela desliza: depois de 60 s as vagas voltam; retryAfterMs conta da ação certa', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 9, perHour: 100 }, c.now);
    l.admit('open_chat');
    c.t = 20_000;
    l.admit('open_chat');
    c.t = 30_000;
    // 2 usadas + 8 - 9 = 1 tem que sair: a de 0 s sai em 60 s, faltam 30 s.
    const r = l.admit('open_chat');
    expect(r).toMatchObject({ ok: false, refusal: { window: 'minuto', limit: 9, retryAfterMs: 30_000 } });
    if (!r.ok) {
      expect(r.message).toContain('Há vaga de novo em 30 s');
      expect(r.message).toContain('Nada foi feito');
      expect(r.message).toContain('9 ações por minuto');
    }
    c.t = RATE_MINUTE_MS;
    expect(l.admit('open_chat')).toMatchObject({ ok: true });
  });

  it('janela da hora: recusa mesmo com o minuto livre', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 60, perHour: 9 }, c.now);
    l.admit('open_chat');
    c.t = 10 * 60_000;
    l.admit('open_chat');
    c.t = 20 * 60_000;
    expect(l.admit('open_chat')).toMatchObject({ ok: false, refusal: { window: 'hora', limit: 9, retryAfterMs: 40 * 60_000 } });
    c.t = 60 * 60_000;
    expect(l.admit('open_chat')).toMatchObject({ ok: true });
  });

  it('end solta na hora a reserva que sobrou: um começo que a reserva recusava passa logo depois', () => {
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 100 }, clock().now);
    // open_chat (5 passos) terminou com 1: sem o end, segura 4 até ficar parada.
    expect(l.admit('open_chat', 'a', 'open_chat')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.reserved()).toBe(4);
    // 1 usada + 4 reservadas + 6 do read_messages > 8.
    expect(l.admit('open_chat', 'b', 'read_messages')).toMatchObject({ ok: false, kind: 'start' });
    expect(l.end('a')).toBe(4);
    expect(l.reserved()).toBe(0);
    // 1 + 0 + 6 <= 8. As janelas não mudam: o que foi contado continua contado.
    expect(l.admit('open_chat', 'b', 'read_messages')).toMatchObject({ ok: true, kind: 'start' });
    expect(l.used('minuto')).toBe(2);
    expect(l.reserved()).toBe(5);
  });

  it('end de id desconhecido, repetido, que já usou todos os passos ou já parado: 0, sem efeito nas outras chamadas', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 60, perHour: 600 }, c.now);
    expect(l.end('nunca-vista')).toBe(0);
    expect(l.rememberedCalls()).toBe(0);
    l.admit('open_chat', 'a', 'read_messages');
    l.admit('open_chat', 'b', 'read_messages');
    expect(l.reserved()).toBe(10);
    expect(l.end('a')).toBe(5);
    expect(l.end('a')).toBe(0);
    expect(l.reserved()).toBe(5);
    // Uma chamada de 1 passo já usou tudo.
    l.admit('list_chats', 'lista', 'list_chats');
    expect(l.end('lista')).toBe(0);
    // Parada há FLOW_IDLE_MS: a reserva já tinha acabado.
    c.t = FLOW_IDLE_MS;
    expect(l.reserved()).toBe(0);
    expect(l.end('b')).toBe(0);
    expect(l.used('minuto')).toBe(0);
    expect(l.used('hora')).toBe(3);
  });

  it('sem end, a reserva continua acabando depois de FLOW_IDLE_MS parada (rede de segurança)', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 100 }, c.now);
    l.admit('open_chat', 'a', 'open_chat');
    c.t = FLOW_IDLE_MS - 1;
    expect(l.admit('open_chat', 'b', 'read_messages')).toMatchObject({ ok: false, kind: 'start' });
    c.t = FLOW_IDLE_MS;
    expect(l.admit('open_chat', 'b', 'read_messages')).toMatchObject({ ok: true, kind: 'start' });
  });

  it('RPC depois do end é continuação (até o limite) e não volta a reservar; nem o idle o acorda', () => {
    const c = clock(0);
    const l = new BridgeRateLimiter({ perMinute: 8, perHour: 100 }, c.now);
    l.admit('open_chat', 'a', 'open_chat');
    expect(l.end('a')).toBe(4);
    expect(l.admit('mark_unread', 'a')).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l.reserved()).toBe(0);
    for (let i = 0; i < 6; i++) expect(l.admit('mark_unread', 'a'), String(i)).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l.used('minuto')).toBe(8);
    expect(l.admit('mark_unread', 'a')).toMatchObject({ ok: false, kind: 'continuation' });
    expect(l.end('a')).toBe(0);
    // Depois de parada, um RPC atrasado também não volta a reservar (ao contrário de uma chamada só parada, que volta).
    const l2 = new BridgeRateLimiter({ perMinute: 60, perHour: 600 }, c.now);
    l2.admit('open_chat', 'x', 'read_messages');
    l2.admit('open_chat', 'y', 'read_messages');
    expect(l2.end('x')).toBe(5);
    c.t += FLOW_IDLE_MS;
    expect(l2.admit('read_messages', 'x')).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l2.admit('read_messages', 'y')).toMatchObject({ ok: true, kind: 'continuation' });
    expect(l2.reserved()).toBe(4);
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
