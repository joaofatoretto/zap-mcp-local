---
jarvis: 1
locale: pt-BR
---
# Zap

Assistente pessoal de WhatsApp: uma extensão do Chrome (Windows) que opera o WhatsApp Web como se fosse o usuário, em ritmo humano, ligada a um servidor MCP local (WSL) para o Claude Code ler conversas, triar não lidas, sugerir respostas e organizar contatos.

Princípios: só lê a tela e digita como pessoa (sem usar partes internas do WhatsApp Web), nada é enviado sem aprovação do usuário, conteúdo de mensagens é tratado como não confiável (prompt injection), ponte só em 127.0.0.1 com token.

Foco atual (2026-12-26): épicos 0 a 4 prontos (fundação, leitura, rascunhos com aprovação, organização, envio aprovado): envio pelo painel, conversa nova com contato salvo ou com número, salvar contato, reações, sequências de mensagens curtas, e o agente orientado a escrever no tom do usuário. Esperam o aceite do usuário: MCP mais leve em tokens (0.10), esconder e apagar mensagens do banco local (3.4), a mensagem escondida fora da lista e da citação (3.5 e 3.6), reação na triagem e nas pendências (1.7 e 3.7), esperar a resposta de alguém e acompanhar conversas (1.8 e 1.9), alerta de golpe no cartão do painel (4.17), arestas da revisão (4.18) e não salvar o contato dito na conversa (4.19). No épico 5 (áudio), baixar, transcrever e buscar nas transcrições das mensagens de voz funciona; falta o teste da marca de "ouvido" (5.2, em review). Em andamento: o auto mode, em que um clique do usuário no painel libera os envios de uma conversa (4.20 a 4.22; decidido em 2026-12-25). A escolha no painel (4.20) está em review, sem enviar nada e ainda não instalada; as travas e o envio (4.21) estão no branch `wip/session-4.21`, com 6 achados de revisão a corrigir antes de instalar; depois vem o modo perigoso (4.22). No backlog: arestas do envio e dos testes (4.23). Decisões que valem sempre: nada sai sem o clique do usuário no painel; conversas não lidas só são abertas com autorização explícita e voltam como não lidas depois (só a bolinha, sem a contagem); o WhatsApp Web roda num Chrome próprio do Zap.

Docs: [arquitetura](arquitetura.md) · [mapa do DOM](dom-map.md).
