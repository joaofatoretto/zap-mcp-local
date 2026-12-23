---
status: backlog
priority: P3
estimate: S
---
# Sessão 0.8 — Testes estáveis com a máquina carregada

## Objetivo
A suíte passa também com a CPU ocupada por outras sessões, sem afrouxar o que os testes garantem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — messages-scroll e findsearch.** "orçamento: os puxões param no tempo máximo e a rolagem volta" (messages-scroll.test.ts) e "painel Nova conversa aberto por cima da lista" (findsearch.test.ts) passam do limite de 5 s com a máquina carregada (várias vezes em 2026-12-22 e 2026-12-23) e passam sozinhos: deixá-los mais leves ou com prazo próprio.
- [ ] **T2 — Procurar outros lentos.** Rodar a suíte com a CPU ocupada e listar os testes que chegam perto do limite.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**Atualização (2026-12-23):** a sessão 0.7 já deu 60 s de prazo ao teste "orçamento: os puxões..." do messages-scroll (leva uns 4 s com a máquina livre). Falta o do findsearch e a procura de outros lentos.
