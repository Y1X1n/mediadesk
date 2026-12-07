import { z } from 'zod';
import { MdeskError, accountIdSchema, sheetIdSchema } from '@mediadesk/core';

export const emptyInput = z.object({}).strict();
export const accountInput = z.object({ accountId: accountIdSchema }).strict();

/** 创建首个账号（桌面引导）：id 走 accountIdSchema，mode 1/2/3，name/role/audience 可选。 */
export const accountCreateSchema = z
  .object({
    id: accountIdSchema,
    mode: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    name: z.string().min(1).max(80).optional(),
    role: z.string().min(1).max(80).optional(),
    audience: z.string().min(1).max(200).optional(),
  })
  .strict();
export const sheetInput = z
  .object({ accountId: accountIdSchema, sheetId: sheetIdSchema })
  .strict();
export const taskIdSchema = z.string().regex(/^t_[a-f0-9]{8}$/);
export const taskIdInputSchema = z.object({ taskId: taskIdSchema }).strict();

export const createSheetTaskSchema = z
  .object({
    accountId: accountIdSchema,
    idea: z.string().min(1).max(2000),
    goal: z.enum(['traffic', 'persona', 'conversion']),
    framework: z.string().min(1).max(300).optional(),
    corpusIds: z.array(z.string().min(1).max(100)).max(10).optional(),
  })
  .strict();

export const scriptTaskSchema = z
  .object({
    accountId: accountIdSchema,
    sheetId: sheetIdSchema,
    /** 显式离线演示（fixture）；缺省走真实模型 providers.json。 */
    offline: z.boolean().optional(),
  })
  .strict();

export const scriptVersionRecordSchema = z
  .object({
    accountId: accountIdSchema,
    sheetId: sheetIdSchema,
    content: z.string().min(1).max(20_000),
    author: z.string().min(1).max(80),
    factRefs: z.array(z.string().min(1).max(500)).max(50).optional(),
  })
  .strict();

export const scriptVersionSelectSchema = z
  .object({
    accountId: accountIdSchema,
    sheetId: sheetIdSchema,
    versionId: z.string().regex(/^sv_[a-f0-9]{8}$/),
    confirmFacts: z.boolean().optional(),
  })
  .strict();

export const scriptVersionTeleprompterSchema = z
  .object({
    accountId: accountIdSchema,
    sheetId: sheetIdSchema,
    versionId: z.string().regex(/^sv_[a-f0-9]{8}$/),
  })
  .strict();

export const selectTaskSchema = scriptTaskSchema
  .extend({ variantId: z.enum(['v1', 'v2', 'v3']) })
  .strict();

export const deconstructCreateSheetSchema = sheetInput
  .extend({ goal: z.enum(['traffic', 'persona', 'conversion']) })
  .strict();

export const clipboardWriteSchema = z.object({ text: z.string().min(1).max(200_000) }).strict();

/** 公众号发布：只接受账号/制片单/动作，不接受任何密钥或本地路径。 */
export const wechatPublishSchema = sheetInput
  .extend({ action: z.enum(['draft', 'publish']) })
  .strict();

/** 公众号导入/排版：正文为字符串，不传路径；主题与字段长度严格限制。 */
export const wechatGenerateSchema = sheetInput
  .extend({
    source: z.string().min(1).max(200_000),
    title: z.string().min(1).max(32),
    author: z.string().min(1).max(16),
    digest: z.string().min(1).max(120),
    theme: z.enum(['minimal', 'magazine', 'warm', 'tech', 'editorial']),
    humanize: z.boolean().optional(),
  })
  .strict();

/** 发布中心（PUB3）：只接受 publish task ID（pt_xxxxxxxx）与可选备注，不接受路径/密钥。 */
const publishTaskIdSchema = z.string().regex(/^pt_[a-f0-9]{8}$/);
export const publishTaskInputSchema = z.object({ taskId: publishTaskIdSchema }).strict();
export const publishManualCompleteSchema = z
  .object({ taskId: publishTaskIdSchema, note: z.string().max(500).optional() })
  .strict();

export const taskFilterSchema = z
  .object({
    status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']).optional(),
    type: z.enum(['sheet_new', 'script_generate', 'sheet_select', 'prep_generate']).optional(),
  })
  .strict();

export const artifactPreviewInputSchema = sheetInput
  .extend({ path: z.string().min(1).max(500) })
  .strict();

