// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { REACTION_EMOJIS } from '@zap/shared';
import { EXT_ID, createWorld } from './fixtures/auto-world';
import type { World } from './fixtures/auto-world';

// Sessão 4.21: um envio sem clique do propose_draft ao Enter, pela bridge, pelo service worker e pelo content script de verdade. Só o WhatsApp e o
// Chrome são de mentira (fixtures/auto-world.ts). Dados inventados.
const ANA = 'Ana Exemplo';
const BIA = 'Bia Teste';
const TEXT = 'Chego em dez minutos, tá?';
const NOTHING_READ = { exposure: { chats: [] } };
let w: World;
afterEach(async () => {
  await w?.close();
});

/** O usuário dá um nível à conversa pelo cartão de um rascunho dela, que ele depois descarta. */
async function level(chat: string, to: 'allow' | 'trust' | 'ask') {
  const { result } = await w.rpc('propose_draft', { chat, text: 'um rascunho qualquer' });
  expect(await w.panel({ type: 'zap:panel:set_level', id: result.id, chat, was: null, level: to })).toEqual({ ok: true });
  expect(await w.panel({ type: 'zap:panel:discard', id: result.id })).toEqual({ ok: true });
}
const propose = (chat = ANA, text = TEXT, more: object = {}) => w.rpc('propose_draft', { chat, text, ...NOTHING_READ, ...more });
const status = async () => {
  const s = await w.snapshot();
  return { drafts: s.drafts.map((d: any) => [d.chat, d.text, d.held]), sends: s.sends.sends.map((e: any) => [e.chat, e.status, e.auto === true]), halted: s.sends.halted?.code, out: s.autoOut.sent.map((x: any) => [x.chat, x.state]) };
};
/** Muito tempo: o bastante para sair, se fosse sair. */
const LONG = 75_000;
const HALF_HOUR = 31 * 60_000;
async function start(o?: Parameters<typeof createWorld>[1]) {
  w = await createWorld([BIA, ANA, 'Caio Modelo'], o);
}

