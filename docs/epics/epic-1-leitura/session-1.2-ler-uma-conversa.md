---
status: todo
priority: P0
estimate: M
depends_on: [session-1.1, session-0.3]
---
# Sessão 1.2 — Ler uma conversa

## Objetivo
As tools open_chat e read_messages abrem uma conversa e devolvem as mensagens (autor, hora, texto, mídia como marcador), inclusive histórico mais antigo por rolagem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Abrir conversa.** open_chat por nome ou id da lista, clicando como uma pessoa e esperando a conversa carregar.
- [ ] **T2 — Extrair mensagens.** Autor, hora, texto, se é minha, respostas citadas e mídia como marcador.
- [ ] **T3 — Histórico por rolagem.** read_messages(n, antes_de) rola para cima em ritmo humano até ter n mensagens.
- [ ] **T4 — Marcar como não confiável.** Texto de mensagens volta delimitado e marcado como conteúdo não confiável.
- [ ] **T5 — Testes.** Fixtures e teste manual no WhatsApp real.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->
- Conversas não lidas (decisão em @docs/arquitetura.md): open_chat/read_messages recusam conversa com emblema de não lidas (erro `CHAT_UNREAD`), a não ser com `allowUnread: true`, que o Claude só passa com autorização explícita do usuário. Depois de ler uma não lida sem responder, marcar como não lida de novo pelo menu da conversa.

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
