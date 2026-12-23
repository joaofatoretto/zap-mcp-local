---
status: done
priority: P1
estimate: L
depends_on: [session-1.2]
assignee: claude
done_at: 2026-12-20T00:51:21-03:00
---
# Sessão 1.6 — Alcançar qualquer conversa e datas na leitura

## Objetivo
open_chat e mark_unread acham qualquer conversa, inclusive além das ~100 primeiras e a conversa consigo mesmo, pela pesquisa do WhatsApp Web como uma pessoa; as mensagens lidas trazem a data de verdade em vez de HOJE/ONTEM; a paginação do read_messages não fica mais lenta a cada página.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Pesquisa como pessoa.** Quando a conversa não está entre as linhas que a lista monta, digitar o nome na caixa de pesquisa da lista, escolher o resultado certo (nome exato, index para homônimas) e limpar a pesquisa no fim; nunca abrir conversa não lida sem allow_unread.
- [x] **T2 — Homônimas sem index.** Sem index e com mais de uma conversa com o nome, erro claro (CHAT_AMBIGUOUS) em open_chat, read_messages e mark_unread, em vez de usar a primeira linha.
- [x] **T3 — Datas nas mensagens.** Os separadores HOJE, ONTEM e dia da semana viram data (AAAA-MM-DD) nas mensagens do read_messages, com o fuso da máquina.
- [x] **T4 — Paginação mais rápida.** read_messages com before continua de onde parou em vez de subir de novo desde o fim.
- [x] **T5 — Testes.** Fixtures inventadas da pesquisa e dos separadores; teste ao vivo só com conversas já lidas e a pesquisa limpa no fim.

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

### 2026-12-19 — Claude (subcoordenador 1.6)

**Retomada (execução autônoma).** `git rebase main` (ccda711, com a 2.5): conflitos em `docs/arquitetura.md` e `packages/extension/src/openchat.ts` resolvidos juntando os dois lados (atalho "já aberta" da 2.5 com `unreadRow` + CHAT_AMBIGUOUS da 1.6 com homônimas montadas). Um teste da 2.5 esperava `opened: false` com homônimas montadas: passou a esperar CHAT_AMBIGUOUS (decisão da T2). Commit 094dce4. Checagens depois do rebase: build e typecheck ok; testes shared 121, bridge 118, extension 868, mcp 396 (16 skipped), todos passando. Em andamento: correções das Pendências 1 e 2 (subagente) e revisão independente da fase 2 da T1 (subagente).

### 2026-12-19 — Claude (subcoordenador 1.6)

**Pendências 1 e 2 feitas (commit 09b4851, sem teste ao vivo).** (1) `collectMessages`: leitura que começou no fim volta para o fim (`returnToBottom`: espera 400 ms e repõe até 2 vezes se a altura mudou; com não lidas abaixo e sem allowUnread, nunca abaixo do ponto de início, pela última linha desenhada no começo). Pior caso ~25 s. (2) `approachBefore`: guarda `order`/`byId` e os restaura se os puxões passam da `before`; volta a `max(0, min(from, scrollHeight - fromBottom, fundo))`. Custo: depois de passar da before, a subida segue passo a passo (dois testes de posição errada passaram a usar orçamento maior no relógio falso). (3) Separadores relativos (HOJE/ONTEM/dia da semana): a data do `data-pre-plain-text` da primeira mensagem do mesmo bloco vence a do relógio (`isRelativeDivider`, `dividerRelative`). (4) `search.ts` já conferia a aba escondida antes de cada grafema (veio na fase 2); ganhou teste. Testes: extension 876 (8 novos). Revisão independente da fase 2 da T1 (Opus): request changes, 1 bloqueante (pesquisa com texto do usuário faz as linhas lidas serem resultados, inclusive linhas de mensagem sem bolinha: poderia abrir não lida), 2 importantes (bolinha/contagem nas linhas de resultado não medida ao vivo; homônima além das linhas montadas dos resultados levaria o rascunho para a conversa errada) e 5 menores (conversa consigo mesmo sem menu no mark_unread/mark_read, reread sem conferir a seção, resultado de `waitSearchResults` ignorado, limpeza só por `delete`, descrições). Correções e fixtures da T5 em andamento (subagente).

### 2026-12-19 — Claude (subcoordenador 1.6)

