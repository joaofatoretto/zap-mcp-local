---
status: done
priority: P3
estimate: S
depends_on: [session-5.1]
assignee: claude
done_at: 2026-12-23T23:27:20-03:00
---
# Sessão 5.3 — Buscar nas transcrições

## Objetivo
O search_messages também acha o que foi dito nas mensagens de voz que o Zap já transcreveu e guardou no banco local.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Busca.** Incluir a tabela transcripts na busca, dizendo no resultado que o texto é uma transcrição (pode ter erros), sempre dentro do delimitador de conteúdo não confiável.
- [x] **T2 — Testes.** Com dados inventados; uma mensagem sem transcrição continua igual.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-23 — Claude

**Feito**
- `search_messages`: o filtro `text` também acha o que foi dito nas mensagens de voz que o Zap já transcreveu (tabela `transcripts`), com as mesmas regras do texto (todas as palavras, sem acentos nem maiúsculas, `%` e `_` como letras) e combinado com os outros filtros.
- Toda mensagem achada que tem transcrição guardada, por qualquer filtro, traz `transcript {text, language, model}`, à parte de `text`, dentro do delimitador e cortado em 1000 caracteres (`textCut`). Fora do delimitador vai a nota de que é uma transcrição e pode ter erros (`TRANSCRIPT_NOTE`, a mesma do `download_audio`). Sem transcrição, a mensagem sai como antes, sem a chave e sem a nota.
- Descrição da tool, `docs/arquitetura.md` e README atualizados.

**Decisões**
- Sem versão nova do esquema: a transcrição é normalizada na hora da busca por uma função SQL (`zap_norm`), só nas mensagens que têm uma. Assim um MCP com o build antigo não perde o banco (`DB_VERSION_NEWER`). Se um dia houver muitas transcrições e a busca ficar lenta, a saída é uma coluna normalizada.
- Cada palavra pode estar no texto ou na transcrição da mesma mensagem.
- `message(id)`, usado pelo `propose_reaction`, não mudou.

**Evidência**
- 6 testes novos em `packages/mcp/test/search.test.ts`, com dados inventados. Sem a condição da transcrição na busca, 5 falham; o sexto é o da mensagem sem transcrição, que continua igual.
- `pnpm -r typecheck` e `pnpm -r test` com código 0: shared 230, bridge 179, extension 1772, mcp 650 + 17 pulados.
- Com o build novo do MCP e o banco real (só contagens, nada aberto no WhatsApp): 1 transcrição guardada; a busca por uma palavra dela achou 1 mensagem, a certa, com `transcript` e a nota fora do delimitador.

**Para o usuário**
- Reconectar o `/mcp` para as sessões abertas usarem a busca nova (o `dist` do MCP já foi gerado).
- Só aparecem áudios já transcritos com `download_audio` e `transcribe: true` e guardados no banco; a busca não transcreve nada.
- Nada foi commitado.
