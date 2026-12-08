// Phase B1 — layered SVG exporter (Node adapter).
//
// Thin CommonJS wrapper over the SINGLE pure serialization source of truth,
// public/src/lsystem/SvgExport.js, so Node and the browser never diverge.
// That file is a classic dual-export script (window.SvgExport + module.exports);
// because the repo is "type: module", we load it through a tiny vm context
// instead of require() (which would treat the .js as ESM).
//
// Styling comes from SegmentStyle, passed in via opts.segmentStyle.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SVG_EXPORT_PATH = path.resolve(__dirname, '..', '..', 'public', 'src', 'lsystem', 'SvgExport.js');

let _cached = null;
/** Loads SvgExport.js once as a plain object with { buildSvg, LAYER_ORDER }. */
function loadSvgExport() {
  if (_cached) return _cached;
  const code = fs.readFileSync(SVG_EXPORT_PATH, 'utf8');
  const sandbox = { module: { exports: {} }, console, Math };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'SvgExport.js' });
  _cached = sandbox.module.exports && sandbox.module.exports.buildSvg
    ? sandbox.module.exports
    : sandbox.SvgExport;
  return _cached;
}

/** @see public/src/lsystem/SvgExport.js buildSvg */
function exportSvg(plants, opts = {}) {
  return loadSvgExport().buildSvg(plants, opts);
}

/** Counts how many primary strokes an export would emit. */
function countStrokes(plants) {
  let total = 0;
  for (const p of (plants || [])) {
    if (!p || !Array.isArray(p.segments)) continue;
    total += p.segments.length;
  }
  return total;
}

const LAYER_ORDER = ['roots', 'stems', 'foliage', 'terminals'];

module.exports = { exportSvg, countStrokes, LAYER_ORDER };
