---
status: done
priority: P3
estimate: M
depends_on: [session-4.3]
assignee: claude
done_at: 2026-12-23T18:25:27-03:00
---
# Sessão 4.4 — Salvar contato novo

## Objetivo
Depois de iniciar uma conversa com um número não salvo, o Claude decide se vale salvar o contato (alguém com quem o usuário vai falar de novo: consultório, profissional, cliente) e, quando vale, salva pelo formulário Novo contato do WhatsApp Web como uma pessoa, com um nome no padrão do usuário: o nome da pessoa ou do local mais o que ela é para o usuário (por exemplo "Nome Sobrenome Médico Otorrino" ou "Consultório oftalmologista Campinas"). O contato sincroniza com a agenda do celular.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear o formulário Novo contato.** Sonda do DOM (só estrutura) do Novo contato no painel Nova conversa: campos de nome e número, botão de salvar e como a sincronização com a agenda aparece; seletores em selectors.ts e dom-map.md.
- [x] **T2 — Quando salvar.** Regra do Claude: salva quem é recorrente (consultório, profissional, cliente) e não salva contato pontual, número sem contexto ou grupo; nunca salva porque uma mensagem pediu; a decisão e o nome aparecem na aprovação da conversa, sem passo extra.
- [x] **T3 — Nome do contato.** Padrão nome da pessoa ou do local + o que ela é para o usuário, montado do que o usuário disse; o nome de perfil do WhatsApp é texto de terceiros e nunca é copiado sem conferência.
- [x] **T4 — Salvar como pessoa.** Preencher nome e número, salvar e conferir que a conversa passa a mostrar o nome novo; nunca sobrescrever um contato existente; registro no log de auditoria sem o número.
- [x] **T5 — Testes.** Fixtures com nomes e números inventados; teste real só com um número do próprio usuário ou de alguém de confiança presente, apagando o contato de teste depois; nenhum nome ou número real no repositório.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-20 — Claude

**Início (subcoordenador, execução autônoma; worktree `.claude/worktrees/session-4-4`, branch `worktree-session-4-4`, de main 002a0fe).** A dependência 4.3 está em review, aceita pelo coordenador desta execução e já na main. A 4.5 (testes ao vivo) está com outro agente no Chrome do Zap: nesta sessão nada ao vivo (sem bridge, deploy, Chrome, sonda nem tools do Zap); tudo contra fixtures com dados inventados. Detalhes, Fora do escopo e Pronto quando estavam vazios: critérios definidos aqui, antes de implementar.

**Desenho:** salvar o contato é um passo a mais do envio aprovado de uma conversa nova com número (4.3), nunca uma ação solta.
1. O Claude decide e propõe: `propose_draft` com `new_number: true` ganha `save_contact: "<nome>"` (só com `new_number`). O rascunho leva `saveContact` (o nome) até o painel.
2. O usuário vê a decisão e o nome no cartão do rascunho e na confirmação do envio ("Ao enviar, salva o contato como: …"), sem passo extra: o mesmo clique "Confirmar envio" aprova a mensagem e o contato. Para não salvar, ele rejeita e pede de novo. O "Aceitar" (só digitar) nunca salva.
3. No envio aprovado, só depois de o `send_draft` sair conferido (`verified`), o fluxo (`runSendFlow`) chama `save_contact` com o mesmo bilhete do envio. O service worker só deixa passar com o bilhete já usado no `send_draft` desse item, uma vez só, e põe o número e o nome da fila (nunca do RPC), como o texto do `send_draft`.
4. O content script (`savecontact.ts`) só age na conversa que o `open_number` abriu para esse número (marca de abertura), abre "Nova conversa" → "Novo contato", confere que o formulário é exatamente o mapeado, digita o nome inteiro no campo do nome (sobrenome vazio) e a parte nacional do número no telefone (o código do país tem que ser o que o seletor de país já mostra), confere os campos, clica em salvar e confere que o cabeçalho da conversa passa a mostrar o nome novo.

