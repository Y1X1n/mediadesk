import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '../errors.js';
import { resolveAccountPath } from '../fs/path-guard.js';
import { isAccountId } from '../ids.js';
import { expandHomePath, resolveAppStateDir } from '../paths.js';
import { parseHandbook } from '../schema/handbook.js';
import { parseProviders, type Providers } from '../schema/providers.js';

export type DoctorStatus = 'pass' | 'warn' | 'fail' | 'info';
export type DoctorChannelStatus = 'configured' | 'missing' | 'unverified';

export interface DoctorCheck {
  id: string;
  status: DoctorStatus;
  message: string;
  remediation?: string | undefined;
}

export interface DoctorChannel {
  id: string;
  status: DoctorChannelStatus;
}

export interface DoctorSummary {
  pass: number;
  warn: number;
  fail: number;
}

export interface DoctorResult {
  checks: DoctorCheck[];
  channels: DoctorChannel[];
  summary: DoctorSummary;
}

export type ReachabilityFn = (url: string) => Promise<boolean>;

export interface RunDoctorOptions {
  root: string;
  strict: boolean;
  online: boolean;
  requireJianying: boolean;
  reachabilityFn?: ReachabilityFn | undefined;
  /** 测试/宿主注入；默认 process.env。 */
  env?: NodeJS.ProcessEnv;
  /** 测试注入；默认 os.homedir()。 */
  homeDir?: string;
  /** 测试注入；默认 process.platform。 */
  platform?: NodeJS.Platform;
  /** 测试/显式覆盖；默认读取 JIANYING_DRAFT_DIR 或平台默认目录。 */
  jianyingDir?: string;
  /** 测试注入；默认 process.versions.node。 */
  nodeVersion?: string;
  /** 测试注入写探针；默认在根内生成随机文件名。 */
  writableProbePath?: string;
}

export const MIN_NODE_VERSION = '22.19.0';
export const JIANYING_DIR_ENV = 'JIANYING_DRAFT_DIR';
export const PROVIDERS_RELATIVE_PATH = 'config/providers.json';
export const BLACKLIST_RELATIVE_PATH = 'config/deai_blacklist.json';
export const STALE_LOCK_MS = 10 * 60 * 1000;

const OAUTH_ENDPOINTS = {
  openai: 'https://api.openai.com',
  'openai-codex': 'https://chatgpt.com',
} as const;

const JIANYING_RELATIVE_DIRS: Partial<Record<NodeJS.Platform, string[]>> = {
  win32: ['AppData', 'Local', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'],
  darwin: ['Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'],
  linux: ['.local', 'share', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'],
};

export function defaultJianyingDir(
  homeDir: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  const segments = JIANYING_RELATIVE_DIRS[platform];
  if (segments === undefined) {
    return undefined;
  }
  return join(homeDir, ...segments);
}

export function isNodeVersionSupported(version: string): boolean {
  const parse = (value: string): [number, number, number] | undefined => {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(value);
    if (match === null) {
      return undefined;
    }
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const actual = parse(version);
  const minimum = parse(MIN_NODE_VERSION) as [number, number, number];
  if (actual === undefined) {
    return false;
  }
  for (let index = 0; index < 3; index += 1) {
    if (actual[index] !== minimum[index]) {
      return (actual[index] as number) > (minimum[index] as number);
    }
  }
  return true;
}

function makeCheck(
  id: string,
  status: DoctorStatus,
  message: string,
  remediation?: string,
): DoctorCheck {
  return { id, status, message, ...(remediation === undefined ? {} : { remediation }) };
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function errorCode(error: unknown): string {
  return String((error as NodeJS.ErrnoException).code);
}

interface LoadedProviders {
  check: DoctorCheck;
  providers: Providers | undefined;
}

async function loadProviders(root: string): Promise<LoadedProviders> {
  const path = join(root, PROVIDERS_RELATIVE_PATH);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        providers: undefined,
        check: makeCheck(
          'config.providers',
          'warn',
          `${PROVIDERS_RELATIVE_PATH} 不存在`,
          '按 config/providers.example.json 创建并填写',
        ),
      };
    }
    return {
      providers: undefined,
      check: makeCheck(
        'config.providers',
        'fail',
        `${PROVIDERS_RELATIVE_PATH} 无法读取`,
        '检查文件权限',
      ),
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return {
      providers: undefined,
      check: makeCheck(
        'config.providers',
        'fail',
        `${PROVIDERS_RELATIVE_PATH} 不是合法 JSON`,
        '修复 JSON 语法',
      ),
    };
  }
  try {
    const providers = parseProviders(value);
    return {
      providers,
      check: makeCheck('config.providers', 'pass', `${PROVIDERS_RELATIVE_PATH} 合法`),
    };
  } catch (error) {
    const code = (error as MdeskError).code;
    return {
      providers: undefined,
      check: makeCheck(
        'config.providers',
        'fail',
        `${PROVIDERS_RELATIVE_PATH} 非法（${code}）`,
        '按 §4.2 修正配置；字面密钥必须改为 ${ENV_VAR}',
      ),
    };
  }
}

async function loadBlacklist(root: string): Promise<DoctorCheck> {
  const path = join(root, BLACKLIST_RELATIVE_PATH);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return makeCheck(
        'config.blacklist',
        'warn',
        `${BLACKLIST_RELATIVE_PATH} 不存在`,
        '创建去 AI 词库后重试',
      );
    }
    return makeCheck('config.blacklist', 'warn', `${BLACKLIST_RELATIVE_PATH} 无法读取`);
  }
  try {
    JSON.parse(text);
    return makeCheck('config.blacklist', 'pass', `${BLACKLIST_RELATIVE_PATH} 可解析`);
  } catch {
    return makeCheck(
      'config.blacklist',
      'warn',
      `${BLACKLIST_RELATIVE_PATH} 不是合法 JSON`,
      '修复词库 JSON 语法',
    );
  }
}

