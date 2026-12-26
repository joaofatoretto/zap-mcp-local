import {
  AUTO_FIRST_DELAY_MAX_MS, AUTO_FIRST_DELAY_MIN_MS, AUTO_QUEUE_MAX, SEQUENCE_MAX_MESSAGES, SEQUENCE_PAUSE_EXTRA_MAX_MS, SEQUENCE_PAUSE_MAX_MS, SEQUENCE_PAUSE_MIN_MS, SEQUENCE_PAUSE_PER_CHAR_MS, SEQUENCE_RATE_WAITS_MAX,
  SEQUENCE_RATE_WAIT_MS, draftTextSchema, messageIdSchema,
  ErrorCode, NEW_NUMBER_DAILY_CAP, SYNC_CONTACT_WITH_PHONE_DEFAULT, SEND_APPROVAL_TTL_MS, SEND_DAILY_CAP, SEND_DAY_START_HOUR, SEND_FIRST_DELAY_MAX_MS, SEND_FIRST_DELAY_MIN_MS, SEND_GAP_MAX_MS,
  SEND_GAP_MIN_MS, SEND_HOURLY_CAP, SEND_HOUR_WINDOW_MS, SEND_QUEUE_MAX, SEND_SAME_CHAT_GAP_MAX_MS, SEND_SAME_CHAT_GAP_MIN_MS, SEND_STALE_MS, SEND_STATUSES,
  CHAT_NAME_MAX, REACTION_EMOJIS, chatNameKey, contactNameSchema, phoneDigits, draftIdSchema, draftPayloadSchema, sameChatName, samePhone, saveContactContentParamsSchema, saveContactParamsSchema,
  sendDraftParamsSchema, typedCleared,
} from '@zap/shared';
import type {
  DataOrigins, DraftPayload, ListSendsResult, NumberProfile, ProtocolError, ReactContentParams, ReactionTarget, SaveContactContentParams, SaveContactOutcome, SendDraftContentParams,
  SendStatus, SendSummary,
} from '@zap/shared';
import type { SendReply } from './connection';
import type { TypingEnd } from './typingend';
import {
  CONTACT_FAILURES, CONTACT_WHAT_TO_DO, NEW_CHAT_AMBIGUOUS, NEW_CHAT_AMBIGUOUS_WHAT_TO_DO, NEW_NUMBER_AMBIGUOUS, NEW_NUMBER_UNREAD, NUMBER_FAILURES, parseDeclined, parseSyncContact,
  emojiOf, heldOf, moreOf, originsOf, parseMore, reactionOf, syncOf, textsOf,
} from './drafts';
import type { DraftEntry, DraftQueue, QueueResult } from './drafts';
import { foldName } from './openchat';
import { sameThread } from './autopilot';
import type { AutoGuard, HoldReason } from './autopilot';

/**
 * Fila de envios aprovados no painel (sessão 4.1). Mora no service worker, guardada no chrome.storage.session (só memória: some
 * quando o Chrome fecha); a contagem do dia fica no chrome.storage.local, só com resumos (SHA-256 de um sal local + a chave do nome
 * da conversa) e horas, nunca nomes. Um rascunho só entra aqui pelo clique "Enviar" do painel (sessão 4.5: um clique), com o texto
 * exato que o cartão mostrou; o agendador manda um por vez à bridge, com espera e intervalo aleatórios, tetos rígidos por conversa
 * (SEND_DAILY_CAP por dia, SEND_HOURLY_CAP por hora, que o agendador espera abrir), e para no primeiro erro até o usuário retomar. O send_draft que a bridge manda no fim do
 * fluxo só chega à aba com o bilhete de uso único do envio em andamento (authorize), e o texto vem daqui, nunca do RPC.
 * O texto e o bilhete são dados privados: nada daqui vai para console nem para mensagem de erro. Módulo puro: armazenamento,
 * relógio, sorteio e bilhete são injetados, para testar sem o Chrome.
 */

/** Chave do chrome.storage.session com a fila de envios (o painel reage a ela). */
export const SEND_QUEUE_KEY = 'sendQueue';
/**
 * Chave do chrome.storage.local com a contagem do dia (sessão 4.5, SendCountRecord): {day: 'AAAA-MM-DD' (dia do envio, sendDay: vira às 8h), salt, chats:
 * [{h, at}], extra?}. h é o SHA-256 (hex) do sal + a chave do nome (chatNameKey) de cada conversa que recebeu envio hoje, at a hora em
 * que ela contou na janela de uma hora; nunca o nome. Na virada do dia os resumos são apagados (o sal fica).
 */
export const SEND_COUNT_KEY = 'sendCount';
/** Sessão 4.3: chave do chrome.storage.local com a contagem do dia dos envios a números novos (newNumber), na mesma forma. */
export const NEW_NUMBER_COUNT_KEY = 'newNumberSendCount';

/** Um 'sending' mais velho que isto, que não é o envio deste service worker, sobrou de um service worker que morreu no meio. */
export const STALE_SEND_MS = SEND_STALE_MS;
/** Código local (não vem da bridge): envio que sobrou de um service worker que morreu. */
export const SEND_LOST = 'SEND_LOST';
/** Código local: a aprovação venceu (SEND_APPROVAL_TTL_MS, ou virou o dia) sem a mensagem sair. Não para a fila. */
export const SEND_EXPIRED = 'SEND_EXPIRED';
/** Código local (sessão 4.10): a extensão se recarregou com o envio aprovado e ainda não enviado; a aprovação não sobrevive. Não para a fila. */
export const SEND_RELOADED = 'SEND_RELOADED';
/** Código local: a mensagem saiu (o Enter foi apertado e a caixa esvaziou), mas não apareceu na conversa como esperado. */
export const SEND_UNVERIFIED = 'SEND_UNVERIFIED';

/** Código local: o usuário parou a sequência no meio (sessão 4.13), ou cancelou um envio que não coube nos rascunhos (4.14). Não para a fila. */
export const SEND_STOPPED = 'SEND_STOPPED';

export interface SendEntry {
  id: string;
  chat: string;
  index?: number;
  /** O texto da mensagem da vez: numa sequência, a que sai agora (ou a que falhou). */
  text: string;
  /** Sessão 4.13: as mensagens da sequência depois da vez, na ordem. */
  more?: string[];
  /** Sessão 4.13: as que já saíram, na ordem. Só o painel as mostra; nada daqui sai de novo. */
  sent?: string[];
  /** Sessão 4.13, com sent: o id da última que saiu. A da vez só sai se essa ainda for a última mensagem da conversa. */
  afterId?: string;
  /** Sessão 4.13, com sent, numa conversa nova: o título da conversa aberta; as seguintes a abrem pela lista, e não por "Nova conversa". */
  openedAs?: string;
  /** Sessão 4.13, numa sequência que falhou: não dá para saber se a mensagem da vez saiu. */
  uncertain?: true;
  /** Sessão 4.13: o usuário pediu para parar depois da mensagem que está saindo. */
  stopping?: true;
  /** Sessão 4.13: quantas vezes seguidas a da vez já esperou pelo limite de ritmo. */
  rateWaits?: number;
  quote?: string;
  /**
   * Sessão 2.7: os emoticons podem virar emoji (do rascunho aprovado, como o cartão mostrou). Ausente: literal. O authorize o manda
   * sempre explícito ao content script, que só aperta Enter com a caixa conferida nesse modo.
   */
  emojiConversion?: true;
  /** Sessão 4.12: uma reação (text é o emoji, quote a mensagem). O authorize a manda à aba no lugar do texto. */
  reaction?: ReactionTarget;
  /** Sessão 4.2: conversa nova com um contato salvo (o fluxo abre a conversa com open_contact). Sem index nem quote. */
  newChat?: true;
  /** Sessão 4.3: conversa nova com um número não salvo (chat é o número canônico; check_new_chat {number} e open_number). */
  newNumber?: true;
  /** Sessão 4.3, só com newNumber: o perfil que o usuário confirmou (o da consulta, vindo do rascunho aprovado). */
  profile?: NumberProfile;
  /**
   * Sessão 4.4, só com newNumber: o nome com que o número é salvo como contato depois do envio verificado (do rascunho aprovado; veio
   * de quem propôs, nunca da tela). O save_contact da bridge só chega à aba com o bilhete deste envio (authorizeSave), e o número e o
   * nome vêm daqui.
   */
  saveContact?: string;
  /**
   * Sessão 4.7, só com newNumber e nunca junto de saveContact: o nome proposto que o usuário desmarcou no cartão do rascunho. O envio
   * não salva o contato (sem saveContact, o payload não leva nome e o authorizeSave recusa); cancelar devolve o rascunho desmarcado.
   */
  declinedContact?: string;
  /**
   * Sessão 4.9, só com newNumber e com saveContact ou declinedContact: o usuário pediu para não sincronizar esse contato com o celular
   * (do rascunho aprovado). Ausente: sincroniza (SYNC_CONTACT_WITH_PHONE_DEFAULT). O authorizeSave o põe no sync do content script;
   * nunca vai à bridge (o payloadOf não o leva).
   */
  syncContact?: false;
  /** Sessão 4.17: do rascunho aprovado, só para voltar com ele se o envio for cancelado. */
  dataOrigins?: DataOrigins;
  /**
   * Sessão 4.21: não teve o clique do usuário: entrou pelo nível que ele deu à conversa. Cada passo decide de novo se ainda pode (AutoGuard), e
   * qualquer trava a devolve aos rascunhos, para o clique. Um valor estragado conta como true.
   */
  auto?: true;
  /** Sessão 4.21, num que falhou: por que voltou a pedir o clique sem caber nos rascunhos. Só o painel mostra. */
  held?: HoldReason;
  status: SendStatus;
  /** Por que falhou (pt-BR, sem o texto). */
  error?: ProtocolError;
  /** Quando o Claude propôs o rascunho (volta com ele se o envio for cancelado). */
  createdAt: number;
  approvedAt: number;
  /** Não sai antes disto (aprovação + espera aleatória). */
  notBefore: number;
  updatedAt: number;
  /**
   * Sessão 4.5: o fim da última espera deste envio pelo teto por hora (quando a janela abre para ele), guardado. A aprovação vence em
   * max(approvedAt, hourHeldUntil) + SEND_APPROVAL_TTL_MS, sempre limitada pela virada do dia do envio: esperar pela hora não gasta a
   * validade, mas outros atrasos (bridge caída, fila parada) depois que a janela abriu gastam.
   */
  hourHeldUntil?: number;
  /** Só na visão (state/summaries), nunca guardado: segurado pelo teto por hora, não sai antes disto (sessão 4.5). */
  heldUntil?: number;
  /** Só na visão: conversa nova com o teto do dia atingido (não sai hoje). */
  dayCapped?: true;
}

/** O que fica no chrome.storage.local (SEND_COUNT_KEY): só resumos e horas do dia corrente. */
export interface SendCountRecord {
  day: string;
  /** Sal aleatório local (hex), gerado uma vez; sem ele ainda não há resumo guardado. */
  salt?: string;
  /** Uma entrada por conversa distinta que recebeu envio hoje: h (SHA-256 hex) e a hora em que contou na janela de uma hora. */
  chats: { h: string; at: number }[];
  /** Envios contados sem resumo: a contagem do formato antigo ({day, count}) ou, estragada, o teto (falha fechada). */
  extra?: number;
  /**
   * Só para a janela da hora, que atravessa a virada do dia do envio (8h, sessão 4.5): os resumos do dia anterior que ainda estão nos últimos
   * SEND_HOUR_WINDOW_MS na virada. Não contam no dia novo; saem do disco assim que deixam a janela.
   */
  carry?: { h: string; at: number }[];
}

export type SendHalt = { code: string; message: string; at: number };
/**
 * O último envio que terminou. contactName (sessão 4.4, só no storage e no painel; nunca no list_sends): o nome com que o contato foi
 * salvo, tirado da entrada que saiu (veio do usuário, não da tela).
 */
export type LastSend = NonNullable<ListSendsResult['lastSend']> & { contactName?: string };
export type SendToday = ListSendsResult['today'];

/** O que fica no chrome.storage.session. */
export interface SendState {
  sends: SendEntry[];
  halted?: SendHalt;
  /** O próximo envio para uma conversa diferente da do último não começa antes disto (SEND_GAP_*). */
  nextSendAt?: number;
  /** Sessão 4.5: o próximo envio para a MESMA conversa do último não começa antes disto (SEND_SAME_CHAT_GAP_*, mais curto). */
  nextSameChatAt?: number;
  lastSend?: LastSend;
}

/**
 * Quando o envio e pode começar pelo intervalo depois do último: o da mesma conversa (mensagens seguidas, mesma chatNameKey do
 * último envio) ou o de outra conversa. Sem o da mesma conversa guardado, vale o de outra (o mais longo).
 */
export function gapUntil(s: Pick<SendState, 'nextSendAt' | 'nextSameChatAt' | 'lastSend'>, e: Pick<SendEntry, 'chat'>): number {
  const same = s.lastSend !== undefined && chatNameKey(s.lastSend.chat) === chatNameKey(e.chat);
  return (same ? s.nextSameChatAt ?? s.nextSendAt : s.nextSendAt) ?? 0;
}

/** O que o painel mostra (com o texto): a fila e a contagem de hoje. */
export interface SendsView extends SendState {
  today: SendToday;
  /** Sessão 4.3: os envios a números novos contados hoje e o teto deles (só o painel; ilegível aparece como o teto). */
  newNumbers?: { count: number; cap: number };
}

export interface SendStore {
  load(): Promise<unknown>;
  save(state: SendState): Promise<void> | void;
}
/** A contagem do dia (chrome.storage.local). save que falha recusa o envio (o teto vale mesmo se o worker morrer). */
export interface CountStore {
  load(): Promise<unknown>;
  save(record: SendCountRecord): Promise<void> | void;
}
/** Sessão 4.3: a contagem do dia dos envios a números novos (só a data e um número). save que falha recusa o envio. */
export interface DayCountStore {
  load(): Promise<unknown>;
  save(count: { day: string; count: number }): Promise<void> | void;
}

