// Fixture do formulário "Novo contato" (sessões 4.4 e 4.9, save_contact), na forma da sonda ao vivo de 2026-12-22 (docs/dom-map.md,
// "Formulário Novo contato"). Só a ESTRUTURA vem da sonda (o texto dela é mascarado); os textos da interface são os rótulos pt-BR que
// a forma mascarada mostra ("Novo contato", "Nome", "Sobrenome", "BR +55"/"País: Brasil +55", "Sincronizar contato com celular",
// "Esse número de telefone já está no WhatsApp.") e os lidos ao vivo pelo coordenador em 2026-12-22: o botão "Adicionar nome de
// usuário" (o último button, que nunca é clicado), o salvar div[role=button][data-testid=save-contact-btn][aria-label="Salvar
// contato"] (só existe depois de um nome digitado: os testes o põem quando o nome ganha texto, saveButtonHtml) e o diálogo
// role=alertdialog "Deseja descartar as mudanças?" com "Descartar" e "Cancelar" (discardDialogHtml). Números só das faixas
// reservadas para ficção (Reino Unido +44 7700 900xxx, EUA +1 202-555-01xx, Austrália +61 491 570 156, França +33 6 39 98 xx xx);
// nomes inventados. Sessão 4.8: a lista de países do seletor de país (countryPickerHtml), na forma da sonda do coordenador.
// Forma vista: drawer-right > span > div[tabindex=-1] > div[data-testid=save-contact-drawer] com: header (button "Fechar" e
// drawer-title-body > h2); os editores Lexical do nome e do sobrenome (div[contenteditable=true][role=textbox][data-testid=contact-
// first-name-input / contact-last-name-input][aria-label][data-lexical-editor][tabindex=3], vazios <p dir=auto><br
// data-lexical-managed-linebreak></p>), cada um sob um span com o rótulo; o seletor de país (div[role=button][tabindex=0][data-testid=
// phone-number-country-selector] > div > div[dir=ltr] > div[aria-label="País: ..."] com o texto "BR +55"); o rótulo "Número de
// telefone"; o form com o span espelho aria-hidden e o input[data-testid=phone-number-input][type=text] preenchido; a linha
// #contact-phone-number-fields-error; o botão "Remover número de telefone"; o label[for=sync-contact-switch] (texto + descrição) e o
// input#sync-contact-switch[type=checkbox][role=switch][aria-checked]; e o último botão, sem testid nem aria-label, com ícone e o texto
// "Adicionar nome de usuário".
import { SVG } from './whatsapp-2026-12';

/** O número da conversa nova (canônico), como a 4.3, e a parte nacional dele depois do +44. */
export const NUMBER = '+447700900123';
export const NATIONAL = '7700900123';
/** A parte nacional como o WhatsApp a deixa no telefone (formatada; inventada na forma "99 99999-9999" da sonda). */
export const NATIONAL_SHOWN = '7700 900123';
/** O mesmo número como o cabeçalho de uma conversa com número não salvo o mostraria (suposição da 4.3). */
export const NUMBER_HEADER = '\u{202a}+44 7700 900123\u{202c}';
/** Um número dos EUA (faixa de ficção) e a parte nacional dele depois do +1. */
export const US_NUMBER = '+12025550123';
export const US_NATIONAL = '2025550123';
/** Nomes de contato inventados, no padrão do usuário (nome + o que a pessoa é para ele). */
export const CONTACT_NAME = 'Fulano de Tal Dentista';
export const CONTACT_NAME_ACCENTS = 'Consultório Oftalmologista Cidade Exemplo';

/** O aviso informativo da linha de baixo do telefone (lido ao vivo). */
export const INFO_TEXT = 'Esse número de telefone já está no WhatsApp.';
/** Texto suposto do aviso de número já salvo (a confirmar ao vivo). */
export const EXISTS_TEXT = 'Este número de telefone já está nos seus contatos.';
/** Texto suposto do aviso de número sem WhatsApp (a confirmar ao vivo). */
export const NOT_ON_WA_TEXT = 'Este número de telefone não está no WhatsApp.';
/** Texto suposto do aviso de número inválido. */
export const INVALID_TEXT = 'Número de telefone inválido.';
/** O texto do último botão do formulário (nunca clicado). */
export const USERNAME_TEXT = 'Adicionar nome de usuário';
/** O texto do diálogo que o "Fechar" abre com um nome digitado. */
export const DISCARD_TEXT = 'Deseja descartar as mudanças?';

