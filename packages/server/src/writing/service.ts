import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ScriptVersionFile, Workspace } from '../storage/workspace.js';
import type { ProjectsService } from '../projects/service.js';
import type { AccountsService, Account } from '../accounts/service.js';
import type { RadarService, ReferenceItem } from '../radar/service.js';
import type { DeconstructService, Angle } from '../deconstruct/service.js';
import type { ModelRegistry } from '../pi/models.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import {
  DEFAULT_DEAI_BLACKLIST,
  scanDeaiText,
  type DeaiBlacklist,
  type DeaiScanResult,
} from './deai.js';
import {
  DEAI_REWRITE_SYSTEM_PROMPT,
  PREP_DOCS_SYSTEM_PROMPT,
  VARIANT_ANGLES,
  WRITING_SYSTEM_PROMPT,
  buildDeaiRewritePrompt,
  buildPrepDocsPrompt,
  buildVariantUserPrompt,
} from '../prompts/writing.js';

export type CreationEvent =
  | {
      type: 'variant_start';
      requestId: string;
      projectId: string;
      index: number;
      label: string;
    }
  | {
      type: 'variant_delta';
      requestId: string;
      projectId: string;
      index: number;
      text: string;
    }
  | {
      type: 'variant_done';
      requestId: string;
      projectId: string;
      index: number;
      label: string;
      version: ScriptVersionFile;
    }
  | {
      type: 'variants_done';
      requestId: string;
      projectId: string;
      versions: ScriptVersionFile[];
      aborted: boolean;
    }
  | {
      type: 'variants_error';
      requestId: string;
      projectId: string;
      message: string;
    };

export interface GenerateVariantsInput {
  projectId: string;
  requestId: string;
  angleId?: string;
}

export interface DeaiRewriteResult {
  version: ScriptVersionFile;
  text: string;
  scan: DeaiScanResult;
}

export interface PrepDocsResult {
  teleprompter: string;
  shotList: string;
  teleprompterPath: string;
  shotListPath: string;
  generatedAt: string;
}

const PrepDocsSchema = z.object({
  teleprompter: z.string().min(1),
  shotList: z.string().min(1),
});

function isSignalAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

function assistantText(message: {
  content: ReadonlyArray<{ type: string; text?: string }>;
  stopReason: string;
  errorMessage?: string;
}): string {
  if (message.stopReason === 'error' || message.stopReason === 'aborted') {
    throw new MediaDeskError(
      message.stopReason === 'aborted' ? 'ERR_ABORTED' : 'ERR_PROVIDER_REQUEST',
      message.stopReason === 'aborted'
        ? '生成已停止。'
        : (message.errorMessage ?? '模型调用失败，请检查密钥与网络。'),
    );
  }
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('')
    .trim();
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '模型未返回可解析的 JSON 结果。');
  }
  return candidate.slice(start, end + 1);
}

export class WritingService {
  constructor(
    private readonly workspace: Workspace,
    private readonly projects: ProjectsService,
    private readonly accounts: AccountsService,
    private readonly radar: RadarService,
    private readonly deconstruct: DeconstructService,
    private readonly models: ModelRegistry,
  ) {}

