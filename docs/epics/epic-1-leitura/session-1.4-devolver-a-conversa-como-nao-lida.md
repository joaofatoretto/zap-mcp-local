---
status: done
priority: P0
estimate: M
depends_on: [session-1.2]
order: 1
done_at: 2026-12-19T02:15:56-03:00
---
# Sessão 1.4 — Devolver a conversa como não lida

## Objetivo
Depois de ler uma conversa não lida com autorização (allow_unread), a extensão marca a conversa como não lida de novo pelo menu dela, como uma pessoa faria, de forma automática por padrão; há também uma tool mark_unread para fazer isso a qualquer momento. O usuário nunca perde o sinal de não lida por causa de uma leitura do Claude.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear o menu da conversa.** Sonda do DOM (dom_probe, só estrutura) do menu de contexto da linha da lista e do menu do cabeçalho da conversa aberta; achar o item Marcar como não lida e mapear em selectors.ts e dom-map.md.
- [x] **T2 — Ação de marcar como não lida.** Na extensão: abrir o menu da linha certa (nome + index), clicar em Marcar como não lida em ritmo humano e conferir que a linha voltou a mostrar o emblema de não lida; nunca clicar em outro item do menu.
- [x] **T3 — Tool mark_unread.** Método na bridge e tool no MCP (chat, index), com erros claros quando a conversa não é achada ou o menu não tem o item.
- [x] **T4 — Devolver como não lida depois da leitura.** open_chat e read_messages com allow_unread marcam a conversa como não lida de novo ao terminar (wasUnread), por padrão; o Claude só deixa como lida se o usuário pedir (keep_read: true). Se a remarcação falhar, a resposta avisa em destaque.
- [x] **T5 — Testes e teste real com o usuário.** Fixtures do menu e testes da ordem dos cliques; teste manual numa conversa não lida escolhida e autorizada pelo usuário, com ele presente.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Feito** (subcoordenador da sessão, na execução autônoma, sem o usuário presente; T1 e as sondas ao vivo feitas por mim, T2–T4 e os testes por um subagente, revisados por outro subagente e por mim):
- **T1 — Menu da conversa mapeado.** Método novo só da bridge `menu_probe` (`packages/extension/src/chatmenu.ts`): abre o menu de uma linha **lida** da lista (ou o "Mais opções" do cabeçalho), devolve a estrutura mascarada do que apareceu e os rótulos fixos de item (`MENU_ITEM_LABELS`) e fecha com Escape, nunca clicando num item. Achados: ao passar o ponteiro na linha aparece `button[data-testid=context-btn]`; o clique nele (ou o botão direito na linha) abre um `div[role=menu]` fora da lista, com um `button[role=menuitem]` por item e `aria-label` igual ao texto; 9 itens na linha, 1 deles "Marcar como não lida". O menu do cabeçalho tem 11 itens e **não** tem esse item, então a marcação é sempre pelo menu da linha. Seletores em `CHAT_MENU_SELECTORS` (`rowMenuButton`, `menu`, `menuItem`, `headerMenuButton`) e rótulos em `MARK_UNREAD_LABELS`/`MARK_READ_LABELS`; seção nova em `docs/dom-map.md`.
- **T2 — Ação de marcar** (`markUnread` em `chatmenu.ts`): acha a linha com a mesma busca do `open_chat` (extraída para `findChatRow` em `openchat.ts`, comportamento do `open_chat` igual), já não lida devolve `alreadyUnread` sem abrir menu, passa o ponteiro, clica na seta (sem ela, botão direito), espera um menu **novo**, clica só no item achado por `MARK_UNREAD_LABELS` depois de conferir de novo menu, linha e item, e confere o emblema na linha (até 3 s). Escape só dentro de um menu nosso e nunca depois do clique no item; a linha nunca é clicada; no fim, o ponteiro sai da linha e a rolagem volta. Prazo de 25 s.
- **T3 — `mark_unread`**: método na bridge e tool no MCP (`chat`, `index`), erros novos `MENU_ITEM_NOT_FOUND` e `MARK_UNREAD_FAILED` com dicas.
- **T4 — Devolver depois da leitura** (MCP, `packages/mcp/src/tools.ts`): `open_chat` e `read_messages` com `allow_unread` chamam o `mark_unread` quando a conversa estava não lida (`wasUnread`, ou `unreadBelow` com `allow_unread`), por padrão; `keep_read: true` (só quando o usuário pedir) deixa como lida. Falha: aviso em destaque na primeira linha da resposta, fora do delimitador. O processo do MCP guarda as conversas que remarcou e remarca de novo depois de qualquer `read_messages` nelas (ler a conversa aberta pode limpar a marca).
- Docs: `arquitetura.md` (métodos, tool, `keep_read`, regras), `dom-map.md`, README (en e pt-BR).

