import { describe, expect, it } from 'vitest';
import {
  ErrorCode, FLOW_STEPS_BY_TOOL, KNOWN_METHODS, LOOKUP_NUMBER_DEADLINE_MS, Method, NEW_NUMBER_DAILY_CAP, NUMBER_CHECKS_MAX, NUMBER_CHECK_TTL_MS,
  NUMBER_LOOKUP_DAILY_CAP, NUMBER_PROFILE_SUBTITLE_MAX, NUMBER_PROFILE_TITLE_MAX, OPEN_NUMBER_DEADLINE_MS, PHONE_INPUT_MAX, PHONE_MASK,
  REQUEST_TIMEOUT_MS, SEND_DAILY_CAP, UNCOUNTED_METHODS, checkNewChatParamsSchema, draftPayloadSchema, draftSummarySchema, e164Schema,
  formatPhoneForDisplay, isCountedAction, lookupNumberParamsSchema, lookupNumberResultSchema, lookupNumberToolInputSchema, maskPhoneLike,
  normalizePhone, numberProfileSchema, openNumberParamsSchema, openNumberResultSchema, phoneDigits, phoneNumberSchema, proposeDraftParamsSchema,
  proposeDraftToolInputSchema, samePhone, sendSummarySchema,
} from '../src/index';

// Sessão 4.3: número não salvo (contrato). Números só das faixas reservadas para ficção (Reino Unido +44 7700 900xxx, EUA
// +1 202-555-01xx) e padrões obviamente falsos do Brasil; nomes inventados.
const UK = '+447700900123';
const US = '+12025550123';
const BR_CEL = '+5511900000000';
const BR_FIXO = '+551100000000';
const profile = { title: 'Fulana Teste', subtitle: 'Disponível' };

describe('normalizePhone', () => {
  it('aceita o formato internacional com os separadores de sempre e devolve a forma canônica', () => {
    const cases: [string, string][] = [
      [UK, UK], ['+44 7700 900123', UK], ['+44 7700-900-123', UK], ['+44 (7700) 900.123', UK],
      [US, US], ['+1 202-555-0123', US], ['+1 (202) 555.0123', US], ['+1 202 555 0123', US],
      ['+55 11 90000-0000', BR_CEL], ['+55 (11) 90000-0000', BR_CEL], ['+5511900000000', BR_CEL], ['+55 11 99999-0000', '+5511999990000'],
      ['+55 11 0000-0000', BR_FIXO], ['+55 (11) 0000.0000', BR_FIXO],
      // Limites do E.164: 8 e 15 dígitos.
      ['+12345678', '+12345678'], ['+123456789012345', '+123456789012345'],
    ];
    for (const [input, want] of cases) expect(normalizePhone(input), input).toBe(want);
  });

  it('recusa sem +, formato nacional, letras, outros separadores, espaço nas pontas e dígitos que não são ASCII', () => {
    for (const input of [
      '', '+', '447700900123', '07700 900123', '(11) 90000-0000', '11 90000-0000', '+44 7700 9OO123', '+44 7700 900123 ramal 2',
      ' +447700900123', '+447700900123 ', '+447700900123\n', '\t+447700900123', '++447700900123', '+44/7700/900123', '+44_7700_900123',
      '+44\u{a0}7700\u{a0}900123', '+44\u{202f}7700900123', '+44\u{200b}7700900123', '\u{202a}+447700900123\u{202c}', '+44,7700,900123',
      // Largura total e dígitos de outras escritas (sem NFKC).
      '+\u{ff14}\u{ff14}\u{ff17}\u{ff17}\u{ff10}\u{ff10}\u{ff19}\u{ff10}\u{ff10}\u{ff11}\u{ff12}\u{ff13}', '\u{ff0b}447700900123',
      '+\u{664}\u{664}\u{667}\u{667}\u{660}\u{660}\u{669}\u{660}\u{660}\u{661}\u{662}\u{663}',
      // Zero na frente, curto e longo demais.
      '+0447700900123', '+04477009001', '+1234567', '+1234567890123456', '+1 234 567',
      // Grande demais para a entrada.
      '+44 7700 900123' + ' 1'.repeat(15),
    ]) {
      expect(normalizePhone(input), JSON.stringify(input)).toBeNull();
    }
  });

  it('Brasil: 12 ou 13 dígitos com o 55; com 13, o assinante começa com 9; DDD sem zero na frente', () => {
    for (const input of ['+55 11 80000-0000', '+55 11 10000-0000', '+55 11 9000-000', '+55 11 900000-00000', '+55 01 90000-0000', '+55 11', '+55 11 900']) {
      expect(normalizePhone(input), input).toBeNull();
    }
    expect(normalizePhone('+55 11 90000-0000')).toBe(BR_CEL);
    expect(normalizePhone('+55 11 0000-0000')).toBe(BR_FIXO);
  });

  it('nunca lança com entrada que não é texto', () => {
    for (const v of [undefined, null, 123, {}, []]) expect(normalizePhone(v as unknown as string)).toBeNull();
  });
});