type FieldStyle = 'testid' | 'aria' | 'en' | 'none';

/** As variações do formulário que os testes usam (o padrão é o formulário da sonda: telefone preenchido, nome vazio). */
export interface FormSpec {
  /** false: sem o testid do formulário (não é achado). */
  testid?: boolean;
  first?: FieldStyle;
  last?: FieldStyle;
  phone?: 'testid' | 'aria' | 'none';
  /** Dois campos de nome. */
  twoFirst?: boolean;
  /** Um campo de texto a mais ('input', 'textarea', 'editable': contenteditable; 'disabled': um input desabilitado, que não conta). */
  extra?: 'input' | 'textarea' | 'editable' | 'disabled';
  /** Texto do seletor de país (padrão "GB +44"); null: sem o seletor. */
  country?: string | null;
  /** O aria-label do elemento de dentro do seletor (padrão "País: Reino Unido +44"); null: sem ele. */
  countryLabel?: string | null;
  /** Dois seletores de país. */
  twoCountries?: boolean;
  /** O telefone preenchido (padrão NATIONAL_SHOWN). */
  phoneValue?: string;
  /** aria-invalid=true no telefone. */
  phoneInvalid?: boolean;
  /** O texto da linha de baixo do telefone (padrão INFO_TEXT); null: sem a linha. */
  note?: string | null;
  /** O interruptor: 'off' (padrão, como na sonda), 'on', 'mixed' (aria-checked="mixed"), 'disagree' (aria-checked true, desmarcado); null: sem ele. */
  sync?: 'off' | 'on' | 'mixed' | 'disagree' | null;
  /** Um segundo interruptor (um checkbox sem role). */
  twoSwitches?: boolean;
  /** Sem o label[for] do interruptor. */
  noSwitchLabel?: boolean;
  /** O botão de salvar já montado antes de digitar (o que não se espera: ele só aparece com um nome). */
  saveEarly?: boolean;
  /** Um aviso (role=alert) com esse texto. */
  alert?: string;
  /** Valores já no nome e no sobrenome antes de digitar. */
  values?: { first?: string; last?: string };
}

/** O conteúdo de um editor Lexical: vazio é o parágrafo com o br do Lexical. */
export function lexicalHtml(value: string): string {
  return value === '' ? '<p dir="auto"><br data-lexical-managed-linebreak="true"></p>' : `<p dir="auto"><span data-lexical-text="true">${value}</span></p>`;
}

function editor(kind: 'first' | 'last', style: FieldStyle, value: string): string {
  if (style === 'none') return '';
  const pt = kind === 'first' ? 'Nome' : 'Sobrenome';
  const en = kind === 'first' ? 'First name' : 'Last name';
  const testid = style === 'testid' ? ` data-testid="contact-${kind}-name-input"` : '';
  const label = style === 'en' ? en : pt;
  return `<div><div tabindex="-1"><span>${label}</span><div></div><div dir="ltr"><div><div>
      <div contenteditable="true" role="textbox"${testid} spellcheck="true" tabindex="3" aria-autocomplete="list" aria-label="${label}" data-tab="3" data-lexical-editor="true" data-zap-field="${kind}">${lexicalHtml(value)}</div>
    </div></div></div></div></div>`;
}

function phoneHtml(o: FormSpec): string {
  if (o.phone === 'none') return '';
  const value = o.phoneValue ?? NATIONAL_SHOWN;
  const testid = (o.phone ?? 'testid') === 'testid' ? ' data-testid="phone-number-input"' : '';
  return `<form><div aria-hidden="true"><span>${value}</span><span></span></div><input dir="ltr"${testid} data-tab="3" aria-label="Número de telefone" aria-describedby="" aria-required="true" aria-invalid="${o.phoneInvalid ? 'true' : 'false'}" type="text" value="${value}" data-zap-field="phone"></form>`;
}

function countryHtml(text: string, label: string | null): string {
  const inner = label === null ? `<div>${text}</div>` : `<div aria-label="${label}">${text}</div>`;
  return `<div role="button" tabindex="0" data-testid="phone-number-country-selector" data-tab="3" data-zap-field="país"><div><div dir="ltr">${inner}</div><span aria-hidden="true">${SVG}</span></div></div>`;
}

