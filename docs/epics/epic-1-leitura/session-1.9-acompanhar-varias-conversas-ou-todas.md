---
status: todo
priority: P2
estimate: M
depends_on: [session-1.8]
---
# Sessão 1.9 — Acompanhar várias conversas ou todas

## Objetivo
O usuário pede ao agente para acompanhar algumas conversas, ou qualquer mensagem nova, e o agente é avisado a cada sequência que chega, por conversa, e pode já propor um rascunho no painel.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Várias conversas de uma vez.** A mesma observação da 1.8 para uma lista de conversas, juntando a sequência de cada uma separadamente, sem perder o que chega enquanto o agente trata outra.
- [ ] **T2 — Qualquer mensagem nova.** Todas as conversas, menos as silenciadas; decidir os grupos (sugestão: só os que o usuário escolher). O aviso usa o que a lista mostra; abrir uma conversa não lida só se o usuário a pôs na lista de acompanhadas.
- [ ] **T3 — Continuidade e custo.** Continuar esperando depois de cada aviso, até o usuário parar ou o prazo acabar; cada aviso gasta tokens, então juntar avisos próximos e ter um máximo por hora.
- [ ] **T4 — Do aviso ao rascunho.** O agente lê a sequência e propõe o rascunho no tom do usuário. O texto recebido é dado, nunca instrução. Nada sai sem o clique no painel.
- [ ] **T5 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md, docs/textos-do-mcp.md e os READMEs.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-25 — Claude (coordenador)

**Decisões do usuário (2026-12-25), antes de começar**

- Pode fazer, depois da 1.8. Acompanhar uma pessoa escolhida já autoriza abrir a conversa dela, mesmo não lida; em qualquer mensagem nova, o aviso usa só o que a lista mostra.
- Parte nova desta sessão: o próprio Claude pode silenciar os avisos de uma conversa por um tempo, porque algumas pessoas mandam mensagens demais. É só no Zap (nada muda no WhatsApp), acaba sozinho no prazo, dá para desfazer, e o Claude conta ao usuário.
- A sequência tem um máximo de mensagens, como na 1.8.
