// Pixel-art ground regression suite (EnvironmentGrid ground texture + flora).
//   [G1] ground texture: PX = 2 grid, cached per biome + weather, all biomes
//   [G2] flora layout: grass + flowers (forest), dry short grass (drought), seagrass (reef)
//   [G3] sway: wind leans the grass, the current leans the seagrass
//   [G4] per-frame drawing: grid, skips rocks, darker at night, zero Math.random
//   [G5] headless fallback and weather invalidation
//   [G6] reef boulders: pixel-art texture sitting on the sand, no seagrass through them
//   [G7] cave: sandstone boulders, ceiling with stalactites and drops, textured sky-band walls
//   [G8] cave scenery: far walls, columns, stalagmites; swaying roots and a sand trickle
'use strict';

const { bootSimWorld } = require('./harness.cjs');

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return true; }
  failed++;
  console.error('  ✗ ' + msg);
  return false;
}

const w = bootSimWorld();
const { CONFIG } = w;

// A fake DOM canvas so the texture path runs headlessly.
function fakeCtx() {
  return {
    rects: [], fills: new Set(), fillStyle: '',
    fillRect(x, y, wd, h) { this.rects.push([x, y, wd, h]); this.fills.add(this.fillStyle); },
    drawImage() {}, save() {}, restore() {}
  };
}
const realCreate = w.document.createElement;
const fakeCreate = (tag) => {
  if (tag !== 'canvas') return realCreate(tag);
  const ctx = fakeCtx();
  return { width: 0, height: 0, _ctx: ctx, getContext: () => ctx };
};
w.document.createElement = fakeCreate;

function makeEnv(biome) {
  const env = new w.EnvironmentGrid();
  env.reset(biome);
  return env;
}
const onGrid = (rects) => rects.every(([x, y, wd, h]) => x % 2 === 0 && y % 2 === 0 && wd % 2 === 0 && h % 2 === 0);

console.log('\n[G1] Ground texture');
{
  const env = makeEnv('FOREST');
  const surfaceY = env._surfaceRow() * env.cell;
  const tex = env._groundTexture();
  check(Boolean(tex), 'the forest ground texture is built');
  check(tex.height === CONFIG.CANVAS_HEIGHT - surfaceY + 6 && tex.width === CONFIG.CANVAS_WIDTH,
    `texture covers the ground plus the grass lip (${tex.width}x${tex.height})`);
  check(tex._ctx.rects.length > 100 && onGrid(tex._ctx.rects), `painted on the PX = 2 grid (${tex._ctx.rects.length} runs)`);
  check(tex._ctx.rects.length < 30000, 'horizontal runs are merged (bounded draw calls)');
  check(env._groundTexture() === tex, 'the texture is cached while biome and weather stay the same');
  env.weatherProfile = 'drought';
  const dry = env._groundTexture();
  check(dry !== tex, 'a weather change builds a new texture');
  check([...dry._ctx.fills].some((f) => f === 'rgb(222, 214, 128)') && ![...tex._ctx.fills].some((f) => f === 'rgb(222, 214, 128)'),
    'drought paints the grass yellow');
  for (const biome of ['CORAL_REEF', 'ARID_CAVE']) {
    const t = makeEnv(biome)._groundTexture();
    check(Boolean(t) && t._ctx.rects.length > 100 && onGrid(t._ctx.rects), `${biome} ground texture on the grid`);
  }
}

console.log('\n[G2] Flora layout');
{
  const count = (env, kind) => env._floraLayout().filter((i) => i.kind === kind).length;
  const forest = makeEnv('FOREST');
  const blades = count(forest, 'blade');
  check(blades > 300 && count(forest, 'flower') > 5, `forest: grass blades (${blades}) and flowers (${count(forest, 'flower')})`);
  forest.weatherProfile = 'drought';
  const dry = forest._floraLayout();
  check(dry.filter((i) => i.kind === 'blade').length < blades && dry.every((i) => i.kind !== 'flower' && i.h <= 4),
    'drought: fewer, shorter blades and no flowers');
  forest.weatherProfile = 'rain';
  check(count(forest, 'blade') > blades, 'rain: denser grass');
  const reef = makeEnv('CORAL_REEF');
  check(count(reef, 'seagrass') > 20 && count(reef, 'blade') === 0, `reef: seagrass clumps only (${count(reef, 'seagrass')})`);
  check(makeEnv('ARID_CAVE')._floraLayout().length === 0, 'cave: bare sand, no flora');
}

