---
status: done
priority: P2
estimate: M
depends_on: [session-5.2]
order: 2
assignee: claude
done_at: 2026-12-23T18:25:05-03:00
---
# Sessão 5.1 — Transcrição local opcional

## Objetivo
Como opção, o próprio MCP transcreve a mensagem de voz baixada com o Whisper local (GPU quando houver, CPU com modelo menor senão), sem mandar áudio para a nuvem, e o agente escolhe entre receber o arquivo ou o texto.

## Contexto
<!-- Por que existe, como se encaixa, quais arquivos/docs ler primeiro (use @caminhos). -->

## Tarefas
- [x] **T1 — Whisper local.** faster-whisper em português, detectando GPU ou CPU, modelo configurável (ZAP_TRANSCRIBE e ZAP_WHISPER_MODEL), desligado se não estiver instalado.
- [x] **T2 — Transcrever pela tool.** download_audio com transcribe: true (ou uma transcribe_audio), texto no delimitador de conteúdo não confiável, cache por mensagem no banco local, arquivo apagado depois.
- [x] **T3 — Testes e teste ao vivo.** Áudio inventado de teste; tempo e qualidade medidos na máquina do usuário; nada de áudio nem texto em log.

## Detalhes
<!-- Por tarefa: critérios de aceite, casos de borda, caminhos de arquivos (bullets simples, não checkboxes). -->

## Fora do escopo
<!-- O que NÃO fazer nesta sessão. -->

## Pronto quando
<!-- As verificações que provam que a sessão terminou (testes verdes, saída de comando, screenshot). -->

## Registro da sessão
<!-- Adicionado pelo Claude ao fim da sessão: data, o que foi feito, decisões, próximos passos. -->

### 2026-12-22 — Claude

**Pendências do épico 5 para esta sessão (2026-12-22):** (1) no `read_messages`, as mensagens de voz mais recentes de uma conversa vieram sem duração (o `download_audio` devolveu a duração certa): ler a duração delas como nas outras; (2) conferir com um áudio novo, mandado por alguém de confiança, se o "Baixar" marca o áudio como ouvido para quem mandou (a T4 da 5.2), antes de transcrever em série.

### 2026-12-22 — Claude

#### Critérios de aceite e Pronto quando (antes de implementar)
Branch: worktree-session-5-1 (worktree .claude/worktrees/session-5-1, a partir de main cd72da9).

**T1 — Whisper local.** Um script Python do repositório (faster-whisper) roda num virtualenv próprio do Zap, fora do repositório e fora de ~/.config/zap, instalado por um comando documentado e repetível. Na transcrição o modelo é aberto só de arquivos locais (offline); o MCP nunca baixa nada. GPU quando ela existe e tem memória livre, CPU com modelo menor senão, inclusive quando a GPU falha no meio. ZAP_TRANSCRIBE liga e desliga e ZAP_WHISPER_MODEL escolhe o modelo; um valor inválido dá um erro claro. Sem nada instalado, o download_audio de hoje não muda.

**T2 — Pela tool.** O agente escolhe por chamada entre o arquivo (padrão, igual a hoje) e o texto. O texto sai só dentro do delimitador não confiável; notas, erros, stderr, log e auditoria trazem no máximo códigos e contagens. O áudio vai para o Python por caminho privado, sem shell; o texto volta por stdout, sem arquivo. Cache por mensagem no banco local, com as regras que ele já tem; banco desligado ou mensagem sem chave segura: transcreve sem cache. Com o texto entregue, o áudio é apagado; se a transcrição falha, o arquivo continua disponível, como hoje.

**Pendência (1).** Achar a causa da duração que falta nas mensagens de voz mais recentes e corrigir com teste que falha antes; se só a tela ao vivo decide, uma sonda só de leitura para o coordenador.

**T3 — Testes.** Testes automáticos com um transcritor falso, sem Whisper, GPU nem rede. À parte, uma medida real com fala sintética em português: tempo e taxa de erro de palavras, GPU e CPU, com a configuração exata. O teste ao vivo no WhatsApp é do coordenador; a T3 fica sem marcar até lá.

