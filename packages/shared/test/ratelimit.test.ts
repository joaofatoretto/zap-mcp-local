import { describe, expect, it } from 'vitest';
import {
  ActionWindows, BRIDGE_RATE_MAX_PER_HOUR, BRIDGE_RATE_MAX_PER_MINUTE, BRIDGE_RATE_PER_HOUR, BRIDGE_RATE_PER_MINUTE, CALL_ID_PATTERN, CLEANUP_METHODS, ErrorCode, EXTENSION_RATE_PER_HOUR,
  EXTENSION_RATE_PER_MINUTE, FLOW_RESERVE, MIN_RATE_LIMIT, Method, RATE_HOUR_MS, RATE_MINUTE_MS, TOOL_NAME_PATTERN, UNCOUNTED_METHODS,
  FLOW_STEPS_BY_TOOL, KNOWN_METHODS, flowSteps, isCountedAction, rateLimitedMessage, retryAfterSeconds,
} from '../src/index';
import { resolveRateLimits } from '../src/node';

describe('constantes do limite de ritmo', () => {
  it('têm os valores decididos', () => {
    expect(FLOW_RESERVE).toBe(8);
    expect(MIN_RATE_LIMIT).toBe(FLOW_RESERVE);
    expect([BRIDGE_RATE_PER_MINUTE, BRIDGE_RATE_PER_HOUR]).toEqual([30, 900]);
    expect([BRIDGE_RATE_MAX_PER_MINUTE, BRIDGE_RATE_MAX_PER_HOUR]).toEqual([60, 1800]);
    // A trava da extensão é o dobro do máximo da bridge.
    expect([EXTENSION_RATE_PER_MINUTE, EXTENSION_RATE_PER_HOUR]).toEqual([120, 3600]);
    expect(ErrorCode.RATE_LIMITED).toBe('RATE_LIMITED');
  });
  it('só ping, dom_probe, reload_extension, wake_tab, a fila de rascunhos do painel, o list_sends, a observação da lista e silenciar avisos não contam; todo o resto conta (inclusive um método desconhecido)', () => {
    expect([...UNCOUNTED_METHODS].sort()).toEqual([
      'accept_draft', 'discard_draft', 'dom_probe', 'list_drafts', 'list_sends', 'mute_notices', 'ping', 'propose_draft', 'reload_extension', 'wake_tab',
      'watch_list_start', 'watch_start', 'watch_stop',
    ]);
    // O send_draft (o Enter do envio aprovado) conta, como toda ação no WhatsApp.
    expect(isCountedAction('send_draft')).toBe(true);
    for (const m of Object.values(Method)) expect(isCountedAction(m), m).toBe(!UNCOUNTED_METHODS.has(m));
    expect(isCountedAction('metodo_inventado')).toBe(true);
    expect([...CLEANUP_METHODS].sort()).toEqual(['cancel_quote', 'clear_draft']);
  });
  it('passos por tool: nenhum passa de FLOW_RESERVE; tool desconhecida ou ausente usa FLOW_RESERVE', () => {
    for (const [tool, n] of Object.entries(FLOW_STEPS_BY_TOOL)) {
      expect(n, tool).toBeGreaterThanOrEqual(1);
      expect(n, tool).toBeLessThanOrEqual(FLOW_RESERVE);
      expect(flowSteps(tool)).toBe(n);
    }
    // O maior fluxo (sessão 2.5): o rascunho (4 passos) e a remarcação conferida (até 4 mark_unread), no MCP e no aceite do painel.
    expect(FLOW_STEPS_BY_TOOL.draft_reply).toBe(FLOW_RESERVE);
    expect(FLOW_STEPS_BY_TOOL.accept_draft).toBe(FLOW_RESERVE);
    expect(FLOW_STEPS_BY_TOOL.read_messages).toBe(6);
    // O envio aprovado: o fluxo do rascunho sem remarcação (4 passos) e o send_draft.
    expect(FLOW_STEPS_BY_TOOL.send_approved).toBe(4 + 1);
    expect(flowSteps('send_approved')).toBe(5);
    expect(flowSteps(undefined)).toBe(FLOW_RESERVE);
    expect(flowSteps('tool_inventada')).toBe(FLOW_RESERVE);
    expect(flowSteps('toString')).toBe(FLOW_RESERVE);
    expect(KNOWN_METHODS.has('open_chat')).toBe(true);
    expect(KNOWN_METHODS.has('inventado')).toBe(false);
  });
  it('padrões dos headers', () => {
    expect(CALL_ID_PATTERN.test('3f2c9a1e-1b2c-4d5e-8f90-123456789abc')).toBe(true);
    expect(CALL_ID_PATTERN.test('a'.repeat(64))).toBe(true);
    for (const bad of ['', 'a'.repeat(65), 'a b', 'a,b', 'ação', 'a_b']) expect(CALL_ID_PATTERN.test(bad), bad).toBe(false);
    expect(TOOL_NAME_PATTERN.test('read_messages')).toBe(true);
    for (const bad of ['', 'Open_chat', 'open-chat', 'a'.repeat(41), 'x1']) expect(TOOL_NAME_PATTERN.test(bad), bad).toBe(false);
  });
});

