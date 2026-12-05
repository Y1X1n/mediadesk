import { mkdir, readFile, rm } from 'node:fs/promises';
import { MdeskError, isMdeskError } from '../../errors.js';
import { atomicWriteFile, atomicWriteJson } from '../../fs/atomic-write.js';
import { acquireAccountLock } from '../../fs/lock.js';
import { resolveSheetPath } from '../../fs/path-guard.js';
import {
  SCRIPT_ANGLES,
  parseScriptVariant,
  type ScriptAngle,
  type ScriptVariant,
  type ScriptVariantId,
} from '../../schema/script-variant.js';
import {
  assertBudgetAvailable,
} from '../ai/budget.js';
import { buildTaskContext } from '../ai/context.js';
import { loadPromptTemplate } from '../ai/prompts.js';
import { loadDeaiBlacklist, runDeaiForFields, sameNumbers } from './deai.js';
import { evaluateDedup, findRecentMatrixGroupScripts } from './dedup.js';
import { SCRIPT_DEAI_FAILED } from './select.js';
import type {
  GenerateScriptVariantsOptions,
  GenerateScriptVariantsResult,
  GeneratedScript,
  ScriptVariantArtifact,
  ScriptVariantFailure,
} from './types.js';

export const SCRIPT_GENERATION_FAILED = 'MD_SCRIPT_GENERATION_FAILED';
export const SCRIPT_VARIANT_FAILED = 'MD_SCRIPT_VARIANT_FAILED';
export const VARIANT_IDS: readonly ScriptVariantId[] = ['v1', 'v2', 'v3'];

function normalizeAngles(angles: readonly ScriptAngle[] | undefined): ScriptAngle[] {
  const selected = angles ?? ['conflict', 'story', 'data'];
  if (selected.length !== 3 || new Set(selected).size !== 3) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'angles 必须为 3 个不同的切入角', {
      remediation: `从 ${SCRIPT_ANGLES.join('/')} 中选择 3 个`,
      details: { field: 'angles' },
    });
  }
  for (const angle of selected) {
    if (!SCRIPT_ANGLES.includes(angle)) {
      throw new MdeskError('MD_SCHEMA_INVALID', 'angle 非法', {
        remediation: `使用 ${SCRIPT_ANGLES.join('/')}`,
        details: { field: 'angle' },
      });
    }
  }
  return [...selected];
}

function markdownFor(variant: ScriptVariant): string {
  return [
    `# ${variant.title}`,
    '',
    `## Hook`,
    '',
    variant.hook,
    '',
    variant.body_markdown.trim(),
    '',
    `## CTA`,
    '',
    variant.cta,
    '',
  ].join('\n');
}

async function restoreOrRemove(path: string, previous: string | undefined): Promise<void> {
  if (previous === undefined) {
    await rm(path, { force: true }).catch(() => undefined);
    return;
  }
  await atomicWriteFile(path, previous).catch(() => undefined);
}

async function writeArtifacts(
  markdownPath: string,
  variantPath: string,
  markdown: string,
  variant: ScriptVariant,
): Promise<void> {
  const previousMarkdown = await readFile(markdownPath, 'utf8').catch(() => undefined);
  const previousVariant = await readFile(variantPath, 'utf8').catch(() => undefined);
  try {
    await atomicWriteFile(markdownPath, markdown);
    await atomicWriteJson(variantPath, variant);
  } catch (error) {
    await restoreOrRemove(markdownPath, previousMarkdown);
    await restoreOrRemove(variantPath, previousVariant);
    throw error;
  }
}

function validateGeneratedScript(value: GeneratedScript): void {
  if (
    value.title.trim().length === 0 ||
    value.hook.trim().length === 0 ||
    value.body_markdown.trim().length === 0 ||
    value.cta.trim().length === 0 ||
    !Number.isInteger(value.estimated_duration_sec) ||
    value.estimated_duration_sec < 5 ||
    value.estimated_duration_sec > 600
  ) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'script_variant 输出非法', {
      remediation: '模型/适配器必须返回完整 title/hook/body/cta/estimated_duration_sec',
      details: { field: 'script_variant' },
    });
  }
}