interface AuthInspection {
  check: DoctorCheck;
  channel: DoctorChannel;
}

async function inspectAuthChannel(
  id: string,
  channel: Providers['auth_channels'][string],
  env: NodeJS.ProcessEnv,
  homeDir: string,
): Promise<AuthInspection> {
  if (channel.type === 'api_key') {
    const envName = channel.api_key_env as string;
    const configured = env[envName] !== undefined && env[envName] !== '';
    const status: DoctorChannelStatus = configured ? 'configured' : 'missing';
    return {
      channel: { id, status },
      check: makeCheck(
        `auth.${id}`,
        configured ? 'pass' : 'warn',
        configured
          ? `api_key 通道已配置（环境变量 ${envName} 存在）`
          : `api_key 通道未配置（环境变量 ${envName} 缺失）`,
        configured ? undefined : '设置该环境变量（仅存在性检查，不校验有效性）',
      ),
    };
  }

  const tokenCache =
    channel.token_cache_path ??
    join(resolveAppStateDir({ homeDir }), 'pi-agent', 'auth.json');
  const absolute = expandHomePath(tokenCache, homeDir);
  let status: DoctorChannelStatus;
  try {
    status = (await stat(absolute)).isFile() ? 'configured' : 'unverified';
  } catch {
    status = 'missing';
  }
  const statusMessage =
    status === 'configured' ? 'configured' : status === 'missing' ? 'missing' : 'unverified';
  return {
    channel: { id, status },
    check: makeCheck(
      `auth.${id}`,
      status === 'configured' ? 'pass' : 'warn',
      `OAuth 通道状态：${statusMessage}（仅检查缓存存在性，不读取内容）`,
      status === 'configured' ? undefined : '在 pi agent 目录完成 OAuth 登录或检查凭证缓存',
    ),
  };
}

function renderJianyingDir(homeDir: string, platform: NodeJS.Platform): string | undefined {
  return defaultJianyingDir(homeDir, platform);
}

async function inspectAccounts(root: string): Promise<DoctorCheck> {
  const workspacePath = join(root, 'workspaces');
  const entries = await readdir(workspacePath, { withFileTypes: true }).catch(() => undefined);
  if (entries === undefined) {
    return makeCheck('workspace.accounts', 'info', '尚未初始化账号（0 个）');
  }
  const accountDirs = entries.filter((entry) => entry.isDirectory());
  let invalid = 0;
  for (const entry of accountDirs) {
    if (!isAccountId(entry.name)) {
      invalid += 1;
      continue;
    }
    try {
      const handbookPath = resolveAccountPath(root, entry.name, 'handbook.json');
      parseHandbook(JSON.parse(await readFile(handbookPath, 'utf8')) as unknown);
    } catch {
      invalid += 1;
    }
  }
  const total = accountDirs.length;
  const valid = total - invalid;
  return makeCheck(
    'workspace.accounts',
    'info',
    `${total} 个账号目录（合法 ${valid}，非法 ${invalid}）`,
  );
}

