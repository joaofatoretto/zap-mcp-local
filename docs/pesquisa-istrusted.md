# Pesquisa: isTrusted, eventos sintéticos e detecção no WhatsApp Web

Data: 2026-12-19. Escopo: pesquisa na web, sem testes em navegador. Contexto: a extensão do Zap (MV3, Chrome no Windows) roda um content script em web.whatsapp.com, simula cliques, hovers e teclas com `dispatchEvent(new PointerEvent/MouseEvent/KeyboardEvent(...))` (logo `isTrusted === false`), escreve com `document.execCommand('insertText')` no compositor Lexical e usa `beforeinput` sintético para quebra de linha e para apagar. Não usa internos do WhatsApp Web. O painel fica no side panel do Chrome (nada injetado no DOM do WhatsApp para isso) e o manifest não declara `web_accessible_resources`.

Legenda usada em todo o texto:
- **[Confirmado]**: documentação oficial, código-fonte, especificação ou comportamento reproduzível descrito por fontes técnicas concordantes.
- **[Relato]**: anedota, blog de fornecedor, issue de projeto ou afirmação sem teste publicado.
- **[Desconhecido]**: não há evidência pública; qualquer afirmação seria especulação.

Aviso sobre as fontes: boa parte do material sobre "como o WhatsApp detecta" vem de fornecedores de ferramentas de envio em massa ou de CRMs, que têm interesse comercial. Várias páginas de 2026 não puderam ser cruzadas com uma fonte primária. Tentei baixar o bundle do WhatsApp Web (para procurar `isTrusted`) com `curl`, mas o servidor devolve uma página de erro fora de um navegador; essa checagem ficou por fazer.

> A recomendação 1 (manter o caminho atual, completar as sequências de clique e tirar as teclas sintéticas em volta do execCommand) foi feita na sessão 0.5; ver "Eventos" em [arquitetura.md](arquitetura.md).

---

## 1. O WhatsApp/Meta detecta eventos sintéticos, extensões ou CDP?

