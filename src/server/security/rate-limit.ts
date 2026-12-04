import { AppError } from "@/server/auth/types";

interface SlidingBucket {
  timestamps: number[];
  expiresAt: number;
}

const MAX_STORE_ENTRIES = 5000;

const globalForRateLimit = globalThis as unknown as {
  orbitRateLimits: Map<string, SlidingBucket> | undefined;
};

function getStore(): Map<string, SlidingBucket> {
  if (!globalForRateLimit.orbitRateLimits) {
    globalForRateLimit.orbitRateLimits = new Map();
  }
  return globalForRateLimit.orbitRateLimits;
}

/**
 * Extracts client IP safely:
 * - Only trusts proxy headers when ORBIT_TRUST_PROXY="true" (behind Caddy/Nginx that
 *   overwrites X-Real-IP with the true remote peer socket address).
 * - Never blindly trusts the client-spoofable leftmost X-Forwarded-For entry.
 */
export function getClientIp(request: Request): string {
  const trustProxy = process.env.ORBIT_TRUST_PROXY === "true";
  if (trustProxy) {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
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

function pruneStore(store: Map<string, SlidingBucket>, now: number): void {
  if (store.size < MAX_STORE_ENTRIES) return;
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) {
      store.delete(k);
    }
  }
  // Hard cap eviction (oldest insertion order first) to prevent memory DoS
  while (store.size >= MAX_STORE_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) break;
    store.delete(oldestKey);
  }
}

/**
 * Exact bounded sliding-window in-memory rate limiter keyed by arbitrary identifier
 * (e.g., IP address or normalized account email). Suitable for single-instance deployment.
 */
export function enforceKeyRateLimit(
  bucket: string,
  identifier: string,
  maxRequests: number,
  windowMs: number
): void {
  const store = getStore();
  const now = Date.now();
  const windowStart = now - windowMs;

  pruneStore(store, now);

  const key = `${bucket}:${identifier}`;
  const existing = store.get(key);
  const timestamps = existing ? existing.timestamps.filter((ts) => ts > windowStart) : [];

  if (timestamps.length >= maxRequests) {
    const oldestInWindow = timestamps[0];
    const retrySec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
    store.set(key, { timestamps, expiresAt: now + windowMs });
    throw new AppError(
      `请求过于频繁，请 ${retrySec} 秒后再试。`,
      429,
      "RATE_LIMITED"
    );
  }

  timestamps.push(now);
  // Delete and re-set to refresh LRU insertion order
  if (existing) store.delete(key);
  store.set(key, { timestamps, expiresAt: now + windowMs });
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
  getStore().clear();
}
