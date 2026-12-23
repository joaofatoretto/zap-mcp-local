---
status: review
priority: P1
estimate: M
order: 1
assignee: claude
---
# Sessão 5.2 — Baixar mensagens de voz

## Objetivo
O read_messages identifica cada mensagem de voz (id, duração, de quem) e a tool download_audio baixa uma delas do jeito que uma pessoa faria, sem marcar como ouvida para quem mandou, salva o arquivo numa pasta local privada e devolve o caminho para o agente transcrever com as ferramentas dele.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear o áudio ao vivo.** Sonda do DOM da mensagem de voz (recebida e enviada): player, duração, menu da mensagem com Baixar, e onde o arquivo aparece; conferir ao vivo o que marca o áudio como ouvido (tocar, baixar, ler o blob) antes de escolher o caminho.
- [x] **T2 — Áudio no read_messages.** Cada mensagem de voz vem com id, duração e autor (no delimitador de conteúdo não confiável), no lugar do aviso genérico de áudio.
- [x] **T3 — Tool download_audio.** Baixa o áudio de uma mensagem (chat e id) sem tocar o áudio nem marcar como ouvido, como uma pessoa; salva em ~/.config/zap/audio (modo 600, apagado depois de um prazo), devolve caminho, formato e duração; conta no limite de ritmo; auditoria sem conteúdo.
- [ ] **T4 — Testes e teste ao vivo.** Fixtures com áudio inventado; teste ao vivo numa conversa de teste, conferindo que o remetente não vê o áudio como ouvido.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

#### Critérios de aceite e Pronto quando (antes de implementar)
Branch: worktree-session-5-2 (worktree .claude/worktrees/session-5-2, a partir de main ff87ac5).

**Decisão de desenho (a confirmar ao vivo):** o caminho de pessoa é o menu da mensagem → "Baixar" (o mesmo menu que o quote_message abre: ponteiro por cima do balão, seta do menu; sem ela, botão direito no balão). O Chrome do Zap salva o arquivo na pasta Downloads do Windows; o MCP (WSL) acha o único arquivo novo dessa pasta, move para ~/.config/zap/audio e devolve o caminho. Nada de partes internas do WhatsApp, blob, decifrar mídia nem permissão nova da extensão (sem "downloads"). Se "Baixar" marca o áudio como ouvido para quem mandou, só o teste ao vivo do coordenador confirma.

**T1 — Mapa ao vivo.** Seletores da mensagem de voz e do item "Baixar" no selectors.ts (rótulos fixos, como REPLY_LABELS) e no dom-map.md, com o nível de confiança; o que não foi visto ao vivo fica marcado "a conferir".

**T2 — read_messages.** Cada mensagem de voz vem com id, fromMe, duração (media.kind audio, duration) e autor dentro do delimitador; numa conversa sem sinal de grupo, o autor de uma recebida sem nome no balão vem do único autor das mensagens de texto recebidas (marcado como inferido); fora do delimitador, uma nota do Zap diz quantas mensagens de voz vieram e que o download_audio baixa uma delas.

**T3 — download_audio.** Tool {chat, index?, message_id, allow_unread?, keep_read?}: abre a conversa como o open_chat (mesmas regras de não lidas e a remarcação no fim); método da extensão download_audio {chat, id, allowUnread}: confere o cabeçalho, que a mensagem está montada e é de voz, que não há não lidas abaixo (sem allowUnread), abre o menu da mensagem e clica só no item "Baixar" (único; senão fecha os menus e erro, nada clicado); nunca clica em reproduzir, na barra, na velocidade nem em outro item. O MCP tira a foto da pasta Downloads antes e, depois do clique, espera exatamente um arquivo novo de áudio (ogg/opus, cabeçalho OggS, tamanho estável, sem .crdownload); zero, vários ou outro tipo: falha fechada, nada é movido nem apagado da pasta do usuário. Salva em ~/.config/zap/audio (pasta 700, arquivo 600, nome aleatório), apagado depois de 24 h (limpeza a cada chamada), e devolve {path, format, duration, size}. Conta no limite de ritmo (FLOW_STEPS_BY_TOOL.download_audio = 6); uma linha de auditoria por passo, sem id nem conteúdo; erros só com códigos e contagens.

