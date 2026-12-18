---
status: todo
priority: P1
estimate: M
depends_on: [session-2.1]
order: 2
---
# Sessão 2.4 — Citação no rascunho

## Objetivo
O draft_reply nunca deixa um rascunho virar resposta a uma mensagem sem querer: confere se há uma citação pendente na caixa de texto e, quando pedido, cita a mensagem certa (pelo id do read_messages) antes de digitar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Mapear a citação pendente.** Sonda do DOM (só estrutura) da faixa de resposta acima da caixa de texto e do botão de cancelar; mapear em selectors.ts e dom-map.md.
- [ ] **T2 — Conferir citação antes de digitar.** draft_reply lê se há citação pendente e de qual mensagem; sem citação pedida, recusa (QUOTE_PENDING) e não digita; a resposta sempre diz se o rascunho está citando algo.
- [ ] **T3 — Citar uma mensagem.** Parâmetro quote (id de mensagem do read_messages): achar a mensagem na conversa aberta, abrir o menu dela como uma pessoa e clicar em Responder; conferir que a citação na caixa é a mensagem certa antes de digitar.
- [ ] **T4 — Testes.** Fixtures da faixa de citação e do menu da mensagem; teste real só na conversa consigo mesmo ou com o usuário presente.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
