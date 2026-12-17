# Arquitetura

```
Claude Code ⇄ (stdio) packages/mcp ⇄ (HTTP 127.0.0.1) packages/bridge ⇄ (WebSocket 127.0.0.1) extensão: service worker ⇄ (chrome.tabs.sendMessage) content script em web.whatsapp.com
```

- O Chrome roda no **Windows**; a bridge e o MCP rodam no **WSL2** (modo NAT, sem .wslconfig). O Windows alcança serviços do WSL em `127.0.0.1` pelo localhost forwarding do WSL.
- Node 24, pnpm 11, TypeScript strict, ESM, vitest.

## Pacotes
- `packages/shared`: protocolo (tipos + schemas zod) usado por todos. Fonte única dos nomes de mensagens e métodos.
- `packages/bridge`: daemon. Um único servidor HTTP em `127.0.0.1:47821` (porta por `ZAP_PORT`):
  - `GET /health` → `{ok, extensionConnected}` (sem token, sem dados).
  - `POST /rpc` → `{method, params}`, exige `Authorization: Bearer <token>`, repassa para a extensão e devolve `{ok, result}` ou `{ok:false, error:{code, message}}`.
  - WebSocket em `/ext` para a extensão.
- `packages/mcp`: servidor MCP stdio (`@modelcontextprotocol/sdk`). Só fala com a bridge por HTTP. Se a bridge não estiver no ar, responde erro claro ("rode pnpm bridge").
- `packages/extension`: Chrome MV3, build com esbuild para `packages/extension/dist`, copiado para `%USERPROFILE%\zap-extension` (`/mnt/c/Users/<usuário do Windows>/zap-extension`) para "Carregar sem compactação".

## Segurança da ponte
- Escuta só em `127.0.0.1`.
- Token: 32 bytes aleatórios em hex, criado na primeira subida da bridge em `~/.config/zap/token` (modo 600). O MCP lê o mesmo arquivo. O usuário cola o token uma vez na página de opções da extensão (`chrome.storage.local`).
- WebSocket: o upgrade só é aceito com `Origin: chrome-extension://<id da extensão>`. O id é fixo porque o manifest tem uma `key` (chave pública RSA gerada uma vez; a privada não é guardada). A primeira mensagem tem que ser `auth` com o token em até 5 s, senão a conexão fecha. Só uma extensão conectada por vez: a nova substitui a antiga.
- HTTP `/rpc`: recusa qualquer requisição com header `Origin` (navegadores sempre mandam; o MCP não), confere o `Host` (`127.0.0.1:<porta>` ou `localhost:<porta>`, contra DNS rebinding), sem headers CORS, comparação do token em tempo constante.
- Logs nunca incluem conteúdo de mensagens.

## Protocolo bridge ⇄ extensão (JSON por WebSocket)
- extensão → bridge: `{type:"auth", token, version}`; bridge → extensão: `{type:"auth_ok"}` ou fecha com código 4001.
- bridge → extensão: `{type:"request", id, method, params}`; extensão → bridge: `{type:"response", id, ok, result?, error?:{code, message}}`. Timeout padrão 30 s na bridge.
- extensão → bridge: `{type:"keepalive"}` a cada 20 s (mantém o service worker MV3 vivo). Reconexão com backoff (1 s → 30 s).

## Métodos
- `ping`: o service worker acha a aba `https://web.whatsapp.com/*` e pergunta ao content script, que responde `{pong:true, whatsappReady:boolean, ts}`. Sem aba aberta: erro `NO_WHATSAPP_TAB`. Aba aberta mas sem content script respondendo (a extensão foi recarregada e a aba não): erro `CONTENT_SCRIPT_UNAVAILABLE`; o service worker tenta todas as abas do WhatsApp, começando pela ativa.
- `dom_probe` `{root: app|pane-side|main|footer|body, maxDepth ≤ 80 (40), maxNodes ≤ 15000 (4000), collapseRepeats (true)}` → `{root, tree, stats:{nodesVisited, nodesReturned, truncated}}`. Devolve a estrutura da página para mapear seletores, com redação (`packages/extension/src/redact.ts`): textos viram forma (letras → a, dígitos → 9); rótulos (`aria-label`, `title`, `alt`...) só saem em claro fora das zonas pessoais (`PERSONAL_ZONE_SELECTOR`), ou quando são exatamente um rótulo fixo da interface (`KNOWN_UI_LABELS`); `src`/`srcset` nunca saem. O resultado fica só no scratchpad, nunca no repositório. Como usar: `docs/dom-map.md`.

## Regras para o código da extensão
- Só ler o DOM e simular ações de pessoa. Nunca acessar módulos internos do WhatsApp Web (webpack, `window.Store`, wa-js e afins).
- Seletores do WhatsApp Web só no módulo de seletores (sessão 0.2).
- Nada é enviado sem o usuário apertar Enter (até o épico 4).

## Conversas não lidas (decisão de 2026-12-17)
Abrir uma conversa no WhatsApp Web marca as mensagens como lidas. Com a confirmação de leitura desligada, os tiques azuis só aparecem em grupos (onde o WhatsApp os manda mesmo assim); de todo jeito, a conversa sai da lista de não lidas, o que já é um efeito visível.
- Por padrão o assistente **não abre** conversas não lidas: `list_chats` e `triage_unread` usam só o que a lista mostra (nome, prévia, hora, contagem, menção).
- Abrir uma conversa não lida exige **autorização explícita** do usuário para aquela conversa (a tool recebe um parâmetro como `allowUnread: true`, e o Claude só o passa quando o usuário pediu). Sem isso, `open_chat`/`read_messages` numa conversa com o emblema de não lidas devolvem erro `CHAT_UNREAD`.
- Depois de ler uma conversa que estava não lida, se ela **não foi respondida**, a extensão a marca como não lida de novo, como uma pessoa faria (menu da conversa na lista → "Marcar como não lida").
