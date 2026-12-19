#!/usr/bin/env node
// Abre o Chrome do Zap (scripts/zap-chrome.ps1) a partir do WSL. Sem argumentos, abre o WhatsApp Web, mas só se nenhuma
// aba do WhatsApp responder à bridge: uma segunda aba toma a sessão da primeira. Outros argumentos (-Extensions,
// -Shortcut, -DryRun) vão direto para o script do Windows. --force abre mesmo com o WhatsApp já respondendo.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const force = args.includes('--force');
const passThrough = args.filter((a) => a !== '--force');

/** 'open' se uma aba do WhatsApp responde ao ping da bridge, 'closed' se a bridge diz que não há aba, ou o motivo de não saber. */
async function whatsappState() {
  const configDir = process.env.ZAP_CONFIG_DIR || join(homedir(), '.config', 'zap');
  const port = Number(process.env.ZAP_PORT) || 47821;
  let token;
  try {
    token = readFileSync(join(configDir, 'token'), 'utf8').trim();
  } catch {
    return 'sem token em ' + configDir;
  }
  try {
    const res = await fetch('http://127.0.0.1:' + port + '/rpc', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'ping' }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json();
    if (body.ok) return 'open';
    if (body.error?.code === 'NO_WHATSAPP_TAB') return 'closed';
    return body.error?.code ?? 'resposta inesperada';
  } catch {
    return 'bridge fora do ar';
  }
}

if (passThrough.length === 0 && !force) {
  const state = await whatsappState();
  if (state === 'open') {
    console.log('O WhatsApp Web já responde à bridge: não abri outra aba (uma segunda toma a sessão). Use --force para abrir mesmo assim.');
    process.exit(0);
  }
  if (state !== 'closed') console.log('Não deu para conferir se o WhatsApp já está aberto (' + state + '); abrindo o Chrome do Zap.');
}

const ps1 = join(dirname(fileURLToPath(import.meta.url)), 'zap-chrome.ps1');
const winPs1 = execFileSync('wslpath', ['-w', ps1], { encoding: 'utf8' }).trim();
const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', winPs1, ...passThrough], {
  encoding: 'utf8',
  cwd: '/mnt/c',
});
process.stdout.write(out);
