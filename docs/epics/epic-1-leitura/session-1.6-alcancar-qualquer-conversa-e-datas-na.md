---
status: in-progress
priority: P1
estimate: L
depends_on: [session-1.2]
assignee: claude
---
# Sessão 1.6 — Alcançar qualquer conversa e datas na leitura

## Objetivo
open_chat e mark_unread acham qualquer conversa, inclusive além das ~100 primeiras e a conversa consigo mesmo, pela pesquisa do WhatsApp Web como uma pessoa; as mensagens lidas trazem a data de verdade em vez de HOJE/ONTEM; a paginação do read_messages não fica mais lenta a cada página.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Pesquisa como pessoa.** Quando a conversa não está entre as linhas que a lista monta, digitar o nome na caixa de pesquisa da lista, escolher o resultado certo (nome exato, index para homônimas) e limpar a pesquisa no fim; nunca abrir conversa não lida sem allow_unread.
- [x] **T2 — Homônimas sem index.** Sem index e com mais de uma conversa com o nome, erro claro (CHAT_AMBIGUOUS) em open_chat, read_messages e mark_unread, em vez de usar a primeira linha.
- [x] **T3 — Datas nas mensagens.** Os separadores HOJE, ONTEM e dia da semana viram data (AAAA-MM-DD) nas mensagens do read_messages, com o fuso da máquina.
- [ ] **T4 — Paginação mais rápida.** read_messages com before continua de onde parou em vez de subir de novo desde o fim.
- [ ] **T5 — Testes.** Fixtures inventadas da pesquisa e dos separadores; teste ao vivo só com conversas já lidas e a pesquisa limpa no fim.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

**Parada antes do fim (tokens no fim, a pedido do usuário pelo coordenador). Sessão continua in-progress.** Branch `worktree-session-1-6` no worktree `.claude/worktrees/session-1-6`, rebaseado na main (17e2392) com conflitos resolvidos à mão (arquitetura.md, content.ts, shared/index.ts) e uma correção pós-rebase (`listTimeToSentAt` da 3.2 só aceita DD/MM/AAAA). Commits: 9ac33e2 (datas ISO, paginação rápida, `search_probe`), 4a3e491 (fase 2: busca pela pesquisa, sem teste ao vivo), be6d080 (correção pós-rebase). Não mesclado, não enviado.

**Feito:**
- T3 (datas): `packages/extension/src/dates.ts`; todo `ChatMessage.date` é ISO `AAAA-MM-DD`; separadores HOJE/ONTEM/dia da semana (2 a 6 dias atrás)/`DD/MM/AAAA`/"D de MÊS [de AAAA]" no fuso local, com testes de meia-noite, virada de ano, bissexto e fusos; `store.ts` aceita ISO e o antigo DD/MM/AAAA; `search_messages` devolve ISO.
- T4 (paginação): `approachBefore` em `messages.ts` sobe em puxões de 1,8–2,6 telas até o invólucro da `before` (`offsetOf`), só para cima; sem invólucro, passo a passo como antes.
- T1 fase 1: `search.ts` (digita na caixa de PESQUISA grafema a grafema com `execCommand('insertText')`, foco e texto conferidos antes de cada grafema, nenhuma tecla; `clearSearch` apaga só o nosso texto) e o método só da bridge `search_probe` (`searchprobe.ts`, redação estrita).
- T1 fase 2 (código e testes, SEM teste ao vivo): `findChatRow` sem `index` usa a pesquisa quando a conversa não está nas linhas montadas (open_chat, mark_unread, mark_read); só contam as linhas da seção "Conversas"; pesquisa sempre limpa; não lida sem allowUnread: CHAT_UNREAD sem clique; com `index`, a rolagem da lista como antes; aba escondida, sem pesquisa. `pointer.ts` novo (humanClick/CLICK_PACE).
- T2: homônimas sem index dão CHAT_AMBIGUOUS também no atalho "já aberta" (2+ linhas montadas com o nome), na conferência do mark_unread/mark_read e na remarcação do MCP (aviso ATENÇÃO; teste novo).

