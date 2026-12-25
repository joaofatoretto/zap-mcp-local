// Palpites da triagem, só com o que a lista mostra (nome, prévia da última mensagem, contagem, silenciada): se a conversa parece
// ruído e se ela pede resposta. São heurísticas para o Claude, nunca filtro: toda não lida continua no resultado, e quem decide é ele
// (com o usuário). As listas de palavras ficam todas aqui, para ajustar num lugar só. Menção (@) não conta para nada: as empresas
// abusam do @todos, então ela não tira uma conversa do ruído nem diz que ela precisa de resposta.
// Numa linha de reação (sessão 1.7), o texto entre aspas é a mensagem que a recebeu: nenhum palpite sai da prévia.
import type { ChatListItem } from '@zap/shared';
import { isReactionPreview } from './reactionpreview';

/** Por que a conversa parece ruído (códigos curtos, para gastar poucos tokens). */
export type NoiseReason =
  | 'silenciada' // o usuário silenciou a conversa: sinal forte
  | 'conta_whatsapp' // a conta oficial "WhatsApp"
  | 'evento_sistema' // a prévia é um aviso do sistema (mudou a imagem do grupo, entrou pelo link...)
  | 'promocao' // palavras de promoção (desconto, cupom, % off, oferta...)
  | 'aviso_automatico' // aviso automático de serviço (boleto, lembrete, "não responda"...)
  | 'nome_empresa' // o nome parece de empresa (Atendimento, Laboratório, Restaurante...)
  | 'numero_vendas' // número não salvo com prévia de contato de vendas
  | 'so_link'; // a prévia é só um link

/** Se a conversa pede resposta, pelo que a lista mostra. */
export type ReplyNeed = 'precisa' | 'provavelmente_nao' | 'incerto';
/** O porquê do ReplyNeed (códigos curtos). */
export type ReplyWhy =
  | 'pergunta' // a prévia pergunta algo
  | 'pedido' // a prévia pede algo
  | 'fecho' // uma só não lida, e ela é um fecho (obrigado, ok, 👍...)
  | 'aviso' // uma só não lida, e ela é promoção, aviso automático ou evento do sistema
  | 'varias_nao_lidas' // mais de uma não lida: as anteriores podem ter perguntas que a prévia não mostra
  | 'sem_contagem' // marcada como não lida sem contagem: não dá para saber quantas são
  | 'reacao' // uma só não lida, e a prévia é uma reação: não mostra o que chegou
  | 'sem_sinal'; // nada na prévia decide

// Listas de palavras -------------------------------------------------------------------------
// Tudo é comparado depois de normalize(): minúsculas, sem acentos, espaços simples. Termos (strings) casam como palavra inteira;
// expressões regulares valem como estão, sobre o texto normalizado.

