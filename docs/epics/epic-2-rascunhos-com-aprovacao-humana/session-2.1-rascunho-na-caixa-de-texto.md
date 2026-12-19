---
status: done
priority: P1
estimate: M
depends_on: [session-1.2]
assignee: claude
done_at: 2026-12-19T02:15:56-03:00
---
# Sessão 2.1 — Rascunho na caixa de texto

## Objetivo
A tool draft_reply abre a conversa e digita o rascunho na caixa de texto em ritmo humano, sem nunca enviar; o usuário revisa e aperta Enter.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Digitação humana.** Inserir texto na caixa do WhatsApp Web com eventos de teclado e pausas variáveis, com quebras de linha.
- [x] **T2 — Tool draft_reply.** Abre a conversa, confirma o contato certo e escreve o rascunho; nunca envia.
- [x] **T3 — Rascunho existente.** Não sobrescrever o que o usuário já digitou; avisar e parar.
- [x] **T4 — Testes.** Fixtures e teste manual.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Feito** (subcoordenador da sessão; um subagente implementou, outro conferiu a digitação num Chromium de verdade com o Lexical de verdade e um terceiro revisou o código):
- **T1 — Digitação humana** (`packages/extension/src/draft.ts`, novo): clique de pessoa na caixa, `focus()`, cursor no fim e um caractere por `document.execCommand('insertText')`, com 45–140 ms entre eles (pausas a mais depois de espaço/pontuação, raramente uma de pensar) e keydown/keyup de enfeite só para um caractere imprimível. Quebra de linha: um `beforeinput` sintético `insertLineBreak` na caixa (no Lexical, o mesmo comando em que o Shift+Enter termina). Nenhum evento de tecla Enter, nenhum `insertParagraph`, nenhum clique em botão: eventos de tecla só saem de `dispatchCharKey` e de edição só de `dispatchEditInput`, que lançam erro para o resto. Orçamento: 20 s digitando, 25 s no total, prazo duro antes de toda inserção; texto longo ou aba escondida (pausas de 1 s ou mais) vão em rajadas maiores, cortadas em fim de palavra. `readComposerText` (em `selectors.ts`) lê a caixa como o usuário vê.
- **T2 — Método `type_draft` e tool `draft_reply`**: o MCP chama `open_chat` e depois `type_draft` com o nome que o `open_chat` devolveu; o `type_draft` confere o título do cabeçalho (`CHAT_MISMATCH`), as não lidas abaixo da tela (`CHAT_UNREAD` sem `allowUnread`) e a caixa (`COMPOSER_NOT_FOUND`) antes de tocar em qualquer coisa, e de novo entre as inserções (`DRAFT_INTERRUPTED`); `verified` diz se a caixa ficou exatamente com o texto. Resposta com as notas "nada foi enviado" fora do delimitador de conteúdo não confiável; em `TIMEOUT` ou queda da bridge no meio, avisa que pode haver rascunho na caixa. Método `clear_draft` (só na bridge, não é tool): apaga só o rascunho exato que nós digitamos.
- **T3 — Rascunho existente**: com texto na caixa, `DRAFT_EXISTS` sem focar nem digitar nada (conferido antes do clique e de novo depois dele); a dica manda pedir ao usuário para enviar ou apagar, nunca limpar.
- **Correção do `open_chat` com a aba escondida** (achado da 1.3): `realPace.sleep` passa por uma mensagem de `MessageChannel` antes do `setTimeout`, para os timers não formarem a corrente que o Chrome acorda só uma vez por minuto em abas escondidas.
- Docs: `arquitetura.md`, `dom-map.md` (caixa de texto e como a digitação funciona), README (en e pt-BR).

