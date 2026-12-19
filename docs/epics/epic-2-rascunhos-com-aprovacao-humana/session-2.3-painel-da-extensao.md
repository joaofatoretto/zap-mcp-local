---
status: done
priority: P2
estimate: M
depends_on: [session-2.1]
order: 4
done_at: 2026-12-19T02:15:56-03:00
---
# Sessão 2.3 — Painel da extensão

## Objetivo
Um painel lateral da extensão mostra o status da conexão e a fila de rascunhos, com aceitar, editar e descartar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Status da conexão.** Conectado, desconectado, token inválido.
- [x] **T2 — Fila de rascunhos.** Lista de rascunhos propostos pelo Claude por conversa.
- [x] **T3 — Aceitar, editar, descartar.** Aceitar coloca o texto na caixa da conversa; o envio continua manual.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Sessão feita (subcoordenador, execução autônoma): T1–T3 prontas e conferidas ao vivo na conversa consigo mesmo; em review.**

**Critérios de aceite definidos (as seções Detalhes e Pronto quando estavam vazias):**
- T1: o painel mostra Conectado, Desconectado (tentando de novo / conectando) e Token inválido (a bridge fechou com 4001), mais Sem token (link para as opções) e Substituída; o status chega do service worker por `chrome.storage.session` e muda sozinho; sem conexão o Aceitar fica desabilitado e diz por quê.
- T2: o Claude propõe por uma tool nova do MCP, `propose_draft`, com as mesmas regras de texto e de quote do `draft_reply`; nada é aberto, digitado nem enviado; a fila guarda um rascunho por conversa (uma proposta nova substitui), no máximo 20, só em memória (`chrome.storage.session`), sem o texto em log nenhum; o painel lista conversa, citação, hora e texto.
- T3: aceitar põe o texto na caixa pelo mesmo fluxo do `draft_reply` (digitação humana), passando pelo limite de ritmo e pelo log de auditoria da sessão 2.2 como qualquer ação; conversa com não lidas é recusada (`CHAT_UNREAD`, nada aberto) e o painel diz ao usuário para abri-la ele mesmo; editar e descartar são locais; nada é enviado; todo conteúdo no painel é texto (nunca HTML).
- Checagens: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz verdes; screenshots do painel num Chromium headless próprio; teste ao vivo só na conversa consigo mesmo (propor, aceitar, conferir, limpar), sem mudar mais nada no WhatsApp.

**Feito:**
- `@zap/shared`: contrato da fila (métodos `propose_draft`, `list_drafts`, `accept_draft`, `discard_draft`, fora da contagem do limite; `DRAFT_QUEUE_FULL`, `DRAFT_NOT_FOUND`; mensagens `accept_draft` e `accept_draft_result` no WebSocket; `FLOW_STEPS_BY_TOOL` com `accept_draft` 4 e `propose_draft` 1) e `runDraftFlow` (`draftflow.ts`), o fluxo do rascunho tirado do `draft_reply` (abrir, citar, digitar, cancelar a citação nossa se a digitação falhar sem digitar), agora usado pelo MCP e pela bridge.
- MCP: `draft_reply` passa a usar o `runDraftFlow` (saída idêntica: nenhuma expectativa antiga mudou); tool nova `propose_draft` (resposta delimitada como não confiável, notas de que só entrou na fila e de que o usuário decide); regra 2 das instruções do servidor cita o `propose_draft`.
- Bridge: o miolo do `/rpc` virou `dispatch` (conexão, limite, extensão); o aceite chega pelo WebSocket e roda o `runDraftFlow` com cada passo pelo `dispatch` (`X-Zap-Tool` `accept_draft`, um `X-Zap-Call` por aceite) e uma linha de auditoria por passo; um aceite por vez; o log da bridge só diz "aceite do painel: ok" ou o código.
- Extensão: `Connection` publica o status e manda e espera o aceite (prazo de 150 s, falha na queda da conexão); fila em `drafts.ts`; métodos da fila no service worker, sem aba; painel (`panel.html`, `panel.ts`, `panelview.ts`, claro e escuro) aberto pelo ícone; mensagens do painel só de páginas da extensão sem `sender.tab` e com a URL do painel (`panelapi.ts`). Manifest: permissão nova `sidePanel`, `action` só com título e `side_panel`.
- Docs: `arquitetura.md` (seção nova do painel, limite de ritmo, protocolo), README em inglês e em pt-BR (tool `propose_draft`, painel, fila só em memória).
- Trabalho dividido entre dois implementadores (bridge + MCP + fluxo; extensão + painel); revisei os dois diffs, rodei as checagens e fiz os testes ao vivo.