export const TRIAGE_WORDS = {
  /** Promoção e marketing. */
  promo: [
    'desconto', 'descontos', 'promo', 'promocao', 'promocoes', 'promocional', 'cupom', 'cupons', 'oferta', 'ofertas', 'cashback',
    'black friday', 'black week', 'cyber monday', 'frete gratis', 'liquidacao', 'queima de estoque', 'imperdivel', 'aproveite',
    'ultimas vagas', 'vagas limitadas', 'so hoje', 'garanta ja', 'garanta o seu', 'garanta a sua', 'inscricoes abertas', 'inscreva-se',
    'masterclass', 'webinar', 'aula gratuita', 'aula gratis', 'sale', 'discount', 'coupon', 'free shipping', 'limited time', 'deal', 'deals',
    /\d+\s?% ?(off|de desconto)/, /\boff\b.*\d+\s?%/,
  ] as (string | RegExp)[],
  /** Avisos automáticos de serviços. */
  notice: [
    'boleto', 'procuracao', 'lembrete', 'nao responda', 'mensagem automatica', 'resposta automatica', 'pesquisa de satisfacao',
    'avalie o atendimento', 'avalie seu atendimento', 'avalie nosso atendimento', 'avalie a consulta', 'avalie sua consulta',
    'avaliacao da consulta', 'avaliacao de consulta', 'avaliacao do atendimento', 'codigo de verificacao', 'seu codigo', 'fatura',
    'segunda via', '2a via', '2ª via', 'vencimento', 'protocolo', 'agendamento confirmado', 'confirmacao de agendamento', 'rastreio',
    'rastreamento', 'do not reply', 'verification code', 'your order', 'invoice', 'reminder', 'automated message',
  ] as (string | RegExp)[],
  /** Eventos do sistema (só valem sem remetente e sem mídia na prévia). */
  systemEvent: [
    /mudou (a imagem|o icone|a foto|o nome|a descricao|o assunto|as configuracoes)/,
    /alterou (a imagem|o icone|a foto|o nome|a descricao|o assunto|as configuracoes)/,
    /entrou usando (o|um|este) link/, /entrou no grupo/, /^.{1,60} saiu$/, /foi adicionad[oa]/, /^.{1,60} (adicionou|removeu) .{1,80}$/,
    /criou (o|este) grupo/, /agora e (um )?admin/, /mensagens temporarias/, /protegidas com a criptografia/, /codigo de seguranca/,
    /mudou (para um novo numero|o numero)/, /changed (the group|this group|the subject|the description|their phone number)/,
    /joined using/, /^.{1,60} left$/, /^.{1,60} (added|removed) .{1,80}$/, /created (the )?group/, /is now an admin/,
    /security code changed/, /end-to-end encrypted/, /disappearing messages/,
  ] as RegExp[],
  /** Palavras de nome de empresa (palavra inteira no nome da conversa). */
  businessName: [
    'atendimento', 'laboratorio', 'laboratorios', 'lab', 'restaurante', 'clinica', 'farmacia', 'drogaria', 'loja', 'lojas', 'store', 'shop',
    'oficial', 'suporte', 'sac', 'delivery', 'pizzaria', 'hamburgueria', 'imobiliaria', 'consultorio', 'odonto', 'odontologia', 'ltda',
    'seguros', 'seguradora', 'banco', 'bank', 'telecom', 'contabilidade', 'advocacia', 'marketing', 'vendas', 'comercial', 'financeiro',
    'cobranca', 'otica', 'petshop', 'pet shop', 'barbearia', 'hotel', 'pousada', 'agencia', 'ecommerce', 'e-commerce', 'cursos', 'support',
    'customer service',
  ] as (string | RegExp)[],
  /** Prévia de contato de vendas (só conta com número não salvo). */
  salesContact: [
    'meu nome e', 'sou consultor', 'sou consultora', 'sou o consultor', 'sou a consultora', 'somos', 'nossa empresa', 'gostaria de apresentar',
    'posso te apresentar', 'posso apresentar', 'proposta', 'oportunidade', 'parceria', 'condicao especial', 'condicoes especiais',
    'conhecer nossos', 'conhecer nossa', 'conhecer o nosso', 'representante', 'vi que voce', 'orcamento', 'my name is', 'our company',
  ] as (string | RegExp)[],
  /** Pedidos (além do ponto de interrogação). */
  request: [
    'pode', 'poderia', 'podia', 'consegue', 'conseguiria', 'preciso que', 'precisa que', 'por favor', 'por gentileza', 'pfv', 'pf', 'pls',
    'favor enviar', 'favor confirmar', 'aguardo', 'me retorna', 'me retorne', 'retorna pra mim', 'confirma', 'confirme', 'tem como',
    'da pra', 'quando puder', 'me liga', 'liga pra mim', 'me ligue', 'me avisa', 'me avise', 'me manda', 'me mande', 'me envia', 'me envie',
    'me passa', 'me passe', 'me fala', 'me diz', 'responde', 'responda', 'manda pra mim', 'envia pra mim',
    'can you', 'could you', 'would you', 'please', 'let me know', 'need you to', 'call me',
  ] as (string | RegExp)[],
  /** Fechos: a prévia só com isto (mais emojis, pontuação e enchimento) não pede resposta. */
  closing: [
    'muito obrigado', 'muito obrigada', 'pode ser', 'pode deixar', 'obrigado', 'obrigada', 'obg', 'brigado', 'brigada', 'agradeco',
    'valeu', 'vlw', 'ok', 'okay', 'blz', 'beleza', 'show', 'perfeito', 'combinado', 'fechado', 'certo', 'entendi', 'tmj', 'tamo junto',
    'boa noite', 'bom dia', 'boa tarde', 'de nada', 'abraco', 'abracos', 'abs', 'bjs', 'beijos', 'otimo', 'top', 'massa', 'kkk', 'haha',
    'thanks', 'thank you', 'thx', 'tks', 'ty', 'good night', 'cool', 'great',
  ] as string[],
  /** Enchimento que pode vir junto de um fecho ("ok, muito obrigado mesmo!"). */
  filler: ['muito', 'muitissimo', 'mesmo', 'entao', 'ta', 'e', 'a', 'pra', 'voce', 'vc', 'pela', 'pelo', 'ajuda', 'tudo', 'tb', 'tambem', 'so', 'sim'] as string[],
};

// Normalização e casamento ---------------------------------------------------------------------

/** Minúsculas, sem acentos, espaços simples (os emojis ficam). */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Termo como palavra inteira (borda: começo, fim, ou algo que não é letra nem dígito). */
const wordRe = (term: string): RegExp => new RegExp('(?:^|[^\\p{L}\\p{N}])' + escapeRe(term) + '(?:$|[^\\p{L}\\p{N}])', 'u');
const compiled = new Map<string | RegExp, RegExp>();
function matchesAny(text: string, terms: readonly (string | RegExp)[]): boolean {
  return terms.some((t) => {
    let re = compiled.get(t);
    if (!re) compiled.set(t, (re = typeof t === 'string' ? wordRe(t) : t));
    return re.test(text);
  });
}

