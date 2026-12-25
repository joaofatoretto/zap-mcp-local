import type { ChatListItem } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { TRIAGE_WORDS, isClosing, isPhoneName, noiseReasons, normalize, replyNeed } from '../src/triagehints';

// Dados inventados: nomes fictícios e números do tipo +55 11 90000-0001.
const chat = (preview: string, extra: Partial<ChatListItem> = {}): ChatListItem => ({ name: 'Ana Exemplo', time: '10:00', preview, unread: 1, ...extra });

describe('normalize e utilitários', () => {
  it('normalize tira acentos, põe em minúsculas e junta os espaços', () => {
    expect(normalize('  Promoção   ÚNICA ')).toBe('promocao unica');
  });

  it('isPhoneName: só número de telefone', () => {
    expect(isPhoneName('+55 11 90000-0001')).toBe(true);
    expect(isPhoneName('(11) 90000-0002')).toBe(true);
    expect(isPhoneName('Ana Exemplo')).toBe(false);
    expect(isPhoneName('123')).toBe(false);
    expect(isPhoneName('Turma 2026')).toBe(false);
  });

  it('as listas de palavras ficam num lugar só', () => {
    for (const k of ['promo', 'notice', 'systemEvent', 'businessName', 'salesContact', 'request', 'closing', 'filler'] as const) {
      expect(TRIAGE_WORDS[k].length, k).toBeGreaterThan(0);
    }
  });
});

describe('noiseReasons', () => {
  it('conversa comum: nenhum motivo', () => {
    expect(noiseReasons(chat('Oi, tudo certo para amanhã?'))).toEqual([]);
  });

  it('silenciada: sinal forte', () => {
    expect(noiseReasons(chat('Bom dia a todos', { muted: true }))).toEqual(['silenciada']);
  });

  it('a conta oficial WhatsApp', () => {
    expect(noiseReasons(chat('Novidades da semana', { name: 'WhatsApp' }))).toEqual(['conta_whatsapp']);
    expect(noiseReasons(chat('oi', { name: 'Grupo WhatsApp da Turma' }))).toEqual([]);
  });

  it('eventos do sistema (sem remetente), em pt-BR e en', () => {
    for (const p of [
      'Carlos Fictício mudou a imagem deste grupo', 'Beatriz Teste entrou usando o link de convite deste grupo', 'Diego Modelo saiu',
      'Ana adicionou Bruno', 'Você foi adicionado', 'As mensagens temporárias foram ativadas', 'Diego Modelo changed this group\'s icon',
      'Elisa Teste joined using this group\'s invite link', 'Fabio Modelo left',
    ]) {
      expect(noiseReasons(chat(p)), p).toContain('evento_sistema');
    }
  });

  it('evento do sistema não vale com remetente (é mensagem de alguém) nem com mídia', () => {
    expect(noiseReasons(chat('o professor saiu', { sender: 'Gabi Teste' }))).not.toContain('evento_sistema');
    expect(noiseReasons(chat('Foto', { media: true }))).toEqual([]);
    // Mensagem comum que só contém a palavra.
    expect(noiseReasons(chat('O resultado saiu e passei na prova, vamos comemorar no sábado com todo mundo do curso de inglês'))).not.toContain('evento_sistema');
  });

  it('promoção em pt-BR e en', () => {
    for (const p of [
      'Só hoje: 30% OFF em toda a loja', 'Use o cupom FICTICIO10', 'Promoção de Natal', 'Oferta imperdível', 'Ganhe cashback',
      'Black Friday chegou', 'Frete grátis acima de R$ 99', '50% de desconto', 'Masterclass gratuita amanhã', 'Huge sale this weekend',
      'Get a discount on your next order',
    ]) {
      expect(noiseReasons(chat(p)), p).toContain('promocao');
    }
    expect(noiseReasons(chat('A bateria está em 30%'))).not.toContain('promocao');
    expect(noiseReasons(chat('Vou promover o evento'))).not.toContain('promocao');
  });

  it('avisos automáticos de serviço', () => {
    for (const p of [
      'Seu boleto vence amanhã', 'A procuração está pronta', 'Lembrete: consulta amanhã às 9h', 'Por favor, não responda este WhatsApp',
      'Avalie sua consulta com a Dra. Fictícia', 'Seu código de verificação é 000000', 'Sua fatura fechou', 'Do not reply to this message',
    ]) {
      expect(noiseReasons(chat(p)), p).toContain('aviso_automatico');
    }
  });

  it('nome de empresa (palavra inteira)', () => {
    for (const name of ['Atendimento Exemplo', 'Laboratórios Fictícios', 'Restaurante Sabor Inventado', 'Clínica Modelo', 'Loja Teste Oficial']) {
      expect(noiseReasons(chat('Olá', { name })), name).toContain('nome_empresa');
    }
    // Só a palavra inteira: "Salomé" não é "sac", "Labirinto" não é "lab".
    expect(noiseReasons(chat('Olá', { name: 'Salomé Labirinto' }))).toEqual([]);
  });

  it('número não salvo com prévia de vendas; número não salvo sozinho não é ruído', () => {
    const name = '+55 11 90000-0001';
    expect(noiseReasons(chat('Olá! Meu nome é Fulano, sou consultor da Empresa Fictícia', { name }))).toContain('numero_vendas');
    expect(noiseReasons(chat('Temos uma proposta de parceria para você', { name }))).toContain('numero_vendas');
    expect(noiseReasons(chat('Oi, é o Bruno, salva meu número novo', { name }))).toEqual([]);
    // A mesma prévia com nome salvo: não é número de vendas.
    expect(noiseReasons(chat('Temos uma proposta para o churrasco'))).not.toContain('numero_vendas');
  });

  it('prévia que é só um link', () => {
    expect(noiseReasons(chat('https://exemplo.invalid/pagina-123'))).toEqual(['so_link']);
    expect(noiseReasons(chat('www.exemplo.invalid'))).toEqual(['so_link']);
    expect(noiseReasons(chat('olha isso https://exemplo.invalid/x'))).toEqual([]);
    // O link pode trazer palavra de promoção: os dois motivos.
    expect(noiseReasons(chat('https://exemplo.invalid/oferta-123'))).toEqual(['promocao', 'so_link']);
  });

  it('menção não tira do ruído nem conta como ruído', () => {
    expect(noiseReasons(chat('@todos Promoção imperdível', { mention: true, muted: true }))).toEqual(['silenciada', 'promocao']);
    expect(noiseReasons(chat('@todos reunião amanhã', { mention: true }))).toEqual([]);
  });

  it('vários motivos juntos, na ordem fixa', () => {
    expect(noiseReasons(chat('Cupom de 20% OFF', { name: 'Loja Fictícia', muted: true }))).toEqual(['silenciada', 'promocao', 'nome_empresa']);
  });
});