describe('sai sem clique', () => {
  it('Sempre permitir: espera a janela para cancelar, abre a única conversa com o nome, digita e envia; painel e auditoria contam, sem o texto', async () => {
    await start();
    await level(ANA, 'allow');
    const r = await propose();
    expect(r).toMatchObject({ ok: true, result: { chat: ANA, queued: 0, automatic: true } });
    expect(await status()).toMatchObject({ drafts: [], sends: [[ANA, 'approved', true]] });
    await w.run(11_000);
    expect(w.outbox).toEqual([]);
    await w.run(LONG, () => w.outbox.length > 0);
    expect(w.outbox).toEqual([{ chat: ANA, text: TEXT }]);
    await w.run(20_000, async () => (await status()).sends.length === 0);
    expect(await status()).toEqual({ drafts: [], sends: [], halted: undefined, out: [[ANA, 'sent']] });
    expect((await w.snapshot()).sends.lastSend).toMatchObject({ chat: ANA, ok: true, verified: true, automatic: true });
    const steps = w.audit().filter((l) => l.tool === 'send_approved');
    expect(steps.map((l) => [l.method, l.automatic, l.result])).toEqual([['open_chat', true, 'ok'], ['type_draft', true, 'ok'], ['send_draft', true, 'ok']]);
    expect(JSON.stringify(w.audit())).not.toContain('minutos');
    expect(JSON.stringify([w.local, w.session])).not.toContain('minutos');
    expect(w.enters).toBe(1);
  });

  it('Confiança: só com o auto mode ligado; ler e escutar conversas liberadas não atrapalha', async () => {
    await start();
    await level(ANA, 'trust');
    await level(BIA, 'allow');
    expect((await propose()).result.automatic).toBeUndefined();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'trust_off']]);
    await w.panel({ type: 'zap:panel:auto_on', ms: 60 * 60_000 });
    // O que já esperava continua esperando: nem o auto mode ligado o solta, nem uma proposta que o substitui.
    await w.run(LONG);
    expect((await propose(ANA, 'De novo, então')).result).toMatchObject({ replaced: true });
    expect((await status()).drafts).toEqual([[ANA, 'De novo, então', 'replaced']]);
    await w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });
    await w.rpc('open_chat', { name: BIA });
    await w.rpc('read_messages', {});
    expect(await propose()).toMatchObject({ result: { automatic: true } });
    await w.run(LONG, () => w.outbox.length > 0);
    expect(w.outbox).toEqual([{ chat: ANA, text: TEXT }]);
  });

  it('uma sequência: cada mensagem conta, na ordem, e decide de novo; parar no meio segura o resto', async () => {
    await start();
    await level(ANA, 'allow');
    await propose(ANA, 'Primeira', { more: ['Segunda', 'Terceira'] });
    await w.run(LONG, () => w.outbox.length === 2);
    await w.panel({ type: 'zap:panel:auto_stop' });
    await w.run(LONG);
    expect(w.outbox.map((x) => x.text)).toEqual(['Primeira', 'Segunda']);
    const s = await status();
    expect(s.drafts).toEqual([[ANA, 'Terceira', 'stopped']]);
    expect(s.sends).toEqual([]);
    expect(s.out).toEqual([[ANA, 'sent'], [ANA, 'sent']]);
  });

  it('uma conversa segurada não atrasa as outras, e a ordem dentro de uma conversa fica', async () => {
    await start();
    await level(ANA, 'allow');
    await level(BIA, 'allow');
    await propose(ANA, 'Meu Pix é fulana@exemplo.com');
    // Trocar o texto não escapa: a conversa já esperava.
    expect((await propose(ANA, 'Então tá bom')).result.automatic).toBeUndefined();
    // Nem o agente tirando o rascunho pela bridge.
    await w.rpc('discard_draft', { id: (await w.snapshot()).drafts[0].id });
    expect((await propose(ANA, 'Então tá bom')).result.automatic).toBeUndefined();
    await propose(BIA, 'Um');
    await propose(BIA, 'Dois');
    await w.run(LONG, () => w.outbox.length === 2);
    expect(w.outbox).toEqual([{ chat: BIA, text: 'Um' }, { chat: BIA, text: 'Dois' }]);
    expect((await status()).drafts).toEqual([[ANA, 'Então tá bom', 'replaced']]);
    // O clique do usuário solta a conversa, e a próxima vai na ordem.
    await w.panel({ type: 'zap:panel:approve_send', id: (await w.snapshot()).drafts[0].id, text: 'Então tá bom' });
    expect(await propose(ANA, 'Até já')).toMatchObject({ result: { automatic: true } });
    await w.run(3 * LONG, () => w.outbox.length === 4);
    expect(w.outbox.slice(2).map((x) => x.text)).toEqual(['Então tá bom', 'Até já']);
  });
});

