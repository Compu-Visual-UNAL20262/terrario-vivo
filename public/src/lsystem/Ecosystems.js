// @owner Nicolas
// Ecosystems — catálogo declarativo de biomas y especies (JSON puro).
// Script clásico: expone `window.Ecosystems`.
//
// REGLA DE ORO: los presets son datos puros. CERO funciones dentro de los
// presets. Toda la lógica (crecimiento, tropismos) vive en LSystemEngine.
//
// Cada especie es un SpeciesPreset con el contrato que consumen
// LSystemEngine (reglas L-System) y TurtleRenderer (colores):
//   {
//     id, label, biomeId,
//     axiom, rules, angle, segmentLength,
//     maxDepth, rootDepth, branchProb,
//     minLight, energyCost, rootCost, growthIntervalTicks,
//     segmentOpacity, flowAlignment, anchorSubstrates, terminal,
//     colorStem, colorLeaf, colorRoot, colorTerminal
//   }
//
// Notas de contrato:
//   - `maxDepth`   : profundidad máxima del ápice AÉREO/marino.
//   - `branchDepth`: alias de compatibilidad = maxDepth (lo lee el engine v3.1).
//   - `rootDepth`  : profundidad máxima del ápice RADICULAR (0 => sin raíces).
//   - `flowAlignment`: 'none' | 'perpendicular' | 'oblique' (solo corales).
//   - `anchorSubstrates`: sustratos válidos de anclaje para esta especie.
//   - `terminal`   : forma de la estructura terminal: 'leaf'|'polyp'|'flower'.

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
          segmentLength: 8,
          maxDepth: 4,
          branchDepth: 4,
          rootDepth: 2,
          branchProb: 0.55,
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
          segmentLength: 10,
          maxDepth: 7,
          branchDepth: 7,
          rootDepth: 4,
          branchProb: 0.7,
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
          segmentLength: 8,
          maxDepth: 6,
          branchDepth: 6,
          rootDepth: 0,
          branchProb: 0.75,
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
          segmentLength: 8,
          maxDepth: 6,
          branchDepth: 6,
          rootDepth: 0,
          branchProb: 0.6,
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
          segmentLength: 10,
          maxDepth: 5,
          branchDepth: 5,
          rootDepth: 4,
          branchProb: 0.22,
          minLight: 0.16,
          energyCost: 0.022,
          rootCost: 0.03,
          growthIntervalTicks: 2,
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
          segmentLength: 5,
          maxDepth: 4,
          branchDepth: 4,
          rootDepth: 0,
          branchProb: 0.8,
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

  // Registro dinámico de especies custom (Opción B / IA).
  /** @type {Record<string, object>} speciesId -> preset */
  const customRegistry = {};

  const Ecosystems = {
    /** @returns {object|null} preset de bioma (incluye species). */
    getBiome(biomeId) {
      return DATA[biomeId] || null;
    },

    /** @returns {object|null} preset de especie (base o custom). */
    getSpecies(speciesId) {
      if (customRegistry[speciesId]) return customRegistry[speciesId];
      for (const biome of Object.values(DATA)) {
        if (biome.species[speciesId]) return biome.species[speciesId];
      }
      return null;
    },

    /** @returns {object[]} lista de presets de especie del bioma (base + custom). */
    getSpeciesByBiome(biomeId) {
      const biome = DATA[biomeId];
      const base = biome ? Object.values(biome.species) : [];
      const custom = Object.values(customRegistry).filter((s) => s.biomeId === biomeId);
      return [...base, ...custom];
    },

    /** @returns {string[]} ids de biomas disponibles. */
    listBiomes() {
      return Object.keys(DATA);
    },

    /**
     * Registra una especie custom (gancho Opción B). No muta los presets base.
     * Normaliza valores por defecto seguros antes de congelar:
     *   - branchDepth = maxDepth (sincronizado con el motor v3.1).
     *   - rootDepth=0 forzado en CORAL_REEF (los corales no echan raíces).
     *   - anchorSubstrates por bioma si viene vacío.
     * @param {string} biomeId
     * @param {object} preset  SpeciesPreset validado por el backend.
     * @returns {boolean} true si se registró.
     */
    registerCustomSpecies(biomeId, preset) {
      if (!DATA[biomeId] || !preset || !preset.id) return false;

      const maxDepth = preset.maxDepth ?? preset.branchDepth ?? 4;
      let rootDepth = preset.rootDepth ?? 0;
      if (biomeId === 'CORAL_REEF') rootDepth = 0;

      // Sustratos de anclaje por bioma (coherente con EnvironmentGrid).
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
        // Defaults seguros si el preset viene incompleto.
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

    /** Elimina todas las especies custom (usado al resetear escena). */
    clearCustomSpecies() {
      for (const key of Object.keys(customRegistry)) delete customRegistry[key];
    }
  };

  global.Ecosystems = Ecosystems;
})(window);