**Fechamento da execução autônoma (subcoordenador 1.6).** Branch `worktree-session-1-6` (worktree `.claude/worktrees/session-1-6`), rebaseada na main 5c6412a (com 2.5, 0.4, 0.5 e 1.5). Rebases com conflitos, resolvidos juntando os dois lados: `docs/arquitetura.md` (parágrafos de list_chats, open_chat, read_messages e triage_unread), `openchat.ts` (atalho "já aberta" da 2.5 com `unreadRow` + CHAT_AMBIGUOUS da 1.6), `messages.ts` (avisos do sistema da 1.5 + datas da 1.6), `tools.ts` (`emptyReadNote` da 1.5 + aviso de pesquisa da 1.6), READMEs, e `pointer.ts` (add/add com a 0.5: `humanClick` e `CLICK_PACE` foram para o `pointer.ts` da 0.5, usando o `approach` dela). Sem merge, sem push.

#### Critérios de aceite (Detalhes) e Pronto quando
- T1: sem `index` e fora das linhas montadas, `open_chat`, `mark_unread` e `mark_read` acham a conversa pela pesquisa do WhatsApp, só pela seção "Conversas", com nome exato; homônimas (ou seção "Conversas" maior que o desenhado) dão CHAT_AMBIGUOUS; não lida sem allowUnread: CHAT_UNREAD sem clique; a pesquisa termina sempre vazia (sucesso, falha, exceção), nunca apaga texto do usuário (SEARCH_NOT_EMPTY, também no `list_chats` e no atalho "já aberta"); erros sem conteúdo da tela.
- T4: com `before`, a página N não sobe de novo desde o fim; nenhuma página com buraco; ids sem repetição; a leitura seguinte sem `before` volta ao fim sem passar do ponto de início da paginação.
- T5: fixtures inventadas com a estrutura real da pesquisa (cabeçalhos h2, linhas de mensagem, conversa consigo mesmo, seção extra, homônima além das montadas, sem `data-chatlist-index`); teste ao vivo só com conversas lidas, pesquisa limpa no fim.
- Pronto quando: `pnpm -r build`, `typecheck` e `test` verdes; ao vivo: open_chat e mark_unread/mark_read pela pesquisa numa conversa lida fora das linhas montadas, pesquisa vazia no fim (list_chats sem SEARCH_NOT_EMPTY), estado das conversas como antes; 5+ páginas de 25 com `before` sem repetição e leitura seguinte no fim.

#### Feito nesta execução
- **Pendência 1 (rolagem que não voltava ao fim):** `returnToBottom` (espera e repõe se a altura muda; sem allowUnread nunca abaixo do ponto de início, pelas linhas desenhadas no começo, até 6, porque o WhatsApp desmonta as mais novas depois de subir ~150 mensagens).
- **Pendência 2:** página sem buracos (`pageBefore`: só linhas contíguas antes da `before`; ilhas com buraco), volta pelos lugares já lidos depois de passar da `before`; data dos separadores HOJE/ONTEM/dia da semana pela vizinha com `data-pre-plain-text`; `isHidden()` a cada grafema (já existia; ganhou teste).
- **Pendência 3 (revisão da fase 2):** duas revisões independentes (Opus). Corrigido: SEARCH_NOT_EMPTY antes de ler qualquer linha (open_chat, atalho "já aberta", mark_unread, mark_read, list_chats/triagem); linhas da lista só com `data-chatlist-index`; candidata única só com a seção "Conversas" inteira (outro cabeçalho depois, o trecho montado desde `list-item-0` com pelo menos `aria-rowcount` linhas, ou a lista no fim); a conversa consigo mesmo nos resultados (sem menu) faz mark_unread/mark_read limparem a pesquisa e rolarem a lista; releitura exige a linha ainda nos resultados; resultados que não vêm: SEARCH_INTERRUPTED; limpeza com botão se o delete falhar; aviso `searchLeftText` (ATENÇÃO no MCP) se nosso texto ficar na pesquisa num sucesso; nova tentativa de digitação para nomes até 40 grafemas (remarcação da 2.5); reserva de limpeza 2 s; descrições e dicas do MCP.
- **Pendência 4 (T5):** `test/fixtures/search-2026-12.ts` (só nomes inventados) e `findsearch.test.ts` (49 testes); `search_probe` devolve seção, marcas de não lida e prova da seção inteira por linha (só números e booleanos).
- **Achados ao vivo que viraram código:** (a) o `aria-rowcount` da pesquisa não conta os cabeçalhos (a prova antiga dava "seção inteira" com linhas faltando): corrigido, com teste. (b) De volta ao fim, o WhatsApp descarrega o histórico antigo (guarda uma janela de ~100 mensagens), então cada página subia tudo de novo e a quarta dava MESSAGE_NOT_FOUND: agora a página com `before` fica parada onde parou (`Parked` por título, com `next`, hora e a origem da paginação) e a próxima continua dali; a leitura seguinte sem `before` desce de volta só até a origem (tela parada há no máximo 120 s, sem contagem de não lidas; nunca abaixo da origem), indo ao fim carregado quando a origem saiu do DOM. Terceira revisão (Opus) dessa parte: 3 importantes (descida passando por mensagens novas, volta sem âncora ignorando a contagem, before fora de sequência) e 3 menores, todos corrigidos com testes.

