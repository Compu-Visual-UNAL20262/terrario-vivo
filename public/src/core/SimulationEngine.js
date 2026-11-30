// @owner Ángel
// SimulationEngine — tick loop, segment validation, and scene serialization.
// Classic script: exposes `window.SimulationEngine`.
//
// Dependency injection constructor:
//   new SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem=null })
//
// Time loop: accumulates dt (seconds) scaled by appState.growthSpeed,
// runs at most CONFIG.MAX_CATCH_UP_TICKS_PER_FRAME ticks per frame,
// and respects appState.isPaused.
//
// runTick() implements the 6-step contract v3.1 pipeline.

(function (global) {
  'use strict';

  class SimulationEngine {
    constructor({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem = null }) {
      if (!envGrid || !appState || !lsystemEngine || !turtleRenderer) {
        throw new Error('[SimulationEngine] faltan dependencias obligatorias');
      }
      this.envGrid = envGrid;
      this.appState = appState;
      this.lsystemEngine = lsystemEngine;
      this.turtleRenderer = turtleRenderer;
      this.particleSystem = particleSystem;

      /** @type {object[]} Active and matured PlantInstance objects. */
      this.plants = [];

      this._accumulator = 0;

      this.metrics = {
        fps: 0,
        plantCount: 0,
        growingCount: 0,
        activeApexCount: 0,
        totalSegments: 0,
        tickCount: 0,
        lastTickStats: { proposed: 0, accepted: 0, rejected: 0 }
      };
    }

    // ------------------------------------------------------------------
    // Time loop
    // ------------------------------------------------------------------

    /** @param {number} dt Elapsed frame time in seconds. */
    update(dt) {
      // Exponentially smoothed FPS for HUD telemetry.
      if (dt > 0) this.metrics.fps = this.metrics.fps * 0.9 + (1 / dt) * 0.1;

      if (this.appState.isPaused) {
        this._accumulator = 0;
        return;
      }

      this._accumulator += dt * this.appState.growthSpeed;
      const interval = CONFIG.TICK_INTERVAL_SECONDS;
      let ticks = 0;
      while (
        this._accumulator >= interval &&
        ticks < CONFIG.MAX_CATCH_UP_TICKS_PER_FRAME
      ) {
        this.runTick(interval);
        this._accumulator -= interval;
        ticks++;
      }
      // Prevent unbounded accumulator buildup after long pauses (e.g., tab switches).
      if (this._accumulator > interval) this._accumulator = interval;
    }

    /** Executes a single tick (triggered by the Step button). */
    stepOnce() {
      this.runTick(CONFIG.TICK_INTERVAL_SECONDS);
    }

    setPaused(value) {
      this.appState.isPaused = Boolean(value);
    }

    // ------------------------------------------------------------------
    // 6-step tick pipeline
    // ------------------------------------------------------------------
    runTick(tickDt) {
      const { envGrid, appState, turtleRenderer, particleSystem } = this;

      // (1) Advance environmental physics.
      envGrid.update(tickDt, appState);

      // (2) Capture a read-only snapshot for plants.
      const snapshot = envGrid.createSnapshot();

      const appParams = {
        tropismStrength: appState.tropismStrength,
        nutrientAvailability: appState.nutrientAvailability
      };

      let proposedTotal = 0;
      let acceptedTotal = 0;
      let rejectedTotal = 0;
      let opacityChanged = false;
      // Granular per-tick event counters (consumed by the Grammar Inspector).
      const ev = { grown: 0, branched: 0, dormantShade: 0, dormantNutrients: 0, blocked: 0, matured: 0, awake: 0 };

      // Iterate only over actively growing plants (matured plants remain alive in scene).
      for (const plant of this.plants) {
        if (!plant.alive || !plant.growing) continue;

        // (2b) Continuous root nutrient pumping from consolidated root network
        // so mature roots sustain upper canopy development in healthy substrates.
        this._pumpRootNutrients(plant);

        // (3) Gather segment proposals (WITHOUT passing the live grid).
        const proposals = plant.step(snapshot, appParams) || [];
        proposedTotal += proposals.length;

        const accepted = [];
        const rejected = [];

        // (4) Validate each proposal (physical boundaries + nutrient consumption).
        for (const p of proposals) {
          const verdict = this._validateSegment(plant, p);
          if (verdict.ok) accepted.push(p);
          else rejected.push(p);
        }

        // (5) Commit results to plant + build incremental geometry + update opacity.
        plant.commitProposals({ accepted, rejected });

        if (accepted.length) {
          turtleRenderer.buildGeometry(plant, accepted);
          const baseOp = plant.preset?.segmentOpacity ?? 0.25;
          const castsFoliageCrown = baseOp >= 0.35 && plant.preset?.terminal === 'leaf';
          for (const p of accepted) {
            // Only aerial/marine shoots (not roots) cast shadows onto the light map.
            if (!p.isRoot) {
              const opacity = Math.min(1, baseOp + (p.width || 2) * 0.02);
              envGrid.addOpacity(p.x1, p.y1, p.x2, p.y2, opacity);
              // Leafy upper canopy shoots (`depth >= 3`) cast wider foliage cluster shade.
              if (castsFoliageCrown && p.depth >= 3) {
                const leafOp = Math.min(0.65, baseOp * 0.58);
                const c = envGrid.cell;
                envGrid.addOpacity(p.x2 - c, p.y2, p.x2 + c, p.y2, leafOp);
              }
              opacityChanged = true;
            }
          }
        }

        acceptedTotal += accepted.length;
        rejectedTotal += rejected.length;

        // Aggregate tick events emitted by this plant (grouped by event type).
        for (const e of plant.tickEvents || []) {
          if (e.type && ev[e.type] !== undefined) ev[e.type] += 1;
        }
      }

      // (5b) Recompute directional light map ONCE at end of tick if opacity changed.
      if (opacityChanged) envGrid.recomputeLight();

      // Lightweight ambient particle emission.
      if (particleSystem && this.metrics.tickCount % 4 === 0) {
        particleSystem.emitAmbient(appState.activeBiomeId);
      }

      // (6) Update simulation metrics.
      this.metrics.tickCount += 1;
      this._recomputeAggregateMetrics();
      this.metrics.lastTickStats = {
        proposed: proposedTotal,
        accepted: acceptedTotal,
        rejected: rejectedTotal,
        // Per-event breakdown (consumed by the Grammar Inspector).
        grown: ev.grown,
        branched: ev.branched,
        dormantShade: ev.dormantShade,
        dormantNutrients: ev.dormantNutrients,
        blocked: ev.blocked,
        matured: ev.matured,
        awake: ev.awake,
        // Legacy aggregate alias for backward compatibility with test suites.
        dormant: ev.dormantShade + ev.dormantNutrients
      };
    }

    _recomputeAggregateMetrics() {
      let apex = 0;
      let segs = 0;
      let alive = 0;
      let growing = 0;
      for (const p of this.plants) {
        if (p.alive) alive++;
        if (p.growing) growing++;
        apex += p.activeApexCount || 0;
        segs += p.segments ? p.segments.length : 0;
      }
      this.metrics.plantCount = alive;     // all living plants in scene
      this.metrics.growingCount = growing; // subset still actively growing
      this.metrics.activeApexCount = apex;
      this.metrics.totalSegments = segs;
    }

    // ------------------------------------------------------------------
    // Cell raycast (internal helper)
    // ------------------------------------------------------------------
    /** @returns {boolean} True if the segment intersects any obstacle cell. */
    segmentHitsObstacle(x1, y1, x2, y2) {
      const cell = this.envGrid.cell;
      let cx = Math.floor(x1 / cell);
      let cy = Math.floor(y1 / cell);
      const ex = Math.floor(x2 / cell);
      const ey = Math.floor(y2 / cell);
      const dx = Math.abs(ex - cx);
      const dy = Math.abs(ey - cy);
      const sx = cx < ex ? 1 : -1;
      const sy = cy < ey ? 1 : -1;
      let err = dx - dy;
      let guard = 0;
      while (guard++ < 500) {
        const c = this.envGrid.inBounds(cx, cy)
          ? this.envGrid.cells[cy * this.envGrid.cols + cx]
          : null;
        if (c && c.isObstacle) return true;
        if (cx === ex && cy === ey) break;
        const e2 = 2 * err;
        if (e2 > -dy) { err -= dy; cx += sx; }
        if (e2 < dx) { err += dx; cy += sy; }
      }
      return false;
    }

    // ------------------------------------------------------------------
    // Continuous root uptake + physical segment validation
    // ------------------------------------------------------------------

    /**
     * Continuously pumps a sustainable fraction of substrate nutrients through
     * consolidated underground `plant.rootNodes` (plus basal collar) so mature
     * root networks keep feeding upper crown development when soil is healthy.
     */
    _pumpRootNutrients(plant) {
      const envGrid = this.envGrid;
      const B = CONFIG.BIOMES;
      const S = CONFIG.SUBSTRATES;

      if (plant.biomeId === B.CORAL_REEF) {
        if (plant.energy < 0.85) {
          const cx = Math.floor(plant.x / envGrid.cell);
          const cy = Math.max(0, Math.floor((plant.y - envGrid.cell) / envGrid.cell));
          const taken = envGrid.consumeNutrients(cx, cy, 0.03, plant.biomeId);
          plant.addEnergy(taken * 1.4);
        }
        return;
      }

      if (plant.maxRootDepth <= 0) {
        // Rootless lithophytes (e.g. arid_lichen on ROCK) absorb trace moisture slowly.
        if (plant.energy < 0.55) {
          const avail = this.appState ? this.appState.nutrientAvailability : 0.7;
          if (avail > 0.05) plant.addEnergy(0.016 * avail);
        }
        return;
      }

      if (plant.energy >= 1.35) return;

      const cell = envGrid.cell;
      const nodes = Array.isArray(plant.rootNodes) ? plant.rootNodes : [];
      let totalTaken = 0;
      const maxPerTick = 0.14;

      // Basal root collar directly beneath seed.
      const baseCx = Math.floor(plant.x / cell);
      const baseCy = Math.floor(plant.y / cell);
      for (let dy = 0; dy <= 2 && totalTaken < maxPerTick; dy++) {
        const c = envGrid.inBounds(baseCx, baseCy + dy)
          ? envGrid.cells[envGrid._idx(baseCx, baseCy + dy)]
          : null;
        if (c && !c.isObstacle && (c.substrateType === S.SOIL || c.substrateType === S.SAND)) {
          totalTaken += envGrid.consumeNutrients(baseCx, baseCy + dy, 0.016, plant.biomeId);
        }
      }

      // Consolidated subterranean root network nodes.
      for (let i = 0; i < nodes.length && totalTaken < maxPerTick; i++) {
        const rn = nodes[i];
        const cx = Math.floor(rn.x / cell);
        const cy = Math.floor(rn.y / cell);
        const c = envGrid.inBounds(cx, cy) ? envGrid.cells[envGrid._idx(cx, cy)] : null;
        if (!c || c.isObstacle) continue;
        if (c.substrateType !== S.SOIL && c.substrateType !== S.SAND) continue;
        totalTaken += envGrid.consumeNutrients(cx, cy, 0.014, plant.biomeId);
      }

      if (totalTaken > 0) {
        plant.addEnergy(totalTaken * 1.45);
      }
    }

    /**
     * Validates a segment proposal by type and performs atomic resource uptake.
     * @returns {{ok: boolean, reason?: string}}
     */
    _validateSegment(plant, p) {
      const envGrid = this.envGrid;
      const S = CONFIG.SUBSTRATES;

      // Destination cell (segment tip).
      const dest = envGrid.getCellAt(p.x2, p.y2);
      const outOfBounds = !dest;

      if (p.isRoot) {
        // --- Roots ---
        // Outside grid bounds: block.
        if (outOfBounds) return { ok: false, reason: 'oob' };
        // Collides with ROCK (obstacle): block.
        if (dest.isObstacle) return { ok: false, reason: 'rock' };
        // Attempts to emerge into AIR or WATER (must stay inside substrate): block.
        if (dest.substrateType === S.AIR || dest.substrateType === S.WATER) {
          return { ok: false, reason: 'surfaced' };
        }
        // Root uptake at tip: recharges the plant's shared energy pool.
        const cx = Math.floor(p.x2 / envGrid.cell);
        const cy = Math.floor(p.y2 / envGrid.cell);
        const want = p.nutrientCost || 0.02;
        const taken = envGrid.consumeNutrients(cx, cy, want, plant.biomeId);
        plant.addEnergy(taken * 1.2); // root uptake feeds the shared reserve
        return { ok: true };
      }

      // --- Aerial / marine shoots ---
      if (outOfBounds) return { ok: false, reason: 'oob' };

      // Rock-anchored species (lichens, corals) are seeded ON a ROCK cell, so the
      // very first shoot segment originates inside an obstacle. Accept a base
      // segment (depth === 0) whose origin sits on an anchorable rock when the
      // destination escapes into open space (AIR/WATER), instead of killing the
      // plant at tick 1 against its own anchor rock.
      const anchors = plant.preset?.anchorSubstrates;
      const originCell = envGrid.getCellAt(p.x1, p.y1);
      const anchoredOnRock =
        p.depth === 0 &&
        Array.isArray(anchors) && anchors.includes(S.ROCK) &&
        originCell && originCell.isObstacle;
      const destFree = !dest.isObstacle;

      if (anchoredOnRock && destFree &&
          dest.substrateType !== S.SOIL && dest.substrateType !== S.SAND) {
        // Grows from the anchor rock toward AIR/WATER: allowed.
        return { ok: true };
      }

      // Trajectory intersects an obstacle cell.
      if (this.segmentHitsObstacle(p.x1, p.y1, p.x2, p.y2)) {
        return { ok: false, reason: 'obstacle' };
      }
      // Attempts to penetrate underground (SOIL/SAND): block.
      if (dest.substrateType === S.SOIL || dest.substrateType === S.SAND) {
        return { ok: false, reason: 'buried' };
      }

      // Shoot energy consumption.
      const eCost = p.energyCost || 0.02;
      if (plant.biomeId === CONFIG.BIOMES.CORAL_REEF && dest.substrateType === S.WATER) {
        // Corals absorb dissolved nutrients directly from the tip WATER cell.
        const cx = Math.floor(p.x2 / envGrid.cell);
        const cy = Math.floor(p.y2 / envGrid.cell);
        const taken = envGrid.consumeNutrients(cx, cy, eCost, plant.biomeId);
        plant.addEnergy(taken);
        // Halt if neither dissolved nutrients nor energy reserve can cover cost.
        if (taken <= 0 && plant.energy < eCost) return { ok: false, reason: 'starved' };
      } else {
        // Terrestrial shoots consume from the shared energy pool (fed by roots).
        // If depleted, attempt basal root uptake directly beneath the seed.
        if (plant.energy < eCost) {
          const baseCx = Math.floor(plant.x / envGrid.cell);
          const baseCy = Math.floor(plant.y / envGrid.cell);
          let taken = 0;
          for (let dy = 0; dy <= 3 && taken < eCost; dy++) {
            taken += envGrid.consumeNutrients(baseCx, baseCy + dy, eCost - taken, plant.biomeId);
          }
          plant.addEnergy(taken);
          if (plant.energy < eCost) return { ok: false, reason: 'starved' };
        }
      }
      return { ok: true };
    }

    // ------------------------------------------------------------------
    // Public management API
    // ------------------------------------------------------------------

    /**
     * Plants a seed with vertical substrate auto-snap.
     * If (x, y) lands on a plantable cell, anchors to the top surface of that
     * column. If it lands in AIR/WATER, scans downward in the same column for
     * the first unobstructed plantable substrate surface. Returns null if no
     * valid substrate exists in the column.
     * @returns {object|null} Created PlantInstance or null.
     */
    spawnPlant(x, y, speciesId) {
      if (this.metrics.plantCount >= CONFIG.MAX_PLANTS) return null;
      const preset = global.Ecosystems?.getSpecies?.(speciesId);
      if (!preset) {
        console.warn('[SimulationEngine] especie desconocida:', speciesId);
        return null;
      }

      // Resolve spawn point: snap vertically to substrate surface.
      let spawnX = x;
      let spawnY = y;
      if (this.envGrid.isPlantablePixel(x, y)) {
        // Direct click on substrate: anchor to the top surface of this column.
        const surface = this.envGrid.findPlantableSurface(x, 0);
        if (surface) { spawnX = surface.x; spawnY = surface.y; }
      } else {
        // Click in air/water: drop vertically onto the first plantable surface.
        const surface = this.envGrid.findPlantableSurface(x, y);
        if (!surface) return null; // column has no valid substrate
        spawnX = surface.x;
        spawnY = surface.y;
      }

      const plant = this.lsystemEngine.createPlant(spawnX, spawnY, preset);
      this.plants.push(plant);
      this._recomputeAggregateMetrics();
      if (this.particleSystem) {
        // Biome-specific burst style (soil/bubbles/dust).
        this.particleSystem.emitSeedPlant(spawnX, spawnY, plant.biomeId || preset.biomeId);
      }
      return plant;
    }

    /** Resets the entire simulation for a given biome. */
    reset(biomeId) {
      this.plants = [];
      this._accumulator = 0;
      this.metrics.tickCount = 0;
      this.metrics.lastTickStats = { proposed: 0, accepted: 0, rejected: 0 };
      this.envGrid.reset(biomeId);
      this.turtleRenderer.clearLayer();
      if (this.particleSystem) this.particleSystem.reset();
      global.Ecosystems?.clearCustomSpecies?.();
      this._recomputeAggregateMetrics();
    }

    /** Draws the cached plant layer plus dynamic dormancy indicators. */
    draw() {
      this.turtleRenderer.drawAll(this.plants);
    }

    getMetrics() {
      return { ...this.metrics };
    }

    /**
     * Captures a downscaled thumbnail of the p5 canvas (width x height).
     * Returns a Data URL (webp with jpeg fallback) or null when DOM is absent.
     * @param {number} [width=240] @param {number} [height=150]
     * @returns {string|null}
     */
    captureThumbnail(width = 240, height = 150) {
      try {
        if (typeof document === 'undefined' || !document.querySelector) return null;
        const src = document.querySelector('#canvas-root canvas');
        if (!src || typeof document.createElement !== 'function') return null;

        const off = document.createElement('canvas');
        off.width = width;
        off.height = height;
        const ctx = off.getContext && off.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(src, 0, 0, width, height);

        // Prefer WebP; if unsupported the browser returns PNG -> fall back to JPEG.
        let url = off.toDataURL('image/webp', 0.65);
        if (!url || url.indexOf('data:image/webp') !== 0) {
          url = off.toDataURL('image/jpeg', 0.7);
        }
        return url || null;
      } catch (e) {
        console.warn('[SimulationEngine] captureThumbnail falló:', e);
        return null;
      }
    }

    // ------------------------------------------------------------------
    // Scene serialization (v1 contract)
    // ------------------------------------------------------------------
    exportScene() {
      // Collect custom species definitions used by active plants (Option B
      // round-trip). Deduplicated by speciesId.
      const customSpecies = [];
      const seenCustom = new Set();
      for (const p of this.plants) {
        const sp = p.speciesId;
        if (!sp || seenCustom.has(sp)) continue;
        const preset = global.Ecosystems?.getSpecies?.(sp);
        if (preset && preset.isCustom) {
          seenCustom.add(sp);
          // Shallow copy (custom presets are frozen).
          customSpecies.push({ ...preset });
        }
      }

      return {
        version: 1,
        biomeId: this.appState.activeBiomeId,
        environment: this.envGrid.exportOverrides(),
        seeds: this.plants.map((p) => ({
          x: p.x,
          y: p.y,
          speciesId: p.speciesId
        })),
        customSpecies
      };
    }

    /**
     * Reconstructs a scene from a v1 payload. Re-plants from seed coordinates
     * (growth regenerates deterministically via simulation, keeping payload size small).
     */
    importScene(payload) {
      if (!payload || payload.version !== 1) {
        console.warn('[SimulationEngine] escena inválida o versión no soportada');
        return false;
      }
      const biomeId = payload.biomeId || CONFIG.BIOMES.FOREST;
      this.appState.activeBiomeId = biomeId;
      this.reset(biomeId);

      if (payload.environment) this.envGrid.importOverrides(payload.environment);

      // Register custom species before spawning seeds (Option B).
      (payload.customSpecies || []).forEach((sp) => {
        global.Ecosystems?.registerCustomSpecies?.(sp.biomeId || biomeId, sp);
      });

      (payload.seeds || []).forEach((s) => this.spawnPlant(s.x, s.y, s.speciesId));
      return true;
    }

    // ------------------------------------------------------------------
    // Prebuilt ecological experiments
    // ------------------------------------------------------------------
    /** Metadata for the 3 curated experiments (used to populate the HUD). */
    static get EXPERIMENTS() {
      return [
        { id: 'canopy_competition', label: '1. Competencia de Dosel', biomeId: 'FOREST' },
        { id: 'reef_current', label: '2. Corriente Marina', biomeId: 'CORAL_REEF' },
        { id: 'arid_oasis', label: '3. Oasis Subterráneo', biomeId: 'ARID_CAVE' }
      ];
    }

    /**
     * Loads a curated scenario that immediately demonstrates a core ecological
     * phenomenon. Reuses reset(biomeId) + importOverrides(...) + spawnPlant(...).
     * @param {string} experimentId
     * @returns {boolean} True if the experiment exists and was loaded.
     */
    loadExperiment(experimentId) {
      const payload = this._buildExperiment(experimentId);
      if (!payload) {
        console.warn('[SimulationEngine] experimento desconocido:', experimentId);
        return false;
      }
      return this.importScene(payload);
    }

    /** Builds the pure-data v1 payload for a curated experiment. */
    _buildExperiment(id) {
      const cell = this.envGrid.cell;
      const cols = this.envGrid.cols;
      const rows = this.envGrid.rows;
      const surfaceRow = rows - 12; // matches EnvironmentGrid.reset()
      const px = (cx) => cx * cell + cell / 2; // cell center in pixels

      if (id === 'canopy_competition') {
        // 2 canopy trees + 3 pioneer ferns (2 positioned in down-sun understory shade,
        // 1 in the sunlit central clearing so shade dormancy + sun-rotation awakening
        // are immediately observable).
        const flows = [];
        return {
          version: 1,
          biomeId: 'FOREST',
          environment: { biomeId: 'FOREST', obstacles: [], nutrients: [], flows, lightDir: [0.28, 0.96] },
          seeds: [
            { x: 250, y: 560, speciesId: 'forest_canopy' },
            { x: 640, y: 560, speciesId: 'forest_canopy' },
            { x: 320, y: 560, speciesId: 'forest_pioneer' },
            { x: 475, y: 560, speciesId: 'forest_pioneer' },
            { x: 710, y: 560, speciesId: 'forest_pioneer' }
          ],
          customSpecies: []
        };
      }

      if (id === 'reef_current') {
        // 2 seabed rock outcrops + strong horizontal marine current.
        const obstacles = [];
        const addRock = (ccx, ccy, r) => {
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              if (dx * dx + dy * dy <= r * r + 1) {
                const nx = ccx + dx;
                const ny = ccy + dy;
                if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) obstacles.push([nx, ny]);
              }
            }
          }
        };
        // Rock outcrops resting on the reef floor (REEF).
        addRock(22, surfaceRow + 1, 3);
        addRock(74, surfaceRow + 1, 3);
        const flows = [];
        for (let y = 0; y < surfaceRow; y++) {
          for (let x = 0; x < cols; x++) flows.push([x, y, 0.85, -0.05]);
        }
        return {
          version: 1,
          biomeId: 'CORAL_REEF',
          environment: { biomeId: 'CORAL_REEF', obstacles, nutrients: [], flows, lightDir: [0, 1] },
          seeds: [
            { x: px(30), y: 560, speciesId: 'coral_fan' },
            { x: px(42), y: 560, speciesId: 'coral_fan' },
            { x: px(58), y: 560, speciesId: 'coral_branch' },
            { x: px(68), y: 560, speciesId: 'coral_branch' }
          ],
          customSpecies: []
        };
      }

      if (id === 'arid_oasis') {
        // Rock outcrops (for lichens) + cacti paired with laterally offset
        // underground nutrient pockets (root chemotropism).
        const obstacles = [];
        const nutrients = [];
        const addRock = (ccx, ccy, r) => {
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              if (dx * dx + dy * dy <= r * r + 1) {
                const nx = ccx + dx;
                const ny = ccy + dy;
                if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) obstacles.push([nx, ny]);
              }
            }
          }
        };
        // Rock outcrops emerging above sand (for ROCK-anchored lichens).
        addRock(20, surfaceRow, 2);
        addRock(76, surfaceRow, 2);
        // Cacti planted in sand (columns 42 and 60).
        const cactusCols = [42, 60];
        // Underground fertilizer pocket offset to the RIGHT of each cactus.
        for (const bc of cactusCols) {
          for (let cy = surfaceRow + 2; cy < rows; cy++) {
            for (let dx = 3; dx <= 6; dx++) {
              const nx = bc + dx;
              if (nx < cols) nutrients.push([nx, cy, 1.0]);
            }
          }
        }
        return {
          version: 1,
          biomeId: 'ARID_CAVE',
          environment: { biomeId: 'ARID_CAVE', obstacles, nutrients, flows: [], lightDir: [0, 1] },
          seeds: [
            // Lichens anchored on rock outcrops.
            { x: px(20), y: 420, speciesId: 'arid_lichen' },
            { x: px(76), y: 420, speciesId: 'arid_lichen' },
            // Cacti in sand, paired with their underground nutrient pockets.
            { x: px(cactusCols[0]), y: 560, speciesId: 'arid_cactus' },
            { x: px(cactusCols[1]), y: 560, speciesId: 'arid_cactus' }
          ],
          customSpecies: []
        };
      }

      return null;
    }

    _hexToRgb(hex) {
      let h = String(hex || '#6fd14a').replace('#', '');
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
  }

  global.SimulationEngine = SimulationEngine;
})(window);
