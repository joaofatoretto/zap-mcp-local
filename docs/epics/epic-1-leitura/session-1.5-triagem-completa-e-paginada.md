---
status: todo
priority: P1
estimate: M
depends_on: [session-1.3]
---
# Sessão 1.5 — Triagem completa e paginada

## Objetivo
A triagem acha todas as não lidas da lista (não só as ~130 primeiras conversas), deixa o Claude pedir as próximas páginas e usa bem os sinais da lista (silenciada); uma leitura sem mensagens diz claramente por quê.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Paginação da triagem.** triage_unread com skip (ou cursor) estável: o Claude pede as próximas N sem repetir nem pular conversas; omitted e notas dizem como continuar.
- [ ] **T2 — Filtro Não lidas da lista.** Usar o filtro Não lidas da própria lista do WhatsApp Web como uma pessoa (clique no filtro, rolar, voltar para Tudo no fim) para achar não lidas além das ~130 primeiras; complete passa a valer com a lista filtrada inteira.
- [ ] **T3 — Silenciada na lista.** Conferir ao vivo (só leitura) se o ícone de silenciada é detectado nas linhas; corrigir o seletor se não for; é o sinal mais forte de ruído na triagem.
- [ ] **T4 — Leitura vazia explicada.** read_messages conta os avisos do sistema da parte lida (notices) e a nota diz se só havia avisos ou se o WhatsApp Web pode não ter as mensagens (ver no celular).
- [ ] **T5 — Testes.** Fixtures inventadas do filtro e da paginação; teste ao vivo da triagem paginada e do filtro com a janela visível, sem abrir conversas e com o filtro voltando para Tudo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
