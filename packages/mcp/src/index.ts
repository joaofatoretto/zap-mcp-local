import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { resolveConfigDir, resolvePort } from '@zap/shared/node';
import { cleanupAudioDirInBackground } from './audiofiles';
import { BridgeSupervisor, autostartEnabled } from './bridgeup';
import { ReadLedger } from './exposure';
import { registerOrganizeTools } from './organize';
import { registerQuarantineTools } from './quarantine';
import { RecordingBridgeClient } from './recording';
import { createOriginLookup } from './origins';
import { createOutdatedNotice } from './ownbuild';
import { registerSearchTool } from './search';
import { createMcpServer } from './server';
import { createStoreProvider, resolveDbPath } from './store';
import { defaultDownloadAudioDeps, isHidden } from './tools';
import { storeKnowsChat } from './wait';
import { chromeDebugPort, zapRepoRoot } from './whatsapp';

/** Posto pelo build.mjs: 'zap-build:' e o hash deste bundle. */
declare const __ZAP_BUILD__: string | undefined;
const build = typeof __ZAP_BUILD__ === 'string' ? __ZAP_BUILD__.slice('zap-build:'.length) : 'dev';

// stdout é do protocolo MCP: nada de console.log aqui.
const configDir = resolveConfigDir();
// Sessão 5.2: apaga os áudios baixados que passaram do prazo (em segundo plano: nunca lança nem atrasa o início).
cleanupAudioDirInBackground(configDir);
// Banco local (sessão 3.1): aberto na primeira leitura ou busca; se não abrir, as tools seguem iguais, sem gravar.
const store = createStoreProvider(resolveDbPath(process.env, configDir));
process.on('exit', () => store.close());
// Sessão 0.7: o MCP deixa a bridge no ar (ZAP_BRIDGE_AUTOSTART=off desliga).
const port = resolvePort();
const supervisor = new BridgeSupervisor({ port, configDir, root: zapRepoRoot(), autostart: autostartEnabled() });
const client = new RecordingBridgeClient({ port, configDir, supervisor }, store);
// O download_audio guarda as transcrições no mesmo banco (sessão 5.1). Prazo curto na conferência da porta de depuração: com o Windows sem
// responder, o bridge_status diz que não sabe em vez de segurar a resposta.
// Sessão 4.21: o que as tools do banco local entregam ao agente, para o propose_draft contar à extensão.
const reads = new ReadLedger();
const server = createMcpServer(client, {
  reads,
  messageById: async (id) => {
    const db = await store.get();
    return db?.hiddenState(id) ? 'hidden' : db?.message(id) ?? null;
  },
  isHidden: (id) => isHidden(store, id),
  knowsChat: storeKnowsChat(store),
  dataOrigins: createOriginLookup(store),
  chromeDebugPort: () => chromeDebugPort({ timeoutMs: 5_000 }),
  devTools: process.env.ZAP_DEV_TOOLS === '1',
  outdatedNotice: createOutdatedNotice(build, fileURLToPath(import.meta.url)),
  downloadAudioDeps: () => ({ ...defaultDownloadAudioDeps(), store }),
});
registerSearchTool(server, store, reads);
registerOrganizeTools(server, store, reads);
registerQuarantineTools(server, store, reads);
await server.connect(new StdioServerTransport());
// Já no início, em segundo plano, para a extensão conectar antes da primeira tool; uma falha aparece na primeira chamada.
supervisor.ensure().catch(() => undefined);
