---
status: done
priority: P1
estimate: M
depends_on: [session-1.3]
assignee: claude
done_at: 2026-12-20T00:51:20-03:00
---
# Sessão 1.5 — Triagem completa e paginada

## Objetivo
A triagem acha todas as não lidas da lista (não só as ~130 primeiras conversas), deixa o Claude pedir as próximas páginas e usa bem os sinais da lista (silenciada); uma leitura sem mensagens diz claramente por quê.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Paginação da triagem.** triage_unread com skip (ou cursor) estável: o Claude pede as próximas N sem repetir nem pular conversas; omitted e notas dizem como continuar.
- [x] **T2 — Filtro Não lidas da lista.** Usar o filtro Não lidas da própria lista do WhatsApp Web como uma pessoa (clique no filtro, rolar, voltar para Tudo no fim) para achar não lidas além das ~130 primeiras; complete passa a valer com a lista filtrada inteira.
- [x] **T3 — Silenciada na lista.** Conferir ao vivo (só leitura) se o ícone de silenciada é detectado nas linhas; corrigir o seletor se não for; é o sinal mais forte de ruído na triagem.
- [x] **T4 — Leitura vazia explicada.** read_messages conta os avisos do sistema da parte lida (notices) e a nota diz se só havia avisos ou se o WhatsApp Web pode não ter as mensagens (ver no celular).
- [x] **T5 — Testes.** Fixtures inventadas do filtro e da paginação; teste ao vivo da triagem paginada e do filtro com a janela visível, sem abrir conversas e com o filtro voltando para Tudo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

**Estado: em andamento (T1–T4 feitas e marcadas; T5 aberta).** Branch `worktree-session-1-5` (worktree `.claude/worktrees/session-1-5`), commit fcfc2f7 sobre e927320. **Rebase em main NÃO feito:** conflito só em `docs/arquitetura.md` (rebase abortado; resolver juntando os dois textos e rodar de novo build/typecheck/test). Parado por falta de tokens, a pedido do usuário.

**Feito:**
- T1 cursor da triagem (`packages/mcp/src/triage.ts`): `cursor`/`nextCursor` = "v1." + uma chave de 6 caracteres por conversa já mostrada (FNV-1a de nome + contagem + prévia); cada página relê a lista e tira as já mostradas (`alreadyShown`). Escolha: cursor de conjunto, nada por posição (sem repetir nem pular com a lista mudando; uma já mostrada só volta com mensagem nova). Máx. 400 chaves.
- T2 filtro "Não lidas" (`packages/extension/src/chatfilter.ts`, `CHAT_FILTER_SELECTORS` e `UNREAD_FILTER_LABELS` em selectors.ts): `list_chats` com `unreadFilter` clica no filtro, lê a lista filtrada (sem `index`), volta ao filtro de antes num finally; recuos `filterFallback` missing/not_applied e `filterRestoreFailed` (ATENÇÃO no MCP). Continuação: `startIndex`/`nextIndex` no list_chats e até 3 passagens no `triage_unread` (`mergeLists`, `passes`); `FLOW_STEPS_BY_TOOL.triage_unread` = 3 (a bridge só usa isso depois de reiniciada com o código novo).
- T3 silenciada: seletor confere (sonda: 2 de 22 linhas com testid e rótulo; list_chats 6 de 121; as 3 silenciadas não lidas vieram com `silenciada`). Sem mudança de código.
- T4 `read_messages` conta `notices` (linhas desenhadas sem balão com texto; o separador "N mensagens não lidas" fica de fora) e `emptyReadNote` diz "só avisos" ou "o WhatsApp Web pode não ter as mensagens; ver no celular".
- Docs: arquitetura.md, dom-map.md (filtros, silenciada, invólucro virtualizado), README en/pt-BR.

