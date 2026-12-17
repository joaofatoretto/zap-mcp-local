---
status: done
priority: P0
estimate: M
depends_on: [session-0.2]
assignee: claude
done_at: 2026-12-17T20:25:43-03:00
---
# Sessão 0.3 — Pendências do mapa do DOM

## Objetivo
Os seletores cobrem mídia nas mensagens (foto, áudio, documento) e o autor em grupos, a conversa fixada e a detecção de mensagens enviadas estão confirmadas no WhatsApp real, e está decidido e documentado se o assistente pode abrir conversas não lidas (o que marca como lidas).

## Contexto
Sobras da sessão 0.2 (ver o registro em @docs/epics/epic-0-fundacao/session-0.2-mapa-do-dom-do-whatsapp-web.md). Ler antes: @docs/arquitetura.md, @docs/dom-map.md, @packages/extension/src/selectors.ts e o CLAUDE.md da raiz.

Como rodar a sonda no WhatsApp real:
- `pnpm build` e `pnpm bridge` (em segundo plano, com timeout curto; não usar nohup). `curl -s http://127.0.0.1:47821/health` deve dar `extensionConnected: true`.
- A extensão fica em `%USERPROFILE%\zap-extension` (`pnpm --filter @zap/extension deploy:win`). Depois de recarregar a extensão em chrome://extensions, o usuário precisa recarregar a aba do WhatsApp **depois**, senão o content script não responde.
- Chamar `POST /rpc` com `Authorization: Bearer $(cat ~/.config/zap/token)` e `{"method":"dom_probe","params":{"root":"main","maxDepth":70,"maxNodes":10000,"collapseRepeats":false}}` (ou pela tool `dom_probe` do MCP `zap`, se carregada).
- Guardar as saídas só no scratchpad, nunca no repo. Antes de usar, listar rótulos em claro (aria-label/title/placeholder/alt fora do padrão a/9) para checar vazamento.
- Pedir ao usuário para abrir só conversas **já lidas**: abrir uma não lida manda tiques azuis.

## Tarefas
- [x] **T1 — Decisão sobre não lidas.** Perguntar ao usuário se read_messages pode abrir conversas não lidas (tiques azuis) ou só ler a prévia; registrar em docs/arquitetura.md.
- [x] **T2 — Sonda de conversa com mídia.** Usuário abre uma conversa já lida com foto, áudio e documento; dom_probe em main; seletores de mídia no selectors.ts.
- [x] **T3 — Sonda de grupo.** Usuário abre um grupo já lido; confirmar o seletor de autor dentro do balão e o quotedAuthor.
- [x] **T4 — Confirmar fixada e enviadas.** Validar pinned e messageDirection no WhatsApp real, incluindo mensagens editadas e encaminhadas.
- [x] **T5 — Fixture, testes e doc.** Atualizar test/fixtures/whatsapp-2026-12.ts, selectors.test.ts e docs/dom-map.md; pnpm -r test e typecheck verdes; redeploy da extensão.

## Detalhes
### T1 — Decisão sobre não lidas
- Opções: (a) pode abrir não lidas e os tiques aparecem; (b) só lê a prévia da lista e abre uma conversa apenas quando o usuário mandar. Registrar a escolha em docs/arquitetura.md e ajustar os objetivos das sessões 1.2 e 1.3 se preciso.

### T2 — Sonda de conversa com mídia
- Seletores para foto, vídeo, áudio (duração), documento (nome mascarado), figurinha e link; marcadores bastam, sem baixar mídia.

### T3 — Sonda de grupo
- Hoje `author` é hipótese; usar `parsePrePlainText` como alternativa até confirmar.

### T4 — Confirmar fixada e enviadas
- `pinned` foi inferido do formato do rótulo; `messageDirection` usa o ícone de status em `msg-meta`. Checar mensagens editadas e encaminhadas, que podem ter outro aria-label em `msg-meta`.

## Fora do escopo
- Construir list_chats, read_messages ou qualquer tool de leitura (épico 1).
- Enviar ou digitar qualquer coisa no WhatsApp.

## Pronto quando
- Decisão sobre não lidas registrada em docs/arquitetura.md.
- `pnpm -r test` e `pnpm -r typecheck` verdes, com testes novos para mídia e autor em grupo.
- docs/dom-map.md atualizado, sem itens de confiança baixa que o épico 1 precise.

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-17 — Claude

**Decisão (T1):** o assistente não abre conversas não lidas por conta própria. A triagem usa só a lista (prévia, hora, contagem). Abrir uma não lida exige autorização explícita do usuário para aquela conversa (`allowUnread`; sem ela, erro `CHAT_UNREAD`), e depois de ler, se não houve resposta, a extensão marca a conversa como não lida de novo. Com a confirmação de leitura desligada, os tiques azuis só saem em grupos. Registrado em `docs/arquitetura.md` e nos Detalhes das sessões 1.2 e 1.3.

