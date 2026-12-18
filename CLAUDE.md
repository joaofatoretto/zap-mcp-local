# Zap

O plano deste projeto (épicos, sessões e tarefas) fica em `docs/`, no formato Jarvis docs. A visão geral abaixo é carregada em toda sessão.

@docs/CLAUDE.md

## Notas técnicas
- Stack: TypeScript strict, ESM, pnpm workspace (`packages/shared|bridge|mcp|extension`), Node 24, vitest, esbuild. Arquitetura e protocolo em `docs/arquitetura.md`.
- Comandos (na raiz): `pnpm install`; `pnpm -r build`, `pnpm -r typecheck`, `pnpm -r test`; `pnpm bridge` (roda a bridge já compilada: sempre rode `pnpm build` antes; o MCP também roda de `dist/`); `pnpm --filter @zap/extension deploy:win` (builda, copia a extensão para `%USERPROFILE%\zap-extension` e, com a bridge no ar, manda a extensão se recarregar e pôr o content script novo nas abas do WhatsApp; só a primeira instalação ou uma mudança de permissão pede recarregar em chrome://extensions).
- Testes de alcance a partir do Windows: `scripts/win-check.ps1`.
- Seletores do WhatsApp Web só ficam no módulo de seletores (`packages/extension/src/selectors.ts`). O código da extensão nunca toca internos do WhatsApp Web (webpack, `window.Store`, wa-js e afins): só lê o DOM e simula ações de pessoa.
- O servidor MCP é registrado no `.mcp.json` do projeto pelo coordenador; nunca logar conteúdo de mensagens.
- **Antes de todo commit e push**, verificar que nenhum dado do WhatsApp do usuário entrou no repositório: nomes de contatos e grupos, telefones, prévias, mensagens, nomes de listas, o token, caminhos com o usuário do Windows. Conferir o diff inteiro e os arquivos novos (de preferência comparando com o que foi lido no WhatsApp real, sem imprimir esses dados). Fixtures e testes só com dados inventados; saídas de sonda e de testes manuais ficam no scratchpad, nunca no repo; o registro da sessão traz só contagens.