/**
 * A chave de uma conversa nos tetos por conversa (sessão 4.5): 'c:' + a chave do nome (chatNameKey, a mesma regra estrita do envio) da
 * conversa da fila; num item newNumber (sessão 4.3), 'n:' + o número canônico da fila (E.164, a identidade da conversa nova com número,
 * o mesmo chat que vai à bridge). Os prefixos separam os dois espaços: uma conversa cujo nome é igual a um número canônico nunca se
 * confunde com a conversa nova com esse número. Só o resumo (SHA-256 do sal + a chave) é guardado, nunca a chave.
 * Compatibilidade: um registro de hoje gravado antes dos prefixos tem resumos sem eles, que deixam de bater; a conversa conta de novo
 * uma vez no dia e na hora (no máximo uma conversa a mais no registro por conversa antiga: o lado seguro, os tetos só ficam mais
 * apertados até a virada do dia).
 */
export const CAP_KEY_CHAT_PREFIX = 'c:';
export const CAP_KEY_NUMBER_PREFIX = 'n:';
export function capKey(e: Pick<SendEntry, 'chat' | 'newNumber'>): string {
  return e.newNumber ? CAP_KEY_NUMBER_PREFIX + e.chat : CAP_KEY_CHAT_PREFIX + chatNameKey(e.chat);
}

/** O que o agendador precisa do resto do service worker a cada passada. */
export interface TickContext {
  /** A conexão com a bridge está 'connected'. */
  connected: boolean;
  /** Um aceite do painel está em andamento (aceite e envio nunca correm juntos). Lido sem await antes de marcar o envio. */
  acceptBusy(): boolean;
  /** Manda o envio à bridge (Connection.sendApproved). automatic (sessão 4.21): só para o log de auditoria dela. */
  send(ticket: string, draft: DraftPayload, automatic?: true): Promise<SendReply>;
}
export interface TickResult {
  /** Um envio começou; done termina quando a bridge responder e a fila for atualizada. */
  started?: { id: string; done: Promise<void> };
  /** Quando vale a pena olhar de novo (o próximo instante útil), se houver um. */
  wakeAt?: number;
}

export interface SendQueue {
  /**
   * Aprovação do painel: tira o rascunho da fila de rascunhos (texto idêntico) e põe aqui como approved. Um número novo (sessão 4.3)
   * só se não houver outro item com número nesta fila (NEW_NUMBER_BUSY).
   * save (sessão 4.7): a escolha do salvar contato que o cartão mostrou (só num rascunho com nome proposto); outra na fila de rascunhos
   * recusa (o take confere) e nada é aprovado.
   */
  approve(id: unknown, text: unknown, save?: unknown): Promise<QueueResult<{ approved: true; notBefore: number }>>;
  /**
   * Sessão 4.21: o rascunho id entra na fila sem o clique, se todas as travas passarem. null: entrou. Senão, por que pede o clique (e nada mudou).
   * Só quem acabou de recebê-lo de uma proposta chama: um rascunho que ficou esperando nunca entra por aqui.
   */
  approveAuto(id: string): Promise<HoldReason | null>;
  /** Sessão 4.21: algo mudou (parar, um nível, uma escuta, a conexão): os que entraram sem clique e não podem mais voltam aos rascunhos agora. */
  review(): Promise<void>;
  /**
   * Sessão 4.21: a última pergunta do content script, logo antes do Enter de um envio sem clique, com a chave que só ele recebeu. true: pode
   * apertar. Uso único.
   */
  gate(key: unknown): Promise<boolean>;
  /** Sessão 4.21: os parâmetros do open_chat de um passo do painel: num envio sem clique, os da fila, com unique. Erro: não abre. */
  openStep<T extends object>(params: T): Promise<QueueResult<T>>;
  /** Sessão 4.21: um type_draft de um passo do painel: num envio sem clique, a digitação pode ser parada no meio, ou nem começa se ele foi segurado. */
  typeStep(): Promise<QueueResult<{ stoppable?: true }>>;
  /** Sessão 4.21: o open_chat com unique do envio sem clique em andamento abriu esta conversa. */
  noteOpened(name: string): Promise<void>;
  /**
   * Volta o envio (approved ou failed) à fila de rascunhos como pending. Sessão 4.13: de uma sequência, só o que ainda não saiu (com a dúvida,
   * maybeSent, se não dá para saber da primeira); com uma mensagem dela saindo agora, para depois dela. Sessão 4.14: sem lugar nos rascunhos,
   * dá erro, mas o envio para (failed, SEND_STOPPED) e não sai mais.
   */
  cancel(id: unknown): Promise<QueueResult<{ cancelled: true }>>;
  /** Tira o envio (approved ou failed) da fila. */
  discard(id: unknown): Promise<QueueResult<{ discarded: true }>>;
  /** O usuário retoma depois de uma parada. */
  resume(): Promise<QueueResult<{ resumed: true }>>;
  /** Com o texto: só para o painel. */
  state(): Promise<SendsView>;
  /** Sessão 4.10: a fila como ela fica guardada, com o texto e sem bilhete nenhum: só para o queuekeeper.ts selar antes de uma recarga. */
  snapshot(): Promise<SendState>;
  /**
   * Sessão 4.10: põe de volta os envios que atravessaram uma recarga da extensão, conferidos como os do storage. Nenhum volta aprovado: um
   * approved vira failed (SEND_RELOADED; o usuário o volta aos rascunhos e aprova de novo) e um sending, incerto, com a fila parada
   * (SEND_LOST). Uma parada e os intervalos continuam valendo. Nunca repete um que já está na fila. Devolve quantos voltaram.
   */
  adopt(raw: unknown): Promise<number>;
  /** Sem o texto nem o bilhete (list_sends). */
  summaries(): Promise<ListSendsResult>;
  /** O send_draft que a bridge mandou: só com o bilhete do envio em andamento; conta no teto antes de liberar. */
  authorize(params: unknown): Promise<QueueResult<SendDraftContentParams | ReactContentParams>>;
  /**
   * Sessão 4.4: o save_contact que a bridge mandou depois do send_draft. Só passa uma vez por envio, com o bilhete do envio em
   * andamento, depois de o send_draft desse envio ter sido autorizado, na mesma conversa, e se o item é um número novo com
   * saveContact. Devolve o que vai ao content script: a conversa, e o número, o nome e o sync (sessão 4.9: false só com o opt-out
   * syncContact da entrada, senão SYNC_CONTACT_WITH_PHONE_DEFAULT) tirados só desta fila (nunca do RPC).
   * Qualquer chamada queima a vez (falha fechada). Senão CONTACT_SAVE_NOT_AUTHORIZED.
   */
  authorizeSave(params: unknown): Promise<QueueResult<SaveContactContentParams>>;
  /**
   * Sessão 4.10: fecha o bilhete do envio em andamento: nenhum send_draft nem save_contact dele passa mais. true: ele ainda não tinha sido
   * usado, então o Enter não foi apertado.
   */
  closeTicket(ticket: string): Promise<boolean>;
  /** Decide se um envio começa agora e o começa; diz quando olhar de novo. */
  tick(ctx: TickContext): Promise<TickResult>;
  /** Há um envio deste service worker em andamento. */
  busy(): boolean;
  /** Sessão 4.3: os números (canônicos) dos itens newNumber desta fila, em qualquer estado (uma conversa nova com número de cada vez). */
  newNumbers(): Promise<string[]>;
  /**
   * Sessão 4.9: o open_number respondeu, para o número number, que abriu a conversa name conferindo o número nos dados do contato
   * (verifiedBy 'contact_info': uma conta comercial mostra o nome da empresa no cabeçalho, não o número). Só vale para o envio em
   * andamento deste service worker, num item newNumber com exatamente esse número, antes de o send_draft dele ser autorizado; aí o
   * authorize e o authorizeSave desse envio aceitam também esse nome (sameChatName). Fica só na memória, no envio em andamento: some
   * quando ele termina ou outro começa, nunca é guardado. Um segundo nome diferente para o mesmo envio derruba o registro (nenhum dos
   * dois vale). true se registrou.
   */
  /** Sessão 4.13: o id depois do qual a mensagem da vez tem que sair, se esse type_draft é o do envio em andamento no meio de uma sequência. */
  typeAfter(params: { chat: string; text: string }): Promise<string | undefined>;
  noteNumberOpened(number: unknown, name: unknown): Promise<boolean>;
}

const fail = (code: string, message: string): { ok: false; error: ProtocolError } => ({ ok: false, error: { code, message } });
/** Sessão 4.21: o motivo fica no painel: a mensagem passa pela bridge. */
const autoHeld = () => fail(ErrorCode.AUTO_HELD, 'Esta mensagem ia sair sem clique e voltou a pedi-lo: nada foi enviado.');
export const AUTO_BACK_MESSAGE = 'Ia sair sem clique e voltou a pedi-lo. Para enviar, volte aos rascunhos e clique em Enviar.';
const notFound = () => fail(ErrorCode.SEND_NOT_FOUND, 'Esse envio não está mais na fila (já saiu, foi cancelado ou descartado).');
const sendingNow = () => fail(ErrorCode.BUSY, 'Essa mensagem está sendo enviada agora; espere terminar.');
const notAuthorized = () => fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Envio sem autorização do painel: nada foi enviado.');
/** Sessão 4.4: a mensagem nunca repete o número, o nome nem o bilhete. */
const saveNotAuthorized = () =>
  fail(ErrorCode.CONTACT_SAVE_NOT_AUTHORIZED, 'Salvar contato sem um envio aprovado com esse pedido em andamento: nada foi salvo.');

/**
 * A chave do "dia do envio" (AAAA-MM-DD), pela hora local do sistema: o dia do envio vira às SEND_DAY_START_HOUR (8h), não à
 * meia-noite; antes disso ainda é o dia anterior. É a única regra de dia do envio aprovado: a contagem por conversa do teto do dia, o
 * carry da janela da hora e a validade da aprovação (que vence na virada) usam só esta função.
 */
export function sendDay(t: number): string {
  const d = new Date(t);
  const back = d.getHours() < SEND_DAY_START_HOUR ? 1 : 0;
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
  const p = (n: number) => String(n).padStart(2, '0');
  return day.getFullYear() + '-' + p(day.getMonth() + 1) + '-' + p(day.getDate());
}
/**
 * Data local AAAA-MM-DD do calendário (vira à meia-noite). Só para a contagem de consultas de número (lookup_number, sessão 4.3, em
 * numberchecks.ts), que não é envio; tudo do envio aprovado usa sendDay.
 */
export function localDay(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
/** O começo do próximo dia do envio (a próxima virada, às SEND_DAY_START_HOUR locais) depois de t. */
export function nextSendDayStart(t: number): number {
  const d = new Date(t);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate(), SEND_DAY_START_HOUR).getTime();
  return t < today ? today : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, SEND_DAY_START_HOUR).getTime();
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseEntry(raw: unknown): SendEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = draftIdSchema.safeParse(r.id);
  const payload = draftPayloadSchema.safeParse({
    chat: r.chat, text: r.text,
    ...(r.index !== undefined ? { index: r.index } : {}),
    ...(r.quote !== undefined ? { quote: r.quote } : {}),
    // Sessão 2.7: um emojiConversion estragado faz o schema recusar a entrada.
    ...(r.emojiConversion !== undefined ? { emojiConversion: r.emojiConversion } : {}),
    ...(r.reaction !== undefined ? { reaction: r.reaction } : {}),
    // Um newChat que não é true (estragado) faz o schema recusar a entrada.
    ...(r.newChat !== undefined ? { newChat: r.newChat } : {}),
    // Sessão 4.3: newNumber estragado, sem o perfil, ou perfil sem newNumber: o schema recusa (a entrada sai; nunca vira um envio a
    // uma conversa da lista).
    ...(r.newNumber !== undefined ? { newNumber: r.newNumber } : {}),
    ...(r.profile !== undefined ? { profile: r.profile } : {}),
    // Sessão 4.4: saveContact estragado ou sem newNumber: o schema recusa (a entrada sai; nunca salva com um nome inválido).
    ...(r.saveContact !== undefined ? { saveContact: r.saveContact } : {}),
  });
  if (!id.success || !payload.success) return null;
  if (!(SEND_STATUSES as readonly unknown[]).includes(r.status)) return null;
  for (const k of ['createdAt', 'approvedAt', 'notBefore', 'updatedAt'] as const) if (typeof r[k] !== 'number') return null;
  // Sessão 4.7: declinedContact sem newNumber, junto de saveContact ou inválido: a entrada sai (falha fechada).
  const choice = parseDeclined(r, payload.data);
  if (choice === null) return null;
  // Sessão 4.9: syncContact que não é false, sem newNumber ou sem nome proposto: a entrada sai (falha fechada; nunca sincroniza em
  // silêncio um contato que o usuário pediu para não sincronizar).
  const sync = parseSyncContact(r, { ...payload.data, ...choice });
  if (sync === null) return null;
  const sequence = parseSequence(r, payload.data);
  if (sequence === null) return null;
  const e = r.error as { code?: unknown; message?: unknown } | undefined;
  return {
    id: id.data, ...payload.data, ...sequence, ...choice, ...sync, ...originsOf(r), ...(r.auto === undefined ? {} : { auto: true as const }), ...heldOf(r), status: r.status as SendStatus,
    createdAt: r.createdAt as number, approvedAt: r.approvedAt as number, notBefore: r.notBefore as number, updatedAt: r.updatedAt as number,
    ...(e && typeof e.code === 'string' && typeof e.message === 'string' ? { error: { code: e.code, message: e.message } } : {}),
    ...(typeof r.hourHeldUntil === 'number' && Number.isFinite(r.hourHeldUntil) ? { hourHeldUntil: r.hourHeldUntil } : {}),
  };
}

