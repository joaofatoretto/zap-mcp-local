---
status: done
priority: P0
estimate: M
depends_on: [session-0.1]
assignee: claude
done_at: 2026-12-17T20:25:43-03:00
---
# Sessão 0.2 — Mapa do DOM do WhatsApp Web

## Objetivo
Os seletores do WhatsApp Web (lista de conversas, não lidas, conversa aberta, mensagens e caixa de texto) vivem num só módulo, levantados a partir do WhatsApp Web real do usuário sem expor dados pessoais, e testados contra fixtures sintéticas.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Sonda do DOM.** Comando dom_probe na extensão que devolve a estrutura (tags, roles, aria-labels, data-*) com todos os textos mascarados.
- [x] **T2 — Rodar a sonda no WhatsApp real.** O usuário abre o WhatsApp Web com a extensão; a sonda roda pelo MCP e o resultado é guardado sem dados pessoais.
- [x] **T3 — Módulo de seletores.** Um único módulo com seletores e alternativas para lista de conversas, não lidas, conversa aberta, mensagens e caixa de texto.
- [x] **T4 — Fixtures e testes.** HTML sintético que imita a estrutura levantada e testes dos seletores com jsdom.
- [x] **T5 — Doc do mapa.** docs/dom-map.md: o que cada seletor encontra e como atualizar quando o layout mudar.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-17 — Claude

Coordenado pelo Claude; T1 e T3–T5 feitos por subagentes Sonnet (high), revisados pelo coordenador; T2 rodado pelo coordenador no WhatsApp Web real do usuário.

**Feito:** `dom_probe` com redação (letras → a, dígitos → 9; rótulos em claro só fora de zonas pessoais) e raiz `body` extra; sondas de `body`, `app`, `pane-side` (22 linhas), `main` (27 mensagens) e `footer`, guardadas só no scratchpad, fora do repo; `selectors.ts` com mapa tipado (lista de conversas, conversa aberta, caixa de texto, busca), primário e alternativas, `parseUnreadCount`, `messageDirection` e `parsePrePlainText`; fixture sintética `test/fixtures/whatsapp-2026-12.ts`; `docs/dom-map.md`.

**Correções do coordenador durante a sessão:** o content script não respondia porque a extensão perguntava só à primeira aba do WhatsApp; agora tenta todas, começando pela ativa (com teste). A sonda mostrou os nomes das listas personalizadas do usuário em claro (`filter-button`); essa área e o `conversation-header` entraram nas zonas pessoais.

**Achados:** o WhatsApp Web expõe `data-testid` estáveis (`list-item-N`, `cell-frame-title`, `icon-unread-count`, `msg-container`, `selectable-text`, `msg-meta`, `quoted-message`, `conversation-compose-box-input`). Mensagens enviadas se distinguem pelo ícone de status em `msg-meta` (11 de 11 na sonda); não há classe `message-in/out` nem prefixo `true_/false_` no `data-id`. A lista de mensagens é virtualizada.

**Evidência:** ping real pelo Chrome: `{pong:true, whatsappReady:true}`; `pnpm -r test`: shared 12, extension 161, bridge 26, mcp 11, todos passando; `pnpm -r typecheck` sem erros; nenhum seletor usa classe ofuscada; nenhum nome de lista do usuário no repo (grep).

### Pendências
- Seletores de mídia em mensagens (foto, áudio, documento) e autor dentro do balão em grupo: mapear com uma sonda de uma conversa com mídia e de um grupo.
- `pinned` e a detecção de enviadas têm confiança média (ver `docs/dom-map.md`).
- Para o épico 1: abrir uma conversa não lida marca como lida (tiques azuis). Decidir com o usuário se `read_messages` pode abrir conversas não lidas.

### Para o usuário
- Recarregar a extensão em chrome://extensions para pegar a versão com as zonas pessoais novas.
