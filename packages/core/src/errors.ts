/**
 * 稳定错误码与退出码映射。
 * 错误码一经发布不得静默改名；新增码必须在此登记。
 */

export type ExitCode = 1 | 2 | 3 | 4 | 5 | 6;

export type ErrorCode = keyof typeof ERROR_CODES;

export const ERROR_CODES = {
  // 环境 / 配置
  MD_ENV_NODE: 3,
  MD_ROOT_MISSING: 3,
  MD_ROOT_NOT_WRITABLE: 3,
  MD_CFG_MISSING: 3,
  MD_CFG_INVALID: 3,
  MD_CFG_SECRET_LITERAL: 3,
  // 账号
  MD_ACC_INVALID_ID: 1,
  MD_ACC_NOT_FOUND: 1,
  MD_ACC_EXISTS: 4,
  // 连接（V22-DC）
  MD_CONNECTOR_INVALID: 1,
  MD_CONNECTOR_PLATFORM_UNKNOWN: 1,
  MD_CONNECTOR_ACCOUNT_NOT_FOUND: 1,
  MD_CONNECTOR_CREDENTIAL_MISSING: 1,
  MD_CONNECTOR_CREDENTIAL_INVALID: 1,
  MD_CONNECTOR_SECRET_LEAK: 1,
  MD_CONNECTOR_AUTH_FAILED: 3,
  MD_CONNECTOR_QUALIFICATION_REQUIRED: 4,
  MD_CONNECTOR_SECRET_STORE_UNAVAILABLE: 3,
  // 编导工作流（v3.0）
  MD_DIRECTOR_INVALID: 1,
  MD_DIRECTOR_ENGINE_FAILED: 6,
  MD_DIRECTOR_EVIDENCE_INVALID: 1,
  MD_DIRECTOR_NOT_FOUND: 1,
  MD_DIRECTOR_NOT_CHIEF: 1,
  // 语料
  MD_CORPUS_INPUT: 1,
  MD_CORPUS_ENCODING: 1,
  MD_CORPUS_TOO_LARGE: 1,
  // 制片单
  MD_SHEET_INVALID_IDEA: 1,
  MD_SHEET_FRAMEWORK_NOT_FOUND: 1,
  MD_SHEET_CORPUS_NOT_FOUND: 1,
  // 契约 / 路径 / 锁 / IO
  MD_SCHEMA_INVALID: 1,
  MD_PATH_ABSOLUTE: 1,
  MD_PATH_ESCAPE: 1,
  MD_PATH_INVALID: 1,
  MD_LOCK_BUSY: 4,
  MD_IO_ATOMIC: 6,
  // 渲染（S3）
  MD_RENDER_FFMPEG_MISSING: 3,
  MD_RENDER_FFPROBE_MISSING: 3,
  MD_RENDER_TIMEOUT: 6,
  MD_RENDER_VALIDATION: 1,
  MD_RENDER_FAILED: 6,
  // 剪映草稿导出（S3-6）
  MD_JIANYING_DIR_NOT_FOUND: 3,
  MD_JIANYING_VERSION_UNSUPPORTED: 3,
  MD_JIANYING_EXPORT_INVALID: 1,
  // 图像 / 封面（V23-5）
  MD_IMAGE_CHANNEL_DISABLED: 1,
  MD_IMAGE_GENERATION_FAILED: 6,
  MD_COVER_TEMPLATE_INVALID: 1,
  // 能力开关（v3.0）
  MD_CAPABILITY_DISABLED: 2,
  MD_INTERNAL: 6,
  // 模型 / 预算（S2）
  MD_MODEL_NOT_FOUND: 5,
  MD_MODEL_ROUTE_INVALID: 5,
  MD_BUDGET_EXCEEDED: 3,
  // ASR（S3）
  MD_ASR_CONSENT_REQUIRED: 1,
  MD_ASR_BUDGET: 3,
  MD_ASR_SHEET_NOT_FOUND: 1,
  MD_ASR_INPUT: 1,
  MD_ASR_CONFIG: 3,
  MD_ASR_PROVIDER_UNAVAILABLE: 1,
  MD_ASR_FFMPEG: 6,
  MD_ASR_TIMEOUT: 6,
  MD_ASR_AUTH_FAILED: 3,
  MD_ASR_RATE_LIMITED: 4,
  MD_ASR_REQUEST_FAILED: 6,
  MD_ASR_FALLBACK_LOCAL: 4,
  MD_ASR_OUTPUT_INVALID: 1,
  // DeepSeek 工具（v2.3）
  MD_DS_TOOLS_DISABLED: 1,
  MD_DS_TOOLS_AUTH: 3,
  MD_DS_TOOLS_RATE_LIMIT: 4,
  MD_DS_TOOLS_TIMEOUT: 6,
  MD_DS_TOOLS_FAILED: 6,
  MD_DS_TOOLS_BUDGET: 3,
  // 命令装载（I1）
  MD_COMMAND_DUPLICATE: 6,
  MD_COMMAND_INVALID: 6,
  MD_NOT_IMPLEMENTED: 6,
  // 用法（I1）
  MD_USAGE: 2,
  // 素材（S2）
  MD_MATERIAL_SOURCE_DENIED: 1,
  MD_MATERIALS_DISABLED: 1,
  MD_MATERIAL_RATE_LIMITED: 4,
  MD_MATERIAL_FETCH_FAILED: 6,
  MD_MATERIAL_LICENSE_UNKNOWN: 1,
  // 积分 / 用量账本（v2.2）
  MD_CREDITS_INSUFFICIENT: 3,
  MD_CREDITS_INVALID: 1,
  MD_CREDITS_RESERVE_NOT_FOUND: 1,
  MD_CREDITS_TRIAL_CLAIMED: 1,
  MD_CREDITS_LOCK_BUSY: 4,
  MD_CREDITS_CONFIG: 3,
  MD_CREDITS_DISABLED: 1,
  MD_CREDITS_CACHE_INVALID: 1,
  MD_MATERIAL_NOT_FOUND: 1,
  MD_MATERIAL_DOWNLOAD_DENIED: 1,
  MD_MATERIAL_STORE_INVALID: 1,
  // 雷达（v2.2）
  MD_RADAR_SOURCE_DENIED: 1,
  MD_RADAR_DISABLED: 1,
  MD_RADAR_RATE_LIMITED: 4,
  MD_RADAR_FETCH_FAILED: 6,
  MD_RADAR_SOURCE_UNAVAILABLE: 4,
  MD_RADAR_STORE_INVALID: 1,
  MD_RADAR_NOT_FOUND: 1,
  MD_RADAR_CONFIG: 3,
  // 写稿（S2-2）
  MD_SCRIPT_GENERATION_FAILED: 6,
  MD_SCRIPT_VARIANT_FAILED: 6,
  MD_SCRIPT_VARIANT_NOT_FOUND: 1,
  MD_SCRIPT_DEAI_FAILED: 1,
  MD_SCRIPT_ACCOUNT_AMBIGUOUS: 1,
  MD_SCRIPT_DEDUP_FAILED: 1,
  MD_SCRIPT_VERSION_INVALID: 1,
  MD_SCRIPT_STALE_VERSION: 1,
  MD_SCRIPT_FACT_REVIEW_REQUIRED: 1,
  // 改写 / 过检 / 评分（V22-RWD1）
  MD_REWRITE_INVALID: 1,
  MD_REWRITE_REVIEW_FAILED: 1,
  MD_REWRITE_ENGINE_FAILED: 6,
  MD_REWRITE_REPORT_INVALID: 1,
  MD_REWRITE_FINALIZE_LOCKED: 4,
  // 桌面任务（S2-5）
  MD_TASK_NOT_FOUND: 1,
  MD_TASK_INVALID: 1,
  MD_TASK_INTERRUPTED: 6,
  // 视频拆解（V22-DEC1）
  MD_DECONSTRUCT_INVALID: 1,
  MD_DECONSTRUCT_SOURCE_UNAVAILABLE: 4,
  MD_DECONSTRUCT_ENGINE_FAILED: 6,
  MD_DECONSTRUCT_CACHE_INVALID: 1,
  MD_DECONSTRUCT_REPORT_INVALID: 1,
  // 字幕断句（S3-3）
  MD_SUBTITLE_INVALID: 1,
  MD_SUBTITLE_OUTPUT: 6,
  // 发布（V22-PUB）
  MD_PUBLISH_INVALID: 1,
  MD_PUBLISH_TITLE_TOO_LONG: 1,
  MD_PUBLISH_TITLE_LIMIT: 1,
  MD_PUBLISH_MEDIA_MISSING: 1,
  MD_PUBLISH_ADAPTER_UNAVAILABLE: 4,
  MD_PUBLISH_TASK_NOT_FOUND: 1,
  MD_PUBLISH_TASK_INVALID: 1,
  MD_PUBLISH_RATE_LIMITED: 4,
  MD_PUBLISH_EXPORT_FAILED: 6,
  // 官方发布适配器（V22-PUB2）
  MD_PUBLISH_CREDENTIAL_MISSING: 1,
  MD_PUBLISH_AUTH_FAILED: 1,
  MD_PUBLISH_QUOTA_EXCEEDED: 4,
  MD_PUBLISH_PLATFORM_UNAVAILABLE: 4,
  MD_PUBLISH_MANUAL_ONLY: 1,
  MD_PUBLISH_UPLOAD_FAILED: 6,
  // 公众号（V22-WX）
  MD_WECHAT_INVALID: 1,
  MD_WECHAT_IMPORT: 1,
  MD_WECHAT_LIMIT: 1,
  MD_WECHAT_IMAGE: 1,
  MD_WECHAT_ENGINE_FAILED: 6,
  MD_WECHAT_ARTICLE_INVALID: 1,
  MD_WECHAT_CREDENTIAL_MISSING: 3,
  MD_WECHAT_IP_NOT_ALLOWED: 1,
  MD_WECHAT_AUTH_FAILED: 1,
  MD_WECHAT_API_FAILED: 6,
} as const;

