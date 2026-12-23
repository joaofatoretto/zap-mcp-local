import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

// O bundle leva o hash de si mesmo (sessão 0.7): é assim que o MCP sabe que a bridge no ar é de um build anterior ao do disco.
const MARK = 'zap-build:' + '0'.repeat(16);

const { outputFiles } = await build({
  entryPoints: { cli: 'src/cli.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['ws'],
  sourcemap: true,
  logLevel: 'info',
  define: { __ZAP_BUILD__: JSON.stringify(MARK) },
  write: false,
});

const js = outputFiles.find((f) => f.path.endsWith('cli.js'));
if (!js || js.text.split(MARK).length < 2) throw new Error('a marca do build não está no bundle');
// O ws fica fora do bundle: a versão dele entra no hash.
const wsVersion = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('ws/package.json'), 'utf8')).version;
const id = createHash('sha256').update(js.text).update('ws@' + wsVersion).digest('hex').slice(0, 16);

mkdirSync('dist', { recursive: true });
for (const f of outputFiles) {
  // O hash tem o tamanho da marca (o sourcemap continua certo); por rename, ninguém lê ou roda um arquivo pela metade.
  const tmp = f.path + '.' + process.pid + '.tmp';
  writeFileSync(tmp, f === js ? js.text.replaceAll(MARK, 'zap-build:' + id) : f.contents);
  renameSync(tmp, f.path);
}
