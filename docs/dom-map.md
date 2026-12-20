# Mapa do DOM do WhatsApp Web

Seletores levantados com o `dom_probe` no WhatsApp Web real do usuário (interface em português, Chrome no Windows) em **2026-12-17** (sessão 0.2: lista e conversa 1 a 1; sessão 0.3: conversa com mídia, grupo, fixadas e enviadas). Todos vivem em `packages/extension/src/selectors.ts`; a fixture que imita essa estrutura é `packages/extension/test/fixtures/whatsapp-2026-12.ts` e os testes são `packages/extension/test/selectors.test.ts`.

Regras: preferir `data-testid`, `role`, `data-icon` e ids; **nunca** usar as classes ofuscadas (`x78zum5` e afins, mudam a cada deploy); ids gerados como `_r_q_` também não. Cada entrada tem um seletor primário e, quando faz sentido, alternativas (`queryFirst` / `queryAllFirst` tentam em ordem).

Confiança: **alta** = visto na sonda e sem ambiguidade; **média** = visto, mas o papel foi inferido ou depende de texto da interface; **baixa** = hipótese, não observado.

## Estrutura geral

```
#app > ... > [data-testid=wa-web-main-screen]
  #side
    [data-testid=chat-list-search-container] > input[role=textbox]      (pesquisa)
    [data-testid=chat_list_filters_row] > [data-testid=filter-button] * N   (filtros e listas do usuário)
    #pane-side
      button[data-testid=chatlist-panel-archived-button]
      div > [data-testid=chat-list] > [role=grid] > [role=row][data-testid=list-item-N] * janela
  #main [data-testid=conversation-panel-wrapper]
    header[data-testid=conversation-header]
    [data-testid=conversation-panel-body] > [data-testid=conversation-panel-messages] > div[data-tab=8] > ... > [role=row] * N
    footer > [data-testid=compose-box] > div[role=textbox][contenteditable]
```

## Lista de conversas (`CHAT_LIST_SELECTORS`)

Os itens "dentro da linha" são relativos a cada `[role=row]`.

| Entrada | Seletor primário | O que acha | Evidência (sonda 2026-12-17) | Confiança |
|---|---|---|---|---|
| `grid` | `[data-testid="chat-list"] [role="grid"]` | O grid. `aria-rowcount` é o total de conversas, mas só uma janela de linhas fica montada (22 de 529) | `div[role=grid][aria-label="Lista de conversas"][aria-rowcount]` dentro de `data-testid=chat-list` | alta |
| `scroller` | `#pane-side` | O elemento que rola a lista (usado pelo `list_chats`; alternativa `chat-list`) | `#pane-side` com o grid virtualizado dentro | alta |
| `row` | `[data-testid="chat-list"] [role="grid"] > [role="row"]` | Linhas montadas | 22 `role=row` com `data-testid=list-item-0..21`, filhas diretas do grid; sem `aria-rowindex` | alta |
| `archivedButton` | `[data-testid="chatlist-panel-archived-button"]` | Botão "Arquivadas" (fora do grid) | `button` com esse testid, `aria-label="Arquivadas ..."` | alta |
| `rowIndex` | `[data-chatlist-index]` | Posição da conversa (`parseChatRowIndex` lê isso; alternativa: o N de `list-item-N`). O `open_chat`, o `mark_unread` e o `mark_read` só contam como linha da lista as que têm (`listRowIndex`, sem a alternativa): os resultados da pesquisa não têm (sessão 1.6). **Risco:** se o WhatsApp tirar esse atributo das linhas, esses três param de achar linhas montadas (sem `index`, tudo cai na pesquisa; com `index`, a lista é percorrida sem achar nada e dá `CHAT_NOT_FOUND` no tempo máximo), enquanto o `list_chats` continua lendo pela alternativa `list-item-N` e devolvendo `index`: conferir o atributo numa sonda sempre que o layout da lista mudar | `div[data-chatlist-index]` dentro de cada linha; valor com 1 dígito nas linhas 0-9 e 2 nas 10-21. Sessão 1.1: rolando a lista com o `list_chats`, o índice foi de 0 a 135 em 136 conversas, ou seja, é a posição real e não o número do "slot" reciclado. Ficam montadas 22–23 linhas, cerca de uma tela abaixo da visível | alta |
| `title` | `[data-testid="cell-frame-title"] span[title]` | Nome da conversa. Atenção: pode haver um span antes com o texto invisível "N mensagens não lidas" | `cell-frame-title > span[title][dir=auto]`; em comunidades o contêiner é `cell-frame-label` (alternativa) | alta |
| `timestamp` | `[data-testid="chat-list-timestamp"]` | Hora/dia da última mensagem | em todas as 22 linhas | alta |
| `preview` | `[data-testid="cell-frame-secondary"] [data-testid="last-msg-status"]` | Prévia da última mensagem; `title` traz o texto inteiro, com U+202A no começo e U+202C no fim | todas as linhas | alta |
| `previewText` | `[data-testid="last-msg-status"] > span[dir]` | Texto da prévia | 21 de 22 linhas (a que falta não tinha o span; revisar quando mapear a listagem) | média |
| `previewSender` | `[data-testid="last-msg-status"] > div > div > span[dir="auto"]` | Quem mandou a última mensagem, em grupos (seguido de um `<span>:</span>`) | 7 linhas com o padrão span + ":" | média |
| `previewStatusTick` | `[data-testid="last-msg-status"] > div:not([data-testid]) > span[aria-hidden="true"] > svg` | Tique de status da última mensagem, só quando ela é **minha** (recebida não tem): vira `fromMe: true` no `list_chats`. O ícone é o primeiro filho da prévia, um `div` sem `data-testid`; o `svg` não traz `data-icon`, `aria-label` nem `title` (nem dá para saber enviada/entregue/lida pelo DOM). O ícone de mídia (`chat-msg-symbol`) e os de evento (`subtype-*`) têm `data-testid`, por isso não casam. Alternativas: os rótulos antigos `data-icon^="msg-"` e `data-testid^="msg-"` | sonda de 2026-12-18 (`pane-side`, 23 linhas): 5 com o tique (uma em grupo, onde o remetente vem depois dele), nenhuma das 9 não lidas; teste manual no WhatsApp real: 3 de 3 linhas com tique tinham a última mensagem minha e 2 de 2 sem tique tinham a última de outra pessoa (conferido com `open_chat` + `read_messages` em conversas já lidas) | alta |
| `previewMediaSymbol` | `[data-testid="chat-msg-symbol"]` | Ícone de tipo de mídia antes de um rótulo curto (ex.: "Foto", ou duração "0:12" no áudio). Não é o remetente | 8 linhas; o texto do span vizinho é curto ou tem forma de duração | média (o tipo não dá para distinguir pelo DOM) |
| `unreadBadge` | `[data-testid="icon-unread-count"]` | Bolinha de não lidas; `aria-label` -> `parseUnreadCount` | 9 linhas: "N mensagem não lida" / "N mensagens não lidas" / "Não lidas" (sem contagem) | alta |
| `muted` | `[data-testid="mute-notifications-refreshed"]` | Conversa silenciada | 2 linhas; `aria-label` com a forma de "Conversa silenciada". Sessão 1.5 (2026-12-19, só leitura): sonda de `pane-side` com 22 linhas, 2 com o testid e as mesmas 2 com o rótulo "Conversa silenciada" em claro, nenhum outro ícone de silenciada sem casar; `list_chats` com a aba visível marcou `muted` em 6 de 121 conversas (3 delas não lidas), e as 3 apareceram na triagem com o motivo `silenciada` | alta |
| `pinned` | `[role="gridcell"] [aria-label="Conversa fixada"]` | Conversa fixada | 2 linhas no topo; o rótulo exato "Conversa fixada" saiu em claro na sonda da sessão 0.3 (lista de rótulos fixos). A alternativa estrutural (último recurso) casou só essas 2; o anel de status (`chatlist-status-ring`) também tem `div[aria-label]` sem testid, mas fora da coluna 1 | alta |
| `mention` | `[data-testid="icon-mentions"]` | Marcador @ | 1 linha | alta |
| `rowClickTarget` | `[data-testid="cell-frame-container"]` | Onde o `open_chat` clica: o miolo da linha (alternativas: o `div[data-chatlist-index]` e o `gridcell`). Os eventos borbulham até o gridcell, como num clique de verdade | presente em todas as linhas das sondas da lista; teste manual de 2026-12-18: o clique sintético abriu a conversa em 6 de 6 tentativas (0,5–0,8 s, aba em segundo plano) | alta |

### Filtros da lista (sessão 1.5, `CHAT_FILTER_SELECTORS`)

Sonda de `app` de 2026-12-19 (estrutura mascarada; depois do deploy, os rótulos dos filtros padrão saem em claro por `KNOWN_UI_LABELS`):

