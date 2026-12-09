import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { z } from 'zod';
import type { ProjectsService } from '../projects/service.js';
import type { AccountsService } from '../accounts/service.js';
import type { MediaService } from '../media/service.js';
import type { ModelRegistry } from '../pi/models.js';
import type { Workspace } from '../storage/workspace.js';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { atomicWriteFile, atomicWriteJson } from '../infra/atomic-write.js';
import { createZip } from '../infra/zip.js';

export type PlatformId = 'douyin' | 'channels' | 'xiaohongshu' | 'bilibili' | 'youtube' | 'custom';

export interface PlatformDefinition {
  id: PlatformId;
  label: string;
  titleLimit: number;
  summaryLimit: number;
  style: string;
}

export const PLATFORMS: ReadonlyArray<PlatformDefinition> = [
  {
    id: 'douyin',
    label: '抖音',
    titleLimit: 30,
    summaryLimit: 500,
    style: '口语、强钩子、前三秒抓人，话题标签用 # 开头',
  },
  {
    id: 'channels',
    label: '微信视频号',
    titleLimit: 30,
    summaryLimit: 1000,
    style: '克制可信、强调价值与身份感，适合熟人社交传播',
  },
  {
    id: 'xiaohongshu',
    label: '小红书',
    titleLimit: 20,
    summaryLimit: 1000,
    style: '真实体验感、分点清晰、适度情绪价值，少用硬广口气',
  },
  {
    id: 'bilibili',
    label: 'B 站',
    titleLimit: 40,
    summaryLimit: 2000,
    style: '信息密度高、有观点、可玩梗但不过度，尊重社区语感',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    titleLimit: 80,
    summaryLimit: 5000,
    style: '清晰直接、SEO 友好，首句说明视频能解决什么问题',
  },
  {
    id: 'custom',
    label: '自定义平台',
    titleLimit: 60,
    summaryLimit: 2000,
    style: '中性专业，保留原文核心信息',
  },
];

const AdaptationSchema = z.object({
  title: z.string().min(1),
  summary: z.string().min(1),
  tags: z.array(z.string()).default([]),
  coverSuggestion: z.string().default(''),
  notes: z.string().default(''),
});

export type Adaptation = z.infer<typeof AdaptationSchema>;

export interface ExportPackResult {
  recordId: string;
  exportRelPath: string;
  zipRelPath: string;
  adaptation: Adaptation;
  manifest: {
    platform: PlatformId;
    label: string;
    generatedAt: string;
    files: Array<{ name: string; bytes: number; sha256: string }>;
    checksum: string;
  };
}