**Decisões:** marcação só pelo menu da linha (o do cabeçalho não tem o item); seta do menu como caminho principal e botão direito como alternativa (os dois conferidos ao vivo); nenhum Escape depois do clique no item (achado da revisão: um menu sumindo poderia deixar a tecla fechar a conversa aberta); remarcação no MCP, não na extensão.

**Revisão:** um subagente revisou o diff: nenhum bloqueio; 3 pontos importantes (Escape depois do clique, remarcação cedo demais no fluxo `open_chat` → `read_messages`, botão direito não conferido ao vivo) e ajustes menores, todos tratados (o botão direito foi conferido com a sonda).

**Evidência (só contagens):**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 29, bridge 26, extension 413, mcp 82 testes, todos passando; typecheck sem erros. Extensão reinstalada com `deploy:win`; bridge não reiniciada.
- WhatsApp real, aba visível, 22 ações registradas no scratchpad com o título do cabeçalho (só hash) e as não lidas do topo da lista antes e depois: sondas do menu na linha 4 vezes (seta 3, botão direito 1; o menu fechou com Escape nas 4, cabeçalho igual), no cabeçalho 1 vez (fechou, cabeçalho igual), passar o ponteiro 3 vezes; `mark_unread` com nome inventado 2 vezes (`CHAT_NOT_FOUND`, nada clicado), numa linha já não lida 2 vezes (`alreadyUnread`, nenhum menu aberto, ~0,4–1,5 s), na conversa consigo mesmo 1 vez (`CHAT_NOT_FOUND`: ela não está entre as ~75–120 linhas que a lista percorre no prazo). MCP de verdade (stdio, `dist/`) 2 vezes: a tool `mark_unread` aparece, `keep_read` está em `open_chat` e `read_messages`, erro claro para nome inventado. As não lidas do topo da lista (11 conversas, 49 mensagens) não mudaram do começo ao fim. A conversa aberta mudou uma vez, pelo `open_self_chat` (explicado).
- **Não testado ao vivo:** o clique em "Marcar como não lida" e a remarcação depois de uma leitura. Pela regra desta execução só valia na conversa consigo mesmo, e ela está fora do alcance da busca da lista (mesmo limite do `open_chat`).
- Privacidade: diff inteiro e arquivos novos comparados com 228 nomes e prévias e 648 palavras lidos no teste: nenhum nome ou prévia; 3 palavras comuns do português; números só constantes do código e datas; sem token nem caminho do Windows. Saídas só no scratchpad.

**Desvio:** a T5 fica aberta (teste real com o usuário presente).

### Pendências
- T5: teste real numa conversa não lida autorizada pelo usuário (roteiro abaixo).
- `draft_reply` com `allow_unread` ainda não devolve a conversa como não lida.
- Conversas além de ~100 posições (e a consigo mesmo) não são achadas pelo `mark_unread`, como no `open_chat`.
- Ainda não se sabe se o WhatsApp mantém a marca numa conversa que continua aberta na tela (o mapa do MCP remarca depois de cada leitura, mas some quando o MCP reinicia).
- Homônimas sem `index` no `read_messages` sem `chat`: a remarcação usa a primeira linha com o nome.
- Pior caso da tool `read_messages` com remarcação: três RPCs de até 30 s cada.
- `docs/CLAUDE.md` (Foco atual) não cita a sessão 1.4.

