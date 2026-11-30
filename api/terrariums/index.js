// @owner Ángel
// /api/terrariums
//   GET  -> lists gallery terrariums (query: ?biome=ALL|FOREST|CORAL_REEF|ARID_CAVE,
//           ?limit=1..50, optional ?offset=0..10000). Response: { items, nextOffset }
//           where nextOffset is the offset of the next page or null on the last page.
//           Adds a `Server-Timing: db;dur=<ms>` header with query latency.
//   POST -> publishes a new terrarium (rate-limited + Zod validation)
//
// Persisted in Neon PostgreSQL (api/_lib/db.js). When DATABASE_URL is absent,
// responds with controlled HTTP 503 ({ error: 'Base de datos no configurada' }).

import { nanoid } from 'nanoid';
import { getSql, ensureSchema } from '../_lib/db.js';
import { CreateTerrariumSchema, safeValidate } from '../_lib/validators.js';
import { checkRateLimit } from '../_lib/rateLimit.js';

const BIOMES = new Set(['FOREST', 'CORAL_REEF', 'ARID_CAVE']);
const MAX_OFFSET = 10_000;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

/** Translates a DB exception into a controlled HTTP JSON response. */
function handleDbError(res, err) {
  if (err && err.code === 'DB_NOT_CONFIGURED') {
    return json(res, 503, { error: 'Base de datos no configurada' });
  }
  console.error('[terrariums] error de base de datos:', err?.message || err);
  return json(res, 500, { error: 'Error interno del servidor' });
}

export default async function handler(req, res) {
  if (req.method === 'GET') return handleGet(req, res);
  if (req.method === 'POST') return handlePost(req, res);
  res.setHeader('Allow', 'GET, POST');
  return json(res, 405, { error: 'Method Not Allowed' });
}

async function handleGet(req, res) {
  // Normalize query parameters.
  const q = req.query || parseQuery(req.url);
  const biomeRaw = (q.biome || 'ALL').toString().toUpperCase();
  const biome = biomeRaw === 'ALL' || BIOMES.has(biomeRaw) ? biomeRaw : 'ALL';
  let limit = parseInt(q.limit, 10);
  if (!Number.isFinite(limit)) limit = 24;
  limit = Math.max(1, Math.min(50, limit));
  let offset = parseInt(q.offset, 10);
  if (!Number.isFinite(offset)) offset = 0;
  offset = Math.max(0, Math.min(MAX_OFFSET, offset));

  try {
    const sql = await getSql();
    await ensureSchema();
    const t0 = Date.now();

    // Lightweight column projection (excludes scene_data) for fast list responses.
    let rows;
    if (biome === 'ALL') {
      rows = await sql`
        SELECT id, title, author, biome_id, thumbnail, created_at
        FROM terrariums
        ORDER BY created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    } else {
      rows = await sql`
        SELECT id, title, author, biome_id, thumbnail, created_at
        FROM terrariums
        WHERE biome_id = ${biome}
        ORDER BY created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
    }
    res.setHeader('Server-Timing', `db;dur=${Date.now() - t0}`);

    const items = (rows || []).map((r) => ({
      id: r.id,
      title: r.title,
      author: r.author,
      biomeId: r.biome_id,
      thumbnail: r.thumbnail,
      createdAt: r.created_at
    }));
    const nextOffset = items.length === limit && offset + limit <= MAX_OFFSET ? offset + limit : null;
    return json(res, 200, { items, nextOffset });
  } catch (err) {
    return handleDbError(res, err);
  }
}

async function handlePost(req, res) {
  // Rate limit: 10 requests / 60s per IP.
  const rl = checkRateLimit(req, { limit: 10, windowMs: 60_000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', Math.ceil((rl.resetAt - Date.now()) / 1000));
    return json(res, 429, { error: 'Demasiadas solicitudes. Intenta en un minuto.', resetAt: rl.resetAt });
  }

  const body = await readJson(req);
  const check = safeValidate(CreateTerrariumSchema, body);
  if (!check.success) {
    return json(res, 400, { error: 'Datos inválidos', details: check.error });
  }

  const { title, author, biomeId, sceneData, thumbnail } = check.data;

  try {
    const sql = await getSql();
    await ensureSchema();

    const id = nanoid(10);
    const createdAt = new Date().toISOString();
    await sql`
      INSERT INTO terrariums (id, title, author, biome_id, scene_data, thumbnail, created_at)
      VALUES (
        ${id}, ${title}, ${author}, ${biomeId},
        ${JSON.stringify(sceneData)}::jsonb, ${thumbnail ?? null}, ${createdAt}
      )
    `;
    return json(res, 201, { id, title, author, biomeId, createdAt });
  } catch (err) {
    return handleDbError(res, err);
  }
}

// --- Request parsing helpers ---

/** Reads and parses the JSON body from a Node HTTP request. */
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

/** Parses query string from req.url (fallback when req.query is absent). */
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
