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
//   createSnapshot() -> read-only facade for plants:
//       { cols, rows, cell, biomeId, lightAngleDeg, incidentLight, windX, windY,
//         readCell(cx,cy), readAtPixel(px,py), readCanopyDensity(px,py) }
//   consumeNutrients(cx,cy,cost,biomeId) -> number (actually consumed, atomic)
//   addOpacity(x1,y1,x2,y2,opacity)   setLightDirection(dx,dy)
//   setLightAngleDeg(deg) / getLightAngleDeg()   (0 = East/sunrise, 90 = zenith, 180 = West/sunset)
//   setIncidentLight(v) / getIncidentLight()     (top-edge sun intensity, default 1.0)
//   setWindVector(wx,wy) / getWindVector()       (uniform atmospheric wind over AIR cells)
//   addNutrients(cx,cy,amount)        setFlowVector(cx,cy,fx,fy)
//   paintObstacle(cx,cy,value)        clearCanopyOpacity()   recomputeLight()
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
      // Nominal solar angle in degrees (0 East .. 90 zenith .. 180 West).
      this._lightAngleDeg = 90;
      // Incident sun intensity entering through the top edge (diurnal night < 1).
      this.incidentLight = 1.0;
      // Uniform atmospheric wind (felt by AIR cells in FOREST / ARID_CAVE).
      this.windX = 0.0;
      this.windY = 0.0;
      // Active weather profile ('normal' | 'rain' | 'drought' | 'marine').
      this.weatherProfile = 'normal';
      // Climate cloud/dust light attenuation (1 = none), composed with incidentLight.
      this._climateLightMod = 1;
      // Visual-only sky drawn ABOVE the 1440x600 world (logical px, see
      // sketch.js `_applySkyExtension`). Physics never reads it: the world is
      // drawn with translate(0, skyExtra), so this extra band lives at y < 0.
      this.skyExtra = 0;
      // Biome substrate types for the upper / lower bands (set by reset()).
      this._substrateTop = CONFIG.SUBSTRATES.AIR;
      this._substrateBottom = CONFIG.SUBSTRATES.SOIL;
      // Auxiliary buffer for double-buffered nutrient diffusion.
      this._nutrientBuffer = null;
      // Offscreen static terrain cache (invalidated on light/rock/fertilizer edits).
      this._terrainCache = null;
      this._dirtyTerrain = true;
      this._terrainTick = 0;
      this.reset(this.biomeId);
    }

    /**
     * Converts a normalized light direction (downward dy > 0) into the nominal
     * solar angle: the sun sits opposite to the propagation direction, so a ray
     * travelling West (dx < 0) comes from an Eastern (low-angle) sun.
     * @returns {number} Degrees in [0, 180].
     */
    static vectorToAngleDeg(dx, dy) {
      const deg = (Math.atan2(dy, -dx) * 180) / Math.PI;
      return Math.max(0, Math.min(180, deg));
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
        _fertilized: false,
        substrateType: substrateType
      };
    }

    /** Resets the grid for a specific biome. */
    reset(biomeId) {
      this.biomeId = biomeId || this.biomeId;
      this.weatherProfile = 'normal';
      this._climateLightMod = 1;
      const S = CONFIG.SUBSTRATES;
      const biome = global.Ecosystems?.getBiome?.(this.biomeId);
      const bottom = (biome && S[biome.substrateBottom]) || S.SOIL;
      const top = (biome && S[biome.substrateTop]) || S.AIR;
      this._substrateTop = top;
      this._substrateBottom = bottom;

      // Bottom band = substrate (last 12 rows); upper band = air or water.
      const soilStartRow = this.rows - 12;
      this.cells = new Array(this.cols * this.rows);
      this._nutrientBuffer = new Float32Array(this.cols * this.rows);
      // Live count of obstacle (rock) cells. A fresh grid has none; kept in sync
      // by paintObstacle(). Lets callers skip obstacle raycasts on open scenes.
      this._obstacleCount = 0;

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

    /** Sets the active atmospheric weather profile ('normal' | 'rain' | 'drought' | 'marine'). */
    setWeatherProfile(profile) {
      this.weatherProfile = profile === 'rain' || profile === 'drought' || profile === 'marine'
        ? profile
        : 'normal';
    }

    getWeatherProfile() {
      return this.weatherProfile || 'normal';
    }

    /**
     * Read-only snapshot facade for plants (never exposes the live grid).
     * Global sun/wind scalars are captured at creation time; cell reads return
     * fresh shallow copies. `windX`/`windY` are non-zero only on AIR cells.
     */
    createSnapshot() {
      const self = this;
      const lightAngleDeg = this._lightAngleDeg;
      const windX = this.windX;
      const windY = this.windY;
      const airType = CONFIG.SUBSTRATES.AIR;
      const canopyR = CONFIG.CANOPY_RADIUS_CELLS;
      const cols = this.cols;
      const rows = this.rows;
      const cellSize = this.cell;
      // Hot path (several calls per apex per tick): bounds check and copy are
      // inlined instead of going through inBounds/_idx.
      const copyCell = (cx, cy) => {
        if (cx < 0 || cx >= cols || cy < 0 || cy >= rows) return null;
        const c = self.cells[cy * cols + cx];
        const inAir = c.substrateType === airType && !c.isObstacle;
        return {
          light: c.light,
          nutrients: c.nutrients,
          opacity: c.opacity,
          lightDirX: c.lightDirX,
          lightDirY: c.lightDirY,
          flowX: c.flowX,
          flowY: c.flowY,
          windX: inAir ? windX : 0,
          windY: inAir ? windY : 0,
          lightAngleDeg,
          isObstacle: c.isObstacle,
          isAnchorable: c.isAnchorable,
          substrateType: c.substrateType
        };
      };
      return Object.freeze({
        cols: this.cols,
        rows: this.rows,
        cell: this.cell,
        biomeId: this.biomeId,
        lightAngleDeg,
        incidentLight: this.incidentLight,
        windX,
        windY,
        /** Reads a cell by grid coordinates; returns a shallow copy or null. */
        readCell(cx, cy) {
          return copyCell(cx, cy);
        },
        /** Same as readCell, addressed by canvas pixel coordinates. */
        readAtPixel(px, py) {
          return copyCell(Math.floor(px / cellSize), Math.floor(py / cellSize));
        },
        /** Zero-allocation scalar light lookup at pixel coordinates. */
        readLightAtPixel(px, py) {
          const cx = Math.floor(px / cellSize);
          const cy = Math.floor(py / cellSize);
          if (cx < 0 || cx >= cols || cy < 0 || cy >= rows) return 1;
          return self.cells[cy * cols + cx].light;
        },
        /**
         * Mean canopy `opacity` over a fixed (2R+1)^2 cell window centred on the
         * pixel (R = CONFIG.CANOPY_RADIUS_CELLS). Rocks are excluded so only plant
         * foliage counts. Constant cost: never iterates over plants.
         * @returns {number} Density in [0, 1]; 0 outside the grid.
         */
        readCanopyDensity(px, py) {
          const cx = Math.floor(px / self.cell);
          const cy = Math.floor(py / self.cell);
          if (!self.inBounds(cx, cy)) return 0;
          let sum = 0;
          let n = 0;
          for (let y = cy - canopyR; y <= cy + canopyR; y++) {
            for (let x = cx - canopyR; x <= cx + canopyR; x++) {
              if (!self.inBounds(x, y)) continue;
              const c = self.cells[self._idx(x, y)];
              if (c.isObstacle) continue;
              sum += c.opacity;
              n++;
            }
          }
          return n ? Math.min(1, sum / n) : 0;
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

    /** Adds nutrients clamped to [0..1]; mark as manually fertilized by default. */
    addNutrients(cx, cy, amount, markFertilized = true) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.min(1.0, c.nutrients + amount);
      if (amount > 0 && markFertilized) c._fertilized = true;
      if (amount > 0) this._dirtyTerrain = true;
    }

    /** Sets absolute nutrient value in [0..1] (used by experiments/import). */
    setNutrients(cx, cy, value) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.max(0, Math.min(1.0, value));
      c._fertilized = c.nutrients >= 0.9;
      this._dirtyTerrain = true;
    }

    /**
     * Paints (`value = true`) or erases (`value = false`) a rock in a cell.
     * Erasing restores the biome's original substrate for that row (AIR/WATER
     * above the surface, SOIL/SAND/REEF below) so the cell is plantable again.
     * Erasing a cell that holds no rock is a no-op (plant canopy opacity is kept).
     * The caller must invoke `recomputeLight()` after a batch of edits.
     * @returns {boolean} True if the cell changed.
     */
    paintObstacle(cx, cy, value = true) {
      if (!this.inBounds(cx, cy)) return false;
      const c = this.cells[this._idx(cx, cy)];
      if (!value) {
        if (!c.isObstacle) return false;
        const isSubstrate = cy >= this._surfaceRow();
        c.isObstacle = false;
        this._obstacleCount = Math.max(0, this._obstacleCount - 1);
        c.opacity = 0.0;
        c.substrateType = isSubstrate ? this._substrateBottom : this._substrateTop;
        c.isAnchorable = isSubstrate;
        if (c.substrateType === CONFIG.SUBSTRATES.WATER) this._adoptNeighborFlow(cx, cy);
        this._dirtyLight = true;
        return true;
      }
      const wasObstacle = c.isObstacle;
      c.isObstacle = true;
      c.opacity = 1.0;
      c.substrateType = CONFIG.SUBSTRATES.ROCK;
      if (!wasObstacle) this._obstacleCount += 1;
      // In coral reefs and arid caves, rock is anchorable (corals/lichens).
      const B = CONFIG.BIOMES;
      c.isAnchorable = this.biomeId === B.CORAL_REEF || this.biomeId === B.ARID_CAVE;
      this._dirtyLight = true;
      return true;
    }

    /**
     * Copies the marine current of the first open WATER 4-neighbor into a cell
     * (used when a rock is erased so the reopened cell joins the live current).
     */
    _adoptNeighborFlow(cx, cy) {
      const S = CONFIG.SUBSTRATES;
      const c = this.cells[this._idx(cx, cy)];
      const neigh = [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]];
      for (const [nx, ny] of neigh) {
        if (!this.inBounds(nx, ny)) continue;
        const n = this.cells[this._idx(nx, ny)];
        if (n.isObstacle || n.substrateType !== S.WATER) continue;
        c.flowX = n.flowX;
        c.flowY = n.flowY;
        return;
      }
    }

    /**
     * Resets plant-cast opacity on every non-rock cell to 0. Used by
     * SimulationEngine to rebuild the canopy field after pruning.
     */
    clearCanopyOpacity() {
      for (const c of this.cells) {
        if (!c.isObstacle) c.opacity = 0.0;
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

    /** Paints or erases a circular rock brush and recomputes shadows when changed. */
    paintObstacleCircle(cx, cy, paint = true, radius = 2) {
      let changed = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy <= radius * radius + 1) {
            if (this.paintObstacle(cx + dx, cy + dy, paint)) changed++;
          }
        }
      }
      if (paint || changed > 0) this.recomputeLight();
      return changed;
    }

    /** Applies radial soft-falloff fertilizer onto valid substrates. */
    applyFertilizerCircle(cx, cy, radius = 2) {
      const S = CONFIG.SUBSTRATES;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const d = Math.hypot(dx, dy);
          if (d > radius + 0.5) continue;
          const ix = cx + dx;
          const iy = cy + dy;
          if (!this.inBounds(ix, iy)) continue;
          const c = this.cells[this._idx(ix, iy)];
          if (!c || c.isObstacle) continue;
          if (c.substrateType === S.SOIL || c.substrateType === S.SAND || c.substrateType === S.WATER) {
            const falloff = Math.max(0, 1 - d / (radius + 1));
            this.addNutrients(ix, iy, 0.3 * falloff);
          }
        }
      }
    }

    /**
     * Enriches the whole WATER column (coral reef plankton upwelling): nutrients
     * rise through dissolved water without drawing rain or freezing the current.
     * @param {number} [amount] Nutrient bump per water cell.
     */
    applyFertilizerColumn(amount = 0.22) {
      const WATER = CONFIG.SUBSTRATES.WATER;
      for (let i = 0; i < this.cells.length; i++) {
        const c = this.cells[i];
        if (c && !c.isObstacle && c.substrateType === WATER) {
          this._addNutrientsIdx(i, amount);
        }
      }
    }

    /**
     * Infiltrates moisture/nutrients only under the central cave skylight
     * (the open vault gap in `_drawCaveVault()`, x in [SKYLIGHT_MIN, W-SKYLIGHT_MIN]).
     * Lateral SAND under the rock ceiling stays dry.
     * @param {number} [amount] Nutrient bump per sand cell in the lit band.
     */
    applyFertilizerSkylight(amount = 0.3) {
      const S = CONFIG.SUBSTRATES;
      const W = CONFIG.CANVAS_WIDTH;
      const margin = EnvironmentGrid.CAVE_SKYLIGHT_MARGIN;
      const xMinPx = margin;
      const xMaxPx = W - margin;
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const px = x * this.cell + this.cell * 0.5;
          if (px < xMinPx || px > xMaxPx) continue;
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          if (c.substrateType === S.SAND || c.substrateType === S.WATER) {
            this.addNutrients(x, y, amount);
          }
        }
      }
    }

    /** Low-level nutrient add by flat cell index (bounds already guaranteed). */
    _addNutrientsIdx(i, amount) {
      const c = this.cells[i];
      if (!c || c.isObstacle) return;
      const n = c.nutrients + amount;
      c.nutrients = n > 1 ? 1 : (n < 0 ? 0 : n);
    }

    /** Applies uniform marine current (vx, vy) to all WATER cells. */
    setAllWaterFlow(vx, vy) {
      const WATER = CONFIG.SUBSTRATES.WATER;
      for (let i = 0; i < this.cells.length; i++) {
        const c = this.cells[i];
        if (c && c.substrateType === WATER) {
          c.flowX = vx;
          c.flowY = vy;
        }
      }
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
      // Keep angular telemetry in sync for every caller (VECTOR brush, import, experiments).
      this._lightAngleDeg = EnvironmentGrid.vectorToAngleDeg(nx, ny);
      for (const c of this.cells) {
        c.lightDirX = nx;
        c.lightDirY = ny;
      }
      this._dirtyLight = true;
      this.recomputeLight();
    }

    /**
     * Sets the sun by nominal angle: 0 = East (sunrise, sun on the right edge),
     * 90 = overhead zenith, 180 = West (sunset, sun on the left edge).
     * The ray direction is the unit vector (-cos θ, sin θ) with its downward
     * component floored at 0.15 (≈ 8.6° above either horizon) so the
     * top-to-bottom sweep in `recomputeLight()` stays valid; the nominal angle
     * returned by `getLightAngleDeg()` is still the requested one. Recomputes
     * the light map immediately.
     * @param {number} deg Angle in degrees, clamped to [0, 180]. Non-finite values are ignored.
     * @returns {number} The applied angle.
     */
    setLightAngleDeg(deg) {
      const n = Number(deg);
      if (!Number.isFinite(n)) return this._lightAngleDeg;
      const clamped = Math.max(0, Math.min(180, n));
      const rad = (clamped * Math.PI) / 180;
      const dy = Math.max(0.15, Math.sin(rad));
      let dx = -Math.sign(Math.cos(rad)) * Math.sqrt(Math.max(0, 1 - dy * dy));
      if (Math.abs(dx) < 1e-9) dx = 0;
      this.setLightDirection(dx, dy);
      this._lightAngleDeg = clamped;
      return clamped;
    }

    /** @returns {number} Current nominal sun angle in degrees [0, 180]. */
    getLightAngleDeg() {
      return this._lightAngleDeg;
    }

    /**
     * Sets the incident sun intensity entering the top edge (used by the
     * diurnal cycle for twilight/night). Does NOT recompute light; callers
     * batch it with `setLightAngleDeg` / `recomputeLight`.
     * @param {number} v Intensity clamped to [0, 1].
     */
    setIncidentLight(v) {
      const n = Number(v);
      if (!Number.isFinite(n)) return;
      const next = Math.max(0, Math.min(1, n));
      if (next === this.incidentLight) return;
      this.incidentLight = next;
      this._dirtyLight = true;
    }

    /** @returns {number} Incident sun intensity in [0, 1]. */
    getIncidentLight() {
      return this.incidentLight;
    }

    /**
     * Sets the climate-driven atmospheric light attenuation (cloud cover, dust
     * haze). Composes multiplicatively with the diurnal `incidentLight` inside
     * `recomputeLight()` so the Ecological Scanner [H] reflects both at once.
     * @param {number} scale Multiplier in [0, 1]; 1 = no attenuation.
     */
    setClimateLightMod(scale) {
      const n = Number(scale);
      if (!Number.isFinite(n)) return;
      const next = Math.max(0, Math.min(1, n));
      if (next === this._climateLightMod) return;
      this._climateLightMod = next;
      this._dirtyLight = true;
      this.recomputeLight();
    }

    /** @returns {number} Current climate light modifier in [0, 1]. */
    getClimateLightMod() {
      return this._climateLightMod == null ? 1 : this._climateLightMod;
    }

    /**
     * Sets a uniform atmospheric wind vector, exposed on AIR cells through
     * snapshots (`windX`, `windY`). Marine biomes keep using per-cell `flowX/flowY`.
     * @param {number} wx Horizontal component, clamped to [-1, 1].
     * @param {number} wy Vertical component, clamped to [-1, 1].
     */
    setWindVector(wx, wy) {
      const x = Number(wx);
      const y = Number(wy);
      this.windX = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
      this.windY = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
    }

    /** @returns {{ windX: number, windY: number }} */
    getWindVector() {
      return { windX: this.windX, windY: this.windY };
    }

    /** @returns {boolean} True if the grid currently holds at least one rock cell. */
    hasObstacles() {
      return this._obstacleCount > 0;
    }

    /**
     * Accumulates opacity along a segment via Bresenham cell rasterization.
     * Called by SimulationEngine after accepting shoot segments; marks light dirty.
     */
    addOpacity(x1, y1, x2, y2, opacity) {
      // Same cell walk as _rasterCells(), inlined to avoid per-segment allocations.
      const cols = this.cols;
      const rows = this.rows;
      let cx = Math.floor(x1 / this.cell);
      let cy = Math.floor(y1 / this.cell);
      const ex = Math.floor(x2 / this.cell);
      const ey = Math.floor(y2 / this.cell);
      const dx = Math.abs(ex - cx);
      const dy = Math.abs(ey - cy);
      const sx = cx < ex ? 1 : -1;
      const sy = cy < ey ? 1 : -1;
      let err = dx - dy;
      let guard = 0;
      while (guard++ < 1000) {
        if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) {
          const c = this.cells[cy * cols + cx];
          const next = c.opacity + opacity;
          c.opacity = next < 1.0 ? next : 1.0;
        }
        if (cx === ex && cy === ey) break;
        const e2 = 2 * err;
        if (e2 > -dy) { err -= dy; cx += sx; }
        if (e2 < dx) { err += dx; cy += sy; }
      }
      this._dirtyLight = true;
    }

    /**
     * Directional light sweep along (lightDirX, lightDirY).
     *
     * Incident intensity (`incidentLight`, 1.0 by day) enters through the top edge and propagates row by row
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
      // Diurnal intensity (1.0 unless the solar cycle is in twilight/night),
      // further attenuated by climate cloud cover / dust haze (lightMod).
      const incident = this.incidentLight * this.getClimateLightMod();
      const cells = this.cells;

      // The upstream sample columns depend only on x (constant slope), so they
      // are computed once per sweep with the same edge clamping as _lightAt /
      // _opacityAt (bit-identical results, no per-cell helper calls).
      if (!this._rayColA || this._rayColA.length !== cols) {
        this._rayColA = new Int32Array(cols);
        this._rayColB = new Int32Array(cols);
        this._rayFrac = new Float64Array(cols);
      }
      const colA = this._rayColA;
      const colB = this._rayColB;
      const fracs = this._rayFrac;
      const clampCol = (cx) => (cx < 0 ? 0 : (cx >= cols ? cols - 1 : cx));
      for (let x = 0; x < cols; x++) {
        // Upstream ray position: one row above, shifted by -slope in X.
        const srcXf = x - slope;
        const x0 = Math.floor(srcXf);
        fracs[x] = srcXf - x0;
        colA[x] = clampCol(x0);
        colB[x] = clampCol(x0 + 1);
      }

      // Direct ray light is kept in its own field so the understory skylight added
      // below never feeds back into the ray propagated to the next row.
      const n = cols * rows;
      if (!this._direct || this._direct.length !== n) this._direct = new Float64Array(n);
      if (!this._coverAbove || this._coverAbove.length !== cols) this._coverAbove = new Float64Array(cols);
      const direct = this._direct;
      const cover = this._coverAbove;
      cover.fill(0);
      const UL = CONFIG.UNDERSTORY_LIGHT || {};
      const skyDiffuse = (UL.DIFFUSE || 0) * incident;
      const skyK = UL.EXTINCTION ?? 0.12;
      const rockCover = UL.ROCK_COVER ?? 10;
      const surfRow = this._surfaceRow();
      const bandTop = surfRow - (UL.BAND_CELLS ?? 14);

      for (let y = 0; y < rows; y++) {
        const rowBase = y * cols;
        const upBase = rowBase - cols;
        const inBand = skyDiffuse > 0 && y >= bandTop && y <= surfRow; // incl. the surface row where seeds sit
        for (let x = 0; x < cols; x++) {
          const i = rowBase + x;
          const c = cells[i];
          let d;
          if (y === 0) {
            // Top boundary: full incident light unless blocked by an obstacle.
            d = c.isObstacle ? 0 : incident;
          } else {
            const frac = fracs[x];
            const a = upBase + colA[x];
            const b = upBase + colB[x];
            const incoming = direct[a] * (1 - frac) + direct[b] * frac;

            // Attenuation from upstream cell opacity (shadow cast by branches/rocks above).
            const cA = cells[a];
            const cB = cells[b];
            const oA = cA.isObstacle ? 1.0 : cA.opacity;
            const oB = cB.isObstacle ? 1.0 : cB.opacity;
            const occlusion = oA * (1 - frac) + oB * frac;

            d = incoming * (1.0 - (occlusion < 1.0 ? occlusion : 1.0));
            // Solid obstacle cells block all light.
            if (c.isObstacle) d = 0;
            // Anchorable substrate strongly attenuates residual light.
            else if (c.isAnchorable) d *= 0.6;
          }
          direct[i] = d;

          // Understory skylight: dimmed by everything stacked above in this column.
          let L = d;
          // Substrate only gets it on its exposed top row, where seeds sit.
          if (inBand && !c.isObstacle && (!c.isAnchorable || y === surfRow)) {
            L += skyDiffuse * Math.exp(-skyK * cover[x]);
          }
          cover[x] += c.isObstacle ? rockCover : c.opacity;

          c.light = L < 0 ? 0 : (L > 1 ? 1 : L);
        }
      }
      this._dirtyLight = false;
      this._dirtyTerrain = true;
    }

    /** Returns cell light with boundary clamping (above top edge => incident sun light). */
    _lightAt(cx, cy) {
      if (cx < 0) cx = 0;
      else if (cx >= this.cols) cx = this.cols - 1;
      if (cy < 0) return this.incidentLight;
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
      const SOIL = S.SOIL;
      const SAND = S.SAND;
      const WATER = S.WATER;
      const cells = this.cells;
      const total = cols * rows;

      // Diffusion coefficient (fraction blended toward 4-neighbor average).
      const diff = Math.min(0.5, 0.25 * dt * 4);

      // (0) Medium codes (same rule as _sameMedium): -1 rock, 0 air (never
      // diffuses), 1 water, 2 anchorable substrate. Two cells exchange
      // nutrients only when their codes are equal and non-zero.
      if (!this._mediumBuffer || this._mediumBuffer.length !== total) {
        this._mediumBuffer = new Int8Array(total);
      }
      const med = this._mediumBuffer;
      for (let i = 0; i < total; i++) {
        const c = cells[i];
        med[i] = c.isObstacle ? -1 : (c.substrateType === WATER ? 1 : (c.isAnchorable ? 2 : 0));
      }

      // (1) Diffusion pass: read from cells, write into buffer.
      for (let y = 0; y < rows; y++) {
        const rowBase = y * cols;
        for (let x = 0; x < cols; x++) {
          const i = rowBase + x;
          const c = cells[i];
          const m = med[i];
          // Obstacles do not diffuse nutrients.
          if (m === -1) { buf[i] = c.nutrients; continue; }

          const here = c.nutrients;
          let sum = 0;
          let count = 0;
          // von Neumann 4-neighborhood (left, right, up, down — fixed summation
          // order); only diffuse across non-obstacle cells sharing the same medium.
          if (m !== 0) {
            if (x > 0 && med[i - 1] === m) { sum += cells[i - 1].nutrients; count++; }
            if (x < cols - 1 && med[i + 1] === m) { sum += cells[i + 1].nutrients; count++; }
            if (y > 0 && med[i - cols] === m) { sum += cells[i - cols].nutrients; count++; }
            if (y < rows - 1 && med[i + cols] === m) { sum += cells[i + cols].nutrients; count++; }
          }
          const avg = count ? sum / count : here;
          buf[i] = here + (avg - here) * diff;
        }
      }

      // (2) Buffer swap + substrate regeneration toward target equilibrium.
      const weather = this.weatherProfile || 'normal';
      const soilFactor = weather === 'rain' ? 1.6 : (weather === 'drought' ? 0.45 : (weather === 'marine' ? 1.1 : 1));
      const sandFactor = weather === 'rain' ? 1.5 : (weather === 'drought' ? 0.35 : 1);
      const waterFactor = weather === 'marine' ? 1.35 : (weather === 'rain' ? 1.1 : 1);
      this._lastNutrientTarget = target;
      const regenSoil = 0.03 * dt * target * soilFactor;
      const regenSand = 0.006 * dt * target * sandFactor;
      const regenWater = 0.05 * dt * target * waterFactor; // marine current nutrient replenishment
      const hypot = Math.hypot; // local alias: avoids repeated global lookups in the hot loop
      for (let y = 0; y < rows; y++) {
        const rowBase = y * cols;
        for (let x = 0; x < cols; x++) {
          const i = rowBase + x;
          const c = cells[i];
          let n = buf[i];
          if (!c.isObstacle) {
            if (c.substrateType === SOIL) {
              if (n < target) n = Math.min(target, n + regenSoil);
            } else if (c.substrateType === SAND) {
              if (n < target) n = Math.min(target, n + regenSand);
            } else if (c.substrateType === WATER) {
              // Marine current renews dissolved nutrients proportionally to flow magnitude.
              const mag = hypot(c.flowX, c.flowY);
              const flowMag = mag < 1 ? mag : 1;
              if (n < target) n = Math.min(target, n + regenWater * (0.3 + 0.7 * flowMag));
            }
          }
          c.nutrients = n < 0 ? 0 : (n > 1.0 ? 1.0 : n);
        }
      }
      this._terrainTick = (this._terrainTick || 0) + 1;
      if (this._terrainTick % 8 === 0) this._dirtyTerrain = true;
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

    // --- Terrain rendering (layered atmospheric cross-sections, cached offscreen) ---
    /**
     * Sets the height (logical px) of the visual sky band drawn above the
     * world so the terrarium fills any screen proportion. Purely visual.
     * @param {number} px
     */
    setSkyExtension(px) {
      const v = Math.max(0, Math.round(Number(px) || 0));
      if (v === this.skyExtra) return;
      this.skyExtra = v;
      this._dirtyTerrain = true;
    }

    drawTerrain() {
      const B = CONFIG.BIOMES;
      const canCache =
        typeof drawingContext !== 'undefined' &&
        drawingContext &&
        drawingContext.canvas &&
        typeof document !== 'undefined' &&
        typeof document.createElement === 'function';

      if (canCache) {
        const src = drawingContext.canvas;
        if (!this._terrainCache) {
          this._terrainCache = document.createElement('canvas');
        }
        const cache = this._terrainCache;
        if (this._dirtyTerrain || cache.width !== src.width || cache.height !== src.height) {
          this._drawTerrainStatic();
          if (cache.width !== src.width) cache.width = src.width;
          if (cache.height !== src.height) cache.height = src.height;
          const ctx = cache.getContext && cache.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, cache.width, cache.height);
            ctx.drawImage(src, 0, 0);
            this._dirtyTerrain = false;
          }
        } else {
          drawingContext.save();
          drawingContext.setTransform(1, 0, 0, 1, 0, 0);
          drawingContext.drawImage(cache, 0, 0);
          drawingContext.restore();
        }
      } else {
        this._drawTerrainStatic();
      }

      // Per-frame animated atmospheric overlays (never baked into static cache).
      const surfaceY = this._surfaceRow() * this.cell;
      if (this.biomeId === B.FOREST) {
        this._drawClouds();
      } else if (this.biomeId === B.CORAL_REEF) {
        this._drawCurrentStreaks(surfaceY);
      }
      this._drawWeatherOverlay(surfaceY);
    }

    /**
     * Renders deterministic (zero Math.random) per-frame visual weather cues
     * for 'rain', 'drought', and 'marine' so climate presets are immediately
     * legible across sky, horizon, and wind streaks.
     */
    _drawWeatherOverlay(surfaceY) {
      const weather = this.weatherProfile || 'normal';
      if (weather === 'normal') return;
      const W = CONFIG.CANVAS_WIDTH;
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const isReef = this.biomeId === CONFIG.BIOMES.CORAL_REEF;
      const E = this.skyExtra || 0; // sky band above the world

      noStroke();
      if (weather === 'rain') {
        fill(71, 96, 132, isReef ? 28 : 48);
        rect(0, -E, W, surfaceY + E);
        if (isReef) {
          fill(165, 243, 252, 28);
          rect(0, 0, W, 18);
          return;
        }
        fill(56, 189, 248, 24);
        rect(0, surfaceY, W, 12);
        stroke(186, 230, 253, 125);
        strokeWeight(1.5);
        const windDx = this.windX * 10;
        for (let i = 0; i < 42; i++) {
          const h = this._cellHash(i, 7, 13);
          const rx = (((h * W + fc * (this.windX * 3.5 + 0.5)) % W) + W) % W;
          const ry = -E + (i * 53 + fc * 7.5) % Math.max(20, surfaceY + E - 10);
          line(rx, ry, rx + windDx, Math.min(surfaceY, ry + 11));
        }
        noStroke();
      } else if (weather === 'drought') {
        fill(245, 158, 11, isReef ? 18 : 30);
        rect(0, -E, W, surfaceY + E);
        if (!isReef) {
          fill(180, 83, 9, 34);
          rect(0, surfaceY, W, 12);
          stroke(253, 224, 71, 80);
          strokeWeight(1.2);
          const vx = Math.abs(this.windX) > 0.05 ? this.windX * 2.4 : -1.2;
          for (let i = 0; i < 18; i++) {
            const h = this._cellHash(i, 19, 37);
            const sx = (((h * W + fc * vx) % W) + W) % W;
            const sy = surfaceY - 12 - (i * 19) % 130;
            line(sx, sy, sx + (vx >= 0 ? 18 : -18), sy);
          }
          noStroke();
        }
      } else if (weather === 'marine') {
        fill(56, 189, 248, 22);
        rect(0, -E, W, surfaceY + E);
        if (isReef) {
          fill(165, 243, 252, 24);
          rect(0, 0, W, 22);
          return;
        }
        stroke(224, 247, 255, 105);
        strokeWeight(1.5);
        const vx = Math.abs(this.windX) > 0.05 ? this.windX * 4.2 : 3.2;
        const dir = vx >= 0 ? 1 : -1;
        for (let i = 0; i < 20; i++) {
          const h = this._cellHash(i, 23, 53);
          const sx = (((h * W + fc * vx) % W) + W) % W;
          const sy = 28 + ((i * 37) % Math.max(40, surfaceY - 60));
          line(sx, sy, sx + dir * 26, sy + this.windY * 8);
        }
        noStroke();
      }
    }

    _drawTerrainStatic() {
      const B = CONFIG.BIOMES;
      this._drawSkyExtension();
      switch (this.biomeId) {
        case B.CORAL_REEF: this._drawReef(); break;
        case B.ARID_CAVE: this._drawArid(); break;
        case B.FOREST:
        default: this._drawForest(); break;
      }
      this._drawNightVeil();
      this._drawObstacles();
      // Subtle atmospheric shadow veil + organic fertilizer pockets visible even
      // without enabling the Heatmap (deterministic, flicker-free, cheap).
      this._drawAmbientShadows();
      this._drawFertilizerPockets();
      this._drawSurfaceLine();
      if (this.biomeId === B.FOREST) {
        this._drawGrassTufts(this._surfaceRow() * this.cell);
      }
    }

    /**
     * Visual sky band above the world (y in [-skyExtra, 0)), continuing each
     * biome's backdrop upward: deeper blue sky (forest), brighter water near
     * the surface (reef), open amber skylight framed by rock walls (cave).
     */
    _drawSkyExtension() {
      const E = this.skyExtra || 0;
      if (E <= 0) return;
      const W = CONFIG.CANVAS_WIDTH;
      const B = CONFIG.BIOMES;
      const stepped = (zenith, top) => {
        const bands = Math.max(6, Math.ceil(E / 26));
        const stepH = Math.ceil(E / bands);
        noStroke();
        for (let i = 0; i < bands; i++) {
          const u = bands > 1 ? i / (bands - 1) : 1;
          fill(
            Math.round(zenith[0] + (top[0] - zenith[0]) * u),
            Math.round(zenith[1] + (top[1] - zenith[1]) * u),
            Math.round(zenith[2] + (top[2] - zenith[2]) * u)
          );
          const yy = -E + i * stepH;
          rect(0, yy, W, Math.min(stepH + 1, -yy));
        }
      };
      if (this.biomeId === B.CORAL_REEF) {
        stepped([224, 252, 255], [165, 243, 252]);
        return;
      }
      if (this.biomeId === B.ARID_CAVE) {
        stepped([255, 251, 235], [254, 243, 199]);
        // Rock walls rising from the vault shoulders, funnelling the skylight.
        const spread = E * 0.35;
        noStroke();
        fill(120, 92, 68);
        quad(0, -E, 290 + spread, -E, 290, 0, 0, 0);
        quad(W - 290 - spread, -E, W, -E, W, 0, W - 290, 0);
        fill(87, 65, 47);
        quad(0, -E, 220 + spread * 0.8, -E, 220, 0, 0, 0);
        quad(W - 220 - spread * 0.8, -E, W, -E, W, 0, W - 220, 0);
        return;
      }
      stepped([96, 165, 250], [147, 213, 253]);
    }

    /**
     * Twilight/night tint over the backdrop, proportional to `1 - incidentLight`
     * and capped at alpha 72 so terrain stays readable. No-op at full daylight.
     */
    _drawNightVeil() {
      const dim = 1 - this.incidentLight;
      if (dim <= 0.01) return;
      noStroke();
      fill(30, 27, 75, Math.min(72, Math.floor(dim * 110)));
      const E = this.skyExtra || 0;
      rect(0, -E, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT + E);
    }

    /**
     * Renders a subtle cool shadow veil over AIR/WATER and topsoil cells where
     * trees or rocks attenuate incident light (`light < 0.72`), making canopy
     * shade competition and sun rotation immediately legible without Heatmap.
     */
    _drawAmbientShadows() {
      const cell = this.cell;
      const maxRow = Math.min(this.rows, this._surfaceRow() + 2);
      noStroke();
      // Continue the open-sky shading (e.g. at night) up through row 0 and the
      // visual sky band, using each column's top air cell, so no seam appears.
      const E = this.skyExtra || 0;
      if (E > 0 && this.rows > 1) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, 1)];
          if (!c || c.isObstacle) continue;
          const shade = 0.74 - c.light;
          if (shade <= 0.04) continue;
          fill(15, 23, 42, Math.min(48, Math.floor(shade * 72)));
          rect(x * cell, -E, cell, E + cell);
        }
      }
      for (let y = 1; y < maxRow; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const shade = y >= this._surfaceRow() ? (0.58 - c.light) : (0.74 - c.light);
          if (shade <= 0.04) continue;
          const alpha = Math.min(48, Math.floor(shade * 72));
          fill(15, 23, 42, alpha);
          rect(x * cell, y * cell, cell, cell);
        }
      }
    }

    /**
     * Highlights nutrient-enriched pockets (`>= 0.72`) with soft organic patches
     * and deterministic mineral/humus granules in SOIL/SAND (or cyan plankton
     * shimmer in WATER) so fertilization is clearly visible without Heatmap.
     */
    _drawFertilizerPockets() {
      const S = CONFIG.SUBSTRATES;
      const cell = this.cell;
      const target = this._lastNutrientTarget ?? 0.7;
      noStroke();
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          if (c.substrateType === S.WATER) {
            if (!c._fertilized && c.nutrients < Math.max(0.55, target + 0.08)) continue;
            if (c.nutrients < 0.45) continue;
            const a = Math.min(70, Math.floor((c.nutrients - 0.45) * 130));
            fill(165, 243, 252, a);
            rect(x * cell, y * cell, cell, cell);
            continue;
          }
          if (c.substrateType !== S.SOIL && c.substrateType !== S.SAND) continue;
          if (c.nutrients < 0.72) continue;
          if (!c._fertilized && c.nutrients <= target + 0.06) continue;
          const strength = Math.min(1, (c.nutrients - 0.72) / 0.28);
          fill(187, 247, 208, Math.floor(32 + strength * 68));
          rect(x * cell + 1, y * cell + 1, cell - 2, cell - 2, 2);
          const h = this._cellHash(x, y, 79);
          if (h > 0.45) {
            fill(74, 222, 128, Math.floor(90 + strength * 110));
            rect(x * cell + ((h * 29) % 6) + 2, y * cell + ((h * 53) % 6) + 2, 2, 2);
          }
        }
      }
    }

    /** Helper: stepped horizontal gradient bands (fast pixel-art sky/water). */
    _drawGradientBands(y0, y1, rgbTop, rgbMid, rgbBot, bands = 20) {
      const totalH = y1 - y0;
      const stepH = Math.ceil(totalH / bands);
      noStroke();
      for (let i = 0; i < bands; i++) {
        const t = i / Math.max(1, bands - 1);
        const a = t < 0.5 ? rgbTop : rgbMid;
        const b = t < 0.5 ? rgbMid : rgbBot;
        const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
        const r = Math.round(a[0] + (b[0] - a[0]) * u);
        const g = Math.round(a[1] + (b[1] - a[1]) * u);
        const bl = Math.round(a[2] + (b[2] - a[2]) * u);
        const yy = y0 + i * stepH;
        const hh = Math.min(stepH + 1, y1 - yy);
        if (hh <= 0) break;
        fill(r, g, bl);
        rect(0, yy, CONFIG.CANVAS_WIDTH, hh);
      }
    }

    /**
     * Draws soft diagonal sunbeams in the sky aligned with `(lightDirX, lightDirY)`.
     * Dragging the VECTOR brush rotates the sun and beams follow immediately.
     */
    _drawSunBeams(surfaceY, alpha = 30) {
      const W = CONFIG.CANVAS_WIDTH;
      const E = this.skyExtra || 0;
      const slope = this.lightDirX / (this.lightDirY || 1);
      const beamW = 52;
      const gap = W / 4;
      noStroke();
      fill(255, 248, 198, alpha);
      for (let i = 0; i < 4; i++) {
        const topX = gap * i + gap * 0.42 - slope * 90;
        const dxBottom = slope * surfaceY;
        const bx = topX - slope * E; // same line, extended up into the sky band
        const bxB = topX + dxBottom;
        quad(bx, -E, bx + beamW, -E, bxB + beamW * 1.25, surfaceY, bxB, surfaceY);
      }
    }

    /**
     * Draws smoothly drifting marine current streaks across the water column
     * oriented with `(flowX, flowY)`. Deterministic phase (zero Math.random()).
     */
    _drawCurrentStreaks(surfaceY) {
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
      fx /= n;
      fy /= n;
      const mag = Math.hypot(fx, fy);
      if (mag < 0.01) return;
      const ux = fx / mag;
      const uy = fy / mag;
      const len = 34 + Math.min(26, mag * 28);
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const phase = (fc * (0.4 + mag * 1.1)) % 140;

      strokeWeight(2);
      for (let row = 0, gy = 48; gy < surfaceY - 28; gy += 62, row++) {
        for (let gx = -80; gx < CONFIG.CANVAS_WIDTH + 80; gx += 140) {
          const ox = ((row * 47) % 70);
          const sx = gx + ox + ux * phase;
          const sy = gy + ((gx * 13) % 19) + uy * phase * 0.35;
          if (sy < 12 || sy > surfaceY - 14) continue;
          stroke(224, 247, 255, 68);
          line(sx, sy, sx + ux * len, sy + uy * len);
          stroke(255, 255, 255, 110);
          line(sx + ux * len * 0.55, sy + uy * len * 0.55, sx + ux * len, sy + uy * len);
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

    /** Draws obstacle cells (rocks) with layered pixel-art facets and outlines. */
    _drawObstacles() {
      const cell = this.cell;
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c.isObstacle) continue;
          const h = this._cellHash(x, y, 31);
          const shade = h > 0.66 ? 138 : (h < 0.33 ? 104 : 120);
          stroke(26, 26, 26);
          strokeWeight(1);
          fill(shade, shade - 4, shade - 10);
          rect(x * cell, y * cell, cell, cell);
          // Top highlight bevel if cell above is open space.
          const above = y > 0 ? this.cells[this._idx(x, y - 1)] : null;
          if (!above || !above.isObstacle) {
            noStroke();
            fill(214, 211, 209, 170);
            rect(x * cell + 1, y * cell + 1, cell - 2, 2);
          }
        }
      }
      noStroke();
    }

    // ------------------------------------------------------------------
    // FOREST: stepped sky gradient + distant hills/treeline + sunbeams + grass tufts
    // ------------------------------------------------------------------
    _drawForest() {
      const surfaceY = this._surfaceRow() * this.cell;
      // Soft atmospheric sky gradient: sky blue -> pale cyan -> warm mist horizon.
      this._drawGradientBands(0, surfaceY, [147, 213, 253], [198, 236, 255], [222, 247, 232], 18);

      // Soft sun disc tracking `-lightDirX` near the upper sky.
      const sunX = CONFIG.CANVAS_WIDTH * 0.5 - this.lightDirX * 320;
      const sunY = 68 - (this.skyExtra || 0) * 0.55; // rises into the sky band
      noStroke();
      fill(254, 249, 195, 130);
      circle(sunX, sunY, 92);
      fill(253, 224, 71, 150);
      circle(sunX, sunY, 54);

      this._drawForestHorizon(surfaceY);
      this._drawSunBeams(surfaceY, 28);

      // Rich turf band + layered forest loam below y = 480.
      noStroke();
      fill(34, 166, 92);
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 12);
      stroke(26, 26, 26);
      strokeWeight(2);
      line(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, surfaceY + 12);
      noStroke();
      fill(124, 65, 26);
      rect(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, 34);
      fill(102, 52, 20);
      rect(0, surfaceY + 46, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 46);
      this._drawSoilDetail(surfaceY);
    }

    /** Pale blue-green distant rolling hills & pixel-art treeline silhouette. */
    /**
     * Horizontal scale for decorative backdrop layouts authored on the original
     * 960 px-wide world, so hills/reefs/dunes span any CONFIG.CANVAS_WIDTH.
     * Purely visual: physics obstacles are never derived from these shapes.
     */
    _decorScaleX() {
      return CONFIG.CANVAS_WIDTH / 960;
    }

    _drawForestHorizon(surfaceY) {
      const W = CONFIG.CANVAS_WIDTH;
      const k = this._decorScaleX();
      noStroke();
      // Far misty ridge (#b5dfd6).
      fill(176, 221, 212);
      const farHills = [
        [0, 74, 240], [180, 92, 280], [410, 68, 250], [610, 88, 260], [810, 72, 220]
      ];
      for (const [hx, hh, hw] of farHills) {
        ellipse((hx + hw * 0.5) * k, surfaceY, hw * 1.25 * k, hh * 2);
      }

      // Closer blue-green forested ridge (#8cc9b5) + pixel conifer silhouettes.
      fill(140, 201, 181);
      const nearHills = [
        [-30, 48, 230], [160, 56, 240], [360, 42, 220], [540, 58, 250], [750, 46, 250]
      ];
      for (const [hx, hh, hw] of nearHills) {
        ellipse((hx + hw * 0.5) * k, surfaceY, hw * 1.2 * k, hh * 1.9);
      }

      // Stepped distant treeline silhouettes along horizon.
      fill(112, 179, 156);
      for (let x = 12; x < W; x += 28) {
        const h = this._cellHash(x, 3, 61);
        if (h < 0.25) continue;
        const th = 16 + Math.floor(h * 24);
        triangle(x, surfaceY, x + 14, surfaceY, x + 7, surfaceY - th);
        triangle(x + 2, surfaceY - th * 0.45, x + 12, surfaceY - th * 0.45, x + 7, surfaceY - th - 7);
      }
    }

    /** Deterministic pixel-art grass blades rising above the surface line (`y = 480`). */
    _drawGrassTufts(surfaceY) {
      noStroke();
      for (let cx = 0; cx < this.cols; cx++) {
        const cAbove = this.cells[this._idx(cx, this._surfaceRow() - 1)];
        const cSoil = this.cells[this._idx(cx, this._surfaceRow())];
        if ((cAbove && cAbove.isObstacle) || (cSoil && cSoil.isObstacle)) continue;
        const h = this._cellHash(cx, 0, 91);
        if (h < 0.32) continue;
        const bx = cx * this.cell + 2;
        const bh = 4 + Math.floor(h * 5);
        fill(22, 101, 52);
        rect(bx, surfaceY - bh, 2, bh);
        fill(74, 222, 128);
        rect(bx + 3, surfaceY - bh + 1, 2, Math.max(2, bh - 1));
        if (h > 0.72) {
          fill(34, 197, 94);
          rect(bx + 6, surfaceY - bh + 2, 2, Math.max(2, bh - 2));
        }
      }
    }

    /** Deterministic pebbles and organic specks in forest soil (below grass strip). */
    _drawSoilDetail() {
      const cell = this.cell;
      const startRow = this._surfaceRow() + 2;
      noStroke();
      for (let y = startRow; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 11);
          if (h < 0.14) {
            fill(82, 43, 14);
            const px = x * cell + ((h * 10) % (cell - 4));
            const py = y * cell + ((h * 37) % (cell - 4));
            rect(px, py, 4, 3);
          } else if (h > 0.90) {
            fill(161, 98, 7);
            const px = x * cell + ((h * 53) % (cell - 2));
            const py = y * cell + ((h * 19) % (cell - 2));
            rect(px, py, 2, 2);
          }
        }
      }
    }

    /** Decorative slow-drifting pixel-art clouds modulated by wind & weather. */
    _drawClouds() {
      const weather = this.weatherProfile || 'normal';
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const drift = Math.abs(this.windX) > 0.05 ? this.windX * 1.4 : 0.15;
      const t = fc * drift;
      const clouds = weather === 'rain'
        ? [
          { x: 90, y: 54, s: 18 },
          { x: 260, y: 92, s: 20 },
          { x: 440, y: 60, s: 19 },
          { x: 630, y: 98, s: 17 },
          { x: 790, y: 50, s: 18 },
          { x: 910, y: 112, s: 15 }
        ]
        : (weather === 'drought'
          ? [{ x: 320, y: 74, s: 12 }]
          : [
            { x: 120, y: 64, s: 15 },
            { x: 420, y: 108, s: 18 },
            { x: 690, y: 54, s: 14 },
            { x: 860, y: 136, s: 12 }
          ]);
      const k = this._decorScaleX();
      const span = CONFIG.CANVAS_WIDTH + 140;
      const lift = (this.skyExtra || 0) * 0.45; // keep clouds in the upper sky
      for (const cl of clouds) {
        const cx = (((cl.x * k + t) % span) + span) % span - 70;
        this._pixelCloud(cx, cl.y - lift, cl.s, weather);
      }
    }

    /** Stepped pixel-art cloud: shifts between crisp white, rain slate, and drought wisp. */
    _pixelCloud(x, y, s, weather = 'normal') {
      noStroke();
      if (weather === 'rain') {
        fill(100, 116, 139, 210);
        rect(x, y + s * 0.6, s * 3.2, s * 0.85);
        fill(148, 163, 184, 235);
      } else if (weather === 'drought') {
        fill(254, 240, 138, 95);
        rect(x, y + s * 0.6, s * 3, s * 0.7);
        fill(255, 251, 235, 115);
      } else {
        fill(147, 197, 253, 180);
        rect(x, y + s * 0.6, s * 3, s * 0.8);
        fill(255, 255, 255, 235);
      }
      rect(x, y + s * 0.4, s * 3, s * 0.8);
      rect(x + s * 0.6, y, s * 1.8, s * 0.8);
      rect(x + s * 1.4, y + s * 0.2, s * 1.2, s * 0.8);
    }

    // ------------------------------------------------------------------
    // CORAL_REEF: rich ocean depth gradient + distant reef silhouettes + currents
    // ------------------------------------------------------------------
    _drawReef() {
      const surfaceY = this._surfaceRow() * this.cell;
      // Rich stepped turquoise-to-cerulean ocean depth gradient (20 bands).
      this._drawGradientBands(0, surfaceY, [165, 243, 252], [56, 189, 248], [14, 116, 144], 20);

      // Sunlit underwater caustic shafts from water surface.
      this._drawSunBeams(surfaceY * 0.82, 20);

      // Distant soft reef ridge & coral head silhouettes on the horizon.
      this._drawReefHorizon(surfaceY);

      // Layered reef seabed sand + coralline sub-layer.
      noStroke();
      fill(253, 230, 138);
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 18);
      fill(234, 197, 102);
      rect(0, surfaceY + 18, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 18);
      this._drawReefFloorDetail();
      this._reefFormations(surfaceY);
    }

    /** Soft distant reef seamounts and coral head silhouettes in deep teal. */
    _drawReefHorizon(surfaceY) {
      const k = this._decorScaleX();
      noStroke();
      fill(12, 92, 118, 135);
      const mounts = [
        [20, 96, 210], [210, 74, 180], [420, 108, 240], [650, 82, 200], [820, 94, 180]
      ];
      for (const [mx, mh, mw] of mounts) {
        rect(mx * k, surfaceY - mh, mw * k, mh, 28, 28, 0, 0);
      }
      // Distant branching/table coral silhouettes along reef crest.
      fill(8, 74, 98, 150);
      const tables = [
        [70, 112, 54], [280, 92, 46], [510, 124, 62], [735, 98, 50]
      ];
      for (const [tx0, tyOff, tw] of tables) {
        const tx = tx0 * k;
        rect(tx + tw * 0.38, surfaceY - tyOff, tw * 0.24, tyOff);
        ellipse(tx + tw * 0.5, surfaceY - tyOff, tw, 14);
      }
    }

    /** Shells and pebbles in seabed sand + rocky speckles in REEF cells. */
    _drawReefFloorDetail() {
      const cell = this.cell;
      const S = CONFIG.SUBSTRATES;
      const startRow = this._surfaceRow();
      noStroke();
      for (let y = startRow; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 23);
          if (c.substrateType === S.REEF && h > 0.80) {
            fill(148, 163, 184);
            rect(x * cell + ((h * 31) % (cell - 3)), y * cell + ((h * 17) % (cell - 3)), 4, 3);
          } else if (h < 0.11) {
            fill(255, 251, 235);
            rect(x * cell + ((h * 71) % (cell - 3)), y * cell + ((h * 41) % (cell - 2)), 3, 2);
          } else if (h > 0.92) {
            fill(180, 120, 8);
            rect(x * cell + ((h * 53) % (cell - 2)), y * cell + ((h * 29) % (cell - 2)), 2, 2);
          }
        }
      }
    }

    _reefFormations(surfaceY) {
      const rocks = [
        { x: 84, w: 68, h: 36, c: [148, 163, 184] },
        { x: 305, w: 96, h: 48, c: [100, 116, 139] },
        { x: 565, w: 76, h: 32, c: [148, 163, 184] },
        { x: 775, w: 104, h: 44, c: [100, 116, 139] }
      ];
      const k = this._decorScaleX();
      stroke(26, 26, 26);
      strokeWeight(2);
      for (const r of rocks) {
        fill(r.c[0], r.c[1], r.c[2]);
        rect(r.x * k, surfaceY - r.h, r.w, r.h, 8, 8, 0, 0);
      }
      noStroke();
    }

    // ------------------------------------------------------------------
    // ARID_CAVE: warm canyon walls + skylight sunbeams + cave vault stalactites + dunes
    // ------------------------------------------------------------------
    _drawArid() {
      const surfaceY = this._surfaceRow() * this.cell;
      // Warm amber canyon backdrop illuminated from an upper cave skylight opening.
      this._drawGradientBands(0, surfaceY, [254, 243, 199], [253, 230, 138], [235, 192, 112], 18);

      // Skylight glow + directional sunbeams pouring into the cave chamber.
      const skyX = CONFIG.CANVAS_WIDTH * 0.5 - this.lightDirX * 220;
      noStroke();
      fill(255, 251, 235, 160);
      ellipse(skyX, 18 - (this.skyExtra || 0) * 0.5, 340, 110);
      this._drawSunBeams(surfaceY, 36);

      // Distant canyon strata walls & rolling sand dunes on the floor horizon.
      this._drawAridCanyonBackdrop(surfaceY);

      // Subtle upper-left and upper-right cave ceiling vault with stalactites
      // framing the central overhead skylight opening (purely atmospheric).
      this._drawCaveVault();

      // Stratified desert sand below y = 480.
      noStroke();
      fill(234, 179, 8);
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 14);
      fill(202, 138, 4);
      rect(0, surfaceY + 14, CONFIG.CANVAS_WIDTH, 38);
      fill(168, 108, 6);
      rect(0, surfaceY + 52, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 52);
      this._drawSandStrata();
    }

    /** Layered warm sandstone canyon ledges and desert dunes along the horizon. */
    _drawAridCanyonBackdrop(surfaceY) {
      const W = CONFIG.CANVAS_WIDTH;
      noStroke();
      // Back canyon sandstone wall strata.
      fill(217, 164, 88, 135);
      rect(0, surfaceY - 120, 210, 120, 0, 26, 0, 0);
      rect(W - 220, surfaceY - 135, 220, 135, 28, 0, 0, 0);

      // Soft warm sand dunes rolling across the cave floor horizon.
      fill(224, 168, 46, 175);
      const k = this._decorScaleX();
      ellipse(180 * k, surfaceY, 380 * k, 64);
      ellipse(520 * k, surfaceY, 440 * k, 52);
      ellipse(830 * k, surfaceY, 340 * k, 68);

      // Decorative limestone boulders resting on the surface.
      const rocks = [
        { x: 150, w: 78, h: 32 },
        { x: 435, w: 102, h: 42 },
        { x: 705, w: 72, h: 28 }
      ];
      stroke(26, 26, 26);
      strokeWeight(2);
      fill(214, 211, 209);
      for (const r of rocks) rect(r.x * k, surfaceY - r.h, r.w, r.h, 6, 6, 0, 0);
      noStroke();
    }

    /** Draws atmospheric cave ceiling arches & stalactites on upper left/right corners. */
    _drawCaveVault() {
      const W = CONFIG.CANVAS_WIDTH;
      noStroke();
      // Dark warm sandstone ceiling shoulders leaving central skylight wide open.
      fill(120, 92, 68);
      quad(0, 0, 290, 0, 150, 42, 0, 92);
      quad(W - 290, 0, W, 0, W, 96, W - 150, 44);

      fill(87, 65, 47);
      quad(0, 0, 220, 0, 105, 26, 0, 64);
      quad(W - 220, 0, W, 0, W, 68, W - 105, 28);

      // Deterministic pixel-art stalactites hanging from both cave shoulders.
      const stalactites = [
        [24, 68, 16, 46], [62, 54, 12, 34], [108, 38, 14, 38], [164, 26, 10, 24], [218, 14, 8, 18],
        [W - 36, 70, 16, 48], [W - 78, 52, 12, 36], [W - 126, 38, 14, 34], [W - 182, 24, 10, 22], [W - 232, 14, 8, 16]
      ];
      stroke(26, 26, 26);
      strokeWeight(1.5);
      fill(120, 92, 68);
      for (const [sx, sy, sw, sh] of stalactites) {
        triangle(sx, 0, sx + sw, 0, sx + sw * 0.5, sy + sh * 0.45);
      }
      noStroke();
    }

    /** Subtle horizontal sandstone strata + gravel in the SAND layer. */
    _drawSandStrata() {
      const cell = this.cell;
      const startRow = this._surfaceRow() + 2;
      noStroke();
      for (let y = startRow; y < this.rows; y++) {
        if ((y - startRow) % 2 === 0) {
          fill(146, 92, 8, 65);
          rect(0, y * cell, CONFIG.CANVAS_WIDTH, 2);
        }
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 47);
          if (h > 0.90) {
            fill(254, 240, 138);
            rect(x * cell + ((h * 61) % (cell - 2)), y * cell + ((h * 23) % (cell - 2)), 2, 2);
          } else if (h < 0.08) {
            fill(120, 63, 12);
            rect(x * cell + ((h * 83) % (cell - 2)), y * cell + ((h * 13) % (cell - 2)), 2, 2);
          }
        }
      }
    }

    /**
     * Renders the Ecological Scanner overlay (`[H]`):
     *   - Separated physical domains in `'all'` mode (light/shade above ground,
     *     3-band nutrient availability in substrate & enriched/depleted water)
     *     so subterranean soil never gets muddied by shadow veils.
     *   - Optional isolated `'light'` or `'nutrients'` layers.
     *   - Directional sun, marine current, and wind vectors.
     *   - Deterministic (zero Math.random()).
     * @param {{ mode?: 'all'|'light'|'nutrients', minLight?: number, showCanvasLegend?: boolean }} [options]
     */
    drawHeatmap(options = {}) {
      const mode = options.mode === 'light' || options.mode === 'nutrients' ? options.mode : 'all';
      const minLight = Number.isFinite(options.minLight) ? options.minLight : 0.15;
      const showCanvasLegend = options.showCanvasLegend !== false;
      const showLight = mode === 'all' || mode === 'light';
      const showNutrients = mode === 'all' || mode === 'nutrients';
      const S = CONFIG.SUBSTRATES;
      const cellSize = this.cell;
      const surfRow = this._surfaceRow();

      push();
      this._drawScannerGrid(cellSize);

      noStroke();
      for (let y = 0; y < this.rows; y++) {
        const rowBase = y * this.cols;
        const py = y * cellSize;
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[rowBase + x];
          if (!c) continue;
          const px = x * cellSize;

          if (c.isObstacle) {
            if (mode === 'light') {
              fill(15, 23, 42, 95);
              rect(px, py, cellSize, cellSize);
            }
            continue;
          }

          if (showLight && (mode === 'light' || !c.isAnchorable)) {
            this._drawLightCell(px, py, cellSize, c, minLight);
          }

          if (showNutrients) {
            const isWater = c.substrateType === S.WATER;
            const activeWater = isWater && (mode === 'nutrients' || c._fertilized || c.nutrients >= 0.55 || c.nutrients <= 0.12);
            if (c.isAnchorable || activeWater) {
              this._drawNutrientCell(px, py, cellSize, c);
            }
          }
        }
      }

      this._drawScannerVectors(surfRow, mode);
      if (showCanvasLegend) this._drawHeatmapLegend(mode, minLight);
      pop();
    }

    _drawScannerGrid(cellSize) {
      const step = cellSize * 2;
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;
      stroke(15, 23, 42, 24);
      strokeWeight(1);
      for (let x = step; x < W; x += step) line(x, 0, x, H);
      for (let y = step; y < H; y += step) line(0, y, W, y);
      noStroke();
    }

    _drawLightCell(px, py, cellSize, c, minLight) {
      if (c.light < minLight) {
        fill(67, 56, 202, 130);
        rect(px, py, cellSize, cellSize);
        fill(165, 180, 252, 195);
        rect(px + Math.floor(cellSize * 0.4), py + Math.floor(cellSize * 0.4), 2, 2);
        return;
      }
      if (c.light < 0.80) {
        const alpha = Math.min(105, Math.floor((0.80 - c.light) * 145));
        if (alpha > 4) {
          fill(37, 99, 235, alpha);
          rect(px, py, cellSize, cellSize);
        }
      }
    }

    _drawNutrientCell(px, py, cellSize, c) {
      const n = c.nutrients;
      if (n < 0.28) {
        const alpha = Math.min(170, Math.floor(45 + ((0.28 - n) / 0.28) * 120));
        fill(239, 68, 68, alpha);
        rect(px, py, cellSize, cellSize);
        return;
      }
      if (n < 0.65) {
        const alpha = Math.min(82, Math.floor(24 + ((n - 0.28) / 0.37) * 54));
        fill(245, 158, 11, alpha);
        rect(px, py, cellSize, cellSize);
        return;
      }
      const alpha = Math.min(190, Math.floor(75 + ((n - 0.65) / 0.35) * 115));
      fill(16, 185, 129, alpha);
      rect(px, py, cellSize, cellSize);
      if (n >= 0.84) {
        fill(167, 243, 208, 205);
        rect(px + 3, py + 3, Math.max(2, cellSize - 6), Math.max(2, cellSize - 6));
      }
    }

    _drawScannerVectors(surfRow, mode) {
      const W = CONFIG.CANVAS_WIDTH;
      const surfaceY = surfRow * this.cell;

      if (mode !== 'nutrients') {
        for (let x = 120; x < W - 80; x += 180) {
          this._drawVectorArrow(x, 58, this.lightDirX, this.lightDirY, 22, [250, 204, 21, 200], [26, 26, 26, 110]);
        }
      }

      if (this.biomeId === CONFIG.BIOMES.CORAL_REEF) {
        const S = CONFIG.SUBSTRATES;
        for (let cy = 10; cy < surfRow - 5; cy += 10) {
          for (let cx = 8; cx < this.cols - 8; cx += 12) {
            const c = this.cells[this._idx(cx, cy)];
            if (!c || c.isObstacle || c.substrateType !== S.WATER) continue;
            const mag = Math.hypot(c.flowX, c.flowY);
            if (mag < 0.05) continue;
            this._drawVectorArrow(
              cx * this.cell + 5, cy * this.cell + 5,
              c.flowX, c.flowY, 14 + Math.min(16, mag * 16),
              [224, 247, 255, 210], [14, 116, 144, 150]
            );
          }
        }
        return;
      }

      if (mode !== 'nutrients' && Math.hypot(this.windX, this.windY) >= 0.05) {
        const mag = Math.hypot(this.windX, this.windY);
        const len = 14 + Math.min(16, mag * 16);
        for (let y = 135; y < surfaceY - 60; y += 110) {
          for (let x = 140; x < W - 80; x += 180) {
            this._drawVectorArrow(x, y, this.windX, this.windY, len, [255, 255, 255, 195], [30, 41, 59, 120]);
          }
        }
      }
    }

    _drawVectorArrow(x, y, vx, vy, len, colorRgb, outlineRgb) {
      const mag = Math.hypot(vx, vy);
      if (mag < 1e-4) return;
      const ux = vx / mag;
      const uy = vy / mag;
      const x2 = x + ux * len;
      const y2 = y + uy * len;
      const px = -uy;
      const py = ux;
      const head = 5;

      if (outlineRgb) {
        stroke(outlineRgb[0], outlineRgb[1], outlineRgb[2], outlineRgb[3] ?? 140);
        strokeWeight(4);
        line(x, y, x2, y2);
      }
      stroke(colorRgb[0], colorRgb[1], colorRgb[2], colorRgb[3] ?? 200);
      strokeWeight(2);
      line(x, y, x2, y2);

      noStroke();
      fill(colorRgb[0], colorRgb[1], colorRgb[2], colorRgb[3] ?? 220);
      triangle(
        x2 + ux * 3, y2 + uy * 3,
        x2 - ux * head + px * 3.5, y2 - uy * head + py * 3.5,
        x2 - ux * head - px * 3.5, y2 - uy * head - py * 3.5
      );
    }

    _drawHeatmapLegend(mode = 'all', minLight = 0.15) {
      push();
      const lx = 12;
      const ly = 12;
      const w = 224;
      const h = mode === 'all' ? 92 : 58;
      stroke(44, 24, 30);
      strokeWeight(2);
      fill(246, 227, 189, 240);
      rect(lx, ly, w, h, 4);
      noStroke();

      fill(59, 36, 20);
      textSize(11);
      textAlign(LEFT, CENTER);
      text('Escáner ecológico [H]', lx + 10, ly + 13);

      let rowY = ly + 31;
      if (mode !== 'nutrients') {
        fill(67, 56, 202);
        rect(lx + 10, rowY - 5, 12, 10);
        fill(59, 36, 20);
        text(`Sombra (< ${Math.round(minLight * 100)}% luz)`, lx + 28, rowY);
        rowY += 18;
      }
      if (mode !== 'light') {
        fill(239, 68, 68);
        rect(lx + 10, rowY - 5, 12, 10);
        fill(245, 158, 11);
        rect(lx + 24, rowY - 5, 12, 10);
        fill(16, 185, 129);
        rect(lx + 38, rowY - 5, 12, 10);
        fill(59, 36, 20);
        text('Nutrientes: bajo / medio / fértil', lx + 56, rowY);
      }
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


    /**
     * Merges matching grid cells into horizontal runs and axis-aligned rectangles.
     * Single cells stay `[x, y, ...vals]` (v1-compatible); wider runs/rects append
     * `x1` or `x1, y1` so contiguous regions stay compact in URL hashes.
     */
    _compactGridEntries(readCell) {
      const rects = [];
      let prevRow = new Map();
      for (let y = 0; y < this.rows; y++) {
        const curRow = new Map();
        let x = 0;
        while (x < this.cols) {
          const item = readCell(x, y);
          if (!item) { x++; continue; }
          const x0 = x;
          while (x + 1 < this.cols) {
            const next = readCell(x + 1, y);
            if (!next || next.key !== item.key) break;
            x++;
          }
          const spanKey = `${x0}:${x}:${item.key}`;
          const above = prevRow.get(spanKey);
          if (above) {
            above.y1 = y;
            curRow.set(spanKey, above);
            prevRow.delete(spanKey);
          } else {
            curRow.set(spanKey, { x0, y0: y, x1: x, y1: y, vals: item.vals });
          }
          x++;
        }
        for (const done of prevRow.values()) rects.push(done);
        prevRow = curRow;
      }
      for (const done of prevRow.values()) rects.push(done);

      return rects.map(({ x0, y0, x1, y1, vals }) => {
        if (x0 === x1 && y0 === y1) return [x0, y0, ...vals];
        if (y0 === y1) return [x0, y0, ...vals, x1];
        return [x0, y0, ...vals, x1, y1];
      });
    }

    /** Expands `[x, y, ...vals]`, `[x0, y, ...vals, x1]`, or `[x0, y0, ...vals, x1, y1]`. */
    _expandGridEntries(entries, baseLen, applyCell) {
      if (!Array.isArray(entries)) return;
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length < baseLen) continue;
        const x0 = entry[0];
        const y0 = entry[1];
        const vals = entry.slice(2, baseLen);
        const x1 = entry.length >= baseLen + 1 ? entry[baseLen] : x0;
        const y1 = entry.length >= baseLen + 2 ? entry[baseLen + 1] : y0;
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            applyCell(x, y, vals);
          }
        }
      }
    }

    // --- Override serialization (diffs relative to biome default reset) ---
    exportOverrides() {
      const WATER = CONFIG.SUBSTRATES.WATER;
      const obstacles = this._compactGridEntries((x, y) => {
        const c = this.cells[this._idx(x, y)];
        return c.isObstacle ? { key: '1', vals: [] } : null;
      });
      const nutrients = this._compactGridEntries((x, y) => {
        const c = this.cells[this._idx(x, y)];
        if (!c._fertilized || c.nutrients < 0.9 || c.isObstacle) return null;
        const n = Math.round(c.nutrients * 100) / 100;
        return { key: String(n), vals: [n] };
      });
      const flows = this._compactGridEntries((x, y) => {
        const c = this.cells[this._idx(x, y)];
        const baseFx = (!c.isObstacle && c.substrateType === WATER) ? 0.4 : 0;
        if (Math.abs(c.flowX - baseFx) <= 1e-4 && Math.abs(c.flowY) <= 1e-4) return null;
        const fx = Math.round(c.flowX * 1000) / 1000;
        const fy = Math.round(c.flowY * 1000) / 1000;
        return { key: `${fx},${fy}`, vals: [fx, fy] };
      });
      const out = {
        biomeId: this.biomeId,
        obstacles,
        nutrients,
        flows,
        lightDir: [
          Math.round(this.lightDirX * 1000) / 1000,
          Math.round(this.lightDirY * 1000) / 1000
        ]
      };
      // Optional field (omitted when calm) so legacy v1 payloads stay byte-identical.
      if (this.windX !== 0 || this.windY !== 0) {
        out.wind = [Math.round(this.windX * 1000) / 1000, Math.round(this.windY * 1000) / 1000];
      }
      return out;
    }

    importOverrides(data) {
      if (!data) return;
      if (data.biomeId && data.biomeId !== this.biomeId) this.reset(data.biomeId);
      this._expandGridEntries(data.obstacles, 2, (x, y) => this.paintObstacle(x, y, true));
      this._expandGridEntries(data.flows, 4, (x, y, [fx, fy]) => this.setFlowVector(x, y, fx, fy));
      this._expandGridEntries(data.nutrients, 3, (x, y, [n]) => this.setNutrients(x, y, n));
      // Scenes without a `wind` field (all legacy payloads) load as calm air.
      if (Array.isArray(data.wind) && data.wind.length === 2) {
        this.setWindVector(data.wind[0], data.wind[1]);
      } else {
        this.setWindVector(0, 0);
      }
      if (Array.isArray(data.lightDir) && data.lightDir.length === 2) {
        this.setLightDirection(data.lightDir[0], data.lightDir[1]);
      } else {
        this.recomputeLight();
      }
    }
  }

  // Half-width (px) of the rock shoulders in `_drawCaveVault()`: the central
  // skylight gap spans x in [CAVE_SKYLIGHT_MARGIN, W - CAVE_SKYLIGHT_MARGIN].
  EnvironmentGrid.CAVE_SKYLIGHT_MARGIN = 290;

  global.EnvironmentGrid = EnvironmentGrid;
})(window);
