import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { BUILD_DEFINE, writeStamped } from '../../scripts/stamp-build.mjs';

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
  define: BUILD_DEFINE,
  write: false,
});

// O ws fica fora do bundle: a versão dele entra no hash.
const wsVersion = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('ws/package.json'), 'utf8')).version;
writeStamped(outputFiles, 'cli.js', 'ws@' + wsVersion);
