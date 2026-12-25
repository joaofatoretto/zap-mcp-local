// A prévia de uma reação na lista de conversas: 'Reagiu com 👍 a: "..."'; num grupo, com o nome antes (vista ao vivo em 2026-12-25, sessão 4.18).
// A reação do próprio usuário ("Você reagiu") e o inglês ("reacted") são por hipótese. O texto entre aspas é a mensagem que RECEBEU a reação,
// muitas vezes do usuário: não é uma mensagem nova.

const VERB = '\\b(?:reagiu|reagi|reacted)\\b';
const TO_QUOTE = '\\b(?:a|to)\\s*:?\\s*["“]';

/**
 * A forma folgada (verbo e, perto, a citação), para onde a dúvida vale como reação: não contar a prévia como texto recebido (store.ts) e
 * esconder a citação de uma mensagem escondida (hidden.ts).
 */
export const REACTION_CORE = VERB + '.{1,20}' + TO_QUOTE;

// Um emoji só: o cleanText da extensão tira o U+200D, e um emoji composto chega como vários seguidos.
const EMOJI =
  '(?:[#*0-9]\\u{fe0f}?\\u{20e3}|[\\p{Extended_Pictographic}\\p{Regional_Indicator}])[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\p{Emoji_Modifier}\\u{200d}\\u{fe0f}]*';
/** A forma inteira, do começo da prévia: quem reagiu (se vier), o verbo, o emoji e a citação. */
const WHOLE_RE = new RegExp('^(?:(.{1,80}?) )?(?:(?:reagiu|reagi) com|reacted(?: with)?) ' + EMOJI + ' ?' + TO_QUOTE, 'iu');

/**
 * A linha da lista é a de uma reação? Para os palpites da triagem (triagehints.ts) e as pendências (waitingForReply, store.ts), onde a dúvida
 * vale como mensagem: exige a forma inteira.
 * Numa linha com remetente (grupo), o que vem antes do verbo só pode ser ele: senão é a mensagem de alguém falando de uma reação.
 */
export function isReactionPreview(preview: string, sender?: string): boolean {
  const m = WHOLE_RE.exec(preview);
  return m !== null && (m[1] === undefined || sender === undefined || m[1] === sender);
}
