---
status: review
priority: P2
estimate: M
assignee: claude
---
# Sessão 4.17 — Alerta de golpe no cartão do painel

## Objetivo
Antes de aprovar um envio, o usuário vê no cartão do painel quando o texto tem chave Pix, telefone, e-mail ou link, e se esse dado veio de uma mensagem recebida, principalmente de outra conversa. É um aviso: a decisão continua sendo dele.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Achar os dados no texto.** Chave Pix (CPF, CNPJ, telefone, e-mail, chave aleatória e copia e cola), telefone, e-mail e link, em todas as partes de uma sequência. Aproveitar o aviso de link que o painel já tem (panelview.ts) e cuidar dos falsos positivos (datas, valores, horários).
- [x] **T2 — De onde veio.** No propose_draft, o MCP procura cada dado nas mensagens recebidas do banco local, com as transcrições, comparando só os dígitos ou o endereço normalizado: nesta conversa, em outra conversa ou em nenhuma mensagem conhecida. Sem banco, o aviso diz que não deu para conferir.
- [x] **T3 — Aviso no cartão.** Destacar o dado no texto e dizer a origem; mais forte quando veio de outra conversa. Refazer a conferência quando o usuário edita o rascunho. Nenhum conteúdo do WhatsApp em logs ou erros.
- [x] **T4 — Testes e docs.** Com dados inventados: cada tipo de dado, cada origem, sequência, edição e falsos positivos; um rascunho sem esses dados continua igual. Conferir no painel e atualizar docs/arquitetura.md e o README.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-24 — Claude

Feita no worktree `session-4-17` (branch `worktree-session-4-17`, em cima da main `a208b00`), 3 commits: `04a6812`, `fc8e79c`, `3c38681`.

**O que foi feito**
- **T1:** `packages/shared/src/textdata.ts` acha no texto Pix copia e cola, chave aleatória, CPF, CNPJ (também o com letras), telefone, e-mail e link, com o trecho exato e uma chave de comparação. O aviso de link que o painel tinha passou para cá.
- **T2:** `packages/mcp/src/origins.ts` procura cada dado nas mensagens recebidas do banco local, nas transcrições e na prévia de cada conversa na lista. O `propose_draft` leva o resultado em `dataOrigins`. Sem versão nova do esquema do banco.
- **T3:** o cartão destaca o dado e diz a origem: vermelho para outra conversa (com a conversa, quem mandou e o dia), amarelo para o que não estava no que o Zap leu ou não foi conferido, azul para esta conversa. Numa sequência, cada mensagem tem as notas dela.
- **T4:** testes, `docs/arquitetura.md` (Origem dos dados do rascunho), `docs/textos-do-mcp.md`, `README.md` e `README.pt-BR.md`.

**Decisões**
- **Edição:** o banco fica do lado do MCP, que pode nem estar rodando. O painel acha os dados do texto novo e usa a origem dos que já tinham sido conferidos na proposta; um dado que entrou na edição aparece como "O Zap não conferiu de onde veio", nunca como se não estivesse em nenhuma mensagem.
- **Só um aviso:** nenhum botão muda. Um rascunho sem esses dados tem o mesmo RPC, a mesma resposta e o mesmo cartão.
- **Nesta conversa vale mais** que em outra; entre outras, a mensagem mais nova.
- **Prévia da lista:** entra porque pode ser a única parte lida de uma não lida; a nota diz que é a prévia. A de um rascunho ou de uma reação fica de fora.
- **Compatibilidade:** uma extensão anterior recusa o campo, e o MCP propõe de novo sem ele e avisa numa nota. Rascunho antigo na fila aparece como não conferido. `dataOrigins` nunca vai à bridge no aceite nem no envio.
- O Claude recebe uma nota quando há um dado de outra conversa, sem dizer qual dado nem qual conversa.

**Conferido**
- `pnpm -r build` e `pnpm -r typecheck` passam. `pnpm -r test`: shared 383, bridge 179, extension 1791, mcp 676 (17 pulados), inclusive os máximos da sessão 0.10.
- Painel de verdade (o build da extensão) num Chromium isolado, com a API do Chrome simulada e rascunhos inventados: 360 px, claro e escuro, cada origem, sequência, copia e cola e edição; sem rolagem lateral e sem erros.
- Busca em 100 mil mensagens inventadas: cerca de 0,3 s.
- Uma revisão independente achou cinco falhas (itálico do WhatsApp escondendo a chave, número sem DDD, dados grudados, endereços que a busca perdia, prévia tratada como mensagem). Corrigidas, com testes.

**Limites**
- Só compara o mesmo endereço. Não procura em citações, enquetes, nomes de arquivo nem em números ditos por extenso.
- Uma conversa que mudou de nome conta como outra até ser relida.
- O `draft_reply` não passa pelo painel e não tem o aviso.
- Códigos de 9 ou 10 dígitos com forma de telefone ainda dão um aviso amarelo.

**Próximos passos**
- A sessão 3.4 (quarentena) também muda o `store.ts`: a consulta desta sessão está só no `eachReceived`.

**Para o usuário**
- Ver o cartão no Chrome do Zap depois do merge e do `deploy:win`.
- Confirmar na lista do WhatsApp como aparecem a prévia de um rascunho e a de uma reação: o filtro delas foi feito pela forma esperada ("Rascunho: …", "Reagiu com … a: \"…\""), não vista ao vivo.

### 2026-12-24 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.** Entrou no `main` por fast-forward (`3c38681`).

- Li o código inteiro: o aviso não trava nenhum botão, os nomes vão só por `textContent`, a origem não vai para a bridge no aceite nem no envio, e um dado que entrou na edição aparece como não conferido.
- Rodei de novo no worktree: build, typecheck e testes passam (shared 383, bridge 179, extension 1791, mcp 676 e 17 pulados).
- Testes meus, fora do repositório: 15 textos feitos para travar as expressões regulares (o pior levou 8 ms) e 22 frases com cada tipo de dado e com datas, horas, valores, CEP e protocolos: todas certas.
- Olhei as capturas do cartão, nos temas claro e escuro, na sequência e depois da edição.
- Dados do usuário: comparei o diff com o banco local, só contagens, e nada novo entrou.

**Em aberto:** o texto exato da prévia de um rascunho e de uma reação na lista do WhatsApp. Nas 295 prévias do banco não há nenhuma, então não deu para confirmar.
