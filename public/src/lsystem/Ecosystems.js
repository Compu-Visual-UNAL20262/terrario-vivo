// @owner Nicolas
// Ecosystems — declarative biome and species catalog (pure JSON data).
// Classic script: exposes `window.Ecosystems`.
//
// GOLDEN RULE: presets are pure data. ZERO functions inside presets.
// All behavioral logic (growth, tropisms) lives in LSystemEngine.
//
// Each species is a SpeciesPreset matching the contract consumed by
// LSystemEngine (L-System rules) and TurtleRenderer (colors/terminals):
//   {
//     id, label, biomeId,
//     axiom, rules, angle, segmentLength,
//     maxDepth, rootDepth, branchProb,
//     minLight, energyCost, rootCost, growthIntervalTicks,
//     segmentOpacity, flowAlignment, anchorSubstrates, terminal,
//     colorStem, colorLeaf, colorRoot, colorTerminal
//   }
//
// Contract notes:
//   - `maxDepth`   : maximum depth of aerial/marine shoot apex.
//   - `branchDepth`: compatibility alias equal to maxDepth (read by v3.1 engine).
//   - `rootDepth`  : maximum depth of root apex (0 => no roots).
//   - `flowAlignment`: 'none' | 'perpendicular' | 'oblique' (corals only).
//   - `anchorSubstrates`: valid anchoring substrates for this species.
//   - `terminal`   : terminal structure shape: 'leaf' | 'polyp' | 'flower'.

