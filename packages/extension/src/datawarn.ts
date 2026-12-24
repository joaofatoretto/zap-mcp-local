import { findTextData } from '@zap/shared';
import type { DataOrigin, DataOrigins, TextDataKind, TextDatum } from '@zap/shared';

/**
 * Sessão 4.17: o aviso do cartão sobre a chave Pix, o telefone, o e-mail e o link do texto, e de onde cada um veio. O painel acha os dados
 * no texto que o cartão mostra agora (também depois de uma edição) e só diz a origem dos que o MCP conferiu na proposta: o banco local
 * fica do lado do MCP, e um dado que entrou na edição aparece como não conferido. É só um aviso: nada aqui impede o envio.
 */

/** other (de outra conversa) é o mais forte; here (desta conversa) é só uma nota. */
export type DataLevel = 'other' | 'unknown' | 'here';
export interface DataNote {
  level: DataLevel;
  text: string;
  /** De qual conversa, de quem e quando, numa linha à parte: os nomes são texto de terceiros e não se misturam com a frase do Zap. */
  from?: string;
}

const KIND_LABELS: Readonly<Record<TextDataKind, string>> = {
  pix_code: 'Pix copia e cola', random_key: 'chave Pix aleatória', cpf: 'CPF', cnpj: 'CNPJ', cpf_or_phone: 'CPF ou telefone', phone: 'telefone', email: 'e-mail',
  link: 'link',
};
/** Também valem como chave Pix. */
const PIX_KINDS: ReadonlySet<TextDataKind> = new Set(['cpf', 'cnpj', 'cpf_or_phone', 'phone', 'email']);
/** O valor e os nomes nas notas são cortados aqui; o valor inteiro já está destacado no texto. */
const SHOWN_MAX = 60;
const LEVELS: readonly DataLevel[] = ['other', 'unknown', 'here'];
const ASK = ' Confira antes de enviar.';

const short = (s: string): string => {
  const chars = [...s.replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim()];
  return chars.length > SHOWN_MAX ? chars.slice(0, SHOWN_MAX - 1).join('') + '…' : chars.join('');
};

/** De onde veio um dado. many: a frase vale para mais de um. */
interface Origin {
  level: DataLevel;
  say(many: boolean): string;
  from?: string;
}

/** sameName: o rascunho tem index, então pode haver outra conversa com o mesmo nome (no banco local as duas são uma só). */
function originOf(key: string, origins: DataOrigins | undefined, sameName: boolean): Origin {
  const came = (many: boolean): string => (many ? 'vieram' : 'veio');
  if (!origins) return { level: 'unknown', say: (many) => 'O Zap não conferiu de onde ' + came(many) + '.' + ASK };
  if (!origins.checked) return { level: 'unknown', say: (many) => 'Não deu para conferir de onde ' + came(many) + ': o Zap ficou sem acesso ao banco local.' + ASK };
  const o: DataOrigin | undefined = origins.items.find((x) => x.key === key);
  // Entrou numa edição (ou passou do máximo da proposta).
  if (!o) return { level: 'unknown', say: (many) => 'O Zap não conferiu de onde ' + came(many) + ': ele só confere na hora em que o Claude propõe o texto.' + ASK };
  if (o.from === 'none') return { level: 'unknown', say: (many) => 'Na hora da proposta, não ' + (many ? 'estavam' : 'estava') + ' no que o Zap leu das mensagens recebidas.' + ASK };
  const where = (many: boolean): string =>
    (many ? 'Estão' : 'Está') + (o.preview ? ' na prévia da lista, ' : o.voice ? ' numa mensagem de voz recebida ' : ' numa mensagem recebida ');
  if (o.from === 'here') return { level: 'here', say: (many) => where(many) + 'nesta conversa' + (sameName ? ' (ou em outra com o mesmo nome)' : '') + '.' };
  const from = [
    ...(o.chat === undefined ? [] : ['Conversa: ' + short(o.chat)]), ...(o.author === undefined ? [] : ['de ' + short(o.author)]),
    ...(o.date === undefined ? [] : [o.date.split('-').reverse().join('/')]),
  ].join(' · ');
  return {
    level: 'other', say: (many) => where(many) + 'em OUTRA conversa. Só envie se foi você quem quis passar isso aqui.', ...(from === '' ? {} : { from }),
  };
}

/** Os dados de um texto com o nível de cada um (para o destaque) e as notas do cartão: uma por origem, a mais forte primeiro. */
export function dataWarnings(text: string, origins: DataOrigins | undefined, sameName = false): { data: (TextDatum & { level: DataLevel })[]; notes: DataNote[] } {
  const groups = new Map<string, { origin: Origin; values: Set<string>; pix: boolean }>();
  const data = findTextData(text).map((d) => {
    const origin = originOf(d.key, origins, sameName);
    const id = JSON.stringify([origin.say(false), origin.from]);
    const group = groups.get(id) ?? { origin, values: new Set<string>(), pix: false };
    group.values.add(KIND_LABELS[d.kind] + ' ' + short(d.value));
    group.pix ||= PIX_KINDS.has(d.kind);
    groups.set(id, group);
    return { ...d, level: origin.level };
  });
  const notes = [...groups.values()].map(({ origin, values, pix }): DataNote => {
    const list = [...values].join('; ') + (pix ? ' (pode ser chave Pix)' : '');
    return {
      level: origin.level, text: list[0]!.toUpperCase() + list.slice(1) + (list.endsWith('…') ? ' ' : '. ') + origin.say(values.size > 1),
      ...(origin.from === undefined ? {} : { from: origin.from }),
    };
  });
  return { data, notes: notes.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)) };
}
