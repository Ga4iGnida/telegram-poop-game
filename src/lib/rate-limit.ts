interface Bucket {
  hits: number[];
  windowMs: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;
let lastSweep = 0;

/** Test hook: isolates rate-limit state between test environments. */
export function resetRateLimits(): void {
  buckets.clear();
  lastSweep = 0;
}

/**
 * Best-effort per-isolate rate limiter. Cloudflare isolates are independent, so this is a
 * spam brake rather than a hard quota. D1/KV-based counters would cost writes on every call.
 */
export function allowRate(key: string, maxCalls: number, windowMs: number): boolean {
  const now = Date.now();
  if (now - lastSweep > 60_000 || buckets.size > MAX_BUCKETS) {
    lastSweep = now;
    for (const [k, b] of buckets) {
      b.hits = b.hits.filter((t) => now - t < b.windowMs);
      if (b.hits.length === 0) buckets.delete(k);
    }
    if (buckets.size > MAX_BUCKETS) buckets.clear();
  }
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [], windowMs };
    buckets.set(key, bucket);
  } else if (windowMs > bucket.windowMs) {
    bucket.windowMs = windowMs;
  }
  bucket.hits = bucket.hits.filter((t) => now - t < bucket.windowMs);
  const recentCount = windowMs >= bucket.windowMs
    ? bucket.hits.length
    : bucket.hits.filter((t) => now - t < windowMs).length;
  if (recentCount >= maxCalls) return false;
  bucket.hits.push(now);
  return true;
}
