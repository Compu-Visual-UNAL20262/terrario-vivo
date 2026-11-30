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
    CANVAS_WIDTH: 960,
    CANVAS_HEIGHT: 600,
    CELL_SIZE: 10, // => 96 x 60 cells
    GRID_COLS: 96, // CANVAS_WIDTH / CELL_SIZE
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
      VECTOR: 'VECTOR'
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
