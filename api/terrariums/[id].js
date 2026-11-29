// @owner Ángel
// GET /api/terrariums/:id -> fetches a complete terrarium record by ID.
//
// Persisted in Neon PostgreSQL (api/_lib/db.js). Missing DATABASE_URL -> controlled 503.

import { getSql, ensureSchema } from '../_lib/db.js';

const ID_RE = /^[A-Za-z0-9_-]{6,16}$/;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function handleDbError(res, err) {
  if (err && err.code === 'DB_NOT_CONFIGURED') {
    return json(res, 503, { error: 'Base de datos no configurada' });
  }
  console.error('[terrariums/:id] error de base de datos:', err?.message || err);
  return json(res, 500, { error: 'Error interno del servidor' });
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return json(res, 405, { error: 'Method Not Allowed' });
  }

  const id = req.query?.id ?? extractIdFromUrl(req.url);
  if (!id || typeof id !== 'string' || !ID_RE.test(id)) {
    return json(res, 400, { error: 'ID inválido' });
  }

  try {
    const sql = await getSql();
    await ensureSchema();
    const rows = await sql`
      SELECT id, title, author, biome_id, scene_data, thumbnail, created_at
      FROM terrariums
      WHERE id = ${id}
      LIMIT 1
    `;
    const row = rows && rows[0];
    if (!row) return json(res, 404, { error: 'Terrario no encontrado' });

    return json(res, 200, {
      id: row.id,
      title: row.title,
      author: row.author,
      biomeId: row.biome_id,
      sceneData: row.scene_data,
      thumbnail: row.thumbnail,
      createdAt: row.created_at
    });
  } catch (err) {
    return handleDbError(res, err);
  }
}

function extractIdFromUrl(url = '') {
  const clean = url.split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}
