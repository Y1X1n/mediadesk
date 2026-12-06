import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const ACCOUNT = 'acc_wx_cli';
const SHEET = '20260107_120000_ab12';

function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [MAIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MEDIADESK_OFFLINE: '1', ...env },
  });
}

async function seed(root: string): Promise<{ input: string }> {
  await mkdir(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET), { recursive: true });
  const input = join(root, 'article.md');
  await writeFile(
    input,
    ['# 三小时卖出三十份', '', '早上七点开门，老客带新客排队。', '', '![封面](images/cover.png)'].join(
      String.fromCharCode(10),
    ),
    'utf8',
  );
  return { input };
}

describe('mdesk wechat canvas（V22-WX1）', () => {
  it('生成草稿 + 导出：JSON 单行、6 标题、2.35 封面、zip 落盘', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-cli-'));
    try {
      const { input } = await seed(root);
      const result = runCli([
        'wechat', 'canvas',
        '--account', ACCOUNT,
        '--sheet', SHEET,
        '--input', input,
        '--title', '三小时卖出三十份',
        '--author', '店主',
        '--digest', '门店真实一天',
        '--theme', 'magazine',
        '--images', '[{"path":"images/cover.png","bytes":2048,"alt":"封面"}]',
        '--humanize',
        '--export',
        '--root', root,
        '--json',
      ]);
      expect(result.status, result.stderr).toBe(0);
      const lines = result.stdout.trim().split('\n');
      expect(lines).toHaveLength(1);
      const payload = JSON.parse(lines[0]!) as {
        ok: boolean;
        data: {
          titles: Array<{ title: string }>;
          cover: { width: number; height: number; ratio: number };
          themes: string[];
          exported: { files: string[] } | null;
          articlePath: string;
        };
      };
      expect(payload.ok).toBe(true);
      expect(payload.data.titles).toHaveLength(6);
      expect(payload.data.cover).toEqual({ width: 940, height: 400, ratio: 2.35 });
      expect(payload.data.themes).toEqual(['minimal', 'magazine', 'warm', 'tech', 'editorial']);
      expect(payload.data.exported?.files).toContain('wechat_export.zip');
      const html = await readFile(
        join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'wechat_export', 'article.html'),
        'utf8',
      );
      expect(html).toContain('<section style="');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('非法主题/非 md 输入/缺 --account/缺 --input 用法错误', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-cli-'));
    try {
      const { input } = await seed(root);
      const badTheme = runCli([
        'wechat', 'canvas', '--account', ACCOUNT, '--input', input, '--theme', 'unknown', '--root', root, '--json',
      ]);
      expect(badTheme.status).not.toBe(0);
      expect(JSON.parse(badTheme.stdout.trim()) as { error: { code: string } }).toMatchObject({
        error: { code: 'MD_WECHAT_INVALID' },
      });

      const badExt = runCli([
        'wechat', 'canvas', '--account', ACCOUNT, '--input', join(root, 'a.pdf'), '--root', root, '--json',
      ]);
      expect(badExt.status).not.toBe(0);
      expect(JSON.parse(badExt.stdout.trim()) as { error: { code: string } }).toMatchObject({
        error: { code: 'MD_WECHAT_IMPORT' },
      });

      const noAccount = runCli(['wechat', 'canvas', '--input', input, '--root', root, '--json']);
      expect(noAccount.status).toBe(2);

      const noInput = runCli(['wechat', 'canvas', '--account', ACCOUNT, '--root', root, '--json']);
      expect(noInput.status).toBe(2);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);

  it('--images 非法 JSON 拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-cli-'));
    try {
      const { input } = await seed(root);
      const result = runCli([
        'wechat', 'canvas', '--account', ACCOUNT, '--input', input, '--images', '{not json}', '--root', root, '--json',
      ]);
      expect(result.status).not.toBe(0);
      expect(JSON.parse(result.stdout.trim()) as { error: { code: string } }).toMatchObject({
        error: { code: 'MD_WECHAT_INVALID' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('runWechatCanvas 直接调用（覆盖命令实现分支）', () => {
  it('无 sheet 账号级生成 + 主题非法 + 缺 account + 文件不可读', async () => {
    const { runWechatCanvas } = await import('../src/commands/wechat-canvas.command.js');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-fn-'));
    try {
      const { input } = await seed(root);
      const base = {
        account: ACCOUNT,
        sheet: undefined,
        input,
        title: '三小时卖出三十份',
        author: '店主',
        digest: '门店真实一天',
        theme: 'tech',
        images: '[{"path":"images/cover.png","bytes":2048}]',
        humanize: true,
        export: true,
        out: undefined,
      };
      const result = await runWechatCanvas(root, base);
      const data = result.data as { sheetId: string | null; exported: { files: string[] } | null };
      expect(data.sheetId).toBeNull();
      expect(data.exported?.files).toContain('wechat_export.zip');
      expect(result.human).toContain('已生成公众号草稿');

      await expect(runWechatCanvas(root, { ...base, theme: 'nope' })).rejects.toMatchObject({
        code: 'MD_WECHAT_INVALID',
      });
      await expect(runWechatCanvas(root, { ...base, account: '' })).rejects.toMatchObject({
        code: 'MD_WECHAT_INVALID',
      });
      await expect(
        runWechatCanvas(root, { ...base, input: join(root, 'missing.md') }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_IMPORT' });
      await expect(
        runWechatCanvas(root, { ...base, export: false }),
      ).resolves.toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 60_000);
});