**T4 — Testes.** Testes com dados inventados (extensão: o fluxo do menu e o único clique em "Baixar"; MCP: a pasta Downloads falsa, um/zero/vários arquivos, tipo errado, TTL, modos 600/700, limite de ritmo e auditoria). O teste ao vivo é do coordenador.

**Pronto quando:** pnpm -r build, pnpm -r typecheck e pnpm -r test verdes depois do rebase em main; revisão independente sem pendências; roteiro do teste ao vivo entregue (incluindo como conferir que o áudio não ficou como ouvido).

### 2026-12-22 — Claude

#### Fim da sessão (subcoordenador)
Branch worktree-session-5-2 (worktree .claude/worktrees/session-5-2), 5 commits sobre main 5d9d7e5: b726409 (contrato no shared), a08a01c (extensão), 68ebede (MCP), 04d87ec (arquitetura e dom-map), 797ae4e (ajustes da revisão). Rebase em main limpo, sem conflitos. Não houve push nem merge.

**Feito**
- T2: o read_messages já trazia id, fromMe, duração e autor das mensagens de voz. Agora, numa leitura que prova ser de conversa individual, a recebida sem autor ganha o único autor das mensagens de texto, com authorInferred (o banco local nunca grava autor inferido). Uma nota fora do delimitador conta as mensagens de voz e aponta o download_audio.
- T3: método download_audio na extensão (audio.ts): menu da mensagem → único item "Baixar"/"Download"; os eventos vão só para o balão, nunca para o player; nunca rola para baixo. Tool download_audio no MCP (audiofiles.ts): acha a pasta de downloads (ZAP_DOWNLOADS_DIR, preferências do perfil do Zap ou a Downloads do Windows), tira a foto dela, abre a conversa e chama o método. Exige exatamente um arquivo novo .ogg/.opus/.oga com "WhatsApp" no nome, cabeçalho OggS e tamanho estável; copia para ~/.config/zap/audio/<uuid>.ogg (pasta 700, arquivo 600) e apaga o original. Apaga depois de 24 h (no próximo download_audio ou início do MCP). Devolve a marca de não lida como o read_messages. FLOW_STEPS_BY_TOOL.download_audio = 6; linha de auditoria sem id.
- Docs: arquitetura.md (seção Mensagens de voz, método, trava, passos) e dom-map.md (estrutura vista ao vivo pelo coordenador; item Baixar a conferir).

**Decisões:** caminho de pessoa = menu da mensagem → Baixar, sem permissão nova na extensão (sem "downloads"); nada de blob, partes internas ou decifrar mídia. Quem acha o arquivo é o MCP (WSL), não a extensão.

**Desvio:** T1 não foi feita ao vivo. A sonda só de leitura do menu de uma mensagem de voz (pelo protocolo DevTools) foi bloqueada pelo modo automático. Os seletores e rótulos ficaram marcados "a conferir ao vivo" no dom-map, e o script da sonda ficou no scratchpad do subcoordenador para o coordenador rodar. T1 e T4 ficam sem marcar.

**Checagens (depois do rebase):** pnpm -r build, typecheck e test verdes: shared 215, bridge 153, extensão 1557 (39 arquivos), MCP 552 + 16 pulados. Revisão independente (Opus): 8 achados (2 importantes: remarcação depois de rolar para baixo; autor inferido em grupo), todos corrigidos com testes. Nenhum dado real no diff (conferido).

**Pendente:** T1 ao vivo (itens do menu de voz, rótulo exato de Baixar, nome do arquivo salvo); T4 teste ao vivo de ponta a ponta (do coordenador).

