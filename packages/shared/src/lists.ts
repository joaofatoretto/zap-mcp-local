// Listas e marcadores que o WhatsApp Web formata na caixa de texto (sessão 2.6). Lido ao vivo em 2026-12-22 (docs/dom-map.md,
// "Listas e marcadores no compositor"): "1. " no começo de uma linha vira item de lista numerada (o texto lido continua "1. ...");
// a quebra de linha num item com texto põe sozinha o próximo número na linha nova ("2. "); a quebra num item vazio sai da lista (a
// linha fica vazia, sem linha nova); "- " e "* " no começo de uma linha viram "• " (o que se vê na caixa), que também continua sozinho.
// Um rascunho com lista parava (DRAFT_INTERRUPTED) porque o type_draft digitava "2. " por cima do automático ("2. 2. ").
// Decisão: o texto aprovado NUNCA muda. A digitação (draft.ts) cuida do marcador automático (não o repete, ou sai da lista); a
// conferência do texto da caixa (draftMatches) aceita só a troca do marcador: "• " no começo de uma linha da caixa onde o texto
// pedido tem "- " ou "* " na mesma linha. O número da lista não precisa de troca nenhuma (a caixa mostra o mesmo texto).

/** O marcador que o WhatsApp mostra na caixa no lugar de "- " e "* " no começo de uma linha. */
export const WHATSAPP_BULLET = '\u{2022}';
/** O começo de uma linha de marcador na caixa. */
const BULLET_ITEM = WHATSAPP_BULLET + ' ';
/** O começo de uma linha do texto pedido que o WhatsApp mostra como "• ". */
const BULLET_SOURCE_RE = /^[-*] /u;

/**
 * A caixa (got) com cada "• " do começo de uma linha trocado de volta pelo "- " ou "* " que o texto pedido (want) tem no começo da
 * MESMA linha; as duas na forma comparableDraft. Só com o mesmo número de linhas; nada mais muda (um "•" no meio de uma linha, ou
 * numa linha em que o texto pedido não tem "- "/"* ", fica como está e a comparação falha).
 */
export function unbulletBox(got: string, want: string): string {
  const g = got.split('\n');
  const w = want.split('\n');
  if (g.length !== w.length) return got;
  return g
    .map((line, k) => {
      const source = w[k]!;
      return line.startsWith(BULLET_ITEM) && BULLET_SOURCE_RE.test(source) ? source[0]! + line.slice(WHATSAPP_BULLET.length) : line;
    })
    .join('\n');
}

/**
 * Depois de uma quebra de linha, o marcador que o WhatsApp pôs sozinho na linha nova da caixa (newLine), continuando a lista da
 * linha de cima (prevLine), as duas como a caixa mostra: o número seguinte ("2. " depois de "1. ...") ou "• " depois de "• ...".
 * null se a linha nova não é exatamente isso.
 */
export function autoListMarker(prevLine: string, newLine: string): string | null {
  const num = /^(\d{1,9})\. /u.exec(prevLine);
  if (num !== null && newLine === String(Number(num[1]) + 1) + '. ') return newLine;
  if (prevLine.startsWith(BULLET_ITEM) && newLine === BULLET_ITEM) return newLine;
  return null;
}

/** Uma linha que é só o marcador de uma lista ("2. ", "- ", "* " ou "• "), sem nada depois. */
const MARKER_ONLY_RE = /^(?:\d{1,9}\. |[-*\u{2022}] )$/u;

/**
 * O texto tem, antes de outra linha, uma linha que é só o marcador de uma lista ("2. ", "- ", "* " ou "• ")? O WhatsApp faz dela um
 * item vazio e a quebra de linha seguinte acaba a lista ali (tira o marcador), então a caixa nunca fica igual ao texto: o type_draft
 * recusa antes de digitar e o cartão do painel avisa. Na última linha não há problema (nenhuma quebra depois dela).
 */
export function hasEmptyListItemInside(text: string): boolean {
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  return lines.slice(0, -1).some((l) => MARKER_ONLY_RE.test(l));
}

/** O texto tem alguma linha começando com "- " ou "* ", que o WhatsApp mostra como marcador de lista ("• "). */
export function hasWhatsAppBullet(text: string): boolean {
  return /^[-*] /mu.test(text.replace(/\r\n?/gu, '\n'));
}

/**
 * A linha do rascunho começa com o marcador automático (marker, de autoListMarker)? Para o número, o mesmo texto ("2. "); para o
 * marcador, "- ", "* " ou "• ". Devolve o começo da linha que ele cobre (o que não precisa ser digitado), ou null.
 */
export function draftListPrefix(marker: string, draftLine: string): string | null {
  if (marker === BULLET_ITEM) return /^[-*\u{2022}] /u.exec(draftLine)?.[0] ?? null;
  return /^\d{1,9}\. $/u.test(marker) && draftLine.startsWith(marker) ? marker : null;
}
