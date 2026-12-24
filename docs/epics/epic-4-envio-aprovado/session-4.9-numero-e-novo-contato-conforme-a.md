---
status: done
priority: P1
estimate: M
depends_on: [session-4.3, session-4.4]
assignee: claude
done_at: 2026-12-23T22:48:49-03:00
---
# Sessão 4.9 — Número e Novo contato conforme a sonda ao vivo

## Objetivo
O lookup_number, o open_number e o save_contact funcionam no WhatsApp Web real: os seletores e a leitura seguem as sondas ao vivo de 2026-12-22 (resultado do número fora das linhas list-item, formulário Novo contato no drawer-right), e o teste ao vivo com um número real passa do começo ao fim.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Resultado do número.** lookup_number e open_number leem a linha solta (cell-frame-container) sob o cabeçalho Não está na sua lista de contatos do painel Nova conversa, com o mesmo rigor (uma linha, dígitos, perfil); seletores e dom-map.md.
- [x] **T2 — Formulário Novo contato.** O save_contact abre o formulário pelo botão Adicionar aos contatos da linha do número (ou pela célula Novo contato), no drawer-right (save-contact-drawer): nome e sobrenome são editores lexical, telefone já preenchido com o país, a linha informativa do número no WhatsApp não é erro, salvar achado pelo texto; seletores e dom-map.md.
- [x] **T3 — Sincronizar com o celular.** Liga o interruptor Sincronizar contato com celular antes de salvar (o objetivo da 4.4), conferindo o estado depois do clique; falha fechada se não der.
- [x] **T4 — Testes e teste ao vivo.** Fixtures novas a partir das sondas (só estrutura, dados inventados); depois do merge, teste ao vivo com o número real que o usuário pediu, do lookup ao envio e ao contato salvo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

Início (subcoordenador, worktree session-4-9, branch worktree-session-4-9 a partir de ac56967). Critérios de aceite:

- T1: lookup_number e open_number leem a linha solta (cell-frame-container, sem list-item) sob o cabeçalho h2 "Não está na sua lista de contatos" do painel Nova conversa: exatamente uma candidata cujo título ou linha de baixo tem exatamente os dígitos do número; o cabeçalho confirma que não é contato salvo; qualquer outra forma (duas linhas soltas, linha solta sem cabeçalho, cabeçalho desconhecido, linha ilegível, mistura com list-item que possa ser o número) falha fechada. O caminho antigo por list-item continua para contatos salvos (NUMBER_IS_CONTACT). open_number clica na própria linha (nunca no botão Adicionar aos contatos). check_new_chat {number} continua funcionando. Fixture da sonda só com estrutura e números inventados.
- T2: save_contact abre o formulário pelo botão new-chat-add-contact-btn da linha exata do número (pesquisa no painel Nova conversa, com a mesma conferência do open_number), no drawer-right (save-contact-drawer). Telefone pré-preenchido conferido (dígitos = parte nacional, código do país = o do número); nunca digita num campo com outro conteúdo. Nome digitado como pessoa no editor lexical do Nome, conferido exatamente; Sobrenome vazio. Linha informativa do número no WhatsApp não é erro; erro conhecido, aviso desconhecido ou aviso de já salvo falham. Salvar achado pelo texto (rótulo conhecido) ou pela alternativa documentada de posição e forma da sonda; exatamente um, senão falha fechada. Relê tudo antes do clique; confirma depois (formulário fechado, cabeçalho com o nome). Antes do clique, qualquer falha fecha o formulário (Fechar) e o painel (Voltar). Seletores, dom-map.md e fixture atualizados.
- T3: interruptor Sincronizar contato com celular ligado antes de salvar por clique de pessoa, conferido ligado antes do clique em salvar; se não ligar, falha fechada sem salvar. Decisão do usuário (via coordenador): sincronizar é o padrão sempre; opt-out explícito sync_contact: false no propose_draft (só com save_contact, só quando o usuário disse para não sincronizar aquele contato), levado pelas filas de rascunhos e envios como o saveContact, mostrado no cartão do painel e respeitado pelo save_contact (deixa desligado e confere desligado).
- T4: testes com dados inventados; o teste ao vivo é do coordenador depois do merge (T4 fica aberta até ele avisar).

