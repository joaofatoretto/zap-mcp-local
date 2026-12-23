---
status: done
priority: P1
estimate: M
depends_on: [session-2.2, session-2.3]
assignee: claude
done_at: 2026-12-20T00:51:21-03:00
---
# Sessão 2.5 — Rascunho e ritmo

## Objetivo
O draft_reply devolve a conversa como não lida quando abriu uma não lida, o limite de ritmo libera a reserva de uma tool assim que ela termina, e o painel mantém o aviso de um aceite que falhou.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — draft_reply remarca como não lida.** Com allow_unread numa conversa não lida, o draft_reply (e o aceite do painel) devolve a bolinha de não lida no fim, com a mesma conferência da 1.4 e keep_read; aba escondida ou janela sem foco dão resultado não confirmado, sem laço.
- [x] **T2 — Fim de tool solta a reserva.** O MCP avisa a bridge quando uma tool termina (mesmo X-Zap-Call) e a bridge solta na hora a reserva dos passos que sobraram; os 60 s ficam só como rede de segurança.
- [x] **T3 — Aviso do painel não some na edição.** Editar um rascunho cujo aceite falhou mantém o aviso de conferir a caixa até o usuário dispensar.
- [x] **T4 — Testes.** Testes de unidade de cada caminho; teste ao vivo só na conversa consigo mesmo e sem envio.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

**Feito** (subcoordenador da sessão; T1 e T2 por subagentes Opus, T3 por um Sonnet, revisão por outro Opus, live por mim). Branch **worktree-session-2-5** (worktree em .claude/worktrees/session-2-5, deixada no lugar), rebaseada em main 17e2392, sem push nem merge. Commits: 907128a (T1), 4161318 (T3), dd438e9 (T2).

- **T1 — draft_reply e aceite do painel devolvem a marca.** Remarcação conferida movida para packages/shared/src/remarkflow.ts (runRemarkFlow, a mesma de antes: remarca, espera 3 s, confere, até 2 a mais; aba escondida dá unconfirmed sem repetir). open_chat devolve unreadRow: true no atalho da conversa já aberta quando exatamente uma linha montada com o nome exato está não lida (sem rolar nem clicar). runDraftFlow devolve opened também nas falhas de quote e type. draft_reply ganha keep_read e, SEMPRE depois da digitação (e do cancel_quote), devolve a marca com giveBackUnread quando wasUnread, unreadRow ou a conversa já foi remarcada (remarkedChats); também numa falha depois de aberta. open_chat e read_messages tratam unreadRow como wasUnread. Aceite do painel (bridge): nunca passa allowUnread; com a conversa já aberta e unreadRow, digita e remarca pelo mesmo caminho (mesmo X-Zap-Call, auditoria por passo) e manda remark ao painel, que mostra a frase (ok, unconfirmed, failed). FLOW_STEPS_BY_TOOL: draft_reply 8, accept_draft 8; FLOW_RESERVE e MIN_RATE_LIMIT 8 (ZAP_RATE_PER_* aceitam 8–60 e 8–1800). ACCEPT_TIMEOUT_MS da extensão 270 s, STALE_ACCEPT_MS 6 min.
- **T2 — fim de tool solta a reserva.** Rota nova POST /call/end (mesmo portão do /rpc: Host, sem Origin, token; X-Zap-Call obrigatório; não conta, não vai à extensão, não entra na auditoria). BridgeRateLimiter.end(id) solta os passos que sobraram (id desconhecido ou repetido: 0). MCP: runToolCall roda cada tool e chama BridgeClient.endCall() no finally (só se houve RPC, uma vez, prazo 2 s, nunca lança). Aceite e envio do painel chamam limiter.end no fim. FLOW_IDLE_MS (60 s) fica como rede de segurança.
- **T3 — aviso do painel.** Editar um rascunho failed troca o texto e mantém status e aviso (visível também com o editor aberto); botão "Dispensar aviso" (PANEL_DISMISS, só do painel) volta a pendente.
- Docs: arquitetura.md, README en e pt-BR, CLAUDE.md da raiz.

**Rebase:** não foi limpo (conflitos com a sessão 4.2 e 3.x em README, README.pt-BR, arquitetura.md, drafts.ts, tools.ts, draftflow.ts e nos testes accept/send da bridge), resolvidos juntando os dois lados; 3 testes de main ajustados aos números novos (open-contact.test.ts com limite 8, newchat.test.ts accept_draft 8, draftflow.test.ts com opened na falha).

