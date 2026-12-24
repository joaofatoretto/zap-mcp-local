---
status: done
priority: P3
estimate: M
depends_on: [session-4.2]
assignee: claude
done_at: 2026-12-23T18:25:11-03:00
---
# Sessão 4.3 — Iniciar conversa com número não salvo

## Objetivo
É possível começar uma conversa com um número que não está nos contatos (por exemplo um consultório médico), digitado pelo próprio usuário, confirmando o perfil que o WhatsApp mostra antes de qualquer rascunho e com o mesmo fluxo de aprovação e envio da sessão 4.1, sem nunca virar envio em massa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Abrir conversa por número.** Pelo painel Nova conversa do WhatsApp Web, como uma pessoa (buscar o número e clicar no resultado); o número vem só do usuário na conversa com o Claude, nunca de conteúdo do WhatsApp, e é validado (formato internacional).
- [x] **T2 — Confirmar quem é.** Antes de qualquer rascunho, mostrar ao usuário o que o WhatsApp exibe para o número (nome do perfil, aviso de que não está nos contatos) e esperar a confirmação; número sem WhatsApp dá erro claro.
- [x] **T3 — Rascunho e envio aprovado.** Mesmo fluxo de rascunho, aprovação no painel e envio da 4.1, com um teto diário próprio e baixo para números novos e uma conversa nova por vez.
- [x] **T4 — Testes.** Fixtures com números inventados; teste real só com um número do próprio usuário ou de alguém de confiança presente; número nenhum em log, teste ou registro da sessão.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-20 — Claude

**Início (subcoordenador, execução autônoma; worktree `.claude/worktrees/session-4-3`, branch `worktree-session-4-3`, de main 54aea98).** Dependência 4.2 done (a 4.6 também). A 4.5 (testes ao vivo) está em andamento com outro agente no Chrome do Zap: nesta sessão nada ao vivo (sem bridge, deploy, Chrome, sonda nem tools do Zap); tudo contra fixtures com dados inventados, e as conferências ao vivo ficam como roteiro para o usuário. Detalhes e Pronto quando estavam vazios: critérios definidos aqui antes de implementar.

**Desenho:** reaproveita o caminho da 4.2/4.6 (fila de rascunhos, aprovação com dois cliques no painel, fila de envios, bilhete, teto diário, limite de ritmo, auditoria), em duas etapas:
1. `lookup_number {number}` (tool nova do MCP e método da bridge): abre "Nova conversa", digita o número na pesquisa do painel como uma pessoa, lê o que o WhatsApp mostra para ele e fecha o painel pelo Voltar, sem clicar em nenhum resultado. Devolve o perfil (título e linha de baixo do resultado) dentro do delimitador de conteúdo não confiável, com a nota de mostrar ao usuário e esperar a confirmação. O service worker guarda essa consulta (número e perfil) em `chrome.storage.session` por 30 min.
2. `propose_draft` com `new_number: true` (chat = o número): o service worker só aceita com uma consulta recente desse número e anexa ao rascunho o perfil da própria consulta (nunca um que o Claude mande). O cartão do painel mostra o número, o perfil que o WhatsApp mostrou e o aviso de que não está nos contatos; a confirmação do envio repete. No aceite ou no envio aprovado: `check_new_chat {number}` (conversa que já existe com esse número e não lida: `CHAT_UNREAD`), `open_number {number, profile}` (o mesmo painel; só clica com exatamente um resultado com o número e o mesmo perfil da consulta), `type_draft` e, no envio, `send_draft` com o bilhete.

