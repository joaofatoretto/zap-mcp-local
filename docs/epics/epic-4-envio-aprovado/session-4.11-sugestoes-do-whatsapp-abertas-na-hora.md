---
status: done
priority: P3
estimate: S
assignee: claude
done_at: 2026-12-23T18:25:55-03:00
---
# Sessão 4.11 — Sugestões do WhatsApp abertas na hora do Enter

## Objetivo
Quando o texto aprovado termina com algo que abre um painel de sugestões do WhatsApp Web (":smile" abre um de emojis; talvez "@" em grupos), o Zap percebe antes do Enter: a tecla nunca escolhe uma sugestão no lugar de enviar, e a mensagem sai igual ao texto aprovado ou nada é apertado.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear ao vivo.** Visto em 2026-12-23 na conversa consigo mesmo: " :smile" no fim do texto abre um painel com botões de emoji fora da caixa; ":P", ":D" e "smile" não abrem. Medir quais finais abrem (duas letras ou mais depois de ":", colado numa palavra, depois de quebra de linha), o "@" em grupo, e o que o Enter faz com o painel aberto.
- [x] **T2 — Fechar ou recusar antes do Enter.** O send_draft confere se há um painel de sugestões aberto: fecha como uma pessoa (Escape) e confere a caixa de novo, ou recusa sem apertar Enter; seletores só no selectors.ts.
- [x] **T3 — Testes.** Fixture com o painel aberto; o Enter nunca sai com ele na tela.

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

### 2026-12-23 — Claude

**Andamento (2026-12-23), commits a088624, b05a755 e feccbd9 na main local, já no Chrome do Zap.**
- **T1 (falta uma parte):** medido na conversa consigo mesmo, sem enviar. Abrem as sugestões: ':' no começo de uma palavra e duas letras ou mais (':sm', ':smile', '(:sm', ':coração', também numa linha nova). Não abrem: ':s', ':smile:', 'teste:smile', '10:30', ':zzzz' e o ':smile' com texto depois. Detalhes em docs/dom-map.md. **Falta** o '@' num grupo: os seletores de menção são suposição.
- **T2:** com sugestões abertas, um Escape, até 1 s de espera, tudo conferido de novo e só então o Enter. Se não fecham: SEND_SUGGESTIONS_OPEN, nenhum Enter, e o painel diz para mudar o fim do texto. Sem sugestões, nenhum Escape (ele fecharia a conversa).
- **Pendência da 4.10 incluída:** quando o envio é recusado antes do Enter, o texto que o Zap digitou é apagado, só se a caixa tiver exatamente ele.
- **T3:** testes com a página falsa e com o portal da sonda.

**Revisão independente:** nenhum caminho de envio sem aprovação nem em dobro; um achado menor (o painel escondia o motivo), corrigido com o código próprio.

**Falta ao vivo:** o que o Escape faz de verdade com as sugestões abertas, num envio aprovado pelo usuário que termine em ':smile'.

### 2026-12-23 — Claude

**Ao vivo (2026-12-23):** envio aprovado pelo usuário, para a conversa consigo mesmo, com um texto que termina em ':smile' (que abre as sugestões, pela medição da T1): saiu, com verified true, e o balão relido é igual ao texto aprovado. O Escape não fechou a conversa nem mexeu no texto.

**Para o usuário:** a T1 fica aberta só pelo '@' num grupo. Indicar um grupo em que o Zap possa digitar um '@' sem enviar.

### 2026-12-23 — Claude

**T1 feita (2026-12-23): menções medidas num grupo indicado pelo usuário, sem enviar e com a caixa apagada depois.** A suposição estava errada: a lista de menções abre no mesmo portal das sugestões de emoji (contact-mention-list-item e mention-all-list-item), sem listbox e com o aria-activedescendant vazio, então o código anterior não a veria. Corrigido em selectors.ts, com teste e docs/dom-map.md, e já no Chrome do Zap. Testes da extensão: 1686 passaram.

**Limite:** o Escape com a lista de menções aberta não foi visto num envio de verdade. Se ela não fechar, o Enter não é apertado e o painel diz para mudar o fim do texto.
