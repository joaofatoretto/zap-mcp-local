// Tamanho dos textos do MCP (sessão 0.10): o que pesa por estar conectado (instruções, descrições, parâmetros) e em cada resposta típica.
// Usado pelo sizes.test.ts (os máximos) e pelo measure.mjs (pnpm measure:mcp). Só conta caracteres; os dados são inventados, o banco é
// temporário e o cliente é falso: nada fala com a bridge, com o WhatsApp nem com a pasta de configuração do usuário.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ChatListItem, ChatMessage } from '@zap/shared';
import type { BridgeClient } from '../src/client';
import { listContactsHandler, registerOrganizeTools, setContactNoteHandler, tagContactHandler, waitingForReplyHandler } from '../src/organize';
import { deleteMessageHandler, quarantineMessageHandler, registerQuarantineTools, restoreMessageHandler } from '../src/quarantine';
import { proposeReactionHandler } from '../src/reaction';
import { registerSearchTool, searchMessagesHandler } from '../src/search';
import { createMcpServer } from '../src/server';
import { createStoreProvider } from '../src/store';
import type { StoreProvider } from '../src/store';
import {
  ShownNumbers, UNTRUSTED_OPEN, downloadAudioHandler, draftReplyHandler, listChatsHandler, lookupNumberHandler, markUnreadHandler, openChatHandler, proposeDraftHandler,
  readMessagesHandler, remarkTiming, remarkedChats, triageUnreadHandler,
} from '../src/tools';
import type { DownloadAudioDeps } from '../src/tools';
import { followHandler, followMemory, muteNoticesHandler } from '../src/follow';
import { waitForMessageHandler, waitStates } from '../src/wait';

/**
 * O Claude Code corta aqui as instruções do servidor e a descrição de uma tool que já entra carregada (v2.1.296 em diante; antes, 2048),
 * e o modelo só vê o que vem antes do corte. Uma tool adiada tem até 16384, mas a busca de tools só lê os primeiros 4096.
 * https://code.claude.com/docs/en/mcp#for-mcp-server-authors
 */
export const CLAUDE_CODE_TEXT_LIMIT = 4096;

export interface ToolSize {
  name: string;
  description: number;
  /** O JSON Schema da entrada, como vai para o cliente. */
  parameters: number;
}
export interface TextSizes {
  instructions: number;
  tools: ToolSize[];
}
export interface ResponseSize {
  name: string;
  total: number;
  /** O que vem antes do conteúdo: as notas do Zap e o aviso de conteúdo não confiável. */
  notes: number;
  /** A resposta tem um campo que a sessão 0.10 tirou: tags vazias, firstReadAt ou lastSeenAt. */
  leftovers: boolean;
}

/** Cliente falso: responde cada método com o resultado dado. */
function stub(results: Record<string, unknown>): BridgeClient {
  const client = {
    rpc: async (method: string) => (method in results ? { ok: true, result: results[method] } : { ok: false, error: { code: 'UNKNOWN_METHOD', message: 'x' } }),
    endCall: async () => undefined,
    forCall: () => client,
  };
  return client as unknown as BridgeClient;
}

/** Só para uma transcrição que já está no banco: nada de pasta de downloads nem de Whisper. */
const audioDeps = (store: StoreProvider): DownloadAudioDeps => ({
  configDir: join(tmpdir(), 'zap-sizes-sem-audio'), store, now: () => Date.now(), sleep: async () => undefined,
  resolveDownloadsDir: () => Promise.reject(new Error('sem downloads na medida')),
  transcriber: { model: null, unavailable: () => null, transcribe: () => Promise.reject(new Error('sem Whisper na medida')) },
});

