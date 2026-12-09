// @owner Deivid
// BrushTool — translates pointer input into world manipulation actions.
// Classic script: exposes `window.BrushTool`.
//
// The 5 active brush tools:
//   SEED       -> simEngine.spawnPlant(x, y, appState.activeSpeciesId)
//   OBSTACLE   -> circular anchorable rocks; with `erase` (Shift / right click /
//                 brushTool.eraseMode) removes rocks instead; recomputes shadows
//   FERTILIZER -> increases nutrients with soft radial falloff on valid substrates
//   VECTOR     -> drag gesture: rotates sun (FOREST/ARID_CAVE) or marine current
//                 (CORAL_REEF); draws vector arrow and corner HUD indicator
//   PRUNE      -> simEngine.pruneAt(x, y, CONFIG.PRUNE_RADIUS_PX); drag cuts continuously
//
// Contract: onPointerDown(x,y,opts)  onPointerMove(x,y,opts)  onPointerUp(x,y)
//           apply(x,y,opts)  drawCursor(x,y,opts)   opts = { erase?: boolean }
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
      /** Persistent rock-eraser toggle (UI hook); Shift / right click also erase. */
      this.eraseMode = false;
      this._dragErase = false;   // erase state latched for the current drag
      this._lastPrunePt = null;  // throttles PRUNE while dragging
      /** Result of the most recent PRUNE application (or null). */
      this.lastPruneResult = null;
    }

    /**
     * True when the current gesture should erase:
     * - `opts.erase === true` (Shift / right click) applies to OBSTACLE and PRUNE;
     * - persistent erase mode (`appState.rockMode === 'erase'` or `this.eraseMode`) applies only to OBSTACLE.
     */
    _isErase(opts, tool = this.appState?.activeTool) {
      if (opts && opts.erase === true) return true;
      if (tool === CONFIG.TOOLS.OBSTACLE) {
        return this.eraseMode === true || this.appState?.rockMode === 'erase';
      }
      return false;
    }

    /** Active rock brush radius in grid cells (1..3). */
    _rockRadius() {
      const r = this.appState && typeof this.appState.rockRadius === 'number'
        ? this.appState.rockRadius
        : this.radius;
      return Math.max(1, Math.min(3, Math.round(r)));
    }

    onPointerDown(x, y, opts = {}) {
      this.isDown = true;
      this.dragStart = { x, y };
      this._dragErase = this._isErase(opts);
      this._lastPrunePt = null;
      if (this.appState.activeTool === CONFIG.TOOLS.SEED) {
        // Seed is planted once per click.
        this.apply(x, y, opts);
      } else if (this.appState.activeTool !== CONFIG.TOOLS.VECTOR) {
        this.apply(x, y, opts);
      }
    }

    onPointerMove(x, y, opts = {}) {
      if (!this.isDown) return;
      const tool = this.appState.activeTool;
      // SEED and VECTOR do not paint continuously while dragging.
      if (tool === CONFIG.TOOLS.OBSTACLE || tool === CONFIG.TOOLS.FERTILIZER) {
        this.apply(x, y, { ...opts, erase: this._dragErase || this._isErase(opts) });
      } else if (tool === CONFIG.TOOLS.PRUNE) {
        // Cut again only after moving half a radius (bounds layer rebuilds per drag).
        const p = this._lastPrunePt;
        const minStep = CONFIG.PRUNE_RADIUS_PX * 0.5;
        if (!p || Math.hypot(x - p.x, y - p.y) >= minStep) {
          this.apply(x, y, { ...opts, erase: this._dragErase || this._isErase(opts) });
        }
      }
    }

    onPointerUp(x, y) {
      if (!this.isDown) return;
      if (this.appState.activeTool === CONFIG.TOOLS.VECTOR && this.dragStart) {
        this._applyVector(this.dragStart.x, this.dragStart.y, x, y);
      }
      this.isDown = false;
      this.dragStart = null;
      this._dragErase = false;
      this._lastPrunePt = null;
    }

    /**
     * Applies the active brush tool at canvas pixel coordinates (x, y).
     * @param {{ erase?: boolean }} [opts] `erase: true` turns OBSTACLE into a rock eraser.
     */
    apply(x, y, opts = {}) {
      const tool = this.appState.activeTool;
      const cell = this.envGrid.cell;
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);

      switch (tool) {
        case CONFIG.TOOLS.SEED: {
          const spId = this.appState.activeSpeciesId;
          const surface = this.envGrid.isPlantablePixel(x, y)
            ? this.envGrid.findPlantableSurface(x, 0)
            : this.envGrid.findPlantableSurface(x, y);
          if (surface && Array.isArray(this.simEngine.plants) &&
              this.simEngine.plants.some((p) =>
                p.alive && p.speciesId === spId &&
                Math.round(p.x) === Math.round(surface.x) && Math.round(p.y) === Math.round(surface.y))) {
            break;
          }
          this.simEngine.spawnPlant(x, y, spId);
          break;
        }

        case CONFIG.TOOLS.OBSTACLE: {
          const paint = !this._isErase(opts, tool);
          const r = this._rockRadius();
          this.simEngine.prepareEnvAction?.();
          const changed = typeof this.envGrid.paintObstacleCircle === 'function'
            ? this.envGrid.paintObstacleCircle(cx, cy, paint, r)
            : (() => {
              let n = 0;
              this._forEachInRadius(cx, cy, (ix, iy) => { if (this.envGrid.paintObstacle(ix, iy, paint)) n++; }, r);
              if (paint || n > 0) this.envGrid.recomputeLight();
              return n;
            })();
          if (paint && changed > 0) {
            this.simEngine.applyRockImpact?.(cx, cy, r);
          } else if (!paint && changed > 0) {
            this.simEngine.applyRockEraseImpact?.(cx, cy, r);
          }
          if (paint || changed > 0) {
            this.simEngine.recordEnvAction?.('o', cx, cy, paint ? 1 : 0, r);
            if (this.particles) this.particles.emitBrushEffect(x, y, tool, { erase: !paint });
          }
          break;
        }

        case CONFIG.TOOLS.FERTILIZER:
          this.simEngine.prepareEnvAction?.();
          if (typeof this.envGrid.applyFertilizerCircle === 'function') {
            this.envGrid.applyFertilizerCircle(cx, cy, this.radius);
          } else {
            this._forEachSoftRadius(cx, cy, (ix, iy, falloff) => {
              if (this._isFertilizable(ix, iy)) this.envGrid.addNutrients(ix, iy, 0.3 * falloff);
            });
          }
          this.simEngine.recordEnvAction?.('f', cx, cy, this.radius);
          if (this.particles) this.particles.emitBrushEffect(x, y, tool);
          break;

        case CONFIG.TOOLS.VECTOR:
          // Vector drag is applied on pointer release. No-op here.
          break;

        case CONFIG.TOOLS.PRUNE: {
          this._lastPrunePt = { x, y };
          const uproot = this._isErase(opts) || this._dragErase;
          const res = uproot
            ? (this.simEngine.pruneAt?.(x, y, CONFIG.PRUNE_RADIUS_PX, { uproot: true }) || null)
            : (this.simEngine.pruneAt?.(x, y, CONFIG.PRUNE_RADIUS_PX) || null);
          this.lastPruneResult = res;
          // Optional particle hook (Ariadna): falling leaves / sparks on cuts.
          if (res && res.cutSegments > 0) this.particles?.emitPruneEffect?.(x, y, res);
          break;
        }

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
      this.simEngine.prepareEnvAction?.();
      if (this.envGrid.biomeId === B.CORAL_REEF) {
        if (typeof this.envGrid.setAllWaterFlow === 'function') {
          this.envGrid.setAllWaterFlow(vx, vy);
        } else {
          const S = CONFIG.SUBSTRATES;
          for (let y = 0; y < this.envGrid.rows; y++) {
            for (let x = 0; x < this.envGrid.cols; x++) {
              const c = this.envGrid.cells[y * this.envGrid.cols + x];
              if (c && c.substrateType === S.WATER) this.envGrid.setFlowVector(x, y, vx, vy);
            }
          }
        }
        this.simEngine.recordEnvAction?.('c', Math.round(vx * 1000) / 1000, Math.round(vy * 1000) / 1000);
      } else {
        // FOREST / ARID_CAVE: rotate the global sun light direction vector.
        // Keep a healthy downward component so horizontal drags tilt sun smoothly.
        // setLightDirection() also refreshes envGrid.getLightAngleDeg(), so the
        // Sun Compass and the diurnal cycle (which adopts external sun edits)
        // read the dragged angle on their next update.
        const dy = Math.max(0.38, vy);
        this.envGrid.setLightDirection(vx, dy);
        this.simEngine.recordEnvAction?.('l', Math.round(this.envGrid.lightDirX * 1000) / 1000, Math.round(this.envGrid.lightDirY * 1000) / 1000);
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

    _forEachInRadius(cx, cy, fn, radius = this.radius) {
      const r = radius;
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

    /**
     * Draws the Neo-Brutalist brush cursor overlay at pointer position (px).
     * @param {{ erase?: boolean }} [opts] Shows the rock-eraser preview when erasing.
     */
    drawCursor(x, y, opts = {}) {
      const tool = this.appState.activeTool;
      const cell = this.envGrid.cell;
      push();
      switch (tool) {
        case CONFIG.TOOLS.SEED:
          this._drawSeedGuide(x, y);
          break;

        case CONFIG.TOOLS.OBSTACLE: {
          const r = this._rockRadius();
          const d = cell * (r * 2 + 1);
          const erasing = this._isErase(opts, tool) || (this.isDown && this._dragErase);
          stroke(26, 26, 26);
          strokeWeight(2);
          if (erasing) {
            // Eraser preview: pale rose fill + crimson diagonal slash.
            fill(254, 226, 226, 120);
            circle(x, y, d);
            stroke(225, 29, 72);
            strokeWeight(3);
            const h = d * 0.3;
            line(x - h, y + h, x + h, y - h);
          } else {
            fill(120, 116, 110, 120); // translucent rock preview
            circle(x, y, d);
          }
          break;
        }

        case CONFIG.TOOLS.PRUNE:
          this._drawPruneReticle(x, y, this._isErase(opts, tool) || (this.isDown && this._dragErase));
          break;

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

    /** Scissor reticle for PRUNE: cut-radius ring, crosshair and open blades (or red X when uprooting). */
    _drawPruneReticle(x, y, uproot = false) {
      const r = CONFIG.PRUNE_RADIUS_PX;
      if (uproot) {
        fill(225, 29, 72, 48);
        stroke(225, 29, 72);
      } else {
        noFill();
        stroke(26, 26, 26);
      }
      strokeWeight(2);
      circle(x, y, r * 2);
      stroke(225, 29, 72);
      strokeWeight(1.5);
      line(x - r - 4, y, x - r + 5, y);
      line(x + r - 5, y, x + r + 4, y);
      line(x, y - r - 4, x, y - r + 5);
      line(x, y + r - 5, x, y + r + 4);
      if (uproot) {
        // Bold crimson X indicating whole-plant + root uprooting.
        stroke(26, 26, 26);
        strokeWeight(4);
        line(x - 7, y - 7, x + 7, y + 7);
        line(x + 7, y - 7, x - 7, y + 7);
        stroke(225, 29, 72);
        strokeWeight(2);
        line(x - 7, y - 7, x + 7, y + 7);
        line(x + 7, y - 7, x - 7, y + 7);
      } else {
        // Open scissor blades crossing at the cut point.
        stroke(26, 26, 26);
        strokeWeight(2.5);
        line(x - 7, y - 9, x + 6, y + 5);
        line(x + 7, y - 9, x - 6, y + 5);
        fill(250, 204, 21);
        strokeWeight(1.5);
        circle(x - 7, y + 8, 6);
        circle(x + 7, y + 8, 6);
      }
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
        if (typeof this.envGrid.getAverageWaterFlow === 'function') {
          const avg = this.envGrid.getAverageWaterFlow();
          vx = avg.flowX;
          vy = avg.flowY;
        } else {
          const S = CONFIG.SUBSTRATES;
          // Average flow vector across all WATER cells.
          let sx = 0, sy = 0, n = 0;
          for (const c of this.envGrid.cells) {
            if (c.substrateType === S.WATER) { sx += c.flowX; sy += c.flowY; n++; }
          }
          vx = n ? sx / n : 0.4;
          vy = n ? sy / n : 0;
        }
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
