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

  // --- Pixel-art sky bodies (forest sun / moon), precomputed once --------
  const SKY_PX = 2;                 // same virtual pixel as plants and fauna
  const SUN_R = 12;                 // disc radius in virtual pixels (48 px wide)
  // Lowest sun centre above the ground: far hills (92 px) + disc and rays (46 px).
  const SUN_LOW_ABOVE_GROUND = 150;

  function ringCells(r0, r1) {
    const out = [];
    for (let y = -r1; y <= r1; y++) {
      for (let x = -r1; x <= r1; x++) {
        const d = Math.sqrt(x * x + y * y);
        if (d > r0 && d <= r1) out.push([x, y]);
      }
    }
    return out;
  }

  /** Shaded disc split by tone: light from the top-left. */
  const SUN_DISC = (() => {
    const out = { hi: [], mid: [], shade: [], rim: [] };
    const r = SUN_R;
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        const d2 = x * x + y * y;
        if (d2 > r * r + r * 0.6) continue;
        const d = Math.sqrt(d2);
        const diag = (x + y) / (r * 1.4);
        if (d > r - 1.2) out.rim.push([x, y]);
        else if (diag < -0.45 && d < r * 0.8) out.hi.push([x, y]);
        else if (diag > 0.55) out.shade.push([x, y]);
        else out.mid.push([x, y]);
      }
    }
    return out;
  })();
  const SUN_HALO_1 = ringCells(SUN_R + 0.3, SUN_R + 1.3);
  const SUN_HALO_2 = ringCells(SUN_R + 1.3, SUN_R + 2.3);

  /** Crescent moon (r = 11) with a soft dithered glow around the lit part only. */
  const MOON = (() => {
    const r = 11;
    const lit = new Set();
    for (let y = -r; y <= r; y++) {
      for (let x = -r; x <= r; x++) {
        if (x * x + y * y > r * r + r * 0.6) continue;
        if ((x - 6) * (x - 6) + (y - 3) * (y - 3) < (r - 1) * (r - 1)) continue; // crescent cut
        lit.add(`${x},${y}`);
      }
    }
    const has = (x, y) => lit.has(`${x},${y}`);
    const out = { lit: [], edge: [], glow: [], craters: [[-6, -3], [-5, 4], [-8, 1]] };
    const glow = new Set();
    for (const key of lit) {
      const [x, y] = key.split(',').map(Number);
      const border = !has(x + 1, y) || !has(x - 1, y) || !has(x, y + 1) || !has(x, y - 1);
      (border && x > -r + 2 ? out.edge : out.lit).push([x, y]);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const gx = x + dx;
          const gy = y + dy;
          if (dx * dx + dy * dy <= 9 && !has(gx, gy) && (gx + gy) % 2 === 0) glow.add(`${gx},${gy}`);
        }
      }
    }
    out.glow = [...glow].map((k) => k.split(',').map(Number));
    return out;
  })();

  // --- Pixel-art ground (forest soil + grass, reef seabed, cave sand) -------
  // The textured ground is painted once per (biome, weather) into its own
  // canvas and blitted into the terrain cache; grass blades, flowers and
  // seagrass sway per frame on top of it.
  const GROUND_LIP_PX = 6;          // texture starts this far above the surface (grass bumps)
  const GRASS_SETS = {
    normal: { light: [110, 231, 160], mid: [52, 179, 98], dark: [26, 127, 66], outline: [20, 83, 45] },
    rain: { light: [86, 214, 140], mid: [34, 150, 80], dark: [20, 105, 55], outline: [15, 70, 38] },
    drought: { light: [222, 214, 128], mid: [184, 168, 80], dark: [138, 122, 52], outline: [96, 82, 34] }
  };
  const FOREST_SOIL = {
    normal: { soil: [[134, 72, 31], [118, 62, 27], [98, 50, 21]], speck: [168, 104, 48] },
    rain: { soil: [[112, 58, 26], [96, 49, 22], [78, 39, 17]], speck: [140, 84, 40] },
    drought: { soil: [[156, 104, 60], [138, 90, 50], [118, 76, 42]], speck: [190, 140, 86] }
  };
  const GROUND_STYLE = {
    FOREST: (weather) => {
      const w = FOREST_SOIL[weather] ? weather : 'normal';
      return {
        soil: FOREST_SOIL[w].soil, speck: FOREST_SOIL[w].speck,
        stone: [[128, 120, 112], [176, 170, 160], [84, 78, 72]], root: [72, 40, 18],
        grass: GRASS_SETS[w], flowers: w !== 'drought',
        blades: w === 'drought' ? { density: 0.45, maxH: 4 } : { density: w === 'rain' ? 0.8 : 0.7, maxH: 7 }
      };
    },
    CORAL_REEF: () => ({
      soil: [[253, 230, 138], [240, 210, 120], [222, 186, 98]], speck: [255, 251, 235],
      stone: [[148, 163, 184], [203, 213, 225], [100, 116, 139]], root: null,
      top: [255, 241, 178], ripple: true, seagrass: true
    }),
    ARID_CAVE: () => ({
      soil: [[230, 176, 38], [206, 146, 22], [174, 112, 10]], speck: [254, 240, 138],
      stone: [[156, 124, 92], [200, 170, 130], [110, 84, 60]], root: null,
      top: [244, 200, 70], strata: true
    })
  };
  const FLOWER_KINDS = [
    { petal: [250, 250, 250], center: [250, 204, 21] },   // daisy
    { petal: [196, 181, 253], center: [250, 204, 21] },   // violet
    { petal: [253, 224, 71], center: [234, 88, 12] }      // buttercup
  ];

  // --- Boulder styles (reef / cave) and cave vault size -------------------
  const REEF_BOULDER_STYLE = {
    // blue-grey basalt / warmer limestone: [highlight, light, mid, shade, deep, outline]
    tones: [
      [[186, 198, 214], [150, 166, 186], [120, 137, 160], [94, 109, 133], [72, 85, 108], [38, 46, 64]],
      [[196, 190, 178], [160, 156, 146], [128, 126, 120], [100, 98, 96], [78, 76, 78], [42, 42, 50]]
    ],
    cap: [[94, 186, 140], [56, 150, 112], [32, 112, 86]],          // algae
    life: [[244, 114, 182], [192, 132, 252], [251, 146, 60]],       // coralline / anemones
    barnacle: [226, 232, 240],
    anemones: true,
    pebbles: null
  };
  const CAVE_BOULDER_STYLE = {
    // pale limestone / warm sandstone
    tones: [
      [[238, 230, 216], [214, 204, 188], [188, 176, 158], [158, 144, 126], [126, 112, 96], [70, 58, 48]],
      [[242, 210, 166], [222, 184, 134], [196, 156, 110], [166, 126, 88], [134, 98, 66], [74, 52, 36]]
    ],
    cap: [[240, 206, 140], [224, 186, 112], [206, 162, 90]],       // wind-blown sand dust
    life: [[230, 138, 58], [158, 166, 84]],                         // orange and olive lichen
    barnacle: null,
    anemones: false,
    pebbles: [[176, 150, 120], [120, 96, 72]]
  };
  const CAVE_VAULT_H = 180;
  const CAVE_ROCK = [[150, 116, 86], [128, 98, 72], [110, 84, 62], [92, 70, 52], [74, 56, 42]];
  const CAVE_ROCK_OUTLINE = [52, 38, 28];         // ceiling shoulders (<= 96 px) + stalactites
  // Far cave scenery: hazier (lighter) than the foreground rock so it reads as depth.
  const CAVE_FAR_WALL = [[219, 177, 124], [209, 166, 115], [197, 155, 106], [185, 143, 97]];
  const CAVE_FAR_LEDGE = [231, 195, 141];
  const CAVE_COLUMN = [[198, 156, 111], [182, 141, 100], [165, 126, 90], [147, 111, 79]];
  const CAVE_MITE = [[200, 158, 110], [182, 141, 98], [162, 123, 86]];
  const CAVE_ROOT = [[96, 70, 45], [76, 55, 36], [138, 108, 74]];   // strand, knot, tip
  const CAVE_ROOT_LEAF = [[110, 152, 68], [80, 120, 52]];
  const CAVE_SAND_GRAIN = [[228, 180, 98], [198, 148, 70], [170, 124, 56]];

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
      this._terrainCtx = null;
      this._dirtyTerrain = true;
      this._terrainTick = 0;
      this._terrainHasVisibleNutrients = false;
      // Offscreen Ecological Scanner [H] cache (invalidated only when grid/options change).
      this._heatmapCache = null;
      this._heatmapCtx = null;
      this._heatmapKey = '';
      this._heatmapVersion = 0;
      // Cached mean marine current vector (O(1) lookup for streaks, BrushTool, UIManager).
      this._avgFlowX = 0;
      this._avgFlowY = 0;
      this._flowCacheDirty = true;
      // Small memoized CSS rgba string cache for direct Canvas2D paths.
      this._cssColorCache = new Map();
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
      this._flowCacheDirty = true;
      this._terrainHasVisibleNutrients = false;
      this._heatmapVersion += 1;
      this._dirtyLight = true;
      this.recomputeLight();
    }

    /** Returns the cached mean water flow vector (recomputed lazily when water cells change). */
    getAverageWaterFlow() {
      if (this._flowCacheDirty) {
        const S = CONFIG.SUBSTRATES;
        let sx = 0;
        let sy = 0;
        let n = 0;
        const cells = this.cells;
        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          if (c && !c.isObstacle && c.substrateType === S.WATER) {
            sx += c.flowX;
            sy += c.flowY;
            n++;
          }
        }
        this._avgFlowX = n ? sx / n : 0;
        this._avgFlowY = n ? sy / n : 0;
        this._flowCacheDirty = false;
      }
      return { flowX: this._avgFlowX, flowY: this._avgFlowY };
    }

    /** True once an offscreen static terrain canvas has been populated. */
    isTerrainCached() {
      return Boolean(this._terrainCache && !this._dirtyTerrain);
    }

    /**
     * Computes exact top-sky and bottom-ground CSS rgb() strings analytically
     * (replaces slow canvas `getImageData` GPU readbacks in sketch.js).
     */
    getSkyAndGroundColors() {
      const B = CONFIG.BIOMES;
      const E = this.skyExtra || 0;
      let sky;
      let ground;
      if (this.biomeId === B.CORAL_REEF) {
        sky = E > 0 ? [224, 252, 255] : [165, 243, 252];
        ground = [234, 197, 102];
      } else if (this.biomeId === B.ARID_CAVE) {
        sky = E > 0 ? [255, 251, 235] : [254, 243, 199];
        ground = [168, 108, 6];
      } else {
        sky = E > 0 ? [96, 165, 250] : [147, 213, 253];
        ground = [102, 52, 20];
      }

      const blend = (base, ovR, ovG, ovB, a255) => {
        if (a255 <= 0) return base;
        const a = a255 / 255;
        const inv = 1 - a;
        return [
          Math.round(base[0] * inv + ovR * a),
          Math.round(base[1] * inv + ovG * a),
          Math.round(base[2] * inv + ovB * a)
        ];
      };

      const dim = 1 - this.incidentLight;
      if (dim > 0.01) {
        const na = Math.min(72, Math.floor(dim * 110));
        sky = blend(sky, 30, 27, 75, na);
        ground = blend(ground, 30, 27, 75, na);
      }

      if (this.rows > 1 && this.cells.length > this.cols) {
        let lightSum = 0;
        let count = 0;
        const start = Math.floor(this.cols * 0.35);
        const end = Math.floor(this.cols * 0.65);
        for (let x = start; x < end; x++) {
          const c = this.cells[this.cols + x];
          if (c && !c.isObstacle) {
            lightSum += c.light;
            count++;
          }
        }
        if (count > 0) {
          const shade = 0.74 - lightSum / count;
          if (shade > 0.04) {
            sky = blend(sky, 15, 23, 42, Math.min(48, Math.floor(shade * 72)));
          }
        }
      }

      const weather = this.weatherProfile || 'normal';
      const isReef = this.biomeId === B.CORAL_REEF;
      if (weather === 'rain') {
        sky = blend(sky, 71, 96, 132, isReef ? 28 : 48);
      } else if (weather === 'drought') {
        sky = blend(sky, 245, 158, 11, isReef ? 18 : 30);
      } else if (weather === 'marine') {
        sky = blend(sky, 56, 189, 248, 22);
      }

      return {
        sky: `rgb(${sky[0]}, ${sky[1]}, ${sky[2]})`,
        ground: `rgb(${ground[0]}, ${ground[1]}, ${ground[2]})`
      };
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
      const next = profile === 'rain' || profile === 'drought' || profile === 'marine'
        ? profile
        : 'normal';
      if (next !== this.weatherProfile) this._dirtyTerrain = true; // grass / soil colours change
      this.weatherProfile = next;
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
      if (taken > 0) this._heatmapVersion += 1;
      return taken;
    }

    /** Adds nutrients clamped to [0..1]; mark as manually fertilized by default. */
    addNutrients(cx, cy, amount, markFertilized = true) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.min(1.0, c.nutrients + amount);
      if (amount > 0 && markFertilized) c._fertilized = true;
      if (amount > 0) {
        this._dirtyTerrain = true;
        this._heatmapVersion += 1;
      }
    }

    /** Sets absolute nutrient value in [0..1] (used by experiments/import). */
    setNutrients(cx, cy, value) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.nutrients = Math.max(0, Math.min(1.0, value));
      c._fertilized = c.nutrients >= 0.9;
      this._dirtyTerrain = true;
      this._heatmapVersion += 1;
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
        if (c.substrateType === CONFIG.SUBSTRATES.WATER) {
          this._adoptNeighborFlow(cx, cy);
          this._flowCacheDirty = true;
        }
        this._dirtyLight = true;
        this._heatmapVersion += 1;
        return true;
      }
      const wasObstacle = c.isObstacle;
      const wasWater = c.substrateType === CONFIG.SUBSTRATES.WATER;
      c.isObstacle = true;
      c.opacity = 1.0;
      c.substrateType = CONFIG.SUBSTRATES.ROCK;
      if (!wasObstacle) this._obstacleCount += 1;
      if (wasWater) this._flowCacheDirty = true;
      // In coral reefs and arid caves, rock is anchorable (corals/lichens).
      const B = CONFIG.BIOMES;
      c.isAnchorable = this.biomeId === B.CORAL_REEF || this.biomeId === B.ARID_CAVE;
      this._dirtyLight = true;
      this._heatmapVersion += 1;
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
      this._heatmapVersion += 1;
    }

    /** Sets the flow vector in a cell. */
    setFlowVector(cx, cy, fx, fy) {
      if (!this.inBounds(cx, cy)) return;
      const c = this.cells[this._idx(cx, cy)];
      c.flowX = fx;
      c.flowY = fy;
      this._flowCacheDirty = true;
      this._heatmapVersion += 1;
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
      this._dirtyTerrain = true;
      this._heatmapVersion += 1;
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
      this._avgFlowX = vx;
      this._avgFlowY = vy;
      this._flowCacheDirty = false;
      this._heatmapVersion += 1;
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
      this._heatmapVersion += 1;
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
      const nx = Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
      const ny = Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0;
      if (nx === this.windX && ny === this.windY) return;
      this.windX = nx;
      this.windY = ny;
      this._heatmapVersion += 1;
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
      this._heatmapVersion += 1;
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
      this._heatmapVersion += 1;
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
      const waterPocketThresh = Math.max(0.55, target + 0.08);
      const soilPocketThresh = target + 0.06;
      let hasVisibleNutrients = false;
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
              if (!hasVisibleNutrients && n >= 0.72 && (c._fertilized || n > soilPocketThresh)) hasVisibleNutrients = true;
            } else if (c.substrateType === SAND) {
              if (n < target) n = Math.min(target, n + regenSand);
              if (!hasVisibleNutrients && n >= 0.72 && (c._fertilized || n > soilPocketThresh)) hasVisibleNutrients = true;
            } else if (c.substrateType === WATER) {
              // Marine current renews dissolved nutrients proportionally to flow magnitude.
              const mag = hypot(c.flowX, c.flowY);
              const flowMag = mag < 1 ? mag : 1;
              if (n < target) n = Math.min(target, n + regenWater * (0.3 + 0.7 * flowMag));
              if (!hasVisibleNutrients && n >= 0.45 && (c._fertilized || n >= waterPocketThresh)) hasVisibleNutrients = true;
            }
          }
          c.nutrients = n < 0 ? 0 : (n > 1.0 ? 1.0 : n);
        }
      }
      this._heatmapVersion += 1;
      this._terrainTick = (this._terrainTick || 0) + 1;
      if (this._terrainTick % 8 === 0 && (hasVisibleNutrients || this._terrainHasVisibleNutrients)) {
        this._dirtyTerrain = true;
      }
      this._terrainHasVisibleNutrients = hasVisibleNutrients;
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

    _cssRgba(r, g, b, a) {
      if (a === undefined || a >= 255) {
        const key = (r << 16) | (g << 8) | b;
        let s = this._cssColorCache.get(key);
        if (!s) {
          s = `rgb(${r},${g},${b})`;
          this._cssColorCache.set(key, s);
        }
        return s;
      }
      const ai = a <= 0 ? 0 : (a >= 255 ? 255 : Math.round(a));
      const key = `${r},${g},${b},${ai}`;
      let s = this._cssColorCache.get(key);
      if (!s) {
        s = `rgba(${r},${g},${b},${Math.round((ai / 255) * 1000) / 1000})`;
        this._cssColorCache.set(key, s);
      }
      return s;
    }

    _makeBackend(ctx) {
      if (!ctx) return this._p5Backend();
      const self = this;
      let lastFill = null;
      let lastStroke = null;
      let lastWeight = -1;
      return {
        isCtx: true,
        save() { ctx.save(); },
        restore() { ctx.restore(); lastFill = null; lastStroke = null; lastWeight = -1; },
        noStroke() {},
        fill(r, g, b, a) {
          const col = self._cssRgba(r, g, b, a);
          if (lastFill !== col) { lastFill = col; ctx.fillStyle = col; }
        },
        fillRect(x, y, w, h) { ctx.fillRect(x, y, w, h); },
        blit(img, x, y) { ctx.drawImage(img, x, y); },
        rect(x, y, w, h, tl = 0, tr = tl, br = tl, bl = tl) {
          if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
            ctx.fillRect(x, y, w, h);
            return;
          }
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, [tl, tr, br, bl]);
          else ctx.rect(x, y, w, h);
          ctx.fill();
        },
        strokeRect(x, y, w, h, tl = 0, tr = tl, br = tl, bl = tl) {
          ctx.beginPath();
          if ((tl || tr || br || bl) && typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, w, h, [tl, tr, br, bl]);
          } else {
            ctx.rect(x, y, w, h);
          }
          ctx.fill();
          ctx.stroke();
        },
        stroke(r, g, b, a, w) {
          const col = self._cssRgba(r, g, b, a);
          if (lastStroke !== col) { lastStroke = col; ctx.strokeStyle = col; }
          if (w !== undefined && lastWeight !== w) { lastWeight = w; ctx.lineWidth = w; }
        },
        strokeWeight(w) { if (lastWeight !== w) { lastWeight = w; ctx.lineWidth = w; } },
        line(x1, y1, x2, y2) {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        },
        beginLines() { ctx.beginPath(); },
        addLine(x1, y1, x2, y2) { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); },
        strokeLines() { ctx.stroke(); },
        circle(cx, cy, d) {
          ctx.beginPath();
          ctx.arc(cx, cy, d * 0.5, 0, Math.PI * 2);
          ctx.fill();
        },
        ellipse(cx, cy, w, h) {
          ctx.beginPath();
          ctx.ellipse(cx, cy, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
        },
        quad(x1, y1, x2, y2, x3, y3, x4, y4) {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x3, y3);
          ctx.lineTo(x4, y4);
          ctx.closePath();
          ctx.fill();
        },
        triangle(x1, y1, x2, y2, x3, y3, withStroke = false) {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x3, y3);
          ctx.closePath();
          ctx.fill();
          if (withStroke) ctx.stroke();
        },
        text(str, x, y, sizePx) {
          ctx.font = `${sizePx || 11}px sans-serif`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(str, x, y);
        }
      };
    }

    _p5Backend() {
      let lastFillKey = '';
      return {
        isCtx: false,
        save() { push(); },
        restore() { pop(); lastFillKey = ''; },
        noStroke() { noStroke(); },
        fill(r, g, b, a) {
          const k = a === undefined ? `${r},${g},${b}` : `${r},${g},${b},${a}`;
          if (lastFillKey === k) return;
          lastFillKey = k;
          if (a === undefined) fill(r, g, b);
          else fill(r, g, b, a);
        },
        fillRect(x, y, w, h) { rect(x, y, w, h); },
        rect(x, y, w, h, tl, tr, br, bl) {
          if (tl === undefined) rect(x, y, w, h);
          else rect(x, y, w, h, tl, tr, br, bl);
        },
        strokeRect(x, y, w, h, tl, tr, br, bl) {
          if (tl === undefined) rect(x, y, w, h);
          else rect(x, y, w, h, tl, tr, br, bl);
        },
        stroke(r, g, b, a, w) {
          if (w !== undefined) strokeWeight(w);
          if (a === undefined) stroke(r, g, b);
          else stroke(r, g, b, a);
        },
        strokeWeight(w) { strokeWeight(w); },
        line(x1, y1, x2, y2) { line(x1, y1, x2, y2); },
        beginLines() {},
        addLine(x1, y1, x2, y2) { line(x1, y1, x2, y2); },
        strokeLines() {},
        circle(cx, cy, d) { circle(cx, cy, d); },
        ellipse(cx, cy, w, h) { ellipse(cx, cy, w, h); },
        quad(x1, y1, x2, y2, x3, y3, x4, y4) { quad(x1, y1, x2, y2, x3, y3, x4, y4); },
        triangle(x1, y1, x2, y2, x3, y3) { triangle(x1, y1, x2, y2, x3, y3); },
        text(str, x, y, sizePx) {
          textSize(sizePx || 11);
          textAlign(LEFT, CENTER);
          text(str, x, y);
        }
      };
    }

    drawTerrain() {
      const B = CONFIG.BIOMES;
      const canCache =
        typeof drawingContext !== 'undefined' &&
        drawingContext &&
        drawingContext.canvas &&
        typeof drawingContext.drawImage === 'function' &&
        typeof document !== 'undefined' &&
        typeof document.createElement === 'function';

      let directCtx = null;
      if (canCache) {
        const src = drawingContext.canvas;
        if (!this._terrainCache) {
          this._terrainCache = document.createElement('canvas');
          this._terrainCtx = this._terrainCache.getContext ? this._terrainCache.getContext('2d') : null;
        }
        const cache = this._terrainCache;
        const ctx = this._terrainCtx;
        if (ctx && typeof ctx.fillRect === 'function') {
          if (this._dirtyTerrain || cache.width !== src.width || cache.height !== src.height) {
            if (cache.width !== src.width) cache.width = src.width;
            if (cache.height !== src.height) cache.height = src.height;
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, cache.width, cache.height);
            ctx.translate(0, this.skyExtra || 0);
            this._drawTerrainStatic(this._makeBackend(ctx));
            ctx.restore();
            this._dirtyTerrain = false;
          }
          drawingContext.save();
          drawingContext.setTransform(1, 0, 0, 1, 0, 0);
          drawingContext.drawImage(cache, 0, 0);
          drawingContext.restore();
          directCtx = drawingContext;
        } else {
          this._drawTerrainStatic(this._p5Backend());
        }
      } else {
        this._drawTerrainStatic(this._p5Backend());
      }

      // Per-frame animated atmospheric overlays (never baked into static cache).
      const overlayB = (directCtx && typeof directCtx.fillRect === 'function' && typeof directCtx.beginPath === 'function')
        ? this._makeBackend(directCtx)
        : this._p5Backend();
      const surfaceY = this._surfaceRow() * this.cell;
      if (this.biomeId === B.FOREST) {
        this._drawSkyBodies(overlayB);
        this._drawClouds(overlayB);
      } else if (this.biomeId === B.CORAL_REEF) {
        this._drawCurrentStreaks(surfaceY, overlayB);
      } else if (this.biomeId === B.ARID_CAVE) {
        this._drawCaveDrips(overlayB);
        this._drawCaveLife(overlayB);
      }
      this._drawGroundFlora(overlayB);
      this._drawWeatherOverlay(surfaceY, overlayB);
    }

    /**
     * Renders deterministic (zero Math.random) per-frame visual weather cues
     * for 'rain', 'drought', and 'marine' so climate presets are immediately
     * legible across sky, horizon, and wind streaks.
     */
    _drawWeatherOverlay(surfaceY, b = this._p5Backend()) {
      const weather = this.weatherProfile || 'normal';
      if (weather === 'normal') return;
      const W = CONFIG.CANVAS_WIDTH;
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const isReef = this.biomeId === CONFIG.BIOMES.CORAL_REEF;
      const E = this.skyExtra || 0; // sky band above the world

      b.noStroke();
      if (weather === 'rain') {
        b.fill(71, 96, 132, isReef ? 28 : 48);
        b.fillRect(0, -E, W, surfaceY + E);
        if (isReef) {
          b.fill(165, 243, 252, 28);
          b.fillRect(0, 0, W, 18);
          return;
        }
        b.fill(56, 189, 248, 24);
        b.fillRect(0, surfaceY, W, 12);
        b.stroke(186, 230, 253, 125, 1.5);
        b.beginLines();
        const windDx = this.windX * 10;
        for (let i = 0; i < 42; i++) {
          const h = this._cellHash(i, 7, 13);
          const rx = (((h * W + fc * (this.windX * 3.5 + 0.5)) % W) + W) % W;
          const ry = -E + (i * 53 + fc * 7.5) % Math.max(20, surfaceY + E - 10);
          b.addLine(rx, ry, rx + windDx, Math.min(surfaceY, ry + 11));
        }
        b.strokeLines();
        b.noStroke();
      } else if (weather === 'drought') {
        b.fill(245, 158, 11, isReef ? 18 : 30);
        b.fillRect(0, -E, W, surfaceY + E);
        if (!isReef) {
          b.fill(180, 83, 9, 34);
          b.fillRect(0, surfaceY, W, 12);
          b.stroke(253, 224, 71, 80, 1.2);
          b.beginLines();
          const vx = Math.abs(this.windX) > 0.05 ? this.windX * 2.4 : -1.2;
          for (let i = 0; i < 18; i++) {
            const h = this._cellHash(i, 19, 37);
            const sx = (((h * W + fc * vx) % W) + W) % W;
            const sy = surfaceY - 12 - (i * 19) % 130;
            b.addLine(sx, sy, sx + (vx >= 0 ? 18 : -18), sy);
          }
          b.strokeLines();
          b.noStroke();
        }
      } else if (weather === 'marine') {
        b.fill(56, 189, 248, 22);
        b.fillRect(0, -E, W, surfaceY + E);
        if (isReef) {
          b.fill(165, 243, 252, 24);
          b.fillRect(0, 0, W, 22);
          return;
        }
        b.stroke(224, 247, 255, 105, 1.5);
        b.beginLines();
        const vx = Math.abs(this.windX) > 0.05 ? this.windX * 4.2 : 3.2;
        const dir = vx >= 0 ? 1 : -1;
        for (let i = 0; i < 20; i++) {
          const h = this._cellHash(i, 23, 53);
          const sx = (((h * W + fc * vx) % W) + W) % W;
          const sy = 28 + ((i * 37) % Math.max(40, surfaceY - 60));
          b.addLine(sx, sy, sx + dir * 26, sy + this.windY * 8);
        }
        b.strokeLines();
        b.noStroke();
      }
    }

    _drawTerrainStatic(b = this._p5Backend()) {
      const B = CONFIG.BIOMES;
      this._drawSkyExtension(b);
      switch (this.biomeId) {
        case B.CORAL_REEF: this._drawReef(b); break;
        case B.ARID_CAVE: this._drawArid(b); break;
        case B.FOREST:
        default: this._drawForest(b); break;
      }
      this._drawNightVeil(b);
      this._drawObstacles(b);
      // Subtle atmospheric shadow veil + organic fertilizer pockets visible even
      // without enabling the Heatmap (deterministic, flicker-free, cheap).
      this._drawAmbientShadows(b);
      this._drawFertilizerPockets(b);
      if (!this._groundBlitted) {
        // Plain fallback only: the textured ground has its own edge and swaying grass.
        this._drawSurfaceLine(b);
        if (this.biomeId === B.FOREST) this._drawGrassTufts(this._surfaceRow() * this.cell, b);
      }
    }

    /**
     * Visual sky band above the world (y in [-skyExtra, 0)), continuing each
     * biome's backdrop upward: deeper blue sky (forest), brighter water near
     * the surface (reef), open amber skylight framed by rock walls (cave).
     */
    _drawSkyExtension(b = this._p5Backend()) {
      const E = this.skyExtra || 0;
      if (E <= 0) return;
      const W = CONFIG.CANVAS_WIDTH;
      const B = CONFIG.BIOMES;
      const stepped = (zenith, top) => {
        const bands = Math.max(6, Math.ceil(E / 26));
        const stepH = Math.ceil(E / bands);
        b.noStroke();
        for (let i = 0; i < bands; i++) {
          const u = bands > 1 ? i / (bands - 1) : 1;
          b.fill(
            Math.round(zenith[0] + (top[0] - zenith[0]) * u),
            Math.round(zenith[1] + (top[1] - zenith[1]) * u),
            Math.round(zenith[2] + (top[2] - zenith[2]) * u)
          );
          const yy = -E + i * stepH;
          b.fillRect(0, yy, W, Math.min(stepH + 1, -yy));
        }
      };
      if (this.biomeId === B.CORAL_REEF) {
        stepped([224, 252, 255], [165, 243, 252]);
        return;
      }
      if (this.biomeId === B.ARID_CAVE) {
        stepped([255, 251, 235], [254, 243, 199]);
        // Pixel-art rock walls matching the ceiling texture (flat quads as fallback).
        const walls = b && typeof b.blit === 'function' ? this._caveWallTexture(E) : null;
        if (walls) {
          b.blit(walls, 0, -walls.height);
          return;
        }
        // Rock walls rising from the vault shoulders, funnelling the skylight.
        const spread = E * 0.35;
        b.noStroke();
        b.fill(120, 92, 68);
        b.quad(0, -E, 290 + spread, -E, 290, 0, 0, 0);
        b.quad(W - 290 - spread, -E, W, -E, W, 0, W - 290, 0);
        b.fill(87, 65, 47);
        b.quad(0, -E, 220 + spread * 0.8, -E, 220, 0, 0, 0);
        b.quad(W - 220 - spread * 0.8, -E, W, -E, W, 0, W - 220, 0);
        return;
      }
      stepped([96, 165, 250], [147, 213, 253]);
    }

    /**
     * Twilight/night tint over the backdrop, proportional to `1 - incidentLight`
     * and capped at alpha 72 so terrain stays readable. No-op at full daylight.
     */
    _drawNightVeil(b = this._p5Backend()) {
      const dim = 1 - this.incidentLight;
      if (dim <= 0.01) return;
      b.noStroke();
      b.fill(30, 27, 75, Math.min(72, Math.floor(dim * 110)));
      const E = this.skyExtra || 0;
      b.fillRect(0, -E, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT + E);
    }

    /**
     * Renders a subtle cool shadow veil over AIR/WATER and topsoil cells where
     * trees or rocks attenuate incident light (`light < 0.72`), making canopy
     * shade competition and sun rotation immediately legible without Heatmap.
     * Merges horizontal contiguous runs with the same alpha to minimize draw calls.
     */
    _drawAmbientShadows(b = this._p5Backend()) {
      const cell = this.cell;
      const surfRow = this._surfaceRow();
      const maxRow = Math.min(this.rows, surfRow + 2);
      const cols = this.cols;
      const cells = this.cells;
      b.noStroke();

      const shadeAlphaAt = (x, y, thresh) => {
        const c = cells[y * cols + x];
        if (!c || c.isObstacle) return 0;
        const shade = thresh - c.light;
        return shade > 0.04 ? Math.min(48, Math.floor(shade * 72)) : 0;
      };

      // Continue the open-sky shading (e.g. at night) up through row 0 and the
      // visual sky band, using each column's top air cell, so no seam appears.
      const E = this.skyExtra || 0;
      if (E > 0 && this.rows > 1) {
        let x = 0;
        while (x < cols) {
          const a = shadeAlphaAt(x, 1, 0.74);
          if (!a) { x++; continue; }
          const x0 = x;
          while (x + 1 < cols && shadeAlphaAt(x + 1, 1, 0.74) === a) x++;
          b.fill(15, 23, 42, a);
          b.fillRect(x0 * cell, -E, (x - x0 + 1) * cell, E + cell);
          x++;
        }
      }
      for (let y = 1; y < maxRow; y++) {
        const thresh = y >= surfRow ? 0.58 : 0.74;
        let x = 0;
        while (x < cols) {
          const a = shadeAlphaAt(x, y, thresh);
          if (!a) { x++; continue; }
          const x0 = x;
          while (x + 1 < cols && shadeAlphaAt(x + 1, y, thresh) === a) x++;
          b.fill(15, 23, 42, a);
          b.fillRect(x0 * cell, y * cell, (x - x0 + 1) * cell, cell);
          x++;
        }
      }
    }

    /**
     * Highlights nutrient-enriched pockets (`>= 0.72`) with soft organic patches
     * and deterministic mineral/humus granules in SOIL/SAND (or cyan plankton
     * shimmer in WATER) so fertilization is clearly visible without Heatmap.
     */
    _drawFertilizerPockets(b = this._p5Backend()) {
      const S = CONFIG.SUBSTRATES;
      const WATER = S.WATER;
      const SOIL = S.SOIL;
      const SAND = S.SAND;
      const cell = this.cell;
      const cols = this.cols;
      const cells = this.cells;
      const target = this._lastNutrientTarget ?? 0.7;
      const waterThresh = Math.max(0.55, target + 0.08);
      b.noStroke();

      const waterAlpha = (c) => {
        if (!c || c.isObstacle || c.substrateType !== WATER) return 0;
        if (!c._fertilized && c.nutrients < waterThresh) return 0;
        if (c.nutrients < 0.45) return 0;
        return Math.min(70, Math.floor((c.nutrients - 0.45) * 130));
      };

      for (let y = 0; y < this.rows; y++) {
        const rowBase = y * cols;
        let x = 0;
        while (x < cols) {
          const c = cells[rowBase + x];
          if (!c || c.isObstacle) { x++; continue; }
          if (c.substrateType === WATER) {
            const a = waterAlpha(c);
            if (!a) { x++; continue; }
            const x0 = x;
            while (x + 1 < cols && waterAlpha(cells[rowBase + x + 1]) === a) x++;
            b.fill(165, 243, 252, a);
            b.fillRect(x0 * cell, y * cell, (x - x0 + 1) * cell, cell);
            x++;
            continue;
          }
          if ((c.substrateType === SOIL || c.substrateType === SAND) &&
              c.nutrients >= 0.72 && (c._fertilized || c.nutrients > target + 0.06)) {
            const strength = Math.min(1, (c.nutrients - 0.72) / 0.28);
            b.fill(187, 247, 208, Math.floor(32 + strength * 68));
            b.rect(x * cell + 1, y * cell + 1, cell - 2, cell - 2, 2);
            const h = this._cellHash(x, y, 79);
            if (h > 0.45) {
              b.fill(74, 222, 128, Math.floor(90 + strength * 110));
              b.fillRect(x * cell + ((h * 29) % 6) + 2, y * cell + ((h * 53) % 6) + 2, 2, 2);
            }
          }
          x++;
        }
      }
    }

    /** Helper: stepped horizontal gradient bands (fast pixel-art sky/water). */
    _drawGradientBands(y0, y1, rgbTop, rgbMid, rgbBot, bands = 20, b = this._p5Backend()) {
      const totalH = y1 - y0;
      const stepH = Math.ceil(totalH / bands);
      b.noStroke();
      for (let i = 0; i < bands; i++) {
        const t = i / Math.max(1, bands - 1);
        const a = t < 0.5 ? rgbTop : rgbMid;
        const c = t < 0.5 ? rgbMid : rgbBot;
        const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
        const r = Math.round(a[0] + (c[0] - a[0]) * u);
        const g = Math.round(a[1] + (c[1] - a[1]) * u);
        const bl = Math.round(a[2] + (c[2] - a[2]) * u);
        const yy = y0 + i * stepH;
        const hh = Math.min(stepH + 1, y1 - yy);
        if (hh <= 0) break;
        b.fill(r, g, bl);
        b.fillRect(0, yy, CONFIG.CANVAS_WIDTH, hh);
      }
    }

    /**
     * Draws soft diagonal sunbeams in the sky aligned with `(lightDirX, lightDirY)`.
     * Dragging the VECTOR brush rotates the sun and beams follow immediately.
     */
    _drawSunBeams(surfaceY, alpha = 30, b = this._p5Backend()) {
      const W = CONFIG.CANVAS_WIDTH;
      const E = this.skyExtra || 0;
      const slope = this.lightDirX / (this.lightDirY || 1);
      const beamW = 52;
      const gap = W / 4;
      b.noStroke();
      b.fill(255, 248, 198, alpha);
      for (let i = 0; i < 4; i++) {
        const topX = gap * i + gap * 0.42 - slope * 90;
        const dxBottom = slope * surfaceY;
        const bx = topX - slope * E; // same line, extended up into the sky band
        const bxB = topX + dxBottom;
        b.quad(bx, -E, bx + beamW, -E, bxB + beamW * 1.25, surfaceY, bxB, surfaceY);
      }
    }

    /**
     * Draws smoothly drifting marine current streaks across the water column
     * oriented with `(flowX, flowY)`. Deterministic phase (zero Math.random()).
     */
    _drawCurrentStreaks(surfaceY, b = this._p5Backend()) {
      const avg = this.getAverageWaterFlow();
      const fx = avg.flowX;
      const fy = avg.flowY;
      const mag = Math.hypot(fx, fy);
      if (mag < 0.01) return;
      const ux = fx / mag;
      const uy = fy / mag;
      const len = 34 + Math.min(26, mag * 28);
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const phase = (fc * (0.4 + mag * 1.1)) % 140;

      // Batch tail pass and highlight pass so browser Canvas2D executes 2 strokes total.
      b.stroke(224, 247, 255, 68, 2);
      b.beginLines();
      for (let row = 0, gy = 48; gy < surfaceY - 28; gy += 62, row++) {
        const ox = ((row * 47) % 70);
        for (let gx = -80; gx < CONFIG.CANVAS_WIDTH + 80; gx += 140) {
          const sx = gx + ox + ux * phase;
          const sy = gy + ((gx * 13) % 19) + uy * phase * 0.35;
          if (sy < 12 || sy > surfaceY - 14) continue;
          b.addLine(sx, sy, sx + ux * len, sy + uy * len);
        }
      }
      b.strokeLines();

      b.stroke(255, 255, 255, 110, 2);
      b.beginLines();
      const headStart = len * 0.55;
      for (let row = 0, gy = 48; gy < surfaceY - 28; gy += 62, row++) {
        const ox = ((row * 47) % 70);
        for (let gx = -80; gx < CONFIG.CANVAS_WIDTH + 80; gx += 140) {
          const sx = gx + ox + ux * phase;
          const sy = gy + ((gx * 13) % 19) + uy * phase * 0.35;
          if (sy < 12 || sy > surfaceY - 14) continue;
          b.addLine(sx + ux * headStart, sy + uy * headStart, sx + ux * len, sy + uy * len);
        }
      }
      b.strokeLines();
      b.noStroke();
    }

    /** Grid row where the substrate starts (consistent with reset()). */
    _surfaceRow() {
      return this.rows - 12; // row 48 -> y = 480px
    }

    /** Draws the crisp black line separating surface from substrate. */
    _drawSurfaceLine(b = this._p5Backend()) {
      const y = this._surfaceRow() * this.cell;
      b.stroke(26, 26, 26, 255, 2);
      b.line(0, y, CONFIG.CANVAS_WIDTH, y);
      b.noStroke();
    }

    /** Draws obstacle cells (rocks) with layered pixel-art facets and outlines. */
    _drawObstacles(b = this._p5Backend()) {
      if (this._obstacleCount === 0) return;
      const cell = this.cell;
      b.stroke(26, 26, 26, 255, 1);
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c.isObstacle) continue;
          const h = this._cellHash(x, y, 31);
          const shade = h > 0.66 ? 138 : (h < 0.33 ? 104 : 120);
          b.fill(shade, shade - 4, shade - 10);
          b.strokeRect(x * cell, y * cell, cell, cell);
        }
      }
      b.noStroke();
      b.fill(214, 211, 209, 170);
      for (let y = 0; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c.isObstacle) continue;
          const above = y > 0 ? this.cells[this._idx(x, y - 1)] : null;
          if (!above || !above.isObstacle) {
            b.fillRect(x * cell + 1, y * cell + 1, cell - 2, 2);
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // FOREST: stepped sky gradient + distant hills/treeline + sunbeams + grass tufts
    // ------------------------------------------------------------------
    _drawForest(b = this._p5Backend()) {
      const surfaceY = this._surfaceRow() * this.cell;
      // Soft atmospheric sky gradient: sky blue -> pale cyan -> warm mist horizon.
      this._drawGradientBands(0, surfaceY, [147, 213, 253], [198, 236, 255], [222, 247, 232], 18, b);

      // The sun, moon and stars are drawn per frame (_drawSkyBodies) so the
      // rays can turn and the stars twinkle.

      this._drawForestHorizon(surfaceY, b);
      this._drawSunBeams(surfaceY, 28, b);

      // Pixel-art grass cap + textured loam (cached texture); plain bands headless.
      if (!this._blitGround(surfaceY, b)) {
        // Rich turf band + layered forest loam below y = 480.
        b.noStroke();
        b.fill(34, 166, 92);
        b.fillRect(0, surfaceY, CONFIG.CANVAS_WIDTH, 12);
        b.stroke(26, 26, 26, 255, 2);
        b.line(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, surfaceY + 12);
        b.noStroke();
        b.fill(124, 65, 26);
        b.fillRect(0, surfaceY + 12, CONFIG.CANVAS_WIDTH, 34);
        b.fill(102, 52, 20);
        b.fillRect(0, surfaceY + 46, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 46);
        this._drawSoilDetail(b);
      }
    }

    /**
     * Horizontal scale for decorative backdrop layouts authored on the original
     * 960 px-wide world, so hills/reefs/dunes span any CONFIG.CANVAS_WIDTH.
     * Purely visual: physics obstacles are never derived from these shapes.
     */
    _decorScaleX() {
      return CONFIG.CANVAS_WIDTH / 960;
    }

    _drawForestHorizon(surfaceY, b = this._p5Backend()) {
      const W = CONFIG.CANVAS_WIDTH;
      const k = this._decorScaleX();
      b.noStroke();
      // Far misty ridge (#b5dfd6).
      b.fill(176, 221, 212);
      const farHills = [
        [0, 74, 240], [180, 92, 280], [410, 68, 250], [610, 88, 260], [810, 72, 220]
      ];
      for (const [hx, hh, hw] of farHills) {
        b.ellipse((hx + hw * 0.5) * k, surfaceY, hw * 1.25 * k, hh * 2);
      }

      // Closer blue-green forested ridge (#8cc9b5) + pixel conifer silhouettes.
      b.fill(140, 201, 181);
      const nearHills = [
        [-30, 48, 230], [160, 56, 240], [360, 42, 220], [540, 58, 250], [750, 46, 250]
      ];
      for (const [hx, hh, hw] of nearHills) {
        b.ellipse((hx + hw * 0.5) * k, surfaceY, hw * 1.2 * k, hh * 1.9);
      }

      // Stepped distant treeline silhouettes along horizon.
      b.fill(112, 179, 156);
      for (let x = 12; x < W; x += 28) {
        const h = this._cellHash(x, 3, 61);
        if (h < 0.25) continue;
        const th = 16 + Math.floor(h * 24);
        b.triangle(x, surfaceY, x + 14, surfaceY, x + 7, surfaceY - th);
        b.triangle(x + 2, surfaceY - th * 0.45, x + 12, surfaceY - th * 0.45, x + 7, surfaceY - th - 7);
      }
    }

    /** Deterministic pixel-art grass blades rising above the surface line (`y = 480`). */
    _drawGrassTufts(surfaceY, b = this._p5Backend()) {
      b.noStroke();
      for (let cx = 0; cx < this.cols; cx++) {
        const cAbove = this.cells[this._idx(cx, this._surfaceRow() - 1)];
        const cSoil = this.cells[this._idx(cx, this._surfaceRow())];
        if ((cAbove && cAbove.isObstacle) || (cSoil && cSoil.isObstacle)) continue;
        const h = this._cellHash(cx, 0, 91);
        if (h < 0.32) continue;
        const bx = cx * this.cell + 2;
        const bh = 4 + Math.floor(h * 5);
        b.fill(22, 101, 52);
        b.fillRect(bx, surfaceY - bh, 2, bh);
        b.fill(74, 222, 128);
        b.fillRect(bx + 3, surfaceY - bh + 1, 2, Math.max(2, bh - 1));
        if (h > 0.72) {
          b.fill(34, 197, 94);
          b.fillRect(bx + 6, surfaceY - bh + 2, 2, Math.max(2, bh - 2));
        }
      }
    }

    /** Deterministic pebbles and organic specks in forest soil (below grass strip). */
    _drawSoilDetail(b = this._p5Backend()) {
      const cell = this.cell;
      const startRow = this._surfaceRow() + 2;
      b.noStroke();
      for (let y = startRow; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 11);
          if (h < 0.14) {
            b.fill(82, 43, 14);
            const px = x * cell + ((h * 10) % (cell - 4));
            const py = y * cell + ((h * 37) % (cell - 4));
            b.fillRect(px, py, 4, 3);
          } else if (h > 0.90) {
            b.fill(161, 98, 7);
            const px = x * cell + ((h * 53) % (cell - 2));
            const py = y * cell + ((h * 19) % (cell - 2));
            b.fillRect(px, py, 2, 2);
          }
        }
      }
    }

    /** Decorative slow-drifting pixel-art clouds modulated by wind & weather. */
    // ------------------------------------------------------------------
    // Sky bodies (forest): pixel-art sun with rotating rays, moon and stars.
    // Drawn per frame (rays turn, stars twinkle), behind clouds and plants.
    // Deterministic: positions come from the sun angle, time from frameCount.
    // ------------------------------------------------------------------

    /**
     * Pure state of the sun / moon / stars for the current light angle and
     * incident light: the sun follows an arc (low and warm near sunrise and
     * sunset, high and yellow at noon); at night it fades out and a crescent
     * moon (mirrored path) and stars fade in.
     */
    _skyBodies() {
      const W = CONFIG.CANVAS_WIDTH;
      const surfaceY = this._surfaceRow() * this.cell;
      const theta = (this.getLightAngleDeg() * Math.PI) / 180; // 0 = East (right)
      const top = 70 - (this.skyExtra || 0) * 0.55;            // zenith height
      const low = surfaceY - SUN_LOW_ABOVE_GROUND;             // stays above the hills
      const lift = Math.sin(theta);
      const x = W * 0.5 + Math.cos(theta) * W * 0.42;
      const y = low - lift * (low - top);

      const floor = CONFIG.DIURNAL?.NIGHT_LIGHT_FLOOR ?? 0.35;
      const night = Math.max(0, Math.min(1, (1 - this.incidentLight) / Math.max(0.01, 1 - floor)));
      const rainy = (this.weatherProfile || 'normal') === 'rain';
      const warm = Math.max(Math.pow(1 - lift, 1.6), night * 0.8);
      // Solid and orange through most of the twilight, fading only at the end.
      const sunAlpha = Math.max(0, Math.min(1, 1 - (night - 0.5) / 0.5)) * (rainy ? 0.45 : 1);
      const nightAlpha = Math.max(0, Math.min(1, (night - 0.35) / 0.65));
      return {
        sun: { x, y, alpha: sunAlpha, warm },
        moon: { x: W - x, y, alpha: nightAlpha * (rainy ? 0.5 : 1) },
        stars: { alpha: nightAlpha * (rainy ? 0.25 : 1), bottom: surfaceY - 130 }
      };
    }

    _drawSkyBodies(b = this._p5Backend()) {
      const s = this._skyBodies();
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const t = fc / 60;
      if (s.stars.alpha > 0.02) {
        this._drawNightSky(s.stars.alpha, b);
        this._drawStars(s.stars, t, b);
      }
      if (s.moon.alpha > 0.02) this._drawPixelMoon(s.moon, b);
      if (s.sun.alpha > 0.02) this._drawPixelSun(s.sun, t, b);
    }

    _drawPixelSun(sun, t, b = this._p5Backend()) {
      const P = SKY_PX;
      const k = sun.warm;
      const lerp = (a, c) => [0, 1, 2].map((i) => Math.round(a[i] + (c[i] - a[i]) * k));
      const pal = {
        hi: lerp([255, 251, 230], [255, 241, 201]),
        mid: lerp([253, 224, 71], [253, 186, 116]),
        shade: lerp([249, 191, 59], [244, 136, 70]),
        rim: lerp([245, 158, 11], [234, 88, 12]),
        ray: lerp([254, 240, 138], [254, 215, 170]),
        halo: lerp([254, 249, 195], [254, 215, 170])
      };
      const a = Math.round(255 * sun.alpha);
      const gx = Math.round(sun.x / P);
      const gy = Math.round(sun.y / P);
      const dot = (x, y) => b.fillRect((gx + x) * P, (gy + y) * P, P, P);
      b.noStroke();

      // 12 rays alternating long / short, turning slowly, long ones breathing.
      const rot = t * 0.12;
      const breathe = Math.round(Math.sin(t * 1.6));
      b.fill(pal.ray[0], pal.ray[1], pal.ray[2], a);
      for (let i = 0; i < 12; i++) {
        const ang = rot + (i * Math.PI * 2) / 12;
        const len = i % 2 === 0 ? 9 + breathe : 5;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (let step = 0; step < len; step++) {
          const rr = SUN_R + 2 + step;
          // 2-pixel-wide ray (perpendicular offset -0.6 / 0 / +0.6 rounds to 2 cells)
          for (const w of [-0.6, 0, 0.6]) {
            dot(Math.round(ca * rr - sa * w), Math.round(sa * rr + ca * w));
          }
        }
      }
      // Soft halo rings hugging the disc.
      b.fill(pal.halo[0], pal.halo[1], pal.halo[2], Math.round(a * 0.6));
      for (const [x, y] of SUN_HALO_1) dot(x, y);
      b.fill(pal.halo[0], pal.halo[1], pal.halo[2], Math.round(a * 0.35));
      for (const [x, y] of SUN_HALO_2) dot(x, y);
      // Shaded disc: highlight top-left, shade bottom-right, darker rim.
      for (const key of ['mid', 'shade', 'hi', 'rim']) {
        const c = pal[key];
        b.fill(c[0], c[1], c[2], a);
        for (const [x, y] of SUN_DISC[key]) dot(x, y);
      }
    }

    _drawPixelMoon(moon, b = this._p5Backend()) {
      const P = SKY_PX;
      const a = Math.round(255 * moon.alpha);
      const gx = Math.round(moon.x / P);
      const gy = Math.round(moon.y / P);
      const dot = (x, y) => b.fillRect((gx + x) * P, (gy + y) * P, P, P);
      b.noStroke();
      b.fill(203, 213, 225, Math.round(a * 0.12));
      for (const [x, y] of MOON.glow) dot(x, y);
      b.fill(248, 250, 252, a);
      for (const [x, y] of MOON.lit) dot(x, y);
      b.fill(203, 213, 225, a);
      for (const [x, y] of MOON.edge) dot(x, y);
      for (const [x, y] of MOON.craters) dot(x, y);
    }

    /**
     * Darkens the sky at night (strong at the top, light at the horizon) so the
     * moon and stars read clearly; the static night veil alone keeps it pale.
     */
    _drawNightSky(alpha, b = this._p5Backend()) {
      const top = -(this.skyExtra || 0);
      const bottom = this._surfaceRow() * this.cell;
      const bands = 12;
      const h = (bottom - top) / bands;
      b.noStroke();
      for (let i = 0; i < bands; i++) {
        const u = i / (bands - 1);
        // Integer, non-overlapping band edges: overlaps would show as dark seams.
        const y0 = Math.round(top + i * h);
        const y1 = Math.round(top + (i + 1) * h);
        b.fill(12, 18, 48, Math.round(alpha * (150 - 115 * u)));
        b.fillRect(0, y0, CONFIG.CANVAS_WIDTH, y1 - y0);
      }
    }

    /** Deterministic star field over the sky (incl. the sky band), twinkling. */
    _drawStars(stars, t, b = this._p5Backend()) {
      const P = SKY_PX;
      const W = CONFIG.CANVAS_WIDTH;
      const top = -(this.skyExtra || 0);
      const span = Math.max(40, stars.bottom - top);
      const count = Math.round(70 * Math.max(1, span / 380));
      b.noStroke();
      for (let i = 0; i < count; i++) {
        const hx = this._cellHash(i, 91, 7);
        const hy = this._cellHash(i, 92, 11);
        const hp = this._cellHash(i, 93, 13);
        const x = Math.floor((hx * W) / P) * P;
        const y = Math.floor((top + hy * span) / P) * P;
        const tw = 0.55 + 0.45 * Math.sin(t * (1.2 + hp * 2.2) + hp * 6.28);
        const base = i % 9 === 0 ? 1 : (0.35 + hp * 0.5);
        const al = Math.round(255 * stars.alpha * base * tw);
        if (al < 6) continue;
        b.fill(255, 250, 230, al);
        b.fillRect(x, y, P, P);
        if (i % 9 === 0) {          // a few bright 'plus' stars
          b.fill(255, 250, 230, Math.round(al * 0.5));
          b.fillRect(x - P, y, P, P);
          b.fillRect(x + P, y, P, P);
          b.fillRect(x, y - P, P, P);
          b.fillRect(x, y + P, P, P);
        }
      }
    }

    // ------------------------------------------------------------------
    // Pixel-art ground: textured soil / seabed / cave sand (static, cached
    // per biome + weather) and swaying grass, flowers and seagrass (per frame).
    // ------------------------------------------------------------------

    _groundStyleKey() {
      const B = CONFIG.BIOMES;
      if (this.biomeId === B.CORAL_REEF) return 'CORAL_REEF';
      if (this.biomeId === B.ARID_CAVE) return 'ARID_CAVE';
      return 'FOREST';
    }

    _groundStyle() {
      return GROUND_STYLE[this._groundStyleKey()](this.weatherProfile || 'normal');
    }

    /**
     * Offscreen canvas with the ground texture for the current biome and
     * weather, rebuilt only when those change. Null when no DOM canvas exists
     * (headless), so callers fall back to plain bands.
     */
    _groundTexture() {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      const surfaceY = this._surfaceRow() * this.cell;
      const weather = this.weatherProfile || 'normal';
      const key = `${this._groundStyleKey()}|${weather}|${CONFIG.CANVAS_WIDTH}|${surfaceY}`;
      if (this._groundTex && this._groundTexKey === key) return this._groundTex;
      const canvas = document.createElement('canvas');
      const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx || typeof ctx.fillRect !== 'function') return null;
      canvas.width = CONFIG.CANVAS_WIDTH;
      canvas.height = CONFIG.CANVAS_HEIGHT - surfaceY + GROUND_LIP_PX;
      this._paintGround(ctx, this._groundStyle(), canvas.width, canvas.height);
      this._groundTex = canvas;
      this._groundTexKey = key;
      return canvas;
    }

    /**
     * Paints the ground on the PX = 2 grid into `ctx` (texture coordinates:
     * the surface is at y = GROUND_LIP_PX). Horizontal runs of one colour are
     * merged into a single fillRect.
     */
    _paintGround(ctx, st, widthPx, heightPx) {
      const P = SKY_PX;
      const GW = Math.floor(widthPx / P);
      const GH = Math.floor(heightPx / P);
      const gs = GROUND_LIP_PX / P;                 // surface row in grid units
      const soilTop = st.grass ? gs + 4 : gs;
      const deepRow = soilTop + 14;
      const hash = (x, y, s) => this._cellHash(x, y, s);
      const mixc = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
      const grid = new Array(GW * GH).fill(null);
      const set = (gx, gy, c) => { if (gx >= 0 && gx < GW && gy >= 0 && gy < GH) grid[gy * GW + gx] = c; };
      const [cTop, cMid, cDeep] = st.soil;

      // Soil / sand body: dithered transition between two layers, clustered specks.
      for (let gy = soilTop; gy < GH; gy++) {
        for (let gx = 0; gx < GW; gx++) {
          let c;
          if (gy < deepRow - 3) c = cTop;
          else if (gy < deepRow) c = (gx + gy) % 2 === 0 ? cMid : cTop;
          else c = gy > deepRow + 2 || (gx + gy) % 2 ? cDeep : cMid;
          if (st.top && gy === soilTop) c = st.top;                              // sunlit sand crest
          if (st.ripple && (gy - soilTop) % 5 === 2 && (gx + gy * 3) % 7 < 3) c = mixc(c, cDeep, 0.6);
          if (st.strata && (gy - soilTop) % 6 === 4 && hash(gx >> 2, gy, 5) > 0.3) c = mixc(c, [120, 70, 10], 0.35);
          if (!st.ripple && !st.strata && gy === deepRow + 9 && hash(gx, 3, 5) > 0.35) c = mixc(cDeep, [0, 0, 0], 0.18);
          const cl = hash(gx / 3 | 0, gy >> 1, 7);
          if (cl > 0.86 && hash(gx, gy, 9) > 0.4) c = mixc(c, st.speck, 0.55);
          else if (cl < 0.05) c = mixc(c, [0, 0, 0], 0.15);
          set(gx, gy, c);
        }
      }
      // Stones (or shells / pebbles) with a lit top-left and shaded bottom-right.
      const stones = Math.round(GW / 20);
      for (let i = 0; i < stones; i++) {
        const sx = 2 + Math.floor(hash(i, 1, 21) * (GW - 6));
        const sy = soilTop + 3 + Math.floor(hash(i, 2, 21) * Math.max(1, GH - soilTop - 6));
        const w = 2 + Math.floor(hash(i, 3, 21) * 2);
        for (let yy = 0; yy < 2; yy++) {
          for (let xx = 0; xx < w; xx++) {
            set(sx + xx, sy + yy, xx === 0 && yy === 0 ? st.stone[1] : (yy === 1 && xx === w - 1 ? st.stone[2] : st.stone[0]));
          }
        }
      }
      // Fine roots hanging from the grass into the topsoil.
      if (st.root) {
        const roots = Math.round(GW / 30);
        for (let i = 0; i < roots; i++) {
          let rx = Math.floor(hash(i, 4, 33) * GW);
          const len = 3 + Math.floor(hash(i, 5, 33) * 4);
          for (let k = 0; k < len; k++) {
            set(rx, soilTop + 1 + k, st.root);
            if (k % 2) rx += hash(i, k, 34) > 0.5 ? 1 : -1;
          }
        }
      }
      // Grass cap: irregular top, 3 tones, a dark lip outline and drips into the soil.
      if (st.grass) {
        const g = st.grass;
        for (let gx = 0; gx < GW; gx++) {
          const bump = (hash(gx >> 1, 0, 41) > 0.55 ? 1 : 0) + (hash(gx, 0, 42) > 0.85 ? 1 : 0);
          const top = gs - bump;
          const drip = hash(gx / 3 | 0, 2, 44) > 0.6 ? 1 + Math.floor(hash(gx >> 1, 1, 43) * 2) : 0;
          const bottom = soilTop + drip;
          for (let gy = top - 1; gy < bottom; gy++) {
            let c;
            if (gy === top - 1) c = g.outline;
            else if (gy === top) c = g.light;
            else if (gy < soilTop - 1) c = (gx + gy) % 3 === 0 && gy === top + 1 ? g.light : g.mid;
            else c = g.dark;
            set(gx, gy, c);
          }
        }
      }
      // Emit merged horizontal runs.
      for (let gy = 0; gy < GH; gy++) {
        let gx = 0;
        while (gx < GW) {
          const c = grid[gy * GW + gx];
          if (!c) { gx++; continue; }
          let run = 1;
          while (gx + run < GW) {
            const n = grid[gy * GW + gx + run];
            if (!n || n[0] !== c[0] || n[1] !== c[1] || n[2] !== c[2]) break;
            run++;
          }
          ctx.fillStyle = `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
          ctx.fillRect(gx * P, gy * P, run * P, P);
          gx += run;
        }
      }
    }

    /**
     * Blits the cached ground texture (static pass). Returns false when it is
     * unavailable (headless / p5 backend) so the caller draws plain bands.
     */
    _blitGround(surfaceY, b) {
      const tex = b && typeof b.blit === 'function' ? this._groundTexture() : null;
      this._groundBlitted = Boolean(tex);
      if (tex) b.blit(tex, 0, surfaceY - GROUND_LIP_PX);
      return this._groundBlitted;
    }

    /** Deterministic layout of grass blades, flowers and seagrass for the biome + weather. */
    _floraLayout() {
      const key = `${this._groundStyleKey()}|${this.weatherProfile || 'normal'}|${CONFIG.CANVAS_WIDTH}`;
      if (this._flora && this._floraKey === key) return this._flora;
      const st = this._groundStyle();
      const GW = Math.floor(CONFIG.CANVAS_WIDTH / SKY_PX);
      const hash = (x, y, s) => this._cellHash(x, y, s);
      const items = [];
      if (st.blades) {
        for (let gx = 0; gx < GW; gx++) {
          if (hash(gx, 7, 51) >= st.blades.density) continue;
          items.push({ kind: 'blade', gx, h: 2 + Math.floor(hash(gx, 8, 51) * (st.blades.maxH - 1)), phase: hash(gx, 9, 51) * 6.283 });
        }
      }
      if (st.flowers) {
        for (let gx = 2; gx < GW - 2; gx++) {
          if (hash(gx, 12, 61) <= 0.968) continue;
          items.push({
            kind: 'flower', gx, h: 3 + Math.floor(hash(gx, 13, 61) * 3), phase: hash(gx, 14, 61) * 6.283,
            look: FLOWER_KINDS[Math.floor(hash(gx, 15, 61) * FLOWER_KINDS.length)]
          });
        }
      }
      if (st.seagrass) {
        for (let gx = 2; gx < GW - 2; gx++) {
          if (hash(gx, 16, 71) <= 0.955) continue;
          for (const dx of [-1, 0, 1]) {
            items.push({ kind: 'seagrass', gx: gx + dx * 2, h: 6 + Math.floor(hash(gx + dx, 17, 71) * 7), phase: hash(gx + dx, 18, 71) * 6.283 });
          }
        }
      }
      this._flora = items;
      this._floraKey = key;
      return items;
    }

    /** Horizontal lean (virtual px at the tip) from wind/current plus a gentle breeze. */
    _floraLean(item, t) {
      const marine = item.kind === 'seagrass';
      const push = marine ? (this._avgFlowX || 0) : (this.windX || 0);
      const steady = Math.max(-4, Math.min(4, push * 4));
      return steady + Math.sin(t * (marine ? 1.2 : 1.8) + item.phase) * (marine ? 1.2 : 0.5 + Math.abs(push) * 1.2);
    }

    /** Per-frame grass blades, flowers and seagrass, shaded by local light and night. */
    _drawGroundFlora(b = this._p5Backend()) {
      const items = this._floraLayout();
      if (!items.length) return;
      const P = SKY_PX;
      const cell = this.cell;
      const surfRow = this._surfaceRow();
      const surfaceY = surfRow * cell;
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const t = fc / 60;
      const night = this._skyBodies().stars.alpha;
      const g = GRASS_SETS[GRASS_SETS[this.weatherProfile] ? this.weatherProfile : 'normal'];
      const sea = { dark: [21, 94, 74], mid: [34, 139, 100], light: [94, 200, 150] };
      // Per-column shade (canopy shadow + night) and obstacle mask, once per frame.
      if (!this._floraShade || this._floraShade.length !== this.cols) {
        this._floraShade = new Float32Array(this.cols);
      }
      const shadeCol = this._floraShade;
      for (let cx = 0; cx < this.cols; cx++) {
        const above = this.cells[this._idx(cx, surfRow - 1)];
        const soil = this.cells[this._idx(cx, surfRow)];
        if ((above && above.isObstacle) || (soil && soil.isObstacle)) { shadeCol[cx] = -1; continue; }
        const light = above ? above.light : 1;
        const shade = (0.55 + 0.45 * Math.min(1, light / 0.72)) * (1 - 0.45 * night);
        shadeCol[cx] = Math.round(shade * 8) / 8;
      }
      // Reef: refresh the average current (brush edits mark it dirty) and keep
      // seagrass from growing through the boulders.
      const reef = this._groundStyleKey() === 'CORAL_REEF';
      if (reef) this.getAverageWaterFlow();
      const rockSpans = reef ? this._reefRockLayout() : null;
      b.noStroke();
      const baseY = surfaceY - 2 * P;
      for (const it of items) {
        const px = it.gx * P;
        const lvl = shadeCol[Math.min(this.cols - 1, Math.max(0, Math.floor(px / cell)))];
        if (lvl < 0) continue;
        if (rockSpans && rockSpans.some((r) => px >= r.x - 4 && px <= r.x + r.w + 4)) continue;
        const tone = (c) => b.fill(Math.round(c[0] * lvl), Math.round(c[1] * lvl), Math.round(c[2] * lvl));
        const lean = this._floraLean(it, t);
        const pal = it.kind === 'seagrass' ? sea : g;
        // Vertical runs with the same offset and colour become one rect.
        let runStart = 0;
        let runDx = null;
        let runCol = null;
        let tipX = px;
        const flush = (endK) => {
          if (runCol === null) return;
          tone(runCol);
          b.fillRect(px + runDx, baseY - (endK - 1) * P, P, (endK - runStart) * P);
        };
        for (let k = 0; k < it.h; k++) {
          const dx = Math.round(lean * Math.pow((k + 1) / it.h, 1.6)) * P;
          const col = k === it.h - 1 && it.kind !== 'flower' ? pal.light : (k === 0 ? pal.dark : pal.mid);
          if (dx !== runDx || col !== runCol) {
            flush(k);
            runStart = k;
            runDx = dx;
            runCol = col;
          }
          tipX = px + dx;
        }
        flush(it.h);
        if (it.kind === 'flower') {
          const fy = baseY - it.h * P;
          tone(it.look.petal);
          b.fillRect(tipX, fy - P, P, P);
          b.fillRect(tipX - P, fy, P, P);
          b.fillRect(tipX + P, fy, P, P);
          b.fillRect(tipX, fy + P, P, P);
          tone(it.look.center);
          b.fillRect(tipX, fy, P, P);
        }
      }
    }

    // ------------------------------------------------------------------
    // Reef boulders (pixel art, cached): irregular silhouettes, top-left light,
    // cracks, an algae cap and encrusting life (coralline, barnacles, anemones).
    // ------------------------------------------------------------------

    /** Boulder layout in world px (same spots as the old formations, larger). */
    _reefRockLayout() {
      const k = this._decorScaleX();
      return [
        { x: 84, w: 68, h: 36, tint: 0 },
        { x: 305, w: 96, h: 48, tint: 1 },
        { x: 565, w: 76, h: 32, tint: 0 },
        { x: 775, w: 104, h: 44, tint: 1 }
      ].map((r) => ({ x: Math.round(r.x * k), w: Math.round(r.w * 1.3), h: Math.round(r.h * 1.15), tint: r.tint }));
    }

    _reefRockTexture() {
      return this._boulderTexture('reef', this._reefRockLayout(), REEF_BOULDER_STYLE);
    }

    /** Pixel-art boulders: silhouette, light, cracks, outline, cap and life from `style`. */
    _paintBoulders(ctx, rocks, widthPx, heightPx, style) {
      const P = SKY_PX;
      const GW = Math.floor(widthPx / P);
      const GH = Math.floor(heightPx / P);
      const hash = (x, y, s) => this._cellHash(x, y, s);
      const grid = new Array(GW * GH).fill(null);
      const set = (gx, gy, c) => { if (gx >= 0 && gx < GW && gy >= 0 && gy < GH) grid[gy * GW + gx] = c; };
      const get = (gx, gy) => (gx >= 0 && gx < GW && gy >= 0 && gy < GH ? grid[gy * GW + gx] : null);
      const TONES = style.tones;
      const ALGAE = style.cap;
      const LIFE = style.life;

      rocks.forEach((r, ri) => {
        const tones = TONES[r.tint];
        const x0 = Math.floor(r.x / P);
        const w = Math.floor(r.w / P);
        const h = Math.floor(r.h / P);
        const base = GH;                                  // rocks sit on the bottom edge
        const inside = new Uint8Array(w * (h + 2));
        // Boulder silhouette: flattened dome with deterministic bumps.
        const topOf = new Int16Array(w);
        for (let i = 0; i < w; i++) {
          const u = (i + 0.5) / w * 2 - 1;
          const dome = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 0.45);
          const bump = (hash(i >> 2, ri, 101) - 0.5) * 3 + (hash(i, ri, 102) > 0.8 ? -1 : 0);
          topOf[i] = Math.max(1, Math.round(h * dome + bump));
        }
        for (let i = 0; i < w; i++) {
          const colH = topOf[i];
          for (let d = 0; d < colH; d++) {
            const gx = x0 + i;
            const gy = base - 1 - d;
            // Light from the top-left: left and upper pixels brighter, dithered.
            const nx = i / Math.max(1, w - 1);
            const ny = 1 - d / Math.max(1, colH - 1);         // 0 at top, 1 at the base
            let v = 0.55 * (1 - nx) + 0.45 * (1 - ny) + (hash(gx, gy, 103) - 0.5) * 0.18;
            if ((gx + gy) % 2 === 0) v += 0.04;
            const t = v > 0.78 ? 0 : v > 0.6 ? 1 : v > 0.42 ? 2 : v > 0.26 ? 3 : 4;
            set(gx, gy, tones[t]);
          }
        }
        // Cracks: short dark diagonal runs.
        for (let c = 0; c < 2 + Math.floor(w / 18); c++) {
          let cx = x0 + 2 + Math.floor(hash(c, ri, 104) * (w - 4));
          let cy = base - 2 - Math.floor(hash(c, ri, 105) * Math.max(1, h * 0.7));
          for (let k = 0; k < 3 + Math.floor(hash(c, ri, 106) * 3); k++) {
            if (get(cx, cy)) set(cx, cy, tones[4]);
            cy += 1;
            cx += hash(c, k, 107) > 0.5 ? 1 : -1;
          }
        }
        // Outline on the top and sides (not on the sand line).
        const outlined = [];
        for (let i = 0; i < w; i++) {
          for (let d = 0; d < topOf[i]; d++) {
            const gx = x0 + i;
            const gy = base - 1 - d;
            if (!get(gx, gy - 1) || !get(gx - 1, gy) || !get(gx + 1, gy)) outlined.push([gx, gy]);
          }
        }
        for (const [gx, gy] of outlined) set(gx, gy, tones[5]);
        // Cap (algae / sand dust) on the top surface, dripping down a little.
        for (let i = 1; i < w - 1; i++) {
          if (hash(i >> 1, ri, 108) < 0.3) continue;
          const gx = x0 + i;
          const top = base - topOf[i];
          const len = 1 + Math.floor(hash(i, ri, 109) * 3);
          for (let k = 0; k < len; k++) set(gx, top + 1 + k, ALGAE[Math.min(2, k)]);
          set(gx, top, ALGAE[0]);
        }
        // Encrusting coralline patches and barnacles on the flanks.
        for (let c = 0; c < 2 + Math.floor(w / 14); c++) {
          const i = 1 + Math.floor(hash(c, ri, 110) * (w - 2));
          const d = 1 + Math.floor(hash(c, ri, 111) * Math.max(1, topOf[i] - 3));
          const gx = x0 + i;
          const gy = base - 1 - d;
          if (!get(gx, gy)) continue;
          if (hash(c, ri, 112) > 0.45) {
            const col = LIFE[Math.floor(hash(c, ri, 113) * 2)];
            set(gx, gy, col);
            if ((gx + gy) % 2 === 0 && get(gx + 1, gy)) set(gx + 1, gy, col);
            if (get(gx, gy + 1)) set(gx, gy + 1, col);
          } else if (style.barnacle) {
            set(gx, gy, style.barnacle);
          }
        }
        // Pebbles at the foot of the boulder.
        if (style.pebbles) {
          for (const side of [-1, 1]) {
            const px = side < 0 ? x0 - 2 : x0 + w + 1;
            set(px, base - 1, style.pebbles[0]);
            set(px + side, base - 1, style.pebbles[1]);
            if (hash(ri, side, 116) > 0.5) set(px, base - 2, style.pebbles[0]);
          }
        }
        // A couple of anemones on top: short swaying-looking tentacle tufts.
        for (let a = 0; style.anemones && a < (w > 50 ? 2 : 1); a++) {
          const i = 3 + Math.floor(hash(a, ri, 114) * (w - 6));
          const gx = x0 + i;
          const top = base - topOf[i];
          const col = LIFE[Math.floor(hash(a, ri, 115) * LIFE.length)];
          const tip = [Math.min(255, col[0] + 30), Math.min(255, col[1] + 50), Math.min(255, col[2] + 40)];
          for (const [dx, hgt] of [[-1, 2], [0, 3], [1, 2]]) {
            for (let k = 1; k <= hgt; k++) set(gx + dx, top - k, k === hgt ? tip : col);
          }
        }
      });

      this._emitRuns(ctx, grid, GW, GH);
    }

    // ------------------------------------------------------------------
    // Cave (pixel art, cached): boulders on the floor and the ceiling
    // shoulders with tapered, ringed stalactites.
    // ------------------------------------------------------------------

    _caveRockLayout() {
      const k = this._decorScaleX();
      return [
        { x: 150, w: 78, h: 32, tint: 0 },
        { x: 435, w: 102, h: 42, tint: 1 },
        { x: 705, w: 72, h: 28, tint: 0 }
      ].map((r) => ({ x: Math.round(r.x * k), w: Math.round(r.w * 1.3), h: Math.round(r.h * 1.15), tint: r.tint }));
    }

    _caveRockTexture() {
      return this._boulderTexture('cave', this._caveRockLayout(), CAVE_BOULDER_STYLE);
    }

    /** Shared cached boulder texture (reef / cave), bottom row on the ground. */
    _boulderTexture(kind, rocks, style) {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      this._boulderTex = this._boulderTex || {};
      const maxH = Math.ceil((Math.max(...rocks.map((r) => r.h)) + 16) / SKY_PX) * SKY_PX;
      const key = `${CONFIG.CANVAS_WIDTH}|${maxH}`;
      const hit = this._boulderTex[kind];
      if (hit && hit.key === key) return hit.canvas;
      const canvas = document.createElement('canvas');
      const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx || typeof ctx.fillRect !== 'function') return null;
      canvas.width = CONFIG.CANVAS_WIDTH;
      canvas.height = maxH;
      this._paintBoulders(ctx, rocks, canvas.width, maxH, style);
      this._boulderTex[kind] = { key, canvas };
      return canvas;
    }

    _caveVaultTexture() {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      const key = `${CONFIG.CANVAS_WIDTH}`;
      if (this._vaultTex && this._vaultTexKey === key) return this._vaultTex;
      const canvas = document.createElement('canvas');
      const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx || typeof ctx.fillRect !== 'function') return null;
      canvas.width = CONFIG.CANVAS_WIDTH;
      canvas.height = CAVE_VAULT_H;
      this._paintCaveVault(ctx, canvas.width, canvas.height);
      this._vaultTex = canvas;
      this._vaultTexKey = key;
      return canvas;
    }

    /** Underside of the left ceiling shoulder at x (px; mirror for the right one), -1 past the rim. */
    _caveEdge(x) {
      return x <= 150 ? 92 - 50 * (x / 150) : (x <= 290 ? 42 * (1 - (x - 150) / 140) : -1);
    }

    /** Ceiling shoulders (strata + outline) and stalactites hanging from their edge. */
    _paintCaveVault(ctx, widthPx, heightPx) {
      const P = SKY_PX;
      const W = widthPx;
      const GW = Math.floor(widthPx / P);
      const GH = Math.floor(heightPx / P);
      const hash = (x, y, s) => this._cellHash(x, y, s);
      const grid = new Array(GW * GH).fill(null);
      const set = (gx, gy, c) => { if (gx >= 0 && gx < GW && gy >= 0 && gy < GH) grid[gy * GW + gx] = c; };
      const get = (gx, gy) => (gx >= 0 && gx < GW && gy >= 0 && gy < GH ? grid[gy * GW + gx] : null);
      const ROCK = CAVE_ROCK;
      const OUTLINE = CAVE_ROCK_OUTLINE;
      const bright = new Set();   // wet tips and drops: never outlined
      const tips = [];            // world px of each stalactite tip (for the drips)
      const cones = new Set();    // stalactite pixels (their undersides are not outlined)
      const isCone = (gx, gy) => cones.has(gy * GW + gx);
      // Underside edge of each shoulder (same silhouette as before), in px.
      const edge = (x) => this._caveEdge(x);
      const inner = (x) => (x <= 105 ? 64 - 38 * (x / 105) : (x <= 220 ? 26 * (1 - (x - 105) / 115) : -1));

      for (const side of [0, 1]) {
        const mx = (x) => (side === 0 ? x : W - 1 - x);
        // Shoulder body with dithered strata, darker towards the inner core.
        for (let gx = 0; gx < Math.ceil(300 / P); gx++) {
          const x = gx * P + 1;
          const bottom = edge(x);
          if (bottom <= 0) continue;
          for (let gy = 0; gy * P < bottom; gy++) {
            const y = gy * P + 1;
            const core = y < inner(x);
            let t = core ? 3 : 1;
            if (gy % 5 === 2 && (gx + gy) % 2 === 0) t += 1;                 // strata
            if (hash(gx >> 1, gy >> 1, 201) > 0.86) t = Math.max(0, t - 1);    // lighter flecks
            else if (hash(gx, gy, 202) < 0.08) t = Math.min(4, t + 1);
            set(Math.floor(mx(x) / P), gy, ROCK[t]);
          }
        }
        // Stalactites along the underside edge.
        let x = 6;
        let i = 0;
        while (x < 286) {
          const h1 = hash(i, side, 203);
          const h2 = hash(i, side, 204);
          const top = edge(x);
          const lenV = Math.round((7 + h1 * 18) * (1.2 - x / 380));    // longer near the walls
          const w0 = 3 + Math.floor(h2 * 4);                              // 3..6 virtual px wide
          const cx = Math.floor(mx(x) / P);
          const gy0 = Math.floor(top / P) - 1;
          for (let d = 0; d < lenV; d++) {
            const wd = Math.max(1, Math.round(w0 * (1 - d / lenV)));     // straight cone
            const left = cx - (wd >> 1);
            for (let k = 0; k < wd; k++) {
              let t = wd === 1 ? 1 : (k === 0 ? 0 : (k === wd - 1 ? 3 : 1));    // lit left, shaded right
              if (side === 1 && wd > 1) t = k === 0 ? 3 : (k === wd - 1 ? 0 : 1); // mirrored light
              if ((d + i) % 5 === 4) t = Math.min(4, t + 1);                       // growth rings
              set(left + k, gy0 + d, ROCK[t]);
              cones.add((gy0 + d) * GW + left + k);
            }
          }
          // Wet tip and, on some, a hanging water drop.
          set(cx, gy0 + lenV, [214, 196, 170]);
          tips.push({ x: cx * P, y: (gy0 + lenV + 1) * P, seed: i * 2 + side });
          bright.add((gy0 + lenV) * GW + cx);
          if (h1 > 0.55) {
            set(cx, gy0 + lenV + 2, [186, 230, 253]);
            bright.add((gy0 + lenV + 2) * GW + cx);
          }
          // A short stub next to the bigger ones.
          if (h2 > 0.6) {
            const sx = cx + (side === 0 ? 2 : -2) + (w0 >> 1);
            const sTop = Math.floor(edge(x + w0 * P) / P) - 1;
            for (let d = 0; d < 3 + Math.floor(h1 * 4); d++) set(sx, sTop + d, ROCK[2]);
          }
          x += 10 + Math.floor(hash(i, side, 205) * 14);
          i++;
        }
      }
      // Dark outline on the underside and on the sides of anything at least 2 px
      // wide; 1-px stalactite tips keep their colour, drops and wet tips stay bright.
      const out = [];
      for (let gy = 1; gy < GH; gy++) {
        for (let gx = 0; gx < GW; gx++) {
          const c = get(gx, gy);
          if (!c || bright.has(gy * GW + gx)) continue;
          const l = get(gx - 1, gy);
          const r = get(gx + 1, gy);
          // Only rows at least 3 px wide get side outlines, so thin cone ends keep their colour.
          const wide = (l && r) || (r && get(gx + 2, gy)) || (l && get(gx - 2, gy));
          if (!get(gx, gy + 1) && wide && get(gx, gy - 1) && !isCone(gx, gy)) out.push([gx, gy]);
          else if (wide && !(l && r)) out.push([gx, gy]);
        }
      }
      for (const [gx, gy] of out) set(gx, gy, OUTLINE);
      this._stalactiteTips = tips;
      this._emitRuns(ctx, grid, GW, GH);
    }

    /**
     * Water drops falling from about a third of the stalactite tips: each forms
     * at the tip, falls under gravity to the sand and splashes. Deterministic
     * per-tip cycles (4-11 s) from frameCount; tips above boulders never drip.
     */
    _drawCaveDrips(b = this._p5Backend()) {
      const tips = this._stalactiteTips;
      if (!tips || !tips.length) return;
      const P = SKY_PX;
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const t = fc / 60;
      const groundY = this._surfaceRow() * this.cell;
      const rocks = this._caveRockLayout();
      const G = 900;                                   // px/s^2
      const FORM = 0.7;                                // swelling at the tip
      const SPLASH = 0.3;
      b.noStroke();
      for (const tip of tips) {
        if (this._cellHash(tip.seed, 5, 301) < 0.66) continue;
        if (rocks.some((r) => tip.x >= r.x - 4 && tip.x <= r.x + r.w + 4)) continue;
        const period = 4 + this._cellHash(tip.seed, 6, 302) * 7;
        const local = (t + this._cellHash(tip.seed, 7, 303) * period) % period;
        const fall = Math.sqrt((2 * (groundY - tip.y)) / G);
        if (local < FORM) {
          const big = local > FORM * 0.5;
          b.fill(96, 178, 232);
          b.fillRect(tip.x, tip.y, P, big ? 2 * P : P);
        } else if (local < FORM + fall) {
          const tau = local - FORM;
          const y = Math.floor((tip.y + 0.5 * G * tau * tau) / P) * P;
          b.fill(96, 178, 232, 90);
          b.fillRect(tip.x, y - 2 * P, P, 2 * P);      // faint trail
          b.fill(96, 178, 232);
          b.fillRect(tip.x, y, P, 3 * P);
          b.fill(230, 246, 255);
          b.fillRect(tip.x, y, P, P);                  // highlight on top
        } else if (local < FORM + fall + SPLASH) {
          const u = (local - FORM - fall) / SPLASH;     // 0 -> 1
          const spread = (1 + Math.floor(u * 3)) * P;
          const a = Math.round(230 * (1 - u));
          b.fill(96, 178, 232, a);
          b.fillRect(tip.x - spread, groundY - P - (u < 0.5 ? P : 0), P, P);
          b.fillRect(tip.x + spread, groundY - P - (u < 0.5 ? P : 0), P, P);
          if (u < 0.4) b.fillRect(tip.x, groundY - 2 * P, P, P);
        }
      }
    }

    /** Far-scenery layout of the cave: stepped side walls, two columns, background stalagmites. */
    _caveBackdropLayout() {
      const W = CONFIG.CANVAS_WIDTH;
      // Wall top (px) at distance x from the side; left and right differ a little.
      const left = [[0, 118], [44, 150], [150, 172], [232, 184], [300, 236], [362, 300], [420, 380], [472, 482]];
      const right = [[0, 124], [64, 160], [168, 180], [262, 192], [326, 258], [396, 340], [460, 482]];
      const columns = [{ x: 262, lit: 1 }, { x: W - 252, lit: -1 }];
      const mites = [118, 470, 522, 612, 893, 946, 1248, 1322].map((x, i) => {
        const h1 = this._cellHash(i, 1, 411);
        const h2 = this._cellHash(i, 2, 412);
        return { x: Math.round((x * W) / 1440), h: Math.round(24 + h1 * 38), w: 5 + Math.floor(h2 * 4) };
      });
      return { left, right, columns, mites };
    }

    _caveBackdropTexture() {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      const surfaceY = this._surfaceRow() * this.cell;
      const key = `${CONFIG.CANVAS_WIDTH}|${surfaceY}`;
      if (this._caveFarTex && this._caveFarTexKey === key) return this._caveFarTex;
      const canvas = document.createElement('canvas');
      const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx || typeof ctx.fillRect !== 'function') return null;
      canvas.width = CONFIG.CANVAS_WIDTH;
      canvas.height = surfaceY;
      this._paintCaveBackdrop(ctx, canvas.width, surfaceY);
      this._caveFarTex = canvas;
      this._caveFarTexKey = key;
      return canvas;
    }

    _paintCaveBackdrop(ctx, widthPx, surfaceY) {
      const P = SKY_PX;
      const W = widthPx;
      const GW = Math.floor(W / P);
      const GH = Math.floor(surfaceY / P);
      const grid = new Array(GW * GH).fill(null);
      const set = (gx, gy, c) => { if (gx >= 0 && gx < GW && gy >= 0 && gy < GH) grid[gy * GW + gx] = c; };
      const hash = (x, y, s) => this._cellHash(x, y, s);
      const L = this._caveBackdropLayout();
      const interp = (nodes, x) => {
        for (let i = 1; i < nodes.length; i++) {
          const [x0, y0] = nodes[i - 1];
          const [x1, y1] = nodes[i];
          if (x <= x1) return y0 + (y1 - y0) * ((x - x0) / (x1 - x0));
        }
        return Infinity;
      };

      // 1. Far walls: irregular ledges (8-26 px wide, jittered height) following
      // the wall profile, with world-fixed strata and a shaded face on each drop.
      const tops = new Array(GW).fill(Infinity);
      const shift = new Array(GW).fill(0);           // strata offset per ledge block
      for (const side of [0, 1]) {
        const nodes = side === 0 ? L.left : L.right;
        let d = 0;
        let i = 0;
        while (d < W / 2) {
          const wSeg = Math.round((6 + hash(i, side, 415) * 26) / P) * P;
          const base = interp(nodes, d + wSeg / 2);
          const slope = Math.abs(interp(nodes, d + wSeg) - interp(nodes, d)) / Math.max(1, wSeg);
          const jitter = (hash(i, side, 416) - 0.5) * (14 + 26 * Math.min(1, slope));  // rougher on the slope
          const top = Math.round((base + jitter) / P) * P;
          const off = Math.floor(hash(i, side, 417) * 4) * P;
          for (let dd = d; dd < d + wSeg && dd < W / 2; dd += P) {
            const gx = side === 0 ? Math.floor(dd / P) : GW - 1 - Math.floor(dd / P);
            tops[gx] = top;
            shift[gx] = off;
          }
          d += wSeg;
          i++;
        }
      }
      for (let gx = 0; gx < GW; gx++) {
        const top = tops[gx];
        if (!Number.isFinite(top) || top >= surfaceY) continue;
        const towardMid = gx < GW / 2 ? 1 : -1;
        const nextTop = gx + towardMid >= 0 && gx + towardMid < GW ? tops[gx + towardMid] : Infinity;
        for (let gy = Math.floor(top / P); gy < GH; gy++) {
          const y = gy * P;
          let c;
          if (y - top < P) c = CAVE_FAR_LEDGE;                             // lit ledge lip
          else if (y < nextTop) c = CAVE_FAR_WALL[3];                      // exposed face of a drop
          else {
            const ys = y + shift[gx];
            const band = Math.floor(ys / 14);
            let t = band % 3 === 0 ? 2 : (band % 3 === 1 ? 0 : 1);
            if (ys % 14 < P && (gx + gy) % 2 === 0) t = 3;                  // dithered seam
            if (y - top < 3 * P) t = Math.max(t, 2);                        // shadow under the lip
            if (hash(gx >> 1, gy >> 1, 413) > 0.9) t = Math.max(0, t - 1);
            c = CAVE_FAR_WALL[t];
          }
          set(gx, gy, c);
        }
      }

      // 3. Natural columns (stalactite met stalagmite): flared ends, ringed body,
      // lit on the side that faces the central skylight.
      for (const col of L.columns) {
        for (let gy = 0; gy < GH; gy++) {
          const y = gy * P;
          const flareTop = Math.max(0, 1 - y / 80);
          const flareBot = Math.max(0, 1 - (surfaceY - y) / 56);
          const hw = 8 + 14 * flareTop * flareTop + 12 * flareBot * flareBot + Math.sin(y / 23) * 1.6 + Math.sin(y / 61) * 1.4;
          const g0 = Math.floor((col.x - hw) / P);
          const g1 = Math.floor((col.x + hw) / P);
          for (let gx = g0; gx <= g1; gx++) {
            const u = (gx - g0) / Math.max(1, g1 - g0);                     // 0 left .. 1 right
            const v = col.lit > 0 ? 1 - u : u;                              // 0 lit side .. 1 shade
            let t = v < 0.22 ? 0 : (v > 0.78 ? 3 : (v > 0.55 ? 2 : 1));
            if (gy % 9 === 0 && t < 3) t += 1;                              // growth rings
            if (hash(gx, gy >> 1, 414) > 0.93) t = Math.max(0, t - 1);
            set(gx, gy, CAVE_COLUMN[t]);
          }
        }
      }

      // 4. Background stalagmites rising from the floor.
      const midX = W / 2;
      for (const m of L.mites) {
        const cx = Math.floor(m.x / P);
        const hV = Math.max(4, Math.round(m.h / P));
        const litLeft = m.x > midX;                                         // faces the skylight
        for (let d = 0; d < hV; d++) {
          const wd = Math.max(1, Math.round(m.w * (1 - d / hV)));
          const left = cx - (wd >> 1);
          for (let k = 0; k < wd; k++) {
            let t = 1;
            if (wd > 1 && k === 0) t = litLeft ? 0 : 2;
            if (wd > 1 && k === wd - 1) t = litLeft ? 2 : 0;
            if (wd === 1) t = 0;
            set(left + k, GH - 1 - d, CAVE_MITE[t]);
          }
        }
      }
      this._emitRuns(ctx, grid, GW, GH);
    }

    /** Roots hanging from the rim of the skylight opening (anchor, length, leaves, forks). */
    _caveRootLayout() {
      const W = CONFIG.CANVAS_WIDTH;
      if (this._caveRoots && this._caveRootsW === W) return this._caveRoots;
      const roots = [];
      for (const side of [0, 1]) {
        for (let i = 0; i < 11; i++) {
          const h = (s) => this._cellHash(i, side, s);
          if (h(421) < 0.28) continue;
          const d = 226 + i * 8 + Math.floor(h(422) * 5);             // distance from the side wall
          const y = d <= 290 ? this._caveEdge(d) : -(d - 290) / 0.35;  // ceiling edge or sky-band wall
          const x = side === 0 ? d : W - 1 - d;
          const len = Math.round(26 + h(423) * 56);
          const leaves = [];
          for (let k = 0; k < 3; k++) if (h(430 + k) > 0.45) leaves.push({ at: 0.25 + 0.25 * k + h(440 + k) * 0.15, dir: h(450 + k) > 0.5 ? 1 : -1 });
          roots.push({
            x: Math.floor(x / SKY_PX) * SKY_PX,
            y: Math.floor(y / SKY_PX) * SKY_PX,
            len,
            amp: 3 + h(424) * 3,
            phase: h(425) * Math.PI * 2,
            fork: h(426) > 0.55 ? { at: 0.35 + h(427) * 0.2, len: 0.3 + h(428) * 0.2, dir: side === 0 ? 1 : -1 } : null,
            leaves
          });
        }
      }
      this._caveRoots = roots;
      this._caveRootsW = W;
      return roots;
    }

    /** Where the sand trickles from a crack in the ceiling: the first spot clear of boulders. */
    _caveTrickleSpot() {
      const W = CONFIG.CANVAS_WIDTH;
      const rocks = this._caveRockLayout();
      for (const d of [196, 120, 230]) {
        for (const x of [d, W - 1 - d]) {
          if (rocks.some((r) => x >= r.x - 26 && x <= r.x + r.w + 26)) continue;
          const xs = Math.floor(x / SKY_PX) * SKY_PX;
          return { x: xs, y: Math.floor(this._caveEdge(d) / SKY_PX) * SKY_PX };
        }
      }
      return null;
    }

    /**
     * Per-frame cave life: roots swaying from the skylight rim (wind leans them)
     * and a thin trickle of sand falling from a ceiling crack onto a small pile.
     * Deterministic from frameCount; dimmed at night like the ground flora.
     */
    _drawCaveLife(b = this._p5Backend()) {
      const P = SKY_PX;
      const fc = typeof frameCount !== 'undefined' ? frameCount : 0;
      const t = fc / 60;
      const night = this._skyBodies().stars.alpha;
      const dim = 1 - 0.45 * night;
      const fillC = (c, a) => {
        if (a === undefined) b.fill(Math.round(c[0] * dim), Math.round(c[1] * dim), Math.round(c[2] * dim));
        else b.fill(Math.round(c[0] * dim), Math.round(c[1] * dim), Math.round(c[2] * dim), a);
      };
      const wind = Math.max(-1, Math.min(1, this.windX || 0));
      b.noStroke();

      // Swaying roots: the offset grows towards the tip.
      const strand = (x0, y0, len, sway, phase, offset0, colour) => {
        let prevDx = offset0;
        const n = Math.max(2, Math.round(len / P));
        for (let j = 0; j < n; j++) {
          const f = j / n;
          const dx = offset0 + Math.floor(((Math.sin(t * 0.9 + phase + f * 1.3) * sway + wind * 9) * Math.pow(f, 1.5)) / P) * P;
          const c = j >= n - 2 ? CAVE_ROOT[2] : (j % 6 === 3 ? CAVE_ROOT[1] : colour);
          fillC(c);
          b.fillRect(x0 + dx, y0 + j * P, P, P);
          if (Math.abs(dx - prevDx) >= 2 * P) b.fillRect(x0 + (dx + prevDx) / 2, y0 + j * P, P, P);
          prevDx = dx;
        }
        return (f) => offset0 + Math.floor(((Math.sin(t * 0.9 + phase + f * 1.3) * sway + wind * 9) * Math.pow(f, 1.5)) / P) * P;
      };
      for (const r of this._caveRootLayout()) {
        const at = strand(r.x, r.y, r.len, r.amp, r.phase, 0, CAVE_ROOT[0]);
        for (const lf of r.leaves) {
          const j = Math.round((lf.at * r.len) / P);
          fillC(CAVE_ROOT_LEAF[j % 2]);
          b.fillRect(r.x + at(lf.at) + lf.dir * P, r.y + j * P, P, P);
          fillC(CAVE_ROOT_LEAF[0]);
          b.fillRect(r.x + at(lf.at) + lf.dir * 2 * P, r.y + (j - 1) * P, P, P);
        }
        if (r.fork) {
          const j0 = Math.round((r.fork.at * r.len) / P);
          strand(r.x + r.fork.dir * P, r.y + j0 * P, r.len * r.fork.len, r.amp * 0.8, r.phase + 1.1, at(r.fork.at), CAVE_ROOT[1]);
        }
      }

      // Sand trickle: a broken stream of grains scrolling down, a pile, a few hops.
      const spot = this._caveTrickleSpot();
      if (!spot) return;
      const groundY = this._surfaceRow() * this.cell;
      fillC(CAVE_ROCK_OUTLINE);
      b.fillRect(spot.x - P, spot.y - 2 * P, P, P);
      b.fillRect(spot.x, spot.y - P, P, P);
      b.fillRect(spot.x + P, spot.y - 2 * P, P, P);
      const pileTop = groundY - 4 * P;
      const speed = 150;
      for (let y = spot.y; y < pileTop; y += P) {
        const cell = Math.floor((y - t * speed) / P);
        const h = this._cellHash(cell, 3, 461);
        if (h < 0.2) continue;                                   // gaps between clumps
        let x = spot.x;
        if (y > pileTop - 30 && h > 0.86) x += (h > 0.93 ? P : -P);  // grains spread near the pile
        fillC(CAVE_SAND_GRAIN[h < 0.62 ? 1 : 2]);
        b.fillRect(x, y, P, P);
      }
      for (let r = 0; r < 4; r++) {
        const half = 7 - 2 * r;
        fillC(CAVE_SAND_GRAIN[r === 3 ? 0 : (r === 0 ? 2 : 1)]);
        b.fillRect(spot.x - half * P, groundY - (r + 1) * P, (2 * half + 1) * P, P);
      }
      for (let k = 0; k < 2; k++) {
        const u = (t * 1.6 + k * 0.5) % 1;
        const dir = k === 0 ? -1 : 1;
        const gx = spot.x + dir * Math.floor((2 + u * 6)) * P;
        const gy = pileTop - Math.floor((Math.sin(u * Math.PI) * 8) / P) * P + Math.floor(u * 3) * P;
        fillC(CAVE_SAND_GRAIN[0], Math.round(255 * (1 - u * 0.6)));
        b.fillRect(gx, gy, P, P);
      }
    }

    /** Rock walls of the cave in the visual sky band (height E above the world). */
    _caveWallTexture(E) {
      if (E <= 0 || typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
      const key = `${CONFIG.CANVAS_WIDTH}|${E}`;
      if (this._wallTex && this._wallTexKey === key) return this._wallTex;
      const canvas = document.createElement('canvas');
      const ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx || typeof ctx.fillRect !== 'function') return null;
      canvas.width = CONFIG.CANVAS_WIDTH;
      canvas.height = Math.ceil(E / SKY_PX) * SKY_PX;
      const P = SKY_PX;
      const W = canvas.width;
      const GW = Math.floor(W / P);
      const GH = canvas.height / P;
      const grid = new Array(GW * GH).fill(null);
      const off = canvas.height - E;                 // texture rows above the band top
      for (let gy = 0; gy < GH; gy++) {
        const y = gy * P + 1 - off - E;               // world y (negative inside the band)
        const up = Math.max(0, Math.min(1, -y / E));  // 0 at the world top, 1 at the band top
        const outerX = 290 + E * 0.35 * up;
        const innerX = 220 + E * 0.28 * up;
        const worldRow = Math.floor(y / P);
        for (let gx = 0; gx < GW; gx++) {
          const xl = gx * P + 1;
          const x = Math.min(xl, W - xl);             // mirror: both walls
          if (x > outerX) continue;
          let t = x <= innerX ? 3 : 1;
          if (((worldRow % 5) + 5) % 5 === 2 && (gx + gy) % 2 === 0) t += 1;
          if (this._cellHash(gx >> 1, worldRow >> 1, 201) > 0.86) t = Math.max(0, t - 1);
          else if (this._cellHash(gx, worldRow, 202) < 0.08) t = Math.min(4, t + 1);
          grid[gy * GW + gx] = x > outerX - P * 1.5 ? CAVE_ROCK_OUTLINE : CAVE_ROCK[t];
        }
      }
      this._emitRuns(ctx, grid, GW, GH);
      this._wallTex = canvas;
      this._wallTexKey = key;
      return canvas;
    }

    /** Draws a colour grid as merged horizontal runs. */
    _emitRuns(ctx, grid, GW, GH) {
      const P = SKY_PX;
      for (let gy = 0; gy < GH; gy++) {
        let gx = 0;
        while (gx < GW) {
          const c = grid[gy * GW + gx];
          if (!c) { gx++; continue; }
          let run = 1;
          while (gx + run < GW) {
            const n = grid[gy * GW + gx + run];
            if (!n || n[0] !== c[0] || n[1] !== c[1] || n[2] !== c[2]) break;
            run++;
          }
          ctx.fillStyle = `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
          ctx.fillRect(gx * P, gy * P, run * P, P);
          gx += run;
        }
      }
    }

    _drawClouds(b = this._p5Backend()) {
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
      const night = this._skyBodies().stars.alpha; // 0 by day -> 1 at full night
      for (const cl of clouds) {
        const cx = (((cl.x * k + t) % span) + span) % span - 70;
        this._pixelCloud(cx, cl.y - lift, cl.s, weather, b, night);
      }
    }

    /**
     * Stepped pixel-art cloud: shifts between crisp white, rain slate, and drought
     * wisp; at night (`night` 0..1) it turns to a dim moonlit blue-grey.
     */
    _pixelCloud(x, y, s, weather = 'normal', b = this._p5Backend(), night = 0) {
      // Underside -> deep night blue, top -> moonlit grey, proportional to night.
      const moonlit = (rgb, target) => rgb.map((v, i) => Math.round(v + (target[i] - v) * night * 0.75));
      const under = (rgb, a) => { const c = moonlit(rgb, [38, 50, 92]); b.fill(c[0], c[1], c[2], a); };
      const top = (rgb, a) => { const c = moonlit(rgb, [128, 142, 182]); b.fill(c[0], c[1], c[2], a); };
      b.noStroke();
      if (weather === 'rain') {
        under([100, 116, 139], 210);
        b.fillRect(x, y + s * 0.6, s * 3.2, s * 0.85);
        top([148, 163, 184], 235);
      } else if (weather === 'drought') {
        under([254, 240, 138], 95);
        b.fillRect(x, y + s * 0.6, s * 3, s * 0.7);
        top([255, 251, 235], 115);
      } else {
        under([147, 197, 253], 180);
        b.fillRect(x, y + s * 0.6, s * 3, s * 0.8);
        top([255, 255, 255], 235);
      }
      b.fillRect(x, y + s * 0.4, s * 3, s * 0.8);
      b.fillRect(x + s * 0.6, y, s * 1.8, s * 0.8);
      b.fillRect(x + s * 1.4, y + s * 0.2, s * 1.2, s * 0.8);
    }

    // ------------------------------------------------------------------
    // CORAL_REEF: rich ocean depth gradient + distant reef silhouettes + currents
    // ------------------------------------------------------------------
    _drawReef(b = this._p5Backend()) {
      const surfaceY = this._surfaceRow() * this.cell;
      // Rich stepped turquoise-to-cerulean ocean depth gradient (20 bands).
      this._drawGradientBands(0, surfaceY, [165, 243, 252], [56, 189, 248], [14, 116, 144], 20, b);

      // Sunlit underwater caustic shafts from water surface.
      this._drawSunBeams(surfaceY * 0.82, 20, b);

      // Distant soft reef ridge & coral head silhouettes on the horizon.
      this._drawReefHorizon(surfaceY, b);

      // Rippled pixel-art seabed (cached texture); plain bands headless.
      if (!this._blitGround(surfaceY, b)) {
        // Layered reef seabed sand + coralline sub-layer.
        b.noStroke();
        b.fill(253, 230, 138);
        b.fillRect(0, surfaceY, CONFIG.CANVAS_WIDTH, 18);
        b.fill(234, 197, 102);
        b.fillRect(0, surfaceY + 18, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 18);
        this._drawReefFloorDetail(b);
      }
      this._reefFormations(surfaceY, b);
    }

    /** Soft distant reef seamounts and coral head silhouettes in deep teal. */
    _drawReefHorizon(surfaceY, b = this._p5Backend()) {
      const k = this._decorScaleX();
      b.noStroke();
      b.fill(12, 92, 118, 135);
      const mounts = [
        [20, 96, 210], [210, 74, 180], [420, 108, 240], [650, 82, 200], [820, 94, 180]
      ];
      for (const [mx, mh, mw] of mounts) {
        b.rect(mx * k, surfaceY - mh, mw * k, mh, 28, 28, 0, 0);
      }
      // Distant branching/table coral silhouettes along reef crest.
      b.fill(8, 74, 98, 150);
      const tables = [
        [70, 112, 54], [280, 92, 46], [510, 124, 62], [735, 98, 50]
      ];
      for (const [tx0, tyOff, tw] of tables) {
        const tx = tx0 * k;
        b.fillRect(tx + tw * 0.38, surfaceY - tyOff, tw * 0.24, tyOff);
        b.ellipse(tx + tw * 0.5, surfaceY - tyOff, tw, 14);
      }
    }

    /** Shells and pebbles in seabed sand + rocky speckles in REEF cells. */
    _drawReefFloorDetail(b = this._p5Backend()) {
      const cell = this.cell;
      const S = CONFIG.SUBSTRATES;
      const startRow = this._surfaceRow();
      b.noStroke();
      for (let y = startRow; y < this.rows; y++) {
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 23);
          if (c.substrateType === S.REEF && h > 0.80) {
            b.fill(148, 163, 184);
            b.fillRect(x * cell + ((h * 31) % (cell - 3)), y * cell + ((h * 17) % (cell - 3)), 4, 3);
          } else if (h < 0.11) {
            b.fill(255, 251, 235);
            b.fillRect(x * cell + ((h * 71) % (cell - 3)), y * cell + ((h * 41) % (cell - 2)), 3, 2);
          } else if (h > 0.92) {
            b.fill(180, 120, 8);
            b.fillRect(x * cell + ((h * 53) % (cell - 2)), y * cell + ((h * 29) % (cell - 2)), 2, 2);
          }
        }
      }
    }

    _reefFormations(surfaceY, b = this._p5Backend()) {
      // Pixel-art boulders (cached texture); the plain rounded blocks remain as fallback.
      const tex = b && typeof b.blit === 'function' ? this._reefRockTexture() : null;
      if (tex) {
        b.blit(tex, 0, surfaceY - tex.height);
        return;
      }
      const rocks = [
        { x: 84, w: 68, h: 36, c: [148, 163, 184] },
        { x: 305, w: 96, h: 48, c: [100, 116, 139] },
        { x: 565, w: 76, h: 32, c: [148, 163, 184] },
        { x: 775, w: 104, h: 44, c: [100, 116, 139] }
      ];
      const k = this._decorScaleX();
      b.stroke(26, 26, 26, 255, 2);
      for (const r of rocks) {
        b.fill(r.c[0], r.c[1], r.c[2]);
        b.strokeRect(r.x * k, surfaceY - r.h, r.w, r.h, 8, 8, 0, 0);
      }
      b.noStroke();
    }

    // ------------------------------------------------------------------
    // ARID_CAVE: warm canyon walls + skylight sunbeams + cave vault stalactites + dunes
    // ------------------------------------------------------------------
    _drawArid(b = this._p5Backend()) {
      const surfaceY = this._surfaceRow() * this.cell;
      // Warm amber canyon backdrop illuminated from an upper cave skylight opening.
      this._drawGradientBands(0, surfaceY, [254, 243, 199], [253, 230, 138], [235, 192, 112], 18, b);

      // Skylight glow + directional sunbeams pouring into the cave chamber.
      const skyX = CONFIG.CANVAS_WIDTH * 0.5 - this.lightDirX * 220;
      b.noStroke();
      b.fill(255, 251, 235, 160);
      b.ellipse(skyX, 18 - (this.skyExtra || 0) * 0.5, 340, 110);
      this._drawSunBeams(surfaceY, 36, b);

      // Distant canyon strata walls & rolling sand dunes on the floor horizon.
      this._drawAridCanyonBackdrop(surfaceY, b);

      // Subtle upper-left and upper-right cave ceiling vault with stalactites
      // framing the central overhead skylight opening (purely atmospheric).
      this._drawCaveVault(b);

      // Stratified pixel-art cave sand (cached texture); plain bands headless.
      if (!this._blitGround(surfaceY, b)) {
        // Stratified desert sand below y = 480.
        b.noStroke();
        b.fill(234, 179, 8);
        b.fillRect(0, surfaceY, CONFIG.CANVAS_WIDTH, 14);
        b.fill(202, 138, 4);
        b.fillRect(0, surfaceY + 14, CONFIG.CANVAS_WIDTH, 38);
        b.fill(168, 108, 6);
        b.fillRect(0, surfaceY + 52, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT - surfaceY - 52);
        this._drawSandStrata(b);
      }
    }

    /** Layered warm sandstone canyon ledges and desert dunes along the horizon. */
    _drawAridCanyonBackdrop(surfaceY, b = this._p5Backend()) {
      const W = CONFIG.CANVAS_WIDTH;
      b.noStroke();
      // Far stratified walls, natural columns and background stalagmites (cached
      // pixel art); two translucent wall blocks as headless fallback.
      const far = b && typeof b.blit === 'function' ? this._caveBackdropTexture() : null;
      if (far) {
        b.blit(far, 0, 0);
      } else {
        b.fill(217, 164, 88, 135);
        b.rect(0, surfaceY - 120, 210, 120, 0, 26, 0, 0);
        b.rect(W - 220, surfaceY - 135, 220, 135, 28, 0, 0, 0);
      }

      // Soft warm sand dunes rolling across the cave floor horizon.
      b.fill(224, 168, 46, 175);
      const k = this._decorScaleX();
      b.ellipse(180 * k, surfaceY, 380 * k, 64);
      b.ellipse(520 * k, surfaceY, 440 * k, 52);
      b.ellipse(830 * k, surfaceY, 340 * k, 68);

      // Decorative limestone / sandstone boulders resting on the surface
      // (pixel-art cached texture; plain blocks as headless fallback).
      const boulders = b && typeof b.blit === 'function' ? this._caveRockTexture() : null;
      if (boulders) {
        b.blit(boulders, 0, surfaceY - boulders.height);
        return;
      }
      const rocks = [
        { x: 150, w: 78, h: 32 },
        { x: 435, w: 102, h: 42 },
        { x: 705, w: 72, h: 28 }
      ];
      b.stroke(26, 26, 26, 255, 2);
      b.fill(214, 211, 209);
      for (const r of rocks) b.strokeRect(r.x * k, surfaceY - r.h, r.w, r.h, 6, 6, 0, 0);
      b.noStroke();
    }

    /** Draws atmospheric cave ceiling arches & stalactites on upper left/right corners. */
    _drawCaveVault(b = this._p5Backend()) {
      // Pixel-art ceiling shoulders and stalactites (cached); flat shapes as fallback.
      const vault = b && typeof b.blit === 'function' ? this._caveVaultTexture() : null;
      if (vault) {
        b.blit(vault, 0, 0);
        return;
      }
      const W = CONFIG.CANVAS_WIDTH;
      b.noStroke();
      // Dark warm sandstone ceiling shoulders leaving central skylight wide open.
      b.fill(120, 92, 68);
      b.quad(0, 0, 290, 0, 150, 42, 0, 92);
      b.quad(W - 290, 0, W, 0, W, 96, W - 150, 44);

      b.fill(87, 65, 47);
      b.quad(0, 0, 220, 0, 105, 26, 0, 64);
      b.quad(W - 220, 0, W, 0, W, 68, W - 105, 28);

      // Deterministic pixel-art stalactites hanging from both cave shoulders.
      const stalactites = [
        [24, 68, 16, 46], [62, 54, 12, 34], [108, 38, 14, 38], [164, 26, 10, 24], [218, 14, 8, 18],
        [W - 36, 70, 16, 48], [W - 78, 52, 12, 36], [W - 126, 38, 14, 34], [W - 182, 24, 10, 22], [W - 232, 14, 8, 16]
      ];
      b.stroke(26, 26, 26, 255, 1.5);
      b.fill(120, 92, 68);
      for (const [sx, sy, sw, sh] of stalactites) {
        b.triangle(sx, 0, sx + sw, 0, sx + sw * 0.5, sy + sh * 0.45, true);
      }
      b.noStroke();
    }

    /** Subtle horizontal sandstone strata + gravel in the SAND layer. */
    _drawSandStrata(b = this._p5Backend()) {
      const cell = this.cell;
      const startRow = this._surfaceRow() + 2;
      b.noStroke();
      for (let y = startRow; y < this.rows; y++) {
        if ((y - startRow) % 2 === 0) {
          b.fill(146, 92, 8, 65);
          b.fillRect(0, y * cell, CONFIG.CANVAS_WIDTH, 2);
        }
        for (let x = 0; x < this.cols; x++) {
          const c = this.cells[this._idx(x, y)];
          if (!c || c.isObstacle) continue;
          const h = this._cellHash(x, y, 47);
          if (h > 0.90) {
            b.fill(254, 240, 138);
            b.fillRect(x * cell + ((h * 61) % (cell - 2)), y * cell + ((h * 23) % (cell - 2)), 2, 2);
          } else if (h < 0.08) {
            b.fill(120, 63, 12);
            b.fillRect(x * cell + ((h * 83) % (cell - 2)), y * cell + ((h * 13) % (cell - 2)), 2, 2);
          }
        }
      }
    }

    /**
     * Renders the Ecological Scanner overlay (`[H]`):
     *   - Cached offscreen in browser Canvas2D (invalidated only when grid/options change).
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

      const canCache =
        typeof drawingContext !== 'undefined' &&
        drawingContext &&
        drawingContext.canvas &&
        typeof drawingContext.drawImage === 'function' &&
        typeof document !== 'undefined' &&
        typeof document.createElement === 'function';

      if (canCache) {
        if (!this._heatmapCache) {
          this._heatmapCache = document.createElement('canvas');
          this._heatmapCache.width = CONFIG.CANVAS_WIDTH;
          this._heatmapCache.height = CONFIG.CANVAS_HEIGHT;
          this._heatmapCtx = this._heatmapCache.getContext ? this._heatmapCache.getContext('2d') : null;
        }
        const cache = this._heatmapCache;
        const ctx = this._heatmapCtx;
        if (ctx && typeof ctx.fillRect === 'function') {
          const key = `${this._heatmapVersion}|${mode}|${minLight.toFixed(4)}|${showCanvasLegend ? 1 : 0}|${this.biomeId}`;
          if (this._heatmapKey !== key) {
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, cache.width, cache.height);
            this._renderHeatmap(this._makeBackend(ctx), mode, minLight, showCanvasLegend);
            ctx.restore();
            this._heatmapKey = key;
          }
          drawingContext.drawImage(cache, 0, 0);
          return;
        }
      }

      this._renderHeatmap(this._p5Backend(), mode, minLight, showCanvasLegend);
    }

    _renderHeatmap(b, mode, minLight, showCanvasLegend) {
      const showLight = mode === 'all' || mode === 'light';
      const showNutrients = mode === 'all' || mode === 'nutrients';
      const S = CONFIG.SUBSTRATES;
      const WATER = S.WATER;
      const cellSize = this.cell;
      const surfRow = this._surfaceRow();
      const cols = this.cols;
      const rows = this.rows;
      const cells = this.cells;

      b.save();
      this._drawScannerGrid(cellSize, b);
      b.noStroke();

      // Merge horizontal runs with identical color+alpha per layer to cut rect calls ~10x.
      if (mode === 'light') {
        for (let y = 0; y < rows; y++) {
          const rowBase = y * cols;
          const py = y * cellSize;
          let x = 0;
          while (x < cols) {
            const c = cells[rowBase + x];
            if (!c || !c.isObstacle) { x++; continue; }
            const x0 = x;
            while (x + 1 < cols && cells[rowBase + x + 1]?.isObstacle) x++;
            b.fill(15, 23, 42, 95);
            b.fillRect(x0 * cellSize, py, (x - x0 + 1) * cellSize, cellSize);
            x++;
          }
        }
      }

      if (showLight) {
        const lightStyle = (c) => {
          if (!c || c.isObstacle || (mode !== 'light' && c.isAnchorable)) return 0;
          if (c.light < minLight) return -1;
          if (c.light < 0.80) {
            const a = Math.min(105, Math.floor((0.80 - c.light) * 145));
            return a > 4 ? a : 0;
          }
          return 0;
        };
        for (let y = 0; y < rows; y++) {
          const rowBase = y * cols;
          const py = y * cellSize;
          let x = 0;
          while (x < cols) {
            const st = lightStyle(cells[rowBase + x]);
            if (!st) { x++; continue; }
            const x0 = x;
            while (x + 1 < cols && lightStyle(cells[rowBase + x + 1]) === st) x++;
            if (st === -1) {
              b.fill(67, 56, 202, 130);
              b.fillRect(x0 * cellSize, py, (x - x0 + 1) * cellSize, cellSize);
              b.fill(165, 180, 252, 195);
              const dotOff = Math.floor(cellSize * 0.4);
              for (let dx = x0; dx <= x; dx++) {
                b.fillRect(dx * cellSize + dotOff, py + dotOff, 2, 2);
              }
            } else {
              b.fill(37, 99, 235, st);
              b.fillRect(x0 * cellSize, py, (x - x0 + 1) * cellSize, cellSize);
            }
            x++;
          }
        }
      }

      if (showNutrients) {
        const nutStyle = (c) => {
          if (!c || c.isObstacle) return 0;
          const isWater = c.substrateType === WATER;
          const activeWater = isWater && (mode === 'nutrients' || c._fertilized || c.nutrients >= 0.55 || c.nutrients <= 0.12);
          if (!c.isAnchorable && !activeWater) return 0;
          const n = c.nutrients;
          if (n < 0.28) return 1000 + Math.min(170, Math.floor(45 + ((0.28 - n) / 0.28) * 120));
          if (n < 0.65) return 2000 + Math.min(82, Math.floor(24 + ((n - 0.28) / 0.37) * 54));
          const a = Math.min(190, Math.floor(75 + ((n - 0.65) / 0.35) * 115));
          return (n >= 0.84 ? 4000 : 3000) + a;
        };
        const dotSize = Math.max(2, cellSize - 6);
        for (let y = 0; y < rows; y++) {
          const rowBase = y * cols;
          const py = y * cellSize;
          let x = 0;
          while (x < cols) {
            const st = nutStyle(cells[rowBase + x]);
            if (!st) { x++; continue; }
            const x0 = x;
            while (x + 1 < cols && nutStyle(cells[rowBase + x + 1]) === st) x++;
            const bucket = Math.floor(st / 1000);
            const alpha = st % 1000;
            if (bucket === 1) b.fill(239, 68, 68, alpha);
            else if (bucket === 2) b.fill(245, 158, 11, alpha);
            else b.fill(16, 185, 129, alpha);
            b.fillRect(x0 * cellSize, py, (x - x0 + 1) * cellSize, cellSize);
            if (bucket === 4) {
              b.fill(167, 243, 208, 205);
              for (let dx = x0; dx <= x; dx++) {
                b.fillRect(dx * cellSize + 3, py + 3, dotSize, dotSize);
              }
            }
            x++;
          }
        }
      }

      this._drawScannerVectors(surfRow, mode, b);
      if (showCanvasLegend) this._drawHeatmapLegend(mode, minLight, b);
      b.restore();
    }

    _drawScannerGrid(cellSize, b = this._p5Backend()) {
      const step = cellSize * 2;
      const W = CONFIG.CANVAS_WIDTH;
      const H = CONFIG.CANVAS_HEIGHT;
      b.stroke(15, 23, 42, 24, 1);
      b.beginLines();
      for (let x = step; x < W; x += step) b.addLine(x, 0, x, H);
      for (let y = step; y < H; y += step) b.addLine(0, y, W, y);
      b.strokeLines();
      b.noStroke();
    }

    _drawLightCell(px, py, cellSize, c, minLight, b = this._p5Backend()) {
      if (c.light < minLight) {
        b.fill(67, 56, 202, 130);
        b.fillRect(px, py, cellSize, cellSize);
        b.fill(165, 180, 252, 195);
        b.fillRect(px + Math.floor(cellSize * 0.4), py + Math.floor(cellSize * 0.4), 2, 2);
        return;
      }
      if (c.light < 0.80) {
        const alpha = Math.min(105, Math.floor((0.80 - c.light) * 145));
        if (alpha > 4) {
          b.fill(37, 99, 235, alpha);
          b.fillRect(px, py, cellSize, cellSize);
        }
      }
    }

    _drawNutrientCell(px, py, cellSize, c, b = this._p5Backend()) {
      const n = c.nutrients;
      if (n < 0.28) {
        const alpha = Math.min(170, Math.floor(45 + ((0.28 - n) / 0.28) * 120));
        b.fill(239, 68, 68, alpha);
        b.fillRect(px, py, cellSize, cellSize);
        return;
      }
      if (n < 0.65) {
        const alpha = Math.min(82, Math.floor(24 + ((n - 0.28) / 0.37) * 54));
        b.fill(245, 158, 11, alpha);
        b.fillRect(px, py, cellSize, cellSize);
        return;
      }
      const alpha = Math.min(190, Math.floor(75 + ((n - 0.65) / 0.35) * 115));
      b.fill(16, 185, 129, alpha);
      b.fillRect(px, py, cellSize, cellSize);
      if (n >= 0.84) {
        b.fill(167, 243, 208, 205);
        b.fillRect(px + 3, py + 3, Math.max(2, cellSize - 6), Math.max(2, cellSize - 6));
      }
    }

    _drawScannerVectors(surfRow, mode, b = this._p5Backend()) {
      const W = CONFIG.CANVAS_WIDTH;
      const surfaceY = surfRow * this.cell;

      if (mode !== 'nutrients') {
        for (let x = 120; x < W - 80; x += 180) {
          this._drawVectorArrow(x, 58, this.lightDirX, this.lightDirY, 22, [250, 204, 21, 200], [26, 26, 26, 110], b);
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
              [224, 247, 255, 210], [14, 116, 144, 150], b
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
            this._drawVectorArrow(x, y, this.windX, this.windY, len, [255, 255, 255, 195], [30, 41, 59, 120], b);
          }
        }
      }
    }

    _drawVectorArrow(x, y, vx, vy, len, colorRgb, outlineRgb, b = this._p5Backend()) {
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
        b.stroke(outlineRgb[0], outlineRgb[1], outlineRgb[2], outlineRgb[3] ?? 140, 4);
        b.line(x, y, x2, y2);
      }
      b.stroke(colorRgb[0], colorRgb[1], colorRgb[2], colorRgb[3] ?? 200, 2);
      b.line(x, y, x2, y2);

      b.noStroke();
      b.fill(colorRgb[0], colorRgb[1], colorRgb[2], colorRgb[3] ?? 220);
      b.triangle(
        x2 + ux * 3, y2 + uy * 3,
        x2 - ux * head + px * 3.5, y2 - uy * head + py * 3.5,
        x2 - ux * head - px * 3.5, y2 - uy * head - py * 3.5
      );
    }

    _drawHeatmapLegend(mode = 'all', minLight = 0.15, b = this._p5Backend()) {
      b.save();
      const lx = 12;
      const ly = 12;
      const w = 224;
      const h = mode === 'all' ? 92 : 58;
      b.stroke(44, 24, 30, 255, 2);
      b.fill(246, 227, 189, 240);
      b.strokeRect(lx, ly, w, h, 4);
      b.noStroke();

      b.fill(59, 36, 20);
      b.text('Escáner ecológico [H]', lx + 10, ly + 13, 11);

      let rowY = ly + 31;
      if (mode !== 'nutrients') {
        b.fill(67, 56, 202);
        b.fillRect(lx + 10, rowY - 5, 12, 10);
        b.fill(59, 36, 20);
        b.text(`Sombra (< ${Math.round(minLight * 100)}% luz)`, lx + 28, rowY, 11);
        rowY += 18;
      }
      if (mode !== 'light') {
        b.fill(239, 68, 68);
        b.fillRect(lx + 10, rowY - 5, 12, 10);
        b.fill(245, 158, 11);
        b.fillRect(lx + 24, rowY - 5, 12, 10);
        b.fill(16, 185, 129);
        b.fillRect(lx + 38, rowY - 5, 12, 10);
        b.fill(59, 36, 20);
        b.text('Nutrientes: bajo / medio / fértil', lx + 56, rowY, 11);
      }
      b.restore();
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
