import { foldChatName } from '@zap/shared';
import { describe, expect, it } from 'vitest';
import { foldName } from '../src/openchat';

// Sessão 4.2: o fluxo da conversa nova (shared) compara o nome pedido com as não lidas do list_chats com foldChatName; tem que ser
// a mesma comparação do foldName da extensão (openchat.ts, sobre o cleanText de chatlist.ts). Dados inventados.
describe('foldChatName (shared) e foldName (extensão) dobram igual', () => {
  it('acentos, maiúsculas, espaços, NBSP, invisíveis e formas compostas ou decompostas', () => {
    const cases = [
      'Ana Exemplo', 'ÁNA EXÊMPLO', 'ana exemplo', '  Ana   Exemplo  ', 'Ana\u{a0}Exemplo', 'Ana\u{a0}\u{a0} Exemplo', 'Ana\tExemplo\n',
      'João Ção', 'Joa\u{303}o Ca\u{327}a\u{303}o', '\u{202a}Bruno Teste\u{202c}', 'Bruno\u{200b}Teste', 'Bruno\u{200d}Teste', 'Ünïcödé',
      'Ñandú', 'Grupo 🌸 Inventado', 'İstanbul Fictícia', 'ǅemal', '', ' ', 'Ａｎａ', 'Ana\u{3000}Exemplo', 'ﬁlipa',
    ];
    for (const s of cases) expect(foldChatName(s), JSON.stringify(s)).toBe(foldName(s));
  });
});
