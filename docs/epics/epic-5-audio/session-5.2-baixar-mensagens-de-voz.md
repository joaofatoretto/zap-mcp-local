---
status: in-progress
priority: P1
estimate: M
order: 1
assignee: claude
---
# Sessão 5.2 — Baixar mensagens de voz

## Objetivo
O read_messages identifica cada mensagem de voz (id, duração, de quem) e a tool download_audio baixa uma delas do jeito que uma pessoa faria, sem marcar como ouvida para quem mandou, salva o arquivo numa pasta local privada e devolve o caminho para o agente transcrever com as ferramentas dele.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Mapear o áudio ao vivo.** Sonda do DOM da mensagem de voz (recebida e enviada): player, duração, menu da mensagem com Baixar, e onde o arquivo aparece; conferir ao vivo o que marca o áudio como ouvido (tocar, baixar, ler o blob) antes de escolher o caminho.
- [ ] **T2 — Áudio no read_messages.** Cada mensagem de voz vem com id, duração e autor (no delimitador de conteúdo não confiável), no lugar do aviso genérico de áudio.
- [ ] **T3 — Tool download_audio.** Baixa o áudio de uma mensagem (chat e id) sem tocar o áudio nem marcar como ouvido, como uma pessoa; salva em ~/.config/zap/audio (modo 600, apagado depois de um prazo), devolve caminho, formato e duração; conta no limite de ritmo; auditoria sem conteúdo.
- [ ] **T4 — Testes e teste ao vivo.** Fixtures com áudio inventado; teste ao vivo numa conversa de teste, conferindo que o remetente não vê o áudio como ouvido.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
