---
status: review
priority: P2
estimate: M
depends_on: [session-4.17]
assignee: claude
---
# Sessão 4.18 — Arestas achadas na revisão de 2026-12-24

## Objetivo
Uma correção de rascunho não perde o que o usuário já disse sobre salvar e sincronizar o contato, e o aviso de golpe cobre também o rascunho digitado direto na caixa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Salvar e sincronizar na nova proposta.** Uma proposta nova para o mesmo número não herda save_contact nem sync_contact: false da que ela substitui (propose, em packages/extension/src/drafts.ts). Se o Claude só corrige o texto e propõe o contato sem repetir o opt-out, ele sincroniza com o celular. Decidir: herdar o opt-out ou avisar na resposta.
- [x] **T2 — Aviso de golpe no draft_reply.** O draft_reply digita direto na caixa e não passa pelo painel: hoje não avisa quando o texto tem chave Pix, telefone, e-mail ou link vindo de outra conversa. Decidir se a resposta da tool ganha a mesma nota do propose_draft.
- [x] **T3 — Prévias de rascunho e de reação.** O aviso ignora as prévias da lista que são um rascunho ou uma reação, pelo texto esperado (Rascunho: e Reagiu com ... a: ...). Falta confirmar esse texto no WhatsApp real (NOT_A_MESSAGE_RE em packages/mcp/src/store.ts; REACTION_RE em hidden.ts usa a mesma forma).
- [x] **T4 — Dica do MENU_ITEM_NOT_FOUND.** A dica do erro cobre o mark_unread e o draft_reply, mas não o download_audio (item Baixar).
- [x] **T5 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude

Feita direto na `main`, sobre a `8236345`, sem commit (o coordenador revisa e faz o commit). A 4.17, em review, conta como pronta: o coordenador a aceitou. O "Pronto quando" estava vazio; valeu o que o coordenador escreveu no pedido.

**O que foi feito**
- **T1 (`packages/extension/src/drafts.ts`, `packages/shared/src/index.ts`, `packages/mcp/src/tools.ts`):** uma proposta que substitui a do mesmo número herda o salvar contato (com o mesmo nome) e o opt-out da sincronização. O resultado diz o que foi herdado (`keptSaveContact`, `keptNoSync`), e o MCP põe uma nota para cada um.
- **T2 (`tools.ts`, `server.ts`):** o `draft_reply` ganhou a nota do `propose_draft` (agora `OTHER_CHAT_DATA_NOTE`).
- **T3 (`chatlist.ts`, `selectors.ts`, `store.ts`):** formas vistas no WhatsApp real. A expressão das reações estava certa, mas nunca casava: o Zap lia a prévia pelo `title`, que numa reação só tem a mensagem que a recebeu. Agora lê o texto da tela.
- **T4 (`tools.ts`):** a dica do `MENU_ITEM_NOT_FOUND` cobre o item "Baixar" do `download_audio`.
- **T5:** testes com dados inventados; `docs/arquitetura.md`, `docs/dom-map.md`, `docs/textos-do-mcp.md` e os dois READMEs.

**Decisões**
- **Herdar, e não só avisar:** é o que a 4.7 já fazia com o nome desmarcado, e o cartão mostra a escolha antes do clique. Muda de propósito a regra da 4.4 e da 4.9 ("leva o valor dela, nunca o do substituído").
- **Mudar de ideia:** para não salvar, o usuário desmarca no cartão, e nenhuma proposta religa. Para voltar a sincronizar, `sync_contact: true` agora chega à extensão e tira o opt-out, sem marcar o salvar que o usuário desmarcou.
- **O opt-out é do número:** continua valendo se só o nome do contato mudar.
- **Versões misturadas:** uma extensão anterior recusa o `true`; o MCP repete sem ele, com o mesmo efeito, porque ela não herda. Um MCP anterior com a extensão nova não consegue mandar o `true`: o usuário descarta o rascunho e pede de novo.
- **Aviso no `draft_reply`:** a procura só acontece com o texto já na caixa, pelo nome do cabeçalho. Sem banco, com a procura falhando ou com a digitação falhando, não há nota e nada é impedido.
- **"Rascunho:" saiu do filtro do `store.ts`:** uma conversa com rascunho não tem prévia, e a regra só servia para ignorar uma mensagem recebida que começasse assim.

