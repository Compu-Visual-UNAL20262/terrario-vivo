// Phase B2b — PNG rasterization suite.
//
// Works in BOTH environments: with @resvg/resvg-js installed it verifies real
// PNG output; without it, it verifies the graceful missing-dependency contract.
'use strict';

const { pathToFileURL } = require('node:url');
const path = require('node:path');
const Module = require('node:module');

let passed = 0;
let failed = 0;
function check(cond, msg) {
  if (cond) { passed++; return; }
  failed++;
  console.error('  ✗ ' + msg);
}

function pngDims(buf) {
  // IHDR width/height live at byte offsets 16 and 20.
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), colorType: buf[25] };
}
function isPng(buf) {
  return Buffer.isBuffer(buf) && buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a';
}

(async () => {
  const sdk = await import(pathToFileURL(path.resolve(__dirname, '..', 'core', 'index.mjs')).href);
  const { createWorld } = sdk;
  const { captureFrames, composeSheetSvg } = require('../core/export/SpriteSheetExporter.cjs');
  const rasterSheet = require('../core/export/RasterSheet.cjs');

  const makeWorld = () => { const w = createWorld('FOREST'); w.spawn(400, 480, 'forest_canopy'); return w; };
  const capture = (opts = {}) => captureFrames({ makeWorld, frames: [1, 3, 8, 21], columns: 2, padding: 4, ...opts });

  console.log('\n[G0] composed full-sheet SVG geometry');
  {
    const cap = capture();
    const svg = composeSheetSvg(cap);
    check(/^<\?xml/.test(svg) && /<\/svg>\s*$/.test(svg), 'composed sheet is a standalone SVG');
    check(svg.includes(`width="${cap.sheet.width}" height="${cap.sheet.height}"`),
      'composed sheet SVG is sized to the full atlas sheet');
    // One nested <svg> per frame (plus the outer root).
    const nested = (svg.match(/<svg\b/g) || []).length;
    check(nested === cap.frames.length + 1, `one nested <svg> per frame (${nested - 1} frames)`);
    // Frames are positioned at their atlas x/y.
    const f1 = cap.frames[1];
    check(svg.includes(`x="${f1.x}" y="${f1.y}"`), 'nested frames carry their atlas x/y offset');
  }

  console.log('\n[G1] availability + missing-dependency contract');
  {
    check(typeof rasterSheet.isAvailable() === 'boolean', 'isAvailable() returns a boolean');

    // Simulate the dependency being absent regardless of the real environment.
    const origResolve = Module._resolveFilename;
    Module._resolveFilename = function (req, ...rest) {
      if (req === '@resvg/resvg-js') { const e = new Error('hidden'); e.code = 'MODULE_NOT_FOUND'; throw e; }
      return origResolve.call(this, req, ...rest);
    };
    try {
      check(rasterSheet.isAvailable() === false, 'isAvailable() is false when the dep is hidden');
      let thrown = null;
      try { rasterSheet.rasterize(capture(), {}); } catch (e) { thrown = e; }
      check(thrown && thrown.code === 'RASTERIZER_MISSING', 'rasterize throws RASTERIZER_MISSING when dep absent');
      check(thrown && /npm install @resvg\/resvg-js/.test(thrown.message), 'error message tells the user how to install');
    } finally {
      Module._resolveFilename = origResolve;
    }
  }

  const available = rasterSheet.isAvailable();
  if (!available) {
    console.log('\n[G2-G5] SKIPPED — @resvg/resvg-js not installed in this environment');
    console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed} (raster render skipped)`);
    if (failed > 0) process.exit(1);
    return;
  }

  console.log('\n[G2] PNG is valid and dimensions match the atlas');
  {
    const cap = capture();
    const r = rasterSheet.rasterize(cap, {});
    check(isPng(r.png), 'output has a valid PNG signature');
    const d = pngDims(r.png);
    check(d.w === cap.sheet.width && d.h === cap.sheet.height,
      `PNG dims equal atlas sheet size (${d.w}x${d.h} == ${cap.sheet.width}x${cap.sheet.height})`);
    check(r.width === cap.sheet.width && r.height === cap.sheet.height, 'reported dims match the atlas sheet');
  }

  console.log('\n[G3] transparency vs. background');
  {
    const cap = capture();
    const transparent = rasterSheet.rasterize(cap, {});
    check(pngDims(transparent.png).colorType === 6, 'transparent export is RGBA (color type 6)');
    const withBg = rasterSheet.rasterize(cap, { background: '#0b1d12' });
    check(isPng(withBg.png), 'background export is a valid PNG');
    check(withBg.png.length !== transparent.png.length, 'background changes the raster bytes');
  }

  console.log('\n[G4] scale coherence');
  {
    const cap = capture();
    const r2 = rasterSheet.rasterize(cap, { scale: 2 });
    const d = pngDims(r2.png);
    check(d.w === cap.sheet.width * 2 && d.h === cap.sheet.height * 2,
      `scale 2 doubles PNG dims (${d.w}x${d.h})`);
    check(r2.scale === 2, 'reported scale is 2');
  }

  console.log('\n[G5] determinism');
  {
    const a = rasterSheet.rasterize(capture(), {});
    const b = rasterSheet.rasterize(capture(), {});
    check(Buffer.compare(a.png, b.png) === 0, 'two rasterizations of identical input are byte-identical');
  }

  console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
  if (failed > 0) process.exit(1);
})().catch((err) => { console.error(err); process.exit(1); });
