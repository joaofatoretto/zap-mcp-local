---
status: done
priority: P2
estimate: M
assignee: claude
done_at: 2026-12-23T18:25:54-03:00
---
# Sessão 4.10 — Pendências do envio e do painel

## Objetivo
As arestas que apareceram nos testes ao vivo de 2026-12-22 ficam resolvidas: o painel não perde rascunhos a cada recarga da extensão, uma consulta de número vencida não atrapalha o fluxo, uma digitação interrompida não deixa texto pela metade na caixa, e duas abas do painel não se contradizem.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Filas sobrevivem à recarga da extensão.** Rascunhos e envios ficam no chrome.storage.session e somem a cada deploy:win ou recarga (o usuário viu o painel vazio); decidir o que persistir (sem texto em disco, ou com) e como avisar.
- [x] **T2 — Consulta de número vencida.** A consulta do lookup_number vale 30 min e some na recarga; o propose_draft deu NUMBER_NOT_CHECKED depois de uma espera normal do usuário: refazer a consulta sozinho quando o perfil é o mesmo já confirmado, ou deixar a validade mais clara.
- [x] **T3 — Texto pela metade depois de uma interrupção.** Quando a digitação para (ex.: a lista numerada antes da sessão 2.6), o Zap deixa o que digitou na caixa da conversa do contato; apagar o que ele mesmo digitou quando der para saber que é só isso, e dizer claramente quando não deu.
- [x] **T4 — Duas abas do painel.** Achado aberto da revisão da sessão 4.7: se outra aba do painel envia o rascunho marcado antes de o desmarcar desta chegar, o erro desta aba não aparece.
- [x] **T5 — Notas do MCP com tetos antigos.** As notas do MCP só mudam com /mcp reconectado (ex.: o teto de números novos aparecia como 3 depois de virar 10); ler os tetos da extensão ou avisar que o MCP está desatualizado.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

Começo da sessão, no worktree session-4-10 (branch worktree-session-4-10, a partir de f3d7890). O arquivo não trazia critérios de aceite nem "Pronto quando"; estes são os que a sessão se cobra.

#### Critérios de aceite
- **T1:** uma recarga pelo deploy:win não perde rascunhos nem envios, e nenhum texto vai para o disco. O que volta nunca sai sozinho: um envio aprovado volta sem aprovação; um que estava saindo volta como incerto. Bilhetes e aprovações não sobrevivem; nada volta duas vezes. Quem guarda a fila durante a recarga não consegue ler, plantar nem aprovar nada. O que se perde aparece no painel, só com contagens.
- **T2:** uma espera normal do usuário não quebra o fluxo de número novo: a consulta é refeita uma vez, só para um número já mostrado ao usuário, dentro do teto do dia e do ritmo; com outro perfil, ou sem o perfil de antes, volta ao usuário.
- **T3:** cada caso em que a digitação para foi conferido (conversa trocada, foco, prazo, bridge que cai, extensão recarregada, aba perdida, apagar recusado). Só é apagado o que é, letra por letra, o que o Zap digitou; no resto, nada é tocado e o painel e a tool dizem isso.
- **T4:** o caso das duas abas reproduzido num teste que falha antes da correção; depois, o erro aparece na aba que pediu a mudança, mesmo com o cartão fora da lista.
- **T5:** um MCP rodando um build anterior ao do disco diz isso no resultado das tools, usando a identificação de build da sessão 0.7.

#### Pronto quando
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes depois do rebase na main com a 0.7.
- Nenhuma permissão nova no manifest.
- Revisão por quem não escreveu o código, com atenção a envio sem aprovação e envio em dobro, e os achados fechados.
- Roteiro curto de conferência ao vivo entregue ao coordenador (esta sessão não toca o WhatsApp, a bridge nem o Chrome do usuário).

### 2026-12-23 — Claude

**T1 (fila na recarga).** Decisão: a fila atravessa a recarga selada (AES-GCM) na memória da bridge; a chave, feita na hora, fica no `chrome.storage.local` só até o service worker novo acordar, que a apaga antes de usar. A bridge, o MCP e outro processo com o token só veem o texto selado: não leem, não plantam nem aprovam nada. Módulo novo: `packages/extension/src/queuekeeper.ts`; na bridge, `keep_queue`/`take_queue` só pela conexão da extensão, nunca pelo `/rpc`, um por vez, entregue uma vez, apagado em 5 min.

