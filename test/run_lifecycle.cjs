// Lifecycle, Pruning Regrowth & Whole-Plant Uproot Regression Suite
// Covers:
//   [L1] Continuous root pumping & foliar regrowth after senescence
//   [L2] Natural decomposition of starved/exhausted leafless plants
//   [L3] Post-maturity pruning regrowth using full species grammar (past MAX_PLANT_AGE)
//   [L4] Whole-plant + root uprooting (Shift/right-click, bare stump cut, Inspector button)
//   [L5] Deterministic exportScene / encodeScene / decodeScene / importScene after uproot
'use strict';

const { bootSimWorld, makeGraphics } = require('./harness.cjs');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) { passed++; return true; }
  failed++;
  console.error('  ✗ ' + msg);
  return false;
}

function makeSim(biomeId = 'FOREST') {
  const w = bootSimWorld();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  turtleRenderer.plantLayer = makeGraphics(1440, 600);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem });
  const brush = new w.BrushTool({ envGrid, appState, simEngine: sim, particleSystem });
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);
  return { w, appState, envGrid, lsystemEngine, turtleRenderer, particleSystem, sim, brush };
}

console.log('\n[L1] Root pumping & foliar regrowth after senescence');
{
  const { w, sim, envGrid } = makeSim('FOREST');
  const tree = sim.spawnPlant(480, 480, 'forest_canopy');
  for (let i = 0; i < w.CONFIG.MAX_PLANT_AGE + 10; i++) sim.stepOnce();
  assert(!tree.growing, `forest_canopy matures cleanly past MAX_PLANT_AGE (growing=${tree.growing})`);

  // Ensure enough ticks pass so leaves age, turn orange/amber, and detach, then check regrowth.
  let maxDetached = 0;
  for (let i = 0; i < 80; i++) {
    sim.stepOnce();
    const d = tree.segments.filter((s) => !s.isRoot && s.leafBearing && s.leafDetached).length;
    if (d > maxDetached) maxDetached = d;
  }
  assert(maxDetached > 0, `mature tree drops senescent leaves (${maxDetached} detached)`);
  assert(tree.energy > 0.3, `mature roots sustain plant energy after maturity (${tree.energy.toFixed(2)})`);

  // Step through regrowth cooldown; sunlit segments with healthy root energy regrow leaves.
  for (let i = 0; i < 96; i++) sim.stepOnce();
  const regrownCount = tree.segments.filter((s) => !s.isRoot && s.leafBearing && (s.leafCycles || 0) >= 1).length;
  const attachedAfter = tree.segments.filter((s) => !s.isRoot && s.leafBearing && !s.leafDetached).length;
  const midCrownAttached = tree.segments.filter((s) => !s.isRoot && (s.depth === 5 || s.depth === 6) && !s.leafDetached).length;
  assert(tree.alive && regrownCount > 0 && attachedAfter > 0 && midCrownAttached > 10,
    `sunlit mature crown regrows fresh foliage across canopy (${regrownCount} regrown, ${attachedAfter} attached, midCrown=${midCrownAttached})`);
  const topLight = envGrid.getCellAt(tree.x, 320)?.light ?? 1;
  assert(topLight <= 1, 'canopy opacity remains valid after regrowth');
}

console.log('\n[L2] Natural decomposition of starved & chronically shaded plants');
{
  // L2a: Starved bare plant whose roots cannot replenish (e.g. arid/rock-blocked substrate) decomposes fast.
  const { sim, envGrid, appState } = makeSim('FOREST');
  appState.nutrientAvailability = 0;
  const fern = sim.spawnPlant(480, 480, 'forest_pioneer');
  for (let i = 0; i < 40; i++) sim.stepOnce();
  assert(fern.segments.length > 5, `fern grew before starvation (${fern.segments.length} segs)`);

  for (const c of envGrid.cells) {
    if (c.substrateType === 'SOIL' || c.substrateType === 'SAND') c.nutrients = 0;
  }
  // Rock-seal the root zone / cut off soil replenishment and exhaust plant energy.
  fern.rootNodes = [];
  fern.maxRootDepth = 0;
  fern.energy = 0.01;
  fern.growing = false;
  fern.apices = [];

  for (let i = 0; i < 280 && fern.alive; i++) sim.stepOnce();
  assert(!fern.alive && !sim.plants.includes(fern), 'starved bare plant decomposes and is removed');
  assert(sim.metrics.plantCount === 0 && sim.metrics.totalSegments === 0,
    `metrics clear after starvation decomposition (plants=${sim.metrics.plantCount}, segs=${sim.metrics.totalSegments})`);
  const baseSoil = envGrid.getCellAt(fern.x, fern.y + 10)?.nutrients ?? 0;
  assert(baseSoil > 0, `decomposed biomass returns nutrients to soil (${baseSoil.toFixed(4)})`);

  // L2b: Chronically shaded plant over fertile soil also decomposes after DECOMPOSE_CHRONIC_BARE_TICKS.
  const shadeSim = makeSim('FOREST');
  const under = shadeSim.sim.spawnPlant(480, 480, 'forest_pioneer');
  for (let i = 0; i < 40; i++) shadeSim.sim.stepOnce();
  // Two-row rock roof wider than the fern (413-538 px): no sunflecks or skylight at its edges.
  for (let cx = 38; cx <= 58; cx++) {
    shadeSim.envGrid.paintObstacle(cx, 29, true);
    shadeSim.envGrid.paintObstacle(cx, 30, true);
  }
  shadeSim.envGrid.recomputeLight();
  under.growing = false;
  under.apices = [];
  for (let i = 0; i < 920 && under.alive; i++) shadeSim.sim.stepOnce();
  assert(!under.alive && shadeSim.sim.plants.length === 0,
    'chronically shaded bare plant over soil eventually decomposes cleanly');
}