```
#side > ... > div[role=group][data-testid=chat_list_filters_row][aria-label="Filtros de conversas"]
  div[hidden]
  div > div[role=none][data-testid=filter-button] > span > button[aria-pressed][data-tab=3][id] > div > div > div > span[title] (rótulo) [+ div > span (contagem, no "Não lidas")]
  ... (um por filtro: Tudo, Não lidas, Favoritas, Grupos e as listas do usuário)
  div[role=none] > span > button#additional-filters[aria-label="Mais listas"][aria-haspopup=menu][aria-pressed]   (sem span[title])
  div[data-testid=chat_list_filter_menu_portal]
  div[aria-hidden=true] > div[role=none][data-testid=filter-button] > ...   (cópias escondidas das listas, para medir a fileira)
```

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `row` | `[data-testid="chat_list_filters_row"]` | A fileira de filtros (alternativas: `#side [role=group]` com o `aria-label` "Filtros de conversas" ou "Chat filters") | sonda de 2026-12-19 | alta |
| `button` | `[data-testid="filter-button"] button[aria-pressed]` (relativo à fileira) | O botão de cada filtro; **ligado** = `aria-pressed="true"` (só um). O "Mais listas" fica de fora (não está num `filter-button`) e as cópias dentro de `[aria-hidden=true]` são descartadas no código (`hiddenCopy`) | 5 botões visíveis na sonda, o primeiro ("Tudo") com `aria-pressed` na forma de "true" e os outros de "false"; 2 cópias escondidas | alta |
| `label` | `span[title]` (relativo ao botão) | O rótulo do filtro: "Tudo", "Não lidas" (`UNREAD_FILTER_LABELS`, o único que o código liga)... ou o nome de uma lista do usuário (zona pessoal: sai mascarado na sonda) | forma "aaa aaaaa" no segundo botão antes do deploy; "Não lidas" em claro depois | alta |

Comportamento medido (2026-12-19, extensão da sessão 1.5): o clique sintético (`humanClick`) no "Não lidas" liga o filtro e a lista passa a mostrar só as não lidas (`aria-rowcount` 140 em vez de 530), com a aba visível e também com a janela coberta (aba em segundo plano: as ~22 linhas montadas viraram todas não lidas); o clique no "Tudo" volta a lista inteira. Nas 10 chamadas da triagem com a aba visível (5 delas com 2 ou 3 passagens, cada passagem ligando e desligando o filtro) e nas 2 com a janela coberta, a volta foi confirmada (nenhum `filterRestoreFailed`), e as 6 sondas feitas entre elas mostraram o "Tudo" ligado. O filtro não abre conversa nem marca nada como lido.

Não mapeado de propósito: anel de status (`chatlist-status-ring`), comunidades (`subgroup-identity`, `subtype-add`), seleção da linha (`aria-selected`).

## Conversa aberta (`CONVERSATION_SELECTORS`)

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `root` | `#main` | Painel da conversa | `div#main[data-testid=conversation-panel-wrapper]` | alta |
| `header` | `[data-testid="conversation-header"]` | Cabeçalho | `header[data-testid=conversation-header]` | alta |
| `headerTitle` | `[data-testid="conversation-info-header-chat-title"]` | Nome do contato/grupo. Ao vivo (2026-12-19) o `span[dir=auto]` **não tem `title`**: o nome é um nó de texto e cada emoji um `<img class="… emoji …" alt="❤">` dentro do span, com o `alt` **sem** o seletor de variação U+FE0F que o `title` da linha da lista traz (U+2764 U+FE0F na lista, U+2764 no cabeçalho; `data-plain-text` não visto). Leia só com `readHeaderTitle` (`openchat.ts`: o `title`, senão `plainText`, que pega o `alt`/`data-plain-text` das `img`); sem `title`, uma `img` sem esse texto (sem `alt`, vazio ou só espaços) faz o título ser `null`, para o nome sem o emoji nunca casar com outra conversa e compare nomes com `chatNameKey`/`sameChatName` (`@zap/shared`: o `cleanText` sem U+FE0E/U+FE0F; maiúsculas, acentos e o resto continuam valendo) | `span[dir=auto]` dentro de `conversation-info-header-chat-title-name` | alta |
| `messages` | `[data-testid="conversation-panel-messages"]` | Área rolável com as mensagens | testid; `tabindex=0`; filho `div[data-tab=8]` (alternativa) | alta |
| `messageRow` | `[data-testid="conversation-panel-messages"] [role="row"]` | Uma linha por mensagem. **Virtualizada**: fora da tela fica só o invólucro (`data-virtualized="true"`), sem balão | 37 linhas, 27 com balão e 10 vazias | alta |
| `messageItem` | `[data-testid^="conv-msg-"]` | Filho da linha com `data-id` (id estável, 20 ou 32 hex, **sem** prefixo true_/false_) | todas as linhas | alta |
| `bubble` | `[data-testid="msg-container"]` | O balão; só existe em linha montada | 27 | alta |
| `virtualized` | `[data-virtualized="true"]` | Dentro da linha: o invólucro de uma linha virtualizada (`[role=row] > div[data-id][conv-msg-…] > div[data-virtualized]`; "false" = desenhada). Uma linha **desenhada, sem balão e com texto** é um aviso do sistema: o `read_messages` só a conta (`notices`, sessão 1.5) | sonda de `main` de 2026-12-19: 6 linhas, todas com o invólucro (3 "true", 3 "false"); nenhum aviso do sistema na conversa sondada, então a forma do aviso é hipótese | média (o invólucro); baixa (o aviso) |
| `text` | `[data-pre-plain-text] > div > [data-testid="selectable-text"]` | Texto da própria mensagem. O texto citado também é `selectable-text`, mas fica mais fundo; as alternativas descartam quem está em `quoted-message`. Em **foto com legenda** o texto é `span[data-testid="image-caption selectable-text"]`, mais fundo (1ª alternativa: `[data-pre-plain-text] [data-testid*="caption"]`). Os emojis são `img[data-testid="selectable-text"]`, por isso a última alternativa exige `span`. Leia com `plainText` | 27 de 27 balões (0.2); legenda e link no meio do texto (0.3) | alta |
| `meta` / `time` | `[data-testid="msg-meta"]` / `[data-testid="msg-meta"] span[dir="auto"]` | Bloco de hora+status / a hora HH:MM. Numa mensagem **editada** o span tem dois filhos: "Editada" (texto, sem aria-label) e a hora; use `readMessageMeta` (`{time, edited}`) | 27; editada vista 4 vezes (sessão 0.3) | alta |
| `prePlainText` | `[data-pre-plain-text]` | `"[HH:MM, DD/MM/AAAA] Autor: "` (`parsePrePlainText`). Traz o autor mesmo em grupos | 27; formato `[99:99, 99/99/9999] aaaa...:` | alta (formato); média para a data (a região muda) |
| `quoted` | `[data-testid="quoted-message"]` | Bloco de resposta citada | 9 | alta |
| `quotedAuthor` | `[data-testid="quoted-message"] [data-testid="author"]` | Autor da citação. Quando a citação é de uma mensagem **do próprio usuário**, o span é `div[role=""] > span[dir=auto]` com "Você", sem testid: ausência de `quotedAuthor` com `quoted` presente = citação de mim | 5 de 9 (0.2); o mesmo padrão em 1 a 1 e em grupo (0.3) | alta |
| `quotedText` | `[data-testid="quoted-message"] [data-testid="selectable-text"]` | Texto citado | 9 | alta |
| `author` | `[data-testid="author"]` fora de citação (leia com `readAuthor`); alternativa `div[role=""] > span[role="button"][dir="auto"]` | Autor dentro do balão, em grupos: `span[role=button]` num `div[role=""]` **antes** do `data-pre-plain-text`, só na **primeira** mensagem recebida de uma sequência. Nas seguintes, o autor vem só do `prePlainText` | sonda de grupo (0.3): 8 sequências recebidas, todas com o span; nenhuma enviada. Autor **não salvo**: dois spans `author`, o 1º com o nome de perfil no `aria-label` (o conteúdo visível pode ser só os emojis), o 2º com o telefone. `readAuthor` devolve `{name, phone}` | alta |
| `tailIn` / `tailOut` | `[data-icon="tail-in"]` / `[data-icon="tail-out"]` | Rabo do balão, **só na primeira mensagem de uma sequência** | 2 de cada em 27 balões | alta, mas incompleto |
| `outgoingStatus` | `[data-testid="msg-meta"] [aria-label]` | Ícone de status (Enviada/Entregue/Lida) no msg-meta | ver abaixo | alta |
| `forwarded` | `[data-testid="forwarded-header"]` | Cabeçalho "Encaminhada" acima do texto, **fora** do msg-meta | 3 vezes, em 1 a 1 e grupo | alta |

### Entrada x saída

A conversa sondada tinha 27 balões: 11 enviados e 16 recebidos. Nenhuma classe legível (`message-in`/`message-out` não existem mais), `data-id` sem `true_`/`false_` (o tamanho do id depende do aparelho de origem, não da direção) e `data-testid` iguais. O que distingue:

- **Toda mensagem enviada** tem, dentro do `msg-meta`, um `span[aria-label][aria-hidden=false]` com um `svg` (status). **Nenhuma recebida** tem. 11 de 11 e 0 de 16.
- `tail-out` / `tail-in` só aparecem na primeira de cada sequência (2 e 2): servem de confirmação.
- A primeira de cada sequência tem um `span[aria-label]` invisível: "Você:" nas enviadas, "<nome do contato>:" nas recebidas.
- `messageDirection(linha)` junta isso: tail-out ou status -> `out`; tail-in -> `in`; balão sem nenhuma marca -> `in`; sem balão (virtualizada) -> `unknown`.
- `messageDirection(linha)` testa nesta ordem: tail-out -> `out`; tail-in -> `in`; status -> `out`; balão sem marca -> `in`; sem balão -> `unknown`. O tail-in vem antes do status para que um rótulo inesperado no `msg-meta` de uma recebida (ex.: estrela) não a vire enviada.
- **Confirmado na sessão 0.3** em 4 sondas (79 balões, 1 a 1 e grupo): nenhuma mensagem com tail-in tem status, toda com tail-out tem. Os rótulos de status em claro foram "Entregue" e "Lida" (a "Lida" apareceu em grupo; com a confirmação de leitura desligada, o WhatsApp ainda a mantém em grupos).
- Editada e encaminhada **não** põem `aria-label` no `msg-meta`: "Editada" é um texto ao lado da hora e "Encaminhada" fica no `forwarded-header`, fora do meta. Só foram vistas em mensagens enviadas; o risco para recebidas fica coberto pela ordem acima.

