// @owner Ángel
// POST /api/generate-species -> synthesizes a custom species preset (Option B, AI).
//
// Request flow:
//   1. Rate limit (6 req / 60s per IP) -> 429 if exceeded.
//   2. Validate body with GenerateSpeciesSchema -> 400 if invalid.
//   3. Obtain RAW output from the LLM:
//        - Injected test mock (setSpeciesGeneratorForTest), or
//        - Gemini (GEMINI_API_KEY) over an ordered list of fallback models,
//          then fallback to OpenAI (OPENAI_API_KEY).
//      If neither mock nor API keys exist -> controlled 503.
//   4. Clamp output with sanitizeSpeciesPreset (hard bounds) and validate with
//      SpeciesPresetSchema. If validation fails -> 400.
//   5. Assign id ('custom_' + nanoid(6)) and biomeId, respond 200 { species }.
//
// Zero external LLM SDKs: uses native Node 20 `fetch` directly.

import { nanoid } from 'nanoid';
import {
  GenerateSpeciesSchema,
  SpeciesPresetSchema,
  sanitizeSpeciesPreset,
  safeValidate
} from './_lib/validators.js';
import { checkRateLimit } from './_lib/rateLimit.js';

// Injectable generator hook for tests: async ({ prompt, biomeId }) => rawPreset.
let _testGenerator = null;

/** Injects a mock species generator (for tests). */
export function setSpeciesGeneratorForTest(fn) {
  _testGenerator = typeof fn === 'function' ? fn : null;
}

/** Clears the mock species generator (for tests). */
export function resetSpeciesGeneratorForTest() {
  _testGenerator = null;
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method Not Allowed' });
  }

  // (1) Rate limit: 6 requests / 60s per IP.
  const rl = checkRateLimit(req, { limit: 6, windowMs: 60_000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', Math.ceil((rl.resetAt - Date.now()) / 1000));
    return json(res, 429, { error: 'Demasiadas solicitudes. Intenta en un minuto.', resetAt: rl.resetAt });
  }

  // (2) Request body validation.
  const body = await readJson(req);
  const check = safeValidate(GenerateSpeciesSchema, body);
  if (!check.success) {
    return json(res, 400, { error: 'Datos inválidos', details: check.error });
  }
  const { prompt, biomeId } = check.data;

  // (3) Fetch raw LLM output (priority: test mock > Gemini > OpenAI).
  const hasKey = Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);
  if (!_testGenerator && !hasKey) {
    return json(res, 503, { error: 'Generador IA no configurado' });
  }

  let raw;
  try {
    if (_testGenerator) {
      raw = await _testGenerator({ prompt, biomeId });
    } else if (process.env.GEMINI_API_KEY) {
      raw = await callGemini({ prompt, biomeId });
    } else {
      raw = await callOpenAI({ prompt, biomeId });
    }
  } catch (err) {
    // Automatic fallback Gemini -> OpenAI when both keys are configured.
    if (!_testGenerator && process.env.GEMINI_API_KEY && process.env.OPENAI_API_KEY) {
      try {
        raw = await callOpenAI({ prompt, biomeId });
      } catch (err2) {
        console.error('[generate-species] proveedores IA fallaron:', err2?.message || err2);
        return json(res, 502, { error: 'El generador IA no respondió. Intenta de nuevo.' });
      }
    } else {
      console.error('[generate-species] proveedor IA falló:', err?.message || err);
      return json(res, 502, { error: 'El generador IA no respondió. Intenta de nuevo.' });
    }
  }

  // (4) Clamp + validate raw LLM output.
  const sanitized = sanitizeSpeciesPreset(raw, biomeId);
  const valid = safeValidate(SpeciesPresetSchema, sanitized);
  if (!valid.success) {
    return json(res, 400, { error: 'La especie generada no es válida', details: valid.error });
  }

  // (5) Assign unique custom_* id + biomeId and respond.
  const species = { id: 'custom_' + nanoid(6), biomeId, ...valid.data };
  return json(res, 200, { species });
}

// ------------------------------------------------------------------
// LLM Providers (native fetch, zero SDKs)
// ------------------------------------------------------------------

const BIOME_HINTS = {
  FOREST: 'bosque templado terrestre (suelo y aire ~440 px); raíces (rootDepth 1..4); terminal "leaf".',
  CORAL_REEF: 'arrecife marino (~460 px columna de agua); sin raíces (rootDepth=0); alineado a la corriente; terminal "polyp".',
  ARID_CAVE: 'cueva árida (~460 px altura); suculenta/cactus con raíces profundas (rootDepth 0..4); terminal "flower" o "polyp".'
};