**Decisões e desvios:**
- O `execCommand` não dispara `beforeinput` no Chrome. A conferência num Chromium com o lexical 0.54 mostrou que o `execCommand('insertLineBreak')` corrompia o editor (o texto anterior sumia) e o `execCommand('delete')` não apagava; por isso a quebra de linha e o apagar viraram `beforeinput` sintético, e o texto continua no `execCommand('insertText')`.
- Códigos novos: `COMPOSER_NOT_FOUND`, `CHAT_MISMATCH`, `DRAFT_EXISTS`, `DRAFT_INTERRUPTED`, `DRAFT_NOT_STARTED` (nada digitado, dá para tentar de novo) e `DRAFT_MISMATCH` (`clear_draft`). O texto do rascunho recusa caracteres de controle (tab incluído) e os separadores U+2028/U+2029.

**Evidência:**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 24, extension 348, bridge 26, mcp 64 testes, todos passando; typecheck sem erros.
- Testes novos: `draft.test.ts` (página falsa que registra cada ação, jsdom com um Lexical falso e escuta de todos os eventos: nenhum Enter, nenhum `insertParagraph`, nenhum clique em botão; um teste lê o código-fonte), `sleep.test.ts`, mais protocolo, lógica, seletores e tools.
- Chromium 158 headless com o lexical 0.54 e um tratador que imita o envio do WhatsApp (Enter sem Shift), rodando o `draft.ts` do repositório sem mudanças: texto de 4 linhas com linha vazia e emoji, `verified`, 44 inserções, 7,7 s, 0 envios, 0 parágrafos novos, 3 quebras de linha, 0 Enter, 0 cliques; 800 caracteres em 6 linhas, `verified`, 163 inserções, 19,0 s; `clear_draft` deixou a caixa no formato vazio; `DRAFT_EXISTS` não mexeu em nada; foco tirado da caixa no meio parou em ~70 ms sem texto no outro campo.
- WhatsApp real (extensão reinstalada com `deploy:win`, bridge sem reiniciar): `type_draft` e `clear_draft` com um nome inventado deram `CHAT_MISMATCH` (nada tocado); texto com tab e com U+2028 deu `BAD_REQUEST`; MCP de verdade (stdio, `dist/`): `draft_reply` aparece na lista, numa conversa inexistente dá `CHAT_NOT_FOUND`, texto com tab dá `BAD_REQUEST` antes de abrir. `open_chat` em 2 conversas já lidas: 20 de 20 abertas, 0,5–1,05 s, 0 TIMEOUT e 0 BUSY, mas com a aba **visível** (a aba ficou visível durante o teste), então a correção da aba escondida não foi exercitada.
- **Teste de digitação no WhatsApp real não foi feito**: a conversa consigo mesmo ("você") não está entre as 23 conversas montadas com a aba escondida nem entre as 142 que a lista percorreu com a aba visível, e a regra é só digitar nela. Nenhuma conversa não lida foi aberta.
- Privacidade: diff inteiro e arquivos novos comparados com os nomes e prévias lidos no teste (1222 trechos): só palavras comuns do próprio código; sem telefone, token nem caminho do Windows. Saídas só no scratchpad; só contagens aqui.

### Pendências
- **T4 fica aberta**: falta o teste manual de digitação no WhatsApp real.
- Exercitar a correção do `open_chat` com a aba escondida há mais de 5 min (repetir ~10 aberturas de conversas lidas e contar TIMEOUT/BUSY).
- Resposta citada pendente na caixa não é detectada (o rascunho viraria resposta a ela); a conferência da conversa é só pelo título (homônima trocada no instante entre `open_chat` e `type_draft` não é percebida). Registrado em `arquitetura.md`.
- Com 800 caracteres a digitação chega perto dos 20 s; textos longos vão em rajadas grandes.
- A conversa que estava aberta no WhatsApp Web mudou durante o teste (ela não estava entre as linhas que dava para reabrir).