### Mídia

Sonda da sessão 0.3: uma conversa 1 a 1 com foto, áudio, documento, figurinha e link, um grupo com vídeo e outro grupo com um álbum **recebido**. Fora o álbum, as mídias vistas eram enviadas; a estrutura dentro do balão não depende da direção. Todos os itens são relativos à linha e descartam o que está dentro de `quoted-message`.

**Importante:** foto, áudio, vídeo, documento e figurinha **sem legenda não têm `data-pre-plain-text`**. Com legenda, o `data-pre-plain-text` envolve a foto e a legenda, e o `alt` da imagem repete a legenda. Nesses casos a hora vem do `msg-meta` (`readMessageMeta`), a direção de `messageDirection` e, em grupo, o autor do `author` (primeira da sequência) ou da mensagem anterior.

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `image` | `[data-testid="image-thumb"]` | Foto (botão "Abrir imagem"); alternativa `media-url-provider` | 1 a 1 e grupo, enviada e recebida | alta |
| `poll` / `pollOption` | `[data-testid="poll-bubble"]` / `[data-testid^="poll-option-row-label-"]` | Enquete: o autor fica dentro do `poll-bubble` (mesmo padrão de dois spans), a pergunta no `data-pre-plain-text`, e cada opção é um `role=button` com uma caixa (`input[type=checkbox]`, `aria-checked` = meu voto), o rótulo e a contagem. **Clicar numa opção vota**: só ler, com `readPoll` (`{question, options:[{text, votes, mine}]}`) | 1 recebida em grupo, 2 opções | média (1 exemplo) |
| `readMore` | `[data-testid$="read-more-button"]` | "Ler mais" de legenda longa (`caption-read-more-button`): o texto no DOM vem **cortado** até clicar | 1 (legenda de vídeo) | média |
| `album` / `albumItem` | `[data-testid="media-album"]` / `[data-testid="media-album-grid-cell"]` | Álbum (várias fotos num balão; cada célula tem seu `image-thumb`). Sem `data-pre-plain-text` mesmo com legenda; o autor (grupo) e a legenda (`album-caption selectable-text`) ficam dentro do álbum | 1 recebido em grupo, 3 fotos | média (1 exemplo) |
| `video` | `[data-testid="video-content"]` | Vídeo (botão com miniatura; um span vizinho traz a duração "0:15") | 1 no grupo | média (1 exemplo) |
| `audio` | `[data-testid="ptt_audio_body"]` | Mensagem de voz (botão "Reproduzir mensagem de voz", rótulo "Mensagem de voz") | 3 | alta |
| `audioProgress` | `[data-testid="ptt-message-waveform"][aria-valuetext]` | Barra `role=slider`; `aria-valuetext` = "posição/duração" -> `parseAudioDuration`. Um dos áudios **não tinha o testid**: a alternativa é `ptt_audio_body [role=slider][aria-valuetext]` | 3 (2 com testid) | alta |
| `document` | `[data-testid="document-thumb"]` | Documento; o `title` traz "Baixar "nome"" | 1 | alta |
| `documentName` | `[data-testid="document-thumb-details"] span[dir="auto"]` | Nome do arquivo | 1 | alta |
| `documentType` | `[data-testid="document-thumb-details"] [data-testid="type"]` | Extensão ("pdf"); os spans vizinhos trazem páginas e tamanho; o ícone é `data-icon="document-PDF-icon"` | 1 | alta |
| `sticker` | `[data-testid="sticker-container"]` | Figurinha; o `alt` da imagem descreve a figurinha | 1 | alta |
| `linkPreview` / `linkPreviewTitle` / `linkPreviewUrl` | `link-preview-container` / `link-preview-title` / `url-element` | Cartão de prévia de link, título e domínio | 1 | alta |
| `link` | `[data-testid="selectable-text"] a[href]` | Link no texto (o `a` também tem `data-testid=selectable-text`) | 1 | alta |
| `quotedMediaSymbol` | `[data-testid="quoted-message"] [data-testid="chat-msg-symbol"]` | Citação de uma mídia: ícone + rótulo curto ou duração (como na lista) | 4 | alta |

Outros achados:
- Legenda de vídeo: `video-caption selectable-text` (coberta pela alternativa de `text` para `*-caption selectable-text`).
- `messageMediaKind(linha)` devolve `sticker | audio | document | video | image | link` ou `null` (só texto); uma citação de mídia não conta.
- Emojis no texto são `<img data-plain-text="😀">`: use `plainText(el)` em vez de `textContent`, que os perde.
- Menções no texto: `span[data-testid="select-all selectable-text"][data-plain-text="@Nome"]`, com `data-app-text-template` que traz o número do contato (não usar).
- Ao lado de foto, vídeo, documento e link há um botão "Encaminhar mídia" **fora** do `msg-meta`; não confunde a direção.
- Com a conversa aberta, o botão de rolar até o fim (no `conversation-panel-body`, fora das mensagens) traz um `icon-unread-count` ("N mensagens não lidas") quando há mensagens novas abaixo da tela. Serve para o épico 1 saber que há não lidas na conversa aberta.
- Reações ficam em `addon-bubble-container` (`reaction-bubble`, `reaction-bubble-item` com o emoji em `img[alt]`). Não mapeadas como entrada.

### Rolagem do histórico (sessão 1.2)

Sonda da conversa aberta de 2026-12-18 (`root: main`, `collapseRepeats: false`): 20 linhas `role=row`, todas com balão (`data-virtualized` com a forma de "false"), 9 citações, 3 `tail-in` e 3 `tail-out`, 1 áudio. Estrutura vista:

```
[data-testid=conversation-panel-body] > div > div
  span
  div > div                                   (lugar do botão de rolar até o fim; vazio quando a tela está no fim)
  [data-testid=conversation-panel-messages][data-scrolltracepolicy][tabindex=0]   (o elemento que rola)
    div                                       (vazio)
    div > button > div > div "texto longo"    (botão de mensagens antigas: nunca clicar)
    div[tabindex=0][data-tab=8]
      div[tabindex=-1] > div > span[dir=auto] "aaaaa"   (separador de data)
      div > (div > [role=row]) * N             (um grupo por sequência: 2, 3, 4, 4, 3, 4 linhas)
      div
    div > span
    div
```

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `messages` (já existia) | `[data-testid="conversation-panel-messages"]` | É o elemento que **rola** o histórico: tem `data-scrolltracepolicy` (forma de `wa.web.conversation.messages`), como o `#pane-side` da lista | sonda de 2026-12-18 | alta (o atributo); a rolagem em si fica para o teste manual |
| `dateDivider` | `[data-testid="conversation-panel-messages"] [data-tab="8"] > div[tabindex="-1"]` | Separador de data entre as mensagens, filho direto do `data-tab=8` ao lado dos grupos. `parseDateDivider(texto, agora)` (regras em `dates.ts`, sessão 1.6) dá a data ISO no fuso local: "HOJE"/"TODAY", "ONTEM"/"YESTERDAY", dia da semana (DOMINGO a SÁBADO, com ou sem "-FEIRA", sem diferenciar caixa nem acento, também em inglês: o dia mais recente com esse nome entre 2 e 6 dias antes de hoje), `DD/MM/AAAA` (conferido no calendário), "17 de dezembro de 2026" e "17 de dezembro" (sem ano: o atual, ou o anterior se cairia no futuro); outro texto só separa os dias (a data da mídia sem `data-pre-plain-text` não cruza um separador) | 1 separador com texto de 5 letras na sonda; a forma numérica não foi vista | média |
| `olderHistoryButton` | `[data-testid="conversation-panel-messages"] > div:not([data-tab]) > button` | Botão no topo do histórico carregado (um `button` sem atributos, com ~70 caracteres de texto, antes do `data-tab=8`). Só serve para o `read_messages` não esperar à toa quando a rolagem já está no topo. **Nunca clicar** | 1 na sonda; papel inferido pela posição e pelo tamanho do texto | média |
| `scrollDownUnread` | `[data-testid="conversation-panel-body"] [data-testid="icon-unread-count"]` (fora de `conversation-panel-messages`) | Contagem de não lidas no botão de rolar até o fim (`aria-label` como o da lista, `parseUnreadCount`). O `read_messages` devolve a contagem em `unreadBelow`, mas não depende dela: sem `allowUnread` nunca rola para baixo, com ou sem a contagem | visto na sessão 0.3; ausente na sonda de 2026-12-18 (tela no fim). A estrutura em volta do botão é hipótese | média |

Helpers novos em `selectors.ts`: `readVideoDuration` (o span "0:15" do vídeo), `readDocument` (`{fileName, fileType}`), `parseDateDivider`; `plainText` passou a trocar `<br>` por quebra de linha. Os ids (`data-id`) das linhas virtualizadas continuam no DOM (só o invólucro), então o `read_messages` usa o id para não repetir mensagens e só lê o conteúdo de linhas com balão.

Não confirmado ao vivo (sessão 1.6): os textos exatos dos separadores (só "HOJE", "ONTEM" e um texto de 5 letras foram vistos; se o dia da semana vem como "TERÇA-FEIRA" ou "terça", e o que aparece para datas de mais de uma semana, com ou sem ano), e se o invólucro da `before` continua no DOM, com uma altura que dá a posição certa (`getBoundingClientRect`), depois que a leitura volta a rolagem para o fim: se não continuar, a paginação cai na subida passo a passo de antes.

