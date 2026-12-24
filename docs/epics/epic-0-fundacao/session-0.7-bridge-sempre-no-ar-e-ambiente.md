---
status: done
priority: P2
estimate: M
assignee: claude
done_at: 2026-12-23T18:25:08-03:00
---
# Sessão 0.7 — Bridge sempre no ar e ambiente de desenvolvimento

## Objetivo
A bridge do Zap fica no ar sem ninguém lembrar de subir nem de reiniciar depois de um merge, o open_whatsapp não abre um segundo WhatsApp por causa de uma aba descartada, e o ambiente de desenvolvimento (sondas pelo DevTools no Chrome do Zap) fica seguro e no repositório.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Bridge sempre no ar.** Decidir com o usuário e fazer: a bridge como serviço compartilhado do Jarvis, ou o MCP subindo a bridge quando ela não responde; hoje ela só roda enquanto a sessão que a subiu vive, e outros repositórios com o MCP ficam sem ela.
- [x] **T2 — Reiniciar a bridge depois de um merge.** Uma bridge antiga rodando com o @zap/shared novo causou uma falha ao vivo em 2026-12-22; detectar a versão (hash do build) e avisar ou reiniciar sozinha quando o dist mudar.
- [x] **T3 — Aba do WhatsApp descartada.** Quando o Chrome descarta a aba do WhatsApp, a extensão diz NO_WHATSAPP_TAB e o open_whatsapp abriria outra (que toma a sessão): código de erro próprio ou recarregar a aba descartada.
- [x] **T4 — pnpm chrome e launchclaim.** pnpm chrome também confere o -Running com a bridge fora do ar; scripts/zap-chrome.mjs deixa de importar packages/mcp/src/launchclaim.ts direto (módulo compartilhado ou build).
- [x] **T5 — Chrome do Zap sem porta de depuração.** Em 2026-12-22 o Chrome do Zap foi reiniciado com --remote-debugging-port=9333 para as sondas; fora do desenvolvimento ele volta a abrir sem a porta (qualquer processo local poderia controlá-lo).
- [x] **T6 — Ferramenta de sonda pelo DevTools no repositório.** Levar o helper de CDP (conectar, ler, clicar, digitar, sem emulação de tema) da pasta temporária do Windows para scripts/dev, com as regras: só desenvolvimento, nunca o Playwright no Chrome do Zap (ele troca o tema da página).

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

**Pendência acrescentada (2026-12-22):** o teste `test/open-whatsapp.test.ts` > "reserva de abertura (open-whatsapp.lock) > processos ao mesmo tempo: só um ganha, sem reserva e com uma velha" falha de vez em quando com a máquina carregada (uma vez na sessão 4.8 e uma na 2.6; passou em 3 reexecuções seguidas). Deixar o teste estável (prazos maiores ou sincronização explícita), sem afrouxar a garantia de um só ganhar.

### 2026-12-22 — Claude

#### Critérios de aceite e Pronto quando (antes de implementar)

Trabalho no worktree `.claude/worktrees/session-0-7` (branch `worktree-session-0-7`, a partir da main cd72da9). Sem tocar no sistema ao vivo: portas livres, pastas de configuração temporárias.

**T1 — Bridge sempre no ar** (opção escolhida pelo coordenador nesta execução, a confirmar pelo usuário; por isso a tarefa fica desmarcada): o MCP sobe a bridge quando nada responde na porta.
- `ZAP_BRIDGE_AUTOSTART=off` desliga. Vários MCPs ao mesmo tempo: uma bridge só. Ela sobrevive ao MCP que a subiu, em 127.0.0.1 e com o token, sem shell e com um ambiente mínimo; log sem conteúdo de mensagens.
- O que estiver na porta sem provar que é a bridge do Zap nunca é tocado nem recebe o token: só é relatado.
- Uma bridge que não sobe dá um erro claro e não é tentada em laço.
- Nenhum teste sobe uma bridge na porta padrão ou com a pasta de configuração real, nem deixa uma rodando.

**T2 — Reiniciar depois de um merge:** a bridge diz de que build é; o MCP compara com o dist do disco. Reinício automático só de uma bridge que prova o token, do mesmo checkout, subida pelo próprio Zap e sem fluxo em andamento (a própria bridge decide e recusa); nunca por kill. Nos outros casos (outro checkout, subida à mão, anterior a esta sessão, ocupada), aviso claro e nenhum reinício.