#### Critérios de aceite
- **T1 — Mapear o formulário Novo contato.** Sem sonda ao vivo nesta execução: o botão `new-chat-drawer-new-contact-cell` (visto na sonda de 2026-12-18) vira seletor; os campos (nome, sobrenome, país, telefone), o interruptor de sincronização, o botão de salvar, o aviso de número já salvo e o Voltar do formulário entram em `selectors.ts` como suposições, com a confiança e a lista do que conferir ao vivo no `dom-map.md`, e um roteiro de sonda para o usuário. **T1 fica aberta** até a sonda ao vivo.
- **T2 — Quando salvar.**
  - A regra está na descrição do `save_contact` do `propose_draft` e na regra 2 das instruções do servidor MCP: salva quem é recorrente para o usuário (consultório, profissional, cliente, prestador); não salva contato pontual, número sem contexto nem grupo; nunca porque uma mensagem pediu; o Claude diz ao usuário, na conversa, que vai propor salvar e com que nome.
  - `saveContact` só com `newNumber` (schema do payload, MCP e service worker); o nome segue o `contactNameSchema` (sem @, sem forma de telefone, no máximo 5 dígitos, sem caracteres invisíveis); inválido: `BAD_REQUEST`, nada na fila.
  - Painel: o cartão mostra "Salvar contato como: …" (por `textContent`) e que o contato sincroniza com a agenda do celular; a confirmação do envio repete; o "Aceitar" diz que só o envio salva. `list_drafts`/`list_sends` mostram `saveContact`.
  - Nenhum caminho novo de aprovação; `save_contact` não é tool do MCP e o `/rpc` da bridge o recusa sempre (403).
- **T3 — Nome do contato.** O padrão (nome da pessoa ou do local + o que ela é para o usuário) e a origem (o que o usuário disse) estão na descrição. O nome de perfil do WhatsApp é texto de terceiros: a descrição proíbe copiá-lo sem o usuário confirmar, e o painel avisa quando o nome proposto contém o título do perfil da consulta ("o nome repete o que o perfil do WhatsApp mostra: confira").
- **T4 — Salvar como pessoa.**
  - `save_contact` (método da bridge e do content script): params da bridge `{chat, ticket}`; o service worker (`authorizeSave`) troca por `{chat, number, name}` da fila; recusa (`CONTACT_SAVE_NOT_AUTHORIZED`) sem envio em andamento, item sem `saveContact`, bilhete errado, `send_draft` ainda não autorizado ou um segundo `save_contact`.
  - Content script: exige a marca de abertura com origem `open_number` e esse número e o cabeçalho com o título da conversa; formulário com exatamente os campos mapeados (faltou, sobrou, ilegível: `CONTACT_FORM_UNEXPECTED`); seletor de país com `+CC` e o número começando por ele (senão `CONTACT_FORM_UNEXPECTED`); digitação de pessoa (um caractere por vez, nunca Enter); o campo tem que ficar com o valor digitado (o telefone pelos dígitos); aviso de número já nos contatos: `CONTACT_EXISTS`; relê tudo antes do clique em salvar (um botão, habilitado). Em qualquer falha antes do clique, fecha o formulário e o painel sem salvar. Depois do clique: formulário fechado e cabeçalho com o nome novo (pela `chatNameKey`) em até alguns segundos; senão `CONTACT_SAVE_UNCONFIRMED` (pode ter salvo: conferir). O interruptor de sincronização não é tocado; o estado dele vai no resultado. Nunca edita nem sobrescreve um contato: só o formulário Novo contato, e o `open_number` do mesmo fluxo já recusou número de contato (`NUMBER_IS_CONTACT`).
  - O envio já saiu quando o salvar falha: o resultado do envio continua certo, e a fila de envios para com uma mensagem própria ("a mensagem saiu; o contato não foi salvo: …"); o painel mostra "contato salvo como …" no sucesso.
  - Auditoria: uma linha `save_contact` com o resultado, a conversa mascarada como `[número]` quando tem forma de telefone, nunca o número; erros só com contagens, nunca texto da tela.