  async loadBlacklist(): Promise<DeaiBlacklist> {
    const overridePath = join(this.workspace.root, 'config', 'deai_blacklist.json');
    if (!existsSync(overridePath)) {
      return DEFAULT_DEAI_BLACKLIST;
    }
    try {
      const raw = await readFile(overridePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      const result = z
        .object({
          schema_version: z.literal(1),
          terms: z.array(z.string().min(1)),
          patterns: z.array(z.string().min(1)),
        })
        .safeParse(parsed);
      if (result.success) {
        return {
          schemaVersion: 1,
          terms: result.data.terms,
          patterns: result.data.patterns,
        };
      }
    } catch {
      // 覆盖文件损坏时回退到内置黑名单，不阻断写稿。
    }
    return DEFAULT_DEAI_BLACKLIST;
  }

  async deaiScan(projectId: string, content?: string): Promise<DeaiScanResult> {
    const project = this.projects.get(projectId);
    const text =
      content !== undefined ? content : (await this.projects.readScript(projectId)).content;
    void project;
    const blacklist = await this.loadBlacklist();
    return scanDeaiText(text, blacklist);
  }

  async generateVariants(
    input: GenerateVariantsInput,
    emit: (event: CreationEvent) => void,
    signal?: AbortSignal,
  ): Promise<ScriptVersionFile[]> {
    const project = this.projects.get(input.projectId);
    const account = project.accountId === null ? null : this.accounts.get(project.accountId);
    const reference = project.sourceRefId === null ? null : this.radar.get(project.sourceRefId);
    const angleId = input.angleId ?? project.sourceAngleId;
    const angle =
      angleId === null || angleId === undefined ? null : this.deconstruct.getAngle(angleId);
    const context = this.buildVariantContext(
      project.title,
      project.goal,
      account,
      reference,
      angle,
    );
    const model = await this.models.resolveWithFallback('chat');
    const versions: ScriptVersionFile[] = [];
    let aborted = false;

    for (let index = 0; index < VARIANT_ANGLES.length; index += 1) {
      const angleDef = VARIANT_ANGLES[index];
      if (angleDef === undefined) {
        continue;
      }
      if (isSignalAborted(signal)) {
        aborted = true;
        break;
      }
      emit({
        type: 'variant_start',
        requestId: input.requestId,
        projectId: project.id,
        index,
        label: angleDef.label,
      });
      let text = '';
      try {
        const stream = this.models.models.streamSimple(
          model,
          {
            systemPrompt: WRITING_SYSTEM_PROMPT,
            messages: [
              {
                role: 'user',
                content: buildVariantUserPrompt({
                  ...context,
                  label: angleDef.label,
                  directive: angleDef.directive,
                }),
                timestamp: Date.now(),
              },
            ],
          },
          {
            maxTokens: 3000,
            ...(signal === undefined ? {} : { signal }),
          },
        );
        for await (const event of stream) {
          if (event.type === 'text_delta') {
            text += event.delta;
            emit({
              type: 'variant_delta',
              requestId: input.requestId,
              projectId: project.id,
              index,
              text: event.delta,
            });
          }
        }
        const final = await stream.result();
        const finalText = assistantText(final);
        if (finalText.length > 0) {
          text = finalText;
        }
      } catch (error) {
        const abortedRun =
          isSignalAborted(signal) ||
          (error instanceof MediaDeskError && error.code === 'ERR_ABORTED');
        if (abortedRun && text.trim().length === 0) {
          emit({
            type: 'variants_done',
            requestId: input.requestId,
            projectId: project.id,
            versions,
            aborted: true,
          });
          return versions;
        }
        if (text.trim().length === 0) {
          emit({
            type: 'variants_error',
            requestId: input.requestId,
            projectId: project.id,
            message: error instanceof Error ? error.message : String(error),
          });
          return versions;
        }
        aborted = abortedRun;
      }
      const label = aborted
        ? `版本${index + 1}·${angleDef.label}·已停止`
        : `版本${index + 1}·${angleDef.label}`;
      const version = await this.projects.saveVersionOnly(project.id, {
        content: text.trim(),
        label,
        origin: 'ai',
      });
      versions.push(version);
      emit({
        type: 'variant_done',
        requestId: input.requestId,
        projectId: project.id,
        index,
        label: angleDef.label,
        version,
      });
      if (aborted) {
        break;
      }
    }
    emit({
      type: 'variants_done',
      requestId: input.requestId,
      projectId: project.id,
      versions,
      aborted,
    });
    return versions;
  }

  private buildVariantContext(
    projectTitle: string,
    goal: string,
    account: Account | null,
    reference: ReferenceItem | null,
    angle: Angle | null,
  ): {
    projectTitle: string;
    goal: string;
    accountName: string;
    roleDesc: string;
    audience: string;
    toneStyle: string;
    catchphrases: string[];
    tabooWords: string[];
    referenceTitle: string;
    referenceContent: string;
    deconstructJson: string;
    angleStatement: string;
    angleNotes: string;
  } {
    return {
      projectTitle,
      goal,
      accountName: account?.name ?? '',
      roleDesc: account?.roleDesc ?? '',
      audience: account?.audience ?? '',
      toneStyle: account?.toneStyle ?? '',
      catchphrases: account?.catchphrases ?? [],
      tabooWords: account?.tabooWords ?? [],
      referenceTitle: reference?.title ?? '',
      referenceContent: reference?.contentText ?? '',
      deconstructJson:
        reference?.deconstruct === null || reference?.deconstruct === undefined
          ? ''
          : JSON.stringify(reference.deconstruct),
      angleStatement: angle?.statement ?? '',
      angleNotes: angle?.notes ?? '',
    };
  }

  async deaiRewrite(projectId: string, content?: string): Promise<DeaiRewriteResult> {
    const project = this.projects.get(projectId);
    const account = project.accountId === null ? null : this.accounts.get(project.accountId);
    const source =
      content !== undefined ? content : (await this.projects.readScript(projectId)).content;
    if (source.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法进行去 AI 味重写。');
    }
    const blacklist = await this.loadBlacklist();
    const scan = scanDeaiText(source, blacklist);
    const model = await this.models.resolveWithFallback('utility');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: DEAI_REWRITE_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildDeaiRewritePrompt({
              content: source,
              hits: [...new Set(scan.hits.map((hit) => hit.text))].slice(0, 30),
              toneStyle: account?.toneStyle ?? '',
              catchphrases: account?.catchphrases ?? [],
              tabooWords: account?.tabooWords ?? [],
            }),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 4000, signal: AbortSignal.timeout(120_000) },
    );
    const rewritten = assistantText(message);
    if (rewritten.length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '改写结果为空，请重试。');
    }
    const version = await this.projects.saveVersionOnly(projectId, {
      content: rewritten,
      label: '去 AI 味重写',
      origin: 'deai',
    });
    return { version, text: rewritten, scan: scanDeaiText(rewritten, blacklist) };
  }

  async generatePrepDocs(projectId: string): Promise<PrepDocsResult> {
    const project = this.projects.get(projectId);
    const script = await this.projects.readScript(projectId);
    if (script.content.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法生成提词稿与拍摄清单。');
    }
    const model = await this.models.resolveWithFallback('chat');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: PREP_DOCS_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildPrepDocsPrompt({
              projectTitle: project.title,
              content: script.content,
            }),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 6000, signal: AbortSignal.timeout(180_000) },
    );
    const raw = assistantText(message);
    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJsonObject(raw));
    } catch (error) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '提词稿与拍摄清单不是合法 JSON。',
        error instanceof Error ? error.message : raw.slice(0, 300),
      );
    }
    const result = PrepDocsSchema.safeParse(parsed);
    if (!result.success) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        '提词稿与拍摄清单结构不符合约定，请重试。',
        JSON.stringify(result.error.issues.slice(0, 5)),
      );
    }
    const teleprompterPath = 'teleprompter.md';
    const shotListPath = 'shot_list.md';
    await this.workspace.writeProjectFile(
      project.folderRelPath,
      teleprompterPath,
      `${result.data.teleprompter}\n`,
    );
    await this.workspace.writeProjectFile(
      project.folderRelPath,
      shotListPath,
      `${result.data.shotList}\n`,
    );
    return {
      teleprompter: result.data.teleprompter,
      shotList: result.data.shotList,
      teleprompterPath,
      shotListPath,
      generatedAt: nowIso(),
    };
  }

  async readPrepDocs(projectId: string): Promise<{
    teleprompter: string;
    shotList: string;
    teleprompterPath: string;
    shotListPath: string;
  }> {
    const project = this.projects.get(projectId);
    const teleprompterPath = 'teleprompter.md';
    const shotListPath = 'shot_list.md';
    return {
      teleprompter: await this.workspace.readProjectFile(project.folderRelPath, teleprompterPath),
      shotList: await this.workspace.readProjectFile(project.folderRelPath, shotListPath),
      teleprompterPath,
      shotListPath,
    };
  }
}
