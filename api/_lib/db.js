// @owner Ángel
// Stub de acceso a datos para Neon PostgreSQL (serverless).
//
// Uso previsto (cuando DATABASE_URL esté configurada):
//
//   import { neon } from '@neondatabase/serverless';
//   const sql = neon(process.env.DATABASE_URL);
//   const rows = await sql`SELECT * FROM terrariums WHERE id = ${id}`;
//
// Mientras el equipo no tenga base de datos, `getSql()` devuelve null y las
// rutas que lo usen deben responder 501 / degradar con elegancia.
//
// ------------------------------------------------------------------
// ESQUEMA SQL DE REFERENCIA — tabla `terrariums`
// ------------------------------------------------------------------
// Ejecutar una sola vez en Neon para habilitar la Galería (Opción A):
//
//   CREATE TABLE IF NOT EXISTS terrariums (
//     id          TEXT PRIMARY KEY,              -- nanoid
//     title       VARCHAR(60)  NOT NULL,
//     author      VARCHAR(40)  NOT NULL,
//     biome_id    VARCHAR(32)  NOT NULL,
//     scene_data  JSONB        NOT NULL,         -- escena v1 (<= 30 KB)
//     thumbnail   TEXT,                          -- dataURL PNG (<= 50 KB)
//     created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
//   );
//
//   CREATE INDEX IF NOT EXISTS idx_terrariums_biome
//     ON terrariums (biome_id, created_at DESC);
// ------------------------------------------------------------------

let _sql = null;
let _initialized = false;

/**
 * Devuelve un cliente SQL de Neon, o null si no hay DATABASE_URL.
 * La importación de `@neondatabase/serverless` es dinámica para no fallar
 * cuando la dependencia aún no está instalada en entornos de solo-frontend.
 * @returns {Promise<Function|null>}
 */
export async function getSql() {
  if (_initialized) return _sql;
  _initialized = true;

  const url = process.env.DATABASE_URL;
  if (!url) {
    _sql = null;
    return null;
  }

  try {
    const { neon } = await import('@neondatabase/serverless');
    _sql = neon(url);
  } catch (err) {
    // Dependencia ausente o conexión inválida: degradar sin romper.
    console.error('[db] No se pudo inicializar Neon:', err?.message || err);
    _sql = null;
  }
  return _sql;
}

/** @returns {boolean} true si hay base de datos configurada. */
export function isDbConfigured() {
  return Boolean(process.env.DATABASE_URL);
}
