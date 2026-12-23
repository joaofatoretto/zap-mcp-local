---
status: backlog
priority: P2
estimate: M
depends_on: [session-5.2]
order: 2
---
# Sessão 5.1 — Transcrição local opcional

## Objetivo
Como opção, o próprio MCP transcreve a mensagem de voz baixada com o Whisper local (GPU quando houver, CPU com modelo menor senão), sem mandar áudio para a nuvem, e o agente escolhe entre receber o arquivo ou o texto.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Whisper local.** faster-whisper em português, detectando GPU ou CPU, modelo configurável (ZAP_TRANSCRIBE e ZAP_WHISPER_MODEL), desligado se não estiver instalado.
- [ ] **T2 — Transcrever pela tool.** download_audio com transcribe: true (ou uma transcribe_audio), texto no delimitador de conteúdo não confiável, cache por mensagem no banco local, arquivo apagado depois.
- [ ] **T3 — Testes e teste ao vivo.** Áudio inventado de teste; tempo e qualidade medidos na máquina do usuário; nada de áudio nem texto em log.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

**Pendências do épico 5 para esta sessão (2026-12-22):** (1) no `read_messages`, as mensagens de voz mais recentes de uma conversa vieram sem duração (o `download_audio` devolveu a duração certa): ler a duração delas como nas outras; (2) conferir com um áudio novo, mandado por alguém de confiança, se o "Baixar" marca o áudio como ouvido para quem mandou (a T4 da 5.2), antes de transcrever em série.
