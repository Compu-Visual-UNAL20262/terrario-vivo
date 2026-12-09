// Verification suite for Botanical, L-System, Physics & UX Redesign (R1-R6).
// Runs headlessly in Node.js via test/harness.cjs with zero external dependencies.
'use strict';

const fs = require('fs');
const path = require('path');
const { bootSimWorld, makeGraphics } = require('./harness.cjs');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const rubric = { R1: true, R2: true, R3: true, R4: true, R5: true, R6: true };

function assert(cond, msg, rId) {
  if (cond) {
    passed += 1;
    return true;
  }
  failed += 1;
  if (rId) rubric[rId] = false;
  console.error(`  ✗ [${rId || '?'}] ${msg}`);
  return false;
}

function makeSim(biomeId = 'FOREST') {
  const w = bootSimWorld();
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  turtleRenderer.plantLayer = makeGraphics(960, 600);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({
    envGrid,
    appState,
    lsystemEngine,
    turtleRenderer,
    particleSystem
  });
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);
  return { w, appState, envGrid, lsystemEngine, turtleRenderer, particleSystem, sim };
}

function runTicks(sim, n) {
  for (let i = 0; i < n; i++) sim.stepOnce();
}

function measurePlant(plant) {
  const shoots = plant.segments.filter((s) => !s.isRoot);
  let minY = plant.y;
  let minX = plant.x;
  let maxX = plant.x;
  let dxSum = 0;
  for (const s of shoots) {
    minY = Math.min(minY, s.y1, s.y2);
    minX = Math.min(minX, s.x1, s.x2);
    maxX = Math.max(maxX, s.x1, s.x2);
    dxSum += (s.x2 - plant.x);
  }
  return {
    shoots: shoots.length,
    roots: plant.segments.filter((s) => s.isRoot).length,
    height: plant.y - minY,
    span: maxX - minX,
    meanDx: shoots.length ? dxSum / shoots.length : 0
  };
}

// ---------------------------------------------------------------------------
// R1 — Documented Architecture & Traceability (docs/ARCHITECTURE.md)
// ---------------------------------------------------------------------------
console.log('\n[R1] Documented Architecture');
{
  const archPath = path.join(ROOT, 'docs', 'ARCHITECTURE.md');
  assert(fs.existsSync(archPath), 'docs/ARCHITECTURE.md exists', 'R1');
  const content = fs.existsSync(archPath) ? fs.readFileSync(archPath, 'utf8') : '';
  assert(content.length > 3500, 'architecture document contains thorough technical analysis', 'R1');
  assert(
    content.includes('LSystemEngine.js') &&
    content.includes('SimulationEngine.js') &&
    content.includes('TurtleRenderer.js') &&
    content.includes('EnvironmentGrid.js') &&
    content.includes('UIManager.js') &&
    content.includes('Traceability Matrix'),
    'architecture doc covers all core modules and traceability matrix in English',
    'R1'
  );
}

