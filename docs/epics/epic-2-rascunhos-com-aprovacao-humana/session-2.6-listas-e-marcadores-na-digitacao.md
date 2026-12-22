---
status: in-progress
priority: P1
estimate: M
assignee: claude
---
# Sessão 2.6 — Listas e marcadores na digitação

## Objetivo
O type_draft digita rascunhos com listas numeradas (1. 2. 3.) e marcadores (- ou *) do jeito que o WhatsApp Web formata: não repete o número que ele põe sozinho na quebra de linha, sai da lista quando o texto sai dela, aceita a troca de - por • e confere a caixa igual ao texto aprovado, como o envio e o aceite já exigem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear a formatação ao vivo.** Registrar no dom-map.md o que o editor faz (lido ao vivo em 2026-12-22): 1. vira lista e a quebra põe 2. sozinho; quebra num item vazio sai da lista; - vira • e continua; como a caixa e a mensagem enviada mostram isso.
- [ ] **T2 — Digitar com listas.** Depois de cada quebra, ler o começo da linha nova: se o WhatsApp pôs o marcador que o rascunho quer, não digitá-lo; se pôs um que o rascunho não quer (linha vazia, texto comum, outro número), sair da lista como uma pessoa antes de seguir; qualquer outra coisa para do lado seguro.
- [ ] **T3 — Conferência.** A conferência da caixa (type_draft, send_draft) aceita só as trocas conhecidas de lista e marcador, como já aceita as de emoticon, e mais nada.
- [ ] **T4 — Testes e teste ao vivo.** Fixtures e testes com o rascunho que falhou (texto inventado com lista); teste ao vivo na conversa do usuário com ele mesmo (sem enviar) e depois um envio de teste para o contato que o usuário indicou.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

Início (subcoordenador da sessão 2.6, worktree `.claude/worktrees/session-2-6`, branch própria a partir de a32378a).

**Critérios de aceite**
- T1: o dom-map.md tem uma seção de listas no compositor com o que foi lido ao vivo em 2026-12-22 (1. vira item numerado; a quebra num item põe o próximo número sozinho; quebra num item vazio sai da lista sem criar parágrafo; - e * viram •; a leitura da caixa pelo readComposerText, um parágrafo por linha) e a confiança de cada fato; o que só o teste ao vivo confirma fica marcado como a confirmar (a mensagem enviada).
- T2: o type_draft, depois de cada quebra de linha, lê a linha nova: vazia segue como hoje; com o marcador que o WhatsApp pôs sozinho (o número seguinte ou •) e o rascunho querendo esse marcador, não o digita; com o marcador e o rascunho querendo outra coisa (linha vazia, texto comum, outro número), dá mais uma quebra para sair da lista, como uma pessoa, e confere a linha vazia; qualquer outra coisa para (DRAFT_INTERRUPTED, só contagens). Só insertText e o beforeinput insertLineBreak, nunca Enter.
- T3: a conferência da caixa (draftMatches: type_draft, clear_draft, send_draft) aceita além das trocas de emoticon só • no começo de uma linha onde o texto aprovado tem - ou * seguido de espaço, na mesma linha; nada mais muda. A conferência do balão enviado tolera o número da lista desenhado sem o texto.
- T4: testes com texto inventado no formato do rascunho que falhou, com uma página falsa que imita o editor (lista numerada, marcador automático, saída da lista, - e * virando •), nos dois modos de gatilho; T4 só é marcada depois do teste ao vivo do coordenador.

**Pronto quando**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes na branch rebaseada em main; revisão independente sem achados abertos; registro final e status review.
