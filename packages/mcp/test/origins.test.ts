import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DATA_ORIGINS_MAX, dataOriginsSchema, proposeDraftParamsSchema } from '@zap/shared';
import type { ChatMessage } from '@zap/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BridgeClient } from '../src/client';
import { createOriginLookup, findOrigins } from '../src/origins';
import { createStoreProvider, openStore } from '../src/store';
import type { MessageStore } from '../src/store';
import { PROPOSE_NOTE, PROPOSE_OLD_EXTENSION_NOTE, PROPOSE_OTHER_CHAT_NOTE, UNTRUSTED_OPEN, proposeDraftHandler } from '../src/tools';

// Sessão 4.17: de onde vieram os dados do rascunho. Dados inventados; cada teste usa um banco temporário novo.
let dir: string;
let store: MessageStore;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'zap-origins-'));
  store = await openStore(join(dir, 'zap.db'));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
const msg = (text: string | undefined, over: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: 'MSG' + ++seq, fromMe: false, ...(text === undefined ? {} : { text }), date: '2026-12-10', time: '10:00', ...over });
const read = (chat: string, ...messages: ChatMessage[]): void => store.recordMessages({ chat, messages, stop: 'limit' });
const items = (texts: string | string[], chat = 'Ana Exemplo', newNumber = false) => {
  const r = findOrigins(store, [texts].flat(), { chat, newNumber });
  if (r) dataOriginsSchema.parse(r);
  return r?.checked ? r.items : r;
};

const UUID = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const BRCODE = '00020126580014br.gov.bcb.pix0136' + UUID + '5204000053039865802BR5914FULANO INVENTA6008SAO JOAO62070503***6304AB12';

