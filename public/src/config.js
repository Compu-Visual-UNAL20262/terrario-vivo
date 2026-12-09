// @owner Ángel
// Immutable global configuration. Exposed as `window.CONFIG` (classic script).
// Deep-frozen so no module can mutate parameters at runtime.

(function (global) {
  'use strict';

  /** Recursively freezes an object. */
  function deepFreeze(obj) {
    Object.getOwnPropertyNames(obj).forEach((key) => {
      const value = obj[key];
      if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        deepFreeze(value);
      }
    });
    return Object.freeze(obj);
  }

  const CONFIG = {
    // --- Canvas and grid ---
    CANVAS_WIDTH: 1440,
    CANVAS_HEIGHT: 600,
    CELL_SIZE: 10, // => 144 x 60 cells
    GRID_COLS: 144, // CANVAS_WIDTH / CELL_SIZE
    GRID_ROWS: 60, // CANVAS_HEIGHT / CELL_SIZE

    // --- Simulation ---
    TICK_INTERVAL_SECONDS: 0.25,
    MAX_CATCH_UP_TICKS_PER_FRAME: 2,
    GRAVITY_X: 0.0,
    GRAVITY_Y: 1.0,

    // --- Safety limits ---
    MAX_PLANTS: 50,
    MAX_MODULES_PER_PLANT: 1500,
    MAX_BRANCH_DEPTH: 8,
    MAX_ROOT_DEPTH: 4,
    MAX_SEGMENTS_PER_TICK: 100,
    MAX_PLANT_AGE: 180,
    MAX_PARTICLES: 300,

    // --- Diurnal solar cycle (opt-in via appState.diurnalEnabled) ---
    DIURNAL: {
      DAY_SECONDS: 60,          // simulated seconds per full day/night cycle at diurnalSpeed = 1
      ANGLE_QUANTUM_DEG: 2,     // light map is recomputed only when the sun moves >= 2 degrees
      NIGHT_LIGHT_FLOOR: 0.35   // incident light at night (keeps terrain and open plants legible)
    },

    // --- Understory diffuse skylight (EnvironmentGrid.recomputeLight) ---
    // Near the ground, light also arrives scattered from the whole sky, dimmed
    // once by the plant cover above (DIFFUSE * exp(-EXTINCTION * cover)). Crowns
    // keep the direct-ray self-shading that regulates tree size.
    UNDERSTORY_LIGHT: {
      DIFFUSE: 0.30,      // share of incident light reaching an open understory as skylight
      EXTINCTION: 0.12,   // dimming per unit of plant opacity stacked above the cell
      BAND_CELLS: 14,     // rows above the ground surface that receive skylight (140 px)
      ROCK_COVER: 10      // a rock cell counts as this much cover (overhangs stay dark)
    },

    // --- Canopy neighborhood lookup (snapshot.readCanopyDensity) ---
    CANOPY_RADIUS_CELLS: 2,     // fixed 5x5 cell window => O(1) per query

    // --- Interactive pruning (simEngine.pruneAt) ---
    PRUNE_RADIUS_PX: 18,

    // --- Enums ---
    BIOMES: {
      FOREST: 'FOREST',
      CORAL_REEF: 'CORAL_REEF',
      ARID_CAVE: 'ARID_CAVE'
    },
    TOOLS: {
      SEED: 'SEED',
      OBSTACLE: 'OBSTACLE',
      FERTILIZER: 'FERTILIZER',
      VECTOR: 'VECTOR',
      PRUNE: 'PRUNE'
    },
    SUBSTRATES: {
      AIR: 'AIR',
      WATER: 'WATER',
      SOIL: 'SOIL',
      SAND: 'SAND',
      ROCK: 'ROCK',
      REEF: 'REEF'
    },

    // --- Feature flags ---
    FEATURES: {
      GALLERY_ENABLED: true,
      AI_SPECIES_ENABLED: true
    }
  };

  global.CONFIG = deepFreeze(CONFIG);
})(window);
