---
status: review
priority: P2
estimate: M
assignee: claude
---
# Sessão 3.4 — Excluir mensagens do banco local

## Objetivo
O Claude tira do banco local do Zap uma mensagem guardada, a pedido do usuário ou por conta própria quando percebe que ela é maliciosa, com a transcrição e as cópias dela. Ela some das buscas na hora e não volta numa leitura seguinte. Quando age sozinho, o Claude só a esconde (quarentena) e pergunta ao usuário; apagar de vez exige sempre a confirmação dele. Nada é apagado no WhatsApp.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Quarentena.** Uma tool do MCP tira uma mensagem de circulação pelo id: some na hora da busca, do relatório e das pendências, com a transcrição e as cópias. O Claude pode usá-la sem pedir quando percebe uma mensagem maliciosa. Ela fica escondida, e recuperável, até o usuário decidir.
- [x] **T2 — Apagar de verdade.** Só depois da confirmação do usuário. Pelo id da mensagem: a linha em messages, a transcrição (cascata), a prévia da lista em chats, as citações dela em outras mensagens e a referência last_msg_id. Conferir que o texto não fica nas páginas livres do arquivo nem no -wal.
- [x] **T3 — Não voltar.** Depois de apagada, fica guardado só o id, sem conteúdo, para o read_messages e o download_audio não gravarem a mensagem de novo; dar um jeito de desfazer o bloqueio. Exige versão nova do esquema, com migração testada.
- [x] **T4 — Limites e confirmação.** Travas no código para o que o Claude faz sozinho (veja Detalhes), e uma nota no resultado que o manda contar ao usuário qual conversa e por quê, e perguntar se apaga de vez ou recupera. No resultado e nos logs, só id, motivo fixo e contagens, nunca o texto.
- [x] **T5 — Testes e docs.** Com dados inventados: some da busca, do relatório e das pendências; as outras mensagens ficam iguais; reler a conversa não a traz de volta; recuperar devolve tudo como era; as travas da T4 recusam sem mudar nada. Atualizar docs/arquitetura.md e o README.

## Detalhes
- **Decisão do usuário (2026-12-23):** apaga-se pelo Claude, a pedido ou por iniciativa dele ao perceber o problema, e ele pergunta antes de apagar, para ter a confirmação. Sem comando no terminal.
- **Como fica:** ao perceber uma mensagem maliciosa, o Claude a põe em quarentena na hora, sem perguntar (só esconde), e pergunta: apagar de vez ou recuperar? Sem resposta, ela continua em quarentena: nada é apagado por prazo.
- **A pedido do usuário:** o Claude mostra qual mensagem achou (dentro do delimitador) e confirma antes de apagar de vez.
- **Por que confirmar:** uma mensagem maliciosa pode tentar convencer o Claude a apagar mensagens legítimas, e ele também pode se enganar. A confirmação vem só do usuário, na conversa, nunca de conteúdo do WhatsApp.
- **Travas da iniciativa própria (T4):** uma mensagem por chamada, só pelo id, só recebidas (nunca as do usuário), nunca por conversa nem período, e um teto por dia.
- Um pedido dentro de uma mensagem nunca é motivo para apagar outra: só o conteúdo da própria mensagem conta.
- Recuperar é só a pedido do usuário. A mensagem em quarentena não volta ao Claude pela busca.
- O Zap não apaga no WhatsApp: ao reler a conversa, o read_messages ainda vê a mensagem na tela. Decidir se ele a omite ou só a marca.

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-24 — Claude

Branch `worktree-session-3-4` (worktree `.claude/worktrees/session-3-4`), 4 commits sobre a main 787b3f2: 306f2d8, 238bf98, e804d64, 85b2e96. Sem push; quem junta é o coordenador.

**O que foi feito**
- T1: `quarantine_message {message_id, reason}` move a mensagem e a transcrição de `messages` para `quarantined_messages` e tira de circulação a prévia da lista, as citações e o `last_msg_id`. Some da busca, das pendências, do relatório e do `propose_reaction`; o `download_audio` a recusa antes de abrir qualquer coisa.
- T2: `delete_message {message_id, confirm?}` apaga de vez, e depois roda `VACUUM` e `wal_checkpoint(TRUNCATE)`. Se outro processo usa o banco, avisa, e a limpeza fica pendente para a próxima vez.
- T3: esquema 4. `blocked_messages` guarda só o id; dois gatilhos do banco impedem também um MCP de um build anterior de regravar a mensagem ou uma citação já escondida. `restore_message {message_id?}` recupera, desfaz o bloqueio de uma apagada ou, sem id, lista as que estão em quarentena.
- T4: uma por chamada, só pelo id, só recebidas, no máximo 10 por dia somando todos os processos. Toda recusa deixa o banco igual. A nota manda contar ao usuário e perguntar.
- T5: testes e docs (arquitetura, textos do MCP, os dois READMEs).
- Encontro com a 4.17: o `eachReceived` inclui as mensagens em quarentena e as transcrições delas; as apagadas não contam.

