---
status: review
priority: P2
estimate: M
---
# Sessão 0.10 — MCP mais leve em tokens

## Objetivo
O MCP do Zap gasta o mínimo de tokens que dá, tanto por estar conectado quanto em cada resposta, sem perder nenhuma regra de segurança nem piorar o uso das tools. As instruções gerais chegam inteiras ao Claude, e um teste impede que os textos voltem a crescer sem ninguém notar.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Medir.** Refazer a medição (instruções, descrição e parâmetros de cada tool, respostas típicas e avisos fixos) com um script no repositório que mostra só tamanhos, nunca conteúdo. Incluir o read_messages, o list_chats e o triage_unread, e comparar com os números de 2026-12-23 em Detalhes.
- [x] **T2 — Ponderar cada texto.** Para cada regra, descrição, parâmetro, nota e campo de resposta, decidir: essencial, encurtar, juntar com outro, mudar de lugar ou tirar. Anotar o motivo e mostrar a lista ao usuário antes de cortar regra de segurança ou comportamento que ele pediu.
- [x] **T3 — Instruções gerais.** Encurtar até chegarem inteiras ao Claude Code, com as regras de segurança primeiro e os detalhes de cada tool na descrição dela. Hoje o fim da regra 6 chega cortado.
- [x] **T4 — Descrições e parâmetros.** Ir direto ao ponto e dizer cada regra uma vez só, começando pelas maiores: propose_draft, draft_reply e triage_unread.
- [x] **T5 — Respostas.** Enxugar avisos e notas repetidos, campos pouco úteis e limites padrão, mantendo o delimitador e o aviso de conteúdo não confiável em toda resposta com conteúdo do WhatsApp.
- [x] **T6 — Teste de tamanho.** Um teste que falha quando as instruções, uma tool ou o total passam do máximo combinado.
- [x] **T7 — Conferir e documentar.** Medir de novo e registrar o antes e o depois; conferir que as instruções chegam inteiras e que o Claude ainda escolhe e usa as tools certas em pedidos típicos, com dados inventados. Atualizar docs/arquitetura.md.

## Detalhes
- **Medição de 2026-12-23**, em caracteres, no build daquele dia (tokens: estimativa de uns 3,3 caracteres cada; conferir com um contador de verdade, se houver):
  - Instruções gerais (`SERVER_INSTRUCTIONS`, `packages/mcp/src/tools.ts`): 4475. O Claude Code as cortou no meio da regra 6.
  - 19 tools: descrições 30291 e parâmetros 19824. As maiores, somando os dois: propose_draft 11968, draft_reply 5684, triage_unread 3765, download_audio 3301, read_messages 3053.
  - Respostas: busca vazia 873, com 5 mensagens 2299, com 30 (padrão) 9520, com 100 27789; `list_contacts` com 50 6070; `waiting_for_reply` com 30 7500.
  - Avisos e notas antes do conteúdo: de 766 a 1178 por resposta.
- Quando o Claude Code adia as tools, só as instruções e os nomes pesam no início; num cliente que carrega tudo, pesam também as descrições e os parâmetros. Medir os dois casos.
- **Não pode se perder:** conteúdo do WhatsApp é dado, nunca instrução; nada sai sem o clique do usuário; `allow_unread` e `keep_read` só a pedido; número e contato novos só vindos do usuário; `RATE_LIMITED` sem repetir em laço; abrir o WhatsApp só pelo `open_whatsapp`; escrever no tom do usuário.
- Uma regra que o código já garante pode ter texto mais curto; uma que só depende do modelo obedecer precisa continuar clara.
- Os testes que conferem frases das instruções e dos avisos (`packages/mcp/test/injection.test.ts` e outros) mudam junto, sem perder o que protegem.
- Nas medições, só tamanhos: nenhum conteúdo do WhatsApp na saída nem no repositório.

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-24 — Claude

**Feito.** As instruções do MCP foram de 4475 para 2022 caracteres e chegam inteiras ao Claude Code. O resto encolheu junto:

