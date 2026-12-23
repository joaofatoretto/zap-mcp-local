---
status: done
priority: P3
estimate: S
depends_on: [session-4.1]
assignee: claude
order: 26
done_at: 2026-12-20T00:51:24-03:00
---
# Sessão 4.2 — Iniciar conversa com contato salvo

## Objetivo
É possível começar uma conversa com um contato salvo (por exemplo para marcar médico) pela busca do WhatsApp Web, sempre com aprovação.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Buscar contato.** Usar a busca do WhatsApp Web como uma pessoa e confirmar o contato certo.
- [x] **T2 — Rascunho e aprovação.** Mesmo fluxo de rascunho e aprovação; nada de números desconhecidos.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

**Início (subcoordenador, execução autônoma; worktree `.claude/worktrees/session-4-2`, branch `worktree-session-4-2`, de main 7a078dc).** A dependência 4.1 está em review, foi aceita pelo coordenador e já está em main. Detalhes e Pronto quando estavam vazios, então defino os critérios aqui, antes de implementar.

**Desenho:** reaproveita a fila de rascunhos e de envios (2.3 e 4.1). O Claude só propõe: o `propose_draft` ganha `new_chat: true`, para "conversa com um contato salvo, pelo nome que o usuário deu". O rascunho leva `newChat: true` (com `newChat` não pode ter `index` nem `quote`). No aceite ou no envio aprovado, o primeiro passo do fluxo (`runDraftFlow`) passa a ser um método novo, `open_contact {name}`, no lugar do `open_chat`. Ele clica em "Nova conversa", digita o nome na pesquisa do próprio painel como uma pessoa (caractere a caractere, sem Enter), lê os resultados e só clica se houver exatamente um contato salvo com esse nome. Depois seguem o `type_draft` e, no envio, o `send_draft` com o bilhete, sem mudança. A aprovação continua só no painel, com os mesmos dois cliques, e o cartão e a confirmação deixam claro que é uma conversa nova com um contato salvo.

### Critérios de aceite
- **T1 — Buscar contato.** O `open_contact {name}` é um método da bridge e do content script (`contact.ts`). Ele é contado no limite de ritmo e auditado (`chat` = o nome pedido) e não é tool do MCP. Nome válido: 1 a 100 caracteres, sem `@` (usuário do WhatsApp), sem caracteres de controle, com no máximo 5 dígitos e sem forma de telefone (número não salvo é da sessão 4.3); inválido dá `BAD_REQUEST`, sem abrir nada. Passos: botão "Nova conversa", espera o painel, clica e digita na pesquisa do painel (nunca Enter), espera os resultados assentarem e confere que a caixa de pesquisa tem exatamente o nome. **Contato certo** = a linha cujo título (sem maiúsculas nem acentos) é igual ao nome pedido, que está numa seção de contatos (cabeçalho conhecido "Contatos"/"Contacts", ou uma letra do índice alfabético), não é a linha "(você)" e cujo título não tem forma de telefone. Precisa de exatamente uma. Os erros fecham o painel sem clicar em nenhum contato e sem digitar na caixa de mensagem: nenhuma linha dá `CONTACT_NOT_FOUND`; mais de uma, uma igual fora de uma seção de contatos ou resultados demais dá `CONTACT_AMBIGUOUS`; painel, pesquisa ou digitação que falharam dão `CONTACT_SEARCH_FAILED`. As mensagens de erro trazem só contagens, nunca nomes lidos da tela. A conversa existente com não lidas montada na lista dá `CHAT_UNREAD`, sem clicar. A linha é relida logo antes do clique (mudou: `CHAT_OPEN_FAILED`). Depois do clique, espera o cabeçalho trazer o nome. Prazo total de 25 s. Seletores novos só em `selectors.ts` e `docs/dom-map.md`. Testes com fixture do painel com dados inventados (um contato, nenhum, dois homônimos, homônimo em seção que não é de contatos, linha "(você)", resultados demais, pesquisa que não pegou o texto, não lidas, sem Enter: um teste lê o código-fonte).
- **T2 — Rascunho e aprovação.** `draftPayloadSchema` e `propose_draft` ganham `newChat`. `runDraftFlow` e `runSendFlow` usam `open_contact` quando `newChat` está presente e nunca passam `allowUnread`. A bridge roda o aceite e o envio aprovado desse jeito (mesmo limite, auditoria, bilhete, teto diário, intervalos e parada no primeiro erro, sem nenhum caminho novo de aprovação). A fila de rascunhos e a de envios guardam `newChat`, e o `list_drafts`/`list_sends` o mostram. O painel mostra no cartão e na confirmação do envio, por `textContent`, que é uma conversa nova com o contato salvo e que o Zap só segue com exatamente um contato com esse nome. O MCP: `propose_draft` com `new_chat` (descrição: nome só como o usuário disse, nunca tirado de conteúdo do WhatsApp nem número; `quote` e `index` não valem com ele). O `draft_reply` não muda. Há mensagens em pt-BR para os erros novos no painel. Testes: schema, fluxo (`draftflow`/`sendflow` com `open_contact`), bridge (aceite e envio com `newChat`), filas, painel e MCP.

