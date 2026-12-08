// @owner Nicolas
// SegmentStyle — pure, render-agnostic mapping from (plant, segment) to the
// structural drawing style: primary stroke color, stroke width, a semantic
// layer, and the botanical kind. Classic script: exposes `window.SegmentStyle`.
//
// This is the single source of truth shared by:
//   - TurtleRenderer (p5 pixel-art canvas) — for incremental color/width,
//   - the SVG exporter (Phase B1),
//   - the sprite-sheet frame renderer (Phase B2).
//
// It intentionally returns ONLY the primary stroke style (the backbone line of
// each segment), not the decorative pixel-art ornaments (bark ridges, foliage
// puff clusters, polyps, spines) which stay inside TurtleRenderer. Exporters get
// a faithful STRUCTURAL representation of the plant; the canvas keeps its full
// ornamented look.
//
// Pure functions only: no p5, no DOM, no mutation. Safe to run headlessly.

(function (global) {
  'use strict';

  // --- Hex color math (duplicated small + pure so the core has no renderer dep) ---
  function parseHex(hex) {
    let h = String(hex || '#22c55e').replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    if (Number.isNaN(n)) return [34, 197, 94];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function toHex(r, g, b) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
  }

  /** Linear blend between two hex colors, returning #rrggbb. */
  function lerpHex(a, b, t) {
    const ca = parseHex(a);
    const cb = parseHex(b);
    return toHex(
      ca[0] + (cb[0] - ca[0]) * t,
      ca[1] + (cb[1] - ca[1]) * t,
      ca[2] + (cb[2] - ca[2]) * t
    );
  }

  /**
   * Classifies a plant into a botanical morphology bucket. Mirrors the exact
   * conditions in TurtleRenderer.buildGeometry so style decisions never diverge.
   * @returns {'lichen'|'cactus'|'fern'|'coral_fan'|'coral_branch'|'woody'}
   */
  function classifyPlant(plant) {
    const preset = (plant && plant.preset) || {};
    const speciesId = (plant && plant.speciesId) || preset.id || '';
    const terminalKind = preset.terminal || 'leaf';
    const maxBranch = (plant && plant.maxBranchDepth) || preset.maxDepth || preset.branchDepth || 5;
    const flowAlign = preset.flowAlignment || 'none';
    const maxRoot = (plant && plant.maxRootDepth != null) ? plant.maxRootDepth : (preset.rootDepth || 0);

    const isLichen =
      speciesId === 'arid_lichen' ||
      Boolean(preset.isAnchorable && maxRoot === 0 && preset.biomeId === 'ARID_CAVE');
    if (isLichen) return 'lichen';

    const isCactus =
      speciesId === 'arid_cactus' ||
      (terminalKind === 'flower' && maxBranch >= 6 && preset.biomeId === 'ARID_CAVE');
    if (isCactus) return 'cactus';

    const isFern =
      speciesId === 'forest_pioneer' ||
      (terminalKind === 'leaf' && maxBranch <= 5 && !preset.isCustom);
    if (isFern) return 'fern';

    if (terminalKind === 'polyp' && flowAlign === 'perpendicular') return 'coral_fan';
    if (terminalKind === 'polyp') return 'coral_branch';
    return 'woody';
  }

  /**
   * Resolves the primary stroke style for ONE segment.
   * @param {object} plant   PlantInstance (or a {preset, speciesId, maxBranchDepth} shape).
   * @param {object} s       Segment { x1,y1,x2,y2,width,depth,isRoot,isTerminal,kind,leafSenescenceStage,leafDetached }.
   * @returns {{ color:string, width:number, opacity:number, layer:string, kind:string }}
   *   layer ∈ 'roots' | 'stems' | 'foliage' | 'terminals'
   *   kind  = the classifyPlant() bucket (for exporters that want per-species grouping)
   */
  function resolveSegmentStyle(plant, s) {
    const preset = (plant && plant.preset) || {};
    const stem = preset.colorStem || '#6b4226';
    const leaf = preset.colorLeaf || '#22c55e';
    const root = preset.colorRoot || '#92400e';
    const term = preset.colorTerminal || '#86efac';
    const maxBranch = (plant && plant.maxBranchDepth) || preset.maxDepth || preset.branchDepth || 5;
    const kind = classifyPlant(plant);

    if (s.isRoot) {
      const w = Math.max(0.75, Math.min(2.0, (s.width || 1.5) * 0.85));
      return { color: root, width: w, opacity: 0.72, layer: 'roots', kind };
    }

    const senescence = Math.max(0, Math.min(1, (s.leafSenescenceStage || 0) / 3));
    const foliage = senescence > 0 ? lerpHex(leaf, '#b45309', senescence) : leaf;

    switch (kind) {
      case 'cactus': {
        const w = Math.max(9.5, s.width || 12);
        return { color: stem, width: w, opacity: 1, layer: 'stems', kind };
      }
      case 'lichen': {
        const w = Math.max(2.2, s.width || 3.2);
        return { color: stem, width: w, opacity: 1, layer: 'stems', kind };
      }
      case 'fern': {
        const w = Math.max(1.2, (s.width || 2.2) * 0.82);
        const tDepth = Math.min(1, s.depth / Math.max(1, maxBranch));
        const col = lerpHex(stem, foliage, tDepth * 0.5);
        const leafy = !s.leafDetached;
        return { color: col, width: w, opacity: 1, layer: leafy ? 'foliage' : 'stems', kind };
      }
      case 'coral_fan': {
        const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
        const w = Math.max(1.3, s.width || 2.2);
        return { color: lerpHex(stem, leaf, t), width: w, opacity: 1, layer: 'stems', kind };
      }
      case 'coral_branch': {
        const t = Math.min(1, s.depth / Math.max(1, maxBranch - 1));
        const w = Math.max(2.2, s.width || 3.2);
        return { color: lerpHex(stem, leaf, t), width: w, opacity: 1, layer: 'stems', kind };
      }
      default: {
        // Woody canopy / custom.
        const w = Math.max(1.4, s.width || 2);
        const twigBlend = s.depth <= 3 ? 0 : Math.min(0.65, (s.depth - 3) / Math.max(1, maxBranch - 3));
        const barkCol = lerpHex(stem, leaf, twigBlend * 0.55);
        const leafy = !s.leafDetached && (s.depth >= 3 || s.isTerminal);
        return { color: barkCol, width: w, opacity: 1, layer: leafy ? 'foliage' : 'stems', kind };
      }
    }
  }

  const SegmentStyle = { classifyPlant, resolveSegmentStyle, lerpHex, parseHex };

  global.SegmentStyle = SegmentStyle;
  if (typeof module !== 'undefined' && module.exports) module.exports = SegmentStyle;
})(typeof window !== 'undefined' ? window : globalThis);
