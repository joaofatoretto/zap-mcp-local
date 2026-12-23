---
status: backlog
priority: P3
estimate: S
---
# Sessão 4.11 — Sugestões do WhatsApp abertas na hora do Enter

## Objetivo
Quando o texto aprovado termina com algo que abre um painel de sugestões do WhatsApp Web (":smile" abre um de emojis; talvez "@" em grupos), o Zap percebe antes do Enter: a tecla nunca escolhe uma sugestão no lugar de enviar, e a mensagem sai igual ao texto aprovado ou nada é apertado.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Mapear ao vivo.** Visto em 2026-12-23 na conversa consigo mesmo: " :smile" no fim do texto abre um painel com botões de emoji fora da caixa; ":P", ":D" e "smile" não abrem. Medir quais finais abrem (duas letras ou mais depois de ":", colado numa palavra, depois de quebra de linha), o "@" em grupo, e o que o Enter faz com o painel aberto.
- [ ] **T2 — Fechar ou recusar antes do Enter.** O send_draft confere se há um painel de sugestões aberto: fecha como uma pessoa (Escape) e confere a caixa de novo, ou recusa sem apertar Enter; seletores só no selectors.ts.
- [ ] **T3 — Testes.** Fixture com o painel aberto; o Enter nunca sai com ele na tela.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**Pendência acrescentada (2026-12-23, da sessão 4.10):** um envio recusado logo antes do Enter por outro motivo (teto, aba escondida) ainda deixa o texto inteiro na caixa, com aviso, como desde a 4.1. A limpeza nova da 4.10 (`clear_draft` só com a caixa exatamente igual, depois de fechar o bilhete) poderia cobrir esse caso também.