describe('volta para o clique', () => {
  /** Nada saiu, e o rascunho está no painel com o motivo. */
  const held = async (reason: string, chat = ANA) => {
    await w.run(LONG);
    expect(w.outbox).toEqual([]);
    expect(w.enters).toBe(0);
    const s = await status();
    expect(s.sends).toEqual([]);
    expect(s.halted).toBeUndefined();
    expect(s.drafts.map((d: any) => [d[0], d[2]])).toEqual([[chat, reason]]);
  };
  const cases: [string, string, () => Promise<unknown>][] = [
    ['um dado sensível', 'data', () => propose(ANA, 'Pode ligar no 11 90000-0001')],
    ['um dado disfarçado', 'maybe_data', () => propose(ANA, 'me acha em fulana arroba exemplo ponto com')],
    ['um dado repartido numa sequência', 'data', () => propose(ANA, 'fulana@', { more: ['exemplo.com'] })],
    ['um dado que só o MCP viu', 'data', () => propose(ANA, TEXT, { dataOrigins: { checked: false } })],
    ['uma reação', 'reaction', () => propose(ANA, REACTION_EMOJIS[0]!, { quote: 'false_x_1', reaction: { fromMe: false, text: 'oi' } })],
    ['a conversa indicada pela posição (homônimas)', 'twin', () => propose(ANA, TEXT, { index: 1 })],
    ['conversa nova', 'new_chat', () => propose(ANA, TEXT, { newChat: true })],
  ];
  it.each(cases)('na proposta: %s', async (_name, reason, act) => {
    await start();
    await level(ANA, 'allow');
    expect(await act()).toMatchObject({ ok: true });
    await held(reason);
  });

  it.each([
    ['outra com o mesmo nome', 'ambiguous', [ANA, ANA]], ['outra que só difere em maiúsculas', 'ambiguous', [ANA, 'ana exemplo']],
    ['só uma quase igual', 'ambiguous', ['ANA EXEMPLO']], ['nenhuma', 'not_found', []],
  ])('ao abrir, a pesquisa mostra %s', async (_name, reason, titles) => {
    await start();
    await level(ANA, 'allow');
    await propose();
    w.setChats([BIA, ...titles].map((title) => ({ title })));
    await held(reason);
  });

  it('ao abrir, a conversa tem mensagem não lida', async () => {
    await start();
    await level(ANA, 'allow');
    await propose();
    w.setChats([{ title: BIA }, { title: ANA, unreadLabel: '1 mensagem não lida', unreadText: '1' }]);
    await held('unread');
  });

  it('chegou mensagem depois que o agente leu, sem ficar não lida: não sai', async () => {
    await start();
    await level(ANA, 'allow');
    await w.rpc('open_chat', { name: ANA });
    await w.rpc('read_messages', {});
    await propose();
    w.receive(ANA, 'Na verdade, deixa pra lá');
    await held('moved');
  });

  it('chegou mensagem durante a digitação: o Enter não é apertado', async () => {
    await start();
    await level(ANA, 'allow');
    await propose();
    w.onContent = (type) => { if (type === 'zap:sendDraft') w.receive(ANA, 'Espera!'); };
    await w.run(LONG);
    expect(w.outbox).toEqual([]);
    expect(w.box()).toBe('');
    expect((await status()).halted).toBe('SEND_MISMATCH');
  });

  it('Confiança com o agente lendo ou escutando fora das liberadas; Sempre permitir continua', async () => {
    await start();
    await level(ANA, 'trust');
    await level(BIA, 'allow');
    await w.panel({ type: 'zap:panel:auto_on', ms: 4 * 60 * 60_000 });
    // Já na fila, e aí ele lê um estranho: volta na hora.
    expect(await propose()).toMatchObject({ result: { automatic: true } });
    await w.rpc('open_chat', { name: 'Caio Modelo' });
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'read']]);
    expect(await propose(BIA, 'Oi, Bia')).toMatchObject({ result: { automatic: true } });
    await w.run(LONG, () => w.outbox.length > 0);
    expect(w.outbox).toEqual([{ chat: BIA, text: 'Oi, Bia' }]);
    expect((await w.snapshot()).autoOut.exposure).toMatchObject({ how: 'read' });
    // O banco local, que a extensão não vê: quem diz é o MCP; sem dizer, também não sai.
    await w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });
    w.jump(HALF_HOUR);
    // Com o relógio adiantado, a bridge pode dar a conexão por morta: espera ela cair e voltar.
    await w.run(60_000);
    expect((await w.snapshot()).conn.state).toBe('connected');
    expect((await w.snapshot()).autoOut.exposure).toBeNull();
    for (const [exposure, reason] of [[{ chats: ['Caio Modelo'] }, 'read'], [{ any: true, chats: [] }, 'read'], [undefined, 'unknown_read']]) {
      await propose(ANA, TEXT, { exposure });
      expect((await status()).drafts).toEqual([[ANA, TEXT, reason]]);
      await w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });
    }
  });

  it.each([['sem nenhuma hora guardada', undefined], ['com uma escuta aberta quando a extensão morreu', { at: 0, live: true }], ['com a hora estragada', 'x'], ['com a hora no futuro', { at: 9e15, live: false }]])(
    'a extensão nova não sabe o que o agente leu antes (%s): Confiança pede o clique por meia hora, Sempre permitir não', async (_name, heardMark) => {
      await start({ heardMark });
      await level(ANA, 'trust');
      await level(BIA, 'allow');
      await w.panel({ type: 'zap:panel:auto_on', ms: 60 * 60_000 });
      await propose();
      expect((await status()).drafts).toEqual([[ANA, TEXT, 'unknown_read']]);
      expect(await propose(BIA)).toMatchObject({ result: { automatic: true } });
      await w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });
      w.jump(HALF_HOUR);
      expect(await propose()).toMatchObject({ result: { automatic: true } });
    });

  it.each(['o alarme', 'um service worker novo'])('o disco recusou uma vez a hora do que o agente leu: %s grava depois, e uma recarga não esquece', async (by) => {
    await start();
    await level(ANA, 'trust');
    w.refuse = 'heardMark';
    expect(await w.rpc('open_chat', { name: 'Caio Modelo' })).toMatchObject({ ok: true });
    w.refuse = null;
    if (by === 'o alarme') w.alarm('zap-reconnect');
    else await w.restart({ session: false });
    await w.run(1_000);
    await w.restart({ session: true });
    expect(await w.panel({ type: 'zap:panel:auto_on', ms: 30 * 60_000 })).toEqual({ ok: true });
    expect((await propose()).result.automatic).toBeUndefined();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'unknown_read']]);
  });

  it('uma homônima da liberada: lê-la conta como ler um estranho, também sem dizer a posição', async () => {
    await start();
    await level(ANA, 'trust');
    await level(BIA, 'trust');
    await w.panel({ type: 'zap:panel:auto_on', ms: 60 * 60_000 });
    await w.rpc('open_chat', { name: ANA });
    const plain = await w.rpc('read_messages', {});
    expect(JSON.stringify(plain)).not.toContain('sole');
    expect((await w.snapshot()).autoOut.exposure).toBeNull();
    w.setChats([{ title: BIA }, { title: ANA }, { title: ANA }]);
    await w.rpc('read_messages', {});
    expect((await w.snapshot()).autoOut.exposure).toMatchObject({ how: 'read' });
    expect((await propose(BIA)).result.automatic).toBeUndefined();
  });

  it.each([['a homônima aberta tem a linha fora da tela, e a da verdadeira está à vista', [0, 1]], ['nenhuma das duas está à vista', [0]]])('%s: ler conta como ler um estranho', async (_name, mounted) => {
    await start();
    await level(ANA, 'trust');
    await level(BIA, 'trust');
    await w.panel({ type: 'zap:panel:auto_on', ms: 60 * 60_000 });
    w.setChats([{ title: BIA }, { title: ANA }, { title: ANA }]);
    w.open(2);
    w.mount(mounted);
    await w.rpc('read_messages', {});
    expect((await w.snapshot()).autoOut.exposure).toMatchObject({ how: 'read' });
  });

  it('o aceite pedido pela bridge não solta a conversa que esperava', async () => {
    await start();
    await level(ANA, 'allow');
    const { result } = await propose(ANA, 'Meu Pix é fulana@exemplo.com');
    expect(await w.rpc('accept_draft', { id: result.id })).toMatchObject({ ok: true });
    await w.run(LONG, async () => (await status()).drafts.length === 0);
    expect(await w.rpc('clear_draft', { chat: ANA, text: 'Meu Pix é fulana@exemplo.com' })).toMatchObject({ ok: true });
    await propose();
    await held('replaced');
  });

  it('um texto do usuário na caixa: volta, e as outras conversas seguem', async () => {
    await start();
    await level(ANA, 'allow');
    await level(BIA, 'allow');
    await w.rpc('open_chat', { name: ANA });
    await w.rpc('type_draft', { chat: ANA, text: 'eu estava escrevendo' });
    await propose();
    await propose(BIA, 'Oi, Bia');
    await w.run(4 * LONG, async () => w.outbox.length > 0 && (await status()).drafts.length > 0);
    expect(w.outbox).toEqual([{ chat: BIA, text: 'Oi, Bia' }]);
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'box']]);
  });

  it('sem conexão, e com uma bridge que caiu com a mensagem esperando: volta na hora, e a bridge de volta não a solta', async () => {
    await start();
    await level(ANA, 'allow');
    await propose();
    await w.stopBridge();
    await w.run(5_000, async () => (await status()).drafts.length > 0);
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'offline']]);
    await w.startBridge();
    await held('offline');
  });

  describe('a bridge some com a mensagem já digitada, antes da última pergunta', () => {
    /** heard: o service worker fica sabendo antes da pergunta. before: o que o usuário faz antes dela. Devolve quantos Enters saíram. */
    async function drop(o: { heard: boolean; before?: object; more?: string[] }) {
      await start();
      await level(ANA, 'allow');
      await propose(ANA, TEXT, o.more ? { more: o.more } : {});
      let reached = false;
      w.onContent = (type) => { reached ||= type === 'zap:sendDraft'; };
      // A pausa antes da pergunta é maior que um passo do relógio.
      await w.run(LONG, () => reached);
      expect([w.box(), w.enters]).toEqual([TEXT, 0]);
      let hears = (): void => {};
      if (!o.heard) w.deafUntil = new Promise((r) => (hears = r));
      await w.stopBridge();
      if (o.heard) await expect.poll(async () => (await w.snapshot()).conn.state).not.toBe('connected');
      else expect((await w.snapshot()).conn.state).toBe('connected');
      if (o.before) await w.panel(o.before);
      await w.run(LONG, () => w.enters > 0);
      const enters = w.enters;
      hears();
      w.deafUntil = null;
      await w.run(LONG);
      return enters;
    }

    it('o service worker já sabe: o Enter não sai', async () => {
      expect(await drop({ heard: true })).toBe(0);
      expect(w.outbox).toEqual([]);
    });

    it('ele ainda não sabe: o Enter pode sair, uma vez só; fica como incerta, para a fila, e nada se repete quando a bridge volta', async () => {
      expect(await drop({ heard: false })).toBe(1);
      expect(await status()).toMatchObject({ drafts: [], sends: [[ANA, 'failed', false]], halted: 'EXTENSION_DISCONNECTED', out: [[ANA, 'unsure']] });
      expect((await w.snapshot()).sends.sends[0].error.message).toContain('Não dá para saber se a mensagem saiu');
      await w.startBridge();
      await w.run(6 * 60_000);
      // Nem retomada pelo usuário, nem proposta de novo pelo agente.
      await w.panel({ type: 'zap:panel:resume_sends' });
      expect((await propose()).result.automatic).toBeUndefined();
      await w.run(6 * 60_000);
      expect(w.outbox).toEqual([{ chat: ANA, text: TEXT }]);
      expect((await status()).drafts).toEqual([[ANA, TEXT, 'order']]);
    });

    it('numa sequência, a da vez fica marcada como a que pode ter saído, e o resto não sai', async () => {
      expect(await drop({ heard: false, more: ['E você?'] })).toBe(1);
      await w.startBridge();
      await w.run(6 * 60_000);
      expect(w.outbox).toEqual([{ chat: ANA, text: TEXT }]);
      expect((await w.snapshot()).sends.sends[0]).toMatchObject({ status: 'failed', uncertain: true, more: ['E você?'] });
    });

    it('o Parar tudo não passa pela bridge: sem ela, vale do mesmo jeito', async () => {
      expect(await drop({ heard: false, before: { type: 'zap:panel:auto_stop' } })).toBe(0);
      expect(w.outbox).toEqual([]);
    });
  });

});