### Para o usuário
- Com a aba do WhatsApp **visível**, escolha uma conversa não lida perto do topo da lista e autorize: "pode ler a conversa X". O Claude chama `read_messages` com `chat` e `allow_unread: true`. Confira: a resposta traz `remarkedUnread: true`; na lista, a conversa volta com o emblema de não lida; nada foi arquivado, silenciado, fixado nem apagado; a conversa aberta é ela.
- Logo depois, peça ao Claude para ler a conversa aberta de novo (`read_messages` sem `chat`): a marca deve continuar (ou voltar, com `remarkedUnread: true`).
- Peça "leia X e pode deixar como lida" numa outra conversa não lida: com `keep_read: true`, ela fica lida e a resposta diz isso.
- Peça `mark_unread` numa conversa já lida da sua escolha: o emblema aparece sem a conversa abrir; desmarque à mão se quiser.
- O mesmo primeiro passo com a aba em segundo plano.
- A conversa aberta no WhatsApp Web passou a ser a consigo mesmo (antes era um grupo silenciado, que fica longe demais na lista para reabrir). Reconecte o servidor `zap` (/mcp) para a tool `mark_unread` e o `keep_read` aparecerem. Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T1–T4 aceitas; sessão em review com a T5 (teste real com o usuário) aberta.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 29, bridge 26, extension 413, mcp 82 testes, todos passando; typecheck sem erros.
- Li `chatmenu.ts` e o diff de `tools.ts` no MCP: o único item de menu clicado é o de `MARK_UNREAD_LABELS`, depois de conferir de novo o menu, a linha e o item; a linha nunca é clicada; Escape só num menu nosso e nunca depois do clique no item; conversa já não lida não abre menu. No MCP, a remarcação só roda quando a conversa estava não lida (ou já foi remarcada por este processo), `keep_read` deixa como lida e a falha vai em destaque no topo, fora do delimitador.
- **O clique real em "Marcar como não lida" não foi exercitado.** Propus um teste controlado numa conversa lida do topo da lista, desfeito logo depois, mas a execução autônoma não permitiu mudar o estado do WhatsApp do usuário sem ele. Então a confirmação do emblema depois do clique (parte da T2) só está coberta pelos testes com fixture; o primeiro clique real fica para a T5.
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows, o usuário e tokens; só constantes numéricas do código e datas.

### 2026-12-18 — Claude

**Teste real do mark_unread (pedido explícito do usuário, pelo coordenador; subcoordenador da sessão):**
- Método novo só da bridge `mark_read` (`packages/extension/src/markread.ts`, não é tool do MCP) para desfazer o teste sem abrir a conversa: mesmo menu e mesmo cuidado do `mark_unread` (ponteiro, seta ou botão direito, clica só no item "Marcar como lida", confere a linha lida, nenhum Escape depois do clique); só age numa linha marcada sem contagem (com contagem: `CHAT_UNREAD`, nada clicado). Testes em `test/markread.test.ts` (6). Documentado em `arquitetura.md` e `dom-map.md`.
- Extensão reinstalada com `deploy:win` (o build incluiu o trabalho em andamento da sessão 2.4, que passava em typecheck e testes naquele momento).
- WhatsApp real, aba visível, 1 conversa 1 a 1 já lida entre as 5 primeiras linhas da lista (não era a aberta; era fixada, não silenciada):
  - `mark_unread` (nome + index): `markedUnread: true`; a linha passou a mostrar a marca **sem contagem** (o `readChatRow` lê `markedUnread: true`, sem `unread`).
  - `mark_read` logo depois: `read: true`; a linha voltou exatamente ao estado de antes.
  - Título da conversa aberta (hash) igual antes, no meio e depois; as outras 7 linhas do topo iguais (contagens e marcas) nas três leituras. Nenhum BUSY.
- Ainda **não** testado ao vivo: a remarcação automática da T4 depois de uma leitura (abriria a conversa; fica para depois). Por isso a T5 continua aberta.
- `pnpm -r build` passa; `pnpm -r typecheck` e `pnpm -r test` agora falham só em `draft.ts` e nos testes do `type_draft` (`protocol.test.ts`, `logic.test.ts`), arquivos que a sessão 2.4 está mudando agora; os testes desta sessão (`markread`, `chatmenu`) passam (extensão: 419 de 419 no momento do deploy).

