// @owner Deivid
// BrushTool — traduce la interacción del puntero en acciones sobre el mundo.
// Script clásico: expone `window.BrushTool`.
//
// Los 4 pinceles operativos:
//   SEED       -> simEngine.spawnPlant(x, y, appState.activeSpeciesId)
//   OBSTACLE   -> rocas circulares anclables; recalcula sombras
//   FERTILIZER -> sube nutrients en radio suave sobre sustrato válido
//   VECTOR     -> arrastre: gira el sol (FOREST/ARID_CAVE) o la corriente
//                 marina (CORAL_REEF); dibuja flecha e indicador de esquina
//
// Contrato: onPointerDown(x,y)  onPointerMove(x,y)  onPointerUp(x,y)
//           apply(x,y)  drawCursor(x,y)
//
// Construcción por DI: new BrushTool({ envGrid, appState, simEngine, particleSystem }).

(function (global) {
  'use strict';

  class BrushTool {
    constructor({ envGrid, appState, simEngine, particleSystem = null }) {
      this.envGrid = envGrid;
      this.appState = appState;
      this.simEngine = simEngine;
      this.particleSystem = particleSystem;
      // Alias corto para el feedback de pincel (si el sistema está presente).
      this.particles = particleSystem;
      this.isDown = false;
      this.dragStart = null; // para VECTOR
      this.radius = 2;       // radio en celdas para pinceles continuos
    }

    onPointerDown(x, y) {
      this.isDown = true;
      this.dragStart = { x, y };
      if (this.appState.activeTool === CONFIG.TOOLS.SEED) {
        // La semilla se coloca una sola vez al pulsar.
        this.apply(x, y);
      } else if (this.appState.activeTool !== CONFIG.TOOLS.VECTOR) {
        this.apply(x, y);
      }
    }

    onPointerMove(x, y) {
      if (!this.isDown) return;
      // SEED y VECTOR no pintan de forma continua durante el arrastre.
      if (
        this.appState.activeTool === CONFIG.TOOLS.OBSTACLE ||
        this.appState.activeTool === CONFIG.TOOLS.FERTILIZER
      ) {
        this.apply(x, y);
      }
    }

    onPointerUp(x, y) {
      if (!this.isDown) return;
      if (this.appState.activeTool === CONFIG.TOOLS.VECTOR && this.dragStart) {
        this._applyVector(this.dragStart.x, this.dragStart.y, x, y);
      }
      this.isDown = false;
      this.dragStart = null;
    }

    /** Aplica el pincel activo en una posición (px). */
    apply(x, y) {
      const tool = this.appState.activeTool;
      const cell = this.envGrid.cell;
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);

      switch (tool) {
        case CONFIG.TOOLS.SEED:
          this.simEngine.spawnPlant(x, y, this.appState.activeSpeciesId);
          break;

        case CONFIG.TOOLS.OBSTACLE:
          // Roca circular: isObstacle, opacity 1.0, substrate ROCK, anclable
          // en arrecife/cueva (resuelto por envGrid.paintObstacle).
          this._forEachInRadius(cx, cy, (ix, iy) => this.envGrid.paintObstacle(ix, iy, true));
          this.envGrid.recomputeLight();
          if (this.particles) this.particles.emitBrushEffect(x, y, tool);
          break;

        case CONFIG.TOOLS.FERTILIZER:
          // Nutrientes en radio suave (más en el centro) sobre sustrato válido.
          this._forEachSoftRadius(cx, cy, (ix, iy, falloff) => {
            if (this._isFertilizable(ix, iy)) {
              this.envGrid.addNutrients(ix, iy, 0.3 * falloff);
            }
          });
          if (this.particles) this.particles.emitBrushEffect(x, y, tool);
          break;

        case CONFIG.TOOLS.VECTOR:
          // El vector se resuelve al soltar (drag). Aquí no-op.
          break;

        default:
          break;
      }
    }

    _applyVector(x1, y1, x2, y2) {
      const cell = this.envGrid.cell;
      const cx = Math.floor(x1 / cell);
      const cy = Math.floor(y1 / cell);
      let vx = (x2 - x1) / 100;
      let vy = (y2 - y1) / 100;
      // Clamp para no desbocar el campo.
      vx = Math.max(-1, Math.min(1, vx));
      vy = Math.max(-1, Math.min(1, vy));
      if (Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01) return; // arrastre nulo

      const B = CONFIG.BIOMES;
      if (this.envGrid.biomeId === B.CORAL_REEF) {
        // Corriente marina: aplica (flowX, flowY) en todo el medio acuático.
        const S = CONFIG.SUBSTRATES;
        for (let y = 0; y < this.envGrid.rows; y++) {
          for (let x = 0; x < this.envGrid.cols; x++) {
            const c = this.envGrid.cells[y * this.envGrid.cols + x];
            if (c && c.substrateType === S.WATER) {
              this.envGrid.setFlowVector(x, y, vx, vy);
            }
          }
        }
      } else {
        // FOREST / ARID_CAVE: gira el vector del sol (luz).
        // setLightDirection fuerza componente descendente y recalcula sombras.
        this.envGrid.setLightDirection(vx, vy || 1);
      }
    }

    /** True si la celda admite fertilizante (SOIL, SAND o WATER, sin roca). */
    _isFertilizable(cx, cy) {
      if (!this.envGrid.inBounds(cx, cy)) return false;
      const c = this.envGrid.cells[cy * this.envGrid.cols + cx];
      if (!c || c.isObstacle) return false;
      const S = CONFIG.SUBSTRATES;
      return c.substrateType === S.SOIL || c.substrateType === S.SAND || c.substrateType === S.WATER;
    }

    _forEachInRadius(cx, cy, fn) {
      const r = this.radius;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy <= r * r + 1) fn(cx + dx, cy + dy);
        }
      }
    }

    /** Recorre un radio con falloff suave (1.0 centro -> 0 borde). */
    _forEachSoftRadius(cx, cy, fn) {
      const r = this.radius;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const d = Math.hypot(dx, dy);
          if (d > r + 0.5) continue;
          const falloff = Math.max(0, 1 - d / (r + 1));
          fn(cx + dx, cy + dy, falloff);
        }
      }
    }

    /** Dibuja el cursor del pincel en la posición del ratón (px). Estilo neo-brutalista. */
    drawCursor(x, y) {
      const tool = this.appState.activeTool;
      const cell = this.envGrid.cell;
      push();
      switch (tool) {
        case CONFIG.TOOLS.SEED:
          this._drawSeedGuide(x, y);
          break;

        case CONFIG.TOOLS.OBSTACLE: {
          const d = cell * (this.radius * 2 + 1);
          stroke(26, 26, 26);
          strokeWeight(2);
          fill(120, 116, 110, 120); // roca translúcida
          circle(x, y, d);
          break;
        }

        case CONFIG.TOOLS.FERTILIZER: {
          const d = cell * (this.radius * 2 + 1);
          stroke(26, 26, 26);
          strokeWeight(2);
          fill(74, 222, 128, 90); // verde translúcido
          circle(x, y, d);
          break;
        }

        case CONFIG.TOOLS.VECTOR:
          this._drawVectorGuide(x, y);
          this._drawVectorIndicator();
          break;

        default:
          break;
      }
      pop();
    }

    /** Indicador de aterrizaje: línea punteada hasta la superficie + marcador. */
    _drawSeedGuide(x, y) {
      // Resolver dónde caería la semilla (misma lógica que spawnPlant).
      let surface = null;
      if (this.envGrid.isPlantablePixel(x, y)) {
        surface = this.envGrid.findPlantableSurface(x, 0);
      } else {
        surface = this.envGrid.findPlantableSurface(x, y);
      }

      // Cursor en la posición del ratón.
      noFill();
      stroke(26, 26, 26);
      strokeWeight(2);
      circle(x, y, 12);

      if (!surface) {
        // Columna sin sustrato válido: marca de "no permitido".
        stroke(251, 113, 133);
        strokeWeight(3);
        line(x - 7, y - 7, x + 7, y + 7);
        line(x - 7, y + 7, x + 7, y - 7);
        return;
      }

      // Línea guía vertical (segmentada) hasta la superficie.
      stroke(26, 26, 26);
      strokeWeight(2);
      for (let yy = y; yy < surface.y; yy += 10) {
        line(surface.x, yy, surface.x, Math.min(yy + 5, surface.y));
      }

      // Marcador de aterrizaje: semilla verde con borde negro sobre la superficie.
      stroke(26, 26, 26);
      strokeWeight(2);
      fill(74, 222, 128); // #4ade80
      circle(surface.x, surface.y, 12);
      // base plana sobre el suelo
      line(surface.x - 10, surface.y, surface.x + 10, surface.y);
    }

    /** Flecha amarilla con borde negro al arrastrar (VECTOR). */
    _drawVectorGuide(x, y) {
      if (this.isDown && this.dragStart) {
        const sx = this.dragStart.x;
        const sy = this.dragStart.y;
        stroke(26, 26, 26);
        strokeWeight(4);
        line(sx, sy, x, y);
        stroke(250, 204, 21); // #facc15 encima para efecto borde
        strokeWeight(2);
        line(sx, sy, x, y);
        // Punta de flecha
        const ang = Math.atan2(y - sy, x - sx);
        const ah = 12;
        const p1x = x - ah * Math.cos(ang - 0.4);
        const p1y = y - ah * Math.sin(ang - 0.4);
        const p2x = x - ah * Math.cos(ang + 0.4);
        const p2y = y - ah * Math.sin(ang + 0.4);
        stroke(26, 26, 26);
        strokeWeight(2);
        fill(250, 204, 21);
        triangle(x, y, p1x, p1y, p2x, p2y);
      } else {
        stroke(26, 26, 26);
        strokeWeight(2);
        fill(250, 204, 21, 160);
        circle(x, y, 10);
      }
    }

    /** Indicador sutil del vector activo (sol o corriente) en la esquina. */
    _drawVectorIndicator() {
      const B = CONFIG.BIOMES;
      const isReef = this.envGrid.biomeId === B.CORAL_REEF;
      // Vector a mostrar: corriente del agua o dirección del sol.
      let vx, vy, labelTxt;
      if (isReef) {
        const S = CONFIG.SUBSTRATES;
        // Promedia el flujo de las celdas de agua.
        let sx = 0, sy = 0, n = 0;
        for (const c of this.envGrid.cells) {
          if (c.substrateType === S.WATER) { sx += c.flowX; sy += c.flowY; n++; }
        }
        vx = n ? sx / n : 0.4;
        vy = n ? sy / n : 0;
        labelTxt = 'Corriente';
      } else {
        vx = this.envGrid.lightDirX;
        vy = this.envGrid.lightDirY;
        labelTxt = 'Sol';
      }
      const len = Math.hypot(vx, vy) || 1;
      const ux = vx / len;
      const uy = vy / len;

      const cx = CONFIG.CANVAS_WIDTH - 60;
      const cy = 46;
      push();
      // Panel con borde negro neo-brutalista.
      stroke(26, 26, 26);
      strokeWeight(2);
      fill(255, 255, 255, 220);
      rectMode(CENTER);
      rect(cx, cy, 92, 56, 4);
      noStroke();
      fill(26, 26, 26);
      textSize(10);
      textAlign(CENTER, TOP);
      text(labelTxt, cx, cy - 24);
      // Flecha del vector.
      const ex = cx + ux * 20;
      const ey = cy + 6 + uy * 20;
      const bx = cx - ux * 20;
      const by = cy + 6 - uy * 20;
      stroke(26, 26, 26);
      strokeWeight(4);
      line(bx, by, ex, ey);
      stroke(250, 204, 21);
      strokeWeight(2);
      line(bx, by, ex, ey);
      const ang = Math.atan2(ey - by, ex - bx);
      const ah = 9;
      stroke(26, 26, 26);
      strokeWeight(1.5);
      fill(250, 204, 21);
      triangle(
        ex, ey,
        ex - ah * Math.cos(ang - 0.4), ey - ah * Math.sin(ang - 0.4),
        ex - ah * Math.cos(ang + 0.4), ey - ah * Math.sin(ang + 0.4)
      );
      pop();
    }
  }

  global.BrushTool = BrushTool;
})(window);
