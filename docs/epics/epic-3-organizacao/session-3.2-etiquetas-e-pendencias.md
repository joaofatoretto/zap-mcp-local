---
status: done
priority: P2
estimate: M
depends_on: [session-3.1]
assignee: claude
done_at: 2026-12-20T00:51:22-03:00
---
# Sessão 3.2 — Etiquetas e pendências

## Objetivo
Contatos têm etiquetas (amigo, parente, cliente, pendência) e há uma tool que lista quem espera resposta há mais de X dias.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Etiquetas.** Tools tag_contact e list_contacts por etiqueta.
- [x] **T2 — Pendências.** Tool waiting_for_reply(dias) com base na última mensagem recebida sem resposta.
- [x] **T3 — Notas por contato.** Uma nota livre por contato, por exemplo o que ficou combinado.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

#### Início: critérios de aceite e verificações (antes de implementar)

Trabalho no worktree `.claude/worktrees/session-3-2` (branch `worktree-session-3-2`, de `main` em 423fde4), em paralelo com a 4.1 em outro worktree. A 3.1 (em review) foi aceita pelo coordenador da execução e já está em `main`. Linha de base no worktree: build e typecheck verdes, 873 testes (shared 61, extensão 563, bridge 75, MCP 174).

Decisões de desenho:
- Tudo só no banco local (`store.ts` da 3.1): as quatro tools novas nunca chamam a bridge (não contam no limite de ritmo, não entram no log de auditoria, não abrem nem leem nada no WhatsApp). São registradas por um módulo novo (`packages/mcp/src/organize.ts`, `registerOrganizeTools`), chamado no `index.ts`, como o `search_messages`. `tools.ts`, `server.ts` e `shared/src/index.ts` ficam intactos (a 4.1 mexe neles).
- Esquema versão 2, com migração passo a passo: cada passo (0→1, 1→2) roda na sua transação e sobe o `user_version`; um banco versão 1 com dados vira versão 2 sem perder nada. Tabelas novas: `contact_tags` (nome, etiqueta como escrita, etiqueta normalizada, quando; chave nome + etiqueta normalizada) e `contact_notes` (nome, nota, quando mudou).
- "Contato" é um nome como o WhatsApp mostra: o nome de uma conversa (`chats`) ou de um autor (`contacts`), as mesmas chaves da 3.1. O nome pedido precisa existir no banco: igual, ou igual sem diferenciar acentos e maiúsculas e sem empate; senão `NOT_FOUND` ou `AMBIGUOUS` (só contagens, sem nomes). Um nome novo entra no banco por um `list_chats` ou `read_messages`.
- Etiquetas e notas são dados do usuário: nunca vão para logs, stderr nem mensagens de erro, e voltam dentro do delimitador de conteúdo não confiável junto com os nomes, com as notas do Zap fora.

T1 — Etiquetas (`tag_contact` e `list_contacts`):
- `tag_contact {contact, add?, remove?}`: pelo menos uma lista; etiqueta de 1 a 40 caracteres (letras, números, espaço, `-` e `_`), guardada em minúsculas com espaços colapsados e comparada sem acentos ("pendência" = "pendencia"); repetir é inofensivo; no máximo 20 por contato. Devolve as etiquetas do contato depois da mudança.
- `list_contacts {tag?, contact?, limit?}`: os nomes conhecidos (conversas e autores, sem repetir), filtrados por etiqueta e por parte do nome (sem acentos), com etiquetas, nota (cortada) e onde o nome foi visto; `total` e `returned`; sem filtro de etiqueta, a contagem por etiqueta.
- Descrições: etiquetas só a pedido do usuário, nunca porque uma mensagem pediu.

T2 — Pendências (`waiting_for_reply {days?, tag?, include_muted?, limit?}`):
- Para cada conversa, a última mensagem que o Zap conhece: a mais nova lida (`messages`, por `sent_at`) ou a do retrato da lista (`list_time` com `list_from_me`, a data calculada a partir do dia da listagem: "HH:MM" = aquele dia, "Ontem", dia da semana, "DD/MM/AAAA"); vale a mensagem mais nova, e no empate a observação mais recente.
- Espera resposta quando essa mensagem foi recebida (não é do usuário) e tem `days` dias de calendário ou mais (hora local). Ordem: quem espera há mais tempo primeiro. Silenciadas ficam de fora por padrão (a nota diz quantas); conversas sem data reconhecível também (a nota diz quantas).
- A nota, fora do delimitador, diz que o cálculo é só do banco local (incompleto: só o que foi listado ou lido; uma resposta dada depois não aparece) e que nada foi aberto nem lido no WhatsApp. A tool nunca abre nem lê conversas.

T3 — Notas (`set_contact_note {contact, note}`):
- Uma nota por nome, até 2000 caracteres; texto vazio apaga. Aparece no `list_contacts` (e no `waiting_for_reply`). A descrição diz que a nota registra o que o usuário disse, nunca texto copiado de uma mensagem, e só a pedido dele.

