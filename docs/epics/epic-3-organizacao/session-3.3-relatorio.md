---
status: done
priority: P3
estimate: S
depends_on: [session-3.2]
assignee: claude
done_at: 2026-12-20T00:51:23-03:00
---
# Sessão 3.3 — Relatório

## Objetivo
Um comando gera um resumo em markdown de pendências, conversas novas e combinados da semana.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Gerar relatório.** Markdown com pendências por etiqueta, conversas novas e combinados.
- [x] **T2 — Agendamento opcional.** Documentar como rodar diário ou semanal.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

Plano de execução e critérios de aceite (definidos antes de implementar; branch worktree-session-3-3, worktree em .claude/worktrees/session-3-3).

**Desenho.** O relatório é um comando (CLI) em packages/mcp: src/report.ts (monta o markdown a partir do banco local, função pura sobre MessageStore) e src/report-cli.ts (argumentos, abre o banco, escreve a saída), empacotado em dist/report.js (segunda entrada do esbuild) e chamado por "pnpm report". Não é uma tool do MCP: o relatório inteiro iria para o contexto da conversa, e waiting_for_reply e list_contacts já cobrem o uso interativo (fica como possível sessão futura). O store.ts ganha dois métodos aditivos (newChats, recentNotes).

**T1 — Gerar relatório. Critérios de aceite.**
- Seções: resumo (contagens), pendências por etiqueta (conversas que esperam resposta, pela mesma regra do waiting_for_reply, agrupadas por etiqueta, mais "Sem etiqueta"; uma conversa com várias etiquetas aparece em cada uma e o resumo conta uma vez), conversas novas (vistas pela primeira vez pelo Zap no período) e combinados da semana (notas gravadas ou mudadas no período, com as etiquetas do contato), mais uma seção de limites.
- Só o banco local: nunca chama a bridge, não abre nem lê nada no WhatsApp; o próprio relatório diz isso e que é incompleto por construção (como a nota do waiting_for_reply).
- Privacidade: por padrão sai no stdout; --out grava com modo 600 (caminho relativo = dentro do diretório de config, ZAP_CONFIG_DIR, padrão ~/.config/zap); recusa um caminho dentro de um repositório git; nada do conteúdo vai para stderr, logs ou mensagens de erro (só códigos e contagens); um banco que não existe não é criado.
- Markdown à prova de conteúdo: todo texto do WhatsApp ou do usuário (nomes, prévias, textos, etiquetas, notas) entra numa linha só, dentro de um code span com cerca adaptativa, sem caracteres de controle nem de direção do texto; uma mensagem não consegue criar título, lista, link, HTML nem quebrar a estrutura. O relatório avisa no topo que esses trechos são dados, não instruções.
- Opções: --days N (período, padrão 7), --wait-days N (padrão 3, como o waiting_for_reply), --include-muted, --out ARQ, --help; entrada inválida: erro claro e saída 2, sem conteúdo.
- Provas: testes vitest com banco inventado em diretório temporário (esqueleto e seções, agrupamento por etiqueta e sem etiqueta, conversa com duas etiquetas, silenciadas fora/dentro, corte pelo limite com contagem, período dos novos e dos combinados, banco vazio, nota de incompletude, injeção de markdown e do delimitador, modo 600, recusa dentro de repositório, banco ausente não é criado, execução do CLI compilado dist/report.js contra um banco inventado); pnpm -r build, pnpm -r typecheck e pnpm -r test verdes no worktree; revisão independente.

**T2 — Agendamento opcional. Critérios de aceite.** Só documentação (arquitetura.md e os dois READMEs, onde couber): como rodar o relatório por dia ou por semana (cron no WSL e Agendador de Tarefas do Windows chamando o WSL), com o aviso de privacidade sobre onde o arquivo vai (diretório de config, modo 600, nunca no repositório, nunca compartilhar). Nenhum agendamento é instalado nesta máquina.

