---
status: backlog
priority: P2
estimate: M
depends_on: [session-4.17]
---
# Sessão 4.18 — Arestas achadas na revisão de 2026-12-24

## Objetivo
Uma correção de rascunho não perde o que o usuário já disse sobre salvar e sincronizar o contato, e o aviso de golpe cobre também o rascunho digitado direto na caixa.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Salvar e sincronizar na nova proposta.** Uma proposta nova para o mesmo número não herda save_contact nem sync_contact: false da que ela substitui (propose, em packages/extension/src/drafts.ts). Se o Claude só corrige o texto e propõe o contato sem repetir o opt-out, ele sincroniza com o celular. Decidir: herdar o opt-out ou avisar na resposta.
- [ ] **T2 — Aviso de golpe no draft_reply.** O draft_reply digita direto na caixa e não passa pelo painel: hoje não avisa quando o texto tem chave Pix, telefone, e-mail ou link vindo de outra conversa. Decidir se a resposta da tool ganha a mesma nota do propose_draft.
- [ ] **T3 — Prévias de rascunho e de reação.** O aviso ignora as prévias da lista que são um rascunho ou uma reação, pelo texto esperado (Rascunho: e Reagiu com ... a: ...). Falta confirmar esse texto no WhatsApp real (NOT_A_MESSAGE_RE em packages/mcp/src/store.ts; REACTION_RE em hidden.ts usa a mesma forma).
- [ ] **T4 — Dica do MENU_ITEM_NOT_FOUND.** A dica do erro cobre o mark_unread e o draft_reply, mas não o download_audio (item Baixar).
- [ ] **T5 — Testes e docs.** Com dados inventados; atualizar docs/arquitetura.md.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
