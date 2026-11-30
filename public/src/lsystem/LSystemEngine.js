// @owner Nicolas
// LSystemEngine + PlantInstance — dual parametric Open L-System growth engine.
// Classic script: exposes `window.LSystemEngine` and `window.PlantInstance`.
//
// L-SYSTEM ENGINE v3.1 — dual stack-based parametric grammar:
//   - Shared plant energy pool (`energy`).
//   - Dual initial apices:
//       * aerial/marine shoot 'A' pointing upward   (-PI/2)
//       * underground root    'R' pointing downward (+PI/2) when rootDepth > 0
//   - step(envSnapshot, appParams) evaluates active apices with forward growth (F)
//     and stack-based branching [ ] with +/- rotation angles.
//   - Reversible dormancy: low light or energy puts an apex into DORMANT state;
//     it awakens when light returns (sun rotation) or energy rises (fertilizer).
//   - Tropisms scaled by appParams.tropismStrength:
//       * Phototropism (shoots): toward -lightDir and brighter lateral side.
//       * Marine current (corals): perpendicular or oblique to (flowX, flowY).
//       * Chemotropism + gravitropism (roots): toward nutrient-richer soil.
//   - Emits tickEvents: grown, branched, dormantShade, dormantNutrients,
//     blocked, matured, awake.
//
// Segment proposal contract (validated and consumed by SimulationEngine):
//   { x1, y1, x2, y2, width, depth, isRoot, isTerminal, kind,
//     nutrientCost, energyCost, apexRef, newModules }

