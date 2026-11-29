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

      // Recorre solo plantas que aún crecen (las maduras siguen vivas en escena).
      for (const plant of this.plants) {
        if (!plant.alive || !plant.growing) continue;

        // (3) Obtener propuestas (SIN pasar la grilla viva).
        const proposals = plant.step(snapshot, appParams) || [];
        proposedTotal += proposals.length;

        const accepted = [];
        const rejected = [];

        // (4) Validar cada propuesta.
        for (const p of proposals) {
          // 4a. Raycast de celdas: ¿choca con obstáculo?
          if (this.segmentHitsObstacle(p.x1, p.y1, p.x2, p.y2)) {
            rejected.push(p);
            continue;
          }
          // 4b. Consumo atómico de nutrientes en la celda destino.
          const cx = Math.floor(p.x2 / envGrid.cell);
          const cy = Math.floor(p.y2 / envGrid.cell);
          const taken = envGrid.consumeNutrients(cx, cy, p.nutrientCost || 0, plant.biomeId);
          if ((p.nutrientCost || 0) > 0 && taken <= 0) {
            rejected.push(p);
            continue;
          }
          accepted.push(p);
        }

        // (5) Confirmar en la planta + geometría + opacidad.
        plant.commitProposals({ accepted, rejected });

        if (accepted.length) {
          turtleRenderer.buildGeometry(plant, accepted);
          for (const p of accepted) {
            // Solo los brotes (no las raíces) proyectan sombra sobre la luz.
            if (!p.isRoot) {
              const opacity = 0.25 + (p.width || 2) * 0.03;
              envGrid.addOpacity(p.x1, p.y1, p.x2, p.y2, opacity);
              opacityChanged = true;
            }
          }
        }

        acceptedTotal += accepted.length;
        rejectedTotal += rejected.length;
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
        rejected: rejectedTotal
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
        this.particleSystem.emitSeedPlant(spawnX, spawnY, this._hexToRgb(preset.colorLeaf));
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

    /** Dibuja la capa de plantas (buffer cacheado). */
    draw() {
      this.turtleRenderer.drawAll();
    }

    getMetrics() {
      return { ...this.metrics };
    }

    // ------------------------------------------------------------------
    // Serialización (escena v1)
    // ------------------------------------------------------------------
    exportScene() {
      return {
        version: 1,
        biomeId: this.appState.activeBiomeId,
        environment: this.envGrid.exportOverrides(),
        seeds: this.plants.map((p) => ({
          x: p.x,
          y: p.y,
          speciesId: p.speciesId
        })),
        customSpecies: [] // reservado para Opción B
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

    _hexToRgb(hex) {
      let h = String(hex || '#6fd14a').replace('#', '');
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
  }

  global.SimulationEngine = SimulationEngine;
})(window);
