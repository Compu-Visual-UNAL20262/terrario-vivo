// Phase B2a — frame-sequence & atlas exporter suite.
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

(async () => {
  const sdk = await import(pathToFileURL(path.resolve(__dirname, '..', 'core', 'index.mjs')).href);
  const { createWorld } = sdk;
  const { captureFrames } = require('../core/export/SpriteSheetExporter.cjs');

  const makeFern = () => {
    const w = createWorld('FOREST');
    w.spawn(400, 480, 'forest_canopy');
    return w;
  };

  console.log('\n[S1] frame capture & grid layout');
  {
    const r = captureFrames({ makeWorld: makeFern, frames: [1, 3, 5, 8], columns: 2 });
    check(r.frames.length === 4, 'captures one frame per requested tick');
    check(r.sheet.columns === 2 && r.sheet.rows === 2, '2-column request -> 2x2 grid');
    check(r.sheet.width === 2 * r.sheet.cellWidth && r.sheet.height === 2 * r.sheet.cellHeight,
      'sheet dimensions = grid * cell size');
    // Frame regions tile without overlap.
    const f = r.frames;
    check(f[0].x === 0 && f[0].y === 0, 'frame 0 at origin');
    check(f[1].x === r.sheet.cellWidth && f[1].y === 0, 'frame 1 to the right');
    check(f[2].x === 0 && f[2].y === r.sheet.cellHeight, 'frame 2 wraps to next row');
  }

  console.log('\n[S2] frames reflect real growth stages');
  {
    const r = captureFrames({ makeWorld: makeFern, frames: [1, 3, 8] });
    const strokes = r.frames.map((fr) => (fr.svg.match(/<line/g) || []).length);
    check(strokes[0] < strokes[1] && strokes[1] <= strokes[2],
      `stroke count grows across frames (${strokes.join(' -> ')})`);
    check(strokes[0] >= 1, 'earliest frame already has geometry');
  }

  console.log('\n[S3] atlas JSON is TexturePacker-shaped');
  {
    const r = captureFrames({ makeWorld: makeFern, frames: [2, 6] });
    const names = Object.keys(r.atlas.frames);
    check(names.length === 2 && names[0] === 'frame_0002', 'frame keys are zero-padded by tick');
    const rec = r.atlas.frames.frame_0006;
    check(rec && rec.frame && typeof rec.frame.x === 'number' && typeof rec.frame.w === 'number',
      'each frame record has a {x,y,w,h} region');
    check(r.atlas.meta.size.w > 0 && r.atlas.meta.size.h > 0, 'meta carries sheet size');
    check(Array.isArray(r.atlas.meta.ticks) && r.atlas.meta.ticks.join(',') === '2,6',
      'meta lists the ordered tick sequence');
  }

  console.log('\n[S4] dedupe + sort of frame ticks');
  {
    const r = captureFrames({ makeWorld: makeFern, frames: [8, 1, 8, 3, 1] });
    check(r.frames.length === 3 && r.atlas.meta.ticks.join(',') === '1,3,8',
      'duplicate/unsorted ticks are deduped and sorted ascending');
  }

  console.log('\n[S5] determinism');
  {
    const a = captureFrames({ makeWorld: makeFern, frames: [2, 5, 10] });
    const b = captureFrames({ makeWorld: makeFern, frames: [2, 5, 10] });
    const sa = a.frames.map((f) => f.svg).join('|');
    const sb = b.frames.map((f) => f.svg).join('|');
    check(sa === sb, 'two captures produce byte-identical frame SVGs');
  }

  console.log('\n[S6] padding offsets cells');
  {
    const r = captureFrames({ makeWorld: makeFern, frames: [1, 2], columns: 2, padding: 8 });
    check(r.frames[1].x === r.sheet.cellWidth + 8, 'padding is inserted between cells');
  }

  console.log(`\n============================\nPASS checks: ${passed}  FAIL checks: ${failed}`);
  if (failed > 0) process.exit(1);
})().catch((err) => { console.error(err); process.exit(1); });
