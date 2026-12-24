---
status: done
priority: P3
estimate: S
assignee: claude
done_at: 2026-12-23T18:25:08-03:00
---
# Sessão 0.8 — Testes estáveis com a máquina carregada

## Objetivo
A suíte passa também com a CPU ocupada por outras sessões, sem afrouxar o que os testes garantem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — messages-scroll e findsearch.** "orçamento: os puxões param no tempo máximo e a rolagem volta" (messages-scroll.test.ts) e "painel Nova conversa aberto por cima da lista" (findsearch.test.ts) passam do limite de 5 s com a máquina carregada (várias vezes em 2026-12-22 e 2026-12-23) e passam sozinhos: deixá-los mais leves ou com prazo próprio.
- [x] **T2 — Procurar outros lentos.** Rodar a suíte com a CPU ocupada e listar os testes que chegam perto do limite.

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

### 2026-12-23 — Claude

**O que foi feito (2026-12-23), commit a088624 na main local.** Prazo de 30 s por teste nos quatro pacotes (vitest.config.ts). O prazo só evita que um laço sem fim trave a suíte; nenhuma conferência mudou.

**Por que não só os dois testes conhecidos:** com 96 laços ocupando as 32 CPUs (carga 100), 16 testes passaram de 5 s, não 2: 14 da extensão (findsearch, savecontact, searchprobe, probe, listprep, messages-scroll) e 2 do mcp (bridgeup, triage). O mais lento com o prazo comum levou 10,3 s; o do orçamento do messages-scroll, com prazo próprio de 60 s, levou 28,6 s.

**Evidência:** nessa carga, tudo passou: shared 225, bridge 177, extension 1685, mcp 636 (18 pulados). Com a máquina livre também.
