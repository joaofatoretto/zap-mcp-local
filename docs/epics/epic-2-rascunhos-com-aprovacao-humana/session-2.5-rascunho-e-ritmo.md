---
status: todo
priority: P1
estimate: M
depends_on: [session-2.2, session-2.3]
---
# Sessão 2.5 — Rascunho e ritmo

## Objetivo
O draft_reply devolve a conversa como não lida quando abriu uma não lida, o limite de ritmo libera a reserva de uma tool assim que ela termina, e o painel mantém o aviso de um aceite que falhou.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — draft_reply remarca como não lida.** Com allow_unread numa conversa não lida, o draft_reply (e o aceite do painel) devolve a bolinha de não lida no fim, com a mesma conferência da 1.4 e keep_read; aba escondida ou janela sem foco dão resultado não confirmado, sem laço.
- [ ] **T2 — Fim de tool solta a reserva.** O MCP avisa a bridge quando uma tool termina (mesmo X-Zap-Call) e a bridge solta na hora a reserva dos passos que sobraram; os 60 s ficam só como rede de segurança.
- [ ] **T3 — Aviso do painel não some na edição.** Editar um rascunho cujo aceite falhou mantém o aviso de conferir a caixa até o usuário dispensar.
- [ ] **T4 — Testes.** Testes de unidade de cada caminho; teste ao vivo só na conversa consigo mesmo e sem envio.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
