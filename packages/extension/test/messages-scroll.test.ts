// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { READ_MESSAGES_BUDGET_MS } from '@zap/shared';
import { HUMAN_PACE, SCAN_STEP_WORST_MS, answerListChats } from '../src/chatlist';
import type { Pace } from '../src/chatlist';
import { HISTORY_PACE, PARK_FRESH_MS, answerReadMessages, collectMessages, domMessagesView } from '../src/messages';
import type { Parked } from '../src/messages';
import type { CollectedMessages, MessagesView, RawMessage } from '../src/messages';
import { G, GROUP_APP_HTML, GROUP_TITLE } from './fixtures/conversation-2026-12';
import { WHATSAPP_APP_HTML } from './fixtures/whatsapp-2026-12';

const H = 60;
/** Pior caso da volta para o fim: a pausa antes de voltar e as esperas que conferem o fim. */
const RESTORE_WORST_MS = HUMAN_PACE.restorePauseMs[1] + HISTORY_PACE.restoreRetries * HISTORY_PACE.restoreSettleMs;

const msg = (i: number, mounted: boolean): RawMessage => ({
  id: 'm' + i, mounted, dir: mounted ? (i % 3 === 0 ? 'out' : 'in') : 'unknown', firstOfSeq: i % 3 === 0, bubbleAuthor: null,
  preAuthor: mounted && i % 3 !== 0 ? 'Pessoa Inventada' : null, time: '10:00', date: '2026-12-17', text: mounted ? 'texto ' + i : null,
  truncated: false, media: null, quoted: null, edited: false, forwarded: false, dividerBefore: false, dividerDate: null,
});

interface FakeOpts {
  n: number; loaded?: number; batch?: number; height?: number; top?: number; unread?: number | null; frozen?: boolean; hidden?: boolean; emptyReads?: number;
  /** offsetOf: 'none' = nenhum invólucro dá posição (sem aproximação rápida); um número = posição errada por tantos px. */
  offsets?: 'none' | number;
  /** offsetOf só acha as linhas montadas (perto da tela), como o WhatsApp, que desmonta as longe dela. */
  offsetsMountedOnly?: boolean;
  /** Telas desenhadas acima e abaixo da visível (padrão 1). 0: só a tela visível, menos que um puxão rápido. */
  margin?: number;
  /** false: o DOM não guarda os invólucros das linhas não desenhadas (read só devolve as desenhadas). */
  wrappers?: boolean;
  /**
   * Janela do WhatsApp (ao vivo, 2026-12-19: ~100 mensagens no DOM): ao carregar antigas por cima, descarrega as mais novas embaixo
   * para ficar com no máximo `window`; ao chegar no fim do que está carregado (com mais novas descarregadas), carrega `batch`
   * delas e descarrega as mais antigas por cima (a rolagem sobe junto, como a ancoragem do navegador).
   */
  window?: number;
  /**
   * Depois de carregar um lote de antigas por cima, a tela não fica no mesmo conteúdo: pula tantos px para cima (ao vivo,
   * 2026-12-19, com a janela de ~100 mensagens: várias telas), e as linhas entre ela e as já lidas ficam só como invólucro.
   */
  loadJump?: number;
}

/**
 * Conversa virtualizada falsa: as `loaded` mensagens mais recentes estão carregadas (as outras só chegam quando a rolagem
 * bate no topo, de `batch` em `batch`, e empurram a rolagem para baixo como no WhatsApp). Montadas: uma tela acima e
 * uma abaixo da visível; as demais carregadas ficam só como invólucro.
 */
function fakeChat(o: FakeOpts) {
  const height = o.height ?? 600;
  const batch = o.batch ?? 30;
  let start = o.n - Math.min(o.n, o.loaded ?? 40);
  /** Fim (exclusivo) do que está carregado: com window, as mais novas podem estar descarregadas (end < o.n). */
  let end = o.n;
  let top = o.top ?? Math.max(0, (o.n - start) * H - height);
  let pendingLoad = false;
  let emptyReads = o.emptyReads ?? 0;
  const tops: number[] = [];
  const view: MessagesView = {
    read() {
      if (emptyReads > 0) { emptyReads--; return []; }
      if (pendingLoad && start > 0) {
        const add = Math.min(batch, start);
        start -= add;
        top += add * H;
        if (o.window !== undefined && end - start > o.window) end = start + o.window;
        if (o.loadJump) top = Math.max(0, top - o.loadJump);
      }
      pendingLoad = false;
      if (o.window !== undefined && end < o.n && top + height >= (end - start) * H - 2) {
        // No fim do carregado, com mais novas descarregadas: carrega as seguintes e descarrega as mais antigas por cima.
        const add = Math.min(batch, o.n - end);
        end += add;
        const drop = Math.max(0, end - start - o.window);
        start += drop;
        top = Math.max(0, top - drop * H);
      }
      const t = o.frozen ? 0 : top;
      const margin = (o.margin ?? 1) * height;
      const first = start + Math.floor(Math.max(0, t - margin) / H);
      const last = start + Math.ceil((t + height + margin) / H);
      const rows: RawMessage[] = [];
      for (let i = start; i < end; i++) if (o.wrappers !== false || (i >= first && i <= last)) rows.push(msg(i, i >= first && i <= last));
      return rows;
    },
    offsetOf(id) {
      const i = Number(id.slice(1));
      if (o.offsets === 'none' || !/^m\d+$/.test(id) || i < start || i >= end) return null;
      if (o.offsetsMountedOnly) {
        const margin = (o.margin ?? 1) * height;
        if (i < start + Math.floor(Math.max(0, top - margin) / H) || i > start + Math.ceil((top + height + margin) / H)) return null;
      }
      return (i - start) * H + (typeof o.offsets === 'number' ? o.offsets : 0);
    },
    getTop: () => top,
    setTop(t) {
      top = Math.max(0, Math.min(t, (end - start) * H - height));
      tops.push(top);
      if (top <= 0 && start > 0) pendingLoad = true;
    },
    clientHeight: () => height,
    scrollHeight: () => (end - start) * H,
    unreadBelow: () => o.unread ?? null,
    olderHistoryButton: () => start === 0,
    isHidden: () => o.hidden ?? false,
  };
  return {
    view, tops, height, getTop: () => top, fromBottom: () => (end - start) * H - top,
    /**
     * O WhatsApp entrega `rows` antigas carregadas antes: entram por cima, sem mexer no scrollTop (a tela fica acima do fim). anchored:
     * como o navegador com a ancoragem da rolagem, o scrollTop desce junto e a tela continua mostrando as mesmas linhas.
     */
    lateLoad(rows: number, anchored = false) {
      const add = Math.min(rows, start);
      start -= add;
      if (anchored) top += add * H;
    },
    /** Chega uma mensagem nova no fim (a mais nova passa a ser m{n}). */
    append() { if (end === o.n) end++; o.n++; },
    /** O WhatsApp descarrega as k mais novas (somem do DOM e a altura encolhe embaixo); append() as traz de volta, uma a uma. */
    dropTail(k: number) { o.n -= k; end = Math.min(end, o.n); },
    setUnread(n: number | null) { o.unread = n; },
  };
}

