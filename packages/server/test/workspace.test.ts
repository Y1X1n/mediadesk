import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { buildProjectFolderName, Workspace } from '../src/storage/workspace.js';
import { PathGuard } from '../src/infra/path-guard.js';

let root: string;
let workspace: Workspace;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-ws-'));
  workspace = new Workspace(root);
  await workspace.ensureLayout();
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function createFolder(): Promise<string> {
  const folderRelPath = buildProjectFolderName(
    '12345678-abcd',
    '冬季门店引流',
    '2026-12-09T10:00:00.000Z',
  );
  await workspace.createProjectFolder({
    id: '12345678-abcd',
    title: '冬季门店引流',
    stage: 'idea',
    goal: '',
    accountId: null,
    folderRelPath,
    sourceRefId: null,
    sourceAngleId: null,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt: '2026-12-09T10:00:00.000Z',
  });
  return folderRelPath;
}

describe('透明项目文件夹与稿件版本', () => {
  test('创建项目目录并生成透明文件', async () => {
    const folder = await createFolder();
    expect(folder.startsWith('20261209_12345678_')).toBe(true);
    const script = await readFile(join(root, 'projects', folder, 'script.md'), 'utf8');
    expect(script).toBe('');
    const meta = JSON.parse(
      await readFile(join(root, 'projects', folder, 'project.json'), 'utf8'),
    ) as { title: string };
    expect(meta.title).toBe('冬季门店引流');
  });

  test('保存主稿时生成版本快照并阻止旧时间戳覆盖', async () => {
    const folder = await createFolder();
    const first = await workspace.saveMainScript({
      folderRelPath: folder,
      content: '第一版内容',
      origin: 'human',
      label: '人工保存',
      forceSnapshot: true,
    });
    expect(first.saved).toBe(true);
    expect(first.version?.relPath.startsWith('versions/001_human_')).toBe(true);

    const versions = await workspace.listVersionFiles(folder);
    expect(versions).toHaveLength(1);
    expect(versions[0]?.charCount).toBe(5);

    const conflict = await workspace.saveMainScript({
      folderRelPath: folder,
      content: '想强行覆盖',
      expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
    });
    expect(conflict.saved).toBe(false);
    expect(conflict.conflict?.currentUpdatedAt).toBeTruthy();

    const current = await workspace.readMainScript(folder);
    expect(current.content).toBe('第一版内容');
    expect(current.charCount).toBe(5);
  });

  test('AI 生成内容默认进入版本而不是静默覆盖', async () => {
    const folder = await createFolder();
    await workspace.saveMainScript({
      folderRelPath: folder,
      content: '人工主稿',
      origin: 'human',
      label: '人工保存',
    });
    const updatedAt = (await workspace.readMainScript(folder)).updatedAt;
    const saved = await workspace.saveMainScript({
      folderRelPath: folder,
      content: 'AI 版本',
      origin: 'ai',
      label: '故事切入版',
      expectedUpdatedAt: updatedAt,
    });
    expect(saved.saved).toBe(true);
    expect(saved.version?.origin).toBe('ai');
    const versions = await workspace.listVersionFiles(folder);
    expect(versions.some((version) => version.origin === 'ai')).toBe(true);
  });

  test('路径穿越与绝对路径被拒绝', () => {
    const guard = new PathGuard(root);
    expect(() => guard.resolve('../outside.txt')).toThrow();
    expect(() => guard.resolve('projects/../../escape.md')).toThrow();
    expect(() => guard.resolve('C:\\windows\\system.ini')).toThrow();
    expect(() => guard.resolve('/etc/passwd')).toThrow();
    expect(guard.resolve('projects/demo/script.md').startsWith(root)).toBe(true);
  });
});
