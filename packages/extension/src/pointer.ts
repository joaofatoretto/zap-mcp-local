// Eventos de ponteiro e de mouse como os que o Chrome gera para um mouse de verdade: a mesma ordem e os mesmos campos (view,
// coordenadas de tela coerentes com a janela, button -1 nos eventos de passagem e de movimento, buttons e pressure de acordo com
// o botão apertado, click/auxclick/contextmenu como PointerEvent, sourceCapabilities de um mouse). O único lugar da extensão
// que cria eventos de ponteiro ou de mouse.
// O que continua diferente de um mouse de verdade e não tem como mudar de dentro de uma extensão: isTrusted é false, e o
// navegador não faz o que um mouse real faria por conta própria (mover o foco no mousedown, selecionar texto). Ver
// docs/arquitetura.md, "Eventos".
import { between } from './chatlist';
import type { Pace } from './chatlist';

export interface Point {
  x: number;
  y: number;
}

type Win = Window & {
  PointerEvent?: typeof PointerEvent;
  MouseEvent?: typeof MouseEvent;
  InputDeviceCapabilities?: new (init: { firesTouchEvents: boolean }) => unknown;
};

/** Um ponto perto do meio do elemento (35–65% da largura, 40–60% da altura), em coordenadas da janela. */
export function pickPoint(el: Element, pace: Pace): Point {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width * (0.35 + pace.random() * 0.3)), y: Math.round(r.top + r.height * (0.4 + pace.random() * 0.2)) };
}

/**
 * Coordenadas de tela de um ponto da página: a posição da janela mais as bordas e a barra do navegador (a diferença entre o
 * tamanho de fora e o de dentro), como num evento de verdade. Sem as medidas (ou num ambiente sem janela), a própria coordenada.
 */
export function screenPoint(win: Window | null, p: Point): { screenX: number; screenY: number } {
  if (!win) return { screenX: p.x, screenY: p.y };
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const side = Math.max(0, Math.round((num(win.outerWidth) - num(win.innerWidth)) / 2));
  const top = Math.max(0, Math.round(num(win.outerHeight) - num(win.innerHeight) - side));
  return { screenX: Math.round(num(win.screenX) + side + p.x), screenY: Math.round(num(win.screenY) + top + p.y) };
}

/** Despacha eventos de um ponteiro de mouse sobre um elemento, lembrando o último ponto (para movementX/Y). */
export class MousePointer {
  private readonly win: Win | null;
  private last: Point | null = null;
  private readonly caps: unknown;

  constructor(private readonly el: Element) {
    this.win = (el.ownerDocument.defaultView as Win | null) ?? null;
    const Caps = this.win?.InputDeviceCapabilities;
    this.caps = Caps ? new Caps({ firesTouchEvents: false }) : undefined;
  }

  private mouseInit(p: Point, button: number, buttons: number, detail: number, bubbles: boolean): MouseEventInit {
    const move = this.last ? { movementX: p.x - this.last.x, movementY: p.y - this.last.y } : { movementX: 0, movementY: 0 };
    return {
      bubbles, cancelable: true, composed: true,
      view: this.win, detail,
      clientX: p.x, clientY: p.y, ...screenPoint(this.win, p),
      button, buttons, relatedTarget: null,
      ctrlKey: false, shiftKey: false, altKey: false, metaKey: false,
      ...move,
      ...(this.caps !== undefined ? { sourceCapabilities: this.caps } : {}),
    } as MouseEventInit;
  }

  /**
   * Cria o evento com view; se o ambiente recusar a janela como view (o jsdom dos testes recusa a do content script), cria sem
   * ela. No Chrome a view é aceita.
   */
  private make<E extends Event>(Ctor: new (type: string, init: MouseEventInit) => E, type: string, init: MouseEventInit): E {
    try {
      return new Ctor(type, init);
    } catch {
      const { view: _view, ...rest } = init;
      return new Ctor(type, rest);
    }
  }

  private dispatchMouse(type: string, init: MouseEventInit): void {
    const M = this.win?.MouseEvent ?? MouseEvent;
    this.el.dispatchEvent(this.make(M, type, init));
  }

  private dispatchPointer(type: string, init: MouseEventInit, pressure: number): void {
    const P = this.win?.PointerEvent;
    const full = { ...init, pointerId: 1, width: 1, height: 1, pressure, tangentialPressure: 0, tiltX: 0, tiltY: 0, twist: 0, pointerType: 'mouse', isPrimary: true };
    // Sem PointerEvent (ambientes antigos de teste), um MouseEvent com o mesmo nome.
    this.el.dispatchEvent(P ? this.make(P, type, full) : this.make(this.win?.MouseEvent ?? MouseEvent, type, full));
  }

