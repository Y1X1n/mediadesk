import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  parseProviders,
  parseModelRoute,
  readBudgetLedger,
  resolveAppStateDir,
  toMdeskError,
  MdeskError,
  type Providers,
} from '@mediadesk/core';
import type { AgentInfoDto, TaskDto, TaskType } from '../shared/ipc.js';

const TOOL_BY_TASK: Record<TaskType, string> = {
  sheet_new: 'mdesk_sheet_new',
  script_generate: 'mdesk_script_generate',
  sheet_select: 'mdesk_script_select',
  prep_generate: 'mdesk_prep_generate',
  deconstruct: 'mdesk_deconstruct_submit',
};

export async function readAgentInfo(
  root: string,
  tasks: TaskDto[],
  options: { appDir?: string } = {},
): Promise<AgentInfoDto> {
  let providers: Providers;
  try {
    providers = parseProviders(
      JSON.parse(
        await readFile(join(root, 'config', 'providers.json'), 'utf8'),
      ) as unknown,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        status: 'unconfigured',
        model: null,
        channel: null,
        session: 'idle',
        tools: [],
        budget: { limitCny: null, spentCny: null, source: 'none' },
        error: null,
      };
    }
    const normalized = toMdeskError(error);
    return {
      status: 'error',
      model: null,
      channel: null,
      session: 'idle',
      tools: [],
      budget: { limitCny: null, spentCny: null, source: 'none' },
      error: {
        code: normalized.code,
        message: normalized.message,
        ...(normalized.remediation === undefined
          ? {}
          : { remediation: normalized.remediation }),
      },
    };
  }

  const route = providers.task_routing.script_variants ?? providers.task_routing.deconstruct_and_writer;
  let model: string | null = null;
  let channel: string | null = null;
  if (route !== undefined) {
    try {
      const parsed = parseModelRoute(route.primary);
      model = parsed.modelId;
      channel = parsed.channel;
    } catch {
      model = null;
      channel = null;
    }
  }
  const toolMap = new Map<string, AgentInfoDto['tools'][number]>();
  for (const task of tasks) {
    const name = TOOL_BY_TASK[task.type];
    const current = toolMap.get(name) ?? { name, calls: 0, lastStatus: null };
    current.calls += 1;
    current.lastStatus = task.status;
    toolMap.set(name, current);
  }
  let spentCny: number | null;
  try {
    const ledger = await readBudgetLedger({
      appDir: options.appDir ?? resolveAppStateDir(),
      limitCny: providers.budget_guard.daily_api_limit_cny,
    });
    spentCny = ledger.spent_cny;
  } catch {
    spentCny = null;
  }
  return {
    status: 'configured',
    model,
    channel,
    session: 'idle',
    tools: [...toolMap.values()].sort((left, right) => left.name.localeCompare(right.name)),
    budget: {
      limitCny: providers.budget_guard.daily_api_limit_cny,
      spentCny,
      source: 'providers',
    },
    error: null,
  };
}

export function invalidAgentInfo(error: MdeskError): AgentInfoDto {
  return {
    status: 'error',
    model: null,
    channel: null,
    session: 'idle',
    tools: [],
    budget: { limitCny: null, spentCny: null, source: 'none' },
    error: {
      code: error.code,
      message: error.message,
      ...(error.remediation === undefined ? {} : { remediation: error.remediation }),
    },
  };
}
