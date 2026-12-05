import { z } from 'zod';
import { MdeskError } from '../errors.js';
import { findHomeRelativePathProblem, findRelativePathProblem } from '../fs/path-rules.js';
import {
  CORPUS_ID_PATTERN,
  SHEET_ID_PATTERN,
  isAccountId,
} from '../ids.js';

export const schemaVersionSchema = z.literal(1).default(1);

const ISO_UTC_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;

function isValidIsoUtc(value: string): boolean {
  const match = ISO_UTC_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    ),
  );
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) &&
    date.getUTCHours() === Number(hour) &&
    date.getUTCMinutes() === Number(minute) &&
    date.getUTCSeconds() === Number(second)
  );
}

/** ISO 8601 UTC（必须 Z 结尾；拒绝不存在的日历日期）。 */
export const isoUtcSchema = z
  .string()
  .refine(isValidIsoUtc, { message: '必须是 ISO 8601 UTC 时间（Z 结尾）' });

export const accountIdSchema = z.string().refine(isAccountId, {
  message: '账号 ID 必须匹配 ^[a-z][a-z0-9_]{2,31}$ 且不是 Windows 保留名',
});

export const sheetIdSchema = z.string().regex(SHEET_ID_PATTERN, {
  message: '制片单 ID 格式非法',
});

export const corpusIdSchema = z.string().regex(CORPUS_ID_PATTERN, {
  message: '语料 ID 必须匹配 ^c_[a-f0-9]{8}$',
});

/**
 * 工作区根相对 POSIX 路径（规则与 path-guard 共用）。
 */
export const relativePathSchema = z.string().superRefine((value, ctx) => {
  const problem = findRelativePathProblem(value);
  if (problem !== null) {
    ctx.addIssue({
      code: 'custom',
      message: `非法相对路径: ${problem.kind}`,
    });
  }
});

/** 唯一允许的家目录相对路径（providers.token_cache_path）。 */
export const homeRelativePathSchema = z.string().superRefine((value, ctx) => {
  const problem = findHomeRelativePathProblem(value);
  if (problem !== null) {
    ctx.addIssue({
      code: 'custom',
      message: `必须是 ~/ 开头的家目录相对路径（${problem.kind}）`,
    });
  }
});

export interface SchemaIssue {
  path: string;
  code: string;
  message: string;
}

export function formatZodIssues(error: z.ZodError): SchemaIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    code: issue.code,
    message: issue.message,
  }));
}

export function schemaError(label: string, error: z.ZodError): MdeskError {
  return new MdeskError('MD_SCHEMA_INVALID', `${label} 校验失败`, {
    remediation: '按 contract 修正字段后重试',
    details: { contract: label, issues: formatZodIssues(error) },
  });
}

/**
 * 通用解析入口：失败统一 MD_SCHEMA_INVALID（退出 1），不在错误里回显正文。
 */
export function parseContract<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw schemaError(label, result.error);
  }
  return result.data;
}

const SECRET_FIELD_NAMES = new Set(['api_key', 'token', 'secret', 'password']);
const ENV_REFERENCE = /^\$\{[A-Z][A-Z0-9_]*\}$/;

/**
 * 递归扫描字段名为 api_key/token/secret/password 的字面值。
 * 只有 ${ENV_VAR} 引用是允许的（DEV_SPEC §4.2）。
 */
export function assertNoSecretLiterals(value: unknown, path: string[] = []): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecretLiterals(item, [...path, String(index)]));
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = [...path, key];
    if (SECRET_FIELD_NAMES.has(key.toLowerCase())) {
      const allowed = typeof item === 'string' && ENV_REFERENCE.test(item);
      if (!allowed) {
        throw new MdeskError('MD_CFG_SECRET_LITERAL', 'providers 配置包含字面密钥', {
          remediation: '改为 ${ENV_VAR} 引用，密钥只从环境变量读取',
          details: { field: nextPath.join('.') },
        });
      }
    }
    assertNoSecretLiterals(item, nextPath);
  }
}