// ---------------------------------------------------------------------------
// R2 — L-System Grammatical Authenticity (+, -, [, ], &, X, F, custom_*)
// ---------------------------------------------------------------------------
console.log('\n[R2] L-System Grammatical Authenticity');
{
  const { w, appState, sim } = makeSim('FOREST');
  appState.tropismStrength = 0.0; // isolate pure grammar geometry first

  // 1. Right-branching (+ only) vs Left-branching (- only) custom AI species
  const baseCustom = {
    biomeId: 'FOREST',
    maxDepth: 5,
    branchDepth: 5,
    rootDepth: 2,
    angle: 28,
    segmentLength: 14,
    branchProb: 0.65,
    minLight: 0.1,
    energyCost: 0.015,
    rootCost: 0.015,
    growthIntervalTicks: 1,
    segmentOpacity: 0.12,
    flowAlignment: 'none',
    terminal: 'leaf',
    colorStem: '#6b4226',
    colorLeaf: '#22c55e',
    colorRoot: '#92400e',
    colorTerminal: '#86efac'
  };

  w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_right',
    label: 'Asimétrica Derecha',
    axiom: 'F',
    rules: { F: 'F[+F]+F' }
  });
  w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_left',
    label: 'Asimétrica Izquierda',
    axiom: 'F',
    rules: { F: 'F[-F]-F' }
  });
  w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_column',
    label: 'Columna Pura',
    axiom: 'F',
    rules: { F: 'FF' }
  });
  w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_weeping',
    label: 'Sauce Llorón IA',
    axiom: 'X',
    rules: { X: 'F[+&&X][-&&X]FX', F: 'FF' }
  });
  w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_upright',
    label: 'Árbol Erguido IA',
    axiom: 'X',
    rules: { X: 'F[+X][-X]FX', F: 'FF' }
  });

  const pRight = sim.spawnPlant(220, 300, 'custom_right');
  const pLeft = sim.spawnPlant(480, 300, 'custom_left');
  const pCol = sim.spawnPlant(740, 300, 'custom_column');
  runTicks(sim, 20);

  const mRight = measurePlant(pRight);
  const mLeft = measurePlant(pLeft);
  const mCol = measurePlant(pCol);
  console.log(`  right meanDx=${mRight.meanDx.toFixed(1)}px | left meanDx=${mLeft.meanDx.toFixed(1)}px | col span=${mCol.span.toFixed(1)}px`);

  assert(mRight.meanDx > 15, `F[+F]+F leans markedly right (meanDx=${mRight.meanDx.toFixed(1)})`, 'R2');
  assert(mLeft.meanDx < -15, `F[-F]-F leans markedly left (meanDx=${mLeft.meanDx.toFixed(1)})`, 'R2');
  assert(mCol.span < 2, `FF without brackets stays unbranched (span=${mCol.span.toFixed(1)})`, 'R2');
  assert(mRight.span > mCol.span + 25, 'bracketed [ ] rules create real lateral branches', 'R2');

  // 2. Weeping `&` rule vs upright rule without `&`
  const simW = makeSim('FOREST');
  simW.appState.tropismStrength = 0.35;
  simW.w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_weeping',
    label: 'Sauce Llorón IA',
    axiom: 'X',
    rules: { X: 'F[+&&X][-&&X]FX', F: 'FF' }
  });
  simW.w.Ecosystems.registerCustomSpecies('FOREST', {
    ...baseCustom,
    id: 'custom_upright',
    label: 'Árbol Erguido IA',
    axiom: 'X',
    rules: { X: 'F[+X][-X]FX', F: 'FF' }
  });
  const weep = simW.sim.spawnPlant(300, 300, 'custom_weeping');
  const up = simW.sim.spawnPlant(660, 300, 'custom_upright');
  runTicks(simW.sim, 20);

  const weepDroopSegs = weep.segments.filter((s) => !s.isRoot && s.droop > 0).length;
  const upDroopSegs = up.segments.filter((s) => !s.isRoot && s.droop > 0).length;
  const weepAvgTipY = weep.segments.filter((s) => !s.isRoot).reduce((a, s) => a + s.y2, 0) /
    Math.max(1, weep.segments.filter((s) => !s.isRoot).length);
  const upAvgTipY = up.segments.filter((s) => !s.isRoot).reduce((a, s) => a + s.y2, 0) /
    Math.max(1, up.segments.filter((s) => !s.isRoot).length);
  console.log(`  weeping droopSegs=${weepDroopSegs}, avgY=${weepAvgTipY.toFixed(1)} vs upright avgY=${upAvgTipY.toFixed(1)}`);

  assert(weepDroopSegs > 4 && upDroopSegs === 0, '`&` symbol activates branch droop state', 'R2');
  assert(weepAvgTipY > upAvgTipY + 8, '`&` weeping grammar arches branches lower than upright grammar', 'R2');
}

