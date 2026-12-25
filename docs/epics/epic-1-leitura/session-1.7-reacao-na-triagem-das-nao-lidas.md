---
status: backlog
priority: P3
estimate: S
depends_on: [session-4.18]
---
# Sessão 1.7 — Reação na triagem das não lidas

## Objetivo
Uma conversa cuja última linha é uma reação não conta como pergunta sem resposta na triagem, nem é avaliada pelo texto da mensagem que recebeu a reação.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Reconhecer a reação nos palpites.** Desde a 4.18 a prévia de uma reação vem como na tela (Reagiu com 👍 a: "..."), mas o replyNeed e o noiseReasons (packages/mcp/src/triagehints.ts) não a reconhecem: a reação a uma pergunta do usuário sai como precisa, por pergunta.
- [ ] **T2 — Decidir a classe.** Escolher a parte e o motivo que a triagem mostra para uma reação (por exemplo, provavelmente_nao), nas conversas e nos grupos.
- [ ] **T3 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