async function withStore<T>(use: (provider: StoreProvider) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'zap-sizes-'));
  const provider = createStoreProvider(join(dir, 'zap.db'), { now: () => new Date('2026-12-20T15:00:00.000Z') });
  try {
    return await use(provider);
  } finally {
    provider.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** As instruções e as tools como um cliente MCP as recebe (as mesmas que o index.ts registra). */
export async function textSizes(): Promise<TextSizes> {
  return withStore(async (provider) => {
    const server = createMcpServer(stub({}));
    registerSearchTool(server, provider);
    registerOrganizeTools(server, provider);
    registerQuarantineTools(server, provider);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'medida', version: '0.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      const { tools } = await client.listTools();
      return {
        instructions: (client.getInstructions() ?? '').length,
        tools: tools.map((t) => ({ name: t.name, description: (t.description ?? '').length, parameters: JSON.stringify(t.inputSchema).length })),
      };
    } finally {
      await client.close();
      await server.close();
    }
  });
}

/** O que pesa no contexto só por o MCP estar conectado, em caracteres. */
export function connectedSizes(s: TextSizes): { deferred: number; loaded: number } {
  const names = s.tools.reduce((n, t) => n + ('mcp__zap__' + t.name).length + 1, 0);
  const deferred = s.instructions + names;
  return { deferred, loaded: deferred + s.tools.reduce((n, t) => n + t.description + t.parameters, 0) };
}

// Dados inventados ----------------------------------------------------------------------------

const TEXTS = [
  'Oi! Tudo bem por aí?', 'Consegue me mandar o orçamento até sexta? Preciso fechar com o pessoal na segunda de manhã.', 'Combinado, obrigada!',
  'A reunião mudou para as 15h, na sala do segundo andar. Leva o relatório impresso, por favor.', 'kkkk verdade', 'Vou ver e te aviso ainda hoje.',
];
const NAMES = ['Ana Exemplo', 'Bruno Teste', 'Grupo Inventado do Prédio', 'Carla Inventada', 'Loja Fictícia Centro', 'Diego Amostra'];
const pick = (list: string[], i: number): string => list[i % list.length]!;
const chatName = (i: number): string => pick(NAMES, i) + (i < NAMES.length ? '' : ' ' + i);
const clock = (i: number): string => String(8 + (Math.floor(i / 6) % 12)).padStart(2, '0') + ':' + String((i * 7) % 60).padStart(2, '0');

const listItem = (i: number, unread: boolean): ChatListItem => ({
  name: chatName(i), index: i, time: i < 10 ? clock(i) : 'ontem', preview: pick(TEXTS, i), ...(i % 3 === 2 ? { sender: 'Fulana Teste' } : {}),
  ...(unread ? { unread: 1 + (i % 4) } : i % 4 === 0 ? { fromMe: true as const } : {}), ...(i % 7 === 6 ? { muted: true as const } : {}),
});
const message = (i: number): ChatMessage => ({
  id: (i % 3 === 0 ? 'true' : 'false') + '_5500900000000@c.us_3EB0' + i.toString(16).toUpperCase().padStart(18, '0'),
  fromMe: i % 3 === 0, ...(i % 3 === 0 ? {} : { author: 'Ana Exemplo' }), time: clock(i), date: '2026-12-1' + (i % 9), text: pick(TEXTS, i),
  ...(i % 10 === 9 ? { quoted: { author: 'Ana Exemplo', text: pick(TEXTS, i + 1) } } : {}),
});
const messages = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i) => message(i));

