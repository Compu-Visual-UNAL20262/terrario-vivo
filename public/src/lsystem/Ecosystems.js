// @owner Nicolas
// Ecosystems — catálogo declarativo de biomas y especies (JSON puro).
// Script clásico: expone `window.Ecosystems`.
//
// REGLA DE ORO: los presets son datos puros. CERO funciones dentro de los
// presets. Toda la lógica (crecimiento, tropismos) vive en LSystemEngine.
//
// Cada especie es un SpeciesPreset con el contrato que consumen
// LSystemEngine (reglas L-System) y TurtleRenderer (colores).
//   { id, label, biomeId, axiom, rules, angle, segmentLength,
//     branchDepth, rootDepth, colorStem, colorLeaf, colorRoot?, flowAlignment? }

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
          branchDepth: 4,
          rootDepth: 1,
          colorStem: '#3b7a2a',
          colorLeaf: '#6fd14a',
          colorRoot: '#6b4a2b',
          flowAlignment: 'none'
        },
        forest_canopy: {
          id: 'forest_canopy',
          label: 'Árbol de Dosel',
          biomeId: 'FOREST',
          axiom: 'X',
          rules: { X: 'F[+X][-X]FX', F: 'FF' },
          angle: 25,
          segmentLength: 10,
          branchDepth: 7,
          rootDepth: 3,
          colorStem: '#5a3b20',
          colorLeaf: '#2f9e3f',
          colorRoot: '#4a3119',
          flowAlignment: 'none'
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
          angle: 30,
          segmentLength: 9,
          branchDepth: 6,
          rootDepth: 1,
          colorStem: '#c85a9c',
          colorLeaf: '#ff9ed2',
          colorRoot: '#8a3f6e',
          flowAlignment: 'perpendicular'
        },
        coral_branch: {
          id: 'coral_branch',
          label: 'Coral Ramificado',
          biomeId: 'CORAL_REEF',
          axiom: 'X',
          rules: { X: 'F[+X]F[-X]+X', F: 'FF' },
          angle: 20,
          segmentLength: 8,
          branchDepth: 6,
          rootDepth: 1,
          colorStem: '#d98032',
          colorLeaf: '#ffd27f',
          colorRoot: '#9c5a1f',
          flowAlignment: 'oblique'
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
          branchDepth: 3,
          rootDepth: 4,
          colorStem: '#4e7a38',
          colorLeaf: '#88c05a',
          colorRoot: '#6b4a2b',
          flowAlignment: 'none'
        },
        arid_lichen: {
          id: 'arid_lichen',
          label: 'Liquen Rastrero',
          biomeId: 'ARID_CAVE',
          axiom: 'F',
          rules: { F: 'F[+F][-F][&F]' },
          angle: 40,
          segmentLength: 5,
          branchDepth: 4,
          rootDepth: 0,
          colorStem: '#9aa35c',
          colorLeaf: '#cfd98a',
          colorRoot: '#7a7540',
          flowAlignment: 'none'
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
     * @param {string} biomeId
     * @param {object} preset  SpeciesPreset validado por el backend.
     * @returns {boolean} true si se registró.
     */
    registerCustomSpecies(biomeId, preset) {
      if (!DATA[biomeId] || !preset || !preset.id) return false;
      customRegistry[preset.id] = Object.freeze({ ...preset, biomeId });
      return true;
    },

    /** Elimina todas las especies custom (usado al resetear escena). */
    clearCustomSpecies() {
      for (const key of Object.keys(customRegistry)) delete customRegistry[key];
    }
  };

  global.Ecosystems = Ecosystems;
})(window);
