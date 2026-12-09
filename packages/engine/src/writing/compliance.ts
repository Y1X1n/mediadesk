import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import type { ProjectsService } from '../projects/service.js';
import type { AccountsService } from '../accounts/service.js';

export type ComplianceCategory =
  'extreme' | 'traffic_diversion' | 'income_promise' | 'medical_claim' | 'account_taboo';

export interface ComplianceHit {
  id: string;
  start: number;
  end: number;
  matchedText: string;
  category: ComplianceCategory;
  severity: 'high' | 'medium';
  reason: string;
  safeReplacement: string;
  source: 'local' | 'ai';
}

interface RuleTerm {
  term: string;
  safeReplacement: string;
}

const RULES: Record<Exclude<ComplianceCategory, 'account_taboo'>, RuleTerm[]> = {
  extreme: [
    { term: '最全', safeReplacement: '较全' },
    { term: '全网第一', safeReplacement: '较受欢迎' },
    { term: '全网最低', safeReplacement: '价格较低' },
    { term: '绝对', safeReplacement: '通常' },
    { term: '100%', safeReplacement: '多数情况下' },
    { term: '百分百', safeReplacement: '多数情况下' },
    { term: '顶级', safeReplacement: '优选' },
    { term: '国家级', safeReplacement: '较高标准' },
    { term: '唯一', safeReplacement: '少见' },
    { term: '永久', safeReplacement: '长期' },
    { term: '彻底根治', safeReplacement: '明显改善' },
    { term: '零风险', safeReplacement: '风险较低' },
    { term: '包过', safeReplacement: '通过率较高' },
    { term: '必涨', safeReplacement: '有望提升' },
  ],
  traffic_diversion: [
    { term: '加微信', safeReplacement: '在评论区交流' },
    { term: '加V', safeReplacement: '在评论区交流' },
    { term: '私信领', safeReplacement: '关注后查看' },
    { term: '主页加群', safeReplacement: '关注后续内容' },
    { term: '扫码进群', safeReplacement: '关注后续内容' },
    { term: '点击左下角加我', safeReplacement: '关注后续内容' },
    { term: 'VX', safeReplacement: '评论区' },
    { term: '微信号', safeReplacement: '评论区' },
    { term: '扣1发链接', safeReplacement: '评论区交流' },
  ],
  income_promise: [
    { term: '躺赚', safeReplacement: '收益相对稳定' },
    { term: '日入过万', safeReplacement: '收入可观' },
    { term: '月入十万', safeReplacement: '收入可观' },
    { term: '稳赚不赔', safeReplacement: '风险相对可控' },
    { term: '暴富', safeReplacement: '改善收入' },
    { term: '无脑赚钱', safeReplacement: '操作相对简单' },
    { term: '轻松翻倍', safeReplacement: '有机会提升' },
  ],
  medical_claim: [
    { term: '包治', safeReplacement: '有助于' },
    { term: '根治', safeReplacement: '改善' },
    { term: '抗癌', safeReplacement: '有益健康' },
    { term: '防癌', safeReplacement: '有益健康' },
    { term: '减肥神效', safeReplacement: '辅助体重管理' },
    { term: '降三高', safeReplacement: '健康管理' },
    { term: '一抹就好', safeReplacement: '可能有所改善' },
  ],
};

const CATEGORY_REASON: Record<ComplianceCategory, string> = {
  extreme: '极限词/绝对化表达，平台审核高风险',
  traffic_diversion: '站外硬导流，易触发限流或违规',
  income_promise: '夸大收益承诺，涉嫌误导消费者',
  medical_claim: '医疗功效断言，存在合规风险',
  account_taboo: '命中当前账号自定义禁忌词',
};

const CATEGORY_SEVERITY: Record<ComplianceCategory, 'high' | 'medium'> = {
  extreme: 'high',
  traffic_diversion: 'high',
  income_promise: 'high',
  medical_claim: 'high',
  account_taboo: 'medium',
};

const AiHitsSchema = z.object({
  hits: z.array(
    z.object({
      start: z.number().int().nonnegative(),
      end: z.number().int().positive(),
      matchedText: z.string(),
      category: z.string(),
      severity: z.enum(['high', 'medium']),
      reason: z.string(),
      safeReplacement: z.string(),
    }),
  ),
});

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function scanLocalCompliance(text: string, tabooWords: string[] = []): ComplianceHit[] {
  const hits: ComplianceHit[] = [];
  const push = (term: string, safeReplacement: string, category: ComplianceCategory): void => {
    if (term.trim().length === 0) return;
    const pattern = new RegExp(escapeRegExp(term), 'gi');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1;
        continue;
      }
      hits.push({
        id: `hit-${hits.length}`,
        start: match.index,
        end: match.index + match[0].length,
        matchedText: match[0],
        category,
        severity: CATEGORY_SEVERITY[category],
        reason: CATEGORY_REASON[category],
        safeReplacement,
        source: 'local',
      });
    }
  };
  for (const [category, terms] of Object.entries(RULES) as Array<
    [Exclude<ComplianceCategory, 'account_taboo'>, RuleTerm[]]
  >) {
    for (const rule of terms) {
      push(rule.term, rule.safeReplacement, category);
    }
  }
  for (const taboo of tabooWords) {
    push(taboo, '', 'account_taboo');
  }
  return resolveOverlaps(hits);
}

