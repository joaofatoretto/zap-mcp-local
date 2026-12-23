import { build } from 'esbuild';
import { BUILD_DEFINE, writeStamped } from '../../scripts/stamp-build.mjs';

const { outputFiles } = await build({
  entryPoints: { index: 'src/index.ts', report: 'src/report-main.ts', chrome: 'src/chrome-main.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*'],
  sourcemap: true,
  logLevel: 'info',
  define: BUILD_DEFINE,
  write: false,
});
writeStamped(outputFiles, 'index.js', '');
