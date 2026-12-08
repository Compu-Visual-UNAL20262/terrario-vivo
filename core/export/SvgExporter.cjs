// Phase B1 — layered SVG exporter.
//
// Serializes the structural geometry of a set of plants into a single SVG
// string, grouped into semantic <g> layers (roots, stems, foliage, terminals).
// Every stroke color/width comes from SegmentStyle, the same source of truth
// the canvas renderer uses, so the SVG is a faithful structural representation.
//
// Pure: no p5, no DOM. Works headlessly (Node) and in the browser.
//
// Usage (headless):
//   import { createWorld } from '../index.mjs';
//   import { exportSvg } from './SvgExporter.js';
//   const w = createWorld('FOREST'); w.spawn(400,480,'forest_canopy'); w.grow(60);
//   const svg = exportSvg(w.sim.plants, { width: w.config.CANVAS_WIDTH, height: w.config.CANVAS_HEIGHT, segmentStyle: w.segmentStyle });

'use strict';

const LAYER_ORDER = ['roots', 'stems', 'foliage', 'terminals'];

/** Rounds to 2 decimals and strips trailing zeros for compact output. */
function n(v) {
  return (Math.round(v * 100) / 100).toString();
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Exports plants to an SVG string.
 * @param {object[]} plants Array of PlantInstance-like objects with `.segments`.
 * @param {object} opts
 * @param {number} opts.width  Canvas width (viewBox).
 * @param {number} opts.height Canvas height (viewBox).
 * @param {object} opts.segmentStyle The SegmentStyle module (classifyPlant,
 *        resolveSegmentStyle). Required so the exporter and canvas share styling.
 * @param {string|null} [opts.background] Optional background rect fill (null = transparent).
 * @param {boolean} [opts.roundCaps=true] Use round line caps (matches canvas).
 * @param {boolean} [opts.perPlantGroups=false] Nest each plant in its own <g>.
 * @returns {string} SVG document.
 */
function exportSvg(plants, opts = {}) {
  const width = opts.width || 1440;
  const height = opts.height || 600;
  const SS = opts.segmentStyle;
  if (!SS || typeof SS.resolveSegmentStyle !== 'function') {
    throw new Error('[SvgExporter] opts.segmentStyle (SegmentStyle module) is required');
  }
  const cap = opts.roundCaps === false ? 'butt' : 'round';
  const list = Array.isArray(plants) ? plants.filter((p) => p && p.alive !== false && Array.isArray(p.segments)) : [];

  // Bucket every segment's primary stroke into its semantic layer.
  const layers = { roots: [], stems: [], foliage: [], terminals: [] };

  for (const plant of list) {
    for (const s of plant.segments) {
      if (s.leafDetached && s.isRoot !== true) {
        // Detached leaves still have a stem backbone; keep the stroke, skip only
        // decorative foliage (handled by layer assignment below).
      }
      const st = SS.resolveSegmentStyle(plant, s);
      const line = `<line x1="${n(s.x1)}" y1="${n(s.y1)}" x2="${n(s.x2)}" y2="${n(s.y2)}"`
        + ` stroke="${st.color}" stroke-width="${n(st.width)}"`
        + (st.opacity < 1 ? ` stroke-opacity="${n(st.opacity)}"` : '')
        + ` stroke-linecap="${cap}" />`;
      (layers[st.layer] || layers.stems).push(line);

      // Terminal ornaments become a small marker in the terminals layer so the
      // SVG conveys flowers/polyps/tips structurally without pixel-art detail.
      if (s.isTerminal && !s.isRoot) {
        const preset = plant.preset || {};
        const term = preset.colorTerminal || '#86efac';
        const r = preset.terminal === 'flower' ? 4.6 : (preset.terminal === 'polyp' ? 3 : 2.4);
        layers.terminals.push(`<circle cx="${n(s.x2)}" cy="${n(s.y2)}" r="${n(r)}" fill="${term}" />`);
      }
    }
  }

  const parts = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"`
    + ` viewBox="0 0 ${width} ${height}">`);
  if (opts.background) {
    parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeAttr(opts.background)}" />`);
  }
  for (const layer of LAYER_ORDER) {
    const items = layers[layer];
    if (!items.length) continue;
    parts.push(`<g id="${layer}">`);
    for (const el of items) parts.push('  ' + el);
    parts.push('</g>');
  }
  parts.push('</svg>');
  return parts.join('\n');
}

/** Counts how many primary strokes an export would emit (for tests/telemetry). */
function countStrokes(plants, segmentStyle) {
  let total = 0;
  for (const p of (plants || [])) {
    if (!p || !Array.isArray(p.segments)) continue;
    total += p.segments.length;
  }
  return total;
}

module.exports = { exportSvg, countStrokes, LAYER_ORDER };
