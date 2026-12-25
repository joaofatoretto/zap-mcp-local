---
status: backlog
priority: P3
estimate: S
depends_on: [session-1.7]
---
# Sessão 3.7 — Reação no waiting_for_reply e no relatório

## Objetivo
Uma reação de outra pessoa a uma mensagem do usuário não põe a conversa entre as que esperam resposta dele.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Reação não é mensagem à espera.** O waitingForReply (packages/mcp/src/store.ts) usa a linha da lista mais nova que a última leitura: uma reação (Reagiu com 👍 a: "...") entra como recebida, com basis lista. Reproduzido com dados inventados na revisão da 1.7. O isReactionPreview (packages/mcp/src/reactionpreview.ts) já a reconhece.
- [ ] **T2 — Decidir o que vale no lugar.** Usar a última mensagem lida quando a linha é uma reação, ou dizer que não dá para saber quando não há leitura; conferir também o relatório, que usa as mesmas pendências.
- [ ] **T3 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
