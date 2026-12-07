import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MdeskError,
  NullLicenseProvider,
  atomicWriteJson,
  licenseStatusLabel,
  resolveAppStateDir,
} from '@mediadesk/core';

export const ONBOARDING_FILE = 'onboarding.json';

export interface OnboardingState {
  schema_version: 1;
  /** 工作区根（用户选择；允许跳过）。 */
  root: string | null;
  /** 账号 ID（创建或跳过）。 */
  accountId: string | null;
  /** providers 是否已导入/配置。 */
  providersConfigured: boolean;
  /** ASR 模式。 */
  asrMode: 'cloud' | 'local' | null;
  /** 云上传同意（必须显式勾选，不默认）。 */
  cloudConsent: boolean;
  /** 合规确认（必须显式勾选，不默认）。 */
  complianceAccepted: boolean;
  skipped: boolean;
  completed_at: string | null;
  updated_at: string;
}

export interface OnboardingInput {
  root?: string | null | undefined;
  accountId?: string | null | undefined;
  providersConfigured?: boolean | undefined;
  asrMode?: 'cloud' | 'local' | null | undefined;
  cloudConsent?: boolean | undefined;
  complianceAccepted?: boolean | undefined;
  skipped?: boolean | undefined;
}

export interface OnboardingStep {
  key: 'root' | 'account' | 'providers' | 'asr' | 'consent' | 'compliance';
  label: string;
  done: boolean;
  required: boolean;
}

export interface OnboardingView {
  state: OnboardingState;
  steps: OnboardingStep[];
  complete: boolean;
  needsConsent: boolean;
}

function statePath(appDir: string): string {
  return join(appDir, ONBOARDING_FILE);
}

function defaultState(now: Date): OnboardingState {
  return {
    schema_version: 1,
    root: null,
    accountId: null,
    providersConfigured: false,
    asrMode: null,
    cloudConsent: false,
    complianceAccepted: false,
    skipped: false,
    completed_at: null,
    updated_at: now.toISOString(),
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function buildSteps(state: OnboardingState): OnboardingStep[] {
  const asrNeedsConsent = state.asrMode === 'cloud';
  return [
    { key: 'root', label: '工作区根目录', done: state.root !== null, required: false },
    { key: 'account', label: '首个账号', done: state.accountId !== null, required: false },
    { key: 'providers', label: '模型 provider', done: state.providersConfigured, required: false },
    { key: 'asr', label: 'ASR 模式', done: state.asrMode !== null, required: false },
    {
      key: 'consent',
      label: '云上传同意',
      done: !asrNeedsConsent || state.cloudConsent,
      required: asrNeedsConsent,
    },
    {
      key: 'compliance',
      label: '合规确认',
      done: state.complianceAccepted,
      required: true,
    },
  ];
}

function view(state: OnboardingState): OnboardingView {
  const steps = buildSteps(state);
  return {
    state,
    steps,
    complete:
      state.skipped ||
      (state.complianceAccepted &&
        (state.asrMode !== 'cloud' || state.cloudConsent) &&
        state.completed_at !== null),
    needsConsent: state.asrMode === 'cloud' && !state.cloudConsent,
  };
}

/**
 * 首启向导状态：可重入、可跳过；合规确认与云上传同意不默认勾选。
 * 不创建账号/不写 providers，只记录向导进度；具体动作由调用方执行。
 */
export class OnboardingStore {
  private readonly appDir: string;
  private readonly now: () => Date;

  constructor(options: { appDir?: string; now?: () => Date } = {}) {
    this.appDir = options.appDir ?? resolveAppStateDir();
    this.now = options.now ?? (() => new Date());
  }

  async read(): Promise<OnboardingView> {
    const path = statePath(this.appDir);
    if (!(await exists(path))) {
      return view(defaultState(this.now()));
    }
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
    } catch (error) {
      throw new MdeskError('MD_CFG_INVALID', 'onboarding.json 非法', {
        cause: error,
        details: { file: ONBOARDING_FILE },
      });
    }
    const record = raw as Partial<OnboardingState> | null;
    if (record === null || record.schema_version !== 1) {
      throw new MdeskError('MD_CFG_INVALID', 'onboarding.json 结构非法', {
        details: { file: ONBOARDING_FILE },
      });
    }
    return view({ ...defaultState(this.now()), ...record });
  }

  /** 更新向导进度；skipped 时记录完成时间但不伪造同意。 */
  async update(input: OnboardingInput): Promise<OnboardingView> {
    const current = (await this.read()).state;
    const stamp = this.now().toISOString();
    const merged: OnboardingState = {
      ...current,
      ...(input.root === undefined ? {} : { root: input.root }),
      ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
      ...(input.providersConfigured === undefined
        ? {}
        : { providersConfigured: input.providersConfigured }),
      ...(input.asrMode === undefined ? {} : { asrMode: input.asrMode }),
      ...(input.cloudConsent === undefined ? {} : { cloudConsent: input.cloudConsent }),
      ...(input.complianceAccepted === undefined
        ? {}
        : { complianceAccepted: input.complianceAccepted }),
      ...(input.skipped === undefined ? {} : { skipped: input.skipped }),
      updated_at: stamp,
    };
    if (input.asrMode !== undefined && input.asrMode !== 'cloud') {
      // 非云模式不需要云上传同意。
      merged.cloudConsent = false;
    }
    const steps = buildSteps(merged);
    const satisfied = steps.every((step) => !step.required || step.done);
    merged.completed_at =
      merged.skipped || (satisfied && merged.complianceAccepted) ? stamp : null;
    await mkdir(this.appDir, { recursive: true });
    await atomicWriteJson(statePath(this.appDir), merged);
    return view(merged);
  }

  /** 版本/许可信息（关于页/安装包披露）。 */
  async about(version: string): Promise<{
    name: string;
    version: string;
    licenses: Array<{ component: string; license: string; note: string }>;
    licenseLabel: string;
  }> {
    const license = new NullLicenseProvider();
    const status = await license.getStatus();
    return {
      name: 'MediaDesk',
      version,
      licenses: [
        { component: 'FFmpeg (ffmpeg-static@5.3.0)', license: 'GPL-3.0-or-later', note: '内部使用；商用分发前需法务确认' },
        { component: 'Electron', license: 'MIT', note: '桌面运行时' },
        { component: '剪映草稿导出', license: '可选', note: '仅白名单版本；不承诺未知版本' },
      ],
      // 占位：本版本不做订阅/支付/联网校验；能力位默认关闭。
      licenseLabel: `License：${licenseStatusLabel(status)}`,
    };
  }
}

/** 写入测试/诊断用版本信息（脱敏，不含密钥）。 */
export async function writeAbout(appDir: string, version: string): Promise<void> {
  await writeFile(join(appDir, 'about.json'), JSON.stringify({ version }, null, 2), 'utf8');
}
