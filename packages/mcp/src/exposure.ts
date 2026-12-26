// O que o MCP já entregou ao agente do banco local (sessão 4.21), sem passar pela extensão: ela conta sozinha o que passa por ela, e o propose_draft lhe
// diz o resto. Um estranho que escreve pode induzir o agente, então as conversas em Confiança pedem o clique por um tempo depois de ele ler outras. Só
// nomes de conversas, só na memória deste processo: outro MCP, ou este reiniciado, não sabe do que veio antes.
import { AUTO_EXPOSURE_MS, CHAT_NAME_MAX, EXPOSURE_CHATS_MAX } from '@zap/shared';
import type { DraftExposure } from '@zap/shared';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from './tools';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** As conversas de quem é o conteúdo delimitado de uma resposta; null: não dá para dizer (conta como qualquer uma); []: nenhum conteúdo. */
export function chatsIn(result: CallToolResult): string[] | null {
  const block = result.content.map((c) => (c.type === 'text' ? c.text : '')).find((t) => t.includes(UNTRUSTED_OPEN));
  if (block === undefined) return [];
  let value: unknown;
  try {
    value = JSON.parse(block.slice(block.lastIndexOf(UNTRUSTED_OPEN) + UNTRUSTED_OPEN.length, block.lastIndexOf(UNTRUSTED_CLOSE)));
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  // Só o contato que o próprio agente nomeou (etiqueta, nota).
  if (typeof value.contact === 'string') return [];
  const list = Array.isArray(value.messages) ? value.messages : Array.isArray(value.chats) ? value.chats : Array.isArray(value.contacts) ? value.contacts : [value];
  const chats = new Set<string>();
  for (const item of list as unknown[]) {
    if (!isRecord(item) || typeof item.chat !== 'string' || item.chat === '' || item.chat.length > CHAT_NAME_MAX) return null;
    chats.add(item.chat);
  }
  return [...chats];
}

export class ReadLedger {
  private readonly at = new Map<string, number>();
  private anyAt: number | undefined;

  constructor(private readonly now: () => number = Date.now) {}

  /** Conta o que esta resposta entrega, e a devolve igual. */
  note(result: CallToolResult): CallToolResult {
    const chats = chatsIn(result);
    if (chats === null) this.anyAt = this.now();
    else for (const c of chats) this.at.set(c, this.now());
    return result;
  }

  recent(): DraftExposure {
    const fresh = (at: number): boolean => this.now() - at < AUTO_EXPOSURE_MS;
    for (const [chat, at] of this.at) if (!fresh(at)) this.at.delete(chat);
    const chats = [...this.at.keys()];
    const any = (this.anyAt !== undefined && fresh(this.anyAt)) || chats.length > EXPOSURE_CHATS_MAX;
    return { ...(any ? { any: true as const } : {}), chats: chats.slice(0, EXPOSURE_CHATS_MAX) };
  }
}
