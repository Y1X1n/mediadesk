import { randomUUID } from 'node:crypto';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { AccountsService, Account } from '../accounts/service.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import type { ProjectsService, Project } from '../projects/service.js';
import type { RadarService } from '../radar/service.js';
import { DeepBreakdownReportSchema } from '../deconstruct/deep-report.js';
import { BUILTIN_FRAMEWORKS } from './builtins.js';
import {
  CopyFrameworkSchema,
  FrameworkDraftSchema,
  FRAMEWORK_CATEGORY_LABELS,
  GeneratedScriptSchema,
  UpdateFrameworkInputSchema,
  type CopyFramework,
  type FrameworkCategory,
  type FrameworkDraft,
} from './schema.js';

interface FrameworkRow {
  id: string;
  name: string;
  category: string;
  summary: string;
  platform_fit_json: string;
  target_duration_sec: number;
  slots_json: string;
  required_facts_json: string;
  constraints_json: string;
  is_builtin: number;
  source_ref_id: string | null;
  usage_count: number;
  created_at: string;
  updated_at: string;
}

export interface GenerateFromFrameworkInput {
  projectId: string;
  frameworkId: string;
  facts: Record<string, string>;
  accountId?: string | null;
}

export interface GenerateFromFrameworkResult {
  framework: CopyFramework;
  project: Project;
  versions: Array<{ relPath: string; label: string; charCount: number }>;
  script: string;
}

