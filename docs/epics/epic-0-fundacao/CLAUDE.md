---
order: 0
---
# Épico 0 — Fundação

## Objetivo
A extensão do Chrome no Windows conversa com o Claude Code no WSL por uma ponte local segura, e existe uma camada única de seletores do WhatsApp Web, testada, sobre a qual os próximos épicos constroem.

## Escopo
Cobre a estrutura do repositório (pnpm workspace com extension, bridge, mcp e shared), a ponte WebSocket Windows→WSL com token e checagem de origem, uma tool `ping` de ponta a ponta, e o mapa de seletores do WhatsApp Web com fixtures. Não cobre ler conversas de verdade, rascunhos nem envio.

## Sessões

1. [Sessão 0.1 — Esqueleto e ponte](./session-0.1-esqueleto-e-ponte.md)
2. [Sessão 0.2 — Mapa do DOM do WhatsApp Web](./session-0.2-mapa-do-dom-do-whatsapp-web.md)
3. [Sessão 0.3 — Pendências do mapa do DOM](./session-0.3-pendencias-do-mapa-do-dom.md)
4. [Sessão 0.4 — Chrome separado para o Zap](./session-0.4-chrome-separado-para-o-zap.md)
5. [Sessão 0.5 — Eventos mais parecidos com os de uma pessoa](./session-0.5-eventos-mais-parecidos-com-os-de.md)
6. [Sessão 0.6 — Abrir o WhatsApp do Zap pelo MCP](./session-0.6-abrir-o-whatsapp-do-zap-pelo.md)
7. [Sessão 0.7 — Bridge sempre no ar e ambiente de desenvolvimento](./session-0.7-bridge-sempre-no-ar-e-ambiente.md)
8. [Sessão 0.8 — Testes estáveis com a máquina carregada](./session-0.8-testes-estaveis-com-a-maquina-carregada.md)
9. [Sessão 0.9 — Arestas da bridge automática](./session-0.9-arestas-da-bridge-automatica.md)
10. [Sessão 0.10 — MCP mais leve em tokens](./session-0.10-mcp-mais-leve-em-tokens.md)

## Pronto quando
- A tool `ping` do MCP faz a volta completa Claude Code → bridge → extensão no Chrome → bridge → Claude Code.
- `pnpm -r test` e `pnpm -r typecheck` passam.
- Os seletores do WhatsApp Web vivem num só módulo, com testes contra fixtures sem dados pessoais.
