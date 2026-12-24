---
status: done
priority: P2
estimate: S
assignee: claude
done_at: 2026-12-23T22:48:49-03:00
---
# Sessão 4.16 — Conversa que já existe abre direto da lista

## Objetivo
Com new_chat, se a pesquisa da lista já achou a conversa com o contato, o Zap a abre dali, como uma pessoa, em vez de pesquisar o mesmo nome de novo em Nova conversa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Abrir da lista.** O check_new_chat já devolve existing, e o fluxo ignora: com existing true, abrir pela lista. Cuidar de um grupo com o mesmo nome do contato: na dúvida, seguir por Nova conversa como hoje.
- [x] **T2 — Orientar o agente.** A descrição do new_chat diz para não usá-lo quando a conversa já está na lista.
- [x] **T3 — Testes.** Conversa existente, inexistente, não lida e grupo com o mesmo nome; teste ao vivo com um contato de confiança.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**O que foi feito**
- **T1:** o `check_new_chat` ganhou `open: true` (`packages/extension/src/chatcheck.ts`), e o fluxo da conversa nova com contato o usa. Se a pesquisa acha a conversa, ela é aberta dali, com uma pesquisa só; se já está aberta, nada é clicado. Isso também resolve a recusa do envio quando a conversa do contato já estava aberta.
- **Grupo com o mesmo nome:** visto ao vivo, o botão do cabeçalho diz "Informações de contato" numa pessoa e "Dados do grupo" num grupo. Só segue pela lista se é uma pessoa, a única linha com o nome, com todas as linhas à vista. Na dúvida, vai por "Nova conversa", como antes. Não lida continua recusada.
- **T2:** o parâmetro `new_chat` e a descrição do `propose_draft` dizem para não usá-lo quando a conversa já está na lista.
- **T3:** testes de pessoa, já aberta, grupo, rótulo desconhecido, homônimo em Contatos, linhas que faltam ver, não lida, homônimas, inexistente e clique que não abre.

**Ao vivo, sem enviar nada:** contato de confiança com outra conversa na tela (abriu, 7 s), o mesmo já aberto (sem clique), outro contato (abriu, 6 s) e um grupo com homônimo (`CHAT_AMBIGUOUS`, nada clicado).

**Não visto ao vivo:** o envio inteiro por esse caminho. A marca de abertura que o envio exige tem teste automático; sem ela, ele recusa sem enviar.

**Evidência:** shared 230, bridge 179, extension 1772, mcp 644 (17 pulados), typecheck limpo; build e `deploy:win` feitos. `docs/arquitetura.md` e a visão geral do projeto atualizadas.