**T3 — Aba descartada:** código de erro próprio; o `open_whatsapp` acorda a aba que já existe (como quem clica nela) e nunca abre outra. Sem permissão nova no manifest.

**T4 — pnpm chrome:** com a bridge fora do ar ou a extensão desconectada, confere o `-Running` e não abre se o Chrome do Zap está aberto ou se não dá para saber (`--force` abre); nada em scripts importa `packages/mcp/src` direto.

**T5 — Porta de depuração:** só um comando de desenvolvimento explícito a abre, em localhost; o caminho normal (open_whatsapp, pnpm chrome, atalho) nunca a põe; há como notar que o Chrome do Zap está com a porta aberta. Fica desmarcada: fechar e reabrir o Chrome real é do coordenador.

**T6 — Sonda pelo DevTools:** `scripts/dev`, protocolo cru, sem emulação, uma conexão por execução, sem imprimir conteúdo da página por padrão, regras ao lado, e nada do produto o importa.

**Teste instável da reserva:** achar a causa, deixá-lo estável sem afrouxar o "só um ganha", e mostrar que se sustenta em muitas execuções, também com a CPU carregada.

**Pronto quando:** `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes depois do rebase na main; os testes acima passam; revisão independente sem achados abertos; diff sem dados pessoais; roteiro curto das conferências ao vivo para o coordenador.

### 2026-12-23 — Claude

#### Andamento: código pronto, em revisão independente

Branch `worktree-session-0-7`, 4 commits.

**Achado principal: o teste instável da reserva escondia um defeito de verdade.** Com 8 processos sincronizados e uma reserva velha, dois ou mais ganhavam em 1058 de 2000 rodadas (a tomada por `rename` tirava do lugar a reserva nova de outro). Sem reserva velha, sempre um só. O teste passava quase sempre porque os processos raramente chegavam juntos. A tomada mudou: quem toma uma reserva velha cria a geração seguinte com um link exclusivo e confere a pasta de novo. Medido depois: 6000 rodadas com a máquina livre e 3000 com 64 processos ocupando a CPU, sempre exatamente um ganhador. O teste agora sincroniza os processos e faz 150 rodadas, com e sem reserva velha.

**Decisões:**
- **Quem está na porta:** a bridge prova que conhece o token (HMAC de um nonce em `GET /identity`), e só depois disso o MCP manda o token. Outro programa na porta só é relatado.
- **Reinício:** o MCP compara o hash gravado no `dist/cli.js` com o da bridge no ar. Só troca sozinho uma bridge do mesmo checkout e subida por ele; pede para ela parar (`POST /bridge/stop`), e a bridge recusa com qualquer coisa em andamento. O build novo passa por um `--check` antes de a antiga parar. Subida à mão, de outro checkout ou anterior a esta sessão: aviso, sem mexer.
- **Aba descartada:** código `WHATSAPP_TAB_DISCARDED`; o `open_whatsapp` e o `pnpm chrome` acordam a mesma aba (`wake_tab`: a põe na frente, como um clique nela). Sem permissão nova.
- **pnpm chrome** virou `packages/mcp/dist/chrome.js`, com a mesma conferência e a mesma reserva do `open_whatsapp`. Mudança de comportamento: sem ter certeza de que o Chrome do Zap está fechado, não abre (antes abria); `--force` abre. As opções `-ProfileDir` e `-ChromePath` ficam só no `zap-chrome.ps1`.
- **Porta de depuração:** só `pnpm dev:chrome` a abre; `pnpm chrome -Running` e o `bridge_status` dizem se ela está aberta. **Conferido agora, só lendo os processos: o Chrome do Zap está rodando com a porta aberta.**
- Também: a criação do token ficou atômica (duas bridges subindo juntas na primeira vez podiam ficar com tokens diferentes).

### 2026-12-23 — Claude

#### Fim da sessão (subcoordenador): em review

Branch `worktree-session-0-7`, 7 commits, com rebase sobre a main `f3d7890` (já com as sessões 2.7 e 5.1). T2, T3, T4 e T6 feitas; **T1 e T5 desmarcadas de propósito** (veja "Para o usuário"). Nada foi testado no sistema ao vivo.

**Feito**
- **T1:** o MCP sobe a bridge quando nada responde na porta, no início dele e antes do primeiro pedido de cada tool (`packages/mcp/src/bridgeup.ts`). Processo próprio, que continua quando o MCP morre; sem shell; só com as variáveis de que a bridge precisa; saída em `~/.config/zap/bridge.log` (modo 600, só eventos). `ZAP_BRIDGE_AUTOSTART=off` desliga. Uma subida que falha dá o motivo e não se repete por 60 s, em nenhuma sessão.
- **T2:** o build grava o próprio hash no `dist/cli.js`. Com outro no disco, o MCP pede à bridge que pare e sobe a nova; a bridge recusa com qualquer pedido, aceite, envio ou chamada de tool em andamento. Só vale para uma bridge que provou o token, do mesmo checkout e subida pelo Zap; nas outras, aviso. `pnpm bridge:status` e `pnpm bridge:stop` para usar à mão.
- **T3:** `WHATSAPP_TAB_DISCARDED` e `wake_tab`: o `open_whatsapp` e o `pnpm chrome` acordam a mesma aba. Manifest sem mudança.
- **T4:** `pnpm chrome` virou `packages/mcp/dist/chrome.js` (precisa de `pnpm build`), com a mesma conferência do `open_whatsapp`.
- **T5 (código):** só `pnpm dev:chrome` abre a porta, em 127.0.0.1 e com o Chrome do Zap fechado; `bridge_status` e `pnpm chrome -Running` dizem se ela está aberta.
- **T6:** `scripts/dev/cdp.mjs` e o README com as regras.
- **Teste instável da reserva:** era um defeito de verdade (registro anterior). Na revisão, a primeira correção ainda tinha uma ordem rara com dois ganhadores; a versão final dá um arquivo só dela a cada reserva, e só o dono apaga uma recente.

**Desvios e mudanças de comportamento**
- Uma bridge anterior a esta sessão não prova quem é, então não recebe mais o token: as tools dão `BRIDGE_TOO_OLD` até ela ser parada uma vez, à mão.
- `pnpm chrome` não abre mais na dúvida (antes abria); `--force` abre.
- O prazo do teste "orçamento" de `messages-scroll.test.ts` (extensão) foi de 5 para 60 s: ele leva ~4 s com a máquina livre e estourou uma vez com ela carregada.
- O `CLAUDE.md` da raiz não foi mudado: ele ainda cita `scripts/zap-chrome.mjs` e permite o Playwright no desenvolvimento. Texto proposto no relatório ao coordenador.

**Evidência** (depois do rebase)
- `pnpm -r build` e `pnpm -r typecheck` sem erros. `pnpm -r test`: shared 225, bridge 164, extension 1616, mcp 624 (17 pulados).
- Reserva, versão final: 6000 rodadas com 8 processos e 4000 com 12 e a CPU carregada, sempre um ganhador.
- MCP compilado de ponta a ponta, em porta livre e pasta temporária: 6 MCPs juntos, uma bridge; os 6 mortos, ela continua; build trocado, reinício e aviso; `bridge:stop` a para.
- No Windows, só leitura ou `-DryRun`: o comando do caminho normal sem porta, o de desenvolvimento com ela, e o `cdp.mjs` carregando no Node do Windows (sem se ligar a nenhum Chrome).
- Revisão independente em três rodadas: 8 achados na primeira, 2 na segunda e 1 na terceira, todos resolvidos (o da transição entre versões, só documentado). A correção do último, de duas linhas e com teste, não voltou ao revisor.
- Diff sem nomes, telefones, token nem caminhos do usuário.

**Não verificado:** o Chrome acordando uma aba descartada de verdade; a extensão real reconectando depois de um reinício; o `cdp.mjs` num Chrome real; a abertura real pelo `pnpm chrome` e pelo `pnpm dev:chrome`.

**Seguimentos**
- O `deploy:win` ainda manda o token à porta sem conferir quem responde (já era assim).
- O reinício zera a contagem do limite de ritmo da bridge, como qualquer reinício.
- Os limites de ritmo são os do MCP que subiu a bridge: `ZAP_RATE_PER_*` precisa estar no ambiente de todos.

**Para o usuário**
- **T1, confirmar a escolha:** o MCP sobe a bridge. Para trocar pelo serviço do Jarvis: `ZAP_BRIDGE_AUTOSTART=off` no `env` do servidor `zap` em cada `.mcp.json`, e a bridge (`pnpm bridge`) como serviço compartilhado no Jarvis. Aí ela conta como subida à mão: depois de um build, o Zap só avisa.
- **T5:** o Chrome do Zap está rodando com a porta de depuração aberta. Falta fechá-lo e abri-lo de novo com `pnpm chrome`.
- Depois de integrar: `pnpm build`, parar a bridge antiga uma vez, `deploy:win` e reabrir as sessões do Claude Code (as antigas não veem as reservas novas).

### 2026-12-23 — Claude

**Revisão do coordenador e testes ao vivo (2026-12-23): aceita e integrada, em review com a T1 (sua confirmação) e a T5 (reabrir o Chrome) abertas.**

- Li o código: a bridge prova que conhece o token (HMAC de um nonce) antes de o MCP mandar qualquer coisa; nenhum `kill` por nome ou porta; a própria bridge recusa parar com algo em andamento; só uma bridge do mesmo checkout e subida pelo Zap é trocada; o processo sobe sem shell, com ambiente mínimo; a reserva nova não deixa dois ganharem.
- Reexecutei na worktree: `pnpm -r build`, `typecheck` e `test` com código 0 (shared 225, bridge 164, extension 1616, mcp 624 + 17 pulados). Integrada na main (ff até 4ee473c), build e `deploy:win` (fila do painel vazia antes).
- **T1 ao vivo:** parei a bridge antiga que eu tinha subido e iniciei 3 MCPs ao mesmo tempo: uma bridge só, "subida pelo MCP", do build do disco, e ela continuou no ar depois de os 3 saírem. O bridge.log tem só eventos (modo 600).
- **T3 ao vivo:** descartei a aba do WhatsApp (`chrome.tabs.discard`, com uma aba em branco minha na frente): o `ping` deu `WHATSAPP_TAB_DISCARDED`; o `open_whatsapp` deu `awakened` em 3 s, sem abrir outra aba, e o `ping` seguinte respondeu pronto. Fechei a aba em branco.
- **T5:** o `bridge_status` avisou que o Chrome do Zap está com a porta de depuração aberta (verdade agora). Fecho e reabro sem a porta no fim desta execução, porque as conferências da 4.10 ainda a usam.
- **T6 ao vivo:** `scripts/dev/cdp.mjs status` no Node do Windows achou 1 aba do WhatsApp.
- Atualizei no CLAUDE.md da raiz as linhas da bridge, do `pnpm chrome` e das sondas (o helper no lugar do Playwright, como a T6 pede).
- Reinício automático depois de um build (T2): conferido pelo subcoordenador numa porta livre; ao vivo fica para o próximo build que mudar a bridge.

**Para o usuário**
- Confirmar a escolha da T1 (o MCP sobe a bridge). Para usar um serviço do Jarvis no lugar: `ZAP_BRIDGE_AUTOSTART=off` no `zap` de cada `.mcp.json` e registrar `pnpm bridge` como serviço; aí o Zap só avisa depois de um build, não reinicia.
- Reabrir as sessões do Claude Code que estavam abertas (ou reconectar o `/mcp`): o MCP antigo não vê as reservas novas nem sobe a bridge.

### 2026-12-23 — Claude

**Fim dos testes ao vivo (2026-12-23, coordenador): T5 feita e T2 conferida.**

- **T5:** fechei o Chrome do Zap pelo próprio navegador (sem matar processo) e o `open_whatsapp` o reabriu em 6 s: `opened`, `ping` pronto, `chromeDebugPort: false`, e a porta 9333 recusa conexão.
- **T2:** depois do build da 4.10, o primeiro `ping` trocou sozinho a bridge antiga (subida pelo MCP) pela do disco em 3,4 s, com a nota no resultado, a extensão reconectada e uma bridge só no ar.
- Fica aberta só a T1: a sua confirmação de que o MCP sobe a bridge.

### 2026-12-23 — Claude

**T1 confirmada pelo usuário (2026-12-23):** o MCP sobe a bridge; não será um serviço do Jarvis. Todas as tarefas feitas.

**Reinício depois de um build, de novo ao vivo (T2):** com o build novo no disco, a primeira chamada disse que a bridge estava ocupada e a seguinte a trocou, com a extensão de volta.
