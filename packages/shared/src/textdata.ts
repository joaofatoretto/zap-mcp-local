/**
 * Sessão 4.17: os dados de um texto que um golpe costuma trocar ou plantar (chave Pix, telefone, e-mail, link), para o aviso do cartão do
 * painel. O painel os acha no texto do rascunho (findTextData), e o MCP procura cada um nas mensagens recebidas do banco local
 * (dataMatcher). Os dois comparam a mesma chave: só os dígitos, ou o endereço normalizado. Módulo puro; nada daqui vai para logs.
 */

/** cpf_or_phone: 11 dígitos sem formato que valem como os dois. */
export const TEXT_DATA_KINDS = ['pix_code', 'random_key', 'cpf', 'cnpj', 'cpf_or_phone', 'phone', 'email', 'link'] as const;
export type TextDataKind = (typeof TEXT_DATA_KINDS)[number];

export interface TextDatum {
  kind: TextDataKind;
  /** Onde está no texto, como em text.slice(start, end). */
  start: number;
  end: number;
  value: string;
  /** O que se compara: os dígitos (telefone do Brasil sem o 55; de outro país, com o +) ou o endereço sem http(s), www e a barra do fim. */
  key: string;
}

/** Invisíveis de formatação e os seletores que fazem um dígito virar emoji: somem antes de comparar (não escondem uma chave). */
const INVISIBLE_RE = /[\p{Cf}\u{fe0e}\u{fe0f}\u{20e3}]/u;
const INVISIBLE_ALL_RE = new RegExp(INVISIBLE_RE.source, 'gu');
const DASH_RE = /[\u{2010}-\u{2015}\u{2212}]/u;
const DASH_ALL_RE = new RegExp(DASH_RE.source, 'gu');

/** O texto para procurar (sem invisíveis; largura total e traços na forma comum) e, de cada caractere, de onde ele veio no original. */
function fold(s: string): { text: string; from: number[]; to: number[] } {
  let text = '';
  const from: number[] = [];
  const to: number[] = [];
  let i = 0;
  for (const ch of s) {
    let c = ch;
    if (ch > '~') {
      if (INVISIBLE_RE.test(ch)) {
        i += ch.length;
        continue;
      }
      const plain = ch.normalize('NFKC');
      if (plain.length === 1) c = plain;
      if (DASH_RE.test(c)) c = '-';
    }
    for (let k = 0; k < c.length; k++) {
      from.push(i);
      to.push(i + ch.length);
    }
    text += c;
    i += ch.length;
  }
  return { text, from, to };
}

// Achar no texto -------------------------------------------------------------------------------------

/** DDDs do Brasil. */
const DDD = '(?:1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])';
const PHONE_SEP = '[ .\\-]{0,3}';
/** O que as pessoas colam na frente de uma chave ("pix11900001234"). */
const LABEL = '(?<=pix|cpf|cnpj|chave|aleat[oó]ria|tel|telefone|cel|celular|fone|fixo|whats|whatsapp|zap|contato|n[uú]mero)';
/**
 * Um número não começa nem acaba no meio de outro nem de um código com letras (o _ do itálico não conta), nem é um valor em dinheiro. Um número
 * curto grudado por . , / : ou - é parte de uma data, um valor ou uma hora, menos no começo da linha ("1-", o item de uma lista).
 */
const NUM_START = '(?:' + LABEL + '|(?<![\\p{L}\\p{N}]_?))(?<!(?<!^|[\\d\\-])\\d{1,4}[.,/:\\-])(?<!\\$ ?)';
const NUM_END = '(?!_?[\\p{L}\\p{N}])(?![.,/:\\-]\\d{1,4}(?![\\d\\-]))';
/** A pontuação da frase que pode ficar colada no fim de um endereço. */
const TRAILING = '[.,;:!?\'"`*_~)\\]}>…»”’]';

