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

  // Drought & Gale presets + zero Math.random in drawTerrain() (FOREST climates)
  for (const mode of ['rain', 'drought', 'gale']) {
    ui._applyClimatePreset(mode);
    let randCalls = 0;
    const origRand = w.Math.random;
    w.Math.random = () => { randCalls++; return origRand(); };
    let drawOk = true;
    try { envGrid.drawTerrain(); } catch { drawOk = false; }
    w.Math.random = origRand;
    assert(drawOk && randCalls === 0, `${mode}: drawTerrain() renders climate overlay with 0 Math.random() calls`);
  }
  assert(particleSystem.particles.some((p) => p.shape === 'leaf'),
    'forest gale emits directional leaf gust particles');

  // Climate round-trip via binary URL codec + importScene (FOREST 'gale' slot 3)
  sim.spawnPlant(480, 480, 'forest_canopy');
  for (let i = 0; i < 6; i++) sim.stepOnce();
  const scene = sim.exportScene();
  const decoded = w.UIManager.decodeScene(w.UIManager.encodeScene(scene));
  const re = makeSim('FOREST');
  re.sim.importScene(decoded);
  assert(re.appState.activeClimate === 'gale' && re.envGrid.getWeatherProfile() === 'normal',
    'activeClimate survives URL export/import round-trip (FOREST gale, slot 3)');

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

