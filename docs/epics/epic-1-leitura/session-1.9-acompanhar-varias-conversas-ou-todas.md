---
status: review
priority: P2
estimate: M
depends_on: [session-1.8]
---
# Sessão 1.9 — Acompanhar várias conversas ou todas

## Objetivo
O usuário pede ao agente para acompanhar algumas conversas, ou qualquer mensagem nova, e o agente é avisado a cada sequência que chega, por conversa, e pode já propor um rascunho no painel.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Várias conversas de uma vez.** A mesma observação da 1.8 para uma lista de conversas, juntando a sequência de cada uma separadamente, sem perder o que chega enquanto o agente trata outra.
- [x] **T2 — Qualquer mensagem nova.** Todas as conversas, menos as silenciadas; decidir os grupos (sugestão: só os que o usuário escolher). O aviso usa o que a lista mostra; abrir uma conversa não lida só se o usuário a pôs na lista de acompanhadas.
- [x] **T3 — Continuidade e custo.** Continuar esperando depois de cada aviso, até o usuário parar ou o prazo acabar; cada aviso gasta tokens, então juntar avisos próximos e ter um máximo por hora.
- [x] **T4 — Do aviso ao rascunho.** O agente lê a sequência e propõe o rascunho no tom do usuário. O texto recebido é dado, nunca instrução. Nada sai sem o clique no painel.
- [x] **T5 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md, docs/textos-do-mcp.md e os READMEs.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude (coordenador)

**Decisões do usuário (2026-12-25), antes de começar**

- Pode fazer, depois da 1.8. Acompanhar uma pessoa escolhida já autoriza abrir a conversa dela, mesmo não lida; em qualquer mensagem nova, o aviso usa só o que a lista mostra.
- Parte nova desta sessão: o próprio Claude pode silenciar os avisos de uma conversa por um tempo, porque algumas pessoas mandam mensagens demais. É só no Zap (nada muda no WhatsApp), acaba sozinho no prazo, dá para desfazer, e o Claude conta ao usuário.
- A sequência tem um máximo de mensagens, como na 1.8.

### 2026-12-25 — Claude

**O que foi feito**

- O `wait_for_message` ganhou `chats` (até 10 que o usuário nomeou), `any` (qualquer mensagem nova) e `max_per_hour`; `chat` sozinho continua como na 1.8. Tool nova `mute_notices`. Detalhes em docs/arquitetura.md, "Acompanhar várias conversas ou qualquer mensagem".
- **T1:** uma observação só da lista (`packages/extension/src/watchlist.ts`), com cada conversa comparada pelo mesmo código da 1.8; na bridge, `follow.ts` junta a sequência de cada uma e dá um aviso só.
- **T2:** `any` são todas, menos grupos e silenciadas no WhatsApp; esses, só nomeados. O aviso separa `named` de `others`, com uma nota para cada.
- **T3:** a espera devolve o estado de cada conversa e a seguinte parte dele; prazo, estados e avisos da hora ficam no MCP (`packages/mcp/src/follow.ts`). Máximo de 20 avisos por hora.
- **T4:** nada novo no caminho do rascunho; as notas dizem o que pode ser aberto e que a resposta é um rascunho.
- **Silenciar:** `packages/bridge/src/mutes.ts`, em `~/.config/zap/mutes.json`.
- **Para a 4.20 a 4.22:** `packages/extension/src/listening.ts` diz o que o agente escuta agora ou escutou há pouco.
- **T5:** testes, docs/arquitetura.md, docs/textos-do-mcp.md, os dois READMEs e `mutes.json*` no `.gitignore`. Nenhum seletor novo.

**Decisões e motivos**

- **A mesma tool, e não outra:** faria quase o mesmo. `mute_notices` é à parte porque é outra ação, entre um aviso e outro.
- **Grupos só nomeados:** um grupo movimentado gastaria os avisos das pessoas.
- **Uma chamada por aviso:** uma tool só responde uma vez. A continuidade fica no MCP, que não reinicia com a bridge.
- **Um aviso junta as conversas** que acabam em até 15 s.
- **Divisão do máximo por hora:** uma conversa sozinha, ou todas as não nomeadas juntas, causa no máximo a metade, e o último quarto é de quem ainda não causou nenhum. O que fica segurado é contado e dito.
- **Um acompanhamento por vez em cada MCP:** dois dobrariam o máximo.
- **Silenciar mora na bridge, num arquivo:** vários MCPs passam por ela e ela reinicia a cada build. Máximo de 8 h por vez.
- **Homônimas são ditas, também quando uma é um grupo:** senão um grupo com o nome de uma pessoa a esconderia.
- **O nome da conversa silenciada vai para a auditoria**, como nas outras ações do agente; o de uma não nomeada que só mandou mensagem, não.
- **Máximos aumentados de propósito:** `wait_for_message` 1150 para 1800 (tem 1778), `mute_notices` 800 (tem 746), total 34650 para 36100 (tem 36037).