/** Nome que é só um telefone (número não salvo), como "+55 11 90000-0001". */
export const isPhoneName = (name: string): boolean => /^\+?[\d\s().-]+$/.test(name.trim()) && (name.match(/\d/g)?.length ?? 0) >= 8;

/** A prévia (normalizada) é só um link. */
const isOnlyLink = (p: string): boolean => /^(https?:\/\/|www\.)\S+$/.test(p);

/** A prévia é um fecho: tirando emojis, pontuação, fechos e enchimento, não sobra nada (e havia algo). */
export function isClosing(preview: string): boolean {
  if (preview.trim() === '') return false;
  // Uma menção (@nome) junto do fecho não conta como conteúdo ("Obrigado @Ana").
  let s = normalize(preview)
    .replace(/@\S+/g, ' ')
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{200d}\u{fe0f}]/gu, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  // Mais longos primeiro ("muito obrigado" antes de "obrigado"); a última letra pode se repetir ("okkk", "obrigadooo").
  for (const c of [...TRIAGE_WORDS.closing].sort((a, b) => b.length - a.length)) {
    s = s.replace(new RegExp('(^|\\s)' + escapeRe(c) + '+(?=\\s|$)', 'g'), ' ');
  }
  return s.split(' ').every((w) => w === '' || TRIAGE_WORDS.filler.includes(w));
}

const isSystemEvent = (c: ChatListItem, p: string): boolean =>
  c.sender === undefined && c.media !== true && TRIAGE_WORDS.systemEvent.some((re) => re.test(p));
const isReaction = (c: ChatListItem): boolean => isReactionPreview(c.preview, c.sender);
const isPromo = (p: string): boolean => matchesAny(p, TRIAGE_WORDS.promo);
const isNotice = (p: string): boolean => matchesAny(p, TRIAGE_WORDS.notice);

// Regras ---------------------------------------------------------------------------------------

/** Por que a conversa parece ruído; lista vazia quando nada indica. Menção não entra (nem para tirar do ruído). */
export function noiseReasons(c: ChatListItem): NoiseReason[] {
  const name = normalize(c.name);
  // Numa reação, só valem os sinais que não vêm da prévia (silenciada, nome).
  const p = isReaction(c) ? '' : normalize(c.preview);
  const reasons: NoiseReason[] = [];
  if (c.muted === true) reasons.push('silenciada');
  if (name === 'whatsapp') reasons.push('conta_whatsapp');
  if (isSystemEvent(c, p)) reasons.push('evento_sistema');
  if (isPromo(p)) reasons.push('promocao');
  if (isNotice(p)) reasons.push('aviso_automatico');
  if (matchesAny(name, TRIAGE_WORDS.businessName)) reasons.push('nome_empresa');
  if (isPhoneName(c.name) && (isPromo(p) || matchesAny(p, TRIAGE_WORDS.salesContact))) reasons.push('numero_vendas');
  if (isOnlyLink(p)) reasons.push('so_link');
  return reasons;
}

/**
 * Se a conversa (última mensagem de outra pessoa) pede resposta, só pela prévia (a última mensagem) e pela contagem, nesta ordem:
 * - reação: sempre incerto. A prévia não mostra mensagem nenhuma, e não se sabe se a reação entra na contagem: a não lida pode ser uma
 *   mensagem anterior, até uma pergunta;
 * - promoção, aviso automático ou evento do sistema: provavelmente_nao com exatamente 1 não lida, senão incerto (vem antes da
 *   pergunta: "Quer 50% de desconto?" não é pergunta de verdade);
 * - pergunta (?): precisa, mesmo com várias não lidas (pelo menos essa pede);
 * - fecho (obrigado, ok, pode deixar, 👍...): provavelmente_nao só com exatamente 1 não lida, senão incerto;
 * - pedido (pode..., por favor, me manda...): precisa;
 * - o resto: incerto (várias não lidas, marcada sem contagem, ou nada que decida).
 */
export function replyNeed(c: ChatListItem): { reply: ReplyNeed; replyWhy: ReplyWhy } {
  const p = normalize(c.preview);
  const one = c.unread === 1;
  const unsure = (single: ReplyWhy = 'sem_sinal'): { reply: ReplyNeed; replyWhy: ReplyWhy } => ({
    reply: 'incerto',
    replyWhy: (c.unread ?? 0) > 1 ? 'varias_nao_lidas' : c.unread === undefined ? 'sem_contagem' : single,
  });
  if (isReaction(c)) return unsure('reacao');
  if (isPromo(p) || isNotice(p) || isSystemEvent(c, p)) return one ? { reply: 'provavelmente_nao', replyWhy: 'aviso' } : unsure();
  if (p.includes('?')) return { reply: 'precisa', replyWhy: 'pergunta' };
  // Antes do pedido: "pode deixar" e "pode ser" são fechos, não pedidos.
  if (isClosing(c.preview)) return one ? { reply: 'provavelmente_nao', replyWhy: 'fecho' } : unsure();
  if (matchesAny(p, TRIAGE_WORDS.request)) return { reply: 'precisa', replyWhy: 'pedido' };
  return unsure();
}
