---
status: done
priority: P2
estimate: M
depends_on: [session-1.2]
assignee: claude
done_at: 2026-12-20T00:51:22-03:00
---
# Sessão 3.1 — Banco local

## Objetivo
Conversas lidas e contatos ficam num SQLite local, e a tool search_messages busca no histórico já lido.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Esquema SQLite.** Contatos, conversas, mensagens e quando foram lidas.
- [x] **T2 — Gravação.** read_messages e list_chats gravam o que leem, sem duplicar.
- [x] **T3 — Tool search_messages.** Busca por texto, contato e período.
- [x] **T4 — Testes.** Testes do repositório de dados.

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

Trabalho no worktree `.claude/worktrees/session-3-1` (branch `worktree-session-3-1`, de `main` em b5a4d6f), em paralelo com a 4.1 em outro worktree. Linha de base no worktree: build e typecheck verdes, 809 testes (shared 60, extensão 549, bridge 75, MCP 125).

Decisões de desenho:
- Motor: `node:sqlite` (`DatabaseSync`, embutido no Node 24, SQLite 3.51), carregado sob demanda (import dinâmico): nenhuma dependência nativa nova. Se não abrir, o banco fica desligado e as tools seguem como antes.
- Arquivo: `<configDir>/zap.db` (segue `ZAP_CONFIG_DIR`, padrão `~/.config/zap`), fora do repositório; `ZAP_DB_PATH` muda o caminho e `ZAP_DB_PATH=off` desliga. Diretório 700, arquivo 600 (e os `-wal`/`-shm`). O `.gitignore` já bloqueia `*.db*`.
- Mudanças em `tools.ts`, `server.ts` e `shared/src/index.ts`: nenhuma, se der (a 4.1 mexe neles). A gravação entra por um cliente da bridge que grava os resultados bem-sucedidos dos RPCs `list_chats` e `read_messages` (o `triage_unread` usa o `list_chats` e grava junto), e a tool `search_messages` é registrada por um módulo novo, chamado no `index.ts`. O `createMcpServer(client)` dos testes continua sem banco: teste nenhum toca o banco real.

T1 — Esquema SQLite (`packages/mcp/src/store.ts`):
- Tabelas `chats` (nome como a tela mostra, único; primeira e última vez vista, última na lista, última leitura; o retrato da lista: hora, prévia, sender, fromMe, contagem, marcada, muted, pinned, mention, mídia), `contacts` (autores de mensagens recebidas, nome único; primeira e última vez visto) e `messages` (id = `data-id`, chave primária; conversa, contato, fromMe, autor, hora, data, `sent_at` montado de data DD/MM/AAAA + hora, texto, mídia e citação em JSON, marcas; `first_read_at` e `last_read_at`), com índices para conversa, data e contato. Versão do esquema em `PRAGMA user_version` (migração idempotente).
- Aceite: abrir um banco novo cria o esquema; abrir de novo não muda nada; arquivo com modo 600.

T2 — Gravação:
- `read_messages` grava a conversa (título do cabeçalho, `last_read_at`), os autores como contatos e as mensagens; `list_chats` (e `triage_unread`) gravam as conversas com o retrato da lista. Tudo numa transação.
- Sem duplicar: mesma mensagem lida de novo (ou com `before`) = mesma linha, `first_read_at` mantido, `last_read_at` e campos que mudam (texto editado, marcas) atualizados; um texto cortado não substitui um inteiro; campos ausentes numa leitura não apagam os de antes. Mesma conversa vista na lista e na leitura = uma linha.
- Uma falha do banco (não abre, disco cheio, travado, resultado fora do esquema) nunca faz a tool falhar nem muda a resposta dela: é engolida e avisada no stderr uma vez por tipo (operação e código, nunca conteúdo). A gravação é síncrona, numa transação, com `busy_timeout` curto.

