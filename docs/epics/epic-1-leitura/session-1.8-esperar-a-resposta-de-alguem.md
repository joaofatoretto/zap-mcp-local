---
status: backlog
priority: P2
estimate: L
---
# Sessão 1.8 — Esperar a resposta de alguém

## Objetivo
A pedido do usuário, o agente espera a resposta de uma conversa e fica sabendo assim que ela chega, já com as mensagens que a pessoa mandou em sequência, sem consultar a lista em laço.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Perceber a mensagem nova.** A extensão observa a linha da conversa na lista (MutationObserver), sem clicar, sem abrir e sem mexer na página. Conferir ao vivo com a janela coberta, com a conversa fora das linhas montadas e com a conversa já aberta. Uma reação ou uma mensagem do próprio usuário não conta como resposta.
- [ ] **T2 — Juntar a sequência.** Depois da primeira mensagem, esperar alguns segundos sem mensagem nova (com um máximo) antes de avisar. Ver se a lista mostra que a pessoa está digitando, para esperar mais.
- [ ] **T3 — Avisar o agente.** Decidir a forma: uma tool do MCP que fica esperando, ou um comando que o Claude Code roda em segundo plano e que acorda o agente quando termina. Conferir o tempo máximo de uma tool, o cancelamento e o que acontece se a bridge ou o WhatsApp cair no meio.
- [ ] **T4 — Regras de segurança.** Só uma conversa que o usuário pediu, com prazo máximo. O aviso não abre a conversa: ler uma não lida continua exigindo a autorização dele. O conteúdo vai dentro do delimitador, uma mensagem escondida continua escondida, e a resposta nunca autoriza ação. Nada é enviado sem o clique no painel.
- [ ] **T5 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md, docs/textos-do-mcp.md e os READMEs.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
