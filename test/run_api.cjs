// Serverless API test suite (api/) using an injected in-memory SQL mock.
// Covers: GET/POST /api/terrariums, GET /api/terrariums/[id], rate limits, 503,
// captureThumbnail, ApiClient degradation, and Gallery modal DOM construction.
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

// --- Node http req/res mocks ---
function mockReq({ method = 'GET', url = '/', query, body, headers = {} } = {}) {
  const req = { method, url, query, body, headers, socket: { remoteAddress: '10.0.0.1' } };
  return req;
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

// --- Fake DB: tagged-template SQL executor backed by an in-memory array ---
function makeFakeDb() {
  const store = [];
  const shared = [];
  const exec = (strings, ...values) => {
    const sqlText = strings.join('?').replace(/\s+/g, ' ').trim().toUpperCase();
    // DDL: CREATE TABLE / CREATE INDEX -> no-op.
    if (sqlText.startsWith('CREATE')) return Promise.resolve([]);
    // INSERT INTO shared_scenes (...)
    if (sqlText.startsWith('INSERT INTO SHARED_SCENES')) {
      const [id, sceneHash, sceneJson, createdAt] = values;
      if (!shared.some((r) => r.scene_hash === sceneHash)) {
        shared.push({
          id,
          scene_hash: sceneHash,
          scene_data: typeof sceneJson === 'string' ? JSON.parse(sceneJson) : sceneJson,
          created_at: createdAt
        });
      }
      return Promise.resolve([]);
    }
    if (sqlText.includes('FROM SHARED_SCENES')) {
      if (sqlText.includes('WHERE SCENE_HASH =')) {
        const row = shared.find((r) => r.scene_hash === values[0]);
        return Promise.resolve(row ? [row] : []);
      }
      if (sqlText.includes('WHERE ID =')) {
        const row = shared.find((r) => r.id === values[0]);
        return Promise.resolve(row ? [row] : []);
      }
    }
    // INSERT INTO terrariums (...)
    if (sqlText.startsWith('INSERT INTO TERRARIUMS')) {
      const [id, title, author, biomeId, sceneJson, thumbnail, createdAt] = values;
      store.push({
        id, title, author, biome_id: biomeId,
        scene_data: typeof sceneJson === 'string' ? JSON.parse(sceneJson) : sceneJson,
        thumbnail: thumbnail ?? null, created_at: createdAt
      });
      return Promise.resolve([]);
    }
    // SELECT ... WHERE id = ?
    if (sqlText.includes('WHERE ID =')) {
      const id = values[0];
      const row = store.find((r) => r.id === id);
      return Promise.resolve(row ? [row] : []);
    }
    // SELECT ... WHERE biome_id = ? ORDER BY ... LIMIT ?
    if (sqlText.includes('WHERE BIOME_ID =')) {
      const biome = values[0];
      const limit = values[1];
      const rows = store.filter((r) => r.biome_id === biome)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
      return Promise.resolve(rows.map(stripScene));
    }
    // SELECT ... ORDER BY created_at DESC LIMIT ?
    if (sqlText.startsWith('SELECT')) {
      const limit = values[0];
      const rows = [...store].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, limit);
      return Promise.resolve(rows.map(stripScene));
    }
    return Promise.resolve([]);
  };
  const stripScene = (r) => ({
    id: r.id, title: r.title, author: r.author, biome_id: r.biome_id,
    thumbnail: r.thumbnail, created_at: r.created_at
  });
  return { exec, store };
}

function validScene(biomeId) {
  return { version: 1, biomeId, environment: {}, seeds: [{ x: 1, y: 2, speciesId: 'forest_pioneer' }], customSpecies: [] };
}