console.log('\n[L3] Post-maturity pruning regrowth with species grammar');
{
  const { w, sim } = makeSim('FOREST');
  const tree = sim.spawnPlant(480, 480, 'forest_canopy');
  // Advance strictly past CONFIG.MAX_PLANT_AGE (180).
  for (let i = 0; i < w.CONFIG.MAX_PLANT_AGE + 20; i++) sim.stepOnce();
  assert(tree.age >= w.CONFIG.MAX_PLANT_AGE || !tree.growing,
    `tree matured past MAX_PLANT_AGE (growing=${tree.growing})`);

  const shoots = tree.segments.filter((s) => !s.isRoot);
  const crown = shoots.reduce((m, s) => (s.y2 < m.y2 ? s : m), shoots[0]);
  const pruneRes = sim.pruneAt(crown.x2, crown.y2, 24);
  assert(pruneRes.cutSegments > 0 && tree.growing,
    `pruning old mature tree reactivates growth (${pruneRes.cutSegments} cut, growing=${tree.growing})`);

  const segsAfterCut = tree.segments.length;
  const hasRealGrammar = tree.apices.some((a) =>
    a.kind === 'shoot' && Array.isArray(a.ops) && a.ops.some((op) => op.op === 'X'));
  assert(hasRealGrammar, 'regrowth apices compile full species grammar (contains X meristem)');

  for (let i = 0; i < 36; i++) sim.stepOnce();
  const segsRegrown = tree.segments.length - segsAfterCut;
  assert(segsRegrown >= 4,
    `post-maturity pruned tree actually regrows multi-segment branches (+${segsRegrown} segments)`);
}

console.log('\n[L4] Whole-plant & root uprooting (Shift/right-click, stump click, Inspector)');
{
  // A: Shift / erase mode uproots full plant including collar and roots.
  const { w, appState, sim, brush } = makeSim('FOREST');
  const tree = sim.spawnPlant(480, 480, 'forest_canopy');
  for (let i = 0; i < 35; i++) sim.stepOnce();
  assert(tree.segments.some((s) => s.isRoot), 'tree developed underground roots');

  appState.activeTool = w.CONFIG.TOOLS.PRUNE;
  brush.onPointerDown(tree.x, tree.y, { erase: true });
  brush.onPointerUp(tree.x, tree.y);
  assert(!tree.alive && sim.plants.length === 0 && sim.metrics.totalSegments === 0,
    'PRUNE + erase (Shift/right-click) uproots entire plant including collar and roots');
  assert(brush.lastPruneResult && brush.lastPruneResult.uprootedCount === 1 && brush.lastPruneResult.freedNutrients > 0,
    `uproot returns nutrients (${brush.lastPruneResult?.freedNutrients?.toFixed(4)})`);

  // B: Cutting a bare stump (collar + roots only) with normal PRUNE uproots it cleanly.
  const stumpTree = sim.spawnPlant(600, 480, 'forest_canopy');
  for (let i = 0; i < 20; i++) sim.stepOnce();
  stumpTree.growing = false;
  stumpTree.apices = [];
  stumpTree.segments = stumpTree.segments.filter((s) =>
    s.isRoot || (s.x1 === stumpTree.x && s.y1 === stumpTree.y));
  assert(stumpTree.segments.length >= 2, 'bare stump retains collar + roots before second cut');
  const stumpRes = sim.pruneAt(stumpTree.x, stumpTree.y, 18);
  assert(stumpRes.uprootedCount === 1 && sim.plants.length === 0,
    'clicking a bare stump/root with normal PRUNE uproots it completely');

  // C: Plant Inspector shows foliage/state and Arrancar button uproots selected plant.
  const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
  ui.build();
  const inspTree = sim.spawnPlant(500, 480, 'forest_canopy');
  for (let i = 0; i < 25; i++) sim.stepOnce();
  ui._selectPlantAt(inspTree.x, inspTree.y - 20);
  const html = ui.refs.plantInspector.innerHTML;
  assert(html.includes('Estado:') && html.includes('Follaje:'),
    'plant inspector displays lifecycle phase and foliage counts');
  assert(ui.refs.inspectorUprootBtn && ui.refs.inspectorUprootBtn.style.display !== 'none',
    'inspector uproot button becomes visible when a plant is selected');
  // Simulate button click via recorded listener or direct simEngine.uprootPlant call.
  const upRes = sim.uprootPlant(inspTree);
  assert(upRes.uprooted && !inspTree.alive && sim.plants.length === 0,
    'uprootPlant removes plant and roots cleanly');
  let cursorErr = false;
  try {
    appState.activeTool = w.CONFIG.TOOLS.PRUNE;
    brush.drawCursor(400, 300, { erase: true });
  } catch { cursorErr = true; }
  assert(!cursorErr, 'PRUNE uproot reticle (erase=true) draws without errors');
}

