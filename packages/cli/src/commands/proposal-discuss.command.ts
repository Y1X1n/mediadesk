import { mkdir, readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { MdeskError, atomicWriteJson, parseAngle, resolveWorkspacePath, type Angle } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface DiscussFlags {
  account: string | undefined;
  goal: string | undefined;
  angles: string | undefined;
  references: string | undefined;
  ownMedia: string | undefined;
  referenceSegments: string | undefined;
}

const flags: DiscussFlags = {
  account: undefined,
  goal: undefined,
  angles: undefined,
  references: undefined,
  ownMedia: undefined,
  referenceSegments: undefined,
};

const GOALS = new Set(['traffic', 'persona', 'conversion']);

interface OwnMediaRow {
  mediaId: string;
  startMs: number;
  endMs: number;
  text?: string;
  speaker?: string;
  actionObject?: string;
}

interface ReferenceSegmentsRow {
  referenceId: string;
  segments: Array<{ start_ms: number; end_ms: number; text: string; speaker?: string }>;
}

async function readJson(path: string | undefined, field: string): Promise<unknown> {
  if (path === undefined) {
    return undefined;
  }
  try {
    return JSON.parse(await readFile(resolve(path), 'utf8')) as unknown;
  } catch (error) {
    throw new MdeskError('MD_DIRECTOR_INVALID', `${field} 文件不可读或不是合法 JSON`, {
      cause: error,
      details: { field },
    });
  }
}

function parseIdList(raw: string | undefined, field: string): string[] {
  if (raw === undefined || raw.trim().length === 0) {
    throw new MdeskError('MD_USAGE', `需要 --${field} <id,id>`, { details: { field } });
  }
  const ids = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (ids.length === 0) {
    throw new MdeskError('MD_USAGE', `--${field} 至少需要一个 ID`, { details: { field } });
  }
  return ids;
}

function parseOwnMedia(raw: unknown): OwnMediaRow[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new MdeskError('MD_DIRECTOR_INVALID', '--own-media 必须是数组', {
      details: { field: 'own_media' },
    });
  }
  return raw.map((value, index) => {
    const record = value as Record<string, unknown> | null;
    if (
      typeof record !== 'object' ||
      record === null ||
      typeof record['mediaId'] !== 'string' ||
      typeof record['startMs'] !== 'number' ||
      typeof record['endMs'] !== 'number'
    ) {
      throw new MdeskError('MD_DIRECTOR_INVALID', `--own-media 第 ${String(index + 1)} 项非法`, {
        details: { field: 'own_media', index },
      });
    }
    return {
      mediaId: record['mediaId'],
      startMs: record['startMs'],
      endMs: record['endMs'],
      ...(typeof record['text'] === 'string' ? { text: record['text'] } : {}),
      ...(typeof record['speaker'] === 'string' ? { speaker: record['speaker'] } : {}),
      ...(typeof record['actionObject'] === 'string' ? { actionObject: record['actionObject'] } : {}),
    };
  });
}

function parseReferenceSegments(raw: unknown): ReferenceSegmentsRow[] {
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new MdeskError('MD_DIRECTOR_INVALID', '--reference-segments 必须是数组', {
      details: { field: 'reference_segments' },
    });
  }
  return raw.map((value, index) => {
    const record = value as Record<string, unknown> | null;
    if (
      typeof record !== 'object' ||
      record === null ||
      typeof record['referenceId'] !== 'string' ||
      !Array.isArray(record['segments'])
    ) {
      throw new MdeskError(
        'MD_DIRECTOR_INVALID',
        `--reference-segments 第 ${String(index + 1)} 项非法`,
        { details: { field: 'reference_segments', index } },
      );
    }
    const segments = (record['segments'] as unknown[]).map((seg, segIndex) => {
      const row = seg as Record<string, unknown> | null;
      if (
        typeof row !== 'object' ||
        row === null ||
        typeof row['start_ms'] !== 'number' ||
        typeof row['end_ms'] !== 'number' ||
        typeof row['text'] !== 'string'
      ) {
        throw new MdeskError(
          'MD_DIRECTOR_INVALID',
          `--reference-segments 第 ${String(index + 1)} 项第 ${String(segIndex + 1)} 段非法`,
          { details: { field: 'reference_segments', index, segment: segIndex } },
        );
      }
      return {
        start_ms: row['start_ms'],
        end_ms: row['end_ms'],
        text: row['text'],
        ...(typeof row['speaker'] === 'string' ? { speaker: row['speaker'] } : {}),
      };
    });
    return { referenceId: record['referenceId'], segments };
  });
}

