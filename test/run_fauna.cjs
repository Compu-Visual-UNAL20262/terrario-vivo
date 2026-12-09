// Ambient fauna regression suite (FaunaSystem).
//   [F1] forest by day: butterflies arrive, perch on leaf tips; no night/cave species
//   [F2] forest at night: fireflies glow near the ground, butterflies leave
//   [F3] rough weather / strong wind sends fluttering species away
//   [F4] arid cave: bumblebees visit cactus flowers
//   [F5] coral reef: no fauna yet; switching biome clears everything
//   [F6] scareAt makes nearby perched creatures dart away
//   [F7] draw() uses the PX = 2 grid and restores the canvas state
'use strict';

const { createWorld } = require('./harness.cjs');

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return true; }
  failed++;
  console.error('  ✗ ' + msg);
  return false;
}

const w = createWorld(['src/config.js', 'src/ui/FaunaSystem.js']);
const { FaunaSystem, CONFIG } = w;
const SURFACE_Y = 480;

function leafPlant(xs, y = 300) {
  return {
    alive: true,
    preset: { terminal: 'leaf' },
    segments: xs.map((x) => ({ x2: x, y2: y, isTerminal: true, isRoot: false, leafDetached: false }))
  };
}
function cactus(x) {
  return {
    alive: true,
    preset: { terminal: 'flower' },
    segments: [{ x2: x, y2: 380, isTerminal: true, isRoot: false }]
  };
}
function world(over = {}) {
  return Object.assign({
    biomeId: CONFIG.BIOMES.FOREST,
    plants: [leafPlant([300, 500, 700, 900])],
    climate: 'normal',
    windX: 0, windY: 0,
    isNight: false,
    surfaceY: SURFACE_Y
  }, over);
}
function run(f, wd, seconds, dt = 0.05) {
  for (let t = 0; t < seconds; t += dt) f.update(dt, wd);
}
const count = (f, id, includeLeaving = false) =>
  f.creatures.filter((c) => c.id === id && (includeLeaving || !c.leaving)).length;

console.log('\n[F1] Forest by day');
{
  const f = new FaunaSystem();
  run(f, world(), 20);
  const n = count(f, 'butterfly');
  check(n >= 3 && n <= 6, `butterflies present by day (${n}, expected 3..6)`);
  check(count(f, 'firefly') === 0 && count(f, 'bumblebee') === 0, 'no fireflies or bumblebees in the forest by day');
  check(f.creatures.some((c) => c.id === 'butterfly' && c.perch > 0) ||
        f.creatures.some((c) => c.id === 'butterfly' && c.hasPerch),
    'butterflies head to / perch on leaf tips');
  const bare = new FaunaSystem();
  run(bare, world({ plants: [] }), 20);
  check(count(bare, 'butterfly') <= 2, `without plants only a couple of butterflies wander (${count(bare, 'butterfly')})`);
}

console.log('\n[F2] Forest at night');
{
  const f = new FaunaSystem();
  run(f, world(), 10);
  run(f, world({ isNight: true }), 15);
  const fireflies = f.creatures.filter((c) => c.id === 'firefly' && !c.leaving);
  check(fireflies.length > 0 && fireflies.length <= 10, `fireflies come out at night (${fireflies.length})`);
  check(fireflies.every((c) => c.y <= SURFACE_Y && c.y >= SURFACE_Y - 230), 'fireflies stay in the understory band');
  check(count(f, 'butterfly', true) === 0, 'butterflies have left by night');
  // Each firefly blinks on its own cycle: watch for a few seconds.
  let lit = false;
  for (let i = 0; i < 80 && !lit; i++) {
    f.update(0.05, world({ isNight: true }));
    lit = f.creatures.some((c) => c.id === 'firefly' && f._brightness(c) > 0.5);
  }
  check(lit, 'fireflies flash on and off');
  run(f, world({ isNight: false }), 6);
  check(count(f, 'firefly', true) === 0, 'fireflies fade out at dawn');
}

console.log('\n[F3] Weather');
{
  for (const over of [{ climate: 'rain' }, { climate: 'gale' }, { windX: 0.8 }]) {
    const f = new FaunaSystem();
    run(f, world(), 10);
    run(f, world(over), 12);
    check(count(f, 'butterfly', true) === 0, `butterflies leave with ${JSON.stringify(over)}`);
  }
}

console.log('\n[F4] Arid cave');
{
  const f = new FaunaSystem();
  const cave = world({ biomeId: CONFIG.BIOMES.ARID_CAVE, plants: [cactus(400), cactus(900)] });
  run(f, cave, 25);
  const bees = f.creatures.filter((c) => c.id === 'bumblebee' && !c.leaving);
  check(bees.length >= 2 && bees.length <= 4, `bumblebees visit the cave (${bees.length})`);
  check(count(f, 'butterfly', true) === 0, 'no butterflies in the cave');
  let perchedOnFlower = false;
  for (let i = 0; i < 400 && !perchedOnFlower; i++) {
    f.update(0.05, cave);
    perchedOnFlower = f.creatures.some((c) => c.id === 'bumblebee' && c.perch > 0 &&
      (Math.hypot(c.x - 400, c.y - 376) < 12 || Math.hypot(c.x - 900, c.y - 376) < 12));
  }
  check(perchedOnFlower, 'a bumblebee lands on a cactus flower');
  check(bees.some((c) => c.sp.faceVelocity), 'bumblebees turn to face their flight direction');
}

console.log('\n[F5] Coral reef & biome switch');
{
  const f = new FaunaSystem();
  run(f, world(), 8);
  check(f.creatures.length > 0, 'forest has fauna before the switch');
  run(f, world({ biomeId: CONFIG.BIOMES.CORAL_REEF, plants: [] }), 8);
  check(f.creatures.length === 0, 'switching to the reef clears the forest fauna (no reef fauna yet)');
}

console.log('\n[F6] scareAt');
{
  const f = new FaunaSystem();
  run(f, world(), 20);
  const b = f.creatures.find((c) => c.id === 'butterfly');
  if (check(Boolean(b), 'a butterfly to scare')) {
    b.perch = 2; b.x = 500; b.y = 300;
    f.scareAt(510, 305);
    check(b.perch === 0 && b.dart > 0 && !b.hasPerch && Math.abs(b.tx - b.x) >= 100,
      'a perched butterfly next to the click darts away');
  }
}

console.log('\n[F7] draw()');
{
  const f = new FaunaSystem();
  run(f, world(), 10);
  run(f, world({ isNight: true }), 10); // fireflies + leaving butterflies
  const rects = [];
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
    _saved: [],
    save() { this._saved.push([this.globalAlpha, this.globalCompositeOperation]); },
    restore() { [this.globalAlpha, this.globalCompositeOperation] = this._saved.pop(); },
    fillRect(x, y, wd, h) { rects.push([x, y, wd, h]); }
  };
  w.drawingContext = ctx;
  for (const c of f.creatures) if (c.id === 'firefly') c.pulse = 0.17; // mid-flash
  f.draw();
  check(rects.length > 0, `draw() paints pixels (${rects.length} rects)`);
  check(rects.every(([x, y, wd, h]) => x % 2 === 0 && y % 2 === 0 && wd === 2 && h === 2),
    'every pixel lands on the PX = 2 grid');
  check(ctx.globalAlpha === 1 && ctx.globalCompositeOperation === 'source-over',
    'canvas alpha and blend mode are restored after drawing');
  delete w.drawingContext;
}

console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
process.exit(failed ? 1 : 0);