**Evidência (só contagens):** pnpm -r build/typecheck/test verdes no commit: shared 82, bridge 92, extension 713 + 1 pulado, mcp 218. Ao vivo (extensão desta branch instalada com deploy:win; bridge do coordenador, sem reiniciar): 140 conversas não lidas na lista filtrada (530 no total); uma leitura de 12 s cobre 73–106; com passagens, 140 de 140 (`complete: true`) em 28–38 s por chamada; 5 páginas com cursor 30+30+30+30+20, `alreadyShown` 30/60/90/120, nenhuma repetida pela chave (2 repetições por nome em outra rodada eram conversas com mensagem nova). Filtro de volta em "Tudo" em todas as chamadas (6 sondas). Janela coberta: o clique no filtro pega; 22 linhas montadas, todas não lidas; 7,6–7,8 s; filtro de volta em "Tudo". read_messages na conversa aberta (lida, sem contagem): 5 mensagens, 0 avisos. Nada foi aberto, lido sem permissão ou marcado; diff conferido contra 422 nomes e prévias lidos (só palavras genéricas).

**Pendências (próximos passos exatos):**
1. Rebase em main (conflito em docs/arquitetura.md), rodar build/typecheck/test, `deploy:win` se a extensão mudou.
2. Teste pulado `packages/extension/test/chatfilter.test.ts` ("lista filtrada maior que uma leitura..."): depois das correções da revisão a 2ª passagem não alcança o `startIndex` no WhatsApp falso (nextIndex some, a 3ª recomeça do topo). Passava antes; ao vivo a continuação funcionou (build anterior às correções). Investigar `skimTo`/`collectChats` e o fake; depois repetir a triagem ao vivo com 140 não lidas.
3. Revisão (subagente) ainda aberta: (a) `waitFilter` deveria exigir que a lista mudou (linhas ou total) quando o topo da lista inteira já é todo não lido; a tentativa quebrou o teste e foi desfeita (comentário no código); (b) `skimTo` que não alcança o alvo faz a passagem terminar `stalled` sem `nextIndex`; (c) homônimas com a mesma contagem e prévia colidem na chave (risco pequeno).
4. Já corrigido depois da revisão (sem teste ao vivo): `triage_unread` reserva 3 passos; recuo `not_applied` com orçamento de 12 s; a conferência final do finally volta ao filtro se um clique atrasado o ligar.
5. T5 só fecha com 2 e 3 resolvidos e um novo teste ao vivo (visível) da triagem com passagens e páginas.

**Para o usuário:** a extensão instalada é a desta branch (antes das correções da revisão); reconecte o `zap` (/mcp) depois do merge para o `triage_unread` com cursor.

### 2026-12-19 — Claude

**Coordenador (2026-12-19), sessão parada por falta de tokens: segue in-progress.** O código está só na branch `worktree-session-1-5` (commit fcfc2f7, sobre e927320), worktree `.claude/worktrees/session-1-5`, **sem merge**. Para continuar numa sessão nova: abrir a worktree (`jarvis session start session-1.5 --preset implement-worktree` reabre), fazer `git rebase main` resolvendo o conflito em `docs/arquitetura.md` (a main ganhou 2.5, 3.x e 4.x desde então), rodar build/typecheck/test, seguir a lista de Pendências acima (teste de continuação pulado em `chatfilter.test.ts`, dois achados da revisão, teste ao vivo da T5), revisar e fazer o merge `--ff-only` na main. A extensão instalada no Chrome agora é a da main (sem o filtro da 1.5).

### 2026-12-19 — Claude

**Subcoordenador (execução autônoma 2026-12-19), retomada.** Rebase em main (ccda711) feito na worktree: conflitos em docs/arquitetura.md, packages/mcp/src/tools.ts, packages/mcp/test/tools.test.ts e packages/shared/src/index.ts resolvidos juntando os dois lados (FLOW_STEPS_BY_TOOL com draft_reply/accept_draft 8, send_approved 5 e triage_unread 3). Commits no branch worktree-session-1-5: 74eda67 (rebase), 722d4cd, dedb8ea, bc587b0, 4b88245.

