// Phase B1 — SVG exporter suite.
'use strict';

const { pathToFileURL } = require('node:url');
const path = require('node:path');

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return; }
  failed++;
  console.error('  ✗ ' + msg);
}

/** Minimal well-formedness check: tags balance and the root is <svg>. */
function isWellFormedSvg(svg) {
  if (!/^<\?xml/.test(svg)) return false;
  if (!/<svg[\s>]/.test(svg) || !/<\/svg>\s*$/.test(svg)) return false;
  // Balance <g> open/close.
  const opens = (svg.match(/<g\b/g) || []).length;
  const closes = (svg.match(/<\/g>/g) || []).length;
  return opens === closes;
}

(async () => {
  const sdk = await import(pathToFileURL(path.resolve(__dirname, '..', 'core', 'index.mjs')).href);
  const { createWorld } = sdk;
  const { exportSvg, countStrokes, LAYER_ORDER } = require('../core/export/SvgExporter.cjs');

  console.log('\n[E1] basic SVG structure');
  {
    const w = createWorld('FOREST');
    w.spawn(400, 480, 'forest_canopy');
    w.grow(50);
    const svg = w.exportSvg();
    check(isWellFormedSvg(svg), 'exported SVG is well-formed (xml decl, <svg> root, balanced <g>)');
    check(svg.includes(`viewBox="0 0 ${w.config.CANVAS_WIDTH} ${w.config.CANVAS_HEIGHT}"`),
      'viewBox matches CONFIG canvas size');
    check(/<g id="stems">/.test(svg), 'stems layer present');
    check(LAYER_ORDER.join(',') === 'roots,stems,foliage,terminals', 'layer order is roots,stems,foliage,terminals');
  }

  console.log('\n[E2] stroke count == segment count');
  {
    const w = createWorld('FOREST');
    w.spawn(400, 480, 'forest_canopy');
    w.grow(50);
    const segs = w.sim.plants[0].segments.length;
    const svg = w.exportSvg();
    const lines = (svg.match(/<line\b/g) || []).length;
    check(lines === segs, `one <line> per segment (${lines} vs ${segs})`);
    check(countStrokes(w.sim.plants) === segs, 'countStrokes matches segment total');
  }

  console.log('\n[E3] transparent vs. background');
  {
    const w = createWorld('FOREST');
    w.spawn(400, 480, 'forest_canopy');
    w.grow(20);
    const transparent = w.exportSvg();
    const withBg = w.exportSvg({ background: '#0b1d12' });
    check(!/<rect/.test(transparent), 'default export has no background rect (transparent)');
    check(/<rect[^>]*fill="#0b1d12"/.test(withBg), 'background option emits a full-canvas rect');
  }

  console.log('\n[E4] determinism');
  {
    const a = createWorld('CORAL_REEF');
    const b = createWorld('CORAL_REEF');
    a.spawn(480, 300, 'coral_fan'); b.spawn(480, 300, 'coral_fan');
    a.grow(40); b.grow(40);
    check(a.exportSvg() === b.exportSvg(), 'identical worlds export byte-identical SVG');
  }

  console.log('\n[E5] every biome/species exports cleanly');
  {
    const cases = [
      ['FOREST', 'forest_canopy'], ['FOREST', 'forest_pioneer'],
      ['CORAL_REEF', 'coral_fan'], ['CORAL_REEF', 'coral_branch'],
      ['ARID_CAVE', 'arid_cactus'], ['ARID_CAVE', 'arid_lichen']
    ];
    let allOk = true;
    for (const [biome, species] of cases) {
      const w = createWorld(biome);
      w.spawn(480, biome === 'CORAL_REEF' ? 300 : 480, species);
      w.grow(40);
      const svg = w.exportSvg();
      if (!isWellFormedSvg(svg) || (svg.match(/<line\b/g) || []).length === 0) {
        allOk = false;
        console.error(`    ${biome}/${species} produced no strokes or malformed svg`);
      }
    }
    check(allOk, 'all 6 native species export well-formed, non-empty SVG');
  }

  console.log('\n[E6] custom AI species inherits styling');
  {
    const w = createWorld('FOREST');
    w.registerCustomSpecies('FOREST', {
      id: 'custom_svg1', label: 'C', axiom: 'X', rules: { X: 'F[+X][-X]FX', F: 'FF' },
      maxDepth: 5, branchDepth: 5, rootDepth: 2, angle: 28, segmentLength: 14,
      branchProb: 0.5, minLight: 0.2, energyCost: 0.02, rootCost: 0.02,
      growthIntervalTicks: 1, segmentOpacity: 0.3, flowAlignment: 'none', terminal: 'leaf',
      colorStem: '#5b3a1a', colorLeaf: '#3fa34d', colorRoot: '#7c4a12', colorTerminal: '#9be68a'
    });
    w.spawn(400, 480, 'custom_svg1');
    w.grow(30);
    const svg = w.exportSvg();
    check(svg.includes('#5b3a1a') || svg.includes('#3fa34d'), 'custom species colors appear in the SVG');
  }

  console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
  if (failed > 0) process.exit(1);
})().catch((err) => { console.error(err); process.exit(1); });
