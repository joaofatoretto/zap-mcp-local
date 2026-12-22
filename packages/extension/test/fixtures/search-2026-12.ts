// Fixture sintética dos resultados da pesquisa da lista de conversas, com a estrutura vista na sonda ao vivo de 2026-12-19 (sessão
// 1.6): os resultados saem no MESMO grid da lista ([data-testid=chat-list] [role=grid] > [role=row][data-testid=list-item-N]), SEM
// data-chatlist-index (o N é a posição nos resultados, contando as linhas de cabeçalho), em seções com uma linha de cabeçalho
// (h2 > span: "Conversas", "Mensagens", talvez "Contatos"). As linhas de MENSAGEM achada também têm o nome da conversa (legíveis pelo
// readChatRow), sem o emblema de não lidas dela; a conversa consigo mesmo vem com message-yourself-row no lugar do
// cell-frame-container (e sem menu da linha). Nomes e textos todos inventados.
import { chatRow } from './whatsapp-2026-12';
import type { ChatRowSpec } from './whatsapp-2026-12';

/** Um resultado: a conversa (como na lista), uma mensagem achada nela, ou a conversa consigo mesmo. */
export interface SearchResultSpec {
  spec: Omit<ChatRowSpec, 'index'>;
  kind?: 'chat' | 'message' | 'self';
}

/** Uma seção dos resultados; label null: sem linha de cabeçalho (a variante "cabeçalho ausente"). */
export interface SearchSectionSpec {
  label: string | null;
  rows: SearchResultSpec[];
}

/** Linha de cabeçalho de seção. */
export function searchHeaderRow(label: string, n: number): string {
  return `
  <div role="row" data-testid="list-item-${n}" style="transform: translateY(${n * 72}px); position: absolute;">
    <div><div><h2><span>${label}</span></h2></div></div>
  </div>`;
}

/** Linha de resultado: a estrutura da linha da lista, sem data-chatlist-index. */
export function searchResultRow(r: SearchResultSpec, n: number): string {
  const kind = r.kind ?? 'chat';
  // Uma mensagem achada mostra o nome da conversa e o trecho, nunca o emblema de não lidas da conversa.
  const spec: ChatRowSpec = kind === 'message'
    ? { index: n, title: r.spec.title, time: r.spec.time, preview: r.spec.preview }
    : { ...r.spec, index: n };
  let html = chatRow(spec).replace(/ data-chatlist-index="\d+"/, '');
  if (kind === 'self') html = html.replace('data-testid="cell-frame-container"', 'data-testid="message-yourself-row"');
  return html;
}

/**
 * O grid dos resultados: cada seção com o seu cabeçalho (se houver) e as linhas, numeradas (list-item-N) na ordem. mountedUpTo: só
 * as linhas com N menor que ele ficam montadas (a lista é virtualizada). rowCount: o total de resultados, sem os cabeçalhos (como o
 * aria-rowcount do grid durante a pesquisa, medido ao vivo em 2026-12-19: 1 cabeçalho e 1 conversa dão aria-rowcount 1).
 */
export function searchResultsHtml(sections: SearchSectionSpec[], o: { mountedUpTo?: number } = {}): { html: string; rowCount: number } {
  const parts: string[] = [];
  let n = 0;
  let results = 0;
  for (const s of sections) {
    if (s.label !== null) {
      if (o.mountedUpTo === undefined || n < o.mountedUpTo) parts.push(searchHeaderRow(s.label, n));
      n++;
    }
    for (const r of s.rows) {
      if (o.mountedUpTo === undefined || n < o.mountedUpTo) parts.push(searchResultRow(r, n));
      n++;
      results++;
    }
  }
  return { html: parts.join(''), rowCount: results };
}

const filler = (i: number): SearchResultSpec => ({ spec: { title: 'Conversa Teste ' + (i + 1), time: '01/10/2026', preview: 'Texto inventado' } });

