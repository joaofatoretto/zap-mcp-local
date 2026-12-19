// Sonda do DOM: devolve a ESTRUTURA da página com todo dado pessoal mascarado (ver redact.ts).
// DOM puro (sem chrome.*), para rodar no content script e nos testes com jsdom.
import { PROBE_DEFAULT_MAX_DEPTH, PROBE_DEFAULT_MAX_NODES, PROBE_MAX_DEPTH, PROBE_MAX_NODES } from '@zap/shared';
import type { DomNode } from '@zap/shared';
import { redactAttributes, redactText } from './redact';

export interface ProbeOptions {
  maxDepth?: number;
  maxNodes?: number;
  collapseRepeats?: boolean;
  /** Teto do JSON em bytes (a bridge recusa mensagens acima de 1 MiB). */
  maxBytes?: number;
  /** Redação estrita: todo elemento conta como zona pessoal (veja RedactOptions.strict). */
  strict?: boolean;
}

export interface ProbeStats {
  /** Elementos que viraram nó (os irmãos resumidos num marcador não contam). */
  nodesVisited: number;
  /** Nós na árvore devolvida, marcadores inclusos. */
  nodesReturned: number;
  truncated: boolean;
}

export interface ProbeOutput {
  tree: DomNode;
  stats: ProbeStats;
}

export const MAX_CLASSES = 6;
export const DEFAULT_MAX_BYTES = 700_000;
const KEEP_FIRST = 2;
const MIN_RUN = 3;
/** Elementos que não aparecem na árvore. */
const SKIP_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'noscript', 'template']);
/** Elementos que aparecem como tag (com atributos redigidos), mas sem filhos nem texto. */
const LEAF_TAGS: ReadonlySet<string> = new Set(['svg', 'canvas', 'video', 'audio', 'iframe', 'object', 'embed']);

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

const clamp = (v: number | undefined, def: number, max: number): number =>
  v === undefined || !Number.isFinite(v) ? def : Math.max(1, Math.min(max, Math.floor(v)));

function keptChildren(el: Element): Element[] {
  return Array.from(el.children).filter((c) => !SKIP_TAGS.has(c.localName));
}

function buildNode(el: Element, strict = false): DomNode {
  const node: DomNode = { tag: el.localName };
  const { id, role, attrs } = redactAttributes(el, { strict });
  if (id !== undefined) node.id = id;
  if (role !== undefined) node.role = role;
  const classes = Array.from(el.classList).slice(0, MAX_CLASSES);
  if (classes.length > 0) node.classes = classes;
  if (attrs) node.attrs = attrs;
  if (!LEAF_TAGS.has(node.tag)) {
    const text = redactText(el);
    if (text !== undefined) node.text = text;
  }
  return node;
}

/** tag + role + classes ordenadas + tags dos filhos diretos. Só serve para comparar irmãos. */
function signature(el: Element): string {
  const classes = Array.from(el.classList).sort().join(' ');
  const kids = keptChildren(el).map((c) => c.localName).join(',');
  return el.localName + '|' + (el.getAttribute('role') ?? '') + '|' + classes + '|' + kids;
}

type Planned = { el: Element } | { repeated: number };

function planChildren(kids: Element[], collapse: boolean): Planned[] {
  if (!collapse) return kids.map((el) => ({ el }));
  const sigs = kids.map(signature);
  const plan: Planned[] = [];
  let i = 0;
  while (i < kids.length) {
    let j = i + 1;
    while (j < kids.length && sigs[j] === sigs[i]) j++;
    const run = j - i;
    if (run >= MIN_RUN) {
      plan.push({ el: kids[i]! }, { el: kids[i + 1]! }, { repeated: run - KEEP_FIRST });
    } else {
      for (let k = i; k < j; k++) plan.push({ el: kids[k]! });
    }
    i = j;
  }
  return plan;
}

export function probeDom(root: Element, options: ProbeOptions = {}): ProbeOutput {
  const maxDepth = clamp(options.maxDepth, PROBE_DEFAULT_MAX_DEPTH, PROBE_MAX_DEPTH);
  const maxNodes = clamp(options.maxNodes, PROBE_DEFAULT_MAX_NODES, PROBE_MAX_NODES);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const collapse = options.collapseRepeats ?? true;
  const strict = options.strict === true;

  const rootNode = buildNode(root, strict);
  const cost = (n: DomNode): number => utf8Length(JSON.stringify(n)) + 17; // + vírgula e "children":[]
  let bytes = cost(rootNode);
  let visited = 1;
  let returned = 1;
  let truncated = false;
  let full = false;

  const queue: { el: Element; node: DomNode; depth: number }[] = [{ el: root, node: rootNode, depth: 0 }];
  for (let q = 0; q < queue.length && !full; q++) {
    const { el, node, depth } = queue[q]!;
    if (LEAF_TAGS.has(node.tag)) continue;
    const kids = keptChildren(el);
    if (kids.length === 0) continue;
    if (depth >= maxDepth) {
      truncated = true;
      continue;
    }
    const children: DomNode[] = [];
    for (const item of planChildren(kids, collapse)) {
      const isElement = 'el' in item;
      const child: DomNode = isElement ? buildNode(item.el, strict) : { tag: '…', repeated: item.repeated };
      const c = cost(child);
      if ((isElement && visited >= maxNodes) || bytes + c > maxBytes) {
        truncated = true;
        full = true;
        break;
      }
      bytes += c;
      returned++;
      children.push(child);
      if (isElement) {
        visited++;
        queue.push({ el: item.el, node: child, depth: depth + 1 });
      }
    }
    if (children.length > 0) node.children = children;
  }
  return { tree: rootNode, stats: { nodesVisited: visited, nodesReturned: returned, truncated } };
}