- Um envio aprovado volta como "Sem aprovação: não sai"; o usuário o volta aos rascunhos e aprova de novo. Um que estivesse saindo volta incerto, com a fila parada.
- Com um aceite, um envio ou outra ação na aba em andamento, a extensão recusa a recarga (BUSY); o deploy:win tenta de novo por 3 min. Se a bridge não puder guardar a fila, recusa (QUEUE_NOT_KEPT), a menos de `ZAP_RELOAD_ANYWAY=1`.
- Recarga à mão, Chrome fechado ou bridge reiniciada no meio: a fila se perde e o painel diz quantos rascunhos e envios (contagens no `chrome.storage.local`), e se havia um envio ou um aceite no meio.
- Com a fila guardada, a bridge não aceita ser trocada sozinha por um build novo (junta com a sessão 0.7).
- **O que a opção com texto em disco acrescentaria (escolha do usuário, não feita):** a fila voltaria também depois de fechar o Chrome, reiniciar o computador ou recarregar à mão. O custo: mensagens não enviadas, nomes e números ficariam no perfil do Chrome do Zap, em claro para qualquer programa do usuário (cifrar com a chave no mesmo disco não muda isso).

Conferido num Chromium de teste (perfil e bridge temporários, sem WhatsApp, dados inventados): o rascunho voltou igual, o envio voltou sem aprovação, a recarga à mão e a bridge morta no meio deram o aviso com as contagens, e o texto não apareceu em nenhum arquivo do perfil.

### 2026-12-23 — Claude

**Fechamento.** As cinco tarefas estão feitas na branch worktree-session-4-10 (8 commits sobre 469158b, até 8fe1630). Nada foi conferido no WhatsApp real: isso fica com o coordenador.

#### O que foi feito
- **T1:** descrita na entrada acima. A revisão acrescentou: nenhum envio nem aceite começa com a recarga já decidida, e o aviso de perda não dispensado sobrevive a outra recarga ou a fechar o Chrome.
- **T2:** se a consulta venceu ou sumiu, o `propose_draft` a refaz uma vez, só para um número cujo perfil este MCP já mostrou (na memória dele, até 12 h), no mesmo teto do dia e no mesmo ritmo. Perfil igual (nome e recado): propõe e diz que refez. Perfil diferente: nada vai para a fila, e o perfil novo volta ao usuário. Depois de um /mcp reconectado, essa memória se perde e vale a regra antiga (consultar de novo).
- **T3:** o que já existia (apagar quando a caixa tem exatamente o que o Zap digitou) ficou. Casos que sobravam e foram fechados: apagar recusado (segunda tentativa, se houver prazo); extensão recarregada à mão no meio (o content script antigo para e apaga o que digitou); aba que fecha ou recarrega (o fluxo dizia que nada tinha sido digitado; agora diz que pode ter sobrado e nunca repete em outra aba); bridge que cai. Neste último, num envio, o Zap fecha o bilhete: se ele não tinha sido usado, é certo que nada saiu, e o texto inteiro que ficou na caixa é apagado. Num aceite, o texto fica na caixa, como o usuário pediu.
- **T4:** reproduzido em testes que falhavam antes (o redesenho apagava o erro junto com o cartão). O erro agora aparece numa faixa no alto até o usuário fechar; no salvar contato, ela diz qual escolha valeu e como mudar.
- **T5:** escolhido o aviso, e não ler os tetos da extensão, porque também cobre as descrições das tools. O MCP grava o hash do próprio build como a bridge (`scripts/stamp-build.mjs`); se o do disco for outro, avisa no resultado das tools que falam com a bridge, no máximo a cada 30 min (o `bridge_status`, sempre).

