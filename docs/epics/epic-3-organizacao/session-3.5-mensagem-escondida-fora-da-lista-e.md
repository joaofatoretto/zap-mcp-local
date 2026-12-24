---
status: backlog
priority: P3
estimate: S
depends_on: [session-3.4]
---
# Sessão 3.5 — Mensagem escondida fora da lista e da citação

## Objetivo
Uma mensagem em quarentena ou apagada do Zap não volta ao Claude pela prévia do list_chats e do triage_unread nem pelo trecho citado que o draft_reply devolve.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Prévia da lista.** Trocar a prévia de uma mensagem escondida por uma marca no resultado do list_chats e do triage_unread, como o read_messages já faz. O banco já reconhece essas linhas (hidesListRow, em packages/mcp/src/hidden.ts).
- [ ] **T2 — Citação no draft_reply.** Com quote de uma mensagem escondida, recusar ou devolver quoting sem o texto, como o propose_reaction e o download_audio.
- [ ] **T3 — Testes e docs.** Com dados inventados; atualizar os limites conhecidos em docs/arquitetura.md e a descrição do quarantine_message, que hoje diz que a prévia do list_chats não muda.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
