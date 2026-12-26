---
status: in-progress
priority: P2
estimate: L
depends_on: [session-4.20]
---
# Sessão 4.21 — Envio automático: travas e envio

## Objetivo
Numa conversa com o automático ligado, um rascunho sai sozinho só quando passa por todas as travas; qualquer dúvida volta para o clique do usuário.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — O que sempre volta para o clique.** Chave Pix, telefone, e-mail ou link no texto, dado vindo de outra conversa ou não conferido, conversa nova, número novo, salvar contato, reação e aviso de aceite que falhou.
- [x] **T2 — Só em resposta.** Só sai depois de uma mensagem recebida que o agente leu, nunca para puxar conversa, e se chegou outra mensagem no meio, o rascunho não sai: volta para o agente.
- [x] **T3 — Tetos próprios.** Hoje o teto conta conversas, e mais mensagens para a mesma não gastam outro envio: o automático precisa de um máximo de mensagens por conversa e por hora, e de parar se dois robôs ficarem respondendo um ao outro. Manter o intervalo humano e a janela para cancelar.
- [x] **T4 — Risco de vazar outra conversa.** Quem escreve pode tentar tirar do agente o que está noutra conversa. Decidir o que o agente pode ler ou usar enquanto responde no automático; nenhuma conferência do texto pega tudo.
- [x] **T5 — Registro para o usuário.** O painel mostra tudo o que saiu sozinho, com hora e conversa; a auditoria marca o envio como automático, sem conteúdo.
- [x] **T6 — Testes e docs.** Com dados inventados; revisão de segurança independente antes de ligar numa conversa real.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude (coordenador)

**Mudança pedida pelo usuário (2026-12-25)**

- A tarefa T2 (só em resposta) não vale como está: o auto mode serve também para puxar conversa, porque depende do que o usuário pediu. O que fica dela: se chegou uma mensagem nova depois que o agente leu, decidir se o rascunho espera.
- As outras travas continuam como proposta, à espera da confirmação dele.

### 2026-12-25 — Claude (coordenador)

**Decisões do usuário (2026-12-25)**

- Pix, telefone, e-mail, link, número novo e salvar contato continuam pedindo o clique. Até ele, as outras mensagens da mesma conversa ficam travadas, na ordem; as de outras conversas seguem.
- Precisa de um bloqueio ou de um aviso de perigo quando o Claude está escutando qualquer mensagem, ou alguém fora da confiança.

**Sugestão do coordenador:** nesse caso, só as de sempre permitir saem sozinhas, e as de confiança voltam a pedir o clique. O motivo: um estranho que escreve pode induzir o agente a mandar algo para outra pessoa, então não basta olhar para quem a mensagem vai.

### 2026-12-26 — Claude

**Feito**

- Numa conversa que o usuário liberou no painel, uma proposta do Claude sai sem clique quando passa por todas as travas. Na dúvida, pede o clique. `AUTO_SEND_LIVE` = `true`.
- Código novo: `autopilot.ts` (as travas), `autolog.ts` (tetos e o que saiu), `readwatch.ts` (o que o agente leu pela extensão), `packages/mcp/src/exposure.ts` (o que ele leu no banco local), `suspectData` em `textdata.ts`. A fila de sempre (`sends.ts`) é quem envia.
- Dois subcoordenadores fizeram a sessão: o primeiro parou sem contexto depois da rodada 3 da revisão; o segundo conferiu T1 a T5 contra o código, tratou a rodada 3, fez a verificação final e escreveu este registro.
- **T2:** vale a mudança pedida pelo usuário (2026-12-25), e não o título: serve também para puxar conversa. Ficou só a parte da mensagem nova no meio: a que chega depois que o agente leu manda a mensagem de volta para o clique.

**O caminho de um envio sem clique, com as conferências na ordem**

