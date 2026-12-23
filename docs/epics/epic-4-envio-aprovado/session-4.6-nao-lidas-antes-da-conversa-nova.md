---
status: done
priority: P1
estimate: M
depends_on: [session-4.2, session-1.6]
assignee: claude
done_at: 2026-12-20T00:51:23-03:00
---
# Sessão 4.6 — Não lidas antes da conversa nova

## Objetivo
O envio aprovado e o aceite do painel com new_chat nunca abrem pelo Nova conversa uma conversa que já existe com mensagens não lidas, mesmo quando ela está além do trecho da lista que o list_chats lê: antes do open_contact, o nome é procurado pela pesquisa da lista, sem clicar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Conferência pela pesquisa.** Antes do open_contact, procurar o nome pela pesquisa da lista sem clicar (reaproveitando o findChatRow do verifyOpenRow): não lida dá CHAT_UNREAD, homônimas dão CHAT_AMBIGUOUS, lida ou nenhuma segue; a pesquisa sempre limpa.
- [x] **T2 — Lista das não lidas no fluxo.** Decidir se o list_chats das não lidas antes do open_contact continua (com strictUnreadList) ou sai do runDraftFlow e do runSendFlow, e documentar.
- [x] **T3 — Testes.** Página falsa da pesquisa e casos no sendflow e no draftflow (não lida além do trecho lido, homônimas, aba escondida, pesquisa com texto do usuário).
- [x] **T4 — Sonda ao vivo só de leitura.** Com a liberação do coordenador: a conferência pela pesquisa para um nome lido e um não lido, sem abrir nem clicar, pesquisa limpa no fim.
- [x] **T5 — Docs.** arquitetura.md (Envio aprovado, Decisões e limites) e o roteiro do teste manual da 4.5.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

#### Critérios de aceite e Pronto quando (definidos antes de implementar)

Desenho: um método novo da bridge, `check_new_chat {name}` (não é tool do MCP; conta no limite de ritmo e é auditado como os outros), que o `runDraftFlow` chama antes do `open_contact` quando `newChat` (no aceite do painel e, pelo `runSendFlow`, no envio aprovado). Ele reaproveita a pesquisa da lista do `findChatRow` (sessão 1.6: digitação de pessoa, espera dos resultados, leitura da seção "Conversas" e limpeza) e nunca clica em linha nem abre conversa.

**T1 — Conferência pela pesquisa (critérios):**
- Caixa de pesquisa com texto (do usuário): `SEARCH_NOT_EMPTY`, nada digitado nem apagado.
- Uma linha montada da lista com o nome (sem maiúsculas nem acentos) e não lida (contagem, bolinha ou menção): `CHAT_UNREAD`, sem digitar nada.
- Aba em segundo plano (a pesquisa precisa dela visível) ou sem a caixa de pesquisa: falha fechada (`TAB_HIDDEN` / `SEARCH_NOT_FOUND`), nada digitado.
- Com a aba visível: digita o nome na pesquisa, espera os resultados (sem resultados a tempo: `SEARCH_INTERRUPTED`). Qualquer linha dos resultados fora da seção "Mensagens" com o nome e não lida: `CHAT_UNREAD`. Mais de uma conversa com o nome na seção "Conversas": `CHAT_AMBIGUOUS`. A seção "Conversas" sem prova de estar inteira entre as linhas desenhadas: `CHAT_AMBIGUOUS` (falha fechada). Uma conversa lida com o nome, ou nenhuma: sucesso (`{existing: true|false}`) e o fluxo segue para o `open_contact`.
- A pesquisa é sempre limpa antes de voltar (sucesso, falha e exceção); se a limpeza não deixar a caixa vazia, falha (`CHAT_OPEN_FAILED`), o contato não é aberto. Mensagens de erro só com contagens, nunca nomes da tela.
- Pelo `/rpc`, durante um aceite ou envio do painel: `BUSY` (409), como o `open_contact`.

**T2 — Lista das não lidas:** o `list_chats` das não lidas antes do `open_contact` sai do `runDraftFlow` (e o `strictUnreadList` do `runSendFlow`): a pesquisa cobre qualquer conversa com o nome, em qualquer posição da lista, e o `list_chats` só via um trecho (e rolava a lista do usuário por até dezenas de segundos). Aceite e envio com `newChat` passam a exigir a aba visível (falha fechada). Documentado em arquitetura.md.

**T3 — Testes:** página falsa da pesquisa para o `checkNewChat` (não lida além das linhas montadas só achada pela pesquisa, homônimas, seção incompleta, aba escondida, pesquisa com texto do usuário, resultados que não vêm, limpeza que falha, exceção no meio, linha montada não lida, conversa lida, nenhuma); `runDraftFlow`/`runSendFlow` (ordem dos passos, cada erro do `check_new_chat` para antes do `open_contact`, resposta fora do formato); bridge (aceite e envio com `newChat`, `/rpc` `BUSY` durante fluxo do painel); extensão (`handleRequest` encaminha e valida os parâmetros) e mensagens do painel para os códigos novos no modo conversa nova.

