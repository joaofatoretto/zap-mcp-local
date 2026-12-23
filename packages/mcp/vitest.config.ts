import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Nenhum teste fala com a bridge de verdade nem usa a pasta de configuração do usuário por engano (sessão 0.7): sem dizer outra coisa,
// a porta é uma em que ninguém escuta, a pasta é temporária e o MCP não sobe bridge.
export default defineConfig({
  test: { env: { ZAP_PORT: '1', ZAP_CONFIG_DIR: join(tmpdir(), 'zap-vitest-config'), ZAP_BRIDGE_AUTOSTART: 'off' } },
});