describe('isClosing', () => {
  it('fechos, com emojis, pontuação e enchimento', () => {
    for (const p of ['Obrigado!', 'muito obrigada mesmo 🙏', 'Valeu', 'ok', 'Okkk', 'tmj', 'Boa noite!', '👍', '👍🏽', '❤️', 'Pode deixar', 'beleza, valeu!', 'Thanks!']) {
      expect(isClosing(p), p).toBe(true);
    }
  });

  it('não é fecho quando sobra conteúdo', () => {
    for (const p of ['', 'Obrigado, me manda o arquivo', 'ok, amanhã às 10', 'Valeu, e a reunião?', 'Bom dia, preciso falar com você']) {
      expect(isClosing(p), p).toBe(false);
    }
  });
});

describe('replyNeed', () => {
  it('pergunta: precisa, mesmo com várias não lidas', () => {
    expect(replyNeed(chat('Você vem amanhã?'))).toEqual({ reply: 'precisa', replyWhy: 'pergunta' });
    expect(replyNeed(chat('E aí, topa?', { unread: 5 }))).toEqual({ reply: 'precisa', replyWhy: 'pergunta' });
  });

  it('pedido: precisa', () => {
    for (const p of ['Me manda o endereço', 'Pode confirmar o horário', 'Por favor, assina o documento', 'Quando puder me liga', 'Please send the file']) {
      expect(replyNeed(chat(p)), p).toEqual({ reply: 'precisa', replyWhy: 'pedido' });
    }
  });

  it('fecho com exatamente 1 não lida: provavelmente_nao', () => {
    expect(replyNeed(chat('Muito obrigado!'))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'fecho' });
    expect(replyNeed(chat('👍'))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'fecho' });
    expect(replyNeed(chat('Pode deixar'))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'fecho' });
  });

  it('fecho com várias não lidas: incerto (as anteriores podem ter perguntas)', () => {
    expect(replyNeed(chat('Muito obrigado!', { unread: 4 }))).toEqual({ reply: 'incerto', replyWhy: 'varias_nao_lidas' });
  });

  it('fecho marcado como não lido, sem contagem: incerto', () => {
    expect(replyNeed(chat('ok', { unread: undefined, markedUnread: true }))).toEqual({ reply: 'incerto', replyWhy: 'sem_contagem' });
  });

  it('promoção, aviso automático ou evento: provavelmente_nao com 1 não lida, mesmo com "?"; incerto com várias', () => {
    expect(replyNeed(chat('Quer 50% de desconto?'))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'aviso' });
    expect(replyNeed(chat('Seu boleto vence amanhã'))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'aviso' });
    expect(replyNeed(chat('Carlos Fictício mudou a imagem deste grupo'))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'aviso' });
    expect(replyNeed(chat('Cupom de 10%: use FICTICIO', { unread: 3 }))).toEqual({ reply: 'incerto', replyWhy: 'varias_nao_lidas' });
  });

  it('nada decide: incerto', () => {
    expect(replyNeed(chat('Cheguei agora em casa'))).toEqual({ reply: 'incerto', replyWhy: 'sem_sinal' });
    expect(replyNeed(chat('Foto', { media: true, unread: 2 }))).toEqual({ reply: 'incerto', replyWhy: 'varias_nao_lidas' });
    expect(replyNeed(chat('0:12', { media: true }))).toEqual({ reply: 'incerto', replyWhy: 'sem_sinal' });
  });

  it('menção não conta como sinal de resposta', () => {
    expect(replyNeed(chat('@Ana bom dia', { mention: true, unread: 1 }))).toEqual(replyNeed(chat('@Ana bom dia', { unread: 1 })));
    expect(replyNeed(chat('Obrigado @todos', { mention: true }))).toEqual({ reply: 'provavelmente_nao', replyWhy: 'fecho' });
  });
});

