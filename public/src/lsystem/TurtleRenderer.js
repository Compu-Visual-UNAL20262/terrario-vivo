// @owner Nicolas
// TurtleRenderer — rasteriza la geometría de las plantas en un buffer cacheado.
// Script clásico: expone `window.TurtleRenderer`.
//
// STUB FUNCIONAL v3.1 — ejecutable el Día 1.
// Mantiene un p5.Graphics (`plantLayer`) de 960x600. `buildGeometry` dibuja
// SOLO los nuevos segmentos aceptados (dibujo incremental, acumulativo), sin
// recalcular tropismos ni consultar la grilla. `drawAll` vuelca el buffer.
//
// Contrato:
//   buildGeometry(plant, newSegments)   clearLayer()   drawAll()

(function (global) {
  'use strict';

  class TurtleRenderer {
    constructor() {
      /** @type {any} p5.Graphics */
      this.plantLayer = null;
      this._ready = false;
    }

    /** Crea el buffer. Debe llamarse dentro/después de setup() de p5. */
    ensureLayer() {
      if (this._ready) return;
      // createGraphics es global en modo p5 "global".
      this.plantLayer = createGraphics(CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);
      this.plantLayer.clear();
      this._ready = true;
    }

    /**
     * Dibuja incrementalmente los segmentos aceptados de una planta.
     * @param {object} plant        PlantInstance
     * @param {object[]} newSegments proposals aceptadas {x1,y1,x2,y2,width,isRoot,depth}
     */
    buildGeometry(plant, newSegments) {
      if (!this._ready) this.ensureLayer();
      if (!newSegments || !newSegments.length) return;

      const g = this.plantLayer;
      const preset = plant?.preset || {};
      const stem = preset.colorStem || '#5a3b20';
      const leaf = preset.colorLeaf || '#2f9e3f';
      const root = preset.colorRoot || '#6b4a2b';

      g.push();
      for (const s of newSegments) {
        const maxDepth = s.isRoot
          ? (preset.rootDepth || 1)
          : (preset.branchDepth || 1);
        // Las puntas de brote se tiñen hacia el color de hoja.
        let col;
        if (s.isRoot) {
          col = root;
        } else {
          const t = Math.min(1, (s.depth + 1) / Math.max(1, maxDepth));
          col = this._lerpHex(stem, leaf, t);
        }
        g.stroke(col);
        g.strokeWeight(s.width || 2);
        g.strokeCap(ROUND);
        g.line(s.x1, s.y1, s.x2, s.y2);
      }
      g.pop();
    }

    /** Limpia el buffer completo (reset de escena). */
    clearLayer() {
      if (!this._ready) {
        this.ensureLayer();
        return;
      }
      this.plantLayer.clear();
    }

    /** Vuelca el buffer sobre el canvas principal. */
    drawAll() {
      if (!this._ready || !this.plantLayer) return;
      image(this.plantLayer, 0, 0);
    }

    // --- Utilidad: interpolación de colores hex (#rgb o #rrggbb) ---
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
