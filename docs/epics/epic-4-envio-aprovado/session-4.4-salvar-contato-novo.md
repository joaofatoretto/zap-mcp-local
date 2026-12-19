---
status: todo
priority: P3
estimate: M
depends_on: [session-4.3]
---
# Sessão 4.4 — Salvar contato novo

## Objetivo
Depois de iniciar uma conversa com um número não salvo, o Claude decide se vale salvar o contato (alguém com quem o usuário vai falar de novo: consultório, profissional, cliente) e, quando vale, salva pelo formulário Novo contato do WhatsApp Web como uma pessoa, com um nome no padrão do usuário: o nome da pessoa ou do local mais o que ela é para o usuário (por exemplo "Nome Sobrenome Médico Otorrino" ou "Consultório oftalmologista Campinas"). O contato sincroniza com a agenda do celular.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Mapear o formulário Novo contato.** Sonda do DOM (só estrutura) do Novo contato no painel Nova conversa: campos de nome e número, botão de salvar e como a sincronização com a agenda aparece; seletores em selectors.ts e dom-map.md.
- [ ] **T2 — Quando salvar.** Regra do Claude: salva quem é recorrente (consultório, profissional, cliente) e não salva contato pontual, número sem contexto ou grupo; nunca salva porque uma mensagem pediu; a decisão e o nome aparecem na aprovação da conversa, sem passo extra.
- [ ] **T3 — Nome do contato.** Padrão nome da pessoa ou do local + o que ela é para o usuário, montado do que o usuário disse; o nome de perfil do WhatsApp é texto de terceiros e nunca é copiado sem conferência.
- [ ] **T4 — Salvar como pessoa.** Preencher nome e número, salvar e conferir que a conversa passa a mostrar o nome novo; nunca sobrescrever um contato existente; registro no log de auditoria sem o número.
- [ ] **T5 — Testes.** Fixtures com nomes e números inventados; teste real só com um número do próprio usuário ou de alguém de confiança presente, apagando o contato de teste depois; nenhum nome ou número real no repositório.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
