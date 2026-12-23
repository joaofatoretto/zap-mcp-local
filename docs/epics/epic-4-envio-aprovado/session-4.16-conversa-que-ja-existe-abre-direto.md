---
status: backlog
priority: P2
estimate: S
---
# Sessão 4.16 — Conversa que já existe abre direto da lista

## Objetivo
Com new_chat, se a pesquisa da lista já achou a conversa com o contato, o Zap a abre dali, como uma pessoa, em vez de pesquisar o mesmo nome de novo em Nova conversa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Abrir da lista.** O check_new_chat já devolve existing, e o fluxo ignora: com existing true, abrir pela lista. Cuidar de um grupo com o mesmo nome do contato: na dúvida, seguir por Nova conversa como hoje.
- [ ] **T2 — Orientar o agente.** A descrição do new_chat diz para não usá-lo quando a conversa já está na lista.
- [ ] **T3 — Testes.** Conversa existente, inexistente, não lida e grupo com o mesmo nome; teste ao vivo com um contato de confiança.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
