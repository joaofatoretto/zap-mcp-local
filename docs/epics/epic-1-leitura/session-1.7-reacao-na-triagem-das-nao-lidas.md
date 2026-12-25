---
status: review
priority: P3
estimate: S
depends_on: [session-4.18]
assignee: claude
---
# Sessão 1.7 — Reação na triagem das não lidas

## Objetivo
Uma conversa cuja última linha é uma reação não conta como pergunta sem resposta na triagem, nem é avaliada pelo texto da mensagem que recebeu a reação.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Reconhecer a reação nos palpites.** Desde a 4.18 a prévia de uma reação vem como na tela (Reagiu com 👍 a: "..."), mas o replyNeed e o noiseReasons (packages/mcp/src/triagehints.ts) não a reconhecem: a reação a uma pergunta do usuário sai como precisa, por pergunta.
- [x] **T2 — Decidir a classe.** Escolher a parte e o motivo que a triagem mostra para uma reação (por exemplo, provavelmente_nao), nas conversas e nos grupos.
- [x] **T3 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude

Feita direto na `main`, sobre a `f588928`, sem commit (o coordenador revisa e faz o commit). A 4.18, em review, conta como pronta: o coordenador a aceitou. O "Pronto quando" estava vazio; valeu o que o coordenador escreveu no pedido.

**O que foi feito**
- **T1 (`packages/mcp/src/reactionpreview.ts`, novo; `triagehints.ts`):** o `isReactionPreview` reconhece a linha de reação, em conversas e grupos. Nela, o `replyNeed` e o `noiseReasons` não leem a prévia (nem pergunta, pedido, fecho, promoção, aviso, evento, link ou contato de vendas). Silenciada, nome de empresa e a conta do WhatsApp continuam valendo.
- **T2 (`triagehints.ts`):** reação é sempre `incerto`, com o motivo novo `reacao` quando há exatamente 1 não lida; com mais de uma, `varias_nao_lidas`; sem contagem, `sem_contagem`.
- **T3:** 7 testes com dados inventados (`triagehints.test.ts`, `triage.test.ts`) e o item `triage_unread` do `docs/arquitetura.md`.

**Decisões**
- **`incerto`, e não `provavelmente_nao`, com 1 não lida:** não está confirmado se o WhatsApp conta a reação nas não lidas (nada no projeto diz, e uma busca na web não respondeu). Se não conta, a não lida é uma mensagem anterior que a prévia não mostra, talvez uma pergunta. Errar para `incerto` custa o Claude pedir para ler; errar para `provavelmente_nao` custa uma pergunta sem resposta.
- **Motivo novo, `reacao`:** diz por que a prévia não serve. A descrição da tool não lista os valores de `replyWhy`, e nenhum texto enviado ao agente mudou; por isso `server.ts`, `docs/textos-do-mcp.md` e os máximos do `sizes.test.ts` ficaram como estavam.
- **Duas formas num arquivo só:** a folgada (`REACTION_CORE`) passou a montar o `NOT_A_MESSAGE_RE` (`store.ts`) e o `REACTION_RE` (`hidden.ts`), com o mesmo `source` e as mesmas `flags` de antes (conferido). A da triagem é estrita (quem reagiu, verbo, emoji, `a:` e aspa, desde o começo da prévia), porque ali a dúvida tem de valer como mensagem. Numa linha com `sender`, o nome antes do verbo tem de ser o dele.

**Conferido**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` saem com 0: shared 383, bridge 179, extension 1796, mcp 755 (17 pulados), com `quarantine.test.ts` (sem mudança) e `sizes.test.ts`.
- Numa cópia no scratchpad, com o `src` de antes, falham 5 dos testes novos (os outros 2 são as guardas: passam antes e depois). Sem a conferência do remetente, ou com a forma folgada na triagem, o teste da mensagem que fala de reagir falha.
- Sem revisão independente por subagente. Nada foi lido no WhatsApp real nem no banco local.

**Limites**
- Depende da extensão da 4.18 instalada: a anterior entrega na prévia só a mensagem que recebeu a reação, e a triagem continua a julgando. Não conferi qual está instalada.
- A reação do próprio usuário ("Você reagiu") e o inglês são por hipótese. Uma forma diferente da prevista é julgada como mensagem, como antes.
- Uma mensagem escrita exatamente na forma de uma reação (numa conversa sem `sender`) é tomada por uma.

**Visto no caminho, fora do escopo**
- O `waiting_for_reply` usa a linha da lista por hora e direção: uma linha de reação de outra pessoa não tem tique e, sendo mais nova que a última leitura, conta como mensagem recebida esperando resposta. Deduzido do código (`waitingForReply`, `store.ts`), não reproduzido.

**Para o usuário**
- Reconectar o MCP do Zap (`/mcp`); se o `deploy:win` da 4.18 ainda não foi feito, rodar também.

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.**

- Li o código inteiro. A forma da triagem é estrita, e na dúvida vale como mensagem; `incerto` é a resposta mais segura enquanto não se sabe se a reação entra na contagem de não lidas.
- Conferi que as duas expressões que já existiam (aviso de golpe e quarentena) ficaram iguais, no texto e nas flags.
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 179, extension 1796, mcp 755 e 17 pulados). Sem o tratamento da reação no `replyNeed`, 3 testes falham.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Do que ficou anotado acima:** o `deploy:win` da 4.18 foi feito em 2026-12-25, a pedido do usuário, e a extensão está conectada. O caso do `waiting_for_reply` foi reproduzido com dados inventados e está no backlog, na sessão 3.7.
