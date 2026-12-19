---
status: review
priority: P3
estimate: M
depends_on: [session-2.2, session-2.3]
assignee: claude
---
# Sessão 4.1 — Fila de envios aprovados

## Objetivo
Mensagens aprovadas pelo usuário saem de uma fila com intervalo humano, só para conversas que já existem, com teto diário rígido.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Fila e aprovação.** Cada envio precisa de aprovação explícita no painel.
- [x] **T2 — Envio com intervalo.** Enter simulado só para itens aprovados, com intervalos aleatórios.
- [x] **T3 — Tetos e regras.** Teto diário, só conversas existentes, parar ao primeiro erro.
- [ ] **T4 — Testes.** Fixtures e teste manual com um contato de confiança.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

**Início (subcoordenador, execução autônoma; worktree `.claude/worktrees/session-4-1`, branch `worktree-session-4-1`).** Dependências 2.2 e 2.3 em review, aceitas pelo coordenador para esta execução. Detalhes e Pronto quando estavam vazios: critérios definidos aqui antes de implementar.

**Desenho:** o envio reaproveita a fila de rascunhos da 2.3. O Claude só propõe (`propose_draft`, sem tool nova de envio); no painel, um rascunho pendente ganha "Enviar…" com uma confirmação (dois cliques do usuário). O aprovado sai da fila de rascunhos e vai para a fila de envios do service worker (`chrome.storage.session`, só memória). Um agendador no service worker manda à bridge um aprovado por vez (`send_approved`, WebSocket) com um bilhete de uso único criado na hora; a bridge roda o fluxo do rascunho (`runDraftFlow`: `open_chat` sem `allowUnread`, `quote_message`, `type_draft`) e depois `send_draft {chat, ticket}`, cada passo pelo limite de ritmo e pelo log de auditoria (`X-Zap-Tool` `send_approved`). O service worker só repassa o `send_draft` ao content script se o bilhete for o do envio em andamento (aprovado no painel), a conversa conferir e o teto diário não tiver sido atingido; o texto vem da fila da extensão, nunca dos parâmetros. O content script confere conversa, caixa e citação e só então simula o Enter.

### Critérios de aceite
- **T1 — Fila e aprovação.** Só o painel aprova: mensagens `zap:panel:approve_send` (e cancelar, descartar, retomar) só de `isPanelSender`; nenhum método da bridge, tool do MCP nem mensagem de content script aprova ou dispara envio. A aprovação leva o texto que o painel mostrou e só vale se for idêntico ao da fila (uma proposta nova no meio não é aprovada no lugar). Aprovado fica congelado: o `propose_draft` não o substitui. Fila de envios com no máximo 20, cancelar (volta para os rascunhos) e descartar antes de sair. Painel: confirmação explícita antes de aprovar, lista de aprovados com estado, contagem do dia, tudo só por `textContent`.
- **T2 — Envio com intervalo.** Enter simulado só no `send_draft`, num módulo próprio do content script, logo depois de conferir que o cabeçalho é a conversa, que a caixa tem exatamente o texto aprovado (e a citação esperada, ou nenhuma) e que não há não lidas abaixo; confirmação depois (caixa vazia e mensagem nova enviada). Um envio por vez; intervalos aleatórios entre envios (primeiro com espera curta, depois de 30 a 90 s entre um e outro). Nenhum outro arquivo da extensão dispara tecla Enter (teste lendo o código).
- **T3 — Tetos e regras.** Teto diário rígido (20 por dia, contado no service worker em `chrome.storage.local`, só a data e o número), conferido no ponto em que o `send_draft` é autorizado. Só conversas que já existem (o `open_chat` da lista, sem pesquisa nem número digitado; nunca abre conversa não lida). Qualquer erro para a fila inteira (`halted`) até o usuário clicar em Retomar no painel. `/rpc` com `send_draft` é recusado pela bridge (só o fluxo interno o usa). Limite de ritmo (`send_approved` 5 passos) e auditoria sem conteúdo nem bilhete (só conversa, resultado e `sent`/`verified`).
- **T4 — Testes.** Testes automáticos de cada camada (fila e agendador com relógio e sorteio injetados, autorização do bilhete e teto, fluxo `runSendFlow`, bridge com WebSocket falso, content script com fixture do DOM, painel com dados inventados) e o roteiro do teste manual com um contato de confiança para o usuário (nada é enviado ao vivo nesta execução).