**Visto ao vivo (T3), só leitura, saída só com estrutura e contagens**
- Em 346 conversas: 1 com rascunho e 4 com reação (3 "Reagiu com 👍 a: \"...\"", uma delas a uma mídia, e 1 em grupo, com o nome antes).
- Rascunho: a linha não tem o elemento da prévia, e o Zap devolve a prévia vazia. O texto do rascunho nunca é lido.
- Efeito do defeito das reações: um texto do próprio usuário podia contar como recebido no aviso de golpe, e a reação a uma mensagem escondida (3.4 e 3.5) podia mostrar o texto dela na lista. O segundo efeito foi deduzido do código, não reproduzido com dados reais.
- O leitor novo, rodado na página: 4 de 4 reações reconhecidas pelas duas expressões, nenhum falso positivo nas outras linhas.
- O que foi feito: o Chrome do Zap estava fechado. Abri com `pnpm dev:chrome`, rolei a lista, rodei quatro sondas e uma vez o `list_chats` (que grava as linhas no banco local, como sempre), fechei e reabri com o `open_whatsapp`. Nada foi digitado, enviado, aberto nem marcado. No fim: ping ok, porta de depuração fechada.

**Conferido**
- `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` saem com 0: shared 383, bridge 179, extension 1796, mcp 748 (17 pulados), com `quarantine.test.ts` e `sizes.test.ts`.
- Com os testes novos e o `src` de antes, numa cópia no scratchpad, falham 17 (shared 1, extension 6, mcp 10).
- Nenhum máximo do `sizes.test.ts` subiu: `propose_draft` com 6342 de 6350.
- Não houve revisão independente por subagente.

**Limites**
- Não vistas ao vivo: a reação do próprio usuário ("Você reagiu") e a interface em inglês. As expressões as cobrem por hipótese.
- As escolhas valem enquanto o rascunho está no painel; descartado ou enviado, a próxima proposta começa do zero.
- A herança e a leitura das reações só valem com a extensão nova instalada. Até lá, uma correção sem `save_contact` ou `sync_contact` ainda perde a escolha, e a resposta não diz.
- O cartão não foi aberto num navegador: o código do painel não mudou, e os testes dele passam.

**Para o usuário**
- Rodar o `deploy:win` e reconectar o MCP do Zap (`/mcp`).

### 2026-12-25 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.** A 4.17, de que ela depende, também foi revista nesta rodada (código lido, verificações repetidas) e aceita.

- Li o diff do código inteiro. O rascunho de um número tem chave própria, então o de uma conversa comum não herda o salvar; o que o usuário desmarcou continua desmarcado; as notas dizem o que o código faz.
- Rodei de novo: build, typecheck e testes com saída 0 (shared 383, bridge 179, extension 1796, mcp 748 e 17 pulados).
- Quatro mudanças minhas no código, uma por vez (sem herdar o opt-out, sem herdar o nome, sem ler o texto da reação, sem a nota no draft_reply): em todas há testes que falham. O código voltou igual.
- Dados do usuário: comparei as linhas novas com o banco local, só contagens, e nada novo entrou.
- Depois da sonda: a extensão está conectada e a porta de depuração, fechada (bridge_status).
- Não repeti a sonda no WhatsApp: as contagens de rascunhos e reações vistas ao vivo são as do registro acima.

**Para o usuário decidir:** se o Claude propõe de novo sem save_contact, o contato continua para salvar, e a nota manda o Claude avisar. Para não salvar, é preciso desmarcar no cartão. É a regra nova, no lugar da regra da 4.4.

**Em aberto:** a triagem ainda trata a reação a uma pergunta do usuário como pergunta sem resposta; foi para o backlog, na sessão 1.7.
