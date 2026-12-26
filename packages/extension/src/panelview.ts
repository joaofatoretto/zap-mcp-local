import {
  DRAFT_TEXT_MAX, NEW_NUMBER_DAILY_CAP, SEND_APPROVAL_TTL_MS, SEND_CLICK_LOCK_MS, SEND_DAILY_CAP, SEND_DAY_START_HOUR, SEND_FIRST_DELAY_MAX_MS,
  SEND_FIRST_DELAY_MIN_MS, SEND_HOURLY_CAP, REACTION_EXCERPT_MAX, SEND_QUEUE_MAX, WHATSAPP_EMOTICONS, foldChatName, formatPhoneForDisplay, hasEmptyListItemInside,
  LITERAL_EMOTICONS_MAX, hasWhatsAppBullet, tooManyLiteralEmoticons, whatsAppEmoticonsIn,
} from '@zap/shared';
import type { ReactionTarget } from '@zap/shared';
import type { NumberProfile, ProtocolError } from '@zap/shared';
import { acceptedNotice, draftTextProblem, textsOf } from './drafts';
import type { DraftEntry, LastAccept } from './drafts';
import { dataWarnings } from './datawarn';
import {
  PANEL_ACCEPT, PANEL_APPROVE_SEND, PANEL_CANCEL_SEND, PANEL_DISCARD, PANEL_DISCARD_SEND, PANEL_DISMISS, PANEL_DISMISS_QUEUE_NOTICE, PANEL_EDIT, PANEL_GET,
  PANEL_REMOVE_PART, PANEL_RESOLVE_SENT, PANEL_RESUME_SENDS, PANEL_SET_SAVE_CONTACT,
} from './panelapi';
import { AUTO_BACK_MESSAGE, SEND_EXPIRED, SEND_RELOADED, SEND_STOPPED, gapUntil, progressOf, sentNotice } from './sends';
import type { SendEntry, SendsView } from './sends';
import { queueNoticeText } from './queuekeeper';
import type { ConnStatusRecord, PanelReply, PanelSnapshot } from './panelapi';
import { createAutoView, heldWhy } from './autoview';

/**
 * Render e estado do painel lateral (sessão 2.3), separados do chrome.* para testar com jsdom. Todo conteúdo (nomes de conversas,
 * textos, mensagens de erro) entra só por textContent e createElement: nada vira HTML, e nenhum atributo vem de dado.
 */

export interface PanelApi {
  /** chrome.runtime.sendMessage para o service worker. */
  send(message: unknown): Promise<unknown>;
  /** chrome.runtime.openOptionsPage. */
  openOptions(): void;
  now?(): number;
  /** Sessão 4.20: os textos de quando o envio automático já envia (padrão: AUTO_SEND_LIVE). */
  autoLive?: boolean;
}

export type StatusTone = 'ok' | 'busy' | 'warn' | 'bad';
export interface StatusView {
  tone: StatusTone;
  label: string;
  detail?: string;
  /** Mostra o atalho para as opções (token). */
  options?: boolean;
}

/** O cabeçalho do painel para cada estado da conexão. */
export function describeStatus(conn: ConnStatusRecord | null): StatusView {
  switch (conn?.state) {
    case 'connected':
      return { tone: 'ok', label: 'Conectado' };
    case 'idle':
    case 'connecting':
    case 'authenticating':
      return { tone: 'busy', label: 'Conectando…' };
    case 'disconnected':
      return { tone: 'warn', label: 'Desconectado', detail: 'A bridge não respondeu; a extensão tenta de novo sozinha. Ela está rodando no WSL (pnpm bridge)?' };
    case 'auth_failed':
      return { tone: 'bad', label: 'Token inválido', detail: 'A bridge recusou o token. Cole nas opções o token de ~/.config/zap/token.', options: true };
    case 'no_token':
      return { tone: 'bad', label: 'Sem token', detail: 'Salve nas opções o token da bridge (~/.config/zap/token).', options: true };
    case 'replaced':
      return { tone: 'warn', label: 'Substituída', detail: 'Outra instância da extensão (outro perfil ou janela do Chrome) assumiu a conexão; esta tenta de novo em 5 minutos.' };
    default:
      return { tone: 'warn', label: 'Sem notícia', detail: 'O service worker da extensão ainda não respondeu.' };
  }
}

/** Hora curta (e o dia, se não for hoje). */
export function formatWhen(at: number, now: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString()
    ? time
    : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + time;
}

/** Quantos caracteres conta o limite (como o schema: CRLF vira uma quebra). */
export const draftLength = (text: string): number => text.replace(/\r\n?/g, '\n').length;

/** Aviso de sucesso fica visível por este tempo depois do aceite (ou até o usuário fechar). */
export const NOTICE_TTL_MS = 15 * 60_000;

const NOT_CONNECTED_REASON = 'Sem conexão com a bridge: aceitar fica desligado até conectar.';
const BUSY_REASON = 'Outro rascunho está sendo digitado; espere ele terminar.';
const SEND_QUEUE_FULL_REASON = 'A fila de envios está cheia (' + SEND_QUEUE_MAX + '); espere sair ou volte algum aos rascunhos.';
/**
 * Dicas dos dois botões de cada rascunho (sessão 4.5): "Enviar" é o principal e "Aceitar" o secundário, porque o usuário clicou em
 * "Aceitar" achando que enviava. O rótulo "Aceitar" fica (é a palavra das mensagens de erro, das tools e da documentação); a dica diz
 * que ele não envia. Desde o teste ao vivo, "Enviar" aprova com um clique (sem confirmação): os avisos ficam no próprio cartão.
 */
/**
 * Depois de cada aprovação (aceita ou recusada), os botões Enviar de todos os cartões ignoram cliques por SEND_CLICK_LOCK_MS (em
 * @zap/shared, sendconfig.ts): a lista se redesenha e outro cartão pode parar debaixo do mouse (um duplo clique não aprova o seguinte).
 */
export { SEND_CLICK_LOCK_MS };
export const SEND_HINT =
  'Envia sem outra confirmação: a mensagem sai sozinha daqui a alguns segundos (' + SEND_FIRST_DELAY_MIN_MS / 1000 + ' a ' +
  SEND_FIRST_DELAY_MAX_MS / 1000 + ' s), com intervalo entre envios. ' +
  'Até sair, dá para parar em "Envios aprovados".';
const ACCEPT_HINT = 'Só põe o texto na caixa da conversa no WhatsApp, sem enviar: você revisa e envia lá.';

const EMPTY_SENDS: SendsView = { sends: [], today: { day: '', count: 0, cap: SEND_DAILY_CAP, hour: { count: 0, cap: SEND_HOURLY_CAP } } };

/** Segundos ou minutos aproximados até t. */
export function formatWait(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  return s < 90 ? '~' + s + ' s' : '~' + Math.ceil(s / 60) + ' min';
}

/**
 * Avisos do cartão de um rascunho sobre quando a mensagem sairia se o usuário clicar em "Enviar" agora (sessão 4.5: sem confirmação,
 * eles ficam à vista antes do clique): fila parada, teto do dia ou da hora, sem conexão. Vazio: sai em alguns segundos (a dica do botão
 * diz isso). O painel não sabe quais conversas já contaram (os resumos ficam no service worker): os tetos falam de conversa nova.
 */
export function sendNotes(view: SendsView, conn: ConnStatusRecord | null, now: number, newNumber = false): string[] {
  const out: string[] = [];
  if (view.halted) out.push('Os envios estão parados: se aprovar agora, ela só sai depois que você retomar.');
  if (view.today.count >= view.today.cap) {
    out.push('Teto do dia atingido (' + view.today.cap + ' conversas desde as ' + SEND_DAY_START_HOUR + 'h): se esta conversa ainda não ' +
      'recebeu mensagem do Zap desde então, ela não sai e a aprovação vence às ' + SEND_DAY_START_HOUR + 'h.');
  } else if (view.today.hour && view.today.hour.count >= view.today.hour.cap) {
    const free = view.today.hour.freeAt;
    out.push('Limite da hora atingido (' + view.today.hour.cap + ' conversas): se esta conversa não recebeu mensagem do Zap na última hora, ' +
      'ela espera' + (free !== undefined ? ' e sai depois de ' + formatWhen(free, now) : ' uma vaga') + '.');
  }
  // Sessão 4.3: o teto próprio dos envios a números novos (além dos tetos por conversa, que também valem para eles).
  if (newNumber && numberCapped(view)) {
    out.push('Teto de números novos atingido (' + newNumbersToday(view).cap + ' envios desde as ' + SEND_DAY_START_HOUR + 'h): se aprovar agora, ' +
      'ela não sai e a aprovação vence às ' + SEND_DAY_START_HOUR + 'h, quando o dia do envio vira.');
  }
  if (conn?.state !== 'connected') {
    out.push('Sem conexão com a bridge: se aprovar agora, ela espera a conexão para sair (a aprovação vence em ' + SEND_APPROVAL_TTL_MS / 60_000 + ' min).');
  }
  return out;
}

/** Contagem do texto que vai sair: caracteres (como o schema: CRLF vira uma quebra) e linhas. */
export function sendTextStats(text: string): string {
  const n = draftLength(text);
  const lines = text.replace(/\r\n?/g, '\n').split('\n').length;
  return n + (n === 1 ? ' caractere, ' : ' caracteres, ') + lines + (lines === 1 ? ' linha' : ' linhas');
}

/** Sessão 4.12: a dica do botão "Reagir". */
export const REACTION_HINT = 'Põe esta reação na mensagem, como uma pessoa, em alguns segundos. Quem está na conversa a vê.';
export const REACTION_REMOVE_HINT = 'Tira a sua reação dessa mensagem, como uma pessoa, em alguns segundos. As reações dos outros ficam.';
/** Sessão 4.13: a linha do cartão de uma sequência. */
export const sequenceLine = (n: number): string =>
  n + ' mensagens em sequência: saem uma após a outra, nesta ordem, com pausas. Se alguém responder no meio, o resto não sai.';
/** Sessão 4.13: a primeira mensagem do cartão pode já ter saído (a sequência parou sem dar para saber). */
export const MAYBE_SENT_WARNING =
  'A primeira mensagem daqui pode já ter saído: confira a conversa no WhatsApp e diga abaixo, para ela não sair duas vezes.';
const MAYBE_SENT_REASON = 'Antes, diga se a primeira mensagem já tinha saído.';

