// @owner Ángel
// Simple in-memory per-IP rate limiter.
//
// NOTE: State lives per serverless function instance; under horizontal scaling
// this is not a strict global limit, but is sufficient to curb basic abuse in
// an academic deployment. For strict distributed rate limiting, use Upstash/Redis
// or Vercel KV.

/** @type {Map<string, { count: number, resetAt: number }>} */
const buckets = new Map();

/**
 * Factory creating a fixed-window per-IP rate limiter.
 * @param {object} opts
 * @param {number} [opts.windowMs] Window duration in ms (default 60s).
 * @param {number} [opts.max]      Max requests per window (default 30).
 * @returns {(req: any) => { allowed: boolean, remaining: number, resetAt: number }}
 */
export function createRateLimiter({ windowMs = 60_000, max = 30 } = {}) {
  return function check(req) {
    const now = Date.now();
    const ip = getClientIp(req);
    let bucket = buckets.get(ip);

    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    }

    bucket.count += 1;
    const allowed = bucket.count <= max;

    // Opportunistic sweep to prevent unbounded memory growth.
    if (buckets.size > 5000) {
      for (const [key, b] of buckets) {
        if (now >= b.resetAt) buckets.delete(key);
      }
    }

    return { allowed, remaining: Math.max(0, max - bucket.count), resetAt: bucket.resetAt };
  };
}

/** Extracts client IP from standard Vercel forwarding headers. */
function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req?.headers?.['x-real-ip'] || req?.socket?.remoteAddress || 'unknown';
}

/**
 * Direct per-IP rate limit check (no factory wrapper). Shares the bucket map.
 * @param {object} req
 * @param {object} [opts]
 * @param {number} [opts.limit]    Max requests per window (default 10).
 * @param {number} [opts.windowMs] Window duration in ms (default 60s).
 * @returns {{ allowed: boolean, remaining: number, resetAt: number }}
 */
export function checkRateLimit(req, { limit = 10, windowMs = 60_000 } = {}) {
  const now = Date.now();
  const ip = getClientIp(req);
  const key = `rl:${ip}`;
  let bucket = buckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  const allowed = bucket.count <= limit;

  if (buckets.size > 5000) {
    for (const [k, b] of buckets) {
      if (now >= b.resetAt) buckets.delete(k);
    }
  }

  return { allowed, remaining: Math.max(0, limit - bucket.count), resetAt: bucket.resetAt };
}

/** Clears all rate limiter buckets (for tests). */
export function resetRateLimitForTest() {
  buckets.clear();
}
