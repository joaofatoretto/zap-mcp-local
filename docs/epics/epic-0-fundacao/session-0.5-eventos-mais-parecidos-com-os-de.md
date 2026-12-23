---
status: done
priority: P2
estimate: M
assignee: claude
done_at: 2026-12-20T00:51:10-03:00
---
# Sessão 0.5 — Eventos mais parecidos com os de uma pessoa

## Objetivo
Os cliques, passagens do mouse e cliques com o botão direito da extensão saem com a sequência e os campos que o Chrome produz num clique de verdade (click e contextmenu como PointerEvent, view, coordenadas de tela coerentes com a janela, buttons e pressure consistentes, um caminho curto de movimento até o ponto), e a digitação deixa de cercar o execCommand('insertText') com keydown/keyup sintéticos, de modo que o texto entra só por eventos que o próprio Chrome gera; o que continua sintético (Enter do envio, Escape, beforeinput de quebra de linha e de apagar) fica documentado com o motivo. Opção recomendada pela pesquisa de isTrusted de 2026-12-19.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Clique e ponteiro completos.** Um módulo único de eventos de ponteiro usado por humanClick, humanHover, humanUnhover e humanRightClick, com os campos e a ordem de um clique real do Chrome.
- [x] **T2 — Digitação sem teclas sintéticas.** Tirar os keydown/keyup de enfeite em volta do execCommand insertText no rascunho (draft.ts) e na pesquisa de contato (contact.ts), mantendo o ritmo humano.
- [x] **T3 — Testes.** Testes da sequência e dos campos dos eventos e da digitação sem teclas; pnpm -r test e pnpm -r typecheck verdes.
- [x] **T4 — Teste ao vivo.** No WhatsApp real (Chrome do Zap): list_chats, open_chat e um draft_reply na conversa consigo mesmo, apagado em seguida; contagens no registro.
- [x] **T5 — Documentação.** docs/arquitetura.md diz quais eventos são do Chrome e quais seguem sintéticos, e por quê; o relatório da pesquisa vai para docs/ sem dados pessoais.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-19 — Claude

Feito no branch `worktree-session-0-5` (worktree `.claude/worktrees/session-0-5`, a partir do main; falta juntar ao main). Pedido do usuário depois da pesquisa sobre `isTrusted`: seguir a recomendação 1.

- **T1:** `packages/extension/src/pointer.ts` (`MousePointer`, `approach`, `pickPoint`, `screenPoint`) é o único lugar que cria eventos de ponteiro e de mouse. `humanClick` (openchat.ts), `humanHover`, `humanUnhover` e `humanRightClick` (chatmenu.ts) usam o módulo. Campos: `view`, `screenX/Y` a partir da janela, `button` -1 na passagem e no movimento, `buttons` e `pressure` coerentes, `click`/`auxclick`/`contextmenu` como `PointerEvent`, `sourceCapabilities` de mouse, e 2–4 passos de movimento de um quadro até o ponto.
- **T2:** saíram os keydown/keyup sintéticos em volta do `execCommand('insertText')` no rascunho (`draft.ts`) e na pesquisa de contato (`contact.ts`), junto com `dispatchCharKey` e `isPrintableKey`.
- **T3:** novo `test/pointer.test.ts` e testes de rascunho, contato, citação, menu e abertura ajustados. `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes: extension 789, mcp 394 (16 pulados), bridge 118, shared 121.
- **T4:** ao vivo no Chrome do Zap, com o build da sessão: `open_self_chat` abriu (2 cliques); `type_draft` digitou 54 caracteres em 2 linhas com 53 inserções e `verified: true`; `clear_draft` apagou; `menu_probe` numa linha lida abriu o menu pelo botão revelado com o ponteiro e fechou (`closed: true`, cabeçalho igual); `open_chat` numa conversa lida abriu (`opened: true`). Depois a pasta da extensão voltou ao build do main (mesmo hash de antes).
- **T5:** seção "Eventos (sessão 0.5)" em `docs/arquitetura.md` e o relatório em `docs/pesquisa-istrusted.md` (sem dados pessoais).

Decisões e notas:
- O jsdom recusa a janela como `view` do evento; `MousePointer` cria o evento sem `view` só quando o construtor recusa. No Chrome a `view` é aceita.
- A ordem `auxclick` antes de `contextmenu` no clique direito segue o Windows (o contextmenu vem do WM_CONTEXTMENU, depois do botão solto); não foi medida num Chrome real.
- Não testado ao vivo: a pesquisa de contato do `propose_draft` com `new_chat` (precisa do aceite no painel; fica para a sessão 4.5) e o envio com Enter (não mudou).

Para o usuário:
- Juntar `worktree-session-0-5` ao main.
- Opcional: medir a ordem real dos eventos num Chrome com uma página de teste local, fora do perfil do Zap.
