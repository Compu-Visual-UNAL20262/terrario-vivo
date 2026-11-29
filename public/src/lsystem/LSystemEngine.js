// @owner Nicolas
// LSystemEngine + PlantInstance — crecimiento L-System paramétrico dual.
// Script clásico: expone `window.LSystemEngine` y `window.PlantInstance`.
//
// MOTOR L-SYSTEM v3.1 — gramática paramétrica dual con pila:
//   - Reserva energética compartida (`energy`) por planta.
//   - Dos ápices iniciales:
//       * aéreo/marino  'A'  apuntando hacia arriba (-PI/2)
//       * radicular     'R'  apuntando hacia abajo  (+PI/2)  si rootDepth > 0
//   - En step(envSnapshot, appParams) se reescriben los módulos activos con
//     reglas de crecimiento (F) y bifurcación con pila [ ] y ángulos +/-.
//   - Dormancia reversible: con poca luz o energía el ápice pasa a DORMANT y
//     despierta cuando vuelve la luz (girar el sol) o sube la energía (fertilizar).
//   - Tropismos escalados por appParams.tropismStrength:
//       * Fototropismo (brotes): hacia -lightDir y hacia el lado más iluminado.
//       * Corriente marina (corales): perpendicular / oblicuo a (flowX, flowY).
//       * Quimiotropismo + gravitropismo (raíces): hacia el suelo más fértil.
//   - Registra tickEvents: grown, branched, dormantShade, dormantNutrients,
//     blocked, matured.
//
// Propuesta de segmento (contrato que valida/consume el motor):
//   { x1, y1, x2, y2, width, depth, isRoot, isTerminal, kind,
//     nutrientCost, energyCost, apexRef, newModules }

