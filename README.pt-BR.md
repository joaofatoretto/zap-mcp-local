<p align="center">🌐 <a href="README.md">English</a> · <b>Português</b></p>

<div align="center">

<img src="docs/assets/banner.svg" alt="zap-mcp-local: seu WhatsApp Web, operado pelo Claude Code" width="100%">

<br>

[![CI](https://img.shields.io/github/actions/workflow/status/joaofatoretto/zap-mcp-local/ci.yml?branch=main&style=for-the-badge&label=CI&logo=githubactions&logoColor=white)](https://github.com/joaofatoretto/zap-mcp-local/actions/workflows/ci.yml)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-25d366?style=for-the-badge)](LICENSE)
[![Status](https://img.shields.io/badge/status-funda%C3%A7%C3%A3o_conclu%C3%ADda-7cf0b0?style=for-the-badge)](#roadmap)
[![Stars](https://img.shields.io/github/stars/joaofatoretto/zap-mcp-local?style=for-the-badge&color=f5c518&logo=github)](https://github.com/joaofatoretto/zap-mcp-local/stargazers)

[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-24-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-workspace-F69220?style=flat-square&logo=pnpm&logoColor=white)](https://pnpm.io/)
[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![MCP](https://img.shields.io/badge/MCP-stdio-111111?style=flat-square&logo=anthropic&logoColor=white)](https://modelcontextprotocol.io/)
[![Claude Code](https://img.shields.io/badge/Claude_Code-pronto-D97757?style=flat-square&logo=claude&logoColor=white)](https://claude.com/claude-code)
[![Vitest](https://img.shields.io/badge/testes-226_passando-6E9F18?style=flat-square&logo=vitest&logoColor=white)](#desenvolvimento)
[![WSL2](https://img.shields.io/badge/WSL2-Windows-0078D4?style=flat-square&logo=linux&logoColor=white)](https://learn.microsoft.com/windows/wsl/)

**Um assistente pessoal de WhatsApp que lê a tela e digita como você, ligado ao Claude Code por um servidor MCP local.**
<br>
Sem API não oficial, sem mexer nos internos do WhatsApp Web, e **nada é enviado sem você**: você aperta Enter, aprova o envio no painel lateral ou, só nas conversas que escolher lá, deixa as mensagens saírem sem clique.

[Como funciona](#como-funciona) ·
[Princípios](#principios) ·
[Começando](#comecando) ·
[Privacidade](#privacidade) ·
[Roadmap](#roadmap) ·
[Docs](#documentacao)

</div>

---

## ✨ O que é

O **zap-mcp-local** junta três peças pequenas para deixar o [Claude Code](https://claude.com/claude-code) ajudar no seu WhatsApp, como faria um assistente sentado ao seu lado:

| | Peça | Onde roda | O que faz |
|:-:|---|---|---|
| 🧩 | **Extensão do Chrome** (MV3) | Windows, na aba do WhatsApp Web | Lê o DOM da página e, quando autorizada, age como uma pessoa (clicar, rolar, digitar) |
| 🌉 | **Bridge** | WSL2, em `127.0.0.1` | Ponte WebSocket ⇄ HTTP com token e checagem de origem |
| 🤖 | **Servidor MCP** | WSL2, via stdio | Expõe as ferramentas para o Claude Code |

A ideia é ler conversas, fazer a triagem das não lidas, sugerir respostas como **rascunho** na caixa de texto e organizar contatos, sempre com você no controle.

<a id="como-funciona"></a>

## 🧭 Como funciona

```mermaid
flowchart LR
    CC["🤖 Claude Code"] <-->|stdio| MCP["📦 servidor MCP<br/>packages/mcp"]
    MCP <-->|"HTTP 127.0.0.1<br/>Bearer token"| BR["🌉 bridge<br/>packages/bridge"]
    BR <-->|"WebSocket /ext<br/>origem + token"| SW["🧩 service worker<br/>extensão MV3"]
    SW <-->|chrome.tabs| CS["📄 content script"]
    CS -->|"lê o DOM<br/>(seletores testados)"| WA["💬 WhatsApp Web"]

    subgraph WSL2["🐧 WSL2"]
      MCP
      BR
    end
    subgraph WIN["🪟 Windows · Chrome"]
      SW
      CS
      WA
    end
```

Uma chamada típica, de ponta a ponta:

```mermaid
sequenceDiagram
    autonumber
    participant C as Claude Code
    participant M as MCP
    participant B as Bridge
    participant E as Extensão
    participant W as WhatsApp Web
    C->>M: ping
    M->>B: POST /rpc (Bearer token)
    B->>E: {type:"request", method:"ping"}
    E->>W: content script confere a página
    W-->>E: pronto
    E-->>B: {type:"response", ok:true}
    B-->>M: {ok:true, result}
    M-->>C: pong, whatsappReady, tempo de ida e volta
```

<a id="principios"></a>

## 🛡️ Princípios

<table>
<tr>
<td width="50%" valign="top">

### 👀 Só lê a tela e age como pessoa
Nada de `window.Store`, webpack, wa-js ou API não oficial. A extensão só lê o DOM e simula ações humanas, **em ritmo humano**.

### ✋ Você decide o que sai
Por padrão, toda mensagem pede o seu clique. No painel lateral você pode dar um nível a uma conversa: **Sempre permitir** (sai sem clique), **Confiança** (sem clique só com o auto mode ligado por você, por até 4 horas) ou **Sempre pedir**. O Claude não muda nem vê os níveis. Mesmo assim, a mensagem espera o seu clique quando tem (ou pode ter) uma chave Pix, telefone, e-mail ou link, começa uma conversa, salva um contato, é uma reação, quando a conversa tem não lidas ou andou depois que o Claude a leu, quando há outra conversa com o mesmo nome, ou quando chega aos tetos próprios (15 mensagens por hora por conversa, 40 ao todo, 10 seguidas sem você). O Zap reconhece esses dados nas formas comuns, e nenhum detector vê todo disfarce: um dado escrito de outro jeito pode passar, então libere só conversas de confiança. Enquanto o Claude escuta ou lê conversas fora das que você liberou, e por 30 minutos depois, as de Confiança voltam a pedir: um estranho pode tentar induzi-lo. Cada mensagem aparece no painel de 12 a 18 s antes de sair, **Parar tudo** a segura até o último instante antes do Enter, e o painel lista o que saiu.

Respostas viram **rascunho** na caixa de texto. Quem aperta Enter é você. Abrir uma conversa **não lida** também exige sua autorização (abrir marca como lida); depois o Zap a marca como não lida de novo pelo menu da conversa, para você não perdê-la de vista (a não ser que você peça para deixá-la como lida). O mesmo vale para um rascunho digitado numa conversa não lida, e para uma conversa que já estava aberta com a linha dela ainda marcada como não lida: a marca volta no fim, depois da digitação, e o rascunho fica na caixa. O "Marcar como não lida" do WhatsApp só mostra a bolinha verde, sem o número de mensagens não lidas: você mantém o sinal, mas perde a contagem. Com a aba do WhatsApp em segundo plano, o WhatsApp só atualiza a lista de conversas quando a aba vem para a frente, então o Zap não consegue confirmar a marca na hora; ele diz isso (`unconfirmed`) em vez de clicar de novo, e você confere a lista quando a aba estiver visível.

</td>
<td width="50%" valign="top">

### 🔒 Ponte só local
Bridge só em `127.0.0.1`, token de 32 bytes (arquivo modo 600), checagem de `Origin` e de `Host` (contra DNS rebinding), comparação em tempo constante. Um **limite de ritmo** mantém as ações em ritmo de pessoa (padrão de 30 por minuto e 900 por hora, mais uma trava dentro da extensão com o dobro do máximo da bridge). A bridge reserva vaga para todos os passos de uma tool que deixou começar, então nunca a corta no meio, nem quando duas começam juntas; desfazer uma mudança nossa (cancelar uma citação, apagar nosso rascunho) nunca é recusado.

### 🧪 Conteúdo é não confiável
Texto de mensagens é tratado como possível *prompt injection*: toda ferramenta que devolve conteúdo do WhatsApp (nomes de conversas, prévias, mensagens, citações) o põe num delimitador que o conteúdo não consegue forjar, com um aviso de que pedidos ali não autorizam nada, e as instruções do servidor MCP dizem o mesmo ao Claude. Ele nunca entra em log; o log de auditoria local guarda só o que foi feito, nunca o que foi dito.

</td>
</tr>
</table>

<a id="comecando"></a>

## 🚀 Começando

> [!NOTE]
> Hoje o projeto entrega a **fundação**: a ponte de ponta a ponta, a sonda do DOM e o mapa de seletores testado. As ferramentas de leitura chegam no [épico 1](#roadmap).

### Pré-requisitos

- Windows com **Chrome** e **WSL2** (modo NAT padrão: o Windows alcança o WSL em `127.0.0.1`)
- **Node.js 24+** e **pnpm 11** no WSL
- [Claude Code](https://claude.com/claude-code)

### Instalação

```bash
git clone https://github.com/joaofatoretto/zap-mcp-local.git
cd zap-mcp-local
pnpm install
pnpm build
```

<details open>
<summary><b>1. Suba a bridge</b></summary>

```bash
pnpm bridge            # escuta em 127.0.0.1:47821 (mude com ZAP_PORT)
ZAP_RATE_PER_MINUTE=20 ZAP_RATE_PER_HOUR=200 pnpm bridge   # opcional: limite de ritmo (padrão 30 e 900; de 8 a 60 por minuto, de 8 a 1800 por hora)
curl -s http://127.0.0.1:47821/health
```

Na primeira subida, a bridge cria o token em `~/.config/zap/token` (modo 600).

Depois do passo 3 você não precisa mais subi-la: o servidor MCP a sobe quando ela não está no ar (ela continua rodando quando o Claude Code fecha) e a reinicia quando você compila uma versão nova, nunca no meio de uma ação. Uma bridge que você subiu à mão ele não reinicia, só avisa. `pnpm bridge:status` diz o que está no ar, `pnpm bridge:stop` a para, e `ZAP_BRIDGE_AUTOSTART=off` no ambiente do servidor MCP desliga isso.
</details>

<details open>
<summary><b>2. Instale a extensão no Chrome</b></summary>

O Zap roda o WhatsApp Web num **Chrome só dele**: um perfil separado (`--user-data-dir` em `%LOCALAPPDATA%\Zap\Chrome`) só com o WhatsApp e a extensão do Zap, aberto com `--disable-backgrounding-occluded-windows` para uma janela coberta por outras continuar contando como visível. O seu Chrome de todo dia não muda.

```bash
pnpm --filter @zap/extension deploy:win   # copia para %USERPROFILE%\zap-extension
pnpm chrome                               # abre o WhatsApp Web no Chrome do Zap (janela nova)
pnpm chrome -Shortcut                     # opcional: atalho "Zap (WhatsApp)" na área de trabalho
```

O `pnpm chrome` roda o `scripts/zap-chrome.ps1` no Windows (dá para rodar esse script direto lá também). Ele não abre uma segunda aba quando o WhatsApp já responde à bridge, quando não dá para falar com ele mas o Chrome do Zap está aberto, nem quando o Chrome do Zap foi aberto há menos de 3 min (pelo `open_whatsapp` ou por outro `pnpm chrome`): uma segunda aba toma a sessão; `--force` abre mesmo assim.

Com tudo instalado, você quase não precisa dele: quando o WhatsApp Web não está aberto, o Claude abre sozinho, sem perguntar, com a tool `open_whatsapp` do MCP. Ela roda o mesmo script, nunca abre uma janela quando o WhatsApp pode já estar aberto (confere antes a bridge e, com a extensão desconectada, se o Chrome do Zap está rodando) e espera até ~1,5 min o WhatsApp Web carregar. O `pnpm chrome` fica para abrir à mão.

1. No Chrome do Zap, digite `chrome://extensions` na barra de endereço (o Chrome não abre páginas `chrome://` pela linha de comando), ligue o **Modo do desenvolvedor** e use **Carregar sem compactação** na pasta `zap-extension`. Tire as outras extensões desse perfil (o Windows pode pôr algumas em todos os perfis) e deixe a extensão do Zap fora do seu Chrome de todo dia: a bridge aceita uma extensão por vez, e uma segunda fica tomando a conexão.
2. Nas **opções** da extensão, cole o token (`cat ~/.config/zap/token`, ou `clip.exe < ~/.config/zap/token` para copiá-lo para a área de transferência do Windows) e clique em **Salvar**.
3. Leia o QR do [WhatsApp Web](https://web.whatsapp.com) com o celular (só na primeira vez nesse perfil).
4. Clique no ícone do Zap na barra do Chrome para abrir o **painel lateral**: o status da conexão, a fila de rascunhos propostos pelo Claude (`propose_draft`) e a fila do que vai sair (aprovado por você ou de uma conversa que você liberou).

> [!TIP]
> Sempre que recarregar a extensão, recarregue **depois** a aba do WhatsApp; senão o content script não responde.

> [!IMPORTANT]
> Deixe o WhatsApp Web **sozinho na janela dele** no Chrome do Zap, **sem minimizar**, e com uma aba só do WhatsApp: uma segunda toma a sessão. Uma aba que não é a ativa, ou uma janela minimizada, não recebe quadros de animação, então o WhatsApp Web para de atualizar a página e o Zap lê só o topo da lista de conversas (`stop: hidden`). Coberta por outras janelas pode, no Chrome do Zap (`--disable-backgrounding-occluded-windows`). Nunca controle o Chrome do Zap com Playwright, Claude in Chrome ou outras ferramentas que usam o depurador: elas se ligam pelo protocolo do DevTools, que a página pode perceber; é por isso que o WhatsApp mora num perfil só dele.
</details>

<details open>
<summary><b>3. Registre o MCP no Claude Code</b></summary>

```bash
cp .mcp.example.json .mcp.json   # e ajuste o caminho absoluto de packages/mcp/dist/index.js
```

Abra o Claude Code na pasta do projeto e peça: *"rode o ping do zap"*.

O servidor MCP guarda o que lê (`list_chats`, `triage_unread`, `read_messages`) num banco SQLite local em `~/.config/zap/zap.db` (modo 600, nunca no repositório), usado pelo `search_messages`, pelas etiquetas, pelas notas e pelo `waiting_for_reply`; ponha `ZAP_DB_PATH` no ambiente do servidor MCP com um caminho absoluto para mudá-lo de lugar, ou `off` para desligá-lo.
</details>

### 🧰 Ferramentas MCP disponíveis

| Ferramenta | O que faz |
|---|---|
| `ping` | Testa a ponte inteira (MCP → bridge → extensão → aba do WhatsApp) e mede o tempo de ida e volta |
| `bridge_status` | Diz se a bridge está no ar, se a extensão está conectada e se o Chrome do Zap está com a porta de depuração aberta (só no desenvolvimento) |
| `open_whatsapp` | Abre o WhatsApp Web no Chrome do Zap quando ele não está aberto (o Claude chama sozinho, sem perguntar); nunca quando o WhatsApp pode já estar aberto |
| `dom_probe` | Devolve a **estrutura** da página com todo texto mascarado, para manter os seletores atualizados (só no desenvolvimento: `ZAP_DEV_TOOLS=1` no ambiente do MCP) |
| `list_chats` | Lista as conversas como a barra lateral mostra (nome, posição `index` na lista, hora, prévia, não lidas), rolando em ritmo humano; nunca abre uma conversa. Nomes e prévias voltam delimitados e marcados como não confiáveis. Parâmetros: `unread_only`, `limit` |
| `triage_unread` | Triagem das não lidas só pela barra lateral (nunca abre uma conversa): as não lidas mais antigas primeiro, separadas entre as que você deve resposta (`toReply`), as que esperam o outro (`waiting`) e, por último, as que parecem ruído (`likelyNoise`, com os motivos: silenciada, conta do WhatsApp, eventos do sistema, promoção, avisos automáticos, nome de empresa, número não salvo com cara de vendas, só um link; nada é filtrado). As conversas em que a última mensagem é de outra pessoa ganham um palpite de resposta (`reply`: `precisa`, `provavelmente_nao` ou `incerto`, com `replyWhy`). Os palpites são heurísticas só com a lista: o Claude decide e pede a você antes de ler qualquer não lida. Para achar todas as não lidas, liga o filtro "Não lidas" da própria lista como uma pessoa (filtrar não abre nada nem marca nada como lido), rola a lista filtrada e sempre volta ao filtro que você usava ("Tudo"); sem o filtro, ou se a lista não mudar, lê a lista sem ele (a inteira quando estava em "Tudo"; senão, diz que a triagem não ficou completa) e avisa. Dentro de um orçamento de tokens por página (saem primeiro as de ruído e as mais novas); quando sobram conversas, o resultado traz `nextCursor`: peça "as próximas 30" com `cursor` e `max_chats: 30`, sem repetir nem pular, mesmo que a lista mude entre as chamadas. Nomes e prévias voltam delimitados e marcados como não confiáveis. Parâmetros: `max_chats`, `preview_chars`, `max_chars`, `cursor` |
| `open_chat` | Abre uma conversa pelo nome (e `index`, para conversas com o mesmo nome) como uma pessoa: acha a linha, para um instante e clica. Recusa conversa com não lidas (`CHAT_UNREAD`), a não ser com `allow_unread`, que o Claude só passa quando você autoriza abrir aquela conversa; depois ela é marcada como não lida de novo (`mark_unread`), a não ser que você peça para deixá-la como lida (`keep_read`). Parâmetros: `chat`, `index`, `allow_unread`, `keep_read` |
| `read_messages` | Lê a conversa aberta (ou abre `chat` antes): autor, hora, data (sempre `AAAA-MM-DD`, no fuso do seu computador; os separadores "HOJE", "ONTEM" e dia da semana viram data de verdade), texto, se é sua, respostas citadas, mídia como marcador (tipo, duração, nome do arquivo, enquete). Rola o histórico para cima em ritmo humano para ler as mais antigas (`before`), chegando antes depressa perto da mensagem `before`, para cada página custar mais ou menos o mesmo que a primeira; nunca rola para baixo até mensagens novas sem `allow_unread`. Se a leitura deixou como lida uma conversa não lida, no fim ela é marcada como não lida de novo, a não ser com `keep_read`. Quando a leitura não devolve mensagens, uma nota diz se o histórico carregado só tinha avisos do sistema (contados em `notices`) ou se o WhatsApp Web pode simplesmente não ter as mensagens daquela conversa (ver no celular). O conteúdo das mensagens volta delimitado e marcado como não confiável. Parâmetros: `chat`, `index`, `limit`, `before`, `allow_unread`, `keep_read` |
| `wait_for_message` | Com `chat`: espera a próxima mensagem de **uma** conversa que você nomeou ("me avisa quando a Ana responder") e acorda o Claude assim que ela chega, com as mensagens em sequência já juntas: ele espera 8 s de silêncio, até no máximo 1 min ou 20 mensagens. Só observa a lista: não clica, não rola, não abre a conversa, não marca nada como lido e não conta no limite de ritmo. Reações, rascunhos e as suas próprias mensagens não o acordam. O seu pedido também autoriza o Claude a abrir depois essa conversa para ler a resposta, mesmo não lida (ela volta a ficar não lida), e só ela. No Claude Code, a chamada vai para segundo plano depois de uns 2 min (`CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS`, em milissegundos, antecipa isso), e você pode seguir conversando; para parar, é só pedir. Sempre acaba: no prazo (`timeout_minutes`, 60 por padrão, até 480) ou com uma mensagem clara se o WhatsApp, a extensão ou a bridge se for. Conversas arquivadas e duas conversas com o mesmo nome não podem ser observadas. **Para acompanhar** ("fica de olho na Ana e no Bruno", "me avisa de qualquer mensagem nova"), `chats` recebe até 10 conversas que você nomeou e `any`, qualquer mensagem nova, menos grupos e conversas que você silenciou no WhatsApp (esses, só se você os nomear). O Claude é acordado a cada aviso, trata dele e continua acompanhando até você mandar parar ou o prazo acabar; o que chega enquanto ele está ocupado não se perde. Nomear uma conversa autoriza o Claude a abri-la, mesmo não lida; `any` **nunca** autoriza: das outras ele só tem a prévia da lista, e pergunta antes de abrir. Avisos próximos vão juntos, e são no máximo 20 por hora (`max_per_hour`, até 60), dos quais uma conversa sozinha causa no máximo a metade: o que fica segurado é contado e vem no próximo. As prévias voltam delimitadas e marcadas como não confiáveis. Parâmetros: `chat`, ou `chats` e/ou `any`; `timeout_minutes`, `max_per_hour` |
| `mute_notices` | Pausa, **só no Zap**, os avisos de uma conversa que manda mensagens demais, por até 8 h; nada muda no WhatsApp. O Claude pode fazer isso por conta própria e tem que contar a você qual conversa e até quando; acaba sozinho, e o aviso seguinte diz quantas mensagens chegaram. Para voltar antes ou ver o que está silenciado, é só pedir. Fica guardado pela bridge em `~/.config/zap/mutes.json` (modo 600, só nomes de conversas, nunca mensagens). Parâmetros: `chat`, `minutes` (0 desfaz; nenhum: lista) |
| `mark_unread` | Marca uma conversa como não lida pelo menu dela na lista, como uma pessoa (passa o ponteiro pela linha, abre o menu, clica em "Marcar como não lida"); nunca abre a conversa e nunca clica em outro item do menu. O WhatsApp mostra só a bolinha verde, sem o número de não lidas. Com a aba em segundo plano o clique não pode ser conferido (`confirmed: false`) e nunca é repetido. Se a remarcação falhar depois de uma leitura, a resposta avisa no topo. Parâmetros: `chat`, `index` |
| `draft_reply` | Abre a conversa (como o `open_chat`) e digita um rascunho na caixa de texto em ritmo humano, **sem enviar**: você revisa e aperta Enter. Quebras de linha viram quebras de linha na caixa (como Shift+Enter). Não mexe numa caixa que já tem texto seu (`DRAFT_EXISTS`) e recusa conversa com não lidas sem `allow_unread`. Textos longos são digitados em pedaços maiores para caber em ~20 s. Com `quote` (o id de uma mensagem do `read_messages`), o rascunho vira resposta a essa mensagem: a extensão abre o menu da mensagem como uma pessoa, clica em "Responder" e confere que a citação acima da caixa é a certa antes de digitar (a mensagem precisa estar na tela). Sem `quote`, uma resposta já pendente na caixa (provavelmente sua) nunca é tocada e nada é digitado (`QUOTE_PENDING`). O resultado sempre diz se o rascunho cita uma mensagem (`quoting`). Se o texto tem uma chave Pix, um telefone, um e-mail ou um link que veio de **outra conversa**, o Claude é orientado a avisar você, sem impedir o rascunho. Se a conversa estava não lida (aberta com `allow_unread`, ou já aberta com a linha marcada como não lida), no fim, depois de digitar, ela é marcada como não lida de novo pelo menu da linha na lista (`remarkedUnread`; `unconfirmed` com a aba em segundo plano), a não ser que você peça para deixá-la como lida (`keep_read`). Parâmetros: `chat`, `index`, `text`, `allow_unread`, `quote`, `keep_read` |
| `propose_draft` | Põe um rascunho (ou uma sequência de até 6 mensagens curtas, que saem uma após a outra com uma aprovação só) na fila do **painel lateral** do Zap (clique no ícone do Zap na barra do Chrome) em vez de digitá-lo: nada é aberto, digitado nem enviado. No painel você **aceita** (o mesmo fluxo do `draft_reply`, em ritmo humano, com o mesmo limite de ritmo e o mesmo log de auditoria; você mesmo envia), **aprova o envio** (um clique em "Enviar", com o texto inteiro e os avisos (linhas em branco, conversa nova, número novo, tetos e toda chave Pix, telefone, e-mail ou link, destacado e com a origem: uma mensagem recebida nesta conversa, **em outra conversa** (o aviso mais forte, comum em golpes), em nenhuma que o Zap leu, ou não conferida) à vista no próprio cartão: aí ele sai sozinho, um por vez, 6 a 8 s depois da aprovação (dá para cancelar até sair), com 30 a 90 s entre conversas diferentes e 3 a 8 s entre mensagens seguidas para a mesma conversa, no máximo 50 conversas por dia (o dia do envio vira às 8h, hora local) e 10 por hora (conta por conversa: mais mensagens para a mesma conversa não gastam outro envio; com 10 conversas na última hora, uma conversa nova espera a vaga), só para conversa que já existe e sem não lidas, para uma conversa nova com um contato salvo ou, depois do `lookup_number` e da sua confirmação, para um número que não está nos contatos (no máximo 3 por dia do envio, além dos tetos por conversa, em que o número é a conversa); a fila para no primeiro erro até você retomar), **edita** ou **descarta** cada um. Todas as variáveis do envio (tetos, esperas, intervalos, prazos) ficam em `packages/shared/src/sendconfig.ts`. "Enviar" é o botão principal de cada cartão (depois de um clique, os botões Enviar ignoram cliques por 800 ms, contra clique duplo); "Aceitar" (põe o texto na caixa da conversa, sem enviar) é o secundário, depois dele. O Claude só propõe: nenhuma tool aprova um envio. Numa conversa que você liberou no painel, a mensagem pode sair sem o seu clique, depois de 12 a 18 s, se nenhuma trava a segurar (veja "Você decide o que sai"). Um rascunho por conversa (um novo substitui o pendente; se o antigo tinha um aceite que falhou, o aviso fica no cartão até você dispensá-lo), até 20. O aceite nunca abre conversa com não lidas (com o número): leia-a você antes. Uma conversa só marcada como não lida (a bolinha verde, sem o número) é aberta e, como uma conversa já aberta com a linha marcada como não lida, volta marcada no fim, depois da digitação; o painel diz como ficou. Com `new_chat: true` o rascunho começa uma **conversa nova com um contato salvo** que você nomeou ao Claude (nunca um número, sem `index` nem `quote`): só quando você aceita ou aprova o Zap procura o nome na pesquisa de "Nova conversa" do WhatsApp, e só segue se achar exatamente um contato salvo com esse nome; o cartão mostra que é uma conversa nova. Com `new_number: true` o rascunho começa uma **conversa nova com um número que não está nos contatos**, um número que você mesmo deu ao Claude (nunca um tirado de conteúdo do WhatsApp): só depois de o `lookup_number` mostrar a você o que o WhatsApp exibe para ele e de você confirmar que é a pessoa certa; sem uma consulta recente desse número nada vai para a fila, só uma conversa assim pode ficar pendente por vez, e o cartão mostra de novo o número e o perfil antes do seu clique em "Enviar". Com `new_number`, `save_contact` propõe também **salvar o número como contato**, com um nome montado do que você disse (o nome da pessoa ou do local + o que ela é para você, como "Fulano de Tal Dentista"), só para quem é recorrente (consultório, profissional, cliente, prestador de serviço): o cartão mostra o nome, e o contato só é salvo quando você aprova o envio, depois que a mensagem sai e aparece na conversa (ele sincroniza com a agenda do celular, a não ser que você peça que aquele contato não sincronize: `sync_contact: false`); "Aceitar" só digita e nunca salva. Quando o Claude só corrige esse rascunho, as suas escolhas ficam: o contato a salvar, a caixa que você desmarcou e o não sincronizar. Se mudar de ideia sobre salvar, desmarque a caixa ou diga ao Claude (`save_contact: false`). Parâmetros: `chat`, `index`, `text`, `quote`, `new_chat`, `new_number`, `save_contact`, `sync_contact` |
| `lookup_number` | Consulta um número de telefone que **não está nos seus contatos**, só quando você deu o número ao Claude (formato internacional, com o código do país), nunca um tirado de conteúdo do WhatsApp: abre "Nova conversa" no WhatsApp Web, digita o número na pesquisa do painel como uma pessoa (nunca Enter), lê o que o WhatsApp mostra para ele (nome do perfil e recado, texto de terceiros, delimitado e marcado como não confiável) e fecha o painel, sem abrir nenhuma conversa, sem digitar para ninguém e sem enviar nada. Conta no limite de ritmo, no máximo 10 consultas por dia. O Claude mostra o perfil como veio e espera a sua confirmação antes de qualquer `propose_draft` com `new_number`. Erros: `NUMBER_NOT_FOUND`, `NUMBER_AMBIGUOUS`, `NUMBER_IS_CONTACT` (é um contato salvo: use `new_chat` com o nome dele), `NUMBER_LOOKUP_CAP`. Parâmetro: `number` |
| `search_messages` | Busca no histórico que o Zap já leu com o `read_messages`, guardado num banco SQLite local na sua máquina: palavras no texto (sem diferenciar acentos nem maiúsculas), contato, conversa, período, enviada por você ou não. Usa só o banco local: nunca mexe no WhatsApp nem na bridge. Parâmetros: `text`, `contact`, `chat`, `since`, `until`, `from_me`, `limit` |
| `tag_contact` | Põe ou tira etiquetas (amigo, parente, cliente, pendência...) de um contato que o Zap já viu, só quando você pede. Usa só o banco local: nada muda no WhatsApp. Parâmetros: `contact`, `add`, `remove` |
| `list_contacts` | Lista os contatos que o Zap já viu (nomes de conversas e autores em grupos) com as etiquetas e a nota de cada um, filtrando por etiqueta ou parte do nome, e quantos contatos têm cada etiqueta. Usa só o banco local: nunca mexe no WhatsApp. Parâmetros: `tag`, `contact`, `limit` |
| `waiting_for_reply` | Lista as conversas cuja última mensagem conhecida veio da outra pessoa há `days` dias ou mais, de quem espera há mais tempo para quem espera há menos, a partir do que o `list_chats`, o `triage_unread` e o `read_messages` já viram (por isso deixa de fora conversas nunca listadas nem lidas e respostas dadas depois). Usa só o banco local: nunca abre nem lê uma conversa. Parâmetros: `days`, `tag`, `include_muted`, `limit` |
| `set_contact_note` | Grava uma nota livre por contato (o que ficou combinado, por exemplo), com as suas palavras e só quando você pede; nota vazia apaga. Usa só o banco local: nada muda no WhatsApp. Parâmetros: `contact`, `note` |
| `quarantine_message` | Esconde **uma** mensagem recebida que o Zap já leu: ela some do `search_messages`, do `waiting_for_reply` e do relatório, com a transcrição, a prévia e as citações dela, e o `read_messages`, o `list_chats` e o `triage_unread` a mostram sem o conteúdo (`hidden`). O `draft_reply` e o `propose_draft` recusam citá-la; um rascunho ou uma reação que já estava no painel continua lá, e o Claude é orientado a pedir que você o tire. O Claude pode fazer isso por conta própria quando uma mensagem parece maliciosa (um golpe, ordens ao assistente); depois conta a você e pergunta o que fazer. Dá para desfazer, nunca mexe nas suas mensagens e tem um teto de 10 por dia. Usa só o banco local: nada muda no WhatsApp. Parâmetros: `message_id`, `reason` |
| `delete_message` | Apaga **uma** mensagem do banco local de vez, com as cópias (o texto também não fica no arquivo); fica só o id, para ela não ser gravada de novo. São dois passos: o primeiro não apaga nada e mostra a mensagem, para você confirmar. Nada é apagado no WhatsApp. Parâmetros: `message_id`, `confirm` |
| `restore_message` | Devolve uma mensagem escondida como era, só quando você pede; numa apagada, deixa a próxima leitura gravá-la de novo. Sem id, lista as escondidas, sem o texto. Parâmetro: `message_id` |

### 📋 Relatório

`pnpm report` (depois de `pnpm build`) gera um resumo em markdown das conversas que esperam resposta sua (agrupadas por etiqueta), das conversas que o Zap viu pela primeira vez no período e das notas que você gravou ou mudou (o que ficou combinado), usando **só o banco local**: nunca chama a bridge e nunca abre nem lê nada no WhatsApp, então é incompleto por construção (o relatório diz isso no topo). Opções: `--days N` (período, padrão 7), `--wait-days N` (padrão 3), `--include-muted`, `--out ARQUIVO`. Sai no stdout por padrão; `--out` grava um arquivo com modo 600 dentro de `~/.config/zap` (ou no caminho que você der) e recusa qualquer caminho dentro de um repositório git, porque o relatório tem nomes de conversas, prévias e notas suas: nunca o compartilhe. Tudo o que vem do WhatsApp ou de você sai dentro de código em linha, então uma mensagem não muda a estrutura do relatório. Para rodar por dia ou por semana, veja [Relatório (sessão 3.3)](docs/arquitetura.md#relatório-sessão-33) (cron no WSL ou Agendador de Tarefas do Windows; nada é agendado por você).

<a id="privacidade"></a>

## 🔐 Privacidade

- **Nada pessoal no repositório.** O `.gitignore` bloqueia sondas, conversas exportadas, banco local, relatórios, tokens e o `.mcp.json` local.
- **A sonda do DOM mascara tudo:** letras viram `a`, dígitos viram `9`. Rótulos só saem em claro fora das zonas pessoais (lista de conversas, mensagens, cabeçalho, caixa de texto), ou quando são exatamente um texto fixo da interface ("Conversa fixada", "Entregue"). Endereços de mídia nunca saem.
- **As fixtures de teste são inventadas** e imitam a estrutura real do WhatsApp Web (`packages/extension/test/fixtures`).
- **Logs nunca incluem conteúdo de mensagens.**
- **Fila de rascunhos, só na memória.** Os rascunhos propostos ao painel lateral ficam no `chrome.storage.session` da extensão: nunca vão para o disco e somem quando o Chrome fecha; só o painel mostra o texto deles, e eles nunca vão para logs. O mesmo vale para os envios aprovados; para os tetos por conversa, o `chrome.storage.local` guarda só a data, um sal aleatório local e, para cada conversa que recebeu envio hoje, um SHA-256 do sal com o nome e a hora em que ela contou (nunca o nome); os resumos são apagados na virada do dia.
- **Log de auditoria, só na sua máquina.** A bridge escreve uma linha por ação em `~/.config/zap/audit.log` (modo 600, gira em 5 MB para `audit.log.1`): hora, tool, método, o nome da conversa, o código do resultado, a duração e algumas marcas (abriu, remarcou como não lida, conferiu...). Nunca guarda texto de mensagens, prévias, autores, rascunhos, conteúdo de citações, ids de mensagem, mensagens de erro nem o token. Como guarda os nomes das suas conversas, fica fora do repositório (`audit.log*` está no `.gitignore`) e nunca deve ser compartilhado.

<a id="roadmap"></a>

## 🗺️ Roadmap

| | Épico | O que entrega | Status |
|:-:|---|---|:-:|
| 0 | **Fundação** | Ponte segura extensão ⇄ bridge ⇄ MCP, sonda do DOM e mapa de seletores (texto, mídia, álbum, enquete, grupos) | ✅ |
| 1 | **Leitura** | `list_chats`, `read_messages` e triagem das não lidas, em ritmo humano | 🔜 |
| 2 | **Rascunhos com aprovação** | Sugestão de resposta escrita na caixa de texto; você revisa e envia | 📝 |
| 3 | **Organização** | Banco local, etiquetas, pendências e relatório | 📝 |
| 4 | **Envio aprovado** | Fila de envios que você aprova um a um ou, nas conversas que escolher, que saem sem clique | 📝 |

O plano detalhado (épicos → sessões → tarefas) vive em [`docs/epics`](docs/epics).

<a id="desenvolvimento"></a>

## 🧑‍💻 Desenvolvimento

```bash
pnpm -r build       # esbuild + tsc
pnpm -r typecheck   # TypeScript strict
pnpm -r test        # vitest (jsdom na extensão)
```

```text
packages/
├── shared/      protocolo: tipos + schemas zod (fonte única de métodos e mensagens)
├── bridge/      daemon HTTP + WebSocket em 127.0.0.1
├── mcp/         servidor MCP stdio para o Claude Code
└── extension/   Chrome MV3: service worker, content script, sonda e seletores
docs/            arquitetura, mapa do DOM e o plano (épicos e sessões)
scripts/         abertura do Chrome do Zap (zap-chrome.ps1, pnpm chrome), checagem de alcance a partir do Windows e ferramentas de desenvolvimento (dev/)
```

Os seletores do WhatsApp Web vivem **num único módulo** ([`selectors.ts`](packages/extension/src/selectors.ts)), com alternativas e testes contra fixtures. Quando o WhatsApp muda o layout, o passo a passo está em [`docs/dom-map.md`](docs/dom-map.md#quando-o-whatsapp-mudar-o-layout).

<a id="documentacao"></a>

## 📚 Documentação

- [Arquitetura e protocolo](docs/arquitetura.md)
- [Mapa do DOM do WhatsApp Web](docs/dom-map.md)
- [Plano do projeto](docs/CLAUDE.md)

## ⚠️ Aviso

Este é um projeto pessoal e **não tem relação com o WhatsApp nem com a Meta**. Automatizar o WhatsApp Web pode ir contra os [Termos de Serviço](https://www.whatsapp.com/legal/terms-of-service) do WhatsApp: use só com a sua conta, por sua conta e risco. O projeto foi desenhado para ler e preparar rascunhos; nada é enviado sem a sua aprovação, dada mensagem por mensagem ou para uma conversa que você escolher.

## 📄 Licença

[MIT](LICENSE) © 2026 [joaofatoretto](https://github.com/joaofatoretto)

<div align="center">
<sub>Feito com TypeScript, paciência e o <a href="https://claude.com/claude-code">Claude Code</a>.</sub>
</div>
