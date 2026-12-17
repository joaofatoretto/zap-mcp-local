// Fixture sintética parecida com o WhatsApp Web. Nomes, números e mensagens são todos inventados.
export const SECRETS = [
  'Fulana', 'Beltrano', 'Ciclana', 'Teste', 'Silva',
  '5511900000001', '5511900000002', '900000001', '90000-0001',
  'rascunho', 'segredo', 'consulta', 'dentista', 'quinta', 'Obrigada', 'tudo bem', 'bom dia',
  '21:35', '08:10', '3EB0AAA1', 'XYZ123', 'fulana@exemplo.com',
];

const row = (n: number, name: string, phone: string, preview: string, time: string, unread: number) => `
  <div role="row" aria-rowindex="${n}" class="row-x a1">
    <div role="gridcell" tabindex="-1" aria-colindex="1" data-id="false_${phone}@c.us_3EB0AAA${n}" class="cell-x">
      <div class="avatar-x"><img src="blob:https://web.whatsapp.com/aaaa-bbbb-${n}" alt="Foto de ${name}" class="img-x"></div>
      <div class="body-x">
        <span dir="auto" title="${name}" aria-label="${name}" class="name-x">${name}</span>
        <span class="time-x">${time}</span>
        <span dir="ltr" class="preview-x">${preview}</span>
        ${unread ? `<span aria-label="${unread} mensagens não lidas" class="badge-x">${unread}</span>` : '<span class="nobadge-x"></span>'}
      </div>
    </div>
  </div>`;

const msg = (n: number, inbound: boolean, text: string, time: string) => `
  <div role="row" class="msg-row">
    <div data-id="false_5511900000001@c.us_XYZ123${n}" class="message-${inbound ? 'in' : 'out'} focusable-list-item" tabindex="-1">
      <div data-pre-plain-text="[${time}, 12/3/2026] Fulana Teste: " class="copyable-text">
        <span dir="ltr" class="selectable-text">${text}</span>
        <span class="meta-x">${time}</span>
      </div>
    </div>
  </div>`;

export const FIXTURE_HTML = `
<div id="app" class="app-x1 wrapper-y2" data-testid="app-root">
  <script>window.segredo = 'segredo';</script>
  <style>.segredo { color: red }</style>
  <header class="top-x">
    <div role="button" tabindex="0" aria-label="Meu perfil" title="Perfil" class="a1 a2 a3 a4 a5 a6 a7 a8"></div>
    <button aria-label="Nova conversa" title="Nova conversa" class="btn-x"><span data-icon="new-chat-outline" class="icon-x"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M1 2L3 4"/><title>Nova conversa</title></svg></span></button>
  </header>
  <div class="side-x">
    <div contenteditable="true" role="textbox" aria-label="Pesquisar" data-tab="3" spellcheck="true" class="search-x"></div>
    <div id="pane-side" class="pane-x">
      <div role="grid" aria-label="Lista de conversas" aria-rowcount="3" tabindex="0" class="list-x">
        ${row(1, 'Fulana Teste', '5511900000001', 'Oi, tudo bem? Obrigada', '21:35', 2)}
        ${row(2, 'Beltrano Silva', '5511900000002', 'bom dia, consulta quinta', '08:10', 0)}
        ${row(3, 'Ciclana Teste', '5511900000003', 'Pode ser, dentista', 'ontem', 1)}
        ${row(4, 'Fulana Silva', '5511900000004', 'ok', 'terça', 0)}
        ${row(5, 'Beltrano Teste', '5511900000005', 'valeu', 'segunda', 0)}
      </div>
    </div>
  </div>
  <div id="main" class="main-x">
    <header class="chat-header-x">
      <div role="button" title="Dados do perfil de Fulana Teste" class="who-x">
        <span dir="auto" title="Fulana Teste" class="title-x">Fulana Teste</span>
        <span class="status-x">online</span>
      </div>
      <button aria-label="Pesquisar mensagens" title="Pesquisar" class="b-x"><span data-icon="search"></span></button>
    </header>
    <div role="application" aria-label="Lista de mensagens" class="msgs-x">
      ${msg(1, true, 'Oi, meu número é 90000-0001', '21:35')}
      ${msg(2, false, 'Obrigada! Falo com fulana@exemplo.com', '21:36')}
      ${msg(3, true, 'consulta no dentista quinta', '21:37')}
    </div>
    <footer class="footer-x">
      <button aria-label="Anexar" data-icon="plus" class="attach-x"><canvas width="10" height="10">segredo</canvas></button>
      <div contenteditable="true" role="textbox" aria-label="Digite uma mensagem para Fulana Teste" data-tab="10" spellcheck="true" class="composer-x"><p class="p-x"><span>rascunho segredo</span></p></div>
      <button aria-label="Enviar" data-icon="send" class="send-x"></button>
      <input type="text" value="segredo" placeholder="Pesquisar" class="in-x">
      <a href="https://web.whatsapp.com/send?phone=5511900000001" class="lnk-x">link</a>
      <a href="https://exemplo.com/segredo" class="lnk-y">link</a>
    </footer>
  </div>
</div>`;