const PIX_CODE_RE = /000201[^\n]{0,600}?br\.gov\.bcb\.pix(?:[^\n]{0,900}?6304[0-9a-f]{4}|[^\n]{0,900})/giu;
const URL_RE = /(?:https?:\/\/|(?<![\p{L}\p{N}])www\.)[^\s<>"]+/giu;
/** Começa numa letra ou num dígito: o _ e o * da formatação ficam de fora. */
const EMAIL_RE = /(?<![\p{L}\p{N}][._%+\-]?)[\p{L}\p{N}][\p{L}\p{N}._%+\-]{0,63}@(?:[\p{L}\p{N}\-]{1,63}\.){1,8}[a-z]{2,24}(?![\p{L}\p{N}])/giu;
/** Um domínio sem http: com um sufixo comum, ou qualquer um seguido de "/" (o WhatsApp também o vira link). */
const SUFFIX = '(?:com|net|org|br|io|me|ly|gl|co|app|dev|info|xyz|link|site|online|shop|store|biz|tv|us|uk|pt|gov|edu)';
const DOMAIN_RE = new RegExp(
  '(?<![\\p{L}\\p{N}@.\\-])(?:[\\p{L}\\p{N}\\-]{1,63}\\.){1,8}(?:' + SUFFIX + '(?![\\p{L}\\p{N}])|[a-z]{2,24}(?=/))(?::\\d{1,5})?(?:[/?#][^\\s<>"]*)?', 'giu',
);
const RANDOM_KEY_RE = /(?:(?<=pix|chave|aleat[oó]ria)|(?<![0-9a-z\-]))[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-z\-])/giu;
/** O CNPJ novo (2026) também tem letras; os dois últimos são sempre dígitos. */
const CNPJ_RE = new RegExp(NUM_START + '[0-9A-Z]{2}[ .]?[0-9A-Z]{3}[ .]?[0-9A-Z]{3}[ /]{0,3}[0-9A-Z]{4}[ \\-]{0,3}\\d{2}' + NUM_END, 'gimu');
const CPF_RE = new RegExp(NUM_START + '\\d{3}[ .]?\\d{3}[ .]?\\d{3}[ \\-]{0,3}\\d{2}' + NUM_END, 'gimu');
const BR_PHONE_RE = new RegExp(
  NUM_START + '(?:\\+?55' + PHONE_SEP + ')?(?:\\(0?(' + DDD + ')\\)|0?(' + DDD + '))' + PHONE_SEP + '(9[ .\\-]?\\d{4}|[2-5]\\d{3})' + PHONE_SEP + '(\\d{4})' +
    NUM_END + '(?! \\d{4}(?![\\d\\-]))', 'gimu',
);
const FOREIGN_PHONE_RE = new RegExp(NUM_START + '\\+\\d{1,3}(?:[ .\\-]{0,2}\\(?\\d{2,}\\)?){1,5}' + NUM_END, 'gimu');
const TOLL_FREE_RE = new RegExp(NUM_START + '0[38]00[ .\\-]?\\d{3}[ .\\-]?\\d{3,4}' + NUM_END, 'gimu');
/** Sem DDD: celular (9 dígitos, com ou sem hífen) ou fixo (só com hífen). */
const LOCAL_PHONE_RE = new RegExp(NUM_START + '(9[ .]?\\d{4}|[2-5]\\d{3}(?=-))[ .\\-]?(\\d{4})' + NUM_END + '(?! ?(?:reais|mil)(?!\\p{L}))', 'gimu');

const digitsOf = (s: string): string => s.replace(/\D/g, '');

/** Os dígitos verificadores conferem (os 11 iguais não são um CPF). */
function cpfValid(d: string): boolean {
  if (/^(\d)\1+$/.test(d)) return false;
  return [9, 10].every((n) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    return ((sum * 10) % 11) % 10 === Number(d[n]);
  });
}
/** Também o com letras: cada caractere vale o código dele menos 48. */
function cnpjValid(c: string): boolean {
  if (/^(.)\1+$/.test(c)) return false;
  return [12, 13].every((n) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += (c.charCodeAt(i) - 48) * (((n - 1 - i) % 8) + 2);
    const rest = sum % 11;
    return (rest < 2 ? 0 : 11 - rest) === Number(c[n]);
  });
}

/** "2025-2026": anos, não um telefone. */
const isYearRange = (a: string, b: string): boolean => /^(?:19|20)\d\d$/.test(a) && /^(?:19|20)\d\d$/.test(b);
/** "3500-4000": uma faixa de valores. */
const isRoundRange = (a: string, b: string): boolean => a.length === 4 && a.endsWith('00') && b.endsWith('00') && Number(a) < Number(b);