console.log('\n[L6b] Biome-specific climate catalog coherence');
{
  const Eco = (() => { const w = bootSimWorld(); return w.Ecosystems; })();

  // Catalog shape: 4 slots per biome, slot 0 = normal, unique ids.
  for (const biomeId of ['FOREST', 'CORAL_REEF', 'ARID_CAVE']) {
    const list = Eco.getClimatesByBiome(biomeId);
    assert(list.length === 4, `${biomeId}: exposes 4 climate slots`);
    assert(list[0].id === 'normal' && list[0].slot === 0, `${biomeId}: slot 0 is normal`);
    const slots = list.map((c) => c.slot).sort().join(',');
    assert(slots === '0,1,2,3', `${biomeId}: slots are 0..3 (${slots})`);
  }

  // No ecological absurdities across biomes.
  const forestIds = Eco.getClimatesByBiome('FOREST').map((c) => c.id);
  assert(forestIds.includes('gale') && !forestIds.some((id) => ['marine', 'upwelling', 'surge', 'warmpool'].includes(id)),
    'FOREST has a gale, never a marine/reef climate');
  const caveIds = Eco.getClimatesByBiome('ARID_CAVE').map((c) => c.id);
  assert(caveIds.includes('skylight_shower') && caveIds.includes('sandstorm') &&
    !caveIds.some((id) => ['marine', 'surge', 'upwelling'].includes(id)),
    'ARID_CAVE has a skylight shower & sandstorm, never a marine breeze');
  const reefIds = Eco.getClimatesByBiome('CORAL_REEF').map((c) => c.id);
  assert(reefIds.includes('upwelling') && !reefIds.includes('rain') && !reefIds.includes('drought'),
    'CORAL_REEF offers plankton upwelling instead of rain/drought');

  // Reef: upwelling never rains and never freezes the current; enriches water.
  {
    const { appState, envGrid, particleSystem, sim, w } = makeSim('CORAL_REEF');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
    ui.build();
    ui._applyClimatePreset('upwelling');
    assert(appState.activeClimate === 'upwelling' && envGrid.getWeatherProfile() === 'marine',
      'reef upwelling maps to marine profile (no rain overlay)');
    assert(particleSystem.particles.every((p) => p.shape !== 'rain'),
      'reef upwelling emits no falling rain particles');
    const flow = ui._getEnvironmentalFlowVector();
    assert(Math.hypot(flow.x, flow.y) > 0.4, 'reef upwelling keeps the current flowing');
    const waterCell = envGrid.cells.find((c) => c.substrateType === w.CONFIG.SUBSTRATES.WATER && !c.isObstacle);
    assert(waterCell && waterCell.nutrients > 0, 'reef upwelling enriches the water column');
  }

  // Reef: warmpool stalls the current and lowers nutrient availability.
  {
    const { appState, sim, w } = makeSim('CORAL_REEF');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
    ui.build();
    ui._applyClimatePreset('warmpool');
    const flow = ui._getEnvironmentalFlowVector();
    assert(Math.hypot(flow.x, flow.y) < 0.2, 'reef warmpool slows the current to near calm');
    assert(appState.nutrientAvailability < 0.5, 'reef warmpool lowers nutrient availability');
  }

  // Cave: skylight shower infiltrates nutrients ONLY under the central gap.
  {
    const { appState, envGrid, sim, w } = makeSim('ARID_CAVE');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
    ui.build();
    const S = w.CONFIG.SUBSTRATES;
    const margin = w.EnvironmentGrid.CAVE_SKYLIGHT_MARGIN;
    const cell = envGrid.cell;
    const sandIn = (x) => {
      for (let y = envGrid.rows - 1; y >= 0; y--) {
        const c = envGrid.cells[envGrid._idx(x, y)];
        if (c && !c.isObstacle && (c.substrateType === S.SAND || c.substrateType === S.WATER)) return c;
      }
      return null;
    };
    const centerX = Math.floor((w.CONFIG.CANVAS_WIDTH / 2) / cell);
    const edgeX = Math.floor((margin * 0.4) / cell);
    const cCenter = sandIn(centerX);
    const cEdge = sandIn(edgeX);
    const beforeCenter = cCenter ? cCenter.nutrients : 0;
    const beforeEdge = cEdge ? cEdge.nutrients : 0;
    ui._applyClimatePreset('skylight_shower');
    assert(cCenter && cCenter.nutrients > beforeCenter,
      'cave skylight shower waters the central sand under the vault gap');
    assert(cEdge && Math.abs(cEdge.nutrients - beforeEdge) < 1e-9,
      'cave skylight shower leaves lateral sand under rock dry');
  }

  // Changing biome resets the climate and repopulates the HUD buttons.
  {
    const { appState, sim, w } = makeSim('FOREST');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
    ui.build();
    ui._applyClimatePreset('rain');
    assert(appState.activeClimate === 'rain', 'forest rain active before biome switch');
    ui.selectBiome('CORAL_REEF');
    assert(appState.activeClimate === 'normal', 'switching biome resets climate to normal');
    const btnIds = Object.keys(ui.refs.climateButtons).sort().join(',');
    assert(btnIds === 'normal,surge,upwelling,warmpool', `reef climate buttons repopulated (${btnIds})`);
  }

  // Round-trip by slot preserves the biome-specific climate id (reef surge, slot 3).
  {
    const { appState, sim, w } = makeSim('CORAL_REEF');
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
    ui.build();
    ui._applyClimatePreset('surge');
    for (let i = 0; i < 4; i++) sim.stepOnce();
    const scene = sim.exportScene();
    const decoded = w.UIManager.decodeScene(w.UIManager.encodeScene(scene));
    const re = makeSim('CORAL_REEF');
    re.sim.importScene(decoded);
    assert(re.appState.activeClimate === 'surge',
      'reef surge (slot 3) survives the binary URL round-trip by biome slot');
  }

  // Every biome's non-normal climates render drawTerrain() with 0 Math.random().
  for (const biomeId of ['FOREST', 'CORAL_REEF', 'ARID_CAVE']) {
    const { appState, envGrid, sim, w } = makeSim(biomeId);
    const ui = new w.UIManager({ appState, simEngine: sim, apiClient: null });
    ui.build();
    for (const preset of w.Ecosystems.getClimatesByBiome(biomeId)) {
      if (preset.id === 'normal') continue;
      ui._applyClimatePreset(preset.id);
      let randCalls = 0;
      const origRand = w.Math.random;
      w.Math.random = () => { randCalls++; return origRand(); };
      let drawOk = true;
      try { envGrid.drawTerrain(); } catch { drawOk = false; }
      w.Math.random = origRand;
      assert(drawOk && randCalls === 0,
        `${biomeId}/${preset.id}: drawTerrain() overlay uses 0 Math.random()`);
      ui._applyClimatePreset(preset.id); // toggle back to normal
    }
  }
}

console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
if (failed > 0) process.exit(1);
