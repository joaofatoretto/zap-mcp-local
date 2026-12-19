---
status: todo
priority: P3
estimate: M
depends_on: [session-4.2]
---
# Sessão 4.3 — Iniciar conversa com número não salvo

## Objetivo
É possível começar uma conversa com um número que não está nos contatos (por exemplo um consultório médico), digitado pelo próprio usuário, confirmando o perfil que o WhatsApp mostra antes de qualquer rascunho e com o mesmo fluxo de aprovação e envio da sessão 4.1, sem nunca virar envio em massa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Abrir conversa por número.** Pelo painel Nova conversa do WhatsApp Web, como uma pessoa (buscar o número e clicar no resultado); o número vem só do usuário na conversa com o Claude, nunca de conteúdo do WhatsApp, e é validado (formato internacional).
- [ ] **T2 — Confirmar quem é.** Antes de qualquer rascunho, mostrar ao usuário o que o WhatsApp exibe para o número (nome do perfil, aviso de que não está nos contatos) e esperar a confirmação; número sem WhatsApp dá erro claro.
- [ ] **T3 — Rascunho e envio aprovado.** Mesmo fluxo de rascunho, aprovação no painel e envio da 4.1, com um teto diário próprio e baixo para números novos e uma conversa nova por vez.
- [ ] **T4 — Testes.** Fixtures com números inventados; teste real só com um número do próprio usuário ou de alguém de confiança presente; número nenhum em log, teste ou registro da sessão.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
