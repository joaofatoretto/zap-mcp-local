---
status: review
priority: P1
estimate: M
depends_on: [session-1.2]
assignee: claude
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
- [ ] **T4 — Testes.** Fixtures e teste manual.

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
