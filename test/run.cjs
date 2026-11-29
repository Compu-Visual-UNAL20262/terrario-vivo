// Headless verification suite (R2-R5) running in Node.js without a browser.
'use strict';

const { bootSimWorld, makeGraphics } = require('./harness.cjs');

let passed = 0;
let failed = 0;
const results = {};

function assert(cond, msg) {
  if (cond) { passed++; return true; }
  failed++;
  console.error('  ✗ ' + msg);
  return false;
}

function section(id, title) {
  console.log(`\n[${id}] ${title}`);
  results[id] = true;
}
function mark(id, ok) { if (!ok) results[id] = false; }

/** Builds a complete SimulationEngine instance ready for headless ticks. */
function makeEngine(biomeId) {
  const w = bootSimWorld();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  // Inject a mock graphics layer to avoid depending on a real p5 canvas.
  turtleRenderer.plantLayer = makeGraphics(960, 600);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem });
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);
  return { w, appState, envGrid, sim, turtleRenderer };
}

function runTicks(sim, n) {
  for (let i = 0; i < n; i++) sim.stepOnce();
}

// ---------------------------------------------------------------------------
// R2 — Dual branching (shoot + root) for forest_canopy
// ---------------------------------------------------------------------------
section('R2', 'Ramificación Dual (Tallo + Raíz)');
{
  const { envGrid, sim } = makeEngine('FOREST');
  // Plant in the center above soil.
  const plant = sim.spawnPlant(480, 300, 'forest_canopy');
  assert(plant, 'forest_canopy se planta correctamente');
  runTicks(sim, 40);

  const surfaceY = (envGrid.rows - 12) * envGrid.cell; // surface Y in pixels
  const aboveGround = plant.segments.filter((s) => !s.isRoot && s.y2 < surfaceY + 1).length;
  const rootsInSoil = plant.segments.filter((s) => s.isRoot && s.y2 >= surfaceY).length;
  const branchesUnderground = plant.segments.filter((s) => !s.isRoot && s.y2 > surfaceY + 2).length;
  const rootsInAir = plant.segments.filter((s) => s.isRoot && s.y2 < surfaceY - 2).length;

  console.log(`  arriba=${aboveGround} raíces=${rootsInSoil} ramaBajoTierra=${branchesUnderground} raízEnAire=${rootsInAir} total=${plant.segments.length}`);
  mark('R2', assert(aboveGround > 15, `> 15 segmentos aéreos (got ${aboveGround})`));
  mark('R2', assert(rootsInSoil >= 3, `>= 3 segmentos radiculares en suelo (got ${rootsInSoil})`));
  mark('R2', assert(branchesUnderground === 0, `ninguna rama cruza bajo tierra (got ${branchesUnderground})`));
  mark('R2', assert(rootsInAir === 0, `ninguna raíz sale al aire (got ${rootsInAir})`));
}

// ---------------------------------------------------------------------------
// R3 — Shade competition and reversible awakening on sun rotation
// ---------------------------------------------------------------------------
section('R3', 'Competencia por Sombra y Despertar');
{
  const { envGrid, sim, w } = makeEngine('FOREST');
  // A mature canopy casts shade; a pioneer fern is planted right beside it.
  const canopy = sim.spawnPlant(470, 300, 'forest_canopy');
  runTicks(sim, 45); // grow canopy and accumulate opacity/shade

  const pioneer = sim.spawnPlant(540, 300, 'forest_pioneer');
  // Force dense overhead shade on the pioneer column for deterministic testing:
  const px = Math.floor(540 / envGrid.cell);
  for (let cy = 0; cy < envGrid._surfaceRow(); cy++) {
    const c = envGrid.cells[envGrid._idx(px, cy)];
    c.opacity = 1.0;
  }
  envGrid.recomputeLight();
  const lightUnder = envGrid.cells[envGrid._idx(px, envGrid._surfaceRow() - 2)].light;
  console.log(`  luz bajo sombra = ${lightUnder.toFixed(3)} (minLight pionero = 0.22)`);
  mark('R3', assert(lightUnder < 0.22, `pionero recibe luz < minLight (got ${lightUnder.toFixed(3)})`));

  runTicks(sim, 6);
  const shootApexDormant = pioneer.apices.some((a) => a.kind === 'shoot' && a.state === 'DORMANT');
  mark('R3', assert(shootApexDormant, 'ápice aéreo del pionero quedó DORMANT por sombra'));

  // Rotate sun: angled light enters laterally and clears the pioneer column.
  // Clear artificial opacity to simulate the shadow shifting aside.
  for (let cy = 0; cy < envGrid._surfaceRow(); cy++) {
    envGrid.cells[envGrid._idx(px, cy)].opacity = 0.0;
  }
  envGrid.setLightDirection(-0.6, 0.6); // angled sun => triggers internal recomputeLight
  const lightAfter = envGrid.cells[envGrid._idx(px, envGrid._surfaceRow() - 2)].light;
  console.log(`  luz tras girar el sol = ${lightAfter.toFixed(3)}`);
  mark('R3', assert(lightAfter > lightUnder, 'recomputeLight desplaza la sombra (más luz)'));

  runTicks(sim, 3);
  const awake = pioneer.apices.some((a) => a.kind === 'shoot' && a.state === 'ACTIVE');
  mark('R3', assert(awake, 'el ápice dormante despierta al volver la luz'));
}

