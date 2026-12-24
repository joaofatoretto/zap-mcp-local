// De onde vieram os dados de um rascunho (sessão 4.17): cada chave Pix, telefone, e-mail ou link do texto é procurado nas mensagens recebidas
// que o banco local guarda, para o cartão do painel avisar. Só leitura do banco; nada vai para logs.
import { CHAT_NAME_MAX, DATA_ORIGINS_MAX, chatNameKey, dataMatcher, findTextData, foldChatName, prepareText, samePhone } from '@zap/shared';
import type { DataOrigin, DataOrigins } from '@zap/shared';
import type { MessageStore, ReceivedText, StoreProvider } from './store';

/** A conversa do rascunho, como vai no propose_draft (newNumber: chat é o número canônico). */
export interface OriginTarget {
  chat: string;
  newNumber?: boolean;
}
/** De onde vieram os dados dos textos de um rascunho; undefined: os textos não têm nenhum. */
export type OriginLookup = (texts: readonly string[], target: OriginTarget) => Promise<DataOrigins | undefined>;

/** Diz se um nome de conversa do banco é o da conversa do rascunho. */
function chatTest(store: MessageStore, target: OriginTarget): (chat: string) => boolean {
  if (target.newNumber) return (chat) => samePhone(chat, target.chat);
  const key = chatNameKey(target.chat);
  const named = store.chatsNamed(target.chat);
  // O nome igual; sem nenhuma conversa com ele, a única que só difere em maiúsculas ou acentos (o open_chat também a aceita).
  if (named.length === 1 && chatNameKey(named[0]!) !== key) return (chat) => foldChatName(chat) === foldChatName(target.chat);
  return (chat) => chatNameKey(chat) === key;
}

export function findOrigins(store: MessageStore, texts: readonly string[], target: OriginTarget): DataOrigins | undefined {
  const data = new Map(texts.flatMap((t) => findTextData(t)).map((d) => [d.key, d] as const));
  if (data.size === 0) return undefined;
  const isHere = chatTest(store, target);
  const wanted = [...data.values()].slice(0, DATA_ORIGINS_MAX).map((d) => ({ key: d.key, matches: dataMatcher(d), here: false, hit: undefined as ReceivedText | undefined }));
  store.eachReceived((m) => {
    const text = prepareText(m.text, m.voice);
    for (const w of wanted) {
      if (!w.matches(text)) continue;
      const here = isHere(m.chat);
      // Nesta conversa vale mais que em outra; entre as iguais, a mais nova.
      if (w.hit && (w.here !== here ? w.here : (m.sentAt ?? '') <= (w.hit.sentAt ?? ''))) continue;
      w.here = here;
      w.hit = m;
    }
  });
  return {
    checked: true,
    items: wanted.map(({ key, here, hit }): DataOrigin => {
      if (!hit) return { key, from: 'none' };
      const where = { ...(hit.voice ? { voice: true as const } : {}), ...(hit.preview ? { preview: true as const } : {}) };
      if (here) return { key, from: 'here', ...where };
      const chat = hit.chat.slice(0, CHAT_NAME_MAX);
      const date = hit.sentAt?.slice(0, 10);
      return {
        key, from: 'other', ...(chat ? { chat } : {}), ...(hit.author && hit.author !== hit.chat ? { author: hit.author.slice(0, CHAT_NAME_MAX) } : {}),
        ...(date ? { date } : {}), ...where,
      };
    }),
  };
}

/** Nunca lança: sem o banco (desligado, não abriu ou falhou), o cartão diz que não deu para conferir. */
export function createOriginLookup(provider: StoreProvider): OriginLookup {
  return async (texts, target) => {
    if (!texts.some((t) => findTextData(t).length > 0)) return undefined;
    try {
      const store = await provider.get();
      if (store) return findOrigins(store, texts, target);
    } catch (err) {
      provider.warn('conferir os dados do rascunho', err);
    }
    return { checked: false };
  };
}
