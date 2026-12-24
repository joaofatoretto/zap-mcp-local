// pnpm measure:mcp (sessão 0.10): quantos caracteres o MCP do Zap ocupa no contexto do Claude, por estar conectado e em cada resposta típica.
// Mostra só tamanhos, nunca textos; os dados são inventados (test/sizes.ts). --json: o mesmo em JSON, para comparar duas medições.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = fileURLToPath(new URL('.', import.meta.url));
// Como nos testes: porta em que ninguém escuta, pasta de configuração temporária e nenhuma bridge.
const configDir = mkdtempSync(join(tmpdir(), 'zap-measure-'));
Object.assign(process.env, { ZAP_PORT: '1', ZAP_CONFIG_DIR: configDir, ZAP_BRIDGE_AUTOSTART: 'off' });
// Dentro de node_modules para achar o SDK, que fica fora do bundle.
const cache = join(here, 'node_modules', '.cache');
mkdirSync(cache, { recursive: true });
const outfile = join(cache, 'zap-sizes-' + process.pid + '.mjs');
let sizes;
let responses;
let mod;
try {
  await build({
    entryPoints: [join(here, 'test', 'sizes.ts')], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node24',
    external: ['@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*'], logLevel: 'error',
  });
  mod = await import(pathToFileURL(outfile).href);
  sizes = await mod.textSizes();
  responses = await mod.responseSizes();
} finally {
  rmSync(outfile, { force: true });
  rmSync(configDir, { recursive: true, force: true });
}

const connected = mod.connectedSizes(sizes);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ...sizes, connected, responses }, null, 2));
} else {
  const limit = mod.CLAUDE_CODE_TEXT_LIMIT;
  const row = (name, ...cols) => console.log(name.padEnd(38) + cols.map((c) => String(c).padStart(12)).join(''));
  const cut = (n) => (n > limit ? '  cortado em ' + limit : '');
  console.log('Tamanhos em caracteres.\n\nInstruções gerais: ' + sizes.instructions + cut(sizes.instructions) + '\n');
  row('Tool', 'descrição', 'parâmetros', 'soma');
  for (const t of [...sizes.tools].sort((a, b) => b.description + b.parameters - a.description - a.parameters)) {
    row(t.name + cut(t.description), t.description, t.parameters, t.description + t.parameters);
  }
  const sum = (key) => sizes.tools.reduce((n, t) => n + t[key], 0);
  row(sizes.tools.length + ' tools', sum('description'), sum('parameters'), sum('description') + sum('parameters'));
  console.log('\nPor estar conectado:');
  row('Cliente que adia as tools', connected.deferred);
  row('Cliente que carrega tudo', connected.loaded);
  console.log('');
  row('Resposta típica (dados inventados)', 'total', 'avisos');
  for (const r of responses) row(r.name, r.total, r.notes);
}