**Evidência (só contagens):**
- Depois do rebase: `pnpm -r build`, `typecheck` e `test`: shared 113, bridge 103, extension 852, mcp 379 (16 skipped), todos passando.
- Ao vivo (extensão do commit da fase 1, aba visível, só conversas já lidas, bridge do coordenador): 4 `search_probe` (3 completos; 1 parou antes de digitar porque o WhatsApp pôs o foco na caixa de texto logo depois de abrir uma conversa: nada digitado em outro lugar); pesquisa limpa nos 4 e a lista voltou. Achados: resultados no MESMO grid da lista, com linhas de cabeçalho `h2` ("Conversas", "Mensagens"); linhas de conversa sem `data-chatlist-index` (o `list-item-N` é a posição nos resultados); linhas de MENSAGEM também legíveis pelo `readChatRow` com o nome da conversa (por isso o filtro por seção); a conversa consigo mesmo aparece com `message-yourself-row` e sem menu da linha; o menu de um resultado tem "Marcar como não lida". `read_messages`: 5 páginas de 25 com `before`, 0 ids repetidos, 100% das mensagens com data ISO; páginas com puxões rápidos em 3–9 s; uma página parou em `time` com 3 mensagens (refeita depois: 25 em 4 s). No fim: conversa original reaberta (cabeçalho conferido), pesquisa vazia, filtro intocado.
- Privacidade: diff inteiro comparado com 61 nomes lidos ao vivo: só as palavras comuns "Texto" e "WhatsApp"; sem usuário do Windows.

### Pendências (próxima sessão, em ordem)
1. **Bug da rolagem (ao vivo):** depois de uma leitura que começou no fim da conversa, ela ficou ~2250 px acima do fim (a leitura seguinte veio com `notAtBottom`). Provável: o WhatsApp carrega histórico antigo depois da nossa volta. Correção proposta em `collectMessages` (`messages.ts`, bloco `finally`): se começou no fim, voltar para o fim (`scrollHeight - clientHeight`), esperar ~400 ms e repetir até 2 vezes se a altura mudou, sem descer se `unreadBelow()` aparecer sem `allowUnread`. Uma tentativa ficou pela metade e foi descartada.
2. **Revisão (aceita, não feita):** em `approachBefore`, se os puxões passarem da `before`, guardar `order`/`byId` no começo e restaurá-los antes de voltar (ilhas de linhas geram páginas com buracos ou `stalled` falso; teste com janela desenhada menor que um puxão); voltar a `max(scrollHeight - fromBottom, …)` limitado a `from`. Também: nos separadores relativos (HOJE/ONTEM/dia da semana), preferir a data do `data-pre-plain-text` de uma vizinha do mesmo dia. A digitação na pesquisa já confere a aba escondida? Conferir `isHidden()` a cada grafema em `search.ts`.
3. **Fase 2 da T1 sem revisão e sem teste ao vivo:** revisar o diff de 4a3e491 (openchat.ts `findChatRow`/`searchChatResults`, chatmenu.ts, markread.ts) e testar ao vivo (aba visível, só conversas lidas): `open_chat` de uma conversa lida fora das linhas montadas e da conversa consigo mesmo pela pesquisa; `mark_unread` + `mark_read` de uma lida pela pesquisa (com autorização); conferir a pesquisa vazia e a conversa original reaberta no fim. Deploy com `pnpm --filter @zap/extension deploy:win` do worktree (sem mudança na bridge).
4. T5: fixtures da pesquisa com a estrutura real (cabeçalhos `h2`, linhas de mensagem) e o teste ao vivo acima. Depois, Session log final e status review.
- A extensão instalada no Chrome é a do commit da fase 1 (9ac33e2 antes do rebase) até alguém rodar o deploy:win de novo.

### 2026-12-19 — Claude

**Coordenador (2026-12-19), sessão parada por falta de tokens: segue in-progress.** O código está só na branch `worktree-session-1-6` (9ac33e2, 4a3e491, be6d080, rebaseada em 17e2392), worktree `.claude/worktrees/session-1-6`, **sem merge**. Para continuar numa sessão nova: abrir a worktree (`jarvis session start session-1.6 --preset implement-worktree` reabre), `git rebase main` (a main ganhou a 2.5 em dd438e9), build/typecheck/test, e seguir as Pendências acima: o bug da rolagem que não volta ao fim depois da leitura (T4), as correções da revisão (pulo do `before`, data do separador, aba escondida durante a digitação na pesquisa), revisão e teste ao vivo da fase 2 da T1 (pesquisa no `open_chat`/`mark_unread`/`mark_read`) e a T5. Só então merge `--ff-only` na main. A extensão instalada é a da main (sem a pesquisa da 1.6).
