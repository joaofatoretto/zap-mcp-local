import { EXTENSION_ID } from '@zap/shared';
import type { RateLimits } from '@zap/shared';
import {
  MANAGED_FLAG, probeBridge, readBuildId, readToken, requestStop, resolveConfigDir, resolvePort, resolveRateLimits, sourceId, tokenPath,
} from '@zap/shared/node';
import { fileURLToPath } from 'node:url';
import { createBridge } from './server';

/** Posto pelo build.mjs: 'zap-build:' e o hash do próprio bundle. */
declare const __ZAP_BUILD__: string | undefined;
const cliPath = fileURLToPath(import.meta.url);
const build = typeof __ZAP_BUILD__ === 'string' ? __ZAP_BUILD__.slice('zap-build:'.length) : 'dev';
const say = (m: string): void => console.error('[zap-bridge] ' + m);

const USAGE = 'uso: cli.js [' + MANAGED_FLAG + ' | --check | --status | --stop]';
const args = process.argv.slice(2);
if (args.length > 1 || (args[0] !== undefined && ![MANAGED_FLAG, '--check', '--status', '--stop'].includes(args[0]))) {
  say(USAGE);
  process.exit(2);
}
const mode = args[0];

let port: number;
let rateLimit: RateLimits;
try {
  port = resolvePort();
  rateLimit = resolveRateLimits();
} catch (err) {
  say('configuração inválida: ' + (err as Error).message);
  process.exit(1);
}
const configDir = resolveConfigDir();

if (mode === '--check') {
  // Este build carrega e a configuração vale? (O MCP confere antes de trocar uma bridge que funciona.) Não abre a porta nem grava nada.
  process.stdout.write(build + '\n');
  process.exit(0);
}
if (mode === '--status' || mode === '--stop') process.exit(await control(mode));

/** pnpm bridge:status e pnpm bridge:stop: só falam com o que provar que é a bridge do Zap. */
async function control(what: '--status' | '--stop'): Promise<number> {
  const token = readToken(configDir);
  const p = await probeBridge(port, token);
  const where = 'porta ' + port + ': ';
  if (p.kind === 'none') {
    say(where + 'nenhuma bridge no ar.');
    return what === '--stop' ? 0 : 1;
  }
  if (p.kind !== 'zap' || token === null) {
    say(where + {
      legacy: 'uma bridge do Zap antiga (anterior à sessão 0.7), que não diz de que build é nem para por aqui: pare o processo onde ela foi subida.',
      otherToken: 'uma bridge do Zap com outro token (outra pasta de configuração?). Nada foi feito.',
      foreign: 'outro programa, não a bridge do Zap. Nada foi feito.',
      silent: 'alguém aceita a conexão e não responde. Nada foi feito.',
      zap: 'sem token para falar com ela.',
    }[p.kind]);
    return 1;
  }
  const { identity } = p;
  if (what === '--status') {
    const disk = readBuildId(cliPath);
    say(where + 'bridge do Zap no ar, subida ' + (identity.managed ? 'pelo MCP' : 'à mão') + ', build ' + identity.build + '.');
    if (identity.source !== sourceId(cliPath)) say('ela roda de outro checkout (outra pasta ou worktree).');
    else say(disk === identity.build ? 'é o build do disco.' : 'o build do disco é outro (' + disk + '): ela precisa reiniciar.');
    return 0;
  }
  const r = await requestStop(port, token, { build: identity.build, by: 'user' });
  if (r.ok) {
    say('bridge parada. Com ZAP_BRIDGE_AUTOSTART ligado (o padrão), a próxima chamada do MCP do Zap a sobe de novo.');
    return 0;
  }
  say(r.code === 'BUSY' ? 'há uma ação em andamento no WhatsApp: a bridge continua no ar. Tente de novo quando ela terminar.' : 'a bridge não parou (' + r.code + ').');
  return 1;
}

const managed = mode === MANAGED_FLAG;
const extensionId = process.env.ZAP_EXTENSION_ID || EXTENSION_ID;
const shutdown = (): void => {
  void bridge.close().finally(() => process.exit(0));
};
const bridge = createBridge({
  port,
  configDir,
  extensionId,
  rateLimit,
  logger: say,
  self: { build, source: sourceId(cliPath), managed },
  onStop: shutdown,
});

try {
  const bound = await bridge.listen();
  say('ouvindo em 127.0.0.1:' + bound + ' (build ' + build + (managed ? ', subida pelo MCP' : '') + ')');
  say('token em ' + tokenPath(configDir) + ' (cole na página de opções da extensão)');
  say('log de auditoria em ' + bridge.auditPath + ' (fora do repositório; nunca versionar nem compartilhar)');
  say(
    'limite de ritmo: ' + bridge.rateLimits.perMinute + ' ações por minuto e ' + bridge.rateLimits.perHour +
      ' por hora (ZAP_RATE_PER_MINUTE, ZAP_RATE_PER_HOUR)',
  );
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    const p = await probeBridge(port, readToken(configDir));
    say(p.kind === 'zap'
      ? 'a bridge do Zap já está no ar nesta porta (pnpm bridge:status; pnpm bridge:stop a para).'
      : 'porta em uso; a bridge já está rodando? (use ZAP_PORT para outra porta)');
  } else say('falha ao iniciar: ' + (err as Error).message);
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, shutdown);
