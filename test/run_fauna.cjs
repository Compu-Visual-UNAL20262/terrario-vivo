// Ambient fauna regression suite (FaunaSystem).
//   [F1] forest by day: butterflies arrive, perch on leaf tips; no night/cave species
//   [F2] forest at night: fireflies glow near the ground, butterflies leave
//   [F3] rough weather / strong wind sends fluttering species away
//   [F4] arid cave: bumblebees visit cactus flowers
//   [F5] switching biome clears the previous biome's fauna
//   [F6] scareAt makes nearby perched creatures dart away
//   [F7] draw() uses the PX = 2 grid and restores the canvas state
//   [F8] coral reef: crabs walk the seabed, climb rocks and shelter by them
//   [F9] arid cave: beetles walk the ground and bask on rocks, facing their way
//   [F10] coral reef: fish schools swim in the water band, keep formation, ride the current
//   [F11] arid cave at night: bats drop in through the skylight, zigzag, fly out at dawn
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
const SPECIES_OF = (id) => FaunaSystem.SPECIES[id];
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
  check(f.creatures.every((c) => c.sp.biome === 'CORAL_REEF'), 'switching to the reef clears the forest fauna');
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

// Ground with one rock: flat seabed/floor at SURFACE_Y, a 40 px rock at x 600..680.
const ROCK = [600, 680];
const groundAt = (x) => (x >= ROCK[0] && x <= ROCK[1] ? SURFACE_Y - 40 : SURFACE_Y);
const restOk = (c) => Math.abs(c.y + (c.sp.frames[0].length * 2) / 2 - groundAt(c.x)) < 4;

console.log('\n[F8] Coral reef crabs');
{
  const f = new FaunaSystem();
  const reef = world({ biomeId: CONFIG.BIOMES.CORAL_REEF, plants: [], groundAt });
  run(f, reef, 4);
  const crabs = f.creatures.filter((c) => c.id === 'crab');
  check(crabs.length === 3, `three crabs on the seabed (${crabs.length})`);
  check(crabs.every((c) => c.x >= -30 && c.x <= CONFIG.CANVAS_WIDTH + 30), 'crabs stay on screen');
  let sheltered = false;
  let onRock = false;
  const x0 = crabs.map((c) => c.x);
  for (let i = 0; i < 1600; i++) {
    f.update(0.05, reef);
    for (const c of crabs) {
      if (c.atShelter && c.pause > 0) sheltered = true;
      if (c.x >= ROCK[0] + 6 && c.x <= ROCK[1] - 6 && c.pause > 0 && restOk(c)) onRock = true;
    }
  }
  check(crabs.some((c, i) => Math.abs(c.x - x0[i]) > 20), 'crabs walk along the seabed');
  check(sheltered, 'crabs rest next to / on the rock');
  check(onRock, 'a crab climbs onto the rock and sits on its top');
  check(crabs.filter((c) => c.pause > 0).every(restOk), 'resting crabs sit exactly on the ground');
  check(crabs.every((c) => !c.sp.faceVelocity), 'crabs walk sideways without turning');
}

console.log('\n[F9] Arid cave beetles');
{
  const f = new FaunaSystem();
  const cave = world({ biomeId: CONFIG.BIOMES.ARID_CAVE, plants: [cactus(400)], groundAt });
  run(f, cave, 6);
  const beetles = f.creatures.filter((c) => c.id === 'beetle');
  check(beetles.length === 3, `three beetles in the cave (${beetles.length})`);
  check(f.creatures.some((c) => c.id === 'bumblebee'), 'beetles share the cave with bumblebees');
  const b = beetles[0];
  b.x = 640; b.tx = 640; b.pause = 3;
  run(f, cave, 1);
  check(restOk(b), `a beetle on the rock rests on its top (y=${b.y.toFixed(1)})`);
  b.pause = 0; b.tx = 200; b.dart = 0;
  f.update(0.05, cave);
  check(b.vx < 0 && b.sp.faceVelocity, 'beetles face the way they walk');
  b.x = 300; b.pause = 2; b.y = groundAt(300) - 6;
  f.scareAt(320, b.y);
  check(b.pause === 0 && b.dart > 0 && b.tx < b.x, 'a click next to a beetle makes it scurry away');
}

