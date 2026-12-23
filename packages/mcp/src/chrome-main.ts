import { resolveConfigDir, resolvePort } from '@zap/shared/node';
import { runChromeCli } from './chrome-cli';
import { BridgeClient } from './client';
import { runLauncher } from './whatsapp';

const configDir = resolveConfigDir();
process.exitCode = await runChromeCli(process.argv.slice(2), {
  // Só fala com a bridge que houver (o pnpm chrome não a sobe).
  client: new BridgeClient({ port: resolvePort(), configDir, timeoutMs: 8_000 }),
  configDir,
  launcher: (mode) => runLauncher(mode),
  now: () => Date.now(),
  print: (line) => void process.stdout.write(line + '\n'),
});
