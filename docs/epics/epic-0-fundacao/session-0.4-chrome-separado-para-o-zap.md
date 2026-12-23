---
status: done
priority: P2
estimate: S
assignee: claude
done_at: 2026-12-20T00:51:09-03:00
---
# Sessão 0.4 — Chrome separado para o Zap

## Objetivo
O WhatsApp Web do Zap roda num perfil próprio do Chrome, aberto com --disable-backgrounding-occluded-windows (e só com o WhatsApp dentro), para continuar funcionando mesmo com a janela coberta, sem pesar o Chrome normal do usuário; quando o Claude precisa abrir o WhatsApp, abre esse Chrome.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Perfil e atalho do Zap.** Um perfil separado (--user-data-dir próprio) com a opção, e um comando ou atalho que o abre direto no WhatsApp Web numa janela própria; o Chrome normal do usuário não muda.
- [x] **T2 — Extensão e login.** Instalar a extensão do Zap nesse perfil (deploy:win), colar o token e guiar o usuário no QR do WhatsApp; conferir que só uma aba do WhatsApp responde à bridge.
- [x] **T3 — Abrir pelo Claude.** Quando o WhatsApp não estiver aberto, o Claude abre esse Chrome do Zap (nunca uma aba no Chrome normal); documentar no README e no CLAUDE.md.
- [x] **T4 — Teste com a janela coberta.** Com a janela do Zap totalmente coberta, list_chats percorre a lista e read_messages rola (sem stop hidden); contagens no registro da sessão.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

Feito, no branch `worktree-session-0-4` (worktree `.claude/worktrees/session-0-4`, por causa de outros agentes no repositório; falta juntar ao main):

- **T1:** `scripts/zap-chrome.ps1` abre o Chrome com `--user-data-dir` próprio (`%LOCALAPPDATA%\Zap\Chrome`), `--disable-backgrounding-occluded-windows`, `--no-first-run` e `--no-default-browser-check`, numa janela nova; `-Shortcut` cria o atalho "Zap (WhatsApp)" na área de trabalho (criado), `-DryRun` mostra o comando. `scripts/zap-chrome.mjs` (`pnpm chrome`) faz o mesmo do WSL e não abre uma segunda aba se o `ping` da bridge já responde (`--force` abre mesmo assim). Conferido: o Chrome do Zap sobe como processo próprio e o Chrome normal segue igual.
- **T2:** a extensão foi carregada no perfil novo a partir da pasta já instalada (`%USERPROFILE%\zap-extension`), sem novo `deploy:win`, para não sobrescrever a versão de outro agente; token pela área de transferência (`clip.exe`), sem passar pela conversa. O usuário tirou a extensão do Chrome normal (ela estava conectada e tomaria a conexão: a bridge aceita uma extensão por vez) e tirou do perfil novo o Power Automate e o Acrobat, que o Windows põe em todos os perfis. `ping`: `whatsappReady: true`; o log da bridge mostra uma conexão só, sem substituições.
- **T3:** README (en e pt-BR) e CLAUDE.md: o Claude abre o WhatsApp só com `pnpm chrome`, nunca numa aba do Chrome normal nem por ferramentas com depurador (Playwright, Claude in Chrome), que nunca entram no Chrome do Zap. Saiu a opção de abrir `chrome://extensions`: o Chrome não abre `chrome://` pela linha de comando (abre uma Nova guia); o README manda digitar na barra.
- **T4:** janela do WhatsApp coberta por inteiro por uma janela opaca sempre por cima (helper de teste no scratchpad, fechado depois). `list_chats` limit 150: 145 conversas lidas rolando (stop `time`, não `hidden`). `read_messages` limit 120 numa conversa já lida: 120 mensagens, rolando o histórico para cima (stop `limit`).

Decisões e notas:
- Minimizada continua contando como escondida; o README diz "coberta pode, minimizada não".
- Pesquisa sobre `isTrusted` (eventos sintéticos da extensão) feita a pedido do usuário; relatório fora do repo. Próximo passo sugerido: uma sessão para medir na prática e reduzir sinais (completar as sequências de clique, tirar os keydown/keyup sintéticos em volta do `execCommand`).
- Próximo: juntar o branch ao main; a memória do Claude sobre abrir o WhatsApp foi atualizada para `pnpm chrome`.
