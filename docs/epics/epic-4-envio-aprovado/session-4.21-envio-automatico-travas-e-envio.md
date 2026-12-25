---
status: backlog
priority: P2
estimate: L
depends_on: [session-4.20]
---
# Sessão 4.21 — Envio automático: travas e envio

## Objetivo
Numa conversa com o automático ligado, um rascunho sai sozinho só quando passa por todas as travas; qualquer dúvida volta para o clique do usuário.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — O que sempre volta para o clique.** Chave Pix, telefone, e-mail ou link no texto, dado vindo de outra conversa ou não conferido, conversa nova, número novo, salvar contato, reação e aviso de aceite que falhou.
- [ ] **T2 — Só em resposta.** Só sai depois de uma mensagem recebida que o agente leu, nunca para puxar conversa, e se chegou outra mensagem no meio, o rascunho não sai: volta para o agente.
- [ ] **T3 — Tetos próprios.** Hoje o teto conta conversas, e mais mensagens para a mesma não gastam outro envio: o automático precisa de um máximo de mensagens por conversa e por hora, e de parar se dois robôs ficarem respondendo um ao outro. Manter o intervalo humano e a janela para cancelar.
- [ ] **T4 — Risco de vazar outra conversa.** Quem escreve pode tentar tirar do agente o que está noutra conversa. Decidir o que o agente pode ler ou usar enquanto responde no automático; nenhuma conferência do texto pega tudo.
- [ ] **T5 — Registro para o usuário.** O painel mostra tudo o que saiu sozinho, com hora e conversa; a auditoria marca o envio como automático, sem conteúdo.
- [ ] **T6 — Testes e docs.** Com dados inventados; revisão de segurança independente antes de ligar numa conversa real.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
