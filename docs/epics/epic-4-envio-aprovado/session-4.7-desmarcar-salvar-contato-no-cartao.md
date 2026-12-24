---
status: done
priority: P2
estimate: S
depends_on: [session-4.4]
assignee: claude
done_at: 2026-12-23T18:25:48-03:00
---
# Sessão 4.7 — Desmarcar salvar contato no cartão

## Objetivo
No cartão de um rascunho para um número novo com salvar contato, o usuário desmarca o salvar contato (e pode marcar de novo) sem descartar a mensagem: o envio sai sem salvar, e o Claude não religa o que o usuário desmarcou.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Opção no cartão.** Uma caixa marcada por padrão com o nome proposto (Salvar contato como …) no cartão do rascunho; desmarcar tira o salvar do rascunho sem mexer no texto; marcar de novo volta o mesmo nome; só por textContent.
- [x] **T2 — Fila e envio.** A escolha fica na fila de rascunhos e vale no envio: sem o salvar, o envio não chama o save_contact; aceite, cancelamento e volta à fila preservam a escolha; o list_drafts mostra que o usuário desmarcou.
- [x] **T3 — Sem religar.** Um propose_draft novo para o mesmo número não volta a marcar o salvar que o usuário desmarcou sem que ele veja (o cartão deixa claro o que mudou).
- [x] **T4 — Testes.** Painel, fila e fluxo de envio com dados inventados; nenhum nome ou número real no repositório.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

**Início (subcoordenador, execução autônoma; worktree `.claude/worktrees/session-4-7`, branch `worktree-session-4-7`, de main b070917).** A dependência 4.4 está em review, aceita pelo coordenador e já na main. A 4.5 (testes ao vivo) está com o coordenador no Chrome do Zap: nesta sessão nada ao vivo (sem bridge, deploy, Chrome, sonda nem tools do Zap); tudo com dados inventados. Detalhes, Fora do escopo e Pronto quando estavam vazios: critérios definidos aqui, antes de implementar. Base: o painel de um clique da 4.5 ("Enviar" sai em ~7 s, cancelável em "Envios aprovados"; "Aceitar" só digita).

**Desenho.** `saveContact` continua querendo dizer "vai salvar" em todo lugar (rascunho, envio, payload da bridge, `authorizeSave`). Desmarcar move o nome para um campo à parte, `declinedContact` (o nome que o Claude propôs e o usuário desmarcou), e tira o `saveContact`; marcar de novo faz o caminho inverso, com o mesmo nome. Assim nenhum caminho que já existe (payload do envio, `runSendFlow`, `authorizeSave`) vê um nome desmarcado: sem `saveContact` no item, o envio não chama o `save_contact` e o service worker o recusaria (`CONTACT_SAVE_NOT_AUTHORIZED`). O `declinedContact` nunca vai à bridge (o `draftPayloadSchema` é `.strict()` e não o tem) nem é aceito do `propose_draft`.

#### Critérios de aceite
- **T1 — Opção no cartão.** No cartão de um rascunho com número novo e nome proposto, uma caixa de seleção (checkbox de verdade, com rótulo "Salvar contato como …", o nome só por `textContent`), marcada quando há `saveContact`, desmarcada quando há `declinedContact`. Desmarcar/marcar manda ao service worker uma mensagem só do painel (`PANEL_SET_SAVE_CONTACT`, `{id, save}`; `isPanelSender`), que troca os campos na fila sem mexer no texto, no status nem no aviso; recusa com o aceite em andamento (BUSY) e rascunho sem nome proposto (BAD_REQUEST). Desmarcado: o cartão diz que o envio não salva o contato; a nota "Aceitar só digita…" e o aviso de nome igual ao perfil só aparecem marcado. A nota da sincronização deixa de mandar descartar o rascunho para não salvar (agora: desmarque a caixa). Nenhuma tool do MCP nem método da bridge muda essa escolha.
- **T2 — Fila e envio.** A escolha fica na fila de rascunhos (`chrome.storage.session`) e sobrevive ao reinício do service worker (`parseEntry` lê `declinedContact`; entrada com `saveContact` e `declinedContact` juntos, ou `declinedContact` sem `newNumber`/inválido, é recusada: falha fechada). O "Enviar" leva ao service worker também a escolha que o cartão mostrava (`save`); se a fila tem outra (outra aba do painel mudou), recusa com "o rascunho mudou; confira e aprove de novo" e nada é aprovado. O item da fila de envios leva `saveContact` (marcado) ou `declinedContact` (desmarcado); sem `saveContact`, o payload do envio não tem nome, o fluxo não chama o `save_contact` e o `authorizeSave` o recusa. Cancelar o envio (aprovado ou que falhou) devolve o rascunho com a mesma escolha; um aceite que falhou também a mantém. O cartão em "Envios aprovados" diz "não salva o contato (você desmarcou)". `list_drafts` e `list_sends` mostram `declinedContact` (o usuário desmarcou) e não `saveContact`.
- **T3 — Sem religar.** Um `propose_draft` novo para o mesmo número, substituindo um rascunho desmarcado, com `save_contact`: o rascunho novo fica desmarcado (`declinedContact` = o nome da proposta nova, sem `saveContact`) e com uma marca (`contactKeptOff`) que faz o cartão dizer que é uma proposta nova e que o salvar continua desmarcado como o usuário deixou (o nome mostrado é o da proposta nova); a marca sai quando o usuário mexe na caixa. O resultado do `propose_draft` traz `keptContactOff: true` e o MCP acrescenta uma nota ao Claude (o usuário desmarcou; a proposta nova não salva; só o usuário marca de novo, no painel). Sem `save_contact` na proposta nova: nada para salvar nem marca. Rascunho anterior marcado: como na 4.4 (a proposta nova traz o nome dela).
- **T4 — Testes.** Fila de rascunhos (alternar, ida e volta pelo storage, propose sem religar, recusas), fila de envios (aprovar desmarcado sem nome no payload, `authorizeSave` recusa, cancelar devolve desmarcado, escolha divergente recusa), logic/panelapi (mensagem só do painel; com a fila de verdade o `save_contact` não chega à aba), painel (caixa, rótulos, nota da proposta nova, cartão do envio; só `textContent`), MCP (nota do propose) e bridge se mudar. Só nomes e números inventados (faixas de ficção, como +44 7700 900xxx).

