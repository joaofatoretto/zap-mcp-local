---
status: done
priority: P0
estimate: M
depends_on: [session-1.1, session-0.3]
assignee: claude
done_at: 2026-12-18T19:06:02-03:00
---
# Sessão 1.2 — Ler uma conversa

## Objetivo
As tools open_chat e read_messages abrem uma conversa e devolvem as mensagens (autor, hora, texto, mídia como marcador), inclusive histórico mais antigo por rolagem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Abrir conversa.** open_chat por nome ou id da lista, clicando como uma pessoa e esperando a conversa carregar.
- [x] **T2 — Extrair mensagens.** Autor, hora, texto, se é minha, respostas citadas e mídia como marcador.
- [x] **T3 — Histórico por rolagem.** read_messages(n, antes_de) rola para cima em ritmo humano até ter n mensagens.
- [x] **T4 — Marcar como não confiável.** Texto de mensagens volta delimitado e marcado como conteúdo não confiável.
- [x] **T5 — Testes.** Fixtures e teste manual no WhatsApp real.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->
- Conversas não lidas (decisão em @docs/arquitetura.md): open_chat/read_messages recusam conversa com emblema de não lidas (erro `CHAT_UNREAD`), a não ser com `allowUnread: true`, que o Claude só passa com autorização explícita do usuário. Depois de ler uma não lida sem responder, marcar como não lida de novo pelo menu da conversa.

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Feito** (subcoordenador da sessão, com um subagente que implementou e outro que revisou o código):
- **T1 — `open_chat`** (`packages/extension/src/openchat.ts`): acha a linha pelo nome (exato, depois sem acento/maiúscula; homônimas pelo `index`, senão `CHAT_AMBIGUOUS`), rola a lista em ritmo humano se a linha não estiver montada (busca de até 15 s, prazo total de 25 s para caber nos 30 s da bridge), confere as não lidas na busca e de novo logo antes do clique (`CHAT_UNREAD` sem clicar, a não ser com `allowUnread`), para um instante e clica no `cell-frame-container` com a sequência de eventos de ponteiro/mouse; espera o cabeçalho trazer o nome. Já aberta (nome exato, sem `index`): não clica (`opened: false`). `list_chats` ganhou `index` (posição na lista). Trava única para `list_chats`/`open_chat`/`read_messages` (`lock.ts`, `BUSY`).
- **T2 — extração** (`packages/extension/src/messages.ts`): `{id, fromMe, author, time, date, text, media, quoted, edited, forwarded, truncated, unsupported}`, só as chaves que valem; autor herdado dentro da sequência, data inferida sem cruzar separador nem linha não desenhada; mídia como marcador (tipo, duração, nome do arquivo, enquete, álbum); texto cortado em 4000 caracteres; "Ler mais" só marca `truncated`.
- **T3 — histórico** (`read_messages` com `limit` e `before`): sobe a rolagem em passos de 55–85% da tela com as pausas do `list_chats`, sem repetir (`data-id`), para em `limit`, `top`, `time` (18 s), `stalled` ou `hidden`, e devolve a rolagem para onde estava (contando do fim). **Nunca rola para baixo sem `allowUnread`**: fora do fim, lê dali para cima e devolve `notAtBottom` (o seletor da contagem do botão de rolar até o fim não foi confirmado).
- **T4 — não confiável**: no MCP, `list_chats`, `open_chat` e `read_messages` voltam com um aviso e o JSON entre `<conteudo_nao_confiavel origem="whatsapp">` e o fechamento, com `<` e `>` escapados no JSON (uma mensagem não fecha nem forja o delimitador). As notas do MCP ficam fora.
- **T5 — testes**: fixture nova `test/fixtures/conversation-2026-12.ts` (dados inventados) e testes `messages`, `messages-scroll`, `openchat`, mais protocolo, lógica, seletores e tools.
- Seletores novos: `rowClickTarget`, `dateDivider`, `olderHistoryButton`, `scrollDownUnread`. Docs: `arquitetura.md`, `dom-map.md`, README (en/pt-BR).