export function resolveOverlaps(hits: ComplianceHit[]): ComplianceHit[] {
  const sorted = [...hits].sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const kept: ComplianceHit[] = [];
  for (const hit of sorted) {
    const last = kept[kept.length - 1];
    if (last !== undefined && hit.start < last.end) {
      const hitLength = hit.end - hit.start;
      const lastLength = last.end - last.start;
      if (hitLength > lastLength) {
        kept[kept.length - 1] = hit;
      }
      continue;
    }
    kept.push(hit);
  }
  return kept.map((hit, index) => ({ ...hit, id: `hit-${index}` }));
}

/** 倒序（从后往前）替换，避免前段替换导致索引偏移。 */
export function applyReplacementsDescending(
  text: string,
  replacements: Array<{ start: number; end: number; safeReplacement: string }>,
): string {
  const sorted = [...replacements].sort((a, b) => b.start - a.start);
  let output = text;
  for (const replacement of sorted) {
    if (
      replacement.start < 0 ||
      replacement.end > output.length ||
      replacement.end <= replacement.start
    ) {
      continue;
    }
    output =
      output.slice(0, replacement.start) +
      replacement.safeReplacement +
      output.slice(replacement.end);
  }
  return output;
}

export class ComplianceService {
  constructor(
    private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly accounts: AccountsService,
    private readonly models: ModelRegistry,
  ) {}

  private tabooWords(projectId: string): string[] {
    const project = this.projects.get(projectId);
    if (project.accountId === null) return [];
    return this.accounts.get(project.accountId).tabooWords;
  }

  async scanCompliance(
    projectId: string,
    text?: string,
    useAi = false,
  ): Promise<{ content: string; hits: ComplianceHit[]; aiUsed: boolean }> {
    const content = text ?? (await this.projects.readScript(projectId)).content;
    const local = scanLocalCompliance(content, this.tabooWords(projectId));
    if (!useAi) {
      return { content, hits: local, aiUsed: false };
    }
    const ai = await completeStructuredJson({
      models: this.models,
      schema: AiHitsSchema,
      systemPrompt:
        '你是中文短视频合规审稿编辑。找出隐性夸大断言、绝对化结论、替用户下结论的话术，输出 JSON {"hits":[{"start":0,"end":2,"matchedText":"","category":"extreme","severity":"high","reason":"","safeReplacement":""}]}。start/end 必须是原文精确字符区间；无法确定时不要输出。',
      userPrompt: `原文（长度 ${content.length}）：\n${content}`,
      kind: 'utility',
      maxTokens: 2500,
    });
    const aiHits: ComplianceHit[] = ai.hits
      .filter((hit) => hit.start >= 0 && hit.end > hit.start && hit.end <= content.length)
      .map((hit, index) => ({
        id: `ai-${index}`,
        start: hit.start,
        end: hit.end,
        matchedText: content.slice(hit.start, hit.end),
        category: 'extreme',
        severity: hit.severity,
        reason: hit.reason || 'AI 语境复核发现的隐性夸大表达',
        safeReplacement: hit.safeReplacement,
        source: 'ai',
      }));
    return {
      content,
      hits: resolveOverlaps([...local, ...aiHits]),
      aiUsed: true,
    };
  }

  async applyFixes(
    projectId: string,
    content: string,
    fixIds: string[],
  ): Promise<{
    content: string;
    applied: number;
    backupRelPath: string;
    saved: boolean;
  }> {
    const scanned = await this.scanCompliance(projectId, content, false);
    const targets =
      fixIds.length === 0 ? scanned.hits : scanned.hits.filter((hit) => fixIds.includes(hit.id));
    if (targets.length === 0) {
      return { content, applied: 0, backupRelPath: '', saved: false };
    }
    const fixed = applyReplacementsDescending(
      content,
      targets.map((hit) => ({
        start: hit.start,
        end: hit.end,
        safeReplacement: hit.safeReplacement,
      })),
    );
    const backup = await this.projects.saveVersionOnly(projectId, {
      content,
      label: '合规修复前备份',
      origin: 'human',
    });
    const current = await this.projects.readScript(projectId);
    const save = await this.projects.saveScript(projectId, {
      content: fixed,
      expectedUpdatedAt: current.updatedAt,
      origin: 'human',
      label: '合规修复',
      forceSnapshot: true,
    });
    if (!save.saved) {
      throw new MediaDeskError('ERR_CONFLICT', '主稿在外部被修改，请重新加载后再修复。');
    }
    return {
      content: fixed,
      applied: targets.length,
      backupRelPath: backup.relPath,
      saved: true,
    };
  }
}