export interface MdeskErrorOptions {
  remediation?: string;
  details?: unknown;
  cause?: unknown;
  exitCode?: ExitCode;
}

export class MdeskError extends Error {
  readonly code: string;
  readonly remediation: string | undefined;
  readonly details: unknown;
  readonly exitCode: ExitCode;

  constructor(code: string, message: string, options: MdeskErrorOptions = {}) {
    super(message);
    this.name = 'MdeskError';
    this.code = code;
    this.remediation = options.remediation;
    this.details = options.details;
    this.exitCode = options.exitCode ?? resolveExitCode(code);
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

function resolveExitCode(code: string): ExitCode {
  const mapped = (ERROR_CODES as Record<string, number | undefined>)[code];
  return (mapped === undefined ? 6 : mapped) as ExitCode;
}

export function isMdeskError(error: unknown): error is MdeskError {
  return error instanceof MdeskError;
}

/**
 * 将任意异常收敛为 MdeskError，避免把堆栈直接暴露给用户。
 */
export function toMdeskError(
  error: unknown,
  defaultMessage = '未预期的内部错误',
): MdeskError {
  if (isMdeskError(error)) {
    return error;
  }
  if (error instanceof Error) {
    return new MdeskError('MD_INTERNAL', defaultMessage, {
      cause: error,
      details: { name: error.name },
    });
  }
  return new MdeskError('MD_INTERNAL', defaultMessage, { details: error });
}