#### Critérios de aceite
- **T1 — Abrir conversa por número.**
  - O número vem só do usuário, nunca de conteúdo do WhatsApp (as descrições das tools e a regra 2 das instruções do servidor dizem isso). Validação no `@zap/shared` (`phoneNumberSchema`/`normalizePhone`): formato internacional obrigatório, começando com `+`; só dígitos ASCII, espaços, `-`, `.`, `(` e `)`; sem os separadores, `+` e 8 a 15 dígitos sem zero na frente (E.164); +55 com 12 ou 13 dígitos, e com 13 o primeiro dígito do assinante é 9. Inválido: `BAD_REQUEST` sem repetir o número, nada aberto. Daí em diante só a forma canônica (`+` e dígitos).
  - `open_number {number, profile}`: método da bridge e do content script, não é tool do MCP, e o `/rpc` o recusa sempre (403, como o `send_draft`): só os fluxos do painel o usam. `lookup_number` pelo `/rpc` espera um fluxo do painel acabar (409 `BUSY`, como o `open_contact`).
  - Os dois: botão "Nova conversa", pesquisa do próprio painel, digitação de pessoa, nunca Enter; confere que a pesquisa ficou com o número; espera os resultados assentarem; lista inteira (sem rolar, `list-item-0..N-1` sem buracos), como o `open_contact`. Candidata = linha cujo título ou linha de baixo, reduzidos aos dígitos, são exatamente o número; a linha "(você)" nunca. Nenhuma: `NUMBER_NOT_FOUND` (mensagem clara: confira o número com o código do país; ele pode não ter WhatsApp). Mais de uma, linha ilegível ou lista incompleta: `NUMBER_AMBIGUOUS`. A linha com o número numa seção de contatos: `NUMBER_IS_CONTACT` (usar o nome do contato como o usuário diz). Painel, pesquisa ou digitação que falham: `CONTACT_SEARCH_FAILED`. O painel é sempre fechado em falha e no `lookup_number`; erros só com contagens, nunca o número nem texto da tela.
  - `open_number` relê a linha logo antes do clique; o perfil (título e linha de baixo, pela `chatNameKey`) tem que ser o da consulta, senão `NUMBER_PROFILE_CHANGED` e nada é clicado. Depois do clique: painel fechado e cabeçalho com o número (mesmos dígitos) ou com o título da linha; anota a marca de abertura (baseline.ts) como o `open_contact`. Prazo 25 s.
  - Seletores novos só em `selectors.ts` (rótulos das seções, `NUMBER_SECTION_LABELS`, e o que mais for preciso), com a confiança no `dom-map.md` (suposições até a sonda ao vivo).
- **T2 — Confirmar quem é.**
  - Tool `lookup_number {number}` do MCP: a descrição diz que o número vem só do usuário, que nada é aberto, digitado nem enviado, e que o Claude mostra ao usuário o que o WhatsApp exibe e espera ele confirmar antes do `propose_draft` com `new_number`. Resultado `{number, profile: {title, subtitle?}}` dentro do `untrusted()`; notas fora. Erros sem o perfil.
  - O service worker guarda a consulta (número canônico, perfil, hora; no máximo 5, validade 30 min) e conta as consultas do dia (`NUMBER_LOOKUP_DAILY_CAP` = 10 em `chrome.storage.local`, contadas antes de ir à aba; ilegível conta como teto; código `NUMBER_LOOKUP_CAP`): consultar números em massa (quem tem WhatsApp e com que nome) também é abuso.
  - `propose_draft` com `new_number`: sem `index`, `quote` nem `new_chat`; número validado no MCP e no service worker; sem consulta válida desse número, `NUMBER_NOT_CHECKED` (nada na fila). O perfil do rascunho vem só da consulta guardada; o payload do MCP não aceita perfil.
  - Painel: selo "Número novo", o número, "O WhatsApp mostra: …" (por `textContent`) e o aviso de que não está nos contatos e de conferir se é a pessoa certa; a confirmação do envio repete o número, o perfil e a contagem de números novos do dia.