function syncHtml(o: FormSpec): string {
  const state = o.sync === undefined ? 'off' : o.sync;
  if (state === null) return '';
  const aria = state === 'on' || state === 'disagree' ? 'true' : state === 'mixed' ? 'mixed' : 'false';
  const checked = state === 'on' ? ' checked' : '';
  const label = o.noSwitchLabel ? '' : '<label for="sync-contact-switch" data-zap-field="syncLabel">Sincronizar contato com celular<span>Descrição inventada do interruptor.</span></label>';
  const second = o.twoSwitches ? '<input type="checkbox" aria-label="Outro interruptor inventado">' : '';
  return `<div><div><span aria-hidden="true">${SVG}</span></div><div>${label}</div>
    <div><div><div><div><div></div><div></div></div></div>
      <input id="sync-contact-switch" dir="ltr" aria-label="Sincronizar contato com celular" data-tab="3" tabindex="0" role="switch" aria-checked="${aria}" type="checkbox"${checked} data-zap-field="sync">${second}
    </div></div></div>`;
}

/**
 * O botão de salvar que o WhatsApp monta quando o nome ganha texto: 'ok' (padrão), 'disabled', 'two', 'unlabelled' (outro
 * aria-label), 'never' (o aria-label de um botão que nunca se clica), 'en' ("Save contact").
 */
export type SaveSpec = 'ok' | 'disabled' | 'two' | 'unlabelled' | 'never' | 'en';

export function saveButtonHtml(kind: SaveSpec = 'ok'): string {
  const label = kind === 'unlabelled' ? 'Botão inventado' : kind === 'never' ? USERNAME_TEXT : kind === 'en' ? 'Save contact' : 'Salvar contato';
  const disabled = kind === 'disabled' ? 'true' : 'false';
  const one = `<div role="button" tabindex="0" data-testid="save-contact-btn" aria-label="${label}" aria-disabled="${disabled}" data-zap-field="save"><span aria-hidden="true">${SVG}</span></div>`;
  return kind === 'two' ? one + one : one;
}

/** O diálogo que o "Fechar" abre com um nome digitado (text: outro texto, para o diálogo desconhecido; discards: quantos "Descartar"). */
export function discardDialogHtml(o: { text?: string; discards?: number } = {}): string {
  const discard = '<button type="button" data-zap-field="descartar"><div><div>Descartar</div></div></button>';
  return `<div role="alertdialog" tabindex="-1"><div><div><h1>${o.text ?? DISCARD_TEXT}</h1></div>
    <div role="group">${Array.from({ length: o.discards ?? 1 }, () => discard).join('')}<button type="button" data-zap-field="cancelar"><div><div>Cancelar</div></div></button></div></div></div>`;
}

/** O formulário "Novo contato" (o conteúdo da coluna da direita). */
export function formHtml(o: FormSpec = {}): string {
  const v = o.values ?? {};
  const country = o.country === null ? '' : countryHtml(o.country ?? 'GB +44', o.countryLabel === undefined ? 'País: Reino Unido +44' : o.countryLabel);
  const extra = o.extra === 'input' ? '<input type="text" aria-label="Empresa" value="">'
    : o.extra === 'textarea' ? '<textarea aria-label="Observação"></textarea>'
    : o.extra === 'editable' ? '<div contenteditable="true" role="textbox"></div>'
    : o.extra === 'disabled' ? '<input type="text" aria-label="Rótulo" value="" disabled>' : '';
  const note = o.note === null ? '' : `<div id="contact-phone-number-fields-error"><div><span>${o.note ?? INFO_TEXT}</span></div></div>`;
  const open = o.testid === false ? '<div>' : '<div data-testid="save-contact-drawer">';
  return `
    ${open}
      <header><div><div><div><span><div><button data-tab="2" aria-label="Fechar" aria-disabled="false" tabindex="0" type="button" data-zap-field="fechar"><div><div><div><span aria-hidden="true">${SVG}</span></div></div></div></button></div></span></div></div>
        <div data-testid="drawer-title-body"><h2><span><span><span>Novo contato</span></span></span></h2></div></div></header>
      <div>
        <div><div><span aria-hidden="true">${SVG}</span></div>${editor('first', o.first ?? 'testid', v.first ?? '')}${o.twoFirst ? editor('first', 'aria', '') : ''}</div>
        <div><div></div>${editor('last', o.last ?? 'testid', v.last ?? '')}</div>
        <div><div><span aria-hidden="true">${SVG}</span></div>
          <div><div><div dir="ltr"><div dir="auto"><div><div>País</div>${country}${o.twoCountries ? countryHtml('US +1', 'País: Estados Unidos +1') : ''}</div></div>
            <div dir="auto"><div>Número de telefone</div><div><div><div>${phoneHtml(o)}</div></div><div><span aria-hidden="true">${SVG}</span></div></div></div></div></div>
            ${note}
          </div>
          <div><button data-tab="3" aria-label="Remover número de telefone" aria-disabled="false" tabindex="0" type="button" data-zap-field="remover"><span aria-hidden="true">${SVG}</span></button></div>
        </div>
        ${extra}
        ${syncHtml(o)}
        ${o.alert === undefined ? '' : `<div role="alert"><span>${o.alert}</span></div>`}
        <div><div><button data-tab="3" aria-disabled="false" tabindex="0" type="button" data-zap-field="username"><div><div><div><span aria-hidden="true">${SVG}</span></div><div><span><span><span>${USERNAME_TEXT}</span></span></span></div></div></div></button></div></div>
        ${o.saveEarly ? saveButtonHtml() : ''}
      </div>
    </div>`;
}

