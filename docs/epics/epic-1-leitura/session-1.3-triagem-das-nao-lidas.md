---
status: done
priority: P1
estimate: S
depends_on: [session-1.2]
done_at: 2026-12-19T02:15:56-03:00
---
# Sessão 1.3 — Triagem das não lidas

## Objetivo
A tool triage_unread devolve as conversas não lidas da mais antiga para a mais nova, com o essencial de cada uma, pronta para o Claude resumir e sugerir respostas.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Tool triage_unread.** Junta list_chats e read_messages, ordena da mais antiga para a mais nova e corta no essencial.
- [x] **T2 — Orçamento de tokens.** Limite de mensagens e caracteres por conversa, configurável.
- [x] **T3 — Quem mandou a última.** Campo fromMe no list_chats, lido dos tiques de status na prévia da lista.
- [x] **T4 — Teste real.** Rodar com as conversas do usuário e ajustar o formato com ele.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->
- Sem abrir conversas (decisão em @docs/arquitetura.md): a triagem trabalha só com o que a lista mostra (nome, prévia, hora, contagem, menção). Ler o histórico de uma não lida só com autorização explícita do usuário por conversa, via read_messages com `allowUnread`.

### T3 — Quem mandou a última
- Na lista, a prévia só tem os tiques de status (enviada/entregue/lida) quando a última mensagem é do usuário; recebida não tem tique. A fixture já imita isso (`sentByMe` em `packages/extension/test/fixtures/whatsapp-2026-12.ts`), mas o seletor ainda não foi confirmado no WhatsApp real.
- Rodar o `dom_probe` com raiz `pane-side`, achar o ícone dentro de `last-msg-status` (`data-icon`, `data-testid` ou `aria-label` de `KNOWN_UI_LABELS`), mapear em `CHAT_LIST_SELECTORS` e documentar em `docs/dom-map.md`.
- `chatListItemSchema` ganha `fromMe: true` (só quando vale, JSON enxuto), lido em `readChatRow` (`packages/extension/src/chatlist.ts`). Não confundir o tique com o ícone de mídia (`chat-msg-symbol`).
- Na triagem, separa as conversas em que o usuário deve resposta (última recebida) das que esperam o outro (última dele).

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Feito** (subcoordenador da sessão; implementei eu mesmo, com um subagente só para revisar o código):
- **T3 — fromMe no list_chats.** Sonda `dom_probe` com raiz `pane-side` no WhatsApp real (23 linhas montadas, aba em segundo plano): 5 linhas têm um tique de status e nenhuma das 9 não lidas. O tique é o primeiro filho da prévia (`last-msg-status`): um `div` sem `data-testid` com `span[aria-hidden=true] > svg`; o svg não traz `data-icon`, `aria-label` nem `title` (então não dá para saber enviada/entregue/lida pelo DOM). O ícone de mídia (`chat-msg-symbol`) e os de evento (`subtype-*`) têm `data-testid` e não casam. Seletor novo `CHAT_LIST_SELECTORS.previewStatusTick` (com os rótulos antigos `msg-*` como alternativas), `readChatRow` põe `fromMe: true` só quando vale, `chatListItemSchema` ganhou `fromMe`. Documentado em `docs/dom-map.md` e `docs/arquitetura.md`.
- **T1 — tool `triage_unread`** (só no MCP, sem método novo na bridge): `triageUnreadHandler` (`packages/mcp/src/tools.ts`) chama `list_chats` com `unreadOnly` e `limit 200`; a lógica pura fica em `packages/mcp/src/triage.ts`: ordena da mais antiga para a mais nova pela hora que a lista mostra (`HH:MM`, ontem, dia da semana, data; as fixadas ficam no topo da lista mesmo velhas, então só a posição na lista não basta; rótulo ilegível cai para a posição, de baixo para cima, `orderedBy: "list"`) e separa em `toReply` (última recebida) e `waiting` (última do usuário). Resultado: `{unreadChats, unreadMessages, shown, omitted, scanned, total, stop, complete, tabHidden?, orderedBy, toReply, waiting}`, dentro do delimitador de conteúdo não confiável (`<` e `>` escapados), com as notas fora. Nunca chama `open_chat` nem `read_messages` (teste confere que só passa um `list_chats`).
- **T2 — orçamento**: `max_chats` (padrão 30), `preview_chars` (160; 0 tira a prévia) e `max_chars` (12000, medido no JSON já escapado). Ficam as mais antigas; as mais novas saem primeiro e vêm contadas em `omitted`, com nota. `complete` só vale com a lista inteira percorrida (`stop: end`).
- Docs: `arquitetura.md`, `dom-map.md`, README (en e pt-BR).

