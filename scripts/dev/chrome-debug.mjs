#!/usr/bin/env node
// SÓ DESENVOLVIMENTO: pnpm dev:chrome abre o Chrome do Zap com a porta de depuração (chrome-debug.ps1; regras em README.md).
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.length > 1 || (args[0] !== undefined && args[0] !== '-DryRun')) {
  console.error('uso: pnpm dev:chrome [-DryRun]');
  process.exit(2);
}
const ps1 = join(dirname(fileURLToPath(import.meta.url)), 'chrome-debug.ps1');
const win = execFileSync('wslpath', ['-w', ps1], { encoding: 'utf8' }).trim();
try {
  process.stdout.write(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', win, ...args], { encoding: 'utf8', cwd: '/mnt/c' }));
} catch (err) {
  process.stdout.write(err.stdout ?? '');
  process.exitCode = 1;
}