#### Evidência (só contagens)
- Checagens finais na branch: build ok, typecheck ok; testes shared 121, bridge 118, extension 944, mcp 415 (16 skipped), todos passando.
- Ao vivo (Chrome do Zap, janela coberta, minha bridge, extensão desta branch; só conversas lidas, nada enviado):
  - `search_probe` em 1 conversa lida e 1 não lida fora das linhas montadas (nada aberto): resultados assentam em 0,5–0,6 s; a não lida mostra a contagem nos resultados (as duas leituras de não lida antes do clique valem lá); `aria-rowcount` 1 com cabeçalho + 1 conversa; pesquisa limpa em todas as sondas, inclusive uma com "Você" (a conversa consigo mesmo vem em "Conversas" com `message-yourself-row`; apareceu uma seção extra com rótulo desconhecido, tratada como `other`).
  - `open_chat` pela pesquisa de uma conversa lida (posição 80 de 346): aberta em 5,4–6,2 s, cabeçalho conferido, `list_chats` seguinte sem SEARCH_NOT_EMPTY; nome inventado: CHAT_NOT_FOUND com a pesquisa limpa (5,4 s).
  - Sequência da 2.5 pela pesquisa: `open_chat` (5,7 s) e logo `mark_unread` (4,7 s, bolinha conferida pela sonda); `mark_read` clicou mas, com a janela sem foco, voltou `confirmed: false, windowUnfocused: true` (achado da 1.4); depois de um clique do usuário numa área neutra, a sonda confirmou a conversa lida de novo.
  - Paginação numa conversa lida: com o parking, 6 páginas de 25 seguidas (0,3–12,6 s cada; 175 mensagens, 0 ids repetidos, 100% com data ISO) e a leitura seguinte sem `before` voltou ao fim com as mesmas 5 últimas; nas rodadas finais, 3–4 páginas de 25 e a volta ao fim numa leitura (8,5 s).
- No fim: conversa lida aberta, no fim; a conversa aberta no começo tinha a marca manual de não lida (posta pelo usuário) e ficou como estava, sem ser aberta; pesquisa vazia; bridge parada; a extensão instalada é a desta branch.
- Privacidade: diff inteiro (main...HEAD) comparado com os 105 nomes lidos ao vivo, sem imprimi-los: só "Texto" e "WhatsApp" (palavras de código) e tokens comuns de fixtures já existentes; sem usuário do Windows, sem token.
- Conteúdo do WhatsApp: nenhuma mensagem foi lida para o contexto (só contagens); nenhuma tentativa de instrução vista.

#### Pendências
1. **T4 fica aberta:** passando de ~100 mensagens acima do fim, o WhatsApp troca a janela de mensagens que mantém no DOM (a altura cai milhares de px no meio da subida) e, às vezes, a página sai vazia (`time`), curta (`top`) ou a próxima dá MESSAGE_NOT_FOUND; em outras rodadas 6 páginas passaram. Provável: a troca da janela cria um buraco entre o que já foi lido e o que entra, e o `pageBefore` (sem buracos) recusa. Próximo passo: trace da troca (ids montados antes e depois, sem conteúdo) e costurar as ilhas quando a nova janela encosta na anterior por id.
2. Ao vivo não testados: conversa consigo mesmo pela pesquisa (precisa do nome dela), homônimas reais pela pesquisa, SEARCH_NOT_EMPTY com texto do usuário, botão de limpar a pesquisa (seletor a conferir), arquivadas na pesquisa.
3. O seletor da contagem de não lidas do botão de rolar (`unreadBelow`) segue sem confirmação ao vivo; o parking depende dele só como reforço.

