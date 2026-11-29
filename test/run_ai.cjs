// Suite Opción B — Generador de Especies con IA.
// Cubre: POST /api/generate-species (sanitizer, 400/429/503, 200 con id custom_*)
// y el flujo completo de especies custom en la simulación (register -> spawn ->
// tick -> exportScene -> importScene -> getSpeciesByBiome).
'use strict';

const path = require('path');

let passed = 0, failed = 0;
const results = {};
function assert(cond, msg) {
  if (cond) { passed++; return true; }
  failed++; console.error('  ✗ ' + msg); return false;
}
function section(id, title) { console.log(`\n[${id}] ${title}`); results[id] = true; }
function mark(id, ok) { if (!ok) results[id] = false; }

const pub = (p) => path.resolve(__dirname, '..', p);

// --- Mock req/res estilo Node http ---
function mockReq({ method = 'POST', url = '/api/generate-species', body, headers = {} } = {}) {
  return { method, url, body, headers, socket: { remoteAddress: '10.0.0.7' } };
}
function mockRes() {
  return {
    statusCode: 0,
    _headers: {},
    _body: null,
    setHeader(k, v) { this._headers[k] = v; },
    end(s) { this._body = s; this._ended = true; },
    get json() { try { return JSON.parse(this._body); } catch { return null; } }
  };
}

// --- Generadores mock de LLM ---
// Preset válido y "normal".
function goodRaw(biomeId) {
  return {
    label: 'Árbol de prueba',
    axiom: 'X',
    rules: { X: 'F[+X][-X]FX', F: 'FF' },
    maxDepth: 5,
    branchDepth: 5,
    rootDepth: biomeId === 'CORAL_REEF' ? 0 : 3,
    angle: 24,
    segmentLength: 9,
    branchProb: 0.5,
    minLight: 0.2,
    energyCost: 0.02,
    rootCost: 0.02,
    growthIntervalTicks: 1,
    segmentOpacity: 0.2,
    flowAlignment: biomeId === 'CORAL_REEF' ? 'perpendicular' : 'none',
    terminal: biomeId === 'CORAL_REEF' ? 'polyp' : 'leaf',
    colorStem: '#22c55e',
    colorLeaf: '#4ade80',
    colorRoot: '#f59e0b',
    colorTerminal: '#86efac'
  };
}
// Preset con valores EXTREMOS y símbolos inválidos (debe acotarse).
function evilRaw() {
  return {
    label: 'X'.repeat(200),
    axiom: 'Fabc123;DROP TABLE',
    rules: { X: 'F[+X]'.repeat(40) + 'GGGhhh;;;', F: 'FF', Z: 'nope' },
    maxDepth: 99,
    branchDepth: 1, // desincronizado a propósito
    rootDepth: 42,
    angle: 999,
    segmentLength: -5,
    branchProb: 0.99,
    minLight: 5,
    energyCost: 10,
    rootCost: -3,
    growthIntervalTicks: 50,
    segmentOpacity: 9,
    flowAlignment: 'diagonal-invalida',
    terminal: 'dragon',
    colorStem: 'rojo',
    colorLeaf: '#zzz',
    colorRoot: '#abc',
    colorTerminal: '#12345'
  };
}