**Decisões e desvios do plano:**
- A T1 diz "junta list_chats e read_messages", mas o Detalhes (e a decisão do usuário em `arquitetura.md`) manda triar só pela lista, sem abrir conversas; segui o Detalhes. Ler o histórico de uma não lida continua só via `read_messages` com `allow_unread` autorizado.
- A T2 diz "limite de mensagens e caracteres por conversa": sem abrir a conversa só existe uma mensagem por conversa (a prévia), então o limite de mensagens é fixo em 1 e o configurável é o de caracteres (`preview_chars`), mais os limites de conversas e do total.
- A triagem olha só as não lidas achadas pela rolagem (até 200, ou até o tempo máximo de ~18 s, cerca de 130 conversas da lista): se as não lidas estiverem mais fundo, `complete: false` e uma nota avisam. As arquivadas não são percorridas.

**Evidência:**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 19, extension 299, bridge 26, mcp 52 testes, todos passando; typecheck sem erros.
- Revisão de código por um subagente (só leitura): sem problema crítico; corrigi o que achou (data impossível como 31/02 virava 3/03, agora vira rótulo desconhecido; import duplicado; nota de que `complete` não cobre arquivadas e de que o dia da semana usa o fuso do MCP; teste de que o orçamento mede o JSON escapado).
- Teste manual no WhatsApp Web real, extensão reinstalada com `deploy:win`, **aba em segundo plano** (stop `hidden`, 23 de 530 conversas montadas): `list_chats` em 0,2 s com 5 `fromMe` (1 em grupo), 0 entre as 9 não lidas. Conferência do tique com `open_chat` + `read_messages` em conversas já lidas (nunca em não lida): 3 de 3 conversas com tique tinham a última mensagem minha; 2 de 2 sem tique tinham a última de outra pessoa.
- `triage_unread` pelo MCP de verdade (stdio, `dist/`, bridge no ar): a tool aparece na lista; 9 não lidas (43 mensagens), todas em `toReply`, 0 em `waiting` (nenhuma não lida é minha), `orderedBy: time`, 36–48 ms, 1733 caracteres de JSON (2529 com as notas e o aviso), `complete: false` e `tabHidden: true` com a nota de aba escondida. A ordem saiu da mais antiga para a mais nova (todas "ontem", pela posição na lista de baixo para cima). Orçamento: `max_chats 3` deu 3 mostradas e 6 omitidas (784 caracteres); `preview_chars 20` cortou todas as prévias em até 20 (1230 caracteres); `preview_chars 0` tirou as prévias (951); `max_chars 1000` deu 3 mostradas e 6 omitidas.
- Privacidade: conferi o diff inteiro e os arquivos novos (sem nome, telefone, prévia, token nem caminho do Windows; só dados inventados nas fixtures). Saídas das sondas e dos testes só no scratchpad. Só contagens neste registro.

**Achado fora do escopo (sessão 1.2, `open_chat`):** com a aba em segundo plano, 3 de ~10 `open_chat` em conversas já lidas deram TIMEOUT (cerca de 29,5 s) e as chamadas seguintes ficaram em BUSY por cerca de 40 s (uma delas fixada e com mídia na prévia); os outros 7 abriram em 0,5–1,3 s. A trava só liberou depois.

