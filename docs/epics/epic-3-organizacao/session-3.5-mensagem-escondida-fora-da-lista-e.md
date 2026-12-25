---
status: review
priority: P3
estimate: S
depends_on: [session-3.4]
assignee: claude
---
# Sessão 3.5 — Mensagem escondida fora da lista e da citação

## Objetivo
Uma mensagem em quarentena ou apagada do Zap não volta ao Claude pela prévia do list_chats e do triage_unread nem pelo trecho citado que o draft_reply devolve.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Prévia da lista.** Trocar a prévia de uma mensagem escondida por uma marca no resultado do list_chats e do triage_unread, como o read_messages já faz. O banco já reconhece essas linhas (hidesListRow, em packages/mcp/src/hidden.ts).
- [x] **T2 — Citação no draft_reply.** Com quote de uma mensagem escondida, recusar ou devolver quoting sem o texto, como o propose_reaction e o download_audio.
- [x] **T3 — Testes e docs.** Com dados inventados; atualizar os limites conhecidos em docs/arquitetura.md e a descrição do quarantine_message, que hoje diz que a prévia do list_chats não muda.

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

- T1: no `list_chats` e no `triage_unread`, uma linha que mostra uma mensagem escondida, ou uma reação a ela, vem com `preview` vazio e `hidden: true`, e uma nota com a contagem. Quando a linha é a da própria mensagem, saem também `sender` e `media`. As outras linhas saem como vieram. Quem troca é o `RecordingBridgeClient` (`maskChatList`, em `store.ts` e `hidden.ts`).
- T2: `draft_reply` com `quote` de uma escondida é recusado antes de abrir a conversa (`MESSAGE_NOT_FOUND`, com o `MESSAGE_HIDDEN` do `download_audio`).
- T3: 15 testes novos em `quarantine.test.ts`; `docs/arquitetura.md`, `docs/textos-do-mcp.md`, os dois READMEs e a descrição do `quarantine_message`.

**Decisões**

- O "Pronto quando" estava vazio: valeu o que o coordenador deu na tarefa.
- O veredito da linha (`judgeListRow`) é um só para gravar e para mostrar, e só consulta. A cópia para o recuperar continua só na gravação, então pedir a marca não muda o que o `restore_message` devolve.
- A troca é separada da gravação: se gravar falha (banco ocupado), a prévia sai mesmo assim. Vale para todas as linhas, também a segunda homônima, que não é gravada.
- Uma marca só, sem `quarantined` ou `erased`: de uma apagada só há a hora, e o veredito às vezes é uma dúvida. A nota diz que a prévia "é, ou pode ser," a de uma escondida.
- Triagem: `fromMe` fica, para a conversa ir à parte certa; os palpites são feitos sem o texto (`incerto`). A chave do cursor usa a hora no lugar da prévia, porque um resumo do texto ainda deixaria conferir um palpite.
- `draft_reply`: recusar, e não devolver `quoting` sem o texto. A citação poria a mensagem na caixa do usuário, e recuperá-la é decisão dele.
- Sem banco, ou com uma falha dele, tudo sai como antes, como no `read_messages`.
- Nenhum máximo do `sizes.test.ts` mudou. O `quarantine_message` foi de 1076 para 1075 caracteres; o total medido é 33268.

**Evidência**

- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` com saída 0: shared 383, bridge 179, extension 1791, mcp 740 e 17 pulados.
- Dez mudanças de propósito no código (sem a troca, sem a recusa, a troca gravando cópia, só a primeira homônima, a chave só com o dia e outras), uma por vez: em todas, testes de `quarantine.test.ts` falham.
- O MCP e a bridge do build, por stdio, com pasta de configuração temporária, outra porta e uma extensão simulada: o texto aparece na lista e no `draft_reply` antes da quarentena, some da lista, da triagem e da citação depois dela, e volta com o `restore_message`. Ele não está no log de auditoria.
- `lint_docs` sem erros nem avisos. Nada foi testado com o WhatsApp nem com o banco real.

**Limites que ficam** (os da lista, em docs/arquitetura.md)

- Numa conversa com uma apagada, a prévia de qualquer reação e a de uma linha que não é mais nova que ela não aparecem, mesmo sendo de outra mensagem. Desbloquear a apagada não muda isso enquanto houver outra escondida no banco.
- Duas homônimas escondidas com a mesma hora na lista podem contar como uma só nas páginas da triagem, ou quando a lista é lida em mais de uma passagem.
- Na virada do dia, uma linha escondida já mostrada pode voltar uma vez nas páginas da triagem.

**Fora do escopo, visto no caminho**

- O `propose_draft` aceita `quote` de uma mensagem escondida. O resultado dele não traz o texto, mas o aceite no painel a citaria.
- O foco atual em `docs/CLAUDE.md` ainda põe a 3.5 no backlog.

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.** A 3.4, de que ela depende, também foi revista nesta rodada (código lido, verificações repetidas) e aceita.

- Li o diff inteiro. O veredito da linha é um só para gravar e para mostrar, e mostrar não grava nada; o texto não aparece em nota, erro nem na chave do cursor; a recusa do `draft_reply` vem antes de abrir a conversa.
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 179, extension 1791, mcp 740 e 17 pulados).
- Duas mudanças minhas no código, uma por vez: sem a troca na lista, 9 testes falham; sem a recusa do `draft_reply`, 3 falham. O código voltou igual.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Em aberto:** o `propose_draft` com `quote` de uma escondida foi para o backlog, na sessão 3.6. Nada foi conferido com o WhatsApp real.