describe('parar até o último instante', () => {
  const stops: [string, string, object][] = [
    ['Parar tudo', 'stopped', { type: 'zap:panel:auto_stop' }],
    ['tirar o nível', 'none', { type: 'zap:panel:set_level', kind: 'chat', chat: ANA, was: 'allow', level: null }],
    ['Sempre pedir', 'ask', { type: 'zap:panel:set_level', kind: 'chat', chat: ANA, was: 'allow', level: 'ask' }],
  ];
  it.each(stops)('%s com a mensagem já digitada, antes da última pergunta: o Enter não sai, a caixa fica vazia e a fila não para', async (_name, reason, message) => {
    await start();
    await level(ANA, 'allow');
    await propose();
    let done: Promise<unknown> | undefined;
    w.onContent = (type) => { if (type === 'zap:sendDraft') done = w.panel(message); };
    await w.run(LONG);
    expect(await done).toEqual({ ok: true });
    expect(w.enters).toBe(0);
    expect(w.box()).toBe('');
    expect(await status()).toMatchObject({ drafts: [[ANA, TEXT, reason]], sends: [], halted: undefined, out: [] });
  });

  it('Parar tudo no meio da digitação: para de digitar, apaga e volta aos rascunhos', async () => {
    await start();
    await level(ANA, 'allow');
    await propose(ANA, 'Uma mensagem comprida o bastante para dar tempo de parar no meio dela');
    await w.run(LONG, () => w.box().length > 8);
    await w.panel({ type: 'zap:panel:auto_stop' });
    await w.run(3_000, () => w.box() === '');
    expect(w.box()).toBe('');
    await w.run(LONG);
    expect(w.enters).toBe(0);
    expect(await status()).toMatchObject({ drafts: [[ANA, expect.any(String), 'stopped']], sends: [], halted: undefined });
  });

  it('parar este envio, com a mensagem saindo', async () => {
    await start();
    await level(ANA, 'allow');
    const { result } = await propose();
    let answer: Promise<unknown> | undefined;
    w.onContent = (type) => { if (type === 'zap:sendDraft') answer = w.panel({ type: 'zap:panel:cancel_send', id: result.id }); };
    await w.run(LONG);
    expect(await answer).toEqual({ ok: true });
    expect(w.enters).toBe(0);
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'cancelled']]);
  });

  it('sem resposta do service worker à última pergunta, ou um não: o Enter não sai', async () => {
    await start();
    await level(ANA, 'allow');
    await level(BIA, 'allow');
    w.onGate = () => new Promise(() => {});
    await propose();
    await w.run(LONG);
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'no_answer']]);
    w.onGate = async () => 'true';
    await propose(BIA);
    await w.run(LONG);
    expect(w.enters).toBe(0);
    expect((await status()).drafts).toContainEqual([BIA, TEXT, 'no_answer']);
  });

  it('o que o usuário clicou continua saindo com tudo parado', async () => {
    await start();
    const { result } = await propose();
    await w.panel({ type: 'zap:panel:approve_send', id: result.id, text: TEXT });
    await w.panel({ type: 'zap:panel:auto_stop' });
    await w.run(LONG, () => w.outbox.length > 0);
    expect(w.outbox).toEqual([{ chat: ANA, text: TEXT }]);
    expect(w.audit().some((l) => 'automatic' in l)).toBe(false);
  });
});