Pronto quando: pnpm -r build, pnpm -r typecheck e pnpm -r test verdes depois do rebase em main; revisão independente sem achados abertos; diff sem dados do usuário.

### 2026-12-22 — Claude

Fim do trabalho do subcoordenador (branch worktree-session-4-9, worktree .claude/worktrees/session-4-9; rebase em main 5190f78 sem conflitos). Commits: bbd0c75 (sync explícito nos parâmetros do save_contact), 3d2bf9e (opt-out sync_contact), 85614e3 (T1, T2, T3), 02ba8b3 (ajustes da revisão).

**Feito**
- T1: lookup_number e open_number aceitam como número fora dos contatos só exatamente uma linha solta (cell-frame-container fora da lista) sob o cabeçalho "Não está na sua lista de contatos", com os dígitos do número; candidata na lista de contatos é NUMBER_IS_CONTACT; linha sem cabeçalho, cabeçalho desconhecido, duas linhas, dígitos diferentes ou linha da lista ao lado: NUMBER_AMBIGUOUS. O título do painel (h2 no header) nunca conta. Resultados sem linha ficam pendentes e só assentam perto do fim da espera (4,5 s). O open_number clica na coluna do título; isSafeTarget e o click da página recusam o botão Adicionar aos contatos. check_new_chat não mudou (usa a pesquisa da lista de conversas).
- T2: save_contact pesquisa o número como o open_number, relê a linha e clica no botão Adicionar aos contatos dela (método próprio clickAddContact); formulário no drawer-right (save-contact-drawer); telefone pré-preenchido conferido e nunca digitado; nome e sobrenome (editores Lexical) vazios antes; nome digitado como pessoa só no Nome e conferido exato; linha informativa do telefone não é erro (texto inteiro conhecido), erros conhecidos e avisos desconhecidos falham; salvar = save-contact-btn "Salvar contato" (lido ao vivo pelo coordenador: só existe depois de digitar o nome; nenhum antes); "Adicionar nome de usuário" nunca é clicado. Falha antes do clique: Fechar, Descartar só no diálogo conhecido "Deseja descartar as mudanças?", Voltar; diálogo desconhecido sem clique e com ATENÇÃO; o fechamento não passa de 2,5 s além do prazo.
- T3 e decisão do usuário (via coordenador, 2026-12-22): sincronizar com o celular é o padrão sempre (SYNC_CONTACT_WITH_PHONE_DEFAULT = true no @zap/shared); opt-out sync_contact: false no propose_draft, só com save_contact, guardado como syncContact false nas filas de rascunhos e envios (acompanha o nome ao desmarcar e marcar; uma proposta sem save_contact que substitui um rascunho desmarcado fica com o nome e o opt-out dele), mostrado no cartão e na linha do envio, e o authorizeSave manda sync explícito. O content script liga ou desliga o interruptor por clique de pessoa (no interruptor ou no rótulo, no máximo duas tentativas) e só salva com o estado pedido conferido logo antes do clique.

**Evidência:** pnpm -r build ok; pnpm -r typecheck ok nos 4 pacotes; pnpm -r test: shared 208, bridge 152, extension 1428, mcp 503 (+16 pulados), 0 falhas. Revisão independente (Opus): sem achado crítico nem importante; 4 menores corrigidos (espera dos pendentes, fechamento limitado ao prazo, mensagem contraditória, docs desatualizadas). Privacidade: diff inteiro conferido; só números das faixas de ficção (+44 7700 900xxx, +1 202-555-01xx) e nomes inventados; nenhum caminho do Windows nem token.

**Pendente:** T4 aberta: o teste ao vivo é do coordenador depois do merge. A conferir ao vivo: o clique no rótulo ou no interruptor liga o Sincronizar e o aria-checked acompanha; onde o save-contact-btn é montado; o insertText no editor Lexical do Nome; a busca do número com a conversa já aberta depois do envio (se aparecer como linha da lista, o save_contact falha fechado com CONTACT_EXISTS ou CONTACT_FORM_UNEXPECTED); textos de erro do formulário (já salvo, sem WhatsApp, inválido) ainda suposição; o tempo do save_contact dentro dos 40 s.

