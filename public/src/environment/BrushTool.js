// @owner Deivid
// BrushTool — traduce la interacción del puntero en acciones sobre el mundo.
// Script clásico: expone `window.BrushTool`.
//
// STUB FUNCIONAL v3.1 — los 4 pinceles operativos:
//   SEED       -> simEngine.spawnPlant(x, y, appState.activeSpeciesId)
//   OBSTACLE   -> envGrid.paintObstacle(cx, cy, true)   (pintado continuo)
//   FERTILIZER -> envGrid.addNutrients(cx, cy, amount)  (pintado continuo)
//   VECTOR     -> arrastre: define un campo de flujo (setFlowVector) / luz
//
// Contrato: onPointerDown(x,y)  onPointerMove(x,y)  onPointerUp(x,y)
//           apply(x,y)  drawCursor(x,y)
//
// Construcción por DI: new BrushTool({ envGrid, appState, simEngine }).

(function (global) {
  'use strict';

  class BrushTool {
    constructor({ envGrid, appState, simEngine }) {
      this.envGrid = envGrid;
      this.appState = appState;
      this.simEngine = simEngine;
      this.isDown = false;
      this.dragStart = null; // para VECTOR
      this.radius = 1;       // radio en celdas para pinceles continuos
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
          this._forEachInRadius(cx, cy, (ix, iy) => this.envGrid.paintObstacle(ix, iy, true));
          this.envGrid.recomputeLight();
          break;

        case CONFIG.TOOLS.FERTILIZER:
          this._forEachInRadius(cx, cy, (ix, iy) => this.envGrid.addNutrients(ix, iy, 0.25));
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
      let fx = (x2 - x1) / 100;
      let fy = (y2 - y1) / 100;
      // Clamp para no desbocar el campo.
      fx = Math.max(-1, Math.min(1, fx));
      fy = Math.max(-1, Math.min(1, fy));
      // Aplica flujo en un vecindario y fija dirección global de luz.
      const r = 3;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          this.envGrid.setFlowVector(cx + dx, cy + dy, fx, fy);
        }
      }
      this.envGrid.setLightDirection(fx, fy || 1);
    }

    _forEachInRadius(cx, cy, fn) {
      const r = this.radius;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy <= r * r + 1) fn(cx + dx, cy + dy);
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
          fill(251, 113, 133, 90); // coral translúcido
          rectMode(CENTER);
          rect(x, y, d, d, 4);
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
  }

  global.BrushTool = BrushTool;
})(window);
