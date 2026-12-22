---
status: backlog
priority: P3
estimate: M
depends_on: [session-2.6]
---
# Sessão 2.7 — Manter emoticons como texto

## Objetivo
Quando o texto aprovado tem um emoticon como ":)", "<3" ou ":(", a mensagem sai com ele literal, como uma pessoa faria apertando apagar logo depois de o WhatsApp Web trocá-lo por emoji; a troca por emoji fica como opção que o agente escolhe, e as conferências da caixa seguem o que foi escolhido.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Ensaio ao vivo.** Pelo protocolo do DevTools na conversa do usuário consigo mesmo, sem enviar: medir se um apagar (beforeinput deleteContentBackward) logo depois da troca reverte o emoji para o emoticon, com que atraso, e para quais emoticons da lista da sessão 4.5.
- [ ] **T2 — Opção no rascunho.** Padrão literal (o texto aprovado vale como está); parâmetro do propose_draft e do draft_reply, por exemplo emoji_conversion: true, para aceitar a troca; o cartão do painel diz qual vale.
- [ ] **T3 — Digitação.** Depois do último caractere de um emoticon conhecido, ler a caixa; se virou emoji e o padrão é literal, um único apagar e conferir que voltou exatamente ao emoticon; senão parar do lado seguro com contagens.
- [ ] **T4 — Conferências.** type_draft e send_draft: no modo literal, a caixa igual ao texto aprovado, sem a tolerância de emoji; com a opção ligada, a tolerância atual da sessão 4.5.
- [ ] **T5 — Testes e teste ao vivo.** Fixture que imita a troca e a reversão (emoticon no meio, no fim, colado em palavra, vários seguidos); envio de teste para o contato indicado pelo usuário, conferindo o texto que saiu.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
