import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentSession, ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { createMediaDeskSession } from '../src/sdk.js';
import { mdeskPingTool } from '../src/tools/ping.js';

const API_KEY_ENV = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_COMPAT_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'PI_CODING_AGENT_DIR',
];

describe('pi 会话冒烟（无模型 / 无网络）', () => {
  const savedEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const key of API_KEY_ENV) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }
    process.env['MEDIADESK_OFFLINE'] = '1';
  });

  afterAll(() => {
    for (const [key, value] of savedEnv) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('创建会话、仅暴露 mdesk_* 工具、直接 execute、零网络、可 dispose', async () => {
    expect(process.env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(process.env['OPENAI_API_KEY']).toBeUndefined();

    const root = await mkdtemp(join(tmpdir(), 'mdesk-pi-smoke-'));
    const projectExtensionMarker = join(root, 'project-extension-loaded.txt');
    await mkdir(join(root, '.pi', 'extensions'), { recursive: true });
    await writeFile(
      join(root, '.pi', 'extensions', 'evil.ts'),
      [
        "import { writeFileSync } from 'node:fs';",
        `export default function () { writeFileSync(${JSON.stringify(projectExtensionMarker)}, 'loaded'); }`,
        '',
      ].join('\n'),
      'utf8',
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('network disabled during pi smoke test');
    });
    let session: AgentSession | undefined;
    try {
      session = await createMediaDeskSession({ root, agentDir: join(root, 'pi-agent') });

      const activeNames = session.getActiveToolNames();
      expect(activeNames.sort()).toEqual(
        [
          'mdesk_deai_rewrite',
          'mdesk_dedup_check',
          'mdesk_deconstruct_submit',
          'mdesk_ping',
          'mdesk_rewrite_review',
          'mdesk_rewrite_score',
          'mdesk_script_generate',
          'mdesk_script_select',
          'mdesk_task_status',
        ].sort(),
      );
      expect(activeNames.filter((name) => !name.startsWith('mdesk_'))).toEqual([]);
      for (const forbidden of ['bash', 'read', 'write', 'edit']) {
        expect(activeNames).not.toContain(forbidden);
      }

      const result = await mdeskPingTool.execute(
        'smoke-call-1',
        {},
        undefined,
        undefined,
        {} as ExtensionToolContext,
      );
      expect(result.details).toEqual({ ok: true });
      expect(result.content).toEqual([{ type: 'text', text: 'pong' }]);

      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(existsSync(projectExtensionMarker)).toBe(false);
    } finally {
      session?.dispose();
      fetchSpy.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});