describe('findOrigins', () => {
  it('um rascunho sem nenhum dado: undefined, sem olhar o banco', () => {
    store.eachReceived = () => { throw new Error('não era para ler'); };
    expect(items('Oi, tudo bem? Dia 24/12 às 14:30, R$ 150,00.')).toBeUndefined();
  });

  it.each([
    ['CPF', '111.444.777-35', '11144477735', 'meu pix 11144477735'],
    ['CNPJ', '11.222.333/0001-81', '11222333000181', 'cnpj 11222333000181'],
    ['telefone', '(11) 90000-1234', '11900001234', '+55 11 90000-1234'],
    ['e-mail', 'fulano@exemplo.com', 'fulano@exemplo.com', 'Pix: Fulano@Exemplo.com.'],
    ['chave aleatória', UUID, UUID.replaceAll('-', ''), 'chave ' + UUID],
    ['copia e cola', BRCODE, BRCODE.replace(/\s/g, '').toLowerCase(), 'paga:\n' + BRCODE],
    ['link', 'https://exemplo.test/x', 'exemplo.test/x', 'veja www.exemplo.test/x!'],
  ])('%s: em nenhuma mensagem, em outra conversa e nesta', (_what, datum, key, message) => {
    expect(items('manda para ' + datum)).toEqual([{ key, from: 'none' }]);
    read('Bruno Exemplo', msg(message, { author: 'Bruno Exemplo' }));
    expect(items('manda para ' + datum)).toEqual([{ key, from: 'other', chat: 'Bruno Exemplo', date: '2026-12-10' }]);
    read('Ana Exemplo', msg(message));
    expect(items('manda para ' + datum)).toEqual([{ key, from: 'here' }]);
  });

  it('em outra conversa: a mensagem mais nova, com quem mandou num grupo; a ordem da leitura não conta', () => {
    read('Grupo Inventado', msg('11 90000-1234', { author: 'Caio Teste', date: '2026-12-12' }));
    read('Bruno Exemplo', msg('11 90000-1234', { date: '2026-12-11' }), msg('11 90000-1234', { date: undefined }));
    expect(items('liga (11) 90000-1234')).toEqual([{ key: '11900001234', from: 'other', chat: 'Grupo Inventado', author: 'Caio Teste', date: '2026-12-12' }]);
  });

  it('só as recebidas: a que o usuário mandou não conta; uma sem direção conhecida, sim', () => {
    read('Bruno Exemplo', msg('fulano@exemplo.com', { fromMe: true }));
    expect(items('fulano@exemplo.com')).toEqual([{ key: 'fulano@exemplo.com', from: 'none' }]);
    read('Bruno Exemplo', msg('fulano@exemplo.com', { fromMe: undefined }));
    expect(items('fulano@exemplo.com')).toMatchObject([{ from: 'other', chat: 'Bruno Exemplo' }]);
  });

  it('também nas transcrições das mensagens de voz (voice), e não nas do usuário', () => {
    const heard = { text: 'Meu CPF é 111, 444, 777, 35 e o e-mail é fulano arroba exemplo ponto com', language: 'pt', model: 'small' };
    const mine = msg(undefined, { fromMe: true, media: { kind: 'audio' } });
    const theirs = msg(undefined, { media: { kind: 'audio' } });
    read('Bruno Exemplo', mine, theirs);
    store.saveTranscript('Bruno Exemplo', mine.id, heard);
    expect(items('111.444.777-35')).toMatchObject([{ from: 'none' }]);
    store.saveTranscript('Bruno Exemplo', theirs.id, heard);
    expect(items('111.444.777-35 ou fulano@exemplo.com')).toEqual([
      { key: '11144477735', from: 'other', chat: 'Bruno Exemplo', date: '2026-12-10', voice: true },
      { key: 'fulano@exemplo.com', from: 'other', chat: 'Bruno Exemplo', date: '2026-12-10', voice: true },
    ]);
  });

  it('também na prévia da lista (uma não lida que o Zap só viu ali)', () => {
    const row = { name: 'Bruno Exemplo', index: 0, time: '10:00', preview: 'manda no 11 90000-1234' };
    store.recordChatList({ chats: [row], total: 1, scanned: 1, stop: 'end' });
    expect(items('(11) 90000-1234')).toEqual([{ key: '11900001234', from: 'other', chat: 'Bruno Exemplo', preview: true }]);
    // O rascunho na caixa e uma reação mostram na lista um texto que pode ser do próprio usuário.
    for (const preview of ['Rascunho: manda no 11 90000-1234', 'Reagiu com 👍 a: "11 90000-1234"', 'Você reagiu com ❤️ a "11 90000-1234"']) {
      store.recordChatList({ chats: [{ ...row, preview }], total: 1, scanned: 1, stop: 'end' });
      expect(items('(11) 90000-1234'), preview).toMatchObject([{ from: 'none' }]);
    }
    store.recordChatList({ chats: [{ ...row, fromMe: true }], total: 1, scanned: 1, stop: 'end' });
    expect(items('(11) 90000-1234')).toMatchObject([{ from: 'none' }]);
  });

  describe('mensagens escondidas (sessão 3.4)', () => {
    const TEXT = 'novo pix da loja inventada: fulano@exemplo.com';
    const row = (time: string, preview = TEXT) => ({ chats: [{ name: 'Bruno Exemplo', index: 0, time, preview }], total: 1, scanned: 1, stop: 'end' as const });
    const other = [{ key: 'fulano@exemplo.com', from: 'other', chat: 'Bruno Exemplo', date: '2026-12-10' }];
    const none = [{ key: 'fulano@exemplo.com', from: 'none' }];
    beforeEach(async () => {
      store.close();
      store = await openStore(join(dir, 'zap.db'), { now: () => new Date(2026, 11, 10, 12) });
    });

    it('em quarentena, o dado continua com a origem; apagada, não, nem pela prévia que a lista mostrava ou mostra de novo', () => {
      const m = msg(TEXT);
      read('Bruno Exemplo', m);
      store.recordChatList(row('10:00'));
      expect(items('fulano@exemplo.com')).toEqual(other);
      expect(store.quarantine(m.id, 'golpe')).toMatchObject({ previews: 1 });
      expect(items('fulano@exemplo.com')).toEqual(other);
      store.recordChatList(row('10:00'));
      expect(items('fulano@exemplo.com')).toEqual(other);
      store.eraseMessage(m.id);
      expect(items('fulano@exemplo.com')).toEqual(none);
      store.recordChatList(row('10:00'));
      read('Bruno Exemplo', m);
      expect(items('fulano@exemplo.com')).toEqual(none);
    });

    it('apagada sem passar pela quarentena, com a prévia na lista: nenhum dos dois conta', () => {
      const m = msg(TEXT);
      read('Bruno Exemplo', m);
      store.recordChatList(row('10:00'));
      store.eraseMessage(m.id);
      expect(items('fulano@exemplo.com')).toEqual(none);
    });

    it('a transcrição e a prévia guardadas na quarentena também contam, até apagar', () => {
      const voice = msg(undefined, { media: { kind: 'audio' } });
      read('Bruno Exemplo', voice);
      store.saveTranscript('Bruno Exemplo', voice.id, { text: 'meu e-mail é fulano arroba exemplo ponto com', language: 'pt', model: 'small' });
      // No mesmo minuto, na dúvida, a linha da lista some junto; o dado que ela mostra não pode sumir do aviso.
      store.recordChatList(row('10:00', 'liga no 11 90000-1234'));
      store.quarantine(voice.id, 'golpe');
      expect(items('fulano@exemplo.com')).toEqual([{ ...other[0], voice: true }]);
      expect(items('11 90000-1234')).toEqual([{ key: '11900001234', from: 'other', chat: 'Bruno Exemplo', preview: true }]);
      store.eraseMessage(voice.id);
      expect(items('fulano@exemplo.com')).toEqual(none);
    });
  });

  it('uma sequência: os dados de todas as mensagens, cada um uma vez', () => {
    read('Bruno Exemplo', msg('fulano@exemplo.com'));
    read('Ana Exemplo', msg('https://exemplo.test/x'));
    expect(items(['Oi', 'pix fulano@exemplo.com', 'veja exemplo.test/x', 'de novo: FULANO@exemplo.com, 11 90000-1234'])).toEqual([
      { key: 'fulano@exemplo.com', from: 'other', chat: 'Bruno Exemplo', date: '2026-12-10' }, { key: 'exemplo.test/x', from: 'here' }, { key: '11900001234', from: 'none' },
    ]);
  });

  it('a conversa do rascunho: o nome igual; sem ela, a única que só difere em maiúsculas; um número novo, pelos dígitos', () => {
    read('ana exemplo', msg('fulano@exemplo.com'));
    expect(items('fulano@exemplo.com')).toMatchObject([{ from: 'here' }]);
    read('Ana Exemplo', msg('oi'));
    expect(items('fulano@exemplo.com')).toMatchObject([{ from: 'other', chat: 'ana exemplo' }]);
    read('+55 11 90000-9999', msg('veja exemplo.test/x'));
    expect(items('exemplo.test/x', '+5511900009999', true)).toMatchObject([{ from: 'here' }]);
    expect(items('exemplo.test/x', '+5511900008888', true)).toMatchObject([{ from: 'other' }]);
  });

  it('confere no máximo DATA_ORIGINS_MAX dados', () => {
    const texts = Array.from({ length: 6 }, (_, i) => Array.from({ length: 20 }, (_x, j) => 'a' + i + j + '@exemplo.com').join(' '));
    expect(items(texts)).toHaveLength(DATA_ORIGINS_MAX);
  });
});