(function (global) {
  'use strict';

  const DATA = {
    FOREST: {
      id: 'FOREST',
      label: 'Bosque Templado',
      substrateBottom: 'SOIL',
      substrateTop: 'AIR',
      species: {
        forest_pioneer: {
          id: 'forest_pioneer',
          label: 'Helecho Pionero',
          biomeId: 'FOREST',
          axiom: 'F',
          rules: { F: 'FF+[+F-F-F]-[-F+F+F]' },
          angle: 22,
          segmentLength: 12,
          maxDepth: 5,
          branchDepth: 5,
          rootDepth: 2,
          branchProb: 0.60,
          minLight: 0.22,
          energyCost: 0.015,
          rootCost: 0.02,
          growthIntervalTicks: 1,
          segmentOpacity: 0.18,
          flowAlignment: 'none',
          anchorSubstrates: ['SOIL'],
          terminal: 'leaf',
          colorStem: '#22c55e',
          colorLeaf: '#4ade80',
          colorRoot: '#f59e0b',
          colorTerminal: '#86efac'
        },
        forest_canopy: {
          id: 'forest_canopy',
          label: 'Árbol de Dosel',
          biomeId: 'FOREST',
          axiom: 'X',
          rules: { X: 'F[+X][-X]FX', F: 'FF' },
          angle: 25,
          segmentLength: 16,
          maxDepth: 8,
          branchDepth: 8,
          rootDepth: 4,
          branchProb: 0.72,
          minLight: 0.18,
          energyCost: 0.03,
          rootCost: 0.025,
          growthIntervalTicks: 1,
          segmentOpacity: 0.42,
          flowAlignment: 'none',
          anchorSubstrates: ['SOIL'],
          terminal: 'leaf',
          colorStem: '#166534',
          colorLeaf: '#22c55e',
          colorRoot: '#f59e0b',
          colorTerminal: '#4ade80'
        }
      }
    },

    CORAL_REEF: {
      id: 'CORAL_REEF',
      label: 'Arrecife de Coral',
      substrateBottom: 'REEF',
      substrateTop: 'WATER',
      species: {
        coral_fan: {
          id: 'coral_fan',
          label: 'Coral Abanico',
          biomeId: 'CORAL_REEF',
          axiom: 'F',
          rules: { F: 'F[+F][-F]' },
          angle: 32,
          segmentLength: 13,
          maxDepth: 7,
          branchDepth: 7,
          rootDepth: 0,
          branchProb: 0.78,
          minLight: 0.12,
          energyCost: 0.018,
          rootCost: 0.0,
          growthIntervalTicks: 1,
          segmentOpacity: 0.14,
          flowAlignment: 'perpendicular',
          anchorSubstrates: ['REEF', 'ROCK'],
          terminal: 'polyp',
          colorStem: '#f43f5e',
          colorLeaf: '#fb7185',
          colorRoot: '#be185d',
          colorTerminal: '#fda4af'
        },
        coral_branch: {
          id: 'coral_branch',
          label: 'Coral Ramificado',
          biomeId: 'CORAL_REEF',
          axiom: 'X',
          rules: { X: 'F[+X]F[-X]+X', F: 'FF' },
          angle: 22,
          segmentLength: 13,
          maxDepth: 7,
          branchDepth: 7,
          rootDepth: 0,
          branchProb: 0.65,
          minLight: 0.1,
          energyCost: 0.02,
          rootCost: 0.0,
          growthIntervalTicks: 1,
          segmentOpacity: 0.2,
          flowAlignment: 'oblique',
          anchorSubstrates: ['REEF', 'ROCK'],
          terminal: 'polyp',
          colorStem: '#f59e0b',
          colorLeaf: '#fbbf24',
          colorRoot: '#b45309',
          colorTerminal: '#fcd34d'
        }
      }
    },

    ARID_CAVE: {
      id: 'ARID_CAVE',
      label: 'Cueva Árida',
      substrateBottom: 'SAND',
      substrateTop: 'AIR',
      species: {
        arid_cactus: {
          id: 'arid_cactus',
          label: 'Cactus Columnar',
          biomeId: 'ARID_CAVE',
          axiom: 'F',
          rules: { F: 'FF[+F][-F]' },
          angle: 12,
          segmentLength: 16,
          maxDepth: 6,
          branchDepth: 6,
          rootDepth: 4,
          branchProb: 0.35,
          minLight: 0.16,
          energyCost: 0.022,
          rootCost: 0.03,
          growthIntervalTicks: 1,
          segmentOpacity: 0.3,
          flowAlignment: 'none',
          anchorSubstrates: ['SAND'],
          terminal: 'flower',
          colorStem: '#15803d',
          colorLeaf: '#22c55e',
          colorRoot: '#f59e0b',
          colorTerminal: '#fda4af'
        },
        arid_lichen: {
          id: 'arid_lichen',
          label: 'Liquen Rastrero',
          biomeId: 'ARID_CAVE',
          axiom: 'F',
          rules: { F: 'F[+F][-F][&F]' },
          angle: 42,
          segmentLength: 9,
          maxDepth: 5,
          branchDepth: 5,
          rootDepth: 0,
          branchProb: 0.82,
          minLight: 0.08,
          energyCost: 0.01,
          rootCost: 0.0,
          growthIntervalTicks: 1,
          segmentOpacity: 0.1,
          flowAlignment: 'none',
          anchorSubstrates: ['ROCK'],
          isAnchorable: true,
          terminal: 'polyp',
          colorStem: '#14b8a6',
          colorLeaf: '#a3e635',
          colorRoot: '#0f766e',
          colorTerminal: '#bef264'
        }
      }
    }
  };

  // Dynamic registry for custom AI-generated species (Option B).
  /** @type {Record<string, object>} speciesId -> preset */
  const customRegistry = {};

  const Ecosystems = {
    /** @returns {object|null} Biome preset (including its native species). */
    getBiome(biomeId) {
      return DATA[biomeId] || null;
    },

    /** @returns {object|null} Species preset (native or custom). */
    getSpecies(speciesId) {
      if (customRegistry[speciesId]) return customRegistry[speciesId];
      for (const biome of Object.values(DATA)) {
        if (biome.species[speciesId]) return biome.species[speciesId];
      }
      return null;
    },

    /** @returns {object[]} Species presets for a biome (native + custom). */
    getSpeciesByBiome(biomeId) {
      const biome = DATA[biomeId];
      const base = biome ? Object.values(biome.species) : [];
      const custom = Object.values(customRegistry).filter((s) => s.biomeId === biomeId);
      return [...base, ...custom];
    },

    /** @returns {string[]} Available biome identifiers. */
    listBiomes() {
      return Object.keys(DATA);
    },

    /**
     * Registers a custom species (Option B hook) without mutating native presets.
     * Normalizes safe defaults before freezing:
     *   - branchDepth = maxDepth (synchronized with v3.1 engine).
     *   - rootDepth = 0 enforced in CORAL_REEF (corals do not grow roots).
     *   - anchorSubstrates populated per biome if omitted.
     * @param {string} biomeId
     * @param {object} preset Backend-validated SpeciesPreset.
     * @returns {boolean} True if registered successfully.
     */
    registerCustomSpecies(biomeId, preset) {
      if (!DATA[biomeId] || !preset || !preset.id) return false;

      const maxDepth = preset.maxDepth ?? preset.branchDepth ?? 4;
      let rootDepth = preset.rootDepth ?? 0;
      if (biomeId === 'CORAL_REEF') rootDepth = 0;

      // Default anchoring substrates per biome (matching EnvironmentGrid).
      const ANCHORS = {
        FOREST: ['SOIL'],
        CORAL_REEF: ['REEF', 'ROCK'],
        ARID_CAVE: ['SAND', 'ROCK']
      };
      const anchorSubstrates =
        Array.isArray(preset.anchorSubstrates) && preset.anchorSubstrates.length
          ? preset.anchorSubstrates.slice()
          : (ANCHORS[biomeId] || ['SOIL']);

      const normalized = {
        // Safe defaults if incoming preset omits optional fields.
        flowAlignment: 'none',
        terminal: 'leaf',
        branchProb: 0.5,
        minLight: 0.2,
        energyCost: 0.02,
        rootCost: 0.02,
        growthIntervalTicks: 1,
        segmentOpacity: 0.2,
        ...preset,
        biomeId,
        maxDepth,
        branchDepth: maxDepth,
        rootDepth,
        anchorSubstrates,
        isCustom: true
      };
      customRegistry[preset.id] = Object.freeze(normalized);
      return true;
    },

    /** Removes all custom species (called on scene reset). */
    clearCustomSpecies() {
      for (const key of Object.keys(customRegistry)) delete customRegistry[key];
    }
  };

  global.Ecosystems = Ecosystems;
})(window);