console.log('\n[G3] Sway');
{
  const env = makeEnv('FOREST');
  const it = env._floraLayout()[0];
  env.windX = 0; const calm = env._floraLean(it, 1);
  env.windX = 0.9; const east = env._floraLean(it, 1);
  env.windX = -0.9; const west = env._floraLean(it, 1);
  check(Math.abs(calm) <= 1, `calm air: a gentle sway (${calm.toFixed(2)})`);
  check(east > 2 && west < -2, `wind leans the grass its way (${east.toFixed(2)} / ${west.toFixed(2)})`);
  const reef = makeEnv('CORAL_REEF');
  const sg = reef._floraLayout()[0];
  reef._avgFlowX = 0.8;
  check(reef._floraLean(sg, 1) > 1.5, 'the current leans the seagrass');
}

console.log('\n[G4] Per-frame drawing');
{
  const env = makeEnv('FOREST');
  const surfRow = env._surfaceRow();
  const cx = 70;
  env.paintObstacle(cx, surfRow - 1, true);
  const draw = (incident) => {
    env.setIncidentLight(incident);
    const ctx = fakeCtx();
    const lum = [];
    const b = env._makeBackend(ctx);
    const origFill = b.fill.bind(b);
    b.fill = (r, g, bl, a) => { lum.push(r + g + bl); origFill(r, g, bl, a); };
    env._drawGroundFlora(b);
    return { rects: ctx.rects, lum: lum.reduce((s, v) => s + v, 0) / Math.max(1, lum.length) };
  };
  const origRandom = w.Math.random;
  let randomCalls = 0;
  w.Math.random = () => { randomCalls += 1; return origRandom(); };
  const day = draw(1);
  const night = draw(CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  w.Math.random = origRandom;
  check(day.rects.length > 300 && onGrid(day.rects), `grass drawn on the grid (${day.rects.length} rects)`);
  const x0 = cx * env.cell;
  // Rooted pixels end one virtual pixel above the grass cap (baseY + PX).
  const rootY = env._surfaceRow() * env.cell - 2;
  const rooted = day.rects.filter(([, y, , h]) => y + h === rootY);
  check(rooted.length > 300 && !rooted.some(([x]) => x >= x0 && x < x0 + env.cell), 'no grass grows out of a rock');
  check(night.lum < day.lum * 0.75, `grass is darker at night (${night.lum.toFixed(0)} vs ${day.lum.toFixed(0)})`);
  check(randomCalls === 0, 'zero Math.random() calls');
}

console.log('\n[G6] Reef boulders');
{
  const env = makeEnv('CORAL_REEF');
  const rocks = env._reefRockLayout();
  check(rocks.length === 4 && rocks.every((r) => r.w > 60 && r.h > 30), `four boulders laid out (${rocks.map((r) => r.w + 'x' + r.h).join(', ')})`);
  const tex = env._reefRockTexture();
  check(Boolean(tex) && tex._ctx.rects.length > 50 && onGrid(tex._ctx.rects), `boulders painted on the PX = 2 grid (${tex._ctx.rects.length} runs)`);
  check(env._reefRockTexture() === tex, 'the boulder texture is cached');
  const bottomRow = tex.height - 2;
  check(rocks.every((r) => tex._ctx.rects.some(([x, y, wd]) => y === bottomRow && x <= r.x + r.w / 2 && x + wd >= r.x + r.w / 2)),
    'every boulder sits on the sand (touches the bottom row)');
  const fills = [...tex._ctx.fills];
  check(fills.some((f) => f === 'rgb(94, 186, 140)') && fills.some((f) => /rgb\((244, 114, 182|192, 132, 252|251, 146, 60)\)/.test(f)),
    'algae and encrusting life on the boulders');
  const ctx = fakeCtx();
  env._drawGroundFlora(env._makeBackend(ctx));
  const rootY = env._surfaceRow() * env.cell - 2;
  const rooted = ctx.rects.filter(([, y, , h]) => y + h === rootY);
  check(rooted.length > 0 && !rooted.some(([x]) => rocks.some((r) => x >= r.x && x < r.x + r.w)),
    'seagrass never grows through a boulder');
}

console.log('\n[G7] Cave rocks, ceiling and walls');
{
  const env = makeEnv('ARID_CAVE');
  const rocks = env._caveRockLayout();
  const tex = env._caveRockTexture();
  check(rocks.length === 3 && Boolean(tex) && onGrid(tex._ctx.rects), `three cave boulders on the grid (${tex && tex._ctx.rects.length} runs)`);
  const bottomRow = tex.height - 2;
  check(rocks.every((r) => tex._ctx.rects.some(([x, y, wd]) => y === bottomRow && x <= r.x + r.w / 2 && x + wd >= r.x + r.w / 2)),
    'every cave boulder sits on the sand');
  const fills = [...tex._ctx.fills];
  check(fills.includes('rgb(240, 206, 140)') && !fills.includes('rgb(94, 186, 140)'), 'sand dust on top, no reef algae');
  check(env._caveRockTexture() === tex && makeEnv('CORAL_REEF')._reefRockTexture() !== tex, 'reef and cave boulders are cached separately');

  const vault = env._caveVaultTexture();
  check(Boolean(vault) && onGrid(vault._ctx.rects), `ceiling painted on the grid (${vault && vault._ctx.rects.length} runs)`);
  // Stalactites hang below the shoulder edge (92 px at the wall, 0 px at x = 290).
  const hanging = vault._ctx.rects.filter(([x, y]) => x > 20 && x < 280 && y > (x <= 150 ? 92 - 50 * (x / 150) : 42 * (1 - (x - 150) / 140)) + 4);
  check(hanging.length > 20, `stalactites hang from the ceiling (${hanging.length} runs below the edge)`);
  const right = vault._ctx.rects.filter(([x]) => x > CONFIG.CANVAS_WIDTH - 290);
  check(right.length > 50, 'the right shoulder mirrors the left one');
  check([...vault._ctx.fills].includes('rgb(186, 230, 253)'), 'some stalactites carry a water drop');

  // Drips: a third of the tips drip, forming, falling and splashing over time.
  const tips = env._stalactiteTips;
  check(Array.isArray(tips) && tips.length > 20, `stalactite tips recorded (${tips && tips.length})`);
  const surfaceY = env._surfaceRow() * env.cell;
  const seen = { form: false, fall: false, splash: false };
  let maxDrops = 0;
  for (let f = 0; f < 60 * 12; f += 3) {
    w.frameCount = f;
    const ctx = fakeCtx();
    env._drawCaveDrips(env._makeBackend(ctx));
    const drops = ctx.rects.filter(([, , , h]) => h === 6).length;
    maxDrops = Math.max(maxDrops, drops);
    for (const [x, y] of ctx.rects) {
      if (!onGrid([[x, y, 2, 2]])) seen.offgrid = true;
      if (tips.some((tp) => tp.x === x && tp.y === y)) seen.form = true;
      if (y > 200 && y < surfaceY - 8) seen.fall = true;
      if (y >= surfaceY - 6 && y < surfaceY) seen.splash = true;
    }
  }
  delete w.frameCount;
  check(seen.form && seen.fall && seen.splash, `drops form, fall and splash (${JSON.stringify(seen)})`);
  check(!seen.offgrid, 'drops stay on the PX = 2 grid');
  check(maxDrops > 0 && maxDrops <= 6, `only a few drops at a time (max ${maxDrops} falling)`);

  check(env._caveWallTexture(0) === null, 'no sky band: no wall texture');
  const walls = env._caveWallTexture(150);
  check(Boolean(walls) && walls.height >= 150 && onGrid(walls._ctx.rects), 'sky-band rock walls painted on the grid');
  check(env._caveWallTexture(150) === walls && env._caveWallTexture(200) !== walls, 'walls are cached per band height');
}

console.log('\n[G8] Cave scenery and life');
{
  const env = makeEnv('ARID_CAVE');
  const surfaceY = env._surfaceRow() * env.cell;
  const W = CONFIG.CANVAS_WIDTH;
  const far = env._caveBackdropTexture();
  check(Boolean(far) && far.width === W && far.height === surfaceY && onGrid(far._ctx.rects),
    `far scenery painted on the grid (${far && far._ctx.rects.length} runs)`);
  check(env._caveBackdropTexture() === far, 'the far scenery is cached');
  const fills = [...far._ctx.fills];
  check(fills.includes('rgb(231, 195, 141)') && fills.includes('rgb(185, 143, 97)'), 'far walls: lit ledges and shaded faces');
  check(fills.includes('rgb(147, 111, 79)') && fills.includes('rgb(162, 123, 86)'), 'columns and background stalagmites are painted');
  const L = env._caveBackdropLayout();
  const reaches = (x, y) => far._ctx.rects.some(([rx, ry, wd]) => ry === y && rx <= x && rx + wd > x);
  check(L.columns.length === 2 && L.columns.every((c) => reaches(c.x, 120) && reaches(c.x, surfaceY - 2)),
    'both columns run from the ceiling to the floor');
  check(!reaches(W / 2, 200), 'the middle of the cave stays open');

  // Per-frame life: roots sway, the wind leans them, the sand trickles down.
  const origRandom = w.Math.random;
  let randomCalls = 0;
  w.Math.random = () => { randomCalls += 1; return origRandom(); };
  const frame = (f, wind = 0, incident = 1) => {
    w.frameCount = f;
    env.setWindVector(wind, 0);
    env.setIncidentLight(incident);
    const ctx = fakeCtx();
    const lum = [];
    const b = env._makeBackend(ctx);
    const origFill = b.fill.bind(b);
    b.fill = (r, g, bl, a) => { lum.push(r + g + bl); origFill(r, g, bl, a); };
    env._drawCaveLife(b);
    return { rects: ctx.rects, lum: lum.reduce((s, v) => s + v, 0) / Math.max(1, lum.length) };
  };
  const roots = env._caveRootLayout();
  check(roots.length >= 8 && roots.some((r) => r.x < W / 2) && roots.some((r) => r.x > W / 2), `roots hang on both sides (${roots.length})`);
  const tipX = (rects, r) => {
    const y = r.y + (Math.max(2, Math.round(r.len / 2)) - 1) * 2;
    const near = rects.filter(([x, ry]) => ry === y && Math.abs(x - r.x) < 40);
    return near.length ? near[0][0] : null;
  };
  const a = frame(0);
  const bF = frame(90);
  const r0 = roots.find((r) => !r.fork) || roots[0];
  check(onGrid(a.rects) && a.rects.length > 150, `roots and sand drawn on the grid (${a.rects.length} rects)`);
  const sway = roots.some((r) => tipX(a.rects, r) !== tipX(bF.rects, r));
  check(sway, 'roots sway over time');
  const calm = frame(0, 0);
  const windy = frame(0, 1);
  check(tipX(windy.rects, r0) > tipX(calm.rects, r0), `wind leans the roots (${tipX(calm.rects, r0)} -> ${tipX(windy.rects, r0)})`);
  const spot = env._caveTrickleSpot();
  const rocks = env._caveRockLayout();
  check(Boolean(spot) && !rocks.some((r) => spot.x >= r.x - 20 && spot.x <= r.x + r.w + 20), 'the sand falls clear of the boulders');
  const stream = (rects) => rects.filter(([x, y]) => Math.abs(x - spot.x) <= 2 && y > spot.y && y < surfaceY - 8).map(([, y]) => y).join(',');
  check(stream(a.rects).split(',').length > 60, 'a long thin stream of grains reaches the floor');
  check(stream(a.rects) !== stream(frame(7).rects), 'the grains move down the stream');
  check(a.rects.some(([x, y, wd]) => y === surfaceY - 2 && wd >= 20 && x < spot.x && x + wd > spot.x), 'a small sand pile under the stream');
  const night = frame(0, 0, CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  check(night.lum < calm.lum * 0.8, `roots and sand are dimmer at night (${night.lum.toFixed(0)} vs ${calm.lum.toFixed(0)})`);
  w.Math.random = origRandom;
  delete w.frameCount;
  check(randomCalls === 0, 'zero Math.random() calls');
}

console.log('\n[G9] Reef scenery and seabed details');
{
  const env = makeEnv('CORAL_REEF');
  const surfaceY = env._surfaceRow() * env.cell;
  const W = CONFIG.CANVAS_WIDTH;
  const far = env._reefBackdropTexture();
  check(Boolean(far) && far.width === W && far.height === surfaceY && onGrid(far._ctx.rects),
    `reef backdrop painted on the PX = 2 grid (${far && far._ctx.rects.length} runs)`);
  check(env._reefBackdropTexture() === far, 'the reef backdrop texture is cached');
  const fills = [...far._ctx.fills];
  check(fills.includes('rgb(72, 180, 208)') && fills.includes('rgb(52, 154, 184)'),
    'far ridge crest and mid-ground shelf ledges are painted');
  check(fills.includes('rgb(118, 116, 148)') && fills.includes('rgb(62, 148, 148)'),
    'distant coral silhouettes are painted in muted underwater tones');
  const reaches = (x, y) => far._ctx.rects.some(([rx, ry, wd]) => ry === y && rx <= x && rx + wd > x);
  check(!reaches(W / 2, 120), 'the upper-middle water column stays open for fish and corals');
  check(reaches(24, surfaceY - 2) && reaches(W - 24, surfaceY - 2), 'side reef shelves reach down to the seabed');

  // Seabed micro-details: shells, coral rubble and starfish on open sand.
  const ground = env._groundTexture();
  const gFills = [...ground._ctx.fills];
  check(gFills.includes('rgb(255, 248, 232)') && gFills.includes('rgb(235, 114, 88)'),
    'reef seabed includes shells and starfish');
  check(gFills.some((f) => f === 'rgb(228, 138, 156)' || f === 'rgb(226, 166, 96)'),
    'reef seabed includes coral rubble flecks');

  // Fallback path (no 2D canvas): _drawReefHorizon draws plain mounts without errors.
  w.document.createElement = realCreate;
  let ok = true;
  try { env._drawTerrainStatic(env._p5Backend()); } catch (e) { ok = false; console.error(e); }
  w.document.createElement = fakeCreate;
  check(ok, 'reef headless fallback draws without errors');
}

console.log('\n[G10] Reef animated life');
{
  const env = makeEnv('CORAL_REEF');
  const surfaceY = env._surfaceRow() * env.cell;
  const rocks = env._reefRockLayout();
  const kelp = env._reefKelpLayout();
  check(kelp.length >= 5 && !kelp.some((k) => rocks.some((r) => k.x >= r.x - 4 && k.x <= r.x + r.w + 4)),
    `tall kelp placed clear of boulders (${kelp.length} stems)`);
  const anemones = env._reefAnemoneLayout();
  check(anemones.length >= 4 && anemones.every((a) => rocks.some((r) => a.x >= r.x && a.x <= r.x + r.w) && a.y < surfaceY),
    `animated anemones sit on top of boulders (${anemones.length})`);
  const vents = env._reefBubbleVents();
  check(vents.length >= 3, `bubble vents laid out (${vents.length})`);

  const origRandom = w.Math.random;
  let randomCalls = 0;
  w.Math.random = () => { randomCalls += 1; return origRandom(); };
  const frame = (f, flowX = 0.4, incident = 1, sky = 120) => {
    w.frameCount = f;
    env._avgFlowX = flowX;
    env._flowCacheDirty = false;
    env.setIncidentLight(incident);
    env.setSkyExtension(sky);
    const ctx = fakeCtx();
    const lum = [];
    const b = env._makeBackend(ctx);
    const origFill = b.fill.bind(b);
    b.fill = (r, g, bl, a) => { lum.push(r + g + bl); origFill(r, g, bl, a); };
    env._drawReefLife(surfaceY, b);
    return { rects: ctx.rects, lum: lum.reduce((s, v) => s + v, 0) / Math.max(1, lum.length) };
  };

  const f0 = frame(0);
  const f1 = frame(75);
  check(f0.rects.length > 100 && onGrid(f0.rects), `reef life drawn on PX = 2 grid (${f0.rects.length} rects)`);
  check(f0.rects.some(([, y]) => y === -120 || y === -118), 'water surface ripple renders at top of skyExtra');
  check(f0.rects.some(([, y]) => y === surfaceY), 'animated caustics shimmer along the seabed');
  const kelpTipX = (rects, k) => {
    const y = surfaceY - Math.max(4, Math.round(k.len / 2)) * 2;
    const hit = rects.find(([x, ry]) => ry === y && Math.abs(x - k.x) < 30);
    return hit ? hit[0] : null;
  };
  check(kelp.some((k) => kelpTipX(f0.rects, k) !== kelpTipX(f1.rects, k)), 'tall kelp sways over time');
  const calm = frame(0, 0);
  const strong = frame(0, 1.0);
  check(kelp.some((k) => kelpTipX(strong.rects, k) > kelpTipX(calm.rects, k)), 'marine current leans the kelp');
  const night = frame(0, 0.4, CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  check(night.lum < f0.lum * 0.85, `reef flora and vents dim at night (${night.lum.toFixed(0)} vs ${f0.lum.toFixed(0)})`);
  const nightFills = new Set();
  const nCtx = fakeCtx();
  const nb = env._makeBackend(nCtx);
  const origN = nb.fill.bind(nb);
  nb.fill = (r, g, bl, a) => { nightFills.add(`${r},${g},${bl}`); origN(r, g, bl, a); };
  w.frameCount = 20;
  env.setIncidentLight(CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  env._drawReefLife(surfaceY, nb);
  check(nightFills.has('34,211,238') || nightFills.has('167,139,250'), 'bioluminescent plankton specks glow in the reef at night');
  w.Math.random = origRandom;
  delete w.frameCount;
  check(randomCalls === 0, 'zero Math.random() calls');
}

console.log('\n[G11] Forest scenery, mushrooms and animated life');
{
  const env = makeEnv('FOREST');
  const surfaceY = env._surfaceRow() * env.cell;
  const W = CONFIG.CANVAS_WIDTH;
  const far = env._forestBackdropTexture();
  check(Boolean(far) && far.width === W && far.height === surfaceY && onGrid(far._ctx.rects),
    `forest backdrop painted on the PX = 2 grid (${far && far._ctx.rects.length} runs)`);
  check(env._forestBackdropTexture() === far, 'the forest backdrop texture is cached');
  env.weatherProfile = 'drought';
  const dryFar = env._forestBackdropTexture();
  check(dryFar !== far && [...dryFar._ctx.fills].includes('rgb(196, 204, 174)'),
    'drought shifts the forest horizon palette warmer');
  env.weatherProfile = 'normal';

  // Forest floor mushrooms present in normal/rain, omitted in drought.
  const ground = env._groundTexture();
  const gFills = [...ground._ctx.fills];
  check(gFills.some((f) => f === 'rgb(220, 68, 68)' || f === 'rgb(234, 148, 38)'),
    'forest ground includes tiny pixel-art mushrooms');
  env.weatherProfile = 'drought';
  const dryGround = env._groundTexture();
  check(![...dryGround._ctx.fills].some((f) => f === 'rgb(220, 68, 68)'),
    'drought omits forest mushrooms');
  env.weatherProfile = 'normal';

  // Animated forest life: mist wisps, daytime gliding birds, and taller swaying ferns (skipping obstacles).
  const surfRow = env._surfaceRow();
  const ferns = env._forestFernLayout();
  check(ferns.length >= 5, `forest understory ferns laid out (${ferns.length})`);
  const blockX = ferns[0].x;
  env.paintObstacle(Math.floor(blockX / env.cell), surfRow - 1, true);
  const origRandom = w.Math.random;
  let randomCalls = 0;
  w.Math.random = () => { randomCalls += 1; return origRandom(); };
  const frame = (f, wind = 0, incident = 1, weather = 'normal') => {
    w.frameCount = f;
    env.setWindVector(wind, 0);
    env.setIncidentLight(incident);
    env.setWeatherProfile(weather);
    const ctx = fakeCtx();
    env._drawForestLife(surfaceY, env._makeBackend(ctx));
    return ctx.rects;
  };
  const day = frame(0);
  const later = frame(80);
  check(day.length > 40 && onGrid(day), `forest life drawn on PX = 2 grid (${day.length} rects)`);
  check(day.some(([, y]) => y < 180), 'gliding birds appear in the daytime sky');
  check(!frame(0, 0, CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR).some(([, y]) => y < 180), 'birds do not fly at night');
  check(!frame(0, 0, 1, 'rain').some(([, y]) => y < 180), 'birds shelter during rain');
  const rootY = surfaceY - 4;
  check(!day.some(([x, y]) => y === rootY && x === blockX), 'understory ferns never grow out of a rock');
  check(day.some(([x, y], i) => later[i] && (x !== later[i][0] || y !== later[i][1])), 'mist, birds and ferns animate over time');
  w.Math.random = origRandom;
  delete w.frameCount;
  check(randomCalls === 0, 'zero Math.random() calls');

  // Headless fallback: _drawForestHorizon draws plain hills without errors.
  w.document.createElement = realCreate;
  let ok = true;
  try { env._drawTerrainStatic(env._p5Backend()); } catch (e) { ok = false; console.error(e); }
  w.document.createElement = fakeCreate;
  check(ok, 'forest headless fallback draws without errors');
}

console.log('\n[G5] Fallback & invalidation');
{
  w.document.createElement = realCreate; // harness canvas: no 2D context
  const env = makeEnv('FOREST');
  check(env._groundTexture() === null, 'no canvas context: no texture');
  let ok = true;
  try { env._drawTerrainStatic(env._p5Backend()); } catch (e) { ok = false; console.error(e); }
  check(ok && env._groundBlitted === false, 'plain-band fallback draws without errors');
  env._dirtyTerrain = false;
  env.setWeatherProfile('normal');
  check(env._dirtyTerrain === false, 'same weather keeps the terrain cache');
  env.setWeatherProfile('rain');
  check(env._dirtyTerrain === true, 'a weather change invalidates the terrain cache');
}

console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
process.exit(failed ? 1 : 0);
