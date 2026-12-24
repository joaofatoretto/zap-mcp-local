---
status: done
priority: P2
estimate: M
depends_on: [session-4.4]
assignee: claude
done_at: 2026-12-23T22:48:49-03:00
---
# Sessão 4.8 — Escolher o país no formulário Novo contato

## Objetivo
O salvar contato funciona para números de outros países: quando o país do formulário Novo contato não é o do número, o Zap escolhe o país certo no seletor como uma pessoa, confere antes de digitar e, em qualquer dúvida, não salva nada.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear o seletor de país.** Sonda ao vivo do DOM (só estrutura) do seletor de país do formulário Novo contato: como abre, pesquisa, linhas com nome e código, como fecha; seletores em selectors.ts e dom-map.md.
- [x] **T2 — Escolher o país.** Abrir o seletor, pesquisar e clicar no país do código do número (o mais longo que casa), conferindo que o formulário passou a mostrar esse código antes de digitar a parte nacional.
- [x] **T3 — Códigos compartilhados e falha fechada.** Códigos com vários países (+1, +7, +44 e afins) com uma regra explícita e conferida; país não achado, mais de um candidato sem regra ou formulário que não mudou: nada é digitado nem salvo e o formulário é fechado.
- [x] **T4 — Testes.** Fixtures com números inventados de vários países; teste ao vivo só com o número de alguém de confiança presente, apagando o contato de teste depois.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

#### Início (subcoordenador da 4.8), critérios de aceite

Branch worktree-session-4-8 (worktree .claude/worktrees/session-4-8, de main a32378a). Sem WhatsApp ao vivo nesta parte: a sonda do seletor de país (estrutura, texto mascarado) foi lida pelo coordenador com o Playwright em 2026-12-22; o teste ao vivo é dele.

- **T1 (mapa):** seletor de país, popover (data-testid=popover, na raiz do app, fora do formulário), pesquisa (editor Lexical search-input), lista (listbox menu-controller-focus-receiver) e opções (list-item-N > button[role=option] com bandeira img[alt], nome e span[dir=ltr] com o +código; virtualizada, ~18 montadas) em selectors.ts e docs/dom-map.md, com a confiança e a lista do que falta conferir ao vivo.
- **T2 (escolher o país):** o código do número vem de uma tabela estática de códigos de país (ITU, a mais longa que casa; códigos sem país, como +800, e números sem código conhecido falham fechado). Se o formulário já mostra esse código, nada muda. Senão: o telefone pré-preenchido tem que ser a parte nacional, o número inteiro (código + parte nacional) ou vazio (outra coisa: falha); clique de pessoa no seletor, espera do popover (exatamente um, com uma pesquisa e uma lista), digitação de pessoa na pesquisa (primeiro o nome do país principal do código no idioma da página, Intl.DisplayNames; sem candidato, apaga e tenta os dígitos do código), espera a lista assentar, candidatos = opções cujo código é exatamente +CC; um só vale; vários (código compartilhado, +1, +7, +44...) só com exatamente um com a bandeira do país principal do código; clique de pessoa nessa opção; o popover tem que fechar e o seletor (texto e rótulo) mostrar +CC. Depois o telefone: se já é exatamente a parte nacional, segue; se está vazio, digita a parte nacional como pessoa; se é o número inteiro, apaga (selecionar tudo + apagar, conferido vazio) e digita a parte nacional; qualquer outro conteúdo: falha. Conferido de novo (código +CC, dígitos = parte nacional, sem aviso) antes de digitar o nome; daí o fluxo normal da 4.9.
- **T3 (falha fechada):** país não achado, nenhum ou vários candidatos sem a regra, popover que não abre ou não fecha, formulário que não muda, telefone inesperado, aviso desconhecido: nada digitado no nome nem salvo; popover fechado com Escape só dentro dele (no máximo 2), formulário fechado (com o diálogo de descartar, como a 4.9) e painel fechado. Mensagens só com contagens, nunca o número, o nome do país ou texto da tela.
- **T4 (testes):** fixtures na forma da sonda com números inventados de vários países (+44 7700 900xxx, +1 202-555-01xx e outros claramente falsos); sucesso, códigos compartilhados, cada falha fechada, nunca digitar no campo errado. O teste ao vivo é do coordenador: T4 fica aberta até ele dizer.

