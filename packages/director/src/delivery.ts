import { readFile, stat } from 'node:fs/promises';
import {
  parseSheet,
  readScriptVersionContent,
  readScriptVersionIndex,
  resolveAccountPath,
  resolveSheetPath,
  toTeleprompterText,
  type Sheet,
} from '@mediadesk/core';
import { listDecisions, readProposal } from './decisions.js';
import {
  describeReference,
  describeUnavailable,
  resolveEvidenceLink,
  type EvidenceResolution,
  type EvidenceSourceDescription,
} from './evidence.js';
import { directorError, DIRECTOR_NOT_FOUND } from './errors.js';

export interface DeliveryFileView {
  label: string;
  path: string | null;
  exists: boolean;
  /** 定稿来源：script_version 选定稿 / 普通文件 / 缺失。 */
  source?: 'script_version' | 'file' | 'missing';
}

/** 交付视图中的事实定位（含不可用中文说明）。 */
export interface DeliveryFactView extends EvidenceResolution {
  unavailable_reason: string | null;
}

export interface PendingShotView {
  kind: 'missing_shot' | 'missing_fact' | 'missing_time';
  note: string;
  from: 'proposal' | 'decision';
  decision_id: string | null;
}

export interface DeliveryReferenceView {
  reference_id: string;
  description: EvidenceSourceDescription | null;
  available: boolean;
}

export interface SheetDeliveryView {
  account_id: string;
  sheet_id: string;
  status: Sheet['status'];
  core_story: string;
  files: {
    final_script: DeliveryFileView;
    teleprompter: DeliveryFileView;
    shot_list: DeliveryFileView;
  };
  pending_shots: PendingShotView[];
  /** 定稿正文（script_version 选定稿优先；缺失为 null）。 */
  final_script_text: string | null;
  /** 提词稿正文（提词文件优先，否则由定稿经 toTeleprompterText 派生）。 */
  teleprompter_text: string | null;
  /** 重要事实/证据定位结果（失效/缺失也在列，不静默丢）。 */
  facts: DeliveryFactView[];
  basis: {
    proposal_id: string | null;
    decision_id: string | null;
    angle_ids: string[];
    reference_ids: string[];
    references: DeliveryReferenceView[];
    decisions: Array<{
      decision_id: string;
      outcome: 'approve' | 'needs_evidence' | 'reject';
      reason: string;
      confirmed_facts: string[];
      decided_at: string;
    }>;
  };
  /** 空态/降级说明（旧单、无证据、提案不可读等）。 */
  notes: string[];
}

async function existsFile(root: string, accountId: string, sheetId: string, path: string): Promise<boolean> {
  try {
    const absolute = resolveSheetPath(root, accountId, sheetId, path, 'delivery_file');
    return (await stat(absolute)).isFile();
  } catch {
    return false;
  }
}

function fileView(label: string, path: string | null, exists: boolean): DeliveryFileView {
  return { label, path, exists };
}