Não confirmado pela sonda (fica para o teste manual da sessão): se o WhatsApp carrega as mensagens antigas ao chegar no topo da rolagem (a altura cresce e a rolagem desce), quanto da conversa fica montado acima e abaixo da tela, e se o separador de data aparece também dentro de um grupo. O clique sintético na linha da lista **abre** a conversa (teste manual de 2026-12-18). Com a aba em segundo plano, a conversa recém-aberta tem a altura de uma tela (`scrollHeight` = `clientHeight`) e só 1 a 9 mensagens montadas.

## Compositor e pesquisa (`COMPOSER_SELECTORS`, `SEARCH_SELECTORS`)

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `composer.footer` | `#main footer` | Rodapé da conversa | `footer[tabindex=-1]` | alta |
| `composer.box` | `footer [data-testid="compose-box"]` | Contêiner do compositor | testid | alta |
| `composer.input` | `[data-testid="conversation-compose-box-input"]` | Campo de texto: `div[role=textbox][contenteditable=true][data-lexical-editor=true]` (Lexical), `tabindex=10`, `aria-label` "Digite uma mensagem para <nome>". Leia com `readComposerText` | testid + role; sonda do `footer` de 2026-12-18 (sessão 2.1) com os mesmos atributos | alta |
| (estado vazio) | — | A caixa vazia é exatamente `<p><br data-lexical-managed-linebreak="true"></p>`; o texto "Digite uma mensagem" (19 caracteres) fica num `div` irmão, **fora** do campo, então não precisa de seletor nem atrapalha a leitura | sonda do `footer` de 2026-12-18 | alta |
| `search.container` | `[data-testid="chat-list-search-container"]` | Contêiner da pesquisa | testid | alta |
| `search.input` | `[data-testid="chat-list-search-container"] input[role="textbox"]` | Caixa "Pesquisar ou começar uma nova conversa" (`input type=text`, `data-tab=3`; o id `_r_q_` é gerado, não usar) | sonda do app | alta |
| `search.sidePanel` | `#side` (alternativa `#pane-side`) | Painel lateral inteiro: raiz da sonda da pesquisa | estrutura do app | alta |

**Resultados da pesquisa (sessão 1.6, PROVISÓRIO até a sonda ao vivo).** Ainda não sabemos onde e como os resultados aparecem (no próprio grid da lista? em seções "Conversas"/"Mensagens"/"Contatos"? com `data-chatlist-index`?), nem qual é o botão que limpa a pesquisa. Para descobrir, o método só da bridge `search_probe` (`packages/extension/src/searchprobe.ts`) digita um nome na caixa como uma pessoa (`search.ts`: clique, foco conferido, um grafema por vez com `execCommand('insertText')`, nenhuma tecla), espera os resultados (`waitSearchResults`, genérica: a assinatura do painel mudar e parar, ou 1,5 s sem mudança, no máximo 3 s), devolve o painel com redação **estrita** (todo elemento como zona pessoal) e só contagens (linhas de `CHAT_LIST_SELECTORS.row`, as que `readChatRow` lê, as com o nome exato, as não lidas, os `data-chatlist-index` delas, e candidatas genéricas de `SEARCH_PROBE_CANDIDATES`), os cabeçalhos de seção conhecidos (`SEARCH_SECTION_LABELS`) e os botões da caixa de pesquisa, e sempre apaga o que digitou (selecionar tudo + `execCommand('delete')`). Com `menu: true`, abre e fecha o menu da única linha lida com o nome exato, como o `menu_probe`. Depois da sonda, esta tabela ganha as entradas dos resultados e do botão de limpar (o gancho `clickClearButton` da página da pesquisa), e a espera deixa de ser genérica. Fase 2: `open_chat`, `mark_unread` e `mark_read` sem `index` usam a pesquisa para achar conversas fora das linhas montadas. Sonda ao vivo de 2026-12-19: resultados no mesmo grid da lista (`[role=row][data-testid=list-item-N]`, N = posição nos resultados, sem `data-chatlist-index`), em seções com cabeçalho `h2` ("Conversas", "Mensagens", talvez "Contatos"; `SEARCH_RESULT_SELECTORS`); só contam as linhas da seção "Conversas"; a conversa consigo mesmo vem com `message-yourself-row` no lugar do `cell-frame-container` e sem menu da linha; o select-all + `execCommand('delete')` limpa a pesquisa e a lista volta. O botão de limpar não foi preciso. **Leitura dos resultados (`readSearchResults`, em `openchat.ts`):** seção de cada linha pelo último cabeçalho `h2` visto; conversas = linhas legíveis da seção "Conversas" (sem cabeçalho, as com `cell-frame-container` ou `message-yourself-row`), sem `index`, e as sem `cell-frame-container` saem com `noMenu` (`SEARCH_RESULT_SELECTORS.withMenu` e `selfRow`). A seção "Conversas" só conta como inteira (`complete`) com uma destas provas: um cabeçalho de outra seção montado depois dela; o trecho montado começar no `list-item-0` e ter pelo menos `aria-rowcount` linhas de resultado (conferido ao vivo em 2026-12-19: durante a pesquisa o `aria-rowcount` do grid passa a ser o total de resultados **sem os cabeçalhos**, por exemplo 1 com um cabeçalho e uma conversa em `list-item-0` e `list-item-1`; então N + 1 ≥ `aria-rowcount` daria "inteira" com linhas faltando); ou o `#pane-side` rolado até o fim. **Botão de limpar** (`SEARCH_CLEAR_SELECTORS.button`, **a conferir ao vivo**): `button[aria-label="Cancelar pesquisa"]` dentro de `chat-list-search-container` (alternativas "Limpar pesquisa", "Cancel search", "Clear search"); só é clicado (clique de pessoa) quando o delete não esvaziou a caixa e ela tem só o nosso texto. **Conferido ao vivo (2026-12-19, segunda sonda):** a linha de uma conversa não lida nos resultados mostra a contagem (`unreadCount`), e a marcada à mão mostra a bolinha (`markedUnread`), como na lista: as duas leituras de não lida antes do clique valem também nos resultados. Uma pesquisa pode trazer, entre "Conversas" e "Mensagens", outra seção com rótulo fora das listas conhecidas (linhas com menu da linha; provavelmente contatos ou grupos): ela conta como `other` e as linhas dela nunca são candidatas. A conversa consigo mesmo veio na seção "Conversas" com `message-yourself-row`. Os resultados assentaram em 0,5–0,6 s. **Marcas por linha:** o `search_probe` devolve `resultRows` (seção, contagem do emblema, bolinha, `message-yourself-row`, `cell-frame-container`, `data-chatlist-index`; nunca nomes), para conferir ao vivo se os resultados mostram a não lida de uma conversa sem abri-la.

### Caixa de texto e digitação (sessão 2.1)

Sonda do `footer` de 2026-12-18 (mascarada): ao lado do campo ficam `button[aria-label="Anexar"]`, `button[aria-label="Emojis, GIFs, figurinhas"]` e `button[aria-label="Mensagem de voz"]`; o botão de enviar só aparece **no lugar** do de voz quando a caixa tem texto. Nenhum desses botões tem seletor no `selectors.ts`: o rascunho nunca os toca.

- `readComposerText(campo)` lê a caixa como o usuário vê: parágrafos (`<p>`) unidos por `\n`; dentro de um parágrafo, `<br>` é quebra de linha, menos o `<br data-lexical-managed-linebreak>` (o Lexical o põe para a linha vazia ter altura); emoji `<img>` vira o `data-plain-text` (ou o `alt`); NBSP vira espaço; caracteres invisíveis de formato saem. Caixa vazia: `''`.
- Como o `type_draft` escreve (`packages/extension/src/draft.ts`): clique de pessoa no campo, `focus()`, cursor no fim (Selection API) e então, com o foco e o cursor no campo: `document.execCommand('insertText', false, texto)` para o texto e, para a quebra de linha, um `beforeinput` sintético com `inputType: 'insertLineBreak'` (`bubbles`, `cancelable`, `composed`) no campo, que o Lexical trata como `INSERT_LINE_BREAK_COMMAND`, o mesmo comando em que o Shift+Enter termina. Apagar (`clear_draft`): seleciona o conteúdo do campo com um Range e dispara `beforeinput` `deleteContentBackward`. Nos dois casos, o editor tratou o evento se chamou `preventDefault`; se não, paramos. No Chrome o `execCommand` **não dispara** `beforeinput`: o `insertText` funciona (o Lexical pega a mudança pelo DOM, emoji incluído), mas o `execCommand` de quebra de linha corrompe o estado do Lexical (o parágrafo vira um span só com a quebra e o texto anterior se perde) e o de apagar não faz nada. Conferido com o lexical 0.54 no Chromium (sem nenhum envio, nenhum parágrafo novo, uma quebra de linha do editor por quebra pedida) e depois no WhatsApp real (abaixo). Formas vistas: `<p><span data-lexical-text="true">Oi</span><br><span data-lexical-text="true">Amanhã</span><br><br><span …>Abraço</span></p>` (linha vazia = dois `<br>` seguidos) e, com quebra no fim, `<p><span>abc</span><br><br data-lexical-managed-linebreak="true"></p>`. **Nunca** um evento de tecla Enter (no WhatsApp Web, Enter envia), nunca `insertParagraph`, nunca o botão de enviar ou de voz. Nada disso mexe em partes internas do Lexical ou do WhatsApp.
- Teste manual no WhatsApp real (2026-12-18, aba visível, conversa consigo mesmo): texto de 3 linhas com uma linha vazia e um emoji digitado com `verified: true` (a caixa lida com `readComposerText` ficou exatamente igual ao texto), o mesmo número de mensagens na conversa antes e depois (nada enviado), `DRAFT_EXISTS` com o rascunho na caixa sem mexer nele e `clear_draft` deixando a caixa vazia. Ou seja, o Lexical do WhatsApp aceitou o `insertText` e o `beforeinput` de quebra de linha e de apagar como o 0.54 testado. Ainda a confirmar: a digitação com a aba em segundo plano, e se o WhatsApp troca algum texto sozinho (ex.: `:)` por emoji, o que daria `DRAFT_INTERRUPTED` ou `verified: false`).
- **Envio aprovado (sessão 4.1, `send.ts`):** o único Enter da extensão, e só depois de o service worker autorizar o bilhete do envio que o usuário aprovou no painel. Sem seletor novo: usa a caixa (`COMPOSER_SELECTORS.input`, `readComposerText`), o título do cabeçalho, a faixa de citação pendente, o botão de rolar até o fim (`readUnreadBelow`), as linhas montadas da lista (emblema de não lidas da conversa aberta) e as linhas de mensagem (`readMountedMessages`, `dir: out` para a mensagem nova). Dispara um `keydown` e um `keyup` sintéticos de Enter (`key`/`code` `Enter`, `keyCode` 13, sem Shift) na caixa com o foco; nunca clica no botão de enviar (que só aparece no lugar do de voz quando a caixa tem texto). **Ainda não conferido no WhatsApp real** (nada foi enviado ao vivo na sessão 4.1): se o WhatsApp não tratar o Enter sintético, a caixa não esvazia, o envio dá `SEND_NOT_CONFIRMED` e a fila para; o teste manual com um contato de confiança fica com o usuário. Também não há seletor para anexo ou prévia de mídia pendente: o editor de mídia tem a própria caixa de legenda, a confirmar ao vivo. Desde a revisão de 2026-12-19: com citação, a faixa pendente é conferida contra a mensagem aprovada (`readMessageById` + `matchQuote`, sem seletor novo); a conferência depois do Enter aceita o balão sem os marcadores de formatação (supõe que `strong`, `em`, `del`, `code`, listas e citação saem no texto do balão sem `*`, `_`, `~`, crases nem os prefixos de linha, e que listas e citação em blocos perdem as quebras de linha no `plainText`; **a conferir ao vivo**).