interface LockFileLike {
  pid: number;
  hostname: string;
  created_at: string;
}

async function isStaleLockFile(path: string): Promise<boolean> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return false;
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    try {
      return Date.now() - (await stat(path)).mtimeMs > STALE_LOCK_MS;
    } catch {
      return false;
    }
  }
  if (typeof value !== 'object' || value === null) {
    return true;
  }
  const info = value as Partial<LockFileLike>;
  if (
    typeof info.pid !== 'number' ||
    typeof info.hostname !== 'string' ||
    typeof info.created_at !== 'string'
  ) {
    return true;
  }
  if (info.hostname === hostname()) {
    try {
      process.kill(info.pid, 0);
      return false;
    } catch {
      return true;
    }
  }
  const created = Date.parse(info.created_at);
  if (Number.isNaN(created)) {
    return true;
  }
  return Date.now() - created > STALE_LOCK_MS;
}

async function countStaleLocks(root: string): Promise<number> {
  const workspacePath = join(root, 'workspaces');
  let accounts;
  try {
    accounts = await readdir(workspacePath, { withFileTypes: true });
  } catch {
    return 0;
  }
  let stale = 0;
  for (const account of accounts) {
    if (!account.isDirectory()) {
      continue;
    }
    const accountLock = join(workspacePath, account.name, '.lock');
    if (existsSync(accountLock) && (await isStaleLockFile(accountLock))) {
      stale += 1;
    }
    let sheets;
    try {
      sheets = await readdir(join(workspacePath, account.name, 'sheets'), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const sheet of sheets) {
      if (!sheet.isDirectory()) {
        continue;
      }
      const sheetLock = join(workspacePath, account.name, 'sheets', sheet.name, '.lock');
      if (existsSync(sheetLock) && (await isStaleLockFile(sheetLock))) {
        stale += 1;
      }
    }
  }
  return stale;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

export async function httpsReachability(url: string): Promise<boolean> {
  if (!isHttpsUrl(url)) {
    return false;
  }
  try {
    await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(3000),
    });
    return true;
  } catch {
    return false;
  }
}

function endpointForChannel(
  channel: Providers['auth_channels'][string],
): string | undefined {
  if (channel.type === 'api_key') {
    if (channel.base_url === undefined || channel.base_url.includes('${')) {
      return undefined;
    }
    return isHttpsUrl(channel.base_url) ? channel.base_url : undefined;
  }
  const provider = channel.provider as keyof typeof OAUTH_ENDPOINTS;
  return OAUTH_ENDPOINTS[provider];
}

async function inspectReachability(
  providers: Providers | undefined,
  reachabilityFn: ReachabilityFn | undefined,
): Promise<DoctorCheck> {
  if (providers === undefined) {
    return makeCheck(
      'channel.reachability',
      'warn',
      '无可用 providers 配置，未执行可达性检查',
      '修复 providers 配置后重试',
    );
  }
  const endpoints = Object.entries(providers.auth_channels)
    .sort(([left], [right]) => left.localeCompare(right, 'en'))
    .map(([id, channel]) => ({ id, url: endpointForChannel(channel) }))
    .filter((entry): entry is { id: string; url: string } => entry.url !== undefined);
  if (endpoints.length === 0) {
    return makeCheck(
      'channel.reachability',
      'warn',
      '没有可检查的 HTTPS 端点',
      '为通道配置 https base_url',
    );
  }
  const reachability = reachabilityFn ?? httpsReachability;
  const unreachable: string[] = [];
  for (const endpoint of endpoints) {
    const reachable = await reachability(endpoint.url).catch(() => false);
    if (!reachable) {
      unreachable.push(endpoint.id);
    }
  }
  if (unreachable.length > 0) {
    return makeCheck(
      'channel.reachability',
      'warn',
      `不可达通道：${unreachable.join(', ')}`,
      '检查网络或端点配置（不发送任何凭证）',
    );
  }
  return makeCheck(
    'channel.reachability',
    'pass',
    `${endpoints.length} 个通道端点可达（无凭证探测）`,
  );
}

