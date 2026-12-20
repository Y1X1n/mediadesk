import { useEffect, useState } from 'react';
import type { PublishRecordDto } from '../../shared/types';

function recentPublished(records: PublishRecordDto[]):PublishRecordDto | null {
    let best: PublishRecordDto | null = null;
    let bestTime = 0;
    for (const record of records) {
      if (record.status !== 'published' || !record.publishedAt) continue;
      const raw = record.publishedAt;
      const t = Date.parse(raw);
      if (!Number.isNaN(t) && t > bestTime) {
        bestTime = t;
        best = record;
      }
    }
    if (best === null) return null;
    return bestTime <= Date.now() && Date.now() - bestTime < 2 * 3600 * 1000 ? best : null;
}
export function usePublicationFollowUp(records: PublishRecordDto[]) {
  const coldStartRecord = recentPublished(records);
  const [coldChecks, setColdChecks] = useState<Record<string, boolean>>(() => {
    if (coldStartRecord === null) return {};
    try {
      const raw = window.localStorage.getItem(`mediadesk.coldstart.${coldStartRecord.id}`);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    if (coldStartRecord === null) return;
    try {
      const raw = window.localStorage.getItem(`mediadesk.coldstart.${coldStartRecord.id}`);
      setColdChecks(raw ? (JSON.parse(raw) as Record<string, boolean>) : {});
    } catch {
      setColdChecks({});
    }
    // 只在目标记录变化时重新读取本地提醒状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coldStartRecord?.id]);

  const toggleColdCheck = (key: string, checked: boolean): void => {
    if (coldStartRecord === null) return;
    const next = { ...coldChecks, [key]: checked };
    setColdChecks(next);
    try {
      window.localStorage.setItem(`mediadesk.coldstart.${coldStartRecord.id}`, JSON.stringify(next));
    } catch {
      // localStorage 仅作本机提醒状态，失败不打扰
    }
  };

  return {coldStartRecord,coldChecks,toggleColdCheck};
}
