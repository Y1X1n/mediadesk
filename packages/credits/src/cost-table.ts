import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { creditsError, CREDITS_CONFIG } from './errors.js';
import type { CreditCostTable } from './types.js';

export const DEFAULT_CREDIT_COSTS: CreditCostTable = {
  schema_version: 1,
  unit_label: '用量单位',
  trial_units: 100,
  tasks: {
    deconstruct: 2,
    rewrite: 2,
    wechat: 2,
    publish: 1,
    asr: 1,
    render: 5,
  },
};

const creditCostTableSchema = z
  .object({
    schema_version: z.literal(1),
    unit_label: z.string().min(1).max(50),
    trial_units: z.number().int().min(0).max(1_000_000),
    tasks: z.record(
      z.string().min(1).max(100),
      z.number().int().min(0).max(1_000_000),
    ),
  })
  .strict();

export function parseCreditCostTable(value: unknown): CreditCostTable {
  const result = creditCostTableSchema.safeParse(value);
  if (!result.success) {
    throw creditsError(CREDITS_CONFIG, '积分成本表非法', {
      remediation: '按 config/credits_costs.example.json 修正成本表',
      details: { issues: result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        code: issue.code,
        message: issue.message,
      })) },
    });
  }
  return result.data;
}

export async function loadCreditCostTable(path?: string): Promise<CreditCostTable> {
  if (path === undefined) {
    return DEFAULT_CREDIT_COSTS;
  }
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw creditsError(CREDITS_CONFIG, '积分成本表不存在或不可读', {
      cause: error,
      remediation: '提供 config/credits_costs.json 或使用默认成本表',
    });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    throw creditsError(CREDITS_CONFIG, '积分成本表不是合法 JSON', {
      cause: error,
      remediation: '修正 config/credits_costs.json 后重试',
    });
  }
  return parseCreditCostTable(raw);
}

export function creditCostFor(table: CreditCostTable, taskType: string): number {
  const units = table.tasks[taskType];
  if (units === undefined) {
    throw creditsError(CREDITS_CONFIG, `未配置任务成本: ${taskType}`, {
      remediation: '在积分成本表 tasks 中登记任务类型',
      details: { task_type: taskType },
    });
  }
  return units;
}
