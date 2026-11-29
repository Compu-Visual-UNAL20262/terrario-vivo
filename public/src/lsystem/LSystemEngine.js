// @owner Nicolas
// LSystemEngine + PlantInstance — crecimiento L-System paramétrico.
// Script clásico: expone `window.LSystemEngine` y `window.PlantInstance`.
//
// STUB FUNCIONAL v3.1 — ejecutable el Día 1.
// En este stub, `PlantInstance.step()` propone 1–2 segmentos simples por tick
// (un brote hacia arriba y, si rootDepth > 0, una raíz corta hacia abajo) para
// ejercitar el flujo completo de 6 pasos del SimulationEngine desde el inicio.
// La expansión real de reglas L-System se implementará encima de este contrato.
//
// Propuesta de segmento (contrato que valida/consume el motor):
//   { x1, y1, x2, y2, width, depth, isRoot, nutrientCost, apexRef, newModules }

(function (global) {
  'use strict';

  let _plantSeq = 0;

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
      this.preset = speciesPreset;
      this.engine = engine;
      this.biomeId = speciesPreset?.biomeId || null;
      this.speciesId = speciesPreset?.id || null;

      this.age = 0;            // en ticks
      this.alive = true;       // la planta EXISTE
      this.growing = true;     // la planta aún tiene ápices que crecen
      this.moduleCount = 1;    // la semilla cuenta como 1

      // Ápices activos: puntos desde los que crece. Cada uno lleva su heading.
      // heading en radianes; -PI/2 apunta hacia arriba (y decrece hacia arriba).
      this.apices = [
        { x, y, heading: -Math.PI / 2, depth: 0, kind: 'shoot' }
      ];
      if ((speciesPreset?.rootDepth || 0) > 0) {
        this.apices.push({ x, y, heading: Math.PI / 2, depth: 0, kind: 'root' });
      }

      // Segmentos confirmados (para serialización / recuento).
      this.segments = [];
      this._lastProposals = [];
    }

    get activeApexCount() {
      return this.growing ? this.apices.length : 0;
    }

    /**
     * Propone nuevos segmentos para este tick (STUB: 1 brote + opcional raíz).
     * NO recibe la grilla viva, solo un snapshot y parámetros de la app.
     * @param {object} envSnapshot  resultado de envGrid.createSnapshot()
     * @param {object} appParams    { tropismStrength, nutrientAvailability }
     * @returns {object[]} proposals
     */
    step(envSnapshot, appParams) {
      this._lastProposals = [];
      // Sin crecimiento no se proponen segmentos, pero la planta sigue viva.
      if (!this.alive || !this.growing) return this._lastProposals;

      this.age += 1;
      // Al envejecer deja de crecer (madura), pero NO desaparece.
      if (this.age > CONFIG.MAX_PLANT_AGE) {
        this.growing = false;
        return this._lastProposals;
      }
      if (this.moduleCount >= CONFIG.MAX_MODULES_PER_PLANT) {
        this.growing = false;
        return this._lastProposals;
      }

      const seg = this.preset?.segmentLength || 8;
      const tropism = appParams?.tropismStrength ?? 0.5;

      const proposals = [];
      for (const apex of this.apices) {
        const isRoot = apex.kind === 'root';
        const maxDepth = isRoot ? (this.preset?.rootDepth || 0) : (this.preset?.branchDepth || 0);
        if (apex.depth >= maxDepth) continue;
        if (isRoot && apex.depth >= CONFIG.MAX_ROOT_DEPTH) continue;
        if (!isRoot && apex.depth >= CONFIG.MAX_BRANCH_DEPTH) continue;

        // Tropismo mínimo: el brote se endereza hacia la dirección de la luz
        // (hacia arriba); la raíz hacia abajo (gravedad). Stub determinista.
        const target = isRoot ? Math.PI / 2 : -Math.PI / 2;
        apex.heading += (target - apex.heading) * 0.3 * tropism;

        const x2 = apex.x + Math.cos(apex.heading) * seg;
        const y2 = apex.y + Math.sin(apex.heading) * seg;

        const width = Math.max(1, (isRoot ? 2.5 : 3.5) - apex.depth * 0.35);
        const cost = isRoot ? 0.04 : 0.02;

        proposals.push({
          x1: apex.x,
          y1: apex.y,
          x2,
          y2,
          width,
          depth: apex.depth,
          isRoot,
          nutrientCost: cost,
          apexRef: apex,
          newModules: 1
        });
      }

      this._lastProposals = proposals.slice(0, CONFIG.MAX_SEGMENTS_PER_TICK);
      return this._lastProposals;
    }

    /**
     * Confirma el resultado del tick. El motor pasa los segmentos aceptados y
     * rechazados. Avanzamos los ápices aceptados; desactivamos los rechazados.
     * @param {{accepted: object[], rejected: object[]}} result
     */
    commitProposals({ accepted = [], rejected = [] } = {}) {
      for (const p of accepted) {
        const apex = p.apexRef;
        if (apex) {
          apex.x = p.x2;
          apex.y = p.y2;
          apex.depth += 1;
        }
        this.segments.push({
          x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2,
          width: p.width, isRoot: p.isRoot, depth: p.depth
        });
        this.moduleCount += p.newModules || 1;
      }
      // Un rechazo detiene ese ápice (choca con obstáculo o sin nutrientes).
      for (const p of rejected) {
        const apex = p.apexRef;
        if (apex) apex.depth = Infinity; // lo saca del crecimiento
      }
      // Limpia ápices agotados.
      this.apices = this.apices.filter((a) => Number.isFinite(a.depth));
      // Sin ápices la planta deja de CRECER, pero sigue existiendo (viva).
      if (this.apices.length === 0) this.growing = false;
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
      this.version = '3.1-stub';
    }

    /** Crea una PlantInstance a partir de un preset. */
    createPlant(x, y, speciesPreset) {
      return new PlantInstance(x, y, speciesPreset, this);
    }
  }

  global.LSystemEngine = LSystemEngine;
  global.PlantInstance = PlantInstance;
})(window);
