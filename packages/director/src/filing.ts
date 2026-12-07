import { createHash } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  MdeskError,
  acquireLock,
  atomicWriteJson,
  createSheet,
  getAccount,
  isAccountId,
  parseProposal,
  parseSheet,
  resolveAccountPath,
  type Decision,
  type Proposal,
  type Sheet,
} from '@mediadesk/core';
import { directorError, DIRECTOR_INVALID, DIRECTOR_NOT_FOUND } from './errors.js';
import { listDecisions, readProposal, saveProposal } from './decisions.js';
import type { FileProposalInput, FileProposalResult } from './types.js';

export const IDEMPOTENCY_DIR = 'idempotency/filing.json';

/** 立项锁等待：默认约 5s（200 × 25ms），覆盖一次真实立项（含建 sheet）耗时。 */
const FILING_LOCK_WAIT_ATTEMPTS = 200;
const FILING_LOCK_WAIT_MS = 25;

/** 立项幂等键：sha256(account_id + proposal_id)。 */
export function filingKey(accountId: string, proposalId: string): string {
  return createHash('sha256').update(`${accountId}\n${proposalId}`, 'utf8').digest('hex');
}

interface IdempotencyFile {
  schema_version: 1;
  /** key = filingKey，value = sheet_id（append-only 映射）。 */
  filings: Record<string, string>;
}

async function readIdempotency(appDir: string): Promise<IdempotencyFile> {
  try {
    const raw = JSON.parse(await readFile(`${appDir}/${IDEMPOTENCY_DIR}`, 'utf8')) as unknown;
    if (typeof raw !== 'object' || raw === null) {
      return { schema_version: 1, filings: {} };
    }
    const filings = (raw as { filings?: unknown }).filings;
    if (typeof filings !== 'object' || filings === null) {
      return { schema_version: 1, filings: {} };
    }
    return { schema_version: 1, filings: filings as Record<string, string> };
  } catch {
    return { schema_version: 1, filings: {} };
  }
}

async function writeIdempotency(appDir: string, value: IdempotencyFile): Promise<void> {
  await mkdir(dirname(`${appDir}/${IDEMPOTENCY_DIR}`), { recursive: true });
  await atomicWriteJson(`${appDir}/${IDEMPOTENCY_DIR}`, value);
}

async function readSheetSafe(root: string, accountId: string, sheetId: string): Promise<Sheet | undefined> {
  try {
    return parseSheet(
      JSON.parse(
        await readFile(
          resolveAccountPath(root, accountId, `sheets/${sheetId}/sheet.json`, 'sheet'),
          'utf8',
        ),
      ) as unknown,
    );
  } catch {
    return undefined;
  }
}

/**
 * F05 立项：把已批准的提案转为一张 1_brief 制片单，带入账号/目标/角度/参考/证据/
 * 自有素材/时间段/裁决记录。
 *
 * 幂等：`proposal.sheet_id` 唯一 + 账号锁 + idempotency 映射；连续点击/超时重放/并发
 * 只产生一张 sheet（返回既有 sheet，不新建）。失败回滚不留下半成品（createSheet 自身回滚）。
 */
