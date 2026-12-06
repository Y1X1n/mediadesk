import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  atomicWriteJson,
  parseAngle,
  resolveWorkspacePath,
  type Angle,
} from '@mediadesk/core';
import { directorError, DIRECTOR_INVALID } from './errors.js';
import type {
  AngleEngine,
  AngleExtractionResult,
  ExtractAngleInput,
  ReferenceSegment,
  ReferenceSource,
  SaveAngleInput,
} from './types.js';

export const ANGLES_ROOT = 'public_pool/director/angles/';

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

function angleIdFor(accountId: string, referenceId: string, statement: string): string {
  return `ang_${sha8(`${accountId}\n${referenceId}\n${statement}`)}`;
}

function assertLocator(input: SaveAngleInput): void {
  const locator = input.locator;
  if (locator.kind === 'time') {
    if (locator.start_ms === undefined || locator.end_ms === undefined) {
      throw directorError(DIRECTOR_INVALID, '时间定位缺少 start_ms/end_ms', {
        remediation: '提供起止毫秒，或改用 sentence/manual 定位',
        details: { field: 'locator' },
      });
    }
    if (locator.end_ms <= locator.start_ms) {
      throw directorError(DIRECTOR_INVALID, '时间定位 end_ms 必须大于 start_ms', {
        details: { field: 'locator' },
      });
    }
  } else if (locator.kind === 'sentence' && (locator.quote ?? '').trim() === '') {
    throw directorError(DIRECTOR_INVALID, '句子定位缺少原文引述', {
      remediation: '提供该句原文，或改用时间定位',
      details: { field: 'locator' },
    });
  } else if (
    locator.kind === 'manual' &&
    locator.start_ms === undefined &&
    (locator.quote ?? '').trim() === ''
  ) {
    throw directorError(DIRECTOR_INVALID, '手动定位缺少时间或引述', {
      remediation: '至少提供 start_ms 或 quote',
      details: { field: 'locator' },
    });
  }
}

/** 从参考作品提取候选角度（一条作品可多角度）；结果不落盘，需人工确认后保存。 */
export async function extractAngle(
  engine: AngleEngine,
  input: ExtractAngleInput,
): Promise<AngleExtractionResult> {
  const segments =
    input.segmentIndex === undefined
      ? input.reference.segments
      : [input.reference.segments[input.segmentIndex]].filter(
          (segment): segment is ReferenceSegment => segment !== undefined,
        );
  if (segments.length === 0) {
    throw directorError(DIRECTOR_INVALID, '参考作品缺少可用段落', {
      remediation: '先导入带时间戳的转写/段落',
      details: { reference_id: input.reference.reference_id },
    });
  }
  const candidates = await engine.extract({
    reference: input.reference,
    segments,
    accountId: input.accountId,
  });
  return { referenceId: input.reference.reference_id, candidates };
}

/**
 * 保存角度：必须关联来源与定位；跨账号同一作品各自保存理由（ID 含账号，互不覆盖）。
 */
export async function saveAngle(
  root: string,
  input: SaveAngleInput,
  references: Map<string, ReferenceSource> = new Map(),
): Promise<Angle> {
  if (input.statement.trim() === '') {
    throw directorError(DIRECTOR_INVALID, '角度表达不能为空', { details: { field: 'statement' } });
  }
  if (input.statement.length > 200) {
    throw directorError(DIRECTOR_INVALID, '角度表达超过 200 字', {
      details: { field: 'statement' },
    });
  }
  if (input.rationale.trim() === '') {
    throw directorError(DIRECTOR_INVALID, '采用理由不能为空', { details: { field: 'rationale' } });
  }
  assertLocator(input);
  const reference = references.get(input.referenceId);
  if (references.size > 0 && reference === undefined) {
    throw directorError(DIRECTOR_INVALID, '来源作品不存在', {
      details: { reference_id: input.referenceId },
    });
  }
  if (reference !== undefined && reference.account_id !== input.accountId) {
    throw directorError(DIRECTOR_INVALID, '来源作品不属于该账号', {
      remediation: '角度只能引用本账号可见的参考作品',
      details: { reference_id: input.referenceId },
    });
  }
  const now = (input.now ?? (() => new Date()))().toISOString();
  const angle = parseAngle({
    schema_version: 1,
    angle_id: angleIdFor(input.accountId, input.referenceId, input.statement),
    account_id: input.accountId,
    reference_id: input.referenceId,
    statement: input.statement,
    audience: input.audience,
    locator: input.locator,
    ...(input.limitations === undefined ? {} : { limitations: input.limitations }),
    rationale: input.rationale,
    created_by: input.createdBy,
    created_at: now,
    updated_at: now,
  });
  const path = resolveWorkspacePath(
    root,
    `${ANGLES_ROOT}${angle.account_id}/${angle.angle_id}.json`,
    'angle',
  );
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, angle);
  return angle;
}