console.log('\n[F10] Coral reef fish');
{
  const f = new FaunaSystem();
  const corals = [{ alive: true, preset: { terminal: 'polyp' },
    segments: [{ x2: 400, y2: 330, isTerminal: true, isRoot: false }, { x2: 900, y2: 300, isTerminal: true, isRoot: false }] }];
  const reef = world({ biomeId: CONFIG.BIOMES.CORAL_REEF, plants: corals, groundAt, flowX: 0, flowY: 0 });
  run(f, reef, 3);
  const fish = () => f.creatures.filter((c) => c.sp.behaviour === 'swim');
  const leaders = fish().filter((c) => !c.leader);
  check(leaders.filter((c) => c.id === 'clownfish').length === 2 && leaders.filter((c) => c.id === 'bluetang').length === 1 &&
    leaders.filter((c) => c.id === 'angelfish').length === 1,
    `2 clownfish schools, 1 blue tang school and 1 angelfish (${leaders.map((c) => c.id).join(', ')})`);
  check(fish().length >= 8 && fish().length <= 13, `school sizes add up (${fish().length} fish)`);
  const A = SPECIES_OF('angelfish');
  const C = SPECIES_OF('clownfish');
  const area = (sp) => sp.frames[0].length * sp.frames[0][0].length;
  check(area(A) >= 3 * area(C) && A.speed < C.speed, `the angelfish is bigger (${A.frames[0][0].length}x${A.frames[0].length}) and slower`);
  check(fish().filter((c) => c.id === 'angelfish').length <= 2, 'angelfish swim alone or in pairs');
  const x0 = fish().map((c) => c.x);
  let inBand = true;
  let tight = true;
  let flipped = false;
  let nearCoral = false;
  for (let i = 0; i < 600; i++) {
    f.update(0.05, reef);
    for (const c of fish()) {
      if (c.y < 70 - 0.01 || c.y > SURFACE_Y - 28 + 0.01) inBand = false;
      if (c.leader && i > 100 && Math.hypot(c.x - c.leader.x, c.y - c.leader.y) > 140) tight = false;
      if (c.vx < -5) flipped = true;
      if (!c.leader && (Math.hypot(c.x - 400, c.y - 330) < 45 || Math.hypot(c.x - 900, c.y - 300) < 45)) nearCoral = true;
    }
  }
  check(inBand, 'fish stay between the surface band and the seabed');
  check(fish().some((c, i) => Math.abs(c.x - x0[i]) > 40), 'fish swim around');
  check(tight, 'followers keep formation behind their leader');
  check(flipped && fish()[0].sp.faceVelocity, 'fish turn to face where they swim');
  check(nearCoral, 'school leaders visit the coral tips');

  // A strong current pushes the whole school downstream: same run, same random
  // sequence, with and without current.
  const seeded = (seed) => { let x = seed; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; };
  const drift = (flowX) => {
    const orig = w.Math.random;
    w.Math.random = seeded(42);
    const g = new FaunaSystem();
    run(g, world({ biomeId: CONFIG.BIOMES.CORAL_REEF, plants: [], groundAt, flowX: 0, flowY: 0 }), 2);
    run(g, world({ biomeId: CONFIG.BIOMES.CORAL_REEF, plants: [], groundAt, flowX, flowY: 0 }), 1.5);
    w.Math.random = orig;
    const fs = g.creatures.filter((c) => c.sp.behaviour === 'swim');
    return fs.reduce((sum, c) => sum + c.x, 0) / fs.length;
  };
  const pushed = drift(1) - drift(0);
  check(pushed > 25, `the current carries the fish downstream (+${pushed.toFixed(0)} px)`);

  // Losing the leader: a follower takes over.
  const lead = f.creatures.find((c) => c.sp.behaviour === 'swim' && !c.leader);
  const follower = f.creatures.find((c) => c.leader === lead);
  if (check(Boolean(lead && follower), 'a school with a follower')) {
    lead.leaving = true;
    f.update(0.05, reef);
    check(follower.leader === null && typeof follower.tx === 'number', 'a follower leads when its leader leaves');
  }
  const fishNow = f.creatures.find((c) => c.sp.behaviour === 'swim' && !c.leader && !c.leaving);
  if (fishNow) {
    fishNow.x = 500; fishNow.y = 300;
    f.scareAt(520, 300);
    check(fishNow.dart > 0 && fishNow.tx < fishNow.x, 'a click next to a school makes it dart away');
  }
}

