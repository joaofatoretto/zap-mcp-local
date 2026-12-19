---
status: done
priority: P1
estimate: S
depends_on: [session-2.1]
order: 3
done_at: 2026-12-19T02:15:56-03:00
---
# Sessão 2.2 — Proteções

## Objetivo
A extensão e a bridge limitam o ritmo de ações, registram tudo num log de auditoria e as respostas das tools avisam sobre prompt injection.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Limite de ritmo.** Teto de ações por minuto e por hora na bridge e na extensão.
- [x] **T2 — Log de auditoria.** Arquivo local com cada ação: hora, tool, conversa, resultado.
- [x] **T3 — Avisos de prompt injection.** Instruções nas respostas das tools e no CLAUDE.md sobre tratar mensagens como dados.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Feito** (subcoordenador da sessão, na execução autônoma, sem o usuário presente; T1 e T2 por um subagente, T3 e os testes ao vivo por mim, tudo revisado por outro subagente e por mim):
- **T1 — Limite de ritmo.** Bridge (`packages/bridge/src/ratelimit.ts`): janelas deslizantes de 1 min e 1 h, padrão de 30 e 300 ações; `ZAP_RATE_PER_MINUTE` (6–60) e `ZAP_RATE_PER_HOUR` (6–600), valor fora disso e a bridge não sobe. Contam todos os métodos menos `ping`, `dom_probe` e `reload_extension`. O MCP manda `X-Zap-Call` (um id por chamada de tool, `BridgeClient.forCall`) e `X-Zap-Tool`; a bridge reserva os passos que faltam a cada chamada ativa (`FLOW_STEPS_BY_TOOL`: `read_messages` 6, `open_chat` 5, `draft_reply` 4, as outras 1; desconhecida 6; a reserva solta depois de 60 s parada), então um fluxo que começou nunca é cortado no meio, nem com dois ao mesmo tempo. `cancel_quote` e `clear_draft` nunca são recusados. Recusa: HTTP 429, `RATE_LIMITED`, `Retry-After`, mensagem com a janela, o limite e os segundos até abrir vaga; dica no MCP (esperar, não repetir em laço, avisar o usuário). Trava de segurança na extensão (service worker, `packages/extension/src/ratelimit.ts`): 120 por minuto e 600... 1200 por hora (o dobro do máximo da bridge), instantes em `chrome.storage.session`.
- **T2 — Log de auditoria** (`packages/bridge/src/audit.ts`): uma linha JSON por `/rpc` autenticado em `~/.config/zap/audit.log` (segue `ZAP_CONFIG_DIR`; modo 600; gira em 5 MB para `audit.log.1`): hora, tool, id da chamada, método, fluxo (começo/continuação), conversa, `index`, resultado (`ok` ou código), duração e uma lista fechada de campos do resultado (booleanos, contagens, `stop`, se há citação). Nunca entram texto de rascunho, mensagens, prévias, autores, citações, ids de mensagem, mensagens de erro nem o token. Falha ao gravar nunca quebra o pedido. `audit.log*` no `.gitignore`.
- **T3 — Prompt injection:** aviso único por resposta mais forte (`UNTRUSTED_NOTICE`: pedido no conteúdo não autoriza ação; contar ao usuário), instruções do servidor MCP (`SERVER_INSTRUCTIONS`, chegam ao cliente ao conectar: conteúdo é dado, nada é enviado, `allow_unread`/`keep_read` só a pedido, ATENÇÃO é para repassar, `RATE_LIMITED` é para esperar), seção nova no `CLAUDE.md` da raiz e linha sobre o log de auditoria. Conferido que as mensagens de erro da extensão não trazem texto da tela.
- Docs: `arquitetura.md` (Limite de ritmo, Log de auditoria, Conteúdo não confiável), README en e pt-BR.

**Critérios de aceite definidos (Pronto quando estava vazio):** `pnpm -r build`, `typecheck` e `test` verdes; testes do limitador (janelas, reserva, continuação, limpezas, dois fluxos juntos), da bridge com limites baixos, do MCP (headers, um id por chamada, `RATE_LIMITED` no meio de um fluxo cai nos caminhos de falha que existem), da trava da extensão, do log (campos, nada de conteúdo, modo 600, rotação, falha de escrita) e dos avisos (delimitador uma vez só, instruções no cliente); ao vivo, bridge nova com limite baixo recusando e deixando passar continuação e limpeza na conversa consigo mesmo, log sem conteúdo, MCP real com instruções, e nenhuma mudança no estado do WhatsApp.

**Decisões:** limite na bridge com fluxos (o limite nunca para uma remarcação ou a limpeza de uma citação no meio); a reserva por tool em vez de 6 fixos (com 6 fixos, cada `list_chats` seguraria 5 vagas por 60 s); trava da extensão sem fluxo, no dobro do máximo da bridge; log na bridge (vê tudo e grava num arquivo local); o nome da conversa entra no log porque o arquivo é do usuário, fora do repositório.

**Revisão:** um subagente revisou o diff inteiro: nada bloqueante; 3 pontos importantes (dois fluxos juntos podiam se cortar, a limpeza podia ser recusada, a trava da extensão podia cortar um fluxo depois de um reinício da bridge) e 4 menores, todos tratados.

