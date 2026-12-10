import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../storage/db.js';
import type { ProjectsService } from '../projects/service.js';
import type { AccountsService } from '../accounts/service.js';
import type { ModelRegistry } from '../pi/models.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';

export interface PublishMetrics {
  views?: number;
  likes?: number;
  favorites?: number;
  comments?: number;
  shares?: number;
  followersGained?: number;
}

export interface PublishRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  platform: string;
  status: string;
  exportRelPath: string | null;
  externalId: string | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  metrics: PublishMetrics;
  reviewNotes: string;
  createdAt: string;
  updatedAt: string;
}

interface RecordRow {
  id: string;
  project_id: string;
  project_title?: string;
  platform: string;
  status: string;
  export_rel_path: string | null;
  external_id: string | null;
  published_url: string | null;
  published_at: string | null;
  metrics_json: string;
  review_notes: string;
  created_at: string;
  updated_at: string;
}

const MetricsSchema = z.object({
  views: z.number().int().nonnegative().optional(),
  likes: z.number().int().nonnegative().optional(),
  favorites: z.number().int().nonnegative().optional(),
  comments: z.number().int().nonnegative().optional(),
  shares: z.number().int().nonnegative().optional(),
  followersGained: z.number().int().optional(),
});

const AnalysisSchema = z.object({
  summary: z.string().min(1),
  insights: z.array(z.string()).min(1),
  rules: z.array(z.string()).min(2).max(3),
});

export type ReviewAnalysis = z.infer<typeof AnalysisSchema>;

function parseMetrics(text: string): PublishMetrics {
  try {
    const parsed: unknown = JSON.parse(text);
    const result = MetricsSchema.safeParse(parsed);
    return result.success ? result.data : {};
  } catch {
    return {};
  }
}

function rowToRecord(row: RecordRow): PublishRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    projectTitle: row.project_title ?? '',
    platform: row.platform,
    status: row.status,
    exportRelPath: row.export_rel_path,
    externalId: row.external_id,
    publishedUrl: row.published_url,
    publishedAt: row.published_at,
    metrics: parseMetrics(row.metrics_json),
    reviewNotes: row.review_notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '模型未返回可解析的复盘 JSON。');
  }
  return candidate.slice(start, end + 1);
}

export class ReviewService {
  constructor(
    private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly accounts: AccountsService,
    private readonly models: ModelRegistry,
  ) {}

  listRecords(projectId?: string): PublishRecord[] {
    const rows =
      projectId === undefined
        ? this.db
            .prepare(
              `SELECT publish_records.*, projects.title AS project_title
               FROM publish_records LEFT JOIN projects ON projects.id = publish_records.project_id
               ORDER BY publish_records.updated_at DESC`,
            )
            .all<RecordRow>()
        : this.db
            .prepare(
              `SELECT publish_records.*, projects.title AS project_title
               FROM publish_records LEFT JOIN projects ON projects.id = publish_records.project_id
               WHERE publish_records.project_id = ?
               ORDER BY publish_records.updated_at DESC`,
            )
            .all<RecordRow>(projectId);
    return rows.map(rowToRecord);
  }

