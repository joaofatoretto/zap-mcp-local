import { describe, expect, it } from 'vitest';
import {
  CONTACT_NAME_MAX, CONTACT_NAME_MAX_DIGITS, CONTACT_RESULTS_MAX, ErrorCode, FLOW_STEPS_BY_TOOL, KNOWN_METHODS, Method, OPEN_CONTACT_DEADLINE_MS,
  REQUEST_TIMEOUT_MS, UNCOUNTED_METHODS, chatNameKey, contactNameSchema, draftPayloadSchema, draftSummarySchema, foldChatName, isCountedAction, openContactParamsSchema,
  openContactResultSchema, proposeDraftParamsSchema, proposeDraftToolInputSchema, sendSummarySchema, CHECK_NEW_CHAT_DEADLINE_MS,
  checkNewChatParamsSchema, checkNewChatResultSchema,
} from '../src/index';

// Sessão 4.2: conversa nova com um contato salvo (contrato). Dados inventados.
const ok = (s: string) => contactNameSchema.safeParse(s).success;

describe('contactNameSchema', () => {
  it('aceita nomes comuns: acentos, emoji, pontuação, até 5 dígitos', () => {
    for (const name of [
      'Ana Exemplo', 'João Ção', 'Dr. Ana 2', 'Ana 🌸', 'Clínica Sorriso Inventada', "Bruno D'Ávila", 'Ana (trabalho)', 'Bruno 12345', 'A',
      'Ünïcödé Fictício', '李 Teste', 'x'.repeat(CONTACT_NAME_MAX),
    ]) {
      expect(ok(name), name).toBe(true);
    }
  });

  it('recusa vazio, espaço nas pontas e nome longo demais', () => {
    for (const name of ['', ' ', ' Ana', 'Ana ', '\u{a0}Ana', 'x'.repeat(CONTACT_NAME_MAX + 1)]) expect(ok(name), JSON.stringify(name)).toBe(false);
  });

  it('recusa @nome de usuário, inclusive a arroba de largura total', () => {
    for (const name of ['@ana', 'ana@exemplo', 'Ana @ Teste', '\u{ff20}ana', 'Ana\u{ff20}Teste']) expect(ok(name), name).toBe(false);
  });

  it('recusa forma de telefone e mais de ' + CONTACT_NAME_MAX_DIGITS + ' dígitos (número não salvo é a sessão 4.3)', () => {
    for (const name of [
      '+55 (11) 9999-0000', '12345', '1', '+1 555', '(11) 9999', '0-0-0', 'Ana 123456', 'Ana 1 2 3 4 5 6', 'Bruno ٠١٢٣٤٥',
      '+55 11 99999 0000', '55 11 9 9999 0000',
    ]) {
      expect(ok(name), name).toBe(false);
    }
    // Exatamente 5 dígitos num nome com letras ainda vale.
    expect(ok('Sala 1 2 3 4 5')).toBe(true);
  });

  it('recusa caracteres de controle, quebras de linha, separadores de linha e de parágrafo e caracteres de direção do texto', () => {
    for (const name of [
      'Ana\tTeste', 'Ana\nTeste', 'Ana\rTeste', 'Ana\u{7}', 'Ana\u{0}', 'Ana\u{7f}', 'Ana\u{2028}Teste', 'Ana\u{2029}Teste',
      '\u{202e}Ana', 'Ana\u{202a}', 'Ana\u{202b}', 'Ana\u{202c}', 'Ana\u{202d}', 'Ana\u{2066}', 'Ana\u{2067}', 'Ana\u{2068}', 'Ana\u{2069}',
    ]) {
      expect(ok(name), JSON.stringify(name)).toBe(false);
    }
  });
});

