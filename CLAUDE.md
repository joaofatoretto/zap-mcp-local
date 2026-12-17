# Zap

O plano deste projeto (épicos, sessões e tarefas) fica em `docs/`, no formato Jarvis docs. A visão geral abaixo é carregada em toda sessão.

@docs/CLAUDE.md

## Notas técnicas
- Stack: TypeScript strict, ESM, pnpm workspace (`packages/shared|bridge|mcp|extension`), Node 24, vitest, esbuild. Arquitetura e protocolo em `docs/arquitetura.md`.
- Comandos (na raiz): `pnpm install`; `pnpm -r build`, `pnpm -r typecheck`, `pnpm -r test`; `pnpm bridge` (roda a bridge já compilada: sempre rode `pnpm build` antes; o MCP também roda de `dist/`); `pnpm --filter @zap/extension deploy:win` (builda e copia a extensão para `%USERPROFILE%\zap-extension`; depois recarregue-a em chrome://extensions).
- Testes de alcance a partir do Windows: `scripts/win-check.ps1`.
- Seletores do WhatsApp Web só ficam no módulo de seletores (`packages/extension/src/selectors.ts`). O código da extensão nunca toca internos do WhatsApp Web (webpack, `window.Store`, wa-js e afins): só lê o DOM e simula ações de pessoa.
- O servidor MCP é registrado no `.mcp.json` do projeto pelo coordenador; nunca logar conteúdo de mensagens.
