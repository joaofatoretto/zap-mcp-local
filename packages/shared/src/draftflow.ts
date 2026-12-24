// Fluxo do rascunho (sessões 2.1, 2.4 e 2.3): abrir a conversa, citar a mensagem (com quote), digitar e, se a digitação falhar sem
// ter digitado nada, cancelar a citação que nós criamos. Um só fluxo para o draft_reply do MCP e para o aceite do painel (que a
// bridge roda): quem chama passa o rpc (cada passo é um RPC à extensão) e formata o resultado. Uma falha depois de abrir a conversa
// traz opened (sessão 2.5), para quem chama devolver a marca de não lida (remarkflow.ts). Sem dependências de Node.
import {
  chatNameKey, checkNewChatResultSchema, contactNameSchema, draftTextSchema, e164Schema, foldChatName, messageIdSchema, numberProfileSchema,
  openNumberResultSchema, phoneDigits, sameChatName, samePhone,
} from './index';
import type {
  DraftFlowOutcome, ErrorCodeValue, NumberProfile, OpenChatResult, ProtocolError, QuoteFingerprint, QuoteMessageResult, RpcResponse,
  TypeDraftResult,
} from './index';

/** Um RPC à extensão. Pode lançar (no MCP, BridgeError: a bridge caiu ou não respondeu): vira falha com thrown. */
export type DraftRpc = (method: string, params: unknown) => Promise<RpcResponse>;

export interface DraftFlowArgs {
  chat: string;
  index?: number | undefined;
  text: string;
  /** id da mensagem a citar. */
  quote?: string | undefined;
  /** Sessão 2.7: os emoticons podem virar emoji; ausente, o type_draft deixa a caixa com o texto literal. */
  emojiConversion?: true | undefined;
  /** Só o draft_reply do MCP (com autorização explícita do usuário); o aceite do painel nunca passa. */
  allowUnread?: boolean | undefined;
  /**
   * Sessão 2.5, só o aceite do painel: o open_chat abre também uma conversa só marcada como não lida (a bolinha, sem contagem); quem
   * chama devolve a marca no fim (opened.wasUnread). Vai só ao open_chat (o quote_message e o type_draft continuam recusando não
   * lidas abaixo da tela). Ignorado com newChat.
   */
  allowMarked?: true | undefined;
  /**
   * Sessão 4.2: chat é um contato salvo (pelo nome que o usuário deu); a conversa é aberta com open_contact (pesquisa do painel
   * "Nova conversa") em vez do open_chat, depois do check_new_chat (sessão 4.6: o nome pela pesquisa da lista, sem clicar; uma
   * conversa com esse nome não lida: CHAT_UNREAD, nada aberto). Sem index, quote nem allowUnread.
   */
  newChat?: true | undefined;
  /**
   * Sessão 4.1, só o envio aprovado (runSendFlow): a conversa tem que estar lida. Vai ao open_chat (nunca ao open_contact), que no
   * atalho "já aberta" confere a linha da conversa na lista em vez de aceitar sem vê-la; e, depois de abrir, um opened com unreadRow
   * ou wasUnread (defesa em profundidade: o open_chat sem allowUnread nem allowMarked não os devolve) para o fluxo com CHAT_UNREAD
   * antes de citar e digitar.
   */
  verifyRow?: true | undefined;
  /**
   * Sessão 4.3: chat é um número não salvo na forma canônica (e164Schema), que o usuário deu e confirmou depois do lookup_number. A
   * conversa é aberta com check_new_chat {number} (uma conversa com esse número não lida: CHAT_UNREAD, nada aberto) e open_number
   * {number, profile} (só clica se o WhatsApp ainda mostrar o perfil confirmado). Sem index, quote, allowUnread, allowMarked, newChat
   * nem verifyRow, e com profile.
   */
  newNumber?: true | undefined;
  /** Sessão 4.3, só com newNumber: o perfil que o usuário confirmou (o do rascunho na fila, anexado pelo service worker). */
  profile?: NumberProfile | undefined;
}

