---
status: done
priority: P1
estimate: M
depends_on: [session-2.1]
order: 2
done_at: 2026-12-19T02:15:56-03:00
---
# Sessão 2.4 — Citação no rascunho

## Objetivo
O draft_reply nunca deixa um rascunho virar resposta a uma mensagem sem querer: confere se há uma citação pendente na caixa de texto e, quando pedido, cita a mensagem certa (pelo id do read_messages) antes de digitar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear a citação pendente.** Sonda do DOM (só estrutura) da faixa de resposta acima da caixa de texto e do botão de cancelar; mapear em selectors.ts e dom-map.md.
- [x] **T2 — Conferir citação antes de digitar.** draft_reply lê se há citação pendente e de qual mensagem; sem citação pedida, recusa (QUOTE_PENDING) e não digita; a resposta sempre diz se o rascunho está citando algo.
- [x] **T3 — Citar uma mensagem.** Parâmetro quote (id de mensagem do read_messages): achar a mensagem na conversa aberta, abrir o menu dela como uma pessoa e clicar em Responder; conferir que a citação na caixa é a mensagem certa antes de digitar.
- [x] **T4 — Testes.** Fixtures da faixa de citação e do menu da mensagem; teste real só na conversa consigo mesmo ou com o usuário presente.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-18 — Claude

**Feito** (subcoordenador da sessão, na execução autônoma, sem o usuário presente; a T1 e todos os testes ao vivo feitos por mim, a T2–T3 e os testes da T4 por um subagente, revisados por outro subagente e por mim):
- **T1 — Citação pendente mapeada.** A sonda `menu_probe` ganhou `target: "message"` (`packages/extension/src/quoteprobe.ts`, só da bridge, roda só se o título do cabeçalho for exatamente o `chat` pedido): passa o ponteiro no balão, abre o menu da mensagem, devolve a estrutura mascarada e fecha; com `reply`, clica só em "Responder" e sonda o `footer`; com `cancelQuote` (exige `messageId` e que a citação seja dessa mensagem), clica só no "Cancelar" da citação. Achados: com o ponteiro no balão aparece `div[role=button][data-testid=icon-down-context]`; o clique nele (ou o botão direito no balão) abre **dois** `[role=menu]` (a barra de reações, sem itens, e o menu de itens com 8 `button[role=menuitem]`, entre eles "Responder"); um Escape fecha só a barra, o segundo fecha o menu. "Responder" monta no `footer` `[data-testid=popup_panel] > … [data-testid=quoted-message]` (mesmo bloco das citações nos balões) e o botão `[data-testid=compose-quoted-message-cancel] button[aria-label=Cancelar]`. Seletores em `MESSAGE_MENU_SELECTORS` (`menuButton`, `menuItem`, `quoteStrip`, `quoteCancel`), `REPLY_LABELS`; o `popup_panel` e o `quoted-message` do `footer` viraram zonas pessoais; seção nova em `docs/dom-map.md`.
- **T2 — Conferência antes de digitar** (`draft.ts`): `type_draft` lê a citação pendente; sem `quote` pedido e com citação na caixa, `QUOTE_PENDING` sem focar nem digitar; com `quote` (id do `read_messages`), a citação tem que ser dessa mensagem (`matchQuote`: direção, autor, texto igual, ou começo do texto só quando a faixa termina em reticências), senão `QUOTE_MISMATCH`; a citação entra na conferência entre as inserções e no `verified`. O resultado sempre traz `quoting` (`false` ou a citação).
- **T3 — Citar uma mensagem** (`packages/extension/src/quote.ts`): método `quote_message` `{chat, id, allowUnread}` (conversa certa, sem não lidas abaixo, caixa vazia; citação já pendente: a mesma dá `alreadyQuoted`, outra dá `QUOTE_PENDING`; mensagem montada; ponteiro no balão, clique na seta ou, sem ela, botão direito; só o item "Responder" é clicado; Escape só dentro dos menus que abrimos e nunca depois do clique; confere a citação e, se não for a pedida, cancela a que criou). Método `cancel_quote` `{chat, id?, quoting?}` (só da bridge). Tool `draft_reply` ganhou `quote`: `open_chat` → `quote_message` → `type_draft`; se o rascunho falhar sem digitar nada, cancela a citação que criou (pela impressão digital da citação, mesmo com a mensagem fora da tela). Códigos novos: `QUOTE_PENDING`, `QUOTE_MISMATCH`, `QUOTE_FAILED`, `QUOTE_LEFT_PENDING` (este com aviso em destaque na primeira linha da resposta). Docs: `arquitetura.md`, `dom-map.md`, README (en e pt-BR).
- **T4 — Testes:** fixture `test/fixtures/quote-2026-12.ts` (dados inventados: balão com a seta, os dois menus, a faixa de citação minha e recebida), `quote.test.ts` (ordem das ações, só "Responder" clicado, um teste que lê o código-fonte, Escape duplo, nunca Escape depois do clique, prazos, `matchQuote`, limpeza), mais `draft`, `selectors`, `logic`, `protocol` e `tools` do MCP.

