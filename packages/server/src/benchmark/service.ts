import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { AccountsService, Account } from '../accounts/service.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import type { CreatorsService, Creator, CreatorWork } from '../creators/service.js';
import type { FrameworksService } from '../frameworks/service.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import { collectCreator } from './collectors.js';
import { buildComparisonMatrix } from './compute.js';
import { buildComparisonPrompt, ComparisonReportSchema, type ComparisonReport } from './report.js';
import type { ComparisonMatrix, CollectorResult } from './types.js';

interface ComparisonRow {
  id: string;
  title: string;
  creator_ids_json: string;
  account_id: string | null;
  metrics_matrix_json: string;
  ai_report_json: string;
  created_at: string;
}

export interface CompareResult {
  comparisonId: string;
  title: string;
  matrix: ComparisonMatrix;
  report: ComparisonReport;
  accountId: string | null;
  createdAt: string;
}

export interface ComparisonSummary {
  id: string;
  title: string;
  creatorIds: string[];
  accountId: string | null;
  matrix: ComparisonMatrix;
  report: ComparisonReport;
  createdAt: string;
}

export function platformFromUrl(url: string): string | null {
  if (/douyin\.com|iesdouyin\.com/i.test(url)) return 'douyin';
  if (/xiaohongshu\.com|xhslink\.com/i.test(url)) return 'xiaohongshu';
  if (/bilibili\.com|b23\.tv/i.test(url)) return 'bilibili';
  if (/youtube\.com|youtu\.be/i.test(url)) return 'youtube';
  return null;
}

export class BenchmarkService {
  constructor(
    private readonly db: Db,
    private readonly creators: CreatorsService,
    private readonly accounts: AccountsService,
    private readonly frameworks: FrameworksService,
    private readonly models: ModelRegistry,
    private readonly getCdp: () => ChromiumCdpDriver,
    private readonly getYoutubeApiKey: () => Promise<string | undefined>,
  ) {}

