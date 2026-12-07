import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  atomicWriteJson,
  parseAngle,
  resolveWorkspacePath,
  type Angle,
  type AngleLocator,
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

/**
 * 定位必须落在来源段落内（不可越界、不编造）：
 * - time：时间范围须与至少一个来源段落相交，且不超出来源末尾；
 * - sentence / manual 的 quote：必须是来源逐字稿的原文子串。
 * 仅在已知来源段落时校验（references 为空时保持纯语法校验，兼容旧调用）。
 */
function assertLocatorWithinSource(locator: AngleLocator, reference: ReferenceSource): void {
  if (reference.segments.length === 0) {
    // 未提供来源段落时无法核验定位；保存仍要求 locator 语法完整（assertLocator）。
    return;
  }
  const sourceEnd = Math.max(...reference.segments.map((segment) => segment.end_ms));
  const sourceText = reference.segments.map((segment) => segment.text).join('');
  if (locator.kind === 'time') {
    const start = locator.start_ms as number;
    const end = locator.end_ms as number;
    if (end > sourceEnd) {
      throw directorError(DIRECTOR_INVALID, '时间定位超出来源末尾', {
        remediation: '将定位调整到来源时间范围内',
        details: { reference_id: reference.reference_id, start_ms: start, end_ms: end, source_end_ms: sourceEnd },
      });
    }
    const overlaps = reference.segments.some(
      (segment) => start < segment.end_ms && end > segment.start_ms,
    );
    if (!overlaps) {
      throw directorError(DIRECTOR_INVALID, '时间定位未落在任何来源段落', {
        remediation: '选择与来源段落相交的时间范围',
        details: { reference_id: reference.reference_id, start_ms: start, end_ms: end },
      });
    }
  }
  if (locator.kind === 'sentence' && !sourceText.includes(locator.quote as string)) {
    throw directorError(DIRECTOR_INVALID, '句子定位不在来源逐字稿中', {
      remediation: '引用来源原文，或改用时间定位',
      details: { reference_id: reference.reference_id, field: 'locator.quote' },
    });
  }
  if (locator.kind === 'manual') {
    if (locator.start_ms !== undefined && locator.start_ms > sourceEnd) {
      throw directorError(DIRECTOR_INVALID, '手动定位超出来源末尾', {
        details: { reference_id: reference.reference_id, start_ms: locator.start_ms, source_end_ms: sourceEnd },
      });
    }
    if (locator.quote !== undefined && !sourceText.includes(locator.quote)) {
      throw directorError(DIRECTOR_INVALID, '手动定位引述不在来源逐字稿中', {
        details: { reference_id: reference.reference_id, field: 'locator.quote' },
      });
    }
  }
}

/** 角度定位解析结果：供 UI/CLI 在来源中跳转（EvidenceResolver 基础）。 */
export interface AngleLocatorResolution {
  startMs: number | null;
  endMs: number | null;
  quote: string | null;
  available: boolean;
  reason?: string;
}

/**
 * 将角度定位解析到来源段落的时间范围；无法定位时 available=false 并给出原因（不静默）。
 */
export function resolveAngleLocator(
  locator: AngleLocator,
  segments: readonly ReferenceSegment[],
): AngleLocatorResolution {
  if (segments.length === 0) {
    return { startMs: null, endMs: null, quote: null, available: false, reason: '来源缺少转写段落' };
  }
  if (locator.kind === 'time' && locator.start_ms !== undefined && locator.end_ms !== undefined) {
    const hit = segments.find(
      (segment) => locator.start_ms! < segment.end_ms && locator.end_ms! > segment.start_ms,
    );
    return hit === undefined
      ? { startMs: null, endMs: null, quote: null, available: false, reason: '时间范围不在来源段落内' }
      : { startMs: locator.start_ms, endMs: locator.end_ms, quote: null, available: true };
  }
  if (locator.quote !== undefined) {
    const hit = segments.find((segment) => segment.text.includes(locator.quote as string));
    return hit === undefined
      ? { startMs: null, endMs: null, quote: null, available: false, reason: '引述不在来源逐字稿中' }
      : { startMs: hit.start_ms, endMs: hit.end_ms, quote: locator.quote, available: true };
  }
  if (locator.kind === 'manual' && locator.start_ms !== undefined) {
    const hit = segments.find(
      (segment) => locator.start_ms! >= segment.start_ms && locator.start_ms! < segment.end_ms,
    );
    return hit === undefined
      ? { startMs: null, endMs: null, quote: null, available: false, reason: '时间点不在来源段落内' }
      : { startMs: hit.start_ms, endMs: hit.end_ms, quote: null, available: true };
  }
  return { startMs: null, endMs: null, quote: null, available: false, reason: '定位信息不足' };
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
  // 不编造：每个候选的定位必须能解析到来源段落，否则丢弃并在结果中说明。
  const accepted: typeof candidates = [];
  const dropped: Array<{ statement: string; reason: string }> = [];
  for (const candidate of candidates) {
    const resolution = resolveAngleLocator(candidate.locator, input.reference.segments);
    if (resolution.available) {
      accepted.push(candidate);
    } else {
      dropped.push({ statement: candidate.statement, reason: resolution.reason ?? '定位无法解析' });
    }
  }
  return {
    referenceId: input.reference.reference_id,
    candidates: accepted,
    ...(dropped.length === 0 ? {} : { droppedCandidates: dropped }),
  };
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
  if (reference !== undefined) {
    assertLocatorWithinSource(input.locator, reference);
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
