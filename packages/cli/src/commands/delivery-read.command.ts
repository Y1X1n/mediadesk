import { MdeskError } from '@mediadesk/core';
import { buildSheetDelivery } from '@mediadesk/director';
import type { Command } from 'commander';
import { defineCommand } from '../define.js';

interface DeliveryFlags {
  account: string | undefined;
  sheet: string | undefined;
}

const flags: DeliveryFlags = { account: undefined, sheet: undefined };

/**
 * F07 交付读取：定稿/提词稿/拍摄清单/待补镜头 + 事实定位 + 立项依据。
 * JSON envelope + human 摘要；失效/缺失/估算定位都会显式列出，不伪造来源与时间。
 */
export const command = defineCommand({
  path: ['delivery', 'read'],
  summary: '制片单交付：定稿/提词稿/拍摄清单/待补镜头 + 事实定位（F07）',
  configure(cmd: Command) {
    cmd.exitOverride();
    cmd.requiredOption('--account <id>', '账号 ID');
    cmd.requiredOption('--sheet <id>', '制片单 ID');
    cmd.hook('preAction', (_thisCommand, actionCommand) => {
      const opts = actionCommand.opts() as { account?: string; sheet?: string };
      flags.account = opts.account;
      flags.sheet = opts.sheet;
    });
  },
  async run(_argv, ctx) {
    if (flags.account === undefined || flags.sheet === undefined) {
      throw new MdeskError('MD_USAGE', '需要 --account 与 --sheet', {
        remediation: 'mdesk delivery read --account <id> --sheet <id>',
      });
    }
    const view = await buildSheetDelivery(ctx.root, {
      accountId: flags.account,
      sheetId: flags.sheet,
    });
    const statusLabel = (fact: (typeof view.facts)[number]): string =>
      fact.available
        ? fact.estimated
          ? `已定位（估算 ${String(fact.start_ms)}–${String(fact.end_ms)}ms，非精确）`
          : `已定位 ${String(fact.start_ms)}–${String(fact.end_ms)}ms`
        : `不可用：${fact.unavailable_reason ?? fact.reason ?? 'unknown'}`;
    return {
      data: view,
      human: [
        `制片单 ${view.sheet_id} · ${view.status}`,
        `定稿：${view.files.final_script.exists ? view.files.final_script.path : '缺失'}；提词稿：${
          view.files.teleprompter.exists ? view.files.teleprompter.path : '缺失/未登记'
        }；拍摄清单：${view.files.shot_list.exists ? view.files.shot_list.path : '缺失/未登记'}`,
        `待补镜头：${view.pending_shots.length === 0 ? '无' : String(view.pending_shots.length)} 条`,
        ...view.pending_shots.map(
          (shot) => `- [${shot.kind}] ${shot.note}${shot.decision_id === null ? '' : `（裁决 ${shot.decision_id}）`}`,
        ),
        `事实定位：${view.facts.length === 0 ? '无证据链接' : String(view.facts.length)} 条`,
        ...view.facts.map(
          (fact) =>
            `- ${fact.evidence_id} ${fact.source_kind ?? '?'}:${fact.source_id ?? '?'} ${statusLabel(fact)}${
              fact.quote === null ? '' : ` — ${fact.quote}`
            }${fact.rebind_path === null ? '' : `（重新绑定 ${fact.rebind_path}）`}`,
        ),
        ...view.notes.map((note) => `提示：${note}`),
      ].join('\n'),
    };
  },
});