/** Sessão 4.13: os campos de uma sequência. Estragados: null, e a entrada sai (nunca repete uma que saiu, nem perde a conferência da resposta). */
function parseSequence(r: Record<string, unknown>, payload: { text: string; newNumber?: true | undefined; reaction?: ReactionTarget | undefined }): Partial<SendEntry> | null {
  const more = parseMore(r, payload);
  if (more === null) return null;
  const flags = {
    ...(r.uncertain === true ? { uncertain: true as const } : {}), ...(r.stopping === true ? { stopping: true as const } : {}),
    ...(typeof r.rateWaits === 'number' ? { rateWaits: r.rateWaits } : {}),
  };
  if (r.sent === undefined) return { ...more, ...(more.more ? flags : {}) };
  const sent = Array.isArray(r.sent) ? r.sent.map((t) => draftTextSchema.safeParse(t)) : [];
  if (sent.length === 0 || sent.some((t) => !t.success) || payload.newNumber || payload.reaction) return null;
  if (sent.length + 1 + (more.more?.length ?? 0) > SEQUENCE_MAX_MESSAGES) return null;
  const after = messageIdSchema.safeParse(r.afterId);
  // Sem saber depois de qual mensagem, a da vez não pode sair (uma que falhou só mostra e volta aos rascunhos).
  if (!after.success && r.status !== 'failed') return null;
  return {
    ...more, ...flags, sent: sent.map((t) => t.data!), ...(after.success ? { afterId: after.data } : {}),
    ...(typeof r.openedAs === 'string' && r.openedAs !== '' && r.openedAs.length <= CHAT_NAME_MAX ? { openedAs: r.openedAs } : {}),
  };
}

const parseProgress = (raw: unknown): { sequence?: { sent: number; of: number } } => {
  const p = (typeof raw === 'object' && raw !== null ? raw : {}) as { sent?: unknown; of?: unknown };
  return typeof p.sent === 'number' && typeof p.of === 'number' ? { sequence: { sent: p.sent, of: p.of } } : {};
};

/** Sessão 4.13: quantas mensagens da sequência já saíram, de quantas; undefined se a entrada não é uma sequência. */
export function progressOf(e: Pick<SendEntry, 'text' | 'more' | 'sent'>): { sent: number; of: number } | undefined {
  const sent = e.sent?.length ?? 0;
  const of = sent + 1 + (e.more?.length ?? 0);
  return of > 1 ? { sent, of } : undefined;
}

function parseHalt(raw: unknown): SendHalt | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  return typeof r.code === 'string' && typeof r.message === 'string' && typeof r.at === 'number'
    ? { code: r.code, message: r.message, at: r.at } : undefined;
}

function parseLastSend(raw: unknown): LastSend | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.chat !== 'string' || typeof r.ok !== 'boolean' || typeof r.at !== 'number') return undefined;
  return {
    chat: r.chat, ok: r.ok, at: r.at,
    ...(typeof r.code === 'string' ? { code: r.code } : {}),
    ...(typeof r.verified === 'boolean' ? { verified: r.verified } : {}),
    ...(r.automatic === true ? { automatic: true as const } : {}),
    ...(r.reaction === true ? { reaction: true as const, ...(r.reactionRemoved === true ? { reactionRemoved: true as const } : {}) } : {}),
    ...(typeof r.contactSaved === 'boolean' ? { contactSaved: r.contactSaved } : {}),
    ...parseProgress(r.sequence),
    ...(r.contactUnknown === true && typeof r.contactSaved !== 'boolean' ? { contactUnknown: true as const } : {}),
    ...(r.contactSaved === true && contactNameSchema.safeParse(r.contactName).success ? { contactName: r.contactName as string } : {}),
  };
}

/** A fila como fica no storage (o painel lê a mesma): só o que é válido. Uma parada estragada vira parada (falha fechada). */
export function parseSendState(raw: unknown): SendState {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const sends = Array.isArray(r.sends) ? r.sends.map(parseEntry).filter((d): d is SendEntry => d !== null) : [];
  let halted = parseHalt(r.halted);
  if (!halted && r.halted !== undefined && r.halted !== null) {
    halted = { code: ErrorCode.INTERNAL, message: 'A fila de envios estava num estado inválido; confira e retome.', at: 0 };
  }
  const lastSend = parseLastSend(r.lastSend);
  return {
    sends: sends.slice(0, SEND_QUEUE_MAX),
    ...(halted ? { halted } : {}),
    ...(typeof r.nextSendAt === 'number' ? { nextSendAt: r.nextSendAt } : {}),
    ...(typeof r.nextSameChatAt === 'number' ? { nextSameChatAt: r.nextSameChatAt } : {}),
    ...(lastSend ? { lastSend } : {}),
  };
}

export function summarizeSend(e: SendEntry): SendSummary {
  const sequence = progressOf(e);
  return {
    id: e.id, chat: e.chat, ...(e.index !== undefined ? { index: e.index } : {}), status: e.status, length: textsOf(e).reduce((n, t) => n + t.length, 0),
    ...(sequence ? { sequence } : {}),
    quoting: e.quote !== undefined, ...(e.reaction ? { reaction: true as const } : {}), ...emojiOf(e), ...(e.newChat ? { newChat: true as const } : {}), ...(e.newNumber ? { newNumber: true as const } : {}),
    ...(e.newNumber && e.saveContact !== undefined ? { saveContact: e.saveContact } : {}),
    // Sessão 4.7: o usuário desmarcou o salvar (o envio não salva).
    ...(e.newNumber && e.declinedContact !== undefined ? { declinedContact: e.declinedContact } : {}),
    // Sessão 4.9: o contato salvo não sincroniza com o celular.
    ...syncOf(e),
    ...(e.auto ? { automatic: true as const } : {}),
    notBefore: e.notBefore, ...(e.heldUntil !== undefined ? { heldUntil: e.heldUntil } : {}), ...(e.dayCapped ? { dayCapped: true as const } : {}),
    ...(e.error ? { error: e.error.code } : {}),
    approvedAt: e.approvedAt, updatedAt: e.updatedAt,
  };
}

/** Só a mensagem da vez: as outras de uma sequência (sessão 4.13) nunca vão à bridge antes da hora. */
function payloadOf(e: SendEntry): DraftPayload {
  return {
    chat: e.openedAs ?? e.chat, ...(e.index !== undefined ? { index: e.index } : {}), text: e.text, ...(e.quote !== undefined ? { quote: e.quote } : {}),
    ...emojiOf(e), ...reactionOf(e),
    ...(e.newChat && e.openedAs === undefined ? { newChat: true as const } : {}),
    // newNumber vai sempre que a entrada o tem (sem o perfil, a bridge recusa o payload): nunca vira uma conversa da lista.
    ...(e.newNumber ? { newNumber: true as const } : {}),
    ...(e.newNumber && e.profile ? { profile: { ...e.profile } } : {}),
    // Sessão 4.4: o envio (não o aceite) leva o nome; a bridge o passa ao runSendFlow, que chama o save_contact depois do send_draft
    // verificado. O número e o nome que vão à aba vêm daqui de novo (authorizeSave), nunca do RPC. Sessão 4.7: desmarcado
    // (declinedContact), nunca leva nome, nem se um saveContact sobrasse junto.
    ...(e.newNumber && e.saveContact !== undefined && e.declinedContact === undefined ? { saveContact: e.saveContact } : {}),
  };
}

/**
 * Os campos de destino de uma entrada (conversa nova com contato ou com número, e o nome do contato a salvar), para passar entre as
 * filas (aprovação e cancelamento). Sessão 4.7: o nome desmarcado (declinedContact) passa como desmarcado; com ele, nunca um
 * saveContact (o lado seguro: o envio não salva). Sessão 4.9: o opt-out da sincronização (syncContact false) vai junto do nome.
 */
function targetOf(e: {
  newChat?: true | undefined; newNumber?: true | undefined; profile?: NumberProfile | undefined; saveContact?: string | undefined;
  declinedContact?: string | undefined; syncContact?: false | undefined;
}) {
  return {
    ...(e.newChat ? { newChat: true as const } : {}),
    ...(e.newNumber ? { newNumber: true as const } : {}),
    ...(e.newNumber && e.profile ? { profile: { ...e.profile } } : {}),
    ...(e.newNumber && e.saveContact !== undefined && e.declinedContact === undefined ? { saveContact: e.saveContact } : {}),
    ...(e.newNumber && e.declinedContact !== undefined ? { declinedContact: e.declinedContact } : {}),
    // Sessão 4.9: o opt-out da sincronização passa junto do nome (marcado ou desmarcado).
    ...syncOf(e),
  };
}

const CHECK_CHAT = 'Confira a conversa no WhatsApp antes de retomar.';
const UNKNOWN_SENT = 'Não dá para saber se a mensagem saiu; confira a conversa antes de retomar.';
const UNKNOWN_REACTED = 'Não dá para saber como a reação ficou; confira a mensagem na conversa antes de retomar.';
/** Sessão 4.12: a mesma mensagem de falha, dizendo reação no lugar de mensagem quando não dá para saber como terminou. */
const forEntry = (e: { reaction?: ReactionTarget | undefined } | undefined, error: ProtocolError): ProtocolError =>
  e?.reaction ? { ...error, message: error.message.replace(UNKNOWN_SENT, UNKNOWN_REACTED) } : error;
/** O que o lastSend diz de uma reação (sessão 4.12): que foi uma, e se era para tirar. */
const lastReaction = (e: { reaction?: ReactionTarget | undefined } | undefined): { reaction?: true; reactionRemoved?: true } =>
  e?.reaction ? { reaction: true, ...(e.reaction.remove ? { reactionRemoved: true as const } : {}) } : {};
const NOTHING_SENT = 'Nada foi enviado.';
const RELOADED_MESSAGE =
  'A extensão se recarregou antes de a mensagem sair: a aprovação não vale mais e nada foi enviado. Se ainda quiser, clique em "Voltar aos rascunhos" e aprove de novo.';
/**
 * Sessão 4.13: não dá para saber se a mensagem deste envio saiu (as mesmas respostas que a sendFailure conta com UNKNOWN_SENT). typing: o
 * content script disse como a digitação acabou, com o bilhete fechado sem uso: é certo que nada saiu.
 */
function maybeSent(reply: SendReply): boolean {
  if (reply.typing !== undefined) return false;
  if (!reply.ok) return reply.code !== 'NOT_CONNECTED';
  return !reply.outcome.ok && reply.outcome.stage === 'send' && reply.outcome.unknown === true;
}
/** Sessão 4.13: o que já saiu de uma sequência que parou e o que falta (só contagens). */
export function sequenceProgress(e: Pick<SendEntry, 'text' | 'more' | 'sent' | 'uncertain'>): string {
  const p = progressOf(e);
  if (!p) return '';
  const left = p.of - p.sent - (e.uncertain ? 1 : 0);
  const gone = p.sent === 0 ? '' : p.sent === 1 ? 'Já saiu 1 de ' + p.of : 'Já saíram ' + p.sent + ' de ' + p.of;
  const parts = [
    ...(gone === '' ? [] : [gone]), ...(e.uncertain ? ['a ' + (p.sent + 1) + 'ª pode ter saído'] : []),
    ...(left === 0 ? [] : [left === 1 ? 'falta 1, que não saiu' : 'faltam ' + left + ', que não saíram']),
  ].join('; ');
  return parts.charAt(0).toUpperCase() + parts.slice(1) + '.';
}
/** Sessão 4.14: o cancelar parou o envio, mas ele não coube nos rascunhos. De um que falhou por outro motivo, não diz se a mensagem saiu. */
function notRestored(e: SendEntry): string {
  if (e.error?.code !== SEND_STOPPED) return 'Este envio já estava parado e não voltou aos rascunhos.';
  if (progressOf(e)) return 'A sequência parou e o resto não vai sair, mas não voltou aos rascunhos.';
  return e.reaction ? 'O envio parou: a reação não vai ser feita, mas o pedido não voltou aos rascunhos.'
    : 'O envio parou: a mensagem não vai sair, mas não voltou aos rascunhos.';
}
const REPLIED = 'Chegou mensagem nova na conversa no meio da sequência, então o resto não saiu. Leia a conversa antes de mandar o que falta.';
const RELOADED_MIDWAY =
  'A extensão se recarregou no meio da sequência: a aprovação não vale mais e o resto não saiu. Se ainda quiser, volte o resto aos rascunhos e aprove de novo.';
/**
 * Sessão 4.13: a mensagem de uma falha no meio de uma sequência: "nada foi enviado" vale só para a mensagem da vez, e o fim diz o que já
 * saiu e o que falta. Sem nenhuma que tenha saído (nem dúvida), a mensagem de sempre.
 */
function forSequence(e: SendEntry | undefined, error: ProtocolError): ProtocolError {
  if (!e || !progressOf(e) || (!e.sent && !e.uncertain)) return error;
  const text = !e.sent ? error.message
    : error.code === ErrorCode.CHAT_UNREAD ? REPLIED
      : error.code === SEND_RELOADED ? RELOADED_MIDWAY
        : error.message.replace(/nada foi digitado nem enviado/gu, 'esta mensagem não foi digitada nem enviada').replace(/Nada foi digitado nem enviado/gu, 'Esta mensagem não foi digitada nem enviada')
          .replace(/nada foi enviado/gu, 'esta mensagem não saiu').replace(/Nada foi enviado/gu, 'Esta mensagem não saiu');
  return { code: error.code, message: text + ' ' + sequenceProgress(e) };
}
const TYPED_LEFT = 'O texto pode ter ficado na caixa, sem ser enviado: apague ou envie você mesmo.';
const BOX_CLEARED = 'O que o Zap tinha digitado foi apagado.';
const QUOTE_MAYBE_LEFT = 'Se ficou uma citação na caixa, cancele-a no X da faixa acima da caixa de texto.';
const QUOTE_LEFT = 'Ficou uma citação na caixa: cancele-a no X da faixa acima da caixa de texto.';
const QUOTE_CANCELLED = 'A resposta (citação) que o Zap tinha posto na caixa foi cancelada.';

/**
 * Mensagem para o usuário (pt-BR) de um envio que não deu certo. Nunca traz o texto nem o bilhete. newChat: o envio é para uma
 * conversa nova com um contato salvo (sessão 4.2); newNumber: com um número não salvo (sessão 4.3; nunca repete o número).
 */