T3 — Tool `search_messages`:
- Filtros: `text` (todas as palavras, sem diferenciar maiúsculas nem acentos), `contact` (autor ou nome da conversa), `chat` (nome da conversa), `since`/`until` (AAAA-MM-DD, inclusivos, pela data da mensagem), `from_me`, `limit` (1–100, padrão 30). Da mais nova para a mais antiga; `total` diz quantas casaram.
- Resultado entre `<conteudo_nao_confiavel>` com o aviso (`untrusted()`), notas do Zap fora (só o que já foi lido; nada é aberto no WhatsApp). Erros sem conteúdo lido. Não chama a bridge (não conta no limite de ritmo nem entra no log de auditoria).

T4 — Testes do repositório de dados (vitest, banco em diretório temporário, dados inventados): esquema e reabertura, modo 600, gravação sem duplicar (releitura, `before`, edição, cortada, campos ausentes), lista + leitura na mesma conversa, falha do banco não quebra `list_chats`/`read_messages` (resposta igual), nada de conteúdo no stderr, busca por texto/acento, contato, conversa, período, `from_me`, limite, `%`/`_` literais, delimitador e escapes contra conteúdo malicioso.

Pronto quando: no worktree, `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes (os 809 de antes mais os novos); diff conferido sem dados do WhatsApp do usuário; `docs/arquitetura.md` com a seção do banco local; rebase sobre `main` limpo e checagens de novo. Teste ao vivo opcional, só nas condições do brief (conversa própria, banco no scratchpad, audit log sem ação nos últimos 5 min).

### 2026-12-19 — Claude

#### Fim: o que foi feito, verificações e pendências

Branch `worktree-session-3-1`, commit `07dd259` ("Sessão 3.1: banco local (SQLite) e tool search_messages"), rebaseado sobre `main` (f50999b) sem conflitos. Não houve push.

O que foi feito:
- **T1:** `packages/mcp/src/store.ts`, um repositório em `node:sqlite` com as tabelas `chats`, `contacts` e `messages`, os índices e `user_version` 1. O banco fica em `<configDir>/zap.db` com modo 600 (também o `-wal` e o `-shm`). `ZAP_DB_PATH` aceita um caminho absoluto, `~/` ou `off`.
- **T2:** `packages/mcp/src/recording.ts`. O `RecordingBridgeClient`, subclasse do `BridgeClient`, grava todo resultado bem-sucedido de `list_chats` e `read_messages` (por eles também o `triage_unread` e as leituras com `before`). Antes de gravar, confere o resultado com os schemas do `@zap/shared`. Grava numa transação, sem duplicar: a chave é o data-id e o upsert usa COALESCE e CASE.
- **T3:** `packages/mcp/src/search.ts`, a tool `search_messages`. Busca por texto (todas as palavras, sem diferenciar acentos nem maiúsculas, com `%` e `_` como letras), por contato (autor ou nome da conversa), por conversa, por `since`/`until`, por `from_me` e com `limit` de 1 a 100. Devolve `total` e as mensagens da mais nova para a mais antiga, cada texto cortado em 1000 caracteres. A resposta sai por `untrusted()`, com as notas fora do delimitador, e a tool nunca chama a bridge.
- **T4:** 49 testes novos no MCP: `store.test.ts`, `recording.test.ts` (com uma bridge de verdade e uma extensão simulada) e `search.test.ts`.
- `docs/arquitetura.md` ganhou a seção "Banco local (sessão 3.1)". As notas de pacotes e de conteúdo não confiável agora citam o `search_messages`.

Decisões:
- `tools.ts`, `server.ts` e `shared/src/index.ts` ficaram intactos, para não conflitar com a 4.1. A gravação entra pelo cliente da bridge. A tool é registrada por `registerSearchTool`, chamado no `index.ts`. Por isso o `createMcpServer(client)` dos testes nunca toca num banco.
- `zod` virou dependência direta do `@zap/mcp`, porque o schema da tool mora no MCP. O lockfile mudou só nessa linha.
- O motor é `node:sqlite`, embutido no Node 24 e carregado com import dinâmico: nenhuma dependência nativa. Ele imprime um `ExperimentalWarning` no stderr.
- A identidade da conversa é o nome mostrado na tela. Homônimas viram uma conversa só e uma conversa renomeada vira outra; isso está documentado como limite.

Revisão: um subagente implementou e outro revisou sem editar. A revisão confirmou por sonda o modo 600 com umask 0, o `SQLITE_BUSY` real (falha em cerca de 255 ms sem travar a conexão) e os tempos (gravar 200 mensagens em cerca de 6 ms, buscar entre 50 mil em 15 a 20 ms). Apontou 7 achados de severidade baixa, e eu corrigi cinco:
- Um ROLLBACK que falha não esconde mais o erro original.
- Um SQLite de outro programa não é aberto nem alterado (`DB_NOT_ZAP`; o chmod e o WAL só vêm depois da conferência do esquema).
- Um `ZAP_DB_PATH` relativo ou `:memory:` é recusado (`DB_PATH_NOT_ABSOLUTE`) e `~/` é expandido.
- Um `text` sem nenhuma palavra é recusado.
- O aviso sai uma vez por operação e código, não só por operação.

Cada correção ganhou teste. Fica como estava a corrida rara de dois MCPs criando o banco ao mesmo tempo: o segundo fica sem banco até reiniciar.

Evidência, no worktree, depois do rebase: `pnpm -r build` e `pnpm -r typecheck` verdes. `pnpm -r test` verde, com 873 testes: shared 61, extensão 563, bridge 75 e MCP 174 (eram 125 no MCP antes desta sessão; os outros pacotes vieram de `main`). O MCP compilado subiu por stdio com banco e configuração em diretórios temporários e listou as 11 tools. Conferi o diff atrás de dados do usuário comparando com os nomes do audit log, sem imprimi-los: 0 nomes de conversa (o único casamento era a palavra "WhatsApp", o nome do produto), 0 token, 0 telefones, 0 caminhos do Windows e 0 do diretório do usuário. Os arquivos temporários da conferência foram apagados.

Teste ao vivo: não foi feito. O audit log mostrava outra sessão testando ao vivo na mesma aba (ações às 04:43–04:48 e às 04:58 UTC), e abrir a conversa própria poderia atrapalhar esses testes.

Pendências:
- Conversa: a identidade é o nome. Guardar uma identidade estável (por exemplo, o telefone, quando a tela mostrar) fica para depois.
- Datas: só `DD/MM/AAAA`. Outra região deixa `sent_at` vazio.
- Migrações: hoje há uma só; a versão 2 vai precisar de migração passo a passo.
- Corrida rara na criação do banco por dois MCPs ao mesmo tempo.
- Não há tool para apagar ou expurgar o histórico; vale pensar nisso na 3.2 ou na 3.3.

Para o usuário:
- Reinicie o servidor MCP depois do merge e do `pnpm build`: o banco é criado em `~/.config/zap/zap.db` na primeira leitura. Para não gravar nada, use `ZAP_DB_PATH=off`.
- Faça o teste ao vivo: ler a conversa própria com `read_messages`, buscar com `search_messages` e conferir o arquivo (`stat -c %a ~/.config/zap/zap.db` deve dar 600).
- O banco guarda mensagens e nomes das suas conversas. É um arquivo pessoal: nunca vai para o repositório (`*.db*` está no `.gitignore`).

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma: aceita; segue em review (só o usuário põe done).**

- Li o diff inteiro do código (`store.ts`, `recording.ts`, `search.ts`, `index.ts`, `package.json`): a gravação entra por subclasse do `BridgeClient` e engole qualquer falha do banco sem mudar a resposta; a busca devolve tudo por `untrusted()`, com as notas fora do delimitador e erros sem conteúdo; `tools.ts`, `server.ts` e `shared/src/index.ts` não mudaram.
- Reexecutei no worktree, depois do rebase sobre `main` (f50999b): `pnpm -r build` e `pnpm -r typecheck` verdes; `pnpm -r test` verde, shared 61, extensão 563, bridge 75, MCP 174. Há teste do modo 600 do banco (e do `-wal`/`-shm`) e do diretório 700.
- T1–T4 conferem com o código e os testes. O Pronto quando do arquivo segue vazio: os critérios estão no registro de início.
- Integrada em `main` por `git merge --ff-only worktree-session-3-1` (07dd259). O teste ao vivo fica com o usuário (Para o usuário acima).
