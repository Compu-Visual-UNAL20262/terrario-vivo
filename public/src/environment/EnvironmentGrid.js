// @owner Deivid
// EnvironmentGrid — física ambiental en grilla 2D (96 x 60).
// Script clásico: expone `window.EnvironmentGrid`.
//
// STUB FUNCIONAL v3.1 — ejecutable el Día 1. La lógica avanzada de difusión de
// luz/nutrientes y campos de flujo se refinará luego; aquí se entrega el
// contrato completo con comportamiento mínimo coherente.
//
// Celda: { light, nutrients, opacity, lightDirX, lightDirY,
//          flowX, flowY, isObstacle, isAnchorable, substrateType }
//
// Contrato público:
//   getCellAt(x,y) -> cell|null (coordenadas de PÍXEL; null fuera de límites)
//   createSnapshot() -> objeto de solo-lectura para las plantas
//   consumeNutrients(cx,cy,cost,biomeId) -> number (consumido, atómico)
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
      /** @type {Array<object>} grilla lineal row-major (index = y*cols + x). */
      this.cells = [];
      this._dirtyLight = false;
      this.reset(this.biomeId);
    }

    // --- Helpers de indexado ---
    _idx(cx, cy) { return cy * this.cols + cx; }
    inBounds(cx, cy) { return cx >= 0 && cx < this.cols && cy >= 0 && cy < this.rows; }

    _blankCell(substrateType) {
      return {
        light: 1.0,
        nutrients: 0.0,
        opacity: 0.0,
        lightDirX: 0.0,
        lightDirY: 1.0, // luz cae de arriba hacia abajo por defecto
        flowX: 0.0,
        flowY: 0.0,
        isObstacle: false,
        isAnchorable: false,
        substrateType: substrateType
      };
    }

    /** Reinicia la grilla para un bioma. */
    reset(biomeId) {
      this.biomeId = biomeId || this.biomeId;
      const S = CONFIG.SUBSTRATES;
      const biome = global.Ecosystems?.getBiome?.(this.biomeId);
      const bottom = (biome && S[biome.substrateBottom]) || S.SOIL;
      const top = (biome && S[biome.substrateTop]) || S.AIR;

      // Franja inferior = sustrato (últimas ~12 filas), resto = medio superior.
      const soilStartRow = this.rows - 12;
      this.cells = new Array(this.cols * this.rows);

      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const isSubstrate = y >= soilStartRow;
          const substrateType = isSubstrate ? bottom : top;
          const c = this._blankCell(substrateType);

          if (isSubstrate) {
            // El sustrato es anclable y contiene nutrientes; más profundo = más.
            c.isAnchorable = true;
            const depth = (y - soilStartRow) / (this.rows - soilStartRow);
            c.nutrients = 0.3 + 0.6 * depth;
            c.light = 0.1; // poca luz bajo tierra
          } else {
            c.nutrients = 0.0;
            c.light = 1.0;
          }

          // Flujo ambiental base en medios acuáticos (corrientes horizontales).
          if (substrateType === S.WATER) {
            c.flowX = 0.4;
            c.flowY = 0.0;
          }

          this.cells[this._idx(x, y)] = c;
        }
      }

      // Línea de anclaje: primera fila de sustrato también anclable desde arriba.
      this._dirtyLight = true;
      this.recomputeLight();
    }

    /** Convierte píxel -> celda. @returns {object|null} */
    getCellAt(px, py) {
      const cx = Math.floor(px / this.cell);
      const cy = Math.floor(py / this.cell);
      if (!this.inBounds(cx, cy)) return null;
      return this.cells[this._idx(cx, cy)];
    }

    /** Snapshot inmutable-de-intención para las plantas (no exponemos la grilla viva). */
    createSnapshot() {
      const self = this;
      return Object.freeze({
        cols: this.cols,
        rows: this.rows,
        cell: this.cell,
        biomeId: this.biomeId,
        /** Lee una celda por coord de celda; devuelve copia superficial o null. */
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
        /** Igual que readCell pero por píxel. */
        readAtPixel(px, py) {
          return this.readCell(Math.floor(px / self.cell), Math.floor(py / self.cell));
        }
      });
    }

    /**
     * Consumo atómico de nutrientes en una celda. Devuelve cuánto se consumió
     * realmente (puede ser menor que `cost` si no había suficiente).
     */
    consumeNutrients(cx, cy, cost, _biomeId) {
      if (!this.inBounds(cx, cy) || cost <= 0) return 0;
      const c = this.cells[this._idx(cx, cy)];
      const taken = Math.min(c.nutrients, cost);
      c.nutrients -= taken;
      return taken;
    }

    /** Añade nutrientes (fertilizante) con saturación [0..1]. */
    addNutrients(cx, cy, amount) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.min(1.0, c.nutrients + amount);
    }

    /** Pinta/limpia un obstáculo en una celda. */
    paintObstacle(cx, cy, value = true) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.isObstacle = Boolean(value);
      c.opacity = value ? 1.0 : 0.0;
      if (value) c.substrateType = CONFIG.SUBSTRATES.ROCK;
      this._dirtyLight = true;
    }

    /** Define el vector de flujo en una celda. */
    setFlowVector(cx, cy, fx, fy) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.flowX = fx;
      c.flowY = fy;
    }

    /** Dirección global de la luz (afecta tropismos). */
    setLightDirection(dx, dy) {
      const len = Math.hypot(dx, dy) || 1;
      const nx = dx / len;
      const ny = dy / len;
      for (const c of this.cells) {
        c.lightDirX = nx;
        c.lightDirY = ny;
      }
    }

    /**
     * Acumula opacidad a lo largo del segmento (raster de celdas). Usado por el
     * motor tras aceptar segmentos; marca la luz como "sucia" para recomputar.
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
     * Recalcula la luz por columnas: la luz entra por arriba y se atenúa según
     * la opacidad acumulada (sombra proyectada hacia abajo). Stub coherente.
     */
    recomputeLight() {
      for (let x = 0; x < this.cols; x++) {
        let transmitted = 1.0;
        for (let y = 0; y < this.rows; y++) {
          const c = this.cells[this._idx(x, y)];
          c.light = Math.max(0, transmitted);
          // Atenuación por opacidad de esta celda.
          transmitted *= 1.0 - Math.min(1.0, c.opacity);
          // El sustrato bloquea casi toda la luz restante.
          if (c.isAnchorable) transmitted *= 0.5;
        }
      }
      this._dirtyLight = false;
    }

    /** Avance temporal del ambiente (difusión mínima + regeneración lenta). */
    update(dt, appState) {
      const regen = 0.02 * dt * (appState ? appState.nutrientAvailability : 0.7);
      for (const c of this.cells) {
        if (c.isAnchorable && !c.isObstacle) {
          c.nutrients = Math.min(1.0, c.nutrients + regen);
        }
      }
    }

    // --- Rasterización de un segmento a celdas (Bresenham simplificado) ---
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

    // --- Render (escenarios CLAROS en corte transversal, estética pixel-art) ---
    drawTerrain() {
      const B = CONFIG.BIOMES;
      switch (this.biomeId) {
        case B.CORAL_REEF: this._drawReef(); break;
        case B.ARID_CAVE: this._drawArid(); break;
        case B.FOREST:
        default: this._drawForest(); break;
      }
      this._drawObstacles();
      this._drawSurfaceLine();
    }

    /** Fila (celda) donde empieza el sustrato (coherente con reset()). */
    _surfaceRow() {
      return this.rows - 12; // 48 -> y=480px
    }

    /** Dibuja la línea negra que separa superficie y sustrato. */
    _drawSurfaceLine() {
      const y = this._surfaceRow() * this.cell;
      stroke(26, 26, 26);
      strokeWeight(2);
      line(0, y, CONFIG.CANVAS_WIDTH, y);
      noStroke();
    }

    /** Obstáculos (rocas) con borde negro pixel-art. */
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

    // --- FOREST: cielo azul claro + nubes pixel + césped + tierra café ---
    _drawForest() {
      const surfaceY = this._surfaceRow() * this.cell;
      // Cielo
      noStroke();
      fill(191, 232, 255); // #bfe8ff
      rect(0, 0, CONFIG.CANVAS_WIDTH, surfaceY);
      this._drawClouds();
      // Césped (~12px) con borde negro arriba/abajo
      fill(56, 193, 114); // #38c172
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 12);
      stroke(26, 26, 26);
      strokeWeight(2);
      line(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, surfaceY + 12);
      noStroke();
      // Tierra café cálida
      fill(141, 73, 28); // #8d491c
      rect(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 12);
    }

    /** Nubes blancas pixel-art que se desplazan muy lento (decorativo). */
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

    /** Nube escalonada de bloques: base #93c5fd + cuerpo blanco. */
    _pixelCloud(x, y, s) {
      noStroke();
      // sombra/base
      fill(147, 197, 253); // #93c5fd
      rect(x, y + s * 0.6, s * 3, s * 0.8);
      // cuerpo blanco escalonado
      fill(255, 255, 255);
      rect(x, y + s * 0.4, s * 3, s * 0.8);
      rect(x + s * 0.6, y, s * 1.8, s * 0.8);
      rect(x + s * 1.4, y + s * 0.2, s * 1.2, s * 0.8);
    }

    // --- CORAL_REEF: agua turquesa en degradado + arena dorada + arrecife ---
    _drawReef() {
      const surfaceY = this._surfaceRow() * this.cell;
      noStroke();
      // Degradado vertical de agua #bae6fd -> #7dd3fc
      for (let y = 0; y < surfaceY; y++) {
        const tt = y / surfaceY;
        const r = Math.round(186 + (125 - 186) * tt);
        const g = Math.round(230 + (211 - 230) * tt);
        const b = Math.round(253 + (252 - 253) * tt);
        fill(r, g, b);
        rect(0, y, CONFIG.CANVAS_WIDTH, 1);
      }
      // Rayos de luz suaves en la parte superior
      noStroke();
      for (let i = 0; i < 6; i++) {
        const bx = 80 + i * 150;
        fill(255, 255, 255, 40);
        quad(bx, 0, bx + 24, 0, bx + 60, surfaceY * 0.6, bx + 44, surfaceY * 0.6);
      }
      // Lecho de arena dorada clara
      fill(253, 230, 138); // #fde68a
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY);
      // Formaciones de arrecife/roca delineadas
      this._reefFormations(surfaceY);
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

    // --- ARID_CAVE: cielo crema cálido + arena ocre + afloramientos ---
    _drawArid() {
      const surfaceY = this._surfaceRow() * this.cell;
      noStroke();
      // Fondo crema/sol suave
      fill(254, 249, 195); // #fef9c3
      rect(0, 0, CONFIG.CANVAS_WIDTH, surfaceY);
      // Sol tenue
      fill(250, 204, 21, 120);
      circle(820, 110, 120);
      // Sustrato arena ocre/dorada con franja superior más clara
      fill(234, 179, 8); // #eab308
      rect(0, surfaceY, CONFIG.CANVAS_WIDTH, 14);
      fill(202, 138, 4); // #ca8a04
      rect(0, surfaceY + 14, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 14);
      // Afloramientos rocosos claros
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
    }

    drawHeatmap() {
      noStroke();
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          // Tinte legible sobre fondo claro: magenta = nutrientes, cian = luz.
          // Alpha moderado para no tapar el escenario.
          if (c.nutrients > 0.02) {
            fill(190, 24, 93, Math.floor(c.nutrients * 150)); // magenta
            rect(x * this.cell, y * this.cell, this.cell, this.cell);
          }
          if (c.light < 0.85) {
            // Sombra: oscurece zonas de poca luz con un velo azul-gris.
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

    // --- Helpers de SIEMBRA (auto-snap al sustrato) ---

    /** Tipos de sustrato plantables según el bioma activo. */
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
     * Busca hacia abajo en la columna del píxel `px` la primera superficie de
     * sustrato plantable y no obstruida. Devuelve el punto de siembra en PÍXELES
     * (centro de la celda, en el borde superior del sustrato) o null si no hay.
     * @returns {{x:number, y:number, cx:number, cy:number} | null}
     */
    findPlantableSurface(px, fromPy = 0) {
      const cx = Math.floor(px / this.cell);
      if (cx < 0 || cx >= this.cols) return null;
      const plantable = this.plantableSubstrates(this.biomeId);
      const startCy = Math.max(0, Math.floor(fromPy / this.cell));
      for (let cy = startCy; cy < this.rows; cy++) {
        const c = this.cells[this._idx(cx, cy)];
        if (!c) continue;
        if (c.isObstacle) continue; // cubierto por roca: seguir bajando
        if (plantable.includes(c.substrateType)) {
          // Sembramos en el borde superior de esa celda de sustrato.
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

    /** True si el píxel cae sobre una celda plantable directamente. */
    isPlantablePixel(px, py) {
      const c = this.getCellAt(px, py);
      if (!c || c.isObstacle) return false;
      return this.plantableSubstrates(this.biomeId).includes(c.substrateType);
    }


    // --- Serialización de overrides (diferencias respecto al reset del bioma) ---
    exportOverrides() {
      const obstacles = [];
      const nutrients = [];
      const flows = [];
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (c.isObstacle) obstacles.push([x, y]);
          if (c.flowX !== 0 || c.flowY !== 0) flows.push([x, y, c.flowX, c.flowY]);
        }
      }
      return { biomeId: this.biomeId, obstacles, nutrients, flows };
    }

    importOverrides(data) {
      if (!data) return;
      if (data.biomeId && data.biomeId !== this.biomeId) this.reset(data.biomeId);
      (data.obstacles || []).forEach(([x, y]) => this.paintObstacle(x, y, true));
      (data.flows || []).forEach(([x, y, fx, fy]) => this.setFlowVector(x, y, fx, fy));
      (data.nutrients || []).forEach(([x, y, n]) => this.addNutrients(x, y, n));
      this.recomputeLight();
    }
  }

  global.EnvironmentGrid = EnvironmentGrid;
})(window);
