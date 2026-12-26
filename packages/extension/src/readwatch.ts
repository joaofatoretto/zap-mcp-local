import { Method, foldChatName } from '@zap/shared';
import type { RequestMessage, ResponseMessage } from '@zap/shared';
import type { Heard } from './listening';

/**
 * O que um pedido da bridge que não é passo do painel entrega ao agente (sessão 4.21): de quais conversas ele traz texto de terceiros. A escuta é
 * contada à parte (watchhub.ts), e o que o MCP lê no banco local vem dito na proposta (exposure). Módulo puro.
 */

/** Não trazem mensagem, prévia nem perfil de ninguém: respostas do próprio Zap, estrutura mascarada, ou só o nome que o agente já pediu. */
const HARMLESS: ReadonlySet<string> = new Set<string>([
  Method.ping, Method.dom_probe, Method.menu_probe, Method.search_probe, Method.reload_extension, Method.wake_tab, Method.propose_draft, Method.list_drafts,
  Method.accept_draft, Method.discard_draft, Method.send_draft, Method.list_sends, Method.clear_draft, Method.cancel_quote, Method.mark_unread, Method.mark_read,
  Method.open_self_chat, Method.open_contact, Method.check_new_chat, Method.open_number, Method.save_contact, Method.watch_start, Method.watch_list_start,
  Method.watch_stop, Method.mute_notices,
]);
/** Trazem o conteúdo de uma conversa só, que o resultado (ou o pedido) nomeia. */
const ONE_CHAT: ReadonlySet<string> = new Set<string>([Method.open_chat, Method.read_messages, Method.type_draft, Method.quote_message, Method.download_audio]);

const nameIn = (v: unknown): string | undefined => {
  const o = (typeof v === 'object' && v !== null ? v : {}) as { chat?: unknown; name?: unknown };
  return typeof o.chat === 'string' ? o.chat : typeof o.name === 'string' ? o.name : undefined;
};

/**
 * O que um pedido entregou, e a conta das homônimas: um nome não é uma conversa. Só vale como a conversa daquele nome a que o content script viu sozinha
 * na lista (sole), sem index, e que nenhum pedido mostrou ter outra igual; senão, conta como qualquer uma. Um método que não está em nenhuma das listas
 * também.
 */
export function createReadWatch(): { read(req: Pick<RequestMessage, 'method' | 'params' | 'panel'>, res: ResponseMessage, sole: boolean): Heard | null } {
  /** Nomes (foldChatName) que a lista mostrou repetidos, ou que um pedido abriu pela posição. */
  const twins = new Set<string>();
  return {
    read(req, res, sole) {
      const index = (req.params as { index?: unknown } | undefined)?.index;
      const asked = nameIn(req.params);
      if (index !== undefined && asked !== undefined) twins.add(foldChatName(asked));
      if (!res.ok || HARMLESS.has(req.method)) return null;
      if (req.method === Method.list_chats) {
        const names = ((res.result as { chats?: { name?: unknown }[] } | undefined)?.chats ?? []).flatMap((c) => (typeof c?.name === 'string' ? [foldChatName(c.name)] : []));
        names.forEach((n, i) => names.indexOf(n) !== i && twins.add(n));
      }
      if (req.panel === true) return null;
      const name = ONE_CHAT.has(req.method) && index === undefined && sole ? nameIn(res.result) ?? asked : undefined;
      return name === undefined || twins.has(foldChatName(name)) ? { any: true, chats: [] } : { any: false, chats: [name] };
    },
  };
}

/** A última mensagem da conversa, de uma leitura que foi até o fim dela. */
export function lastRead(req: Pick<RequestMessage, 'method' | 'params' | 'panel'>, res: ResponseMessage): { chat: string; lastId: string } | null {
  if (req.panel === true || req.method !== Method.read_messages || !res.ok) return null;
  const r = res.result as { chat?: unknown; messages?: { id?: unknown }[]; notAtBottom?: unknown; unreadBelow?: unknown } | undefined;
  const lastId = r?.messages?.at(-1)?.id;
  if ((req.params as { before?: unknown } | undefined)?.before !== undefined || r?.notAtBottom || r?.unreadBelow) return null;
  return typeof r?.chat === 'string' && typeof lastId === 'string' ? { chat: r.chat, lastId } : null;
}
