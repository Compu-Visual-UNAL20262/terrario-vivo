// Sky bodies regression suite (EnvironmentGrid._skyBodies / _drawSkyBodies).
//   [S1] the sun follows an arc: East on the right, high at noon, low near the horizon
//   [S2] colour: warm (orange) near the horizon, yellow at noon
//   [S3] day / twilight / night: sun fades out, moon and stars fade in
//   [S4] drawing: PX = 2 grid, zero Math.random, rays turn over time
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
const env = new w.EnvironmentGrid();
env.reset('FOREST');
const surfaceY = env._surfaceRow() * env.cell;
const at = (deg, light = 1) => {
  env.setLightAngleDeg(deg);
  env.setIncidentLight(light);
  return env._skyBodies();
};

console.log('\n[S1] Arc');
{
  const dawn = at(15).sun;
  const noon = at(90).sun;
  const dusk = at(165).sun;
  check(dawn.x > noon.x && noon.x > dusk.x, `East is on the right (x ${dawn.x.toFixed(0)} > ${noon.x.toFixed(0)} > ${dusk.x.toFixed(0)})`);
  check(noon.y < dawn.y && noon.y < dusk.y, `the sun is higher at noon (y ${noon.y.toFixed(0)} vs ${dawn.y.toFixed(0)})`);
  check(Math.abs(dawn.y - dusk.y) < 1, 'sunrise and sunset sit at the same height');
  const lowest = Math.max(at(0).sun.y, at(180).sun.y);
  check(lowest <= surfaceY - 92 - 46, `the lowest sun (rays included) stays above the hills (y ${lowest.toFixed(0)})`);
}

console.log('\n[S2] Colour by time of day');
{
  const dawn = at(15).sun;
  const noon = at(90).sun;
  check(dawn.warm > 0.6 && noon.warm < 0.05, `warm near the horizon (${dawn.warm.toFixed(2)}), yellow at noon (${noon.warm.toFixed(2)})`);
}

console.log('\n[S3] Day, twilight and night');
{
  const day = at(90, 1);
  check(day.sun.alpha === 1 && day.moon.alpha === 0 && day.stars.alpha === 0, 'full day: sun only');
  check(at(160, 0.72).sun.alpha === 1, 'early twilight: the sun stays solid (and warm)');
  const dusk = at(160, 0.5);
  check(dusk.sun.alpha > 0 && dusk.sun.alpha < 1, `late twilight: the sun is fading (${dusk.sun.alpha.toFixed(2)})`);
  const night = at(60, w.CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  check(night.sun.alpha === 0 && night.moon.alpha === 1 && night.stars.alpha === 1, 'night: moon and stars, no sun');
  check(Math.abs(night.moon.x - (w.CONFIG.CANVAS_WIDTH - night.sun.x)) < 1e-6, 'the moon travels the mirrored path');
  env.weatherProfile = 'rain';
  check(at(90, 1).sun.alpha < 0.5, 'rain clouds dim the sun');
  env.weatherProfile = 'normal';
  const nightIncident = w.CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR;
  env.setIncidentLight(nightIncident);
  env.setLightAngleDeg(90);
  const cycleNight = env._skyBodies();
  const cycleNightColors = env.getSkyAndGroundColors();
  const readVeilAlpha = () => {
    let alpha = null;
    env._drawNightVeil({
      noStroke() {},
      fill(_r, _g, _b, nextAlpha) { alpha = nextAlpha; },
      fillRect() {}
    }, env.nightMode ? nightIncident : env.incidentLight);
    return alpha;
  };
  const cycleNightVeil = readVeilAlpha();
  env.nightMode = true;
  env.setIncidentLight(1);
  env.setLightAngleDeg(90);
  const forcedNight = env._skyBodies();
  check(JSON.stringify(forcedNight) === JSON.stringify(cycleNight),
    'visual night mode matches cycle-night sun, moon and stars');
  check(env.getIncidentLight() === 1, 'visual night mode leaves simulation incident light unchanged');
  check(JSON.stringify(env.getSkyAndGroundColors()) === JSON.stringify(cycleNightColors) &&
    readVeilAlpha() === cycleNightVeil,
  'visual night mode matches the cycle-night backdrop tint');
  env.nightMode = false;
}

console.log('\n[S4] Drawing');
{
  const rects = [];
  const ctx = {
    fillStyle: '',
    fillRect(x, y, wd, h) { rects.push([x, y, wd, h, this.fillStyle]); },
    save() {}, restore() {}, beginPath() {}, fill() {}, moveTo() {}, lineTo() {}, closePath() {}
  };
  const b = env._makeBackend(ctx);
  const origRandom = w.Math.random;
  let randomCalls = 0;
  w.Math.random = () => { randomCalls += 1; return origRandom(); };

  at(70, 1);
  w.frameCount = 0;
  env._drawSkyBodies(b);
  const sunRects = rects.splice(0).map((r) => r.slice(0, 2).join(',')).sort().join(';');
  check(sunRects.length > 0, 'the sun is drawn by day');
  w.frameCount = 600; // 10 s later
  env._drawSkyBodies(b);
  const sunLater = rects.splice(0).map((r) => r.slice(0, 2).join(',')).sort().join(';');
  check(sunLater !== sunRects, 'the rays turn over time');

  at(60, w.CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  w.frameCount = 0;
  env._drawSkyBodies(b);
  const night = rects.splice(0);
  check(night.length > 80, `night draws the moon and the stars (${night.length} rects)`);
  w.frameCount = 90;
  env._drawSkyBodies(b);
  const night2 = rects.splice(0);
  check(night2.map((r) => r[4]).join() !== night.map((r) => r[4]).join(), 'the stars twinkle');

  // Night-sky tint bands span the full width; every other rect is a 2x2 sprite pixel.
  const W = w.CONFIG.CANVAS_WIDTH;
  check(night.filter((r) => r[2] === W).length === 12, 'night darkens the sky in 12 bands');
  const all = night.concat(night2).filter((r) => r[2] !== W);
  check(all.every(([x, y, wd, h]) => x % 2 === 0 && Math.abs(y % 2) === 0 && wd === 2 && h === 2),
    'every pixel lands on the PX = 2 grid');
  w.Math.random = origRandom;
  check(randomCalls === 0, 'zero Math.random() calls');

  // p5 fallback backend (headless no-ops) must not throw.
  let ok = true;
  try { env._drawSkyBodies(); } catch (e) { ok = false; console.error(e); }
  check(ok, 'drawing through the p5 backend works');
  delete w.frameCount;
}

console.log('\n[S5] Clouds at night');
{
  const fills = [];
  const ctx = { set fillStyle(v) { fills.push(v); }, get fillStyle() { return ''; }, fillRect() {}, save() {}, restore() {} };
  const b = env._makeBackend(ctx);
  at(90, 1);
  env._drawClouds(b);
  const day = fills.splice(0);
  at(60, w.CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR);
  env._drawClouds(env._makeBackend(ctx));
  const night = fills.splice(0);
  check(day.some((f) => /255,\s*255,\s*255/.test(f)), 'clouds are white by day');
  check(night.length > 0 && !night.some((f) => /255,\s*255,\s*255/.test(f)), 'clouds turn moonlit grey-blue at night');
}

console.log('\n============================');
console.log(`PASS checks: ${passed}  FAIL checks: ${failed}`);
process.exit(failed ? 1 : 0);
