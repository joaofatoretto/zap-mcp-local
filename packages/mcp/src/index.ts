import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveConfigDir, resolvePort } from '@zap/shared/node';
import { cleanupAudioDirInBackground } from './audiofiles';
import { registerOrganizeTools } from './organize';
import { RecordingBridgeClient } from './recording';
import { registerSearchTool } from './search';
import { createMcpServer } from './server';
import { createStoreProvider, resolveDbPath } from './store';
import { defaultDownloadAudioDeps } from './tools';

// stdout é do protocolo MCP: nada de console.log aqui.
const configDir = resolveConfigDir();
// Sessão 5.2: apaga os áudios baixados que passaram do prazo (em segundo plano: nunca lança nem atrasa o início).
cleanupAudioDirInBackground(configDir);
// Banco local (sessão 3.1): aberto na primeira leitura ou busca; se não abrir, as tools seguem iguais, sem gravar.
const store = createStoreProvider(resolveDbPath(process.env, configDir));
process.on('exit', () => store.close());
const client = new RecordingBridgeClient({ port: resolvePort(), configDir }, store);
// O download_audio guarda as transcrições no mesmo banco (sessão 5.1).
const server = createMcpServer(client, { downloadAudioDeps: () => ({ ...defaultDownloadAudioDeps(), store }) });
registerSearchTool(server, store);
registerOrganizeTools(server, store);
await server.connect(new StdioServerTransport());