### 1.1 `isTrusted` e eventos sintéticos
- **[Confirmado]** O mecanismo existe e qualquer página pode usá-lo: eventos criados por script (`new Event`, `dispatchEvent`, `element.click()`) têm `isTrusted === false`, e o script não consegue mudar isso. Desde o Chrome 53 eventos não confiáveis não disparam ação padrão (exceto `click`). Fontes: https://blog.crawlex.net/blog/synthesizing-human-input-events/ , https://developer.mozilla.org/docs/Web/API/UIEvent/UIEvent , https://github.com/whatwg/html/issues/1912
- **[Desconhecido]** Se o WhatsApp Web lê `isTrusted` (ou outros sinais de evento) e se isso pesa em banimento. Não há declaração da Meta, nem análise pública do código do WhatsApp Web que mostre essa checagem. Buscas específicas (WhatsApp, Facebook, Instagram + isTrusted) não acharam nada.
- **[Relato]** Um fornecedor de ferramentas de envio afirma que contas com alto volume e `isTrusted = false` foram banidas 5–15 minutos depois de começar, mas ele mesmo marca o número como "observação prática, não cifra Meta" e diz que o banimento só por `isTrusted` **não** está confirmado: https://androidsender.com/blog/how-whatsapp-detects-mass-messaging-extensions/es/ . O "mapa" do mesmo site lista "DOM injection e untrusted events" como confirmados, mas a única citação é o próprio blog: https://androidsender.com/blog/complete-map-whatsapp-automation-detection-methods/en/
- **[Confirmado, contexto]** Bibliotecas de editor (Lexical, ProseMirror, Slate) não checam `isTrusted`; o Lexical aceita `beforeinput` sintético (https://github.com/asstronut/type-right/issues/53). O React repassa `isTrusted` no evento sintético, mas não o usa para recusar nada. Ou seja: o WhatsApp *funcionar* com eventos sintéticos não diz se ele *registra* esses eventos em telemetria.

### 1.2 Detecção de extensões
- **[Confirmado, técnica]** Uma página consegue enumerar extensões que expõem `web_accessible_resources` (fetch para `chrome-extension://<id>/<arquivo>`). Estudo acadêmico: https://www.cse.chalmers.se/~andrei/codaspy17.pdf ; demonstração: https://browserleaks.com/chrome
- **[Confirmado, precedente fora da Meta]** O LinkedIn sondava milhares de IDs de extensão a cada página e varria o DOM por `chrome-extension://`: https://leopoletto.dev/blog/linkedin-chrome-extension-probing/ , https://dev.to/alanwest/linkedin-is-scanning-your-browser-extensions-yes-all-of-them-4dj3 . Mostra que uma grande plataforma faz isso; não é evidência sobre o WhatsApp.
- **[Desconhecido]** Se o WhatsApp Web sonda IDs de extensão ou usa `MutationObserver` para achar nós estranhos no DOM. O próprio fornecedor acima chama isso de "teoria de fórum".
- **[Confirmado]** O Code Verify (Meta + Cloudflare) só confere se o código do WhatsApp Web servido ao navegador foi adulterado; a Meta diz que não fica sabendo quem o instalou. Não é um detector de extensões: https://tollbit.theregister.com/2022/03/10/whatsapp_cloudflare_code/ (The Register; o link original redireciona para esse endereço).
- Aplicado ao Zap: o manifest não declara `web_accessible_resources` (não há o que sondar por ID) e o painel fica no side panel. O que continua visível para a página é tudo o que o content script fizer no DOM dela (eventos disparados, texto inserido, foco, rolagem).

### 1.3 Detecção de CDP / depurador
- **[Confirmado]** O vazamento clássico do `Runtime.enable` (getter em `Error.stack` + `console.debug`) foi publicado pela DataDome em 2024 e **fechado no V8 em maio de 2025** (Chrome ~M137+): https://blog.crawlex.net/blog/detecting-cdp-runtime-enable/ , https://usefoil.com/learn/cdp-detection . Ele só disparava com o domínio Runtime/console ativo.
- **[Relato]** "Qualquer coisa que se comporte diferente com um depurador anexado vira sonda"; sondas novas têm vida de meses (usefoil). Ferramentas que usam `chrome.debugger` sem `Runtime.enable` (o Claude in Chrome entre elas) aparecem como "limpas" no detector do rebrowser, mas o teste é autodeclarado: https://github.com/leeguooooo/chrome-use
- **[Desconhecido]** Se o WhatsApp Web tem qualquer sonda de CDP.

### 1.4 Casos de aviso ou banimento ligados a extensões
- **[Confirmado]** Ajuda oficial do WhatsApp: ligar a conta a "sites e apps não oficiais" viola os Termos e pode levar a banimento temporário ou permanente e a restrição de vincular aparelhos; vale mesmo para vínculos antigos. A página **não menciona extensões**: https://faq.whatsapp.com/1217634902127718/ , https://faq.whatsapp.com/378279804439436/
- **[Confirmado]** Ajuda oficial sobre envio automático/em massa: os produtos "não foram projetados" para isso, a empresa bane com base em classificação de aprendizado de máquina e em denúncias, e receber muitas mensagens não causa banimento: https://faq.whatsapp.com/5957850900902049/
- **[Confirmado, sem dados de banimento]** Socket/Malwarebytes (out/2025): 131 extensões "spamware" na Chrome Web Store (cerca de 21 mil usuários, muitos no Brasil) injetavam código no WhatsApp Web para envio em massa e agendamento; o Google as removeu. Não há dado público sobre quantas contas foram banidas nem por qual sinal: https://www.malwarebytes.com/blog/news/2025/10/over-100-chrome-extensions-break-whatsapps-anti-spam-rules
- **[Relato]** WaBetaInfo (set/2026): o WhatsApp testa no Android beta um aviso em "Aparelhos conectados" para "clientes Web não oficiais", detectados "em segundo plano" (método não divulgado). A matéria cita como exemplo extensões que embutem o WhatsApp Web em outra interface: https://wabetainfo.com/whatsapp-is-testing-a-safety-warning-for-unofficial-web-clients/ . Inferência minha (não confirmada): o mais provável é que isso mire clientes que falam o protocolo sem ser o web.whatsapp.com oficial (Baileys e afins) ou que reempacotam a página; uma extensão sobre o site oficial continua sendo, para o servidor, o cliente oficial.
- **[Relato]** whatsapp-web.js (Puppeteer + internos do WhatsApp): banimentos com a mensagem "unofficial/unauthorized app" depois de poucas mensagens, sobretudo para contatos novos, contas novas, muitas sessões do mesmo IP: https://github.com/wwebjs/whatsapp-web.js/issues/3594 , https://github.com/wwebjs/whatsapp-web.js/issues/981 , https://github.com/wwebjs/whatsapp-web.js/issues/532 . Esse caso mistura automação de navegador, uso de internos e comportamento; não isola nenhum sinal.
- **[Relato]** WA Web Plus: os termos do próprio desenvolvedor isentam-no de banimentos (https://wawplus.com/en/terms); não achei relatos de primeira mão de banimento só por ter a extensão. Fornecedores de CRM dizem que o risco vem do que a extensão faz (envio em massa, contatos frios), não de estar instalada: https://inboxcrm.net/blog/will-whatsapp-extension-get-number-banned , https://kaptionai.com/blog/en/wa-web-plus-review-what-it-does-cost-and-free-alternative/

**Conclusão da seção 1:** o único sinal de banimento documentado pela própria empresa é **comportamental, do lado do servidor** (volume, mensagens automáticas/em massa, contatos novos, denúncias e bloqueios, classificação por ML) e o uso de **clientes não oficiais**. Não há evidência pública de que o WhatsApp Web use `isTrusted`, sonde extensões ou detecte CDP; também não há como provar que não usa.

---

## 2. Quais eventos do `execCommand('insertText')` são confiáveis no Chrome atual?

- **[Confirmado por várias fontes técnicas concordantes; vale um teste local]** No Chrome/Blink, `execCommand('insertText')` dispara **só `input`** (com `inputType: "insertText"`) e esse `input` tem **`isTrusted === true`**, porque quem o despacha é o navegador. **Não** dispara `beforeinput` (Blink só manda `beforeinput` para comandos de menu/atalho; `execCommand` é classificado como origem DOM) e **não** dispara `keydown`/`keypress`/`keyup`.
  - https://github.com/ryanbrunner/gloss/pull/19 ("only a trusted `input` event with no `beforeinput` first")
  - https://github.com/usuallygabo/blasito/issues/21 (execCommand gera `input` confiável e nenhum `keydown`)
  - https://github.com/asstronut/type-right/issues/53 (sem `beforeinput` no Chrome; Lexical aceita via `input`)
  - Discussão de especificação: o Chrome não manda `beforeinput` em `execCommand` (o Safari manda com `inputType` vazio); a MDN diz que "pode ou não" disparar, conforme o navegador: https://github.com/w3c/editing/issues/200 , https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand
- Isso bate com o que o próprio código do Zap já anota em `packages/extension/src/draft.ts`.
- **O que uma página consegue notar:** um `input` confiável **sem** `beforeinput` e **sem** teclas antes não acontece em digitação real. Acontece em outros casos legítimos (extensões de expansão de texto, corretores, alguns preenchimentos), então é um padrão "de extensão", não de robô, mas é distinguível. No Zap, a busca de contatos (`contact.ts`) cerca cada caractere com `keydown`/`keyup` sintéticos (`isTrusted: false`) e um `input` confiável no meio; essa mistura de confiável e não confiável para a mesma "tecla" é um padrão que teclado nenhum produz (https://blog.crawlex.net/blog/synthesizing-human-input-events/). Já os `beforeinput` sintéticos de quebra de linha e de apagar (`draft.ts`) e o Enter do envio (`send.ts`) são `isTrusted: false`.
- Teste local sugerido (barato, sem tocar no WhatsApp): uma página `file://` com um `contenteditable`, ouvindo `keydown`, `beforeinput`, `input`, `keyup` e registrando `type`, `inputType` e `isTrusted`, acionada pelo mesmo content script. Confirma no Chrome do usuário o que as fontes dizem.

---

## 3. Alternativas para gerar entrada confiável

### 3a. `chrome.debugger` + CDP (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `Input.insertText`)
- **Confiança dos eventos [Confirmado/relato concordante]:** eventos do domínio Input entram pelo pipeline de entrada do navegador, então chegam com `isTrusted: true` e a sequência completa (`pointerdown`/`mousedown`/`pointerup`/`mouseup`/`click`; `keydown`→`keypress`→`beforeinput`→`input`→`keyup`). `Input.insertText` (experimental, "emula inserir texto que não vem de tecla", como IME/emoji) gera `beforeinput` + `input` confiáveis sem teclas. Fontes: https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Input.pdl , https://blog.crawlex.net/blog/synthesizing-human-input-events/ , https://scrapepass.com/blog/behavioral-biometrics , https://github.com/wqty123/dsh-browser/issues/444
- **Barra "X começou a depurar este navegador" [Confirmado]:** aparece em **todas as janelas do perfil** enquanto houver sessão; o usuário só a fecha com "Cancelar", que desanexa o depurador; some ~5 s depois do último detach. Fonte oficial: https://developer.chrome.com/docs/extensions/reference/api/debugger ; detalhes: https://github.com/agent-labs-dev/fastbrowse/issues/787 . A barra é interface do navegador, **não** é visível para a página.
- **`--silent-debugger-extension-api` [Relato, aparentemente ainda funciona]:** sem notícia de remoção; projetos de 2026 ainda o usam (https://github.com/thelabcorner/chrome-silent-debugger , https://github.com/anthropics/claude-code/issues/69287 , fastbrowse #787 citando Chrome 157/159). Ressalvas: é global (silencia todas as extensões com `debugger`, o que tira um aviso de segurança), precisa estar em todo atalho/handler do Chrome e o Chrome às vezes recria atalhos em atualizações. Pedido de opção por extensão segue aberto: https://issues.chromium.org/issues/40815062 . A alternativa sem barra é instalação forçada por política, que no Windows não gerenciado só vale para itens da Web Store e deixa o navegador "gerenciado".
- **Chrome 155 [Relato]:** endureceu `chrome.debugger.attach` em navegadores **gerenciados** por política e foi revertido em novembro/2026; navegadores pessoais não mudaram: https://piunikaweb.com/2026/11/05/google-rolls-back-chrome-155-extension-debugger-policy/
- **Detectabilidade pela página:**
  - O vazamento do `Runtime.enable` está fechado no V8 (M137+) e, de todo modo, **não é acionado se a extensão só usar o domínio Input** (não habilitar Runtime, Console, Debugger, Page). **[Confirmado para a técnica clássica; Desconhecido para sondas futuras]**.
  - Sinais nos próprios eventos de CDP: historicamente `screenX/screenY` iguais a `clientX/clientY` (corrigido no Chromium, issue 40280325) ou zerados em outras ferramentas (https://github.com/lexmount/moli/issues/2070); `pressure` 0 num `pointerdown` de mouse se não se passar `force` (a especificação de Pointer Events pede 0.5 com botão pressionado) (https://github.com/cdpdriver/zendriver/issues/268); `movementX/Y` zerados, sem eventos coalescidos. **[Relato]**
  - O que sobra é comportamento: trajetória e velocidade do mouse, intervalos entre teclas, ausência de movimento antes do clique. **[Relato, consenso entre fornecedores de antibot]**
- **UX e confiabilidade:** permissão `debugger` mostra aviso forte na instalação ("ler e alterar todos os dados..."); a barra incomoda e, se o usuário clicar em Cancelar, a ação falha no meio (tratar `onDetach` / `canceled_by_user`); abrir o DevTools na aba desanexa. Anexar só durante cada ação e desanexar logo reduz o tempo de barra, mas ela pisca a cada ação. É o caminho usado pelo Claude in Chrome.
- **Risco principal:** troca um sinal *hipotético* (`isTrusted`) por um custo *certo* (barra visível ou flag global que enfraquece a segurança do Chrome, permissão poderosa) e por uma superfície de detecção de CDP que hoje parece fechada, mas é um jogo de gato e rato.

### 3b. Native messaging + entrada do Windows (SendInput, UI Automation)
- **SendInput [Confirmado]:** injeta no fluxo de entrada do sistema; vai para a **janela em primeiro plano**; sujeito a UIPI (só para processos de integridade igual ou menor). Para a página é indistinguível de teclado/mouse real (o flag `LLKHF_INJECTED`/`LLMHF_INJECTED` só é visível a ganchos de baixo nível do Windows, não ao JavaScript). https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput
- **Custos:** exige trazer o Chrome para frente (`SetForegroundWindow` tem restrições de roubo de foco), mexe no cursor real e no teclado do usuário, conflita com o que ele estiver fazendo, quebra com tela bloqueada, outra janela por cima, DPI/escala e layouts de teclado; o Chromium ignora `PostMessage` de teclas em janela de fundo (https://github.com/Fxuemis/computer-use). Precisa de um executável no Windows (a bridge está no WSL) registrado como host de native messaging.
- **UI Automation:** com acessibilidade ativa, o Chrome expõe `Invoke`/`DoDefaultAction` (https://chromium.googlesource.com/chromium/src/+/main/docs/accessibility/overview.md , https://www.autohotkey.com/boards/viewtopic.php?f=6&t=104999). **[Desconhecido]** se o clique gerado assim chega como `isTrusted: true` e com quais coordenadas; para texto em `contenteditable` (Lexical) não há caminho confiável conhecido via UIA. Também liga a árvore de acessibilidade inteira do renderer (custo de desempenho).
- **Risco principal:** experiência ruim e frágil (rouba foco e cursor), o que contradiz "trabalhar enquanto o usuário usa o computador"; ganho de indetectabilidade só no nível do evento, o comportamento continua sendo o sinal.

### 3c. Outras abordagens
- **`chrome.input.ime` [Confirmado]:** só ChromeOS; descontinuado em Windows/Linux desde 2020. Descartar. https://chromeos.dev/en/posts/chrome-input-ime-deprecation
- **`execCommand('paste')` com permissão `clipboardRead` [Relato com teste publicado]:** a partir do mundo isolado da extensão, gera um `paste` **confiável** com o conteúdo real da área de transferência, como Ctrl+V; o Lexical trata colagem. https://github.com/GaurangTandon/influence-text-editors , https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Interact_with_the_clipboard . Custos: sobrescreve a área de transferência do usuário (dá para salvar e restaurar, com risco de corrida), `execCommand` é obsoleto, nova permissão. Colar uma mensagem inteira não parece digitação, mas é um gesto humano comum.
- **`ClipboardEvent`/`InputEvent` sintéticos:** `isTrusted: false`, sem ganho.
- **`element.focus()` [Confirmado]:** os eventos `focus`/`focusin` gerados são confiáveis (https://www.w3.org/Bugs/Public/show_bug.cgi?id=25504). Usar foco programático em vez de clique sintético quando bastar.
- **Deixar o gesto final para o usuário:** para o envio, a única ação de risco real, o usuário aprova no painel; uma variante é o Zap deixar a conversa aberta e o rascunho pronto e o próprio usuário apertar Enter na janela do WhatsApp. Zero eventos sintéticos no envio, ao custo de ele precisar ir até a janela.

### 3d. Deixar eventos sintéticos menos distinguíveis
O que dá para fazer com `dispatchEvent`:
- Sequência completa e coerente: `pointerover`→`pointerenter`→`mouseover`→`mouseenter`→vários `pointermove`/`mousemove`→`pointerdown`→`mousedown`→(`focus`)→`pointerup`→`mouseup`→`click`, com `clientX/Y` dentro do elemento, `screenX/Y` = `clientX/Y` + posição da janela (`window.screenX` + borda), `pointerId: 1`, `isPrimary: true`, `pointerType: 'mouse'`, `button`/`buttons` corretos, `detail: 1` no click, `pressure: 0.5` com botão pressionado e 0 sem, `view: window`.
- `sourceCapabilities`: no Chrome é `null` em eventos sem dispositivo; a especificação do WICG põe `sourceCapabilities` no dicionário `UIEventInit`, então dá para passar `new InputDeviceCapabilities({firesTouchEvents: false})` (https://wicg.github.io/input-device-capabilities/). Confirmar no teste local.
- Ritmo humano: intervalos com distribuição parecida com a humana (não uniforme), pausas, movimento antes do clique.

O que a página **ainda** detecta, com certeza: `isTrusted` (um bit, não falsificável por script), a ausência de `movementX/Y` coerente e de eventos coalescidos (`getCoalescedEvents()` vazio), `input` sem `beforeinput`/tecla no `execCommand`, e a mistura confiável/não confiável numa mesma tecla. Polir os campos só ajuda contra checagens ingênuas; contra quem lê `isTrusted`, nada muda.

---

## 4. Recomendação para o Zap (em ordem)

1. **Manter a abordagem atual (content script + `dispatchEvent` + `execCommand`) e investir no comportamento.** É o que a evidência pública aponta como sinal de banimento: volume, ritmo, contatos novos, denúncias. O Zap já tem limite de ritmo, aprovação humana, nada de envio em massa nem de mensagem para desconhecidos. Somar: tetos diários conservadores, envio só em conversas já existentes (ou contatos salvos, como já é), nunca texto idêntico em sequência, nada de rodar 24 h com cadência regular. Melhorias baratas nos eventos: sequência completa com coordenadas coerentes (3d); usar `focus()` em vez de clique quando bastar; evitar `keydown`/`keyup` sintéticos em volta do `execCommand` (a mistura confiável/não confiável é pior que só o `input`), avaliando se a busca de contatos funciona sem eles. **Risco principal:** se o WhatsApp passar a registrar `isTrusted` em telemetria, todo evento do Zap é marcável; hoje isso é desconhecido, não provável nem improvável.
2. **Para o envio (a ação de maior risco), oferecer "o usuário aperta Enter".** O Zap deixa conversa aberta e rascunho pronto; o gesto que efetivamente envia é humano e confiável. Pode ser um modo opcional ao lado do envio pelo painel. **Risco principal:** atrito de UX (o usuário precisa ir até a janela do WhatsApp), o que reduz a utilidade da fila de envios.
3. **`chrome.debugger` só com o domínio Input, anexado por ação e desanexado logo, como modo opcional (desligado por padrão).** Dá eventos confiáveis e sequência real; nunca habilitar Runtime/Console/Debugger/Page; passar `force: 0.5` no clique e movimentos intermediários. **Risco principal:** a barra de depuração em todas as janelas (ou a flag global `--silent-debugger-extension-api`, que tira um aviso de segurança do Chrome inteiro), a permissão `debugger` muito poderosa numa extensão que fala com uma ponte local, e detecção de CDP como alvo móvel.
4. **`execCommand('paste')` com `clipboardRead` para textos longos.** Gera `paste` confiável que o Lexical aceita. **Risco principal:** mexe na área de transferência do usuário (perda do que ele copiou se a restauração falhar) e depende de API obsoleta.
5. **Native messaging + SendInput no Windows, só se tudo acima falhar.** Entrada indistinguível no nível do evento. **Risco principal:** rouba foco e cursor, conflita com o uso normal do computador e é frágil; não resolve o sinal comportamental.
6. **Descartar:** `chrome.input.ime` (não existe no Windows) e `ClipboardEvent`/`InputEvent` sintéticos (sem ganho).

Próximo passo concreto e barato: o teste local da seção 2 (página `file://` com `contenteditable`) para confirmar no Chrome do usuário a confiabilidade de `input` no `execCommand`, `paste` com `clipboardRead`, `focus()` e se `sourceCapabilities` pode ser passado no construtor.

---

## Fontes principais
- WhatsApp, apps não oficiais: https://faq.whatsapp.com/1217634902127718/
- WhatsApp, aparelhos conectados: https://faq.whatsapp.com/378279804439436/
- WhatsApp, envio automático/em massa: https://faq.whatsapp.com/5957850900902049/
- WaBetaInfo, aviso para clientes Web não oficiais: https://wabetainfo.com/whatsapp-is-testing-a-safety-warning-for-unofficial-web-clients/
- Malwarebytes/Socket, 131 extensões: https://www.malwarebytes.com/blog/news/2025/10/over-100-chrome-extensions-break-whatsapps-anti-spam-rules
- Chrome, API debugger: https://developer.chrome.com/docs/extensions/reference/api/debugger
- CDP, domínio Input: https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Input.pdl
- Vazamento Runtime.enable e correção no V8: https://blog.crawlex.net/blog/detecting-cdp-runtime-enable/
- Sinais de entrada sintética: https://blog.crawlex.net/blog/synthesizing-human-input-events/
- execCommand no Chrome: https://github.com/ryanbrunner/gloss/pull/19 , https://github.com/usuallygabo/blasito/issues/21 , https://github.com/asstronut/type-right/issues/53
- Colagem confiável via extensão: https://github.com/GaurangTandon/influence-text-editors
- Barra de depuração e flag: https://github.com/agent-labs-dev/fastbrowse/issues/787 , https://github.com/thelabcorner/chrome-silent-debugger
- SendInput: https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput
- chrome.input.ime descontinuado: https://chromeos.dev/en/posts/chrome-input-ime-deprecation
- Precedente LinkedIn: https://leopoletto.dev/blog/linkedin-chrome-extension-probing/
