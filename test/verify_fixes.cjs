// Targeted verifications for this change set:
//   R1 — Gemini X-goog-api-key header + ordered model fallback on 404/503.
//   R2 — arid_lichen anchored on ROCK grows aerial segments (no tick-1 freeze).
'use strict';

const path = require('path');
let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log('  ✓ ' + msg); }
  else { failed++; console.error('  ✗ ' + msg); }
}
const pub = (p) => path.resolve(__dirname, '..', p);

(async () => {
  // ---------------------------------------------------------------
  // R1 — Gemini header + model fallback chain
  // ---------------------------------------------------------------
  console.log('\n[R1] Gemini X-goog-api-key header + model fallback');
  {
    const mod = await import(pub('api/generate-species.js'));
    const rl = await import(pub('api/_lib/rateLimit.js'));
    const handler = mod.default;

    process.env.GEMINI_API_KEY = 'test-key-123';
    delete process.env.OPENAI_API_KEY;
    mod.resetSpeciesGeneratorForTest();

    const requested = []; // { model, header }
    const goodBody = JSON.stringify({
      label: 'Fallback OK', axiom: 'X', rules: { X: 'F[+X][-X]FX', F: 'FF' },
      maxDepth: 5, branchDepth: 5, rootDepth: 3, angle: 24, segmentLength: 9,
      branchProb: 0.5, minLight: 0.2, energyCost: 0.02, rootCost: 0.02,
      growthIntervalTicks: 1, segmentOpacity: 0.2, flowAlignment: 'none',
      terminal: 'leaf', colorStem: '#22c55e', colorLeaf: '#4ade80',
      colorRoot: '#f59e0b', colorTerminal: '#86efac'
    });

    const origFetch = global.fetch;
    // First two models fail (404 then 503); third succeeds.
    global.fetch = async (url, opts) => {
      const model = String(url).match(/models\/([^:]+):/)[1];
      requested.push({ model, header: opts.headers['X-goog-api-key'], hasQueryKey: /[?&]key=/.test(url) });
      if (model === 'gemini-flash-latest') return { ok: false, status: 404 };
      if (model === 'gemini-flash-lite-latest') return { ok: false, status: 503 };
      return {
        ok: true, status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text: goodBody }] } }] })
      };
    };

    const req = { method: 'POST', url: '/api/generate-species', headers: { 'x-forwarded-for': '203.0.113.9' },
      body: { prompt: 'árbol resiliente', biomeId: 'FOREST' }, socket: { remoteAddress: '203.0.113.9' } };
    const res = { statusCode: 0, _h: {}, _b: null, setHeader(k, v) { this._h[k] = v; }, end(s) { this._b = s; },
      get json() { try { return JSON.parse(this._b); } catch { return null; } } };
    rl.resetRateLimitForTest();
    await handler(req, res);
    global.fetch = origFetch;

    assert(requested.every((r) => r.header === 'test-key-123'), 'envía X-goog-api-key en cada intento');
    assert(requested.every((r) => r.hasQueryKey === false), 'nunca usa ?key= en la query string');
    assert(requested.map((r) => r.model).join(',') ===
      'gemini-flash-latest,gemini-flash-lite-latest,gemini-2.0-flash',
      'recorre el chain en orden tras 404/503');
    assert(res.statusCode === 200 && res.json && res.json.species,
      `responde 200 con especie tras el fallback (status ${res.statusCode})`);

    delete process.env.GEMINI_API_KEY;
    mod.resetSpeciesGeneratorForTest();
  }

  // ---------------------------------------------------------------
  // R2 — arid_lichen anchored on ROCK generates aerial segments
  // ---------------------------------------------------------------
  console.log('\n[R2] arid_lichen anclado en ROCK crece sobre la roca');
  {
    const { bootSimWorld, makeGraphics } = require('./harness.cjs');
    const w = bootSimWorld();
    const appState = new w.AppState();
    const envGrid = new w.EnvironmentGrid();
    const lsystemEngine = new w.LSystemEngine();
    const turtleRenderer = new w.TurtleRenderer();
    turtleRenderer.plantLayer = makeGraphics(960, 600);
    turtleRenderer._ready = true;
    const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer });

    appState.activeBiomeId = 'ARID_CAVE';
    sim.loadExperiment('arid_oasis');

    const lichen = sim.plants.find((p) => p.speciesId === 'arid_lichen');
    assert(Boolean(lichen), 'arid_oasis incluye al menos un liquen');
    // Confirm it was seeded on a ROCK obstacle cell.
    const baseCell = envGrid.getCellAt(lichen.x, lichen.y - 1);
    const onRock = envGrid.getCellAt(lichen.x, lichen.y + 1);
    assert(Boolean(onRock && onRock.isObstacle), 'el liquen nace sobre una celda ROCK anclable');

    for (let i = 0; i < 20; i++) sim.runTick(0.25);
    const aerial = lichen.segments.filter((s) => !s.isRoot).length;
    console.log(`  segmentos aéreos del liquen tras 20 ticks: ${aerial}`);
    assert(aerial > 5, `el liquen genera > 5 segmentos aéreos (got ${aerial})`);
  }

  console.log('\n============================');
  console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR fatal:', e); process.exit(1); });