describe('phoneNumberSchema e e164Schema', () => {
  it('phoneNumberSchema: o que normalizePhone aceita (até PHONE_INPUT_MAX), sem transformar; a mensagem de erro não repete o número', () => {
    expect(phoneNumberSchema.parse('+44 7700 900123')).toBe('+44 7700 900123');
    expect(phoneNumberSchema.safeParse(UK).success).toBe(true);
    for (const bad of ['447700900123', '+44 7700 900123 ', '+55 11 80000-0000', '', 'Fulana Teste', 'x'.repeat(PHONE_INPUT_MAX + 1)]) {
      const r = phoneNumberSchema.safeParse(bad);
      expect(r.success, bad).toBe(false);
      if (!r.success && bad.length > 0) expect(JSON.stringify(r.error.issues)).not.toContain(bad);
    }
  });

  it('e164Schema: só a forma canônica', () => {
    for (const good of [UK, US, BR_CEL, BR_FIXO, '+12345678', '+123456789012345']) expect(e164Schema.safeParse(good).success, good).toBe(true);
    for (const bad of [
      '+44 7700 900123', '447700900123', '+0447700900123', '+1234567', '+1234567890123456', '+5511800000000', '+55110000000', '+5501900000000',
      ' ' + UK, UK + ' ', '', 12025550123,
    ]) {
      expect(e164Schema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });
});

describe('phoneDigits e samePhone', () => {
  it('phoneDigits: dígitos de um texto com forma de telefone (marcas de direção, NBSP e NBSP estreito incluídos)', () => {
    const cases: [string, string | null][] = [
      ['+44 7700 900123', '447700900123'], [UK, '447700900123'], ['\u{202a}+44 7700 900123\u{202c}', '447700900123'],
      ['\u{2066}+44\u{a0}7700\u{202f}900123\u{2069}', '447700900123'], ['+1 (202) 555-0123', '12025550123'], ['44 7700-900.123', '447700900123'],
      ['  +1 202 555 0123  ', '12025550123'], ['+55 11 90000-0000', '5511900000000'],
      ['Fulana Teste', null], ['Clínica Exemplo', null], ['1234567', null], ['+1 202 555', null], ['+44 7700 900123 ~Fulana', null],
      ['Fulana +447700900123', null], ['12+3456789012', null], ['+44/7700/900123', null], ['', null], ['++447700900123', null],
      ['+\u{ff14}\u{ff14}\u{ff17}\u{ff17}\u{ff10}\u{ff10}\u{ff19}\u{ff10}\u{ff10}\u{ff11}\u{ff12}\u{ff13}', null],
    ];
    for (const [s, want] of cases) expect(phoneDigits(s), JSON.stringify(s)).toBe(want);
  });

  it('samePhone: mesmo número em qualquer forma desenhada; outro número, nome ou número pedido fora da forma canônica: false', () => {
    expect(samePhone('+44 7700 900123', UK)).toBe(true);
    expect(samePhone('\u{202a}+44 7700 900123\u{202c}', UK)).toBe(true);
    expect(samePhone('+1 202-555-0123', US)).toBe(true);
    expect(samePhone('+55 11 90000-0000', BR_CEL)).toBe(true);
    expect(samePhone('+44 7700 900124', UK)).toBe(false);
    expect(samePhone('+44 7700 9001230', UK)).toBe(false);
    expect(samePhone('Fulana Teste', UK)).toBe(false);
    expect(samePhone('+44 7700 900123', '447700900123')).toBe(false);
    expect(samePhone('+44 7700 900123', '+44 7700 900123')).toBe(false);
  });
});

describe('maskPhoneLike', () => {
  it('troca por [número] o texto que tem um trecho com cara de telefone (8+ dígitos, com ou sem separadores e +)', () => {
    expect(PHONE_MASK).toBe('[número]');
    for (const s of [
      UK, US, '+44 7700 900123', '+1 (202) 555-0123', 'tel. (202) 555-0123', 'Fulana +44 7700 900123', '447700900123', '+55 11 90000-0000',
      '\u{202a}+44 7700 900123\u{202c}', '44\u{a0}7700\u{202f}900123', '+\u{ff11} \u{ff12}\u{ff10}\u{ff12} \u{ff15}\u{ff15}\u{ff15} \u{ff10}\u{ff11}\u{ff12}\u{ff13}',
      '+44\u{2013}7700\u{2013}900123', '+44/7700/900123', '4 4 7 7 0 0 9 0', '\u{664}\u{664}\u{667}\u{667}\u{660}\u{660}\u{669}\u{660}',
      '+44\u{200b}7700\u{200b}900123', 'Clínica Exemplo 2026-12-20 10',
    ]) {
      expect(maskPhoneLike(s), JSON.stringify(s)).toBe(PHONE_MASK);
    }
  });

  it('deixa como veio o que não tem 8 dígitos seguidos (com separadores)', () => {
    for (const s of ['Fulana Teste', 'Clínica Exemplo', 'Grupo 2026', '1234567', '+1 202 555', 'Sala 12 / 34', '12:34:56:78', '', 'A 1234 B 5678']) {
      expect(maskPhoneLike(s), JSON.stringify(s)).toBe(s);
    }
  });
});

describe('formatPhoneForDisplay', () => {
  it('Brasil com o DDD e o hífen; outros países com + e os dígitos; fora da forma canônica, como veio', () => {
    expect(formatPhoneForDisplay(BR_CEL)).toBe('+55 11 90000-0000');
    expect(formatPhoneForDisplay('+5511999990000')).toBe('+55 11 99999-0000');
    expect(formatPhoneForDisplay(BR_FIXO)).toBe('+55 11 0000-0000');
    expect(formatPhoneForDisplay(UK)).toBe(UK);
    expect(formatPhoneForDisplay(US)).toBe(US);
    expect(formatPhoneForDisplay('Fulana Teste')).toBe('Fulana Teste');
    expect(formatPhoneForDisplay('+5511800000000')).toBe('+5511800000000');
  });
});

describe('lookup_number e open_number (contrato)', () => {
  it('métodos conhecidos, contados no limite; lookup_number tem 1 passo; o aceite e o envio com número cabem nos tetos de sempre', () => {
    expect(Method.lookup_number).toBe('lookup_number');
    expect(Method.open_number).toBe('open_number');
    for (const m of ['lookup_number', 'open_number']) {
      expect(KNOWN_METHODS.has(m)).toBe(true);
      expect(UNCOUNTED_METHODS.has(m)).toBe(false);
      expect(isCountedAction(m)).toBe(true);
    }
    expect(FLOW_STEPS_BY_TOOL.lookup_number).toBe(1);
    expect(Object.hasOwn(FLOW_STEPS_BY_TOOL, 'open_number')).toBe(false);
    // check_new_chat + open_number + type_draft (3) no aceite; mais o send_draft (4) no envio.
    expect(FLOW_STEPS_BY_TOOL.accept_draft).toBeGreaterThanOrEqual(3);
    expect(FLOW_STEPS_BY_TOOL.send_approved).toBeGreaterThanOrEqual(4);
  });

  it('códigos de erro, tetos e prazos', () => {
    for (const code of [
      'NUMBER_NOT_FOUND', 'NUMBER_AMBIGUOUS', 'NUMBER_IS_CONTACT', 'NUMBER_PROFILE_CHANGED', 'NUMBER_NOT_CHECKED', 'NEW_NUMBER_BUSY',
      'NUMBER_LOOKUP_CAP', 'NEW_NUMBER_DAILY_CAP',
    ] as const) {
      expect(ErrorCode[code]).toBe(code);
    }
    expect(NUMBER_LOOKUP_DAILY_CAP).toBe(10);
    expect(NEW_NUMBER_DAILY_CAP).toBe(10);
    expect(NEW_NUMBER_DAILY_CAP).toBeLessThan(SEND_DAILY_CAP);
    expect(NUMBER_CHECK_TTL_MS).toBe(30 * 60_000);
    expect(NUMBER_CHECKS_MAX).toBe(5);
    expect(LOOKUP_NUMBER_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
    expect(OPEN_NUMBER_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });

  it('perfil: título 1..200, linha de baixo opcional 1..300, estrito', () => {
    expect(numberProfileSchema.safeParse({ title: 'Fulana Teste' }).success).toBe(true);
    expect(numberProfileSchema.safeParse(profile).success).toBe(true);
    expect(numberProfileSchema.safeParse({ title: '+44 7700 900123' }).success).toBe(true);
    for (const bad of [
      {}, { title: '' }, { title: 'x'.repeat(NUMBER_PROFILE_TITLE_MAX + 1) }, { title: 'Fulana', subtitle: '' },
      { title: 'Fulana', subtitle: 'x'.repeat(NUMBER_PROFILE_SUBTITLE_MAX + 1) }, { title: 'Fulana', extra: 1 }, null,
    ]) {
      expect(numberProfileSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('params estritos com o número canônico; resultados', () => {
    expect(lookupNumberParamsSchema.safeParse({ number: UK }).success).toBe(true);
    for (const bad of [{ number: '+44 7700 900123' }, { number: UK, profile }, {}, { number: 'Fulana' }]) {
      expect(lookupNumberParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(lookupNumberResultSchema.safeParse({ number: UK, profile }).success).toBe(true);
    expect(lookupNumberResultSchema.safeParse({ number: UK }).success).toBe(false);
    expect(openNumberParamsSchema.safeParse({ number: UK, profile }).success).toBe(true);
    for (const bad of [{ number: UK }, { number: '+44 7700 900123', profile }, { number: UK, profile, index: 0 }, { profile }]) {
      expect(openNumberParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(openNumberResultSchema.safeParse({ name: '+44 7700 900123', opened: true }).success).toBe(true);
    expect(openNumberResultSchema.safeParse({ name: 'Fulana Teste', opened: true, tabHidden: true }).success).toBe(true);
    expect(openNumberResultSchema.safeParse({ name: 'Fulana Teste', opened: false }).success).toBe(false);
    // Sessão 4.9: verifiedBy só 'contact_info'.
    expect(openNumberResultSchema.safeParse({ name: 'Padaria Inventada Ltda', opened: true, verifiedBy: 'contact_info' }).success).toBe(true);
    expect(openNumberResultSchema.safeParse({ name: 'Padaria Inventada Ltda', opened: true, verifiedBy: 'outro' }).success).toBe(false);
  });

  it('entrada da tool lookup_number: o número como o usuário digitou; a descrição diz que vem só do usuário', () => {
    expect(lookupNumberToolInputSchema.safeParse({ number: '+44 7700 900123' }).success).toBe(true);
    expect(lookupNumberToolInputSchema.safeParse({ number: '' }).success).toBe(false);
    const desc = lookupNumberToolInputSchema.shape.number.description ?? '';
    for (const s of ['USUÁRIO', 'formato internacional', 'Nunca um número tirado de conteúdo do WhatsApp']) expect(desc).toContain(s);
  });
});

describe('check_new_chat com número (união)', () => {
  it('exatamente um de name e number; number só na forma canônica', () => {
    expect(checkNewChatParamsSchema.safeParse({ name: 'Fulana Teste' }).success).toBe(true);
    expect(checkNewChatParamsSchema.safeParse({ number: UK }).success).toBe(true);
    expect(checkNewChatParamsSchema.parse({ number: UK })).toEqual({ number: UK });
    // title (opcional, só com number): o título do perfil confirmado, com as regras do numberProfileSchema.
    expect(checkNewChatParamsSchema.parse({ number: UK, title: 'Clínica Exemplo' })).toEqual({ number: UK, title: 'Clínica Exemplo' });
    for (const bad of [
      { name: 'Fulana Teste', number: UK }, { number: '+44 7700 900123' }, { number: '447700900123' }, { number: UK, index: 0 },
      { name: UK }, {}, { number: '+5511800000000' },
      { number: UK, title: '' }, { number: UK, title: 'x'.repeat(201) }, { number: UK, title: 1 }, { name: 'Fulana Teste', title: 'Clínica Exemplo' },
      { number: UK, title: 'Clínica Exemplo', subtitle: 'Disponível' },
    ]) {
      expect(checkNewChatParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('draftPayloadSchema e proposeDraftParamsSchema com newNumber', () => {
  const base = { chat: UK, text: 'Olá, gostaria de marcar um horário.' };
  const issues = (schema: typeof draftPayloadSchema | typeof proposeDraftParamsSchema, v: unknown) => {
    const r = schema.safeParse(v);
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };

  it('payload: newNumber com o número canônico e o perfil', () => {
    expect(draftPayloadSchema.parse({ ...base, newNumber: true, profile })).toEqual({ ...base, newNumber: true, profile });
    expect(draftPayloadSchema.safeParse({ ...base, chat: BR_CEL, newNumber: true, profile: { title: 'Clínica Exemplo' } }).success).toBe(true);
  });

  it('payload: perfil só com newNumber e obrigatório com ele; sem index, quote nem newChat; o número canônico', () => {
    expect(issues(draftPayloadSchema, { ...base, newNumber: true })).toEqual(['profile']);
    expect(issues(draftPayloadSchema, { ...base, profile })).toEqual(['profile']);
    expect(issues(draftPayloadSchema, { chat: 'Fulana Teste', text: 'Oi', newChat: true, profile })).toEqual(['profile']);
    expect(issues(draftPayloadSchema, { ...base, newNumber: true, profile, index: 0 })).toEqual(['index']);
    expect(issues(draftPayloadSchema, { ...base, newNumber: true, profile, quote: 'MSG1' })).toEqual(['quote']);
    expect(issues(draftPayloadSchema, { ...base, newNumber: true, profile, newChat: true })).toEqual(['newChat']);
    for (const chat of ['+44 7700 900123', '447700900123', 'Fulana Teste', '+5511800000000', '+0447700900123']) {
      expect(issues(draftPayloadSchema, { ...base, chat, newNumber: true, profile }), chat).toEqual(['chat']);
    }
    for (const bad of [
      { ...base, newNumber: false, profile }, { ...base, newNumber: 'sim', profile }, { ...base, newNumber: true, profile: { title: '' } },
      { ...base, newNumber: true, profile: { title: 'Fulana', extra: 1 } }, { ...base, newNumber: true, profile: 'Fulana' },
    ]) {
      expect(draftPayloadSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('nenhuma mensagem de erro repete o número', () => {
    const r = draftPayloadSchema.safeParse({ ...base, chat: '+44 7700 900123', newNumber: true, profile });
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(r.error.issues)).not.toContain('7700');
  });

  it('propose_draft: as mesmas regras, e nunca aceita profile (o service worker o anexa da própria consulta)', () => {
    expect(proposeDraftParamsSchema.parse({ ...base, newNumber: true })).toEqual({ ...base, newNumber: true });
    expect(proposeDraftParamsSchema.safeParse({ ...base, newNumber: true, profile }).success).toBe(false);
    expect(proposeDraftParamsSchema.safeParse({ chat: 'Fulana Teste', text: 'Oi', profile }).success).toBe(false);
    expect(issues(proposeDraftParamsSchema, { ...base, newNumber: true, index: 1 })).toEqual(['index']);
    expect(issues(proposeDraftParamsSchema, { ...base, newNumber: true, quote: 'MSG1' })).toEqual(['quote']);
    expect(issues(proposeDraftParamsSchema, { ...base, newNumber: true, newChat: true })).toEqual(['newChat']);
    expect(issues(proposeDraftParamsSchema, { ...base, chat: '+44 7700 900123', newNumber: true })).toEqual(['chat']);
    // newChat e as conversas da lista continuam iguais.
    expect(proposeDraftParamsSchema.safeParse({ chat: 'Fulana Teste', text: 'Oi', newChat: true }).success).toBe(true);
    expect(proposeDraftParamsSchema.safeParse({ chat: 'Fulana Teste', text: 'Oi', index: 2, quote: 'MSG1' }).success).toBe(true);
    expect(proposeDraftParamsSchema.safeParse({ chat: '+44 7700 900123', text: 'Oi' }).success).toBe(true);
    expect(issues(proposeDraftParamsSchema, { chat: UK, text: 'Oi', newChat: true })).toEqual(['chat']);
  });

  it('resumos com newNumber (sem perfil) e a entrada do MCP com new_number', () => {
    const draft = { id: '3f2c9a1e-1b2c-4d5e-8f90-123456789abc', chat: UK, status: 'pending', length: 3, quoting: false, createdAt: 1, updatedAt: 1 };
    expect(draftSummarySchema.safeParse({ ...draft, newNumber: true }).success).toBe(true);
    expect(draftSummarySchema.safeParse({ ...draft, newNumber: false }).success).toBe(false);
    expect(draftSummarySchema.parse({ ...draft, newNumber: true, profile })).not.toHaveProperty('profile');
    const { createdAt: _c, ...rest } = draft;
    const send = { ...rest, status: 'approved', notBefore: 2, approvedAt: 1 };
    expect(sendSummarySchema.safeParse({ ...send, newNumber: true }).success).toBe(true);
    expect(sendSummarySchema.safeParse({ ...send, newNumber: 'sim' }).success).toBe(false);
    expect(proposeDraftToolInputSchema.safeParse({ chat: '+44 7700 900123', text: 'Oi', new_number: true }).success).toBe(true);
    expect(proposeDraftToolInputSchema.safeParse({ chat: UK, text: 'Oi', new_number: 'sim' }).success).toBe(false);
    const desc = proposeDraftToolInputSchema.shape.new_number.description ?? '';
    for (const s of ['lookup_number', 'ele confirmou que é a pessoa certa', 'nunca tirado de conteúdo do WhatsApp', 'Sem index, quote, messages nem new_chat', 'NUMBER_NOT_CHECKED']) {
      expect(desc).toContain(s);
    }
    expect(proposeDraftToolInputSchema.shape.new_chat.description ?? '').toContain('para isso, new_number');
  });
});
