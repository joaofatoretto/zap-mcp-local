---
status: done
priority: P1
estimate: M
assignee: claude
done_at: 2026-12-23T18:25:10-03:00
---
# Sessão 2.6 — Listas e marcadores na digitação

## Objetivo
O type_draft digita rascunhos com listas numeradas (1. 2. 3.) e marcadores (- ou *) do jeito que o WhatsApp Web formata: não repete o número que ele põe sozinho na quebra de linha, sai da lista quando o texto sai dela, aceita a troca de - por • e confere a caixa igual ao texto aprovado, como o envio e o aceite já exigem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear a formatação ao vivo.** Registrar no dom-map.md o que o editor faz (lido ao vivo em 2026-12-22): 1. vira lista e a quebra põe 2. sozinho; quebra num item vazio sai da lista; - vira • e continua; como a caixa e a mensagem enviada mostram isso.
- [x] **T2 — Digitar com listas.** Depois de cada quebra, ler o começo da linha nova: se o WhatsApp pôs o marcador que o rascunho quer, não digitá-lo; se pôs um que o rascunho não quer (linha vazia, texto comum, outro número), sair da lista como uma pessoa antes de seguir; qualquer outra coisa para do lado seguro.
- [x] **T3 — Conferência.** A conferência da caixa (type_draft, send_draft) aceita só as trocas conhecidas de lista e marcador, como já aceita as de emoticon, e mais nada.
- [x] **T4 — Testes e teste ao vivo.** Fixtures e testes com o rascunho que falhou (texto inventado com lista); teste ao vivo na conversa do usuário com ele mesmo (sem enviar) e depois um envio de teste para o contato que o usuário indicou.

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

### 2026-12-22 — Claude

Fim da parte do subcoordenador (branch `worktree-session-2-6`, worktree `.claude/worktrees/session-2-6`; rebase em main 900ab0d sem conflito; 3 commits).

**Feito**
- T1: seção "Listas e marcadores no compositor (sessão 2.6)" no dom-map.md com os fatos lidos ao vivo em 2026-12-22 e a confiança de cada um; a mensagem enviada fica a confirmar. arquitetura.md atualizado.
- T2 (`draft.ts`): depois de cada quebra de linha, uma olhada curta (sem ela com o orçamento no fim) e a leitura da linha nova: vazia segue; com o marcador automático que continua a linha de cima (`autoListMarker`: o número seguinte, ou `• ` depois de `• `) e a linha do rascunho começando com ele (o mesmo número; `- `, `* ` ou `• `), ele conta como digitado e não é repetido; senão, mais uma quebra no item vazio sai da lista e a linha tem que ficar vazia; qualquer outra coisa para (`DRAFT_INTERRUPTED`, só contagens). Enquanto o marcador está na caixa sem estar no digitado, as conferências e o apagar-ao-parar contam com ele. Só insertText e o beforeinput insertLineBreak, nunca Enter.
- T3 (`packages/shared/src/lists.ts`, `draftMatches`): além dos emoticons, aceita só `• ` no começo de uma linha da caixa onde o texto aprovado tem `- ` ou `* ` no começo da mesma linha (mesmo número de linhas); o número da lista não precisa de troca. Vale para type_draft, verified, clear_draft e send_draft. Depois do Enter, o `isSentBubble` também tira um número `N. ` por linha nas formas frouxas (só decide o verified).
- Recusa antecipada: uma linha só com o marcador (`2. `, `- `, `* `, `• `) antes de outra linha não tem como ficar na caixa; o type_draft devolve `BAD_REQUEST` sem tocar em nada e o cartão do painel avisa. O cartão também diz que `- `/`* ` aparecem como `•`.