const radarItemIdSchema = z.string().regex(/^r_[a-f0-9]{8}$/);

export const radarFilterSchema = z
  .object({
    keyword: z.string().min(1).max(200).optional(),
    source: z.string().regex(/^[a-z][a-z0-9_]{2,31}$/).optional(),
    sourceKind: z.enum(['youtube', 'github', 'rss', 'user_import', 'commercial_api']).optional(),
    form: z.enum(['video', 'article', 'repository', 'post']).optional(),
    publishedFrom: z.string().max(40).optional(),
    publishedTo: z.string().max(40).optional(),
    lowFanOnly: z.boolean().optional(),
    lowFanThreshold: z.number().int().min(0).max(1_000_000_000).optional(),
    sort: z
      .enum(['imported_at_desc', 'published_at_desc', 'likes_desc', 'followers_desc', 'like_fan_ratio_desc'])
      .optional(),
    page: z.number().int().min(1).max(10_000).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    todayOnly: z.boolean().optional(),
  })
  .strict();

export const radarAddTopicSchema = z
  .object({
    accountId: accountIdSchema,
    radarItemId: radarItemIdSchema,
    note: z.string().max(2000).optional(),
  })
  .strict();

export const radarRemoveTopicSchema = z
  .object({ accountId: accountIdSchema, topicId: radarItemIdSchema })
  .strict();

const rewriteCommentSchema = z
  .object({
    id: z.string().min(1).max(100),
    text: z.string().min(1).max(2000),
    source: z.enum(['official_api', 'user_export']),
    authorized: z.literal(true),
  })
  .strict();

export const rewriteRunSchema = sheetInput
  .extend({
    sourceText: z.string().min(1).max(20_000).optional(),
    comments: z.array(rewriteCommentSchema).max(50).optional(),
  })
  .strict();

export const rewriteFinalizeSchema = sheetInput
  .extend({
    style: z.enum(['oral', 'insight', 'story']),
    titleIndex: z.number().int().min(0).max(11).optional(),
    force: z.boolean().optional(),
  })
  .strict();

export const onboardingUpdateSchema = z
  .object({
    root: z.string().min(1).max(500).nullable().optional(),
    accountId: z.string().min(1).max(64).nullable().optional(),
    providersConfigured: z.boolean().optional(),
    asrMode: z.enum(['cloud', 'local']).nullable().optional(),
    cloudConsent: z.boolean().optional(),
    complianceAccepted: z.boolean().optional(),
    skipped: z.boolean().optional(),
  })
  .strict();

export const secureSetSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_.:-]{1,63}$/),
    value: z.string().min(1).max(8192),
  })
  .strict();

export const secureRemoveSchema = z.object({ name: z.string().regex(/^[a-z][a-z0-9_.:-]{1,63}$/) }).strict();

export function parseInput<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'IPC 入参非法', {
      remediation: '检查调用参数后重试',
      details: { issues: result.error.issues.map((issue) => issue.message) },
    });
  }
  return result.data;
}

export const connectorConnectSchema = z
  .object({
    platform: z.string().min(1).max(32),
    displayName: z.string().min(1).max(80),
    authKind: z.enum(['oauth2', 'api_key', 'appid_secret', 'manual_import']),
    accountId: accountIdSchema.optional(),
    externalId: z.string().min(1).max(200).optional(),
    fields: z.record(z.string().min(1).max(40), z.string().min(1).max(8192)).optional(),
    envKeys: z.array(z.string().regex(/^[A-Z][A-Z0-9_]+$/)).max(10).optional(),
  })
  .strict();

export const connectorAccountSchema = z
  .object({
    platformAccountId: z.string().regex(/^pa_[a-f0-9]{8}$/),
    accountId: accountIdSchema.optional(),
  })
  .strict();

export const connectorListSchema = z.object({ accountId: accountIdSchema.optional() }).strict();

export const dataCenterSummarySchema = z
  .object({ accountId: accountIdSchema, windowDays: z.union([z.literal(7), z.literal(14)]) })
  .strict();

export const metricsImportSchema = z
  .object({ accountId: accountIdSchema, content: z.string().min(1).max(2_000_000) })
  .strict();

export const radarImportSchema = z
  .object({
    accountId: accountIdSchema,
    filePath: z.string().min(1).max(4096),
  })
  .strict();