### Pronto quando
- Na worktree: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes, com os testes novos da fila de envios.
- Revisão de segurança independente do caminho de aprovação e envio, sem achado aberto.
- Screenshots do painel (Chromium headless próprio, dados inventados) no scratchpad.
- Diff conferido contra dados do WhatsApp do usuário; nenhum envio ao vivo.

### 2026-12-19 — Claude

**Andamento (subcoordenador).** Contrato no `@zap/shared` (códigos `SEND_*`, métodos `send_draft` e `list_sends`, mensagens `send_approved`/`send_approved_result`, `runSendFlow`) escrito por mim; três implementadores em paralelo na worktree: A (testes do shared, bridge, textos do MCP), B (fila de envios `sends.ts`, service worker, painel), C (`send.ts`, o Enter no content script). Primeira rodada: build, typecheck e testes verdes (shared 81, bridge 92, extension 651, mcp 126). Revisão de segurança independente: nenhum caminho para o Claude, a bridge ou uma página aprovar ou disparar envio; pediu mudanças: (alto) conversa já aberta com não lidas ou mensagem nova durante o fluxo não era detectada; (médio) a confirmação não mostrava o texto inteiro; (médio) o `send_draft` podia cair numa segunda aba e dizer "nada foi enviado"; (baixo) aprovação sem validade, falha ao guardar `sending`, contagem antes de achar a aba. Correções em andamento (B e C).

### 2026-12-19 — Claude

**Sessão feita (subcoordenador, execução autônoma): T1–T3 prontas e conferidas; T4 com a parte automática pronta e o teste manual com um contato de confiança entregue ao usuário (fica desmarcada só por ele); em review.** Branch `worktree-session-4-1` (worktree `.claude/worktrees/session-4-1`), commit 4636690, rebaseado em main (373ef0d) com dois conflitos resolvidos à mão: a lista de booleanos do `audit.ts` (ficaram os da 1.3/1.4 e o `sent`) e as seções novas do `docs/arquitetura.md` (Banco local da 3.1 e Envio aprovado, as duas). Nada foi enviado ao vivo; bridge, extensão e aba do WhatsApp não foram tocadas.

**Feito:**
- `@zap/shared`: códigos `SEND_*`, métodos `send_draft` e `list_sends` (este fora da contagem), mensagens `send_approved`/`send_approved_result`, constantes (`SEND_DAILY_CAP` 20, espera 5–15 s, intervalo 30–90 s, `SEND_APPROVAL_TTL_MS` 60 min), `FLOW_STEPS_BY_TOOL.send_approved` 5 e `runSendFlow` (`sendflow.ts`: o fluxo do rascunho sem `allowUnread` e, só se a caixa conferiu, `send_draft` com o bilhete; qualquer erro do `send_draft` que não seja recusa conhecida antes do Enter vale como "não dá para saber se saiu").
- Bridge: `send_approved` pelo WebSocket roda o `runSendFlow` com cada passo pelo limite de ritmo e pela auditoria (`X-Zap-Tool` `send_approved`, sem texto nem bilhete; `sent` no outcome), um fluxo do painel por vez com o aceite, passos só para a conexão que pediu; o `/rpc` recusa `send_draft` (403).
- Extensão: fila de envios `sends.ts` (aprovação só com o texto idêntico ao mostrado, bilhete de uso único em memória, teto contado e guardado antes de liberar, parada no primeiro erro, retomar, cancelar e descartar, validade da aprovação, falha fechada); `handleRequest` autoriza o `send_draft` depois de achar a aba e da trava, manda o texto da fila e só a uma aba; `send.ts` confere conversa, caixa, citação, não lidas (botão e linha da lista) e a última mensagem anotada pelo `type_draft` (`baseline.ts`), de novo sem `await` antes do Enter, e só então dispara keydown/keyup de Enter (único Enter da extensão, teste de código-fonte); painel com "Enviar…" e confirmação com o texto inteiro, contagem e avisos (link, linhas em branco), seção Envios aprovados, contagem do dia, faixas de parada e teto. O service worker só reinicia a conexão quando token ou porta mudam.
- MCP: nenhuma tool nova; textos do `propose_draft` e a regra 2 das instruções dizem que só o usuário aprova envio no painel.
- Docs: `arquitetura.md` (seção Envio aprovado, protocolo, limite e auditoria), `dom-map.md` (o passo do Enter, ainda não conferido ao vivo), READMEs em inglês e pt-BR.

