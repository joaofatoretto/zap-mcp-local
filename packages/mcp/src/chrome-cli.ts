// pnpm chrome (sessões 0.4 e 0.7): abre o Chrome do Zap à mão, pelo mesmo caminho do open_whatsapp (a mesma conferência do processo, a
// mesma reserva, o mesmo zap-chrome.ps1 com argumentos fixos). Uma segunda aba do WhatsApp toma a sessão da primeira: sem ter certeza de
// que ele está fechado, não abre; --force abre mesmo assim. Não sobe a bridge.
import { BridgeError } from './client';
import type { BridgeClient } from './client';
import { claimLaunch, forceClaim } from './launchclaim';
import { OPEN_WHATSAPP_TIMING, parseDebugPort, parseRunning } from './whatsapp';
import type { LauncherMode } from './whatsapp';

export const CHROME_USAGE = [
  'Uso: pnpm chrome [opção]   (abre o WhatsApp Web no Chrome do Zap, se ele não estiver aberto)',
  '  --force      abre sem conferir (uma segunda aba do WhatsApp toma a sessão da primeira)',
  '  -Running     só diz se o Chrome do Zap está aberto, e se está com a porta de depuração',
  '  -Shortcut    cria o atalho "Zap (WhatsApp)" na área de trabalho',
  '  -DryRun      mostra o comando sem abrir nada (vale com -Shortcut)',
].join('\n');

export interface ChromeCliDeps {
  client: BridgeClient;
  configDir: string;
  /** Roda o zap-chrome.ps1 (runLauncher). */
  launcher(mode: LauncherMode): Promise<string>;
  now(): number;
  print(line: string): void;
}

const MODES: ReadonlyMap<string, LauncherMode> = new Map([
  ['-Running', 'running'], ['-Shortcut', 'shortcut'], ['-DryRun', 'dryRun'], ['-DryRun -Shortcut', 'shortcutDryRun'],
]);

/** O que o ping diz: a aba responde, está descartada, não existe, ou o motivo de não saber. */
async function whatsappState(client: BridgeClient): Promise<{ state: 'open' | 'discarded' | 'closed' } | { state: 'unknown'; why: string }> {
  try {
    const r = await client.rpc('ping');
    if (r.ok) return { state: 'open' };
    if (r.error.code === 'NO_WHATSAPP_TAB') return { state: 'closed' };
    if (r.error.code === 'WHATSAPP_TAB_DISCARDED') return { state: 'discarded' };
    return { state: 'unknown', why: r.error.code };
  } catch (err) {
    return { state: 'unknown', why: err instanceof BridgeError && err.code === 'BRIDGE_DOWN' ? 'bridge fora do ar' : err instanceof BridgeError ? err.code : 'erro' };
  }
}

const FORCE_HINT = ' Use --force para abrir mesmo assim.';

/** Devolve o código de saída: 0 abriu, ou já estava aberto; 1 não abriu; 2 uso errado. */
export async function runChromeCli(argv: string[], d: ChromeCliDeps): Promise<number> {
  if (argv.length > 0 && argv.join() !== '--force') {
    const mode = MODES.get([...argv].sort().join(' '));
    if (mode === undefined) {
      d.print(CHROME_USAGE);
      return argv.join() === '--help' ? 0 : 2;
    }
    try {
      d.print((await d.launcher(mode)).trimEnd());
      return 0;
    } catch (err) {
      d.print((err as Error).message);
      return 1;
    }
  }
  if (argv[0] === '--force') {
    if (!forceClaim(d.configDir, d.now())) d.print('Não deu para gravar a reserva de abertura; abrindo assim mesmo.');
    return open(d);
  }
  const s = await whatsappState(d.client);
  if (s.state === 'open') {
    d.print('O WhatsApp Web já responde à bridge: não abri outra aba (uma segunda toma a sessão).' + FORCE_HINT);
    return 0;
  }
  if (s.state === 'discarded') return wake(d);
  if (s.state === 'unknown') {
    // A bridge fora do ar ou a extensão desconectada não querem dizer WhatsApp fechado: confere o processo, como o open_whatsapp.
    let running: boolean;
    try {
      const out = await d.launcher('running');
      running = parseRunning(out);
      if (parseDebugPort(out)) d.print('Atenção: o Chrome do Zap está com a porta de depuração aberta.');
    } catch (err) {
      d.print('Não deu para saber se o WhatsApp já está aberto (' + s.why + '; ' + (err as Error).message + '): não abri.' + FORCE_HINT);
      return 1;
    }
    if (running) {
      d.print('O Chrome do Zap já está aberto, mas não deu para falar com o WhatsApp dele (' + s.why + '): não abri outra janela (uma segunda aba toma a sessão).' + FORCE_HINT);
      return 1;
    }
  }
  const claim = claimLaunch(d.configDir, d.now(), OPEN_WHATSAPP_TIMING.cooldownMs);
  if (!claim.ok && claim.fresh) {
    d.print('O Chrome do Zap foi aberto há ' + Math.round(claim.sinceMs / 1000) + ' s (pelo open_whatsapp ou por outro pnpm chrome): não abri de novo ' +
      '(uma segunda aba toma a sessão). Espere ele carregar.' + FORCE_HINT);
    return 0;
  }
  if (!claim.ok) {
    d.print('Não deu para reservar a abertura (' + claim.message + '): não abri.' + FORCE_HINT);
    return 1;
  }
  return open(d);
}

async function open(d: ChromeCliDeps): Promise<number> {
  d.print('Abrindo o Chrome do Zap.');
  try {
    await d.launcher('open');
    return 0;
  } catch (err) {
    d.print('Não consegui abrir: ' + (err as Error).message);
    return 1;
  }
}

async function wake(d: ChromeCliDeps): Promise<number> {
  try {
    const r = await d.client.rpc('wake_tab');
    if (r.ok) {
      d.print('O Chrome tinha descartado a aba do WhatsApp Web para economizar memória: acordei essa aba, sem abrir outra.');
      return 0;
    }
    d.print('A aba do WhatsApp Web foi descartada pelo Chrome e não consegui acordá-la (' + r.error.code + '): clique nela no Chrome do Zap.');
  } catch {
    d.print('A aba do WhatsApp Web foi descartada pelo Chrome e não consegui acordá-la: clique nela no Chrome do Zap.');
  }
  return 1;
}