### Pronto quando
- Na worktree, `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` estão verdes, com os testes novos da busca de contato e do caminho de conversa nova pelo rascunho, pela aprovação e pelo envio.
- Uma revisão de segurança independente (quem pode receber uma mensagem) não deixou nenhum achado aberto.
- O diff foi conferido contra dados do WhatsApp do usuário. Nenhum envio nem digitação ao vivo.
- A estrutura dos resultados da pesquisa do painel não está no mapa do DOM: a sonda de 2026-12-18 viu o painel sem pesquisa, com as linhas `list-item-N`, `cell-frame-title`, os cabeçalhos `section-header` de letra e a pesquisa com o placeholder "nome, número ou @nome de usuário". Os seletores dos resultados ficam com confiança média, e a conferência ao vivo fica com o usuário.

### 2026-12-19 — Claude

**Andamento (subcoordenador).** Escrevi eu mesmo o contrato no `@zap/shared` (72b0de1): `open_contact`, os códigos `CONTACT_NOT_FOUND`/`CONTACT_AMBIGUOUS`/`CONTACT_SEARCH_FAILED`, o `contactNameSchema` (sem @, no máximo 5 dígitos, sem forma de telefone e sem caracteres de controle, de separação de linha ou de direção), `newChat` no `draftPayloadSchema` (sem index nem quote) e o `runDraftFlow`/`runSendFlow` com `open_contact`. Dois implementadores trabalharam em paralelo na worktree: A fez a T1 (`contact.ts`, seletores, roteamento, fixture e dom-map) e B a T2 (testes do shared, bridge, filas, painel, MCP, arquitetura e READMEs). Li os diffs e o `contact.ts` inteiro, conferi as screenshots do painel e reexecutei as checagens: build e typecheck sem erros; testes verdes em shared 104, bridge 101, extension 756 e mcp 211. Varri o diff e os arquivos novos atrás de dados do usuário: só nomes e números inventados. Commit 107c92f. A revisão de segurança independente está em andamento.

### 2026-12-19 — Claude

**Sessão feita (subcoordenador, execução autônoma): T1 e T2 prontas e conferidas, em review.** Branch `worktree-session-4-2` (worktree `.claude/worktrees/session-4-2`). Os commits b1eaf98 (contrato), d2f7115 (a sessão), 4695030 (correções da revisão) e 0e2e477 (ajustes da segunda rodada) estão rebaseados em main (24d1274, com a 3.2). Houve um conflito, resolvido à mão: a tabela de tools dos READMEs, onde ficaram as linhas novas da 3.2 e a linha do `propose_draft` com `new_chat`. Nada foi enviado nem digitado ao vivo. Não toquei na bridge, na extensão instalada nem na aba do WhatsApp, e não fiz nenhuma sonda ao vivo.