**Decisões:**
- Reaproveitar a fila de rascunhos da 2.3 (sem tool nova de envio): o Claude propõe, o usuário escolhe pôr na caixa ou aprovar o envio.
- A aprovação mora no service worker e só vem do painel (`isPanelSender`); o bilhete prende o `send_draft` ao envio aprovado em andamento, então nem a bridge nem quem tem o token consegue apertar Enter; a bridge ainda recusa o `send_draft` do `/rpc` (defesa em profundidade).
- Teto rígido no ponto de autorização, persistido no `chrome.storage.local` (só data e número); aprovação vence em 60 min ou na virada do dia (nada sai horas depois nem à meia-noite).
- Item que falhou nunca sai sozinho: volta aos rascunhos e o usuário aprova de novo.

**Revisão:** três implementadores (A: shared/bridge/MCP; B: fila, service worker e painel; C: `send.ts`); li os diffs e o código novo e rodei as checagens. Revisão de segurança independente: nenhum caminho para o Claude, a bridge, uma página ou uma mensagem repetida aprovar ou disparar envio; achou 1 alto (conversa já aberta com não lidas ou mensagem nova no meio do fluxo), 2 médios (confirmação sem o texto inteiro; queda de aba podia levar o `send_draft` a outra aba e dizer "nada foi enviado") e 3 baixos; todos corrigidos e conferidos na segunda rodada ("aprovar com ajustes"); os ajustes pedidos (textos do painel sobre o teto e a validade, avisos contra brancos invisíveis e domínio solto, frase do doc) eu mesmo fiz.

**Evidência (só contagens):** depois do rebase, na worktree, `pnpm -r build` e `pnpm -r typecheck` sem erros e `pnpm -r test` verde: shared 82, bridge 92, extension 693, mcp 205. Testes novos: `sendflow.test.ts` 12, `bridge/test/send.test.ts` 17, `sends.test.ts`, `send.test.ts` 75 e os acrescentados em drafts, connection, logic, panelapi, panel e protocol. 12 screenshots do painel (Chromium headless, dados inventados, claro e escuro) no scratchpad da sessão. Privacidade: diff e arquivos novos sem telefones (só números de teste e datas), sem token, sem caminhos do Windows; nomes só inventados (Ana Exemplo, Bruno Exemplo, Fulana Teste e afins).