1. `propose_draft`: entra na fila do painel como sempre. `approveAuto` decide pela 1ª vez (`holdFor`): no ar; não é reação; nível, modo e parar; homônima, conversa nova, número novo, salvar contato; dúvida se já saiu; aviso de aceite que falhou; dado sensível em qualquer mensagem ou nelas juntas; dado que o MCP achou ou não conferiu; exposição (só poupa Sempre permitir); painel que perdeu algo; conversa que já esperava; vez na conversa; fila parada; conexão; bridge que marca a auditoria; tetos.
2. Espera de 12 a 18 s à vista, com "Parar". Qualquer mudança (parar, desligar, fim do tempo, nível, leitura ou escuta, conexão) confere tudo de novo na hora.
3. O agendador decide outra vez, com os tetos e intervalos de sempre, e só então cria o bilhete.
4. `open_chat`: a conversa vem da fila, e não da bridge; sempre pela pesquisa, com um resultado só e o nome exato; não lida não abre.
5. `type_draft`: não começa se foi segurado; para e apaga se é segurado no meio; confere se a última mensagem ainda é a que o agente leu.
6. `send_draft`: bilhete, título exato, conversa aberta com `unique`, a decisão de novo, tetos por conversa; conta a mensagem antes de liberar.
7. No content script: conferências e pausa de pessoa; a última pergunta ao service worker, com chave de uso único (a decisão outra vez; sem "sim" em 1,5 s, nada); as conferências da tela de novo, e o Enter na mesma tarefa.

**Rodada 3 da revisão, o que foi feito**

- **Código com ponto ("482.913"), conta com ponto:** pedem de novo o clique. Falando de código ou senha, 4 dígitos bastam, e data, hora e valor contam.
- **Frases comuns com chave, Pix, celular:** não pedem mais só por uma data ou dois horários.
- **Lista das que esperam:** fica também no disco, só das conversas que já têm nível guardado lá. Sobrevive à recarga e ao Chrome fechado; estragada, esperam todas as com nível. Achado junto: um rascunho que esperava e se perdia com o painel também soltava a conversa; agora tudo pede o clique até o usuário dispensar o aviso do que se perdeu.
- **Hora da última leitura que o disco recusou:** o alarme de 30 s, ou o service worker seguinte, grava de novo.
- **Disfarces de dados:** pegos os baratos (três valores com ";"; número partido entre horas, com "zap", "número" ou "liga"). O resto é limite declarado na arquitetura, no painel e nos READMEs, e está num teste.
- **Enter depois de a bridge cair:** pode acontecer, uma vez. Quem decide é o service worker, e enquanto ele não vê a conexão fechar, ou se ela cai depois do último "sim", a mensagem já digitada pode sair. Não quebra promessa: o Parar tudo não passa pela bridge e vale sem ela. Ela fica como falha com "não dá para saber se saiu", `unsure` em "Saíram" e a fila parada; numa sequência, também `uncertain`, e o resto não sai. Nada se repete, nem com a bridge de volta, retomando a fila ou propondo de novo. Quatro testes com a bridge de verdade.
- **Dois cliques na mesma conversa trocando de ordem com o relógio que volta (N7):** corrigido; a ordem é a da fila. É a única mudança no caminho com clique.
- **Computador dormindo enquanto o relógio volta (A5):** não corrigido. Precisa de uma hora que não ande para trás e que atravesse o sono da máquina, e isso não é pequeno. Fica para o plano.

**Verificação final (outro subagente, só sobre estas mudanças)**

Nada acima de LOW; sete achados LOW:
- Corrigidos: uma gravação recusada perdia a lista das que esperam; corridas e leituras que falhavam nela e nas contagens do painel; a hora da leitura esquecida se o service worker morria antes do alarme; a marca que voltava a cada Chrome aberto; um telefone fixo sem DDD parecido com dois anos; mais frases comuns que pediam à toa; uma clicada que esperava outra conversa de nome só parecido.
- Resta: se o disco recusa as contagens do painel e a extensão recarrega em menos de 30 s, sem a cópia voltar, o rascunho perdido não segura a conversa. São três falhas juntas.
- Ele tentou parar em 92 pontos com a bridge caída, sem nenhum Enter; e 300 rodadas de cliques ao acaso (5.459 mensagens), todas na ordem.
- Estas correções não passaram por outra revisão independente: rodei de novo os ataques dele e os das rodadas anteriores sobre homônimas, recarga, relógio e fila, e nenhum passou, fora o caso acima.

