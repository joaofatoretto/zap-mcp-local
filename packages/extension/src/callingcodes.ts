// Códigos de país (sessão 4.8, save_contact): o código de chamada internacional (ITU-T E.164) de cada país e as regiões (ISO 3166-1 alfa-2) que o
// usam; a primeira é a principal (a que o libphonenumber usa para o código). Tirado da metadata do libphonenumber (via
// libphonenumber-js 1.13.19, country_calling_codes) em 2026-12-22; só códigos com país (os sem país, como +800 e +882, ficam de fora:
// não há opção deles no seletor de país do formulário "Novo contato"). Dados públicos e estáticos: nada do WhatsApp nem do usuário.
// Os códigos não são prefixo um do outro (E.164), então um número canônico tem no máximo um código que casa.

/** Código (só dígitos, sem o +) → regiões ISO que o usam, a principal primeiro. */
export const CALLING_CODE_REGIONS: Readonly<Record<string, readonly string[]>> = {
  '1': ['US', 'AG', 'AI', 'AS', 'BB', 'BM', 'BS', 'CA', 'DM', 'DO', 'GD', 'GU', 'JM', 'KN', 'KY', 'LC', 'MP', 'MS', 'PR', 'SX', 'TC', 'TT', 'VC', 'VG', 'VI'],
  '7': ['RU', 'KZ'],
  '20': ['EG'],
  '27': ['ZA'],
  '30': ['GR'],
  '31': ['NL'],
  '32': ['BE'],
  '33': ['FR'],
  '34': ['ES'],
  '36': ['HU'],
  '39': ['IT', 'VA'],
  '40': ['RO'],
  '41': ['CH'],
  '43': ['AT'],
  '44': ['GB', 'GG', 'IM', 'JE'],
  '45': ['DK'],
  '46': ['SE'],
  '47': ['NO', 'SJ'],
  '48': ['PL'],
  '49': ['DE'],
  '51': ['PE'],
  '52': ['MX'],
  '53': ['CU'],
  '54': ['AR'],
  '55': ['BR'],
  '56': ['CL'],
  '57': ['CO'],
  '58': ['VE'],
  '60': ['MY'],
  '61': ['AU', 'CC', 'CX'],
  '62': ['ID'],
  '63': ['PH'],
  '64': ['NZ'],
  '65': ['SG'],
  '66': ['TH'],
  '81': ['JP'],
  '82': ['KR'],
  '84': ['VN'],
  '86': ['CN'],
  '90': ['TR'],
  '91': ['IN'],
  '92': ['PK'],
  '93': ['AF'],
  '94': ['LK'],
  '95': ['MM'],
  '98': ['IR'],
  '211': ['SS'],
  '212': ['MA', 'EH'],
  '213': ['DZ'],
  '216': ['TN'],
  '218': ['LY'],
  '220': ['GM'],
  '221': ['SN'],
  '222': ['MR'],
  '223': ['ML'],
  '224': ['GN'],
  '225': ['CI'],
  '226': ['BF'],
  '227': ['NE'],
  '228': ['TG'],
  '229': ['BJ'],
  '230': ['MU'],
  '231': ['LR'],
  '232': ['SL'],
  '233': ['GH'],
  '234': ['NG'],
  '235': ['TD'],
  '236': ['CF'],
  '237': ['CM'],
  '238': ['CV'],
  '239': ['ST'],
  '240': ['GQ'],
  '241': ['GA'],
  '242': ['CG'],
  '243': ['CD'],
  '244': ['AO'],
  '245': ['GW'],
  '246': ['IO'],
  '247': ['AC'],
  '248': ['SC'],
  '249': ['SD'],
  '250': ['RW'],
  '251': ['ET'],
  '252': ['SO'],
  '253': ['DJ'],
  '254': ['KE'],
  '255': ['TZ'],
  '256': ['UG'],
  '257': ['BI'],
  '258': ['MZ'],
  '260': ['ZM'],
  '261': ['MG'],
  '262': ['RE', 'YT'],
  '263': ['ZW'],
  '264': ['NA'],
  '265': ['MW'],
  '266': ['LS'],
  '267': ['BW'],
  '268': ['SZ'],
  '269': ['KM'],
  '290': ['SH', 'TA'],
  '291': ['ER'],
  '297': ['AW'],
  '298': ['FO'],
  '299': ['GL'],
  '350': ['GI'],
  '351': ['PT'],
  '352': ['LU'],
  '353': ['IE'],
  '354': ['IS'],
  '355': ['AL'],
  '356': ['MT'],
  '357': ['CY'],
  '358': ['FI', 'AX'],
  '359': ['BG'],
  '370': ['LT'],
  '371': ['LV'],
  '372': ['EE'],
  '373': ['MD'],
  '374': ['AM'],
  '375': ['BY'],
  '376': ['AD'],
  '377': ['MC'],
  '378': ['SM'],
  '380': ['UA'],
  '381': ['RS'],
  '382': ['ME'],
  '383': ['XK'],
  '385': ['HR'],
  '386': ['SI'],
  '387': ['BA'],
  '389': ['MK'],
  '420': ['CZ'],
  '421': ['SK'],
  '423': ['LI'],
  '500': ['FK'],
  '501': ['BZ'],
  '502': ['GT'],
  '503': ['SV'],
  '504': ['HN'],
  '505': ['NI'],
  '506': ['CR'],
  '507': ['PA'],
  '508': ['PM'],
  '509': ['HT'],
  '590': ['GP', 'BL', 'MF'],
  '591': ['BO'],
  '592': ['GY'],
  '593': ['EC'],
  '594': ['GF'],
  '595': ['PY'],
  '596': ['MQ'],
  '597': ['SR'],
  '598': ['UY'],
  '599': ['CW', 'BQ'],
  '670': ['TL'],
  '672': ['NF'],
  '673': ['BN'],
  '674': ['NR'],
  '675': ['PG'],
  '676': ['TO'],
  '677': ['SB'],
  '678': ['VU'],
  '679': ['FJ'],
  '680': ['PW'],
  '681': ['WF'],
  '682': ['CK'],
  '683': ['NU'],
  '685': ['WS'],
  '686': ['KI'],
  '687': ['NC'],
  '688': ['TV'],
  '689': ['PF'],
  '690': ['TK'],
  '691': ['FM'],
  '692': ['MH'],
  '850': ['KP'],
  '852': ['HK'],
  '853': ['MO'],
  '855': ['KH'],
  '856': ['LA'],
  '880': ['BD'],
  '886': ['TW'],
  '960': ['MV'],
  '961': ['LB'],
  '962': ['JO'],
  '963': ['SY'],
  '964': ['IQ'],
  '965': ['KW'],
  '966': ['SA'],
  '967': ['YE'],
  '968': ['OM'],
  '970': ['PS'],
  '971': ['AE'],
  '972': ['IL'],
  '973': ['BH'],
  '974': ['QA'],
  '975': ['BT'],
  '976': ['MN'],
  '977': ['NP'],
  '992': ['TJ'],
  '993': ['TM'],
  '994': ['AZ'],
  '995': ['GE'],
  '996': ['KG'],
  '998': ['UZ'],
};

