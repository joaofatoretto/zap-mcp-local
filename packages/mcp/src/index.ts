import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveConfigDir, resolvePort } from '@zap/shared/node';
import { BridgeClient } from './client';
import { createMcpServer } from './server';

// stdout é do protocolo MCP: nada de console.log aqui.
const client = new BridgeClient({ port: resolvePort(), configDir: resolveConfigDir() });
await createMcpServer(client).connect(new StdioServerTransport());
