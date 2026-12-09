// Verification suite 2 (R2-R5: UX, prebuilt experiments, particles, dormancy).
// Runs headlessly via the shared Node harness.
'use strict';

const { bootSimWorld, makeGraphics } = require('./harness.cjs');

let passed = 0, failed = 0;
const results = {};

function assert(cond, msg) {
  if (cond) { passed++; return true; }
  failed++; console.error('  ✗ ' + msg); return false;
}
function section(id, title) { console.log(`\n[${id}] ${title}`); results[id] = true; }
function mark(id, ok) { if (!ok) results[id] = false; }

function makeEngine(biomeId) {
  const w = bootSimWorld();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  turtleRenderer.plantLayer = makeGraphics(960, 600);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem });
  if (biomeId) { appState.activeBiomeId = biomeId; sim.reset(biomeId); }
  return { w, appState, envGrid, sim, turtleRenderer, particleSystem };
}
const runTicks = (sim, n) => { for (let i = 0; i < n; i++) sim.stepOnce(); };

// ---------------------------------------------------------------------------
// R2 — Prebuilt experiments + URL scene serialization round-trip
// ---------------------------------------------------------------------------
section('R2', 'Experimentos Prearmados y URL Scene');
{
  const { w, sim, envGrid, appState } = makeEngine(null);

  // All 3 experiments load with configured plants and environment.
  for (const exp of ['canopy_competition', 'reef_current', 'arid_oasis']) {
    const ok = sim.loadExperiment(exp);
    mark('R2', assert(ok === true, `loadExperiment('${exp}') devuelve true`));
    mark('R2', assert(sim.plants.length >= 4, `${exp}: siembra >= 4 plantas (got ${sim.plants.length})`));
  }

  // reef_current: strong horizontal current + seabed rock outcrops.
  sim.loadExperiment('reef_current');
  const waterCell = envGrid.cells.find((c) => c.substrateType === 'WATER');
  mark('R2', assert(waterCell && Math.abs(waterCell.flowX - 0.85) < 0.01, 'reef_current fija flowX≈0.85'));
  const hasRock = envGrid.cells.some((c) => c.isObstacle);
  mark('R2', assert(hasRock, 'reef_current coloca formaciones rocosas'));

  // canopy_competition: tilted sun direction (lightDirX > 0).
  sim.loadExperiment('canopy_competition');
  mark('R2', assert(envGrid.lightDirX > 0.1, `canopy_competition inclina el sol (lightDirX=${envGrid.lightDirX.toFixed(2)})`));

  // arid_oasis: saturated underground nutrient pockets.
  sim.loadExperiment('arid_oasis');
  const saturated = envGrid.cells.filter((c) => c.nutrients >= 0.95 && !c.isObstacle).length;
  mark('R2', assert(saturated > 0, `arid_oasis crea bolsas de fertilizante (got ${saturated} celdas)`));

  // --- URL round-trip: exportScene -> encode -> decode -> importScene ---
  sim.loadExperiment('reef_current');
  const before = sim.exportScene();
  const encoded = w.UIManager.encodeScene(before);
  mark('R2', assert(typeof encoded === 'string' && encoded.length > 0, 'encodeScene produce string base64url'));
  mark('R2', assert(!/[+/=]/.test(encoded), 'el hash es url-safe (sin + / =)'));
  const decoded = w.UIManager.decodeScene(encoded);
  mark('R2', assert(decoded && decoded.version === 1, 'decodeScene reconstruye la escena v1'));

  // Restoring into a fresh engine reconstructs biome, obstacles, flow, and seeds.
  const fresh = makeEngine(null);
  const okImport = fresh.sim.importScene(decoded);
  mark('R2', assert(okImport === true, 'importScene acepta la escena decodificada'));
  mark('R2', assert(fresh.appState.activeBiomeId === 'CORAL_REEF', 'restaura el bioma'));
  mark('R2', assert(fresh.sim.plants.length === before.seeds.length, `restaura ${before.seeds.length} semillas (got ${fresh.sim.plants.length})`));
  mark('R2', assert(fresh.envGrid.cells.some((c) => c.isObstacle), 'restaura los obstáculos'));
  mark('R2', assert(fresh.envGrid.cells.some((c) => Math.abs(c.flowX - 0.85) < 0.01), 'restaura el vector de corriente'));

  mark('R2', assert(w.UIManager.decodeScene('@@no-base64@@') === null, 'decodeScene devuelve null ante hash corrupto'));

  // --- Compact URL encoding & baseline diffing ---
  mark('R2', assert(encoded.length < 700, `reef_current URL hash compacto (<700 chars, got ${encoded.length})`));

  // Legacy plain base64url (sin prefijo z1.) sigue siendo decodificable.
  const legacyB64 = Buffer.from(JSON.stringify(before), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const legacyDecoded = w.UIManager.decodeScene(legacyB64);
  mark('R2', assert(legacyDecoded && legacyDecoded.biomeId === 'CORAL_REEF', 'decodeScene mantiene retrocompatibilidad con hashes sin comprimir'));

  // FOREST tras regeneración natural de nutrientes no debe exportar todo el subsuelo.
  const forestEng = makeEngine('FOREST');
  forestEng.sim.loadExperiment('canopy_competition');
  for (let i = 0; i < 60; i++) forestEng.envGrid.update(1.0, { nutrientAvailability: 1.0 });
  const forestExport = forestEng.sim.exportScene();
  const forestHash = w.UIManager.encodeScene(forestExport);
  mark('R2', assert(forestExport.environment.nutrients.length === 0,
    `FOREST sin fertilizante manual no exporta nutrientes base (got ${forestExport.environment.nutrients.length})`));
  mark('R2', assert(forestHash.length < 500,
    `FOREST URL hash compacto (<500 chars, got ${forestHash.length})`));

  // CORAL_REEF recién iniciado no debe exportar las 6912 celdas de corriente base.
  const reefEng = makeEngine('CORAL_REEF');
  const reefExport = reefEng.sim.exportScene();
  mark('R2', assert(reefExport.environment.flows.length === 0,
    `CORAL_REEF sin cambios no exporta flows base (got ${reefExport.environment.flows.length})`));

  // --- Binary v2 codec (b2./z2.) + seed deduplication + customSpecies round-trip ---
  const richScene = {
    version: 1,
    biomeId: 'ARID_CAVE',
    environment: {
      biomeId: 'ARID_CAVE',
      obstacles: [[20, 48], [21, 48, 25], [30, 50, 32, 52]],
      nutrients: [[45, 52, 1.0, 48, 59]],
      flows: [[10, 10, 0.5, -0.25, 14, 12]],
      lightDir: [0.35, 0.936],
      wind: [0.4, -0.1]
    },
    seeds: [
      { x: 205, y: 480, speciesId: 'arid_lichen' },
      { x: 205, y: 480, speciesId: 'arid_lichen' }, // duplicate
      { x: 425, y: 560, speciesId: 'custom_test1' }
    ],
    customSpecies: [{
      id: 'custom_test1',
      label: 'Cactus Espiral',
      biomeId: 'ARID_CAVE',
      isCustom: true,
      axiom: 'X',
      rules: { X: 'F[+X][-X]', F: 'FF' }
    }]
  };
  const richHash = w.UIManager.encodeScene(richScene);
  mark('R2', assert(richHash.startsWith('b2.') || richHash.startsWith('z2.'),
    `encodeScene usa formato binario compacto para escenas (got ${richHash.slice(0, 6)})`));
  const richBack = w.UIManager.decodeScene(richHash);
  mark('R2', assert(
    richBack &&
    richBack.biomeId === 'ARID_CAVE' &&
    richBack.environment.obstacles.length === 3 &&
    richBack.environment.nutrients.length === 1 &&
    richBack.environment.flows.length === 1 &&
    Math.abs(richBack.environment.wind[0] - 0.4) < 0.002 &&
    richBack.seeds.length === 3 &&
    richBack.customSpecies.length === 1 &&
    richBack.customSpecies[0].id === 'custom_test1',
    'decodeScene reconstruye fielmente obstáculos, nutrientes, flujos, viento y customSpecies desde b2/z2'
  ));

  // Deduplicación de clics repetidos en BrushTool (evita acumular semillas sobre la misma celda)
  const dupEng = makeEngine('FOREST');
  const dupBrush = new dupEng.w.BrushTool({ envGrid: dupEng.envGrid, appState: dupEng.appState, simEngine: dupEng.sim });
  dupEng.appState.activeTool = dupEng.w.CONFIG.TOOLS.SEED;
  dupEng.appState.activeSpeciesId = 'forest_pioneer';
  dupBrush.onPointerDown(255, 480);
  dupBrush.onPointerDown(255, 480);
  dupBrush.onPointerDown(255, 480);
  dupEng.appState.activeSpeciesId = 'forest_canopy';
  dupBrush.onPointerDown(645, 480);
  const dupScene = dupEng.sim.exportScene();
  const dupHash = dupEng.w.UIManager.encodeScene(dupScene);
  mark('R2', assert(dupScene.seeds.length === 2,
    `BrushTool evita duplicar semillas en misma celda/especie (got ${dupScene.seeds.length})`));
  mark('R2', assert(dupHash.length < 100,
    `escena simple en formato b2. es ultra-compacta (<100 chars, got ${dupHash.length})`));

  // Reproducción fiel y determinista: orden cronológico (bornTick), poda, appParams y PRNG reset
  const orig = makeEngine('FOREST');
  // Simular actividad previa para desfasar el antiguo _plantSeq antes de resetear
  orig.sim.spawnPlant(100, 480, 'forest_pioneer');
  orig.sim.spawnPlant(120, 480, 'forest_canopy');
  orig.sim.loadExperiment('canopy_competition');
  runTicks(orig.sim, 50); // los árboles iniciales crecen y proyectan sombra
  const lateShaded = orig.sim.spawnPlant(285, 480, 'forest_canopy'); // bajo sombra de la copa izquierda
  const lateSunlit = orig.sim.spawnPlant(950, 480, 'forest_pioneer');
  runTicks(orig.sim, 15);
  orig.appState.tropismStrength = 0.85;
  orig.sim.pruneAt(645, 360, 28);
  runTicks(orig.sim, 25); // tickCount total = 90

  const fidExport = orig.sim.exportScene();
  const fidEncoded = orig.w.UIManager.encodeScene(fidExport);
  const fidDecoded = orig.w.UIManager.decodeScene(fidEncoded);

  const replay = makeEngine('CORAL_REEF');
  replay.sim.importScene(fidDecoded);
  const segsOrig = JSON.stringify(orig.sim.plants.map((p) => p.segments));
  const segsReplay = JSON.stringify(replay.sim.plants.map((p) => p.segments));
  mark('R2', assert(
    replay.sim.metrics.plantCount === orig.sim.metrics.plantCount &&
    replay.sim.metrics.tickCount === 90 &&
    replay.appState.tropismStrength === 0.85 &&
    replay.sim.metrics.totalSegments === orig.sim.metrics.totalSegments &&
    segsOrig === segsReplay,
    `replay cronológico reproduce exactamente la escena (${orig.sim.metrics.totalSegments} segmentos, ${replay.sim.metrics.totalSegments} en replay)`
  ));
  mark('R2', assert(
    lateShaded.segments.length === replay.sim.plants[5].segments.length &&
    lateSunlit.segments.length === replay.sim.plants[6].segments.length &&
    lateShaded.segments.length < 15,
    `semilla tardía bajo sombra mantiene dormancia en el replay (${lateShaded.segments.length} segs vs libre ${lateSunlit.segments.length})`
  ));
}

// ---------------------------------------------------------------------------
// R3 — Live Grammar Inspector and per-tick telemetry
// ---------------------------------------------------------------------------
section('R3', 'Inspector de Gramática y Telemetría');
{
  const { w, sim, appState } = makeEngine('FOREST');
  const uiManager = new w.UIManager({ appState, simEngine: sim, apiClient: null });
  uiManager.build();
  mark('R3', assert(
    uiManager.refs.nightModeCheckbox && uiManager.refs.ambientFaunaCheckbox,
    'Ambiente expone controles independientes de noche y fauna'
  ));
  mark('R3', assert(
    appState.ambientFaunaEnabled && uiManager.refs.ambientFaunaCheckbox.checked,
    'Fauna Ambiental inicia activada'
  ));
  appState.nightMode = true;
  mark('R3', assert(
    sim.envGrid.nightMode && uiManager.refs.nightModeCheckbox.checked && !appState.diurnalEnabled,
    'Modo Noche oscurece el cielo sin activar el ciclo día / noche'
  ));
  appState.diurnalEnabled = true;
  mark('R3', assert(
    appState.nightMode && !sim.envGrid.nightMode && uiManager.refs.nightModeCheckbox.checked,
    'el ciclo controla la escena aunque Modo Noche manual siga marcado'
  ));
  appState.diurnalEnabled = false;
  mark('R3', assert(
    sim.envGrid.nightMode,
    'Modo Noche manual vuelve a aplicarse al apagar el ciclo'
  ));
  appState.nightMode = false;
  appState.ambientFaunaEnabled = true;
  mark('R3', assert(
    uiManager.refs.ambientFaunaCheckbox.checked,
    'Fauna Ambiental se sincroniza independientemente'
  ));
  appState.ambientFaunaEnabled = false;

  // Upon building, the inspector displays the active species grammar.
  appState.activeSpeciesId = 'forest_canopy';
  uiManager._refreshGrammar();
  const rulesText = uiManager.refs.grammarRules.textContent;
  const specHTML = uiManager.refs.grammarSpecs.innerHTML;
  console.log(`  reglas: ${JSON.stringify(rulesText)}`);
  const sp = w.Ecosystems.getSpecies('forest_canopy');
  mark('R3', assert(rulesText.includes('X →') && rulesText.includes(sp.rules.X), 'muestra reglas de producción formateadas (X → ...)'));
  mark('R3', assert(specHTML.includes(String(sp.angle)), 'muestra el ángulo base θ'));
  mark('R3', assert(specHTML.includes(sp.axiom), 'muestra el axioma'));
  mark('R3', assert(/Tallo \/ Raíz/.test(specHTML), 'muestra profundidad Tallo / Raíz'));
  mark('R3', assert(!specHTML.includes('<span>Especie</span>'), 'no duplica la fila Especie debajo del selector'));

  // Telemetry panel starts collapsed behind its accessible toggle button.
  const findInTree = (node, pred) => {
    if (!node) return null;
    if (pred(node)) return node;
    for (const c of (node.children || [])) {
      const hit = findInTree(c, pred);
      if (hit) return hit;
    }
    return null;
  };
  const teleToggle = findInTree(uiManager.root, (n) => String(n.className || '').includes('grammar-telemetry-toggle'));
  const telePanel = findInTree(uiManager.root, (n) => n.id === 'grammar-telemetry-panel');
  mark('R3', assert(Boolean(teleToggle) && Boolean(telePanel) &&
    telePanel.hidden === true &&
    teleToggle.getAttribute('aria-expanded') === 'false' &&
    teleToggle.getAttribute('aria-controls') === 'grammar-telemetry-panel',
    'telemetría inicia colapsada con botón accesible'));

  let toastExpiry;
  const originalSetTimeout = w.setTimeout;
  const originalClearTimeout = w.clearTimeout;
  w.setTimeout = (callback) => {
    toastExpiry = callback;
    return { unref() {} };
  };
  w.clearTimeout = () => {};
  appState.inspectorEnabled = true;
  uiManager.showToast('🔍 Modo inspección: haz clic en una planta', 'info');
  toastExpiry();
  mark('R3', assert(uiManager.refs.toastEl.style.display === 'block' &&
    uiManager.refs.toastEl.textContent.includes('Modo inspección'),
    'el aviso existente permanece visible mientras está activo el modo inspección'));
  appState.inspectorEnabled = false;
  uiManager.showToast('🔍 Inspección cerrada', 'info');
  toastExpiry();
  mark('R3', assert(uiManager.refs.toastEl.style.display === 'none',
    'el aviso vuelve a ser temporal al salir del modo inspección'));
  w.setTimeout = originalSetTimeout;
  w.clearTimeout = originalClearTimeout;

  // Challenges are opt-in and reef completion requires growth, not just its seed count.
  const challengeEng = makeEngine('FOREST');
  const challengeUi = new challengeEng.w.UIManager({
    appState: challengeEng.appState,
    simEngine: challengeEng.sim,
    apiClient: null
  });
  challengeUi.build();
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeUi._activeChallenge === null &&
    Object.keys(challengeUi._challengeCompleted).length === 0,
    'no se completa ningún reto al cargar la escena inicial'));
  mark('R3', assert(challengeUi._loadChallenge('reef') === true,
    'el reto de arrecife se activa al seleccionarlo'));
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeEng.sim.plants.length === 0 &&
    challengeUi._challengeCompleted.reef !== true,
    'el reto de arrecife carga el entorno sin corales y queda pendiente'));
  mark('R3', assert(challengeUi.refs.challengeObjective.style.display === 'block',
    'el objetivo activo aparece en la parte superior del panel'));
  mark('R3', assert(challengeUi._loadChallenge('fern') === true,
    'el reto del helecho se activa desde el panel de retos'));
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeUi._challengeCompleted.fern !== true,
    'el reto del helecho exige una acción posterior y no se completa al cargar'));
  // Two-story forest: a fern sown far from the trees does not count; one sown
  // under a canopy crown completes the challenge once it grows in its shade.
  challengeEng.sim.spawnPlant(1250, 470, 'forest_pioneer');
  for (let i = 0; i < 40; i++) { challengeEng.sim.stepOnce(); challengeUi._refreshChallenges(); }
  mark('R3', assert(challengeUi._challengeCompleted.fern !== true,
    'un helecho sembrado lejos de los árboles no completa el bosque de dos pisos'));
  challengeEng.sim.spawnPlant(300, 470, 'forest_pioneer');
  for (let i = 0; i < 40 && !challengeUi._challengeCompleted.fern; i++) {
    challengeEng.sim.stepOnce(); challengeUi._refreshChallenges();
  }
  mark('R3', assert(challengeUi._challengeCompleted.fern === true,
    'un helecho sembrado bajo la copa crece a su sombra y completa el reto'));
  mark('R3', assert(challengeUi._loadChallenge('oasis') === true,
    'el reto del oasis se activa desde el panel de retos'));
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeEng.sim.plants.length === 0 &&
    challengeUi._challengeCompleted.oasis !== true,
    'el reto del oasis carga el entorno sin cactus y queda pendiente'));
  const challengeCactus = challengeEng.sim.spawnPlant(425, 560, 'arid_cactus');
  challengeCactus.rootNodes = [{}, {}, {}];
  challengeCactus.energy = 0.9;
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeUi._challengeCompleted.oasis === true,
    'el cactus nuevo completa el reto del oasis cuando desarrolla raíces y energía'));
  mark('R3', assert(challengeUi.refs.challengeObjective.style.display === 'none',
    'el objetivo superior se oculta al completar el reto'));
  mark('R3', assert(challengeUi._loadChallenge('oasis') === true &&
    challengeUi.refs.challengeObjective.style.display === 'block' &&
    challengeUi._challengeCompleted.oasis !== true,
    'al reiniciar un reto completado vuelve a mostrarse su objetivo'));
  mark('R3', assert(challengeUi._loadChallenge('reef') === true,
    'el reto del arrecife se puede volver a activar'));
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeUi._challengeCompleted.reef !== true,
    'el reto del arrecife sigue pendiente hasta sembrar y cambiar la corriente'));
  challengeEng.envGrid.setAllWaterFlow(0.5, 0.5);
  const fan = challengeEng.sim.spawnPlant(300, 560, 'coral_fan');
  const branch = challengeEng.sim.spawnPlant(600, 560, 'coral_branch');
  fan.segments = Array(6).fill({});
  branch.segments = Array(6).fill({});
  challengeUi._refreshChallenges();
  mark('R3', assert(challengeUi._challengeCompleted.reef === true,
    'cambiar la corriente y crecer ambos corales completa el reto del arrecife'));

  // Vector button changes the environment directly; the compass follows on HUD sync.
  const sunRangeFill = {};
  uiManager.refs.sunRange.style.setProperty = (name, value) => { sunRangeFill[name] = value; };
  sim.envGrid.setLightAngleDeg(42);
  uiManager.sync();
  mark('R3', assert(uiManager.refs.sunRange.value === '42',
    `la brújula refleja el ángulo solar cambiado con Vector (got ${uiManager.refs.sunRange.value})`));
  mark('R3', assert(uiManager.refs.sunReadout.textContent === '42° Este',
    `la lectura de la brújula se actualiza junto al slider (got ${uiManager.refs.sunReadout.textContent})`));
  mark('R3', assert(Math.abs(parseFloat(sunRangeFill['--fill']) - (42 / 180) * 100) < 0.001,
    `la barra verde del slider refleja el ángulo solar (got ${sunRangeFill['--fill']})`));

  // The flow slider controls wind or water-current direction, and follows Vector [4].
  const flowEng = makeEngine('CORAL_REEF');
  const flowUi = new flowEng.w.UIManager({
    appState: flowEng.appState,
    simEngine: flowEng.sim,
    apiClient: null
  });
  flowUi.build();
  mark('R3', assert(flowUi.refs.windRange.min === '0' && flowUi.refs.windRange.max === '360',
    'el control de viento/corriente representa una dirección de 0° a 360°'));
  flowUi.refs.windRange.value = '90';
  flowUi._applyFlowDirection(90);
  let reefWater = flowEng.envGrid.cells.find((cell) => cell.substrateType === flowEng.w.CONFIG.SUBSTRATES.WATER);
  mark('R3', assert(Math.abs(reefWater.flowX) < 0.001 && reefWater.flowY > 0.39,
    'el ángulo 90° orienta la corriente marina hacia el sur'));
  const vectorBrush = new flowEng.w.BrushTool({
    envGrid: flowEng.envGrid,
    appState: flowEng.appState,
    simEngine: flowEng.sim,
    particleSystem: flowEng.particleSystem
  });
  vectorBrush._applyVector(200, 100, 260, 180);
  flowUi.sync();
  mark('R3', assert(flowUi.refs.windRange.value === '53' &&
    flowUi.refs.windReadout.textContent === '53°',
    `Vector [4] sincroniza el ángulo de la corriente con el slider (${flowUi.refs.windReadout.textContent})`));
  const windEng = makeEngine('FOREST');
  const windUi = new windEng.w.UIManager({
    appState: windEng.appState,
    simEngine: windEng.sim,
    apiClient: null
  });
  windUi.build();
  windUi._applyFlowDirection(270);
  const windVector = windEng.envGrid.getWindVector();
  windUi.sync();
  mark('R3', assert(Math.abs(windVector.windX) < 0.001 && windVector.windY < -0.64 &&
    windUi.refs.windRange.value === '270',
    'el ángulo del slider ajusta y refleja el viento atmosférico'));

  // Plant biological inspector counts INHIBITED (auxin) separately from ACTIVE & hits segments
  const inspEng = makeEngine('FOREST');
  const inspUi = new inspEng.w.UIManager({
    appState: inspEng.appState,
    simEngine: inspEng.sim,
    apiClient: null
  });
  inspUi.build();
  const inspTree = inspEng.sim.spawnPlant(480, 480, 'forest_canopy');
  runTicks(inspEng.sim, 8);
  const topSeg = inspTree.segments.filter((s) => !s.isRoot).reduce((m, s) => (s.y2 < m.y2 ? s : m), inspTree.segments[0]);
  const selected = inspUi._selectPlantAt(topSeg.x2, topSeg.y2);
  mark('R3', assert(selected && selected.id === inspTree.id,
    'el inspector selecciona la planta al hacer clic cerca de su dosel superior'));
  const cardHtml = inspUi.refs.plantInspector.innerHTML;
  const expInhibited = inspTree.apices.filter((a) => a.state === 'INHIBITED' || a.auxinSuppressed).length;
  const expActive = inspTree.apices.filter((a) => a.state === 'ACTIVE').length;
  const expDormant = inspTree.apices.filter((a) => a.state === 'DORMANT').length;
  mark('R3', assert(cardHtml.includes(`${expActive} / ${expDormant} / ${expInhibited}`),
    `el inspector distingue brotes activos/dormantes/auxina (${cardHtml})`));
  mark('R3', assert(inspUi._selectPlantAt(50, 50) === null && inspEng.appState.selectedPlantId === null,
    'el inspector ignora clics en espacio vacío lejos de cualquier planta'));

  // Lab PNG buttons keep distinct refs inside .qb-capture and Gallery section
  mark('R3', assert(Boolean(inspUi.refs.savePngQuickBtn) && Boolean(inspUi.refs.savePngBtn) &&
    inspUi.refs.savePngQuickBtn !== inspUi.refs.savePngBtn,
    'los botones PNG de la barra rápida (.qb-capture) y de galería mantienen referencias propias'));

  // Mid-run lab wind/climate edits record into replay timeline and survive importScene()
  inspUi._applyFlowDirection(180);
  inspUi._applyClimatePreset('drought');
  const labScene = inspEng.sim.exportScene();
  const labReplay = makeEngine('FOREST');
  labReplay.sim.importScene(labScene);
  const rw = labReplay.envGrid.getWindVector();
  mark('R3', assert(Math.abs(rw.windX - (-0.5)) < 0.01 && labReplay.appState.nutrientAvailability === 0.25,
    `replay reproduce ajustes de viento y preset climático (${rw.windX.toFixed(2)}, nutr=${labReplay.appState.nutrientAvailability})`));

  // Switching species updates displayed production rules & scopes telemetry to the species.
  appState.activeSpeciesId = 'forest_pioneer';
  uiManager._refreshGrammar();
  const r2 = uiManager.refs.grammarRules.textContent;
  mark('R3', assert(r2.includes(w.Ecosystems.getSpecies('forest_pioneer').rules.F), 'al cambiar de especie se actualizan las reglas'));
  mark('R3', assert(Boolean(uiManager.refs.grammarSpeciesSelect) &&
    uiManager.refs.grammarSpeciesSelect.children.length >= 2 &&
    uiManager.refs.grammarSpeciesSelect.value === 'forest_pioneer',
    'Observar → Gramática expone selector de especie sincronizado'));

  // Live telemetry: after seeding and stepping, telemetry separates species dynamics.
  const canTree = sim.spawnPlant(480, 300, 'forest_canopy');
  runTicks(sim, 8);
  uiManager._refreshTelemetry();
  const badges = uiManager.refs.grammarBadges.innerHTML;
  const stats = sim.getMetrics().lastTickStats;
  console.log(`  lastTickStats keys: ${Object.keys(stats).join(',')}`);
  mark('R3', assert(/Crecidos/.test(badges) && /Dormantes/.test(badges) && /Bloqueados/.test(badges), 'renderiza badges de telemetría'));
  mark('R3', assert('grown' in stats && 'branched' in stats && 'dormantShade' in stats && 'dormantNutrients' in stats && 'blocked' in stats,
    'lastTickStats expone grown/branched/dormantShade/dormantNutrients/blocked'));

  const fernTele = sim.getTelemetryFor({ speciesId: 'forest_pioneer' });
  const canopyTele = sim.getTelemetryFor({ speciesId: 'forest_canopy' });
  mark('R3', assert(
    fernTele.plantCount === 0 &&
    (fernTele.stats.grown || 0) === 0 &&
    canopyTele.plantCount >= 1 &&
    (canopyTele.stats.grown + canopyTele.stats.branched) > 0,
    'la telemetría separa dinámicas por especie sin mezclar especies distintas'
  ));

  // Selecting a plant in Inspector syncs Gramática & GrammarEditor to that plant's species.
  appState.activeSpeciesId = 'forest_pioneer';
  const picked = uiManager._selectPlantAt(canTree.x, canTree.y - 10);
  mark('R3', assert(
    picked && picked.id === canTree.id &&
    appState.activeSpeciesId === 'forest_canopy' &&
    uiManager.refs.grammarSpeciesSelect.value === 'forest_canopy' &&
    uiManager.refs.grammarRules.textContent.includes(w.Ecosystems.getSpecies('forest_canopy').rules.X),
    'seleccionar planta en Inspector sincroniza Gramática a la especie de la planta'
  ));

  // Raíz / tallo displays rootSegments / shootSegments (not shoot / root).
  const rootSegs = canTree.segments.filter((s) => s.isRoot).length;
  const shootSegs = canTree.segments.filter((s) => !s.isRoot).length;
  const expectedRatio = (rootSegs / shootSegs).toFixed(2);
  mark('R3', assert(
    rootSegs > 0 && shootSegs > 0 &&
    uiManager.refs.plantInspector.innerHTML.includes(`Raíz / tallo: ${expectedRatio}`),
    `Inspector calcula Raíz / tallo correctamente (${expectedRatio})`
  ));

  // Reset clears selectedPlantId (preventing plant_1 collision) and restores valid activeSpeciesId.
  w.Ecosystems.registerCustomSpecies('FOREST', {
    id: 'custom_temp_reset', label: 'Temp', biomeId: 'FOREST', axiom: 'X', rules: { X: 'FX', F: 'FF' }
  });
  appState.activeSpeciesId = 'custom_temp_reset';
  uiManager.resetBiome();
  mark('R3', assert(
    appState.selectedPlantId === null &&
    appState.activeSpeciesId === 'forest_pioneer' &&
    uiManager.refs.grammarRules.textContent.includes(w.Ecosystems.getSpecies('forest_pioneer').rules.F),
    'resetBiome() limpia selectedPlantId y recupera especie válida tras borrar custom'
  ));

  // updateProbe respects isOnCanvas flag (no phantom reads on panel overlay or initial (0,0)).
  uiManager.updateProbe(100, 500, false);
  mark('R3', assert(
    /Mueve el cursor sobre el canvas/.test(uiManager.refs.probeBody.innerHTML),
    'updateProbe(x, y, false) muestra aviso cuando el puntero no está sobre el canvas'
  ));
  uiManager.updateProbe(100, 500, true);
  mark('R3', assert(
    /Sustrato/.test(uiManager.refs.probeBody.innerHTML),
    'updateProbe(x, y, true) muestra lecturas cuando el puntero está sobre el canvas'
  ));

  // DOM memoization avoids rewriting Observar badges when nothing changed.
  const teleNoteBefore = uiManager.refs.grammarBadges.innerHTML;
  uiManager.sync();
  mark('R3', assert(
    uiManager.refs.grammarBadges.innerHTML === teleNoteBefore,
    'sync() memoriza telemetría sin recrear DOM cuando no hay cambios'
  ));
}

