// @owner Deivid
// BrushTool — translates pointer input into world manipulation actions.
// Classic script: exposes `window.BrushTool`.
//
// The 4 active brush tools:
//   SEED       -> simEngine.spawnPlant(x, y, appState.activeSpeciesId)
//   OBSTACLE   -> circular anchorable rocks; recomputes shadows
//   FERTILIZER -> increases nutrients with soft radial falloff on valid substrates
//   VECTOR     -> drag gesture: rotates sun (FOREST/ARID_CAVE) or marine current
//                 (CORAL_REEF); draws vector arrow and corner HUD indicator
//
// Contract: onPointerDown(x,y)  onPointerMove(x,y)  onPointerUp(x,y)
//           apply(x,y)  drawCursor(x,y)
//
// DI constructor: new BrushTool({ envGrid, appState, simEngine, particleSystem }).

(function (global) {
  'use strict';

  class BrushTool {
    constructor({ envGrid, appState, simEngine, particleSystem = null }) {
      this.envGrid = envGrid;
      this.appState = appState;
      this.simEngine = simEngine;
      this.particleSystem = particleSystem;
      // Short alias for brush particle feedback (when particle system is wired).
      this.particles = particleSystem;
      this.isDown = false;
      this.dragStart = null; // drag origin for VECTOR tool
      this.radius = 2;       // radius in grid cells for continuous brushes
    }

    onPointerDown(x, y) {
      this.isDown = true;
      this.dragStart = { x, y };
      if (this.appState.activeTool === CONFIG.TOOLS.SEED) {
        // Seed is planted once per click.
        this.apply(x, y);
      } else if (this.appState.activeTool !== CONFIG.TOOLS.VECTOR) {
        this.apply(x, y);
      }
    }

    onPointerMove(x, y) {
      if (!this.isDown) return;
      // SEED and VECTOR do not paint continuously while dragging.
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

    /** Applies the active brush tool at canvas pixel coordinates (x, y). */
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
          // Circular rock brush: sets isObstacle, opacity 1.0, substrate ROCK,
          // anchorable in reef/cave (handled by envGrid.paintObstacle).
          this._forEachInRadius(cx, cy, (ix, iy) => this.envGrid.paintObstacle(ix, iy, true));
          this.envGrid.recomputeLight();
          if (this.particles) this.particles.emitBrushEffect(x, y, tool);
          break;

        case CONFIG.TOOLS.FERTILIZER:
          // Soft-falloff nutrients (strongest at center) on valid substrates.
          this._forEachSoftRadius(cx, cy, (ix, iy, falloff) => {
            if (this._isFertilizable(ix, iy)) {
              this.envGrid.addNutrients(ix, iy, 0.3 * falloff);
            }
          });
          if (this.particles) this.particles.emitBrushEffect(x, y, tool);
          break;

        case CONFIG.TOOLS.VECTOR:
          // Vector drag is applied on pointer release. No-op here.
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
      // Clamp vector components to prevent runaway field magnitudes.
      vx = Math.max(-1, Math.min(1, vx));
      vy = Math.max(-1, Math.min(1, vy));
      if (Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01) return; // ignore zero drag

      const B = CONFIG.BIOMES;
      if (this.envGrid.biomeId === B.CORAL_REEF) {
        // Marine current: apply (flowX, flowY) across all WATER cells.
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
        // FOREST / ARID_CAVE: rotate the global sun light direction vector.
        // Keep a healthy downward component so horizontal drags tilt sun smoothly.
        this.envGrid.setLightDirection(vx, Math.max(0.38, vy));
      }
    }

    /** Returns true if the cell accepts fertilizer (SOIL, SAND, or WATER, non-rock). */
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

    /** Iterates over a circular radius with linear falloff (1.0 center -> 0 edge). */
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

    /** Draws the Neo-Brutalist brush cursor overlay at pointer position (px). */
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
          fill(120, 116, 110, 120); // translucent rock preview
          circle(x, y, d);
          break;
        }

        case CONFIG.TOOLS.FERTILIZER: {
          const d = cell * (this.radius * 2 + 1);
          stroke(26, 26, 26);
          strokeWeight(2);
          fill(74, 222, 128, 90); // translucent green preview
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

    /** Seed landing guide: dashed vertical drop line + surface anchor marker. */
    _drawSeedGuide(x, y) {
      // Resolve landing coordinate using the same logic as spawnPlant().
      let surface = null;
      if (this.envGrid.isPlantablePixel(x, y)) {
        surface = this.envGrid.findPlantableSurface(x, 0);
      } else {
        surface = this.envGrid.findPlantableSurface(x, y);
      }

      // Pointer reticle.
      noFill();
      stroke(26, 26, 26);
      strokeWeight(2);
      circle(x, y, 12);

      if (!surface) {
        // Column has no valid plantable substrate: render forbidden cross.
        stroke(251, 113, 133);
        strokeWeight(3);
        line(x - 7, y - 7, x + 7, y + 7);
        line(x - 7, y + 7, x + 7, y - 7);
        return;
      }

      // Dashed vertical guide line down to the substrate surface.
      stroke(26, 26, 26);
      strokeWeight(2);
      for (let yy = y; yy < surface.y; yy += 10) {
        line(surface.x, yy, surface.x, Math.min(yy + 5, surface.y));
      }

      // Landing marker: green seed circle with black outline on the surface.
      stroke(26, 26, 26);
      strokeWeight(2);
      fill(74, 222, 128); // #4ade80
      circle(surface.x, surface.y, 12);
      // Flat anchor baseline on top of substrate.
      line(surface.x - 10, surface.y, surface.x + 10, surface.y);
    }

    /** Yellow arrow with black outline while dragging the VECTOR tool. */
    _drawVectorGuide(x, y) {
      if (this.isDown && this.dragStart) {
        const sx = this.dragStart.x;
        const sy = this.dragStart.y;
        stroke(26, 26, 26);
        strokeWeight(4);
        line(sx, sy, x, y);
        stroke(250, 204, 21); // #facc15 inner stroke for outlined effect
        strokeWeight(2);
        line(sx, sy, x, y);
        // Arrowhead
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

    /** Corner HUD badge displaying the active global vector (sun or marine current). */
    _drawVectorIndicator() {
      const B = CONFIG.BIOMES;
      const isReef = this.envGrid.biomeId === B.CORAL_REEF;
      // Vector to display: average water current or global sun direction.
      let vx, vy, labelTxt;
      if (isReef) {
        const S = CONFIG.SUBSTRATES;
        // Average flow vector across all WATER cells.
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
      // Neo-Brutalist black-bordered badge panel.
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
      // Vector arrow.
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