describe('reação (sessão 1.7)', () => {
  // As formas da prévia: conversa, grupo (o nome antes), a própria e o inglês. O texto entre aspas é a mensagem que recebeu a reação.
  const reaction = (quoted: string): string[] => [
    'Reagiu com 👍 a: "' + quoted + '"',
    'Carla Inventada reagiu com ❤️ a: "' + quoted + '"',
    '+55 11 90000-0001 reagiu com 👨👩👧 a: "' + quoted + '…',
    'Você reagiu com 👍🏽 a "' + quoted + '"',
    'Reacted 😂 to: "' + quoted + '"',
  ];

  it('não é julgada pelo texto que recebeu a reação: nem pergunta, pedido, fecho ou aviso', () => {
    for (const quoted of ['Você vem amanhã?', 'Me manda o endereço', 'Obrigado!', 'Quer 50% de desconto?', 'Seu boleto vence amanhã']) {
      for (const p of reaction(quoted)) {
        expect(replyNeed(chat(p)), p).toEqual({ reply: 'incerto', replyWhy: 'reacao' });
      }
    }
  });

  it('com várias não lidas ou sem contagem, o motivo é o de sempre', () => {
    for (const p of reaction('Obrigado!')) {
      expect(replyNeed(chat(p, { unread: 3 })), p).toEqual({ reply: 'incerto', replyWhy: 'varias_nao_lidas' });
      expect(replyNeed(chat(p, { unread: undefined, markedUnread: true })), p).toEqual({ reply: 'incerto', replyWhy: 'sem_contagem' });
    }
  });

  it('o texto que recebeu a reação não faz a conversa parecer ruído', () => {
    const name = '+55 11 90000-0001';
    for (const quoted of [
      'Cupom de 20% OFF', 'Lembrete: consulta amanhã', 'Ana adicionou Bruno', 'Temos uma proposta de parceria', 'https://exemplo.invalid/oferta',
    ]) {
      for (const p of reaction(quoted)) expect(noiseReasons(chat(p, { name })), p).toEqual([]);
    }
  });

  it('o que não vem da prévia continua valendo: silenciada, conta do WhatsApp e nome de empresa', () => {
    const p = 'Reagiu com 👍 a: "Cupom de 20% OFF"';
    expect(noiseReasons(chat(p, { muted: true, name: 'Loja Fictícia' }))).toEqual(['silenciada', 'nome_empresa']);
    expect(noiseReasons(chat(p, { name: 'WhatsApp' }))).toEqual(['conta_whatsapp']);
  });

  it('no grupo, com o remetente à parte, vale quando é ele quem reagiu', () => {
    const p = 'Carla Inventada reagiu com 👍 a: "Você vem?"';
    expect(replyNeed(chat(p, { sender: 'Carla Inventada' }))).toEqual({ reply: 'incerto', replyWhy: 'reacao' });
    expect(replyNeed(chat('Reagiu com 👍 a: "Você vem?"', { sender: 'Carla Inventada' }))).toEqual({ reply: 'incerto', replyWhy: 'reacao' });
  });

  it('uma mensagem comum que fala de reagir continua julgada pelo que diz', () => {
    for (const p of [
      'Você viu que ele reagiu?',
      'Ele reagiu mal a "proposta", você soube?',
      'O grupo reagiu com surpresa a "novidade", e você?',
      'Ela reagiu com 2 a "zero", acredita?',
      'Reagiu com 👍 à minha foto?',
      'Alguém reagiu com 👍 na "lista"?',
      'Bom, o pessoal da firma que você conhece reagiu com 👍 a tudo, e você?',
    ]) {
      expect(replyNeed(chat(p)), p).toEqual({ reply: 'precisa', replyWhy: 'pergunta' });
    }
    // Com a forma de uma reação de grupo, mas mandada por outra pessoa: é a mensagem dela.
    const said = chat('Ele reagiu com 😂 a "piada", viu?', { sender: 'Gabi Teste' });
    expect(replyNeed(said)).toEqual({ reply: 'precisa', replyWhy: 'pergunta' });
    expect(noiseReasons(chat('Ele reagiu com 😂 a "promoção"', { sender: 'Gabi Teste' }))).toEqual(['promocao']);
  });
});
