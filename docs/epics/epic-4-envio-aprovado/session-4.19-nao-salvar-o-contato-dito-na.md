---
status: review
priority: P2
estimate: S
depends_on: [session-4.18]
assignee: claude
---
# Sessão 4.19 — Não salvar o contato dito na conversa

## Objetivo
Quando o usuário diz ao Claude, na conversa, para não salvar mais o contato, a proposta nova leva isso de forma explícita e o rascunho deixa de salvar, sem o usuário precisar desmarcar no cartão. Sem o campo, continua valendo o que valia.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Valor explícito para não salvar.** save_contact: false no propose_draft tira o salvar (e o opt-out da sincronização) do rascunho substituído. Omitido, mantém o que valia (4.18). Nunca religa nem apaga o que o usuário desmarcou no cartão.
- [x] **T2 — Resposta e versões misturadas.** A resposta diz que não vai salvar; uma extensão anterior nunca pode acabar salvando em silêncio.
- [x] **T3 — Testes e docs.** Com dados inventados; docs/arquitetura.md, docs/textos-do-mcp.md e os READMEs onde falam disso.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude (coordenador)

Ideia do usuário em 2026-12-25, ao responder à dúvida que ficou na 4.18: em vez de deixar o campo vazio, o Claude marca que não é para salvar. Ele deixou a escolha comigo. Feita direto na main pelo coordenador, sem subagente e sem revisão independente.

**O que foi feito**
- `save_contact: false` no `propose_draft` (`noSaveContact: true` no RPC): o rascunho novo não herda o nome a salvar nem o opt-out da sincronização. Omitido, vale o que valia (4.18); com um nome, salva.
- A resposta diz que o rascunho não salva (`PROPOSE_NO_SAVE_NOTE`), e a nota do salvar herdado passou a citar esse caminho.
- Arquivos: `packages/shared/src/index.ts`, `packages/extension/src/drafts.ts`, `packages/mcp/src/tools.ts`, testes, `docs/arquitetura.md`, `docs/textos-do-mcp.md` e os dois READMEs.

**Decisões**
- O que o usuário desmarcou no cartão não muda: continua desmarcado, e só ele marca de novo.
- Se ele mudar de ideia de novo na conversa, uma proposta com o nome volta a salvar. O opt-out da sincronização não volta sozinho: a nota diz que sincroniza.
- Uma extensão anterior recusa o campo. O MCP não tenta de novo sem ele, porque a da 4.18 continuaria a salvar: devolve o erro e manda desmarcar no cartão.
- Fora de um número novo, `false` é ignorado: nada seria salvo.
- Máximo do `propose_draft` no `sizes.test.ts` de 6350 para 6500, de propósito (mede 6474).

**Evidência**
- Build, typecheck e testes com saída 0: shared 383, bridge 179, extension 1797, mcp 762 e 17 pulados.
- Três mudanças de propósito no código (herdar mesmo assim, não mandar o campo, sem a nota): em todas, testes falham. O código voltou igual.
- Linhas novas comparadas com o banco local, só contagens: nada novo entrou. Nada foi testado no painel real.
