// @owner Ángel
// /api/scenes
//   GET  ?id=<id> -> fetches an unlisted shared scene snapshot by short ID.
//   POST          -> stores a scene snapshot (deduplicated by SHA-256 hash) and
//                    returns an 8-char nanoid for short `?s=<id>` sharing URLs.
//
// Persisted in Neon PostgreSQL (`shared_scenes` table in api/_lib/db.js).
// Missing DATABASE_URL -> controlled HTTP 503 ({ error: 'Base de datos no configurada' }).

import { createHash } from 'node:crypto';
import { nanoid } from 'nanoid';
import { getSql, ensureScenesSchema } from './_lib/db.js';
import { CreateSharedSceneSchema, safeValidate } from './_lib/validators.js';
import { createRateLimiter } from './_lib/rateLimit.js';

const ID_RE = /^[A-Za-z0-9_-]{6,16}$/;
const checkShareLimit = createRateLimiter({ max: 20, windowMs: 60_000 });

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function handleDbError(res, err) {
  if (err && err.code === 'DB_NOT_CONFIGURED') {
    return json(res, 503, { error: 'Base de datos no configurada' });
  }
  console.error('[scenes] error de base de datos:', err?.message || err);
  return json(res, 500, { error: 'Error interno del servidor' });
}

/** Stable JSON serialization so identical scenes produce the same SHA-256 hash. */
function canonicalJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

export default async function handler(req, res) {
  if (req.method === 'GET') return handleGet(req, res);
  if (req.method === 'POST') return handlePost(req, res);
  res.setHeader('Allow', 'GET, POST');
  return json(res, 405, { error: 'Method Not Allowed' });
}

async function handleGet(req, res) {
  const q = req.query || parseQuery(req.url);
  const id = q.id;
  if (!id || typeof id !== 'string' || !ID_RE.test(id)) {
    return json(res, 400, { error: 'ID inválido' });
  }

  try {
    const sql = await getSql();
    await ensureScenesSchema();
    const rows = await sql`
      SELECT id, scene_data, created_at
      FROM shared_scenes
      WHERE id = ${id}
      LIMIT 1
    `;
    const row = rows && rows[0];
    if (!row) return json(res, 404, { error: 'Escena no encontrada' });

    res.setHeader('Cache-Control', 'public, max-age=3600');
    return json(res, 200, {
      id: row.id,
      sceneData: row.scene_data,
      createdAt: row.created_at
    });
  } catch (err) {
    return handleDbError(res, err);
  }
}

async function handlePost(req, res) {
  const rl = checkShareLimit(req);
  if (!rl.allowed) {
    res.setHeader('Retry-After', Math.ceil((rl.resetAt - Date.now()) / 1000));
    return json(res, 429, { error: 'Demasiadas solicitudes. Intenta en un minuto.', resetAt: rl.resetAt });
  }

  const body = await readJson(req);
  const check = safeValidate(CreateSharedSceneSchema, body);
  if (!check.success) {
    return json(res, 400, { error: 'Datos inválidos', details: check.error });
  }

  const { sceneData } = check.data;
  const canonical = canonicalJson(sceneData);
  const sceneHash = createHash('sha256').update(canonical).digest('hex');

  try {
    const sql = await getSql();
    await ensureScenesSchema();

    const existing = await sql`
      SELECT id, created_at
      FROM shared_scenes
      WHERE scene_hash = ${sceneHash}
      LIMIT 1
    `;
    if (existing && existing[0]) {
      return json(res, 200, {
        id: existing[0].id,
        createdAt: existing[0].created_at,
        deduplicated: true
      });
    }

    const id = nanoid(8);
    const createdAt = new Date().toISOString();
    await sql`
      INSERT INTO shared_scenes (id, scene_hash, scene_data, created_at)
      VALUES (${id}, ${sceneHash}, ${JSON.stringify(sceneData)}::jsonb, ${createdAt})
      ON CONFLICT (scene_hash) DO NOTHING
    `;

    // Re-read in case a concurrent request inserted the same hash first.
    const confirmed = await sql`
      SELECT id, created_at
      FROM shared_scenes
      WHERE scene_hash = ${sceneHash}
      LIMIT 1
    `;
    if (confirmed && confirmed[0] && confirmed[0].id !== id) {
      return json(res, 200, {
        id: confirmed[0].id,
        createdAt: confirmed[0].created_at,
        deduplicated: true
      });
    }

    return json(res, 201, { id, createdAt });
  } catch (err) {
    return handleDbError(res, err);
  }
}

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

function parseQuery(url = '') {
  const i = url.indexOf('?');
  const out = {};
  if (i < 0) return out;
  for (const pair of url.slice(i + 1).split('&')) {
    if (!pair) continue;
    const [k, v = ''] = pair.split('=');
    out[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return out;
}