const TRAILING_RE = new RegExp(TRAILING + '$', 'u');
/** Tira a pontuação colada no fim; um ")" fica se o endereço tem o "(" dele. */
function trimLink(s: string): string {
  let out = s;
  while (TRAILING_RE.test(out) && !(out.endsWith(')') && out.includes('('))) out = out.slice(0, -1);
  return out;
}
/** O domínio em minúsculas; o caminho como está (num encurtador, "AbC" e "aBc" são links diferentes). */
const linkKey = (s: string): string =>
  s.normalize('NFC').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^[^/?#]*/, (host) => host.toLowerCase()).replace(/\/+$/, '');

const GLUED_WORD_RE = new RegExp('(?<=\\.' + SUFFIX + ')\\.(?!' + SUFFIX + '$)[a-z]{3,}$', 'iu');
/** "fulano@exemplo.com.Obrigado": a palavra colada depois do ponto não é do endereço. */
function readEmail(found: string): Read {
  const s = found.replace(GLUED_WORD_RE, '');
  return { kind: 'email', key: s.normalize('NFC').toLowerCase(), length: s.length };
}

/** length: o tamanho do trecho, quando é menor que o casado. null: parecia, mas não é. */
type Read = { kind: TextDataKind; key: string; length?: number } | null;
function readLink(found: string): Read {
  const s = trimLink(found);
  const key = linkKey(s);
  return key === '' ? null : { kind: 'link', key, length: s.length };
}

/** Cada tipo, na ordem em que vale: um trecho já achado não conta de novo (o telefone dentro de um link é o link). */
const FINDERS: readonly { re: RegExp; read(m: RegExpMatchArray): Read }[] = [
  { re: PIX_CODE_RE, read: (m) => ({ kind: 'pix_code', key: m[0].replace(/\s+/g, '').toLowerCase(), length: m[0].trimEnd().length }) },
  { re: URL_RE, read: (m) => readLink(m[0]) },
  { re: EMAIL_RE, read: (m) => readEmail(m[0]) },
  { re: DOMAIN_RE, read: (m) => readLink(m[0]) },
  { re: RANDOM_KEY_RE, read: (m) => ({ kind: 'random_key', key: m[0].replaceAll('-', '').toLowerCase() }) },
  {
    re: CNPJ_RE,
    read: (m) => {
      const c = m[0].replace(/[^0-9a-z]/gi, '');
      // Sem formato, as letras têm que ser maiúsculas: uma palavra não é um CNPJ.
      const ok = /\d/.test(c.slice(0, 12)) && (/^.{2}\..{3}\..{3}\/.{4}-\d\d$/.test(m[0]) || (c === c.toUpperCase() && cnpjValid(c)));
      return ok ? { kind: 'cnpj', key: c.toLowerCase() } : null;
    },
  },
  { re: CPF_RE, read: (m) => (/^\d{3}\.\d{3}\.\d{3}-\d\d$/.test(m[0]) ? { kind: 'cpf', key: digitsOf(m[0]) } : null) },
  {
    re: BR_PHONE_RE,
    read: (m) => {
      if (isYearRange(m[3]!, m[4]!)) return null;
      const key = (m[1] ?? m[2]!) + digitsOf(m[3]!) + m[4]!;
      return { kind: /^\d{11}$/.test(m[0]) && cpfValid(key) ? 'cpf_or_phone' : 'phone', key };
    },
  },
  { re: CPF_RE, read: (m) => (cpfValid(digitsOf(m[0])) ? { kind: 'cpf', key: digitsOf(m[0]) } : null) },
  { re: TOLL_FREE_RE, read: (m) => ({ kind: 'phone', key: digitsOf(m[0]) }) },
  {
    re: FOREIGN_PHONE_RE,
    read: (m) => {
      const d = digitsOf(m[0]);
      return d.length >= 9 && d.length <= 15 ? { kind: 'phone', key: '+' + d } : null;
    },
  },
  {
    re: LOCAL_PHONE_RE,
    read: (m) => (isYearRange(m[1]!, m[2]!) || isRoundRange(m[1]!, m[2]!) ? null : { kind: 'phone', key: digitsOf(m[1]!) + m[2]! }),
  },
];

/** Os dados do texto, na ordem em que aparecem, sem se cruzarem. Vazio: um texto sem nada disso. */
export function findTextData(text: string): TextDatum[] {
  const f = fold(text);
  const found: { a: number; b: number; kind: TextDataKind; key: string }[] = [];
  for (const { re, read } of FINDERS) {
    for (const m of f.text.matchAll(re)) {
      const r = read(m);
      if (!r) continue;
      const a = m.index;
      const b = a + (r.length ?? m[0].length);
      if (!found.some((t) => a < t.b && t.a < b)) found.push({ a, b, kind: r.kind, key: r.key });
    }
  }
  return found.sort((x, y) => x.a - y.a).map(({ a, b, kind, key }) => {
    const start = f.from[a]!;
    const end = f.to[b - 1]!;
    return { kind, start, end, value: text.slice(start, end), key };
  });
}

// Procurar numa mensagem -----------------------------------------------------------------------------

/** Uma mensagem pronta para comparar com vários dados. */
export interface PreparedText {
  /** Como findTextData o lê (numa transcrição, com o "arroba" e o "ponto" já trocados). */
  text: string;
  lower: string;
  /** Só letras e dígitos: a peneira rápida, antes da comparação exata. */
  compact: string;
  voice: boolean;
}

/** voice: é uma transcrição (o Whisper põe vírgulas entre os dígitos e escreve "arroba" e "ponto"). */
export function prepareText(text: string, voice = false): PreparedText {
  const heard = voice ? text.replace(/\s{0,3}\barroba\b\s{0,3}/gi, '@').replace(/\s{1,3}ponto\s{1,3}/gi, '.') : text;
  const lower = heard.normalize('NFKC').replace(INVISIBLE_ALL_RE, '').replace(DASH_ALL_RE, '-').toLowerCase();
  return { text: heard, lower, compact: lower.replace(/[^\p{L}\p{N}]/gu, ''), voice };
}

/** Os caracteres da chave com até três separadores entre eles. */
const spaced = (s: string, sep: string): string => [...s].join(sep + '{0,3}');
/** Um telefone do Brasil com DDD: a mensagem pode trazê-lo sem o DDD. */
const hasAreaCode = (d: Pick<TextDatum, 'kind' | 'key'>): boolean =>
  (d.kind === 'phone' || d.kind === 'cpf_or_phone') && d.key.length >= 10 && !/^[+0]/.test(d.key);

function digitPattern(d: Pick<TextDatum, 'kind' | 'key'>, sep: string): RegExp {
  const core = d.key.replace('+', '');
  const forms: string[] = [];
  if (core.length >= 10) {
    // Também dentro de um número maior: com o 55 na frente, num Pix copia e cola ou num wa.me.
    forms.push(spaced(core, sep));
    // Sem DDD, mas não com outro DDD na frente, na mesma linha ("(21) 9...", "DDD 21, 9..."; o 12 de "24/12 9..." não é um).
    if (hasAreaCode(d)) forms.push('(?<!\\d)(?<!(?<!\\d|\\d[.,/:\\-])0?' + DDD + '[ .,:)\\-]{0,6})' + spaced(core.slice(2), sep) + '(?!\\d)');
  } else {
    forms.push('(?<!\\d)(?:(?:55' + sep + '{0,3})?0?' + DDD + sep + '{0,3})?' + spaced(core, sep) + '(?!\\d)');
  }
  return new RegExp(forms.join('|'), 'u');
}

/** Confere se uma mensagem (prepareText) traz o dado: os mesmos dígitos, com qualquer separador, ou o mesmo endereço. */
export function dataMatcher(d: Pick<TextDatum, 'kind' | 'key'>): (m: PreparedText) => boolean {
  if (d.kind === 'pix_code') return (m) => m.lower.includes('br.gov.bcb.pix') && m.lower.replace(/\s+/g, '').includes(d.key);
  if (d.kind === 'email' || d.kind === 'link') {
    // O endereço é o que findTextData acha na mensagem, com a mesma normalização. A peneira: o maior pedaço que ela não muda.
    const sieve = (d.key.toLowerCase().match(/[a-z0-9]+/g) ?? []).reduce((a, b) => (b.length > a.length ? b : a), '');
    return (m) => m.lower.includes(sieve) && findTextData(m.text).some((x) => x.key === d.key);
  }
  const written = digitPattern(d, '[\\s.\\-()/]');
  const spoken = digitPattern(d, '[\\s.,\\-()/]');
  // A parte que toda forma aceita tem.
  const sieve = hasAreaCode(d) ? d.key.slice(2) : d.key.replace('+', '');
  return (m) => m.compact.includes(sieve) && (m.voice ? spoken : written).test(m.lower);
}