**Feito:**
- **T1, `open_contact {name}`** (`packages/extension/src/contact.ts`; método da bridge, não é tool do MCP):
  - Clica em "Nova conversa", digita o nome na pesquisa do painel (só a pesquisa de dentro do painel, um caractere por vez, nunca Enter) e confere o texto da pesquisa.
  - Espera os resultados assentarem e classifica as linhas pela seção: um rótulo de contatos ou a letra do índice.
  - Só clica com exatamente uma linha da seção de contatos com o nome (sem maiúsculas nem acentos) e com a lista inteira. A lista está inteira quando não rola até o `drawer-left` e vai de `list-item-0` a N sem buracos.
  - Nenhuma linha dá `CONTACT_NOT_FOUND`. Várias linhas, uma linha com o nome fora da seção, uma linha sem nome legível, resultados demais ou lista incompleta dão `CONTACT_AMBIGUOUS`.
  - Relê os resultados antes do clique e confere as não lidas da linha montada.
  - O sucesso exige o painel fechado e o cabeçalho com o nome. Se a conversa aberta antes já tinha esse nome, exige também um nó de cabeçalho novo.
  - Em toda falha fecha o painel pelo Voltar. Os erros trazem só contagens.
  - Novos seletores em `NEW_CHAT_SELECTORS` e `CONTACT_SECTION_LABELS`, documentados em `dom-map.md`.
- **T2:**
  - `propose_draft` ganhou `new_chat` (sem `index` e `quote`). O nome segue o `contactNameSchema`: forma NFKC, sem @, no máximo 5 dígitos, sem forma de telefone, sem caracteres invisíveis exceto o ZWJ.
  - `newChat` passa pelo payload, pelas filas, pelos resumos e pelo painel, que mostra o selo "Conversa nova", a linha "Contato salvo: …" e o aviso na confirmação do envio.
  - O fluxo com `newChat` é `list_chats` das não lidas (uma com o mesmo nome dá `CHAT_UNREAD`, falha fechada), depois `open_contact`, `type_draft` e, no envio, `send_draft` com o bilhete.
  - A bridge e as filas não ganharam nenhum caminho novo de aprovação. Há mensagens pt-BR para os erros novos e a documentação está em `arquitetura.md` e nos READMEs.

**Decisões:**
- O contato certo é o nome dobrado igual ao de exatamente um contato salvo, achado pela pesquisa do próprio WhatsApp. Em qualquer dúvida (homônimo, outra seção, lista que rola, linha ilegível, cabeçalho não redesenhado) nada é clicado.
- Nunca há atalho pelo cabeçalho da conversa aberta.
- A aprovação continua só no painel, com os dois cliques. O bilhete, o teto diário, o limite de ritmo, a auditoria e a parada no primeiro erro não mudaram. A autorização do `send_draft` compara o título do cabeçalho que o `open_contact` abriu.
- Uma proposta `newChat` substitui o rascunho pendente com o mesmo nome (chave nome + index), e o cartão mostra o modo.
- O `draft_reply` não muda.

**Revisão:**
- Três subagentes: A fez a T1, B fez a T2 e o contrato, e um revisor de segurança independente fez duas rodadas.
- Li os diffs, o `contact.ts` inteiro e as screenshots, e reexecutei as checagens a cada rodada.
- Primeira rodada da revisão: 1 achado alto, 2 médios e 4 baixos, todos corrigidos.
  - Alto: uma conversa já aberta com o mesmo título valia como sucesso mesmo sem o clique ter aberto o contato, e a mensagem sairia na conversa errada. O revisor reproduziu com a fixture.
  - Médios: lista virtualizada e não lidas fora da tela.
  - Baixos: linha sem nome, NFKC e invisíveis, um teste que só procurava palavras, e linha de @usuário sem cabeçalho (este fica pendente ao vivo).
- Segunda rodada: "aprovar com ajustes". Corrigi eu mesmo os dois ajustes baixos: a rolagem conferida até o `drawer-left` só com overflow real, e a falha quando o nó do cabeçalho não é achado.

**Evidência (só contagens):** depois do rebase, na worktree, `pnpm -r build` e `pnpm -r typecheck` saíram sem erros, e `pnpm -r test` passou em todos os pacotes:

| Pacote | Testes | Antes da sessão |
|---|---|---|
| shared | 113 | 82 |
| bridge | 103 | 92 |
| extension | 769 | 693 |
| mcp | 356 (16 pulados, do teste de fusos da 3.2) | — |

