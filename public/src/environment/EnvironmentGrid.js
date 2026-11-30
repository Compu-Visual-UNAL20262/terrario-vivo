// @owner Deivid
// EnvironmentGrid — 2D environmental physics grid (96 x 60 cells).
// Classic script: exposes `window.EnvironmentGrid`.
//
// ENVIRONMENTAL ENGINE v3.1 — real 2D grid physics:
//   - Double-buffered von Neumann nutrient diffusion (eliminates corner bias).
//   - Substrate-specific regeneration (moderate SOIL, slow SAND, flow-driven WATER).
//   - Directional light sweep along (lightDirX, lightDirY): tree canopies and
//     rock shadows dynamically rotate in real time when the sun vector changes.
//
// Cell schema: { light, nutrients, opacity, lightDirX, lightDirY,
//                flowX, flowY, isObstacle, isAnchorable, substrateType }
//
// Public contract:
//   getCellAt(x,y) -> cell|null (PIXEL coordinates; null out of bounds)
//   createSnapshot() -> read-only facade for plants
//   consumeNutrients(cx,cy,cost,biomeId) -> number (actually consumed, atomic)
//   addOpacity(x1,y1,x2,y2,opacity)   setLightDirection(dx,dy)
//   addNutrients(cx,cy,amount)        setFlowVector(cx,cy,fx,fy)
//   paintObstacle(cx,cy,value)        recomputeLight()
//   update(dt,appState)  reset(biomeId)
//   drawTerrain()  drawHeatmap()
//   exportOverrides() / importOverrides(data)