/** Conversa nova: a conferência pela pesquisa (check_new_chat) ficou sem resposta. */
export const CHECK_UNKNOWN_SENTENCE =
  'Nada foi digitado; confira se a caixa de pesquisa da lista do WhatsApp ficou vazia.';

/**
 * Número novo: o cabeçalho aberto pelo open_number não tem o número nem o título do perfil confirmado, e o open_number não diz que
 * conferiu o número nos dados do contato (verifiedBy).
 */
export const NUMBER_OPENED_MISMATCH_MESSAGE =
  'A conversa aberta não mostra o número nem o perfil confirmados: o fluxo parou antes de digitar; nada foi digitado nem enviado.';

/** O fluxo com verifyRow abriu (ou achou aberta) uma conversa com não lidas: para antes de citar e digitar. */
export const VERIFY_ROW_UNREAD_MESSAGE =
  'A conversa tem mensagens não lidas (a linha dela na lista mostra não lida): o fluxo parou antes de citar e digitar; nada foi digitado nem enviado.';

/**
 * Fim da mensagem do DRAFT_INTERRUPTED quando a extensão apagou o que tinha digitado (sessão 4.5: a caixa tinha exatamente o nosso
 * texto e ficou vazia). Com ele, o fluxo não diz que o texto pode ter ficado na caixa.
 */
export const DRAFT_TYPED_CLEARED = 'O que eu tinha digitado foi apagado: a caixa de texto ficou vazia.';

/** A falha do type_draft diz que o que foi digitado já foi apagado. */
export function typedCleared(error: ProtocolError): boolean {
  return error.code === 'DRAFT_INTERRUPTED' && error.message.includes(DRAFT_TYPED_CLEARED);
}

type DraftFailure = Extract<DraftFlowOutcome, { ok: false }>;

// Literais (e não ErrorCode.X): index.ts reexporta este módulo e pode ainda não ter terminado de carregar quando ele é avaliado.
/** Sem resposta da extensão: não dá para saber como o passo terminou. */
const UNKNOWN_CODES: ReadonlySet<string> = new Set<ErrorCodeValue>(['TIMEOUT', 'EXTENSION_DISCONNECTED']);
/** Códigos do type_draft em que algo pode ter sido digitado (a citação não pode ser cancelada sem olhar). */
const MAYBE_TYPED_CODES: ReadonlySet<string> = new Set<ErrorCodeValue>(['DRAFT_INTERRUPTED', 'TIMEOUT', 'EXTENSION_DISCONNECTED']);

/** Um erro lançado pelo rpc como erro do protocolo: com code (BridgeError), ele e a mensagem; sem, INTERNAL. */
export function thrownError(err: unknown): ProtocolError {
  const e = err as { code?: unknown; message?: unknown } | null | undefined;
  if (e && typeof e === 'object' && typeof e.code === 'string') return { code: e.code, message: String(e.message) };
  return { code: 'INTERNAL', message: 'Erro inesperado: ' + (e && typeof e === 'object' ? String(e.message) : String(err)) };
}

type Step = { ok: true; result: unknown } | { ok: false; error: ProtocolError; thrown?: true };

/**
 * Roda o fluxo do rascunho e diz como terminou (draftFlowOutcomeSchema). Nunca envia nada. O texto é conferido antes de abrir a
 * conversa (BAD_REQUEST, sem repetir o texto); quem chama pode conferir antes com mensagens próprias. Com quote, cita a mensagem
 * (quote_message) antes de digitar; se o type_draft falhar sem ter digitado (nem DRAFT_INTERRUPTED nem sem resposta), cancela a
 * citação que criamos (não a que já estava lá, alreadyQuoted) com a impressão digital dela.
 */