  async addFromUrl(rawUrl: string): Promise<{ creator: Creator; syncError: string | null }> {
    const url = rawUrl.trim();
    if (url.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请先粘贴对标账号主页链接。');
    }
    const platform = platformFromUrl(url);
    if (platform === null) {
      return this.creators.addFromUrl(url);
    }
    try {
      const collected = await collectCreator({
        platform,
        profileUrl: url,
        cdp: this.getCdp(),
        getYoutubeApiKey: this.getYoutubeApiKey,
      });
      const creator = this.creators.upsertFromCollected(collected.profile);
      this.creators.insertCollectedWorks(creator.id, collected.works);
      return {
        creator: this.creators.getCreator(creator.id),
        syncError: null,
      };
    } catch (error) {
      if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
        throw error;
      }
      const fallback = await this.creators.addFromUrl(url).catch(() => null);
      if (fallback !== null) {
        return {
          creator: fallback.creator,
          syncError:
            fallback.syncError ??
            `专用 Chromium 未能采集主页：${error instanceof Error ? error.message : String(error)}`,
        };
      }
      throw error instanceof MediaDeskError
        ? error
        : new MediaDeskError(
            'ERR_PROVIDER_REQUEST',
            `CDP 采集失败：${error instanceof Error ? error.message : String(error)}；可改用 CSV 补录作品。`,
          );
    }
  }

  async syncViaCdp(
    creatorId: string,
    maxItems = 30,
  ): Promise<{
    creator: Creator;
    synced: number;
    inserted: number;
    source: CollectorResult['source'];
  }> {
    const creator = this.creators.getCreator(creatorId);
    if (creator.profileUrl === null || creator.profileUrl.length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '该对标号缺少主页链接，无法 CDP 采集。');
    }
    const collected = await collectCreator(
      {
        platform: creator.platform,
        uid: creator.uid,
        profileUrl: creator.profileUrl,
        cdp: this.getCdp(),
        getYoutubeApiKey: this.getYoutubeApiKey,
      },
      maxItems,
    );
    this.creators.applyCollectedProfile(creator.id, collected.profile);
    const result = this.creators.insertCollectedWorks(creator.id, collected.works);
    return {
      creator: this.creators.getCreator(creator.id),
      synced: result.synced,
      inserted: result.inserted,
      source: collected.source,
    };
  }

  matrix(creatorIds: string[]): ComparisonMatrix {
    const { creators, worksMap } = this.loadComparisonData(creatorIds);
    return buildComparisonMatrix(
      creators.map((creator) => ({
        creator,
        works: worksMap.get(creator.id) ?? [],
      })),
    );
  }

  async compare(creatorIds: string[], accountId: string | null = null): Promise<CompareResult> {
    const { creators, worksMap } = this.loadComparisonData(creatorIds);
    const matrix = buildComparisonMatrix(
      creators.map((creator) => ({ creator, works: worksMap.get(creator.id) ?? [] })),
    );
    const account = this.resolveAccount(accountId);
    const frameworks = this.frameworks.list();
    const prompt = buildComparisonPrompt({
      creators,
      matrix,
      topWorks: creators.map((creator) => ({
        creatorName: creator.name,
        titles: [...(worksMap.get(creator.id) ?? [])]
          .filter((work) => work.likes !== null)
          .sort((left, right) => (right.likes ?? 0) - (left.likes ?? 0))
          .slice(0, 5)
          .map((work) => work.title),
      })),
      frameworks,
      accountPersona: personaOf(account),
    });
    const report = await completeStructuredJson({
      models: this.models,
      schema: ComparisonReportSchema,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      kind: 'chat',
      maxTokens: 6000,
    });
    const known = new Set(frameworks.map((framework) => framework.id));
    for (const topic of report.actionableTopics) {
      if (!known.has(topic.frameworkId)) {
        throw new MediaDeskError(
          'ERR_AI_SCHEMA_INVALID',
          `AI 返回了不存在的文案框架 ID：${topic.frameworkId}`,
        );
      }
    }
    const id = randomUUID();
    const createdAt = nowIso();
    const title = `横向对比：${creators.map((creator) => creator.name).join(' vs ')}`.slice(0, 80);
    this.db
      .prepare(
        `INSERT INTO benchmark_comparisons
          (id, title, creator_ids_json, account_id, metrics_matrix_json, ai_report_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        title,
        JSON.stringify(creatorIds),
        accountId,
        JSON.stringify({
          matrix,
          creators: creators.map((creator) => ({
            id: creator.id,
            name: creator.name,
            platform: creator.platform,
          })),
          generatedAt: createdAt,
        }),
        JSON.stringify(report),
        createdAt,
      );
    return { comparisonId: id, title, matrix, report, accountId, createdAt };
  }

  listComparisons(): ComparisonSummary[] {
    return this.db
      .prepare('SELECT * FROM benchmark_comparisons ORDER BY created_at DESC')
      .all<ComparisonRow>()
      .map((row) => ({
        id: row.id,
        title: row.title,
        creatorIds: parseJson<string[]>(row.creator_ids_json),
        accountId: row.account_id,
        matrix: parseJson<{ matrix: ComparisonMatrix }>(row.metrics_matrix_json).matrix,
        report: parseJson<ComparisonReport>(row.ai_report_json),
        createdAt: row.created_at,
      }));
  }

  private loadComparisonData(creatorIds: string[]): {
    creators: Creator[];
    worksMap: Map<string, CreatorWork[]>;
  } {
    const unique = [...new Set(creatorIds)];
    if (unique.length < 2 || unique.length > 5) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '横向对比必须勾选 2-5 个对标账号。');
    }
    const creators = unique.map((id) => this.creators.getCreator(id));
    const worksMap = new Map<string, CreatorWork[]>();
    for (const creator of creators) {
      worksMap.set(creator.id, this.creators.listWorks(creator.id));
    }
    return { creators, worksMap };
  }

  private resolveAccount(accountId: string | null): Account | null {
    if (accountId === null || accountId.length === 0) {
      return null;
    }
    return this.accounts.get(accountId);
  }
}

function personaOf(account: Account | null): string {
  if (account === null) {
    return '未指定我方账号人设；面向同赛道普通观众，保持真实、克制、可执行。';
  }
  return [
    `账号：${account.name}`,
    `定位：${account.roleDesc || '未填写'}`,
    `受众：${account.audience || '未填写'}`,
    `语气：${account.toneStyle || '未填写'}`,
  ].join('；');
}

function parseJson<T>(json: string): T {
  return JSON.parse(json) as T;
}
