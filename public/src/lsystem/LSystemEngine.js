// @owner Nicolas
// LSystemEngine + PlantInstance — dual parametric Open L-System growth engine.
// Classic script: exposes `window.LSystemEngine` and `window.PlantInstance`.
//
// L-SYSTEM ENGINE v3.2 — genuine symbol-stream Open L-System + sustainable energy:
//   - Executes each species' real `axiom` and `rules` over `{F, X, +, -, [, ], &}`:
//       * `F` : draw forward internode segment along current turtle heading.
//       * `X` : meristematic production symbol expanded recursively via `rules.X`.
//       * `+` / `-` : yaw rotations by `+angle` / `-angle`.
//       * `[` `]` : push/pop turtle state, spawning real child apices at segment nodes.
//       * `&` : gravitational droop / outward arch (weeping trees, fern fronds, lichens).
//   - Shared plant energy pool (`energy`) sustained by continuous root pumping
//     (`rootNodes`) plus mild photosynthetic recovery on sunlit aerial shoots.
//   - Differential tropisms scaled by `appParams.tropismStrength`:
//       * Overhead sun (`|lightDirX| < 0.15`, low lateral shade gradient): gentle
//         phototropism (`0.12–0.22`) that preserves wide natural crown spread.
//       * Tilted sun or strong lateral shadow gradient (`|L_R - L_L| > 0.08`):
//         marked directional curvature toward light / away from shade.
//       * Marine current (corals): crisp perpendicular (`coral_fan`) or oblique
//         (`coral_branch`) alignment to `(flowX, flowY)`.
//       * Chemotropism + gravitropism (roots): steers toward nutrient-rich pockets.
//   - Reversible dormancy (`DORMANT` <-> `ACTIVE`) on shade or nutrient depletion.