export async function fileProposal(
  root: string,
  input: FileProposalInput,
): Promise<FileProposalResult> {
  // 账号 ID 校验必须在拼锁路径/建目录之前：非法 id 不得产生任何 .filing-* 目录，
  // 且应返回 INVALID（而非后续读取的 NOT_FOUND）。
  if (!isAccountId(input.accountId)) {
    throw directorError(DIRECTOR_INVALID, 'account_id 格式非法', {
      details: { field: 'account_id' },
    });
  }
  const appDir = input.appDir ?? root;
  // 独立 filing 锁（createSheet 内部会再取账号锁，外层不能持有同一把锁）。
  // 并发连续点击：等待锁释放后重试（默认 5s，可配置），最终串行化。
  const lockPath = `${appDir}/idempotency/.filing-${input.accountId}.lock`;
  await mkdir(dirname(lockPath), { recursive: true });
  const lockWaitAttempts = input.lockWaitAttempts ?? FILING_LOCK_WAIT_ATTEMPTS;
  const lockWaitMs = input.lockWaitMs ?? FILING_LOCK_WAIT_MS;
  let lock: Awaited<ReturnType<typeof acquireLock>> | undefined;
  for (let attempt = 0; attempt < lockWaitAttempts; attempt += 1) {
    try {
      lock = await acquireLock({
        path: lockPath,
        command: 'proposal adopt',
        ...(input.now === undefined ? {} : { now: input.now }),
      });
      break;
    } catch (error) {
      const busy = error instanceof MdeskError && error.code === 'MD_LOCK_BUSY';
      if (!busy || attempt === lockWaitAttempts - 1) {
        if (busy) {
          throw new MdeskError('MD_LOCK_BUSY', '另一立项进行中，请稍后重试', {
            remediation: '等待其他立项完成后重试（默认最多等待 5 秒）',
            details: { lock: `.filing-${input.accountId}.lock` },
          });
        }
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, lockWaitMs));
    }
  }
  const heldLock = lock as Awaited<ReturnType<typeof acquireLock>>;
  const persistProposal =
    input.saveProposalFn ?? ((value: Proposal): Promise<Proposal> => saveProposal(root, value));
  try {
    const proposal = await readProposal(root, input.accountId, input.proposalId);
    if (proposal === undefined) {
      throw directorError(DIRECTOR_NOT_FOUND, '提案不存在或不属于该账号', {
        details: { proposal_id: input.proposalId },
      });
    }
    // 已立项：直接返回既有 sheet（幂等，不新建）。
    if (proposal.sheet_id !== null && proposal.sheet_id !== undefined) {
      const existing = await readSheetSafe(root, input.accountId, proposal.sheet_id);
      if (existing !== undefined) {
        return {
          proposalId: proposal.proposal_id,
          sheetId: proposal.sheet_id,
          created: false,
          sheet: existing,
        };
      }
    }
    if (proposal.status !== 'approved') {
      throw directorError(DIRECTOR_INVALID, '仅已立项（approved）的提案可进入制片单', {
        remediation: '先由主编裁决为立项，再执行 adopt',
        details: { status: proposal.status },
      });
    }
    const decisions = await listDecisions(root, input.accountId, proposal.proposal_id);
    const approval = decisions.find((decision) => decision.outcome === 'approve');
    if (approval === undefined || approval.confirmed_facts.length === 0) {
      throw directorError(DIRECTOR_INVALID, '缺少主编确认核心事实的裁决，不得立项', {
        remediation: '由主编在裁决中确认核心事实（confirmed_facts 非空）',
        details: { proposal_id: proposal.proposal_id },
      });
    }

    const key = filingKey(input.accountId, proposal.proposal_id);
    const idempotency = await readIdempotency(appDir);
    const mapped = idempotency.filings[key];
    if (mapped !== undefined) {
      const existing = await readSheetSafe(root, input.accountId, mapped);
      if (existing !== undefined) {
        // 幂等映射命中：回填 proposal.sheet_id（若缺失）并返回既有 sheet。
        if (proposal.sheet_id !== mapped) {
          await persistProposal(parseProposalSafe({ ...proposal, sheet_id: mapped, status: 'filed' }));
        }
        return { proposalId: proposal.proposal_id, sheetId: mapped, created: false, sheet: existing };
      }
    }

    const account = await getAccount(root, input.accountId);
    if (!account.valid) {
      throw directorError(DIRECTOR_NOT_FOUND, '账号不存在或 handbook 非法', {
        details: { account_id: input.accountId },
      });
    }

    const coreStory =
      input.coreStory?.trim() ||
      `${proposal.title}：${proposal.audience_reason}`.slice(0, 2000);
    const now = input.now ?? (() => new Date());
    const created = await createSheet({
      root,
      accountId: input.accountId,
      idea: coreStory,
      goal: proposal.goal,
      now,
    });
    // 本次新建的 sheet 目录：后续任一步失败必须整体回滚，避免留下孤儿 sheet。
    const createdSheetDir = resolveAccountPath(
      root,
      input.accountId,
      `sheets/${created.sheetId}`,
      'sheet_dir',
    );
    let proposalFiled = false;
    try {
      // 带入引用与裁决记录（旧 sheet 结构可选字段，不影响读取）。
      const enriched: Sheet = parseSheet({
        ...created.sheet,
        updated_at: now().toISOString(),
        step1_brief: {
          ...created.sheet.step1_brief,
          angle_ids: proposal.angle_ids,
          reference_ids: proposal.reference_ids,
          evidence_ids: proposal.evidence_ids,
          proposal_id: proposal.proposal_id,
          decision_id: approval.decision_id,
          ...(input.ownMediaIds === undefined ? {} : { own_media_ids: input.ownMediaIds }),
          ...(input.timeRange === undefined ? {} : { time_range: input.timeRange }),
        },
      });
      await atomicWriteJson(
        resolveAccountPath(root, input.accountId, `sheets/${created.sheetId}/sheet.json`, 'sheet'),
        enriched,
      );

      const filed = parseProposalSafe({
        ...proposal,
        status: 'filed',
        sheet_id: created.sheetId,
        updated_at: now().toISOString(),
      });
      await persistProposal(filed);
      proposalFiled = true;
      await writeIdempotency(appDir, {
        schema_version: 1,
        filings: { ...idempotency.filings, [key]: created.sheetId },
      });

      return { proposalId: proposal.proposal_id, sheetId: created.sheetId, created: true, sheet: enriched };
    } catch (error) {
      // 回滚：删除本次新建的 sheet（只删这一张，不触碰旧 sheet），保留原错误码。
      await rm(createdSheetDir, { recursive: true, force: true }).catch(() => undefined);
      // 若提案已写成 filed 但后续步骤失败，恢复原状态，避免“filed 但 sheet 已删”的死状态。
      if (proposalFiled) {
        await persistProposal(proposal).catch(() => undefined);
      }
      throw error;
    }
  } finally {
    await heldLock.release().catch(() => undefined);
  }
}

function parseProposalSafe(value: Proposal): Proposal {
  return parseProposal(value);
}

export type { Decision };
