---
status: review
priority: P1
estimate: M
depends_on: [session-4.2, session-3.3]
assignee: claude
---
# Sessão 4.5 — Testes ao vivo do envio e do banco local

## Objetivo
As sessões 3.1 a 3.3, 4.1 e 4.2, feitas na execução autônoma sem tocar no WhatsApp de verdade, são conferidas ao vivo pelo usuário: o banco local grava e busca, etiquetas, notas, pendências e o relatório batem com os dados reais, o Enter simulado envia de fato uma única vez depois da aprovação no painel, e a busca de contato salvo abre a conversa certa. O que falhar vira correção ou sessão nova.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Preparar o ambiente.** pnpm build na raiz, reiniciar a bridge, deploy:win da extensão (sem permissão nova) e reconectar o /mcp; conferir o painel em Conectado.
- [x] **T2 — Banco local, etiquetas e relatório (3.1–3.3).** read_messages na conversa consigo mesmo, search_messages, stat de ~/.config/zap/zap.db igual a 600 e versão 2; tag_contact, set_contact_note, list_contacts e waiting_for_reply com days 0, depois limpar; pnpm report e conferir datas e pendências.
- [ ] **T3 — Envio aprovado com contato de confiança (4.1 T4).** propose_draft curto para um contato de confiança presente, Enviar… e Confirmar envio no painel; conferir que sai uma vez só, a caixa esvazia e a auditoria não tem texto. Se o Enter simulado não enviar, corrigir para clicar no botão de enviar.
- [ ] **T4 — Busca de contato salvo (4.2).** dom_probe com um nome digitado na busca do Nova conversa e conferir os 7 itens do docs/dom-map.md e CONTACT_SECTION_LABELS; propose_draft com new_chat para um contato salvo de confiança até o envio; um nome inexistente (CONTACT_NOT_FOUND) e, se houver, um homônimo (CONTACT_AMBIGUOUS).
- [ ] **T5 — Registrar e corrigir.** Contagens no registro da sessão (sem nomes nem textos); tickar a T4 da 4.1; o que falhar vira correção nesta sessão ou sessão nova.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

**Início (subcoordenador, execução autônoma; worktree `.claude/worktrees/session-4-5`, branch `worktree-session-4-5`, sobre a main 781e1b8).** Dependências 4.2 e 3.3 em review, aceitas pelo coordenador para esta execução. Detalhes e Pronto quando estavam vazios: critérios definidos aqui antes de começar. A 4.6 roda em paralelo; o envio com `new_chat` da T4 espera ela estar integrada na main.

#### Critérios de aceite
- **T1 — Ambiente.** Na worktree: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes; bridge da worktree na 47821 (`pnpm bridge`, em segundo plano); `deploy:win` da worktree sem permissão nova; `ping` com a aba do WhatsApp; painel em Conectado (conferido pelo usuário ou pelo `list_drafts`/`list_sends`). O /mcp do usuário não é reconectado por mim: as tools são testadas pelo MCP compilado da worktree por stdio.
- **T2 — Banco local (3.1–3.3).** Com um banco próprio do teste ou o real em `~/.config/zap/zap.db`: `read_messages` na conversa consigo mesmo grava mensagens (contagem antes/depois); `search_messages` acha uma palavra dela, com o delimitador; `stat` do banco 600 e `user_version` 2; `tag_contact`, `set_contact_note`, `list_contacts` e `waiting_for_reply` (days 0) com uma etiqueta e uma nota inventadas na conversa consigo mesmo, e depois limpas (contagens de etiquetas e notas iguais às do começo); `pnpm report` roda (saída 0) e as datas e pendências fazem sentido (conferência só por contagens; a saída fica no scratchpad). Na 2.5: conferir, se houver, uma conversa silenciada com não lidas na lista (contagem no emblema ou só a bolinha), só por `list_chats`/`triage_unread`, sem abrir nada.
- **T3 — Envio aprovado (4.1 T4).** Com um contato de confiança escolhido pelo usuário, numa conversa que já existe e sem não lidas: `propose_draft` curto pelo MCP; o usuário clica em Enviar… e Confirmar envio no painel; a mensagem sai uma vez só (conferida pelo usuário e por contagem das mensagens minhas no fim da conversa), a caixa fica vazia, o painel diz Hoje: 1 de 20, e a auditoria tem as linhas `send_approved` com `sent`, sem texto. Se o Enter simulado não enviar (`SEND_NOT_CONFIRMED`), trocar pelo clique no botão de enviar (com revisão de segurança independente) e repetir. Extras do roteiro da 4.1, se o usuário topar: conversa já aberta, conversa fora das linhas montadas, citação, texto com formatação, cancelar.
- **T4 — Conversa nova (4.2).** `dom_probe` (mascarado) com o painel Nova conversa aberto e o nome do contato de confiança digitado na pesquisa: os 7 itens do `dom-map.md` respondidos e `CONTACT_SECTION_LABELS`/seletores ajustados se preciso; `propose_draft` com `new_chat` para um contato salvo de confiança até o envio (depois da 4.6 integrada, aprovado pelo usuário); um nome inventado dá `CONTACT_NOT_FOUND` sem abrir nada; homônimo (`CONTACT_AMBIGUOUS`) se o usuário tiver um.
- **T5 — Registro e correções.** Só contagens no registro; T4 da 4.1 marcada só depois do envio ao vivo da T3 passar; falhas viram commits nesta branch (com testes) ou proposta de sessão nova.