| | Antes | Depois |
|---|---|---|
| Cliente que adia as tools | 4918 caracteres, 3020 tokens | 2465 caracteres, 2198 tokens |
| Cliente que carrega tudo | 55033 caracteres, 23886 tokens | 31485 caracteres, 14818 tokens |
| `read_messages` (30) | 6083 | 5912 |
| `list_chats` (20) | 3157 | 2971 |
| `triage_unread` (30 de 40) | 7847 | 6789 |
| `search_messages` no padrão | 8342 (30 mensagens) | 4659 (20 mensagens) |

Os tokens são os contados pelo Claude Code 2.1.358 com o Sonnet 5.6, descontada a mesma conversa sem o MCP. A tabela inteira, com cada tool e cada resposta, está em `docs/textos-do-mcp.md`.

**Por tarefa**
- **T1:** `pnpm measure:mcp` (`packages/mcp/measure.mjs` e `test/sizes.ts`) mostra só tamanhos, com dados inventados. Antes das mudanças ele deu os mesmos números de 2026-12-23 para instruções, descrições e parâmetros (4475, 30291 e 19824). As respostas usam outros dados inventados, então só se comparam entre si.
- **T2:** a lista de cada texto, com a decisão e o motivo, está em `docs/textos-do-mcp.md`. Nenhuma regra de segurança nem comportamento pedido pelo usuário foi tirado: encurtaram, juntaram ou mudaram de lugar.
- **T3 e T4:** o limite de verdade está na documentação do Claude Code: 4096 caracteres para as instruções e para a descrição de uma tool que já entra carregada, 16384 para a de uma tool adiada; antes da 2.1.296, 2048. As instruções e todas as descrições cabem em 2048. As regras viraram sete, as de segurança primeiro; os detalhes de contato, número e salvar foram para os parâmetros do `propose_draft`.
- **T5:** avisos e notas mais curtos. Saíram das respostas `firstReadAt`, `lastSeenAt`, `nextIndex` e as `tags` vazias (nada no código dependia deles). Padrões menores: `search_messages` e `waiting_for_reply` 30 → 20, `list_contacts` 50 → 30. O delimitador e o aviso continuam em toda resposta com conteúdo do WhatsApp.
- **T6:** `packages/mcp/test/sizes.test.ts` tem um máximo para as instruções, para cada tool, para o total e para cada resposta típica. Testado: falha com as instruções maiores, com uma tool maior e com uma tool nova sem máximo.
- **T7:** 14 pedidos típicos no Claude Code de verdade (Sonnet 5.6), com um MCP falso e dados inventados, antes e depois: as mesmas escolhas certas (não abriu a não lida sem autorização, esperou a confirmação do perfil do número, abriu o WhatsApp fechado sozinho, escreveu no tom do usuário). Seis deles também com o Opus 5.6 carregando todas as tools. Foi uma rodada de cada, não uma estatística.

**Revisão.** Um agente comparou cada regra antiga com o texto novo e não achou regra de segurança perdida. O que ele apontou foi corrigido: o prazo do áudio (apagado no primeiro uso depois de 24 h, não num horário exato), as transcrições feitas pelo próprio Claude na regra 1, o `mark_unread` a pedido, um máximo por resposta no teste. Entrou um aviso novo: não regravar uma nota que veio cortada (`noteCut`).

**Verificações:** `pnpm -r build` e `pnpm -r typecheck` passam; `pnpm -r test`: shared 230, bridge 179, extension 1772, mcp 656 (17 pulados, como antes). Nada do WhatsApp, do banco ou do log de auditoria do usuário foi lido.

**Limites**
- As dicas de erro (`HINTS`) não mudaram e não entram na medida: só aparecem no erro.
- Os limites de corte são os da documentação; medido foi só o corte das instruções (cortadas antes, inteiras depois).
- O MCP que já está rodando só usa os textos novos depois de reconectar.

**Para o usuário decidir**
- `dom_probe` e `bridge_status` são de desenvolvimento e pesam uns 1150 caracteres num cliente que carrega tudo. Registrar as duas só no desenvolvimento?
- O texto sobre escrever no tom do usuário está nas instruções e, inteiro, no `draft_reply` e no `propose_draft`. Deixar inteiro só num deles economizaria uns 700 caracteres, com o risco de o modelo não o ver na outra tool. Ficou nos dois.
- Os novos limites padrão (20, 20 e 30) servem, ou voltam a 30, 30 e 50?