**Decisões**
- Detecção do marcador só pelo texto do `readComposerText` (nenhum seletor novo), e só o marcador exato que continua a linha de cima; qualquer outra coisa para do lado seguro.
- Linha em branco depois de uma lista: são três quebras (abre o item, sai da lista, abre a linha); texto comum logo depois de um item: duas, e a caixa fica igual ao rascunho (o `innerText` dobra as quebras entre parágrafos; a comparação usa o `readComposerText`).
- A troca de `-`/`*` por `•` é aceita porque as duas viram o mesmo marcador para quem recebe; a diferença entre `-` e `*` no texto aprovado se perde no envio (provavelmente sai `* `, a confirmar).

**Revisão independente** (Opus, só leitura): nenhum caminho de envio de texto não aprovado nem verified falso; 6 achados menores, fechados: item vazio no meio (recusa antecipada + aviso no painel), nota do marcador no painel, número da lista uma vez por linha no balão, texto do arquitetura.md, testes que faltavam (marcador atrasado, alguém escrevendo com o marcador pendente, misturas com emoticons, send_draft com `•`). O custo da quebra extra no orçamento ficou sem mudança (a reserva absorve; o prazo é conferido antes dela).

**Evidência**: `pnpm -r build` ok; `pnpm -r typecheck` ok; `pnpm -r test`: shared 215, bridge 152, extension 1510, mcp 503 (+16 pulados), tudo verde depois do rebase. Testes novos: 20 em draft-lists.test.ts (página falsa com os modos de gatilho char/burst/off e um Lexical falso no DOM com os parágrafos de 2026-12-22), 5 em lists.test.ts, 3 em send.test.ts, 1 em panel.test.ts. Só texto inventado; diff conferido sem dados do usuário.

**Pendente**: T4 (teste ao vivo do coordenador: Aceitar na conversa consigo mesmo e depois um envio ao contato de teste). O teste `messages-scroll` "orçamento: os puxões..." passou do tempo de 5 s duas vezes com a máquina carregada (não tem relação com esta sessão; passou nas rodadas finais).

**Para o usuário**
- Rascunhos com lista numerada ou com `-`/`*` devem ser digitados e aceitos; na caixa, `-` e `*` aparecem como `•`.
- Uma linha só com `2. ` ou `- ` no meio do texto é recusada com uma mensagem clara: escreva algo nela ou tire-a.

### 2026-12-22 — Claude

**Revisão do coordenador e teste ao vivo (2026-12-22): aceita, em review com as 4 tarefas feitas.**

- Li o diff (c3f1f98, ba21d3e, 028d6c6): o `type_draft` lê a linha nova depois de cada quebra e não repete o marcador que o WhatsApp pôs, ou sai da lista com mais uma quebra no item vazio; o `draftMatches` só aceita a troca de "- "/"* " por "• " no começo da linha; um item de lista vazio no meio do texto é recusado antes de digitar. Rebaseada na main 2eeb56c, reexecutei: `pnpm -r build` e `pnpm -r typecheck` sem erros; testes verdes: shared 215, bridge 152, extension 1510, mcp 503 + 16 pulados (um teste antigo do `open-whatsapp` com corrida de processos falhou uma vez e passou em 3 reexecuções seguidas; fica no backlog da sessão 0.7). Integrada na main, bridge reiniciada e `deploy:win`.
- Ao vivo, na conversa do contato de teste indicado pelo usuário, pelo `draft_reply` (sem enviar, a caixa apagada pelo DevTools depois de cada um): o rascunho com o formato do que falhou (texto inventado, 374 caracteres) `verified`, 7 parágrafos e 2 itens de lista "1." e "2." (sem "2. 2."); marcadores "- "/"* " viram "•", `verified`; texto comum logo depois de um item de lista, `verified`; "1. um / 2. / 3. três" recusado com BAD_REQUEST, nada digitado.
- Envio de teste aprovado pelo usuário para esse contato (lista numerada, linha em branco, marcadores e texto comum): `type_draft` `verified` (64 caracteres, 7 linhas) e `send_draft` `sent`/`verified`; a mensagem saiu uma vez só.
