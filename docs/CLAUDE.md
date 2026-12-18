---
jarvis: 1
locale: pt-BR
---
# Zap

Assistente pessoal de WhatsApp: uma extensão do Chrome (Windows) que opera o WhatsApp Web como se fosse o usuário, em ritmo humano, ligada a um servidor MCP local (WSL) para o Claude Code ler conversas, triar não lidas, sugerir respostas e organizar contatos.

Princípios: só lê a tela e digita como pessoa (sem usar partes internas do WhatsApp Web), nada é enviado sem aprovação do usuário, conteúdo de mensagens é tratado como não confiável (prompt injection), ponte só em 127.0.0.1 com token.

Foco atual: épico 1 (leitura) entregue, com as sessões 1.1 a 1.3 em revisão: list_chats, open_chat, read_messages e triage_unread, que trabalha só com a lista. Épico 2 começou: a sessão 2.1 (draft_reply, rascunho digitado sem nunca enviar) está em revisão. Decisão: conversas não lidas só são abertas com autorização explícita. Próximo: sessões 2.2 (proteções) e 2.3 (painel).

Docs: [arquitetura](arquitetura.md) · [mapa do DOM](dom-map.md).
