// @owner Ángel
// GET /api/terrariums/:id -> carga un terrario por ID.
//
// Estado: STUB 501. Documenta el contrato y valida el formato del ID.

import { isDbConfigured } from '../_lib/db.js';

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return json(res, 405, { ok: false, error: 'Method Not Allowed' });
  }

  // Vercel inyecta el param dinámico en req.query.id.
  const id = req.query?.id ?? extractIdFromUrl(req.url);
  if (!id || typeof id !== 'string' || id.length > 48 || !/^[A-Za-z0-9_-]+$/.test(id)) {
    return json(res, 400, { ok: false, error: 'Invalid id' });
  }

  // CONTRATO GET (cuando se implemente):
  //   200 -> { ok: true, item: { id, title, author, biomeId, sceneData, thumbnail, createdAt } }
  //   404 -> { ok: false, error: 'Not Found' }
  return json(res, 501, {
    ok: false,
    notImplemented: true,
    requestedId: id,
    contract: 'GET /api/terrariums/:id -> { ok, item }',
    dbConfigured: isDbConfigured(),
    hint: 'Implementar SELECT ... WHERE id = $1 en api/_lib/db.js.'
  });
}

function extractIdFromUrl(url = '') {
  const clean = url.split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}
