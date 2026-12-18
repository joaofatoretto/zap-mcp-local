---
status: todo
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
- [ ] **T1 — Mapear o menu da conversa.** Sonda do DOM (dom_probe, só estrutura) do menu de contexto da linha da lista e do menu do cabeçalho da conversa aberta; achar o item Marcar como não lida e mapear em selectors.ts e dom-map.md.
- [ ] **T2 — Ação de marcar como não lida.** Na extensão: abrir o menu da linha certa (nome + index), clicar em Marcar como não lida em ritmo humano e conferir que a linha voltou a mostrar o emblema de não lida; nunca clicar em outro item do menu.
- [ ] **T3 — Tool mark_unread.** Método na bridge e tool no MCP (chat, index), com erros claros quando a conversa não é achada ou o menu não tem o item.
- [ ] **T4 — Devolver como não lida depois da leitura.** open_chat e read_messages com allow_unread marcam a conversa como não lida de novo ao terminar (wasUnread), por padrão; o Claude só deixa como lida se o usuário pedir (keep_read: true). Se a remarcação falhar, a resposta avisa em destaque.
- [ ] **T5 — Testes e teste real com o usuário.** Fixtures do menu e testes da ordem dos cliques; teste manual numa conversa não lida escolhida e autorizada pelo usuário, com ele presente.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