#### Fora do escopo
- Sessões 4.3 e 4.4; a conferência pela pesquisa antes da conversa nova (sessão 4.6).
- Mexer no /mcp do usuário, no painel por automação ou aprovar envio.

#### Pronto quando
- T1–T5 marcadas (cada uma conferida ao vivo; a T4 depende da 4.6 integrada).
- Na worktree, depois do `git rebase main`: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes.
- Toda correção no caminho do envio com revisão de segurança independente sem achado aberto.
- Etiquetas e notas de teste removidas; bridge da worktree parada; diff conferido contra dados do WhatsApp do usuário.

### 2026-12-19 — Claude

**T1 e T2 feitas (ao vivo, só contagens).**

- **T1:** na worktree, `pnpm install`, `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 130, bridge 121, extension 1030, mcp 418 + 16 pulados. Bridge da worktree na 47821 (`pnpm bridge` em segundo plano; nenhuma outra estava no ar), `deploy:win` da worktree (extensão recarregada pela bridge, sem permissão nova), `/health` com a extensão conectada; MCP compilado da worktree por stdio: 15 tools, instruções de 1773 caracteres, `ping` com `whatsappReady` em 53 ms; `list_sends` e `list_drafts` respondem pelo service worker (fila vazia, `Hoje: 0 de 20`, `sidePanel: true`).
- **T2, banco local real (`~/.config/zap/zap.db`):** modo 600 (também `-wal`, `-shm`, `token`, `audit.log`), `user_version` 2, cinco tabelas. `open_self_chat` pela bridge e `read_messages` sem `chat` pelo MCP (809 ms; 1 mensagem; nota de começo do histórico fora do delimitador): conversas 287 → 288 e mensagens 125 → 126 (a conversa consigo mesmo entrou no banco). `search_messages` com uma palavra da mensagem: total 1 (a mesma mensagem, também com `chat`); com uma palavra inventada: 0; tudo com o delimitador e a nota fora dele.
- **Etiquetas e notas (dados inventados, na conversa consigo mesmo):** `tag_contact` (+1), `set_contact_note`, `list_contacts` pela etiqueta: 1; `waiting_for_reply` com `days 0`: 223 (30 mostradas), com a etiqueta: 0 (a última mensagem dela é minha), com `include_muted`: 228. Conferido contra o banco: 272 conversas não silenciadas com a última mensagem recebida, menos 49 sem data na lista (hora e prévia vazias, todas de uma mesma listagem) = 223; silenciadas 7 − 2 sem data = 5. Limpeza: etiqueta tirada, nota apagada; etiquetas 0 e notas 0, como no começo.
- **Relatório:** `pnpm report --out <scratchpad>` saída 0, arquivo modo 600 (31511 bytes, 345 linhas): hora local certa (UTC−3), período de 7 dias mais hoje, 183 esperando há 3 dias ou mais (100 mostradas, o corte dito, e as 49 sem data ditas), 2 silenciadas fora, 288 conversas novas (primeira listagem: todas contam, como diz Limites), 1 combinado (a nota de teste, antes de apagar), 288 conversas, 2 autores e 126 mensagens no banco. Datas das pendências coerentes com a lista (mais antiga de 376 dias, desde uma data de 2025). O relatório fica só no scratchpad.
- **Pendência da 2.5 (silenciada com não lidas):** `list_chats` das não lidas (106 de 346 percorridas, `stop` `time`, 40 não lidas): 1 silenciada com não lidas, e ela mostra a **contagem** (número), não só a bolinha; 2 só com a bolinha (marcadas à mão pelo usuário), 1 com menção. Ou seja, o `allowMarked` não abre uma silenciada com mensagens não lidas (1 caso visto; comunidades não vistas).

### 2026-12-19 — Claude

**T3 em andamento: duas correções vindas do teste ao vivo (só contagens).**

- **Contato de confiança** escolhido pelo usuário (nome não registrado aqui). Conferência só por leitura antes (`search_probe`, sem clicar, pesquisa limpa): 1 conversa na seção Conversas, sem contagem nem bolinha. O nome na lista é mais longo que o dito pelo usuário e termina com um emoji; o envio usa o nome exato da lista.
- **1ª e 2ª tentativas (o usuário clicou em Aceitar):** `accept_draft` → `open_chat` `CHAT_OPEN_FAILED` em ~9,2 s, duas vezes; a conversa abriu de fato e a caixa ficou vazia. **Causa:** o título do cabeçalho é um `span` sem `title`, com o nome num nó de texto e o emoji como `<img alt>` (U+2764, sem U+FE0F); o `readHeaderTitle` lia só o `textContent` (perdia o emoji) e a lista traz o nome com U+2764 U+FE0F: nunca casava. Vale para toda conversa com emoji no nome (aceite, `draft_reply`, envio).
- **Correção** (branch `worktree-session-4-5`, rebaseado sobre a main 2cce251 com a 4.6): 796e3e2, 19773c6, 22687aa, 1791b17. O cabeçalho é lido com os emojis (`plainText`: `data-plain-text`/`alt`); nomes de conversa comparados por `chatNameKey`/`sameChatName` (shared), que ignora só U+FE0E/U+FE0F (maiúsculas, acentos e o resto continuam valendo; nomes que só diferem nisso viram homônimas: `CHAT_AMBIGUOUS`); um título com `img` sem texto dá `null` (todos os passos recusam); o banco local casa a conversa pela `chatNameKey` no upsert e no `resolveContact` e não grava leitura sem nome de conversa. Revisão de segurança independente (Opus), duas passadas: aprovar com ajustes; ajustes feitos (img sem texto, teste de regressão pelo leitor real no atalho "já aberta" e no `send_draft`, banco). Achado da revisão sobre o risco anterior: com o `textContent`, um envio para "Alvo" com o grupo "Alvo 💙" aberto passaria no atalho "já aberta" e no Enter (agora recusa). Ao vivo depois do deploy: `open_chat` na conversa com emoji ok (atalho e `verifyRow`); `check_new_chat` com o nome completo (com o emoji) `existing: true`; com o nome curto `existing: false`; `open_contact` com o nome curto `CONTACT_NOT_FOUND` (1 resultado na pesquisa de contatos, painel fechado, nada aberto).
- **3ª tentativa:** o usuário de novo clicou em Aceitar (`accept_draft`: `open_chat` ok, `type_draft` `verified`, 63 caracteres) e enviou à mão; a conversa (só leitura) tem 1 mensagem minha igual ao texto, a última; contagem do dia do Zap 0. O envio pelo Zap ainda não foi exercitado.
- **Painel (pedido do usuário):** `Enviar…` é o botão principal de cada rascunho (primeiro, na cor do envio) e `Aceitar` o secundário, com dicas; confirmação em dois cliques igual; o foco vai para a caixa da confirmação (nunca para o `Confirmar envio`) e o `Voltar` o devolve ao `Enviar…`; `Confirmar envio` ignora cliques nos primeiros 500 ms (contra duplo clique) e o foco não rola o painel. Commits 7fa564d e 4c02faf; revisão independente (Sonnet): aprovar com ajustes, feitos. 6 screenshots (claro/escuro, dados inventados) no scratchpad.
- Checagens na worktree em 4c02faf: build e typecheck sem erros; testes shared 132, bridge 121, extension 1092, mcp 426 + 16 pulados. Diff conferido contra os 288 nomes do banco local: só palavras comuns ("Texto", "WhatsApp").

### 2026-12-19 — Claude

**Fechamento desta execução (subcoordenador): em review com a T3, a T4 e a T5 abertas.** O usuário parou de responder (mais de 2 h) com o rascunho de teste pendente no painel; o coordenador mandou fechar. Nada foi enviado pelo Zap (contagem do dia 0 de 20; nenhum `send_approved` no audit.log). A T4 da sessão 4.1 continua desmarcada (o envio ao vivo pelo Zap não aconteceu).

**Branch:** `worktree-session-4-5` (worktree `.claude/worktrees/session-4-5`), 6 commits sobre a main 2cce251: 796e3e2, 19773c6, 22687aa, 1791b17 (emoji no nome da conversa), 7fa564d, 4c02faf (painel). `git rebase main` no fim: nada a fazer (já estava sobre a main). Checagens: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 132, bridge 121, extension 1092, mcp 426 + 16 pulados (na base: 130/121/1052/418 depois da 4.6). Privacidade: diff conferido contra os 288 nomes do banco local (só "Texto" e "WhatsApp"), sem telefones, token nem caminhos do Windows. Bridge da worktree parada. A extensão instalada no Chrome do Zap ficou com a build de 4c02faf (painel novo); depois do merge, `deploy:win` da main.

**Feito e conferido ao vivo:** T1 e T2 (acima); `CONTACT_NOT_FOUND` com nome inventado e com o nome curto do contato de confiança (painel fechado, nada aberto); `check_new_chat`: nome completo com emoji `existing: true`, nome curto `existing: false`; pendência da 2.5 (silenciada com não lidas mostra a contagem, 1 caso); correção do emoji conferida ao vivo (aceite abriu e digitou, `verified`).

**Decisões:** comparar nomes de conversa ignorando só U+FE0E/U+FE0F (nada mais frouxo no envio); rótulo `Aceitar` mantido (é a palavra das mensagens de erro e das tools), com o `Enviar…` como principal e uma dica de que o Aceitar não envia.

### Roteiro do que falta (próxima vez que o usuário puder)
Preparação: `pnpm build`, bridge no ar, `deploy:win`, MCP reconectado; janela do WhatsApp do Zap visível (não minimizada).
1. **T3 — envio pelo Zap (conversa existente).** `propose_draft` para o contato de confiança (o nome exato da lista) com um texto que diga que é teste automatizado do Claude. O usuário clica no botão azul `Enviar…`, confere texto e contagem, `Voltar`, `Enviar…` de novo, `Confirmar envio`; não envia nada à mão. Esperado: "Sai em ~N s", "Enviando…", "Mensagem enviada para …", "Hoje: 1 de 20"; no WhatsApp uma mensagem só, igual ao texto, caixa vazia; no audit.log as linhas `send_approved` (`open_chat`, `type_draft`, `send_draft` com `sent`/`verified`), sem texto. Conferir pela leitura da conversa (só contagem) que há exatamente 1 mensagem minha com o texto. Se a caixa ficar com o texto e vier `SEND_NOT_CONFIRMED` (o Enter sintético não pegou): apagar o texto e trocar o Enter pelo clique no botão de enviar (com revisão de segurança). Se passar: `complete_task` T3 desta sessão e T4 da 4.1. Extras do roteiro da 4.1, se o usuário topar: conversa já aberta; conversa fora das linhas montadas; com citação; texto com `*negrito*`/`_itálico_`; cancelar antes de sair.
2. **T4 — conversa nova (4.2 + 4.6).** Perguntas ao usuário: (a) pode usar o nome completo do contato de confiança como está salvo (o nome dito por ele é mais curto e dá `CONTACT_NOT_FOUND`, conferido)? (b) opcional: um contato salvo sem conversa nenhuma que aceite o teste; (c) opcional: um contato com conversa não lida (deve recusar sem abrir). Sonda: o usuário abre "Nova conversa", digita o nome na pesquisa e avisa; `dom_probe` `root: app`, `collapseRepeats: false`, saída só no scratchpad; responder os 7 itens do `dom-map.md` e ajustar `CONTACT_SECTION_LABELS`/seletores se preciso; o usuário fecha o painel. Depois `propose_draft` com `new_chat: true` e o nome aprovado; `Enviar…` + `Confirmar envio`; sai uma vez só. Roteiro da 4.6: lida além da primeira tela abre; não lida dá `CHAT_UNREAD` sem abrir; contato sem conversa segue; filtro "Grupos" ou lista para pedindo o "Tudo"; texto na pesquisa da lista dá `SEARCH_NOT_EMPTY` sem apagar; janela minimizada dá `TAB_HIDDEN`; pesquisa vazia no fim. A conferir também: se a pesquisa acha a conversa com o FE0F de um lado só (o `check_new_chat` com o nome completo achou).
3. **T5:** contagens no registro; tickar a T4 da 4.1 só depois do item 1.

### Pendências
- T3 e T4 sem o teste ao vivo do envio (acima).
- Duplicatas antigas no banco local (a mesma conversa gravada com e sem FE0F antes da correção) ficam como estão; o `resolveContact` as trata como ambíguas (lado seguro).
- 49 conversas da lista sem hora nem prévia (de uma mesma listagem) ficam fora do `waiting_for_reply` e do relatório (o relatório diz a contagem); vale ver na próxima listagem se são linhas lidas antes de assentar.
- Comunidades com não lidas: o rótulo do emblema não foi visto.
- Anexo ou prévia de mídia pendente na caixa: ainda sem seletor (pendência da 4.1).

### Para o usuário
- Depois do merge: `pnpm build`, reiniciar a bridge, `pnpm --filter @zap/extension deploy:win` (sem permissão nova) e reconectar o `/mcp`.
- No painel, o botão azul `Enviar…` é o envio (abre a confirmação; só sai depois de `Confirmar envio`); `Aceitar` só põe o texto na caixa, sem enviar.
- Conversas com emoji no nome agora abrem no aceite e no envio.
- O rascunho de teste para o contato de confiança pode estar no painel: descarte-o ou use-o no teste do item 1 do roteiro.

### 2026-12-19 — Claude

**Revisão do coordenador desta execução: correções aceitas e integradas; a sessão fica em review com T3, T4 e T5 abertas, esperando o usuário.**

- Li o diff dos 6 commits (796e3e2..4c02faf): o cabeçalho é lido com os emojis (plainText: alt ou data-plain-text das img), e um título com img sem texto legível dá null (falha fechada); nomes comparados por chatNameKey/sameChatName, que só ignoram U+FE0E/U+FE0F (maiúsculas, acentos e o resto valem), em open_chat, verifyOpenRow, send.ts (cabeçalho e linha de base) e check_new_chat; o banco local não duplica a conversa pelo FE0F; no painel, Enviar… é o botão principal e Aceitar o secundário (pedido do usuário), e o Confirmar envio ignora cliques nos primeiros 500 ms.
- Reexecutei na worktree, sobre a main 2cce251: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 132, bridge 121, extension 1092, mcp 426 + 16 pulados.
- Privacidade: o diff e este registro não têm o nome do contato de confiança, telefones, ids do WhatsApp nem caminhos do Windows.
- Integrada na main por `git merge --ff-only worktree-session-4-5` (4c02faf). A extensão instalada é a build de 4c02faf, igual à main; nenhuma bridge ficou no ar.
- Falta (só com o usuário): T3, o envio pelo botão Enviar… e Confirmar envio (o teste anterior saiu pelo Aceitar e foi enviado à mão; a contagem do dia ficou em 0); T4, a conversa nova (nome exato do contato como está salvo, contatos opcionais e a sonda do Nova conversa); T5 e o tick da T4 da 4.1 depois que a T3 passar. O roteiro exato está no registro acima.
