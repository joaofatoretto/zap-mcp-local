---
status: review
priority: P0
estimate: M
depends_on: [session-1.2]
order: 1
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
- [ ] **T5 — Testes e teste real com o usuário.** Fixtures do menu e testes da ordem dos cliques; teste manual numa conversa não lida escolhida e autorizada pelo usuário, com ele presente.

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