/** Mínimo de dígitos na parte nacional do número (depois do +CC). */
export const NATIONAL_MIN_DIGITS = 4;

/**
 * O código de país (só os dígitos) com que o número canônico (+ e os dígitos) começa: o mais longo de CALLING_CODE_REGIONS que casa
 * (os códigos não são prefixo um do outro, mas a regra fica explícita), só se depois dele sobram pelo menos NATIONAL_MIN_DIGITS
 * dígitos; senão null (um código sem país, como +800, também dá null).
 */
export function callingCodeOf(e164: string): string | null {
  if (!/^\+\d+$/.test(e164)) return null;
  const digits = e164.slice(1);
  for (let len = Math.min(4, digits.length); len >= 1; len--) {
    const cc = digits.slice(0, len);
    if (!Object.hasOwn(CALLING_CODE_REGIONS, cc)) continue;
    return digits.length - len >= NATIONAL_MIN_DIGITS ? cc : null;
  }
  return null;
}

/** As regiões ISO que usam o código (a principal primeiro); [] para um código desconhecido. */
export function regionsOf(cc: string): readonly string[] {
  return Object.hasOwn(CALLING_CODE_REGIONS, cc) ? CALLING_CODE_REGIONS[cc]! : [];
}

/** A região principal do código (a primeira), ou null. */
export function mainRegionOf(cc: string): string | null {
  return regionsOf(cc)[0] ?? null;
}

/** A bandeira (emoji: dois símbolos indicadores regionais) de uma região ISO de duas letras, ou null. */
export function flagOf(iso: string | null): string | null {
  if (iso === null || !/^[A-Z]{2}$/.test(iso)) return null;
  return String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/**
 * O que digitar na pesquisa do seletor de país, em ordem e sem repetição: o nome da região principal do código na língua da página
 * (Intl.DisplayNames; fica de fora se o Intl falhar ou devolver o próprio código ISO) e depois os dígitos do código. Dados públicos
 * (nomes de países), nunca texto da tela.
 */
export function countrySearchTerms(cc: string, lang: string): string[] {
  const terms: string[] = [];
  const main = mainRegionOf(cc);
  if (main !== null) {
    try {
      const name = new Intl.DisplayNames([lang], { type: 'region' }).of(main);
      if (name !== undefined && name.trim() !== '' && name !== main) terms.push(name);
    } catch {
      // Língua inválida ou Intl sem dados: só os dígitos.
    }
  }
  if (/^\d{1,4}$/.test(cc)) terms.push(cc);
  return [...new Set(terms)];
}