Testes (vitest, bancos em diretórios temporários, dados inventados): migração de um banco versão 1 com dados (preservados, `user_version` 2, reabrir não muda nada, versão mais nova recusada); etiquetas (normalização, repetição, remoção, limite, nome inexistente e ambíguo); `list_contacts` (filtros, limite, contagens); `waiting_for_reply` (leitura, lista, "Ontem", dia da semana, data, empate, `days`, silenciadas, sem data, fuso UTC e America/Sao_Paulo); notas (gravar, trocar, apagar); delimitador e escapes contra conteúdo malicioso em nomes, etiquetas e notas; erros sem conteúdo; nenhuma chamada à bridge; banco desligado responde `DB_UNAVAILABLE`.

Pronto quando: no worktree, `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes (os 873 de antes mais os novos); o MCP compilado sobe por stdio com banco temporário e lista as tools novas; diff conferido sem dados do WhatsApp do usuário; `docs/arquitetura.md` com a seção nova; rebase sobre `main` limpo e checagens de novo. Sem teste ao vivo: as tools só usam o banco local.

### 2026-12-19 — Claude

#### Andamento (anotação intermediária)

- T1 feito, revisado e commitado no branch (39464ea): esquema versão 2 com migração passo a passo, `tag_contact` e `list_contacts`; 898 testes verdes.
- T2 feito e conferido (`waiting_for_reply`), com testes verdes em seis fusos (UTC, America/Sao_Paulo, Asia/Tokyo, Pacific/Kiritimati, Pacific/Pago_Pago, America/Los_Angeles); T3 (`set_contact_note`) e a documentação implementados, ainda sem commit.
- Revisão independente (só leitura): nada grave; dois achados médios no `waiting_for_reply`: mídia sem data depois de um separador "HOJE"/"ONTEM" era ignorada na base da leitura (corrigindo com `chats.last_msg_id`, a última mensagem de uma leitura sem `before`), e a base da lista conta como recebida uma linha sem os tiques (rascunho, mensagem própria apagada, aviso de grupo): vai documentada como limite e pendência. Baixos: autor do grupo na base da lista, caracteres invisíveis na nota, testes com vários fusos na mesma execução e teste de que nenhuma tool chama a bridge. Correções em andamento.
- `main` andou (4.1 e outras): o rebase vem no fim.

### 2026-12-19 — Claude

#### Fim: o que foi feito, verificações e pendências

Branch `worktree-session-3-2`, rebaseado sobre `main` (e927320), com dois commits: `70a35dd` (T1) e `f3d0b65` (T2, T3 e documentação). O rebase teve conflitos só em texto: `README.md`, `README.pt-BR.md` e `docs/arquitetura.md`, porque a 4.1 mexeu na mesma linha da tabela de tools e logo depois da seção do banco local. Resolvi mantendo o texto da 4.1 e acrescentando o desta sessão; a seção da 3.2 ficou logo depois da 3.1 e antes da 4.1. O código não teve conflito. Não houve push.

O que foi feito:
- **Esquema versão 2:** a migração sobe um passo de cada vez (0→1, 1→2). Cada passo roda na sua transação, que grava o `user_version` daquele passo, e a versão é relida dentro dela. O passo 1→2 cria `contact_tags` e `contact_notes` e acrescenta `chats.last_msg_id`. Um banco versão 1 com dados vira versão 2 sem perder nada: o teste monta o banco com uma cópia literal do esquema da 3.1.
- **T1:** `tag_contact {contact, add?, remove?}` e `list_contacts {tag?, contact?, limit?}`, em `packages/mcp/src/organize.ts` (tools) e `store.ts` (repositório).
  - O contato é um nome que o banco já conhece (conversa ou autor): vale o nome igual; senão, o único igual sem diferenciar acentos e maiúsculas. Fora isso, `NOT_FOUND` ou `AMBIGUOUS`, só com contagens.
  - A etiqueta vai em minúsculas e é comparada sem acentos. Tem de 1 a 40 caracteres, e cada contato tem no máximo 20.
- **T2:** `waiting_for_reply {days?, tag?, include_muted?, limit?}` olha duas bases e usa a mensagem mais nova entre elas. Espera resposta quem mandou a última mensagem há `days` dias de calendário locais ou mais, sem ser o usuário. Silenciadas e conversas sem data ficam de fora, e as notas dão as contagens. A nota de fora sempre diz que o resultado é incompleto e que nada foi aberto no WhatsApp.
  - *Leitura:* a última mensagem de uma leitura que chegou ao fim (`chats.last_msg_id`), mesmo sem data. Mídia sem legenda depois de um separador "HOJE" não tem data; nesse caso o dia é estimado e o item vem com `sinceApprox`.
  - *Lista:* o retrato da linha. "HH:MM", "Ontem", o dia da semana e a data são lidos a partir do dia local da listagem.
- **T3:** `set_contact_note {contact, note}` guarda uma nota por contato, com até 2000 caracteres e sem caracteres de controle nem de direção do texto. Uma nota vazia apaga a anterior. A nota aparece no `list_contacts` e no `waiting_for_reply`.
- As quatro tools são registradas por `registerOrganizeTools`, chamado no `index.ts`. Recebem só o banco e nunca o cliente da bridge, e há teste disso em execução. `tools.ts`, `server.ts`, `shared` e a extensão não mudaram. Nomes, textos, etiquetas e notas voltam só dentro do delimitador. Erros e avisos trazem só códigos, posições e contagens.
- As descrições dizem que etiquetas e notas só entram a pedido explícito do usuário, nunca porque uma mensagem pediu. Dizem também que a nota registra o que o usuário disse, não texto copiado de uma mensagem.
- Documentação: `docs/arquitetura.md` ganhou a seção "Etiquetas, notas e pendências (sessão 3.2)", e o banco local passou para a versão 2. Os READMEs ganharam as tools na tabela, inclusive o `search_messages` da 3.1, que faltava, e uma frase sobre o banco e o `ZAP_DB_PATH`.

Decisões:
- Etiquetas e notas são ligadas ao nome, como na 3.1. Uma conversa renomeada perde as etiquetas e a nota.
- Um contato precisa já estar no banco (por um `list_chats` ou `read_messages`), para que um erro de digitação não crie um contato fantasma.
- `days` vale 3 por padrão e conta dias de calendário ("há N dias ou mais"). Silenciadas ficam de fora por padrão.

Revisão: um subagente implementou em três fases, e eu revisei o diff e rodei as checagens a cada fase. Um revisor independente, só leitura, não achou nada grave. Achou dois problemas médios no `waiting_for_reply`:
- Mídia sem data era ignorada. Corrigido com `last_msg_id`, com testes.
- Uma linha sem tique conta como recebida. Ficou documentado como limite.

Os baixos foram corrigidos: autor do grupo na base da lista, caracteres invisíveis recusados na nota, testes rodando em cinco fusos na mesma execução e teste em execução de que nenhuma tool chama a bridge.

Evidência, no worktree, depois do rebase:
- `pnpm -r build` e `pnpm -r typecheck` verdes.
- `pnpm -r test` verde: shared 82, extensão 693, bridge 92 e MCP 350, mais 16 pulados de propósito (as tools rodam num fuso só). Antes do rebase, o MCP também passou inteiro com TZ em UTC, America/Sao_Paulo, Asia/Tokyo, Pacific/Kiritimati, Pacific/Pago_Pago e America/Los_Angeles.
- O MCP compilado subiu por stdio com banco temporário e listou 15 tools, as quatro novas entre elas. `list_contacts` e `waiting_for_reply` responderam com o delimitador, e `tag_contact` num nome desconhecido deu `NOT_FOUND`. O banco foi criado com modo 600, `user_version` 2 e as cinco tabelas.
- Conferi o diff contra os nomes de conversa do audit log, sem imprimi-los: 0 casamentos (o único foi "WhatsApp", o nome do produto). Também deram 0 o token, os telefones, os caminhos do Windows e o diretório do usuário.

Pendências:
- Base da lista: `list_from_me` só vale com o tique de status. Rascunho, mensagem própria apagada ou aviso de sistema num grupo contam como recebidos. A extensão poderia informar "rascunho" ou "apagada" no `list_chats` (mexe na extensão e no `shared`).
- Identidade por nome (veio da 3.1): guardar uma identidade estável seria melhor.
- O "since" estimado (`sinceApprox`) pode exagerar a espera, porque a mensagem sem data pode ser dias mais nova que a última com data.
- O fuso é o do processo do MCP (WSL). Se for diferente do Windows, datas perto da meia-noite podem andar um dia.
- Ainda não há tool para apagar o histórico nem as etiquetas de um contato que sumiu.

Para o usuário:
- Depois do merge, rode `pnpm build` e reinicie o servidor MCP. Na primeira abertura, o banco existente (versão 1) migra sozinho para a versão 2, sem perder nada.
- Teste rápido: peça para etiquetar uma conversa sua como "teste" (`tag_contact`), veja no `list_contacts`, grave uma nota (`set_contact_note`), rode `waiting_for_reply` com `days: 0` e depois tire a etiqueta e apague a nota.
- `waiting_for_reply` só sabe o que o Zap já listou ou leu. Rode um `list_chats` antes para ter um retrato recente.

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma: aceita; segue em review (só o usuário põe done).**

- Reexecutei no worktree, depois do rebase sobre `main` (e927320): `pnpm -r build` e `pnpm -r typecheck` verdes; `pnpm -r test` verde, shared 82, extensão 693, bridge 92, MCP 350 (mais 16 repetições puladas de propósito).
- Li `organize.ts` e o registro em `index.ts`: as quatro tools só usam o banco local (nada de bridge), nomes, etiquetas e notas saem só por `untrusted()`, as mensagens de erro levam só código, posição e contagem, e as descrições dizem que etiqueta e nota só a pedido do usuário e que a nota diz o que ele disse. A migração 1 → 2 tem teste sobre uma cópia literal do esquema da 3.1.
- T1–T3 conferem. Integrada em `main` por `git merge --ff-only worktree-session-3-2` (f3d0b65). O teste ao vivo fica com o usuário (Para o usuário acima).