### Para o usuário
- Falta o teste real da remarcação depois de uma leitura autorizada (`read_messages` com `chat` e `allow_unread`), que muda a conversa aberta.

### 2026-12-18 — Claude

**Teste real da remarcação automática (T4), pedido explícito do usuário, pelo coordenador; a sessão 2.4 ficou em pausa):**
- Primeira tentativa parada antes de qualquer ação: a conversa do teste anterior (1 a 1, fixada) tinha agora contagem real de 2 não lidas (mensagem de verdade chegou); nada foi clicado nem lido.
- No lugar da conversa não lida real escolhida pelo usuário, uma conversa 1 a 1 já lida entre as 5 primeiras linhas (sem contagem, sem marca, não era a aberta), marcada como não lida por nós antes (pedido do usuário). Antes: nenhum BUSY, conversa aberta = a consigo mesmo, caixa de texto vazia. MCP de verdade (stdio) do `dist/` recém-compilado, um processo só. Conferido sem contagem real antes de cada leitura. Só contagens:
  1. `mark_unread` (bridge): linha com a marca, sem contagem.
  2. `read_messages` com `chat`, `index`, `allow_unread`, `limit` 3: 3 mensagens, `wasUnread`, `opened`, `remarkedUnread: true`, nota fora do delimitador, sem aviso. **Mas 1,5 s depois a linha estava sem a marca**: o WhatsApp tira a marca da conversa que acabou de abrir (o `mark_unread` viu o emblema e devolveu sucesso; logo depois ele sumiu).
  3. `read_messages` sem `chat` no mesmo processo: `remarkedUnread: true` (pelo mapa do MCP), e desta vez a marca ficou (conferida 1,5 s depois).
  4. `read_messages` com `chat` e `keep_read: true`: nota de "ficou como lida" fora do delimitador, sem remarcar; mas a linha **continuou marcada** (clicar na linha da conversa já aberta não a deixa lida), ou seja, a nota não bate com a tela nesse caso.
  5. Restauração: `mark_read` deixou a linha lida, sem contagem; `open_self_chat` reabriu a conversa consigo mesmo (hash igual ao do começo). As outras 7 linhas do topo iguais em todas as leituras.
- **Defeito achado (T4):** a remarcação logo depois de abrir não é confiável; o MCP diz `remarkedUnread: true` e a marca some em seguida. Correção sugerida: depois de remarcar, esperar uns segundos e conferir de novo, remarcando se sumiu (no passo 3, mais tarde, ela ficou); e no `keep_read` só dizer "ficou como lida" se a linha estiver lida. A T5 continua aberta até isso ser corrigido e testado de novo.
- Código não mudou nesta etapa (só o build do `dist/`). Nada foi commitado.

### 2026-12-18 — Claude