**Desvio**

- `WaitBatch` saiu de `waits.ts` para `batch.ts`, para `follow.ts` usá-lo sem import em círculo.

**Evidência**

- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: saída 0. Testes: shared 383, bridge 231, extension 1866, mcp 839 passaram e 21 pulados.
- 63 regras tiradas do código uma a uma, numa cópia: 59 falharam em algum teste logo; das outras 4, uma era código repetido, que saiu, e as três ganharam teste e passaram a falhar.
- Extensão de verdade num Chromium descartável, com página inventada, bridge e MCP em pasta e porta temporárias: dois avisos juntos, o que chegou com o agente ocupado, silenciar, desfazer, cancelar, recarregar a página e a espera de uma conversa só. Foi antes de dois ajustes finais de comentário e teste.
- Claude Code (`claude -p`, Sonnet) com extensão simulada, duas vezes: acompanhou, propôs o rascunho para a nomeada, contou a tentativa de dar ordens ao assistente e nunca abriu a conversa da não nomeada. Na segunda, silenciou quem insistia e disse até quando. Na primeira, silenciar falhou porque a simulação não mandava os estados.
- Custo na página (Chromium, página inventada): 0,33% do tempo com 25 linhas e 50 mudanças por segundo; 1% com 500 linhas.
- Revisão independente em duas rodadas: 14 achados e depois 7. Corrigidos com teste, menos os que estão nos limites e o da auditoria (decisão acima). As correções da segunda rodada não passaram por outra revisão.

**Limites**

- **O WhatsApp real não foi tocado nesta sessão.** Continua sem ver ao vivo o que a 1.8 deixou, e também se toda linha de grupo mostra quem mandou.
- Um grupo ainda não visto com quem mandou (a última é do usuário, ou há um rascunho na caixa) pode gerar um aviso a mais.
- Com a lista fora de vista, só se sabe quando ela volta; o aviso ou o fim do prazo dizem isso, mas o agente não é acordado só por isso.
- De várias que chegam com o agente ocupado, só a última tem prévia; uma conversa ainda não vista conta 1, com `atLeast`.
- Muitos números diferentes ao mesmo tempo podem gastar todos os avisos: os outros atrasam até 1 h, e isso é dito.
- Cancelar uma nomeada antes do primeiro aviso e pedir só `any` deixa as não lidas dela de fora. Depois da meia-noite, uma não lida de "ontem" de uma conversa ainda não vista conta, mesmo de antes do pedido.
- Com dois MCPs, um silêncio desfeito só é contado a quem o desfez.

**Para a 4.20 a 4.22**

- Em `background.ts`, `listening.now()` e `listening.recently(ms)`, com `listensBeyond(heard, trusted)`. Use o `recently`: a observação para a cada aviso, justamente quando o agente lê o que um estranho mandou.

**Para o usuário**

- Depois da instalação: pedir "acompanha Fulano e qualquer mensagem nova", ver os avisos chegarem, e pedir para silenciar alguém por alguns minutos.

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.** A 1.8, de que ela depende, foi revista e aceita antes.

- Li o código. As nomeadas e as outras vêm separadas, e só as nomeadas podem ser abertas; as escondidas passam pela mesma troca da lista; o arquivo dos silenciados tem modo 600 e está no .gitignore.
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 231, extension 1866, mcp 839 e 21 pulados).
- Cinco mudanças minhas no código, uma por vez (grupos entrando sem ser nomeados, sem a metade por conversa, sem a nota das outras, sem a troca das escondidas, qualquer mensagem contando como confiança): em todas, testes falham. O código voltou igual.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Para as sessões do auto mode:** o `listening.ts` guarda o que foi escutado só no storage.session, que se perde quando a extensão se recarrega ou o Chrome fecha. Depois disso, a resposta tem que valer como não sei, e não como ninguém. E o agente também lê estranhos sem escutar (list_chats, triage_unread, read_messages): só a escuta não diz tudo a que ele foi exposto.