/** 读取本账号已保存的角度（按 ID 过滤；缺失即拒绝，不伪造）。 */
async function loadAngles(root: string, accountId: string, angleIds: string[]): Promise<Angle[]> {
  const dir = resolveWorkspacePath(root, `public_pool/director/angles/${accountId}`, 'angles');
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    entries = [];
  }
  const byId = new Map<string, Angle>();
  for (const entry of entries) {
    if (!/^ang_[a-f0-9]{8}\.json$/.test(entry)) {
      continue;
    }
    try {
      const angle = parseAngle(JSON.parse(await readFile(join(dir, entry), 'utf8')) as unknown);
      if (angle.account_id === accountId) {
        byId.set(angle.angle_id, angle);
      }
    } catch {
      // 损坏跳过
    }
  }
  const result: Angle[] = [];
  const missing: string[] = [];
  for (const id of angleIds) {
    const angle = byId.get(id);
    if (angle === undefined) {
      missing.push(id);
    } else {
      result.push(angle);
    }
  }
  if (missing.length > 0) {
    throw new MdeskError('MD_DIRECTOR_NOT_FOUND', `角度不存在或不属于该账号：${missing.join(',')}`, {
      remediation: '先用 mdesk angle extract --save 保存角度',
      details: { angle_ids: missing },
    });
  }
  return result;
}