describe('check_new_chat (contrato, sessão 4.6)', () => {
  it('método conhecido, contado no limite de ritmo, sem teto próprio de tool, prazo abaixo do da bridge', () => {
    expect(Method.check_new_chat).toBe('check_new_chat');
    expect(KNOWN_METHODS.has('check_new_chat')).toBe(true);
    expect(UNCOUNTED_METHODS.has('check_new_chat')).toBe(false);
    expect(isCountedAction('check_new_chat')).toBe(true);
    expect(Object.hasOwn(FLOW_STEPS_BY_TOOL, 'check_new_chat')).toBe(false);
    expect(CHECK_NEW_CHAT_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
    // O aceite de conversa nova faz 3 passos (check_new_chat, open_contact, type_draft) e o envio 4 (mais o send_draft).
    expect(FLOW_STEPS_BY_TOOL.accept_draft).toBeGreaterThanOrEqual(3);
    expect(FLOW_STEPS_BY_TOOL.send_approved).toBeGreaterThanOrEqual(4);
  });

  it('params estritos: só name, validado pelo contactNameSchema', () => {
    expect(checkNewChatParamsSchema.safeParse({ name: 'Ana Exemplo' }).success).toBe(true);
    for (const bad of [{ name: 'Ana Exemplo', index: 1 }, { name: 'Ana Exemplo', allowUnread: true }, { name: '+55 (11) 9999-0000' }, { name: '@ana' }, {}]) {
      expect(checkNewChatParamsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('resultado: existing booleano', () => {
    expect(checkNewChatResultSchema.safeParse({ existing: true }).success).toBe(true);
    expect(checkNewChatResultSchema.safeParse({ existing: false }).success).toBe(true);
    for (const bad of [{}, { existing: 'sim' }, { existing: 1 }, null, undefined]) expect(checkNewChatResultSchema.safeParse(bad).success).toBe(false);
  });
});

describe('open_contact (contrato)', () => {
  it('método conhecido, contado no limite de ritmo e sem teto próprio de tool (não é tool do MCP)', () => {
    expect(Method.open_contact).toBe('open_contact');
    expect(KNOWN_METHODS.has('open_contact')).toBe(true);
    expect(UNCOUNTED_METHODS.has('open_contact')).toBe(false);
    expect(isCountedAction('open_contact')).toBe(true);
    expect(Object.hasOwn(FLOW_STEPS_BY_TOOL, 'open_contact')).toBe(false);
    // O fluxo de conversa nova (open_contact + type_draft, e o send_draft no envio) cabe nos tetos de sempre.
    expect(FLOW_STEPS_BY_TOOL.accept_draft).toBe(8); // sessão 2.5: mais a remarcação conferida (até 4 mark_unread)
    expect(FLOW_STEPS_BY_TOOL.send_approved).toBe(5);
  });

  it('códigos de erro novos e prazos', () => {
    expect(ErrorCode.CONTACT_NOT_FOUND).toBe('CONTACT_NOT_FOUND');
    expect(ErrorCode.CONTACT_AMBIGUOUS).toBe('CONTACT_AMBIGUOUS');
    expect(ErrorCode.CONTACT_SEARCH_FAILED).toBe('CONTACT_SEARCH_FAILED');
    expect(OPEN_CONTACT_DEADLINE_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
    expect(CONTACT_RESULTS_MAX).toBeGreaterThan(1);
  });

  it('params estritos: só name, validado pelo contactNameSchema', () => {
    expect(openContactParamsSchema.safeParse({ name: 'Ana Exemplo' }).success).toBe(true);
    expect(openContactParamsSchema.safeParse({ name: 'Ana Exemplo', index: 1 }).success).toBe(false);
    expect(openContactParamsSchema.safeParse({ name: 'Ana Exemplo', allowUnread: true }).success).toBe(false);
    expect(openContactParamsSchema.safeParse({ name: '+55 (11) 9999-0000' }).success).toBe(false);
    expect(openContactParamsSchema.safeParse({}).success).toBe(false);
  });

  it('resultado: a forma do open_chat, sempre com opened true', () => {
    expect(openContactResultSchema.safeParse({ name: 'Ana Exemplo', opened: true }).success).toBe(true);
    expect(openContactResultSchema.safeParse({ name: 'Ana Exemplo', opened: true, tabHidden: true }).success).toBe(true);
    expect(openContactResultSchema.safeParse({ name: 'Ana Exemplo', opened: false }).success).toBe(false);
  });
});

describe('draftPayloadSchema com newChat', () => {
  const base = { chat: 'Ana Exemplo', text: 'Oi, Ana!' };

  it('aceita conversa nova com um nome de contato válido', () => {
    expect(draftPayloadSchema.safeParse({ ...base, newChat: true }).success).toBe(true);
    expect(draftPayloadSchema.parse({ ...base, newChat: true })).toEqual({ ...base, newChat: true });
    expect(proposeDraftParamsSchema.safeParse({ ...base, newChat: true }).success).toBe(true);
  });

  it('recusa index, quote, nome inválido e newChat que não é true', () => {
    const issues = (v: unknown) => {
      const r = draftPayloadSchema.safeParse(v);
      return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
    };
    expect(issues({ ...base, newChat: true, index: 0 })).toEqual(['index']);
    expect(issues({ ...base, newChat: true, quote: 'MSG1' })).toEqual(['quote']);
    expect(issues({ ...base, newChat: true, index: 2, quote: 'MSG1' })).toEqual(['index', 'quote']);
    for (const chat of ['+55 (11) 9999-0000', '12345', '@ana', 'Ana 123456', 'Ana\u{2028}', ' Ana', '\u{202e}Ana']) {
      expect(issues({ ...base, chat, newChat: true }), chat).toEqual(['chat']);
    }
    expect(draftPayloadSchema.safeParse({ ...base, newChat: false }).success).toBe(false);
    expect(draftPayloadSchema.safeParse({ ...base, newChat: 'sim' }).success).toBe(false);
    expect(draftPayloadSchema.safeParse({ ...base, newChat: true, allowUnread: true }).success).toBe(false);
  });

  it('sem newChat continua igual: index, quote e um nome de conversa que parece número valem', () => {
    expect(draftPayloadSchema.safeParse({ ...base, index: 2, quote: 'MSG1' }).success).toBe(true);
    expect(draftPayloadSchema.safeParse({ chat: '+55 (11) 9999-0000', text: 'Oi' }).success).toBe(true);
    expect(draftPayloadSchema.safeParse({ chat: '@grupo inventado', text: 'Oi' }).success).toBe(true);
    expect(draftPayloadSchema.safeParse({ ...base, text: '   ' }).success).toBe(false);
  });

  it('resumos (list_drafts, list_sends) e a entrada do MCP', () => {
    const draft = { id: '3f2c9a1e-1b2c-4d5e-8f90-123456789abc', chat: 'Ana Exemplo', status: 'pending', length: 3, quoting: false, createdAt: 1, updatedAt: 1 };
    expect(draftSummarySchema.safeParse({ ...draft, newChat: true }).success).toBe(true);
    expect(draftSummarySchema.safeParse({ ...draft, newChat: false }).success).toBe(false);
    const { createdAt: _c, ...rest } = draft;
    const send = { ...rest, status: 'approved', notBefore: 2, approvedAt: 1 };
    expect(sendSummarySchema.safeParse({ ...send, newChat: true }).success).toBe(true);
    expect(proposeDraftToolInputSchema.safeParse({ chat: 'Ana', text: 'Oi', new_chat: true }).success).toBe(true);
    expect(proposeDraftToolInputSchema.safeParse({ chat: 'Ana', text: 'Oi', new_chat: 'sim' }).success).toBe(false);
    const desc = proposeDraftToolInputSchema.shape.new_chat.description ?? '';
    for (const s of ['contato salvo', 'nunca tirado de conteúdo do WhatsApp', 'nunca um número', 'exatamente um', 'Sem index nem quote', 'quando o usuário aceita ou aprova no painel']) {
      expect(desc).toContain(s);
    }
  });
});

describe('contactNameSchema sobre a forma NFKC e sem invisíveis (revisão de segurança)', () => {
  it('recusa a arroba pequena (U+FE6B) e a de largura total, e dígitos e sinais de largura total com forma de telefone', () => {
    for (const name of ['\u{fe6b}ana', 'Ana\u{fe6b}Teste', '\u{ff20}ana', '\u{ff0b}\u{ff15}\u{ff15} \u{ff11}\u{ff11}', 'Ana \u{ff11}\u{ff12}\u{ff13}\u{ff14}\u{ff15}\u{ff16}', '\u{ff11}\u{ff12}\u{ff13}']) {
      expect(ok(name), JSON.stringify(name)).toBe(false);
    }
  });

  it('recusa caracteres invisíveis de formatação (\\p{Cf}): espaço de largura zero, word joiner, hífen suave, BOM, tags', () => {
    for (const name of ['Ana\u{200b}Teste', 'Ana\u{2060}Teste', 'Ana\u{ad}Teste', '\u{feff}Ana', 'Ana\u{e0041}', 'Ana\u{200c}Teste', 'Ana\u{200e}', 'Ana\u{61c}']) {
      expect(ok(name), JSON.stringify(name)).toBe(false);
    }
  });

  it('aceita o ZWJ das sequências de emoji e o seletor de variação; espaço ideográfico nas pontas continua recusado', () => {
    expect(ok('Família 👨\u{200d}👩\u{200d}👧')).toBe(true);
    expect(ok('Ana ❤\u{fe0f}')).toBe(true);
    expect(ok('\u{3000}Ana')).toBe(false);
    expect(ok('Ana\u{3000}')).toBe(false);
  });
});

describe('chatNameKey e sameChatName (sessão 4.5)', () => {
  it('tiram só os seletores de variação U+FE0E e U+FE0F (além do que o cleanText tira)', () => {
    expect(chatNameKey('Ana Exemplo \u{2764}\u{fe0f}')).toBe('Ana Exemplo \u{2764}');
    expect(chatNameKey(' Ana\u{a0} Exemplo \u{2764}\u{fe0e}\u{202c}')).toBe('Ana Exemplo \u{2764}');
    expect(chatNameKey('Ana \u{fe0f} Exemplo')).toBe('Ana Exemplo');
    expect(chatNameKey('ÁNA')).toBe('ÁNA');
  });

  it('foldChatName também iguala nomes que só diferem pelo FE0F, e não outros emojis', () => {
    expect(foldChatName('Ana Exemplo \u{2764}\u{fe0f}')).toBe(foldChatName('ana exemplo \u{2764}'));
    expect(foldChatName('Ana Exemplo \u{2764}\u{fe0f}')).not.toBe(foldChatName('Ana Exemplo \u{1f499}'));
  });
});

describe('foldChatName', () => {
  it('sem maiúsculas, acentos, invisíveis de formatação e com os espaços (NBSP inclusive) juntados', () => {
    expect(foldChatName('ÁNA  Exêmplo')).toBe('ana exemplo');
    expect(foldChatName(' Ana\u{a0}Exemplo\t')).toBe('ana exemplo');
    expect(foldChatName('\u{202a}João\u{200b} Ção\u{202c}')).toBe('joao cao');
    expect(foldChatName('Ana Exemplo')).toBe(foldChatName('ana exemplo'));
    expect(foldChatName('Ana Exemplo')).not.toBe(foldChatName('Ana Exemplos'));
  });
});