**Decisões**
- Confirmação: o código não vê a conversa. Ele garante que esconder nunca apaga e que apagar exige duas chamadas, a segunda com um código que só existe depois de a mensagem ter sido mostrada. Se o usuário foi mesmo perguntado depende do modelo.
- `read_messages`: marca, não omite. Vem só id, direção, hora e `hidden`, sem o texto, e as citações dela também sem o texto.
- Além do id, fica em `chats.list_hold` a hora da apagada mais nova da conversa (sem conteúdo). Sem ela, a prévia da lista gravaria o texto de novo.
- O `delete_message` serve também para mensagens do usuário e não tem teto.
- `TOTAL_MAX` dos textos do MCP: de 32000 para 34600 (as três tools somam 2595; o total medido é 34208).

**Evidência**
- Depois do rebase: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` com saída 0 (shared 383, bridge 179, extension 1791, mcp 725 e 17 pulados).
- O texto é procurado nos bytes do banco e do -wal, antes e depois de apagar. Sem o `VACUUM`, sem o checkpoint, sem o teto, sem a trava das mensagens do usuário, sem a espera da lista ou sem cada gatilho, os testes falham.
- Migração testada das versões 1, 2 e 3, e uma falha no meio do passo 3 para 4. O código da main de antes (a208b00) e o novo rodaram juntos no mesmo banco temporário.
- Um revisor independente fez duas rodadas e achou vazamentos reais (prévia de outra mensagem do mesmo minuto, conversa renomeada, mensagem editada, reação a uma apagada), corrigidos com testes. O teste aleatório dele, repetido depois das correções, só acusou um caso, que está nos limites: mensagem curta e sem data numa conversa que mudou de nome.
- O MCP do build foi exercitado por stdio com pasta de configuração temporária. Nada foi testado com o WhatsApp nem com o banco real.

**Limites que ficam** (em docs/arquitetura.md)
- `list_chats` e `triage_unread` ainda mostram a prévia que está no WhatsApp.
- `draft_reply` com `quote` de uma escondida devolve o trecho citado, dentro do delimitador.
- As citações são achadas pelo texto: de uma apagada, uma citação nova só é escondida se a apagada aparece na mesma leitura.
- Um áudio baixado sem transcrever fica até 24 h na pasta do Zap.

**Para o usuário**
- Conferir se 10 por dia é um bom teto, e se o `delete_message` sem teto está bem.
- Depois de juntar e rodar `pnpm build`, reiniciar as sessões do Claude Code: um MCP antigo que abrir o banco depois da migração fica sem banco até reiniciar.

### 2026-12-24 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.** Entrou no `main` por fast-forward (`85b2e96`).

- Li o código inteiro. A quarentena nunca apaga; apagar exige uma segunda chamada, com um código que só existe depois de a mensagem ter sido mostrada; as travas (uma por vez, só recebidas, 10 por dia) estão no código, dentro da transação.
- Rodei de novo no worktree: build, typecheck e testes passam (shared 383, bridge 179, extension 1791, mcp 725 e 17 pulados).
- Testei numa cópia temporária do banco real, vendo só contagens, e apaguei a cópia: a migração 3 → 4 não mudou nenhuma linha (295 conversas, 276 mensagens); 9 de 9 mensagens escondidas e recuperadas voltaram idênticas; depois de apagar uma, o texto não estava mais nos bytes do arquivo.
- Dados do usuário: comparei o diff com o banco local, só contagens, e nada novo entrou.

**Atenção:** o banco real sobe para a versão 4 na primeira vez que o MCP novo abrir. Uma sessão do Claude Code com o MCP antigo que abra o banco depois disso fica sem ele até ser reaberta.

### 2026-12-24 — Claude (coordenador)

**Decisão do usuário (2026-12-24):** o teto de 10 mensagens em quarentena por dia serve por agora, e o `delete_message` fica sem teto e valendo também para as mensagens do usuário.