export async function runDraftFlow(rpc: DraftRpc, args: DraftFlowArgs): Promise<DraftFlowOutcome> {
  const fail = (stage: DraftFailure['stage'], error: ProtocolError, extra: Partial<Omit<DraftFailure, 'ok' | 'stage' | 'error'>> = {}): DraftFailure =>
    ({ ok: false, stage, error, quote: 'none', ...extra });
  if (!draftTextSchema.safeParse(args.text).success) {
    return fail('open', {
      code: 'BAD_REQUEST',
      message: 'Texto inválido para o rascunho (1 a 4000 caracteres, não vazio, sem caracteres de controle como tab). Nada foi aberto nem digitado.',
    });
  }
  if (args.quote !== undefined && !messageIdSchema.safeParse(args.quote).success) {
    return fail('open', { code: 'BAD_REQUEST', message: 'quote inválido (o id de uma mensagem como o read_messages devolve). Nada foi aberto nem digitado.' });
  }
  if (args.newNumber === true) {
    // As mensagens nunca repetem o número.
    if (
      args.index !== undefined || args.quote !== undefined || args.allowUnread !== undefined || args.allowMarked !== undefined ||
      args.newChat !== undefined || args.verifyRow !== undefined
    ) {
      return fail('open', {
        code: 'BAD_REQUEST',
        message: 'Conversa nova com número: sem index, quote, allowUnread, allowMarked, newChat nem verifyRow. Nada foi aberto nem digitado.',
      });
    }
    if (!e164Schema.safeParse(args.chat).success) {
      return fail('open', {
        code: 'BAD_REQUEST',
        message: 'Número inválido para conversa nova (forma canônica: + e 8 a 15 dígitos, com o código do país). Nada foi aberto nem digitado.',
      });
    }
    if (!numberProfileSchema.safeParse(args.profile).success) {
      return fail('open', { code: 'BAD_REQUEST', message: 'Conversa nova com número sem o perfil conferido. Nada foi aberto nem digitado.' });
    }
  } else if (args.profile !== undefined) {
    return fail('open', { code: 'BAD_REQUEST', message: 'profile só vale numa conversa nova com número. Nada foi aberto nem digitado.' });
  }
  if (args.newChat === true) {
    if (args.index !== undefined || args.quote !== undefined || args.allowUnread !== undefined) {
      return fail('open', { code: 'BAD_REQUEST', message: 'Conversa nova com contato: sem index, quote nem allowUnread. Nada foi aberto nem digitado.' });
    }
    if (!contactNameSchema.safeParse(args.chat).success) {
      return fail('open', {
        code: 'BAD_REQUEST',
        message: 'Nome de contato inválido para conversa nova (sem @, sem forma de telefone, no máximo 5 dígitos e 100 caracteres). Nada foi aberto nem digitado.',
      });
    }
  }
  const step = async (method: string, params: unknown): Promise<Step> => {
    try {
      const r = await rpc(method, params);
      return r.ok ? { ok: true, result: r.result } : { ok: false, error: r.error };
    } catch (err) {
      return { ok: false, error: thrownError(err), thrown: true };
    }
  };
  const thrown = (s: { thrown?: true }) => (s.thrown ? { thrown: true as const } : {});
  const allow = args.allowUnread === undefined ? {} : { allowUnread: args.allowUnread };

  const fresh = args.newChat === true || args.newNumber === true;
  /** Sessão 4.16: a conversa com o contato já existia, e o check_new_chat a abriu dali mesmo. */
  let found: OpenChatResult | undefined;
  if (fresh) {
    // Conversa nova (sessões 4.2 e 4.6; com número, 4.3): o open_contact só vê as não lidas de uma conversa que já existe se a
    // linha dela estiver montada na lista (cerca de uma tela), e o clique no contato abriria uma conversa com não lidas fora da tela. Antes dele, o
    // check_new_chat procura o nome pela pesquisa da lista, sem clicar em nada, e sempre a limpa: uma conversa com esse nome não lida
    // (em qualquer posição da lista) para o fluxo com CHAT_UNREAD; homônimas ou resultados que não dá para conferir inteiros, com
    // CHAT_AMBIGUOUS; aba em segundo plano, pesquisa com texto do usuário ou sem resultados a tempo, com o erro dele. Falha fechada:
    // sem a resposta certa, nada é aberto. Nenhuma: segue para o open_contact. Sessão 4.16 (open): uma lida, só ela com o nome e de uma
    // pessoa (não um grupo), ele já a abre dos resultados, com uma pesquisa só; sem essa certeza, segue para o open_contact como antes.
    // Com número (sessão 4.3), a mesma conferência: a pesquisa da lista com o número canônico, as linhas casadas pelos dígitos ou,
    // com um título de perfil que não é um número (uma conta comercial), também pelo título confirmado; e, pela pesquisa do número,
    // qualquer conversa não lida fora de "Mensagens" para o fluxo (falha fechada).
    const c = await step(
      'check_new_chat',
      args.newNumber === true ? { number: args.chat, title: (args.profile as NumberProfile).title } : { name: args.chat, open: true },
    );
    if (!c.ok) {
      // Sem resposta, a conferência pode ter ficado no meio: o que pode ter sobrado é o nome na pesquisa da lista (nada foi aberto).
      const unknown = c.thrown === true || UNKNOWN_CODES.has(c.error.code);
      return fail('open', unknown ? { ...c.error, message: c.error.message + ' ' + CHECK_UNKNOWN_SENTENCE } : c.error, thrown(c));
    }
    const checked = checkNewChatResultSchema.safeParse(c.result);
    if (!checked.success) {
      return fail('open', {
        code: 'INVALID_RESPONSE',
        message: 'A conferência das conversas não lidas pela pesquisa veio fora do formato: não dá para saber se a conversa já existe com não lidas. Nada foi aberto nem digitado.',
      });
    }
    if (args.newChat === true && checked.data.chat !== undefined) {
      const { chat, opened = false, tabHidden } = checked.data;
      found = { name: chat, opened, ...(tabHidden ? { tabHidden } : {}) };
      // Defesa em profundidade: o check_new_chat já confere o nome.
      if (foldChatName(chat) !== foldChatName(args.chat)) {
        return fail('open', { code: 'CHAT_MISMATCH', message: 'A conversa aberta não tem o nome do contato: nada foi digitado.' }, { opened: found });
      }
    }
  }
  const o: Step = found !== undefined
    ? { ok: true, result: found }
    : args.newNumber === true
    ? await step('open_number', { number: args.chat, profile: args.profile })
    : args.newChat === true
    ? await step('open_contact', { name: args.chat })
    : await step('open_chat', {
      name: args.chat,
      ...(args.index === undefined ? {} : { index: args.index }),
      ...allow,
      ...(args.allowMarked === true ? { allowMarked: true } : {}),
      ...(args.verifyRow === true ? { verifyRow: true } : {}),
    });
  if (!o.ok) return fail('open', o.error, thrown(o));
  if (args.newNumber === true) {
    // Falha fechada: um resultado fora do formato não diz o que foi aberto (nada é digitado).
    const on = openNumberResultSchema.safeParse(o.result);
    if (!on.success) {
      return fail('open', {
        code: 'INVALID_RESPONSE',
        message: 'A abertura da conversa com o número veio fora do formato: não dá para saber qual conversa ficou aberta. Nada foi digitado.',
      });
    }
    // Defesa em profundidade (o open_number já confere): o cabeçalho tem o número (os mesmos dígitos) ou o título do perfil confirmado;
    // ou (sessão 4.9, uma conta comercial com o nome da empresa no cabeçalho) o open_number diz que conferiu o número nos dados do
    // contato, e então o nome que ele devolveu é a conversa (o type_draft digita nela, como hoje).
    const name = on.data.name;
    // Revisão da sessão 4.9: um nome com forma de telefone nunca vale por aqui (com os dígitos certos, o samePhone já aceita).
    const verified = on.data.verifiedBy === 'contact_info' && chatNameKey(name) !== '' && phoneDigits(name) === null;
    if (!samePhone(name, args.chat) && !sameChatName(name, (args.profile as NumberProfile).title) && !verified) {
      return fail('open', { code: 'CHAT_MISMATCH', message: NUMBER_OPENED_MISMATCH_MESSAGE }, { opened: o.result as OpenChatResult });
    }
  }
  const opened = o.result as OpenChatResult;
  if (args.verifyRow === true && (opened.unreadRow === true || opened.wasUnread === true)) {
    return fail('open', { code: 'CHAT_UNREAD', message: VERIFY_ROW_UNREAD_MESSAGE }, { opened });
  }
  // Daqui em diante a conversa já foi aberta: toda falha leva opened (quem chama pode precisar devolver a marca de não lida).
  const failOpened = (stage: 'quote' | 'type', error: ProtocolError, extra: Partial<Omit<DraftFailure, 'ok' | 'stage' | 'error'>> = {}): DraftFailure =>
    fail(stage, error, { ...extra, opened });

  // Com quote: cita a mensagem antes de digitar. created: fomos nós que pusemos a citação na caixa (não alreadyQuoted).
  let created = false;
  let fingerprint: QuoteFingerprint = {};
  if (args.quote !== undefined) {
    const q = await step('quote_message', { chat: opened.name, id: args.quote, ...allow });
    if (!q.ok) {
      // Sem resposta, ou QUOTE_LEFT_PENDING: uma citação nossa pode ter ficado na caixa.
      if (q.thrown || UNKNOWN_CODES.has(q.error.code)) return failOpened('quote', q.error, { unknown: true, ...thrown(q), quote: 'maybe_left' });
      if (q.error.code === 'QUOTE_LEFT_PENDING') return failOpened('quote', q.error, { quote: 'maybe_left' });
      return failOpened('quote', q.error);
    }
    const quoted = q.result as QuoteMessageResult;
    created = quoted.alreadyQuoted !== true;
    const { id: _id, ...rest } = quoted.quoting;
    fingerprint = rest;
  }

  const t = await step('type_draft', {
    chat: opened.name,
    text: args.text,
    ...allow,
    ...(args.quote === undefined ? {} : { quote: args.quote }),
    ...(args.emojiConversion === true ? { emojiConversion: true } : {}),
  });
  if (!t.ok) {
    // A digitação pode ter deixado texto na caixa: a citação que criamos fica (o texto pode estar com ela).
    const kept = created ? ('kept' as const) : ('none' as const);
    if (t.thrown || UNKNOWN_CODES.has(t.error.code)) return failOpened('type', t.error, { unknown: true, ...thrown(t), quote: kept });
    // Sessão 4.5: um DRAFT_INTERRUPTED em que a extensão já apagou o que digitou (a caixa ficou vazia) segue como "falhou sem digitar":
    // a citação que criamos é cancelada (senão a faixa ficaria sozinha na caixa).
    if (MAYBE_TYPED_CODES.has(t.error.code) && !typedCleared(t.error)) return failOpened('type', t.error, { quote: kept });
    if (!created || args.quote === undefined) return failOpened('type', t.error);
    // Falhou sem digitar nada: tira a citação que nós criamos. A impressão digital (quoting sem o id) deixa a limpeza funcionar
    // mesmo se a mensagem saiu da tela.
    const c = await step('cancel_quote', { chat: opened.name, id: args.quote, quoting: fingerprint });
    return c.ok ? failOpened('type', t.error, { quote: 'cancelled' }) : failOpened('type', t.error, { quote: 'left', quoteCleanupError: c.error });
  }
  return { ok: true, opened, typed: t.result as TypeDraftResult };
}
