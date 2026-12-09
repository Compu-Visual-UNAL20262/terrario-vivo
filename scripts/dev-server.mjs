// @owner Ángel
// Local full-stack development server for terrario-vivo.
// Serves static assets from `public/` and dispatches `/api/*` routes directly
// to the Vercel Serverless ESM handlers so developers can test the AI Species
// Lab (`POST /api/generate-species`) and Neon Gallery (`/api/terrariums`)
// locally without requiring Vercel CLI login or cloud deployment.
//
// Zero external dependencies: uses built-in Node.js modules only (`>= 18`).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2'
});

/**
 * Parses `.env` file contents into key/value pairs without mutating `process.env`.
 * Supports `#` comments, optional `export` prefix, and single/double quotes.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnvText(text) {
  const out = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let val = line.slice(eq + 1).trim();
    if (val.startsWith('"') || val.startsWith("'")) {
      const quote = val[0];
      let endQuote = -1;
      for (let i = 1; i < val.length; i++) {
        if (val[i] === '\\' && quote === '"') {
          i += 1;
          continue;
        }
        if (val[i] === quote) {
          endQuote = i;
          break;
        }
      }
      if (endQuote >= 1) {
        const trailing = val.slice(endQuote + 1).trim();
        if (!trailing || trailing.startsWith('#')) {
          val = val.slice(1, endQuote);
          if (quote === '"') {
            val = val.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
          }
        }
      }
    } else {
      const hashIdx = val.indexOf(' #');
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
    }
    out[key] = val;
  }
  return out;
}

/**
 * Loads `.env` and `.env.local` from `rootDir` into `targetEnv`.
 * Precedence matches Vercel/Next.js: existing `targetEnv` > `.env.local` > `.env`.
 * @param {string} [rootDir]
 * @param {Record<string, string|undefined>} [targetEnv]
 * @returns {string[]} List of loaded env filenames.
 */
export function loadEnvFiles(rootDir = DEFAULT_ROOT, targetEnv = process.env) {
  const loaded = [];
  const merged = {};
  for (const filename of ['.env', '.env.local']) {
    const filePath = path.join(rootDir, filename);
    if (!fs.existsSync(filePath)) continue;
    const content = fs.readFileSync(filePath, 'utf8');
    Object.assign(merged, parseEnvText(content));
    loaded.push(filename);
  }
  for (const [key, val] of Object.entries(merged)) {
    if (targetEnv[key] === undefined) {
      targetEnv[key] = val;
    }
  }
  return loaded;
}

/**
 * Safely maps a request pathname into `publicDir`, blocking traversal outside root.
 * @param {string} publicDir
 * @param {string} reqPathname
 * @returns {{ ok: boolean, filePath?: string }}
 */
export function resolveStaticPath(publicDir, reqPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPathname || '/');
  } catch {
    return { ok: false };
  }
  if (decoded.includes('\0')) return { ok: false };

  const baseDir = path.resolve(publicDir);
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = path.resolve(baseDir, rel);
  if (candidate !== baseDir && !candidate.startsWith(baseDir + path.sep)) {
    return { ok: false };
  }
  return { ok: true, filePath: candidate };
}

/**
 * Deterministic local botanical preset generator used ONLY when `LOCAL_AI_MOCK=1`
 * is explicitly requested without real API keys (for offline UI testing).
 * @param {{ prompt: string, biomeId: string }} params
 * @returns {object}
 */
