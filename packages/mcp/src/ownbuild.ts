import { statSync } from 'node:fs';
import { readBuildId } from '@zap/shared/node';

/**
 * O MCP que roda é o do disco? (sessão 4.10) Um build novo só vale depois de reconectar o MCP; até lá, as descrições e as notas citam os
 * limites do build antigo. A identificação é a mesma da bridge (sessão 0.7): o hash gravado no bundle pelo build.mjs.
 */
export const MCP_OUTDATED_NOTICE =
  'ATENÇÃO: este MCP do Zap é de um build anterior ao do disco: as descrições, as notas e os limites que ele cita (tetos por dia e por hora) podem ' +
  'estar desatualizados. Quem aplica os limites é a extensão e a bridge, não estas notas. Avise o usuário para reconectar o MCP do Zap (/mcp no Claude Code).';
/** O aviso não se repete numa tool antes disto (o bridge_status sempre o mostra). */
export const OUTDATED_EVERY_MS = 30 * 60_000;

/** own: o hash deste processo ('dev' fora do dist: nunca avisa). Devolve quem diz o aviso, se for hora dele. Nunca lança. */
export function createOutdatedNotice(own: string, bundlePath: string, now: () => number = Date.now): (always?: boolean) => string | undefined {
  let seen: { mtimeMs: number; id: string | null } | undefined;
  let shownAt: number | undefined;
  return (always = false) => {
    if (own === 'dev') return undefined;
    try {
      const { mtimeMs } = statSync(bundlePath);
      if (seen?.mtimeMs !== mtimeMs) seen = { mtimeMs, id: readBuildId(bundlePath) };
    } catch {
      return undefined;
    }
    if (seen.id === null || seen.id === own) return undefined;
    if (!always && shownAt !== undefined && now() - shownAt < OUTDATED_EVERY_MS) return undefined;
    shownAt = now();
    return MCP_OUTDATED_NOTICE;
  };
}
