---
status: todo
priority: P1
estimate: S
depends_on: [session-1.2]
---
# Sessão 1.3 — Triagem das não lidas

## Objetivo
A tool triage_unread devolve as conversas não lidas da mais antiga para a mais nova, com o essencial de cada uma, pronta para o Claude resumir e sugerir respostas.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Tool triage_unread.** Junta list_chats e read_messages, ordena da mais antiga para a mais nova e corta no essencial.
- [ ] **T2 — Orçamento de tokens.** Limite de mensagens e caracteres por conversa, configurável.
- [ ] **T3 — Quem mandou a última.** Campo fromMe no list_chats, lido dos tiques de status na prévia da lista.
- [ ] **T4 — Teste real.** Rodar com as conversas do usuário e ajustar o formato com ele.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->
- Sem abrir conversas (decisão em @docs/arquitetura.md): a triagem trabalha só com o que a lista mostra (nome, prévia, hora, contagem, menção). Ler o histórico de uma não lida só com autorização explícita do usuário por conversa, via read_messages com `allowUnread`.

### T3 — Quem mandou a última
- Na lista, a prévia só tem os tiques de status (enviada/entregue/lida) quando a última mensagem é do usuário; recebida não tem tique. A fixture já imita isso (`sentByMe` em `packages/extension/test/fixtures/whatsapp-2026-12.ts`), mas o seletor ainda não foi confirmado no WhatsApp real.
- Rodar o `dom_probe` com raiz `pane-side`, achar o ícone dentro de `last-msg-status` (`data-icon`, `data-testid` ou `aria-label` de `KNOWN_UI_LABELS`), mapear em `CHAT_LIST_SELECTORS` e documentar em `docs/dom-map.md`.
- `chatListItemSchema` ganha `fromMe: true` (só quando vale, JSON enxuto), lido em `readChatRow` (`packages/extension/src/chatlist.ts`). Não confundir o tique com o ícone de mídia (`chat-msg-symbol`).
- Na triagem, separa as conversas em que o usuário deve resposta (última recebida) das que esperam o outro (última dele).

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
