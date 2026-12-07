import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  acquireAccountLock,
  atomicWriteFile,
  atomicWriteJson,
  createSheet,
  deriveFactRefs,
  generateScriptVariants,
  LlmScriptEngine,
  parseHandbook,
  parseProviders,
  parseSheet,
  readScriptVersionIndex,
  recordScriptVersion,
  resolveAccountPath,
  resolveSheetPath,
  selectScriptVariant,
  transitionSheet,
  MdeskError,
  type GeneratedScript,
  type ScriptAngle,
  type ScriptGenerationEngine,
} from '@mediadesk/core';
import type { TaskExecutorMap, TaskExecutorContext } from './tasks.js';
import type { TaskRecord } from './tasks.js';
import { resolveConfirmedFactRefs } from './script-fact-refs.js';
import { buildProviderEnv, type SecretReader } from './provider-env.js';

/** 真实模型引擎：读取工作区 providers.json（provider 无关）；缺失时抛 MD_CFG_MISSING。 */
/** 真实模型引擎：读取工作区 providers.json；缺失时抛 MD_CFG_MISSING。
 *  引导页保存的 key（safeStorage）经 buildProviderEnv 注入通道 env，真实生效。 */
async function loadRealEngine(
  root: string,
  secure: SecretReader | undefined,
  fetchImpl: typeof fetch | undefined,
): Promise<ScriptGenerationEngine> {
  const providersPath = join(root, 'config', 'providers.json');
  let text: string;
  try {
    text = await readFile(providersPath, 'utf8');
  } catch (error) {
    throw new MdeskError('MD_CFG_MISSING', '未配置真实模型通道', {
      cause: error,
      remediation: '点击「一键初始化模型配置」生成模板，或复制 config/providers.example.json 为 config/providers.json',
      details: { field: 'config/providers.json' },
    });
  }
  const providers = parseProviders(JSON.parse(text) as unknown);
  const env = secure === undefined ? process.env : await buildProviderEnv(secure, providers);
  return new LlmScriptEngine({
    providers,
    env,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  });
}

const ANGLE_TEXT: Record<ScriptAngle, string> = {
  conflict: '冲突开场：先把观众拉进矛盾现场。',
  rant: '观点开场：直接说清楚立场和反对什么。',
  story: '故事开场：从一个人物和具体场景讲起。',
  data: '数据开场：用一个可核对的数字建立可信度。',
  cta: '行动开场：先讲观众能得到什么，再给出口。',
};

