import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';

// scripts/dev/cdp.mjs (só desenvolvimento) contra um navegador simulado; nunca o Chrome do Zap.
const cdp = join(__dirname, '..', '..', '..', 'scripts', 'dev', 'cdp.mjs');
const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((c) => c()));

async function fakeBrowser(urls: string[]) {
  const seen: { method: string; sessionId?: string; params: any }[] = [];
  let connections = 0;
  const server = http.createServer((_req, res) => {
    const { port } = server.address() as AddressInfo;
    res.end(JSON.stringify({ Browser: 'Chrome/143', webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/devtools/browser/x' }));
  });
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    connections++;
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      seen.push({ method: m.method, sessionId: m.sessionId, params: m.params });
      const expression = m.params?.expression as string | undefined;
      const result = m.method === 'Target.getTargets' ? { targetInfos: urls.map((url, i) => ({ targetId: 't' + i, type: 'page', url })) }
        : m.method === 'Target.attachToTarget' ? { sessionId: 's1' }
          : expression === 'erro' ? { exceptionDetails: { exception: { className: 'TypeError', description: 'TypeError: conversa secreta' } } }
            : expression?.includes('getBoundingClientRect') ? { result: { value: { x: 5, y: 6 } } } : { result: { value: 7 } };
      ws.send(JSON.stringify({ id: m.id, result }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  closers.push(() => { wss.clients.forEach((c) => c.terminate()); server.close(); });
  return { port: (server.address() as AddressInfo).port, seen, connections: () => connections };
}
const node = (args: string[]) => new Promise<{ code: number; out: string; err: string }>((r) =>
  execFile(process.execPath, args, (e, out, err) => r({ code: e ? Number(e.code) : 0, out, err })));
/** Roda uma sonda como a de verdade: um processo que importa connect(). */
function probe(port: number, code: string) {
  const f = join(mkdtempSync(join(tmpdir(), 'zap-cdp-')), 'sonda.mjs');
  writeFileSync(f, 'import { connect } from ' + JSON.stringify(pathToFileURL(cdp).href) + ';\nconst c = await connect({ port: ' + port + ' });\n' +
    'const fail = (p) => p.then(() => "passou", (e) => e.message);\n' + code + '\nc.close();');
  return node([f]);
}

describe('scripts/dev/cdp.mjs', () => {
  it('status: só contagens, sem se ligar à página nem mostrar endereços', async () => {
    const b = await fakeBrowser(['https://web.whatsapp.com/', 'https://exemplo.com/segredo']);
    const r = await node([cdp, 'status', String(b.port)]);
    expect(JSON.parse(r.out)).toEqual({ port: b.port, browser: 'Chrome/143', whatsappTabs: 1 });
    expect(b.seen.map((s) => s.method)).toEqual(['Target.getTargets']);
  });

  it('liga-se à aba do WhatsApp, lê, clica e digita; uma conexão; nada impresso; erro da página sem o texto dela', async () => {
    const b = await fakeBrowser(['https://exemplo.com/', 'https://web.whatsapp.com/']);
    const r = await probe(b.port, 'const v = await c.ev("1"); await c.click("document.body"); await c.type("oi", 1); await c.key("Escape", "Escape", 27);' +
      'const e = await fail(c.ev("erro")); const again = await fail(connect({ port: ' + b.port + ' })); if (v !== 7) process.exit(9); process.stderr.write(e + "|" + again);');
    expect(r.code).toBe(0);
    expect(r.out).toBe('');
    expect(r.err).toBe('erro na página: TypeError|uma conexão por execução: reuse a que já existe');
    expect(b.connections()).toBe(1);
    expect(b.seen.find((s) => s.method === 'Target.attachToTarget')?.params.targetId).toBe('t1');
    expect(b.seen.filter((s) => s.method.startsWith('Input.')).every((s) => s.sessionId === 's1')).toBe(true);
    expect(b.seen.some((s) => s.method.startsWith('Emulation'))).toBe(false);
  });

  it('recusa emulação e o que navega, fecha ou recarrega a página', async () => {
    const b = await fakeBrowser(['https://web.whatsapp.com/']);
    const methods = ['Emulation.setEmulatedMedia', 'Page.navigate', 'Page.reload', 'Page.bringToFront', 'Target.closeTarget', 'Network.enable', 'Browser.close'];
    const r = await probe(b.port, 'for (const m of ' + JSON.stringify(methods) + ') process.stderr.write((await fail(c.send(m))).includes("não é permitido") ? "1" : "0");');
    expect(r.err).toBe('1'.repeat(methods.length));
    expect(b.seen.map((s) => s.method)).toEqual(['Target.getTargets', 'Target.attachToTarget']);
  });

  it('nenhuma aba do WhatsApp, ou duas: falha sem se ligar', async () => {
    for (const urls of [['https://exemplo.com/'], ['https://web.whatsapp.com/', 'https://web.whatsapp.com/']]) {
      const b = await fakeBrowser(urls);
      const r = await probe(b.port, '');
      expect(r.code).toBe(1);
      expect(b.seen.map((s) => s.method)).toEqual(['Target.getTargets']);
    }
  });
});
