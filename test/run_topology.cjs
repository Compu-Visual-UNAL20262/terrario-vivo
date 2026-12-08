// Topology regression suite (Phase A2): parentSegId is the single source of
// truth for the prune cascade, while coordinate matching survives only as a
// fallback for synthetic/legacy segments without a parent id.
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
  appState.activeBiomeId = biomeId;
  sim.reset(biomeId);
  return { w, appState, envGrid, lsystemEngine, turtleRenderer, particleSystem, sim };
}

console.log('\n[T1] parentSegId coverage on real growth');
{
  const { sim } = makeSim('FOREST');
  const tree = sim.spawnPlant(400, 480, 'forest_canopy');
  for (let k = 0; k < 30; k++) sim.stepOnce();
  const segs = tree.segments;
  const ids = new Set(segs.map((s) => s.id));

  const allHaveId = segs.every((s) => typeof s.id === 'string');
  assert(allHaveId, 'every grown segment carries a string id');

  // Non-collar shoot segments must link to a real parent id (no null gaps).
  const shoots = segs.filter((s) => !s.isRoot && !(s.x1 === tree.x && s.y1 === tree.y));
  const linkedShoots = shoots.filter((s) => typeof s.parentSegId === 'string' && ids.has(s.parentSegId));
  const ratio = linkedShoots.length / Math.max(1, shoots.length);
  assert(ratio >= 0.97,
    `>=97% of non-collar shoot segments id-link to an existing parent (${(ratio * 100).toFixed(1)}%)`);

  // No orphan parentSegId references.
  const orphans = segs.filter((s) => typeof s.parentSegId === 'string' && !ids.has(s.parentSegId));
  assert(orphans.length === 0, `no orphan parentSegId references (${orphans.length})`);
}

console.log('\n[T2] id cascade == coordinate cascade on a real tree');
{
  // Grow a tree, then compare the removed set produced by the current (id-first)
  // pruneBranch against a pure coordinate-based cascade over the same segments.
  const { sim } = makeSim('FOREST');
  const tree = sim.spawnPlant(400, 480, 'forest_canopy');
  for (let k = 0; k < 40; k++) sim.stepOnce();

  const segsSnapshot = tree.segments.map((s) => ({ ...s }));
  // Pick a mid-crown segment as the cut target.
  const shoots = segsSnapshot.filter((s) => !s.isRoot);
  const target = shoots[Math.floor(shoots.length * 0.5)];
  const hitIdx = tree.segments.indexOf(tree.segments.find((s) => s.id === target.id));

  // Reference: pure coordinate cascade over the frozen snapshot.
  const coordRemoved = new Set([hitIdx]);
  const queue = [hitIdx];
  while (queue.length) {
    const i = queue.shift();
    const removed = segsSnapshot[i];
    for (let j = 0; j < segsSnapshot.length; j++) {
      if (coordRemoved.has(j) || segsSnapshot[j].isRoot) continue;
      const c = segsSnapshot[j];
      if (c.x1 === removed.x2 && c.y1 === removed.y2) { coordRemoved.add(j); queue.push(j); }
    }
  }
  const coordIds = new Set(Array.from(coordRemoved).map((i) => segsSnapshot[i].id));

  // Actual: id-first pruneBranch on the live plant.
  const removed = tree.pruneBranch([hitIdx], { x: target.x2, y: target.y2, radius: 2 });
  const idRemovedIds = new Set(removed.map((s) => s.id));

  assert(idRemovedIds.size === coordIds.size, `same cut-set size (id ${idRemovedIds.size} vs coord ${coordIds.size})`);
  const sameMembers = [...idRemovedIds].every((id) => coordIds.has(id)) &&
    [...coordIds].every((id) => idRemovedIds.has(id));
  assert(sameMembers, 'id cascade removes exactly the same segments as coordinate cascade');
}

console.log('\n[T3] coordinate fallback still cascades synthetic segments');
{
  // Segments without id/parentSegId (as injected by benchmark_angel [A4]) must
  // still cascade by coordinate so legacy/synthetic scenes keep working.
  const { sim } = makeSim('FOREST');
  const plant = sim.spawnPlant(400, 480, 'forest_canopy');
  plant.growing = false;
  plant.apices = [];
  const bx = plant.x;
  const W = 10;
  plant.segments = [
    { x1: bx, y1: 560, x2: bx, y2: 300, width: 12, isRoot: false, depth: 0, kind: 'shoot' },
    { x1: bx, y1: 300, x2: 420, y2: 300, width: W, isRoot: false, depth: 1, kind: 'shoot' },
    { x1: 420, y1: 300, x2: 560, y2: 300, width: W, isRoot: false, depth: 2, kind: 'shoot' },
    { x1: 560, y1: 300, x2: 560, y2: 310, width: W, isRoot: false, depth: 3, kind: 'shoot' }
  ];
  // Cut the depth-1 span; its coordinate-linked descendants (2,3) must follow.
  const removed = plant.pruneBranch([1], { x: 420, y: 300, radius: 18 });
  assert(removed.length === 3, `synthetic coordinate cascade removes the span + 2 descendants (${removed.length})`);
  assert(plant.segments.length === 1 && plant.segments[0].y2 === 300,
    'the protected collar span survives the synthetic cut');
}

console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
if (failed > 0) process.exit(1);
