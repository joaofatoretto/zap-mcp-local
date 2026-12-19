---
status: review
priority: P1
estimate: M
depends_on: [session-2.2, session-2.3]
assignee: claude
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