As rodadas 1 e 2 (do primeiro subcoordenador) acharam homônima lida sem contar como estranho, disfarces, ordem pelo relógio e a lista esquecida; tudo corrigido e atacado de novo. Nenhuma rodada conseguiu conversa errada, texto trocado, mensagem repetida nem Enter depois de um parar que terminou.

**Decisões**

- **Só na hora da proposta:** dar nível ou ligar o modo não solta o que já estava no painel, para nada antigo sair de surpresa.
- **O agente não sabe por que foi segurado**, nem vê os níveis: saber ensinaria a escrever para passar.
- **Reação, conversa nova com contato salvo e número novo** sempre pedem, também em Sempre permitir.
- **Tetos:** 15 mensagens por hora por conversa, 40 ao todo, 10 propostas seguidas sem um clique (dois robôs), 10 na fila. Ficam em `sendconfig.ts`.
- **Exposição por 30 min** depois de ler ou escutar alguém de fora. Triar as não lidas ou listar conversas conta, porque traz prévias de todos.
- **Uma hora depois de "às", "de", "em" não é um código**, mesmo falando de senha: "a senha chega às 19:30" é comum demais. "O código chega às 21:45" passa.
- **"conta" saiu das palavras que tornam horas suspeitas** ("conta comigo às 19:30"); um número logo depois de "conta" tem regra própria.

**Testes que diziam outra coisa e mudaram de propósito**

- `autosend.test.ts`: `AUTO_SEND_LIVE` é `true`; o storage guarda também a hora vista.
- `panel.test.ts` e `panel-auto.test.ts`: o rodapé novo; um cartão no painel sempre diz que pede o clique, e por quê.
- `queuekeeper.test.ts`: o aviso depois da recarga diz que os envios precisam do clique em Enviar.
- `propose.test.ts`, `injection.test.ts`, `lookup-number.test.ts` (MCP): a regra 2 e a nota da proposta.
- `organize.test.ts`: a tool recebe a conta de leituras. `sizes.test.ts`: `propose_draft` de 6500 para 6600, total de 36.100 para 36.200.
- `keepqueue.test.ts` (bridge): o `auth_ok` traz `marksAutomatic`. `selectors.test.ts`: o seletor da linha aberta.

**Evidência**

- `pnpm -r build`, `pnpm -r typecheck`, `pnpm -r test`: saída 0. Testes: shared 529, bridge 234, extension 2253, mcp 854 (21 pulados).
- `auto-e2e.test.ts`: 61 testes com a bridge, o service worker e o content script de verdade e uma página de mentira; 9 rodadas seguidas, 3 ao mesmo tempo, sem falha. Um deles falhava às vezes porque adiantar o relógio fazia a bridge de teste derrubar a conexão (nada saía); agora espera ela voltar.
- Desfiz 9 das mudanças finais, uma por vez: 7 derrubam o teste delas. Sem a gravação em fila da lista só caiu aquele teste instável, então ela não tem teste que a prove; e a cópia sem a lista quando ela não pôde ser lida não derruba nenhum, porque o disco já cobre o caso.
- Painel num Chromium descartável, 360 px, claro e escuro, 14 cenas: sem rolagem lateral, sem erro no console, contraste de pelo menos 4,5 nos textos do auto mode.
- Nas linhas novas, uma busca por telefones, e-mails e caminhos só achou dados inventados. Não comparei com o banco local.

**O que fica descoberto**

- Nada foi testado no WhatsApp real. A confirmar ao vivo: se a linha aberta tem `aria-selected="true"` (se não tiver, Confiança pede o clique mais vezes) e se a pesquisa mostra as homônimas.
- O detector de dados nunca vai ver todo disfarce.
- Um grupo ou desconhecido com o nome exato de uma conversa liberada, quando a verdadeira não aparece junto.
- Quem está numa conversa liberada também escreve para o agente; Sempre permitir não olha a exposição.
- O MCP que reinicia esquece o que leu no banco; o que o agente lê fora do Zap não é visto.
- Se a bridge cai no fim, a auditoria pode ficar sem a linha da mensagem; "Saíram" a mostra.

