import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

await build({
  entryPoints: { background: 'src/background.ts', content: 'src/content.ts', options: 'src/options.ts', panel: 'src/panel.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome120',
  sourcemap: false,
  logLevel: 'info',
});

cpSync('manifest.json', 'dist/manifest.json');
cpSync('options.html', 'dist/options.html');
cpSync('panel.html', 'dist/panel.html');