**Evidência:** depois do rebase, na worktree: pnpm -r build e typecheck sem erros; pnpm -r test: shared 121, bridge 118, extension 785, mcp 394 passando (16 pulados, de main). Antes do rebase: shared 90, bridge 107, extension 709, mcp 222. Revisão de código (Opus): aprovado, nenhum bloqueante, 4 menores (abaixo).
**Ao vivo** (bridge da worktree no lugar da do coordenador, deploy:win da worktree, aba visível; só a conversa consigo mesmo; nada enviado; só contagens): com ZAP_RATE_PER_MINUTE=8, um open_chat no atalho usou 1 de 5 passos; um segundo open_chat logo depois: RATE_LIMITED; /call/end do primeiro: released 4; o segundo passou; fim repetido e id desconhecido: released 0. Bridge com o padrão e MCP de verdade (stdio, dist da worktree): 11 tools, draft_reply com keep_read no schema; draft_reply (texto inventado, 2 linhas): verified, 40 caracteres, 7,0 s, sem remarcação (linha não não lida); 2 open_chat seguidos de 7–8 ms; propose_draft (fila 1) e accept_draft: ok, verified, sem remark, auditoria com 2 passos (open_chat, type_draft) na mesma call; clear_draft das duas vezes: cleared; fila vazia no fim. Estado do WhatsApp igual no começo e no fim (15 primeiras linhas: 4 conversas e 7 mensagens não lidas, mesmo hash; conversa aberta reaberta, mesmo hash). Bridge da worktree parada no fim.
**Privacidade:** diff inteiro contra main sem telefones, caminhos do Windows nem o usuário; o nome da conversa consigo mesmo e o texto do teste ausentes; o título da conversa aberta no começo coincide só com a palavra "WhatsApp", que já está no repositório.

### Pendências
- A remarcação da T1 no WhatsApp real (draft_reply ou aceite numa conversa já aberta e marcada) só tem testes de unidade: a linha da conversa consigo mesmo não está ao alcance do mark_unread. Testar quando a sessão 1.6 alcançar qualquer conversa, ou numa conversa lida marcada por nós, com o usuário.
- MIN_RATE_LIMIT subiu para 8: quem roda a bridge com ZAP_RATE_PER_* 6 ou 7 vê a bridge recusar subir.
- Reiniciar a bridge sempre junto com deploy:win (a extensão antiga espera o aceite só 150 s).
- open_chat sozinho com unreadRow faz a conferência da remarcação (2 mark_unread, 3 s) sem ter lido nada; pode pular (só ineficiência).
- propose_draft para uma conversa com rascunho failed substitui a entrada e o aviso some (anterior à sessão; o mesmo da T3 por outro caminho).
- Proposta não feita: deixar o aceite do painel abrir uma conversa só com a bolinha (sem contagem) e remarcar no fim; hoje ela dá CHAT_UNREAD se não estiver aberta.

### Para o usuário
- No painel, com um rascunho que falhou: editar mantém o aviso; "Dispensar aviso" o tira. Depois do merge, reiniciar a bridge de main e rodar deploy:win, e reconectar o /mcp (draft_reply ganha keep_read).

### 2026-12-19 — Claude

**Coordenador: aceita e integrada.** Merge `--ff-only` da branch `worktree-session-2-5` na main (dd438e9); na main: `pnpm -r build`, `typecheck` e `test` verdes (shared 121, bridge 118, extension 785, mcp 394 + 16 pulados). Bridge reiniciada da main e extensão reinstalada com `deploy:win`. Pendências no registro acima (remarcação da T1 só em testes de unidade; mínimo do limite agora 8).

### 2026-12-19 — Claude

**Reabertura (execução autônoma de 2026-12-19), parte 1: código e revisão.** Subcoordenador da sessão; worktree `.claude/worktrees/session-2-5`, branch `worktree-session-2-5`. `git rebase main` limpo (o branch já estava na main: os commits T1–T3 foram integrados pelo coordenador).

**Critérios de aceite (Detalhes) definidos agora:**
- T1: draft_reply com allow_unread numa conversa não lida, ou numa já aberta com a linha não lida (unreadRow), remarca DEPOIS da digitação pela remarcação conferida (runRemarkFlow), também numa falha depois de aberta; keep_read troca pela conferência do mark_read; aba escondida ou janela sem foco: unconfirmed, sem repetir. O aceite do painel faz o mesmo (sem keep_read).
- T2: toda tool do MCP termina com POST /call/end (mesmo X-Zap-Call) e a bridge solta a reserva que sobrou; aceite e envio do painel soltam direto; FLOW_IDLE_MS só como rede.
- T3: editar (e, agora, propor de novo) um rascunho cujo aceite falhou pedindo para conferir a caixa mantém o aviso até o Dispensar aviso.
- T4: testes de unidade de cada caminho; teste ao vivo da remarcação (draft_reply e aceite) numa conversa de baixo risco marcada por nós, sem envio, voltando ao estado do começo.

