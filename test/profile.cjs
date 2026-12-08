// Deterministic performance harness for Phase A optimizations.
// Reproduces the [A7] benchmark scenario (50 forest_canopy trees, 120 growth
// ticks) and reports per-phase timing so each optimization can be verified in
// isolation. Run with `node --expose-gc test/profile.cjs`.
//
// This script does NOT assert thresholds; benchmark_angel.cjs [A7] owns the
// 4 ms gate. Here we surface WHERE the time goes and keep the number stable.
'use strict';

const path = require('path');
const crypto = require('crypto');
const { performance } = require('perf_hooks');
const { bootSimWorld, createWorld, makeGraphics } = require('./harness.cjs');

const { CONFIG: CFG } = createWorld(['src/config.js']);
const W = CFG.CANVAS_WIDTH;
const H = CFG.CANVAS_HEIGHT;

function makeSim(biomeId = 'FOREST') {
  const w = bootSimWorld();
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
  return { w, appState, envGrid, lsystemEngine, turtleRenderer, particleSystem, sim };
}

/** SHA-256 over light/nutrient/opacity fields and every plant segment.
 *  Identical definition to benchmark_angel.cjs fingerprint() — our regression net. */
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

/** Builds the exact [A7] scene: 50 canopy trees evenly spaced on the surface. */
function buildScene(sim) {
  const spacing = Math.floor((W - 20) / 49);
  for (let i = 0; i < 50; i++) sim.spawnPlant(10 + i * spacing, 590, 'forest_canopy');
}

/** Runs the growth phase, returning {avg, p50, p95, max, segments}. */
function runGrowth(sim, ticks = 120) {
  const samples = [];
  for (let k = 0; k < ticks; k++) {
    const t0 = performance.now();
    sim.runTick(0.25);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const sum = samples.reduce((a, b) => a + b, 0);
  return {
    avg: sum / samples.length,
    p50: samples[Math.floor(samples.length * 0.5)],
    p95: samples[Math.floor(samples.length * 0.95)],
    max: samples[samples.length - 1],
    segments: sim.metrics.totalSegments
  };
}

/**
 * Per-phase breakdown. We can't instrument runTick internals without editing
 * the engine, so we approximate the three dominant phases by timing the public
 * sub-steps on a fresh identical world: envGrid.update, plant.step (grammar),
 * and turtleRenderer.buildGeometry. Each phase is measured against the SAME
 * grown scene so the ratios reflect the steady hot path.
 */
function phaseBreakdown() {
  const { sim, envGrid, appState, turtleRenderer } = makeSim('FOREST');
  buildScene(sim);
  for (let k = 0; k < 120; k++) sim.runTick(0.25); // grow to the [A7] state

  const ITERS = 200;
  const snapshot = () => envGrid.createSnapshot();

  // Phase 1: grid physics (runs every tick regardless of plants).
  let t0 = performance.now();
  for (let i = 0; i < ITERS; i++) envGrid.update(0.25, appState);
  const gridMs = (performance.now() - t0) / ITERS;

  // Phase 2: snapshot creation (allocates a frozen facade per tick).
  t0 = performance.now();
  for (let i = 0; i < ITERS; i++) snapshot();
  const snapMs = (performance.now() - t0) / ITERS;

  // Phase 3: grammar step for all plants against a fixed snapshot.
  const snap = snapshot();
  const appParams = { tropismStrength: appState.tropismStrength, nutrientAvailability: appState.nutrientAvailability };
  t0 = performance.now();
  for (let i = 0; i < ITERS; i++) {
    for (const p of sim.plants) p.step(snap, appParams);
  }
  const stepMs = (performance.now() - t0) / ITERS;

  // Phase 4: re-draw all current segments (color parsing hot path).
  const allSegs = sim.plants.map((p) => ({ p, segs: p.segments.filter((s) => !s.isRoot) }));
  t0 = performance.now();
  for (let i = 0; i < ITERS; i++) {
    for (const { p, segs } of allSegs) turtleRenderer.buildGeometry(p, segs);
  }
  const drawMs = (performance.now() - t0) / ITERS;

  return { gridMs, snapMs, stepMs, drawMs, segments: sim.metrics.totalSegments };
}

function main() {
  const gc = typeof global.gc === 'function' ? global.gc : null;

  // Determinism check: two identical worlds must produce the same fingerprint.
  const a = makeSim('FOREST'); buildScene(a.sim);
  const b = makeSim('FOREST'); buildScene(b.sim);
  for (let k = 0; k < 120; k++) { a.sim.runTick(0.25); b.sim.runTick(0.25); }
  const fpA = fingerprint(a.sim);
  const fpB = fingerprint(b.sim);
  console.log('determinism   :', fpA === fpB ? 'OK (identical)' : 'MISMATCH');
  console.log('fingerprint   :', fpA);
  console.log('segments      :', a.sim.metrics.totalSegments);

  // Growth-phase timing (the [A7] gate), averaged over 3 runs.
  const runs = [];
  for (let r = 0; r < 3; r++) {
    const { sim } = makeSim('FOREST');
    buildScene(sim);
    if (gc) gc();
    runs.push(runGrowth(sim));
  }
  const avg = runs.reduce((a, r) => a + r.avg, 0) / runs.length;
  const variance = Math.max(...runs.map((r) => r.avg)) - Math.min(...runs.map((r) => r.avg));
  console.log('\n[growth phase] 3 runs x 120 ticks');
  runs.forEach((r, i) =>
    console.log(`  run${i + 1}: avg ${r.avg.toFixed(3)} ms  p50 ${r.p50.toFixed(3)}  p95 ${r.p95.toFixed(3)}  max ${r.max.toFixed(2)}`));
  console.log(`  mean avg ${avg.toFixed(3)} ms   run-to-run variance ${variance.toFixed(3)} ms`);

  // Per-phase hot-path breakdown.
  const ph = phaseBreakdown();
  const total = ph.gridMs + ph.snapMs + ph.stepMs + ph.drawMs;
  console.log('\n[per-phase, grown scene]');
  const row = (name, ms) => console.log(`  ${name.padEnd(16)} ${ms.toFixed(4)} ms  ${((ms / total) * 100).toFixed(1)}%`);
  row('envGrid.update', ph.gridMs);
  row('createSnapshot', ph.snapMs);
  row('plant.step', ph.stepMs);
  row('buildGeometry', ph.drawMs);
}

main();
