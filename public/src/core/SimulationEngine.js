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
      /** Complete ordered seed history for deterministic replay after death/uproot. */
      this._spawnedSeeds = [];

      this._accumulator = 0;

      // Last solar state applied to the grid by the diurnal cycle
      // ({ step, deg } or null when the cycle has not driven the sun yet).
      this._solarApplied = null;

      /** Result of the most recent pruneAt() call (HUD/particle telemetry). */
      this.lastPrune = { prunedCount: 0, cutSegments: 0, freedNutrients: 0, uprootedCount: 0 };

      this._pendingSenescenceOpacity = false;
      this._pendingSenescenceLayer = false;
      this._lastSenescenceRebuildTick = -1;

      this.metrics = {
        fps: 0,
        plantCount: 0,
        growingCount: 0,
        activeApexCount: 0,
        totalSegments: 0,
        tickCount: 0,
        lastTickStats: { proposed: 0, accepted: 0, rejected: 0 },
        lastTickStatsBySpecies: {}
      };

      // Timeline & deterministic replay state (for faithful scene links).
      this._timeline = [];
      this._initialEnv = null;
      this._initialParams = this._captureAppParams();
      this._replaying = false;
      this._advancingDiurnal = false;
      if (typeof appState.subscribe === 'function') {
        appState.subscribe((_s, key) => this._onAppParamChange(key));
      }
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

      // (0) Optional diurnal solar progression (no-op while diurnalEnabled is false).
      this._advanceDiurnal(tickDt);
      const climateId = appState.activeClimate || 'normal';
      const climate = global.Ecosystems?.getClimate?.(appState.activeBiomeId, climateId) || null;
      const weatherProfile = climate ? climate.weatherProfile : 'normal';
      const climateParticle = climate ? climate.particle : 'none';
      if (envGrid.weatherProfile !== weatherProfile) envGrid.setWeatherProfile?.(weatherProfile);
      envGrid.setClimateLightMod?.(climate ? climate.lightMod : 1);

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
      let senescenceRenderChanged = false;
      let senescenceCanopyChanged = false;
      let decomposedAny = false;
      const fallenLeaves = [];
      // Granular per-tick event counters (global + per-species for the Grammar Inspector).
      const emptyEvents = () => ({
        grown: 0, branched: 0, dormantShade: 0, dormantNutrients: 0,
        blocked: 0, matured: 0, awake: 0
      });
      const ev = emptyEvents();
      const evBySpecies = {};
      const speciesCounter = (spId) => {
        const key = spId || 'unknown';
        if (!evBySpecies[key]) evBySpecies[key] = emptyEvents();
        return evBySpecies[key];
      };

      // Roots keep feeding living plants even after maturity so crowns can
      // sustain and regrow foliage; prolonged bare exhaustion decomposes cleanly.
      const maturePumpTick = (this.metrics.tickCount & 7) === 0;
      for (const plant of this.plants) {
        if (!plant.alive) {
          plant.tickEvents = [];
          continue;
        }

        // Continuous root nutrient pumping from consolidated root network.
        if (plant.growing || (maturePumpTick && plant.energy < 0.95)) {
          this._pumpRootNutrients(plant);
        }

        if (typeof plant.advanceSenescence === 'function') {
          const senescence = plant.advanceSenescence(snapshot);
          if (senescence) {
            senescenceRenderChanged = senescenceRenderChanged || Boolean(senescence.renderChanged);
            senescenceCanopyChanged = senescenceCanopyChanged ||
              Boolean(senescence.canopyChanged || (senescence.fallen && senescence.fallen.length));
            if (senescence.fallen && senescence.fallen.length) {
              for (const leaf of senescence.fallen) {
                this._returnLitterNutrients(leaf.x, leaf.y, leaf.nutrients);
                if (fallenLeaves.length < 5) fallenLeaves.push(leaf);
              }
            }
            if (senescence.decomposed) {
              this._recyclePlantBiomass(plant);
              plant.alive = false;
              plant.growing = false;
              plant.segments = [];
              plant.apices = [];
              plant.rootNodes = [];
              plant.tickEvents = [];
              decomposedAny = true;
              senescenceCanopyChanged = true;
              senescenceRenderChanged = true;
              continue;
            }
          }
        }
        if (!plant.growing) {
          plant.tickEvents = [];
          continue;
        }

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
          if (!this._replaying) turtleRenderer.buildGeometry(plant, accepted);
          for (const p of accepted) {
            // Only aerial/marine shoots (not roots) cast shadows onto the light map.
            if (this._stampSegmentOpacity(plant, p)) opacityChanged = true;
          }
        }

        acceptedTotal += accepted.length;
        rejectedTotal += rejected.length;

        // Aggregate tick events emitted by this plant (global + per-species).
        const spEv = speciesCounter(plant.speciesId);
        for (const e of plant.tickEvents || []) {
          if (e.type && ev[e.type] !== undefined) {
            ev[e.type] += 1;
            spEv[e.type] += 1;
          }
        }
      }

      if (decomposedAny) {
        this.plants = this.plants.filter((p) => p.alive);
        this.rebuildCanopyOpacity();
        opacityChanged = true;
        this._pendingSenescenceOpacity = false;
        this._pendingSenescenceLayer = false;
        this._lastSenescenceRebuildTick = this.metrics.tickCount;
        if (!this._replaying) this._rebuildPlantLayer();
      } else if (senescenceCanopyChanged || senescenceRenderChanged) {
        const denseScene = this.metrics.totalSegments > 1500;
        if (denseScene) {
          this._pendingSenescenceOpacity = this._pendingSenescenceOpacity || senescenceCanopyChanged;
          this._pendingSenescenceLayer = this._pendingSenescenceLayer || senescenceRenderChanged;
          if (this._lastSenescenceRebuildTick < 0) this._lastSenescenceRebuildTick = this.metrics.tickCount;
          if (this.metrics.tickCount - this._lastSenescenceRebuildTick >= 64 &&
              (this._pendingSenescenceOpacity || this.metrics.growingCount === 0)) {
            if (this._pendingSenescenceOpacity) {
              this.rebuildCanopyOpacity();
              opacityChanged = true;
              this._pendingSenescenceOpacity = false;
            }
            if (this._pendingSenescenceLayer && !this._replaying) {
              this._rebuildPlantLayer();
              this._pendingSenescenceLayer = false;
            }
            this._lastSenescenceRebuildTick = this.metrics.tickCount;
          }
        } else {
          if (senescenceCanopyChanged) {
            this.rebuildCanopyOpacity();
            opacityChanged = true;
          }
          if (senescenceRenderChanged && !this._replaying) this._rebuildPlantLayer();
          this._lastSenescenceRebuildTick = this.metrics.tickCount;
        }
      }

      // (5b) Recompute directional light map ONCE at end of tick if opacity changed.
      if (opacityChanged) envGrid.recomputeLight();
      if (!this._replaying && particleSystem && typeof particleSystem.emitSenescentLeaf === 'function') {
        const wind = envGrid.getWindVector();
        for (const leaf of fallenLeaves) {
          particleSystem.emitSenescentLeaf(leaf.x, leaf.y, wind.windX);
        }
      }

      // Lightweight ambient / active-climate particle emission.
      if (!this._replaying && particleSystem) {
        const weatherTick = climateId !== 'normal' && (this.metrics.tickCount % 2 === 0);
        if (weatherTick || this.metrics.tickCount % 4 === 0) {
          const w = envGrid.getWindVector ? envGrid.getWindVector() : { windX: 0, windY: 0 };
          particleSystem.emitAmbient(appState.activeBiomeId, climateParticle, w.windX, w.windY);
        }
      }

      // (6) Update simulation metrics.
      this.metrics.tickCount += 1;
      this._recomputeAggregateMetrics();
      for (const key in evBySpecies) {
        const sEv = evBySpecies[key];
        sEv.dormant = sEv.dormantShade + sEv.dormantNutrients;
      }
      this.metrics.lastTickStatsBySpecies = evBySpecies;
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

    // ------------------------------------------------------------------
    // Canopy opacity stamping (shared by runTick and post-prune rebuilds)
    // ------------------------------------------------------------------

    /**
     * Stamps one aerial/marine segment's shade onto the grid opacity field
     * (stem opacity plus a wider foliage band on leafy crown shoots, depth >= 3).
     * Roots cast no shade.
     * @returns {boolean} True if opacity was added.
     */
    _stampSegmentOpacity(plant, s) {
      if (s.isRoot) return false;
      const envGrid = this.envGrid;
      const baseOp = plant.preset?.segmentOpacity ?? 0.25;
      const stemOpacity = Math.min(1, baseOp + (s.width || 2) * 0.02);
      // Bare leafless twigs cast far less shade than foliated branches so sunlight can reach the mid-crown.
      const opacity = s.leafDetached ? stemOpacity * 0.20 : stemOpacity;
      envGrid.addOpacity(s.x1, s.y1, s.x2, s.y2, opacity);
      const castsFoliageCrown = baseOp >= 0.35 && plant.preset?.terminal === 'leaf';
      if (castsFoliageCrown && s.depth >= 3 && !s.leafDetached) {
        const leafOp = Math.min(0.65, baseOp * 0.58);
        const c = envGrid.cell;
        envGrid.addOpacity(s.x2 - c, s.y2, s.x2 + c, s.y2, leafOp);
      }
      return true;
    }

    /**
     * Rebuilds the plant-cast opacity field from every living plant's current
     * segments. Used after discrete topology edits (pruning) so shade removal is
     * exact (incremental subtraction is impossible once cells saturate at 1.0).
     * Does not recompute light; the caller does it once.
     */
    rebuildCanopyOpacity() {
      this.envGrid.clearCanopyOpacity();
      for (const plant of this.plants) {
        if (!plant.alive || !plant.segments) continue;
        for (const s of plant.segments) this._stampSegmentOpacity(plant, s);
      }
    }

    // ------------------------------------------------------------------
    // Diurnal solar cycle
    // ------------------------------------------------------------------

    /**
     * Maps a solar phase (degrees, 0..360) to the sun angle in [0, 180]:
     * day half (0..180) sweeps East -> zenith -> West; the night half sweeps
     * back West -> East so the vector stays continuous at dawn.
     */
    static sunAngleForPhase(phaseDeg) {
      const p = ((phaseDeg % 360) + 360) % 360;
      return p <= 180 ? p : 360 - p;
    }

    /**
     * Incident light for a solar phase: NIGHT_LIGHT_FLOOR at night, rising as
     * sqrt(sin(elevation)) through twilight to 1.0 at solar noon.
     */
    static incidentLightForPhase(phaseDeg) {
      const floor = CONFIG.DIURNAL.NIGHT_LIGHT_FLOOR;
      const elev = Math.sin((phaseDeg * Math.PI) / 180);
      if (elev <= 0) return floor;
      return floor + (1 - floor) * Math.sqrt(elev);
    }

    /** Day-half solar time matching a sun angle (0 deg -> 0.0, 90 -> 0.25, 180 -> 0.5). */
    static solarTimeForAngle(deg) {
      return Math.max(0, Math.min(180, Number(deg) || 0)) / 360;
    }

    /**
     * Advances `appState.solarTime` by `dt * diurnalSpeed / DAY_SECONDS` and
     * drives the grid sun. The light map is recomputed only when the phase
     * crosses a new ANGLE_QUANTUM_DEG (2 deg) step. External sun edits (VECTOR
     * drag, Sun Compass, scene import) are adopted into solarTime so the cycle
     * continues from the user's sun instead of snapping back.
     * When the cycle is switched off, full daylight is restored once.
     * @returns {boolean} True if the light map was recomputed.
     */
    _advanceDiurnal(dt) {
      const { appState, envGrid } = this;
      if (!appState.diurnalEnabled) {
        if (this._solarApplied) {
          this._solarApplied = null;
          envGrid.setIncidentLight(1);
          envGrid.recomputeLight();
          return true;
        }
        return false;
      }

      this._advancingDiurnal = true;
      if (this._solarApplied && Math.abs(envGrid.getLightAngleDeg() - this._solarApplied.deg) > 1e-6) {
        appState.solarTime = SimulationEngine.solarTimeForAngle(envGrid.getLightAngleDeg());
      }

      const speed = appState.diurnalSpeed ?? 1;
      appState.solarTime = appState.solarTime + (dt * speed) / CONFIG.DIURNAL.DAY_SECONDS;
      this._advancingDiurnal = false;

      const q = CONFIG.DIURNAL.ANGLE_QUANTUM_DEG;
      const step = Math.floor((appState.solarTime * 360) / q);
      if (this._solarApplied && step === this._solarApplied.step) return false;

      const phaseDeg = step * q;
      envGrid.setIncidentLight(SimulationEngine.incidentLightForPhase(phaseDeg));
      envGrid.setLightAngleDeg(SimulationEngine.sunAngleForPhase(phaseDeg)); // single recompute
      this._solarApplied = { step, deg: envGrid.getLightAngleDeg() };
      return true;
    }

    /**
     * Read-only solar telemetry for HUD widgets (Sun Compass, ambient tint).
     * @returns {{ enabled: boolean, solarTime: number, angleDeg: number, incidentLight: number, isNight: boolean }}
     */
    getSolarState() {
      const t = this.appState.solarTime ?? 0.25;
      return {
        enabled: Boolean(this.appState.diurnalEnabled),
        solarTime: t,
        angleDeg: this.envGrid.getLightAngleDeg(),
        incidentLight: this.envGrid.getIncidentLight(),
        isNight: Boolean(this.appState.diurnalEnabled) && t >= 0.5
      };
    }

    // ------------------------------------------------------------------
    // Interactive pruning
    // ------------------------------------------------------------------

    /**
     * Cuts aerial/marine segments of living plants within `radius` px of
     * (px, py), plus every segment that grows from a cut tip (descendant
     * subtree). In normal mode the collar segment starting at the seed point
     * is protected so the plant regrows unless only a bare stump/leafless base
     * remains and the cut lands directly on it; with `opts.uproot = true`
     * (Shift / right-click), any touched plant is uprooted with its roots.
     *
     * @param {number} px @param {number} py Canvas pixel coordinates.
     * @param {number} [radius=CONFIG.PRUNE_RADIUS_PX] Cut radius in px (clamped 2..120).
     * @param {{ uproot?: boolean }} [opts]
     * @returns {{ prunedCount: number, cutSegments: number, freedNutrients: number, uprootedCount: number }}
     */
    pruneAt(px, py, radius = CONFIG.PRUNE_RADIUS_PX, opts = {}) {
      const result = { prunedCount: 0, cutSegments: 0, freedNutrients: 0, uprootedCount: 0 };
      const x = Number(px);
      const y = Number(py);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return result;
      const r = Math.max(2, Math.min(120, Number(radius) || CONFIG.PRUNE_RADIUS_PX));
      const uprootMode = Boolean(opts && opts.uproot);

      let litter = 0;
      const toUproot = [];
      for (const plant of this.plants) {
        if (!plant.alive || !Array.isArray(plant.segments)) continue;
        if (uprootMode) {
          if (this._hitsPlantAny(plant, x, y, r)) toUproot.push(plant);
          continue;
        }
        const hits = this._pruneHits(plant, x, y, r);
        if (!hits.length) {
          if (
            this._hitsPlantAny(plant, x, y, r) &&
            (this._isBareStump(plant) || this._isLeaflessMature(plant))
          ) {
            toUproot.push(plant);
          }
          continue;
        }

        let removed;
        if (typeof plant.pruneBranch === 'function') {
          removed = plant.pruneBranch(hits, { x, y, radius: r });
        } else {
          removed = this._pruneSubtreeFallback(plant, hits, x, y, r);
        }
        const count = Array.isArray(removed) ? removed.length : Math.max(0, Number(removed) || 0);
        if (count <= 0) continue;

        result.prunedCount += 1;
        result.cutSegments += count;
        litter += Array.isArray(removed)
          ? removed.reduce((acc, s) => acc + 0.004 * Math.max(1, s.width || 1), 0)
          : 0.006 * count;
      }

      if (toUproot.length > 0) {
        for (const plant of toUproot) {
          const segCount = plant.segments.length;
          litter += this._computePlantBiomass(plant);
          this._clearPlantBody(plant);
          result.prunedCount += 1;
          result.cutSegments += Math.max(1, segCount);
          result.uprootedCount += 1;
        }
        this.plants = this.plants.filter((p) => p.alive);
      }

      if (result.cutSegments > 0) {
        this.rebuildCanopyOpacity();
        this.envGrid.recomputeLight();
        this._pendingSenescenceOpacity = false;
        this._pendingSenescenceLayer = false;
        result.freedNutrients = this._returnLitterNutrients(x, y, Math.min(0.8, litter));
        if (!this._replaying) this._rebuildPlantLayer();
        this._recomputeAggregateMetrics();
        if (!this._replaying && this.metrics.tickCount > 0) {
          if (uprootMode) {
            this.recordEnvAction('p', Math.round(x), Math.round(y), Math.round(r), 1);
          } else {
            this.recordEnvAction('p', Math.round(x), Math.round(y), Math.round(r));
          }
        }
      }
      this.lastPrune = { ...result };
      return result;
    }

    /** Completely removes a living plant (stump + roots) and recycles its biomass. */
    uprootPlant(plant) {
      if (!plant || !plant.alive) {
        return { uprooted: false, cutSegments: 0, freedNutrients: 0 };
      }
      const px = plant.x;
      const py = plant.y;
      const spId = plant.speciesId || '';
      const segCount = Array.isArray(plant.segments) ? plant.segments.length : 0;
      const litter = this._computePlantBiomass(plant);
      this._clearPlantBody(plant);
      this.plants = this.plants.filter((p) => p.alive);
      this.rebuildCanopyOpacity();
      this.envGrid.recomputeLight();
      this._pendingSenescenceOpacity = false;
      this._pendingSenescenceLayer = false;
      const freedNutrients = this._returnLitterNutrients(px, py, Math.min(0.8, litter));
      if (!this._replaying) {
        this._rebuildPlantLayer();
        this.particleSystem?.emitPruneEffect?.(px, py, { cutSegments: Math.max(1, segCount) });
      }
      this._recomputeAggregateMetrics();
      if (!this._replaying && this.metrics.tickCount > 0) {
        this.recordEnvAction('u', Math.round(px), Math.round(py), spId);
      }
      return { uprooted: true, cutSegments: Math.max(1, segCount), freedNutrients };
    }

    _clearPlantBody(plant) {
      plant.alive = false;
      plant.growing = false;
      plant.segments = [];
      plant.apices = [];
      plant.rootNodes = [];
    }

    _computePlantBiomass(plant) {
      const segs = Array.isArray(plant.segments) ? plant.segments : [];
      let litter = 0.04;
      for (const s of segs) {
        litter += (s.isRoot ? 0.003 : 0.005) * Math.max(1, s.width || 1);
      }
      return Math.min(0.8, litter);
    }

    _recyclePlantBiomass(plant) {
      return this._returnLitterNutrients(plant.x, plant.y, this._computePlantBiomass(plant));
    }

    _hitsPlantAny(plant, x, y, r) {
      const dx = (plant.x || 0) - x;
      const dy = (plant.y || 0) - y;
      if (dx * dx + dy * dy <= r * r) return true;
      const segs = plant.segments || [];
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const reach = r + (s.width || 0) * 0.5;
        if (SimulationEngine._pointSegmentDistSq(x, y, s.x1, s.y1, s.x2, s.y2) <= reach * reach) {
          return true;
        }
      }
      return false;
    }

    _isBareStump(plant) {
      const segs = plant.segments || [];
      return segs.every((s) => s.isRoot || (s.x1 === plant.x && s.y1 === plant.y));
    }

    _isLeaflessMature(plant) {
      if (plant.preset?.terminal !== 'leaf' || plant.growing) return false;
      let hasLeafBearing = false;
      for (const s of plant.segments || []) {
        if (s.isRoot) continue;
        const lb = s.leafBearing ?? (plant.speciesId === 'forest_pioneer' || s.depth >= 3 || s.isTerminal);
        if (lb) {
          hasLeafBearing = true;
          if (!s.leafDetached) return false;
        }
      }
      return hasLeafBearing;
    }

    _findLivingPlantNear(x, y, speciesId = '') {
      let best = null;
      let bestD2 = 36 * 36;
      for (const p of this.plants) {
        if (!p.alive) continue;
        if (speciesId && p.speciesId !== speciesId) continue;
        const d2 = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
        if (d2 <= bestD2) { bestD2 = d2; best = p; }
      }
      return best;
    }

    /** Indices of a plant's aerial segments within `r` px of (x, y), excluding the seed collar. */
    _pruneHits(plant, x, y, r) {
      const hits = [];
      const segs = plant.segments;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (s.isRoot) continue;
        if (s.x1 === plant.x && s.y1 === plant.y) continue; // protected collar
        const reach = r + (s.width || 0) * 0.5;
        if (SimulationEngine._pointSegmentDistSq(x, y, s.x1, s.y1, s.x2, s.y2) <= reach * reach) {
          hits.push(i);
        }
      }
      return hits;
    }

    /** Squared distance from point (px, py) to segment (x1, y1)-(x2, y2). */
    static _pointSegmentDistSq(px, py, x1, y1, x2, y2) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = x1 + t * dx - px;
      const ey = y1 + t * dy - py;
      return ex * ex + ey * ey;
    }

    /**
     * Engine-side cascade used until LSystemEngine ships `pruneBranch`.
     * Segment connectivity is exact: a child segment starts at the precise
     * coordinates where its parent ended (apex.x = p.x2 on commit), so the
     * subtree is found by walking tip -> origin links. Shoot apices on removed
     * tips or inside the cut zone are dropped too.
     * @returns {object[]} Removed segments.
     */
    _pruneSubtreeFallback(plant, hits, x, y, r) {
      const segs = plant.segments;
      const key = (px, py) => px + ',' + py;
      const byOrigin = new Map();
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (s.isRoot) continue;
        const k = key(s.x1, s.y1);
        let list = byOrigin.get(k);
        if (!list) { list = []; byOrigin.set(k, list); }
        list.push(i);
      }

      const removedIdx = new Set();
      const queue = hits.slice();
      while (queue.length) {
        const i = queue.pop();
        if (removedIdx.has(i)) continue;
        removedIdx.add(i);
        const children = byOrigin.get(key(segs[i].x2, segs[i].y2));
        if (children) for (const c of children) if (!removedIdx.has(c)) queue.push(c);
      }

      const removed = [];
      const kept = [];
      const deadTips = new Set();
      for (let i = 0; i < segs.length; i++) {
        if (removedIdx.has(i)) {
          removed.push(segs[i]);
          deadTips.add(key(segs[i].x2, segs[i].y2));
        } else {
          kept.push(segs[i]);
        }
      }
      // Tips still owned by surviving segments must keep their apices.
      for (const s of kept) deadTips.delete(key(s.x2, s.y2));

      const r2 = r * r;
      plant.segments = kept;
      plant.apices = (plant.apices || []).filter((a) => {
        if (a.kind === 'root') return true;
        if (deadTips.has(key(a.x, a.y))) return false;
        const atSeed = a.x === plant.x && a.y === plant.y;
        const ddx = a.x - x;
        const ddy = a.y - y;
        return atSeed || ddx * ddx + ddy * ddy > r2;
      });
      plant.moduleCount = Math.max(1, (plant.moduleCount || 1) - removed.length);
      if (plant.apices.length === 0) plant.growing = false;
      return removed;
    }

    /**
     * Enforces physical rock impact on existing plants after painting ROCK cells:
     * crushes non-lithophyte plants whose base is buried, prunes aerial subtrees
     * intersecting rock, and severs buried root segments / rootNodes.
     * @returns {{ crushedPlants: number, cutSegments: number }}
     */
    applyRockImpact(cx, cy, radius = 2) {
      const out = { crushedPlants: 0, cutSegments: 0 };
      if (!this.plants.length) return out;
      const envGrid = this.envGrid;
      const cell = envGrid.cell;
      const px = (cx + 0.5) * cell;
      const py = (cy + 0.5) * cell;
      const rPx = (radius + 0.5) * cell;
      let changed = false;

      for (const plant of this.plants) {
        if (!plant.alive) continue;
        const anchors = plant.preset?.anchorSubstrates;
        const isRockAnchor = Array.isArray(anchors) && anchors.includes(CONFIG.SUBSTRATES.ROCK);
        const baseCell = envGrid.getCellAt(plant.x, plant.y);

        if (baseCell && baseCell.isObstacle && !isRockAnchor) {
          plant.alive = false;
          plant.growing = false;
          out.cutSegments += (plant.segments || []).length;
          plant.segments = [];
          plant.apices = [];
          plant.rootNodes = [];
          out.crushedPlants += 1;
          changed = true;
          continue;
        }

        const segs = Array.isArray(plant.segments) ? plant.segments : [];
        const aerialHits = [];
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          if (s.isRoot) continue;
          const tip = envGrid.getCellAt(s.x2, s.y2);
          const mid = envGrid.getCellAt((s.x1 + s.x2) * 0.5, (s.y1 + s.y2) * 0.5);
          const start = envGrid.getCellAt(s.x1, s.y1);
          const isAnchorCollar = isRockAnchor && s.x1 === plant.x && s.y1 === plant.y;
          const hit = isAnchorCollar
            ? Boolean((tip && tip.isObstacle) || (mid && mid.isObstacle))
            : Boolean((start && start.isObstacle) || (mid && mid.isObstacle) || (tip && tip.isObstacle));
          if (hit) aerialHits.push(i);
        }

        if (aerialHits.length > 0) {
          const removed = typeof plant.pruneBranch === 'function'
            ? plant.pruneBranch(aerialHits, { x: px, y: py, radius: rPx, fromRock: true })
            : this._pruneSubtreeFallback(plant, aerialHits, px, py, rPx);
          const cnt = Array.isArray(removed) ? removed.length : Math.max(0, Number(removed) || 0);
          if (cnt > 0) {
            out.cutSegments += cnt;
            changed = true;
          }
        }

        const rootCut = this._pruneBuriedRoots(plant);
        if (rootCut > 0) {
          out.cutSegments += rootCut;
          changed = true;
        }
      }

      if (changed) {
        if (out.crushedPlants > 0) {
          this.plants = this.plants.filter((p) => p.alive);
        }
        this.rebuildCanopyOpacity();
        envGrid.recomputeLight();
        if (!this._replaying) {
          this._rebuildPlantLayer();
          if (out.cutSegments > 0) this.particleSystem?.emitPruneEffect?.(px, py, out);
        }
        this._recomputeAggregateMetrics();
      }
      return out;
    }

    /**
     * Removes and recycles rock-anchored plants (lichens, elevated corals) whose
     * supporting ROCK cells were erased, preventing plants from floating in AIR/WATER.
     * @returns {{ removedPlants: number, cutSegments: number, freedNutrients: number }}
     */
    applyRockEraseImpact(cx, cy, radius = 2) {
      const out = { removedPlants: 0, cutSegments: 0, freedNutrients: 0 };
      if (!this.plants.length) return out;
      const envGrid = this.envGrid;
      const cell = envGrid.cell;
      const px = (cx + 0.5) * cell;
      const py = (cy + 0.5) * cell;
      let totalLitter = 0;

      for (const plant of this.plants) {
        if (!plant.alive) continue;
        const anchors = Array.isArray(plant.preset?.anchorSubstrates)
          ? plant.preset.anchorSubstrates
          : null;
        const baseCell = envGrid.getCellAt(plant.x, plant.y);
        const supported = Boolean(
          baseCell && (
            baseCell.isObstacle
              ? (!anchors || anchors.includes(CONFIG.SUBSTRATES.ROCK))
              : (baseCell.isAnchorable && (!anchors || anchors.includes(baseCell.substrateType)))
          )
        );
        if (supported) continue;

        const segCount = Array.isArray(plant.segments) ? plant.segments.length : 0;
        totalLitter += this._computePlantBiomass(plant);
        this._clearPlantBody(plant);
        if (this.metrics.tickCount === 0 && !this._replaying && Array.isArray(this._spawnedSeeds)) {
          const idx = this._spawnedSeeds.findIndex(
            (s) => !s.bornTick && s.x === plant.x && s.y === plant.y && s.speciesId === plant.speciesId
          );
          if (idx >= 0) this._spawnedSeeds.splice(idx, 1);
        }
        out.removedPlants += 1;
        out.cutSegments += Math.max(1, segCount);
      }

      if (out.removedPlants > 0) {
        this.plants = this.plants.filter((p) => p.alive);
        this.rebuildCanopyOpacity();
        envGrid.recomputeLight();
        this._pendingSenescenceOpacity = false;
        this._pendingSenescenceLayer = false;
        out.freedNutrients = this._returnLitterNutrients(px, py, Math.min(0.8, totalLitter));
        if (!this._replaying) {
          this._rebuildPlantLayer();
          this.particleSystem?.emitPruneEffect?.(px, py, out);
        }
        this._recomputeAggregateMetrics();
      }
      return out;
    }

    /** Severs root segments intersecting rocks (plus descendants) and updates rootNodes. */
    _pruneBuriedRoots(plant) {
      const segs = Array.isArray(plant.segments) ? plant.segments : [];
      const envGrid = this.envGrid;
      const rootHits = [];
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (!s.isRoot) continue;
        const tip = envGrid.getCellAt(s.x2, s.y2);
        const mid = envGrid.getCellAt((s.x1 + s.x2) * 0.5, (s.y1 + s.y2) * 0.5);
        if ((tip && tip.isObstacle) || (mid && mid.isObstacle)) rootHits.push(i);
      }
      if (!rootHits.length && !plant.rootNodes?.length) return 0;

      const removedIdx = new Set(rootHits);
      if (rootHits.length > 0) {
        const key = (px, py) => px + ',' + py;
        const byOrigin = new Map();
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          if (!s.isRoot) continue;
          const k = key(s.x1, s.y1);
          let list = byOrigin.get(k);
          if (!list) { list = []; byOrigin.set(k, list); }
          list.push(i);
        }
        const queue = rootHits.slice();
        while (queue.length) {
          const idx = queue.pop();
          const children = byOrigin.get(key(segs[idx].x2, segs[idx].y2));
          if (children) for (const c of children) if (!removedIdx.has(c)) { removedIdx.add(c); queue.push(c); }
        }
        const deadRootTips = new Set();
        const kept = [];
        for (let i = 0; i < segs.length; i++) {
          if (removedIdx.has(i)) deadRootTips.add(key(segs[i].x2, segs[i].y2));
          else kept.push(segs[i]);
        }
        for (const s of kept) if (s.isRoot) deadRootTips.delete(key(s.x2, s.y2));
        plant.segments = kept;
        plant.apices = (plant.apices || []).filter((a) => {
          if (a.kind !== 'root') return true;
          if (deadRootTips.has(key(a.x, a.y))) return false;
          return !envGrid.getCellAt(a.x, a.y)?.isObstacle;
        });
        plant.moduleCount = Math.max(1, (plant.moduleCount || 1) - removedIdx.size);
        if (plant.apices.length === 0) plant.growing = false;
      }

      if (Array.isArray(plant.rootNodes) && plant.rootNodes.length) {
        const liveRootTips = new Set(
          (plant.segments || []).filter((s) => s.isRoot).map((s) => `${s.x2},${s.y2}`)
        );
        plant.rootNodes = plant.rootNodes.filter((rn) =>
          !envGrid.getCellAt(rn.x, rn.y)?.isObstacle &&
          (removedIdx.size === 0 || liveRootTips.has(`${rn.x},${rn.y}`))
        );
      }
      return removedIdx.size;
    }

    /**
     * Returns pruned litter to the first open substrate cell below (x, y) in the
     * cut column and its two neighbors.
     * @returns {number} Nutrients actually added (after the [0, 1] cell clamp).
     */
    _returnLitterNutrients(x, y, amount) {
      if (!(amount > 0)) return 0;
      const envGrid = this.envGrid;
      const cell = envGrid.cell;
      const cx0 = Math.floor(x / cell);
      const cyStart = Math.max(0, Math.floor(y / cell));
      const share = amount / 3;
      let added = 0;
      for (let cx = cx0 - 1; cx <= cx0 + 1; cx++) {
        if (cx < 0 || cx >= envGrid.cols) continue;
        for (let cy = cyStart; cy < envGrid.rows; cy++) {
          const c = envGrid.cells[envGrid._idx(cx, cy)];
          if (c.isObstacle || !c.isAnchorable) continue;
          const before = c.nutrients;
          envGrid.addNutrients(cx, cy, share, false);
          added += c.nutrients - before;
          break;
        }
      }
      return added;
    }

    /**
     * Redraws the cached plant layer after a topology edit. Prefers
     * `turtleRenderer.rebuildAll(plants)` when available; otherwise clears the
     * layer and replays every plant's committed segments through buildGeometry.
     * Never called from the per-frame draw path.
     */
    _rebuildPlantLayer() {
      const tr = this.turtleRenderer;
      if (typeof tr.rebuildAll === 'function') {
        tr.rebuildAll(this.plants);
        return;
      }
      if (typeof tr.clearLayer === 'function') tr.clearLayer();
      for (const plant of this.plants) {
        if (plant.alive && plant.segments && plant.segments.length) {
          tr.buildGeometry(plant, plant.segments);
        }
      }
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

      const energyCap = plant.growing ? 1.35 : 0.95;
      if (plant.energy >= energyCap) return;

      const cell = envGrid.cell;
      const nodes = Array.isArray(plant.rootNodes) ? plant.rootNodes : [];
      let totalTaken = 0;
      const maxPerTick = plant.growing ? 0.14 : 0.12;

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

      // Trajectory intersects an obstacle cell. Skip the Bresenham raycast on
      // open scenes with no rocks (identical result, much cheaper per segment).
      if (envGrid.hasObstacles() && this.segmentHitsObstacle(p.x1, p.y1, p.x2, p.y2)) {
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
      plant.bornTick = this.metrics.tickCount;
      this.plants.push(plant);
      const seedRec = { x: plant.x, y: plant.y, speciesId: plant.speciesId };
      if (plant.bornTick > 0) seedRec.bornTick = plant.bornTick;
      this._spawnedSeeds.push(seedRec);
      this._recomputeAggregateMetrics();
      if (!this._replaying && this.particleSystem) {
        // Biome-specific burst style (soil/bubbles/dust).
        this.particleSystem.emitSeedPlant(spawnX, spawnY, plant.biomeId || preset.biomeId);
      }
      return plant;
    }

    /** Resets the entire simulation for a given biome. */
    reset(biomeId) {
      this.plants = [];
      this._spawnedSeeds = [];
      this._pendingSenescenceOpacity = false;
      this._pendingSenescenceLayer = false;
      this._lastSenescenceRebuildTick = -1;
      this._accumulator = 0;
      this.metrics.tickCount = 0;
      this.metrics.lastTickStats = { proposed: 0, accepted: 0, rejected: 0 };
      this.metrics.lastTickStatsBySpecies = {};
      this.lsystemEngine.resetSequence?.();
      this._timeline = [];
      this._initialEnv = null;
      if (this.appState) {
        if ('selectedPlantId' in this.appState) this.appState.selectedPlantId = null;
        if ('activeClimate' in this.appState) this.appState.activeClimate = 'normal';
      }
      this._initialParams = this._captureAppParams();
      this.envGrid.reset(biomeId);
      this.turtleRenderer.clearLayer();
      if (this.particleSystem) this.particleSystem.reset();
      global.Ecosystems?.clearCustomSpecies?.();
      if (this.appState && this.appState.activeSpeciesId &&
          !global.Ecosystems?.getSpecies?.(this.appState.activeSpeciesId)) {
        const list = global.Ecosystems?.getSpeciesByBiome?.(this.appState.activeBiomeId) || [];
        this.appState.activeSpeciesId = list.length ? list[0].id : null;
      }
      this._recomputeAggregateMetrics();
    }

    /** Draws the cached plant layer plus dynamic dormancy indicators. */
    draw() {
      this.turtleRenderer.drawAll(this.plants, this.envGrid);
    }

    getMetrics() {
      return { ...this.metrics };
    }

    /**
     * Returns per-tick event telemetry and live specimen/apex counts scoped to
     * either a selected living plant (when matching `speciesId`) or a species.
     * @param {{ speciesId?: string|null, plantId?: string|null }} [query]
     */
    getTelemetryFor({ speciesId = null, plantId = null } = {}) {
      const zeroStats = () => ({
        grown: 0, branched: 0, dormantShade: 0, dormantNutrients: 0,
        blocked: 0, matured: 0, awake: 0, dormant: 0
      });

      const selectedPlant = plantId != null
        ? (this.plants || []).find((p) => p.alive && p.id != null && String(p.id) === String(plantId))
        : null;
      const targetSpecies = (selectedPlant && (!speciesId || selectedPlant.speciesId === speciesId))
        ? selectedPlant.speciesId
        : speciesId;

      let plantCount = 0;
      let growingCount = 0;
      let activeApices = 0;
      let dormantApices = 0;
      let inhibitedApices = 0;
      for (const p of this.plants || []) {
        if (!p.alive || (targetSpecies && p.speciesId !== targetSpecies)) continue;
        plantCount += 1;
        if (p.growing) growingCount += 1;
        for (const a of p.apices || []) {
          if (a.state === 'ACTIVE') activeApices += 1;
          else if (a.state === 'DORMANT') dormantApices += 1;
          else if (a.state === 'INHIBITED' || a.auxinSuppressed) inhibitedApices += 1;
        }
      }

      if (selectedPlant && selectedPlant.speciesId === targetSpecies) {
        const stats = zeroStats();
        for (const e of selectedPlant.tickEvents || []) {
          if (e.type && stats[e.type] !== undefined) stats[e.type] += 1;
        }
        stats.dormant = stats.dormantShade + stats.dormantNutrients;
        return {
          scope: 'plant',
          speciesId: targetSpecies,
          plantId: selectedPlant.id,
          growing: Boolean(selectedPlant.growing),
          plantCount,
          growingCount,
          activeApices,
          dormantApices,
          inhibitedApices,
          stats
        };
      }

      const spStats = targetSpecies && this.metrics.lastTickStatsBySpecies
        ? this.metrics.lastTickStatsBySpecies[targetSpecies]
        : null;
      const stats = spStats ? { ...zeroStats(), ...spStats } : zeroStats();
      return {
        scope: 'species',
        speciesId: targetSpecies,
        plantId: null,
        growing: growingCount > 0,
        plantCount,
        growingCount,
        activeApices,
        dormantApices,
        inhibitedApices,
        stats
      };
    }

    /**
     * Captures a downscaled 2.4:1 thumbnail of the p5 canvas (width x height).
     * Returns a Data URL (webp with jpeg fallback) or null when DOM is absent.
     * @param {number} [width=336] @param {number} [height=140]
     * @returns {string|null}
     */
    captureThumbnail(width = 336, height = 140) {
      try {
        if (typeof document === 'undefined' || !document.querySelector) return null;
        const src = document.querySelector('#canvas-root canvas');
        if (!src || typeof document.createElement !== 'function') return null;

        const off = document.createElement('canvas');
        off.width = width;
        off.height = height;
        const ctx = off.getContext && off.getContext('2d');
        if (!ctx) return null;
        if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = false;
        // Crop the world (bottom CANVAS_HEIGHT rows): the canvas may carry a
        // visual sky band above it (sketch.js skyExtra).
        const sy = Math.max(0, (src.height || 0) - CONFIG.CANVAS_HEIGHT);
        if (sy > 0) ctx.drawImage(src, 0, sy, src.width, src.height - sy, 0, 0, width, height);
        else ctx.drawImage(src, 0, 0, width, height);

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
    // Timeline capture & chronological replay (faithful scene links)
    // ------------------------------------------------------------------
    _captureAppParams() {
      const s = this.appState || {};
      const out = {
        tropismStrength: Math.round((s.tropismStrength ?? 0.5) * 1000) / 1000,
        nutrientAvailability: Math.round((s.nutrientAvailability ?? 0.7) * 1000) / 1000,
        growthSpeed: Math.round((s.growthSpeed ?? 1.0) * 1000) / 1000,
        diurnalEnabled: Boolean(s.diurnalEnabled),
        solarTime: Math.round((s.solarTime ?? 0.25) * 10000) / 10000,
        diurnalSpeed: Math.round((s.diurnalSpeed ?? 1.0) * 1000) / 1000,
        isPaused: Boolean(s.isPaused)
      };
      if (s.activeClimate && s.activeClimate !== 'normal') {
        out.activeClimate = s.activeClimate;
      }
      return out;
    }

    _hasNonDefaultParams(p) {
      return (
        Math.abs((p.tropismStrength ?? 0.5) - 0.5) > 1e-4 ||
        Math.abs((p.nutrientAvailability ?? 0.7) - 0.7) > 1e-4 ||
        Math.abs((p.growthSpeed ?? 1.0) - 1.0) > 1e-4 ||
        Boolean(p.diurnalEnabled) ||
        Math.abs((p.diurnalSpeed ?? 1.0) - 1.0) > 1e-4 ||
        Math.abs((p.solarTime ?? 0.25) - 0.25) > 1e-4 ||
        Boolean(p.isPaused) ||
        Boolean(p.activeClimate && p.activeClimate !== 'normal')
      );
    }

    _applyAppParams(p, includePaused = false) {
      if (!p || !this.appState) return;
      const s = this.appState;
      if (p.tropismStrength !== undefined) s.tropismStrength = p.tropismStrength;
      if (p.nutrientAvailability !== undefined) s.nutrientAvailability = p.nutrientAvailability;
      if (p.growthSpeed !== undefined) s.growthSpeed = p.growthSpeed;
      if (p.diurnalEnabled !== undefined) s.diurnalEnabled = Boolean(p.diurnalEnabled);
      if (p.solarTime !== undefined) s.solarTime = p.solarTime;
      if (p.diurnalSpeed !== undefined) s.diurnalSpeed = p.diurnalSpeed;
      if (p.activeClimate !== undefined) {
        s.activeClimate = p.activeClimate;
        const c = global.Ecosystems?.getClimate?.(s.activeBiomeId, s.activeClimate);
        this.envGrid?.setWeatherProfile?.(c ? c.weatherProfile : 'normal');
        this.envGrid?.setClimateLightMod?.(c ? c.lightMod : 1);
      }
      if (includePaused && p.isPaused !== undefined) s.isPaused = Boolean(p.isPaused);
    }

    _onAppParamChange(key) {
      if (key === 'activeClimate') {
        const s = this.appState;
        const c = global.Ecosystems?.getClimate?.(s.activeBiomeId, s.activeClimate || 'normal');
        this.envGrid?.setWeatherProfile?.(c ? c.weatherProfile : 'normal');
        this.envGrid?.setClimateLightMod?.(c ? c.lightMod : 1);
      }
      if (this._replaying || this._advancingDiurnal) return;
      const TRACKED = ['tropismStrength', 'nutrientAvailability', 'growthSpeed', 'diurnalEnabled', 'diurnalSpeed', 'solarTime', 'activeClimate'];
      if (!TRACKED.includes(key)) return;
      if (this.metrics.tickCount === 0) {
        this._initialParams = this._captureAppParams();
        return;
      }
      this.recordEnvAction('a', key, this.appState[key]);
    }

    /** Snapshots tick-0 environment before any mid-run brush edit mutates envGrid. */
    prepareEnvAction() {
      if (!this._replaying && this.metrics.tickCount > 0 && !this._initialEnv) {
        this._initialEnv = this.envGrid.exportOverrides();
      }
    }

    /** Records an interactive edit into the replay timeline (coalesced by tick). */
    recordEnvAction(kind, ...args) {
      if (this._replaying) return;
      const tick = this.metrics.tickCount;
      if (tick === 0) {
        this._initialEnv = this.envGrid.exportOverrides();
        return;
      }
      if (!this._initialEnv) this._initialEnv = this.envGrid.exportOverrides();
      const tl = this._timeline;
      const last = tl.length ? tl[tl.length - 1] : null;
      if (last && last[1] === tick && last[0] === kind) {
        if (kind === 'l' || kind === 'c' || kind === 'w' || (kind === 'a' && last[2] === args[0])) {
          tl[tl.length - 1] = [kind, tick, ...args];
          return;
        }
        if ((kind === 'o' || kind === 'f') &&
            last.length === args.length + 2 &&
            args.every((v, i) => last[i + 2] === v)) {
          return;
        }
      }
      if (tl.length < 800) tl.push([kind, tick, ...args]);
    }

    _applyTimelineEvent(ev) {
      if (!Array.isArray(ev) || ev.length < 2) return;
      const kind = ev[0];
      if (kind === 'p') {
        this.pruneAt(ev[2], ev[3], ev[4], ev[5] ? { uproot: true } : undefined);
      } else if (kind === 'u') {
        const target = this._findLivingPlantNear(ev[2], ev[3], ev[4] || '');
        if (target) this.uprootPlant(target);
      } else if (kind === 'o') {
        const paint = Boolean(ev[4]);
        const r = ev[5] ?? 2;
        const changed = this.envGrid.paintObstacleCircle?.(ev[2], ev[3], paint, r);
        if (paint && changed > 0) this.applyRockImpact(ev[2], ev[3], r);
        else if (!paint && changed > 0) this.applyRockEraseImpact(ev[2], ev[3], r);
      } else if (kind === 'f') {
        this.envGrid.applyFertilizerCircle?.(ev[2], ev[3], ev[4] ?? 2);
      } else if (kind === 'l') {
        this.envGrid.setLightDirection(ev[2], ev[3]);
      } else if (kind === 'c') {
        this.envGrid.setAllWaterFlow?.(ev[2], ev[3]);
      } else if (kind === 'w') {
        this.envGrid.setWindVector?.(ev[2], ev[3]);
      } else if (kind === 'a' && typeof ev[2] === 'string') {
        if (ev[2] in this.appState) this.appState[ev[2]] = ev[3];
      }
    }

    // ------------------------------------------------------------------
    // Scene serialization (v1 contract)
    // ------------------------------------------------------------------
    exportScene() {
      // Preserve exact plant sequence & bornTick so replay PRNG and shade timing match 1:1.
      const seeds = this._spawnedSeeds.length > 0
        ? this._spawnedSeeds.map((s) => ({ ...s }))
        : this.plants.map((p) => {
          const s = { x: p.x, y: p.y, speciesId: p.speciesId };
          if (p.bornTick > 0) s.bornTick = p.bornTick;
          return s;
        });

      // Collect custom species definitions used by spawned/active plants (Option B
      // round-trip). Deduplicated by speciesId.
      const customSpecies = [];
      const seenCustom = new Set();
      for (const item of [...this.plants, ...seeds]) {
        const sp = item.speciesId;
        if (!sp || seenCustom.has(sp)) continue;
        const preset = global.Ecosystems?.getSpecies?.(sp);
        if (preset && preset.isCustom) {
          seenCustom.add(sp);
          // Shallow copy (custom presets are frozen).
          customSpecies.push({ ...preset });
        }
      }

      const hasMidEnvEdits = this._timeline.some(
        (e) => e[0] === 'o' || e[0] === 'f' || e[0] === 'l' || e[0] === 'c' || e[0] === 'w'
      );
      const environment = (hasMidEnvEdits && this._initialEnv)
        ? this._initialEnv
        : this.envGrid.exportOverrides();

      const out = {
        version: 1,
        biomeId: this.appState.activeBiomeId,
        environment,
        seeds,
        customSpecies
      };

      const ticks = this.metrics.tickCount;
      if (ticks > 0) out.tickCount = ticks;

      const initParams = this._initialParams || this._captureAppParams();
      const exportedParams = { ...initParams, isPaused: Boolean(this.appState.isPaused) };
      if (ticks > 0 || this._hasNonDefaultParams(exportedParams)) {
        out.appParams = exportedParams;
      }

      if (this._timeline.length > 0) {
        out.events = this._timeline.map((e) => e.slice());
      }
      return out;
    }

    /**
     * Reconstructs a scene from a v1 payload. Replays chronological planting,
     * pruning, and parameter timeline deterministically when `tickCount > 0`.
     */
    importScene(payload) {
      if (!payload || payload.version !== 1) {
        console.warn('[SimulationEngine] escena inválida o versión no soportada');
        return false;
      }
      const biomeId = payload.biomeId || CONFIG.BIOMES.FOREST;
      this._replaying = true;
      try {
        this.appState.activeBiomeId = biomeId;
        this.reset(biomeId);

        if (payload.appParams) this._applyAppParams(payload.appParams, false);
        if (payload.environment) this.envGrid.importOverrides(payload.environment);

        this._initialEnv = this.envGrid.exportOverrides();
        this._initialParams = this._captureAppParams();

        // Register custom species before spawning seeds (Option B).
        (payload.customSpecies || []).forEach((sp) => {
          global.Ecosystems?.registerCustomSpecies?.(sp.biomeId || biomeId, sp);
        });

        const seeds = Array.isArray(payload.seeds) ? payload.seeds : [];
        const events = Array.isArray(payload.events) ? payload.events : [];
        const targetTicks = payload.tickCount > 0
          ? Math.min(2400, Math.max(0, Math.trunc(payload.tickCount)))
          : 0;

        if (targetTicks === 0) {
          seeds.forEach((s) => this.spawnPlant(s.x, s.y, s.speciesId));
          events.forEach((ev) => this._applyTimelineEvent(ev));
          if (payload.appParams && payload.appParams.isPaused !== undefined) {
            this.appState.isPaused = Boolean(payload.appParams.isPaused);
          }
          this._timeline = events.map((e) => e.slice());
          return true;
        }

        const seedsByTick = new Map();
        let maxScheduledTick = 0;
        for (const s of seeds) {
          const bt = s.bornTick > 0 ? Math.min(targetTicks, Math.trunc(s.bornTick)) : 0;
          if (bt === 0) {
            this.spawnPlant(s.x, s.y, s.speciesId);
          } else {
            if (bt > maxScheduledTick) maxScheduledTick = bt;
            let list = seedsByTick.get(bt);
            if (!list) { list = []; seedsByTick.set(bt, list); }
            list.push(s);
          }
        }

        const eventsByTick = new Map();
        for (const ev of events) {
          if (!Array.isArray(ev) || ev.length < 2) continue;
          const et = Math.min(targetTicks, Math.max(0, Math.trunc(ev[1])));
          if (et > maxScheduledTick) maxScheduledTick = et;
          let list = eventsByTick.get(et);
          if (!list) { list = []; eventsByTick.set(et, list); }
          list.push(ev);
        }

        const applyScheduledAt = (t) => {
          const evList = eventsByTick.get(t);
          if (evList) for (const ev of evList) this._applyTimelineEvent(ev);
          const sList = seedsByTick.get(t);
          if (sList) for (const s of sList) this.spawnPlant(s.x, s.y, s.speciesId);
        };

        for (let t = 0; t < targetTicks; t++) {
          if (t > 0) applyScheduledAt(t);
          this.runTick(CONFIG.TICK_INTERVAL_SECONDS);
          if (this.metrics.growingCount === 0 && t >= maxScheduledTick &&
              !this.appState.diurnalEnabled && !this._hasPendingSenescence()) {
            this.metrics.tickCount = targetTicks;
            break;
          }
        }
        applyScheduledAt(targetTicks);

        if (this._pendingSenescenceOpacity) {
          this.rebuildCanopyOpacity();
          this.envGrid.recomputeLight();
          this._pendingSenescenceOpacity = false;
        }
        this._pendingSenescenceLayer = false;
        this._rebuildPlantLayer();
        this._recomputeAggregateMetrics();
        this._timeline = events.map((e) => e.slice());
        if (payload.appParams && payload.appParams.isPaused !== undefined) {
          this.appState.isPaused = Boolean(payload.appParams.isPaused);
        }
        return true;
      } finally {
        this._replaying = false;
      }
    }

    /** True when any living leaf-bearing plant still has foliage lifecycle transitions (aging, regrowth, or decomposition). */
    _hasPendingSenescence() {
      for (const p of this.plants) {
        if (!p.alive || typeof p.advanceSenescence !== 'function') continue;
        if (p.preset?.terminal !== 'leaf' || !Array.isArray(p.segments)) continue;
        for (const s of p.segments) {
          const leafBearing = s.leafBearing ??
            (p.speciesId === 'forest_pioneer' || s.depth >= 3 || s.isTerminal);
          if (!s.isRoot && (leafBearing || !p.segments.some((x) => !x.isRoot && x.leafBearing))) return true;
        }
      }
      return false;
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
        const flows = [[0, 0, 0.85, -0.05, cols - 1, surfaceRow - 1]];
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
          const x0 = bc + 3;
          const x1 = Math.min(cols - 1, bc + 6);
          if (x0 <= x1) nutrients.push([x0, surfaceRow + 2, 1.0, x1, rows - 1]);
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
