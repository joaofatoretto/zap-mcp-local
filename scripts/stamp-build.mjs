import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, sep } from 'node:path';

/**
 * O bundle leva o hash de si mesmo: é assim que o MCP sabe que a bridge no ar (sessão 0.7) ou ele próprio (sessão 4.10) é de um build
 * anterior ao do disco. O build passa BUILD_MARK em define (__ZAP_BUILD__) e write: false; readBuildId (@zap/shared/node) o lê de volta.
 */
const MARK = 'zap-build:' + '0'.repeat(16);
export const BUILD_DEFINE = { __ZAP_BUILD__: JSON.stringify(MARK) };

/** Grava os arquivos do esbuild, com o hash em name no lugar da marca. extra: o que fica fora do bundle e também conta (versões). */
export function writeStamped(outputFiles, name, extra) {
  const js = outputFiles.find((f) => f.path.endsWith(sep + name));
  if (!js || js.text.split(MARK).length < 2) throw new Error('a marca do build não está em ' + name);
  const id = createHash('sha256').update(js.text).update(extra).digest('hex').slice(0, 16);
  for (const f of outputFiles) {
    mkdirSync(dirname(f.path), { recursive: true });
    // O hash tem o tamanho da marca (o sourcemap continua certo); por rename, ninguém lê ou roda um arquivo pela metade.
    const tmp = f.path + '.' + process.pid + '.tmp';
    writeFileSync(tmp, f === js ? js.text.replaceAll(MARK, 'zap-build:' + id) : f.contents);
    renameSync(tmp, f.path);
  }
}