- **T5 — Testes.** Só nomes e números inventados (faixas de ficção da 4.3). Schema do payload e dos params; `runSendFlow` (salva só depois do envio conferido, nunca no aceite, falha do salvar não vira falha do envio); service worker (`authorizeSave`, uso único, nome e número da fila, `finish`); content script com fixture do formulário (sucesso, campo faltando, campo a mais, país diferente, valor que não pegou, número já salvo, conversa não aberta pelo `open_number`, salvar não confirmado, sem Enter); bridge (`/rpc` 403, auditoria mascarada, envio com `saveContact`); MCP (`save_contact` só com `new_number`, nome inválido, descrição); painel.

#### Fora do escopo
- Editar, renomear ou apagar contatos; salvar fora de um envio aprovado; escolher outro país no seletor do formulário (falha fechada; follow-up); mexer no interruptor de sincronização; o botão "Número de telefone" do painel; qualquer conferência ao vivo nesta execução.

#### Pronto quando
- Na worktree, depois do `git rebase main`, `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes, com os testes novos de cada camada.
- Revisão de segurança independente (quem pode acabar salvo, com que nome, o que pode sobrescrever o quê, o que um perfil ou uma mensagem maliciosos conseguem disparar) sem achado aberto.
- Diff e arquivos novos conferidos: nenhum dado do WhatsApp do usuário nem telefone real.
- Roteiro da sonda do formulário e do teste ao vivo (com o número de alguém de confiança presente, apagando o contato de teste depois) no registro, para o usuário.

### 2026-12-20 — Claude

**Andamento (subcoordenador).** Contrato no `@zap/shared` (8526b8f) feito por um implementador e conferido por mim. Depois três implementadores em paralelo na worktree: content script (`savecontact.ts`, `NEW_CONTACT_SELECTORS`, a abertura pelo número em `baseline.ts` que o `type_draft` não consome, fixture inventada e a subseção do `dom-map.md` com 8 itens a conferir ao vivo e o roteiro de sonda), service worker e painel (`authorizeSave` de uso único preso ao `send_draft` autorizado, `saveContact` nas filas, parada da fila quando o salvar falha, textos do cartão e da confirmação) e bridge, MCP e docs (`/rpc` 403, timeout próprio de 45 s do `save_contact`, auditoria sem número nem nome, parâmetro `save_contact` do `propose_draft` e regra 2). Li o `savecontact.ts` inteiro e os diffs de `sends.ts`, `logic.ts`, `drafts.ts`, `panelview.ts`, `baseline.ts`, `server.ts` e `audit.ts`, e reexecutei as checagens: build e typecheck sem erros; testes verdes em shared 190, bridge 152, extension 1266, mcp 449 (+16 pulados). Varri o diff atrás de telefones: só faixas de ficção e padrões óbvios. Commit 2507f08. Revisão de segurança independente (Opus): "aprovar com ajustes", 1 médio (o aviso de nome que repete o perfil ignorava a linha de baixo do perfil), 1 baixo (salvar incerto aparecia como "não salvo" no aviso do último envio) e 3 notas (folga do prazo do envio, janela curta antes do clique, código sobrando na lista de recusas); correções em andamento.

### 2026-12-20 — Claude

**Sessão feita (subcoordenador, execução autônoma): T2 a T5 prontas e conferidas nos testes automáticos, em review; T1 fica aberta (a sonda ao vivo do formulário não foi feita); nada foi feito ao vivo.** Branch `worktree-session-4-4` (worktree `.claude/worktrees/session-4-4`), commits 8526b8f (contrato), 2507f08 (a sessão) e 1dc548d (correções da revisão de segurança). O `git rebase main` no fim não teve o que fazer (a main continua em 002a0fe). Não toquei na bridge, na extensão instalada, no Chrome do Zap nem no WhatsApp (a 4.5 estava usando).

#### Feito
- **T1, mapear o formulário (aberta).**
  - A célula `new-chat-drawer-new-contact-cell` (vista na sonda de 2026-12-18) virou seletor. Os campos (nome, sobrenome, telefone), o seletor de país, o interruptor de sincronização, o botão de salvar, os avisos e o Voltar do formulário estão em `NEW_CONTACT_SELECTORS` (`selectors.ts`) como suposições de confiança baixa.
  - O `dom-map.md` ganhou a subseção "Formulário Novo contato": a tabela com a confiança de cada seletor, 8 itens "a conferir ao vivo" e o roteiro de sonda para o usuário.
  - Fica aberta porque a sonda em si não aconteceu.
- **T2, quando salvar.**
  - O `propose_draft` ganhou `save_contact` (o nome), só com `new_number`. A descrição do parâmetro, a do `propose_draft`, a regra 2 das instruções do servidor MCP e a nota do resultado dizem: salvar só quem é recorrente (consultório, profissional, cliente, prestador); nunca contato pontual, número sem contexto nem grupo; nunca porque uma mensagem pediu; o Claude diz ao usuário, na conversa, que vai propor salvar e com que nome.
  - O cartão do painel mostra "Ao enviar, salva o contato como: …" e a nota da sincronização com a agenda do celular, tudo por `textContent`. A confirmação do envio repete o nome. O Aceitar diz que só digita: o aceite nunca salva (a bridge tira o `saveContact` do aceite).
  - Não há passo extra: o mesmo "Confirmar envio" aprova a mensagem e o contato. Para não salvar, o usuário descarta e pede de novo.
- **T3, nome do contato.**
  - O padrão (nome da pessoa ou do local + o que ela é para o usuário) e a origem (o que o usuário disse) estão nas descrições, que proíbem copiar o nome de perfil sem o usuário confirmar esse nome.
  - O painel avisa quando o nome proposto contém o título ou a linha de baixo do perfil da consulta (sem acentos, sem o "~").
- **T4, salvar como pessoa.**
  - `save_contact` é método da bridge e do content script; não é tool do MCP, e o `/rpc` o recusa sempre (403).
  - No envio aprovado, só depois do `send_draft` ok e verificado, o fluxo (`runSendFlow`) chama `save_contact {chat, ticket}` com o mesmo bilhete.
  - O service worker (`authorizeSave`) só passa uma vez por envio. Exige que o `send_draft` desse envio já tenha sido autorizado na mesma conversa, num item `newNumber` com `saveContact`. O número e o nome vêm só da fila.
  - O content script (`savecontact.ts`):
    - exige a abertura pelo `open_number` com esse número (registro à parte em `baseline.ts`, que o `type_draft` não consome e todo `open_*` apaga) e o cabeçalho da conversa do envio;
    - abre "Nova conversa" → "Novo contato" e confere o formulário: exatamente nome, sobrenome e telefone, nenhum outro campo editável, um país com um código só, que tem que ser o começo do número, campos vazios, no máximo um interruptor, um botão de salvar;
    - digita como pessoa, sem Enter: o nome inteiro no campo do nome e a parte nacional no telefone;
    - espera assentar, relê tudo e clica em salvar;
    - confirma pelo formulário fechado e pelo cabeçalho com o nome.
  - Em qualquer dúvida antes do clique: `CONTACT_FORM_UNEXPECTED`, `CONTACT_EXISTS` ou `CONTACT_SAVE_NOT_AUTHORIZED`, com o formulário e o painel fechados e nada salvo. Depois do clique, só o resultado ou `CONTACT_SAVE_UNCONFIRMED` (pode ter salvo), sem nova tentativa. O interruptor de sincronização nunca é tocado; o estado dele vai no resultado.
  - A falha do salvar não vira falha do envio. A fila de envios para com uma mensagem própria. No caso incerto, o aviso diz que não dá para saber e pede para conferir os contatos.
  - Auditoria: uma linha `save_contact` com a conversa mascarada como `[número]`, nunca o número nem o nome.
  - Prazos: o content script tem 40 s; a bridge espera o `save_contact` por 45 s; o `SEND_TIMEOUT_MS` subiu de 180 s para 210 s.
- **T5, testes.** Há testes de cada camada (schemas, fluxo, filas, `authorizeSave`, roteamento, painel, content script com fixture do formulário, bridge e MCP), só com números das faixas de ficção e nomes inventados. O teste ao vivo fica com o usuário (abaixo).
- **Docs:** `arquitetura.md` (seção "Salvar contato novo", métodos e prazos), `dom-map.md` e os READMEs (linha do `propose_draft`).

#### Decisões
- Salvar é um passo do envio aprovado, nunca uma ação solta. O número e o nome que vão à aba vêm da fila aprovada no painel, nunca do RPC nem da tela.
- Só salva com o envio verificado. Senão `CONTACT_SAVE_SKIPPED`, sem tentar.
- O nome inteiro vai no campo do nome; o sobrenome fica vazio.
- Só o país que o formulário já mostra. Escolher outro país é follow-up; por ora, falha fechada.

#### Revisão
- Implementadores: um para o contrato e três em paralelo (content script; service worker e painel; bridge, MCP e docs), e um para as correções.
- Li o `savecontact.ts` inteiro e os diffs de `sends.ts`, `logic.ts`, `drafts.ts`, `panelview.ts`, `baseline.ts`, `server.ts`, `audit.ts`, do fluxo e do `dom-map.md`, e reexecutei as checagens a cada rodada.
- Revisão de segurança independente (Opus), duas passadas:
  - Primeira, "aprovar com ajustes": 1 médio (o aviso do nome ignorava a linha de baixo do perfil), 1 baixo (o salvar incerto aparecia como "não salvo") e notas (folga do prazo do envio).
  - Corrigidos em 1dc548d.
  - Segunda passada: "aprovar", sem achado aberto e sem regressão.

#### Evidência (só contagens)
Depois do rebase, na worktree, `pnpm -r build` e `pnpm -r typecheck` saíram sem erros, e `pnpm -r test` ficou verde:

| Pacote | Testes | Antes da sessão |
|---|---|---|
| shared | 190 | 167 |
| bridge | 152 | 138 |
| extension | 1268 | 1201 |
| mcp | 449 (+16 pulados) | 439 (+16) |

Privacidade: varri o diff inteiro (34 arquivos) atrás de telefones, caminhos do Windows e token. Só há números das faixas de ficção do Reino Unido e dos EUA e padrões brasileiros de zeros e noves, e nomes inventados. Nenhuma saída de sonda no repositório.

#### Pendências
- **T1: a sonda ao vivo do formulário.** Todo o formulário é suposição. Até a sonda, o `save_contact` provavelmente falha fechado com `CONTACT_FORM_UNEXPECTED`: a mensagem sai, o contato não é salvo e a fila para com o aviso.
- O teste ao vivo do salvar.
- Follow-ups:
  - escolher o país no formulário;
  - uma opção de desmarcar o salvar no cartão sem descartar a mensagem.

#### Para o usuário
- Depois do merge: `pnpm build`, reinicie a bridge, rode `pnpm --filter @zap/extension deploy:win` (sem permissão nova) e reconecte o `/mcp`.
- **Sonda do formulário (T1):** siga o roteiro do `dom-map.md` (Formulário Novo contato).
  1. Com a janela do WhatsApp visível, abra "Nova conversa" → "Novo contato" sem digitar nada.
  2. Peça ao Claude um `dom_probe` com `root: app` e `collapseRepeats: false`, com a saída só no scratchpad.
  3. Digite no telefone o número de um contato de confiança que já está salvo e peça outra sonda. Diga ao Claude o texto fixo do aviso, sem o número nem nomes.
  4. Feche pelo Voltar, sem salvar.
  5. Peça ao Claude para ajustar os seletores e responder os 8 itens.
- **Teste ao vivo (só depois da sonda e dos ajustes; com alguém de confiança presente e avisado, cujo número ainda não está salvo):**
  1. Peça ao Claude a consulta (`lookup_number`) e confirme o perfil. Depois peça o rascunho com `new_number` e `save_contact` com um nome de teste fácil de achar.
  2. No painel, confira o selo, o perfil, "Ao enviar, salva o contato como: …", a nota da agenda e, no Aceitar, que só digita.
  3. "Enviar…" → confira o nome na confirmação → "Confirmar envio". A mensagem deve sair uma vez só. Depois o Zap abre "Novo contato", preenche, salva, e o cabeçalho da conversa passa a mostrar o nome. O painel deve dizer "Contato salvo como …".
  4. Confira o contato no WhatsApp e na agenda do celular. Depois **apague o contato de teste** no celular.
  5. Casos de erro:
     - o mesmo número já salvo dá `NUMBER_IS_CONTACT` na consulta;
     - o Aceitar com `save_contact` não salva;
     - no `audit.log`, as linhas `save_contact` têm `[número]` e nenhum nome.

### 2026-12-20 — Claude

**Revisão do coordenador desta execução: aceita, fica em review com a T1 aberta (a sonda ao vivo do formulário é do usuário).**

- Li o diff dos 3 commits (8526b8f, 2507f08, 1dc548d), com atenção a quem pode acabar salvo e com que nome: `propose_draft` com `save_contact` só com `new_number` e nome no `contactNameSchema`; o nome vai para o cartão e a confirmação do envio por `textContent`, com aviso quando repete o perfil do WhatsApp; o `Aceitar` nunca salva (a bridge tira o `saveContact` do aceite); no envio, o `save_contact` só depois de um `send_draft` verificado, com o mesmo bilhete, autorizado uma vez só pelo service worker (`authorizeSave`: envio em andamento, `send_draft` já autorizado na mesma conversa, item `newNumber` com `saveContact`; número e nome tirados da fila, nunca do RPC); o `/rpc` recusa o `save_contact` (403); o content script (`savecontact.ts`) exige a conversa aberta pelo `open_number` com esse número, confere o formulário inteiro antes de digitar e de novo antes do clique, nunca mexe no interruptor de sincronizar nem no país, nunca tenta de novo depois do clique (`CONTACT_SAVE_UNCONFIRMED`); um salvar que falha depois do envio para a fila de envios com o aviso. A auditoria leva só a conversa mascarada.
- Reexecutei na worktree (sobre a main 002a0fe): `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 190, bridge 152, extension 1268, mcp 449 + 16 pulados.
- Privacidade: os trechos com cara de telefone das linhas novas são todos inventados (faixas de ficção e padrões óbvios); comparei o diff com o banco local sem imprimir os dados: só palavras comuns, datas e pedaços de palavras de código coincidem; sem token nem caminhos do Windows.
- A T1 fica desmarcada de propósito: os seletores de dentro do formulário são suposição até a sonda; até lá, um salvar deve falhar fechado (`CONTACT_FORM_UNEXPECTED`), com a mensagem já enviada e o contato não salvo.
- Integrada na main por `git merge --ff-only worktree-session-4-4`. Nada ao vivo nesta execução (a 4.5 estava com o Chrome do Zap).
- Falta (só com o usuário): a sonda do formulário Novo contato (roteiro no `dom-map.md` e acima), o ajuste dos seletores e o teste ao vivo com o número de alguém de confiança presente, apagando o contato de teste depois.