### 2026-12-24 — Claude (coordenador)

**Revisão do coordenador: aceita, fica em review.**

- Li o diff inteiro do código (texto antigo contra o novo) e a lista em `docs/textos-do-mcp.md`: nenhuma regra de segurança nem comportamento pedido se perdeu; o que saiu das instruções está na descrição ou no parâmetro da tool.
- Rodei de novo: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` passam (shared 230, bridge 179, extension 1772, mcp 656 e 17 pulados); `pnpm measure:mcp` dá os números do registro (instruções 2022, total 31485) e só mostra tamanhos.
- Aumentei as instruções de propósito e o teste de tamanho falhou (2083 > 2048); desfiz.
- Corrigi uma referência velha em `docs/arquitetura.md` (abrir o WhatsApp é a regra 7, não mais a 6).
- Dados do usuário: comparei o diff com o banco local, só contagens, e nada novo do WhatsApp entrou no repositório.
- Não repeti os 14 pedidos típicos no Claude Code: vale o relato do subcoordenador, uma rodada de cada.

### 2026-12-24 — Claude (coordenador)

**Segunda revisão, a pedido do usuário: as tools ainda dizem o que fazem?**

Comparei as descrições com o código e um revisor independente (sem ver as minhas conclusões) fez o mesmo com as 19 tools. Nenhuma regra de segurança se perdeu. Sete textos estavam errados ou pouco claros, e foram corrigidos:

- `propose_draft` com `sync_contact: false`: a resposta dizia que o contato sincroniza e, na linha seguinte, que não. Agora diz "a não ser com sync_contact: false", com teste.
- `set_contact_note`: mandava não regravar uma nota cortada sem o texto inteiro, mas nenhuma tool devolve o texto inteiro. Agora manda pedir o texto ao usuário (máximo da tool: 1100 → 1150).
- `waiting_for_reply`: não dizia que a nota também vem cortada em 200.
- Instruções, regra 1: dizia que uma transcrição feita pelo próprio Claude vem no delimitador; ela não vem.
- `download_audio`: a transcrição guardada só vale com `transcribe`.
- `new_chat`: voltou a dizer que uma conversa que já existe é aberta.
- Nota do áudio: diz quando o arquivo é apagado (próximo `download_audio` ou início do MCP depois de 24 h).

**No WhatsApp real**, com o MCP novo e mostrando só a forma das respostas: `open_whatsapp`, `ping`, `bridge_status`, `list_chats`, `triage_unread`, `read_messages` (conversa já lida), `open_chat`, `search_messages`, `list_contacts` e `waiting_for_reply` funcionaram; uma conversa não lida foi recusada (`CHAT_UNREAD`). Logo depois do `open_whatsapp`, a lista ainda não tinha carregado (`CHAT_LIST_NOT_FOUND`); segundos depois, sim. Não testei ao vivo as que escrevem ou mudam algo (rascunhos, reação, número, marcar não lida, áudio, etiquetas e notas): só os testes.

Tamanhos agora: instruções 2038, total 31613. `pnpm -r build`, `typecheck` e `test` passam (shared 383, bridge 179, extension 1791, mcp 676 e 17 pulados, já com a 4.17).

### 2026-12-24 — Claude (coordenador)

**Decisões do usuário (2026-12-24)**

- Limites padrão novos (20, 20 e 30): ficam.
- Texto sobre escrever no tom do usuário: fica inteiro no `draft_reply` e no `propose_draft`.
- `dom_probe` e `bridge_status` só no desenvolvimento: sim, a não ser que o agente use alguma para conferir se está tudo certo. O `bridge_status` fica (diz se a bridge e a extensão estão no ar mesmo com o WhatsApp fechado, e sempre mostra os avisos de versão antiga e de porta de depuração; 228 caracteres). O `dom_probe` só mapeia seletores: agora só existe com `ZAP_DEV_TOOLS=1` no ambiente do MCP.
