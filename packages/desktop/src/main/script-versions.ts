import {
  checkFactsChanged,
  readScriptVersionContent,
  readScriptVersionIndex,
  recordScriptVersion,
  selectScriptVersion,
  toTeleprompterText,
  type ScriptVersion,
} from '@mediadesk/core';
import type {
  ScriptVersionDto,
  ScriptVersionListDto,
  ScriptVersionRecordResultDto,
  ScriptVersionSelectResultDto,
} from '../shared/ipc.js';
import { resolveConfirmedFactRefs } from './script-fact-refs.js';

function toVersionDto(version: ScriptVersion): ScriptVersionDto {
  return {
    versionId: version.version_id,
    origin: version.origin,
    author: version.author,
    contentRef: version.content_ref,
    factRefs: version.fact_refs,
    revision: version.revision,
    finalized: version.finalized,
    parentVersionId: version.parent_version_id,
    createdAt: version.created_at,
  };
}

/** 脚本版本数据层（F06）：三态列表 / 记录人工稿 / 选定定稿 / 提词稿。 */
export class ScriptVersionData {
  constructor(
    private readonly root: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(input: { accountId: string; sheetId: string }): Promise<ScriptVersionListDto> {
    const index = await readScriptVersionIndex(this.root, input.accountId, input.sheetId, this.now);
    return {
      revision: index.revision,
      selectedVersionId: index.selected_version_id,
      finalized: index.finalized,
      versions: index.versions.map(toVersionDto),
    };
  }

  /**
   * 记录人工修改（human）。事实改动检测返回改动事实，供 UI 提示复核。
   * 人工稿不经过迟到闸门（人工优先）。
   * 未显式传 factRefs 时优先用关联提案的主编确认事实；没有提案事实则传 undefined，
   * 由 core 在锁内继承上一版本的事实引用（避免读写竞态）。
   */
  async recordHuman(input: {
    accountId: string;
    sheetId: string;
    content: string;
    author: string;
    factRefs?: string[] | undefined;
  }): Promise<ScriptVersionRecordResultDto> {
    const confirmedFacts =
      input.factRefs === undefined
        ? await resolveConfirmedFactRefs(this.root, input.accountId, input.sheetId)
        : [];
    const factRefs = input.factRefs ?? (confirmedFacts.length > 0 ? confirmedFacts : undefined);
    const result = await recordScriptVersion({
      root: this.root,
      accountId: input.accountId,
      sheetId: input.sheetId,
      origin: 'human',
      author: input.author,
      content: input.content,
      ...(factRefs === undefined ? {} : { factRefs }),
      now: this.now,
    });
    const version = result.version as ScriptVersion;
    return {
      dropped: result.dropped,
      reason: result.reason,
      version: toVersionDto(version),
      factChanges: checkFactsChanged(version.fact_refs, input.content),
      revision: result.index.revision,
    };
  }

  /**
   * 选定/定稿：已确认事实被改动时默认拒绝（MD_SCRIPT_FACT_REVIEW_REQUIRED），
   * 主编/编导核对后 confirmFacts=true 才放行。闸门在 core 锁内复核，避免读写竞态。
   */
  async select(input: {
    accountId: string;
    sheetId: string;
    versionId: string;
    confirmFacts?: boolean | undefined;
  }): Promise<ScriptVersionSelectResultDto> {
    const selected = await selectScriptVersion({
      root: this.root,
      accountId: input.accountId,
      sheetId: input.sheetId,
      versionId: input.versionId,
      ...(input.confirmFacts === true ? { confirmFacts: true } : {}),
      now: this.now,
    });
    const content = await readScriptVersionContent(
      this.root,
      input.accountId,
      input.sheetId,
      selected.version.version_id,
    );
    return {
      version: toVersionDto(selected.version),
      factChanges: checkFactsChanged(selected.version.fact_refs, content),
      revision: selected.index.revision,
    };
  }

  /** 提词稿纯文本导出（去 markdown 标题符号）。 */
  async teleprompter(input: {
    accountId: string;
    sheetId: string;
    versionId: string;
  }): Promise<{ versionId: string; text: string }> {
    const content = await readScriptVersionContent(this.root, input.accountId, input.sheetId, input.versionId);
    return { versionId: input.versionId, text: toTeleprompterText(content) };
  }
}