**Revisão:** um subagente revisou o diff e pediu 7 ajustes, todos feitos: a citação pendente "Ok" não pode valer para a mensagem "Ok, obrigado" (começo do texto só com reticências); a limpeza do `draft_reply` não depende mais de a mensagem estar na tela (impressão digital); seletor amplo demais tirado do `menuButton`; aviso em destaque quando uma citação nossa pode ter ficado (`QUOTE_LEFT_PENDING`); mensagem abaixo da tela dá `MESSAGE_NOT_FOUND` (não empurra para `allow_unread`); o modo `cancelQuote` da sonda só cancela a citação da mensagem informada. O botão direito no balão ficou como alternativa, porque foi conferido ao vivo (abre o mesmo menu).

**Evidência (só contagens):**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` na raiz (árvore com o trabalho da sessão 1.4 junto): shared 33, bridge 26, extension 492, mcp 100 testes, todos passando; typecheck sem erros.
- WhatsApp real, aba visível, **só na conversa consigo mesmo**, extensão reinstalada com `deploy:win` (bridge não reiniciada): 53 chamadas à bridge registradas no scratchpad com o título do cabeçalho (hash) e as não lidas do topo da lista antes e depois (sondas do menu 15, `dom_probe` 8, `quote_message` 4, `type_draft` 3, `clear_draft` 4, `cancel_quote` 5, `open_self_chat` 1, leituras e pings), mais 3 `draft_reply` pelo MCP de verdade (stdio, `dist/`). Resultados: `quote_message` citou a mensagem certa nas 4 vezes (3 pela seta; 1 `alreadyQuoted` sem clique); `type_draft` sem `quote` com a citação na caixa deu `QUOTE_PENDING` sem digitar; `type_draft` com `quote` 2 vezes `verified: true` com `quoting`; `draft_reply` com `quote` 2 vezes `verified: true`, nota de "nada foi enviado" e de resposta fora do delimitador; `draft_reply` sem `quote` com citação pendente deu `QUOTE_PENDING`; `cancel_quote` (com id e com a impressão digital) cancelou todas; sonda pelo botão direito: mesmos 8 itens, dois Escape fecharam. Mensagens na conversa: 1 antes e 1 depois de cada digitação (nada enviado). No fim: caixa vazia, nenhuma citação, nenhum menu aberto.
- A conversa aberta foi a mesma (um só hash de cabeçalho) em todas as 53 chamadas, e nenhuma chamada mudou o cabeçalho nem as não lidas do topo. Entre 23:19 e 23:38 as não lidas do topo mudaram (de 12 para 11 mensagens) sem chamada nossa, durante o teste ao vivo da sessão 1.4 que o coordenador avisou; durante a pausa pedida pelo coordenador (23:41–23:56) não houve chamada nossa.
- Privacidade: diff inteiro e arquivos novos comparados com o nome da conversa consigo mesmo, o texto da mensagem dela, o token e o usuário do Windows: nenhuma coincidência; os números com forma de telefone são os inventados dos testes. Saídas de sonda e de teste só no scratchpad.

**Desvios:** a sonda `menu_probe` com `target: "message"` é código novo (só da bridge) para mapear e testar a citação; `cancel_quote` não estava nas tarefas, mas é o que garante não deixar citação para trás.

### Pendências
- Citação de mensagem **recebida** (autor com `data-testid=author`, grupo), de foto com legenda e de mídia: só com fixture; a conversa consigo mesmo só tem uma mensagem minha de texto.
- Aba em segundo plano: não testada.
- Só cita mensagens montadas perto da tela; mensagens antigas exigiriam rolar até elas.
- Duas mensagens seguidas do mesmo autor com o mesmo texto não se distinguem pela faixa (em `arquitetura.md`).
- O `draft_reply` ainda não devolve a conversa como não lida (pendência da 1.4).
- `docs/CLAUDE.md` (Foco atual) não cita a sessão 2.4.
- Commit: `packages/shared/src/index.ts`, `logic.ts`, `content.ts` e `packages/mcp/src/tools.ts` têm mudanças desta sessão misturadas com as da 1.4 (`mark_read`, remarcação): separar por trecho.

### Para o usuário
- Numa conversa sua já lida, com mensagens recebidas, peça ao Claude um `draft_reply` com `quote` (o id de uma mensagem recebida que o `read_messages` devolveu): confira que a faixa acima da caixa é a dessa mensagem, que o rascunho está na caixa e que **nada foi enviado**; depois apague o texto e cancele a resposta (o "x" da faixa).
- Comece uma resposta você mesmo (Responder numa mensagem) e peça um `draft_reply` sem `quote` nessa conversa: deve recusar com `QUOTE_PENDING` sem digitar.
- Repita o primeiro teste com a aba em segundo plano.
- Reconecte o servidor `zap` (/mcp) para o `quote` do `draft_reply` aparecer. Nada foi commitado.

### 2026-12-18 — Claude

**Revisão do coordenador (execução autônoma): T1–T4 aceitas; sessão em review.**

- Reexecutei na raiz `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: shared 33, bridge 26, extension 492, mcp 100 testes, todos passando; typecheck sem erros (com as mudanças da 1.4 na mesma árvore).
- Li `quote.ts`: o único item de menu clicado é o de `REPLY_LABELS` ("Responder em particular" não casa), conferido de novo antes do clique; nenhum Escape depois do clique; o outro clique é o "Cancelar" da citação; nada é digitado nem enviado. `type_draft` sem `quote` recusa com `QUOTE_PENDING` quando há resposta pendente.
- Teste real só na conversa consigo mesmo, com a aba visível; durante o teste ao vivo da 1.4 pedido pelo usuário, pausei as ações ao vivo desta sessão (23:41–23:56) e elas voltaram depois de conferir a conversa aberta e a caixa.
- Privacidade: procurei no diff e nos arquivos novos telefones, caminhos do Windows, o usuário e tokens; só constantes do código e telefones inventados das fixtures (+55 11 90000-000x).
- Commit: esta sessão foi commitada junto com o acompanhamento da 1.4 (`mark_read` e a remarcação conferida), porque as duas mexeram nas mesmas linhas de `shared/src/index.ts`, `logic.ts`, `content.ts` e `mcp/src/tools.ts` enquanto rodavam ao mesmo tempo.
- Fica para o usuário: citar uma mensagem recebida (não só uma minha), grupos e foto com legenda, a aba em segundo plano; reconectar o /mcp para o parâmetro `quote` aparecer.

