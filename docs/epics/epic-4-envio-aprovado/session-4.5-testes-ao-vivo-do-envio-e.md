---
status: todo
priority: P1
estimate: M
depends_on: [session-4.2, session-3.3]
---
# Sessão 4.5 — Testes ao vivo do envio e do banco local

## Objetivo
As sessões 3.1 a 3.3, 4.1 e 4.2, feitas na execução autônoma sem tocar no WhatsApp de verdade, são conferidas ao vivo pelo usuário: o banco local grava e busca, etiquetas, notas, pendências e o relatório batem com os dados reais, o Enter simulado envia de fato uma única vez depois da aprovação no painel, e a busca de contato salvo abre a conversa certa. O que falhar vira correção ou sessão nova.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Preparar o ambiente.** pnpm build na raiz, reiniciar a bridge, deploy:win da extensão (sem permissão nova) e reconectar o /mcp; conferir o painel em Conectado.
- [ ] **T2 — Banco local, etiquetas e relatório (3.1–3.3).** read_messages na conversa consigo mesmo, search_messages, stat de ~/.config/zap/zap.db igual a 600 e versão 2; tag_contact, set_contact_note, list_contacts e waiting_for_reply com days 0, depois limpar; pnpm report e conferir datas e pendências.
- [ ] **T3 — Envio aprovado com contato de confiança (4.1 T4).** propose_draft curto para um contato de confiança presente, Enviar… e Confirmar envio no painel; conferir que sai uma vez só, a caixa esvazia e a auditoria não tem texto. Se o Enter simulado não enviar, corrigir para clicar no botão de enviar.
- [ ] **T4 — Busca de contato salvo (4.2).** dom_probe com um nome digitado na busca do Nova conversa e conferir os 7 itens do docs/dom-map.md e CONTACT_SECTION_LABELS; propose_draft com new_chat para um contato salvo de confiança até o envio; um nome inexistente (CONTACT_NOT_FOUND) e, se houver, um homônimo (CONTACT_AMBIGUOUS).
- [ ] **T5 — Registrar e corrigir.** Contagens no registro da sessão (sem nomes nem textos); tickar a T4 da 4.1; o que falhar vira correção nesta sessão ou sessão nova.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