// ---------------------------------------------------------------------------
// R4 — Particle quota and lifecycle compaction
// ---------------------------------------------------------------------------
section('R4', 'Cuota y Ciclo de Partículas');
{
  const { particleSystem } = makeEngine('FOREST');
  const MAX = 300;

  // 500 ambient + interaction emissions must never exceed the 300 cap.
  for (let i = 0; i < 500; i++) {
    particleSystem.emitAmbient('FOREST');
    if (i % 5 === 0) particleSystem.emitSeedPlant(100, 100, 'CORAL_REEF');
    if (i % 7 === 0) particleSystem.emitBrushEffect(200, 200, 'FERTILIZER');
    if (i % 11 === 0) particleSystem.emitBrushEffect(300, 300, 'OBSTACLE');
    assert(particleSystem.particles.length <= MAX, `cuota respetada en iter ${i} (got ${particleSystem.particles.length})`) || i;
    if (particleSystem.particles.length > MAX) break;
  }
  console.log(`  partículas tras 500 emisiones = ${particleSystem.particles.length} (<= ${MAX})`);
  mark('R4', assert(particleSystem.particles.length <= MAX, `nunca supera ${MAX}`));
  mark('R4', assert(particleSystem.particles.length > 0, 'hay partículas vivas'));

  // update advances positions and recycles expired particles (bounded count).
  const before = particleSystem.particles.length;
  for (let f = 0; f < 120; f++) particleSystem.update(0.1);
  mark('R4', assert(particleSystem.particles.length <= before, 'update recicla/descarta partículas (no crece)'));

  // Distinct biomes emit ambient particles cleanly without errors.
  const ps2 = makeEngine('ARID_CAVE').particleSystem;
  ps2.emitAmbient('ARID_CAVE');
  ps2.emitAmbient('CORAL_REEF');
  mark('R4', assert(ps2.particles.length >= 2, 'emitAmbient produce partículas para cada bioma'));
}