/** O tamanho das respostas típicas, com dados inventados. O número no nome é o de itens; sem número, o limite padrão da tool. */
export async function responseSizes(): Promise<ResponseSize[]> {
  const out: ResponseSize[] = [];
  /** plain: uma resposta sem nada do WhatsApp (só id, motivo e contagens), que vem sem o delimitador; o JSON é a última linha. */
  const add = async (name: string, result: Promise<CallToolResult>, plain = false): Promise<void> => {
    const r = await result;
    const text = r.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
    const open = plain ? text.lastIndexOf('\n{') : text.indexOf(UNTRUSTED_OPEN);
    if (r.isError || open < 0) throw new Error('a resposta de ' + name + ' não veio como esperado');
    out.push({ name, total: text.length, notes: open, leftovers: /"tags":\[\]|"(firstReadAt|lastSeenAt)"/.test(text) });
  };
  const sleep = remarkTiming.sleep;
  remarkTiming.sleep = async () => undefined;
  try {
    const chats = Array.from({ length: 20 }, (_, i) => listItem(i, i % 5 === 1));
    await add('list_chats (20)', listChatsHandler(stub({ list_chats: { chats, total: 180, scanned: 24, stop: 'limit', nextIndex: 20 } })));
    const unread = Array.from({ length: 40 }, (_, i) => {
      const { index: _index, ...item } = listItem(i, true);
      return item;
    });
    await add('triage_unread (30 de 40)', triageUnreadHandler(stub({ list_chats: { chats: unread, total: 40, scanned: 40, stop: 'end', filtered: true } })));
    const opened = { name: 'Ana Exemplo', opened: true };
    const read = { chat: 'Ana Exemplo', messages: messages(30), stop: 'limit' };
    await add('read_messages (30)', readMessagesHandler(stub({ open_chat: opened, read_messages: read }), { chat: 'Ana Exemplo' }));
    await add('read_messages (30, era não lida)', readMessagesHandler(
      stub({ open_chat: { ...opened, wasUnread: true }, read_messages: read, mark_unread: { name: 'Ana Exemplo', alreadyUnread: true } }), { chat: 'Ana Exemplo', allow_unread: true },
    ));
    remarkedChats.clear();
    await add('open_chat', openChatHandler(stub({ open_chat: opened }), { chat: 'Ana Exemplo' }));
    await add('mark_unread', markUnreadHandler(stub({ mark_unread: { name: 'Ana Exemplo', markedUnread: true } }), { chat: 'Ana Exemplo' }));
    const typed = { chat: 'Ana Exemplo', typed: 20, lines: 1, bursts: 20, verified: true, durationMs: 900, quoting: false, swapsReverted: 0 };
    await add('draft_reply', draftReplyHandler(stub({ open_chat: opened, type_draft: typed }), { chat: 'Ana Exemplo', text: pick(TEXTS, 5) }));
    const queued = { id: '00000000-0000-4000-8000-000000000000', chat: 'Ana Exemplo', queued: 1 };
    await add('propose_draft (uma mensagem)', proposeDraftHandler(stub({ propose_draft: queued }), { chat: 'Ana Exemplo', text: pick(TEXTS, 5) }));
    await add('propose_draft (sequência)', proposeDraftHandler(stub({ propose_draft: queued }), { chat: 'Ana Exemplo', messages: TEXTS.slice(0, 3) }));
    await add('propose_draft (contato novo)', proposeDraftHandler(stub({ propose_draft: queued }), { chat: 'Ana Exemplo', text: pick(TEXTS, 5), new_chat: true }));
    const number = '+447700900123';
    await add('propose_draft (número novo, salvar)', proposeDraftHandler(
      stub({ propose_draft: { ...queued, chat: number } }), { chat: number, text: pick(TEXTS, 5), new_number: true, save_contact: 'Fulana Teste Dentista' },
    ));
    await add('lookup_number', lookupNumberHandler(
      stub({ lookup_number: { number, profile: { title: 'Fulana Teste', subtitle: 'Recado inventado' } } }), { number }, new ShownNumbers(),
    ));
    const waited = { chat: 'Ana Exemplo', count: 3, messages: TEXTS.slice(0, 3).map((preview, i) => ({ time: clock(i), preview })), stop: 'quiet' };
    const waiting = (result: object) => waitForMessageHandler({ wait: async () => ({ ok: true, result }) } as unknown as BridgeClient, { chat: 'Ana Exemplo' }, { knowsChat: async () => true });
    await add('wait_for_message (3)', waiting(waited));
    await add('wait_for_message (prazo)', waiting({ chat: 'Ana Exemplo', count: 0, messages: [], stop: 'deadline' }));
    // Sessão 1.9: um aviso com uma conversa nomeada e outra não, e o maior que a bridge manda (20 conversas, 30 prévias).
    const followed = (chats: object[], over: object = {}) => followHandler(
      { follow: async () => ({ ok: true, result: { chats, stop: 'notice', by: ['Ana Exemplo'], states: [], ...over } }) } as unknown as BridgeClient, { chats: ['Ana Exemplo'], any: true }, { knowsChat: async () => true },
    );
    const { messages: seq } = waited;
    const inbox = (i: number, n: number) => ({ chat: chatName(i), named: i === 0, count: n, messages: seq.slice(0, n), stop: 'quiet' });
    await add('wait_for_message (acompanhar, 2 conversas)', followed([inbox(0, 3), inbox(1, 1)]));
    await add('wait_for_message (acompanhar, o maior)', followed(Array.from({ length: 20 }, (_, i) => inbox(i, i < 10 ? 2 : 1)), {
      more: { chats: 5, messages: 9 }, nextAt: Date.now(), muted: [{ chat: 'Loja Fictícia Centro', until: Date.now(), count: 40 }],
    }));
    await add('mute_notices', muteNoticesHandler(stub({ mute_notices: { muted: [{ chat: 'Ana Exemplo', until: Date.now(), count: 0 }], ended: [] } }), { chat: 'Ana Exemplo', minutes: 60 }, { knowsChat: async () => true }));
    followMemory.clear();
    waitStates.clear();
    await withStore(async (provider) => {
      const store = (await provider.get())!;
      await add('search_messages (vazia)', searchMessagesHandler(provider, {}));
      store.recordMessages({ chat: 'Ana Exemplo', stop: 'top', messages: messages(100) });
      await add('search_messages (5)', searchMessagesHandler(provider, { limit: 5 }));
      await add('search_messages (30)', searchMessagesHandler(provider, { limit: 30 }));
      await add('search_messages (100)', searchMessagesHandler(provider, { limit: 100 }));
      await add('search_messages (padrão)', searchMessagesHandler(provider, {}));
      store.saveTranscript('Ana Exemplo', message(1).id, { text: pick(TEXTS, 3), language: 'pt', model: 'small' });
      await add('download_audio (transcrição guardada)', downloadAudioHandler(stub({}), { chat: 'Ana Exemplo', message_id: message(1).id, transcribe: true }, audioDeps(provider)));
      await add('propose_reaction', proposeReactionHandler(stub({ propose_draft: queued }), { chat: 'Ana Exemplo', message_id: message(1).id, emoji: '👍' }, async (id) => store.message(id)));
      const target = message(2).id;
      await add('quarantine_message', quarantineMessageHandler(provider, { message_id: target, reason: 'golpe' }), true);
      await add('restore_message (lista de 1)', restoreMessageHandler(provider, {}));
      const codes = new Map<string, string>();
      await add('delete_message (sem confirm)', deleteMessageHandler(provider, { message_id: target }, codes));
      await add('delete_message (confirmado)', deleteMessageHandler(provider, { message_id: target, confirm: codes.get(target)! }, codes), true);
      await add('restore_message', restoreMessageHandler(provider, { message_id: target }), true);
      const direct = message(3).id;
      await deleteMessageHandler(provider, { message_id: direct }, codes);
      await add('delete_message (confirmado, sem quarentena)', deleteMessageHandler(provider, { message_id: direct, confirm: codes.get(direct)! }, codes), true);
    });
    await withStore(async (provider) => {
      const store = (await provider.get())!;
      store.recordChatList({ chats: Array.from({ length: 60 }, (_, i) => ({ ...listItem(i, false), fromMe: undefined, muted: undefined, time: '10/12/2026' })) as ChatListItem[], total: 60, scanned: 60, stop: 'end' });
      for (let i = 0; i < 12; i++) store.tagContact(chatName(i * 5), ['cliente'], []);
      await add('tag_contact', tagContactHandler(provider, { contact: 'Ana Exemplo', add: ['amigo'] }));
      await add('set_contact_note', setContactNoteHandler(provider, { contact: 'Ana Exemplo', note: pick(TEXTS, 3) }));
      await add('list_contacts (50)', listContactsHandler(provider, { limit: 50 }));
      await add('list_contacts (padrão)', listContactsHandler(provider, {}));
      await add('waiting_for_reply (30)', waitingForReplyHandler(provider, { limit: 30 }));
      await add('waiting_for_reply (padrão)', waitingForReplyHandler(provider, {}));
    });
    return out;
  } finally {
    remarkTiming.sleep = sleep;
    remarkedChats.clear();
  }
}
