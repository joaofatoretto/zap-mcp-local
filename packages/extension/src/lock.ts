// Uma operação por aba de cada vez: list_chats, open_chat, read_messages, os rascunhos (type_draft, clear_draft), o mark_unread, a
// citação (quote_message, cancel_quote) e o download de mensagem de voz (download_audio, sessão 5.2) rolam, clicam e digitam na
// mesma página.
import { ErrorCode } from '@zap/shared';
import type { ProtocolError } from '@zap/shared';

let busy = false;

export type BusyError = { ok: false; error: ProtocolError };

/** Roda fn sozinha; se outra operação já estiver rodando nesta aba, devolve BUSY sem rodar nada. */
export async function exclusive<T>(fn: () => Promise<T>): Promise<T | BusyError> {
  if (busy) {
    return {
      ok: false,
      error: { code: ErrorCode.BUSY, message: 'Outra operação (list_chats, open_chat, read_messages, um rascunho, mark_unread, uma citação ou um download de mensagem de voz) ainda está rodando nesta aba; tente de novo em alguns segundos.' },
    };
  }
  busy = true;
  try {
    return await fn();
  } finally {
    busy = false;
  }
}