describe('ActionWindows', () => {
  it('a janela do minuto desliza: cada ação sai 60 s depois de feita', () => {
    const w = new ActionWindows({ perMinute: 3, perHour: 100 });
    w.record(0);
    w.record(10_000);
    w.record(20_000);
    expect(w.used('minuto', 20_000)).toBe(3);
    expect(w.check(30_000, 1)).toEqual({ window: 'minuto', limit: 3, retryAfterMs: 30_000 });
    // No instante exato em que a mais antiga completa 60 s, a vaga abre.
    expect(w.check(60_000, 1)).toBeNull();
    expect(w.used('minuto', 60_000)).toBe(2);
    expect(w.used('hora', 60_000)).toBe(3);
  });
  it('need > 1: o tempo é até a need-ésima vaga abrir', () => {
    const w = new ActionWindows({ perMinute: 4, perHour: 100 });
    for (const t of [0, 5_000, 9_000]) w.record(t);
    // 3 usadas + 3 pedidas - 4 = 2 têm que sair: a 2ª mais antiga (5 s) sai em 65 s.
    expect(w.check(10_000, 3)).toEqual({ window: 'minuto', limit: 4, retryAfterMs: 55_000 });
    expect(w.check(10_000, 1)).toBeNull();
  });
  it('a janela da hora: recusa com o tempo até a mais antiga da hora sair, mesmo com o minuto livre', () => {
    const w = new ActionWindows({ perMinute: 100, perHour: 3 });
    for (const t of [0, 600_000, 1_200_000]) w.record(t);
    const r = w.check(1_800_000, 1);
    expect(r).toEqual({ window: 'hora', limit: 3, retryAfterMs: RATE_HOUR_MS - 1_800_000 });
    expect(w.check(RATE_HOUR_MS, 1)).toBeNull();
    expect(w.used('hora', RATE_HOUR_MS)).toBe(2);
  });
  it('as duas janelas cheias: devolve a que demora mais', () => {
    const w = new ActionWindows({ perMinute: 2, perHour: 2 });
    w.record(0);
    w.record(RATE_HOUR_MS - 30_000);
    expect(w.check(RATE_HOUR_MS - 20_000, 1)).toEqual({ window: 'hora', limit: 2, retryAfterMs: 20_000 });
    const w2 = new ActionWindows({ perMinute: 2, perHour: 5 });
    w2.record(0);
    w2.record(1_000);
    expect(w2.check(2_000, 1)?.window).toBe('minuto');
  });
  it('snapshot e restore: guarda só a última hora, ignora lixo e mantém a ordem', () => {
    const w = new ActionWindows({ perMinute: 10, perHour: 10 });
    w.restore([5_000, 'x', null, Number.NaN, 1_000, -RATE_HOUR_MS], 10_000);
    expect(w.snapshot()).toEqual([1_000, 5_000]);
    w.restore('lixo', 10_000);
    w.restore(undefined, 10_000);
    expect(w.snapshot()).toEqual([1_000, 5_000]);
    w.record(RATE_HOUR_MS + 2_000);
    expect(w.snapshot()).toEqual([5_000, RATE_HOUR_MS + 2_000]);
  });
  it('relógio que voltou: continua em ordem', () => {
    const w = new ActionWindows({ perMinute: 10, perHour: 10 });
    w.record(50_000);
    w.record(40_000);
    expect(w.snapshot()).toEqual([40_000, 50_000]);
  });
});

