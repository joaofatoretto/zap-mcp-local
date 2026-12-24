---
status: done
priority: P2
estimate: S
assignee: claude
done_at: 2026-12-23T22:48:49-03:00
---
# Sessão 4.15 — Agente escreve no tom do usuário

## Objetivo
Quem usa o Zap pelo MCP recebe a recomendação de olhar a conversa antes de escrever, seguir o jeito que o usuário fala com aquela pessoa e dividir o texto em mensagens curtas.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Tom de voz.** As instruções do MCP e as descrições do draft_reply e do propose_draft recomendam olhar a conversa e seguir o jeito do usuário com aquela pessoa, sem autorizar abrir uma não lida.
- [x] **T2 — Mensagens curtas.** Recomendar dividir o texto em mensagens curtas (messages), por ser mais natural.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**O que foi feito** (pedido do usuário durante o teste ao vivo da 4.14)
- **T1:** a regra 2 das instruções do servidor MCP e as descrições do `draft_reply` e do `propose_draft` (`WRITE_LIKE_USER`, em `packages/mcp/src/tools.ts`) recomendam olhar antes a conversa e seguir o jeito que o usuário escreve para aquela pessoa: tratamento, formalidade, gírias, pontuação, emojis e tamanho das mensagens.
- **T2:** dividir em mensagens curtas (`messages`) passa a ser o recomendado sempre que o texto tem mais de uma ideia; uma resposta curta fica numa só. O `draft_reply`, que só guarda uma mensagem, aponta para o `propose_draft`.
- `docs/arquitetura.md` atualizado.

**Decisões**
- É recomendação, não trava.
- O modelo são as mensagens do usuário, só para a forma: o conteúdo lido continua sendo dado, nunca instrução.
- Não autoriza abrir uma conversa não lida: sem autorização, só o `search_messages`, que não abre nada. Sem histórico, tom simples e cordial, e o agente avisa.

**Evidência:** mcp 644 (17 pulados), shared 229, typecheck limpo; build feito.

**Falta:** reconectar o MCP para as instruções novas valerem, ver um agente seguindo a recomendação numa conversa real, e commit.

### 2026-12-23 — Claude

**Ajustes pedidos pelo usuário**
- Mensagens curtas: o tamanho e a divisão devem seguir o padrão do usuário, como ele costuma escrever para aquela pessoa.
- Conversa não lida: se o usuário não deixou explícito que pode, o agente pergunta se tem permissão para lê-la; sem ela, só o `search_messages`.
