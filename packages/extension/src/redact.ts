// Redação da sonda do DOM. DOM puro (sem chrome.*). Regra de ouro: nenhum texto, nome, número ou
// valor pessoal sai daqui em claro; só "formas" (letras -> a, dígitos -> 9) ou rótulos estruturais.
import { KNOWN_UI_LABELS, PERSONAL_ZONE_SELECTOR } from './selectors';

/** Tamanho máximo (em caracteres) de uma máscara antes do sufixo "…(+N)". */
export const MAX_MASK_LENGTH = 40;

/** Atributos devolvidos em claro (estruturais). */
export const VERBATIM_ATTRS: ReadonlySet<string> = new Set([
  'role', 'tabindex', 'contenteditable', 'dir', 'type', 'data-tab', 'data-icon', 'data-testid',
  'aria-selected', 'aria-expanded', 'aria-hidden', 'aria-checked', 'aria-disabled', 'aria-multiselectable',
  'aria-haspopup', 'aria-live', 'aria-rowcount', 'aria-colcount', 'aria-rowindex', 'aria-colindex',
  'aria-level', 'aria-setsize', 'aria-posinset', 'spellcheck', 'draggable',
]);

/** Atributos que carregam rótulos: em claro só fora das zonas pessoais. */
export const LABEL_ATTRS: ReadonlySet<string> = new Set([
  'aria-label', 'title', 'placeholder', 'aria-placeholder', 'aria-description', 'alt',
]);

/** Atributos que nunca saem (urls de mídia, que podem ter ids pessoais). */
const DROPPED_ATTRS: ReadonlySet<string> = new Set(['src', 'srcset', 'poster']);

const SAFE_ATTR_NAME = /^[a-z_][a-z0-9_:.-]{0,59}$/i;
const NUMERIC_ONLY = /^-?\d+$/;
const WA_HREF = /^https:\/\/web\.whatsapp\.com(?=[/?#]|$)/i;

/**
 * Máscara de forma: toda letra vira "a", todo dígito vira "9", o resto fica.
 * Marcas combinantes (acentos soltos) somem, espaços em sequência viram um só e as pontas são aparadas.
 * Passa de 40 caracteres: corta e acrescenta "…(+N)" com o que sobrou.
 */
export function maskShape(input: string, max: number = MAX_MASK_LENGTH): string {
  const out: string[] = [];
  for (const ch of input.normalize('NFC').replace(/\s+/gu, ' ').trim()) {
    if (/\p{M}/u.test(ch)) continue;
    if (/\p{L}/u.test(ch)) out.push('a');
    else if (/\p{N}/u.test(ch)) out.push('9');
    else out.push(ch);
  }
  if (out.length <= max) return out.join('');
  return out.slice(0, max).join('') + '…(+' + (out.length - max) + ')';
}

/** Valor com 4 ou mais dígitos (somados, em qualquer lugar) ou com "@": pode ser telefone, hora, e-mail. */
export function looksSensitive(value: string): boolean {
  if (value.includes('@')) return true;
  let digits = 0;
  for (const ch of value) {
    if (/\p{Nd}/u.test(ch) && ++digits >= 4) return true;
  }
  return false;
}

/** O elemento é (ou está dentro de) uma zona pessoal? */
export function isInPersonalZone(el: Element): boolean {
  return el.closest(PERSONAL_ZONE_SELECTOR) !== null;
}

/** Valor "estrutural" em claro só se for só número ou não parecer dado pessoal. */
function structuralValue(value: string): string {
  return NUMERIC_ONLY.test(value) || !looksSensitive(value) ? value : maskShape(value);
}

function labelValue(value: string, inZone: boolean): string {
  // Rótulo fixo da interface (ex.: "Conversa fixada", "Entregue"): em claro mesmo em zona pessoal.
  const known = value.normalize('NFC').replace(/\p{Cf}/gu, '').trim();
  if (KNOWN_UI_LABELS.has(known)) return known;
  return inZone || looksSensitive(value) ? maskShape(value) : value;
}

function hrefValue(value: string): string {
  const m = WA_HREF.exec(value);
  return m ? 'https://web.whatsapp.com' : maskShape(value);
}

export interface RedactedAttrs {
  role?: string;
  id?: string;
  attrs?: Record<string, string>;
}

/** Ids estruturais do WhatsApp Web que a sonda estrita (todo elemento como zona pessoal) ainda mostra em claro. */
export const STRUCTURAL_IDS: ReadonlySet<string> = new Set(['app', 'side', 'pane-side', 'main']);

export interface RedactOptions {
  /**
   * Sonda estrita (sessão 1.6, search_probe): todo elemento conta como zona pessoal, dentro ou fora de PERSONAL_ZONE_SELECTOR. Rótulos
   * só saem em claro se forem exatamente um rótulo fixo da interface (KNOWN_UI_LABELS); ids, só os de STRUCTURAL_IDS.
   */
  strict?: boolean;
}

/** Atributos do elemento já redigidos. "class" fica de fora (a sonda trata separado). */
export function redactAttributes(el: Element, opts: RedactOptions = {}): RedactedAttrs {
  const strict = opts.strict === true;
  const inZone = strict || isInPersonalZone(el);
  const result: RedactedAttrs = {};
  const attrs: Record<string, string> = {};
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase();
    const value = attr.value;
    if (name === 'class' || DROPPED_ATTRS.has(name) || !SAFE_ATTR_NAME.test(name)) continue;
    if (name === 'id') {
      result.id = strict && STRUCTURAL_IDS.has(value) ? value : labelValue(value, inZone);
    } else if (name === 'role') {
      result.role = structuralValue(value);
    } else if (VERBATIM_ATTRS.has(name)) {
      attrs[name] = structuralValue(value);
    } else if (LABEL_ATTRS.has(name)) {
      attrs[name] = labelValue(value, inZone);
    } else if (name === 'href') {
      attrs[name] = hrefValue(value);
    } else {
      // data-id, data-pre-plain-text, value, style e qualquer outro: só o nome, valor em forma.
      attrs[name] = maskShape(value);
    }
  }
  if (Object.keys(attrs).length > 0) result.attrs = attrs;
  return result;
}

/**
 * Texto direto do elemento (só nós de texto filhos, nunca o textContent da subárvore), em forma.
 * Nunca lê .value de input/textarea.
 */
export function redactText(el: Element): string | undefined {
  let raw = '';
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3) raw += child.nodeValue ?? '';
  }
  const masked = maskShape(raw);
  return masked === '' ? undefined : masked;
}