function fakePace(seed = 7) {
  let now = 0;
  let s = seed;
  const sleeps: number[] = [];
  const pace: Pace = {
    sleep: async (ms) => { sleeps.push(ms); now += ms; },
    random: () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648),
    now: () => now,
  };
  return { pace, sleeps, elapsed: () => now };
}

const ids = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, k) => 'm' + (from + k));
const ok = (r: CollectedMessages | { ok: false; error: unknown }): CollectedMessages => {
  if ('ok' in r) throw new Error('falhou: ' + JSON.stringify(r));
  return r;
};

describe('collectMessages', () => {
  it('limite pequeno: as últimas mensagens, da mais antiga para a mais nova, sem rolar', async () => {
    const chat = fakeChat({ n: 100 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(95, 100));
    expect(r.stop).toBe('limit');
    expect(chat.tops).toEqual([]);
  });

  it('sobe o histórico (carregando as antigas pelo topo) sem repetir nem pular mensagens', async () => {
    const chat = fakeChat({ n: 300, loaded: 40, batch: 30, height: 900 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 100, allowUnread: false }));
    expect(r.stop).toBe('limit');
    expect(r.messages.map((m) => m.id)).toEqual(ids(200, 300));
  });

  it('cada passo sobe menos de uma tela', async () => {
    const chat = fakeChat({ n: 300, loaded: 300 });
    await collectMessages(chat.view, fakePace(3).pace, { limit: 100, allowUnread: false });
    const up = chat.tops.slice(0, -1); // o último é a volta para o lugar
    let prev = chat.tops.length ? (300 * H - chat.height) : 0;
    for (const t of up) {
      expect(t).toBeLessThanOrEqual(prev);
      expect(prev - t).toBeLessThanOrEqual(chat.height * 0.85 + 1);
      prev = t;
    }
    expect(up.length).toBeGreaterThan(5);
  });

  it('chega ao começo do histórico: stop top, todas as mensagens', async () => {
    const chat = fakeChat({ n: 70, loaded: 30, batch: 25 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 200, allowUnread: false }));
    expect(r.stop).toBe('top');
    expect(r.messages.map((m) => m.id)).toEqual(ids(0, 70));
  });

  it('no topo sem o botão de mensagens antigas, espera mais antes de desistir', async () => {
    const chat = fakeChat({ n: 20, loaded: 20 });
    const view: MessagesView = { ...chat.view, olderHistoryButton: () => false };
    const { pace, sleeps } = fakePace();
    const r = ok(await collectMessages(view, pace, { limit: 200, allowUnread: false }));
    expect(r.stop).toBe('top');
    expect(sleeps.filter((ms) => ms === 700).length).toBeGreaterThanOrEqual(HISTORY_PACE.topRetries);
  });

  it('before: as mensagens anteriores a ela, as mais próximas', async () => {
    const chat = fakeChat({ n: 300, loaded: 60, batch: 40, height: 900 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 30, before: 'm250', allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(220, 250));
    expect(r.stop).toBe('limit');
  });

  it('before já montada: não desce até o fim antes', async () => {
    const chat = fakeChat({ n: 300, loaded: 300, top: 100 * H, unread: 4 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm100', allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(90, 100));
    expect(chat.tops).toEqual([]);
  });

  it('before carregada mas longe da tela, abaixo dela: com allowUnread desce até o fim e sobe até ela, sem lacuna', async () => {
    const chat = fakeChat({ n: 120, loaded: 120, top: 10 * H });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm100', allowUnread: true }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(90, 100));
  });

  it('before abaixo da tela sem allowUnread: não desce; MESSAGE_NOT_FOUND explicando', async () => {
    const chat = fakeChat({ n: 120, loaded: 120, top: 10 * H });
    const r = await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm100', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: expect.stringContaining('não rola para baixo') } });
    expect(r).toMatchObject({ error: { message: expect.stringContaining('abaixo da tela') } });
    // Nem sobe à toa: a before está abaixo de tudo o que está desenhado.
    expect(chat.tops).toEqual([]);
  });

  it('before que não existe: MESSAGE_NOT_FOUND depois de chegar ao topo', async () => {
    const chat = fakeChat({ n: 50, loaded: 50 });
    const r = await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'nao-existe', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND' } });
    expect(chat.fromBottom()).toBe(chat.height);
  });

  it('volta a rolagem para o mesmo lugar contado do fim (as antigas entram por cima)', async () => {
    const chat = fakeChat({ n: 300, loaded: 40, batch: 30 });
    const startFromBottom = chat.fromBottom();
    await collectMessages(chat.view, fakePace().pace, { limit: 100, allowUnread: false });
    expect(chat.fromBottom()).toBe(startFromBottom);
  });

  it('tela acima do fim, sem allowUnread: nunca rola para baixo; lê dali para cima e marca notAtBottom', async () => {
    for (const unread of [3, null]) {
      // Com ou sem a contagem do botão (o seletor dela pode falhar): a regra é a mesma.
      const chat = fakeChat({ n: 200, loaded: 200, top: 50 * H, unread });
      const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, allowUnread: false }));
      expect(r.notAtBottom).toBe(true);
      expect(r.unreadBelow).toBe(unread ?? undefined);
      expect(chat.tops).toEqual([]);
      const last = Number(r.messages.at(-1)!.id.slice(1));
      expect(last).toBeLessThan(199);
      expect(r.messages).toHaveLength(10);
    }
  });

  it('tela acima do fim, lendo mais que a tela: só sobe, e volta para onde estava', async () => {
    const chat = fakeChat({ n: 300, loaded: 300, top: 150 * H });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 60, allowUnread: false }));
    expect(r.notAtBottom).toBe(true);
    const moves = chat.tops.slice(0, -1);
    for (let i = 1; i < moves.length; i++) expect(moves[i]!).toBeLessThanOrEqual(moves[i - 1]!);
    expect(Math.max(...moves)).toBeLessThanOrEqual(150 * H);
    expect(chat.getTop()).toBe(150 * H);
  });

  it('com allowUnread: desce até o fim, lê as últimas, conta as não lidas e volta para onde estava', async () => {
    const chat = fakeChat({ n: 200, loaded: 200, top: 50 * H, unread: 3 });
    const startFromBottom = chat.fromBottom();
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 10, allowUnread: true }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(190, 200));
    expect(r.unreadBelow).toBe(3);
    expect(chat.tops[0]).toBe(200 * H - chat.height);
    expect(chat.fromBottom()).toBe(startFromBottom);
  });

  it('no fim: sem notAtBottom', async () => {
    const chat = fakeChat({ n: 200, loaded: 200 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(195, 200));
    expect(r.notAtBottom).toBeUndefined();
  });

  it('aba escondida: só o que está montado, sem rolar', async () => {
    const chat = fakeChat({ n: 200, loaded: 200, top: 50 * H, unread: 3, hidden: true });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 100, allowUnread: false }));
    expect(r.stop).toBe('hidden');
    expect(r.tabHidden).toBe(true);
    expect(r.unreadBelow).toBe(3);
    expect(chat.tops).toEqual([]);
    expect(r.messages.length).toBeGreaterThan(0);
  });

  it('histórico que não desenha ao rolar: stalled', async () => {
    const chat = fakeChat({ n: 500, loaded: 500, frozen: true });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 200, allowUnread: false }));
    expect(r.stop).toBe('stalled');
  });

  it('tempo máximo: para com time e devolve o que juntou', async () => {
    const chat = fakeChat({ n: 5000, loaded: 5000 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 200, allowUnread: false, budgetMs: 3000 }));
    expect(r.stop).toBe('time');
    expect(r.messages.length).toBeGreaterThan(10);
    expect(r.messages.at(-1)!.id).toBe('m4999');
  });

  it('pior caso de tempo: sempre bem abaixo dos 30 s da bridge', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const chat = fakeChat({ n: 5000, loaded: 5000, emptyReads: 20 });
      const p = fakePace(seed);
      await collectMessages(chat.view, p.pace, { limit: 200, allowUnread: false });
      expect(p.elapsed()).toBeLessThanOrEqual(READ_MESSAGES_BUDGET_MS + SCAN_STEP_WORST_MS + RESTORE_WORST_MS);
    }
    expect(READ_MESSAGES_BUDGET_MS + SCAN_STEP_WORST_MS + RESTORE_WORST_MS).toBeLessThan(25_000);
  });

  it('conversa recém-aberta sem linhas: espera elas aparecerem', async () => {
    const chat = fakeChat({ n: 30, loaded: 30, emptyReads: 3 });
    const { pace, sleeps } = fakePace();
    const r = ok(await collectMessages(chat.view, pace, { limit: 5, allowUnread: false }));
    expect(r.messages).toHaveLength(5);
    expect(sleeps.slice(0, 3)).toEqual([HISTORY_PACE.waitRowsMs, HISTORY_PACE.waitRowsMs, HISTORY_PACE.waitRowsMs]);
  });

  it('debug: trace só com números', async () => {
    const chat = fakeChat({ n: 100 });
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 50, allowUnread: false, debug: true }));
    expect(r.trace!.length).toBeGreaterThan(1);
    for (const t of r.trace!) for (const v of Object.values(t)) expect(['number', 'boolean']).toContain(typeof v);
  });

  it('começou no fim: volta para o fim mesmo se as antigas chegarem por cima depois da volta (uma ou duas vezes)', async () => {
    for (const loads of [1, 2]) {
      const chat = fakeChat({ n: 400, loaded: 300 });
      const { pace, elapsed } = fakePace();
      // Cada volta para o fim "pede" ao WhatsApp mais antigas, que chegam na espera seguinte (38 linhas, ~2280 px por cima).
      let armed = false;
      let left = loads;
      let returnedAt = -1;
      const view: MessagesView = {
        ...chat.view,
        setTop(t) {
          chat.view.setTop(t);
          if (chat.tops.length > 1 && chat.fromBottom() === chat.height) {
            armed = true;
            if (returnedAt < 0) returnedAt = elapsed();
          }
        },
      };
      // O tempo passa (numa espera da leitura, ou depois que ela acabou): as antigas pedidas chegam.
      const settle = (): void => {
        if (armed && left > 0) { chat.lateLoad(38); left--; }
        armed = false;
      };
      const sleep = pace.sleep;
      pace.sleep = async (ms) => {
        await sleep(ms);
        settle();
      };
      const r = ok(await collectMessages(view, pace, { limit: 60, allowUnread: false }));
      settle();
      expect(r.messages.map((m) => m.id)).toEqual(ids(340, 400));
      expect(chat.fromBottom(), 'loads ' + loads).toBe(chat.height);
      expect(elapsed() - returnedAt).toBeLessThanOrEqual(HISTORY_PACE.restoreRetries * HISTORY_PACE.restoreSettleMs);
      // A leitura seguinte começa no fim.
      expect(ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false })).notAtBottom).toBeUndefined();
    }
  });

  it('começou no fim e chegou mensagem nova (não lida abaixo): sem allowUnread, volta só até o ponto de início', async () => {
    for (const allowUnread of [false, true]) {
      const chat = fakeChat({ n: 400, loaded: 400 });
      const startTop = chat.getTop();
      const view: MessagesView = {
        ...chat.view,
        setTop(t) {
          // No primeiro passo para cima chega uma mensagem nova, e o botão de rolar até o fim mostra a contagem.
          if (chat.tops.length === 0) { chat.append(); chat.setUnread(1); }
          chat.view.setTop(t);
        },
      };
      ok(await collectMessages(view, fakePace().pace, { limit: 60, allowUnread }));
      if (allowUnread) {
        expect(chat.fromBottom()).toBe(chat.height);
      } else {
        // A mensagem nova (60 px) fica abaixo da tela: a tela volta ao mesmo lugar do começo.
        expect(chat.getTop()).toBe(startTop);
        expect(chat.fromBottom()).toBe(chat.height + H);
      }
    }
  });

  it('começou no fim, não lida abaixo e sem a posição da última linha: não desce', async () => {
    const chat = fakeChat({ n: 400, loaded: 400, offsets: 'none' });
    const view: MessagesView = {
      ...chat.view,
      setTop(t) {
        if (chat.tops.length === 0) { chat.append(); chat.setUnread(1); }
        chat.view.setTop(t);
      },
    };
    ok(await collectMessages(view, fakePace().pace, { limit: 60, allowUnread: false }));
    for (let i = 1; i < chat.tops.length; i++) expect(chat.tops[i]!).toBeLessThanOrEqual(chat.tops[i - 1]!);
  });

  it('começou no fim e chegou mensagem nova sem a contagem do botão: sem allowUnread, a tela não termina abaixo do ponto de início', async () => {
    for (const offsets of [0, 'none'] as const) {
      const chat = fakeChat({ n: 400, loaded: 400, offsets });
      const startTop = chat.getTop();
      const view: MessagesView = {
        ...chat.view,
        setTop(t) {
          // No primeiro passo para cima chega uma mensagem nova, sem contagem no botão de rolar até o fim.
          if (chat.tops.length === 0) chat.append();
          chat.view.setTop(t);
        },
      };
      ok(await collectMessages(view, fakePace().pace, { limit: 60, allowUnread: false }));
      expect(chat.getTop(), 'offsets ' + offsets).toBeLessThanOrEqual(startTop);
      if (offsets === 0) expect(chat.fromBottom()).toBe(chat.height + H);
    }
    // Sem a posição da última linha e sem nada novo: volta ao fim.
    const chat = fakeChat({ n: 400, loaded: 400, offsets: 'none' });
    ok(await collectMessages(chat.view, fakePace().pace, { limit: 60, allowUnread: false }));
    expect(chat.fromBottom()).toBe(chat.height);
  });

  it('começou no fim e subiu tanto que a última linha saiu do DOM: volta para o fim pela conta do fim e depois pela âncora', async () => {
    const chat = fakeChat({ n: 400, loaded: 400, offsetsMountedOnly: true, margin: 1 });
    const first = ok(await collectMessages(chat.view, fakePace().pace, { limit: 150, allowUnread: false }));
    expect(chat.fromBottom()).toBe(chat.height);
    // A página seguinte (before = a mais antiga lida), como o read_messages faz: a mesma volta.
    const r = first as unknown as { messages: { id: string }[] };
    ok(await collectMessages(chat.view, fakePace().pace, { limit: 25, before: r.messages[0]!.id, allowUnread: false }));
    expect(chat.fromBottom()).toBe(chat.height);
  });

  it('parking: a página fica parada onde parou, a próxima continua dali e a leitura sem before volta ao fim', async () => {
    // offsetsMountedOnly: como ao vivo, as linhas longe da tela não dão posição (a origem, no fim, some da conta lá em cima).
    const chat = fakeChat({ n: 700, loaded: 600, offsetsMountedOnly: true });
    let parked: Parked | null = null;
    const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
    const clock = fakePace();
    const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
    expect(chat.fromBottom()).toBe(chat.height);
    expect(parked).toBeNull();
    let before = first.messages[0]!.id;
    let lastTop = chat.getTop();
    let origin: Parked['origin'] | null = null;
    for (let p = 0; p < 4; p++) {
      const r = ok(await collectMessages(chat.view, clock.pace, { limit: 25, before, allowUnread: false, parking }));
      expect(r.messages).toHaveLength(25);
      expect(r.notAtBottom).toBeUndefined();
      expect(r.messages.at(-1)!.id).toBe('m' + (Number(before.slice(1)) - 1));
      before = r.messages[0]!.id;
      // Parada na página (acima de onde estava), e lembrada, com o before que continua dali e a mesma origem desde a primeira.
      expect(chat.getTop()).toBeLessThan(lastTop);
      const now = parked as Parked | null;
      expect(now).toMatchObject({ top: chat.getTop(), height: chat.view.scrollHeight(), next: before, at: clock.elapsed() });
      origin ??= now!.origin;
      expect(now!.origin).toBe(origin);
      lastTop = chat.getTop();
    }
    expect(origin!.rows!.length).toBeGreaterThan(1);
    expect(origin!.fromBottom).toBe(chat.height);
    // O WhatsApp traz antigas por cima depois da página (o scrollTop e a altura mudam, a tela mostra as mesmas linhas): continua
    // sendo a mesma tela. E descarrega as 15 mais novas (a origem some do DOM); ao chegar perto do fim, ele as monta de novo e o fim
    // se afasta.
    chat.lateLoad(30, true);
    chat.dropTail(15);
    let remounted = false;
    const view: MessagesView = {
      ...chat.view,
      setTop(t) {
        chat.view.setTop(t);
        if (!remounted && chat.fromBottom() <= 2 * chat.height) { remounted = true; for (let k = 0; k < 15; k++) chat.append(); }
      },
    };
    const last = ok(await collectMessages(view, clock.pace, { limit: 5, allowUnread: false, parking }));
    expect(remounted).toBe(true);
    expect(last.notAtBottom).toBeUndefined();
    expect(last.messages.map((m) => m.id)).toEqual(ids(695, 700));
    expect(chat.fromBottom()).toBe(chat.height);
    expect(parked).toBeNull();
  });

  it('parking: mensagens novas sem a contagem do botão depois da página: a descida para na origem, nunca as mostra', async () => {
    for (const offsetsMountedOnly of [false, true]) {
      const chat = fakeChat({ n: 600, loaded: 600, offsetsMountedOnly });
      let parked: Parked | null = null;
      const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
      const clock = fakePace();
      const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
      const p1 = ok(await collectMessages(chat.view, clock.pace, { limit: 25, before: first.messages[0]!.id, allowUnread: false, parking }));
      ok(await collectMessages(chat.view, clock.pace, { limit: 25, before: p1.messages[0]!.id, allowUnread: false, parking }));
      const before = parked as Parked | null;
      // Chegam 3 mensagens (m600–m602) com a tela parada lá em cima, e o seletor da contagem não as vê.
      chat.append(); chat.append(); chat.append();
      let lowest = Infinity;
      const view: MessagesView = { ...chat.view, setTop(t) { chat.view.setTop(t); lowest = Math.min(lowest, chat.fromBottom()); } };
      for (let k = 0; k < 2; k++) {
        const r = ok(await collectMessages(view, clock.pace, { limit: 5, allowUnread: false, parking }));
        expect(r.notAtBottom, String(offsetsMountedOnly)).toBe(true);
        // Nunca desceu além da origem (a tela nunca mostrou m600).
        expect(lowest).toBeGreaterThanOrEqual(chat.height + 3 * H);
        // Parada de novo, com a mesma origem e a mesma hora (a próxima tenta de novo).
        expect(parked).toMatchObject({ origin: before!.origin, at: before!.at });
      }
      expect(chat.fromBottom()).toBe(chat.height + 3 * H);
    }
  });

  it('parking: a tela parada há mais de PARK_FRESH_MS não desce', async () => {
    const chat = fakeChat({ n: 600, loaded: 600 });
    let parked: Parked | null = null;
    const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
    const clock = fakePace();
    const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
    ok(await collectMessages(chat.view, clock.pace, { limit: 25, before: first.messages[0]!.id, allowUnread: false, parking }));
    await clock.pace.sleep(PARK_FRESH_MS + 1);
    const top = chat.getTop();
    const n0 = chat.tops.length;
    const r = ok(await collectMessages(chat.view, clock.pace, { limit: 5, allowUnread: false, parking }));
    expect(r.notAtBottom).toBe(true);
    expect(chat.tops.slice(n0).every((t) => t <= top)).toBe(true);
    expect(chat.getTop()).toBe(top);
    expect(parked).toBeNull();
  });

  it('parking: before fora de sequência segue o caminho de sempre; a tela continua parada para o before certo', async () => {
    const chat = fakeChat({ n: 600, loaded: 600 });
    let parked: Parked | null = null;
    const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
    const clock = fakePace();
    const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
    const p1 = ok(await collectMessages(chat.view, clock.pace, { limit: 25, before: first.messages[0]!.id, allowUnread: false, parking }));
    const kept = parked as Parked | null;
    expect(kept!.next).toBe(p1.messages[0]!.id);
    const top = chat.getTop();
    // Um before abaixo da tela parada (da primeira leitura): sem allowUnread, recusado sem rolar.
    const below = await collectMessages(chat.view, clock.pace, { limit: 10, before: first.messages[20]!.id, allowUnread: false, parking });
    expect(below).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: expect.stringContaining('abaixo da tela') } });
    expect(chat.getTop()).toBe(top);
    expect(parked).toBe(kept);
    // Um before acima da tela, mas não o que continua a página: lê pelo caminho de sempre, com notAtBottom, e volta para o lugar.
    const other = 'm' + (Number(kept!.next!.slice(1)) - 40);
    const r = ok(await collectMessages(chat.view, clock.pace, { limit: 10, before: other, allowUnread: false, parking }));
    expect(r.notAtBottom).toBe(true);
    expect(r.messages.at(-1)!.id).toBe('m' + (Number(other.slice(1)) - 1));
    expect(chat.getTop()).toBe(top);
    expect(parked).toBe(kept);
    // O before certo continua dali.
    const p2 = ok(await collectMessages(chat.view, clock.pace, { limit: 25, before: kept!.next, allowUnread: false, parking }));
    expect(p2.notAtBottom).toBeUndefined();
    expect(p2.messages.at(-1)!.id).toBe('m' + (Number(kept!.next!.slice(1)) - 1));
  });

  it('parking: com a aba escondida a tela parada fica; uma continuação que termina escondida fica parada em vez de voltar', async () => {
    const chat = fakeChat({ n: 600, loaded: 600 });
    let parked: Parked | null = null;
    const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
    const clock = fakePace();
    let hidden = false;
    let readsUntilHidden = Infinity;
    const view: MessagesView = {
      ...chat.view,
      read() { if (--readsUntilHidden <= 0) hidden = true; return chat.view.read(); },
      isHidden: () => hidden,
    };
    const first = ok(await collectMessages(view, clock.pace, { limit: 25, allowUnread: false, parking }));
    ok(await collectMessages(view, clock.pace, { limit: 25, before: first.messages[0]!.id, allowUnread: false, parking }));
    const kept = parked as Parked | null;
    // Leitura com a aba escondida: não mexe em nada, nem esquece a tela parada.
    hidden = true;
    const h = ok(await collectMessages(view, clock.pace, { limit: 5, allowUnread: false, parking }));
    expect(h.tabHidden).toBe(true);
    expect(parked).toBe(kept);
    // A continuação começa visível e a aba some no meio: fica parada onde parou (com a mesma origem), sem descer.
    hidden = false;
    readsUntilHidden = 6;
    const tops = chat.tops.length;
    await collectMessages(view, clock.pace, { limit: 25, before: kept!.next, allowUnread: false, parking });
    expect(hidden).toBe(true);
    expect(chat.tops.length).toBeGreaterThan(tops);
    expect(Math.max(...chat.tops.slice(tops))).toBeLessThanOrEqual(kept!.top);
    expect(parked).toMatchObject({ top: chat.getTop(), origin: kept!.origin });
  });

  it('parking: com as linhas guardadas fora do DOM, o mesmo scrollTop não basta para reconhecer a tela', async () => {
    const chat = fakeChat({ n: 600, loaded: 600, offsetsMountedOnly: true, top: 300 * H });
    const top = chat.getTop();
    let parked: Parked | null = {
      top, height: chat.view.scrollHeight(), rows: [{ id: 'm5', gap: 0 }], next: 'm280',
      origin: { rows: [{ id: 'm595', gap: 0 }], fromBottom: chat.height }, at: 0,
    };
    const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false, parking }));
    expect(r.notAtBottom).toBe(true);
    expect(chat.tops.every((t) => t <= top)).toBe(true);
    expect(parked).toBeNull();
  });

  it('volta sem nenhuma linha da âncora montada e uma mensagem nova chegou na leitura: nunca a mostra; sem chegar, a tela fica parada', async () => {
    for (const badge of [true, false]) {
      const chat = fakeChat({ n: 400, loaded: 400, offsetsMountedOnly: true, margin: 1 });
      let parked: Parked | null = null;
      const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
      let calls = 0;
      let lowest = Infinity;
      const view: MessagesView = {
        ...chat.view,
        read() { if (++calls === 6) { chat.append(); if (badge) chat.setUnread(1); } return chat.view.read(); },
        setTop(t) { chat.view.setTop(t); if (calls >= 6) lowest = Math.min(lowest, chat.fromBottom()); },
      };
      const clock = fakePace();
      ok(await collectMessages(view, clock.pace, { limit: 150, allowUnread: false, parking }));
      // A tela nunca desceu até a mensagem nova (m400, abaixo da origem).
      expect(lowest, 'badge ' + badge).toBeGreaterThanOrEqual(chat.height + H);
      if (badge) {
        // Com a contagem, não desce: fica lá em cima, parada com a origem, e a próxima leitura (ainda com a contagem) não desce.
        expect(chat.fromBottom()).toBeGreaterThan(2 * chat.height);
        expect(parked).toMatchObject({ origin: { fromBottom: chat.height } });
        const top = chat.getTop();
        const r = ok(await collectMessages(view, clock.pace, { limit: 5, allowUnread: false, parking }));
        expect(r.notAtBottom).toBe(true);
        expect(chat.getTop()).toBe(top);
      } else {
        // Sem a contagem: a estimativa menos uma tela, depois a posição exata da origem (a mensagem nova fica abaixo da tela).
        expect(chat.fromBottom()).toBe(chat.height + H);
        expect(parked).toBeNull();
      }
    }
  });

  it('parking: se a tela mudou depois da página (o usuário rolou) ou há não lidas abaixo, nunca desce', async () => {
    for (const change of ['scrolled', 'unread'] as const) {
      const chat = fakeChat({ n: 600, loaded: 600 });
      let parked: Parked | null = null;
      const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
      const first = ok(await collectMessages(chat.view, fakePace().pace, { limit: 25, allowUnread: false, parking }));
      ok(await collectMessages(chat.view, fakePace().pace, { limit: 25, before: first.messages[0]!.id, allowUnread: false, parking }));
      if (change === 'scrolled') chat.view.setTop(chat.getTop() - 300);
      else chat.setUnread(2);
      const top = chat.getTop();
      const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 5, allowUnread: false, parking }));
      expect(r.notAtBottom, change).toBe(true);
      expect(chat.getTop(), change).toBeLessThanOrEqual(top);
    }
  });

  it('janela de ~100 mensagens no DOM (o WhatsApp descarrega as mais novas ao carregar antigas): 8 páginas seguidas, sem buraco, e a volta ao fim', async () => {
    for (const seed of [1, 7, 13]) {
      for (const wrappers of [true, false]) {
        const chat = fakeChat({ n: 1000, loaded: 100, window: 100, batch: 30, offsetsMountedOnly: true, wrappers });
        let parked: Parked | null = null;
        const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
        const clock = fakePace(seed);
        const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
        expect(first.messages.map((m) => m.id)).toEqual(ids(975, 1000));
        let before = first.messages[0]!.id;
        for (let p = 0; p < 8; p++) {
          const t = clock.elapsed();
          const r = ok(await collectMessages(chat.view, clock.pace, { limit: 25, before, allowUnread: false, parking }));
          const from = Number(before.slice(1));
          expect(r.messages.map((m) => m.id), 'seed ' + seed + ' wrappers ' + wrappers + ' página ' + (p + 1)).toEqual(ids(from - 25, from));
          expect(r.stop).toBe('limit');
          expect(r.notAtBottom).toBeUndefined();
          expect(clock.elapsed() - t).toBeLessThan(18_000);
          before = r.messages[0]!.id;
        }
        // Sem before: volta ao fim (o WhatsApp recarrega as mais novas no caminho) e lê as últimas.
        const last = ok(await collectMessages(chat.view, clock.pace, { limit: 5, allowUnread: false, parking }));
        expect(last.notAtBottom, 'seed ' + seed + ' wrappers ' + wrappers).toBeUndefined();
        expect(last.messages.map((m) => m.id)).toEqual(ids(995, 1000));
      }
    }
  });

  it('a tela pula para cima depois de carregar antigas (lacuna de invólucros abaixo da tela): a página desce, preenche a lacuna e segue', async () => {
    for (const seed of [1, 7, 13]) {
      for (const offsets of [0, 2400]) {
        const chat = fakeChat({ n: 1000, loaded: 100, window: 100, batch: 90, loadJump: 3000, offsets });
        // O mais novo desenhado a cada leitura: a descida da lacuna nunca põe na tela linhas mais novas que a before (+ a tela de
        // começo, que já mostrava a before e algumas abaixo dela).
        let maxDrawn = -1;
        let startMax: number | null = null;
        const view: MessagesView = {
          ...chat.view,
          read() {
            const rows = chat.view.read();
            let m = -1;
            for (const r of rows) if (r.mounted) m = Math.max(m, Number(r.id.slice(1)));
            if (startMax === null) startMax = m;
            maxDrawn = Math.max(maxDrawn, m);
            return rows;
          },
        };
        let parked: Parked | null = null;
        const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
        const clock = fakePace(seed);
        const first = ok(await collectMessages(view, clock.pace, { limit: 25, allowUnread: false, parking }));
        let before = first.messages[0]!.id;
        for (let p = 0; p < 8; p++) {
          const t = clock.elapsed();
          const from = Number(before.slice(1));
          maxDrawn = -1;
          startMax = null;
          const res = await collectMessages(view, clock.pace, { limit: 25, before, allowUnread: false, parking });
          const label = 'seed ' + seed + ' offsets ' + offsets + ' página ' + (p + 1);
          // Nunca desenha nada mais novo do que a tela de começo já mostrava (nem com as posições deslocadas).
          expect(maxDrawn, label).toBeLessThanOrEqual(startMax!);
          if (offsets !== 0) {
            // Posições deslocadas: o preenchimento não confia nelas; a página pode vir curta, nunca errada.
            if ('ok' in res) break;
            expect(res.messages.map((m) => m.id), label).toEqual(ids(from - res.messages.length, from));
            if (res.messages.length === 0) break;
            before = res.messages[0]!.id;
            continue;
          }
          const r = ok(res);
          expect(r.messages.map((m) => m.id), label).toEqual(ids(from - 25, from));
          expect(r.stop, label).toBe('limit');
          expect(clock.elapsed() - t, label).toBeLessThan(18_000);
          before = r.messages[0]!.id;
        }
      }
    }
  });

  it('lacuna sem posição dos invólucros (só as linhas perto da tela dão posição, ou o DOM sem invólucros): degrada sem página errada', async () => {
    for (const variant of [{ offsetsMountedOnly: true }, { wrappers: false }]) {
      const chat = fakeChat({ n: 1000, loaded: 100, window: 100, batch: 90, loadJump: 3000, ...variant });
      let parked: Parked | null = null;
      const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
      const clock = fakePace(5);
      const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
      let before = first.messages[0]!.id;
      for (let p = 0; p < 6; p++) {
        const t = clock.elapsed();
        const r = await collectMessages(chat.view, clock.pace, { limit: 25, before, allowUnread: false, parking });
        expect(clock.elapsed() - t).toBeLessThan(26_000);
        if ('ok' in r) break; // MESSAGE_NOT_FOUND: a before saiu do DOM; nunca uma página errada
        const from = Number(before.slice(1));
        // Contígua e logo antes da before, mesmo curta.
        expect(r.messages.map((m) => m.id)).toEqual(ids(from - r.messages.length, from));
        if (r.messages.length === 0) break;
        before = r.messages[0]!.id;
      }
    }
  });

  it('invólucro da lacuna que não é desenhado depois da descida (posições que não batem): desiste nesta leitura e volta', async () => {
    const chat = fakeChat({ n: 1000, loaded: 100, window: 100, batch: 90, loadJump: 3000 });
    let parked: Parked | null = null;
    const parking = { get: () => parked, set: (p: Parked | null) => { parked = p; } };
    const clock = fakePace(3);
    const first = ok(await collectMessages(chat.view, clock.pace, { limit: 25, allowUnread: false, parking }));
    // Daqui em diante, os invólucros dão posições muito acima da real (a descida não chega neles).
    const view: MessagesView = { ...chat.view, offsetOf(id) { const r = chat.view.read().find((x) => x.id === id); const off = chat.view.offsetOf(id); return off === null ? null : r && !r.mounted ? Math.max(0, off - 2000) : off; } };
    let before = first.messages[0]!.id;
    for (let p = 0; p < 4; p++) {
      const t = clock.elapsed();
      const r = await collectMessages(view, clock.pace, { limit: 25, before, allowUnread: false, parking });
      expect(clock.elapsed() - t).toBeLessThan(26_000);
      if ('ok' in r) break;
      const from = Number(before.slice(1));
      expect(r.messages.map((m) => m.id)).toEqual(ids(from - r.messages.length, from));
      if (r.messages.length === 0) break;
      before = r.messages[0]!.id;
    }
  });

  it('a rolagem volta ao lugar mesmo se a leitura falhar', async () => {
    const chat = fakeChat({ n: 300, loaded: 300 });
    const startFromBottom = chat.fromBottom();
    let calls = 0;
    const view: MessagesView = { ...chat.view, read: () => { if (++calls > 6) throw new Error('x'); return chat.view.read(); } };
    await expect(collectMessages(view, fakePace().pace, { limit: 200, allowUnread: false })).rejects.toThrow('x');
    expect(chat.fromBottom()).toBe(startFromBottom);
  });
});

