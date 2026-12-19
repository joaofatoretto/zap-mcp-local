---
jarvis: 1
locale: pt-BR
---
# Zap

Assistente pessoal de WhatsApp: uma extensão do Chrome (Windows) que opera o WhatsApp Web como se fosse o usuário, em ritmo humano, ligada a um servidor MCP local (WSL) para o Claude Code ler conversas, triar não lidas, sugerir respostas e organizar contatos.

Princípios: só lê a tela e digita como pessoa (sem usar partes internas do WhatsApp Web), nada é enviado sem aprovação do usuário, conteúdo de mensagens é tratado como não confiável (prompt injection), ponte só em 127.0.0.1 com token.

Foco atual: épicos 1 (leitura) e 2 (rascunhos com aprovação humana) entregues (sessões 1.1–1.4 e 2.1–2.4 done): list_chats, open_chat, read_messages, triage_unread com palpites de ruído e de resposta, mark_unread com remarcação depois da leitura, draft_reply com citação, propose_draft e o painel, limite de ritmo e log de auditoria. Decisões: conversas não lidas só são abertas com autorização explícita e voltam como não lidas depois (só a bolinha, sem a contagem); o WhatsApp Web fica numa janela própria e visível. Próximo: sessões 1.5 (triagem completa e paginada), 2.5 (rascunho e ritmo) e 1.6 (alcançar qualquer conversa); na execução autônoma de 2026-12-19, as sessões 3.1–3.3 (banco local, search_messages, etiquetas, notas, waiting_for_reply, relatório `pnpm report`) e 4.1–4.2 (envio aprovado no painel, conversa nova com contato salvo) ficaram em review sem teste ao vivo; a sessão 4.5 reúne esses testes ao vivo, antes das 4.3 e 4.4.

Docs: [arquitetura](arquitetura.md) · [mapa do DOM](dom-map.md).