export async function generateScriptVariants(
  options: GenerateScriptVariantsOptions,
): Promise<GenerateScriptVariantsResult> {
  const now = options.now ?? (() => new Date());
  const nowDate = now();
  const angles = normalizeAngles(options.angles);
  const maxRetries = Math.min(Math.max(options.maxRetries ?? 2, 0), 2);
  if (options.budget !== undefined) {
    await assertBudgetAvailable({
      limitCny: options.budget.limitCny,
      ...(options.budget.appDir === undefined ? {} : { appDir: options.budget.appDir }),
      ...(options.budget.now === undefined ? {} : { now: options.budget.now }),
    });
  }

  const baseContext = await buildTaskContext({
    root: options.root,
    accountId: options.accountId,
    sheetId: options.sheetId,
  });
  if (baseContext.sheet === null) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'sheet 不存在', {
      details: { sheetId: options.sheetId },
    });
  }
  const context =
    baseContext.sheet.step1_brief.framework_ref === null ||
    baseContext.sheet.step1_brief.framework_ref === undefined
      ? baseContext
      : await buildTaskContext({
          root: options.root,
          accountId: options.accountId,
          sheetId: options.sheetId,
          publicPaths: [baseContext.sheet.step1_brief.framework_ref],
        });
  const sheet = context.sheet;
  if (sheet === null) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'sheet 不存在', {
      details: { sheetId: options.sheetId },
    });
  }
  const writerPrompt = await loadPromptTemplate('script_writer.md', {
    ...(options.promptsDir === undefined ? {} : { promptsDir: options.promptsDir }),
  });
  const deaiPrompt = await loadPromptTemplate('deai_qa.md', {
    ...(options.promptsDir === undefined ? {} : { promptsDir: options.promptsDir }),
  });
  const blacklist = await loadDeaiBlacklist(
    process.env['MEDIADESK_DEAI_BLACKLIST'] ?? undefined,
  );

  let dedupCandidates: Awaited<ReturnType<typeof findRecentMatrixGroupScripts>> = [];
  if (context.handbook.mode === 3 && context.handbook.matrix_group_id !== undefined) {
    dedupCandidates = await findRecentMatrixGroupScripts({
      root: options.root,
      accountId: options.accountId,
      matrixGroupId: context.handbook.matrix_group_id,
      ...(options.appDir === undefined ? {} : { appDir: options.appDir }),
      now,
    });
  }

  const lock = await acquireAccountLock({
    root: options.root,
    accountId: options.accountId,
    command: 'sheet script',
  });
  try {
    const variantsDir = resolveSheetPath(
      options.root,
      options.accountId,
      options.sheetId,
      'variants',
      'variants',
    );
    await mkdir(variantsDir, { recursive: true });

    const failures: ScriptVariantFailure[] = [];
    const artifacts: ScriptVariantArtifact[] = [];
    const results = await Promise.allSettled(
      angles.map(async (angle, index): Promise<ScriptVariantArtifact | null> => {
        const variantId = VARIANT_IDS[index] as ScriptVariantId;
        let lastError: unknown;
        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
          try {
            const generated = await options.engine.generate({
              accountId: options.accountId,
              sheetId: options.sheetId,
              variantId,
              angle,
              attempt,
              systemPrompt: writerPrompt,
              untrustedContext: context.untrustedContext,
              sheet,
              handbook: context.handbook,
              ...(options.signal === undefined ? {} : { signal: options.signal }),
            });
            validateGeneratedScript(generated);
            const baseline = {
              title: generated.title,
              hook: generated.hook,
              body_markdown: generated.body_markdown,
              cta: generated.cta,
            };
            const deai = await runDeaiForFields({
              accountId: options.accountId,
              sheetId: options.sheetId,
              fields: [
                { field: 'title', text: generated.title },
                { field: 'hook', text: generated.hook },
                { field: 'body_markdown', text: generated.body_markdown },
                { field: 'cta', text: generated.cta },
              ],
              catchphrases: context.handbook.persona.catchphrases ?? [],
              blacklist,
              engine: options.engine,
              systemPrompt: deaiPrompt,
              now,
              ...(options.signal === undefined ? {} : { signal: options.signal }),
            });
            let body = deai.texts['body_markdown'] ?? generated.body_markdown;
            let finalDeai = deai.report;
            const dedup = await evaluateDedup({
              accountId: options.accountId,
              sheetId: options.sheetId,
              text: body,
              candidates: dedupCandidates,
              engine: options.engine,
              systemPrompt: deaiPrompt,
              ...(options.appDir === undefined
                ? {}
                : { audit: { appDir: options.appDir, now } }),
              ...(options.signal === undefined ? {} : { signal: options.signal }),
            });
            if (dedup.report.rewritten) {
              const rewritten = await runDeaiForFields({
                accountId: options.accountId,
                sheetId: options.sheetId,
                fields: [{ field: 'body_markdown', text: dedup.text }],
                catchphrases: context.handbook.persona.catchphrases ?? [],
                blacklist,
                engine: options.engine,
                systemPrompt: deaiPrompt,
                now,
                ...(options.signal === undefined ? {} : { signal: options.signal }),
              });
              body = rewritten.texts['body_markdown'] ?? dedup.text;
              finalDeai = {
                ...rewritten.report,
                passed: finalDeai.passed && rewritten.report.passed,
                blacklist_hits: [
                  ...new Set([
                    ...finalDeai.blacklist_hits,
                    ...rewritten.report.blacklist_hits,
                  ]),
                ],
              };
            } else {
              body = dedup.text;
            }
            const finalFields = {
              title: deai.texts['title'] ?? generated.title,
              hook: deai.texts['hook'] ?? generated.hook,
              body_markdown: body,
              cta: deai.texts['cta'] ?? generated.cta,
            };
            const numberMismatch = (
              Object.keys(baseline) as Array<keyof typeof baseline>
            ).filter((field) => !sameNumbers(baseline[field], finalFields[field]));
            if (numberMismatch.length > 0) {
              throw new MdeskError(
                SCRIPT_DEAI_FAILED,
                'dedup/去 AI 味后数字与初始基线不一致',
                {
                  remediation: '重新生成该变体或人工校对数字',
                  details: { variantId, angle, fields: numberMismatch },
                },
              );
            }
            const variant = parseScriptVariant({
              schema_version: 1,
              sheet_id: options.sheetId,
              account_id: options.accountId,
              variant_id: variantId,
              angle,
              title: finalFields.title,
              hook: finalFields.hook,
              body_markdown: finalFields.body_markdown,
              cta: finalFields.cta,
              estimated_duration_sec: generated.estimated_duration_sec,
              deai: finalDeai,
              ...(context.handbook.mode === 3 ? { dedup: dedup.report } : {}),
              created_at: nowDate.toISOString(),
            });
            const markdownName = `${variantId}_${angle}.md`;
            const variantName = `${variantId}_${angle}.json`;
            const markdownPath = resolveSheetPath(
              options.root,
              options.accountId,
              options.sheetId,
              `variants/${markdownName}`,
              'variant_markdown',
            );
            const variantPath = resolveSheetPath(
              options.root,
              options.accountId,
              options.sheetId,
              `variants/${variantName}`,
              'script_variant',
            );
            await writeArtifacts(markdownPath, variantPath, markdownFor(variant), variant);
            return {
              variant,
              markdownPath: `workspaces/${options.accountId}/sheets/${options.sheetId}/variants/${markdownName}`,
              variantPath: `workspaces/${options.accountId}/sheets/${options.sheetId}/variants/${variantName}`,
            };
          } catch (error) {
            lastError = error;
          }
        }
        const normalized = isMdeskError(lastError)
          ? lastError
          : new MdeskError(SCRIPT_VARIANT_FAILED, `变体 ${variantId} 生成失败`, {
              cause: lastError,
              remediation: '检查模型适配器/上下文后重试',
              details: { variantId, angle },
            });
        failures.push({
          variantId,
          angle,
          code: normalized.code,
          message: normalized.message,
        });
        return null;
      }),
    );
    for (const result of results) {
      if (result.status === 'fulfilled' && result.value !== null) {
        artifacts.push(result.value);
      }
    }
    artifacts.sort((left, right) => left.variant.variant_id.localeCompare(right.variant.variant_id));
    if (artifacts.length === 0) {
      throw new MdeskError(SCRIPT_GENERATION_FAILED, '3 版脚本均生成失败', {
        remediation: '检查模型/预算/网络后重试',
        details: { failures },
      });
    }
    return {
      accountId: options.accountId,
      sheetId: options.sheetId,
      requested: angles.length,
      generated: artifacts.length,
      variants: artifacts,
      failures,
    };
  } finally {
    await lock.release().catch(() => undefined);
  }
}