function dedupePending(entries: PendingShotView[]): PendingShotView[] {
  const seen = new Set<string>();
  const unique: PendingShotView[] = [];
  for (const entry of entries) {
    const key = `${entry.from}\n${entry.decision_id ?? ''}\n${entry.kind}\n${entry.note}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(entry);
  }
  return unique;
}

/**
 * F07 制片单交付视图：定稿/提词稿/拍摄清单/待补镜头 + 事实定位 + 立项依据。
 * - 旧单缺 F05/F06 字段不报错：对应交付物 exists=false，并明确 notes。
 * - 跨账号隔离：sheet/proposal/decision/evidence 全部按 account_id 路径读取。
 */
export async function buildSheetDelivery(
  root: string,
  input: { accountId: string; sheetId: string },
): Promise<SheetDeliveryView> {
  const sheetPath = resolveAccountPath(
    root,
    input.accountId,
    `sheets/${input.sheetId}/sheet.json`,
    'sheet',
  );
  let sheet: Sheet;
  try {
    sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
  } catch (error) {
    throw directorError(DIRECTOR_NOT_FOUND, '制片单不存在或不可读', {
      cause: error,
      details: { sheet_id: input.sheetId },
    });
  }
  if (sheet.account_id !== input.accountId) {
    throw directorError(DIRECTOR_NOT_FOUND, '制片单不属于该账号', {
      details: { sheet_id: input.sheetId },
    });
  }
  const notes: string[] = [];
  // 定稿优先取 script_version 选定稿（F06 三态），回退到 step2_script.selected_final。
  const versionIndex = await readScriptVersionIndex(root, input.accountId, input.sheetId);
  let finalScriptText: string | null = null;
  let finalPath = sheet.step2_script?.selected_final ?? 'script_final.md';
  let finalSource: DeliveryFileView['source'] = 'missing';
  if (versionIndex.selected_version_id !== null) {
    try {
      finalScriptText = await readScriptVersionContent(
        root,
        input.accountId,
        input.sheetId,
        versionIndex.selected_version_id,
      );
      const selected = versionIndex.versions.find(
        (version) => version.version_id === versionIndex.selected_version_id,
      );
      finalPath = selected?.content_ref ?? finalPath;
      finalSource = 'script_version';
    } catch {
      finalScriptText = null;
    }
  }
  const finalExists =
    finalScriptText !== null || (await existsFile(root, input.accountId, input.sheetId, finalPath));
  if (finalScriptText === null && finalExists) {
    try {
      finalScriptText = await readFile(
        resolveSheetPath(root, input.accountId, input.sheetId, finalPath, 'delivery_file'),
        'utf8',
      );
      finalSource = 'file';
    } catch {
      finalScriptText = null;
    }
  }
  const finalScript: DeliveryFileView = {
    ...fileView('定稿', finalPath, finalExists),
    source: finalExists ? (finalSource === 'missing' ? 'file' : finalSource) : 'missing',
  };
  if (!finalScript.exists) {
    notes.push('定稿文件缺失：请先在写稿/定稿流程生成 script_final.md');
  }

  const teleprompterPath = sheet.step3_prep?.teleprompter_file ?? null;
  const teleprompter = fileView(
    '提词稿',
    teleprompterPath,
    teleprompterPath === null
      ? false
      : await existsFile(root, input.accountId, input.sheetId, teleprompterPath),
  );
  let teleprompterText: string | null = null;
  if (teleprompterPath !== null && teleprompter.exists) {
    try {
      teleprompterText = await readFile(
        resolveSheetPath(root, input.accountId, input.sheetId, teleprompterPath, 'delivery_file'),
        'utf8',
      );
    } catch {
      teleprompterText = null;
    }
  }
  if (teleprompterText === null && finalScriptText !== null) {
    // 无独立提词稿时由定稿派生（复用 toTeleprompterText，不伪造）。
    teleprompterText = toTeleprompterText(finalScriptText);
  }
  if (teleprompterPath === null) {
    notes.push('历史制片单未登记提词稿（旧单兼容，不报错）；已由定稿派生纯文本');
  } else if (!teleprompter.exists) {
    notes.push('提词稿文件缺失：请重新生成筹备产物');
  }

  const shotListPath = sheet.step3_prep?.shot_list_file ?? null;
  const shotList = fileView(
    '拍摄清单',
    shotListPath,
    shotListPath === null
      ? false
      : await existsFile(root, input.accountId, input.sheetId, shotListPath),
  );
  if (shotListPath === null) {
    notes.push('历史制片单未登记拍摄清单（旧单兼容，不报错）');
  } else if (!shotList.exists) {
    notes.push('拍摄清单文件缺失：请重新生成筹备产物');
  }

  const proposalId = sheet.step1_brief.proposal_id ?? null;
  const decisionId = sheet.step1_brief.decision_id ?? null;
  const proposal = proposalId === null ? undefined : await readProposal(root, input.accountId, proposalId);
  if (proposalId !== null && proposal === undefined) {
    notes.push('关联提案不存在或不可读；无法展示待补镜头与立项依据');
  }
  if (proposalId === null) {
    notes.push('历史制片单无立项提案（旧单兼容）；无待补镜头记录');
  }
  const decisions =
    proposalId === null ? [] : await listDecisions(root, input.accountId, proposalId);
  const pendingShots = dedupePending([
    ...(proposal?.gaps ?? []).map((gap) => ({
      kind: gap.kind,
      note: gap.note,
      from: 'proposal' as const,
      decision_id: null,
    })),
    ...decisions.flatMap((decision) =>
      decision.reshoot_list.map((item) => ({
        kind: item.kind,
        note: item.note,
        from: 'decision' as const,
        decision_id: decision.decision_id,
      })),
    ),
  ]);

  const evidenceIds = sheet.step1_brief.evidence_ids ?? [];
  if (evidenceIds.length === 0) {
    notes.push('无证据链接：事实定位不可用（可回到编导讨论补齐证据）');
  }
  const facts: DeliveryFactView[] = await Promise.all(
    evidenceIds.map(async (evidenceId) => {
      const resolution = await resolveEvidenceLink(root, {
        accountId: input.accountId,
        evidenceId,
      });
      const estimated = resolution.estimated;
      return {
        ...resolution,
        // 估算来源统一标 locator_kind=estimated（DEV_SPEC §5）。
        locator_kind: estimated ? 'estimated' : resolution.locator_kind,
        unavailable_reason: describeUnavailable(resolution),
      };
    }),
  );

  const referenceIds = sheet.step1_brief.reference_ids ?? [];
  const references = await Promise.all(
    referenceIds.map(async (referenceId) => {
      const description = await describeReference(root, input.accountId, referenceId);
      return {
        reference_id: referenceId,
        description: description ?? null,
        available: description !== undefined,
      };
    }),
  );
  for (const reference of references) {
    if (!reference.available) {
      notes.push(`参考作品 ${reference.reference_id} 已失效或不属于该账号；保留来源 ID 供追溯`);
    }
  }
  for (const fact of facts) {
    if (fact.reason === 'reference_unavailable') {
      const title = fact.source_description?.title ?? fact.source_id ?? '未知来源';
      notes.push(`事实来源参考已失效：${title}（保留来源说明，不静默丢失）`);
    } else if (fact.reason === 'media_missing') {
      notes.push(
        `自有素材缺失：需重新绑定 ${fact.rebind_path ?? fact.source_id ?? '未知素材'}`,
      );
    } else if (fact.reason === 'evidence_missing') {
      notes.push(`证据 ${fact.evidence_id} 不存在或不属于该账号`);
    }
    if (fact.estimated) {
      notes.push(`事实定位为估算时间轴（${fact.evidence_id}），不得当作精确时间`);
    }
  }

  return {
    account_id: input.accountId,
    sheet_id: input.sheetId,
    status: sheet.status,
    core_story: sheet.step1_brief.core_story,
    files: { final_script: finalScript, teleprompter, shot_list: shotList },
    final_script_text: finalScriptText,
    teleprompter_text: teleprompterText,
    pending_shots: pendingShots,
    facts,
    basis: {
      proposal_id: proposalId,
      decision_id: decisionId,
      angle_ids: sheet.step1_brief.angle_ids ?? [],
      reference_ids: referenceIds,
      references,
      decisions: decisions.map((decision) => ({
        decision_id: decision.decision_id,
        outcome: decision.outcome,
        reason: decision.reason,
        confirmed_facts: decision.confirmed_facts,
        decided_at: decision.decided_at,
      })),
    },
    notes,
  };
}

/** 规范入口别名（DEV_SPEC §5 任务契约 `getDelivery`）：等价 buildSheetDelivery。 */
export const getDelivery = buildSheetDelivery;