### Pendências
- **T4 fica aberta**: ajustar o formato com o usuário depois de rodar com as conversas dele, com a aba visível.
- Avaliar o filtro "Não lidas" da própria lista (pendência da 1.1) para achar não lidas além das ~130 primeiras conversas; hoje a triagem avisa com `complete: false`.
- Pedir ao `list_chats` a data de hoje da extensão, se o fuso do MCP um dia diferir (hoje é a mesma máquina).
- `open_chat` que trava até o TIMEOUT com a aba escondida (acima).
- Paginar a triagem (`skip`) se as omitidas por orçamento passarem a importar.

### Para o usuário
- **T4**: com a aba do WhatsApp visível, rodar `triage_unread` (reconecte o servidor `zap` em /mcp para a tool aparecer) e dizer se o formato serve: nomes de campos, `toReply`/`waiting`, tamanho das prévias (padrão 160), 30 conversas por vez e 12000 caracteres, ordem mais antiga primeiro. Ajustamos juntos.
- Com a aba visível, conferir `complete: true` (`stop: end`) em ~130 conversas ou o aviso `time`, e que as fixadas ficam no lugar certo da ordem.
- Conferir `waiting` com uma não lida em que a última mensagem é sua (ainda não apareceu uma na lista real; só o tique foi validado, em conversas lidas).
- A extensão foi reinstalada com `deploy:win` (a bridge continua no ar, não foi reiniciada; ela só repassa os métodos). Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T1–T3 aceitas; sessão em review com a T4 aberta para o usuário.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 19, extension 299, bridge 26, mcp 52 testes, todos passando.
- Li `packages/mcp/src/triage.ts` e o handler em `tools.ts`: só chama `list_chats` com `unreadOnly`, nunca abre conversa; ordena pela hora mostrada (fixadas não furam a ordem), separa `toReply`/`waiting` por `fromMe`, corta no orçamento medido no JSON escapado, saída dentro do bloco não confiável com as notas fora.
- Li o seletor novo `previewStatusTick` e o `fromMe` em `readChatRow`; a validação no WhatsApp real (3 de 3 e 2 de 2, só em conversas lidas) está no registro acima.
- Desvio aceito: a T1 fala em juntar `read_messages`, mas os Detalhes mandam não abrir conversas; a triagem fica só com a lista, e o limite de mensagens por conversa é 1 (a prévia).
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows e o usuário; nada.
- Status `review` com a T4 sem marcar: ela é o ajuste do formato com o usuário, que cabe na revisão dele (ver Para o usuário acima).

### 2026-12-19 — Claude

**T4 — formato ajustado com o usuário** (ele rodou o `triage_unread` ao vivo hoje e decidiu os ajustes abaixo).

**Feito:**
- **Palpites, nunca filtro** (`packages/mcp/src/triagehints.ts`, módulo novo com as regras e todas as listas de palavras num lugar só, comparadas sem acentos e em minúsculas): `noiseReasons` (ruído: `silenciada`, `conta_whatsapp`, `evento_sistema`, `promocao`, `aviso_automatico`, `nome_empresa`, `numero_vendas`, `so_link`) e `replyNeed` (`reply`: `precisa` / `provavelmente_nao` / `incerto`, com `replyWhy`: `pergunta`, `pedido`, `fecho`, `aviso`, `varias_nao_lidas`, `sem_contagem`, `sem_sinal`). Os palpites usam a prévia inteira, antes do corte de `preview_chars`.
- **Formato** (`packages/mcp/src/triage.ts`): três partes, da mais antiga para a mais nova em cada uma: `toReply`, `waiting` e, por último, `likelyNoise` (com `noise`; `fromMe` só aparece ali, quando vale). `reply`/`replyWhy` só quando a última mensagem é de outra pessoa. Campo novo `likelyNoiseChats`. Orçamento coerente: a fila é "não ruído, depois ruído", e o que passa de `max_chats`/`max_chars` sai pelo fim (as de ruído mais novas primeiro); a nota de omitidas diz isso.
- **Notas e descrição** (`tools.ts`, `server.ts`): nota fixa `TRIAGE_HINTS_NOTE`, fora do delimitador, e a descrição da tool dizem que os palpites são heurísticas só com a lista, que nada foi filtrado, que o Claude decide e pede autorização ao usuário antes de ler qualquer não lida (`allow_unread`, em geral só as `incerto`), e que ler zera a contagem do WhatsApp (a remarcação devolve só a bolinha verde). Todo o JSON continua dentro do delimitador de conteúdo não confiável.
- **read_messages** (barato, feito): quando a leitura não devolve nenhuma mensagem, uma nota fora do delimitador diz que o histórico carregado só tem avisos do sistema (que não são devolvidos) ou ainda não foi desenhado, em vez de `messages: []` calado.
- Docs: `docs/arquitetura.md` (triagem e read_messages), README en e pt-BR (tabela das tools).

