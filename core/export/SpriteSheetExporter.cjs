// Phase B2a — frame-sequence & atlas exporter (vector frames, no native deps).
//
// Uses the deterministic replay of the headless core to capture the plant
// geometry at a list of growth ticks, emitting one layered SVG per frame plus
// a standard atlas JSON describing a virtual grid layout. The atlas follows the
// common TexturePacker/Phaser "JSON (Hash)" shape so a rasterizer (Phase B2b)
// or a game engine importer can place frames on a sheet of known cell size.
//
// This stage is pure and dependency-free: it produces VECTOR frames + layout.
// Turning the SVG frames into a PNG sprite sheet is an isolated follow-up
// (Phase B2b) behind an optional native canvas/resvg dependency.
//
// Determinism: a world grown incrementally through the sorted frame ticks
// yields the same geometry at each tick as a world grown straight to it.

'use strict';

const { exportSvg } = require('./SvgExporter.cjs');

/**
 * Captures growth frames from a SDK world factory.
 * @param {object} args
 * @param {() => object} args.makeWorld Factory returning a fresh SDK world
 *        (from createWorld()) already seeded (or ready to import a scene).
 * @param {number[]} args.frames Tick numbers to capture (deduped & sorted asc).
 * @param {number} [args.cellWidth]  Frame cell width  (default: world canvas w).
 * @param {number} [args.cellHeight] Frame cell height (default: world canvas h).
 * @param {number} [args.columns]    Sheet columns (default: ceil(sqrt(n))).
 * @param {number} [args.padding=0]  Padding between cells (px).
 * @param {string|null} [args.background=null] SVG background per frame.
 * @returns {{ frames: Array<{name,tick,x,y,w,h,svg}>, atlas: object, sheet: {width,height,columns,rows,cellWidth,cellHeight,padding} }}
 */
function captureFrames(args) {
  const {
    makeWorld,
    frames,
    padding = 0,
    background = null
  } = args;

  if (typeof makeWorld !== 'function') throw new Error('[SpriteSheet] makeWorld factory is required');
  const ticks = Array.from(new Set((frames || []).map((t) => Math.max(0, Math.trunc(t))))).sort((a, b) => a - b);
  if (ticks.length === 0) throw new Error('[SpriteSheet] frames must list at least one tick');

  const world = makeWorld();
  const cellWidth = args.cellWidth || world.config.CANVAS_WIDTH;
  const cellHeight = args.cellHeight || world.config.CANVAS_HEIGHT;
  const columns = args.columns && args.columns > 0 ? Math.trunc(args.columns) : Math.ceil(Math.sqrt(ticks.length));
  const rows = Math.ceil(ticks.length / columns);

  // Grow incrementally and snapshot at each requested tick.
  const captured = [];
  let cur = 0;
  for (let i = 0; i < ticks.length; i++) {
    const t = ticks[i];
    if (t > cur) { world.grow(t - cur); cur = t; }
    const svg = world.exportSvg({ width: cellWidth, height: cellHeight, background });
    captured.push({ tick: t, svg });
  }

  // Lay frames onto a virtual grid.
  const outFrames = [];
  const atlasFrames = {};
  for (let i = 0; i < captured.length; i++) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * (cellWidth + padding);
    const y = row * (cellHeight + padding);
    const name = `frame_${String(captured[i].tick).padStart(4, '0')}`;
    const entry = { name, tick: captured[i].tick, x, y, w: cellWidth, h: cellHeight, svg: captured[i].svg };
    outFrames.push(entry);
    // TexturePacker JSON (Hash) frame record.
    atlasFrames[name] = {
      frame: { x, y, w: cellWidth, h: cellHeight },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: cellWidth, h: cellHeight },
      sourceSize: { w: cellWidth, h: cellHeight },
      duration: 100
    };
  }

  const sheetWidth = columns * cellWidth + (columns - 1) * padding;
  const sheetHeight = rows * cellHeight + (rows - 1) * padding;

  const atlas = {
    frames: atlasFrames,
    meta: {
      app: 'terrario-vivo',
      version: '1.0',
      format: 'RGBA8888',
      size: { w: sheetWidth, h: sheetHeight },
      scale: '1',
      // Ordered tick list so animation importers keep growth order.
      frameTags: [{ name: 'growth', from: 0, to: ticks.length - 1, direction: 'forward' }],
      ticks
    }
  };

  return {
    frames: outFrames,
    atlas,
    sheet: { width: sheetWidth, height: sheetHeight, columns, rows, cellWidth, cellHeight, padding }
  };
}

/**
 * Composes the per-frame SVGs into ONE full-sheet SVG whose geometry sits at
 * the exact atlas coordinates. Each frame is embedded as a nested <svg> placed
 * at its { x, y, w, h } cell, which both positions and clips it. Rasterizing
 * this single document guarantees the PNG pixels line up 1:1 with atlas.json.
 *
 * @param {{frames:Array,sheet:object,atlas:object}} captured Result of captureFrames.
 * @param {object} [opts]
 * @param {string|null} [opts.background=null] Full-sheet background fill.
 * @returns {string} A standalone SVG document sized to the whole sheet.
 */
function composeSheetSvg(captured, opts = {}) {
  const { frames, sheet } = captured;
  const bg = opts.background || null;
  const parts = [];
  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + sheet.width + '" height="' + sheet.height +
    '" viewBox="0 0 ' + sheet.width + ' ' + sheet.height + '">');
  if (bg) {
    parts.push('<rect x="0" y="0" width="' + sheet.width + '" height="' + sheet.height + '" fill="' + bg + '" />');
  }
  for (const f of frames) {
    // Strip the XML declaration from the inner SVG; keep its <svg ...> root so
    // its own viewBox (world coords -> cell) is preserved, then position it.
    const inner = f.svg.replace(/^<\?xml[^>]*>\s*/i, '');
    // Inject x/y so the nested SVG lands at the atlas cell. The inner root
    // already carries width/height/viewBox equal to the cell; adding x/y places it.
    const positioned = inner.replace(/^<svg\s/i, '<svg x="' + f.x + '" y="' + f.y + '" ');
    parts.push(positioned);
  }
  parts.push('</svg>');
  return parts.join('\n');
}

module.exports = { captureFrames, composeSheetSvg };
