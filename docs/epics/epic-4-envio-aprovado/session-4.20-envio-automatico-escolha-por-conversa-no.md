---
status: backlog
priority: P2
estimate: L
---
# Sessão 4.20 — Envio automático: escolha por conversa no painel

## Objetivo
Só o usuário, com cliques no painel, liga o envio automático e escolhe em quais conversas ele vale; nas outras, tudo continua pedindo o clique em Enviar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Decisão do princípio.** Hoje nada sai sem o clique do usuário em cada envio (CLAUDE.md, docs, instruções do MCP, bridge e testes). Escrever a regra nova, que o usuário precisa confirmar antes: o clique passa a poder autorizar uma conversa por um tempo.
- [ ] **T2 — Chave geral e listas.** Uma chave geral, desligada de fábrica, e por conversa: sempre pedir, padrão (pedir) ou automático. Sempre pedir ganha de tudo. Decidir se a chave geral sem lista pode valer para todas (sugestão: não).
- [ ] **T3 — Só o usuário liga.** Nenhuma tool do MCP, método da bridge nem conteúdo do WhatsApp liga, muda ou prolonga o automático; o agente só pode ver que está ligado e sugerir ao usuário.
- [ ] **T4 — Prazo e visibilidade.** Ligado por um tempo escolhido, com aviso claro no painel e no ícone, e um botão que para tudo na hora.
- [ ] **T5 — Testes e docs.** Com dados inventados; conferir o painel num navegador isolado.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