console.log('\n[L5] Deterministic export/import replay after uproot');
{
  const { w, sim } = makeSim('FOREST');
  const treeA = sim.spawnPlant(360, 480, 'forest_canopy');
  for (let i = 0; i < 10; i++) sim.stepOnce();
  const treeB = sim.spawnPlant(760, 480, 'forest_canopy');
  for (let i = 0; i < 50; i++) sim.stepOnce();

  // Uproot plant #0 (treeA) mid-simulation; treeB (plant #1) survives.
  const up = sim.pruneAt(treeA.x, treeA.y, 20, { uproot: true });
  assert(up.uprootedCount === 1 && sim.plants.length === 1, 'treeA uprooted while treeB survives');
  for (let i = 0; i < 30; i++) sim.stepOnce();

  const exported = sim.exportScene();
  const encoded = w.UIManager.encodeScene(exported);
  const decoded = w.UIManager.decodeScene(encoded);

  const re = makeSim('FOREST');
  const ok = re.sim.importScene(decoded);
  assert(ok === true && re.sim.plants.length === 1,
    `replayed scene has exact surviving plant count (${re.sim.plants.length})`);
  assert(re.sim.plants[0].segments.length === treeB.segments.length &&
    Math.abs(re.sim.plants[0].x - treeB.x) < 1e-6,
    `replayed treeB preserves exact PRNG morphology (${re.sim.plants[0].segments.length} vs ${treeB.segments.length})`);
}

console.log('\n[L6] Climate visual & mechanical presets + senescence sway tint');
{
  const { w, appState, envGrid, particleSystem, turtleRenderer, sim } = makeSim('FOREST');
  const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
  ui.build();

  // Rain preset: state, particles, toggle off
  ui._applyClimatePreset('rain');
  assert(appState.activeClimate === 'rain' && envGrid.getWeatherProfile() === 'rain',
    'rain preset updates AppState.activeClimate and envGrid weather profile');
  assert(particleSystem.particles.some((p) => p.shape === 'rain'),
    'rain preset immediately emits visible rain streak particles');
  ui._applyClimatePreset('rain');
  assert(appState.activeClimate === 'normal' && envGrid.getWeatherProfile() === 'normal',
    'clicking active climate preset toggles back to normal');

  // Drought & Marine presets + zero Math.random in drawTerrain()
  for (const mode of ['rain', 'drought', 'marine']) {
    ui._applyClimatePreset(mode);
    let randCalls = 0;
    const origRand = w.Math.random;
    w.Math.random = () => { randCalls++; return origRand(); };
    let drawOk = true;
    try { envGrid.drawTerrain(); } catch { drawOk = false; }
    w.Math.random = origRand;
    assert(drawOk && randCalls === 0, `${mode}: drawTerrain() renders climate overlay with 0 Math.random() calls`);
  }
  assert(particleSystem.particles.some((p) => p.shape === 'gust'),
    'marine breeze emits directional breeze gust particles');

  // Climate round-trip via binary URL codec + importScene
  sim.spawnPlant(480, 480, 'forest_canopy');
  for (let i = 0; i < 6; i++) sim.stepOnce();
  const scene = sim.exportScene();
  const decoded = w.UIManager.decodeScene(w.UIManager.encodeScene(scene));
  const re = makeSim('FOREST');
  re.sim.importScene(decoded);
  assert(re.appState.activeClimate === 'marine' && re.envGrid.getWeatherProfile() === 'marine',
    'activeClimate survives URL export/import round-trip');

  // Sway overlay uses senescent amber tint rather than green on stage-3 foliage
  envGrid.setWindVector(0.8, 0);
  const swayColors = [];
  const origFill = w.fill;
  w.fill = (c) => { swayColors.push(String(c)); };
  turtleRenderer.drawAll([{
    alive: true,
    speciesId: 'forest_canopy',
    maxBranchDepth: 8,
    preset: { terminal: 'leaf', colorLeaf: '#22c55e', colorTerminal: '#86efac' },
    segments: [{ x1: 300, y1: 240, x2: 300, y2: 220, depth: 7, isTerminal: true, leafSenescenceStage: 3 }]
  }], envGrid);
  w.fill = origFill;
  assert(swayColors.length > 0 && !swayColors.some((c) => c === '#86efac' || c === '#22c55e'),
    `senescent canopy sway shifts away from fresh green (${swayColors.join(',')})`);
}

console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
if (failed > 0) process.exit(1);