- **T3 — Rascunho e envio aprovado.**
  - `draftPayloadSchema` ganha `newNumber: true` e `profile` (só com `newNumber`, e obrigatório com ele); com `newNumber`, `chat` é o número canônico, sem `index`, `quote` nem `newChat`. Filas, resumos (`list_drafts`/`list_sends`), aceite e envio levam os dois.
  - `runDraftFlow`/`runSendFlow` com `newNumber`: `check_new_chat {number}` (a pesquisa da lista com o número; linha com os mesmos dígitos não lida: `CHAT_UNREAD`; homônimas: `CHAT_AMBIGUOUS`), `open_number {number, profile}`, `type_draft {chat: o título aberto}` e `send_draft` com o bilhete. Nunca `allowUnread` nem `allowMarked`.
  - Teto próprio: `NEW_NUMBER_DAILY_CAP` = 3 envios por dia para números novos, contado no `authorize` junto com o teto geral de 20 (`chrome.storage.local`, só data e contagem; ilegível conta como teto). O `authorize` de um item `newNumber` compara os dígitos do título com o número da fila.
  - Uma conversa nova com número de cada vez: no máximo um item `newNumber` somando a fila de rascunhos e a de envios; outro número dá `NEW_NUMBER_BUSY`; o mesmo número só substitui o rascunho pendente (aprovado fica congelado).
  - Nenhum caminho novo de aprovação.
  - Auditoria e logs: um `chat` ou `number` com forma de telefone sai como `[número]` (bridge e extensão); nenhum número em log.
- **T4 — Testes.** Números só das faixas reservadas para ficção (Reino Unido e EUA) e de exemplos óbvios. Testes do schema do número, do payload, dos fluxos, do content script (fixture do painel com o número digitado: um resultado, nenhum, dois, contato salvo, "(você)", perfil mudado, lista incompleta, sem Enter), do service worker (consulta guardada, teto de consultas, `NUMBER_NOT_CHECKED`, perfil anexado, um por vez, teto de envios, `authorize` por dígitos), da bridge (aceite e envio com `newNumber`, `/rpc` 403 e 409, auditoria mascarada), do MCP (tool nova, delimitador, notas, `new_number`) e do painel. O teste ao vivo fica com o usuário, só com o número de alguém de confiança presente (roteiro no fim).

#### Fora do escopo
- Salvar o contato (sessão 4.4). Envio sem aprovação, em lote ou para vários números. O botão "Número de telefone" do painel (alternativa se a pesquisa não mostrar o número ao vivo: follow-up). Qualquer conferência ao vivo nesta sessão.

