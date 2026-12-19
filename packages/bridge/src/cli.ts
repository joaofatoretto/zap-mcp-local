import { EXTENSION_ID } from '@zap/shared';
import type { RateLimits } from '@zap/shared';
import { resolveConfigDir, resolvePort, resolveRateLimits, tokenPath } from '@zap/shared/node';
import { createBridge } from './server';

let port: number;
let rateLimit: RateLimits;
try {
  port = resolvePort();
  rateLimit = resolveRateLimits();
} catch (err) {
  console.error('[zap-bridge] configuração inválida: ' + (err as Error).message);
  process.exit(1);
}

const configDir = resolveConfigDir();
const extensionId = process.env.ZAP_EXTENSION_ID || EXTENSION_ID;
const bridge = createBridge({
  port,
  configDir,
  extensionId,
  rateLimit,
  logger: (m) => console.error('[zap-bridge] ' + m),
});

try {
  const bound = await bridge.listen();
  console.error('[zap-bridge] ouvindo em 127.0.0.1:' + bound);
  console.error('[zap-bridge] token em ' + tokenPath(configDir) + ' (cole na página de opções da extensão)');
  console.error('[zap-bridge] log de auditoria em ' + bridge.auditPath + ' (fora do repositório; nunca versionar nem compartilhar)');
  console.error(
    '[zap-bridge] limite de ritmo: ' + bridge.rateLimits.perMinute + ' ações por minuto e ' + bridge.rateLimits.perHour +
      ' por hora (ZAP_RATE_PER_MINUTE, ZAP_RATE_PER_HOUR)',
  );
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
