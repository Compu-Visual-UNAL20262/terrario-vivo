// @owner Ángel
// Acceso a datos para Neon PostgreSQL (serverless) con degradación elegante.
//
// Uso en producción (cuando DATABASE_URL esté configurada):
//
//   import { getSql, ensureSchema } from '../_lib/db.js';
//   const sql = await getSql();
//   await ensureSchema();
//   const rows = await sql`SELECT * FROM terrariums WHERE id = ${id}`;
//
// Si no hay DATABASE_URL, `getSql()` lanza un error controlado con
// `err.code = 'DB_NOT_CONFIGURED'` para que los endpoints respondan HTTP 503.
//
// En tests, inyecta un ejecutor SQL mock con `setSqlExecutorForTest(fn)` para
// probar los handlers sin conexión externa (y límpialo con `resetDbForTest()`).

let _sql = null;             // cliente neon (tagged template)
let _initialized = false;    // ¿ya intentamos inicializar neon?
let _schemaPromise = null;   // promesa cacheada de ensureSchema (por cold start)
let _testExecutor = null;    // ejecutor SQL inyectado en tests

/**
 * Inyecta un ejecutor SQL mock para tests. El ejecutor se invoca como una
 * tagged template: fn(strings, ...values). Marca la DB como "configurada".
 * @param {Function|null} fn
 */
export function setSqlExecutorForTest(fn) {
  _testExecutor = typeof fn === 'function' ? fn : null;
  // Resetea la cache de esquema para que ensureSchema vuelva a ejecutarse.
  _schemaPromise = null;
  _initialized = false;
  _sql = null;
}

/** Limpia todo el estado de módulo (tests). */
export function resetDbForTest() {
  _testExecutor = null;
  _schemaPromise = null;
  _initialized = false;
  _sql = null;
}

/** Crea el error controlado de "base de datos no configurada". */
function dbNotConfiguredError() {
  const err = new Error('Base de datos no configurada');
  err.code = 'DB_NOT_CONFIGURED';
  return err;
}

/**
 * Devuelve un ejecutor SQL (tagged template). Prioriza el mock de tests.
 * Lanza un error con code 'DB_NOT_CONFIGURED' si no hay DATABASE_URL ni mock.
 * @returns {Promise<Function>}
 */
export async function getSql() {
  if (_testExecutor) return _testExecutor;

  if (!process.env.DATABASE_URL) {
    throw dbNotConfiguredError();
  }

  if (_initialized && _sql) return _sql;
  _initialized = true;

  try {
    const { neon } = await import('@neondatabase/serverless');
    _sql = neon(process.env.DATABASE_URL);
  } catch (err) {
    // La dependencia está declarada; si falla la carga, es un fallo de entorno.
    const e = new Error('No se pudo inicializar el cliente de base de datos');
    e.code = 'DB_INIT_FAILED';
    e.cause = err;
    throw e;
  }
  return _sql;
}

/**
 * Crea el esquema de forma idempotente. La promesa se cachea a nivel de módulo
 * para que un cold start ejecute el DDL una sola vez por instancia.
 * @returns {Promise<void>}
 */
export function ensureSchema() {
  if (_schemaPromise) return _schemaPromise;
  _schemaPromise = (async () => {
    const sql = await getSql();
    await sql`
      CREATE TABLE IF NOT EXISTS terrariums (
        id VARCHAR(16) PRIMARY KEY,
        title VARCHAR(60) NOT NULL,
        author VARCHAR(40) NOT NULL DEFAULT 'Anónimo',
        biome_id VARCHAR(20) NOT NULL,
        scene_data JSONB NOT NULL,
        thumbnail TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_terrariums_created_at ON terrariums (created_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_terrariums_biome_id ON terrariums (biome_id)`;
  })();
  // Si falla, no cachear el rechazo (permite reintentar en la próxima llamada).
  _schemaPromise.catch(() => { _schemaPromise = null; });
  return _schemaPromise;
}

/** @returns {boolean} true si hay base de datos configurada (o mock de test). */
export function isDbConfigured() {
  return Boolean(_testExecutor) || Boolean(process.env.DATABASE_URL);
}