**Feito:** sondas `main` de uma conversa 1 a 1 com mídia (2 posições de rolagem), de um grupo e de `pane-side` + `main` para fixadas e enviadas, guardadas só no scratchpad. Em `selectors.ts`: as entradas `forwarded`, `image`, `video`, `audio`, `audioProgress`, `document`, `documentName`, `documentType`, `sticker`, `linkPreview`, `linkPreviewTitle`, `linkPreviewUrl`, `link` e `quotedMediaSymbol`; os helpers `messageMediaKind`, `readMessageMeta` (`{time, edited}`), `parseAudioDuration` e `plainText` (que mantém os emojis); `author` confirmado, com alternativa estrutural; `messageDirection` agora testa o tail-in antes do status. Fixture com mídia, vídeo e um grupo com a estrutura real; 12 testes novos.

**Privacidade:** a sonda de grupo mostrou em claro o `aria-label` "Abrir os dados da conversa com <nome>" da foto do autor, que fica fora do `role=row`. Os nomes foram apagados das cópias no scratchpad e não entraram no repositório (grep). Agora a área de mensagens, essa foto e a lista inteira são zonas pessoais, com um teste que falha sem a correção. Para confirmar seletores que dependem de texto, `KNOWN_UI_LABELS` deixa sair em claro um rótulo que seja **exatamente** um texto fixo da interface; texto de nó nunca passa por essa lista.

**Achados:** "Conversa fixada" foi confirmado em claro. Em 4 sondas (79 balões), nenhuma mensagem com tail-in tem status e toda com tail-out tem ("Entregue" e "Lida"). "Editada" é um texto no `msg-meta`, sem aria-label, e "Encaminhada" fica num `forwarded-header` fora do meta. Mídia sem legenda não tem `data-pre-plain-text`. Um áudio veio sem o testid da barra de progresso (a alternativa cobre). Uma citação não traz o id da mensagem original; só dá para chegar a ela clicando.

**Evidência:** `pnpm -r test`: shared 12, bridge 26, extension 173, mcp 11, todos passando; `pnpm -r typecheck` sem erros; extensão publicada com `deploy:win`.

**Adendo (mesmo dia):** o usuário mandou uma foto com legenda e um link no meio do texto. O link no meio do texto já funcionava. A legenda, não: ela usa `data-testid="image-caption selectable-text"`, e o `text` pegava o primeiro emoji (`img[data-testid="selectable-text"]`), devolvendo texto vazio. Agora o `text` tem uma alternativa para a legenda e a última alternativa exige `span`; mais 2 testes (extension: 175).

**Adendo 2:** sonda de um grupo com mídia recebida: um **álbum** de 3 fotos de um autor não salvo. O álbum (`media-album`, `media-album-grid-cell`) não tem `data-pre-plain-text` nem com legenda, e a legenda é `album-caption selectable-text`. O autor não salvo aparece em dois spans `author`: o nome de perfil no `aria-label` (o texto visível é só emoji) e o telefone. Criados `album`/`albumItem`, o tipo `'album'` em `messageMediaKind`, `readAuthor` (`{name, phone}`) e uma alternativa de `text` para qualquer `*-caption selectable-text`; extension: 176 testes. Nenhum nome ou número saiu em claro na sonda.

**Adendo 3:** sonda de uma enquete recebida em grupo. Criados `poll`, `pollOption` e `readMore`, o tipo `'poll'` e `readPoll` (pergunta, opções, votos e o meu voto, sem clicar: clicar numa opção vota). A legenda de vídeo (`video-caption selectable-text`) apareceu e já era coberta. Legendas longas vêm cortadas com "Ler mais" (`caption-read-more-button`). Extension: 177 testes.

### Pendências
- Para a sessão 1.2: texto e legenda longos vêm cortados até clicar em "Ler mais" (`readMore`); decidir se read_messages clica nele, o que é seguro e não manda nada.
- Legenda de documento não vista (`[data-testid*="caption"]` deve cobrir, se seguirem o padrão da foto).
- Não vistos: foto avulsa, áudio e documento **recebidos** (o álbum recebido seguiu a estrutura das enviadas), mensagens recebidas editadas ou encaminhadas, GIF, localização e contato. Conferir no teste manual da sessão 1.2.
- Para a sessão 1.2: em grupo, mídia sem legenda que não abre a sequência não tem nem `author` nem `prePlainText`; o autor tem que vir da mensagem anterior da sequência.

### Para o usuário
- Recarregar a extensão em chrome://extensions e depois a aba do WhatsApp, para pegar a versão final (com `messageDirection` ajustado).