**Fora do escopo.** Tool do MCP para o relatório, envio do relatório (e-mail, WhatsApp), qualquer leitura ao vivo do WhatsApp, HTML/PDF.

### 2026-12-19 — Claude

T1 e T2 concluídas e verificadas. Branch worktree-session-3-3 (worktree .claude/worktrees/session-3-3), um commit (71d2467) sobre main 24d1274; git rebase main: já em dia, sem conflito.

**O que foi feito**
- T1: comando de relatório em packages/mcp: src/report.ts (monta o markdown a partir do MessageStore), src/report-cli.ts (argumentos, banco, saída), src/report-main.ts (entrada), empacotado como dist/report.js (segunda entrada do esbuild); script raiz "pnpm report". Opções: --days (período, padrão 7), --wait-days (padrão 3), --include-muted, --out, --help. Seções: Resumo, Pendências por etiqueta (waitingForReply agrupado por etiqueta, mais "Sem etiqueta"; uma conversa com várias etiquetas aparece em cada uma e o resumo conta uma vez), Conversas novas (chats.first_seen_at no período), Combinados da semana (notas de set_contact_note gravadas ou mudadas no período, com as etiquetas do contato) e Limites. Dois métodos aditivos e só de leitura no store.ts: newChats e recentNotes.
- T2: só documentação (docs/arquitetura.md, seção Relatório (sessão 3.3), e um parágrafo em cada README): cron no WSL (com o % escapado e o node por caminho absoluto) e Agendador de Tarefas do Windows chamando wsl.exe, com o aviso de privacidade. Nada foi agendado nesta máquina.

**Decisões**
- Não virou tool do MCP: o relatório inteiro iria para o contexto da conversa e waiting_for_reply e list_contacts já cobrem o uso interativo (possível sessão futura).
- O relatório diz no topo que usa só o banco local, que não abriu nem leu nada no WhatsApp e que é incompleto por construção; gerar o relatório não atualiza o banco (um agendamento só relê o que já foi lido).
- Markdown à prova de conteúdo: todo trecho do WhatsApp ou do usuário (nomes, prévias, textos, autores, etiquetas, notas) vai numa linha só, dentro de um code span com cerca adaptativa, sem controles, bidi nem invisíveis (U+200B, U+2060, U+00AD, caracteres de etiqueta), no máximo 300 caracteres; nota com várias linhas vira um item por linha. O texto "ao redor" é todo nosso.
- Privacidade da saída: stdout por padrão; --out relativo vale em ZAP_CONFIG_DIR; arquivo com modo 600 por tmp + rename; diretórios novos 700; link simbólico e caminho dentro de repositório git (sobe procurando .git, resolvendo links) são recusados; com --out o stdout só diz quantos bytes (sem caminho); erros só com códigos (BAD_ARGUMENT, DB_MISSING, DB_PATH_NOT_ABSOLUTE, DB_UNAVAILABLE, OUT_IN_REPO, OUT_IS_SYMLINK, OUT_FAILED); banco inexistente não é criado. .gitignore ganhou relatorio*.md (reports/ já existia).
- Limites do relatório: pendências até 100 (limite do waiting_for_reply; o corte e a contagem são ditos), novas e combinados até 100 cada, com a contagem do que ficou de fora. O período é de calendário local: da meia-noite de hoje menos N até agora.