console.log('\n[F11] Arid cave bats');
{
  const cave = (isNight) => world({ biomeId: CONFIG.BIOMES.ARID_CAVE, plants: [], isNight });
  const sp = SPECIES_OF('bat');
  const day = new FaunaSystem();
  run(day, cave(false), 10);
  check(count(day, 'bat') === 0, 'no bats in the cave by day');
  const forest = new FaunaSystem();
  run(forest, world({ isNight: true }), 10);
  check(count(forest, 'bat') === 0, 'no bats in the forest at night');

  // Entering the cave at night: the whole colony is already out, inside the flight band.
  const f = new FaunaSystem();
  f.update(0.05, cave(true));
  const bats = f.creatures.filter((c) => c.id === 'bat');
  check(bats.length === sp.count && bats.every((c) => c.y >= sp.band[0] && c.y <= SURFACE_Y - sp.band[1]),
    `the colony is out on entry (${bats.length})`);

  // Dusk: they drop in one by one through the skylight.
  const g = new FaunaSystem();
  run(g, cave(false), 2);
  let first = null;
  let maxAtOnce = 0;
  for (let t = 0; t < 24; t += 0.05) {
    const before = count(g, 'bat');
    g.update(0.05, cave(true));
    maxAtOnce = Math.max(maxAtOnce, count(g, 'bat') - before);
    if (!first) first = g.creatures.find((c) => c.id === 'bat');
  }
  check(Boolean(first) && maxAtOnce === 1, 'at dusk the bats arrive one at a time');
  check(count(g, 'bat') === sp.count, `the colony fills up during the night (${count(g, 'bat')})`);
  const entered = new FaunaSystem();
  run(entered, cave(false), 1);
  let newcomer = null;
  for (let t = 0; t < 10 && !newcomer; t += 0.05) {
    entered.update(0.05, cave(true));
    newcomer = entered.creatures.find((c) => c.id === 'bat');
  }
  check(Boolean(newcomer) && newcomer.y < 0, 'a newcomer enters from above the cave');

  // Zigzag: the heading keeps changing.
  const b = g.creatures.find((c) => c.id === 'bat');
  let turns = 0;
  let prev = Math.atan2(b.vy, b.vx);
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 5; k++) g.update(0.05, cave(true));
    const h = Math.atan2(b.vy, b.vx);
    let d = Math.abs(h - prev);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d > 0.5) turns++;
    prev = h;
  }
  check(turns >= 3, `bats fly an erratic path (${turns} sharp turns in 3 s)`);
  check(g.creatures.filter((c) => c.id === 'bat').every((c) => c.x >= 10 && c.x <= CONFIG.CANVAS_WIDTH - 10 && c.y <= SURFACE_Y - sp.band[1] + 60),
    'bats stay under the ceiling, above the floor');

  // Scare: a click next to a bat makes it dart away.
  b.x = 600; b.y = 200; b.leaving = false;
  g.scareAt(620, 210);
  check(b.dart > 0 && b.tx < b.x, 'a click next to a bat makes it dart away');

  // Dawn: everyone flies back out through the skylight.
  run(g, cave(false), 0.7);
  check(g.creatures.filter((c) => c.id === 'bat').every((c) => c.leaving), 'at dawn the bats leave');
  run(g, cave(false), 12);
  check(count(g, 'bat', true) === 0, 'and they are gone after flying out the top');
}

