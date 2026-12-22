---
status: backlog
priority: P2
estimate: M
---
# Sessão 0.7 — Bridge sempre no ar e ambiente de desenvolvimento

## Objetivo
A bridge do Zap fica no ar sem ninguém lembrar de subir nem de reiniciar depois de um merge, o open_whatsapp não abre um segundo WhatsApp por causa de uma aba descartada, e o ambiente de desenvolvimento (sondas pelo DevTools no Chrome do Zap) fica seguro e no repositório.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Bridge sempre no ar.** Decidir com o usuário e fazer: a bridge como serviço compartilhado do Jarvis, ou o MCP subindo a bridge quando ela não responde; hoje ela só roda enquanto a sessão que a subiu vive, e outros repositórios com o MCP ficam sem ela.
- [ ] **T2 — Reiniciar a bridge depois de um merge.** Uma bridge antiga rodando com o @zap/shared novo causou uma falha ao vivo em 2026-12-22; detectar a versão (hash do build) e avisar ou reiniciar sozinha quando o dist mudar.
- [ ] **T3 — Aba do WhatsApp descartada.** Quando o Chrome descarta a aba do WhatsApp, a extensão diz NO_WHATSAPP_TAB e o open_whatsapp abriria outra (que toma a sessão): código de erro próprio ou recarregar a aba descartada.
- [ ] **T4 — pnpm chrome e launchclaim.** pnpm chrome também confere o -Running com a bridge fora do ar; scripts/zap-chrome.mjs deixa de importar packages/mcp/src/launchclaim.ts direto (módulo compartilhado ou build).
- [ ] **T5 — Chrome do Zap sem porta de depuração.** Em 2026-12-22 o Chrome do Zap foi reiniciado com --remote-debugging-port=9333 para as sondas; fora do desenvolvimento ele volta a abrir sem a porta (qualquer processo local poderia controlá-lo).
- [ ] **T6 — Ferramenta de sonda pelo DevTools no repositório.** Levar o helper de CDP (conectar, ler, clicar, digitar, sem emulação de tema) da pasta temporária do Windows para scripts/dev, com as regras: só desenvolvimento, nunca o Playwright no Chrome do Zap (ele troca o tema da página).

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

**Pendência acrescentada (2026-12-22):** o teste `test/open-whatsapp.test.ts` > "reserva de abertura (open-whatsapp.lock) > processos ao mesmo tempo: só um ganha, sem reserva e com uma velha" falha de vez em quando com a máquina carregada (uma vez na sessão 4.8 e uma na 2.6; passou em 3 reexecuções seguidas). Deixar o teste estável (prazos maiores ou sincronização explícita), sem afrouxar a garantia de um só ganhar.