/** Shared instruction prompt describing the expected JSON species schema and size tiers. */
function buildInstruction({ prompt, biomeId }) {
  return [
    'Eres un diseñador de L-Systems paramétricos para un simulador 2D (lienzo 1440x600 px).',
    `Diseña UNA especie para el bioma ${biomeId}: ${BIOME_HINTS[biomeId] || ''}`,
    'Descripción del usuario: ' + JSON.stringify(prompt),
    'Semántica del motor L-System:',
    '- Cada "F" dibujado avanza segmentLength px y suma 1 a profundidad hasta maxDepth; "+"/"-" giran angle grados; "[...]" crea rama; "&" inclina hacia abajo (llorón/helecho/rastrero).',
    '- Para ÁRBOLES (con tronco y copa): usa axiom "X", rules.F="FF" (activa elongación basal 1.42x) y rules.X terminando en "FX" (ej. "F[+X][-X]FX", "F[+&&X][-&&X]FX", "F[+X]F[-X]FX"). No pongas más de 1-2 "F" seguidos antes de "X" o agotará maxDepth pronto. maxDepth>=7 activa tronco leñoso grueso (12 px); maxDepth<=6 produce tallos delgados de arbusto/helecho.',
    '- Para arbustos bajos/helechos/líquenes: puedes usar axiom "F" o "[+F][-F]F" y rules.F (ej. "F[+&F][-&F]F").',
    'EL TAMAÑO DEBE CORRESPONDER AL TIPO DE PLANTA O ÁRBOL PEDIDO:',
    '1) Árbol gigante/dosel alto (secoya, ceiba, roble grande, sauce grande, palma alta): maxDepth 8, segmentLength 27..34, branchProb 0.68..0.80, rootDepth 3..4, energyCost 0.015..0.024.',
    '2) Árbol mediano/estándar (abedul, frutal, pino mediano, arce, ciprés): maxDepth 7, segmentLength 19..26, branchProb 0.58..0.72, rootDepth 3..4, energyCost 0.015..0.024.',
    '3) Arbusto/helecho grande/matorral: maxDepth 4..6, segmentLength 12..18, branchProb 0.50..0.75, rootDepth 2..3.',
    '4) Hierba baja/musgo/liquen/bonsái enano: maxDepth 2..4, segmentLength 6..11, branchProb 0.35..0.65, rootDepth 0..2.',
    'En CORAL_REEF: coral grande/látigo alto/abanico grande -> maxDepth 7..8, segmentLength 21..28, branchProb 0.70..0.85; coral compacto -> maxDepth 4..6, segmentLength 11..18.',
    'En ARID_CAVE: cactus columnar/árbol desértico alto -> maxDepth 7..8, segmentLength 20..27, rootDepth 4; arbusto árido -> maxDepth 5..6, segmentLength 13..18; liquen/suculenta rastrera -> maxDepth 3..4, segmentLength 8..13.',
    'Responde SOLO un objeto JSON con EXACTAMENTE estas claves:',
    'label (string), axiom (string, solo F X + - [ ] &), rules (objeto con claves F y/o X,',
    'cada producción solo F X + - [ ] & y máx 28 chars), maxDepth (entero 2..8),',
    'branchDepth (= maxDepth), rootDepth (entero 0..4), angle (8..55),',
    'segmentLength (5..34), branchProb (0.15..0.85), minLight (0.05..0.55),',
    'energyCost (0.01..0.05), rootCost (0.0..0.04), growthIntervalTicks (entero 1..3),',
    'segmentOpacity (0.08..0.55), flowAlignment ("none"|"perpendicular"|"oblique"),',
    'terminal ("leaf"|"polyp"|"flower"), colorStem, colorLeaf, colorRoot, colorTerminal',
    '(todos los colores en formato #RRGGBB).'
  ].join(' ');
}

/** Calls Google Gemini (generateContent, JSON mode) over an ordered list of
 * fallback models. The API key travels in the `X-goog-api-key` header (never in
 * the query string). On a transient/availability error (404 / 429 / 503 / timeout)
 * it advances to the next model; only when the whole list is exhausted does it
 * rethrow, letting the caller fall back to OpenAI or return 502. */
async function callGemini({ prompt, biomeId }) {
  const apiKey = process.env.GEMINI_API_KEY;
  // Ordered fallback chain: fast models first, resilient models last.
  const models = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-2.0-flash'];
  // HTTP statuses that justify trying the next model in the chain.
  const RETRYABLE = new Set([400, 404, 429, 503]);

  let lastErr = null;
  for (const model of models) {
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
    try {
      const resp = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: buildInstruction({ prompt, biomeId }) }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.7 }
        })
      });
      if (!resp.ok) {
        const errBody = typeof resp.text === 'function' ? await resp.text().catch(() => '') : '';
        const err = new Error(`Gemini ${model} HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
        err.status = resp.status;
        // Retryable status (unavailable / overloaded / model not found / unsupported param): try next model.
        if (RETRYABLE.has(resp.status)) { lastErr = err; continue; }
        throw err;
      }
      const data = await resp.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      return parseJsonLoose(text);
    } catch (err) {
      // Timeout (AbortError) or network error: treat as retryable, try next model.
      lastErr = err;
      const abort = err?.name === 'AbortError';
      if (abort || err?.status === undefined || RETRYABLE.has(err.status)) continue;
      throw err;
    }
  }
  // Every model in the chain failed: surface the last error to the caller.
  throw lastErr || new Error('Gemini sin modelos disponibles');
}

/** Calls OpenAI Chat Completions (JSON object mode). */
async function callOpenAI({ prompt, biomeId }) {
  const key = process.env.OPENAI_API_KEY;
  const resp = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + key
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Devuelve únicamente JSON válido.' },
        { role: 'user', content: buildInstruction({ prompt, biomeId }) }
      ]
    })
  });
  if (!resp.ok) throw new Error('OpenAI HTTP ' + resp.status);
  const data = await resp.json();
  const text = data?.choices?.[0]?.message?.content;
  return parseJsonLoose(text);
}

/** Fetch wrapper with 8s timeout via AbortController so fallbacks fit within Vercel maxDuration. */
async function fetchWithTimeout(url, opts, timeout = 8_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Parses JSON loosely, stripping optional markdown ```json ... ``` fences. */
function parseJsonLoose(text) {
  if (text && typeof text === 'object') return text;
  if (typeof text !== 'string') throw new Error('Respuesta IA vacía');
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return JSON.parse(s);
}

// --- Request parsing helpers ---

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
