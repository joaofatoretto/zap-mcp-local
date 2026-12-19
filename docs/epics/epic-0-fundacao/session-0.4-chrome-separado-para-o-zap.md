---
status: todo
priority: P2
estimate: S
---
# Sessão 0.4 — Chrome separado para o Zap

## Objetivo
O WhatsApp Web do Zap roda num perfil próprio do Chrome, aberto com --disable-backgrounding-occluded-windows (e só com o WhatsApp dentro), para continuar funcionando mesmo com a janela coberta, sem pesar o Chrome normal do usuário; quando o Claude precisa abrir o WhatsApp, abre esse Chrome.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Perfil e atalho do Zap.** Um perfil separado (--user-data-dir próprio) com a opção, e um comando ou atalho que o abre direto no WhatsApp Web numa janela própria; o Chrome normal do usuário não muda.
- [ ] **T2 — Extensão e login.** Instalar a extensão do Zap nesse perfil (deploy:win), colar o token e guiar o usuário no QR do WhatsApp; conferir que só uma aba do WhatsApp responde à bridge.
- [ ] **T3 — Abrir pelo Claude.** Quando o WhatsApp não estiver aberto, o Claude abre esse Chrome do Zap (nunca uma aba no Chrome normal); documentar no README e no CLAUDE.md.
- [ ] **T4 — Teste com a janela coberta.** Com a janela do Zap totalmente coberta, list_chats percorre a lista e read_messages rola (sem stop hidden); contagens no registro da sessão.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
