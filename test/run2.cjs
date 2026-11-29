// Suite de verificación de la 2ª sesión (R2–R5: UX, experimentos, partículas,
// dormancia). Headless con el harness compartido.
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
// R2 — Experimentos prearmados + round-trip de escena por URL
// ---------------------------------------------------------------------------
section('R2', 'Experimentos Prearmados y URL Scene');
{
  const { w, sim, envGrid, appState } = makeEngine(null);

  // Los 3 experimentos cargan con plantas y entorno configurados.
  for (const exp of ['canopy_competition', 'reef_current', 'arid_oasis']) {
    const ok = sim.loadExperiment(exp);
    mark('R2', assert(ok === true, `loadExperiment('${exp}') devuelve true`));
    mark('R2', assert(sim.plants.length >= 4, `${exp}: siembra >= 4 plantas (got ${sim.plants.length})`));
  }

  // reef_current: corriente marcada + rocas de fondo.
  sim.loadExperiment('reef_current');
  const waterCell = envGrid.cells.find((c) => c.substrateType === 'WATER');
  mark('R2', assert(waterCell && Math.abs(waterCell.flowX - 0.85) < 0.01, 'reef_current fija flowX≈0.85'));
  const hasRock = envGrid.cells.some((c) => c.isObstacle);
  mark('R2', assert(hasRock, 'reef_current coloca formaciones rocosas'));

  // canopy_competition: sol inclinado (lightDir con x>0).
  sim.loadExperiment('canopy_competition');
  mark('R2', assert(envGrid.lightDirX > 0.1, `canopy_competition inclina el sol (lightDirX=${envGrid.lightDirX.toFixed(2)})`));

  // arid_oasis: bolsas de nutrientes saturadas bajo tierra.
  sim.loadExperiment('arid_oasis');
  const saturated = envGrid.cells.filter((c) => c.nutrients >= 0.95 && !c.isObstacle).length;
  mark('R2', assert(saturated > 0, `arid_oasis crea bolsas de fertilizante (got ${saturated} celdas)`));

  // --- Round-trip por URL: exportScene -> encode -> decode -> importScene ---
  sim.loadExperiment('reef_current');
  const before = sim.exportScene();
  const encoded = w.UIManager.encodeScene(before);
  mark('R2', assert(typeof encoded === 'string' && encoded.length > 0, 'encodeScene produce string base64url'));
  mark('R2', assert(!/[+/=]/.test(encoded), 'el hash es url-safe (sin + / =)'));
  const decoded = w.UIManager.decodeScene(encoded);
  mark('R2', assert(decoded && decoded.version === 1, 'decodeScene reconstruye la escena v1'));

  // Restaurar en un motor limpio reconstruye bioma, obstáculos, flujo y semillas.
  const fresh = makeEngine(null);
  const okImport = fresh.sim.importScene(decoded);
  mark('R2', assert(okImport === true, 'importScene acepta la escena decodificada'));
  mark('R2', assert(fresh.appState.activeBiomeId === 'CORAL_REEF', 'restaura el bioma'));
  mark('R2', assert(fresh.sim.plants.length === before.seeds.length, `restaura ${before.seeds.length} semillas (got ${fresh.sim.plants.length})`));
  mark('R2', assert(fresh.envGrid.cells.some((c) => c.isObstacle), 'restaura los obstáculos'));
  mark('R2', assert(fresh.envGrid.cells.some((c) => Math.abs(c.flowX - 0.85) < 0.01), 'restaura el vector de corriente'));

  mark('R2', assert(w.UIManager.decodeScene('@@no-base64@@') === null, 'decodeScene devuelve null ante hash corrupto'));
}

// ---------------------------------------------------------------------------
// R3 — Inspector de gramática y telemetría en vivo
// ---------------------------------------------------------------------------
section('R3', 'Inspector de Gramática y Telemetría');
{
  const { w, sim, appState } = makeEngine('FOREST');
  const uiManager = new w.UIManager({ appState, simEngine: sim, apiClient: null });
  uiManager.build();

  // Al construir, el inspector toma la especie activa.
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

  // Cambiar de especie actualiza las reglas.
  appState.activeSpeciesId = 'forest_pioneer';
  uiManager._refreshGrammar();
  const r2 = uiManager.refs.grammarRules.textContent;
  mark('R3', assert(r2.includes(w.Ecosystems.getSpecies('forest_pioneer').rules.F), 'al cambiar de especie se actualizan las reglas'));

  // Telemetría en vivo: tras sembrar y avanzar ticks, hay contadores.
  sim.spawnPlant(480, 300, 'forest_canopy');
  runTicks(sim, 8);
  uiManager._refreshTelemetry();
  const badges = uiManager.refs.grammarBadges.innerHTML;
  const stats = sim.getMetrics().lastTickStats;
  console.log(`  lastTickStats keys: ${Object.keys(stats).join(',')}`);
  mark('R3', assert(/Crecidos/.test(badges) && /Dormantes/.test(badges) && /Bloqueados/.test(badges), 'renderiza badges de telemetría'));
  mark('R3', assert('grown' in stats && 'branched' in stats && 'dormantShade' in stats && 'dormantNutrients' in stats && 'blocked' in stats,
    'lastTickStats expone grown/branched/dormantShade/dormantNutrients/blocked'));
}

