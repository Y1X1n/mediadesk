import type { ResearchSearchItemDto } from '../shared/types';

export type SearchOrder = 'rank' | 'title' | 'source';
export type ResearchReceipt = { referenceId: string; url: string; title: string; existing?: boolean };
export type ResearchFailure = { url: string; message: string };
export type SaveResponse = { saved: ResearchReceipt[]; failed: ResearchFailure[] };

export function webAddress(value: string): boolean {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function orderResearch(items: ResearchSearchItemDto[], order: SearchOrder): ResearchSearchItemDto[] {
  const unique = new Map<string, ResearchSearchItemDto>();
  items.forEach((item) => {
    const url = item.url.trim();
    if (webAddress(url) && !unique.has(url)) unique.set(url, { ...item, url });
  });
  return [...unique.values()].sort((a, b) => {
    if (order !== 'rank') {
      const compared = a[order].localeCompare(b[order], 'zh-CN', { numeric: true });
      if (compared) return compared;
    }
    return a.rank - b.rank;
  });
}

// The API may sort its response by title, not the user's selection order.
// A missing ID or a contradictory receipt never counts as a confirmed save.
export function reconcileResearch(urls: string[], response: SaveResponse) {
  const saved = new Map<string, ResearchReceipt>();
  const failed = new Map<string, string>();
  for (const url of new Set(urls)) {
    const error = response.failed.find((entry) => entry.url === url);
    const entry = response.saved.find((entry) => entry.url === url && entry.referenceId?.trim());
    if (error || !entry) failed.set(url, error?.message || '未收到入库回执，请先在最近入库中核对。');
    else saved.set(url, entry);
  }
  const existing = [...saved.values()].filter((entry) => entry.existing).length;
  const added = saved.size - existing;
  const unconfirmed = [...failed.keys()].filter((url) => !response.failed.some((item) => item.url === url)).length;
  const rejected = failed.size - unconfirmed;
  const text = [
    added && `已入库 ${added} 篇`,
    existing && `库中已有 ${existing} 篇，未重复写入`,
    rejected && `${rejected} 篇入库失败`,
    unconfirmed && `${unconfirmed} 篇待核对，请先刷新最近入库`,
  ].filter(Boolean).join('，');
  return { saved, failed, text: text + '。' };
}