  /** O ponteiro entra no elemento: pointerover, pointerenter, mouseover, mouseenter (os *enter não borbulham). */
  enter(p: Point): void {
    this.dispatchPointer('pointerover', this.mouseInit(p, -1, 0, 0, true), 0);
    this.dispatchPointer('pointerenter', this.mouseInit(p, -1, 0, 0, false), 0);
    this.dispatchMouse('mouseover', this.mouseInit(p, 0, 0, 0, true));
    this.dispatchMouse('mouseenter', this.mouseInit(p, 0, 0, 0, false));
  }

  /** Um passo do movimento: pointermove e mousemove no ponto. */
  move(p: Point, buttons = 0): void {
    this.dispatchPointer('pointermove', this.mouseInit(p, -1, buttons, 0, true), buttons ? 0.5 : 0);
    this.dispatchMouse('mousemove', this.mouseInit(p, 0, buttons, 0, true));
    this.last = p;
  }

  /** O ponteiro sai do elemento: pointerout, pointerleave, mouseout, mouseleave. Nenhum botão. */
  leave(p: Point): void {
    this.dispatchPointer('pointerout', this.mouseInit(p, -1, 0, 0, true), 0);
    this.dispatchPointer('pointerleave', this.mouseInit(p, -1, 0, 0, false), 0);
    this.dispatchMouse('mouseout', this.mouseInit(p, 0, 0, 0, true));
    this.dispatchMouse('mouseleave', this.mouseInit(p, 0, 0, 0, false));
  }

  /** Aperta o botão (0 = esquerdo, 2 = direito): pointerdown e mousedown. */
  down(p: Point, button: 0 | 2): void {
    const buttons = button === 0 ? 1 : 2;
    this.dispatchPointer('pointerdown', this.mouseInit(p, button, buttons, 0, true), 0.5);
    this.dispatchMouse('mousedown', this.mouseInit(p, button, buttons, 1, true));
  }

  /**
   * Solta o botão: pointerup e mouseup; depois click (esquerdo) ou auxclick e contextmenu (direito), estes como PointerEvent,
   * como no Chrome.
   */
  up(p: Point, button: 0 | 2): void {
    this.dispatchPointer('pointerup', this.mouseInit(p, button, 0, 0, true), 0);
    this.dispatchMouse('mouseup', this.mouseInit(p, button, 0, 1, true));
    if (button === 0) {
      this.dispatchPointer('click', this.mouseInit(p, 0, 0, 1, true), 0);
    } else {
      this.dispatchPointer('auxclick', this.mouseInit(p, 2, 0, 1, true), 0);
      this.dispatchPointer('contextmenu', this.mouseInit(p, 2, 0, 1, true), 0);
    }
  }
}

/** Faixas de tempo (ms) do ponteiro. */
export const POINTER_PACE = {
  /** Passos do movimento até o ponto do clique (um quadro de tela, mais ou menos). */
  stepMs: [8, 18],
  /** Quantos passos de movimento antes de apertar. */
  steps: [2, 4],
} as const;

/**
 * Entra no elemento por um ponto perto da borda e anda alguns passos até o ponto do clique, com o intervalo de um quadro entre
 * eles. Devolve o ponteiro (para apertar) e o ponto final.
 */
export async function approach(el: Element, pace: Pace): Promise<{ pointer: MousePointer; at: Point }> {
  const pointer = new MousePointer(el);
  const target = pickPoint(el, pace);
  const r = el.getBoundingClientRect();
  // Entrada: um ponto na mesma altura, mais perto da borda esquerda (dentro do elemento).
  const start: Point = { x: Math.round(r.left + Math.min(r.width * 0.15, Math.max(0, target.x - r.left))), y: target.y + Math.round((pace.random() - 0.5) * Math.min(6, r.height / 4)) };
  pointer.enter(start);
  pointer.move(start);
  const steps = between(pace, POINTER_PACE.steps);
  for (let i = 1; i <= steps; i++) {
    await pace.sleep(between(pace, POINTER_PACE.stepMs));
    const t = i / steps;
    pointer.move({ x: Math.round(start.x + (target.x - start.x) * t), y: Math.round(start.y + (target.y - start.y) * t) });
  }
  return { pointer, at: target };

/** Faixas de tempo do clique (ms): parar o olho na linha antes de clicar, e o tempo entre apertar e soltar o botão. */
export const CLICK_PACE = {
  hoverMs: [180, 520],
  pressMs: [60, 140],
  /** Depois de rolar para pôr a linha na tela. */
  settleMs: [250, 600],
} as const;

/**
 * Clique de mouse de pessoa, num ponto perto do meio do elemento: o ponteiro entra, anda alguns passos até o ponto, aperta e
 * solta (a sequência e os campos de um clique de verdade no Chrome). Mora aqui (e não no openchat.ts) para a pesquisa (search.ts)
 * poder clicar na caixa sem importar o openchat.ts, que usa a pesquisa (sessão 1.6).
 */
export async function humanClick(el: Element, pace: Pace): Promise<void> {
  const { pointer, at } = await approach(el, pace);
  pointer.down(at, 0);
  await pace.sleep(between(pace, CLICK_PACE.pressMs));
  pointer.up(at, 0);
}
}