export async function runDoctor(options: RunDoctorOptions): Promise<DoctorResult> {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const platform = options.platform ?? process.platform;
  const checks: DoctorCheck[] = [];
  const channels: DoctorChannel[] = [];

  const nodeVersion = options.nodeVersion ?? process.versions.node;
  const nodeOk = isNodeVersionSupported(nodeVersion);
  checks.push(
    makeCheck(
      'node.version',
      nodeOk ? 'pass' : 'fail',
      nodeOk ? `Node ${nodeVersion} 满足 >=${MIN_NODE_VERSION}` : `Node ${nodeVersion} 低于 ${MIN_NODE_VERSION}`,
      nodeOk ? undefined : `升级 Node 到 >=${MIN_NODE_VERSION}`,
    ),
  );

  const rootStat = await stat(options.root).catch(() => undefined);
  const rootExists = rootStat?.isDirectory() === true;
  checks.push(
    makeCheck(
      'root.exists',
      rootExists ? 'pass' : 'fail',
      rootExists ? '工作区根存在且为目录' : '工作区根不存在或不是目录',
      rootExists ? undefined : '创建 --root 指定的工作区目录',
    ),
  );
  let writable = false;
  if (rootExists) {
    const probe =
      options.writableProbePath ?? join(options.root, `.mdesk-doctor-${randomUUID()}`);
    try {
      await writeFile(probe, 'mdesk-doctor-probe', { encoding: 'utf8', flag: 'wx' });
      writable = true;
    } catch {
      writable = false;
    }
    if (writable) {
      try {
        await unlink(probe);
      } catch {
        // 删除失败不改变“可写”结论；不留下业务数据。
      }
    }
  }
  checks.push(
    makeCheck(
      'root.writable',
      writable ? 'pass' : 'fail',
      writable ? '工作区根可创建并删除临时文件' : '工作区根不可写',
      writable ? undefined : '检查根目录权限或改用可写目录',
    ),
  );

  const loaded = await loadProviders(options.root);
  checks.push(loaded.check);
  const providers = loaded.providers;
  checks.push(await loadBlacklist(options.root));

  if (providers !== undefined) {
    const channelIds = Object.keys(providers.auth_channels).sort((left, right) =>
      left.localeCompare(right, 'en'),
    );
    for (const id of channelIds) {
      const channel = providers.auth_channels[id] as Providers['auth_channels'][string];
      const inspection = await inspectAuthChannel(id, channel, env, homeDir);
      checks.push(inspection.check);
      channels.push(inspection.channel);
    }
  }

  const jianyingCandidate = renderJianyingDir(homeDir, platform);
  const jianyingDir = options.jianyingDir ?? env[JIANYING_DIR_ENV] ?? jianyingCandidate;
  const jianyingExists = jianyingDir !== undefined && (await isDirectory(jianyingDir));
  const jianyingStatus: DoctorStatus = jianyingExists
    ? 'pass'
    : options.requireJianying
      ? 'fail'
      : 'warn';
  checks.push(
    makeCheck(
      'jianying.dir',
      jianyingStatus,
      jianyingExists
        ? '剪映草稿目录存在'
        : jianyingDir === undefined
          ? '当前平台不支持自动检测剪映草稿目录'
          : '未找到剪映草稿目录',
      jianyingExists ? undefined : '安装剪映或通过 JIANYING_DRAFT_DIR 指定草稿目录',
    ),
  );

  const templatesExists = await isDirectory(join(options.root, 'templates'));
  checks.push(
    makeCheck(
      'templates.dir',
      templatesExists ? 'pass' : 'warn',
      templatesExists ? 'templates/ 目录存在' : 'templates/ 目录不存在',
      templatesExists ? undefined : '创建 templates/ 并放入剪映母版（S3 前可为空）',
    ),
  );

  checks.push(await inspectAccounts(options.root));

  const staleLocks = await countStaleLocks(options.root);
  checks.push(
    makeCheck(
      'lock.stale',
      'info',
      staleLocks === 0 ? '无陈旧锁' : `${staleLocks} 个陈旧锁待回收`,
    ),
  );

  if (options.online) {
    checks.push(await inspectReachability(providers, options.reachabilityFn));
  }

  const finalized = options.strict
    ? checks.map((check) =>
        check.status === 'warn' ? { ...check, status: 'fail' as const } : check,
      )
    : checks;
  const summary: DoctorSummary = { pass: 0, warn: 0, fail: 0 };
  for (const check of finalized) {
    if (check.status === 'pass') {
      summary.pass += 1;
    } else if (check.status === 'warn') {
      summary.warn += 1;
    } else if (check.status === 'fail') {
      summary.fail += 1;
    }
  }
  return { checks: finalized, channels, summary };
}