### Painel "Nova conversa" (sessões 2.1, 4.2, 4.3 e 4.4, `NEW_CHAT_SELECTORS`)

Usado pelo `open_self_chat` (teste manual) e pelo `open_contact` (sessão 4.2: a pesquisa do painel e as linhas de resultado). Sonda do app de 2026-12-18 com o painel aberto (mascarada, sem texto na pesquisa):

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `newChat.button` | `button[aria-label="Nova conversa"]` | Botão no topo da lista (dentro de `[data-testid=new-chat-prefetch-wrapper]`) | sonda do app | alta |
| `newChat.drawer` | `[data-testid="new-chat-drawer"]` | O painel aberto, dentro de `[data-testid=drawer-left]` | sonda com o painel aberto | alta |
| `newChat.back` | `button[aria-label="Voltar"]` (no painel) | Fecha o painel sem abrir nada | idem | alta |
| `newChat.selfRow` | `[data-testid="message-yourself-row"]` (no painel) | A linha da própria pessoa: `[role=listitem][data-testid=list-item-0] > [role=button] > [data-testid=message-yourself-row]`, antes do primeiro `section-header` | idem | alta |
| `newChat.youLabel` | `[data-testid="you-label"]` (na linha) | O rótulo "(você)" ao lado do nome; sem ele a linha não vale | idem | alta |
| `newChat.entryName` | `[data-testid="cell-frame-title"] span[title]` (na linha) | Nome (atributo `title`); o subtítulo fica em `cell-frame-secondary` | idem | alta |
| `newChat.search` | `[data-testid="chat-list-search-container"] input[type="text"]` (**só dentro do painel**) | A pesquisa de contatos: `input` com `aria-label`, `autocomplete`, `dir=ltr`, placeholder "Pesquisar nome, número ou @nome de usuário", `type=text`, `data-tab=3`, **sem** `role=textbox`. A lista de conversas tem outro `chat-list-search-container` (`SEARCH_SELECTORS`, com `role=textbox`): a entrada nunca é procurada no documento. Alternativas: qualquer `input` do contêiner; o placeholder ("Pesquisar nome" / "Search name") | sonda com o painel aberto | alta (a estrutura); o placeholder em inglês é suposição |
| `newChat.contactList` | `[data-testid="contact-list-key"]` (no painel) | A lista de contatos, que a pesquisa filtra | sonda sem texto na pesquisa; **que a pesquisa usa o mesmo contêiner é suposição** | média |
| `newChat.resultItem` | `[data-testid^="list-item-"]` (na lista; alternativa `[role="listitem"]`) | Cada item da lista, em ordem pelo N de `list-item-N` (lista virtualizada): um cabeçalho de seção ou uma linha. Sem pesquisa: `list-item-0` é a linha "(você)", `list-item-1` um cabeçalho "#" | sonda | alta (sem pesquisa) / média (com pesquisa) |
| `newChat.sectionHeader` | `[data-testid="section-header"]` (no item) | Cabeçalho de seção; o texto é rótulo fixo da interface ("#", uma letra; com pesquisa, supostamente "Contatos" e outros) | sonda: um `section-header` "#" | alta (o seletor) / **suposição** (os textos com pesquisa) |
| `newChat.resultTitle` | `[data-testid="cell-frame-title"] span[title]` (no item; alternativa `cell-frame-title span[dir=auto]`) | Nome da linha (atributo `title`); sem a alternativa de um `span[title]` qualquer, porque o subtítulo (recado do contato) também pode ter `title` | igual à linha "(você)"; **a forma de uma linha de contato não foi vista** (a sonda colapsou os nós repetidos) | média |
| `newChat.resultClickTarget` | `:scope > [role="button"]` (no item; alternativa qualquer `[role="button"]` dentro dele) | Onde o `open_contact` clica | igual à linha "(você)" (`list-item-0 > [role=button]`); **nas linhas de contato é suposição** | média |

Também no painel (sem seletor, nunca tocados): `button[aria-label="Número de telefone"]` e `new-chat-drawer-new-group-cell` ("Novo grupo"). A célula `new-chat-drawer-new-contact-cell` ("Novo contato") é clicada só pelo `save_contact` (sessão 4.4, abaixo). Depois do clique na linha, o cabeçalho da conversa traz o nome da linha.

**Pesquisa e resultados (sessão 4.2, `open_contact`):** os cabeçalhos que contam como seção de contatos ficam em `CONTACT_SECTION_LABELS` (`selectors.ts`: "Contatos", "Contacts", "Contatos no WhatsApp", "Contacts on WhatsApp", comparados sem maiúsculas nem acentos), mais qualquer cabeçalho de uma letra só ou "#" (o índice alfabético). Uma linha sem cabeçalho antes dela, ou sob outro cabeçalho, não é contato; a linha "(você)" nunca é candidata; uma linha sem nome legível dá `CONTACT_AMBIGUOUS` (pode ser o contato). **Lista inteira:** a lista é virtualizada, então o `open_contact` só confere quando vê todos os resultados: os itens têm que ser `list-item-0` a `list-item-N-1`, sem buracos (um item sem `list-item-N`, como na alternativa `[role=listitem]`, também conta como lista incompleta), e nenhum elemento entre os itens e a coluna do painel (o contêiner dos itens, a `contact-list-key`, o `new-chat-drawer` e os que ficam entre ele e o `drawer-left`, `NEW_CHAT_SELECTORS.host`, exclusive) pode rolar (`overflow-y` auto, scroll ou overlay, `clientHeight` > 0 e `scrollHeight` > `clientHeight` + 4; um contêiner com overflow hidden ou visible só transborda e não conta); senão `CONTACT_AMBIGUOUS`. Se o nó do cabeçalho (`CONVERSATION_SELECTORS.header`) não for achado e o título da conversa aberta antes já casar com o nome, o `open_contact` falha (não dá para provar a troca). **Depois do clique:** só vale com o `new-chat-drawer` desmontado (clicar num contato fecha o painel), o título do cabeçalho (`CONVERSATION_SELECTORS.headerTitle`) casando com a linha e, se a conversa aberta antes já tinha esse nome, o nó do cabeçalho (`CONVERSATION_SELECTORS.header`) trocado. Fixture com nomes inventados: `packages/extension/test/fixtures/newchat-2026-12.ts`. **A conferir ao vivo (a sonda foi tirada sem texto na pesquisa):** (1) se a lista filtrada continua em `contact-list-key` com itens `list-item-N`; (2) quais cabeçalhos a pesquisa mostra (se não houver nenhum cabeçalho antes dos contatos, o `open_contact` nunca abre nada: dá `CONTACT_AMBIGUOUS` quando a linha com o nome aparece, o lado seguro); (3) a forma de uma linha de contato (`[role=button]` filho do item, `cell-frame-title span[title]`); (4) que o `execCommand('insertText')` na pesquisa (um `input` do React) dispara a filtragem, como uma digitação; (5) qual elemento da lista rola (por isso todos entre os itens e o `drawer-left` contam) e se a lista de uma pesquisa com poucos resultados cabe sem rolar; (6) que o clique num contato fecha o painel e que, ao trocar de conversa, o WhatsApp monta um `conversation-header` novo (se ele reaproveitar o nó, abrir um contato com o mesmo nome da conversa já aberta dá `CHAT_OPEN_FAILED`, o lado seguro); (7) achado do revisor: uma linha de resultado de @nome de usuário ou de um perfil fora dos contatos que apareça logo abaixo de "Contatos", sem cabeçalho próprio, seria tratada como contato; conferir na sonda com texto na pesquisa se essas linhas vêm sob um cabeçalho próprio (se não, falta um sinal na linha para separá-las). Tudo isso falha para o lado seguro: nada é clicado e o painel é fechado.

