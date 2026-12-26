// Grava no banco local (sessão 3.1) o que as tools já leem, sem mudar as tools: um BridgeClient que, depois de cada RPC
// list_chats ou read_messages que deu certo, valida o resultado e o guarda. Qualquer falha do banco é engolida (aviso no stderr,
// uma vez por operação, sem conteúdo) e a resposta volta intacta (o mesmo objeto), a não ser pelo conteúdo das mensagens escondidas.
import { randomUUID } from 'node:crypto';
import type { FollowParams, FollowResult, ListChatsResult, RpcResponse, WaitParams, WaitedMessage } from '@zap/shared';
import { chatNameKey, listChatsResultSchema, readMessagesResultSchema } from '@zap/shared';
import { BridgeClient } from './client';
import type { BridgeClientOptions, CallScope, WaitHooks, WaitReply } from './client';
import type { StoreProvider } from './store';

export class RecordingBridgeClient extends BridgeClient {
  constructor(
    private readonly clientOptions: BridgeClientOptions,
    readonly store: StoreProvider,
    call?: CallScope,
  ) {
    super(clientOptions, call);
  }

  /** Como BridgeClient.forCall (um UUID novo por chamada de tool), gravando do mesmo jeito. */
  override forCall(tool: string): RecordingBridgeClient {
    return new RecordingBridgeClient(this.clientOptions, this.store, { id: randomUUID(), tool });
  }

  override async rpc(method: string, params?: unknown): Promise<RpcResponse> {
    const r = await super.rpc(method, params);
    if (r.ok && (method === 'list_chats' || method === 'read_messages')) await this.record(method, r.result, params);
    if (r.ok && method === 'read_messages') return this.masked(r);
    return r.ok && method === 'list_chats' ? this.maskedList(r) : r;
  }

  /** Sessão 1.8: as prévias de uma espera saem da mesma linha da lista, então valem as mesmas regras do maskedList. */
  override async wait(params: WaitParams, hooks?: WaitHooks): Promise<WaitReply> {
    const r = await super.wait(params, hooks);
    if (!r.ok) return r;
    const [masked] = await this.maskedPreviews([r.result]);
    return masked === r.result ? r : { ...r, result: masked! };
  }

  /** Sessão 1.9: o mesmo, em cada conversa do aviso. */
  override async follow(params: FollowParams, hooks?: WaitHooks): Promise<WaitReply<FollowResult>> {
    const r = await super.follow(params, hooks);
    return r.ok ? { ...r, result: { ...r.result, chats: await this.maskedPreviews(r.result.chats) } } : r;
  }

  private async maskedPreviews<T extends { chat: string; messages: WaitedMessage[] }>(list: T[]): Promise<T[]> {
    if (list.every((c) => c.messages.length === 0)) return list;
    try {
      const store = await this.store.get();
      if (!store) return list;
      return list.map((c) => {
        const rows = c.messages.map((m) => ({ name: c.chat, ...m }));
        const { chats } = store.maskChatList({ chats: rows, total: null, scanned: rows.length, stop: 'limit' });
        return chats === rows ? c : { ...c, messages: chats.map(({ name: _name, ...m }) => m) };
      });
    } catch (err) {
      this.store.warn('esconder mensagens da espera', err);
      return list;
    }
  }

  /** Sessão 3.5: a lista sem a prévia das mensagens escondidas, com as mesmas regras do masked. As outras linhas ficam como vieram. */
  private async maskedList(r: Extract<RpcResponse, { ok: true }>): Promise<RpcResponse> {
    try {
      const store = await this.store.get();
      const parsed = store ? listChatsResultSchema.safeParse(r.result) : undefined;
      if (!store || !parsed?.success) return r;
      const { chats } = store.maskChatList(parsed.data);
      if (chats === parsed.data.chats) return r;
      const raw = r.result as ListChatsResult;
      return { ...r, result: { ...raw, chats: raw.chats.map((c, i) => (chats[i] === parsed.data.chats[i] ? c : chats[i])) } };
    } catch (err) {
      this.store.warn('esconder mensagens da lista', err);
      return r;
    }
  }

  /**
   * Sessão 3.4: a leitura sem o conteúdo das mensagens escondidas. Sem banco, ou com uma falha dele, a resposta passa como veio: o banco
   * nunca faz uma leitura falhar.
   */
  private async masked(r: Extract<RpcResponse, { ok: true }>): Promise<RpcResponse> {
    try {
      const store = await this.store.get();
      const parsed = store ? readMessagesResultSchema.safeParse(r.result) : undefined;
      if (!store || !parsed?.success) return r;
      const result = store.maskHidden(parsed.data);
      return result === parsed.data ? r : { ...r, result: { ...(r.result as object), messages: result.messages } };
    } catch (err) {
      this.store.warn('esconder mensagens da leitura', err);
      return r;
    }
  }

  /** Nunca lança: o banco é um extra e não pode fazer uma leitura falhar nem mudar a resposta dela. */
  private async record(method: 'list_chats' | 'read_messages', result: unknown, params: unknown): Promise<void> {
    try {
      const store = await this.store.get();
      if (!store) return;
      if (method === 'list_chats') {
        const parsed = listChatsResultSchema.safeParse(result);
        if (!parsed.success) return this.store.warn('gravar list_chats', { code: 'FORMATO_INESPERADO' });
        store.recordChatList(parsed.data);
      } else {
        const parsed = readMessagesResultSchema.safeParse(result);
        if (!parsed.success) return this.store.warn('gravar read_messages', { code: 'FORMATO_INESPERADO' });
        // Sessão 4.5: cabeçalho ilegível (o read_messages devolve chat ''): não grava nada, nem uma conversa sem nome.
        if (chatNameKey(parsed.data.chat) === '') return this.store.warn('gravar read_messages', { code: 'SEM_CONVERSA' });
        // Com before, a leitura subiu no histórico: a última mensagem dela não é a mais nova da conversa.
        const before = typeof (params as { before?: unknown } | null | undefined)?.before === 'string';
        store.recordMessages(parsed.data, { before });
      }
    } catch (err) {
      this.store.warn('gravar ' + method, err);
    }
  }
}