// ---------------------------------------------------------------------------
// R3 — Energy Economy, Continuous Root Pumping, Scale & Shade Awakening
// ---------------------------------------------------------------------------
console.log('\n[R3] Energy Economy, Root Pumping & Real Botanical Scale');
{
  // Auxin inhibits lateral axillary buds while the leader
  // remains active, then releases them when that leader stalls.
  const auxinSim = makeSim('FOREST');
  const auxinTree = auxinSim.sim.spawnPlant(480, 300, 'forest_canopy');
  runTicks(auxinSim.sim, 5);
  const leader = auxinTree.apices.find((a) => a.isLeader && a.kind === 'shoot');
  const inhibitedBuds = auxinTree.apices.filter((a) => a.auxinSuppressed);
  assert(Boolean(leader && leader.state === 'ACTIVE') && inhibitedBuds.length > 0,
    `active leader suppresses lateral buds with auxin (${inhibitedBuds.length} inhibited)`, 'R3');
  assert(inhibitedBuds.every((a) => a.state === 'INHIBITED' && a.auxinSignal < auxinTree.auxinSignal),
    'auxin signal decays across branch orders and marks suppressed buds separately', 'R3');
  if (leader && inhibitedBuds.length) {
    leader.state = 'DORMANT';
    auxinTree._refreshAuxinDominance();
    assert(inhibitedBuds.every((a) => !a.auxinSuppressed && a.state === 'ACTIVE'),
      'auxin-inhibited buds reactivate when the leader stalls', 'R3');
  }

  // Crown shyness uses local canopy density to steer high-order shoots into gaps.
  const crowdedRightSnapshot = {
    readCanopyDensity: (x) => x > 100 ? 0.4 : 0.02
  };
  const escapeHeading = auxinTree._crownShynessSteering(
    { x: 100, y: 100, depth: 3 },
    -Math.PI / 2,
    crowdedRightSnapshot,
    25,
    0.5
  );
  assert(escapeHeading !== null && Math.cos(escapeHeading) < 0,
    'high-order canopy shoot steers left, away from denser right-side crown', 'R3');
  const integratedEscape = auxinTree._shootTropismSteering(
    { x: 100, y: 100, depth: 3 },
    -Math.PI / 2,
    0,
    crowdedRightSnapshot,
    25,
    0
  );
  assert(Math.cos(integratedEscape.heading) < 0,
    'crown shyness affects growth proposals even when general tropism is zero', 'R3');
  assert(auxinTree._crownShynessSteering(
    { x: 100, y: 100, depth: 2 },
    -Math.PI / 2,
    crowdedRightSnapshot,
    25,
    0.5
  ) === null, 'crown shyness leaves low-order trunk growth unchanged', 'R3');

  // 1. forest_canopy scale & sustainable energy in healthy soil
  const { sim, envGrid } = makeSim('FOREST');
  const tree = sim.spawnPlant(480, 300, 'forest_canopy');
  let starvedEvents = 0;
  for (let t = 0; t < 40; t++) {
    sim.stepOnce();
    starvedEvents += sim.getMetrics().lastTickStats.dormantNutrients || 0;
  }
  const mTree = measurePlant(tree);
  console.log(`  forest_canopy: height=${mTree.height.toFixed(0)}px, span=${mTree.span.toFixed(0)}px, rootNodes=${tree.rootNodes.length}, starvedEvents=${starvedEvents}`);

  assert(mTree.height >= 180, `forest_canopy height >= 180 px (got ${mTree.height.toFixed(0)})`, 'R3');
  assert(mTree.span >= 90, `forest_canopy crown span >= 90 px (got ${mTree.span.toFixed(0)})`, 'R3');
  assert(tree.rootNodes.length >= 3, `consolidated plant.rootNodes registered (got ${tree.rootNodes.length})`, 'R3');
  assert(starvedEvents === 0, `forest_canopy completes crown with 0 Sin nutrientes events in healthy soil`, 'R3');
  assert(tree.segments.every((s) => s.parentSegId !== s.id),
    'segment parentSegId never self-references segment id', 'R3');

  // Verify per-plant sequence PRNG uniqueness and deterministic resetSequence()
  const seqSim = makeSim('FOREST');
  const pA = seqSim.sim.spawnPlant(480, 420, 'forest_canopy');
  const pB = seqSim.sim.spawnPlant(480, 420, 'forest_canopy');
  assert(pA._rng !== pB._rng, 'sequential plants at same x get distinct PRNG seeds', 'R3');
  seqSim.sim.lsystemEngine.resetSequence();
  const pA2 = seqSim.sim.spawnPlant(480, 420, 'forest_canopy');
  assert(pA2._rng === pA._rng, 'resetSequence() reproduces exact initial PRNG seed', 'R3');

  // Verify continuous root pumping replenishes depleted plant energy even after roots matured
  tree.energy = 0.1;
  tree.growing = true;
  sim._pumpRootNutrients(tree);
  assert(tree.energy > 0.1, `mature rootNodes continue pumping soil nutrients (${tree.energy.toFixed(3)})`, 'R3');

  // 2. arid_cactus >= 100 px height & arid_lichen rock growth
  const arid = makeSim('ARID_CAVE');
  arid.sim.loadExperiment('arid_oasis');
  runTicks(arid.sim, 40);
  const cactus = arid.sim.plants.find((p) => p.speciesId === 'arid_cactus');
  const lichen = arid.sim.plants.find((p) => p.speciesId === 'arid_lichen');
  const mCactus = measurePlant(cactus);
  const mLichen = measurePlant(lichen);
  console.log(`  arid_cactus: height=${mCactus.height.toFixed(0)}px, span=${mCactus.span.toFixed(0)}px | arid_lichen: shoots=${mLichen.shoots}, span=${mLichen.span.toFixed(0)}px`);

  assert(mCactus.height >= 100, `arid_cactus height >= 100 px (got ${mCactus.height.toFixed(0)})`, 'R3');
  assert(mLichen.shoots > 5 && mLichen.span >= 25, `arid_lichen spreads over ROCK (shoots=${mLichen.shoots})`, 'R3');

  // 3. Coral reef scale
  const reef = makeSim('CORAL_REEF');
  reef.sim.loadExperiment('reef_current');
  runTicks(reef.sim, 35);
  const fan = reef.sim.plants.find((p) => p.speciesId === 'coral_fan');
  const branch = reef.sim.plants.find((p) => p.speciesId === 'coral_branch');
  const mFan = measurePlant(fan);
  const mBranch = measurePlant(branch);
  console.log(`  coral_fan: height=${mFan.height.toFixed(0)}px, span=${mFan.span.toFixed(0)}px | coral_branch: height=${mBranch.height.toFixed(0)}px`);
  assert(mFan.height >= 130 && mBranch.height >= 130, 'corals reach realistic reef scale', 'R3');

  // 4. Two-story forest: the shade-tolerant fern grows under the canopy crown
  //    (understory diffuse skylight), while the ground under the crown stays
  //    clearly darker than open ground.
  const comp = makeSim('FOREST');
  comp.sim.loadExperiment('canopy_competition');
  runTicks(comp.sim, 30);
  const ferns = comp.sim.plants.filter((p) => p.speciesId === 'forest_pioneer');
  const crownOver = (f) => comp.sim.plants.some((t) => t.speciesId === 'forest_canopy' &&
    t.segments.some((s) => !s.isRoot && !s.leafDetached && Math.abs(s.x2 - f.x) <= 40 && s.y2 < f.y - 120));
  const understoryFern = ferns.find((f) => crownOver(f) && f.segments.filter((s) => !s.isRoot).length >= 20);
  assert(Boolean(understoryFern), 'canopy_competition: shade-tolerant fern grows under the canopy crown (two-story forest)', 'R3');
  if (understoryFern) {
    const shadeLight = comp.envGrid.getCellAt(understoryFern.x, understoryFern.y - 25)?.light ?? 1;
    assert(shadeLight < 0.6, `understory under the crown stays shaded (light ${shadeLight.toFixed(2)} < 0.6)`, 'R3');
  }
}