#### Pesquisa por número (sessão 4.3, `lookup_number`/`open_number`)

O mesmo painel e o mesmo condutor do `open_contact` (`contact.ts`: `searchInPanel`, `clickResultAndWait`), em `packages/extension/src/number.ts`. **Tudo aqui é suposição até a sonda ao vivo com um número digitado** (nesta sessão nada foi ao vivo); a falha é sempre fechada (nada clicado, painel fechado pelo Voltar).

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `newChat.resultSubtitle` | `[data-testid="cell-frame-secondary"] span[title]` (no item; alternativa `cell-frame-secondary span[dir=auto]`) | A linha de baixo da linha de resultado; o texto é o atributo `title` e, sem ele, o texto com os emojis (`plainText`), como o título | igual à linha "(você)" e à linha da lista de conversas; **nenhuma linha de resultado de número foi vista** | baixa (suposição) |

- **O que é digitado:** o número canônico (`+` e os dígitos, ex. de ficção `+447700900123`), um caractere por vez com `execCommand('insertText')`, nunca a tecla de confirmar; a pesquisa tem que ficar exatamente com esse texto (se o WhatsApp reformatar o campo enquanto se digita, dá `CONTACT_SEARCH_FAILED`).
- **Candidata:** a linha cujo título ou linha de baixo, reduzidos aos dígitos por `phoneDigits` (forma de telefone: `+` opcional, dígitos, espaços comuns/NBSP/NBSP estreito, `-`, `.`, `(`, `)`, sem os invisíveis `\p{Cf}` como as marcas de direção U+202A/U+202C), são exatamente os dígitos do número. Um nome com dígitos nunca é candidato. A "(você)" nunca conta.
- **Seções:** candidata sob um cabeçalho de contatos (`isContactSection`: `CONTACT_SECTION_LABELS`, letra ou "#") → `NUMBER_IS_CONTACT`. Escolha a mais (falha fechada): com o número inteiro digitado, uma linha na seção de contatos que não mostra os dígitos (só o nome) é tratada como o contato salvo com esse número: sem candidata → `NUMBER_IS_CONTACT`; com uma candidata fora dos contatos → `NUMBER_AMBIGUOUS`. Não há `NUMBER_SECTION_LABELS`: a regra não depende do rótulo da seção do número.
- **Outras falhas:** mais de `CONTACT_RESULTS_MAX` linhas, lista incompleta (mesma regra do `open_contact`), linha sem título, mais de uma candidata → `NUMBER_AMBIGUOUS`; nenhuma → `NUMBER_NOT_FOUND`; título acima de 200 ou linha de baixo acima de 300 caracteres → `NUMBER_AMBIGUOUS` (nunca cortado: cortar mudaria a comparação do `open_number`).
- **Perfil:** `{title, subtitle?}` da linha candidata, como lidos (sem as marcas de direção). O `open_number` compara com o confirmado pela `chatNameKey` (título; linha de baixo ausente nos dois ou igual), na conferência e na releitura logo antes do clique (`NUMBER_PROFILE_CHANGED`, nada clicado). Não lidas: uma linha montada da lista de conversas com título de forma de telefone e os mesmos dígitos, ou (se a linha do painel mostra um nome) com o mesmo nome dobrado, e não lida → `CHAT_UNREAD`.
- **Depois do clique:** painel desmontado e cabeçalho com os mesmos dígitos (`samePhone`) ou com o título da linha (`chatNameKey`); se a conversa aberta antes já casava, o nó do cabeçalho tem que ser outro.
- **`check_new_chat {number, title}`:** a pesquisa da LISTA recebe o número canônico; as linhas (montadas e resultados) casam por `phoneDigits(título)` igual aos dígitos do número ou, com o `title` do perfil confirmado sem forma de telefone (conta comercial), pelo título dobrado igual ao do perfil. Falha fechada: qualquer linha não lida dos resultados fora de "Mensagens" dá `CHAT_UNREAD`, mesmo sem casar.

Fixture com números das faixas de ficção: `packages/extension/test/fixtures/newchat-number-2026-12.ts` (a linha com o número formatado e as marcas de direção no título e o recado embaixo, o nome do perfil no título e o número embaixo, só o número, nenhum resultado, dois, sob "Contatos", a "(você)", linha ilegível, lista longa; o cabeçalho "Não está nos seus contatos" é inventado).

**A conferir ao vivo** (sonda do painel com um número digitado; teste só com o número de alguém de confiança presente): (1) o que o WhatsApp mostra para um número internacional inteiro digitado na pesquisa do painel: há um cabeçalho de seção (qual texto)? o título é o número formatado (com quais espaços e marcas de direção)? a linha de baixo é o nome do perfil ("~Nome"), o recado, ou nada? a linha fica em `contact-list-key` com `list-item-N`, `cell-frame-title` e `cell-frame-secondary`?; (2) o que aparece para um número sem WhatsApp (lista vazia? uma mensagem "nenhum resultado"? uma linha com o número mesmo sem WhatsApp? nesse caso o `lookup_number` a mostraria como perfil); (3) se um contato salvo digitado pelo número aparece sob "Contatos" e se a linha mostra os dígitos ou só o nome; (4) se o campo aceita o `+` e os dígitos pelo `insertText` sem reformatar; (5) se a pesquisa da lista de conversas (`check_new_chat`) acha uma conversa que já existe com um número não salvo quando se digita o número canônico, e como o título dessa linha aparece; (5b) se a pesquisa da lista de conversas com `+<dígitos>` acha uma conversa que já existe e mostra o número formatado, e uma que mostra o nome de uma conta comercial (o `check_new_chat` casa esta pelo título do perfil confirmado; se a pesquisa pelo número não a mostrar, só a linha montada a pega); (6) se o cabeçalho de uma conversa com número não salvo mostra o número formatado (com os mesmos dígitos) ou o nome do perfil; (7) se a pesquisa não mostrar o número, se é preciso o fluxo do botão "Número de telefone" do painel (fora do escopo da 4.3: follow-up).

#### Formulário Novo contato (sessão 4.4, `NEW_CONTACT_SELECTORS`)

Usado só pelo `save_contact` (`packages/extension/src/savecontact.ts`), o último passo do envio aprovado de um rascunho com `newNumber` e `saveContact`: abre o painel "Nova conversa" (o condutor do `contact.ts`: `openNewChatPanel`), clica na célula "Novo contato", confere o formulário, digita o nome inteiro no campo do nome (o sobrenome fica vazio) e só a parte nacional do número no telefone (os dígitos depois do `+CC` que o seletor de país mostra), um caractere por vez (`execCommand('insertText')` no campo com o foco, como a pesquisa do painel; nunca eventos de tecla nem a tecla de confirmar), espera assentar, relê e clica em salvar. **Só a célula foi vista ao vivo; todo o formulário é suposição** (nesta sessão nada foi ao vivo, nenhuma sonda do formulário foi tirada). Cada campo é procurado pela **união** de todos os seletores da entrada (o primário e as alternativas juntos): um campo achado duas vezes, ou dois campos, não passam.

| Entrada | Seletor primário (alternativas) | Uso | De onde veio | Confiança |
|---|---|---|---|---|
| `newContact.cell` | `[data-testid="new-chat-drawer-new-contact-cell"]` (no painel; alternativas `[role=button][aria-label="Novo contato"]` / `"New contact"`) | A célula que abre o formulário; tem que ser exatamente uma | sonda do painel de 2026-12-18 (`[role=button]`, `aria-label="Novo contato"`) | média-alta (vista; o clique e o que ele abre, não) |
| `newContact.form` | `[data-testid="new-contact-drawer"]` (`contact-form`, `add-contact-drawer`) | O formulário aberto. Sem nenhum desses, o painel da coluna da esquerda (`newChat.host`) cujo cabeçalho (`newContact.panelHeader`, `header`) tem o título de `NEW_CONTACT_TITLES` ("Novo contato", "New contact"; sem maiúsculas nem acentos): o pai do cabeçalho, se ele só tem esse cabeçalho. Tem que ser exatamente um | suposição | baixa |
| `newContact.firstName` | `input[aria-label="Nome"]` (`placeholder="Nome"`, `aria-label`/`placeholder` "First name") | Recebe o nome inteiro | suposição | baixa |
| `newContact.lastName` | `input[aria-label="Sobrenome"]` (`placeholder="Sobrenome"`, "Last name") | Nunca recebe nada; tem que continuar vazio | suposição | baixa |
| `newContact.phone` | `input[type="tel"]` (`aria-label`/`placeholder` "Telefone", `aria-label` "Número de telefone", "Phone", "Phone number") | Recebe só a parte nacional; conferido pelos dígitos (o WhatsApp pode formatar com espaços, hífen, parênteses) | suposição | baixa |
| `newContact.editable` | `input` de texto (fora hidden, checkbox, radio, button, submit, reset), `textarea`, `[contenteditable]` (fora `"false"`) | Todo campo em que se digita no formulário, fora os desabilitados e os só de leitura: tem que ser exatamente os três acima | suposição | baixa |
| `newContact.country` | `[data-testid="country-selector"]` (`button[aria-label^="País"]`, `button[aria-label^="Country"]`, `[role=combobox]`, `button[aria-haspopup=listbox]`) | Lido, nunca clicado: o texto e o `aria-label` têm que mostrar exatamente um código `+CC`; o número tem que começar com `+CC` e sobrar pelo menos 4 dígitos. Outro país: `CONTACT_FORM_UNEXPECTED` (escolher o país é follow-up) | suposição | baixa |
| `newContact.syncSwitch` | `[role="switch"]` (`input[type="checkbox"]`) | Lido, nunca clicado: `aria-checked` (ou `checked` do checkbox) vai em `synced` do resultado; no máximo um | suposição | baixa |
| `newContact.save` | `button[aria-label="Salvar"]` ("Save"; `[role=button]` com os mesmos rótulos) e qualquer botão (`newContact.button`: `button`, `[role=button]`) cujo texto é de `NEW_CONTACT_SAVE_LABELS` ("Salvar", "Save") | Exatamente um, habilitado (sem `disabled` nem `aria-disabled=true`) depois de digitar | suposição | baixa |
| `newContact.alert` | `[role="alert"]` (`[aria-live="assertive"]`) | Avisos com texto. O aviso de número já salvo é achado no texto do formulário por `NEW_CONTACT_EXISTS_TEXTS` ("já está nos seus contatos", "already in your contacts"...) → `CONTACT_EXISTS`; o de número sem WhatsApp por `NEW_CONTACT_NOT_ON_WHATSAPP_TEXTS` → `CONTACT_FORM_UNEXPECTED`; qualquer outro aviso com texto → `CONTACT_FORM_UNEXPECTED` | suposição (os textos também) | baixa |
| `newContact.back` | `button[aria-label="Voltar"]` no cabeçalho do formulário (`"Back"`, `[role=button]` com os mesmos rótulos) | Fecha o formulário sem salvar; depois o Voltar do painel (`newChat.back`) fecha o painel | suposição (igual ao Voltar do painel) | baixa |

