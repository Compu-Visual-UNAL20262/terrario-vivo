// Verification + CPU benchmark suite for Ángel's P0 core contracts (A1-A8):
// solar angle API, diurnal cycle, wind & canopy snapshots, pruning, rock eraser,
// responsive pointer mapping, 50-plant tick benchmark and gallery pagination.
// Runs headlessly in Node.js via test/harness.cjs with zero external dependencies.
// Run with `node --expose-gc test/benchmark_angel.cjs` for the heap-growth check.
'use strict';

const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { performance } = require('perf_hooks');
const { bootSimWorld, createWorld, makeGraphics } = require('./harness.cjs');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const rubric = { A1: true, A2: true, A3: true, A4: true, A5: true, A6: true, A7: true, A8: true };

function assert(cond, msg, id) {
  if (cond) {
    passed += 1;
    return true;
  }
  failed += 1;
  if (id) rubric[id] = false;
  console.error(`  ✗ [${id || '?'}] ${msg}`);
  return false;
}

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// Logical world size read from CONFIG so the suite follows CANVAS_WIDTH/HEIGHT.
const { CONFIG: CFG } = createWorld(['src/config.js']);
const W = CFG.CANVAS_WIDTH;
const H = CFG.CANVAS_HEIGHT;
const COLS = CFG.GRID_COLS;

function makeSim(biomeId = 'FOREST', w = bootSimWorld()) {
  const appState = new w.AppState();
  const envGrid = new w.EnvironmentGrid();
  const lsystemEngine = new w.LSystemEngine();
  const turtleRenderer = new w.TurtleRenderer();
  turtleRenderer.plantLayer = makeGraphics(W, H);
  turtleRenderer._ready = true;
  const particleSystem = new w.ParticleSystem();
  const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem });
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);
  const brush = new w.BrushTool({ envGrid, appState, simEngine: sim, particleSystem });
  return { w, appState, envGrid, lsystemEngine, turtleRenderer, particleSystem, sim, brush };
}

/** SHA-256 over light/nutrient/opacity fields and every plant segment. */
function fingerprint(sim) {
  const h = crypto.createHash('sha256');
  const cells = sim.envGrid.cells;
  const buf = new Float64Array(cells.length * 3);
  cells.forEach((c, i) => {
    buf[i * 3] = c.light;
    buf[i * 3 + 1] = c.nutrients;
    buf[i * 3 + 2] = c.opacity;
  });
  h.update(Buffer.from(buf.buffer));
  for (const p of sim.plants) {
    for (const s of p.segments) h.update(`${s.x1},${s.y1},${s.x2},${s.y2};`);
  }
  return h.digest('hex');
}

function countCalls(obj, method) {
  const orig = obj[method];
  const spy = { count: 0, args: [] };
  obj[method] = function (...args) {
    spy.count += 1;
    spy.args.push(args);
    return orig.apply(this, args);
  };
  spy.restore = () => { obj[method] = orig; };
  return spy;
}

