import { build } from 'esbuild';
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

/** O pedido de recarga (packages/bridge/src/reloadclient.ts, com testes), compilado na hora: nada a mais em dist/. */
async function reload() {
  const configDir = process.env.ZAP_CONFIG_DIR || join(homedir(), '.config', 'zap');
  let token = '';
  try {
    token = readFileSync(join(configDir, 'token'), 'utf8').trim();
  } catch {
    // sem token
  }
  if (token === '') return { kind: 'manual', why: 'sem token em ' + configDir };
  const { outputFiles } = await build({
    entryPoints: ['../bridge/src/reloadclient.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node24', write: false, logLevel: 'error',
  });
  const { reloadViaBridge } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  return reloadViaBridge({ port: Number(process.env.ZAP_PORT) || 47821, token, force: Boolean(process.env.ZAP_RELOAD_ANYWAY), log: console.log });
}

if (process.env.ZAP_NO_RELOAD) {
  console.log('Recarregue-a em chrome://extensions.');
} else {
  const r = await reload();
  if (r.kind === 'stay') console.log('A extensão NÃO foi recarregada (os arquivos novos já estão na pasta dela). ' + r.why);
  else if (r.kind === 'manual') console.log('Não deu para recarregar sozinho (' + r.why + '): recarregue-a em chrome://extensions e a aba do WhatsApp.');
  else {
    console.log('Extensão recarregada pela bridge; as abas do WhatsApp abertas ganham o content script novo sem recarregar a página.' +
      (r.kept?.drafts || r.kept?.sends ? ' O painel volta com ' + r.kept.drafts + ' rascunho(s) e ' + r.kept.sends + ' envio(s); os aprovados precisam ser aprovados de novo.' : ''));
  }
}