function parseJsonArray<T>(json: string): T[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function rowToFramework(row: FrameworkRow): CopyFramework {
  const parsed = CopyFrameworkSchema.safeParse({
    id: row.id,
    name: row.name,
    category: row.category,
    summary: row.summary,
    platformFit: parseJsonArray<string>(row.platform_fit_json),
    targetDurationSec: row.target_duration_sec,
    slots: parseJsonArray(row.slots_json),
    requiredFacts: parseJsonArray(row.required_facts_json),
    constraints: parseJsonArray<string>(row.constraints_json),
    isBuiltin: row.is_builtin === 1,
    sourceRefId: row.source_ref_id,
    usageCount: row.usage_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
  if (!parsed.success) {
    throw new MediaDeskError(
      'ERR_DB',
      `文案框架数据损坏：${row.id}`,
      parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('；'),
    );
  }
  return parsed.data;
}

export function categoryOfReference(platform: string, text: string): FrameworkCategory {
  if (platform === 'wechat') {
    return 'long_article';
  }
  if (/门店|同城|到店|老板/.test(text)) {
    return 'store_local';
  }
  if (/对比|测评|横评/.test(text)) {
    return 'compare_review';
  }
  if (/争议|观点|站队/.test(text)) {
    return 'opinion_debate';
  }
  if (/清单|步骤|三点/.test(text)) {
    return 'checklist';
  }
  if (/故事|踩坑|经历/.test(text)) {
    return 'story_empathy';
  }
  if (/痛点|反差/.test(text)) {
    return 'pain_reversal';
  }
  return 'case_demo';
}

export function normalizePct(values: number[]): number[] {
  if (values.length === 0) {
    return [];
  }
  const clamped = values.map((value) => Math.min(60, Math.max(5, Math.round(value))));
  let sum = clamped.reduce((total, value) => total + value, 0);
  const result = [...clamped];
  let guard = 0;
  while (sum !== 100 && guard < 500) {
    guard += 1;
    if (sum < 100) {
      const index = result.indexOf(Math.min(...result));
      if ((result[index] ?? 0) < 60) {
        result[index] = (result[index] ?? 0) + 1;
        sum += 1;
      } else if (result.every((value) => value >= 60)) {
        break;
      }
    } else {
      const index = result.indexOf(Math.max(...result));
      if ((result[index] ?? 0) > 5) {
        result[index] = (result[index] ?? 0) - 1;
        sum -= 1;
      } else if (result.every((value) => value <= 5)) {
        break;
      }
    }
  }
  return result;
}

export class FrameworksService {
  constructor(
    private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly accounts: AccountsService,
    private readonly models: ModelRegistry,
    private readonly radar: RadarService,
  ) {}

  ensureBuiltins(): { seeded: number; total: number } {
    const now = nowIso();
    let seeded = 0;
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO copy_frameworks
        (id, name, category, summary, platform_fit_json, target_duration_sec, slots_json,
         required_facts_json, constraints_json, is_builtin, source_ref_id, usage_count,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, 0, ?, ?)`,
    );
    for (const framework of BUILTIN_FRAMEWORKS) {
      const result = insert.run(
        framework.id,
        framework.name,
        framework.category,
        framework.summary,
        JSON.stringify(framework.platformFit),
        framework.targetDurationSec,
        JSON.stringify(framework.slots),
        JSON.stringify(framework.requiredFacts),
        JSON.stringify(framework.constraints),
        now,
        now,
      );
      seeded += result.changes;
    }
    return { seeded, total: BUILTIN_FRAMEWORKS.length };
  }

  list(filter: { category?: string; platform?: string; keyword?: string } = {}): CopyFramework[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (filter.category !== undefined && filter.category.length > 0) {
      conditions.push('category = ?');
      params.push(filter.category);
    }
    if (filter.keyword !== undefined && filter.keyword.trim().length > 0) {
      conditions.push('(name LIKE ? OR summary LIKE ?)');
      const like = `%${filter.keyword.trim()}%`;
      params.push(like, like);
    }
    const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;
    const rows = this.db
      .prepare(
        `SELECT * FROM copy_frameworks ${where} ORDER BY is_builtin DESC, usage_count DESC, updated_at DESC`,
      )
      .all<FrameworkRow>(...params);
    const frameworks = rows.map(rowToFramework);
    if (filter.platform === undefined || filter.platform.trim().length === 0) {
      return frameworks;
    }
    return frameworks.filter((framework) => framework.platformFit.includes(filter.platform ?? ''));
  }

  get(id: string): CopyFramework {
    const row = this.db.prepare('SELECT * FROM copy_frameworks WHERE id = ?').get<FrameworkRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `文案框架不存在：${id}`);
    }
    return rowToFramework(row);
  }

  create(input: unknown, sourceRefId: string | null = null): CopyFramework {
    const draft = FrameworkDraftSchema.parse(input);
    const id = randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO copy_frameworks
          (id, name, category, summary, platform_fit_json, target_duration_sec, slots_json,
           required_facts_json, constraints_json, is_builtin, source_ref_id, usage_count,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`,
      )
      .run(
        id,
        draft.name,
        draft.category,
        draft.summary,
        JSON.stringify(draft.platformFit),
        draft.targetDurationSec,
        JSON.stringify(draft.slots),
        JSON.stringify(draft.requiredFacts),
        JSON.stringify(draft.constraints),
        sourceRefId,
        now,
        now,
      );
    return this.get(id);
  }

  update(id: string, input: unknown): CopyFramework {
    const current = this.get(id);
    const patch = UpdateFrameworkInputSchema.parse(input);
    const next: FrameworkDraft = {
      name: patch.name ?? current.name,
      category: patch.category ?? current.category,
      summary: patch.summary ?? current.summary,
      platformFit: patch.platformFit ?? current.platformFit,
      targetDurationSec: patch.targetDurationSec ?? current.targetDurationSec,
      slots: patch.slots ?? current.slots,
      requiredFacts: patch.requiredFacts ?? current.requiredFacts,
      constraints: patch.constraints ?? current.constraints,
    };
    FrameworkDraftSchema.parse(next);
    this.db
      .prepare(
        `UPDATE copy_frameworks SET name = ?, category = ?, summary = ?, platform_fit_json = ?,
          target_duration_sec = ?, slots_json = ?, required_facts_json = ?, constraints_json = ?,
          updated_at = ? WHERE id = ?`,
      )
      .run(
        next.name,
        next.category,
        next.summary,
        JSON.stringify(next.platformFit),
        next.targetDurationSec,
        JSON.stringify(next.slots),
        JSON.stringify(next.requiredFacts),
        JSON.stringify(next.constraints),
        nowIso(),
        id,
      );
    return this.get(id);
  }

  duplicate(id: string): CopyFramework {
    const source = this.get(id);
    return this.create({
      name: `${source.name}（副本）`,
      category: source.category,
      summary: source.summary,
      platformFit: source.platformFit,
      targetDurationSec: source.targetDurationSec,
      slots: source.slots,
      requiredFacts: source.requiredFacts,
      constraints: source.constraints,
    });
  }

  delete(id: string): void {
    const framework = this.get(id);
    if (framework.isBuiltin) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '内置框架不可删除；请复制后再修改。');
    }
    this.db.prepare('DELETE FROM copy_frameworks WHERE id = ?').run(id);
  }

  fromBreakdown(referenceId: string): CopyFramework {
    const existing = this.db
      .prepare('SELECT * FROM copy_frameworks WHERE source_ref_id = ? ORDER BY created_at DESC')
      .get<FrameworkRow>(referenceId);
    if (existing !== undefined) {
      return rowToFramework(existing);
    }
    const reference = this.radar.get(referenceId);
    const parsed = DeepBreakdownReportSchema.safeParse(reference.deepBreakdown);
    if (!parsed.success) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '该素材还没有完整的 8 章节拆解报告，无法沉淀为框架。',
      );
    }
    const report = parsed.data;
    const category = categoryOfReference(
      reference.platform,
      `${reference.title}${report.copyArchitecture.archetypeTag}`,
    );
    const pcts = normalizePct(report.stages.map((stage) => stage.pct));
    const templateSteps = report.fillBlankTemplate.steps;
    const slots = report.stages.map((stage, index) => ({
      stepNo: index + 1,
      name: stage.name,
      pct: pcts[index] ?? 10,
      roleTag: (stage.roleTag === 'hook' ? 'hook' : stage.roleTag === 'cta' ? 'cta' : 'method') as
        'hook' | 'method' | 'cta',
      formula:
        templateSteps[index]?.patternWithSlots ??
        `「{${stage.name}的关键事实}」——${stage.purpose}。`,
      writingTips: `${stage.reusableStructureTip} ${stage.purpose}`.trim(),
      exampleSnippet: stage.transcriptSegment.slice(0, 180),
    }));
    const factKeys = new Map<string, string>();
    for (const slot of slots) {
      for (const match of slot.formula.matchAll(/\{([^{}]+)\}/g)) {
        const label = match[1]?.trim() ?? '';
        if (label.length > 0 && !factKeys.has(label)) {
          factKeys.set(label, `fact_${factKeys.size + 1}`);
        }
      }
    }
    const requiredFacts = [...factKeys.entries()].slice(0, 4).map(([label, key], index) => ({
      key,
      label,
      placeholder: `填写你的真实「${label}」`,
      required: index < 2,
    }));
    if (requiredFacts.length < 2) {
      const fallback = [
        { key: 'case', label: '真实案例', placeholder: '填写你的真实案例', required: true },
        { key: 'numbers', label: '具体数字', placeholder: '填写真实数字', required: true },
      ];
      for (const fact of fallback) {
        if (requiredFacts.length >= 2) {
          break;
        }
        requiredFacts.push(fact);
      }
    }
    const platformFit = knownPlatforms([reference.platform]);
    return this.create(
      {
        name: `${report.fillBlankTemplate.templateName || reference.title}（拆解沉淀）`.slice(
          0,
          60,
        ),
        category,
        summary: report.coreConclusion.viralMechanism.slice(0, 200),
        platformFit,
        targetDurationSec: Math.max(30, Math.min(600, report.quantitative.durationSec)),
        slots,
        requiredFacts,
        constraints: report.fillBlankTemplate.hardConstraints.slice(0, 6),
      },
      referenceId,
    );
  }

  async generateFromFramework(
    input: GenerateFromFrameworkInput,
  ): Promise<GenerateFromFrameworkResult> {
    const framework = this.get(input.frameworkId);
    const project = this.projects.get(input.projectId);
    const missing = framework.requiredFacts.filter(
      (fact) => fact.required && (input.facts[fact.key] ?? '').trim().length === 0,
    );
    if (missing.length > 0) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        `请先填写必填真实事实：${missing.map((fact) => fact.label).join('、')}`,
      );
    }
    const account = this.resolveAccount(input.accountId ?? project.accountId);
    const generated = await completeStructuredJson({
      models: this.models,
      schema: GeneratedScriptSchema,
      systemPrompt: buildFrameworkSystemPrompt(framework, account),
      userPrompt: buildFrameworkUserPrompt({
        projectTitle: project.title,
        goal: project.goal,
        framework,
        facts: input.facts,
        account,
      }),
      kind: 'chat',
      maxTokens: 9000,
    });
    const versions: GenerateFromFrameworkResult['versions'] = [];
    for (const [index, version] of generated.versions.entries()) {
      const saved = await this.projects.saveVersionOnly(project.id, {
        content: version.fullText.trim(),
        label: `框架版${index + 1}·${version.label}`,
        origin: 'ai',
      });
      versions.push({ relPath: saved.relPath, label: saved.label, charCount: saved.charCount });
    }
    const mainScript = generated.versions[0]?.fullText.trim() ?? '';
    await this.projects.setScriptContent(project.id, mainScript);
    const updatedProject = await this.projects.attachFramework(project.id, {
      frameworkId: framework.id,
      factInputs: input.facts,
    });
    this.db
      .prepare(
        'UPDATE copy_frameworks SET usage_count = usage_count + 1, updated_at = ? WHERE id = ?',
      )
      .run(nowIso(), framework.id);
    return {
      framework: this.get(framework.id),
      project: updatedProject,
      versions,
      script: mainScript,
    };
  }

  private resolveAccount(accountId: string | null): Account | null {
    if (accountId === null || accountId.length === 0) {
      return null;
    }
    return this.accounts.get(accountId);
  }
}

