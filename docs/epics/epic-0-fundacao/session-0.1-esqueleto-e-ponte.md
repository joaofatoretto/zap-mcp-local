---
status: done
priority: P0
estimate: M
assignee: claude
done_at: 2026-12-17T20:25:43-03:00
---
# Sessão 0.1 — Esqueleto e ponte

## Objetivo
Existe um pnpm workspace com os pacotes shared, bridge, mcp e extension; a extensão no Chrome do Windows se conecta à bridge no WSL por WebSocket em 127.0.0.1 com token e checagem de origem; e a tool ping do MCP faz a volta completa até a extensão.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Workspace pnpm.** Pacotes shared, bridge, mcp e extension em TypeScript strict, com vitest e scripts build, typecheck e test.
- [x] **T2 — Protocolo compartilhado.** Tipos e validação (zod) das mensagens: auth, request/response com id, ping e keepalive.
- [x] **T3 — Bridge.** Daemon com WebSocket para a extensão e HTTP para o MCP, só em 127.0.0.1, token em ~/.config/zap/token e checagem de origem chrome-extension://.
- [x] **T4 — Extensão MV3.** Service worker conecta à bridge com o token da página de opções, keepalive e reconexão; content script do WhatsApp Web responde ping; build copia para %USERPROFILE%\zap-extension.
- [x] **T5 — MCP com tool ping.** Servidor MCP stdio que chama a bridge, registrado no .mcp.json do projeto; teste de ponta a ponta com extensão simulada e teste de conexão a partir do Windows.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-17 — Claude

Implementado por um subagente Sonnet (medium), revisado por um code-reviewer Opus (high) e corrigido numa segunda rodada.

**Feito:** pnpm workspace com `shared`, `bridge`, `mcp` e `extension`; protocolo com zod; bridge em 127.0.0.1:47821 (token em `~/.config/zap/token`, origem `chrome-extension://lheokepccjfkicjbfpmabfcmbnfmilid` fixada pela `key` do manifest, Host checado, `/rpc` recusa Origin, limite de corpo com 413, conexão ociosa derrubada após 60 s); extensão MV3 com reconexão por alarme, `onStartup`/`onInstalled` e `zap:hello` do content script; MCP stdio com `ping` e `bridge_status`, registrado em `.mcp.json`.

**Revisão:** a revisão achou que a extensão não reconectaria depois que o Chrome encerra o service worker; corrigido com `chrome.alarms` e eventos de inicialização. Também: troca infinita entre duas instâncias (agora estado `replaced` com espera de 5 min), 413 que virava ECONNRESET, detecção de socket morto, permissões do diretório de config, token fora da linha de comando no `win-check.ps1`, proteção no `deploy:win`.

**Evidência (rodada pelo coordenador):** `pnpm -r build` ok; `pnpm -r typecheck` ok; `pnpm -r test`: shared 8, extension 19, bridge 23, mcp 6, todos passando. `scripts/win-check.ps1` rodado do Windows: `OK: auth_ok recebido` com o token certo e código 4001 com token errado, sem mudar o bind.

**Decisão:** a bridge é um daemon separado do MCP (o MCP só fala HTTP com ela), para vários Claude Code poderem usar a mesma conexão com a extensão.

### Para o usuário
- Carregar `%USERPROFILE%\zap-extension` em chrome://extensions (modo desenvolvedor, Carregar sem compactação), colar o token nas opções e abrir o WhatsApp Web.
- Confirmar o `ping` de verdade no Chrome (ainda não testado num Chrome real).