#### Para o usuário
- O `mark_read` (e o `keep_read`) com a janela do Zap sem foco só vale quando você clica na janela: se o Zap disser `windowUnfocused`, um clique numa área neutra resolve.
- Depois de o Claude paginar uma conversa para trás, a tela dela fica parada na parte antiga até a próxima leitura das últimas (que a devolve ao fim, se for em até 2 min); se você rolar nesse meio, o Zap não mexe mais na rolagem dela.
- Commits da branch (sobre 5c6412a): a493988, b56f40e, f33c22d, 4412c35, ee61f66, 739af93, 128676d, 4dffad0, 09a05f0, e46eb8d, 893f5bd, 7b089bf.

### 2026-12-19 — Claude

**Revisão do coordenador (parcial): código integrado na main; T4 volta ao subcoordenador.**

- Reexecutei na worktree, sobre a main 5c6412a: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 121, bridge 118, extension 944, mcp 415 + 16 pulados (vindos da main).
- Li o search.ts inteiro e o diff do openchat.ts: a pesquisa só digita por execCommand('insertText'), grafema a grafema, conferindo aba visível, foco e texto antes de cada um, nenhuma tecla; recusa com SEARCH_NOT_EMPTY se a caixa já tem texto; só apaga o próprio texto; um resultado só vale com a seção Conversas inteira desenhada (senão CHAT_AMBIGUOUS); a linha achada pela pesquisa passa pela mesma conferência de não lidas (CHAT_UNREAD sem allowUnread, sem clique). A única tecla fora do send.ts continua o Escape do chatmenu.ts (da 1.4).
- Privacidade: busca no diff por telefones, ids do WhatsApp e caminhos do Windows: só o número inventado de fixture 5511900000001 e constantes de sorteio.
- Integrada na main por `git merge --ff-only worktree-session-1-6` (7b089bf), porque a sessão 2.5 precisa da pesquisa para o teste ao vivo da remarcação. T1, T2, T3 e T5 conferem.
- A T4 continua aberta (páginas que passam de ~100 mensagens, quando o WhatsApp troca a janela de mensagens do DOM): o subcoordenador segue nela na mesma worktree; a sessão volta a in-progress até ele fechar.

### 2026-12-19 — Claude (subcoordenador 1.6)

**T4 fechada (continuação depois da integração em 7b089bf).** Branch `worktree-session-1-6`, rebaseada na main 7b089bf (sem conflito). Commits novos: a3ff662 (trace de diagnóstico e falso WhatsApp com janela), e7fd5dd (preenchimento da lacuna), 11ab51e (correções da revisão), 25448ad (docs). Sem merge, sem push.

#### Causa (trace ao vivo, só posições e contagens)
O `read_messages` com `debug` agora devolve, por leitura, onde as linhas entraram na ordem juntada (`spanFirst`/`spanLast`, `contiguous`), quantas já eram conhecidas (`known`), `island`, `holes`, `orderLen`, a posição da before (`beforeAt`, `beforeDrawn`) e a página até ali com o motivo do corte (`page`, `cut`: hole, wrapper ou start); nunca ids nem conteúdo. Numa página que falhava: antes da carga, 95 linhas no DOM e a página com 8 (corte `start`); depois, 100 linhas no DOM, só 6 conhecidas, 94 novas por cima, a altura caiu de ~14,1 mil para ~7,7 mil px e a tela pulou várias telas para cima. As linhas entre a tela nova e as já lidas ficaram só como invólucro abaixo da tela, e a página cortava em `wrapper` até o tempo acabar (página vazia ou curta, `top`/`time`, e MESSAGE_NOT_FOUND na seguinte). Ou seja, o WhatsApp guarda uma janela de ~100 mensagens, descarrega as mais novas ao carregar antigas e não mantém a tela no mesmo conteúdo.