**T4 — Sonda ao vivo (só leitura, com a liberação do coordenador):** `check_new_chat` para um nome lido da lista que está lido (espera sucesso `existing: true`) e para um não lido (espera `CHAT_UNREAD`), sem abrir nem clicar; caixa de pesquisa vazia no fim. Saídas só no scratchpad; o registro traz contagens.

**T5 — Docs:** arquitetura.md (Envio aprovado, Conversa nova com contato salvo, Métodos, Decisões e limites) e o roteiro do teste manual da 4.5 (no registro, "Para o usuário").

**Pronto quando:** `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes na worktree depois do `git rebase main`; revisão de código e revisão de segurança independentes sem achado aberto; sonda ao vivo com os dois resultados esperados e a pesquisa vazia no fim (ou, sem liberação, registrada como pendente); diff conferido contra dados do WhatsApp; status review.

Linha de base (main 781e1b8): build e typecheck verdes; testes shared 130, bridge 121, mcp 418 (+16 skipped), extension 1029 de 1030 (1 timeout em messages-scroll.test.ts sob carga, passa sozinho: preexistente).

### 2026-12-19 — Claude

#### Fechamento (subcoordenador da 4.6)

**O que foi feito**
- T1: método novo `check_new_chat {name}` (`packages/extension/src/chatcheck.ts`; não é tool do MCP; conta no limite de ritmo e é auditado). Procura o nome pela pesquisa da lista de conversas, com a mesma digitação do `findChatRow` (`typeSearchQuery`, extraído de `findBySearch` sem mudar o comportamento), nunca clica em linha, nunca abre conversa e sempre limpa a pesquisa (sucesso, falha e exceção). Pesquisa com texto do usuário: `SEARCH_NOT_EMPTY`, nada tocado. Linha montada não lida com o nome: `CHAT_UNREAD` sem digitar. Aba escondida: `TAB_HIDDEN`. Filtro da lista que não é "Tudo" nem "Não lidas" (ou sem saber qual): `CHAT_OPEN_FAILED` antes de digitar, sem clicar no filtro. Nos resultados, fora de "Mensagens": não lida (contagem, bolinha ou menção, inclusive numa seção de rótulo desconhecido) dá `CHAT_UNREAD`; linha sem nome legível, homônimas (sem o cabeçalho "Conversas", contadas em todas as seções) ou a seção "Conversas" sem prova de estar inteira dão `CHAT_AMBIGUOUS`; resultados que não vêm, ou nenhuma linha de resultado sem o `aria-rowcount` 0, dão `SEARCH_INTERRUPTED`. Pesquisa que não ficou vazia: falha (o sucesso vira `CHAT_OPEN_FAILED`). Lida ou nenhuma: `{existing}` e o fluxo segue para o `open_contact`. Pelo `/rpc`, durante aceite ou envio do painel: 409 `BUSY`.
- T2 (decisão): o `list_chats` das não lidas saiu do `runDraftFlow` com `newChat`, e o `strictUnreadList` saiu do `runSendFlow`. A pesquisa cobre qualquer posição da lista pelo nome, e o `list_chats` só lia um trecho (e rolava a lista do usuário). A conferência das linhas montadas no próprio `open_contact` continua como defesa em profundidade. Mudança de comportamento: o aceite com `newChat` agora também exige a aba visível (antes seguia só com as linhas montadas).
- T3: testes na página falsa da pesquisa (`findsearch.test.ts`: 20 casos do `check_new_chat`), nos fluxos (`draftflow.test.ts`, `sendflow.test.ts`), no contrato (`newchat.test.ts`), na bridge (`accept.test.ts`, `send.test.ts`, com o `BUSY` do `/rpc`), no `handleRequest` (`logic.test.ts`) e nas mensagens do painel (`drafts.test.ts`, `sends.test.ts`).
- T4: sonda ao vivo (só leitura), com a liberação do coordenador, depois de a 4.5 parar a bridge dela. Feito: `deploy:win` da worktree e bridge própria na 47821. `list_chats {limit: 60}` com a aba visível. `check_new_chat` num nome lido de índice 25 deu `{existing: true}` (8,5 s). Num não lido com contagem de índice 29, fora das linhas montadas, deu `CHAT_UNREAD` pela pesquisa (5,5 s). Um `list_chats {limit: 1}` no fim deu ok (pesquisa vazia). Depois, as duas conversas seguiam com o mesmo estado e a mesma contagem. Nenhum clique em linha; a conversa aberta pela 4.5 não foi tocada. A bridge foi parada no fim. Saídas só no scratchpad; aqui, só contagens.
- T5: `docs/arquitetura.md` (Envio aprovado, Decisões e limites, Conversa nova com contato salvo: fluxo, mensagens e limites, e Métodos: item do `check_new_chat` e trava da aba).
- Painel: o `CHAT_AMBIGUOUS` de conversa nova tem mensagem própria (abrir a conversa no WhatsApp ou pedir o nome completo, sem falar em index). Quando o `check_new_chat` fica sem resposta, a mensagem diz que nada foi aberto e pede para conferir a pesquisa da lista.

**Revisões:** revisão de código e revisão de segurança independentes (Opus, esforço high), nenhum achado bloqueante. Os achados importantes e menores (filtro da lista, linha sem nome, homônimas sem cabeçalho, grid vazio, frases do painel, sem resposta no check) foram corrigidos em 2fea43f. A ressalva da segunda passada de segurança (só cabeçalhos sem linha de resultado) foi corrigida em 2db8585. A segunda passada confirmou os achados 1 a 4 fechados.

**Evidência:** depois do `git rebase main` (limpo; o branch já estava sobre 781e1b8), `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes: shared 128, bridge 121, extension 1052, mcp 418 (+16 skipped). Linha de base: extension 1030 e shared 130 (sem os testes do `list_chats` antigo). Um timeout de `messages-scroll.test.ts` só sob carga, preexistente, passa sozinho. O diff foi conferido contra os 60 nomes lidos na sonda: nenhum nome do WhatsApp entrou (só uma palavra comum, que já estava no código e nos docs). Fixtures só com nomes inventados.

