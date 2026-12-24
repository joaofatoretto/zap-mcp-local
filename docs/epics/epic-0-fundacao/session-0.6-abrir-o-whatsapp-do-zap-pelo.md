---
status: done
priority: P1
estimate: S
assignee: claude
done_at: 2026-12-23T18:25:07-03:00
---
# Sessão 0.6 — Abrir o WhatsApp do Zap pelo MCP

## Objetivo
Quando o WhatsApp Web do Zap não responde, o próprio Claude o abre pelo MCP (uma tool que abre o Chrome do Zap, o mesmo do pnpm chrome), sem pedir ao usuário; as instruções do servidor e as dicas dos erros dizem isso com clareza.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Tool open_whatsapp.** Tool do MCP que confere a ponte e, se o WhatsApp não responde, abre o Chrome do Zap pelo mesmo caminho do pnpm chrome (scripts/zap-chrome), nunca uma aba do Chrome normal; não abre se já responde; espera a extensão conectar e o ping passar, com prazo.
- [x] **T2 — Instruções e dicas.** As instruções do servidor dizem que o Claude abre o WhatsApp do Zap ele mesmo, sempre, sem pedir ao usuário; os erros NO_WHATSAPP_TAB e EXTENSION_NOT_CONNECTED (e afins) mandam chamar open_whatsapp; README e CLAUDE.md atualizados.
- [x] **T3 — Segurança.** Sem parâmetros vindos do Claude que mudem o que é aberto (só o perfil do Zap e o WhatsApp Web); nunca depurador (Playwright, CDP); a janela não é minimizada; nada de conteúdo do WhatsApp em logs.
- [x] **T4 — Testes.** Testes com o processo do Chrome simulado (já aberto, abre e conecta, não conecta no prazo, script falha); teste ao vivo: com o WhatsApp no ar a tool não abre outra janela.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

#### Critérios de aceite e Pronto quando (antes de implementar)

Trabalho no worktree `.claude/worktrees/session-0-6` (branch `worktree-session-0-6`, a partir da main b070917).

