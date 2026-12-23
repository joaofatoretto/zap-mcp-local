# Sondas pelo DevTools (só desenvolvimento)

Ferramentas para olhar o WhatsApp Web no Chrome do Zap enquanto se desenvolve. O produto (extensão, bridge, MCP) nunca usa depurador nem importa nada daqui.

- `pnpm dev:chrome` abre o Chrome do Zap com a porta de depuração 9333, só em 127.0.0.1, e só se ele estiver fechado (`-DryRun` mostra o comando). É o único comando que abre a porta.
- `cdp.mjs` é o cliente do protocolo cru: `connect()` com `ev`, `click`, `type`, `key`, `send`. Roda no Node do Windows, porque o WSL não alcança essa porta. Do WSL, a partir de `/mnt/c`: `node.exe "$(wslpath -w <repo>/scripts/dev/cdp.mjs)" status`.

## Regras

1. Com a porta aberta, qualquer programa do computador controla o WhatsApp do usuário. Feche o Chrome do Zap ao terminar; aberto de novo por `pnpm chrome` ou `open_whatsapp`, ele volta sem a porta. O `bridge_status` do MCP e o `pnpm chrome -Running` dizem se ela está aberta.
2. Nunca o Playwright no Chrome do Zap: ao conectar, ele emula a página e troca o tema claro/escuro na frente do usuário. Nada de emulação aqui também: o `cdp.mjs` recusa esses métodos, e os que navegam, fecham ou recarregam a página.
3. Uma conexão por execução, fechada no fim.
4. Nada do WhatsApp na saída: imprima estrutura e contagens, nunca nomes, mensagens ou números. Scripts de sonda e o que eles leem ficam no scratchpad, nunca no repositório.
5. Nunca enviar mensagem, nem abrir conversa não lida, sem o usuário pedir.
