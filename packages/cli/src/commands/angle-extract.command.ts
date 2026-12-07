import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { MdeskError } from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface AngleExtractFlags {
  account: string | undefined;
  reference: string | undefined;
  fromSheet: string | undefined;
  segments: string | undefined;
  save: boolean;
}

const flags: AngleExtractFlags = {
  account: undefined,
  reference: undefined,
  fromSheet: undefined,
  segments: undefined,
  save: false,
};

interface SegmentRow {
  start_ms: number;
  end_ms: number;
  text: string;
  speaker?: string;
}

function parseSegments(raw: unknown, field: string): SegmentRow[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new MdeskError('MD_DIRECTOR_INVALID', `${field} 必须是非空段落数组`, {
      remediation: '提供 [{start_ms,end_ms,text}] 形式的转写段落',
      details: { field },
    });
  }
  return raw.map((value, index) => {
    const record = value as Record<string, unknown> | null;
    if (
      typeof record !== 'object' ||
      record === null ||
      typeof record['start_ms'] !== 'number' ||
      typeof record['end_ms'] !== 'number' ||
      typeof record['text'] !== 'string' ||
      record['text'].trim().length === 0
    ) {
      throw new MdeskError('MD_DIRECTOR_INVALID', `${field} 第 ${String(index + 1)} 段非法`, {
        details: { field, index },
      });
    }
    return {
      start_ms: record['start_ms'],
      end_ms: record['end_ms'],
      text: record['text'],
      ...(typeof record['speaker'] === 'string' ? { speaker: record['speaker'] } : {}),
    };
  });
}

export const command = defineCommand({
  path: ['angle', 'extract'],
  summary: '从参考作品/拆解报告段落提取候选角度（离线 fixture，不编造）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '归属账号（跨账号隔离）');
    cmd.requiredOption('--reference <ref_id>', '来源参考作品 ID（ref_xxxxxxxx）');
    cmd.option('--from-sheet <sheet_id>', '从该制片单的拆解报告读取转写段落');
    cmd.option('--segments <path>', '显式转写段落 JSON 文件（[{start_ms,end_ms,text}]）');
    cmd.option('--save', '确认后保存全部候选角度（默认仅提取，不落盘）');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as {
        account?: string;
        reference?: string;
        fromSheet?: string;
        segments?: string;
        save?: boolean;
      };
      flags.account = opts.account;
      flags.reference = opts.reference;
      flags.fromSheet = opts.fromSheet;
      flags.segments = opts.segments;
      flags.save = opts.save === true;
    });
  },
  async run(_argv, ctx) {
    const accountId = flags.account ?? '';
    const referenceId = flags.reference ?? '';
    if (accountId.length === 0 || referenceId.length === 0) {
      throw new MdeskError('MD_USAGE', '需要 --account 与 --reference', {
        remediation: 'mdesk angle extract --account <id> --reference <ref_id> --from-sheet <sheet_id>',
      });
    }
    if (flags.fromSheet === undefined && flags.segments === undefined) {
      throw new MdeskError('MD_DIRECTOR_INVALID', '缺少来源段落', {
        remediation: '提供 --from-sheet（拆解报告）或 --segments（转写段落文件），不伪造时间轴',
        details: { field: 'source' },
      });
    }
    // 懒加载：避免所有 CLI 命令启动时装载 radar/director 依赖。
    const [{ readReference }, { createFixtureAngleEngine, extractAngle, saveAngle }] = await Promise.all([
      import('@mediadesk/radar'),
      import('@mediadesk/director'),
    ]);
    const reference = await readReference(ctx.root, accountId, referenceId);
    if (reference === undefined) {
      throw new MdeskError('MD_DIRECTOR_NOT_FOUND', '参考作品不存在或不属于该账号', {
        remediation: '先用 mdesk radar import / 留作参考写入该账号的参考作品',
        details: { reference_id: referenceId },
      });
    }
    let segments: SegmentRow[];
    if (flags.fromSheet !== undefined) {
      const { readDeconstructReport } = await import('@mediadesk/deconstruct');
      const report = await readDeconstructReport(ctx.root, accountId, flags.fromSheet);
      segments = report.transcript.segments.map((segment) => ({
        start_ms: segment.start_ms,
        end_ms: segment.end_ms,
        text: segment.text,
      }));
    } else {
      let raw: unknown;
      try {
        raw = JSON.parse(await readFile(resolve(flags.segments as string), 'utf8')) as unknown;
      } catch (error) {
        throw new MdeskError('MD_DIRECTOR_INVALID', '段落文件不可读或不是合法 JSON', {
          cause: error,
          details: { field: 'segments' },
        });
      }
      segments = parseSegments(raw, 'segments');
    }

    const result = await extractAngle(createFixtureAngleEngine(), {
      accountId,
      reference: {
        reference_id: reference.reference_id,
        account_id: accountId,
        title: reference.title,
        author: reference.author,
        segments,
      },
      createdBy: 'cli',
      now: new Date(),
    });

    // --save：显式保存全部候选（每个候选均带可解析定位；保存时再次核验定位落在来源内）。
    const saved: string[] = [];
    if (flags.save) {
      const references = new Map([
        [
          reference.reference_id,
          {
            reference_id: reference.reference_id,
            account_id: accountId,
            title: reference.title,
            author: reference.author,
            segments,
          },
        ],
      ]);
      for (const candidate of result.candidates) {
        const angle = await saveAngle(
          ctx.root,
          {
            accountId,
            referenceId,
            statement: candidate.statement,
            audience: candidate.audience,
            locator: candidate.locator,
            ...(candidate.limitations === undefined ? {} : { limitations: candidate.limitations }),
            rationale: candidate.rationale,
            createdBy: 'cli',
          },
          references,
        );
        saved.push(angle.angle_id);
      }
    }

    return {
      data: {
        accountId,
        referenceId: result.referenceId,
        candidates: result.candidates,
        dropped: result.droppedCandidates ?? [],
        saved,
      },
      human: [
        `参考 ${result.referenceId} 提取候选角度 ${String(result.candidates.length)} 个`,
        ...result.candidates.map(
          (candidate, index) =>
            `  ${String(index + 1)}. ${candidate.statement}（受众：${candidate.audience}；定位：${candidate.locator.kind}）`,
        ),
        ...(result.droppedCandidates ?? []).map(
          (dropped) => `  已丢弃：${dropped.statement}（${dropped.reason}）`,
        ),
        ...(saved.length > 0 ? [`已保存角度：${saved.join(', ')}`] : []),
      ].join('\n'),
    };
  },
});
