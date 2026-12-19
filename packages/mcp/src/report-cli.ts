// Comando do relatório (sessão 3.3): lê só o banco local do Zap e escreve o markdown no stdout ou num arquivo (modo 600) fora de
// qualquer repositório git. Nunca chama a bridge nem o WhatsApp. O relatório tem dados privados do usuário: nada dele vai para o
// stderr, para logs nem para mensagens de erro (só códigos e contagens). Sem banco, não cria um.
import { chmodSync, existsSync, lstatSync, mkdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { resolveConfigDir } from '@zap/shared/node';
import { REPORT_DEFAULT_DAYS, REPORT_MAX_DAYS, buildReport } from './report';
import { WAIT_DEFAULT_DAYS, WAIT_MAX_DAYS, errorCode, openStore, resolveDbPath } from './store';

export const REPORT_USAGE = [
  'Uso: node packages/mcp/dist/report.js [opções]   (ou: pnpm report [opções])',
  '',
  'Gera um relatório em markdown (pendências por etiqueta, conversas novas e combinados) só com o banco local do Zap.',
  'Não abre nem lê nada no WhatsApp, não fala com a bridge e não cria o banco.',
  '',
  'Opções:',
  '  --days N          período em dias de calendário, hora local (1 a ' + REPORT_MAX_DAYS + ', padrão ' + REPORT_DEFAULT_DAYS + ')',
  '  --wait-days N     uma conversa espera resposta há N dias ou mais (0 a ' + WAIT_MAX_DAYS + ', padrão ' + WAIT_DEFAULT_DAYS + ')',
  '  --include-muted   inclui as conversas silenciadas nas pendências',
  '  --out ARQUIVO     grava o relatório no arquivo (modo 600) em vez do stdout (--out - é o stdout); um caminho relativo vale',
  '                    dentro do diretório de config do Zap (ZAP_CONFIG_DIR, padrão ~/.config/zap); um caminho dentro de um',
  '                    repositório git é recusado',
  '  --help            mostra esta ajuda',
  '',
  'Variáveis: ZAP_CONFIG_DIR e ZAP_DB_PATH (como no MCP). O relatório tem nomes, prévias e notas do usuário: nunca o compartilhe.',
].join('\n');

export interface ReportCliIo {
  stdout(text: string): void;
  stderr(text: string): void;
}

interface ParsedArgs {
  days: number;
  waitDays: number;
  includeMuted: boolean;
  out?: string;
  help: boolean;
}

class UsageError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function intArg(flag: string, value: string | undefined, min: number, max: number): number {
  if (value === undefined || !/^\d{1,4}$/.test(value)) throw new UsageError('BAD_ARGUMENT: ' + flag + ' precisa de um número inteiro.');
  const n = Number(value);
  if (n < min || n > max) throw new UsageError('BAD_ARGUMENT: ' + flag + ' precisa estar entre ' + min + ' e ' + max + '.');
  return n;
}

export function parseReportArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = { days: REPORT_DEFAULT_DAYS, waitDays: WAIT_DEFAULT_DAYS, includeMuted: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eq > 0 ? raw.slice(0, eq) : raw;
    const inline = eq > 0 ? raw.slice(eq + 1) : undefined;
    const value = (): string | undefined => inline ?? argv[++i];
    switch (flag) {
      case '--days':
        args.days = intArg(flag, value(), 1, REPORT_MAX_DAYS);
        break;
      case '--wait-days':
        args.waitDays = intArg(flag, value(), 0, WAIT_MAX_DAYS);
        break;
      case '--include-muted':
        args.includeMuted = true;
        break;
      case '--out': {
        const v = value();
        if (v === undefined || v === '' || v.startsWith('--') || v.includes('\0')) throw new UsageError('BAD_ARGUMENT: --out precisa de um nome de arquivo.');
        args.out = v;
        break;
      }
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new UsageError('BAD_ARGUMENT: opção desconhecida (veja --help).');
    }
  }
  return args;
}