#### Pronto quando
- pnpm -r build, pnpm -r typecheck e pnpm -r test verdes depois do rebase em main.
- Revisão independente (país errado, número errado salvo, digitação no lugar errado) com os achados fechados.
- Diff inteiro conferido sem dados do usuário; status review com o roteiro do teste ao vivo para o coordenador.

### 2026-12-22 — Claude

#### Fim da execução (subcoordenador), em review sem teste ao vivo

Branch worktree-session-4-8, commits 8d662ac (troca de país), 98e84d0 (ajustes da minha revisão) e bed5a21 (achados da revisão independente). Rebase em main (a32378a): já estava em dia, sem conflito.

- **T1:** COUNTRY_PICKER_SELECTORS em selectors.ts (popover, pesquisa, lista, opção, alvo do clique cell-frame-container, código, bandeira) e a seção "Seletor de país do formulário Novo contato" no docs/dom-map.md, com confiança e 8 itens a conferir ao vivo.
- **T2:** callingcodes.ts (206 códigos E.164 com as regiões, da metadata do libphonenumber; o mais longo que casa, pelo menos 4 dígitos nacionais; código sem país falha). Com o código do seletor diferente: telefone antes tem que ser a parte nacional, o número inteiro ou vazio; clique no seletor; pesquisa digitada como pessoa, primeiro o nome do país principal na língua da página (Intl.DisplayNames), depois os dígitos do código; escolhe a única opção com exatamente +CC (várias: só a da bandeira do país principal); relê e clica; confere o seletor com +CC; telefone: parte nacional fica, vazio é digitado, número inteiro é apagado e digitado (sempre conferido vazio antes); leitura final estrita; depois o fluxo da 4.9. Durante a troca, avisos de telefone inválido são tolerados (só o de já salvo derruba); a leitura final e tudo depois são estritos.
- **T3:** cada passo falha fechado antes de digitar o nome: Escape só dentro da lista que o Zap abriu (raiz guardada, no máximo 2), formulário fechado com o diálogo de descartar e painel fechado; CONTACT_EXISTS no meio da troca sai como CONTACT_EXISTS. Mensagens só com contagens. A mensagem do painel para CONTACT_FORM_UNEXPECTED passou a dizer "nada foi salvo (o formulário foi fechado sem salvar)".
- **T4:** testes com números de ficção (+44 7700 900xxx, +1 202-555-01xx, +61 491 570 156, +33 6 39 98 xx xx) e falsos; fica aberta até o teste ao vivo do coordenador.

**Evidência:** pnpm -r build ok; pnpm -r typecheck ok; pnpm -r test: shared 210, bridge 152, extension 1489 (eram 1458), mcp 503 (+16 pulados), 0 falhas. Numa rodada, 1 teste do mcp (open-whatsapp.test.ts, corrida da reserva de abertura, fora desta sessão) falhou e passou ao repetir. Revisão independente (Opus): nenhum caminho salva outro número nem digita fora do campo; 4 achados menores, todos fechados no bed5a21. Privacidade: diff inteiro conferido, só números de ficção ou falsos, sem token nem caminhos do Windows.

**Pendente:** teste ao vivo (T4): o que a pesquisa da lista casa, o clique na opção, o fechamento da lista e o Escape, o telefone antes e depois da troca (um prefixo nacional como um 0 falha fechado de propósito), avisos de inválido durante a troca, o lang da página, outros popovers montados.

