import { describe, expect, it } from 'vitest';
import * as cfg from '../src/sendconfig';
import { REQUEST_TIMEOUT_MS, SEND_DAILY_CAP } from '../src/index';
import { readFileSync } from 'node:fs';

const sendconfigSource = readFileSync(new URL('../src/sendconfig.ts', import.meta.url), 'utf8');

// Sessão 4.5: todas as variáveis do envio moram em sendconfig.ts; os valores têm que continuar sãos.
describe('sendconfig: as variáveis do envio', () => {
  it('o index reexporta o arquivo (o código usa só ele)', () => {
    expect(SEND_DAILY_CAP).toBe(cfg.SEND_DAILY_CAP);
  });

  it('os valores pedidos pelo usuário', () => {
    expect(cfg.SEND_DAILY_CAP).toBe(50);
    expect(cfg.SEND_HOURLY_CAP).toBe(10);
    expect(cfg.SEND_HOUR_WINDOW_MS).toBe(60 * 60_000);
    expect([cfg.SEND_FIRST_DELAY_MIN_MS, cfg.SEND_FIRST_DELAY_MAX_MS]).toEqual([6_000, 8_000]);
    expect([cfg.SEND_GAP_MIN_MS, cfg.SEND_GAP_MAX_MS]).toEqual([30_000, 90_000]);
    expect([cfg.SEND_SAME_CHAT_GAP_MIN_MS, cfg.SEND_SAME_CHAT_GAP_MAX_MS]).toEqual([3_000, 8_000]);
    expect(cfg.SEND_CLICK_LOCK_MS).toBe(800);
    expect(cfg.SEND_DAY_START_HOUR).toBe(8);
    // Da sessão 4.3 e 4.4 (main), levados para cá: o teto de números novos e o prazo do envio com salvar contato.
    expect(cfg.NEW_NUMBER_DAILY_CAP).toBe(10);
    expect(cfg.SEND_TIMEOUT_MS).toBe(210_000);
  });

  it('limites sãos: tetos inteiros com dia >= hora >= 1; esperas positivas; mínimo <= máximo; prazos encadeados', () => {
    const { AUTO_MODE_CHOICES_MS: choices, ...numbers } = cfg;
    for (const [name, v] of Object.entries(numbers)) {
      expect(typeof v, name).toBe('number');
      // A hora da virada do dia do envio pode ser 0 (meia-noite); o resto é positivo.
      if (name === 'SEND_DAY_START_HOUR') expect(Number.isInteger(v) && v >= 0 && v <= 23, name).toBe(true);
      else expect(Number.isFinite(v) && v > 0, name).toBe(true);
    }
    // Sessão 4.21: os tetos do envio sem clique, a janela para cancelar (maior que a do clique) e os tempos.
    for (const n of [cfg.AUTO_CHAT_HOURLY_CAP, cfg.AUTO_HOURLY_CAP, cfg.AUTO_STREAK_MAX, cfg.AUTO_LOG_MAX]) expect(Number.isInteger(n)).toBe(true);
    expect(cfg.AUTO_HOURLY_CAP).toBeGreaterThanOrEqual(cfg.AUTO_CHAT_HOURLY_CAP);
    expect(cfg.AUTO_LOG_MAX).toBeGreaterThan(cfg.AUTO_HOURLY_CAP);
    expect(Number.isInteger(cfg.AUTO_QUEUE_MAX) && cfg.AUTO_QUEUE_MAX < cfg.SEND_QUEUE_MAX).toBe(true);
    expect(cfg.AUTO_LOG_KEEP_MS).toBeGreaterThan(cfg.SEND_HOUR_WINDOW_MS);
    expect(cfg.AUTO_FIRST_DELAY_MIN_MS).toBeGreaterThan(cfg.SEND_FIRST_DELAY_MAX_MS);
    expect(cfg.AUTO_FIRST_DELAY_MIN_MS).toBeLessThanOrEqual(cfg.AUTO_FIRST_DELAY_MAX_MS);
    expect(cfg.AUTO_MAX_WAIT_MS).toBeGreaterThan(cfg.AUTO_FIRST_DELAY_MAX_MS + cfg.SEND_GAP_MAX_MS);
    expect(cfg.AUTO_MAX_WAIT_MS).toBeLessThan(cfg.SEND_APPROVAL_TTL_MS);
    expect(cfg.AUTO_GATE_WAIT_MS).toBeLessThan(cfg.SEND_DRAFT_DEADLINE_MS / 4);
    // Sessão 4.20: os tempos do auto mode, do menor ao máximo, com o padrão entre eles.
    expect([...choices].sort((a, b) => a - b)).toEqual([...choices]);
    expect(choices.at(-1)).toBe(cfg.AUTO_MODE_MAX_MS);
    expect(choices).toContain(cfg.AUTO_MODE_DEFAULT_MS);
    expect(choices[0]).toBeGreaterThanOrEqual(60_000);
    for (const n of [cfg.SEND_DAILY_CAP, cfg.SEND_HOURLY_CAP, cfg.SEND_QUEUE_MAX, cfg.NEW_NUMBER_DAILY_CAP]) expect(Number.isInteger(n)).toBe(true);
    expect(cfg.NEW_NUMBER_DAILY_CAP).toBeLessThan(cfg.SEND_DAILY_CAP);
    expect(cfg.SEND_DAILY_CAP).toBeGreaterThanOrEqual(cfg.SEND_HOURLY_CAP);
    expect(cfg.SEND_HOURLY_CAP).toBeGreaterThanOrEqual(1);
    const pairs: [string, number, number][] = [
      ['FIRST_DELAY', cfg.SEND_FIRST_DELAY_MIN_MS, cfg.SEND_FIRST_DELAY_MAX_MS],
      ['GAP', cfg.SEND_GAP_MIN_MS, cfg.SEND_GAP_MAX_MS],
      ['SAME_CHAT_GAP', cfg.SEND_SAME_CHAT_GAP_MIN_MS, cfg.SEND_SAME_CHAT_GAP_MAX_MS],
      ['PAUSE', cfg.SEND_PAUSE_MIN_MS, cfg.SEND_PAUSE_MAX_MS],
      ['SEQUENCE_PAUSE', cfg.SEQUENCE_PAUSE_MIN_MS, cfg.SEQUENCE_PAUSE_MAX_MS],
      ['POLL', cfg.SEND_POLL_MIN_MS, cfg.SEND_POLL_MAX_MS],
    ];
    for (const [name, min, max] of pairs) expect(min, name).toBeLessThanOrEqual(max);
    // Mensagens seguidas para a mesma conversa não esperam mais que entre conversas diferentes.
    expect(cfg.SEND_SAME_CHAT_GAP_MAX_MS).toBeLessThanOrEqual(cfg.SEND_GAP_MIN_MS);
    // A janela para cancelar é de pelo menos alguns segundos.
    expect(cfg.SEND_FIRST_DELAY_MIN_MS).toBeGreaterThanOrEqual(3_000);
    // O send_draft cabe no RPC da bridge, com tempo para esperar a caixa esvaziar e conferir depois do Enter.
    expect(cfg.SEND_DRAFT_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
    expect(cfg.SEND_EMPTY_WAIT_MS + cfg.SEND_VERIFY_WAIT_MS + cfg.SEND_PAUSE_MAX_MS).toBeLessThan(cfg.SEND_DRAFT_DEADLINE_MS);
    expect(cfg.SEND_TIMEOUT_MS).toBeGreaterThanOrEqual(5 * REQUEST_TIMEOUT_MS);
    expect(cfg.SEND_STALE_MS).toBeGreaterThan(cfg.SEND_TIMEOUT_MS);
    // A aprovação dura mais que a espera, e a janela da hora é a de uma hora no máximo de um dia.
    expect(cfg.SEND_APPROVAL_TTL_MS).toBeGreaterThan(cfg.SEND_FIRST_DELAY_MAX_MS + cfg.SEND_GAP_MAX_MS);
    expect(cfg.SEND_HOUR_WINDOW_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
    expect(cfg.SEND_TIMER_SLACK_MS).toBeLessThan(cfg.SEND_TIMER_MAX_MS);
    expect(cfg.SEND_CLICK_LOCK_MS).toBeLessThan(cfg.SEND_FIRST_DELAY_MIN_MS);
  });

  it('cada variável tem um comentário e o arquivo não importa nada', () => {
    expect(sendconfigSource).not.toMatch(/^import /m);
    const lines = sendconfigSource.split('\n');
    lines.forEach((l, i) => {
      if (!l.startsWith('export const ')) return;
      // O comentário fica logo acima (ou acima do par mínimo/máximo).
      const above = lines.slice(Math.max(0, i - 2), i).join('\n');
      expect(above, l).toMatch(/\*\/|^export const \w+_MIN_MS/m);
    });
  });
});