(async () => {
  const mod = await import(pub('api/generate-species.js'));
  const rl = await import(pub('api/_lib/rateLimit.js'));
  const validators = await import(pub('api/_lib/validators.js'));
  const handler = mod.default;

  // ---------------------------------------------------------------
  // R2 — Sanitizer y seguridad de gramáticas IA
  // ---------------------------------------------------------------
  section('R2', 'Sanitizer y seguridad de gramáticas IA');
  {
    // Sanitizer directo: valores extremos acotados.
    const s = validators.sanitizeSpeciesPreset(evilRaw(), 'FOREST');
    mark('R2', assert(s.maxDepth >= 2 && s.maxDepth <= 7, `maxDepth acotado (${s.maxDepth})`));
    mark('R2', assert(s.branchDepth === s.maxDepth, 'branchDepth sincronizado con maxDepth'));
    mark('R2', assert(s.rootDepth >= 0 && s.rootDepth <= 4, `rootDepth acotado (${s.rootDepth})`));
    mark('R2', assert(s.angle >= 8 && s.angle <= 55, `angle acotado (${s.angle})`));
    mark('R2', assert(s.branchProb >= 0.15 && s.branchProb <= 0.65, `branchProb acotado (${s.branchProb})`));
    mark('R2', assert(/^#[0-9a-f]{6}$/.test(s.colorStem), 'colorStem normalizado a #RRGGBB'));
    mark('R2', assert(/^#[0-9a-f]{6}$/.test(s.colorRoot), 'colorRoot #abc -> #aabbcc'));
    mark('R2', assert(['none', 'perpendicular', 'oblique'].includes(s.flowAlignment), 'flowAlignment válido'));
    mark('R2', assert(['leaf', 'polyp', 'flower'].includes(s.terminal), 'terminal válido'));
    const ruleBodies = Object.values(s.rules);
    mark('R2', assert(ruleBodies.every((r) => /^[FX+\-\[\]&]*$/.test(r)), 'reglas solo con alfabeto AI'));
    mark('R2', assert(ruleBodies.every((r) => r.length <= 28), 'reglas truncadas a 28 chars'));
    mark('R2', assert(Object.keys(s.rules).every((k) => k === 'F' || k === 'X'), 'claves de regla solo F/X'));
    // CORAL_REEF fuerza rootDepth 0.
    const sReef = validators.sanitizeSpeciesPreset(goodRaw('CORAL_REEF'), 'CORAL_REEF');
    mark('R2', assert(sReef.rootDepth === 0, 'CORAL_REEF fuerza rootDepth=0'));

    // Endpoint 200 con preset extremo -> acotado + id custom_*.
    mod.setSpeciesGeneratorForTest(async () => evilRaw());
    rl.resetRateLimitForTest();
    let res = mockRes();
    await handler(mockReq({ body: { prompt: 'bestia exponencial', biomeId: 'FOREST' } }), res);
    console.log(`  POST (preset extremo) -> ${res.statusCode}`);
    mark('R2', assert(res.statusCode === 200, 'POST con preset extremo responde 200 (acotado)'));
    const sp = res.json && res.json.species;
    mark('R2', assert(sp && /^custom_[A-Za-z0-9_-]{6}$/.test(sp.id), `id tipo custom_* (${sp && sp.id})`));
    mark('R2', assert(sp && sp.biomeId === 'FOREST', 'species.biomeId asignado'));
    mark('R2', assert(sp && sp.maxDepth <= 7 && sp.branchDepth === sp.maxDepth, 'species acotada y sincronizada'));

    // Endpoint 200 con preset bueno.
    mod.setSpeciesGeneratorForTest(async ({ biomeId }) => goodRaw(biomeId));
    rl.resetRateLimitForTest();
    res = mockRes();
    await handler(mockReq({ body: { prompt: 'árbol llorón dorado', biomeId: 'FOREST' } }), res);
    mark('R2', assert(res.statusCode === 200 && res.json.species, 'POST con preset bueno responde 200'));

    // Body inválido -> 400 (prompt demasiado corto).
    rl.resetRateLimitForTest();
    res = mockRes();
    await handler(mockReq({ body: { prompt: 'ab', biomeId: 'FOREST' } }), res);
    mark('R2', assert(res.statusCode === 400, 'prompt < 3 chars responde 400'));

    // Body inválido -> 400 (bioma desconocido).
    rl.resetRateLimitForTest();
    res = mockRes();
    await handler(mockReq({ body: { prompt: 'algo válido', biomeId: 'MARTE' } }), res);
    mark('R2', assert(res.statusCode === 400, 'bioma inválido responde 400'));

    // Generador que devuelve basura total -> el sanitizer salva con defaults -> 200.
    mod.setSpeciesGeneratorForTest(async () => ({ nada: true }));
    rl.resetRateLimitForTest();
    res = mockRes();
    await handler(mockReq({ body: { prompt: 'descripción mínima', biomeId: 'ARID_CAVE' } }), res);
    mark('R2', assert(res.statusCode === 200 && res.json.species, 'salida basura -> 200 con defaults seguros'));

    mod.resetSpeciesGeneratorForTest();
  }

  // ---------------------------------------------------------------
  // R3 — Resiliencia (503 sin key ni mock) + rate limit (429)
  // ---------------------------------------------------------------
  section('R3', 'Resiliencia y Rate Limit del endpoint IA');
  {
    mod.resetSpeciesGeneratorForTest();
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    rl.resetRateLimitForTest();

    let res = mockRes();
    await handler(mockReq({ body: { prompt: 'sin generador ni key', biomeId: 'FOREST' } }), res);
    console.log(`  POST sin key ni mock -> ${res.statusCode} ${JSON.stringify(res.json)}`);
    mark('R3', assert(res.statusCode === 503, 'sin key ni mock responde 503'));
    mark('R3', assert(res.json && res.json.error === 'Generador IA no configurado', '503 con mensaje claro'));

    // Rate limit: 6 req/min. El 7º -> 429.
    mod.setSpeciesGeneratorForTest(async ({ biomeId }) => goodRaw(biomeId));
    rl.resetRateLimitForTest();
    const codes = [];
    for (let i = 0; i < 8; i++) {
      const r = mockRes();
      await handler(mockReq({ headers: { 'x-forwarded-for': '198.51.100.5' }, body: { prompt: `gen-${i}`, biomeId: 'FOREST' } }), r);
      codes.push(r.statusCode);
    }
    console.log(`  rate limit (8 POST) -> ${codes.join(',')}`);
    mark('R3', assert(codes.slice(0, 6).every((c) => c === 200), 'primeras 6 generaciones responden 200'));
    mark('R3', assert(codes.includes(429), 'al superar 6/min responde 429'));

    // Método no permitido -> 405.
    rl.resetRateLimitForTest();
    res = mockRes();
    await handler(mockReq({ method: 'GET' }), res);
    mark('R3', assert(res.statusCode === 405, 'GET responde 405'));

    mod.resetSpeciesGeneratorForTest();
  }

  // ---------------------------------------------------------------
  // R4 — Especies custom en simulación y serialización
  // ---------------------------------------------------------------
  section('R4', 'Especies custom en simulación y serialización');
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

    appState.activeBiomeId = 'FOREST';
    sim.reset('FOREST');

    // Especie custom (como la devolvería el backend).
    const custom = {
      id: 'custom_abc123',
      biomeId: 'FOREST',
      label: 'Sauce IA',
      axiom: 'X',
      rules: { X: 'F[+X][-X]FX', F: 'FF' },
      maxDepth: 5,
      branchDepth: 5,
      rootDepth: 3,
      angle: 24,
      segmentLength: 9,
      branchProb: 0.6,
      minLight: 0.15,
      energyCost: 0.02,
      rootCost: 0.02,
      growthIntervalTicks: 1,
      segmentOpacity: 0.2,
      flowAlignment: 'none',
      terminal: 'leaf',
      colorStem: '#22c55e',
      colorLeaf: '#4ade80',
      colorRoot: '#f59e0b',
      colorTerminal: '#86efac'
    };

    // register + defaults seguros.
    const ok = w.Ecosystems.registerCustomSpecies('FOREST', custom);
    mark('R4', assert(ok === true, 'registerCustomSpecies devuelve true'));
    const stored = w.Ecosystems.getSpecies('custom_abc123');
    mark('R4', assert(stored && stored.branchDepth === stored.maxDepth, 'branchDepth = maxDepth tras registrar'));
    mark('R4', assert(stored && Array.isArray(stored.anchorSubstrates) && stored.anchorSubstrates.includes('SOIL'),
      'anchorSubstrates por bioma rellenado'));
    mark('R4', assert(stored && stored.isCustom === true, 'especie marcada isCustom'));

    // getSpeciesByBiome devuelve nativas (2) + custom.
    const list = w.Ecosystems.getSpeciesByBiome('FOREST');
    const ids = list.map((s) => s.id);
    mark('R4', assert(ids.includes('forest_pioneer') && ids.includes('forest_canopy'), 'incluye 2 especies nativas'));
    mark('R4', assert(ids.includes('custom_abc123'), 'incluye la especie custom'));

    // spawn + tick -> genera segmentos.
    const plant = sim.spawnPlant(480, 300, 'custom_abc123');
    mark('R4', assert(plant && plant.speciesId === 'custom_abc123', 'spawnPlant crea la planta custom'));
    for (let i = 0; i < 12; i++) sim.runTick(0.25);
    const segs = plant ? plant.segments.length : 0;
    console.log(`  segmentos tras 12 ticks: ${segs}`);
    mark('R4', assert(segs > 0, 'la especie custom genera segmentos en runTick'));

    // exportScene incluye la definición custom usada.
    const scene = sim.exportScene();
    mark('R4', assert(Array.isArray(scene.customSpecies) && scene.customSpecies.length === 1,
      'exportScene incluye customSpecies usadas'));
    mark('R4', assert(scene.customSpecies[0].id === 'custom_abc123', 'customSpecies con el id correcto'));

    // Round-trip: limpiar y reimportar.
    w.Ecosystems.clearCustomSpecies();
    mark('R4', assert(!w.Ecosystems.getSpecies('custom_abc123'), 'clearCustomSpecies elimina la especie'));

    const imported = sim.importScene(scene);
    mark('R4', assert(imported === true, 'importScene reconstruye la escena'));
    mark('R4', assert(Boolean(w.Ecosystems.getSpecies('custom_abc123')),
      'importScene re-registra la especie custom'));
    const reList = w.Ecosystems.getSpeciesByBiome('FOREST').map((s) => s.id);
    mark('R4', assert(reList.includes('custom_abc123'), 'especie custom aparece en getSpeciesByBiome tras importar'));
    const rePlant = sim.plants.find((p) => p.speciesId === 'custom_abc123');
    mark('R4', assert(Boolean(rePlant), 'la planta custom se vuelve a sembrar tras importScene'));
  }

  // ---------------------------------------------------------------
  // R5 — ApiClient.generateSpecies (mensajes en español) + UI modal/sonda
  // ---------------------------------------------------------------
  section('R5', 'ApiClient IA + UIManager modal y sonda');
  {
    const { bootSimWorld } = require('./harness.cjs');
    const w = bootSimWorld();

    // ApiClient: degradación cuando no hay backend / IA.
    const api = new w.ApiClient('');
    let r = await api.generateSpecies({ prompt: 'algo', biomeId: 'FOREST' });
    mark('R5', assert(r && r.ok === false, 'generateSpecies offline degrada sin lanzar'));
    api.isAvailable = true; api.aiEnabled = false;
    r = await api.generateSpecies({ prompt: 'algo', biomeId: 'FOREST' });
    mark('R5', assert(r && r.ok === false && /no configurado/.test(r.error), 'aiEnabled=false -> mensaje claro'));

    // Mensajes por status en español.
    mark('R5', assert(api._messageForAiStatus(400).includes('válida'), 'mensaje 400 en español'));
    mark('R5', assert(api._messageForAiStatus(429).includes('Demasiadas'), 'mensaje 429 en español'));
    mark('R5', assert(api._messageForAiStatus(503).includes('no configurado'), 'mensaje 503 en español'));

    // checkHealth mapea aiSpecies -> aiEnabled.
    const api2 = new w.ApiClient('');
    api2._fetch = async () => ({ ok: true, status: 200, data: { ok: true, dbConfigured: true, features: { gallery: true, aiSpecies: true } } });
    await api2.checkHealth();
    mark('R5', assert(api2.aiEnabled === true, 'checkHealth guarda aiEnabled desde features.aiSpecies'));

    // UIManager: construye modal de IA + sonda sin errores.
    const appState = new w.AppState();
    const envGrid = new w.EnvironmentGrid();
    const lsystemEngine = new w.LSystemEngine();
    const turtleRenderer = new w.TurtleRenderer();
    const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer });
    const uiApi = new w.ApiClient('');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: uiApi });

    let built = true;
    try { ui.build(); } catch (e) { built = false; console.error('  build error:', e); }
    mark('R5', assert(built, 'UIManager.build() no lanza con IA habilitada'));
    mark('R5', assert(typeof ui._ensureAiModal === 'function', 'existe el constructor del modal de IA'));

    let modalOk = true;
    try {
      const overlay = ui._ensureAiModal();
      mark('R5', assert(overlay && overlay.id === 'ai-species-modal', 'modal con id ai-species-modal'));
      ui._refreshAiModalBiome();
      mark('R5', assert((ui.refs.aiChips.children || []).length === 3, '3 chips de inspiración'));
    } catch (e) { modalOk = false; console.error('  modal error:', e); }
    mark('R5', assert(modalOk, 'construir el modal de IA no lanza'));

    // refreshAiAvailability deshabilita el botón sin IA.
    uiApi.isAvailable = false; uiApi.aiEnabled = false;
    ui.refreshAiAvailability();
    mark('R5', assert(ui.refs.aiSpeciesBtn.disabled === true, 'botón IA deshabilitado sin backend/IA'));

    // Sonda: dentro y fuera del canvas.
    let probeOk = true;
    try {
      ui.updateProbe(100, 500); // dentro
      const inside = ui.refs.probeBody.innerHTML;
      ui.updateProbe(-10, 500); // fuera
      const outside = ui.refs.probeBody.innerHTML;
      mark('R5', assert(/Sustrato/.test(inside), 'sonda muestra Sustrato dentro del canvas'));
      mark('R5', assert(/cursor/.test(outside), 'sonda indica mover el cursor fuera del canvas'));
    } catch (e) { probeOk = false; console.error('  probe error:', e); }
    mark('R5', assert(probeOk, 'updateProbe no lanza'));
  }

  console.log('\n============================');
  console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
  console.log('Rúbrica IA:');
  for (const id of ['R2', 'R3', 'R4', 'R5']) console.log(`  ${id}: ${results[id] ? 'PASS' : 'FAIL'}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR fatal en suite:', e); process.exit(1); });
