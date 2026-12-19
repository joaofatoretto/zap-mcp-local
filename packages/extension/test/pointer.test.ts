// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { Pace } from '../src/chatlist';
import { MousePointer, approach, screenPoint } from '../src/pointer';

function fakePace(): Pace {
  let t = 0;
  let seed = 7;
  return {
    now: () => t,
    sleep: async (ms: number) => { t += ms; },
    random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; },
  } as Pace;
}

interface Rec { type: string; ctor: string; button: number; buttons: number; pressure?: number; pointerType?: string; detail: number; bubbles: boolean; x: number; y: number }

const TYPES = ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove', 'pointerdown', 'mousedown',
  'pointerup', 'mouseup', 'click', 'auxclick', 'contextmenu', 'pointerout', 'pointerleave', 'mouseout', 'mouseleave'];

let el: HTMLElement;
let recs: Rec[];

beforeEach(() => {
  document.body.innerHTML = '<div id="t" style="width:100px;height:40px"></div>';
  el = document.getElementById('t')!;
  el.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 40, right: 110, bottom: 60, x: 10, y: 20, toJSON: () => ({}) });
  recs = [];
  for (const type of TYPES) {
    el.addEventListener(type, (e) => {
      const m = e as MouseEvent & Partial<PointerEvent>;
      recs.push({
        type, ctor: e.constructor.name, button: m.button, buttons: m.buttons, detail: m.detail, bubbles: e.bubbles,
        x: m.clientX, y: m.clientY,
        ...(typeof m.pressure === 'number' ? { pressure: m.pressure } : {}),
        ...(typeof m.pointerType === 'string' ? { pointerType: m.pointerType } : {}),
      });
    });
  }
});

describe('pointer: eventos como os de um mouse de verdade no Chrome', () => {
  it('clique esquerdo: entra, anda, aperta e solta; click é PointerEvent; buttons, pressure e button coerentes', async () => {
    const pace = fakePace();
    const { pointer, at } = await approach(el, pace);
    pointer.down(at, 0);
    pointer.up(at, 0);
    const types = recs.map((r) => r.type);
    expect(types.slice(0, 4)).toEqual(['pointerover', 'pointerenter', 'mouseover', 'mouseenter']);
    expect(types.slice(-5)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
    const byType = (t: string) => recs.filter((r) => r.type === t);
    // Eventos de ponteiro são PointerEvent de mouse; o click também (como no Chrome).
    for (const r of recs.filter((x) => x.type.startsWith('pointer') || x.type === 'click')) {
      expect(r.ctor, r.type).toBe('PointerEvent');
      expect(r.pointerType).toBe('mouse');
    }
    for (const r of recs.filter((x) => x.type.startsWith('mouse'))) expect(r.ctor, r.type).toBe('MouseEvent');
    // Passagem e movimento: button -1 nos de ponteiro, 0 nos de mouse; nenhum botão apertado.
    for (const r of [...byType('pointerover'), ...byType('pointerenter'), ...byType('pointermove')]) expect(r).toMatchObject({ button: -1, buttons: 0, pressure: 0 });
    for (const r of byType('mousemove')) expect(r).toMatchObject({ button: 0, buttons: 0 });
    expect(byType('pointerdown')[0]).toMatchObject({ button: 0, buttons: 1, pressure: 0.5 });
    expect(byType('mousedown')[0]).toMatchObject({ button: 0, buttons: 1, detail: 1 });
    expect(byType('pointerup')[0]).toMatchObject({ button: 0, buttons: 0, pressure: 0 });
    expect(byType('mouseup')[0]).toMatchObject({ button: 0, buttons: 0, detail: 1 });
    expect(byType('click')[0]).toMatchObject({ button: 0, buttons: 0, detail: 1 });
    // *enter não borbulha; o resto sim.
    for (const r of recs) expect(r.bubbles, r.type).toBe(!r.type.endsWith('enter'));
    // Vários passos de movimento, terminando no ponto do clique, dentro do elemento.
    const moves = byType('pointermove');
    expect(moves.length).toBeGreaterThanOrEqual(3);
    expect(moves.at(-1)).toMatchObject({ x: at.x, y: at.y });
    for (const r of recs) {
      expect(r.x).toBeGreaterThanOrEqual(10);
      expect(r.x).toBeLessThanOrEqual(110);
      expect(r.y).toBeGreaterThanOrEqual(20);
      expect(r.y).toBeLessThanOrEqual(60);
    }
    // O ponto do clique fica perto do meio.
    expect(at.x).toBeGreaterThanOrEqual(45);
    expect(at.x).toBeLessThanOrEqual(75);
  });

  it('o movimento leva tempo: um intervalo de quadro entre os passos', async () => {
    const pace = fakePace();
    await approach(el, pace);
    expect(pace.now()).toBeGreaterThanOrEqual(2 * 8);
    expect(pace.now()).toBeLessThanOrEqual(4 * 18);
  });

  it('clique direito: pointerdown/mousedown com buttons 2, depois pointerup, mouseup, auxclick e contextmenu (PointerEvent)', () => {
    const p = new MousePointer(el);
    p.down({ x: 50, y: 40 }, 2);
    p.up({ x: 50, y: 40 }, 2);
    expect(recs.map((r) => [r.type, r.ctor, r.button, r.buttons])).toEqual([
      ['pointerdown', 'PointerEvent', 2, 2], ['mousedown', 'MouseEvent', 2, 2], ['pointerup', 'PointerEvent', 2, 0],
      ['mouseup', 'MouseEvent', 2, 0], ['auxclick', 'PointerEvent', 2, 0], ['contextmenu', 'PointerEvent', 2, 0],
    ]);
  });

  it('saída: só pointerout, pointerleave, mouseout e mouseleave, sem botão', () => {
    new MousePointer(el).leave({ x: 50, y: 40 });
    expect(recs.map((r) => r.type)).toEqual(['pointerout', 'pointerleave', 'mouseout', 'mouseleave']);
    for (const r of recs) expect(r.buttons).toBe(0);
  });

  it('coordenadas de tela: posição da janela mais bordas e barra do navegador', () => {
    const win = { screenX: 100, screenY: 50, outerWidth: 1216, innerWidth: 1200, outerHeight: 900, innerHeight: 800 } as Window;
    expect(screenPoint(win, { x: 30, y: 40 })).toEqual({ screenX: 100 + 8 + 30, screenY: 50 + 92 + 40 });
    expect(screenPoint(null, { x: 30, y: 40 })).toEqual({ screenX: 30, screenY: 40 });
    // Medidas estranhas (zero ou ausentes) não geram coordenadas negativas nem NaN.
    expect(screenPoint({} as Window, { x: 5, y: 6 })).toEqual({ screenX: 5, screenY: 6 });
  });
});
