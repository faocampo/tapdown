export type RateLimitDecision = { allowed: boolean; remaining: number; retryAfterSeconds: number };

type Bucket = { startedAt: number; count: number };

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly limit: number, private readonly windowMs: number, private readonly maxKeys = 10_000) {}

  consume(key: string, now = Date.now()): RateLimitDecision {
    const current = this.buckets.get(key);
    const bucket = !current || now - current.startedAt >= this.windowMs ? { startedAt: now, count: 0 } : current;
    bucket.count += 1;
    this.buckets.set(key, bucket);
    if (this.buckets.size > this.maxKeys) {
      for (const [candidate, value] of this.buckets) if (now - value.startedAt >= this.windowMs) this.buckets.delete(candidate);
    }
    const remaining = Math.max(0, this.limit - bucket.count);
    return { allowed: bucket.count <= this.limit, remaining, retryAfterSeconds: Math.max(1, Math.ceil((bucket.startedAt + this.windowMs - now) / 1000)) };
  }
}
