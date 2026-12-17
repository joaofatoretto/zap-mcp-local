---
jarvis: 1
locale: pt-BR
---
# Zap

Assistente pessoal de WhatsApp: uma extensão do Chrome (Windows) que opera o WhatsApp Web como se fosse o usuário, em ritmo humano, ligada a um servidor MCP local (WSL) para o Claude Code ler conversas, triar não lidas, sugerir respostas e organizar contatos.

Princípios: só lê a tela e digita como pessoa (sem usar partes internas do WhatsApp Web), nada é enviado sem aprovação do usuário, conteúdo de mensagens é tratado como não confiável (prompt injection), ponte só em 127.0.0.1 com token.

Foco atual: Épico 0 (fundação) concluído: ponte extensão ⇄ bridge ⇄ MCP, sonda do DOM e mapa de seletores (texto, mídia, álbum, enquete, grupos). Decisão: conversas não lidas só são abertas com autorização explícita. Próximo: épico 1 (leitura), começando pela sessão 1.1.

Docs: [arquitetura](arquitetura.md) · [mapa do DOM](dom-map.md).