#### Pronto quando
- Na worktree, depois do `git rebase main`, `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes, com os testes novos de cada camada.
- Revisão de segurança independente (quem pode receber uma mensagem, consulta em massa, número fora de log) sem achado aberto.
- Diff e arquivos novos conferidos: nenhum dado do WhatsApp do usuário nem telefone real.
- Roteiro ao vivo (sonda do painel com um número digitado; teste com o número de alguém de confiança presente) no registro, para o usuário.

### 2026-12-20 — Claude

**Andamento (subcoordenador).** Contrato no `@zap/shared` (390b468) feito por um implementador e conferido por mim; depois três implementadores em paralelo na worktree: B (content script: `number.ts` com `lookup_number`/`open_number`, refatoração do painel em `contact.ts` sem mudar o `open_contact`, `check_new_chat {number}`, fixture e `dom-map.md`), C (service worker: `numberchecks.ts`, roteamento, filas de rascunhos e de envios, tetos, painel) e D (bridge, MCP, `arquitetura.md` e READMEs). Li o `number.ts` inteiro e os diffs do `sends.ts`, `logic.ts`, `server.ts` e `audit.ts`, e reexecutei as checagens: build e typecheck sem erros; testes verdes em shared 167, bridge 138, extension 1183, mcp 439 (+16 pulados). Varri o diff atrás de telefones: só números de faixas de ficção e exemplos óbvios. Commit 190483f. T1 a T3 marcadas; a revisão de segurança independente está em andamento.

### 2026-12-20 — Claude

**Sessão feita (subcoordenador, execução autônoma): T1 a T4 prontas e conferidas nos testes automáticos, em review; nada foi feito ao vivo.** Branch `worktree-session-4-3` (worktree `.claude/worktrees/session-4-3`), commits 390b468 (contrato), 190483f (a sessão) e 84dd54f (correções da revisão de segurança). O `git rebase main` no fim não teve o que fazer (a main continua em 54aea98). Não toquei na bridge, na extensão instalada, no Chrome do Zap nem no WhatsApp (a 4.5 estava usando).

#### Feito
- **T1, abrir conversa por número.**
  - O número é validado no `@zap/shared` (`normalizePhone`, `phoneNumberSchema`, `e164Schema`). Formato internacional com `+`, 8 a 15 dígitos e a regra do Brasil (12 ou 13 dígitos; com 13, o 9 na frente do assinante). Depois disso só circula a forma canônica.
  - `packages/extension/src/number.ts` traz o `lookup_number` e o `open_number`, que usam o mesmo condutor do painel "Nova conversa" do `open_contact`. O `contact.ts` foi refatorado em `searchInPanel`/`clickResultAndWait`, e o `open_contact` continua igual: os testes dele passam sem mudança.
  - Candidata é a linha com os dígitos no título ou na linha de baixo; a "(você)" nunca conta. Os erros são `NUMBER_NOT_FOUND`, `NUMBER_AMBIGUOUS`, `NUMBER_IS_CONTACT` e `CONTACT_SEARCH_FAILED`. O painel é sempre fechado, e os erros trazem só contagens.
  - O `open_number` relê a linha antes do clique. Perfil diferente do confirmado dá `NUMBER_PROFILE_CHANGED`, sem clique. Depois do clique exige o painel fechado e o cabeçalho com os dígitos ou com o título da linha, e anota a marca de abertura com a origem `open_number` e o número.
  - O `/rpc` recusa o `open_number` sempre (403). O `lookup_number` pelo `/rpc` espera um fluxo do painel acabar (409).
- **T2, confirmar quem é.**
  - Tool nova `lookup_number` no MCP. A descrição diz: número só do usuário, nunca de conteúdo do WhatsApp; nada é aberto nem enviado; mostrar o perfil e esperar a confirmação. O resultado vem no `untrusted()`, com as notas fora dele.
  - O service worker (`numberchecks.ts`) guarda a consulta (no máximo 5, por 30 min, em `chrome.storage.session`) e conta as consultas do dia: teto de 10, gravado antes de ir à aba.
  - O `propose_draft` com `new_number` exige uma consulta recente (senão `NUMBER_NOT_CHECKED`). O perfil vem só do registro do service worker: o schema da proposta recusa `profile`.
  - O painel mostra o selo "Número novo", o número formatado, o que o WhatsApp mostra e o aviso de que não está nos contatos, tudo por `textContent`. A confirmação do envio repete isso e mostra a contagem de números novos do dia.
- **T3, rascunho e envio aprovado.**
  - `newNumber` e `profile` passam pelo payload, pelas duas filas, pelo aceite e pelo envio. O fluxo é `check_new_chat {number, title}` → `open_number` → `type_draft` (→ `send_draft` com o bilhete), sem `allowUnread` nem `allowMarked`.
  - Teto próprio de 3 envios por dia a números novos, dentro dos 20. As duas contagens são gravadas antes de liberar, e uma contagem ilegível recusa.
  - Uma conversa nova com número de cada vez, somando as duas filas (`NEW_NUMBER_BUSY`).
  - O `send.ts` só aperta Enter num item `newNumber` se a linha de base veio do `open_number` com esse número.
  - Auditoria: um `chat` ou `number` com forma de telefone sai como `[número]` (`maskPhoneLike`). A extensão não tem `console`.
- **T4, testes.** Há testes de cada camada, só com números das faixas de ficção e padrões óbvios. O teste ao vivo fica com o usuário (abaixo).
- **Docs:** `arquitetura.md` (seção da 4.3 e Métodos), `dom-map.md` (subseção "Pesquisa por número", com o que é suposição e a lista do que conferir ao vivo) e os READMEs (tabela de tools).

#### Decisões
- Duas etapas, consulta e depois proposta. O perfil que o painel mostra vem da consulta que a própria extensão observou, nunca do Claude. O usuário confere o perfil duas vezes: na conversa com o Claude e no cartão do painel.
- Consultas também têm teto (10 por dia): saber quem tem WhatsApp, e com que nome, também é abuso.
- O envio aceita o cabeçalho pelos dígitos ou pelo título do perfil confirmado, porque uma conta comercial provavelmente mostra o nome. A amarração forte é a origem da marca de abertura.
- Número que é de um contato salvo dá `NUMBER_IS_CONTACT`: o usuário usa o nome com `new_chat`.
- Na pesquisa da lista pelo número, qualquer conversa não lida fora de "Mensagens" para o fluxo (`CHAT_UNREAD`, falha fechada).

#### Revisão
- Implementadores: A (contrato), B (content script), C (service worker, filas e painel), D (bridge, MCP e docs) e F (correções). Li o `number.ts` inteiro e os diffs do `sends.ts`, `logic.ts`, `server.ts`, `audit.ts`, `send.ts`, `baseline.ts` e `chatcheck.ts`, e reexecutei as checagens a cada rodada.
- Revisão de segurança independente (Opus), duas passadas.
  - Primeira passada, "aprovar com ajustes", com 1 médio e 2 baixos. Médio: uma conversa que já existe com o número, não lida e mostrada pelo nome de um perfil comercial passava pela conferência só por dígitos. Baixos: o envio estava preso só ao título; um exemplo de telefone num comentário.
  - Os três foram corrigidos em 84dd54f: `check_new_chat {number, title}` com a falha fechada, a origem `open_number` exigida antes do Enter e o exemplo trocado.
  - Segunda passada: "aprovar", sem achado aberto e sem regressão no caminho por nome.

#### Evidência (só contagens)
Depois do rebase, na worktree, `pnpm -r build` e `pnpm -r typecheck` saíram sem erros, e `pnpm -r test` ficou verde:

| Pacote | Testes | Antes da sessão |
|---|---|---|
| shared | 167 | 132 |
| bridge | 138 | 121 |
| extension | 1201 | 1092 |
| mcp | 439 (+16 pulados) | 426 (+16) |

Privacidade: varri o diff inteiro atrás de trechos com cara de telefone. Só há números das faixas de ficção do Reino Unido e dos EUA e padrões brasileiros de zeros e noves; nomes inventados; sem token nem caminhos do Windows.

#### Pendências
- **Nada foi conferido ao vivo.** A forma dos resultados de um número na pesquisa do painel é suposição. Os 8 itens "a conferir ao vivo" do `dom-map.md` incluem:
  - o título, a linha de baixo e o cabeçalho de seção da linha do número;
  - o que aparece para um número sem WhatsApp;
  - um contato salvo digitado pelo número;
  - se o campo aceita o `+` sem reformatar;
  - se a pesquisa da lista acha a conversa que já existe, pelo número formatado ou pelo nome comercial;
  - o cabeçalho de uma conversa com número não salvo;
  - se é preciso o botão "Número de telefone".

  Tudo falha para o lado seguro, mas a função pode não achar nada até ser ajustada.
- Efeito colateral aceito (falha fechada): uma conversa não lida qualquer nos resultados da pesquisa pelo número, ou uma conversa salva com o mesmo nome do perfil comercial, para o fluxo.
- Um rascunho de um segundo número pode ficar pendente no painel numa corrida rara entre proposta e aprovação. Ele não é aprovado nem enviado (o `approve` recusa).

#### Para o usuário
- Depois do merge: `pnpm build`, reinicie a bridge, rode `pnpm --filter @zap/extension deploy:win` (sem permissão nova) e reconecte o `/mcp`.
- **Sonda do painel:**
  1. Com a janela do WhatsApp visível, abra "Nova conversa" e digite na pesquisa o número de alguém de confiança, em formato internacional (+ e o código do país).
  2. Peça ao Claude um `dom_probe` com `root: app` e `collapseRepeats: false`, com a saída só no scratchpad.
  3. Responda os itens "a conferir ao vivo" do `dom-map.md` (Pesquisa por número). Repita com um número que não tem WhatsApp, se tiver um à mão.
  4. Feche o painel.
- **Consulta:** peça ao Claude um `lookup_number` com o número dessa pessoa. O painel do WhatsApp deve abrir e fechar sem abrir conversa, e o Claude deve mostrar o perfil e pedir sua confirmação.
- **Aceite:** depois de confirmar, peça um `propose_draft` com `new_number`.
  1. No painel, confira o selo "Número novo", o número, o perfil e o aviso.
  2. Clique em "Aceitar". O Zap deve abrir a conversa pelo "Nova conversa" e digitar o texto, sem enviar.
  3. Apague o texto.
- **Envio (com a pessoa avisada e presente):** o mesmo, com "Enviar…" e "Confirmar envio". A mensagem deve sair uma vez só, para esse número, e o painel deve dizer "Números novos hoje: 1 de 3".
- **Casos de erro:**
  - um número mal digitado (sem + ou curto) deve dar erro sem abrir nada;
  - um número de um contato salvo deve dar `NUMBER_IS_CONTACT`;
  - um segundo número com o primeiro ainda pendente deve dar `NEW_NUMBER_BUSY`;
  - o seu próprio número deve ser recusado (a linha "(você)" nunca conta).
- No `audit.log`, as linhas desses passos devem ter `[número]` no lugar do número.
- Se nada for achado, mande a sonda ao Claude para ajustar os seletores e a classificação.

#### Para a sessão 4.4 (salvar contato novo)
- O número chega validado e canônico pelo `lookup_number`, e o registro da consulta fica no service worker (`numberchecks.ts`).
- Os passos do painel "Nova conversa" estão em `contact.ts` (`searchInPanel`/`clickResultAndWait`), e o `number.ts` mostra como reaproveitar.
- O botão "Novo contato" (`new-chat-drawer-new-contact-cell`) está no `dom-map.md`, ainda sem seletor.
- Depois de salvo, o número passa a dar `NUMBER_IS_CONTACT`, e a conversa nova passa a ser pelo nome com `new_chat`.

### 2026-12-20 — Claude

**Revisão do coordenador desta execução: aceita, fica em review (o teste ao vivo é do usuário).**

- Li o diff dos 3 commits (390b468, 190483f, 84dd54f), com atenção a quem pode receber uma mensagem: `normalizePhone`/`e164Schema` (formato internacional, regra do Brasil); `number.ts` inteiro (`lookup_number` fecha o painel sem clicar; `open_number` só clica com exatamente uma linha com os dígitos, fora da seção de contatos, com o perfil confirmado, relida antes do clique); `numberchecks.ts` (consulta guardada 30 min no storage.session, teto de 10 consultas por dia contado antes da aba); `propose_draft` com `new_number` sem perfil vindo do Claude (o service worker anexa o da consulta); `sends.ts` (um número novo de cada vez, teto de 3 por dia dentro dos 20, contagens gravadas antes de liberar); `send.ts` (Enter só na conversa aberta pelo `open_number` com esse número); bridge (`open_number` pelo `/rpc` dá 403, `lookup_number` espera o fluxo do painel, auditoria com `[número]`); MCP (perfil só dentro do `untrusted()`, descrições dizem que o número vem só do usuário); painel só por `textContent`.
- Conferi que há testes para o 403 do `open_number`, a origem exigida antes do Enter e o perfil recusado no `propose_draft`.
- Reexecutei na worktree (sobre a main 54aea98): `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 167, bridge 138, extension 1201, mcp 439 + 16 pulados.
- Privacidade: os trechos com cara de telefone das linhas novas do diff são todos inventados (faixas de ficção e padrões óbvios); comparei o diff com o banco local sem imprimir os dados: só palavras comuns e datas coincidem; sem token nem caminhos do Windows.
- Integrada na main por `git merge --ff-only worktree-session-4-3`. Nenhuma bridge, deploy nem conferência ao vivo nesta execução (a 4.5 estava com o Chrome do Zap).
- Falta (só com o usuário): a sonda do painel com um número digitado e o teste ao vivo com o número de alguém de confiança presente, pelo roteiro acima.