(async () => {
  // -------------------------------------------------------------------------
  // A1 — Direct solar angle API (EnvironmentGrid + BrushTool VECTOR sync)
  // -------------------------------------------------------------------------
  console.log('\n[A1] Solar angle API');
  {
    const { w, envGrid, brush, appState } = makeSim('FOREST');
    const EG = w.EnvironmentGrid;
    assert(envGrid.getLightAngleDeg() === 90, 'default sun angle is 90° (zenith)', 'A1');

    envGrid.setLightAngleDeg(0);
    const len0 = Math.hypot(envGrid.lightDirX, envGrid.lightDirY);
    assert(envGrid.getLightAngleDeg() === 0, 'setLightAngleDeg(0) -> getLightAngleDeg() === 0', 'A1');
    assert(envGrid.lightDirX < 0 && envGrid.lightDirY >= 0.15 && near(len0, 1),
      `0° East: rays travel West with unit vector and dy >= 0.15 (dx=${envGrid.lightDirX.toFixed(3)}, dy=${envGrid.lightDirY.toFixed(3)})`, 'A1');

    envGrid.setLightAngleDeg(180);
    assert(envGrid.getLightAngleDeg() === 180 && envGrid.lightDirX > 0 && envGrid.lightDirY >= 0.15,
      '180° West: rays travel East with dy >= 0.15', 'A1');

    envGrid.setLightAngleDeg(90);
    assert(envGrid.lightDirX === 0 && envGrid.lightDirY === 1, '90° zenith -> exact (0, 1) vector', 'A1');

    let roundTrip = true;
    for (let deg = 10; deg <= 170; deg += 10) {
      envGrid.setLightAngleDeg(deg);
      const derived = EG.vectorToAngleDeg(envGrid.lightDirX, envGrid.lightDirY);
      if (envGrid.getLightAngleDeg() !== deg || !near(derived, deg, 1e-6)) roundTrip = false;
    }
    assert(roundTrip, 'angles 10..170° round-trip exactly and match the physical light vector', 'A1');

    envGrid.setLightAngleDeg(-30);
    const lo = envGrid.getLightAngleDeg();
    envGrid.setLightAngleDeg(999);
    const hi = envGrid.getLightAngleDeg();
    envGrid.setLightAngleDeg(NaN);
    assert(lo === 0 && hi === 180 && envGrid.getLightAngleDeg() === 180,
      'out-of-range angles clamp to [0, 180]; NaN is ignored', 'A1');

    envGrid.setLightDirection(0.5, 0.7);
    assert(near(envGrid.getLightAngleDeg(), EG.vectorToAngleDeg(envGrid.lightDirX, envGrid.lightDirY)) &&
      envGrid.getLightAngleDeg() > 90,
      `setLightDirection() keeps angular telemetry in sync (${envGrid.getLightAngleDeg().toFixed(2)}°)`, 'A1');

    // Shadow side flips with the sun angle (rock at column 48, row 20).
    for (let dx = -1; dx <= 1; dx++) envGrid.paintObstacle(48 + dx, 20, true);
    envGrid.setLightAngleDeg(45); // sun East -> shadow falls West (left)
    const leftLit45 = envGrid.cells[26 * COLS + 42].light;
    const rightLit45 = envGrid.cells[26 * COLS + 54].light;
    envGrid.setLightAngleDeg(135); // sun West -> shadow falls East (right)
    const leftLit135 = envGrid.cells[26 * COLS + 42].light;
    const rightLit135 = envGrid.cells[26 * COLS + 54].light;
    assert(leftLit45 < 0.5 && rightLit45 > 0.9 && rightLit135 < 0.5 && leftLit135 > 0.9,
      `rock shadow swaps sides 45° vs 135° (L ${leftLit45.toFixed(2)}/${leftLit135.toFixed(2)}, R ${rightLit45.toFixed(2)}/${rightLit135.toFixed(2)})`, 'A1');

    appState.activeTool = w.CONFIG.TOOLS.VECTOR;
    brush.onPointerDown(480, 300);
    brush.onPointerUp(560, 340);
    const dragDeg = envGrid.getLightAngleDeg();
    assert(near(dragDeg, EG.vectorToAngleDeg(envGrid.lightDirX, envGrid.lightDirY)) && dragDeg > 90,
      `VECTOR drag updates getLightAngleDeg() (${dragDeg.toFixed(2)}°)`, 'A1');

    const snap = envGrid.createSnapshot();
    assert(snap.lightAngleDeg === dragDeg && snap.readAtPixel(100, 100).lightAngleDeg === dragDeg,
      'snapshot exposes lightAngleDeg (top-level and per cell)', 'A1');
  }

  // -------------------------------------------------------------------------
  // A2 — Diurnal solar cycle (AppState hooks + quantized runTick progression)
  // -------------------------------------------------------------------------
  console.log('\n[A2] Diurnal cycle');
  {
    const { w, appState } = makeSim('FOREST');
    const CONFIG = w.CONFIG;
    assert(appState.diurnalEnabled === false && appState.solarTime === 0.25 && appState.diurnalSpeed === 1,
      'AppState diurnal defaults (false, 0.25, 1.0)', 'A2');
    appState.solarTime = 1.25;
    const wrapA = appState.solarTime;
    appState.solarTime = -0.25;
    const wrapB = appState.solarTime;
    appState.solarTime = NaN;
    assert(wrapA === 0.25 && wrapB === 0.75 && appState.solarTime === 0.75, 'solarTime wraps into [0, 1); NaN ignored', 'A2');
    appState.diurnalSpeed = 10;
    const sHi = appState.diurnalSpeed;
    appState.diurnalSpeed = 0;
    const sLo = appState.diurnalSpeed;
    appState.diurnalSpeed = 'abc';
    assert(sHi === 4 && sLo === 0.25 && appState.diurnalSpeed === 0.25, 'diurnalSpeed clamps to [0.25, 4]; junk ignored', 'A2');
    const keys = [];
    appState.subscribe((_s, k) => keys.push(k));
    appState.diurnalEnabled = true;
    appState.diurnalEnabled = true;
    assert(keys.filter((k) => k === 'diurnalEnabled').length === 1, 'diurnalEnabled notifies once per real change', 'A2');
  }
  {
    // Disabled cycle is a strict no-op: identical to an engine with the hook stubbed out.
    const a = makeSim('FOREST');
    const b = makeSim('FOREST');
    b.sim._advanceDiurnal = () => false;
    a.appState.solarTime = 0.8;   // ignored while disabled
    a.appState.diurnalSpeed = 3;  // ignored while disabled
    a.sim.loadExperiment('canopy_competition');
    b.sim.loadExperiment('canopy_competition');
    const ra = countCalls(a.envGrid, 'recomputeLight');
    const rb = countCalls(b.envGrid, 'recomputeLight');
    for (let i = 0; i < 80; i++) { a.sim.stepOnce(); b.sim.stepOnce(); }
    assert(fingerprint(a.sim) === fingerprint(b.sim), 'diurnalEnabled=false: 80-tick simulation is bit-identical to the pre-diurnal pipeline', 'A2');
    assert(ra.count === rb.count && a.envGrid.incidentLight === 1, `diurnalEnabled=false: no extra light passes (${ra.count} vs ${rb.count}), incident light 1.0`, 'A2');
  }
  {
    // Full day on an empty grid: recompute only on 2° steps.
    const { w, sim, envGrid, appState } = makeSim('FOREST');
    const CONFIG = w.CONFIG;
    appState.solarTime = 0;
    appState.diurnalEnabled = true;
    const spy = countCalls(envGrid, 'recomputeLight');
    const angles = [];
    const ticks = Math.round(CONFIG.DIURNAL.DAY_SECONDS / CONFIG.TICK_INTERVAL_SECONDS); // 240
    let prevCount = 0;
    for (let i = 0; i < ticks; i++) {
      sim.stepOnce();
      if (spy.count !== prevCount) { angles.push(envGrid.getLightAngleDeg()); prevCount = spy.count; }
    }
    let stepsOk = true;
    for (let i = 1; i < angles.length; i++) {
      if (!near(Math.abs(angles[i] - angles[i - 1]), CONFIG.DIURNAL.ANGLE_QUANTUM_DEG, 1e-9)) stepsOk = false;
    }
    assert(spy.count <= 181 && spy.count < ticks, `full day: ${spy.count} light passes over ${ticks} ticks (<= 181)`, 'A2');
    assert(stepsOk && angles.length > 100, `every recompute moves the sun by exactly 2° (${angles.length} steps)`, 'A2');
    assert(near(appState.solarTime, 0, 1e-9) || near(appState.solarTime, 1, 1e-9),
      `solarTime wraps after one full day (${appState.solarTime.toFixed(6)})`, 'A2');
  }
  {
    const { w, sim, envGrid, appState } = makeSim('FOREST');
    const CONFIG = w.CONFIG;
    appState.diurnalEnabled = true;
    appState.solarTime = 0.25;
    sim.stepOnce();
    const noon = envGrid.getIncidentLight();
    const noonAngle = envGrid.getLightAngleDeg();
    appState.solarTime = 0.75;
    sim.stepOnce();
    const night = envGrid.getIncidentLight();
    const topNight = envGrid.cells[5].light;
    const soilNight = envGrid.cells[50 * COLS + 5].light;
    appState.solarTime = 0.51;
    sim.stepOnce();
    const dusk = envGrid.getIncidentLight();
    appState.solarTime = 0.03;
    sim.stepOnce();
    const dawn = envGrid.getIncidentLight();
    assert(near(noon, 1, 1e-6) && Math.abs(noonAngle - 90) <= 2, `noon: incident ${noon.toFixed(3)}, sun ${noonAngle}°`, 'A2');
    assert(near(night, CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR) && near(topNight, night) && soilNight > 0,
      `night: incident light floored at ${night} (sky row ${topNight.toFixed(2)}, soil ${soilNight.toFixed(3)} > 0)`, 'A2');
    assert(dawn > night && dawn < 1 && dusk <= dawn + 1e-9,
      `twilight ramps progressively (dusk ${dusk.toFixed(3)}, dawn ${dawn.toFixed(3)})`, 'A2');
    assert(sim.getSolarState().isNight === false && sim.getSolarState().enabled === true, 'getSolarState() reports day/enabled', 'A2');

    // External sun edits are adopted into solarTime (no snap-back).
    envGrid.setLightAngleDeg(150);
    sim.stepOnce();
    assert(Math.abs(envGrid.getLightAngleDeg() - 150) <= 2 && Math.abs(appState.solarTime - 150 / 360) < 0.01,
      `external sun edit adopted (angle ${envGrid.getLightAngleDeg()}°, solarTime ${appState.solarTime.toFixed(4)})`, 'A2');

    appState.diurnalEnabled = false;
    sim.stepOnce();
    assert(envGrid.getIncidentLight() === 1 && envGrid.cells[5].light === 1, 'disabling the cycle restores full daylight', 'A2');
  }

  // -------------------------------------------------------------------------
  // A3 — Wind vector + canopy density snapshot
  // -------------------------------------------------------------------------
  console.log('\n[A3] Wind & canopy snapshot');
  {
    const { w, envGrid, sim } = makeSim('FOREST');
    const wind0 = envGrid.getWindVector();
    envGrid.setWindVector(0.6, -0.2);
    const wv = envGrid.getWindVector();
    assert(wind0.windX === 0 && wind0.windY === 0 && wv.windX === 0.6 && wv.windY === -0.2, 'setWindVector/getWindVector round-trip (default calm)', 'A3');
    const snap = envGrid.createSnapshot();
    const air = snap.readAtPixel(480, 100);
    const soil = snap.readAtPixel(480, 550);
    assert(Object.isFrozen(snap) && snap.windX === 0.6 && snap.windY === -0.2, 'snapshot is frozen and carries top-level wind', 'A3');
    assert(air.windX === 0.6 && air.windY === -0.2 && soil.windX === 0 && soil.windY === 0,
      'readAtPixel: AIR cells feel the wind, substrate cells do not', 'A3');
    assert(['light', 'nutrients', 'opacity', 'lightDirX', 'lightDirY', 'flowX', 'flowY', 'isObstacle', 'isAnchorable', 'substrateType']
      .every((k) => k in air), 'readCell keeps every legacy field', 'A3');
    envGrid.setWindVector(5, -5);
    const c1 = envGrid.getWindVector();
    envGrid.setWindVector(NaN, 'x');
    const c2 = envGrid.getWindVector();
    assert(c1.windX === 1 && c1.windY === -1 && c2.windX === 0 && c2.windY === 0, 'wind clamps to [-1, 1]; junk -> 0', 'A3');

    envGrid.setWindVector(0.3, 0);
    const ex = envGrid.exportOverrides();
    envGrid.setWindVector(0, 0);
    const exCalm = envGrid.exportOverrides();
    envGrid.importOverrides(ex);
    const restored = envGrid.getWindVector().windX;
    envGrid.importOverrides(exCalm);
    assert(Array.isArray(ex.wind) && ex.wind[0] === 0.3 && !('wind' in exCalm) && restored === 0.3 && envGrid.windX === 0,
      'exportOverrides emits optional `wind` only when non-calm; legacy payloads import calm', 'A3');

    // Canopy density: fixed 5x5 window mean of plant opacity (rocks excluded).
    const s0 = envGrid.createSnapshot();
    assert(s0.readCanopyDensity(480, 200) === 0 && s0.readCanopyDensity(-50, 200) === 0 && s0.readCanopyDensity(480, 9999) === 0,
      'canopy density is 0 on empty sky and outside the grid', 'A3');
    envGrid.addOpacity(470, 200, 490, 200, 0.5); // cells (47..49, 20)
    const d = envGrid.createSnapshot().readCanopyDensity(485, 205);
    assert(near(d, (3 * 0.5) / 25), `density = mean over 25 cells (${d.toFixed(3)})`, 'A3');
    for (let y = 30; y <= 34; y++) for (let x = 10; x <= 14; x++) envGrid.paintObstacle(x, y, true);
    assert(envGrid.createSnapshot().readCanopyDensity(125, 325) === 0, 'rock cells do not count as canopy', 'A3');

    // O(1): query cost is independent of plant count (no plant iteration).
    const inB = countCalls(envGrid, 'inBounds');
    envGrid.createSnapshot().readCanopyDensity(485, 205);
    const callsEmpty = inB.count;
    inB.restore();
    sim.loadExperiment('canopy_competition');
    for (let i = 0; i < 30; i++) sim.stepOnce();
    const inB2 = countCalls(envGrid, 'inBounds');
    envGrid.createSnapshot().readCanopyDensity(485, 205);
    const callsGrown = inB2.count;
    inB2.restore();
    const src = envGrid.createSnapshot().readCanopyDensity.toString();
    assert(callsEmpty === 26 && callsGrown === 26 && !/plants/.test(src) && !('plants' in envGrid),
      `readCanopyDensity touches a fixed 25-cell window (${callsEmpty} vs ${callsGrown} bound checks) and never reads plants`, 'A3');
  }
  {
    const { envGrid } = makeSim('CORAL_REEF');
    envGrid.setWindVector(0.8, 0);
    const water = envGrid.createSnapshot().readAtPixel(480, 200);
    assert(water.substrateType === 'WATER' && water.windX === 0 && water.flowX === 0.4,
      'CORAL_REEF water cells keep flowX/flowY and report zero wind', 'A3');
  }

  // -------------------------------------------------------------------------
  // A4 — Interactive pruning (CONFIG.TOOLS.PRUNE + simEngine.pruneAt)
  // -------------------------------------------------------------------------
  console.log('\n[A4] Pruning');
  {
    const { w, appState, sim } = makeSim('FOREST');
    const CONFIG = w.CONFIG;
    let mutated = true;
    try { CONFIG.TOOLS.PRUNE = 'X'; } catch { /* strict-mode TypeError on frozen object */ }
    mutated = CONFIG.TOOLS.PRUNE !== 'PRUNE';
    assert(CONFIG.TOOLS.PRUNE === 'PRUNE' && Object.isFrozen(CONFIG.TOOLS) && !mutated && Object.isFrozen(CONFIG.DIURNAL),
      'CONFIG.TOOLS.PRUNE exists and CONFIG stays deep-frozen', 'A4');
    appState.activeTool = CONFIG.TOOLS.PRUNE;
    assert(appState.activeTool === 'PRUNE', 'AppState accepts the PRUNE tool', 'A4');
    const empty = sim.pruneAt(480, 300);
    const bad = sim.pruneAt(NaN, 300);
    assert(empty.prunedCount === 0 && empty.cutSegments === 0 && empty.freedNutrients === 0 && bad.cutSegments === 0,
      'pruneAt on empty scene / NaN returns zeros', 'A4');
  }
  {
    // Synthetic canopy shading a light-demanding seedling: pruning it wakes it.
    // The fern itself is now shade-tolerant (minLight 0.10, grows in the
    // understory), so this fixture raises its light need back to 0.28.
    const { w, sim, envGrid, turtleRenderer } = makeSim('FOREST');
    const fern = sim.spawnPlant(480, 470, 'forest_pioneer');
    fern.preset = Object.assign({}, fern.preset, { minLight: 0.28 });
    const tree = sim.spawnPlant(300, 470, 'forest_canopy');
    for (let i = 0; i < 2; i++) sim.stepOnce();
    tree.growing = false;
    tree.apices = [];
    const bx = tree.x;
    const by = tree.y;
    const W = 10;
    tree.segments = [
      { x1: bx, y1: by, x2: bx, y2: 300, width: 12, isRoot: false, depth: 0, kind: 'shoot' },
      { x1: bx, y1: 300, x2: 420, y2: 300, width: W, isRoot: false, depth: 1, kind: 'shoot' },
      { x1: 420, y1: 300, x2: 560, y2: 300, width: W, isRoot: false, depth: 2, kind: 'shoot' },
      { x1: 560, y1: 300, x2: 560, y2: 310, width: W, isRoot: false, depth: 3, kind: 'shoot' },
      { x1: 560, y1: 310, x2: 400, y2: 310, width: W, isRoot: false, depth: 4, kind: 'shoot' },
      { x1: 400, y1: 310, x2: 400, y2: 320, width: W, isRoot: false, depth: 5, kind: 'shoot' },
      { x1: 400, y1: 320, x2: 560, y2: 320, width: W, isRoot: false, depth: 6, kind: 'shoot' }
    ];
    sim.rebuildCanopyOpacity();
    envGrid.recomputeLight();
    for (let i = 0; i < 3; i++) sim.stepOnce();
    const fernLightBefore = envGrid.getCellAt(480, 450).light;
    const dormantBefore = fern.apices.filter((a) => a.kind !== 'root' && a.state === 'DORMANT').length;
    const fernSegsBefore = fern.segments.length;
    const soilBefore = envGrid.cells[48 * COLS + 48].nutrients;
    assert(fernLightBefore < 0.28 && dormantBefore > 0,
      `canopy shades the fern (light ${fernLightBefore.toFixed(3)}, ${dormantBefore} dormant apices)`, 'A4');

    const renderSpy = { count: 0, plants: null };
    turtleRenderer.rebuildAll = (plants) => { renderSpy.count += 1; renderSpy.plants = plants; };
    const recompute = countCalls(envGrid, 'recomputeLight');
    const res = sim.pruneAt(480, 305, 18);
    recompute.restore();
    const fernLightAfter = envGrid.getCellAt(480, 450).light;
    assert(res.prunedCount === 1 && res.cutSegments === 5, `pruneAt cuts the 3 hit spans + their descendant chain (${JSON.stringify(res)})`, 'A4');
    assert(tree.segments.length === 2 && tree.segments[0].y2 === 300 && tree.segments[1].x2 === 420 &&
      fern.segments.length === fernSegsBefore,
      'seed collar and the out-of-reach parent span survive; the fern below is untouched', 'A4');
    assert(recompute.count === 1 && fernLightAfter > 0.9, `light recomputed once, understory relit (${fernLightAfter.toFixed(3)})`, 'A4');
    assert(envGrid.getCellAt(480, 300).opacity === 0 && envGrid.getCellAt(480, 320).opacity === 0, 'pruned canopy opacity removed from the grid', 'A4');
    assert(res.freedNutrients > 0 && near(envGrid.cells[48 * COLS + 48].nutrients - soilBefore, res.freedNutrients / 3, 1e-6),
      `litter nutrients returned to the surface soil (${res.freedNutrients.toFixed(4)})`, 'A4');
    assert(renderSpy.count === 1 && renderSpy.plants === sim.plants, 'turtleRenderer.rebuildAll(plants) invoked exactly once', 'A4');

    sim.stepOnce();
    sim.stepOnce();
    const dormantAfter = fern.apices.filter((a) => a.kind !== 'root' && a.state === 'DORMANT').length;
    assert(dormantAfter === 0 && sim.metrics.lastTickStats.dormantShade === 0,
      `shaded fern wakes after pruning (${dormantBefore} -> ${dormantAfter} dormant)`, 'A4');
    assert(sim.lastPrune.cutSegments === 5, 'simEngine.lastPrune mirrors the last result', 'A4');
  }
  {
    // Fallback renderer path + plant.pruneBranch delegation.
    const { sim, turtleRenderer } = makeSim('FOREST');
    sim.loadExperiment('canopy_competition');
    for (let i = 0; i < 60; i++) sim.stepOnce();
    const tree = sim.plants[0];
    const shoots = tree.segments.filter((s) => !s.isRoot);
    const top = shoots.reduce((m, s) => (s.y2 < m.y2 ? s : m), shoots[0]);
    const clear = countCalls(turtleRenderer, 'clearLayer');
    const build = countCalls(turtleRenderer, 'buildGeometry');
    const segBefore = tree.segments.length;
    const res = sim.pruneAt(top.x2, top.y2, 18);
    const alive = sim.plants.filter((p) => p.alive && p.segments.length > 0).length;
    assert(res.cutSegments > 0 && tree.segments.length === segBefore - res.cutSegments,
      `real canopy: pruning the crown top removes ${res.cutSegments} segments`, 'A4');
    assert(clear.count === 1 && build.count === alive, `fallback redraw: clearLayer once + buildGeometry per plant (${build.count})`, 'A4');
    const total = sim.plants.reduce((a, p) => a + p.segments.length, 0);
    assert(sim.metrics.totalSegments === total && tree.segments.every((s) => Number.isFinite(s.x2)), 'metrics stay consistent after pruning', 'A4');
    let threw = false;
    try { for (let i = 0; i < 5; i++) sim.stepOnce(); } catch { threw = true; }
    assert(!threw, 'simulation keeps ticking after a prune', 'A4');

    // Opacity rebuild equals the incremental field built during growth.
    const { sim: s2, envGrid: g2 } = makeSim('FOREST');
    s2.loadExperiment('canopy_competition');
    for (let i = 0; i < 50; i++) s2.stepOnce();
    const inc = g2.cells.map((c) => c.opacity);
    s2.rebuildCanopyOpacity();
    const maxDiff = g2.cells.reduce((m, c, i) => Math.max(m, Math.abs(c.opacity - inc[i])), 0);
    assert(maxDiff < 1e-9, `rebuildCanopyOpacity() reproduces the incremental shade field (max diff ${maxDiff.toExponential(1)})`, 'A4');

    // Delegation to a future LSystem hook.
    const p = s2.plants[0];
    let hookArgs = null;
    p.pruneBranch = (hits, ctx) => {
      hookArgs = { hits, ctx };
      const removed = hits.map((i) => p.segments[i]);
      p.segments = p.segments.filter((_, i) => !hits.includes(i));
      return removed;
    };
    const ps = p.segments.filter((s) => !s.isRoot);
    const t2 = ps.reduce((m, s) => (s.y2 < m.y2 ? s : m), ps[0]);
    const r2 = s2.pruneAt(t2.x2, t2.y2, 10);
    assert(hookArgs && Array.isArray(hookArgs.hits) && hookArgs.ctx.radius === 10 && r2.cutSegments === hookArgs.hits.length,
      `plant.pruneBranch(hits, { x, y, radius }) is delegated (${r2.cutSegments} cut)`, 'A4');
  }
  {
    // Brush integration: PRUNE apply, drag throttle, particle hook, cursor.
    const { w, appState, sim, brush, particleSystem } = makeSim('FOREST');
    sim.loadExperiment('canopy_competition');
    for (let i = 0; i < 60; i++) sim.stepOnce();
    appState.activeTool = w.CONFIG.TOOLS.PRUNE;
    const tree = sim.plants[0];
    const shoots = tree.segments.filter((s) => !s.isRoot);
    const top = shoots.reduce((m, s) => (s.y2 < m.y2 ? s : m), shoots[0]);
    let fx = 0;
    particleSystem.emitPruneEffect = () => { fx += 1; };
    const pr = countCalls(sim, 'pruneAt');
    brush.onPointerDown(top.x2, top.y2);
    brush.onPointerMove(top.x2 + 2, top.y2);
    brush.onPointerMove(top.x2 + 12, top.y2);
    brush.onPointerUp(top.x2 + 12, top.y2);
    assert(pr.count === 2 && brush.lastPruneResult && brush.lastPruneResult.cutSegments >= 0,
      `PRUNE brush: click prunes, drag re-prunes only after half a radius (${pr.count} calls)`, 'A4');
    assert(fx >= 1, 'optional particleSystem.emitPruneEffect hook fires on cuts', 'A4');
    let threw = false;
    try { brush.drawCursor(400, 300); } catch { threw = true; }
    assert(!threw, 'PRUNE scissor reticle draws without errors', 'A4');
  }

  // -------------------------------------------------------------------------
  // A5 — Rock eraser + scene serialization compatibility
  // -------------------------------------------------------------------------
  console.log('\n[A5] Obstacle eraser');
  {
    const { w, appState, envGrid, brush, sim } = makeSim('FOREST');
    const S = w.CONFIG.SUBSTRATES;
    assert(envGrid.hasObstacles() === false, 'fresh grid reports no obstacles', 'A5');
    appState.activeTool = w.CONFIG.TOOLS.OBSTACLE;
    brush.onPointerDown(480, 200);
    brush.onPointerUp(480, 200);
    const rock = envGrid.getCellAt(480, 200);
    const shadowed = envGrid.getCellAt(480, 260).light;
    brush.onPointerDown(480, 200, { erase: true });
    brush.onPointerUp(480, 200);
    const cleared = envGrid.getCellAt(480, 200);
    assert(rock === cleared && !cleared.isObstacle && cleared.substrateType === S.AIR && cleared.opacity === 0 && !cleared.isAnchorable,
      'erase restores AIR above the surface', 'A5');
    assert(shadowed === 0 && envGrid.getCellAt(480, 260).light === 1, 'erasing removes the rock shadow (light recomputed)', 'A5');

    brush.onPointerDown(300, 520);
    brush.onPointerUp(300, 520);
    const plantableWithRock = envGrid.isPlantablePixel(300, 520);
    brush.eraseMode = true;
    brush.onPointerDown(300, 520);
    brush.onPointerUp(300, 520);
    brush.eraseMode = false;
    const soilCell = envGrid.getCellAt(300, 520);
    assert(!plantableWithRock && soilCell.substrateType === S.SOIL && soilCell.isAnchorable && envGrid.isPlantablePixel(300, 520),
      'eraseMode restores plantable SOIL below the surface', 'A5');

    // Drag latch: erase chosen at pointer down persists through the drag.
    brush.onPointerDown(600, 150);
    brush.onPointerUp(600, 150);
    brush.onPointerDown(600, 150, { erase: true });
    brush.onPointerMove(620, 150);
    brush.onPointerUp(620, 150);
    assert(!envGrid.getCellAt(600, 150).isObstacle && !envGrid.getCellAt(620, 150).isObstacle, 'erase is latched for the whole drag', 'A5');

    envGrid.addOpacity(100, 100, 100, 100, 0.4);
    const changed = envGrid.paintObstacle(10, 10, false);
    assert(changed === false && near(envGrid.cells[10 * COLS + 10].opacity, 0.4), 'erasing a non-rock cell is a no-op (canopy opacity kept)', 'A5');

    // Obstacle counter stays in sync and gates the validation raycast.
    const { w: w2, envGrid: g2, sim: sim2 } = makeSim('FOREST');
    g2.paintObstacle(30, 30, true);
    g2.paintObstacle(31, 30, true);
    g2.paintObstacle(31, 30, true); // idempotent repaint must not double-count
    assert(g2.hasObstacles() && g2._obstacleCount === 2, `hasObstacles()/count track rock cells (${g2._obstacleCount})`, 'A5');
    // A shoot crossing a rock column is still blocked (the raycast is not skipped).
    const blocked = sim2._validateSegment(
      { biomeId: 'FOREST', energy: 1, x: 300, y: 560, preset: {}, addEnergy() {} },
      { isRoot: false, depth: 1, x1: 295, y1: 305, x2: 315, y2: 305, energyCost: 0.02 }
    );
    g2.paintObstacle(30, 30, false);
    g2.paintObstacle(31, 30, false);
    assert(blocked.ok === false && blocked.reason === 'obstacle' && !g2.hasObstacles() && g2._obstacleCount === 0,
      'raycast still blocks through rocks; erasing both clears the counter', 'A5');
    let threw = false;
    try { brush.drawCursor(400, 300, { erase: true }); } catch { threw = true; }
    assert(!threw, 'eraser cursor preview draws without errors', 'A5');

    // Scene round-trip after erase + wind (v1, < 35 KB).
    sim.loadExperiment('canopy_competition');
    envGrid.paintObstacle(20, 20, true);
    envGrid.paintObstacle(21, 20, true);
    envGrid.paintObstacle(21, 20, false);
    envGrid.setWindVector(0.4, 0);
    const scene = sim.exportScene();
    const bytes = Buffer.byteLength(JSON.stringify(scene));
    const back = makeSim('FOREST');
    back.sim.importScene(scene);
    const obs = back.envGrid.exportOverrides().obstacles;
    assert(scene.version === 1 && bytes < 35 * 1024 && obs.length === 1 && obs[0][0] === 20 && back.envGrid.windX === 0.4,
      `exportScene/importScene round-trip keeps erased rocks and wind (${bytes} B)`, 'A5');
  }
  {
    const { envGrid } = makeSim('CORAL_REEF');
    envGrid.paintObstacle(30, 20, true);
    envGrid.setFlowVector(29, 20, 0.9, -0.1);
    envGrid.paintObstacle(30, 20, false);
    const c = envGrid.cells[20 * COLS + 30];
    const { envGrid: arid } = makeSim('ARID_CAVE');
    arid.paintObstacle(40, 52, true);
    arid.paintObstacle(40, 52, false);
    const sand = arid.cells[52 * COLS + 40];
    assert(c.substrateType === 'WATER' && c.flowX === 0.9 && c.flowY === -0.1 && sand.substrateType === 'SAND' && sand.isAnchorable,
      'reef erase restores WATER with the neighbor current; arid erase restores SAND', 'A5');
  }
  {
    // Rock impact on existing plants: pruning hit shoots/roots, crushing buried non-lithophytes,
    // keeping rock-anchored lichens, and nutrient equilibrium capping at appState.nutrientAvailability.
    const { w, sim, envGrid, brush, appState } = makeSim('FOREST');
    for (let i = 0; i < 120; i++) envGrid.update(0.25, { nutrientAvailability: 0.7 });
    const soilSample = envGrid.cells[52 * COLS + 50];
    assert(soilSample.nutrients <= 0.75 && soilSample._fertilized === false,
      `soil nutrients regenerate toward target 0.70 without saturating to 1.0 (got ${soilSample.nutrients.toFixed(3)})`, 'A5');

    const tree = sim.spawnPlant(400, 480, 'forest_canopy');
    const fern = sim.spawnPlant(700, 480, 'forest_pioneer');
    for (let i = 0; i < 35; i++) sim.stepOnce();
    const treeSegsBefore = tree.segments.length;
    const topShoot = tree.segments.filter((s) => !s.isRoot).reduce((m, s) => (s.y2 < m.y2 ? s : m), tree.segments[0]);
    const deepRoot = tree.segments.filter((s) => s.isRoot).reduce((m, s) => (s.y2 > m.y2 ? s : m), tree.segments[0]);

    appState.activeTool = w.CONFIG.TOOLS.OBSTACLE;
    brush.onPointerDown(topShoot.x2, topShoot.y2);
    brush.onPointerUp(topShoot.x2, topShoot.y2);
    assert(tree.alive && tree.segments.length < treeSegsBefore,
      `painting rock over tree canopy prunes intersecting branches (${treeSegsBefore} -> ${tree.segments.length})`, 'A5');

    brush.onPointerDown(deepRoot.x2, deepRoot.y2);
    brush.onPointerUp(deepRoot.x2, deepRoot.y2);
    assert(tree.rootNodes.every((rn) => !envGrid.getCellAt(rn.x, rn.y)?.isObstacle),
      'painting rock over roots severs buried rootNodes', 'A5');

    brush.onPointerDown(fern.x, fern.y);
    brush.onPointerUp(fern.x, fern.y);
    assert(!sim.plants.includes(fern), 'painting rock over non-lithophyte seed base crushes and removes the plant', 'A5');

    // Replay preserves rock impact on existing plants
    const scene = sim.exportScene();
    const re = makeSim('FOREST');
    re.sim.importScene(scene);
    assert(re.sim.plants.length === sim.plants.length &&
      re.sim.plants[0].segments.length === tree.segments.length,
      `rock impact replays identically (${sim.plants.length} plants, ${tree.segments.length} segs)`, 'A5');
  }
  {
    // AppState.rockMode / rockRadius, PRUNE decoupling, and lithophyte/coral cleanup on rock erase.
    const { w, sim, envGrid, brush, appState } = makeSim('ARID_CAVE');
    assert(appState.rockMode === 'place' && appState.rockRadius === 2,
      'AppState initializes rockMode="place" and rockRadius=2', 'A5');
    appState.rockMode = 'bogus';
    appState.rockRadius = 99;
    assert(appState.rockMode === 'place' && appState.rockRadius === 3,
      'AppState validates rockMode and clamps rockRadius to [1..3]', 'A5');

    // Brush size 1 (3x3 cell circle) vs size 3 (7x7 cell circle)
    appState.activeTool = w.CONFIG.TOOLS.OBSTACLE;
    appState.rockRadius = 1;
    brush.onPointerDown(205, 445);
    brush.onPointerUp(205, 445);
    assert(envGrid.getCellAt(205, 445).isObstacle && !envGrid.getCellAt(235, 445).isObstacle,
      'rockRadius=1 paints compact 1-cell radius rock', 'A5');

    // Seed arid_lichen on elevated rock (row 43 -> y = 435), grow, then erase via appState.rockMode='erase'
    const lichen = sim.spawnPlant(205, 400, 'arid_lichen');
    assert(Boolean(lichen) && lichen.y < envGrid._surfaceRow() * envGrid.cell,
      `arid_lichen anchors on elevated rock (y=${lichen?.y})`, 'A5');
    for (let i = 0; i < 15; i++) sim.stepOnce();
    assert(lichen.segments.length > 0, 'elevated lichen grows aerial segments on rock', 'A5');

    // Decoupling: rockMode='erase' (or brush.eraseMode=true) must NOT turn PRUNE into uproot.
    appState.rockMode = 'erase';
    brush.eraseMode = true;
    appState.activeTool = w.CONFIG.TOOLS.PRUNE;
    const cactus = sim.spawnPlant(500, 480, 'arid_cactus');
    for (let i = 0; i < 20; i++) sim.stepOnce();
    brush.onPointerDown(cactus.x, cactus.y); // normal click near collar without Shift/right-click
    brush.onPointerUp(cactus.x, cactus.y);
    assert(cactus.alive && sim.plants.includes(cactus),
      'rock eraseMode does NOT leak into PRUNE uproot mode', 'A5');
    brush.eraseMode = false;

    // Switch back to OBSTACLE with rockMode='erase' & rockRadius=3 and erase the elevated rock
    appState.activeTool = w.CONFIG.TOOLS.OBSTACLE;
    appState.rockRadius = 3;
    brush.onPointerDown(205, 445);
    brush.onPointerUp(205, 445);
    assert(!envGrid.getCellAt(205, 435).isObstacle && !sim.plants.includes(lichen) && !lichen.alive,
      'erasing elevated rock via rockMode="erase" removes rock and recycles unsupported lichen', 'A5');

    // Export/import replay stays deterministic after erasing rock + lichen
    const erasedScene = sim.exportScene();
    const reErased = makeSim('ARID_CAVE');
    reErased.sim.importScene(erasedScene);
    assert(reErased.sim.plants.length === sim.plants.length &&
      reErased.envGrid.hasObstacles() === envGrid.hasObstacles(),
      'rock erase + lithophyte removal replays deterministically', 'A5');
  }
  {
    // CORAL_REEF: elevated coral is recycled on rock erase, seabed coral on REEF survives.
    const { w, sim, envGrid, brush, appState } = makeSim('CORAL_REEF');
    const surf = envGrid._surfaceRow();
    envGrid.paintObstacleCircle(30, surf - 4, true, 1); // elevated rock at row 44
    envGrid.paintObstacleCircle(70, surf + 1, true, 1); // seabed rock top at row 48 (REEF)
    envGrid.recomputeLight();
    const elevCoral = sim.spawnPlant(305, 400, 'coral_fan');
    const floorCoral = sim.spawnPlant(705, 400, 'coral_fan');
    for (let i = 0; i < 12; i++) sim.stepOnce();
    appState.activeTool = w.CONFIG.TOOLS.OBSTACLE;
    appState.rockMode = 'erase';
    appState.rockRadius = 2;
    brush.onPointerDown(305, (surf - 4) * 10 + 5);
    brush.onPointerUp(305, (surf - 4) * 10 + 5);
    brush.onPointerDown(705, surf * 10 + 5);
    brush.onPointerUp(705, surf * 10 + 5);
    assert(!sim.plants.includes(elevCoral) && sim.plants.includes(floorCoral),
      'erasing elevated reef rock recycles floating coral while seabed rock erase preserves REEF-supported coral', 'A5');

    // Tick-0 rock erase removes tick-0 rock-anchored seed so export/import does not drop it on floor
    const { w: w0, sim: sim0, envGrid: g0, brush: b0, appState: a0 } = makeSim('ARID_CAVE');
    g0.paintObstacleCircle(40, g0._surfaceRow() - 4, true, 1);
    sim0.spawnPlant(405, 400, 'arid_lichen');
    a0.activeTool = w0.CONFIG.TOOLS.OBSTACLE;
    a0.rockMode = 'erase';
    b0.onPointerDown(405, (g0._surfaceRow() - 4) * 10 + 5);
    b0.onPointerUp(405, (g0._surfaceRow() - 4) * 10 + 5);
    const s0 = sim0.exportScene();
    assert(s0.seeds.length === 0 && sim0.plants.length === 0,
      'erasing rock at tick 0 drops orphaned rock-anchored seed from exportScene', 'A5');
  }

  // -------------------------------------------------------------------------
  // A6 — Responsive pointer mapping (sketch.js)
  // -------------------------------------------------------------------------
  console.log('\n[A6] Responsive pointer mapping');
  {
    const w = createWorld([
      'src/config.js', 'src/ui/AppState.js', 'src/lsystem/Ecosystems.js',
      'src/environment/EnvironmentGrid.js', 'src/lsystem/LSystemEngine.js',
      'src/lsystem/TurtleRenderer.js', 'src/ui/ParticleSystem.js', 'src/core/ApiClient.js',
      'src/core/SimulationEngine.js', 'src/environment/BrushTool.js', 'src/ui/UIManager.js',
      'sketch.js'
    ]);
    const rectEl = (left, top, width, height) => ({ getBoundingClientRect: () => ({ left, top, width, height }) });
    const half = rectEl(100, 50, W / 2, H / 2);
    const p1 = w._toLogicalCoords({ clientX: 100 + W / 4, clientY: 50 + H / 4 }, -1, -1, half);
    const big = rectEl(0, 0, W * 2, H * 2);
    const p2 = w._toLogicalCoords({ clientX: W, clientY: H / 2 }, -1, -1, big);
    const p3 = w._toLogicalCoords({ changedTouches: [{ clientX: 100 + W / 2, clientY: 50 + H / 2 }] }, -1, -1, half);
    assert(p1.x === W / 2 && p1.y === H / 2, `half-size CSS box maps to logical (${W / 2}, ${H / 2}) -> (${p1.x}, ${p1.y})`, 'A6');
    assert(p2.x === W / 2 && p2.y === H / 4, `2x CSS box maps to logical (${W / 2}, ${H / 4}) -> (${p2.x}, ${p2.y})`, 'A6');
    assert(p3.x === W && p3.y === H, 'TouchEvent changedTouches[0] is mapped', 'A6');
    const f1 = w._toLogicalCoords({ clientX: 10, clientY: 10 }, 7, 8, rectEl(0, 0, 0, 0));
    const f2 = w._toLogicalCoords({ clientX: 10, clientY: 10 }, 7, 8, null);
    const f3 = w._toLogicalCoords(null, 7, 8, half);
    const f4 = w._toLogicalCoords({ clientX: undefined }, 7, 8, half);
    assert([f1, f2, f3, f4].every((p) => p.x === 7 && p.y === 8), 'falls back to (mouseX, mouseY) for 0x0 box / no element / no coordinates', 'A6');
    assert(w._insideCanvas({ x: 0, y: 0 }) && !w._insideCanvas({ x: W, y: 10 }) && !w._insideCanvas({ x: 5, y: -1 }),
      `_insideCanvas() bounds are [0, ${W}) x [0, ${H})`, 'A6');
    assert(w._pointerOpts({ shiftKey: true }).erase && w._pointerOpts({ button: 2 }).erase && !w._pointerOpts({ button: 0 }).erase,
      'Shift or right button request rock erasing', 'A6');

    // Integration: p5 mouse hooks forward logical coordinates to BrushTool.
    const calls = [];
    w.__fakeCanvas = half;
    w.__fakeBrush = {
      onPointerDown: (x, y, o) => calls.push(['down', x, y, o.erase]),
      onPointerMove: (x, y, o) => calls.push(['move', x, y, o.erase]),
      onPointerUp: (x, y) => calls.push(['up', x, y])
    };
    w.mouseX = 999;
    w.mouseY = 999;
    vm.runInContext('canvasEl = __fakeCanvas; brushTool = __fakeBrush;', w);
    w.mousePressed({ target: half, clientX: 100 + W / 4, clientY: 50 + H / 4, shiftKey: true });
    w.mouseDragged({ target: half, clientX: 100, clientY: 50 });
    w.mouseReleased({ target: half, clientX: 100 + W / 2, clientY: 50 + H / 2 - 1 });
    w.mousePressed({ target: half, clientX: 100 + W / 2 + 40, clientY: 200 }); // outside the displayed box
    w.mousePressed({ target: {}, clientX: 100 + W / 4, clientY: 50 + H / 4 });   // not the canvas
    assert(calls.length === 3 &&
      calls[0].join() === `down,${W / 2},${H / 2},true` && calls[1].join() === 'move,0,0,false' && calls[2][1] === W && calls[2][2] === H - 2,
      `mousePressed/mouseDragged/mouseReleased use scaled logical coordinates (${JSON.stringify(calls)})`, 'A6');

    // Integration: Rock Drawer lifecycle (open on OBSTACLE, mode/size selection, close on outside click/tool switch).
    const makeDomNode = (tag = 'div') => {
      const classes = new Set();
      const listeners = new Map();
      const props = new Map();
      const node = {
        tagName: tag.toUpperCase(),
        children: [],
        dataset: {},
        hidden: false,
        style: {
          setProperty: (k, v) => props.set(k, v),
          getPropertyValue: (k) => props.get(k) || ''
        },
        classList: {
          add: (...xs) => xs.forEach((x) => classes.add(x)),
          remove: (...xs) => xs.forEach((x) => classes.delete(x)),
          toggle: (x, f) => { const on = f === undefined ? !classes.has(x) : Boolean(f); if (on) classes.add(x); else classes.delete(x); return on; },
          contains: (x) => classes.has(x)
        },
        appendChild(c) { c.parentNode = node; this.children.push(c); return c; },
        append(...cs) { cs.forEach((c) => c && this.appendChild(c)); },
        setAttribute(k, v) { this[k] = String(v); },
        getAttribute(k) { return this[k]; },
        addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
        dispatch(ev, arg = {}) { for (const fn of listeners.get(ev) || []) fn(arg); },
        contains(t) { return t === node || node.children.some((c) => c.contains && c.contains(t)); },
        querySelectorAll(sel) {
          const out = [];
          const walk = (el) => {
            for (const c of el.children || []) {
              if (sel === '[data-rock-mode]' && c.dataset && 'rockMode' in c.dataset) out.push(c);
              else if (sel === '[data-rock-radius]' && c.dataset && 'rockRadius' in c.dataset) out.push(c);
              walk(c);
            }
          };
          walk(node);
          return out;
        },
        getBoundingClientRect: () => ({ left: 12, top: 200, right: 80, bottom: 268, width: 68, height: 68 })
      };
      return node;
    };
    const docListeners = new Map();
    const rockSlot = makeDomNode('button');
    const drawerState = createWorld([
      'src/config.js', 'src/ui/AppState.js', 'src/lsystem/Ecosystems.js',
      'src/environment/EnvironmentGrid.js', 'src/lsystem/LSystemEngine.js',
      'src/lsystem/TurtleRenderer.js', 'src/ui/ParticleSystem.js', 'src/core/ApiClient.js',
      'src/core/SimulationEngine.js', 'src/environment/BrushTool.js', 'src/ui/UIManager.js',
      'sketch.js'
    ]);
    const drApp = new drawerState.AppState();
    drawerState.__drApp = drApp;
    drawerState.__drUi = { refs: { quickToolButtons: { [drawerState.CONFIG.TOOLS.OBSTACLE]: rockSlot } } };
    drawerState.document = {
      body: makeDomNode('body'),
      createElement: (t) => makeDomNode(t),
      addEventListener: (ev, fn) => { if (!docListeners.has(ev)) docListeners.set(ev, []); docListeners.get(ev).push(fn); }
    };
    drawerState.window.addEventListener = () => {};
    vm.runInContext('appState = __drApp; uiManager = __drUi;', drawerState);
    drawerState._setupRockDrawer();
    const rDrawer = vm.runInContext('rockDrawer', drawerState);
    assert(Boolean(rDrawer.el) && rDrawer.el.hidden === true && !rDrawer.open,
      'rockDrawer mounts hidden by default', 'A6');
    drApp.activeTool = drawerState.CONFIG.TOOLS.OBSTACLE;
    assert(rDrawer.open === true && rDrawer.el.hidden === false && rockSlot.getAttribute('aria-expanded') === 'true',
      'rockDrawer opens when OBSTACLE tool becomes active', 'A6');
    const modeBtns = rDrawer.row.querySelectorAll('[data-rock-mode]');
    const sizeBtns = rDrawer.row.querySelectorAll('[data-rock-radius]');
    assert(modeBtns.length === 2 && sizeBtns.length === 3,
      `rockDrawer builds 2 modes and 3 brush sizes (${modeBtns.length}, ${sizeBtns.length})`, 'A6');
    modeBtns[1].dispatch('click');
    sizeBtns[0].dispatch('click');
    assert(drApp.rockMode === 'erase' && drApp.rockRadius === 1 &&
      rockSlot.dataset.rockMode === 'erase' && /tool_rock_erase\.png/.test(rockSlot.style.getPropertyValue('--rock-mode-icon')),
      'rockDrawer updates AppState.rockMode, rockRadius and slot 2 corner badge icon', 'A6');
    // Outside pointerdown closes rockDrawer
    for (const fn of docListeners.get('pointerdown') || []) fn({ target: makeDomNode('canvas') });
    assert(rDrawer.open === false && rDrawer.el.hidden === true,
      'outside pointerdown closes rockDrawer so canvas click applies immediately', 'A6');
  }

  // -------------------------------------------------------------------------
  // A7 — CPU benchmark: 50 canopy trees (> 5,000 segments)
  // -------------------------------------------------------------------------
  console.log('\n[A7] CPU benchmark (50 plants)');
  {
    const { sim, appState, particleSystem } = makeSim('FOREST');
    appState.nutrientAvailability = 1.0;
    appState.tropismStrength = 0.8;
    const spacing = Math.floor((W - 20) / 49); // 19 px at 960, 28 px at 1440
    for (let i = 0; i < 50; i++) sim.spawnPlant(10 + i * spacing, 590, 'forest_canopy');
    const growth = [];
    for (let k = 0; k < 120; k++) {
      const t0 = performance.now();
      sim.runTick(0.25);
      growth.push(performance.now() - t0);
    }
    const segs = sim.metrics.totalSegments;
    const avgGrowth = growth.reduce((a, b) => a + b, 0) / growth.length;
    console.log(`  growth phase: ${growth.length} ticks, avg ${avgGrowth.toFixed(3)} ms, max ${Math.max(...growth).toFixed(2)} ms, ${segs} segments`);
    assert(sim.plants.length === 50 && segs > 5000, `50 plants reach > 5,000 segments (${segs})`, 'A7');
    assert(avgGrowth < 4, `runTick(0.25) growth-phase average < 4 ms (${avgGrowth.toFixed(3)} ms)`, 'A7');

    // Steady state with the diurnal cycle on (extra light passes) + heap check.
    appState.diurnalEnabled = true;
    appState.diurnalSpeed = 4;
    const gc = typeof global.gc === 'function' ? global.gc : null;
    for (let k = 0; k < 100; k++) sim.runTick(0.25); // warm-up
    if (gc) gc();
    const heap0 = process.memoryUsage().heapUsed;
    const steady = [];
    for (let k = 0; k < 600; k++) {
      const t0 = performance.now();
      sim.runTick(0.25);
      steady.push(performance.now() - t0);
    }
    if (gc) gc();
    const heapGrowthMb = (process.memoryUsage().heapUsed - heap0) / (1024 * 1024);
    const avgSteady = steady.reduce((a, b) => a + b, 0) / steady.length;
    console.log(`  steady + diurnal: ${steady.length} ticks, avg ${avgSteady.toFixed(3)} ms, heap delta ${heapGrowthMb.toFixed(2)} MB${gc ? '' : ' (no --expose-gc)'}`);
    assert(avgSteady < 4, `runTick(0.25) steady-state average < 4 ms with diurnal cycle (${avgSteady.toFixed(3)} ms)`, 'A7');
    assert(sim.metrics.totalSegments === segs && particleSystem.particles.length <= 300,
      'no unbounded growth: segment count stable, particles <= 300', 'A7');
    assert(!gc || heapGrowthMb < 4, `heap growth over 600 ticks < 4 MB (${heapGrowthMb.toFixed(2)} MB)`, 'A7');

    const t0 = performance.now();
    const pr = sim.pruneAt(sim.plants[25].x, 300, 18);
    const pruneMs = performance.now() - t0;
    console.log(`  pruneAt on ${segs} segments: ${pruneMs.toFixed(2)} ms (${pr.cutSegments} cut)`);
    assert(pruneMs < 250, `discrete pruneAt (opacity + light + layer rebuild) < 250 ms headless (${pruneMs.toFixed(2)} ms)`, 'A7');
  }

  // -------------------------------------------------------------------------
  // A8 — Gallery pagination (?offset=) + ApiClient paging
  // -------------------------------------------------------------------------
  console.log('\n[A8] Gallery pagination');
  {
    const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
    const db = await imp('api/_lib/db.js');
    const idx = (await imp('api/terrariums/index.js')).default;
    const store = [];
    for (let i = 0; i < 5; i++) {
      store.push({ id: `item${i}xx`, title: `t${i}`, author: 'a', biome_id: i % 2 ? 'FOREST' : 'ARID_CAVE', thumbnail: null, created_at: `2026-01-0${i + 1}T00:00:00Z` });
    }
    const seenSql = [];
    db.setSqlExecutorForTest((strings, ...values) => {
      const q = strings.join('?').replace(/\s+/g, ' ').trim().toUpperCase();
      seenSql.push(q);
      if (q.startsWith('CREATE')) return Promise.resolve([]);
      const sorted = [...store].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      if (q.includes('WHERE BIOME_ID =')) {
        const [biome, limit, offset] = values;
        return Promise.resolve(sorted.filter((r) => r.biome_id === biome).slice(offset, offset + limit));
      }
      const [limit, offset] = values;
      return Promise.resolve(sorted.slice(offset, offset + limit));
    });
    const call = async (url, query) => {
      const res = {
        statusCode: 0, headers: {}, body: null,
        setHeader(k, v) { this.headers[k] = v; },
        end(s) { this.body = JSON.parse(s); }
      };
      await idx({ method: 'GET', url, query, headers: {}, socket: {} }, res);
      return res;
    };
    const p1 = await call('/api/terrariums?limit=2', { limit: '2' });
    const p2 = await call('/api/terrariums?limit=2&offset=2', { limit: '2', offset: '2' });
    const p3 = await call('/api/terrariums', { limit: '2', offset: '4' });
    const ids = [...p1.body.items, ...p2.body.items, ...p3.body.items].map((i) => i.id);
    assert(p1.statusCode === 200 && p1.body.items.length === 2 && p1.body.nextOffset === 2 && p2.body.nextOffset === 4 && p3.body.nextOffset === null,
      `?offset= pages through results (nextOffset ${p1.body.nextOffset} -> ${p2.body.nextOffset} -> ${p3.body.nextOffset})`, 'A8');
    assert(new Set(ids).size === 5 && ids[0] === 'item4xx', 'pages are disjoint and newest-first', 'A8');
    const neg = await call('/api/terrariums', { offset: '-9' });
    const junk = await call('/api/terrariums', { offset: 'abc', biome: 'forest' });
    assert(neg.body.items.length === 5 && junk.body.items.every((i) => i.biomeId === 'FOREST') && junk.body.items.length === 2,
      'invalid offsets fall back to 0; biome filter still applies', 'A8');
    const noUrlQuery = await call('/api/terrariums?offset=3&limit=1', undefined);
    assert(noUrlQuery.body.items.length === 1 && noUrlQuery.body.items[0].id === 'item1xx',
      'offset is parsed from req.url when req.query is absent (Node/Vercel parity)', 'A8');
    assert(/^db;dur=\d+$/.test(p1.headers['Server-Timing'] || ''), `Server-Timing latency header (${p1.headers['Server-Timing']})`, 'A8');
    db.resetDbForTest();

    // Dev server forwards ?offset= exactly like Vercel's req.query.
    const devMod = await imp('scripts/dev-server.mjs');
    db.setSqlExecutorForTest((strings, ...values) => {
      const q = strings.join('?').replace(/\s+/g, ' ').trim().toUpperCase();
      if (q.startsWith('CREATE')) return Promise.resolve([]);
      const [limit, offset] = values;
      return Promise.resolve(store.slice(offset, offset + limit));
    });
    const server = await devMod.createDevServer({ rootDir: ROOT, loadEnv: false });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address();
      const r = await fetch(`http://127.0.0.1:${port}/api/terrariums?limit=2&offset=2`);
      const body = await r.json();
      assert(r.status === 200 && body.items.length === 2 && body.items[0].id === 'item2xx' && body.nextOffset === 4,
        'local dev server: GET /api/terrariums?limit=2&offset=2 -> page 2', 'A8');
    } finally {
      await new Promise((resolve) => server.close(resolve));
      db.resetDbForTest();
    }

    // ApiClient: optional paging options, backward-compatible default call.
    const w = bootSimWorld();
    const api = new w.ApiClient();
    api.isAvailable = true;
    const urls = [];
    api._fetch = async (u) => { urls.push(u); return { ok: true, status: 200, data: { items: [{ id: 'x' }], nextOffset: 12 } }; };
    const legacy = await api.listTerrariums('FOREST');
    const paged = await api.listTerrariums('ALL', { limit: 12, offset: 12 });
    assert(urls[0] === '/api/terrariums?biome=FOREST' && urls[1] === '/api/terrariums?limit=12&offset=12' && paged.nextOffset === 12 && legacy.items.length === 1,
      `ApiClient.listTerrariums(biome, { limit, offset }) (${urls.join(' | ')})`, 'A8');
  }

  console.log(`\nPASS checks: ${passed}  FAIL checks: ${failed}`);
  for (const [k, v] of Object.entries(rubric)) console.log(`  ${k}: ${v ? 'PASS' : 'FAIL'}`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