describe('collectMessages: paginação com before (aproximação rápida)', () => {
  /** Lê `count` páginas seguidas de 30, cada uma com before = a mais antiga da anterior, como o Claude faz. */
  async function pages(o: FakeOpts, count: number, seed: number) {
    const chat = fakeChat(o);
    const out: { r: CollectedMessages; elapsed: number; steps: number; fast: number; tops: number[]; startTop: number }[] = [];
    let before: string | undefined;
    for (let p = 0; p < count; p++) {
      const fp = fakePace(seed);
      const from = chat.tops.length;
      const startTop = chat.getTop();
      const r = ok(await collectMessages(chat.view, fp.pace, { limit: 30, before, allowUnread: false, debug: true }));
      out.push({
        r, elapsed: fp.elapsed(), steps: r.trace!.filter((t) => !t.fast).length, fast: r.trace!.filter((t) => t.fast).length,
        tops: chat.tops.slice(from), startTop,
      });
      before = r.messages[0]!.id;
    }
    return { chat, out };
  }

  it('a página 3 não custa mais passos de leitura que a primeira, e as páginas emendam sem lacuna', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { out } = await pages({ n: 2000, loaded: 2000 }, 5, seed);
      expect(out.map((p) => p.r.messages.map((m) => m.id))).toEqual([ids(1970, 2000), ids(1940, 1970), ids(1910, 1940), ids(1880, 1910), ids(1850, 1880)]);
      out.slice(1).forEach((p, k) => {
        // Passos de leitura (com as pausas de pessoa): nunca mais que na primeira página.
        expect(p.steps, 'seed ' + seed).toBeLessThanOrEqual(out[0]!.steps);
        // Os puxões rápidos (até 0,3 s cada) crescem com a distância, ~1 a cada 2 telas: (k + 1) × 30 linhas de 60 px.
        const screens = ((k + 1) * 30 * H) / 600;
        expect(p.fast).toBeGreaterThan(0);
        expect(p.fast).toBeLessThanOrEqual(Math.ceil(screens / HISTORY_PACE.fastScreens[0]) + 1);
        expect(p.elapsed).toBeLessThan(10_000);
      });
    }
  });

  it('bem mais rápida que subir passo a passo desde o fim', async () => {
    // Sem a aproximação (como antes), a 4ª página já passa perto do orçamento de 18 s: compara a 3ª.
    const fast = await pages({ n: 2000, loaded: 2000 }, 3, 3);
    const slow = await pages({ n: 2000, loaded: 2000, offsets: 'none' }, 3, 3);
    expect(slow.out[2]!.r.messages).toEqual(fast.out[2]!.r.messages);
    expect(slow.out[2]!.steps).toBeGreaterThan(fast.out[2]!.steps + 5);
    expect(slow.out[2]!.elapsed).toBeGreaterThan(2 * fast.out[2]!.elapsed);
  });

  it('cada puxão rápido sobe no máximo 2,6 telas, sempre para cima, e a rolagem volta para o fim', async () => {
    const { chat, out } = await pages({ n: 2000, loaded: 2000 }, 4, 9);
    const p = out[3]!;
    const moves = p.tops.slice(0, -1);
    let prev = p.startTop;
    for (const t of moves) {
      expect(t).toBeLessThan(prev);
      expect(prev - t).toBeLessThanOrEqual(Math.ceil(chat.height * HISTORY_PACE.fastScreens[1]));
      prev = t;
    }
    expect(chat.fromBottom()).toBe(chat.height);
  });

  it('sem allowUnread, nunca põe a rolagem abaixo de onde ela começou (tela longe do fim)', async () => {
    for (const offsets of [0, -3000, 2500]) {
      const startTop = 1500 * H;
      const chat = fakeChat({ n: 2000, loaded: 2000, top: startTop, offsets });
      // Passando da before (-3000), as linhas lidas no caminho valem: no orçamento padrão.
      const r = ok(await collectMessages(chat.view, fakePace(4).pace, { limit: 30, before: 'm1200', allowUnread: false }));
      expect(r.messages.map((m) => m.id), 'offsets ' + offsets).toEqual(ids(1170, 1200));
      expect(r.notAtBottom).toBe(true);
      expect(Math.max(...chat.tops)).toBeLessThanOrEqual(startTop);
      expect(chat.getTop()).toBe(startTop);
    }
  });

  it('posição errada que faz passar da before: as linhas lidas no caminho valem (sem subir passo a passo) e a rolagem volta ao fim', async () => {
    const chat = fakeChat({ n: 2000, loaded: 2000, offsets: -4000 });
    const startTop = chat.getTop();
    const r = ok(await collectMessages(chat.view, fakePace(2).pace, { limit: 30, before: 'm1700', allowUnread: false, debug: true }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(1670, 1700));
    expect(Math.max(...chat.tops)).toBeLessThanOrEqual(startTop);
    // Passou dela (a tela ficou toda acima da linha dela), mas a página já estava lida, contígua, no caminho.
    expect(Math.min(...chat.tops) + chat.height).toBeLessThan(1700 * H);
    expect(r.trace!.filter((t) => !t.fast)).toHaveLength(1);
    expect(chat.getTop()).toBe(startTop);
  });

  it('passou da before depois de os puxões chegarem ao topo e carregarem antigas por cima: volta pela posição de uma linha lida, não pelo scrollTop', async () => {
    for (const margin of [1, 0]) {
      for (const seed of [1, 2, 3]) {
        // 200 carregadas (12000 px); a posição errada leva os puxões ao topo, onde chegam mais 100 por cima (a rolagem desce 6000 px).
        const chat = fakeChat({ n: 2000, loaded: 200, batch: 100, offsets: -12000, margin });
        const startTop = chat.getTop();
        const r = ok(await collectMessages(chat.view, fakePace(seed).pace, { limit: 30, before: 'm1960', allowUnread: false, debug: true }));
        expect(r.messages.map((m) => m.id), 'margin ' + margin + ' seed ' + seed).toEqual(ids(1930, 1960));
        expect(r.stop).toBe('limit');
        // Nunca abaixo do começo (no conteúdo: as 100 antigas entraram por cima), e no fim volta ao fim.
        expect(Math.max(...chat.tops)).toBeLessThanOrEqual(startTop + 100 * H);
        expect(chat.fromBottom()).toBe(chat.height);
      }
    }
  });

  it('puxões que passam da before com a janela desenhada menor que um puxão: descarta as ilhas lidas, sem buracos na página', async () => {
    for (const seed of [1, 2, 3, 4]) {
      // Só a tela visível fica desenhada: cada puxão (1,8–2,6 telas) deixa uma ilha solta de linhas lidas.
      const chat = fakeChat({ n: 2000, loaded: 2000, offsets: -4000, margin: 0 });
      const startTop = chat.getTop();
      const r = ok(await collectMessages(chat.view, fakePace(seed).pace, { limit: 30, before: 'm1850', allowUnread: false, debug: true }));
      expect(r.messages.map((m) => m.id), 'seed ' + seed).toEqual(ids(1820, 1850));
      expect(r.stop).toBe('limit');
      expect(r.trace!.some((t) => t.fast)).toBe(true);
      expect(Math.max(...chat.tops)).toBeLessThanOrEqual(startTop);
    }
  });

  it('ilhas soltas (o DOM sem os invólucros do meio): a página nunca atravessa um buraco entre ilhas', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const chat = fakeChat({ n: 2000, loaded: 2000, offsets: -1500, margin: 0, wrappers: false });
      const r = ok(await collectMessages(chat.view, fakePace(seed).pace, { limit: 30, before: 'm1950', allowUnread: false, debug: true }));
      expect(r.messages.map((m) => m.id), 'seed ' + seed).toEqual(ids(1920, 1950));
      expect(r.trace!.some((t) => t.fast)).toBe(true);
    }
  });

  it('posição que deixa a before ainda acima da tela: continua subindo passo a passo', async () => {
    const chat = fakeChat({ n: 2000, loaded: 2000, offsets: 3000 });
    const r = ok(await collectMessages(chat.view, fakePace(2).pace, { limit: 30, before: 'm1700', allowUnread: false }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(1670, 1700));
  });

  it('before fora do DOM (não carregada): sobe como antes, carregando as antigas pelo topo', async () => {
    const chat = fakeChat({ n: 300, loaded: 40, batch: 30, height: 900 });
    // m200 ainda não está carregada: sem posição, sem puxões rápidos até ela aparecer.
    const r = ok(await collectMessages(chat.view, fakePace().pace, { limit: 20, before: 'm200', allowUnread: false, debug: true }));
    expect(r.messages.map((m) => m.id)).toEqual(ids(180, 200));
    expect(r.trace!.filter((t) => t.fast)).toEqual([]);
  });

  it('before abaixo da tela sem allowUnread continua recusada, sem rolar', async () => {
    const chat = fakeChat({ n: 2000, loaded: 2000, top: 500 * H });
    const r = await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm1900', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: expect.stringContaining('abaixo da tela') } });
    expect(chat.tops).toEqual([]);
  });

  it('aba escondida: nenhum puxão, só o que está montado', async () => {
    const chat = fakeChat({ n: 2000, loaded: 2000, hidden: true });
    const r = await collectMessages(chat.view, fakePace().pace, { limit: 10, before: 'm1000', allowUnread: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: expect.stringContaining('segundo plano') } });
    expect(chat.tops).toEqual([]);
  });

  it('orçamento: os puxões param no tempo máximo e a rolagem volta', async () => {
    const chat = fakeChat({ n: 20000, loaded: 20000 });
    const fp = fakePace(5);
    const r = await collectMessages(chat.view, fp.pace, { limit: 30, before: 'm100', allowUnread: false, budgetMs: 2000 });
    expect(r).toMatchObject({ ok: false, error: { code: 'MESSAGE_NOT_FOUND', message: expect.stringContaining('tempo máximo') } });
    expect(fp.elapsed()).toBeLessThanOrEqual(2000 + HISTORY_PACE.fastPauseMs[1] + 1300 + RESTORE_WORST_MS + HISTORY_PACE.fastPauseMs[1]);
    expect(chat.fromBottom()).toBe(chat.height);
    // ~4 s de conta com a máquina livre (20 mil mensagens): o prazo padrão, de 5 s, estourava com ela carregada.
  }, 60_000);
});