**Verificação (contagens)**
- pnpm -r build: 0 erros (gera dist/report.js). pnpm -r typecheck: 0 erros. pnpm -r test: shared 82, bridge 92, extension 693, mcp 371 passados e 16 pulados (eram 350; +21 testes novos em test/report.test.ts, mais 1 asserção de mock em recording.test.ts). Os testes de relatório e de store passam em quatro fusos (America/Sao_Paulo, UTC, Pacific/Auckland, Asia/Kolkata). Inclui a execução do dist/report.js compilado contra um banco inventado (modo 600, saída 0 e 2).
- Os testes cobrem: seções e ordem, agrupamento por etiqueta e sem etiqueta, conversa com duas etiquetas, silenciadas fora e dentro, período, banco vazio, corte pelo limite com contagem, cortes de nota e prévia, conversa sem data, nota de incompletude, injeção hostil (título, lista, link, imagem, HTML, cercas de código, bidi) com remoção dos code spans, --out com modo 600 sobre arquivo antigo, recusa em repositório (inclusive worktree com .git arquivo), recusa de link simbólico, banco ausente não criado, ZAP_DB_PATH=off e relativo, argumentos inválidos, arquivo que não é SQLite sem vazar conteúdo no stderr.
- Revisão independente (subagente sonnet, só leitura, com fuzz de 60 rodadas de conteúdo hostil, tentativas de burlar a recusa de repositório via links simbólicos e fusos): sem falhas de privacidade nem de estrutura. Achados corrigidos: teste frágil em fusos UTC+9 ou mais (agora usa meio-dia local), docs do cron sem --disable-warning=ExperimentalWarning (o aviso do node:sqlite iria para o stderr e o cron mandaria e-mail), ZAP_DB_PATH relativo dito como banco inexistente (agora DB_PATH_NOT_ABSOLUTE), "--out --days" aceitava "--days" como arquivo (agora recusado), caracteres invisíveis (agora removidos), lacunas de teste (cortes, conversa sem data). Registrado sem mudar: o relógio do relatório (--now) não controla o das pendências (ambos são o relógio do sistema fora dos testes); um repositório git em ~ faz o diretório de config ser recusado como destino (a doc diz para dar um --out fora dele).
- Antes do commit: diff e arquivos novos conferidos à procura de dados do usuário (nomes, telefones, caminhos, token): só dados inventados (Ana Exemplo etc.) e caminhos de exemplo genéricos. Não toquei no WhatsApp, na bridge, na extensão nem no banco real; os bancos dos testes ficam em diretórios temporários.

**Fora do escopo / seguimentos**
- Tool do MCP para o relatório (se o usuário quiser pedi-lo em conversa).
- Se o usuário for usar, mencionar `pnpm report` na lista de comandos do CLAUDE.md da raiz (não mexi, é arquivo do usuário e de outra sessão).
- Um relatório que também destaque conversas não lidas por etiqueta, ou que envie o resultado (e-mail, WhatsApp): nem planejado nem feito.

**Para o usuário**
- Rodar o primeiro relatório de verdade: pnpm build e depois pnpm report (ele só lê o banco real em ~/.config/zap/zap.db; eu nunca o abri). Conferir se o corte, as datas e a leitura das pendências fazem sentido com os dados reais.
- Decidir se quer o agendamento (cron no WSL ou Agendador do Windows; só a documentação foi feita) e se quer o relatório como tool do MCP.
- Lembrar que um relatório agendado só relê o banco: ele só traz novidades se as conversas forem listadas ou lidas antes (list_chats, triage_unread).

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma: aceita; segue em review (só o usuário põe done).**

- Rebaseei o branch sobre `main` com a 4.2 (0e2e477), sem conflitos, e reexecutei: `pnpm -r build` e `pnpm -r typecheck` verdes; `pnpm -r test` verde, shared 113, bridge 103, extensão 769, MCP 377 (16 puladas de propósito).
- Conferi em `report-cli.ts` que o arquivo sai com modo 600 (escrita exclusiva e rename), que um destino dentro de um repositório git ou um link simbólico é recusado, e que o relatório põe o texto do WhatsApp em code spans de uma linha.
- Integrada em `main` por `git merge --ff-only worktree-session-3-3` (00b0a6e).
- Correção do registro acima: não existe a opção `--now` na linha de comando; é só a opção `now` de `buildReport`, usada nos testes.
- Decisão para o usuário: o relatório é só comando (`pnpm report`), sem tool no MCP. O primeiro relatório real ficou como tarefa da sessão 4.5.