(function (global) {
  'use strict';

  let _plantSeq = 0;

  const TAU = Math.PI * 2;
  const SENESCENCE_INTERVAL = 8;
  const REGROW_COOLDOWN_TICKS = 64;
  const DECOMPOSE_STARVED_BARE_TICKS = 160;
  const DECOMPOSE_CHRONIC_BARE_TICKS = 800;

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

  // ------------------------------------------------------------------
  // Formal L-System string tokenizer over {F, X, +, -, [, ], &}
  // ------------------------------------------------------------------

  /**
   * Parses an L-System expression into top-level instructions, grouping
   * matching `[ ... ]` brackets into `{ op: 'BRANCH', sub }` nodes.
   * Tolerates unbalanced brackets safely.
   * @param {string} expr
   * @returns {Array<object>}
   */
  function tokenizeExpr(expr) {
    const str = typeof expr === 'string' ? expr : '';
    const ops = [];
    let i = 0;
    while (i < str.length) {
      const ch = str[i];
      if (ch === '+') {
        ops.push({ op: 'TURN', dir: 1 });
        i += 1;
      } else if (ch === '-') {
        ops.push({ op: 'TURN', dir: -1 });
        i += 1;
      } else if (ch === '&') {
        ops.push({ op: 'DROOP' });
        i += 1;
      } else if (ch === 'F') {
        ops.push({ op: 'F' });
        i += 1;
      } else if (ch === 'X') {
        ops.push({ op: 'X' });
        i += 1;
      } else if (ch === '[') {
        let depth = 1;
        let j = i + 1;
        while (j < str.length && depth > 0) {
          if (str[j] === '[') depth += 1;
          else if (str[j] === ']') depth -= 1;
          j += 1;
        }
        const end = depth === 0 ? j - 1 : str.length;
        const sub = str.slice(i + 1, end);
        if (sub.length > 0) {
          ops.push({ op: 'BRANCH', sub });
        }
        i = j;
      } else {
        i += 1;
      }
    }
    return ops;
  }

  class PlantInstance {
    /**
     * @param {number} x Seed horizontal position (px).
     * @param {number} y Seed vertical position (px).
     * @param {object} speciesPreset Pure data preset from Ecosystems.
     * @param {LSystemEngine} engine Parent LSystemEngine instance.
     */
    constructor(x, y, speciesPreset, engine) {
      const seq = engine && typeof engine.nextSequence === 'function'
        ? engine.nextSequence()
        : ++_plantSeq;
      this.id = `plant_${seq}`;
      this.x = x;
      this.y = y;
      this.preset = speciesPreset || {};
      this.engine = engine;
      this.biomeId = this.preset.biomeId || null;
      this.speciesId = this.preset.id || null;

      this.age = 0;            // age in simulation ticks
      this._maxActiveAge = CONFIG.MAX_PLANT_AGE; // extended cleanly on pruning regrowth
      this._senescenceTick = 0;
      this._bareTicks = 0;
      this._totalLeafCycles = 0;
      this.alive = true;       // plant EXISTS in the scene
      this.growing = true;     // plant still has potentially active apices
      this.moduleCount = 1;    // seed counts as initial module

      // Shared energy reserve; recharged by continuous root uptake + photosynthesis.
      this.energy = 0.65;
      this.auxinSignal = 1;
      this._auxinInhibitedBudCount = 0;

      // Effective depth caps (strictly bounded by CONFIG safety limits).
      this.maxBranchDepth = Math.min(
        this.preset.maxDepth || this.preset.branchDepth || 4,
        CONFIG.MAX_BRANCH_DEPTH
      );
      this.maxRootDepth = Math.min(
        this.preset.rootDepth || 0,
        CONFIG.MAX_ROOT_DEPTH
      );

      // Deterministic per-plant PRNG seed for reproducible organic variation.
      this._rng = ((seq * 2654435761) ^ (Math.round(x) * 73856093)) >>> 0;
      this._segmentSeq = 0;

      // Normalized grammar definition for this plant.
      this._grammar = this._normalizeGrammar(this.preset);

      // Consolidated underground root coordinates for continuous nutrient uptake.
      this.rootNodes = [];

      // Active apices. heading is in radians; -PI/2 points straight upward.
      // state: 'ACTIVE' | 'DORMANT'. Dormant apices can reversibly awaken.
      this.apices = [
        {
          id: 'A',
          x,
          y,
          heading: -Math.PI / 2,
          droop: 0,
          side: this._rand() < 0.5 ? 1 : -1,
          depth: 0,
          branchOrder: 0,
          kind: 'shoot',
          isLeader: true,
          auxinSignal: 1,
          state: 'ACTIVE',
          cooldown: 0,
          ops: this._compileInitialTape(this._grammar.axiom),
          pc: 0
        }
      ];
      if (this.maxRootDepth > 0) {
        this.apices.push({
          id: 'R',
          x,
          y,
          heading: Math.PI / 2,
          droop: 0,
          side: 1,
          depth: 0,
          branchOrder: 0,
          kind: 'root',
          auxinSignal: 0,
          state: 'ACTIVE',
          cooldown: 0,
          ops: null,
          pc: 0
        });
      }

      // Confirmed segments (used for serialization and aggregate metrics).
      this.segments = [];
      this._lastSegmentId = null;
      this._lastProposals = [];
      // Events emitted during the last tick (consumed by HUD telemetry/debug).
      this.tickEvents = [];

      // Stimulus memory for reactive rebudding when mature plants experience
      // a strong nutrient surge or light/current vector rotation.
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

    /** Refreshes auxin levels and releases axillary buds when no leader is active. */
    _refreshAuxinDominance() {
      const leaderActive = this.apices.some((apex) =>
        apex.kind === 'shoot' &&
        apex.isLeader &&
        apex.state === 'ACTIVE' &&
        apex.depth < this.maxBranchDepth
      );
      this.auxinSignal = leaderActive ? 1 : 0;

      if (leaderActive) return;
      this._auxinInhibitedBudCount = 0;
      for (const apex of this.apices) {
        if (apex.auxinSuppressed && !leaderActive) {
          apex.auxinSuppressed = false;
          apex.state = 'ACTIVE';
          apex.cooldown = Math.min(apex.cooldown || 0, 1);
          this.tickEvents.push({ type: 'awake', apex: apex.id, reason: 'auxin' });
        }
      }
    }

    /** Creates an axillary shoot bud with branch-order auxin decay. */
    _createAxillaryApex(parent, branch, x, y, depth, parentSegId, id, headingOffset) {
      const branchOrder = Math.max(0, Number(parent.branchOrder) || 0) + 1;
      const auxinSignal = this.auxinSignal * Math.exp(-0.68 * branchOrder);
      const auxinEligible = branchOrder >= 2 && auxinSignal >= 0.18;
      const auxinSuppressed = auxinEligible && this._auxinInhibitedBudCount === 0;
      if (auxinSuppressed) this._auxinInhibitedBudCount += 1;

      return {
        id,
        x,
        y,
        parentSegId,
        heading: normAngle(branch.heading + headingOffset),
        droop: branch.droop,
        side: branch.side,
        depth,
        branchOrder,
        kind: 'shoot',
        isLeader: false,
        auxinSignal,
        auxinSuppressed,
        state: auxinSuppressed ? 'INHIBITED' : 'ACTIVE',
        cooldown: Math.max(0, (this.preset.growthIntervalTicks || 1) - 1),
        ops: this._compileInitialTape(branch.sub),
        pc: 0
      };
    }

    // ------------------------------------------------------------------
    // L-System Grammar Compilation & Stepwise Interpretation
    // ------------------------------------------------------------------

    _normalizeGrammar(preset) {
      const rawRules = preset && preset.rules && typeof preset.rules === 'object'
        ? preset.rules
        : null;
      const hasAnyRule = rawRules && (typeof rawRules.X === 'string' || typeof rawRules.F === 'string');
      const rules = hasAnyRule ? rawRules : { X: 'F[+X][-X]FX', F: 'FF' };
      const hasX = typeof rules.X === 'string' && rules.X.length > 0;
      const hasF = typeof rules.F === 'string' && rules.F.length > 0;
      const axiom = (preset && typeof preset.axiom === 'string' && preset.axiom.length > 0)
        ? preset.axiom
        : (hasX ? 'X' : 'F');
      const elongatesInternodes = hasX && rules.F === 'FF';
      const hasDroopInGrammar =
        axiom.indexOf('&') !== -1 ||
        (hasX && rules.X.indexOf('&') !== -1) ||
        (hasF && rules.F.indexOf('&') !== -1);
      return { axiom, rules, hasX, hasF, elongatesInternodes, hasDroopInGrammar };
    }

    /**
     * Compiles an initial or bracketed sub-expression into executable instructions.
     * In `F`-only grammars (`!hasX`), terminal `F` symbols become `EXPAND_F` meristems
     * so each generation expands `rules.F` faithfully up to `maxBranchDepth`.
     */
    _compileInitialTape(expr) {
      const g = this._grammar;
      const ops = tokenizeExpr(expr);
      if (ops.length === 0) {
        return [{ op: g.hasX ? 'X' : 'EXPAND_F' }];
      }
      if (g.hasX) {
        return ops;
      }
      // F-rewriting grammar: identify meristematic F positions.
      const fIndices = [];
      let branchCount = 0;
      for (let i = 0; i < ops.length; i++) {
        if (ops[i].op === 'F') fIndices.push(i);
        else if (ops[i].op === 'BRANCH') branchCount += 1;
      }
      if (fIndices.length === 1 && branchCount === 0) {
        // Single F in `+F` / `&F` / `F`: rewrite immediately via rules.F.
        ops[fIndices[0]] = { op: 'EXPAND_F' };
      } else if (fIndices.length >= 1) {
        // Multi-segment motif (e.g. `+F-F-F` or `[+F][-F]F`): draw explicit Fs,
        // and if the expression ends with F (or has no branches), continue meristem at tip.
        const lastOp = ops[ops.length - 1];
        if (lastOp.op === 'F' && fIndices.length === 1) {
          ops[ops.length - 1] = { op: 'EXPAND_F' };
        } else if (lastOp.op === 'F' || branchCount === 0) {
          ops.push({ op: 'EXPAND_F' });
        }
      }
      return ops;
    }

    /** Compiles one expansion of `rules.X`, guaranteeing at least one `F` step. */
    _compileXExpansion() {
      const body = this._grammar.rules.X || 'F';
      const ops = tokenizeExpr(body);
      const hasDraw = ops.some((o) => o.op === 'F');
      if (!hasDraw) ops.unshift({ op: 'F' });
      return ops;
    }

    /** Compiles one expansion of `rules.F` for F-only grammars. */
    _compileFExpansion() {
      const body = this._grammar.rules.F || 'F';
      const ops = tokenizeExpr(body);
      let drawCount = 0;
      let branchCount = 0;
      for (const o of ops) {
        if (o.op === 'F') drawCount += 1;
        else if (o.op === 'BRANCH') branchCount += 1;
      }
      if (drawCount === 0) {
        ops.unshift({ op: 'F' });
        drawCount = 1;
      }
      const lastOp = ops[ops.length - 1];
      // Continue apical meristem when rule ends with top-level F or has no brackets (e.g. FF, +F).
      if (lastOp.op === 'F' || branchCount === 0) {
        ops.push({ op: 'EXPAND_F' });
      }
      return ops;
    }

    /**
     * Advances a working copy of an apex's grammar tape to its next `F` (`DRAW`)
     * segment, collecting any `[ ... ]` branches attached before (`at: 'start'`)
     * or immediately after (`at: 'end'`) that segment.
     * Does NOT mutate `apex` directly so DORMANT/rejected ticks stay clean.
     */
    _planNextGrammarStep(apex, theta, maxDepth) {
      const g = this._grammar;
      const ops = (apex.ops || this._compileInitialTape(g.axiom)).slice();
      let pc = apex.pc || 0;
      let heading = apex.heading;
      let droop = apex.droop || 0;
      let side = apex.side || 1;
      const preBranches = [];
      const postBranches = [];

      const applyDroop = (h, d, s) => {
        let nh = h;
        // Break symmetry if pointing almost straight up (-PI/2) so droop arches smoothly.
        if (Math.abs(normAngle(nh + Math.PI / 2)) < 0.06) {
          nh = normAngle(nh + s * 0.16);
        }
        const nd = Math.min(1.2, d + 0.30);
        // Steer smoothly toward downward gravity (+PI/2) along shortest outward arc.
        nh = normAngle(steer(nh, Math.PI / 2, 0.26));
        return { heading: nh, droop: nd };
      };

      // Phase 1: advance until the next `F` segment is reached.
      let foundDraw = false;
      let guard = 0;
      while (pc < ops.length && guard++ < 48) {
        const ins = ops[pc];
        if (ins.op === 'TURN') {
          heading = normAngle(heading + ins.dir * theta);
          side = ins.dir;
          pc += 1;
        } else if (ins.op === 'DROOP') {
          const res = applyDroop(heading, droop, side);
          heading = res.heading;
          droop = res.droop;
          pc += 1;
        } else if (ins.op === 'BRANCH') {
          preBranches.push({ sub: ins.sub, heading, droop, side });
          pc += 1;
        } else if (ins.op === 'X') {
          if (g.hasX && apex.depth < maxDepth) {
            const exp = this._compileXExpansion();
            ops.splice(pc, 1, ...exp);
          } else if (apex.depth < maxDepth) {
            ops[pc] = { op: 'F' };
          } else {
            pc += 1;
          }
        } else if (ins.op === 'EXPAND_F') {
          if (apex.depth < maxDepth) {
            const exp = this._compileFExpansion();
            ops.splice(pc, 1, ...exp);
          } else {
            pc += 1;
          }
        } else if (ins.op === 'F') {
          foundDraw = true;
          pc += 1;
          break;
        } else {
          pc += 1;
        }
      }

      // If only branches existed with no F left, unwrap the first branch into this apex.
      if (!foundDraw && preBranches.length > 0 && apex.depth < maxDepth) {
        const first = preBranches.shift();
        const unwrapped = this._compileInitialTape(first.sub);
        apex.ops = unwrapped;
        apex.pc = 0;
        apex.heading = first.heading;
        apex.droop = first.droop;
        return this._planNextGrammarStep(apex, theta, maxDepth);
      }

      if (!foundDraw) return null;

      // Capture the heading used to draw THIS segment before post-segment turns.
      const drawHeading = heading;
      const drawDroop = droop;

      // Phase 2: consume trailing TURN / DROOP / BRANCH ops attached to this segment's tip
      // up to the next F / X / EXPAND_F so child `[ ... ]` buds spawn right at `(x2, y2)`.
      let postHeading = drawHeading;
      let postDroop = drawDroop;
      let postSide = side;
      let lookGuard = 0;
      while (pc < ops.length && lookGuard++ < 32) {
        const next = ops[pc];
        if (next.op === 'TURN') {
          postHeading = normAngle(postHeading + next.dir * theta);
          postSide = next.dir;
          pc += 1;
        } else if (next.op === 'DROOP') {
          const res = applyDroop(postHeading, postDroop, postSide);
          postHeading = res.heading;
          postDroop = res.droop;
          pc += 1;
        } else if (next.op === 'BRANCH') {
          postBranches.push({ sub: next.sub, heading: postHeading, droop: postDroop, side: postSide });
          pc += 1;
        } else {
          break;
        }
      }

      // Check whether the parent apex still has any future segments to draw.
      const nextDepth = apex.depth + 1;
      let hasFutureStep = false;
      if (nextDepth < maxDepth) {
        for (let k = pc; k < ops.length; k++) {
          const op = ops[k].op;
          if (op === 'F' || op === 'X' || op === 'EXPAND_F' || op === 'BRANCH') {
            hasFutureStep = true;
            break;
          }
        }
      }

      return {
        drawHeading,
        drawDroop,
        postHeading,
        postDroop,
        postSide,
        ops,
        pc,
        preBranches,
        postBranches,
        hasFutureStep
      };
    }

    // ------------------------------------------------------------------
    // Environment sampling through read-only snapshot (pixel coordinates).
    // ------------------------------------------------------------------
    _readAt(snapshot, px, py) {
      return snapshot.readAtPixel ? snapshot.readAtPixel(px, py) : null;
    }

    /** Computes species-calibrated internode length at a given depth. */
    _segmentLengthFor(apex, isRoot, maxDepth) {
      const base = this.preset.segmentLength || 12;
      if (isRoot) {
        return Math.max(7, Math.min(13, base * 0.68));
      }
      const ratio = maxDepth > 1 ? apex.depth / (maxDepth - 1) : 0;
      if (this._grammar.elongatesInternodes) {
        // Basal trunk elongation (`F -> FF` alongside `X`): longer lower trunk clears
        // the ground before primary boughs fork, tapering smoothly to fine crown twigs.
        return base * (1.42 - 0.56 * ratio);
      }
      return base * (1.08 - 0.20 * ratio);
    }

    /** Computes species-calibrated stem/root stroke width at a given depth. */
    _segmentWidthFor(apex, isRoot, maxDepth) {
      if (isRoot) {
        return Math.max(0.8, 1.85 - apex.depth * 0.30);
      }
      const preset = this.preset;
      if (preset.terminal === 'flower' && maxDepth >= 6) {
        // Plump columnar cactus stems & saguaro arms (`10-14 px` thick).
        return Math.max(9.5, 13.8 - apex.depth * 0.65);
      }
      if (maxDepth >= 7 && (!preset.flowAlignment || preset.flowAlignment === 'none')) {
        // Woody canopy trees (`12 px` trunk base tapering smoothly to `1.8 px` twigs).
        return Math.max(1.7, 12.2 * Math.pow(0.76, apex.depth));
      }
      if (preset.flowAlignment === 'oblique') {
        // Staghorn branching coral (`9.5 px` calcified base tapering to `2.4 px` tips).
        return Math.max(2.2, 9.4 * Math.pow(0.80, apex.depth));
      }
      if (preset.flowAlignment === 'perpendicular') {
        // Gorgonian sea fan (`6.2 px` holdfast tapering to fine reticulated fan).
        return Math.max(1.4, 6.2 * Math.pow(0.76, apex.depth));
      }
      if (preset.isAnchorable && this.maxRootDepth === 0) {
        // Rock-hugging crustose/foliose lichen cushion.
        return Math.max(2.0, 4.4 * Math.pow(0.84, apex.depth));
      }
      // Ferns, shrubs, and compact custom AI species.
      return Math.max(1.3, (3.4 + maxDepth * 0.38) * Math.pow(0.77, apex.depth));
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
      if (this.age > this._maxActiveAge) {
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
      const theta = ((preset.angle || 22) * Math.PI) / 180;
      const tropism = appParams?.tropismStrength ?? 0.5;
      const minLight = preset.minLight ?? 0.15;
      const branchProb = preset.branchProb ?? 0.5;

      this._refreshAuxinDominance();
      // Wake lateral/root buds on mature plants if strong environmental shift occurs.
      this._maybeReawaken(envSnapshot);

      const proposals = [];
      let photoGain = 0;

      for (const apex of this.apices) {
        const isRoot = apex.kind === 'root';
        const maxDepth = isRoot ? this.maxRootDepth : this.maxBranchDepth;

        if (apex.auxinSuppressed) continue;

        // Exhausted apex: mark for cleanup on commit.
        if (apex.depth >= maxDepth) {
          apex.depth = Infinity;
          continue;
        }

        // Species growth cadence cooldown.
        if (apex.cooldown > 0) {
          apex.cooldown -= 1;
          continue;
        }

        const segLen = this._segmentLengthFor(apex, isRoot, maxDepth);

        // --- Environmental evaluation at apex tip ---
        const cellHere = this._readAt(envSnapshot, apex.x, apex.y);
        let light = cellHere ? cellHere.light : 1.0;

        // Rock-anchored base shoots (depth 0 inside an obstacle) sample open space ahead.
        if (!isRoot && apex.depth === 0 && cellHere && cellHere.isObstacle) {
          const ax = apex.x + Math.cos(apex.heading) * segLen;
          const ay = apex.y + Math.sin(apex.heading) * segLen;
          const ahead = this._readAt(envSnapshot, ax, ay);
          if (ahead) light = Math.max(light, ahead.light);
        }

        // --- Reversible dormancy check ---
        const energyCost = isRoot ? (preset.rootCost ?? 0.018) : (preset.energyCost ?? 0.02);
        const shaded = !isRoot && light < minLight;
        const starved = this.energy < energyCost * 0.5;

        if (shaded) {
          // High-order inner twigs inside an already-established dense plant self-prune
          // cleanly instead of leaving self-shade dots on healthy mature plants, whereas
          // suppressed understory plants (`segments <= 45`) stay reversibly DORMANT.
          if (apex.depth >= Math.max(4, maxDepth - 2) && this.segments.length > 45) {
            apex.depth = Infinity;
            continue;
          }
          apex.state = 'DORMANT';
          this.tickEvents.push({ type: 'dormantShade', apex: apex.id, light });
          continue;
        }
        if (starved) {
          apex.state = 'DORMANT';
          this.tickEvents.push({ type: 'dormantNutrients', apex: apex.id, energy: this.energy });
          continue;
        }
        if (apex.state === 'DORMANT') {
          apex.state = 'ACTIVE';
          this.tickEvents.push({ type: 'awake', apex: apex.id });
        }

        // Mild photosynthetic energy recovery on well-lit aerial shoots (`light > 0.6`)
        // when the plant already has non-starved baseline sap/moisture.
        if (!isRoot && light > 0.6 && this.energy >= energyCost * 0.5) {
          photoGain += 0.008 * (light - 0.5);
        }

        if (isRoot) {
          // --- Underground root growth (chemotropism + gravitropism, subtle density) ---
          const desired = this._rootTropismHeading(apex, envSnapshot, segLen);
          const turn = Math.min(0.92, 0.80 * tropism);
          const rootHeading = normAngle(steer(apex.heading, desired, turn));

          const x2 = apex.x + Math.cos(rootHeading) * segLen;
          const y2 = apex.y + Math.sin(rootHeading) * segLen;
          const width = this._segmentWidthFor(apex, true, maxDepth);
          const nextDepth = apex.depth + 1;
          const isTerminal = nextDepth >= maxDepth;
          // Subtle root branching: lower probability than aerial crown to prevent root wigs.
          const rootBranchProb = Math.min(0.38, branchProb * 0.52);

          proposals.push({
            x1: apex.x,
            y1: apex.y,
            x2,
            y2,
            width,
            depth: apex.depth,
            isRoot: true,
            isTerminal,
            kind: 'root',
            droop: 0,
            nutrientCost: preset.rootCost ?? 0.018,
            energyCost: (preset.rootCost ?? 0.018) * 0.5,
            apexRef: apex,
            newModules: 1,
            _commitHeading: rootHeading,
            _rootBranch: !isTerminal && this._rand() < rootBranchProb,
            _theta: Math.min(0.52, theta)
          });
          continue;
        }

        // --- Aerial / marine shoot: execute genuine L-System grammar step ---
        const plan = this._planNextGrammarStep(apex, theta, maxDepth);
        if (!plan) {
          apex.depth = Infinity;
          continue;
        }

        // Apply differential tropism to the grammar-determined heading.
        const trop = this._shootTropismSteering(
          apex,
          plan.drawHeading,
          plan.drawDroop,
          envSnapshot,
          segLen,
          tropism
        );
        let segHeading = trop.heading;

        // Prevent aerial shoots with `&` droop from diving below horizontal into ground
        // at shallow depths; keep lichen/weeping tips gracefully above or skimming substrate.
        if (apex.depth === 0 && Math.sin(segHeading) > -0.25) {
          segHeading = -Math.PI / 2 + (segHeading > -Math.PI / 2 ? 0.9 : -0.9);
        }

        const x2 = apex.x + Math.cos(segHeading) * segLen;
        const y2 = apex.y + Math.sin(segHeading) * segLen;
        const width = this._segmentWidthFor(apex, false, maxDepth);
        const nextDepth = apex.depth + 1;

        // Filter planned `[ ... ]` child branches by `branchProb` while guaranteeing
        // structural fidelity at basal forks (`depth <= 1`) or dichotomous splits.
        const selectedPre = [];
        for (const b of plan.preBranches) {
          if (apex.depth <= 1 || this._rand() < 0.35 + 0.65 * branchProb) {
            selectedPre.push(b);
          }
        }
        const selectedPost = [];
        if (nextDepth < maxDepth) {
          for (let bi = 0; bi < plan.postBranches.length; bi++) {
            const b = plan.postBranches[bi];
            const mustKeepOne = !plan.hasFutureStep && selectedPost.length === 0 && bi === plan.postBranches.length - 1;
            const pKeep = apex.depth <= 1 ? Math.max(0.88, branchProb) : (0.35 + 0.65 * branchProb);
            if (mustKeepOne || this._rand() < pKeep) {
              selectedPost.push(b);
            }
          }
        }

        const isTerminal =
          nextDepth >= maxDepth || (!plan.hasFutureStep && selectedPost.length === 0);

        // Preserve any post-segment grammar turn delta on top of tropism curvature.
        const postTurnDelta = normAngle(plan.postHeading - plan.drawHeading);
        const nextApexHeading = normAngle(segHeading + postTurnDelta);

        proposals.push({
          x1: apex.x,
          y1: apex.y,
          x2,
          y2,
          width,
          depth: apex.depth,
          isRoot: false,
          isTerminal,
          kind: 'shoot',
          droop: plan.drawDroop,
          nutrientCost: 0,
          energyCost,
          apexRef: apex,
          newModules: 1,
          _grammarPlan: {
            ops: plan.ops,
            pc: plan.pc,
            nextHeading: nextApexHeading,
            nextDroop: plan.postDroop,
            nextSide: plan.postSide,
            hasFutureStep: plan.hasFutureStep,
            preBranches: selectedPre,
            postBranches: selectedPost,
            tropismDelta: normAngle(segHeading - plan.drawHeading)
          }
        });
      }

      if (photoGain > 0) {
        this.addEnergy(Math.min(0.03, photoGain));
      }

      // Prune apices that discovered they had no remaining grammar steps.
      this.apices = this.apices.filter((a) => Number.isFinite(a.depth));
      this._refreshAuxinDominance();

      this._lastProposals = proposals.slice(0, CONFIG.MAX_SEGMENTS_PER_TICK);
      if (this._lastProposals.length === 0 && this.apices.length === 0) {
        this.growing = false;
        this.tickEvents.push({ type: 'matured', plant: this.id });
      }
      return this._lastProposals;
    }

    /**
     * Reactivates up to 1-2 dormant/exhausted buds when the environment changes
     * strongly around the plant base (fertilizer surge or rotated sun/flow vector).
     */
    _maybeReawaken(snapshot) {
      if (!this.alive || this._reawakenBudget <= 0) return;
      if (this.moduleCount >= CONFIG.MAX_MODULES_PER_PLANT) return;
      if (!snapshot.readAtPixel) return;

      const baseCell = snapshot.readAtPixel(this.x, this.y);
      if (!baseCell) return;

      let nutrientSurge = baseCell.nutrients >= 0.85;

      let vectorChanged = false;
      if (this._lastLightDirX !== null) {
        const dLight = Math.hypot(
          baseCell.lightDirX - this._lastLightDirX,
          baseCell.lightDirY - this._lastLightDirY
        );
        if (dLight > 0.2) vectorChanged = true;
      }
      if (this._lastFlowX !== null) {
        const dFlow = Math.hypot(
          baseCell.flowX - this._lastFlowX,
          baseCell.flowY - this._lastFlowY
        );
        if (dFlow > 0.2) vectorChanged = true;
      }

      if (!nutrientSurge) {
        for (const rn of this.rootNodes) {
          const c = snapshot.readAtPixel(rn.x, rn.y);
          if (c && c.nutrients >= 0.85) { nutrientSurge = true; break; }
        }
      }

      this._lastLightDirX = baseCell.lightDirX;
      this._lastLightDirY = baseCell.lightDirY;
      this._lastFlowX = baseCell.flowX;
      this._lastFlowY = baseCell.flowY;

      if (!nutrientSurge && !vectorChanged) return;

      // Only rebud when no existing active apices remain below their depth cap.
      for (const apex of this.apices) {
        const cap = apex.kind === 'root' ? this.maxRootDepth : this.maxBranchDepth;
        if (apex.depth < cap) return;
      }

      const wantRoot = nutrientSurge && this.maxRootDepth > 0 && !vectorChanged;
      const segs = this.segments.filter((s) => (wantRoot ? s.isRoot : !s.isRoot));
      const anchorSeg = segs.length ? segs[segs.length - 1] : null;
      const bx = anchorSeg ? anchorSeg.x2 : this.x;
      const by = anchorSeg ? anchorSeg.y2 : this.y;
      const baseH = anchorSeg
        ? Math.atan2(anchorSeg.y2 - anchorSeg.y1, anchorSeg.x2 - anchorSeg.x1)
        : (wantRoot ? Math.PI / 2 : -Math.PI / 2);

      const theta = ((this.preset.angle || 22) * Math.PI) / 180;
      const cap = wantRoot ? this.maxRootDepth : this.maxBranchDepth;
      const dir = this._rand() < 0.5 ? 1 : -1;
      const bud = {
        id: (wantRoot ? 'R*' : 'A*') + this._reawakenBudget,
        x: bx,
        y: by,
        heading: normAngle(baseH + dir * theta),
        droop: 0,
        side: dir,
        depth: Math.max(0, cap - 2),
        kind: wantRoot ? 'root' : 'shoot',
        state: 'ACTIVE',
        cooldown: 0,
        ops: wantRoot ? null : this._compileInitialTape(this._grammar.axiom),
        pc: 0
      };
      this.apices.push(bud);
      this.growing = true;
      this._reawakenBudget -= 1;
      this.tickEvents.push({ type: 'awake', apex: bud.id, reason: nutrientSurge ? 'nutrients' : 'vector' });
    }

    /**
     * Root chemotropism + gravitropism: probes down-left, straight-down, and down-right
     * ~2.5 cells ahead to bend roots visibly toward underground fertilizer pockets.
     */
    _rootTropismHeading(apex, snapshot, segLen) {
      const cell = snapshot.cell || CONFIG.CELL_SIZE;
      const ahead = Math.max(segLen * 2.2, cell * 2.5);
      const spread = 0.85;
      const samples = [
        { ang: Math.PI / 2 - spread, w: 0 },
        { ang: Math.PI / 2, w: 0 },
        { ang: Math.PI / 2 + spread, w: 0 }
      ];
      let best = samples[1];
      let bestVal = -1;
      for (const s of samples) {
        const sx = apex.x + Math.cos(s.ang) * ahead;
        const sy = apex.y + Math.sin(s.ang) * ahead;
        const c = snapshot.readAtPixel ? snapshot.readAtPixel(sx, sy) : null;
        s.w = c ? c.nutrients : 0;
        if (s.ang === Math.PI / 2) s.w += 0.02;
        if (s.w > bestVal) { bestVal = s.w; best = s; }
      }
      if (bestVal <= 0.021) return Math.PI / 2;
      return best.ang;
    }

    /**
     * Steers high-order forest shoots away from a crowded neighboring crown.
     * Density probes use the fixed-size snapshot lookup, never iterate plants.
     * @returns {number|null} Adjusted heading, or null when no crown gap is detected.
     */
    _crownShynessSteering(apex, heading, snapshot, segLen, tropism) {
      if (
        this.biomeId !== 'FOREST' ||
        this.preset.terminal !== 'leaf' ||
        apex.depth < 3 ||
        typeof snapshot.readCanopyDensity !== 'function'
      ) return null;

      const probe = Math.max(30, segLen * 1.65);
      const sideOffset = 0.72;
      const left = heading - sideOffset;
      const right = heading + sideOffset;
      const leftDensity = snapshot.readCanopyDensity(
        apex.x + Math.cos(left) * probe,
        apex.y + Math.sin(left) * probe
      );
      const rightDensity = snapshot.readCanopyDensity(
        apex.x + Math.cos(right) * probe,
        apex.y + Math.sin(right) * probe
      );
      const densityGap = Math.abs(leftDensity - rightDensity);

      // Ignore the plant's own broadly even shade; react only to a clear edge.
      if (densityGap < 0.035) return null;

      const openSide = rightDensity < leftDensity ? 1 : -1;
      const escapeHeading = heading + openSide * 0.62;
      const gain = Math.min(0.62, 0.38 + 0.24 * tropism + Math.min(0.16, densityGap));
      return normAngle(steer(heading, escapeHeading, gain));
    }

    /**
     * Differential shoot tropism:
     *   - Corals (`perpendicular` / `oblique`): strong alignment to marine current `(flowX, flowY)`
     *     while preserving branching spread so fans open broadly (`150-210 px`).
     *   - Terrestrial overhead sun (`|lightDirX| < 0.15` and `|L_R - L_L| <= 0.08`):
     *     gentle phototropism (`0.12-0.22` scaled by `tropism`) so `±angle` branches keep
     *     wide crowns (`160-240 px`) and `&` droop arches naturally.
     *   - Tilted sun (`|lightDirX| >= 0.15`) or strong lateral shade (`|L_R - L_L| > 0.08`):
     *     boosted directional steering toward light / away from shadows.
     */
    _shootTropismSteering(apex, grammarHeading, droop, snapshot, segLen, tropism) {
      const crownHeading = this._crownShynessSteering(
        apex, grammarHeading, snapshot, segLen, tropism
      );
      if (crownHeading !== null) return { heading: crownHeading };
      if (tropism <= 0.001) return { heading: grammarHeading };

      const preset = this.preset;
      const align = preset.flowAlignment;

      // --- Marine corals: current alignment ---
      if (align === 'perpendicular' || align === 'oblique') {
        const c = snapshot.readAtPixel ? snapshot.readAtPixel(apex.x, apex.y) : null;
        const fx = c ? c.flowX : 0;
        const fy = c ? c.flowY : 0;
        const fmag = Math.hypot(fx, fy);
        let target = -Math.PI / 2;
        if (fmag > 0.01) {
          if (align === 'perpendicular') {
            const n1 = { x: -fy, y: fx };
            const n2 = { x: fy, y: -fx };
            const up = n1.y < n2.y ? n1 : n2;
            target = Math.atan2(up.y, up.x);
            // Trunk aligns firmly to normal; fan branches keep ±28°-40° spread around normal
            // so >=75% of segments stay perpendicular (`|dy|>=|dx|`) while opening a wide fan.
            const gain = apex.depth === 0
              ? Math.min(0.9, 0.75 * tropism)
              : Math.min(0.52, (0.18 + 0.34 * tropism));
            return { heading: normAngle(steer(grammarHeading, target, gain)) };
          }
          // Oblique (`coral_branch`): lean clearly along the marine current vector.
          const flowAng = Math.atan2(fy, fx);
          target = steer(-Math.PI / 2, flowAng, 0.48);
          const gain = Math.min(0.62, 0.24 + 0.42 * tropism);
          return { heading: normAngle(steer(grammarHeading, target, gain)) };
        }
        return { heading: normAngle(steer(grammarHeading, target, 0.2 * tropism)) };
      }

      // --- Terrestrial phototropism ---
      const here = snapshot.readAtPixel ? snapshot.readAtPixel(apex.x, apex.y) : null;
      const ldx = here ? here.lightDirX : 0;
      const ldy = here ? here.lightDirY : 1;
      const toLightAng = Math.atan2(-ldy, -ldx);

      // Lateral brightness probes ahead-left and ahead-right of current heading.
      const probe = Math.max(14, segLen * 1.6);
      const leftAng = grammarHeading - 0.65;
      const rightAng = grammarHeading + 0.65;
      const lc = snapshot.readAtPixel
        ? snapshot.readAtPixel(apex.x + Math.cos(leftAng) * probe, apex.y + Math.sin(leftAng) * probe)
        : null;
      const rc = snapshot.readAtPixel
        ? snapshot.readAtPixel(apex.x + Math.cos(rightAng) * probe, apex.y + Math.sin(rightAng) * probe)
        : null;
      const ll = lc ? lc.light : 1;
      const rl = rc ? rc.light : 1;
      const grad = rl - ll;
      const absGrad = Math.abs(grad);

      const sunTilted = Math.abs(ldx) >= 0.15;
      const strongShadeEdge = absGrad > 0.08;

      if (!sunTilted && !strongShadeEdge) {
        // Overhead sun + uniform light: gentle upward tropism (`0.12-0.22` range)
        // so branches keep their natural ±angle crown architecture!
        if (preset.isAnchorable && this.maxRootDepth === 0) {
          // Rock-hugging lichen: stay low and spread laterally over the boulder.
          return { heading: normAngle(steer(grammarHeading, toLightAng, 0.04 * tropism)) };
        }
        if (droop > 0.05) {
          // Weeping (`&`) or arched fern fronds preserve their graceful downward arch.
          return { heading: normAngle(steer(grammarHeading, toLightAng, 0.06 * tropism)) };
        }
        const gentleGain = (0.12 + 0.10 * tropism) * (apex.depth === 0 ? 1.2 : 0.75);
        return { heading: normAngle(steer(grammarHeading, toLightAng, gentleGain)) };
      }

      // Tilted sun (`VECTOR`) or strong lateral shadow edge: marked phototropic bending!
      let target = toLightAng;
      if (strongShadeEdge) {
        const escapeAng = grammarHeading + (grad > 0 ? 0.72 : -0.72);
        target = sunTilted ? steer(toLightAng, escapeAng, 0.55) : escapeAng;
      }
      const activeGain = Math.min(0.78, (0.26 + 0.48 * tropism) * (droop > 0.2 ? 0.65 : 1.0));
      return { heading: normAngle(steer(grammarHeading, target, activeGain)) };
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
          // Topology link priority: the segment this apex last drew, else the
          // parent segment recorded when the apex was spawned (axillary/root
          // branch), else any id carried on the proposal. This guarantees every
          // branched segment keeps a real parentSegId instead of falling back to
          // null and relying on coordinate matching.
          const parentSegId = apex._lastSegmentId || apex.parentSegId || p.parentSegId || null;
          const segmentId = `S${this.id}_${++this._segmentSeq}`;
          p._segmentId = segmentId;
          p.parentSegId = parentSegId;
          const originX = p.x1;
          const originY = p.y1;
          apex.x = p.x2;
          apex.y = p.y2;
          apex.depth += 1;
          apex.cooldown = interval - 1;

          if (p.isRoot) {
            apex.heading = p._commitHeading ?? apex.heading;
            // Register consolidated underground root node for continuous uptake.
            if (this.rootNodes.length < 28) {
              this.rootNodes.push({ x: p.x2, y: p.y2, depth: apex.depth });
            }
            if (p._rootBranch && this.moduleCount < CONFIG.MAX_MODULES_PER_PLANT) {
              const sign = this._rand() < 0.5 ? 1 : -1;
              newApices.push({
                id: apex.id + '[',
                x: p.x2,
                y: p.y2,
                heading: normAngle(apex.heading + sign * p._theta),
                droop: 0,
                side: sign,
                depth: apex.depth,
                branchOrder: apex.branchOrder || 0,
                kind: 'root',
                auxinSignal: 0,
                state: 'ACTIVE',
                cooldown: interval - 1,
                ops: null,
                pc: 0
              });
              apex.heading = normAngle(apex.heading - sign * p._theta * 0.45);
              this.tickEvents.push({ type: 'branched', apex: apex.id, depth: apex.depth });
            } else {
              this.tickEvents.push({ type: 'grown', apex: apex.id, depth: apex.depth });
            }
          } else if (p._grammarPlan) {
            const gp = p._grammarPlan;
            apex.ops = gp.ops;
            apex.pc = gp.pc;
            apex.heading = gp.nextHeading;
            apex.droop = gp.nextDroop;
            apex.side = gp.nextSide;

            let spawnedAny = false;
            // Spawn pre-segment `[ ... ]` branches anchored at `(x1, y1)` (e.g. basal rosettes).
            for (let i = 0; i < gp.preBranches.length; i++) {
              if (this.moduleCount + newApices.length >= CONFIG.MAX_MODULES_PER_PLANT) break;
              const b = gp.preBranches[i];
              newApices.push(this._createAxillaryApex(
                apex, b, originX, originY, Math.max(0, apex.depth - 1),
                apex._lastSegmentId || null, `${apex.id}[${i}`, gp.tropismDelta * 0.35
              ));
              spawnedAny = true;
            }
            // Spawn post-segment `[ ... ]` branches anchored at `(x2, y2)`.
            for (let i = 0; i < gp.postBranches.length; i++) {
              if (this.moduleCount + newApices.length >= CONFIG.MAX_MODULES_PER_PLANT) break;
              const b = gp.postBranches[i];
              newApices.push(this._createAxillaryApex(
                apex, b, p.x2, p.y2, apex.depth,
                p._segmentId || null, `${apex.id}[${i}`, gp.tropismDelta * 0.5
              ));
              spawnedAny = true;
            }

            if (!gp.hasFutureStep || apex.depth >= this.maxBranchDepth) {
              apex.depth = Infinity; // parent tape completed
            }

            if (spawnedAny) {
              this.tickEvents.push({ type: 'branched', apex: apex.id, depth: apex.depth });
            } else {
              this.tickEvents.push({ type: 'grown', apex: apex.id, depth: apex.depth });
            }
          }
        }

        const prevSegmentId = apex ? (apex._lastSegmentId || null) : null;
        const segmentId = p._segmentId || `S${this.id}_${++this._segmentSeq}`;
        if (apex) apex._lastSegmentId = segmentId;
        this.segments.push({
          id: segmentId,
          parentSegId: p.parentSegId ?? prevSegmentId,
          x1: p.x1,
          y1: p.y1,
          x2: p.x2,
          y2: p.y2,
          width: p.width,
          isRoot: p.isRoot,
          depth: p.depth,
          isTerminal: p.isTerminal,
          kind: p.kind,
          droop: p.droop || 0,
          leafBearing: !p.isRoot && this.preset.terminal === 'leaf' &&
            (this.speciesId === 'forest_pioneer' || p.depth >= 3 || p.isTerminal),
          leafAgeTicks: 0,
          leafStressTicks: 0,
          leafSenescenceStage: 0,
          leafDetached: false,
          leafDetachedTicks: 0,
          leafCycles: 0
        });
        if (!p.isRoot) this._bareTicks = 0;
        this.moduleCount += p.newModules || 1;
        if (p.energyCost) this.energy = Math.max(0, this.energy - p.energyCost);
      }

      for (const p of rejected) {
        const apex = p.apexRef;
        if (apex) {
          apex.depth = Infinity;
        }
        this.tickEvents.push({ type: 'blocked', isRoot: p.isRoot });
      }

      for (const a of newApices) this.apices.push(a);

      // Prune blocked or completed apices.
      this.apices = this.apices.filter((a) => Number.isFinite(a.depth));
      this._refreshAuxinDominance();
      if (this.apices.length === 0) {
        this.growing = false;
        this.tickEvents.push({ type: 'matured', plant: this.id });
      }
    }

    /** Adds energy to the shared reserve (from root uptake, photosynthesis, or fertilizer). */
    addEnergy(amount) {
      this.energy = Math.max(0, Math.min(1.6, this.energy + amount));
    }

    /**
     * Ages attached foliage independently of shoot growth, regrows leaves on
     * bare branches when light and root energy are healthy, and triggers
     * natural decomposition after prolonged leafless exhaustion.
     */
    advanceSenescence(snapshot) {
      if (!this.alive || this.preset.terminal !== 'leaf' || !this.segments.length) return null;
      this._senescenceTick += 1;
      if (this._senescenceTick % SENESCENCE_INTERVAL !== 0) return null;

      const minLight = this.preset.minLight || 0.16;
      const energyCost = this.preset.energyCost || 0.022;
      const fallen = [];
      const regrown = [];
      let renderChanged = false;
      let canopyChanged = false;
      let leafBearingCount = 0;
      let attachedCount = 0;
      let sunlitAttached = 0;
      // Use previous tick's sunlit-crown flag (and current top light) so mid-crown
      // branches (depth >= 5) inside an open sunlit tree can regrow leaves instead
      // of being permanently locked bare by self-shading from depth 7.
      const hadSunlitCrown = Boolean(this._hasSunlitCrown);

      for (const segment of this.segments) {
        const leafBearing = segment.leafBearing ??
          (this.speciesId === 'forest_pioneer' || segment.depth >= 3 || segment.isTerminal);
        if (segment.isRoot || !leafBearing) continue;

        leafBearingCount += 1;

        if (segment.leafDetached) {
          segment.leafDetachedTicks = (segment.leafDetachedTicks || 0) + SENESCENCE_INTERVAL;
          const cooldown = this.energy >= 0.9
            ? Math.floor(REGROW_COOLDOWN_TICKS * 0.5)
            : REGROW_COOLDOWN_TICKS;
          if (segment.leafDetachedTicks >= cooldown && this.energy >= energyCost * 1.5) {
            const light = snapshot?.readLightAtPixel
              ? snapshot.readLightAtPixel(segment.x2, segment.y2)
              : (snapshot?.readAtPixel ? (snapshot.readAtPixel(segment.x2, segment.y2)?.light ?? 1) : 1);
            const crownDiffuseOk = hadSunlitCrown && segment.depth >= 5 && this.energy >= 0.35;
            if (light >= minLight * 1.15 || crownDiffuseOk) {
              segment.leafDetached = false;
              segment.leafDetachedTicks = 0;
              segment.leafAgeTicks = 0;
              segment.leafStressTicks = 0;
              segment.leafSenescenceStage = 0;
              segment.leafCycles = (segment.leafCycles || 0) + 1;
              this._totalLeafCycles = Math.max(this._totalLeafCycles || 0, segment.leafCycles);
              this.energy = Math.max(0, this.energy - 0.002);
              attachedCount += 1;
              if (light > 0.6) sunlitAttached += 1;
              regrown.push(segment);
              renderChanged = true;
              canopyChanged = true;
            }
          }
          continue;
        }

        const light = snapshot?.readLightAtPixel
          ? snapshot.readLightAtPixel(segment.x2, segment.y2)
          : (snapshot?.readAtPixel ? (snapshot.readAtPixel(segment.x2, segment.y2)?.light ?? 1) : 1);

        segment.leafAgeTicks = (segment.leafAgeTicks || 0) + SENESCENCE_INTERVAL;
        const crownDiffuseOk = hadSunlitCrown && segment.depth >= 5 && this.energy >= 0.35;
        const lowLight = light < minLight && !crownDiffuseOk;
        const depleted = this.energy < (this.preset.energyCost || 0.035) * 0.45;
        if (lowLight || depleted) {
          segment.leafStressTicks = (segment.leafStressTicks || 0) + SENESCENCE_INTERVAL;
        } else {
          segment.leafStressTicks = Math.max(0, (segment.leafStressTicks || 0) - SENESCENCE_INTERVAL);
        }

        const ageProgress = Math.max(0, Math.min(1, (segment.leafAgeTicks - 64) / 136));
        const stressProgress = Math.max(0, Math.min(1, (segment.leafStressTicks - 24) / 64));
        const senescence = Math.max(ageProgress, stressProgress);
        const stage = Math.min(3, Math.floor(senescence * 4));
        if (stage !== (segment.leafSenescenceStage || 0)) {
          segment.leafSenescenceStage = stage;
          renderChanged = true;
        }
        if (senescence >= 1) {
          segment.leafDetached = true;
          segment.leafDetachedTicks = 0;
          fallen.push({
            x: segment.x2,
            y: segment.y2,
            nutrients: 0.008 * Math.max(1, segment.width || 1)
          });
          renderChanged = true;
          canopyChanged = true;
        } else {
          attachedCount += 1;
          if (light > 0.6) sunlitAttached += 1;
        }
      }

      this._hasSunlitCrown = sunlitAttached > 0;

      // Mature energy balance: sunlit canopy recovers via photosynthesis while
      // shaded or bare plants slowly expend maintenance energy.
      if (!this.growing && leafBearingCount > 0) {
        if (attachedCount > 0) {
          const net = 0.012 * (sunlitAttached / leafBearingCount) - 0.006 * (attachedCount / leafBearingCount);
          if (net >= 0) this.addEnergy(net);
          else this.energy = Math.max(0, this.energy + net);
        } else {
          this.energy = Math.max(0, this.energy - 0.004);
        }
      }

      // Track consecutive leafless time after maturity for natural decomposition.
      let decomposed = false;
      const hasGrowingShoots = this.growing && this.apices.some((a) => a.kind === 'shoot' && a.state === 'ACTIVE');
      if (!hasGrowingShoots && !this.growing && attachedCount === 0 && (leafBearingCount > 0 || !this.apices.length)) {
        this._bareTicks = (this._bareTicks || 0) + SENESCENCE_INTERVAL;
        const starvedBare = this.energy <= 0.12 && this._bareTicks >= DECOMPOSE_STARVED_BARE_TICKS;
        const chronicBare = this._bareTicks >= DECOMPOSE_CHRONIC_BARE_TICKS;
        if (starvedBare || chronicBare) {
          decomposed = true;
        }
      } else {
        this._bareTicks = 0;
      }

      return renderChanged || canopyChanged || fallen.length || regrown.length || decomposed
        ? { renderChanged, canopyChanged, fallen, regrown, decomposed }
        : null;
    }

    /**
     * Prunes the segments selected by the engine and every descendant segment.
     * Segment ids are used when available; coordinate links provide compatibility
     * with serialized and synthetic scenes that predate parentSegId metadata.
     * @param {number[]} hitIndices Indices in this.segments.
     * @param {{x:number,y:number,radius:number}} context Cut location.
     * @returns {object[]} Removed segment objects.
     */
    pruneBranch(hitIndices, context = {}) {
      if (!Array.isArray(hitIndices) || hitIndices.length === 0 || !Array.isArray(this.segments)) {
        return [];
      }

      const segs = this.segments;
      const removedIdx = new Set();
      const initial = hitIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < segs.length);
      for (const i of initial) {
        const segment = segs[i];
        if (segment && !segment.isRoot) removedIdx.add(i);
      }

      // Traverse descendants from every cut segment. ID links handle new segments;
      // exact coordinate links keep pruning compatible with scenes/snapshots that
      // predate parentSegId metadata or synthetic/test segments.
      const queue = Array.from(removedIdx);
      while (queue.length) {
        const removedIndex = queue.shift();
        const removed = segs[removedIndex];
        if (!removed) continue;

        for (let i = 0; i < segs.length; i++) {
          if (removedIdx.has(i) || segs[i].isRoot) continue;
          const child = segs[i];
          const linkedById =
            typeof removed.id === 'string' &&
            typeof child.parentSegId === 'string' &&
            child.parentSegId === removed.id;
          // Coordinate matching is a FALLBACK only for segments without a real
          // parent id (synthetic/test segments or legacy scenes that predate
          // parentSegId). When the child has a parentSegId, id-linking is the
          // single source of truth, so a mere coordinate collision never cascades.
          const linkedByTip =
            typeof child.parentSegId !== 'string' &&
            child.x1 === removed.x2 &&
            child.y1 === removed.y2;
          if (linkedById || linkedByTip) {
            removedIdx.add(i);
            queue.push(i);
          }
        }
      }

      const r = Math.max(2, Number(context.radius) || 18);
      const cx = Number(context.x);
      const cy = Number(context.y);
      const removed = [];
      const kept = [];
      for (let i = 0; i < segs.length; i++) {
        if (removedIdx.has(i)) removed.push(segs[i]);
        else kept.push(segs[i]);
      }

      const removedIds = new Set(
        removed.map((segment) => segment.id).filter((id) => typeof id === 'string')
      );
      const deadTips = new Set();
      for (const s of removed) deadTips.add(`${s.x2},${s.y2}`);
      for (const s of kept) deadTips.delete(`${s.x2},${s.y2}`);

      this.segments = kept;

      const r2 = r * r;
      this.apices = (this.apices || []).filter((apex) => {
        if (apex.kind === 'root') return true;
        if (removedIds.has(apex.parentSegId)) return false;
        if (deadTips.has(`${apex.x},${apex.y}`)) return false;
        const dx = apex.x - cx;
        const dy = apex.y - cy;
        return apex.x === this.x && apex.y === this.y || dx * dx + dy * dy > r2;
      });
      this._refreshAuxinDominance();

      const cutBoundary = [];
      for (const s of kept) {
        if (!s.isRoot) {
          const dx = s.x2 - cx;
          const dy = s.y2 - cy;
          if (dx * dx + dy * dy <= r2 * 4) cutBoundary.push(s);
        }
      }
      if (cutBoundary.length === 0 && kept.some((s) => !s.isRoot)) {
        cutBoundary.push(...kept.filter((s) => !s.isRoot).slice(-3));
      }

      if (removed.length > 0 && !context.fromRock) {
        const interval = Math.max(1, this.preset.growthIntervalTicks || 1);
        const theta = ((this.preset.angle || 22) * Math.PI) / 180;
        const existingParents = new Set(
          this.apices.map((a) => a.parentSegId).filter((id) => typeof id === 'string')
        );
        const regrowthExpr = this._grammar.hasX ? 'X' : (this._grammar.axiom || 'F');
        const maxNewDepth = Math.max(0, this.maxBranchDepth - 2);

        for (const s of cutBoundary) {
          if (typeof s.id === 'string' && existingParents.has(s.id)) continue;
          if (this.apices.some((a) => a.kind === 'shoot' && a.x === s.x2 && a.y === s.y2)) continue;
          if (this.apices.length >= 8) break;

          const side = (s.depth || 0) % 2 === 0 ? 1 : -1;
          const segAngle = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 0.01
            ? Math.atan2(s.y2 - s.y1, s.x2 - s.x1)
            : -Math.PI / 2;
          const heading = normAngle(steer(segAngle + side * theta * 0.35, -Math.PI / 2, 0.25));
          const startDepth = Math.min(maxNewDepth, (s.depth || 0) + 1);

          this.apices.push({
            id: `${this.id}R${s.id || this.apices.length}`,
            x: s.x2,
            y: s.y2,
            heading,
            droop: s.droop || 0,
            side,
            depth: startDepth,
            branchOrder: Math.max(0, Math.min(2, startDepth)),
            kind: 'shoot',
            isLeader: startDepth <= 1,
            auxinSignal: startDepth <= 1 ? 1 : 0.4,
            state: 'ACTIVE',
            cooldown: interval - 1,
            parentSegId: s.id || null,
            ops: this._compileInitialTape(regrowthExpr),
            pc: 0
          });
        }

        // Grant a bounded regrowth window so matured trees (age > MAX_PLANT_AGE)
        // can actually sprout new branches after pruning.
        if (this.apices.some((a) => a.kind === 'shoot')) {
          this._maxActiveAge = Math.min(
            CONFIG.MAX_PLANT_AGE * 4,
            Math.max(this._maxActiveAge || CONFIG.MAX_PLANT_AGE, this.age + 90)
          );
          this._bareTicks = 0;
        }
      }

      this.moduleCount = Math.max(1, (this.moduleCount || 1) - removed.length);
      if (this.apices.length === 0) {
        this.growing = false;
      } else {
        this.growing = true;
      }
      return removed;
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
      this.version = '3.2';
      this._plantSeq = 0;
    }

    /** Resets the per-engine sequence counter so scene replays produce identical PRNG seeds. */
    resetSequence() {
      this._plantSeq = 0;
    }

    /** Returns the next deterministic plant sequence index for this engine instance. */
    nextSequence() {
      return ++this._plantSeq;
    }

    /** Instantiates a PlantInstance from a species preset. */
    createPlant(x, y, speciesPreset) {
      return new PlantInstance(x, y, speciesPreset, this);
    }
  }

  global.LSystemEngine = LSystemEngine;
  global.PlantInstance = PlantInstance;
})(window);