### Para o usuário
- Com a aba do WhatsApp visível, na sua conversa consigo mesmo ("você") já lida: pedir ao Claude um `draft_reply` curto com uma quebra de linha (texto inventado), conferir que aparece na caixa em duas linhas, que **nada foi enviado**, e apagar. Conferir também um emoji e uma linha vazia. Depois, o mesmo com a aba em segundo plano.
- Conferir `DRAFT_EXISTS`: deixar um texto seu na caixa dessa conversa e pedir um `draft_reply` nela; deve recusar sem mexer no texto.
- Reconecte o servidor `zap` (/mcp) para a tool `draft_reply` aparecer. A extensão foi reinstalada; a bridge continua no ar (não foi reiniciada; ela só repassa os métodos). Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T1–T3 aceitas; sessão em review com a T4 (teste manual de digitação no WhatsApp real) aberta para o usuário.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 24, extension 348, bridge 26, mcp 64 testes, todos passando.
- Li `packages/extension/src/draft.ts` procurando qualquer caminho de envio: eventos de tecla só em `dispatchCharKey` (um caractere imprimível; Enter e quebras lançam erro), eventos de edição só em `dispatchEditInput` (`insertLineBreak` e `deleteContentBackward`, o resto lança erro), texto só com o foco e o cursor dentro da caixa, nenhum clique fora da caixa de texto, prazo duro antes de cada inserção. Nenhuma dependência nova no repositório.
- Li a correção do `open_chat` em aba escondida (`unchainedSleep` em `chatlist.ts`): plausível e testada com timers falsos, mas ainda não exercitada no Chrome com a aba escondida há mais de 5 min (ver Para o usuário).
- Rascunho em conversa com não lidas segue a regra do `open_chat` (CHAT_UNREAD sem `allow_unread`); texto existente na caixa dá `DRAFT_EXISTS` sem tocar em nada.
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows e o usuário; nada.
- A digitação real não foi testada no WhatsApp: pela regra desta execução só valia na conversa consigo mesmo, que não estava ao alcance.

### 2026-12-18 — Claude

**Continuação (subcoordenador): T4 fechada com o teste de digitação no WhatsApp real (aba visível).**

**Feito:**
- Como chegar à conversa consigo mesmo: ela não estava entre as 73 linhas que a lista percorreu (parada em `end`) nem entre as 128 de uma segunda passada, então criei um método **só da bridge** (não é tool do MCP), `open_self_chat` (`packages/extension/src/selfchat.ts`): clique de pessoa no botão "Nova conversa" do cabeçalho da lista, espera até 6 s o painel mostrar a linha `message-yourself-row` com o rótulo `you-label` "(você)", lê o nome dela, confere de novo as não lidas (se a conversa estiver montada na lista) e clica nela; espera até 8 s o cabeçalho trazer esse nome (prazo total de 22 s). Falhou antes de clicar na linha: fecha o painel pelo botão Voltar do próprio painel. Botão "Nova conversa" desabilitado: `SELF_CHAT_NOT_FOUND` sem clicar. Código novo `SELF_CHAT_NOT_FOUND`; seletores novos só em `selectors.ts` (`NEW_CHAT_SELECTORS`, entram no teste de higiene dos seletores); nada digitado, nada de partes internas do WhatsApp.
- Mapeado por sonda (mascarada, só no scratchpad) com o painel aberto; `dom-map.md` ganhou a seção do painel e o resultado do teste; `arquitetura.md` documenta o método e a trava.
- Testes: `selfchat.test.ts` (página falsa: dois cliques, botão ausente ou desabilitado, painel sem a linha, linha sem nome, não lidas antes e logo antes do clique, linha trocada, conversa que não carrega, prazo com timers lentos, aba escondida; DOM com jsdom e dados inventados), mais `logic.test.ts`, `protocol.test.ts` e o teste de higiene dos seletores.
- Revisão de código por um subagente: aprovado com 4 ajustes menores, todos feitos (conferir o prazo antes do clique na linha, segunda conferência das não lidas, seletores novos no teste de higiene, botão procurado só no cabeçalho da lista).