**Para o usuário**
- Depois do merge e do deploy:win, o coordenador roda o teste ao vivo com o número que você pediu: lookup, propose_draft com save_contact, aprovação no painel, envio e contato salvo sincronizado com o celular.
- Para salvar um contato sem sincronizar com o celular, diga isso ao Claude naquele pedido (sync_contact: false); o cartão mostra a escolha.

### 2026-12-22 — Claude

Correção depois do teste ao vivo (pedido do coordenador). Commit 96f8bed na branch worktree-session-4-9, sobre main 02ba8b3 (já em dia, rebase sem mudança).

- check_new_chat: o teste ao vivo parou antes do open_number com SEARCH_INTERRUPTED: com um número sem conversa nem contato, a pesquisa da lista não mostra grid com aria-rowcount nem linhas, e sim um estado vazio (lido ao vivo pelo coordenador: div[data-testid=search-no-chats-or-contacts-container] com h2 e o texto fixo "Nenhuma conversa, contato ou mensagem encontrada"). Agora, sem linhas nem aria-rowcount, esse estado vale como nenhuma conversa (existing: false) só com o contêiner E o texto conhecido (SEARCH_EMPTY_TEXTS, inteiro), a caixa exatamente com o texto digitado e tudo igual numa segunda leitura 600 ms depois; vale para nome e número; o resto continua falhando fechado. Fixture, 2 testes novos (um deles falha sem a mudança) e dom-map.
- Teto de envios a números novos: NEW_NUMBER_DAILY_CAP de 3 para 10 por dia (pedido do usuário), ainda abaixo do teto geral de 50; testes e arquitetura.

Evidência: pnpm -r build ok; pnpm -r typecheck ok nos 4 pacotes; pnpm -r test: shared 208, bridge 152, extension 1430, mcp 503 (+16 pulados), 0 falhas. Privacidade: só o número inventado +44 7700 900123 nos testes. T4 continua aberta (teste ao vivo do coordenador).

### 2026-12-22 — Claude

Segunda correção depois do teste ao vivo (conta comercial). Commits 479a4ba e 0023713 na branch worktree-session-4-9, sobre main 96f8bed (já em dia, sem rebase).

- Problema ao vivo: o número era de uma conta comercial; o open_number clicou na linha certa, mas o cabeçalho mostrava o nome da empresa, não o número; sem casar, falhava depois de 8 s (nada digitado nem enviado).
- open_number: depois do clique, um cabeçalho novo (outro nó, ou outro título que o de antes) que não é o número nem a linha é conferido como pessoa nos dados do contato: o botão do cabeçalho, o painel chat-info-drawer com exatamente um cabeçalho Dados do contato, a linha de telefone (uma, com uma seção Recado e número de telefone) com exatamente os dígitos, o topo do cartão concordando, Fechar e o mesmo cabeçalho; resultado com verifiedBy contact_info e a marca de abertura de sempre (origem número). Qualquer outra coisa: CHAT_OPEN_FAILED, sem texto da tela.
- Fluxo: o draftflow aceita o nome com verifiedBy (nunca um nome com forma de telefone); o service worker registra esse nome só para o envio em andamento com esse número (noteNumberOpened, na memória, some com o envio) e o authorize e o authorizeSave o aceitam.
- save_contact: sem o cabeçalho com o nome salvo (ou com ele igual ao de antes), confirma pelo painel Nova conversa ainda aberto (a mesma pesquisa, sem a linha solta, exatamente uma linha de contato com o nome; suposição a conferir ao vivo); senão CONTACT_SAVE_UNCONFIRMED.
- Revisão independente (Opus): 1 achado importante (o fallback da linha de telefone no painel inteiro podia aceitar o painel de um grupo com a linha de um membro) e 4 menores; todos corrigidos com testes que falham sem as mudanças.

Evidência: pnpm -r build ok; pnpm -r typecheck ok; pnpm -r test: shared 210, bridge 152, extension 1458, mcp 503 (+16 pulados), 0 falhas. Privacidade: só dados inventados (+44 7700 900xxx, Padaria Inventada Ltda). T4 continua aberta.

### 2026-12-22 — Claude

Terceira correção depois do teste ao vivo (o salvar). Commit 1fa7846 na branch worktree-session-4-9, sobre main 0023713 (em dia, sem rebase).

