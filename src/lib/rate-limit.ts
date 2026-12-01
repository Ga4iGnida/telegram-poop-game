interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();
let lastSweep = 0;

/**
 * Best-effort per-isolate rate limiter. Cloudflare isolates are independent, so this is a
 * spam brake rather than a hard quota. D1/KV-based counters would cost writes on every call.
 */
export function allowRate(key: string, maxCalls: number, windowMs: number): boolean {
  const now = Date.now();
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    for (const [k, b] of buckets) {
      b.hits = b.hits.filter((t) => now - t < windowMs);
      if (b.hits.length === 0) buckets.delete(k);
    }
  }
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }
  bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
  if (bucket.hits.length >= maxCalls) return false;
  bucket.hits.push(now);
  return true;
}