**Desvios:** `open_self_chat` é código novo fora das tarefas originais (pequeno, dentro das regras, com testes), feito só para o teste manual poder ser na conversa consigo mesmo.

**Evidência (só contagens):**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 25, extension 369, bridge 26, mcp 64 testes, todos passando; typecheck sem erros. Extensão reinstalada com `deploy:win`; a bridge não foi reiniciada.
- WhatsApp real, aba visível, conversa consigo mesmo aberta pelo `open_self_chat` (1 clique no botão, 1 na linha): `type_draft` com texto inventado de 3 linhas (uma vazia) e um emoji: `verified: true`, 44 caracteres digitados, 3 linhas, 42 inserções, 7,7 s. Mensagens na conversa antes e depois: 1 e 1 (nada enviado). Com o rascunho na caixa, um segundo `type_draft` deu `DRAFT_EXISTS` e a caixa não mudou (o `clear_draft` exato que veio depois prova isso). `clear_draft`: `cleared: true`, caixa vazia depois. Nenhum rascunho ficou para trás.
- `draft_reply` pelo MCP de verdade (stdio, `dist/`): a tool aparece na lista; as duas chamadas desta vez deram `CHAT_NOT_FOUND` sem clicar em nada (a conversa aberta já não era a consigo mesmo e ela não está na lista: 59 vistas até o tempo máximo). O caminho do MCP com digitação não foi exercitado no WhatsApp real.
- Aba em segundo plano: **não testada**. A aba ficou visível o tempo todo; abrir uma aba pelo Playwright em segundo plano não a escondeu, e não mexi nas janelas do usuário. Por isso a correção do `open_chat` com a aba escondida também não foi exercitada.
- Privacidade: diff inteiro e arquivos novos comparados com 419 nomes, prévias e palavras lidos nas listas e com o nome da conversa consigo mesmo: só 1 coincidência, a palavra comum "WhatsApp"; sem telefone, token nem usuário do Windows. Saídas de sonda e de teste só no scratchpad.

**Ocorrência a conferir:** entre 22:19 e 22:23 (depois do teste de digitação), a conversa aberta no WhatsApp Web passou a ser um grupo silenciado de avisos que às 22:14 tinha 1 não lida e às 22:24 estava lido. No mesmo intervalo, o botão "Nova conversa" ficou desabilitado e as tentativas seguintes de `open_self_chat` não abriram o painel. Nesse intervalo, o nosso código só fez 3 `list_chats` com `limit: 1` (sem clique), duas reinstalações da extensão e um `open_self_chat` que clicou só no botão "Nova conversa", já desabilitado (o painel não abriu e o Voltar não foi clicado). Nenhum caminho do código clica numa linha da lista, a não ser o `open_chat`, e nenhum `open_chat` encontrou conversa nesse intervalo. A causa não foi achada; pode ter sido alguém usando o WhatsApp (por 3 minutos de observação depois, a conversa aberta não mudou).

### Pendências
- Testar a digitação com a aba em segundo plano e a correção do `open_chat` com a aba escondida há mais de 5 min (umas 10 aberturas de conversas lidas, contando TIMEOUT e BUSY).
- `draft_reply` pelo MCP digitando na conversa consigo mesmo (com ela aberta, o `open_chat` não clica porque o título já bate).
- Por que o botão "Nova conversa" fica desabilitado (talvez dependa da conversa aberta, como um grupo só de admins).
- Pendências antigas seguem: resposta citada pendente na caixa (sessão 2.4); conferência só pelo título; textos longos perto dos 20 s.