function knownPlatforms(values: string[]): string[] {
  const allowed = new Set([
    'douyin',
    'xiaohongshu',
    'bilibili',
    'channels',
    'wechat',
    'youtube',
    'x',
  ]);
  const result = values.filter((value) => allowed.has(value));
  return result.length > 0 ? result : ['douyin'];
}

function buildFrameworkSystemPrompt(framework: CopyFramework, account: Account | null): string {
  const persona =
    account === null
      ? '未绑定账号人设：使用真实、克制、口语化的第一人称。'
      : [
          `账号：${account.name}`,
          `定位：${account.roleDesc || '未填写'}`,
          `受众：${account.audience || '未填写'}`,
          `语气：${account.toneStyle || '未填写'}`,
          `口头禅：${account.catchphrases.join('、') || '无'}`,
          `禁忌词：${account.tabooWords.join('、') || '无'}`,
          '必须严格遵守人设与禁忌词，不得套用其他账号语气。',
        ].join('\n');
  const slotText = framework.slots
    .map(
      (slot) =>
        `${slot.stepNo}. ${slot.name}（${slot.pct}%，${slot.roleTag}）：${slot.formula}\n   要点：${slot.writingTips}`,
    )
    .join('\n');
  return [
    '你是 MediaDesk 的资深短视频编导，唯一任务是把编导提供的真实事实填进指定文案框架，生成 3 版可直接开拍的完整口播稿。',
    `框架：${framework.name}（${FRAMEWORK_CATEGORY_LABELS[framework.category]}）`,
    `框架目标时长：${framework.targetDurationSec} 秒`,
    `框架槽位（占比必须保留，顺序不得改变）：\n${slotText}`,
    `硬约束：\n${framework.constraints.map((item) => `- ${item}`).join('\n')}`,
    `账号人设：\n${persona}`,
    '铁律：',
    '1. 只能使用用户提供的真实事实；绝不编造数字、案例、身份、资质与用户评价。事实不足时用中性表达绕开，不得虚构。',
    '2. 3 版必须是不同切入角（如：结果先行 / 踩坑复盘 / 反常识观点），但都严格套用同一框架槽位与占比。',
    '3. fullText 是完整分段口播稿：每段用「【步骤名 · pct%】」开头，下面写可直接念的口语文本；段落顺序与 framework.slots 完全一致。',
    '4. segments 数组必须逐段对应 slots，stepNo/name/pct 与框架一致，spokenText 是该段口播原文。',
    '5. 全文口语化、短句、有画面感；禁止 Markdown 表格、禁止“大家好”、禁止 AI 腔套话。',
    '只输出 JSON：{"versions":[{"label":"","angle":"","segments":[{"stepNo":1,"name":"","pct":0,"spokenText":""}],"fullText":""}]}',
  ].join('\n\n');
}

function buildFrameworkUserPrompt(input: {
  projectTitle: string;
  goal: string;
  framework: CopyFramework;
  facts: Record<string, string>;
  account: Account | null;
}): string {
  const factLines = input.framework.requiredFacts
    .map((fact) => {
      const value = (input.facts[fact.key] ?? '').trim();
      return `- ${fact.label}（${fact.key}${fact.required ? '，必填' : '，可选'}）：${value.length > 0 ? value : '未提供'}`;
    })
    .join('\n');
  const extra = Object.entries(input.facts)
    .filter(([key]) => !input.framework.requiredFacts.some((fact) => fact.key === key))
    .map(([key, value]) => `- ${key}：${value}`)
    .join('\n');
  return [
    `项目标题：${input.projectTitle}`,
    `项目目标：${input.goal || '未填写'}`,
    `真实事实（只能使用这些）：\n${factLines}${extra.length > 0 ? `\n${extra}` : ''}`,
    `请按框架生成 3 版脚本，每版 3 段以上，确保口播时长接近 ${input.framework.targetDurationSec} 秒。`,
  ].join('\n\n');
}

export function assertFrameworkDraft(input: unknown): FrameworkDraft {
  return FrameworkDraftSchema.parse(input);
}
