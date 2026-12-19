---
status: todo
priority: P1
estimate: L
depends_on: [session-1.2]
---
# Sessão 1.6 — Alcançar qualquer conversa e datas na leitura

## Objetivo
open_chat e mark_unread acham qualquer conversa, inclusive além das ~100 primeiras e a conversa consigo mesmo, pela pesquisa do WhatsApp Web como uma pessoa; as mensagens lidas trazem a data de verdade em vez de HOJE/ONTEM; a paginação do read_messages não fica mais lenta a cada página.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Pesquisa como pessoa.** Quando a conversa não está entre as linhas que a lista monta, digitar o nome na caixa de pesquisa da lista, escolher o resultado certo (nome exato, index para homônimas) e limpar a pesquisa no fim; nunca abrir conversa não lida sem allow_unread.
- [ ] **T2 — Homônimas sem index.** Sem index e com mais de uma conversa com o nome, erro claro (CHAT_AMBIGUOUS) em open_chat, read_messages e mark_unread, em vez de usar a primeira linha.
- [ ] **T3 — Datas nas mensagens.** Os separadores HOJE, ONTEM e dia da semana viram data (AAAA-MM-DD) nas mensagens do read_messages, com o fuso da máquina.
- [ ] **T4 — Paginação mais rápida.** read_messages com before continua de onde parou em vez de subir de novo desde o fim.
- [ ] **T5 — Testes.** Fixtures inventadas da pesquisa e dos separadores; teste ao vivo só com conversas já lidas e a pesquisa limpa no fim.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
