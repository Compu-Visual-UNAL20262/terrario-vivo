// @owner Ángel
// Zod validation schemas (v1 data contract).
//
// Version note: the data contract is "v1", implemented using the `zod` npm
// package on its stable 3.x release line. Do not confuse the CONTRACT version
// (v1) with the PACKAGE version (zod@3).

import { z } from 'zod';

// --- Size limits (must match frontend constraints) ---
export const LIMITS = Object.freeze({
  TITLE_MAX: 60,
  AUTHOR_MAX: 40,
  SCENE_BYTES_MAX: 35 * 1024, // 35 KB
  THUMBNAIL_BYTES_MAX: 60 * 1024, // 60 KB
  PROMPT_MIN: 3,
  PROMPT_MAX: 240
});

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// Accepted image Data URL pattern for thumbnails (base64 webp/jpeg/png).
const THUMBNAIL_DATA_URL = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

// STRICT L-System alphabet for AI-generated species presets (Option B).
// Allowed symbols only: F (forward), X (auxiliary), +/- (turn), [ ] (push/pop), & (pitch).
// Tightly restricted to bound what an LLM can feed into the simulation engine.
// Production strings cannot exceed 28 characters.
const AI_RULE_ALPHABET = /^[FX+\-\[\]&]*$/;
const AI_RULE_MAX = 28;
const AI_RULE_KEYS = new Set(['F', 'X']);

/** Computes UTF-8 byte length of a string or JSON-serializable object. */
function byteLength(str) {
  return Buffer.byteLength(typeof str === 'string' ? str : JSON.stringify(str), 'utf8');
}

// ------------------------------------------------------------------
// A. Terrariums (Community Gallery — Option A)
// ------------------------------------------------------------------

export const SceneDataSchema = z
  .object({
    version: z.literal(1),
    biomeId: z.string().min(1).max(32),
    environment: z.object({}).passthrough(),
    seeds: z.array(z.object({}).passthrough()).max(50),
    customSpecies: z.array(z.object({}).passthrough()).max(16).optional()
  })
  .passthrough();

export const CreateTerrariumSchema = z
  .object({
    title: z.string().trim().min(1).max(LIMITS.TITLE_MAX),
    author: z
      .string()
      .trim()
      .max(LIMITS.AUTHOR_MAX)
      .optional()
      .transform((v) => (v && v.length ? v : 'Anónimo')),
    biomeId: z.enum(['FOREST', 'CORAL_REEF', 'ARID_CAVE']),
    sceneData: SceneDataSchema.refine(
      (v) => byteLength(v) <= LIMITS.SCENE_BYTES_MAX,
      { message: `sceneData supera ${LIMITS.SCENE_BYTES_MAX} bytes` }
    ),
    thumbnail: z
      .string()
      .regex(THUMBNAIL_DATA_URL, 'thumbnail debe ser un Data URL data:image/(webp|jpeg|png);base64,...')
      .refine((v) => byteLength(v) <= LIMITS.THUMBNAIL_BYTES_MAX, {
        message: `thumbnail supera ${LIMITS.THUMBNAIL_BYTES_MAX} bytes`
      })
      .optional()
  })
  .strict();

export const CreateSharedSceneSchema = z
  .object({
    sceneData: SceneDataSchema.refine(
      (v) => byteLength(v) <= LIMITS.SCENE_BYTES_MAX,
      { message: `sceneData supera ${LIMITS.SCENE_BYTES_MAX} bytes` }
    )
  })
  .strict();

// ------------------------------------------------------------------
// B. Custom Species Presets (AI Species Lab — Option B)
// ------------------------------------------------------------------

const BIOME_ENUM = z.enum(['FOREST', 'CORAL_REEF', 'ARID_CAVE']);
const TERMINAL_ENUM = z.enum(['leaf', 'polyp', 'flower']);
const FLOW_ENUM = z.enum(['none', 'perpendicular', 'oblique']);

/**
 * SpeciesPresetSchema — STRICT contract for LLM species synthesis output.
 * Every numeric field is hard-bounded; rules are restricted to the AI alphabet
 * (`F X + - [ ] &`) with allowed keys (`F`, `X`) and max 28 characters per
 * production. `sanitizeSpeciesPreset` clamps extreme values BEFORE validation;
 * this schema acts as the final safety net.
 */
export const SpeciesPresetSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    axiom: z.string().min(1).max(16).regex(AI_RULE_ALPHABET, 'Axioma con símbolos inválidos'),
    rules: z
      .record(
        z.string().regex(AI_RULE_ALPHABET, 'Regla con símbolos inválidos').max(AI_RULE_MAX)
      )
      .refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 2, {
        message: 'Entre 1 y 2 reglas'
      })
      .refine((r) => Object.keys(r).every((k) => AI_RULE_KEYS.has(k)), {
        message: 'Claves de regla inválidas (solo F, X)'
      }),
    maxDepth: z.number().int().min(2).max(8),
    branchDepth: z.number().int().min(2).max(8),
    rootDepth: z.number().int().min(0).max(4),
    angle: z.number().min(8).max(55),
    segmentLength: z.number().min(5).max(34),
    branchProb: z.number().min(0.15).max(0.85),
    minLight: z.number().min(0.05).max(0.55),
    energyCost: z.number().min(0.01).max(0.05),
    rootCost: z.number().min(0.0).max(0.04),
    growthIntervalTicks: z.number().int().min(1).max(3),
    segmentOpacity: z.number().min(0.08).max(0.55),
    flowAlignment: FLOW_ENUM,
    terminal: TERMINAL_ENUM,
    colorStem: z.string().regex(HEX_COLOR, 'colorStem no es hex válido'),
    colorLeaf: z.string().regex(HEX_COLOR, 'colorLeaf no es hex válido'),
    colorRoot: z.string().regex(HEX_COLOR, 'colorRoot no es hex válido'),
    colorTerminal: z.string().regex(HEX_COLOR, 'colorTerminal no es hex válido')
  })
  .strict()
  .refine((p) => p.branchDepth === p.maxDepth, {
    message: 'branchDepth debe sincronizarse con maxDepth'
  });