/** Os tipos de mídia de uma mensagem a que se reage (media.kind); os que faltam saem como "mídia". */
const MEDIA_LABELS: Readonly<Record<string, string>> = {
  image: 'foto', video: 'vídeo', album: 'fotos ou vídeos', audio: 'mensagem de voz', document: 'documento', sticker: 'figurinha', link: 'link', poll: 'enquete',
};

/** Linha que parece em branco: só espaços, caracteres invisíveis de formatação ou "brancos" que não são espaço (braille, Hangul). */
const isBlankLine = (l: string): boolean => l.replace(/[\s\p{Cf}\u{2800}\u{3164}\u{115f}\u{1160}\u{ffa0}]/gu, '') === '';

/**
 * Avisos da confirmação do envio sobre o que pode passar despercebido no texto: várias linhas em branco seguidas (texto escondido mais
 * abaixo) e linhas em branco no começo ou no fim. O link é da sessão 4.17 (datawarn.ts), com a origem dele. emojiConversion (sessão 2.7): o modo do rascunho; sem ele, literal.
 */
export function sendTextWarnings(text: string, emojiConversion = false): string[] {
  const out: string[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let run = 0;
  let maxRun = 0;
  for (const l of lines) {
    run = isBlankLine(l) ? run + 1 : 0;
    maxRun = Math.max(maxRun, run);
  }
  if (maxRun >= 3) out.push('A mensagem tem ' + maxRun + ' linhas em branco seguidas: confira se não há texto mais abaixo.');
  if (lines.length > 1 && (isBlankLine(lines[0]!) || isBlankLine(lines[lines.length - 1]!))) {
    out.push('A mensagem começa ou termina com linhas em branco.');
  }
  if (!emojiConversion && tooManyLiteralEmoticons(text)) {
    out.push('A mensagem tem mais de ' + LITERAL_EMOTICONS_MAX + ' emoticons: o Zap não consegue mantê-los como texto a tempo e não vai digitar este texto. Tire alguns.');
  }
  // Sessão 2.6: listas. O texto aprovado não muda; a conferência aceita o "• " no lugar de "- "/"* ".
  if (hasWhatsAppBullet(text)) out.push('O WhatsApp mostra "- " e "* " no começo de uma linha como marcador de lista (•).');
  if (hasEmptyListItemInside(text)) {
    out.push('A mensagem tem uma linha só com o marcador de uma lista (como "2. " ou "- ") antes de outra linha: o WhatsApp acaba a lista nela, e o Zap não vai digitar este texto. Escreva algo nessa linha ou tire-a.');
  }
  return out;
}

/**
 * Sessão 2.7: a linha do cartão (do rascunho e do envio) que diz o que acontece com os emoticons do texto, pelo modo dele: saem como
 * texto (o padrão) ou viram emoji (emojiConversion). null: o texto não tem emoticon que o WhatsApp troque.
 */
export function emoticonModeNote(text: string, emojiConversion: boolean): string | null {
  // No literal, também os colados numa palavra: a digitação desfaz a troca deles do mesmo jeito.
  const emoticons = whatsAppEmoticonsIn(text, !emojiConversion);
  if (emoticons.length === 0) return null;
  return emojiConversion ? emoticonNote(emoticons) : literalEmoticonNote(emoticons);
}

/** Sessão 2.7: a nota do modo literal (o padrão): a mensagem sai com o emoticon, como o cartão mostra. */
export function literalEmoticonNote(emoticons: readonly string[]): string {
  return 'Os emoticons saem como texto, como estão aqui (' + emoticons.slice(0, 3).join(' ') + (emoticons.length > 3 ? ' …' : '') +
    '): o Zap desfaz a troca por emoji que o WhatsApp faz ao digitar.';
}

/**
 * Sessão 4.5: a nota do cartão quando o texto tem emoticons que o WhatsApp troca por emoji ao digitar (WHATSAPP_EMOTICONS): por
 * exemplo, "<3" vira o coração. O texto aprovado não muda; a conferência do Zap aceita essas trocas. Desde a sessão 2.7, só num
 * rascunho com emojiConversion.
 */
export function emoticonNote(emoticons: readonly string[]): string {
  const shown = emoticons.slice(0, 3).map((e) => '"' + e + '" vira ' + WHATSAPP_EMOTICONS[e]).join(', ');
  return 'O WhatsApp troca alguns emoticons por emoji ao digitar (' + shown + (emoticons.length > 3 ? ', …' : '') +
    '): a mensagem sai com o emoji; o texto aqui não muda.';
}

/** O selo do cartão de um rascunho ou envio de conversa nova com um contato salvo (sessão 4.2). */
export const NEW_CHAT_TAG = 'Conversa nova';

/** A linha do cartão de uma conversa nova: o contato e como o Zap o acha (o nome vem do usuário, pelo Claude). */
export function newChatLine(name: string): string {
  return 'Contato salvo: ' + name + '. O Zap procura esse nome em "Nova conversa" do WhatsApp e só segue se achar exatamente um contato ' +
    'salvo com ele; se a conversa já existir, ela é aberta.';
}

/** O selo do cartão de um rascunho ou envio de conversa nova com um número não salvo (sessão 4.3). */
export const NEW_NUMBER_TAG = 'Número novo';
/** O aviso do cartão de um número novo (sessão 4.3). */
export const NEW_NUMBER_WARNING = 'Não está nos seus contatos: confira se é a pessoa certa antes de enviar.';

/** A linha do número de uma conversa nova com número (o número vem do usuário, pelo Claude). */
export function newNumberLine(number: string): string {
  return 'Número: ' + formatPhoneForDisplay(number);
}

/** O que o WhatsApp mostrou para o número na consulta (texto de terceiros: entra só por textContent). */
export function newNumberProfileLine(profile: NumberProfile | undefined): string {
  if (!profile) return 'O WhatsApp mostra: (perfil não conferido)';
  return 'O WhatsApp mostra: ' + profile.title + (profile.subtitle !== undefined ? ' · ' + profile.subtitle : '');
}

/** Sessão 4.4: a linha do cartão de um número novo com saveContact (o nome veio de quem propôs, montado do que o usuário disse). */
export function saveContactLine(name: string): string {
  return 'Ao enviar, salva o contato como: ' + name;
}
/**
 * Sessão 4.7: o rótulo da caixa do cartão de um rascunho para um número novo com nome proposto (o nome veio de quem propôs; entra só
 * por textContent).
 */
export function saveContactChoiceLabel(name: string): string {
  return 'Salvar contato como ' + name;
}
/**
 * Sessão 4.4: salvar escreve na conta do usuário e vai para a agenda do celular; como não salvar (sessão 4.7: desmarcando a caixa, sem
 * descartar a mensagem).
 */
export const SAVE_CONTACT_SYNC_NOTE = 'Ao enviar, salva o contato, que sincroniza com a agenda do celular. Para não salvar, desmarque a caixa.';
/**
 * Sessão 4.9: a caixa marcada de um rascunho com o opt-out da sincronização (syncContact false): o usuário pediu ao Claude para não
 * sincronizar esse contato com o celular (o padrão, decisão do usuário de 2026-12-22, é sincronizar todo contato salvo).
 */
export const SAVE_CONTACT_NO_SYNC_NOTE =
  'Ao enviar, salva o contato, sem sincronizar com o celular, como você pediu. Para não salvar, desmarque a caixa.';
/** Sessão 4.9: o item em "Envios aprovados" de um envio que salva o contato sem sincronizar com o celular. */
export const SEND_CONTACT_NO_SYNC_LINE = 'Não sincroniza com o celular (você pediu).';
/** Sessão 4.7: a caixa desmarcada. */
export const SAVE_CONTACT_OFF_NOTE = 'Ao enviar, não salva o contato.';
/**
 * Sessão 4.7: uma proposta nova do Claude substituiu um rascunho em que o usuário tinha desmarcado o salvar, e ficou desmarcada (o nome
 * da caixa é o da proposta nova).
 */
export const SAVE_CONTACT_KEPT_OFF_NOTE =
  'Proposta nova do Claude: o salvar contato continua desmarcado, como você deixou. Marque a caixa se quiser salvar com este nome.';
/** Sessão 4.7: o item em "Envios aprovados" de um rascunho com o salvar desmarcado. */
export const SEND_CONTACT_DECLINED_LINE = 'Não salva o contato (você desmarcou).';
/** Sessão 4.4: o nome proposto repete o perfil que o WhatsApp mostrou para o número (texto de terceiros). */
export const SAVE_CONTACT_PROFILE_WARNING =
  'O nome repete o que o perfil do WhatsApp mostra (texto de terceiros): confira se é o nome que você quer.';
/** Sessão 4.4: perto do "Aceitar" de um rascunho com saveContact. */
export const SAVE_CONTACT_ACCEPT_NOTE = 'Aceitar só digita: o contato só é salvo no envio aprovado.';

/**
 * Sessão 4.4: o nome a salvar contém o título ou a linha de baixo do perfil da consulta (foldChatName: sem acentos nem maiúsculas)?
 * Num número comum o título é o próprio número e o nome que o dono do perfil escolheu fica na linha de baixo, às vezes com um "~" na
 * frente (tirado, com os espaços do começo). Um título ou linha de baixo sem letra (vazio ou com forma de telefone) nunca conta: um
 * número não cabe num nome válido (no máximo 5 dígitos) e comparar com ele só daria falso aviso.
 */
export function nameRepeatsProfile(name: string, profile: NumberProfile | undefined): boolean {
  if (!profile) return false;
  const folded = foldChatName(name);
  return [profile.title, profile.subtitle].some((text) => {
    if (text === undefined) return false;
    const shown = foldChatName(text).replace(/^[~\s]+/, '');
    return /\p{L}/u.test(shown) && folded.includes(shown);
  });
}

/** Envios a números novos no dia do envio (sessão 4.3; vira às SEND_DAY_START_HOUR), como o painel os conta; sem a contagem, o teto (falha fechada, como no service worker). */
export function newNumbersToday(view: SendsView): { count: number; cap: number } {
  return view.newNumbers ?? { count: NEW_NUMBER_DAILY_CAP, cap: NEW_NUMBER_DAILY_CAP };
}
const numberCapped = (view: SendsView): boolean => {
  const n = newNumbersToday(view);
  return n.count >= n.cap;
};

/** O estado de um envio da fila, em poucas palavras (a contagem regressiva muda a cada segundo). */
export function sendStateLabel(e: SendEntry, view: SendsView, conn: ConnStatusRecord | null, now: number): string {
  const progress = progressOf(e);
  if (e.status === 'sending') {
    if (progress) return 'Enviando a ' + (progress.sent + 1) + 'ª de ' + progress.of + (e.stopping ? '; para depois dela' : '') + '…';
    return e.reaction ? (e.reaction.remove ? 'Tirando a reação…' : 'Reagindo…') : 'Enviando…';
  }
  const stopped = e.error?.code === SEND_STOPPED;
  if (e.status === 'failed' && progress && (progress.sent > 0 || e.uncertain || stopped)) {
    const gone = progress.sent === 0 ? (e.uncertain ? '' : 'nenhuma saiu') : (progress.sent === 1 ? 'saiu 1' : 'saíram ' + progress.sent) + ' de ' + progress.of;
    const doubt = e.uncertain ? 'a ' + (progress.sent + 1) + 'ª pode ter saído' : '';
    return (stopped ? 'Parada por você' : 'Parou no meio') + ': ' + [gone, doubt].filter((x) => x !== '').join('; ');
  }
  if (e.held) return 'Voltou a pedir o clique: não sai';
  if (e.status === 'failed') return stopped ? 'Parado por você: não sai' : e.error?.code === SEND_EXPIRED ? 'Venceu' : e.error?.code === SEND_RELOADED ? 'Sem aprovação: não sai' : 'Falhou';
  if (view.halted) return 'Parado: espera você retomar';
  if (e.dayCapped) return 'Teto do dia atingido: não sai (vence às ' + SEND_DAY_START_HOUR + 'h, quando o dia do envio vira)';
  if (e.newNumber && numberCapped(view)) return 'Teto de números novos atingido: não sai (vence às ' + SEND_DAY_START_HOUR + 'h, quando o dia do envio vira)';
  // Sessão 4.5: segurado pelo limite da hora (conversa nova com a janela cheia).
  if (e.heldUntil !== undefined && e.heldUntil > now) return 'Limite de ' + SEND_HOURLY_CAP + ' conversas por hora: sai depois de ' + formatWhen(e.heldUntil, now);
  if (conn?.state !== 'connected') return 'Esperando a conexão com a bridge';
  if (view.sends.some((x) => x.status === 'sending')) return 'Aguardando a vez';
  // Os que os tetos seguram (do dia, da hora e, sessão 4.3, o de números novos) não saem: o próximo é o primeiro dos outros.
  const free = (x: SendEntry): boolean =>
    !x.dayCapped && !(x.heldUntil !== undefined && x.heldUntil > now) && !(x.newNumber && numberCapped(view));
  // Sessão 4.13: uma sequência que já começou vai até o fim antes dos outros, com a pausa dela.
  const waiting = view.sends.filter((x) => x.status === 'approved' && free(x)).sort((a, b) => a.approvedAt - b.approvedAt);
  const first = waiting.find((x) => x.sent !== undefined) ?? waiting[0];
  if (first?.id !== e.id) return 'Aguardando a vez';
  if (progress && e.sent) {
    return (progress.sent === 1 ? 'Saiu 1' : 'Saíram ' + progress.sent) + ' de ' + progress.of + '; a próxima ' + (e.notBefore > now ? 'em ' + formatWait(e.notBefore - now) : 'está saindo…');
  }
  const eta = Math.max(e.notBefore, gapUntil(view, e));
  return eta > now ? (e.auto ? 'Sai sem clique em ' : 'Sai em ') + formatWait(eta - now) : 'Saindo…';
}

interface UiState {
  /** part e was (sessão 4.13): a mensagem da sequência em edição e o texto dela quando a edição começou. */
  editing: { id: string; text: string; part?: number; was?: string; error?: string } | null;
  confirmDiscard: string | null;
  /** Clicou em Aceitar e o service worker ainda não respondeu. */
  starting: string | null;
  /** Erro de uma ação do painel (o service worker recusou), por rascunho. */
  rowErrors: Map<string, string>;
  dismissedAt: number;
  /** O rascunho em edição sumiu da fila (aceito pela bridge, descartado ou substituído por uma proposta nova do Claude). */
  lostEdit: boolean;
  /** Clicou em "Enviar" e o service worker ainda não respondeu (outro clique em qualquer Enviar é ignorado). */
  approving: string | null;
  /**
   * Sessão 4.7: marcou (save true) ou desmarcou o salvar contato do rascunho id e o service worker ainda não respondeu: a caixa mostra a
   * escolha pedida e ignora cliques, e o Enviar da linha fica desligado.
   */
  savingContact: { id: string; save: boolean } | null;
  /** Até quando os botões Enviar ignoram cliques depois de uma aprovação (SEND_CLICK_LOCK_MS, relógio do painel). */
  sendLockUntil: number;
  confirmDiscardSend: string | null;
  /** Erro de uma ação do painel na fila de envios, por envio. */
  sendErrors: Map<string, string>;
  resumeError: string | null;
  /**
   * Sessão 4.10: uma ação desta aba foi recusada e o cartão já não está na lista (outra aba do painel aprovou, cancelou ou descartou
   * antes): o erro não tem mais cartão onde aparecer e fica numa faixa própria, até o usuário fechá-la.
   */
  goneError: string | null;
  sendDismissedAt: number;
}

export interface PanelController {
  set(data: Partial<PanelSnapshot>): void;
  /** Pede a fila e o status ao service worker. */
  refresh(): Promise<void>;
  /** Relógio do painel: refaz a hora e o aviso; com um aceite ou envio em andamento, pede a fila (o service worker varre perdidos). */
  tick(): Promise<void>;
  /** Relógio de cada segundo: só a contagem regressiva dos envios. */
  clock(): void;
}

const isReply = (v: unknown): v is PanelReply => typeof v === 'object' && v !== null && typeof (v as { ok?: unknown }).ok === 'boolean';
const replyError = (v: unknown): string | null =>
  !isReply(v) ? 'O service worker não respondeu; tente de novo.' : v.ok ? null : (v as { error: ProtocolError }).error.message;

export function createPanel(doc: Document, root: HTMLElement, api: PanelApi): PanelController {
  const now = () => (api.now ? api.now() : Date.now());
  let data: PanelSnapshot = { conn: null, drafts: [] };
  const ui: UiState = {
    editing: null, confirmDiscard: null, starting: null, rowErrors: new Map(), dismissedAt: 0, lostEdit: false,
    approving: null, savingContact: null, sendLockUntil: 0, confirmDiscardSend: null, sendErrors: new Map(), resumeError: null, goneError: null, sendDismissedAt: 0,
  };
  const sendsView = (): SendsView => data.sends ?? EMPTY_SENDS;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  /**
   * Sessão 4.3: o bloco do cartão de um número novo: o número (do usuário), o que o WhatsApp mostrou na consulta (texto de terceiros,
   * só por textContent) e o aviso de que não está nos contatos. Na mesma cor do selo "Conversa nova" da sessão 4.2.
   */
  const numberBox = (number: string, profile: NumberProfile | undefined, cls: string): HTMLElement => {
    const box = el('div', cls + ' new-number-box');
    const warn = el('p', 'new-number-warn', NEW_NUMBER_WARNING);
    warn.setAttribute('role', 'note');
    box.append(el('p', 'new-number-number', newNumberLine(number)), el('p', 'new-number-profile', newNumberProfileLine(profile)), warn);
    return box;
  };
  /**
   * Sessão 4.4: o bloco do salvar contato de um número novo. Sessão 4.7: uma caixa de seleção de verdade, "Salvar contato como …" (o
   * nome, de quem propôs, só por textContent), marcada com saveContact e desmarcada com declinedContact; marcar ou desmarcar manda
   * PANEL_SET_SAVE_CONTACT ao service worker (setSaveContact), sem mexer no texto. Marcada: a nota da sincronização com o celular (sessão 4.9: com
   * o opt-out syncContact false, a de que salva sem sincronizar) e, se
   * o nome repete o perfil da consulta (texto de terceiros), o aviso; desmarcada: que o envio não salva; com contactKeptOff, que é uma
   * proposta nova mantida desmarcada.
   */
  const saveContactBox = (d: DraftEntry, name: string, accepting: boolean, cls: string): HTMLElement => {
    // Revisão da sessão 4.7: com a escolha ainda sem resposta, a caixa (e as notas) mostram o que o usuário pediu, não o estado antigo.
    const pending = ui.savingContact?.id === d.id ? ui.savingContact : null;
    const on = pending ? pending.save : d.saveContact !== undefined;
    const box = el('div', cls + ' save-contact-box' + (on ? '' : ' is-off'));
    const label = el('label', 'save-contact-choice');
    const check = el('input', 'save-contact-check');
    check.type = 'checkbox';
    check.checked = on;
    check.disabled = accepting || ui.approving === d.id;
    // Esperando a resposta, a caixa não é desligada de verdade (um elemento desligado perde o foco): aria-disabled, e o clique é desfeito
    // abaixo.
    if (pending) check.setAttribute('aria-disabled', 'true');
    check.addEventListener('change', () => {
      // Outra escolha ainda sem resposta: desfaz o clique (a caixa volta a mostrar o que está na fila).
      if (ui.savingContact !== null) {
        check.checked = !check.checked;
        return;
      }
      void setSaveContact(d.id, check.checked);
    });
    label.append(check, el('span', 'save-contact-name', saveContactChoiceLabel(name)));
    box.append(label);
    if (focusNext?.id === d.id && focusNext.what === 'saveContact') focusEl = check;
    if (d.contactKeptOff && !on && !pending) {
      const kept = el('p', 'save-contact-kept-off', SAVE_CONTACT_KEPT_OFF_NOTE);
      kept.setAttribute('role', 'note');
      box.append(kept);
    }
    if (on) {
      // Sessão 4.9: com o opt-out do usuário, a nota diz que salva sem sincronizar.
      box.append(d.syncContact === false
        ? el('p', 'save-contact-sync save-contact-no-sync', SAVE_CONTACT_NO_SYNC_NOTE)
        : el('p', 'save-contact-sync', SAVE_CONTACT_SYNC_NOTE));
      if (nameRepeatsProfile(name, d.profile)) {
        const warn = el('p', 'save-contact-warn', SAVE_CONTACT_PROFILE_WARNING);
        warn.setAttribute('role', 'note');
        box.append(warn);
      }
    } else {
      box.append(el('p', 'save-contact-off', SAVE_CONTACT_OFF_NOTE));
    }
    return box;
  };
  /** O nome que o cabeçalho do cartão mostra: o número formatado, num número novo. */
  const chatLabel = (e: { chat: string; newNumber?: true | undefined }): string => (e.newNumber ? formatPhoneForDisplay(e.chat) : e.chat);
  const labelOf = (list: readonly { id: string; chat: string; newNumber?: true | undefined }[], id: string): string => {
    const e = list.find((x) => x.id === id);
    return e ? chatLabel(e) : 'Rascunho';
  };
  const button = (label: string, cls: string, onClick: () => void): HTMLButtonElement => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };

  // Esqueleto fixo: cabeçalho, aviso, lista e rodapé.
  const header = el('header', 'status');
  const dot = el('span', 'dot');
  const statusLabel = el('span', 'status-label');
  const since = el('span', 'status-since');
  const statusLine = el('div', 'status-line');
  statusLine.append(dot, statusLabel, since);
  const statusDetail = el('p', 'status-detail');
  const optionsBtn = button('Abrir as opções', 'linklike', () => api.openOptions());
  // Sessão 4.20: o envio automático. No cabeçalho, para o desligar e o parar ficarem sempre à mão.
  const auto = createAutoView({
    el, button, now,
    send: async (message) => replyError(await api.send(message).catch(() => undefined)),
    refresh: () => refresh(),
    render: () => render(),
    locked: () => now() < ui.sendLockUntil,
    ...(api.autoLive === undefined ? {} : { live: api.autoLive }),
  });
  header.append(statusLine, statusDetail, auto.bar);

  const notice = el('div', 'notice');
  notice.setAttribute('role', 'status');
  const noticeText = el('p', 'notice-text');
  notice.append(noticeText, button('Ok', 'notice-close', () => {
    ui.dismissedAt = data.lastAccept?.at ?? now();
    render();
  }));

  // Sessão 4.10: o que se perdeu ou voltou numa recarga da extensão (só contagens). Fica até o usuário dispensar.
  const queueNotice = el('div', 'notice notice-warn');
  queueNotice.setAttribute('role', 'status');
  const queueNoticeLine = el('p', 'notice-text');
  const queueNoticeOk = button('Ok', 'notice-close', () => void dismissQueueNotice());
  queueNotice.append(queueNoticeLine, queueNoticeOk);

  const gone = el('div', 'gone-error');
  gone.setAttribute('role', 'alert');
  const goneText = el('p', 'gone-text');
  gone.append(goneText, button('Ok', 'notice-close', () => {
    ui.goneError = null;
    render();
  }));

  // Envios aprovados (sessão 4.1): aviso do último envio, faixas de parada e de teto, e a fila.
  const sendNotice = el('div', 'notice');
  sendNotice.setAttribute('role', 'status');
  const sendNoticeText = el('p', 'notice-text');
  sendNotice.append(sendNoticeText, button('Ok', 'notice-close', () => {
    ui.sendDismissedAt = sendsView().lastSend?.at ?? now();
    render();
  }));
  const halt = el('div', 'halt');
  halt.setAttribute('role', 'alert');
  const haltTitle = el('p', 'halt-title', 'Envios parados');
  const haltText = el('p', 'halt-text');
  const haltError = el('p', 'halt-error');
  const resumeBtn = button('Retomar envios', 'btn primary', () => void resume());
  const haltActions = el('div', 'actions');
  haltActions.append(resumeBtn);
  halt.append(haltTitle, haltText, haltError, haltActions);
  const capBanner = el('div', 'cap-banner');
  capBanner.setAttribute('role', 'status');
  const sendsBox = el('section', 'sends');
  const sendsHead = el('div', 'list-head');
  const sendsTitle = el('h2', 'list-title', 'Envios aprovados');
  const sendsCount = el('span', 'list-count');
  sendsTitle.append(' ', sendsCount);
  const todayLine = el('p', 'today-line');
  const sendsWait = el('p', 'sends-wait');
  sendsHead.append(sendsTitle, todayLine, sendsWait);
  const sendsList = el('div', 'list');
  sendsBox.append(sendsHead, sendsList);

  const listHead = el('div', 'list-head');
  const listTitle = el('h2', 'list-title', 'Rascunhos');
  const listCount = el('span', 'list-count');
  listTitle.append(' ', listCount);
  const listHint = el('p', 'list-hint', 'Proposto pelo Claude: revise antes de enviar ou aceitar');
  const blockLine = el('p', 'block-line');
  const lostLine = el('p', 'lost-line', 'O rascunho que você editava saiu da fila (aceito, descartado ou trocado por uma proposta nova do Claude); a edição não foi salva.');
  listHead.append(listTitle, listHint, blockLine);
  const list = el('div', 'list');
  const empty = el('p', 'empty', 'Nenhum rascunho na fila. Peça ao Claude para propor respostas.');
  const footer = el('footer', 'foot', 'Só sai o que você aprovar em Enviar, ou de uma conversa que você liberou em Níveis. Sai depois de alguns segundos ' +
    '(dá para parar até lá), com intervalo entre envios e no máximo ' + SEND_DAILY_CAP + ' conversas por dia (o dia vira às ' + SEND_DAY_START_HOUR + 'h) e ' +
    SEND_HOURLY_CAP + ' por hora. Aceitar só põe o texto na caixa ' +
    'da conversa, para você revisar e enviar no WhatsApp.');
  const main = el('main', 'body');
  main.append(auto.box, gone, notice, sendNotice, queueNotice, halt, capBanner, sendsBox, lostLine, listHead, list, empty);
  root.replaceChildren(header, main, footer);

  /**
   * Os nós de cada rascunho, pelo id, com a assinatura do que mostram (só refaz o que mudou: não perde o foco de quem edita).
   * refresh: atualiza por dentro uma linha que não foi refeita (o erro do editor).
   */
  const rows = new Map<string, { node: HTMLElement; sig: string; autoSig: string; refresh?: () => void }>();
  /** O editor aberto registra aqui como se atualizar. */
  let editorRefresh: (() => void) | undefined;
  /**
   * Foco depois do próximo render (sessão 4.5): uma aprovação recusada refaz a linha (com o erro) e o foco volta ao Enviar dela. Sessão
   * 4.7: marcar ou desmarcar o salvar contato refaz a linha e o foco volta à caixa.
   */
  let focusNext: { id: string; what: 'send' | 'saveContact' } | null = null;
  let focusEl: HTMLElement | null = null;
  /** Uma aprovação em andamento (do clique até o redesenho com o resultado): outro clique em qualquer Enviar é ignorado. */
  let approveBusy = false;
  /** Sessão 4.13: uma ação numa sequência em andamento: outro clique é ignorado. */
  let sequenceBusy = false;

  function acceptBlock(): string | null {
    if (data.conn?.state !== 'connected') return NOT_CONNECTED_REASON;
    if (ui.starting !== null || data.drafts.some((d) => d.status === 'accepting')) return BUSY_REASON;
    return null;
  }

  async function act(id: string, message: unknown): Promise<boolean> {
    let reply: unknown;
    try {
      reply = await api.send(message);
    } catch {
      reply = undefined;
    }
    const problem = replyError(reply);
    if (problem === null) ui.rowErrors.delete(id);
    else ui.rowErrors.set(id, problem);
    return problem === null;
  }

  /**
   * Redesenha com a fila nova depois de uma ação. Se ela foi recusada (o erro está em errors) e o cartão saiu da lista, o redesenho leva o
   * erro junto com ele: mostra-o na faixa.
   * wantedSave: a escolha do salvar contato que o usuário acabou de fazer; se outra aba aprovou antes, a dela é a que vale.
   */
  async function refreshAfter(id: string, label: string, errors: Map<string, string>, wantedSave?: boolean): Promise<void> {
    const problem = errors.get(id);
    await refresh();
    const listed = errors === ui.sendErrors ? sendsView().sends : data.drafts;
    if (problem === undefined || listed.some((x) => x.id === id)) return;
    errors.delete(id);
    let text = problem;
    if (wantedSave !== undefined) {
      const sent = sendsView().sends.find((e) => e.id === id);
      if (sent && (sent.saveContact !== undefined) !== wantedSave) {
        text = 'o rascunho foi aprovado (em outra aba do painel?) antes de a sua escolha chegar. ' + (wantedSave ? 'Se a mensagem sair, o contato não vai ser salvo.'
          : sent.status === 'sending' ? 'A mensagem está saindo agora e o contato vai ser salvo: se não quiser, apague-o depois nos contatos.'
            : 'Se a mensagem sair, o contato vai ser salvo.') +
          (sent.status === 'sending' ? '' : ' Para mudar, volte-o aos rascunhos, em "Envios aprovados", e escolha de novo.');
      } else if (!sent && !wantedSave) text += ' Se a mensagem já saiu, o contato pode ter sido salvo: confira os contatos no WhatsApp.';
    }
    ui.goneError = label + ': ' + text;
    render();
  }

  async function accept(d: DraftEntry): Promise<void> {
    if (acceptBlock() !== null) return;
    ui.starting = d.id;
    ui.lostEdit = false;
    ui.rowErrors.delete(d.id);
    render();
    await act(d.id, { type: PANEL_ACCEPT, id: d.id });
    ui.starting = null;
    await refreshAfter(d.id, chatLabel(d), ui.rowErrors);
  }

  async function saveEdit(id: string): Promise<void> {
    const editing = ui.editing;
    if (!editing || editing.id !== id) return;
    const problem = draftTextProblem(editing.text);
    if (problem) {
      editing.error = problem;
      render();
      return;
    }
    if (await act(id, { type: PANEL_EDIT, id, text: editing.text, ...(editing.part === undefined ? {} : { part: editing.part, was: editing.was }) })) {
      if (ui.editing?.id === id) ui.editing = null;
    } else if (ui.editing?.id === id) {
      ui.editing.error = ui.rowErrors.get(id);
      ui.rowErrors.delete(id);
    }
    await refresh();
  }

  /** Sessão 4.13: uma ação numa sequência (tirar uma mensagem, ou dizer se a primeira já tinha saído). */
  async function changeSequence(d: DraftEntry, message: Record<string, unknown>): Promise<void> {
    // A mesma trava do Enviar: a lista se redesenha, e o segundo clique de um duplo tiraria a mensagem seguinte.
    if (sequenceBusy || now() < ui.sendLockUntil) return;
    sequenceBusy = true;
    ui.lostEdit = false;
    try {
      await act(d.id, { id: d.id, ...message });
      await refreshAfter(d.id, chatLabel(d), ui.rowErrors);
    } finally {
      sequenceBusy = false;
      ui.sendLockUntil = Math.max(ui.sendLockUntil, now() + SEND_CLICK_LOCK_MS);
    }
  }

  async function discard(id: string): Promise<void> {
    ui.confirmDiscard = null;
    ui.lostEdit = false;
    const label = labelOf(data.drafts, id);
    await act(id, { type: PANEL_DISCARD, id });
    await refreshAfter(id, label, ui.rowErrors);
  }

  /** "Dispensar aviso": o conferir-a-caixa de um aceite que falhou some (o rascunho volta a pendente). */
  async function dismissWarning(id: string): Promise<void> {
    const label = labelOf(data.drafts, id);
    await act(id, { type: PANEL_DISMISS, id });
    await refreshAfter(id, label, ui.rowErrors);
  }

  /**
   * O clique em "Enviar" (sessão 4.5: um clique, sem confirmação): manda o id e o texto que o cartão mostra. Ignorado enquanto outra
   * aprovação não respondeu e por SEND_CLICK_LOCK_MS depois de cada uma (a lista se redesenha: outro cartão pode parar debaixo do
   * mouse). Um segundo clique no mesmo cartão nunca aprova de novo: o rascunho já saiu da fila (no máximo um aviso).
   */
  async function approveSend(d: DraftEntry): Promise<void> {
    if (approveBusy || now() < ui.sendLockUntil) return;
    approveBusy = true;
    ui.approving = d.id;
    ui.lostEdit = false;
    ui.rowErrors.delete(d.id);
    render();
    try {
      // Sessão 4.7: num rascunho com nome proposto, também a escolha do salvar contato que o cartão mostra (outra na fila recusa).
      const named = d.newNumber === true && (d.saveContact !== undefined || d.declinedContact !== undefined);
      const ok = await act(d.id, { type: PANEL_APPROVE_SEND, id: d.id, text: d.more ? textsOf(d) : d.text, ...(named ? { save: d.saveContact !== undefined } : {}) });
      ui.approving = null;
      // Recusada, a linha continua: o foco volta ao "Enviar" dela (aprovada, ela sai da lista).
      if (!ok) focusNext = { id: d.id, what: 'send' };
      await refreshAfter(d.id, chatLabel(d), ui.rowErrors);
    } finally {
      ui.approving = null;
      // A trava conta do redesenho com o resultado: é aí que outro cartão pode parar debaixo do mouse.
      ui.sendLockUntil = now() + SEND_CLICK_LOCK_MS;
      approveBusy = false;
    }
  }

  /**
   * Sessão 4.7: marcar (save true) ou desmarcar o salvar contato do rascunho. Enquanto o service worker não responde, a caixa mostra a
   * escolha pedida e ignora cliques, e o Enviar da linha fica desligado; recusado, a linha mostra o erro e volta ao estado da fila. O
   * foco fica na caixa.
   */
  async function setSaveContact(id: string, save: boolean): Promise<void> {
    if (ui.savingContact !== null) return;
    const label = labelOf(data.drafts, id);
    ui.savingContact = { id, save };
    ui.rowErrors.delete(id);
    // A linha é refeita com a escolha pedida: o foco fica na caixa nova.
    focusNext = { id, what: 'saveContact' };
    render();
    try {
      await act(id, { type: PANEL_SET_SAVE_CONTACT, id, save });
    } finally {
      ui.savingContact = null;
    }
    focusNext = { id, what: 'saveContact' };
    await refreshAfter(id, label, ui.rowErrors, save);
  }

  async function sendAction(id: string, type: string): Promise<void> {
    ui.confirmDiscardSend = null;
    const label = labelOf(sendsView().sends, id);
    let reply: unknown;
    try {
      reply = await api.send({ type, id });
    } catch {
      reply = undefined;
    }
    const problem = replyError(reply);
    if (problem === null) ui.sendErrors.delete(id);
    else ui.sendErrors.set(id, problem);
    await refreshAfter(id, label, ui.sendErrors);
  }

  async function dismissQueueNotice(): Promise<void> {
    await api.send({ type: PANEL_DISMISS_QUEUE_NOTICE }).catch(() => undefined);
    await refresh();
  }

  async function resume(): Promise<void> {
    resumeBtn.disabled = true;
    let reply: unknown;
    try {
      reply = await api.send({ type: PANEL_RESUME_SENDS });
    } catch {
      reply = undefined;
    }
    ui.resumeError = replyError(reply);
    resumeBtn.disabled = false;
    await refresh();
  }

  function buildEditor(d: DraftEntry): HTMLElement {
    const editing = ui.editing!;
    const box = el('div', 'editor');
    const area = el('textarea', 'editor-text');
    area.value = editing.text;
    area.rows = Math.min(12, Math.max(4, editing.text.split('\n').length + 1));
    area.spellcheck = true;
    const meta = el('div', 'editor-meta');
    const counter = el('span', 'counter');
    const problemEl = el('span', 'editor-problem');
    problemEl.setAttribute('aria-live', 'polite');
    meta.append(problemEl, counter);
    const save = button('Salvar', 'btn primary', () => void saveEdit(d.id));
    const cancel = button('Cancelar', 'btn', () => {
      ui.editing = null;
      render();
    });
    const update = (): void => {
      const n = draftLength(area.value);
      counter.textContent = n + ' / ' + DRAFT_TEXT_MAX;
      counter.classList.toggle('over', n > DRAFT_TEXT_MAX);
      const problem = draftTextProblem(area.value);
      problemEl.textContent = editing.error ?? problem ?? '';
      save.disabled = problem !== null;
    };
    area.addEventListener('input', () => {
      editing.text = area.value;
      delete editing.error;
      update();
    });
    update();
    editorRefresh = update;
    const actions = el('div', 'actions');
    actions.append(save, cancel);
    box.append(area, meta, actions);
    return box;
  }

  /**
   * O aviso do último aceite que falhou (fica até o usuário dispensar, mesmo editando o texto) e, abaixo, o erro da última ação do
   * painel nessa linha. O "Dispensar aviso" não aparece enquanto o aceite está em andamento.
   */
  function appendWarnings(row: HTMLElement, d: DraftEntry, accepting: boolean): void {
    if (d.status === 'failed' && d.error) {
      const warning = el('div', 'warning');
      const box = el('p', 'error', d.error.message);
      box.setAttribute('role', 'alert');
      warning.append(box);
      if (!accepting) warning.append(button('Dispensar aviso', 'btn', () => void dismissWarning(d.id)));
      row.append(warning);
    }
    const rowError = ui.rowErrors.get(d.id);
    if (rowError) {
      const box = el('p', 'error', rowError);
      box.setAttribute('role', 'alert');
      row.append(box);
    }
  }

  /**
   * Sessão 4.12: a reação e a mensagem a que ela responde (texto de terceiros, só por textContent), no cartão do rascunho e no do envio.
   */
  function reactionBox(emoji: string, t: ReactionTarget): HTMLElement {
    const box = el('div', 'reaction');
    box.append(el('p', 'reply-tag', t.remove ? 'Tirar a sua reação ' + emoji + ' desta mensagem:' : 'Reagir com ' + emoji + ' a esta mensagem:'), el('p', 'reaction-who',
      [t.fromMe ? 'Você' : t.author ?? 'Quem mandou não foi lido', [t.date?.split('-').reverse().join('/'), t.time].filter((x) => x !== undefined).join(' ')].filter((x) => x !== '').join(' · ')));
    const what = [t.media !== undefined ? '[' + (MEDIA_LABELS[t.media] ?? 'mídia') + ']' : '', t.text === '' ? '' : t.text + (t.text.length >= REACTION_EXCERPT_MAX ? '…' : '')];
    box.append(el('div', 'text', what.filter((x) => x !== '').join(' ')));
    return box;
  }

  /** O cartão de uma reação: só "Reagir" (aprova, com as mesmas travas do Enviar) e "Descartar". */
  function buildReactionRow(d: DraftEntry & { reaction: ReactionTarget }): HTMLElement {
    const row = el('article', 'draft' + (d.status === 'failed' ? ' is-failed' : ''));
    const head = el('div', 'draft-head');
    head.append(el('span', 'chat', chatLabel(d)));
    if (d.index !== undefined) head.append(el('span', 'chat-index', 'nº ' + (d.index + 1)));
    head.append(el('time', 'when', formatWhen(d.createdAt, now())));
    row.append(head, reactionBox(d.text, d.reaction));
    appendWarnings(row, d, false);
    for (const n of sendNotes(sendsView(), data.conn, now())) row.append(el('p', 'send-note', n));
    row.append(...[auto.card(d, ui.approving === d.id)].filter((x) => x !== null));
    const actions = el('div', 'actions');
    if (ui.confirmDiscard === d.id) {
      actions.append(
        el('span', 'confirm', 'Descartar esta reação?'),
        button('Descartar', 'btn danger', () => void discard(d.id)),
        button('Manter', 'btn', () => {
          ui.confirmDiscard = null;
          render();
        }),
      );
    } else {
      const approving = ui.approving === d.id;
      const go = button(approving ? 'Aprovando…' : d.reaction.remove ? 'Tirar reação' : 'Reagir', 'btn send', () => void approveSend(d));
      go.title = d.reaction.remove ? REACTION_REMOVE_HINT : REACTION_HINT;
      if (approving) go.disabled = true;
      else if (sendsView().sends.length >= SEND_QUEUE_MAX) {
        go.disabled = true;
        go.title = SEND_QUEUE_FULL_REASON;
      }
      if (focusNext?.id === d.id && focusNext.what === 'send') focusEl = go;
      actions.append(go, button('Descartar', 'btn quiet', () => {
        ui.confirmDiscard = d.id;
        render();
      }));
    }
    row.append(actions);
    return row;
  }

  /**
   * Sessão 4.13: as mensagens de uma sequência no cartão do rascunho, uma embaixo da outra como na conversa, cada uma com os avisos dela e os
   * botões Editar e Tirar. A que está em edição vira o editor, no lugar dela.
   */
  function sequenceList(d: DraftEntry): HTMLElement {
    const list = el('ol', 'sequence');
    const approving = ui.approving === d.id;
    textsOf(d).forEach((text, i, all) => {
      const item = el('li', 'sequence-item');
      if (i === 0 && d.quote !== undefined) item.append(el('p', 'reply-tag', '↩ Responde a uma mensagem'));
      if (ui.editing?.id === d.id && ui.editing.part === i) {
        item.append(buildEditor(d));
        list.append(item);
        return;
      }
      const shown = textWithData(d, text);
      item.append(shown.box, ...shown.notes);
      for (const w of sendTextWarnings(text, d.emojiConversion === true)) item.append(el('p', 'send-warn', 'Atenção: ' + w));
      const tools = el('div', 'sequence-tools');
      tools.append(el('span', 'send-stats', (i + 1) + ' de ' + all.length + ' · ' + sendTextStats(text)));
      const editBtn = button('Editar', 'linklike', () => {
        ui.editing = { id: d.id, text, part: i, was: text };
        ui.rowErrors.delete(d.id);
        ui.confirmDiscard = null;
        ui.lostEdit = false;
        render();
      });
      const removeBtn = button('Tirar', 'linklike', () => void changeSequence(d, { type: PANEL_REMOVE_PART, part: i, was: text }));
      // Com outra mensagem em edição, mexer nesta perderia o que o usuário digitou.
      editBtn.disabled = removeBtn.disabled = approving || ui.editing?.id === d.id;
      tools.append(editBtn, removeBtn);
      item.append(tools);
      list.append(item);
    });
    return list;
  }

  /**
   * Sessão 4.17: o texto de uma mensagem do rascunho, com a chave Pix, o telefone, o e-mail e o link destacados, e as notas de onde cada um
   * veio (os nomes são texto de terceiros: só textContent). Um texto sem nada disso é a caixa de sempre, sem notas.
   */
  function textWithData(d: DraftEntry, text: string): { box: HTMLElement; notes: HTMLElement[] } {
    const { data, notes } = dataWarnings(text, d.dataOrigins, d.index !== undefined);
    if (data.length === 0) return { box: el('div', 'text', text), notes: [] };
    const box = el('div', 'text');
    let at = 0;
    for (const x of data) {
      box.append(text.slice(at, x.start), el('mark', 'data-mark is-' + x.level, x.value));
      at = x.end;
    }
    box.append(text.slice(at));
    return {
      box,
      notes: notes.map((n) => {
        const p = el('p', (n.level === 'here' ? 'send-note' : 'send-warn') + ' data-note is-' + n.level, n.level === 'here' ? n.text : 'Atenção: ' + n.text);
        p.setAttribute('role', 'note');
        if (n.from !== undefined) p.append(el('span', 'data-from', n.from));
        return p;
      }),
    };
  }

  /** Sessão 4.13: a pergunta sobre a primeira mensagem de uma sequência que parou sem dar para saber se ela saiu. */
  function maybeSentBox(d: DraftEntry): HTMLElement {
    const box = el('div', 'warning');
    const line = el('p', 'error', MAYBE_SENT_WARNING);
    line.setAttribute('role', 'alert');
    const actions = el('div', 'actions');
    actions.append(
      button(d.more ? 'Já saiu: tirar daqui' : 'Já saiu: descartar', 'btn', () => void changeSequence(d, { type: PANEL_RESOLVE_SENT, gone: true })),
      button('Não saiu: manter', 'btn', () => void changeSequence(d, { type: PANEL_RESOLVE_SENT, gone: false })),
    );
    box.append(line, actions);
    return box;
  }

  function buildRow(d: DraftEntry, block: string | null): HTMLElement {
    if (d.reaction) return buildReactionRow({ ...d, reaction: d.reaction });
    const accepting = d.status === 'accepting' || ui.starting === d.id;
    const row = el('article', 'draft' + (d.status === 'failed' ? ' is-failed' : '') + (accepting ? ' is-accepting' : ''));
    const head = el('div', 'draft-head');
    const chat = el('span', 'chat', chatLabel(d));
    head.append(chat);
    if (d.index !== undefined) head.append(el('span', 'chat-index', 'nº ' + (d.index + 1)));
    if (d.newChat) head.append(el('span', 'new-chat-tag', NEW_CHAT_TAG));
    if (d.newNumber) head.append(el('span', 'new-chat-tag new-number-tag', NEW_NUMBER_TAG));
    const when = el('time', 'when', formatWhen(d.createdAt, now()));
    head.append(when);
    row.append(head);
    if (d.newChat) row.append(el('p', 'new-chat-line', newChatLine(d.chat)));
    if (d.newNumber) {
      // Sessão 4.5 (um clique): o que a confirmação mostrava de um número novo fica no cartão, com os números novos de hoje.
      const box = numberBox(d.chat, d.profile, 'new-chat-line');
      const n = newNumbersToday(sendsView());
      box.append(el('p', 'new-number-today', 'Números novos desde as ' + SEND_DAY_START_HOUR + 'h: ' + n.count + ' de ' + n.cap));
      row.append(box);
    }
    // Sessão 4.7: saveName só com a caixa marcada (vai salvar); proposedName também com ela desmarcada (declinedContact).
    const saveName = d.newNumber ? d.saveContact : undefined;
    const proposedName = d.newNumber ? d.saveContact ?? d.declinedContact : undefined;
    if (proposedName !== undefined) row.append(saveContactBox(d, proposedName, accepting, 'new-chat-line'));
    if (d.quote !== undefined && !d.more) row.append(el('p', 'reply-tag', '↩ Responde a uma mensagem'));

    const editing = ui.editing?.id === d.id;
    if (d.more) row.append(el('p', 'send-note sequence-line', sequenceLine(d.more.length + 1)), sequenceList(d));
    if (editing && d.more) {
      // O editor está no lugar da mensagem; Enviar e os outros voltam quando ele fechar.
      appendWarnings(row, d, accepting);
      return row;
    }
    if (editing) {
      // O aviso de um aceite que falhou continua aqui enquanto o usuário edita: a caixa do WhatsApp não mudou.
      appendWarnings(row, d, accepting);
      row.append(buildEditor(d));
      return row;
    }
    const shown = d.more ? null : textWithData(d, d.text);
    if (shown) row.append(shown.box);
    appendWarnings(row, d, accepting);
    if (d.maybeSent) row.append(maybeSentBox(d));
    if (!accepting) {
      // Sessão 4.5: o Enviar aprova com um clique, então os avisos que a confirmação mostrava ficam no cartão, antes do botão: o que
      // pode passar despercebido no texto (link, linhas em branco) e quando ela sairia (parada, tetos, sem conexão).
      // O tamanho do que vai sair (caracteres e linhas), logo abaixo do texto inteiro, como a confirmação mostrava.
      if (shown) {
        row.append(el('p', 'send-stats', sendTextStats(d.text)), ...shown.notes);
        for (const w of sendTextWarnings(d.text, d.emojiConversion === true)) row.append(el('p', 'send-warn', 'Atenção: ' + w));
      }
      const emoticonMode = emoticonModeNote(textsOf(d).join('\n'), d.emojiConversion === true);
      if (emoticonMode !== null) row.append(el('p', 'send-note emoticon-mode', emoticonMode));
      for (const n of sendNotes(sendsView(), data.conn, now(), d.newNumber === true)) row.append(el('p', 'send-note', n));
      row.append(...[auto.card(d, ui.approving === d.id)].filter((x) => x !== null));
    }
    const actions = el('div', 'actions');
    if (accepting) {
      const typing = el('span', 'typing', 'Digitando…');
      typing.setAttribute('role', 'status');
      actions.append(typing);
    } else if (ui.confirmDiscard === d.id) {
      actions.append(
        el('span', 'confirm', d.more ? 'Descartar as ' + (d.more.length + 1) + ' mensagens?' : 'Descartar este rascunho?'),
        button('Descartar', 'btn danger', () => void discard(d.id)),
        button('Manter', 'btn', () => {
          ui.confirmDiscard = null;
          render();
        }),
      );
    } else {
      // Sessão 4.5: "Enviar" é o botão principal (o primeiro, na cor do envio) e "Aceitar" vem depois, secundário. O Enviar fica
      // sempre (desligado só com a fila de envios cheia), então o Aceitar nunca vira o principal; cada um desliga pela regra de antes.
      // Um clique aprova (o texto deste cartão); as travas contra clique duplo estão no approveSend.
      const approving = ui.approving === d.id;
      const sendBtn = button(approving ? 'Aprovando…' : d.more ? 'Enviar as ' + (d.more.length + 1) : 'Enviar', 'btn send', () => void approveSend(d));
      sendBtn.title = SEND_HINT;
      // Sessão 4.7: nem enquanto a escolha do salvar contato desta linha não foi gravada.
      if (approving || ui.savingContact?.id === d.id) sendBtn.disabled = true;
      else if (sendsView().sends.length >= SEND_QUEUE_MAX) {
        sendBtn.disabled = true;
        sendBtn.title = SEND_QUEUE_FULL_REASON;
      }
      if (d.maybeSent) {
        sendBtn.disabled = true;
        sendBtn.title = MAYBE_SENT_REASON;
      }
      if (focusNext?.id === d.id && focusNext.what === 'send') focusEl = sendBtn;
      const acceptBtn = button('Aceitar', 'btn', () => void accept(d));
      acceptBtn.title = ACCEPT_HINT + (saveName !== undefined ? ' ' + SAVE_CONTACT_ACCEPT_NOTE : '');
      if (block !== null || d.maybeSent) {
        acceptBtn.disabled = true;
        acceptBtn.title = block ?? MAYBE_SENT_REASON;
      }
      // Sessão 4.13: uma sequência não se aceita (a caixa guarda uma mensagem só), e cada mensagem tem o seu Editar.
      if (d.more) {
        actions.append(sendBtn, button('Descartar tudo', 'btn quiet', () => {
          ui.confirmDiscard = d.id;
          render();
        }));
      } else actions.append(
        sendBtn,
        acceptBtn,
        button('Editar', 'btn', () => {
          ui.editing = { id: d.id, text: d.text };
          ui.rowErrors.delete(d.id);
          ui.confirmDiscard = null;
          ui.lostEdit = false;
          render();
        }),
        button('Descartar', 'btn quiet', () => {
          ui.confirmDiscard = d.id;
          render();
        }),
      );
      // Sessão 4.4: logo acima dos botões, à vista (a dica do botão só aparece com o mouse em cima).
      if (saveName !== undefined) row.append(el('p', 'save-contact-accept-note', SAVE_CONTACT_ACCEPT_NOTE));
    }
    row.append(actions);
    return row;
  }

  function renderStatus(): void {
    const view = describeStatus(data.conn);
    header.className = 'status tone-' + view.tone;
    statusLabel.textContent = view.label;
    since.textContent = data.conn ? 'desde ' + formatWhen(data.conn.since, now()) : '';
    statusDetail.textContent = view.detail ?? '';
    statusDetail.hidden = !view.detail;
    if (view.options) statusDetail.append(' ', optionsBtn);
  }

  function renderGone(): void {
    gone.hidden = ui.goneError === null;
    goneText.textContent = ui.goneError ?? '';
  }

  function renderQueueNotice(): void {
    const n = data.queueNotice;
    queueNotice.hidden = n === undefined;
    queueNoticeLine.textContent = n ? queueNoticeText(n) : '';
    queueNoticeOk.hidden = n?.state !== 'done';
  }

  function renderNotice(): void {
    const last: LastAccept | undefined = data.lastAccept;
    const show = !!last && last.ok && last.at > ui.dismissedAt && now() - last.at < NOTICE_TTL_MS;
    notice.hidden = !show;
    notice.className = 'notice' + (last?.verified === false || last?.remark === 'failed' ? ' notice-warn' : '');
    noticeText.textContent = show && last ? acceptedNotice(last) : '';
  }

  function renderList(): void {
    const block = acceptBlock();
    listCount.textContent = data.drafts.length ? String(data.drafts.length) : '';
    blockLine.textContent = data.drafts.length && block === NOT_CONNECTED_REASON ? block : '';
    blockLine.hidden = blockLine.textContent === '';
    empty.hidden = data.drafts.length > 0;
    listHead.hidden = data.drafts.length === 0;
    // Primeiro tira o que saiu da fila: assim as linhas que ficam não precisam mudar de lugar (mover um nó tira o foco dele).
    const seen = new Set(data.drafts.map((d) => d.id));
    for (const [id, entry] of rows) {
      if (seen.has(id)) continue;
      entry.node.remove();
      rows.delete(id);
      ui.rowErrors.delete(id);
      if (ui.editing?.id === id) {
        ui.editing = null;
        ui.lostEdit = true;
      }
      if (ui.confirmDiscard === id) ui.confirmDiscard = null;
    }
    // Sessão 4.13: a mensagem em edição mudou ou saiu (outra aba do painel): a edição não vale mais.
    const edited = ui.editing?.part === undefined ? undefined : data.drafts.find((d) => d.id === ui.editing!.id);
    if (edited && (!edited.more || textsOf(edited)[ui.editing!.part!] !== ui.editing!.was)) {
      ui.editing = null;
      ui.lostEdit = true;
    }
    const sendsFull = sendsView().sends.length >= SEND_QUEUE_MAX;
    const notes = sendNotes(sendsView(), data.conn, now());
    const notesNumber = sendNotes(sendsView(), data.conn, now(), true);
    const numbersToday = newNumbersToday(sendsView());
    lostLine.hidden = !ui.lostEdit;
    let cursor: ChildNode | null = list.firstChild;
    for (const d of data.drafts) {
      const editing = ui.editing?.id === d.id;
      // O erro do editor não entra: ele se atualiza por dentro (refazer a linha tiraria o foco de quem digita).
      const sig = JSON.stringify([
        d.status, d.chat, d.index, d.quote, d.newChat === true, d.newNumber === true, d.profile ?? null, d.saveContact ?? null, d.emojiConversion === true, d.reaction ?? null,
        d.declinedContact ?? null, d.contactKeptOff === true, d.syncContact === false, d.dataOrigins ?? null,
        ui.savingContact?.id === d.id ? ui.savingContact.save : null, d.text, d.more ?? null, d.maybeSent === true, d.error, d.createdAt, editing, editing ? ui.editing!.part ?? null : null,
        ui.confirmDiscard === d.id, editing ? null : block, ui.starting === d.id, ui.rowErrors.get(d.id) ?? null,
        editing ? null : d.newNumber ? [notesNumber, numbersToday] : notes, ui.approving === d.id, sendsFull,
      ]);
      // Sessão 4.20: a linha do envio automático muda por dentro (o editor aberto não a mostra): refazer a linha toda tiraria o foco.
      const autoSig = editing ? '' : JSON.stringify(auto.cardSignature(d));
      let entry = rows.get(d.id);
      if (!entry || entry.sig !== sig) {
        editorRefresh = undefined;
        const node = buildRow(d, block);
        if (entry) {
          if (entry.node === cursor) cursor = cursor.nextSibling;
          entry.node.remove();
        }
        entry = { node, sig, autoSig, ...(editing && editorRefresh ? { refresh: editorRefresh } : {}) };
        rows.set(d.id, entry);
      } else {
        entry.refresh?.();
        if (entry.autoSig !== autoSig) {
          entry.autoSig = autoSig;
          const old = entry.node.querySelector(':scope > .auto-line');
          const fresh = auto.card(d, ui.approving === d.id);
          if (old && fresh) old.replaceWith(fresh);
        }
      }
      // Só move o que estiver fora do lugar.
      if (entry.node !== cursor) list.insertBefore(entry.node, cursor);
      cursor = entry.node.nextSibling;
    }
  }

  function renderSendNotice(): void {
    const last = sendsView().lastSend;
    // Sessão 4.13: no meio de uma sequência (ou parada), o cartão dela é que diz como está.
    const midway = last?.sequence !== undefined && last.sequence.sent < last.sequence.of;
    const show = !!last && last.ok && !midway && last.at > ui.sendDismissedAt && now() - last.at < NOTICE_TTL_MS;
    sendNotice.hidden = !show;
    sendNotice.className = 'notice' + (last?.verified === false || last?.contactSaved === false || last?.contactUnknown === true ? ' notice-warn' : '');
    sendNoticeText.textContent = show && last ? sentNotice(last) : '';
  }

  /** Os nós de cada envio, pelo id, com a assinatura do que mostram; o estado (contagem regressiva) se atualiza por dentro. */
  const sendRows = new Map<string, { node: HTMLElement; sig: string; state: HTMLElement }>();

  function buildSendRow(e: SendEntry): { node: HTMLElement; state: HTMLElement } {
    const row = el('article', 'draft send-item' + (e.status === 'failed' ? ' is-failed' : '') + (e.status === 'sending' ? ' is-sending' : ''));
    const head = el('div', 'draft-head');
    head.append(el('span', 'chat', chatLabel(e)));
    if (e.index !== undefined) head.append(el('span', 'chat-index', 'nº ' + (e.index + 1)));
    if (e.newChat) head.append(el('span', 'new-chat-tag', NEW_CHAT_TAG));
    if (e.newNumber) head.append(el('span', 'new-chat-tag new-number-tag', NEW_NUMBER_TAG));
    if (e.auto) head.append(el('span', 'auto-tag', 'Sem clique'));
    head.append(el('time', 'when', (e.auto || e.held ? '' : 'aprovado ') + formatWhen(e.approvedAt, now())));
    row.append(head);
    if (e.newChat) row.append(el('p', 'new-chat-line', newChatLine(e.chat)));
    if (e.newNumber) row.append(numberBox(e.chat, e.profile, 'new-chat-line'));
    // Sessão 4.4: o nome com que o contato vai ser salvo depois do envio (do rascunho aprovado).
    if (e.newNumber && e.saveContact !== undefined) {
      row.append(el('p', 'new-chat-line save-contact-name', saveContactLine(e.saveContact)));
      // Sessão 4.9: o usuário pediu para não sincronizar esse contato com o celular.
      if (e.syncContact === false) row.append(el('p', 'new-chat-line save-contact-no-sync', SEND_CONTACT_NO_SYNC_LINE));
    }
    // Sessão 4.7: o usuário desmarcou o salvar no rascunho: o envio não salva.
    else if (e.newNumber && e.declinedContact !== undefined) row.append(el('p', 'new-chat-line save-contact-off', SEND_CONTACT_DECLINED_LINE));
    const progress = progressOf(e);
    if (e.reaction) row.append(reactionBox(e.text, e.reaction));
    else if (progress) row.append(sendSequence(e, progress));
    else {
      if (e.quote !== undefined) row.append(el('p', 'reply-tag', '↩ Responde a uma mensagem'));
      row.append(el('div', 'text', e.text));
    }
    // Sessão 2.7: o mesmo modo que o cartão do rascunho mostrou quando o usuário aprovou.
    const emoticonMode = emoticonModeNote(textsOf(e).join('\n'), e.emojiConversion === true);
    if (emoticonMode !== null) row.append(el('p', 'send-note emoticon-mode', emoticonMode));
    const state = el('p', 'send-state' + (e.status === 'sending' ? ' typing' : ''));
    state.setAttribute('aria-live', 'polite');
    row.append(state);
    if (e.status === 'failed' && e.error) {
      const why = e.error.message.startsWith(AUTO_BACK_MESSAGE) ? heldWhy(e.held) : undefined;
      const box = el('p', 'error', e.error.message + (why === undefined ? '' : ' O motivo: ' + why));
      box.setAttribute('role', 'alert');
      row.append(box);
    }
    const problem = ui.sendErrors.get(e.id);
    if (problem) {
      const box = el('p', 'error', problem);
      box.setAttribute('role', 'alert');
      row.append(box);
    }
    // Sessão 4.21: um sem clique que está saindo ainda pode ser parado, até o último instante.
    if (e.status === 'sending' && e.auto && !e.stopping) {
      const actions = el('div', 'actions');
      const stop = button('Parar', 'btn', () => void sendAction(e.id, PANEL_CANCEL_SEND));
      stop.title = 'Se ela ainda não saiu, volta aos rascunhos.';
      actions.append(stop);
      row.append(actions);
    }
    // Sessão 4.13: com uma mensagem da sequência saindo, dá para parar depois dela.
    if (e.status === 'sending' && !e.auto && e.more && !e.stopping) {
      const actions = el('div', 'actions');
      const stop = button('Parar depois desta', 'btn', () => void sendAction(e.id, PANEL_CANCEL_SEND));
      stop.title = 'A mensagem que está saindo termina; as que faltam não saem.';
      actions.append(stop);
      row.append(actions);
    }
    if (e.status !== 'sending') {
      const actions = el('div', 'actions');
      if (ui.confirmDiscardSend === e.id) {
        actions.append(
          el('span', 'confirm', e.reaction ? 'Descartar este pedido? A reação fica como está e ele não volta aos rascunhos.' : e.sent ? 'Descartar o que falta? Não sai e não volta aos rascunhos; o que já saiu fica na conversa.' : 'Descartar este envio? A mensagem não sai e não volta aos rascunhos.'),
          button('Descartar', 'btn danger', () => void sendAction(e.id, PANEL_DISCARD_SEND)),
          button('Manter', 'btn', () => {
            ui.confirmDiscardSend = null;
            render();
          }),
        );
      } else {
        const cancel = button(e.sent ? (e.status === 'approved' ? 'Parar: voltar o resto aos rascunhos' : 'Voltar o resto aos rascunhos') : e.status === 'approved' ? 'Parar: voltar aos rascunhos' : 'Voltar aos rascunhos', 'btn', () => void sendAction(e.id, PANEL_CANCEL_SEND));
        cancel.title = e.sent ? 'As que já saíram ficam na conversa; as que faltam voltam para os rascunhos, para você aprovar de novo ou não.' : e.reaction ? 'Nada muda na mensagem: o pedido volta para os rascunhos.' : 'Não envia: a mensagem volta para os rascunhos.';
        actions.append(cancel, button('Descartar', 'btn quiet', () => {
          ui.confirmDiscardSend = e.id;
          render();
        }));
      }
      row.append(actions);
    }
    return { node: row, state };
  }

  /** Sessão 4.13: as mensagens de uma sequência no cartão do envio, cada uma com o que aconteceu com ela. */
  function sendSequence(e: SendEntry, progress: { sent: number; of: number }): HTMLElement {
    const list = el('ol', 'sequence');
    [...(e.sent ?? []), ...textsOf(e)].forEach((text, i) => {
      const state = i < progress.sent ? 'sent' : i > progress.sent || e.status === 'approved' ? 'waiting' : e.status === 'sending' ? 'sending' : e.uncertain ? 'uncertain' : 'waiting';
      const item = el('li', 'sequence-item is-' + state);
      if (i === progress.sent && e.quote !== undefined) item.append(el('p', 'reply-tag', '↩ Responde a uma mensagem'));
      const label = { sent: '✓ Saiu', sending: 'Saindo…', uncertain: '? Pode ter saído: confira na conversa', waiting: e.status === 'failed' ? 'Não saiu' : 'Falta' }[state];
      item.append(el('div', 'text', text), el('p', 'sequence-state', label));
      list.append(item);
    });
    return list;
  }

  function updateSendStates(): void {
    const view = sendsView();
    const t = now();
    for (const e of view.sends) {
      const r = sendRows.get(e.id);
      if (r) r.state.textContent = sendStateLabel(e, view, data.conn, t);
    }
  }

  function renderSends(): void {
    const view = sendsView();
    const items = view.sends;
    // Faixa de parada: nada sai até o usuário retomar.
    halt.hidden = !view.halted;
    // Sem nada esperando, não há o que retomar: o botão só dispensa o aviso.
    const waiting = items.some((e) => e.status === 'approved');
    haltText.textContent = view.halted ? view.halted.message + (waiting ? ' Nada mais sai até você retomar.' : '') : '';
    resumeBtn.textContent = waiting ? 'Retomar envios' : 'Entendi';
    if (!view.halted) ui.resumeError = null;
    haltError.textContent = ui.resumeError ?? '';
    haltError.hidden = ui.resumeError === null;
    const capped = view.today.count >= view.today.cap;
    capBanner.hidden = !capped;
    capBanner.textContent = capped
      ? 'Teto diário atingido: ' + view.today.count + ' de ' + view.today.cap + ' conversas desde as ' + SEND_DAY_START_HOUR + 'h. Mensagens para ' +
        'outras conversas não saem mais até as ' + SEND_DAY_START_HOUR + 'h, quando o dia do envio vira (as aprovadas vencem então; aprove de ' +
        'novo depois, se ainda quiser); as conversas que já receberam desde as ' + SEND_DAY_START_HOUR + 'h continuam.'
      : '';
    sendsBox.hidden = items.length === 0 && !view.halted && view.today.count === 0;
    sendsCount.textContent = items.length ? String(items.length) : '';
    const hour = view.today.hour;
    // O dia do envio vira às SEND_DAY_START_HOUR (não à meia-noite); a contagem dos números novos (sessão 4.3) vira junto.
    todayLine.textContent = 'Desde as ' + SEND_DAY_START_HOUR + 'h: ' + view.today.count + ' de ' + view.today.cap + ' conversas' +
      (hour ? ' · última hora: ' + hour.count + ' de ' + hour.cap : '') +
      (view.newNumbers ? ' · números novos: ' + view.newNumbers.count + ' de ' + view.newNumbers.cap : '');
    sendsWait.textContent = items.some((e) => e.status === 'approved') && data.conn?.state !== 'connected'
      ? 'Sem conexão com a bridge: os aprovados esperam a conexão para sair.'
      : '';
    sendsWait.hidden = sendsWait.textContent === '';
    const seen = new Set(items.map((e) => e.id));
    for (const [id, entry] of sendRows) {
      if (seen.has(id)) continue;
      entry.node.remove();
      sendRows.delete(id);
      ui.sendErrors.delete(id);
      if (ui.confirmDiscardSend === id) ui.confirmDiscardSend = null;
    }
    let cursor: ChildNode | null = sendsList.firstChild;
    for (const e of items) {
      const sig = JSON.stringify([
        e.status, e.chat, e.index, e.quote, e.newChat === true, e.newNumber === true, e.profile ?? null, e.saveContact ?? null, e.declinedContact ?? null, e.syncContact === false, e.emojiConversion === true, e.reaction ?? null, e.text, e.more ?? null, e.sent ?? null, e.uncertain === true, e.stopping === true, e.auto === true, e.held ?? null, e.error, e.approvedAt,
        ui.confirmDiscardSend === e.id, ui.sendErrors.get(e.id) ?? null,
      ]);
      let entry = sendRows.get(e.id);
      if (!entry || entry.sig !== sig) {
        const built = buildSendRow(e);
        if (entry) {
          if (entry.node === cursor) cursor = cursor.nextSibling;
          entry.node.remove();
        }
        entry = { ...built, sig };
        sendRows.set(e.id, entry);
      }
      if (entry.node !== cursor) sendsList.insertBefore(entry.node, cursor);
      cursor = entry.node.nextSibling;
    }
    updateSendStates();
  }

  /**
   * O que decide onde cada cartão de rascunho fica na tela: os cartões (ordem e assinatura: um refeito muda de altura) e tudo o que fica
   * acima da lista (cabeçalho, avisos, faixas, a seção de envios aprovados com os seus cartões). Revisão de segurança da sessão 4.5:
   * sem a confirmação, um clique não pode cair num cartão que acabou de chegar, sair, mudar ou andar, mesmo por algo que o usuário não
   * fez (um envio que saiu, uma proposta nova do Claude, uma nota que apareceu).
   */
  function layoutSignature(): string {
    const view = sendsView();
    return JSON.stringify([
      statusDetail.hidden, statusDetail.textContent, auto.layout(), queueNotice.hidden, queueNoticeLine.textContent, gone.hidden, goneText.textContent,
      notice.hidden, noticeText.textContent, sendNotice.hidden, sendNoticeText.textContent,
      halt.hidden, haltText.textContent, haltError.hidden, haltError.textContent, capBanner.hidden, capBanner.textContent,
      sendsBox.hidden, sendsWait.hidden, sendsWait.textContent,
      // O rótulo de estado de cada envio entra pela forma (os números da contagem regressiva não contam: "Sai em ~8 s" e "~7 s" têm a
      // mesma altura; "sai depois de HH:MM" virar "Sai em ~5 s" muda).
      view.sends.map((e) => {
        const r = sendRows.get(e.id);
        return [e.id, r?.sig ?? null, r ? (r.state.textContent ?? '').replace(/\d+/g, '#') : null];
      }),
      lostLine.hidden, listHead.hidden, blockLine.hidden, blockLine.textContent, empty.hidden,
      data.drafts.map((d) => [d.id, rows.get(d.id)?.sig ?? null, rows.get(d.id)?.autoSig ?? null]),
    ]);
  }
  let lastLayout = '';
  /** Qualquer mudança no lugar dos cartões renova a trava dos botões Enviar (SEND_CLICK_LOCK_MS, relógio do painel). */
  function checkLayout(): void {
    const layout = layoutSignature();
    if (layout !== lastLayout) {
      lastLayout = layout;
      ui.sendLockUntil = Math.max(ui.sendLockUntil, now() + SEND_CLICK_LOCK_MS);
    }
  }

  function render(): void {
    auto.remember(doc.activeElement);
    renderStatus();
    auto.render(data.auto, data.drafts, sendsView().sends, data.autoOut);
    renderGone();
    renderQueueNotice();
    renderNotice();
    renderSendNotice();
    renderSends();
    renderList();
    checkLayout();
    const autoTarget = auto.focusTarget();
    const target = focusEl ?? autoTarget;
    focusNext = null;
    focusEl = null;
    // preventScroll: devolver o foco não rola o painel (outro botão não vai parar debaixo do mouse).
    if (target?.isConnected && !(target as HTMLButtonElement).disabled) target.focus({ preventScroll: true });
  }

  async function refresh(): Promise<void> {
    let reply: unknown;
    try {
      reply = await api.send({ type: PANEL_GET });
    } catch {
      reply = undefined;
    }
    if (isReply(reply) && reply.ok && reply.snapshot) data = reply.snapshot;
    render();
  }

  render();
  return {
    set(next) {
      data = { ...data, ...next };
      render();
    },
    refresh,
    async tick() {
      const working = data.drafts.some((d) => d.status === 'accepting') || sendsView().sends.some((e) => e.status === 'sending');
      if (working && ui.starting === null && ui.approving === null) await refresh();
      else render();
    },
    clock() {
      // Sessão 4.20: acabou o tempo do auto mode: os cartões voltam a dizer que pedem o clique.
      if (auto.clock()) render();
      updateSendStates();
      // O relógio também muda rótulos (um "sai depois de HH:MM" que vira "Sai em ~5 s"): confere a assinatura aqui também.
      checkLayout();
    },
  };
}