/** 桌面本地 fake 引擎：只在离线/验收夹具使用，不调用真实模型。 */
export function createFixtureEngine(): ScriptGenerationEngine {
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

function textField(task: TaskRecord, key: string): string {
  const value = task.input[key];
  if (typeof value !== 'string') {
    throw new MdeskError('MD_SCHEMA_INVALID', `任务缺少 ${key}`, {
      details: { field: key },
    });
  }
  return value;
}

function optionalTextField(task: TaskRecord, key: string): string | undefined {
  const value = task.input[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

async function executeSheetNew(
  root: string,
  task: TaskRecord,
  context: TaskExecutorContext,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const accountId = textField(task, 'accountId');
  const idea = textField(task, 'idea');
  const goal = textField(task, 'goal');
  if (goal !== 'traffic' && goal !== 'persona' && goal !== 'conversion') {
    throw new MdeskError('MD_SCHEMA_INVALID', 'Step 1 goal 必须为 traffic/persona/conversion', {
      details: { field: 'goal' },
    });
  }
  const framework = optionalTextField(task, 'framework');
  const corpusIds = Array.isArray(task.input['corpusIds'])
    ? task.input['corpusIds'].filter((value): value is string => typeof value === 'string')
    : undefined;
  await context.report(10, 'creating', '创建 1_brief 制片单');
  const created = await createSheet({
    root,
    accountId,
    idea,
    goal,
    ...(framework === undefined ? {} : { framework }),
    ...(corpusIds === undefined ? {} : { corpusIds }),
    now,
  });
  // Step 1 的人工确认：创建成功后写入 confirmed_at，供 Step 2 状态机使用。
  await confirmSheetStep1(root, accountId, created.sheetId, now);
  await context.report(100, 'succeeded', '制片单已创建并确认');
  return { sheetId: created.sheetId, accountId, status: '1_brief' };
}

/** Step 1 确认的 read-modify-write；必须持有账号锁，避免与其他桌面/CLI 写交错。 */
export async function confirmSheetStep1(
  root: string,
  accountId: string,
  sheetId: string,
  now: () => Date,
): Promise<void> {
  const lock = await acquireAccountLock({
    root,
    accountId,
    command: 'desktop step1 confirm',
    now,
  });
  try {
    const sheetPath = resolveAccountPath(
      root,
      accountId,
      `sheets/${sheetId}/sheet.json`,
      'sheet',
    );
    const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
    const confirmed = parseSheet({
      ...sheet,
      updated_at: now().toISOString(),
      step1_brief: {
        ...sheet.step1_brief,
        confirmed_at: now().toISOString(),
      },
    });
    await atomicWriteJson(sheetPath, confirmed);
  } finally {
    await lock.release().catch(() => undefined);
  }
}

async function executeScriptGenerate(
  root: string,
  appDir: string,
  task: TaskRecord,
  context: TaskExecutorContext,
  now: () => Date,
  secure: SecretReader | undefined,
  fetchImpl: typeof fetch | undefined,
): Promise<Record<string, unknown>> {
  const accountId = textField(task, 'accountId');
  const sheetId = textField(task, 'sheetId');
  // 离线演示用 fixture；正常入口调用真实模型（providers.json，provider 无关）。
  const offline = task.input['offline'] === true;
  const engine = offline ? createFixtureEngine() : await loadRealEngine(root, secure, fetchImpl);
  // 迟到闸门：记录任务启动时的 revision；若之后出现人工修改，结果丢弃。
  const expectedRevision = (await readScriptVersionIndex(root, accountId, sheetId, now)).revision;
  await context.report(10, 'generating', offline ? '正在生成 3 版脚本（离线演示）' : '正在生成 3 版脚本（真实模型）');
  const result = await generateScriptVariants({
    root,
    accountId,
    sheetId,
    engine,
    appDir,
    now,
    signal: context.signal,
  });
  // 保留模型初稿三态：每个成功变体记录为 model 版本（含事实引用）。
  // 事实引用优先取主编确认事实；无立项提案时按正文派生（保证后续人工改动可复核）。
  const confirmedFacts = await resolveConfirmedFactRefs(root, accountId, sheetId);
  const recorded: string[] = [];
  for (const artifact of result.variants) {
    const content = [
      `# ${artifact.variant.title}`,
      '',
      artifact.variant.hook,
      '',
      artifact.variant.body_markdown,
      '',
      artifact.variant.cta,
    ].join('\n');
    const record = await recordScriptVersion({
      root,
      accountId,
      sheetId,
      origin: 'model',
      author: offline ? 'fixture' : 'model',
      content,
      factRefs: confirmedFacts.length > 0 ? confirmedFacts : deriveFactRefs(content),
      expectedRevision,
      now,
    });
    if (!record.dropped && record.version !== null) {
      recorded.push(record.version.version_id);
    }
  }
  await context.report(100, 'succeeded', `生成 ${result.generated}/${result.requested} 版`);
  return {
    requested: result.requested,
    generated: result.generated,
    offline,
    versions: recorded,
    variants: result.variants.map((artifact) => artifact.variant.variant_id),
    failures: result.failures,
  };
}

async function executeSelectScript(
  root: string,
  task: TaskRecord,
  context: TaskExecutorContext,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const accountId = textField(task, 'accountId');
  const sheetId = textField(task, 'sheetId');
  const variantId = textField(task, 'variantId');
  if (variantId !== 'v1' && variantId !== 'v2' && variantId !== 'v3') {
    throw new MdeskError('MD_SCHEMA_INVALID', 'variantId 必须为 v1/v2/v3', {
      details: { field: 'variantId' },
    });
  }
  await context.report(20, 'selecting', `正在选定 ${variantId}`);
  const result = await selectScriptVariant({ root, accountId, sheetId, variantId, now });
  await context.report(100, 'succeeded', `已选定 ${variantId}`);
  return {
    accountId: result.accountId,
    sheetId: result.sheetId,
    variantId: result.variantId,
    status: result.status,
  };
}

interface Backup {
  path: string;
  content: string | undefined;
}

async function restoreBackups(backups: Backup[]): Promise<void> {
  for (const backup of backups) {
    if (backup.content === undefined) {
      await rm(backup.path, { force: true }).catch(() => undefined);
    } else {
      await atomicWriteFile(backup.path, backup.content).catch(() => undefined);
    }
  }
}

async function executePrepGenerate(
  root: string,
  task: TaskRecord,
  context: TaskExecutorContext,
  now: () => Date,
): Promise<Record<string, unknown>> {
  const accountId = textField(task, 'accountId');
  const sheetId = textField(task, 'sheetId');
  const lock = await acquireAccountLock({
    root,
    accountId,
    command: 'desktop step3 prep',
    now,
  });
  try {
    return await executePrepGenerateLocked(root, task, context, now, accountId, sheetId);
  } finally {
    await lock.release().catch(() => undefined);
  }
}

async function executePrepGenerateLocked(
  root: string,
  task: TaskRecord,
  context: TaskExecutorContext,
  now: () => Date,
  accountId: string,
  sheetId: string,
): Promise<Record<string, unknown>> {
  const sheetPath = resolveAccountPath(root, accountId, `sheets/${sheetId}/sheet.json`, 'sheet');
  const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
  if (sheet.status !== '2_scripted' && sheet.status !== '3_prepped') {
    throw new MdeskError('MD_SCHEMA_INVALID', 'Step 3 需要先完成 2_scripted', {
      remediation: '先在 Step 2 选定脚本',
      details: { sheetId, status: sheet.status },
    });
  }
  const finalScript = resolveSheetPath(
    root,
    accountId,
    sheetId,
    sheet.step2_script?.selected_final ?? 'script_final.md',
    'script_final',
  );
  const script = await readFile(finalScript, 'utf8').catch(() => '');
  const teleprompter = [
    '# 提词器',
    '',
    `账号：${sheet.account_id}`,
    '',
    script.trim(),
    '',
  ].join('\n');
  const shotList = [
    '# 拍摄清单',
    '',
    '| 序号 | 画面 | 备注 |',
    '| --- | --- | --- |',
    '| 1 | 开场近景 | 说清冲突与结果 |',
    '| 2 | 中景补充 | 加入现场细节 |',
    '| 3 | CTA | 引导关注 |',
  ].join('\n');
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="960" viewBox="0 0 720 960"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#b4451f"/><stop offset="1" stop-color="#2b5c7a"/></linearGradient></defs><rect width="720" height="960" fill="url(#g)"/><text x="48" y="480" fill="#fff" font-size="36" font-family="sans-serif">配图占位（fixture）</text></svg>\n`;
  const outputs = [
    { relative: 'prep/teleprompter.md', content: teleprompter },
    { relative: 'prep/shot_list.md', content: shotList },
    { relative: 'prep/images/cover.svg', content: image },
  ];
  const backups: Backup[] = [];
  const sheetBackup = await readFile(sheetPath, 'utf8').catch(() => undefined);
  try {
    await context.report(20, 'preparing', '生成提词器、拍摄清单与配图');
    for (const output of outputs) {
      const absolute = resolveSheetPath(root, accountId, sheetId, output.relative, output.relative);
      backups.push({ path: absolute, content: await readFile(absolute, 'utf8').catch(() => undefined) });
      await mkdir(dirname(absolute), { recursive: true });
      await atomicWriteFile(absolute, output.content);
    }
    const updated = parseSheet({
      ...sheet,
      updated_at: now().toISOString(),
      step3_prep: {
        ...(sheet.step3_prep ?? {}),
        teleprompter_file: 'prep/teleprompter.md',
        shot_list_file: 'prep/shot_list.md',
        generated_images: [
          {
            id: 'img_cover',
            role: 'cover',
            cue: '封面配图（fixture）',
            path: 'prep/images/cover.svg',
          },
        ],
      },
    });
    let next = updated;
    if (sheet.status === '2_scripted') {
      const handbook = parseHandbook(
        JSON.parse(
          await readFile(resolveAccountPath(root, accountId, 'handbook.json', 'handbook'), 'utf8'),
        ) as unknown,
      );
      next = await transitionSheet({
        root,
        sheet: updated,
        handbook,
        target: '3_prepped',
        now,
      });
    }
    await atomicWriteJson(sheetPath, next);
    await context.report(100, 'succeeded', '筹备产物已生成');
    return {
      accountId,
      sheetId,
      status: next.status,
      artifacts: outputs.map((output) => output.relative),
    };
  } catch (error) {
    await restoreBackups([...backups, { path: sheetPath, content: sheetBackup }]);
    throw error;
  }
}

export function createTaskExecutors(options: {
  root: string;
  appDir: string;
  now?: () => Date;
  /** safeStorage 读取器（引导页保存的 key）；缺省仅用环境变量。 */
  secure?: SecretReader;
  /** 测试注入 fetch（不联网）；缺省全局 fetch。 */
  fetchImpl?: typeof fetch;
}): TaskExecutorMap {
  const now = options.now ?? (() => new Date());
  const executors: TaskExecutorMap = {
    sheet_new: (task, context) => executeSheetNew(options.root, task, context, now),
    script_generate: (task, context) =>
      executeScriptGenerate(
        options.root,
        options.appDir,
        task,
        context,
        now,
        options.secure,
        options.fetchImpl,
      ),
    sheet_select: (task, context) => executeSelectScript(options.root, task, context, now),
    prep_generate: (task, context) => executePrepGenerate(options.root, task, context, now),
  };
  return executors;
}