/** Cenários dos resultados (os nomes são inventados; nenhum está na lista montada da fixture whatsapp-2026-12). */
export const SEARCH_SCENARIOS = {
  /** "Conversas" e "Mensagens"; em "Mensagens", uma linha com o nome de uma conversa não lida (sem o emblema dela). */
  chatsAndMessages: [
    { label: 'Conversas', rows: [{ spec: { title: 'Rita Exemplo', time: '03/11/2026', preview: 'Combinado', unreadLabel: '2 mensagens não lidas', unreadText: '2' } }] },
    { label: 'Mensagens', rows: [{ spec: { title: 'Rita Exemplo', time: '03/11/2026', preview: 'trecho inventado' }, kind: 'message' as const }] },
  ],
  /** Variante com "Contatos" depois de "Conversas". */
  withContacts: [
    { label: 'Conversas', rows: [{ spec: { title: 'Sara Modelo', time: '02/11/2026', preview: 'Ok' } }] },
    { label: 'Contatos', rows: [{ spec: { title: 'Sara Modelo Dois', time: '', preview: '' } }] },
    { label: 'Mensagens', rows: [] },
  ],
  /** A conversa só aparece em "Mensagens" (uma mensagem que cita o nome). */
  onlyInMessages: [
    { label: 'Conversas', rows: [{ spec: { title: 'Teresa Outra', time: '01/11/2026', preview: 'Oi' } }] },
    { label: 'Mensagens', rows: [{ spec: { title: 'Ulisses Só Mensagem', time: '01/11/2026', preview: 'trecho inventado' }, kind: 'message' as const }] },
  ],
  /** A conversa consigo mesmo (message-yourself-row, sem menu da linha). */
  selfChat: [
    { label: 'Conversas', rows: [{ spec: { title: 'Eu Inventado', time: '', preview: 'nota inventada' }, kind: 'self' as const }] },
    { label: 'Mensagens', rows: [] },
  ],
  /** Uma homônima de "Vera Teste" depois de 30 conversas: com mountedUpTo 20, ela fica fora das linhas montadas (e "Mensagens" também). */
  twinBeyondMounted: [
    {
      label: 'Conversas',
      rows: [
        { spec: { title: 'Vera Teste', time: '05/11/2026', preview: 'Primeira' } },
        ...Array.from({ length: 30 }, (_, i) => filler(i)),
        { spec: { title: 'Vera Teste', time: '04/11/2026', preview: 'Segunda' } },
      ],
    },
    { label: 'Mensagens', rows: [] },
  ],
  /** Sem cabeçalho nenhum. */
  noHeader: [
    { label: null, rows: [{ spec: { title: 'Wilma Fictícia', time: '01/11/2026', preview: 'Até' } }] },
  ],
} satisfies Record<string, SearchSectionSpec[]>;

/**
 * Sessão 4.9: o estado vazio da pesquisa da lista, na forma lida ao vivo em 2026-12-22 (só estrutura e o texto fixo da interface): no
 * #pane-side, um span solto com o texto e o contêiner search-no-chats-or-contacts-container com a ilustração e um h2 > span com o
 * mesmo texto. testid false: o contêiner sem o data-testid; text: outro texto no título.
 */
export const SEARCH_EMPTY_TEXT = 'Nenhuma conversa, contato ou mensagem encontrada';
export function searchEmptyStateHtml(o: { testid?: boolean; text?: string } = {}): string {
  const text = o.text ?? SEARCH_EMPTY_TEXT;
  const testid = o.testid === false ? '' : ' data-testid="search-no-chats-or-contacts-container"';
  return '<div data-fake-empty=""><span>' + SEARCH_EMPTY_TEXT + '</span><div' + testid + '><span aria-hidden="true"><svg><title>' +
    'wds-ill-search-chat</title></svg></span><h2><span>' + text + '</span></h2></div></div>';
}
