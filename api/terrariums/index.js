// @owner Ángel
// /api/terrariums
//   GET  -> lista la galería (opcional ?biome=FOREST)
//   POST -> guarda un terrario nuevo
//
// Estado: STUB 501. La lógica de persistencia queda documentada y lista para
// conectarse a Neon (ver api/_lib/db.js). Mientras no haya DATABASE_URL, o
// mientras el equipo no implemente las queries, responde 501 Not Implemented
// con el contrato esperado para que el frontend degrade con elegancia.

import { isDbConfigured } from '../_lib/db.js';
import { CreateTerrariumSchema, safeValidate } from '../_lib/validators.js';
import { createRateLimiter } from '../_lib/rateLimit.js';

const limiter = createRateLimiter({ windowMs: 60_000, max: 20 });

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  const limit = limiter(req);
  if (!limit.allowed) {
    return json(res, 429, { ok: false, error: 'Too Many Requests', resetAt: limit.resetAt });
  }

  if (req.method === 'GET') {
    // CONTRATO GET (cuando se implemente):
    //   200 -> { ok: true, items: [{ id, title, author, biomeId, thumbnail, createdAt }] }
    return json(res, 501, {
      ok: false,
      notImplemented: true,
      contract: 'GET /api/terrariums[?biome=FOREST] -> { ok, items[] }',
      dbConfigured: isDbConfigured(),
      hint: 'Implementar SELECT en api/_lib/db.js (tabla terrariums).'
    });
  }

  if (req.method === 'POST') {
    // Validamos el body aunque todavía no persistamos, para probar el contrato.
    const body = await readJson(req);
    const check = safeValidate(CreateTerrariumSchema, body);
    if (!check.success) {
      return json(res, 400, { ok: false, error: 'ValidationError', details: check.error });
    }
    // CONTRATO POST (cuando se implemente):
    //   201 -> { ok: true, id }
    return json(res, 501, {
      ok: false,
      notImplemented: true,
      contract: 'POST /api/terrariums { title, author, biomeId, sceneData, thumbnail? } -> { ok, id }',
      dbConfigured: isDbConfigured(),
      validated: true,
      hint: 'Implementar INSERT con nanoid() en api/_lib/db.js.'
    });
  }

  res.setHeader('Allow', 'GET, POST');
  return json(res, 405, { ok: false, error: 'Method Not Allowed' });
}

/** Lee y parsea el body JSON de la request. */
async function readJson(req) {
  if (req.body !== undefined) {
    return typeof req.body === 'string' ? safeParse(req.body) : req.body;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return safeParse(Buffer.concat(chunks).toString('utf8'));
}

function safeParse(text) {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}