### 2026-12-19 — Claude

**Testes ao vivo que faltavam (pedido do usuário, pelo coordenador; subagente de testes; nenhum código mudou).** Bridge com o código de f21d6c7 (dist/), extensão conectada, aba do WhatsApp visível. Cada ação registrada no scratchpad com hora, chamada, hash do título da conversa aberta antes e depois e as não lidas das 15 primeiras linhas; só contagens aqui.

- **Mensagens recebidas, fora da conversa consigo mesmo** (4 conversas já lidas do topo, sem contagem nem marca, conferidas logo antes de cada ação; 2 grupos e 2 de 1 a 1; nada digitado nelas): `open_chat` 4 de 4; `read_messages` 8 a 12 mensagens cada; `quote_message` em mensagem recebida: 4 citações certas (todas pela seta) e 1 `MESSAGE_NOT_FOUND` sem clique (mensagem 9 posições acima do fim, já desmontada; comportamento documentado). Tipos citados: texto com prévia de link (grupo), texto (1 a 1), áudio (1 a 1) e foto com legenda de 194 caracteres (grupo).
- **Impressão digital da citação comparada em código com o `read_messages`:** id, direção, autor e texto iguais no texto, no link e na foto com legenda (foto: `media` dos dois lados). Divergências (não impediram a citação, o `matchQuote` aceitou): no link a citação não tem `media` e o `read_messages` diz `media.kind: link`; no áudio recebido a citação traz autor e texto (a duração), e o `read_messages` não traz autor nem texto (a duração vem em `media.duration`, igual ao texto da citação).
- `cancel_quote` 4 de 4 `cancelled`; sonda do `footer` depois: 0 `quoted-message`, 0 `popup_panel`, 0 botão de cancelar (com a citação pendente eram 3, 1 e 1).
- **Conversa consigo mesmo:** `type_draft` com `quote` sem citação pendente: `QUOTE_MISMATCH`; `quote_message` na mensagem dela: citação certa; com essa citação pendente, `type_draft` com o id de uma mensagem de outra conversa: `QUOTE_MISMATCH`; `type_draft` sem `quote`: `QUOTE_PENDING`; `draft_reply` pelo MCP de verdade (stdio, dist/) sem `quote`: `QUOTE_PENDING`. Depois de cada recusa, 0 trechos de texto na caixa. `cancel_quote`: `cancelled`, faixa sumiu.
- O aceite do painel com `quote` (sessão 2.3) também citou e digitou com a aba em segundo plano: `verified: true`.
- Conversa aberta e não lidas do topo iguais antes e depois de cada ação (o cabeçalho só mudou nos `open_chat`). No começo a conversa aberta não era a consigo mesmo, e sim um grupo fora das 40 primeiras linhas, aberto pelo usuário antes do teste (o log de auditoria não tem abertura nossa desde 00:59Z).

**Não testado:** citação com a aba escondida pelo `draft_reply` com `quote` (só pelo aceite do painel).

### 2026-12-23 — Claude

**Uso real (2026-12-23):** uma resposta com citação, de vários parágrafos e com emoji, aprovada pelo usuário no painel, saiu num grupo e foi relida com a citação e o texto iguais ao aprovado.
