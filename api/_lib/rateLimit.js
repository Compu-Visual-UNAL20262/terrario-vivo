// @owner Ángel
// Rate limit simple en memoria por IP.
//
// AVISO: el estado vive por instancia de función serverless; en producción
// con múltiples instancias no es un límite global estricto. Suficiente para
// frenar abuso básico en un proyecto académico. Para algo serio: usar
// Upstash/Redis o Vercel KV.

/** @type {Map<string, { count: number, resetAt: number }>} */
const buckets = new Map();

/**
 * @param {object} opts
 * @param {number} [opts.windowMs] Ventana en ms (default 60s).
 * @param {number} [opts.max]      Máx. peticiones por ventana (default 30).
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

    // Limpieza oportunista para no crecer sin límite.
    if (buckets.size > 5000) {
      for (const [key, b] of buckets) {
        if (now >= b.resetAt) buckets.delete(key);
      }
    }

    return { allowed, remaining: Math.max(0, max - bucket.count), resetAt: bucket.resetAt };
  };
}

/** Extrae la IP del cliente de los headers estándar de Vercel. */
function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req?.headers?.['x-real-ip'] || req?.socket?.remoteAddress || 'unknown';
}

/**
 * Limitador directo por IP (sin fábrica). Comparte el mismo mapa de buckets.
 * @param {object} req
 * @param {object} [opts]
 * @param {number} [opts.limit]    Máx. peticiones por ventana (default 10).
 * @param {number} [opts.windowMs] Ventana en ms (default 60s).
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

/** Limpia el estado del limitador (tests). */
export function resetRateLimitForTest() {
  buckets.clear();
}

