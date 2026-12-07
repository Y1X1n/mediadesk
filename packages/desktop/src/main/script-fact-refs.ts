import { readFile } from 'node:fs/promises';
import { parseSheet, resolveAccountPath } from '@mediadesk/core';
import { listDecisions } from '@mediadesk/director';

/**
 * 读取制片单关联提案的主编确认事实（confirmed_facts）。
 * 旧单/未立项/提案不可读时返回空数组（不伪造事实）。
 */
export async function resolveConfirmedFactRefs(
  root: string,
  accountId: string,
  sheetId: string,
): Promise<string[]> {
  try {
    const sheet = parseSheet(
      JSON.parse(
        await readFile(
          resolveAccountPath(root, accountId, `sheets/${sheetId}/sheet.json`, 'sheet'),
          'utf8',
        ),
      ) as unknown,
    );
    if (sheet.account_id !== accountId) {
      return [];
    }
    const proposalId = sheet.step1_brief.proposal_id;
    if (proposalId === undefined) {
      return [];
    }
    const decisions = await listDecisions(root, accountId, proposalId);
    const approval = decisions.find((decision) => decision.outcome === 'approve');
    return approval?.confirmed_facts ?? [];
  } catch {
    return [];
  }
}
