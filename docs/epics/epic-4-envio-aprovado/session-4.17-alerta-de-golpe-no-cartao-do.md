---
status: backlog
priority: P2
estimate: M
---
# Sessão 4.17 — Alerta de golpe no cartão do painel

## Objetivo
Antes de aprovar um envio, o usuário vê no cartão do painel quando o texto tem chave Pix, telefone, e-mail ou link, e se esse dado veio de uma mensagem recebida, principalmente de outra conversa. É um aviso: a decisão continua sendo dele.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Achar os dados no texto.** Chave Pix (CPF, CNPJ, telefone, e-mail, chave aleatória e copia e cola), telefone, e-mail e link, em todas as partes de uma sequência. Aproveitar o aviso de link que o painel já tem (panelview.ts) e cuidar dos falsos positivos (datas, valores, horários).
- [ ] **T2 — De onde veio.** No propose_draft, o MCP procura cada dado nas mensagens recebidas do banco local, com as transcrições, comparando só os dígitos ou o endereço normalizado: nesta conversa, em outra conversa ou em nenhuma mensagem conhecida. Sem banco, o aviso diz que não deu para conferir.
- [ ] **T3 — Aviso no cartão.** Destacar o dado no texto e dizer a origem; mais forte quando veio de outra conversa. Refazer a conferência quando o usuário edita o rascunho. Nenhum conteúdo do WhatsApp em logs ou erros.
- [ ] **T4 — Testes e docs.** Com dados inventados: cada tipo de dado, cada origem, sequência, edição e falsos positivos; um rascunho sem esses dados continua igual. Conferir no painel e atualizar docs/arquitetura.md e o README.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