- Ao vivo: a mensagem saiu e foi verificada; o save_contact falhou fechado (CONTACT_FORM_UNEXPECTED) porque, depois do envio a uma conta comercial, o formulário Novo contato abre com Nome e Sobrenome preenchidos pelo WhatsApp (do nome da empresa) e com o botão de salvar já montado.
- Agora: Nome e Sobrenome preenchidos são apagados como pessoa (clique, selecionar tudo, delete), conferidos vazios (os mesmos campos, o mesmo telefone), e só então o nome é digitado no Nome; o botão de salvar antes de digitar só vale nesse caso (no máximo um, com o rótulo); o caso dos campos vazios (sem botão até digitar) continua como antes; um editor que não fica vazio falha fechado sem digitar nem salvar.
- O coordenador salvou à mão com esses passos: o formulário fechou, o cabeçalho passou a mostrar o nome salvo (também na conta comercial) e o painel Nova conversa ficou sem o cabeçalho Não está na sua lista de contatos; a confirmação pelo cabeçalho vale, a do painel fica de alternativa.

Evidência: pnpm -r build ok; pnpm -r typecheck ok; pnpm -r test: shared 210, bridge 152, extension 1459, mcp 503 (+16 pulados), 0 falhas. Privacidade: só dados inventados. T4 continua aberta.

### 2026-12-22 — Claude

**Revisão do coordenador e teste ao vivo (2026-12-22): aceita, fica em review com a T4 aberta (o salvar pelo próprio Zap ainda não rodou ao vivo).**

