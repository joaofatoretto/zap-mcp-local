import { resolveConfigDir, resolvePort } from '@zap/shared/node';
import { BridgeSupervisor } from './bridgeup';
import { runChromeCli } from './chrome-cli';
import { BridgeClient } from './client';
import { runLauncher, zapRepoRoot } from './whatsapp';

const configDir = resolveConfigDir();
const port = resolvePort();
process.exitCode = await runChromeCli(process.argv.slice(2), {
  // Só fala com a bridge que houver, depois de ela provar quem é (nunca manda o token a outro programa na porta); não a sobe nem reinicia.
  client: new BridgeClient({ port, configDir, timeoutMs: 8_000, supervisor: new BridgeSupervisor({ port, configDir, root: zapRepoRoot(), autostart: false }) }),
  configDir,
  launcher: (mode) => runLauncher(mode),
  now: () => Date.now(),
  print: (line) => void process.stdout.write(line + '\n'),
});