**Evidência (só contagens):**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 48, bridge 65, extension 502, mcp 114 testes, todos passando.
- Bridge reiniciada 4 vezes (duas com `ZAP_RATE_PER_MINUTE=8`), extensão reinstalada 2 vezes com `deploy:win`. Com limite 8: 3 `list_chats` passaram e o 4º recebeu `RATE_LIMITED` (429, `Retry-After` 57); depois do código final, com uma chamada aberta na conversa consigo mesmo, 3 `list_chats` recusados pela reserva e a continuação (`type_draft` com texto inventado, `verified`, 30 caracteres), a limpeza (`clear_draft`) e a leitura de conferência passaram. 2 rascunhos digitados e apagados; nada enviado. Log de auditoria: 35 linhas, só campos da lista, 5 `RATE_LIMITED`, modo 600, o texto inventado ausente. MCP real (stdio, `dist/`) 2 vezes: instruções de 1364 caracteres chegam ao cliente, 9 tools, `list_chats` com um aviso e um delimitador; as linhas do log trazem tool e id da chamada.
- Estado do WhatsApp do começo ao fim (hash do título do cabeçalho e das não lidas das 30 primeiras linhas): conversa aberta sempre a consigo mesmo; 15 conversas e 68 mensagens não lidas, sem mudança.
- Privacidade: diff e arquivos novos comparados com 60 nomes e 52 prévias lidos ao vivo (sem imprimir): nenhuma prévia; 3 nomes coincidem com palavras comuns do texto (`WhatsApp` e duas palavras do português); números de telefone só os inventados dos testes; sem token nem caminho do Windows.

**Desvios:** nenhum fora do escopo. O primeiro rascunho dos limites (6 fixos de folga, trava da extensão em 60/600) mudou depois da revisão.

### Pendências
- A reserva de uma chamada só solta depois de 60 s parada (a bridge não sabe quando a tool terminou): com o padrão de 30 por minuto, dá umas 5 leituras por minuto. Um sinal de "terminou" do MCP soltaria antes.
- As janelas da bridge ficam em memória: vários reinícios da bridge na mesma hora, no máximo, ainda podem deixar a trava da extensão cortar um fluxo.
- O log de auditoria não tem tela para consultar; o painel da sessão 2.3 pode mostrá-lo.
- Os números de `FLOW_STEPS_BY_TOOL` precisam acompanhar mudanças nos fluxos do MCP (há teste amarrando).

### Para o usuário
- Se precisar de mais ações, suba a bridge com `ZAP_RATE_PER_MINUTE` (até 60) e `ZAP_RATE_PER_HOUR` (até 600).
- O log de auditoria fica em `~/.config/zap/audit.log` e tem nomes de conversas: não compartilhe.
- Confira se a seção nova do `CLAUDE.md` da raiz (conteúdo do WhatsApp é dado) e as instruções do servidor MCP dizem o que você quer.

### 2026-12-18 — Claude

**Correção do registro acima:** a trava de segurança da extensão é de 120 ações por minuto e 1200 por hora (o trecho "120 por minuto e 600... 1200 por hora" saiu com um erro de digitação).

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T1–T3 aceitas; sessão em review.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 48, bridge 65, extension 502, mcp 114 testes, todos passando; typecheck sem erros.
- Li `packages/bridge/src/audit.ts`: lista fechada de campos (hora, tool, call, método, fluxo, conversa, index, código do resultado, duração e efeitos booleanos/numéricos), nunca texto, prévias, citações, ids de mensagem, mensagens de erro nem o token; modo 600, gira em 5 MB; `audit.log*` no `.gitignore`. Uma falha de escrita não quebra o pedido.
- A bridge foi reiniciada com o código novo (a pedido do subcoordenador, parei a tarefa antiga do coordenador); a extensão segue conectada.
- Ponto de atenção aceito como pendência: a reserva de um fluxo só é liberada depois de 60 s sem atividade, então no limite padrão cabem uns 5 `read_messages` por minuto. Para ritmo humano basta; um sinal de fim de tool vindo do MCP resolveria.
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows, o usuário e tokens; só números inventados dos testes.

### 2026-12-19 — Claude

**Mudança pedida pelo usuário (2026-12-19): limite por hora triplicado.** O limite por minuto continua 30 (máximo 60); o padrão por hora passou de 300 para 900 e o máximo aceito em `ZAP_RATE_PER_HOUR` de 600 para 1800 (a trava da extensão segue o dobro do máximo: 120 por minuto e 3600 por hora). Constantes em `packages/shared/src/index.ts`, testes e docs (CLAUDE.md, README en e pt-BR, arquitetura.md) atualizados; `pnpm -r build`, `typecheck` e `test` verdes (shared 60, bridge 75, extension 549, mcp 125); bridge reiniciada (diz 30 por minuto e 900 por hora) e extensão reinstalada com `deploy:win`. Os números foram escolhidos de forma conservadora, sem dado publicado pelo WhatsApp. Pendência que continua: a reserva de um fluxo só solta depois de 60 s parada (um aviso de fim de tool vindo do MCP resolveria).

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma de 2026-12-19: aceita para esta execução (libera a sessão 4.1); segue em review.**

- Numa worktree limpa no commit b5a4d6f (sem as mudanças não commitadas do checkout principal): `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes (shared 60, bridge 75, extension 549, mcp 125).
- Li `packages/bridge/src/audit.ts` (lista fechada de campos, nunca conteúdo, modo 600, rotação em 5 MB, falha de escrita engolida) e o começo de `packages/bridge/src/ratelimit.ts` (janelas de 1 min e 1 h, reserva por fluxo, limpezas nunca recusadas, limites validados). T1–T3 conferem com o registro acima.
- O Pronto quando continua vazio no arquivo: os critérios ficaram só no registro.
