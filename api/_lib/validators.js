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
  PROMPT_MAX: 400
});

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

// Data URL de imagen admitida para miniaturas (webp/jpeg/png en base64).
const THUMBNAIL_DATA_URL = /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

// Alfabeto L-System válido (símbolos de tortuga + control de ramas/raíces).
// F/G avanzan, +/- giran, &/^ inclinan, [ ] push/pop, R raíz, A apex, X/Y aux.
const LSYSTEM_ALPHABET = /^[FGfg+\-&^\[\]RAXYr\s]*$/;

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

export const SpeciesPresetSchema = z
  .object({
    id: z.string().min(1).max(48),
    label: z.string().min(1).max(60),
    biomeId: z.enum(['FOREST', 'CORAL_REEF', 'ARID_CAVE']),
    axiom: z.string().min(1).max(64).regex(LSYSTEM_ALPHABET, 'Axioma con símbolos inválidos'),
    rules: z
      .record(z.string().regex(LSYSTEM_ALPHABET, 'Regla con símbolos inválidos').max(256))
      .refine((r) => Object.keys(r).length <= 16, { message: 'Máximo 16 reglas' }),
    angle: z.number().min(0).max(90),
    segmentLength: z.number().min(1).max(40),
    branchDepth: z.number().int().min(0).max(8),
    rootDepth: z.number().int().min(0).max(4),
    colorStem: z.string().regex(HEX_COLOR, 'colorStem no es hex válido'),
    colorLeaf: z.string().regex(HEX_COLOR, 'colorLeaf no es hex válido'),
    colorRoot: z.string().regex(HEX_COLOR, 'colorRoot no es hex válido').optional(),
    flowAlignment: z.enum(['none', 'perpendicular', 'oblique']).optional()
  })
  .strict();

export const GenerateSpeciesSchema = z
  .object({
    prompt: z.string().trim().min(3).max(LIMITS.PROMPT_MAX),
    biomeId: z.enum(['FOREST', 'CORAL_REEF', 'ARID_CAVE'])
  })
  .strict();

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
