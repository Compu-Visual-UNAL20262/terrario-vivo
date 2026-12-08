// Phase A3 — proves the core runs headless via core/index.mjs with no p5,
// no DOM, and no browser globals in scope, and that it stays deterministic.
'use strict';

const assert = require('node:assert');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return; }
  failed++;
  console.error('  ✗ ' + msg);
}

(async () => {
  // Sanity: the outer scope has no browser globals. The core must not need them.
  check(typeof globalThis.window === 'undefined', 'no window global in the SDK process');
  check(typeof globalThis.document === 'undefined', 'no document global in the SDK process');
  check(typeof globalThis.createGraphics === 'undefined', 'no p5 globals in the SDK process');

  const mod = await import(pathToFileURL(path.resolve(__dirname, '..', 'core', 'index.mjs')).href);
  const { createWorld } = mod;

  console.log('\n[H1] headless world construction & growth');
  {
    const world = createWorld('FOREST');
    check(world.config.CANVAS_WIDTH === 1440, 'CONFIG is reachable through the SDK');
    const plant = world.spawn(400, 480, 'forest_canopy');
    check(plant && plant.id, 'spawn() returns a plant instance');
    world.grow(40);
    check(world.sim.metrics.totalSegments > 50, `growth produced segments (${world.sim.metrics.totalSegments})`);
  }

  console.log('\n[H2] determinism: two SDK worlds match');
  {
    const a = createWorld('FOREST');
    const b = createWorld('FOREST');
    a.spawn(400, 480, 'forest_canopy');
    b.spawn(400, 480, 'forest_canopy');
    a.grow(50); b.grow(50);
    const segA = a.sim.plants[0].segments.map((s) => `${s.x1},${s.y1},${s.x2},${s.y2}`).join('|');
    const segB = b.sim.plants[0].segments.map((s) => `${s.x1},${s.y1},${s.x2},${s.y2}`).join('|');
    check(segA === segB, 'two independent SDK worlds grow bit-identically');
    check(a.sim.metrics.totalSegments === b.sim.metrics.totalSegments, 'identical segment counts');
  }

  console.log('\n[H3] scene export/import round-trip through the SDK');
  {
    const w1 = createWorld('CORAL_REEF');
    w1.spawn(480, 300, 'coral_fan');
    w1.grow(30);
    const scene = w1.exportScene();
    check(scene.version === 1, 'exportScene emits a v1 payload');

    const w2 = createWorld('FOREST');
    const ok = w2.importScene(scene);
    check(ok === true, 'importScene accepts the exported scene');
    check(w2.sim.plants.length === 1 && w2.appState.activeBiomeId === 'CORAL_REEF',
      'imported scene restores biome and seeds');
  }

  console.log('\n[H4] custom species registration through the SDK');
  {
    const world = createWorld('FOREST');
    const ok = world.registerCustomSpecies('FOREST', {
      id: 'custom_test1', label: 'Test', axiom: 'X', rules: { X: 'F[+X][-X]FX', F: 'FF' },
      maxDepth: 5, branchDepth: 5, rootDepth: 2, angle: 28, segmentLength: 14,
      branchProb: 0.5, minLight: 0.2, energyCost: 0.02, rootCost: 0.02,
      growthIntervalTicks: 1, segmentOpacity: 0.3, flowAlignment: 'none', terminal: 'leaf',
      colorStem: '#6b4226', colorLeaf: '#22c55e', colorRoot: '#92400e', colorTerminal: '#86efac'
    });
    check(ok === true, 'registerCustomSpecies returns true');
    const plant = world.spawn(400, 480, 'custom_test1');
    world.grow(20);
    check(plant && world.sim.metrics.totalSegments > 10, 'custom species grows headlessly');
  }

  console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
  if (failed > 0) process.exit(1);
})().catch((err) => { console.error(err); process.exit(1); });
