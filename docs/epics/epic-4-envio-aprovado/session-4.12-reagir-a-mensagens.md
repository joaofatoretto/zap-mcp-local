---
status: done
priority: P3
estimate: M
assignee: claude
done_at: 2026-12-23T18:25:57-03:00
---
# Sessão 4.12 — Reagir a mensagens

## Objetivo
O usuário pede uma reação a uma mensagem (por exemplo, um coração na última do grupo), ela aparece no painel com a mensagem e o emoji, e só sai depois da aprovação dele, pelo menu Reagir do WhatsApp Web, como uma pessoa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Mapear ao vivo.** O item Reagir do menu da mensagem (visto em 2026-12-22), os emojis rápidos, o botão de mais emojis, e como a mensagem mostra a minha reação; na conversa do usuário consigo mesmo.
- [x] **T2 — Proposta e aprovação.** Uma reação é vista pelos outros: entra na fila do painel com a mensagem citada e o emoji, e só sai com o clique do usuário; conta nos limites de ritmo e no log de auditoria, sem conteúdo.
- [x] **T3 — Reagir como uma pessoa.** Menu da mensagem, Reagir, o emoji; confere que a reação apareceu na mensagem certa; nunca troca nem tira sem querer uma reação que o usuário já pôs.
- [x] **T4 — Ler as reações.** Ver se o read_messages pode dizer quais reações uma mensagem tem.
- [x] **T5 — Testes e teste ao vivo.** Fixtures com dados inventados; ao vivo na conversa consigo mesmo.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**O que foi feito (2026-12-23), na main local e no Chrome do Zap.**
- **T1:** o "Reagir" ao lado do balão abre a barra com 6 emojis (👍 ❤️ 😂 😮 😢 🙏) e um "+"; aria-pressed diz qual é a reação do usuário. O menu da mensagem não abre mais a barra junto. Detalhes em docs/dom-map.md.
- **T2:** tool propose_reaction; a reação vai na mesma fila dos envios, com cartão próprio (quem, quando, o texto e o emoji) e os mesmos bilhete, tetos, ritmo e auditoria. Só reage a uma mensagem que o read_messages já leu.
- **T3:** confere a conversa e a mensagem (editada ou apagada, recusa) logo antes do clique. Nunca troca nem tira por engano a reação do usuário.
- **Tirar (pedido do usuário nesta sessão):** remove: true, com botão próprio ("Tirar reação"); para trocar, tira a antiga e depois põe a nova.
- **T4:** o read_messages traz os emojis das reações de cada mensagem, sem quem reagiu.
- **Fora:** o botão "+" (outros emojis).

**Revisão independente:** nenhum caminho sem aprovação; corrigidos: uma mensagem com texto acrescentado passava como igual, avisos que falavam em mensagem, e data e hora no cartão.

**Ao vivo, num grupo indicado pelo usuário, tudo aprovado por ele no painel:** pôs 👍, tirou, pôs 😂 numa mensagem que já tinha o 😂 de outra pessoa (que ficou), e depois mandou uma mensagem. Os 4 passos com verified true, relidos no balão e na barra.

**Evidência:** shared 229, bridge 179, extension 1705, mcp 641 (17 pulados).

### 2026-12-23 — Claude

**Segunda revisão independente (a parte de tirar reação):** nenhum caminho em que tirar vire pôr, nem o contrário. Corrigidos dois casos raros em que o painel diria "Reação tirada" sem ter certeza: agora só vale se o emoji sumiu do balão ou a contagem caiu, com a mensagem na tela; e, sem o emoji na barra, recusa em vez de dizer que já está feito. Esses ajustes têm testes (extension 1707), mas vieram depois do teste no grupo. Nada pendente.