function platformOf(id: string): PlatformDefinition {
  const found = PLATFORMS.find((platform) => platform.id === id);
  if (found === undefined) {
    throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知目标平台：${id}`);
  }
  return found;
}

function timestampName(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '模型未返回可解析的多平台适配 JSON。');
  }
  return candidate.slice(start, end + 1);
}

export class ExportPackService {
  constructor(
    private readonly db: Db,
    private readonly workspace: Workspace,
    private readonly projects: ProjectsService,
    private readonly accounts: AccountsService,
    private readonly media: MediaService,
    private readonly models: ModelRegistry,
  ) {}

  async generate(projectId: string, platformId: string): Promise<ExportPackResult> {
    const platform = platformOf(platformId);
    const project = this.projects.get(projectId);
    const script = await this.projects.readScript(projectId);
    if (script.content.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法生成平台导出包。');
    }
    const account = project.accountId === null ? null : this.accounts.get(project.accountId);
    const model = await this.models.resolveWithFallback('chat');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: `你是多平台内容运营。按目标平台调性改写标题、简介与话题标签。

严格输出 JSON（不要 Markdown 代码围栏）：
{ "title": "...", "summary": "...", "tags": ["..."], "coverSuggestion": "...", "notes": "发布注意事项" }

硬性限制：title 不超过 ${platform.titleLimit} 字；summary 不超过 ${platform.summaryLimit} 字；tags 3-6 个；只输出 JSON。`,
        messages: [
          {
            role: 'user',
            content: [
              `目标平台：${platform.label}（${platform.style}）`,
              account === null
                ? '账号人设：无'
                : `账号人设：${account.name}｜${account.roleDesc}｜语气：${account.toneStyle}`,
              `项目：${project.title}`,
              '主稿：',
              script.content.slice(0, 6000),
            ].join('\n'),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 2000, signal: AbortSignal.timeout(120_000) },
    );
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        message.errorMessage ?? '平台适配生成失败，请检查模型配置。',
      );
    }
    const raw = message.content
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    let adaptation: Adaptation;
    try {
      const parsed = AdaptationSchema.safeParse(JSON.parse(extractJsonObject(raw)));
      if (!parsed.success) {
        throw new MediaDeskError(
          'ERR_PROVIDER_REQUEST',
          `平台适配结构不符合约定：${parsed.error.issues[0]?.message ?? ''}`,
        );
      }
      adaptation = parsed.data;
    } catch (error) {
      if (error instanceof MediaDeskError) {
        throw error;
      }
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '平台适配结果不是合法 JSON。',
        error instanceof Error ? error.message : undefined,
      );
    }

    const stamp = timestampName();
    const relDir = `exports/${platform.id}_${stamp}`;
    const absoluteDir = this.workspace.resolveProjectPath(project.folderRelPath, relDir);
    await mkdir(absoluteDir, { recursive: true });

    const files: Array<{ name: string; bytes: number; sha256: string }> = [];
    const zipEntries: Array<{ name: string; data: Uint8Array | string }> = [];
    const addText = async (name: string, content: string): Promise<void> => {
      await atomicWriteFile(join(absoluteDir, name), content);
      const bytes = Buffer.from(content, 'utf8');
      files.push({
        name,
        bytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
      zipEntries.push({ name, data: content });
    };

    const post = [
      `# ${adaptation.title}`,
      '',
      adaptation.summary,
      '',
      adaptation.tags.map((tag) => `#${tag.replace(/^#/, '')}`).join(' '),
      adaptation.coverSuggestion.length > 0 ? `\n封面建议：${adaptation.coverSuggestion}` : '',
      adaptation.notes.length > 0 ? `\n发布注意：${adaptation.notes}` : '',
    ]
      .filter((line) => line !== '')
      .join('\n');
    await addText('post.md', post);
    await addText('script.md', script.content);
    const teleprompter = await this.projects.readScriptFile(projectId, 'teleprompter.md');
    if (teleprompter.trim().length > 0) {
      await addText('teleprompter.md', teleprompter);
    }
    const shotList = await this.projects.readScriptFile(projectId, 'shot_list.md');
    if (shotList.trim().length > 0) {
      await addText('shot_list.md', shotList);
    }
    const cover = this.media
      .listAssets(projectId)
      .find(
        (asset) =>
          (asset.kind === 'cover' || asset.kind === 'image') && asset.meta['isCover'] === true,
      );
    if (cover !== undefined) {
      const coverName = `cover${extname(cover.filename).toLowerCase()}`;
      const target = join(absoluteDir, coverName);
      await copyFile(this.media.assetAbsolutePath(cover), target);
      const coverBytes = await readFile(target);
      files.push({
        name: coverName,
        bytes: coverBytes.byteLength,
        sha256: createHash('sha256').update(coverBytes).digest('hex'),
      });
      zipEntries.push({ name: coverName, data: new Uint8Array(coverBytes) });
    }

    const checksum = createHash('sha256')
      .update(files.map((file) => `${file.name}:${file.sha256}`).join('|'))
      .digest('hex');
    const manifest = {
      platform: platform.id,
      label: platform.label,
      generatedAt: nowIso(),
      files,
      checksum,
    };
    await atomicWriteJson(join(absoluteDir, 'manifest.json'), manifest);
    zipEntries.push({ name: 'manifest.json', data: `${JSON.stringify(manifest, null, 2)}\n` });
    const zipBytes = createZip(zipEntries);
    const zipRelPath = `exports/${platform.id}_${stamp}.zip`;
    await atomicWriteFile(
      this.workspace.resolveProjectPath(project.folderRelPath, zipRelPath),
      zipBytes,
    );

    const recordId = randomUUID();
    this.db
      .prepare(
        `INSERT INTO publish_records (id, project_id, platform, status, export_rel_path,
          external_id, published_url, published_at, metrics_json, review_notes, created_at, updated_at)
         VALUES (?, ?, ?, 'exported', ?, NULL, NULL, NULL, '{}', '', ?, ?)`,
      )
      .run(recordId, projectId, platform.id, relDir, nowIso(), nowIso());

    return {
      recordId,
      exportRelPath: relDir,
      zipRelPath,
      adaptation,
      manifest,
    };
  }
}