**Correção da T4 e novo teste real (pedido do usuário, pelo coordenador; a sessão 2.4 em pausa):**
- **Medição no WhatsApp real** (conversa 1 a 1 já lida da linha 4, marcada por nós): `mark_unread` logo depois do `open_chat` com `allowUnread` falhou sem clicar ("o menu fechou antes do clique": a tela ainda se redesenhava) e a linha ficou lida por 15 s; remarcada 3,9 s, 4,5 s e 8,1 s depois de abrir, a marca ficou nas 3 tentativas, conferida por cerca de 10 s cada. No teste anterior a marca sumiu 1,5 s depois de remarcar, com a leitura descendo até o fim no meio.
- **Correção** (`packages/mcp/src/tools.ts`): depois de remarcar, o MCP espera 3 s e chama o `mark_unread` de novo como conferência (`alreadyUnread` confirma sem clicar; se a marca sumiu, essa chamada remarca e a conferência se repete, até 2 remarcações a mais); só diz `remarkedUnread: true` com a marca confirmada, senão o aviso no topo. `keep_read`: o MCP confere a linha com o `mark_read` da bridge (também numa conversa que ele remarcou antes, mesmo sem `wasUnread`, com o index guardado) e só diz que ficou lida se estiver lida; ainda marcada por uma remarcação nossa, tira a marca pelo menu e diz isso; com contagem, aviso no topo; falha, aviso no topo; campo `keptRead`. Testes do MCP: 100 de 100 (subagente atualizou os 9 que mudaram e acrescentou os caminhos novos); extensão (`markread`, `chatmenu`): 44 de 44; `tsc` do MCP limpo; `pnpm -r build` passa. Doc em `arquitetura.md`.
- **Teste real de novo** (aba visível, MCP de verdade por stdio do `dist/` recém-compilado, um processo; sem contagem real antes de cada passo):
  1. `mark_unread` (bridge): marca, sem contagem.
  2. `read_messages` com `chat`, `index`, `allow_unread`, `limit` 3: 3 mensagens, `wasUnread`, `remarkedUnread: true`, nota fora do delimitador, sem aviso; a linha **continuava marcada** 1,5 s e 6,5 s depois.
  3. `read_messages` sem `chat`: `remarkedUnread: true`; marcada 1,5 s e 6,5 s depois.
  4. `read_messages` com `chat` e `keep_read: true`: `keptRead: true`, nota de que a marca anterior foi tirada pelo menu; a linha **lida** 1,5 s e 6,5 s depois.
  5. Restauração: linha já lida, sem contagem; `open_self_chat` reabriu a conversa consigo mesmo (hash igual ao do começo). As outras 7 linhas do topo iguais em todas as leituras; nenhum BUSY.
- **T5 fechada:** fixtures e testes da ordem dos cliques já feitos; o teste real foi feito com o usuário pedindo pelo coordenador, numa conversa já lida que nós marcamos como não lida (em vez de uma conversa não lida de verdade escolhida por ele; a primeira candidata tinha recebido mensagens e foi deixada de lado sem nenhuma ação).
- Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador, depois dos testes ao vivo pedidos pelo usuário: T5 aceita; sessão em review.**