**Revisão:** a revisão de código achou 3 pontos importantes, todos corrigidos com teste: data e autor atravessando linhas não desenhadas; `open_chat` podendo passar dos 30 s (agora prazo único de 25 s); descida até o fim dependendo de um seletor não confirmado (agora nunca desce sem `allowUnread`). Também: `list_chats` delimitado como não confiável, atalho de "já aberta" só com nome exato e sem `index`, releitura antes do clique compara a posição.

**Evidência:**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 19, extension 295, bridge 26, mcp 29 testes, todos passando; typecheck sem erros.
- Teste manual no WhatsApp Web real, extensão reinstalada com `deploy:win`, **aba em segundo plano** (o usuário não estava): `open_chat` em 2 conversas já lidas, 6 cliques, 6 abertas, 0,5–0,8 s cada; `opened: false` na conversa já aberta pelo nome exato; `CHAT_NOT_FOUND` em 28 ms para um nome inexistente. `read_messages`: 5, 9 e 1 mensagens (todas com hora e data, direção conhecida em todas, ids sem repetição), `stop: hidden`. Com a aba escondida, a conversa recém-aberta tem a altura de uma tela e só 1 a 9 mensagens montadas: a rolagem do histórico não pôde ser testada.
- MCP de verdade (stdio, `dist/`): as tools `open_chat` e `read_messages` aparecem; saída de `read_messages` e `list_chats` com o delimitador, nenhum `<`/`>` cru dentro, JSON interno válido, nota fora.
- Privacidade: diff inteiro e arquivos novos comparados com os nomes, prévias e mensagens lidos no teste (179 trechos): nenhum aparece, fora palavras comuns que já estavam no repositório; sem token, sem caminho do Windows. Saídas só no scratchpad. Só contagens neste registro.

**Desvios do plano:**
- "Marcar como não lida de novo" depois de ler com `allowUnread` não foi feito (precisa mapear o menu da conversa e o usuário presente): o `open_chat` devolve `wasUnread: true`. Registrado em `arquitetura.md`.
- O teste de `CHAT_UNREAD` numa conversa não lida de verdade não foi rodado: o modo automático bloqueou a chamada. Coberto só por testes unitários.

### Pendências
- Marcar como não lida de novo pelo menu da conversa.
- Abrir conversas além de ~100 posições (pela caixa de pesquisa) e arquivadas.
- Paginação com `before` fica mais lenta a cada página (sobe de novo desde o fim).
- Separadores "HOJE"/"ONTEM" ainda não viram data.
- Com `index`, uma conversa já aberta é clicada de novo (inofensivo).
- `docs/CLAUDE.md` (Foco atual) ainda aponta para a sessão 1.1.

### Para o usuário
- Com a aba do WhatsApp visível: rodar `read_messages` com `limit` 60 numa conversa longa já lida e depois com `before`, para confirmar a rolagem do histórico (stop `limit` ou `top`, sem ids repetidos, rolagem devolvida ao fim).
- Autorizar (ou rodar) um teste de `open_chat` numa conversa não lida sem `allow_unread`, que deve devolver `CHAT_UNREAD` sem abrir.
- A conversa aberta no WhatsApp Web mudou durante o teste (a que estava aberta não estava entre as linhas montadas para reabrir).
- Reconecte o servidor `zap` (/mcp) para as tools novas aparecerem. A bridge continua no ar (não foi reiniciada; ela só repassa os métodos).

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): aceita, continua em review.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 19, extension 295, bridge 26, mcp 29 testes, todos passando; typecheck sem erros.
- Li `openchat.ts` (dupla conferência de não lidas antes do clique, prazo de 25 s, atalho de conversa já aberta só com nome exato), o esquema de `read_messages` em `messages.ts` (nunca rola para baixo sem `allowUnread`, devolve `notAtBottom`) e o delimitador `<conteudo_nao_confiavel>` em `packages/mcp/src/tools.ts` (escapa `<` e `>` no JSON, nota fora do bloco).
- As cinco tarefas conferem com o Objetivo.
- Teste ao vivo pela bridge, sem clicar: `read_messages` com `limit 5` na conversa já aberta devolveu 1 mensagem com id, fromMe, hora e data, `stop: hidden` (aba em segundo plano). Só contagens.
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows e o usuário; só aparecem dados inventados das fixtures.
- Fica para o usuário: o teste de histórico com a aba visível e o CHAT_UNREAD numa conversa não lida de verdade (listados acima).
