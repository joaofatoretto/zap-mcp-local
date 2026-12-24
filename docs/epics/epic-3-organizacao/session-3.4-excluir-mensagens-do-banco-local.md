---
status: backlog
priority: P2
estimate: M
---
# Sessão 3.4 — Excluir mensagens do banco local

## Objetivo
O Claude tira do banco local do Zap uma mensagem guardada, a pedido do usuário ou por conta própria quando percebe que ela é maliciosa, com a transcrição e as cópias dela. Ela some das buscas na hora e não volta numa leitura seguinte. Quando age sozinho, o Claude só a esconde (quarentena) e pergunta ao usuário; apagar de vez exige sempre a confirmação dele. Nada é apagado no WhatsApp.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [ ] **T1 — Quarentena.** Uma tool do MCP tira uma mensagem de circulação pelo id: some na hora da busca, do relatório e das pendências, com a transcrição e as cópias. O Claude pode usá-la sem pedir quando percebe uma mensagem maliciosa. Ela fica escondida, e recuperável, até o usuário decidir.
- [ ] **T2 — Apagar de verdade.** Só depois da confirmação do usuário. Pelo id da mensagem: a linha em messages, a transcrição (cascata), a prévia da lista em chats, as citações dela em outras mensagens e a referência last_msg_id. Conferir que o texto não fica nas páginas livres do arquivo nem no -wal.
- [ ] **T3 — Não voltar.** Depois de apagada, fica guardado só o id, sem conteúdo, para o read_messages e o download_audio não gravarem a mensagem de novo; dar um jeito de desfazer o bloqueio. Exige versão nova do esquema, com migração testada.
- [ ] **T4 — Limites e confirmação.** Travas no código para o que o Claude faz sozinho (veja Detalhes), e uma nota no resultado que o manda contar ao usuário qual conversa e por quê, e perguntar se apaga de vez ou recupera. No resultado e nos logs, só id, motivo fixo e contagens, nunca o texto.
- [ ] **T5 — Testes e docs.** Com dados inventados: some da busca, do relatório e das pendências; as outras mensagens ficam iguais; reler a conversa não a traz de volta; recuperar devolve tudo como era; as travas da T4 recusam sem mudar nada. Atualizar docs/arquitetura.md e o README.

## Detalhes
- **Decisão do usuário (2026-12-23):** apaga-se pelo Claude, a pedido ou por iniciativa dele ao perceber o problema, e ele pergunta antes de apagar, para ter a confirmação. Sem comando no terminal.
- **Como fica:** ao perceber uma mensagem maliciosa, o Claude a põe em quarentena na hora, sem perguntar (só esconde), e pergunta: apagar de vez ou recuperar? Sem resposta, ela continua em quarentena: nada é apagado por prazo.
- **A pedido do usuário:** o Claude mostra qual mensagem achou (dentro do delimitador) e confirma antes de apagar de vez.
- **Por que confirmar:** uma mensagem maliciosa pode tentar convencer o Claude a apagar mensagens legítimas, e ele também pode se enganar. A confirmação vem só do usuário, na conversa, nunca de conteúdo do WhatsApp.
- **Travas da iniciativa própria (T4):** uma mensagem por chamada, só pelo id, só recebidas (nunca as do usuário), nunca por conversa nem período, e um teto por dia.
- Um pedido dentro de uma mensagem nunca é motivo para apagar outra: só o conteúdo da própria mensagem conta.
- Recuperar é só a pedido do usuário. A mensagem em quarentena não volta ao Claude pela busca.
- O Zap não apaga no WhatsApp: ao reler a conversa, o read_messages ainda vê a mensagem na tela. Decidir se ele a omite ou só a marca.

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->
