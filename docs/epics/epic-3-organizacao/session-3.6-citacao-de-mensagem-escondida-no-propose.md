---
status: backlog
priority: P3
estimate: S
depends_on: [session-3.5]
---
# Sessão 3.6 — Citação de mensagem escondida no propose_draft

## Objetivo
Uma proposta de rascunho que cita uma mensagem em quarentena ou apagada do Zap é recusada antes de entrar na fila do painel, como o draft_reply já faz.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Recusar na proposta.** O propose_draft com quote de uma mensagem escondida devolve MESSAGE_NOT_FOUND com o MESSAGE_HIDDEN, sem pôr nada na fila, com o isHidden que o draft_reply usa (packages/mcp/src/tools.ts). Hoje a resposta não traz o texto, mas o aceite no painel cita a mensagem.
- [ ] **T2 — Rascunho que já estava na fila.** Decidir o que fazer quando a mensagem é escondida depois da proposta: o painel e a bridge não veem o banco local.
- [ ] **T3 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md e docs/textos-do-mcp.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
