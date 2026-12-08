// @owner Nicolas
// SvgExport — pure, render-agnostic serialization of plant geometry to a
// layered SVG string. Classic script: exposes `window.SvgExport`.
//
// Single source of truth for SVG output, shared by:
//   - the browser HUD "Export SVG" button (UIManager),
//   - the headless core exporter (core/export/SvgExporter.cjs, which requires
//     this file so Node and the browser never diverge).
//
// Styling comes from a SegmentStyle module passed in `opts.segmentStyle`, the
// same authority the canvas renderer uses. Pure: no p5, no DOM, no mutation.

(function (global) {
  'use strict';

  const LAYER_ORDER = ['roots', 'stems', 'foliage', 'terminals'];

  /** Compact number: 2 decimals, trailing zeros stripped. */
  function nf(v) {
    return (Math.round(v * 100) / 100).toString();
  }

  function escapeAttr(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * Serializes plants to a layered SVG string.
   * @param {object[]} plants Array of PlantInstance-like objects with `.segments`.
   * @param {object} opts
   * @param {number} opts.width  viewBox width.
   * @param {number} opts.height viewBox height.
   * @param {object} opts.segmentStyle SegmentStyle module (resolveSegmentStyle).
   * @param {string|null} [opts.background] Background rect fill (null = transparent).
   * @param {boolean} [opts.roundCaps=true] Round line caps (matches canvas).
   * @returns {string} SVG document.
   */
  function buildSvg(plants, opts) {
    opts = opts || {};
    const width = opts.width || 1440;
    const height = opts.height || 600;
    const SS = opts.segmentStyle;
    if (!SS || typeof SS.resolveSegmentStyle !== 'function') {
      throw new Error('[SvgExport] opts.segmentStyle (SegmentStyle module) is required');
    }
    const cap = opts.roundCaps === false ? 'butt' : 'round';
    const list = Array.isArray(plants)
      ? plants.filter((p) => p && p.alive !== false && Array.isArray(p.segments))
      : [];

    const layers = { roots: [], stems: [], foliage: [], terminals: [] };

    for (const plant of list) {
      for (const s of plant.segments) {
        const st = SS.resolveSegmentStyle(plant, s);
        const line = '<line x1="' + nf(s.x1) + '" y1="' + nf(s.y1) +
          '" x2="' + nf(s.x2) + '" y2="' + nf(s.y2) + '"' +
          ' stroke="' + st.color + '" stroke-width="' + nf(st.width) + '"' +
          (st.opacity < 1 ? ' stroke-opacity="' + nf(st.opacity) + '"' : '') +
          ' stroke-linecap="' + cap + '" />';
        (layers[st.layer] || layers.stems).push(line);

        if (s.isTerminal && !s.isRoot) {
          const preset = plant.preset || {};
          const term = preset.colorTerminal || '#86efac';
          const r = preset.terminal === 'flower' ? 4.6 : (preset.terminal === 'polyp' ? 3 : 2.4);
          layers.terminals.push('<circle cx="' + nf(s.x2) + '" cy="' + nf(s.y2) +
            '" r="' + nf(r) + '" fill="' + term + '" />');
        }
      }
    }

    const parts = [];
    parts.push('<?xml version="1.0" encoding="UTF-8"?>');
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
      '" viewBox="0 0 ' + width + ' ' + height + '">');
    if (opts.background) {
      parts.push('<rect x="0" y="0" width="' + width + '" height="' + height +
        '" fill="' + escapeAttr(opts.background) + '" />');
    }
    for (const layer of LAYER_ORDER) {
      const items = layers[layer];
      if (!items.length) continue;
      parts.push('<g id="' + layer + '">');
      for (const el of items) parts.push('  ' + el);
      parts.push('</g>');
    }
    parts.push('</svg>');
    return parts.join('\n');
  }

  const SvgExport = { buildSvg, LAYER_ORDER };

  global.SvgExport = SvgExport;
  if (typeof module !== 'undefined' && module.exports) module.exports = SvgExport;
})(typeof window !== 'undefined' ? window : globalThis);
