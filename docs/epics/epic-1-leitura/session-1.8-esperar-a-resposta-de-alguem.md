---
status: review
priority: P2
estimate: L
---
# Sessão 1.8 — Esperar a resposta de alguém

## Objetivo
A pedido do usuário, o agente espera a resposta de uma conversa e fica sabendo assim que ela chega, já com as mensagens que a pessoa mandou em sequência, sem consultar a lista em laço.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Perceber a mensagem nova.** A extensão observa a linha da conversa na lista (MutationObserver), sem clicar, sem abrir e sem mexer na página. Conferir ao vivo com a janela coberta, com a conversa fora das linhas montadas e com a conversa já aberta. Uma reação ou uma mensagem do próprio usuário não conta como resposta.
- [x] **T2 — Juntar a sequência.** Depois da primeira mensagem, esperar alguns segundos sem mensagem nova (com um máximo) antes de avisar. Ver se a lista mostra que a pessoa está digitando, para esperar mais.
- [x] **T3 — Avisar o agente.** Decidir a forma: uma tool do MCP que fica esperando, ou um comando que o Claude Code roda em segundo plano e que acorda o agente quando termina. Conferir o tempo máximo de uma tool, o cancelamento e o que acontece se a bridge ou o WhatsApp cair no meio.
- [x] **T4 — Regras de segurança.** Só uma conversa que o usuário pediu, com prazo máximo. O aviso não abre a conversa: ler uma não lida continua exigindo a autorização dele. O conteúdo vai dentro do delimitador, uma mensagem escondida continua escondida, e a resposta nunca autoriza ação. Nada é enviado sem o clique no painel.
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

- Pode fazer. Pedir para esperar ou acompanhar uma pessoa já autoriza o Zap a abrir a conversa dela, mesmo não lida, só para as escolhidas; ela volta como não lida, só com a bolinha.
- A sequência tem também um máximo de mensagens, para quem manda muitas sem parar: ao chegar nele, o agente é avisado com o que há.
- Silenciar uma conversa barulhenta por um tempo fica na 1.9, mas a forma feita aqui já deve permitir isso.

### 2026-12-25 — Claude

**O que foi feito**

- Tool nova `wait_for_message` `{chat, timeout_minutes?}`: o agente a chama uma vez e é acordado quando a pessoa responde, com a sequência já junta. Detalhes em docs/arquitetura.md, "Esperar a resposta de alguém".
- **T1:** `packages/extension/src/watch.ts` observa a linha da conversa (MutationObserver), só lendo; `watchhub.ts` liga a página à bridge por uma porta do Chrome.
- **T2:** `packages/bridge/src/waits.ts` junta a sequência: 8 s sem mensagem nova, com teto de 60 s e de 20 mensagens; `stop` diz qual fechou.
- **T3:** `POST /wait` na bridge, que fica aberto, e `packages/mcp/src/wait.ts`.
- **T4:** prévias no delimitador e com as mensagens escondidas trocadas; a nota do aviso diz até onde vai a autorização; auditoria só com a conversa e o fim.
- **T5:** testes, docs/arquitetura.md, docs/dom-map.md, docs/textos-do-mcp.md e os dois READMEs.

**Decisões e motivos**

- **Uma tool que só responde no fim, e não um comando em segundo plano.** O Claude Code põe sozinho em segundo plano uma chamada de MCP com mais de 2 min e entrega o resultado como aviso (documentação e teste). Um comando pediria permissão de shell e poria o conteúdo num arquivo, fora do delimitador. As tasks do MCP iriam para segundo plano na hora, mas exigem a revisão 2026-07-28 do protocolo, que o SDK 1.x daqui não fala.
- **O que decide é a contagem de não lidas.** Sem ela subir, vale a última mensagem ser outra, recebida, com a hora andando ou de agora, e a linha igual por 1,5 s.
- **Nome exato.** Um que só muda em acento pode ser outra pessoa. Fora das linhas desenhadas, o nome tem que ser de uma conversa que o banco local já viu, para não esperar à toa. Homônimas são recusadas.
- **Mensagem não lida que já estava lá, ou do minuto do pedido, conta** (`already`): um aviso a mais é melhor do que perder a resposta.
- **Esperar de novo em até 15 min parte de onde a anterior acabou**, então o que chega enquanto o agente cuida do aviso não se perde.
- **A autorização de abrir a conversa ficou na nota do aviso, não nas instruções:** é ali que ela é usada, e as instruções não têm folga até 2048 caracteres.
- **Máximos aumentados de propósito:** `wait_for_message` 1150 (tem 1097) e o total de 33650 para 34650 (tem 34587).

