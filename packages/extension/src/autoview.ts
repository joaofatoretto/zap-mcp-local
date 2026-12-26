import {
  AUTO_CHAT_HOURLY_CAP, AUTO_EXPOSURE_MS, AUTO_FIRST_DELAY_MAX_MS, AUTO_FIRST_DELAY_MIN_MS, AUTO_HOURLY_CAP, AUTO_LOG_KEEP_MS, AUTO_MAX_WAIT_MS, AUTO_MODE_CHOICES_MS,
  AUTO_MODE_DEFAULT_MS, AUTO_STREAK_MAX, formatPhoneForDisplay,
} from '@zap/shared';
import type { AutoSentItem } from './autolog';
import type { HoldReason } from './autopilot';
import { AUTO_SEND_LIVE, canRelease, chatRefOf, decideFor, levelKey, modeState, storedLevel } from './autosend';
import type { AutoDecision, AutoLevel, AutoReason, AutoState, ChatRef, LevelEntry } from './autosend';
import type { DraftEntry } from './drafts';
import type { Exposure } from './listening';
import type { AutoOut } from './panelapi';
import type { SendEntry } from './sends';
import { PANEL_AUTO_ACCEPT_DAMAGE, PANEL_AUTO_OFF, PANEL_AUTO_ON, PANEL_AUTO_RELEASE, PANEL_AUTO_STOP, PANEL_SET_LEVEL } from './panelapi';

/**
 * O envio automático no painel (sessão 4.20): a faixa do cabeçalho (auto mode e parar tudo), a lista das conversas com nível e a linha de cada
 * cartão que diz se a mensagem precisa do clique e por quê. Só guarda a escolha do usuário: nada daqui aprova nem envia. Ligar, soltar e escolher um
 * nível são dois passos (abrir e confirmar); desligar, parar e tirar um nível, um clique só.
 * Sessão 4.21: também a lista do que saiu sem clique, e o aviso de que as de Confiança pedem o clique pelo que o agente escuta ou leu.
 * Os nomes entram só por textContent, e nenhum atributo vem de dado. Com AUTO_SEND_LIVE em false, os textos dizem que nada disso vale ainda.
 */

export const AUTO_NOT_LIVE = 'Em preparação: por enquanto, toda mensagem ainda pede o seu clique em Enviar.';
export const AUTO_STOPPED_NOTE = 'Nada sai sem o seu clique, nem as de Sempre permitir. O que você aprovar com o clique continua saindo.';
export const AUTO_DAMAGED = 'Os níveis guardados estavam estragados: nenhum Sempre permitir ou Confiança vale. Confira os que sobraram e escolha os outros de novo.';
export const AUTO_NAME_NOTE = 'O nível vale pelo nome exato da conversa, porque o Zap não sabe quem é a pessoa: outra conversa ou grupo com o mesmo nome ' +
  'pode passar por esta. Se o nome mudar, escolha de novo.';

/** Nunca promete que todo dado é visto: um detector de dados disfarçados não tem como ser completo. */
export const AUTO_DATA_NOTE = 'O Zap reconhece Pix, telefone, e-mail e link nas formas comuns; escritos de outro jeito, podem passar.';

export const LEVEL_LABELS: Readonly<Record<AutoLevel, string>> = { allow: 'Sempre permitir', trust: 'Confiança', ask: 'Sempre pedir' };
const LEVEL_ORDER: readonly AutoLevel[] = ['allow', 'trust', 'ask'];
const NO_LEVEL = 'Sem nível';

const clockTime = (at: number): string => new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Quanto falta do auto mode. */
export function formatLeft(ms: number): string {
  const min = Math.ceil(ms / 60_000);
  if (ms < 60_000) return 'menos de 1 min';
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 === 0 ? '' : ' ' + String(min % 60).padStart(2, '0') + ' min');
}
const formatChoice = (ms: number): string => (ms < 60 * 60_000 ? ms / 60_000 + ' minutos' : ms === 60 * 60_000 ? '1 hora' : ms / (60 * 60_000) + ' horas');