**Decisões:**
- A fila fica na extensão, em `chrome.storage.session` (some quando o Chrome fecha): é texto tipo mensagem, então não vai para o disco nem para o repositório.
- O aceite é orquestrado pela bridge (onde já estão o limite de ritmo e a auditoria), com o mesmo `runDraftFlow` do MCP, em vez de uma cópia do fluxo.
- Conversa com não lidas: o aceite recusa (não pergunta). O usuário abre e lê a conversa ele mesmo e aceita de novo; assim o painel nunca abre conversa não lida e não precisa da remarcação da sessão 1.4.
- `propose_draft` e os outros métodos da fila não contam no limite (não agem no WhatsApp); a fila tem teto de 20. Os passos do aceite contam.
- `list_drafts`, `accept_draft` e `discard_draft` existem só na bridge, para o teste manual (não são tools do MCP); o `accept_draft` não dá poder novo, porque o `type_draft` já é método da bridge.

**Desvios:** nenhum fora do escopo; a refatoração do `draft_reply` para o `runDraftFlow` foi para não duplicar um fluxo de segurança.

**Evidência (só contagens):**
- Na raiz, `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 60, bridge 75, extension 549, mcp 125 testes, todos passando; typecheck sem erros.
- 13 screenshots do painel (Chromium headless próprio, dados inventados) no scratchpad: conectado com 3 rascunhos, editando, aceitando, descartar, desconectado, token inválido, sem token, fila vazia, XSS, e tema escuro.
- Ao vivo: a bridge foi reiniciada com o código novo e a extensão reinstalada com `deploy:win`; `list_drafts` deu `sidePanel: true` (a permissão nova pegou sem abrir chrome://extensions). Na conversa consigo mesmo, pelo MCP de verdade (stdio, `dist/`): `propose_draft` (delimitado, nota "nada foi aberto, digitado nem enviado", fila 1), uma segunda proposta (substituiu, fila 1), `accept_draft` digitou em cerca de 7 s com `verified: true` e a fila ficou vazia; mensagens na conversa antes e depois: 1 e 1 (nada enviado); `clear_draft` com o texto exato: `cleared: true` (a caixa tinha exatamente o rascunho; nada ficou para trás); terceira proposta descartada (`discarded`; de novo: `DRAFT_NOT_FOUND`). Auditoria: 2 linhas do aceite (`open_chat` start, `type_draft` continuation) com a mesma `call` e `tool` `accept_draft`, 3 linhas de `propose_draft`, e nenhum texto de rascunho no arquivo. Conversa aberta (hash) igual do começo ao fim; não lidas nas 30 primeiras conversas: 14 conversas e 66 mensagens antes e depois, mesmo hash. Nenhuma conversa não lida foi aberta.
- Privacidade: diff inteiro e arquivos novos comparados com 717 palavras de nomes e prévias de 80 conversas e com o nome da conversa consigo mesmo: 148 coincidências, 145 já no repositório e 3 palavras comuns (uma era "solid" do CSS); 7 sequências de dígitos, nenhuma igual a um telefone da lista; sem token nem usuário do Windows.

### Pendências
- Aceite em conversa com não lidas, `DRAFT_EXISTS` e `RATE_LIMITED` pelo painel só foram testados com testes automáticos (ao vivo só valia a conversa consigo mesmo).
- O aceite com `quote` ao vivo não foi exercitado (coberto por testes do `runDraftFlow` e da bridge).
- Editar um rascunho que falhou limpa o aviso de "confira a caixa" (volta a pendente; o `DRAFT_EXISTS` ainda protege a caixa).
- O `draft_reply` continua sem remarcar como não lida (pendência da sessão 1.4).

### Para o usuário
- Abrir o painel: clique no ícone do Zap na barra do Chrome (se não aparecer, fixe-o pelo ícone de quebra-cabeça). Conferir que o status diz Conectado e que a fila está vazia.
- Pedir ao Claude um `propose_draft` curto (texto inventado) na sua conversa consigo mesmo; no painel, conferir o rascunho, testar Editar (salvar e cancelar) e Descartar; propor de novo e Aceitar: o texto deve aparecer na caixa, **sem ser enviado**. Apagar depois.
- Conferir o Token inválido e o Desconectado: com a bridge parada, o painel deve dizer Desconectado; um token errado nas opções deve dar Token inválido.
- A permissão nova `sidePanel` já pegou com o recarregamento automático (`sidePanel: true`); só se o painel não abrir, recarregue a extensão em chrome://extensions.
- Reconecte o servidor `zap` (/mcp) para a tool `propose_draft` aparecer. A bridge foi reiniciada com o código novo. Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T1–T3 aceitas; sessão em review.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 60, bridge 75, extension 549, mcp 125 testes, todos passando; typecheck sem erros.
- Vi as capturas do painel (tema claro e escuro, dados inventados): status, fila com Aceitar/Editar/Descartar, aviso de conversa não lida, validação na edição.
- Procurei no código da extensão `innerHTML`, `insertAdjacentHTML`, `outerHTML` e `document.write`: nenhum; o conteúdo entra como texto.
- O aceite passa pelo mesmo fluxo do `draft_reply` (agora compartilhado em `shared/src/draftflow.ts`), pelo limite de ritmo e pelo log de auditoria; conversa com não lidas recusa sem abrir. A fila fica em `chrome.storage.session` (some quando o Chrome fecha), nunca em log.
- A bridge foi reiniciada com o código novo (parei a tarefa anterior a pedido do subcoordenador).
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows, o usuário e tokens; só números inventados dos testes.
- Fica para o usuário: abrir o painel no Chrome dele e testar Aceitar, Editar e Descartar; reconectar o /mcp para a tool `propose_draft` aparecer.

### 2026-12-19 — Claude

**Testes ao vivo que faltavam (pedido do usuário, pelo coordenador; subagente de testes; nenhum código mudou).** Bridge com o código de f21d6c7; `propose_draft` pelo MCP de verdade (stdio, dist/); `accept_draft`, `list_drafts`, `discard_draft`, `clear_draft` e `cancel_quote` pela bridge. Só contagens.

- **Conversa com não lidas** (1 a 1 do topo com 1 não lida): `propose_draft` entrou na fila (1), resposta delimitada, nota "nada foi aberto, digitado nem enviado"; `accept_draft`: `lastAccept` `CHAT_UNREAD`, rascunho `failed`; conversa aberta (hash) e contagens do topo iguais: nada aberto. Descartado.
- **Aceite com `quote` na conversa consigo mesmo:** proposta com `quote` na mensagem dela; aceite: `quote_message` 3,9 s e `type_draft` 20,9 s, `verified: true`; faixa de citação e texto na caixa conferidos pela sonda do `footer`; `clear_draft` com o texto exato: `cleared`; `cancel_quote`: `cancelled`; mensagens na conversa: 1 antes e 1 depois (nada enviado). A aba do WhatsApp foi para o segundo plano às 04:06:28Z sem ação nossa (o usuário trocou de janela), então este aceite rodou com a aba escondida.
- **`DRAFT_EXISTS`:** texto posto antes na caixa com `type_draft` (28 caracteres, `verified`); proposta e aceite (aba visível de novo): `lastAccept` `DRAFT_EXISTS`, `failed`; `clear_draft` com o texto exato do primeiro deu `cleared` (a caixa estava intacta); descartado; fila vazia no fim.
- **`RATE_LIMITED`:** bridge reiniciada com `ZAP_RATE_PER_MINUTE=6`. Primeira tentativa: com 1 ação na janela, os `list_chats` sem `X-Zap-Tool` foram recusados (reservam `FLOW_RESERVE` = 6, como projetado), mas o aceite (reserva 4) passou e digitou `verified` na conversa consigo mesmo; limpo com `clear_draft` exato. Segunda tentativa com a janela cheia: aceite com `lastAccept` `RATE_LIMITED`, `failed`, 0 trechos de texto na caixa, conversa aberta igual; descartado. Bridge com os limites padrão de volta depois.
- Conversa aberta e não lidas do topo iguais antes e depois de cada ação, exceto 1 mensagem real que chegou numa conversa 1 a 1 do topo às 04:08–04:09Z (não aberta por nós; pausa de 2,5 min e estado estável antes de seguir).

**Não testado:** o painel em si (cliques do usuário em Aceitar, Editar, Descartar), que fica com o usuário.

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma de 2026-12-19: aceita para esta execução (libera a sessão 4.1); segue em review.**

- Numa worktree limpa no commit b5a4d6f: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes (shared 60, bridge 75, extension 549, mcp 125).
- Conferi que a extensão não usa `innerHTML`, `outerHTML` nem `insertAdjacentHTML` (o painel só põe texto), que `isPanelSender` só aceita mensagens da própria extensão fora de abas e com a URL do `panel.html`, e que o aceite recusa conversa com não lidas (`CHAT_UNREAD` em `draft.ts`, tratado em `drafts.ts`).
- O clique de verdade em Aceitar, Editar e Descartar no painel continua com o usuário (Para o usuário acima).
