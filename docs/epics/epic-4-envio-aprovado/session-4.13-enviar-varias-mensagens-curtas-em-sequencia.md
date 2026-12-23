---
status: todo
priority: P2
estimate: M
---
# Sessão 4.13 — Enviar várias mensagens curtas em sequência

## Objetivo
Em vez de uma mensagem gigante, o Claude propõe uma sequência de mensagens curtas para a mesma conversa; o cartão do painel mostra todas, na ordem, o usuário aprova com um clique só, e elas saem uma após a outra, com pausas como numa conversa normal.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Proposta em sequência.** propose_draft aceita uma lista de mensagens curtas (com um máximo) para uma conversa; as descrições da tool orientam a dividir um texto longo como uma pessoa faria. Hoje a fila guarda um rascunho por conversa, e uma proposta nova substitui a pendente.
- [ ] **T2 — Cartão do painel.** Mostra todas as mensagens como balões, na ordem; editar, tirar uma ou descartar tudo; um clique em Enviar aprova exatamente o que está à vista.
- [ ] **T3 — Envio um após o outro.** Cada mensagem é digitada, conferida e enviada como hoje, com pausa variável pelo tamanho; a citação só na primeira; conta como uma conversa no teto do dia e respeita o limite de ritmo.
- [ ] **T4 — Parar no meio.** Se a pessoa responder no meio, ou uma mensagem falhar ou não for conferida, o resto não sai e o painel diz o que já saiu e o que falta; nunca repete uma que saiu; vale também na recarga da extensão.
- [ ] **T5 — Testes e teste ao vivo.** Com dados inventados; ao vivo na conversa do usuário consigo mesmo e, com o pedido dele, num grupo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