export const GenerateSpeciesSchema = z
  .object({
    prompt: z.string().trim().min(LIMITS.PROMPT_MIN).max(LIMITS.PROMPT_MAX),
    biomeId: BIOME_ENUM
  })
  .strict();

// --- Clamping helpers for raw LLM output ---

const clampNum = (v, lo, hi, def) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, n));
};
const clampInt = (v, lo, hi, def) => Math.round(clampNum(v, lo, hi, def));

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX3 = /^#[0-9a-fA-F]{3}$/;
/** Normalizes a hex color to lowercase #rrggbb; falls back to `def` if invalid. */
function clampHex(v, def) {
  if (typeof v !== 'string') return def;
  const s = v.trim();
  if (HEX6.test(s)) return s.toLowerCase();
  if (HEX3.test(s)) {
    const h = s.slice(1);
    return ('#' + h.split('').map((c) => c + c).join('')).toLowerCase();
  }
  return def;
}

/** Filters a production string to the AI alphabet and truncates to 28 characters. */
function clampRuleBody(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[^FX+\-\[\]&]/g, '').slice(0, AI_RULE_MAX);
}

const ONE_OF = (v, allowed, def) => (allowed.includes(v) ? v : def);

/**
 * Clamps RAW LLM output into a bounded SpeciesPreset within hard safety limits.
 * Does not perform final schema validation (handled by SpeciesPresetSchema next);
 * normalizes extreme or adversarial payloads to prevent exponential blowup or
 * invalid symbols.
 * @param {any} raw
 * @param {'FOREST'|'CORAL_REEF'|'ARID_CAVE'} biomeId
 * @returns {object} Clamped preset object
 */
export function sanitizeSpeciesPreset(raw, biomeId) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const maxDepth = clampInt(src.maxDepth, 2, 8, 5);

  // rootDepth: force 0 in CORAL_REEF (corals do not grow underground roots).
  let rootDepth = clampInt(src.rootDepth, 0, 4, 2);
  if (biomeId === 'CORAL_REEF') rootDepth = 0;

  // Rules: keep only F/X keys with productions filtered to the AI alphabet.
  const rulesIn = src.rules && typeof src.rules === 'object' ? src.rules : {};
  const rules = {};
  for (const key of ['F', 'X']) {
    if (typeof rulesIn[key] === 'string') {
      const body = clampRuleBody(rulesIn[key]);
      if (body.length) rules[key] = body;
    }
  }
  // Guarantee at least one safe fallback production rule.
  if (Object.keys(rules).length === 0) rules.F = 'FF+[+F-F]-[-F+F]';

  // Axiom: strip invalid symbols and apply safe fallback if empty.
  let axiom = typeof src.axiom === 'string' ? src.axiom.replace(/[^FX+\-\[\]&]/g, '').slice(0, 16) : '';
  if (!axiom.length) axiom = rules.X ? 'X' : 'F';

  return {
    label: typeof src.label === 'string' && src.label.trim().length
      ? src.label.trim().slice(0, 60)
      : 'Especie IA',
    axiom,
    rules,
    maxDepth,
    branchDepth: maxDepth, // synchronized with maxDepth
    rootDepth,
    angle: clampNum(src.angle, 8, 55, 22),
    segmentLength: clampNum(src.segmentLength, 5, 34, 14),
    branchProb: clampNum(src.branchProb, 0.15, 0.85, 0.55),
    minLight: clampNum(src.minLight, 0.05, 0.55, 0.2),
    energyCost: clampNum(src.energyCost, 0.01, 0.05, 0.02),
    rootCost: clampNum(src.rootCost, 0.0, 0.04, 0.02),
    growthIntervalTicks: clampInt(src.growthIntervalTicks, 1, 3, 1),
    segmentOpacity: clampNum(src.segmentOpacity, 0.08, 0.55, 0.2),
    flowAlignment: ONE_OF(src.flowAlignment, ['none', 'perpendicular', 'oblique'],
      biomeId === 'CORAL_REEF' ? 'perpendicular' : 'none'),
    terminal: ONE_OF(src.terminal, ['leaf', 'polyp', 'flower'],
      biomeId === 'CORAL_REEF' ? 'polyp' : (biomeId === 'ARID_CAVE' ? 'flower' : 'leaf')),
    colorStem: clampHex(src.colorStem, '#22c55e'),
    colorLeaf: clampHex(src.colorLeaf, '#4ade80'),
    colorRoot: clampHex(src.colorRoot, '#f59e0b'),
    colorTerminal: clampHex(src.colorTerminal, '#86efac')
  };
}

/**
 * Validates a payload against a Zod schema and returns { success, data } or
 * { success: false, error: string[] }.
 * @template T
 * @param {import('zod').ZodSchema<T>} schema
 * @param {unknown} payload
 */
export function safeValidate(schema, payload) {
  const result = schema.safeParse(payload);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    error: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
  };
}
