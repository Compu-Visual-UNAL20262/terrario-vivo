// Phase B2b — PNG rasterization adapter (optional native dependency).
//
// Rasterizes the composed full-sheet SVG from SpriteSheetExporter into a single
// PNG whose pixels line up 1:1 with the atlas.json coordinates. It lazy-requires
// @resvg/resvg-js (an OPTIONAL dependency): environments without it keep working
// — every other feature and the whole core stay dependency-free.
//
// Why resvg over a second canvas API: it rasterizes the SAME B1 SVG that the
// atlas, the vector frames and the browser button all use, so the raster output
// can never diverge from the vector source of truth.

'use strict';

const { composeSheetSvg } = require('./SpriteSheetExporter.cjs');

/** True if the optional rasterizer dependency is installed and loadable. */
function isAvailable() {
  try {
    require.resolve('@resvg/resvg-js');
    return true;
  } catch {
    return false;
  }
}

/**
 * Rasterizes a captured sprite sheet to a PNG buffer.
 * @param {{frames:Array,sheet:object,atlas:object}} captured captureFrames() result.
 * @param {object} [opts]
 * @param {number} [opts.scale=1] Uniform scale factor (>0). atlas.meta.scale must
 *        be multiplied by this when the caller rewrites the atlas for the PNG.
 * @param {string|null} [opts.background=null] Full-sheet background (null = transparent).
 * @returns {{ png: Buffer, width: number, height: number, scale: number }}
 * @throws {Error} with code 'RASTERIZER_MISSING' when @resvg/resvg-js is absent.
 */
function rasterize(captured, opts = {}) {
  const scale = opts.scale && opts.scale > 0 ? opts.scale : 1;
  const background = opts.background || null;

  let Resvg;
  try {
    ({ Resvg } = require('@resvg/resvg-js'));
  } catch (e) {
    const err = new Error(
      'PNG rasterization needs the optional dependency "@resvg/resvg-js". ' +
      'Install it with: npm install @resvg/resvg-js'
    );
    err.code = 'RASTERIZER_MISSING';
    throw err;
  }

  const svg = composeSheetSvg(captured, { background });
  const targetWidth = Math.round(captured.sheet.width * scale);

  const resvg = new Resvg(svg, {
    // Scale the whole sheet by fitting to an explicit target width; height
    // follows the aspect ratio, so atlas * scale == PNG dimensions exactly.
    fitTo: scale === 1 ? { mode: 'original' } : { mode: 'width', value: targetWidth },
    background: background || undefined
  });
  const rendered = resvg.render();
  const png = rendered.asPng();

  return {
    png,
    width: rendered.width,
    height: rendered.height,
    scale
  };
}

module.exports = { rasterize, isAvailable };
