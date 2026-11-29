// @owner Ángel
// SimulationEngine — motor de ticks, validaciones y serialización.
// Script clásico: expone `window.SimulationEngine`.
//
// Construcción por inyección de dependencias:
//   new SimulationEngine({ envGrid, appState, lsystemEngine, turtleRenderer, particleSystem=null })
//
// Bucle de tiempo: acumula dt (segundos) escalado por appState.growthSpeed,
// ejecuta como máximo CONFIG.MAX_CATCH_UP_TICKS_PER_FRAME ticks por frame,
// respeta appState.isPaused.
//
// runTick() implementa el flujo de 6 pasos del contrato v3.1.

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

      /** @type {object[]} PlantInstance activas/inactivas. */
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
    // Ciclo de tiempo
    // ------------------------------------------------------------------

    /** @param {number} dt segundos transcurridos este frame. */
    update(dt) {
      // FPS (suavizado) para métricas.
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
      // Evita acumulación infinita tras un parón largo (cambio de pestaña).
      if (this._accumulator > interval) this._accumulator = interval;
    }

    /** Ejecuta un único tick (usado por el botón Step). */
    stepOnce() {
      this.runTick(CONFIG.TICK_INTERVAL_SECONDS);
    }

    setPaused(value) {
      this.appState.isPaused = Boolean(value);
    }

    // ------------------------------------------------------------------
    // Flujo de 6 pasos
    // ------------------------------------------------------------------
    runTick(tickDt) {
      const { envGrid, appState, turtleRenderer, particleSystem } = this;

      // (1) Avanzar el ambiente.
      envGrid.update(tickDt, appState);

      // (2) Snapshot de solo-lectura para las plantas.
      const snapshot = envGrid.createSnapshot();

      const appParams = {
        tropismStrength: appState.tropismStrength,
        nutrientAvailability: appState.nutrientAvailability
      };

      let proposedTotal = 0;
      let acceptedTotal = 0;
      let rejectedTotal = 0;
      let opacityChanged = false;
      // Contadores granulares de eventos del tick (inspector de gramática).
      const ev = { grown: 0, branched: 0, dormantShade: 0, dormantNutrients: 0, blocked: 0, matured: 0, awake: 0 };

      // Recorre solo plantas que aún crecen (las maduras siguen vivas en escena).
      for (const plant of this.plants) {
        if (!plant.alive || !plant.growing) continue;

        // (3) Obtener propuestas (SIN pasar la grilla viva).
        const proposals = plant.step(snapshot, appParams) || [];
        proposedTotal += proposals.length;

        const accepted = [];
        const rejected = [];

        // (4) Validar cada propuesta (Fronteras físicas + consumo).
        for (const p of proposals) {
          const verdict = this._validateSegment(plant, p);
          if (verdict.ok) accepted.push(p);
          else rejected.push(p);
        }

        // (5) Confirmar en la planta + geometría + opacidad.
        plant.commitProposals({ accepted, rejected });

        if (accepted.length) {
          turtleRenderer.buildGeometry(plant, accepted);
          for (const p of accepted) {
            // Solo los brotes (no las raíces) proyectan sombra sobre la luz.
            if (!p.isRoot) {
              // Opacidad por especie (segmentOpacity) escalada por grosor.
              const base = plant.preset?.segmentOpacity ?? 0.25;
              const opacity = Math.min(1, base + (p.width || 2) * 0.02);
              envGrid.addOpacity(p.x1, p.y1, p.x2, p.y2, opacity);
              opacityChanged = true;
            }
          }
        }

        acceptedTotal += accepted.length;
        rejectedTotal += rejected.length;

        // Agrega eventos del tick de esta planta (por tipo).
        for (const e of plant.tickEvents || []) {
          if (e.type && ev[e.type] !== undefined) ev[e.type] += 1;
        }
      }

      // (5b) Recalcular luz UNA sola vez al final del tick si hubo cambios.
      if (opacityChanged) envGrid.recomputeLight();

      // Emisión ambiental ligera.
      if (particleSystem && this.metrics.tickCount % 4 === 0) {
        particleSystem.emitAmbient(appState.activeBiomeId);
      }

      // (6) Métricas.
      this.metrics.tickCount += 1;
      this._recomputeAggregateMetrics();
      this.metrics.lastTickStats = {
        proposed: proposedTotal,
        accepted: acceptedTotal,
        rejected: rejectedTotal,
        // Desglose por evento (consumido por el inspector de gramática).
        grown: ev.grown,
        branched: ev.branched,
        dormantShade: ev.dormantShade,
        dormantNutrients: ev.dormantNutrients,
        blocked: ev.blocked,
        matured: ev.matured,
        awake: ev.awake,
        // Compatibilidad con la suite previa.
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
      this.metrics.plantCount = alive;     // plantas existentes (vivas)
      this.metrics.growingCount = growing; // subconjunto que aún crece
      this.metrics.activeApexCount = apex;
      this.metrics.totalSegments = segs;
    }

    // ------------------------------------------------------------------
    // Raycast de celdas (helper interno)
    // ------------------------------------------------------------------
    /** @returns {boolean} true si el segmento cruza alguna celda-obstáculo. */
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
    // Fronteras físicas + consumo radicular / marino (Actividad 4, Paso 3)
    // ------------------------------------------------------------------
    /**
     * Valida una propuesta de segmento según su tipo y aplica consumo.
     * @returns {{ok: boolean, reason?: string}}
     */
    _validateSegment(plant, p) {
      const envGrid = this.envGrid;
      const S = CONFIG.SUBSTRATES;

      // Celda destino (punta del segmento).
      const dest = envGrid.getCellAt(p.x2, p.y2);
      const outOfBounds = !dest;

      if (p.isRoot) {
        // --- Raíces ---
        // Fuera de la grilla: bloquear.
        if (outOfBounds) return { ok: false, reason: 'oob' };
        // Choca con ROCK (obstáculo): bloquear.
        if (dest.isObstacle) return { ok: false, reason: 'rock' };
        // Sale hacia AIR o WATER (debe permanecer en sustrato): bloquear.
        if (dest.substrateType === S.AIR || dest.substrateType === S.WATER) {
          return { ok: false, reason: 'surfaced' };
        }
        // Consumo radicular en la punta: recarga la reserva de la planta.
        const cx = Math.floor(p.x2 / envGrid.cell);
        const cy = Math.floor(p.y2 / envGrid.cell);
        const want = p.nutrientCost || 0.02;
        const taken = envGrid.consumeNutrients(cx, cy, want, plant.biomeId);
        plant.addEnergy(taken * 1.2); // la raíz alimenta la reserva
        return { ok: true };
      }

      // --- Brotes aéreos / marinos ---
      // Choca con obstáculo en la trayectoria.
      if (this.segmentHitsObstacle(p.x1, p.y1, p.x2, p.y2)) {
        return { ok: false, reason: 'obstacle' };
      }
      if (outOfBounds) return { ok: false, reason: 'oob' };
      // Intento de penetrar bajo tierra (SOIL/SAND): bloquear.
      if (dest.substrateType === S.SOIL || dest.substrateType === S.SAND) {
        return { ok: false, reason: 'buried' };
      }

      // Consumo energético del brote.
      const eCost = p.energyCost || 0.02;
      if (plant.biomeId === CONFIG.BIOMES.CORAL_REEF && dest.substrateType === S.WATER) {
        // Corales: absorben nutrientes disueltos de la celda WATER de la punta.
        const cx = Math.floor(p.x2 / envGrid.cell);
        const cy = Math.floor(p.y2 / envGrid.cell);
        const taken = envGrid.consumeNutrients(cx, cy, eCost, plant.biomeId);
        plant.addEnergy(taken);
        // Si no hay nutrientes disueltos ni reserva, se detiene.
        if (taken <= 0 && plant.energy < eCost) return { ok: false, reason: 'starved' };
      } else {
        // Brotes terrestres: consumen de la reserva energética (alimentada por
        // las raíces). Si no hay reserva, intenta el radio radicular en la base.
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
    // API pública de gestión
    // ------------------------------------------------------------------

    /**
     * Planta una semilla con auto-snap al sustrato.
     * Si (x,y) cae en una celda plantable, siembra ahí. Si cae en AIR/WATER,
     * busca hacia abajo en la misma columna la primera superficie de sustrato
     * plantable y no obstruida, y siembra en esa superficie. Si no hay sustrato
     * válido en toda la columna, retorna null.
     * @returns {object|null} la PlantInstance creada.
     */
    spawnPlant(x, y, speciesId) {
      if (this.metrics.plantCount >= CONFIG.MAX_PLANTS) return null;
      const preset = global.Ecosystems?.getSpecies?.(speciesId);
      if (!preset) {
        console.warn('[SimulationEngine] especie desconocida:', speciesId);
        return null;
      }

      // Resolver el punto de siembra: snap a la superficie del sustrato.
      let spawnX = x;
      let spawnY = y;
      if (this.envGrid.isPlantablePixel(x, y)) {
        // Clic directo sobre sustrato: anclar al borde superior de esa celda.
        const surface = this.envGrid.findPlantableSurface(x, 0);
        if (surface) { spawnX = surface.x; spawnY = surface.y; }
      } else {
        // Clic en aire/agua: caer hasta la primera superficie plantable.
        const surface = this.envGrid.findPlantableSurface(x, y);
        if (!surface) return null; // columna sin sustrato válido
        spawnX = surface.x;
        spawnY = surface.y;
      }

      const plant = this.lsystemEngine.createPlant(spawnX, spawnY, preset);
      this.plants.push(plant);
      this._recomputeAggregateMetrics();
      if (this.particleSystem) {
        // Estilo de estallido según el bioma (tierra/burbujas/polvo).
        this.particleSystem.emitSeedPlant(spawnX, spawnY, plant.biomeId || preset.biomeId);
      }
      return plant;
    }

    /** Resetea toda la simulación para un bioma. */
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

    /** Dibuja la capa de plantas (buffer cacheado) + indicadores dinámicos. */
    draw() {
      this.turtleRenderer.drawAll(this.plants);
    }

    getMetrics() {
      return { ...this.metrics };
    }

    /**
     * Captura una miniatura del canvas de p5 escalada a width x height.
     * Devuelve un Data URL (webp, con fallback a jpeg) o null si no hay DOM.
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

        // Preferir WebP; si el navegador no lo soporta devuelve PNG -> usar JPEG.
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
    // Serialización (escena v1)
    // ------------------------------------------------------------------
    exportScene() {
      // Recolecta las definiciones de especies custom usadas por las plantas
      // actuales (round-trip Opción B). Deduplica por speciesId.
      const customSpecies = [];
      const seenCustom = new Set();
      for (const p of this.plants) {
        const sp = p.speciesId;
        if (!sp || seenCustom.has(sp)) continue;
        const preset = global.Ecosystems?.getSpecies?.(sp);
        if (preset && preset.isCustom) {
          seenCustom.add(sp);
          // Copia plana (los presets custom están congelados).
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
     * Reconstruye una escena desde un payload v1. Re-siembra desde las semillas
     * (el crecimiento se regenera por simulación, manteniendo el tamaño acotado).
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

      // Registrar especies custom antes de sembrar (Opción B).
      (payload.customSpecies || []).forEach((sp) => {
        global.Ecosystems?.registerCustomSpecies?.(sp.biomeId || biomeId, sp);
      });

      (payload.seeds || []).forEach((s) => this.spawnPlant(s.x, s.y, s.speciesId));
      return true;
    }

    // ------------------------------------------------------------------
    // Experimentos ecológicos prearmados (Actividad 2)
    // ------------------------------------------------------------------
    /** Metadatos de los 3 experimentos curados (para poblar el HUD). */
    static get EXPERIMENTS() {
      return [
        { id: 'canopy_competition', label: '1. Competencia de Dosel', biomeId: 'FOREST' },
        { id: 'reef_current', label: '2. Corriente Marina', biomeId: 'CORAL_REEF' },
        { id: 'arid_oasis', label: '3. Oasis Subterráneo', biomeId: 'ARID_CAVE' }
      ];
    }

    /**
     * Carga un escenario curado que demuestra un fenómeno clave de inmediato.
     * Reutiliza reset(biomeId) + importOverrides(...) + spawnPlant(...).
     * @param {string} experimentId
     * @returns {boolean} true si el experimento existe y se cargó.
     */
    loadExperiment(experimentId) {
      const payload = this._buildExperiment(experimentId);
      if (!payload) {
        console.warn('[SimulationEngine] experimento desconocido:', experimentId);
        return false;
      }
      return this.importScene(payload);
    }

    /** Construye el payload v1 de un experimento (datos puros). */
    _buildExperiment(id) {
      const cell = this.envGrid.cell;
      const cols = this.envGrid.cols;
      const rows = this.envGrid.rows;
      const surfaceRow = rows - 12; // coherente con EnvironmentGrid.reset()
      const px = (cx) => cx * cell + cell / 2; // centro de celda en px

      if (id === 'canopy_competition') {
        // 2 árboles de dosel espaciados + 3 helechos pioneros intercalados.
        const flows = [];
        // Sol ligeramente inclinado: lightDir (0.25, 0.96).
        return {
          version: 1,
          biomeId: 'FOREST',
          environment: { biomeId: 'FOREST', obstacles: [], nutrients: [], flows, lightDir: [0.25, 0.96] },
          seeds: [
            { x: 260, y: 560, speciesId: 'forest_canopy' },
            { x: 700, y: 560, speciesId: 'forest_canopy' },
            { x: 420, y: 560, speciesId: 'forest_pioneer' },
            { x: 540, y: 560, speciesId: 'forest_pioneer' },
            { x: 820, y: 560, speciesId: 'forest_pioneer' }
          ],
          customSpecies: []
        };
      }

      if (id === 'reef_current') {
        // 2 formaciones rocosas en el fondo + corriente horizontal marcada.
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
        // Afloramientos justo sobre el lecho (REEF).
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
        // Afloramientos de roca (líquenes) + cactus con bolsas de nutrientes
        // desplazadas lateralmente bajo tierra (quimiotropismo radicular).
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
        // Rocas aflorando sobre la arena (para los líquenes anclados en ROCK).
        addRock(20, surfaceRow, 2);
        addRock(76, surfaceRow, 2);
        // Cactus en arena (columnas 42 y 60).
        const cactusCols = [42, 60];
        // Bolsa de fertilizante desplazada a la DERECHA de cada cactus, bajo tierra.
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
            // Líquenes anclados en las rocas aflorantes.
            { x: px(20), y: 420, speciesId: 'arid_lichen' },
            { x: px(76), y: 420, speciesId: 'arid_lichen' },
            // Cactus en la arena, alineados con sus bolsas de nutrientes.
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