// ---------------------------------------------------------------------------
// R4 — Biome specialization: perpendicular coral + chemotropic cactus roots
// ---------------------------------------------------------------------------
section('R4', 'Especialización de Biomas (Coral y Árido)');
{
  // Sea fan coral perpendicular to marine current.
  const { envGrid, sim } = makeEngine('CORAL_REEF');
  // Apply strong rightward horizontal current across all WATER cells.
  const S = envGrid.cells[0].substrateType; // unused reference
  for (const c of envGrid.cells) {
    if (c.substrateType === 'WATER') { c.flowX = 1.0; c.flowY = 0.0; }
  }
  // Anchor coral onto the seabed (REEF).
  const coral = sim.spawnPlant(480, 300, 'coral_fan');
  assert(coral, 'coral_fan se planta');
  runTicks(sim, 25);

  // For horizontal flow (fx=1, fy=0), the upward normal is (0, -1):
  // segments should exhibit a dominant vertical component (|dy| >= |dx|).
  const shoots = coral.segments.filter((s) => !s.isRoot);
  let perpendicular = 0;
  for (const s of shoots) {
    const dx = Math.abs(s.x2 - s.x1);
    const dy = Math.abs(s.y2 - s.y1);
    if (dy >= dx) perpendicular++;
  }
  const ratio = shoots.length ? perpendicular / shoots.length : 0;
  console.log(`  coral: segmentos perpendiculares ${perpendicular}/${shoots.length} (${(ratio * 100).toFixed(0)}%)`);
  mark('R4', assert(shoots.length > 3, 'el coral generó segmentos'));
  mark('R4', assert(ratio >= 0.6, `mayoría perpendicular al flujo (got ${(ratio * 100).toFixed(0)}%)`));

  // Cactus: fertilizing one side steers roots toward the enriched zone.
  const arid = makeEngine('ARID_CAVE');
  const cactus = arid.sim.spawnPlant(480, 300, 'arid_cactus');
  assert(cactus, 'arid_cactus se planta');
  const eg = arid.envGrid;
  const baseCx = Math.floor(cactus.x / eg.cell);
  const surfRow = eg._surfaceRow();
  // Enrich soil heavily to the RIGHT of the cactus base underground.
  for (let cy = surfRow; cy < eg.rows; cy++) {
    for (let dx = 2; dx <= 5; dx++) {
      eg.cells[eg._idx(baseCx + dx, cy)].nutrients = 1.0;
    }
    // Deplete the left side for strong gradient contrast.
    for (let dx = 2; dx <= 5; dx++) {
      eg.cells[eg._idx(baseCx - dx, cy)].nutrients = 0.0;
    }
  }
  arid.appState.tropismStrength = 1.0;
  runTicks(arid.sim, 40);
  const roots = cactus.segments.filter((s) => s.isRoot);
  let dxSum = 0;
  for (const s of roots) dxSum += (s.x2 - cactus.x);
  console.log(`  cactus: ${roots.length} raíces, desplazamiento X medio = ${(roots.length ? dxSum / roots.length : 0).toFixed(2)}`);
  mark('R4', assert(roots.length >= 3, 'el cactus desarrolló raíces'));
  mark('R4', assert(dxSum > 0, 'las raíces se desvían hacia la zona fertilizada (derecha)'));
}

// ---------------------------------------------------------------------------
// R5 — Metrics consistency
// ---------------------------------------------------------------------------
section('R5', 'Consistencia de Métricas');
{
  const { sim } = makeEngine('FOREST');
  sim.spawnPlant(300, 300, 'forest_pioneer');
  sim.spawnPlant(600, 300, 'forest_canopy');
  runTicks(sim, 20);
  const m = sim.getMetrics();
  console.log(`  plantCount=${m.plantCount} growingCount=${m.growingCount} totalSegments=${m.totalSegments} lastTickStats=${JSON.stringify(m.lastTickStats)}`);
  mark('R5', assert(m.plantCount === 2, `plantCount == 2 (got ${m.plantCount})`));
  mark('R5', assert(m.totalSegments > 0, 'totalSegments > 0'));
  mark('R5', assert(!(m.plantCount === 0 && m.totalSegments > 0), 'no hay 0 plantas con segmentos'));
  mark('R5', assert(m.lastTickStats && typeof m.lastTickStats.accepted === 'number', 'lastTickStats expuesto en getMetrics()'));
  mark('R5', assert(m.growingCount <= m.plantCount, 'growingCount <= plantCount'));
}

// ---------------------------------------------------------------------------
console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
console.log('Rúbrica:');
for (const id of ['R2', 'R3', 'R4', 'R5']) {
  console.log(`  ${id}: ${results[id] ? 'PASS' : 'FAIL'}`);
}
process.exit(failed === 0 ? 0 : 1);
