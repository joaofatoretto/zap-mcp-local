---
status: backlog
priority: P3
estimate: S
---
# Sessão 0.9 — Arestas da bridge automática

## Objetivo
O que a sessão 0.7 deixou conhecido fica resolvido: o token só vai para quem provou ser a bridge também no deploy, e um reinício não afrouxa o limite de ritmo.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — deploy:win confere a bridge.** O deploy-win.mjs ainda manda o token a quem responder na porta: conferir antes pela identidade (bridgeid.ts), como o MCP e o pnpm chrome.
- [ ] **T2 — Limite de ritmo no reinício.** Um reinício da bridge zera as janelas do limite: decidir se elas atravessam a troca.
- [ ] **T3 — Limites próprios.** ZAP_RATE_PER_MINUTE e ZAP_RATE_PER_HOUR valem os do MCP que subiu a bridge: avisar quando o de outro MCP é diferente, ou guardar num arquivo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
