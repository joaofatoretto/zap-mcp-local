import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

/** %USERPROFILE%\zap-extension do Windows, visto do WSL (ou ZAP_WIN_DEST, se definido). */
function defaultDest() {
  try {
    const profile = execFileSync('cmd.exe', ['/c', 'echo %USERPROFILE%'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const linux = execFileSync('wslpath', ['-u', profile], { encoding: 'utf8' }).trim();
    return { linux: join(linux, 'zap-extension'), windows: profile + '\\zap-extension' };
  } catch {
    throw new Error('Não achei o perfil do Windows (rode no WSL ou defina ZAP_WIN_DEST com o caminho de destino).');
  }
}

const target = process.env.ZAP_WIN_DEST ? { linux: process.env.ZAP_WIN_DEST, windows: process.env.ZAP_WIN_DEST } : defaultDest();
const dest = target.linux;
if (!existsSync('dist/manifest.json')) throw new Error('dist/ não existe; rode o build antes.');

function isZapExtensionDir(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).name === 'Zap';
  } catch {
    return false;
  }
}

// Só apaga o destino se for claramente nosso (ou se estiver vazio / não existir).
if (existsSync(dest)) {
  const empty = readdirSync(dest).length === 0;
  if (!empty && basename(dest) !== 'zap-extension' && !isZapExtensionDir(dest)) {
    throw new Error('Recusando apagar ' + dest + ': não se chama zap-extension e não tem manifest.json da Zap.');
  }
}
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync('dist', dest, { recursive: true });
console.log('Extensão copiada para ' + dest + ' (' + target.windows + ').');

/** Enquanto um aceite ou um envio está em andamento, a extensão recusa se recarregar (BUSY): tenta de novo por este tempo. */
const BUSY_RETRY_MS = 5_000;
const BUSY_GIVE_UP_MS = 3 * 60_000;

/**
 * Pede à extensão (pela bridge) que se recarregue: ela relê os arquivos copiados e injeta o content script novo nas abas
 * do WhatsApp já abertas. A fila do painel atravessa a recarga selada na memória da bridge (sessão 4.10). Devolve o que ela guardou
 * (kept), ou o motivo de não ter recarregado.
 */
async function reloadViaBridge() {
  const configDir = process.env.ZAP_CONFIG_DIR || join(homedir(), '.config', 'zap');
  const port = Number(process.env.ZAP_PORT) || 47821;
  let token;
  try {
    token = readFileSync(join(configDir, 'token'), 'utf8').trim();
  } catch {
    return 'sem token em ' + configDir;
  }
  const ask = async () => {
    const res = await fetch('http://127.0.0.1:' + port + '/rpc', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'reload_extension', ...(process.env.ZAP_RELOAD_ANYWAY ? { params: { force: true } } : {}) }),
      signal: AbortSignal.timeout(20_000),
    });
    return res.json();
  };
  try {
    let body = await ask();
    const giveUp = Date.now() + BUSY_GIVE_UP_MS;
    while (!body.ok && body.error.code === 'BUSY' && Date.now() < giveUp) {
      console.log('Há um aceite, um envio ou outra ação em andamento; tento de novo em alguns segundos.');
      await new Promise((r) => setTimeout(r, BUSY_RETRY_MS));
      body = await ask();
    }
    if (body.ok) return { kept: body.result?.kept };
    if (body.error.code === 'QUEUE_NOT_KEPT') {
      return { stay: body.error.message + ' Envie ou descarte o que está no painel e rode de novo, ou rode com ZAP_RELOAD_ANYWAY=1 para recarregar e perder a fila. (Recarregar à mão também a perde.)' };
    }
    if (body.error.code === 'BUSY') return { stay: 'A extensão continua ocupada com um aceite, um envio ou outra ação: rode de novo quando terminar.' };
    return body.error.code === 'UNKNOWN_METHOD' ? 'a versão carregada no Chrome ainda não sabe se recarregar' : body.error.code;
  } catch {
    return 'bridge fora do ar (pnpm bridge)';
  }
}

if (process.env.ZAP_NO_RELOAD) {
  console.log('Recarregue-a em chrome://extensions.');
} else {
  const r = await reloadViaBridge();
  console.log(typeof r === 'object' && r.stay !== undefined
    ? 'A extensão NÃO foi recarregada (os arquivos novos já estão na pasta dela). ' + r.stay
    : typeof r !== 'string'
    ? 'Extensão recarregada pela bridge; as abas do WhatsApp abertas ganham o content script novo sem recarregar a página.' +
      (r.kept?.drafts || r.kept?.sends ? ' O painel volta com ' + r.kept.drafts + ' rascunho(s) e ' + r.kept.sends + ' envio(s); os aprovados precisam ser aprovados de novo.' : '')
    : 'Não deu para recarregar sozinho (' + r + '): recarregue-a em chrome://extensions e a aba do WhatsApp.');
}
