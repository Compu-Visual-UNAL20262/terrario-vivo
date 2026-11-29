// @owner Ángel
// POST /api/generate-species -> genera un preset de especie custom (Opción B, IA).
//
// Flujo:
//   1. Rate limit (6 req / 60s por IP) -> 429 si excede.
//   2. Valida el body con GenerateSpeciesSchema -> 400 si es inválido.
//   3. Obtiene una salida CRUDA del LLM:
//        - Mock inyectado en tests (setSpeciesGeneratorForTest), o
//        - Gemini (GEMINI_API_KEY) con fallback a OpenAI (OPENAI_API_KEY).
//      Si no hay mock ni claves -> 503 controlado.
//   4. Acota la salida con sanitizeSpeciesPreset (límites duros) y la valida
//      con SpeciesPresetSchema. Si no valida -> 400.
//   5. Asigna id ('custom_' + nanoid(6)) y biomeId, responde 200 { species }.
//
// Sin SDKs: usa `fetch` nativo de Node 20 para llamar a los proveedores.

import { nanoid } from 'nanoid';
import {
  GenerateSpeciesSchema,
  SpeciesPresetSchema,
  sanitizeSpeciesPreset,
  safeValidate
} from './_lib/validators.js';
import { checkRateLimit } from './_lib/rateLimit.js';

// Generador inyectable para pruebas: async ({ prompt, biomeId }) => rawPreset.
let _testGenerator = null;

/** Inyecta un generador mock (tests). */
export function setSpeciesGeneratorForTest(fn) {
  _testGenerator = typeof fn === 'function' ? fn : null;
}

/** Limpia el generador mock (tests). */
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

  // (1) Rate limit: 6 req / 60s por IP.
  const rl = checkRateLimit(req, { limit: 6, windowMs: 60_000 });
  if (!rl.allowed) {
    res.setHeader('Retry-After', Math.ceil((rl.resetAt - Date.now()) / 1000));
    return json(res, 429, { error: 'Demasiadas solicitudes. Intenta en un minuto.', resetAt: rl.resetAt });
  }

  // (2) Validación del body.
  const body = await readJson(req);
  const check = safeValidate(GenerateSpeciesSchema, body);
  if (!check.success) {
    return json(res, 400, { error: 'Datos inválidos', details: check.error });
  }
  const { prompt, biomeId } = check.data;

  // (3) Obtener salida cruda del LLM (mock > Gemini > OpenAI).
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
    // Fallback Gemini -> OpenAI si ambas claves están presentes.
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

  // (4) Acotar + validar la salida.
  const sanitized = sanitizeSpeciesPreset(raw, biomeId);
  const valid = safeValidate(SpeciesPresetSchema, sanitized);
  if (!valid.success) {
    return json(res, 400, { error: 'La especie generada no es válida', details: valid.error });
  }

  // (5) Asignar id + biomeId y responder.
  const species = { id: 'custom_' + nanoid(6), biomeId, ...valid.data };
  return json(res, 200, { species });
}

// ------------------------------------------------------------------
// Proveedores IA (fetch nativo, sin SDK)
// ------------------------------------------------------------------

const BIOME_HINTS = {
  FOREST: 'bosque templado terrestre; crece hacia la luz; tiene raíces (rootDepth 1..4); terminal "leaf".',
  CORAL_REEF: 'arrecife marino; sin raíces (rootDepth=0); alineado a la corriente; terminal "polyp".',
  ARID_CAVE: 'cueva árida; planta suculenta con raíces profundas; terminal "flower".'
};

/** Instrucción compartida que describe el JSON esperado del LLM. */
function buildInstruction({ prompt, biomeId }) {
  return [
    'Eres un diseñador de L-Systems paramétricos para un simulador 2D.',
    `Diseña UNA especie para el bioma ${biomeId} (${BIOME_HINTS[biomeId] || ''}).`,
    'Descripción del usuario: ' + JSON.stringify(prompt),
    'Responde SOLO un objeto JSON con EXACTAMENTE estas claves:',
    'label (string), axiom (string, solo F X + - [ ] &), rules (objeto con claves F y/o X,',
    'cada producción solo F X + - [ ] & y máx 28 chars), maxDepth (entero 2..7),',
    'branchDepth (= maxDepth), rootDepth (entero 0..4), angle (8..55),',
    'segmentLength (5..14), branchProb (0.15..0.65), minLight (0.05..0.55),',
    'energyCost (0.01..0.05), rootCost (0.0..0.04), growthIntervalTicks (entero 1..3),',
    'segmentOpacity (0.08..0.55), flowAlignment ("none"|"perpendicular"|"oblique"),',
    'terminal ("leaf"|"polyp"|"flower"), colorStem, colorLeaf, colorRoot, colorTerminal',
    '(todos los colores en formato #RRGGBB).'
  ].join(' ');
}

/** Llama a Gemini 2.5 Flash (generateContent, JSON mode). */
async function callGemini({ prompt, biomeId }) {
  const key = process.env.GEMINI_API_KEY;
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' +
    encodeURIComponent(key);
  const resp = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: buildInstruction({ prompt, biomeId }) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.7 }
    })
  });
  if (!resp.ok) throw new Error('Gemini HTTP ' + resp.status);
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return parseJsonLoose(text);
}

/** Llama a OpenAI Chat Completions (JSON mode). */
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

/** fetch con timeout de 15s vía AbortController. */
async function fetchWithTimeout(url, opts, timeout = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Parsea JSON tolerando vallas de código ```json ... ```. */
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

// --- Helpers de request ---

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