**Pronto quando:** pnpm -r build, pnpm -r typecheck e pnpm -r test verdes depois do rebase em main; medida real registrada; revisão independente sem pendências; diff sem dado pessoal; roteiro do teste ao vivo entregue.

### 2026-12-23 — Claude

#### Andamento (subcoordenador)
Três commits na branch: 4aa72d6 (duração), a9860ff (transcrição), 2b88306 (docs). Revisão independente em curso.

- **Duração que faltava:** a leitura guardava a primeira versão de cada linha, e as do fim da conversa são lidas assim que ela abre, antes de a barra do áudio ter a duração. O download_audio lê a mesma barra segundos depois, por isso acertava. Agora a duração é completada na releitura, com uma espera de até 1 s, sem rolar. A causa vem do código; o estado da barra nesse instante fica para conferir ao vivo.
- **Instalado na máquina:** só o virtualenv ~/.local/share/zap/whisper/venv (2,5 GB), por scripts/whisper-setup.sh. Os modelos já estavam no cache do Hugging Face; nada foi baixado para lá. Remover: apagar ~/.local/share/zap/whisper.
- **Versões:** o faster-whisper 1.2.1 não lê áudio com o PyAV 19 (um argumento do av.open saiu); fixado av<18.
- **Medidas** com fala sintética em português: large-v3-turbo na GPU, 0 erros em 365 palavras (sem contar a escrita dos números), ~4 s por mensagem até 48 s e 19 s para 10 min; small na CPU, 1,9% (3,3% com ruído), ~4 a 6 s e 64 s para 10 min. Fala sintética é mais fácil que a real.

### 2026-12-23 — Claude

#### Fim da sessão (subcoordenador)
Branch worktree-session-5-1, 5 commits sobre a main 437bae8 (rebase limpo, já com a 2.7): cef7331 (duração), c571638 (transcrição), 9a83c2c (docs), 3b32f7c e 118636f (ajustes da revisão). Sem push nem merge. T1 e T2 marcadas; a T3 fica aberta só pelo teste ao vivo no WhatsApp.

**Feito**
- download_audio com transcribe: true devolve transcript {text, language, model} dentro do delimitador, no lugar do arquivo, e apaga o áudio. Sem transcribe, nada muda.
- scripts/whisper-setup.sh instala o faster-whisper num virtualenv próprio, com versões e hashes fixos. ZAP_TRANSCRIBE (auto, cpu, cuda, off) e ZAP_WHISPER_MODEL configuram.
- Cache na tabela transcripts do banco local (esquema versão 3).
- read_messages: a duração das mensagens de voz mais recentes, pendência (1).

**Decisões**
- Um processo Python por mensagem, e não um serviço sempre no ar: custa uns 3 s de carga e solta a memória da GPU.
- Padrão: large-v3-turbo na GPU e small na CPU. O large-v3 não errou menos nas medidas, demora mais e usa o dobro da memória da GPU.
- O áudio vai pelo stdin e o texto volta pelo stdout; o stderr é descartado; o Python recusa qualquer conexão.
- Só vai para o banco a transcrição de uma mensagem que ele já tem nessa conversa e cujo arquivo tem a duração do balão (tolerância de 1,5 s). Com index (homônimas), nunca.
- Não instalada ou desligada: erro antes de abrir qualquer coisa. Se a transcrição falha, o arquivo volta em path.
- O idioma é detectado; abaixo de 80% de certeza vale o português.

**Desvio:** "o texto não sai da máquina" vale para a transcrição. O texto devolvido entra na conversa com o Claude, como o de qualquer mensagem lida; os docs dizem isso.