(function (global) {
  'use strict';

  let _plantSeq = 0;

  const TAU = Math.PI * 2;

  /** Normalizes an angle to (-PI, PI]. */
  function normAngle(a) {
    while (a <= -Math.PI) a += TAU;
    while (a > Math.PI) a -= TAU;
    return a;
  }

  /** Steers angle `from` toward `to` by fraction `t` along the shortest arc. */
  function steer(from, to, t) {
    const d = normAngle(to - from);
    return from + d * t;
  }

  class PlantInstance {
    /**
     * @param {number} x Seed horizontal position (px).
     * @param {number} y Seed vertical position (px).
     * @param {object} speciesPreset Pure data preset from Ecosystems.
     * @param {LSystemEngine} engine Parent LSystemEngine instance.
     */
    constructor(x, y, speciesPreset, engine) {
      this.id = `plant_${++_plantSeq}`;
      this.x = x;
      this.y = y;
      this.preset = speciesPreset || {};
      this.engine = engine;
      this.biomeId = this.preset.biomeId || null;
      this.speciesId = this.preset.id || null;

      this.age = 0;            // age in simulation ticks
      this.alive = true;       // plant EXISTS in the scene
      this.growing = true;     // plant still has potentially active apices
      this.moduleCount = 1;    // seed counts as initial module

      // Shared energy reserve; recharged by roots/fertilizer, spent by shoots.
      this.energy = 0.5;

      // Effective depth caps (strictly bounded by CONFIG safety limits).
      this.maxBranchDepth = Math.min(
        this.preset.maxDepth || this.preset.branchDepth || 4,
        CONFIG.MAX_BRANCH_DEPTH
      );
      this.maxRootDepth = Math.min(
        this.preset.rootDepth || 0,
        CONFIG.MAX_ROOT_DEPTH
      );

      // Active apices. heading is in radians; -PI/2 points straight upward.
      // state: 'ACTIVE' | 'DORMANT'. Dormant apices can reversibly awaken.
      this.apices = [
        {
          id: 'A',
          x, y,
          heading: -Math.PI / 2,
          depth: 0,
          kind: 'shoot',
          state: 'ACTIVE',
          cooldown: 0
        }
      ];
      if (this.maxRootDepth > 0) {
        this.apices.push({
          id: 'R',
          x, y,
          heading: Math.PI / 2,
          depth: 0,
          kind: 'root',
          state: 'ACTIVE',
          cooldown: 0
        });
      }

      // Confirmed segments (used for serialization and aggregate metrics).
      this.segments = [];
      this._lastProposals = [];
      // Events emitted during the last tick (consumed by HUD telemetry/debug).
      this.tickEvents = [];
      // Deterministic per-plant PRNG seed for reproducible branching.
      this._rng = (this.id.length * 2654435761) >>> 0;

      // Stimulus memory for reactive rebudding: last observed light/flow vector
      // at the plant base plus a budget of reactivations so a mature plant can
      // wake 1-2 lateral/root shoots when the environment changes strongly.
      this._lastLightDirX = null;
      this._lastLightDirY = null;
      this._lastFlowX = null;
      this._lastFlowY = null;
      this._reawakenBudget = 2;
    }

    /** Deterministic linear congruential PRNG in [0, 1). */
    _rand() {
      this._rng = (this._rng * 1664525 + 1013904223) >>> 0;
      return this._rng / 4294967296;
    }

    get activeApexCount() {
      if (!this.growing) return 0;
      return this.apices.filter((a) => a.state === 'ACTIVE').length;
    }

    // ------------------------------------------------------------------
    // Environment sampling through read-only snapshot (pixel coordinates).
    // ------------------------------------------------------------------
    _readAt(snapshot, px, py) {
      return snapshot.readAtPixel ? snapshot.readAtPixel(px, py) : null;
    }

    /**
     * Proposes new growth segments for the current tick.
     * NEVER receives the live grid — only an immutable snapshot and app params.
     * @param {object} envSnapshot Result of envGrid.createSnapshot().
     * @param {object} appParams   { tropismStrength, nutrientAvailability }.
     * @returns {object[]} Array of segment proposals.
     */
    step(envSnapshot, appParams) {
      this._lastProposals = [];
      this.tickEvents = [];
      if (!this.alive || !this.growing) return this._lastProposals;

      this.age += 1;
      if (this.age > CONFIG.MAX_PLANT_AGE) {
        this.growing = false;
        this.tickEvents.push({ type: 'matured', plant: this.id });
        return this._lastProposals;
      }
      if (this.moduleCount >= CONFIG.MAX_MODULES_PER_PLANT) {
        this.growing = false;
        this.tickEvents.push({ type: 'matured', plant: this.id });
        return this._lastProposals;
      }

      const preset = this.preset;
      const segLen = preset.segmentLength || 8;
      const theta = ((preset.angle || 22) * Math.PI) / 180;
      const tropism = appParams?.tropismStrength ?? 0.5;
      const minLight = preset.minLight ?? 0.15;
      const branchProb = preset.branchProb ?? 0.5;
      const interval = Math.max(1, preset.growthIntervalTicks || 1);

      // Reactive rebudding: a plant whose apices all hit maxDepth would otherwise
      // freeze. Detect a strong local stimulus change (fertilizer surge or a
      // rotated light/current vector) and wake 1-2 lateral/root buds so the plant
      // visibly responds to FERTILIZER and VECTOR interactions.
      this._maybeReawaken(envSnapshot);

      const proposals = [];

      for (const apex of this.apices) {
        const isRoot = apex.kind === 'root';
        const maxDepth = isRoot ? this.maxRootDepth : this.maxBranchDepth;

        // Exhausted apex: skip (cleaned up during commit).
        if (apex.depth >= maxDepth) continue;

        // Species growth cadence (e.g., cactus grows every 2 ticks).
        if (apex.cooldown > 0) { apex.cooldown -= 1; continue; }

        // --- Environmental evaluation at apex tip ---
        const cellHere = this._readAt(envSnapshot, apex.x, apex.y);
        let light = cellHere ? cellHere.light : 1.0;

        // Rock-anchored base shoots (depth 0 inside an obstacle) must not be
        // shade-gated by the very rock they anchor to: sample light just ahead of
        // the apex (where the shoot will actually emerge into AIR/WATER).
        if (!isRoot && apex.depth === 0 && cellHere && cellHere.isObstacle) {
          const ax = apex.x + Math.cos(apex.heading) * segLen;
          const ay = apex.y + Math.sin(apex.heading) * segLen;
          const ahead = this._readAt(envSnapshot, ax, ay);
          if (ahead) light = Math.max(light, ahead.light);
        }

        // --- Reversible dormancy check ---
        // Shoots require both light and energy; roots depend on energy only.
        const energyCost = isRoot ? (preset.rootCost ?? 0.02) : (preset.energyCost ?? 0.02);
        const shaded = !isRoot && light < minLight;
        const starved = this.energy < energyCost * 0.5;

        if (shaded) {
          apex.state = 'DORMANT';
          this.tickEvents.push({ type: 'dormantShade', apex: apex.id, light });
          continue;
        }
        if (starved) {
          apex.state = 'DORMANT';
          this.tickEvents.push({ type: 'dormantNutrients', apex: apex.id, energy: this.energy });
          continue;
        }
        // Apex is (or has returned to) ACTIVE state.
        if (apex.state === 'DORMANT') {
          apex.state = 'ACTIVE';
          this.tickEvents.push({ type: 'awake', apex: apex.id });
        }

        // --- Tropisms: steer apex heading prior to proposing segment ---
        const desired = this._tropismHeading(apex, envSnapshot, isRoot, segLen);
        // Steering rate proportional to configured tropism strength. The gain is
        // boosted (and clamped below 1) so that bending toward the sun, the marine
        // current, or fertilizer pockets is clearly observable on the canvas.
        const turn = Math.min(0.95, 0.85 * tropism);
        apex.heading = normAngle(steer(apex.heading, desired, turn));

        const x2 = apex.x + Math.cos(apex.heading) * segLen;
        const y2 = apex.y + Math.sin(apex.heading) * segLen;

        const width = Math.max(
          1,
          (isRoot ? 2.2 : (preset.maxDepth ? 4.2 : 3.5)) - apex.depth * 0.45
        );
        const nextDepth = apex.depth + 1;
        const isTerminal = nextDepth >= maxDepth;

        proposals.push({
          x1: apex.x,
          y1: apex.y,
          x2,
          y2,
          width,
          depth: apex.depth,
          isRoot,
          isTerminal,
          kind: apex.kind,
          nutrientCost: isRoot ? (preset.rootCost ?? 0.02) : 0,
          energyCost,
          apexRef: apex,
          newModules: 1,
          // Internal metadata for stack-based branching on commit.
          _branch: !isTerminal && this._rand() < branchProb,
          _theta: theta
        });
      }

      this._lastProposals = proposals.slice(0, CONFIG.MAX_SEGMENTS_PER_TICK);
      return this._lastProposals;
    }

    /**
     * Reactivates up to 1-2 dormant/exhausted buds when the environment changes
     * strongly around the plant base: a nutrient surge (nutrients >= 0.85 at the
     * base or root tips) or a rotated light/current vector. Spawns a fresh lateral
     * shoot (or root) apex so a mature plant keeps responding to FERTILIZER and
     * VECTOR brushes instead of freezing once every apex reached maxDepth.
     * @param {object} snapshot Immutable environment snapshot.
     */
    _maybeReawaken(snapshot) {
      if (!this.alive || this._reawakenBudget <= 0) return;
      if (this.moduleCount >= CONFIG.MAX_MODULES_PER_PLANT) return;
      if (!snapshot.readAtPixel) return;

      const baseCell = snapshot.readAtPixel(this.x, this.y);
      if (!baseCell) return;

      // --- Detect a strong stimulus change since the last observation ---
      let nutrientSurge = baseCell.nutrients >= 0.85;

      // Light vector rotation (phototropism trigger for terrestrial shoots).
      let vectorChanged = false;
      if (this._lastLightDirX !== null) {
        const dLight = Math.hypot(
          baseCell.lightDirX - this._lastLightDirX,
          baseCell.lightDirY - this._lastLightDirY
        );
        if (dLight > 0.2) vectorChanged = true;
      }
      // Flow vector rotation (current trigger for corals).
      if (this._lastFlowX !== null) {
        const dFlow = Math.hypot(
          baseCell.flowX - this._lastFlowX,
          baseCell.flowY - this._lastFlowY
        );
        if (dFlow > 0.2) vectorChanged = true;
      }

      // Also inspect root tips for a local nutrient surge (fertilizer pockets).
      if (!nutrientSurge) {
        for (const apex of this.apices) {
          if (apex.kind !== 'root') continue;
          const c = snapshot.readAtPixel(apex.x, apex.y);
          if (c && c.nutrients >= 0.85) { nutrientSurge = true; break; }
        }
      }

      // Update stimulus memory for the next tick (always, so transitions register once).
      this._lastLightDirX = baseCell.lightDirX;
      this._lastLightDirY = baseCell.lightDirY;
      this._lastFlowX = baseCell.flowX;
      this._lastFlowY = baseCell.flowY;

      if (!nutrientSurge && !vectorChanged) return;

      // Find an exhausted apex (depth >= its cap) with room to rebud. Prefer a
      // root bud for nutrient surges, a shoot bud for vector changes.
      const wantRoot = nutrientSurge && this.maxRootDepth > 0 && !vectorChanged;
      let source = null;
      for (const apex of this.apices) {
        const isRoot = apex.kind === 'root';
        const cap = isRoot ? this.maxRootDepth : this.maxBranchDepth;
        if (apex.depth < cap) return; // plant can still grow normally; no rebud needed
        if (!source && ((wantRoot && isRoot) || (!wantRoot && !isRoot))) source = apex;
      }
      // Fall back to any exhausted apex if the preferred kind is unavailable.
      if (!source) source = this.apices[0];
      if (!source) return;

      const theta = ((this.preset.angle || 22) * Math.PI) / 180;
      // New bud starts one depth below its cap so it has room to extend.
      const cap = source.kind === 'root' ? this.maxRootDepth : this.maxBranchDepth;
      const bud = {
        id: source.id + '*',
        x: source.x,
        y: source.y,
        // Deflect to a fresh lateral side so the new growth is visibly distinct.
        heading: normAngle(source.heading + (this._rand() < 0.5 ? theta : -theta)),
        depth: Math.max(0, cap - 2),
        kind: source.kind,
        state: 'ACTIVE',
        cooldown: 0
      };
      this.apices.push(bud);
      this.growing = true;
      this._reawakenBudget -= 1;
      this.tickEvents.push({ type: 'awake', apex: bud.id, reason: nutrientSurge ? 'nutrients' : 'vector' });
    }

    /**
     * Computes the desired tropism target heading for an apex.
     * @returns {number} Target angle in radians.
     */
    _tropismHeading(apex, snapshot, isRoot, segLen) {
      const preset = this.preset;
      const cell = snapshot.cell || CONFIG.CELL_SIZE;

      if (isRoot) {
        // Chemotropism + gravitropism: sample nutrients down-left / center / down-right.
        // Look-ahead ~2.5 cells to sense lateral fertilizer gradients.
        const ahead = Math.max(segLen * 2.2, cell * 2.5);
        const spread = 0.85; // wide lateral probe spread (radians)
        const samples = [
          { ang: Math.PI / 2 - spread, w: 0 }, // down-left
          { ang: Math.PI / 2, w: 0 },          // straight down
          { ang: Math.PI / 2 + spread, w: 0 }  // down-right
        ];
        let best = samples[1];
        let bestVal = -1;
        for (const s of samples) {
          const sx = apex.x + Math.cos(s.ang) * ahead;
          const sy = apex.y + Math.sin(s.ang) * ahead;
          const c = snapshot.readAtPixel ? snapshot.readAtPixel(sx, sy) : null;
          s.w = c ? c.nutrients : 0;
          // Slight center bias (gravitropism) to break nutrient ties.
          if (s.ang === Math.PI / 2) s.w += 0.02;
          if (s.w > bestVal) { bestVal = s.w; best = s; }
        }
        // No nutrient gradient signal: pure downward gravitropism.
        if (bestVal <= 0.021) return Math.PI / 2;
        return best.ang;
      }

      // --- Corals: marine current alignment ---
      const align = preset.flowAlignment;
      if (align === 'perpendicular' || align === 'oblique') {
        const c = snapshot.readAtPixel ? snapshot.readAtPixel(apex.x, apex.y) : null;
        const fx = c ? c.flowX : 0;
        const fy = c ? c.flowY : 0;
        const fmag = Math.hypot(fx, fy);
        if (fmag > 0.01) {
          if (align === 'perpendicular') {
            // Compute both normals to the flow; select the upward-facing one (smaller y).
            const n1 = { x: -fy, y: fx };
            const n2 = { x: fy, y: -fx };
            const up = n1.y < n2.y ? n1 : n2; // lower y points higher on canvas
            return Math.atan2(up.y, up.x);
          }
          // Oblique: lean with the current while still spreading upward.
          const flowAng = Math.atan2(fy, fx);
          // Blend 60% upward + 40% along the flow vector.
          const upAng = -Math.PI / 2;
          return steer(upAng, flowAng, 0.4);
        }
        // Zero current: grow straight upward.
        return -Math.PI / 2;
      }

      // --- Phototropism (terrestrial shoots) ---
      const here = snapshot.readAtPixel ? snapshot.readAtPixel(apex.x, apex.y) : null;
      // Direction toward light source = -lightDir (light arrives from that direction).
      let toLightAng = -Math.PI / 2;
      if (here) {
        toLightAng = Math.atan2(-here.lightDirY, -here.lightDirX);
      }
      // Sample left/right probes to bend toward the brighter lateral side.
      const probe = segLen * 1.5;
      const leftAng = apex.heading - 0.6;
      const rightAng = apex.heading + 0.6;
      const lc = snapshot.readAtPixel
        ? snapshot.readAtPixel(apex.x + Math.cos(leftAng) * probe, apex.y + Math.sin(leftAng) * probe)
        : null;
      const rc = snapshot.readAtPixel
        ? snapshot.readAtPixel(apex.x + Math.cos(rightAng) * probe, apex.y + Math.sin(rightAng) * probe)
        : null;
      const ll = lc ? lc.light : 1;
      const rl = rc ? rc.light : 1;
      let lateralBias = 0;
      if (Math.abs(ll - rl) > 0.02) lateralBias = rl > ll ? 0.4 : -0.4;

      // Target: steer toward global light direction with lateral brightness bias.
      return normAngle(steer(toLightAng, apex.heading + lateralBias, 0.35));
    }

    /**
     * Commits tick validation results. SimulationEngine supplies accepted and
     * rejected proposals. Advances/branches accepted apices; terminates rejected ones.
     * @param {{accepted: object[], rejected: object[]}} result
     */
    commitProposals({ accepted = [], rejected = [] } = {}) {
      const interval = Math.max(1, this.preset.growthIntervalTicks || 1);
      const newApices = [];

      for (const p of accepted) {
        const apex = p.apexRef;
        if (apex) {
          apex.x = p.x2;
          apex.y = p.y2;
          apex.depth += 1;
          apex.cooldown = interval - 1;
          // Stack-based bifurcation: spawn child apex (+theta) and deflect parent (-0.5*theta).
          if (p._branch && this.moduleCount < CONFIG.MAX_MODULES_PER_PLANT) {
            const child = {
              id: apex.id + '[',
              x: p.x2,
              y: p.y2,
              heading: normAngle(apex.heading + p._theta),
              depth: apex.depth,
              kind: apex.kind,
              state: 'ACTIVE',
              cooldown: interval - 1
            };
            newApices.push(child);
            // Parent branch deflects toward the opposite side.
            apex.heading = normAngle(apex.heading - p._theta * 0.5);
            this.tickEvents.push({ type: 'branched', apex: apex.id, depth: apex.depth });
          } else {
            this.tickEvents.push({ type: 'grown', apex: apex.id, depth: apex.depth });
          }
        }
        this.segments.push({
          x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2,
          width: p.width, isRoot: p.isRoot, depth: p.depth,
          isTerminal: p.isTerminal, kind: p.kind
        });
        this.moduleCount += p.newModules || 1;
        // Deduct internal energy balance for accepted growth segment.
        if (p.energyCost) this.energy = Math.max(0, this.energy - p.energyCost);
      }

      for (const p of rejected) {
        const apex = p.apexRef;
        if (apex) {
          apex.depth = Infinity; // marks apex for removal
        }
        this.tickEvents.push({ type: 'blocked', isRoot: p.isRoot });
      }

      // Append newly spawned child apices.
      for (const a of newApices) this.apices.push(a);

      // Prune blocked/exhausted apices (non-finite depth).
      this.apices = this.apices.filter((a) => Number.isFinite(a.depth));
      // No ACTIVE or recoverable DORMANT apices remaining => plant matures.
      if (this.apices.length === 0) {
        this.growing = false;
        this.tickEvents.push({ type: 'matured', plant: this.id });
      }
    }

    /** Adds energy to the shared reserve (from root uptake or fertilization). */
    addEnergy(amount) {
      this.energy = Math.max(0, Math.min(1.5, this.energy + amount));
    }

    /** Minimal serializable representation (for exportScene). */
    toJSON() {
      return {
        x: this.x,
        y: this.y,
        speciesId: this.speciesId,
        biomeId: this.biomeId,
        age: this.age
      };
    }
  }

  class LSystemEngine {
    constructor() {
      this.version = '3.1';
    }

    /** Instantiates a PlantInstance from a species preset. */
    createPlant(x, y, speciesPreset) {
      return new PlantInstance(x, y, speciesPreset, this);
    }
  }

  global.LSystemEngine = LSystemEngine;
  global.PlantInstance = PlantInstance;
})(window);