**Desvios**

- O plano dizia que ler uma não lida continuaria exigindo autorização à parte; valeu a decisão do usuário registrada acima.
- "Digitando" não estende a espera: não foi visto ao vivo.

**Evidência**

- `pnpm -r build` e `pnpm -r typecheck`: ok. `pnpm -r test`: shared 383, bridge 197, extension 1842, mcp 817 passaram e 21 pulados; nenhuma falha.
- 23 regras tiradas do código uma a uma: em todas, algum teste novo falhou.
- Extensão de verdade num Chromium descartável, com uma página inventada no lugar do WhatsApp, bridge e MCP em pasta e porta temporárias: a sequência juntou; reação e mensagem do usuário não acordaram; cancelar, recarregar a página, recarregar a extensão, matar a bridge e fechar a aba acabaram a espera em até 0,3 s; nenhum observador ficou vivo nos quatro casos em que deu para contar (fim normal, cancelamento, extensão recarregada, bridge morta).
- Claude Code 2.1.358 (`claude -p`, com o limite de segundo plano em 8 s) e extensão simulada: o agente respondeu a outra pergunta durante a espera, foi acordado, leu a conversa e propôs o rascunho; pedir para parar chegou à extensão. Foi antes das correções da revisão.
- Uma revisão independente achou 8 problemas, 7 deles corrigidos com teste; do das mensagens apagadas e editadas no mesmo minuto, sobrou o que está nos limites.
- **WhatsApp real, só leitura:** o Chrome do Zap foi fechado e reaberto com a porta de depuração, com a fila vazia; 40 min observando 20 linhas; 1 mensagem chegou: texto e hora mudaram juntos, e a contagem 26 ms depois. O Chrome foi reaberto sem a porta, e o WhatsApp responde.

**Limites**

- Não confirmado ao vivo, porque não aconteceu na sonda: janela coberta, conversa aberta em foco, linha subindo para o topo, reação chegando, "digitando" e mensagem apagada. A extensão nova também não foi instalada no Chrome do Zap.
- O modo interativo do Claude Code (os 2 min) vem da documentação; o teste foi com `claude -p`.
- Arquivadas não aparecem na lista; com a lista rolada, a mensagem só é vista na volta ao topo; duas iguais no mesmo minuto, sem contagem, valem uma; editar ou apagar no mesmo minuto pode acordar à toa.

**Para a 1.9**

- Esperas e observações são por id, com a sequência separada por conversa, e a resposta do `/wait` já é um fluxo de linhas que pode levar vários avisos. Silenciar é deixar de aplicar os eventos de uma conversa na bridge.

**Para o usuário**

- Depois da instalação: pedir "me avisa quando Fulano responder", continuar conversando e ver o aviso chegar, de preferência uma vez com a janela do WhatsApp coberta e outra com a conversa aberta.
- Se os 2 min até a conversa ficar livre incomodarem, `CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS` no ambiente do Claude Code encurta isso (vale para todos os MCPs).

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.**

- Li o código inteiro. A observação só lê a lista; a porta do Chrome amarra a página, a extensão e a bridge, e todo fim passa por um lugar só, que para o observador. O `/wait` tem o portão do `/rpc`, e a observação não pode ser aberta pelo `/rpc`.
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 197, extension 1842, mcp 817 e 21 pulados).
- Quatro mudanças minhas no código, uma por vez (sem o máximo de mensagens, sem o cancelamento, reação contando como mensagem, prévia escondida passando): em todas, testes falham. O código voltou igual.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Falta ver no uso real:** uma mensagem chegando com a janela coberta e com a conversa aberta, e a chamada indo para segundo plano numa conversa interativa.