/** O diretório mais próximo que existe, com os links resolvidos (um symlink não esconde um repositório). */
function nearestExisting(dir: string): string {
  let d = resolve(dir);
  while (!existsSync(d)) {
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return realpathSync(d);
}

/** Algum diretório de dir para cima tem um .git (pasta ou arquivo de worktree): é um repositório. */
export function insideGitRepo(dir: string): boolean {
  let d = nearestExisting(dir);
  for (;;) {
    if (existsSync(join(d, '.git'))) return true;
    const up = dirname(d);
    if (up === d) return false;
    d = up;
  }
}

/** O caminho de saída: relativo vale dentro do diretório de config; dentro de um repositório git é recusado. */
export function resolveOutPath(out: string, configDir: string): string {
  const path = isAbsolute(out) ? resolve(out) : resolve(configDir, out);
  if (insideGitRepo(dirname(path))) {
    throw new UsageError('OUT_IN_REPO: o relatório tem dados privados do WhatsApp e não pode ser gravado dentro de um repositório git; escolha outro caminho (o padrão é o diretório de config do Zap).');
  }
  return path;
}

/** Grava com modo 600, por um arquivo temporário e rename (quem lê nunca vê um relatório pela metade). */
function writeReport(path: string, text: string): void {
  try {
    if (lstatSync(path).isSymbolicLink()) throw new UsageError('OUT_IS_SYMLINK: o destino é um link simbólico; escolha um arquivo comum.');
  } catch (err) {
    if (err instanceof UsageError) throw err;
    // Não existe ainda: tudo bem.
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + '.tmp-' + String(process.pid);
  try {
    writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // Já não existe.
    }
    throw err;
  }
}

/** Roda o comando; devolve o código de saída (0 ok, 1 falha ao ler ou gravar, 2 uso errado). */
export async function runReportCli(argv: string[], env: NodeJS.ProcessEnv, io: ReportCliIo, now: Date = new Date()): Promise<number> {
  let args: ParsedArgs;
  let outPath: string | undefined;
  const configDir = resolveConfigDir(env);
  try {
    args = parseReportArgs(argv);
    if (args.help) {
      io.stdout(REPORT_USAGE + '\n');
      return 0;
    }
    if (args.out !== undefined && args.out !== '-') outPath = resolveOutPath(args.out, configDir);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr('zap-report: ' + err.code + '\n');
      return 2;
    }
    io.stderr('zap-report: ' + errorCode(err) + '\n');
    return 1;
  }

  const dbPath = resolveDbPath(env, configDir);
  if (dbPath === null) {
    io.stderr('zap-report: DB_UNAVAILABLE: o banco local está desligado (ZAP_DB_PATH=off); não há o que relatar.\n');
    return 1;
  }
  if (!isAbsolute(dbPath)) {
    io.stderr('zap-report: DB_PATH_NOT_ABSOLUTE: ZAP_DB_PATH precisa ser um caminho absoluto (ou off).\n');
    return 1;
  }
  if (!existsSync(dbPath)) {
    io.stderr('zap-report: DB_MISSING: o banco local ainda não existe (o Zap o cria ao listar ou ler conversas); nada foi criado.\n');
    return 1;
  }
  let text: string;
  try {
    const store = await openStore(dbPath);
    try {
      text = buildReport(store, { days: args.days, waitDays: args.waitDays, includeMuted: args.includeMuted, now });
    } finally {
      store.close();
    }
  } catch (err) {
    io.stderr('zap-report: DB_UNAVAILABLE: não foi possível ler o banco local (' + errorCode(err) + ').\n');
    return 1;
  }

  if (outPath === undefined) {
    io.stdout(text);
    return 0;
  }
  try {
    writeReport(outPath, text);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr('zap-report: ' + err.code + '\n');
      return 2;
    }
    io.stderr('zap-report: OUT_FAILED: não foi possível gravar o relatório (' + errorCode(err) + ').\n');
    return 1;
  }
  io.stdout('Relatório gravado com modo 600 (' + Buffer.byteLength(text) + ' bytes).\n');
  return 0;
}