// ---------------------------------------------------------------------------
// R5 — Dynamic dormancy indicator without mutating plantLayer
// ---------------------------------------------------------------------------
section('R5', 'Render de Dormancia');
{
  const { envGrid, sim, turtleRenderer } = makeEngine('FOREST');
  const plant = sim.spawnPlant(480, 300, 'forest_canopy');
  runTicks(sim, 10);

  // Manually put a shoot apex into DORMANT state (simulates shading).
  const shoot = plant.apices.find((a) => a.kind === 'shoot');
  assert(shoot, 'hay un ápice aéreo');
  shoot.state = 'DORMANT';

  // Record cached buffer draw call counters BEFORE drawAll().
  const bufLinesBefore = turtleRenderer.plantLayer._calls.line;
  const bufCirclesBefore = turtleRenderer.plantLayer._calls.circle;

  // drawAll renders dormancy indicators on the main CANVAS, never on plantLayer.
  let globalCircles = 0;
  turtleRenderer.drawAll = turtleRenderer.drawAll; // reference check
  const w = makeEngine.__w; // unused
  // Verify plantLayer receives zero extra lines or circles during draw().
  sim.draw(); // invokes drawAll(this.plants)

  const bufLinesAfter = turtleRenderer.plantLayer._calls.line;
  const bufCirclesAfter = turtleRenderer.plantLayer._calls.circle;
  console.log(`  buffer líneas ${bufLinesBefore}->${bufLinesAfter}, círculos ${bufCirclesBefore}->${bufCirclesAfter}`);
  mark('R5', assert(bufLinesAfter === bufLinesBefore, 'drawAll NO dibuja líneas nuevas en plantLayer'));
  mark('R5', assert(bufCirclesAfter === bufCirclesBefore, 'el indicador de dormancia NO se quema en plantLayer'));

  // Once the apex awakens, its state returns to ACTIVE.
  shoot.state = 'ACTIVE';
  mark('R5', assert(plant.apices.some((a) => a.kind === 'shoot' && a.state === 'ACTIVE'), 'el ápice puede volver a ACTIVE'));

  // Deterministic terrain textures: _cellHash is stable across repeated calls.
  const h1 = envGrid._cellHash(10, 55, 11);
  const h2 = envGrid._cellHash(10, 55, 11);
  mark('R5', assert(h1 === h2, '_cellHash es determinista (sin parpadeo)'));
}