### Para o usuário
- Conferir no WhatsApp o grupo silenciado de avisos que aparece aberto no WhatsApp Web: ele tinha 1 mensagem não lida e agora está lido. Não encontrei como o nosso código o teria aberto; se não foi você, me avise.
- Com a aba do WhatsApp **em segundo plano** (há mais de 5 min): pedir ao Claude o mesmo teste (abrir a conversa consigo mesmo com `open_self_chat`, `type_draft` curto, conferir, `clear_draft`) e umas 10 aberturas de conversas já lidas.
- O botão "Nova conversa" estava desabilitado no fim; se continuar assim, o `open_self_chat` recusa sem clicar.
- Reconecte o servidor `zap` (/mcp) para o MCP rodar o `dist/` novo. Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T4 aceita; sessão em review.**

- Reexecutei na raiz `pnpm -r typecheck` e `pnpm -r test` (com o build já feito): shared 25, bridge 26, extension 369, mcp 64 testes, todos passando; typecheck sem erros.
- Li `selfchat.ts` e o diff de `content.ts`, `logic.ts`, `selectors.ts` e `shared/src/index.ts`: dois cliques de pessoa (botão "Nova conversa" do cabeçalho da lista e a linha com o rótulo "(você)"), recusa sem clicar com o botão desabilitado, conferência das não lidas antes e logo antes do clique, painel fechado pelo Voltar do próprio painel quando falha, seletores só em `selectors.ts`, nenhum interno do WhatsApp. É método só da bridge, não tool do MCP.
- Desvio aceito: o `open_self_chat` é código novo fora das tarefas, pequeno e testado, só para o teste manual caber na regra de digitar apenas na conversa consigo mesmo.
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows, o usuário e tokens; só datas e constantes numéricas do código.
- Ocorrência do grupo de avisos aberto: pedi ao subcoordenador a linha do tempo de todas as chamadas à bridge e o uso do Playwright (só abriu, selecionou e fechou uma aba about:blank). Li o `content.ts` e a reinjeção do content script no reload da extensão: nada clica ao carregar. Não achei caminho do nosso código que abrisse a conversa; fica para o usuário confirmar. Nas próximas sessões desta execução, os testes reais registram o título da conversa aberta antes e depois de cada ação e não usam o Playwright no Chrome do usuário.
- Fica para o usuário: o teste com a aba em segundo plano e o `draft_reply` pelo MCP digitando de verdade.

### 2026-12-19 — Claude

**Testes ao vivo com a aba em segundo plano (pedido do usuário, pelo coordenador; subagente de testes; nenhum código mudou).** Aba do WhatsApp escondida abrindo uma aba em branco no Chrome do usuário às 04:15:47Z (nada mais nas janelas dele); `tabHidden: true` conferido antes de cada passo. Só contagens.

- **Digitação:** na conversa consigo mesmo (já aberta), `type_draft` com texto inventado de 2 linhas: `verified: true`, 30 caracteres, 17 rajadas, 19,2 s; `clear_draft` exato: `cleared`, caixa vazia. `draft_reply` pelo MCP de verdade (stdio, dist/) com a conversa aberta: `opened: false` (não clicou), `verified: true`, 29 caracteres, 2 linhas, `tabHidden`, 18,9 s, nota de que nada foi enviado; limpo com `clear_draft`. Mensagens na conversa: 1 antes e 1 depois.
- **`open_chat` com a aba escondida há mais de 5 min:** 10 aberturas alternando 3 conversas já lidas do topo (sem contagem nem marca, conferidas antes de cada uma), com a aba escondida havia 5,3 a 7,4 min: 10 de 10 abertas, 0 `TIMEOUT`, 0 `BUSY`, 0,51 a 1,0 s cada. A correção do `unchainedSleep` funcionou.
- Observação: com a aba escondida, textos de 28 a 30 caracteres levaram 18,9 a 20,9 s, encostando no orçamento de 20 s (`verified` em todos); textos mais longos vão em rajadas maiores.
- Nenhuma mudança inesperada na conversa aberta nem nas não lidas do topo durante esses passos. No fim, `open_self_chat` reabriu a conversa consigo mesmo; a aba em branco ficou para o usuário fechar.
