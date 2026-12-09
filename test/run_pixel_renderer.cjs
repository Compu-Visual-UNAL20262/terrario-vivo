// Pixel-Art Renderer Verification Suite (Phase 0+).
// Validates PX = 2 grid alignment, headless Proxy safety, species coverage,
// senescence/detachment, pruning rebuilds, determinism, performance, and ownership.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { bootSimWorld, makeGraphics } = require('./harness.cjs');

const ROOT = path.resolve(__dirname, '..');
const PX = 2;

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return true; }
  failed++;
  console.error('  ✗ ' + msg);
  return false;
}

function makeRecordingGraphics(w, h) {
  const g = makeGraphics(w, h);
  const events = [];
  let currentFill = null;
  g.fill = (c) => { currentFill = c; };
  g.rect = (x, y, rw, rh) => {
    g._calls.rect += 1;
    events.push({ x, y, w: rw, h: rh, fill: currentFill });
  };
  g._events = events;
  return g;
}

function isMultipleOfPx(v) {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v / PX - Math.round(v / PX)) < 1e-6;
}

(async () => {
  console.log('\n[P0] PX = 2 grid alignment & species coverage');
  {
    const allRects = [];
    for (const biomeId of ['FOREST', 'CORAL_REEF', 'ARID_CAVE']) {
      const w = bootSimWorld();
      const appState = new w.AppState();
      const envGrid = new w.EnvironmentGrid();
      const lsystemEngine = new w.LSystemEngine();
      const turtleRenderer = new w.TurtleRenderer();
      const rec = makeRecordingGraphics(1440, 600);
      turtleRenderer.plantLayer = rec;
      turtleRenderer._ready = true;
      const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem: new w.ParticleSystem() });
      appState.activeBiomeId = biomeId;
      sim.reset(biomeId);

      const speciesList = w.Ecosystems.getSpeciesByBiome(biomeId);
      let x = 240;
      for (const sp of speciesList) {
        if (sp.id === 'arid_lichen') {
          envGrid.paintObstacle(70, envGrid._surfaceRow(), true);
          sim.spawnPlant(705, 420, sp.id);
        } else {
          sim.spawnPlant(x, 300, sp.id);
          x += 320;
        }
      }
      for (let t = 0; t < 18; t++) sim.stepOnce();
      check(rec._events.length > 50, `${biomeId}: native species rendered (${rec._events.length} pixel spans)`);
      allRects.push(...rec._events);
    }

    // Custom AI species across all 3 terminal kinds
    const w = bootSimWorld();
    const tr = new w.TurtleRenderer();
    const rec = makeRecordingGraphics(1440, 600);
    tr.plantLayer = rec;
    tr._ready = true;
    for (const terminal of ['leaf', 'flower', 'polyp']) {
      tr.buildGeometry({
        speciesId: 'ai_' + terminal,
        maxBranchDepth: 6,
        preset: { id: 'ai_' + terminal, isCustom: true, terminal, colorStem: '#5b3a29', colorLeaf: '#38bdf8', colorTerminal: '#f472b6', colorRoot: '#78350f' }
      }, [
        { x1: 200, y1: 480, x2: 200, y2: 430, width: 8, depth: 0, isRoot: false, isTerminal: false },
        { x1: 200, y1: 430, x2: 230, y2: 390, width: 3, depth: 4, isRoot: false, isTerminal: true },
        { x1: 200, y1: 480, x2: 205, y2: 510, width: 1.5, depth: 1, isRoot: true, isTerminal: true }
      ]);
    }
    check(rec._events.length > 20, `AI custom species (leaf/flower/polyp) render cleanly (${rec._events.length} spans)`);
    allRects.push(...rec._events);

    const aligned = allRects.every((r) => isMultipleOfPx(r.x) && isMultipleOfPx(r.y) && isMultipleOfPx(r.w) && isMultipleOfPx(r.h));
    check(aligned, `all ${allRects.length} rect() calls have x, y, w, h multiples of PX=${PX}`);
  }

  console.log('\n[P1] leafDetached & leafSenescenceStage');
  {
    const w = bootSimWorld();
    const tr = new w.TurtleRenderer();
    const plant = {
      speciesId: 'forest_canopy',
      maxBranchDepth: 8,
      preset: { id: 'forest_canopy', terminal: 'leaf', colorStem: '#6b4226', colorLeaf: '#22c55e', colorTerminal: '#86efac' }
    };

    const recLeaf = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recLeaf; tr._ready = true;
    tr.buildGeometry(plant, [{ x1: 300, y1: 300, x2: 320, y2: 270, width: 2, depth: 5, isRoot: false, isTerminal: true, leafDetached: false, leafSenescenceStage: 0 }]);

    const recSen = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recSen; tr._ready = true;
    tr.buildGeometry(plant, [{ x1: 300, y1: 300, x2: 320, y2: 270, width: 2, depth: 5, isRoot: false, isTerminal: true, leafDetached: false, leafSenescenceStage: 3 }]);

    const recBare = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recBare; tr._ready = true;
    tr.buildGeometry(plant, [{ x1: 300, y1: 300, x2: 320, y2: 270, width: 2, depth: 5, isRoot: false, isTerminal: true, leafDetached: true, leafSenescenceStage: 3 }]);

    check(recBare._events.length < recLeaf._events.length, `leafDetached omits foliage cluster (${recBare._events.length} < ${recLeaf._events.length})`);
    const leafColors = new Set(recLeaf._events.map((e) => e.fill));
    const senColors = new Set(recSen._events.map((e) => e.fill));
    const diffColors = [...senColors].some((c) => !leafColors.has(c));
    check(diffColors, 'leafSenescenceStage 0 -> 3 changes foliage palette');

    // Fase 1: forest_canopy young, mature, golden (stage 1-2), autumn (stage 3), bare, and occasional fruits
    const recYoung = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recYoung;
    tr.buildGeometry(plant, [
      { x1: 200, y1: 480, x2: 200, y2: 450, width: 8, depth: 0, isRoot: false, isTerminal: false },
      { x1: 200, y1: 450, x2: 210, y2: 425, width: 5, depth: 1, isRoot: false, isTerminal: true }
    ]);
    check(recYoung._events.length > 10, 'forest_canopy young sapling renders flared base & crown');

    const recMid = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recMid;
    tr.buildGeometry(plant, [{ x1: 300, y1: 300, x2: 320, y2: 270, width: 2, depth: 5, isRoot: false, isTerminal: true, leafDetached: false, leafSenescenceStage: 1 }]);
    const midColors = new Set(recMid._events.map((e) => e.fill));
    check([...midColors].some((c) => !leafColors.has(c)), 'forest_canopy stage 1 transitions toward golden foliage');

    // Bare depth 5-7 twigs must stay woody brown (never fallback green from rgb() parsing)
    const recBareTwig = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recBareTwig;
    tr.buildGeometry(plant, [
      { x1: 300, y1: 300, x2: 320, y2: 260, width: 2, depth: 5, isRoot: false, isTerminal: false, leafDetached: true, leafSenescenceStage: 3 },
      { x1: 320, y1: 260, x2: 335, y2: 230, width: 1.5, depth: 6, isRoot: false, isTerminal: true, leafDetached: true, leafSenescenceStage: 3 }
    ]);
    const bareAreBrown = recBareTwig._events.length > 0 && recBareTwig._events.every((e) => {
      const [r, g, b] = tr._parseHex(e.fill);
      return r >= g && g >= b;
    });
    check(bareAreBrown, 'bare defoliated depth 5-6 twigs render in warm woody brown (not green)');

    // Verify occasional fruits appear on mature outer canopy segments (with deterministic _segHash)
    const recMature = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recMature;
    const outerSegs = [];
    for (let i = 0; i < 20; i++) {
      outerSegs.push({ x1: 100 + i * 17, y1: 250 + i * 3, x2: 112 + i * 17, y2: 230 + i * 3, width: 1.5, depth: 8, isRoot: false, isTerminal: true, leafDetached: false, leafSenescenceStage: 0 });
    }
    tr.buildGeometry(plant, outerSegs);
    const hasFruit = recMature._events.some((e) => e.fill === '#ef4444');
    check(hasFruit, 'forest_canopy mature crown renders occasional pixel fruits (#ef4444)');

    // Fase 2: forest_pioneer rich 4-5 pinnae pairs + leafDetached hides pinnae
    const fernPlant = {
      speciesId: 'forest_pioneer',
      maxBranchDepth: 5,
      preset: { id: 'forest_pioneer', terminal: 'leaf', colorStem: '#15803d', colorLeaf: '#22c55e', colorTerminal: '#86efac' }
    };
    const recFernFull = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recFernFull;
    tr.buildGeometry(fernPlant, [{ x1: 400, y1: 460, x2: 414, y2: 446, width: 2, depth: 2, isRoot: false, isTerminal: true, leafDetached: false }]);
    const recFernBare = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recFernBare;
    tr.buildGeometry(fernPlant, [{ x1: 400, y1: 460, x2: 414, y2: 446, width: 2, depth: 2, isRoot: false, isTerminal: true, leafDetached: true }]);
    check(recFernFull._events.length > recFernBare._events.length + 25,
      `forest_pioneer draws dense pinnae (${recFernFull._events.length} vs bare ${recFernBare._events.length})`);

    // Fase 3: corals ignore leafSenescenceStage and render both fan & branch cleanly
    for (const spId of ['coral_fan', 'coral_branch']) {
      const coralPlant = {
        speciesId: spId,
        maxBranchDepth: 7,
        preset: {
          id: spId,
          terminal: 'polyp',
          flowAlignment: spId === 'coral_fan' ? 'perpendicular' : 'oblique',
          colorStem: spId === 'coral_fan' ? '#e11d48' : '#d97706',
          colorLeaf: spId === 'coral_fan' ? '#fb7185' : '#fbbf24',
          colorTerminal: spId === 'coral_fan' ? '#ffe4e6' : '#fef08a'
        }
      };
      const segs = [
        { x1: 300, y1: 480, x2: 300, y2: 455, width: 5, depth: 0, isRoot: false, isTerminal: false, leafSenescenceStage: 0 },
        { x1: 300, y1: 455, x2: 318, y2: 432, width: 2.5, depth: 3, isRoot: false, isTerminal: true, leafSenescenceStage: 0 }
      ];
      const segsSen = segs.map((s) => ({ ...s, leafSenescenceStage: 3 }));
      const r0 = makeRecordingGraphics(1440, 600);
      const r3 = makeRecordingGraphics(1440, 600);
      tr.plantLayer = r0; tr.buildGeometry(coralPlant, segs);
      tr.plantLayer = r3; tr.buildGeometry(coralPlant, segsSen);
      check(r0._events.length > 15 && JSON.stringify(r0._events) === JSON.stringify(r3._events),
        `${spId}: renders cleanly and ignores leafSenescenceStage`);
    }

    // Fase 4: arid_cactus 3-rib + cream spines + 7x7 flower & arid_lichen rock-hugging
    const cactusPlant = {
      speciesId: 'arid_cactus',
      maxBranchDepth: 7,
      preset: { id: 'arid_cactus', biomeId: 'ARID_CAVE', terminal: 'flower', colorStem: '#15803d', colorLeaf: '#22c55e', colorTerminal: '#fb7185' }
    };
    const recCactus = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recCactus;
    tr.buildGeometry(cactusPlant, [
      { x1: 500, y1: 480, x2: 500, y2: 450, width: 12, depth: 0, isRoot: false, isTerminal: false },
      { x1: 500, y1: 450, x2: 500, y2: 420, width: 10, depth: 2, isRoot: false, isTerminal: true }
    ]);
    const hasCreamSpine = recCactus._events.some((e) => e.fill === '#fef3c7');
    const hasYellowCenter = recCactus._events.some((e) => e.fill === '#facc15');
    check(hasCreamSpine && hasYellowCenter, 'arid_cactus renders cream spines and 7x7 yellow-centered blossom');

    const lichenPlant = {
      speciesId: 'arid_lichen',
      maxBranchDepth: 4,
      maxRootDepth: 0,
      preset: { id: 'arid_lichen', biomeId: 'ARID_CAVE', isAnchorable: true, rootDepth: 0, terminal: 'polyp', colorStem: '#0d9488', colorLeaf: '#84cc16', colorTerminal: '#d9f99d' }
    };
    const recLichen = makeRecordingGraphics(1440, 600);
    tr.plantLayer = recLichen;
    tr.buildGeometry(lichenPlant, [
      { x1: 700, y1: 440, x2: 710, y2: 432, width: 3, depth: 2, isRoot: false, isTerminal: true }
    ]);
    check(recLichen._events.some((e) => e.fill === '#d9f99d') && recLichen._events.some((e) => e.fill === '#84cc16'),
      'arid_lichen renders dithered thallus lobes and apothecia');

    // Fase 5: AI custom species extreme colors (#ffffff and #000000) + 7x7 & 5x5 flowers
    for (const hex of ['#ffffff', '#000000']) {
      const recExt = makeRecordingGraphics(1440, 600);
      tr.plantLayer = recExt;
      tr.buildGeometry({
        speciesId: 'ai_ext_' + hex,
        maxBranchDepth: 6,
        preset: { id: 'ai_ext_' + hex, isCustom: true, terminal: 'flower', colorStem: hex, colorLeaf: hex, colorTerminal: hex, colorRoot: hex }
      }, [
        { x1: 180, y1: 480, x2: 180, y2: 440, width: 8, depth: 0, isRoot: false, isTerminal: false },
        { x1: 180, y1: 440, x2: 205, y2: 410, width: 3.2, depth: 4, isRoot: false, isTerminal: true },
        { x1: 180, y1: 440, x2: 162, y2: 415, width: 2.0, depth: 5, isRoot: false, isTerminal: true }
      ]);
      const distinctCols = new Set(recExt._events.map((e) => e.fill));
      check(distinctCols.size >= 3, `AI extreme color ${hex} preserves >= 3 distinct shading tones (got ${distinctCols.size})`);
      check(recExt._events.some((e) => e.fill === '#facc15'), `AI floral ${hex} renders yellow blossom centers`);
    }
  }

  console.log('\n[P2] rebuildAll after pruning removes stale segments');
  {
    const w = bootSimWorld();
    const appState = new w.AppState();
    const envGrid = new w.EnvironmentGrid();
    const lsystemEngine = new w.LSystemEngine();
    const turtleRenderer = new w.TurtleRenderer();
    const rec = makeRecordingGraphics(1440, 600);
    turtleRenderer.plantLayer = rec;
    turtleRenderer._ready = true;
    const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem: new w.ParticleSystem() });
    sim.reset('FOREST');
    const p = sim.spawnPlant(480, 300, 'forest_canopy');
    for (let t = 0; t < 30; t++) sim.stepOnce();
    const beforeRebuild = makeRecordingGraphics(1440, 600);
    turtleRenderer.plantLayer = beforeRebuild;
    turtleRenderer.rebuildAll(sim.plants);

    const target = p.segments[Math.floor(p.segments.length / 2)];
    sim.pruneAt(target.x2, target.y2, 40);
    const afterRebuild = makeRecordingGraphics(1440, 600);
    turtleRenderer.plantLayer = afterRebuild;
    turtleRenderer.rebuildAll(sim.plants);
    check(afterRebuild._events.length < beforeRebuild._events.length,
      `rebuildAll after prune draws fewer spans (${afterRebuild._events.length} < ${beforeRebuild._events.length})`);
  }

  console.log('\n[P3] determinism & zero Math.random calls');
  {
    const runRender = () => {
      const w = bootSimWorld();
      const appState = new w.AppState();
      const envGrid = new w.EnvironmentGrid();
      const turtleRenderer = new w.TurtleRenderer();
      turtleRenderer.plantLayer = makeGraphics(1440, 600);
      turtleRenderer._ready = true;
      const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine: new w.LSystemEngine(), turtleRenderer, particleSystem: new w.ParticleSystem() });
      sim.reset('FOREST');
      sim.spawnPlant(400, 300, 'forest_canopy');
      sim.spawnPlant(600, 300, 'forest_pioneer');
      for (let t = 0; t < 15; t++) sim.stepOnce();

      const origRandom = w.Math.random;
      let randomCalls = 0;
      w.Math.random = () => { randomCalls += 1; return origRandom(); };

      const rec = makeRecordingGraphics(1440, 600);
      turtleRenderer.plantLayer = rec;
      turtleRenderer.rebuildAll(sim.plants);

      const drawEvents = [];
      w.rect = (x, y, rw, rh) => drawEvents.push({ x, y, w: rw, h: rh });
      envGrid.setWindVector(0.6, 0);
      turtleRenderer.drawAll(sim.plants, envGrid);

      w.Math.random = origRandom;
      return { events: rec._events, drawEvents, randomCalls };
    };
    const a = runRender();
    const b = runRender();
    check(a.randomCalls === 0 && b.randomCalls === 0, `0 Math.random() calls in render (got ${a.randomCalls}, ${b.randomCalls})`);
    check(JSON.stringify(a.events) === JSON.stringify(b.events), 'buildGeometry is byte-identical across runs');
    check(a.drawEvents.every((r) => isMultipleOfPx(r.x) && isMultipleOfPx(r.y) && isMultipleOfPx(r.w) && isMultipleOfPx(r.h)),
      'drawAll() wind/bud rects also align to PX=2');
  }

  console.log('\n[P4] headless core Proxy compatibility + rebuildAll 50-plant benchmark');
  {
    const sdk = await import(pathToFileURL(path.resolve(ROOT, 'core', 'index.mjs')).href);
    const world = sdk.createWorld('FOREST');
    world.spawn(480, 480, 'forest_canopy');
    world.grow(10);
    check(world.sim.plants.length === 1 && world.sim.plants[0].segments.length > 0, 'core headless Proxy graphics works without error');

    const w = bootSimWorld();
    const appState = new w.AppState();
    const envGrid = new w.EnvironmentGrid();
    const turtleRenderer = new w.TurtleRenderer();
    turtleRenderer.plantLayer = makeGraphics(1440, 600);
    turtleRenderer._ready = true;
    const sim = new w.SimulationEngine({ envGrid, appState, lsystemEngine: new w.LSystemEngine(), turtleRenderer, particleSystem: new w.ParticleSystem() });
    sim.reset('FOREST');
    for (let i = 0; i < 50; i++) {
      sim.spawnPlant(60 + (i % 25) * 52, 480, i % 2 === 0 ? 'forest_canopy' : 'forest_pioneer');
    }
    for (let t = 0; t < 60; t++) sim.stepOnce();
    turtleRenderer.rebuildAll(sim.plants); // warm JIT
    const rebuildRuns = [];
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      turtleRenderer.rebuildAll(sim.plants);
      rebuildRuns.push(performance.now() - t0);
    }
    rebuildRuns.sort((a, b) => a - b);
    const rebuildMs = rebuildRuns[1];
    console.log(`  rebuildAll (50 mature plants, ${sim.metrics.totalSegments} segs): median ${rebuildMs.toFixed(2)} ms [${rebuildRuns.map((v) => v.toFixed(1)).join(', ')}]`);
    check(rebuildMs < 40, `rebuildAll(50 plants) median < 40 ms (${rebuildMs.toFixed(2)} ms)`);

    // Browser-like 2D drawingContext for drawAll fast-path benchmark
    let drawFillRects = 0;
    let savedStates = 0;
    w.drawingContext = {
      imageSmoothingEnabled: true,
      fillStyle: '',
      save() { savedStates += 1; },
      restore() { savedStates -= 1; },
      fillRect() { drawFillRects += 1; }
    };
    envGrid.setWindVector(0.9, 0.2);
    for (let f = 0; f < 10; f++) turtleRenderer.drawAll(sim.plants, envGrid);
    const tDraw0 = performance.now();
    for (let f = 0; f < 60; f++) turtleRenderer.drawAll(sim.plants, envGrid);
    const drawAvgMs = (performance.now() - tDraw0) / 60;
    console.log(`  drawAll (50 plants + wind, 2D ctx): avg ${drawAvgMs.toFixed(3)} ms/frame (${Math.round(drawFillRects / 70)} rects/frame)`);
    check(savedStates === 0, 'drawAll balances drawingContext save()/restore()');
    check(drawAvgMs < 2, `drawAll(50 plants + wind) < 2 ms/frame (${drawAvgMs.toFixed(3)} ms)`);
  }

  console.log('\n[P5] ownership & script order integrity');
  {
    const trHead = fs.readFileSync(path.join(ROOT, 'public/src/lsystem/TurtleRenderer.js'), 'utf8').slice(0, 120);
    const ssHead = fs.readFileSync(path.join(ROOT, 'public/src/lsystem/SegmentStyle.js'), 'utf8').slice(0, 120);
    check(trHead.includes('@owner Nicolas'), 'TurtleRenderer.js preserves @owner Nicolas');
    check(ssHead.includes('@owner Nicolas'), 'SegmentStyle.js preserves @owner Nicolas');
    const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"/g)].map((m) => m[1]);
    check(scripts.length === 18 && scripts.includes('./src/lsystem/TurtleRenderer.js'), 'index.html preserves 18 deferred scripts (incl. FaunaSystem.js)');
  }

  console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
