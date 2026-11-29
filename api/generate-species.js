// @owner Ángel
// POST /api/generate-species -> genera un preset de especie custom (Opción B, IA).
//
// Estado: STUB 501 reservado. Valida el prompt y queda listo para enchufar un
// proveedor de IA que devuelva un SpeciesPreset validado por SpeciesPresetSchema.

import { GenerateSpeciesSchema, safeValidate } from './_lib/validators.js';
import { createRateLimiter } from './_lib/rateLimit.js';

const limiter = createRateLimiter({ windowMs: 60_000, max: 8 });

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { ok: false, error: 'Method Not Allowed' });
  }

  const limit = limiter(req);
  if (!limit.allowed) {
    return json(res, 429, { ok: false, error: 'Too Many Requests', resetAt: limit.resetAt });
  }

  const aiEnabled = Boolean(process.env.AI_PROVIDER_API_KEY);

  const body = await readJson(req);
  const check = safeValidate(GenerateSpeciesSchema, body);
  if (!check.success) {
    return json(res, 400, { ok: false, error: 'ValidationError', details: check.error });
  }

  // CONTRATO (cuando se implemente):
  //   200 -> { ok: true, preset: <SpeciesPreset validado por SpeciesPresetSchema> }
  return json(res, 501, {
    ok: false,
    notImplemented: true,
    aiEnabled,
    contract: 'POST /api/generate-species { prompt, biomeId } -> { ok, preset }',
    validated: true,
    hint: 'Conectar proveedor IA y validar la salida con SpeciesPresetSchema antes de responder.'
  });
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