(function (global) {
  'use strict';

  class EnvironmentGrid {
    constructor() {
      this.cols = CONFIG.GRID_COLS;   // 96
      this.rows = CONFIG.GRID_ROWS;   // 60
      this.cell = CONFIG.CELL_SIZE;   // 10
      this.biomeId = CONFIG.BIOMES.FOREST;
      /** @type {Array<object>} Row-major flat grid (index = y*cols + x). */
      this.cells = [];
      this._dirtyLight = false;
      // Global normalized sun vector (downward component > 0.15).
      this.lightDirX = 0.0;
      this.lightDirY = 1.0;
      // Auxiliary buffer for double-buffered nutrient diffusion.
      this._nutrientBuffer = null;
      this.reset(this.biomeId);
    }

    // --- Indexing helpers ---
    _idx(cx, cy) { return cy * this.cols + cx; }
    inBounds(cx, cy) { return cx >= 0 && cx < this.cols && cy >= 0 && cy < this.rows; }

    /**
     * Deterministic per-cell hash in [0, 1). Stable across frames (no Math.random()),
     * used for flicker-free pixel-art substrate textures.
     */
    _cellHash(cx, cy, salt = 0) {
      let h = (cx * 374761393 + cy * 668265263 + salt * 2246822519) >>> 0;
      h = (h ^ (h >>> 13)) >>> 0;
      h = (h * 1274126177) >>> 0;
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }

    _blankCell(substrateType) {
      return {
        light: 1.0,
        nutrients: 0.0,
        opacity: 0.0,
        lightDirX: 0.0,
        lightDirY: 1.0, // light shines straight down by default
        flowX: 0.0,
        flowY: 0.0,
        isObstacle: false,
        isAnchorable: false,
        substrateType: substrateType
      };
    }

    /** Resets the grid for a specific biome. */
    reset(biomeId) {
      this.biomeId = biomeId || this.biomeId;
      const S = CONFIG.SUBSTRATES;
      const biome = global.Ecosystems?.getBiome?.(this.biomeId);
      const bottom = (biome && S[biome.substrateBottom]) || S.SOIL;
      const top = (biome && S[biome.substrateTop]) || S.AIR;

      // Bottom band = substrate (last 12 rows); upper band = air or water.
      const soilStartRow = this.rows - 12;
      this.cells = new Array(this.cols * this.rows);
      this._nutrientBuffer = new Float32Array(this.cols * this.rows);

      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const isSubstrate = y >= soilStartRow;
          const substrateType = isSubstrate ? bottom : top;
          const c = this._blankCell(substrateType);
          c.lightDirX = this.lightDirX;
          c.lightDirY = this.lightDirY;

          if (isSubstrate) {
            // Substrate is anchorable and richer in nutrients at greater depth.
            c.isAnchorable = true;
            const depth = (y - soilStartRow) / (this.rows - soilStartRow);
            c.nutrients = 0.3 + 0.6 * depth;
            c.light = 0.1; // dim underground light
          } else {
            c.nutrients = 0.0;
            c.light = 1.0;
          }

          // Baseline horizontal current and dissolved nutrients in aquatic biomes.
          if (substrateType === S.WATER) {
            c.flowX = 0.4;
            c.flowY = 0.0;
            c.nutrients = 0.2; // initial dissolved plankton/nutrients
          }

          this.cells[this._idx(x, y)] = c;
        }
      }

      // Recompute initial lighting over the freshly initialized grid.
      this._dirtyLight = true;
      this.recomputeLight();
    }

    /** Converts pixel coordinates to a grid cell. @returns {object|null} */
    getCellAt(px, py) {
      const cx = Math.floor(px / this.cell);
      const cy = Math.floor(py / this.cell);
      if (!this.inBounds(cx, cy)) return null;
      return this.cells[this._idx(cx, cy)];
    }

    /** Read-only snapshot facade for plants (never exposes the live grid). */
    createSnapshot() {
      const self = this;
      return Object.freeze({
        cols: this.cols,
        rows: this.rows,
        cell: this.cell,
        biomeId: this.biomeId,
        /** Reads a cell by grid coordinates; returns a shallow copy or null. */
        readCell(cx, cy) {
          if (!self.inBounds(cx, cy)) return null;
          const c = self.cells[self._idx(cx, cy)];
          return {
            light: c.light,
            nutrients: c.nutrients,
            opacity: c.opacity,
            lightDirX: c.lightDirX,
            lightDirY: c.lightDirY,
            flowX: c.flowX,
            flowY: c.flowY,
            isObstacle: c.isObstacle,
            isAnchorable: c.isAnchorable,
            substrateType: c.substrateType
          };
        },
        /** Same as readCell, addressed by canvas pixel coordinates. */
        readAtPixel(px, py) {
          return this.readCell(Math.floor(px / self.cell), Math.floor(py / self.cell));
        }
      });
    }

    /**
     * Atomically consumes nutrients from a cell. Returns the actual amount
     * consumed (may be less than `cost` if cell reserves are lower).
     */
    consumeNutrients(cx, cy, cost, _biomeId) {
      if (!this.inBounds(cx, cy) || cost <= 0) return 0;
      const c = this.cells[this._idx(cx, cy)];
      const taken = Math.min(c.nutrients, cost);
      c.nutrients -= taken;
      return taken;
    }

    /** Adds nutrients (fertilizer) clamped to [0..1]. */
    addNutrients(cx, cy, amount) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.min(1.0, c.nutrients + amount);
    }

    /** Sets absolute nutrient value in [0..1] (used by experiments/import). */
    setNutrients(cx, cy, value) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.max(0, Math.min(1.0, value));
    }

    /** Paints or clears an obstacle (rock) in a cell. */
    paintObstacle(cx, cy, value = true) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.isObstacle = Boolean(value);
      c.opacity = value ? 1.0 : 0.0;
      if (value) {
        c.substrateType = CONFIG.SUBSTRATES.ROCK;
        // In coral reefs and arid caves, rock is anchorable (corals/lichens).
        const B = CONFIG.BIOMES;
        c.isAnchorable = this.biomeId === B.CORAL_REEF || this.biomeId === B.ARID_CAVE;
      }
      this._dirtyLight = true;
    }

    /** Sets the flow vector in a cell. */
    setFlowVector(cx, cy, fx, fy) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.flowX = fx;
      c.flowY = fy;
    }

    /**
     * Sets global light direction (sun). Normalizes the vector and enforces a
     * minimum downward component (vy >= 0.15) so light always travels toward
     * the substrate. Recomputes shadows immediately.
     */
    setLightDirection(dx, dy) {
      let nx = dx;
      let ny = dy;
      // Ensure downward propagation: light never shines upward from underground.
      if (ny < 0.15) ny = 0.15;
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      this.lightDirX = nx;
      this.lightDirY = ny;
      for (const c of this.cells) {
        c.lightDirX = nx;
        c.lightDirY = ny;
      }
      this._dirtyLight = true;
      this.recomputeLight();
    }

    /**
     * Accumulates opacity along a segment via Bresenham cell rasterization.
     * Called by SimulationEngine after accepting shoot segments; marks light dirty.
     */
    addOpacity(x1, y1, x2, y2, opacity) {
      const cells = this._rasterCells(x1, y1, x2, y2);
      for (const [cx, cy] of cells) {
        if (!this.inBounds(cx, cy)) continue;
        const c = this.cells[this._idx(cx, cy)];
        c.opacity = Math.min(1.0, c.opacity + opacity);
      }
      this._dirtyLight = true;
    }

    /**
     * Directional light sweep along (lightDirX, lightDirY).
     *
     * Full intensity (1.0) enters through the top edge and propagates row by row
     * along the sun vector. Each cell samples incoming light and upstream occlusion
     * displaced by -lightDir (bilinearly interpolated across the two upper
     * neighbors), attenuating by accumulated opacity. Angled sun vectors cast
     * diagonal shadows that rotate dynamically via `setLightDirection`.
     */
    recomputeLight() {
      const dx = this.lightDirX;
      const dy = this.lightDirY || 1; // always downward (vy >= 0.15)
      const cols = this.cols;
      const rows = this.rows;

      // Process row by row top-to-bottom: each cell inherits light from the
      // upstream ray position (bilinear interpolation of two upper neighbors).
      // slope = horizontal X shift per row downward.
      const slope = dx / dy;

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (y === 0) {
            // Top boundary: full incident light unless blocked by an obstacle.
            c.light = c.isObstacle ? 0 : 1.0;
            continue;
          }
          // Upstream ray position: one row above, shifted by -slope in X.
          const srcXf = x - slope;
          const x0 = Math.floor(srcXf);
          const frac = srcXf - x0;
          const lA = this._lightAt(x0, y - 1);
          const lB = this._lightAt(x0 + 1, y - 1);
          const incoming = lA * (1 - frac) + lB * frac;

          // Attenuation from upstream cell opacity (shadow cast by branches/rocks above).
          const oA = this._opacityAt(x0, y - 1);
          const oB = this._opacityAt(x0 + 1, y - 1);
          const occlusion = oA * (1 - frac) + oB * frac;

          let transmitted = incoming * (1.0 - Math.min(1.0, occlusion));
          // Solid obstacle cells block all light.
          if (c.isObstacle) transmitted = 0;
          // Anchorable substrate strongly attenuates residual light.
          else if (c.isAnchorable) transmitted *= 0.6;

          c.light = Math.max(0, Math.min(1, transmitted));
        }
      }
      this._dirtyLight = false;
    }

    /** Returns cell light with boundary clamping (above top edge => full 1.0 light). */
    _lightAt(cx, cy) {
      if (cx < 0) cx = 0;
      else if (cx >= this.cols) cx = this.cols - 1;
      if (cy < 0) return 1.0;
      if (cy >= this.rows) cy = this.rows - 1;
      return this.cells[this._idx(cx, cy)].light;
    }

    /** Returns cell opacity with boundary clamping. */
    _opacityAt(cx, cy) {
      if (cx < 0) cx = 0;
      else if (cx >= this.cols) cx = this.cols - 1;
      if (cy < 0 || cy >= this.rows) return 0;
      const c = this.cells[this._idx(cx, cy)];
      return c.isObstacle ? 1.0 : c.opacity;
    }

    /**
     * Advances environmental physics for one tick:
     *   1. Double-buffered nutrient diffusion (reads from `cells`, writes to
     *      `_nutrientBuffer`, then swaps) to prevent directional scan bias.
     *   2. Substrate-specific regeneration toward `appState.nutrientAvailability`:
     *      moderate SOIL, slow SAND, flow-scaled WATER renewal.
     */
    update(dt, appState) {
      const cols = this.cols;
      const rows = this.rows;
      const buf = this._nutrientBuffer;
      const target = appState ? appState.nutrientAvailability : 0.7;
      const S = CONFIG.SUBSTRATES;

      // Diffusion coefficient (fraction blended toward 4-neighbor average).
      const diff = Math.min(0.5, 0.25 * dt * 4);

      // (1) Diffusion pass: read from cells, write into buffer.
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = this._idx(x, y);
          const c = this.cells[i];
          // Obstacles do not diffuse nutrients.
          if (c.isObstacle) { buf[i] = c.nutrients; continue; }

          const here = c.nutrients;
          let sum = 0;
          let count = 0;
          // von Neumann 4-neighborhood; only diffuse across non-obstacle cells
          // sharing the same diffusive medium (substrate<->substrate, water<->water).
          const neigh = [
            [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]
          ];
          for (const [nx, ny] of neigh) {
            if (!this.inBounds(nx, ny)) continue;
            const nc = this.cells[this._idx(nx, ny)];
            if (nc.isObstacle) continue;
            if (this._sameMedium(c, nc)) {
              sum += nc.nutrients;
              count++;
            }
          }
          const avg = count ? sum / count : here;
          buf[i] = here + (avg - here) * diff;
        }
      }

      // (2) Buffer swap + substrate regeneration.
      const regenSoil = 0.03 * dt * target;
      const regenSand = 0.006 * dt * target;
      const regenWater = 0.05 * dt * target; // marine current nutrient replenishment
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = this._idx(x, y);
          const c = this.cells[i];
          let n = buf[i];
          if (!c.isObstacle) {
            if (c.substrateType === S.SOIL) {
              n += regenSoil;
            } else if (c.substrateType === S.SAND) {
              n += regenSand;
            } else if (c.substrateType === S.WATER) {
              // Marine current renews dissolved nutrients proportionally to flow magnitude.
              const flowMag = Math.min(1, Math.hypot(c.flowX, c.flowY));
              n += regenWater * (0.3 + 0.7 * flowMag);
            }
          }
          c.nutrients = Math.max(0, Math.min(1.0, n));
        }
      }
    }

    /** Returns true if two cells share the same diffusive medium. */
    _sameMedium(a, b) {
      const S = CONFIG.SUBSTRATES;
      const aq = a.substrateType === S.WATER;
      const bq = b.substrateType === S.WATER;
      if (aq || bq) return aq && bq; // water diffuses only with water
      // Terrestrial substrates diffuse with each other; air holds no nutrients.
      const aSoil = a.isAnchorable;
      const bSoil = b.isAnchorable;
      return aSoil && bSoil;
    }

    // --- Segment-to-cell rasterization (simplified Bresenham algorithm) ---
    _rasterCells(x1, y1, x2, y2) {
      const out = [];
      let cx1 = Math.floor(x1 / this.cell);
      let cy1 = Math.floor(y1 / this.cell);
      const cx2 = Math.floor(x2 / this.cell);
      const cy2 = Math.floor(y2 / this.cell);
      const dx = Math.abs(cx2 - cx1);
      const dy = Math.abs(cy2 - cy1);
      const sx = cx1 < cx2 ? 1 : -1;
      const sy = cy1 < cy2 ? 1 : -1;
      let err = dx - dy;
      let guard = 0;
      while (guard++ < 1000) {
        out.push([cx1, cy1]);
        if (cx1 === cx2 && cy1 === cy2) break;
        const e2 = 2 * err;
        if (e2 > -dy) { err -= dy; cx1 += sx; }
        if (e2 < dx) { err += dx; cy1 += sy; }
      }
      return out;
    }

    // --- Terrain rendering (light cross-section scenes, pixel-art aesthetic) ---
    drawTerrain() {
      const B = CONFIG.BIOMES;
      switch (this.biomeId) {
        case B.CORAL_REEF: this._drawReef(); break;
        case B.ARID_CAVE: this._drawArid(); break;
        case B.FOREST:
        default: this._drawForest(); break;
      }
      this._drawObstacles();
      // Visible physical fields (no Heatmap required): fertilizer pockets on the
      // ground always, directional sun beams for terrestrial biomes, and marine
      // current streaks for reefs. Deterministic + translucent (flicker-free, cheap).
      this._drawFertilizerPockets();
      this._drawSurfaceLine();
    }

    /**
     * Tints SOIL/SAND cells whose nutrient concentration is high (>= 0.75) with a
     * subtle damp-organic green overlay, so fertilized pockets are visible without
     * enabling the Heatmap. Alpha scales with concentration; no per-frame random.
     */
    _drawFertilizerPockets() {
      const S = CONFIG.SUBSTRATES;
      const cell = this.cell;
      noStroke();
      for (let y = this._surfaceRow(); y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          if (c.substrateType !== S.SOIL && c.substrateType !== S.SAND) continue;
          if (c.nutrients < 0.75) continue;
          // Damp organic green; alpha grows from ~45 to ~95 across [0.75, 1.0].
          const a = Math.floor(45 + (c.nutrients - 0.75) * 200);
          fill(34, 94, 54, Math.min(110, a)); // #225e36 tone
          rect(x * cell, y * cell, cell, cell);
        }
      }
      noStroke();
    }

    /**
     * Draws 3-4 soft translucent diagonal sun beams in the sky, aligned with the
     * global light vector (lightDirX, lightDirY). Dragging the VECTOR brush rotates
     * the sun and these beams follow immediately. Used by FOREST and ARID_CAVE.
     * @param {number} surfaceY Pixel Y of the substrate surface (sky height).
     */
    _drawSunBeams(surfaceY) {
      const W = CONFIG.CANVAS_WIDTH;
      // Horizontal shift per vertical unit along the light direction.
      const slope = this.lightDirX / (this.lightDirY || 1);
      const beamW = 46;      // beam band width (px)
      const gap = W / 4;     // spacing between beams
      noStroke();
      fill(255, 244, 186, 26); // warm translucent sunlight
      for (let i = 0; i < 4; i++) {
        // Beam entry point on the top edge, offset so a rotated sun sweeps across.
        const topX = gap * i + gap * 0.5 + this.lightDirX * 120;
        const dxBottom = slope * surfaceY; // horizontal drift from top to surface
        const bx = topX;
        const bxB = topX + dxBottom;
        // Parallelogram beam from the top edge down to the surface line.
        quad(bx, 0, bx + beamW, 0, bxB + beamW, surfaceY, bxB, surfaceY);
      }
      noStroke();
    }

    /**
     * Draws subtle marine current streaks across the water column oriented with
     * the average water flow vector (flowX, flowY). Responds to the VECTOR brush.
     * Deterministic placement (no per-frame random) keeps rendering flicker-free.
     * @param {number} surfaceY Pixel Y of the seabed surface (water height).
     */
    _drawCurrentStreaks(surfaceY) {
      // Average flow vector across WATER cells (cheap single pass).
      const S = CONFIG.SUBSTRATES;
      let fx = 0;
      let fy = 0;
      let n = 0;
      for (let y = 0; y < this._surfaceRow(); y++) {
        for (let x = 0; x < this.cols; x += 6) {
          const c = this.cells[this._idx(x, y)];
          if (c && c.substrateType === S.WATER) { fx += c.flowX; fy += c.flowY; n++; }
        }
      }
      if (n === 0) return;
      fx /= n; fy /= n;
      const mag = Math.hypot(fx, fy);
      if (mag < 0.01) return;
      const ux = fx / mag;
      const uy = fy / mag;
      const len = 40; // streak length (px)
      stroke(255, 255, 255, 48);
      strokeWeight(2);
      // Deterministic grid of streak anchors (flicker-free).
      for (let gy = 40; gy < surfaceY - 10; gy += 70) {
        for (let gx = 50; gx < CONFIG.CANVAS_WIDTH - 10; gx += 150) {
          const ox = ((gx + gy) % 37); // stable per-anchor offset
          const sx = gx + ox;
          const sy = gy;
          line(sx, sy, sx + ux * len, sy + uy * len);
        }
      }
      noStroke();
    }

    /** Grid row where the substrate starts (consistent with reset()). */
    _surfaceRow() {
      return this.rows - 12; // row 48 -> y = 480px
    }

    /** Draws the crisp black line separating surface from substrate. */
    _drawSurfaceLine() {
      const y = this._surfaceRow() * this.cell;
      stroke(26, 26, 26);
      strokeWeight(2);
      line(0, y, CONFIG.CANVAS_WIDTH, y);
      noStroke();
    }

    /** Draws obstacle cells (rocks) with pixel-art black outlines. */
    _drawObstacles() {
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c.isObstacle) continue;
          stroke(26, 26, 26);
          strokeWeight(1);
          fill(120, 116, 110);
          rect(x * this.cell, y * this.cell, this.cell, this.cell);
        }
      }
      noStroke();
    }

    // --- FOREST: light blue sky + pixel clouds + grass strip + warm brown soil ---
    _drawForest() {
      const surfaceY = this._surfaceRow() * this.cell;
      // Sky
      noStroke();
      fill(191, 232, 255); // #bfe8ff
      rect(0, 0, CONFIG.CANVAS_WIDTH, surfaceY);
      this._drawClouds();
      // Directional sun beams aligned with the live light vector.
      this._drawSunBeams(surfaceY);
      // Grass strip (~12px) with top and bottom black borders
      fill(56, 193, 114); // #38c172
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 12);
      stroke(26, 26, 26);
      strokeWeight(2);
      line(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, surfaceY + 12);
      noStroke();
      // Warm brown soil
      fill(141, 73, 28); // #8d491c
      rect(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 12);
      this._drawSoilDetail(surfaceY);
    }

    /**
     * Deterministic pebbles and organic specks in forest soil (below grass strip).
     * Colors #713f12 / #a16207, pixel-art style.
     */
    _drawSoilDetail(surfaceY) {
      const cell = this.cell;
      const startRow = this._surfaceRow() + 2; // below grass strip
      noStroke();
      for (let y = startRow; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 11);
          if (h < 0.14) {
            // Dark pebble.
            fill(113, 63, 18); // #713f12
            const px = x * cell + (h * 10 % (cell - 4));
            const py = y * cell + ((h * 37) % (cell - 4));
            rect(px, py, 4, 3);
          } else if (h > 0.9) {
            // Light organic speck.
            fill(161, 98, 7); // #a16207
            const px = x * cell + ((h * 53) % (cell - 2));
            const py = y * cell + ((h * 19) % (cell - 2));
            rect(px, py, 2, 2);
          }
        }
      }
    }

    /** Decorative slow-drifting white pixel-art clouds. */
    _drawClouds() {
      const t = (typeof frameCount !== 'undefined' ? frameCount : 0) * 0.15;
      const clouds = [
        { x: 120, y: 70, s: 16 },
        { x: 420, y: 120, s: 20 },
        { x: 680, y: 60, s: 14 },
        { x: 860, y: 150, s: 12 }
      ];
      for (const cl of clouds) {
        const cx = (cl.x + t) % (CONFIG.CANVAS_WIDTH + 120) - 60;
        this._pixelCloud(cx, cl.y, cl.s);
      }
    }

    /** Stepped pixel-art cloud: #93c5fd base shadow + white stacked blocks. */
    _pixelCloud(x, y, s) {
      noStroke();
      // shadow/base
      fill(147, 197, 253); // #93c5fd
      rect(x, y + s * 0.6, s * 3, s * 0.8);
      // stepped white body
      fill(255, 255, 255);
      rect(x, y + s * 0.4, s * 3, s * 0.8);
      rect(x + s * 0.6, y, s * 1.8, s * 0.8);
      rect(x + s * 1.4, y + s * 0.2, s * 1.2, s * 0.8);
    }

    // --- CORAL_REEF: turquoise gradient water + golden sand + reef outcrops ---
    _drawReef() {
      const surfaceY = this._surfaceRow() * this.cell;
      noStroke();
      // Vertical water gradient #bae6fd -> #7dd3fc
      for (let y = 0; y < surfaceY; y++) {
        const tt = y / surfaceY;
        const r = Math.round(186 + (125 - 186) * tt);
        const g = Math.round(230 + (211 - 230) * tt);
        const b = Math.round(253 + (252 - 253) * tt);
        fill(r, g, b);
        rect(0, y, CONFIG.CANVAS_WIDTH, 1);
      }
      // Subtle marine current streaks oriented with the average flow vector.
      this._drawCurrentStreaks(surfaceY);
      // Light golden seabed sand
      fill(253, 230, 138); // #fde68a
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY);
      // Seabed texture: shells/pebbles + rocky reef speckles.
      this._drawReefFloorDetail(surfaceY);
      // Outlined background reef rock formations
      this._reefFormations(surfaceY);
    }

    /** Shells and pebbles in seabed sand + rocky speckles in REEF cells. */
    _drawReefFloorDetail(surfaceY) {
      const cell = this.cell;
      const S = CONFIG.SUBSTRATES;
      const startRow = this._surfaceRow();
      noStroke();
      for (let y = startRow; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 23);
          if (c.substrateType === S.REEF && h > 0.82) {
            // Light gray rocky reef speckle.
            fill(148, 163, 184); // #94a3b8
            rect(x * cell + ((h * 31) % (cell - 3)), y * cell + ((h * 17) % (cell - 3)), 3, 3);
          } else if (h < 0.1) {
            // Pale shell/pebble.
            fill(255, 251, 235); // pale cream
            rect(x * cell + ((h * 71) % (cell - 3)), y * cell + ((h * 41) % (cell - 2)), 3, 2);
          } else if (h > 0.93) {
            // Golden pebble.
            fill(202, 138, 4); // #ca8a04
            rect(x * cell + ((h * 53) % (cell - 2)), y * cell + ((h * 29) % (cell - 2)), 2, 2);
          }
        }
      }
    }

    _reefFormations(surfaceY) {
      const rocks = [
        { x: 90, w: 70, h: 46, c: [203, 213, 225] },  // #cbd5e1
        { x: 300, w: 110, h: 64, c: [148, 163, 184] }, // #94a3b8
        { x: 560, w: 80, h: 40, c: [203, 213, 225] },
        { x: 760, w: 120, h: 58, c: [148, 163, 184] }
      ];
      stroke(26, 26, 26);
      strokeWeight(2);
      for (const r of rocks) {
        fill(r.c[0], r.c[1], r.c[2]);
        rect(r.x, surfaceY - r.h, r.w, r.h, 8, 8, 0, 0);
      }
      noStroke();
    }

    // --- ARID_CAVE: warm cream sky + ochre sand + rocky outcrops ---
    _drawArid() {
      const surfaceY = this._surfaceRow() * this.cell;
      noStroke();
      // Warm cream sky backdrop
      fill(254, 249, 195); // #fef9c3
      rect(0, 0, CONFIG.CANVAS_WIDTH, surfaceY);
      // Soft desert sun disc
      fill(250, 204, 21, 120);
      circle(820, 110, 120);
      // Directional sun beams aligned with the live light vector.
      this._drawSunBeams(surfaceY);
      // Ochre/golden sand substrate with brighter topsoil band
      fill(234, 179, 8); // #eab308
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 14);
      fill(202, 138, 4); // #ca8a04
      rect(0, surfaceY + 14, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 14);
      // Light limestone/sandstone rock outcrops
      const rocks = [
        { x: 160, w: 90, h: 40 },
        { x: 430, w: 120, h: 54 },
        { x: 700, w: 80, h: 36 }
      ];
      stroke(26, 26, 26);
      strokeWeight(2);
      fill(214, 211, 209); // #d6d3d1
      for (const r of rocks) rect(r.x, surfaceY - r.h, r.w, r.h, 6, 6, 0, 0);
      noStroke();
      this._drawSandStrata(surfaceY);
    }

    /**
     * Subtle horizontal sandstone strata + gravel in the SAND layer.
     * Deterministic per row/cell (no flickering).
     */
    _drawSandStrata(surfaceY) {
      const cell = this.cell;
      const startRow = this._surfaceRow() + 2;
      noStroke();
      // Horizontal sandstone bands every 2 rows.
      for (let y = startRow; y < this.rows; y++) {
        if ((y - startRow) % 2 === 0) {
          fill(180, 120, 10, 60); // subtle ochre band
          rect(0, y * cell, CONFIG.CANVAS_WIDTH, 2);
        }
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 47);
          if (h > 0.9) {
            // Light gravel.
            fill(254, 240, 138); // #fef08a
            rect(x * cell + ((h * 61) % (cell - 2)), y * cell + ((h * 23) % (cell - 2)), 2, 2);
          } else if (h < 0.08) {
            // Dark gravel.
            fill(133, 77, 14);
            rect(x * cell + ((h * 83) % (cell - 2)), y * cell + ((h * 13) % (cell - 2)), 2, 2);
          }
        }
      }
    }

    drawHeatmap() {
      noStroke();
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          // High-contrast overlay on light backdrop: magenta = nutrients, slate = shadow.
          // Moderate alpha keeps terrain legible underneath.
          if (c.nutrients > 0.02) {
            fill(190, 24, 93, Math.floor(c.nutrients * 150)); // magenta
            rect(x * this.cell, y * this.cell, this.cell, this.cell);
          }
          if (c.light < 0.85) {
            // Shadow veil: darkens low-light regions with translucent slate.
            fill(30, 41, 59, Math.floor((1 - c.light) * 90));
            rect(x * this.cell, y * this.cell, this.cell, this.cell);
          }
        }
      }
      this._drawHeatmapLegend();
    }

    _drawHeatmapLegend() {
      push();
      const lx = 12;
      const ly = 12;
      stroke(26, 26, 26);
      strokeWeight(2);
      fill(255, 255, 255, 230);
      rect(lx, ly, 150, 50, 4);
      noStroke();
      fill(190, 24, 93);
      rect(lx + 10, ly + 12, 14, 10);
      fill(30, 41, 59);
      rect(lx + 10, ly + 30, 14, 10);
      fill(26, 26, 26);
      textSize(11);
      textAlign(LEFT, CENTER);
      text('Nutrientes', lx + 32, ly + 17);
      text('Sombra (menos luz)', lx + 32, ly + 35);
      pop();
    }

    // --- Seeding helpers (vertical substrate auto-snap) ---

    /** Returns plantable substrate types for the active biome. */
    plantableSubstrates(biomeId = this.biomeId) {
      const S = CONFIG.SUBSTRATES;
      switch (biomeId) {
        case CONFIG.BIOMES.CORAL_REEF: return [S.REEF, S.ROCK];
        case CONFIG.BIOMES.ARID_CAVE: return [S.SAND, S.ROCK];
        case CONFIG.BIOMES.FOREST:
        default: return [S.SOIL];
      }
    }

    /**
     * Scans downward along the column at pixel `px` for the first unobstructed
     * plantable substrate surface. Returns spawn coordinates in PIXELS (cell
     * horizontal center, top edge of substrate cell) or null if none found.
     * @returns {{x:number, y:number, cx:number, cy:number} | null}
     */
    findPlantableSurface(px, fromPy = 0) {
      const cx = Math.floor(px / this.cell);
      if (cx < 0 || cx >= this.cols) return null;
      const plantable = this.plantableSubstrates(this.biomeId);
      const rockAnchors = plantable.includes(CONFIG.SUBSTRATES.ROCK);
      const startCy = Math.max(0, Math.floor(fromPy / this.cell));
      for (let cy = startCy; cy < this.rows; cy++) {
        const c = this.cells[this._idx(cx, cy)];
        if (!c) continue;
        if (c.isObstacle) {
          // Rock-anchoring biomes (coral/arid): anchor on the EXPOSED top of a rock
          // whose upper neighbor is open (AIR/WATER), so lichens/corals seed ON the
          // rock instead of being pushed to the substrate buried beneath it.
          if (rockAnchors && c.isAnchorable) {
            const above = cy > 0 ? this.cells[this._idx(cx, cy - 1)] : null;
            const openAbove = !above || !above.isObstacle;
            if (openAbove) {
              return { x: cx * this.cell + this.cell / 2, y: cy * this.cell + this.cell / 2, cx, cy };
            }
          }
          continue; // covered by obstacle: keep scanning down
        }
        if (plantable.includes(c.substrateType)) {
          // Anchor on the top edge of this substrate cell.
          return {
            x: cx * this.cell + this.cell / 2,
            y: cy * this.cell,
            cx,
            cy
          };
        }
      }
      return null;
    }

    /** Returns true if pixel (px, py) falls directly on a plantable cell. */
    isPlantablePixel(px, py) {
      const c = this.getCellAt(px, py);
      if (!c || c.isObstacle) return false;
      return this.plantableSubstrates(this.biomeId).includes(c.substrateType);
    }


    // --- Override serialization (diffs relative to biome default reset) ---
    exportOverrides() {
      const obstacles = [];
      const nutrients = [];
      const flows = [];
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (c.isObstacle) obstacles.push([x, y]);
          if (c.flowX !== 0 || c.flowY !== 0) flows.push([x, y, c.flowX, c.flowY]);
          // Saturated fertilizer pockets (deliberate user or experiment overrides).
          // Rounded to 2 decimals to keep URL hash payloads compact.
          if (c.nutrients >= 0.9 && !c.isObstacle) {
            nutrients.push([x, y, Math.round(c.nutrients * 100) / 100]);
          }
        }
      }
      return {
        biomeId: this.biomeId,
        obstacles,
        nutrients,
        flows,
        lightDir: [
          Math.round(this.lightDirX * 1000) / 1000,
          Math.round(this.lightDirY * 1000) / 1000
        ]
      };
    }

    importOverrides(data) {
      if (!data) return;
      if (data.biomeId && data.biomeId !== this.biomeId) this.reset(data.biomeId);
      (data.obstacles || []).forEach(([x, y]) => this.paintObstacle(x, y, true));
      (data.flows || []).forEach(([x, y, fx, fy]) => this.setFlowVector(x, y, fx, fy));
      (data.nutrients || []).forEach(([x, y, n]) => this.setNutrients(x, y, n));
      if (Array.isArray(data.lightDir) && data.lightDir.length === 2) {
        this.setLightDirection(data.lightDir[0], data.lightDir[1]);
      } else {
        this.recomputeLight();
      }
    }
  }

  global.EnvironmentGrid = EnvironmentGrid;
})(window);