export function sendFailure(reply: SendReply, quoting: boolean, newChat = false, newNumber = false): ProtocolError {
  if (reply.typing !== undefined) return droppedSend(reply, reply.typing, quoting);
  if (!reply.ok) {
    switch (reply.code) {
      case 'NOT_CONNECTED':
        return { code: ErrorCode.EXTENSION_NOT_CONNECTED, message: 'A extensão não estava conectada à bridge; nada foi enviado.' };
      case 'DISCONNECTED':
        return { code: ErrorCode.EXTENSION_DISCONNECTED, message: 'A conexão com a bridge caiu no meio do envio. ' + UNKNOWN_SENT };
      case 'TIMEOUT':
        return { code: ErrorCode.TIMEOUT, message: 'A bridge não respondeu a tempo. ' + UNKNOWN_SENT };
      default:
        return { code: ErrorCode.INVALID_RESPONSE, message: 'A bridge respondeu fora do formato. ' + UNKNOWN_SENT };
    }
  }
  const outcome = reply.outcome;
  if (outcome.ok) return { code: 'OK', message: '' };
  const { error, stage } = outcome;
  // No passo do envio, sem saber como terminou, o Enter pode ter sido apertado: nunca dizer que nada saiu.
  const maybeSent = stage === 'send' && outcome.unknown === true;
  let message: string;
  if (maybeSent) {
    message = UNKNOWN_SENT;
  } else if (outcome.unknown) {
    message = stage === 'type'
      ? 'Não deu para saber como a digitação terminou (nada foi enviado).'
      : 'Não deu para saber como terminou (' + error.message + '). ' + NOTHING_SENT;
  } else if (newNumber && (Object.prototype.hasOwnProperty.call(NUMBER_FAILURES, error.code) || error.code === ErrorCode.CHAT_UNREAD || error.code === ErrorCode.CHAT_AMBIGUOUS)) {
    message = error.code === ErrorCode.CHAT_UNREAD
      ? NEW_NUMBER_UNREAD + ' Nada foi enviado. Leia você mesmo no WhatsApp e aprove de novo.'
      : (error.code === ErrorCode.CHAT_AMBIGUOUS ? NEW_NUMBER_AMBIGUOUS : NUMBER_FAILURES[error.code]) + ' Nada foi digitado nem enviado.';
  } else {
    switch (error.code) {
      case ErrorCode.CHAT_UNREAD:
        message = newChat
          ? 'Já existe uma conversa com esse nome, com mensagens não lidas; ela não foi aberta e nada foi enviado. Leia você mesmo no WhatsApp e aprove de novo.'
          : 'A conversa tem mensagens não lidas; nada foi enviado. Leia você mesmo no WhatsApp e aprove de novo.';
        break;
      case ErrorCode.CONTACT_NOT_FOUND:
      case ErrorCode.CONTACT_AMBIGUOUS:
        message = CONTACT_FAILURES[error.code] + ' Nada foi digitado nem enviado. ' + CONTACT_WHAT_TO_DO;
        break;
      case ErrorCode.CONTACT_SEARCH_FAILED:
        message = CONTACT_FAILURES[error.code] + ' Nada foi digitado nem enviado.';
        break;
      case ErrorCode.DRAFT_EXISTS:
        message = 'Já há texto seu na caixa dessa conversa; nada foi digitado nem enviado. Envie ou apague o que está lá e aprove de novo.';
        break;
      case ErrorCode.QUOTE_PENDING:
        message = 'Há uma resposta (citação) pendente na caixa dessa conversa; nada foi enviado. Cancele-a no X da faixa e aprove de novo.';
        break;
      case ErrorCode.RATE_LIMITED:
        message = 'Limite de ritmo: ' + error.message + ' ' + NOTHING_SENT;
        break;
      case ErrorCode.CHAT_NOT_FOUND:
        message = 'A conversa não está na lista do WhatsApp (o nome mudou?); nada foi enviado.';
        break;
      case ErrorCode.CHAT_AMBIGUOUS:
        message = newChat ? NEW_CHAT_AMBIGUOUS + ' Nada foi digitado nem enviado. ' + NEW_CHAT_AMBIGUOUS_WHAT_TO_DO
          : 'Há mais de uma conversa com esse nome; nada foi enviado. Peça ao Claude para propor de novo indicando qual (index).';
        break;
      case ErrorCode.SEND_MISMATCH:
        message = 'Antes do Enter, a conversa ou a caixa de texto não conferiam com a mensagem aprovada: o Enter não foi apertado (nada foi enviado).';
        break;
      case ErrorCode.SEQUENCE_INTERRUPTED:
        message = REPLIED;
        break;
      // Sessão 4.12: frases fixas do content script (react.ts), sem conteúdo; nenhum emoji foi clicado.
      case ErrorCode.REACTION_FAILED:
      case ErrorCode.REACTION_EXISTS:
        message = error.message;
        break;
      case ErrorCode.SEND_SUGGESTIONS_OPEN:
        message =
          'O fim do texto fez o WhatsApp abrir sugestões (de emoji, por exemplo) que não fecharam, e o Enter escolheria uma: ele não foi apertado (nada foi enviado). ' +
          'Mude o fim do texto e aprove de novo.';
        break;
      case ErrorCode.SEND_DAILY_CAP:
        message = 'O teto de ' + SEND_DAILY_CAP + ' conversas por dia foi atingido (esta conversa ainda não tinha recebido hoje); nada foi enviado.';
        break;
      case ErrorCode.SEND_HOURLY_CAP:
        message = 'O limite de ' + SEND_HOURLY_CAP + ' conversas por hora foi atingido (esta conversa não tinha recebido na última hora); nada foi enviado.';
        break;
      case ErrorCode.NEW_NUMBER_DAILY_CAP:
        message = 'O teto de ' + NEW_NUMBER_DAILY_CAP + ' envios por dia a números novos foi atingido; nada foi enviado.';
        break;
      case ErrorCode.SEND_NOT_AUTHORIZED:
        message = 'A extensão não reconheceu o pedido de envio (bilhete inválido ou já usado); nada foi enviado.';
        break;
      case ErrorCode.DRAFT_INTERRUPTED:
        // A mensagem da extensão diz por que parou e se apagou o que tinha digitado (só motivo e contagens, nunca o texto).
        message = 'A digitação foi interrompida (nada foi enviado). ' + error.message;
        break;
      case ErrorCode.MESSAGE_NOT_FOUND:
        message = quoting
          ? 'A mensagem citada não está na tela da conversa; nada foi enviado. Role até ela no WhatsApp e aprove de novo.'
          : error.message + ' ' + NOTHING_SENT;
        break;
      default:
        message = stage === 'send' ? error.message + ' ' + CHECK_CHAT : error.message + ' ' + NOTHING_SENT;
    }
  }
  if (reply.boxCleared) message += ' ' + BOX_CLEARED + (quoting ? ' ' + QUOTE_MAYBE_LEFT : '');
  else if (outcome.typedLeft && !maybeSent) message += ' ' + TYPED_LEFT;
  if (outcome.quote === 'left' || outcome.quote === 'maybe_left') message += ' ' + QUOTE_LEFT;
  // Sessão 4.5: a digitação parou, o texto foi apagado e a citação que o Zap tinha posto foi cancelada: a caixa ficou como antes.
  else if (outcome.quote === 'cancelled' && typedCleared(error)) message += ' ' + QUOTE_CANCELLED;
  return { code: error.code, message };
}

/**
 * Sessão 4.10: a bridge sumiu ou desistiu no meio do envio, antes do Enter (o bilhete foi fechado sem uso), e o content script disse como a
 * digitação acabou (typingend.ts): é certo que nada saiu.
 */
function droppedSend(reply: SendReply, typing: TypingEnd, quoting: boolean): ProtocolError {
  const code = reply.ok ? (reply.outcome.ok ? ErrorCode.INTERNAL : reply.outcome.error.code)
    : reply.code === 'TIMEOUT' ? ErrorCode.TIMEOUT : ErrorCode.EXTENSION_DISCONNECTED;
  const what = code === ErrorCode.TIMEOUT ? 'A bridge não respondeu a tempo no meio do envio. ' : 'A conexão com a bridge caiu no meio do envio. ';
  const box = {
    none: 'Nada tinha sido digitado.', cleared: BOX_CLEARED,
    complete: 'O texto inteiro ficou na caixa: apague-o ou envie você mesmo.', maybe: TYPED_LEFT,
  }[typing];
  return { code, message: what + NOTHING_SENT + ' ' + box + (quoting ? ' ' + QUOTE_MAYBE_LEFT : '') };
}

/** O começo da mensagem de um salvar contato que não deu certo (a mensagem já saiu). */
export const CONTACT_NOT_SAVED = 'A mensagem saiu; o contato não foi salvo: ';
/** O salvar contato que pode ter salvo (sem resposta, não confirmado): o usuário confere antes de salvar à mão. */
export const CONTACT_SAVE_MAYBE =
  'A mensagem saiu, mas não dá para saber se o contato foi salvo; confira os contatos no WhatsApp antes de salvar à mão.';
const SAVE_BY_HAND = ' Salve o contato à mão no WhatsApp, se quiser.';

/**
 * Por que o contato não foi salvo (pt-BR), por código. Nunca repete o número, o nome nem texto da tela (nem a mensagem que veio da
 * aba: só o código decide).
 */
const CONTACT_REASONS: Readonly<Record<string, string>> = {
  [ErrorCode.CONTACT_FORM_UNEXPECTED]:
    'o formulário "Novo contato" do WhatsApp não estava como o esperado, então nada foi salvo (o formulário foi fechado sem salvar).',
  [ErrorCode.CONTACT_EXISTS]: 'o WhatsApp diz que esse número já está nos seus contatos; nada foi salvo.',
  [ErrorCode.CONTACT_SAVE_NOT_AUTHORIZED]: 'não deu para conferir que a conversa aberta era a da mensagem enviada; nada foi salvo.',
  [ErrorCode.CHAT_MISMATCH]: 'não deu para conferir que a conversa aberta era a da mensagem enviada; nada foi salvo.',
  [ErrorCode.CHAT_NOT_OPEN]: 'não deu para conferir que a conversa aberta era a da mensagem enviada; nada foi salvo.',
  [ErrorCode.CONTACT_SAVE_SKIPPED]: 'o envio não foi verificado (a mensagem não apareceu na conversa como esperado), então o Zap nem tentou salvar.',
  [ErrorCode.TAB_HIDDEN]: 'a aba do WhatsApp estava em segundo plano; nada foi salvo.',
  [ErrorCode.BUSY]: 'a aba do WhatsApp estava ocupada com outra ação; nada foi salvo.',
  [ErrorCode.RATE_LIMITED]: 'o limite de ritmo foi atingido; nada foi salvo.',
};

/**
 * O salvar contato (sessão 4.4) que não deu certo, como a parada da fila o mostra: código do erro e mensagem pt-BR. Com unknown (sem
 * resposta, não confirmado, resposta fora do formato), pode ter salvo: CONTACT_SAVE_MAYBE.
 */
export function contactFailure(contact: Extract<SaveContactOutcome, { ok: false }>): ProtocolError {
  const code = contact.error.code;
  if (contact.unknown === true) return { code, message: CONTACT_SAVE_MAYBE };
  const reason = CONTACT_REASONS[code] ?? 'o passo de salvar não deu certo (' + code + '); nada foi salvo.';
  return { code, message: CONTACT_NOT_SAVED + reason + SAVE_BY_HAND };
}

/** O aviso do painel depois de um envio que deu certo (com o salvar contato da sessão 4.4, se houve). */
export function sentNotice(last: LastSend): string {
  if (last.reaction) {
    return last.verified === false ? 'A reação em "' + last.chat + '" foi clicada, mas a mensagem não mudou como esperado: confira a conversa.' : (last.reactionRemoved ? 'Reação tirada em "' : 'Reação feita em "') + last.chat + '".';
  }
  const base = last.automatic && last.verified !== false
    ? (last.sequence ? 'As ' + last.sequence.of + ' mensagens saíram' : 'A mensagem saiu') + ' sem clique para "' + last.chat + '".'
    : last.verified === false
    ? 'A mensagem para "' + last.chat + '" saiu, mas não apareceu na conversa como esperado: confira a conversa.'
    : last.sequence ? 'As ' + last.sequence.of + ' mensagens saíram para "' + last.chat + '".' : 'Mensagem enviada para "' + last.chat + '".';
  if (last.contactSaved === true) return base + (last.contactName !== undefined ? ' Contato salvo como "' + last.contactName + '".' : ' Contato salvo.');
  if (last.contactSaved === false) return base + ' O contato não foi salvo: veja o aviso de envios parados.';
  if (last.contactUnknown === true) return base + ' Não dá para saber se o contato foi salvo: confira os contatos no WhatsApp antes de salvar à mão.';
  return base;
}

const HEX64 = /^[0-9a-f]{64}$/;
const SALT_RE = /^[0-9a-f]{32,128}$/;

/** O registro do storage.local, conferido (null: estragado). O formato antigo ({day, count}) vira extra, sem resumos. */
export function parseCountRecord(raw: unknown): SendCountRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.day !== 'string' || !DAY_RE.test(r.day)) return null;
  const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  if (r.chats === undefined && r.salt === undefined) {
    return isCount(r.count) ? { day: r.day, chats: [], extra: r.count } : null;
  }
  if (r.salt !== undefined && (typeof r.salt !== 'string' || !SALT_RE.test(r.salt))) return null;
  if (!Array.isArray(r.chats) || r.chats.length > 10_000) return null;
  if (r.extra !== undefined && !isCount(r.extra)) return null;
  const entries = (list: unknown): { h: string; at: number }[] | null => {
    if (!Array.isArray(list) || list.length > 10_000) return null;
    const out: { h: string; at: number }[] = [];
    const seen = new Set<string>();
    for (const c of list as unknown[]) {
      if (typeof c !== 'object' || c === null) return null;
      const { h, at } = c as { h?: unknown; at?: unknown };
      if (typeof h !== 'string' || !HEX64.test(h) || seen.has(h) || typeof at !== 'number' || !Number.isFinite(at)) return null;
      seen.add(h);
      out.push({ h, at });
    }
    return out;
  };
  const chats = entries(r.chats);
  const carry = r.carry === undefined ? [] : entries(r.carry);
  if (!chats || !carry) return null;
  // Resumo sem sal não tem como ter sido feito por nós.
  if ((chats.length > 0 || carry.length > 0) && r.salt === undefined) return null;
  return {
    day: r.day, ...(typeof r.salt === 'string' ? { salt: r.salt } : {}), chats, ...(r.extra !== undefined ? { extra: r.extra as number } : {}),
    ...(carry.length > 0 ? { carry } : {}),
  };
}

