---
status: done
priority: P2
estimate: M
assignee: claude
done_at: 2026-12-23T18:24:52-03:00
---
# Sessão 4.13 — Enviar várias mensagens curtas em sequência

## Objetivo
Em vez de uma mensagem gigante, o Claude propõe uma sequência de mensagens curtas para a mesma conversa; o cartão do painel mostra todas, na ordem, o usuário aprova com um clique só, e elas saem uma após a outra, com pausas como numa conversa normal.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Proposta em sequência.** propose_draft aceita uma lista de mensagens curtas (com um máximo) para uma conversa; as descrições da tool orientam a dividir um texto longo como uma pessoa faria. Hoje a fila guarda um rascunho por conversa, e uma proposta nova substitui a pendente.
- [x] **T2 — Cartão do painel.** Mostra todas as mensagens como balões, na ordem; editar, tirar uma ou descartar tudo; um clique em Enviar aprova exatamente o que está à vista.
- [x] **T3 — Envio um após o outro.** Cada mensagem é digitada, conferida e enviada como hoje, com pausa variável pelo tamanho; a citação só na primeira; conta como uma conversa no teto do dia e respeita o limite de ritmo.
- [x] **T4 — Parar no meio.** Se a pessoa responder no meio, ou uma mensagem falhar ou não for conferida, o resto não sai e o painel diz o que já saiu e o que falta; nunca repete uma que saiu; vale também na recarga da extensão.
- [x] **T5 — Testes e teste ao vivo.** Com dados inventados; ao vivo na conversa do usuário consigo mesmo e, com o pedido dele, num grupo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**Andamento: T1 a T4 prontas; T5 com os testes prontos e o teste ao vivo esperando a aprovação do usuário no painel. Nada foi para o git.**

**O que foi feito**
- **T1:** o `propose_draft` aceita `messages` (até 6, no máximo 4000 caracteres somadas) no lugar de `text`; a descrição orienta a dividir como uma pessoa. É um rascunho só na fila.
- **T2:** o cartão mostra todas como balões, com Editar e Tirar em cada uma, Descartar tudo e um botão "Enviar as N". O service worker confere a lista inteira contra a fila.
- **T3:** um item só na fila de envios; a bridge recebe só a mensagem da vez, com bilhete e conferências próprios. Citação só na primeira, uma conversa nos tetos, pausa que cresce com o tamanho da próxima. Sem vaga no limite de ritmo no meio, espera e tenta de novo.
- **T4:** cada mensagem só sai se a última da conversa ainda for a que o Zap acabou de mandar (`SEQUENCE_INTERRUPTED`). Parou, o painel mostra o que saiu, o que pode ter saído e o que falta; o resto só sai com outra aprovação. Vale na recarga da extensão.

**Decisões**
- Sequência não vale para número novo nem se aceita (só enviar).
- Sem saber se uma saiu, o resto volta aos rascunhos com uma pergunta no cartão, e nada se aprova nem se substitui até a resposta.
- "Parar depois desta" (não estava no plano): sem ele, não daria para interromper com uma mensagem saindo.
- Com duas conversas de mesmo nome, a sequência para depois da primeira, em vez de arriscar a errada.

**Revisão independente:** nenhum envio sem aprovação nem repetição sozinha. Cinco defeitos corrigidos; o principal: parar podia falhar e a sequência continuava.

**Evidência:** shared 229, bridge 179, extension 1751, mcp 643 (17 pulados), typecheck limpo. Um teste antigo do mcp (`bridgeup`, bridge que não sobe) falhou uma vez e passou nas 4 rodadas seguintes; este trabalho não mexe nesse código.

### 2026-12-23 — Claude

**Teste ao vivo (2026-12-23), na conversa do usuário consigo mesmo, aprovado por ele no painel**
- **Sequência inteira:** 4 mensagens com um clique, em cerca de 1 minuto, cada uma conferida. Relidas na conversa: na ordem, uma vez cada. A contagem do dia não subiu (a conversa já tinha contado).
- **Resposta no meio:** depois da primeira de 4, o usuário escreveu do celular. A segunda parou no `type_draft` com `SEQUENCE_INTERRUPTED`, antes de digitar; a fila parou com 1 de 4. Relida: só a primeira está na conversa.
- A proposta passou pela tool nova do MCP (`messages`).

**Não testado ao vivo:** num grupo (depende de um pedido do usuário, que ainda não veio), a resposta que chega durante a digitação, a citação na primeira, conversa nova com contato, "Parar depois desta" e a recarga no meio. Esses casos só têm teste automático.

**Follow-up:** sessão 4.14 (backlog): "Cancelar envio" de uma mensagem avulsa pode dar erro e ela sair mesmo assim.

**Para o usuário**
- No painel, descartar a sequência de teste que parou e clicar em "Retomar envios".
- Dizer se quer o teste num grupo, e qual.
- Nada foi para o git.

### 2026-12-23 — Claude

**Aceita pelo usuário (2026-12-23).** Commits `4c74239` (código) e `80ed582` (plano), com push na `main`; valem no lugar do "nada foi para o git" das entradas de cima. O teste num grupo não foi feito.