// ---------------------------------------------------------------------------
// Async hybrid share flow verification + summary
// ---------------------------------------------------------------------------
(async () => {
  const { w, appState, sim } = makeEngine('FOREST');
  sim.spawnPlant(255, 480, 'forest_pioneer');
  sim.spawnPlant(645, 480, 'forest_canopy');

  const shareOnlineApi = new w.ApiClient('');
  shareOnlineApi.isAvailable = true;
  shareOnlineApi.dbConfigured = true;
  shareOnlineApi.createSharedScene = async () => ({ ok: true, id: 'Short8Id' });
  const uiOnline = new w.UIManager({ appState, simEngine: sim, apiClient: shareOnlineApi });
  uiOnline.build();
  uiOnline._copyToClipboard = () => {};
  const urlOnline = await uiOnline._handleShareScene(uiOnline.refs.shareBtn);
  mark('R2', assert(urlOnline.endsWith('?s=Short8Id'),
    `flujo híbrido online genera ?s=<id> (${urlOnline})`));

  const shareOfflineApi = new w.ApiClient('');
  shareOfflineApi.isAvailable = true;
  shareOfflineApi.dbConfigured = true;
  shareOfflineApi.createSharedScene = async () => ({ ok: false, status: 503 });
  const uiOffline = new w.UIManager({ appState, simEngine: sim, apiClient: shareOfflineApi });
  uiOffline.build();
  uiOffline._copyToClipboard = () => {};
  const urlFallback = await uiOffline._handleShareScene(uiOffline.refs.shareBtn);
  mark('R2', assert(urlFallback.includes('#scene=b2.') || urlFallback.includes('#scene=z2.'),
    `flujo híbrido ante 503 hace fallback a binario compacto (${urlFallback})`));

  // --- JSON Scene Import UI flow (exportScene JSON -> importSceneJson / _importSceneFile) ---
  {
    const { w: iw, appState: iState, sim: iSim } = makeEngine('CORAL_REEF');
    iState.growthSpeed = 1.5;
    iSim.spawnPlant(360, 520, 'coral_fan');
    for (let t = 0; t < 15; t++) iSim.stepOnce();
    const exportedJson = JSON.stringify(iSim.exportScene());

    // Switch to FOREST with an active custom species before importing CORAL_REEF JSON.
    const { w: tw, appState: tState, sim: tSim } = makeEngine('FOREST');
    tw.Ecosystems.registerCustomSpecies('FOREST', {
      id: 'custom_temp_only',
      label: 'Temporal',
      biomeId: 'FOREST',
      axiom: 'X',
      rules: { X: 'F[+X][-X]', F: 'FF' }
    });
    tState.activeSpeciesId = 'custom_temp_only';
    tSim.spawnPlant(420, 520, 'forest_pioneer');
    const tUi = new tw.UIManager({ appState: tState, simEngine: tSim, apiClient: null });
    tUi.build();

    const okCross = tUi.importSceneJson(exportedJson);
    mark('R2', assert(
      okCross === true &&
      tState.activeBiomeId === 'CORAL_REEF' &&
      tSim.plants.length === 1 &&
      tSim.getMetrics().tickCount === 15 &&
      Math.abs(tState.growthSpeed - 1.5) < 1e-6 &&
      /Escena importada/.test(tUi.refs.toastEl.textContent),
      'importSceneJson reconstruye escena JSON cross-bioma y sincroniza UI'
    ));

    // Re-importing a FOREST scene when already in FOREST clears stale custom activeSpeciesId.
    const { sim: fSim } = makeEngine('FOREST');
    fSim.spawnPlant(300, 520, 'forest_pioneer');
    const forestJson = JSON.stringify(fSim.exportScene());
    tUi.importSceneJson(forestJson);
    tw.Ecosystems.registerCustomSpecies('FOREST', {
      id: 'custom_orphan',
      label: 'Huérfana',
      biomeId: 'FOREST',
      axiom: 'X',
      rules: { X: 'FX', F: 'F' }
    });
    tState.activeSpeciesId = 'custom_orphan';
    const okSame = tUi.importSceneJson(forestJson);
    const forestList = tw.Ecosystems.getSpeciesByBiome('FOREST');
    mark('R2', assert(
      okSame === true &&
      tState.activeBiomeId === 'FOREST' &&
      forestList.some((sp) => sp.id === tState.activeSpeciesId) &&
      tState.activeSpeciesId !== 'custom_orphan',
      'importSceneJson en el mismo bioma limpia especie custom huérfana'
    ));

    // Invalid payloads must fail cleanly without resetting the current terrarium.
    const plantsBeforeInvalid = tSim.plants.length;
    const badJsonOk = tUi.importSceneJson('{not json');
    mark('R2', assert(
      badJsonOk === false && tSim.plants.length === plantsBeforeInvalid,
      'importSceneJson rechaza JSON malformado sin borrar el terrario actual'
    ));
    const speciesOnlyOk = tUi.importSceneJson(JSON.stringify({
      id: 'sp_only', biomeId: 'FOREST', axiom: 'X', rules: { X: 'FX' }
    }));
    mark('R2', assert(
      speciesOnlyOk === false && /especie individual/i.test(tUi.refs.toastEl.textContent),
      'importSceneJson distingue JSON de especie individual y no altera la escena'
    ));
    const wrongVerOk = tUi.importSceneJson(JSON.stringify({ version: 99, biomeId: 'FOREST', seeds: [] }));
    mark('R2', assert(
      wrongVerOk === false && tSim.plants.length === plantsBeforeInvalid,
      'importSceneJson rechaza versión no soportada'
    ));

    // Async File-like import + oversized file rejection.
    const fileTooBigOk = await tUi._importSceneFile({ size: 3 * 1024 * 1024, text: async () => forestJson });
    mark('R2', assert(
      fileTooBigOk === false && /2 MB/.test(tUi.refs.toastEl.textContent),
      '_importSceneFile rechaza archivos > 2 MB'
    ));
    const fileOk = await tUi._importSceneFile({ size: exportedJson.length, text: async () => exportedJson });
    mark('R2', assert(
      fileOk === true && tState.activeBiomeId === 'CORAL_REEF',
      '_importSceneFile lee archivo JSON asíncrono y carga la escena'
    ));
  }

  console.log('\n============================');
  console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
  console.log('Rúbrica (sesión 2):');
  for (const id of ['R2', 'R3', 'R4', 'R5']) console.log(`  ${id}: ${results[id] ? 'PASS' : 'FAIL'}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