(function (global) {
  'use strict';

  let _plantSeq = 0;

  const TAU = Math.PI * 2;

  /** Normaliza un ángulo a (-PI, PI]. */
  function normAngle(a) {
    while (a <= -Math.PI) a += TAU;
    while (a > Math.PI) a -= TAU;
    return a;
  }

  /** Gira `from` hacia `to` una fracción `t` por el camino más corto. */
  function steer(from, to, t) {
    const d = normAngle(to - from);
    return from + d * t;
  }

  class PlantInstance {
    /**
     * @param {number} x  posición de la semilla (px)
     * @param {number} y
     * @param {object} speciesPreset  preset puro de Ecosystems
     * @param {LSystemEngine} engine
     */
    constructor(x, y, speciesPreset, engine) {
      this.id = `plant_${++_plantSeq}`;
      this.x = x;
      this.y = y;
      this.preset = speciesPreset || {};
      this.engine = engine;
      this.biomeId = this.preset.biomeId || null;
      this.speciesId = this.preset.id || null;

      this.age = 0;            // en ticks
      this.alive = true;       // la planta EXISTE
      this.growing = true;     // la planta aún tiene ápices que crecen
      this.moduleCount = 1;    // la semilla cuenta como 1

      // Reserva energética compartida. Fertilizar / consumir raíces la alteran.
      this.energy = 0.5;

      // Profundidades máximas efectivas (respetan límites de seguridad).
      this.maxBranchDepth = Math.min(
        this.preset.maxDepth || this.preset.branchDepth || 4,
        CONFIG.MAX_BRANCH_DEPTH
      );
      this.maxRootDepth = Math.min(
        this.preset.rootDepth || 0,
        CONFIG.MAX_ROOT_DEPTH
      );

      // Ápices activos. heading en radianes; -PI/2 apunta hacia arriba.
      // state: 'ACTIVE' | 'DORMANT'. Un ápice dormante puede despertar.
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

      // Segmentos confirmados (para serialización / recuento).
      this.segments = [];
      this._lastProposals = [];
      // Eventos del último tick (consumidos por métricas/depuración).
      this.tickEvents = [];
      // Semilla de aleatoriedad determinista por planta (ramificación estable).
      this._rng = (this.id.length * 2654435761) >>> 0;
    }

    /** PRNG lineal determinista [0,1). */
    _rand() {
      this._rng = (this._rng * 1664525 + 1013904223) >>> 0;
      return this._rng / 4294967296;
    }

    get activeApexCount() {
      if (!this.growing) return 0;
      return this.apices.filter((a) => a.state === 'ACTIVE').length;
    }

    // ------------------------------------------------------------------
    // Muestreo del entorno a partir del snapshot (coordenadas de celda).
    // ------------------------------------------------------------------
    _readAt(snapshot, px, py) {
      return snapshot.readAtPixel ? snapshot.readAtPixel(px, py) : null;
    }

    /**
     * Propone nuevos segmentos para este tick.
     * NO recibe la grilla viva, solo un snapshot y parámetros de la app.
     * @param {object} envSnapshot  resultado de envGrid.createSnapshot()
     * @param {object} appParams    { tropismStrength, nutrientAvailability }
     * @returns {object[]} proposals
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

      const proposals = [];

      for (const apex of this.apices) {
        const isRoot = apex.kind === 'root';
        const maxDepth = isRoot ? this.maxRootDepth : this.maxBranchDepth;

        // Ápice agotado: ya no participa (se limpia en commit).
        if (apex.depth >= maxDepth) continue;

        // Ritmo de crecimiento (cactus crece cada 2 ticks, etc).
        if (apex.cooldown > 0) { apex.cooldown -= 1; continue; }

        // --- Evaluación ambiental en la punta del ápice ---
        const cellHere = this._readAt(envSnapshot, apex.x, apex.y);
        const light = cellHere ? cellHere.light : 1.0;

        // --- Dormancia reversible ---
        // Brotes: dependen de luz y energía. Raíces: solo de energía.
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
        // Si llegamos aquí, el ápice está (o vuelve a estar) activo.
        if (apex.state === 'DORMANT') {
          apex.state = 'ACTIVE';
          this.tickEvents.push({ type: 'awake', apex: apex.id });
        }

        // --- Tropismos: ajustan el heading antes de proponer el segmento ---
        const desired = this._tropismHeading(apex, envSnapshot, isRoot, segLen);
        // Intensidad de giro proporcional al tropismo configurado.
        const turn = 0.5 * tropism;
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
          // Metadatos para bifurcar en commit.
          _branch: !isTerminal && this._rand() < branchProb,
          _theta: theta
        });
      }

      this._lastProposals = proposals.slice(0, CONFIG.MAX_SEGMENTS_PER_TICK);
      return this._lastProposals;
    }

    /**
     * Calcula el heading deseado por tropismos para un ápice.
     * @returns {number} ángulo objetivo en radianes.
     */
    _tropismHeading(apex, snapshot, isRoot, segLen) {
      const preset = this.preset;
      const cell = snapshot.cell || CONFIG.CELL_SIZE;

      if (isRoot) {
        // Quimiotropismo + gravitropismo: muestrea nutrientes abajo-izq/centro/der.
        // Muestreo a ~2 celdas para detectar gradientes laterales de fertilización.
        const ahead = Math.max(segLen * 2.2, cell * 2.5);
        const spread = 0.85; // apertura lateral amplia
        const samples = [
          { ang: Math.PI / 2 - spread, w: 0 }, // abajo-izquierda
          { ang: Math.PI / 2, w: 0 },          // abajo-centro
          { ang: Math.PI / 2 + spread, w: 0 }  // abajo-derecha
        ];
        let best = samples[1];
        let bestVal = -1;
        for (const s of samples) {
          const sx = apex.x + Math.cos(s.ang) * ahead;
          const sy = apex.y + Math.sin(s.ang) * ahead;
          const c = snapshot.readAtPixel ? snapshot.readAtPixel(sx, sy) : null;
          s.w = c ? c.nutrients : 0;
          // Pequeño sesgo a favor del centro (gravitropismo) para empatar.
          if (s.ang === Math.PI / 2) s.w += 0.02;
          if (s.w > bestVal) { bestVal = s.w; best = s; }
        }
        // Sin señal de nutrientes: gravedad pura (hacia abajo).
        if (bestVal <= 0.021) return Math.PI / 2;
        return best.ang;
      }

      // --- Corales: alineación con la corriente marina ---
      const align = preset.flowAlignment;
      if (align === 'perpendicular' || align === 'oblique') {
        const c = snapshot.readAtPixel ? snapshot.readAtPixel(apex.x, apex.y) : null;
        const fx = c ? c.flowX : 0;
        const fy = c ? c.flowY : 0;
        const fmag = Math.hypot(fx, fy);
        if (fmag > 0.01) {
          if (align === 'perpendicular') {
            // Normales a la corriente; elige la que apunte hacia arriba (y<0).
            const n1 = { x: -fy, y: fx };
            const n2 = { x: fy, y: -fx };
            const up = n1.y < n2.y ? n1 : n2; // menor y => más hacia arriba
            return Math.atan2(up.y, up.x);
          }
          // Oblicuo: inclinado a favor de la corriente, pero desplegándose arriba.
          const flowAng = Math.atan2(fy, fx);
          // Mezcla 60% hacia arriba + 40% hacia la corriente.
          const upAng = -Math.PI / 2;
          return steer(upAng, flowAng, 0.4);
        }
        // Sin corriente: crece hacia arriba.
        return -Math.PI / 2;
      }

      // --- Fototropismo (brotes terrestres) ---
      const here = snapshot.readAtPixel ? snapshot.readAtPixel(apex.x, apex.y) : null;
      // Dirección hacia la fuente de luz = -lightDir (la luz "viene" de ahí).
      let toLightAng = -Math.PI / 2;
      if (here) {
        toLightAng = Math.atan2(-here.lightDirY, -here.lightDirX);
      }
      // Muestrea luz a izquierda/derecha para inclinarse al lado más iluminado.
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

      // Objetivo: hacia la luz, con sesgo lateral al lado más claro.
      return normAngle(steer(toLightAng, apex.heading + lateralBias, 0.35));
    }

    /**
     * Confirma el resultado del tick. El motor pasa los segmentos aceptados y
     * rechazados. Avanza los ápices aceptados (y bifurca); desactiva rechazados.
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
          // Bifurcación con pila: crea dos ápices hijos (+theta / -theta).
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
            // La rama madre se desvía al lado opuesto.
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
        // Las raíces recargan la reserva; los brotes la consumen (lo hace el
        // motor vía consumo real, pero mantenemos el balance interno aquí).
        if (p.energyCost) this.energy = Math.max(0, this.energy - p.energyCost);
      }

      for (const p of rejected) {
        const apex = p.apexRef;
        if (apex) {
          apex.depth = Infinity; // lo saca del crecimiento
        }
        this.tickEvents.push({ type: 'blocked', isRoot: p.isRoot });
      }

      // Añade hijos de bifurcación respetando el tope de ápices razonable.
      for (const a of newApices) this.apices.push(a);

      // Limpia ápices agotados (depth no finito).
      this.apices = this.apices.filter((a) => Number.isFinite(a.depth));
      // Sin ápices ACTIVOS ni DORMANT recuperables => deja de crecer.
      if (this.apices.length === 0) {
        this.growing = false;
        this.tickEvents.push({ type: 'matured', plant: this.id });
      }
    }

    /** Suma energía a la reserva (consumo radicular / fertilización). */
    addEnergy(amount) {
      this.energy = Math.max(0, Math.min(1.5, this.energy + amount));
    }

    /** Estado serializable mínimo (para exportScene). */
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

    /** Crea una PlantInstance a partir de un preset. */
    createPlant(x, y, speciesPreset) {
      return new PlantInstance(x, y, speciesPreset, this);
    }
  }

  global.LSystemEngine = LSystemEngine;
  global.PlantInstance = PlantInstance;
})(window);