- Pendência 2 resolvida: causa raiz do teste pulado era 'o.onSkimmed?.(await skimTo(...))' em chatlist.ts: sem onSkimmed o encadeamento opcional não avalia o argumento e o skimTo nunca rodava. skimTo chamado direto; teste de volta sem skip.
- (a) waitFilter só aceita a lista filtrada quando o total (aria-rowcount; sem ele, as linhas) mudou desde antes do clique; o finally espera a lista de antes ser redesenhada. A conferir ao vivo: que o aria-rowcount muda com o filtro.
- (b) continuação que não alcança startIndex devolve nextIndex = startIndex; triage_unread não repete passagem que não avançou.
- (c) chave do cursor: nome, prévia, dia da última mensagem, remetente, mídia e minha (sem a contagem, para a remarcação depois de ler não trazer a conversa de volta). Homônimas iguais em tudo isso ainda colidem (risco aceito).
- Revisão do diff inteiro: nextCursor fora do max_chars e página com conversas mostra ao menos uma (evita laço); junções de repetidas usam os mesmos campos da chave; prazo da chamada filtrada limitado a FILTERED_CALL_DEADLINE_MS (28,5 s) com reserva para a volta ao filtro; stop limit com scanned/nextIndex na última linha; recuos missing/not_applied com outro filtro ligado dão otherFilter, complete false e nota.

**Evidência:** pnpm -r build e typecheck verdes; pnpm -r test: shared 121, bridge 118, extension 814 (nenhum pulado), mcp 412 + 16 pulados (da main). Próximo: deploy:win e teste ao vivo da T5.

### 2026-12-19 — Claude

**Subcoordenador: fechamento (T5) e passagem para review.**

#### Critérios de aceite (as seções Detalhes e Pronto quando estavam vazias)
- T1: triage_unread com cursor/nextCursor: seguir nextCursor até ele sumir mostra cada não lida da lista filtrada uma vez só (nem repetida nem pulada), com o laço terminando; omitted e notas dizem como continuar.
- T2: list_chats com unreadFilter liga o filtro Não lidas com um clique de pessoa, só aceita a lista filtrada quando o total muda, lê sem index, continua por startIndex/nextIndex e volta ao filtro de antes em todos os caminhos (sucesso, recuo, erro); recuos missing/not_applied/otherFilter e filterRestoreFailed com aviso; cada chamada cabe nos 30 s da bridge.
- T3: silenciada detectada nas linhas (conferido ao vivo na primeira rodada).
- T4: read_messages conta notices e o MCP explica a leitura vazia (emptyReadNote).
- T5: fixtures inventadas do filtro e da paginação nos testes; teste ao vivo com a janela visível, sem abrir conversas, filtro de volta em Tudo.

#### Pronto quando
- pnpm -r build, typecheck e test verdes, sem teste pulado da sessão.
- Ao vivo: lista filtrada inteira alcançada (complete true), páginas do cursor sem repetição nem falta contra a lista filtrada, filtro final em Tudo, nada aberto nem marcado.