#### Evidência
- Depois do rebase na main com a 0.7: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` com saída 0 (shared 225, bridge 170, extension 1677, mcp 635 passaram e 17 pulados).
- Num Chromium de teste, com bridge e perfil temporários e dados inventados: recarga pela bridge, recarga à mão e bridge morta no meio, com o resultado esperado; o `chrome.runtime.id` do content script antigo some depois da recarga; nenhum texto nem nome no perfil em disco.
- Duas revisões por quem não escreveu o código. Nenhum caminho de envio sem aprovação nem em dobro. Os achados provados (avisos falsos, um envio que podia ficar preso, `clear_draft` podendo pegar o mesmo texto de outro fluxo, ligações sem teste) foram corrigidos, com testes. A segunda passada confirmou os da primeira revisão e achou três menores, também corrigidos; esse último ajuste (8fe1630) teve os testes, mas não uma terceira revisão.
- Nenhuma permissão nova no manifest.

#### Limites que ficam
- Se o service worker morrer nos milissegundos entre devolver a fila e gravar o aviso, o painel diz que ela se perdeu, embora esteja à vista.
- Por cerca de um segundo, na recarga, a chave está no perfil do Chrome e a cópia selada na bridge (risco descrito em docs/arquitetura.md).
- Um envio recusado antes do Enter por outro motivo (teto, aba escondida) ainda deixa o texto inteiro na caixa, com o aviso, como desde a 4.1. Dá para usar o mesmo apagar: sugestão para o backlog.

#### Para o usuário
- **O primeiro deploy desta versão ainda perde o que estiver no painel**, sem aviso: a extensão antiga não sabe guardar a fila. Envie ou descarte tudo antes.
- Decidir se quer a fila também em disco (volta depois de fechar o Chrome, ao custo de mensagens não enviadas ficarem no perfil do Chrome). O padrão de agora é não gravar.
- Depois do merge e do build, reconectar o MCP (/mcp).

### 2026-12-23 — Claude

**Revisão do coordenador e testes ao vivo (2026-12-23): aceita e integrada, em review com as 5 tarefas feitas.**

- Li o código das filas, da cópia selada, da bridge e do MCP. Nada volta aprovado (um aprovado vira "Sem aprovação: não sai", um que saía volta incerto com a fila parada), a chave é apagada do disco antes de ser usada, a bridge só tem o texto selado e nenhum caminho do `/rpc` chega a ele; o bilhete é fechado antes de qualquer limpeza, e o apagar só acontece com a caixa exatamente igual ao texto.
- Reexecutei na worktree: `pnpm -r build`, `typecheck` e `test` com código 0 (shared 225, bridge 170, extension 1677, mcp 635 + 17 pulados). Integrada na main (ff até 8fe1630), build e `deploy:win` (fila vazia antes).
- **Ao vivo, na conversa do usuário consigo mesmo, nada enviado:**
  - 1 rascunho no painel e `deploy:win`: voltou igual (mesmo id, estado e tamanho).
  - `deploy:win` durante uma digitação de 344 caracteres: esperou (3 tentativas), a digitação terminou `verified` e só então a extensão recarregou, com o rascunho de volta.
  - Recarga à mão (`chrome.runtime.reload`) com 30 caracteres digitados: a digitação parou e a caixa ficou vazia em 0,25 s; o painel perdeu o rascunho e guardou o aviso de 1 rascunho perdido. (Medida pedida pelo subcoordenador.) Era rascunho do teste: limpei o aviso.
- **Não testado ao vivo:** um envio aprovado atravessando a recarga (precisa do seu clique em "Enviar"; testado num Chromium descartável pelo subcoordenador), o aviso de MCP desatualizado (só em testes) e as duas abas do painel (só em testes).

**Para o usuário**
- Decidir se a fila também deve ir para o disco: sobreviveria a fechar o Chrome, mas o texto não enviado ficaria legível no perfil. Hoje nada vai para o disco.
- Se quiser conferir a recarga com envio aprovado: aprove um envio para você mesmo e rode `pnpm --filter @zap/extension deploy:win` em até 6 s; ele deve voltar como "Sem aprovação: não sai".

### 2026-12-23 — Claude

**Decisão do usuário (2026-12-23):** a fila do painel fica só na memória, nunca em disco.

**T5 ao vivo:** depois de um build novo, o MCP desta sessão avisou, no bridge_status, que é de um build anterior ao do disco e que é preciso reconectar o /mcp.

### 2026-12-23 — Claude

**Envio aprovado atravessando a recarga, ao vivo (2026-12-23):** o usuário aprovou um envio para a conversa consigo mesmo e o deploy:win rodou antes de ele sair. O painel voltou com 1 envio sem aprovação, nada foi enviado (conversa relida), e ele voltou aos rascunhos. Só as duas abas do painel seguem conferidas apenas em testes.

### 2026-12-23 — Claude

**Dois painéis de verdade (T4, 2026-12-23):** num Chromium descartável, com a extensão atual, uma bridge própria e dados inventados, dois painéis laterais abertos em duas janelas. Descartar num deles tirou o rascunho dos dois. Os dois descartando o mesmo rascunho ao mesmo tempo, 12 vezes: sumiu dos dois em todas, e o painel que chegou depois mostrou sempre, na faixa, que o rascunho não está mais na fila. Nada pendente nesta sessão.
