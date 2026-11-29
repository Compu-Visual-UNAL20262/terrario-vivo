// @owner Ángel
// Esquemas de validación (contrato v1) con Zod.
//
// Nota de versión: el contrato de datos es "v1", implementado con el paquete
// `zod` en su línea estable actual (3.x). No confundir la versión del
// CONTRATO (v1) con la versión del PAQUETE (zod@3).

import { z } from 'zod';

// --- Límites de tamaño (deben coincidir con el frontend) ---
export const LIMITS = Object.freeze({
  TITLE_MAX: 60,
  AUTHOR_MAX: 40,
  SCENE_BYTES_MAX: 35 * 1024, // 35 KB
  THUMBNAIL_BYTES_MAX: 60 * 1024, // 60 KB
  PROMPT_MIN: 3,
  PROMPT_MAX: 240
});

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// Data URL de imagen admitida para miniaturas (webp/jpeg/png en base64).
const THUMBNAIL_DATA_URL = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

// Alfabeto L-System ESTRICTO para presets generados por IA (Opción B).
// Solo: F (avanza), X (aux), +/- (giran), [ ] (push/pop), & (inclina).
// Más restrictivo que el alfabeto legacy para acotar lo que puede llegar al
// motor desde un LLM. Las producciones no pueden exceder 28 caracteres.
const AI_RULE_ALPHABET = /^[FX+\-\[\]&]*$/;
const AI_RULE_MAX = 28;
const AI_RULE_KEYS = new Set(['F', 'X']);

/** Mide el tamaño en bytes (UTF-8) de un string. */
function byteLength(str) {
  return Buffer.byteLength(typeof str === 'string' ? str : JSON.stringify(str), 'utf8');
}

// ------------------------------------------------------------------
// A. Terrarios (Galería — Opción A)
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

// ------------------------------------------------------------------
// B. Presets de especie custom (Opción B — IA)
// ------------------------------------------------------------------

const BIOME_ENUM = z.enum(['FOREST', 'CORAL_REEF', 'ARID_CAVE']);
const TERMINAL_ENUM = z.enum(['leaf', 'polyp', 'flower']);
const FLOW_ENUM = z.enum(['none', 'perpendicular', 'oblique']);

/**
 * SpeciesPresetSchema — contrato ESTRICTO para la salida del LLM. Todos los
 * campos numéricos están acotados con límites duros; las reglas se restringen
 * al alfabeto AI (`F X + - [ ] &`) con claves válidas (`F`, `X`) y máximo 28
 * caracteres por producción. El sanitizer (`sanitizeSpeciesPreset`) acota los
 * valores extremos ANTES de llegar aquí; este schema es la red de seguridad.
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
    maxDepth: z.number().int().min(2).max(7),
    branchDepth: z.number().int().min(2).max(7),
    rootDepth: z.number().int().min(0).max(4),
    angle: z.number().min(8).max(55),
    segmentLength: z.number().min(5).max(14),
    branchProb: z.number().min(0.15).max(0.65),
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

// --- Helpers de acotamiento (clamping) para la salida cruda del LLM ---

const clampNum = (v, lo, hi, def) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, n));
};
const clampInt = (v, lo, hi, def) => Math.round(clampNum(v, lo, hi, def));

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX3 = /^#[0-9a-fA-F]{3}$/;
/** Normaliza un color a #RRGGBB; usa `def` si es inválido. */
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

/** Filtra una producción al alfabeto AI y la trunca a 28 caracteres. */
function clampRuleBody(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[^FX+\-\[\]&]/g, '').slice(0, AI_RULE_MAX);
}

const ONE_OF = (v, allowed, def) => (allowed.includes(v) ? v : def);

/**
 * Acota una salida CRUDA del LLM a un SpeciesPreset dentro de límites duros.
 * No valida (eso lo hace SpeciesPresetSchema después); solo normaliza/clampa
 * para que incluso una respuesta malintencionada no provoque explosión
 * exponencial ni símbolos inválidos.
 * @param {any} raw
 * @param {'FOREST'|'CORAL_REEF'|'ARID_CAVE'} biomeId
 * @returns {object} preset acotado
 */
export function sanitizeSpeciesPreset(raw, biomeId) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const maxDepth = clampInt(src.maxDepth, 2, 7, 4);

  // rootDepth: 0 forzado en arrecife (los corales no echan raíces).
  let rootDepth = clampInt(src.rootDepth, 0, 4, 2);
  if (biomeId === 'CORAL_REEF') rootDepth = 0;

  // Reglas: solo claves F/X con producciones acotadas al alfabeto AI.
  const rulesIn = src.rules && typeof src.rules === 'object' ? src.rules : {};
  const rules = {};
  for (const key of ['F', 'X']) {
    if (typeof rulesIn[key] === 'string') {
      const body = clampRuleBody(rulesIn[key]);
      if (body.length) rules[key] = body;
    }
  }
  // Garantiza al menos una regla segura.
  if (Object.keys(rules).length === 0) rules.F = 'FF+[+F-F]-[-F+F]';

  // Axioma: filtrado al alfabeto; fallback seguro.
  let axiom = typeof src.axiom === 'string' ? src.axiom.replace(/[^FX+\-\[\]&]/g, '').slice(0, 16) : '';
  if (!axiom.length) axiom = rules.X ? 'X' : 'F';

  return {
    label: typeof src.label === 'string' && src.label.trim().length
      ? src.label.trim().slice(0, 60)
      : 'Especie IA',
    axiom,
    rules,
    maxDepth,
    branchDepth: maxDepth, // sincronizado con maxDepth
    rootDepth,
    angle: clampNum(src.angle, 8, 55, 22),
    segmentLength: clampNum(src.segmentLength, 5, 14, 8),
    branchProb: clampNum(src.branchProb, 0.15, 0.65, 0.5),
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
 * Valida un payload y devuelve { success, data } | { success:false, error }.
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