**Pronto quando:** pnpm -r build, typecheck e test verdes na worktree depois do rebase final; teste ao vivo da remarcação pelo draft_reply e pelo aceite com a bolinha de volta e a conversa no estado do começo (contagens no registro); docs (arquitetura, READMEs) batendo com o código.

**Feito nesta parte** (commits 85ac74d e 7baf3eb):
- Pendência (b): open_chat com unreadRow não remarca mais (nada foi lido; sem 2 mark_unread e 3 s): a conversa entra em remarkedChats (sem trocar o index de uma entrada que já existe) e a leitura ou o rascunho seguinte devolve a marca; nota UNREAD_ROW_NOTE. Um open_chat que clica numa linha lida (aba visível) tira a conversa do mapa (forgetIfRead). draft_reply devolve unreadRow no resultado.
- Pendência (c): propose_draft que substitui um rascunho failed mantém o aviso (status failed e error) com keptWarning e nota no MCP. Só os avisos de conferir a caixa (boxWarning: sem resposta, digitação interrompida, citação que sobrou, aceite perdido) passam adiante, na proposta e na edição; CHAT_UNREAD, CHAT_NOT_FOUND, RATE_LIMITED e afins saem.
- Pendência (d): docs já diziam 8; a mensagem de ZAP_RATE_PER_* abaixo de 8 agora diz que menos que 8 não cabe o maior fluxo (antes dava o porquê do máximo).
- Pendência (e), implementada: o aceite do painel passa allowMarked ao open_chat; uma conversa só marcada como não lida (bolinha, sem contagem e sem menção) é aberta e a marca volta no fim pela remarcação conferida; com contagem continua CHAT_UNREAD (conferido na busca e na releitura antes do clique). Nunca no envio aprovado nem com newChat. allowMarked pelo /rpc: 403 FORBIDDEN (defesa em profundidade). Uma não lida clicada que não carrega a tempo: CHAT_OPEN_FAILED com a frase de que a marca pode ter saído; o painel, num aceite sem resposta ao abrir, lembra de conferir a marca.
- READMEs: o parágrafo do propose_draft estava duplicado (sobra do rebase anterior); corrigido.
- Revisão de código (subagente Opus, só leitura): nenhum bloqueante; 2 importantes (marca perdida se o open não carrega depois do clique; allowMarked depende do rótulo do emblema) e 4 menores, todos tratados no 7baf3eb, menos o rótulo do emblema em conversa silenciada, que só se confere ao vivo.

**Evidência:** na worktree, pnpm -r build e typecheck sem erros; pnpm -r test: shared 122, bridge 120, extension 827, mcp 415 (16 pulados).

**Falta:** teste ao vivo (esperando a liberação do coordenador, depois da 1.6), rebase final.

### 2026-12-19 — Claude

**Reabertura, parte 2: rebase e teste ao vivo.** Branch `worktree-session-2-5` rebaseada duas vezes: em 7b089bf (1.6), com conflitos em docs/arquitetura.md, packages/extension/src/openchat.ts (o comentário e a primeira conferência do openChat, agora com a busca pela pesquisa: mayOpen vale também para a linha dos resultados) e packages/mcp/src/tools.ts (as notas do open_chat: oneSearchWarning + UNREAD_ROW_NOTE), resolvidos juntando os dois lados; depois em d7d3c00, limpo. Commits finais: d7f8823 e 99954ba (o coordenador já os integrou na main, ff). Na worktree: pnpm -r build e typecheck sem erros; pnpm -r test: shared 122, bridge 120, extension 957, mcp 418 (16 pulados).

