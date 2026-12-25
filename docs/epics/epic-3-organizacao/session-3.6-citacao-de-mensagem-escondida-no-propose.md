---
status: review
priority: P3
estimate: S
depends_on: [session-3.5]
assignee: claude
---
# Sessão 3.6 — Citação de mensagem escondida no propose_draft

## Objetivo
Uma proposta de rascunho que cita uma mensagem em quarentena ou apagada do Zap é recusada antes de entrar na fila do painel, como o draft_reply já faz.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Recusar na proposta.** O propose_draft com quote de uma mensagem escondida devolve MESSAGE_NOT_FOUND com o MESSAGE_HIDDEN, sem pôr nada na fila, com o isHidden que o draft_reply usa (packages/mcp/src/tools.ts). Hoje a resposta não traz o texto, mas o aceite no painel cita a mensagem.
- [x] **T2 — Rascunho que já estava na fila.** Decidir o que fazer quando a mensagem é escondida depois da proposta: o painel e a bridge não veem o banco local.
- [x] **T3 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md e docs/textos-do-mcp.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude

**O que foi feito** (na árvore de trabalho, sem commit: quem revisa e junta é o coordenador)

- T1: `propose_draft` com `quote` de uma mensagem em quarentena ou apagada é recusado com `MESSAGE_NOT_FOUND` e o `MESSAGE_HIDDEN`, sem RPC e sem procurar a origem dos dados. É o mesmo `isHidden` do `draft_reply`; o `index.ts` já o passava, e faltava o `server.ts` entregá-lo.
- T2: esconder uma mensagem não mexe na fila do painel. O resultado do `quarantine_message`, e o do `delete_message` que apaga uma que não estava em quarentena, traz uma nota (`STILL_QUEUED_NOTE`) que manda o Claude pedir ao usuário para tirar da fila o rascunho ou a reação que ele tinha proposto.
- T3: 4 testes novos e 2 ampliados em `quarantine.test.ts`, uma resposta a mais em `sizes.ts`; `docs/arquitetura.md`, `docs/textos-do-mcp.md` e os dois READMEs.

**Decisões**

- O "Pronto quando" estava vazio: valeu o que o coordenador deu na tarefa. A 3.4 e a 3.5 estão em review, aceitas por ele.
- A conferência vem depois da validação dos parâmetros: `quote` com `new_chat` ou `new_number` continua dando o `BAD_REQUEST` de sempre.
- Por que avisar, e não só documentar: o cartão de um rascunho só diz "Responde a uma mensagem", então o usuário não tem como ver que é a escondida. O cartão de uma reação mostra a mensagem.
- Por que não tirar da fila: o MCP não ganha poder sobre o que o usuário está vendo no painel, e as tools da quarentena continuam sem falar com a bridge.
- A nota vai sempre, porque estas tools não sabem o que há na fila, e guardar na memória os ids propostos falharia com outra sessão ou depois de reiniciar o MCP. Ao apagar uma que já estava em quarentena, ela não se repete.
- Máximo aumentado de propósito no `sizes.test.ts`: a resposta do `quarantine_message`, de [450, 310] para [600, 460] (mede 562 e 423). Nova medida: `delete_message (confirmado, sem quarentena)`, [470, 350] (mede 430 e 309). Nenhuma descrição mudou: o `propose_draft` segue em 6342, e o total em 33331.

**Evidência**

- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` com saída 0: shared 383, bridge 179, extension 1796, mcp 759 e 17 pulados.
- Três dos testes novos passam pela tool registrada; um deles carrega o `index.ts` inteiro, com banco e configuração temporários e a bridge simulada.
- Sete mudanças de propósito no código, uma por vez: sem a recusa, recusa depois da origem, sem o fio no `server.ts`, sem o fio no `index.ts`, quarentena sem a nota, apagar sem a nota, nota repetida. Em todas, testes de `quarantine.test.ts` falham. O código voltou igual.
- Nada foi testado com o WhatsApp, com o painel nem com o banco real.

**Limites que ficam** (em docs/arquitetura.md)

- Um rascunho que já estava na fila ainda cita a mensagem escondida se o usuário o aceitar ou enviar. O aviso depende do Claude; se a proposta foi de outra sessão, ele pode não saber dela.
- Sem banco, ou com uma falha dele, a citação passa, como no `draft_reply`.

**Fora do escopo, visto no caminho**

- O foco atual em `docs/CLAUDE.md` ainda põe a 3.6 no backlog.

### 2026-12-25 — Claude

**Correção da evidência acima:** os quatro testes novos passam pela tool registrada, não três; um deles carrega o `index.ts` inteiro.

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.**

- Li o diff inteiro. A recusa vem depois da validação dos parâmetros e antes de qualquer RPC ou procura da origem. Concordo com a T2: o MCP não ganha poder sobre a fila que o usuário está vendo, e a nota é o menor aviso honesto.
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 179, extension 1796, mcp 759 e 17 pulados). Sem o fio no `index.ts`, o teste que carrega o MCP inteiro falha; o código voltou igual.
- O máximo da resposta do `quarantine_message` no `sizes.test.ts` subiu de propósito, por causa da nota nova.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Limite aceito:** um rascunho que já estava no painel ainda cita a mensagem escondida se o usuário o aprovar.