- Revisei cada rodada (85614e3, 02ba8b3, 96f8bed, 479a4ba, 0023713, 1fa7846) e reexecutei as checagens: `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde na última: shared 210, bridge 152, extension 1459, mcp 503 + 16 pulados. Privacidade: só números da faixa de ficção e nomes inventados; o número real do teste não está no repositório. Integrada na main (ff até 1fa7846) e instalada com `deploy:win`.
- Teste ao vivo com um número real dado pelo usuário (uma conta comercial), com o Playwright no Chrome do Zap só para conferir (autorizado pelo usuário no desenvolvimento): `lookup_number` ok; ensaio pelo Aceitar (check_new_chat, open_number com a conferência pelos dados do contato, type_draft `verified`) ok e o texto apagado; envio aprovado pelo usuário: check_new_chat, open_number, type_draft e send_draft `sent`/`verified` ok, a mensagem saiu uma vez só.
- Achados ao vivo, cada um corrigido nesta sessão: o número aparece numa linha solta (não em list-item); a pesquisa da lista mostra um estado vazio sem contagem; o cabeçalho de uma conta comercial mostra o nome da empresa; depois do envio o formulário Novo contato vem com nome e sobrenome preenchidos e com o botão de salvar já montado (o save_contact parou com `CONTACT_FORM_UNEXPECTED`, sem salvar nada; corrigido em 1fa7846). O contato do teste foi salvo à mão pelo Playwright, com os mesmos passos da correção (sincronização ligada, cabeçalho com o nome salvo).
- Falta (T4): ver o save_contact do próprio Zap salvar ao vivo, no próximo envio a um número novo.
- O bridge rodando precisa ser reiniciado depois de um merge que muda `@zap/shared` (o fluxo roda na bridge): a primeira tentativa do ensaio falhou só por isso.

### 2026-12-23 — Claude

**Conferência das tarefas abertas (2026-12-23), a pedido do usuário; continua em review com a T4 aberta**
- Os testes automáticos passam (extension 1760). No log de auditoria, o único `save_contact` ao vivo é o que parou com `CONTACT_FORM_UNEXPECTED`, antes da correção: o salvar corrigido ainda não rodou ao vivo. Falta um número não salvo, dado pelo usuário, e a aprovação dele no painel. Com um número estrangeiro, o mesmo teste cobre também a T4 da 4.8.

### 2026-12-23 — Claude

**T4 em andamento (2026-12-23): teste ao vivo com o número de uma pessoa de confiança, tirada dos contatos e dada pelo usuário**
- `lookup_number`: `NUMBER_IS_CONTACT` com o contato ainda salvo; depois de apagado, ok (perfil só com o número), confirmado pelo usuário.
- **1ª tentativa:** `check_new_chat` ok e `open_number` com `CHAT_OPEN_FAILED`; nada digitado, enviado nem salvo. A conversa desse número estava na tela logo depois; causa provável: ela já estava aberta antes do clique, o cabeçalho não troca, e o código exigia um cabeçalho novo.
- **Correção** (`openNumber`, em `packages/extension/src/number.ts`): se a conversa aberta já mostrava o próprio número, segue só com o telefone conferido em "Dados do contato". Um grupo com esse número no nome, outro telefone ou o painel que não abre continuam falhando fechado. Extension 1762 de 1762, typecheck limpo, `deploy:win` feito.
- O mesmo pode acontecer no `open_contact` (contato salvo com a conversa já aberta), que segue recusando; a 4.16 deve cobrir.

**Falta:** repetir o envio com o salvar (espera o clique do usuário no painel) e o commit da correção.

### 2026-12-23 — Claude

**T4 (2026-12-23), continuação: a mensagem saiu, o contato não foi salvo**
- **2ª tentativa:** a conferência pelos "Dados do contato" não passou numa pessoa comum fora dos contatos (`CHAT_OPEN_FAILED`, nada enviado). Trocada: com a conversa do número já aberta, o painel fechado mostra que o clique pegou, e o cabeçalho é relido 1,5 s depois. Vale no lugar da correção descrita na entrada anterior.
- **3ª tentativa:** `check_new_chat`, `open_number`, `type_draft` e `send_draft` ok (`sent`, `verified`), 1 mensagem. O `save_contact` parou com `CONTACT_FORM_UNEXPECTED` em 9,5 s, sem salvar. O motivo exato não fica registrado (o painel mostra só o texto geral): falta olhar o formulário aberto com o `dom_probe`.
- **Painel, a pedido do usuário:** "Cancelar envio" virou "Parar: voltar aos rascunhos" (esperando) e "Voltar aos rascunhos" (falhou). Resolver o cartão que parou a fila já a libera, se não há outro esperando e se é certo que a mensagem não saiu; sem nada esperando, "Retomar envios" vira "Entendi".
- Extension 1766 de 1766, typecheck limpo, `deploy:win` feito.

**Falta:** achar por que o formulário não passou, salvar pelo Zap ao vivo, e o commit.

### 2026-12-23 — Claude

**T4 (2026-12-23), continuação: por que o contato não foi salvo, e a correção**
- **Causa** (vista pelo DevTools, rodando o `saveContact` do produto na página, parado antes do salvar): o WhatsApp abriu o formulário com nome e sobrenome preenchidos, e o `clearField` não os apagava. Ele usava o `delete` do `execCommand`, que num editor Lexical não apaga nada; o `draft.ts` já dizia isso. O teste não pegava porque a página falsa aceitava o comando.
- **Correção:** o mesmo apagar do `clear_draft` (beforeinput `deleteContentBackward`), com 150 ms depois do foco e depois da seleção, e uma espera curta até ficar vazio. A página falsa agora se comporta como a de verdade. Vale também para a pesquisa da lista de países.
- **Ao vivo:** o ensaio chegou ao botão de salvar; depois, com o salvar já aprovado pelo usuário no painel, o mesmo código salvou o contato (`saved`, `synced`), e o `lookup_number` confirmou `NUMBER_IS_CONTACT`. Nenhuma mensagem a mais foi enviada.
- **A T4 fica aberta por um detalhe:** o salvar rodou pelo DevTools, não pela extensão depois de um envio. Fecha no próximo envio a um número novo.

**Evidência:** shared 229, bridge 179, extension 1766, mcp 644 (17 pulados), typecheck limpo; versão instalada.

### 2026-12-23 — Claude

**T4 feita ao vivo (2026-12-23), pela extensão, do começo ao fim**
- Envio a um número novo, dado e aprovado pelo usuário, com salvar contato: `type_draft` e `send_draft` ok (`sent`, `verified`), `save_contact` ok (`saved`, `synced`) em 13 s, `contactSaved: true` no último envio. Uma mensagem só, fila limpa, sem parada.
- Com isso, as duas correções do dia (conversa já aberta e nome preenchido) foram vistas ao vivo; a do nome preenchido, com outro número.