// ---------------------------------------------------------------------------
// R4 — Rich Incremental Botanical Renderer & Deterministic 3-Biome Terrain
// ---------------------------------------------------------------------------
console.log('\n[R4] Botanical Renderer & Atmospheric Biome Backdrops');
{
  for (const biomeId of ['FOREST', 'CORAL_REEF', 'ARID_CAVE']) {
    const { sim, envGrid, turtleRenderer, w } = makeSim(biomeId);
    const speciesList = w.Ecosystems.getSpeciesByBiome(biomeId);
    let x = 240;
    for (const sp of speciesList) {
      if (sp.id === 'arid_lichen') {
        envGrid.paintObstacle(70, envGrid._surfaceRow(), true);
        sim.spawnPlant(705, 420, sp.id);
      } else {
        sim.spawnPlant(x, 300, sp.id);
        x += 300;
      }
    }
    envGrid.addNutrients(48, envGrid._surfaceRow() + 2, 0.9);
    runTicks(sim, 20);

    // Verify buildGeometry populated rich shapes onto plantLayer
    const calls = turtleRenderer.plantLayer._calls;
    const drewVector = calls.line > 10 && (calls.circle + calls.ellipse) > 5;
    const drewPixel = calls.rect > 40;
    assert(drewVector || drewPixel,
      `${biomeId}: TurtleRenderer draws stems + botanical ornaments (lines=${calls.line}, ornaments=${calls.circle + calls.ellipse}, rects=${calls.rect})`, 'R4');

    // Verify drawAll() never mutates plantLayer
    const snap = { ...calls };
    // Force a dormant shoot to exercise dormancy overlay too
    const anyPlant = sim.plants[0];
    if (anyPlant) {
      anyPlant.apices.push({ id: 'testD', x: 300, y: 300, kind: 'shoot', state: 'DORMANT', depth: 1 });
    }
    sim.draw();
    assert(
      calls.line === snap.line && calls.circle === snap.circle &&
      calls.ellipse === snap.ellipse && calls.rect === snap.rect,
      `${biomeId}: drawAll() leaves plantLayer 100% untouched`,
      'R4'
    );

    // Verify drawTerrain() and drawHeatmap() execute cleanly without Math.random()
    const origRandom = w.Math.random;
    let randomCalls = 0;
    w.Math.random = () => { randomCalls += 1; return origRandom(); };
    let terrainOk = true;
    try {
      envGrid.drawTerrain();
      envGrid.drawHeatmap();
    } catch (e) {
      terrainOk = false;
      console.error(`  drawTerrain error in ${biomeId}:`, e);
    }
    w.Math.random = origRandom;
    assert(terrainOk, `${biomeId}: drawTerrain() & drawHeatmap() render without error`, 'R4');
    assert(randomCalls === 0, `${biomeId}: drawTerrain() uses 0 Math.random() calls per frame`, 'R4');
  }

  // Verify drawHeatmap() separates underground nutrients from aerial shade in 'all' mode
  {
    const { w, envGrid } = makeSim('FOREST');
    const origFill = w.fill;
    const origRect = w.rect;
    const draws = [];
    let lastFill = null;
    w.fill = (...args) => { lastFill = args; };
    w.rect = (x, y, rw, rh) => { draws.push({ x, y, rw, rh, fill: lastFill }); };
    // Shade an aerial cell above ground so critical shade is rendered there
    const surfY = envGrid._surfaceRow() * envGrid.cell;
    envGrid.cells[envGrid._idx(10, envGrid._surfaceRow() - 2)].light = 0.05;
    envGrid.drawHeatmap({ mode: 'all', minLight: 0.15, showCanvasLegend: false });
    w.fill = origFill;
    w.rect = origRect;
    const undergroundShade = draws.some((d) =>
      d.y >= surfY && d.fill && ((d.fill[0] === 67 && d.fill[1] === 56) || (d.fill[0] === 37 && d.fill[1] === 99))
    );
    const aerialShade = draws.some((d) =>
      d.y < surfY && d.fill && d.fill[0] === 67 && d.fill[1] === 56 && d.fill[2] === 202
    );
    const undergroundNutrients = draws.some((d) =>
      d.y >= surfY && d.fill && (d.fill[0] === 245 || d.fill[0] === 16)
    );
    assert(!undergroundShade, 'drawHeatmap(all): subterranean substrate has zero shadow overlay collision', 'R4');
    assert(aerialShade, 'drawHeatmap(all): critical aerial shade (< minLight) renders cleanly', 'R4');
    assert(undergroundNutrients, 'drawHeatmap(all): subterranean nutrient bands render cleanly', 'R4');
  }

  const sway = makeSim('FOREST');
  sway.envGrid.setWindVector(0.8, 0);
  let swayDraws = 0;
  const originalEllipse = sway.w.ellipse;
  const originalRect = sway.w.rect;
  sway.w.ellipse = () => { swayDraws += 1; };
  sway.w.rect = () => { swayDraws += 1; };
  sway.turtleRenderer.drawAll([{
    alive: true,
    maxBranchDepth: 5,
    preset: { terminal: 'leaf', colorLeaf: '#22c55e' },
    segments: [{ x2: 300, y2: 220, depth: 4, isTerminal: true }]
  }], sway.envGrid);
  sway.w.ellipse = originalEllipse;
  sway.w.rect = originalRect;
  assert(swayDraws > 0, 'wind creates a dynamic foliage overlay without rebuilding the plant layer', 'R4');

  const aging = makeSim('FOREST');
  const maturePlant = aging.sim.spawnPlant(480, 420, 'forest_pioneer');
  if (maturePlant) {
    maturePlant.growing = false;
    maturePlant.apices = [];
    const leaf = {
      id: 'senescent-test-leaf',
      x1: 480, y1: 400, x2: 490, y2: 400,
      width: 2, depth: 4, isRoot: false, isTerminal: true,
      leafBearing: true, leafAgeTicks: 0, leafStressTicks: 0,
      leafSenescenceStage: 0, leafDetached: false
    };
    maturePlant.segments.push(leaf);
    let returnedLitter = 0;
    let emittedLeaves = 0;
    const returnLitter = aging.sim._returnLitterNutrients.bind(aging.sim);
    const emitLeaf = aging.sim.particleSystem.emitSenescentLeaf.bind(aging.sim.particleSystem);
    aging.sim._returnLitterNutrients = (...args) => {
      const added = returnLitter(...args);
      returnedLitter += added;
      return added;
    };
    aging.sim.particleSystem.emitSenescentLeaf = (...args) => {
      emittedLeaves += 1;
      emitLeaf(...args);
    };
    for (let tick = 0; tick < 199; tick++) aging.sim.stepOnce();
    for (let cx = 48; cx <= 50; cx++) {
      aging.envGrid.cells[aging.envGrid._idx(cx, 48)].nutrients = 0.1;
    }
    aging.sim.stepOnce();
    assert(leaf.leafDetached, 'mature plant foliage senesces and detaches without active growth', 'R4');
    assert(returnedLitter > 0, 'detached leaves recycle nutrients into the substrate', 'R4');
    assert(emittedLeaves > 0, 'detached leaves produce a falling-leaf particle', 'R4');
  } else {
    assert(false, 'senescence test plant can be created', 'R4');
  }

  // Mature foliage senescence continues cleanly during deterministic importScene() replay
  const senOrig = makeSim('FOREST');
  const senFern = senOrig.sim.spawnPlant(480, 420, 'forest_pioneer');
  for (let tick = 0; tick < 210; tick++) senOrig.sim.stepOnce();
  const detachedOrig = senFern.segments.filter((s) => s.leafDetached).length;
  const senScene = senOrig.sim.exportScene();
  const senReplay = makeSim('FOREST');
  senReplay.sim.importScene(senScene);
  const detachedReplay = senReplay.sim.plants[0].segments.filter((s) => s.leafDetached).length;
  assert(detachedOrig > 0 && detachedReplay === detachedOrig,
    `senescence replay reproduces detached leaf count after maturity (${detachedOrig} vs ${detachedReplay})`, 'R4');
}