**Evidência**
- Depois do rebase, pnpm -r build, typecheck e test com código 0: shared 225, bridge 154, extension 1614, mcp 579 + 17 pulados.
- O teste novo da duração falha com o messages.ts antigo e passa com o novo.
- Whisper de verdade: funciona sem rede (unshare -rn); sem GPU ou sem as bibliotecas CUDA, cai para a CPU; encerrar o MCP encerra o Python. De ponta a ponta com o dist, uma bridge falsa e pastas temporárias: 4,3 s na primeira vez, 1 ms na segunda (do banco), áudio apagado, nada no stderr além do aviso do SQLite. Medidas completas em docs/arquitetura.md.
- Revisão independente (Opus) em duas rodadas: 7 achados e depois 3 menores. O importante, o áudio atrasado de outra mensagem ficar guardado como transcrição da pedida, foi corrigido com teste.

**Limites aceitos**
- Um arquivo atrasado de outra mensagem com quase a mesma duração ainda passaria.
- O search_messages não busca nas transcrições (ideia para depois).
- Fala sintética é mais fácil que a real: a qualidade em mensagens de voz reais ainda não foi medida.
- Com o banco na versão 3, um MCP com o build antigo que suba depois fica sem banco (DB_VERSION_NEWER) até ser atualizado.

**Para o usuário**
- Reconectar o /mcp depois da integração e pedir a transcrição de uma mensagem de voz conhecida, para julgar a qualidade.
- Continua com você a pendência (2): se "Baixar" marca o áudio como ouvido para quem mandou, antes de transcrever em série.

### 2026-12-23 — Claude

**Revisão do coordenador e teste ao vivo (2026-12-23): aceita e integrada, em review com as 3 tarefas feitas.**

- Li o código inteiro (transcribe.ts, transcribe.py, o download_audio, a versão 3 do banco, a duração no read_messages, o instalador): sem shell, o áudio entra pelo stdin e o texto sai pelo stdout, o Python recusa qualquer conexão, o MCP nunca baixa modelo, o texto só vai dentro do delimitador e a recusa por falta de instalação vem antes de abrir qualquer coisa.
- Reexecutei na worktree: `pnpm -r build`, `pnpm -r typecheck` e `pnpm -r test` com código 0 (shared 225, bridge 154, extension 1614, mcp 579 + 17 pulados). Depois do rebase na main bfc2c31 (só um commit de plano a mais), de novo tudo verde, menos o `messages-scroll` "orçamento: os puxões..." que estourou os 5 s com a máquina carregada (o teste instável já conhecido). Integrada na main (ff até 3e5be46), build, bridge reiniciada e `deploy:win` (fila do painel vazia antes).
- **Ao vivo, pelo MCP novo (só contagens; conversa lida):** o `read_messages` trouxe a duração das 2 mensagens de voz mais recentes (as que vieram sem ela em 2026-12-22). `download_audio` com `transcribe: true` na de 8 s, uma das duas que o usuário já tinha ouvido e pedido para baixar em 2026-12-22: texto em português (23 palavras, `large-v3-turbo` na GPU) em 8,5 s ao todo, dentro do delimitador, sem `path`; o áudio apagado da pasta privada e nenhum a mais na Downloads. O mesmo pedido de novo: `cached: true` em 1 ms, sem linha nova na auditoria. O texto não está no audit.log nem no stderr do MCP.
- O banco real foi para a versão 3. Uma sessão do Claude com o MCP de antes precisa reconectar o `/mcp` para ver o `transcribe`.

**Para o usuário**
- A qualidade em fala real não foi avaliada (eu não li o texto): conferir uma transcrição com o áudio.
- Continua em aberto a T4 da 5.2: se "Baixar" marca o áudio como ouvido para quem mandou. Conferir antes de transcrever em série áudios que você ainda não ouviu.
- O áudio não sai da máquina, mas o texto devolvido entra na conversa com o Claude, como qualquer mensagem lida.

### 2026-12-23 — Claude

**Qualidade em fala real (2026-12-23):** a transcrição do áudio de 8 s foi mostrada ao usuário, para ele comparar com o áudio. Falta a resposta dele.

### 2026-12-23 — Claude

**Qualidade confirmada pelo usuário (2026-12-23):** a transcrição do áudio real de 8 s está certa. Nada pendente nesta sessão.
