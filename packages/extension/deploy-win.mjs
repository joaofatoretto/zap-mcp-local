import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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
console.log('Extensão copiada para ' + dest + ' (' + target.windows + '). Recarregue-a em chrome://extensions.');
