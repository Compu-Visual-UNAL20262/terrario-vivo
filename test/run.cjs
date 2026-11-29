// Suite de verificación de la rúbrica (R2–R5) en Node, sin navegador.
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

/** Construye un SimulationEngine completo listo para simular headless. */
function makeEngine(biomeId) {
  const w = bootSimWorld();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  // Inyecta un layer mock para no depender de createGraphics del canvas real.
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
// R2 — Ramificación dual (tallo + raíz) para forest_canopy
// ---------------------------------------------------------------------------
section('R2', 'Ramificación Dual (Tallo + Raíz)');
{
  const { envGrid, sim } = makeEngine('FOREST');
  // Planta en el centro, sobre el suelo.
  const plant = sim.spawnPlant(480, 300, 'forest_canopy');
  assert(plant, 'forest_canopy se planta correctamente');
  runTicks(sim, 40);

  const surfaceY = (envGrid.rows - 12) * envGrid.cell; // y de la superficie en px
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
// R3 — Competencia por sombra y despertar al girar la luz
// ---------------------------------------------------------------------------
section('R3', 'Competencia por Sombra y Despertar');
{
  const { envGrid, sim, w } = makeEngine('FOREST');
  // Un dosel maduro proyecta sombra; un pionero justo a su lado (derecha).
  const canopy = sim.spawnPlant(470, 300, 'forest_canopy');
  runTicks(sim, 45); // deja crecer el dosel y acumular opacidad/sombra

  const pioneer = sim.spawnPlant(540, 300, 'forest_pioneer');
  // Fuerza sombra densa encima del pionero para la prueba determinista:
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

  // Girar el sol: la luz entra lateral y despeja la columna del pionero.
  // Limpiamos la opacidad artificial para simular que la sombra se desplaza.
  for (let cy = 0; cy < envGrid._surfaceRow(); cy++) {
    envGrid.cells[envGrid._idx(px, cy)].opacity = 0.0;
  }
  envGrid.setLightDirection(-0.6, 0.6); // sol inclinado => recomputeLight interno
  const lightAfter = envGrid.cells[envGrid._idx(px, envGrid._surfaceRow() - 2)].light;
  console.log(`  luz tras girar el sol = ${lightAfter.toFixed(3)}`);
  mark('R3', assert(lightAfter > lightUnder, 'recomputeLight desplaza la sombra (más luz)'));

  runTicks(sim, 3);
  const awake = pioneer.apices.some((a) => a.kind === 'shoot' && a.state === 'ACTIVE');
  mark('R3', assert(awake, 'el ápice dormante despierta al volver la luz'));
}

// ---------------------------------------------------------------------------
// R4 — Especialización de biomas: coral perpendicular + raíces de cactus
// ---------------------------------------------------------------------------
section('R4', 'Especialización de Biomas (Coral y Árido)');
{
  // Coral abanico perpendicular a la corriente.
  const { envGrid, sim } = makeEngine('CORAL_REEF');
  // Corriente horizontal fuerte (hacia la derecha) en todo el agua.
  const S = envGrid.cells[0].substrateType; // no usamos, solo claridad
  for (const c of envGrid.cells) {
    if (c.substrateType === 'WATER') { c.flowX = 1.0; c.flowY = 0.0; }
  }
  // Ancla el coral sobre el lecho (REEF) en una columna.
  const coral = sim.spawnPlant(480, 300, 'coral_fan');
  assert(coral, 'coral_fan se planta');
  runTicks(sim, 25);

  // Para flujo horizontal (fx=1,fy=0), la perpendicular hacia arriba es (0,-1):
  // los segmentos deben tener componente vertical dominante (|dy| > |dx|).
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

  // Cactus: fertilizar a un lado desvía las raíces hacia esa zona.
  const arid = makeEngine('ARID_CAVE');
  const cactus = arid.sim.spawnPlant(480, 300, 'arid_cactus');
  assert(cactus, 'arid_cactus se planta');
  const eg = arid.envGrid;
  const baseCx = Math.floor(cactus.x / eg.cell);
  const surfRow = eg._surfaceRow();
  // Fertiliza fuerte a la DERECHA de la base, bajo tierra.
  for (let cy = surfRow; cy < eg.rows; cy++) {
    for (let dx = 2; dx <= 5; dx++) {
      eg.cells[eg._idx(baseCx + dx, cy)].nutrients = 1.0;
    }
    // empobrece la izquierda para contraste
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
// R5 — Consistencia de métricas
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