**Decisões do usuário:** silenciada é sinal forte de ruído; menção não tira do ruído nem conta como sinal de resposta (as empresas abusam do @todos); ruído é só palpite, tudo vai para o Claude julgar; `provavelmente_nao` só com exatamente 1 não lida e prévia de fecho, promoção ou aviso; com mais de 1 não lida, `incerto` (as anteriores podem ter perguntas que a prévia não mostra); o Claude decide o que a lista permite e pede para ler só as `incerto`.

**Decisões minhas:** promoção, aviso automático e evento do sistema vêm antes da pergunta no `replyNeed` ("Quer 50% de desconto?" não é pergunta de verdade); fecho vem antes de pedido ("pode deixar" e "pode ser" são fechos); evento do sistema só vale sem remetente e sem mídia; número não salvo sozinho não é ruído (só com prévia de promoção ou de vendas); nome de empresa só por palavra inteira; motivos e porquês como códigos curtos para gastar poucos tokens.

**Evidência:**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz: shared 61, extension 563, bridge 75, mcp 204 testes, todos passando; typecheck sem erros. Testes novos: `test/triagehints.test.ts` (25, uma ou mais por regra, só dados inventados), 4 novos em `test/triage.test.ts` (grupos, ordem, palpites com `preview_chars` 0, orçamento tirando ruído primeiro) e 2 em `test/tools.test.ts` (triagem com ruído e notas fora do delimitador; nota do `read_messages` vazio). Antes, um `pnpm install --frozen-lockfile` na raiz (o `zod` da 3.1 não estava instalado no `packages/mcp` do main).
- `triage_unread` ao vivo pelo MCP de `dist/` (stdio, bridge no ar, só essa tool): 246 ms; aba em segundo plano (`stop: hidden`, 22 de 530 conversas montadas, `complete: false`); 10 não lidas (44 mensagens), `orderedBy: time`; 4 em `toReply`, 0 em `waiting`, 6 em `likelyNoise`. `reply`: 2 `precisa` (2 `pergunta`), 2 `provavelmente_nao` (2 `aviso`), 6 `incerto` (3 `varias_nao_lidas`, 2 `sem_sinal`, 1 `sem_contagem`). Motivos de ruído: 3 `aviso_automatico`, 2 `evento_sistema`, 1 `so_link`, 1 `nome_empresa`; 2 das de ruído com menção. 0 silenciadas entre as 10. JSON de 2736 caracteres (4513 com as notas). Nada foi aberto, lido nem marcado.
- Privacidade: testes e docs só com dados inventados; a saída ao vivo ficou só em contagens (script no scratchpad).

**Pendências:**
- Nenhuma das 10 não lidas veio com `muted`: conferir no WhatsApp real se o ícone de silenciada é detectado na lista (seletor da 1.1), já que é o sinal mais forte de ruído.
- Rodar de novo com a aba visível (lista inteira) e o usuário conferir se os palpites batem; ajustar as listas em `triagehints.ts` conforme os erros.
- `read_messages`: a extensão poderia contar os avisos do sistema da parte lida (ex.: `notices: n`), para a nota distinguir "só avisos" de "ainda não desenhou"; hoje a nota cobre os dois casos.
- As pendências anteriores continuam (filtro "Não lidas" da lista, `skip` na triagem).

**Para o usuário:** reconecte o servidor `zap` em /mcp para pegar a versão nova (o `dist/` foi recompilado; a bridge não foi reiniciada nem a extensão reinstalada, porque só o MCP mudou). Nada foi commitado.
