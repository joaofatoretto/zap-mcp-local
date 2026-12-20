// Fixture do formulário "Novo contato" (sessão 4.4, save_contact). SUPOSIÇÃO do começo ao fim, até a sonda ao vivo: só a célula
// "Novo contato" do painel "Nova conversa" foi vista (sonda de 2026-12-18, fixture newchat-2026-12). A forma do formulário (o painel
// com o cabeçalho "Novo contato" e o Voltar, os campos com aria-label "Nome", "Sobrenome" e "Telefone", o seletor de país que mostra
// "GB +44", o interruptor role=switch de sincronizar com o telefone, o botão "Salvar" e os avisos role=alert) é inventada a partir
// do que se espera do WhatsApp Web: veja docs/dom-map.md, "Formulário Novo contato". Números só das faixas reservadas para ficção
// (Reino Unido +44 7700 900xxx, EUA +1 202-555-01xx); nomes inventados.
import { SVG } from './whatsapp-2026-12';

/** O número da conversa nova (canônico), como a 4.3, e a parte nacional dele depois do +44. */
export const NUMBER = '+447700900123';
export const NATIONAL = '7700900123';
/** O mesmo número como o cabeçalho de uma conversa com número não salvo o mostraria (suposição da 4.3). */
export const NUMBER_HEADER = '\u{202a}+44 7700 900123\u{202c}';
/** Um número dos EUA (faixa de ficção) e a parte nacional dele depois do +1. */
export const US_NUMBER = '+12025550123';
export const US_NATIONAL = '2025550123';
/** Nomes de contato inventados, no padrão do usuário (nome + o que a pessoa é para ele). */
export const CONTACT_NAME = 'Fulano de Tal Dentista';
export const CONTACT_NAME_ACCENTS = 'Consultório Oftalmologista Cidade Exemplo';

/** Texto suposto do aviso de número já salvo (a confirmar ao vivo). */
export const EXISTS_TEXT = 'Este número de telefone já está nos seus contatos.';
/** Texto suposto do aviso de número sem WhatsApp (a confirmar ao vivo). */
export const NOT_ON_WA_TEXT = 'Este número de telefone não está no WhatsApp.';

type FieldStyle = 'aria' | 'placeholder' | 'en' | 'none';

/** As variações do formulário que os testes usam (o padrão é o formulário esperado, vazio). */
export interface FormSpec {
  /** false: sem o data-testid do formulário (achado pelo título do cabeçalho). */
  testid?: boolean;
  /** Título do cabeçalho (padrão "Novo contato"). */
  title?: string;
  first?: FieldStyle;
  last?: FieldStyle;
  phone?: FieldStyle;
  /** Dois campos de nome. */
  twoFirst?: boolean;
  /** Um campo de texto a mais ('input', 'textarea', 'editable': contenteditable; 'disabled': um input desabilitado, que não conta). */
  extra?: 'input' | 'textarea' | 'editable' | 'disabled';
  /** Texto do seletor de país (padrão "GB +44"); null: sem o seletor. */
  country?: string | null;
  /** Dois seletores de país. */
  twoCountries?: boolean;
  /** Estado do interruptor (padrão 'true'); 'unknown': sem aria-checked; 'checkbox': um input checkbox marcado; null: sem interruptor. */
  sync?: 'true' | 'false' | 'unknown' | 'checkbox' | null;
  twoSwitches?: boolean;
  /** O botão de salvar: 'ok' (padrão), 'disabled', 'none', 'two', 'text' (sem aria-label, só o texto "Salvar"). */
  save?: 'ok' | 'disabled' | 'none' | 'two' | 'text';
  /** Um aviso (role=alert) com esse texto. */
  alert?: string;
  /** Valores já nos campos antes de digitar. */
  values?: { first?: string; last?: string; phone?: string };
}

function input(kind: 'first' | 'last' | 'phone', style: FieldStyle, value: string): string {
  if (style === 'none') return '';
  const pt = { first: 'Nome', last: 'Sobrenome', phone: 'Telefone' }[kind];
  const en = { first: 'First name', last: 'Last name', phone: 'Phone' }[kind];
  const type = kind === 'phone' && style === 'aria' ? 'tel' : 'text';
  const attr = style === 'aria' ? `aria-label="${pt}"` : style === 'placeholder' ? `placeholder="${pt}"` : `aria-label="${en}"`;
  return `<div><div><input ${attr} type="${type}" dir="auto" autocomplete="off" value="${value}" data-zap-field="${kind}"></div></div>`;
}

function syncHtml(state: FormSpec['sync']): string {
  if (state === null) return '';
  const label = '<span>Sincronizar contato com o telefone</span>';
  if (state === 'checkbox') return `<div>${label}<input type="checkbox" checked data-zap-field="sync"></div>`;
  const aria = state === 'unknown' ? '' : ` aria-checked="${state ?? 'true'}"`;
  return `<div>${label}<div role="switch"${aria} tabindex="0" data-zap-field="sync"><span></span></div></div>`;
}

function saveHtml(kind: FormSpec['save']): string {
  const one = (disabled: boolean): string =>
    `<button aria-label="Salvar" type="button" data-zap-field="save"${disabled ? ' disabled aria-disabled="true"' : ''}><span>Salvar</span></button>`;
  switch (kind ?? 'ok') {
    case 'none': return '';
    case 'disabled': return one(true);
    case 'two': return one(false) + one(false);
    case 'text': return '<div role="button" tabindex="0" data-zap-field="save"><span>Salvar</span></div>';
    default: return one(false);
  }
}

/** O formulário "Novo contato" (o painel da coluna da esquerda). */
export function formHtml(o: FormSpec = {}): string {
  const v = o.values ?? {};
  const country = o.country === null ? '' : `<button data-testid="country-selector" aria-label="País" type="button"><span>${o.country ?? 'GB +44'}</span></button>`;
  const extra = o.extra === 'input' ? '<input type="text" aria-label="Empresa" value="">'
    : o.extra === 'textarea' ? '<textarea aria-label="Observação"></textarea>'
    : o.extra === 'editable' ? '<div contenteditable="true" role="textbox"></div>'
    : o.extra === 'disabled' ? '<input type="text" aria-label="Rótulo" value="" disabled>' : '';
  const open = o.testid === false ? '<div>' : '<div data-testid="new-contact-drawer">';
  return `
    ${open}
      <header><button aria-label="Voltar" type="button" data-zap-field="back"><span aria-hidden="true">${SVG}</span></button><div data-testid="drawer-title-body"><h2>${o.title ?? 'Novo contato'}</h2></div></header>
      <div>
        ${input('first', o.first ?? 'aria', v.first ?? '')}${o.twoFirst ? input('first', 'placeholder', '') : ''}
        ${input('last', o.last ?? 'aria', v.last ?? '')}
        <div>${country}${o.twoCountries ? '<button aria-label="Country" type="button"><span>+1</span></button>' : ''}${input('phone', o.phone ?? 'aria', v.phone ?? '')}</div>
        ${extra}
        ${syncHtml(o.sync === undefined ? 'true' : o.sync)}${o.twoSwitches ? syncHtml('false') : ''}
        ${o.alert === undefined ? '' : `<div role="alert"><span>${o.alert}</span></div>`}
        <div>${saveHtml(o.save)}</div>
      </div>
    </div>`;
}

/** A coluna da esquerda com o formulário aberto (no lugar do painel "Nova conversa"). */
export function formDrawerHtml(o: FormSpec = {}): string {
  return `<div data-testid="drawer-left"><div>${formHtml(o)}</div></div>`;
}
