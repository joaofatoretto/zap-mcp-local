// Sonda pelo DevTools Protocol no Chrome do Zap: SÓ DESENVOLVIMENTO (regras em README.md, nesta pasta). Nada do produto importa este
// arquivo (há um teste). Protocolo cru, pelo WebSocket do próprio Node: sem Playwright, que emula a página e troca o tema dela.
//
// Roda no Node do WINDOWS: o WSL não alcança a porta do Chrome em localhost. Do WSL, a partir de /mnt/c:
//   node.exe "$(wslpath -w scripts/dev/cdp.mjs)" status
// Um script de sonda (no scratchpad, nunca no repositório) importa connect() deste arquivo por URL file:// do Windows.
import { pathToFileURL } from 'node:url';

export const DEFAULT_PORT = 9333;
export const WHATSAPP = 'https://web.whatsapp.com/';
const TIMEOUT_MS = 30_000;

/** Domínios que mudam a página para quem a usa (tema, tamanho, foco, rede): nunca. */
const FORBIDDEN = /^(Emulation|Network|Fetch|Storage|Security|ServiceWorker|Browser)\.|^Page\.(navigate|reload|close|crash|setDocumentContent|addScriptToEvaluateOnNewDocument|bringToFront)|^Target\.(createTarget|closeTarget|createBrowserContext)|^DOM\.set|^CSS\.set/;

let used = false;

/**
 * Liga-se à única aba cujo endereço começa com match (padrão: o WhatsApp Web). Uma conexão por execução: uma segunda chamada falha.
 * Sempre termine com close(). Os erros nunca trazem o conteúdo da página.
 */
export async function connect({ port = DEFAULT_PORT, match = WHATSAPP } = {}) {
  if (used) throw new Error('uma conexão por execução: reuse a que já existe');
  used = true;
  const { ws, send } = await open(port);
  let sid;
  try {
    const pages = await pagesOf(send, match);
    if (pages.length !== 1) throw new Error('esperava uma aba em ' + match + ', achei ' + pages.length);
    sid = (await send('Target.attachToTarget', { targetId: pages[0].targetId, flatten: true })).sessionId;
  } catch (err) {
    ws.close();
    throw err;
  }
  const call = (method, params) => send(method, params, sid);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Avalia uma expressão na página e devolve o valor. Leia só estrutura e contagens; o que voltar pode ser conteúdo: não imprima. */
  const ev = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    // A descrição da exceção pode citar texto da página: só o nome do erro.
    if (r.exceptionDetails) throw new Error('erro na página: ' + (r.exceptionDetails.exception?.className ?? 'desconhecido'));
    return r.result?.value;
  };
  const clickAt = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await call('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  };
  /** Clica no meio do elemento que a expressão devolve (document.querySelector(...), por exemplo). */
  const click = async (elementExpression) => {
    const p = await ev('(() => { const e = ' + elementExpression + '; if (!e) return null; e.scrollIntoView({ block: "center" }); ' +
      'const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()');
    if (!p) throw new Error('elemento não encontrado');
    await clickAt(p.x, p.y);
  };
  const type = async (text, delayMs = 70) => {
    for (const ch of text) {
      await call('Input.insertText', { text: ch });
      await sleep(delayMs);
    }
  };
  const key = async (name, code, vk, modifiers = 0) => {
    for (const kind of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type: kind, key: name, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const selectAllDelete = async () => {
    await key('a', 'KeyA', 65, 2);
    await key('Backspace', 'Backspace', 8);
  };
  return { send: call, ev, sleep, click, clickAt, type, key, selectAllDelete, close: () => ws.close() };
}

const pagesOf = async (send, match) => (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page' && t.url.startsWith(match));

/** Abre o WebSocket do navegador (só em 127.0.0.1) e devolve send, com prazo e a recusa dos métodos proibidos. */
async function open(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('porta inválida');
  let version;
  try {
    version = await (await fetch('http://127.0.0.1:' + port + '/json/version', { signal: AbortSignal.timeout(5_000), redirect: 'error' })).json();
  } catch {
    throw new Error('ninguém responde na porta de depuração ' + port + ' (abra o Chrome do Zap com pnpm dev:chrome e rode isto no node.exe do Windows)');
  }
  const url = new URL(version.webSocketDebuggerUrl);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || Number(url.port) !== port) throw new Error('endereço de depuração inesperado');
  const ws = new WebSocket(url);
  const pending = new Map();
  let nextId = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    pending.get(m.id)?.(m);
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('a conexão de depuração falhou'));
  });
  ws.onclose = () => {
    for (const settle of [...pending.values()]) settle({ error: { message: 'a conexão fechou' } });
  };
  const send = (method, params = {}, sessionId) => {
    if (FORBIDDEN.test(method)) return Promise.reject(new Error(method + ' não é permitido na sonda (veja scripts/dev/README.md)'));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => settle({ error: { message: 'sem resposta em ' + TIMEOUT_MS / 1000 + ' s' } }), TIMEOUT_MS);
      const settle = (m) => {
        clearTimeout(timer);
        pending.delete(id);
        if (m.error) reject(new Error(method + ': ' + m.error.message));
        else resolve(m.result);
      };
      pending.set(id, settle);
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  };
  return { ws, send, version };
}

/** status: a porta responde? há uma aba do WhatsApp? Só contagens; não se liga à página. */
async function status(port) {
  const { ws, send, version } = await open(port);
  try {
    const n = (await pagesOf(send, WHATSAPP)).length;
    console.log(JSON.stringify({ port, browser: version.Browser, whatsappTabs: n }));
  } finally {
    ws.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, port] = process.argv.slice(2);
  if (command !== 'status') {
    console.error('uso: node.exe cdp.mjs status [porta]');
    process.exitCode = 2;
  } else {
    await status(port === undefined ? DEFAULT_PORT : Number(port)).catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    });
  }
}