- **Pré-condições (nada tocado):** conversa aberta (`CHAT_NOT_OPEN`); a abertura pelo `open_number` anotada em `baseline.ts` (`takeNumberOpening`, anotada junto com a marca de abertura de origem `number`, não consumida pelo `type_draft`, apagada por todo `open_*` novo, consumida pelo `save_contact`) com o mesmo número, de menos de 3 minutos e da conversa do cabeçalho, e o cabeçalho com a conversa do envio (`CONTACT_SAVE_NOT_AUTHORIZED`); painel ou formulário já aberto (`CONTACT_FORM_UNEXPECTED`).
- **Falha fechada antes do clique em salvar:** só `CONTACT_FORM_UNEXPECTED`, `CONTACT_EXISTS`, `CONTACT_SAVE_NOT_AUTHORIZED`, `CHAT_MISMATCH` (a conversa mudou durante o preenchimento), `CHAT_NOT_OPEN`, `BAD_REQUEST` e `BUSY`; o formulário e o painel são fechados pelos Voltar (se não fecharem, a mensagem traz um aviso com ATENÇÃO). Uma exceção antes do clique também vira `CONTACT_FORM_UNEXPECTED`.
- **Assentar e reler:** depois de digitar, espera 1 s e então duas leituras seguidas iguais (valores, país, interruptor, botão, avisos e os mesmos elementos; no máximo 4 s); logo antes do clique relê tudo de novo. Sobra de prazo para confirmar: `SAVE_CONTACT_CONFIRM_MS` + 1 s; sem ela, não clica.
- **Depois do clique:** o formulário tem que sumir e o cabeçalho da conversa passar a mostrar o nome (`chatNameKey`) em até `SAVE_CONTACT_CONFIRM_MS`; senão `CONTACT_SAVE_UNCONFIRMED` ("pode ter salvo"), sem tentar de novo e sem clicar em mais nada. Se o cabeçalho já mostrava o nome antes do clique, não dá para confirmar: `CONTACT_SAVE_UNCONFIRMED`. Se o painel "Nova conversa" ficou aberto depois de salvar, é fechado pelo Voltar.

Fixture com números das faixas de ficção e nomes inventados: `packages/extension/test/fixtures/newcontact-2026-12.ts` (inventada inteira, menos a célula).

**A conferir ao vivo:**

1. A estrutura do formulário: onde ele é montado (dentro do `drawer-left`? no lugar do `new-chat-drawer` ou por cima?), qual `data-testid` tem, o título do cabeçalho, e se os campos são `input` com `aria-label`, com `placeholder` ou com um `<label>` (só com `<label>`, os seletores precisam de outra forma); quantos campos há (só nome, sobrenome e telefone?).
2. O seletor de país: que elemento é, o que mostra (bandeira, sigla, "+55"?), qual país vem escolhido (o do número da conta?) e se o campo do telefone aceita o número inteiro com `+` (hoje digitamos só a parte nacional e exigimos o país certo).
3. O que aparece ao digitar um número que já está salvo: o texto exato do aviso, se é `role=alert`, e se o botão de salvar fica desabilitado; e o que aparece para um número sem WhatsApp.
4. O interruptor de sincronização: o texto, se é `role=switch` com `aria-checked` ou um checkbox, e se vem ligado.
5. O botão de salvar: rótulo, texto ou ícone (um botão redondo com um "✓" sem texto nem rótulo não seria achado: falha fechada), e quando fica habilitado.
6. Depois de salvar: o formulário fecha? volta ao painel "Nova conversa" ou fecha tudo? o cabeçalho da conversa aberta muda para o nome salvo (e em quanto tempo)?
7. O Voltar do formulário: rótulo, se volta ao painel ou fecha tudo, e se pede confirmação para descartar o que foi digitado (um diálogo assim deixaria o formulário aberto: a mensagem avisa com ATENÇÃO).
8. Se `execCommand('insertText')` num `input` do React do formulário atualiza o valor como uma digitação (como na pesquisa do painel).

**Roteiro de sonda para o usuário** (nunca numa conversa com mensagens não lidas; nada é salvo):

1. Com a janela do WhatsApp do Zap visível (pode estar coberta, não minimizada), abra "Nova conversa" → "Novo contato" sem digitar nada.
2. Peça ao Claude um `dom_probe` com `root: "app"` e `collapseRepeats: false`. A saída fica só no scratchpad, nunca no repositório.
3. Digite no campo do telefone o número de alguém de confiança que já está salvo nos seus contatos e peça outra sonda igual (para o aviso de já salvo). A sonda mostra os textos em forma mascarada: diga ao Claude o texto fixo do aviso que aparece na tela, sem o número nem nomes.
4. Feche o formulário pelo Voltar, **sem salvar**, e depois o painel.

## Menu da conversa (sessão 1.4, `CHAT_MENU_SELECTORS`)

Sondas de 2026-12-18 com o `menu_probe` (método só da bridge; abre o menu, devolve a estrutura mascarada do que apareceu e fecha com Escape, **nunca** clica num item), numa conversa já lida e no cabeçalho da conversa aberta. Saídas só no scratchpad.

- **Linha da lista:** ao passar o ponteiro por cima da linha (pointerover/mouseover/pointermove/mousemove no `cell-frame-container`), aparece dentro da última coluna (`[role=gridcell]` da prévia, terceiro `span`) um `button[data-testid=context-btn]` com um `svg` (a seta). Sem o ponteiro por cima, os `span` ficam vazios e o botão não existe. O clique de pessoa nesse botão abre o menu. O clique com o botão direito na linha (`contextmenu`) é a alternativa.
- **O menu** é montado fora da lista, num contêiner filho de `#app` (`#app > div > … > div[role=menu]`), com um `button[role=menuitem][type=button]` por item. Cada item tem `aria-label` igual ao texto visível (rótulo fixo da interface, saiu em claro porque o menu fica fora das zonas pessoais). Itens vistos numa conversa 1 a 1 lida: "Arquivar conversa", "Silenciar notificações", "Fixar conversa", **"Marcar como não lida"**, "Adicionar aos favoritos", "Mudar lista", (separador), "Bloquear", "Limpar conversa", "Apagar conversa". O primeiro item recebe o foco (`tabindex=0`).
- **Cabeçalho da conversa aberta:** o botão "Mais opções" é o único `button[aria-haspopup=menu]` do `header` (o outro botão, "Pesquisar", não tem `aria-haspopup`); `aria-expanded` vira `true` com o menu aberto. O menu é o mesmo `div[role=menu]` com `button[role=menuitem]`, mas **não tem "Marcar como não lida"** (num grupo: "Dados do grupo", "Pesquisar", "Selecionar mensagens", "Reativar notificações", "Tema da conversa", "Adicionar aos favoritos", "Adicionar à lista", "Exportar conversa", "Fechar conversa", "Limpar conversa", "Sair do grupo"). Por isso marcar como não lida é sempre pelo menu da linha.
- **Fechar sem escolher nada:** a tecla Escape (keydown/keyup sintéticos no item com foco) fecha os dois menus; o menu some depois de uma animação (some em até ~1 s). O título do cabeçalho e as não lidas da lista não mudaram em nenhuma das sondas.

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `rowMenuButton` | `[data-testid="context-btn"]` (na linha) | Seta do menu da linha, que só existe com o ponteiro por cima | sonda com o ponteiro por cima de uma linha lida | alta |
| `headerMenuButton` | `#main header button[aria-haspopup="menu"]` | "Mais opções" do cabeçalho (só para a sonda; não tem o item) | sonda do `main` e do menu do cabeçalho | alta |
| (item) | `[role="menu"] [role="menuitem"]` com `aria-label` **exatamente** "Marcar como não lida" (ou "Mark as unread") | O único item que o `mark_unread` clica | sonda do menu da linha: 9 itens, 1 com esse rótulo; teste real de 2026-12-18 (abaixo) | alta (depende do idioma da interface) |

Teste real de 2026-12-18 (aba visível, uma conversa 1 a 1 já lida entre as 5 primeiras linhas, autorizado pelo usuário): o `mark_unread` marcou pela seta e pelo item e a linha passou a mostrar o emblema **sem contagem** (o `readChatRow` lê `markedUnread: true`, sem `unread`); o `mark_read` (só da bridge) desfez pelo item "Marcar como lida" do mesmo menu, que aparece no lugar de "Marcar como não lida" numa linha não lida. Cabeçalho da conversa aberta e as outras linhas do topo iguais antes, no meio e depois.