describe('answerReadMessages (fixture)', () => {
  it('lê o grupo aberto: título, mensagens e não lidas abaixo', async () => {
    document.body.innerHTML = GROUP_APP_HTML;
    const r = await answerReadMessages(document, {}, fakePace().pace);
    expect(r).toMatchObject({ chat: GROUP_TITLE, stop: 'top', unreadBelow: 3 });
    expect('messages' in r && r.messages).toHaveLength(14);
    const two = await answerReadMessages(document, { limit: 2 }, fakePace().pace);
    expect(two).toMatchObject({ stop: 'limit' });
    expect('messages' in two && two.messages.map((m) => m.unsupported)).toEqual([undefined, true]);
  });

  it('erros: parâmetros inválidos e nenhuma conversa aberta', async () => {
    document.body.innerHTML = GROUP_APP_HTML;
    expect(await answerReadMessages(document, { limit: 0 }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await answerReadMessages(document, { before: '' }, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    document.querySelector('#main')!.remove();
    expect(await answerReadMessages(document, {}, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_OPEN' } });
  });

  it('uma operação por aba: read_messages no meio de um list_chats devolve BUSY', async () => {
    document.body.innerHTML = WHATSAPP_APP_HTML;
    const pane = document.querySelector('#pane-side')!;
    Object.defineProperty(pane, 'clientHeight', { value: 300 });
    Object.defineProperty(pane, 'scrollHeight', { value: 10000 });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const slow: Pace = { ...fakePace().pace, sleep: () => gate };
    const list = answerListChats(document, {}, slow);
    expect(await answerReadMessages(document, {}, fakePace().pace)).toMatchObject({ ok: false, error: { code: 'BUSY' } });
    release();
    await list;
    expect(await answerReadMessages(document, {}, fakePace().pace)).toMatchObject({ chat: 'Ana Exemplo' });
  });

  it('domMessagesView: rola a área de mensagens e avisa com um evento scroll', () => {
    document.body.innerHTML = GROUP_APP_HTML;
    const scroller = document.querySelector('[data-testid="conversation-panel-messages"]')!;
    let events = 0;
    scroller.addEventListener('scroll', () => events++);
    const view = domMessagesView(document)!;
    view.setTop(120);
    expect(scroller.scrollTop).toBe(120);
    expect(events).toBe(1);
    expect(view.olderHistoryButton()).toBe(true);
    expect(view.unreadBelow()).toBe(3);
  });

  it('domMessagesView.offsetOf: topo da linha (também de um invólucro) no conteúdo rolável; null sem caixa ou fora do DOM', () => {
    document.body.innerHTML = GROUP_APP_HTML;
    const scroller = document.querySelector<HTMLElement>('[data-testid="conversation-panel-messages"]')!;
    const view = domMessagesView(document)!;
    // jsdom não faz layout: sem caixa, a posição não serve.
    expect(view.offsetOf(G.virtual)).toBeNull();
    expect(view.offsetOf('nao-existe')).toBeNull();
    const row = document.querySelector('[data-id="' + G.virtual + '"]')!.closest('[role="row"]')!;
    const rect = (top: number, height: number) => () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    row.getBoundingClientRect = rect(-250, 60);
    scroller.getBoundingClientRect = rect(100, 600);
    scroller.scrollTop = 1000;
    expect(view.offsetOf(G.virtual)).toBe(650);
  });
});