**Para o usuário:** salvar contato de número de outro país está pronto para o teste ao vivo do coordenador; até lá, o salvar de um número estrangeiro pode falhar fechado (nada salvo) em algum passo ainda não visto ao vivo.

### 2026-12-22 — Claude

**Revisão do coordenador e ensaio ao vivo (2026-12-22): aceita, fica em review com a T4 aberta (falta um salvar de verdade com um número estrangeiro).**

- Li o diff (8d662ac, 98e84d0, bed5a21): `changeCountry` só troca o país quando o código do formulário não é o do número (tabela `callingcodes.ts`, o código mais longo), pesquisa pelo nome do país na língua da página e depois pelos dígitos, só aceita uma opção com exatamente `+CC` (vários países com o mesmo código: só a bandeira da região principal), clica no `cell-frame-container` de dentro, exige a lista fechada e o seletor com `+CC`, e só digita no telefone depois de conferi-lo vazio; o Escape só vai na lista que o Zap abriu; tudo o mais falha fechado antes de digitar o nome.
- Reexecutei na worktree (sobre a main a32378a): `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 210, bridge 152, extension 1489, mcp 503 + 16 pulados.
- Ensaio ao vivo pelo protocolo do DevTools (sem Playwright, sem mexer no tema), num formulário Novo contato vazio, sem salvar: `lang` da página `pt`; nenhum popover antes; o clique no seletor abriu exatamente 1 popover com lista (18 opções montadas); "Reino Unido" deu 1 opção (+44, bandeira GB); "44" deu 4 opções (+44: GG, IM, JE, GB), então a regra da bandeira principal é necessária; "Estados Unidos" deu 1 opção (+1, US); o clique no `cell-frame-container` da opção GB fechou a lista e o seletor passou a `GB +44` (o rótulo ficou `País: United Kingdom +44`, nome em inglês, mas com o `+44`); o Escape fechou a lista e deixou o formulário aberto; no fim o formulário e o painel foram fechados sem salvar.
- Achado ao vivo: o formulário aberto pela célula "Novo contato" (sem número) não tem telefone até clicar em "Adicionar número de telefone" e fecha pelo "Voltar"; o `save_contact` usa o botão da linha do número (telefone já preenchido), então isso não o afeta.
- Integrada na main por `git merge --ff-only worktree-session-4-8` e instalada com `deploy:win`.
- Falta (T4): um envio a um número estrangeiro com o salvar contato, quando o usuário tiver um de confiança.

### 2026-12-23 — Claude

**Conferência das tarefas abertas (2026-12-23), a pedido do usuário; continua em review com a T4 aberta**
- Os testes automáticos passam (extension 1760). No log de auditoria não há nenhum salvar com número de outro país. Falta um número estrangeiro de alguém de confiança, dado pelo usuário, e a aprovação dele no painel.

### 2026-12-23 — Claude

**Ensaio ao vivo (2026-12-23) com um número de outro país, dado pelo usuário, parado antes do salvar**
- Para um número do Uruguai, o formulário aberto pela linha do número já veio com o país certo e a parte nacional preenchida: a troca de país nem foi preciso. O ensaio chegou ao botão de salvar com tudo conferido, e o formulário foi fechado sem salvar.
- O apagar da pesquisa da lista de países tinha o mesmo defeito corrigido na 4.9 (`clearField`): só aparecia quando o primeiro termo não achava o país.
- **T4 continua aberta:** falta um salvar de verdade com um número estrangeiro.

### 2026-12-23 — Claude

**T4 feita ao vivo (2026-12-23)**
- Contato de um número do Uruguai salvo pela extensão depois do envio (`saved`, `synced`).
- **Diferenças do plano:** a pedido do usuário, o número é de um negócio com WhatsApp público, não de alguém de confiança. O contato fica para o usuário apagar.
- **Não visto ao vivo:** a troca de país dentro do salvar. O formulário já veio com o país do número, então ela não foi preciso; tem teste automático e o ensaio de 2026-12-22 na lista de países.