describe('o relógio', () => {
  it('voltou com o service worker dormindo: o auto mode acaba, em vez de durar mais do que o escolhido', async () => {
    await start();
    await level(ANA, 'trust');
    await w.panel({ type: 'zap:panel:auto_on', ms: 15 * 60_000 });
    await w.run(60_000);
    w.jump(10 * 60_000);
    await w.run(1_000);
    await w.snapshot();
    w.jump(-9 * 60_000);
    await w.restart({ session: false });
    await propose();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'trust_ended']]);
  });
  it('voltou com o service worker parado, sem ninguém pedir nada: o alarme de 30 s basta para notar', async () => {
    await start();
    await level(ANA, 'trust');
    await w.panel({ type: 'zap:panel:auto_on', ms: 15 * 60_000 });
    for (let i = 0; i < 28; i++) {
      w.jump(30_000);
      w.alarm('zap-reconnect');
      await w.run(200);
    }
    w.jump(-13 * 60_000);
    await w.restart({ session: false });
    await propose();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'trust_ended']]);
  });
  it('o fim do tempo com a mensagem esperando: ela volta', async () => {
    await start();
    await level(ANA, 'trust');
    await w.panel({ type: 'zap:panel:auto_on', ms: 15 * 60_000 });
    w.jump(15 * 60_000 - 5_000);
    expect(await propose()).toMatchObject({ result: { automatic: true } });
    await w.run(6_000);
    w.alarm('zap-auto-end');
    await w.run(200);
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'trust_ended']]);
  });
});