const minutes = (ms: number): string => ms / 60_000 + ' min';
/** Sessão 4.21: por que uma mensagem de uma conversa liberada pede o clique, ou voltou a pedir. */
const HELD_WHY: Readonly<Partial<Record<HoldReason, string>>> = {
  reaction: 'uma reação sempre pede.',
  data: 'o texto tem uma chave Pix, um telefone, um e-mail ou um link.',
  maybe_data: 'o texto pode ter uma chave Pix, um telefone, um e-mail ou um link escrito de outro jeito.',
  listening: 'está em Confiança, e o Claude está escutando, ou escutou há pouco, conversas fora das liberadas.',
  read: 'está em Confiança, e o Claude leu há pouco conversas fora das liberadas.',
  unknown_read: 'está em Confiança, e não dá para saber que conversas o Claude leu há pouco (algo reiniciou).',
  box: 'a caixa de texto da conversa já tem algo seu: envie ou apague antes.',
  order: 'outra mensagem desta conversa espera você antes desta.',
  lost: 'o painel perdeu algo numa recarga, ou não dá para saber o que havia nele. Se há um aviso no alto, dispense-o.',
  replaced: 'entrou no lugar de outra desta conversa que já pedia o clique.',
  chat_cap: 'no máximo ' + AUTO_CHAT_HOURLY_CAP + ' mensagens por hora saem sem clique para a mesma conversa.',
  hour_cap: 'no máximo ' + AUTO_HOURLY_CAP + ' mensagens por hora saem sem clique, somando todas as conversas.',
  streak: 'já foram ' + AUTO_STREAK_MAX + ' seguidas sem você nesta conversa. Envie esta, e a conta recomeça.',
  count_unreadable: 'não deu para conferir quantas já saíram sem clique.',
  halted: 'os envios estavam parados por um erro.',
  offline: 'a conexão com a bridge caiu antes de ela sair.',
  old_bridge: 'a bridge é de uma versão anterior.',
  restarted: 'a extensão reiniciou antes de ela sair.',
  late: 'ela não conseguiu sair em ' + minutes(AUTO_MAX_WAIT_MS) + '.',
  queue_full: 'a fila de envios estava cheia.',
  cancelled: 'você a parou.',
  unread: 'a conversa tem mensagens não lidas: leia antes.',
  ambiguous: 'a pesquisa do WhatsApp não mostrou uma conversa só com este nome.',
  not_found: 'a pesquisa do WhatsApp não achou uma conversa com exatamente este nome.',
  moved: 'a conversa andou depois que o Claude a leu.',
  title: 'não deu para ter certeza de que a conversa aberta era esta.',
  no_answer: 'a extensão não respondeu a tempo, logo antes do Enter.',
  doubt: 'uma mensagem dela pode já ter saído.',
  warning: 'o aviso acima espera você.',
  error: 'não deu para conferir tudo.',
};
/** A escolha do usuário, que muda: o cartão mostra a de agora; um envio que voltou a pedir, a daquela hora. */
const CHOICE_WHY: Readonly<Partial<Record<HoldReason, string>>> = {
  ask: 'você escolheu Sempre pedir.',
  ask_similar: 'uma conversa com quase o mesmo nome, ou o mesmo número, está em Sempre pedir.',
  stopped: 'está tudo parado.',
  new_number: 'número novo sempre pede.',
  new_chat: 'conversa nova sempre pede.',
  twin: 'há mais de uma conversa com este nome.',
  unreadable: 'os níveis guardados estavam estragados.',
  none: 'esta conversa não tem nível.',
  trust_off: 'está em Confiança, mas o auto mode está desligado.',
  trust_ended: 'está em Confiança, mas o auto mode terminou.',
};
export const heldWhy = (held: HoldReason | undefined): string | undefined => (held === undefined ? undefined : HELD_WHY[held] ?? CHOICE_WHY[held]);
const WAS_HERE = 'já esperava quando você liberou a conversa. As próximas saem sem clique.';

/**
 * A linha do cartão de um rascunho: por que ele pede o clique. Um rascunho no painel sempre pede (sessão 4.21): os que podem sair sem ele vão direto
 * para "Envios aprovados". live false: o envio automático ainda não vale.
 */
export function autoLine(d: AutoDecision, state: AutoState, live: boolean, held?: HoldReason): { label: string; why: string } {
  const choice: Readonly<Partial<Record<AutoReason, string>>> = { ...CHOICE_WHY, allow: 'está em Sempre permitir.', trust_on: 'está em Confiança e o auto mode está ligado.' };
  if (d.reason === 'trust_ended' && state.mode) return { label: 'Pede o clique', why: 'está em Confiança, mas o auto mode terminou às ' + clockTime(state.mode.until) + '.' };
  if (d.click) return { label: 'Pede o clique', why: choice[d.reason]! };
  if (live) return { label: 'Pede o clique', why: (held && HELD_WHY[held]) ?? WAS_HERE };
  return { label: 'Pede o clique por enquanto', why: choice[d.reason]! + ' O envio automático ainda está em preparação.' };
}

