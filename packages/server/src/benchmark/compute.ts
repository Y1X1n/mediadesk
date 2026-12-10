import { medianOf, type Creator, type CreatorWork } from '../creators/service.js';
import type { ComparisonMatrix, CreatorMatrixRow } from './types.js';

interface CreatorWithWorks {
  creator: Creator;
  works: CreatorWork[];
}

function bestOf(
  rows: CreatorMatrixRow[],
  pick: (row: CreatorMatrixRow) => number | null,
): string | null {
  let bestId: string | null = null;
  let bestValue = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const value = pick(row);
    if (value !== null && Number.isFinite(value) && value > bestValue) {
      bestValue = value;
      bestId = row.creatorId;
    }
  }
  return bestId;
}

/**
 * 确定性横向对比矩阵：全部由入库样本计算，缺失指标严格为 null（前端显示 —）。
 */
export function buildComparisonMatrix(
  inputs: CreatorWithWorks[],
  now = Date.now(),
): ComparisonMatrix {
  const rows: CreatorMatrixRow[] = inputs.map(({ creator, works }) => {
    const likes = works
      .map((work) => work.likes)
      .filter((value): value is number => value !== null && Number.isFinite(value));
    const medianLikes = medianOf(likes);
    const hitThreshold = medianLikes !== null && medianLikes > 0 ? medianLikes * 2 : null;
    const hits =
      hitThreshold === null
        ? []
        : works.filter((work) => work.likes !== null && work.likes >= hitThreshold);
    const hitRate =
      likes.length > 0 ? Number(((hits.length / likes.length) * 100).toFixed(1)) : null;
    const sumLikes = works.reduce(
      (sum, work) => sum + (work.likes !== null && Number.isFinite(work.likes) ? work.likes : 0),
      0,
    );
    const sumComments = works.reduce(
      (sum, work) =>
        sum + (work.comments !== null && Number.isFinite(work.comments) ? work.comments : 0),
      0,
    );
    const commentLikeRatio =
      sumLikes > 0 ? Number(((sumComments / sumLikes) * 100).toFixed(2)) : null;
    const dated = works.filter((work) => work.publishedAt !== null);
    const monthlyCount =
      dated.length === 0
        ? null
        : dated.filter((work) => {
            const time = Date.parse(work.publishedAt ?? '');
            return Number.isFinite(time) && now - time <= 30 * 86_400_000 && now >= time;
          }).length;
    const top = [...works]
      .filter((work): work is CreatorWork & { likes: number } => work.likes !== null)
      .sort((left, right) => right.likes - left.likes)[0];
    return {
      creatorId: creator.id,
      name: creator.name,
      platform: creator.platform,
      followers: creator.followers,
      sampleSize: works.length,
      monthlyCount,
      medianLikes,
      hitCount: hits.length,
      hitRate,
      commentLikeRatio,
      topHitTitle: top?.title ?? null,
    };
  });
  return {
    rows,
    best: {
      followers: bestOf(rows, (row) => row.followers),
      sampleSize: bestOf(rows, (row) => row.sampleSize),
      monthlyCount: bestOf(rows, (row) => row.monthlyCount),
      medianLikes: bestOf(rows, (row) => row.medianLikes),
      hitRate: bestOf(rows, (row) => row.hitRate),
      commentLikeRatio: bestOf(rows, (row) => row.commentLikeRatio),
    },
  };
}
