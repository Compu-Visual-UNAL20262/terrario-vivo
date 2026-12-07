// @owner Ángel
// Data access layer for Neon PostgreSQL (serverless) with graceful degradation.
//
// Production usage (when DATABASE_URL is configured):
//
//   import { getSql, ensureSchema } from '../_lib/db.js';
//   const sql = await getSql();
//   await ensureSchema();
//   const rows = await sql`SELECT * FROM terrariums WHERE id = ${id}`;
//
// When DATABASE_URL is missing, `getSql()` throws a controlled error with
// `err.code = 'DB_NOT_CONFIGURED'` so endpoints return HTTP 503.
//
// In tests, inject a mock SQL executor via `setSqlExecutorForTest(fn)` to test
// handlers without external connectivity (and clear it with `resetDbForTest()`).

let _sql = null;             // Neon tagged-template client
let _initialized = false;    // whether Neon client initialization was attempted
let _schemaPromise = null;   // cached ensureSchema promise (once per cold start)
let _scenesSchemaPromise = null; // cached ensureScenesSchema promise (once per cold start)
let _testExecutor = null;    // injected SQL mock executor for tests

/**
 * Injects a mock SQL executor for automated tests. The executor is invoked as a
 * tagged template: fn(strings, ...values). Marks the DB as configured.
 * @param {Function|null} fn
 */
export function setSqlExecutorForTest(fn) {
  _testExecutor = typeof fn === 'function' ? fn : null;
  // Reset schema cache so ensureSchema runs cleanly against the injected mock.
  _schemaPromise = null;
  _scenesSchemaPromise = null;
  _initialized = false;
  _sql = null;
}

/** Clears all module-level DB state (for tests). */
export function resetDbForTest() {
  _testExecutor = null;
  _schemaPromise = null;
  _scenesSchemaPromise = null;
  _initialized = false;
  _sql = null;
}

/** Builds the controlled "database not configured" error. */
function dbNotConfiguredError() {
  const err = new Error('Base de datos no configurada');
  err.code = 'DB_NOT_CONFIGURED';
  return err;
}

/**
 * Returns a SQL tagged-template executor. Prioritizes the injected test mock.
 * Throws an error with code 'DB_NOT_CONFIGURED' if neither DATABASE_URL nor mock exists.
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
    // Dependency is declared; load failure indicates a runtime environment issue.
    const e = new Error('No se pudo inicializar el cliente de base de datos');
    e.code = 'DB_INIT_FAILED';
    e.cause = err;
    throw e;
  }
  return _sql;
}

/**
 * Idempotently creates the database schema and indexes. The promise is cached
 * at module level so each serverless cold start executes the DDL only once.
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
  // Do not cache rejections so subsequent requests can retry.
  _schemaPromise.catch(() => { _schemaPromise = null; });
  return _schemaPromise;
}

/**
 * Idempotently creates the `shared_scenes` table for unlisted short scene links (?s=).
 * Kept separate from `ensureSchema()` so gallery table assumptions and tests stay untouched.
 * @returns {Promise<void>}
 */
export function ensureScenesSchema() {
  if (_scenesSchemaPromise) return _scenesSchemaPromise;
  _scenesSchemaPromise = (async () => {
    const sql = await getSql();
    await sql`
      CREATE TABLE IF NOT EXISTS shared_scenes (
        id VARCHAR(16) PRIMARY KEY,
        scene_hash VARCHAR(64) NOT NULL,
        scene_data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_shared_scenes_hash ON shared_scenes (scene_hash)`;
  })();
  _scenesSchemaPromise.catch(() => { _scenesSchemaPromise = null; });
  return _scenesSchemaPromise;
}

/** @returns {boolean} True if a database URL or test mock executor is configured. */
export function isDbConfigured() {
  return Boolean(_testExecutor) || Boolean(process.env.DATABASE_URL);
}