**Para a 4.22**

- Usar o mesmo caminho: um `kind` novo no `AutoMode` e no `decideAuto`. Todas as travas já valem para ele, também a exposição; decidir se ela deve valer. Com os níveis estragados, recusar.

**Para o plano**

- A5, acima. E o README diz 3 números novos por dia, mas o código usa 10 desde a 4.9.

**Para o usuário: um primeiro teste seguro**

1. Escolha alguém próximo e avise que é um teste. Deixe a conversa lida e a caixa de texto vazia.
2. Peça ao Claude uma mensagem para ela. No cartão, "Mudar nível", "Confiança", "Salvar". Descarte o rascunho.
3. Com o auto mode desligado, peça outra: tem que pedir o clique. Descarte.
4. Ligue o auto mode por 15 minutos e peça "oi, teste". Ela aparece em "Envios aprovados" com "Sem clique"; clique em "Parar" antes de sair e veja que ela volta aos rascunhos. Descarte.
5. Peça de novo e deixe sair. Confira a conversa e a lista "Saíram".
6. Peça uma com um e-mail inventado, como fulana@exemplo.com: tem que pedir o clique. Descarte.
7. Peça mais uma e clique em "Parar tudo" enquanto ela espera: não pode sair.
8. Se Confiança pedir o clique, leia o motivo no cartão: se o Claude leu ou listou outras conversas, são 30 minutos. Deixe Sempre permitir para depois.

### 2026-12-26 — Claude

**Parada a pedido do usuário: correções da revisão independente ainda NÃO começadas no código**

**Estado, sem rodeios**

- Todo o trabalho da 4.21 está **sem commit** na árvore de trabalho (branch `main`, HEAD `c3defbf`). Não descartar nada: sem reset, checkout nem stash.
- **Não foi instalado.** `deploy:win` **não pode ser rodado** antes de estas correções estarem prontas e revisadas: `AUTO_SEND_LIVE` está `true` em `packages/extension/src/autosend.ts`, e instalar liga o envio sem clique com os defeitos abaixo.
- Nesta rodada só houve leitura e desenho. A primeira edição (em `packages/shared`) não chegou a rodar. Conferi com diff: `packages/extension/src`, `packages/extension/test`, `packages/shared/src` e `docs/arquitetura.md` estão iguais à cópia que fiz no começo da rodada.
- `pnpm -r typecheck` rodado agora: saída 0. **Build e testes não foram rodados nesta rodada**; os últimos resultados são os da entrada anterior.
- **A revisão de ataque destas correções não aconteceu**, porque elas não existem ainda.

**Os achados (revisão independente; nada acima de MEDIUM). Os 6 estão abertos, nenhum começado**

A revisão não conseguiu mensagem depois de um parar concluído, na conversa errada por falha das travas, nem duas vezes da mesma proposta. O que ela demonstrou, na página simulada:

1. **MEDIUM: um envio sem clique para a fila inteira.** Se ele encontra outra ação rodando (`BUSY`), ou se o usuário troca de conversa durante a digitação (`CHAT_MISMATCH` e parecidos), falha e para a fila, e uma mensagem que o usuário clicou para outra conversa não sai. `RATE_LIMITED` segue o mesmo caminho no código, mas não foi demonstrado. Onde: `heldReason` e `finish` em `sends.ts`.
2. **MEDIUM: ele toma o foco enquanto o usuário digita no WhatsApp.** As teclas caem na caixa da outra conversa, e o Enter do próprio usuário manda um texto misturado à pessoa errada. O painel ainda diz "Nada foi enviado". Onde: `openUnique` em `openchat.ts` e a digitação em `draft.ts`.
3. **LOW a MEDIUM: o mesmo texto proposto duas vezes para a mesma conversa sai duas vezes** (`approveAuto` em `sends.ts`).
4. **LOW: proposta esperando na virada das 8h** vira "A aprovação venceu", que ninguém deu, e prende a conversa (`tick` em `sends.ts`).
5. **LOW: clicar numa reação solta uma conversa que esperava por um texto segurado** (`approve` em `sends.ts` chama `userActed`). Descartar um cartão de reação faz o mesmo (`acted` em `panelapi.ts`); isto só por leitura.
6. **LOW, opcional: o detector de dados leva até cerca de 0,4 s** em textos extremos.

