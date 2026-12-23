// A tecla Backspace da digitação (sessão 2.7): o único lugar da extensão que a aperta, e só ela. Serve para uma coisa: desfazer, no modo
// literal do type_draft, a troca de um emoticon por emoji que o WhatsApp Web acabou de fazer na caixa, como uma pessoa faz. Medido ao vivo
// em 2026-12-22 (docs/dom-map.md, "Emoticons no compositor"): um keydown/keyup sintético de Backspace logo depois da troca traz o emoticon
// de volta (o editor trata o keydown); o beforeinput deleteContentBackward apaga o emoji e NÃO o traz.
// Por que a tecla, e não o beforeinput historyUndo, que também funcionou: com o cursor recolhido, o máximo que ela tira por engano é um
// caractere, enquanto um desfazer pode levar mais do que a troca. A sessão 0.5 tirou as teclas sintéticas que CERCAVAM o insertText (uma
// tecla falsa em volta de um input do navegador para o mesmo caractere); esta é uma tecla sozinha, como o Escape dos menus.
// A tecla é fixa: nenhuma função daqui recebe qual tecla apertar, então a digitação não tem como chegar por aqui à que envia.

/** O cursor está recolhido e no fim do conteúdo da caixa (nada depois dele, nem uma imagem de emoji). */
function caretAtEnd(box: HTMLElement): boolean {
  const selection = box.ownerDocument.getSelection();
  if (!selection || selection.rangeCount !== 1 || !selection.isCollapsed) return false;
  const node = selection.focusNode;
  if (node === null || !box.contains(node)) return false;
  const rest = box.ownerDocument.createRange();
  rest.selectNodeContents(box);
  rest.setStart(node, selection.focusOffset);
  const after = rest.cloneContents();
  return after.textContent === '' && after.querySelector('img') === null;
}

/**
 * Aperta Backspace UMA vez na caixa (keydown e keyup, sem Shift, Ctrl, Alt nem Meta). false, sem disparar nada, se a caixa não tem o foco
 * ou se o cursor não está recolhido no fim dela (com uma seleção, a tecla apagaria tudo o que está selecionado). true não diz que o
 * editor fez alguma coisa: quem chama lê a caixa.
 */
export function pressBackspace(box: HTMLElement): boolean {
  const doc = box.ownerDocument;
  const active = doc.activeElement;
  if (!box.isConnected || active === null || (active !== box && !box.contains(active)) || !caretAtEnd(box)) return false;
  const win = doc.defaultView as (Window & { KeyboardEvent?: typeof KeyboardEvent }) | null;
  const K = win?.KeyboardEvent ?? KeyboardEvent;
  const init = {
    key: 'Backspace', code: 'Backspace', keyCode: 8, which: 8,
    shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
    bubbles: true, cancelable: true, composed: true,
  };
  const event = (type: 'keydown' | 'keyup'): KeyboardEvent => {
    const e = new K(type, init);
    // Navegadores que ignoram keyCode/which no init (campos antigos): o valor vai no próprio evento.
    if (e.keyCode !== 8) Object.defineProperty(e, 'keyCode', { get: () => 8 });
    if (e.which !== 8) Object.defineProperty(e, 'which', { get: () => 8 });
    return e;
  };
  box.dispatchEvent(event('keydown'));
  if (box.isConnected) box.dispatchEvent(event('keyup'));
  return true;
}
