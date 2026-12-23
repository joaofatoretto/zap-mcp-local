import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Nenhum teste fala com a bridge de verdade nem usa a pasta de configuração do usuário por engano (sessão 0.7): sem dizer outra coisa,
// a porta é uma em que ninguém escuta, a pasta é temporária e o MCP não sobe bridge.
// Sessão 0.8: o prazo de um teste só existe para ele não travar a suíte. Os 5 s padrão estouravam com a CPU
// ocupada por outras sessões (o jsdom fica várias vezes mais lento); o que cada teste garante não muda.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000, env: { ZAP_PORT: '1', ZAP_CONFIG_DIR: join(tmpdir(), 'zap-vitest-config'), ZAP_BRIDGE_AUTOSTART: 'off' } },
});
