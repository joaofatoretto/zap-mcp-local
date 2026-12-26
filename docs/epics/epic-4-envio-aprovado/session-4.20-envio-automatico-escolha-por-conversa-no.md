---
status: review
priority: P2
estimate: L
---
# Sessão 4.20 — Envio automático: escolha por conversa no painel

## Objetivo
Só o usuário, com cliques no painel, liga o envio automático e escolhe em quais conversas ele vale; nas outras, tudo continua pedindo o clique em Enviar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Decisão do princípio.** Hoje nada sai sem o clique do usuário em cada envio (CLAUDE.md, docs, instruções do MCP, bridge e testes). Escrever a regra nova, que o usuário precisa confirmar antes: o clique passa a poder autorizar uma conversa por um tempo.
- [x] **T2 — Chave geral e listas.** Uma chave geral, desligada de fábrica, e por conversa: sempre pedir, padrão (pedir) ou automático. Sempre pedir ganha de tudo. Decidir se a chave geral sem lista pode valer para todas (sugestão: não).
- [x] **T3 — Só o usuário liga.** Nenhuma tool do MCP, método da bridge nem conteúdo do WhatsApp liga, muda ou prolonga o automático; o agente só pode ver que está ligado e sugerir ao usuário.
- [x] **T4 — Prazo e visibilidade.** Ligado por um tempo escolhido, com aviso claro no painel e no ícone, e um botão que para tudo na hora.
- [x] **T5 — Testes e docs.** Com dados inventados; conferir o painel num navegador isolado.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude (coordenador)

**Esclarecimento do usuário (2026-12-25)**

- O auto mode não depende de acompanhar conversas (1.8 e 1.9): é uma chave no painel, que só ele liga, para as mensagens da fila serem aprovadas sem o clique em Enviar.
- Por conversa, listas de sempre permitir e sempre pedir.
- Falta decidir, com ele: o que vale para uma conversa fora das duas listas com a chave ligada, e a confirmação da troca da regra do clique.

### 2026-12-25 — Claude (coordenador)

**Decisões do usuário (2026-12-25)**

Ele confirmou a troca da regra do clique: um clique dele no painel pode liberar envios, em vez de um clique por mensagem. Isto vale no lugar da T2 onde diferir. Níveis por conversa, que só ele muda, no painel:

- **Sempre permitir:** sai sem clique mesmo com o auto mode desligado.
- **Confiança:** sai sem clique só com o auto mode ligado.
- **Sem nível (o padrão):** pede o clique, com o auto mode ligado ou não.
- **Sempre pedir:** nunca sai sozinha, em modo nenhum. Ganha de tudo.
- **Modo perigoso** (auto mode para todas, sem olhar a confiança): fica na sessão 4.22, com um aviso forte.

Dado sensível continua pedindo o clique em todos os níveis; enquanto isso, as outras mensagens da mesma conversa esperam, e as das outras conversas seguem.

**Sugestão do coordenador, para a sessão conferir:** o botão que para tudo vale também para as de sempre permitir.

### 2026-12-25 — Claude

**Feito**

- A escolha do usuário está pronta no painel, e nada é aprovado nem enviado por causa dela: o auto mode com prazo, o "Parar tudo", o nível de cada conversa (no cartão do rascunho e numa lista) e a linha de cada cartão que diz se a mensagem pede o clique e por quê. O ícone mostra AUTO ou STOP.
- `packages/extension/src/autosend.ts` (novo): identidade, níveis, a função pura `decideAuto`, o que é guardado e o controle. `autoview.ts` (novo): a interface. `panelapi.ts`, `background.ts`, `panel.ts`, `panelview.ts`, `panel.html`: a ligação. `sendconfig.ts`: os tempos e o máximo de conversas.
- A regra nova está em `docs/arquitetura.md`, "Envio automático: a escolha do usuário", como decisão do usuário de 2026-12-25 que vale a partir da 4.21.

**Decisões**

- **Nada na tela diz o que o código ainda não faz:** a constante `AUTO_SEND_LIVE` é `false`. Com ela, a faixa diz "Em preparação: por enquanto, toda mensagem ainda pede o seu clique em Enviar", o cartão de uma liberada diz "Pede o clique por enquanto" e as opções dizem "Vai sair". A 4.21 troca para `true` e aparecem os textos finais, já escritos e testados.
- **Tempo do auto mode:** 15 min, 30 min, 1 h (o padrão), 2 h ou 4 h (o máximo). Mora no `storage.session`: some com o Chrome ou a recarga da extensão. O fim visto fica marcado, e o relógio voltar não o religa.
- **"Parar tudo" segura também as de sempre permitir** (a sugestão do coordenador, conferida): fica no `storage.local`, desliga o auto mode, e soltar não o religa. Não segura o que o usuário aprovou com o clique: isso continua saindo, e o texto diz. A parada da fila de envios é outra coisa e não mudou.
- **Identidade:** o nível vale pelo nome exato; homônimas, conversa nova e número novo sempre pedem o clique e só aceitam "Sempre pedir"; uma renomeada perde o nível. "Sempre pedir" casa sem acentos nem maiúsculas, e com o número, porque errar para ele só pede um clique.
- **Conversa nova com contato salvo sempre pede:** é uma escolha desta sessão, porque o nível de um nome pode ser o de um grupo. O usuário não tinha dito.
- **Dado estragado:** nenhum nível que libera vale, os "Sempre pedir" legíveis ficam, e nada é regravado até o usuário ver o aviso.
- **O `storage.local` foi fechado a content scripts** (`setAccessLevel`): por padrão um content script poderia gravar os níveis. Nenhum nosso o usa.
- **Os nomes das conversas com nível ficam em disco**, no perfil do Chrome do Zap: dito na arquitetura.
- **O agente não vê os níveis nem o modo**, ao contrário do que a T3 permitia: mostrar isso pede textos novos no MCP, que esta sessão não muda. Fica para a 4.21 decidir.