export const command = defineCommand({
  path: ['proposal', 'discuss'],
  summary: '编导讨论一轮：提案/核查/复审并落盘（离线 fixture，不接真实模型）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '归属账号（跨账号隔离）');
    cmd.requiredOption('--goal <traffic|persona|conversion>', '选题目标');
    cmd.requiredOption('--angles <ang_id,ang_id>', '本轮采用的角度 ID（逗号分隔）');
    cmd.requiredOption('--references <ref_id,ref_id>', '本轮参考作品 ID（逗号分隔）');
    cmd.option('--own-media <path>', '自有素材 JSON 文件（[{mediaId,startMs,endMs,text?,speaker?,actionObject?}]）');
    cmd.option(
      '--reference-segments <path>',
      '参考作品转写段落 JSON 文件（[{referenceId,segments:[{start_ms,end_ms,text,speaker?}]}]）',
    );
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        goal?: string;
        angles?: string;
        references?: string;
        ownMedia?: string;
        referenceSegments?: string;
      };
      flags.account = opts.account;
      flags.goal = opts.goal;
      flags.angles = opts.angles;
      flags.references = opts.references;
      flags.ownMedia = opts.ownMedia;
      flags.referenceSegments = opts.referenceSegments;
    });
  },
  async run(_argv, ctx) {
    const accountId = flags.account ?? '';
    if (accountId.length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --account', { details: { field: 'account_id' } });
    }
    const goal = flags.goal ?? '';
    if (!GOALS.has(goal)) {
      throw new MdeskError('MD_USAGE', '--goal 必须为 traffic|persona|conversion', {
        details: { field: 'goal' },
      });
    }
    const angleIds = parseIdList(flags.angles, 'angles');
    const referenceIds = parseIdList(flags.references, 'references');
    const ownMediaRaw = await readJson(flags.ownMedia, 'own_media');
    const referenceSegmentsRaw = await readJson(flags.referenceSegments, 'reference_segments');
    const ownMedia = parseOwnMedia(ownMediaRaw);
    const referenceSegments = parseReferenceSegments(referenceSegmentsRaw);

    // 懒加载：避免所有 CLI 命令启动时装载 radar/director 依赖。
    const [
      { runProposalRound, createFixtureDiscussionEngine, saveProposal, persistRoundEvidence },
      { readReference },
    ] = await Promise.all([import('@mediadesk/director'), import('@mediadesk/radar')]);

    const angles = await loadAngles(ctx.root, accountId, angleIds);
    const segmentsById = new Map(referenceSegments.map((entry) => [entry.referenceId, entry.segments]));
    const references = [];
    for (const referenceId of referenceIds) {
      const item = await readReference(ctx.root, accountId, referenceId);
      if (item === undefined) {
        throw new MdeskError('MD_DIRECTOR_NOT_FOUND', `参考作品不存在或不属于该账号：${referenceId}`, {
          remediation: '先用 mdesk radar import / 留作参考写入参考作品',
          details: { reference_id: referenceId },
        });
      }
      references.push({
        reference_id: item.reference_id,
        account_id: accountId,
        title: item.title,
        author: item.author,
        segments: (segmentsById.get(referenceId) ?? []).map((segment) => ({
          start_ms: segment.start_ms,
          end_ms: segment.end_ms,
          text: segment.text,
          ...(segment.speaker === undefined ? {} : { speaker: segment.speaker }),
        })),
      });
    }

    const result = await runProposalRound({
      accountId,
      goal: goal as 'traffic' | 'persona' | 'conversion',
      angleIds,
      referenceIds,
      ownMedia: ownMedia.map((segment) => ({
        media_id: segment.mediaId,
        start_ms: segment.startMs,
        end_ms: segment.endMs,
        ...(segment.text === undefined ? {} : { text: segment.text }),
        ...(segment.speaker === undefined ? {} : { speaker: segment.speaker }),
        ...(segment.actionObject === undefined ? {} : { action_object: segment.actionObject }),
      })),
      references,
      angles,
      engine: createFixtureDiscussionEngine(),
      now: () => new Date(),
    });

    // 落盘：round + 提案（供后续 proposal decide/adopt），证据链接落盘（含来源快照）。
    const roundPath = resolveWorkspacePath(
      ctx.root,
      `public_pool/director/rounds/${result.round.account_id}/${result.round.round_id}.json`,
      'review_round',
    );
    await mkdir(dirname(roundPath), { recursive: true });
    await atomicWriteJson(roundPath, result.round);
    for (const entry of result.proposals) {
      await saveProposal(ctx.root, entry.proposal);
    }
    await persistRoundEvidence(
      ctx.root,
      accountId,
      result.proposals.map((entry) => ({
        evidence_ids: entry.proposal.evidence_ids,
        evidence: entry.evidence,
      })),
    );

    return {
      data: {
        roundId: result.round.round_id,
        emptyReason: result.emptyReason,
        proposals: result.proposals.map((entry) => ({
          proposalId: entry.proposal.proposal_id,
          title: entry.proposal.title,
          status: entry.proposal.status,
          evidenceIds: entry.proposal.evidence_ids,
          verify: entry.verify.map((finding) => ({
            kind: finding.kind,
            verdict: finding.verdict,
            detail: finding.detail,
          })),
          review: entry.review.map((finding) => ({
            kind: finding.kind,
            detail: finding.detail,
          })),
        })),
      },
      human: [
        `讨论完成：round ${result.round.round_id}，候选题 ${String(result.proposals.length)} 条`,
        ...(result.emptyReason !== null ? [`零产出：${result.emptyReason}`] : []),
        ...result.proposals.map((entry, index) => {
          const mismatches = entry.verify.filter((finding) => finding.verdict !== 'ok');
          return [
            `  ${String(index + 1)}. [${entry.proposal.status}] ${entry.proposal.title}（${entry.proposal.proposal_id}）`,
            `     证据 ${String(entry.evidence.length)} 条；核查：${
              mismatches.length === 0
                ? entry.verify.length === 0
                  ? '无'
                  : '通过'
                : mismatches.map((finding) => `${finding.kind}:${finding.detail}`).join('；')
            }`,
            ...(entry.review.length > 0
              ? [`     复审：${entry.review.map((finding) => `${finding.kind}:${finding.detail}`).join('；')}`]
              : []),
          ].join('\n');
        }),
      ].join('\n'),
    };
  },
});
