---
status: done
priority: P3
estimate: M
depends_on: [session-2.6]
assignee: claude
done_at: 2026-12-23T18:25:10-03:00
---
# Sessão 2.7 — Manter emoticons como texto

## Objetivo
Quando o texto aprovado tem um emoticon como ":)", "<3" ou ":(", a mensagem sai com ele literal, como uma pessoa faria apertando apagar logo depois de o WhatsApp Web trocá-lo por emoji; a troca por emoji fica como opção que o agente escolhe, e as conferências da caixa seguem o que foi escolhido.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Ensaio ao vivo.** Pelo protocolo do DevTools na conversa do usuário consigo mesmo, sem enviar: medir se um apagar (beforeinput deleteContentBackward) logo depois da troca reverte o emoji para o emoticon, com que atraso, e para quais emoticons da lista da sessão 4.5.
- [x] **T2 — Opção no rascunho.** Padrão literal (o texto aprovado vale como está); parâmetro do propose_draft e do draft_reply, por exemplo emoji_conversion: true, para aceitar a troca; o cartão do painel diz qual vale.
- [x] **T3 — Digitação.** Depois do último caractere de um emoticon conhecido, ler a caixa; se virou emoji e o padrão é literal, um único apagar e conferir que voltou exatamente ao emoticon; senão parar do lado seguro com contagens.
- [x] **T4 — Conferências.** type_draft e send_draft: no modo literal, a caixa igual ao texto aprovado, sem a tolerância de emoji; com a opção ligada, a tolerância atual da sessão 4.5.
- [x] **T5 — Testes e teste ao vivo.** Fixture que imita a troca e a reversão (emoticon no meio, no fim, colado em palavra, vários seguidos); envio de teste para o contato indicado pelo usuário, conferindo o texto que saiu.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

**T1 — Ensaio ao vivo (2026-12-22, coordenador): feito, com um achado que muda a T3.**

Pelo protocolo do DevTools (sem Playwright), na conversa do usuário consigo mesmo, digitando um caractere por vez com o mesmo `insertText` do produto; nada enviado, a caixa vazia no fim de cada rodada.

- **O apagar previsto não serve:** o `beforeinput` `deleteContentBackward` com o cursor recolhido apaga o emoji e NÃO traz o emoticon de volta (16 de 16 emoticons da lista da sessão 4.5, com atrasos de 0, 100, 500, 1500 e 4000 ms).
- **O que reverte:** a tecla Backspace de verdade (pelo DevTools, a referência de uma pessoa); um `keydown`/`keyup` sintético de Backspace na caixa (`defaultPrevented` true); e um `beforeinput` `historyUndo` (`defaultPrevented` true). Os três deixam o emoticon literal, e digitar mais texto depois não o troca de novo. O Backspace sintético ainda reverte 4 s depois da troca. Num texto sem troca, o mesmo Backspace apaga um caractere.
- **Matriz com Backspace e com `historyUndo` (uma reversão por troca), os dois com a caixa igual ao texto no fim:** os 16 emoticons num texto só (16 trocas); vários seguidos ("w :) :) <3 :("); no começo de linha depois de linha em branco; no fim do texto; seguidos de vírgula e de "!"; "Data :Domingo" (troca no ":D" no meio da palavra, revertida antes do resto).
- **Sem espaço entre eles**, ":):)<3": trocam o primeiro ":)" e o "<3"; o segundo ":)" não.
- **Colado numa letra (só com Backspace):** trocam "<3", ":-)", ":-(", ":-D", ";-)", ":-P", ":'(", "(y)", "^_^" e ":-*"; não trocam ":)", ":(", ":D", ";)", ":P" e ":O". Colado num dígito, "1<3" e "4(y)" trocam; "2:)" e "3:D" não. A regra `atWordStart` da sessão 4.5 não cobre essas trocas coladas.
- **Não trocados (conferidos de novo):** ":p", ":*", "B)", "xD", ":|", ":o", ":/", ">:(".
- **Inserir de uma vez:** ":)" sozinho num só `insertText` troca; "Teste :)" inteiro num só `insertText` não troca (vale para as rajadas da digitação).
- Não medido: emoticon dentro de item de lista.

### 2026-12-22 — Claude

**Subcoordenador: critérios de aceite e "Pronto quando" (escritos antes do código; branch `worktree-session-2-7`, a partir do main cd72da9)**

