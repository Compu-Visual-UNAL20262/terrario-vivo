// @owner Nicolas
// TurtleRenderer — rasteriza la geometría de las plantas en un buffer cacheado.
// Script clásico: expone `window.TurtleRenderer`.
//
// RENDER INCREMENTAL v3.1.
// Mantiene un p5.Graphics (`plantLayer`) de 960x600. `buildGeometry` dibuja
// SOLO los nuevos segmentos aceptados (dibujo incremental, acumulativo), sin
// recalcular tropismos ni consultar la grilla. `drawAll` vuelca el buffer.
//
// Diferenciación visual (estética Neo-Brutalista / Pixel-Art):
//   - Tallos/ramas: grosor decreciente por profundidad, borde negro definido.
//   - Raíces (isRoot): trazos finos en tonos claros legibles sobre tierra oscura.
//   - Terminales: hojas (árboles), pólipos (corales), flores (cactus maduro).
//
// Contrato:
//   buildGeometry(plant, newSegments)   clearLayer()   drawAll()

(function (global) {
  'use strict';

  const EDGE = '#1a1a1a'; // borde neo-brutalista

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
     * @param {object[]} newSegments proposals aceptadas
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

    /** Rama/tallo aéreo: borde negro + relleno interpolado tallo->hoja. */
    _drawBranch(g, s, stem, leaf, maxBranch) {
      const t = Math.min(1, (s.depth + 1) / Math.max(1, maxBranch));
      const col = this._lerpHex(stem, leaf, t);
      const w = Math.max(1, s.width || 2);
      // Borde negro definido (trazo más grueso debajo).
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

    /** Raíz: trazo fino claro (legible sobre tierra oscura). */
    _drawRoot(g, s, root) {
      const w = Math.max(1, (s.width || 2) * 0.8);
      g.stroke(root);
      g.strokeWeight(w);
      g.strokeCap(ROUND);
      g.line(s.x1, s.y1, s.x2, s.y2);
      // Realce claro #fef3c7 encima para contraste sobre la tierra.
      g.stroke('#fef3c7');
      g.strokeWeight(Math.max(0.6, w * 0.4));
      g.line(s.x1, s.y1, s.x2, s.y2);
    }

    /** Estructura terminal según especie: hoja / pólipo / flor. */
    _drawTerminal(g, s, kind, col) {
      const x = s.x2;
      const y = s.y2;
      g.push();
      g.stroke(EDGE);
      g.strokeWeight(1.5);
      g.fill(col);
      if (kind === 'flower') {
        // Flor: 5 pétalos radiales con centro.
        const r = 4;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          g.circle(x + Math.cos(a) * r, y + Math.sin(a) * r, 5);
        }
        g.fill('#facc15');
        g.noStroke();
        g.circle(x, y, 4);
      } else if (kind === 'polyp') {
        // Pólipo de coral: racimo de puntos pequeños.
        g.circle(x, y, 6);
        g.noStroke();
        g.fill('#ffffff');
        g.circle(x - 1, y - 1, 2);
      } else {
        // Hoja: pequeña elipse orientada al segmento.
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        g.translate(x, y);
        g.rotate(ang);
        g.ellipse(2, 0, 9, 5);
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

    /**
     * Vuelca el buffer cacheado sobre el canvas principal y, encima, dibuja
     * indicadores DINÁMICOS (no quemados en plantLayer) de los ápices aéreos/
     * marinos en estado "DORMANT". Al girar el sol con VECTOR y despertar la
     * rama, el indicador desaparece en el siguiente frame.
     * @param {object[]} [plants] lista de PlantInstance vivas.
     */
    drawAll(plants) {
      if (!this._ready || !this.plantLayer) return;
      image(this.plantLayer, 0, 0);
      if (!plants || !plants.length) return;

      // Indicadores de dormancia: brote circular ámbar con borde negro.
      // Se dibujan sobre el canvas, nunca sobre el buffer cacheado.
      push();
      for (const plant of plants) {
        if (!plant || !plant.alive || !plant.apices) continue;
        for (const apex of plant.apices) {
          // Solo brotes aéreos/marinos (no raíces) y solo si están dormidos.
          if (apex.kind === 'root') continue;
          if (apex.state !== 'DORMANT') continue;
          stroke('#1a1a1a');
          strokeWeight(1.5);
          fill('#facc15'); // ámbar
          circle(apex.x, apex.y, 4.5);
        }
      }
      pop();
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