**T1 — Tool `open_whatsapp`** (sem parâmetros):
- Confere primeiro a ponte com `ping` (não conta no limite de ritmo). `ping` ok → não abre nada e diz que o WhatsApp já responde (`alreadyOpen`).
- Abre só quando é seguro: `NO_WHATSAPP_TAB` (extensão conectada, sem aba do WhatsApp) ou `EXTENSION_NOT_CONNECTED` com o Chrome do Zap fechado (conferido no Windows pelo processo do chrome.exe com o perfil do Zap). Com o Chrome do Zap aberto e a extensão desconectada, não abre: espera a extensão reconectar (prazo) e, se não conectar, diz para conferir o token/extensão.
- Não abre quando não dá para saber o estado: bridge fora do ar ou sem token (diz para subir a bridge), `UNAUTHORIZED`, aba que existe mas não responde (`CONTENT_SCRIPT_UNAVAILABLE`, `TIMEOUT`), falha ao conferir o processo.
- Abre pelo mesmo caminho do `pnpm chrome`: o `scripts/zap-chrome.ps1` (perfil `%LOCALAPPDATA%\Zap\Chrome`, as mesmas opções, só https://web.whatsapp.com, janela nova não minimizada), sem argumentos vindos do Claude.
- Depois de abrir, espera com prazo a extensão conectar (`/health`) e o `ping` passar com `whatsappReady`; devolve o resultado (aberto e pronto; aberto mas o WhatsApp não carregou, talvez peça o QR code; não conectou no prazo; o script falhou).
- Uma chamada por vez (uma segunda junta-se à primeira) e sem reabrir em seguida: se abriu há pouco e ainda não responde, não abre outra janela.

**T2 — Instruções e dicas:** as instruções do servidor dizem que o Claude abre o WhatsApp do Zap ele mesmo com `open_whatsapp`, sempre, sem pedir ao usuário, quando `ping` ou outra tool disser que não está aberto, e nunca de outro jeito; as dicas de `NO_WHATSAPP_TAB` e `EXTENSION_NOT_CONNECTED` (e afins) mandam chamar `open_whatsapp`; README (en e pt-BR), `docs/arquitetura.md` e as notas técnicas do CLAUDE.md atualizados.

**T3 — Segurança:** nenhum parâmetro do Claude muda o que é aberto; nunca depurador (Playwright, CDP, Claude in Chrome); a janela não é minimizada; nada de conteúdo do WhatsApp em logs nem no resultado; nenhum caminho com o usuário do Windows no código.

**T4 — Testes:** com o lançador e o processo do Chrome simulados: já aberto (não lança), abre e conecta, não conecta no prazo, script falha, Chrome aberto com extensão desconectada (não lança), bridge fora do ar (não lança), chamadas simultâneas (lança uma vez). Teste ao vivo único: com o WhatsApp no ar, o handler compilado contra a bridge real diz que já está aberto e não abre janela.

**Pronto quando:** `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` verdes no worktree depois do rebase na main; os testes acima passam; o teste ao vivo dá `alreadyOpen` sem lançar; revisão independente de segurança sem achados abertos; diff conferido sem dados do WhatsApp.

### 2026-12-22 — Claude

#### Fim da sessão (subcoordenador)

**Feito** (branch `worktree-session-0-6`, worktree `.claude/worktrees/session-0-6`; 3 commits, rebase limpo sobre a main `bfb3b61`, com a 4.7 já integrada: `dff9776`, `d1c72ae`, `4b43089`):
- **T1:** tool `open_whatsapp` do MCP, sem parâmetros (`packages/mcp/src/whatsapp.ts`, `launchclaim.ts`; handler e notas em `tools.ts`; registro em `server.ts`). Primeiro um `ping` (não conta no limite de ritmo): pronto → `alreadyOpen`, nada aberto; carregando → espera sem abrir; `NO_WHATSAPP_TAB` → abre; `EXTENSION_NOT_CONNECTED`/`EXTENSION_DISCONNECTED` → `scripts/zap-chrome.ps1 -Running` (novo: `running`, `not-running` ou `unknown`, sem abrir nada): fechado → abre; aberto → espera a extensão reconectar (até 40 s) e não abre; não dá para saber → `cannotCheck`. Bridge fora do ar, token, `UNAUTHORIZED`, `CONTENT_SCRIPT_UNAVAILABLE`, `TIMEOUT` → `error`, nada aberto (a tool nunca sobe a bridge). Abre pelo mesmo `zap-chrome.ps1` do `pnpm chrome` (execFile, nunca shell; argumentos fixos) e espera a extensão e o `ping` pronto (90 s; prazo total 110 s): `opened`, `openedNotReady` (QR code?), `openedNoAnswer`, `launchFailed`.
- **T2:** regra 6 das instruções do servidor (abrir sozinho, sempre, sem perguntar; nunca de outro jeito; repetir o que falhou, conferindo a caixa se um rascunho caiu no meio); dicas de `NO_WHATSAPP_TAB`, `EXTENSION_NOT_CONNECTED` (com o token como plano B) e `EXTENSION_DISCONNECTED` mandam chamar `open_whatsapp`. README (en e pt-BR), `docs/arquitetura.md` (seção “Abrir o WhatsApp do Zap (sessão 0.6)”) e a nota do Chrome do Zap no CLAUDE.md.
- **T3:** nenhum parâmetro muda o que é aberto (só o perfil do Zap e https://web.whatsapp.com, opções do ps1, janela normal); sem depurador; saída do PowerShell nunca volta ao Claude; nada do WhatsApp em resultados ou logs. Nunca duas aberturas: uma chamada por vez no processo e, entre processos (cada sessão tem seu MCP; o `pnpm chrome` também), a reserva atômica `open-whatsapp.lock` na pasta de configuração (3 min; sai quando a abertura responde pronta); com a reserva na mão, um segundo ping antes de abrir; `-Running` falha fechado (`unknown`); sem 20 s sobrando no prazo, não abre.
- **T4:** 45 testes novos em `packages/mcp/test/open-whatsapp.test.ts` (bridge real na porta 0, extensão simulada, launcher e processo simulados; programas falsos no PATH para os erros e os argumentos; 8 processos Node disputando a reserva; dois módulos dividindo a pasta).

**Revisão independente** (segurança do que a tool abre e quando), duas rodadas: 7 achados na primeira (duas aberturas entre processos; `-Running` pulando linhas de comando ilegíveis; prazos somando além de 2 min; aba descartada; ressalva na regra 6; mensagem com /mnt/c ausente; lacunas de teste), todos fechados exceto a aba descartada (limite conhecido, documentado); na segunda, 3 menores (reserva segurando uma reabertura legítima por 3 min; abrir sem tempo para esperar; instante entre rename e link), os dois primeiros corrigidos e o terceiro aceito e comentado no código e na arquitetura.

**Evidência** (depois do rebase): `pnpm -r build` e `pnpm -r typecheck` limpos; `pnpm -r test`: shared 203, bridge 152, extension 1376, mcp 498 passaram (16 pulados, já pulados antes). Leitura no Windows (só consulta): 47 chrome.exe na sessão, 0 com linha de comando ilegível; `-Running` deu `running`. **Teste ao vivo** (único): o handler compilado contra a bridge real na 47821, com o launcher trocado por um que falha: `alreadyOpen`, `opened: false`, 37 ms, 0 aberturas, 0 conferências de processo, 0 reservas. Diff conferido: sem nomes, telefones, token nem caminhos com o usuário do Windows.

**Pendente / seguimentos:**
- A abertura de verdade (Chrome fechado → `opened`) não foi testada ao vivo; só simulada.
- Aba do WhatsApp descartada pelo Chrome conta como `NO_WHATSAPP_TAB` (a extensão filtra `discarded`): a tool abriria outra. Seguimento: um código próprio na extensão (ou recarregar a aba descartada).
- `pnpm chrome` com a bridge fora do ar ou a extensão desconectada continua abrindo sem o `-Running` (só a reserva); poderia usar a mesma conferência.
- O `scripts/zap-chrome.mjs` importa `packages/mcp/src/launchclaim.ts` direto (Node 24 roda TypeScript): esse arquivo precisa continuar só com `node:*` e sintaxe apagável.

**Para o usuário:**
- Depois de juntar à main, rode `pnpm build` (o MCP roda de `dist/`) e reconecte o MCP do Zap (`/mcp`) para a tool aparecer.
- A nota de memória do Claude sobre abrir o WhatsApp com `pnpm chrome` pode ser atualizada para `open_whatsapp`.
- Quando der, um teste da abertura de verdade: feche o Chrome do Zap e peça ao Claude algo do WhatsApp; ele deve abrir sozinho, sem perguntar.

### 2026-12-22 — Claude

**Revisão do coordenador: aceita, fica em review (a abertura real, com o Chrome do Zap fechado, ainda não foi testada ao vivo).**

- Li o diff dos 3 commits (dff9776, d1c72ae, 4b43089): `open_whatsapp` sem parâmetros; ping antes; só abre com `NO_WHATSAPP_TAB` ou com a extensão desconectada e o Chrome do Zap fechado (`-Running` do `zap-chrome.ps1`, que falha fechado com `unknown`); roda o mesmo `zap-chrome.ps1` por `execFile` com argumentos fixos, sem shell e sem devolver a saída do PowerShell; reserva `open-whatsapp.lock` entre processos (3 min, solta quando o WhatsApp responde), também respeitada pelo `pnpm chrome`; regra 6 das instruções do servidor e as dicas de `NO_WHATSAPP_TAB`, `EXTENSION_NOT_CONNECTED` e `EXTENSION_DISCONNECTED` mandam o Claude chamar `open_whatsapp` sem perguntar ao usuário.
- Reexecutei na worktree (sobre a main bfb3b61): `pnpm -r build` e `pnpm -r typecheck` sem erros; `pnpm -r test` verde: shared 203, bridge 152, extension 1376, mcp 498 + 16 pulados.
- Privacidade: no diff, só `127.0.0.1` e um caminho de exemplo inventado; comparado com o banco local, só palavras comuns.
- Integrada na main por `git merge --ff-only worktree-session-0-6`.
- Aberto: aba descartada pelo Chrome conta como sem aba (follow-up na extensão); `pnpm chrome` ainda abre sem o `-Running` com a bridge fora do ar; `scripts/zap-chrome.mjs` importa `packages/mcp/src/launchclaim.ts` direto (precisa continuar só com `node:*`).
