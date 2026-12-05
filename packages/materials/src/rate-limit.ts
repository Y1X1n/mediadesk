import type { MaterialRateLimit } from './types.js';

export type RateLimitReason = 'per_minute' | 'daily';

export interface RateDecision {
  allowed: boolean;
  reason?: RateLimitReason;
  retryAfterMs?: number;
}

function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function nextLocalMidnightMs(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  return Math.max(0, next.getTime() - now.getTime());
}

/** 令牌桶（分钟）+ 每日额度；被拒绝的请求不消耗额度。 */
export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private day: string;
  private dailyCount = 0;

  constructor(
    private readonly limit: MaterialRateLimit,
    now: Date,
  ) {
    this.tokens = limit.perMinute;
    this.lastRefillMs = now.getTime();
    this.day = localDate(now);
  }

  consume(now: Date): RateDecision {
    const currentDay = localDate(now);
    if (currentDay !== this.day) {
      this.day = currentDay;
      this.dailyCount = 0;
    }
    const elapsedMs = Math.max(0, now.getTime() - this.lastRefillMs);
    this.tokens = Math.min(
      this.limit.perMinute,
      this.tokens + (elapsedMs / 60_000) * this.limit.perMinute,
    );
    this.lastRefillMs = now.getTime();

    if (this.dailyCount >= this.limit.daily) {
      return {
        allowed: false,
        reason: 'daily',
        retryAfterMs: nextLocalMidnightMs(now),
      };
    }
    if (this.tokens < 1) {
      return {
        allowed: false,
        reason: 'per_minute',
        retryAfterMs: Math.ceil(((1 - this.tokens) / this.limit.perMinute) * 60_000),
      };
    }
    this.tokens -= 1;
    this.dailyCount += 1;
    return { allowed: true };
  }
}

export class MaterialsRateLimiter {
  private readonly buckets = new Map<string, { limit: MaterialRateLimit; bucket: TokenBucket }>();

  consume(sourceId: string, limit: MaterialRateLimit, now: Date): RateDecision {
    const existing = this.buckets.get(sourceId);
    if (
      existing === undefined ||
      existing.limit.perMinute !== limit.perMinute ||
      existing.limit.daily !== limit.daily
    ) {
      this.buckets.set(sourceId, { limit, bucket: new TokenBucket(limit, now) });
    }
    const bucket = this.buckets.get(sourceId)?.bucket;
    if (bucket === undefined) {
      return { allowed: false, reason: 'per_minute', retryAfterMs: 60_000 };
    }
    return bucket.consume(now);
  }
}

/** 简单并发闸门，默认用于素材采集的低并发执行。 */
export class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent <= 0) {
      throw new Error('maxConcurrent 必须为正整数');
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    next?.();
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await work();
    } finally {
      this.release();
    }
  }
}