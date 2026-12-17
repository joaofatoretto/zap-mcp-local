import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { domProbeParamsSchema } from '@zap/shared';
import type { BridgeClient } from './client';
import { bridgeStatusHandler, domProbeHandler, pingHandler } from './tools';

export function createMcpServer(client: BridgeClient): McpServer {
  const server = new McpServer({ name: 'zap', version: '0.1.0' });
  server.registerTool(
    'ping',
    { description: 'Testa a ponte inteira (MCP, bridge, extensão, aba do WhatsApp Web) e devolve o resultado com o tempo de ida e volta em ms.' },
    () => pingHandler(client),
  );
  server.registerTool(
    'dom_probe',
    {
      description:
        'Devolve a estrutura (tags, roles, classes, atributos estruturais) da página aberta do WhatsApp Web, para mapear seletores. O resultado contém apenas estrutura mascarada: textos viram formas (letras a, dígitos 9) e nomes, números e mensagens nunca saem. Em JSON compacto.',
      inputSchema: domProbeParamsSchema.shape,
    },
    (args) => domProbeHandler(client, args),
  );
  server.registerTool(
    'bridge_status',
    { description: 'Diz se a bridge está no ar e se a extensão do Chrome está conectada a ela.' },
    () => bridgeStatusHandler(client),
  );
  return server;
}