/** A coluna da direita com o formulário aberto (o painel "Nova conversa" continua na esquerda). */
export function formDrawerHtml(o: FormSpec = {}): string {
  return `<div data-testid="drawer-right"><span><div tabindex="-1">${formHtml(o)}</div></span></div>`;
}

// ---------------------------------------------------------------------------------------------
// Sessão 4.8: a lista de países que o seletor de país abre (sonda do coordenador com o Playwright em 2026-12-22, só a estrutura; os
// nomes, as bandeiras e os códigos abaixo são dados públicos, na forma pt-BR do CLDR que os tamanhos mascarados da sonda mostram).
// ---------------------------------------------------------------------------------------------

/** Um número da Austrália na faixa de ficção da ACMA (+61 491 570 156) e a parte nacional dele. */
export const AU_NUMBER = '+61491570156';
export const AU_NATIONAL = '491570156';
/** Um número da França na faixa de ficção da ARCEP (+33 6 39 98 xx xx) e a parte nacional dele. */
export const FR_NUMBER = '+33639981234';
export const FR_NATIONAL = '639981234';
/** O número do Reino Unido inteiro, como o telefone poderia mostrá-lo antes ou depois da troca de país. */
export const NUMBER_FULL_SHOWN = '+44 7700 900123';

/** Um país da lista: a região ISO, o nome em pt-BR, a segunda linha (o nome na língua do país) e o código (só dígitos). */
export interface PickerCountry {
  iso: string;
  name: string;
  second: string;
  code: string;
}