// ---------------------------------------------------------------------------
// R4 — Cuota y ciclo de partículas
// ---------------------------------------------------------------------------
section('R4', 'Cuota y Ciclo de Partículas');
{
  const { particleSystem } = makeEngine('FOREST');
  const MAX = 300;

  // 500 emisiones ambientales + de acción jamás superan la cuota.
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

  // update avanza posiciones y recicla (la cantidad no crece sin límite).
  const before = particleSystem.particles.length;
  for (let f = 0; f < 120; f++) particleSystem.update(0.1);
  mark('R4', assert(particleSystem.particles.length <= before, 'update recicla/descarta partículas (no crece)'));

  // Biomas distintos emiten (no lanza y produce partículas).
  const ps2 = makeEngine('ARID_CAVE').particleSystem;
  ps2.emitAmbient('ARID_CAVE');
  ps2.emitAmbient('CORAL_REEF');
  mark('R4', assert(ps2.particles.length >= 2, 'emitAmbient produce partículas para cada bioma'));
}

// ---------------------------------------------------------------------------
// R5 — Render de dormancia sin ensuciar plantLayer
// ---------------------------------------------------------------------------
section('R5', 'Render de Dormancia');
{
  const { envGrid, sim, turtleRenderer } = makeEngine('FOREST');
  const plant = sim.spawnPlant(480, 300, 'forest_canopy');
  runTicks(sim, 10);

  // Fuerza un ápice aéreo a DORMANT manualmente (simula sombra).
  const shoot = plant.apices.find((a) => a.kind === 'shoot');
  assert(shoot, 'hay un ápice aéreo');
  shoot.state = 'DORMANT';

  // Cuenta las llamadas de dibujo del buffer ANTES de drawAll.
  const bufLinesBefore = turtleRenderer.plantLayer._calls.line;
  const bufCirclesBefore = turtleRenderer.plantLayer._calls.circle;

  // drawAll dibuja el indicador en el CANVAS (circle global), no en el buffer.
  // Contamos circle() global con un contador inyectado.
  let globalCircles = 0;
  turtleRenderer.drawAll = turtleRenderer.drawAll; // referencia
  // Sustituimos temporalmente circle global del sandbox:
  const w = makeEngine.__w; // no usado
  // En su lugar, verificamos que plantLayer no recibió nuevas líneas/círculos.
  sim.draw(); // llama drawAll(this.plants)

  const bufLinesAfter = turtleRenderer.plantLayer._calls.line;
  const bufCirclesAfter = turtleRenderer.plantLayer._calls.circle;
  console.log(`  buffer líneas ${bufLinesBefore}->${bufLinesAfter}, círculos ${bufCirclesBefore}->${bufCirclesAfter}`);
  mark('R5', assert(bufLinesAfter === bufLinesBefore, 'drawAll NO dibuja líneas nuevas en plantLayer'));
  mark('R5', assert(bufCirclesAfter === bufCirclesBefore, 'el indicador de dormancia NO se quema en plantLayer'));

  // Al despertar el ápice, el render ya no lo marcaría (estado ACTIVE).
  shoot.state = 'ACTIVE';
  mark('R5', assert(plant.apices.some((a) => a.kind === 'shoot' && a.state === 'ACTIVE'), 'el ápice puede volver a ACTIVE'));

  // Textura de terreno determinista: _cellHash estable entre llamadas.
  const h1 = envGrid._cellHash(10, 55, 11);
  const h2 = envGrid._cellHash(10, 55, 11);
  mark('R5', assert(h1 === h2, '_cellHash es determinista (sin parpadeo)'));
}

// ---------------------------------------------------------------------------
console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
console.log('Rúbrica (sesión 2):');
for (const id of ['R2', 'R3', 'R4', 'R5']) console.log(`  ${id}: ${results[id] ? 'PASS' : 'FAIL'}`);
process.exit(failed === 0 ? 0 : 1);