### Pendências
- O Enter sintético nunca foi conferido no WhatsApp real: se o WhatsApp não o tratar, a caixa não esvazia, dá `SEND_NOT_CONFIRMED` e a fila para (falha segura); a saída seria um follow-up (clicar no botão de enviar).
- Anexo ou prévia de mídia pendente na caixa não é detectado (não há seletor); a confirmar ao vivo.
- Janelas que sobram: mensagem que chega entre o `open_chat` e o começo da digitação com a aba em foco; conversa já aberta com não lidas cuja linha não está montada na lista. Opção: anotar a linha de base no `open_chat` ou pular o atalho "já aberta" no envio.
- A citação pendente é conferida (presença e estabilidade), mas não comparada com a mensagem aprovada no momento do Enter (o `quote_message` já conferiu).
- Texto com formatação do WhatsApp (`*negrito*`) pode sair como `verified: false` e parar a fila (confira a conversa).
- A ligação do agendador em `background.ts` não tem teste de unidade (só os módulos puros).
- Merge: o checkout principal tinha mudanças não commitadas em arquivos que esta branch também muda (README, `audit.ts`, `tools.ts`, `shared/src/index.ts`, entre outros); conferir antes do `merge --ff-only`.

### Para o usuário
- Depois do merge: `pnpm build`, reiniciar a bridge, `pnpm --filter @zap/extension deploy:win` (sem permissão nova) e reconectar o `/mcp`.
- Teste manual com um contato de confiança (que saiba do teste), numa conversa que já existe e sem não lidas, com a aba do WhatsApp visível: peça ao Claude um `propose_draft` curto para ele; no painel, "Enviar…", confira o texto inteiro e a contagem, "Voltar"; de novo "Enviar…" e "Confirmar envio". Espere "Sai em ~N s", "Enviando…" e "Mensagem enviada para …"; confira no WhatsApp que a mensagem saiu uma vez só, igual ao aprovado, e que o painel diz "Hoje: 1 de 20". Se a caixa ficar com o texto e o painel disser que não deu para confirmar, apague o texto e avise (o Enter sintético não pegou).
- Cancelar: aprove outra e clique em "Cancelar envio" antes de sair; ela volta aos rascunhos e nada sai.
- Parada: aprove um envio para uma conversa com não lidas; deve falhar com "mensagens não lidas; nada foi enviado", parar a fila e não abrir a conversa; depois "Retomar envios".
- Opcional: duas aprovações seguidas para ver o intervalo de 30 a 90 s entre elas.
- No `~/.config/zap/audit.log`, as linhas do envio têm `tool` `send_approved` e o `send_draft` com `sent`, sem texto (não compartilhe o arquivo: tem nomes de conversas).
- Se tudo der certo, marque a T4.

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma: aceita; segue em review (só o usuário põe done). T4 fica aberta até o teste manual do usuário.**

- Reexecutei no worktree, depois do rebase sobre `main` (373ef0d): `pnpm -r build` e `pnpm -r typecheck` verdes; `pnpm -r test` verde, shared 82, extensão 693, bridge 92, MCP 205.
- Li o caminho da aprovação ao Enter: o painel só fala com o service worker por `isPanelSender` (`background.ts`); `approve` exige o id e o texto exato do rascunho (`drafts.take`), então uma proposta nova ou uma edição não é aprovada por engano; o agendador (`tick`) cria o bilhete só em memória, marca `sending` e grava antes de mandar `send_approved` pela conexão; o `authorize` queima o bilhete na primeira chamada, confere a conversa, lê e grava a contagem do dia antes de liberar e devolve o texto da fila da extensão (nunca o do RPC); `send_draft` pelo `/rpc` dá 403 antes do limite de ritmo; `list_sends` não traz texto nem bilhete; um teste lê o código e garante que só `send.ts` aperta Enter. O MCP não ganhou tool de envio; as instruções do servidor dizem que o Claude nunca envia nem aprova.
- Conferi o fluxo `runSendFlow`: o Enter só vem depois de um `type_draft` com `verified`; recusas anteriores ao Enter são separadas das falhas em que não dá para saber se saiu (a fila para).
- Integrada em `main` por `git merge --ff-only worktree-session-4-1` (4636690). Nada foi enviado ao vivo nesta execução.
- Para o usuário decidir: o teste manual com um contato de confiança (passos acima) confirma se o Enter simulado envia de fato no WhatsApp Web; se não enviar, a fila para com 'não dá para saber se saiu' e a correção (clicar no botão de enviar) vira sessão nova.
