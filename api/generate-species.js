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
  FOREST: 'bosque templado terrestre; crece hacia la luz; tiene raíces (rootDepth 1..4); terminal "leaf".',
  CORAL_REEF: 'arrecife marino; sin raíces (rootDepth=0); alineado a la corriente; terminal "polyp".',
  ARID_CAVE: 'cueva árida; planta suculenta con raíces profundas; terminal "flower".'
};

/** Shared instruction prompt describing the expected JSON species schema. */
function buildInstruction({ prompt, biomeId }) {
  return [
    'Eres un diseñador de L-Systems paramétricos para un simulador 2D.',
    `Diseña UNA especie para el bioma ${biomeId} (${BIOME_HINTS[biomeId] || ''}).`,
    'Descripción del usuario: ' + JSON.stringify(prompt),
    'Responde SOLO un objeto JSON con EXACTAMENTE estas claves:',
    'label (string), axiom (string, solo F X + - [ ] &), rules (objeto con claves F y/o X,',
    'cada producción solo F X + - [ ] & y máx 28 chars), maxDepth (entero 2..7),',
    'branchDepth (= maxDepth), rootDepth (entero 0..4), angle (8..55),',
    'segmentLength (5..20), branchProb (0.15..0.65), minLight (0.05..0.55),',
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
  // Disable thinking on 2.5+ models so short JSON generation doesn't burn the serverless timeout.
  const models = [
    { id: 'gemini-flash-latest', disableThinking: true },
    { id: 'gemini-flash-lite-latest', disableThinking: true },
    { id: 'gemini-2.0-flash', disableThinking: false }
  ];
  // HTTP statuses that justify trying the next model in the chain.
  const RETRYABLE = new Set([404, 429, 503]);

  let lastErr = null;
  for (const { id: model, disableThinking } of models) {
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
    const generationConfig = { responseMimeType: 'application/json', temperature: 0.7 };
    if (disableThinking) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }
    try {
      const resp = await fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-goog-api-key': apiKey
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: buildInstruction({ prompt, biomeId }) }] }],
          generationConfig
        })
      });
      if (!resp.ok) {
        const err = new Error('Gemini HTTP ' + resp.status);
        err.status = resp.status;
        // Retryable status (unavailable / overloaded / model not found): try next model.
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