## Menu da mensagem e citação pendente (sessão 2.4, `MESSAGE_MENU_SELECTORS`)

Sondas de 2026-12-18 com o `menu_probe` com `target: "message"` (método só da bridge, não é tool do MCP; roda só na conversa cujo título do cabeçalho é exatamente o `chat` pedido), todas na conversa consigo mesmo, aba visível. Saídas mascaradas só no scratchpad.

- **Ponteiro por cima do balão** (pointerover/enter, mouseover/enter, pointermove, mousemove no `msg-container`): aparecem dentro do balão o botão do menu `div[role=button][data-testid=icon-down-context]` (com um `aria-label` de 4 palavras, mascarado na sonda porque a linha é zona pessoal) e o botão de reação `div[role=button][data-testid=reaction-entry-point]` (nunca tocado). Sem o ponteiro por cima, nenhum dos dois existe.
- **O menu**: o clique de pessoa no `icon-down-context` abre **dois** `[role=menu]` montados sob `#app`, fora da conversa: um sem itens dentro de um `div[role=dialog]` (a barra de reações) e o menu de itens, `div[role=menu]` com um `button[role=menuitem]` por item e `aria-label` igual ao texto. Itens numa mensagem minha de texto: "Responder", "Copiar", "Reagir", "Encaminhar", "Fixar", um item com rótulo fora da lista conhecida (mascarado), "Favoritar", "Apagar". O foco vai para o menu de itens.
- **Fechar sem escolher nada:** um Escape (keydown/keyup sintéticos no item com foco) fecha só o primeiro deles (a barra de reações); o menu de itens continua aberto e visível até um **segundo** Escape. Por isso, para fechar sem escolher, Escape de novo enquanto um menu que nós abrimos continuar na página (até 3 vezes, sempre dentro dele).
- **"Responder"**: o clique no item fecha o menu e monta, no `footer`, acima da caixa de texto, a citação pendente:

```
footer … span > div[data-testid=popup_panel]
  div
    div > [data-testid=quoted-message] > div[role=button][aria-label="Mensagem citada"][tabindex=0][data-tab=9]
            span[data-testid=quoted-message-color-bar]
            div > div > ( div > span[dir=auto] "autor" ) ( div ) ( div[dir=ltr] > span[data-testid=selectable-text] "texto" )
    div > span[data-testid=compose-quoted-message-cancel] > button[aria-label="Cancelar"][type=button][data-tab=10]  (ícone svg)
```

  É o mesmo bloco `quoted-message` dos balões: numa citação de mensagem minha o autor é um `span[dir=auto]` "Você" sem `data-testid=author` (como nos balões). A caixa de texto continua vazia e o foco **não** foi para ela (na sonda). Uma citação de mensagem de outra pessoa ainda não foi vista (a conversa consigo mesmo só tem mensagens minhas): espera-se o `data-testid=author` como nos balões.
- **"Cancelar"**: o clique de pessoa no `button[aria-label=Cancelar]` desmonta o `popup_panel` em menos de 1,2 s; a caixa continua vazia.
- **Botão direito** no balão (pointerdown/mousedown com o botão 2, pointerup/mouseup, `contextmenu`): abre os mesmos dois menus, com os mesmos 8 itens; dois Escape fecham os dois (sonda com `via: "contextmenu"`). É a alternativa do `quote_message` quando a seta não aparece.
- **Depois do clique em "Responder"** os dois menus somem sozinhos (nenhum `[role=menu]` na página logo depois, conferido no teste do `quote_message`).
- Conversa aberta, não lidas do topo da lista e caixa de texto iguais antes e depois de cada sonda.

| Entrada | Seletor primário | O que acha | Evidência | Confiança |
|---|---|---|---|---|
| `menuButton` | `[data-testid="icon-down-context"]` (na linha da mensagem) | Botão do menu da mensagem, que só existe com o ponteiro por cima do balão (alternativa: o ícone `[data-icon="down-context"]`; o clique vai no `button`/`[role=button]` em volta dele, dentro da linha) | 5 sondas, sempre 1 por linha com o ponteiro por cima | alta |
| `menuItem` | `[role="menuitem"]` (no menu; o menu é o `[role="menu"]` de `CHAT_MENU_SELECTORS`) | Os itens do menu da mensagem. Sem a alternativa `button` do menu da conversa: com ela, a barra de reações (um `[role=menu]` sem `menuitem`) poderia parecer um menu de itens se tiver botões dentro | 7 sondas, 8 itens | alta |
| (item) | `aria-label` **exatamente** "Responder" (ou "Reply"), em `REPLY_LABELS` | O único item que o código clica ("Responder em particular", nos grupos, não casa) | 1 por menu | alta (depende do idioma) |
| `quoteStrip` | `footer [data-testid="popup_panel"] [data-testid="quoted-message"]` | A citação pendente acima da caixa de texto (alternativa: `footer [data-testid="quoted-message"]`) | 1 sonda com a citação | alta |
| `quoteCancel` | `footer [data-testid="compose-quoted-message-cancel"] button` | O botão "Cancelar" da citação pendente | 1 sonda; o clique desmontou a citação | alta |

O `popup_panel` e o `quoted-message` do `footer` viraram zonas pessoais (autor e texto da mensagem citada).

## Zonas pessoais da sonda

Sessão 1.6: antes da sonda da pesquisa, viraram zonas pessoais tudo dentro de `#pane-side` (não o próprio, cujo id é estrutural) e qualquer `[role=grid]`, `[role=list]` ou `[role=listbox]` do `#side`, onde os resultados da pesquisa (nomes, prévias, trechos de mensagens) podem aparecer. A `search_probe` vai além: usa a redação estrita (`strict` em `probeDom`/`redactAttributes`), em que todo elemento conta como zona pessoal; só saem em claro os rótulos exatamente iguais a um de `KNOWN_UI_LABELS` (que ganhou os da caixa de pesquisa e possíveis botões de limpar/voltar) e os ids estruturais (`app`, `side`, `pane-side`, `main`).

Sessão 0.3: a sonda de grupo mostrou em claro o `aria-label` "Abrir os dados da conversa com <nome>" da foto do autor (`group-chat-profile-picture`), que fica **fora** do `role=row`. As cópias locais da sonda foram limpas, e a área inteira das mensagens (`conversation-panel-messages`), essa foto e a lista inteira (`chat-list`) viraram zonas pessoais, com teste. Ao mesmo tempo, `KNOWN_UI_LABELS` (em `selectors.ts`) deixa sair em claro, mesmo em zona pessoal, um rótulo (`aria-label`, `title`, `alt`) que seja **exatamente** um texto fixo da interface ("Conversa fixada", "Entregue", "Lida", "Mensagem de voz"...). Texto de nó nunca passa por essa lista.

Sessão 0.2:

`PERSONAL_ZONE_SELECTOR` ganhou `[data-testid="conversation-header"]` e `[data-testid="filter-button"]`. O segundo existia como lacuna: o `title` dos botões de filtro traz o **nome das listas personalizadas do usuário** e saía em claro na primeira sonda do app (esse arquivo de sonda fica fora do repositório e não deve ser copiado). Com a mudança, esses títulos saem mascarados, inclusive os dos filtros padrão ("Tudo", "Não lidas"). Sessão 1.5: os rótulos dos filtros padrão ("Tudo", "Não lidas", "Favoritas", "Grupos", "Filtros de conversas", "Mais listas" e os equivalentes em inglês) entraram em `KNOWN_UI_LABELS` e saem em claro; os nomes das listas do usuário continuam mascarados.

## Quando o WhatsApp mudar o layout

Sintoma: os testes seguem verdes (a fixture é antiga), mas um comando do épico 1 volta vazio, ou `queryFirst` devolve `null` numa aba real.

1. **Achar a raiz.** Com a bridge no ar e uma aba do WhatsApp Web aberta, chame a ferramenta MCP `dom_probe` com `root: "body"` e `maxDepth` baixo (6 a 8) para ver se `#app` ainda existe. Depois sonde por parte: `app` (tudo, profundidade 30), `pane-side` (lista; use `collapseRepeats: false` e `maxNodes` alto para ver as linhas), `main` (com uma conversa aberta, `collapseRepeats: false`) e `footer`.
2. **Comparar** com este documento: procure primeiro os `data-testid`, `role`, `data-icon` e `aria-*` listados acima. Os testids costumam sobreviver; as classes `x...` sempre mudam e não servem.
3. **Atualizar `packages/extension/src/selectors.ts`**: mude o primário e deixe o antigo como alternativa por um tempo. Se uma zona pessoal nova aparecer em claro na sonda (nomes, textos), acrescente-a a `PERSONAL_ZONE_SELECTOR` **antes** de salvar qualquer resultado.
4. **Atualizar a fixture** `test/fixtures/whatsapp-2026-12.ts` (ou criar `whatsapp-AAAA-MM.ts` e apontar os testes para ela), com a estrutura nova e dados inventados. Rode `pnpm --filter @zap/extension test`: a tabela `SCOPES` do teste obriga a cobrir toda entrada nova.
5. **Atualizar este documento** (evidência e confiança) e rodar `pnpm -r build && pnpm -r typecheck && pnpm -r test`; depois `pnpm --filter @zap/extension deploy:win` e recarregar a extensão em `chrome://extensions`.
6. **Nunca** guardar o resultado cru da sonda no repositório nem em docs; ele é mascarado, mas ainda mostra a forma das conversas.