export function buildLocalMockSpecies({ prompt, biomeId }) {
  const p = String(prompt || '').toLowerCase();
  const isWeeping = /llor[oó]n|ca[ií]d|colgant|l[aá]tigo|weep/.test(p);
  const isDense = /denso|frond|abanic|arbust|bush/.test(p);
  const isGiant = /gigant|secoya|ceiba|dosel|inmens|colosal/.test(p);
  const isTree = /árbol|arbol|roble|pino|sauce|abedul|arce|cipr[eé]s|palma/.test(p);
  const isSmall = /enano|pequeñ|miniatura|bons[aá]i|hierba|musgo|liquen|rastrer/.test(p);
  const isTall = isGiant || /alto|column|pino|secoya/.test(p);
  const isGolden = /dorad|oro|amarill|sol/.test(p);
  const isBlue = /azul|turquesa|celest|mar/.test(p);

  const labelBase = String(prompt || 'Especie Local').trim().slice(0, 36);
  const label = labelBase.charAt(0).toUpperCase() + labelBase.slice(1);

  if (biomeId === 'CORAL_REEF') {
    const depth = isTall ? 8 : (isSmall ? 4 : 6);
    const segLen = isTall ? 25 : (isSmall ? 10 : 18);
    return {
      label: `${label} (Mock)`,
      axiom: isDense ? 'F' : 'X',
      rules: isDense ? { F: 'F[+F][-F]' } : { X: 'F[+X]F[-X]+X', F: 'FF' },
      maxDepth: depth,
      branchDepth: depth,
      rootDepth: 0,
      angle: isDense ? 30 : 24,
      segmentLength: segLen,
      branchProb: isDense ? 0.78 : 0.70,
      minLight: 0.12,
      energyCost: 0.015,
      rootCost: 0,
      growthIntervalTicks: 1,
      segmentOpacity: 0.16,
      flowAlignment: isDense ? 'perpendicular' : 'oblique',
      terminal: 'polyp',
      colorStem: isBlue ? '#0284c7' : '#e11d48',
      colorLeaf: isBlue ? '#38bdf8' : '#fb7185',
      colorRoot: '#be185d',
      colorTerminal: '#fef08a'
    };
  }

  if (biomeId === 'ARID_CAVE') {
    const depth = isTall ? 7 : (isSmall ? 4 : 5);
    const segLen = isTall ? 22 : (isSmall ? 10 : 15);
    return {
      label: `${label} (Mock)`,
      axiom: 'X',
      rules: isTall
        ? { X: 'FF[+F][-F]FX', F: 'FF' }
        : { X: 'F[+X][-&X]F', F: 'FF' },
      maxDepth: depth,
      branchDepth: depth,
      rootDepth: isSmall ? 1 : 4,
      angle: isTall ? 18 : 34,
      segmentLength: segLen,
      branchProb: 0.62,
      minLight: 0.12,
      energyCost: 0.018,
      rootCost: 0.02,
      growthIntervalTicks: 2,
      segmentOpacity: 0.25,
      flowAlignment: 'none',
      terminal: 'flower',
      colorStem: '#15803d',
      colorLeaf: isGolden ? '#eab308' : '#22c55e',
      colorRoot: '#92400e',
      colorTerminal: isGolden ? '#fde047' : '#fb7185'
    };
  }

  const forestDepth = isSmall ? 4 : (isGiant || isTree ? 8 : (isDense ? 5 : 7));
  const forestLen = isSmall ? 10 : (isGiant ? 31 : (isTree ? 26 : (isDense ? 14 : 22)));
  return {
    label: `${label} (Mock)`,
    axiom: 'X',
    rules: isWeeping
      ? { X: 'F[+&&X][-&&X]FX', F: 'FF' }
      : { X: 'F[+X][-X]FX', F: 'FF' },
    maxDepth: forestDepth,
    branchDepth: forestDepth,
    rootDepth: isSmall ? 2 : 3,
    angle: isWeeping ? 34 : 28,
    segmentLength: forestLen,
    branchProb: isDense || isTree ? 0.72 : 0.60,
    minLight: 0.16,
    energyCost: 0.02,
    rootCost: 0.018,
    growthIntervalTicks: 1,
    segmentOpacity: 0.32,
    flowAlignment: 'none',
    terminal: 'leaf',
    colorStem: '#6b4226',
    colorLeaf: isGolden ? '#eab308' : '#22c55e',
    colorRoot: '#92400e',
    colorTerminal: isGolden ? '#fef08a' : '#86efac'
  };
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function applyLocalCors(req, res) {
  const origin = req.headers.origin;
  if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

/**
 * Dynamically imports the Vercel ESM endpoint modules from `rootDir/api/`.
 * Uses `pathToFileURL` so paths resolve identically across POSIX and Windows.
 */
async function loadApiModules(rootDir) {
  const modUrl = (rel) => pathToFileURL(path.join(rootDir, rel)).href;
  const [healthMod, genMod, terrIndexMod, terrIdMod, scenesMod] = await Promise.all([
    import(modUrl('api/health.js')),
    import(modUrl('api/generate-species.js')),
    import(modUrl('api/terrariums/index.js')),
    import(modUrl('api/terrariums/[id].js')),
    import(modUrl('api/scenes.js'))
  ]);
  return {
    health: healthMod.default,
    generateSpecies: genMod.default,
    setSpeciesGeneratorForTest: genMod.setSpeciesGeneratorForTest,
    resetSpeciesGeneratorForTest: genMod.resetSpeciesGeneratorForTest,
    terrariumsIndex: terrIndexMod.default,
    terrariumsById: terrIdMod.default,
    scenes: scenesMod.default
  };
}

/**
 * Creates the local Node HTTP server serving `public/` and routing `/api/*`.
 * @param {object} [opts]
 * @param {string} [opts.rootDir]
 * @param {boolean} [opts.loadEnv] Load `.env` / `.env.local` on startup (default true).
 * @param {boolean} [opts.mockAi] Enable offline local mock generator if no keys exist.
 * @returns {Promise<import('node:http').Server>}
 */
export async function createDevServer(opts = {}) {
  const rootDir = path.resolve(opts.rootDir || DEFAULT_ROOT);
  const publicDir = path.join(rootDir, 'public');
  const shouldLoadEnv = opts.loadEnv !== false;

  if (shouldLoadEnv) {
    loadEnvFiles(rootDir, process.env);
  }

  const handlers = await loadApiModules(rootDir);
  const hasRealKey = Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY);
  const mockAiActive = Boolean(
    (opts.mockAi ?? (process.env.LOCAL_AI_MOCK === '1' || process.env.LOCAL_AI_MOCK === 'true')) &&
    !hasRealKey
  );

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = urlObj.pathname;

      if (pathname.startsWith('/api/')) {
        applyLocalCors(req, res);
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }

        // Attach query params (matching Vercel Node runtime req.query).
        req.query = Object.fromEntries(urlObj.searchParams.entries());

        if (pathname === '/api/health') {
          if (mockAiActive && req.method === 'GET') {
            return sendJson(res, 200, {
              ok: true,
              service: 'terrario-vivo',
              dbConfigured: Boolean(process.env.DATABASE_URL),
              features: { gallery: true, aiSpecies: true },
              mockAi: true,
              time: new Date().toISOString()
            });
          }
          await handlers.health(req, res);
          return;
        }

        if (pathname === '/api/generate-species') {
          if (mockAiActive) {
            handlers.setSpeciesGeneratorForTest(async (params) => buildLocalMockSpecies(params));
            try {
              await handlers.generateSpecies(req, res);
            } finally {
              handlers.resetSpeciesGeneratorForTest();
            }
            return;
          }
          await handlers.generateSpecies(req, res);
          return;
        }

        if (pathname === '/api/scenes' || pathname === '/api/scenes/') {
          await handlers.scenes(req, res);
          return;
        }

        if (pathname === '/api/terrariums' || pathname === '/api/terrariums/') {
          await handlers.terrariumsIndex(req, res);
          return;
        }

        const idMatch = pathname.match(/^\/api\/terrariums\/([^/]+)$/);
        if (idMatch) {
          req.query.id = decodeURIComponent(idMatch[1]);
          await handlers.terrariumsById(req, res);
          return;
        }

        return sendJson(res, 404, { error: 'Not Found' });
      }

      // --- Static frontend asset serving (public/) ---
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405;
        res.setHeader('Allow', 'GET, HEAD');
        res.end('Method Not Allowed');
        return;
      }

      const resolved = resolveStaticPath(publicDir, pathname);
      if (!resolved.ok) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }

      let filePath = resolved.filePath;
      let stat;
      try {
        stat = await fs.promises.stat(filePath);
        if (stat.isDirectory()) {
          filePath = path.join(filePath, 'index.html');
          stat = await fs.promises.stat(filePath);
        }
      } catch {
        res.statusCode = 404;
        res.end('Not Found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const data = await fs.promises.readFile(filePath);
      res.end(data);
    } catch (err) {
      console.error('[dev-server] unhandled error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal Dev Server Error' });
      } else {
        res.end();
      }
    }
  });

  server.mockAiActive = mockAiActive;
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  loadEnvFiles(DEFAULT_ROOT, process.env);
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || undefined;
  const server = await createDevServer({ rootDir: DEFAULT_ROOT, loadEnv: false });
  const onListening = () => {
    const aiMode = process.env.GEMINI_API_KEY
      ? 'ENABLED (GEMINI_API_KEY)'
      : (process.env.OPENAI_API_KEY
        ? 'ENABLED (OPENAI_API_KEY)'
        : (server.mockAiActive ? 'MOCK LOCAL (LOCAL_AI_MOCK=1)' : 'DISABLED (set GEMINI_API_KEY in .env.local or .env)'));
    const dbMode = process.env.DATABASE_URL
      ? 'ENABLED (DATABASE_URL)'
      : 'DISABLED (set DATABASE_URL in .env.local or .env)';
    const displayHost = host || 'localhost';
    console.log(`\n[terrario-vivo] Local Full-Stack Dev Server listening at http://${displayHost}:${port}`);
    console.log(`  - Static Frontend : public/`);
    console.log(`  - AI Species Lab  : ${aiMode}`);
    console.log(`  - Neon Gallery DB : ${dbMode}\n`);
  };
  if (host) server.listen(port, host, onListening);
  else server.listen(port, onListening);
}