console.log('\n[F12] Coral reef seahorses (day) & bioluminescent jellyfish (night)');
{
  const reef = (isNight, plants = []) => world({ biomeId: CONFIG.BIOMES.CORAL_REEF, plants, isNight, groundAt, flowX: 0.3, flowY: 0 });
  const corals = [{ alive: true, preset: { terminal: 'polyp' },
    segments: [{ x2: 450, y2: 390, isTerminal: true, isRoot: false }, { x2: 880, y2: 380, isTerminal: true, isRoot: false }] }];

  const day = new FaunaSystem();
  run(day, reef(false, corals), 8);
  const horses = day.creatures.filter((c) => c.id === 'seahorse' && !c.leaving);
  check(horses.length === SPECIES_OF('seahorse').count, `seahorses appear by day (${horses.length})`);
  check(count(day, 'jellyfish', true) === 0, 'no jellyfish by day');
  check(horses.every((c) => c.y >= SURFACE_Y - 150 && c.y <= SURFACE_Y - 18), 'seahorses hover in the lower reef band');
  horses[0].x = 500; horses[0].y = 400; horses[0].hover = 2;
  day.scareAt(520, 405);
  check(horses[0].hover === 0 && horses[0].dart > 0, 'a click next to a seahorse makes it dart away');

  // Switch to night: seahorses leave, bioluminescent jellyfish appear and pulse.
  run(day, reef(true, corals), 10);
  const jellies = day.creatures.filter((c) => c.id === 'jellyfish' && !c.leaving);
  check(jellies.length > 0 && jellies.length <= SPECIES_OF('jellyfish').count, `jellyfish appear at night (${jellies.length})`);
  check(count(day, 'seahorse', true) === 0, 'seahorses leave at night');

  // Entering the reef already at night spawns the jellyfish directly inside.
  const nightEntry = new FaunaSystem();
  nightEntry.update(0.05, reef(true));
  const nj = nightEntry.creatures.filter((c) => c.id === 'jellyfish');
  check(nj.length === SPECIES_OF('jellyfish').count, `entering reef at night spawns all jellyfish (${nj.length})`);
  let contracted = false;
  let relaxed = false;
  for (let i = 0; i < 100; i++) {
    nightEntry.update(0.05, reef(true));
    if (nj.some((c) => c.frame === 1)) contracted = true;
    if (nj.some((c) => c.frame === 0)) relaxed = true;
  }
  check(contracted && relaxed, 'jellyfish pulse between contracted and relaxed frames');

  // Jellyfish draw with halo on PX = 2 grid and restore canvas state.
  const rects = [];
  const ctx = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
    _saved: [],
    save() { this._saved.push([this.globalAlpha, this.globalCompositeOperation]); },
    restore() { [this.globalAlpha, this.globalCompositeOperation] = this._saved.pop(); },
    fillRect(x, y, wd, h) { rects.push([x, y, wd, h]); }
  };
  w.drawingContext = ctx;
  nightEntry.draw();
  check(rects.length > 0 && rects.every(([x, y, wd, h]) => x % 2 === 0 && y % 2 === 0 && wd === 2 && h === 2),
    'jellyfish & halos render on the PX = 2 grid');
  check(ctx.globalAlpha === 1 && ctx.globalCompositeOperation === 'source-over',
    'canvas state restored after drawing jellyfish');
  delete w.drawingContext;
}

console.log('\n[F13] Forest ladybugs (day) & night moths');
{
  const f = new FaunaSystem();
  const forest = (isNight, over = {}) => world(Object.assign({ isNight, groundAt }, over));
  run(f, forest(false), 10);
  const bugs = f.creatures.filter((c) => c.id === 'ladybug' && !c.leaving);
  check(bugs.length === SPECIES_OF('ladybug').count, `ladybugs crawl the forest by day (${bugs.length})`);
  check(count(f, 'moth', true) === 0, 'no night moths by day');
  bugs[0].x = 640; bugs[0].tx = 640; bugs[0].pause = 2;
  run(f, forest(false), 1);
  check(restOk(bugs[0]), `a ladybug on a rock rests on its top (y=${bugs[0].y.toFixed(1)})`);

  // Night: moths arrive and flutter to tree tips, ladybugs start leaving.
  run(f, forest(true), 12);
  const moths = f.creatures.filter((c) => c.id === 'moth' && !c.leaving);
  check(moths.length >= 2 && moths.length <= 3, `night moths flutter in the forest at night (${moths.length})`);
  check(f.creatures.filter((c) => c.id === 'ladybug').every((c) => c.leaving || !c), 'ladybugs retreat at night');

  // Rough weather sends moths away too.
  run(f, forest(true, { climate: 'rain' }), 12);
  check(count(f, 'moth', true) === 0, 'moths leave during rain');
}

console.log('\n[F14] Fauna toggle');
{
  const f = new FaunaSystem();
  run(f, world(), 10);
  check(f.creatures.length > 0, 'fauna starts populated when enabled');
  f.setEnabled(false);
  check(!f.enabled && f.creatures.length === 0, 'disabling fauna clears active creatures');
  f.update(10, world());
  check(f.creatures.length === 0, 'disabled fauna does not spawn or update creatures');
  f.setEnabled(true);
  run(f, world(), 10);
  check(f.enabled && f.creatures.length > 0, 'fauna can be enabled again');
}

console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
process.exit(failed ? 1 : 0);