#### Fora do escopo
- Lembrar a escolha depois que o rascunho sai do painel (descartado ou enviado): uma proposta depois disso é nova.
- Editar o nome do contato no painel (marcar de novo só volta o nome que o Claude propôs).
- Mudar a escolha de um item já em "Envios aprovados" (cancela, muda no rascunho e envia de novo).
- Qualquer teste ao vivo.

#### Pronto quando
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes no worktree, depois do `git rebase main`.
- Testes novos cobrindo cada critério acima, incluindo: desmarcado → envio sem `save_contact` (fila de verdade em logic/sends), cancelar e voltar desmarcado, reinício (parse do storage), proposta nova sem religar.
- Screenshots do painel montado com dados inventados (marcado, desmarcado, proposta nova mantida desmarcada, cartão do envio desmarcado), num navegador local comum (nunca o Chrome do Zap), no scratchpad.
- Revisão independente (correção e segurança da escolha até o envio) sem achado aberto.
- Diff inteiro conferido sem dados do WhatsApp do usuário.

### 2026-12-22 — Claude

**Andamento (subcoordenador).** Implementação em 2 commits na branch `worktree-session-4-7` (1819a01: T1+T2 com testes; c846379: T3 com testes e `docs/arquitetura.md`). Conferido por mim: diff lido; `pnpm -r build`/`typecheck` limpos; `pnpm -r test` verde (shared 203, bridge 152, extension 1376, mcp 452 + 16 pulados). T1–T3 marcadas. Screenshots do painel com dados inventados (marcado, desmarcado, proposta nova mantida desmarcada, envio desmarcado e marcado; claro e escuro: 10) num Chrome headless do WSL, nunca o Chrome do Zap; ficam no scratchpad. Revisão independente: nenhum caminho em que um rascunho desmarcado salve o contato; 1 achado a corrigir (uma proposta sem `save_contact` apagava a escolha, e a seguinte com nome voltava marcada: corrigir carregando o `declinedContact` antigo, sempre com `contactKeptOff`) e 2 menores (a caixa mostra o estado antigo enquanto a troca não responde: corrigir; o NOT_FOUND de uma troca que perdeu a corrida para o Enviar de outra aba não aparece: fica em aberto, o cartão em Envios aprovados mostra que salva e dá para cancelar). Correções com o implementador.

### 2026-12-22 — Claude

**Fechamento (subcoordenador): em review.** Branch `worktree-session-4-7`, 3 commits sobre a main b070917 (1819a01 T1+T2; c846379 T3; ab1cb93 ajustes da revisão). `git rebase main`: a main não andou (b070917), nada a rebasear, limpo.