describe('reinícios', () => {
  /** Antes de o usuário dispensar o aviso do que o painel perdeu, tudo pede o clique; depois, a mesma proposta sai. */
  async function dismissLoss() {
    expect((await propose()).result.automatic).toBeUndefined();
    const { drafts, queueNotice } = await w.snapshot();
    expect([drafts[0].held, queueNotice.state]).toEqual(['lost', 'done']);
    await w.panel({ type: 'zap:panel:discard', id: drafts[0].id });
    expect((await propose(ANA, 'outro texto')).result.automatic).toBeUndefined();
    await w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });
    await w.panel({ type: 'zap:panel:dismiss_queue_notice' });
  }

  it('o rascunho que esperava se perde com a cópia da recarga: a conversa não se solta por isso', async () => {
    await start();
    await level(ANA, 'allow');
    await propose(ANA, 'Meu Pix é fulana@exemplo.com');
    expect(await w.rpc('reload_extension', {})).toMatchObject({ ok: true });
    await w.stopBridge();
    await w.startBridge();
    await w.restart({ session: true });
    await dismissLoss();
    expect(await propose()).toMatchObject({ result: { automatic: true } });
  });

  it.each([['o service worker dormiu e acordou', false], ['a extensão ou o Chrome reiniciou', true]])('%s com a mensagem esperando: ela não sai', async (_name, session) => {
    await start();
    await level(ANA, 'allow');
    await propose();
    await w.restart({ session });
    await w.run(LONG);
    expect(w.outbox).toEqual([]);
    expect(await status()).toMatchObject({ drafts: session ? [] : [[ANA, TEXT, 'restarted']], sends: [] });
    // O nível continua, e uma proposta nova sai, depois de o usuário resolver a que esperava ou ver o aviso do que se perdeu.
    if (!session) await w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });
    else await dismissLoss();
    expect(await propose()).toMatchObject({ result: { automatic: true } });
    await w.run(LONG, () => w.outbox.length > 0);
    expect(w.outbox).toHaveLength(1);
  });

  it('a recarga pedida pela bridge: a conversa cujo rascunho o agente tirou continua esperando', async () => {
    await start();
    await level(ANA, 'allow');
    const { result } = await propose(ANA, 'Meu Pix é fulana@exemplo.com');
    await w.rpc('discard_draft', { id: result.id });
    expect(await w.rpc('reload_extension', {})).toMatchObject({ ok: true });
    await w.restart({ session: true });
    expect((await propose()).result.automatic).toBeUndefined();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'replaced']]);
  });

  describe('a lista das que esperam', () => {
    /** Uma conversa liberada cujo rascunho, que esperava o clique, o agente tirou. */
    async function dropped(to: 'allow' | null = 'allow') {
      await start();
      await level(BIA, 'allow');
      if (to) await level(ANA, to);
      const { result } = await propose(ANA, 'Meu Pix é fulana@exemplo.com');
      await w.rpc('discard_draft', { id: result.id });
    }
    const goes = async (chat = ANA) => {
      const automatic = (await propose(chat)).result.automatic === true;
      const d = (await w.snapshot()).drafts.find((x: any) => x.chat === chat);
      if (!automatic) expect(d.held).toBe('replaced');
      return automatic;
    };
    const discard = async () => w.panel({ type: 'zap:panel:discard', id: (await w.snapshot()).drafts[0].id });

    it('sobrevive ao Chrome fechado, só para a conversa dela, até o usuário agir; e não volta depois', async () => {
      await dropped();
      for (let i = 0; i < 2; i++) {
        await w.restart({ session: true });
        expect(await goes()).toBe(false);
        // O que o painel tinha se perdeu: isso também pede, até o aviso ser dispensado.
        for (const k of ['queueLedger', 'queueNotice']) { delete w.local[k]; delete w.session[k]; }
      }
      expect(await goes(BIA)).toBe(true);
      await discard();
      expect(w.local.autoWaiting).toBeUndefined();
      await w.restart({ session: true });
      await w.panel({ type: 'zap:panel:dismiss_queue_notice' });
      expect(await goes()).toBe(true);
    });

    it('no disco, só nomes que já estão lá pelo nível; um nível dado depois também a leva', async () => {
      await dropped(null);
      expect(w.local.autoWaiting).toBeUndefined();
      expect(w.session.autoWaiting).toEqual(['ana exemplo']);
      await propose();
      await w.panel({ type: 'zap:panel:set_level', id: (await w.snapshot()).drafts[0].id, chat: ANA, was: null, level: 'allow' });
      await w.run(400);
      expect(w.local.autoWaiting).toEqual(['ana exemplo']);
    });

    it.each(['disco', 'memória'])('uma gravação recusada (%s) não a perde num service worker novo', async (where) => {
      await start();
      await level(ANA, 'allow');
      const { result } = await propose(ANA, 'Meu Pix é fulana@exemplo.com');
      w.refuse = where === 'disco' ? 'autoWaiting' : null;
      await w.rpc('discard_draft', { id: result.id });
      w.refuse = null;
      if (where === 'memória') delete w.session.autoWaiting;
      await w.restart({ session: false });
      expect(await goes()).toBe(false);
    });

    it('sem conseguir lê-la na hora da recarga, a cópia não diz que ela estava vazia', async () => {
      await dropped();
      await w.restart({ session: false });
      w.unreadable = 'autoWaiting';
      expect(await w.rpc('reload_extension', {})).toMatchObject({ ok: true });
      w.unreadable = null;
      await w.restart({ session: true });
      expect(await goes()).toBe(false);
    });

    it('o usuário resolve uma enquanto o agente tira outra: a segunda não se perde', async () => {
      await dropped();
      const b = await propose(BIA, 'Meu Pix é fulana@exemplo.com');
      await propose();
      const ana = (await w.snapshot()).drafts.find((d: any) => d.chat === ANA);
      await Promise.all([w.panel({ type: 'zap:panel:discard', id: ana.id }), w.rpc('discard_draft', { id: b.result.id })]);
      await w.run(400);
      expect(w.local.autoWaiting).toEqual(['bia teste']);
    });

    it('estragada: esperam todas as com nível, até o usuário agir em cada uma', async () => {
      await dropped();
      w.local.autoWaiting = 'x';
      await w.restart({ session: true });
      for (const chat of [ANA, BIA]) {
        expect(await goes(chat)).toBe(false);
        await discard();
        expect(await goes(chat)).toBe(true);
      }
    });
  });

  it('as contagens do painel não se leem no começo, ou não se gravam: o rascunho perdido não solta a conversa', async () => {
    await start();
    await level(ANA, 'allow');
    await propose(ANA, 'Meu Pix é fulana@exemplo.com');
    w.unreadable = 'queueLedger';
    await w.restart({ session: true });
    w.unreadable = null;
    expect((await propose()).result.automatic).toBeUndefined();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'lost']]);
    await w.close();

    await start();
    await level(ANA, 'allow');
    w.refuse = 'queueLedger';
    await propose(ANA, 'Meu Pix é fulana@exemplo.com');
    w.refuse = null;
    w.alarm('zap-reconnect');
    await w.run(400);
    await w.restart({ session: true });
    expect((await propose()).result.automatic).toBeUndefined();
    expect((await status()).drafts).toEqual([[ANA, TEXT, 'lost']]);
  });

  it('a fila guardada com uma mensagem sem clique, ou com a marca estragada: nada sai', async () => {
    await start();
    await level(ANA, 'allow');
    await propose();
    const queue = structuredClone(w.session.sendQueue) as any;
    for (const auto of [true, 'sim', 0, null]) {
      queue.sends[0].auto = auto;
      w.session.sendQueue = queue;
      await w.restart({ session: false });
      await w.run(60_000);
      expect(w.outbox).toEqual([]);
      w.session.drafts = [];
    }
  });

  it('morreu com a mensagem saindo: não repete, e a fila para', async () => {
    await start();
    await level(ANA, 'allow');
    await propose();
    await w.run(LONG, () => w.box().length > 3);
    await w.restart({ session: false });
    await w.run(6 * 60_000);
    expect(w.outbox).toEqual([]);
    expect((await status()).halted).toBe('SEND_LOST');
  });
});