#### Evidência
- Branch worktree-session-1-5 rebaseado de novo em main d6ead20 (sessões 0.4 e 0.5), rebase limpo. Commits: e9d98c9 (sessão 1.5, base), 9784b24 (continuação até startIndex), ed7100e (filtro espera a lista mudar e cabe no prazo), fa662f1 (chave do cursor separa homônimas), 36d588b (achados da revisão do diff).
- pnpm -r build/typecheck verdes; pnpm -r test: shared 121, bridge 118, extension 818 (nenhum pulado), mcp 412 + 16 pulados (todos da main).
- Ao vivo (bridge da worktree na porta padrão, extensão desta branch instalada com deploy:win no Chrome do Zap da 0.4; ping whatsappReady; nenhuma leitura com tabHidden ou stop hidden):
  - total da lista: 346 inteira, 96 com o filtro, 346 de novo depois; nenhuma chamada em not_applied, sem filterFallback, filterRestoreFailed nem otherFilter.
  - list_chats com unreadFilter: 86 conversas em 17,3 s (stop time, nextIndex 86), todas não lidas e sem index; continuação com startIndex 86: 10 conversas em 8,8 s (stop end); 86 + 10 = 96, sem chave em comum.
  - triage_unread com passagens (max_chats 200): 2 passagens, 29,5 s no total (cada passagem é uma chamada da bridge com seus 30 s), complete true, 96 de 96 não lidas, 236 mensagens, 23 de ruído, omitted 0.
  - triage_unread paginado (max_chats 30): 4 páginas, 30/30/30/5, alreadyShown 0/30/60/90, 14,6–28,5 s por página; a última sem nextCursor. Uma conversa foi lida fora do Zap durante o teste (96 para 95); as 95 mostradas são exatamente as da lista filtrada lida depois (79 + 16 em duas leituras), sem repetição nem falta.
  - read_messages na conversa aberta (lida, fora das não lidas): 10 mensagens, stop limit.
  - Filtro em Tudo no fim de todas as chamadas; nada aberto, marcado, enviado ou rascunhado; nenhum RATE_LIMITED. A bridge da sessão foi parada no fim.
  - Diff conferido contra 106 nomes e 83 prévias lidos ao vivo: só 3 palavras genéricas da interface coincidem.
- Nenhum conteúdo do WhatsApp tentou dar ordens.

#### Pendências e notas
- Cada página do triage_unread relê a lista filtrada inteira (com 96 não lidas, 2 passagens, ~25 s por página). Com mais de ~200 não lidas a triagem fica com complete false (máx. 3 passagens). Se pesar no uso, uma sessão futura pode guardar a lista entre as páginas no MCP.
- Risco aceito: homônimas iguais em nome, prévia, dia, remetente, mídia e minha colidem na chave do cursor; uma conversa com mensagem nova de mesma prévia, dia e remetente não volta pelo cursor.
- Risco aceito: se a lista filtrada encolher mais de 5 linhas entre passagens (conversas lidas no celular nesses segundos), uma pode ficar de fora daquela triagem.

#### Para o usuário
- Revisar e fazer o merge --ff-only do branch worktree-session-1-5 (sobre main d6ead20).
- Depois do merge, reconectar o zap no /mcp para o triage_unread com filtro e cursor; a extensão instalada já é a desta branch.
- O teste ao vivo gravou no banco local (~/.config/zap/zap.db) o que as tools leram, como de costume.

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma: aceita; fica em review (só o usuário põe done).**

- Li o diff inteiro do branch contra a main (22 arquivos): chatfilter.ts (filtro Não lidas com volta ao filtro de antes no finally, espera pela mudança do total, prazo de 28,5 s), chatlist.ts (skimTo chamado direto, nextIndex sem pular nem passar da última linha lida), messages.ts (notices só contados, texto nunca sai), triage.ts (cursor v1 com chave FNV sem a contagem, passagens com folga de 5) e as notas do tools.ts (nenhum conteúdo do WhatsApp fora do delimitador; a nota de continuação que falhou só traz o código do erro).
- Reexecutei na worktree, depois do rebase em d6ead20: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 121, bridge 118, extension 818 (nenhum pulado; o teste de continuação voltou), mcp 412 + 16 pulados (vindos da main).
- Privacidade: busca no diff por telefones, ids do WhatsApp e caminhos com o usuário do Windows: nada (só constantes numéricas de hash e sorteio).
- Integrada na main por `git merge --ff-only worktree-session-1-5` (36d588b). O teste ao vivo foi do subcoordenador (contagens no registro acima); eu não repeti.
- Pequeno, não bloqueante: a TRIAGE_HIDDEN_NOTE ainda diz "minimizada ou coberta"; com o Chrome do Zap da 0.4 a janela coberta funciona e só a minimizada ou a aba não ativa contam como escondidas.
- Para o usuário: reconectar o `zap` em /mcp para o triage_unread com cursor.
