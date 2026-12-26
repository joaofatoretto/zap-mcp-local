---
status: backlog
priority: P3
estimate: M
depends_on: [session-4.21]
---
# Sessão 4.23 — Arestas do envio e dos testes de 2026-12-26

## Objetivo
As arestas achadas nas revisões da 4.21, que já existiam ou não travam o envio automático, estão resolvidas ou registradas como limite.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Testes de espera estáveis com a máquina carregada.** Dois testes falharam uma vez cada sob carga e passam sozinhos: os dois tetos avisam mesmo que a pessoa não pare (packages/bridge/test/waits.test.ts, folga de 60 ms) e o máximo por hora vale para todos os pedidos deste agente (packages/mcp/test/follow.test.ts).
- [ ] **T2 — Envio clicado que encontra a aba ocupada.** Um envio com clique que começa enquanto o agente lê outra conversa falha com BUSY e para a fila, desde antes da 4.21. Decidir se ele espera e tenta de novo.
- [ ] **T3 — Computador que dorme com o relógio voltando.** O auto mode pode durar mais que o escolhido se o relógio voltar com o computador dormindo: falta um relógio que conte o sono.
- [ ] **T4 — README e números novos por dia.** Os READMEs dizem 3 números novos por dia do envio; o código usa 10 desde a 4.9 (NEW_NUMBER_DAILY_CAP).

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-26 — Claude (coordenador)

**Mais dois pontos, vistos ao ler o código da 4.21 e não testados (2026-12-26)**

- **Foco num envio com clique:** ele usa o mesmo código para abrir a conversa e digitar. Se o usuário volta a digitar no WhatsApp logo depois de clicar em Enviar, o texto dele pode cair na outra caixa, como no achado 2 da 4.21. Ver se a correção de lá serve aqui.
- **Resposta velha:** se o Claude lê a conversa de novo depois de propor, a trava de mensagem nova passa a valer pela leitura mais nova, e uma resposta escrita antes da mensagem que chegou ainda pode sair. O desenho no registro da 4.21 já cobre isso no envio automático; conferir.