- **T2:** `emojiConversion` (só `true`; ausente = literal) no `propose_draft`, na fila de rascunhos, na de envios, no payload da bridge, no `type_draft` e no `send_draft` do content script; `emoji_conversion` no `propose_draft` e no `draft_reply`. O modo do envio sai só da fila da extensão, nunca do RPC. O cartão do rascunho e o do envio dizem qual vale quando o texto tem emoticon.
- **T3:** no modo literal, cada emoticon é inserido sozinho (também nas rajadas e na reta final), a caixa é lida e, só se ela tiver exatamente o digitado com esse emoticon trocado pelo emoji da tabela, um Backspace, com a caixa conferida depois. No máximo um por troca. Qualquer outra coisa para (`DRAFT_INTERRUPTED`, só motivo e contagens). Vale também para emoticon colado em letra ou dígito.
- **T4:** no literal, a caixa igual ao texto aprovado em toda conferência antes do Enter (só a exceção do marcador de lista da 2.6); com a opção, a tolerância da 4.5 sem mudança.
- **T5:** fixture que imita a troca e a reversão medidas na T1; o teste ao vivo e o envio de teste ficam com o coordenador e o usuário.

**Pronto quando:** `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes depois do rebase no main; testes provam que (1) com a caixa trocada e o modo literal o Enter não é apertado, (2) o código de digitação não tem como apertar Enter, (3) nunca saem dois Backspaces para a mesma troca, (4) o texto com muitos emoticons cabe no prazo do `type_draft`; uma revisão por quem não escreveu o código, com os achados fechados; arquitetura e mapa do DOM atualizados. O teste ao vivo fica fora deste "Pronto quando" e deixa a T5 aberta.

### 2026-12-23 — Claude

**T2, T3 e T4 feitas; T5 com a fixture e os testes prontos e o teste ao vivo em aberto (subcoordenador, branch `worktree-session-2-7`, sobre o main cd72da9)**

Commits: `75e1c50` (código e testes), `8820017` (arquitetura e mapa do DOM), `437bae8` (ajustes da revisão). Nada enviado ao remoto, nada juntado ao main.

**O que foi feito**
- **T2:** `emoji_conversion` no `propose_draft` e no `draft_reply` (padrão: literal). `emojiConversion` só existe como `true` ou ausente e segue pela fila de rascunhos, a de envios, o cancelar, o payload da bridge e o `type_draft`. O `send_draft` recebe o modo só da fila da extensão, sempre explícito. O cartão do rascunho e o do envio dizem qual vale quando o texto tem emoticon.
- **T3:** `keepLiteral` (`draft.ts`) e `backspace.ts`. Cada emoticon entra sozinho na inserção, a caixa é lida e, se só ele virou o emoji da tabela, sai um Backspace, conferido depois.
- **T4:** `boxMatches` escolhe a regra num lugar só, sem padrão. No literal, a caixa tem que ser igual ao texto aprovado em toda conferência antes do Enter (só a exceção do marcador de lista da 2.6). Com a opção, a tolerância da 4.5 sem mudança.
- **T5 (parte feita):** `test/fixtures/emoticon-editor.ts` imita a troca e a reversão medidas na T1; `test/draft-emoticons.test.ts` tem 37 testes.

**Decisões**
- **Backspace, e não `historyUndo`:** com o cursor recolhido no fim, o máximo que tira por engano é um caractere, e a leitura seguinte vê; um desfazer pode levar mais, conforme o histórico do editor. O motivo da sessão 0.5 era contra teclas falsas em volta do `insertText`; esta vem sozinha, como o Escape. A tecla é fixa num arquivo próprio, sem parâmetro, e não sai com seleção, sem foco ou com o cursor fora do fim. O `draft.ts` continua sem criar evento de tecla.
- **Quem decide é a caixa, não a posição:** a reversão vale para qualquer emoticon da tabela, também colado, porque só acontece se a caixa mostrar exatamente a troca dele.
- **Prazo:** o orçamento conta cada emoticon que falta. Mais de 40 num texto literal: recusado antes de digitar, com aviso no cartão.
- **O balão enviado também é conferido literal:** com emoji no lugar do emoticon, `verified: false` e a fila para.
- **Versões misturadas:** a tabela de casos está em `docs/arquitetura.md` ("Emoticons como texto"). Sem o campo, literal; ponta antiga com a opção, recusado antes de digitar ou do Enter. MCP novo com extensão antiga e sem a opção: continua saindo com emoji, como o cartão antigo diz; o `draft_reply` avisa.

**Desvio:** a T3 falava em um apagar; pela T1, é a tecla Backspace.

**Revisão independente** (Opus, só leitura): nenhum caminho que envie texto não aprovado; 30.000 textos aleatórios no modo literal e 19.926 casos com a opção comparados com o código de antes, sem diferença. Corrigidos: emoticons sobrepostos na limpeza, motivo próprio para o foco ou cursor fora do lugar, descrição da opção (só no começo de uma palavra) e testes que faltavam. Conferi os testes novos com 6 mutações: 5 pegas; a que sobrevive (o custo dos emoticons no tamanho da rajada) só muda o ritmo.

**Evidência** (o main não andou: rebase sem efeito): `pnpm -r build` e `pnpm -r typecheck` ok; `pnpm -r test` ok: shared 225, bridge 154, extension 1611, mcp 556 (16 pulados). Em execuções anteriores, com a máquina carregada por outras sessões, `messages-scroll.test.ts` ("orçamento: os puxões param no tempo máximo") estourou os 5 s; o arquivo não mudou nesta sessão.

**Pendências**
- T5: teste ao vivo e envio de teste (coordenador e usuário).
- Não medidos: emoticon em item de lista, em rajada, depois de outra pontuação, sobreposto, com a aba em segundo plano.
- A confirmar: se o balão mostra o emoticon literal; se ':P', ':D' ou ':O' no fim do texto abre a sugestão de emoji do WhatsApp, que poderia pegar o Enter.
- Com a opção ligada, um emoticon colado numa palavra que o WhatsApp troque ainda para a digitação (limite da sessão 4.5, mantido).
- `comparableDraft` tira os invisíveis depois do NFC: uma sequência rara (letra, caractere invisível, acento solto) pode parar a digitação à toa. Já era assim; não mexi.
- O teste do `messages-scroll` que depende da carga da máquina.

**Para o usuário**
- Indicar o contato do envio de teste e aprovar o envio no painel.
- Conferir no celular se a mensagem chegou com os emoticons como texto.

### 2026-12-23 — Claude

**Revisão do coordenador e teste ao vivo (2026-12-23): aceita e integrada, em review com a T5 aberta só pelo envio de teste.**

- Li o diff inteiro do código (75e1c50, 8820017, 437bae8). O modo do Enter sai só da fila da extensão e é obrigatório no `send_draft`; no modo literal a caixa tem que ser igual ao texto aprovado; o Backspace é uma tecla fixa num arquivo próprio, só com o foco e o cursor recolhido no fim da caixa, uma vez por troca, e só quando a caixa mostra exatamente o digitado com aquele emoticon trocado.
- Reexecutei na worktree (sobre a main cd72da9): `pnpm -r build` e `pnpm -r typecheck` com código 0; testes: shared 225, bridge 154, mcp 556 + 16 pulados; extension 1609 de 1611 na rodada completa. As 2 falhas foram o limite de 5 s com a máquina em carga 63 (`findsearch` e o `messages-scroll` já conhecido); os dois arquivos passaram em 3 de 3 rodadas isoladas (158 testes cada).
- Integrada na main (ff até 437bae8), build, bridge no ar e `deploy:win` (a fila do painel estava vazia antes da recarga).
- **Ao vivo, na conversa do usuário consigo mesmo, com a extensão nova (`type_draft` e `clear_draft` pela bridge, nada enviado):** todos `verified` e a caixa apagada depois: emoticons no meio, no fim e colado numa palavra (4 trocas desfeitas); marcadores com emoticon (2); lista numerada, linha em branco e texto (3); 674 caracteres em rajadas (5 trocas desfeitas, 19,8 s); ":P" no fim (1); e o modo com `emojiConversion` (a troca fica).
- **Falta (T5):** um envio de teste aprovado pelo usuário no painel, com uma mensagem que termine em ":P", para o contato que ele indicar: conferir a nota do cartão, que o Enter envia (e não escolhe uma sugestão de emoji) e que o balão e o celular mostram ":P" como texto.

### 2026-12-23 — Claude

**Sonda a mais (2026-12-23, coordenador):** na conversa do usuário consigo mesmo, sem enviar, depois do Backspace que mantém o emoticon, ":P" e ":D" no fim do texto não abrem nenhum painel de sugestões (observando os elementos novos da página; o controle ":smile" abre um painel com botões de emoji). O Enter do envio de teste não deve ser pego por uma sugestão nesses casos. O caso de um texto que termina como ":smile" existe desde antes e foi para a sessão 4.11 (backlog).

### 2026-12-23 — Claude

**T5 feita (2026-12-23):** envio de teste aprovado pelo usuário no painel, para a conversa consigo mesmo, com ':)' e '<3' no meio e ':P' no fim: digitação e envio com verified true, e o balão relido no WhatsApp Web igual ao texto aprovado, sem emoji. Falta só o usuário olhar no celular.