(async () => {
  const db = await import(pub('api/_lib/db.js'));
  const idxMod = await import(pub('api/terrariums/index.js'));
  const idMod = await import(pub('api/terrariums/[id].js'));
  const scenesMod = await import(pub('api/scenes.js'));
  const rl = await import(pub('api/_lib/rateLimit.js'));
  const handlerIndex = idxMod.default;
  const handlerId = idMod.default;
  const handlerScenes = scenesMod.default;

  // ---------------------------------------------------------------
  // R2 — CRUD endpoints + Zod validation (with mock DB)
  // ---------------------------------------------------------------
  section('R2', 'Endpoints CRUD y Validación Zod');
  {
    const fake = makeFakeDb();
    db.setSqlExecutorForTest(fake.exec);
    rl.resetRateLimitForTest();

    // Valid POST -> 201
    let res = mockRes();
    await handlerIndex(
      mockReq({ method: 'POST', body: { title: 'Mi Bosque', author: 'Ada', biomeId: 'FOREST', sceneData: validScene('FOREST') } }),
      res
    );
    console.log(`  POST válido -> ${res.statusCode} ${JSON.stringify(res.json)}`);
    mark('R2', assert(res.statusCode === 201, 'POST válido responde 201'));
    const createdId = res.json && res.json.id;
    mark('R2', assert(createdId && /^[A-Za-z0-9_-]{6,16}$/.test(createdId), 'POST devuelve id tipo nanoid'));
    mark('R2', assert(res.json.author === 'Ada', 'POST conserva autor'));

    // POST without author -> defaults to 'Anónimo'
    res = mockRes();
    await handlerIndex(
      mockReq({ method: 'POST', body: { title: 'Sin Autor', biomeId: 'ARID_CAVE', sceneData: validScene('ARID_CAVE') } }),
      res
    );
    mark('R2', assert(res.statusCode === 201 && res.json.author === 'Anónimo', 'POST sin autor usa "Anónimo"'));

    // Invalid POST (missing title) -> 400
    res = mockRes();
    await handlerIndex(
      mockReq({ method: 'POST', body: { biomeId: 'FOREST', sceneData: validScene('FOREST') } }),
      res
    );
    mark('R2', assert(res.statusCode === 400, 'POST sin título responde 400'));
    mark('R2', assert(Array.isArray(res.json.details), '400 incluye detalles de validación'));

    // POST with oversized sceneData (> 35 KB) -> 400
    const bigScene = validScene('FOREST');
    bigScene.environment = { blob: 'x'.repeat(40 * 1024) };
    res = mockRes();
    await handlerIndex(
      mockReq({ method: 'POST', body: { title: 'Gigante', biomeId: 'FOREST', sceneData: bigScene } }),
      res
    );
    mark('R2', assert(res.statusCode === 400, 'POST con sceneData > 35KB responde 400'));

    // POST with malformed thumbnail URL -> 400
    res = mockRes();
    await handlerIndex(
      mockReq({ method: 'POST', body: { title: 'ThumbMalo', biomeId: 'FOREST', sceneData: validScene('FOREST'), thumbnail: 'http://no-es-dataurl' } }),
      res
    );
    mark('R2', assert(res.statusCode === 400, 'POST con thumbnail inválido responde 400'));

    // Seed records across multiple biomes for GET filtering tests.
    for (const b of ['CORAL_REEF', 'CORAL_REEF', 'FOREST']) {
      const r = mockRes();
      await handlerIndex(mockReq({ method: 'POST', body: { title: `t-${b}`, author: 'x', biomeId: b, sceneData: validScene(b) } }), r);
    }

    // GET all terrariums
    res = mockRes();
    await handlerIndex(mockReq({ method: 'GET', url: '/api/terrariums' }), res);
    mark('R2', assert(res.statusCode === 200 && Array.isArray(res.json.items), 'GET responde 200 con items[]'));
    mark('R2', assert(res.json.items.every((it) => it.sceneData === undefined), 'GET no incluye scene_data (columnas ligeras)'));

    // GET filtered by biome
    res = mockRes();
    await handlerIndex(mockReq({ method: 'GET', url: '/api/terrariums?biome=CORAL_REEF' }), res);
    const allReef = res.json.items.every((it) => it.biomeId === 'CORAL_REEF');
    console.log(`  GET ?biome=CORAL_REEF -> ${res.json.items.length} items, todos reef=${allReef}`);
    mark('R2', assert(res.statusCode === 200 && allReef && res.json.items.length >= 2, 'GET filtra por bioma'));

    // GET by id -> 200
    res = mockRes();
    await handlerId(mockReq({ method: 'GET', url: `/api/terrariums/${createdId}`, query: { id: createdId } }), res);
    mark('R2', assert(res.statusCode === 200 && res.json.id === createdId, 'GET /:id devuelve 200'));
    mark('R2', assert(res.json.sceneData && res.json.sceneData.version === 1, 'GET /:id incluye sceneData completo'));
    mark('R2', assert(res.json.biomeId === 'FOREST', 'GET /:id mapea biome_id -> biomeId'));

    // GET by non-existent id -> 404
    res = mockRes();
    await handlerId(mockReq({ method: 'GET', query: { id: 'noExiste01' } }), res);
    mark('R2', assert(res.statusCode === 404, 'GET /:id inexistente responde 404'));

    // GET by malformed id -> 400
    res = mockRes();
    await handlerId(mockReq({ method: 'GET', query: { id: 'ab' } }), res);
    mark('R2', assert(res.statusCode === 400, 'GET /:id con formato inválido responde 400'));

    db.resetDbForTest();
  }

  // ---------------------------------------------------------------
  // R3 — Resilience (503 without DB) + rate limit (429)
  // ---------------------------------------------------------------
  section('R3', 'Resiliencia y Rate Limit');
  {
    // No mock and no DATABASE_URL -> controlled 503 without crashing.
    db.resetDbForTest();
    delete process.env.DATABASE_URL;
    rl.resetRateLimitForTest();

    let res = mockRes();
    await handlerIndex(mockReq({ method: 'GET', url: '/api/terrariums' }), res);
    console.log(`  GET sin DB -> ${res.statusCode} ${JSON.stringify(res.json)}`);
    mark('R3', assert(res.statusCode === 503, 'GET sin DB responde 503'));
    mark('R3', assert(res.json && res.json.error === 'Base de datos no configurada', '503 con mensaje claro'));

    res = mockRes();
    await handlerId(mockReq({ method: 'GET', query: { id: 'abcdef12' } }), res);
    mark('R3', assert(res.statusCode === 503, 'GET /:id sin DB responde 503'));

    // Rate limit: with mock DB, the 11th POST within 60s -> 429.
    const fake = makeFakeDb();
    db.setSqlExecutorForTest(fake.exec);
    rl.resetRateLimitForTest();
    let got429 = false;
    let codes = [];
    for (let i = 0; i < 12; i++) {
      const r = mockRes();
      await handlerIndex(
        mockReq({ method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: { title: `rl-${i}`, biomeId: 'FOREST', sceneData: validScene('FOREST') } }),
        r
      );
      codes.push(r.statusCode);
      if (r.statusCode === 429) got429 = true;
    }
    console.log(`  rate limit (12 POST) -> ${codes.join(',')}`);
    mark('R3', assert(codes.slice(0, 10).every((c) => c === 201), 'primeros 10 POST responden 201'));
    mark('R3', assert(got429, 'al superar la cuota (10/min) responde 429'));

    db.resetDbForTest();
  }

  // ---------------------------------------------------------------
  // R4 — captureThumbnail without DOM + ApiClient (status mapping & degradation)
  // ---------------------------------------------------------------
  section('R4', 'Miniaturas y ApiClient');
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

    // Harness supplies a minimal document stub without a real '#canvas-root canvas'.
    const thumb = sim.captureThumbnail();
    console.log(`  captureThumbnail (sin canvas) -> ${thumb}`);
    mark('R4', assert(thumb === null, 'captureThumbnail devuelve null sin canvas (sin crash)'));

    // ApiClient: offline state degrades cleanly without throwing.
    const api = new w.ApiClient('');
    mark('R4', assert(api.isAvailable === false && api.dbConfigured === false, 'ApiClient arranca offline'));
    const list = await api.listTerrariums('FOREST');
    mark('R4', assert(list && list.ok === false && Array.isArray(list.items), 'listTerrariums offline -> items[] vacío sin error'));
    const get = await api.getTerrarium('abcdef');
    mark('R4', assert(get && get.ok === false, 'getTerrarium offline degrada'));
    const save = await api.saveTerrarium({ title: 'x', biomeId: 'FOREST', sceneData: {} });
    mark('R4', assert(save && save.ok === false, 'saveTerrarium offline degrada'));

    // HTTP status error message mapping (user-facing Spanish strings).
    mark('R4', assert(api._messageForStatus(404) === 'Terrario no encontrado.', 'mensaje 404 en español'));
    mark('R4', assert(api._messageForStatus(429).includes('Demasiadas'), 'mensaje 429 en español'));
    mark('R4', assert(api._messageForStatus(503).includes('Base de datos'), 'mensaje 503 en español'));
    mark('R4', assert(api._messageForStatus(400) === 'Datos inválidos.', 'mensaje 400 en español'));

    // ApiClient: createSharedScene / getSharedScene offline degrade cleanly.
    const shareRes = await api.createSharedScene(validScene('FOREST'));
    mark('R4', assert(shareRes && shareRes.ok === false && shareRes.unavailable === true, 'createSharedScene offline degrada'));
    const fetchShareRes = await api.getSharedScene('AbCd1234');
    mark('R4', assert(fetchShareRes && fetchShareRes.ok === false, 'getSharedScene offline degrada'));
  }

  // /api/scenes endpoint (short ?s= links + deduplication + 503 + rate limit)
  section('R5', 'Enlaces cortos /api/scenes y Modal de Galería');
  {
    const fake = makeFakeDb();
    db.setSqlExecutorForTest(fake.exec);
    rl.resetRateLimitForTest();

    let sRes = mockRes();
    await handlerScenes(mockReq({ method: 'POST', body: { sceneData: validScene('FOREST') } }), sRes);
    const shortId = sRes.json && sRes.json.id;
    mark('R5', assert(sRes.statusCode === 201 && /^[A-Za-z0-9_-]{8}$/.test(shortId),
      `POST /api/scenes crea id corto (${shortId})`));

    // Identical scene returns the same ID without duplicating row.
    sRes = mockRes();
    await handlerScenes(mockReq({ method: 'POST', body: { sceneData: validScene('FOREST') } }), sRes);
    mark('R5', assert(sRes.statusCode === 200 && sRes.json.id === shortId && sRes.json.deduplicated === true,
      'POST /api/scenes deduplica escenas idénticas'));

    // GET /api/scenes?id=<shortId>
    sRes = mockRes();
    await handlerScenes(mockReq({ method: 'GET', url: `/api/scenes?id=${shortId}`, query: { id: shortId } }), sRes);
    mark('R5', assert(sRes.statusCode === 200 && sRes.json.sceneData.biomeId === 'FOREST',
      'GET /api/scenes?id= devuelve sceneData'));

    // Missing ID -> 404; invalid ID -> 400.
    sRes = mockRes();
    await handlerScenes(mockReq({ method: 'GET', url: '/api/scenes?id=NoExiste9', query: { id: 'NoExiste9' } }), sRes);
    mark('R5', assert(sRes.statusCode === 404, 'GET /api/scenes?id= inexistente -> 404'));
    sRes = mockRes();
    await handlerScenes(mockReq({ method: 'GET', url: '/api/scenes?id=!!', query: { id: '!!' } }), sRes);
    mark('R5', assert(sRes.statusCode === 400, 'GET /api/scenes?id= inválido -> 400'));

    // No DB -> 503
    db.resetDbForTest();
    sRes = mockRes();
    await handlerScenes(mockReq({ method: 'POST', body: { sceneData: validScene('FOREST') } }), sRes);
    mark('R5', assert(sRes.statusCode === 503, 'POST /api/scenes sin DB -> 503'));
  }

  // ---------------------------------------------------------------
  // R5 — Gallery modal constructs without errors
  // ---------------------------------------------------------------
  {
    const { bootSimWorld } = require('./harness.cjs');
    const w = bootSimWorld();
    const appState = new w.AppState();
    const envGrid = new w.EnvironmentGrid();
    const lsystemEngine = new w.LSystemEngine();
    const turtleRenderer = new w.TurtleRenderer();
    const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer });
    const api = new w.ApiClient('');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: api });

    let built = true;
    try { ui.build(); } catch (e) { built = false; console.error('  build error:', e); }
    mark('R5', assert(built, 'UIManager.build() no lanza'));
    mark('R5', assert(typeof ui._ensureGalleryModal === 'function', 'existe el constructor del modal'));

    let modalOk = true;
    try {
      const overlay = ui._ensureGalleryModal();
      mark('R5', assert(overlay && overlay.id === 'gallery-modal', 'el modal tiene id gallery-modal'));
      mark('R5', assert(Boolean(ui.refs.galleryTabs && ui.refs.galleryTabs.explore && ui.refs.galleryTabs.publish && ui.refs.galleryTabs.share),
        'modal de galería expone las 3 pestañas unificadas'));
      ui.apiClient.isAvailable = true;
      ui.apiClient.dbConfigured = true;
      ui._switchGalleryView('publish'); // exercises captureThumbnail + publish form
      ui._switchGalleryView('share');   // exercises consolidated Share & Export hub
      ui._switchGalleryView('explore'); // exercises listTerrariums + empty state
    } catch (e) { modalOk = false; console.error('  modal error:', e); }
    mark('R5', assert(modalOk, 'construir/alternar vistas del modal no lanza'));

    // refreshGalleryAvailability disables legacy online tiles when offline,
    // while Option 6 launcher + modal always open cleanly with local/curated modes.
    api.isAvailable = false; api.dbConfigured = false;
    ui.refreshGalleryAvailability();
    mark('R5', assert(ui.refs.exploreBtn.disabled === true && ui.refs.publishBtn.disabled === true,
      'botones de galería en línea deshabilitados sin backend'));
    mark('R5', assert(Boolean(ui.refs.quickGalleryBtn) && !ui.refs.quickGalleryBtn.disabled,
      'opción 6 de galería en barra lateral permanece habilitada sin conexión'));

    ui._openGalleryModal('explore');
    mark('R5', assert(ui._isGalleryOpen(), 'el modal de galería se abre también en modo local/offline'));
    mark('R5', assert(ui._curatedGalleryItems().length === 3, 'expone los 3 ejemplos curados en galería offline'));

    // LocalStorage gallery save / filter / load with undo / delete
    const store = new Map();
    w.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); }
    };
    sim.spawnPlant(360, 560, 'forest_pioneer');
    const savedLocal = ui._saveToLocalGallery({ title: 'Bosque Local', author: 'Tester', thumbnail: null });
    mark('R5', assert(savedLocal.ok && ui._readLocalGallery().length === 1, 'guardado local en localStorage funciona'));
    ui._exploreSearch = 'Bosque';
    const filteredLocal = ui._filterAndSortItems(ui._readLocalGallery(), 'local');
    mark('R5', assert(filteredLocal.length === 1, 'búsqueda filtra guardados locales por título'));
    ui._exploreSearch = '';

    // Load curated scene + undo restores prior plant count
    const beforeUndoCount = sim.plants.length;
    const curated = ui._curatedGalleryItems()[1]; // reef_current (CORAL_REEF)
    ui._loadExampleTerrarium(curated);
    mark('R5', assert(appState.activeBiomeId === 'CORAL_REEF' && !ui._isGalleryOpen(),
      'cargar ejemplo desde galería cambia bioma y cierra modal'));
    const toastAct = ui.refs.toastEl.children && ui.refs.toastEl.children[1];
    mark('R5', assert(Boolean(toastAct && toastAct.textContent === 'Deshacer'),
      'toast ofrece acción Deshacer tras cargar escena'));
    const deletedLocal = ui._deleteFromLocalGallery(savedLocal.item.id);
    mark('R5', assert(Boolean(deletedLocal) && ui._readLocalGallery().length === 0,
      'eliminar guardado local limpia el registro'));

    // 2.4:1 captureThumbnail aspect check using a mock canvas
    let capturedDims = null;
    w.document.querySelector = () => ({ width: 1440, height: 600 });
    const origCreateEl = w.document.createElement;
    w.document.createElement = (tag) => {
      if (tag === 'canvas') {
        const c = {
          width: 0, height: 0,
          getContext: () => ({ imageSmoothingEnabled: true, drawImage: () => {} }),
          toDataURL: (mime) => {
            capturedDims = { w: c.width, h: c.height };
            return mime === 'image/webp' ? 'data:image/webp;base64,AA==' : 'data:image/jpeg;base64,AA==';
          }
        };
        return c;
      }
      return origCreateEl(tag);
    };
    const thumb24 = sim.captureThumbnail();
    w.document.createElement = origCreateEl;
    w.document.querySelector = () => null;
    mark('R5', assert(Boolean(thumb24) && capturedDims && capturedDims.w === 336 && capturedDims.h === 140,
      'captureThumbnail usa proporción 2.4:1 exacta (336x140)'));
  }

  // ---------------------------------------------------------------
  console.log('\n============================');
  console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
  console.log('Rúbrica API:');
  for (const id of ['R2', 'R3', 'R4', 'R5']) console.log(`  ${id}: ${results[id] ? 'PASS' : 'FAIL'}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR fatal en suite:', e); process.exit(1); });
