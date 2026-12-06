// @owner Ángel
// Local Dev Server verification suite (`scripts/dev-server.mjs`).
// Verifies `.env` / `.env.local` parsing & precedence, static file serving with
// path traversal blocking, `/api/health` capability flags, `/api/generate-species`
// local execution (503 unconfigured, 200 real-key detection & LOCAL_AI_MOCK),
// and `/api/terrariums/:id` dynamic param routing over HTTP.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed += 1;
    console.log('  ✓ ' + msg);
    return true;
  }
  failed += 1;
  console.error('  ✗ ' + msg);
  return false;
}

const ROOT = path.resolve(__dirname, '..');

async function startTempServer(opts = {}) {
  const mod = await import(pathToFileURL(path.join(ROOT, 'scripts/dev-server.mjs')).href);
  const server = await mod.createDevServer({ rootDir: ROOT, loadEnv: false, ...opts });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}`, mod };
}

(async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'scripts/dev-server.mjs')).href);
  const dbMod = await import(pathToFileURL(path.join(ROOT, 'api/_lib/db.js')).href);
  const rlMod = await import(pathToFileURL(path.join(ROOT, 'api/_lib/rateLimit.js')).href);

  // Save environment keys modified during isolated tests.
  const savedEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOCAL_AI_MOCK: process.env.LOCAL_AI_MOCK
  };
  const restoreEnv = () => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  try {
    // ---------------------------------------------------------------
    // R1 — .env / .env.local parser & precedence
    // ---------------------------------------------------------------
    console.log('\n[R1] Env parser & .env.local precedence');
    {
      const parsed = mod.parseEnvText([
        '# comment line',
        'export GEMINI_API_KEY="AIzaTest123" # inline comment note',
        "OPENAI_API_KEY='sk-single'",
        'DATABASE_URL=postgres://user:pass@host/db?sslmode=require',
        'EMPTY_VAR='
      ].join('\n'));
      assert(parsed.GEMINI_API_KEY === 'AIzaTest123', 'parses quoted export keys');
      assert(parsed.OPENAI_API_KEY === 'sk-single', 'parses single-quoted keys');
      assert(parsed.DATABASE_URL === 'postgres://user:pass@host/db?sslmode=require', 'parses unquoted URLs');
      assert(parsed.EMPTY_VAR === '', 'parses empty values cleanly');

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'terrario-env-'));
      fs.writeFileSync(path.join(tmpDir, '.env'), 'A=from_env\nB=from_env\nC=from_env\n', 'utf8');
      fs.writeFileSync(path.join(tmpDir, '.env.local'), 'B=from_local\nD=from_local\n', 'utf8');
      const target = { C: 'from_shell' };
      const loaded = mod.loadEnvFiles(tmpDir, target);
      fs.rmSync(tmpDir, { recursive: true, force: true });

      assert(loaded.join(',') === '.env,.env.local', 'loads .env and .env.local in order');
      assert(target.A === 'from_env', '.env fills unset vars');
      assert(target.B === 'from_local', '.env.local overrides .env');
      assert(target.C === 'from_shell', 'existing process.env beats .env and .env.local');
      assert(target.D === 'from_local', '.env.local adds new keys');

      const safeCheck = mod.resolveStaticPath(path.join(ROOT, 'public'), '/src/config.js');
      const badCheck = mod.resolveStaticPath(path.join(ROOT, 'public'), '/../package.json');
      const encodedBad = mod.resolveStaticPath(path.join(ROOT, 'public'), '/..%2Fpackage.json');
      assert(safeCheck.ok === true && safeCheck.filePath.endsWith(path.join('public', 'src', 'config.js')),
        'resolveStaticPath allows valid public assets');
      assert(badCheck.ok === false && encodedBad.ok === false,
        'resolveStaticPath blocks directory traversal attempts');
    }

    // ---------------------------------------------------------------
    // R2 — Local HTTP static serving & /api/health without/with keys
    // ---------------------------------------------------------------
    console.log('\n[R2] Static assets & /api/health over local HTTP');
    {
      delete process.env.GEMINI_API_KEY;
      delete process.env.OPENAI_API_KEY;
      delete process.env.DATABASE_URL;
      delete process.env.LOCAL_AI_MOCK;

      const { server, baseUrl } = await startTempServer({ mockAi: false });
      try {
        const htmlRes = await fetch(`${baseUrl}/`);
        const html = await htmlRes.text();
        assert(htmlRes.status === 200 && /text\/html/.test(htmlRes.headers.get('content-type') || ''),
          'GET / serves index.html with HTML content-type');
        assert(html.includes('./src/core/ApiClient.js'), 'index.html includes frontend scripts');

        const apiRes = await fetch(`${baseUrl}/api/health`);
        const health = await apiRes.json();
        assert(apiRes.status === 200 && health.ok === true && health.features.aiSpecies === false,
          '/api/health reports aiSpecies=false when no API keys exist');

        const gen503 = await fetch(`${baseUrl}/api/generate-species`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'árbol bosque prueba', biomeId: 'FOREST' })
        });
        assert(gen503.status === 503, 'POST /api/generate-species returns 503 cleanly when unconfigured');

        // Simulating GEMINI_API_KEY configured via .env.local enables AI feature flag immediately.
        process.env.GEMINI_API_KEY = 'local-gemini-test-key';
        const apiWithKey = await fetch(`${baseUrl}/api/health`);
        const healthKey = await apiWithKey.json();
        assert(apiWithKey.status === 200 && healthKey.features.aiSpecies === true,
          '/api/health detects GEMINI_API_KEY and enables aiSpecies locally');
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }

    // ---------------------------------------------------------------
    // R3 — Offline LOCAL_AI_MOCK=1 mode & /api/terrariums/:id routing
    // ---------------------------------------------------------------
    console.log('\n[R3] Offline LOCAL_AI_MOCK=1 AI species & /api/terrariums/:id routing');
    {
      delete process.env.GEMINI_API_KEY;
      delete process.env.OPENAI_API_KEY;
      rlMod.resetRateLimitForTest();

      const fakeRows = [];
      const sharedRows = [];
      dbMod.setSqlExecutorForTest((strings, ...values) => {
        const q = strings.join('?').replace(/\s+/g, ' ').trim().toUpperCase();
        if (q.startsWith('CREATE')) return Promise.resolve([]);
        if (q.startsWith('INSERT INTO SHARED_SCENES')) {
          const [id, sceneHash, sceneJson, createdAt] = values;
          if (!sharedRows.some((r) => r.scene_hash === sceneHash)) {
            sharedRows.push({
              id,
              scene_hash: sceneHash,
              scene_data: typeof sceneJson === 'string' ? JSON.parse(sceneJson) : sceneJson,
              created_at: createdAt
            });
          }
          return Promise.resolve([]);
        }
        if (q.includes('FROM SHARED_SCENES')) {
          if (q.includes('WHERE SCENE_HASH =')) {
            const hit = sharedRows.find((r) => r.scene_hash === values[0]);
            return Promise.resolve(hit ? [hit] : []);
          }
          if (q.includes('WHERE ID =')) {
            const hit = sharedRows.find((r) => r.id === values[0]);
            return Promise.resolve(hit ? [hit] : []);
          }
        }
        if (q.includes('WHERE ID =')) {
          const hit = fakeRows.find((r) => r.id === values[0]);
          return Promise.resolve(hit ? [hit] : []);
        }
        return Promise.resolve([]);
      });
      fakeRows.push({
        id: 'LocalDemo1',
        title: 'Demo Local',
        author: 'Ángel',
        biome_id: 'FOREST',
        scene_data: { version: 1, biomeId: 'FOREST', environment: {}, seeds: [], customSpecies: [] },
        thumbnail: null,
        created_at: new Date().toISOString()
      });

      const { server, baseUrl } = await startTempServer({ mockAi: true });
      try {
        const healthRes = await fetch(`${baseUrl}/api/health`);
        const health = await healthRes.json();
        assert(healthRes.status === 200 && health.features.aiSpecies === true && health.mockAi === true,
          '/api/health enables aiSpecies in LOCAL_AI_MOCK mode');

        const genRes = await fetch(`${baseUrl}/api/generate-species`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: 'Árbol llorón dorado de bosque', biomeId: 'FOREST' })
        });
        const genJson = await genRes.json();
        assert(genRes.status === 200 && genJson.species && /^custom_/.test(genJson.species.id),
          'POST /api/generate-species returns valid custom_* species locally');
        assert(genJson.species.rules.X && genJson.species.rules.X.includes('&'),
          'mock generator maps weeping prompt to & droop symbol');

        const terrRes = await fetch(`${baseUrl}/api/terrariums/LocalDemo1`);
        const terrJson = await terrRes.json();
        assert(terrRes.status === 200 && terrJson.id === 'LocalDemo1' && terrJson.sceneData.version === 1,
          'GET /api/terrariums/:id populates req.query.id cleanly');

        const sharePost = await fetch(`${baseUrl}/api/scenes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sceneData: { version: 1, biomeId: 'FOREST', environment: {}, seeds: [], customSpecies: [] } })
        });
        const sharePostJson = await sharePost.json();
        assert(sharePost.status === 201 && /^[A-Za-z0-9_-]{8}$/.test(sharePostJson.id),
          'POST /api/scenes creates short scene ID over HTTP');

        const shareGet = await fetch(`${baseUrl}/api/scenes?id=${sharePostJson.id}`);
        const shareGetJson = await shareGet.json();
        assert(shareGet.status === 200 && shareGetJson.id === sharePostJson.id && shareGetJson.sceneData.biomeId === 'FOREST',
          'GET /api/scenes?id= returns stored sceneData over HTTP');

        const notFound = await fetch(`${baseUrl}/api/unknown-endpoint`);
        assert(notFound.status === 404, 'unknown /api/* path returns 404 JSON');
      } finally {
        dbMod.resetDbForTest();
        await new Promise((resolve) => server.close(resolve));
      }
    }
  } finally {
    restoreEnv();
    dbMod.resetDbForTest();
    rlMod.resetRateLimitForTest();
  }

  console.log('\n============================');
  console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error('Fatal error in run_local_dev.cjs:', err);
  process.exit(1);
});
