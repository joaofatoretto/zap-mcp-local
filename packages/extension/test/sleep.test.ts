import { describe, expect, it } from 'vitest';
import { realPace, unchainedSleep } from '../src/chatlist';
import type { TimerEnv } from '../src/chatlist';

describe('unchainedSleep (aba escondida: não encadear timers)', () => {
  it('espera pelo menos ms (MessageChannel de verdade do Node)', async () => {
    const t0 = performance.now();
    await unchainedSleep(40);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(39);
    const t1 = performance.now();
    await realPace.sleep(20);
    expect(performance.now() - t1).toBeGreaterThanOrEqual(19);
  });

  it('passa por uma mensagem de MessageChannel antes de agendar o setTimeout', async () => {
    const log: string[] = [];
    class FakeChannel {
      port1 = {
        onmessage: null as null | (() => void),
        close: () => log.push('close'),
      };
      port2 = {
        postMessage: () => {
          log.push('post');
          // A mensagem chega numa tarefa nova (aqui, depois da volta atual).
          setTimeout(() => { log.push('message'); this.port1.onmessage?.(); }, 0);
        },
      };
    }
    const env: TimerEnv = {
      MessageChannel: FakeChannel as unknown as typeof MessageChannel,
      setTimeout: (fn, ms) => { log.push('setTimeout ' + ms); return setTimeout(fn, 0); },
    };
    const done = unchainedSleep(250, env);
    expect(log).toEqual(['post']); // nenhum timer agendado direto
    await done;
    expect(log).toEqual(['post', 'message', 'close', 'setTimeout 250']);
  });

  it('sem MessageChannel: cai no setTimeout simples', async () => {
    const log: string[] = [];
    const env: TimerEnv = { setTimeout: (fn, ms) => { log.push('setTimeout ' + ms); return setTimeout(fn, 0); } };
    const done = unchainedSleep(80, env);
    expect(log).toEqual(['setTimeout 80']);
    await done;
  });
});