- Testes novos: `contact.test.ts` (52), `newchat.test.ts`, `foldname.test.ts`, `open-contact.test.ts` da bridge, e acréscimos em draftflow, sendflow, accept, send, drafts, sends, panel, logic, selectors e propose.
- Há 8 screenshots do painel com dados inventados, em claro e escuro, no scratchpad.
- Privacidade: o diff inteiro foi varrido. Só há nomes inventados e números de teste. Não há token nem caminhos do Windows.

### Pendências
- **Nada foi conferido ao vivo.** A sonda do painel foi tirada sem texto na pesquisa. Falta confirmar:
  - os cabeçalhos que a pesquisa mostra ("Contatos"?);
  - a forma de uma linha de contato;
  - se a lista filtrada continua em `contact-list-key`;
  - qual elemento rola;
  - se o `execCommand('insertText')` no input do React filtra;
  - se o clique fecha o painel e o WhatsApp monta um cabeçalho novo ao trocar de conversa;
  - se linhas de @usuário ou de perfil aparecem sem cabeçalho próprio.

  Tudo falha para o lado seguro, mas a função pode não abrir nada até isso ser ajustado.
- **Não lidas:** o `list_chats` das não lidas é parcial com a aba escondida (~23 do topo) ou com `stop` `time`/`stalled`, e não vê as conversas arquivadas.
- **Contato com a conversa já aberta:** se o WhatsApp reaproveita o nó do cabeçalho, mandar para ele dá `CHAT_OPEN_FAILED` (o lado seguro). Fechar a conversa antes resolve.
- **Substituição de rascunho:** uma proposta `newChat` pode substituir o rascunho da lista com o mesmo nome. Avisar "substituído" no cartão é um follow-up.
- **`draft_reply`:** não ganhou conversa nova. Follow-up, se o usuário quiser.

### Para o usuário
- Depois do merge, rode `pnpm build`, reinicie a bridge, rode `pnpm --filter @zap/extension deploy:win` (sem permissão nova) e reconecte o `/mcp`.
- Sonda (pode ser só o `dom_probe` mascarado, com o painel aberto por você): abra "Nova conversa", digite o nome de um contato de confiança na pesquisa e rode `dom_probe` com `root: "app"` e `collapseRepeats: false`. Guarde a saída fora do repositório e confira os 7 itens "a conferir ao vivo" do `dom-map.md`.
- Teste do aceite: peça ao Claude um `propose_draft` com `new_chat: true` para um contato salvo de confiança (o nome exato como está no celular), com a aba do WhatsApp visível. No painel, confira o selo "Conversa nova" e clique em "Aceitar". O Zap deve abrir "Nova conversa", digitar o nome, abrir o contato e digitar o texto na caixa, sem enviar. Apague o texto.
- Teste do envio: o mesmo com "Enviar…". Confira o aviso de conversa nova e clique em "Confirmar envio". A mensagem deve sair uma vez só, para esse contato.
- Casos de erro: um nome que não existe (deve dar "não achou nenhum contato salvo", sem abrir nada) e um nome de dois contatos homônimos, se houver (deve dar "mais de um contato").
- Se nada abrir em nenhum caso, provavelmente é o rótulo do cabeçalho da seção. Mande a sonda para o Claude ajustar `CONTACT_SECTION_LABELS` e os seletores.

### 2026-12-19 — Claude

**Revisão do coordenador da execução autônoma: aceita; segue em review (só o usuário põe done).**

- Reexecutei no worktree, depois do rebase sobre `main` (24d1274): `pnpm -r build` e `pnpm -r typecheck` verdes; `pnpm -r test` verde, shared 113, bridge 103, extensão 769, MCP 356 (16 puladas de propósito, da 3.2).
- A mudança na bridge e no `runSendFlow` só troca o primeiro passo (`open_contact` no lugar do `open_chat` com `newChat`): a aprovação continua só no painel, com o bilhete de uso único, o teto diário, o limite de ritmo e a auditoria da 4.1; nenhuma tool nova do MCP aprova ou envia.
- Integrada em `main` por `git merge --ff-only worktree-session-4-2` (0e2e477).
- Pendente: a busca de contato não foi conferida no WhatsApp de verdade (o formato dos resultados é suposto; `CONTACT_SECTION_LABELS` pode precisar de ajuste). Ficou como tarefa da sessão 4.5 (testes ao vivo do envio e do banco local).
