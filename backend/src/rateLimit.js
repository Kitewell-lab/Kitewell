/**
 * Fixed-window per-IP rate limiting.
 *
 * By default each limiter keeps its own in-memory bucket map (existing
 * single-process behaviour). When a `state` shared-state implementation is
 * passed, counters live in that store so several instances share one quota.
 * A shared-store error fails open to the same local limiter, so reads keep
 * working under local limits while health reports degraded.
 */
import { sharedKey, SHARED_STATE_PREFIX } from "./sharedState.js";

/**
 * Bucket maps are pruned opportunistically once they grow past this many
 * entries — a cheap sweep rather than a timer, so idle IPs cannot grow the map
 * without bound.
 */
export const PRUNE_THRESHOLD = 5_000;

export const DEFAULT_WINDOW_MS = 60_000;
export const DEFAULT_MAX = 60;

function isThenable(value) {
  return value !== null && typeof value === "object" && typeof value.then === "function";
}

function setRateHeaders(res, max, count, ttlMs) {
  const ttlSeconds = Math.max(0, Math.ceil(ttlMs / 1000));
  const remaining = Math.max(0, max - count);
  res.setHeader("RateLimit-Limit", String(max));
  res.setHeader("RateLimit-Remaining", String(remaining));
  res.setHeader("RateLimit-Reset", String(ttlSeconds));
  return { ttlSeconds, remaining };
}

/**
 * Create a fixed-window per-IP rate limiter.
 *
 * @param {object} [options]
 * @param {number} [options.windowMs] Window length in milliseconds.
 * @param {number} [options.max] Requests allowed per IP per window.
 * @param {() => number} [options.now] Clock returning epoch milliseconds;
 *   used by the local buckets. Shared timers use relative TTLs.
 * @param {object} [options.state] Shared-state implementation. When omitted,
 *   buckets stay local to this limiter (the original behaviour).
 * @param {string} [options.prefix] Shared key namespace.
 * @param {(feature: string, error: Error) => void} [options.onStoreError]
 * @param {() => void} [options.onStoreOk]
 * @returns {import("express").RequestHandler & { buckets: Map<string, { count: number, resetAt: number }> }}
 */
export function createRateLimiter({
  windowMs = DEFAULT_WINDOW_MS,
  max = DEFAULT_MAX,
  now = Date.now,
  state,
  prefix = SHARED_STATE_PREFIX,
  onStoreError,
  onStoreOk,
} = {}) {
  const buckets = new Map(); // ip -> { count, resetAt }

  function consumeLocal(key) {
    const current = now();
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    // Opportunistic cleanup so stale IPs don't grow the map unbounded.
    if (buckets.size > PRUNE_THRESHOLD) {
      for (const [k, b] of buckets) {
        if (b.resetAt <= current) buckets.delete(k);
      }
    }

    return { count: bucket.count, ttlMs: bucket.resetAt - current };
  }

  function decide(res, next, result) {
    const { ttlSeconds } = setRateHeaders(res, max, result.count, result.ttlMs);
    if (result.count > max) {
      res.setHeader("Retry-After", String(ttlSeconds));
      res.status(429).json({
        error: "Too many requests",
        retryAfterMs: Math.max(0, result.ttlMs),
      });
      return;
    }
    next();
  }

  const middleware = (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || "unknown";

    if (!state) {
      decide(res, next, consumeLocal(key));
      return;
    }

    const failOpenLocally = (error) => {
      onStoreError?.("rate-limit", error);
      decide(res, next, consumeLocal(key));
    };

    let pending;
    try {
      pending = state.incr(sharedKey(prefix, "rate", key), windowMs);
    } catch (error) {
      failOpenLocally(error);
      return;
    }

    if (isThenable(pending)) {
      pending.then(
        (result) => {
          onStoreOk?.();
          decide(res, next, result);
        },
        failOpenLocally,
      );
      return;
    }

    onStoreOk?.();
    decide(res, next, pending);
  };

  middleware.buckets = buckets;
  return middleware;
}
