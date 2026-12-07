import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MdeskError,
  generateScriptVariants,
  parseProviders,
  LlmScriptEngine,
  resolveAppStateDir,
  type GeneratedScript,
  type ScriptAngle,
  type ScriptGenerationEngine,
} from '@mediadesk/core';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface SheetScriptFlags {
  account: string;
  sheet: string;
}

const sheetScriptFlags: SheetScriptFlags = {
  account: '',
  sheet: '',
};

const ANGLE_TEXT: Record<ScriptAngle, string> = {
  conflict: '冲突开场：先把观众拉进矛盾现场。',
  rant: '观点开场：直接说清楚立场和反对什么。',
  story: '故事开场：从一个人物和具体场景讲起。',
  data: '数据开场：用一个可核对的数字建立可信度。',
  cta: '行动开场：先讲观众能得到什么，再给出口。',
};

function createFixtureEngine(): ScriptGenerationEngine {
  let sequence = 0;
  return {
    async generate(input): Promise<GeneratedScript> {
      sequence += 1;
      const story = input.sheet.step1_brief.core_story.trim();
      const role = input.handbook.persona.role.trim();
      return {
        title: `${ANGLE_TEXT[input.angle].split('：')[0]}｜${input.sheet.sheet_id}`,
        hook: ANGLE_TEXT[input.angle],
        body_markdown: [
          `我是${role}。`,
          story,
          `这版从${input.angle}角度讲，保留原来的事实和数字，不额外编造。`,
        ].join('\n'),
        cta: '评论区说说你的看法，关注我继续看下一步。',
        estimated_duration_sec: 30 + (sequence % 3) * 5,
      };
    },
    async deaiQa(input) {
      return input.text;
    },
    async dedupRewrite(input) {
      return `${input.text}\n换一种讲法：先交代结果，再补现场细节。`;
    },
  };
}

async function loadProviders(root: string) {
  const providersPath = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(providersPath, 'utf8');
  } catch {
    throw new MdeskError('MD_CFG_MISSING', `未找到 ${providersPath}`, {
      remediation: '复制 config/providers.example.json 为 config/providers.json 并填写通道与模型',
    });
  }
  return parseProviders(JSON.parse(text) as unknown);
}

async function loadBudget(root: string, appDir: string) {
  const providersPath = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(providersPath, 'utf8');
  } catch {
    return undefined;
  }
  const providers = parseProviders(JSON.parse(text) as unknown);
  return {
    limitCny: providers.budget_guard.daily_api_limit_cny,
    appDir,
  };
}

export const command = defineCommand({
  path: ['sheet', 'script'],
  summary: '并行生成 3 版写稿、去 AI 味与查重（S2-2）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.requiredOption('--sheet <sheet_id>', '制片单 ID');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as { account?: string; sheet?: string };
      sheetScriptFlags.account = opts.account ?? '';
      sheetScriptFlags.sheet = opts.sheet ?? '';
    });
  },
  async run(_argv, ctx) {
    const offline = ctx.env['MEDIADESK_OFFLINE'] === '1';
    const useFixture = ctx.env['MEDIADESK_SCRIPT_FIXTURE'] === '1' || offline;
    const appDir = resolveAppStateDir({ env: ctx.env });
    const budget = await loadBudget(ctx.root, appDir);
    // fixture 模式不需要 providers；真实模式才要求通道与模型配置。
    const engine: ScriptGenerationEngine = useFixture
      ? createFixtureEngine()
      : new LlmScriptEngine({ providers: await loadProviders(ctx.root), env: ctx.env });
    const result = await generateScriptVariants({
      root: ctx.root,
      accountId: sheetScriptFlags.account,
      sheetId: sheetScriptFlags.sheet,
      engine,
      ...(budget === undefined ? {} : { budget }),
      appDir,
    });
    const warnings = result.failures.map(
      (failure) => `变体 ${failure.variantId}（${failure.angle}）失败：${failure.code}`,
    );
    return {
      data: {
        accountId: result.accountId,
        sheetId: result.sheetId,
        requested: result.requested,
        generated: result.generated,
        // 明确区分离线演示（fixture）与真实模型调用。
        engine: useFixture ? 'fixture' : 'llm',
        offline: useFixture,
        variants: result.variants.map((artifact) => ({
          variantId: artifact.variant.variant_id,
          angle: artifact.variant.angle,
          markdownPath: artifact.markdownPath,
          variantPath: artifact.variantPath,
          deaiPassed: artifact.variant.deai?.passed === true,
          dedup: artifact.variant.dedup ?? null,
        })),
        failures: result.failures,
      },
      warnings,
      human: [
        useFixture ? '（离线演示：fixture 引擎，未调用真实模型）' : '（真实模型生成）',
        `已生成 ${result.generated}/${result.requested} 版：${result.variants
          .map((artifact) => artifact.variant.variant_id)
          .join(', ')}`,
        '下一步：mdesk sheet select --sheet <sheet_id> --variant v1|v2|v3',
      ].join('\n'),
    };
  },
});