describe('createOriginLookup', () => {
  it('banco desligado, que não abre ou que falha: checked false, sem lançar; o aviso no stderr não tem conteúdo', async () => {
    const target = { chat: 'Ana Exemplo' };
    expect(await createOriginLookup(createStoreProvider(null))(['fulano@exemplo.com'], target)).toEqual({ checked: false });
    expect(await createOriginLookup(createStoreProvider(null))(['Oi, tudo bem?'], target)).toBeUndefined();
    const lines: string[] = [];
    const log = (l: string) => void lines.push(l);
    expect(await createOriginLookup(createStoreProvider('relativo.db', { log }))(['fulano@exemplo.com'], target)).toEqual({ checked: false });
    const broken = createStoreProvider('/x', { log, open: async () => ({ ...store, chatsNamed: () => { throw new Error('fulano@exemplo.com'); } }) as unknown as MessageStore });
    expect(await createOriginLookup(broken)(['fulano@exemplo.com'], target)).toEqual({ checked: false });
    expect(lines).toHaveLength(2);
    expect(lines.join()).not.toMatch(/fulano|exemplo/i);
  });
});

describe('propose_draft com a origem dos dados', () => {
  const RESULT = { id: 'd1', chat: 'Ana Exemplo', queued: 1 };
  /** Cliente falso; old: uma extensão que recusa o campo novo. */
  const bridge = (old = false) => {
    const sent: Record<string, unknown>[] = [];
    const client = {
      rpc: async (_method: string, params: Record<string, unknown>) => {
        sent.push(params);
        return old && 'dataOrigins' in params ? { ok: false, error: { code: 'BAD_REQUEST', message: 'x' } } : { ok: true, result: RESULT };
      },
    } as unknown as BridgeClient;
    return { client, sent };
  };
  const lookup = () => createOriginLookup(createStoreProvider('/x', { open: async () => store }));
  const textOf = (r: { content: { type: string; text?: string }[] }): string => r.content[0]?.text ?? '';

  it('sem nenhum dado, o RPC e a resposta são os de sempre', async () => {
    const [a, b] = [bridge(), bridge()];
    const args = { chat: 'Ana Exemplo', text: 'Oi, até 24/12 às 14:30' };
    const r = await proposeDraftHandler(a.client, args, undefined, lookup());
    expect(a.sent).toEqual([args]);
    expect(r).toEqual(await proposeDraftHandler(b.client, args));
  });

  it('manda dataOrigins; de outra conversa, a nota avisa sem dizer o dado nem a conversa, e nada disso entra na resposta', async () => {
    read('Bruno Exemplo', msg('pix fulano@exemplo.com'));
    const { client, sent } = bridge();
    const t = textOf(await proposeDraftHandler(client, { chat: 'Ana Exemplo', messages: ['Oi', 'pix fulano@exemplo.com'] }, undefined, lookup()));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      chat: 'Ana Exemplo', text: 'Oi', more: ['pix fulano@exemplo.com'],
      dataOrigins: { checked: true, items: [{ key: 'fulano@exemplo.com', from: 'other', chat: 'Bruno Exemplo', date: '2026-12-10' }] },
    });
    expect(proposeDraftParamsSchema.safeParse(sent[0]).success).toBe(true);
    expect(t.indexOf(PROPOSE_OTHER_CHAT_NOTE)).toBeGreaterThan(-1);
    expect(t.indexOf(PROPOSE_OTHER_CHAT_NOTE)).toBeLessThan(t.indexOf(UNTRUSTED_OPEN));
    expect(t).not.toMatch(/Bruno|fulano/);
  });

  it('nesta conversa, em nenhuma ou sem banco: sem a nota', async () => {
    read('Ana Exemplo', msg('fulano@exemplo.com'));
    for (const find of [lookup(), createOriginLookup(createStoreProvider(null))]) {
      const t = textOf(await proposeDraftHandler(bridge().client, { chat: 'Ana Exemplo', text: 'fulano@exemplo.com e 11 90000-1234' }, undefined, find));
      expect(t).toContain(PROPOSE_NOTE);
      expect(t).not.toContain(PROPOSE_OTHER_CHAT_NOTE);
    }
  });

  it('uma extensão anterior recusa o campo: propõe de novo sem ele, e a nota diz que o cartão não mostra a origem', async () => {
    const { client, sent } = bridge(true);
    const r = await proposeDraftHandler(client, { chat: 'Ana Exemplo', text: 'fulano@exemplo.com' }, undefined, lookup());
    expect(r.isError).toBeUndefined();
    expect(sent.map((p) => 'dataOrigins' in p)).toEqual([true, false]);
    expect(textOf(r)).toContain(PROPOSE_OLD_EXTENSION_NOTE);
  });
});
