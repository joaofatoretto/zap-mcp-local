import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import type { BridgeClient } from '../src/client';
import { MCP_OUTDATED_NOTICE, OUTDATED_EVERY_MS, createOutdatedNotice } from '../src/ownbuild';
import { runToolCall } from '../src/server';

const OWN = '0123456789abcdef';
const NEWER = 'fedcba9876543210';

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'zap-own-')), 'index.js');
  let t = 1_000_000;
  let m = 1000;
  const put = (s: string) => { writeFileSync(path, s); utimesSync(path, ++m, m); };
  put('var b = "zap-build:' + OWN + '";');
  return { path, put, advance: (ms: number) => (t += ms), notice: createOutdatedNotice(OWN, path, () => t) };
}

describe('MCP de um build anterior ao do disco (sessão 4.10)', () => {
  it('igual ao disco: nada; build novo: avisa, sem repetir em seguida (o bridge_status sempre); voltou a ser igual: nada', () => {
    const s = setup();
    expect(s.notice(true)).toBeUndefined();
    s.put('var b = "zap-build:' + NEWER + '";');
    expect(s.notice()).toBe(MCP_OUTDATED_NOTICE);
    expect(s.notice()).toBeUndefined();
    expect(s.notice(true)).toBe(MCP_OUTDATED_NOTICE);
    s.advance(OUTDATED_EVERY_MS);
    expect(s.notice()).toBe(MCP_OUTDATED_NOTICE);
    s.put('var b = "zap-build:' + OWN + '";');
    expect(s.notice(true)).toBeUndefined();
  });

  it('sem o arquivo, sem a marca, ou rodando fora do dist: nunca avisa nem lança', () => {
    const s = setup();
    s.put('nada');
    expect(s.notice(true)).toBeUndefined();
    rmSync(s.path);
    expect(s.notice(true)).toBeUndefined();
    s.put('var b = "zap-build:' + NEWER + '";');
    expect(createOutdatedNotice('dev', s.path)(true)).toBeUndefined();
  });

  it('vai num bloco à parte, depois do resultado e do aviso da bridge', async () => {
    const call = { endCall: async () => {}, bridgeNotice: () => 'aviso da bridge' };
    const client = { forCall: () => call } as unknown as BridgeClient;
    const result: CallToolResult = { content: [{ type: 'text', text: 'resultado' }] };
    const texts = (r: CallToolResult) => r.content.map((c) => (c as { text: string }).text);
    expect(texts(await runToolCall(client, 'ping', async () => result, () => MCP_OUTDATED_NOTICE))).toEqual(['resultado', 'aviso da bridge', MCP_OUTDATED_NOTICE]);
    expect(texts(await runToolCall({ forCall: () => ({ ...call, bridgeNotice: () => undefined }) } as unknown as BridgeClient, 'ping', async () => result, () => undefined))).toEqual(['resultado']);
  });
});
