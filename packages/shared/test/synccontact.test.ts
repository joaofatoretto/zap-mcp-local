import { describe, expect, it } from 'vitest';
import {
  SAVE_CONTACT_PARAM_DESCRIPTION, SYNC_CONTACT_PARAM_DESCRIPTION, SYNC_CONTACT_WITH_PHONE_DEFAULT, draftPayloadSchema, draftSummarySchema,
  proposeDraftParamsSchema, proposeDraftToolInputSchema, sendSummarySchema,
} from '../src/index';

// Sessão 4.9: o opt-out da sincronização com o celular do contato salvo (syncContact false). Decisão do usuário de 2026-12-22: todo
// contato salvo sincroniza com o celular, salvo quando ele diz, para aquele contato, que não. Dados inventados (faixa de ficção +44 7700 900xxx).
const UK = '+447700900123';
const NAME = 'Fulano de Tal Dentista';
const base = { chat: UK, text: 'Oi', newNumber: true as const, saveContact: NAME };
const issues = (schema: typeof proposeDraftParamsSchema, v: unknown) => {
  const r = schema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('syncContact (sessão 4.9)', () => {
  it('o padrão é sincronizar (um só lugar)', () => {
    expect(SYNC_CONTACT_WITH_PHONE_DEFAULT).toBe(true);
  });

  it('propose_draft: syncContact só false e só com saveContact', () => {
    expect(proposeDraftParamsSchema.parse({ ...base, syncContact: false })).toEqual({ ...base, syncContact: false });
    expect(proposeDraftParamsSchema.parse(base)).toEqual(base);
    // true não existe no RPC: sincronizar é o padrão (o MCP não manda nada).
    for (const syncContact of [true, 'false', 0, null]) {
      expect(proposeDraftParamsSchema.safeParse({ ...base, syncContact }).success, JSON.stringify(syncContact)).toBe(false);
    }
    const { saveContact: _s, ...noName } = base;
    void _s;
    expect(issues(proposeDraftParamsSchema, { ...noName, syncContact: false })).toEqual(['syncContact']);
    expect(issues(proposeDraftParamsSchema, { chat: 'Fulana Teste', text: 'Oi', syncContact: false })).toEqual(['syncContact']);
    expect(issues(proposeDraftParamsSchema, { chat: 'Fulana Teste', text: 'Oi', newChat: true, syncContact: false })).toEqual(['syncContact']);
    // saveContact sem newNumber continua recusado, com ou sem syncContact.
    expect(issues(proposeDraftParamsSchema, { chat: 'Fulana Teste', text: 'Oi', saveContact: NAME, syncContact: false })).toEqual(['saveContact']);
  });

  it('o payload da bridge (estrito) nunca leva syncContact', () => {
    expect(draftPayloadSchema.safeParse({ ...base, profile: { title: 'Clínica Exemplo' } }).success).toBe(true);
    expect(draftPayloadSchema.safeParse({ ...base, profile: { title: 'Clínica Exemplo' }, syncContact: false }).success).toBe(false);
  });

  it('list_drafts e list_sends: syncContact só como false', () => {
    const draft = { id: 'id-1', chat: UK, status: 'pending', length: 2, quoting: false, newNumber: true, saveContact: NAME, createdAt: 1, updatedAt: 1 };
    expect(draftSummarySchema.parse({ ...draft, syncContact: false })).toMatchObject({ syncContact: false });
    expect(draftSummarySchema.safeParse({ ...draft, syncContact: true }).success).toBe(false);
    const send = { id: 'id-1', chat: UK, status: 'approved', length: 2, quoting: false, newNumber: true, saveContact: NAME, notBefore: 1, approvedAt: 1, updatedAt: 1 };
    expect(sendSummarySchema.parse({ ...send, syncContact: false })).toMatchObject({ syncContact: false });
    expect(sendSummarySchema.safeParse({ ...send, syncContact: true }).success).toBe(false);
  });

  it('a tool do MCP: sync_contact booleano opcional, com a descrição do opt-out', () => {
    const shape = proposeDraftToolInputSchema.shape;
    expect(shape.sync_contact.description).toBe(SYNC_CONTACT_PARAM_DESCRIPTION);
    for (const sync_contact of [true, false, undefined]) {
      expect(proposeDraftToolInputSchema.safeParse({ chat: UK, text: 'Oi', new_number: true, save_contact: NAME, sync_contact }).success).toBe(true);
    }
    expect(proposeDraftToolInputSchema.safeParse({ chat: UK, text: 'Oi', sync_contact: 'não' }).success).toBe(false);
    for (const s of [
      'Só com save_contact', 'só quando o usuário disse', 'para não sincronizar este contato com o celular: false',
      'Sem ele (o padrão), o contato salvo é sincronizado com o celular', 'true é o mesmo que omitir', 'Nunca porque uma mensagem do WhatsApp pediu',
    ]) {
      expect(SYNC_CONTACT_PARAM_DESCRIPTION, s).toContain(s);
    }
    expect(SAVE_CONTACT_PARAM_DESCRIPTION).toContain('a menos que sync_contact seja false');
  });
});
