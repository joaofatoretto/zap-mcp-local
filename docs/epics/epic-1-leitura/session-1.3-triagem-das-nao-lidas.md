---
status: todo
priority: P1
estimate: S
depends_on: [session-1.2]
---
# Sessão 1.3 — Triagem das não lidas

## Objetivo
A tool triage_unread devolve as conversas não lidas da mais antiga para a mais nova, com o essencial de cada uma, pronta para o Claude resumir e sugerir respostas.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Tool triage_unread.** Junta list_chats e read_messages, ordena da mais antiga para a mais nova e corta no essencial.
- [ ] **T2 — Orçamento de tokens.** Limite de mensagens e caracteres por conversa, configurável.
- [ ] **T3 — Teste real.** Rodar com as conversas do usuário e ajustar o formato com ele.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->
- Sem abrir conversas (decisão em @docs/arquitetura.md): a triagem trabalha só com o que a lista mostra (nome, prévia, hora, contagem, menção). Ler o histórico de uma não lida só com autorização explícita do usuário por conversa, via read_messages com `allowUnread`.

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