**Branch:** `worktree-session-4-6`, commits 4c7e99d, 3b6e320, 2fea43f e 2db8585. A extensão instalada no Chrome do Zap ficou com a build desta worktree.

**Pendências / a conferir ao vivo (4.5):**
- se a pesquisa do WhatsApp acha uma conversa por um nome escrito sem acento;
- se mostra conversas arquivadas;
- se respeita o filtro ligado (hoje só "Tudo" e "Não lidas" são aceitos);
- como fica o grid quando a pesquisa não acha nada (o check exige o `aria-rowcount` 0);
- se aparece uma seção "Contatos" para um contato sem conversa.

Homônimas lidas param o fluxo (um contato com o mesmo nome de um grupo só recebe conversa nova se o usuário abrir a conversa).

**Para o usuário**
- Conversa nova (aceitar ou enviar pelo painel) agora pede a janela do WhatsApp visível e o filtro "Tudo" (ou "Não lidas") ligado; senão nada é aberto e o painel diz o motivo.
- Uma conversa que já existe com mensagens não lidas, em qualquer posição da lista, não é mais aberta pelo "Nova conversa": o painel mostra "Já existe uma conversa com esse nome, com mensagens não lidas".
- Roteiro do teste manual da 4.5, itens novos:
  1. Proposta `new_chat` para um contato cuja conversa existe, está lida e fica além da primeira tela: deve abrir e digitar.
  2. Idem, com a conversa não lida (contagem) além da primeira tela: deve parar com `CHAT_UNREAD`, sem abrir; a conversa continua não lida.
  3. Contato sem conversa nenhuma: deve seguir para o "Nova conversa" (se der `SEARCH_INTERRUPTED` ou `CHAT_AMBIGUOUS`, anotar como o grid ficou).
  4. Com o filtro "Grupos" ou uma lista ligada: deve parar pedindo o "Tudo".
  5. Com texto digitado na pesquisa da lista: deve parar com `SEARCH_NOT_EMPTY` sem apagar o texto.
  6. Com a janela minimizada: `TAB_HIDDEN`.
  7. Em todos: a pesquisa da lista vazia no fim.
- O passo antigo do roteiro ("lista das não lidas lida com a aba escondida dá `CHAT_OPEN_FAILED`") deixa de valer.

### 2026-12-19 — Claude

**Revisão do coordenador desta execução: aceita; fica em review (só o usuário põe done).** Sessão criada por mim nesta execução, a partir da proposta do subcoordenador da 4.1, como pede a instrução do usuário (pendência importante e grande demais para a 4.1).

- Li o chatcheck.ts inteiro e o diff do fluxo: o check_new_chat nunca clica em linha nem abre conversa, digita só na pesquisa da lista e sempre a limpa (também em exceção); falha fechada em pesquisa com texto do usuário, aba escondida, filtro que não é Tudo nem Não lidas, linha sem nome legível, homônimas, seção sem prova de estar inteira e grid vazio sem a contagem 0; não lida (contagem, bolinha ou menção) dá CHAT_UNREAD. O list_chats das não lidas e o strictUnreadList saíram do runDraftFlow; o /rpc recusa check_new_chat durante um fluxo do painel (409). Nenhum caminho novo de aprovação ou envio.
- Reexecutei na worktree, sobre a main 781e1b8: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 128, bridge 121, extension 1052, mcp 418 + 16 pulados (da main).
- Privacidade: os únicos números no diff são telefones de teste inventados (+55 11 9999-0000 e afins) em casos de recusa; nomes inventados.
- Integrada na main por `git merge --ff-only worktree-session-4-6` (2db8585). Sonda ao vivo só de leitura (do subcoordenador): nome lido fora da tela, existing; não lido fora da tela, CHAT_UNREAD pela pesquisa; pesquisa vazia no fim.
- Muda o comportamento: o aceite de conversa nova agora exige a aba visível.