**Evidência**

- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test`: saída 0. Testes: shared 383, bridge 231, extension 2086, mcp 839 (21 pulados).
- Testes novos: `autosend.test.ts` (as 144 combinações da decisão, identidade, dado estragado, storage fora do ar), `panel-auto.test.ts` e `background-auto.test.ts` (o service worker de verdade com o `chrome.*` de mentira: content script, página de opções, outra extensão, todos os métodos da bridge menos o reload, e a proposta). 18 mudanças de propósito no código, uma por vez, derrubam algum teste (a do parar imediato só depois de um teste a mais). Não cobrem o que mudou depois da revisão, que tem testes próprios.
- Painel num Chromium descartável, 360 px, claro e escuro, 13 cenas: sem rolagem lateral, sem erro no console, contraste de pelo menos 4,5 nos textos novos.
- A extensão de verdade num Chromium descartável, sem rede e com uma página de mentira no endereço do WhatsApp: o content script não lê nem grava o `storage.local`, a mensagem dele não liga nada, e fechar e abrir o navegador desliga o auto mode e mantém os níveis e o STOP. O painel lateral em si não foi aberto ali: o clique nele foi testado com o `chrome.*` de mentira.
- Revisão independente (subagente): nenhuma porta aberta; oito defeitos, todos corrigidos e com teste (o relógio que voltava religava o auto mode; clique duplo em Tirar; editor refeito no meio da digitação; Liberar depois de um parar que falhou pela metade; erro que sumia; escolha presa depois de outra aba mudar; foco perdido; homônima já aprovada).

**Limites que ficam**

- O Zap não distingue uma pessoa de um grupo, ou de um desconhecido, com o mesmo nome exato, quando a conversa verdadeira não aparece junto.
- Tirar o "Sempre pedir" de uma conversa pode soltar outra de nome parecido que já tinha "Sempre permitir".

**Para a sessão 4.21**

- Usar `auto.state()` e `decideFor(chatRefOf(rascunho, [...rascunhos, ...envios]), estado, agora)`, de novo logo antes do Enter; as travas só atuam sobre `click: false`.
- **O nome sozinho não basta para enviar:** sem `index`, o `findChatRow` para na primeira linha montada com o nome, sem ver se há outra mais abaixo, e sem o nome exato aceita um que só difere em maiúsculas ou acentos. O envio automático precisa exigir o nome exato no título aberto e uma única conversa com ele na lista inteira; na dúvida, volta para o clique.
- O "Parar tudo" precisa segurar também um envio automático que já esteja na fila, esperando a vez.
- Trocar `AUTO_SEND_LIVE` e os textos que dizem que nada sai sem o clique: `CLAUDE.md` da raiz, se citar; `docs/CLAUDE.md` (princípios e foco atual); `docs/arquitetura.md` ("Envio aprovado no painel", "Esconder e apagar mensagens", "Reagir a uma mensagem", "Esperar a resposta de alguém", "Conversa nova com contato salvo", "Conversa nova com número não salvo", "Métodos", "Regras para o código da extensão" e a seção nova); `docs/textos-do-mcp.md` (a tabela das regras); `README.md` e `README.pt-BR.md` (a abertura, "Você aprova tudo", a linha do `propose_draft`, a tabela de fases); `packages/mcp/src/tools.ts` (instrução 2 e as notas do `propose_draft`), `packages/mcp/src/server.ts` (descrição do `propose_draft`), `packages/mcp/src/reaction.ts`, as descrições de parâmetros em `packages/shared/src/index.ts`, a recusa do `send_draft` em `packages/bridge/src/server.ts`, e o rodapé e a dica do Enviar em `packages/extension/src/panelview.ts`; e os testes que conferem esses textos, em `packages/mcp/test` (`propose`, `lookup-number`, `injection`).

**Para a sessão 4.22**

- `AutoMode.kind` só aceita `trust`; um valor desconhecido é desligado. O modo perigoso entra ali e no `decideAuto`.
- Com ele ligado, uma conversa sem nível sairia: um "Sempre pedir" que se perdeu (conversa renomeada, dado estragado) deixa de proteger. Com `damaged`, o modo perigoso deve recusar.

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.** A extensão não foi instalada: isso espera a 4.21.

- Li o `autosend.ts` e as ligações com o painel. Na dúvida, pede o clique; o parar vale antes de gravar; soltar nunca religa o auto mode; só o painel muda algo.
- Olhei as telas (claro e escuro, ligado, parado, lista de níveis).
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 231, extension 2086, mcp 839 e 21 pulados).
- Três mudanças minhas no código, uma por vez (sem o parar, conversa nova herdando o nível, lista de outra versão valendo): em todas, testes falham. O código voltou igual.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.

**Para a 4.21:**
- O rodapé do painel (Nada é enviado sem você: Enviar manda...) precisa mudar junto com o resto dos textos.
- A barra do auto mode ligado conta só as de confiança; dizer também quantas estão em sempre permitir, que saem mesmo com ele desligado.
- Conversa nova com contato salvo pede sempre o clique: contar isso ao usuário, que quer usar o auto mode também para puxar conversa.
