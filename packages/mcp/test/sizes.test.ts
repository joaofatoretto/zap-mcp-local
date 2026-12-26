import { beforeAll, describe, expect, it } from 'vitest';
import { CLAUDE_CODE_TEXT_LIMIT, connectedSizes, responseSizes, textSizes } from './sizes';
import type { ResponseSize, TextSizes } from './sizes';

// Os textos do MCP ocupam o contexto do Claude em toda conversa: estes máximos impedem que eles cresçam sem ninguém notar (sessão 0.10).
// Falhou? Primeiro veja se o texto novo diz algo que já está noutro lugar (instruções, descrição, parâmetro ou nota: cada regra uma vez só) e
// meça com pnpm measure:mcp. Se ele precisa mesmo crescer, aumente aqui o máximo da tool (e TOTAL_MAX, se passar), no mesmo commit.
// Uma tool nova entra em TOOL_MAX com o tamanho dela arredondado para cima (e, se tiver uma resposta típica, em sizes.ts e em RESPONSE_MAX).

/** As instruções e cada descrição: cabem até no corte de 2048 das versões antigas do Claude Code (o de hoje é CLAUDE_CODE_TEXT_LIMIT). */
const TEXT_MAX = 2048;
/** Descrição + parâmetros (o JSON Schema) de cada tool, em caracteres. */
const TOOL_MAX: Record<string, number> = {
  // Sessão 4.21: mais 100 para dizer que uma conversa liberada pode sair sem clique, e que o usuário tem que ficar sabendo o que sai.
  propose_draft: 6600,
  draft_reply: 3100,
  triage_unread: 2100,
  read_messages: 2000,
  download_audio: 1750,
  search_messages: 1700,
  open_chat: 1550,
  waiting_for_reply: 1500,
  propose_reaction: 1500,
  lookup_number: 1350,
  tag_contact: 1250,
  set_contact_note: 1150,
  wait_for_message: 1800,
  mute_notices: 800,
  quarantine_message: 1100,
  mark_unread: 900,
  list_contacts: 900,
  list_chats: 900,
  delete_message: 900,
  open_whatsapp: 800,
  restore_message: 600,
  bridge_status: 250,
  ping: 150,
};
/** Tudo o que um cliente que não adia as tools carrega: instruções, nomes, descrições e parâmetros. */
const TOTAL_MAX = 36_200;
/** Cada resposta típica de responseSizes (dados inventados): [a resposta inteira, só as notas e o aviso antes do conteúdo]. */
const RESPONSE_MAX: Record<string, [total: number, notes: number]> = {
  'list_chats (20)': [3150, 350],
  'triage_unread (30 de 40)': [7100, 1250],
  'read_messages (30)': [6200, 350],
  'read_messages (30, era não lida)': [6400, 500],
  open_chat: [450, 350],
  mark_unread: [670, 550],
  draft_reply: [680, 520],
  'propose_draft (uma mensagem)': [770, 620],
  'propose_draft (sequência)': [1100, 950],
  'propose_draft (contato novo)': [1010, 860],
  'propose_draft (número novo, salvar)': [1510, 1360],
  lookup_number: [1030, 870],
  'wait_for_message (3)': [930, 580],
  'wait_for_message (prazo)': [580, 450],
  'wait_for_message (acompanhar, 2 conversas)': [1450, 950],
  'wait_for_message (acompanhar, o maior)': [5000, 1230],
  mute_notices: [620, 490],
  'search_messages (vazia)': [620, 510],
  'search_messages (5)': [1700, 610],
  'search_messages (30)': [7100, 610],
  'search_messages (100)': [21700, 510],
  'search_messages (padrão)': [4850, 610],
  'download_audio (transcrição guardada)': [1050, 720],
  propose_reaction: [870, 510],
  quarantine_message: [600, 460],
  'delete_message (sem confirm)': [900, 620],
  'delete_message (confirmado)': [320, 200],
  'delete_message (confirmado, sem quarentena)': [470, 350],
  restore_message: [330, 250],
  'restore_message (lista de 1)': [670, 430],
  tag_contact: [570, 410],
  set_contact_note: [610, 410],
  'list_contacts (50)': [3800, 600],
  'list_contacts (padrão)': [2550, 600],
  'waiting_for_reply (30)': [6150, 730],
  'waiting_for_reply (padrão)': [4150, 730],
};

describe('tamanho dos textos do MCP', () => {
  let sizes: TextSizes;
  let responses: ResponseSize[];
  let leftovers: string[];
  beforeAll(async () => {
    sizes = await textSizes();
    responses = await responseSizes();
    leftovers = responses.filter((r) => r.leftovers).map((r) => r.name);
  });

  it('as instruções chegam inteiras ao Claude Code', () => {
    expect(TEXT_MAX).toBeLessThanOrEqual(CLAUDE_CODE_TEXT_LIMIT);
    expect(sizes.instructions).toBeGreaterThan(0);
    expect(sizes.instructions).toBeLessThanOrEqual(TEXT_MAX);
  });

  it('cada tool tem um máximo e cabe nele; nenhuma descrição é cortada', () => {
    expect(sizes.tools.map((t) => t.name).sort()).toEqual(Object.keys(TOOL_MAX).sort());
    for (const t of sizes.tools) {
      expect(t.description, t.name + ' (descrição)').toBeLessThanOrEqual(TEXT_MAX);
      expect(t.description + t.parameters, t.name + ' (descrição + parâmetros)').toBeLessThanOrEqual(TOOL_MAX[t.name]!);
    }
  });

  it('o total de um cliente que carrega tudo cabe no máximo', () => {
    expect(connectedSizes(sizes).loaded).toBeLessThanOrEqual(TOTAL_MAX);
  });

  it('listas de etiquetas vazias e a hora em que o Zap viu cada coisa não vão nas respostas', () => {
    expect(leftovers).toEqual([]);
  });

  it('cada resposta típica cabe no máximo dela, com os limites padrão de sempre', () => {
    expect(responses.map((r) => r.name).sort()).toEqual(Object.keys(RESPONSE_MAX).sort());
    for (const r of responses) {
      const [total, notes] = RESPONSE_MAX[r.name]!;
      expect(r.total, r.name).toBeLessThanOrEqual(total);
      expect(r.notes, r.name + ' (avisos)').toBeLessThanOrEqual(notes);
    }
  });
});
