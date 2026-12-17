import { EXTENSION_ID } from '@zap/shared';
import { resolveConfigDir, resolvePort, tokenPath } from '@zap/shared/node';
import { createBridge } from './server';

const configDir = resolveConfigDir();
const extensionId = process.env.ZAP_EXTENSION_ID || EXTENSION_ID;
const bridge = createBridge({
  port: resolvePort(),
  configDir,
  extensionId,
  logger: (m) => console.error('[zap-bridge] ' + m),
});

try {
  const port = await bridge.listen();
  console.error('[zap-bridge] ouvindo em 127.0.0.1:' + port);
  console.error('[zap-bridge] token em ' + tokenPath(configDir) + ' (cole na página de opções da extensão)');
} catch (err) {
  const code = (err as NodeJS.ErrnoException).code;
  console.error(
    code === 'EADDRINUSE'
      ? '[zap-bridge] porta em uso; a bridge já está rodando? (use ZAP_PORT para outra porta)'
      : '[zap-bridge] falha ao iniciar: ' + (err as Error).message,
  );
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void bridge.close().finally(() => process.exit(0));
  });
}
