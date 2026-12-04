import { RateLimitError } from "@/server/auth/types";

interface SlidingBucket {
  timestamps: number[];
  expiresAt: number;
}

const MAX_ENTRIES_PER_BUCKET = 2000;
const MAX_BUCKETS = 64;

const globalForRateLimit = globalThis as unknown as {
  orbitRateLimitBuckets: Map<string, Map<string, SlidingBucket>> | undefined;
};

function getBucketMap(bucket: string): Map<string, SlidingBucket> {
  if (!globalForRateLimit.orbitRateLimitBuckets) {
    globalForRateLimit.orbitRateLimitBuckets = new Map();
  }
  const all = globalForRateLimit.orbitRateLimitBuckets;
  let map = all.get(bucket);
  if (!map) {
    if (all.size >= MAX_BUCKETS) {
      const oldestBucket = all.keys().next().value;
      if (oldestBucket !== undefined) all.delete(oldestBucket);
    }
    map = new Map();
    all.set(bucket, map);
  }
  return map;
}

/**
 * Extracts client IP safely:
 * - Only trusts proxy headers when ORBIT_TRUST_PROXY="true".
 * - Honors explicit ORBIT_PROXY_IP_HEADER ("x-real-ip" | "x-forwarded-for", default "x-real-ip"
 *   matching Caddy/Nginx configs that overwrite X-Real-IP with true remote peer socket address).
 * - For X-Forwarded-For, takes the rightmost trusted-proxy-appended entry, never the spoofable leftmost one.
 */
export function getClientIp(request: Request): string {
  const trustProxy = process.env.ORBIT_TRUST_PROXY === "true";
  if (trustProxy) {
    const mode = (process.env.ORBIT_PROXY_IP_HEADER || "x-real-ip").trim().toLowerCase();
    if (mode !== "x-forwarded-for") {
      const realIp = request.headers.get("x-real-ip")?.trim();
      if (realIp) return realIp;
    }
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const parts = xff
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
  }
  return "direct";
}

function pruneBucket(store: Map<string, SlidingBucket>, now: number): void {
  if (store.size < MAX_ENTRIES_PER_BUCKET) return;
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) {
      store.delete(k);
    }
  }
  // Evict oldest inactive/LRU entries first (active lockouts refresh LRU on hit)
  while (store.size >= MAX_ENTRIES_PER_BUCKET) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
}

/**
 * Exact bounded per-bucket sliding-window in-memory rate limiter keyed by arbitrary identifier.
 * Each bucket maintains its own LRU map so flooding one endpoint cannot evict lockouts in another.
 */
export function enforceKeyRateLimit(
  bucket: string,
  identifier: string,
  maxRequests: number,
  windowMs: number
): void {
  const store = getBucketMap(bucket);
  const now = Date.now();
  const windowStart = now - windowMs;

  pruneBucket(store, now);

  const existing = store.get(identifier);
  const timestamps = existing ? existing.timestamps.filter((ts) => ts > windowStart) : [];

  if (timestamps.length >= maxRequests) {
    const oldestInWindow = timestamps[0];
    const retrySec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
    // Refresh LRU position so active lockouts are NEVER evicted by probe floods
    store.delete(identifier);
    store.set(identifier, { timestamps, expiresAt: oldestInWindow + windowMs });
    throw new RateLimitError(`请求过于频繁，请 ${retrySec} 秒后再试。`, retrySec);
  }

  timestamps.push(now);
  if (existing) store.delete(identifier);
  store.set(identifier, { timestamps, expiresAt: now + windowMs });
}

export function enforceRateLimit(
  request: Request,
  bucket: string,
  maxRequests: number,
  windowMs: number
): void {
  enforceKeyRateLimit(bucket, getClientIp(request), maxRequests, windowMs);
}

export function clearRateLimitStoreForTests(): void {
  globalForRateLimit.orbitRateLimitBuckets?.clear();
}