const angleLocatorInputSchema = z
  .object({
    kind: z.enum(['time', 'sentence', 'manual']),
    startMs: z.number().int().min(0).optional(),
    endMs: z.number().int().min(1).optional(),
    quote: z.string().min(1).max(500).optional(),
  })
  .strict();

const referenceSegmentSchema = z
  .object({
    start_ms: z.number().int().min(0),
    end_ms: z.number().int().min(1),
    text: z.string().min(1).max(2000),
    speaker: z.string().max(120).optional(),
  })
  .strict();

export const directorExtractSchema = z
  .object({
    accountId: accountIdSchema,
    referenceId: z.string().regex(/^ref_[a-f0-9]{8}$/),
    segments: z.array(referenceSegmentSchema).max(500).optional(),
  })
  .strict();

/** F02：从拆解报告段落提取角度（来源作品需已存在）。 */
export const directorExtractFromReportSchema = z
  .object({
    accountId: accountIdSchema,
    referenceId: z.string().regex(/^ref_[a-f0-9]{8}$/),
    sheetId: sheetIdSchema,
  })
  .strict();

/** F02：把拆解报告留作参考（幂等），返回 referenceId 供提取角度。 */
export const directorKeepReportReferenceSchema = sheetInput;

export const directorSaveAngleSchema = z
  .object({
    accountId: accountIdSchema,
    referenceId: z.string().regex(/^ref_[a-f0-9]{8}$/),
    statement: z.string().min(1).max(200),
    audience: z.string().min(1).max(120),
    locator: angleLocatorInputSchema,
    limitations: z.string().max(300).optional(),
    rationale: z.string().min(1).max(300),
    createdBy: z.string().min(1).max(80),
  })
  .strict();

export const directorDiscussionSchema = z
  .object({
    accountId: accountIdSchema,
    goal: z.enum(['traffic', 'persona', 'conversion']),
    angleIds: z.array(z.string().regex(/^ang_[a-f0-9]{8}$/)).min(1).max(20),
    referenceIds: z.array(z.string().regex(/^ref_[a-f0-9]{8}$/)).min(1).max(20),
    ownMedia: z
      .array(
        z
          .object({
            mediaId: z.string().min(1).max(100),
            startMs: z.number().int().min(0),
            endMs: z.number().int().min(1),
            text: z.string().max(2000).optional(),
            shotNote: z.string().max(1000).optional(),
            speaker: z.string().max(120).optional(),
            actionObject: z.string().max(200).optional(),
          })
          .strict(),
      )
      .max(50)
      .optional(),
    referenceSegments: z
      .array(
        z
          .object({
            referenceId: z.string().regex(/^ref_[a-f0-9]{8}$/),
            segments: z.array(referenceSegmentSchema).max(500),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export const directorKeepReferenceSchema = z
  .object({
    accountId: accountIdSchema,
    radarItemId: z.string().regex(/^r_[a-f0-9]{8}$/),
  })
  .strict();

/** F04 裁决：proposalId + 主编裁决。 */
export const directorProposalInputSchema = z
  .object({
    accountId: accountIdSchema,
    proposalId: z.string().regex(/^prp_[a-f0-9]{8}$/),
  })
  .strict();

export const directorAdoptSchema = directorProposalInputSchema
  .extend({
    coreStory: z.string().min(1).max(2000).optional(),
    ownMediaIds: z.array(z.string().min(1).max(100)).max(50).optional(),
    timeRange: z
      .object({ start_ms: z.number().int().min(0), end_ms: z.number().int().min(1) })
      .strict()
      .optional(),
  })
  .strict();

export const directorDecideSchema = directorProposalInputSchema
  .extend({
    decidedBy: z.string().min(1).max(80),
    outcome: z.enum(['approve', 'needs_evidence', 'reject']),
    reason: z.string().min(1).max(1000),
    confirmedFacts: z.array(z.string().min(1).max(500)).max(50).optional(),
    reshootList: z
      .array(
        z
          .object({
            kind: z.enum(['missing_shot', 'missing_fact', 'missing_time']),
            note: z.string().min(1).max(300),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

/** 崩溃提示确认：fileName 必须匹配 crash-<ts>.jsonl，防路径穿越。 */
export const crashAckSchema = z
  .object({
    fileName: z.string().regex(/^crash-[A-Za-z0-9._-]+\.jsonl$/),
  })
  .strict()
  .refine((value) => !value.fileName.includes('..'), { message: 'fileName 不得包含 ..' });
