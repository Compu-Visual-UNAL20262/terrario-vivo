// @owner Nicolas
// TurtleRenderer — rasterizes plant geometry onto a cached offscreen buffer.
// Classic script: exposes `window.TurtleRenderer`.
//
// INCREMENTAL RENDERER v3.1.
// Maintains a 960x600 p5.Graphics (`plantLayer`). `buildGeometry` draws ONLY
// newly accepted segments incrementally without recomputing tropisms or reading
// the environmental grid. `drawAll` blits the cached buffer to the main canvas.
//
// Visual differentiation (Neo-Brutalist / Pixel-Art aesthetic):
//   - Stems/branches: tapered stroke width by depth with crisp black outline.
//   - Roots (isRoot): fine bright strokes legible against dark soil.
//   - Terminals: leaves (trees/ferns), polyps (corals/lichens), flowers (cactus).
//
// Contract:
//   buildGeometry(plant, newSegments)   clearLayer()   drawAll(plants)

(function (global) {
  'use strict';

  const EDGE = '#1a1a1a'; // Neo-Brutalist outline ink

  class TurtleRenderer {
    constructor() {
      /** @type {any} p5.Graphics offscreen buffer */
      this.plantLayer = null;
      this._ready = false;
    }

    /** Allocates the offscreen buffer. Must be called inside/after p5 setup(). */
    ensureLayer() {
      if (this._ready) return;
      // createGraphics is a p5 global in global mode.
      this.plantLayer = createGraphics(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
      this.plantLayer.clear();
      this._ready = true;
    }

    /**
     * Incrementally draws newly accepted segments for a plant.
     * @param {object} plant        PlantInstance
     * @param {object[]} newSegments Accepted proposals
     *        {x1,y1,x2,y2,width,isRoot,depth,isTerminal,kind}
     */
    buildGeometry(plant, newSegments) {
      if (!this._ready) this.ensureLayer();
      if (!newSegments || !newSegments.length) return;

      const g = this.plantLayer;
      const preset = plant?.preset || {};
      const stem = preset.colorStem || '#166534';
      const leaf = preset.colorLeaf || '#22c55e';
      const root = preset.colorRoot || '#f59e0b';
      const term = preset.colorTerminal || leaf;
      const terminalKind = preset.terminal || 'leaf';
      const maxBranch = plant?.maxBranchDepth || preset.maxDepth || preset.branchDepth || 4;

      g.push();
      for (const s of newSegments) {
        if (s.isRoot) {
          this._drawRoot(g, s, root);
        } else {
          this._drawBranch(g, s, stem, leaf, maxBranch);
          if (s.isTerminal) this._drawTerminal(g, s, terminalKind, term);
        }
      }
      g.pop();
    }

    /** Aerial/marine branch: crisp black outline + stem-to-leaf interpolated fill. */
    _drawBranch(g, s, stem, leaf, maxBranch) {
      const t = Math.min(1, (s.depth + 1) / Math.max(1, maxBranch));
      const col = this._lerpHex(stem, leaf, t);
      const w = Math.max(1, s.width || 2);
      // Crisp black outline (thicker underlying stroke).
      if (w >= 2.5) {
        g.stroke(EDGE);
        g.strokeWeight(w + 2);
        g.strokeCap(PROJECT);
        g.line(s.x1, s.y1, s.x2, s.y2);
      }
      g.stroke(col);
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);
    }

    /** Root segment: fine warm stroke with pale highlight for contrast over dark soil. */
    _drawRoot(g, s, root) {
      const w = Math.max(1, (s.width || 2) * 0.8);
      g.stroke(root);
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);
      // Pale #fef3c7 highlight on top for legibility against brown soil.
      g.stroke('#fef3c7');
      g.strokeWeight(Math.max(0.6, w * 0.4));
      g.line(s.x1, s.y1, s.x2, s.y2);
    }

    /** Species-specific terminal ornament: leaf / polyp / flower. */
    _drawTerminal(g, s, kind, col) {
      const x = s.x2;
      const y = s.y2;
      g.push();
      g.stroke(EDGE);
      g.strokeWeight(1.5);
      g.fill(col);
      if (kind === 'flower') {
        // Flower: 5 radial petals with yellow center.
        const r = 4;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          g.circle(x + Math.cos(a) * r, y + Math.sin(a) * r, 5);
        }
        g.fill('#facc15');
        g.noStroke();
        g.circle(x, y, 4);
      } else if (kind === 'polyp') {
        // Coral/lichen polyp: outlined dot with bright specular pinpoint.
        g.circle(x, y, 6);
        g.noStroke();
        g.fill('#ffffff');
        g.circle(x - 1, y - 1, 2);
      } else {
        // Leaf: small ellipse aligned with the parent segment heading.
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        g.translate(x, y);
        g.rotate(ang);
        g.ellipse(2, 0, 9, 5);
      }
      g.pop();
    }

    /** Clears the entire cached plant buffer (called on scene reset). */
    clearLayer() {
      if (!this._ready) {
        this.ensureLayer();
        return;
      }
      this.plantLayer.clear();
    }

    /**
     * Blits the cached plant buffer onto the main canvas and overlays DYNAMIC
     * indicators (never burned into plantLayer) for aerial/marine apices in
     * "DORMANT" state. When rotating the sun with VECTOR awakens a branch,
     * its indicator disappears automatically on the next frame.
     * @param {object[]} [plants] List of living PlantInstance objects.
     */
    drawAll(plants) {
      if (!this._ready || !this.plantLayer) return;
      image(this.plantLayer, 0, 0);
      if (!plants || !plants.length) return;

      // Dormancy indicators: amber circular bud with black outline.
      // Drawn directly on the main canvas, never onto the cached buffer.
      push();
      for (const plant of plants) {
        if (!plant || !plant.alive || !plant.apices) continue;
        for (const apex of plant.apices) {
          // Aerial/marine shoots only (exclude roots), and only when DORMANT.
          if (apex.kind === 'root') continue;
          if (apex.state !== 'DORMANT') continue;
          stroke('#1a1a1a');
          strokeWeight(1.5);
          fill('#facc15'); // amber
          circle(apex.x, apex.y, 4.5);
        }
      }
      pop();
    }

    // --- Utility: linear hex color interpolation (#rgb or #rrggbb) ---
    _lerpHex(a, b, t) {
      const ca = this._parseHex(a);
      const cb = this._parseHex(b);
      const r = Math.round(ca[0] + (cb[0] - ca[0]) * t);
      const g = Math.round(ca[1] + (cb[1] - ca[1]) * t);
      const bl = Math.round(ca[2] + (cb[2] - ca[2]) * t);
      return `rgb(${r},${g},${bl})`;
    }

    _parseHex(hex) {
      let h = String(hex).replace('#', '');
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
  }

  global.TurtleRenderer = TurtleRenderer;
})(window);
