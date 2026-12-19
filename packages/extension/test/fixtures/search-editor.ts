// Editor falso para os testes da pesquisa (sessão 1.6): o jsdom não tem document.execCommand.
import type { SearchEditor } from '../../src/search';

/** O que o execCommand faria: insere no foco atual (só se for um input), na seleção, e avisa com um evento input. */
export function fakeEditor(doc: Document, onInsert?: (n: number) => void): SearchEditor & { inserted: string[] } {
  const inserted: string[] = [];
  const apply = (text: string): boolean => {
    const el = doc.activeElement;
    if (!(el instanceof HTMLInputElement)) return false;
    const s = el.selectionStart ?? el.value.length;
    const e = el.selectionEnd ?? s;
    el.value = el.value.slice(0, s) + text + el.value.slice(e);
    el.setSelectionRange(s + text.length, s + text.length);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  return {
    inserted,
    insertText(t) {
      inserted.push(t);
      const ok = apply(t);
      onInsert?.(inserted.length);
      return ok;
    },
    delete: () => apply(''),
  };
}
