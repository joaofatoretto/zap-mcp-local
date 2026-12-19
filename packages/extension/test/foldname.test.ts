import { chatNameKey, foldChatName, sameChatName } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { cleanText } from '../src/chatlist';
import { foldName } from '../src/openchat';

// Sessão 4.2: o fluxo da conversa nova (shared) compara o nome pedido com as não lidas do list_chats com foldChatName; tem que ser
// a mesma comparação do foldName da extensão (openchat.ts, sobre o cleanText de chatlist.ts). Dados inventados.
const CASES = [
  'Ana Exemplo', 'ÁNA EXÊMPLO', 'ana exemplo', '  Ana   Exemplo  ', 'Ana\u{a0}Exemplo', 'Ana\u{a0}\u{a0} Exemplo', 'Ana\tExemplo\n',
  'João Ção', 'Joa\u{303}o Ca\u{327}a\u{303}o', '\u{202a}Bruno Teste\u{202c}', 'Bruno\u{200b}Teste', 'Bruno\u{200d}Teste', 'Ünïcödé',
  'Ñandú', 'Grupo 🌸 Inventado', 'İstanbul Fictícia', 'ǅemal', '', ' ', 'Ａｎａ', 'Ana\u{3000}Exemplo', 'ﬁlipa',
  // Sessão 4.5: emojis com e sem os seletores de variação.
  'Ana Exemplo \u{2764}\u{fe0f}', 'Ana Exemplo \u{2764}', 'Ana Exemplo \u{2764}\u{fe0e}', '\u{2764}\u{fe0f}', ' \u{fe0f} ', 'Ana \u{fe0f} Exemplo',
  'Ana \u{2764}\u{fe0f}\u{200d}\u{1f525}', 'Bruno \u{263a}\u{fe0f} Teste',
];

describe('foldChatName (shared) e foldName (extensão) dobram igual', () => {
  it('acentos, maiúsculas, espaços, NBSP, invisíveis, formas compostas ou decompostas e seletores de variação', () => {
    for (const s of CASES) expect(foldChatName(s), JSON.stringify(s)).toBe(foldName(s));
  });
});

// Sessão 4.5: a chatNameKey (shared) é o cleanText da extensão sem os seletores de variação U+FE0E e U+FE0F, e só isso.
describe('chatNameKey e sameChatName', () => {
  it('é o cleanText sem o FE0E/FE0F', () => {
    for (const s of CASES) expect(chatNameKey(s), JSON.stringify(s)).toBe(cleanText(s.replace(/[\u{fe0e}\u{fe0f}]/gu, '')));
  });

  it('só o FE0E/FE0F (e o que o cleanText já tirava) deixa de importar; maiúsculas, acentos, outro emoji e outras letras continuam', () => {
    expect(sameChatName('Ana Exemplo \u{2764}\u{fe0f}', 'Ana Exemplo \u{2764}')).toBe(true);
    expect(sameChatName('Ana Exemplo \u{2764}\u{fe0e}', 'Ana Exemplo \u{2764}\u{fe0f}')).toBe(true);
    expect(sameChatName('\u{202a}Ana  Exemplo \u{2764}\u{fe0f}\u{202c}', 'Ana Exemplo \u{2764}')).toBe(true);
    for (const other of ['Ana Exemplo', 'Ana Exemplo \u{1f499}', 'ana exemplo \u{2764}', 'Âna Exemplo \u{2764}', 'Ana Exemplos \u{2764}', 'Ana Exemplo\u{2764}']) {
      expect(sameChatName('Ana Exemplo \u{2764}\u{fe0f}', other), JSON.stringify(other)).toBe(false);
    }
  });
});