**Para o usuário**
- O teste ao vivo precisa confirmar se baixar uma mensagem de voz pelo "Baixar" a marca como ouvida para quem mandou (microfone azul). Faça o teste numa conversa de teste.
- Se o Chrome do Zap perguntar sobre "fazer download de vários arquivos" em web.whatsapp.com, permita: os cliques do Zap não contam como gesto do usuário.
- Recarregar a extensão (deploy:win) é preciso para o método novo; nenhuma permissão nova.

### 2026-12-22 — Claude

**Revisão do coordenador (2026-12-22): aceita e integrada, em review com T1 e T4 abertas até o teste ao vivo do download.**

- A verificação de segurança do ambiente sinalizou o trabalho do subcoordenador sem dizer o motivo. Revisei o diff inteiro: nenhuma chamada de rede; o powershell.exe e o wslpath rodam por execFile com argumentos fixos (só a pasta LocalAppData e a Downloads do Windows); das preferências do perfil do Chrome do Zap só saem `download.prompt_for_download` e `download.default_directory`; o único arquivo apagado na pasta do usuário é o áudio novo do WhatsApp, conferido (um só, nome com "WhatsApp", cabeçalho Ogg, tamanho estável) e já copiado para `~/.config/zap/audio`; a limpeza de 24 h só apaga dentro dessa pasta e não segue links simbólicos; "token" só aparece em testes com valores inventados. O motivo provável do aviso é a sonda ao vivo pelo DevTools que o subcoordenador tentou e o modo automático bloqueou; ele não contornou o bloqueio e deixou o script para mim.
- Sonda ao vivo (só leitura, rodada por mim pelo DevTools numa conversa lida com 2 mensagens de voz): o menu da mensagem de voz abre pela seta depois de eventos de ponteiro no `msg-container` e tem os itens Responder, Reagir, **Baixar**, Encaminhar, Fixar, Favoritar, Denunciar e Apagar; o Escape fechou o menu; o botão continuou "Reproduzir mensagem de voz" e nenhum `<audio>` foi criado (abrir o menu não toca o áudio).
- Reexecutei na worktree (sobre a main 5d9d7e5): `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` com código 0: shared 215, bridge 153, extension 1557, mcp 552 + 16 pulados. Integrada na main (ff até 797ae4e), bridge reiniciada e `deploy:win`.
- Falta (com o usuário): o `download_audio` de verdade (o nome do arquivo que o Chrome salva, a pergunta de vários downloads, e se baixar marca o áudio como ouvido para quem mandou) e o `/mcp` reconectado para a tool nova aparecer.

### 2026-12-22 — Claude

**Teste ao vivo do download (2026-12-22, coordenador): funciona; falta só conferir o "ouvido" do lado de quem mandou.**

- Com o MCP reconectado: `read_messages` (limite 40) numa conversa lida devolveu 7 mensagens de voz com id, autor (`authorInferred` nas recebidas mais antigas) e duração (as duas mais recentes vieram sem duração no `read_messages`).
- `download_audio` nas duas mais recentes, que o usuário já tinha ouvido (o pedido dele): as duas deram certo (8 s e 20 s; 21 602 e 50 307 bytes), o arquivo em `~/.config/zap/audio/<uuid>.ogg` com pasta 700 e arquivo 600, Opus em Ogg (conferido com ffprobe), nenhum áudio do WhatsApp sobrou na pasta Downloads do Windows, e o segundo download seguido não trouxe a pergunta de vários downloads do Chrome.
- Depois dos downloads, no Chrome do Zap: os botões continuaram "Reproduzir mensagem de voz", nenhum `<audio>` e nenhum menu aberto.
- Falta (T4): ver num áudio novo, mandado por alguém de confiança, se baixar marca o áudio como ouvido para quem mandou; e a duração vazia das mensagens de voz mais recentes no `read_messages` (o `download_audio` devolveu a duração certa).

### 2026-12-23 — Claude

**Decisão do usuário (2026-12-23):** o teste do "ouvido" (T4) fica para depois; até lá, o Zap pode baixar e transcrever também áudios que ele ainda não ouviu. A T4 continua aberta.
