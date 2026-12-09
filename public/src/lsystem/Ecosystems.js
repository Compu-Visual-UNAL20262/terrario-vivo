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
          axiom: '[+F][-F]F',
          rules: { F: 'F[+&F][-&F]F' },
          angle: 30,
          segmentLength: 17,
          maxDepth: 5,
          branchDepth: 5,
          rootDepth: 2,
          branchProb: 0.70,
          minLight: 0.10,        // shade-tolerant understory fern (grows under canopy gaps/edges)
          energyCost: 0.014,
          rootCost: 0.015,
          growthIntervalTicks: 2,
          segmentOpacity: 0.16,
          flowAlignment: 'none',
          anchorSubstrates: ['SOIL'],
          terminal: 'leaf',
          colorStem: '#15803d',
          colorLeaf: '#22c55e',
          colorRoot: '#b45309',
          colorTerminal: '#86efac'
        },
        forest_canopy: {
          id: 'forest_canopy',
          label: 'Árbol de Dosel',
          biomeId: 'FOREST',
          axiom: 'X',
          rules: { X: 'F[+X][-X]FX', F: 'FF' },
          angle: 33,
          segmentLength: 27,
          maxDepth: 8,
          branchDepth: 8,
          rootDepth: 4,
          branchProb: 0.72,
          minLight: 0.16,
          energyCost: 0.022,
          rootCost: 0.018,
          growthIntervalTicks: 1,
          segmentOpacity: 0.46,
          flowAlignment: 'none',
          anchorSubstrates: ['SOIL'],
          terminal: 'leaf',
          colorStem: '#6b4226',
          colorLeaf: '#22c55e',
          colorRoot: '#92400e',
          colorTerminal: '#86efac'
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
          angle: 29,
          segmentLength: 26,
          maxDepth: 7,
          branchDepth: 7,
          rootDepth: 0,
          branchProb: 0.84,
          minLight: 0.10,
          energyCost: 0.014,
          rootCost: 0.0,
          growthIntervalTicks: 2,
          segmentOpacity: 0.14,
          flowAlignment: 'perpendicular',
          anchorSubstrates: ['REEF', 'ROCK'],
          terminal: 'polyp',
          colorStem: '#e11d48',
          colorLeaf: '#fb7185',
          colorRoot: '#be185d',
          colorTerminal: '#ffe4e6'
        },
        coral_branch: {
          id: 'coral_branch',
          label: 'Coral Ramificado',
          biomeId: 'CORAL_REEF',
          axiom: 'X',
          rules: { X: 'F[+X]F[-X]+X', F: 'FF' },
          angle: 26,
          segmentLength: 23,
          maxDepth: 7,
          branchDepth: 7,
          rootDepth: 0,
          branchProb: 0.78,
          minLight: 0.10,
          energyCost: 0.016,
          rootCost: 0.0,
          growthIntervalTicks: 2,
          segmentOpacity: 0.18,
          flowAlignment: 'oblique',
          anchorSubstrates: ['REEF', 'ROCK'],
          terminal: 'polyp',
          colorStem: '#d97706',
          colorLeaf: '#fbbf24',
          colorRoot: '#b45309',
          colorTerminal: '#fef08a'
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
          axiom: 'X',
          rules: { X: 'FF[+++F--F-F][---F++F+F]FX', F: 'FF' },
          angle: 22,
          segmentLength: 20,
          maxDepth: 7,
          branchDepth: 7,
          rootDepth: 4,
          branchProb: 0.65,
          minLight: 0.14,
          energyCost: 0.018,
          rootCost: 0.02,
          growthIntervalTicks: 2,
          segmentOpacity: 0.32,
          flowAlignment: 'none',
          anchorSubstrates: ['SAND'],
          terminal: 'flower',
          colorStem: '#15803d',
          colorLeaf: '#22c55e',
          colorRoot: '#b45309',
          colorTerminal: '#fb7185'
        },
        arid_lichen: {
          id: 'arid_lichen',
          label: 'Liquen Rastrero',
          biomeId: 'ARID_CAVE',
          axiom: 'F',
          rules: { F: 'F[+F][-F][+&F]' },
          angle: 48,
          segmentLength: 13,
          maxDepth: 4,
          branchDepth: 4,
          rootDepth: 0,
          branchProb: 0.85,
          minLight: 0.06,
          energyCost: 0.008,
          rootCost: 0.0,
          growthIntervalTicks: 2,
          segmentOpacity: 0.10,
          flowAlignment: 'none',
          anchorSubstrates: ['ROCK'],
          isAnchorable: true,
          terminal: 'polyp',
          colorStem: '#0d9488',
          colorLeaf: '#84cc16',
          colorRoot: '#0f766e',
          colorTerminal: '#d9f99d'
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
