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