describe('portas', () => {
  it('com a chave de verdade, só o content script do WhatsApp faz a última pergunta, uma vez; e o send_draft não passa pelo /rpc', async () => {
    await start();
    await level(ANA, 'allow');
    await propose();
    const answers: unknown[] = [];
    w.onGate = async (answer, message) => {
      for (const sender of [{ id: 'outra' }, { id: EXT_ID }, { id: EXT_ID, tab: { url: 'https://exemplo.invalid/' } }]) answers.push(await w.message(message, sender));
      const first = await answer;
      answers.push(first, await w.message(message, { id: EXT_ID, tab: { url: 'https://web.whatsapp.com/' } }));
      return first;
    };
    await w.run(LONG, () => w.outbox.length > 0);
    expect(answers).toEqual([undefined, undefined, undefined, true, false]);
    expect(await w.rpc('send_draft', { chat: ANA, ticket: 'x'.repeat(20) })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect((await w.rpc('approve_send', { id: 'x' })).ok).toBe(false);
  });

  it('a resposta ao agente não diz o motivo nem os níveis', async () => {
    await start();
    await level(ANA, 'allow');
    const r = await propose(ANA, 'Meu e-mail é fulana@exemplo.com');
    expect(Object.keys(r.result).sort()).toEqual(['chat', 'id', 'queued']);
    const lists = JSON.stringify([await w.rpc('list_drafts'), await w.rpc('list_sends')]);
    expect(lists).not.toMatch(/held|allow|trust|"data"/);
  });
});