/** A bandeira de uma região (os dois símbolos indicadores regionais), como o alt da imagem da opção. */
export function flagEmoji(iso: string): string {
  return String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

const C = (iso: string, name: string, second: string, code: string): PickerCountry => ({ iso, name, second, code });

/** Uns países (vários com +1, +44, +7 e +61), na ordem do nome em pt-BR, como a lista os mostraria. */
export const PICKER_COUNTRIES: readonly PickerCountry[] = [
  C('ZA', 'África do Sul', 'South Africa', '27'), C('DE', 'Alemanha', 'Deutschland', '49'), C('AG', 'Antígua e Barbuda', 'Antigua and Barbuda', '1'),
  C('AR', 'Argentina', 'Argentina', '54'), C('AU', 'Austrália', 'Australia', '61'), C('BS', 'Bahamas', 'Bahamas', '1'),
  C('BB', 'Barbados', 'Barbados', '1'), C('BM', 'Bermudas', 'Bermuda', '1'), C('BY', 'Bielorrússia', 'Беларусь', '375'),
  C('BR', 'Brasil', 'Brasil', '55'), C('CA', 'Canadá', 'Canada', '1'), C('KZ', 'Cazaquistão', 'Қазақстан', '7'),
  C('CN', 'China', '中国', '86'), C('DM', 'Dominica', 'Dominica', '1'), C('ES', 'Espanha', 'España', '34'),
  C('US', 'Estados Unidos', 'United States', '1'), C('FR', 'França', 'France', '33'), C('GD', 'Granada', 'Grenada', '1'),
  C('GU', 'Guam', 'Guam', '1'), C('GG', 'Guernsey', 'Guernsey', '44'), C('CX', 'Ilha Christmas', 'Christmas Island', '61'),
  C('IM', 'Ilha de Man', 'Isle of Man', '44'), C('KY', 'Ilhas Cayman', 'Cayman Islands', '1'), C('CC', 'Ilhas Cocos (Keeling)', 'Cocos (Keeling) Islands', '61'),
  C('UM', 'Ilhas Menores Distantes dos Estados Unidos', 'U.S. Outlying Islands', '1'), C('VI', 'Ilhas Virgens Americanas', 'U.S. Virgin Islands', '1'),
  C('VG', 'Ilhas Virgens Britânicas', 'British Virgin Islands', '1'), C('IN', 'Índia', 'भारत', '91'), C('IE', 'Irlanda', 'Ireland', '353'),
  C('IT', 'Itália', 'Italia', '39'), C('JM', 'Jamaica', 'Jamaica', '1'), C('JP', 'Japão', '日本', '81'), C('JE', 'Jersey', 'Jersey', '44'),
  C('MX', 'México', 'México', '52'), C('NL', 'Países Baixos', 'Nederland', '31'), C('PR', 'Porto Rico', 'Puerto Rico', '1'),
  C('PT', 'Portugal', 'Portugal', '351'), C('GB', 'Reino Unido', 'United Kingdom', '44'), C('DO', 'República Dominicana', 'República Dominicana', '1'),
  C('RU', 'Rússia', 'Россия', '7'), C('CH', 'Suíça', 'Schweiz', '41'), C('TT', 'Trinidad e Tobago', 'Trinidad and Tobago', '1'),
];

/** Uma opção da lista, na forma da sonda: listitem > button[role=option] > cell-frame-container (bandeira, nome, segunda linha, código). */
export function countryOptionHtml(c: PickerCountry, i: number): string {
  return `<div role="listitem" data-testid="list-item-${i}" style="z-index: ${1000 - i}; transform: translateY(${i * 64}px);">
    <button id="pais-opcao-${i}" role="option" tabindex="-1" data-tab="-1" aria-disabled="false" type="button" aria-label="País da lista: ${c.name}. Toque para escolher" data-zap-field="opção-${c.iso}">
      <div role="button" data-testid="cell-frame-container" aria-disabled="false" tabindex="-1"><div>
        <div><img class="emoji" alt="${flagEmoji(c.iso)}" draggable="false" tabindex="-1" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>
        <div><div><div><span><span><span>${c.name}</span></span></span></div></div><div><div><span><span><span>${c.second}</span></span></span></div></div></div>
        <div><div dir="ltr"><span dir="ltr">+${c.code}</span></div></div>
      </div></div>
    </button></div>`;
}

/** O conteúdo da lista (o que fica dentro do listbox): as opções montadas. */
export function countryListInnerHtml(items: readonly PickerCountry[]): string {
  return `<div><div tabindex="-1"><div style="height: ${items.length * 64}px;">${items.map(countryOptionHtml).join('')}</div></div></div>`;
}

/**
 * A lista de países aberta (o popover da raiz do app): a pesquisa (editor Lexical, com query) e a lista (as opções items). Na sonda, o
 * popover fica em div#wa-popovers-bucket, fora do formulário.
 */
export function countryPickerHtml(items: readonly PickerCountry[], query = ''): string {
  return `<div data-testid="popover" data-animate-dropdown-item="true" style="top: 200px; left: 900px;">
    <div style="top: -8px;"></div>
    <div><div><div style="--x: 0;"><div><div><span aria-hidden="true">${SVG}</span></div>
      <div><div><div role="textbox" contenteditable="true" data-testid="search-input" spellcheck="true" aria-autocomplete="list" data-lexical-editor="true" data-tab="undefined" data-zap-field="paísPesquisa">${lexicalHtml(query)}</div></div></div></div></div></div>
      <div data-testid="dropdown" style="max-height: 400px;"><div tabindex="-1">
        <div role="listbox" data-testid="menu-controller-focus-receiver" tabindex="0" data-tab="0" aria-activedescendant="pais-opcao-0">${countryListInnerHtml(items)}</div>
      </div></div>
    </div>
  </div>`;
}