// ---------------------------------------------------------------------------
// R5 — Balanced Layout, Quick Control Bar, Shortcuts, Tooltips & Toasts
// ---------------------------------------------------------------------------
console.log('\n[R5] Balanced Layout, Quick Bar, Shortcuts, Tooltips & Toasts');
{
  const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
  assert(/#hud-root\s*\{[^}]*height:\s*600px/s.test(css), 'style.css aligns #hud-root to 600px canvas height', 'R5');
  assert(/\.quick-bar\s*\{[^}]*grid-area:\s*dock/s.test(css), 'style.css positions .quick-bar directly beneath canvas', 'R5');

  const { w, appState, sim } = makeSim('FOREST');
  const api = new w.ApiClient('');
  api.isAvailable = true;
  api.aiEnabled = true;
  api.dbConfigured = true;
  const ui = new w.UIManager({ appState, simEngine: sim, apiClient: api });
  ui.build();

  assert(Boolean(ui.refs.quickBar && ui.refs.quickPlayBtn && ui.refs.quickHeatmapBtn),
    'UIManager builds under-canvas quick control bar', 'R5');
  assert(Boolean(ui.refs.hudTabs && ui.refs.hudTabs.control && ui.refs.hudTabs.grammar),
    'UIManager builds compact Control / Gramática & Info tabs', 'R5');

  // SVG vector export & JSON scene import buttons + working export over the live scene.
  assert(Boolean(ui.refs.saveSvgBtn), 'UIManager builds the SVG vector export button', 'R5');
  assert(Boolean(ui.refs.exportSceneBtn && ui.refs.importSceneBtn && ui.refs.importSceneInput),
    'UIManager builds JSON scene export and import controls in Guardar y compartir', 'R5');
  assert(ui.refs.importSceneInput.type === 'file' && /json/i.test(ui.refs.importSceneInput.accept),
    'importSceneInput accepts .json files cleanly', 'R5');
  assert(/\.gallery-import-btn/.test(css), 'style.css styles .gallery-import-btn cleanly', 'R5');
  const sketchSrc = fs.readFileSync(path.join(ROOT, 'public', 'sketch.js'), 'utf8');
  assert(/\.pxl-rock-drawer/.test(css) && /\[data-tool="OBSTACLE"\]\[data-rock-mode="erase"\]::after/.test(css) && /tool_rock_erase\.png/.test(sketchSrc),
    'style.css and sketch.js wire .pxl-rock-drawer and OBSTACLE mode corner badge cleanly', 'R5');
  for (const iconFile of ['tool_rock_erase.png', 'rock_size_s.png', 'rock_size_m.png', 'rock_size_l.png']) {
    const fp = path.join(ROOT, 'public', 'assets', 'icons', iconFile);
    assert(fs.existsSync(fp) && fs.statSync(fp).size > 0, `icon asset ${iconFile} exists`, 'R5');
  }
  // Live grammar editor panel (Phase B4) is wired and exposes its launcher.
  assert(Boolean(ui._grammarEditor && ui._grammarEditor.refs.openBtn),
    'UIManager wires the live Grammar Editor launcher', 'R5');
  {
    sim.spawnPlant(480, 560, 'forest_canopy');
    for (let i = 0; i < 20; i++) sim.stepOnce();
    const svg = ui._exportSvg();
    assert(typeof svg === 'string' && svg.startsWith('<?xml') && /<g id="stems">/.test(svg),
      'UIManager._exportSvg() serializes the live scene to a layered SVG', 'R5');
  }

  // Switch HUD tabs cleanly
  ui.switchHudTab('grammar');
  assert(ui._activeHudTab === 'grammar', 'switches to grammar tab', 'R5');
  ui.switchHudTab('control');
  assert(ui._activeHudTab === 'control', 'switches back to control tab', 'R5');

  // Verify tooltips on sliders and telemetry badges
  assert(Boolean(ui.refs.sliders.tropismStrength.title), 'sliders expose ecological tooltip text', 'R5');
  assert(/title=/.test(ui.refs.grammarBadges.innerHTML), 'telemetry badges expose explanatory tooltips', 'R5');

  // Verify keyboard shortcuts: 1-5 / P, Space, H, R, Esc
  ui.handleKeyDown({ key: '2', code: 'Digit2' });
  assert(appState.activeTool === 'OBSTACLE' && appState.rockMode === 'place',
    'key [2] selects OBSTACLE brush in place mode', 'R5');
  ui.handleKeyDown({ key: '2', code: 'Digit2' });
  assert(appState.activeTool === 'OBSTACLE' && appState.rockMode === 'erase' &&
    ui.refs.quickToolButtons['OBSTACLE'].dataset.rockMode === 'erase',
    'pressing [2] again toggles OBSTACLE rockMode to erase and syncs button dataset', 'R5');
  appState.rockRadius = 1;
  assert(ui.refs.quickToolButtons['OBSTACLE'].dataset.rockRadius === '1',
    'changing AppState.rockRadius syncs OBSTACLE quick button dataset', 'R5');
  appState.rockMode = 'place';
  appState.rockRadius = 2;
  ui.handleKeyDown({ key: '3', code: 'Digit3' });
  assert(appState.activeTool === 'FERTILIZER', 'key [3] selects FERTILIZER brush', 'R5');
  ui.handleKeyDown({ key: '4', code: 'Digit4' });
  assert(appState.activeTool === 'VECTOR', 'key [4] selects VECTOR brush', 'R5');
  ui.handleKeyDown({ key: '1', code: 'Digit1' });
  assert(appState.activeTool === 'SEED', 'key [1] selects SEED brush', 'R5');
  ui.handleKeyDown({ key: '5', code: 'Digit5' });
  assert(appState.activeTool === 'PRUNE', 'key [5] selects PRUNE brush', 'R5');
  ui.handleKeyDown({ key: 'p', code: 'KeyP' });
  assert(appState.activeTool === 'PRUNE', 'key [P] selects PRUNE brush', 'R5');
  assert(Boolean(ui.refs.toolButtons['PRUNE']) && Boolean(ui.refs.quickToolButtons['PRUNE']),
    'PRUNE is available in the HUD brush card and quick bar', 'R5');

  const pausedBefore = appState.isPaused;
  ui.handleKeyDown({ key: ' ', code: 'Space', preventDefault() {} });
  assert(appState.isPaused === !pausedBefore, 'key [Space] toggles Play/Pause', 'R5');

  ui.handleKeyDown({ key: 'h', code: 'KeyH' });
  assert(appState.showHeatmap === true, 'key [H] toggles Heatmap on', 'R5');
  assert(ui.refs.scannerLegend && ui.refs.scannerLegend.style.display !== 'none',
    'scanner legend opens when Ecological Scanner is active', 'R5');

  appState.heatmapLayer = 'nutrients';
  assert(appState.heatmapLayer === 'nutrients', 'AppState.heatmapLayer switches to nutrients', 'R5');
  appState.heatmapLayer = 'bogus';
  assert(appState.heatmapLayer === 'all', 'AppState.heatmapLayer defaults invalid layers to all', 'R5');

  ui.updateScannerProbe(240, 520, { clientX: 240, clientY: 520 }, true);
  assert(ui.refs.scannerProbe && ui.refs.scannerProbe.style.display === 'block' && /Nutrientes/.test(ui.refs.scannerProbe.innerHTML),
    'scanner cursor probe displays live cell metrics when active on canvas', 'R5');
  ui.updateScannerProbe(240, 520, { clientX: 240, clientY: 520 }, false);
  assert(ui.refs.scannerProbe.style.display === 'none',
    'scanner cursor probe hides when pointer leaves canvas', 'R5');

  // Shortcuts ignored while typing in <input> or <textarea>
  ui.handleKeyDown({ key: '1', code: 'Digit1' });
  ui.handleKeyDown({ key: '2', code: 'Digit2', target: { tagName: 'INPUT' } });
  assert(appState.activeTool === 'SEED', 'shortcuts ignored when typing inside <input>', 'R5');
  ui.handleKeyDown({ key: 'h', code: 'KeyH', target: { tagName: 'TEXTAREA' } });
  assert(appState.showHeatmap === true, 'shortcuts ignored when typing inside <textarea>', 'R5');
  ui.handleKeyDown({ key: 'g', code: 'KeyG', target: { tagName: 'INPUT' } });
  assert(!ui._isGalleryOpen(), 'key [G] ignored when typing inside <input>', 'R5');

  // Option 6 (separated Gallery slot) + [G]/[6] shortcut toggle without mutating activeTool
  assert(Boolean(ui.refs.quickGalleryBtn) && Object.keys(ui.refs.quickToolButtons).length === 5,
    'Option 6 quickGalleryBtn exists separately from the 5 brush tools', 'R5');
  assert(ui._tabSections && Array.isArray(ui._tabSections.play) && ui._tabSections.play.length === 2,
    'Jugar tab stays clean with only Retos ecológicos and Escenas de ejemplo (no redundant gallery card)', 'R5');
  assert(/\.qb-gallery-slot/.test(css) && /\.qb-hotbar-divider/.test(css) && /aspect-ratio:\s*12\s*\/\s*5/.test(css),
    'style.css styles separated Option 6 slot and 2.4:1 gallery thumbnails', 'R5');
  appState.activeTool = 'VECTOR';
  ui.handleKeyDown({ key: 'g', code: 'KeyG' });
  assert(ui._isGalleryOpen() && appState.activeTool === 'VECTOR',
    'key [G] opens Gallery modal without altering active brush tool', 'R5');
  ui.handleKeyDown({ key: 'Escape', code: 'Escape' });
  assert(!ui._isGalleryOpen(), 'key [Esc] closes Gallery modal', 'R5');
  ui.handleKeyDown({ key: '6', code: 'Digit6' });
  assert(ui._isGalleryOpen() && appState.activeTool === 'VECTOR',
    'key [6] toggles Gallery modal without altering active brush tool', 'R5');
  ui.handleKeyDown({ key: '6', code: 'Digit6' });
  assert(!ui._isGalleryOpen(), 'pressing [6] again closes Gallery modal cleanly', 'R5');

  // Escape closes open AI, Gallery, and Grammar Editor modals
  ui._openAiModal();
  assert(ui.refs.aiModal.style.display === 'flex', 'AI modal opens', 'R5');
  ui._grammarEditor.open();
  assert(ui._grammarEditor._modal.style.display === 'flex', 'Grammar Editor modal opens', 'R5');
  ui.handleKeyDown({ key: 'Escape', code: 'Escape' });
  assert(ui.refs.aiModal.style.display === 'none', 'key [Esc] closes AI modal', 'R5');
  assert(ui._grammarEditor._modal.style.display === 'none', 'key [Esc] closes Grammar Editor modal', 'R5');

  // Toast notification renders cleanly in mock DOM
  ui.showToast('¡Enlace copiado!', 'positive');
  assert(
    ui.refs.toastEl.textContent === '¡Enlace copiado!' && ui.refs.toastEl.style.display === 'block',
    'Neo-Brutalist toast displays notification message',
    'R5'
  );
}

// ---------------------------------------------------------------------------
// R6 — Architectural Integrity (@owner headers + index.html script order)
// ---------------------------------------------------------------------------
console.log('\n[R6] Architectural Integrity');
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"/g)].map((m) => m[1]);
  const expectedOrder = [
    './lib/p5.min.js',
    './src/config.js',
    './src/ui/AppState.js',
    './src/lsystem/Ecosystems.js',
    './src/environment/EnvironmentGrid.js',
    './src/lsystem/LSystemEngine.js',
    './src/lsystem/SegmentStyle.js',
    './src/lsystem/SvgExport.js',
    './src/lsystem/GrammarValidator.js',
    './src/lsystem/TurtleRenderer.js',
    './src/ui/ParticleSystem.js',
    './src/ui/FaunaSystem.js',
    './src/core/ApiClient.js',
    './src/core/SimulationEngine.js',
    './src/environment/BrushTool.js',
    './src/ui/GrammarEditor.js',
    './src/ui/UIManager.js',
    './sketch.js'
  ];
  assert(
    scripts.length === 18 && scripts.every((s, i) => s === expectedOrder[i]),
    `public/index.html preserves exact 18 <script defer> order (got ${scripts.length})`,
    'R6'
  );

  const ownedFiles = [
    ['public/index.html', 'Ángel'],
    ['public/sketch.js', 'Ángel'],
    ['public/style.css', 'Ariadna'],
    ['public/src/config.js', 'Ángel'],
    ['public/src/core/ApiClient.js', 'Ángel'],
    ['public/src/core/SimulationEngine.js', 'Ángel'],
    ['public/src/environment/EnvironmentGrid.js', 'Deivid'],
    ['public/src/environment/BrushTool.js', 'Deivid'],
    ['public/src/lsystem/Ecosystems.js', 'Nicolas'],
    ['public/src/lsystem/LSystemEngine.js', 'Nicolas'],
    ['public/src/lsystem/SegmentStyle.js', 'Nicolas'],
    ['public/src/lsystem/SvgExport.js', 'Nicolas'],
    ['public/src/lsystem/GrammarValidator.js', 'Nicolas'],
    ['public/src/lsystem/TurtleRenderer.js', 'Nicolas'],
    ['public/src/ui/AppState.js', 'Ariadna'],
    ['public/src/ui/ParticleSystem.js', 'Ariadna'],
    ['public/src/ui/FaunaSystem.js', 'Farid'],
    ['public/src/ui/GrammarEditor.js', 'Ariadna'],
    ['public/src/ui/UIManager.js', 'Ariadna']
  ];
  for (const [rel, owner] of ownedFiles) {
    const head = fs.readFileSync(path.join(ROOT, rel), 'utf8').slice(0, 120);
    assert(head.includes(`@owner ${owner}`), `${rel} preserves @owner ${owner}`, 'R6');
  }
}

console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
for (const k of ['R1', 'R2', 'R3', 'R4', 'R5', 'R6']) {
  console.log(`  ${k}: ${rubric[k] ? 'PASS' : 'FAIL'}`);
}
process.exit(failed === 0 ? 0 : 1);
