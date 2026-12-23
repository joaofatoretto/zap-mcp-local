// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { CONTENT_TYPE_DRAFT } from '../src/logic';

const answerTypeDraft = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true })));
vi.mock('../src/draft', async (original) => ({ ...(await original<object>()), answerTypeDraft }));

it('a digitação sabe quando a extensão se recarregou e deixou este content script para trás (sessão 4.10)', async () => {
  let listener!: (m: unknown, s: unknown, reply: (r: unknown) => void) => boolean;
  const runtime: { id?: string; onMessage: object; sendMessage: () => Promise<void> } = {
    id: 'abc', onMessage: { addListener: (f: typeof listener) => { listener = f; } }, sendMessage: async () => {},
  };
  vi.stubGlobal('chrome', { runtime });
  await import('../src/content');
  await new Promise((r) => listener({ type: CONTENT_TYPE_DRAFT, params: { chat: 'Fulana', text: 'oi' } }, {}, r));
  const orphaned = answerTypeDraft.mock.calls[0]![3] as () => boolean;
  expect(orphaned()).toBe(false);
  // O Chrome tira o id do chrome.runtime de um content script sem extensão.
  delete runtime.id;
  expect(orphaned()).toBe(true);
  vi.unstubAllGlobals();
});