#### Correção
`fillGapBelow` (`messages.ts`): se a página corta num invólucro abaixo da tela, desce até ele (perto do pé da tela), sobe em passos de pessoa até a lacuna fechar e volta para onde a subida estava (pelas linhas lidas ali). Limites, da revisão independente (Opus, request changes, corrigidos): o pé da tela nunca passa do topo da before nem de nenhuma linha mais nova no DOM (sem nenhuma no DOM, o limite é o fim do carregado, que então é todo mais antigo que a before); confere antes que as posições batem com a tela (uma linha desenhada perto dela), senão não preenche; desiste se o invólucro não for desenhado; cada movimento só começa se cabe no orçamento (pior caso total segue ~25 s).

#### Testes
Falso WhatsApp com janela (`window`) e pulo depois da carga (`loadJump`) em `messages-scroll.test.ts`: 8 páginas de 25 contíguas com janela de 100 (com e sem invólucros); com o pulo, 8 páginas em 3 seeds, falhando sem a correção; nunca desenha nada mais novo que a tela de começo, nem com posições deslocadas (aí a página pode vir curta, nunca errada); degradação controlada sem posições dos invólucros e com invólucro que não é desenhado. Checagens: build e typecheck ok; shared 121, bridge 118, extension 948, mcp 415 (16 skipped).

#### Ao vivo (só contagens; conversa lida já usada antes, nada marcado, sem envio)
- Antes da correção (com trace): 2 páginas de 25, a terceira com 8 e `top`, a quarta MESSAGE_NOT_FOUND.
- Com a correção: 8 páginas de 25 (225 mensagens) e 10 páginas (264), 0 ids repetidos, a leitura seguinte sem before de volta ao fim.
- Com o código final revisado: 10 páginas seguidas (267 mensagens, 0 repetidas; 2–10,5 s por página; a décima parou em `top` com 17, no começo do histórico carregado, o mesmo ponto em todas as rodadas), e a leitura seguinte voltou ao fim.
- No fim: a conversa consigo mesmo, que estava aberta, foi reaberta; nenhuma marca mexida; bridge parada; a extensão instalada é a desta branch (sem a 2.5).
- Privacidade: diff main...HEAD sem nomes lidos ao vivo (só "WhatsApp" e palavras comuns), sem token, sem usuário do Windows.

#### Pendências
- O começo do histórico carregado (`top`) parece ser o limite do que o WhatsApp Web tem da conversa; não conferido se há um botão de carregar mais antigas do celular nesse ponto.
- Seguem as pendências antigas: SEARCH_NOT_EMPTY com texto do usuário, homônimas reais pela pesquisa, botão de limpar a pesquisa e arquivadas na pesquisa sem teste ao vivo; o seletor da contagem de não lidas do botão de rolar sem confirmação.

#### Para o usuário
- Paginar uma conversa para trás agora funciona além de ~100 mensagens (até o começo do que o WhatsApp Web tem carregado).
- Depois de testes da 1.6, a extensão instalada é a da branch da 1.6; quando a main tiver tudo, rodar o deploy:win da main.

### 2026-12-19 — Claude

**Revisão do coordenador da T4: aceita; a sessão fica em review (só o usuário põe done).**

- Li o diff da T4 (a3ff662..25448ad: messages.ts, testes de rolagem, shared, arquitetura.md). O fillGapBelow só desce quando a página corta num invólucro abaixo da tela; o ponto mais baixo (floorTop) nunca deixa o pé da tela passar da before nem de linha mais nova no DOM, então nunca chega às mensagens novas do fim; confere as posições antes de descer e desiste da leitura se não batem; cada movimento só começa se cabe no orçamento. O trace de debug só tem posições e contagens.
- Reexecutei na worktree, sobre a main 7b089bf: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 121, bridge 118, extension 948, mcp 415 + 16 pulados (da main).
- Integrada na main por `git merge --ff-only worktree-session-1-6` (25448ad). Ao vivo (do subcoordenador): 10 páginas de 25 seguidas, 267 mensagens, 0 repetidas, leitura seguinte de volta ao fim.
- Sem teste ao vivo (registrado acima): SEARCH_NOT_EMPTY com texto do usuário, homônimas reais pela pesquisa, o botão de limpar a pesquisa, conversas arquivadas na pesquisa e o seletor da contagem no botão de rolar até o fim.
- Para o usuário: reconectar o `zap` em /mcp depois do merge.