const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 (hex) do sal + a chave do nome (chatNameKey), pelo crypto.subtle do service worker. Sem ele, lança (o envio é recusado). */
export async function sha256Hex(salt: string, key: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('sem crypto.subtle');
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(salt + '\n' + key));
  return toHex(new Uint8Array(buf));
}

function randomSalt(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
}

export function createSendQueue(opts: {
  store: SendStore;
  countStore: CountStore;
  /**
   * Sessão 4.3: a contagem do dia dos envios a números novos (chrome.storage.local, NEW_NUMBER_COUNT_KEY). Sem ela, nenhum item
   * newNumber é autorizado nem começa (falha fechada).
   */
  newNumberCountStore?: DayCountStore;
  drafts: Pick<DraftQueue, 'take' | 'restore'> & Partial<Pick<DraftQueue, 'state'>>;
  /** Sessão 4.21: as travas do envio sem clique. Sem elas, nenhum sai sem clique. */
  guard?: AutoGuard;
  /** Sessão 4.21: o envio sem clique em andamento foi segurado: a digitação pode parar já. */
  onHold?: () => void;
  now?: () => number;
  /** Sorteio em [0, 1). */
  random?: () => number;
  newTicket?: () => string;
  /** Resumo de uma conversa: SHA-256 (hex) do sal + a chatNameKey. Padrão: crypto.subtle; sem ele, o envio é recusado (falha fechada). */
  digest?: (salt: string, key: string) => Promise<string>;
  /** Sal novo (hex), gerado uma vez. Padrão: 32 bytes de crypto.getRandomValues. */
  newSalt?: () => string;
}): SendQueue {
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const newTicket = opts.newTicket ?? (() => crypto.randomUUID());
  const digest = opts.digest ?? sha256Hex;
  const newSalt = opts.newSalt ?? randomSalt;
  const between = (min: number, max: number): number => min + Math.floor(Math.min(0.999999, Math.max(0, random())) * (max - min + 1));

  let state: SendState | undefined;
  /**
   * O envio que este service worker está rodando e o seu bilhete (só em memória: nunca persistido nem logado). used: o send_draft já
   * gastou o bilhete (dando certo ou não); sentChat: a conversa do send_draft que foi autorizado (só se deu certo); saveUsed (sessão
   * 4.4): o save_contact já gastou a vez dele (dando certo ou não); numberName (sessão 4.9): o nome que o open_number deste envio
   * devolveu com verifiedBy 'contact_info' (null: dois nomes diferentes, nenhum vale). Some com o envio (finish, ou outro envio).
   */
  let active: {
    id: string; ticket: string; used: boolean; sentChat?: string; saveUsed?: boolean; numberName?: string | null;
    /**
     * Sessão 4.21, só num envio sem clique. held: por que ele não pode mais sair; opened: a conversa que o open_chat com unique abriu; seen: a última
     * mensagem que o agente leu; gate: a chave da última pergunta, e asked, que ela já foi feita; passed: o sim já foi dado, e o Enter pode ter sido
     * apertado.
     */
    held?: HoldReason; opened?: string; seen?: string; gate?: string; asked?: true; passed?: true;
  } | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: (s: SendState) => Promise<T> | T): Promise<T> => {
    const run = chain.then(async () => fn(await load()));
    chain = run.catch(() => {});
    return run;
  };

  async function load(): Promise<SendState> {
    if (!state) {
      let raw: unknown = {};
      try {
        raw = (await opts.store.load()) ?? {};
      } catch {
        // Armazenamento indisponível: começa vazia.
      }
      state = parseSendState(raw);
    }
    if (sweep(state)) await save(state);
    return state;
  }

  /** Um 'sending' velho que não é deste service worker: não dá para saber se saiu; a fila para. */
  function sweep(s: SendState): boolean {
    const t = now();
    let changed = false;
    for (const e of s.sends) {
      if (e.status === 'sending' && e.id !== active?.id && t - e.updatedAt > STALE_SEND_MS) {
        loseSend(s, e, t);
        changed = true;
      }
    }
    return changed;
  }

  /** Um envio interrompido no meio: incerto, e a fila para. */
  function loseSend(s: SendState, e: SendEntry, t: number): void {
    e.status = 'failed';
    delete e.auto;
    if (progressOf(e)) e.uncertain = true;
    e.error = forSequence(e, forEntry(e, { code: SEND_LOST, message: 'O envio foi interrompido (a extensão reiniciou no meio). ' + UNKNOWN_SENT }));
    e.updatedAt = t;
    s.halted = { code: SEND_LOST, message: e.error.message, at: t };
    s.lastSend = { chat: e.chat, ok: false, code: SEND_LOST, at: t, ...lastReaction(e) };
  }

  async function save(s: SendState): Promise<void> {
    try {
      await opts.store.save(copy(s));
    } catch {
      // Falha ao guardar: a fila continua certa na memória deste service worker.
    }
  }

  const copy = (s: SendState): SendState => ({
    sends: s.sends.map((e) => ({ ...e, ...(e.error ? { error: { ...e.error } } : {}) })),
    ...(s.halted ? { halted: { ...s.halted } } : {}),
    ...(s.nextSendAt !== undefined ? { nextSendAt: s.nextSendAt } : {}),
    ...(s.nextSameChatAt !== undefined ? { nextSameChatAt: s.nextSameChatAt } : {}),
    ...(s.lastSend ? { lastSend: { ...s.lastSend } } : {}),
  });

  /**
   * O registro de hoje (SendCountRecord). ok false: não deu para ler (quem envia recusa). De outro dia: vazio (o sal fica) e regravado
   * assim, para os resumos de ontem saírem do disco. O formato antigo ({day, count}) vira extra. Um valor estragado conta como teto do
   * dia atingido (falha fechada) e é regravado assim, para a virada do dia zerar.
   */
  type DayRecord = { ok: true; day: string; salt?: string; chats: { h: string; at: number }[]; extra: number; carry: { h: string; at: number }[] };

  /** Os resumos que ainda estão na janela da hora terminada em t (um por resumo, a hora mais recente). */
  function inWindow(list: { h: string; at: number }[], t: number): { h: string; at: number }[] {
    const best = new Map<string, number>();
    for (const c of list) if (c.at > t - SEND_HOUR_WINDOW_MS) best.set(c.h, Math.max(best.get(c.h) ?? -Infinity, c.at));
    return [...best].map(([h, at]) => ({ h, at }));
  }

  /** O registro como vai para o storage (sem campos vazios). */
  const toStored = (c: Omit<DayRecord, 'ok'>): SendCountRecord => ({
    day: c.day, ...(c.salt !== undefined ? { salt: c.salt } : {}), chats: c.chats, ...(c.extra > 0 ? { extra: c.extra } : {}),
    ...(c.carry.length > 0 ? { carry: c.carry } : {}),
  });

  /**
   * O registro de hoje (SendCountRecord). ok false: não deu para ler (quem envia recusa). De outro dia: a contagem do dia zera, mas os
   * resumos que ainda estão nos últimos SEND_HOUR_WINDOW_MS passam para carry (só a janela da hora, que atravessa a virada das 8h); o
   * resto sai do disco (o sal fica). Um carry que saiu da janela também é apagado. O formato antigo ({day, count}) vira extra. Um valor
   * estragado conta como teto do dia atingido (falha fechada) e é regravado assim, para a virada do dia zerar.
   */
  async function readRecord(t: number): Promise<DayRecord | { ok: false }> {
    const today = sendDay(t);
    let raw: unknown;
    try {
      raw = await opts.countStore.load();
    } catch {
      return { ok: false };
    }
    if (raw === undefined || raw === null) return { ok: true, day: today, chats: [], extra: 0, carry: [] };
    const parsed = parseCountRecord(raw);
    if (!parsed) {
      const capped: SendCountRecord = { day: today, chats: [], extra: SEND_DAILY_CAP };
      try {
        await opts.countStore.save(capped);
      } catch {
        // Fica estragado: continua contando como teto atingido.
      }
      return { ok: true, day: today, chats: [], extra: SEND_DAILY_CAP, carry: [] };
    }
    const salt = parsed.salt;
    const oldCarry = parsed.carry ?? [];
    let rec: Omit<DayRecord, 'ok'>;
    let changed: boolean;
    if (parsed.day < today) {
      // Virada do dia: a contagem do dia (e a antiga) zera; só os resumos ainda na janela da hora ficam, para a hora.
      rec = { day: today, ...(salt !== undefined ? { salt } : {}), chats: [], extra: 0, carry: inWindow([...parsed.chats, ...oldCarry], t) };
      changed = true;
    } else {
      // O mesmo dia, ou um registro "do futuro" (gravado pelo código antigo, que virava à meia-noite, e lido antes das 8h; ou o relógio
      // voltou): nada zera (o lado seguro); ele é regravado com o dia de hoje (AAAA-MM-DD compara como texto).
      const carry = inWindow(oldCarry, t);
      rec = { day: today, ...(salt !== undefined ? { salt } : {}), chats: parsed.chats.map((c) => ({ ...c })), extra: parsed.extra ?? 0, carry };
      changed = carry.length !== oldCarry.length || parsed.day !== today;
    }
    if (changed) {
      try {
        await opts.countStore.save(toStored(rec));
      } catch {
        // Fica para a próxima leitura; o que saiu da janela ou é de outro dia já não conta.
      }
    }
    return { ok: true, ...rec };
  }

  /** A hora em que cada conversa contou na janela da hora (dia corrente e carry da véspera), por resumo. */
  const hourMap = (c: DayRecord, t: number): Map<string, number> => new Map(inWindow([...c.chats, ...c.carry], t).map((x) => [x.h, x.at]));

  /** As conversas que contam na janela de uma hora terminada em t, as horas em ordem. */
  const hourStamps = (c: DayRecord, t: number): number[] => [...hourMap(c, t).values()].sort((a, b) => a - b);

  /**
   * Sessão 4.3: a contagem de hoje dos envios a números novos (só {day, count}; ilegível recusa, estragado conta como o teto e é
   * regravado assim, para a virada do dia zerar). Sem o store, ilegível (falha fechada).
   */
  async function readNumberCount(t: number): Promise<{ ok: true; day: string; count: number } | { ok: false }> {
    // O dia do envio (sendDay, vira às SEND_DAY_START_HOUR): os envios a números novos viram junto com os tetos por conversa.
    const today = sendDay(t);
    const store = opts.newNumberCountStore;
    if (!store) return { ok: false };
    let raw: unknown;
    try {
      raw = await store.load();
    } catch {
      return { ok: false };
    }
    if (raw === undefined || raw === null) return { ok: true, day: today, count: 0 };
    const r = raw as { day?: unknown; count?: unknown };
    if (typeof r !== 'object' || typeof r.day !== 'string' || !DAY_RE.test(r.day) || typeof r.count !== 'number' || !Number.isInteger(r.count) || r.count < 0) {
      try {
        await store.save({ day: today, count: NEW_NUMBER_DAILY_CAP });
      } catch {
        // Fica estragado: continua contando como teto atingido.
      }
      return { ok: true, day: today, count: NEW_NUMBER_DAILY_CAP };
    }
    // De um dia anterior: zera. O mesmo dia, ou um registro "do futuro" (gravado pelo código antigo, que virava à meia-noite, e lido
    // antes das 8h; ou o relógio voltou): a contagem fica (o lado seguro, como no readRecord) e é regravada com o dia de hoje
    // (AAAA-MM-DD compara como texto).
    if (r.day < today) return { ok: true, day: today, count: 0 };
    if (r.day !== today) {
      try {
        await store.save({ day: today, count: r.count });
      } catch {
        // Fica para a próxima leitura; ela também conta como hoje.
      }
    }
    return { ok: true, day: today, count: r.count };
  }

  async function today(): Promise<SendToday> {
    const t = now();
    const c = await readRecord(t);
    if (!c.ok) return { day: sendDay(t), count: 0, cap: SEND_DAILY_CAP, hour: { count: 0, cap: SEND_HOURLY_CAP } };
    const stamps = hourStamps(c, t);
    const full = stamps.length >= SEND_HOURLY_CAP;
    return {
      day: c.day, count: c.chats.length + c.extra, cap: SEND_DAILY_CAP,
      hour: { count: stamps.length, cap: SEND_HOURLY_CAP, ...(full ? { freeAt: stamps[stamps.length - SEND_HOURLY_CAP]! + SEND_HOUR_WINDOW_MS } : {}) },
    };
  }

  interface CapPlan {
    /** Por id de envio aprovado: conversa nova com o teto do dia atingido (não sai hoje) ou segurada pela hora até heldUntil. */
    holds: Map<string, { dayCapped?: true; heldUntil?: number; now: 'day' | 'hour' | null }>;
  }

  /**
   * Os tetos aplicados aos aprovados, na ordem de aprovação. Para cada um: now diz se ele não pode começar agora (teto do dia ou da
   * hora, com a contagem de agora); dayCapped/heldUntil são a previsão do painel (contam também as conversas novas aprovadas antes
   * dele, que sairão antes: heldUntil é um limite de baixo). Sem registro legível, todos ficam sem poder começar (falha fechada).
   */
  async function planCaps(s: SendState, t: number): Promise<CapPlan | null> {
    const approved = s.sends.filter((e) => e.status === 'approved').sort((a, b) => a.approvedAt - b.approvedAt);
    const holds: CapPlan['holds'] = new Map();
    if (approved.length === 0) return { holds };
    const c = await readRecord(t);
    if (!c.ok) return null;
    const stamps = hourStamps(c, t);
    const dayCount = c.chats.length + c.extra;
    const todayHashes = new Set(c.chats.map((x) => x.h));
    const hourAt = hourMap(c, t);
    const newDay: string[] = [];
    const newHour: string[] = [];
    for (const e of approved) {
      const key = capKey(e);
      let h0: string | undefined;
      if (c.salt !== undefined) {
        try {
          h0 = await digest(c.salt, key);
        } catch {
          return null;
        }
      }
      const countedToday = h0 !== undefined && todayHashes.has(h0);
      const countedHour = h0 !== undefined && hourAt.has(h0);
      const h: { dayCapped?: true; heldUntil?: number; now: 'day' | 'hour' | null } = { now: null };
      if (!countedToday) {
        if (!newDay.includes(key)) newDay.push(key);
        if (dayCount + newDay.indexOf(key) >= SEND_DAILY_CAP) h.dayCapped = true;
        if (dayCount >= SEND_DAILY_CAP) h.now = 'day';
      }
      if (!countedHour) {
        if (!h.dayCapped) {
          if (!newHour.includes(key)) newHour.push(key);
          const slot = stamps.length + newHour.indexOf(key) - SEND_HOURLY_CAP;
          // A vaga desta conversa abre quando a (slot+1)-ésima mais antiga sai da janela; as que ainda vão sair contam a partir de agora.
          if (slot >= 0) h.heldUntil = (slot < stamps.length ? stamps[slot]! : t) + SEND_HOUR_WINDOW_MS;
        }
        // O teste de agora vale também para quem a previsão já dá como fora do dia (dayCapped): com a janela cheia, ele não começa
        // (senão o authorize recusaria com SEND_HOURLY_CAP e a fila pararia).
        if (stamps.length >= SEND_HOURLY_CAP && h.now === null) {
          h.now = 'hour';
          h.heldUntil ??= stamps[stamps.length - SEND_HOURLY_CAP]! + SEND_HOUR_WINDOW_MS;
        }
      }
      holds.set(e.id, h);
    }
    return { holds };
  }

  /** A visão com os tetos de cada aprovado (sem nomes nem resumos: só a hora e a marca). */
  async function annotate(s: SendState): Promise<SendEntry[]> {
    const sends = copy(s).sends;
    const plan = await planCaps(s, now());
    if (!plan) return sends;
    return sends.map((e) => {
      const h = plan.holds.get(e.id);
      if (!h) return e;
      return { ...e, ...(h.dayCapped ? { dayCapped: true as const } : {}), ...(h.heldUntil !== undefined ? { heldUntil: h.heldUntil } : {}) };
    });
  }

  /** Para o painel: ilegível aparece como o teto (é assim que o authorize e o tick o tratam). */
  async function numbersToday(): Promise<{ count: number; cap: number }> {
    const c = await readNumberCount(now());
    return { count: c.ok ? c.count : NEW_NUMBER_DAILY_CAP, cap: NEW_NUMBER_DAILY_CAP };
  }

  const find = (s: SendState, id: unknown): SendEntry | undefined =>
    typeof id === 'string' ? s.sends.find((e) => e.id === id) : undefined;

  // Envio sem clique (sessão 4.21) ---------------------------------------------------------------

  /** Ainda pode sair sem clique? null: pode. */
  const autoCheck = (s: SendState, e: SendEntry, counted = false): Promise<HoldReason | null> =>
    opts.guard ? opts.guard.check(e, s.sends, { halted: s.halted !== undefined, counted }) : Promise.resolve('not_live' as const);

  /** Volta o envio aos rascunhos (held: por que voltou a pedir o clique, sessão 4.21). */
  const restoreEntry = (e: SendEntry, held?: HoldReason) => opts.drafts.restore({
    id: e.id, chat: e.chat, ...(e.index !== undefined ? { index: e.index } : {}), text: e.text,
    ...moreOf(e.more), ...(e.uncertain ? { maybeSent: true as const } : {}),
    ...(e.quote !== undefined ? { quote: e.quote } : {}), ...emojiOf(e), ...reactionOf(e), ...targetOf(e), ...originsOf(e), ...(held ? { held } : heldOf(e)), status: 'pending',
    createdAt: e.createdAt, updatedAt: e.updatedAt,
  });

  /** Um envio sem clique que uma trava segurou: volta aos rascunhos ou, sem lugar neles, fica aqui parado. Não para a fila. */
  async function takeBack(s: SendState, e: SendEntry, reason: HoldReason): Promise<void> {
    const behind = followers(s, e);
    delete e.auto;
    delete e.hourHeldUntil;
    const r = await restoreEntry(e, reason).catch(() => null);
    if (r?.ok) s.sends = s.sends.filter((x) => x !== e);
    else {
      e.status = 'failed';
      e.held = reason;
      e.error = forSequence(e, { code: ErrorCode.AUTO_HELD, message: AUTO_BACK_MESSAGE });
      e.updatedAt = now();
    }
    for (const x of behind) if (x.auto) await takeBack(s, x, 'order');
  }

  /** Os sem clique que esperam atrás deste, na mesma conversa: se ele volta para o usuário, eles voltam junto. */
  const followers = (s: SendState, e: SendEntry): SendEntry[] =>
    s.sends.slice(s.sends.indexOf(e) + 1).filter((x) => x.auto && x.status === 'approved' && sameThread(x, e));

  /** O envio em andamento não pode mais: o próximo passo dele recusa. */
  function holdActive(reason: HoldReason): void {
    if (!active || active.passed || active.held) return;
    active.held = reason;
    try {
      opts.onHold?.();
    } catch {
      // Parar a digitação é só uma pressa: o Enter já está recusado.
    }
  }

  /** Confere todos os que entraram sem clique, na ordem. true se algum voltou. */
  async function reviewAuto(s: SendState): Promise<boolean> {
    let changed = false;
    for (const e of s.sends.filter((x) => x.auto)) {
      // Já voltou junto com um de antes.
      if (!e.auto) continue;
      if (e.status === 'approved') {
        const hold = await autoCheck(s, e);
        if (!hold) continue;
        await takeBack(s, e, hold);
        changed = true;
      } else if (e.status === 'sending' && active?.id === e.id && !active.passed && !active.held) {
        const hold = await autoCheck(s, e, active.gate !== undefined);
        if (hold) holdActive(hold);
      }
    }
    return changed;
  }

  /**
   * Um envio sem clique que não saiu, com certeza, e sem deixar nada na caixa: por que ele volta a pedir o clique, em vez de falhar e parar a fila
   * (as outras conversas seguem). null: trata como qualquer falha.
   */
  function heldReason(reply: SendReply, a: { held?: HoldReason } | undefined): HoldReason | null {
    if (!reply.ok || reply.outcome.ok || reply.typing !== undefined) return null;
    const { stage, error, quote, unknown, typedLeft } = reply.outcome;
    if (unknown || (quote !== 'none' && quote !== 'cancelled') || (typedLeft && !reply.boxCleared)) return null;
    // A conversa não lida, repetida ou sumida: só antes de abrir ou digitar.
    const early: Partial<Record<string, HoldReason>> = {
      [ErrorCode.CHAT_UNREAD]: 'unread', [ErrorCode.CHAT_AMBIGUOUS]: 'ambiguous', [ErrorCode.CHAT_NOT_FOUND]: 'not_found',
    };
    if (error.code === ErrorCode.AUTO_HELD) return a?.held ?? 'no_answer';
    if (a?.held && (error.code === ErrorCode.DRAFT_INTERRUPTED || error.code === ErrorCode.DRAFT_NOT_STARTED)) return a.held;
    if (error.code === ErrorCode.SEQUENCE_INTERRUPTED) return 'moved';
    // Um texto ou uma resposta do usuário na caixa: conferido antes do primeiro caractere, e nada foi tocado.
    if (stage === 'type' && !typedLeft && (error.code === ErrorCode.DRAFT_EXISTS || error.code === ErrorCode.QUOTE_PENDING)) return 'box';
    return stage === 'send' ? null : early[error.code] ?? null;
  }

  /** Um envio nunca passa um anterior da mesma conversa, com ou sem clique. A ordem é a da fila: a hora pode voltar. */
  const outOfTurn = (s: SendState, e: SendEntry): boolean => s.sends.slice(0, s.sends.indexOf(e))
    .some((x) => x.status === 'approved' && (x.auto || e.auto ? sameThread(x, e) : sameChatName(x.chat, e.chat)));

  /** Sessão 4.13: a pausa antes da mensagem seguinte de uma sequência: uma parte fixa e uma que cresce com o tamanho dela. */
  function sequencePause(text: string): number {
    const extra = Math.min(SEQUENCE_PAUSE_EXTRA_MAX_MS, text.length * SEQUENCE_PAUSE_PER_CHAR_MS);
    return between(SEQUENCE_PAUSE_MIN_MS, SEQUENCE_PAUSE_MAX_MS) + between(Math.floor(extra / 2), extra);
  }

  /**
   * Sessão 4.13: a mensagem da vez de uma sequência saiu, e há outras: ela passa para sent, e a seguinte fica aprovada para depois da pausa.
   * A sequência para (failed) se não deu para conferir a que saiu, ou se o usuário pediu para parar.
   */
  function advance(s: SendState, e: SendEntry & { more: string[] }, sent: { verified: boolean; lastId?: string | undefined }, openedAs: string | undefined, t: number): void {
    const [next, ...rest] = e.more;
    e.sent = [...(e.sent ?? []), e.text];
    e.text = next!;
    delete (e as SendEntry).more;
    Object.assign(e, moreOf(rest));
    // A citação era da primeira. E a posição na lista (index, para homônimas) mudou com o envio: a seguinte usa a conversa já aberta, e com
    // homônimas à vista o open_chat recusa (CHAT_AMBIGUOUS) em vez de abrir a errada.
    delete e.quote;
    delete e.index;
    delete e.rateWaits;
    delete e.hourHeldUntil;
    delete e.afterId;
    if (sent.verified && sent.lastId !== undefined) e.afterId = sent.lastId;
    if (e.newChat && openedAs !== undefined) e.openedAs ??= openedAs;
    e.updatedAt = t;
    const progress = progressOf(e)!;
    s.lastSend = { chat: e.chat, ok: true, verified: sent.verified, at: t, sequence: progress };
    const stopped = e.stopping === true;
    delete e.stopping;
    if (e.afterId !== undefined && !stopped) {
      e.status = 'approved';
      e.notBefore = t + sequencePause(e.text);
      return;
    }
    e.status = 'failed';
    if (e.afterId !== undefined) {
      e.error = { code: SEND_STOPPED, message: 'Você parou a sequência. ' + sequenceProgress(e) };
      return;
    }
    e.error = {
      code: SEND_UNVERIFIED,
      message: 'A ' + progress.sent + 'ª mensagem para "' + e.chat + '" saiu, mas não deu para conferi-la na conversa (ela não apareceu como esperado, ou alguém ' +
        'respondeu logo depois); confira a conversa. ' + sequenceProgress(e),
    };
    s.halted = { ...e.error, at: t };
  }

  /** Sessão 4.13: no meio de uma sequência, sem vaga no limite de ritmo (nada foi aberto): a da vez espera e tenta de novo. */
  function waitsForRate(e: SendEntry | undefined, reply: SendReply): boolean {
    return e?.sent !== undefined && reply.ok && !reply.outcome.ok && reply.outcome.stage === 'open' && reply.outcome.unknown !== true &&
      reply.outcome.error.code === ErrorCode.RATE_LIMITED && !e.stopping && (e.rateWaits ?? 0) < SEQUENCE_RATE_WAITS_MAX;
  }

  function finish(id: string, reply: SendReply): Promise<void> {
    return serial(async (s) => {
      const openedAs = active?.id === id ? active.sentChat : undefined;
      const run = active?.id === id ? active : undefined;
      if (active?.id === id) active = undefined;
      const t = now();
      const e = find(s, id);
      const chat = e?.chat ?? '';
      s.nextSendAt = t + between(SEND_GAP_MIN_MS, SEND_GAP_MAX_MS);
      s.nextSameChatAt = t + between(SEND_SAME_CHAT_GAP_MIN_MS, SEND_SAME_CHAT_GAP_MAX_MS);
      const automatic = e?.auto ? { automatic: true as const } : {};
      const backTo = e?.auto ? heldReason(reply, run) : null;
      if (e?.auto) {
        const sent = reply.ok && reply.outcome.ok ? reply.outcome.sent : undefined;
        await opts.guard?.settle(id, sent ? (sent.verified ? 'sent' : 'unsure') : maybeSent(reply) ? 'unsure' : 'held');
        if (sent?.verified && sent.lastId !== undefined) opts.guard?.sent(e.chat, sent.lastId);
      }
      if (e && backTo) {
        await takeBack(s, e, backTo);
      } else if (e && waitsForRate(e, reply)) {
        e.status = 'approved';
        e.rateWaits = (e.rateWaits ?? 0) + 1;
        e.notBefore = t + SEQUENCE_RATE_WAIT_MS;
        e.updatedAt = t;
      } else if (reply.ok && reply.outcome.ok && e?.more) {
        advance(s, e as SendEntry & { more: string[] }, reply.outcome.sent, openedAs, t);
        Object.assign(s.lastSend!, automatic);
      } else if (reply.ok && reply.outcome.ok) {
        const verified = reply.outcome.sent.verified;
        const progress = e ? progressOf(e) : undefined;
        s.sends = s.sends.filter((x) => x.id !== id);
        // Sessão 4.4: só um envio com saveContact tem o resultado do salvar. Sem contact na resposta (uma bridge que não fez o passo),
        // vale como não salvo (CONTACT_SAVE_SKIPPED): o painel nunca diz que salvou sem a bridge dizer.
        const contact: SaveContactOutcome | undefined = e?.saveContact !== undefined
          ? reply.outcome.contact ?? {
            ok: false, error: { code: ErrorCode.CONTACT_SAVE_SKIPPED, message: 'A bridge não fez o passo de salvar o contato.' },
          }
          : undefined;
        // Sem resposta do salvar (unknown), não dá para dizer que salvou nem que não: contactSaved fica ausente e vale contactUnknown.
        const contactUnknown = contact !== undefined && !contact.ok && contact.unknown === true;
        s.lastSend = {
          chat, ok: true, verified, at: t, ...automatic, ...lastReaction(e), ...(progress ? { sequence: { sent: progress.of, of: progress.of } } : {}),
          ...(contact && !contactUnknown ? { contactSaved: contact.ok } : {}),
          ...(contactUnknown ? { contactUnknown: true as const } : {}),
          ...(contact?.ok && e?.saveContact !== undefined ? { contactName: e.saveContact } : {}),
        };
        const contactError = contact && !contact.ok ? contactFailure(contact) : undefined;
        if (!verified) {
          // A parada do envio não verificado tem precedência (o código fica SEND_UNVERIFIED); o salvar contato, que nem foi tentado
          // (CONTACT_SAVE_SKIPPED), entra como uma frase a mais.
          s.halted = {
            code: SEND_UNVERIFIED,
            message: (e?.reaction ? 'A reação em "' + chat + '" foi clicada, mas a mensagem não mudou como esperado; confira a conversa.'
              : 'A mensagem para "' + chat + '" saiu, mas não apareceu na conversa como esperado; confira a conversa.') +
              (contactError ? ' O contato não foi salvo.' : ''),
            at: t,
          };
        } else if (contactError) {
          // A mensagem saiu e foi verificada, mas o contato não foi salvo (ou não dá para saber): a fila para até o usuário conferir.
          s.halted = { code: contactError.code, message: contactError.message, at: t };
        }
      } else {
        if (e && progressOf(e) && maybeSent(reply)) e.uncertain = true;
        const error = forSequence(e, forEntry(e, sendFailure(reply, e?.quote !== undefined && !e.reaction, e?.newChat === true && e.openedAs === undefined, e?.newNumber === true)));
        if (e) {
          delete e.stopping;
          delete e.auto;
          e.status = 'failed';
          e.error = error;
          e.updatedAt = t;
        }
        s.halted = { code: error.code, message: error.message, at: t };
        s.lastSend = { chat, ok: false, code: error.code, at: t, ...automatic, ...lastReaction(e) };
      }
      // Um que voltou a pedir o clique segura os seguintes da mesma conversa.
      if (e) await reviewAuto(s);
      await save(s);
    });
  }

  function clearHalt(s: SendState): void {
    delete s.halted;
    // O primeiro depois de retomar também espera um pouco (dá tempo de parar), como depois de uma aprovação.
    const wait = now() + between(SEND_FIRST_DELAY_MIN_MS, SEND_FIRST_DELAY_MAX_MS);
    s.nextSendAt = Math.max(s.nextSendAt ?? 0, wait);
    s.nextSameChatAt = Math.max(s.nextSameChatAt ?? 0, wait);
  }

  /**
   * O usuário resolveu o cartão que parou a fila (voltou aos rascunhos ou descartou): sem mais nada aprovado, não há o que retomar, e a
   * parada sai junto. Com outros esperando, ou sem saber se a mensagem saiu, ela fica até ele retomar.
   */
  function settleHalt(s: SendState, e: SendEntry): void {
    const h = s.halted;
    if (!h || e.status !== 'failed' || h.code !== e.error?.code || h.at !== e.updatedAt) return;
    if (s.sends.some((x) => x.status !== 'failed') || e.uncertain || [UNKNOWN_SENT, UNKNOWN_REACTED].some((u) => h.message.includes(u))) return;
    clearHalt(s);
  }

  return {
    approve: (id, text, choice) => serial(async (s) => {
      // Sessão 4.13: numa sequência, a lista das mensagens (o take confere uma por uma).
      if (!draftIdSchema.safeParse(id).success || (typeof text !== 'string' && !Array.isArray(text)) || (choice !== undefined && typeof choice !== 'boolean')) {
        return fail(ErrorCode.BAD_REQUEST, 'Aprovação inválida (id do rascunho e o texto mostrado no painel).');
      }
      if (find(s, id)) return fail(ErrorCode.BAD_REQUEST, 'Esse rascunho já está na fila de envios.');
      if (s.sends.length >= SEND_QUEUE_MAX) {
        return fail(ErrorCode.SEND_QUEUE_FULL, 'A fila de envios está cheia (' + SEND_QUEUE_MAX + '); espere sair ou volte algum aos rascunhos. Nada foi aprovado.');
      }
      // Sessão 4.3: uma conversa nova com número de cada vez. Conferido dentro do take (antes de tirar o rascunho), com esta fila
      // parada (estamos na fila de operações daqui): qualquer outro item com número aqui, em qualquer estado, recusa.
      const taken = await opts.drafts.take(id, text, (d) =>
        d.newNumber && s.sends.some((x) => x.newNumber)
          ? {
            code: ErrorCode.NEW_NUMBER_BUSY,
            message: 'Já há um envio a um número novo na fila (um de cada vez): espere ele sair, ou cancele ou descarte aquele. Nada foi aprovado.',
          }
          : null, choice);
      if (!taken.ok) return taken;
      const d: DraftEntry = taken.value;
      const t = now();
      const entry: SendEntry = {
        id: d.id, chat: d.chat, ...(d.index !== undefined ? { index: d.index } : {}), text: d.text, ...moreOf(d.more),
        ...(d.quote !== undefined ? { quote: d.quote } : {}), ...emojiOf(d), ...reactionOf(d), ...targetOf(d), ...originsOf(d), status: 'approved',
        createdAt: d.createdAt, approvedAt: t, notBefore: t + between(SEND_FIRST_DELAY_MIN_MS, SEND_FIRST_DELAY_MAX_MS), updatedAt: t,
      };
      s.sends = [...s.sends, entry];
      await save(s);
      opts.guard?.userActed(entry, true);
      return { ok: true, value: { approved: true as const, notBefore: entry.notBefore } };
    }),

    approveAuto: (id) => serial(async (s) => {
      const guard = opts.guard;
      if (!guard || !opts.drafts.state) return 'not_live';
      if (find(s, id)) return 'error';
      const d = (await opts.drafts.state()).drafts.find((x) => x.id === id);
      if (!d || d.status !== 'pending') return 'error';
      const hold = await guard.consider(d, s.sends, s.halted !== undefined);
      if (hold) return hold;
      // Sempre sobra lugar para o que o usuário aprovar com o clique.
      if (s.sends.length >= SEND_QUEUE_MAX || s.sends.filter((x) => x.auto || x.held !== undefined).length >= AUTO_QUEUE_MAX) return 'queue_full';
      const taken = await opts.drafts.take(id, d.more ? textsOf(d) : d.text);
      if (!taken.ok) return 'error';
      const t = now();
      s.sends = [...s.sends, {
        id, chat: d.chat, text: d.text, ...moreOf(d.more), ...(d.quote !== undefined ? { quote: d.quote } : {}), ...emojiOf(d), auto: true, status: 'approved',
        createdAt: d.createdAt, approvedAt: t, notBefore: t + between(AUTO_FIRST_DELAY_MIN_MS, AUTO_FIRST_DELAY_MAX_MS), updatedAt: t,
      }];
      await save(s);
      return null;
    }),

    review: () => serial(async (s) => {
      if (await reviewAuto(s)) await save(s);
    }),

    gate: (key) => serial(async (s) => {
      const a = active;
      if (!a || a.gate === undefined || a.gate !== key || a.asked) return false;
      a.asked = true;
      const e = find(s, a.id);
      if (!e?.auto || e.status !== 'sending') return false;
      const hold = a.held ?? await autoCheck(s, e, true);
      // O usuário pode ter parado este envio durante a conferência.
      if (hold ?? a.held) {
        a.held ??= hold!;
        return false;
      }
      a.passed = true;
      return true;
    }),

    openStep: (params) => serial(async (s) => {
      const a = active;
      const e = a && !a.used ? find(s, a.id) : undefined;
      if (!a || !e?.auto || e.status !== 'sending') return { ok: true, value: params };
      if (a.held) return autoHeld();
      return {
        ok: true,
        value: { ...params, name: e.chat, index: undefined, allowUnread: false, allowMarked: false, verifyRow: true, ...(e.sent === undefined ? { unique: true } : {}) },
      };
    }),

    typeStep: () => serial(async (s) => {
      const e = active && !active.used ? find(s, active.id) : undefined;
      if (!e?.auto) return { ok: true, value: {} };
      return active!.held ? autoHeld() : { ok: true, value: { stoppable: true as const } };
    }),

    noteOpened: (name) => serial((s) => {
      if (active && !active.used && find(s, active.id)?.auto) active.opened = name;
    }),

    cancel: (id) => serial(async (s) => {
      const e = find(s, id);
      if (!e) return notFound();
      // Sessão 4.21: um que saiu sem clique para até o último instante; depois dele, só o resto de uma sequência.
      if (e.status === 'sending' && e.auto && active?.id === e.id && !active.passed) {
        holdActive('cancelled');
        return { ok: true, value: { cancelled: true as const } };
      }
      if (e.status === 'sending' && e.more) {
        e.stopping = true;
        await save(s);
        return { ok: true, value: { cancelled: true as const } };
      }
      if (e.status === 'sending') return sendingNow();
      const behind = followers(s, e);
      const r = await restoreEntry(e, e.auto ? 'cancelled' : undefined);
      if (!r.ok) {
        // Sessões 4.13 e 4.14: sem lugar nos rascunhos (já há um dessa conversa, ou a fila está cheia), o envio para do mesmo jeito: fica
        // aqui, sem aprovação, até voltar aos rascunhos ou ser descartado.
        if (e.status === 'approved') {
          e.status = 'failed';
          delete e.auto;
          e.error = {
            code: SEND_STOPPED,
            message: progressOf(e) ? 'Você parou a sequência. ' + sequenceProgress(e)
              : e.reaction ? 'Você parou este pedido: nada mudou na mensagem.' : 'Você parou este envio: a mensagem não saiu.',
          };
          e.updatedAt = now();
          await save(s);
        }
        return fail(r.error.code, notRestored(e) + ' ' + r.error.message);
      }
      s.sends = s.sends.filter((x) => x !== e);
      settleHalt(s, e);
      for (const x of behind) if (x.auto) await takeBack(s, x, 'order');
      await save(s);
      return { ok: true, value: { cancelled: true as const } };
    }),

    discard: (id) => serial(async (s) => {
      const e = find(s, id);
      if (!e) return notFound();
      if (e.status === 'sending') return sendingNow();
      s.sends = s.sends.filter((x) => x !== e);
      settleHalt(s, e);
      await save(s);
      return { ok: true, value: { discarded: true as const } };
    }),

    resume: () => serial(async (s) => {
      if (s.halted) {
        clearHalt(s);
        await save(s);
      }
      return { ok: true, value: { resumed: true as const } };
    }),

    state: () => serial(async (s) => ({ ...copy(s), sends: await annotate(s), today: await today(), newNumbers: await numbersToday() })),

    snapshot: () => serial((s) => copy(s)),

    adopt: (raw) => serial(async (s) => {
      const from = parseSendState(raw);
      const t = now();
      let n = 0;
      if (!s.halted && from.halted) s.halted = from.halted;
      if (!s.lastSend && from.lastSend) s.lastSend = from.lastSend;
      s.nextSendAt = Math.max(s.nextSendAt ?? 0, from.nextSendAt ?? 0);
      s.nextSameChatAt = Math.max(s.nextSameChatAt ?? 0, from.nextSameChatAt ?? 0);
      for (const e of from.sends) {
        const taken = s.sends.some((x) => x.id === e.id || (e.newNumber && x.newNumber));
        if (taken || s.sends.length >= SEND_QUEUE_MAX) continue;
        delete e.hourHeldUntil;
        delete e.auto;
        if (e.status === 'sending') loseSend(s, e, t);
        else if (e.status === 'approved') {
          e.status = 'failed';
          e.error = forSequence(e, { code: SEND_RELOADED, message: RELOADED_MESSAGE });
          e.updatedAt = t;
        }
        s.sends.push(e);
        n++;
      }
      await save(s);
      return n;
    }),

    summaries: () => serial(async (s) => ({
      sends: (await annotate(s)).map(summarizeSend),
      ...(s.halted ? { halted: { code: s.halted.code, at: s.halted.at } } : {}),
      today: await today(),
      ...(s.nextSendAt !== undefined ? { nextSendAt: s.nextSendAt } : {}),
      // O nome do contato salvo (contactName) fica só no painel: o list_sends diz só se salvou (contactSaved).
      ...(s.lastSend ? { lastSend: (({ contactName: _name, ...rest }) => rest)(s.lastSend) } : {}),
    })),

    authorize: (params) => serial(async (s) => {
      const parsed = sendDraftParamsSchema.safeParse(params ?? {});
      // O bilhete é consumido na primeira chamada, dê certo ou não (um bilhete errado também queima o certo: falha fechada).
      const a = active;
      if (a) {
        const fresh = !a.used;
        a.used = true;
        if (!parsed.success || !fresh || parsed.data.ticket !== a.ticket) return notAuthorized();
      } else {
        return notAuthorized();
      }
      const e = find(s, a.id);
      if (!e || e.status !== 'sending') return notAuthorized();
      if (e.newNumber) {
        // Sessão 4.3: o título em que o type_draft digitou tem os dígitos do número da fila (ou é o título do perfil que o usuário
        // confirmou, como o fluxo da bridge também aceita: uma conta comercial mostra o nome no cabeçalho). Sessão 4.9: ou é o nome que
        // o open_number deste envio devolveu depois de conferir o número nos dados do contato.
        if (!numberTitleOk(a, e, parsed.data.chat)) return notAuthorized();
      } else if (foldName(parsed.data.chat) !== foldName(e.chat)) {
        return notAuthorized();
      }
      // Sessão 4.21: sem clique, decide de novo, e só na conversa que a pesquisa mostrou ser a única com o nome exato (no meio de uma sequência, a
      // mensagem anterior, com o id dela, já diz qual é).
      if (e.auto) {
        const mine = sameChatName(parsed.data.chat, e.chat) && (a.opened !== undefined ? sameChatName(a.opened, e.chat) : e.afterId !== undefined);
        a.held ??= mine ? await autoCheck(s, e) ?? undefined : 'title';
        if (a.held) return autoHeld();
      }
      const t = now();
      const c = await readRecord(t);
      if (!c.ok) return fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Não deu para ler a contagem de envios de hoje: nada foi enviado.');
      // Os tetos contam conversas: o resumo da conversa da fila (a chatNameKey, a mesma regra estrita do envio, com o sal local), nunca o nome.
      const salt = c.salt ?? newSalt();
      let h: string;
      try {
        h = await digest(salt, capKey(e));
      } catch {
        return fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Não deu para conferir a contagem de envios de hoje: nada foi enviado.');
      }
      if (!/^[0-9a-f]{64}$/.test(h)) return fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Não deu para conferir a contagem de envios de hoje: nada foi enviado.');
      const chats = c.chats.map((x) => ({ ...x }));
      const mine = chats.find((x) => x.h === h);
      if (!mine && chats.length + c.extra >= SEND_DAILY_CAP) {
        return fail(ErrorCode.SEND_DAILY_CAP, 'O teto de ' + SEND_DAILY_CAP + ' conversas por dia foi atingido: nada foi enviado.');
      }
      // A janela da hora vale o dia corrente e o carry da véspera (ela atravessa a virada do dia do envio, às 8h).
      const hours = hourMap(c, t);
      const hourAt = hours.get(h);
      if (hourAt === undefined && hours.size >= SEND_HOURLY_CAP) {
        return fail(ErrorCode.SEND_HOURLY_CAP, 'O limite de ' + SEND_HOURLY_CAP + ' conversas por hora foi atingido: nada foi enviado.');
      }
      // Já contou na janela (hoje ou na véspera): a hora dela fica; senão, conta agora.
      const at = hourAt ?? t;
      if (!mine) chats.push({ h, at });
      else mine.at = at;
      // O resumo passa do carry para o dia: um por resumo.
      const carry = c.carry.filter((x) => x.h !== h);
      if (e.newNumber) {
        // Sessão 4.3: além dos tetos por conversa (a chave é o número canônico, capKey), o teto de envios a números novos.
        const nc = await readNumberCount(t);
        if (!nc.ok) return fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Não deu para ler a contagem de envios a números novos de hoje: nada foi enviado.');
        if (nc.count >= NEW_NUMBER_DAILY_CAP) {
          return fail(ErrorCode.NEW_NUMBER_DAILY_CAP, 'O teto de ' + NEW_NUMBER_DAILY_CAP + ' envios por dia a números novos foi atingido: nada foi enviado.');
        }
        try {
          // As duas contagens são guardadas antes de liberar (a de números novos primeiro): se uma falhar, nada sai.
          await opts.newNumberCountStore!.save({ day: nc.day, count: nc.count + 1 });
        } catch {
          return fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Não deu para guardar a contagem de envios a números novos de hoje: nada foi enviado.');
        }
      }
      try {
        // Conta antes de liberar: se o service worker morrer depois do Enter, o envio já está contado.
        await opts.countStore.save(toStored({ day: c.day, salt, chats, extra: c.extra, carry }));
      } catch {
        return fail(ErrorCode.SEND_NOT_AUTHORIZED, 'Não deu para guardar a contagem de envios de hoje: nada foi enviado.');
      }
      if (e.auto) {
        a.held ??= await opts.guard!.count(e) ?? undefined;
        if (a.held) return autoHeld();
        a.gate = newTicket();
      }
      // Sessão 4.4: só um send_draft autorizado abre a vez do save_contact, e na mesma conversa.
      a.sentChat = parsed.data.chat;
      // Sessão 4.12: numa reação, o que vai à aba é o emoji e a mensagem, nunca um texto para digitar ou enviar.
      if (e.reaction) {
        const emoji = REACTION_EMOJIS.find((x) => x === e.text);
        if (emoji === undefined || e.quote === undefined) return notAuthorized();
        return { ok: true, value: { chat: parsed.data.chat, id: e.quote, emoji, target: { ...e.reaction } } };
      }
      // A citação também vem da fila: o content script confere a pendente contra essa mensagem antes do Enter. Num item newNumber
      // (sessão 4.3), o número da fila também: o content script só aperta Enter na conversa que o open_number abriu para ele.
      return {
        ok: true,
        value: {
          chat: parsed.data.chat, text: e.text, quoting: e.quote !== undefined, ...(e.quote !== undefined ? { quote: e.quote } : {}),
          ...(e.newNumber ? { number: e.chat } : {}),
          // Sessão 2.7: o modo dos emoticons também só vem da fila, e sempre explícito.
          emojiConversion: e.emojiConversion === true,
          ...(e.afterId !== undefined ? { after: e.afterId } : a.seen !== undefined ? { after: a.seen } : {}),
          ...(a.gate === undefined ? {} : { gate: a.gate }),
        },
      };
    }),

    authorizeSave: (params) => serial(async (s) => {
      const parsed = saveContactParamsSchema.safeParse(params ?? {});
      const a = active;
      if (!a) return saveNotAuthorized();
      // Uso único: a primeira chamada queima a vez, dê certo ou não (um bilhete errado também queima a vez do certo).
      const fresh = a.saveUsed !== true;
      a.saveUsed = true;
      if (!parsed.success || !fresh || parsed.data.ticket !== a.ticket) return saveNotAuthorized();
      // O send_draft deste envio já foi autorizado (a mensagem foi à aba), e o salvar é na mesma conversa em que ela saiu.
      if (!a.used || a.sentChat === undefined || parsed.data.chat !== a.sentChat) return saveNotAuthorized();
      const e = find(s, a.id);
      // Sessão 4.7: um item desmarcado (declinedContact) nunca salva, nem se um saveContact sobrasse junto.
      if (!e || e.status !== 'sending' || !e.newNumber || e.saveContact === undefined || e.declinedContact !== undefined) return saveNotAuthorized();
      // Como no authorize: o título tem os dígitos do número da fila, é o título do perfil que o usuário confirmou ou (sessão 4.9) o
      // nome que o open_number deste envio conferiu nos dados do contato.
      if (!numberTitleOk(a, e, parsed.data.chat)) return saveNotAuthorized();
      // Sessão 4.9: sync sempre explícito, tirado só desta fila: o opt-out do usuário para este contato ou, sem ele, o padrão
      // (SYNC_CONTACT_WITH_PHONE_DEFAULT: todo contato salvo sincroniza com o celular, decisão do usuário de 2026-12-22).
      const sync = e.syncContact === false ? false : SYNC_CONTACT_WITH_PHONE_DEFAULT;
      const value = saveContactContentParamsSchema.safeParse({ chat: parsed.data.chat, number: e.chat, name: e.saveContact, sync });
      if (!value.success) return saveNotAuthorized();
      return { ok: true, value: value.data };
    }),

    closeTicket: (ticket) => serial(() => {
      if (!active || active.ticket !== ticket) return false;
      const unused = !active.used;
      active.used = true;
      active.saveUsed = true;
      return unused;
    }),

    tick: (ctx) => serial(async (s): Promise<TickResult> => {
      // Aprovações vencidas (mais de SEND_APPROVAL_TTL_MS, ou de outro dia do envio) não saem mais: viram failed, sem parar a fila.
      // Sessão 4.5: a espera pelo teto por hora não gasta a validade: o prazo conta do fim da última espera (hourHeldUntil, guardado),
      // e a virada do dia do envio continua vencendo.
      const t0 = now();
      let expired = false;
      const held = await planCaps(s, t0);
      const ttlOver = (e: SendEntry): boolean => t0 - Math.max(e.approvedAt, e.hourHeldUntil ?? 0) > SEND_APPROVAL_TTL_MS;
      for (const e of s.sends) {
        const h = held?.holds.get(e.id);
        // Uma aprovação que já venceu não ganha prazo novo por ter ficado segurada agora.
        if (e.status !== 'approved' || h?.now !== 'hour' || ttlOver(e)) continue;
        const until = h.heldUntil ?? t0;
        if (e.hourHeldUntil === undefined || until > e.hourHeldUntil) {
          e.hourHeldUntil = until;
          expired = true;
        }
      }
      for (const e of s.sends) {
        if (e.status === 'approved' && (ttlOver(e) || sendDay(e.approvedAt) !== sendDay(t0))) {
          e.status = 'failed';
          e.error = forSequence(e, { code: SEND_EXPIRED, message: 'A aprovação venceu sem a mensagem sair; aprove de novo se ainda quiser.' });
          e.updatedAt = t0;
          expired = true;
        }
      }
      // Sessão 4.21: também sem conexão, com a fila parada e depois de um reinício: é aí que os sem clique voltam a pedi-lo.
      if (await reviewAuto(s) || expired) await save(s);
      if (s.halted || active) return {};
      // Um 'sending' de um service worker que morreu: espera o sweep (a fila vai parar).
      const stale = s.sends.find((e) => e.status === 'sending');
      if (stale) return { wakeAt: stale.updatedAt + STALE_SEND_MS + 1 };
      const approved = s.sends.filter((e) => e.status === 'approved' && !outOfTurn(s, e));
      if (approved.length === 0 || !ctx.connected) return {};
      let t = now();
      // Tetos por conversa (sessão 4.5): uma conversa nova com o teto do dia atingido não sai hoje (sem acordar: vence na virada do
      // dia); com a janela da hora cheia, ela espera a mais antiga sair. As que já contaram passam (não gastam de novo).
      const plan = await planCaps(s, t);
      if (!plan) return {};
      const hold = (e: SendEntry) => plan.holds.get(e.id)?.now ?? null;
      let eligible = approved.filter((e) => hold(e) !== 'day');
      // Sessão 4.3: no teto de números novos (ou contagem ilegível), os itens com número esperam (e vencem como no teto do dia); os
      // outros, atrás deles, seguem.
      if (eligible.some((e) => e.newNumber)) {
        const nc = await readNumberCount(t);
        if (!nc.ok || nc.count >= NEW_NUMBER_DAILY_CAP) eligible = eligible.filter((e) => !e.newNumber);
      }
      if (eligible.length === 0) return {};
      t = now();
      const freeAt = (e: SendEntry): number => (hold(e) === 'hour' ? plan.holds.get(e.id)?.heldUntil ?? t + SEND_HOUR_WINDOW_MS : 0);
      // Na ordem da fila, que é a de aprovação.
      const ready = eligible.filter((e) => e.notBefore <= t && hold(e) === null);
      // Sessão 4.13: uma sequência que já começou vai até o fim antes de qualquer outro envio, com a pausa dela (não os intervalos da fila).
      const running = eligible.find((e) => e.sent !== undefined && hold(e) === null);
      if (running && running.notBefore > t) return { wakeAt: running.notBefore };
      const next = running ?? ready[0];
      if (!next) return { wakeAt: Math.min(...eligible.map((e) => Math.max(e.notBefore, freeAt(e), gapUntil(s, e)))) };
      // Na ordem de aprovação: o intervalo depois do último envio (mais curto se for a mesma conversa, sessão 4.5).
      const gap = running ? 0 : gapUntil(s, next);
      if (t < gap) return { wakeAt: gap };
      if (next.auto) {
        const hold = await autoCheck(s, next);
        if (hold) {
          await takeBack(s, next, hold);
          await save(s);
          return { wakeAt: now() };
        }
      }
      // Daqui até marcar o envio não há await: o aceite confere busy() do mesmo jeito.
      if (ctx.acceptBusy()) return {};
      const ticket = newTicket();
      const seen = next.auto && next.sent === undefined ? opts.guard?.seen(next.chat) : undefined;
      active = { id: next.id, ticket, used: false, ...(seen === undefined ? {} : { seen }) };
      const before = next.updatedAt;
      next.status = 'sending';
      next.updatedAt = t;
      try {
        // Falha fechada: sem o 'sending' guardado, um worker que morresse no meio não saberia que um envio pode ter saído.
        await opts.store.save(copy(s));
      } catch {
        next.status = 'approved';
        next.updatedAt = before;
        active = undefined;
        return {};
      }
      const id = next.id;
      const payload = payloadOf(next);
      const automatic = next.auto;
      // Roda fora da fila de operações: o authorize do send_draft chega no meio.
      const done = (async () => {
        let reply: SendReply;
        try {
          reply = await (automatic ? ctx.send(ticket, payload, true) : ctx.send(ticket, payload));
        } catch {
          reply = { ok: false, code: 'DISCONNECTED' };
        }
        await finish(id, reply);
      })();
      return { started: { id, done } };
    }),

    busy: () => active !== undefined,

    newNumbers: () => serial((s) => s.sends.filter((e) => e.newNumber).map((e) => e.chat)),

    typeAfter: ({ chat, text }) => serial((s) => {
      const e = active && !active.used ? find(s, active.id) : undefined;
      return e?.status === 'sending' && e.text === text && foldName(chat) === foldName(e.chat) ? e.afterId ?? active!.seen : undefined;
    }),

    noteNumberOpened: (number, name) => serial((s) => {
      const a = active;
      // Só o envio em andamento, antes do send_draft dele (o open_number vem antes; um aceite nunca corre junto de um envio).
      if (!a || a.used || typeof number !== 'string' || typeof name !== 'string') return false;
      const e = find(s, a.id);
      if (!e || e.status !== 'sending' || !e.newNumber || e.chat !== number) return false;
      // Revisão da sessão 4.9: um nome com forma de telefone nunca é registrado (com os dígitos certos, o samePhone já aceita).
      if (chatNameKey(name) === '' || name.length > CHAT_NAME_MAX || phoneDigits(name) !== null) return false;
      // Um segundo nome diferente no mesmo envio: nenhum dos dois vale (falha fechada).
      if (a.numberName === null || (a.numberName !== undefined && !sameChatName(a.numberName, name))) {
        a.numberName = null;
        return false;
      }
      a.numberName = name;
      return true;
    }),
  };
}

/**
 * Sessões 4.3 e 4.9: o título em que o fluxo digitou (ou vai salvar) é a conversa do item newNumber e: tem os dígitos do número da fila,
 * é o título do perfil que o usuário confirmou, ou é o nome que o open_number deste envio devolveu conferindo o número nos dados do
 * contato (numberName, só na memória do envio em andamento).
 */
function numberTitleOk(a: { numberName?: string | null }, e: SendEntry, chat: string): boolean {
  if (samePhone(chat, e.chat)) return true;
  if (e.profile !== undefined && sameChatName(chat, e.profile.title)) return true;
  return typeof a.numberName === 'string' && sameChatName(chat, a.numberName);
}