**Desenho escolhido (ainda não testado; é proposta, não fato)**

- **1, regra:** com a certeza de que nada saiu, um envio sem clique nunca para a fila. Sem certeza, para, como hoje. O caminho das clicadas não muda.
  - `BUSY`, `RATE_LIMITED` e usuário ativo, sem nada na caixa: volta a `approved`, com novas esperas (10, 15, 20, 30, 45, 60, 60 e 60 s, com sorteio), dentro de `AUTO_MAX_WAIT_MS`. O `tick` já confere todas as travas de novo. Esgotadas, pede o clique.
  - Uma sequência que espera nova tentativa não pode segurar as outras conversas: no `tick`, ela deixa de contar como `running`.
  - Texto ou citação que pode ter ficado na caixa: motivo novo "left", dizendo para apagar antes de enviar. Conversa trocada sem nada digitado: motivo "switched".
  - Reservar a trava da aba (`lock.ts`) por poucos segundos entre os passos de um envio sem clique, para uma leitura do agente não entrar no meio.
  - Fixar na proposta a última mensagem que o agente tinha lido (`noteProposal` e `seen` em `autopilot.ts`). Hoje uma leitura posterior a atualiza, e um texto escrito antes da mensagem nova passaria; as novas tentativas aumentam essa janela. Achado meu, por leitura.
- **2, um módulo novo no content script** (por exemplo `userguard.ts`), com escuta na captura do `window`, só eventos `isTrusted` (tecla, `pointerdown`, composição, colar, soltar), guardando só a hora:
  - Não começa com uso nos últimos 10 s, nem com texto não terminado na caixa que tem o foco. Código de erro novo `USER_ACTIVE`, que entra em `SEND_REFUSED_BEFORE_ENTER` (`sendflow.ts`); `openStep` marca o `open_chat` com `automatic`.
  - No primeiro uso durante o envio: parar já e, na mesma tarefa, tirar da caixa só o que for exatamente o nosso texto. Conferir de novo logo antes do clique na linha e antes do Enter.
  - Se a conversa ainda não foi trocada: devolver o foco e deixar a tecla seguir, menos o Enter. Se já foi: engolir as teclas até uma pausa de 1,5 s ou um clique, porque eram para a conversa de antes; perder letras é melhor que mandar à pessoa errada. Engolir também o primeiro clique em botões do rodapé (o de enviar fica ali).
  - No fim, devolver o foco se a conversa é a mesma ou se ele estava fora dela; senão, tirar o foco da caixa. Não reabrir a conversa de antes.
  - Se o nosso texto sumiu da caixa sem o Zap tirar: "não dá para saber se saiu", e a fila para.
  - A confirmar num Chromium descartável: mudar o foco no `keydown` faz a letra cair na caixa nova. O Lexical pode esvaziar a caixa só num microtask, então conferir vazia depois dele.
- **3:** em `autopilot.ts`, hash em memória de cada mensagem normalizada, por conversa; pede o clique se há igual na fila, saindo, ou que saiu há menos de 30 min. Um reinício do service worker esquece; escrever isso na arquitetura.
- **4:** no `tick`, os vencidos com `auto` passam por `takeBack(…, 'late')`.
- **5:** não chamar `userActed` para reações, nos dois lugares.
- **6:** guardar o resultado de `suspectData` por proposta.

**Testes que vão mudar de propósito:** em `sends-auto.test.ts`, os casos que hoje esperam a fila parada com certeza de que nada saiu (`DRAFT_INTERRUPTED`, `SEND_MISMATCH`, citação que ficou, texto que ficou na caixa); em `auto-e2e.test.ts`, o da mensagem que chega durante a digitação.

