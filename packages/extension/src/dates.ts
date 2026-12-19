// Datas das mensagens: os separadores de dia da conversa ("HOJE", "ONTEM", "TERÇA-FEIRA", "17/12/2026") e a data do
// data-pre-plain-text viram data ISO (AAAA-MM-DD). Módulo puro: o "agora" vem de fora, e as contas usam o fuso LOCAL da máquina
// (getters locais do Date e new Date(a, m, d - k)), que é o mesmo fuso em que o WhatsApp Web escolhe "HOJE" e "ONTEM".

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** 'AAAA-MM-DD' de um dia do calendário local (m de 1 a 12), ou null se o dia não existe (31/02, mês 13...). */
export function isoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
  // Dia 0 do mês seguinte = último dia deste (o construtor local nunca cai em outro dia por fuso).
  if (day > new Date(year, month, 0).getDate()) return null;
  return pad(year, 4) + '-' + pad(month) + '-' + pad(day);
}

/** O dia local de um instante, k dias antes (k pode ser 0), como 'AAAA-MM-DD'. */
export function localDayIso(now: Date, daysBefore = 0): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBefore);
  return pad(d.getFullYear(), 4) + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

const NUMERIC_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/;

/**
 * Data numérica do WhatsApp em pt-BR ("17/12/2026", "1/2/2026", "17/12/26") -> 'AAAA-MM-DD'; null se não for uma data que existe.
 * Sempre lida como DIA/MÊS (interface em pt-BR): a forma americana MÊS/DIA não é reconhecida.
 */
export function numericDateToIso(text: string | null | undefined): string | null {
  const m = NUMERIC_RE.exec(fold(text ?? ''));
  if (!m) return null;
  const year = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return isoDate(year, Number(m[2]), Number(m[1]));
}

/** Sem marcas invisíveis (direção), sem acentos, em minúsculas e com os espaços juntados. */
function fold(s: string): string {
  return s.replace(/\p{Cf}/gu, '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Dia da semana (0 = domingo, como Date.getDay) pelo nome já dobrado (sem acento, minúsculo, sem "-feira"). */
const WEEKDAYS: Readonly<Record<string, number>> = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

const MONTHS: Readonly<Record<string, number>> = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};

/**
 * O separador é relativo ao dia de hoje ("HOJE", "ONTEM", um dia da semana): a data dele depende do "agora" da máquina, que pode
 * errar perto da meia-noite ou quando a página ficou aberta de um dia para o outro (o WhatsApp não redesenha o separador).
 */
export function isRelativeDivider(text: string | null | undefined): boolean {
  const t = fold(text ?? '');
  return t === 'hoje' || t === 'today' || t === 'ontem' || t === 'yesterday' || WEEKDAYS[t.replace(/[- ]feira$/, '')] !== undefined;
}

/** "17 de dezembro de 2026" ou "17 de dezembro" (o ano é o atual, ou o anterior se a data ainda não chegou). */
const LONG_RE = /^(\d{1,2}) de ([a-z]+)(?: de (\d{4}))?$/;

/**
 * Data ISO ('AAAA-MM-DD') do texto de um separador de dia, no fuso local de `now`:
 * - "HOJE" / "TODAY": o dia de now; "ONTEM" / "YESTERDAY": o anterior.
 * - Dia da semana ("TERÇA-FEIRA", "terca", "SÁBADO", "Tuesday"): o WhatsApp só usa o nome dentro da última semana, então é o dia
 *   mais recente com esse dia da semana entre 2 e 6 dias antes de hoje (o de hoje seria "HOJE", o de ontem "ONTEM"). O próprio
 *   dia da semana de hoje ou de ontem: null.
 * - "17/12/2026" (DD/MM/AAAA, conferindo o calendário), "17 de dezembro de 2026" e "17 de dezembro" (sem ano: o atual, ou o
 *   anterior se a data cairia no futuro).
 * - Qualquer outro texto: null (o separador só separa os dias).
 */
export function dividerDateToIso(text: string | null | undefined, now: Date): string | null {
  const t = fold(text ?? '');
  if (t === '') return null;
  if (t === 'hoje' || t === 'today') return localDayIso(now, 0);
  if (t === 'ontem' || t === 'yesterday') return localDayIso(now, 1);
  const weekday = WEEKDAYS[t.replace(/[- ]feira$/, '')];
  if (weekday !== undefined) {
    const back = (now.getDay() - weekday + 7) % 7;
    return back >= 2 && back <= 6 ? localDayIso(now, back) : null;
  }
  const numeric = numericDateToIso(t);
  if (numeric) return numeric;
  const long = LONG_RE.exec(t);
  const month = long ? MONTHS[long[2]!] : undefined;
  if (long && month !== undefined) {
    const day = Number(long[1]);
    if (long[3] !== undefined) return isoDate(Number(long[3]), month, day);
    const year = now.getFullYear();
    const thisYear = isoDate(year, month, day);
    // Comparação de texto ISO: dá a ordem do calendário. Data no futuro, ou 29/02 num ano não bissexto: o ano anterior.
    if (thisYear !== null && thisYear <= localDayIso(now, 0)) return thisYear;
    return isoDate(year - 1, month, day);
  }
  return null;
}