describe('mensagem do RATE_LIMITED', () => {
  it('diz quem recusou, a janela, o limite, os segundos e que nada foi feito', () => {
    const m = rateLimitedMessage('bridge', { window: 'minuto', limit: 30, retryAfterMs: 12_300 });
    expect(m).toContain('bridge');
    expect(m).toContain('minuto');
    expect(m).toContain('30 ações por minuto');
    expect(m).toContain('13 s');
    expect(m).toContain('Nada foi feito');
    const h = rateLimitedMessage('extensão', { window: 'hora', limit: 600, retryAfterMs: 1 }, undefined);
    expect(h).toContain('extensão');
    expect(h).toContain('600 ações por hora');
    expect(h).toContain('1 s');
    expect(rateLimitedMessage('bridge', { window: 'minuto', limit: 30, retryAfterMs: 1_000 }, FLOW_RESERVE)).toContain('8 passos');
  });
  it('retryAfterSeconds arredonda para cima, no mínimo 1', () => {
    expect([0, 1, 999, 1_000, 1_001, RATE_MINUTE_MS].map((ms) => retryAfterSeconds({ window: 'minuto', limit: 1, retryAfterMs: ms })))
      .toEqual([1, 1, 1, 1, 2, 60]);
  });
});

describe('resolveRateLimits', () => {
  it('padrões sem as variáveis (ou vazias)', () => {
    expect(resolveRateLimits({})).toEqual({ perMinute: 30, perHour: 900 });
    expect(resolveRateLimits({ ZAP_RATE_PER_MINUTE: '', ZAP_RATE_PER_HOUR: ' ' })).toEqual({ perMinute: 30, perHour: 900 });
  });
  it('lê inteiros de 8 até os máximos da bridge (60 e 1800)', () => {
    expect(resolveRateLimits({ ZAP_RATE_PER_MINUTE: '8', ZAP_RATE_PER_HOUR: ' 1800 ' })).toEqual({ perMinute: 8, perHour: 1800 });
    expect(resolveRateLimits({ ZAP_RATE_PER_MINUTE: '60', ZAP_RATE_PER_HOUR: '8' })).toEqual({ perMinute: 60, perHour: 8 });
  });
  it('valor inválido: erro claro com o nome da variável', () => {
    for (const bad of ['7', '6', '5', '0', '-10', '7.5', 'abc', '1e3', '30x']) {
      expect(() => resolveRateLimits({ ZAP_RATE_PER_MINUTE: bad }), bad).toThrow(/ZAP_RATE_PER_MINUTE inválida.*de 8 a 60/);
    }
    expect(() => resolveRateLimits({ ZAP_RATE_PER_MINUTE: '61' })).toThrow(/ZAP_RATE_PER_MINUTE inválida.*de 8 a 60;.*trava da extensão/);
    expect(() => resolveRateLimits({ ZAP_RATE_PER_HOUR: '2' })).toThrow(/ZAP_RATE_PER_HOUR inválida/);
    // Abaixo do mínimo, o porquê é o maior fluxo (e não a folga da trava, que é o porquê do máximo).
    expect(() => resolveRateLimits({ ZAP_RATE_PER_MINUTE: '6' })).toThrow(/de 8 a 60; menos que 8 não cabe o maior fluxo/);
    expect(() => resolveRateLimits({ ZAP_RATE_PER_MINUTE: '6' })).not.toThrow(/trava da extensão/);
    expect(() => resolveRateLimits({ ZAP_RATE_PER_MINUTE: 'abc' })).toThrow(/de 8 a 60\)$/);
    expect(() => resolveRateLimits({ ZAP_RATE_PER_HOUR: '1801' })).toThrow(/ZAP_RATE_PER_HOUR inválida.*de 8 a 1800/);
  });
});