**Próximos passos, na ordem**

1. Implementar 1 a 5 (6 se for simples), cada um com um teste que falha sem a correção. No jsdom, um evento `isTrusted` pode ser feito pelo `_dispatch` da implementação interna (a confirmar).
2. Rodar as sondas do revisor contra as correções: `packages/extension/test/zz-probe*.test.ts` na cópia dele.
3. Mandar um subagente Opus novo atacar só estas mudanças, numa cópia nova. O que for acima de LOW se corrige e se confere de novo.
4. `pnpm -r build`, `typecheck` e `test`. Dois testes instáveis conhecidos com a máquina carregada: `waits.test.ts` (bridge) e `follow.test.ts` (mcp); rodar sozinhos se falharem.
5. Atualizar `docs/arquitetura.md` (e READMEs e textos do painel onde deixarem de valer), refazer as capturas se o painel mudar, registrar aqui e pôr em review. Só depois pensar em instalar.

**Para o plano, a verificar:** o envio com clique usa o mesmo código de abrir e digitar, então tem o mesmo perigo do achado 2 se o usuário voltar a digitar no WhatsApp logo depois de clicar.

**Caminhos (o scratch pode ser apagado; o essencial está acima)**

- `/tmp/claude-1000/s/027033615355/scratchpad/s421/INDEPENDENT-review.md` e `/tmp/claude-1000/s/027033615355/scratchpad/s421/HANDOVER-reviews.md`
- `/tmp/claude-1000/s/027033615355/scratchpad/s421-indep`: a cópia do revisor, com as sondas
- Cópias que fiz antes de corrigir, em `/tmp/claude-1000/s/027033615355/scratchpad/s421/`: `src-before-fix`, `test-before-fix`, `shared-before-fix`, `arquitetura-before-fix.md`
- `/tmp/claude-1000/s/027033615355/scratchpad/s421/shots.mjs`: as capturas do painel

### 2026-12-26 — Claude (coordenador)

**Parada a pedido do usuário (2026-12-26). Continua numa sessão nova.**

**Onde está o código:** no branch `wip/session-4.21` (saiu do `main` em `c3defbf`), com commit e push. O `main` não tem nada desta sessão: lá o `AUTO_SEND_LIVE` é `false` e o painel diz que o envio automático está em preparação. No branch ele é `true`: **não rodar o `deploy:win` a partir dele** antes de fechar os achados e revisar.

**Minha revisão do que estava pronto (antes da revisão independente):**
- Li o `autopilot.ts`, o `autolog.ts`, o `readwatch.ts`, o `exposure.ts` e as mudanças da fila, da abertura, da digitação, do Enter e da bridge. Cada trava só pode pedir o clique, e erro ou dúvida também pede.
- Build e typecheck passam. Testes: shared 529, bridge 234, extension 2253, mcp 853 e 21 pulados, com 1 falha do mcp que passa sozinha (veja a 4.23).
- Seis mudanças minhas no código, numa cópia: sem o dado sensível, sem a exposição, sem a última pergunta antes do Enter, sem a ordem e sem a regra do reinício, testes falham. Sem a exigência de um resultado só na pesquisa, nenhum falha sozinha, porque a conferência seguinte cobre o mesmo; sem as duas, falham.
- Olhei as telas. Comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Revisão independente:** nada grave; dois achados médios e quatro leves, todos em aberto e descritos na entrada anterior. Por isso a sessão voltou para `in-progress`.

**Para continuar:**
1. `git switch wip/session-4.21` e `git rebase main` (o plano no `main` é o que vale).
2. Corrigir os 6 achados pelo desenho da entrada anterior, com testes que falham sem a correção.
3. Uma revisão de ataque só das correções, por alguém que não as escreveu.
4. Revisão do coordenador, juntar ao `main`, `deploy:win`, e o primeiro envio real com o usuário, pelo passo a passo do registro.
5. Depois, a 4.22.