  getRecord(id: string): PublishRecord {
    const row = this.db
      .prepare(
        `SELECT publish_records.*, projects.title AS project_title
         FROM publish_records LEFT JOIN projects ON projects.id = publish_records.project_id
         WHERE publish_records.id = ?`,
      )
      .get<RecordRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `发布记录不存在：${id}`);
    }
    return rowToRecord(row);
  }

  createRecord(input: {
    projectId: string;
    platform: string;
    status?: string;
    publishedUrl?: string | null;
    publishedAt?: string | null;
    metrics?: PublishMetrics;
    reviewNotes?: string;
  }): PublishRecord {
    this.projects.get(input.projectId);
    const id = randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO publish_records (id, project_id, platform, status, export_rel_path,
          external_id, published_url, published_at, metrics_json, review_notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.platform,
        input.status ?? 'exported',
        input.publishedUrl ?? null,
        input.publishedAt ?? null,
        JSON.stringify(input.metrics ?? {}),
        input.reviewNotes ?? '',
        now,
        now,
      );
    return this.getRecord(id);
  }

  updateRecord(
    id: string,
    patch: {
      status?: string;
      publishedUrl?: string | null;
      publishedAt?: string | null;
      metrics?: PublishMetrics;
      reviewNotes?: string;
    },
  ): PublishRecord {
    const current = this.getRecord(id);
    this.db
      .prepare(
        `UPDATE publish_records SET status = ?, published_url = ?, published_at = ?,
          metrics_json = ?, review_notes = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        patch.status ?? current.status,
        patch.publishedUrl === undefined ? current.publishedUrl : patch.publishedUrl,
        patch.publishedAt === undefined ? current.publishedAt : patch.publishedAt,
        JSON.stringify(patch.metrics === undefined ? current.metrics : patch.metrics),
        patch.reviewNotes ?? current.reviewNotes,
        nowIso(),
        id,
      );
    return this.getRecord(id);
  }

  async analyze(id: string): Promise<ReviewAnalysis> {
    const record = this.getRecord(id);
    const project = this.projects.get(record.projectId);
    const script = await this.projects.readScript(record.projectId);
    const account = project.accountId === null ? null : this.accounts.get(project.accountId);
    const history = this.listRecords()
      .filter((item) => item.id !== id && item.platform === record.platform)
      .slice(0, 10);
    const model = await this.models.resolveWithFallback('chat');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: `你是内容数据复盘教练。根据真实发布数据与脚本结构，给出可执行洞察与可沉淀规律。

严格输出 JSON（不要 Markdown 代码围栏）：
{ "summary": "一句话总评", "insights": ["洞察1", "洞察2"], "rules": ["2-3 条可复用到下一条内容的具体规律"] }
只基于给定数据，不编造。中文回答。`,
        messages: [
          {
            role: 'user',
            content: [
              `项目：${project.title}`,
              account === null ? '账号：未关联' : `账号：${account.name}｜${account.roleDesc}`,
              `平台：${record.platform}`,
              `当前数据：${JSON.stringify(record.metrics)}`,
              `发布链接：${record.publishedUrl ?? '未填写'}`,
              `脚本节选：\n${script.content.slice(0, 3000)}`,
              history.length === 0
                ? '暂无同平台历史记录。'
                : `同平台历史：\n${history
                    .map(
                      (item) =>
                        `- ${item.projectTitle}：${JSON.stringify(item.metrics)}${item.reviewNotes.length > 0 ? `｜备注：${item.reviewNotes.slice(0, 200)}` : ''}`,
                    )
                    .join('\n')}`,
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
        message.errorMessage ?? '复盘分析失败，请检查模型配置。',
      );
    }
    const raw = message.content
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJsonObject(raw));
    } catch (error) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '复盘结果不是合法 JSON。',
        error instanceof Error ? error.message : undefined,
      );
    }
    const result = AnalysisSchema.safeParse(parsed);
    if (!result.success) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `复盘结构不符合约定：${result.error.issues[0]?.message ?? ''}`,
      );
    }
    return result.data;
  }

  async confirmReview(
    id: string,
    rules: string[],
  ): Promise<{ record: PublishRecord; accountUpdated: boolean }> {
    const record = this.getRecord(id);
    const project = this.projects.get(record.projectId);
    if (project.accountId === null) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '项目未关联账号，无法写入账号手册。请先在工作台为项目关联账号。',
      );
    }
    const cleaned = rules.map((rule) => rule.trim()).filter((rule) => rule.length > 0);
    if (cleaned.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '没有可写入的复盘规律。');
    }
    await this.accounts.appendLearnedNotes(project.accountId, cleaned);
    const note = `AI 复盘沉淀（${nowIso()}）：\n${cleaned.map((rule) => `- ${rule}`).join('\n')}`;
    const updated = this.updateRecord(id, {
      reviewNotes:
        record.reviewNotes.trim().length === 0 ? note : `${record.reviewNotes}\n\n${note}`,
    });
    return { record: updated, accountUpdated: true };
  }
}
