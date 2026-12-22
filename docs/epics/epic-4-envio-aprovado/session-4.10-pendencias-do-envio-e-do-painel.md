---
status: backlog
priority: P2
estimate: M
---
# Sessão 4.10 — Pendências do envio e do painel

## Objetivo
As arestas que apareceram nos testes ao vivo de 2026-12-22 ficam resolvidas: o painel não perde rascunhos a cada recarga da extensão, uma consulta de número vencida não atrapalha o fluxo, uma digitação interrompida não deixa texto pela metade na caixa, e duas abas do painel não se contradizem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Filas sobrevivem à recarga da extensão.** Rascunhos e envios ficam no chrome.storage.session e somem a cada deploy:win ou recarga (o usuário viu o painel vazio); decidir o que persistir (sem texto em disco, ou com) e como avisar.
- [ ] **T2 — Consulta de número vencida.** A consulta do lookup_number vale 30 min e some na recarga; o propose_draft deu NUMBER_NOT_CHECKED depois de uma espera normal do usuário: refazer a consulta sozinho quando o perfil é o mesmo já confirmado, ou deixar a validade mais clara.
- [ ] **T3 — Texto pela metade depois de uma interrupção.** Quando a digitação para (ex.: a lista numerada antes da sessão 2.6), o Zap deixa o que digitou na caixa da conversa do contato; apagar o que ele mesmo digitou quando der para saber que é só isso, e dizer claramente quando não deu.
- [ ] **T4 — Duas abas do painel.** Achado aberto da revisão da sessão 4.7: se outra aba do painel envia o rascunho marcado antes de o desmarcar desta chegar, o erro desta aba não aparece.
- [ ] **T5 — Notas do MCP com tetos antigos.** As notas do MCP só mudam com /mcp reconectado (ex.: o teto de números novos aparecia como 3 depois de virar 10); ler os tetos da extensão ou avisar que o MCP está desatualizado.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