type El = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => HTMLElementTagNameMap[K];
export interface AutoViewDeps {
  el: El;
  button(label: string, cls: string, onClick: () => void): HTMLButtonElement;
  now(): number;
  /** Manda ao service worker; devolve o erro para mostrar, ou null. */
  send(message: Record<string, unknown>): Promise<string | null>;
  /** Pede o estado de novo e redesenha. */
  refresh(): Promise<void>;
  render(): void;
  /** Os botões do painel acabaram de mudar de lugar: um clique que libera algo não vale. */
  locked(): boolean;
  live?: boolean;
}

interface Editing {
  /** Onde está aberto: o rascunho (id) ou a linha da lista (levelKey). */
  where: string;
  id?: string;
  ref: ChatRef;
  was: AutoLevel | null;
  choice: AutoLevel | null;
}

export interface AutoView {
  /** No cabeçalho, sempre à vista. */
  bar: HTMLElement;
  /** No alto do corpo: o que está aberto (ligar, soltar, lista) e o aviso de dado estragado. */
  box: HTMLElement;
  /** sends: a fila de envios, que também diz se há homônimas. */
  render(state: AutoState | undefined, drafts: readonly DraftEntry[], sends: readonly SendEntry[], out?: AutoOut): void;
  /** A linha do cartão de um rascunho; null sem estado. busy: ele está sendo digitado ou aprovado, e o nível não se mexe. */
  card(d: DraftEntry, busy: boolean): HTMLElement | null;
  /** O que a linha do cartão mostra (a assinatura da linha do painel). */
  cardSignature(d: DraftEntry): unknown;
  /** Muda quando algo aqui muda de lugar. */
  layout(): unknown;
  /** Atualiza o tempo que falta. true: o auto mode acabou ou mudou desde o último render, e os cartões também mudam. */
  clock(): boolean;
  /** Antes de redesenhar: quem tem o foco. Depois: quem deve ter, se quem tinha saiu. */
  remember(active: Element | null): void;
  focusTarget(): HTMLElement | null;
}