**Ao vivo** (bridge da worktree na 47821, deploy:win da worktree, MCP de verdade por stdio do dist da worktree; nada enviado; só contagens):
- A conversa consigo mesmo não serve para a remarcação: fora das ~93 primeiras linhas, e pela pesquisa da 1.6 ela só aparece numa linha sem menu (mark_unread: CHAT_NOT_FOUND, nada clicado). Com a escolha do usuário (opção a), usei uma conversa individual já lida do topo da lista (posição 10; não grupo, conferido pelos autores das mensagens; não a que o usuário marcou).
- open_chat com allowMarked pelo /rpc: 403 FORBIDDEN (2 vezes).
- Caminho A (já aberta e marcada, unreadRow): open_chat do MCP: 1 RPC, 35 ms, unreadRow, sem remarcação. draft_reply sem allow_unread: 25 caracteres, verified, remarkedUnread true em 12,7 s; a auditoria mostra que a digitação tirou a marca (o 1º mark_unread clicou) e a conferência a achou (alreadyUnread). clear_draft ok.
- Caminho D (aceite pelo /rpc accept_draft, conversa aberta e marcada): a 1ª tentativa deu RATE_LIMITED (as ações do minuto anterior; nada aberto); 65 s depois: ok, verified, remark ok, fila vazia; auditoria: open_chat, type_draft e 2 mark_unread (alreadyUnread) no mesmo X-Zap-Call. clear_draft ok.
- Caminho B (fechada e marcada, draft_reply com allow_unread): opened, wasUnread, verified, remarkedUnread true em 9,4 s. clear_draft ok.
- Caminho E: draft_reply sem allow_unread na conversa marcada e fechada: CHAT_UNREAD em 43 ms, nada clicado.
- Caminho C (aceite com allowMarked, conversa fechada e só com a bolinha): open_chat com wasUnread, type_draft verified, 2 mark_unread (alreadyUnread), remark ok. clear_draft ok.
- Fim: mark_read voltou windowUnfocused (janela do Zap sem foco); depois de um clique do usuário na janela, mark_read: alreadyRead. As 15 primeiras linhas no fim iguais às do começo (4 conversas e 26 mensagens não lidas, 0 marcadas, mesmo hash); a conversa aberta no começo da execução foi reaberta (mesmo hash do título); fila do painel vazia; bridge da worktree parada (porta livre).
- Nenhum conteúdo do WhatsApp tentou dar ordens (as saídas das sondas só trazem contagens).

### Pendências
- Rótulo do emblema numa conversa silenciada com mensagens não lidas (e em comunidades) ainda não conferido ao vivo: o allowMarked confia que só a marca manual aparece sem contagem (sem menção). Pôr no roteiro da 4.5.
- O envio aprovado (4.1) continua recusando uma conversa só com a bolinha (CHAT_UNREAD); se o usuário quiser o mesmo do aceite, é decisão da 4.x.
- A conversa consigo mesmo não é alcançável pelo mark_unread (linha sem menu na pesquisa): os testes ao vivo de remarcação precisam de outra conversa, com o 'digitando…' visível para a outra pessoa.
- Um open_chat que clica numa não lida e não carrega a tempo só avisa (OPEN_UNREAD_CLICKED); não remarca sozinho (vale também para o draft_reply e o read_messages com allow_unread).
- remarkedChats continua só em memória do processo do MCP.

### Para o usuário
- No painel, aceitar um rascunho de uma conversa que você marcou como não lida (só a bolinha, sem número) agora funciona: o Zap abre, digita e devolve a bolinha no fim; com número de não lidas, continua recusando.
- Uma proposta nova para uma conversa cujo aceite falhou mantém o aviso de conferir a caixa até você dispensar.
- Depois do merge: reiniciar a bridge da main, rodar deploy:win e reconectar o /mcp.

### 2026-12-19 — Claude

**Revisão do coordenador desta execução: aceita; fica em review (só o usuário põe done).**

- Li o diff (d7f8823, 99954ba): allowMarked só no aceite do painel (a bridge o passa ao open_chat; nunca no envio nem com newChat; o /rpc o recusa com 403); mayOpen só deixa abrir uma linha com a bolinha, sem contagem e sem menção, conferida na pesquisa e de novo antes do clique; o aviso de conferir a caixa passa para uma proposta nova (keptWarning) e fica na edição; open_chat com unreadRow não remarca mais à toa.
- Reexecutei na worktree, rebaseada em d7d3c00: `pnpm -r test` verde: shared 122, bridge 120, extension 957, mcp 418 + 16 pulados (build e typecheck sem erros, do subcoordenador e de novo na main depois da 4.1).
- Integrada na main por `git merge --ff-only worktree-session-2-5` (99954ba) antes do teste ao vivo. O teste ao vivo foi feito numa conversa individual já lida do topo da lista, escolha do usuário; passou nos quatro caminhos e a conversa voltou a lida depois do clique do usuário na janela.
- Decisão de produto para o usuário: o aceite do painel agora abre uma conversa só marcada como não lida (a bolinha, sem contagem) e devolve a marca no fim; com contagem continua CHAT_UNREAD. O envio aprovado (4.1) continua recusando a conversa só marcada.