**O que foi feito**
- **T1:** o bloco do salvar contato no cartão virou uma caixa de seleção com rótulo ("Salvar contato como …", o nome só por `textContent`), marcada com `saveContact`, desmarcada com `declinedContact`. A troca é a mensagem `PANEL_SET_SAVE_CONTACT {id, save}`, só do painel, aplicada por `DraftQueue.setSaveContact` (recusa com o aceite em andamento e sem nome proposto). Desmarcada: "Ao enviar, não salva o contato."; a nota do "Aceitar" e o aviso de nome igual ao perfil só marcada; a nota da agenda do celular agora diz "desmarque a caixa". Enquanto a troca não responde, a caixa mostra a escolha pedida (aria-disabled, o foco fica nela) e o "Enviar" da linha fica desligado.
- **T2:** `saveContact` continua querendo dizer "vai salvar"; desmarcar move o nome para `declinedContact`. Esse campo não está no `draftPayloadSchema` (estrito) nem no `proposeDraftParamsSchema`: nunca vai à bridge nem vem do `propose_draft`. As duas filas o leem à parte do storage (`parseDeclined`; com `saveContact` junto, sem `newNumber` ou inválido, a entrada sai). O "Enviar" leva a escolha que o cartão mostrou e o `take` recusa outra ("O rascunho mudou"). Desmarcado, o item da fila de envios não tem `saveContact`: o payload não leva nome, o `runSendFlow` não chama o `save_contact` e o `authorizeSave` o recusa; como defesa, `payloadOf`, `targetOf` e `authorizeSave` ignoram um `saveContact` ao lado de um `declinedContact`. Cancelar devolve o rascunho desmarcado; um aceite que falhou mantém a escolha. `list_drafts` e `list_sends` mostram `declinedContact`; o cartão em "Envios aprovados" diz "Não salva o contato (você desmarcou)."
- **T3:** um `propose_draft` que substitui um rascunho desmarcado do mesmo número fica sempre desmarcado: o `declinedContact` é o nome da proposta nova ou, sem `save_contact`, o nome desmarcado de antes (levado adiante, para que uma proposta sem nome seguida de outra com nome não volte a marcar). O rascunho fica com `contactKeptOff` (o cartão diz "Proposta nova do Claude: o salvar contato continua desmarcado, como você deixou"), e o resultado traz `keptContactOff`, com um aviso ATENÇÃO do MCP ao Claude no lugar da nota de salvar. A regra 2 das instruções, a descrição do `save_contact`, a nota do propose e a descrição da tool dizem isso. `docs/arquitetura.md` atualizado.
- **T4:** testes novos ou reescritos em drafts, sends, logic (com as filas de verdade: desmarcado, o `save_contact` nunca chega à aba), panelapi e panel (extensão), save-contact (MCP) e savecontact (shared). Só dados inventados (+44 7700 900xxx, "Clínica Exemplo …").

**Evidência (conferida por mim depois do último commit):** `pnpm -r build` e `pnpm -r typecheck` limpos; `pnpm -r test`: shared 203, bridge 152, extension 1376, mcp 453 + 16 pulados, tudo verde (antes da sessão: 201, 152, 1353, 449 + 16). 10 screenshots do painel montado com dados inventados (marcado, desmarcado, proposta nova mantida desmarcada, envio desmarcado e marcado; claro e escuro), num Chrome headless do WSL, nunca o Chrome do Zap; ficam no scratchpad. Privacidade: diff inteiro (963 linhas novas) conferido; só números da faixa de ficção e um UUID, nomes inventados, nenhum caminho do Windows nem token.

**Revisão independente** (correção e segurança da escolha até o envio): nenhum caminho em que um rascunho desmarcado salve o contato. Achados: (1) uma proposta sem `save_contact` apagava a escolha e a seguinte com nome voltava marcada: corrigido (ab1cb93, o nome é levado adiante); (2) a caixa mostrava o estado antigo enquanto a troca não respondia: corrigido (ab1cb93); (3) se outra aba do painel aprova o envio marcado antes de a troca desta aba chegar, o NOT_FOUND da troca não aparece: **fica em aberto** (o cartão em "Envios aprovados" mostra que salva, e dá para cancelar).

**Pendente:** nada ao vivo nesta sessão (por regra da execução). O achado 3 da revisão fica como possível ajuste.

#### Para o usuário
- Conferir ao vivo, depois do `deploy:win`: num rascunho com número novo e salvar contato, desmarcar a caixa, enviar e ver que o contato não é salvo (o `audit.log` não tem linha `save_contact` para esse envio).
- Conferir que cancelar esse envio em "Envios aprovados" devolve o rascunho desmarcado.
- Decidir se o achado 3 da revisão (troca perdida para o Enviar de outra aba) merece um aviso no painel.

### 2026-12-22 — Claude

**Revisão do coordenador: aceita, fica em review (a conferência ao vivo é do usuário).**

- Li o diff dos 3 commits (1819a01, c846379, ab1cb93): `saveContact` continua querendo dizer "vai salvar"; desmarcar move o nome para `declinedContact` (nunca os dois juntos; uma entrada do storage com os dois, sem número novo ou com nome inválido sai); o `Enviar` leva a escolha que o cartão mostrou e o `take` recusa outra; o `payloadOf`, o `targetOf` e o `authorizeSave` ignoram ou recusam um `saveContact` ao lado de um `declinedContact`; cancelar devolve o rascunho desmarcado; uma proposta nova do mesmo número substitui um rascunho desmarcado ficando desmarcada (`keptContactOff`, com o aviso ATENÇÃO no MCP); `PANEL_SET_SAVE_CONTACT` só pelo painel, BUSY durante o aceite.
- Reexecutei na worktree (sobre a main b070917): `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 203, bridge 152, extension 1376, mcp 453 + 16 pulados.
- Privacidade: no diff, só os números da faixa de ficção +44 7700 900xxx e nomes inventados; comparado com o banco local, só palavras comuns ("Texto", "Você", "WhatsApp").
- Integrada na main por `git merge --ff-only worktree-session-4-7`.
- Fica aberto o achado 3 da revisão (outra aba do painel envia marcado antes de o desmarcar desta chegar; o cartão de Envios aprovados mostra que vai salvar e dá para cancelar).