export function createAutoView(deps: AutoViewDeps): AutoView {
  const { el, button } = deps;
  const live = deps.live ?? AUTO_SEND_LIVE;
  const goes = live ? 'Sai' : 'Vai sair';
  const bar = el('section', 'auto-bar');
  const box = el('section', 'auto-box');
  let state: AutoState | undefined;
  let queued: readonly (DraftEntry | SendEntry)[] = [];
  let open: 'on' | 'release' | 'levels' | 'sent' | null = null;
  let sent: readonly AutoSentItem[] = [];
  let exposure: Exposure | null = null;
  let ms: number = AUTO_MODE_DEFAULT_MS;
  let editing: Editing | null = null;
  let busy = false;
  let error: { where: string; text: string } | null = null;
  let shownMode = 'off';
  let left: HTMLElement | null = null;
  const sigs = new Map<HTMLElement, string>();

  // Foco: cada controle tem uma chave fixa; um redesenho devolve o foco ao controle novo com a mesma chave.
  const keyOf = new WeakMap<Element, string>();
  const byKey = new Map<string, HTMLElement>();
  let had: string | undefined;
  let want: string | undefined;
  const keyed = <T extends HTMLElement>(key: string, e: T): T => {
    keyOf.set(e, key);
    byKey.set(key, e);
    return e;
  };

  /** Um pedido que o usuário confirmou: um de cada vez, e nunca logo depois de a tela mudar de lugar. */
  async function confirm(message: Record<string, unknown>, where: string, focus: string, done: () => void = () => {}): Promise<void> {
    if (busy || deps.locked()) return;
    busy = true;
    await act(message, where, focus, done).finally(() => {
      busy = false;
    });
  }
  /** Desligar, parar e tirar passam direto. focus: quem recebe o foco se der certo. */
  async function act(message: Record<string, unknown>, where: string, focus: string, done: () => void = () => {}): Promise<void> {
    error = null;
    const problem = await deps.send(message);
    if (problem === null) {
      want = focus;
      done();
    } else error = { where, text: problem };
    await deps.refresh();
    // O cartão (ou a linha da lista) saiu da tela antes da resposta: o erro fica na faixa.
    const shown = [':edit', ':choice'].some((part) => byKey.get(where + part)?.isConnected);
    if (error?.where === where && !shown && /^(draft|list):/.test(where)) {
      error = { where: 'bar', text: 'O nível não foi mudado. ' + error.text };
      deps.render();
    }
  }
  const show = (next: typeof open, focus: string): void => {
    open = next;
    error = null;
    if (next !== 'levels' && editing?.id === undefined) editing = null;
    want = focus;
    deps.render();
  };
  const errorLine = (where: string): HTMLElement[] => {
    if (error?.where !== where) return [];
    const p = el('p', 'error', error.text);
    p.setAttribute('role', 'alert');
    return [p];
  };
  const count = (level: AutoLevel): number => state!.levels.filter((e) => e.level === level).length;
  const chats = (n: number): string => (n === 0 ? 'nenhuma conversa' : n === 1 ? '1 conversa' : n + ' conversas');

  const closeOn = (): void => {
    if (open === 'on') open = null;
  };

  // A faixa do cabeçalho -----------------------------------------------------------------------
  function buildBar(mode: 'on' | 'off' | 'ended'): HTMLElement[] {
    const s = state!;
    const line = el('div', 'auto-status');
    const label = el('span', 'auto-label', s.stopped ? 'Tudo parado' : mode === 'on' ? 'Auto mode ligado' : mode === 'ended' ? 'Auto mode terminou às ' + clockTime(s.mode!.until) : 'Auto mode desligado');
    label.setAttribute('role', 'status');
    line.append(el('span', 'auto-dot'), label);
    left = !s.stopped && mode === 'on' ? el('span', 'auto-left') : null;
    if (left) line.append(left);
    const actions = el('div', 'auto-actions');
    const opener = (text: string, what: 'on' | 'release', key: string, focus: string): HTMLButtonElement => {
      const b = keyed(key, button(text, 'btn', () => show(open === what ? null : what, open === what ? key : focus)));
      b.setAttribute('aria-expanded', String(open === what));
      return b;
    };
    if (s.stopped) actions.append(opener('Liberar…', 'release', 'bar:main', 'box:cancel'));
    else {
      if (mode === 'on') {
        actions.append(
          keyed('bar:main', button('Desligar', 'btn', () => void act({ type: PANEL_AUTO_OFF }, 'bar', 'bar:main', closeOn))),
          opener('Tempo…', 'on', 'bar:time', 'box:ms'),
        );
        byKey.get('bar:time')!.title = 'Mudar o tempo do auto mode, a partir de agora';
      } else actions.append(opener('Ligar…', 'on', 'bar:main', 'box:ms'));
      const stop = keyed('bar:stop', button('Parar tudo', 'btn auto-stop', () => void act({ type: PANEL_AUTO_STOP }, 'bar', 'bar:main', closeOn)));
      stop.title = 'Desliga o auto mode e segura também as de Sempre permitir, até você liberar.';
      actions.append(stop);
    }
    if (live) {
      const list = keyed('bar:sent', button('Saíram (' + sent.length + ')', 'linklike', () => show(open === 'sent' ? null : 'sent', 'bar:sent')));
      list.title = 'O que saiu sem o seu clique';
      list.setAttribute('aria-expanded', String(open === 'sent'));
      actions.append(list);
    }
    const levels = keyed('bar:levels', button('Níveis (' + s.levels.length + ')', 'linklike', () => show(open === 'levels' ? null : 'levels', 'bar:levels')));
    levels.setAttribute('aria-expanded', String(open === 'levels'));
    actions.append(levels);
    const notes = [
      ...(s.stopped ? [AUTO_STOPPED_NOTE] : []),
      ...(live ? (s.stopped ? [] : goingNotes(mode === 'on', exposureNote() !== null)) : [AUTO_NOT_LIVE]),
    ];
    const warn = live && !s.stopped && mode === 'on' && count('trust') > 0 ? exposureNote() : null;
    const warning = warn === null ? [] : [el('p', 'auto-note auto-warn', warn)];
    warning[0]?.setAttribute('role', 'status');
    return [line, actions, ...notes.map((n) => el('p', 'auto-note', n)), ...warning, ...errorLine('bar')];
  }
  /** O que sai sem clique agora. As de Sempre permitir também com o auto mode desligado. */
  function goingNotes(on: boolean, exposed: boolean): string[] {
    const allow = count('allow');
    if (on && exposed) return ['Saem sem clique: só em Sempre permitir, ' + chats(allow) + '.'];
    if (on) return ['Saem sem clique: em Confiança, ' + chats(count('trust')) + '; em Sempre permitir, ' + chats(allow) + '.'];
    return allow === 0 ? [] : ['Em Sempre permitir (' + chats(allow) + '), saem sem clique mesmo assim.'];
  }
  /** Por que as de Confiança pedem o clique agora, e até quando. */
  function exposureNote(): string | null {
    if (!exposure || (exposure.until !== undefined && exposure.until <= deps.now())) return null;
    const why = exposure.how === 'unknown' ? 'a extensão reiniciou, e não dá para saber o que o Claude leu antes'
      : exposure.how === 'read' ? 'o Claude leu conversas fora das liberadas'
      : exposure.until === undefined ? 'o Claude está escutando qualquer mensagem, ou alguém fora das liberadas' : 'o Claude escutou conversas fora das liberadas';
    return 'Confiança pede o clique por agora: ' + why + (exposure.until === undefined ? '.' : ' (volta às ' + clockTime(exposure.until) + ').') +
      ' Um estranho pode tentar induzi-lo.';
  }

  // O corpo ------------------------------------------------------------------------------------
  function buildBox(): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (state!.damaged) {
      const p = el('div', 'halt auto-damaged');
      p.setAttribute('role', 'alert');
      const actions = el('div', 'actions');
      actions.append(keyed('box:damage', button('Entendi', 'btn', () => void confirm({ type: PANEL_AUTO_ACCEPT_DAMAGE }, 'damage', 'bar:levels'))));
      p.append(el('p', 'halt-text', AUTO_DAMAGED), ...errorLine('damage'), actions);
      out.push(p);
    }
    if (open === 'on') out.push(buildOn());
    if (open === 'release') out.push(buildRelease());
    if (open === 'levels') out.push(buildLevels());
    if (open === 'sent') out.push(buildSent());
    return out;
  }
  const card = (title: string): HTMLElement => {
    const c = el('div', 'auto-card');
    c.append(el('h2', 'auto-title', title));
    onEscape(c, () => show(null, open === 'levels' ? 'bar:levels' : open === 'sent' ? 'bar:sent' : 'bar:main'));
    return c;
  };
  const onEscape = (e: HTMLElement, close: () => void): void => e.addEventListener('keydown', (k) => {
    if (k.key !== 'Escape') return;
    k.stopPropagation();
    close();
  });

  function buildOn(): HTMLElement {
    const on = modeState(state!.mode, deps.now()) === 'on';
    const c = card(on ? 'Mudar o tempo do auto mode' : 'Ligar o auto mode');
    const label = el('label', 'auto-field');
    const select = keyed('box:ms', el('select', 'auto-select'));
    for (const choice of AUTO_MODE_CHOICES_MS) {
      const o = el('option', undefined, formatChoice(choice));
      o.value = String(choice);
      o.selected = choice === ms;
      select.append(o);
    }
    label.append(el('span', undefined, 'Por quanto tempo, a partir de agora'), select);
    const go = keyed('box:go', button('', 'btn send', () => void confirm({ type: PANEL_AUTO_ON, ms }, 'on', 'bar:main', closeOn)));
    const name = (): void => {
      go.textContent = (on ? 'Mudar para ' : 'Ligar por ') + formatChoice(ms);
    };
    select.addEventListener('change', () => {
      ms = Number(select.value);
      name();
    });
    name();
    const actions = el('div', 'actions');
    actions.append(go, keyed('box:cancel', button('Cancelar', 'btn', () => show(null, on ? 'bar:time' : 'bar:main'))));
    c.append(
      el('p', 'auto-text', (live ? 'Enquanto estiver ligado, saem sem o seu clique as conversas em Confiança' : 'Quando o envio automático ficar pronto, com ele ligado vão sair sem o seu clique as conversas em Confiança') +
        ' (agora, ' + chats(count('trust')) + '). As sem nível e as de Sempre pedir continuam pedindo.'),
      ...(live ? [
        el('p', 'auto-text', 'Cada uma espera de ' + AUTO_FIRST_DELAY_MIN_MS / 1000 + ' a ' + AUTO_FIRST_DELAY_MAX_MS / 1000 + ' segundos em “Envios aprovados”, onde dá para parar.'),
        el('p', 'auto-text', 'Pedem o clique mesmo assim: conversa ou número novo, reação, o que já está nos rascunhos e o que tiver dado sensível. ' + AUTO_DATA_NOTE),
        el('p', 'auto-text', 'Se o Claude escutar qualquer mensagem, ou escutar ou ler alguém fora das conversas liberadas, as de Confiança voltam a pedir, até ' +
          minutes(AUTO_EXPOSURE_MS) + ' depois. As de Sempre permitir, não.'),
      ] : []),
      el('p', 'auto-text', 'Desliga sozinho no fim do tempo e quando o Chrome ou a extensão reinicia.'),
      label, ...errorLine('on'), actions,
    );
    return c;
  }

  function buildRelease(): HTMLElement {
    const c = card('Liberar o envio automático?');
    const actions = el('div', 'actions');
    actions.append(
      keyed('box:go', button('Liberar', 'btn send', () => void confirm({ type: PANEL_AUTO_RELEASE }, 'release', 'bar:main', () => {
        open = null;
      }))),
      keyed('box:cancel', button('Deixar parado', 'btn', () => show(null, 'bar:main'))),
    );
    c.append(
      el('p', 'auto-text', 'As conversas em Sempre permitir (agora, ' + chats(count('allow')) + ') ' + (live ? 'voltam a sair sem o seu clique.' : 'voltam a valer como antes de você parar.') + ' O auto mode continua desligado.'),
      ...errorLine('release'), actions,
    );
    return c;
  }

  /** Sessão 4.21: o que saiu sem clique: conversa e hora, nunca o texto. */
  function buildSent(): HTMLElement {
    const c = card('Saíram sem clique');
    if (sent.length === 0) c.append(el('p', 'auto-text', 'Nada nos últimos ' + AUTO_LOG_KEEP_MS / (24 * 60 * 60_000) + ' dias.'));
    else {
      c.append(el('p', 'auto-text', 'Dos últimos ' + AUTO_LOG_KEEP_MS / (24 * 60 * 60_000) + ' dias, a mais nova primeiro. O texto não fica guardado: está na conversa.'));
      const list = el('ul', 'level-list sent-list');
      const today = new Date(deps.now()).toDateString();
      for (const s of sent) {
        const item = el('li', 'level-item level-head');
        const d = new Date(s.at);
        const day = d.toDateString() === today ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ';
        item.append(el('span', 'level-name', s.chat));
        if (s.state !== 'sent') item.append(el('span', 'level-tag is-ask', s.state === 'going' ? 'saindo' : 'confira na conversa'));
        item.append(el('time', 'sent-when', day + clockTime(s.at)));
        list.append(item);
      }
      c.append(list);
    }
    const actions = el('div', 'actions');
    actions.append(keyed('box:close', button('Fechar', 'btn', () => show(null, 'bar:sent'))));
    c.append(actions);
    return c;
  }

  const shownName = (e: Pick<LevelEntry, 'kind' | 'name'>): string => (e.kind === 'number' ? formatPhoneForDisplay(e.name) : e.name);

  function buildLevels(): HTMLElement {
    const c = card('Conversas com nível');
    const sorted = [...state!.levels].sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || a.name.localeCompare(b.name, 'pt-BR'));
    if (sorted.length === 0) c.append(el('p', 'auto-text', 'Nenhuma: todas pedem o clique.'));
    const list = el('ul', 'level-list');
    for (const e of sorted) {
      const where = 'list:' + levelKey(e);
      const item = el('li', 'level-item');
      const head = el('div', 'level-head');
      head.append(el('span', 'level-name', shownName(e)), el('span', 'level-tag is-' + e.level, LEVEL_LABELS[e.level]));
      item.append(head);
      if (editing?.where === where) item.append(buildForm(editing));
      else {
        const tools = el('div', 'level-tools');
        const ref = refOfEntry(e);
        tools.append(editButton(where, () => ({ where, ref, was: e.level, choice: e.level })), clearButton('Tirar', where, { chat: e.name, kind: e.kind, was: e.level }));
        item.append(tools);
      }
      item.append(...errorLine(where));
      list.append(item);
    }
    if (sorted.length > 0) c.append(list);
    const actions = el('div', 'actions');
    actions.append(keyed('box:close', button('Fechar', 'btn', () => show(null, 'bar:levels'))));
    c.append(el('p', 'auto-text', 'Para dar um nível a uma conversa, use “Mudar nível” no cartão de um rascunho dela.'), el('p', 'auto-text', AUTO_NAME_NOTE), actions);
    return c;
  }
  const refOfEntry = (e: LevelEntry): ChatRef => chatRefOf({ chat: e.name, ...(e.kind === 'number' ? { newNumber: true as const } : {}) }, queued);

  // Escolher um nível, na lista ou no cartão ------------------------------------------------------
  function editButton(where: string, start: () => Editing): HTMLButtonElement {
    const b = keyed(where + ':edit', button('Mudar nível', 'linklike', () => {
      editing = start();
      error = null;
      want = where + ':choice';
      deps.render();
    }));
    return b;
  }
  /** Tira o nível com um clique: a conversa volta a pedir. */
  function clearButton(label: string, where: string, message: Record<string, unknown>): HTMLButtonElement {
    return keyed(where + ':clear', button(label, 'linklike', () => {
      const list = where.startsWith('list:');
      // Na lista, a linha de baixo sobe: o segundo clique de um duplo tiraria o nível dela.
      if (list && (busy || deps.locked())) return;
      void act({ type: PANEL_SET_LEVEL, ...message, level: null }, where, list ? 'bar:levels' : where + ':edit');
    }));
  }

  function buildForm(e: Editing): HTMLElement {
    const form = el('fieldset', 'level-form');
    form.append(el('legend', undefined, 'Nível desta conversa'));
    // O cabeçalho do cartão corta um nome comprido: aqui ele aparece inteiro, porque é ele que ganha o nível.
    if (e.id !== undefined) form.append(el('p', 'level-name', shownName({ kind: e.ref.kind === 'number' ? 'number' : 'chat', name: e.ref.name })));
    const release = canRelease(e.ref);
    const options: [AutoLevel | null, string, string][] = [
      [null, NO_LEVEL, 'Pede o clique, com o auto mode ligado ou não.'],
      ...(release ? [
        ['trust', LEVEL_LABELS.trust, goes + ' sem clique só com o auto mode ligado.'],
        ['allow', LEVEL_LABELS.allow, goes + ' sem clique sempre, mesmo com o auto mode desligado.'],
      ] as [AutoLevel, string, string][] : []),
      ['ask', LEVEL_LABELS.ask, 'Nunca sai sem o seu clique, em modo nenhum.'],
    ];
    const save = button('Salvar', 'btn primary', () => {
      const from = e.id === undefined ? { kind: e.ref.kind === 'number' ? 'number' : 'chat' } : { id: e.id };
      void confirm({ type: PANEL_SET_LEVEL, ...from, chat: e.ref.name, was: e.was, level: e.choice }, e.where, e.where + ':edit', () => {
        editing = null;
      });
    });
    const update = (): void => {
      save.disabled = e.choice === e.was;
    };
    for (const [value, label, hint] of options) {
      const line = el('label', 'level-choice');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'zap-level';
      radio.checked = value === e.choice;
      if (radio.checked) keyed(e.where + ':choice', radio);
      radio.addEventListener('change', () => {
        e.choice = value;
        keyed(e.where + ':choice', radio);
        update();
      });
      const text = el('span');
      text.append(el('span', 'level-label', label), el('span', 'level-hint', hint));
      line.append(radio, text);
      form.append(line);
    }
    // O nível guardado pode não estar entre as opções (agora há homônimas): o foco vai para a primeira.
    if (!options.some(([v]) => v === e.choice)) keyed(e.where + ':choice', form.querySelector('input')!);
    update();
    // Na lista, a nota sobre o nome já está logo abaixo.
    const why = release ? (e.id === undefined ? '' : AUTO_NAME_NOTE)
      : e.ref.kind === 'number' ? 'Um número novo só aceita Sempre pedir.'
      : e.ref.kind === 'contact' ? 'Uma conversa nova só aceita Sempre pedir. Vale para o nome: também para uma conversa ou grupo que já o tenha.'
      : 'Há mais de uma conversa com este nome, e o Zap não sabe qual é qual: só aceitam Sempre pedir, que vale para todas.';
    const actions = el('div', 'actions');
    const close = (): void => {
      editing = null;
      error = null;
      want = e.where + ':edit';
      deps.render();
    };
    actions.append(keyed(e.where + ':save', save), keyed(e.where + ':cancel', button('Cancelar', 'btn', close)));
    form.append(...(live ? [] : [el('p', 'level-hint', AUTO_NOT_LIVE + ' A escolha fica guardada.')]), ...(live && release ? [el('p', 'level-hint', 'Mesmo liberada, uma mensagem com dado sensível pede o clique. ' + AUTO_DATA_NOTE)] : []),
      ...(why === '' ? [] : [el('p', 'level-hint', why)]), actions);
    onEscape(form, close);
    return form;
  }

  function rebuild(host: HTMLElement, sig: unknown, build: () => HTMLElement[]): void {
    const next = JSON.stringify(sig);
    if (sigs.get(host) === next) return;
    sigs.set(host, next);
    host.replaceChildren(...build());
  }

  const updateLeft = (): void => {
    if (left && state?.mode) left.textContent = 'faltam ' + formatLeft(state.mode.until - deps.now()) + ' (até ' + clockTime(state.mode.until) + ')';
  };
  const modeNow = (): 'on' | 'off' | 'ended' => modeState(state?.mode, deps.now());

  return {
    bar, box,
    render(next, drafts, sends, out) {
      for (const [key, e] of byKey) if (!e.isConnected) byKey.delete(key);
      state = next;
      sent = out?.sent ?? [];
      exposure = out?.exposure ?? null;
      queued = [...drafts, ...sends];
      bar.hidden = !state;
      box.hidden = !state;
      shownMode = modeNow();
      if (!state) return;
      const mode = shownMode as ReturnType<typeof modeNow>;
      if ((open === 'on' && state.stopped) || (open === 'release' && !state.stopped)) open = null;
      if (editing && !(editing.id === undefined ? open === 'levels' && state.levels.some((e) => 'list:' + levelKey(e) === editing!.where) : drafts.some((d) => d.id === editing!.id))) editing = null;
      if (editing) {
        // Outra aba mudou o nível, ou apareceu uma homônima: a escolha aberta acompanha o que a tela mostra agora.
        const draft = drafts.find((d) => d.id === editing!.id);
        const entry = state.levels.find((e) => 'list:' + levelKey(e) === editing!.where);
        if (draft ?? entry) editing.ref = draft ? chatRefOf(draft, queued) : refOfEntry(entry!);
        editing.was = storedLevel(editing.ref, state.levels);
        if (!canRelease(editing.ref) && (editing.choice === 'allow' || editing.choice === 'trust')) editing.choice = editing.was;
      }
      bar.className = 'auto-bar is-' + (state.stopped ? 'stopped' : mode === 'on' ? 'on' : 'off');
      rebuild(bar, [state.stopped ?? null, mode, state.mode ?? null, state.levels, open, error, sent.length, exposureNote()], () => buildBar(mode));
      const twins = open === 'levels' ? state.levels.map((e) => canRelease(refOfEntry(e))) : null;
      rebuild(box, [state.damaged === true, open, open === null ? null : [state.levels, mode], twins, open === 'sent' ? [sent, new Date(deps.now()).toDateString()] : null, editing?.id === undefined ? editing?.where ?? null : null, error], buildBox);
      box.hidden = box.childElementCount === 0;
      updateLeft();
    },
    card(d, locked) {
      if (!state) return null;
      const where = 'draft:' + d.id;
      const ref = chatRefOf(d, queued);
      const line = autoLine(decideFor(ref, state, deps.now()), state, live, d.held);
      const stored = storedLevel(ref, state.levels);
      const node = el('div', 'auto-line');
      const text = el('p', 'auto-why');
      text.append(el('strong', undefined, line.label + ': '), line.why);
      node.append(text);
      if (!locked) {
        if (editing?.where === where) node.append(buildForm(editing));
        else {
          const tools = el('div', 'level-tools');
          // O nível guardado aparece mesmo quando outra razão ganha dele (tudo parado, homônimas).
          if (stored !== null && !line.why.includes(LEVEL_LABELS[stored])) tools.append(el('span', 'level-tag is-' + stored, LEVEL_LABELS[stored]));
          tools.append(editButton(where, () => ({ where, id: d.id, ref, was: stored, choice: stored })));
          if (stored === 'allow' || stored === 'trust') tools.append(clearButton('Voltar a pedir', where, { id: d.id, chat: d.chat, was: stored }));
          node.append(tools);
        }
      }
      node.append(...errorLine(where));
      return node;
    },
    cardSignature(d) {
      if (!state) return null;
      const ref = chatRefOf(d, queued);
      const where = 'draft:' + d.id;
      return [d.held ?? null, decideFor(ref, state, deps.now()), storedLevel(ref, state.levels), state.mode?.until ?? null, ref, editing?.where === where, error?.where === where ? error.text : null];
    },
    layout: () => [bar.hidden, sigs.get(bar) ?? null, box.hidden, sigs.get(box) ?? null, (left?.textContent ?? '').replace(/\d+/g, '#')],
    clock() {
      updateLeft();
      // O aviso do que o agente leu também tem hora para acabar.
      const ended = exposure?.until !== undefined && exposure.until <= deps.now();
      if (ended) exposure = null;
      return state !== undefined && (ended || modeNow() !== shownMode);
    },
    remember(active) {
      had = active ? keyOf.get(active) : undefined;
    },
    focusTarget() {
      const key = want ?? had;
      const asked = want !== undefined;
      want = undefined;
      had = undefined;
      if (key === undefined) return null;
      let target = byKey.get(key);
      // O controle que tinha o foco não existe mais: o mais perto dele.
      if (!target?.isConnected) target = byKey.get(/^(bar|box):/.test(key) ? (open === 'sent' ? 'bar:sent' : 'bar:main') : key.startsWith('list:') ? 'bar:levels' : key.replace(/:[a-z]+$/, ':edit'));
      return target?.isConnected && (asked || !target.matches(':focus')) ? target : null;
    },
  };
}
