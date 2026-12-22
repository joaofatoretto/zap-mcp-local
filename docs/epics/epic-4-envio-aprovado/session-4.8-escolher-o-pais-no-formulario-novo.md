---
status: todo
priority: P2
estimate: M
depends_on: [session-4.4]
---
# Sessão 4.8 — Escolher o país no formulário Novo contato

## Objetivo
O salvar contato funciona para números de outros países: quando o país do formulário Novo contato não é o do número, o Zap escolhe o país certo no seletor como uma pessoa, confere antes de digitar e, em qualquer dúvida, não salva nada.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Mapear o seletor de país.** Sonda ao vivo do DOM (só estrutura) do seletor de país do formulário Novo contato: como abre, pesquisa, linhas com nome e código, como fecha; seletores em selectors.ts e dom-map.md.
- [ ] **T2 — Escolher o país.** Abrir o seletor, pesquisar e clicar no país do código do número (o mais longo que casa), conferindo que o formulário passou a mostrar esse código antes de digitar a parte nacional.
- [ ] **T3 — Códigos compartilhados e falha fechada.** Códigos com vários países (+1, +7, +44 e afins) com uma regra explícita e conferida; país não achado, mais de um candidato sem regra ou formulário que não mudou: nada é digitado nem salvo e o formulário é fechado.
- [ ] **T4 — Testes.** Fixtures com números inventados de vários países; teste ao vivo só com o número de alguém de confiança presente, apagando o contato de teste depois.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