- O usuário pediu os testes ao vivo durante a execução. O primeiro (marcar uma conversa lida do topo como não lida e desfazer pelo menu, sem abri-la) passou: marca sem contagem, `mark_read` devolveu a linha igual, conversa aberta e outras linhas do topo iguais.
- O teste da remarcação automática achou um defeito real: logo depois da leitura, o WhatsApp tirou a marca 1,5 s depois de o MCP dizer `remarkedUnread: true`; e o `keep_read` dizia "ficou lida" com a linha ainda marcada. Corrigido em `packages/mcp/src/tools.ts` (remarca, espera 3 s, confere com um `mark_unread` que não clica se já estiver marcada, até 2 remarcações a mais; `keep_read` confere a linha com o `mark_read` e só diz que ficou lida quando está) e repetido ao vivo: a marca ficou e o `keep_read` disse a verdade. A conversa usada foi uma lida que nós mesmos marcamos, a pedido do usuário, em vez de uma não lida de verdade; a primeira escolhida recebeu 2 mensagens reais no meio e o teste parou nela sem ler nada.
- Li `markread.ts` (só clica em "Marcar como lida", recusa linha com contagem, nenhum Escape depois do clique) e o código da remarcação conferida. Reexecutei `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 33, bridge 26, extension 492, mcp 100 testes, todos passando.
- Pior caso da remarcação: até quatro chamadas ao `mark_unread` (30 s cada no limite) mais as esperas de 3 s; fica como ponto de atenção.
- Commit junto com a sessão 2.4 (as duas mexeram nas mesmas linhas ao mesmo tempo).

### 2026-12-19 — Claude

**Teste ao vivo com a aba em segundo plano (pedido do usuário, pelo coordenador; subagente de testes; nenhum código mudou). Achado um defeito.** Aba escondida desde 04:15:47Z. Conversa 1 a 1 já lida da linha 7 do topo (não era a aberta), conferida sem contagem nem marca antes. Só contagens.

- `mark_unread`: `markedUnread: true`, `tabHidden`, 3,5 s; a lista mostrou a marca sem contagem; conversa aberta e outras linhas iguais.
- **`mark_read` para desfazer: falhou 2 vezes** (04:24:18Z e 04:24:58Z): `MARK_UNREAD_FAILED` "Cliquei em 'Marcar como lida', mas a linha não ficou lida em 3.0 s" (6,8 s e 7,2 s). A lista continuou mostrando a marca por uns 30 s; sonda do body: nenhum menu aberto. Parei o teste.
- Com a aba trazida para a frente pelo usuário (04:25:37Z), 5 s depois a linha estava **lida**, sem nenhuma ação nossa a mais. Ou um dos cliques funcionou e a lista da aba escondida não se redesenhou a tempo da conferência, ou algo mais tirou a marca; não dá para saber qual clique valeu. Detalhe: a segunda chamada achou o item "Marcar como lida" no menu, então naquele momento o WhatsApp ainda via a conversa como marcada (ou montou o menu com o estado velho).
- **Defeito:** a conferência do `mark_read` (e, pelo mesmo motivo, possivelmente a do `mark_unread` e a remarcação conferida do MCP) não é confiável com a aba escondida: pode dizer que falhou quando a marca muda depois, e repetir o clique num estado que já mudou. Sugestão para a correção (não feita): com a aba escondida, esperar mais (ou conferir de novo depois) antes de dizer que falhou, e não repetir a ação sem reler a linha. **Também:** o `mark_read` usa o código `MARK_UNREAD_FAILED` nas próprias falhas; deveria ter um código próprio (por exemplo `MARK_READ_FAILED`).
- Estado final: linha lida de novo, 15 primeiras linhas iguais às do começo do teste; conversa aberta reaberta (a consigo mesmo).

### 2026-12-19 — Claude

**Limitação observada pelo usuário (2026-12-19):** o "Marcar como não lida" do WhatsApp sempre devolve só a bolinha verde, sem o número de não lidas. Então, quando o Claude lê uma conversa não lida e a devolve como não lida, o usuário mantém o sinal de que há algo ali, mas perde a contagem; o Zap não tem como recriá-la. O código já distingue a marca manual (bolinha sem número, `markedUnread`) de mensagens novas de verdade (com número, que nunca são tocadas). Vale dizer isso na resposta da remarcação e no README numa próxima sessão. Pendência do teste com a aba escondida (registro acima): a conferência do `mark_read` falha com a aba escondida (a lista não é redesenhada) e ele reaproveita o código `MARK_UNREAD_FAILED`.

### 2026-12-19 — Claude

**Conferência com a aba escondida ou a janela sem foco; código próprio do mark_read (pedido do coordenador, depois do achado do teste com a aba escondida; nada commitado).**

- **Extensão** (`chatmenu.ts`, `markread.ts`): depois do clique único no item certo, se a linha não mostrou o estado esperado no tempo da conferência e a aba está em segundo plano (no clique ou no fim), o `markUnread` e o `markRead` devolvem sucesso **não confirmado** (`confirmed: false`, `tabHidden: true` e uma `note` em pt-BR: cliquei, o WhatsApp só atualiza a lista com a aba na frente, não cliquei de novo). Nunca há um segundo clique. Com a aba visível (e a janela em foco), a falha continua. Antes do clique nada mudou.
- **Menu como fonte da verdade:** o `mark_unread` já devolvia `alreadyUnread` sem clicar quando o menu oferece "Marcar como lida"; o `mark_read` agora faz o mesmo ao contrário: menu só com "Marcar como não lida" é `alreadyRead` (Escape, nenhum item clicado), mesmo com a lista velha mostrando a marca; sem nenhum dos dois itens, `MENU_ITEM_NOT_FOUND`. Testes de duas chamadas seguidas (a primeira não confirmada, a segunda vê o menu e não clica) para os dois métodos.
- **`MARK_READ_FAILED`:** código próprio do `mark_read` (shared, extensão, dica no MCP, caminho do `keep_read`); o `markread.ts` não usa mais `MARK_UNREAD_FAILED` (teste lê o código-fonte).
- **MCP** (`tools.ts`, `server.ts`): a remarcação conferida para na hora quando uma resposta não confirma nada (`confirmed: false`, ou `alreadyUnread` com `tabHidden`, porque a lista em segundo plano pode estar velha): sem esperar, sem conferir de novo, sem remarcar; `remarkedUnread: "unconfirmed"` e uma nota fora do delimitador (não é ATENÇÃO) para o usuário conferir a lista com a aba visível; a conversa entra no mapa de remarcadas. `keep_read` igual: `keptRead: "unconfirmed"` com nota. A tool `mark_unread` com `confirmed: false` tem nota própria (não repetir; uma nova chamada não desfaz a marca). As notas da remarcação e do `mark_unread` que clicou dizem que o "Marcar como não lida" do WhatsApp só mostra a bolinha verde, sem o número de não lidas (o usuário mantém o sinal, perde a contagem). README (en e pt-BR) e `arquitetura.md` atualizados. Log de auditoria da bridge passa a guardar `confirmed` e `windowUnfocused` (vale no próximo reinício da bridge; ela não foi reiniciada).

**Teste ao vivo** (aba visível, WhatsApp sozinho numa janela própria; extensão reinstalada com `deploy:win`; bridge não reiniciada). Alvo: conversa 1 a 1 já lida e fixada, linha 1 do topo, sem contagem nem marca, não era a aberta. Só contagens:
1. `mark_unread`: `markedUnread: true`, confirmado (sem `confirmed`), 1,7 s, com a janela **sem foco** (o usuário estava no terminal); a lista mostrou a marca sem contagem; as outras 14 linhas do topo e a conversa aberta iguais.
2. `mark_read`: 2 tentativas (4,3 s e 4,9 s), as duas `MARK_READ_FAILED` ("cliquei, a linha não ficou lida em 3,0 s"); o menu oferecia "Marcar como lida" nas duas. A linha continuou marcada 1,5 s, 5 s e ~1 min depois. Parei de clicar e avisei o coordenador.
3. O usuário clicou numa área neutra da janela do WhatsApp: a marca sumiu na hora (a lista a mostrou lida entre 04:45:27Z e 04:45:37Z), sem nenhuma chamada nossa.
4. Estado final: linha lida, sem contagem, ainda fixada e não silenciada; as outras 14 linhas do topo (contagens, marcas, fixadas, silenciadas) iguais às do começo; conversa aberta igual (hash); nenhuma contagem apareceu em momento algum.

**Achado:** o WhatsApp Web só aplica "Marcar como lida" quando a janela dele tem o foco (`document.hasFocus()`); o "Marcar como não lida" não precisa de foco (funcionou com a janela sem foco). Explica também o teste com a aba escondida (a linha ficou lida ~5 s depois de a aba vir para a frente). **Extensão do código pelo achado:** o `markRead` lê o foco (`MarkUnreadPage.hasFocus`, `doc.hasFocus()`, só DOM); com a aba visível e a janela sem foco (no clique ou no fim), a linha que não ficou lida é sucesso não confirmado com `windowUnfocused: true` e a nota de que vale quando o usuário clicar na janela do WhatsApp; com foco, `MARK_READ_FAILED` como antes. O `markUnread` não consulta o foco (teste). MCP: `keep_read` com `windowUnfocused` dá `keptRead: "unconfirmed"` e uma nota própria (fica lida quando o usuário clicar na janela). Sem novo teste de marcação ao vivo depois dessa extensão (pedido do coordenador); extensão reinstalada de novo com `deploy:win`.

**Evidência:** `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz verdes: shared 61, bridge 75, extension 563, mcp 134 testes. Diff conferido sem telefones, caminhos do Windows nem nomes reais (só dados inventados nos testes); saídas do teste ao vivo só no scratchpad, com hashes.

**Pendências:** com a aba escondida, uma conversa não lida aberta pelo Claude pode continuar parecendo não lida na lista velha; por isso o MCP trata `alreadyUnread` com `tabHidden` como não confirmado, mas o `keep_read` nesse caso pode ver a contagem velha e dizer que chegaram mensagens (`CHAT_UNREAD`, antes do clique, não mudou). O `read_messages`/`open_chat` com `allow_unread` também marcam como lida só com a janela em foco? Não medido.
