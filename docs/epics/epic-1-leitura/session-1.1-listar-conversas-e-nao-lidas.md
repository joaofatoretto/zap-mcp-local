---
status: done
priority: P0
estimate: M
depends_on: [session-0.2]
assignee: claude
done_at: 2026-12-18T19:06:01-03:00
---
# Sessão 1.1 — Listar conversas e não lidas

## Objetivo
A tool list_chats devolve as conversas (nome, não lidas, horário e prévia da última mensagem) em JSON enxuto, rolando a lista em ritmo humano.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Leitura da lista.** Extrair nome, contagem de não lidas, horário e prévia de cada item visível da lista de conversas.
- [x] **T2 — Rolagem humana.** Rolar a lista virtualizada com pausas aleatórias até cobrir as conversas pedidas, sem duplicar itens.
- [x] **T3 — Tool list_chats.** Parâmetros unread_only e limit, resposta em JSON enxuto pelo MCP.
- [x] **T4 — Testes.** Testes com fixtures e um teste manual no WhatsApp real.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-17 — Claude

**Feito:** tool `list_chats` (MCP `unread_only`, `limit` 1–200, padrão 20) em JSON compacto: `{chats:[{name, time, preview, sender?, media?, unread?, markedUnread?, muted?, pinned?, mention?}], total, scanned, stop, tabHidden?}`. Leitura das linhas em `packages/extension/src/chatlist.ts` (prévia pelo `title`, sem os caracteres invisíveis de direção, sem o prefixo do remetente em grupos, cortada em 200 caracteres). Rolagem de `#pane-side` em ritmo humano: passos de 55–85% da tela em 1–3 "cliques", pausas aleatórias de 0,45–1,3 s (às vezes mais 1,2–2,5 s), sem duplicar (chave = `data-chatlist-index` + nome), começa do topo e devolve a rolagem para onde estava. Nunca abre conversa. Protocolo em `@zap/shared` (`listChatsParamsSchema`, `listChatsResultSchema`, `ErrorCode.BUSY` e `CHAT_LIST_NOT_FOUND`); seletor novo `CHAT_LIST_SELECTORS.scroller`. Docs: `arquitetura.md`, `dom-map.md`, README (en/pt-BR).

**Fora do plano, pedido pelo usuário:** recarga automática da extensão. Método `reload_extension` (o service worker responde e chama `chrome.runtime.reload()`), injeção do `content.js` no `onInstalled` só nas abas do WhatsApp que não respondem (permissão nova `scripting`), e o `deploy:win` chama o método pela bridge. Testado 4 vezes no Chrome real, sem recarregar a página do WhatsApp.

**Decisões e achados no WhatsApp real:**
- `data-chatlist-index` é a posição real na lista (foi de 0 a 135 em 136 conversas), não o número de um slot reciclado.
- Ficam montadas 22–23 linhas, cerca de uma tela abaixo da visível. Um passo sem linha nova é normal, então `stalled` só vale depois de 3 passos seguidos sem nada novo (o primeiro critério disparava cedo demais).
- Aba em segundo plano: o Chrome não redesenha a lista e estica os timers (uma leitura passou dos 30 s e deu TIMEOUT). Agora a extensão lê só as ~23 linhas já montadas, sem rolar, com `stop: hidden` e `tabHidden: true`, e o MCP manda uma nota pedindo para deixar a aba visível. Rolar também dispara um evento `scroll` na lista (o navegador faria o mesmo no próximo quadro).
- Orçamento de 18 s (o timeout da bridge é 30 s): cerca de 130 conversas por chamada.
- `debug: true` devolve `trace` (só números) para diagnosticar a rolagem quando o layout mudar.

**Evidência:**
- `pnpm -r test`: shared 14, extension 213, bridge 26, mcp 17, todos passando. `pnpm -r typecheck` sem erros.
- Teste manual no WhatsApp Web real (530 conversas), aba visível: `limit 60` em 9,0 s (`stop: limit`, 64 vistas, 0 duplicadas); `unread_only, limit 30` em 5,4 s (`stop: limit`, 55 vistas); `limit 200` em 19,5 s (`stop: time`, 136 conversas, 0 duplicadas).
- Aba escondida: 23 conversas em cerca de 130 ms, `stop: hidden`.
- Só contagens foram registradas; nenhum nome nem mensagem saiu do teste.

### Pendências
- Uma conversa da lista veio sem hora (`time` vazio), sempre a mesma. Ver na sessão 1.2 ou 1.3 o que ela mostra no lugar (rascunho? conversa sem mensagens?).
- Ler mais de ~130 conversas exige uma segunda chamada, ou o filtro "Não lidas" da própria lista. Avaliar o filtro na triagem (sessão 1.3).
- Quem mandou a última mensagem (eu ou o contato) não é extraído; a lista tem o tique de status na prévia.

### Para o usuário
- No Claude Code, reconecte o servidor `zap` (/mcp) para o `list_chats` aparecer: o processo em execução é do build antigo.
- A bridge que eu subi (`pnpm bridge`) continua rodando em segundo plano.
- Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma de 2026-12-18): aceita para esta execução, continua em review.**

- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz, no commit 63c58be: shared 14, extension 213, bridge 26, mcp 17 testes, todos passando; typecheck sem erros.
- Li `packages/extension/src/chatlist.ts`: leitura só do DOM, nunca clica; rolagem em passos menores que uma tela com pausas aleatórias; sem duplicatas (posição + nome); volta a rolagem ao fim; uma leitura por vez (BUSY).
- Teste ao vivo pelo MCP com a bridge no ar e a extensão conectada: `list_chats` com `limit 25` devolveu a lista com a aba em segundo plano, com o aviso de aba escondida, como previsto. Só a forma da resposta foi conferida, sem anotar nomes nem mensagens.
- As três tarefas T1–T4 conferem com o Objetivo. O Pronto quando desta sessão está vazio; usei o Objetivo e as tarefas como critério.
